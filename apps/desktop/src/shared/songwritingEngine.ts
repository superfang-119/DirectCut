// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * Pure TypeScript songwriting engine (zero Node/DOM/Electron runtime dependencies).
 * Shared across main process (MCP write_song), renderer (MusicStage), and unit tests.
 */

export type SongSectionKind =
  | 'intro'
  | 'verse'
  | 'pre-chorus'
  | 'chorus'
  | 'bridge'
  | 'interlude'
  | 'outro'

export interface SongSection {
  id: string
  kind: SongSectionKind
  label: string
  energy: 1 | 2 | 3 | 4 | 5
  cue?: string
  lines: string[]
}

export interface ChordProgressionPreset {
  id: string
  numerals: string
  nameZh: string
  nameEn: string
  degrees: number[]
  qualities: Array<'maj' | 'min' | 'maj7' | 'min7' | 'dom7'>
  moodHint: string
}

export interface StyleInspirationPreset {
  id: string
  nameZh: string
  nameEn: string
  stylePrompt: string
  tagsZh: string[]
  tagsEn: string[]
  bpm: number
  keyRoot: string
  chordPresetId: string
  instrumental?: boolean
}

export type LyricDensityLevel = 'sparse' | 'balanced' | 'tight'

export interface LyricLineAnalysis {
  sectionIndex: number
  lineIndex: number
  text: string
  unitCount: number
  isCjk: boolean
  density: LyricDensityLevel
  rhymeKey: string
  rhymeColorIndex: number
}

export interface LyricsAuditSummary {
  sectionCount: number
  lineCount: number
  totalUnits: number
  estimatedDurationSec: number
  tightLines: number
  rhymeGroupCount: number
  lines: LyricLineAnalysis[]
}

export interface SongDraft {
  id: string
  title: string
  stylePrompt: string
  styleTags: string[]
  language: string
  bpm: number
  keySignature: string
  chordPresetId: string
  mode: 'song' | 'instrumental' | 'cover'
  durationSec: number
  lyrics: string
  abcScore?: string
  referenceAudioPath?: string
  updatedAt: number
  createdAt: number
}

export interface MusicTrackItem {
  id: string
  draftId?: string
  title: string
  filePath: string
  engineLabel: string
  styleSummary: string
  bpm: number
  keySignature: string
  durationSec: number
  sampleRate?: number
  lufs?: number
  starred?: boolean
  coverHueA: string
  coverHueB: string
  lrcText?: string
  stems?: Record<string, string>
  createdAt: number
}

export interface MusicLibrarySnapshot {
  version: 1
  drafts: SongDraft[]
  tracks: MusicTrackItem[]
}

export function prependMusicTrack(tracks: readonly MusicTrackItem[], track: MusicTrackItem): MusicTrackItem[] {
  return [track, ...tracks.filter((item) => item.filePath !== track.filePath)]
}

export type SongWriteMode =
  | 'draft_song'
  | 'rewrite_section'
  | 'continue_section'
  | 'polish_rhyme'
  | 'analyze_lyrics'

export interface SongWriteRequest {
  mode: SongWriteMode
  inspiration?: string
  title?: string
  stylePrompt?: string
  language?: string
  bpm?: number
  keySignature?: string
  chordPresetId?: string
  lyrics?: string
  targetLine?: string
  sectionLabel?: string
  instrumental?: boolean
}

export interface SongWriteResult {
  ok: boolean
  mode: SongWriteMode
  source: 'llm' | 'offline'
  providerLabel?: string
  title: string
  stylePrompt: string
  styleTags: string[]
  bpm: number
  keySignature: string
  chordPresetId: string
  lyrics: string
  suggestedLine?: string
  audit: LyricsAuditSummary
  note?: string
}

