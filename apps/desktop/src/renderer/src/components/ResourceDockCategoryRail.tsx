// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'

export interface DockCategoryItem {
  id: string
  label: string
}

interface ResourceDockCategoryRailProps {
  testIdPrefix: string
  categories: ReadonlyArray<DockCategoryItem>
  activeId: string
  onSelect: (id: string) => void
  children: React.ReactNode
}

/**
 * 剪映式左上资源坞双栏容器：左侧纵向二级分类树 + 右侧卡片网格内容区。
 */
export const ResourceDockCategoryRail: React.FC<ResourceDockCategoryRailProps> = ({
  testIdPrefix,
  categories,
  activeId,
  onSelect,
  children
}) => (
  <div className="dc-jy-dock-split" data-testid={`${testIdPrefix}-split`}>
    <nav className="dc-jy-dock-rail" role="tablist" aria-orientation="vertical">
      {categories.map((cat) => {
        const active = cat.id === activeId
        return (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`${testIdPrefix}-cat-${cat.id}`}
            className={`dc-jy-dock-rail-btn${active ? ' active' : ''}`}
            onClick={() => onSelect(cat.id)}
          >
            <span>{cat.label}</span>
          </button>
        )
      })}
    </nav>
    <div className="dc-jy-dock-content">{children}</div>
  </div>
)
