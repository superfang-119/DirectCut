// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useState } from 'react'
import { buildMediaUrl, isVideoPath, type LivePreviewState, type UpscalerEngineId } from '../studioTypes'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import type { UpscaleTarget } from './AssetBrowser'
import {
  FramingGuidesOverlay,
  StudioPrecisionPlayer,
  parseAspectRatioValue,
  type GuideOverlayMode
} from './StudioPrecisionPlayer'
import { stepCompareZoom } from './mediaCompareZoomModel'
import '../styles/studio-shared.css'

export interface MediaCompareSide {
  path: string
  label: string
}

export interface MediaViewerProps {
  regionTestId?: string
  title: string
  subtitle?: string
  mediaPath: string
  /** Optional target frame rate for video precision playback (default 24) */
  fps?: number
  /** Optional total frame count hint from shot/take metadata */
  totalFramesHint?: number
  upscaleTarget?: UpscaleTarget | null
  busy?: boolean
  lang?: UILanguage
  /** Compare mode */
  canCompare?: boolean
  compareActive?: boolean
  compareLeft?: MediaCompareSide | null
  compareRight?: MediaCompareSide | null
  compareLabel?: string
  compareAspectRatio?: string
  compareButtonTestId?: string
  splitCompareTestId?: string
  onToggleCompare?: () => void
  /** Actions inside grouped menus */
  onContactSheet?: () => void
  onQuickUpscale?: (engine: UpscalerEngineId) => void
  onOpenUpscaleDrawer?: (target: UpscaleTarget) => void
  onOpenUpscalePage?: () => void
  onVerifyQa?: () => void
  onInspectKitty?: () => void
  kittyButtonTestId?: string
  onBakeRefMod?: () => void
  onOpenFolder?: (filePath: string) => void
  /** Live preview & custom slots */
  livePreview?: LivePreviewState | null
  livePreviewActive?: boolean
  livePreviewTestId?: string
  emptyContent?: React.ReactNode
  viewportOverride?: React.ReactNode
  cornerOverlay?: React.ReactNode
  footerBar?: React.ReactNode
}

type OpenMenuGroup = '' | 'compare' | 'upscale' | 'inspect' | 'guides'

const DROPDOWN_LABEL_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6
}

