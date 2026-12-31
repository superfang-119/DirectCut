// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useEffect, useMemo, useState } from 'react'
import type { McpServerStatus } from '../../../preload/index.d'
import { StudioIcon } from '../components/Icons'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { ShellSubModeId } from '../shell/stages'
import { StageToolbar } from '../shell/StageToolbar'
import {
  getCaseLibraryBridge,
  pickLocalizedCaseText,
  type CaseLibraryCategory,
  type CaseLibraryItem
} from '../types/caseLibrary'
import { mapStudioWorkspaceModeToSubMode, type StudioWorkspaceController } from './useStudioWorkspace'

const LazyTelaFirstRunWizard = React.lazy(() =>
  import('../components/TelaFirstRunWizard').then((m) => ({ default: m.TelaFirstRunWizard }))
)

const LazyHomeStudioView = React.lazy(async () => {
  const [, i18nMod, viewMod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('../studio/styles/index.css'),
    import('../i18nStudio'),
    import('../studio/components/HomeStudioView')
  ])
  const { StudioI18nProvider } = i18nMod
  const { HomeStudioView } = viewMod
  const Wrapped: React.FC<React.ComponentProps<typeof HomeStudioView>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <HomeStudioView {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
})

const LazyDramaAdaptView = React.lazy(async () => {
  const [, i18nMod, viewMod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('../studio/styles/index.css'),
    import('../i18nStudio'),
    import('../studio/components/DramaAdaptView')
  ])
  const { StudioI18nProvider } = i18nMod
  const { DramaAdaptView } = viewMod
  const Wrapped: React.FC<React.ComponentProps<typeof DramaAdaptView>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <DramaAdaptView {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
})

export interface StartStageProps {
  language: AppLanguage
  subMode: ShellSubModeId
  editOnlyMode: boolean
  mcpStatus: McpServerStatus | null
  studio: StudioWorkspaceController
  caseLoadingId: string | null
  caseLoadingMode: 'direct' | 'animated' | null
  onLoadCase: (item: CaseLibraryItem, mode: 'direct' | 'animated') => void
  onImportDemoPack: () => void
  onNewEditProject: () => void
  onOpenProjectFile: () => void
  onOpenRecentProjectFile: (path: string) => void
  onNavigateSubMode: (mode: ShellSubModeId) => void
  onOpenTelaSettings: () => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
  onApplyRoomJson?: (roomJson: string | undefined, label?: string) => boolean | void | Promise<boolean | void>
  onNotify: (msg: string, err?: boolean) => void
}

type LauncherTab = 'ai-templates' | 'edit-cases'

