import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Bell,
  Boxes,
  Check,
  ChevronRight,
  Clapperboard,
  Command,
  Film,
  FolderOpen,
  GitBranch,
  House,
  Music2,
  Search,
  Settings2,
  Share2,
  Sparkles,
  X,
} from 'lucide-react'
import { StartScreen } from './components/StartScreen'
import { EditorScreen } from './components/EditorScreen'
import { Modal } from './components/Modal'
import './App.css'

type StageId = 'start' | 'assets' | 'storyboard' | 'produce' | 'edit' | 'deliver' | 'music'
type ModalId = 'command' | 'tasks' | 'import' | 'open' | null

const stages: Array<{ id: StageId; label: string; en: string; icon: typeof House; key: string }> = [
  { id: 'start', label: '开始', en: 'Home', icon: House, key: '1' },
  { id: 'assets', label: '资产', en: 'Assets', icon: Boxes, key: '2' },
  { id: 'storyboard', label: '分镜编排', en: 'Board', icon: GitBranch, key: '3' },
  { id: 'produce', label: '镜头生成', en: 'Produce', icon: Clapperboard, key: '4' },
  { id: 'edit', label: '剪辑', en: 'Edit', icon: Film, key: '5' },
  { id: 'deliver', label: '交付', en: 'Deliver', icon: Share2, key: '6' },
  { id: 'music', label: '音乐', en: 'Music', icon: Music2, key: '7' },
]

const stageNotes: Record<Exclude<StageId, 'start' | 'edit'>, { title: string; text: string; next: string }> = {
  assets: { title: '资产已按项目归集', text: '人物、场景、道具与声音会在这里形成统一资产上下文。此原型聚焦开始与剪辑主路径。', next: '查看素材剪辑' },
  storyboard: { title: '分镜编排', text: '画布与故事板列表将作为等价视图，按场景组织镜头，并保留依赖关系的高级控制。', next: '进入镜头剪辑' },
  produce: { title: '镜头生成', text: '生成前明确 Draft／Final、模型、预计耗时与预算影响，完成后可追踪送入哪条序列。', next: '查看生成片段' },
  deliver: { title: '交付设置', text: '以平台预设为默认，高级编码参数按需展开。可在剪辑页右上角体验完整导出原型。', next: '返回剪辑并导出' },
  music: { title: '音乐创作', text: '写词、作曲、试听、混音与送入时间线形成连续路径，同时保持独立创作空间。', next: '送回视频时间线' },
}

