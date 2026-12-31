// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getStudioTemplates,
  type McpStatus,
  type RecentProjectEntry,
  type StudioProject,
  type StudioTemplateInfo,
  type TelaHardwareStatus,
  type WorkspaceMode
} from '../studioTypes'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { TemplateDetailModal } from './TemplateDetailModal'
import { CreationTaskWizard, type CreationTaskTarget } from './CreationTaskWizard'
import { WebsiteSizzleModal, type WebsiteSizzlePlanResult } from './WebsiteSizzleModal'
import { HistoryFilmPanel } from './HistoryFilmPanel'
import '../styles/studio-workbenches-a.css'

export interface HomeStudioViewProps {
  lang?: UILanguage
  project: StudioProject | null
  availableTemplates?: StudioTemplateInfo[]
  hwStatus?: TelaHardwareStatus | null
  mcpStatus?: McpStatus | null
  busy: boolean
  onBlankCanvas: () => Promise<void> | void
  onGoto3D: () => void
  onGotoAdapt: () => void
  onGotoInteractive?: () => void
  onOpenProjectFile: () => Promise<void> | void
  onOpenRecentProject: (projectPath: string) => Promise<void>
  onNewEditProject: () => void
  onOpenMusic: () => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
  onApplyRoomJson?: (roomJson: string | undefined, label?: string) => boolean | void | Promise<boolean | void>
  onRefreshState: () => Promise<void>
  onAfterInstantiateTemplate?: (template: StudioTemplateInfo, targetMode: 'canvas' | 'video') => void
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void
  onNotify: (msg: string, err?: boolean) => void
}

type CategoryKey =
  | 'all'
  | 'short-drama'
  | 'comic-drama'
  | 'music-mv'
  | 'commercial'
  | 'motion-ref'
  | 'director3d'
  | 'ab-test'
  | 'history'
  | 'custom'

const CATEGORY_TABS: Array<{ key: CategoryKey; labelKey: StudioTranslationKey }> = [
  { key: 'all', labelKey: 'homeCatAll' },
  { key: 'short-drama', labelKey: 'homeCatShortDrama' },
  { key: 'comic-drama', labelKey: 'homeCatComicDrama' },
  { key: 'music-mv', labelKey: 'homeCatMusicMv' },
  { key: 'commercial', labelKey: 'homeCatCommercial' },
  { key: 'motion-ref', labelKey: 'homeCatMotionRef' },
  { key: 'director3d', labelKey: 'homeCatDirector3d' },
  { key: 'ab-test', labelKey: 'homeCatAbTest' },
  { key: 'history', labelKey: 'homeCatHistory' },
  { key: 'custom', labelKey: 'homeCatCustom' }
]

const RATIO_FILTERS = ['all', '16:9', '9:16', '1:1', '3:4', '4:3']

interface FeaturedTagDef {
  id: string
  staticLabel?: string
  labelKey?: StudioTranslationKey
}

const FEATURED_TAG_DEFS: FeaturedTagDef[] = [
  { id: 'viggle-swap', staticLabel: 'Viggle Swap' },
  { id: 'viggle-edit', staticLabel: 'Viggle Edit' },
  { id: 'pi-h3-1-5', staticLabel: 'pi-H3 1.5' },
  { id: 'seedvr2-7b', staticLabel: 'SeedVR2 7B' },
  { id: '3d-preset', labelKey: 'homeTag3dPreset' },
  { id: 'dialogue-sub', labelKey: 'homeTagDialogueSub' },
  { id: 'motion2va', staticLabel: 'Motion2VA' },
  { id: 'fast-cut', labelKey: 'homeTagFastCut' }
]