export const MediaViewer: React.FC<MediaViewerProps> = ({
  regionTestId,
  title,
  subtitle,
  mediaPath,
  fps = 24,
  totalFramesHint,
  upscaleTarget,
  busy = false,
  lang,
  canCompare = false,
  compareActive = false,
  compareLeft,
  compareRight,
  compareLabel,
  compareAspectRatio,
  compareButtonTestId = 'btn-split-compare',
  splitCompareTestId = 'split-compare-stage',
  onToggleCompare,
  onContactSheet,
  onQuickUpscale,
  onOpenUpscaleDrawer,
  onOpenUpscalePage,
  onVerifyQa,
  onInspectKitty,
  kittyButtonTestId = 'btn-kitty-preview',
  onBakeRefMod,
  onOpenFolder,
  livePreview,
  livePreviewActive,
  livePreviewTestId = 'monitor-kitty-live-hud',
  emptyContent,
  viewportOverride,
  cornerOverlay,
  footerBar
}) => {
  const { t } = useStudioI18n(lang)
  const resolvedCompareLabel = compareLabel ?? t('mvCompareDefaultLabel')

  const [openGroup, setOpenGroup] = useState<OpenMenuGroup>('')
  const [splitPct, setSplitPct] = useState(50)
  const [zoomActual, setZoomActual] = useState(false)
  const [compareZoomPct, setCompareZoomPct] = useState(100)
  const [guideMode, setGuideMode] = useState<GuideOverlayMode>('off')

  useEffect(() => {
    setCompareZoomPct(100)
  }, [compareLeft?.path, compareRight?.path])

  const handleCompareWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey) return
    event.preventDefault()
    setCompareZoomPct((current) => stepCompareZoom(current, event.deltaY < 0 ? 1 : -1))
  }

  useEffect(() => {
    if (!openGroup) return
    const close = () => setOpenGroup('')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenGroup('')
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [openGroup])

  const hasMedia = Boolean(mediaPath)
  const isVid = isVideoPath(mediaPath)
  const compareHasVideo = Boolean(
    compareActive && compareLeft && compareRight && (isVideoPath(compareLeft.path) || isVideoPath(compareRight.path))
  )
  const usePrecisionPlayer = Boolean(
    !viewportOverride && hasMedia && ((compareActive && compareLeft && compareRight && compareHasVideo) || (!compareActive && isVid))
  )
  const showCompareGroup = Boolean((canCompare && onToggleCompare) || onContactSheet)
  const showUpscaleGroup = Boolean(hasMedia && (onQuickUpscale || onOpenUpscaleDrawer || onOpenUpscalePage))
  const showInspectGroup = Boolean(hasMedia && (onVerifyQa || onInspectKitty || !isVid || onBakeRefMod))

  const liveHudNode =
    livePreviewActive || livePreview?.active ? (
      <div className="kitty-live-hud" data-testid={livePreviewTestId}>
        {livePreview?.frameDataUrl && (
          <img className="kitty-live-thumb" src={livePreview.frameDataUrl} alt="Kitty Live" />
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div>
            <b style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <StudioIcon name="eye" size={12} />
              Kitty Live Preview
            </b>{' '}
            · {livePreview?.stage || 'running'} ({livePreview?.proto || 'kitty'})
            {livePreview?.kittyFrameCount ? ` · ${t('mvLiveFrameCount', { count: livePreview.kittyFrameCount })}` : ''}
          </div>
          {livePreview?.stepText && (
            <div style={{ color: '#9aa3b2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {livePreview.stepText}
            </div>
          )}
          {livePreview?.vramText && <div style={{ color: '#9aa3b2' }}>{livePreview.vramText}</div>}
        </div>
      </div>
    ) : null

  const renderImageTag = (filePath: string, actualSize = false) => {
    const url = buildMediaUrl(filePath)
    if (!url) return null
    if (actualSize) {
      return (
        <div className="mv-media-frame mv-media-frame-actual">
          <img
            key={url}
            className="monitor-media"
            src={url}
            alt={title || 'Preview'}
            style={{ maxWidth: 'none', maxHeight: 'none' }}
          />
          <FramingGuidesOverlay mode={guideMode} lang={lang} />
        </div>
      )
    }
    return (
      <div className="mv-viewport-inner">
        <div className="mv-media-frame">
          <img key={url} className="monitor-media" src={url} alt={title || 'Preview'} />
          <FramingGuidesOverlay mode={guideMode} lang={lang} />
        </div>
      </div>
    )
  }

  return (
    <section className="mv-stage" data-testid={regionTestId || 'region-monitor'}>
      <div className="mv-toolbar">
        <div className="mv-title-group">
          <span className="panel-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title}
          </span>
          {subtitle && (
            <span style={{ color: 'var(--text-dim)', fontSize: 11, whiteSpace: 'nowrap' }}>
              {subtitle}
            </span>
          )}
        </div>

        <div className="mv-actions-group" onClick={(e) => e.stopPropagation()}>
          {!viewportOverride && (
            <div className="mv-menu-wrap">
              <button
                type="button"
                className={`btn btn-xs ${guideMode !== 'off' || openGroup === 'guides' ? 'btn-accent' : ''}`}
                data-testid="mv-btn-guides"
                title={t('mvGuidesTitle')}
                aria-haspopup="menu"
                aria-expanded={openGroup === 'guides'}
                onClick={() => setOpenGroup((g) => (g === 'guides' ? '' : 'guides'))}
              >
                <StudioIcon name="grid" size={12} />
                <span>{t('mvGuidesBtn')} ▾</span>
              </button>
              {openGroup === 'guides' && (
                <div className="mv-dropdown" role="menu">
                  {(
                    [
                      { id: 'off', testId: 'mv-guide-off', label: t('mvGuideOff') },
                      { id: 'thirds', testId: 'mv-guide-thirds', label: t('mvGuideThirds') },
                      { id: 'safe916', testId: 'mv-guide-safe916', label: t('mvGuideSafe916') },
                      { id: 'crosshair', testId: 'mv-guide-crosshair', label: t('mvGuideCrosshair') }
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={guideMode === item.id}
                      className={`mv-dropdown-item ${guideMode === item.id ? 'active' : ''}`}
                      data-testid={item.testId}
                      onClick={() => {
                        setGuideMode(item.id)
                        setOpenGroup('')
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        {guideMode === item.id ? `✓ ${item.label}` : item.label}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {compareActive && compareLeft && compareRight && (
            <div className="mv-compare-zoom-controls" data-testid="mv-compare-zoom-controls">
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-compare-zoom-out"
                title={t('mvCompareZoomOut')}
                aria-label={t('mvCompareZoomOut')}
                disabled={compareZoomPct <= 50}
                onClick={() => setCompareZoomPct((current) => stepCompareZoom(current, -1))}
              >
                −
              </button>
              <button
                type="button"
                className="btn btn-xs mv-compare-zoom-value"
                data-testid="btn-compare-zoom-reset"
                title={t('mvCompareZoomReset')}
                aria-label={t('mvCompareZoomReset')}
                onClick={() => setCompareZoomPct(100)}
              >
                {compareZoomPct}%
              </button>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-compare-zoom-in"
                title={t('mvCompareZoomIn')}
                aria-label={t('mvCompareZoomIn')}
                disabled={compareZoomPct >= 400}
                onClick={() => setCompareZoomPct((current) => stepCompareZoom(current, 1))}
              >
                +
              </button>
            </div>
          )}

          {showCompareGroup && (
            <div className="mv-menu-wrap">
              <button
                type="button"
                className={`btn btn-xs ${compareActive || openGroup === 'compare' ? 'btn-accent' : ''}`}
                data-testid="mv-group-compare"
                onClick={() => setOpenGroup((g) => (g === 'compare' ? '' : 'compare'))}
              >
                {t('mvGroupCompare')} ▾
              </button>
              {openGroup === 'compare' && (
                <div className="mv-dropdown">
                  {canCompare && onToggleCompare && (
                    <button
                      type="button"
                      className={`mv-dropdown-item ${compareActive ? 'active' : ''}`}
                      data-testid={compareButtonTestId}
                      onClick={() => {
                        setOpenGroup('')
                        onToggleCompare()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        {compareActive ? (
                          <>✓ {t('mvExitCompare', { label: resolvedCompareLabel })}</>
                        ) : (
                          <>
                            <StudioIcon name="scale" size={13} />
                            {resolvedCompareLabel}
                          </>
                        )}
                      </span>
                    </button>
                  )}
                  {onContactSheet && hasMedia && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid="btn-contact-sheet"
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onContactSheet()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="film" size={13} />
                        {t('mvContactSheet')}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {showUpscaleGroup && (
            <div className="mv-menu-wrap">
              <button
                type="button"
                className={`btn btn-xs ${openGroup === 'upscale' ? 'btn-accent' : ''}`}
                data-testid="mv-group-upscale"
                disabled={busy}
                onClick={() => setOpenGroup((g) => (g === 'upscale' ? '' : 'upscale'))}
              >
                {t('mvGroupUpscale')} ▾
              </button>
              {openGroup === 'upscale' && (
                <div className="mv-dropdown">
                  {onQuickUpscale && (
                    <>
                      <button
                        type="button"
                        className="mv-dropdown-item"
                        data-testid="mv-upscale-relayvsr-x2"
                        disabled={busy}
                        onClick={() => {
                          setOpenGroup('')
                          onQuickUpscale('relayvsr_x2')
                        }}
                      >
                        <span style={DROPDOWN_LABEL_STYLE}>
                          <StudioIcon name="bolt" size={13} />
                          RelayVSR 2×
                        </span>
                      </button>
                      <button
                        type="button"
                        className="mv-dropdown-item"
                        data-testid="mv-upscale-relayvsr-x4"
                        disabled={busy}
                        onClick={() => {
                          setOpenGroup('')
                          onQuickUpscale('relayvsr_x4')
                        }}
                      >
                        <span>4K RelayVSR 4×</span>
                      </button>
                      <button
                        type="button"
                        className="mv-dropdown-item"
                        data-testid="mv-upscale-seedvr2-7b"
                        disabled={busy}
                        onClick={() => {
                          setOpenGroup('')
                          onQuickUpscale('seedvr2_7b')
                        }}
                      >
                        <span style={DROPDOWN_LABEL_STYLE}>
                          <StudioIcon name="gem" size={13} />
                          {t('mvUpscaleSeedvr27b')}
                        </span>
                      </button>
                    </>
                  )}
                  {onOpenUpscaleDrawer && (upscaleTarget || mediaPath) && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid="mv-open-upscale-drawer"
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onOpenUpscaleDrawer(
                          upscaleTarget || {
                            inputPath: mediaPath,
                            title: title || 'Upscale'
                          }
                        )
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="sliders" size={13} />
                        {t('mvOpenUpscaleDrawer')}
                      </span>
                    </button>
                  )}
                  {onOpenUpscalePage && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid="mv-open-upscale-page"
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onOpenUpscalePage()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="zoom" size={13} />
                        {t('mvOpenUpscalePage')}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {showInspectGroup && (
            <div className="mv-menu-wrap">
              <button
                type="button"
                className={`btn btn-xs ${openGroup === 'inspect' ? 'btn-accent' : ''}`}
                data-testid="mv-group-inspect"
                onClick={() => setOpenGroup((g) => (g === 'inspect' ? '' : 'inspect'))}
              >
                {t('mvGroupInspect')} ▾
              </button>
              {openGroup === 'inspect' && (
                <div className="mv-dropdown">
                  {onVerifyQa && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid="btn-verify-qa"
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onVerifyQa()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="shield" size={13} />
                        {t('mvVerifyQa')}
                      </span>
                    </button>
                  )}
                  {onInspectKitty && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid={kittyButtonTestId}
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onInspectKitty()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="eye" size={13} />
                        {t('mvKittyPreview')}
                      </span>
                    </button>
                  )}
                  {!isVid && (
                    <button
                      type="button"
                      className={`mv-dropdown-item ${zoomActual ? 'active' : ''}`}
                      data-testid="btn-media-zoom-actual"
                      onClick={() => {
                        setOpenGroup('')
                        setZoomActual((z) => !z)
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        {zoomActual ? (
                          <>✓ {t('mvZoomFit')}</>
                        ) : (
                          <>
                            <StudioIcon name="search" size={13} />
                            {t('mvZoomActual')}
                          </>
                        )}
                      </span>
                    </button>
                  )}
                  {onBakeRefMod && (
                    <button
                      type="button"
                      className="mv-dropdown-item"
                      data-testid="mv-bake-refmod"
                      disabled={busy}
                      onClick={() => {
                        setOpenGroup('')
                        onBakeRefMod()
                      }}
                    >
                      <span style={DROPDOWN_LABEL_STYLE}>
                        <StudioIcon name="dna" size={13} />
                        {t('mvBakeRefmod')}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {hasMedia && onOpenFolder && (
            <button
              type="button"
              className="btn btn-xs"
              data-testid="btn-media-locate"
              onClick={() => onOpenFolder(mediaPath)}
              title={t('mvLocateTitle')}
            >
              {t('mvLocate')}
            </button>
          )}
        </div>
      </div>

      {usePrecisionPlayer ? (
        <StudioPrecisionPlayer
          src={!compareActive ? buildMediaUrl(mediaPath) : undefined}
          compare={
            compareActive && compareLeft && compareRight
              ? {
                  leftUrl: buildMediaUrl(compareLeft.path),
                  leftLabel: compareLeft.label,
                  leftIsVideo: isVideoPath(compareLeft.path),
                  rightUrl: buildMediaUrl(compareRight.path),
                  rightLabel: compareRight.label,
                  rightIsVideo: isVideoPath(compareRight.path),
                  aspectRatio: compareAspectRatio,
                  splitCompareTestId,
                  splitPct,
                  onSplitPctChange: setSplitPct
                }
              : null
          }
          fps={fps}
          totalFramesHint={totalFramesHint}
          guideMode={guideMode}
          compareZoomPct={compareZoomPct}
          onCompareZoomChange={setCompareZoomPct}
          lang={lang}
          title={title}
          overlayHud={liveHudNode}
        />
      ) : (
        <div
          className="monitor-viewport"
          style={{ overflow: zoomActual && !compareActive && !viewportOverride ? 'auto' : 'hidden' }}
        >
          {viewportOverride ? (
            viewportOverride
          ) : !hasMedia ? (
            emptyContent || (
              <div style={{ textAlign: 'center', color: 'var(--text-faint)', lineHeight: 1.8 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)' }}>{t('mvEmptyTitle')}</div>
                <div>{t('mvEmptyHint')}</div>
              </div>
            )
          ) : compareActive && compareLeft && compareRight ? (
            <div
              className="mv-viewport-inner mv-compare-scroll"
              style={{
                overflow: compareZoomPct > 100 ? 'auto' : 'hidden',
                alignItems: compareZoomPct > 100 ? 'flex-start' : 'center',
                justifyContent: compareZoomPct > 100 ? 'flex-start' : 'center'
              }}
              onWheel={handleCompareWheel}
              title={t('mvCompareZoomHint')}
            >
              <div
                className="mv-compare-zoom-space"
                style={{ width: `${compareZoomPct}%`, height: `${compareZoomPct}%` }}
              >
              <div
                className="split-compare"
                data-testid={splitCompareTestId}
                style={{
                  width: `${10000 / compareZoomPct}%`,
                  height: `${10000 / compareZoomPct}%`,
                  transform: `scale(${compareZoomPct / 100})`
                }}
              >
                <div
                  className="split-layer mv-compare-layer"
                  style={
                    {
                      aspectRatio: compareAspectRatio || '16 / 9',
                      '--mv-ar': String(parseAspectRatioValue(compareAspectRatio))
                    } as React.CSSProperties
                  }
                >
                  <img src={buildMediaUrl(compareRight.path)} alt={compareRight.label} decoding="async" draggable={false} />
                  <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}>
                    <img src={buildMediaUrl(compareLeft.path)} alt={compareLeft.label} decoding="async" draggable={false} />
                  </div>
                  <FramingGuidesOverlay mode={guideMode} lang={lang} />
                  <div className="split-divider" style={{ left: `${splitPct}%` }} />
                  <span className="split-tag" style={{ left: 8 }}>{compareLeft.label}</span>
                  <span className="split-tag" style={{ right: 8 }}>{compareRight.label}</span>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      opacity: 0,
                      cursor: 'ew-resize',
                      width: '100%',
                      height: '100%',
                      zIndex: 5
                    }}
                    aria-label={t('mvCompareSliderAria')}
                  />
                </div>
              </div>
              </div>
            </div>
          ) : (
            renderImageTag(mediaPath, zoomActual)
          )}

          {liveHudNode}
          {cornerOverlay}
        </div>
      )}

      {footerBar}
    </section>
  )
}
