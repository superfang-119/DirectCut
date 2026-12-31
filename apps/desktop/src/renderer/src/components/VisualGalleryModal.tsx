// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  FILM_LOOK_PRESETS,
  FX_PRESETS,
  NAMED_LAYOUT_PRESETS,
  TEXT_ANIMATION_CATEGORIES,
  TEXT_ANIMATION_PRESETS,
  TRANSITION_PRESETS,
  type NamedLayoutId,
  type TextAnimationCategory,
  type TextAnimationId,
  type Wave2FxKind,
  type Wave2TransitionKind
} from '../../../shared/wave2Catalog'
import { SHAPE_PRESETS, type ClipMotion, type ShapeKind } from '../../../shared/clipMotion'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { Clip, Project } from '../types/project'
import { ShapeSvgIcon } from './InspectorShape'
import { MotionPickerPanel } from './MotionPickerPanel'
import { CaptionPresetPreviewCard } from './CaptionPreview'
import { filterCaptionPresets, type CaptionLibraryCategory } from './captionLibraryModel'
import { CAPTION_STYLE_PRESETS } from '../../../shared/wave2Catalog'

export type GalleryTab = 'fx' | 'transitions' | 'looks' | 'layouts' | 'text_anim' | 'captions' | 'motion' | 'shapes' | 'audio'

export interface SoundLibraryAssetInfo {
  id: string
  name_en: string
  name_zh: string
  category: string
  duration: number
  bpm?: number | null
  tags?: string[]
  filename: string
  absPath: string
  exists: boolean
  generator?: string
}

interface VisualGalleryModalProps {
  open?: boolean
  embedded?: boolean
  language: string
  project: Project
  playhead: number
  selectedClip: Clip | null
  initialTab?: GalleryTab
  onClose?: () => void
  onApplyFx: (fxKind: Wave2FxKind) => void
  onApplyTransition: (kind: Wave2TransitionKind, duration: number) => void
  onApplyLook: (lookId: string) => void
  onApplyLayout: (layoutId: NamedLayoutId) => void
  onApplyCaptionPreset?: (presetId: string) => void
  onApplyTextAnimation?: (
    animId: Exclude<TextAnimationId, 'none'>,
    sampleText: string,
    secondarySample?: string
  ) => void
  onApplyMotion?: (motion: ClipMotion | undefined) => void
  onAddShape?: (shapeKind: ShapeKind) => void
  onAddTransitionClip?: (kind: Wave2TransitionKind, duration: number) => void
  onInsertSoundAsset?: (item: { id: string; name: string; absPath: string; category: string; duration: number }) => Promise<void> | void
}

function rgbaBufferToDataUrl(rgba: Uint8Array, width: number, height: number): string | null {
  if (!rgba || width <= 0 || height <= 0 || rgba.byteLength < width * height * 4) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const clamped = new Uint8ClampedArray(width * height * 4)
  clamped.set(rgba.subarray(0, width * height * 4))
  const imgData = new ImageData(clamped, width, height)
  ctx.putImageData(imgData, 0, 0)
  return canvas.toDataURL('image/jpeg', 0.82)
}