export const HomeStudioView: React.FC<HomeStudioViewProps> = ({
  lang,
  project,
  availableTemplates,
  busy,
  onBlankCanvas,
  onGoto3D,
  onGotoAdapt,
  onGotoInteractive,
  onOpenProjectFile,
  onOpenRecentProject,
  onNewEditProject,
  onOpenMusic,
  onImportAudioToTimeline,
  onApplyRoomJson,
  onRefreshState,
  onAfterInstantiateTemplate,
  onChangeWorkspaceMode,
  onNotify
}) => {
  const { lang: activeLang, t } = useStudioI18n(lang)

  const builtinTemplates = useMemo(() => getStudioTemplates(activeLang), [activeLang])
  const builtinById = useMemo(
    () => new Map(builtinTemplates.map((item) => [item.id, item])),
    [builtinTemplates]
  )

  const [rawTemplates, setRawTemplates] = useState<StudioTemplateInfo[]>(
    availableTemplates && availableTemplates.length > 0 ? availableTemplates : builtinTemplates
  )
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>([])
  const [loadingRecent, setLoadingRecent] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)

  const [categoryFilter, setCategoryFilter] = useState<CategoryKey>('all')
  const [ratioFilter, setRatioFilter] = useState<string>('all')
  const [tagFilterId, setTagFilterId] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [detailTemplate, setDetailTemplate] = useState<StudioTemplateInfo | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [sizzleOpen, setSizzleOpen] = useState(false)
  const [sizzleBusy, setSizzleBusy] = useState(false)
  const [sizzlePlan, setSizzlePlan] = useState<WebsiteSizzlePlanResult | null>(null)
  const [creationWizardOpen, setCreationWizardOpen] = useState(false)

  const handleCreationTaskSelect = (target: CreationTaskTarget): void => {
    setCreationWizardOpen(false)
    if (target === 'drama') {
      onGotoAdapt()
      return
    }
    if (target === 'commercial') {
      setCategoryFilter('commercial')
      setRatioFilter('all')
      setTagFilterId('all')
      setSearchQuery('')
      window.setTimeout(() => {
        document.querySelector<HTMLElement>('[data-testid="home-template-grid"]')?.scrollIntoView({ block: 'start' })
      }, 0)
      return
    }
    void onBlankCanvas()
  }

  useEffect(() => {
    if (!filterOpen) return
    const close = () => setFilterOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false)
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [filterOpen])

  const [showSaveCustomForm, setShowSaveCustomForm] = useState(false)
  const [customTplName, setCustomTplName] = useState('')
  const [customTplCategory, setCustomTplCategory] = useState('short-drama')
  const [customTplBadge, setCustomTplBadge] = useState(() => t('homeCustomBadgeDefault'))
  const [customTplDesc, setCustomTplDesc] = useState('')
  const [customTplTags, setCustomTplTags] = useState(() => t('homeCustomTagsDefault'))

  const recentRowRef = useRef<HTMLDivElement | null>(null)
  const importFileInputRef = useRef<HTMLInputElement | null>(null)

  const templates = useMemo(() => {
    const base = rawTemplates && rawTemplates.length > 0 ? rawTemplates : builtinTemplates
    return base.map((tpl) => {
      const loc = builtinById.get(tpl.id)
      if (!loc) return tpl
      return {
        ...tpl,
        name: loc.name,
        description: loc.description,
        tags: loc.tags,
        author: loc.author,
        badge: loc.badge,
        posterTag: loc.posterTag,
        estTimeHint: loc.estTimeHint,
        workflowHighlights: loc.workflowHighlights,
        samplePremise: loc.samplePremise
      }
    })
  }, [rawTemplates, builtinTemplates, builtinById])

  const activeDetailTemplate = useMemo(
    () => (detailTemplate ? templates.find((item) => item.id === detailTemplate.id) || detailTemplate : null),
    [detailTemplate, templates]
  )

  const featuredTags = useMemo(
    () =>
      FEATURED_TAG_DEFS.map((def) => ({
        id: def.id,
        label: def.labelKey ? t(def.labelKey) : (def.staticLabel || def.id)
      })),
    [activeLang]
  )

  const loadTemplatesAndRecent = useCallback(async () => {
    setLoadingRecent(true)
    try {
      const [tplRes, recentRes] = await Promise.all([
        window.directStudio.callTool<{ templates?: StudioTemplateInfo[] }>('manage_templates', { action: 'list' }).catch(() => null),
        window.directStudio.callTool<{
          projects?: RecentProjectEntry[]
          entries?: RecentProjectEntry[]
          recentProjects?: RecentProjectEntry[]
        }>('list_recent_projects', { action: 'list' }).catch(() => null)
      ])
      if (tplRes?.ok && Array.isArray(tplRes.data?.templates) && tplRes.data.templates.length > 0) {
        setRawTemplates(tplRes.data.templates)
      } else if (availableTemplates && availableTemplates.length > 0) {
        setRawTemplates(availableTemplates)
      }
      if (recentRes?.ok && recentRes.data) {
        const list =
          recentRes.data.projects ||
          recentRes.data.entries ||
          recentRes.data.recentProjects ||
          []
        setRecentProjects(Array.isArray(list) ? list.slice(0, 8) : [])
      }
    } finally {
      setLoadingRecent(false)
    }
  }, [availableTemplates])

  useEffect(() => {
    void loadTemplatesAndRecent()
  }, [loadTemplatesAndRecent])

  useEffect(() => {
    if (availableTemplates && availableTemplates.length > 0) {
      setRawTemplates((prev) => (prev.length >= availableTemplates.length ? prev : availableTemplates))
    }
  }, [availableTemplates])

  const effectiveBusy = busy || localBusy

  const isCustomTemplate = (tpl: StudioTemplateInfo): boolean =>
    tpl.builtin === false || tpl.category === 'custom'

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryKey, number> = {
      all: templates.length,
      'short-drama': 0,
      'comic-drama': 0,
      'music-mv': 0,
      commercial: 0,
      'motion-ref': 0,
      director3d: 0,
      'ab-test': 0,
      history: 0,
      custom: 0
    }
    for (const tpl of templates) {
      if (isCustomTemplate(tpl)) counts.custom += 1
      if (tpl.category in counts && tpl.category !== 'all' && tpl.category !== 'custom') {
        counts[tpl.category as CategoryKey] += 1
      }
    }
    return counts
  }, [templates])

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const activeTagObj = tagFilterId === 'all' ? null : featuredTags.find((ft) => ft.id === tagFilterId) || null
    const tf = activeTagObj ? activeTagObj.label.toLowerCase() : ''

    return templates.filter((tpl) => {
      if (categoryFilter === 'custom') {
        if (!isCustomTemplate(tpl)) return false
      } else if (categoryFilter !== 'all') {
        if (tpl.category !== categoryFilter) return false
      }
      if (ratioFilter !== 'all' && tpl.aspectRatio !== ratioFilter) return false
      if (tf) {
        const tagMatch =
          tpl.tags.some((tag) => tag.toLowerCase().includes(tf)) ||
          (tpl.badge || '').toLowerCase().includes(tf) ||
          tpl.name.toLowerCase().includes(tf)
        if (!tagMatch) return false
      }
      if (!q) return true
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.tags.some((tag) => tag.toLowerCase().includes(q)) ||
        (tpl.posterTag || '').toLowerCase().includes(q) ||
        (tpl.samplePremise || '').toLowerCase().includes(q)
      )
    })
  }, [templates, categoryFilter, ratioFilter, tagFilterId, featuredTags, searchQuery])

  const activeFilterCount = (ratioFilter !== 'all' ? 1 : 0) + (tagFilterId !== 'all' ? 1 : 0)

  const handleOpenSaveCustomForm = () => {
    setCustomTplName(
      project?.name ? t('homeSaveDefaultName', { name: project.name }) : t('homeSaveFallbackName')
    )
    setCustomTplDesc(
      t('homeSaveDefaultDesc', {
        name: project?.name || 'Untitled',
        count: project?.shots?.length || 0
      })
    )
    setCustomTplBadge(t('homeCustomBadgeDefault'))
    setCustomTplTags(t('homeCustomTagsDefault'))
    setShowSaveCustomForm((v) => !v)
  }

  const handleSaveCustomTemplate = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = customTplName.trim()
    if (!name) {
      onNotify(t('homeNotifyNameRequired'), true)
      return
    }
    setLocalBusy(true)
    try {
      const tags = customTplTags
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await window.directStudio.callTool<{ template?: StudioTemplateInfo; templateId?: string }>('manage_templates', {
        action: 'save_current',
        name,
        category: customTplCategory,
        description: customTplDesc.trim() || t('homeCustomDescFallback', { name }),
        badge: customTplBadge.trim() || t('homeCustomBadgeDefault'),
        tags: tags.length > 0 ? tags : [t('homeCustomTagFallback')]
      })
      if (!res.ok) {
        onNotify(res.error || t('homeNotifySaveFailed'), true)
        return
      }
      setShowSaveCustomForm(false)
      setCategoryFilter('custom')
      await loadTemplatesAndRecent()
      await onRefreshState()
      onNotify(t('homeNotifySaveSuccess', { name }))
    } finally {
      setLocalBusy(false)
    }
  }

  const handleRemixTemplate = async (
    tpl: StudioTemplateInfo,
    projectName: string,
    targetMode: 'canvas' | 'video',
    remixPremise?: string,
    workflowInputs?: Record<string, unknown>
  ): Promise<boolean> => {
    setLocalBusy(true)
    try {
      const res = remixPremise
        ? await window.directStudio.callTool('manage_templates', {
            action: 'remix',
            templateId: tpl.id,
            remixPremise,
            useProviderVlm: true
          })
        : await window.directStudio.callTool('manage_templates', {
            action: 'instantiate',
            templateId: tpl.id,
            projectName,
            ...(workflowInputs ? { workflowInputs } : {})
          })
      if (res.ok && res.data?.ok === false) {
        onNotify(t('homeWorkflowValidationFailed'), true)
        return false
      }
      if (!res.ok && tpl.workflowRecipe) {
        onNotify(res.error || t('homeWorkflowValidationFailed'), true)
        return false
      }
      if (!res.ok) {
        const fallback = await window.directStudio.callTool('new_studio_project', {
          templateId: tpl.id,
          name: projectName
        })
        if (!fallback.ok) {
          onNotify(res.error || fallback.error || t('homeNotifyRemixFailed'), true)
          return false
        }
      }
      setDetailTemplate(null)
      await onRefreshState()
      await loadTemplatesAndRecent()
      if (onAfterInstantiateTemplate) {
        onAfterInstantiateTemplate(tpl, targetMode)
      } else {
        onChangeWorkspaceMode(targetMode)
      }
      onNotify(t('homeNotifyRemixSuccess', { name: projectName }))
      return true
    } finally {
      setLocalBusy(false)
    }
  }

  const handleSyncTemplateFeed = async () => {
    const feedUrlOrPath = window.prompt(t('homeSyncFeedPrompt'), '')?.trim()
    if (!feedUrlOrPath) return
    setLocalBusy(true)
    try {
      const res = await window.directStudio.callTool<{ importedCount?: number }>('manage_templates', {
        action: 'sync_feed',
        feedUrlOrPath
      })
      if (!res.ok) {
        onNotify(res.error || t('homeSyncFeedFailed'), true)
        return
      }
      await loadTemplatesAndRecent()
      onNotify(t('homeSyncFeedSuccess', { count: res.data?.importedCount ?? 0 }))
    } finally {
      setLocalBusy(false)
    }
  }

  const handleExportTemplateJson = async (tpl: StudioTemplateInfo) => {
    setLocalBusy(true)
    try {
      const res = await window.directStudio.callTool<{
        json?: string
        templateJson?: string
        filePath?: string
        bundle?: unknown
      }>('manage_templates', {
        action: 'export_json',
        templateId: tpl.id
      })
      if (!res.ok) {
        onNotify(res.error || t('homeNotifyExportFailed'), true)
        return
      }
      const jsonText =
        res.data?.templateJson ||
        res.data?.json ||
        (res.data?.bundle ? JSON.stringify(res.data.bundle, null, 2) : JSON.stringify(res.data, null, 2))
      await window.directStudio.copyText(jsonText)
      try {
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${tpl.id}.dstudio-template.json`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
      } catch {
        // Clipboard copy already succeeded
      }
      onNotify(
        res.data?.filePath
          ? t('homeNotifyExportSuccessPath', { path: res.data.filePath })
          : t('homeNotifyExportSuccessName', { name: tpl.name })
      )
    } finally {
      setLocalBusy(false)
    }
  }

  const handleDeleteCustomTemplate = async (tpl: StudioTemplateInfo) => {
    setLocalBusy(true)
    try {
      const res = await window.directStudio.callTool('manage_templates', {
        action: 'delete',
        templateId: tpl.id
      })
      if (!res.ok) {
        onNotify(res.error || t('homeNotifyDeleteFailed'), true)
        return
      }
      setDetailTemplate(null)
      await loadTemplatesAndRecent()
      await onRefreshState()
      onNotify(t('homeNotifyDeleteSuccess', { name: tpl.name }))
    } finally {
      setLocalBusy(false)
    }
  }

  const handleImportTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      setLocalBusy(true)
      const res = await window.directStudio.callTool('manage_templates', {
        action: 'import_json',
        templateJson: text
      })
      if (!res.ok) {
        onNotify(res.error || t('homeNotifyImportFailed'), true)
        return
      }
      setCategoryFilter('custom')
      await loadTemplatesAndRecent()
      await onRefreshState()
      onNotify(t('homeNotifyImportSuccess', { name: file.name }))
    } catch (err) {
      onNotify(t('homeNotifyImportReadFailed', { err: String(err) }), true)
    } finally {
      setLocalBusy(false)
    }
  }

  const scrollRecent = (delta: number) => {
    recentRowRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }

  const currentShotCount = project?.shots?.length || 0
  const currentAssetCount = project?.assets?.length || 0
  const latestSavedProject = recentProjects.find((r) => Boolean(r.projectPath))

  return (
    <div className="wb-view-shell" data-testid="view-home-studio">
      <div className="wb-scroll-body">
        <div className="wb-container">
          {showSaveCustomForm && (
            <form className="home-save-tpl-box" onSubmit={(e) => void handleSaveCustomTemplate(e)} data-testid="form-save-custom-template">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b style={{ fontSize: 13 }}>{t('homeSaveFormTitle')}</b>
                <button type="button" className="btn btn-xs" onClick={() => setShowSaveCustomForm(false)}>
                  {t('commonCancel')}
                </button>
              </div>
              <div className="grid-3">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('homeFieldTplName')}</label>
                  <input
                    className="input"
                    data-testid="input-save-custom-tpl-name"
                    value={customTplName}
                    onChange={(e) => setCustomTplName(e.target.value)}
                    placeholder={t('homeFieldTplNamePh')}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('homeFieldTplCategory')}</label>
                  <select className="select" value={customTplCategory} onChange={(e) => setCustomTplCategory(e.target.value)}>
                    <option value="short-drama">{t('homeCatShortDrama')}</option>
                    <option value="comic-drama">{t('homeCatComicDrama')}</option>
                    <option value="music-mv">{t('homeCatMusicMv')}</option>
                    <option value="commercial">{t('homeCatCommercial')}</option>
                    <option value="motion-ref">{t('homeCatMotionRef')}</option>
                    <option value="director3d">{t('homeCatDirector3d')}</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('homeFieldTplBadge')}</label>
                  <input className="input" value={customTplBadge} onChange={(e) => setCustomTplBadge(e.target.value)} />
                </div>
              </div>
              <div className="grid-2">
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('homeFieldTplDesc')}</label>
                  <input className="input" value={customTplDesc} onChange={(e) => setCustomTplDesc(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('homeFieldTplTags')}</label>
                  <input className="input" value={customTplTags} onChange={(e) => setCustomTplTags(e.target.value)} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="submit" className="btn uxsa-btn-strong" data-testid="btn-confirm-save-custom-template" disabled={effectiveBusy}>
                  {t('homeConfirmSaveTpl')}
                </button>
              </div>
            </form>
          )}

          {/* Task-first launcher: start or resume before exposing specialist creation tools. */}
          <section className="home-task-section" data-testid="home-task-launcher">
            <div className="home-task-heading">
              <div>
                <h1 className="home-hero-title">{t('homeTaskTitle')}</h1>
                <p className="home-task-subtitle">{t('homeTaskSubtitle')}</p>
              </div>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-home-open-project"
                disabled={effectiveBusy}
                onClick={() => void onOpenProjectFile()}
                title={t('uxsaQuickOpenTitle')}
              >
                <StudioIcon name="folder" size={12} /> {t('homeQuickOpen')}
              </button>
            </div>

            <div className="home-task-grid">
              <button
                type="button"
                className="home-task-card edit"
                data-testid="btn-home-task-edit"
                disabled={effectiveBusy}
                onClick={onNewEditProject}
              >
                <span className="home-task-icon"><StudioIcon name="scissors" size={20} /></span>
                <span className="home-task-copy">
                  <strong>{t('homeTaskEditTitle')}</strong>
                  <span>{t('homeTaskEditSub')}</span>
                </span>
                <span className="home-task-cta">{t('homeTaskEditAction')}</span>
              </button>

              <button
                type="button"
                className="home-task-card create"
                data-testid="btn-home-task-create"
                disabled={effectiveBusy}
                onClick={() => setCreationWizardOpen(true)}
              >
                <span className="home-task-icon"><StudioIcon name="clapper" size={20} /></span>
                <span className="home-task-copy">
                  <strong>{t('homeTaskCreateTitle')}</strong>
                  <span>{t('homeTaskCreateSub')}</span>
                </span>
                <span className="home-task-cta">{t('homeTaskCreateAction')}</span>
              </button>

              <button
                type="button"
                className="home-task-card sound"
                data-testid="btn-home-task-music"
                disabled={effectiveBusy}
                onClick={onOpenMusic}
              >
                <span className="home-task-icon"><StudioIcon name="music" size={20} /></span>
                <span className="home-task-copy">
                  <strong>{t('homeTaskMusicTitle')}</strong>
                  <span>{t('homeTaskMusicSub')}</span>
                </span>
                <span className="home-task-cta">{t('homeTaskMusicAction')}</span>
              </button>
            </div>

            {(project || latestSavedProject?.projectPath) && (
              <button
                type="button"
                className="home-continue-card"
                data-testid="btn-home-continue-project"
                disabled={effectiveBusy}
                onClick={() => {
                  if (project) onChangeWorkspaceMode('video')
                  else if (latestSavedProject?.projectPath) void onOpenRecentProject(latestSavedProject.projectPath)
                }}
                title={t('homeContinueCardTitle')}
              >
                <span className="wb-pill accent">
                  <StudioIcon name="play" size={11} /> {t('homeContinueBadge')}
                </span>
                <span className="home-continue-name">
                  {(project?.name || latestSavedProject?.name || 'Untitled DirectCut').replace('Untitled DirectStudio', 'Untitled DirectCut')}
                </span>
                <span className="home-continue-meta">
                  <span>
                    {project
                      ? t('homeProjectStats', { shots: currentShotCount, assets: currentAssetCount })
                      : t('homeShotsCount', { count: latestSavedProject?.shotCount || 0 })}
                  </span>
                  <strong>{t('homeContinueAction')}</strong>
                </span>
              </button>
            )}

            <details className="home-advanced-creation" data-testid="home-advanced-creation">
              <summary>
                <StudioIcon name="sliders" size={12} />
                <span>{t('homeMoreCreation')}</span>
              </summary>
              <div className="home-quick-grid">
                <button
                  type="button"
                  className="home-quick-card accent"
                  data-testid="btn-home-blank"
                  disabled={effectiveBusy}
                  onClick={() => void onBlankCanvas()}
                  title={t('homeQuickBlankTitle')}
                >
                  <span className="home-quick-icon"><StudioIcon name="graph" size={18} /></span>
                  <span className="home-quick-title">{t('homeQuickBlank')}</span>
                  <span className="home-quick-sub">{t('uxsaQuickBlankSub')}</span>
                </button>

                <button
                  type="button"
                  className="home-quick-card purple"
                  data-testid="btn-home-goto-3d"
                  disabled={effectiveBusy}
                  onClick={onGoto3D}
                  title={t('homeQuick3dTitle')}
                >
                  <span className="home-quick-icon"><StudioIcon name="video" size={18} /></span>
                  <span className="home-quick-title">{t('homeQuick3d')}</span>
                  <span className="home-quick-sub">{t('homeQuick3dSub')}</span>
                </button>

                <button
                  type="button"
                  className="home-quick-card green"
                  data-testid="btn-home-goto-adapt"
                  disabled={effectiveBusy}
                  onClick={onGotoAdapt}
                  title={t('homeQuickAdaptTitle')}
                >
                  <span className="home-quick-icon"><StudioIcon name="mask" size={18} /></span>
                  <span className="home-quick-title">{t('homeQuickAdapt')}</span>
                  <span className="home-quick-sub">{t('homeQuickAdaptSub')}</span>
                </button>

                <button
                  type="button"
                  className="home-quick-card amber"
                  data-testid="btn-home-goto-interactive"
                  disabled={effectiveBusy}
                  onClick={() => (onGotoInteractive ? onGotoInteractive() : onChangeWorkspaceMode('interactive'))}
                  title={t('homeQuickInteractiveTitle')}
                >
                  <span className="home-quick-icon"><StudioIcon name="gamepad" size={18} /></span>
                  <span className="home-quick-title">{t('homeQuickInteractive')}</span>
                  <span className="home-quick-sub">{t('homeQuickInteractiveSub')}</span>
                </button>

                <button
                  type="button"
                  className="home-quick-card"
                  data-testid="btn-v24-open-website-sizzle"
                  disabled={effectiveBusy}
                  onClick={() => setSizzleOpen(true)}
                  title={t('v24SizTitle')}
                >
                  <span className="home-quick-icon"><StudioIcon name="spark" size={18} /></span>
                  <span className="home-quick-title">{t('v24SizTitle')}</span>
                  <span className="home-quick-sub">{t('v24SizSubtitle')}</span>
                </button>
              </div>
            </details>
          </section>

          {project && Boolean(project.extra_fields?.historyFilm || project.historyFilm) && (
            <HistoryFilmPanel
              project={project}
              lang={activeLang}
              onRefreshState={onRefreshState}
              onOpenMusic={onOpenMusic}
              onImportAudioToTimeline={onImportAudioToTimeline}
              onApplyRoomJson={onApplyRoomJson}
              onNotify={onNotify}
            />
          )}

          <section data-testid="home-recent-section">
            {recentProjects.length === 0 ? (
              <div className="uxsa-recent-empty" data-testid="home-recent-empty">
                <StudioIcon name="clock" size={13} />
                <b>{t('homeRecentTitle')}</b>
                <span className="uxsa-recent-empty-sep">·</span>
                <span>{loadingRecent ? t('homeRefreshing') : t('homeRecentEmpty')}</span>
              </div>
            ) : (
              <>
              <div className="wb-section-head" style={{ marginBottom: 6 }}>
                <div>
                  <span className="wb-section-title" style={{ fontSize: 13.5 }}>
                    <StudioIcon name="clock" size={13} /> {t('homeRecentTitle')}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button className="btn btn-xs" onClick={() => scrollRecent(-300)}>←</button>
                  <button className="btn btn-xs" onClick={() => scrollRecent(300)}>→</button>
                  <button className="btn btn-xs" onClick={() => void loadTemplatesAndRecent()} disabled={loadingRecent}>
                    {loadingRecent ? t('homeRefreshing') : t('commonRefresh')}
                  </button>
                </div>
              </div>
              <div className="home-recent-track-wrap">
                <div className="home-recent-row" ref={recentRowRef}>
                  {recentProjects.map((entry) => (
                    <div key={entry.id || entry.projectPath || entry.name} className="home-recent-card" data-testid={`recent-project-${entry.id}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span className="home-recent-name" title={entry.name}>{entry.name}</span>
                        <span className="wb-pill">{entry.aspectRatio || '16:9'}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-dim)' }}>
                        <span>{t('homeShotsCount', { count: entry.shotCount })}</span>
                        <span>·</span>
                        <span>{entry.updatedAt ? entry.updatedAt.slice(0, 16).replace('T', ' ') : t('homeJustNow')}</span>
                      </div>
                      <div className="home-recent-path" title={entry.projectPath || t('homeUnsavedHint')}>
                        {entry.projectPath || t('homeUnsavedDraft')}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                        <button
                          className="btn btn-xs"
                          disabled={effectiveBusy || !entry.projectPath}
                          onClick={() => entry.projectPath && void onOpenRecentProject(entry.projectPath)}
                        >
                          {entry.projectPath ? t('homeOpenArrow') : t('homeUnsavedTag')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              </>
            )}
          </section>

          {/* Curated templates gallery */}
          <section>
            <div className="wb-section-head" style={{ marginBottom: 8 }}>
              <div>
                <span className="wb-section-title" style={{ fontSize: 13.5 }}>
                  <StudioIcon name="clapper" size={13} /> {t('homeTemplateWallTitle', { count: filteredTemplates.length })}
                </span>
              </div>
              <div className="uxsa-section-actions">
                <input
                  ref={importFileInputRef}
                  type="file"
                  accept=".json,.dstudio-template.json"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleImportTemplateFile(e)}
                />
                <button
                  className="btn btn-xs"
                  data-testid="btn-home-sync-feed"
                  disabled={effectiveBusy}
                  onClick={() => void handleSyncTemplateFeed()}
                >
                  <StudioIcon name="refresh" size={12} /> {t('homeSyncFeedBtn')}
                </button>
                <button
                  className="btn btn-xs"
                  data-testid="btn-import-template-json"
                  disabled={effectiveBusy}
                  onClick={() => importFileInputRef.current?.click()}
                  title={t('homeImportTplTitle')}
                >
                  {t('homeImportTplBtn')}
                </button>
                <button
                  className="btn btn-xs"
                  data-testid="btn-save-custom-template"
                  disabled={effectiveBusy}
                  onClick={handleOpenSaveCustomForm}
                  title={t('homeSaveCustomTplTitle')}
                >
                  <StudioIcon name="plus" size={12} /> {t('homeSaveCustomTplBtn')}
                </button>
              </div>
            </div>

            <div className="home-filter-bar uxsa-filter-row">
              <div className="home-filter-tabs">
                {CATEGORY_TABS.map((cat) => (
                  <button
                    key={cat.key}
                    data-testid={`home-tpl-cat-${cat.key}`}
                    className={`tab-chip ${categoryFilter === cat.key ? 'active' : ''}`}
                    onClick={() => setCategoryFilter(cat.key)}
                  >
                    {t(cat.labelKey)}
                    {categoryCounts[cat.key] > 0 ? ` (${categoryCounts[cat.key]})` : ''}
                  </button>
                ))}
              </div>

              <div className="home-filter-controls">
                <input
                  className="input"
                  style={{ width: 200 }}
                  data-testid="home-template-search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('homeSearchPlaceholder')}
                />
                <div
                  className="uxsa-filter-wrap"
                  data-testid="home-tpl-tag-filters"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`btn btn-xs uxsa-filter-trigger ${activeFilterCount > 0 ? 'is-active' : ''}`}
                    data-testid="home-tpl-filter-trigger"
                    aria-expanded={filterOpen}
                    onClick={() => setFilterOpen((v) => !v)}
                  >
                    <StudioIcon name="sliders" size={12} />
                    <span>
                      {activeFilterCount > 0
                        ? t('uxsaFilterBtnActive', { count: activeFilterCount })
                        : t('uxsaFilterBtn')}
                    </span>
                    <span aria-hidden="true">▾</span>
                  </button>
                  {filterOpen && (
                    <div className="uxsa-pop" data-testid="home-tpl-filter-pop">
                      <div className="uxsa-pop-label">{t('uxsaFilterRatio')}</div>
                      <select
                        className="select"
                        data-testid="home-tpl-ratio-select"
                        value={ratioFilter}
                        onChange={(e) => setRatioFilter(e.target.value)}
                      >
                        {RATIO_FILTERS.map((r) => (
                          <option key={r} value={r}>{r === 'all' ? t('homeRatioAll') : r}</option>
                        ))}
                      </select>
                      <div className="uxsa-pop-label">{t('uxsaFilterTags')}</div>
                      <div className="uxsa-pop-chips">
                        <button
                          type="button"
                          data-testid="home-tpl-tag-all"
                          className={`tab-chip ${tagFilterId === 'all' ? 'active' : ''}`}
                          onClick={() => setTagFilterId('all')}
                        >
                          {t('homeTagAll')}
                        </button>
                        {featuredTags.map((tag) => (
                          <button
                            key={tag.id}
                            type="button"
                            data-testid={`home-tpl-tag-${tag.label}`}
                            className={`tab-chip ${tagFilterId === tag.id ? 'active' : ''}`}
                            onClick={() => setTagFilterId((cur) => (cur === tag.id ? 'all' : tag.id))}
                          >
                            #{tag.label}
                          </button>
                        ))}
                      </div>
                      <div className="uxsa-pop-foot">
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={activeFilterCount === 0}
                          onClick={() => {
                            setRatioFilter('all')
                            setTagFilterId('all')
                          }}
                        >
                          {t('uxsaFilterReset')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {filteredTemplates.length === 0 ? (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-faint)', background: 'var(--panel)', borderRadius: 12, border: '1px solid var(--stroke)' }}>
                {t('homeTemplateEmpty')}
              </div>
            ) : (
              <div className="tpl-grid" data-testid="home-template-grid">
                {filteredTemplates.map((tpl) => {
                  const gradient = tpl.posterGradient || 'linear-gradient(135deg, #1b2838 0%, #3a4f6d 55%, #ff4a1c 100%)'
                  const accent = tpl.posterAccent || '#ff4a1c'
                  const custom = isCustomTemplate(tpl)

                  return (
                    <article
                      key={tpl.id}
                      className="tpl-card uxsa-tpl-card"
                      data-testid={`btn-open-template-detail-${tpl.id}`}
                      onClick={() => setDetailTemplate(tpl)}
                      title={t('uxsaTplCardTitle', { name: tpl.name })}
                    >
                      <div className="tpl-poster" style={{ background: gradient }}>
                        <div className="tpl-poster-top">
                          <span className="tpl-poster-badge" style={{ borderColor: accent }}>
                            {custom ? t('homeBadgeCustom') : tpl.badge || t('homeBadgeFeatured')}
                          </span>
                        </div>
                        <div className="tpl-poster-mark">{custom ? tpl.name : tpl.posterTag || tpl.name}</div>
                      </div>

                      <div className="tpl-card-body">
                        <div className="tpl-card-desc uxsa-one-line">{tpl.description}</div>
                        <div className="uxsa-tpl-meta">
                          <span className="uxsa-meta-badge">{tpl.aspectRatio}</span>
                          <span className="uxsa-meta-badge">{t('homeShotsCount', { count: tpl.shotCount })}</span>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <CreationTaskWizard
        open={creationWizardOpen}
        lang={activeLang}
        busy={effectiveBusy}
        onClose={() => setCreationWizardOpen(false)}
        onSelect={handleCreationTaskSelect}
      />

      <TemplateDetailModal
        lang={activeLang}
        template={activeDetailTemplate}
        allTemplates={templates}
        busy={effectiveBusy}
        onClose={() => setDetailTemplate(null)}
        onSelectTemplate={(tpl) => setDetailTemplate(tpl)}
        onRemix={handleRemixTemplate}
        onExportJson={handleExportTemplateJson}
        onDeleteCustom={handleDeleteCustomTemplate}
      />

      <WebsiteSizzleModal
        open={sizzleOpen}
        lang={activeLang}
        busy={sizzleBusy}
        plan={sizzlePlan}
        onClose={() => setSizzleOpen(false)}
        onNotify={onNotify}
        onPlan={async (req) => {
          setSizzleBusy(true)
          try {
            const payload: Record<string, unknown> = {
              action: 'analyze_and_plan',
              aspect_ratio: req.aspectRatio,
              duration_sec: req.durationSec,
              brand_color: req.brandColor
            }
            if (req.url.trim()) payload.url = req.url.trim()
            if (req.offlineClaims.trim()) {
              if (/<[a-z][\s\S]*>/i.test(req.offlineClaims)) payload.html = req.offlineClaims
              else payload.highlights = req.offlineClaims.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
            }
            const res = await window.directCut?.callMcpTool?.('build_website_sizzle', payload)
            const data = (res?.data ?? {}) as Record<string, unknown>
            if (res && res.ok) {
              const analysis = (data.analysis ?? {}) as Record<string, unknown>
              const blueprint = (data.blueprint ?? {}) as Record<string, unknown>
              const actsRaw = Array.isArray(blueprint.acts) ? blueprint.acts : []
              const built: WebsiteSizzlePlanResult = {
                ok: true,
                title: String(analysis.productName || req.url || 'Sizzle'),
                tagline: String(analysis.tagline || ''),
                brandColor: String(analysis.brandColor || req.brandColor),
                highlights: Array.isArray(analysis.highlights) ? analysis.highlights.map(String) : [],
                sourceUrl: req.url || undefined,
                acts: actsRaw.map((a, idx) => {
                  const ao = a as Record<string, unknown>
                  return {
                    index: idx + 1,
                    label: String(ao.label || ao.title || `Act ${idx + 1}`),
                    headline: String(ao.headline || ao.title || ''),
                    subcopy: ao.subheadline ? String(ao.subheadline) : undefined,
                    startSec: Number(ao.startSec ?? idx * (req.durationSec / Math.max(1, actsRaw.length))),
                    durationSec: Number(ao.durationSec ?? req.durationSec / Math.max(1, actsRaw.length))
                  }
                })
              }
              setSizzlePlan(built)
              return built
            }
            if (res && !res.ok) onNotify(res.error || 'Sizzle plan failed', true)
          } finally {
            setSizzleBusy(false)
          }
        }}
        onAssemble={async (planRes, req) => {
          setSizzleBusy(true)
          try {
            const res = await window.directCut?.callMcpTool?.('build_website_sizzle', {
              action: 'one_click',
              product_name: planRes.title,
              tagline: planRes.tagline || '',
              highlights: planRes.highlights,
              brand_color: planRes.brandColor || req.brandColor,
              aspect_ratio: req.aspectRatio,
              duration_sec: req.durationSec,
              url: req.url.trim() || undefined,
              html: /<[a-z][\s\S]*>/i.test(req.offlineClaims) ? req.offlineClaims : undefined
            })
            if (res && !res.ok) {
              onNotify(res.error || 'Assemble failed', true)
              return
            }
            onNotify(t('v24SizAssembledToast'))
            setSizzleOpen(false)
            await onRefreshState()
          } finally {
            setSizzleBusy(false)
          }
        }}
      />
    </div>
  )
}
