// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StudioIcon } from '../../../components/Icons'
import { buildMediaUrl, type StudioAsset, type StudioCanvasNode, type StudioShot } from '../../studioTypes'
import { tStudio } from '../../../i18nStudio'
import { NODE_KIND_COLORS, resolveMediaCardLayout } from './canvasPortsAndLayout'

export interface CanvasTimelineSummary {
  readyShots: number
  outdatedShots: number
  totalDurationSec: number
}

export interface CanvasRichNodeCardProps {
  node: StudioCanvasNode
  shot?: StudioShot
  asset?: StudioAsset
  isSelected: boolean
  isMultiSelected: boolean
  isRunning: boolean
  isQueued: boolean
  isStale: boolean
  compatState?: 'none' | 'compatible' | 'incompatible'
  thumbMediaPath: string
  thumbMediaType: 'image' | 'video' | 'model3d' | 'other'
  timelineSummary?: CanvasTimelineSummary
  isZh: boolean
  zoom: number
  flowLayout?: boolean
  labels?: Record<string, string>
  onNodeMouseDown: (e: React.MouseEvent<HTMLDivElement>, node: StudioCanvasNode) => void
  onNodeDoubleClick: (e: React.MouseEvent<HTMLDivElement>, nodeId: string) => void
  onNodeContextMenu: (e: React.MouseEvent<HTMLDivElement>, node: StudioCanvasNode) => void
  onPortDragStart: (
    e: React.PointerEvent<HTMLButtonElement>,
    node: StudioCanvasNode,
    direction: 'downstream' | 'upstream'
  ) => void
  onPortMouseEnter?: (nodeId: string, direction: 'downstream' | 'upstream') => void
  onPortMouseLeave?: (nodeId: string, direction: 'downstream' | 'upstream') => void
  onPreviewLightbox: (node: StudioCanvasNode, mediaPath: string, mediaType: 'image' | 'video') => void
  onRunNode: (node: StudioCanvasNode) => void
  onBranchAbNode: (node: StudioCanvasNode, videoEngine?: string) => void
  onDuplicateNode: (node: StudioCanvasNode) => void
  onDeleteNode: (node: StudioCanvasNode) => void
  onFanoutStage3d?: () => void
  onPushToTimeline?: (mode: 'all' | 'outdated') => void
  onSwitchActiveTake?: (shotId: string, takeId: string) => void
  onExtractFrameToNextShot?: (
    node: StudioCanvasNode,
    dataUrl: string,
    timeSec: number,
    videoPath: string
  ) => void
}

const ACCENT_OUTLINE_BTN_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(135deg, color-mix(in srgb, var(--accent) 24%, var(--panel)), color-mix(in srgb, var(--accent) 14%, var(--raised)))',
  border: '1px solid var(--accent)',
  color: 'var(--text)'
}

function getLabel(labels: Record<string, string> | undefined, key: string, fallback: string): string {
  return labels?.[key] || fallback
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0s'
  const s = Math.floor(sec)
  const m = Math.floor(s / 60)
  const rem = sec - m * 60
  if (m > 0) return `${m}:${rem.toFixed(0).padStart(2, '0')}`
  return `${sec.toFixed(1)}s`
}

function defaultKindLabel(kind: string): string {
  const map: Record<string, string> = {
    script: 'Script',
    stage3d: '3D Stage',
    character: 'Character',
    prop: 'Prop',
    scene: 'Scene',
    voice: 'Voice',
    shot: 'Shot',
    subtitle: 'Subtitle',
    export: 'Timeline Hub'
  }
  return map[kind] || kind
}

