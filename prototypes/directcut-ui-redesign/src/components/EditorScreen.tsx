import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignCenter,
  ArrowRight,
  AudioLines,
  Captions,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  Film,
  FolderOpen,
  Image,
  Layers3,
  Link2,
  Magnet,
  Maximize2,
  Mic2,
  MoreHorizontal,
  MousePointer2,
  Music2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Search,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { MediaArtwork } from './MediaArtwork'
import { Modal } from './Modal'

type DockTab = 'media' | 'audio' | 'text' | 'effects' | 'takes'
type EffectTab = 'fx' | 'transitions' | 'looks' | 'shapes'
type InspectorTab = 'video' | 'audio' | 'speed'
type Art = 'city' | 'forest' | 'portrait' | 'coast' | 'studio' | 'night'

interface TimelineClip {
  id: string
  name: string
  start: number
  duration: number
  track: 'V2' | 'V1' | 'A1'
  color: string
  art?: Art
}

const media = [
  { id: 'm1', name: '城市天际线', meta: '00:04.2 · 4K', art: 'city' as Art },
  { id: 'm2', name: '街道跟拍', meta: '00:03.4 · 4K', art: 'night' as Art },
  { id: 'm3', name: '人物近景', meta: '00:05.2 · 4K', art: 'portrait' as Art },
  { id: 'm4', name: '海岸远景', meta: '00:06.0 · 1080p', art: 'coast' as Art },
  { id: 'm5', name: '林间晨光', meta: '00:04.8 · 4K', art: 'forest' as Art },
  { id: 'm6', name: '产品静物', meta: '00:03.6 · 4K', art: 'studio' as Art },
]

const initialClips: TimelineClip[] = [
  { id: 'title', name: '城市回声', start: 0.4, duration: 3.2, track: 'V2', color: '#9a7566' },
  { id: 'c1', name: '城市天际线', start: 0, duration: 4.2, track: 'V1', color: '#56727a', art: 'city' },
  { id: 'c2', name: '街道跟拍', start: 4.2, duration: 3.4, track: 'V1', color: '#89654f', art: 'night' },
  { id: 'c3', name: '人物近景', start: 7.6, duration: 5.2, track: 'V1', color: '#63745e', art: 'portrait' },
  { id: 'a1', name: '环境氛围 · 城市', start: 0, duration: 12.8, track: 'A1', color: '#426c62' },
]

const effects: Record<EffectTab, string[]> = {
  fx: ['柔和光晕', '胶片颗粒', '镜头虚化', '运动模糊', '边缘暗角', '画面锐化'],
  transitions: ['叠化', '平滑推进', '光效转场', '模糊溶解', '闪白', '匹配切换'],
  looks: ['城市暖调', '清冷电影', '自然肤色', '黑白银盐', '低饱和记录', '日落金调'],
  shapes: ['圆形遮罩', '线性渐变', '矩形色块', '手绘箭头', '重点框选', '分屏遮罩'],
}

