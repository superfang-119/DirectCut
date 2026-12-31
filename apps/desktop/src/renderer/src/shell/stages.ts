// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { StudioIconName } from '../components/Icons'
import type { AppLanguage } from '../i18n'
import { readBrandStorage, writeBrandStorage } from '../../../shared/brand'

export type ShellStageId = 'start' | 'assets' | 'compose' | 'produce' | 'edit' | 'deliver' | 'music' | 'voice' | 'image' | 'video'

export type ShellSubModeId =
  | 'mode-home'
  | 'mode-adapt'
  | 'mode-assets'
  | 'mode-image'
  | 'mode-image-library'
  | 'mode-image-history'
  | 'mode-video-create'
  | 'mode-video-swap'
  | 'mode-video-library'
  | 'mode-video-history'
  | 'mode-upscale'
  | 'mode-music'
  | 'mode-voice-create'
  | 'mode-voice'
  | 'mode-extras'
  | 'mode-canvas'
  | 'mode-director3d'
  | 'mode-interactive'
  | 'mode-video'
  | 'mode-edit-timeline'
  | 'mode-edit-multicam'
  | 'mode-edit-script'
  | 'mode-edit-gallery'
  | 'mode-export'
  | 'mode-localization'
  | 'mode-share'
  | 'mode-versions'

export type UiDensity = 'comfortable' | 'compact'

export interface SubModeDef {
  id: ShellSubModeId
  stage: ShellStageId
  icon: StudioIconName
  labelZh: string
  labelEn: string
  titleZh: string
  titleEn: string
  requiresAi?: boolean
}

export interface StageDef {
  id: ShellStageId
  testId: `stage-${ShellStageId}`
  shortcutNum: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
  shortcutLabel: string
  icon: StudioIconName
  labelZh: string
  labelEn: string
  aiStage: boolean
  defaultMode: ShellSubModeId
  primaryActionZh: string
  primaryActionEn: string
  primaryActionIcon: StudioIconName
  subModes: SubModeDef[]
}

