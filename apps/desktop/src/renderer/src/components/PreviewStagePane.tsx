// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useMemo, useRef, useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import type { Clip } from '../types/project'
import { useShowPerfInfo } from '../utils/uiPrefs'
import { PauseIcon, PlayIcon } from './Icons'
import { ViewerAspectPicker } from './ViewerAspectPicker'
import { ViewerOverlay, type ActiveCanvasCaption, type SafeZoneRect, type SlipPreviewState } from './ViewerOverlay'

export type ViewerZoomMode = 'fit' | 0.25 | 0.5 | 1 | 2

export interface SourcePreviewBadge {
  kind: 'source' | 'trim'
  label: string
}

export interface AudioMeterReadings {
  peakL: number
  peakR: number
  dbL: number
  dbR: number
  peakHoldDbL: number
  peakHoldDbR: number
  clipped: boolean
}

const METER_SEGMENTS = 16
const METER_MIN_DB = -60

export function linearToDbfs(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 1e-5) return -96
  return Math.max(-96, Math.min(6, 20 * Math.log10(linear)))
}

/**
 * 零 React 重渲染：直接把真实 -60..0 dBFS 分段 LED 立体声电平表绘制到小型 Canvas 上。
 * 无信号或设备不可用时严格绘制全灭状态，严禁输出假电平。
 */
export function drawLedAudioMeter(canvas: HTMLCanvasElement | null, r: AudioMeterReadings): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)

  const padX = 2
  const padY = 2
  const gapY = 3
  const rowH = Math.max(4, Math.floor((h - padY * 2 - gapY) / 2))
  const segGap = 1.5
  const segW = (w - padX * 2 - segGap * (METER_SEGMENTS - 1)) / METER_SEGMENTS

  const dbToNorm = (db: number): number => {
    if (!Number.isFinite(db) || db <= METER_MIN_DB) return 0
    return Math.max(0, Math.min(1, (db - METER_MIN_DB) / (0 - METER_MIN_DB)))
  }

  const channels = [
    { db: r.dbL, holdDb: r.peakHoldDbL, y: padY },
    { db: r.dbR, holdDb: r.peakHoldDbR, y: padY + rowH + gapY }
  ]

  for (const ch of channels) {
    const norm = dbToNorm(ch.db)
    const litCount = Math.round(norm * METER_SEGMENTS)
    const holdNorm = dbToNorm(ch.holdDb)
    const holdIdx = holdNorm > 0.01 ? Math.min(METER_SEGMENTS - 1, Math.floor(holdNorm * METER_SEGMENTS)) : -1

    for (let i = 0; i < METER_SEGMENTS; i++) {
      const segDb = METER_MIN_DB + ((i + 1) / METER_SEGMENTS) * (0 - METER_MIN_DB)
      const x = padX + i * (segW + segGap)
      const isLit = i < litCount
      const isHold = i === holdIdx

      let activeColor = '#2fd675'
      let dimColor = 'rgba(47, 214, 117, 0.14)'
      if (segDb > -3) {
        activeColor = '#ff3b30'
        dimColor = 'rgba(255, 59, 48, 0.16)'
      } else if (segDb > -12) {
        activeColor = '#f5c542'
        dimColor = 'rgba(245, 197, 66, 0.15)'
      }

      ctx.fillStyle = isLit ? activeColor : dimColor
      ctx.fillRect(x, ch.y, segW, rowH)

      if (isHold && !isLit) {
        ctx.fillStyle = segDb > -3 ? '#ff5449' : '#f2f2f5'
        ctx.fillRect(x, ch.y, segW, rowH)
      }
    }
  }
}

export function parseTimecodeInput(raw: string, fps: number): number | null {
  const s = raw.trim()
  if (!s) return null
  if (/^\d+(\.\d+)?$/.test(s)) {
    const v = Number(s)
    return Number.isFinite(v) && v >= 0 ? v : null
  }
  const parts = s.split(/[:;]/).map((p) => Number(p))
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null
  const safeFps = Math.max(1, fps || 30)
  if (parts.length === 4) {
    const [h, m, sec, f] = parts
    return h * 3600 + m * 60 + sec + f / safeFps
  }
  if (parts.length === 3) {
    const [m, sec, f] = parts
    return m * 60 + sec + f / safeFps
  }
  if (parts.length === 2) {
    const [m, sec] = parts
    return m * 60 + sec
  }
  return null
}

