// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { SHAPE_PRESETS, type ShapeKind } from '../../../shared/clipMotion'
import {
  FILM_LOOK_PRESETS,
  FX_PRESETS,
  TEXT_ANIMATION_PRESETS,
  TRANSITION_PRESETS,
  type TextAnimationId,
  type Wave2FxKind,
  type Wave2TransitionKind
} from '../../../shared/wave2Catalog'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  TITLE_LANGUAGE_PRESETS,
  type Clip,
  type FxPackageFixtureRunReport,
  type FxPackageManifest
} from '../types/project'
import { ShapeSvgIcon } from './InspectorShape'
import { StudioIcon } from './Icons'
import { MediaLibraryPane, type MediaLibraryPaneProps } from './MediaLibraryPane'
import { ResourceDockCategoryRail, type DockCategoryItem } from './ResourceDockCategoryRail'
import { ResourceDockTabIcon } from './ResourceDockIcons'
import type { GalleryTab, SoundLibraryAssetInfo } from './VisualGalleryModal'

export type DockTab = 'media' | 'audio' | 'text' | 'fx' | 'transitions' | 'looks' | 'shapes' | 'generated'

export interface GeneratedTakeEntry {
  shotId: string
  shotCode: string
  shotTitle: string
  takeId: string
  takeLabel: string
  outputPath: string
  previewUrl: string
  durationSec?: number
  width?: number
  height?: number
  isOutdatedOnTimeline?: boolean
  onTimelineCount?: number
}

export interface ResourceDockPaneProps extends Omit<MediaLibraryPaneProps, 'embedded'> {
  selectedClip: Clip | null
  activeLookId?: string
  playheadSec?: number
  onApplyRoomJson?: (roomJson: string, toastMsg?: string) => void
  onOneClickAutoCaptions?: () => void
  onToast?: (msg: string, ms?: number) => void
  onApplyFx: (fxKind: Wave2FxKind) => void
  fxPackages?: FxPackageManifest[]
  fxPackagesLoading?: boolean
  onReloadFxPackages?: () => Promise<void> | void
  onApplyFxPackage?: (pkg: FxPackageManifest) => void
  onApplyTransitionPackage?: (pkg: FxPackageManifest) => void
  onOpenModelManager?: () => void
  onApplyTransition: (kind: Wave2TransitionKind, duration: number) => void
  onAddTransitionClip: (kind: Wave2TransitionKind, duration: number) => void
  onApplyLook: (lookId: string) => void
  onApplyTextAnimation: (
    animId: Exclude<TextAnimationId, 'none'>,
    sampleText: string,
    secondarySample?: string
  ) => void
  onAddShape: (shapeKind: ShapeKind) => void
  onAddPlainTitle: () => void
  onAddTitlePreset?: (presetId: string) => void
  onInsertSoundAsset: (item: {
    id: string
    name: string
    absPath: string
    category: string
    duration: number
  }) => Promise<void> | void
  onOpenGallery: (tab: GalleryTab) => void
  generatedTakes?: GeneratedTakeEntry[]
  onPushGeneratedTake?: (shotId: string, takeId: string) => void
  onRefreshGeneratedTakes?: () => void
  onOpenProduceStage?: () => void
}

const FX_CAT_COLOR: Readonly<Record<string, string>> = {
  blur: '#38bdf8',
  optics: '#818cf8',
  film: '#f59e0b',
  kinetic: '#f43f5e',
  retro: '#ec4899',
  stylize: '#a855f7',
  keying: '#10b981'
}

const DOCK_TABS: ReadonlyArray<{ id: DockTab; zh: string; en: string }> = [
  { id: 'media', zh: '媒体', en: 'Media' },
  { id: 'audio', zh: '音频', en: 'Audio' },
  { id: 'text', zh: '文本', en: 'Text' },
  { id: 'fx', zh: '特效', en: 'FX' },
  { id: 'transitions', zh: '转场', en: 'Trans' },
  { id: 'looks', zh: '滤镜', en: 'Looks' },
  { id: 'shapes', zh: '贴纸', en: 'Shapes' },
  { id: 'generated', zh: '生成', en: 'Takes' }
]