export const SHELL_STAGES: StageDef[] = [
  {
    id: 'start',
    testId: 'stage-start',
    shortcutNum: 1,
    shortcutLabel: 'Ctrl+1',
    icon: 'home',
    labelZh: '首页',
    labelEn: 'Home',
    aiStage: false,
    defaultMode: 'mode-home',
    primaryActionZh: '新建工程',
    primaryActionEn: 'New Project',
    primaryActionIcon: 'plus',
    subModes: [
      {
        id: 'mode-home',
        stage: 'start',
        icon: 'home',
        labelZh: '启动台',
        labelEn: 'Launcher',
        titleZh: '最近工程、AI 制片模板与剪辑案例库',
        titleEn: 'Recent projects, AI studio templates & editing cases'
      },
      {
        id: 'mode-adapt',
        stage: 'start',
        icon: 'book',
        labelZh: '短剧改编',
        labelEn: 'Drama Adapt',
        titleZh: '剧本拆解与短剧分镜改编向导',
        titleEn: 'Script breakdown & short-drama adaptation wizard',
        requiresAi: true
      }
    ]
  },
  {
    id: 'assets',
    testId: 'stage-assets',
    shortcutNum: 2,
    shortcutLabel: 'Ctrl+2',
    icon: 'folderStack',
    labelZh: '素材',
    labelEn: 'Media',
    aiStage: true,
    defaultMode: 'mode-assets',
    primaryActionZh: '导入素材',
    primaryActionEn: 'Import Media',
    primaryActionIcon: 'folder',
    subModes: [
      {
        id: 'mode-assets',
        stage: 'assets',
        icon: 'folderStack',
        labelZh: '素材库',
        labelEn: 'Library',
        titleZh: '参考资产（角色/道具/场景/RefMod）与剪辑媒体',
        titleEn: 'Reference assets & editing media library',
        requiresAi: true
      },
      {
        id: 'mode-upscale',
        stage: 'assets',
        icon: 'zoom',
        labelZh: '超分',
        labelEn: 'Upscale',
        titleZh: 'RelayVSR / SeedVR2 高清视频与图像超分',
        titleEn: 'RelayVSR / SeedVR2 video & image super-resolution',
        requiresAi: true
      },
      {
        id: 'mode-voice',
        stage: 'assets',
        icon: 'mic',
        labelZh: '配音工坊',
        labelEn: 'Voice Studio',
        titleZh: 'VoxCPM2 48kHz 捏音色/克隆、IndexTTS 2.5 控演绎、Voice QC 与角色声纹锁',
        titleEn: 'VoxCPM2 48kHz voice design/clone, IndexTTS 2.5 emotion control, Voice QC & Bible lock',
        requiresAi: true
      },
      {
        id: 'mode-extras',
        stage: 'assets',
        icon: 'grid',
        labelZh: '群演工坊',
        labelEn: 'Extras Studio',
        titleZh: '28 大垂类活人群演 16MP 2×6 母表生成、无损单格精裁回贴与 V3/V4 推镜',
        titleEn: '28-genre lifelike background extras 16MP 2x6 sheets, lossless crop/patch & V3/V4 dispatch',
        requiresAi: true
      }
    ]
  },
  {
    id: 'compose',
    testId: 'stage-compose',
    shortcutNum: 3,
    shortcutLabel: 'Ctrl+3',
    icon: 'graph',
    labelZh: '创作',
    labelEn: 'Create',
    aiStage: true,
    defaultMode: 'mode-canvas',
    primaryActionZh: '自动排版',
    primaryActionEn: 'Auto Layout',
    primaryActionIcon: 'fit',
    subModes: [
      {
        id: 'mode-canvas',
        stage: 'compose',
        icon: 'graph',
        labelZh: '无限画布',
        labelEn: 'Infinite Canvas',
        titleZh: '三卡资产、分镜与配音字幕 DAG 节点编排',
        titleEn: 'Assets, shots, voiceover & subtitle DAG canvas',
        requiresAi: true
      },
      {
        id: 'mode-director3d',
        stage: 'compose',
        icon: 'cube',
        labelZh: '3D 预演',
        labelEn: '3D Previz',
        titleZh: '3D 导演走位、机位调度与空间提示词编译',
        titleEn: '3D blocking, camera staging & spatial prompt compiler',
        requiresAi: true
      },
      {
        id: 'mode-interactive',
        stage: 'compose',
        icon: 'gamepad',
        labelZh: '互动分支',
        labelEn: 'Interactive',
        titleZh: '互动剧情分支、状态变量与热区编辑',
        titleEn: 'Branching interactive narrative & hotspot editor',
        requiresAi: true
      }
    ]
  },
  {
    id: 'produce',
    testId: 'stage-produce',
    shortcutNum: 4,
    shortcutLabel: 'Ctrl+4',
    icon: 'clapper',
    labelZh: '制片',
    labelEn: 'Produce',
    aiStage: true,
    defaultMode: 'mode-video',
    primaryActionZh: '批量 Draft',
    primaryActionEn: 'Batch Draft',
    primaryActionIcon: 'bolt',
    subModes: [
      {
        id: 'mode-video',
        stage: 'produce',
        icon: 'clapper',
        labelZh: '分镜制片台',
        labelEn: 'Shot Workbench',
        titleZh: '四区分镜制片台：素材库、监看、参数检视与故事板',
        titleEn: '4-pane shot production workbench with monitor, inspector & storyboard',
        requiresAi: true
      }
    ]
  },
  {
    id: 'edit',
    testId: 'stage-edit',
    shortcutNum: 5,
    shortcutLabel: 'Ctrl+5',
    icon: 'scissors',
    labelZh: '剪辑',
    labelEn: 'Edit',
    aiStage: false,
    defaultMode: 'mode-edit-timeline',
    primaryActionZh: '导出',
    primaryActionEn: 'Export',
    primaryActionIcon: 'rocket',
    subModes: [
      {
        id: 'mode-edit-timeline',
        stage: 'edit',
        icon: 'film',
        labelZh: '时间线',
        labelEn: 'Timeline',
        titleZh: '多轨非线性时间线精剪、调色、特效与混音',
        titleEn: 'Multi-track NLE timeline, grading, FX & audio mixing'
      },
      {
        id: 'mode-edit-multicam',
        stage: 'edit',
        icon: 'camera',
        labelZh: '多机位',
        labelEn: 'Multicam',
        titleZh: '多机位音频波形同步与实时切机位',
        titleEn: 'Multicam waveform sync & live angle switcher'
      },
      {
        id: 'mode-edit-script',
        stage: 'edit',
        icon: 'edit',
        labelZh: '脚本/转写',
        labelEn: 'Script',
        titleZh: '语音转写文字剪辑与 timeline.md 声明式脚本',
        titleEn: 'Transcript text-based editing & timeline.md script editor'
      },
      {
        id: 'mode-edit-gallery',
        stage: 'edit',
        icon: 'layers',
        labelZh: '画廊',
        labelEn: 'Gallery',
        titleZh: '实时可视化 WGSL 特效、转场、胶片 Look 与版式画廊',
        titleEn: 'Live visual gallery of WGSL FX, transitions, film looks & layouts'
      }
    ]
  },
  {
    id: 'deliver',
    testId: 'stage-deliver',
    shortcutNum: 6,
    shortcutLabel: 'Ctrl+6',
    icon: 'rocket',
    labelZh: '交付',
    labelEn: 'Deliver',
    aiStage: false,
    defaultMode: 'mode-export',
    primaryActionZh: '开始导出',
    primaryActionEn: 'Start Export',
    primaryActionIcon: 'rocket',
    subModes: [
      {
        id: 'mode-export',
        stage: 'deliver',
        icon: 'rocket',
        labelZh: '成片导出',
        labelEn: 'Export',
        titleZh: '多平台编码导出、HDR/ProRes、FCPXML 与统一工程体检',
        titleEn: 'Multi-platform export, HDR/ProRes, FCPXML & unified project health check'
      },
      {
        id: 'mode-localization',
        stage: 'deliver',
        icon: 'globe',
        labelZh: '多语种本地化',
        labelEn: 'Localization',
        titleZh: '多语种台词翻译、48kHz 配音与 .srt 字幕包',
        titleEn: 'Multi-language dialogue localization, 48kHz voiceover & SRT pack',
        requiresAi: true
      },
      {
        id: 'mode-share',
        stage: 'deliver',
        icon: 'package',
        labelZh: '分享与模板',
        labelEn: 'Share & Templates',
        titleZh: '发布清单、便携工程包 (.dstudio.zip) 与自定义模板沉淀',
        titleEn: 'Publish manifest, portable bundle & custom template saving',
        requiresAi: true
      },
      {
        id: 'mode-versions',
        stage: 'deliver',
        icon: 'clock',
        labelZh: '版本快照',
        labelEn: 'Versions',
        titleZh: '手动命名快照、自动里程碑与一键原子回滚',
        titleEn: 'Named snapshots, automatic milestones & atomic restore'
      }
    ]
  },
  {
    id: 'music',
    testId: 'stage-music',
    shortcutNum: 7,
    shortcutLabel: 'Ctrl+7',
    icon: 'music',
    labelZh: '音乐',
    labelEn: 'Music',
    aiStage: true,
    defaultMode: 'mode-music',
    primaryActionZh: '送入时间线',
    primaryActionEn: 'To Timeline',
    primaryActionIcon: 'music',
    subModes: [
      {
        id: 'mode-music',
        stage: 'music',
        icon: 'music',
        labelZh: '音乐工坊',
        labelEn: 'Music Studio',
        titleZh: '独立音乐制作台：词曲创作、编曲和弦试听、分轨混音、ABC 乐谱与 MV 联创',
        titleEn: 'Dedicated Music Studio: songwriting, chords, stems mixer, ABC score & MV pipeline',
        requiresAi: true
      }
    ]
  },
  {
    id: 'image',
    testId: 'stage-image',
    shortcutNum: 9,
    shortcutLabel: 'Ctrl+9',
    icon: 'palette',
    labelZh: '图片',
    labelEn: 'Image',
    aiStage: true,
    defaultMode: 'mode-image',
    primaryActionZh: '生成图片',
    primaryActionEn: 'Generate Image',
    primaryActionIcon: 'spark',
    subModes: [
      {
        id: 'mode-image',
        stage: 'image',
        icon: 'palette',
        labelZh: '生图与编辑',
        labelEn: 'Generate & Edit',
        titleZh: 'AI 文生图、指令编辑与局部重绘，生成结果自动入库',
        titleEn: 'AI text-to-image, instruction editing & inpainting; results saved to library automatically',
        requiresAi: true
      },
      {
        id: 'mode-image-library',
        stage: 'image',
        icon: 'landscape',
        labelZh: '图片资产库',
        labelEn: 'Image Library',
        titleZh: '集中浏览与管理角色、道具、场景图片资产，一键编辑、建镜头、绑首帧与上时间线',
        titleEn: 'Browse and manage character, prop & scene images; edit, create shots, bind first frames or send to timeline',
        requiresAi: true
      },
      {
        id: 'mode-image-history',
        stage: 'image',
        icon: 'clock',
        labelZh: '历史记录',
        labelEn: 'History',
        titleZh: '按时间记录每次文生图、编辑、重绘与超分的参数和结果，支持一键回填参数复现',
        titleEn: 'Timestamped history of generation, edit, inpaint and upscale runs with full parameter restore',
        requiresAi: true
      }
    ]
  },
  {
    id: 'video',
    testId: 'stage-video',
    shortcutNum: 0,
    shortcutLabel: 'Alt+0',
    icon: 'video',
    labelZh: '视频',
    labelEn: 'Video',
    aiStage: true,
    defaultMode: 'mode-video-create',
    primaryActionZh: '生成视频',
    primaryActionEn: 'Generate Video',
    primaryActionIcon: 'spark',
    subModes: [
      {
        id: 'mode-video-create',
        stage: 'video',
        icon: 'video',
        labelZh: '视频创作',
        labelEn: 'Create Video',
        titleZh: '文生视频、图生视频、首尾帧过渡、多参考生视频与动作迁移一站式创作台',
        titleEn: 'Text-to-video, image-to-video, first/last frame, reference and motion transfer studio',
        requiresAi: true
      },
      {
        id: 'mode-video-swap',
        stage: 'video',
        icon: 'mask',
        labelZh: '人物替换',
        labelEn: 'Person Swap',
        titleZh: '使用 Tela Viggle-Remake 将源视频人物替换为目标角色，保留动作、光影与原音轨',
        titleEn: 'Replace the source performer with a target character using Tela Viggle-Remake while preserving motion, lighting and source audio',
        requiresAi: true
      },
      {
        id: 'mode-video-library',
        stage: 'video',
        icon: 'film',
        labelZh: '视频库',
        labelEn: 'Video Library',
        titleZh: '集中管理生成成片 Take 与导入视频，支持筛选、精修、超分与一键上时间线',
        titleEn: 'Manage generated takes and imported clips with filters, refine, upscale and timeline export',
        requiresAi: true
      },
      {
        id: 'mode-video-history',
        stage: 'video',
        icon: 'clock',
        labelZh: '历史记录',
        labelEn: 'History',
        titleZh: '按时间记录每次视频生成的参数、耗时与结果成片，支持一键回填参数复现',
        titleEn: 'Timestamped history of video renders with wall time and full parameter restore',
        requiresAi: true
      }
    ]
  },
  {
    id: 'voice',
    testId: 'stage-voice',
    shortcutNum: 8,
    shortcutLabel: 'Ctrl+8',
    icon: 'mic',
    labelZh: '声音',
    labelEn: 'Voice',
    aiStage: true,
    defaultMode: 'mode-voice-create',
    primaryActionZh: '生成试听',
    primaryActionEn: 'Preview Voice',
    primaryActionIcon: 'play',
    subModes: [
      {
        id: 'mode-voice-create',
        stage: 'voice',
        icon: 'mic',
        labelZh: '创建声音',
        labelEn: 'Create Voice',
        titleZh: 'VoxCPM2 原创捏声线 / 克隆、IndexTTS 2.5 情感演绎与我的声音库',
        titleEn: 'VoxCPM2 voice design & cloning, IndexTTS 2.5 emotion control and personal voice library',
        requiresAi: true
      }
    ]
  }
]

