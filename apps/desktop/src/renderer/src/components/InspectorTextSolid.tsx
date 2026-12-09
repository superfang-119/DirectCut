import React from 'react'
import {
  TEXT_ANIMATION_CATEGORIES,
  TEXT_ANIMATION_PRESET_MAP,
  TEXT_ANIMATION_PRESETS,
  type TextAnimationId
} from '../../../shared/wave2Catalog'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { Clip, RGBA, TextOutline, TextShadow, TextStyle } from '../types/project'
import { FontPicker, ParamValueInput } from './InspectorPrimitives'

const SWATCH_COLORS: Array<{ label: string; rgba: RGBA; hex: string }> = [
  { label: 'Black', rgba: { r: 0.04, g: 0.04, b: 0.05, a: 1 }, hex: '#0a0a0d' },
  { label: 'Charcoal', rgba: { r: 0.14, g: 0.14, b: 0.16, a: 1 }, hex: '#242429' },
  { label: 'Slate Blue', rgba: { r: 0.16, g: 0.28, b: 0.42, a: 1 }, hex: '#29476b' },
  { label: 'Warm Amber', rgba: { r: 0.54, g: 0.34, b: 0.19, a: 1 }, hex: '#8a5730' },
  { label: 'Crimson', rgba: { r: 0.68, g: 0.18, b: 0.18, a: 1 }, hex: '#ad2e2e' },
  { label: 'Forest', rgba: { r: 0.15, g: 0.38, b: 0.26, a: 1 }, hex: '#266142' },
  { label: 'Accent Orange', rgba: { r: 1, g: 0.29, b: 0.11, a: 1 }, hex: '#ff4a1c' },
  { label: 'Pure White', rgba: { r: 1, g: 1, b: 1, a: 1 }, hex: '#ffffff' },
  { label: 'Chroma Green', rgba: { r: 0, g: 0.694, b: 0.251, a: 1 }, hex: '#00b140' },
  { label: 'Chroma Blue', rgba: { r: 0, g: 0.278, b: 0.733, a: 1 }, hex: '#0047bb' }
]

export function rgbaToHex(c: RGBA): string {
  const ch = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0')
  return `#${ch(c.r)}${ch(c.g)}${ch(c.b)}`
}

export function hexToRgba(hex: string, alpha = 1): RGBA {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return { r: 1, g: 1, b: 1, a: alpha }
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  return { r, g, b, a: alpha }
}