export const StartStage: React.FC<StartStageProps> = ({
  language,
  subMode,
  editOnlyMode,
  mcpStatus,
  studio,
  caseLoadingId,
  caseLoadingMode,
  onLoadCase,
  onImportDemoPack,
  onNewEditProject,
  onOpenProjectFile,
  onOpenRecentProjectFile,
  onNavigateSubMode,
  onOpenTelaSettings,
  onImportAudioToTimeline,
  onApplyRoomJson,
  onNotify
}) => {
  const zh = language === 'zh-CN'
  const ex = getExtraTranslations(language)

  const [launcherTab, setLauncherTab] = useState<LauncherTab>(editOnlyMode ? 'edit-cases' : 'ai-templates')
  const [caseItems, setCaseItems] = useState<CaseLibraryItem[]>([])
  const [casesLoading, setCasesLoading] = useState(false)
  const [caseCat, setCaseCat] = useState<'all' | CaseLibraryCategory>('all')
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({})

  useEffect(() => {
    if (editOnlyMode && launcherTab !== 'edit-cases') {
      setLauncherTab('edit-cases')
    }
  }, [editOnlyMode, launcherTab])

  // Load DirectCut editing case library only when viewing edit-cases tab (zero Tela probing)
  useEffect(() => {
    if (launcherTab !== 'edit-cases' || caseItems.length > 0) return
    const bridge = getCaseLibraryBridge()
    if (!bridge?.listCaseLibrary) return
    let alive = true
    setCasesLoading(true)
    void bridge
      .listCaseLibrary()
      .then((list) => {
        if (alive && Array.isArray(list)) setCaseItems(list)
      })
      .finally(() => {
        if (alive) setCasesLoading(false)
      })
    return () => {
      alive = false
    }
  }, [launcherTab, caseItems.length])

  const filteredCases = useMemo(() => {
    if (caseCat === 'all') return caseItems
    return caseItems.filter((c) => c.category === caseCat)
  }, [caseItems, caseCat])

  const categoryLabels: Record<'all' | CaseLibraryCategory, string> = {
    all: ex.casesAllFilter,
    shorts: ex.casesCategoryShorts,
    cinema: ex.casesCategoryCinema,
    montage: ex.casesCategoryMontage,
    podcast: ex.casesCategoryPodcast,
    hdr: ex.casesCategoryHdr
  }

  if (subMode === 'mode-adapt' && !editOnlyMode) {
    return (
      <div className="dc-stage-page" data-testid="stage-view-adapt">
        <StageToolbar
          testId="start-stage-toolbar"
          left={
            <span className="dc-stage-toolbar-hint" style={{ fontSize: 12, color: 'var(--text-dim)' }}>
              {zh ? '短剧改编：四步把故事改编成可渲染的分镜工程' : 'Drama adaptation: turn a story into a storyboard project in four steps'}
            </span>
          }
        />
        {studio.showTelaUnconfiguredBanner && (
          <div className="dc-tela-banner">
            <div className="dc-tela-banner-main">
              <StudioIcon name="alert" size={13} />
              <span>
                {zh
                  ? '尚未配置 Tela AI 引擎，剧本拆解可正常浏览，渲染前请先安装或接管 Tela。'
                  : 'Tela AI engine not configured yet. Configure Tela before rendering shots.'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="tool-btn" onClick={() => studio.setWizardDismissed(false)}>
                {zh ? '打开四步引导' : 'Setup Wizard'}
              </button>
              <button type="button" className="pill-btn" onClick={onOpenTelaSettings}>
                {zh ? 'AI 引擎设置' : 'AI Engine'}
              </button>
            </div>
          </div>
        )}

        <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
          <LazyDramaAdaptView
            lang={language}
            busy={studio.busy}
            onRefreshState={studio.refreshState}
            onProjectBuilt={(targetMode) => {
              void studio.refreshCanvasGraph(false)
              onNavigateSubMode(targetMode === 'canvas' ? 'mode-canvas' : 'mode-video')
            }}
            onNotify={onNotify}
          />
        </Suspense>

        {studio.showTelaFirstRunWizard && (
          <div className="dc-tela-wizard-overlay">
            <Suspense fallback={null}>
              <LazyTelaFirstRunWizard
                language={language}
                status={studio.telaStatus}
                onDismiss={() => studio.setWizardDismissed(true)}
                onConfigured={(st) => {
                  studio.setTelaStatus(st)
                  studio.setWizardDismissed(true)
                }}
                onOpenSettings={onOpenTelaSettings}
                onToast={(m) => onNotify(m, false)}
              />
            </Suspense>
          </div>
        )}
      </div>
    )
  }

  // Default: mode-home (Unified Launcher: AI Studio Templates + DirectCut Editing Cases)
  const studioMcpInfo = mcpStatus
    ? { running: mcpStatus.running, port: mcpStatus.port, url: mcpStatus.endpoint, toolCount: mcpStatus.toolCount }
    : null

  const showAiTemplates = launcherTab === 'ai-templates' && !editOnlyMode

  return (
    <div className="dc-stage-page" data-testid="stage-view-home">
      <StageToolbar
        testId="start-stage-toolbar"
        left={
          <div className="dc-seg-group" role="tablist">
            {!editOnlyMode && (
              <button
                type="button"
                role="tab"
                aria-selected={launcherTab === 'ai-templates'}
                data-testid="start-tab-ai-templates"
                className={`dc-seg-btn ${launcherTab === 'ai-templates' ? 'active' : ''}`}
                onClick={() => setLauncherTab('ai-templates')}
              >
                <StudioIcon name="spark" size={12} />
                <span>{zh ? 'AI 制片模板' : 'AI Studio Templates'}</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={launcherTab === 'edit-cases'}
              data-testid="start-tab-edit-cases"
              className={`dc-seg-btn ${launcherTab === 'edit-cases' ? 'active' : ''}`}
              onClick={() => setLauncherTab('edit-cases')}
            >
              <StudioIcon name="scissors" size={12} />
              <span>{zh ? '剪辑案例工程' : 'Editing Case Projects'}</span>
            </button>
          </div>
        }
        right={
          <>
            {!showAiTemplates && (
              <>
                <button type="button" className="tool-btn" data-testid="start-btn-import-demo" onClick={onImportDemoPack}>
                  <StudioIcon name="package" size={12} />
                  <span>{zh ? '导入演示素材包' : 'Import Demo Pack'}</span>
                </button>
                <button type="button" className="tool-btn" data-testid="start-btn-open-project" onClick={onOpenProjectFile}>
                  <StudioIcon name="folder" size={12} />
                  <span>{zh ? '打开工程' : 'Open Project'}</span>
                </button>
                {!editOnlyMode && (
                  <button
                    type="button"
                    data-testid="start-btn-open-music"
                    className="tool-btn"
                    onClick={() => onNavigateSubMode('mode-music')}
                  >
                    <StudioIcon name="music" size={12} />
                    <span>{zh ? '音乐制作台' : 'Music Studio'}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="start-btn-new-edit"
                  className="pill-btn"
                  onClick={onNewEditProject}
                >
                  <StudioIcon name="scissors" size={12} />
                  <span>{zh ? '直接进入剪辑台' : 'Open Edit Timeline'}</span>
                </button>
              </>
            )}
          </>
        }
      />

      {showAiTemplates ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyHomeStudioView
              lang={language}
              project={studio.project}
              availableTemplates={studio.studioState?.availableTemplates}
              hwStatus={studio.hwStatus}
              mcpStatus={studioMcpInfo}
              busy={studio.busy}
              onBlankCanvas={async () => {
                await studio.ensureStudioLoaded()
                const r = await studio.runAction(
                  'new_studio_project',
                  { name: zh ? '新建空白画布工程' : 'Blank Canvas Project' },
                  zh ? '已新建空白画布工程' : 'Created blank canvas project'
                )
                if (r) {
                  await studio.refreshCanvasGraph(false)
                  onNavigateSubMode('mode-canvas')
                }
              }}
              onGoto3D={() => onNavigateSubMode('mode-director3d')}
              onGotoAdapt={() => onNavigateSubMode('mode-adapt')}
              onGotoInteractive={() => onNavigateSubMode('mode-interactive')}
              onOpenProjectFile={onOpenProjectFile}
              onNewEditProject={onNewEditProject}
              onOpenMusic={() => onNavigateSubMode('mode-music')}
              onImportAudioToTimeline={onImportAudioToTimeline}
              onApplyRoomJson={onApplyRoomJson}
              onOpenRecentProject={async (p) => {
                if (/\.(room|dcut|cutplay)$/i.test(p)) {
                  onOpenRecentProjectFile(p)
                  return
                }
                await studio.ensureStudioLoaded()
                const r = await studio.runAction('open_studio_project', { path: p }, zh ? `已打开工程: ${p}` : `Opened: ${p}`)
                if (r) {
                  await studio.refreshCanvasGraph(false)
                  onNavigateSubMode('mode-video')
                }
              }}
              onRefreshState={studio.refreshState}
              onAfterInstantiateTemplate={(_tpl, targetMode) => {
                void studio.refreshCanvasGraph(false)
                onNavigateSubMode(targetMode === 'canvas' ? 'mode-canvas' : 'mode-video')
              }}
              onChangeWorkspaceMode={(wm) => onNavigateSubMode(mapStudioWorkspaceModeToSubMode(wm))}
              onNotify={onNotify}
            />
          </Suspense>
        </div>
      ) : (
        <div className="dc-stage-scroll" data-testid="start-edit-cases-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div>
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 3 }}>{ex.casesModalTitle}</h2>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{ex.casesModalSubtitle}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div className="dc-seg-group" role="tablist" data-testid="start-case-category-filter">
                {(['all', 'shorts', 'cinema', 'montage', 'podcast', 'hdr'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={caseCat === cat}
                    className={`dc-seg-btn ${caseCat === cat ? 'active' : ''}`}
                    onClick={() => setCaseCat(cat)}
                  >
                    {categoryLabels[cat]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {casesLoading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>
              {zh ? '正在加载剪辑案例库…' : 'Loading editing case library…'}
            </div>
          ) : filteredCases.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>
              {ex.casesEmpty}
            </div>
          ) : (
            <div className="dc-card-grid">
              {filteredCases.map((item) => {
                const title = pickLocalizedCaseText(item.title, language, item.id)
                const desc = pickLocalizedCaseText(item.subtitle, language, '')
                const isBusy = caseLoadingId === item.id
                const selectedVariantId = selectedVariants[item.id] || item.variants?.[0]?.id || ''
                return (
                  <div key={item.id} className="dc-surface-card" data-testid={`start-case-card-${item.id}`}>
                    {item.thumbDataUrl && (
                      <div style={{ height: 118, borderRadius: 6, overflow: 'hidden', border: '1px solid var(--stroke)', background: 'var(--field)' }}>
                        <img src={item.thumbDataUrl} alt={title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 700 }}>{title}</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {item.aspect} · {item.fps}fps
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-dim)', lineHeight: 1.5, flex: 1 }}>
                      {desc}
                    </div>
                    {item.variants && item.variants.length > 0 && (
                      <select
                        className="select"
                        data-testid="start-case-variant-select"
                        data-case-id={item.id}
                        aria-label={zh ? '选择输出变体' : 'Output variant'}
                        value={selectedVariantId}
                        disabled={Boolean(caseLoadingId)}
                        onChange={(event) => setSelectedVariants((prev) => ({ ...prev, [item.id]: event.target.value }))}
                        style={{ width: '100%', fontSize: 11 }}
                      >
                        {item.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.label}</option>)}
                      </select>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 4 }}>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                        {item.source === 'tela'
                          ? `${item.variants?.length || 0} ${zh ? '个输出' : 'outputs'}`
                          : `${item.durationSec.toFixed(1)}s · ${item.clipCount} ${zh ? '片段' : 'clips'}`}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {item.source !== 'tela' && (
                          <button
                            type="button"
                            className="tool-btn"
                            disabled={Boolean(caseLoadingId)}
                            onClick={() => onLoadCase({ ...item, selectedVariantId }, 'animated')}
                          >
                            {isBusy && caseLoadingMode === 'animated' ? '…' : ex.casesPlayMagicShow}
                          </button>
                        )}
                        <button
                          type="button"
                          className="pill-btn"
                          disabled={Boolean(caseLoadingId)}
                          onClick={() => onLoadCase({ ...item, selectedVariantId }, 'direct')}
                        >
                          {isBusy && caseLoadingMode === 'direct' ? '…' : ex.casesOpenDirect}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
