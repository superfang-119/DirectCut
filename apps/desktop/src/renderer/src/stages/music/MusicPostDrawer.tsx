// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useMemo, useState } from 'react'
import { StudioIcon } from '../../components/Icons'
import type { AppLanguage } from '../../i18n'
import { useStudioI18n, type StudioTranslationKey } from '../../i18nStudio'
import type { MvStoryboardPlan } from '../../../../shared/mvPipelineTypes'
import { MV_GENRE_MAPPINGS, MV_STYLE_MOTHER_PRESETS } from '../../../../shared/mvSkillsCatalog'
import type { MvCompiledShotPrompt, MvStoryboardAuditResult } from '../../../../shared/mvH3PromptCompiler'
import {
  generateGentlePlaceholderPeaks,
  playAbcSynthPreview,
  type SoftSynthTimbre,
  type StemMixChannelState
} from './musicAudioEngine'
import { RegionalScorePanel, type RegionalScorePanelProps } from './RegionalScorePanel'

export type MusicDrawerTab = 'stems' | 'score' | 'regional' | 'mv'

export interface StemItemRow {
  kind: string
  label: string
  path: string
}

export interface KaraokeCueRow {
  startSec: number
  endSec: number
  text: string
}

export interface AbcMetricsSnapshot {
  notes: number | string
  bars: number | string
  key: string
  duration: string
}

export interface MusicPostDrawerProps {
  lang?: AppLanguage
  open: boolean
  activeTab: MusicDrawerTab
  onChangeTab: (tab: MusicDrawerTab) => void
  onClose: () => void
  busyAction: string | null
  inputAudioPath: string
  onChangeInputAudioPath: (path: string) => void
  audioAssets: Array<{ id: string; name: string; filePath: string }>
  currentProgress: number
  onSeekRatio: (ratio: number) => void
  // Stems
  stemResults: StemItemRow[]
  stemMixer: Record<string, StemMixChannelState>
  onUpdateStemMix: (kind: string, patch: Partial<StemMixChannelState>) => void
  onSplitStems: (engine: 'bsroformer' | 'htdemucs_6stems') => void
  onRestoreAudio: () => void
  onPushStemsToTimeline: () => void
  onSliceVocalsForShots: () => void
  // Score / ABC
  abcText: string
  onChangeAbcText: (val: string) => void
  abcMetrics: AbcMetricsSnapshot | null
  bpm: number
  onComposeScore: () => void
  onTranscribeScore: () => void
  onInspectAbc: () => void
  onInstrumentalizeAbc: () => void
  onStripAbcChords: () => void
  onRenderAbcSong: () => void
  // Karaoke + MV
  karaokeLang: 'zh' | 'ja' | 'ko' | 'en'
  onChangeKaraokeLang: (v: 'zh' | 'ja' | 'ko' | 'en') => void
  karaokeEngine: 'auto' | 'qwen3_forced_aligner' | 'crisperwhisper'
  onChangeKaraokeEngine: (v: 'auto' | 'qwen3_forced_aligner' | 'crisperwhisper') => void
  karaokeVadSnap: boolean
  onChangeKaraokeVadSnap: (v: boolean) => void
  qwenAlignerReady: boolean
  onRequestInstallQwen: () => void
  onAlignKaraoke: () => void
  karaokeVadSummary: { engine: string; repaired: number; silCleared: number; maxShift: number } | null
  karaokeCues: KaraokeCueRow[]
  currentTimeSec: number
  onJumpToSec: (sec: number) => void
  mvGenreKey: string
  onChangeMvGenreKey: (gk: string) => void
  mvSkillKey: string
  onChangeMvSkillKey: (sk: string) => void
  mvRenderTier: 'fast' | 'balanced' | 'cinema_1344' | 'hero_1088'
  onChangeMvRenderTier: (t: 'fast' | 'balanced' | 'cinema_1344' | 'hero_1088') => void
  mvTwoStep: boolean
  onChangeMvTwoStep: (v: boolean) => void
  mvRealBeats: boolean
  onChangeMvRealBeats: (v: boolean) => void
  mvFilmLook: boolean
  onChangeMvFilmLook: (v: boolean) => void
  mvKaraoke: boolean
  onChangeMvKaraoke: (v: boolean) => void
  mvBusy: boolean
  mvPlan: MvStoryboardPlan | null
  mvAudit: MvStoryboardAuditResult | null
  mvCompiled: MvCompiledShotPrompt[]
  onMvPlan: () => void
  onMvCheck: () => void
  onMvCompile: () => void
  onMvRenderPlan: () => void
  onMvSlice: () => void
  onMvAssemble: () => void
  regional: RegionalScorePanelProps
}