interface TextInspectorProps {
  clip: Clip
  language: AppLanguage
  projectWidth?: number
  projectHeight?: number
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const TextInspectorSection: React.FC<TextInspectorProps> = ({
  clip,
  language,
  projectWidth = 1920,
  projectHeight = 1080,
  onUpdateClipLive,
  onCommit
}) => {
  const ex = getExtraTranslations(language)
  const text: TextStyle = clip.text ?? {
    string: 'Title',
    fontName: 'Helvetica',
    bold: true,
    size: 110,
    color: { r: 1, g: 1, b: 1, a: 1 },
    x: 0.5,
    y: 0.5
  }
  const outline: TextOutline = text.outline ?? {
    on: false,
    color: { r: 0, g: 0, b: 0, a: 1 },
    width: 6
  }
  const shadow: TextShadow = text.shadow ?? {
    on: false,
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 0.6,
    blur: 14,
    distance: 5
  }

  const updateText = (patch: Partial<TextStyle>, commit = false): void => {
    onUpdateClipLive({ text: { ...text, ...patch } })
    if (commit) onCommit()
  }

  return (
    <div className="inspector-section">
      <div className="section-label" style={{ marginBottom: 8 }}>{ex.secTitleText}</div>
      <textarea
        className="inspector-textarea"
        rows={2}
        value={text.string}
        placeholder={ex.txtPlaceholder}
        onChange={(e) => updateText({ string: e.target.value })}
        onBlur={onCommit}
      />

      <div className="param-row" style={{ gridTemplateColumns: '64px 1fr auto', marginTop: 6 }}>
        <span style={{ color: 'var(--text-dim)' }}>{ex.lblFont}</span>
        <FontPicker
          value={text.fontName || 'Helvetica'}
          language={language}
          onChange={(fontName) => updateText({ fontName }, true)}
        />
        <button
          type="button"
          className={`tool-btn ${text.bold ? 'active' : ''}`}
          style={{ height: 24, padding: '0 8px', fontWeight: 700 }}
          onClick={() => updateText({ bold: !text.bold }, true)}
          title="Bold"
        >
          B
        </button>
      </div>

      <div className="param-row">
        <span style={{ color: 'var(--text-dim)' }}>{ex.capSize}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={Math.max(0, Math.min(1, Math.log(Math.max(12, text.size) / 12) / Math.log(600 / 12)))}
          onChange={(e) => {
            const norm = Number(e.target.value)
            const px = Math.round(12 * Math.pow(600 / 12, norm))
            updateText({ size: px })
          }}
          onMouseUp={onCommit}
        />
        <ParamValueInput
          value={Math.round(text.size)}
          min={12}
          max={600}
          step={2}
          display={`${Math.round(text.size)}`}
          language={language}
          onChange={(v) => updateText({ size: Math.round(v) })}
          onCommit={onCommit}
        />
      </div>

      <div className="param-row" style={{ gridTemplateColumns: '76px 34px 1fr' }}>
        <span style={{ color: 'var(--text-dim)' }}>{ex.lblColor}</span>
        <input
          type="color"
          className="color-picker-input"
          value={rgbaToHex(text.color)}
          onChange={(e) => updateText({ color: hexToRgba(e.target.value, text.color.a) })}
          onBlur={onCommit}
        />
        <span className="param-val mono">{rgbaToHex(text.color).toUpperCase()}</span>
      </div>

      <div className="param-row">
        <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosX}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={text.x}
          onChange={(e) => updateText({ x: Number(e.target.value) })}
          onMouseUp={onCommit}
        />
        <ParamValueInput
          value={Math.round(text.x * projectWidth)}
          min={0}
          max={projectWidth}
          step={1}
          display={`${Math.round(text.x * projectWidth)}px`}
          language={language}
          parseDisplay={(raw) => {
            const s = raw.trim().toLowerCase()
            if (s.endsWith('%')) {
              const pct = Number(s.slice(0, -1))
              return Number.isFinite(pct) ? Math.round((pct / 100) * projectWidth) : null
            }
            const px = Number(s.replace(/px$/, ''))
            return Number.isFinite(px) ? px : null
          }}
          onChange={(px) => updateText({ x: Math.max(0, Math.min(1, px / Math.max(1, projectWidth))) })}
          onCommit={onCommit}
        />
      </div>

      <div className="param-row">
        <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosY}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={text.y}
          onChange={(e) => updateText({ y: Number(e.target.value) })}
          onMouseUp={onCommit}
        />
        <ParamValueInput
          value={Math.round(text.y * projectHeight)}
          min={0}
          max={projectHeight}
          step={1}
          display={`${Math.round(text.y * projectHeight)}px`}
          language={language}
          parseDisplay={(raw) => {
            const s = raw.trim().toLowerCase()
            if (s.endsWith('%')) {
              const pct = Number(s.slice(0, -1))
              return Number.isFinite(pct) ? Math.round((pct / 100) * projectHeight) : null
            }
            const px = Number(s.replace(/px$/, ''))
            return Number.isFinite(px) ? px : null
          }}
          onChange={(px) => updateText({ y: Math.max(0, Math.min(1, px / Math.max(1, projectHeight))) })}
          onCommit={onCommit}
        />
      </div>

      <div style={{ display: 'flex', gap: 4, marginTop: 4, marginBottom: 8 }}>
        <button
          type="button"
          className="tool-btn"
          style={{ flex: 1, height: 22, fontSize: 10, justifyContent: 'center' }}
          onClick={() => updateText({ x: 0.5, y: 0.5 }, true)}
        >
          {ex.lblCenter}
        </button>
        <button
          type="button"
          className="tool-btn"
          style={{ flex: 1, height: 22, fontSize: 10, justifyContent: 'center' }}
          onClick={() => updateText({ x: 0.5, y: 0.82 }, true)}
        >
          {ex.lblLower3rd}
        </button>
        <button
          type="button"
          className="tool-btn"
          style={{ flex: 1, height: 22, fontSize: 10, justifyContent: 'center' }}
          onClick={() => updateText({ x: 0.5, y: 0.18 }, true)}
        >
          {ex.lblTop}
        </button>
      </div>

