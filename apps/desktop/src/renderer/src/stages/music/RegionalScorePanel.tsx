// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import type { RegionalCulture } from '../../../../shared/regionalMusicEngine'
import { useStudioI18n } from '../../i18nStudio'
import type { AppLanguage } from '../../i18n'
import { buildMediaUrl } from '../../studio/studioTypes'

export interface RegionalScoreResult {
  outputPath: string
  eventCount: number
  peak: number
  durationSec: number
  engineLabel?: string
}

export interface RegionalScorePanelProps {
  lang?: AppLanguage
  culture: RegionalCulture
  durationSec: number
  busy: boolean
  result: RegionalScoreResult | null
  onCultureChange: (culture: RegionalCulture) => void
  onDurationChange: (durationSec: number) => void
  onRender: () => void
  onImportToTimeline?: (filePath: string) => Promise<void> | void
}

export const RegionalScorePanel: React.FC<RegionalScorePanelProps & { idPrefix: string }> = ({
  idPrefix, lang, culture, durationSec, busy, result, onCultureChange, onDurationChange, onRender, onImportToTimeline
}) => {
  const { t } = useStudioI18n(lang)
  return (
    <section style={{ display: 'grid', gap: 10 }} data-testid={`${idPrefix}-panel`}>
      <strong>{t('musicRegionalTitle')}</strong>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ display: 'grid', gap: 4, fontSize: 11 }}>
          <span>{t('musicRegionalCulture')}</span>
          <select className="inspector-select" data-testid={`${idPrefix}-culture`} value={culture} disabled={busy} onChange={(event) => onCultureChange(event.target.value as RegionalCulture)}>
            <option value="jawa">Jawa</option>
            <option value="sunda">Sunda</option>
            <option value="minang">Minang</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 11 }}>
          <span>{t('musicRegionalDuration')}</span>
          <input className="inspector-select" style={{ width: 96 }} data-testid={`${idPrefix}-duration`} type="number" min={1} max={600} step={1} value={durationSec} disabled={busy} onChange={(event) => onDurationChange(Math.max(1, Math.min(600, Number(event.target.value))))} />
        </label>
        <button type="button" className="ms-chip active" data-testid={`${idPrefix}-render`} disabled={busy} onClick={onRender}>{t('musicRegionalRender')}</button>
      </div>
      <span style={{ color: 'var(--ms-ink-muted)', fontSize: 11 }}>{t('musicRegionalHint')}</span>
      {result && <>
        <audio controls preload="metadata" data-testid={`${idPrefix}-player`} src={buildMediaUrl(result.outputPath)} style={{ width: '100%' }} />
        <span style={{ fontSize: 11 }} data-testid={`${idPrefix}-stats`}>{result.durationSec.toFixed(1)}s · 48kHz · 2ch · {result.eventCount} events · peak {result.peak.toFixed(2)}</span>
        {result.engineLabel && <span style={{ fontSize: 11, color: 'var(--ms-ink-muted)' }}>{result.engineLabel}</span>}
        <button type="button" className="ms-chip" data-testid={`${idPrefix}-timeline`} disabled={!onImportToTimeline} onClick={() => { if (onImportToTimeline) void onImportToTimeline(result.outputPath) }}>{t('musicRegionalTimeline')}</button>
      </>}
    </section>
  )
}
