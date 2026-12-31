// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  buildMediaUrl,
  isVideoPath,
  type ShotMode,
  type StudioAsset,
  type StudioCanvasNode,
  type StudioShot,
  type VideoAspectRatio,
  type VideoEngineId,
  type VideoResolutionTier
} from '../../studioTypes'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../../i18nStudio'
import { StudioIcon } from '../../../components/Icons'
import {
  DIRECTOR_STYLE_PRESETS,
  hasPromptStyleSnippet,
  isEngineCompatibleWithMode,
  togglePromptStyleSnippet,
  type MentionCandidate
} from './canvasPortsAndLayout'
import { PromptMentionInput } from './PromptMentionInput'
import { calculateCanvasDockPosition } from './canvasDockModel'

export interface NodeParamDockProps {
  node: StudioCanvasNode
  shot?: StudioShot
  upstreamMentions: MentionCandidate[]
  assets: StudioAsset[]
  pan: { x: number; y: number }
  zoom: number
  viewportWidth: number
  viewportHeight: number
  isStale: boolean
  isRunning: boolean
  isQueued: boolean
  busy: boolean
  lang?: UILanguage
  onSaveNodeFields: (nodeId: string, label: string, prompt: string, quiet?: boolean) => Promise<void>
  onPatchShot?: (shotId: string, patch: Record<string, unknown>) => Promise<void>
  onRunShot?: (shotId: string) => void
  onOpenShot?: (shotId: string) => void
  onAutoBindAsset: (node: StudioCanvasNode, assetId: string) => Promise<void>
  onLocateNode: (nodeId: string) => void
  onFanoutStage3d?: () => void
  onPushToTimeline?: (mode: 'all' | 'outdated') => void
  onSynthesizeVoice?: (shotId: string, text: string, speaker: string) => Promise<void>
}

const SHOT_MODES: ShotMode[] = ['t2va', 'i2va', 'fl2va', 'ref2va', 'motion2va', 'image']
const ENGINE_OPTIONS: VideoEngineId[] = [
  'auto',
  'h3_fl2va',
  'fasth3_omniref',
  'pi_h3_1_5_4step',
  'anyflow2_ref2va',
  'anyflow2_t2va',
  'pika_h3_flex',
  'lightx2v_turbo',
  'codec_opsd_ref2va',
  'viggle_swap'
]
const ASPECT_OPTIONS: VideoAspectRatio[] = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
const RES_OPTIONS: VideoResolutionTier[] = ['480p', '544p', '768p', '1080p']
const DURATION_OPTIONS = [3, 5, 10, 15]

const ACCENT_OUTLINE_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(135deg, color-mix(in srgb, var(--accent) 24%, var(--panel)), color-mix(in srgb, var(--accent) 14%, var(--raised)))',
  border: '1px solid var(--accent)',
  color: 'var(--text)'
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|avif|gif)$/i

function isImagePath(filePath?: string): boolean {
  if (!filePath) return false
  const clean = filePath.split('?')[0].split('#')[0]
  return !isVideoPath(clean) && IMAGE_EXT_RE.test(clean)
}