const STAGE_MAP = new Map<ShellStageId, StageDef>(SHELL_STAGES.map((s) => [s.id, s]))
const SUBMODE_MAP = new Map<ShellSubModeId, SubModeDef>(
  SHELL_STAGES.flatMap((s) => s.subModes.map((m) => [m.id, m] as const))
)

export function getStageDef(stageId: ShellStageId): StageDef {
  return STAGE_MAP.get(stageId) ?? SHELL_STAGES[0]
}

export function getSubModeDef(subModeId: ShellSubModeId): SubModeDef {
  return SUBMODE_MAP.get(subModeId) ?? SHELL_STAGES[0].subModes[0]
}

export function getStageOfSubMode(subModeId: ShellSubModeId): ShellStageId {
  return getSubModeDef(subModeId).stage
}

export function getVisibleStages(editOnlyMode: boolean): StageDef[] {
  if (!editOnlyMode) return SHELL_STAGES
  return SHELL_STAGES.filter((s) => !s.aiStage)
}

const PRIMARY_STAGE_ORDER: ShellStageId[] = ['start', 'assets', 'compose', 'image', 'video', 'edit', 'music', 'voice', 'deliver']

/** Eight task-facing pages. Legacy stages remain addressable through submodes, commands and shortcuts. */
export function getPrimaryStages(editOnlyMode: boolean): StageDef[] {
  const visible = new Set(getVisibleStages(editOnlyMode).map((stage) => stage.id))
  return PRIMARY_STAGE_ORDER.filter((stage) => visible.has(stage)).map((stage) => getStageDef(stage))
}

