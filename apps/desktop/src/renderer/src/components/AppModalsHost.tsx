// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense } from 'react'
import type { ExportQueueJob, McpServerStatus, ProjectImportReport } from '../../../preload/index.d'
import type { ImportWarningLocation } from './capcutInterchangeModel'
import type { ClipMotion, ShapeKind } from '../../../shared/clipMotion'
import { MCP_SSOT_TOOL_COUNT } from '../../../shared/mcpGeneratedCatalog'
import type { EngineStatusSnapshot } from '../../../shared/telaEngineTypes'
import type {
  NamedLayoutId,
  TextAnimationId,
  Wave2FxKind,
  Wave2TransitionKind
} from '../../../shared/wave2Catalog'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { ShellSubModeId, UiDensity } from '../shell/stages'
import type { CaseLibraryItem } from '../types/caseLibrary'
import type { MagicNotePayload, MagicShowPlan, MagicStageEvent } from '../types/magicAnim'
import { normalizeLoadedProject, type Clip, type MagicHistoryEntry, type Project } from '../types/project'
import type { StudioAuditReport } from './HealthCheckModal'
import type { SettingsTabId, TimeDisplayStyle } from './SettingsModal'
import type { TelaSettingsSubTab } from './TelaEngineSettingsTabs'
import type { ResolvedTheme, ThemeMode } from './TopTitleBar'
import type { GalleryTab } from './VisualGalleryModal'
import { ConfirmDialog } from './ui/ConfirmDialog'

// Lazy-loaded heavy modals & command bar (split into on-demand async chunks + idle-prefetched after first paint)
const loadCaseLibraryModal = () => import('./CaseLibraryModal')
const loadExportModal = () => import('./ExportModal')
const loadHealthCheckModal = () => import('./HealthCheckModal')
const loadMagicBar = () => import('./MagicBar')
const loadMcpAgentsModal = () => import('./McpAgentsModal')
const loadSettingsModal = () => import('./SettingsModal')
const loadShortcutsModal = () => import('./ShortcutsModal')
const loadTranscriptEditorPanel = () => import('./TranscriptEditorPanel')
const loadVersionHistoryModal = () => import('./VersionHistoryModal')
const loadVisualGalleryModal = () => import('./VisualGalleryModal')
const loadMulticamModal = () => import('./MulticamModal')
const loadProjectImportReportModal = () => import('./ProjectImportReportModal')

export const MODAL_PREFETCH_LOADERS = [
  loadExportModal,
  loadSettingsModal,
  loadMagicBar,
  loadTranscriptEditorPanel,
  loadVersionHistoryModal,
  loadVisualGalleryModal,
  loadMulticamModal,
  loadMcpAgentsModal,
  loadHealthCheckModal,
  loadShortcutsModal,
  loadCaseLibraryModal
] as const

const CaseLibraryModal = React.lazy(() => loadCaseLibraryModal().then((m) => ({ default: m.CaseLibraryModal })))
const ExportModal = React.lazy(() => loadExportModal().then((m) => ({ default: m.ExportModal })))
const HealthCheckModal = React.lazy(() => loadHealthCheckModal().then((m) => ({ default: m.HealthCheckModal })))
const MagicBar = React.lazy(() => loadMagicBar().then((m) => ({ default: m.MagicBar })))
const McpAgentsModal = React.lazy(() => loadMcpAgentsModal().then((m) => ({ default: m.McpAgentsModal })))
const SettingsModal = React.lazy(() => loadSettingsModal().then((m) => ({ default: m.SettingsModal })))
const ShortcutsModal = React.lazy(() => loadShortcutsModal().then((m) => ({ default: m.ShortcutsModal })))
const TranscriptEditorPanel = React.lazy(() =>
  loadTranscriptEditorPanel().then((m) => ({ default: m.TranscriptEditorPanel }))
)
const VersionHistoryModal = React.lazy(() =>
  loadVersionHistoryModal().then((m) => ({ default: m.VersionHistoryModal }))
)
const VisualGalleryModal = React.lazy(() =>
  loadVisualGalleryModal().then((m) => ({ default: m.VisualGalleryModal }))
)
const MulticamModal = React.lazy(() => loadMulticamModal().then((m) => ({ default: m.MulticamModal })))
const ProjectImportReportModal = React.lazy(() =>
  loadProjectImportReportModal().then((m) => ({ default: m.ProjectImportReportModal }))
)

