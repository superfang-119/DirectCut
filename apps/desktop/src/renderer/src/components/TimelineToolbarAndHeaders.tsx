// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AudioTrackMeter } from '../../../preload/index.d'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import type { Clip, Project, TimelineSequence, Track } from '../types/project'
import { formatComboDisplay, getResolvedShortcuts, subscribeShortcutChanges } from '../utils/shortcuts'
import { CAPTION_ROW_H } from '../utils/timelineLayout'
import { BladeIcon, SelectIcon, StudioIcon } from './Icons'
import { TimelineJianyingLeftActions, TimelineJianyingRightToggles } from './TimelineJianyingQuickBar'

export { CAPTION_ROW_H }

export interface OrderedTrackLabel {
  track: Track
  label: string
  index: number
}

// Zero-React-re-render per-track LED meter painter (driven directly by App's 60fps audio/scrub poll).
const trackMeterCanvasMap = new Map<string, HTMLCanvasElement>()

export function paintPerTrackLedMeters(tracks?: Record<string, AudioTrackMeter> | null): void {
  for (const [trackId, canvas] of trackMeterCanvasMap.entries()) {
    const ctx = canvas.getContext('2d')
    if (!ctx) continue
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fillRect(0, 0, w, h)

    const m = tracks?.[trackId]
    const drawBar = (peak: number, x: number, bw: number, clipped: boolean): void => {
      const db = peak > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(peak))) : -60
      const norm = Math.max(0, Math.min(1, (db + 60) / 60))
      const segs = 9
      const activeSegs = norm > 0.01 ? Math.max(1, Math.round(norm * segs)) : 0
      const segH = (h - 2) / segs
      for (let i = 0; i < segs; i++) {
        const sy = h - 1 - (i + 1) * segH
        const lit = i < activeSegs
        if (!lit) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)'
        } else if (i >= segs - 1 || (clipped && i >= segs - 2)) {
          ctx.fillStyle = '#ff3b30'
        } else if (i >= segs - 3) {
          ctx.fillStyle = '#f5c542'
        } else {
          ctx.fillStyle = '#38d37b'
        }
        ctx.fillRect(x, Math.round(sy) + 0.5, bw, Math.max(1.5, segH - 1.2))
      }
    }

    const halfW = Math.max(2, Math.floor((w - 1) / 2))
    drawBar(m?.peakL ?? 0, 0, halfW, Boolean(m?.clipped))
    drawBar(m?.peakR ?? m?.peakL ?? 0, halfW + 1, w - halfW - 1, Boolean(m?.clipped))
  }
}

