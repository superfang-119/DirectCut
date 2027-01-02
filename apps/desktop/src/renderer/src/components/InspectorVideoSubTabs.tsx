// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import type { AppLanguage } from '../i18n'

export type VideoSubTabId = 'all' | 'basic' | 'cutout' | 'mask'

interface InspectorVideoSubTabsProps {
  language: AppLanguage
  active: VideoSubTabId
  onChange: (next: VideoSubTabId) => void
}

/**
 * 剪映风格「画面」一级标签下的二级分段栏：全部 / 基础 / 抠像 / 蒙版。
 * 默认停留在「全部」以确保既有测试与滚动查看兼容，点选子分段即时聚焦对应功能区。
 */
export const InspectorVideoSubTabs: React.FC<InspectorVideoSubTabsProps> = ({
  language,
  active,
  onChange
}) => {
  const zh = language === 'zh-CN'
  const items: ReadonlyArray<{ id: VideoSubTabId; label: string }> = [
    { id: 'all', label: zh ? '全部' : 'All' },
    { id: 'basic', label: zh ? '基础' : 'Basic' },
    { id: 'cutout', label: zh ? '抠像' : 'Cutout' },
    { id: 'mask', label: zh ? '蒙版' : 'Mask' }
  ]
  return (
    <div className="dc-insp-subtabs" role="tablist" data-testid="inspector-video-subtabs">
      {items.map((it) => {
        const isOn = active === it.id
        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={isOn}
            data-testid={`inspector-video-subtab-${it.id}`}
            className={`dc-insp-subtab-btn${isOn ? ' active' : ''}`}
            onClick={() => onChange(it.id)}
          >
            {it.label}
          </button>
        )
      })}
    </div>
  )
}