      <div className="inspector-subrow">
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={outline.on}
            onChange={(e) => updateText({ outline: { ...outline, on: e.target.checked } }, true)}
          />
          <span>{ex.lblOutline}</span>
        </label>
        {outline.on && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="color"
              className="color-picker-input"
              value={rgbaToHex(outline.color)}
              onChange={(e) => updateText({ outline: { ...outline, on: true, color: hexToRgba(e.target.value, 1) } })}
              onBlur={onCommit}
            />
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-dim)' }}>{Math.round(outline.width)}px</span>
          </div>
        )}
      </div>
      {outline.on && (
        <div className="param-row">
          <span style={{ color: 'var(--text-dim)' }}>{ex.lblWidth}</span>
          <input
            type="range"
            min={1}
            max={40}
            step={1}
            value={outline.width}
            onChange={(e) => updateText({ outline: { ...outline, on: true, width: Number(e.target.value) } })}
            onMouseUp={onCommit}
          />
          <ParamValueInput
            value={Math.round(outline.width)}
            min={1}
            max={40}
            step={1}
            display={`${Math.round(outline.width)}px`}
            language={language}
            onChange={(v) => updateText({ outline: { ...outline, on: true, width: v } })}
            onCommit={onCommit}
          />
        </div>
      )}

      <div className="inspector-subrow" style={{ marginTop: 4 }}>
        <label className="inspector-check">
          <input
            type="checkbox"
            checked={shadow.on}
            onChange={(e) => updateText({ shadow: { ...shadow, on: e.target.checked } }, true)}
          />
          <span>{ex.lblDropShadow}</span>
        </label>
        {shadow.on && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="color"
              className="color-picker-input"
              value={rgbaToHex(shadow.color)}
              onChange={(e) => updateText({ shadow: { ...shadow, on: true, color: hexToRgba(e.target.value, 1) } })}
              onBlur={onCommit}
            />
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-dim)' }}>
              {Math.round(shadow.opacity * 100)}%
            </span>
          </div>
        )}
      </div>
      {shadow.on && (
        <>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblOpacity}</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={shadow.opacity}
              onChange={(e) => updateText({ shadow: { ...shadow, on: true, opacity: Number(e.target.value) } })}
              onMouseUp={onCommit}
            />
            <ParamValueInput
              value={Math.round(shadow.opacity * 100)}
              min={10}
              max={100}
              step={5}
              display={`${Math.round(shadow.opacity * 100)}%`}
              language={language}
              onChange={(v) => updateText({ shadow: { ...shadow, on: true, opacity: v / 100 } })}
              onCommit={onCommit}
            />
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblBlur}</span>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={shadow.blur}
              onChange={(e) => updateText({ shadow: { ...shadow, on: true, blur: Number(e.target.value) } })}
              onMouseUp={onCommit}
            />
            <ParamValueInput
              value={Math.round(shadow.blur)}
              min={0}
              max={40}
              step={1}
              display={`${Math.round(shadow.blur)}`}
              language={language}
              onChange={(v) => updateText({ shadow: { ...shadow, on: true, blur: v } })}
              onCommit={onCommit}
            />
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblDistance}</span>
            <input
              type="range"
              min={0}
              max={30}
              step={1}
              value={shadow.distance}
              onChange={(e) => updateText({ shadow: { ...shadow, on: true, distance: Number(e.target.value) } })}
              onMouseUp={onCommit}
            />
            <ParamValueInput
              value={Math.round(shadow.distance)}
              min={0}
              max={30}
              step={1}
              display={`${Math.round(shadow.distance)}`}
              language={language}
              onChange={(v) => updateText({ shadow: { ...shadow, on: true, distance: v } })}
              onCommit={onCommit}
            />
          </div>
        </>
      )}

      <div style={{ borderTop: '1px solid var(--stroke)', marginTop: 10, paddingTop: 8 }}>
        <div className="section-label" style={{ marginBottom: 6 }}>
          {language.startsWith('zh') ? '文字动效 (12 选)' : 'Text Animation (12 Presets)'}
        </div>
        <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
          <span style={{ color: 'var(--text-dim)' }}>{language.startsWith('zh') ? '动效预设' : 'Preset'}</span>
          <select
            className="inspector-select"
            data-testid="inspector-text-anim-select"
            value={text.animation ?? 'none'}
            onChange={(e) => {
              const nextId = e.target.value as TextAnimationId
              if (nextId === 'none') {
                updateText({ animation: undefined, animationLoop: undefined }, true)
                return
              }
              const def = TEXT_ANIMATION_PRESET_MAP[nextId]
              updateText(
                {
                  animation: nextId,
                  animationDuration: text.animationDuration ?? def?.defaultDuration ?? 0.75,
                  ...(def?.accentRgba && !text.animationAccent ? { animationAccent: def.accentRgba } : {}),
                  ...(nextId === 'cross_slide' && !text.secondaryText ? { secondaryText: 'NEXT' } : {})
                },
                true
              )
            }}
          >
            <option value="none">{language.startsWith('zh') ? '无动效 (静止)' : 'None (Static)'}</option>
            {TEXT_ANIMATION_CATEGORIES.map((cat) => (
              <optgroup key={cat.id} label={language.startsWith('zh') ? cat.nameZh : cat.nameEn}>
                {TEXT_ANIMATION_PRESETS.filter((p) => p.category === cat.id).map((p) => (
                  <option key={p.id} value={p.id}>
                    {language.startsWith('zh') ? `${p.nameZh} (${p.nameEn})` : p.nameEn}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {text.animation && text.animation !== 'none' && (
          <>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{language.startsWith('zh') ? '时长' : 'Duration'}</span>
              <input
                type="range"
                min={0.15}
                max={3.0}
                step={0.05}
                value={text.animationDuration ?? TEXT_ANIMATION_PRESET_MAP[text.animation]?.defaultDuration ?? 0.75}
                onChange={(e) => updateText({ animationDuration: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Number((text.animationDuration ?? 0.75).toFixed(2))}
                min={0.15}
                max={5.0}
                step={0.05}
                display={`${(text.animationDuration ?? 0.75).toFixed(2)}s`}
                language={language}
                onChange={(v) => updateText({ animationDuration: v })}
                onCommit={onCommit}
              />
            </div>

            <div className="inspector-subrow">
              <label className="inspector-check">
                <input
                  type="checkbox"
                  checked={Boolean(text.animationLoop)}
                  onChange={(e) => updateText({ animationLoop: e.target.checked }, true)}
                />
                <span>{language.startsWith('zh') ? '循环播放' : 'Loop Animation'}</span>
              </label>
              {(text.animation === 'highlight_underline' ||
                text.animation === 'outline_fill' ||
                text.animation === 'slice_split') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>
                    {language.startsWith('zh') ? '强调色' : 'Accent'}
                  </span>
                  <input
                    type="color"
                    className="color-picker-input"
                    value={rgbaToHex(text.animationAccent ?? { r: 1, g: 0.84, b: 0.12, a: 1 })}
                    onChange={(e) => updateText({ animationAccent: hexToRgba(e.target.value, 1) })}
                    onBlur={onCommit}
                  />
                </div>
              )}
            </div>

            {text.animation === 'cross_slide' && (
              <div className="param-row" style={{ gridTemplateColumns: '64px 1fr', marginTop: 4 }}>
                <span style={{ color: 'var(--text-dim)' }}>{language.startsWith('zh') ? '切换文案' : 'Next Text'}</span>
                <input
                  type="text"
                  className="inspector-input"
                  value={text.secondaryText ?? ''}
                  placeholder="NEXT"
                  onChange={(e) => updateText({ secondaryText: e.target.value })}
                  onBlur={onCommit}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

interface SolidInspectorProps {
  clip: Clip
  language: AppLanguage
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const SolidInspectorSection: React.FC<SolidInspectorProps> = ({
  clip,
  language,
  onUpdateClipLive,
  onCommit
}) => {
  const ex = getExtraTranslations(language)
  const hex = rgbaToHex(clip.color)

  return (
    <div className="inspector-section">
      <div className="section-label" style={{ marginBottom: 8 }}>{ex.secSolidColor}</div>
      <div className="param-row" style={{ gridTemplateColumns: '76px 34px 1fr' }}>
        <span style={{ color: 'var(--text-dim)' }}>{ex.lblFill}</span>
        <input
          type="color"
          className="color-picker-input"
          value={hex}
          onChange={(e) => onUpdateClipLive({ color: hexToRgba(e.target.value, clip.color.a ?? 1) })}
          onBlur={onCommit}
        />
        <span className="param-val mono">{hex.toUpperCase()}</span>
      </div>
      <div className="swatch-grid">
        {SWATCH_COLORS.map((s) => (
          <button
            key={s.label}
            type="button"
            className={`swatch-btn ${hex.toLowerCase() === s.hex ? 'active' : ''}`}
            style={{ background: s.hex }}
            title={`${s.label} (${s.hex.toUpperCase()})`}
            onClick={() => {
              onUpdateClipLive({ color: { ...s.rgba } })
              onCommit()
            }}
          />
        ))}
      </div>
    </div>
  )
}