export const CanvasRichNodeCard = React.memo<CanvasRichNodeCardProps>(
  ({
    node,
    shot,
    asset,
    isSelected,
    isMultiSelected,
    isRunning,
    isQueued,
    isStale,
    compatState = 'none',
    thumbMediaPath,
    thumbMediaType,
    timelineSummary,
    isZh,
    zoom,
    flowLayout = false,
    labels,
    onNodeMouseDown,
    onNodeDoubleClick,
    onNodeContextMenu,
    onPortDragStart,
    onPortMouseEnter,
    onPortMouseLeave,
    onPreviewLightbox,
    onRunNode,
    onBranchAbNode,
    onDuplicateNode,
    onDeleteNode,
    onFanoutStage3d,
    onPushToTimeline,
    onSwitchActiveTake,
    onExtractFrameToNextShot
  }) => {
    const videoRef = useRef<HTMLVideoElement | null>(null)
    const [playing, setPlaying] = useState(false)
    const [muted, setMuted] = useState(true)
    const [videoTime, setVideoTime] = useState(0)
    const [videoDuration, setVideoDuration] = useState(0)
    const [hovered, setHovered] = useState(false)

    useEffect(() => {
      setPlaying(false)
      setVideoTime(0)
      setVideoDuration(0)
    }, [thumbMediaPath])

    const kindMeta = NODE_KIND_COLORS[node.kind] || {
      border: '#64748b',
      badge: 'rgba(100, 116, 139, 0.16)'
    }

    const aspectRaw =
      shot?.videoAspectRatio ||
      (typeof node.data?.aspectRatio === 'string' ? node.data.aspectRatio : undefined)
    const naturalW =
      asset?.width ||
      shot?.width ||
      (typeof node.data?.width === 'number' ? node.data.width : undefined)
    const naturalH =
      asset?.height ||
      shot?.height ||
      (typeof node.data?.height === 'number' ? node.data.height : undefined)

    const layout = resolveMediaCardLayout(node.kind, aspectRaw, naturalW, naturalH)
    const cardWidth = node.width || layout.width
    const cardMinHeight = node.height || layout.cardMinHeight
    const isShot = node.kind === 'shot'
    const isExport = node.kind === 'export'
    const isStage3d = node.kind === 'stage3d'
    const isVoice = node.kind === 'voice'
    const isSubtitle = node.kind === 'subtitle'
    const isScript = node.kind === 'script'
    const hasTake = Boolean(node.data?.hasTake || (shot && shot.takes.length > 0))
    const canPreview =
      Boolean(thumbMediaPath) && (thumbMediaType === 'image' || thumbMediaType === 'video')
    const showActions = (isSelected && !isMultiSelected) || hovered
    const actionsScale = 1 / Math.max(0.55, Math.min(1.4, zoom || 1))

    const kindKey = `nodeKind${node.kind.charAt(0).toUpperCase()}${node.kind.slice(1)}`
    const kindLabel = getLabel(labels, kindKey, defaultKindLabel(node.kind))

    const dialogue =
      shot?.dialogue || (typeof node.data?.dialogue === 'string' ? node.data.dialogue : '')
    const promptPreview =
      shot?.prompt ||
      (typeof node.data?.prompt === 'string' ? node.data.prompt : '') ||
      (typeof node.data?.text === 'string' ? node.data.text : '') ||
      ''
    const voiceDurationSec =
      asset?.duration || (typeof node.data?.duration === 'number' ? node.data.duration : 0)
    const stage3dCameras = Number(node.data?.cameraCount ?? node.data?.cameras ?? 0)
    const stage3dActors = Number(node.data?.actorCount ?? node.data?.actors ?? 0)

    const toggleVideoPlay = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      const el = videoRef.current
      if (!el) return
      if (el.paused) {
        void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
      } else {
        el.pause()
        setPlaying(false)
      }
    }, [])

    const toggleVideoMute = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      const el = videoRef.current
      const next = !muted
      setMuted(next)
      if (el) el.muted = next
    }, [muted])

    const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
      e.stopPropagation()
      const nextTime = Number(e.target.value)
      setVideoTime(nextTime)
      if (videoRef.current) {
        videoRef.current.currentTime = nextTime
      }
    }, [])

    const handleExtractFrame = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      if (!onExtractFrameToNextShot || !thumbMediaPath) return
      const el = videoRef.current
      let dataUrl = ''
      if (el && el.videoWidth > 0 && el.videoHeight > 0) {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = el.videoWidth
          canvas.height = el.videoHeight
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
            dataUrl = canvas.toDataURL('image/png')
          }
        } catch {
          dataUrl = ''
        }
      }
      onExtractFrameToNextShot(node, dataUrl, videoTime, thumbMediaPath)
    }, [node, onExtractFrameToNextShot, thumbMediaPath, videoTime])

    const takes = isShot && shot?.takes ? shot.takes : []
    const activeTakeIdx = takes.length > 0
      ? Math.max(0, takes.findIndex((tk) => tk.id === shot?.activeTakeId))
      : 0
    const isAltBranch = Boolean(node.data?.isAltBranch || node.data?.branch === 'B' || /\[B\]\s*$/.test(node.label || ''))

    const borderColor = isRunning
      ? 'var(--accent)'
      : isSelected || isMultiSelected
        ? 'var(--accent)'
        : isStale
          ? '#f59e0b'
          : compatState === 'compatible'
            ? '#38bdf8'
            : kindMeta.border

    const classNames = [
      'canvas-node-card',
      'dc-canvas-rich-card',
      isSelected ? 'selected' : '',
      isMultiSelected ? 'is-multi-selected' : '',
      isRunning ? 'is-running' : '',
      isQueued ? 'is-queued' : '',
      isStale ? 'is-stale' : '',
      compatState === 'compatible' ? 'is-compat-ok' : '',
      compatState === 'incompatible' ? 'is-compat-dim' : ''
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <div
        data-testid={`canvas-node-${node.kind}`}
        data-node-id={node.id}
        className={classNames}
        style={{
          position: flowLayout ? 'relative' : undefined,
          left: flowLayout ? 0 : node.x,
          top: flowLayout ? 0 : node.y,
          width: cardWidth,
          minHeight: cardMinHeight,
          borderColor
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onMouseDown={(e) => onNodeMouseDown(e, node)}
        onDoubleClick={(e) => onNodeDoubleClick(e, node.id)}
        onContextMenu={(e) => onNodeContextMenu(e, node)}
      >
        {/* Floating Screen-Scale Node Actions Toolbar */}
        {showActions && (
          <div
            className="dc-canvas-node-actions"
            data-testid={`canvas-node-actions-${node.id}`}
            style={{
              transform: `translateX(-50%) scale(${actionsScale.toFixed(3)})`,
              transformOrigin: '50% 100%'
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {canPreview && (
              <button
                type="button"
                className="dc-canvas-node-action-btn"
                title={getLabel(labels, 'actionPreview', 'Preview')}
                onClick={(e) => {
                  e.stopPropagation()
                  if (thumbMediaType === 'image' || thumbMediaType === 'video') {
                    onPreviewLightbox(node, thumbMediaPath, thumbMediaType)
                  }
                }}
              >
                <StudioIcon name="expand" size={12} />
              </button>
            )}
            {isShot && (
              <button
                type="button"
                className="dc-canvas-node-action-btn"
                data-testid={`canvas-node-run-${node.id}`}
                title={getLabel(labels, 'actionRun', 'Run')}
                onClick={(e) => {
                  e.stopPropagation()
                  onRunNode(node)
                }}
              >
                <StudioIcon name="play" size={12} />
              </button>
            )}
            <button
              type="button"
              className="dc-canvas-node-action-btn"
              title={getLabel(labels, 'actionBranchAb', 'A/B Branch')}
              onClick={(e) => {
                e.stopPropagation()
                onBranchAbNode(node)
              }}
            >
              <StudioIcon name="gitBranch" size={12} />
            </button>
            {isShot && (
              <select
                className="dc-canvas-ab-engine-select nodrag"
                data-testid={`canvas-node-ab-engine-${node.id}`}
                title={tStudio(isZh ? 'zh-CN' : 'en', 'cvAbEnginePlaceholder')}
                aria-label={tStudio(isZh ? 'zh-CN' : 'en', 'cvAbEnginePlaceholder')}
                value=""
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const v = e.target.value
                  if (v) onBranchAbNode(node, v)
                }}
              >
                <option value="">{tStudio(isZh ? 'zh-CN' : 'en', 'cvAbEnginePlaceholder')}</option>
                <option value="fasth3_omniref">FastH3</option>
                <option value="h3_fl2va">H3 FL2VA</option>
                <option value="pi_h3_1_5_4step">Pi-H3 4-step</option>
                <option value="lightx2v_turbo">LightX2V</option>
              </select>
            )}
            <button
              type="button"
              className="dc-canvas-node-action-btn"
              title={getLabel(labels, 'actionDuplicate', 'Duplicate (Ctrl+D)')}
              onClick={(e) => {
                e.stopPropagation()
                onDuplicateNode(node)
              }}
            >
              <StudioIcon name="copy" size={12} />
            </button>
            {node.id !== 'node_export_master' && (
              <button
                type="button"
                className="dc-canvas-node-action-btn is-danger"
                title={getLabel(labels, 'actionDelete', 'Delete (Del)')}
                onClick={(e) => {
                  e.stopPropagation()
                  onDeleteNode(node)
                }}
              >
                <StudioIcon name="trash" size={12} />
              </button>
            )}
          </div>
        )}

        {/* Semantic Input / Output Ports */}
        {!isScript && (
          <button
            type="button"
            className="canvas-port canvas-port-in dc-canvas-port"
            data-testid={`canvas-port-in-${node.id}`}
            title={getLabel(labels, 'portInTitle', 'Drag or click to connect upstream')}
            onPointerDown={(e) => {
              e.stopPropagation()
              onPortDragStart(e, node, 'upstream')
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => onPortMouseEnter?.(node.id, 'upstream')}
            onMouseLeave={() => onPortMouseLeave?.(node.id, 'upstream')}
          />
        )}
        {!isExport && (
          <button
            type="button"
            className="canvas-port canvas-port-out dc-canvas-port"
            data-testid={`canvas-port-out-${node.id}`}
            title={getLabel(labels, 'portOutTitle', 'Drag or click to connect downstream')}
            onPointerDown={(e) => {
              e.stopPropagation()
              onPortDragStart(e, node, 'downstream')
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => onPortMouseEnter?.(node.id, 'downstream')}
            onMouseLeave={() => onPortMouseLeave?.(node.id, 'downstream')}
          />
        )}

        {/* Header Row */}
        <div className="canvas-node-head dc-canvas-card-head">
          <span
            className="canvas-node-badge"
            style={{ background: kindMeta.badge, color: kindMeta.border }}
          >
            {kindLabel}
          </span>
          <div className="dc-canvas-card-status-group">
            {isRunning && (
              <span className="dc-canvas-badge dc-canvas-badge-running">
                {getLabel(labels, 'statusRunning', 'Running')}
              </span>
            )}
            {!isRunning && isQueued && (
              <span className="dc-canvas-badge dc-canvas-badge-queued">
                {getLabel(labels, 'statusQueued', 'Queued')}
              </span>
            )}
            {isStale && (
              <span className="dc-canvas-badge dc-canvas-badge-stale">
                {getLabel(labels, 'statusStale', 'Stale')}
              </span>
            )}
            {isAltBranch && (
              <span className="dc-canvas-badge dc-canvas-badge-branch" data-testid={`canvas-branch-badge-${node.id}`}>
                {getLabel(labels, 'altBranchBadge', 'A/B')}
              </span>
            )}
            {isShot && !isRunning && !isQueued && !isStale && (
              <span
                className="dc-canvas-status-text"
                style={{ color: hasTake ? 'var(--green)' : 'var(--text-faint)' }}
              >
                {hasTake
                  ? getLabel(labels, 'statusRendered', 'Rendered')
                  : getLabel(labels, 'statusPending', 'Pending')}
              </span>
            )}
          </div>
        </div>

        {/* Rich Aspect-Aware Media Stage */}
        {thumbMediaPath && thumbMediaType === 'image' && (
          <div
            className="canvas-node-thumb-wrap dc-canvas-media-stage"
            style={{ height: layout.stageHeight, minHeight: 0, flexShrink: 0 }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              onPreviewLightbox(node, thumbMediaPath, 'image')
            }}
          >
            <img
              src={buildMediaUrl(thumbMediaPath)}
              alt={node.label}
              loading="lazy"
              draggable={false}
              className="canvas-node-thumb"
            />
          </div>
        )}

        {thumbMediaPath && thumbMediaType === 'video' && (
          <div
            className="canvas-node-thumb-wrap dc-canvas-media-stage dc-canvas-video-stage"
            style={{ height: layout.stageHeight, minHeight: 0, flexShrink: 0 }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              onPreviewLightbox(node, thumbMediaPath, 'video')
            }}
          >
            <video
              ref={videoRef}
              src={buildMediaUrl(thumbMediaPath)}
              muted={muted}
              playsInline
              preload="metadata"
              crossOrigin="anonymous"
              className="canvas-node-thumb"
              onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime || 0)}
              onEnded={() => setPlaying(false)}
            />
            {takes.length >= 2 && shot && onSwitchActiveTake && (
              <div
                className="dc-canvas-take-switcher"
                data-testid={`canvas-take-switcher-${node.id}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="dc-canvas-take-btn"
                  data-testid={`btn-canvas-take-prev-${node.id}`}
                  title={getLabel(labels, 'takePrev', 'Previous take')}
                  onClick={() => {
                    const nextIdx = (activeTakeIdx - 1 + takes.length) % takes.length
                    onSwitchActiveTake(shot.id, takes[nextIdx].id)
                  }}
                >
                  ‹
                </button>
                <span className="dc-canvas-take-label">
                  {activeTakeIdx + 1}/{takes.length}
                </span>
                <button
                  type="button"
                  className="dc-canvas-take-btn"
                  data-testid={`btn-canvas-take-next-${node.id}`}
                  title={getLabel(labels, 'takeNext', 'Next take')}
                  onClick={() => {
                    const nextIdx = (activeTakeIdx + 1) % takes.length
                    onSwitchActiveTake(shot.id, takes[nextIdx].id)
                  }}
                >
                  ›
                </button>
              </div>
            )}
            <div
              className="dc-canvas-video-hud"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="dc-canvas-hud-btn"
                title={
                  playing
                    ? getLabel(labels, 'pauseVideo', 'Pause')
                    : getLabel(labels, 'playVideo', 'Play')
                }
                onClick={toggleVideoPlay}
              >
                <StudioIcon name={playing ? 'pause' : 'play'} size={11} />
              </button>
              <input
                type="range"
                className="dc-canvas-hud-scrub"
                min={0}
                max={videoDuration > 0 ? videoDuration : 1}
                step={0.05}
                value={Math.min(videoTime, videoDuration > 0 ? videoDuration : 1)}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={handleScrub}
              />
              <span className="dc-canvas-hud-time">
                {formatSec(videoTime)}
              </span>
              <button
                type="button"
                className="dc-canvas-hud-btn"
                title={
                  muted
                    ? getLabel(labels, 'unmuteVideo', 'Unmute')
                    : getLabel(labels, 'muteVideo', 'Mute')
                }
                onClick={toggleVideoMute}
              >
                <StudioIcon name={muted ? 'volumeMute' : 'volume'} size={11} />
              </button>
              {onExtractFrameToNextShot && (
                <button
                  type="button"
                  className="dc-canvas-hud-btn"
                  data-testid={`btn-canvas-extract-frame-${node.id}`}
                  title={getLabel(labels, 'extractFrame', 'Extract frame to next shot')}
                  onClick={handleExtractFrame}
                >
                  <StudioIcon name="camera" size={11} />
                </button>
              )}
            </div>
          </div>
        )}

        {thumbMediaPath && thumbMediaType === 'model3d' && (
          <div
            className="canvas-node-thumb-wrap canvas-node-thumb-3d"
            data-testid="canvas-node-3d-badge"
            style={{ height: Math.min(110, layout.stageHeight) }}
          >
            <span
              className="canvas-node-3d-tag"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <StudioIcon name="cube" size={12} />
              {getLabel(labels, 'badge3dGlb', '3D GLB')}
            </span>
            <span className="canvas-node-3d-name">{thumbMediaPath.split(/[\\/]/).pop()}</span>
          </div>
        )}

        {/* Title */}
        <div
          className="canvas-node-title"
          title={
            node.id === 'node_export_master' && (!node.label || /ffmpeg|DirectCut\s*\.room/i.test(node.label))
              ? getLabel(labels, 'timelineHubTitle', 'DirectCut Timeline')
              : node.id === 'node_subtitle_track' && (!node.label || /cues\)/i.test(node.label))
                ? `${getLabel(labels, 'nodeKindSubtitle', 'Subtitle')} (${String(node.data?.cueCount ?? 0)})`
                : node.label
          }
        >
          {node.id === 'node_export_master' && (!node.label || /ffmpeg|DirectCut\s*\.room/i.test(node.label))
            ? getLabel(labels, 'timelineHubTitle', 'DirectCut Timeline')
            : node.id === 'node_subtitle_track' && (!node.label || /cues\)/i.test(node.label))
              ? `${getLabel(labels, 'nodeKindSubtitle', 'Subtitle')} (${String(node.data?.cueCount ?? 0)})`
              : node.label}
        </div>

        {/* Kind-specific body */}
        {isShot && (
          <div className="canvas-node-meta">
            {String(shot?.mode || node.data?.mode || 't2va').toUpperCase()}
            {aspectRaw ? ` · ${aspectRaw}` : ''}
            {` · ${String(shot?.frames ?? node.data?.frames ?? 56)}f`}
            {shot?.videoEngine && shot.videoEngine !== 'auto' ? ` · ${shot.videoEngine}` : ''}
          </div>
        )}

        {isShot && shot && takes.length >= 2 && onSwitchActiveTake && (
          <div
            className="dc-canvas-take-pills nodrag"
            data-testid={`canvas-take-pills-${node.id}`}
            title={tStudio(isZh ? 'zh-CN' : 'en', 'cvTakePillsTitle')}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {takes.slice(0, 8).map((tk, idx) => (
              <button
                key={tk.id || `take_${idx}`}
                type="button"
                className={`dc-canvas-take-pill ${idx === activeTakeIdx ? 'is-active' : ''}`}
                data-testid="canvas-take-pill"
                data-take-id={tk.id}
                data-index={idx}
                aria-pressed={idx === activeTakeIdx}
                title={`${tk.tier || 'draft'}${tk.wallSec > 0 ? ` · ${tk.wallSec.toFixed(1)}s` : ''}`}
                onClick={() => onSwitchActiveTake(shot.id, tk.id)}
              >
                #{idx + 1}
              </button>
            ))}
          </div>
        )}

        {(isScript || isSubtitle) && promptPreview && (
          <div className="canvas-node-dialogue" title={promptPreview}>
            {promptPreview}
          </div>
        )}

        {isShot && dialogue && (
          <div className="canvas-node-dialogue" title={dialogue}>
            {dialogue}
          </div>
        )}

        {isVoice && (
          <div className="dc-canvas-voice-row">
            <StudioIcon name="waves" size={13} />
            <span className="canvas-node-meta">{formatSec(voiceDurationSec)}</span>
          </div>
        )}

        {isStage3d && (
          <div className="dc-canvas-stage3d-hub">
            <div className="canvas-node-meta">
              {getLabel(labels, 'stage3dCamerasLabel', 'Cameras')}: {stage3dCameras} ·{' '}
              {getLabel(labels, 'stage3dActorsLabel', 'Actors')}: {stage3dActors}
            </div>
            <button
              type="button"
              className="btn btn-xs dc-canvas-hub-btn"
              data-testid="btn-canvas-stage3d-fanout"
              style={ACCENT_OUTLINE_BTN_STYLE}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onFanoutStage3d?.()
              }}
            >
              <StudioIcon name="camera" size={12} />
              <span>{getLabel(labels, 'stage3dFanoutBtn', 'Fanout Cameras to Shots')}</span>
            </button>
          </div>
        )}

        {isExport && (
          <div className="dc-canvas-export-hub">
            <div className="dc-canvas-export-title">
              {getLabel(labels, 'timelineHubTitle', 'DirectCut Timeline Hub')}
            </div>
            <div className="dc-canvas-export-metrics">
              <span>
                {getLabel(labels, 'timelineReadyLabel', 'Ready')}:{' '}
                <b>{timelineSummary?.readyShots ?? 0}</b>
              </span>
              {(timelineSummary?.outdatedShots ?? 0) > 0 && (
                <span className="dc-canvas-export-outdated">
                  {getLabel(labels, 'timelineOutdatedLabel', 'Outdated')}:{' '}
                  <b>{timelineSummary?.outdatedShots ?? 0}</b>
                </span>
              )}
              <span>{formatSec(timelineSummary?.totalDurationSec ?? 0)}</span>
            </div>
            <div className="dc-canvas-export-actions">
              <button
                type="button"
                className="btn btn-xs dc-canvas-hub-btn"
                data-testid="btn-canvas-push-timeline"
                style={ACCENT_OUTLINE_BTN_STYLE}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onPushToTimeline?.('all')
                }}
              >
                <StudioIcon name="rocket" size={12} />
                <span>{getLabel(labels, 'timelinePushBtn', 'Push to Timeline')}</span>
              </button>
              {(timelineSummary?.outdatedShots ?? 0) > 0 && (
                <button
                  type="button"
                  className="btn btn-xs dc-canvas-hub-btn"
                  data-testid="btn-canvas-sync-outdated"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onPushToTimeline?.('outdated')
                  }}
                >
                  <StudioIcon name="refresh" size={12} />
                  <span>{getLabel(labels, 'timelineSyncOutdatedBtn', 'Sync Outdated')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }
)

CanvasRichNodeCard.displayName = 'CanvasRichNodeCard'