export const CLASSIC_CHORD_PROGRESSIONS: ReadonlyArray<ChordProgressionPreset> = [
  {
    id: 'canon-1564',
    numerals: '1-5-6-4',
    nameZh: '卡农流行',
    nameEn: 'Pop Canon',
    degrees: [0, 7, 9, 5],
    qualities: ['maj', 'maj', 'min', 'maj'],
    moodHint: 'warm nostalgic pop'
  },
  {
    id: 'royal-4536',
    numerals: '4-5-3-6',
    nameZh: '王道日系',
    nameEn: 'Royal J-Pop',
    degrees: [5, 7, 4, 9],
    qualities: ['maj7', 'maj', 'min7', 'min'],
    moodHint: 'emotional soaring chorus'
  },
  {
    id: 'citypop-2516',
    numerals: '2-5-1-6',
    nameZh: '爵士 City Pop',
    nameEn: 'City Pop 2-5-1',
    degrees: [2, 7, 0, 9],
    qualities: ['min7', 'dom7', 'maj7', 'min7'],
    moodHint: 'breezy sunset urban groove'
  },
  {
    id: 'rock-6415',
    numerals: '6-4-1-5',
    nameZh: '热血摇滚',
    nameEn: 'Anthem Rock',
    degrees: [9, 5, 0, 7],
    qualities: ['min', 'maj', 'maj', 'maj'],
    moodHint: 'driving emotional release'
  },
  {
    id: 'ballad-1645',
    numerals: '1-6-4-5',
    nameZh: '经典抒情',
    nameEn: 'Classic Ballad',
    degrees: [0, 9, 5, 7],
    qualities: ['maj', 'min', 'maj', 'maj'],
    moodHint: 'intimate acoustic storytelling'
  },
  {
    id: 'folk-1451',
    numerals: '1-4-5-1',
    nameZh: '民谣三和弦',
    nameEn: 'Warm Folk',
    degrees: [0, 5, 7, 0],
    qualities: ['maj', 'maj', 'maj', 'maj'],
    moodHint: 'sunlit campfire acoustic'
  },
  {
    id: 'guofeng-4563',
    numerals: '4-5-6-3',
    nameZh: '国风五声',
    nameEn: 'Pentatonic Folk',
    degrees: [5, 7, 9, 4],
    qualities: ['maj', 'maj', 'min', 'min'],
    moodHint: 'poetic oriental pentatonic'
  },
  {
    id: 'andalusian-6543',
    numerals: '6-5-4-3',
    nameZh: '戏剧下行',
    nameEn: 'Dramatic Descent',
    degrees: [9, 7, 5, 4],
    qualities: ['min', 'maj', 'maj', 'maj'],
    moodHint: 'cinematic tension'
  }
]