export function getVisibleSubModes(stageId: ShellStageId, editOnlyMode: boolean): SubModeDef[] {
  const stage = getStageDef(stageId)
  if (!editOnlyMode) return stage.subModes
  const filtered = stage.subModes.filter((m) => !m.requiresAi)
  return filtered.length > 0 ? filtered : stage.subModes
}

export function getNavigationStage(activeStage: ShellStageId, activeSubMode: ShellSubModeId): ShellStageId {
  if (activeStage === 'produce' || activeSubMode === 'mode-adapt') return 'compose'
  if (activeSubMode === 'mode-voice') return 'voice'
  return activeStage
}

export function isPrimaryStageActive(
  primaryStage: ShellStageId,
  activeStage: ShellStageId,
  activeSubMode: ShellSubModeId
): boolean {
  return getNavigationStage(activeStage, activeSubMode) === primaryStage
}

/** Context tabs merge Create and Sound without moving or duplicating the underlying stage implementations. */
export function getVisibleContextSubModes(
  activeStage: ShellStageId,
  activeSubMode: ShellSubModeId,
  editOnlyMode: boolean
): SubModeDef[] {
  const navigationStage = getNavigationStage(activeStage, activeSubMode)
  if (navigationStage === 'compose') {
    return [
      getSubModeDef('mode-adapt'),
      ...getVisibleSubModes('compose', editOnlyMode),
      ...getVisibleSubModes('produce', editOnlyMode)
    ].filter((mode) => !editOnlyMode || !mode.requiresAi)
  }
  if (navigationStage === 'music') {
    return [getSubModeDef('mode-music')].filter((mode) => !editOnlyMode || !mode.requiresAi)
  }
  if (navigationStage === 'voice') {
    return [getSubModeDef('mode-voice-create'), getSubModeDef('mode-voice')].filter(
      (mode) => !editOnlyMode || !mode.requiresAi
    )
  }
  if (navigationStage === 'assets') {
    return getVisibleSubModes('assets', editOnlyMode).filter((mode) => mode.id !== 'mode-voice')
  }
  if (navigationStage === 'start') return [getSubModeDef('mode-home')]
  return getVisibleSubModes(navigationStage, editOnlyMode)
}

