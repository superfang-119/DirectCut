// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useEffect, useRef, useState } from 'react'
import '../studio/styles/index.css'
import { StudioIcon, type StudioIconName } from '../components/Icons'
import type { AppLanguage } from '../i18n'
import { StudioI18nProvider } from '../i18nStudio'
import type { ShellSubModeId } from '../shell/stages'
import { StageToolbar } from '../shell/StageToolbar'
import { AssetsHubView } from '../studio/components/AssetsHubView'
import { UnifiedAssetLibraryView } from '../studio/components/UnifiedAssetLibraryView'
import type { MediaUsageSummary } from '../studio/unifiedAssetModel'
import type { AssetKind } from '../studio/studioTypes'
import type { MediaAsset } from '../types/project'
import type { StudioWorkspaceController } from './useStudioWorkspace'

const LazyTelaFirstRunWizard = React.lazy(() =>
  import('../components/TelaFirstRunWizard').then((m) => ({ default: m.TelaFirstRunWizard }))
)
const LazyUpscaleStudioView = React.lazy(() =>
  import('../studio/components/UpscaleStudioView').then((m) => ({ default: m.UpscaleStudioView }))
)
const LazyVoiceStudioView = React.lazy(() =>
  import('../studio/components/VoiceStudioView').then((m) => ({ default: m.VoiceStudioView }))
)
const LazyExtrasStudioView = React.lazy(() =>
  import('../studio/components/ExtrasStudioView').then((m) => ({ default: m.ExtrasStudioView }))
)