export const MUSIC_STYLE_INSPIRATIONS: ReadonlyArray<StyleInspirationPreset> = [
  {
    id: 'campus-pop',
    nameZh: '校园清新流行',
    nameEn: 'Campus Indie Pop',
    stylePrompt: '木吉他指弹、夏夜微风、清澈少年感人声、温暖弦乐与渐强副歌',
    tagsZh: ['木吉他', '夏夜微风', '清澈人声', '渐强副歌'],
    tagsEn: ['Acoustic Guitar', 'Summer Breeze', 'Clear Vocal', 'Soaring Chorus'],
    bpm: 96,
    keyRoot: 'G',
    chordPresetId: 'canon-1564'
  },
  {
    id: 'city-pop',
    nameZh: '复古 City Pop',
    nameEn: 'Retro City Pop',
    stylePrompt: '80年代复古电钢、丝滑贝斯律动、清脆放克吉他、霓虹海滨女声',
    tagsZh: ['电钢琴', '放克贝斯', '复古霓虹', '丝滑律动'],
    tagsEn: ['Electric Piano', 'Funk Bass', 'Neon Groove', 'Silky Vocal'],
    bpm: 108,
    keyRoot: 'F',
    chordPresetId: 'citypop-2516'
  },
  {
    id: 'j-rock',
    nameZh: '热血日摇',
    nameEn: 'Youth J-Rock',
    stylePrompt: '清音电吉他扫弦、疾走实录鼓组、明亮失真副歌、充满力量感少年声线',
    tagsZh: ['电吉他扫弦', '疾走鼓组', '青春热血', '高燃副歌'],
    tagsEn: ['Drive Guitar', 'Live Drums', 'Anthemic', 'High Energy'],
    bpm: 132,
    keyRoot: 'E',
    chordPresetId: 'royal-4536'
  },
  {
    id: 'guofeng-folk',
    nameZh: '国风民谣',
    nameEn: 'Poetic Folk',
    stylePrompt: '竹笛与古筝轻拨、木吉他铺底、温润叙事唱腔、江南细雨氛围',
    tagsZh: ['竹笛古筝', '温润叙事', '五声旋律', '江南诗意'],
    tagsEn: ['Bamboo Flute', 'Guzheng', 'Pentatonic', 'Poetic'],
    bpm: 84,
    keyRoot: 'D',
    chordPresetId: 'guofeng-4563'
  },
  {
    id: 'lofi-inst',
    nameZh: 'Lo-Fi 纯音乐',
    nameEn: 'Lo-Fi Instrumental',
    stylePrompt: '温暖黑胶底噪、柔和电钢和弦、轻缓爵士鼓点、午后咖啡馆纯音乐',
    tagsZh: ['纯音乐', '黑胶质感', '电钢和弦', '放松氛围'],
    tagsEn: ['Instrumental', 'Vinyl Warmth', 'Rhodes', 'Chill Beat'],
    bpm: 78,
    keyRoot: 'C',
    chordPresetId: 'citypop-2516',
    instrumental: true
  },
  {
    id: 'cinema-score',
    nameZh: '电影交响',
    nameEn: 'Cinematic Score',
    stylePrompt: '独奏钢琴起承、宏大弦乐群推升、温暖铜管与史诗定音鼓纯音乐',
    tagsZh: ['独奏钢琴', '宏大弦乐', '电影感', '情绪推升'],
    tagsEn: ['Solo Piano', 'Lush Strings', 'Cinematic', 'Epic Swell'],
    bpm: 92,
    keyRoot: 'D',
    chordPresetId: 'rock-6415',
    instrumental: true
  },
  {
    id: 'jazz-blues',
    nameZh: '爵士蓝调',
    nameEn: 'Late Night Jazz',
    stylePrompt: '原声贝斯拨弦、鼓刷轻扫、萨克斯柔美点缀、微醺低沉磁性人声',
    tagsZh: ['爵士鼓刷', '原声贝斯', '萨克斯', '微醺人声'],
    tagsEn: ['Brushed Drums', 'Upright Bass', 'Warm Sax', 'Velvet Vocal'],
    bpm: 88,
    keyRoot: 'Bb',
    chordPresetId: 'citypop-2516'
  },
  {
    id: 'folk-ballad',
    nameZh: '深夜叙事民谣',
    nameEn: 'Intimate Ballad',
    stylePrompt: '近讲温暖木吉他、单把大提琴衬底、细腻呼吸感人声娓娓道来',
    tagsZh: ['近讲木吉他', '大提琴', '呼吸感人声', '深夜治愈'],
    tagsEn: ['Intimate Guitar', 'Warm Cello', 'Breathy Vocal', 'Late Night'],
    bpm: 76,
    keyRoot: 'C',
    chordPresetId: 'ballad-1645'
  }
]

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const
const ROOT_TO_SEMITONE: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11
}

