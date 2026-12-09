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
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { Clip, Project } from '../types/project'

export type GalleryTab = 'fx' | 'transitions' | 'looks' | 'layouts' | 'text_anim'

interface VisualGalleryModalProps {
  open: boolean
  language: string
  project: Project
  playhead: number
  selectedClip: Clip | null
  initialTab?: GalleryTab
  onClose: () => void
  onApplyFx: (fxKind: Wave2FxKind) => void
  onApplyTransition: (kind: Wave2TransitionKind, duration: number) => void
  onApplyLook: (lookId: string) => void
  onApplyLayout: (layoutId: NamedLayoutId) => void
  onApplyTextAnimation?: (
    animId: Exclude<TextAnimationId, 'none'>,
    sampleText: string,
    secondarySample?: string
  ) => void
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
  onApplyTextAnimation
}) => {
  const zh = language.toLowerCase().startsWith('zh')
  const dialogRef = useDialogA11y(open, onClose)
  const [activeTab, setActiveTab] = useState<GalleryTab>(initialTab)
  const [search, setSearch] = useState('')
  const [fxCategory, setFxCategory] = useState<string>('all')
  const [textAnimCategory, setTextAnimCategory] = useState<'all' | TextAnimationCategory>('all')
  const [frameDataUrl, setFrameDataUrl] = useState<string | null>(null)
  const [activeHoverId, setActiveHoverId] = useState<string | null>(null)
  const [unlockedCount, setUnlockedCount] = useState(6)
  const [feedback, setFeedback] = useState<string | null>(null)
  const feedbackTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab)
      setActiveHoverId(null)
    }
  }, [open, initialTab])

  // Capture live playhead frame thumbnail once per open/playhead jump
  useEffect(() => {
    if (!open) return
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
  }, [open, playhead])

  // Idle serial card unlock queue so opening 18+ visual cards never stalls main thread
  // All timeout/idle handles are tracked and canceled cleanly on tab switch or unmount.
  useEffect(() => {
    if (!open) return
    setUnlockedCount(6)
    let cancelled = false
    let current = 6
    const maxItems = 20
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
      current = Math.min(maxItems, current + 4)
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
  }, [open, activeTab])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    }
  }, [])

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
    if (!query) return TRANSITION_PRESETS
    return TRANSITION_PRESETS.filter(
      (t) =>
        t.id.toLowerCase().includes(query) ||
        t.snakeId.includes(query) ||
        t.nameEn.toLowerCase().includes(query) ||
        t.nameZh.includes(query)
    )
  }, [query])

  const filteredLooks = useMemo(() => {
    if (!query) return FILM_LOOK_PRESETS
    return FILM_LOOK_PRESETS.filter(
      (l) => l.id.toLowerCase().includes(query) || l.nameZh.includes(query) || l.group.includes(query)
    )
  }, [query])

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

  if (!open) return null

  const activeFxKinds = new Set((selectedClip?.fxStack ?? []).filter((f) => f.enabled !== false).map((f) => f.kind))
  const currentTransitionKind = selectedClip?.transitionIn?.kind
  const currentLook = selectedClip?.grade?.look || ''
  const currentTextAnim = selectedClip?.kind === 'text' ? selectedClip.text.animation : undefined
  const canApplyToClip = Boolean(selectedClip && selectedClip.kind !== 'audio')

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      data-testid="gallery-modal"
      onClick={onClose}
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
            <input
              type="search"
              className="gallery-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={zh ? '搜索特效 / 转场 / Look / 布局 / 文字动效...' : 'Search FX, transitions, looks, layouts, text anim...'}
            />
            <button className="tool-btn" onClick={onClose} title={zh ? '关闭' : 'Close'}>
              ✕
            </button>
          </div>
        </div>

        <div className="gallery-tabs">
          {(
            [
              { id: 'fx', label: zh ? `WGSL 特效 (${FX_PRESETS.length})` : `WGSL FX (${FX_PRESETS.length})` },
              { id: 'transitions', label: zh ? `电影转场 (${TRANSITION_PRESETS.length})` : `Transitions (${TRANSITION_PRESETS.length})` },
              { id: 'looks', label: zh ? `胶片 Look (${FILM_LOOK_PRESETS.length})` : `Film Looks (${FILM_LOOK_PRESETS.length})` },
              { id: 'layouts', label: zh ? `命名布局 (${NAMED_LAYOUT_PRESETS.length})` : `Layouts (${NAMED_LAYOUT_PRESETS.length})` },
              { id: 'text_anim', label: zh ? `文字动效 (${TEXT_ANIMATION_PRESETS.length})` : `Text Anim (${TEXT_ANIMATION_PRESETS.length})` }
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
          {feedback && <span className="gallery-feedback">{feedback}</span>}
        </div>

        {activeTab === 'fx' && (
          <div className="gallery-subfilters">
            {(
              [
                ['all', zh ? '全部' : 'All'],
                ['blur', zh ? '模糊' : 'Blur'],
                ['optics', zh ? '光学镜头' : 'Optics'],
                ['film', zh ? '胶片质感' : 'Film'],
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
            <div className="gallery-grid">
              {filteredTransitions.map((tr, idx) => {
                const unlocked = idx < unlockedCount
                const isHover = activeHoverId === `tr:${tr.id}`
                const isApplied = currentTransitionKind === tr.id
                return (
                  <button
                    key={tr.id}
                    className={`gallery-card${isHover ? ' hovered' : ''}${isApplied ? ' applied' : ''}`}
                    data-testid={`gallery-tr-${tr.id}`}
                    disabled={!canApplyToClip}
                    onMouseEnter={() => setActiveHoverId(`tr:${tr.id}`)}
                    onMouseLeave={() => setActiveHoverId((prev) => (prev === `tr:${tr.id}` ? null : prev))}
                    onClick={() => {
                      onApplyTransition(tr.id, tr.defaultDuration)
                      showFeedback(zh ? `已应用转场：${tr.nameZh}` : `Applied transition: ${tr.nameEn}`)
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
        </div>
      </div>
    </div>
  )
}