export const VisualGalleryModal: React.FC<VisualGalleryModalProps> = ({
  open,
  embedded = false,
  language,
  project,
  playhead,
  selectedClip,
  initialTab = 'fx',
  onClose,
  onApplyFx,
  onApplyTransition,
  onApplyLook,
  onApplyLayout,
  onApplyCaptionPreset,
  onApplyTextAnimation,
  onApplyMotion,
  onAddShape,
  onAddTransitionClip,
  onInsertSoundAsset
}) => {
  const isOpen = open ?? Boolean(embedded)
  const safeClose = onClose ?? (() => {})
  const zh = language.toLowerCase().startsWith('zh')
  const dialogRef = useDialogA11y(isOpen && !embedded, safeClose)
  const [activeTab, setActiveTab] = useState<GalleryTab>(initialTab)
  const [transitionMode, setTransitionMode] = useState<'clip' | 'seam'>(onAddTransitionClip ? 'clip' : 'seam')
  const [search, setSearch] = useState('')
  const [fxCategory, setFxCategory] = useState<string>('all')
  const [trCategory, setTrCategory] = useState<string>('all')
  const [lookCategory, setLookCategory] = useState<string>('all')
  const [audioCategory, setAudioCategory] = useState<string>('all')
  const [soundItems, setSoundItems] = useState<SoundLibraryAssetInfo[]>([])
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null)
  const audioElRef = useRef<HTMLAudioElement | null>(null)
  const [textAnimCategory, setTextAnimCategory] = useState<'all' | TextAnimationCategory>('all')
  const [captionCategory, setCaptionCategory] = useState<CaptionLibraryCategory | 'all'>('all')
  const [frameDataUrl, setFrameDataUrl] = useState<string | null>(null)
  const [activeHoverId, setActiveHoverId] = useState<string | null>(null)
  const [unlockedCount, setUnlockedCount] = useState(6)
  const [feedback, setFeedback] = useState<string | null>(null)
  const feedbackTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab)
      setActiveHoverId(null)
    }
  }, [isOpen, initialTab])

  // Capture live playhead frame thumbnail once per open/playhead jump
  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const capture = async (): Promise<void> => {
      try {
        const res = await window.directCut?.renderFrame?.(playhead, 320, 180)
        if (cancelled || !res?.rgba) return
        const bytes = res.rgba instanceof Uint8Array ? res.rgba : new Uint8Array(res.rgba)
        const url = rgbaBufferToDataUrl(bytes, res.width, res.height)
        if (!cancelled && url) setFrameDataUrl(url)
      } catch {
        // Fallback gradient backdrop renders cleanly
      }
    }
    void capture()
    return () => {
      cancelled = true
    }
  }, [isOpen, playhead])

  // Idle serial card unlock queue so opening 18+ visual cards never stalls main thread
  // All timeout/idle handles are tracked and canceled cleanly on tab switch or unmount.
  useEffect(() => {
    if (!isOpen) return
    setUnlockedCount(8)
    let cancelled = false
    let current = 8
    const maxItems = 60
    let timerId: number | null = null
    let idleId: number | null = null
    const scheduleNext = (): void => {
      if (cancelled || current >= maxItems) return
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(
          () => {
            idleId = null
            step()
          },
          { timeout: 120 }
        )
      } else {
        timerId = window.setTimeout(() => {
          timerId = null
          step()
        }, 36)
      }
    }
    const step = (): void => {
      if (cancelled || current >= maxItems) return
      current = Math.min(maxItems, current + 8)
      setUnlockedCount(current)
      scheduleNext()
    }
    timerId = window.setTimeout(() => {
      timerId = null
      step()
    }, 24)
    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId)
      }
    }
  }, [isOpen, activeTab])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
      if (audioElRef.current) {
        audioElRef.current.pause()
        audioElRef.current = null
      }
    }
  }, [])

  const stopAudioPreview = (): void => {
    if (audioElRef.current) {
      audioElRef.current.pause()
      audioElRef.current = null
    }
    setPlayingAudioId(null)
  }

  useEffect(() => {
    if (!isOpen) {
      stopAudioPreview()
      return
    }
    if (soundItems.length > 0) return
    let cancelled = false
    void window.directCut?.listSoundLibrary?.().then((res) => {
      if (!cancelled && res?.ok && Array.isArray(res.items)) {
        setSoundItems(res.items)
      }
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isOpen, soundItems.length])

  const handleToggleAudioPreview = async (item: SoundLibraryAssetInfo): Promise<void> => {
    if (playingAudioId === item.id) {
      stopAudioPreview()
      return
    }
    stopAudioPreview()
    try {
      const res = await window.directCut?.readSoundLibraryPreview?.(item.id)
      if (!res?.ok || !res.dataUrl) {
        showFeedback(zh ? '音频加载失败' : 'Failed to load preview')
        return
      }
      const el = new Audio(res.dataUrl)
      audioElRef.current = el
      setPlayingAudioId(item.id)
      el.onended = () => {
        if (audioElRef.current === el) {
          audioElRef.current = null
          setPlayingAudioId(null)
        }
      }
      await el.play().catch(() => {
        setPlayingAudioId(null)
      })
    } catch {
      setPlayingAudioId(null)
    }
  }

  const showFeedback = (msg: string): void => {
    setFeedback(msg)
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2200)
  }

  const query = search.trim().toLowerCase()

  const filteredFx = useMemo(() => {
    return FX_PRESETS.filter((fx) => {
      if (fxCategory !== 'all' && fx.category !== fxCategory) return false
      if (!query) return true
      return fx.id.includes(query) || fx.nameEn.toLowerCase().includes(query) || fx.nameZh.includes(query)
    })
  }, [fxCategory, query])

  const filteredTransitions = useMemo(() => {
    return TRANSITION_PRESETS.filter((t) => {
      if (trCategory !== 'all' && t.category !== trCategory) return false
      if (!query) return true
      return (
        t.id.toLowerCase().includes(query) ||
        t.snakeId.includes(query) ||
        t.nameEn.toLowerCase().includes(query) ||
        t.nameZh.includes(query)
      )
    })
  }, [trCategory, query])

  const filteredLooks = useMemo(() => {
    return FILM_LOOK_PRESETS.filter((l) => {
      if (lookCategory !== 'all' && l.group !== lookCategory) return false
      if (!query) return true
      return l.id.toLowerCase().includes(query) || l.nameZh.includes(query) || l.group.includes(query)
    })
  }, [lookCategory, query])

  const filteredLayouts = useMemo(() => {
    if (!query) return NAMED_LAYOUT_PRESETS
    return NAMED_LAYOUT_PRESETS.filter(
      (l) => l.id.includes(query) || l.nameEn.toLowerCase().includes(query) || l.nameZh.includes(query)
    )
  }, [query])

  const filteredTextAnims = useMemo(() => {
    return TEXT_ANIMATION_PRESETS.filter((ta) => {
      if (textAnimCategory !== 'all' && ta.category !== textAnimCategory) return false
      if (!query) return true
      return (
        ta.id.includes(query) ||
        ta.nameEn.toLowerCase().includes(query) ||
        ta.nameZh.includes(query) ||
        ta.sampleText.toLowerCase().includes(query)
      )
    })
  }, [textAnimCategory, query])

  const filteredCaptions = useMemo(
    () => filterCaptionPresets(CAPTION_STYLE_PRESETS, captionCategory, query),
    [captionCategory, query]
  )

  const filteredAudio = useMemo(() => {
    return soundItems.filter((it) => {
      if (audioCategory !== 'all' && it.category !== audioCategory) return false
      if (!query) return true
      const tagStr = (it.tags ?? []).join(' ').toLowerCase()
      return (
        it.id.toLowerCase().includes(query) ||
        it.name_en.toLowerCase().includes(query) ||
        it.name_zh.includes(query) ||
        tagStr.includes(query)
      )
    })
  }, [soundItems, audioCategory, query])

  if (!isOpen) return null

  const activeFxKinds = new Set((selectedClip?.fxStack ?? []).filter((f) => f.enabled !== false).map((f) => f.kind))
  const currentTransitionKind =
    selectedClip?.kind === 'transition'
      ? selectedClip.transitionClip?.kind
      : selectedClip?.transitionIn?.kind
  const currentLook = selectedClip?.grade?.look || ''
  const currentTextAnim = selectedClip?.kind === 'text' ? selectedClip.text.animation : undefined
  const canApplyToClip = Boolean(selectedClip && selectedClip.kind !== 'audio' && selectedClip.kind !== 'transition')

  const galleryContent = (
    <>
        <div className="gallery-header">
          <div>
            <div className="gallery-title">{zh ? '实时可视化素材与特效画廊' : 'Live Visual Gallery'}</div>
            <div className="gallery-sub">
              {selectedClip
                ? zh
                  ? `当前目标：${selectedClip.kind.toUpperCase()} 片段 · ${selectedClip.duration.toFixed(2)}s（单悬停实时预览，点击即用）`
                  : `Target: ${selectedClip.kind.toUpperCase()} clip · ${selectedClip.duration.toFixed(2)}s (single-hover live preview)`
                : zh
                  ? '提示：选中时间轴视频/图片片段可直接一键套用特效、转场与胶片 Look'
                  : 'Tip: select a video/image clip on the timeline to apply FX, transitions, or Looks in 1 click'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {feedback && (
              <span className="gallery-feedback" style={{ marginLeft: 0, whiteSpace: 'nowrap' }}>
                {feedback}
              </span>
            )}
            <input
              type="search"
              className="gallery-search"
              data-testid="gallery-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={zh ? '搜索特效 / 转场 / Look / 布局 / 文字动效...' : 'Search FX, transitions, looks, layouts, text anim...'}
            />
            {!embedded && (
              <button className="tool-btn" onClick={safeClose} title={zh ? '关闭' : 'Close'}>
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="gallery-tabs">
          {(
            [
              { id: 'fx', label: zh ? `WGSL 特效 (${FX_PRESETS.length})` : `WGSL FX (${FX_PRESETS.length})` },
              { id: 'transitions', label: zh ? `电影转场 (${TRANSITION_PRESETS.length})` : `Transitions (${TRANSITION_PRESETS.length})` },
              { id: 'looks', label: zh ? `胶片 Look (${FILM_LOOK_PRESETS.length})` : `Film Looks (${FILM_LOOK_PRESETS.length})` },
              { id: 'layouts', label: zh ? `命名布局 (${NAMED_LAYOUT_PRESETS.length})` : `Layouts (${NAMED_LAYOUT_PRESETS.length})` },
              { id: 'text_anim', label: zh ? `文字动效 (${TEXT_ANIMATION_PRESETS.length})` : `Text Anim (${TEXT_ANIMATION_PRESETS.length})` },
              { id: 'captions', label: zh ? `字幕包装 (${CAPTION_STYLE_PRESETS.length})` : `Captions (${CAPTION_STYLE_PRESETS.length})` },
              { id: 'motion', label: zh ? '出入/循环动画 (28)' : 'Motion (28)' },
              { id: 'shapes', label: zh ? `矢量形状 (${SHAPE_PRESETS.length})` : `Shapes (${SHAPE_PRESETS.length})` },
              { id: 'audio', label: zh ? `AI 音效库 (${soundItems.length || 30})` : `Sound Library (${soundItems.length || 30})` }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              className={`gallery-tab-btn${activeTab === tab.id ? ' active' : ''}`}
              data-testid={`gallery-tab-${tab.id}`}
              onClick={() => {
                setActiveTab(tab.id)
                setActiveHoverId(null)
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'fx' && (
          <div className="gallery-subfilters">
            {(
              [
                ['all', zh ? '全部' : 'All'],
                ['blur', zh ? '模糊' : 'Blur'],
                ['optics', zh ? '光学镜头' : 'Optics'],
                ['film', zh ? '胶片质感' : 'Film'],
                ['kinetic', zh ? '冲击抖动' : 'Kinetic'],
                ['retro', zh ? '复古 VHS' : 'Retro'],
                ['stylize', zh ? '风格化' : 'Stylize'],
                ['keying', zh ? '抠像' : 'Keying']
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                className={`pill-btn${fxCategory === cat ? ' active' : ''}`}
                onClick={() => setFxCategory(cat)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'transitions' && (
          <div className="gallery-subfilters">
            {(
              [
                ['all', zh ? '全部 (32)' : 'All (32)'],
                ['classic', zh ? '经典过渡' : 'Classic'],
                ['kinetic', zh ? '动感冲击' : 'Kinetic'],
                ['optical', zh ? '光学质感' : 'Optical'],
                ['geometric', zh ? '擦除/几何' : 'Geometric']
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                className={`pill-btn${trCategory === cat ? ' active' : ''}`}
                onClick={() => setTrCategory(cat)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'looks' && (
          <div className="gallery-subfilters">
            {(
              [
                ['all', zh ? '全部 (36)' : 'All (36)'],
                ['film_stock', zh ? '胶片模拟' : 'Film Stock'],
                ['cinema', zh ? '电影风格' : 'Cinema'],
                ['mono_retro', zh ? '黑白/复古' : 'B&W & Retro'],
                ['classic', zh ? '基础/商业' : 'Classic']
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                className={`pill-btn${lookCategory === cat ? ' active' : ''}`}
                onClick={() => setLookCategory(cat)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'audio' && (
          <div className="gallery-subfilters">
            {(
              [
                ['all', zh ? '全部 (30)' : 'All (30)'],
                ['bgm', zh ? 'YuE2 AI 配乐 (5)' : 'YuE2 AI BGM (5)'],
                ['transition', zh ? '转场 Whoosh (6)' : 'Whoosh (6)'],
                ['impact', zh ? '冲击重音 (5)' : 'Impact (5)'],
                ['riser', zh ? '推进 Riser (4)' : 'Riser (4)'],
                ['ui', zh ? 'UI 提示音 (6)' : 'UI (6)'],
                ['ambience', zh ? '氛围底噪 (4)' : 'Ambience (4)']
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                className={`pill-btn${audioCategory === cat ? ' active' : ''}`}
                onClick={() => setAudioCategory(cat)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="gallery-body">
          {activeTab === 'fx' && (
            <div className="gallery-grid">
              {filteredFx.map((fx, idx) => {
                const unlocked = idx < unlockedCount
                const isHover = activeHoverId === `fx:${fx.id}`
                const isApplied = activeFxKinds.has(fx.id)
                return (
                  <button
                    key={fx.id}
                    className={`gallery-card${isHover ? ' hovered' : ''}${isApplied ? ' applied' : ''}`}
                    data-testid={`gallery-fx-${fx.id}`}
                    disabled={!canApplyToClip}
                    onMouseEnter={() => setActiveHoverId(`fx:${fx.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `fx:${fx.id}` ? null : prev))}
                    onClick={() => {
                      onApplyFx(fx.id)
                      showFeedback(zh ? `已添加特效：${fx.nameZh}` : `Added FX: ${fx.nameEn}`)
                    }}
                  >
                    <div className="gallery-thumb">
                      {unlocked && frameDataUrl ? (
                        <img
                          src={frameDataUrl}
                          alt={fx.nameEn}
                          className="gallery-thumb-img"
                          style={{
                            filter: isHover ? fx.cssPreviewFilter : 'none',
                            transform: isHover && fx.id === 'handheld_shake' ? 'scale(1.06) rotate(-0.8deg)' : isHover ? 'scale(1.03)' : 'scale(1)'
                          }}
                        />
                      ) : (
                        <div className="gallery-thumb-placeholder" style={{ filter: isHover ? fx.cssPreviewFilter : 'none' }} />
                      )}
                      {isApplied && <span className="gallery-badge active">{zh ? '已启用' : 'Active'}</span>}
                      {isHover && <span className="gallery-badge live">LIVE</span>}
                    </div>
                    <div className="gallery-card-meta">
                      <span className="gallery-card-name">{zh ? fx.nameZh : fx.nameEn}</span>
                      <span className="gallery-card-code mono">{fx.id}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {activeTab === 'transitions' && (
            <>
              <div className="gallery-chips" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className={`gallery-chip${transitionMode === 'clip' ? ' active' : ''}`}
                  data-testid="gallery-mode-tr-clip"
                  onClick={() => setTransitionMode('clip')}
                >
                  {zh ? '⇄ 独立可移动转场片段 (推荐)' : '⇄ Independent Movable Clip'}
                </button>
                <button
                  type="button"
                  className={`gallery-chip${transitionMode === 'seam' ? ' active' : ''}`}
                  data-testid="gallery-mode-tr-seam"
                  onClick={() => setTransitionMode('seam')}
                >
                  {zh ? '贴合片段入场接缝 (兼容)' : 'Attach to Clip Seam'}
                </button>
              </div>
              <div className="gallery-grid">
                {filteredTransitions.map((tr, idx) => {
                  const unlocked = idx < unlockedCount
                  const isHover = activeHoverId === `tr:${tr.id}`
                  const isApplied = currentTransitionKind === tr.id
                  const useClipMode = transitionMode === 'clip' && Boolean(onAddTransitionClip)
                  const disabled = !useClipMode && !canApplyToClip
                  return (
                    <button
                      key={tr.id}
                      className={`gallery-card${isHover ? ' hovered' : ''}${isApplied ? ' applied' : ''}`}
                      data-testid={`gallery-tr-${tr.id}`}
                      disabled={disabled}
                      onMouseEnter={() => setActiveHoverId(`tr:${tr.id}`)}
                      onMouseLeave={() => setActiveHoverId((prev) => (prev === `tr:${tr.id}` ? null : prev))}
                      onClick={() => {
                        if (useClipMode && onAddTransitionClip) {
                          onAddTransitionClip(tr.id, tr.defaultDuration)
                          showFeedback(
                            selectedClip?.kind === 'transition'
                              ? zh
                                ? `已切换独立转场：${tr.nameZh}`
                                : `Updated transition clip: ${tr.nameEn}`
                              : zh
                                ? `已插入可移动转场片段：${tr.nameZh}`
                                : `Added movable transition clip: ${tr.nameEn}`
                          )
                        } else {
                          onApplyTransition(tr.id, tr.defaultDuration)
                          showFeedback(zh ? `已应用转场：${tr.nameZh}` : `Applied transition: ${tr.nameEn}`)
                        }
                      }}
                    >
                      <div className="gallery-thumb">
                        {unlocked && frameDataUrl ? (
                          <img src={frameDataUrl} alt={tr.nameEn} className="gallery-thumb-img" />
                        ) : (
                          <div className="gallery-thumb-placeholder" />
                        )}
                        <div
                          className={`gallery-tr-sweep${isHover ? ' running' : ''}`}
                          style={{ background: `linear-gradient(90deg, transparent, ${tr.accent}88, transparent)` }}
                        />
                        <span className="gallery-badge">{tr.defaultDuration.toFixed(2)}s</span>
                        {isApplied && <span className="gallery-badge active" style={{ left: 6, right: 'auto' }}>{zh ? '当前' : 'On'}</span>}
                      </div>
                      <div className="gallery-card-meta">
                        <span className="gallery-card-name">{zh ? tr.nameZh : tr.nameEn}</span>
                        <span className="gallery-card-code mono">{tr.id}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          )}

          {activeTab === 'looks' && (
            <div className="gallery-grid">
              {filteredLooks.map((look, idx) => {
                const unlocked = idx < unlockedCount
                const isHover = activeHoverId === `look:${look.id}`
                const isApplied = currentLook === look.id
                return (
                  <button
                    key={look.id}
                    className={`gallery-card${isHover ? ' hovered' : ''}${isApplied ? ' applied' : ''}`}
                    data-testid={`gallery-look-${look.id.toLowerCase().replace(/\s+/g, '-')}`}
                    disabled={!canApplyToClip}
                    onMouseEnter={() => setActiveHoverId(`look:${look.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `look:${look.id}` ? null : prev))}
                    onClick={() => {
                      onApplyLook(look.id)
                      showFeedback(zh ? `已套用胶片 Look：${look.id}` : `Applied Look: ${look.id}`)
                    }}
                  >
                    <div className="gallery-thumb">
                      {unlocked && frameDataUrl ? (
                        <img
                          src={frameDataUrl}
                          alt={look.id}
                          className="gallery-thumb-img"
                          style={{ filter: look.cssPreviewFilter, transform: isHover ? 'scale(1.03)' : 'scale(1)' }}
                        />
                      ) : (
                        <div className="gallery-thumb-placeholder" style={{ filter: look.cssPreviewFilter }} />
                      )}
                      <div className="gallery-look-swatches">
                        {look.swatch.map((hex, sIdx) => (
                          <span key={sIdx} style={{ background: hex }} />
                        ))}
                      </div>
                      {isApplied && <span className="gallery-badge active">{zh ? '当前' : 'Active'}</span>}
                    </div>
                    <div className="gallery-card-meta">
                      <span className="gallery-card-name">{look.id}</span>
                      <span className="gallery-card-code">{zh ? look.nameZh : look.group === 'film_stock' ? 'Film Stock' : 'Classic'}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {activeTab === 'text_anim' && (
            <div className="gallery-subfilters">
              <button
                className={`pill-btn${textAnimCategory === 'all' ? ' active' : ''}`}
                onClick={() => setTextAnimCategory('all')}
              >
                {zh ? '全部 (12)' : 'All (12)'}
              </button>
              {TEXT_ANIMATION_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  className={`pill-btn${textAnimCategory === cat.id ? ' active' : ''}`}
                  onClick={() => setTextAnimCategory(cat.id)}
                >
                  {zh ? cat.nameZh : cat.nameEn}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'captions' && (
            <div className="gallery-subfilters">
              {([
                ['all', zh ? '全部' : 'All'],
                ['social', zh ? '社交短视频' : 'Social'],
                ['podcast', zh ? '播客' : 'Podcast'],
                ['cinema', zh ? '电影纪录' : 'Cinema'],
                ['education', zh ? '课程教育' : 'Education'],
                ['commerce', zh ? '产品电商' : 'Commerce'],
                ['music', zh ? '歌词音乐' : 'Music'],
                ['classic', zh ? '经典' : 'Classic']
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  className={`pill-btn${captionCategory === id ? ' active' : ''}`}
                  data-testid={`caption-library-filter-${id}`}
                  onClick={() => setCaptionCategory(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'captions' && (
            <div className="gallery-grid" data-testid="caption-library-grid">
              {filteredCaptions.map((preset) => (
                <div key={preset.id} data-testid={`gallery-caption-${preset.id}`}>
                  <CaptionPresetPreviewCard
                    preset={preset}
                    active={(project.captions?.style.preset ?? 'default') === preset.id}
                    isZh={zh}
                    onApply={() => {
                      onApplyCaptionPreset?.(preset.id)
                      showFeedback(zh ? `已套用字幕包装：${preset.nameZh}` : `Applied caption pack: ${preset.nameEn}`)
                    }}
                  />
                </div>
              ))}
              {filteredCaptions.length === 0 && <div className="gallery-empty" data-testid="caption-library-empty">{zh ? '没有匹配的字幕包装' : 'No matching caption packs'}</div>}
            </div>
          )}

          {activeTab === 'layouts' && (
            <div className="gallery-grid">
              {filteredLayouts.map((layout, idx) => {
                const unlocked = idx < unlockedCount
                const isHover = activeHoverId === `layout:${layout.id}`
                return (
                  <button
                    key={layout.id}
                    className={`gallery-card${isHover ? ' hovered' : ''}`}
                    data-testid={`gallery-layout-${layout.id}`}
                    disabled={project.clips.length === 0}
                    onMouseEnter={() => setActiveHoverId(`layout:${layout.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `layout:${layout.id}` ? null : prev))}
                    onClick={() => {
                      onApplyLayout(layout.id)
                      showFeedback(zh ? `已套用布局：${layout.nameZh}` : `Applied layout: ${layout.nameEn}`)
                    }}
                  >
                    <div className="gallery-thumb gallery-layout-stage">
                      {layout.slots.map((slot, sIdx) => (
                        <div
                          key={sIdx}
                          className="gallery-layout-slot"
                          style={{
                            left: `${slot.x * 100}%`,
                            top: `${slot.y * 100}%`,
                            width: `${slot.w * 100}%`,
                            height: `${slot.h * 100}%`,
                            zIndex: sIdx + 1
                          }}
                        >
                          {unlocked && frameDataUrl ? (
                            <img src={frameDataUrl} alt="" className="gallery-thumb-img" />
                          ) : (
                            <div className="gallery-slot-num mono">V{sIdx + 1}</div>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="gallery-card-meta">
                      <span className="gallery-card-name">{zh ? layout.nameZh : layout.nameEn}</span>
                      <span className="gallery-card-code mono">{layout.id}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {activeTab === 'text_anim' && (
            <div className="gallery-grid">
              {filteredTextAnims.map((ta) => {
                const isHover = activeHoverId === `ta:${ta.id}`
                const isApplied = currentTextAnim === ta.id
                const catMeta = TEXT_ANIMATION_CATEGORIES.find((c) => c.id === ta.category)
                return (
                  <button
                    key={ta.id}
                    className={`gallery-card${isHover ? ' hovered' : ''}${isApplied ? ' applied' : ''}`}
                    data-testid={`gallery-text-anim-${ta.id}`}
                    onMouseEnter={() => setActiveHoverId(`ta:${ta.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `ta:${ta.id}` ? null : prev))}
                    onClick={() => {
                      onApplyTextAnimation?.(ta.id, ta.sampleText, ta.secondarySample)
                      showFeedback(
                        zh
                          ? selectedClip?.kind === 'text'
                            ? `已套用文字动效：${ta.nameZh}`
                            : `已插入动效标题：${ta.nameZh}`
                          : selectedClip?.kind === 'text'
                            ? `Applied text animation: ${ta.nameEn}`
                            : `Inserted animated title: ${ta.nameEn}`
                      )
                    }}
                  >
                    <div className="gallery-thumb gallery-text-stage">
                      {ta.id === 'char_stagger' || ta.id === 'wave_motion' ? (
                        <span className={`gallery-text-sample text-anim-preview--${ta.id}`}>
                          {ta.sampleText.split('').map((ch, ci) => (
                            <span
                              key={ci}
                              className="gallery-text-char"
                              style={{ animationDelay: `${ci * 85}ms` }}
                            >
                              {ch}
                            </span>
                          ))}
                        </span>
                      ) : ta.id === 'slice_split' ? (
                        <span className="gallery-text-sample gallery-text-split-wrap">
                          <span className="gallery-text-split-top">{ta.sampleText}</span>
                          <span className="gallery-text-split-bot">{ta.sampleText}</span>
                        </span>
                      ) : ta.id === 'cross_slide' ? (
                        <span className="gallery-text-sample gallery-text-cross-wrap">
                          <span className="gallery-text-cross-a">{ta.sampleText}</span>
                          <span className="gallery-text-cross-b">{ta.secondarySample ?? 'NEXT'}</span>
                        </span>
                      ) : (
                        <span
                          className={`gallery-text-sample text-anim-preview--${ta.id}`}
                          style={ta.accentHex ? ({ '--ta-accent': ta.accentHex } as React.CSSProperties) : undefined}
                        >
                          {ta.sampleText}
                          {ta.id === 'highlight_underline' && <span className="gallery-text-underline" />}
                        </span>
                      )}
                      <span className="gallery-badge">{zh ? catMeta?.nameZh : catMeta?.nameEn}</span>
                      {isApplied && <span className="gallery-badge active" style={{ left: 6, right: 'auto' }}>{zh ? '当前' : 'Active'}</span>}
                    </div>
                    <div className="gallery-card-meta">
                      <span className="gallery-card-name">{zh ? ta.nameZh : ta.nameEn}</span>
                      <span className="gallery-card-code mono">{ta.id}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {activeTab === 'motion' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                {canApplyToClip
                  ? zh
                    ? `悬停卡片即可 30fps 实时预演；点击即应用至当前 ${selectedClip?.kind.toUpperCase()} 片段（支持视频、图片、标题与形状）。`
                    : `Hover any card for 30fps live playback; click to apply to the selected ${selectedClip?.kind.toUpperCase()} clip (video, image, title, or shape).`
                  : zh
                    ? '提示：可在任意卡片上悬停 30fps 实时查看效果；先选中视频/图片/标题/形状片段即可点击应用。'
                    : 'Tip: hover cards for 30fps live playback; select a video, image, title, or shape clip first to apply.'}
              </div>
              <MotionPickerPanel
                motion={selectedClip?.motion}
                language={language}
                thumbUrl={frameDataUrl}
                searchQuery={query}
                onChangeMotion={(nextMotion) => {
                  if (!canApplyToClip) {
                    showFeedback(zh ? '请先选中非纯音频片段' : 'Select a visual clip first')
                    return
                  }
                  onApplyMotion?.(nextMotion)
                  showFeedback(zh ? '已实时更新片段动画' : 'Updated clip motion')
                }}
              />
            </div>
          )}

          {activeTab === 'shapes' && (
            <div className="gallery-grid">
              {SHAPE_PRESETS.filter(
                (sp) => !query || sp.id.includes(query) || sp.nameEn.toLowerCase().includes(query) || sp.nameZh.includes(query)
              ).map((sp) => {
                const isHover = activeHoverId === `sh:${sp.id}`
                return (
                  <button
                    key={sp.id}
                    type="button"
                    className={`gallery-card${isHover ? ' hovered' : ''}`}
                    data-testid={`gallery-shape-${sp.id}`}
                    onMouseEnter={() => setActiveHoverId(`sh:${sp.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `sh:${sp.id}` ? null : prev))}
                    onClick={() => {
                      onAddShape?.(sp.id)
                      showFeedback(zh ? `已插入形状：${sp.nameZh}` : `Inserted shape: ${sp.nameEn}`)
                    }}
                  >
                    <div
                      className="gallery-thumb"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'radial-gradient(circle at 30% 25%, #1d2738, #0c0f16)'
                      }}
                    >
                      <ShapeSvgIcon kind={sp.id} size={46} color={sp.accent} />
                      <span className="gallery-badge">SDF</span>
                    </div>
                    <div className="gallery-card-meta">
                      <span className="gallery-card-name">{zh ? sp.nameZh : sp.nameEn}</span>
                      <span className="gallery-card-code mono">{sp.id}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="gallery-grid">
              {filteredAudio.map((it) => {
                const isPlaying = playingAudioId === it.id
                const accent =
                  it.category === 'bgm'
                    ? '#10b981'
                    : it.category === 'transition'
                      ? '#38bdf8'
                      : it.category === 'impact'
                        ? '#ef4444'
                        : it.category === 'riser'
                          ? '#a855f7'
                          : it.category === 'ui'
                            ? '#f59e0b'
                            : '#64748b'
                return (
                  <div
                    key={it.id}
                    className={`gallery-card${isPlaying ? ' hovered' : ''}`}
                    data-testid={`gallery-audio-${it.id}`}
                    style={{ cursor: 'default', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
                  >
                    <div
                      className="gallery-thumb"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        background: `linear-gradient(135deg, ${accent}22, rgba(12,15,22,0.92))`
                      }}
                    >
                      <button
                        type="button"
                        className="tool-btn"
                        style={{
                          height: 26,
                          padding: '0 10px',
                          fontSize: 11,
                          borderColor: isPlaying ? accent : undefined,
                          color: isPlaying ? accent : undefined
                        }}
                        onClick={() => void handleToggleAudioPreview(it)}
                      >
                        {isPlaying ? (zh ? '⏹ 停止' : '⏹ Stop') : zh ? '▶ 试听' : '▶ Play'}
                      </button>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                        <span className="gallery-badge" style={{ position: 'static' }}>
                          {it.duration.toFixed(2)}s
                        </span>
                        <span style={{ fontSize: 9, color: 'var(--text-faint)' }}>
                          {it.category === 'bgm' ? 'YuE2 AI · CC0' : 'AI+DSP · CC0'}
                        </span>
                      </div>
                    </div>
                    <div className="gallery-card-meta" style={{ paddingBottom: 4 }}>
                      <span className="gallery-card-name">{zh ? it.name_zh : it.name_en}</span>
                      <span className="gallery-card-code mono">{it.id}</span>
                    </div>
                    <div style={{ padding: '0 8px 8px' }}>
                      <button
                        type="button"
                        className="tool-btn"
                        style={{ width: '100%', height: 24, fontSize: 11, justifyContent: 'center' }}
                        disabled={!it.exists || !onInsertSoundAsset}
                        onClick={() => {
                          void Promise.resolve(
                            onInsertSoundAsset?.({
                              id: it.id,
                              name: zh ? it.name_zh : it.name_en,
                              absPath: it.absPath,
                              category: it.category,
                              duration: it.duration
                            })
                          ).then(() => {
                            showFeedback(zh ? `已插入音轨：${it.name_zh}` : `Inserted sound: ${it.name_en}`)
                          })
                        }}
                      >
                        {zh ? '＋ 插入时间轴音轨' : '＋ Insert to Audio Track'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
    </>
  )

  if (embedded) {
    return (
      <div
        className="embedded-stage-page gallery-embedded"
        data-testid="gallery-modal"
        role="region"
        aria-label={zh ? '实时可视化素材与特效画廊' : 'Live Visual Gallery'}
      >
        {galleryContent}
      </div>
    )
  }

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      data-testid="gallery-modal"
      onClick={safeClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-sheet gallery-modal"
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '实时可视化素材与特效画廊' : 'Live Visual Gallery'}
        onClick={(e) => e.stopPropagation()}
      >
        {galleryContent}
      </div>
    </div>
  )
}
