// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StudioIcon } from '../components/Icons'
import type { ProjectTabMeta } from '../components/TopTitleBar'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import { MCP_SSOT_VERSION } from '../../../shared/mcpGeneratedCatalog'
import type { MagicStageState } from '../types/magicAnim'
import { kbd } from './kbd'
import {
  getNavigationStage,
  getStageDef,
  getStageLabel,
  getStagePrimaryLabel,
  getSubModeDef,
  getSubModeLabel,
  getSubModeTitle,
  getVisibleContextSubModes,
  type ShellStageId,
  type ShellSubModeId
} from './stages'

export interface TitleBarProps {
  isWindowsPlatform: boolean
  language: AppLanguage
  tabs: ProjectTabMeta[]
  activeTabId: string
  recentFiles: string[]
  activeStage: ShellStageId
  activeSubMode: ShellSubModeId
  editOnlyMode: boolean
  busy?: boolean
  magicStage: MagicStageState
  magicWorker: string
  magicColor: string
  onSwitchTab: (id: string) => void
  onCloseTab: (id: string) => void
  onCloseOtherTabs: (keepId: string) => void
  onCreateNewTab: () => void
  onOpenProject: () => void
  onOpenRecentFile: (filePath: string) => void
  onSaveProject: (forceSaveAs?: boolean) => void
  onExportBundle: () => void
  onOpenTemplates: () => void
  onSelectSubMode: (mode: ShellSubModeId) => void
  onOpenCommandPalette: (initialMagicMode?: boolean) => void
  onAbortMagic: () => void
  onStagePrimaryAction: (stage: ShellStageId) => void
  onGoHome: () => void
  railCollapsed?: boolean
  onToggleRailCollapsed?: () => void
}