export interface AssetsStageProps {
  language: AppLanguage
  subMode: ShellSubModeId
  studio: StudioWorkspaceController
  editMediaAssets: MediaAsset[]
  editMediaThumbs: Record<string, string>
  editMediaOfflinePaths: Set<string>
  editMediaUsage: Record<string, MediaUsageSummary>
  onOpenImportEditMedia: () => void
  onAppendEditAssetToTimeline: (asset: MediaAsset) => void
  onNavigateSubMode: (mode: ShellSubModeId) => void
  onOpenTelaSettings: () => void
  onOpenModelDownload?: (packId?: string) => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

type AssetSourceFilter = 'all' | 'reference' | 'edit-media'

interface ImportMenuItem {
  key: string
  label: string
  icon: StudioIconName
  testId?: string
  title?: string
  onSelect: () => void
}

/** 「导入 ▾」下拉：二级栏整体 overflow:hidden，弹层按触发按钮位置以 fixed 定位避免被裁切 */
const ImportMenu: React.FC<{ label: string; items: ImportMenuItem[]; disabled?: boolean }> = ({ label, items, disabled }) => {
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null)

  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPos(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [pos])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="tool-btn"
        data-testid="assets-import-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={Boolean(pos)}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation()
          if (pos) {
            setPos(null)
            return
          }
          const r = btnRef.current?.getBoundingClientRect()
          if (r) setPos({ top: Math.round(r.bottom + 4), right: Math.max(8, Math.round(window.innerWidth - r.right)) })
        }}
      >
        <StudioIcon name="plus" size={12} />
        <span>{label}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {pos && (
        <div
          className="uxsa-menu"
          role="menu"
          data-testid="assets-import-menu"
          style={{ top: pos.top, right: pos.right }}
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              className="uxsa-menu-item"
              data-testid={it.testId}
              title={it.title}
              onClick={() => {
                setPos(null)
                it.onSelect()
              }}
            >
              <StudioIcon name={it.icon} size={13} />
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export const AssetsStage: React.FC<AssetsStageProps> = ({
  language,
  subMode,
  studio,
  editMediaAssets,
  editMediaThumbs,
  editMediaOfflinePaths,
  editMediaUsage,
  onOpenImportEditMedia,
  onAppendEditAssetToTimeline,
  onNavigateSubMode,
  onOpenTelaSettings,
  onOpenModelDownload,
  onImportAudioToTimeline,
  onNotify
}) => {
  const zh = language === 'zh-CN'
  const [sourceTab, setSourceTab] = useState<AssetSourceFilter>('all')
  const [refKind, setRefKind] = useState<'all' | AssetKind>('all')
  const [refHubVisited, setRefHubVisited] = useState(sourceTab === 'reference')
  useEffect(() => {
    if (sourceTab === 'reference') setRefHubVisited(true)
  }, [sourceTab])

  const renderTelaGate = () => (
    <>
      {studio.showTelaUnconfiguredBanner && (
        <div className="dc-tela-banner">
          <div className="dc-tela-banner-main">
            <StudioIcon name="alert" size={13} />
            <span>
              {zh
                ? '尚未安装或配置 Tela 引擎，本地 AI 生图与视频超分需先完成配置。'
                : 'Tela engine is not configured yet. Configure Tela to enable local AI image generation & upscaling.'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="tool-btn" onClick={() => studio.setWizardDismissed(false)}>
              {zh ? '打开四步引导' : 'Setup Wizard'}
            </button>
            <button type="button" className="pill-btn" onClick={onOpenTelaSettings}>
              {zh ? '配置 AI 引擎' : 'Configure Tela'}
            </button>
          </div>
        </div>
      )}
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
    </>
  )

  if (subMode === 'mode-upscale') {
    return (
      <StudioI18nProvider lang={language}>
        <div className="dc-stage-page" data-testid="stage-view-upscale">
          <StageToolbar
            testId="assets-stage-toolbar"
            left={
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                {zh ? '超分放大：图片 / 视频提升分辨率，结果可一键入库或新建镜头' : 'Upscale: increase image / video resolution, then import or create a shot'}
              </span>
            }
          />
          {renderTelaGate()}
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyUpscaleStudioView
          lang={language}
          assets={studio.assets}
          shots={studio.shots}
          preselectedAssetId={studio.upscalePreselectAssetId}
          busy={studio.busy}
          hwStatus={studio.hwStatus}
          capabilities={studio.telaStatus?.capabilities ?? null}
          onOpenModelDownload={onOpenModelDownload}
          previewConfig={studio.studioState?.previewConfig || null}
          livePreview={studio.livePreview}
          onUpdatePreviewConfig={async (patch) => {
            await studio.runAction('set_studio_ui', patch, undefined, false)
          }}
          onRunUpscale={studio.handleRunUpscale}
          onInspectKittyPath={async (filePath, title) => {
            await studio.handleInspectKitty({ path: filePath, title })
          }}
          onCreateShotFromUpscaledImage={async (filePath, title, w, h) => {
            const imp = await studio.runAction<{ assetId: string }>('import_asset', {
              path: filePath,
              kind: 'scene',
              name: title.slice(0, 40)
            })
            const addRes = await studio.runAction<{ shotId: string }>('add_shot', {
              title: title.slice(0, 40),
              mode: 'i2va',
              width: w > 0 ? w : 1920,
              height: h > 0 ? h : 1088,
              frames: 56,
              prompt: 'Crisp high-resolution sunlit scene with smooth natural camera movement and ambient sound.'
            })
            if (addRes?.shotId && imp?.assetId) {
              await studio.runAction('bind_shot_refs', { shotId: addRes.shotId, firstFrameAssetId: imp.assetId }, undefined, false)
              await studio.runAction('set_studio_ui', { selectedShotId: addRes.shotId }, zh ? '已以超分图新建镜头' : 'Created shot from upscaled image', false)
              onNavigateSubMode('mode-video')
            }
          }}
          onOpenFolder={(p) => void window.directStudio?.openPath?.(p)}
            />
          </Suspense>
        </div>
      </StudioI18nProvider>
    )
  }

  if (subMode === 'mode-voice') {
    return (
      <StudioI18nProvider lang={language}>
        <div className="dc-stage-page" data-testid="stage-view-voice">
          <StageToolbar
            testId="assets-stage-toolbar"
            left={
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                {zh
                  ? '本地配音与声纹工坊：VoxCPM2 48kHz 捏声线/克隆 + IndexTTS 2.5 控演绎 + Voice QC'
                  : 'Local Voice & Voiceprint Studio: VoxCPM2 48kHz design/clone + IndexTTS 2.5 + Voice QC'}
              </span>
            }
          />
          {renderTelaGate()}
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyVoiceStudioView
              lang={language}
              assets={studio.assets}
              shots={studio.shots}
              onOpenSettings={onOpenTelaSettings}
              onRefreshState={studio.refreshState}
              onNotify={onNotify}
              onOpenMusicStudio={() => onNavigateSubMode('mode-music')}
              onImportAudioToTimeline={onImportAudioToTimeline}
            />
          </Suspense>
        </div>
      </StudioI18nProvider>
    )
  }

  if (subMode === 'mode-extras') {
    return (
      <StudioI18nProvider lang={language}>
        <div className="dc-stage-page" data-testid="stage-view-extras">
          <StageToolbar
            testId="assets-stage-toolbar"
            left={
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                {zh
                  ? '群众演员工坊：28 大影视垂类 16MP 2×6 活人母表 · 无损单格精裁回贴 · V3/V4 分流推镜'
                  : 'Extras Casting Studio: 28 presets · 16MP 2x6 lifelike sheets · lossless cell crop/patch · V3/V4 dispatch'}
              </span>
            }
          />
          {renderTelaGate()}
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyExtrasStudioView
              lang={language}
              assets={studio.assets}
              shots={studio.shots}
              selectedShotId={studio.selectedShot?.id}
              onRefreshState={studio.refreshState}
              onNavigateImageStudio={() => onNavigateSubMode('mode-image')}
              onNavigateVideoStudio={() => onNavigateSubMode('mode-video')}
              onNotify={onNotify}
            />
          </Suspense>
        </div>
      </StudioI18nProvider>
    )
  }

  // Default: mode-assets (Unified Reference Assets + DirectCut Editing Media Library)
  const mediaImportItems: ImportMenuItem[] = [
    {
      key: 'media',
      label: zh ? '视频 / 音频 / 图片…' : 'Video / audio / image…',
      icon: 'film',
      testId: 'btn-assets-import-edit-media',
      onSelect: onOpenImportEditMedia
    }
  ]
  const referenceImportItems: ImportMenuItem[] = [
    {
      key: 'local',
      label: zh ? '参考资产…' : 'Reference asset…',
      icon: 'folder',
      testId: 'btn-assets-import',
      onSelect: () => void studio.handleImportAsset(refKind === 'all' ? 'character' : refKind)
    },
    {
      key: 'glb',
      label: zh ? '.glb 3D 模型…' : '.glb 3D model…',
      icon: 'brick',
      testId: 'btn-assets-import-glb',
      title: zh
        ? '导入本地 .glb/.gltf 模型到道具库（也可在 3D 导演台生成）'
        : 'Import a local .glb/.gltf model into the prop library (or generate one in the 3D Director)',
      onSelect: () => void studio.handleImportAsset('prop')
    }
  ]
  const creationImportItems: ImportMenuItem[] = [
    {
      key: 'ai',
      label: zh ? 'AI 生图' : 'AI image',
      icon: 'palette',
      testId: 'btn-assets-goto-image',
      onSelect: () => onNavigateSubMode('mode-image')
    },
    {
      key: 'ai-video',
      label: zh ? 'AI 视频' : 'AI video',
      icon: 'video',
      testId: 'btn-assets-goto-video',
      onSelect: () => onNavigateSubMode('mode-video-create')
    },
    {
      key: 'extras',
      label: zh ? '群演工坊 (2×6)' : 'Extras Studio (2×6)',
      icon: 'grid',
      testId: 'btn-assets-goto-extras',
      onSelect: () => onNavigateSubMode('mode-extras')
    }
  ]
  const importItems: ImportMenuItem[] =
    sourceTab === 'all'
      ? [...mediaImportItems, ...referenceImportItems, ...creationImportItems]
      : sourceTab === 'reference'
        ? [...referenceImportItems, ...creationImportItems]
        : [...mediaImportItems, creationImportItems[0]]

  const refCount = studio.assets.length
  const mediaCount = editMediaAssets.length

  return (
    <StudioI18nProvider lang={language}>
      <div className="dc-stage-page" data-testid="stage-view-assets">
      <StageToolbar
        testId="assets-stage-toolbar"
        left={
          <div className="dc-seg-group" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'all'}
              data-testid="assets-filter-all"
              className={`dc-seg-btn ${sourceTab === 'all' ? 'active' : ''}`}
              onClick={() => setSourceTab('all')}
            >
              <StudioIcon name="folderStack" size={12} />
              <span>
                {zh ? '全部素材' : 'All Assets'}
                {refCount + mediaCount > 0 ? ` (${refCount + mediaCount})` : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'reference'}
              data-testid="assets-filter-reference"
              className={`dc-seg-btn ${sourceTab === 'reference' ? 'active' : ''}`}
              onClick={() => setSourceTab('reference')}
            >
              <StudioIcon name="user" size={12} />
              <span>
                {zh ? '参考资产' : 'Reference Assets'}
                {refCount > 0 ? ` (${refCount})` : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'edit-media'}
              data-testid="assets-filter-edit-media"
              className={`dc-seg-btn ${sourceTab === 'edit-media' ? 'active' : ''}`}
              onClick={() => setSourceTab('edit-media')}
            >
              <StudioIcon name="film" size={12} />
              <span>
                {zh ? '剪辑媒体' : 'Editing Media'}
                {mediaCount > 0 ? ` (${mediaCount})` : ''}
              </span>
            </button>
          </div>
        }
        right={
          <ImportMenu label={zh ? '导入' : 'Import'} items={importItems} disabled={studio.busy} />
        }
      />
      {renderTelaGate()}

      {(refHubVisited || sourceTab === 'reference') && (
        <div style={{ display: sourceTab === 'reference' ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column', overflow: 'hidden' }}>
          <AssetsHubView
            lang={language}
            assets={studio.assets}
            selectedAssetId={studio.uiState?.selectedAssetId || ''}
            hasSelectedShot={Boolean(studio.selectedShot)}
            selectedShotLabel={studio.selectedShot ? `${studio.selectedShot.code} · ${studio.selectedShot.title}` : undefined}
            busy={studio.busy}
            onSelectAsset={(id) => void studio.runAction('set_studio_ui', { selectedAssetId: id }, undefined, false)}
            onImportAsset={studio.handleImportAsset}
            onGotoImageStudio={() => onNavigateSubMode('mode-image')}
            onGotoDirector3D={() => onNavigateSubMode('mode-director3d')}
            onInspectKitty={(a) => studio.handleInspectKitty({ assetId: a.id, title: a.name })}
            onBakeRefMod={async (a) => {
              await studio.runAction('bake_refmod', { refAssetId: a.id, name: `rm_${a.name}`, description: a.prompt || a.name }, zh ? `参考模型烘焙完成: ${a.name}` : `Baked reference model: ${a.name}`)
            }}
            onBindShot={studio.handleBindShot}
            onBindViggle={studio.handleBindViggle}
            onOpenUpscaleDrawer={(target) => studio.setUpscaleDrawerTarget(target)}
            onOpenFolder={(p) => void window.directStudio?.openPath?.(p)}
            onDeleteAsset={async (id) => {
              await studio.runAction('delete_asset', { assetId: id }, zh ? '已移除资产' : 'Asset removed')
            }}
            onKindTabChange={setRefKind}
          />
        </div>
      )}
      <div style={{ display: sourceTab !== 'reference' ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column', overflow: 'hidden' }}>
        <UnifiedAssetLibraryView
          source={sourceTab}
          editMediaAssets={editMediaAssets}
          referenceAssets={studio.assets}
          shots={studio.shots}
          editMediaThumbs={editMediaThumbs}
          editMediaOfflinePaths={editMediaOfflinePaths}
          editMediaUsage={editMediaUsage}
          selectedReferenceId={studio.uiState?.selectedAssetId || ''}
          selectedShotLabel={studio.selectedShot ? `${studio.selectedShot.code} · ${studio.selectedShot.title}` : undefined}
          hasSelectedShot={Boolean(studio.selectedShot)}
          busy={studio.busy}
          onSelectReference={(id) => void studio.runAction('set_studio_ui', { selectedAssetId: id }, undefined, false)}
          onAppendMedia={(asset) => {
            onAppendEditAssetToTimeline(asset)
            onNavigateSubMode('mode-edit-timeline')
          }}
          onImportMedia={onOpenImportEditMedia}
          onImportReference={() => void studio.handleImportAsset('character')}
          onGotoImageStudio={() => onNavigateSubMode('mode-image')}
          onGotoDirector3D={() => onNavigateSubMode('mode-director3d')}
          onOpenPath={(path) => void window.directStudio?.openPath?.(path)}
          onInspectReference={(asset) => void studio.handleInspectKitty({ assetId: asset.id, title: asset.name })}
          onBindReference={(asset, role) => void studio.handleBindShot(asset, role)}
          onLocateReferenceShot={(shotId) => {
            void studio.handleSelectShotById(shotId).then(() => onNavigateSubMode('mode-video'))
          }}
        />
      </div>
      </div>
    </StudioI18nProvider>
  )
}