export function resolveChordSymbols(keySignature: string, chordPresetId: string): string[] {
  const preset =
    CLASSIC_CHORD_PROGRESSIONS.find((p) => p.id === chordPresetId) ?? CLASSIC_CHORD_PROGRESSIONS[0]
  const rootMatch = keySignature.trim().match(/^([A-G][#b]?)/i)
  const rootKey = rootMatch ? rootMatch[1][0].toUpperCase() + rootMatch[1].slice(1) : 'G'
  const baseSemi = ROOT_TO_SEMITONE[rootKey] ?? 7
  return preset.degrees.map((deg, idx) => {
    const semi = (baseSemi + deg) % 12
    const name = NOTE_NAMES_SHARP[semi]
    const q = preset.qualities[idx] ?? 'maj'
    if (q === 'min') return `${name}m`
    if (q === 'maj7') return `${name}maj7`
    if (q === 'min7') return `${name}m7`
    if (q === 'dom7') return `${name}7`
    return name
  })
}

export function chordSymbolToMidiNotes(symbol: string, octave = 3): number[] {
  const m = symbol.trim().match(/^([A-G][#b]?)(maj7|m7|m|7)?$/i)
  if (!m) return [60, 64, 67]
  const rootName = m[1][0].toUpperCase() + m[1].slice(1)
  const q = (m[2] || '').toLowerCase()
  const rootSemi = ROOT_TO_SEMITONE[rootName] ?? 0
  const rootMidi = (octave + 1) * 12 + rootSemi
  if (q === 'm') return [rootMidi, rootMidi + 3, rootMidi + 7]
  if (q === 'maj7') return [rootMidi, rootMidi + 4, rootMidi + 7, rootMidi + 11]
  if (q === 'm7') return [rootMidi, rootMidi + 3, rootMidi + 7, rootMidi + 10]
  if (q === '7') return [rootMidi, rootMidi + 4, rootMidi + 7, rootMidi + 10]
  return [rootMidi, rootMidi + 4, rootMidi + 7]
}

const SECTION_HEADER_RE = /^\[([^\]]+)\]$/

function classifySectionKind(raw: string): SongSectionKind {
  const low = raw.toLowerCase()
  if (low.includes('intro') || low.includes('前奏')) return 'intro'
  if (low.includes('pre') || low.includes('预副') || low.includes('导歌')) return 'pre-chorus'
  if (low.includes('chorus') || low.includes('副歌')) return 'chorus'
  if (low.includes('bridge') || low.includes('桥段')) return 'bridge'
  if (low.includes('interlude') || low.includes('间奏')) return 'interlude'
  if (low.includes('outro') || low.includes('尾奏') || low.includes('尾声')) return 'outro'
  return 'verse'
}

function defaultEnergyForKind(kind: SongSectionKind): 1 | 2 | 3 | 4 | 5 {
  switch (kind) {
    case 'intro':
      return 2
    case 'verse':
      return 2
    case 'pre-chorus':
      return 3
    case 'chorus':
      return 5
    case 'bridge':
      return 4
    case 'interlude':
      return 2
    case 'outro':
      return 1
  }
}

export function parseLyricsToSections(lyrics: string): SongSection[] {
  const rawLines = String(lyrics || '').replace(/\r\n/g, '\n').split('\n')
  const sections: SongSection[] = []
  let current: SongSection | null = null

  const ensureCurrent = () => {
    if (!current) {
      current = {
        id: `sec-${sections.length + 1}`,
        kind: 'verse',
        label: '主歌',
        energy: 2,
        lines: []
      }
      sections.push(current)
    }
    return current
  }

  for (const raw of rawLines) {
    const trimmed = raw.trim()
    const m = trimmed.match(SECTION_HEADER_RE)
    if (m) {
      const inside = m[1].trim()
      const parts = inside.split('|').map((s) => s.trim())
      const label = parts[0] || '主歌'
      const cue = parts[1] || undefined
      const kind = classifySectionKind(label)
      current = {
        id: `sec-${sections.length + 1}`,
        kind,
        label,
        energy: defaultEnergyForKind(kind),
        ...(cue ? { cue } : {}),
        lines: []
      }
      sections.push(current)
      continue
    }
    if (!trimmed) continue
    ensureCurrent().lines.push(trimmed)
  }

  if (sections.length === 0) {
    sections.push({
      id: 'sec-1',
      kind: 'verse',
      label: '主歌',
      energy: 2,
      lines: []
    })
  }
  return sections
}

export function serializeSectionsToLyrics(sections: SongSection[]): string {
  return sections
    .map((sec) => {
      const header = sec.cue ? `[${sec.label} | ${sec.cue}]` : `[${sec.label}]`
      const body = sec.lines.map((l) => l.trim()).filter(Boolean)
      return body.length > 0 ? `${header}\n${body.join('\n')}` : header
    })
    .join('\n\n')
}

// Compact high-frequency Chinese rhyme groups (十三辙近似归类) for real-time songwriter highlighting
const CJK_RHYME_BUCKETS: ReadonlyArray<[string, string]> = [
  ['ong', '空风中梦冬松钟浓痛懂送红虹瞳融拥涌统重从东通同童龙笼峰逢'],
  ['i', '字诗滞事纸次思丝时词迟池知枝织栀子紫自日世誓逝试市似是十石'],
  ['an', '砖田奔神间天边颜暖岸晚慢漫蓝帆船山散看叹念恋愿站暗淡换半伴'],
  ['ai', '白海来开爱彩带袋在再待代街鞋拍拍外怀坏猜晒晒晒采台苔'],
  ['ao', '道角好早草老笑照耀绕逃摇潮桥高飘遥秒表小鸟岛倒抱靠闹帽'],
  ['ou', '袖头手走流留秋柔愁候后口楼舟昼透瘦够旧救游悠球休收'],
  ['ing', '晴轻清星听停影镜景静净醒行明名鸣平凭青情城声生升灯冷等风铃'],
  ['ang', '光窗香巷长场望忘浪浪唱上伤凉亮量放方房黄装藏墙乡想响'],
  ['ei', '微飞回眉梅泪累碎岁睡谁水追吹黑背北被美每给飞味未尾'],
  ['u', '路雾树暮步渡独读初出书诉宿处雨语宇羽遇余去曲绿律']
]

const CJK_CHAR_TO_RHYME = new Map<string, string>()
for (const [rhyme, chars] of CJK_RHYME_BUCKETS) {
  for (const ch of chars) {
    if (!CJK_CHAR_TO_RHYME.has(ch)) CJK_CHAR_TO_RHYME.set(ch, rhyme)
  }
}

export function extractLineRhymeKey(line: string): string {
  const cleaned = line
    .replace(/[，。！？、；：“”‘’（）()《》【】\[\],.!?;:'"\-—…\s]+$/g, '')
    .trim()
  if (!cleaned) return ''
  const lastChar = cleaned[cleaned.length - 1]
  if (/[\u4e00-\u9fff]/.test(lastChar)) {
    return CJK_CHAR_TO_RHYME.get(lastChar) ?? lastChar
  }
  const engWord = cleaned.toLowerCase().match(/([a-z]{2,})$/)
  if (engWord) {
    const w = engWord[1]
    const vowelTail = w.match(/[aeiouy][a-z]*$/)
    return vowelTail ? vowelTail[0].slice(-3) : w.slice(-2)
  }
  return ''
}

function countLyricUnits(line: string): { count: number; isCjk: boolean } {
  const cjk = line.match(/[\u4e00-\u9fff]/g)
  if (cjk && cjk.length > 0) {
    return { count: cjk.length, isCjk: true }
  }
  const words = line
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  let syllables = 0
  for (const w of words) {
    const groups = w.replace(/e$/, '').match(/[aeiouy]+/g)
    syllables += Math.max(1, groups ? groups.length : 1)
  }
  return { count: syllables, isCjk: false }
}

export function analyzeLyrics(lyrics: string, bpm = 96): LyricsAuditSummary {
  const sections = parseLyricsToSections(lyrics)
  const rhymeCounts = new Map<string, number>()
  const rawItems: Array<{
    sectionIndex: number
    lineIndex: number
    text: string
    unitCount: number
    isCjk: boolean
    density: LyricDensityLevel
    rhymeKey: string
  }> = []

  const tempoScale = Math.max(0.75, Math.min(1.35, bpm / 96))
  const cjkTightThreshold = Math.round(14 * tempoScale)
  const cjkSparseThreshold = Math.max(4, Math.round(6 * tempoScale))

  let totalUnits = 0
  let tightLines = 0

  sections.forEach((sec, sIdx) => {
    sec.lines.forEach((text, lIdx) => {
      const { count, isCjk } = countLyricUnits(text)
      totalUnits += count
      let density: LyricDensityLevel = 'balanced'
      if (isCjk) {
        if (count > cjkTightThreshold) density = 'tight'
        else if (count < cjkSparseThreshold) density = 'sparse'
      } else {
        if (count > Math.round(16 * tempoScale)) density = 'tight'
        else if (count < 5) density = 'sparse'
      }
      if (density === 'tight') tightLines++
      const rhymeKey = extractLineRhymeKey(text)
      if (rhymeKey) rhymeCounts.set(rhymeKey, (rhymeCounts.get(rhymeKey) ?? 0) + 1)
      rawItems.push({
        sectionIndex: sIdx,
        lineIndex: lIdx,
        text,
        unitCount: count,
        isCjk,
        density,
        rhymeKey
      })
    })
  })

  // Assign stable color indices (0..4) only to rhyme keys that appear at least twice
  const rhymeColorMap = new Map<string, number>()
  let nextColor = 0
  for (const [rk, cnt] of rhymeCounts.entries()) {
    if (cnt >= 2) {
      rhymeColorMap.set(rk, nextColor % 5)
      nextColor++
    }
  }

  const lines: LyricLineAnalysis[] = rawItems.map((it) => ({
    ...it,
    rhymeColorIndex: it.rhymeKey && rhymeColorMap.has(it.rhymeKey) ? (rhymeColorMap.get(it.rhymeKey) as number) : -1
  }))

  // Estimate realistic sung duration including intro/interlude/outro breathing room
  const secPerUnit = Math.max(0.28, Math.min(0.55, 42 / Math.max(60, bpm)))
  const structurePadding = Math.max(12, sections.length * 5.5)
  const estimatedDurationSec = Math.round(totalUnits * secPerUnit + structurePadding)

  return {
    sectionCount: sections.length,
    lineCount: lines.length,
    totalUnits,
    estimatedDurationSec,
    tightLines,
    rhymeGroupCount: rhymeColorMap.size,
    lines
  }
}

export function buildOfflineSongDraft(req: SongWriteRequest): SongWriteResult {
  const insp = (req.inspiration || '').trim()
  const isEn = (req.language || 'zh-CN').toLowerCase().startsWith('en')
  const matchedPreset =
    MUSIC_STYLE_INSPIRATIONS.find(
      (p) =>
        (req.stylePrompt && req.stylePrompt.includes(p.nameZh)) ||
        (insp && (insp.includes(p.nameZh) || p.tagsZh.some((tag) => insp.includes(tag))))
    ) ?? MUSIC_STYLE_INSPIRATIONS[0]

  const bpm = req.bpm && req.bpm >= 50 && req.bpm <= 200 ? req.bpm : matchedPreset.bpm
  const keySignature = req.keySignature?.trim() || `${matchedPreset.keyRoot} Major`
  const chordPresetId = req.chordPresetId?.trim() || matchedPreset.chordPresetId
  const stylePrompt = req.stylePrompt?.trim() || matchedPreset.stylePrompt
  const styleTags = isEn ? [...matchedPreset.tagsEn] : [...matchedPreset.tagsZh]

  if (req.mode === 'analyze_lyrics') {
    const lyr = req.lyrics || ''
    return {
      ok: true,
      mode: req.mode,
      source: 'offline',
      title: req.title?.trim() || '未命名歌本',
      stylePrompt,
      styleTags,
      bpm,
      keySignature,
      chordPresetId,
      lyrics: lyr,
      audit: analyzeLyrics(lyr, bpm)
    }
  }

  if (req.mode === 'rewrite_section' || req.mode === 'polish_rhyme') {
    const baseLine = (req.targetLine || '').trim()
    const improved = isEn
      ? baseLine
        ? `${baseLine.replace(/[.!?]+$/, '')} under amber skies`
        : 'Golden evening wind carries your quiet name'
      : baseLine
        ? baseLine.length > 13
          ? baseLine.slice(0, 11)
          : baseLine.endsWith('风') || baseLine.endsWith('空')
            ? baseLine
            : `${baseLine.replace(/[，。！？]+$/, '')}落晚风`
        : '晚风轻拂过盛夏未寄出的诗'
    const updatedLyrics =
      req.lyrics && baseLine && req.lyrics.includes(baseLine)
        ? req.lyrics.replace(baseLine, improved)
        : req.lyrics || `[副歌]\n${improved}`
    return {
      ok: true,
      mode: req.mode,
      source: 'offline',
      title: req.title?.trim() || '未命名歌本',
      stylePrompt,
      styleTags,
      bpm,
      keySignature,
      chordPresetId,
      lyrics: updatedLyrics,
      suggestedLine: improved,
      audit: analyzeLyrics(updatedLyrics, bpm),
      note: '离线词曲引擎已完成润色（配置本地或云端 LLM 后可获得更自由的创意改写）。'
    }
  }

  if (req.mode === 'continue_section') {
    const extra = isEn
      ? ['Footsteps linger where the lantern light stays warm', 'Hold this twilight close before the summer turns']
      : ['蝉鸣穿过旧窗台把余晖轻轻叠好', '风里还留着那年未说出口的心跳']
    const base = (req.lyrics || '').trimEnd()
    const updatedLyrics = base ? `${base}\n${extra.join('\n')}` : `[副歌]\n${extra.join('\n')}`
    return {
      ok: true,
      mode: req.mode,
      source: 'offline',
      title: req.title?.trim() || '未命名歌本',
      stylePrompt,
      styleTags,
      bpm,
      keySignature,
      chordPresetId,
      lyrics: updatedLyrics,
      suggestedLine: extra.join('\n'),
      audit: analyzeLyrics(updatedLyrics, bpm),
      note: '已按当前语境离线续写两句。'
    }
  }

  // draft_song: full structured songwriting draft
  const title =
    req.title?.trim() ||
    (insp
      ? insp
          .replace(/[，。！？、,.!?\s]+/g, ' ')
          .trim()
          .slice(0, 8)
      : isEn
        ? 'When Gardenia Breezes Blow'
        : '栀子风来时')

  const lyrics = req.instrumental
    ? `[前奏 | 轻柔主题乐器引入]\n\n[主段 | 细腻铺陈]\n\n[高潮 | 全编曲情绪推升]\n\n[尾奏 | 留白渐弱]`
    : isEn
      ? [
          '[Verse]',
          'Alley power lines trace the clear afternoon sky',
          'Warm acoustic chords let the quiet breezes drift by',
          'White gardenia petals rest beside your canvas bag',
          'A folded handwritten note tucked softly in my sleeve',
          '',
          '[Chorus]',
          'In the midsummer dusk I write down your name',
          'Amber sunset stretches our shadows into quiet verse',
          'The whole little town stood still when you looked back',
          'Like clear-sky memories steeped inside this twilight'
        ].join('\n')
      : [
          '[主歌]',
          '巷口旧电线绕着晴空',
          '木吉他弹散午后懒风',
          '你的帆布袋沾满栀子白',
          '把折皱信纸塞进我袖中',
          '',
          '[预副歌]',
          '阵雨刚打湿操场红砖',
          '蝉鸣突然落满稻田',
          '',
          '[副歌]',
          '我在盛夏晚风写下你名字',
          '橘色夕阳把影子拉成诗',
          '你回眸那秒整个小镇停滞',
          '像初晴天空酿好的往事'
        ].join('\n')

  return {
    ok: true,
    mode: 'draft_song',
    source: 'offline',
    title,
    stylePrompt,
    styleTags,
    bpm,
    keySignature,
    chordPresetId,
    lyrics,
    audit: analyzeLyrics(lyrics, bpm),
    note: '已生成完整词曲骨架（配置本地 Ollama 或 API 模型后，点击 AI 写全曲可按任意主题自由作词）。'
  }
}

export function createDefaultSeedDraft(now = Date.now()): SongDraft {
  return {
    id: 'draft-gardenia-seed',
    title: '栀子风来时',
    stylePrompt: '木吉他指弹、夏夜微风、清澈男声、渐强副歌',
    styleTags: ['木吉他', '夏夜微风', '清澈男声', '渐强副歌'],
    language: 'zh-CN',
    bpm: 96,
    keySignature: 'G Major',
    chordPresetId: 'canon-1564',
    mode: 'song',
    durationSec: 120,
    lyrics: [
      '[主歌]',
      '巷口旧电线绕着晴空',
      '木吉他弹散午后懒风',
      '你的帆布袋沾满栀子白',
      '把折皱信纸塞进我袖中',
      '',
      '[副歌]',
      '我在盛夏晚风写下你名字',
      '橘色夕阳把影子拉成诗',
      '你回眸那秒整个小镇停滞',
      '像初晴天空酿好的往事'
    ].join('\n'),
    updatedAt: now,
    createdAt: now
  }
}