export const NodeParamDock: React.FC<NodeParamDockProps> = ({
  node,
  shot,
  upstreamMentions,
  assets,
  pan,
  zoom,
  viewportWidth,
  viewportHeight,
  isStale,
  isRunning,
  isQueued,
  busy,
  lang,
  onSaveNodeFields,
  onPatchShot,
  onRunShot,
  onOpenShot,
  onAutoBindAsset,
  onLocateNode,
  onFanoutStage3d,
  onPushToTimeline,
  onSynthesizeVoice
}) => {
  const { t } = useStudioI18n(lang)
  const [label, setLabel] = useState(node.label || '')
  const [prompt, setPrompt] = useState('')
  const [refPickerOpen, setRefPickerOpen] = useState(false)
  const [presetPickerOpen, setPresetPickerOpen] = useState(false)
  const [presetCategory, setPresetCategory] = useState<'camera' | 'lighting' | 'look'>('camera')

  const dockRef = useRef<HTMLDivElement | null>(null)
  const dirtyRef = useRef(false)
  const debounceRef = useRef<number | null>(null)
  const activeNodeIdRef = useRef(node.id)
  const latestFieldsRef = useRef({ label: '', prompt: '' })

  useEffect(() => {
    const nodeChanged = activeNodeIdRef.current !== node.id
    if (!nodeChanged && dirtyRef.current) return
    activeNodeIdRef.current = node.id
    const nextPrompt =
      shot?.prompt ??
      (typeof node.data?.prompt === 'string' ? node.data.prompt : '') ??
      (typeof node.data?.text === 'string' ? node.data.text : '') ??
      (typeof node.data?.notes === 'string' ? node.data.notes : '')
    const nextLabel = node.label || ''
    setLabel(nextLabel)
    setPrompt(nextPrompt)
    latestFieldsRef.current = { label: nextLabel, prompt: nextPrompt }
    dirtyRef.current = false
    setRefPickerOpen(false)
    setPresetPickerOpen(false)
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
  }, [node.id, node.label, node.data, shot?.prompt])

  const flushSave = useCallback(async () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    if (!dirtyRef.current) return
    dirtyRef.current = false
    const { label: l, prompt: p } = latestFieldsRef.current
    await onSaveNodeFields(activeNodeIdRef.current, l.trim() || node.label, p, true)
  }, [node.label, onSaveNodeFields])

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
    }
  }, [])

  const scheduleSave = useCallback(
    (nextLabel: string, nextPrompt: string) => {
      latestFieldsRef.current = { label: nextLabel, prompt: nextPrompt }
      dirtyRef.current = true
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
      }
      debounceRef.current = window.setTimeout(() => {
        void flushSave()
      }, 450)
    },
    [flushSave]
  )

  const handleRun = useCallback(() => {
    void flushSave().then(() => {
      if (node.kind === 'shot' && node.refId && onRunShot) {
        onRunShot(node.refId)
      } else if (node.kind === 'voice' && onSynthesizeVoice && latestFieldsRef.current.prompt.trim()) {
        void onSynthesizeVoice(node.refId || '', latestFieldsRef.current.prompt, label)
      }
    })
  }, [flushSave, label, node.kind, node.refId, onRunShot, onSynthesizeVoice])

  const bindableAssets = useMemo(
    () => assets.filter((a) => a.kind === 'character' || a.kind === 'prop' || a.kind === 'scene' || a.kind === 'audio'),
    [assets]
  )

  const posStyle = useMemo<React.CSSProperties>(() => {
    const viewportElement = document.querySelector('.canvas-viewport')
    const nodeElement = document.querySelector(`[data-node-id="${node.id}"]`)
    const viewportRect = viewportElement?.getBoundingClientRect()
    const nodeRect = nodeElement?.getBoundingClientRect()
    if (viewportRect && nodeRect && nodeRect.width > 0 && nodeRect.height > 0) {
      return calculateCanvasDockPosition({
        node: { x: 0, y: 0, width: nodeRect.width, height: nodeRect.height },
        pan: { x: nodeRect.left - viewportRect.left, y: nodeRect.top - viewportRect.top },
        zoom: 1,
        viewportWidth: viewportRect.width,
        viewportHeight: viewportRect.height,
        kind: node.kind
      })
    }
    return calculateCanvasDockPosition({
      node: {
        x: node.x,
        y: node.y,
        width: node.width || 280,
        height: node.height || 180
      },
      pan,
      zoom,
      viewportWidth,
      viewportHeight,
      kind: node.kind
    })
  }, [node.id, node.height, node.kind, node.width, node.x, node.y, pan, viewportHeight, viewportWidth, zoom])

  // Hard clamp against actual rendered window bounds so tall docks/popovers never clip outside viewport
  useLayoutEffect(() => {
    const el = dockRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth || viewportWidth || 960
    const vh = window.innerHeight || viewportHeight || 620
    const minLeft = 8
    const maxRight = vw - 8
    const minTop = 44
    const maxBottom = vh - 34
    const curLeft = parseFloat(el.style.left || '0') || 0
    const curTop = parseFloat(el.style.top || '0') || 0
    if (rect.right > maxRight) {
      el.style.left = `${Math.max(0, Math.round(curLeft - (rect.right - maxRight)))}px`
    } else if (rect.left < minLeft) {
      el.style.left = `${Math.round(curLeft + (minLeft - rect.left))}px`
    }
    if (rect.bottom > maxBottom) {
      el.style.top = `${Math.max(0, Math.round(curTop - (rect.bottom - maxBottom)))}px`
    } else if (rect.top < minTop) {
      el.style.top = `${Math.round(curTop + (minTop - rect.top))}px`
    }
  }, [posStyle, node.id, viewportWidth, viewportHeight, presetPickerOpen, refPickerOpen, upstreamMentions.length])

  const durationSec = useMemo(() => {
    if (shot?.durationSec && shot.durationSec > 0) {
      return DURATION_OPTIONS.reduce((best, cur) =>
        Math.abs(cur - shot.durationSec!) < Math.abs(best - shot.durationSec!) ? cur : best
      )
    }
    const fps = shot?.fps || 24
    const sec = (shot?.frames || 121) / fps
    return DURATION_OPTIONS.reduce((best, cur) =>
      Math.abs(cur - sec) < Math.abs(best - sec) ? cur : best
    )
  }, [shot?.durationSec, shot?.fps, shot?.frames])

  return (
    <div
      ref={dockRef}
      className="dc-canvas-param-dock"
      data-testid="canvas-floating-param-dock"
      style={posStyle}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {/* Top row: inline label + +Ref + status badge */}
      <div className="dc-canvas-dock-top">
        <input
          className="dc-canvas-dock-title-input"
          value={label}
          placeholder={t('canvasNodeLabelPlaceholder')}
          onChange={(e) => {
            const next = e.target.value
            setLabel(next)
            scheduleSave(next, prompt)
          }}
          onBlur={() => void flushSave()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void flushSave()
            }
          }}
        />

        {isRunning && <span className="dc-canvas-badge-running">{t('canvasBadgeRunning')}</span>}
        {!isRunning && isQueued && <span className="dc-canvas-badge-queued">{t('canvasBadgeQueued')}</span>}
        {!isRunning && !isQueued && isStale && <span className="dc-canvas-badge-stale">{t('canvasBadgeStale')}</span>}
        {!isRunning && !isQueued && !isStale && shot?.takes && shot.takes.length > 0 && (
          <span className="dc-canvas-status-text">{t('canvasBadgeReady')}</span>
        )}

        {(node.kind === 'shot' || node.kind === 'script') && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <div className="dc-canvas-dock-ref-picker-wrap">
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-canvas-dock-presets"
                disabled={busy}
                title={t('canvasDockPresetsTitle')}
                onClick={() => {
                  setRefPickerOpen(false)
                  setPresetPickerOpen((v) => !v)
                }}
              >
                {t('canvasDockPresetsBtn')}
              </button>
              {presetPickerOpen && (
                <div className="dc-canvas-dock-presets-popover" data-testid="canvas-dock-presets-popover">
                  <div className="dc-canvas-preset-tabs">
                    {(['camera', 'lighting', 'look'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`dc-canvas-preset-tab ${presetCategory === cat ? 'is-active' : ''}`}
                        onClick={() => setPresetCategory(cat)}
                      >
                        {cat === 'camera'
                          ? t('canvasPresetCatCamera')
                          : cat === 'lighting'
                            ? t('canvasPresetCatLighting')
                            : t('canvasPresetCatLook')}
                      </button>
                    ))}
                  </div>
                  <div className="dc-canvas-preset-grid">
                    {DIRECTOR_STYLE_PRESETS.filter((p) => p.category === presetCategory).map((preset) => {
                      const active = hasPromptStyleSnippet(prompt, preset.snippet)
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`dc-canvas-preset-pill ${active ? 'is-active' : ''}`}
                          data-testid={`btn-canvas-preset-${preset.id}`}
                          onClick={() => {
                            const next = togglePromptStyleSnippet(prompt, preset.snippet)
                            setPrompt(next)
                            scheduleSave(label, next)
                          }}
                        >
                          {active && <StudioIcon name="check" size={11} />}
                          <span>{t(preset.labelKey as StudioTranslationKey)}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="dc-canvas-dock-ref-picker-wrap">
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-canvas-dock-add-ref"
                disabled={busy}
                onClick={() => {
                  setPresetPickerOpen(false)
                  setRefPickerOpen((v) => !v)
                }}
              >
                {t('canvasDockAddRef')}
              </button>
            {refPickerOpen && (
              <div className="dc-canvas-dock-ref-popover">
                {bindableAssets.length === 0 ? (
                  <div style={{ padding: 6, fontSize: 11, color: 'var(--text-faint)' }}>
                    {t('canvasDockAddRefEmpty')}
                  </div>
                ) : (
                  bindableAssets.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="dc-canvas-dock-ref-option"
                      onClick={() => {
                        setRefPickerOpen(false)
                        void onAutoBindAsset(node, a.id)
                      }}
                    >
                      {a.filePath && isImagePath(a.filePath) ? (
                        <img src={buildMediaUrl(a.filePath)} alt={a.name} />
                      ) : (
                        <StudioIcon name={a.kind === 'audio' ? 'mic' : 'image'} size={12} />
                      )}
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {a.name}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-faint)' }}>{a.kind}</span>
                    </button>
                  ))
                )}
              </div>
            )}
            </div>
          </div>
        )}
      </div>

      {/* Middle row: prompt + @ mention autocomplete */}
      <PromptMentionInput
        value={prompt}
        onChange={(next) => {
          setPrompt(next)
          scheduleSave(label, next)
        }}
        onBlur={() => void flushSave()}
        onRunShortcut={handleRun}
        upstreamMentions={upstreamMentions}
        assets={assets}
        disabled={busy}
        lang={lang}
        onLocateNode={onLocateNode}
        onAutoBindAsset={(assetId) => {
          void onAutoBindAsset(node, assetId)
        }}
      />

      {/* Bottom row: contextual compact pills + gradient-outline run button */}
      <div className="dc-canvas-dock-bottom">
        {node.kind === 'shot' && shot ? (
          <>
            <div className="dc-canvas-dock-pills">
              <select
                className="dc-canvas-dock-select"
                data-testid="select-canvas-dock-mode"
                title={t('canvasDockModeLabel')}
                value={shot.mode}
                onChange={(e) => {
                  const nextMode = e.target.value
                  if (!node.refId) return
                  const patch: Record<string, unknown> = { mode: nextMode }
                  if (!isEngineCompatibleWithMode(shot.videoEngine, nextMode)) {
                    patch.videoEngine = 'auto'
                  }
                  void onPatchShot?.(node.refId, patch)
                }}
              >
                {SHOT_MODES.map((m) => (
                  <option key={m} value={m}>{m.toUpperCase()}</option>
                ))}
              </select>

              <select
                className="dc-canvas-dock-select"
                data-testid="select-canvas-dock-engine"
                title={t('canvasDockEngineLabel')}
                value={shot.videoEngine || 'auto'}
                onChange={(e) => {
                  if (node.refId) void onPatchShot?.(node.refId, { videoEngine: e.target.value })
                }}
              >
                {ENGINE_OPTIONS.map((eng) => (
                  <option key={eng} value={eng} disabled={!isEngineCompatibleWithMode(eng, shot.mode)}>
                    {eng}
                  </option>
                ))}
              </select>

              <select
                className="dc-canvas-dock-select"
                title={t('canvasDockAspectLabel')}
                value={shot.videoAspectRatio || '16:9'}
                onChange={(e) => {
                  if (node.refId) void onPatchShot?.(node.refId, { videoAspectRatio: e.target.value })
                }}
              >
                {ASPECT_OPTIONS.map((ar) => (
                  <option key={ar} value={ar}>{ar}</option>
                ))}
              </select>

              <select
                className="dc-canvas-dock-select"
                title={t('canvasDockResLabel')}
                value={shot.videoResolution || '544p'}
                onChange={(e) => {
                  if (node.refId) void onPatchShot?.(node.refId, { videoResolution: e.target.value })
                }}
              >
                {RES_OPTIONS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>

              <select
                className="dc-canvas-dock-select"
                title={t('canvasDockDurationLabel')}
                value={durationSec}
                onChange={(e) => {
                  const sec = Number(e.target.value)
                  if (node.refId && Number.isFinite(sec)) {
                    void onPatchShot?.(node.refId, { durationSec: sec, frames: Math.round(sec * (shot.fps || 24)) + 1 })
                  }
                }}
              >
                {DURATION_OPTIONS.map((d) => (
                  <option key={d} value={d}>{d}s</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {onOpenShot && node.refId && (
                <button
                  type="button"
                  className="btn btn-xs"
                  title={t('canvasDockOpenShot')}
                  onClick={() => onOpenShot(node.refId)}
                >
                  <StudioIcon name="sliders" size={11} />
                </button>
              )}
              <button
                type="button"
                className="dc-canvas-accent-btn"
                data-testid="btn-canvas-dock-run"
                style={ACCENT_OUTLINE_STYLE}
                disabled={busy || isRunning}
                title={t('canvasDockRunTitle')}
                onClick={handleRun}
              >
                <StudioIcon name={isRunning ? 'hourglass' : 'play'} size={11} />
                <span>{t('canvasDockRun')}</span>
              </button>
            </div>
          </>
        ) : node.kind === 'stage3d' ? (
          <>
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('canvasNodeStage3d')}</span>
            {onFanoutStage3d && (
              <button
                type="button"
                className="dc-canvas-accent-btn"
                data-testid="btn-canvas-dock-run"
                style={ACCENT_OUTLINE_STYLE}
                disabled={busy}
                onClick={onFanoutStage3d}
              >
                <StudioIcon name="cube" size={12} />
                <span>{t('canvasDockFanout')}</span>
              </button>
            )}
          </>
        ) : node.kind === 'export' ? (
          <>
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('uxcpCanvasExportMasterLabel')}</span>
            {onPushToTimeline && (
              <button
                type="button"
                className="dc-canvas-accent-btn"
                data-testid="btn-canvas-dock-run"
                style={ACCENT_OUTLINE_STYLE}
                disabled={busy}
                onClick={() => onPushToTimeline('all')}
              >
                <StudioIcon name="rocket" size={12} />
                <span>{t('canvasDockPushTimeline')}</span>
              </button>
            )}
          </>
        ) : node.kind === 'voice' ? (
          <>
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('canvasNodeVoice')}</span>
            <button
              type="button"
              className="dc-canvas-accent-btn"
              data-testid="btn-canvas-dock-run"
              style={ACCENT_OUTLINE_STYLE}
              disabled={busy || !prompt.trim()}
              onClick={handleRun}
            >
              <StudioIcon name="mic" size={12} />
              <span>{t('canvasDockSynthVoice')}</span>
            </button>
          </>
        ) : (
          <>
            <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{node.kind}</span>
            <button
              type="button"
              className="btn btn-xs"
              disabled={busy}
              onClick={() => void flushSave()}
            >
              {t('commonSave')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
