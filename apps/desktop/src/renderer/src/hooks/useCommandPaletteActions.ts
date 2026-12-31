// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useMemo } from 'react'
import type { CrewDeskSession } from '../../../shared/agentCrewTypes'
import type { ResolvedTheme } from '../components/TopTitleBar'
import type { AppLanguage } from '../i18n'
import type { CommandPaletteAction } from '../shell/CommandPalette'
import {
  getStageLabel,
  getSubModeLabel,
  getVisibleStages,
  getVisibleSubModes,
  type ShellStageId,
  type ShellSubModeId,
  type UiDensity
} from '../shell/stages'

export interface UseCommandPaletteActionsParams {
  language: AppLanguage
  editOnlyMode: boolean
  proxyEnabled: boolean
  resolvedTheme: ResolvedTheme
  uiDensity: UiDensity
  selectStage: (stage: ShellStageId) => void
  selectSubMode: (subMode: ShellSubModeId) => void
  ensureStudioLoaded: () => Promise<unknown>
  onStudioAddShot: () => Promise<unknown>
  onStudioRenderCurrentShot: () => void
  onStudioBatchDraft: () => void
  onPushStudioShotsToTimeline: () => Promise<unknown>
  onOpenByoaDrawer: () => void
  crewDesks?: CrewDeskSession[]
  onSelectCrewDesk?: (deskId: string) => void
  onSpawnCrewPreset3Desk?: () => void
  onOpenCrewInbox?: () => void
  onOpenTelaSettings: () => void
  onCreateNewTab: () => void
  onOpenRoom: () => void
  onSaveRoom: () => void
  onOpenImport: () => void
  onAutoEdit: () => void
  onOneClickAutoCaptions: () => void
  onToggleProxy: () => void
  onOpenUnifiedHealthCheck: () => void
  onOpenGeneralSettings: () => void
  onOpenShortcuts: () => void
  onCycleTheme: () => void
  onChangeUiDensity: (density: UiDensity) => void
  onChangeLanguage: (lang: AppLanguage) => void
  onOpenMcpModal: () => void
}