export function isAiStage(stageId: ShellStageId): boolean {
  return getStageDef(stageId).aiStage
}

export function isAiSubMode(subModeId: ShellSubModeId): boolean {
  const sub = getSubModeDef(subModeId)
  return Boolean(sub.requiresAi || getStageDef(sub.stage).aiStage)
}

export function getStageLabel(stage: StageDef, language: AppLanguage): string {
  return language === 'zh-CN' ? stage.labelZh : stage.labelEn
}

export function getSubModeLabel(sub: SubModeDef, language: AppLanguage): string {
  return language === 'zh-CN' ? sub.labelZh : sub.labelEn
}

export function getSubModeTitle(sub: SubModeDef, language: AppLanguage): string {
  return language === 'zh-CN' ? sub.titleZh : sub.titleEn
}

export function getStagePrimaryLabel(stage: StageDef, language: AppLanguage): string {
  return language === 'zh-CN' ? stage.primaryActionZh : stage.primaryActionEn
}

export function createDefaultStageMemory(): Record<ShellStageId, ShellSubModeId> {
  return {
    start: 'mode-home',
    assets: 'mode-assets',
    compose: 'mode-canvas',
    produce: 'mode-video',
    edit: 'mode-edit-timeline',
    deliver: 'mode-export',
    music: 'mode-music',
    voice: 'mode-voice-create',
    image: 'mode-image',
    video: 'mode-video-create'
  }
}