const DEFAULT_STEM_LANES: ReadonlyArray<{
  kind: string
  labelKey: StudioTranslationKey
  sub: string
  color: string
}> = [
  { kind: 'vocals', labelKey: 'musicStemKindVocals', sub: 'Vocals', color: '#f5d98e' },
  { kind: 'drums', labelKey: 'musicStemKindDrums', sub: 'Drums', color: '#fb923c' },
  { kind: 'bass', labelKey: 'musicStemKindBass', sub: 'Bass', color: '#34d399' },
  { kind: 'guitar', labelKey: 'musicStemKindGuitar', sub: 'Guitar', color: '#38bdf8' },
  { kind: 'piano', labelKey: 'musicStemKindPiano', sub: 'Piano', color: '#a78bfa' },
  { kind: 'other', labelKey: 'musicStemKindOther', sub: 'Other', color: '#94a3b8' }
]

export const MusicPostDrawer: React.FC<MusicPostDrawerProps> = ({
  lang,
  open,
  activeTab,
  onChangeTab,
  onClose,
  busyAction,
  inputAudioPath,
  onChangeInputAudioPath,
  audioAssets,
  currentProgress,
  onSeekRatio,
  stemResults,
  stemMixer,
  onUpdateStemMix,
  onSplitStems,
  onRestoreAudio,
  onPushStemsToTimeline,
  onSliceVocalsForShots,
  abcText,
  onChangeAbcText,
  abcMetrics,
  bpm,
  onComposeScore,
  onTranscribeScore,
  onInspectAbc,
  onInstrumentalizeAbc,
  onStripAbcChords,
  onRenderAbcSong,
  karaokeLang,
  onChangeKaraokeLang,
  karaokeEngine,
  onChangeKaraokeEngine,
  karaokeVadSnap,
  onChangeKaraokeVadSnap,
  qwenAlignerReady,
  onRequestInstallQwen,
  onAlignKaraoke,
  karaokeVadSummary,
  karaokeCues,
  currentTimeSec,
  onJumpToSec,
  mvGenreKey,
  onChangeMvGenreKey,
  mvSkillKey,
  onChangeMvSkillKey,
  mvRenderTier,
  onChangeMvRenderTier,
  mvTwoStep,
  onChangeMvTwoStep,
  mvRealBeats,
  onChangeMvRealBeats,
  mvFilmLook,
  onChangeMvFilmLook,
  mvKaraoke,
  onChangeMvKaraoke,
  mvBusy,
  mvPlan,
  mvAudit,
  mvCompiled,
  onMvPlan,
  onMvCheck,
  onMvCompile,
  onMvRenderPlan,
  onMvSlice,
  onMvAssemble,
  regional
}) => {
  const { t } = useStudioI18n(lang)
  const isZh = lang === 'zh-CN'
  const isBusy = Boolean(busyAction)

  const [synthTimbre, setSynthTimbre] = useState<SoftSynthTimbre>('piano')
  const [synthPlaying, setSynthPlaying] = useState(false)
  const synthStopRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    return () => {
      synthStopRef.current?.()
    }
  }, [])

  const stemWaveCache = useMemo(() => {
    const out: Record<string, number[]> = {}
    for (const lane of DEFAULT_STEM_LANES) {
      out[lane.kind] = generateGentlePlaceholderPeaks(`stem-${lane.kind}-${inputAudioPath}`, 28)
    }
    return out
  }, [inputAudioPath])

  if (!open) return null

  const toggleSynthPreview = () => {
    if (synthPlaying) {
      synthStopRef.current?.()
      synthStopRef.current = null
      setSynthPlaying(false)
      return
    }
    setSynthPlaying(true)
    synthStopRef.current = playAbcSynthPreview(abcText, bpm, synthTimbre, (_cur, _tot, playing) => {
      if (!playing) {
        setSynthPlaying(false)
        synthStopRef.current = null
      }
    })
  }

  const activeMother =
    MV_STYLE_MOTHER_PRESETS.find((p) => p.skillKey === mvSkillKey) ?? MV_STYLE_MOTHER_PRESETS[0]

  return (
    <aside className="ms-drawer-overlay" data-testid="music-post-drawer" role="dialog" aria-label={t('musicDrawerTitle')}>
      <div className="ms-drawer-head">
        <div className="ms-drawer-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stems'}
            data-testid="music-tab-stems"
            className={`ms-drawer-tab ${activeTab === 'stems' ? 'active' : ''}`}
            onClick={() => onChangeTab('stems')}
          >
            {t('musicDrawerTabStems')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'score'}
            data-testid="music-tab-abc"
            className={`ms-drawer-tab ${activeTab === 'score' ? 'active' : ''}`}
            onClick={() => onChangeTab('score')}
          >
            {t('musicDrawerTabScore')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'regional'}
            data-testid="music-tab-regional"
            className={`ms-drawer-tab ${activeTab === 'regional' ? 'active' : ''}`}
            onClick={() => onChangeTab('regional')}
          >
            {t('musicRegionalTab')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mv'}
            data-testid="music-tab-karaoke"
            className={`ms-drawer-tab ${activeTab === 'mv' ? 'active' : ''}`}
            onClick={() => onChangeTab('mv')}
          >
            {t('musicDrawerTabMv')}
          </button>
        </div>

        <button
          type="button"
          className="ms-icon-btn"
          data-testid="music-drawer-close-btn"
          aria-label={t('commonClose')}
          onClick={onClose}
        >
          <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1 }}>×</span>
        </button>
      </div>

      <div className="ms-drawer-body">
        {/* Source audio bar shared by all tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="text"
            className="inspector-select mono"
            style={{ flex: 1, minWidth: 0, cursor: 'text' }}
            data-testid="music-audio-path-input"
            value={inputAudioPath}
            placeholder={t('musicAudioPathPh')}
            onChange={(e) => onChangeInputAudioPath(e.target.value)}
          />
          {audioAssets.length > 0 && (
            <select
              className="inspector-select"
              style={{ maxWidth: 160 }}
              data-testid="music-audio-asset-select"
              value=""
              onChange={(e) => {
                if (e.target.value) onChangeInputAudioPath(e.target.value)
              }}
            >
              <option value="">{t('musicPickAssetLabel')}</option>
              {audioAssets.map((a) => (
                <option key={a.id} value={a.filePath}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Tab 1: Stems & 6-Track Synchronized Mixer */}
        {activeTab === 'stems' && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-stems-bsroformer-btn"
                disabled={isBusy}
                onClick={() => onSplitStems('bsroformer')}
              >
                {t('musicStemsBsRoformerBtn')}
              </button>
              <button
                type="button"
                className="ms-chip active"
                data-testid="music-stems-6stems-btn"
                disabled={isBusy}
                onClick={() => onSplitStems('htdemucs_6stems')}
              >
                {t('musicStems6StemsBtn')}
              </button>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-btn-restore-audio"
                disabled={isBusy}
                onClick={onRestoreAudio}
              >
                {t('musicBtnRestoreAudio')}
              </button>
            </div>

            <div className="ms-stem-lane-wrap" data-testid="music-stems-result-list">
              {DEFAULT_STEM_LANES.map((lane) => {
                const mix = stemMixer[lane.kind] ?? { id: lane.kind, muted: false, solo: false, gain: 1.0 }
                const matchFile = stemResults.find((s) => s.kind.toLowerCase().includes(lane.kind))
                const bars = stemWaveCache[lane.kind] || []
                return (
                  <div
                    key={lane.kind}
                    data-testid={`music-stem-lane-${lane.kind}`}
                    className={`ms-stem-row ${mix.muted ? 'is-muted' : ''}`}
                  >
                    <div className="ms-stem-name-col">
                      <span className="ms-stem-color-bar" style={{ background: lane.color }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, color: 'var(--ms-ink)', fontWeight: 500 }}>
                          {t(lane.labelKey)}
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--ms-ink-muted)' }}>
                          {matchFile ? '48kHz' : lane.sub}
                        </div>
                      </div>
                    </div>

                    <div className="ms-stem-ms-btns">
                      <button
                        type="button"
                        data-testid={`music-stem-mute-${lane.kind}`}
                        className={`ms-ms-btn ${mix.muted ? 'is-mute' : ''}`}
                        onClick={() => onUpdateStemMix(lane.kind, { muted: !mix.muted })}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        data-testid={`music-stem-solo-${lane.kind}`}
                        className={`ms-ms-btn ${mix.solo ? 'is-solo' : ''}`}
                        onClick={() => onUpdateStemMix(lane.kind, { solo: !mix.solo })}
                      >
                        S
                      </button>
                    </div>

                    <input
                      type="range"
                      className="ms-stem-slider"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={mix.gain}
                      aria-label={lane.sub}
                      onChange={(e) => onUpdateStemMix(lane.kind, { gain: Number(e.target.value) })}
                    />

                    <div
                      className="ms-stem-wave"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect()
                        if (rect.width > 0) {
                          onSeekRatio(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)))
                        }
                      }}
                    >
                      {bars.map((amp, idx) => (
                        <span
                          key={idx}
                          style={{
                            flex: 1,
                            minWidth: 2,
                            height: `${Math.round(amp * 100)}%`,
                            borderRadius: 999,
                            background: idx / bars.length <= currentProgress ? lane.color : 'var(--ms-line-strong)',
                            opacity: idx / bars.length <= currentProgress ? 0.85 : 0.45
                          }}
                        />
                      ))}
                      <span
                        className="ms-stem-playhead"
                        style={{ left: `${(currentProgress * 100).toFixed(1)}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {activeTab === 'regional' && <RegionalScorePanel idPrefix="music-regional" {...regional} />}

        {/* Score & ABC Soft-Synth */}
        {activeTab === 'score' && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="ms-chip active"
                data-testid="music-abc-synth-btn"
                onClick={toggleSynthPreview}
              >
                <StudioIcon name={synthPlaying ? 'pause' : 'play'} size={10} />{' '}
                {synthPlaying ? t('musicAbcSynthStop') : t('musicAbcSynthPlay')}
              </button>
              <div className="ms-seg">
                {(['piano', 'epiano', 'guitar'] as SoftSynthTimbre[]).map((tb) => (
                  <button
                    key={tb}
                    type="button"
                    className={`ms-seg-btn ${synthTimbre === tb ? 'active' : ''}`}
                    onClick={() => setSynthTimbre(tb)}
                  >
                    {tb === 'piano'
                      ? t('musicTimbrePiano')
                      : tb === 'epiano'
                        ? t('musicTimbreEpiano')
                        : t('musicTimbreGuitar')}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-btn-compose-score"
                disabled={isBusy}
                onClick={onComposeScore}
              >
                {t('musicBtnComposeScore')}
              </button>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-btn-transcribe-score"
                disabled={isBusy}
                onClick={onTranscribeScore}
              >
                {t('musicBtnTranscribeScore')}
              </button>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-abc-inspect-btn"
                disabled={isBusy}
                onClick={onInspectAbc}
              >
                {t('musicAbcInspectBtn')}
              </button>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-abc-instrumentalize-btn"
                disabled={isBusy}
                onClick={onInstrumentalizeAbc}
              >
                {t('musicAbcInstrumentalizeBtn')}
              </button>
              <button
                type="button"
                className="ms-chip"
                data-testid="music-abc-strip-btn"
                disabled={isBusy}
                onClick={onStripAbcChords}
              >
                {t('musicAbcStripBtn')}
              </button>
            </div>

            <textarea
              className="ms-abc-editor mono"
              data-testid="music-abc-editor"
              value={abcText}
              placeholder={t('musicAbcEditorPh')}
              onChange={(e) => onChangeAbcText(e.target.value)}
            />

            {abcMetrics ? (
              <div className="ms-metrics-4" data-testid="music-abc-metrics">
                <div className="ms-metric-tile">
                  <span>{t('musicAbcMetricNotes')}</span>
                  <b className="mono">{abcMetrics.notes}</b>
                </div>
                <div className="ms-metric-tile">
                  <span>{t('musicAbcMetricBars')}</span>
                  <b className="mono">{abcMetrics.bars}</b>
                </div>
                <div className="ms-metric-tile">
                  <span>{t('musicAbcMetricKey')}</span>
                  <b className="mono">{abcMetrics.key}</b>
                </div>
                <div className="ms-metric-tile">
                  <span>{t('musicAbcMetricDuration')}</span>
                  <b className="mono">{abcMetrics.duration}</b>
                </div>
              </div>
            ) : (
              <span style={{ fontSize: 11.5, color: 'var(--ms-ink-muted)' }}>{t('musicAbcInspectEmpty')}</span>
            )}
          </>
        )}

        {/* Tab 3: Qwen3+VAD Word-Level Karaoke & Record-Grade MV Pipeline */}
        {activeTab === 'mv' && (
          <>
            <div className="ms-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 12.5 }}>{t('musicKaraokeSectionTitle')}</strong>
                <span
                  data-testid="music-karaoke-qwen-status"
                  style={{
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: qwenAlignerReady ? 'rgba(16,185,129,0.14)' : 'var(--ms-elevated)',
                    color: qwenAlignerReady ? 'var(--green, #10b981)' : 'var(--ms-ink-dim)'
                  }}
                >
                  {qwenAlignerReady ? t('musicKaraokeQwenReady') : t('musicKaraokeQwenMissing')}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <select
                  className="inspector-select"
                  data-testid="music-karaoke-engine-select"
                  value={karaokeEngine}
                  onChange={(e) =>
                    onChangeKaraokeEngine(e.target.value as 'auto' | 'qwen3_forced_aligner' | 'crisperwhisper')
                  }
                >
                  <option value="auto">{t('musicKaraokeEngineAuto')}</option>
                  <option value="qwen3_forced_aligner">{t('musicKaraokeEngineQwen')}</option>
                  <option value="crisperwhisper">{t('musicKaraokeEngineCrisper')}</option>
                </select>

                <select
                  className="inspector-select"
                  data-testid="music-karaoke-lang-select"
                  value={karaokeLang}
                  onChange={(e) => onChangeKaraokeLang(e.target.value as 'zh' | 'ja' | 'ko' | 'en')}
                >
                  <option value="zh">zh-CN</option>
                  <option value="ja">ja</option>
                  <option value="ko">ko</option>
                  <option value="en">en</option>
                </select>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="music-karaoke-vad-toggle"
                    checked={karaokeVadSnap}
                    onChange={(e) => onChangeKaraokeVadSnap(e.target.checked)}
                  />
                  <span>{t('musicKaraokeVadSnapLabel')}</span>
                </label>

                {!qwenAlignerReady && (
                  <button
                    type="button"
                    className="ms-chip"
                    data-testid="music-karaoke-qwen-install-btn"
                    disabled={isBusy}
                    onClick={onRequestInstallQwen}
                  >
                    {t('musicKaraokeInstallQwenBtn')}
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <button
                  type="button"
                  className="ms-cta-btn"
                  style={{ height: 28, fontSize: 11.5 }}
                  data-testid="music-karaoke-align-btn"
                  disabled={isBusy}
                  onClick={onAlignKaraoke}
                >
                  <StudioIcon name="message" size={12} />
                  <span>{t('musicKaraokeAlignBtn')}</span>
                </button>
                {karaokeVadSummary && (
                  <span
                    data-testid="music-karaoke-vad-badge"
                    className="mono"
                    style={{ fontSize: 10.5, color: 'var(--green, #10b981)' }}
                  >
                    {t('musicKaraokeVadBadge')
                      .replace('{repaired}', String(karaokeVadSummary.repaired))
                      .replace('{sil}', String(karaokeVadSummary.silCleared))
                      .replace('{shift}', karaokeVadSummary.maxShift.toFixed(2))}
                  </span>
                )}
              </div>

              {karaokeCues.length > 0 && (
                <div
                  data-testid="music-karaoke-cue-list"
                  style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 150, overflowY: 'auto' }}
                >
                  {karaokeCues.map((cue, idx) => {
                    const active = currentTimeSec >= cue.startSec && currentTimeSec <= cue.endSec
                    return (
                      <button
                        key={`${cue.startSec}-${idx}`}
                        type="button"
                        className={`ms-cue-item ${active ? 'active' : ''}`}
                        onClick={() => onJumpToSec(cue.startSec)}
                      >
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--ms-ink-muted)' }}>
                          {cue.startSec.toFixed(2)}s
                        </span>
                        <span style={{ fontSize: 12, flex: 1 }}>{cue.text}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Record-grade MV Pipeline */}
            <div className="ms-box" data-testid="music-pane-mv">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 12.5 }}>{t('musicTabMv')}</strong>
                {mvAudit && (
                  <span className="mono" style={{ fontSize: 11, color: mvAudit.ok ? 'var(--green, #10b981)' : 'var(--amber, #f59e0b)' }}>
                    {t('musicMvGateSummary', {
                      score: mvAudit.score,
                      errors: mvAudit.errorCount,
                      warnings: mvAudit.warningCount
                    })}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <select
                  className="inspector-select"
                  data-testid="music-mv-genre-select"
                  value={mvGenreKey}
                  onChange={(e) => onChangeMvGenreKey(e.target.value)}
                >
                  {MV_GENRE_MAPPINGS.map((g) => (
                    <option key={g.genreKey} value={g.genreKey}>
                      {isZh ? g.nameZh : g.nameEn}
                    </option>
                  ))}
                </select>
                <select
                  className="inspector-select"
                  data-testid="music-mv-skill-select"
                  value={mvSkillKey}
                  onChange={(e) => onChangeMvSkillKey(e.target.value)}
                >
                  {MV_STYLE_MOTHER_PRESETS.map((p) => (
                    <option key={p.skillKey} value={p.skillKey}>
                      {isZh ? p.nameZh : p.nameEn}
                    </option>
                  ))}
                </select>
                <select
                  className="inspector-select"
                  data-testid="music-mv-tier-select"
                  value={mvRenderTier}
                  onChange={(e) =>
                    onChangeMvRenderTier(e.target.value as 'fast' | 'balanced' | 'cinema_1344' | 'hero_1088')
                  }
                >
                  <option value="fast">960×544</option>
                  <option value="balanced">1280×720</option>
                  <option value="cinema_1344">1344×768 Cinema</option>
                  <option value="hero_1088">1920×1088 Hero</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                {activeMother.paletteHex.map((hx) => (
                  <span
                    key={hx}
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: hx,
                      border: '1px solid rgba(255,255,255,0.2)'
                    }}
                  />
                ))}
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ms-ink-muted)', marginLeft: 4 }}>
                  {activeMother.recommendedLookId}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, color: 'var(--ms-ink-dim)' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={mvTwoStep} onChange={(e) => onChangeMvTwoStep(e.target.checked)} />
                  <span>{t('musicMvTwoStepLabel')}</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={mvRealBeats} onChange={(e) => onChangeMvRealBeats(e.target.checked)} />
                  <span>{t('musicMvRealBeatsLabel')}</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={mvFilmLook} onChange={(e) => onChangeMvFilmLook(e.target.checked)} />
                  <span>{t('musicMvFilmLookLabel')}</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={mvKaraoke} onChange={(e) => onChangeMvKaraoke(e.target.checked)} />
                  <span>{t('musicMvUseKaraokeLabel')}</span>
                </label>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className="ms-chip active"
                  data-testid="music-mv-plan-btn"
                  disabled={mvBusy}
                  onClick={onMvPlan}
                >
                  {t('musicMvPlanBtn')}
                </button>
                <button
                  type="button"
                  className="ms-chip"
                  data-testid="music-mv-check-btn"
                  disabled={mvBusy || !mvPlan}
                  onClick={onMvCheck}
                >
                  {t('musicMvCheckBtn')}
                </button>
                <button
                  type="button"
                  className="ms-chip"
                  data-testid="music-mv-compile-btn"
                  disabled={mvBusy || !mvPlan}
                  onClick={onMvCompile}
                >
                  {t('musicMvCompileBtn')}
                </button>
                <button
                  type="button"
                  className="ms-chip"
                  data-testid="music-mv-render-plan-btn"
                  disabled={mvBusy || !mvPlan}
                  onClick={onMvRenderPlan}
                >
                  {t('musicMvRenderPlanBtn')}
                </button>
                <button
                  type="button"
                  className="ms-chip"
                  data-testid="music-mv-slice-btn"
                  disabled={mvBusy || !mvPlan}
                  onClick={onMvSlice}
                >
                  {t('musicMvSliceBtn')}
                </button>
                <button
                  type="button"
                  className="ms-chip"
                  data-testid="music-mv-assemble-btn"
                  disabled={mvBusy || !mvPlan}
                  onClick={onMvAssemble}
                >
                  {t('musicMvAssembleBtn')}
                </button>
              </div>

              {mvPlan && (
                <div
                  data-testid="music-mv-storyboard-list"
                  style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto' }}
                >
                  {mvPlan.shots.map((s) => (
                    <div
                      key={s.shotId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11,
                        padding: '4px 6px',
                        borderRadius: 6,
                        background: 'var(--ms-elevated)'
                      }}
                    >
                      <span className="mono" style={{ fontWeight: 600 }}>{s.shotId}</span>
                      <span style={{ color: 'var(--ms-ink-dim)' }}>{s.section}</span>
                      <span className="mono" style={{ color: 'var(--ms-ink-muted)' }}>
                        {s.startSec.toFixed(1)}-{s.endSec.toFixed(1)}s
                      </span>
                      <span className="mono">{s.shotScale}</span>
                      {s.lipSync && (
                        <span style={{ marginLeft: 'auto', color: 'var(--ms-gold)', fontSize: 10 }}>
                          {t('musicMvLipSyncBadge')}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {mvCompiled.length > 0 && (
                <div data-testid="music-mv-prompts-box" style={{ fontSize: 10.5, color: 'var(--ms-ink-muted)' }}>
                  {t('musicMvPromptsTitle', { count: mvCompiled.length })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Drawer Footer */}
      <div className="ms-drawer-footer">
        {activeTab === 'stems' && (
          <>
            <button
              type="button"
              className="ms-chip"
              data-testid="music-slice-vocals-btn"
              disabled={isBusy}
              onClick={onSliceVocalsForShots}
            >
              {t('musicSliceVocalsBtn')}
            </button>
            <button
              type="button"
              className="ms-mode-link"
              onClick={() => onChangeTab('mv')}
            >
              {t('musicGoKaraokeLink')}
            </button>
            <button
              type="button"
              className="ms-cta-btn"
              style={{ height: 28, fontSize: 11.5 }}
              data-testid="music-stems-push-timeline-btn"
              disabled={isBusy}
              onClick={onPushStemsToTimeline}
            >
              {t('musicStemsPushTimelineBtn')}
            </button>
          </>
        )}
        {activeTab === 'score' && (
          <>
            <span style={{ fontSize: 11, color: 'var(--ms-ink-muted)' }}>{t('musicAbcDesc')}</span>
            <button
              type="button"
              className="ms-cta-btn"
              style={{ height: 28, fontSize: 11.5 }}
              disabled={isBusy}
              onClick={onRenderAbcSong}
            >
              {t('musicRenderAbcBtn')}
            </button>
          </>
        )}
        {activeTab === 'mv' && (
          <>
            <span data-testid="music-karaoke-cjk-hint" style={{ fontSize: 11, color: 'var(--ms-ink-muted)' }}>{t('musicKaraokeCjkLockHint')}</span>
            <button type="button" className="ms-chip" onClick={onClose}>
              {t('commonClose')}
            </button>
          </>
        )}
      </div>
    </aside>
  )
}