export function useCommandPaletteActions({
  language,
  editOnlyMode,
  proxyEnabled,
  resolvedTheme,
  uiDensity,
  selectStage,
  selectSubMode,
  ensureStudioLoaded,
  onStudioAddShot,
  onStudioRenderCurrentShot,
  onStudioBatchDraft,
  onPushStudioShotsToTimeline,
  onOpenByoaDrawer,
  crewDesks,
  onSelectCrewDesk,
  onSpawnCrewPreset3Desk,
  onOpenCrewInbox,
  onOpenTelaSettings,
  onCreateNewTab,
  onOpenRoom,
  onSaveRoom,
  onOpenImport,
  onAutoEdit,
  onOneClickAutoCaptions,
  onToggleProxy,
  onOpenUnifiedHealthCheck,
  onOpenGeneralSettings,
  onOpenShortcuts,
  onCycleTheme,
  onChangeUiDensity,
  onChangeLanguage,
  onOpenMcpModal
}: UseCommandPaletteActionsParams): CommandPaletteAction[] {
  return useMemo(() => {
    const zh = language === 'zh-CN'
    const visibleStages = getVisibleStages(editOnlyMode)
    const stageCmds: CommandPaletteAction[] = visibleStages.map((st) => ({
      id: `stage-${st.id}`,
      category: zh ? '页面' : 'Pages',
      label: zh ? `打开「${getStageLabel(st, language)}」` : `Open ${getStageLabel(st, language)}`,
      hint: getVisibleSubModes(st.id, editOnlyMode)
        .map((m) => getSubModeLabel(m, language))
        .join(' / '),
      shortcut: st.shortcutLabel,
      keywords: `${st.id} ${st.labelZh} ${st.labelEn} ${
        st.id === 'compose'
          ? 'create creation 创作 编排 制片'
          : st.id === 'produce'
            ? 'create production 创作 制片 分镜'
            : st.id === 'music'
              ? 'music song bgm 音乐 歌曲'
              : st.id === 'voice'
                ? 'voice sound tts 声音 声线 配音 克隆'
              : st.id === 'image'
                ? 'image picture draw t2i 图片 生图 绘图 图像'
              : st.id === 'video'
                ? 'video film t2v i2v mp4 视频 生视频 短片'
              : st.id === 'start'
                ? 'home launcher 首页 开始'
                : ''
      }`,
      icon: st.icon,
      run: () => selectStage(st.id)
    }))

    const subModeCmds: CommandPaletteAction[] = visibleStages.flatMap((st) =>
      getVisibleSubModes(st.id, editOnlyMode).map((sub) => ({
        id: `sub-${sub.id}`,
        category: getStageLabel(st, language),
        label: zh ? `打开「${getSubModeLabel(sub, language)}」` : `Open ${getSubModeLabel(sub, language)}`,
        keywords: `${sub.id} ${sub.labelZh} ${sub.labelEn}`,
        icon: sub.icon,
        run: () => selectSubMode(sub.id)
      }))
    )

    const studioCmds: CommandPaletteAction[] = editOnlyMode
      ? []
      : [
          {
            id: 'studio-add-shot',
            category: zh ? '制片' : 'Produce',
            label: zh ? '新增分镜镜头' : 'Add Storyboard Shot',
            keywords: 'add shot new 新建 镜头 分镜',
            icon: 'plus',
            run: async () => {
              await ensureStudioLoaded()
              await onStudioAddShot()
              selectSubMode('mode-video')
            }
          },
          {
            id: 'studio-render-current',
            category: zh ? '制片' : 'Produce',
            label: zh ? '渲染当前镜头 Draft' : 'Render Current Shot Draft',
            shortcut: 'R',
            keywords: 'render draft shot 渲染 当前镜头',
            icon: 'bolt',
            run: async () => {
              await ensureStudioLoaded()
              onStudioRenderCurrentShot()
            }
          },
          {
            id: 'studio-batch-draft',
            category: zh ? '制片' : 'Produce',
            label: zh ? '批量 Draft 智能入队' : 'Batch Draft Render Queue',
            shortcut: 'Shift+R',
            keywords: 'batch draft render 批量',
            icon: 'bolt',
            run: async () => {
              await ensureStudioLoaded()
              onStudioBatchDraft()
            }
          },
          {
            id: 'studio-to-timeline',
            category: zh ? '制片' : 'Produce',
            label: zh ? '分镜片段上时间线' : 'Send Storyboard Shots to Timeline',
            keywords: 'timeline shots sync 上时间线',
            icon: 'scissors',
            run: async () => {
              await ensureStudioLoaded()
              await onPushStudioShotsToTimeline()
            }
          },
          {
            id: 'studio-byoa',
            category: 'AI',
            label: zh ? '打开 BYOA 编程 Agent 导演抽屉' : 'Open BYOA Agent Director Drawer',
            keywords: 'byoa agent codex claude crew desk 工位 剧组',
            icon: 'bot',
            run: onOpenByoaDrawer
          },
          ...(onSpawnCrewPreset3Desk
            ? [
                {
                  id: 'crew-spawn-preset-3desk',
                  category: zh ? '剧组工位' : 'Crew',
                  label: zh ? '一键拉起 3 工位小剧组（分镜 / 制片渲染 / 主剪辑）' : 'Spawn 3-Desk Mini Crew (Script / Render / Edit)',
                  shortcut: 'Ctrl+Shift+J',
                  keywords: 'crew desk preset 3desk orca mini studio 小剧组 工位 一键编队',
                  icon: 'layers' as const,
                  run: onSpawnCrewPreset3Desk
                }
              ]
            : []),
          ...(onOpenCrewInbox
            ? [
                {
                  id: 'crew-open-inbox',
                  category: zh ? '剧组工位' : 'Crew',
                  label: zh ? '打开剧组统一待办收件箱（Needs You）' : 'Open Unified Crew Inbox (Needs You)',
                  keywords: 'crew inbox needs you 待办 收件箱 审批 工位',
                  icon: 'bell' as const,
                  run: onOpenCrewInbox
                }
              ]
            : []),
          ...(crewDesks || []).map((d) => ({
            id: `crew-desk-${d.deskId}`,
            category: zh ? '剧组工位' : 'Crew Desk',
            label: zh ? `切换工位：${d.title}（${d.status}）` : `Jump to Desk: ${d.title} (${d.status})`,
            hint: `${d.role} · ${d.mcpGroups}${d.draftToken ? ' · draft' : ''}`,
            keywords: `crew desk 工位 切换 ${d.deskId} ${d.title} ${d.role} ${d.agentId} ${d.status}`,
            icon: 'bot' as const,
            run: () => onSelectCrewDesk?.(d.deskId)
          })),
          {
            id: 'sys-tela-settings',
            category: zh ? '设置' : 'Settings',
            label: zh ? '打开 AI 引擎 (Tela) 与模型库设置' : 'Open AI Engine (Tela) Settings',
            keywords: 'tela engine model download 设置 引擎 模型',
            icon: 'gear',
            run: onOpenTelaSettings
          }
        ]

    const coreCmds: CommandPaletteAction[] = [
      {
        id: 'proj-new',
        category: zh ? '工程' : 'Project',
        label: zh ? '新建剪辑工程页签' : 'New Project Tab',
        shortcut: 'Ctrl+N',
        keywords: 'new project tab 新建',
        icon: 'plus',
        run: () => {
          onCreateNewTab()
          selectSubMode('mode-edit-timeline')
        }
      },
      {
        id: 'proj-open',
        category: zh ? '工程' : 'Project',
        label: zh ? '打开本地工程 (.dcut / .room)' : 'Open Project File',
        shortcut: 'Ctrl+O',
        keywords: 'open project room dcut 打开',
        icon: 'folder',
        run: onOpenRoom
      },
      {
        id: 'proj-save',
        category: zh ? '工程' : 'Project',
        label: zh ? '保存当前工程' : 'Save Current Project',
        shortcut: 'Ctrl+S',
        keywords: 'save project 保存',
        icon: 'save',
        run: onSaveRoom
      },
      {
        id: 'proj-import',
        category: zh ? '媒体' : 'Media',
        label: zh ? '导入视频 / 音频 / 图片素材' : 'Import Media Files',
        shortcut: 'Ctrl+I',
        keywords: 'import media 导入 素材',
        icon: 'folder',
        run: onOpenImport
      },
      {
        id: 'edit-auto-edit',
        category: zh ? '剪辑' : 'Edit',
        label: zh ? 'AI 一键混剪' : 'AI Auto-Edit',
        keywords: 'auto edit montage 混剪 自动剪辑',
        icon: 'spark',
        run: () => {
          selectSubMode('mode-edit-timeline')
          onAutoEdit()
        }
      },
      {
        id: 'edit-auto-captions',
        category: zh ? '剪辑' : 'Edit',
        label: zh ? '一键识别语音并添加样式字幕' : 'One-Click Auto Captions',
        keywords: 'captions subtitle whisper 字幕',
        icon: 'message',
        run: () => {
          selectSubMode('mode-edit-timeline')
          onOneClickAutoCaptions()
        }
      },
      {
        id: 'edit-proxy-toggle',
        category: zh ? '剪辑' : 'Edit',
        label: zh
          ? `${proxyEnabled ? '关闭' : '开启'} 4K 媒体代理`
          : `${proxyEnabled ? 'Disable' : 'Enable'} Media Proxy`,
        keywords: 'proxy 4k 代理',
        icon: 'film',
        run: onToggleProxy
      },
      {
        id: 'deliver-export',
        category: zh ? '交付' : 'Deliver',
        label: zh ? '打开成片导出交付页' : 'Open Delivery Export Workbench',
        shortcut: 'Ctrl+E',
        keywords: 'export mp4 mov prores 导出',
        icon: 'rocket',
        run: () => {
          selectSubMode('mode-export')
        }
      },
      {
        id: 'deliver-health',
        category: zh ? '交付' : 'Deliver',
        label: zh ? '运行统一工程体检' : 'Run Project Health Check',
        keywords: 'health audit check 体检 巡检',
        icon: 'shield',
        run: onOpenUnifiedHealthCheck
      },
      {
        id: 'deliver-versions',
        category: zh ? '交付' : 'Deliver',
        label: zh ? '打开版本快照历史' : 'Open Version Snapshots',
        keywords: 'versions snapshot history 快照 版本',
        icon: 'clock',
        run: () => selectSubMode('mode-versions')
      },
      {
        id: 'sys-settings',
        category: zh ? '设置' : 'Settings',
        label: zh ? '打开偏好设置' : 'Open Preferences',
        shortcut: 'Ctrl+,',
        keywords: 'settings preferences 设置',
        icon: 'gear',
        run: onOpenGeneralSettings
      },
      {
        id: 'sys-shortcuts',
        category: zh ? '设置' : 'Settings',
        label: zh ? '查看作用域快捷键' : 'View Scoped Shortcuts',
        shortcut: '?',
        keywords: 'shortcuts keymap 快捷键',
        icon: 'bulb',
        run: onOpenShortcuts
      },
      {
        id: 'sys-theme-cycle',
        category: zh ? '外观' : 'Appearance',
        label: zh ? '切换界面主题（暗黑 / 深灰 / 琥珀 / 亮色）' : 'Cycle Theme (Dark / Grey / Amber / Light)',
        keywords: 'theme dark light amber grey 主题',
        icon: resolvedTheme === 'light' ? 'sun' : 'moon',
        run: onCycleTheme
      },
      {
        id: 'sys-density-toggle',
        category: zh ? '外观' : 'Appearance',
        label: zh
          ? `切换界面密度（当前：${uiDensity === 'compact' ? '紧凑' : '标准'}）`
          : `Toggle UI Density (${uiDensity})`,
        keywords: 'density compact comfortable 密度 紧凑 标准',
        icon: 'sliders',
        run: () => onChangeUiDensity(uiDensity === 'compact' ? 'comfortable' : 'compact')
      },
      {
        id: 'sys-lang-toggle',
        category: zh ? '外观' : 'Appearance',
        label: zh ? '切换界面语言为 English' : 'Switch Language to 简体中文',
        keywords: 'language english chinese 语言 中文 英文',
        icon: 'globe',
        run: () => onChangeLanguage(zh ? 'en' : 'zh-CN')
      },
      {
        id: 'sys-mcp',
        category: 'MCP',
        label: zh ? '查看 MCP 服务器与 Agent 接入配置' : 'Open MCP Server & Agent Connections',
        keywords: 'mcp agent claude codex cursor',
        icon: 'plug',
        run: onOpenMcpModal
      }
    ]

    return [...stageCmds, ...subModeCmds, ...studioCmds, ...coreCmds]
  }, [
    editOnlyMode,
    ensureStudioLoaded,
    language,
    onAutoEdit,
    onChangeLanguage,
    onChangeUiDensity,
    onCreateNewTab,
    onCycleTheme,
    onOneClickAutoCaptions,
    onOpenByoaDrawer,
    crewDesks,
    onSelectCrewDesk,
    onSpawnCrewPreset3Desk,
    onOpenCrewInbox,
    onOpenGeneralSettings,
    onOpenImport,
    onOpenMcpModal,
    onOpenRoom,
    onOpenShortcuts,
    onOpenTelaSettings,
    onOpenUnifiedHealthCheck,
    onPushStudioShotsToTimeline,
    onSaveRoom,
    onStudioAddShot,
    onStudioBatchDraft,
    onStudioRenderCurrentShot,
    onToggleProxy,
    proxyEnabled,
    resolvedTheme,
    selectStage,
    selectSubMode,
    uiDensity
  ])
}
