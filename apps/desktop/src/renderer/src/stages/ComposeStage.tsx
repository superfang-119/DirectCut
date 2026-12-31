// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense } from 'react'
import '../studio/styles/index.css'
import { StudioIcon } from '../components/Icons'
import type { AppLanguage } from '../i18n'
import { StudioI18nProvider } from '../i18nStudio'
import type { ShellSubModeId } from '../shell/stages'
import type { StudioCanvasGraph, StudioSubtitleCue } from '../studio/studioTypes'
import type { StudioWorkspaceController } from './useStudioWorkspace'
import { normalizeClipboardImagePath } from '../studio/components/canvas/clipboardImageModel'

const LazyTelaFirstRunWizard = React.lazy(() =>
  import('../components/TelaFirstRunWizard').then((m) => ({ default: m.TelaFirstRunWizard }))
)
const LazyCanvasStudioView = React.lazy(() =>
  import('../studio/components/CanvasStudioView').then((m) => ({ default: m.CanvasStudioView }))
)
const LazyDirector3DStageView = React.lazy(() =>
  import('../studio/components/Director3DStageView').then((m) => ({ default: m.Director3DStageView }))
)
const LazyInteractiveStoryView = React.lazy(() =>
  import('../studio/components/InteractiveStoryView').then((m) => ({ default: m.InteractiveStoryView }))
)

export interface ComposeStageProps {
  language: AppLanguage
  subMode: ShellSubModeId
  studio: StudioWorkspaceController
  onNavigateSubMode: (mode: ShellSubModeId) => void
  onOpenMusicStudio?: () => void
  onOpenTelaSettings: () => void
  onNotify: (msg: string, err?: boolean) => void
}