function App() {
  const [stage, setStage] = useState<StageId>(() => new URLSearchParams(window.location.search).get('view') === 'edit' ? 'edit' : 'start')
  const [projectName, setProjectName] = useState('城市回声 · 品牌短片')
  const [modal, setModal] = useState<ModalId>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [light, setLight] = useState(false)
  const [query, setQuery] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const notify = (message: string) => setToast(message)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setModal('command')
      }
      if ((event.ctrlKey || event.metaKey) && /^[1-7]$/.test(event.key) && !modal) {
        event.preventDefault()
        setStage(stages[Number(event.key) - 1].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal])

  const commands = useMemo(() => [
    { label: '继续当前工程', hint: '城市回声 · 品牌短片', action: () => setStage('edit') },
    { label: '导入素材剪辑', hint: '创建快速剪辑工程', action: () => setModal('import') },
    { label: '新建 AI 制片工程', hint: '从想法或剧本开始', action: () => { setProjectName('未命名 AI 制片'); setStage('storyboard') } },
    { label: '打开任务中心', hint: '查看生成与导出任务', action: () => setModal('tasks') },
    { label: '切换界面明暗', hint: '检查不同阅读环境下的层级', action: () => setLight((value) => !value) },
  ].filter((item) => `${item.label}${item.hint}`.toLowerCase().includes(query.toLowerCase())), [query])

  const runCommand = (action: () => void) => {
    action()
    setQuery('')
    if (modal === 'command') setModal(null)
  }

  const handleFile = (file?: File) => {
    if (!file) return
    setProjectName(file.name.replace(/\.[^.]+$/, ''))
    setModal(null)
    setStage('edit')
    notify(`已载入「${file.name}」的演示工程`)
  }

  return (
    <div className={`app-shell${light ? ' light' : ''}`}>
      <header className="topbar">
        <div className="brand" aria-label="DirectCut UI 改版原型">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">DirectCut</span>
          <span className="concept-badge">UI CONCEPT</span>
        </div>
        <button className="project-switch" onClick={() => setStage('start')} aria-label="返回开始页">
          <span>{stage === 'start' ? '启动台' : projectName}</span>
          <ChevronRight size={13} />
          <span className="project-section">{stages.find((item) => item.id === stage)?.label}</span>
        </button>
        <div className="topbar-actions">
          <span className="save-state"><Check size={12} /> 已保存到本机</span>
          <button className="command-trigger" onClick={() => setModal('command')}>
            <Search size={14} /><span>搜索命令</span><kbd>Ctrl K</kbd>
          </button>
          <button className="icon-button" onClick={() => setLight((value) => !value)} aria-label="切换明暗主题" title="切换明暗主题">
            <Settings2 size={16} />
          </button>
          <button className="icon-button notification-button" onClick={() => setModal('tasks')} aria-label="打开任务中心" title="任务中心">
            <Bell size={16} /><span className="notification-dot" />
          </button>
        </div>
      </header>

      <nav className="stage-rail" aria-label="创作阶段">
        <div className="stage-list">
          {stages.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                className={`stage-item${stage === item.id ? ' active' : ''}`}
                onClick={() => setStage(item.id)}
                aria-current={stage === item.id ? 'page' : undefined}
                title={`${item.label} · Ctrl+${item.key}`}
              >
                <Icon size={18} strokeWidth={1.6} />
                <span className="stage-copy"><b>{item.label}</b><small>{item.en}</small></span>
                <kbd>{item.key}</kbd>
              </button>
            )
          })}
        </div>
        <div className="rail-foot"><span className="local-pulse" />本地优先</div>
      </nav>

      <main className="app-main">
        {stage === 'start' && (
          <StartScreen
            projectName={projectName}
            onContinue={() => setStage('edit')}
            onImport={() => setModal('import')}
            onOpen={() => setModal('open')}
            onAI={() => { setProjectName('未命名 AI 制片'); setStage('storyboard'); notify('已创建 AI 制片工程，先从一个想法开始') }}
            onMusic={() => setStage('music')}
            onTemplate={(name) => { setProjectName(name); setStage('edit'); notify(`已用「${name}」创建演示工程`) }}
          />
        )}
        {stage === 'edit' && <EditorScreen projectName={projectName} onNotify={notify} />}
        {stage !== 'start' && stage !== 'edit' && (
          <section className="stage-placeholder">
            <div className="placeholder-index">{stages.find((item) => item.id === stage)?.key.padStart(2, '0')}</div>
            <p className="eyebrow">WORKFLOW STAGE</p>
            <h1>{stageNotes[stage].title}</h1>
            <p>{stageNotes[stage].text}</p>
            <div className="placeholder-flow">
              <span>当前工程</span><ChevronRight size={15} /><strong>{stageNotes[stage].title}</strong><ChevronRight size={15} /><span>剪辑</span>
            </div>
            <button className="primary-button" onClick={() => setStage('edit')}>
              {stageNotes[stage].next}<ChevronRight size={16} />
            </button>
            <button className="text-button" onClick={() => setStage('start')}>返回开始页</button>
          </section>
        )}
      </main>

      <footer className="statusbar">
        <span><span className="status-ok" />工程正常</span>
        <button onClick={() => setModal('tasks')}>任务 1</button>
        <span className="status-spacer" />
        <span>1920 × 1080</span><span>25 fps</span><span>DirectCut 2.10 · 原型</span>
      </footer>

      {modal === 'command' && (
        <Modal title="命令面板" description="搜索目标、阶段与常用操作" onClose={() => { setModal(null); setQuery('') }} wide>
          <div className="command-search"><Search size={17} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入要执行的操作…" /></div>
          <div className="command-results">
            {commands.length ? commands.map((item) => (
              <button key={item.label} onClick={() => runCommand(item.action)}><Command size={15} /><span><b>{item.label}</b><small>{item.hint}</small></span><ChevronRight size={15} /></button>
            )) : <div className="empty-result">没有匹配的命令，试试“剪辑”或“任务”。</div>}
          </div>
        </Modal>
      )}

      {modal === 'tasks' && (
        <Modal title="任务中心" description="创作任务与系统状态集中在这里" onClose={() => setModal(null)}>
          <div className="task-item">
            <span className="task-icon"><AudioLines size={17} /></span>
            <div><b>自动字幕 · 城市回声</b><p>正在识别中文语音，已保留当前编辑内容。</p><div className="progress-track"><i style={{ width: '68%' }} /></div><small>68% · 预计还需 12 秒</small></div>
          </div>
          <div className="task-item complete">
            <span className="task-icon"><Check size={17} /></span>
            <div><b>代理媒体已就绪</b><p>6 个素材 · 4K 剪辑使用流畅代理，不影响导出质量。</p></div>
          </div>
          <button className="secondary-button full-width" onClick={() => { setModal(null); setStage('edit'); notify('已定位到执行自动字幕的序列') }}>查看关联序列</button>
        </Modal>
      )}

      {(modal === 'import' || modal === 'open') && (
        <Modal
          title={modal === 'import' ? '导入素材，直接开始剪辑' : '打开本地工程'}
          description={modal === 'import' ? '无需配置 AI 引擎。素材仅在本机处理，可先使用演示素材体验。' : '支持 .dcut 工程；此原型不会上传或修改你的文件。'}
          onClose={() => setModal(null)}
        >
          <input ref={fileRef} className="visually-hidden" type="file" accept={modal === 'open' ? '.dcut' : 'video/*,audio/*,image/*'} onChange={(event) => handleFile(event.target.files?.[0])} />
          <button className="drop-zone" onClick={() => fileRef.current?.click()}>
            <FolderOpen size={26} /><b>{modal === 'import' ? '选择视频、音频或图片' : '选择 .dcut 工程文件'}</b><span>点击浏览本机文件</span>
          </button>
          <div className="modal-divider"><span>或</span></div>
          <button className="primary-button full-width" onClick={() => { setProjectName(modal === 'import' ? '新建快速剪辑' : '城市回声 · 品牌短片'); setModal(null); setStage('edit'); notify('演示素材已就绪，可直接体验剪辑操作') }}>
            <Sparkles size={16} />使用演示素材进入剪辑
          </button>
        </Modal>
      )}

      {toast && <div className="toast" role="status"><Check size={15} /><span>{toast}</span><button onClick={() => setToast(null)} aria-label="关闭通知"><X size={14} /></button></div>}
    </div>
  )
}

export default App
