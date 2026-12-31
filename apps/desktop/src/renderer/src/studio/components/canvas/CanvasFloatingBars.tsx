// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StudioIcon, type StudioIconName } from '../../../components/Icons'
import { buildMediaUrl } from '../../studioTypes'
import type { CanvasAlignMode, CanvasInputMode, CanvasRunScope, CanvasToolMode } from './canvasPortsAndLayout'

const ACCENT_OUTLINE_BTN_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(135deg, color-mix(in srgb, var(--accent) 24%, var(--panel)), color-mix(in srgb, var(--accent) 14%, var(--raised)))',
  border: '1px solid var(--accent)',
  color: 'var(--text)'
}

function lbl(labels: Record<string, string> | undefined, key: string, fallback: string): string {
  return labels?.[key] || fallback
}

const CanvasHelpPanel: React.FC<{ labels?: Record<string, string>; onClose: () => void }> = ({ labels, onClose }) => (
  <div
    className="dc-canvas-help-panel"
    data-testid="canvas-help-panel"
    role="dialog"
    aria-modal="false"
    aria-label={lbl(labels, 'helpTitle', 'Canvas quick guide')}
  >
    <div className="dc-canvas-help-head">
      <strong>{lbl(labels, 'helpTitle', 'Canvas quick guide')}</strong>
      <button
        type="button"
        className="dc-canvas-bar-btn"
        data-testid="btn-canvas-help-close"
        aria-label={lbl(labels, 'helpClose', 'Close guide')}
        autoFocus
        onClick={onClose}
      >
        ×
      </button>
    </div>
    <section>
      <strong>{lbl(labels, 'helpNavigate', 'Navigate & select')}</strong>
      <p>{lbl(labels, 'helpNavigateText', 'V selects nodes, H or Space pans, F fits all nodes, and Shift+F fits the selection.')}</p>
    </section>
    <section>
      <strong>{lbl(labels, 'helpGestures', 'Zoom & gestures')}</strong>
      <p>{lbl(labels, 'helpGesturesText', 'Use the wheel or pinch to zoom. Ctrl/⌘+0 fits all, 0 restores 100%, and Ctrl/⌘ plus or minus changes zoom.')}</p>
    </section>
    <section>
      <strong>{lbl(labels, 'helpEdit', 'Edit & connect')}</strong>
      <p>{lbl(labels, 'helpEditText', 'Click to select, Shift-click or drag to multi-select. Drag an output port to connect; double-click empty space to search and add nodes.')}</p>
    </section>
    <section>
      <strong>{lbl(labels, 'helpSelection', 'Selection shortcuts')}</strong>
      <p>{lbl(labels, 'helpSelectionText', 'Ctrl/⌘+D duplicates, Delete removes, and Esc clears the selection or closes the current panel.')}</p>
    </section>
  </div>
)

// ============================================================================
// CanvasBottomBar
// ============================================================================

export interface CanvasBottomBarProps {
  toolMode: CanvasToolMode
  inputMode?: CanvasInputMode
  zoom: number
  minimapVisible: boolean
  canUndo?: boolean
  canRedo?: boolean
  busy: boolean
  isRunningWorkflow?: boolean
  labels?: Record<string, string>
  onChangeToolMode: (mode: CanvasToolMode) => void
  onCycleInputMode?: () => void
  onSetInputMode?: (mode: CanvasInputMode) => void
  onUndo?: () => void
  onRedo?: () => void
  onZoomStep: (delta: number) => void
  onSetZoom: (zoom: number) => void
  onFitView: () => void
  onFitSelection?: () => void
  onAutoLayout: () => void
  onToggleMinimap: () => void
  onRunWorkflow: (scope?: CanvasRunScope) => void
}