// ============================================================================
// Persistent Shell Preferences & Per-Project Stage Memory (D4, A3, U0.5, U5.1)
// ============================================================================

export const SHELL_DENSITY_KEY = 'directcut.uiDensity.v1'
export const SHELL_EDIT_ONLY_KEY = 'directcut.editOnlyMode.v1'
export const SHELL_DEFAULT_EDIT_KEY = 'directcut.defaultStartInEdit.v1'
export const SHELL_PROJECT_STAGE_MEM_KEY = 'directcut.projectStageMemory.v1'
export const SHELL_STAGE_SUBMODE_MEM_KEY = 'directcut.stageSubModeMemory.v1'

export function loadStoredDensity(): UiDensity {
  return readBrandStorage(SHELL_DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'
}

export function saveStoredDensity(density: UiDensity): void {
  writeBrandStorage(SHELL_DENSITY_KEY, density)
}

export function loadStoredEditOnlyMode(): boolean {
  return readBrandStorage(SHELL_EDIT_ONLY_KEY) === '1'
}

export function saveStoredEditOnlyMode(enabled: boolean): void {
  writeBrandStorage(SHELL_EDIT_ONLY_KEY, enabled ? '1' : '0')
}

export function loadStoredDefaultStartInEdit(): boolean {
  return readBrandStorage(SHELL_DEFAULT_EDIT_KEY) === '1'
}

export function saveStoredDefaultStartInEdit(enabled: boolean): void {
  writeBrandStorage(SHELL_DEFAULT_EDIT_KEY, enabled ? '1' : '0')
}

export function loadStageSubModeMemory(): Record<ShellStageId, ShellSubModeId> {
  const defaults = createDefaultStageMemory()
  try {
    const raw = readBrandStorage(SHELL_STAGE_SUBMODE_MEM_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Record<string, string>
    for (const st of SHELL_STAGES) {
      const candidate = parsed[st.id] as ShellSubModeId | undefined
      if (candidate && st.subModes.some((m) => m.id === candidate)) {
        defaults[st.id] = candidate
      }
    }
  } catch {
    // ignore malformed storage
  }
  return defaults
}

export function saveStageSubModeMemory(mem: Record<ShellStageId, ShellSubModeId>): void {
  try {
    writeBrandStorage(SHELL_STAGE_SUBMODE_MEM_KEY, JSON.stringify(mem))
  } catch {
    // ignore
  }
}

export interface ProjectStageMemoryEntry {
  stage: ShellStageId
  subMode: ShellSubModeId
  updatedAt: number
}

function loadProjectStageMap(): Record<string, ProjectStageMemoryEntry> {
  try {
    const raw = readBrandStorage(SHELL_PROJECT_STAGE_MEM_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, ProjectStageMemoryEntry>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function rememberProjectStage(projectKey: string, stage: ShellStageId, subMode: ShellSubModeId): void {
  const key = projectKey.trim()
  if (!key || stage === 'start') return
  try {
    const map = loadProjectStageMap()
    map[key] = { stage, subMode, updatedAt: Date.now() }
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
      .slice(0, 40)
    writeBrandStorage(SHELL_PROJECT_STAGE_MEM_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // ignore
  }
}

export function recallProjectStage(
  projectKey: string,
  fallbackKind: 'edit' | 'produce' = 'edit'
): { stage: ShellStageId; subMode: ShellSubModeId } {
  const key = projectKey.trim()
  if (key) {
    const entry = loadProjectStageMap()[key]
    if (entry && STAGE_MAP.has(entry.stage) && SUBMODE_MAP.has(entry.subMode)) {
      return { stage: entry.stage, subMode: entry.subMode }
    }
  }
  if (fallbackKind === 'produce') {
    return { stage: 'produce', subMode: 'mode-video' }
  }
  return { stage: 'edit', subMode: 'mode-edit-timeline' }
}

/**
 * Decision D4: Startup always lands on Start (`mode-home`), unless user explicitly
 * opted into edit-only mode or "default start in Edit".
 */
export function resolveInitialLaunchRoute(editOnlyMode: boolean, defaultStartInEdit: boolean): {
  stage: ShellStageId
  subMode: ShellSubModeId
} {
  if (editOnlyMode || defaultStartInEdit) {
    return { stage: 'edit', subMode: 'mode-edit-timeline' }
  }
  return { stage: 'start', subMode: 'mode-home' }
}
