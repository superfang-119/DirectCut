// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import {
  buildMediaUrl,
  type LocaleEntry,
  type LocaleShotLine,
  type LocalizationState,
  type ProjectAuditReport,
  type ShareExportManifest,
  type StudioProject,
  type StudioSubtitleCue
} from '../studioTypes'
import { tStudio, useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { ForensicQaPanel } from './ForensicQaPanel'
import '../styles/studio-workbenches-b.css'

export type ExportPlatformPresetId =
  | 'reelshort_9x16'
  | 'bilibili_youtube_16x9'
  | 'douyin_tiktok_subtitled'

export type ExportShareSectionMode = 'all' | 'localization' | 'share'

interface PlatformPresetSpec {
  id: ExportPlatformPresetId
  label: string
  ratioHint: string
  summary: string
}

const TARGET_LOCALE_SPECS: Array<{ locale: string; labelKey: StudioTranslationKey }> = [
  { locale: 'en-US', labelKey: 'exportLocaleEnUs' },
  { locale: 'ja-JP', labelKey: 'exportLocaleJaJp' },
  { locale: 'ko-KR', labelKey: 'exportLocaleKoKr' },
  { locale: 'es-ES', labelKey: 'exportLocaleEsEs' }
]

export interface ExportShareViewProps {
  lang?: UILanguage
  project: StudioProject | null
  projectFilePath: string
  subtitles: StudioSubtitleCue[]
  busy: boolean
  /** Optional partition selector for DeliverStage sub-views (default: 'all') */
  sectionMode?: ExportShareSectionMode
  onRefreshState: () => Promise<void>
  onExportBundle: () => Promise<void>
  /** @deprecated Cross-process handoff removed in DirectCut v2.0.0; kept optional for call-site compatibility */
  onSendToDirectCut?: () => Promise<void>
  onRunAudit: () => Promise<void>
  onNotify: (msg: string, err?: boolean) => void
}

export const ExportShareView: React.FC<ExportShareViewProps> = ({
  lang,
  project,
  projectFilePath,
  subtitles,
  busy,
  sectionMode = 'all',
  onRefreshState,
  onExportBundle,
  onRunAudit,
  onNotify
}) => {
  const { lang: activeLang, t } = useStudioI18n(lang)

  const platformPresets = useMemo<PlatformPresetSpec[]>(
    () => [
      {
        id: 'reelshort_9x16',
        label: tStudio(activeLang, 'exportPresetReelShortLabel'),
        ratioHint: tStudio(activeLang, 'exportPresetReelShortRatio'),
        summary: tStudio(activeLang, 'exportPresetReelShortSummary')
      },
      {
        id: 'bilibili_youtube_16x9',
        label: tStudio(activeLang, 'exportPresetBiliYtLabel'),
        ratioHint: tStudio(activeLang, 'exportPresetBiliYtRatio'),
        summary: tStudio(activeLang, 'exportPresetBiliYtSummary')
      },
      {
        id: 'douyin_tiktok_subtitled',
        label: tStudio(activeLang, 'exportPresetDouyinTikTokLabel'),
        ratioHint: tStudio(activeLang, 'exportPresetDouyinTikTokRatio'),
        summary: tStudio(activeLang, 'exportPresetDouyinTikTokSummary')
      }
    ],
    [activeLang]
  )

  const targetLocalePresets = useMemo(
    () => TARGET_LOCALE_SPECS.map((sp) => ({ locale: sp.locale, label: tStudio(activeLang, sp.labelKey) })),
    [activeLang]
  )

  const [platformPreset, setPlatformPreset] = useState<ExportPlatformPresetId>('bilibili_youtube_16x9')
  const [generatingManifest, setGeneratingManifest] = useState(false)
  const [manifest, setManifest] = useState<ShareExportManifest | null>(null)

  const [templateName, setTemplateName] = useState(() =>
    project?.name ? t('exportDefaultTplName', { name: project.name }) : t('exportFallbackTplName')
  )
  const [templateCategory, setTemplateCategory] = useState('short-drama')
  const [templateDesc, setTemplateDesc] = useState('')
  const [savingTemplate, setSavingTemplate] = useState(false)

  const [inlineAudit, setInlineAudit] = useState<ProjectAuditReport | null>(null)
  const [activeTab, setActiveTab] = useState<'share' | 'localization'>('share')
  const [localization, setLocalization] = useState<LocalizationState | null>(() => project?.localization || null)
  const [selectedLocale, setSelectedLocale] = useState<string>('en-US')
  const [locBusy, setLocBusy] = useState(false)
  const [exportedSrts, setExportedSrts] = useState<Array<{ locale: string; srtPath: string }>>([])
  const [localizedExports, setLocalizedExports] = useState<Array<{ locale: string; outputPath: string; srtPath?: string }>>([])

  const effectiveView: 'share' | 'localization' =
    sectionMode === 'localization'
      ? 'localization'
      : sectionMode === 'share'
        ? 'share'
        : activeTab

  useEffect(() => {
    if (project?.localization) {
      setLocalization(project.localization)
    }
  }, [project?.localization])

  useEffect(() => {
    if (effectiveView !== 'localization') return
    void window.directStudio
      .callTool<{ localization?: LocalizationState }>('manage_localization', { action: 'get' })
      .then((res) => {
        if (res.ok && res.data?.localization) {
          setLocalization(res.data.localization)
          if (res.data.localization.locales[0] && !res.data.localization.locales.some((l) => l.locale === selectedLocale)) {
            setSelectedLocale(res.data.localization.locales[0].locale)
          }
        }
      })
  }, [effectiveView])

  const activeLocaleEntry: LocaleEntry | null = useMemo(
    () => localization?.locales?.find((l) => l.locale === selectedLocale) || localization?.locales?.[0] || null,
    [localization, selectedLocale]
  )

  const handleInitLocale = async (locale: string) => {
    setLocBusy(true)
    try {
      const res = await window.directStudio.callTool<{ localization?: LocalizationState }>('manage_localization', {
        action: 'auto_init_locale',
        locale
      })
      if (!res.ok) {
        onNotify(res.error || t('exportNotifyInitLocaleFail', { locale }), true)
        return
      }
      if (res.data?.localization) setLocalization(res.data.localization)
      setSelectedLocale(locale)
      await onRefreshState()
      onNotify(t('exportNotifyInitLocaleOk', { locale }))
    } finally {
      setLocBusy(false)
    }
  }

  const handleUpdateLocaleLine = async (locale: string, shotId: string, patch: Partial<LocaleShotLine>) => {
    const entry = localization?.locales.find((l) => l.locale === locale)
    if (!entry) return
    const nextLines = entry.lines.map((ln) => (ln.shotId === shotId ? { ...ln, ...patch } : ln))
    setLocalization((prev) =>
      prev
        ? { ...prev, locales: prev.locales.map((l) => (l.locale === locale ? { ...l, lines: nextLines } : l)) }
        : prev
    )
    await window.directStudio.callTool('manage_localization', {
      action: 'upsert_locale',
      locale,
      lines: nextLines
    })
  }

  const handleSyncLocaleVoiceover = async (locale: string, shotId: string) => {
    setLocBusy(true)
    try {
      const res = await window.directStudio.callTool<{ localization?: LocalizationState; audioPath?: string }>(
        'manage_localization',
        {
          action: 'sync_voiceover',
          locale,
          shotId,
          engine: 'auto'
        }
      )
      if (!res.ok) {
        onNotify(res.error || t('exportNotifyVoiceFail', { locale }), true)
        return
      }
      if (res.data?.localization) setLocalization(res.data.localization)
      await onRefreshState()
      onNotify(t('exportNotifyVoiceOk', { locale }))
    } finally {
      setLocBusy(false)
    }
  }

  const handleSyncLocaleLipSync = async (locale: string, shotId: string) => {
    setLocBusy(true)
    try {
      const res = await window.directStudio.callTool<{ localization?: LocalizationState; failed?: string[] }>('manage_localization', {
        action: 'sync_lip_sync', locale, shotId
      })
      if (!res.ok || (res.data?.failed?.length || 0) > 0) {
        onNotify(res.error || t('exportNotifyLipSyncFail', { locale }), true)
        return
      }
      if (res.data?.localization) setLocalization(res.data.localization)
      await onRefreshState()
      onNotify(t('exportNotifyLipSyncOk', { locale }))
    } finally {
      setLocBusy(false)
    }
  }

  const handleExportLocalizedVersions = async () => {
    setLocBusy(true)
    try {
      const res = await window.directStudio.callTool<{ files?: Array<{ locale: string; outputPath: string; srtPath?: string }> }>('manage_delivery_pack', {
        action: 'export_localized_versions',
        locales: localization?.locales.map((entry) => entry.locale) || []
      })
      if (!res.ok || !res.data?.files) {
        onNotify(res.error || t('exportNotifyLocalizedFail'), true)
        return
      }
      setLocalizedExports(res.data.files)
      onNotify(t('exportNotifyLocalizedOk', { count: res.data.files.length }))
    } finally {
      setLocBusy(false)
    }
  }

  const handleExportSrtBundle = async () => {
    setLocBusy(true)
    try {
      const res = await window.directStudio.callTool<{
        files?: Array<{ locale: string; srtPath?: string; path?: string }>
        srtPaths?: string[]
        localization?: LocalizationState
      }>('manage_localization', {
        action: 'export_srt_bundle'
      })
      if (!res.ok) {
        onNotify(res.error || t('exportNotifySrtFail'), true)
        return
      }
      if (res.data?.localization) setLocalization(res.data.localization)
      const list = (res.data?.files || []).map((f) => ({
        locale: f.locale,
        srtPath: f.srtPath || f.path || ''
      })).filter((x) => Boolean(x.srtPath))
      const fallbackList = list.length > 0
        ? list
        : (res.data?.srtPaths || []).map((p, i) => ({
            locale: localization?.locales[i]?.locale || `locale_${i + 1}`,
            srtPath: p
          }))
      setExportedSrts(fallbackList)
      onNotify(t('exportNotifySrtOk', { count: fallbackList.length }))
    } finally {
      setLocBusy(false)
    }
  }

  const shots = project?.shots || []
  const assets = project?.assets || []

  const metrics = useMemo(() => {
    const totalShots = shots.length
    let renderedShots = 0
    let totalFrames = 0
    let audioCovered = 0
    let dialogueCount = 0

    for (const s of shots) {
      const hasTake = s.takes.length > 0
      if (hasTake) renderedShots++
      totalFrames += s.frames || 56
      const hasAudioRef = s.refs.some((r) => r.role === 'audio') || s.takes.some((tk) => tk.hasAudio) || s.generateAudio
      if (hasAudioRef) audioCovered++
      if ((s.dialogue || '').trim()) dialogueCount++
    }
    const fps = project?.targetFps || 24
    const estDurationSec = totalFrames / Math.max(1, fps)
    const renderedPct = totalShots > 0 ? Math.round((renderedShots / totalShots) * 100) : 0
    const audioPct = totalShots > 0 ? Math.round((audioCovered / totalShots) * 100) : 0
    const subtitlePct =
      dialogueCount > 0
        ? Math.min(100, Math.round((subtitles.length / dialogueCount) * 100))
        : subtitles.length > 0
          ? 100
          : 0

    return {
      totalShots,
      renderedShots,
      renderedPct,
      estDurationSec,
      audioCovered,
      audioPct,
      subtitleCount: subtitles.length,
      subtitlePct
    }
  }, [project?.targetFps, shots, subtitles.length])

  const latestRenderedPreview = useMemo(() => {
    for (let i = shots.length - 1; i >= 0; i -= 1) {
      const s = shots[i]
      const activeTake = s.takes.find((tk) => tk.id === s.activeTakeId) || s.takes[s.takes.length - 1]
      if (activeTake?.outputPath) {
        return {
          code: s.code,
          title: s.title,
          outputPath: activeTake.outputPath
        }
      }
    }
    return null
  }, [shots])

  const activePresetMeta = platformPresets.find((p) => p.id === platformPreset) || platformPresets[0]

  const handleExportShareManifest = async () => {
    setGeneratingManifest(true)
    try {
      const res = await window.directStudio.callTool<ShareExportManifest>('list_recent_projects', {
        action: 'export_share_manifest',
        projectPath: projectFilePath || undefined,
        name: project?.name || 'DirectCut Project',
        shotCount: shots.length,
        aspectRatio: `${project?.targetWidth || 960}x${project?.targetHeight || 544}`,
        outputPath: latestRenderedPreview?.outputPath || undefined,
        platformPreset
      })
      if (!res.ok || !res.data) {
        onNotify(res.error || t('exportNotifyManifestFail'), true)
        return
      }
      setManifest(res.data)
      onNotify(
        t('exportNotifyManifestOk', { file: res.data.markdownPath.split(/[\\/]/).pop() || '' })
      )
    } finally {
      setGeneratingManifest(false)
    }
  }

  const handleSaveAsTemplate = async () => {
    const name = templateName.trim() || t('exportDefaultTplName', { name: project?.name || 'DirectCut' })
    setSavingTemplate(true)
    try {
      const res = await window.directStudio.callTool('manage_templates', {
        action: 'save_current',
        name,
        category: templateCategory,
        description:
          templateDesc.trim() ||
          t('exportDefaultTplDesc', { name: project?.name || 'Untitled DirectCut', count: shots.length }),
        badge: t('exportTplBadgeDefault'),
        tags: [t('exportTplTagDefault'), activePresetMeta.ratioHint.split('·')[0].trim()]
      })
      if (!res.ok) {
        onNotify(res.error || t('exportNotifySaveTplFail'), true)
        return
      }
      await onRefreshState()
      onNotify(t('exportNotifySaveTplOk', { name }))
    } finally {
      setSavingTemplate(false)
    }
  }

  const handleQuickInlineAudit = async () => {
    const r = await window.directStudio.callTool<ProjectAuditReport>('lint_h3_prompt', {
      scope: 'project',
      tier: 'draft'
    })
    if (r.ok && r.data) {
      setInlineAudit(r.data)
      onNotify(
        r.data.ok
          ? t('exportNotifyAuditOk', { total: r.data.totalShots, warnings: r.data.warningShots })
          : t('exportNotifyAuditBlocked', { blocked: r.data.blockedShots }),
        !r.data.ok
      )
    } else {
      await onRunAudit()
    }
  }

  const headerIcon = sectionMode === 'localization' ? 'globe' : sectionMode === 'share' ? 'package' : 'rocket'
  const headerTitle =
    sectionMode === 'localization'
      ? t('exportTitleLocalization')
      : sectionMode === 'share'
        ? t('exportTitleShare')
        : t('exportTitle')
  // Embedded Deliver sub-views (sectionMode !== 'all'): project info lives in the stage toolbar and the
  // sub-view name in the title bar, so the large header is omitted to avoid duplicate rows.
  const showHeader = sectionMode === 'all'
  const auditBtn = (
    <button
      type="button"
      className="btn btn-xs"
      data-testid="btn-export-run-audit"
      disabled={busy}
      onClick={() => void handleQuickInlineAudit()}
    >
      <StudioIcon name="shield" size={12} /> {t('exportBtnRunAudit')}
    </button>
  )

  return (
    <div className="export-share-shell" data-testid="view-export-share" data-section-mode={sectionMode}>
      {showHeader && (
      <div className="export-share-header">
        <div>
          <h2 className="export-share-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StudioIcon name={headerIcon} size={15} /> {headerTitle}
          </h2>
          <p className="export-share-subtitle">
            {t('exportSubtitlePrefix')}
            <b>{project?.name || 'Untitled DirectCut'}</b> · {project?.targetWidth || 960}×{project?.targetHeight || 544} @ {project?.targetFps || 24}fps · {t('exportSubtitleCounts', { shots: shots.length, assets: assets.length })}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="export-subtab-switch">
            <button
              type="button"
              className={`btn btn-xs ${effectiveView === 'share' ? 'dlv-selected' : ''}`}
              data-testid="export-tab-delivery"
              onClick={() => setActiveTab('share')}
            >
              <StudioIcon name="package" size={12} /> {t('exportTabDelivery')}
            </button>
            <button
              type="button"
              className={`btn btn-xs ${effectiveView === 'localization' ? 'dlv-selected' : ''}`}
              data-testid="export-tab-localization"
              onClick={() => setActiveTab('localization')}
            >
              <StudioIcon name="globe" size={12} /> {t('exportTabLocalization', { count: localization?.locales?.length || 0 })}
            </button>
          </div>
          {auditBtn}
        </div>
      </div>
      )}

      {effectiveView === 'localization' ? (
        <div className="export-localization-panel" data-testid="export-localization-panel">
          <div className="export-card">
            <div className="export-card-head">
              <span className="panel-title">
                <StudioIcon name="globe" size={13} /> {t('exportLocCardTitle')}
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {targetLocalePresets.map((lp) => {
                  const exists = localization?.locales.some((l) => l.locale === lp.locale)
                  return (
                    <button
                      key={lp.locale}
                      type="button"
                      className={`btn btn-xs ${exists && selectedLocale === lp.locale ? 'dlv-selected' : ''}`}
                      data-testid={`btn-locale-add-${lp.locale}`}
                      disabled={busy || locBusy}
                      onClick={() =>
                        exists ? setSelectedLocale(lp.locale) : void handleInitLocale(lp.locale)
                      }
                    >
                      {exists ? (
                        `✓ ${lp.label}`
                      ) : (
                        <>
                          <StudioIcon name="plus" size={11} /> {t('exportLocAddPrefix', { label: lp.label })}
                        </>
                      )}
                    </button>
                  )
                })}
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-export-srt-bundle"
                  disabled={busy || locBusy || !localization?.locales?.length}
                  onClick={() => void handleExportSrtBundle()}
                >
                  <StudioIcon name="package" size={12} /> {t('exportBtnExportSrtBundle')}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-export-localized-versions"
                  disabled={busy || locBusy || !localization?.locales?.length}
                  onClick={() => void handleExportLocalizedVersions()}
                >
                  <StudioIcon name="rocket" size={12} /> {t('exportBtnLocalizedVersions')}
                </button>
                {!showHeader && auditBtn}
              </div>
            </div>
            <div className="export-card-body">
              {!activeLocaleEntry ? (
                <div className="dc-empty-state-card compact" data-testid="deliver-loc-empty-card" style={{ margin: '12px auto' }}>
                  <div className="dc-empty-state-icon" aria-hidden="true">
                    <StudioIcon name="globe" size={18} />
                  </div>
                  <div className="dc-empty-state-desc">
                    {t('exportLocEmptyBefore')}
                    <code>{t('exportLocEmptyCode')}</code>
                    {t('exportLocEmptyAfter')}
                  </div>
                  <div className="dc-empty-state-actions">
                    <button
                      type="button"
                      className="btn btn-xs"
                      disabled={busy || locBusy}
                      onClick={() => void handleInitLocale('en')}
                    >
                      <StudioIcon name="plus" size={12} />
                      <span>EN</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      disabled={busy || locBusy}
                      onClick={() => void handleInitLocale('ja')}
                    >
                      <StudioIcon name="plus" size={12} />
                      <span>JA</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span className="status-pill">
                      {t('exportLocCurrentPrefix')}
                      <b>{activeLocaleEntry.label || activeLocaleEntry.locale}</b> · {t('exportLocLineCount', { count: activeLocaleEntry.lines.length })}
                    </span>
                    {activeLocaleEntry.srtPath && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => void window.directStudio.openPath(activeLocaleEntry.srtPath!)}
                      >
                        <StudioIcon name="folder" size={12} /> {t('exportLocOpenSrt', { locale: activeLocaleEntry.locale })}
                      </button>
                    )}
                  </div>

                  <div className="export-locale-table">
                    {activeLocaleEntry.lines.map((ln) => (
                      <div key={ln.shotId} className="export-locale-row" data-testid={`locale-row-${ln.shotCode}`}>
                        <div className="export-locale-meta">
                          <b>{ln.shotCode}</b>
                          <span>{ln.speaker || t('exportNarrator')}</span>
                          <div className="export-locale-src" title={ln.sourceText}>
                            {t('exportLocSourceLabel', { text: ln.sourceText || t('exportLocNoDialogue') })}
                          </div>
                        </div>
                        <textarea
                          className="textarea"
                          style={{ minHeight: 48, flex: 1 }}
                          value={ln.translatedText}
                          placeholder={t('exportLocInputPh', { locale: activeLocaleEntry.locale })}
                          onChange={(e) =>
                            void handleUpdateLocaleLine(activeLocaleEntry.locale, ln.shotId, {
                              translatedText: e.target.value
                            })
                          }
                        />
                        <div className="export-locale-actions">
                          <button
                            type="button"
                            className="btn btn-xs"
                            disabled={busy || locBusy || !ln.translatedText.trim()}
                            onClick={() => void handleSyncLocaleVoiceover(activeLocaleEntry.locale, ln.shotId)}
                          >
                            <StudioIcon name="mic" size={12} /> {t('exportLocSyncVoiceBtn')}
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs"
                            data-testid={`btn-locale-lip-${ln.shotId}`}
                            disabled={busy || locBusy || !ln.audioPath}
                            onClick={() => void handleSyncLocaleLipSync(activeLocaleEntry.locale, ln.shotId)}
                          >
                            <StudioIcon name="clapper" size={12} /> {t('exportLocSyncLipBtn')}
                          </button>
                          <span style={{ fontSize: 10, color: ln.lipSyncStatus === 'failed' ? 'var(--red)' : ln.audioPath ? 'var(--green)' : 'var(--text-faint)' }}>
                            {ln.lipSyncStatus
                              ? `${ln.lipSyncStatus}${ln.engineUsed ? ` · ${ln.engineUsed}` : ''}`
                              : ln.audioPath
                                ? `${t('exportLocDubbed')}${ln.lipSynced ? t('exportLocLipSynced') : ''}`
                                : t('exportLocPendingDub')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {localizedExports.length > 0 && (
                    <div className="export-result-box" data-testid="localized-version-list">
                      <b style={{ fontSize: 11, color: 'var(--green)' }}>{t('exportLocalizedReady')}</b>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {localizedExports.map((item) => (
                          <button key={item.locale} type="button" className="btn btn-xs" onClick={() => void window.directStudio.openPath(item.outputPath)}>
                            <StudioIcon name="clapper" size={12} /> {item.locale}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {exportedSrts.length > 0 && (
                    <div className="export-result-box" data-testid="exported-srt-bundle-list">
                      <b style={{ fontSize: 11, color: 'var(--green)' }}>{t('exportLocSrtGenerated')}</b>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {exportedSrts.map((item) => (
                          <button
                            key={item.locale}
                            type="button"
                            className="btn btn-xs"
                            onClick={() => void window.directStudio.openPath(item.srtPath)}
                          >
                            <StudioIcon name="doc" size={12} /> {item.locale} ({item.srtPath.split(/[\\/]/).pop()})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Platform Distribution Preset Reference Bar (feeds Share Manifest metadata) */}
          <div className="export-preset-strip" data-testid="export-platform-preset">
            {platformPresets.map((p) => {
              const active = platformPreset === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`export-preset-card ${active ? 'active' : ''}`}
                  data-testid={`export-preset-${p.id}`}
                  onClick={() => setPlatformPreset(p.id)}
                >
                  <div className="export-preset-top">
                    <b>{p.label}</b>
                    <span className="export-preset-badge">{p.ratioHint}</span>
                  </div>
                  <div className="export-preset-desc">{p.summary}</div>
                </button>
              )
            })}
          </div>

          <div className="export-grid-2" data-testid="export-share-panel">
            {/* Section 1: Portable Bundle, Share Manifest & Reusable Template */}
            <section className="export-card">
              <div className="export-card-head">
                <span className="panel-title">
                  <StudioIcon name="package" size={13} /> {t('exportSec2Title')}
                </span>
                <span className="status-pill" style={{ fontSize: 11 }}>{activePresetMeta.ratioHint}</span>
              </div>
              <div className="export-card-body">
                <div className="export-action-stack">
                  <button
                    className="btn"
                    data-testid="btn-export-bundle-panel"
                    disabled={busy}
                    onClick={() => void onExportBundle()}
                  >
                    <StudioIcon name="package" size={13} /> {t('exportBtnBundle')}
                  </button>

                  <button
                    className="btn"
                    data-testid="btn-export-share-manifest"
                    disabled={busy || generatingManifest}
                    onClick={() => void handleExportShareManifest()}
                  >
                    {generatingManifest ? (
                      t('exportBtnManifestBusy')
                    ) : (
                      <>
                        <StudioIcon name="clipboard" size={13} /> {t('exportBtnManifest')}
                      </>
                    )}
                  </button>
                </div>

                <div className="export-template-box">
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    <StudioIcon name="star" size={12} /> {t('exportTplBoxTitle')}
                  </div>
                  <div className="grid-2">
                    <input
                      className="input"
                      value={templateName}
                      placeholder={t('exportTplNamePh')}
                      onChange={(e) => setTemplateName(e.target.value)}
                    />
                    <select
                      className="select"
                      value={templateCategory}
                      onChange={(e) => setTemplateCategory(e.target.value)}
                    >
                      <option value="short-drama">{t('exportTplCatShortDrama')}</option>
                      <option value="comic-drama">{t('exportTplCatComic')}</option>
                      <option value="music-mv">{t('exportTplCatMv')}</option>
                      <option value="commercial">{t('exportTplCatCommercial')}</option>
                      <option value="director3d">{t('exportTplCat3d')}</option>
                    </select>
                  </div>
                  <input
                    className="input"
                    style={{ marginTop: 6 }}
                    value={templateDesc}
                    placeholder={t('exportTplDescPh')}
                    onChange={(e) => setTemplateDesc(e.target.value)}
                  />
                  <button
                    className="btn btn-xs"
                    style={{ width: '100%', marginTop: 6 }}
                    data-testid="btn-export-save-template"
                    disabled={busy || savingTemplate}
                    onClick={() => void handleSaveAsTemplate()}
                  >
                    {savingTemplate ? (
                      t('exportBtnSaveTplBusy')
                    ) : (
                      <>
                        <StudioIcon name="save" size={12} /> {t('exportBtnSaveTpl')}
                      </>
                    )}
                  </button>
                </div>

                {manifest && (
                  <div className="export-manifest-preview" data-testid="export-manifest-preview">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <b style={{ fontSize: 11 }}>
                        <StudioIcon name="doc" size={12} /> {t('exportManifestPreviewTitle')}
                      </b>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="btn btn-xs"
                          onClick={() => {
                            void window.directStudio.copyText(manifest.markdownContent)
                            onNotify(t('exportNotifyCopyMd'))
                          }}
                        >
                          {t('exportBtnCopyMd')}
                        </button>
                        <button
                          className="btn btn-xs"
                          onClick={() => void window.directStudio.openPath(manifest.markdownPath)}
                        >
                          {t('exportBtnOpenFile')}
                        </button>
                      </div>
                    </div>
                    <pre className="code-block" style={{ maxHeight: 165, overflowY: 'auto', fontSize: 10.5 }}>
                      {manifest.markdownContent}
                    </pre>
                  </div>
                )}
              </div>
            </section>

            {/* Section 2: Delivery QA Checklist & Latest Shot Take Preview */}
            <section className="export-card">
              <div className="export-card-head">
                <span className="panel-title">
                  <StudioIcon name="shield" size={13} /> {t('exportSec3Title')}
                </span>
                <div className="dlv-card-head-actions">
                  <span className="status-pill" style={{ fontSize: 11, color: metrics.renderedPct === 100 ? 'var(--green)' : 'var(--amber)' }}>
                    {t('exportRenderedBadge', { rendered: metrics.renderedShots, total: metrics.totalShots })}
                  </span>
                  {!showHeader && auditBtn}
                </div>
              </div>
              <div className="export-card-body">
                <div className="export-kpi-grid">
                  <div className="export-kpi-item">
                    <span>{t('exportKpiRenderProgress')}</span>
                    <b>{metrics.renderedPct}%</b>
                  </div>
                  <div className="export-kpi-item">
                    <span>{t('exportKpiEstDuration')}</span>
                    <b>{metrics.estDurationSec.toFixed(1)}s</b>
                  </div>
                  <div className="export-kpi-item">
                    <span>{t('exportKpiAudioCoverage')}</span>
                    <b>{metrics.audioPct}%</b>
                  </div>
                  <div className="export-kpi-item">
                    <span>{t('exportKpiSubtitleCoverage')}</span>
                    <b>{t('exportKpiSubtitleValue', { count: metrics.subtitleCount, pct: metrics.subtitlePct })}</b>
                  </div>
                </div>

                {inlineAudit && (
                  <div className="export-audit-summary">
                    <div style={{ fontWeight: 700, marginBottom: 4, color: inlineAudit.ok ? 'var(--green)' : 'var(--red)' }}>
                      {inlineAudit.ok
                        ? t('exportAuditPassed')
                        : t('exportAuditBlocked', { count: inlineAudit.blockedShots })}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {t('exportAuditBreakdown', {
                        reusable: inlineAudit.reusableShots,
                        ready: inlineAudit.readyShots,
                        warnings: inlineAudit.warningShots
                      })}
                    </div>
                  </div>
                )}

                <div className="export-preview-stage">
                  {latestRenderedPreview ? (
                    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 10.5, color: 'var(--text-dim)', fontWeight: 600 }}>
                        {t('exportLatestTakePreview', {
                          code: latestRenderedPreview.code,
                          title: latestRenderedPreview.title
                        })}
                      </div>
                      <video
                        src={buildMediaUrl(latestRenderedPreview.outputPath)}
                        controls
                        style={{ width: '100%', maxHeight: 200, borderRadius: 8, background: '#000' }}
                      />
                    </div>
                  ) : (
                    <div className="dc-empty-state-card compact" data-testid="deliver-share-empty-card">
                      <div className="dc-empty-state-icon" aria-hidden="true">
                        <StudioIcon name="film" size={18} />
                      </div>
                      <div className="dc-empty-state-title" style={{ fontSize: 12.5 }}>
                        {t('exportDeliverHintTitle')}
                      </div>
                      <div className="dc-empty-state-desc">{t('exportDeliverHintDesc')}</div>
                      <div className="dc-empty-state-actions">
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={busy}
                          onClick={() => void handleQuickInlineAudit()}
                        >
                          <StudioIcon name="shield" size={12} />
                          <span>{t('exportBtnRunAudit')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={busy || generatingManifest}
                          onClick={() => void handleExportShareManifest()}
                        >
                          <StudioIcon name="doc" size={12} />
                          <span>{t('exportBtnManifest')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <ForensicQaPanel
                  lang={activeLang}
                  defaultPath={latestRenderedPreview?.outputPath || ''}
                  onNotify={onNotify}
                />
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
