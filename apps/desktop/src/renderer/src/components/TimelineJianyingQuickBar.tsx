// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React from 'react'
import type { AppLanguage } from '../i18n'

const svgProps = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.45,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
}

const TrimHeadIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M8 2.2V13.8" />
    <path d="M2.2 5.4L5.2 8L2.2 10.6" />
    <rect x="9.6" y="4.8" width="4.4" height="6.4" rx="1" />
  </svg>
)

const TrimTailIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M8 2.2V13.8" />
    <path d="M13.8 5.4L10.8 8L13.8 10.6" />
    <rect x="2" y="4.8" width="4.4" height="6.4" rx="1" />
  </svg>
)

const FreezeIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M8 2V14M2.8 5L13.2 11M13.2 5L2.8 11" />
    <circle cx="8" cy="8" r="1.5" />
  </svg>
)

const ReverseIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M9.5 4.2L5 8L9.5 11.8V4.2Z" />
    <path d="M3.2 4.2V11.8" />
  </svg>
)

const MirrorIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M8 2.2V13.8" strokeDasharray="2 2" />
    <path d="M2.2 11.6L6 8L2.2 4.4V11.6Z" />
    <path d="M13.8 11.6L10 8L13.8 4.4V11.6Z" />
  </svg>
)

const RotateIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M12.6 8A4.6 4.6 0 1 1 10.4 4.1" />
    <path d="M10.4 2.2V4.8H7.8" />
  </svg>
)

const MagnetIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M4.2 3.2V8.2A3.8 3.8 0 0 0 11.8 8.2V3.2" />
    <path d="M4.2 5.4H6.4M9.6 5.4H11.8" />
  </svg>
)

const SnapLineIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M8 2V14" />
    <path d="M3 5.5L5.8 8L3 10.5M13 5.5L10.2 8L13 10.5" />
  </svg>
)

const LinkChainIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M6.4 9.6L9.6 6.4" />
    <path d="M8.4 4.6L9.8 3.2A2.4 2.4 0 0 1 13.2 6.6L11.8 8" />
    <path d="M7.6 11.4L6.2 12.8A2.4 2.4 0 0 1 2.8 9.4L4.2 8" />
  </svg>
)

const SkimIcon: React.FC = () => (
  <svg width={14} height={14} {...svgProps}>
    <path d="M2 8C3.6 5.2 5.6 4 8 4C10.4 4 12.4 5.2 14 8C12.4 10.8 10.4 12 8 12C5.6 12 3.6 10.8 2 8Z" />
    <circle cx="8" cy="8" r="1.7" />
  </svg>
)

export interface TimelineJianyingLeftActionsProps {
  language: AppLanguage
  hasSelection: boolean
  onRippleTrimHead?: () => void
  onRippleTrimTail?: () => void
  onFreezeFrame?: () => void
  onReverseClip?: () => void
  onMirrorClip?: () => void
  onRotateClip90?: () => void
}

/** 剪映式时间线左侧直达编辑图标组：向左裁(Q) / 向右裁(W) / 定格 / 倒放 / 镜像 / 旋转 90° */
export const TimelineJianyingLeftActions: React.FC<TimelineJianyingLeftActionsProps> = ({
  language,
  hasSelection,
  onRippleTrimHead,
  onRippleTrimTail,
  onFreezeFrame,
  onReverseClip,
  onMirrorClip,
  onRotateClip90
}) => {
  const zh = language === 'zh-CN'
  if (!onRippleTrimHead && !onRippleTrimTail && !onFreezeFrame && !onReverseClip && !onMirrorClip && !onRotateClip90) {
    return null
  }
  return (
    <div className="dc-jy-quick-group" data-testid="tl-jy-left-quick-actions" role="group" aria-label={zh ? '剪映高频编辑' : 'Quick Clip Actions'}>
      {onRippleTrimHead && (
        <button
          type="button"
          data-testid="tl-jy-trim-head"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onRippleTrimHead}
          title={zh ? '向左删除 / 裁剪片段开头 (Q)' : 'Trim Head to Playhead (Q)'}
          aria-label={zh ? '向左裁剪' : 'Trim Head'}
        >
          <TrimHeadIcon />
        </button>
      )}
      {onRippleTrimTail && (
        <button
          type="button"
          data-testid="tl-jy-trim-tail"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onRippleTrimTail}
          title={zh ? '向右删除 / 裁剪片段结尾 (W)' : 'Trim Tail to Playhead (W)'}
          aria-label={zh ? '向右裁剪' : 'Trim Tail'}
        >
          <TrimTailIcon />
        </button>
      )}
      {onFreezeFrame && (
        <button
          type="button"
          data-testid="tl-jy-freeze"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onFreezeFrame}
          title={zh ? '定格当前画面 (Shift+H)' : 'Freeze Frame (Shift+H)'}
          aria-label={zh ? '定格' : 'Freeze Frame'}
        >
          <FreezeIcon />
        </button>
      )}
      {onReverseClip && (
        <button
          type="button"
          data-testid="tl-jy-reverse"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onReverseClip}
          title={zh ? '片段倒放 (Shift+R)' : 'Reverse Clip (Shift+R)'}
          aria-label={zh ? '倒放' : 'Reverse'}
        >
          <ReverseIcon />
        </button>
      )}
      {onMirrorClip && (
        <button
          type="button"
          data-testid="tl-jy-mirror"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onMirrorClip}
          title={zh ? '水平镜像翻转' : 'Mirror Horizontal'}
          aria-label={zh ? '镜像' : 'Mirror'}
        >
          <MirrorIcon />
        </button>
      )}
      {onRotateClip90 && (
        <button
          type="button"
          data-testid="tl-jy-rotate"
          className="dc-jy-toggle-btn"
          disabled={!hasSelection}
          onClick={onRotateClip90}
          title={zh ? '顺时针旋转 90°' : 'Rotate 90° CW'}
          aria-label={zh ? '旋转 90°' : 'Rotate 90°'}
        >
          <RotateIcon />
        </button>
      )}
    </div>
  )
}