export const ComposeStage: React.FC<ComposeStageProps> = ({
  language,
  subMode,
  studio,
  onNavigateSubMode,
  onOpenMusicStudio,
  onOpenTelaSettings,
  onNotify
}) => {
  const zh = language === 'zh-CN'

  const renderTelaBanner = () =>
    studio.showTelaUnconfiguredBanner ? (
      <div className="dc-tela-banner">
        <div className="dc-tela-banner-main">
          <StudioIcon name="alert" size={13} />
          <span>
            {zh
              ? '编排画布与 3D 预演支持离线设计；渲染视频前请配置 Tela AI 引擎。'
              : 'Canvas and 3D previz work offline; configure Tela before rendering video.'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="tool-btn" onClick={() => studio.setWizardDismissed(false)}>
            {zh ? '打开四步引导' : 'Setup Wizard'}
          </button>
          <button type="button" className="pill-btn" onClick={onOpenTelaSettings}>
            {zh ? '配置 AI 引擎' : 'AI Engine'}
          </button>
        </div>
      </div>
    ) : null

  const renderTelaWizardOverlay = () =>
    studio.showTelaFirstRunWizard ? (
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
    ) : null

  if (subMode === 'mode-director3d') {
    return (
      <StudioI18nProvider lang={language}>
        <div className="dc-stage-page" data-testid="stage-view-director3d">
          {renderTelaWizardOverlay()}
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyDirector3DStageView
              topBanner={renderTelaBanner()}
              lang={language}
              initialStage3d={studio.project?.stage3d}
              shots={studio.shots}
              assets={studio.assets}
              selectedShotId={studio.selectedShot?.id || ''}
              busy={studio.busy}
              onRefreshState={studio.refreshState}
              onSyncShotPrompt={async (shotId, prompt) => {
                await studio.runAction(
                  'update_shot',
                  { shotId, patch: { prompt } },
                  zh ? '已将 3D 空间提示词同步至分镜' : 'Synced 3D spatial prompt to shot'
                )
              }}
              onOpenShotInVideo={(shotId) => {
                void studio.runAction('set_studio_ui', { selectedShotId: shotId }, undefined, false)
                onNavigateSubMode('mode-video')
              }}
              onNotify={onNotify}
            />
          </Suspense>
        </div>
      </StudioI18nProvider>
    )
  }

  if (subMode === 'mode-interactive') {
    return (
      <StudioI18nProvider lang={language}>
        <div className="dc-stage-page" data-testid="stage-view-interactive">
          {renderTelaWizardOverlay()}
          <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
            <LazyInteractiveStoryView
              topBanner={renderTelaBanner()}
              lang={language}
              initialStory={studio.project?.interactiveStory || null}
              assets={studio.assets}
              shots={studio.shots}
              busy={studio.busy}
              onRefreshState={studio.refreshState}
              onOpenShotInVideo={(shotId) => {
                void studio.runAction('set_studio_ui', { selectedShotId: shotId }, undefined, false)
                onNavigateSubMode('mode-video')
              }}
              onNotify={onNotify}
            />
          </Suspense>
        </div>
      </StudioI18nProvider>
    )
  }

  // Default: mode-canvas
  return (
    <StudioI18nProvider lang={language}>
      <div className="dc-stage-page" data-testid="stage-view-canvas">
        {renderTelaWizardOverlay()}
        <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
          <LazyCanvasStudioView
        topBanner={renderTelaBanner()}
        lang={language}
        graph={studio.canvasGraph}
        subtitles={(studio.project?.subtitles || []) as StudioSubtitleCue[]}
        assets={studio.assets}
        shots={studio.shots}
        hwStatus={studio.hwStatus}
        busy={studio.busy}
        onRefreshGraph={studio.refreshCanvasGraph}
        onMutateGraph={async (ops, expectedRevision, quiet) => {
          const res = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            {
              ...ops,
              ...(expectedRevision !== undefined ? { expectedRevision } : {})
            },
            quiet ? undefined : zh ? '画布已更新' : 'Canvas updated',
            false
          )
          if (res) {
            studio.setCanvasGraph({
              revision: res.revision,
              nodes: res.nodes || [],
              edges: res.edges || [],
              canUndo: res.canUndo,
              canRedo: res.canRedo,
              undoDepth: res.undoDepth,
              redoDepth: res.redoDepth
            })
            return true
          }
          return false
        }}
        onPasteNodes={async (ops, expectedRevision) => {
          const res = await studio.runAction<StudioCanvasGraph & { createdNodeIds?: string[] }>(
            'mutate_canvas_graph',
            {
              ...ops,
              ...(expectedRevision !== undefined ? { expectedRevision } : {})
            },
            zh ? '已粘贴节点子图' : 'Pasted node subgraph',
            false
          )
          if (!res) return []
          studio.setCanvasGraph({
            revision: res.revision,
            nodes: res.nodes || [],
            edges: res.edges || [],
            canUndo: res.canUndo,
            canRedo: res.canRedo,
            undoDepth: res.undoDepth,
            redoDepth: res.redoDepth
          })
          await studio.refreshState()
          return res.createdNodeIds || []
        }}
        onOpenShot={(shotId) => {
          void studio.runAction('set_studio_ui', { selectedShotId: shotId }, undefined, false)
          onNavigateSubMode('mode-video')
        }}
        onOpenMusicStudio={onOpenMusicStudio}
        onSynthesizeAndLipSync={async (shotId, text, speaker) => {
          const vo = await studio.runAction<{ outputPath: string; durationSec: number }>('synthesize_voiceover', {
            shotId,
            text,
            speaker,
            engine: 'auto',
            bindToShot: true,
            updateSubtitle: true
          })
          if (!vo) return
          await studio.runAction(
            'apply_lip_sync',
            { shotId, tier: 'draft', async: true },
            zh ? `已合成 ${vo.durationSec.toFixed(2)}s 配音并提交口型同步` : `Voiceover synthesized (${vo.durationSec.toFixed(2)}s) & lip-sync queued`,
            false
          )
          await studio.refreshCanvasGraph(false)
        }}
        onAutoSubtitles={async () => {
          const r = await studio.runAction<{ cueCount: number }>('manage_subtitles', { action: 'auto_from_shots' })
          if (r) {
            onNotify(zh ? `已自动生成 ${r.cueCount} 条字幕` : `Generated ${r.cueCount} subtitle cues`)
            await studio.refreshCanvasGraph(false)
          }
        }}
        onExportSubtitledCut={async () => {
          const r = await studio.runAction<{ outputPath: string }>('export_rough_cut', {
            burnSubtitles: true,
            embedSubtitles: true,
            normalizeLoudness: true
          })
          if (r) onNotify(zh ? `已导出带字幕成片: ${r.outputPath}` : `Exported cut: ${r.outputPath}`)
        }}
        onSaveTemplate={async () => {
          const tplName = `${studio.project?.name || 'Canvas'} Template`
          await studio.runAction(
            'manage_templates',
            {
              action: 'save_current',
              name: tplName,
              category: 'short-drama',
              description: `Saved from DAG canvas (${studio.canvasGraph?.nodes?.length || 0} nodes)`,
              badge: 'Canvas',
              tags: ['canvas', 'custom']
            },
            zh ? `已保存模板「${tplName}」` : `Saved template "${tplName}"`
          )
        }}
        onSyncShotPrompt={async (shotId, prompt, title) => {
          await studio.runAction(
            'update_shot',
            { shotId, patch: { prompt, ...(title ? { title } : {}) } },
            zh ? '节点与分镜提示词已同步' : 'Synced shot prompt',
            false
          )
        }}
        onPatchShot={async (shotId, patch) => {
          await studio.runAction('update_shot', { shotId, patch }, undefined, false)
          await studio.refreshCanvasGraph(false)
        }}
        jobs={studio.jobs}
        onRenderShotDraft={(shotId) => {
          void studio.runAction('render_shot_draft', { shotId, async: true }, zh ? '已提交草稿渲染队列' : 'Queued Draft render', false)
        }}
        onRefineShot={(shotId, tier) => {
          void studio.runAction('refine_shot', { shotId, tier, async: true }, zh ? `已提交 ${tier} 精修队列` : `Queued ${tier} refine`, false)
        }}
        onPushToTimeline={async (mode, shotIds) => {
          const res = await studio.handleSendShotsToTimeline({
            action: mode === 'replace_outdated' ? 'replace_outdated' : 'append',
            shotIds,
            addMarkers: true,
            syncSubtitles: true
          })
          if (res) {
            const count = Number(res.placed_shots ?? res.replaced_count ?? 0)
            onNotify(
              zh
                ? mode === 'replace_outdated'
                  ? `已同步更新 ${count} 个待更新镜头至时间线`
                  : `已推入 ${count} 个镜头至 DirectCut 时间线`
                : mode === 'replace_outdated'
                  ? `Synced ${count} outdated shots to timeline`
                  : `Pushed ${count} shots to DirectCut timeline`,
              false
            )
            await studio.refreshCanvasGraph(false)
          }
        }}
        onFanoutStage3d={async () => {
          const res = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            { fanoutStage3dCameras: true },
            zh ? '已展开 3D 导演台多机位分镜' : 'Fanned out 3D stage cameras into shots',
            false
          )
          if (res) {
            studio.setCanvasGraph({
              revision: res.revision,
              nodes: res.nodes || [],
              edges: res.edges || [],
              canUndo: res.canUndo,
              canRedo: res.canRedo,
              undoDepth: res.undoDepth,
              redoDepth: res.redoDepth
            })
          }
        }}
        onBranchAb={async (nodeIds, videoEngine) => {
          const res = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            {
              duplicateNodeIds: nodeIds,
              branchAb: true,
              ...(videoEngine ? { branchEngine: videoEngine, duplicateOffset: { x: 0, y: 280 } } : {})
            },
            zh ? '已创建 A/B 对比分支节点' : 'Created A/B branch node',
            false
          )
          if (res) {
            studio.setCanvasGraph({
              revision: res.revision,
              nodes: res.nodes || [],
              edges: res.edges || [],
              canUndo: res.canUndo,
              canRedo: res.canRedo,
              undoDepth: res.undoDepth,
              redoDepth: res.redoDepth
            })
            await studio.refreshState()
          }
        }}
        onDuplicateNodes={async (nodeIds) => {
          const res = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            { duplicateNodeIds: nodeIds, branchAb: false },
            zh ? `已复制 ${nodeIds.length} 个节点` : `Duplicated ${nodeIds.length} node(s)`,
            false
          )
          if (res) {
            studio.setCanvasGraph({
              revision: res.revision,
              nodes: res.nodes || [],
              edges: res.edges || [],
              canUndo: res.canUndo,
              canRedo: res.canRedo,
              undoDepth: res.undoDepth,
              redoDepth: res.redoDepth
            })
            await studio.refreshState()
          }
        }}
        onAlignNodes={async (nodeIds, mode) => {
          const res = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            { alignNodes: { nodeIds, mode } },
            undefined,
            false
          )
          if (res) {
            studio.setCanvasGraph({
              revision: res.revision,
              nodes: res.nodes || [],
              edges: res.edges || [],
              canUndo: res.canUndo,
              canRedo: res.canRedo,
              undoDepth: res.undoDepth,
              redoDepth: res.redoDepth
            })
          }
        }}
        onRunShotsBatch={async (shotIds) => {
          if (shotIds.length === 0) return
          for (const sid of shotIds) {
            await studio.runAction('render_shot_draft', { shotId: sid, async: true }, undefined, false)
          }
          onNotify(
            zh ? `已提交 ${shotIds.length} 个分镜至渲染队列` : `Queued ${shotIds.length} shot(s) for render`,
            false
          )
        }}
        onImportDroppedFile={async (filePath, kindHint) => {
          const lower = filePath.toLowerCase()
          const isAudio = /\.(wav|mp3|flac|m4a|ogg|aac)$/i.test(lower)
          const inferredKind = kindHint || (isAudio ? 'audio' : 'scene')
          const baseName = filePath.split(/[\\/]/).pop() || 'Asset'
          const pathKey = normalizeClipboardImagePath(filePath)
          const existing = studio.assets.find((item) => normalizeClipboardImagePath(item.filePath) === pathKey)
          if (existing) return existing.id
          const asset = await studio.runAction<{
            assetId?: string
            asset?: { id?: string; name?: string; kind?: string; filePath?: string }
          }>(
            'import_asset',
            {
              path: filePath,
              filePath,
              kind: inferredKind,
              name: baseName.replace(/\.[^.]+$/, '')
            },
            zh ? `已导入素材：${baseName}` : `Imported asset: ${baseName}`,
            false
          )
          const assetId = asset?.assetId || asset?.asset?.id
          if (assetId) {
            await studio.refreshState()
            return assetId
          }
          return null
        }}
        onSwitchActiveTake={async (shotId, takeId) => {
          const res = await studio.runAction(
            'manage_takes',
            { action: 'set_active', shotId, takeId },
            zh ? '已切换当前镜头版本' : 'Switched active take',
            false
          )
          if (res) {
            await studio.refreshCanvasGraph(false)
          }
        }}
        onExtractFrameToNextShot={async (srcNode, dataUrl, timeSec) => {
          if (!dataUrl) {
            onNotify(zh ? '视频帧尚未加载完成，请先播放或拖帧后再试' : 'Video frame not ready yet; play or scrub first', true)
            return
          }
          const saved = await window.directStudio?.saveDataUrlImage?.(
            dataUrl,
            `frame_${srcNode.id}_${Math.round(timeSec * 100)}`
          )
          if (!saved?.ok || !saved.filePath) {
            onNotify(zh ? '保存定格帧失败' : 'Failed to save extracted frame', true)
            return
          }
          const asset = await studio.runAction<{ id: string }>(
            'import_asset',
            {
              filePath: saved.filePath,
              kind: 'scene',
              name: `${srcNode.label} @ ${timeSec.toFixed(1)}s`
            },
            undefined,
            false
          )
          if (!asset?.id) return
          const frameNodeId = `node_asset_${asset.id}`
          const nextShotTmpId = `node_shot_ext_${Date.now().toString(36)}`
          const nextX = Math.round(srcNode.x + (srcNode.width || 300) + 96)
          const nextY = Math.round(srcNode.y)
          const mutRes = await studio.runAction<StudioCanvasGraph>(
            'mutate_canvas_graph',
            {
              createLinkedEntities: true,
              addNodes: [
                {
                  id: nextShotTmpId,
                  kind: 'shot',
                  refId: '',
                  label: zh ? `${srcNode.label} · 续写` : `${srcNode.label} · Cont.`,
                  x: nextX,
                  y: nextY,
                  data: {
                    mode: 'i2va',
                    prompt: `Continue smoothly from the previous frame at ${timeSec.toFixed(1)}s with natural cinema motion.`
                  }
                }
              ],
              connectEdges: [
                {
                  id: `edge_ext_ff_${Date.now().toString(36)}`,
                  fromNodeId: frameNodeId,
                  toNodeId: nextShotTmpId,
                  port: 'first_frame'
                },
                {
                  id: `edge_ext_flow_${Date.now().toString(36)}`,
                  fromNodeId: srcNode.id,
                  toNodeId: nextShotTmpId,
                  port: 'flow'
                }
              ]
            },
            zh ? `已定格 ${timeSec.toFixed(1)}s 帧并创建续写分镜` : `Extracted ${timeSec.toFixed(1)}s frame into next shot`,
            false
          )
          if (mutRes) {
            studio.setCanvasGraph({
              revision: mutRes.revision,
              nodes: mutRes.nodes || [],
              edges: mutRes.edges || [],
              canUndo: mutRes.canUndo,
              canRedo: mutRes.canRedo,
              undoDepth: mutRes.undoDepth,
              redoDepth: mutRes.redoDepth
            })
            await studio.refreshState()
          }
        }}
          />
        </Suspense>
      </div>
    </StudioI18nProvider>
  )
}