export interface PendingDeleteMediaState {
  assetIds: string[]
  assetNames: string[]
  clipCount: number
}

export interface AppModalsHostProps {
  language: AppLanguage
  project: Project
  projectPath: string
  projectTitle: string
  selectedClipId: string | null
  selectedClip: Clip | null
  playheadRef: React.MutableRefObject<number>
  uiPlayhead: number
  thumbs: Record<string, string>
  activeSubMode: ShellSubModeId
  selectSubMode: (subMode: ShellSubModeId) => void

  // Appearance & preferences
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  timeStyle: TimeDisplayStyle
  uiDensity: UiDensity
  editOnlyMode: boolean
  defaultStartInEdit: boolean
  autoSaveEnabled: boolean
  hideMagic: boolean
  swarmEnabled: boolean
  setSwarmEnabled: (next: boolean) => void

  // Modal visibility flags & initial tabs
  showShortcuts: boolean
  setShowShortcuts: (open: boolean) => void
  showSettings: boolean
  setShowSettings: (open: boolean) => void
  settingsInitialTab: SettingsTabId
  setSettingsInitialTab: (tab: SettingsTabId) => void
  settingsInitialTelaSubTab: TelaSettingsSubTab
  settingsInitialPackId?: string
  showCases: boolean
  setShowCases: (open: boolean) => void
  caseLoadingId: string | null
  caseLoadingMode: 'direct' | 'animated' | null
  showHealthModal: boolean
  setShowHealthModal: (open: boolean) => void
  studioHealthReport: StudioAuditReport | null
  showExport: boolean
  exportJobs: readonly ExportQueueJob[]
  setShowExport: (open: boolean) => void
  importReport: ProjectImportReport | null
  onCloseImportReport: () => void
  onLocateImportWarning: (location: ImportWarningLocation) => Promise<boolean>
  showMcpModal: boolean
  setShowMcpModal: (open: boolean) => void
  mcpStatus: McpServerStatus | null
  setMcpStatus: (next: McpServerStatus | null) => void
  showMagicBar: boolean
  setShowMagicBar: (open: boolean) => void
  showTranscriptPanel: boolean
  setShowTranscriptPanel: (open: boolean) => void
  showVersionsModal: boolean
  setShowVersionsModal: (open: boolean) => void
  showGalleryModal: boolean
  setShowGalleryModal: (open: boolean) => void
  galleryInitialTab: GalleryTab
  showMulticamModal: boolean
  setShowMulticamModal: (open: boolean) => void

  // Confirm dialogs
  pendingCloseTab: { title: string } | null
  confirmCloseTab: (choice: 'save' | 'discard' | 'cancel') => Promise<void> | void
  pendingDeleteMedia: PendingDeleteMediaState | null
  setPendingDeleteMedia: (next: PendingDeleteMediaState | null) => void
  onDeleteMediaAssets: (assetIds: string[]) => void

  // Action callbacks
  showToast: (msg: string, ms?: number) => void
  mutateProject: (fn: (prev: Project) => Project) => void
  seekTo: (t: number) => void
  onChangeLanguage: (lang: AppLanguage) => void
  onChangeTheme: (theme: ThemeMode) => void
  onChangeTimeStyle: (style: TimeDisplayStyle) => void
  onChangeUiDensity: (density: UiDensity) => void
  onToggleEditOnlyMode: (next: boolean) => void
  onToggleDefaultStartInEdit: (next: boolean) => void
  onToggleAutoSave: (next: boolean) => void
  onToggleHideMagic: (next: boolean) => void
  onToggleProxy: () => void
  onTelaStatusChange: (st: EngineStatusSnapshot) => void
  onLoadCase: (item: CaseLibraryItem, mode: 'direct' | 'animated') => void
  onLoadSamples: () => void
  onRefreshStudioAudit?: () => void
  onAutoEdit: () => void
  onRecordMagicHistory: (entry: MagicHistoryEntry) => void
  onMagicStageChange: (ev: MagicStageEvent) => void
  onStartShowPlan: (plan: MagicShowPlan) => void
  onMagicNote: (note: MagicNotePayload) => void
  onApplyGalleryFx: (fxKind: Wave2FxKind) => void
  onApplyGalleryTransition: (kind: Wave2TransitionKind, duration: number) => void
  onApplyGalleryLook: (lookId: string) => void
  onApplyNamedLayout: (layoutId: NamedLayoutId) => void
  onApplyCaptionPreset?: (presetId: string) => void
  onApplyGalleryTextAnimation: (
    animId: Exclude<TextAnimationId, 'none'>,
    sampleText: string,
    secondarySample?: string
  ) => void
  onUpdateSelectedClipMotion: (motion: ClipMotion | undefined) => void
  onAddShape: (shapeKind: ShapeKind) => void
  onAddTransitionClip: (kind: Wave2TransitionKind, duration: number) => void
  onInsertSoundAsset: (item: { id: string; name: string; absPath: string; category: string; duration: number }) => Promise<void> | void
}