function fmtShortSec(sec: number): string {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${r.toFixed(1)}s`
}

interface TimelineTabsBarProps {
  language: AppLanguage
  timelines: TimelineSequence[]
  activeTimelineId: string
  onSwitchTimeline: (id: string) => void
  onCreateTimeline: () => void
  onDuplicateTimeline: (vertical?: boolean) => void
  onRenameTimeline: (id: string, name: string) => void
  onDeleteTimeline: (id: string) => void
}

export const TimelineTabsBar: React.FC<TimelineTabsBarProps> = React.memo(({
  language,
  timelines,
  activeTimelineId,
  onSwitchTimeline,
  onCreateTimeline,
  onDuplicateTimeline,
  onRenameTimeline,
  onDeleteTimeline
}) => {
  const wb = getWaveBTranslations(language)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')

  const commitRename = (): void => {
    if (!editingId) return
    const trimmed = draftName.trim()
    if (trimmed) onRenameTimeline(editingId, trimmed)
    setEditingId(null)
    setDraftName('')
  }

  return (
    <div className="timeline-tabs-bar" data-testid="timeline-tabs-bar" role="tablist">
      <div className="timeline-tabs-list">
        {timelines.map((seq) => {
          const isActive = seq.id === activeTimelineId
          const resBadge =
            seq.width === 1080 && seq.height === 1920
              ? '9:16'
              : seq.width === 1920 && seq.height === 1080
                ? '1080p'
                : seq.width === 3840 && seq.height === 2160
                  ? '4K'
                  : `${seq.width}×${seq.height}`
          const isEditing = editingId === seq.id
          return (
            <div
              key={seq.id}
              role="tab"
              aria-selected={isActive}
              data-testid={`timeline-tab-${seq.id}`}
              data-active={isActive ? 'true' : 'false'}
              className={`timeline-tab-pill${isActive ? ' active' : ''}`}
              onClick={() => {
                if (!isEditing && !isActive) onSwitchTimeline(seq.id)
              }}
              onDoubleClick={() => {
                setEditingId(seq.id)
                setDraftName(seq.name)
              }}
              title={`${seq.name} · ${seq.width}×${seq.height} @ ${seq.fps}fps (${wb.timelineRenameHint})`}
            >
              {isEditing ? (
                <input
                  type="text"
                  autoFocus
                  className="timeline-tab-rename-input"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename()
                    else if (e.key === 'Escape') {
                      setEditingId(null)
                      setDraftName('')
                    }
                  }}
                />
              ) : (
                <span className="timeline-tab-name">{seq.name}</span>
              )}
              <span className="timeline-tab-res mono">{resBadge}</span>
              {timelines.length >= 2 && !isEditing && (
                <button
                  type="button"
                  className="timeline-tab-close"
                  data-testid={`btn-delete-timeline-${seq.id}`}
                  title={wb.timelineDeleteTitle}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDeleteTimeline(seq.id)
                  }}
                >
                  ×
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="timeline-tabs-actions">
        <button
          type="button"
          className="tool-btn timeline-tabs-action-btn"
          data-testid="btn-add-timeline"
          onClick={onCreateTimeline}
          title={wb.timelineNewBtn}
        >
          {wb.timelineNewBtn}
        </button>
        <button
          type="button"
          className="tool-btn timeline-tabs-action-btn"
          data-testid="btn-duplicate-timeline"
          onClick={() => onDuplicateTimeline(false)}
          title={wb.timelineDupBtn}
        >
          {wb.timelineDupBtn}
        </button>
        <button
          type="button"
          className="tool-btn timeline-tabs-action-btn mono"
          data-testid="btn-duplicate-vertical-timeline"
          onClick={() => onDuplicateTimeline(true)}
          title={`${wb.timelineDupVerticalBtn} (1080×1920)`}
        >
          {wb.timelineDupVerticalBtn}
        </button>
      </div>
    </div>
  )
})

TimelineTabsBar.displayName = 'TimelineTabsBar'

// ---------------------------------------------------------------------------
// 时间线工具条：本地线性图标（与 Icons.tsx 同一 16×16 / 1.3 描边规范）
// ---------------------------------------------------------------------------
const tlIconSvgProps = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  style: { display: 'inline-block', verticalAlign: '-0.125em', flexShrink: 0 } as React.CSSProperties
}

const TlSplitIcon: React.FC = () => (
  <svg width={15} height={15} {...tlIconSvgProps}>
    <path d="M8 1.8V14.2" />
    <rect x="1.8" y="5" width="4.4" height="6" rx="1" />
    <rect x="9.8" y="5" width="4.4" height="6" rx="1" />
  </svg>
)

const TlMergeIcon: React.FC = () => (
  <svg width={15} height={15} {...tlIconSvgProps}>
    <rect x="1.8" y="5" width="12.4" height="6" rx="1" />
    <path d="M5.6 8H10.4M8.6 6.4L10.4 8L8.6 9.6" />
  </svg>
)

const TlSlipIcon: React.FC = () => (
  <svg width={15} height={15} {...tlIconSvgProps}>
    <path d="M3.6 3V13M12.4 3V13" />
    <path d="M5.6 8H10.4M7 6.4L5.4 8L7 9.6M9 6.4L10.6 8L9 9.6" />
  </svg>
)

const TlUndoIcon: React.FC<{ redo?: boolean }> = ({ redo = false }) => (
  <svg
    width={15}
    height={15}
    {...tlIconSvgProps}
    style={{ ...tlIconSvgProps.style, transform: redo ? 'scaleX(-1)' : undefined }}
  >
    <path d="M5.4 4.2L2.8 6.8L5.4 9.4" />
    <path d="M2.8 6.8H9.6C11.6 6.8 13.2 8.4 13.2 10.4C13.2 12.4 11.6 13.6 9.6 13.6H7" />
  </svg>
)

const TlCheckIcon: React.FC = () => (
  <svg width={12} height={12} {...tlIconSvgProps} strokeWidth={1.8}>
    <path d="M3.2 8.4L6.6 11.6L12.8 4.6" />
  </svg>
)

interface AnchoredMenuPos {
  top: number
  left: number
  openUp: boolean
  maxH: number
}

interface AnchoredMenu {
  open: boolean
  pos: AnchoredMenuPos | null
  btnRef: React.RefObject<HTMLButtonElement | null>
  menuRef: React.RefObject<HTMLDivElement | null>
  toggle: () => void
  close: () => void
}

/** 锚定在工具条按钮上的 portal 下拉菜单：空间不足时向上弹出，点击外部 / Esc / 窗口缩放关闭。 */
function useAnchoredMenu(menuW: number, estMenuH: number, align: 'left' | 'right'): AnchoredMenu {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<AnchoredMenuPos | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const btn = btnRef.current
    if (btn) {
      const rect = btn.getBoundingClientRect()
      const vh = window.innerHeight
      const openUp = vh - rect.bottom < estMenuH && rect.top > vh - rect.bottom
      const rawLeft = align === 'right' ? rect.right - menuW : rect.left
      const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rawLeft))
      const top = openUp ? Math.max(8, rect.top - 6) : Math.min(vh - 16, rect.bottom + 6)
      const maxH = Math.max(120, openUp ? top - 8 : vh - top - 8)
      setPos({ top, left, openUp, maxH })
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (menuRef.current?.contains(target) || btnRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onResize = (): void => setOpen(false)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  return { open, pos, btnRef, menuRef, toggle, close: () => setOpen(false) }
}

interface TimelineToolbarProps {
  language: AppLanguage
  tool: 'select' | 'blade' | 'slip'
  hasSelection: boolean
  canMergeClips?: boolean
  silenceCutBusy: boolean
  timelinePps: number
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  carryOverlays?: boolean
  frameQuantizeOn?: boolean
  magneticTimelineOn?: boolean
  linkageOn?: boolean
  skimOn: boolean
  audioScrubOn?: boolean
  showSafeZones?: boolean
  inPoint?: number
  outPoint?: number
  totalDuration: number
  onSelectTool: (t: 'select' | 'blade' | 'slip') => void
  onSplit: () => void
  onRippleTrimHead?: () => void
  onRippleTrimTail?: () => void
  onFreezeFrame?: () => void
  onReverseClip?: () => void
  onMirrorClip?: () => void
  onRotateClip90?: () => void
  onMergeClips?: () => void
  onDelete: () => void
  onUndo: () => void
  onRedo: () => void
  onAddTitle: () => void
  onAddSolid: () => void
  onAddTrack: (kind: 'video' | 'audio') => void
  onCloseGaps: () => void
  onCutSilences: () => void
  onPpsChange: (nextPps: number) => void
  onZoomFit: () => void
  onToggleStrip: () => void
  onToggleSnap: () => void
  onToggleSticky: () => void
  onToggleCarryOverlays?: () => void
  onToggleFrameQuantize?: () => void
  onToggleMagneticTimeline?: () => void
  onToggleLinkage?: () => void
  onToggleSkim: () => void
  onToggleAudioScrub?: () => void
  onToggleSafeZones?: () => void
  onSeekTo?: (sec: number) => void
  onClearInOut?: () => void
  voiceoverOpen?: boolean
  onToggleVoiceover?: () => void
  onOpenMagicAi?: () => void
  onAutoEdit?: () => void
  onAutoCaptions?: () => void
  onToggleProxy?: () => void
  proxyEnabled?: boolean
  onOpenHealthCheck?: () => void
}

export const TimelineToolbar: React.FC<TimelineToolbarProps> = React.memo(({
  language,
  tool,
  hasSelection,
  canMergeClips = false,
  silenceCutBusy,
  timelinePps,
  stripMode,
  snapOn,
  stickyOn,
  carryOverlays = false,
  frameQuantizeOn = true,
  magneticTimelineOn = false,
  linkageOn = true,
  skimOn,
  audioScrubOn = true,
  showSafeZones = false,
  inPoint,
  outPoint,
  totalDuration,
  onSelectTool,
  onSplit,
  onRippleTrimHead,
  onRippleTrimTail,
  onFreezeFrame,
  onReverseClip,
  onMirrorClip,
  onRotateClip90,
  onMergeClips,
  onDelete,
  onUndo,
  onRedo,
  onAddTitle,
  onAddSolid,
  onAddTrack,
  onCloseGaps,
  onCutSilences,
  onPpsChange,
  onZoomFit,
  onToggleStrip,
  onToggleSnap,
  onToggleSticky,
  onToggleCarryOverlays,
  onToggleFrameQuantize,
  onToggleMagneticTimeline,
  onToggleLinkage,
  onToggleSkim,
  onToggleAudioScrub,
  onToggleSafeZones,
  onSeekTo,
  onClearInOut,
  voiceoverOpen = false,
  onToggleVoiceover,
  onOpenMagicAi,
  onAutoEdit,
  onAutoCaptions,
  onToggleProxy,
  proxyEnabled = false,
  onOpenHealthCheck
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'

  // ---------------------------------------------------------------------------
  // 分组下拉菜单：插入 ▾ / 吸附与联动 ▾ / AI 工具 ▾（portal 弹出，避免被时间线面板裁剪）
  // ---------------------------------------------------------------------------
  const insertMenu = useAnchoredMenu(216, 236, 'left')
  const snapMenu = useAnchoredMenu(236, 420, 'right')
  const aiMenu = useAnchoredMenu(222, 330, 'right')

  const runMenuAction = (close: () => void, fn?: () => void): void => {
    close()
    fn?.()
  }

  const hasRange = inPoint !== undefined || outPoint !== undefined
  const rangeIn = inPoint ?? 0
  const rangeOut = outPoint ?? totalDuration
  const rangeDur = Math.max(0, rangeOut - rangeIn)

  const stripPlus = (s: string): string => s.replace(/^\+\s*/, '')
  const [scMap, setScMap] = useState(() => getResolvedShortcuts())
  useEffect(() => subscribeShortcutChanges(() => setScMap(getResolvedShortcuts())), [])
  const toolSelectLabel = zh ? '选择工具' : 'Select Tool'
  const toolBladeLabel = zh ? '刀片工具' : 'Blade Tool'
  const toolSlipLabel = zh ? '滑移编辑工具 (Y) — 固定入出位置滑动源素材区间' : 'Slip Tool (Y) — Slide source window keeping timeline bounds fixed'

  const renderMenu = (
    menu: AnchoredMenu,
    testId: string,
    width: number,
    head: React.ReactNode,
    body: React.ReactNode
  ): React.ReactNode =>
    menu.open && menu.pos
      ? createPortal(
          <div
            ref={menu.menuRef}
            role="menu"
            data-testid={testId}
            className={`timeline-ai-popover dc-tl-menu${menu.pos.openUp ? ' is-up' : ''}`}
            style={{
              top: menu.pos.top,
              left: menu.pos.left,
              width,
              maxHeight: menu.pos.maxH
            }}
          >
            <div className="timeline-ai-popover-head">{head}</div>
            {body}
          </div>,
          document.body
        )
      : null

  const renderCheckItem = (opts: {
    testId: string
    on: boolean
    label: string
    title?: string
    kbd?: string
    onToggle?: () => void
  }): React.ReactNode =>
    opts.onToggle ? (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={opts.on}
        data-testid={opts.testId}
        className={`timeline-ai-menu-item dc-tl-menu-item dc-tl-menu-check${opts.on ? ' active' : ''}`}
        onClick={opts.onToggle}
        title={opts.title || opts.label}
      >
        <span className="dc-tl-check" aria-hidden="true">
          {opts.on && <TlCheckIcon />}
        </span>
        <span className="timeline-ai-menu-label">{opts.label}</span>
        {opts.kbd && <span className="timeline-ai-menu-kbd mono">{opts.kbd}</span>}
      </button>
    ) : null

  return (
    <div className="timeline-toolbar dc-tl-toolbar" data-testid="timeline-toolbar">
      <div className="tool-group dc-tl-group">
        <div className="dc-tl-seg" role="group" aria-label={zh ? '编辑工具' : 'Edit Tools'}>
          <button
            type="button"
            data-testid="tl-tool-select"
            aria-pressed={tool === 'select'}
            aria-label={toolSelectLabel}
            className={`tool-btn dc-tl-icon-btn ${tool === 'select' ? 'active' : ''}`}
            onClick={() => onSelectTool('select')}
            title={`${toolSelectLabel} (${formatComboDisplay(scMap.toolSelect)})`}
          >
            <SelectIcon size={15} />
          </button>
          <button
            type="button"
            data-testid="tl-tool-blade"
            aria-pressed={tool === 'blade'}
            aria-label={toolBladeLabel}
            className={`tool-btn dc-tl-icon-btn ${tool === 'blade' ? 'active' : ''}`}
            onClick={() => onSelectTool('blade')}
            title={`${toolBladeLabel} (${formatComboDisplay(scMap.toolBlade)})`}
          >
            <BladeIcon size={15} />
          </button>
          <button
            type="button"
            data-testid="tool-slip"
            aria-pressed={tool === 'slip'}
            aria-label="Slip"
            className={`tool-btn dc-tl-icon-btn ${tool === 'slip' ? 'active' : ''}`}
            onClick={() => onSelectTool('slip')}
            title={toolSlipLabel}
          >
            <TlSlipIcon />
          </button>
        </div>

        <span className="tool-sep" />

        <button type="button" data-testid="tl-btn-split" aria-label={tr.split} className="tool-btn dc-tl-icon-btn" onClick={onSplit} title={`${ex.scSplit} (${formatComboDisplay(scMap.split)})`}>
          <TlSplitIcon />
        </button>
        {onMergeClips && (
          <button type="button" className="tool-btn dc-tl-icon-btn" data-testid="btn-merge-clips" aria-label={wb.mergeClipsBtn} disabled={!canMergeClips} onClick={onMergeClips} title={wb.mergeClipsTitle}>
            <TlMergeIcon />
          </button>
        )}
        <button type="button" data-testid="tl-btn-delete" aria-label={tr.deleteBtn} className="tool-btn dc-tl-icon-btn" disabled={!hasSelection} onClick={onDelete} title={`${ex.scDeleteRipple} (Del / Backspace)`}>
          <StudioIcon name="trash" size={14} />
        </button>
        <button type="button" data-testid="tl-btn-undo" aria-label={tr.undo} className="tool-btn dc-tl-icon-btn" onClick={onUndo} title={`${tr.undo} (${formatComboDisplay('Mod+Z')})`}>
          <TlUndoIcon />
        </button>
        <button type="button" data-testid="tl-btn-redo" aria-label={tr.redo} className="tool-btn dc-tl-icon-btn" onClick={onRedo} title={`${tr.redo} (${formatComboDisplay('Mod+Shift+Z')})`}>
          <TlUndoIcon redo />
        </button>
        <span className="tool-sep" />
        <TimelineJianyingLeftActions language={language} hasSelection={hasSelection} onRippleTrimHead={onRippleTrimHead} onRippleTrimTail={onRippleTrimTail} onFreezeFrame={onFreezeFrame} onReverseClip={onReverseClip} onMirrorClip={onMirrorClip} onRotateClip90={onRotateClip90} />

        <span className="tool-sep" />

        <button
          ref={insertMenu.btnRef}
          type="button"
          data-testid="tl-btn-insert"
          data-magic-anchor="add-title"
          aria-haspopup="menu"
          aria-expanded={insertMenu.open}
          className={`tool-btn dc-tl-menu-btn${insertMenu.open ? ' is-open' : ''}`}
          onClick={insertMenu.toggle}
          title={zh ? '插入：标题 / 色块 / 视频轨 / 音频轨 / 旁白录音' : 'Insert: Title / Solid / Video Track / Audio Track / Voiceover'}
        >
          <StudioIcon name="plus" size={13} />
          <span>{zh ? '插入' : 'Insert'}</span>
          <span className="timeline-ai-caret" aria-hidden="true">▾</span>
        </button>

        {hasRange && (
          <div className="range-readout mono" title="In / Out Range">
            <button
              type="button"
              className="range-readout-btn"
              onClick={() => onSeekTo?.(rangeIn)}
            >
              I {fmtShortSec(rangeIn)}
            </button>
            <span style={{ opacity: 0.45 }}>–</span>
            <button
              type="button"
              className="range-readout-btn"
              onClick={() => onSeekTo?.(rangeOut)}
            >
              O {fmtShortSec(rangeOut)}
            </button>
            <span className="range-readout-dur">({fmtShortSec(rangeDur)})</span>
            <button
              type="button"
              className="range-readout-clear"
              onClick={() => onClearInOut?.()}
              title="Clear In / Out (X)"
            >
              ×
            </button>
          </div>
        )}
      </div>

      <div className="tool-group dc-tl-group">
        <div className="timeline-zoom-group" title={`${ex.scZoomFit} (Ctrl+Wheel / Z)`}>
          <button
            type="button"
            className="tool-btn mono dc-tl-icon-btn"
            onClick={() => onPpsChange(Math.max(12, Math.round(timelinePps / 1.35)))}
            title="Zoom Out"
          >
            −
          </button>
          <input
            type="range"
            className="timeline-zoom-slider"
            min={12}
            max={360}
            step={2}
            value={Math.min(360, Math.round(timelinePps))}
            onChange={(e) => onPpsChange(Number(e.target.value))}
          />
          <button
            type="button"
            className="tool-btn mono dc-tl-icon-btn"
            onClick={() => onPpsChange(Math.min(600, Math.round(timelinePps * 1.35)))}
            title="Zoom In"
          >
            +
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={onZoomFit}
            title={`${tr.fit} (Z)`}
          >
            {tr.fit}
          </button>
        </div>

        <TimelineJianyingRightToggles language={language} magneticTimelineOn={magneticTimelineOn} snapOn={snapOn} linkageOn={linkageOn} skimOn={skimOn} onToggleMagneticTimeline={onToggleMagneticTimeline} onToggleSnap={onToggleSnap} onToggleLinkage={onToggleLinkage} onToggleSkim={onToggleSkim} />
        <span className="tool-sep" />
        <button ref={snapMenu.btnRef} type="button" data-testid="tl-btn-snap-menu" aria-haspopup="menu" aria-expanded={snapMenu.open} className={`tool-btn dc-tl-menu-btn${snapMenu.open ? ' is-open' : ''}`} onClick={snapMenu.toggle} title={zh ? '更多吸附与联动设置' : 'More Snapping & Linking options'}>
          <StudioIcon name="link" size={13} />
          <span>{zh ? '吸附与联动' : 'Snap & Link'}</span>
          <span className="timeline-ai-caret" aria-hidden="true">▾</span>
        </button>

        <span className="tool-sep" />

        <button
          ref={aiMenu.btnRef}
          type="button"
          data-testid="btn-timeline-ai-tools"
          aria-haspopup="menu"
          aria-expanded={aiMenu.open}
          className={`tool-btn timeline-ai-tools-btn${aiMenu.open || proxyEnabled ? ' active' : ''}`}
          onClick={aiMenu.toggle}
          title={zh ? 'AI 工具箱：Magic AI 导演、一键混剪、自动字幕、4K 代理、工程体检与去黑场 / 去静音' : 'AI Tools: Magic AI, Auto Edit, Auto Captions, 4K Proxy, Health Audit & Cleanup'}
        >
          <StudioIcon name="spark" size={12} />
          <span>{zh ? 'AI 工具' : 'AI Tools'}</span>
          <span className="timeline-ai-caret" aria-hidden="true">▾</span>
        </button>
      </div>

      {renderMenu(
        insertMenu,
        'tl-insert-menu',
        216,
        <>
          <StudioIcon name="plus" size={11} />
          <span>{zh ? '插入' : 'Insert'}</span>
        </>,
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="tl-insert-title"
            className="timeline-ai-menu-item dc-tl-menu-item"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('application/x-directcut-generator', 'text')
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onDragEnd={insertMenu.close}
            onClick={() => runMenuAction(insertMenu.close, onAddTitle)}
            title={zh ? `${tr.addTitle}（点击添加或直接拖至时间轴）` : `${tr.addTitle} (Click or drag to timeline)`}
          >
            <StudioIcon name="doc" size={13} />
            <span className="timeline-ai-menu-label">{stripPlus(tr.addTitle)}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="tl-insert-solid"
            data-magic-anchor="add-solid"
            className="timeline-ai-menu-item dc-tl-menu-item"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('application/x-directcut-generator', 'solid')
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onDragEnd={insertMenu.close}
            onClick={() => runMenuAction(insertMenu.close, onAddSolid)}
            title={zh ? `${tr.addSolid}（点击添加或直接拖至时间轴）` : `${tr.addSolid} (Click or drag to timeline)`}
          >
            <StudioIcon name="palette" size={13} />
            <span className="timeline-ai-menu-label">{stripPlus(tr.addSolid)}</span>
          </button>
          <span className="dc-tl-menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            data-testid="tl-insert-video-track"
            className="timeline-ai-menu-item dc-tl-menu-item"
            onClick={() => runMenuAction(insertMenu.close, () => onAddTrack('video'))}
            title="+ V"
          >
            <StudioIcon name="video" size={13} />
            <span className="timeline-ai-menu-label">{zh ? '添加视频轨' : 'Add Video Track'}</span>
            <span className="timeline-ai-menu-kbd mono">+V</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="tl-insert-audio-track"
            className="timeline-ai-menu-item dc-tl-menu-item"
            onClick={() => runMenuAction(insertMenu.close, () => onAddTrack('audio'))}
            title="+ A"
          >
            <StudioIcon name="music" size={13} />
            <span className="timeline-ai-menu-label">{zh ? '添加音频轨' : 'Add Audio Track'}</span>
            <span className="timeline-ai-menu-kbd mono">+A</span>
          </button>
          {onToggleVoiceover && (
            <>
              <span className="dc-tl-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={voiceoverOpen}
                data-testid="btn-toggle-voiceover"
                className={`timeline-ai-menu-item dc-tl-menu-item dc-tl-menu-check${voiceoverOpen ? ' active' : ''}`}
                onClick={() => runMenuAction(insertMenu.close, onToggleVoiceover)}
                title={zh ? '录制麦克风旁白并自动落轨' : 'Record Microphone Voiceover'}
              >
                <StudioIcon name="mic" size={13} />
                <span className="timeline-ai-menu-label">{zh ? '旁白录音' : 'Voiceover'}</span>
                <span className="dc-tl-check" aria-hidden="true">
                  {voiceoverOpen && <TlCheckIcon />}
                </span>
              </button>
            </>
          )}
        </>
      )}

      {renderMenu(
        snapMenu,
        'tl-snap-menu',
        236,
        <>
          <StudioIcon name="link" size={11} />
          <span>{zh ? '吸附与联动' : 'Snap & Link'}</span>
        </>,
        <>
          {renderCheckItem({
            testId: 'tl-toggle-audio-scrub',
            on: audioScrubOn,
            label: zh ? '擦洗音' : 'Audio Scrub',
            title: zh ? '音频擦洗发声 (Shift+S)' : 'Audio Scrubbing (Shift+S)',
            kbd: 'Shift+S',
            onToggle: onToggleAudioScrub
          })}
          {renderCheckItem({
            testId: 'tl-toggle-strip',
            on: stripMode,
            label: tr.strip,
            onToggle: onToggleStrip
          })}
          {renderCheckItem({
            testId: 'tl-toggle-snap',
            on: snapOn,
            label: tr.snap,
            title: `${tr.snap} (S)`,
            kbd: 'S',
            onToggle: onToggleSnap
          })}
          {renderCheckItem({
            testId: 'toggle-frame-quantize',
            on: frameQuantizeOn,
            label: wb.frameSnapToggle,
            title: wb.frameSnapTitle,
            onToggle: onToggleFrameQuantize
          })}
          {renderCheckItem({
            testId: 'tl-toggle-sticky',
            on: stickyOn,
            label: tr.sticky,
            title: `${tr.sticky} (R)`,
            kbd: 'R',
            onToggle: onToggleSticky
          })}
          {renderCheckItem({
            testId: 'toggle-magnetic-timeline',
            on: magneticTimelineOn,
            label: wb.magneticToggle,
            title: wb.magneticTitle,
            onToggle: onToggleMagneticTimeline
          })}
          {renderCheckItem({
            testId: 'toggle-linkage',
            on: linkageOn,
            label: wb.linkageToggle,
            title: wb.linkageTitle,
            onToggle: onToggleLinkage
          })}
          {renderCheckItem({
            testId: 'tl-toggle-carry-overlays',
            on: carryOverlays,
            label: zh ? '带叠层' : 'Carry Overlays',
            title: zh
              ? '携带叠层：移动或磁性裁边主轨片段时同步携带上方标题/贴片叠加层'
              : 'Carry Overlays: move or magnetic-trim upper-track titles/B-roll together with main clips',
            onToggle: onToggleCarryOverlays
          })}
          <span className="dc-tl-menu-sep" role="separator" />
          {renderCheckItem({
            testId: 'tl-toggle-skim',
            on: skimOn,
            label: wb.skimToggle,
            title: `${wb.scSkim} (K)`,
            kbd: 'K',
            onToggle: onToggleSkim
          })}
          {renderCheckItem({
            testId: 'toggle-safe-zones',
            on: showSafeZones,
            label: zh ? '安全区' : 'Safe Zones',
            title: zh ? '显示/隐藏 18×32 人脸避让安全区绿框' : 'Toggle 18×32 Face-Safe Zone Overlay',
            onToggle: onToggleSafeZones
          })}
        </>
      )}

      {renderMenu(
        aiMenu,
        'timeline-ai-tools-menu',
        222,
        <>
          <StudioIcon name="spark" size={11} style={{ color: 'var(--accent)' }} />
          <span>{zh ? 'AI 工具' : 'AI Tools'}</span>
        </>,
        <>
          {onOpenMagicAi && (
            <button
              type="button"
              role="menuitem"
              data-testid="ai-tool-magic"
              className="timeline-ai-menu-item"
              onClick={() => runMenuAction(aiMenu.close, onOpenMagicAi)}
            >
              <StudioIcon name="spark" size={13} style={{ color: 'var(--accent)' }} />
              <span className="timeline-ai-menu-label">{zh ? 'Magic AI 导演' : 'Magic AI Director'}</span>
              <span className="timeline-ai-menu-kbd mono">{formatComboDisplay('Mod+K')}</span>
            </button>
          )}
          {onAutoEdit && (
            <button
              type="button"
              role="menuitem"
              data-testid="ai-tool-auto-edit"
              className="timeline-ai-menu-item"
              onClick={() => runMenuAction(aiMenu.close, onAutoEdit)}
            >
              <StudioIcon name="bolt" size={13} style={{ color: 'var(--amber)' }} />
              <span className="timeline-ai-menu-label">{zh ? '一键混剪' : 'One-Click Auto Edit'}</span>
            </button>
          )}
          {onAutoCaptions && (
            <button
              type="button"
              role="menuitem"
              data-testid="ai-tool-auto-captions"
              className="timeline-ai-menu-item"
              onClick={() => runMenuAction(aiMenu.close, onAutoCaptions)}
            >
              <StudioIcon name="message" size={13} style={{ color: 'var(--green)' }} />
              <span className="timeline-ai-menu-label">{zh ? '自动字幕' : 'Auto Captions'}</span>
            </button>
          )}
          {onToggleProxy && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={proxyEnabled}
              data-testid="ai-tool-proxy"
              className={`timeline-ai-menu-item${proxyEnabled ? ' is-active' : ''}`}
              onClick={() => runMenuAction(aiMenu.close, onToggleProxy)}
            >
              <StudioIcon name="layers" size={13} style={{ color: proxyEnabled ? 'var(--green)' : 'var(--text-dim)' }} />
              <span className="timeline-ai-menu-label">{zh ? '4K 代理开关' : '4K Proxy Mode'}</span>
              <span className={`timeline-ai-state-pill mono${proxyEnabled ? ' is-on' : ''}`}>
                {proxyEnabled ? (zh ? '已开' : 'ON') : zh ? '关闭' : 'OFF'}
              </span>
            </button>
          )}
          {onOpenHealthCheck && (
            <button
              type="button"
              role="menuitem"
              data-testid="ai-tool-health"
              className="timeline-ai-menu-item"
              onClick={() => runMenuAction(aiMenu.close, onOpenHealthCheck)}
            >
              <StudioIcon name="shield" size={13} style={{ color: 'var(--purple)' }} />
              <span className="timeline-ai-menu-label">{zh ? '工程体检' : 'Project Health Audit'}</span>
            </button>
          )}
          <span className="dc-tl-menu-sep" role="separator" />
          <div className="dc-tl-menu-subhead">{zh ? '清理' : 'Cleanup'}</div>
          <button
            type="button"
            role="menuitem"
            data-testid="ai-tool-close-gaps"
            className="timeline-ai-menu-item"
            onClick={() => runMenuAction(aiMenu.close, onCloseGaps)}
            title={tr.closeGaps}
          >
            <StudioIcon name="broom" size={13} />
            <span className="timeline-ai-menu-label">{tr.closeGaps}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="ai-tool-cut-silences"
            className="timeline-ai-menu-item"
            disabled={silenceCutBusy}
            onClick={() => runMenuAction(aiMenu.close, onCutSilences)}
            title={tr.ctxCutSilences}
          >
            <StudioIcon name="volumeMute" size={13} />
            <span className="timeline-ai-menu-label">{silenceCutBusy ? tr.cutting : tr.cutSilences}</span>
          </button>
        </>
      )}
    </div>
  )
})

TimelineToolbar.displayName = 'TimelineToolbar'

interface TrackHeadersProps {
  language: AppLanguage
  orderedTrackLabels: OrderedTrackLabel[]
  clips: Clip[]
  rowHeight: number
  showCaptionRow: boolean
  onOpenCaptionInspector?: () => void
  onToggleCaptionHidden?: () => void
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject?: (fn: (prev: Project) => Project) => void
  onCommitLive?: () => void
  onDeleteTrack: (track: Track) => void
  onDropToTrackHeader?: (trackId: string, kind: 'video' | 'audio', dt: DataTransfer) => void
}

const DUCK_DEPTHS = [-6, -12, -18, -24]

export const TrackHeaders: React.FC<TrackHeadersProps> = React.memo(({
  language,
  orderedTrackLabels,
  clips,
  rowHeight,
  showCaptionRow,
  onOpenCaptionInspector,
  onToggleCaptionHidden,
  onMutateProject,
  onLiveProject,
  onCommitLive,
  onDeleteTrack,
  onDropToTrackHeader
}) => {
  const wb = getWaveBTranslations(language)
  const [duckMenuTrackId, setDuckMenuTrackId] = useState<string | null>(null)
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null)
  const duckMenuRef = useRef<HTMLDivElement>(null)

  const audioTrackItems = orderedTrackLabels.filter((o) => o.track.kind === 'audio')

  useEffect(() => {
    if (!duckMenuTrackId) return
    const onDown = (e: MouseEvent): void => {
      if (duckMenuRef.current && !duckMenuRef.current.contains(e.target as Node)) {
        setDuckMenuTrackId(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [duckMenuTrackId])

  const startDragTrackGain = (e: React.MouseEvent, track: Track): void => {
    e.preventDefault()
    const startY = e.clientY
    const startDb = track.gainDB || 0
    const onMove = (ev: MouseEvent): void => {
      const nextDb = Math.max(-36, Math.min(12, Math.round((startDb + (startY - ev.clientY) * 0.25) * 2) / 2))
      const updater = onLiveProject ?? onMutateProject
      updater((prev) => ({
        ...prev,
        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, gainDB: nextDb } : t))
      }))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      onCommitLive?.()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="track-headers">
      {showCaptionRow && (
        <div className="track-header-row caption-header-row" style={{ height: CAPTION_ROW_H }}>
          <span className="mono" style={{ fontWeight: 700, color: 'var(--accent)', fontSize: 11 }}>
            {wb.capTrackLabel}
          </span>
          <div className="track-controls">
            <button
              type="button"
              className="track-btn"
              onClick={() => onOpenCaptionInspector?.()}
              title={wb.capEditTitle}
            >
              CC
            </button>
            <button
              type="button"
              className="track-btn"
              onClick={() => onToggleCaptionHidden?.()}
              title={language === 'zh-CN' ? '隐藏/显示字幕轨' : 'Hide Captions'}
            >
              👁
            </button>
          </div>
        </div>
      )}

      {orderedTrackLabels.map(({ track, label, index }) => {
        const isEmpty = !clips.some((c) => c.trackID === track.id)
        const canDelete = index > 0 && (isEmpty || index >= 2)
        const isDucked = Boolean(track.duckUnder)
        const duckTargetLabel = audioTrackItems.find((a) => a.track.id === track.duckUnder)?.label
        const gainVal = Number.isFinite(track.gainDB) ? track.gainDB : 0
        const otherAudioTracks = audioTrackItems.filter((a) => a.track.id !== track.id)

        const isMainVideo = track.kind === 'video' && index === 0

        return (
          <div
            key={track.id}
            className={`track-header-row ${isMainVideo ? 'is-main-video-track' : ''} ${track.locked ? 'locked' : ''} ${dragOverTrackId === track.id ? 'drag-over' : ''}`}
            style={{ height: rowHeight }}
            onDragOver={(e) => {
              if (track.locked || !onDropToTrackHeader) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              if (dragOverTrackId !== track.id) setDragOverTrackId(track.id)
            }}
            onDragLeave={() => {
              if (dragOverTrackId === track.id) setDragOverTrackId(null)
            }}
            onDrop={(e) => {
              setDragOverTrackId(null)
              if (track.locked || !onDropToTrackHeader) return
              e.preventDefault()
              e.stopPropagation()
              onDropToTrackHeader(track.id, track.kind, e.dataTransfer)
            }}
          >
            <div className="track-header-top">
              <span className="mono" style={{ fontWeight: 600, color: track.locked ? 'var(--accent)' : 'var(--text-dim)', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {label}
                {isMainVideo && <span className="dc-main-track-tag">{language === 'zh-CN' ? '主轨' : 'MAIN'}</span>}
              </span>
              {track.kind === 'audio' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <canvas
                    width={7}
                    height={Math.max(20, Math.min(34, rowHeight - 16))}
                    className="track-led-meter"
                    title="Track Peak Meter (L/R)"
                    ref={(el) => {
                      if (el) {
                        trackMeterCanvasMap.set(track.id, el)
                      } else {
                        trackMeterCanvasMap.delete(track.id)
                      }
                    }}
                  />
                  <button
                    type="button"
                    className={`track-gain-pill mono ${Math.abs(gainVal) > 0.05 ? 'modified' : ''}`}
                    onMouseDown={(e) => startDragTrackGain(e, track)}
                    onDoubleClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, gainDB: 0 } : t))
                      }))
                    }
                    title={wb.gainLineHint}
                  >
                    {gainVal > 0 ? `+${gainVal.toFixed(0)}` : gainVal.toFixed(0)}dB
                  </button>
                </div>
              )}
            </div>

            <div className="track-controls">
              {track.kind === 'audio' ? (
                <>
                  <button
                    type="button"
                    className={`track-btn ${track.muted ? 'active' : ''}`}
                    onClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t))
                      }))
                    }
                    title="Mute track"
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.solo ? 'active' : ''}`}
                    onClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t))
                      }))
                    }
                    title="Solo track"
                  >
                    S
                  </button>
                  {otherAudioTracks.length > 0 && (
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        className={`track-btn ${isDucked ? 'duck-on' : ''}`}
                        onClick={() => setDuckMenuTrackId((cur) => (cur === track.id ? null : track.id))}
                        title={
                          isDucked
                            ? `${wb.duckUnderLabel}: ${duckTargetLabel ?? 'A1'} (${track.duckDB} dB)`
                            : wb.duckUnderLabel
                        }
                      >
                        {isDucked ? `${duckTargetLabel ?? 'D'}` : 'Dk'}
                      </button>
                      {duckMenuTrackId === track.id && (
                        <div ref={duckMenuRef} className="track-duck-popover">
                          <div className="track-duck-title">{wb.duckUnderLabel}</div>
                          <button
                            type="button"
                            className={`insp-sec-menu-item ${!track.duckUnder ? 'active' : ''}`}
                            onClick={() => {
                              onMutateProject((prev) => ({
                                ...prev,
                                audioTracks: prev.audioTracks.map((t) =>
                                  t.id === track.id ? { ...t, duckUnder: undefined } : t
                                )
                              }))
                              setDuckMenuTrackId(null)
                            }}
                          >
                            {wb.duckNone}
                          </button>
                          {otherAudioTracks.map((other) => (
                            <button
                              key={other.track.id}
                              type="button"
                              className={`insp-sec-menu-item ${track.duckUnder === other.track.id ? 'active' : ''}`}
                              onClick={() => {
                                onMutateProject((prev) => ({
                                  ...prev,
                                  audioTracks: prev.audioTracks.map((t) =>
                                    t.id === track.id
                                      ? { ...t, duckUnder: other.track.id, duckDB: t.duckDB || -12 }
                                      : t
                                  )
                                }))
                                setDuckMenuTrackId(null)
                              }}
                            >
                              {other.label}
                            </button>
                          ))}
                          {isDucked && (
                            <>
                              <div className="track-duck-title" style={{ marginTop: 4 }}>{wb.duckDepthLabel}</div>
                              <div className="track-duck-depths">
                                {DUCK_DEPTHS.map((d) => (
                                  <button
                                    key={d}
                                    type="button"
                                    className={`tool-btn mono ${(track.duckDB || -12) === d ? 'active' : ''}`}
                                    style={{ height: 19, fontSize: 10, padding: '0 5px' }}
                                    onClick={() => {
                                      onMutateProject((prev) => ({
                                        ...prev,
                                        audioTracks: prev.audioTracks.map((t) =>
                                          t.id === track.id ? { ...t, duckDB: d } : t
                                        )
                                      }))
                                    }}
                                  >
                                    {d}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className={`track-btn ${track.hidden ? 'active' : ''}`}
                  onClick={() =>
                    onMutateProject((prev) => ({
                      ...prev,
                      videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, hidden: !t.hidden } : t))
                    }))
                  }
                  title={track.hidden ? 'Show track' : 'Hide track'}
                >
                  {track.hidden ? '⊘' : '👁'}
                </button>
              )}

              <button
                type="button"
                className={`track-btn ${track.locked ? 'locked-on' : ''}`}
                onClick={() =>
                  onMutateProject((prev) =>
                    track.kind === 'video'
                      ? { ...prev, videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                      : { ...prev, audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                  )
                }
                title={track.locked ? 'Unlock track' : 'Lock track'}
              >
                🔒
              </button>

              {index > 0 && (
                <button
                  type="button"
                  className="track-btn danger-hover"
                  disabled={!canDelete}
                  onClick={() => onDeleteTrack(track)}
                  title={label}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
})

TrackHeaders.displayName = 'TrackHeaders'
