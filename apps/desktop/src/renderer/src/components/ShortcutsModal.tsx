import React, { useEffect } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'

interface ShortcutsModalProps {
  language: AppLanguage
  onClose: () => void
}

interface ShortcutGroup {
  title: string
  items: Array<{ keys: string; desc: string }>
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ language, onClose }) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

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

  const groups: ShortcutGroup[] = [
    {
      title: ex.scGroupPlayback,
      items: [
        { keys: 'Space', desc: ex.scPlayPause },
        { keys: 'J', desc: ex.scShuttleRev },
        { keys: 'K', desc: ex.scShuttleStop },
        { keys: 'L', desc: ex.scShuttleFwd },
        { keys: '← / →', desc: ex.scStepFrame },
        { keys: 'Shift + ← / →', desc: ex.scJumpSec },
        { keys: 'Home / End', desc: ex.scHomeEnd }
      ]
    },
    {
      title: ex.scGroupTimeline,
      items: [
        { keys: 'V / C', desc: ex.scSelectBlade },
        { keys: 'B', desc: ex.scSplit },
        { keys: 'Q / W', desc: ex.scRippleTrim },
        { keys: 'Ctrl + D', desc: ex.scDuplicate },
        { keys: 'Ctrl + Shift + C / V', desc: ex.scCopyPasteAttr },
        { keys: 'D', desc: ex.scMute },
        { keys: 'Del / Shift+Del', desc: ex.scDeleteRipple },
        { keys: 'Z', desc: ex.scZoomFit },
        { keys: 'Shift/Ctrl+Click', desc: ex.scMultiSelect },
        { keys: 'Corner Handles', desc: ex.scFadeHandles },
        { keys: 'S / R', desc: ex.scSnapSticky },
        { keys: 'I / O / X', desc: ex.scInOutClear },
        { keys: 'M', desc: ex.scAddMarker }
      ]
    },
    {
      title: ex.scGroupWorkspace,
      items: [
        { keys: 'Ctrl + N', desc: ex.scNewTab },
        { keys: 'Ctrl + O', desc: ex.scOpenProj },
        { keys: 'Ctrl + S', desc: ex.scSaveProj },
        { keys: 'Ctrl + I', desc: ex.scImportMedia },
        { keys: 'Ctrl + Z / Shift+Z', desc: ex.scUndoRedo },
        { keys: 'Ctrl + K', desc: ex.scMagicBar },
        { keys: 'Ctrl + ,', desc: ex.scSettings },
        { keys: '?', desc: ex.scToggleShortcuts }
      ]
    }
  ]

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-sheet shortcuts-sheet">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{ex.shortcutsTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{ex.shortcutsSubtitle}</div>
          </div>
          <button className="tool-btn" onClick={onClose} title={`${tr.close} (Esc)`}>
            ✕
          </button>
        </div>

        <div className="shortcuts-grid">
          {groups.map((g) => (
            <div key={g.title} className="shortcuts-group">
              <div className="section-label" style={{ marginBottom: 8 }}>{g.title}</div>
              <div className="shortcuts-list">
                {g.items.map((item) => (
                  <div key={item.keys} className="shortcut-row">
                    <span className="shortcut-desc">{item.desc}</span>
                    <kbd className="magic-kbd mono">{item.keys}</kbd>
                  </div>
                ))}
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