export const CanvasBottomBar: React.FC<CanvasBottomBarProps> = ({
  toolMode,
  inputMode = 'auto',
  zoom,
  minimapVisible,
  canUndo = false,
  canRedo = false,
  busy,
  isRunningWorkflow = false,
  labels,
  onChangeToolMode,
  onCycleInputMode,
  onSetInputMode,
  onUndo,
  onRedo,
  onZoomStep,
  onSetZoom,
  onFitView,
  onFitSelection,
  onAutoLayout,
  onToggleMinimap,
  onRunWorkflow
}) => {
  const [scopeOpen, setScopeOpen] = useState(false)
  const scopeRef = useRef<HTMLDivElement | null>(null)
  const [viewMenu, setViewMenu] = useState<'zoom' | 'input' | 'help' | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!scopeOpen) return
    const onDown = (e: MouseEvent) => {
      if (scopeRef.current && !scopeRef.current.contains(e.target as Node)) setScopeOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [scopeOpen])

  useEffect(() => {
    if (!viewMenu) return
    setScopeOpen(false)
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setViewMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setViewMenu(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [viewMenu])

  const inputModeLabel =
    inputMode === 'mouse'
      ? lbl(labels, 'inputModeMouse', 'Mouse')
      : inputMode === 'trackpad'
        ? lbl(labels, 'inputModeTrackpad', 'Pad')
        : lbl(labels, 'inputModeAuto', 'Auto')

  return (
    <div
      ref={menuRef}
      className="dc-canvas-bottom-bar"
      data-testid="canvas-bottom-bar"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="dc-canvas-bar-group">
        <button
          type="button"
          className={`dc-canvas-bar-btn ${toolMode === 'select' ? 'is-active' : ''}`}
          data-testid="btn-canvas-tool-select"
          aria-pressed={toolMode === 'select'}
          title={lbl(labels, 'toolSelect', 'Select (V)')}
          onClick={() => onChangeToolMode('select')}
        >
          <StudioIcon name="cursor" size={13} />
        </button>
        <button
          type="button"
          className={`dc-canvas-bar-btn ${toolMode === 'pan' ? 'is-active' : ''}`}
          data-testid="btn-canvas-tool-pan"
          aria-pressed={toolMode === 'pan'}
          title={lbl(labels, 'toolPan', 'Pan (H / Space)')}
          onClick={() => onChangeToolMode('pan')}
        >
          <StudioIcon name="hand" size={13} />
        </button>
      </div>

      <div className="dc-canvas-bar-sep" />

      <div className="dc-canvas-bar-group">
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-undo"
          title={lbl(labels, 'undo', 'Undo (Ctrl+Z)')}
          disabled={busy || !canUndo}
          onClick={() => onUndo?.()}
        >
          <StudioIcon name="undo" size={13} />
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-redo"
          title={lbl(labels, 'redo', 'Redo (Ctrl+Y)')}
          disabled={busy || !canRedo}
          onClick={() => onRedo?.()}
        >
          <StudioIcon name="redo" size={13} />
        </button>
      </div>

      <div className="dc-canvas-bar-sep" />

      <div className="dc-canvas-bar-group">
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-zoom-out"
          aria-label={lbl(labels, 'zoomOut', 'Zoom Out')}
          title={lbl(labels, 'zoomOut', 'Zoom Out')}
          onClick={() => onZoomStep(-0.12)}
        >
          −
        </button>
        <button
          type="button"
          className="dc-canvas-bar-zoom-pct"
          data-testid="btn-canvas-zoom-menu"
          aria-haspopup="dialog"
          aria-expanded={viewMenu === 'zoom'}
          title={lbl(labels, 'zoomTitle', 'Zoom & view options')}
          onClick={() => setViewMenu((current) => (current === 'zoom' ? null : 'zoom'))}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-zoom-in"
          aria-label={lbl(labels, 'zoomIn', 'Zoom In')}
          title={lbl(labels, 'zoomIn', 'Zoom In')}
          onClick={() => onZoomStep(0.12)}
        >
          +
        </button>
        {viewMenu === 'zoom' && (
          <div
            className="dc-canvas-view-menu"
            data-testid="canvas-zoom-menu"
            role="dialog"
            aria-modal="false"
            aria-label={lbl(labels, 'zoomTitle', 'Zoom & view options')}
          >
            <div className="dc-canvas-zoom-current">
              <span>{lbl(labels, 'zoomTitle', 'Zoom & view options')}</span>
              <strong>{Math.round(zoom * 100)}%</strong>
            </div>
            <input
              type="range"
              min={8}
              max={300}
              step={5}
              value={Math.round(zoom * 100)}
              data-testid="canvas-zoom-range"
              aria-label={lbl(labels, 'zoomTitle', 'Zoom & view options')}
              onChange={(e) => onSetZoom(Number(e.target.value) / 100)}
            />
            <div className="dc-canvas-zoom-presets">
              {[50, 75, 100, 125, 150, 200].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={Math.round(zoom * 100) === pct ? 'is-active' : ''}
                  data-testid={`btn-canvas-zoom-${pct}`}
                  aria-pressed={Math.round(zoom * 100) === pct}
                  onClick={() => {
                    onSetZoom(pct / 100)
                    setViewMenu(null)
                  }}
                >
                  {pct}%
                </button>
              ))}
            </div>
            <button
              type="button"
              className="dc-canvas-view-action"
              data-testid="btn-canvas-zoom-fit"
              onClick={() => {
                onFitView()
                setViewMenu(null)
              }}
            >
              {lbl(labels, 'fitView', 'Fit View (F)')}
            </button>
            {onFitSelection && (
              <button
                type="button"
                className="dc-canvas-view-action"
                data-testid="btn-canvas-fit-selection"
                onClick={() => {
                  onFitSelection()
                  setViewMenu(null)
                }}
              >
                {lbl(labels, 'fitSelection', 'Fit selection (Shift+F)')}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="dc-canvas-bar-sep" />

      <div className="dc-canvas-bar-group">
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-bottom-fit"
          title={lbl(labels, 'fitView', 'Fit View (F)')}
          onClick={onFitView}
        >
          <StudioIcon name="fit" size={13} />
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-bottom-autolayout"
          title={lbl(labels, 'autoLayout', 'Auto-Layout')}
          disabled={busy}
          onClick={onAutoLayout}
        >
          <StudioIcon name="layers" size={13} />
        </button>
        <button
          type="button"
          className={`dc-canvas-bar-btn ${minimapVisible ? 'is-active' : ''}`}
          data-testid="btn-canvas-toggle-minimap"
          title={lbl(labels, 'toggleMinimap', 'Toggle Minimap')}
          onClick={onToggleMinimap}
        >
          <StudioIcon name="grid" size={13} />
        </button>
        {(onSetInputMode || onCycleInputMode) && (
          <button
            type="button"
            className="dc-canvas-bar-mode-pill"
            data-testid="btn-canvas-input-mode"
            aria-haspopup="dialog"
            aria-expanded={viewMenu === 'input'}
            title={lbl(labels, 'inputModeTitle', 'Input gesture mode')}
            onClick={() => {
              if (onSetInputMode) setViewMenu((current) => (current === 'input' ? null : 'input'))
              else onCycleInputMode?.()
            }}
          >
            {inputModeLabel}
          </button>
        )}
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-help"
          aria-label={lbl(labels, 'helpTitle', 'Canvas quick guide')}
          aria-haspopup="dialog"
          aria-expanded={viewMenu === 'help'}
          title={lbl(labels, 'helpTitle', 'Canvas quick guide')}
          onClick={() => setViewMenu((current) => (current === 'help' ? null : 'help'))}
        >
          ?
        </button>
        {viewMenu === 'input' && onSetInputMode && (
          <div
            className="dc-canvas-view-menu dc-canvas-input-menu"
            data-testid="canvas-input-mode-menu"
            role="dialog"
            aria-modal="false"
            aria-label={lbl(labels, 'inputModeTitle', 'Input gesture mode')}
          >
            {(['auto', 'mouse', 'trackpad'] as CanvasInputMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`dc-canvas-view-action ${inputMode === mode ? 'is-active' : ''}`}
                data-testid={`canvas-input-mode-option-${mode}`}
                aria-pressed={inputMode === mode}
                onClick={() => {
                  onSetInputMode(mode)
                  setViewMenu(null)
                }}
              >
                <span>{lbl(labels, `inputMode${mode === 'auto' ? 'Auto' : mode === 'mouse' ? 'Mouse' : 'Trackpad'}`, mode)}</span>
                {inputMode === mode && <StudioIcon name="check" size={12} />}
              </button>
            ))}
          </div>
        )}
        {viewMenu === 'help' && <CanvasHelpPanel labels={labels} onClose={() => setViewMenu(null)} />}
      </div>

      <div className="dc-canvas-bar-sep" />

      <div className="dc-canvas-run-split" ref={scopeRef}>
        <button
          type="button"
          className="btn btn-xs dc-canvas-run-workflow-btn"
          data-testid="btn-canvas-run-workflow"
          style={ACCENT_OUTLINE_BTN_STYLE}
          disabled={busy}
          onClick={() => onRunWorkflow('active_branch')}
        >
          <StudioIcon name={isRunningWorkflow ? 'hourglass' : 'play'} size={12} />
          <span>
            {isRunningWorkflow
              ? lbl(labels, 'runningWorkflow', 'Running...')
              : lbl(labels, 'runWorkflow', 'Run Workflow')}
          </span>
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn dc-canvas-run-scope-btn"
          data-testid="btn-canvas-run-scope"
          title={lbl(labels, 'runScopeTitle', 'Run scope')}
          disabled={busy}
          onClick={() => {
            setViewMenu(null)
            setScopeOpen((v) => !v)
          }}
        >
          ▾
        </button>
        {scopeOpen && (
          <div className="dc-canvas-scope-menu" data-testid="canvas-run-scope-menu">
            <button
              type="button"
              className="dc-canvas-scope-item"
              onClick={() => {
                setScopeOpen(false)
                onRunWorkflow('active_branch')
              }}
            >
              {lbl(labels, 'runScopeActive', 'Active branch')}
            </button>
            <button
              type="button"
              className="dc-canvas-scope-item"
              onClick={() => {
                setScopeOpen(false)
                onRunWorkflow('stale_only')
              }}
            >
              {lbl(labels, 'runScopeStale', 'Stale only')}
            </button>
            <button
              type="button"
              className="dc-canvas-scope-item"
              onClick={() => {
                setScopeOpen(false)
                onRunWorkflow('all')
              }}
            >
              {lbl(labels, 'runScopeAll', 'All shots')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================================================
// CanvasPagesBar (Lightweight Sub-Canvas View Tabs)
// ============================================================================

export interface CanvasPageTab {
  id: string
  title: string
  count?: number
}

export interface CanvasPagesBarProps {
  pages: CanvasPageTab[]
  activePageId: string
  allLabel: string
  addLabel: string
  onSelectPage: (pageId: string) => void
  onAddPage: () => void
  rightExtra?: React.ReactNode
}

export const CanvasPagesBar: React.FC<CanvasPagesBarProps> = ({
  pages,
  activePageId,
  allLabel,
  addLabel,
  onSelectPage,
  onAddPage,
  rightExtra
}) => {
  return (
    <div
      className="dc-canvas-pages-bar"
      data-testid="canvas-pages-bar"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`dc-canvas-page-tab ${activePageId === 'all' ? 'is-active' : ''}`}
        data-testid="btn-canvas-page-all"
        onClick={() => onSelectPage('all')}
      >
        {allLabel}
      </button>
      {pages.map((pg) => (
        <button
          key={pg.id}
          type="button"
          className={`dc-canvas-page-tab ${activePageId === pg.id ? 'is-active' : ''}`}
          data-testid={`btn-canvas-page-${pg.id}`}
          onClick={() => onSelectPage(pg.id)}
        >
          <span>{pg.title}</span>
          {typeof pg.count === 'number' && <span className="dc-canvas-page-count">{pg.count}</span>}
        </button>
      ))}
      <button
        type="button"
        className="dc-canvas-page-add"
        data-testid="btn-canvas-add-page"
        title={addLabel}
        onClick={onAddPage}
      >
        +
      </button>
      {rightExtra ? <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>{rightExtra}</div> : null}
    </div>
  )
}

// ============================================================================
// MultiSelectBar
// ============================================================================

export interface MultiSelectBarProps {
  selectedCount: number
  busy: boolean
  labels?: Record<string, string>
  onAlign: (mode: CanvasAlignMode) => void
  onBatchRun: () => void
  onDuplicate: () => void
  onDelete: () => void
  onClear: () => void
}

export const MultiSelectBar: React.FC<MultiSelectBarProps> = ({
  selectedCount,
  busy,
  labels,
  onAlign,
  onBatchRun,
  onDuplicate,
  onDelete,
  onClear
}) => {
  if (selectedCount < 2) return null

  const countLabel = lbl(labels, 'multiSelectedCount', `${selectedCount} selected`).replace(
    '{count}',
    String(selectedCount)
  )

  return (
    <div
      className="dc-canvas-multiselect-bar"
      data-testid="canvas-multiselect-bar"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span className="dc-canvas-ms-count">{countLabel}</span>

      <div className="dc-canvas-bar-sep" />

      <div className="dc-canvas-bar-group">
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-align-left"
          title={lbl(labels, 'alignLeft', 'Align Left')}
          disabled={busy}
          onClick={() => onAlign('left')}
        >
          <StudioIcon name="alignLeft" size={13} />
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-align-top"
          title={lbl(labels, 'alignTop', 'Align Top')}
          disabled={busy}
          onClick={() => onAlign('top')}
        >
          <StudioIcon name="alignTop" size={13} />
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-align-center-y"
          title={lbl(labels, 'alignCenterY', 'Align Vertical Center')}
          disabled={busy}
          onClick={() => onAlign('center-y')}
        >
          <StudioIcon name="alignCenterY" size={13} />
        </button>
        <button
          type="button"
          className="dc-canvas-bar-btn"
          data-testid="btn-canvas-distribute-x"
          title={lbl(labels, 'distributeX', 'Distribute Horizontally')}
          disabled={busy}
          onClick={() => onAlign('distribute-x')}
        >
          <StudioIcon name="distributeX" size={13} />
        </button>
      </div>

      <div className="dc-canvas-bar-sep" />

      <button
        type="button"
        className="btn btn-xs dc-canvas-run-workflow-btn"
        data-testid="btn-canvas-batch-run"
        style={ACCENT_OUTLINE_BTN_STYLE}
        disabled={busy}
        onClick={onBatchRun}
      >
        <StudioIcon name="play" size={12} />
        <span>{lbl(labels, 'batchRun', 'Run Selected')}</span>
      </button>

      <button
        type="button"
        className="dc-canvas-bar-btn"
        data-testid="btn-canvas-batch-duplicate"
        title={lbl(labels, 'duplicate', 'Duplicate (Ctrl+D)')}
        disabled={busy}
        onClick={onDuplicate}
      >
        <StudioIcon name="copy" size={13} />
      </button>
      <button
        type="button"
        className="dc-canvas-bar-btn is-danger"
        data-testid="btn-canvas-batch-delete"
        title={lbl(labels, 'delete', 'Delete (Del)')}
        disabled={busy}
        onClick={onDelete}
      >
        <StudioIcon name="trash" size={13} />
      </button>
      <button
        type="button"
        className="dc-canvas-bar-btn"
        data-testid="btn-canvas-batch-clear"
        title={lbl(labels, 'clearSelection', 'Clear Selection (Esc)')}
        onClick={onClear}
      >
        ×
      </button>
    </div>
  )
}

// ============================================================================
// CanvasContextMenu
// ============================================================================

export interface CanvasContextMenuItem {
  id: string
  label: string
  icon?: StudioIconName
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

export interface CanvasContextMenuProps {
  screenX: number
  screenY: number
  viewportWidth: number
  viewportHeight: number
  items: CanvasContextMenuItem[]
  onClose: () => void
}

const CTX_WIDTH = 216

export const CanvasContextMenu: React.FC<CanvasContextMenuProps> = ({
  screenX,
  screenY,
  viewportWidth,
  viewportHeight,
  items,
  onClose
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  const pos = useMemo(() => {
    const estH = 16 + items.length * 32
    let left = screenX
    let top = screenY
    if (left + CTX_WIDTH > viewportWidth - 10) left = screenX - CTX_WIDTH
    if (top + estH > viewportHeight - 10) top = viewportHeight - estH - 10
    return {
      left: Math.max(8, Math.min(left, Math.max(8, viewportWidth - CTX_WIDTH - 8))),
      top: Math.max(8, Math.min(top, Math.max(8, viewportHeight - 100)))
    }
  }, [items.length, screenX, screenY, viewportHeight, viewportWidth])

  return (
    <div
      ref={menuRef}
      className="dc-canvas-context-menu"
      data-testid="canvas-context-menu"
      style={{ left: pos.left, top: pos.top, width: CTX_WIDTH }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.separatorBefore && <div className="dc-canvas-ctx-sep" />}
          <button
            type="button"
            className={`dc-canvas-ctx-item ${item.danger ? 'is-danger' : ''}`}
            data-testid={`canvas-context-item-${item.id}`}
          disabled={item.disabled}
            onClick={() => {
              item.onSelect()
              onClose()
            }}
          >
            <span className="dc-canvas-ctx-item-left">
              {item.icon && <StudioIcon name={item.icon} size={13} />}
              <span>{item.label}</span>
            </span>
            {item.shortcut && <span className="dc-canvas-ctx-shortcut">{item.shortcut}</span>}
          </button>
        </React.Fragment>
      ))}
    </div>
  )
}

// ============================================================================
// CanvasMediaLightbox
// ============================================================================

export interface CanvasMediaLightboxProps {
  title: string
  mediaPath: string
  mediaType: 'image' | 'video'
  labels?: Record<string, string>
  onClose: () => void
}

export const CanvasMediaLightbox: React.FC<CanvasMediaLightboxProps> = ({
  title,
  mediaPath,
  mediaType,
  labels,
  onClose
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="dc-canvas-lightbox-backdrop"
      data-testid="canvas-media-lightbox"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="dc-canvas-lightbox-panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dc-canvas-lightbox-head">
          <span className="dc-canvas-lightbox-title" title={title}>
            {title}
          </span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={onClose}
            title={lbl(labels, 'lightboxClose', 'Close (Esc)')}
          >
            ×
          </button>
        </div>
        <div className="dc-canvas-lightbox-stage">
          {mediaType === 'video' ? (
            <video
              src={buildMediaUrl(mediaPath)}
              controls
              autoPlay
              playsInline
              className="dc-canvas-lightbox-media"
            />
          ) : (
            <img src={buildMediaUrl(mediaPath)} alt={title} className="dc-canvas-lightbox-media" />
          )}
        </div>
        <div className="dc-canvas-lightbox-foot">
          <span>{lbl(labels, 'lightboxHint', 'Click outside or press Esc to close')}</span>
          <span className="dc-canvas-lightbox-path" title={mediaPath}>
            {mediaPath.split(/[\\/]/).pop()}
          </span>
        </div>
      </div>
    </div>
  )
}