interface PreviewStagePaneProps {
  language: AppLanguage
  projectWidth: number
  projectHeight: number
  projectFps: number
  onChangeAspect?: (width: number, height: number) => void
  totalDurationFormatted: string
  renderWidth: number
  renderHeight: number
  viewerCssSize: { w: number; h: number }
  selectedClip: Clip | null
  showGuides: boolean
  showSafeZones?: boolean
  safeZones?: SafeZoneRect[]
  slipPreview?: SlipPreviewState | null
  activeCaption?: ActiveCanvasCaption | null
  interactiveMattePickMode?: boolean
  interactiveMattePositive?: boolean
  playheadRef?: React.MutableRefObject<number>
  playheadSec?: number
  onInteractiveMattePositiveChange?: (positive: boolean) => void
  onExitInteractiveMattePickMode?: () => void
  overlayEnabled: boolean
  isPlaying: boolean
  isLooping: boolean
  fullscreenViewer: boolean
  isTimelineEmpty: boolean
  sourcePreviewBadge: SourcePreviewBadge | null
  shuttleRate: number
  renderBackend?: 'webgl2-pbo' | 'webgl2' | '2d'
  preloadHit?: boolean
  transportMode?: string
  composeMs?: number | null
  viewerStageRef: React.RefObject<HTMLDivElement | null>
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>
  tcDomRef: React.RefObject<HTMLSpanElement | null>
  meterCanvasRef: React.RefObject<HTMLCanvasElement | null>
  meterDbRef: React.RefObject<HTMLSpanElement | null>
  meterClipRef: React.RefObject<HTMLSpanElement | null>
  onResetMeterClip: () => void
  onToggleGuides: () => void
  onToggleSafeZones?: () => void
  onPlaceTextInSafeZone?: () => void
  onQuickUpdateCaptionText?: (timeSec: number, nextText: string, commit?: boolean) => void
  onQuickSelectCaptionPreset?: (presetId: string) => void
  onAvoidFaceSafeZone?: () => void
  onToggleOverlay: () => void
  onToggleFullscreen: () => void
  onToggleLoop: () => void
  onTogglePlayback: () => void
  onPrevEdit: () => void
  onNextEdit: () => void
  onStepFrame: (deltaFrames: number) => void
  onSeek: (sec: number) => void
  onOpenImport: () => void
  onOpenCases: () => void
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const PreviewStagePane: React.FC<PreviewStagePaneProps> = React.memo(({
  language,
  projectWidth,
  projectHeight,
  projectFps,
  onChangeAspect,
  totalDurationFormatted,
  renderWidth,
  renderHeight,
  viewerCssSize,
  selectedClip,
  showGuides,
  showSafeZones = false,
  safeZones,
  slipPreview = null,
  activeCaption = null,
  interactiveMattePickMode = false,
  interactiveMattePositive = true,
  playheadRef,
  playheadSec,
  onInteractiveMattePositiveChange,
  onExitInteractiveMattePickMode,
  overlayEnabled,
  isPlaying,
  isLooping,
  fullscreenViewer,
  isTimelineEmpty,
  sourcePreviewBadge,
  shuttleRate,
  renderBackend = '2d',
  preloadHit = false,
  transportMode,
  composeMs = null,
  viewerStageRef,
  previewCanvasRef,
  tcDomRef,
  meterCanvasRef,
  meterDbRef,
  meterClipRef,
  onResetMeterClip,
  onToggleGuides,
  onToggleSafeZones,
  onPlaceTextInSafeZone,
  onQuickUpdateCaptionText,
  onQuickSelectCaptionPreset,
  onAvoidFaceSafeZone,
  onToggleOverlay,
  onToggleFullscreen,
  onToggleLoop,
  onTogglePlayback,
  onPrevEdit,
  onNextEdit,
  onStepFrame,
  onSeek,
  onOpenImport,
  onOpenCases,
  onUpdateClipLive,
  onCommit
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const showPerfInfo = useShowPerfInfo()
  const [zoomMode, setZoomMode] = useState<ViewerZoomMode>('fit')
  const [editingTc, setEditingTc] = useState(false)
  const [tcDraft, setTcDraft] = useState('')
  const tcInputRef = useRef<HTMLInputElement>(null)

  const displaySize = useMemo(() => {
    if (zoomMode === 'fit') return viewerCssSize
    return {
      w: Math.max(120, Math.round((projectWidth || 1920) * zoomMode)),
      h: Math.max(80, Math.round((projectHeight || 1080) * zoomMode))
    }
  }, [zoomMode, viewerCssSize, projectWidth, projectHeight])

  const beginEditTimecode = (): void => {
    const cur = tcDomRef.current?.textContent?.trim() || '00:00:00:00'
    setTcDraft(cur)
    setEditingTc(true)
    window.setTimeout(() => {
      tcInputRef.current?.focus()
      tcInputRef.current?.select()
    }, 0)
  }

  const commitTimecode = (): void => {
    setEditingTc(false)
    const parsed = parseTimecodeInput(tcDraft, projectFps)
    if (parsed !== null) onSeek(parsed)
  }

  return (
    <main
      className={`preview-pane ${fullscreenViewer ? 'preview-fullscreen' : ''}`}
      data-swarm-zone="preview"
      data-shortcut-surface="viewer"
    >
      <div className="dc-viewer-topbar" data-testid="viewer-topbar">
        <span className="dc-viewer-topbar-title">{language === 'zh-CN' ? '播放器' : 'Player'}</span>
        <div className="dc-viewer-topbar-controls">
          <select
            className="viewer-zoom-select mono"
            value={String(zoomMode)}
            onChange={(e) => {
              const v = e.target.value
              setZoomMode(v === 'fit' ? 'fit' : (Number(v) as ViewerZoomMode))
            }}
            title="Preview Zoom"
          >
            <option value="fit">{wb.viewerZoomFit}</option>
            <option value="0.25">25%</option>
            <option value="0.5">50%</option>
            <option value="1">100%</option>
            <option value="2">200%</option>
          </select>
          <button
            type="button"
            className={`tool-btn dc-viewer-ctrl-btn ${showGuides ? 'active' : ''}`}
            onClick={onToggleGuides}
            title={ex.guidesBtn}
          >
            ⊞ {ex.guidesBtn}
          </button>
          {onToggleSafeZones && (
            <button
              type="button"
              className={`tool-btn dc-viewer-ctrl-btn ${showSafeZones ? 'active' : ''}`}
              onClick={onToggleSafeZones}
              title={language === 'zh-CN' ? '18×32 人脸避让安全区绿框' : '18×32 Face-Safe Zone Overlay'}
            >
              ⬚ {language === 'zh-CN' ? '安全区' : 'Safe'}
            </button>
          )}
          <button
            type="button"
            className={`tool-btn dc-viewer-ctrl-btn ${overlayEnabled ? 'active' : ''}`}
            onClick={onToggleOverlay}
            title={ex.overlayBtn}
          >
            ✥ {ex.overlayBtn}
          </button>
        </div>
      </div>

      <div
        ref={viewerStageRef}
        className={`viewer-stage ${zoomMode !== 'fit' ? 'viewer-stage-zoomed' : ''}`}
      >

        <div
          className="viewer-canvas-wrap"
          data-magic-anchor="viewer"
          style={{ width: displaySize.w, height: displaySize.h }}
        >
          <canvas
            ref={previewCanvasRef}
            data-testid="preview-canvas"
            width={renderWidth}
            height={renderHeight}
            className="viewer-frame"
            style={{ width: displaySize.w, height: displaySize.h }}
          />
          {sourcePreviewBadge && (
            <div className={`viewer-source-badge viewer-source-badge-${sourcePreviewBadge.kind}`}>
              <span className="mono" style={{ fontWeight: 700 }}>
                {sourcePreviewBadge.kind === 'trim' ? wb.viewerTrimPreview : wb.viewerSourcePreview}
              </span>
              <span className="viewer-source-badge-name">{sourcePreviewBadge.label}</span>
            </div>
          )}
          {isTimelineEmpty && !sourcePreviewBadge && (
            <div className="viewer-empty-card">
              <div className="viewer-empty-title">{wb.viewerEmptyTitle}</div>
              <div className="viewer-empty-sub">{wb.viewerEmptySub}</div>
              <div className="viewer-empty-actions">
                <button type="button" className="pill-btn" onClick={onOpenImport}>
                  {tr.importBtn.trim().startsWith('+') ? tr.importBtn : `+ ${tr.importBtn}`}
                </button>
                <button type="button" className="pill-btn" onClick={onOpenCases}>
                  ✦ {tr.casesBtn}
                </button>
              </div>
            </div>
          )}
          <ViewerOverlay
            width={displaySize.w}
            height={displaySize.h}
            language={language}
            selectedClip={selectedClip}
            showGuides={showGuides}
            showSafeZones={showSafeZones}
            safeZones={safeZones}
            slipPreview={slipPreview}
            activeCaption={activeCaption}
            interactiveMattePickMode={interactiveMattePickMode && !sourcePreviewBadge && !fullscreenViewer}
            interactiveMattePositive={interactiveMattePositive}
            playheadRef={playheadRef}
            playheadSec={playheadSec}
            onInteractiveMattePositiveChange={onInteractiveMattePositiveChange}
            onExitInteractiveMattePickMode={onExitInteractiveMattePickMode}
            overlayEnabled={overlayEnabled && !sourcePreviewBadge && !fullscreenViewer}
            onQuickUpdateCaptionText={onQuickUpdateCaptionText}
            onQuickSelectCaptionPreset={onQuickSelectCaptionPreset}
            onAvoidFaceSafeZone={onAvoidFaceSafeZone}
            onPlaceTextInSafeZone={onPlaceTextInSafeZone}
            onUpdateClipLive={onUpdateClipLive}
            onCommit={onCommit}
            labels={{
              guides: ex.guidesBtn,
              overlay: ex.overlayBtn,
              maskMode: ex.overlayMask,
              transformMode: ex.overlayTransform,
              resetHint: tr.reset
            }}
          />
        </div>
      </div>

      <div className={`transport-bar dc-transport ${fullscreenViewer ? 'transport-bar-fs' : ''}`}>
        <div className="transport-tc-group">
          {editingTc ? (
            <input
              ref={tcInputRef}
              type="text"
              className="timecode-input mono"
              value={tcDraft}
              onChange={(e) => setTcDraft(e.target.value)}
              onBlur={commitTimecode}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitTimecode()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditingTc(false)
                }
              }}
            />
          ) : (
            <span
              ref={tcDomRef}
              className="timecode-main timecode-clickable mono"
              title={wb.viewerTimecodeHint}
              onClick={beginEditTimecode}
            >
              00:00:00:00
            </span>
          )}
          <span className="timecode-total mono">/ {totalDurationFormatted}</span>
          {shuttleRate !== 0 && shuttleRate !== 1 && (
            <span className="shuttle-badge mono">{shuttleRate}×</span>
          )}
        </div>

        <div className="transport-controls-center">
          <button
            type="button"
            className="transport-step-btn"
            onClick={onPrevEdit}
            title={wb.viewerPrevEdit}
          >
            ⏮
          </button>
          <button
            type="button"
            className="transport-step-btn"
            onClick={() => onStepFrame(-1)}
            title={wb.viewerPrevFrame}
          >
            ‹
          </button>
          <button
            type="button"
            data-testid="play-pause-btn"
            className="play-btn"
            onClick={onTogglePlayback}
            title={`${ex.scPlayPause} (Space)`}
          >
            {isPlaying ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button
            type="button"
            className="transport-step-btn"
            onClick={() => onStepFrame(1)}
            title={wb.viewerNextFrame}
          >
            ›
          </button>
          <button
            type="button"
            className="transport-step-btn"
            onClick={onNextEdit}
            title={wb.viewerNextEdit}
          >
            ⏭
          </button>
          <button
            type="button"
            className={`transport-step-btn ${isLooping ? 'active' : ''}`}
            onClick={onToggleLoop}
            title={wb.viewerLoop}
          >
            ↻
          </button>
        </div>

        <div className="transport-right-group">
          {onChangeAspect && (
            <ViewerAspectPicker
              language={language}
              width={projectWidth}
              height={projectHeight}
              onSelectAspect={onChangeAspect}
            />
          )}
          <button
            type="button"
            data-testid="viewer-fullscreen-btn"
            className={`transport-step-btn ${fullscreenViewer ? 'active' : ''}`}
            onClick={onToggleFullscreen}
            title={fullscreenViewer ? wb.viewerExitFullscreen : wb.viewerFullscreen}
          >
            {fullscreenViewer ? '✕' : '⛶'}
          </button>
          <div
            className="led-meter-box"
            title="Master L/R Peak Meter (-60..0 dBFS, click to clear peak hold)"
            onClick={onResetMeterClip}
          >
            <canvas ref={meterCanvasRef} width={96} height={18} className="led-meter-canvas" />
            <span ref={meterDbRef} className="led-meter-db mono">-∞</span>
            <span ref={meterClipRef} className="led-meter-clip mono" data-clipped="0">
              {wb.viewerClipped}
            </span>
          </div>
          <span
            data-testid="preview-transport-badge"
            data-render-backend={renderBackend}
            data-transport-mode={transportMode || ''}
            data-perf-visible={showPerfInfo ? '1' : '0'}
            aria-hidden={showPerfInfo ? undefined : true}
            className={`tool-btn mono transport-res-badge ${renderBackend !== '2d' ? 'active' : ''}${
              showPerfInfo ? '' : ' dc-perf-hidden'
            }`}
            title={
              `${renderWidth}×${renderHeight} · ${
                renderBackend === 'webgl2-pbo'
                  ? 'WebGL2 Dual-PBO async DMA upload'
                  : renderBackend === 'webgl2'
                    ? 'WebGL2 GPU direct texture upload'
                    : 'Canvas 2D fallback'
              }${transportMode ? ` · ${transportMode}` : ''}${
                typeof composeMs === 'number' ? ` · ${composeMs.toFixed(1)}ms` : ''
              }${preloadHit ? ' · Dual-Preload Cut Hit' : ''}`
            }
          >
            {renderBackend === 'webgl2-pbo' ? 'WebGL2-PBO' : renderBackend === 'webgl2' ? 'WebGL2' : '2D'}
            {typeof composeMs === 'number' && composeMs >= 0 ? ` · ${composeMs.toFixed(1)}ms` : ''}
            {preloadHit ? ' · ⚡' : ''} · {projectWidth}×{projectHeight}
          </span>
        </div>
      </div>
    </main>
  )
})

PreviewStagePane.displayName = 'PreviewStagePane'
