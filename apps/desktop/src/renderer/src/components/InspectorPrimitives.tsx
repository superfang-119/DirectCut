import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AppLanguage } from '../i18n'
import { getWaveBTranslations } from '../i18nWaveB'

interface ParamValueInputProps {
  value: number
  min: number
  max: number
  step: number
  display: string
  language: AppLanguage
  onChange: (next: number) => void
  onCommit?: () => void
  parseDisplay?: (raw: string) => number | null
}

/**
 * Editroom-style ParamRow numeric readout:
 * click to type an exact value, or press ArrowUp/ArrowDown (Shift for 10x) to nudge.
 */
export const ParamValueInput: React.FC<ParamValueInputProps> = ({
  value,
  min,
  max,
  step,
  display,
  language,
  onChange,
  onCommit,
  parseDisplay
}) => {
  const wb = getWaveBTranslations(language)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const clampVal = (n: number): number => Math.max(min, Math.min(max, n))

  const beginEdit = (): void => {
    setDraft(String(Number(value.toFixed(3))))
    setEditing(true)
    window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
  }

  const commitDraft = (): void => {
    setEditing(false)
    const trimmed = draft.trim()
    if (!trimmed) return
    const parsed = parseDisplay ? parseDisplay(trimmed) : Number(trimmed.replace(/[%°×xds]+$/i, ''))
    if (parsed !== null && Number.isFinite(parsed)) {
      onChange(clampVal(parsed))
      onCommit?.()
    }
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        className="param-val-edit mono"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter') {
            e.preventDefault()
            commitDraft()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setEditing(false)
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const mult = e.shiftKey ? 10 : 1
            const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * mult
            const base = Number(draft)
            const next = clampVal((Number.isFinite(base) ? base : value) + delta)
            setDraft(String(Number(next.toFixed(3))))
            onChange(next)
          }
        }}
      />
    )
  }

  return (
    <button
      type="button"
      className="param-val param-val-btn mono"
      title={wb.paramInputHint}
      onClick={beginEdit}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const mult = e.shiftKey ? 10 : 1
          const next = clampVal(value + (e.key === 'ArrowUp' ? 1 : -1) * step * mult)
          onChange(next)
          onCommit?.()
        }
      }}
    >
      {display}
    </button>
  )
}

interface CollapsibleSectionProps {
  id: string
  title: string
  language: AppLanguage
  modified?: boolean
  defaultOpen?: boolean
  headerRight?: React.ReactNode
  onCopySection?: () => void
  onPasteSection?: () => void
  canPasteSection?: boolean
  onResetSection?: () => void
  children: React.ReactNode
}

function readFoldPref(id: string, defaultOpen: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(`openeditroom.inspFold.${id}`)
    if (raw === '0') return false
    if (raw === '1') return true
  } catch {
    // ignore
  }
  return defaultOpen
}

export const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  id,
  title,
  language,
  modified = false,
  defaultOpen = true,
  headerRight,
  onCopySection,
  onPasteSection,
  canPasteSection = false,
  onResetSection,
  children
}) => {
  const wb = getWaveBTranslations(language)
  const [open, setOpen] = useState<boolean>(() => readFoldPref(id, defaultOpen))
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  const toggle = (): void => {
    setOpen((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(`openeditroom.inspFold.${id}`, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

  const hasMenu = Boolean(onCopySection || onPasteSection || onResetSection)

  return (
    <div className="insp-collapsible">
      <div className="insp-collapsible-head">
        <button type="button" className="insp-collapsible-toggle" onClick={toggle}>
          <span className="insp-chevron mono">{open ? '▾' : '▸'}</span>
          <span className="section-label">{title}</span>
          {!open && modified && <span className="insp-modified-dot" />}
        </button>
        <div className="insp-collapsible-right">
          {headerRight}
          {hasMenu && (
            <div ref={menuRef} className="insp-sec-menu-wrap">
              <button
                type="button"
                className="tool-btn mono"
                style={{ height: 18, fontSize: 11, padding: '0 5px' }}
                onClick={() => setMenuOpen((v) => !v)}
                title="..."
              >
                ⋯
              </button>
              {menuOpen && (
                <div className="insp-sec-menu">
                  {onCopySection && (
                    <button
                      type="button"
                      className="insp-sec-menu-item"
                      onClick={() => {
                        setMenuOpen(false)
                        onCopySection()
                      }}
                    >
                      {wb.secCopy}
                    </button>
                  )}
                  {onPasteSection && (
                    <button
                      type="button"
                      className="insp-sec-menu-item"
                      disabled={!canPasteSection}
                      onClick={() => {
                        setMenuOpen(false)
                        onPasteSection()
                      }}
                    >
                      {wb.secPaste}
                    </button>
                  )}
                  {onResetSection && (
                    <button
                      type="button"
                      className="insp-sec-menu-item"
                      onClick={() => {
                        setMenuOpen(false)
                        onResetSection()
                      }}
                    >
                      {wb.secReset}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {open && <div className="insp-collapsible-body">{children}</div>}
    </div>
  )
}

interface FontPickerProps {
  value: string
  language: AppLanguage
  onChange: (fontName: string) => void
}

const FALLBACK_FONTS = [
  'Helvetica',
  'Segoe UI',
  'Microsoft YaHei',
  'Arial',
  'Georgia',
  'Impact',
  'Consolas',
  'Times New Roman',
  'Verdana',
  'Trebuchet MS',
  'Courier New'
]

let cachedFontList: string[] | null = null

export const FontPicker: React.FC<FontPickerProps> = ({ value, language, onChange }) => {
  const wb = getWaveBTranslations(language)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [fonts, setFonts] = useState<string[]>(() => cachedFontList ?? FALLBACK_FONTS)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    if (!cachedFontList && window.openEditroom?.listSystemFonts) {
      void window.openEditroom.listSystemFonts().then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          cachedFontList = list
          setFonts(list)
        }
      })
    }
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return fonts.slice(0, 80)
    return fonts.filter((f) => f.toLowerCase().includes(q)).slice(0, 80)
  }, [fonts, query])

  return (
    <div ref={wrapRef} className="font-picker-wrap">
      <button
        type="button"
        className="font-picker-trigger"
        style={{ fontFamily: value }}
        onClick={() => setOpen((v) => !v)}
        title={value}
      >
        <span className="font-picker-value">{value || 'Helvetica'}</span>
        <span className="mono" style={{ fontSize: 10, opacity: 0.7 }}>▾</span>
      </button>
      {open && (
        <div className="font-picker-popover">
          <input
            type="text"
            autoFocus
            className="inspector-input"
            placeholder={wb.fontSearchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="font-picker-list">
            {filtered.map((f) => (
              <button
                key={f}
                type="button"
                className={`font-picker-item ${f === value ? 'active' : ''}`}
                style={{ fontFamily: f }}
                onClick={() => {
                  onChange(f)
                  setOpen(false)
                  setQuery('')
                }}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