const formatTime = (seconds: number) => {
  const safe = Math.max(0, seconds)
  const mins = Math.floor(safe / 60)
  const secs = Math.floor(safe % 60)
  const frames = Math.floor((safe % 1) * 25)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`
}

export function EditorScreen({ projectName, onNotify }: { projectName: string; onNotify: (message: string) => void }) {
  const [dockTab, setDockTab] = useState<DockTab>('media')
  const [effectTab, setEffectTab] = useState<EffectTab>('fx')
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('video')
  const [selectedAsset, setSelectedAsset] = useState('m2')
  const [selectedClip, setSelectedClip] = useState<string | null>('c2')
  const [clips, setClips] = useState<TimelineClip[]>(initialClips)
  const [past, setPast] = useState<TimelineClip[][]>([])
  const [future, setFuture] = useState<TimelineClip[][]>([])
  const [playhead, setPlayhead] = useState(5.3)
  const [playing, setPlaying] = useState(false)
  const [zoom, setZoom] = useState(58)
  const [menu, setMenu] = useState<'insert' | 'snap' | 'ai' | 'more' | null>(null)
  const [snap, setSnap] = useState(true)
  const [linked, setLinked] = useState(true)
  const [activeEffect, setActiveEffect] = useState('城市暖调')
  const [previewArt, setPreviewArt] = useState<Art>('night')
  const [scale, setScale] = useState(100)
  const [rotation, setRotation] = useState(0)
  const [opacity, setOpacity] = useState(100)
  const [volume, setVolume] = useState(82)
  const [speed, setSpeed] = useState(100)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiType, setAiType] = useState<'captions' | 'auto' | 'cleanup'>('captions')
  const [aiQuality, setAiQuality] = useState<'draft' | 'final'>('draft')
  const [aiState, setAiState] = useState<'idle' | 'running' | 'done'>('idle')
  const [exportOpen, setExportOpen] = useState(false)
  const [exportPreset, setExportPreset] = useState('通用 MP4')
  const [advancedExport, setAdvancedExport] = useState(false)
  const [exportState, setExportState] = useState<'idle' | 'working' | 'done'>('idle')
  const [actionToast, setActionToast] = useState<{ message: string; undo?: () => void } | null>(null)
  const [audioPreview, setAudioPreview] = useState<string | null>(null)
  const timelineRef = useRef<HTMLDivElement>(null)

  const currentClip = clips.find((clip) => clip.id === selectedClip) || null
  const visibleDuration = 13.8
  const pxPerSecond = zoom

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setPlayhead((value) => {
        if (value >= 13.8) { setPlaying(false); return 0 }
        return value + 0.08
      })
    }, 80)
    return () => window.clearInterval(timer)
  }, [playing])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
      if (event.code === 'Space' && !aiOpen && !exportOpen && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault(); setPlaying((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [aiOpen, exportOpen])

  useEffect(() => {
    if (!actionToast) return
    const timer = window.setTimeout(() => setActionToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [actionToast])

  const commitClips = (next: TimelineClip[]) => {
    setPast((items) => [...items.slice(-19), clips])
    setFuture([])
    setClips(next)
  }

  const undo = () => {
    if (!past.length) return
    const previous = past[past.length - 1]
    setFuture((items) => [clips, ...items])
    setClips(previous)
    setPast((items) => items.slice(0, -1))
    setActionToast(null)
  }

  const redo = () => {
    if (!future.length) return
    const next = future[0]
    setPast((items) => [...items, clips])
    setClips(next)
    setFuture((items) => items.slice(1))
  }

  const addAsset = (asset: typeof media[number]) => {
    const start = playhead
    const next: TimelineClip = { id: `clip-${Date.now()}`, name: asset.name, start, duration: 4, track: 'V1', color: '#56727a', art: asset.art }
    commitClips([...clips, next])
    setSelectedClip(next.id)
    setPreviewArt(asset.art)
    setActionToast({ message: `已把「${asset.name}」插入主序列 · ${formatTime(start)}`, undo: () => { setClips(clips); setPast((items) => items.slice(0, -1)); setSelectedClip(null) } })
  }

  const splitSelected = () => {
    if (!currentClip || currentClip.track === 'A1') return
    if (playhead <= currentClip.start || playhead >= currentClip.start + currentClip.duration) {
      onNotify('先把播放头放到选中片段内部，再执行分割')
      return
    }
    const leftDuration = playhead - currentClip.start
    const right: TimelineClip = { ...currentClip, id: `${currentClip.id}-split-${Date.now()}`, name: `${currentClip.name} · B`, start: playhead, duration: currentClip.duration - leftDuration }
    commitClips(clips.map((clip) => clip.id === currentClip.id ? { ...clip, duration: leftDuration } : clip).concat(right))
    setSelectedClip(right.id)
    onNotify('已在播放头位置分割片段，可使用撤销恢复')
  }

  const deleteSelected = () => {
    if (!currentClip) return
    commitClips(clips.filter((clip) => clip.id !== currentClip.id))
    setSelectedClip(null)
    onNotify(`已删除「${currentClip.name}」`)
  }

  const addTitle = (name = '新字幕') => {
    const next: TimelineClip = { id: `title-${Date.now()}`, name, start: playhead, duration: 3, track: 'V2', color: '#9a7566' }
    commitClips([...clips, next])
    setSelectedClip(next.id)
    setMenu(null)
    setActionToast({ message: `已添加「${name}」到播放头位置`, undo: () => { setClips(clips); setPast((items) => items.slice(0, -1)); setSelectedClip(null) } })
  }

  const sendTake = (name: string, art: Art) => {
    const next: TimelineClip = { id: `take-${Date.now()}`, name, start: playhead, duration: 4.6, track: 'V1', color: '#6c6852', art }
    commitClips([...clips, next])
    setSelectedClip(next.id)
    setPreviewArt(art)
    setActionToast({ message: `已送入「主序列」V1 · 播放头 ${formatTime(playhead)}`, undo: () => { setClips(clips); setPast((items) => items.slice(0, -1)); setSelectedClip(null) } })
  }

  const openAI = (type: 'captions' | 'auto' | 'cleanup') => {
    setAiType(type); setAiState('idle'); setAiOpen(true); setMenu(null)
  }

  const aiCopy = {
    captions: { title: '自动字幕', text: '识别主序列中的中文语音，字幕将新建到独立字幕轨。', eta: '约 45 秒', model: '本地语音识别' },
    auto: { title: '一键混剪', text: '根据音乐节拍整理选中素材，保留原序列作为可恢复版本。', eta: '约 2 分钟', model: '本地节奏分析' },
    cleanup: { title: '静默清洗', text: '检测黑场与静音，只生成建议，不直接删除原素材。', eta: '约 30 秒', model: '本地画面分析' },
  }[aiType]

  const runAI = () => {
    setAiState('running')
    window.setTimeout(() => {
      setAiState('done')
      onNotify(`${aiCopy.title}已完成，结果可在时间线中检查`)
    }, 1300)
  }

  const runExport = () => {
    setExportState('working')
    window.setTimeout(() => { setExportState('done'); onNotify('演示导出已完成，文件位置与结果均已反馈') }, 1500)
  }

  const applyEffect = (name: string) => {
    setActiveEffect(name)
    if (effectTab === 'shapes') addTitle(name)
    else onNotify(`已向${currentClip ? `「${currentClip.name}」` : '预览画面'}应用「${name}」`)
  }

  const timelineClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current) return
    const rect = timelineRef.current.getBoundingClientRect()
    setPlayhead(Math.max(0, Math.min(visibleDuration, (event.clientX - rect.left) / pxPerSecond)))
  }

  const dockTabs = [
    { id: 'media' as DockTab, label: '媒体', icon: Film },
    { id: 'audio' as DockTab, label: '音频', icon: Music2 },
    { id: 'text' as DockTab, label: '文本', icon: Type },
    { id: 'effects' as DockTab, label: '效果', icon: WandSparkles },
    { id: 'takes' as DockTab, label: '生成片段', icon: Clapperboard },
  ]

  const currentTime = useMemo(() => formatTime(playhead), [playhead])

  return (
    <div className="editor-screen">
      <div className="editor-projectbar">
        <div className="sequence-tabs"><button className="active">主序列 <span>1080p</span></button><button onClick={() => onNotify('已切换到「竖屏分发版」演示序列')}>竖屏分发版 <span>9:16</span></button><button className="sequence-add" onClick={() => onNotify('已创建空白序列演示')} aria-label="新建序列"><Plus size={14} /></button></div>
        <div className="editor-project-actions"><span>{projectName}</span><button className="primary-button export-button" onClick={() => { setExportState('idle'); setExportOpen(true) }}><Upload size={14} />导出</button></div>
      </div>

      <div className="editor-grid">
        <aside className="resource-dock">
          <nav className="dock-tabs" aria-label="剪辑资源">
            {dockTabs.map((tab) => { const Icon = tab.icon; return <button key={tab.id} className={dockTab === tab.id ? 'active' : ''} onClick={() => setDockTab(tab.id)}><Icon size={15} /><span>{tab.label}</span>{tab.id === 'takes' && <i />}</button> })}
          </nav>
          <div className="dock-search"><Search size={13} /><input aria-label="搜索资源" placeholder={dockTab === 'takes' ? '搜索镜头或 Take…' : '搜索当前资源…'} /><button onClick={() => onNotify('资源筛选菜单已就绪')} aria-label="筛选资源"><SlidersHorizontal size={13} /></button></div>
          <div className="dock-content">
            {dockTab === 'media' && <>
              <div className="dock-section-head"><span>项目素材 <b>6</b></span><button onClick={() => onNotify('可通过开始页的「导入素材剪辑」添加本机文件')}><Plus size={13} />导入</button></div>
              <div className="media-list">{media.map((asset) => <div className={`media-item${selectedAsset === asset.id ? ' selected' : ''}`} key={asset.id}>
                <button className="media-select" onClick={() => { setSelectedAsset(asset.id); setPreviewArt(asset.art) }}><MediaArtwork variant={asset.art} /><span><b>{asset.name}</b><small>{asset.meta}</small></span></button>
                <button className="media-add" onClick={() => addAsset(asset)} aria-label={`将 ${asset.name} 插入时间线`} title="插入播放头位置"><Plus size={13} /></button>
              </div>)}</div>
            </>}
            {dockTab === 'audio' && <div className="audio-list">
              {['城市环境氛围', '轻节奏电子脉冲', '温暖钢琴铺垫'].map((name, index) => <div className="audio-item" key={name}><button onClick={() => setAudioPreview(audioPreview === name ? null : name)} aria-label={`试听 ${name}`}>{audioPreview === name ? <Pause size={14} /> : <Play size={14} />}</button><span><b>{name}</b><small>{['00:32', '01:48', '02:12'][index]} · {['环境声', 'BGM', 'BGM'][index]}</small></span><button onClick={() => { const clip: TimelineClip = { id: `audio-${Date.now()}`, name, start: playhead, duration: 6, track: 'A1', color: '#426c62' }; commitClips([...clips, clip]); onNotify(`已把「${name}」添加到 A1 轨`) }}><Plus size={14} /></button></div>)}
              <button className="voiceover-card" onClick={() => openAI('captions')}><Mic2 size={17} /><span><b>语音与旁白</b><small>录音、TTS 与自动字幕</small></span><ChevronRight size={15} /></button>
            </div>}
            {dockTab === 'text' && <div className="text-presets">
              {['简洁说明字幕', '纪录片章节标题', '底部对白字幕', '竖屏重点标题'].map((name, index) => <button key={name} onClick={() => addTitle(name)}><span className={`type-sample type-${index}`}>Aa<span>城市回声</span></span><span><b>{name}</b><small>点击添加到播放头</small></span><Plus size={14} /></button>)}
            </div>}
            {dockTab === 'effects' && <>
              <div className="effect-tabs">{([{ id: 'fx', label: '特效' }, { id: 'transitions', label: '转场' }, { id: 'looks', label: '滤镜' }, { id: 'shapes', label: '形状' }] as Array<{ id: EffectTab; label: string }>).map((tab) => <button key={tab.id} className={effectTab === tab.id ? 'active' : ''} onClick={() => setEffectTab(tab.id)}>{tab.label}</button>)}</div>
              <div className="effect-grid">{effects[effectTab].map((name, index) => <button key={name} className={activeEffect === name ? 'active' : ''} onClick={() => applyEffect(name)}><span className={`effect-preview effect-${index}`}><i /><i /><i /></span><b>{name}</b></button>)}</div>
              <p className="dock-hint">选择效果后可在右侧检视器继续调整，不会覆盖原始素材。</p>
            </>}
            {dockTab === 'takes' && <div className="take-list">
              <div className="take-status"><span><Sparkles size={13} />3 个镜头已就绪</span><small>来自镜头生成</small></div>
              {[{ name: 'S03 · 城市醒来', art: 'city' as Art, tag: 'Final' }, { name: 'S07 · 主角转身', art: 'portrait' as Art, tag: 'Draft' }].map((take) => <div className="take-card" key={take.name}><MediaArtwork variant={take.art} /><div><span><b>{take.name}</b><small>{take.tag} · 00:04.6</small></span><button onClick={() => setPreviewArt(take.art)} aria-label={`预览 ${take.name}`}><Play size={13} /></button></div><button className="take-insert" onClick={() => sendTake(take.name, take.art)}>送入时间线<ArrowRight size={13} /></button></div>)}
              <button className="secondary-button full-width" onClick={() => onNotify('镜头生成阶段可在左侧阶段导航中查看')}>管理全部生成片段</button>
            </div>}
          </div>
        </aside>

        <section className="viewer-panel">
          <div className="panel-caption"><span>节目监视器</span><span>主序列 · 25 fps</span></div>
          <div className={`viewer-canvas${playing ? ' playing' : ''}`}>
            <MediaArtwork variant={previewArt} />
            <div className="viewer-safe" aria-hidden="true"><i /><i /></div>
            <span className="viewer-resolution">1920 × 1080</span>
            <span className="viewer-look">{activeEffect}</span>
          </div>
          <div className="transport">
            <span className="timecode">{currentTime}<small> / 00:13:20</small></span>
            <div><button onClick={() => setPlayhead(0)} aria-label="回到开头"><SkipBack size={16} /></button><button className="play-button" onClick={() => setPlaying((value) => !value)} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button><button onClick={() => setPlayhead(visibleDuration)} aria-label="跳到结尾"><SkipForward size={16} /></button></div>
            <div className="transport-right"><button onClick={() => onNotify(`预览音量 ${volume}%`)} aria-label="预览音量"><Volume2 size={15} /></button><button onClick={() => onNotify('已切换适应窗口预览')} aria-label="适应窗口"><Maximize2 size={15} /></button></div>
          </div>
          <div className="viewer-note"><span><MousePointer2 size={12} />点击时间线片段查看上下文参数</span><kbd>Space 播放</kbd></div>
        </section>

        <aside className="inspector-panel">
          <div className="panel-caption"><span>检视器</span><button onClick={() => onNotify('检视器设置已打开')} aria-label="检视器设置"><Settings2 size={13} /></button></div>
          <div className="inspector-selection">{currentClip ? <><span className="selection-art">{currentClip.art ? <MediaArtwork variant={currentClip.art} /> : <Type size={19} />}</span><span><b>{currentClip.name}</b><small>{currentClip.track} · {currentClip.duration.toFixed(1)} 秒</small></span></> : <><span className="selection-art"><MousePointer2 size={18} /></span><span><b>未选择片段</b><small>选择片段以编辑参数</small></span></>}</div>
          <div className="inspector-tabs">{(['video', 'audio', 'speed'] as InspectorTab[]).map((tab) => <button className={inspectorTab === tab ? 'active' : ''} key={tab} onClick={() => setInspectorTab(tab)}>{tab === 'video' ? '视频' : tab === 'audio' ? '音频' : '速度'}</button>)}</div>
          {inspectorTab === 'video' && <div className="inspector-controls">
            <div className="control-section"><button className="control-title" onClick={() => onNotify('变换参数支持直接输入精确数值')}><ChevronDown size={13} />变换<RotateCcw size={12} /></button><label>缩放 <span>{scale}%</span><input type="range" min="50" max="160" value={scale} onChange={(event) => setScale(Number(event.target.value))} /></label><label>旋转 <span>{rotation}°</span><input type="range" min="-45" max="45" value={rotation} onChange={(event) => setRotation(Number(event.target.value))} /></label><label>不透明度 <span>{opacity}%</span><input type="range" min="0" max="100" value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} /></label></div>
            <div className="control-section"><button className="control-title" onClick={() => setDockTab('effects')}><ChevronDown size={13} />画面效果<ChevronRight size={12} /></button><button className="active-look" onClick={() => { setDockTab('effects'); setEffectTab('looks') }}><span className="look-dot" />{activeEffect}<ChevronRight size={13} /></button></div>
            <button className="reset-button" onClick={() => { setScale(100); setRotation(0); setOpacity(100); onNotify('已还原当前片段的变换参数') }}><RotateCcw size={13} />还原变换</button>
          </div>}
          {inspectorTab === 'audio' && <div className="inspector-controls"><div className="control-section"><div className="control-title"><Volume2 size={13} />片段音量</div><label>增益 <span>{volume}%</span><input type="range" min="0" max="120" value={volume} onChange={(event) => setVolume(Number(event.target.value))} /></label><button className="secondary-button full-width" onClick={() => openAI('cleanup')}><AudioLines size={14} />检测静音与峰值</button></div></div>}
          {inspectorTab === 'speed' && <div className="inspector-controls"><div className="control-section"><div className="control-title"><Film size={13} />时间重映射</div><label>播放速度 <span>{speed}%</span><input type="range" min="25" max="200" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} /></label><p className="control-help">调整后片段时长将同步变化；原素材保持不变。</p></div></div>}
        </aside>
      </div>

      <section className="timeline-panel">
        <div className="timeline-toolbar">
          <div className="timeline-tools">
            <div className="segmented-tools"><button className="active" onClick={() => onNotify('选择工具 · V')} aria-label="选择工具" title="选择工具 (V)"><MousePointer2 size={15} /></button><button onClick={() => onNotify('切割工具 · C；也可直接在播放头分割')} aria-label="切割工具" title="切割工具 (C)"><Scissors size={15} /></button></div>
            <span className="tool-divider" />
            <button onClick={splitSelected} disabled={!currentClip || currentClip.track === 'A1'} title="在播放头分割选中片段"><Scissors size={14} /><span>分割</span></button>
            <button onClick={deleteSelected} disabled={!currentClip} title="删除选中片段"><Trash2 size={14} /><span>删除</span></button>
            <button onClick={undo} disabled={!past.length} title="撤销"><Undo2 size={14} /><span>撤销</span></button>
            <button onClick={redo} disabled={!future.length} title="重做" aria-label="重做"><Redo2 size={14} /></button>
            <span className="tool-divider" />
            <div className="menu-anchor"><button className={menu === 'insert' ? 'active' : ''} onClick={() => setMenu(menu === 'insert' ? null : 'insert')}><Plus size={14} /><span>插入</span><ChevronDown size={12} /></button>{menu === 'insert' && <div className="tool-menu"><button onClick={() => addTitle()}><Type size={14} />字幕标题<span>播放头</span></button><button onClick={() => { addTitle('纯色遮罩'); setMenu(null) }}><Image size={14} />纯色遮罩</button><button onClick={() => { onNotify('已添加一条视频轨'); setMenu(null) }}><Layers3 size={14} />添加视频轨</button><button onClick={() => { onNotify('旁白录音已准备，点击时间线可继续编辑'); setMenu(null) }}><Mic2 size={14} />旁白录音</button></div>}</div>
          </div>
          <div className="timeline-tools right">
            <div className="menu-anchor"><button className={menu === 'snap' ? 'active' : ''} onClick={() => setMenu(menu === 'snap' ? null : 'snap')}><Magnet size={14} /><span>吸附与联动</span><ChevronDown size={12} /></button>{menu === 'snap' && <div className="tool-menu align-right"><button onClick={() => setSnap((value) => !value)}><Magnet size={14} />吸附<span>{snap ? <Check size={14} /> : '关'}</span></button><button onClick={() => setLinked((value) => !value)}><Link2 size={14} />音视频联动<span>{linked ? <Check size={14} /> : '关'}</span></button><button onClick={() => onNotify('帧对齐已开启')}><AlignCenter size={14} />帧对齐<span>25 fps</span></button></div>}</div>
            <div className="menu-anchor"><button className={`ai-tools-button${menu === 'ai' ? ' active' : ''}`} onClick={() => setMenu(menu === 'ai' ? null : 'ai')}><Sparkles size={14} /><span>AI 工具</span><ChevronDown size={12} /></button>{menu === 'ai' && <div className="tool-menu align-right ai-menu"><button onClick={() => openAI('captions')}><Captions size={15} /><span><b>自动字幕</b><small>本地识别 · 独立字幕轨</small></span></button><button onClick={() => openAI('auto')}><WandSparkles size={15} /><span><b>一键混剪</b><small>节拍分析 · 保留原版本</small></span></button><button onClick={() => openAI('cleanup')}><AudioLines size={15} /><span><b>静默清洗</b><small>先给建议，不直接删除</small></span></button></div>}</div>
            <div className="menu-anchor"><button onClick={() => setMenu(menu === 'more' ? null : 'more')} aria-label="更多时间线操作"><MoreHorizontal size={16} /></button>{menu === 'more' && <div className="tool-menu align-right"><button onClick={() => { onNotify('已复制主序列为新版本'); setMenu(null) }}><Copy size={14} />复制序列</button><button onClick={() => { onNotify('工程体检完成：未发现离线素材'); setMenu(null) }}><CheckCircle2 size={14} />工程体检</button></div>}</div>
            <div className="zoom-control"><button onClick={() => setZoom(Math.max(38, zoom - 10))} aria-label="缩小时间线"><ZoomOut size={14} /></button><input aria-label="时间线缩放" type="range" min="38" max="88" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /><button onClick={() => setZoom(Math.min(88, zoom + 10))} aria-label="放大时间线"><ZoomIn size={14} /></button></div>
          </div>
        </div>
        <div className="timeline-body">
          <div className="track-labels"><div className="ruler-label">主序列</div><div><b>V2</b><span>字幕</span></div><div><b>V1</b><span>画面</span></div><div><b>A1</b><span>声音</span></div></div>
          <div className="timeline-scroll">
            <div className="timeline-content" ref={timelineRef} style={{ width: `${visibleDuration * pxPerSecond + 60}px` }} onClick={timelineClick}>
              <div className="time-ruler">{Array.from({ length: 15 }, (_, index) => <span key={index} style={{ left: `${index * pxPerSecond}px` }}>{index % 2 === 0 ? `00:${String(index).padStart(2, '0')}` : ''}</span>)}</div>
              {(['V2', 'V1', 'A1'] as const).map((track) => <div className={`timeline-track track-${track.toLowerCase()}`} key={track}>{clips.filter((clip) => clip.track === track).sort((a, b) => a.start - b.start).map((clip) => <button key={clip.id} className={`timeline-clip${selectedClip === clip.id ? ' selected' : ''}`} style={{ left: `${clip.start * pxPerSecond}px`, width: `${Math.max(38, clip.duration * pxPerSecond - 3)}px`, '--clip-color': clip.color } as React.CSSProperties} onClick={(event) => { event.stopPropagation(); setSelectedClip(clip.id); if (clip.art) setPreviewArt(clip.art) }}><span>{clip.name}</span><small>{clip.duration.toFixed(1)}s</small>{track === 'A1' && <i className="waveform" />}</button>)}</div>)}
              <div className="playhead" style={{ left: `${playhead * pxPerSecond}px` }}><i /></div>
            </div>
          </div>
        </div>
        <div className="timeline-footer"><span><i className={snap ? 'on' : ''} />吸附{snap ? '开启' : '关闭'}</span><span>已选 {currentClip ? currentClip.name : '无'}</span><span className="timeline-footer-right">{clips.length} 个片段 · 00:13.8</span></div>
      </section>

      {menu && <button className="menu-dismiss" onClick={() => setMenu(null)} aria-label="关闭菜单" />}

      {aiOpen && <Modal title={aiCopy.title} description={aiCopy.text} onClose={() => setAiOpen(false)}>
        {aiState === 'idle' && <>
          <div className="quality-switch"><button className={aiQuality === 'draft' ? 'active' : ''} onClick={() => setAiQuality('draft')}><b>Draft 草稿</b><small>更快完成，便于检查</small></button><button className={aiQuality === 'final' ? 'active' : ''} onClick={() => setAiQuality('final')}><b>Final 高质量</b><small>更精细，耗时更长</small></button></div>
          <dl className="preflight-list"><div><dt>使用模型</dt><dd>{aiCopy.model}</dd></div><div><dt>预计耗时</dt><dd>{aiQuality === 'draft' ? aiCopy.eta : '约 4 分钟'}</dd></div><div><dt>预算影响</dt><dd>本地运行 · ¥0.00</dd></div><div><dt>结果位置</dt><dd>主序列 · 独立可编辑结果</dd></div></dl>
          <div className="safe-note"><CheckCircle2 size={15} />原工程和现有时间线不会被覆盖，操作后可撤销。</div>
          <button className="primary-button full-width" onClick={runAI}><Sparkles size={15} />开始{aiCopy.title}</button>
        </>}
        {aiState === 'running' && <div className="operation-state"><span className="operation-pulse"><Sparkles size={22} /></span><h3>正在处理，可继续编辑</h3><p>任务已加入统一任务中心，关闭此窗口不会中断。</p><div className="progress-track"><i style={{ width: '64%' }} /></div><small>预计剩余 18 秒 · 本地运行</small></div>}
        {aiState === 'done' && <div className="operation-state"><span className="success-icon"><Check size={24} /></span><h3>{aiCopy.title}已完成</h3><p>结果已生成，但未替你应用高风险修改。请检查后确认。</p><button className="primary-button full-width" onClick={() => { setAiOpen(false); addTitle('自动字幕 · 已识别') }}>查看并应用到时间线</button><button className="text-button" onClick={() => setAiState('idle')}>重新设置</button></div>}
      </Modal>}

      {exportOpen && <Modal title="导出作品" description="先选择发布目标，高级编码参数按需展开" onClose={() => setExportOpen(false)} wide>
        {exportState === 'idle' && <div className="export-layout"><div className="export-presets">{['通用 MP4', '抖音 · 竖屏', 'B 站 · 横屏', '高质量母版'].map((preset) => <button className={exportPreset === preset ? 'active' : ''} key={preset} onClick={() => setExportPreset(preset)}><span>{preset === '抖音 · 竖屏' ? '9:16' : preset === '高质量母版' ? '4K' : 'HD'}</span><b>{preset}</b>{exportPreset === preset && <Check size={14} />}</button>)}</div><div className="export-summary"><h3>{exportPreset}</h3><dl className="preflight-list"><div><dt>画面</dt><dd>{exportPreset === '抖音 · 竖屏' ? '1080 × 1920' : exportPreset === '高质量母版' ? '3840 × 2160' : '1920 × 1080'} · 25 fps</dd></div><div><dt>时长</dt><dd>00:13.8</dd></div><div><dt>预计大小</dt><dd>{exportPreset === '高质量母版' ? '186 MB' : '28 MB'}</dd></div></dl><div className="export-check"><CheckCircle2 size={15} /><span><b>导出前检查通过</b><small>无离线素材 · 无丢失字体 · 音频峰值正常</small></span></div><button className="advanced-toggle" onClick={() => setAdvancedExport((value) => !value)} aria-expanded={advancedExport}><Settings2 size={14} />高级编码设置<ChevronDown size={14} /></button>{advancedExport && <div className="advanced-settings"><label>编码器<select><option>H.264 · 硬件加速</option><option>HEVC · 10-bit</option><option>ProRes 422</option></select></label><label>色彩空间<select><option>Rec.709</option><option>HDR · HLG</option><option>HDR · PQ</option></select></label></div>}<button className="primary-button full-width" onClick={runExport}><Upload size={15} />开始导出</button></div></div>}
        {exportState === 'working' && <div className="operation-state"><span className="operation-pulse"><Upload size={22} /></span><h3>正在导出 {exportPreset}</h3><p>可以继续剪辑；任务中心会持续显示进度。</p><div className="progress-track"><i style={{ width: '72%' }} /></div><small>72% · 预计还需 8 秒</small></div>}
        {exportState === 'done' && <div className="operation-state"><span className="success-icon"><Check size={24} /></span><h3>导出完成</h3><p>城市回声_主序列.mp4 · 演示结果</p><div className="export-result"><Film size={20} /><span><b>1920 × 1080 · 25 fps</b><small>文件已保存到本机演示目录</small></span></div><button className="primary-button full-width" onClick={() => onNotify('已打开演示文件所在位置')}><FolderOpen size={15} />打开所在文件夹</button><button className="secondary-button full-width" onClick={() => setExportOpen(false)}>返回剪辑</button></div>}
      </Modal>}

      {actionToast && <div className="editor-toast" role="status"><CheckCircle2 size={16} /><span>{actionToast.message}</span><button onClick={() => { actionToast.undo?.(); setActionToast(null) }}>撤销</button><button onClick={() => setActionToast(null)} aria-label="关闭"><X size={13} /></button></div>}
    </div>
  )
}
