import React, { useEffect } from 'react'

interface ShortcutsModalProps {
  onClose: () => void
}

interface ShortcutGroup {
  title: string
  items: Array<{ keys: string; desc: string }>
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'PLAYBACK & SHUTTLE',
    items: [
      { keys: 'Space', desc: 'Play / Pause' },
      { keys: 'J', desc: 'Shuttle reverse (1× / 2× / 4×)' },
      { keys: 'K', desc: 'Pause / Stop shuttle' },
      { keys: 'L', desc: 'Shuttle forward (1× / 2× / 4×)' },
      { keys: '← / →', desc: 'Step 1 frame backward / forward' },
      { keys: 'Shift + ← / →', desc: 'Jump ±1 second' },
      { keys: 'Home / End', desc: 'Jump to timeline start / end' }
    ]
  },
  {
    title: 'TIMELINE EDITING',
    items: [
      { keys: 'V / C', desc: 'Select tool / Blade tool' },
      { keys: 'B', desc: 'Split clip(s) at playhead' },
      { keys: 'Q / W', desc: 'Ripple trim head / tail to playhead' },
      { keys: 'Ctrl + D', desc: 'Duplicate selected clip(s)' },
      { keys: 'Ctrl + Shift + C / V', desc: 'Copy / Paste clip attributes' },
      { keys: 'D', desc: 'Mute / Unmute selected clip(s)' },
      { keys: 'Del / Shift+Del', desc: 'Delete / Ripple delete selected clip(s)' },
      { keys: 'Z', desc: 'Zoom timeline to fit full sequence' },
      { keys: 'Shift/Ctrl+Click & Drag', desc: 'Multi-select clips / Marquee box select' },
      { keys: 'Corner Handles', desc: 'Drag clip top corners for Fade In / Out' },
      { keys: 'S / R', desc: 'Toggle Snapping / Sticky edges' },
      { keys: 'I / O / X', desc: 'Set In / Set Out / Clear In & Out' },
      { keys: 'M', desc: 'Add marker at playhead' }
    ]
  },
  {
    title: 'PROJECT & AI WORKSPACE',
    items: [
      { keys: 'Ctrl + N', desc: 'New project tab' },
      { keys: 'Ctrl + O', desc: 'Open .room project' },
      { keys: 'Ctrl + S', desc: 'Save .room project' },
      { keys: 'Ctrl + I', desc: 'Import local media' },
      { keys: 'Ctrl + Z / Shift+Z', desc: 'Undo / Redo (200 steps)' },
      { keys: 'Ctrl + K', desc: 'Toggle Magic AI Command Bar' },
      { keys: 'Ctrl + ,', desc: 'Open / Close Settings (Language & Theme)' },
      { keys: '?', desc: 'Open / Close keyboard shortcuts' }
    ]
  }
]

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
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
            <div style={{ fontSize: 14, fontWeight: 600 }}>Keyboard Shortcuts</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
              Editroom-compatible darkroom shortcuts · CJK IME &amp; text inputs safely isolated
            </div>
          </div>
          <button className="tool-btn" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((g) => (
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
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
