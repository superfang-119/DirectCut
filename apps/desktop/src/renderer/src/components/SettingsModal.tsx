import React, { useEffect, useState } from 'react'
import {
  getTranslations,
  LANGUAGE_OPTIONS,
  type AppLanguage
} from '../i18n'
import { getExtraTranslations } from '../i18nExtra'

export type ThemePreference = 'dark' | 'grey' | 'amber' | 'light' | 'system'

interface SettingsModalProps {
  language: AppLanguage
  theme: ThemePreference
  resolvedTheme: 'dark' | 'grey' | 'amber' | 'light'
  swarmEnabled: boolean
  mcpPort: number
  mcpToolCount: number
  onChangeLanguage: (lang: AppLanguage) => void
  onChangeTheme: (theme: ThemePreference) => void
  onToggleSwarm: (next: boolean) => void
  onOpenMcp: () => void
  onOpenShortcuts: () => void
  onClose: () => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  language,
  theme,
  resolvedTheme,
  swarmEnabled,
  mcpPort,
  mcpToolCount,
  onChangeLanguage,
  onChangeTheme,
  onToggleSwarm,
  onOpenMcp,
  onOpenShortcuts,
  onClose
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const [whisperBin, setWhisperBin] = useState('')
  const [whisperModel, setWhisperModel] = useState('')

  useEffect(() => {
    void window.openEditroom?.getAppPrefs?.().then((prefs) => {
      if (!prefs) return
      if (typeof prefs.whisperBin === 'string') setWhisperBin(prefs.whisperBin)
      if (typeof prefs.whisperModel === 'string') setWhisperModel(prefs.whisperModel)
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const themeItems: Array<{ id: ThemePreference; label: string }> = [
    { id: 'dark', label: tr.themeDark },
    { id: 'grey', label: tr.themeGrey },
    { id: 'amber', label: tr.themeAmber },
    { id: 'light', label: tr.themeLight },
    { id: 'system', label: `${tr.themeSystem} (${resolvedTheme})` }
  ]

  const saveWhisperPrefs = (bin: string, model: string): void => {
    void window.openEditroom?.setAppPrefs?.({ whisperBin: bin, whisperModel: model })
  }

  const handleBrowse = async (kind: 'whisperBin' | 'whisperModel'): Promise<void> => {
    const picked = await window.openEditroom?.pickSettingsFile?.(kind)
    if (!picked) return
    if (kind === 'whisperBin') {
      setWhisperBin(picked)
      saveWhisperPrefs(picked, whisperModel)
    } else {
      setWhisperModel(picked)
      saveWhisperPrefs(whisperBin, picked)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-sheet settings-modal"
        role="dialog"
        aria-label={tr.settingsTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{tr.settingsTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{tr.settingsSubtitle}</div>
          </div>
          <button type="button" className="tool-btn" onClick={onClose} title={`${tr.close} (Esc)`}>
            ✕
          </button>
        </div>

        <div className="settings-section">
          <div className="section-label">{tr.settingsLanguageSection}</div>
          <div className="settings-hint">{tr.settingsLanguageHint}</div>
          <div className="settings-lang-grid">
            {LANGUAGE_OPTIONS.map((opt) => {
              const active = opt.code === language
              return (
                <button
                  key={opt.code}
                  type="button"
                  className={`settings-lang-card ${active ? 'active' : ''}`}
                  onClick={() => onChangeLanguage(opt.code)}
                >
                  <div className="settings-lang-top">
                    <span className="settings-lang-native">{opt.nativeLabel}</span>
                    <span className="settings-lang-badge mono">{opt.shortBadge}</span>
                  </div>
                  <div className="settings-lang-en">{opt.englishName}</div>
                </button>
              )
            })}
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">{tr.settingsAppearanceSection}</div>
          <div className="settings-hint">{tr.settingsAppearanceHint}</div>
          <div className="settings-theme-row">
            {themeItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`pill-btn ${theme === item.id ? 'active' : ''}`}
                onClick={() => onChangeTheme(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">{ex.settingsAsrSection}</div>
          <div className="settings-hint">{ex.settingsAsrHint}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 130, fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                {ex.settingsWhisperBin}
              </span>
              <input
                type="text"
                className="inspector-input mono"
                style={{ flex: 1, minWidth: 0, fontSize: 11 }}
                value={whisperBin}
                placeholder={ex.autoDetectPlaceholder}
                onChange={(e) => setWhisperBin(e.target.value)}
                onBlur={() => saveWhisperPrefs(whisperBin, whisperModel)}
              />
              <button type="button" className="tool-btn" onClick={() => void handleBrowse('whisperBin')}>
                {ex.browse}
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 130, fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                {ex.settingsWhisperModel}
              </span>
              <input
                type="text"
                className="inspector-input mono"
                style={{ flex: 1, minWidth: 0, fontSize: 11 }}
                value={whisperModel}
                placeholder="ggml-base.bin / ggml-large-v3-turbo.bin"
                onChange={(e) => setWhisperModel(e.target.value)}
                onBlur={() => saveWhisperPrefs(whisperBin, whisperModel)}
              />
              <button type="button" className="tool-btn" onClick={() => void handleBrowse('whisperModel')}>
                {ex.browse}
              </button>
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">{tr.settingsAiSection}</div>
          <div className="settings-toggle-row">
            <div>
              <div style={{ fontSize: 12, fontWeight: 500 }}>{tr.settingsSwarmToggle}</div>
              <div className="settings-hint" style={{ marginTop: 2 }}>{tr.settingsSwarmDesc}</div>
            </div>
            <button
              type="button"
              className={`pill-btn ${swarmEnabled ? 'active' : ''}`}
              onClick={() => onToggleSwarm(!swarmEnabled)}
            >
              {swarmEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className="settings-links-row">
            <button
              type="button"
              className="tool-btn"
              onClick={() => {
                onClose()
                onOpenMcp()
              }}
            >
              {tr.settingsOpenMcp} (MCP {mcpToolCount} · :{mcpPort})
            </button>
            <button
              type="button"
              className="tool-btn"
              onClick={() => {
                onClose()
                onOpenShortcuts()
              }}
            >
              {tr.settingsOpenShortcuts}
            </button>
          </div>
        </div>

        <div className="settings-footer">
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
            {tr.settingsShortcutHint}
          </span>
          <button type="button" className="pill-btn prominent" onClick={onClose}>
            {tr.close}
          </button>
        </div>
      </div>
    </div>
  )
}