export const TitleBar: React.FC<TitleBarProps> = React.memo(({
  isWindowsPlatform,
  language,
  tabs,
  activeTabId,
  recentFiles,
  activeStage,
  activeSubMode,
  editOnlyMode,
  busy = false,
  magicStage,
  magicWorker,
  magicColor,
  onSwitchTab,
  onCloseTab,
  onCloseOtherTabs,
  onCreateNewTab,
  onOpenProject,
  onOpenRecentFile,
  onSaveProject,
  onExportBundle,
  onOpenTemplates,
  onSelectSubMode,
  onOpenCommandPalette,
  onAbortMagic,
  onStagePrimaryAction,
  onGoHome,
  railCollapsed = false,
  onToggleRailCollapsed
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'

  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [tabCtxMenu, setTabCtxMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)
  const [maxVisibleTabs, setMaxVisibleTabs] = useState(3)

  const leftRef = useRef<HTMLDivElement>(null)
  const menuWrapRef = useRef<HTMLDivElement>(null)
  const overflowRef = useRef<HTMLDivElement>(null)
  const tabCtxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const updateMax = (): void => {
      const w = window.innerWidth
      if (w < 1360) setMaxVisibleTabs(2)
      else if (w < 1680) setMaxVisibleTabs(3)
      else setMaxVisibleTabs(5)
    }
    updateMax()
    window.addEventListener('resize', updateMax)
    return () => window.removeEventListener('resize', updateMax)
  }, [])

  useEffect(() => {
    if (!projectMenuOpen && !overflowOpen && !tabCtxMenu) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node | null
      if (projectMenuOpen && menuWrapRef.current && !menuWrapRef.current.contains(target)) {
        setProjectMenuOpen(false)
      }
      if (overflowOpen && overflowRef.current && !overflowRef.current.contains(target)) {
        setOverflowOpen(false)
      }
      if (tabCtxMenu && tabCtxRef.current && !tabCtxRef.current.contains(target)) {
        setTabCtxMenu(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [projectMenuOpen, overflowOpen, tabCtxMenu])

  const { visibleTabs, hiddenTabs } = useMemo(() => {
    if (tabs.length <= maxVisibleTabs) {
      return { visibleTabs: tabs, hiddenTabs: [] as ProjectTabMeta[] }
    }
    const activeIdx = tabs.findIndex((t) => t.id === activeTabId)
    const vis = tabs.slice(0, maxVisibleTabs)
    if (activeIdx >= maxVisibleTabs) {
      vis[vis.length - 1] = tabs[activeIdx]
    }
    const visIds = new Set(vis.map((t) => t.id))
    return {
      visibleTabs: vis,
      hiddenTabs: tabs.filter((t) => !visIds.has(t.id))
    }
  }, [tabs, maxVisibleTabs, activeTabId])

  const stageDef = getStageDef(activeStage)
  const navigationStageDef = getStageDef(getNavigationStage(activeStage, activeSubMode))
  const subDef = getSubModeDef(activeSubMode)
  const visibleSubModes = getVisibleContextSubModes(activeStage, activeSubMode, editOnlyMode)
  const showSubTabs = visibleSubModes.length > 1
  const stageLabel = getStageLabel(navigationStageDef, language)
  const subLabel = getSubModeLabel(subDef, language)
  const primaryLabel = getStagePrimaryLabel(stageDef, language)

  const isMagicWorking =
    magicStage === 'looking' ||
    magicStage === 'analyzing' ||
    magicStage === 'thinking' ||
    magicStage === 'editing'

  return (
    <header
      className={`dc-titlebar ${isWindowsPlatform ? '' : 'dc-titlebar-no-win-overlay'}`}
      data-testid="shell-titlebar"
      data-swarm-zone="topbar"
    >
      {/* Left: Brand Logo + Project Menu + Multi-Project Tabs */}
      <div ref={leftRef} className="dc-titlebar-left">
        {onToggleRailCollapsed && (
          <button
            type="button"
            data-testid="btn-toggle-stage-rail"
            className={`dc-rail-collapse-btn${railCollapsed ? ' active' : ''}`}
            onClick={onToggleRailCollapsed}
            aria-pressed={railCollapsed}
            title={
              railCollapsed
                ? zh ? '展开左侧 9 页主导航' : 'Expand Left Navigation Rail'
                : zh ? '收起左侧导航（纯净剪映 4 窗格全屏）' : 'Collapse Left Rail (Pure 4-Pane Edit View)'
            }
            aria-label={zh ? '切换左侧导航栏' : 'Toggle Left Navigation Rail'}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="2" />
              <path d="M5.8 2.5V13.5" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className="dc-brand-mark"
          onClick={onGoHome}
          title={`DirectCut v${MCP_SSOT_VERSION}`}
          aria-label="DirectCut"
        >
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <rect x="1" y="1" width="16" height="16" rx="4.2" fill="url(#dc-brand-grad)" />
            <path d="M5.5 5.2L13.2 9L5.5 12.8V5.2Z" fill="#ffffff" />
            <defs>
              <linearGradient id="dc-brand-grad" x1="1" y1="1" x2="17" y2="17" gradientUnits="userSpaceOnUse">
                <stop stopColor="#ff4a1c" />
                <stop offset="1" stopColor="#ff7a3d" />
              </linearGradient>
            </defs>
          </svg>
        </button>

        <div ref={menuWrapRef} className="dc-proj-menu-wrap">
          <button
            type="button"
            data-testid="btn-project-menu"
            className={`dc-proj-menu-btn ${projectMenuOpen ? 'open' : ''}`}
            onClick={() => setProjectMenuOpen((v) => !v)}
            title={zh ? '工程菜单（新建 / 打开 / 保存 / 导出便携包 / 模板）' : 'Project Menu'}
            aria-expanded={projectMenuOpen}
            aria-haspopup="menu"
          >
            <StudioIcon name="folder" size={13} />
            <span className="dc-proj-menu-caret" aria-hidden="true">▾</span>
          </button>

          {projectMenuOpen && (
            <div className="dc-popover dc-proj-menu-popover" role="menu" data-testid="project-menu-popover">
              <button
                type="button"
                role="menuitem"
                className="dc-menu-item"
                onClick={() => {
                  setProjectMenuOpen(false)
                  onCreateNewTab()
                }}
              >
                <span className="dc-menu-item-main">
                  <StudioIcon name="plus" size={13} />
                  <span>{zh ? '新建工程' : 'New Project'}</span>
                </span>
                <kbd className="mono">{kbd('Ctrl+N')}</kbd>
              </button>

              <button
                type="button"
                role="menuitem"
                className="dc-menu-item"
                onClick={() => {
                  setProjectMenuOpen(false)
                  onOpenProject()
                }}
              >
                <span className="dc-menu-item-main">
                  <StudioIcon name="folder" size={13} />
                  <span>{zh ? '打开工程 (.dcut / .room / .dstudio)' : 'Open Project…'}</span>
                </span>
                <kbd className="mono">{kbd('Ctrl+O')}</kbd>
              </button>

              <button
                type="button"
                role="menuitem"
                className="dc-menu-item"
                onClick={() => {
                  setProjectMenuOpen(false)
                  onSaveProject(false)
                }}
              >
                <span className="dc-menu-item-main">
                  <StudioIcon name="save" size={13} />
                  <span>{tr.save}</span>
                </span>
                <kbd className="mono">{kbd('Ctrl+S')}</kbd>
              </button>

              <button
                type="button"
                role="menuitem"
                className="dc-menu-item"
                onClick={() => {
                  setProjectMenuOpen(false)
                  onSaveProject(true)
                }}
              >
                <span className="dc-menu-item-main">
                  <StudioIcon name="doc" size={13} />
                  <span>{zh ? '另存为…' : 'Save As…'}</span>
                </span>
                <kbd className="mono">{kbd('Ctrl+Shift+S')}</kbd>
              </button>

              <div className="dc-menu-divider" />

              <button
                type="button"
                role="menuitem"
                data-testid="btn-templates"
                className="dc-menu-item"
                onClick={() => {
                  setProjectMenuOpen(false)
                  onOpenTemplates()
                }}
              >
                <span className="dc-menu-item-main">
                  <StudioIcon name="layers" size={13} />
                  <span>{zh ? '从模板新建…' : 'New from Template…'}</span>
                </span>
              </button>

              {!editOnlyMode && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="btn-export-bundle"
                  className="dc-menu-item"
                  onClick={() => {
                    setProjectMenuOpen(false)
                    onExportBundle()
                  }}
                >
                  <span className="dc-menu-item-main">
                    <StudioIcon name="package" size={13} />
                    <span>{zh ? '导出便携工程包 (.dstudio.zip)' : 'Export Portable Bundle'}</span>
                  </span>
                </button>
              )}

              {recentFiles.length > 0 && (
                <>
                  <div className="dc-menu-divider" />
                  <div className="dc-menu-section-label">
                    {zh ? '最近工程' : 'Recent Projects'}
                  </div>
                  {recentFiles.slice(0, 5).map((fp) => {
                    const name = fp.split(/[\\/]/).pop() || fp
                    return (
                      <button
                        key={fp}
                        type="button"
                        role="menuitem"
                        className="dc-menu-item"
                        title={fp}
                        onClick={() => {
                          setProjectMenuOpen(false)
                          onOpenRecentFile(fp)
                        }}
                      >
                        <span className="dc-menu-item-main dc-ellipsis">
                          <StudioIcon name="clock" size={12} />
                          <span className="dc-ellipsis">{name}</span>
                        </span>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          )}
        </div>

        <div className="dc-tab-strip" role="tablist" aria-label={zh ? '工程页签' : 'Project tabs'}>
          {visibleTabs.map((tab) => {
            const isActive = tab.id === activeTabId
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`dc-tab-pill ${isActive ? 'active' : ''}`}
                onClick={() => onSwitchTab(tab.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setTabCtxMenu({ tabId: tab.id, x: e.clientX, y: e.clientY })
                }}
                title={tab.filePath || `${tab.title} (${ex.toastUnsaved})`}
              >
                <span className="dc-tab-title">{tab.title}</span>
                {tab.dirty && <span className="dc-tab-dirty-dot" title={ex.toastUnsaved} />}
                <button
                  type="button"
                  className="dc-tab-close"
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(tab.id)
                  }}
                  title={tr.close}
                  aria-label={`${tr.close} ${tab.title}`}
                >
                  ×
                </button>
              </div>
            )
          })}

          {hiddenTabs.length > 0 && (
            <div ref={overflowRef} className="dc-tab-overflow-wrap">
              <button
                type="button"
                className={`dc-tab-overflow-btn mono ${overflowOpen ? 'active' : ''}`}
                onClick={() => setOverflowOpen((v) => !v)}
              >
                +{hiddenTabs.length}
              </button>
              {overflowOpen && (
                <div className="dc-popover dc-tab-overflow-menu">
                  {hiddenTabs.map((tab) => (
                    <div
                      key={tab.id}
                      className="dc-menu-item"
                      onClick={() => {
                        onSwitchTab(tab.id)
                        setOverflowOpen(false)
                      }}
                    >
                      <span className="dc-ellipsis">{tab.title}</span>
                      {tab.dirty && <span className="dc-tab-dirty-dot" />}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="dc-tab-add-btn"
            onClick={onCreateNewTab}
            title={`${ex.scNewTab} (${kbd('Ctrl+N')})`}
            aria-label={ex.scNewTab}
          >
            +
          </button>
        </div>
      </div>

      {/* Center: Stage Breadcrumb + Sub-view Tabs.
          子标签可见时面包屑只保留阶段名（当前子视图由子标签选中态表达，不重复）；
          单子视图阶段（如制片）保留「阶段 › 子视图」。 */}
      <div className="dc-titlebar-center">
        <div className={`dc-breadcrumb ${!showSubTabs ? 'dc-breadcrumb-solo' : ''}`} title={`${stageLabel} › ${subLabel}`}>
          <span className="dc-breadcrumb-stage">{stageLabel}</span>
          {!showSubTabs && (
            <>
              <span className="dc-breadcrumb-sep" aria-hidden="true">›</span>
              <span className="dc-breadcrumb-sub">{subLabel}</span>
            </>
          )}
        </div>

        {showSubTabs && (
          <div
            className="dc-stage-subtabs"
            data-testid="stage-subtabs"
            role="tablist"
            aria-label={stageLabel}
          >
            {visibleSubModes.map((sub) => {
              const active = sub.id === activeSubMode
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={sub.id}
                  className={`dc-subtab-btn ${active ? 'active' : ''}`}
                  onClick={() => onSelectSubMode(sub.id)}
                  title={getSubModeTitle(sub, language)}
                >
                  <StudioIcon name={sub.icon} size={12} />
                  <span>{getSubModeLabel(sub, language)}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Right: Unified Ctrl+K / Magic AI + Single Stage Primary Action */}
      <div className="dc-titlebar-right">
        {isMagicWorking ? (
          <button
            type="button"
            data-testid="btn-command-palette"
            className="dc-cmdk-trigger is-working"
            style={{ '--magic-accent': magicColor } as React.CSSProperties}
            onClick={onAbortMagic}
            title={zh ? `点击停止 ${magicWorker}` : `Stop ${magicWorker}`}
          >
            <span className="dc-mini-spinner" />
            <span className="dc-cmdk-text">{magicWorker}</span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="btn-command-palette"
            className="dc-cmdk-trigger"
            onClick={() => onOpenCommandPalette(false)}
            title={zh ? `统一命令面板与 > Magic AI (${kbd('Ctrl+K')})` : `Command Palette & > Magic AI (${kbd('Ctrl+K')})`}
          >
            <StudioIcon name="spark" size={12} />
            <span className="dc-cmdk-text">{zh ? '命令 / AI' : 'Cmd / AI'}</span>
            <kbd className="mono">{kbd('Ctrl+K')}</kbd>
          </button>
        )}

        <button
          type="button"
          data-testid="btn-stage-primary-action"
          className="dc-primary-action-btn"
          disabled={busy}
          onClick={() => onStagePrimaryAction(activeStage)}
          title={primaryLabel}
        >
          <StudioIcon name={stageDef.primaryActionIcon} size={13} />
          <span>{primaryLabel}</span>
        </button>
      </div>

      {/* Right-click tab context menu (Project operations + Tab close) */}
      {tabCtxMenu && (
        <div
          ref={tabCtxRef}
          className="dc-popover dc-tab-ctx-menu"
          style={{ left: tabCtxMenu.x, top: tabCtxMenu.y }}
          role="menu"
        >
          <button
            type="button"
            className="dc-menu-item"
            onClick={() => {
              setTabCtxMenu(null)
              onSaveProject(false)
            }}
          >
            <span>{tr.save}</span>
            <kbd className="mono">{kbd('Ctrl+S')}</kbd>
          </button>
          <button
            type="button"
            className="dc-menu-item"
            onClick={() => {
              setTabCtxMenu(null)
              onSaveProject(true)
            }}
          >
            <span>{zh ? '另存为…' : 'Save As…'}</span>
          </button>
          {!editOnlyMode && (
            <button
              type="button"
              className="dc-menu-item"
              onClick={() => {
                setTabCtxMenu(null)
                onExportBundle()
              }}
            >
              <span>{zh ? '导出便携包' : 'Export Bundle'}</span>
            </button>
          )}
          <div className="dc-menu-divider" />
          <button
            type="button"
            className="dc-menu-item"
            onClick={() => {
              const id = tabCtxMenu.tabId
              setTabCtxMenu(null)
              onCloseTab(id)
            }}
          >
            <span>{wb.tabCloseOne}</span>
          </button>
          <button
            type="button"
            className="dc-menu-item"
            disabled={tabs.length <= 1}
            onClick={() => {
              const id = tabCtxMenu.tabId
              setTabCtxMenu(null)
              onCloseOtherTabs(id)
            }}
          >
            <span>{wb.tabCloseOthers}</span>
          </button>
        </div>
      )}
    </header>
  )
})

TitleBar.displayName = 'TitleBar'
