import { useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock3,
  FilePlus2,
  Film,
  FolderOpen,
  Lightbulb,
  Music2,
  Play,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react'
import { MediaArtwork } from './MediaArtwork'

interface StartScreenProps {
  projectName: string
  onContinue: () => void
  onImport: () => void
  onOpen: () => void
  onAI: () => void
  onMusic: () => void
  onTemplate: (name: string) => void
}

const recent = [
  { name: '周末骑行日志', meta: '9:16 · 00:42', time: '昨天 21:16', art: 'coast' as const },
  { name: '新产品发布会', meta: '16:9 · 02:18', time: '12 月 21 日', art: 'studio' as const },
  { name: '山间旅馆手记', meta: '16:9 · 01:06', time: '12 月 18 日', art: 'forest' as const },
]

const templates = [
  { name: '短剧 · 情绪反转', category: 'AI 制片', detail: '人物一致性、12 镜头分镜、对白字幕与竖屏交付', time: '约 8 分钟', art: 'portrait' as const },
  { name: '产品 · 网站宣传片', category: '快速生成', detail: '网页截图驱动、多轨节奏剪辑、自动文案与背景音乐', time: '约 3 分钟', art: 'night' as const },
  { name: '音乐 · 歌词 MV', category: '音乐视频', detail: '从歌曲草稿生成画面，歌词与节拍自动对齐', time: '约 6 分钟', art: 'coast' as const },
]

export function StartScreen({ projectName, onContinue, onImport, onOpen, onAI, onMusic, onTemplate }: StartScreenProps) {
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [expandedTemplate, setExpandedTemplate] = useState<number | null>(null)

  return (
    <div className="start-screen">
      <section className="start-heading">
        <div>
          <p className="eyebrow">LOCAL-FIRST CREATIVE WORKSPACE</p>
          <h1>今天，想从哪里开始？</h1>
          <p>剪辑已有素材，或从一个想法生成完整作品。复杂能力会在需要时出现。</p>
        </div>
        <button className="secondary-button open-project" onClick={onOpen}><FolderOpen size={16} />打开工程</button>
      </section>

      <section className="continue-strip" aria-label="继续最近工程">
        <button className="continue-preview" onClick={onContinue} aria-label={`继续 ${projectName}`}>
          <MediaArtwork variant="city" />
          <span className="preview-play"><Play size={17} fill="currentColor" /></span>
          <span className="preview-time">01:24</span>
        </button>
        <div className="continue-copy">
          <span className="section-label"><Clock3 size={13} />继续创作</span>
          <h2>{projectName}</h2>
          <p>12 个镜头 · 8 个已就绪 · 主序列 1080p</p>
          <div className="project-progress"><i /></div>
          <span className="progress-copy">制片进度 68% · 上次编辑于 14:52</span>
        </div>
        <button className="primary-button continue-button" onClick={onContinue}>继续剪辑<ArrowRight size={17} /></button>
      </section>

      <section className="goal-section">
        <div className="section-heading"><h2>新建作品</h2><span>选择目标，而不是先学习模块</span></div>
        <div className="goal-layout">
          <button className="goal-primary" onClick={onImport}>
            <span className="goal-icon"><Upload size={22} /></span>
            <span className="goal-number">01 / QUICK EDIT</span>
            <strong>导入素材剪辑</strong>
            <p>从本机素材开始，完成粗剪、字幕、音频和导出。无需配置 AI。</p>
            <span className="goal-action">选择素材<ArrowRight size={17} /></span>
            <div className="goal-timeline" aria-hidden="true"><i /><i /><i /><i /><b /></div>
          </button>
          <div className="goal-secondary">
            <button className="goal-row" onClick={onAI}>
              <span className="goal-row-icon"><Lightbulb size={20} /></span>
              <span><small>02 / AI PRODUCTION</small><strong>从想法／剧本生成</strong><p>资产、分镜、镜头到时间线</p></span>
              <ArrowRight size={18} />
            </button>
            <button className="goal-row" onClick={onMusic}>
              <span className="goal-row-icon"><Music2 size={20} /></span>
              <span><small>03 / MUSIC STUDIO</small><strong>创作音乐</strong><p>写词、作曲、试听与混音</p></span>
              <ArrowRight size={18} />
            </button>
          </div>
        </div>
      </section>

      <section className="recent-section">
        <div className="section-heading"><h2>最近工程</h2><button className="text-button" onClick={onOpen}>查看全部<ChevronRight size={14} /></button></div>
        <div className="recent-grid">
          {recent.map((item) => (
            <button className="recent-item" key={item.name} onClick={() => onTemplate(item.name)}>
              <MediaArtwork variant={item.art} />
              <span className="recent-copy"><strong>{item.name}</strong><small>{item.meta}</small><time>{item.time}</time></span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      </section>

      <section className={`template-section${templatesOpen ? ' open' : ''}`}>
        <button className="template-toggle" onClick={() => setTemplatesOpen((value) => !value)} aria-expanded={templatesOpen}>
          <span><Clapperboard size={17} /><b>从模板开始</b><small>24 套制片模板与案例</small></span>
          <span>{templatesOpen ? '收起' : '展开'}<ChevronDown size={16} /></span>
        </button>
        {templatesOpen && (
          <div className="template-list">
            {templates.map((item, index) => (
              <div className={`template-row${expandedTemplate === index ? ' expanded' : ''}`} key={item.name}>
                <button className="template-summary" onClick={() => setExpandedTemplate(expandedTemplate === index ? null : index)} aria-expanded={expandedTemplate === index}>
                  <span className="template-index">0{index + 1}</span><span><b>{item.name}</b><small>{item.category}</small></span><span className="template-time">{item.time}</span><ChevronDown size={15} />
                </button>
                {expandedTemplate === index && (
                  <div className="template-detail">
                    <MediaArtwork variant={item.art} />
                    <div><p>{item.detail}</p><span><CheckCircle2 size={13} />包含可编辑分镜与时间线</span></div>
                    <button className="primary-button" onClick={() => onTemplate(item.name)}><Plus size={15} />使用模板</button>
                  </div>
                )}
              </div>
            ))}
            <button className="template-create" onClick={onAI}><FilePlus2 size={15} />没有合适的模板？从空白想法开始<Sparkles size={14} /></button>
          </div>
        )}
      </section>

      <div className="start-note"><Film size={13} />交互原型 · 所有素材与工程均为演示内容</div>
    </div>
  )
}