export const AppModalsHost: React.FC<AppModalsHostProps> = ({
  language,
  project,
  projectPath,
  projectTitle,
  selectedClipId,
  selectedClip,
  playheadRef,
  uiPlayhead,
  thumbs,
  activeSubMode,
  selectSubMode,
  theme,
  resolvedTheme,
  timeStyle,
  uiDensity,
  editOnlyMode,
  defaultStartInEdit,
  autoSaveEnabled,
  hideMagic,
  swarmEnabled,
  setSwarmEnabled,
  showShortcuts,
  setShowShortcuts,
  showSettings,
  setShowSettings,
  settingsInitialTab,
  setSettingsInitialTab,
  settingsInitialTelaSubTab,
  settingsInitialPackId,
  showCases,
  setShowCases,
  caseLoadingId,
  caseLoadingMode,
  showHealthModal,
  setShowHealthModal,
  studioHealthReport,
  showExport,
  exportJobs,
  setShowExport,
  importReport,
  onCloseImportReport,
  onLocateImportWarning,
  showMcpModal,
  setShowMcpModal,
  mcpStatus,
  setMcpStatus,
  showMagicBar,
  setShowMagicBar,
  showTranscriptPanel,
  setShowTranscriptPanel,
  showVersionsModal,
  setShowVersionsModal,
  showGalleryModal,
  setShowGalleryModal,
  galleryInitialTab,
  showMulticamModal,
  setShowMulticamModal,
  pendingCloseTab,
  confirmCloseTab,
  pendingDeleteMedia,
  setPendingDeleteMedia,
  onDeleteMediaAssets,
  showToast,
  mutateProject,
  seekTo,
  onChangeLanguage,
  onChangeTheme,
  onChangeTimeStyle,
  onChangeUiDensity,
  onToggleEditOnlyMode,
  onToggleDefaultStartInEdit,
  onToggleAutoSave,
  onToggleHideMagic,
  onToggleProxy,
  onTelaStatusChange,
  onLoadCase,
  onLoadSamples,
  onRefreshStudioAudit,
  onAutoEdit,
  onRecordMagicHistory,
  onMagicStageChange,
  onStartShowPlan,
  onMagicNote,
  onApplyGalleryFx,
  onApplyGalleryTransition,
  onApplyGalleryLook,
  onApplyNamedLayout,
  onApplyCaptionPreset,
  onApplyGalleryTextAnimation,
  onUpdateSelectedClipMotion,
  onAddShape,
  onAddTransitionClip,
  onInsertSoundAsset
}) => {
  const ex = getExtraTranslations(language)
  const zh = language === 'zh-CN'
  const otherModalOpen = Boolean(
    showShortcuts ||
      showSettings ||
      showCases ||
      showHealthModal ||
      showExport ||
      showMcpModal ||
      showMagicBar ||
      showTranscriptPanel ||
      showVersionsModal ||
      showGalleryModal ||
      showMulticamModal ||
      pendingCloseTab ||
      pendingDeleteMedia
  )

  return (
    <>
      <Suspense fallback={null}>
        {showShortcuts && (
          <ShortcutsModal
            language={language}
            onClose={() => setShowShortcuts(false)}
            onToast={showToast}
          />
        )}

        {showSettings && (
          <SettingsModal
            language={language}
            theme={theme}
            resolvedTheme={resolvedTheme}
            initialTab={settingsInitialTab}
            initialTelaSubTab={settingsInitialTelaSubTab}
            initialPackId={settingsInitialPackId}
            onActiveTabChange={setSettingsInitialTab}
            timeStyle={timeStyle}
            uiDensity={uiDensity}
            editOnlyMode={editOnlyMode}
            defaultStartInEdit={defaultStartInEdit}
            autoSaveEnabled={autoSaveEnabled}
            hideMagic={hideMagic}
            proxyEnabled={Boolean(project.proxyEnabled)}
            swarmEnabled={swarmEnabled}
            mcpPort={mcpStatus?.port || 47920}
            mcpToolCount={mcpStatus?.toolCount ?? MCP_SSOT_TOOL_COUNT}
            onChangeLanguage={onChangeLanguage}
            onChangeTheme={onChangeTheme}
            onChangeTimeStyle={onChangeTimeStyle}
            onChangeUiDensity={onChangeUiDensity}
            onToggleEditOnlyMode={onToggleEditOnlyMode}
            onToggleDefaultStartInEdit={onToggleDefaultStartInEdit}
            onToggleAutoSave={onToggleAutoSave}
            onToggleHideMagic={onToggleHideMagic}
            onToggleProxy={onToggleProxy}
            onToggleSwarm={(next) => {
              setSwarmEnabled(next)
              void window.directCut?.setMagicConfig?.({ swarmEnabled: next })
            }}
            onTelaStatusChange={onTelaStatusChange}
            onOpenMcp={() => setShowMcpModal(true)}
            onOpenShortcuts={() => setShowShortcuts(true)}
            onToast={showToast}
            onClose={() => setShowSettings(false)}
          />
        )}

        {showCases && (
          <CaseLibraryModal
            language={language}
            loadingCaseId={caseLoadingId}
            loadingMode={caseLoadingMode}
            onLoadCase={onLoadCase}
            onImportDemoPack={onLoadSamples}
            onClose={() => setShowCases(false)}
          />
        )}

        {showHealthModal && (
          <HealthCheckModal
            project={project}
            language={language}
            studioAuditReport={studioHealthReport}
            onRefreshStudioAudit={onRefreshStudioAudit}
            onApplyFixedProject={(nextProj, summaryMsg) => {
              mutateProject(() => nextProj)
              showToast(summaryMsg, 3200)
            }}
            onClose={() => setShowHealthModal(false)}
          />
        )}

        {showExport && (
          <ExportModal
            project={project}
            projectName={projectTitle}
            language={language}
            initialTimeSec={playheadRef.current}
            exportJobs={exportJobs}
            editOnlyMode={editOnlyMode}
            onSeekTo={seekTo}
            onClose={() => setShowExport(false)}
            onExportEnqueued={(filename) => showToast(`${ex.exportEnqueuedToast}: ${filename}`, 2800)}
          />
        )}

        {importReport && !otherModalOpen && (
          <ProjectImportReportModal
            report={importReport}
            project={project}
            language={language}
            onClose={onCloseImportReport}
            onLocate={onLocateImportWarning}
          />
        )}

        {showMcpModal && (
          <McpAgentsModal
            status={mcpStatus}
            language={language}
            onStatusChange={setMcpStatus}
            onClose={() => setShowMcpModal(false)}
          />
        )}

        {showMagicBar && (
          <MagicBar
            open={showMagicBar}
            project={project}
            language={language}
            playheadRef={playheadRef}
            selectedClipId={selectedClipId}
            swarmEnabled={swarmEnabled}
            onSwarmEnabledChange={setSwarmEnabled}
            onClose={() => setShowMagicBar(false)}
            onAutoEdit={onAutoEdit}
            onRecordHistory={onRecordMagicHistory}
            onToast={(msg) => showToast(msg, 3200)}
            onMagicStageChange={onMagicStageChange}
            onStartShowPlan={onStartShowPlan}
            onMagicNote={onMagicNote}
            onApplyPartialProject={(roomJson) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                }
              } catch {
                // ignore malformed partial project
              }
            }}
          />
        )}

        {showTranscriptPanel && (
          <TranscriptEditorPanel
            open={showTranscriptPanel}
            language={language}
            project={project}
            playhead={playheadRef.current}
            onSeek={seekTo}
            onApplyRoomJson={(roomJson, toastMsg) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                  if (toastMsg) showToast(toastMsg, 2600)
                }
              } catch {
                showToast(zh ? '应用脚本变更失败' : 'Failed to apply transcript edit', 2600)
              }
            }}
            onToast={(msg, ms) => showToast(msg, ms ?? 2600)}
            onClose={() => {
              setShowTranscriptPanel(false)
              if (activeSubMode === 'mode-edit-script') selectSubMode('mode-edit-timeline')
            }}
          />
        )}

        {showVersionsModal && (
          <VersionHistoryModal
            open={showVersionsModal}
            language={language}
            project={project}
            projectPath={projectPath}
            projectTitle={projectTitle}
            onRestoreRoomJson={(roomJson, label) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                  showToast(label, 3000)
                }
              } catch {
                showToast(zh ? '恢复快照失败' : 'Failed to parse snapshot', 2600)
              }
            }}
            onToast={(msg, ms) => showToast(msg, ms ?? 2600)}
            onClose={() => setShowVersionsModal(false)}
          />
        )}

        {showGalleryModal && (
          <VisualGalleryModal
            open={showGalleryModal}
            language={language}
            project={project}
            playhead={uiPlayhead}
            selectedClip={selectedClip}
            initialTab={galleryInitialTab}
            onClose={() => {
              setShowGalleryModal(false)
              if (activeSubMode === 'mode-edit-gallery') selectSubMode('mode-edit-timeline')
            }}
            onApplyFx={onApplyGalleryFx}
            onApplyTransition={onApplyGalleryTransition}
            onApplyLook={onApplyGalleryLook}
            onApplyLayout={onApplyNamedLayout}
            onApplyCaptionPreset={onApplyCaptionPreset}
            onApplyTextAnimation={onApplyGalleryTextAnimation}
            onApplyMotion={onUpdateSelectedClipMotion}
            onAddShape={onAddShape}
            onAddTransitionClip={onAddTransitionClip}
            onInsertSoundAsset={onInsertSoundAsset}
          />
        )}

        {showMulticamModal && (
          <MulticamModal
            open={showMulticamModal}
            language={language}
            project={project}
            playhead={uiPlayhead}
            thumbs={thumbs}
            onClose={() => {
              setShowMulticamModal(false)
              if (activeSubMode === 'mode-edit-multicam') selectSubMode('mode-edit-timeline')
            }}
            onApplyProject={(nextProj) => mutateProject(() => normalizeLoadedProject(nextProj))}
            onMutateProject={mutateProject}
            onToast={(msg) => showToast(msg, 2600)}
          />
        )}
      </Suspense>

      <ConfirmDialog
        open={Boolean(pendingCloseTab)}
        title={ex.unsavedCloseTitle}
        ariaLabel={ex.unsavedCloseTitle}
        body={ex.unsavedCloseBody}
        highlightName={pendingCloseTab?.title}
        onCancel={() => void confirmCloseTab('cancel')}
        actions={[
          { key: 'cancel', label: ex.unsavedCancel, onClick: () => void confirmCloseTab('cancel') },
          { key: 'discard', label: ex.unsavedDiscardClose, variant: 'danger', onClick: () => void confirmCloseTab('discard') },
          { key: 'save', label: ex.unsavedSaveAndClose, variant: 'prominent', autoFocus: true, onClick: () => void confirmCloseTab('save') }
        ]}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMedia)}
        title={zh ? '确认删除正在使用的素材？' : 'Delete media used on timeline?'}
        ariaLabel={zh ? '删除正在使用的素材？' : 'Delete media in use?'}
        body={
          pendingDeleteMedia
            ? zh
              ? `所选素材正在时间轴中被 ${pendingDeleteMedia.clipCount} 个片段使用。删除素材将同时移除这些片段（可撤销）。`
              : `This media is referenced by ${pendingDeleteMedia.clipCount} clip(s) on the timeline. Removing it will also delete those clips (undoable).`
            : null
        }
        highlightName={
          pendingDeleteMedia
            ? `${pendingDeleteMedia.assetNames.slice(0, 3).join(', ')}${pendingDeleteMedia.assetNames.length > 3 ? ` (+${pendingDeleteMedia.assetNames.length - 3})` : ''}`
            : undefined
        }
        onCancel={() => setPendingDeleteMedia(null)}
        actions={[
          { key: 'cancel', label: ex.unsavedCancel, onClick: () => setPendingDeleteMedia(null) },
          {
            key: 'delete',
            label: zh ? '删除素材及关联片段' : 'Delete Media & Clips',
            variant: 'danger',
            autoFocus: true,
            onClick: () => {
              if (!pendingDeleteMedia) return
              const ids = pendingDeleteMedia.assetIds
              setPendingDeleteMedia(null)
              onDeleteMediaAssets(ids)
            }
          }
        ]}
      />
    </>
  )
}