export const ResourceDockPane: React.FC<ResourceDockPaneProps> = React.memo((props) => {
  const {
    language,
    libWidth,
    dragHover,
    selectedClip,
    activeLookId,
    playheadSec = 0,
    onApplyRoomJson,
    onOneClickAutoCaptions,
    onToast,
    onApplyFx,
    fxPackages = [],
    fxPackagesLoading = false,
    onReloadFxPackages,
    onApplyFxPackage,
    onApplyTransitionPackage,
    onOpenModelManager,
    onApplyTransition,
    onAddTransitionClip,
    onApplyLook,
    onApplyTextAnimation,
    onAddShape,
    onAddPlainTitle,
    onAddTitlePreset,
    onInsertSoundAsset,
    onOpenGallery,
    generatedTakes = [],
    onPushGeneratedTake,
    onRefreshGeneratedTakes,
    onOpenProduceStage,
    ...mediaProps
  } = props

  const zh = language.toLowerCase().startsWith('zh')
  const wb = getWaveBTranslations(language)
  const [dockTab, setDockTab] = useState<DockTab>('media')
  const [dockSearch, setDockSearch] = useState('')
  const [fxCat, setFxCat] = useState<string>('all')
  const [trCat, setTrCat] = useState<string>('all')
  const [trMode, setTrMode] = useState<'clip' | 'seam'>('clip')
  const [lookCat, setLookCat] = useState<string>('all')
  const [audioCat, setAudioCat] = useState<string>('all')
  const [audioSubTab, setAudioSubTab] = useState<'sfx' | 'tts'>('sfx')
  const [soundItems, setSoundItems] = useState<SoundLibraryAssetInfo[]>([])
  const [playingId, setPlayingId] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [ttsVoices, setTtsVoices] = useState<Array<{ id: string; name: string; language?: string }>>([])
  const [ttsVoicesLoaded, setTtsVoicesLoaded] = useState(false)
  const [ttsEngine, setTtsEngine] = useState<'auto' | 'kokoro' | 'chatterbox' | 'pocket' | 'sapi5'>('auto')
  const [ttsVoiceId, setTtsVoiceId] = useState('kokoro_default')
  const [ttsText, setTtsText] = useState('')
  const [ttsSpeed, setTtsSpeed] = useState(1.0)
  const [ttsPitch, setTtsPitch] = useState(0)
  const [ttsCloneRefPath, setTtsCloneRefPath] = useState('')
  const [ttsBusy, setTtsBusy] = useState(false)
  const [ttsLastWavPath, setTtsLastWavPath] = useState('')
  const [ttsBackendStatus, setTtsBackendStatus] = useState<{
    engineUsed: string
    backendNote: string
    isFallback: boolean
  } | null>(null)
  const [fxPkgTestBusy, setFxPkgTestBusy] = useState(false)
  const [fxPkgTestSummary, setFxPkgTestSummary] = useState<{
    ok: boolean
    allPassed: boolean
    passed: number
    total: number
    byId: Record<string, FxPackageFixtureRunReport>
    error?: string
  } | null>(null)

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (dockTab !== 'audio') {
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current = null
      }
      setPlayingId(null)
      return
    }
    if (soundItems.length > 0) return
    let cancelled = false
    void window.directCut
      ?.listSoundLibrary?.()
      .then((res) => {
        if (!cancelled && res?.ok && Array.isArray(res.items)) {
          setSoundItems(res.items)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [dockTab, soundItems.length])

  useEffect(() => {
    if (dockTab !== 'audio' || audioSubTab !== 'tts' || ttsVoicesLoaded) return
    let cancelled = false
    void window.directCut
      ?.callMcpTool?.('generate_speech', { action: 'list_voices' })
      .then((res) => {
        if (cancelled) return
        setTtsVoicesLoaded(true)
        const raw = Array.isArray(res?.data?.voices)
          ? (res!.data!.voices as Array<Record<string, unknown>>)
          : []
        const mapped = raw
          .map((v) => ({
            id: String(v.id ?? v.voice_id ?? '').trim(),
            name: String(v.name ?? v.label ?? v.id ?? '').trim(),
            language: v.language ? String(v.language) : undefined
          }))
          .filter((v) => v.id.length > 0)
        if (mapped.length > 0) {
          setTtsVoices(mapped)
          setTtsVoiceId((cur) => (mapped.some((m) => m.id === cur) ? cur : mapped[0].id))
        }
      })
      .catch(() => {
        if (!cancelled) setTtsVoicesLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [dockTab, audioSubTab, ttsVoicesLoaded])

  const handleSynthesizeSpeech = async (insertToTimeline: boolean): Promise<void> => {
    const trimmed = ttsText.trim()
    if (!trimmed) {
      onToast?.(zh ? '请输入要合成的台词文本' : 'Enter text to synthesize', 2200)
      return
    }
    setTtsBusy(true)
    try {
      const res = await window.directCut?.callMcpTool?.('generate_speech', {
        action: 'synthesize',
        text: trimmed,
        engine: ttsEngine,
        voice_id: ttsVoiceId || undefined,
        speed: ttsSpeed,
        pitch_semitones: ttsPitch,
        ...(ttsCloneRefPath ? { clone_ref_audio_path: ttsCloneRefPath } : {}),
        add_to_timeline: insertToTimeline,
        ...(insertToTimeline ? { timeline_start: Math.max(0, playheadSec) } : {})
      })
      if (!res?.ok) {
        onToast?.(res?.error || (zh ? '语音合成失败' : 'Speech synthesis failed'), 2600)
        return
      }
      const engineUsed = String(res.data?.engine_used ?? res.data?.engine ?? ttsEngine).trim()
      const backendNote = String(res.data?.backend_note ?? res.data?.note ?? '').trim()
      const lowNote = `${engineUsed} ${backendNote}`.toLowerCase()
      const isFallback =
        lowNote.includes('fallback') ||
        lowNote.includes('not installed') ||
        (ttsEngine !== 'sapi5' && (lowNote.includes('sapi5') || lowNote.includes('formant')))
      setTtsBackendStatus({ engineUsed, backendNote, isFallback })

      const wavPath = String(res.data?.out_wav_path ?? res.data?.wav_path ?? res.data?.path ?? '').trim()
      if (wavPath) setTtsLastWavPath(wavPath)
      if (insertToTimeline) {
        if (res.updatedRoomJson) {
          onApplyRoomJson?.(res.updatedRoomJson, zh ? '已将配音插入时间线' : 'Speech added to timeline')
        } else {
          onToast?.(zh ? '已生成配音并插入时间线' : 'Speech synthesized and inserted', 2200)
        }
      } else if (wavPath) {
        audioRef.current?.pause()
        audioRef.current = null
        setPlayingId(null)
        const preview = await window.directCut?.readAudioPreviewDataUrl?.(wavPath)
        if (preview?.ok && preview.dataUrl) {
          const el = new Audio(preview.dataUrl)
          audioRef.current = el
          el.onended = () => {
            if (audioRef.current === el) audioRef.current = null
          }
          await el.play().catch(() => {})
        } else {
          onToast?.(zh ? `已合成音频：${wavPath}` : `Synthesized: ${wavPath}`, 2200)
        }
      }
    } finally {
      setTtsBusy(false)
    }
  }

  const handleRunFxPackageFixtures = async (): Promise<void> => {
    if (fxPkgTestBusy) return
    setFxPkgTestBusy(true)
    try {
      const res = await window.directCut?.runFxPackageFixtures?.()
      if (!res) {
        setFxPkgTestSummary({
          ok: false,
          allPassed: false,
          passed: 0,
          total: 0,
          byId: {},
          error: zh ? '未连接原生特效包测试器' : 'Native FX package runner unavailable'
        })
        return
      }
      const reports = Array.isArray(res.reports) ? res.reports : []
      let passed = 0
      let total = 0
      const byId: Record<string, FxPackageFixtureRunReport> = {}
      for (const rep of reports) {
        byId[rep.packageId] = rep
        passed += Number(rep.passedCount) || 0
        total += Number(rep.totalCount) || 0
      }
      setFxPkgTestSummary({
        ok: Boolean(res.ok),
        allPassed: Boolean(res.allPassed),
        passed,
        total,
        byId,
        error: res.error
      })
      onToast?.(
        res.ok && res.allPassed
          ? zh
            ? `扩展特效包自检全部通过 (${passed}/${total})`
            : `FX packages fixtures passed (${passed}/${total})`
          : res.error || (zh ? `特效包自检完成 (${passed}/${total})` : `FX package fixtures: ${passed}/${total}`),
        2800
      )
    } finally {
      setFxPkgTestBusy(false)
    }
  }

  const handleTogglePreview = async (item: SoundLibraryAssetInfo): Promise<void> => {
    if (playingId === item.id) {
      audioRef.current?.pause()
      audioRef.current = null
      setPlayingId(null)
      return
    }
    audioRef.current?.pause()
    audioRef.current = null
    setPlayingId(null)
    try {
      const res = await window.directCut?.readSoundLibraryPreview?.(item.id)
      if (!res?.ok || !res.dataUrl) return
      const el = new Audio(res.dataUrl)
      audioRef.current = el
      setPlayingId(item.id)
      el.onended = () => {
        if (audioRef.current === el) {
          audioRef.current = null
          setPlayingId(null)
        }
      }
      await el.play().catch(() => setPlayingId(null))
    } catch {
      setPlayingId(null)
    }
  }

  const q = dockSearch.trim().toLowerCase()
  const activeFxSet = useMemo(
    () => new Set((selectedClip?.fxStack ?? []).map((f) => f.kind)),
    [selectedClip?.fxStack]
  )

  const filteredFx = useMemo(
    () =>
      FX_PRESETS.filter((f) => {
        if (fxCat !== 'all' && f.category !== fxCat) return false
        if (!q) return true
        return f.id.includes(q) || f.nameEn.toLowerCase().includes(q) || f.nameZh.includes(q)
      }),
    [fxCat, q]
  )

  const filteredFxPackages = useMemo(
    () =>
      fxPackages.filter((pkg) => {
        if (pkg.kind === 'transition') return false
        if (fxCat !== 'all' && pkg.category !== fxCat) return false
        if (!q) return true
        return (
          pkg.id.toLowerCase().includes(q) ||
          pkg.name.toLowerCase().includes(q) ||
          (pkg.nameZh ?? '').toLowerCase().includes(q) ||
          pkg.category.toLowerCase().includes(q) ||
          pkg.description.toLowerCase().includes(q) ||
          (pkg.descriptionZh ?? '').toLowerCase().includes(q)
        )
      }),
    [fxPackages, fxCat, q]
  )

  const filteredTransitionPackages = useMemo(
    () =>
      fxPackages.filter((pkg) => {
        if (pkg.kind !== 'transition') return false
        if (!q) return true
        return (
          pkg.id.toLowerCase().includes(q) ||
          pkg.name.toLowerCase().includes(q) ||
          (pkg.nameZh ?? '').toLowerCase().includes(q) ||
          pkg.category.toLowerCase().includes(q) ||
          pkg.description.toLowerCase().includes(q) ||
          (pkg.descriptionZh ?? '').toLowerCase().includes(q)
        )
      }),
    [fxPackages, q]
  )

  const filteredTr = useMemo(
    () =>
      TRANSITION_PRESETS.filter((t) => {
        if (trCat !== 'all' && t.category !== trCat) return false
        if (!q) return true
        return t.id.toLowerCase().includes(q) || t.nameEn.toLowerCase().includes(q) || t.nameZh.includes(q)
      }),
    [trCat, q]
  )

  const filteredLooks = useMemo(
    () =>
      FILM_LOOK_PRESETS.filter((l) => {
        if (lookCat !== 'all' && l.group !== lookCat) return false
        if (!q) return true
        return l.id.toLowerCase().includes(q) || l.nameZh.includes(q)
      }),
    [lookCat, q]
  )

  const filteredAudio = useMemo(
    () =>
      soundItems.filter((it) => {
        if (audioCat !== 'all' && it.category !== audioCat) return false
        if (!q) return true
        return (
          it.id.toLowerCase().includes(q) ||
          it.name_en.toLowerCase().includes(q) ||
          it.name_zh.includes(q) ||
          (it.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
        )
      }),
    [soundItems, audioCat, q]
  )

  const filteredTextAnims = useMemo(
    () =>
      TEXT_ANIMATION_PRESETS.filter(
        (ta) => !q || ta.id.includes(q) || ta.nameEn.toLowerCase().includes(q) || ta.nameZh.includes(q)
      ),
    [q]
  )

  const filteredTitleLangPresets = useMemo(
    () =>
      TITLE_LANGUAGE_PRESETS.filter(
        (tp) =>
          !q ||
          tp.id.includes(q) ||
          tp.nativeName.toLowerCase().includes(q) ||
          tp.englishName.toLowerCase().includes(q) ||
          tp.sampleText.toLowerCase().includes(q)
      ),
    [q]
  )

  const filteredShapes = useMemo(
    () =>
      SHAPE_PRESETS.filter(
        (sp) => !q || sp.id.includes(q) || sp.nameEn.toLowerCase().includes(q) || sp.nameZh.includes(q)
      ),
    [q]
  )

  const filteredGeneratedTakes = useMemo(
    () =>
      generatedTakes.filter(
        (tk) =>
          !q ||
          tk.shotCode.toLowerCase().includes(q) ||
          tk.shotTitle.toLowerCase().includes(q) ||
          tk.takeLabel.toLowerCase().includes(q) ||
          tk.outputPath.toLowerCase().includes(q)
      ),
    [generatedTakes, q]
  )

  const hasOutdatedGeneratedTakes = useMemo(
    () => generatedTakes.some((tk) => Boolean(tk.isOutdatedOnTimeline)),
    [generatedTakes]
  )

  const mapDockToGallery = (d: DockTab): GalleryTab => {
    if (d === 'text') return 'text_anim'
    if (d === 'audio') return 'audio'
    if (d === 'transitions') return 'transitions'
    if (d === 'looks') return 'looks'
    if (d === 'shapes') return 'shapes'
    return 'fx'
  }

  return (
    <aside
      className="library-pane"
      data-shortcut-surface={dockTab === 'media' ? 'media' : undefined}
      data-testid="media-library-pane"
      data-swarm-zone="media"
      data-magic-anchor="library"
      style={{
        width: libWidth,
        outline: dragHover ? '2px solid var(--accent)' : 'none',
        outlineOffset: -2
      }}
    >
      {/* 窄宽（容器查询）自动切换为仅图标 + tooltip，保证 8 个页签在任意宽度下完整可见 */}
      <nav
        className={`resource-dock-nav dc-dock-nav ${zh ? 'is-zh' : 'is-en'}`}
        aria-label={zh ? '剪辑资源导航' : 'Resource Dock'}
        data-testid="resource-dock-nav"
      >
        {DOCK_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`dock-tab-${t.id}`}
            className={`resource-dock-tab${dockTab === t.id ? ' active' : ''}`}
            onClick={() => setDockTab(t.id)}
            title={zh ? t.zh : t.en}
            aria-label={zh ? t.zh : t.en}
            aria-pressed={dockTab === t.id}
          >
            <span className="resource-dock-tab-ico" aria-hidden="true">
              <ResourceDockTabIcon id={t.id} />
            </span>
            <span className="resource-dock-tab-lbl">{zh ? t.zh : t.en}</span>
            {t.id === 'generated' && hasOutdatedGeneratedTakes && (
              <span className="resource-dock-tab-alert-dot" aria-hidden="true" />
            )}
          </button>
        ))}
      </nav>

      <div className="resource-dock-body">
        {dockTab === 'media' ? (
          <MediaLibraryPane
            {...mediaProps}
            embedded
            language={language}
            libWidth={libWidth}
            dragHover={dragHover}
          />
        ) : (
          <div className="dock-panel-wrap">
            <div className="dock-panel-head">
              <input
                className="search-box"
                style={{ margin: 0, flex: 1, minWidth: 0, height: 26 }}
                placeholder={
                  dockTab === 'generated'
                    ? zh
                      ? '搜索镜头号 / Take…'
                      : 'Search shots / takes…'
                    : zh
                      ? '搜索资源预设…'
                      : 'Search presets…'
                }
                value={dockSearch}
                onChange={(e) => setDockSearch(e.target.value)}
              />
              {dockTab === 'generated' ? (
                onRefreshGeneratedTakes && (
                  <button
                    type="button"
                    data-testid="btn-refresh-generated-takes"
                    className="tool-btn"
                    style={{ height: 26, padding: '0 8px', flexShrink: 0 }}
                    onClick={onRefreshGeneratedTakes}
                    title={zh ? '刷新制片台最新渲染 Take' : 'Refresh rendered studio takes'}
                  >
                    <StudioIcon name="refresh" size={12} />
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="tool-btn"
                  style={{ height: 26, padding: '0 8px', flexShrink: 0 }}
                  onClick={() => onOpenGallery(mapDockToGallery(dockTab))}
                  title={zh ? '在放大画廊中全屏实时预演' : 'Open full preview gallery'}
                >
                  {zh ? '放大' : 'Expand'}
                </button>
              )}
            </div>

            {dockTab === 'audio' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="dock-filter-pills" style={{ paddingBottom: 0 }}>
                  <button
                    type="button"
                    data-testid="audio-subtab-sfx"
                    className={`dock-pill${audioSubTab === 'sfx' ? ' active' : ''}`}
                    onClick={() => setAudioSubTab('sfx')}
                  >
                    {zh ? '🎵 音效库' : '🎵 Sound FX'}
                  </button>
                  <button
                    type="button"
                    data-testid="audio-subtab-tts"
                    className={`dock-pill${audioSubTab === 'tts' ? ' active' : ''}`}
                    onClick={() => setAudioSubTab('tts')}
                  >
                    {zh ? '🗣️ 文字转语音 & 克隆' : '🗣️ TTS & Voice Clone'}
                  </button>
                </div>
              </div>
            )}

            {dockTab === 'transitions' && (
              <div className="dock-filter-pills" style={{ justifyContent: 'space-between' }}>
                <button type="button" className={`dock-pill${trMode === 'clip' ? ' active' : ''}`} onClick={() => setTrMode('clip')}>
                  {zh ? '⇄ 独立转场片段' : '⇄ Transition Clip'}
                </button>
                <button type="button" className={`dock-pill${trMode === 'seam' ? ' active' : ''}`} onClick={() => setTrMode('seam')}>
                  {zh ? '◧ 接缝转场' : '◧ Seam'}
                </button>
              </div>
            )}

            {(() => {
              const railSpec: { prefix: string; active: string; set: (v: string) => void; items: DockCategoryItem[] } | null =
                dockTab === 'audio' && audioSubTab === 'sfx'
                  ? { prefix: 'dock-audio', active: audioCat, set: setAudioCat, items: [{ id: 'all', label: zh ? '全部' : 'All' }, { id: 'bgm', label: zh ? '配乐' : 'BGM' }, { id: 'transition', label: zh ? '转场音' : 'Whoosh' }, { id: 'impact', label: zh ? '重音' : 'Impact' }, { id: 'riser', label: zh ? '推进' : 'Riser' }, { id: 'ui', label: 'UI' }, { id: 'ambience', label: zh ? '环境' : 'Amb' }] }
                  : dockTab === 'fx'
                    ? { prefix: 'dock-fx', active: fxCat, set: setFxCat, items: [{ id: 'all', label: zh ? '全部' : 'All' }, { id: 'blur', label: zh ? '模糊' : 'Blur' }, { id: 'optics', label: zh ? '光学' : 'Optics' }, { id: 'film', label: zh ? '胶片' : 'Film' }, { id: 'kinetic', label: zh ? '抖动' : 'Kinetic' }, { id: 'retro', label: zh ? '复古' : 'Retro' }, { id: 'stylize', label: zh ? '风格' : 'Stylize' }] }
                    : dockTab === 'transitions'
                      ? { prefix: 'dock-tr', active: trCat, set: setTrCat, items: [{ id: 'all', label: zh ? '全部' : 'All' }, { id: 'classic', label: zh ? '经典' : 'Classic' }, { id: 'kinetic', label: zh ? '冲击' : 'Kinetic' }, { id: 'optical', label: zh ? '光学' : 'Optical' }, { id: 'geometric', label: zh ? '几何' : 'Geom' }] }
                      : dockTab === 'looks'
                        ? { prefix: 'dock-look', active: lookCat, set: setLookCat, items: [{ id: 'all', label: zh ? '全部' : 'All' }, { id: 'film_stock', label: zh ? '胶片' : 'Film' }, { id: 'cinema', label: zh ? '电影' : 'Cinema' }, { id: 'mono_retro', label: zh ? '复古' : 'Mono' }, { id: 'classic', label: zh ? '经典' : 'Classic' }] }
                        : null
              const scrollBody = (
            <div className="dock-panel-scroll">
              {dockTab === 'audio' && audioSubTab === 'tts' && (
                <div data-testid="tts-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0' }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text)' }}>
                    {zh ? '本地神经 TTS & 零样本声音克隆' : 'Local Neural TTS & Voice Cloning'}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{zh ? '合成引擎' : 'TTS Engine'}</span>
                    <select
                      data-testid="tts-engine-select"
                      className="search-box"
                      style={{ margin: 0, width: '100%' }}
                      value={ttsEngine}
                      onChange={(e) =>
                        setTtsEngine(e.target.value as 'auto' | 'kokoro' | 'chatterbox' | 'pocket' | 'sapi5')
                      }
                    >
                      <option value="auto">{zh ? 'Auto (优先神经 TTS)' : 'Auto (Prefer Neural TTS)'}</option>
                      <option value="kokoro">Kokoro 82M ONNX</option>
                      <option value="chatterbox">
                        {zh ? 'Chatterbox Turbo 零样本克隆' : 'Chatterbox Turbo Zero-Shot Clone'}
                      </option>
                      <option value="pocket">Pocket TTS ONNX</option>
                      <option value="sapi5">
                        {zh ? '系统 SAPI5 + F0/LPC 克隆' : 'System SAPI5 + F0/LPC Clone'}
                      </option>
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{zh ? '目标音色' : 'Voice'}</span>
                    <select
                      data-testid="tts-voice-select"
                      className="search-box"
                      style={{ margin: 0, width: '100%' }}
                      value={ttsVoiceId}
                      onChange={(e) => setTtsVoiceId(e.target.value)}
                    >
                      {(ttsVoices.length > 0
                        ? ttsVoices
                        : [
                            { id: 'kokoro_default', name: zh ? '默认旁白音色 (Kokoro)' : 'Default Narrator (Kokoro)' },
                            { id: 'af_bella', name: 'Bella (EN Female)' },
                            { id: 'am_adam', name: 'Adam (EN Male)' },
                            { id: 'zf_xiaobei', name: zh ? '晓贝 (中文女声)' : 'Xiaobei (ZH Female)' },
                            { id: 'zm_yunjian', name: zh ? '云健 (中文男声)' : 'Yunjian (ZH Male)' }
                          ]
                      ).map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                          {v.language ? ` · ${v.language}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{zh ? '台词内容' : 'Script Text'}</span>
                    <textarea
                      data-testid="tts-text-input"
                      className="inspector-input"
                      rows={4}
                      style={{ width: '100%', resize: 'vertical', fontSize: 11, lineHeight: 1.4, padding: 6 }}
                      placeholder={zh ? '输入要配音的台词内容…' : 'Enter speech text to synthesize…'}
                      value={ttsText}
                      onChange={(e) => setTtsText(e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr 38px', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{zh ? '语速' : 'Speed'}</span>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={ttsSpeed}
                      onChange={(e) => setTtsSpeed(Number(e.target.value))}
                    />
                    <span className="mono" style={{ fontSize: 10, textAlign: 'right' }}>{ttsSpeed.toFixed(2)}x</span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr 38px', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{zh ? '音调' : 'Pitch'}</span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={ttsPitch}
                      onChange={(e) => setTtsPitch(Number(e.target.value))}
                    />
                    <span className="mono" style={{ fontSize: 10, textAlign: 'right' }}>
                      {ttsPitch > 0 ? `+${ttsPitch}` : ttsPitch}st
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', borderRadius: 6, background: 'var(--well)', border: '1px solid var(--hairline)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>
                        {zh ? '声音克隆参考音频 (3–15s)' : 'Voice Clone Ref (3–15s)'}
                      </span>
                      {ttsCloneRefPath && (
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ height: 20, padding: '0 6px', fontSize: 9.5 }}
                          onClick={() => setTtsCloneRefPath('')}
                        >
                          {zh ? '清除' : 'Clear'}
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="tts-pick-clone-ref"
                      className="tool-btn"
                      style={{ width: '100%', justifyContent: 'center', fontSize: 10.5 }}
                      onClick={() => {
                        void window.directCut?.pickAudioRefFile?.().then((pickedPath) => {
                          if (typeof pickedPath === 'string' && pickedPath.trim().length > 0) {
                            setTtsCloneRefPath(pickedPath)
                          }
                        })
                      }}
                    >
                      {ttsCloneRefPath
                        ? ttsCloneRefPath.split(/[\\/]/).pop()
                        : zh
                          ? '选择参考音频文件 (WAV/MP3)…'
                          : 'Pick Reference Audio (WAV/MP3)…'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      data-testid="tts-preview-btn"
                      className="tool-btn"
                      style={{ flex: 1, justifyContent: 'center' }}
                      disabled={ttsBusy}
                      onClick={() => void handleSynthesizeSpeech(false)}
                    >
                      {ttsBusy ? '…' : zh ? '▶ 试听' : '▶ Preview'}
                    </button>
                    <button
                      type="button"
                      data-testid="tts-insert-btn"
                      className="pill-btn"
                      style={{ flex: 1.4, justifyContent: 'center' }}
                      disabled={ttsBusy}
                      onClick={() => void handleSynthesizeSpeech(true)}
                    >
                      {ttsBusy ? '…' : zh ? '＋ 插入时间线' : '＋ Insert to Timeline'}
                    </button>
                  </div>
                  {ttsBackendStatus && (
                    <div
                      data-testid="tts-backend-status"
                      className={`tts-backend-status ${ttsBackendStatus.isFallback ? 'is-fallback' : 'is-neural'}`}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {ttsBackendStatus.isFallback
                            ? zh
                              ? `已回退: ${ttsBackendStatus.engineUsed}`
                              : `Fallback: ${ttsBackendStatus.engineUsed}`
                            : zh
                              ? `神经引擎: ${ttsBackendStatus.engineUsed}`
                              : `Neural: ${ttsBackendStatus.engineUsed}`}
                        </span>
                        {ttsBackendStatus.isFallback && onOpenModelManager && (
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 18, fontSize: 9.5, padding: '0 6px' }}
                            onClick={onOpenModelManager}
                          >
                            {zh ? '下载模型' : 'Models'}
                          </button>
                        )}
                      </div>
                      {ttsBackendStatus.backendNote && (
                        <div className="mono" style={{ fontSize: 9.5, opacity: 0.85, marginTop: 2, wordBreak: 'break-word' }}>
                          {ttsBackendStatus.backendNote}
                        </div>
                      )}
                    </div>
                  )}
                  {ttsLastWavPath && (
                    <div className="mono" style={{ fontSize: 9.5, color: 'var(--text-dim)', wordBreak: 'break-all' }}>
                      {ttsLastWavPath.split(/[\\/]/).pop()}
                    </div>
                  )}
                </div>
              )}

              {dockTab === 'audio' && audioSubTab === 'sfx' && (
                <div className="dock-card-grid">
                  {filteredAudio.map((it) => {
                    const isPlay = playingId === it.id
                    return (
                      <div
                        key={it.id}
                        data-testid={`dock-audio-${it.id}`}
                        className={`dock-card${isPlay ? ' active' : ''}`}
                        style={{ cursor: 'default' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 22, padding: '0 6px', fontSize: 10 }}
                            onClick={() => void handleTogglePreview(it)}
                          >
                            {isPlay ? '⏹' : '▶'}
                          </button>
                          <span className="mono" style={{ fontSize: 9.5, color: 'var(--text-dim)' }}>
                            {it.duration.toFixed(1)}s
                          </span>
                        </div>
                        <span className="dock-card-title" title={zh ? it.name_zh : it.name_en}>
                          {zh ? it.name_zh : it.name_en}
                        </span>
                        <button
                          type="button"
                          className="tool-btn active"
                          style={{ width: '100%', height: 22, fontSize: 10, justifyContent: 'center' }}
                          disabled={!it.exists}
                          onClick={() =>
                            void Promise.resolve(
                              onInsertSoundAsset({
                                id: it.id,
                                name: zh ? it.name_zh : it.name_en,
                                absPath: it.absPath,
                                category: it.category,
                                duration: it.duration
                              })
                            )
                          }
                        >
                          {zh ? '＋ 插轨' : '＋ Add'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              {dockTab === 'text' && (
                <>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ width: '100%', justifyContent: 'center', marginBottom: 6 }}
                    onClick={onAddPlainTitle}
                  >
                    {zh ? '＋ 添加默认字幕 / 标题' : '＋ Add Title Overlay'}
                  </button>
                  {onOneClickAutoCaptions && (
                    <button
                      type="button"
                      data-testid="dock-auto-captions-btn"
                      className="tool-btn"
                      style={{ width: '100%', justifyContent: 'center', marginBottom: 8, height: 28 }}
                      onClick={onOneClickAutoCaptions}
                    >
                      <StudioIcon name="spark" size={12} />
                      <span>{zh ? '一键自动识别字幕' : 'One-Click Auto Captions'}</span>
                    </button>
                  )}

                  {filteredTitleLangPresets.length > 0 && (
                    <div style={{ marginBottom: 10 }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: 'var(--text-dim)',
                          marginBottom: 5,
                          letterSpacing: 0.2
                        }}
                      >
                        {wb.dockMultilangPresets}
                      </div>
                      <div className="dock-card-grid">
                        {filteredTitleLangPresets.map((tp) => (
                          <button
                            key={tp.id}
                            type="button"
                            data-testid={`dock-title-preset-${tp.id}`}
                            className="dock-card"
                            onClick={() => onAddTitlePreset?.(tp.id)}
                            title={`${tp.nativeName} (${tp.englishName}) · ${tp.direction.toUpperCase()}`}
                          >
                            <div
                              dir={tp.direction}
                              style={{
                                height: 34,
                                borderRadius: 5,
                                padding: '0 6px',
                                background: `rgba(${Math.round(tp.backdropColor.r * 255)},${Math.round(tp.backdropColor.g * 255)},${Math.round(tp.backdropColor.b * 255)},0.92)`,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 700,
                                fontSize: 11,
                                color: `rgba(${Math.round(tp.textColor.r * 255)},${Math.round(tp.textColor.g * 255)},${Math.round(tp.textColor.b * 255)},1)`,
                                overflow: 'hidden',
                                whiteSpace: 'nowrap',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {tp.sampleText}
                            </div>
                            <span className="dock-card-title">{tp.nativeName}</span>
                            <span className="dock-card-sub mono">
                              {tp.id} · {tp.direction.toUpperCase()}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="dock-card-grid">
                    {filteredTextAnims.map((ta) => (
                      <button
                        key={ta.id}
                        type="button"
                        data-testid={`dock-text-${ta.id}`}
                        className="dock-card"
                        onClick={() =>
                          onApplyTextAnimation(ta.id, ta.sampleText, ta.secondarySample)
                        }
                      >
                        <div
                          style={{
                            height: 36,
                            borderRadius: 5,
                            background: 'linear-gradient(135deg, #1b2232, #101218)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: 12,
                            color: ta.accentRgba
                              ? `rgba(${Math.round(ta.accentRgba.r * 255)},${Math.round(ta.accentRgba.g * 255)},${Math.round(ta.accentRgba.b * 255)},1)`
                              : '#f1f5f9'
                          }}
                        >
                          {ta.sampleText.slice(0, 6)}
                        </div>
                        <span className="dock-card-title">{zh ? ta.nameZh : ta.nameEn}</span>
                        <span className="dock-card-sub mono">{ta.id}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {dockTab === 'fx' && (
                <>
                  <div className="fx-packages-section" data-testid="fx-packages-section">
                    <div className="fx-packages-header">
                      <span className="fx-packages-title">
                        {zh
                          ? `🧩 扩展特效包 (${filteredFxPackages.length})`
                          : `🧩 Declarative FX Packages (${filteredFxPackages.length})`}
                      </span>
                      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          data-testid="fx-packages-reload-btn"
                          className="tool-btn"
                          style={{ height: 20, fontSize: 9.5, padding: '0 6px' }}
                          disabled={fxPackagesLoading}
                          onClick={() => void onReloadFxPackages?.()}
                          title={zh ? '重新扫描 resources/fx-packages 与用户扩展目录' : 'Reload declarative FX packages'}
                        >
                          {fxPackagesLoading ? '…' : zh ? '刷新重载' : 'Reload'}
                        </button>
                        <button
                          type="button"
                          data-testid="fx-packages-test-btn"
                          className="tool-btn"
                          style={{ height: 20, fontSize: 9.5, padding: '0 6px' }}
                          disabled={fxPkgTestBusy}
                          onClick={() => void handleRunFxPackageFixtures()}
                          title={zh ? '执行全部声明式特效包黄金像素与滤镜自检' : 'Run FX package fixtures'}
                        >
                          {fxPkgTestBusy ? '…' : zh ? '运行自检' : 'Run Tests'}
                        </button>
                      </div>
                    </div>

                    {fxPkgTestSummary && (
                      <div
                        data-testid="fx-packages-test-summary"
                        className={`fx-pkg-test-summary mono ${
                          fxPkgTestSummary.ok && fxPkgTestSummary.allPassed ? 'is-ok' : 'is-fail'
                        }`}
                      >
                        {fxPkgTestSummary.error
                          ? fxPkgTestSummary.error
                          : zh
                            ? `自检完成：${fxPkgTestSummary.passed}/${fxPkgTestSummary.total} 夹具通过 (${
                                fxPkgTestSummary.allPassed ? 'ALL PASS' : 'HAS FAILURES'
                              })`
                            : `Fixtures: ${fxPkgTestSummary.passed}/${fxPkgTestSummary.total} passed (${
                                fxPkgTestSummary.allPassed ? 'ALL PASS' : 'HAS FAILURES'
                              })`}
                      </div>
                    )}

                    {filteredFxPackages.length === 0 ? (
                      <div style={{ fontSize: 10, color: 'var(--text-faint)', padding: '4px 2px' }}>
                        {zh
                          ? '未找到声明式特效包，点击「刷新重载」扫描。'
                          : 'No declarative FX packages found. Click Reload to scan.'}
                      </div>
                    ) : (
                      <div className="dock-card-grid">
                        {filteredFxPackages.map((pkg) => {
                          const active = activeFxSet.has(pkg.id) || activeFxSet.has(`pkg:${pkg.id}`)
                          const isAudioPkg = pkg.kind === 'audio'
                          const rep = fxPkgTestSummary?.byId[pkg.id]
                          const title = zh ? pkg.nameZh || pkg.name : pkg.name
                          const desc = zh ? pkg.descriptionZh || pkg.description : pkg.description
                          return (
                            <button
                              key={pkg.id}
                              type="button"
                              data-testid={`fx-package-card-${pkg.id}`}
                              className={`dock-card${active ? ' active' : ''}`}
                              title={`${title} (${pkg.id})\n${desc}`}
                              onClick={() => onApplyFxPackage?.(pkg)}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 4
                                }}
                              >
                                <span className={`fx-pkg-kind-badge mono ${isAudioPkg ? 'is-audio' : 'is-wgsl'}`}>
                                  {isAudioPkg ? 'AUDIO' : 'WGSL'}
                                </span>
                                <span className="mono" style={{ fontSize: 9, color: 'var(--text-faint)' }}>
                                  {rep ? (rep.ok ? `✓ ${rep.passedCount}/${rep.totalCount}` : '✕ FAIL') : pkg.category}
                                </span>
                              </div>
                              <span className="dock-card-title">{title}</span>
                              <span className="fx-pkg-card-desc">{desc}</span>
                              <span className="dock-card-sub mono">{pkg.id}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="dock-card-grid">
                    {filteredFx.map((fx) => {
                      const active = activeFxSet.has(fx.id)
                      const catAccent = FX_CAT_COLOR[fx.category] ?? '#ff4a1c'
                      return (
                        <button
                          key={fx.id}
                          type="button"
                          data-testid={`dock-fx-${fx.id}`}
                          className={`dock-card${active ? ' active' : ''}`}
                          onClick={() => onApplyFx(fx.id)}
                        >
                          <div
                            style={{
                              height: 32,
                              borderRadius: 5,
                              background: `linear-gradient(135deg, ${catAccent}33, #12151f)`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 10.5,
                              fontWeight: 600,
                              color: catAccent
                            }}
                          >
                            {active ? (zh ? '已启用' : 'ON') : fx.category.toUpperCase()}
                          </div>
                          <span className="dock-card-title">{zh ? fx.nameZh : fx.nameEn}</span>
                          <span className="dock-card-sub mono">{fx.id}</span>
                        </button>
                      )
                    })}
                  </div>
                </>
              )}

              {dockTab === 'transitions' && (
                <>
                  <div className="fx-packages-section" data-testid="transition-packages-section">
                    <div className="fx-packages-header">
                      <span className="fx-packages-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <StudioIcon name="spark" size={12} />
                        {zh
                          ? `扩展转场包 (${filteredTransitionPackages.length})`
                          : `Extension Transition Packages (${filteredTransitionPackages.length})`}
                      </span>
                      <button
                        type="button"
                        className="tool-btn"
                        style={{ height: 22, fontSize: 11, padding: '0 6px', flexShrink: 0 }}
                        disabled={fxPackagesLoading}
                        onClick={() => void onReloadFxPackages?.()}
                        title={zh ? '重新扫描声明式转场包目录' : 'Reload declarative transition packages'}
                      >
                        {fxPackagesLoading ? '…' : zh ? '刷新重载' : 'Reload'}
                      </button>
                    </div>
                    {filteredTransitionPackages.length === 0 ? (
                      <div style={{ fontSize: 10, color: 'var(--text-faint)', padding: '4px 2px' }}>
                        {zh
                          ? '未找到声明式转场包，点击「刷新重载」扫描。'
                          : 'No declarative transition packages found. Click Reload to scan.'}
                      </div>
                    ) : (
                      <div className="dock-card-grid">
                        {filteredTransitionPackages.map((pkg) => {
                          const activePkgId =
                            selectedClip?.kind === 'transition'
                              ? selectedClip.transitionClip?.packageId
                              : selectedClip?.transitionIn?.packageId
                          const active = activePkgId === pkg.id
                          const title = zh ? pkg.nameZh || pkg.name : pkg.name
                          const desc = zh ? pkg.descriptionZh || pkg.description : pkg.description
                          return (
                            <button
                              key={pkg.id}
                              type="button"
                              data-testid={`transition-package-card-${pkg.id}`}
                              className={`dock-card${active ? ' active' : ''}`}
                              title={`${title} (${pkg.id})\n${desc}`}
                              onClick={() => onApplyTransitionPackage?.(pkg)}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 4
                                }}
                              >
                                <span className="fx-pkg-kind-badge mono is-trans">WGSL TRANS</span>
                                <span className="mono" style={{ fontSize: 9, color: 'var(--text-faint)' }}>
                                  {pkg.params.length}p
                                </span>
                              </div>
                              <span className="dock-card-title">{title}</span>
                              <span className="fx-pkg-card-desc">{desc}</span>
                              <span className="dock-card-sub mono">{pkg.id}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="dock-card-grid">
                    {filteredTr.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        data-testid={`dock-tr-${tr.id}`}
                        className="dock-card"
                        onClick={() =>
                          trMode === 'clip'
                            ? onAddTransitionClip(tr.id, tr.defaultDuration)
                            : onApplyTransition(tr.id, tr.defaultDuration)
                        }
                      >
                        <div
                          style={{
                            height: 32,
                            borderRadius: 5,
                            background: `linear-gradient(90deg, ${tr.accent}28, #141722, ${tr.accent}44)`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 11,
                            fontWeight: 600,
                            color: tr.accent
                          }}
                        >
                          ⇄ {tr.defaultDuration.toFixed(2)}s
                        </div>
                        <span className="dock-card-title">{zh ? tr.nameZh : tr.nameEn}</span>
                        <span className="dock-card-sub mono">{tr.id}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {dockTab === 'looks' && (
                <div className="dock-card-grid">
                  {filteredLooks.map((lk) => {
                    const active = activeLookId === lk.id
                    return (
                      <button
                        key={lk.id}
                        type="button"
                        data-testid={`dock-look-${lk.id}`}
                        className={`dock-card${active ? ' active' : ''}`}
                        onClick={() => onApplyLook(lk.id)}
                      >
                        <div
                          style={{
                            height: 28,
                            borderRadius: 5,
                            background: `linear-gradient(90deg, ${lk.swatch[0]}, ${lk.swatch[1]}, ${lk.swatch[2]})`
                          }}
                        />
                        <span className="dock-card-title">{zh ? lk.nameZh : lk.id}</span>
                        <span className="dock-card-sub">{lk.id}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {dockTab === 'shapes' && (
                <div className="dock-card-grid">
                  {filteredShapes.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      data-testid={`dock-shape-${sp.id}`}
                      className="dock-card"
                      onClick={() => onAddShape(sp.id)}
                    >
                      <div
                        style={{
                          height: 44,
                          borderRadius: 5,
                          background: 'radial-gradient(circle at 35% 30%, #1d2738, #0f121a)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                      >
                        <ShapeSvgIcon kind={sp.id} size={28} color={sp.accent} />
                      </div>
                      <span className="dock-card-title">{zh ? sp.nameZh : sp.nameEn}</span>
                      <span className="dock-card-sub mono">{sp.id}</span>
                    </button>
                  ))}
                </div>
              )}

              {dockTab === 'generated' && (
                <div className="dock-generated-wrap" data-testid="dock-generated-panel">
                  {generatedTakes.length === 0 ? (
                    <div className="dock-gen-empty" data-testid="dock-generated-empty">
                      <StudioIcon name="clapper" size={26} style={{ color: 'var(--text-faint)' }} />
                      <div className="dock-gen-empty-title">
                        {zh ? '暂无已渲染的制片片段' : 'No rendered studio takes yet'}
                      </div>
                      <div className="dock-gen-empty-sub">
                        {zh
                          ? '在制片台渲染分镜视频后，活跃 Take 会自动汇聚于此，支持一键或拖曳上时间线。'
                          : 'Active takes rendered in the Produce stage appear here for one-click or drag-and-drop editing.'}
                      </div>
                      <button
                        type="button"
                        data-testid="btn-open-produce-stage"
                        className="pill-btn"
                        onClick={() => onOpenProduceStage?.()}
                        disabled={!onOpenProduceStage}
                      >
                        <StudioIcon name="rocket" size={12} />
                        <span>{zh ? '前往制片台渲染' : 'Go to Produce Stage'}</span>
                      </button>
                    </div>
                  ) : filteredGeneratedTakes.length === 0 ? (
                    <div className="dock-gen-empty">
                      <div className="dock-gen-empty-sub">
                        {zh ? '没有匹配当前搜索词的生成片段' : 'No generated takes match your filter'}
                      </div>
                    </div>
                  ) : (
                    <div className="dock-generated-list">
                      {filteredGeneratedTakes.map((entry) => {
                        const isVideoPreview = /\.(mp4|mov|webm|mkv)(\?|#|$)/i.test(entry.previewUrl || '')
                        const resLabel =
                          entry.width && entry.height ? `${entry.width}×${entry.height}` : undefined
                        const durLabel =
                          typeof entry.durationSec === 'number' && Number.isFinite(entry.durationSec)
                            ? `${entry.durationSec.toFixed(1)}s`
                            : undefined
                        return (
                          <div
                            key={`${entry.shotId}-${entry.takeId}`}
                            data-testid={`dock-generated-take-${entry.shotId}-${entry.takeId}`}
                            className={`dock-gen-card${entry.isOutdatedOnTimeline ? ' is-outdated' : ''}`}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                'application/x-directcut-studio-take',
                                JSON.stringify({
                                  shotId: entry.shotId,
                                  shotCode: entry.shotCode,
                                  shotTitle: entry.shotTitle,
                                  takeId: entry.takeId,
                                  takeLabel: entry.takeLabel,
                                  outputPath: entry.outputPath,
                                  durationSec: entry.durationSec
                                })
                              )
                              e.dataTransfer.effectAllowed = 'copy'
                            }}
                            title={`${entry.shotCode} ${entry.shotTitle} · ${entry.takeLabel}`}
                          >
                            <div className="dock-gen-thumb">
                              {entry.previewUrl ? (
                                isVideoPreview ? (
                                  <video
                                    src={entry.previewUrl}
                                    muted
                                    preload="metadata"
                                    className="dock-gen-thumb-media"
                                  />
                                ) : (
                                  <img
                                    src={entry.previewUrl}
                                    alt={entry.shotTitle || entry.shotCode}
                                    className="dock-gen-thumb-media"
                                  />
                                )
                              ) : (
                                <div className="dock-gen-thumb-fallback">
                                  <StudioIcon name="clapper" size={20} />
                                </div>
                              )}
                              <div className="dock-gen-badges-tl mono">
                                <span className="dock-gen-shot-pill">{entry.shotCode}</span>
                                <span className="dock-gen-take-pill">{entry.takeLabel}</span>
                              </div>
                              {entry.isOutdatedOnTimeline ? (
                                <span className="dock-gen-status-pill is-outdated mono">
                                  {zh ? '新版本' : 'NEW'}
                                </span>
                              ) : (entry.onTimelineCount ?? 0) > 0 ? (
                                <span className="dock-gen-status-pill is-on-tl mono">
                                  {zh ? `在轨×${entry.onTimelineCount}` : `TL×${entry.onTimelineCount}`}
                                </span>
                              ) : null}
                              {(durLabel || resLabel) && (
                                <div className="dock-gen-badges-br mono">
                                  {resLabel && <span>{resLabel}</span>}
                                  {durLabel && <span>{durLabel}</span>}
                                </div>
                              )}
                            </div>

                            <div className="dock-gen-meta">
                              <span className="dock-gen-title" title={entry.shotTitle}>
                                {entry.shotTitle || entry.shotCode}
                              </span>
                              <button
                                type="button"
                                data-testid={`btn-push-generated-take-${entry.shotId}`}
                                className="tool-btn active dock-gen-push-btn"
                                disabled={!onPushGeneratedTake}
                                onClick={() => onPushGeneratedTake?.(entry.shotId, entry.takeId)}
                                title={zh ? '将此活跃 Take 添加到当前时间线' : 'Push this active take to timeline'}
                              >
                                <StudioIcon name="plus" size={11} />
                                <span>{zh ? '上时间线' : 'Timeline'}</span>
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
              )
              return railSpec ? (
                <ResourceDockCategoryRail testIdPrefix={railSpec.prefix} categories={railSpec.items} activeId={railSpec.active} onSelect={railSpec.set}>
                  {scrollBody}
                </ResourceDockCategoryRail>
              ) : scrollBody
            })()}
          </div>
        )}
      </div>
    </aside>
  )
})

ResourceDockPane.displayName = 'ResourceDockPane'