export interface TimelineJianyingRightTogglesProps {
  language: AppLanguage
  magneticTimelineOn: boolean
  snapOn: boolean
  linkageOn: boolean
  skimOn: boolean
  onToggleMagneticTimeline?: () => void
  onToggleSnap: () => void
  onToggleLinkage?: () => void
  onToggleSkim: () => void
}

/** 剪映式时间线右侧 4 大核心开关外露：主轨磁吸(P) / 自动吸附(N) / 音画联动 / 预览轴 */
export const TimelineJianyingRightToggles: React.FC<TimelineJianyingRightTogglesProps> = ({
  language,
  magneticTimelineOn,
  snapOn,
  linkageOn,
  skimOn,
  onToggleMagneticTimeline,
  onToggleSnap,
  onToggleLinkage,
  onToggleSkim
}) => {
  const zh = language === 'zh-CN'
  return (
    <div className="dc-jy-quick-group" data-testid="tl-jy-right-toggles" role="group" aria-label={zh ? '磁吸与吸附快捷开关' : 'Timeline Behavior Toggles'}>
      {onToggleMagneticTimeline && (
        <button
          type="button"
          data-testid="tl-jy-magnetic"
          aria-pressed={magneticTimelineOn}
          className={`dc-jy-toggle-btn${magneticTimelineOn ? ' active' : ''}`}
          onClick={onToggleMagneticTimeline}
          title={zh ? '打开/关闭主轨磁吸 (P)' : 'Toggle Main Track Magnet (P)'}
          aria-label={zh ? '主轨磁吸' : 'Main Track Magnet'}
        >
          <MagnetIcon />
        </button>
      )}
      <button
        type="button"
        data-testid="tl-jy-snap"
        aria-pressed={snapOn}
        className={`dc-jy-toggle-btn${snapOn ? ' active' : ''}`}
        onClick={onToggleSnap}
        title={zh ? '打开/关闭自动吸附 (N)' : 'Toggle Auto Snapping (N)'}
        aria-label={zh ? '自动吸附' : 'Auto Snap'}
      >
        <SnapLineIcon />
      </button>
      {onToggleLinkage && (
        <button
          type="button"
          data-testid="tl-jy-linkage"
          aria-pressed={linkageOn}
          className={`dc-jy-toggle-btn${linkageOn ? ' active' : ''}`}
          onClick={onToggleLinkage}
          title={zh ? '打开/关闭音画联动' : 'Toggle Track Linkage'}
          aria-label={zh ? '联动' : 'Linkage'}
        >
          <LinkChainIcon />
        </button>
      )}
      <button
        type="button"
        data-testid="tl-jy-skim"
        aria-pressed={skimOn}
        className={`dc-jy-toggle-btn${skimOn ? ' active' : ''}`}
        onClick={onToggleSkim}
        title={zh ? '打开/关闭预览轴 (K)' : 'Toggle Preview Axis / Skim (K)'}
        aria-label={zh ? '预览轴' : 'Preview Axis'}
      >
        <SkimIcon />
      </button>
    </div>
  )
}
