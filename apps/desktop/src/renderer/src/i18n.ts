export type AppLanguage = 'en' | 'zh-CN' | 'ja' | 'fr' | 'de' | 'ko'

export interface LanguageOption {
  code: AppLanguage
  nativeLabel: string
  englishName: string
  shortBadge: string
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'en', nativeLabel: 'English', englishName: 'English', shortBadge: 'EN' },
  { code: 'zh-CN', nativeLabel: '简体中文', englishName: 'Chinese (Simplified)', shortBadge: '中文' },
  { code: 'ja', nativeLabel: '日本語', englishName: 'Japanese', shortBadge: '日本語' },
  { code: 'fr', nativeLabel: 'Français', englishName: 'French', shortBadge: 'FR' },
  { code: 'de', nativeLabel: 'Deutsch', englishName: 'German', shortBadge: 'DE' },
  { code: 'ko', nativeLabel: '한국어', englishName: 'Korean', shortBadge: '한국어' }
]

export const LANGUAGE_STORAGE_KEY = 'openeditroom.language'

export function normalizeLanguage(raw: unknown): AppLanguage | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase().replace(/_/g, '-')
  if (!s) return null
  if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en'
  if (s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'cn' || s === 'chinese') return 'zh-CN'
  if (s === 'ja' || s === 'ja-jp' || s === 'jp' || s === 'japanese') return 'ja'
  if (s === 'fr' || s.startsWith('fr-') || s === 'french') return 'fr'
  if (s === 'de' || s.startsWith('de-') || s === 'german') return 'de'
  if (s === 'ko' || s === 'ko-kr' || s === 'kr' || s === 'korean') return 'ko'
  return null
}

export function detectInitialLanguage(): AppLanguage {
  try {
    const saved = normalizeLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY))
    if (saved) return saved
  } catch {
    // ignore storage errors
  }
  const nav = normalizeLanguage(typeof navigator !== 'undefined' ? navigator.language : 'en')
  return nav ?? 'en'
}

export interface TranslationDict {
  // Topbar
  open: string
  save: string
  autoSaving: string
  savedAt: string
  synced: string
  themeLabel: string
  themeDark: string
  themeGrey: string
  themeAmber: string
  themeLight: string
  themeSystem: string
  health: string
  magicAi: string
  autoEdit: string
  cutting: string
  settings: string
  exportBtn: string
  shortcuts: string

  // Media Library
  mediaHeader: string
  casesBtn: string
  browseCasesCta: string
  demo: string
  importBtn: string
  loadDemoMedia: string
  searchPlaceholder: string
  filterAll: string
  filterVideo: string
  filterImage: string
  filterAudio: string
  allItems: string
  newFolder: string
  hiddenItems: string
  dropMediaHint: string
  noMatchingMedia: string

  // Timeline toolbar & controls
  split: string
  deleteBtn: string
  undo: string
  redo: string
  addTitle: string
  addSolid: string
  cutSilences: string
  closeGaps: string
  strip: string
  snap: string
  sticky: string
  fit: string

  // Context menu
  ctxSplitAtPlayhead: string
  ctxDuplicate: string
  ctxCopyAttributes: string
  ctxPasteAttributes: string
  ctxDetachAudio: string
  ctxToggleReverse: string
  ctxInsertFreeze: string
  ctxToggleDissolve: string
  ctxToggleMute: string
  ctxCutSilences: string
  ctxDelete: string
  ctxRippleDelete: string

  // Inspector
  sequence: string
  gradeHeader: string
  abBypass: string
  reset: string
  shadows: string
  midtones: string
  highlights: string
  exposure: string
  contrast: string
  saturate: string
  temp: string
  tint: string
  fadeAndTransition: string
  fadeIn: string
  fadeOut: string
  volume: string
  captions: string
  noClipHint: string

  // Settings Modal
  settingsTitle: string
  settingsSubtitle: string
  settingsLanguageSection: string
  settingsLanguageHint: string
  settingsAppearanceSection: string
  settingsAppearanceHint: string
  settingsAiSection: string
  settingsSwarmToggle: string
  settingsSwarmDesc: string
  settingsOpenMcp: string
  settingsOpenShortcuts: string
  settingsShortcutHint: string
  close: string

  // Toast messages
  languageSwitched: string
}

const EN: TranslationDict = {
  open: 'Open',
  save: 'Save',
  autoSaving: 'Auto-saving…',
  savedAt: 'Saved',
  synced: 'Synced',
  themeLabel: 'Theme',
  themeDark: 'Dark',
  themeGrey: 'Grey',
  themeAmber: 'Amber',
  themeLight: 'Light',
  themeSystem: 'System',
  health: 'Health',
  magicAi: 'Magic AI',
  autoEdit: 'Auto Edit',
  cutting: 'Cutting...',
  settings: 'Settings',
  exportBtn: 'Export',
  shortcuts: 'Shortcuts',

  mediaHeader: 'MEDIA',
  casesBtn: 'Cases',
  browseCasesCta: 'Browse 5 Case Library',
  demo: 'Demo',
  importBtn: '+ Import',
  loadDemoMedia: '+ Load Demo Media',
  searchPlaceholder: 'Search media, tags, or "spoken words"...',
  filterAll: 'All',
  filterVideo: 'Video',
  filterImage: 'Image',
  filterAudio: 'Audio',
  allItems: 'All Media',
  newFolder: '+ Folder',
  hiddenItems: 'Hidden',
  dropMediaHint: 'Drop video, audio, or images anywhere or click + Import (Ctrl+I)',
  noMatchingMedia: 'No matching media',

  split: 'Split',
  deleteBtn: 'Delete',
  undo: 'Undo',
  redo: 'Redo',
  addTitle: '+ Title',
  addSolid: '+ Solid',
  cutSilences: 'Cut Silences',
  closeGaps: 'Close Gaps',
  strip: 'Strip',
  snap: 'Snap',
  sticky: 'Sticky',
  fit: 'Fit',

  ctxSplitAtPlayhead: 'Split at Playhead (B)',
  ctxDuplicate: 'Duplicate (Ctrl+D)',
  ctxCopyAttributes: 'Copy Attributes (Ctrl+Shift+C)',
  ctxPasteAttributes: 'Paste Attributes (Ctrl+Shift+V)',
  ctxDetachAudio: 'Detach Audio',
  ctxToggleReverse: 'Toggle Reverse',
  ctxInsertFreeze: 'Insert 1.5s Freeze Frame',
  ctxToggleDissolve: 'Toggle 0.5s Dissolve',
  ctxToggleMute: 'Toggle Mute (D)',
  ctxCutSilences: 'Cut Silences (Jump-Cut)',
  ctxDelete: 'Delete (Del)',
  ctxRippleDelete: 'Ripple Delete (Shift+Del)',

  sequence: 'SEQUENCE',
  gradeHeader: 'GRADE (GPU WGSL)',
  abBypass: 'A/B',
  reset: 'Reset',
  shadows: 'Shadows',
  midtones: 'Midtones',
  highlights: 'Highlights',
  exposure: 'Exposure',
  contrast: 'Contrast',
  saturate: 'Saturate',
  temp: 'Temp',
  tint: 'Tint',
  fadeAndTransition: 'FADE & TRANSITION',
  fadeIn: 'Fade In',
  fadeOut: 'Fade Out',
  volume: 'Volume',
  captions: 'CAPTIONS',
  noClipHint: 'Click any clip on the timeline to grade with the real GPU 32³ 3D LUT shader, adjust fades, transitions, or transform.',

  settingsTitle: 'Settings',
  settingsSubtitle: 'Language, appearance, and AI workspace preferences',
  settingsLanguageSection: 'INTERFACE LANGUAGE',
  settingsLanguageHint: 'Switch display language immediately across the editor (also controllable via MCP set_ui_state).',
  settingsAppearanceSection: 'APPEARANCE & THEME',
  settingsAppearanceHint: 'Choose from 5 Editroom-compatible studio themes or follow your OS dark/light mode.',
  settingsAiSection: 'AI ORCHESTRATION & MCP',
  settingsSwarmToggle: 'Magic Show & Agent Presence',
  settingsSwarmDesc: 'Show spotlight scans, swarm cursors, and live agent presence during Magic AI & MCP edits.',
  settingsOpenMcp: 'Configure MCP Server',
  settingsOpenShortcuts: 'Keyboard Shortcuts (?)',
  settingsShortcutHint: 'Shortcut: Ctrl+, opens Settings anytime',
  close: 'Close',

  languageSwitched: 'Language switched to English'
}

const ZH_CN: TranslationDict = {
  open: '打开',
  save: '保存',
  autoSaving: '自动保存中…',
  savedAt: '已保存',
  synced: '已同步',
  themeLabel: '主题',
  themeDark: '暗黑',
  themeGrey: '深灰',
  themeAmber: '琥珀',
  themeLight: '浅色',
  themeSystem: '跟随系统',
  health: '工程体检',
  magicAi: 'Magic AI',
  autoEdit: '一键混剪',
  cutting: '剪辑中...',
  settings: '设置',
  exportBtn: '导出',
  shortcuts: '快捷键',

  mediaHeader: '素材库',
  casesBtn: '案例库',
  browseCasesCta: '浏览 5 大社区案例库',
  demo: '示例',
  importBtn: '+ 导入',
  loadDemoMedia: '+ 加载示例素材',
  searchPlaceholder: '搜索素材、画面标签或 "台词关键词"...',
  filterAll: '全部',
  filterVideo: '视频',
  filterImage: '图片',
  filterAudio: '音频',
  allItems: '全部素材',
  newFolder: '+ 文件夹',
  hiddenItems: '已隐藏',
  dropMediaHint: '拖拽视频、音频或图片到任意区域，或点击 + 导入 (Ctrl+I)',
  noMatchingMedia: '未找到匹配素材',

  split: '切分',
  deleteBtn: '删除',
  undo: '撤销',
  redo: '重做',
  addTitle: '+ 标题',
  addSolid: '+ 色块',
  cutSilences: '去静音',
  closeGaps: '去黑场',
  strip: '胶片条',
  snap: '吸附',
  sticky: '粘连',
  fit: '适配',

  ctxSplitAtPlayhead: '在播放头处切分 (B)',
  ctxDuplicate: '复制片段 (Ctrl+D)',
  ctxCopyAttributes: '复制属性 (Ctrl+Shift+C)',
  ctxPasteAttributes: '粘贴属性 (Ctrl+Shift+V)',
  ctxDetachAudio: '分离音频',
  ctxToggleReverse: '切换倒放',
  ctxInsertFreeze: '插入 1.5 秒定格帧',
  ctxToggleDissolve: '切换 0.5 秒叠化转场',
  ctxToggleMute: '静音 / 取消静音 (D)',
  ctxCutSilences: '一键去静音气口',
  ctxDelete: '删除 (Del)',
  ctxRippleDelete: '波纹删除 (Shift+Del)',

  sequence: '序列参数',
  gradeHeader: 'GPU 调色 (32³ LUT)',
  abBypass: '对比',
  reset: '重置',
  shadows: '阴影',
  midtones: '中间调',
  highlights: '高光',
  exposure: '曝光',
  contrast: '对比度',
  saturate: '饱和度',
  temp: '色温',
  tint: '色调',
  fadeAndTransition: '淡化与转场',
  fadeIn: '淡入',
  fadeOut: '淡出',
  volume: '音量',
  captions: '字幕轨',
  noClipHint: '点击时间轴上的任意片段，即可通过 GPU 32³ 3D LUT 进行实时调色、特效、转场或变换编辑。',

  settingsTitle: '偏好设置',
  settingsSubtitle: '管理界面语言、暗房外观主题与 AI 蜂群工作台偏好',
  settingsLanguageSection: '界面语言',
  settingsLanguageHint: '实时切换整个剪辑界面的显示语言（同步支持 MCP set_ui_state 与 Magic AI 语音/指令切换）。',
  settingsAppearanceSection: '外观主题',
  settingsAppearanceHint: '内置 5 套专业暗房主题，支持跟随系统深浅色自动切换。',
  settingsAiSection: 'AI 编排与 MCP 协同',
  settingsSwarmToggle: 'Magic Show 蜂群演出与驻留光标',
  settingsSwarmDesc: 'Magic AI 或外部 MCP 剪辑时，展示聚光扫描、蜂群协作演出与智能体呼吸驻留光标。',
  settingsOpenMcp: '配置 MCP 服务',
  settingsOpenShortcuts: '快捷键速查 (?)',
  settingsShortcutHint: '快捷键：随时按 Ctrl+, 打开偏好设置',
  close: '关闭',

  languageSwitched: '界面语言已切换为简体中文'
}

const JA: TranslationDict = {
  open: '開く',
  save: '保存',
  autoSaving: '自動保存中…',
  savedAt: '保存済み',
  synced: '同期済み',
  themeLabel: 'テーマ',
  themeDark: 'ダーク',
  themeGrey: 'グレー',
  themeAmber: 'アンバー',
  themeLight: 'ライト',
  themeSystem: 'システム',
  health: '診断',
  magicAi: 'Magic AI',
  autoEdit: '自動編集',
  cutting: '編集中...',
  settings: '設定',
  exportBtn: '書き出し',
  shortcuts: 'ショートカット',

  mediaHeader: 'メディア',
  casesBtn: '事例集',
  browseCasesCta: '5つの事例ライブラリを見る',
  demo: 'デモ',
  importBtn: '+ 読み込み',
  loadDemoMedia: '+ デモ素材を読み込む',
  searchPlaceholder: '素材・タグ・"セリフ" を検索...',
  filterAll: 'すべて',
  filterVideo: '動画',
  filterImage: '画像',
  filterAudio: '音声',
  allItems: 'すべて',
  newFolder: '+ フォルダ',
  hiddenItems: '非表示',
  dropMediaHint: '動画・音声・画像をドラッグ＆ドロップ、または + 読み込み (Ctrl+I)',
  noMatchingMedia: '一致する素材がありません',

  split: '分割',
  deleteBtn: '削除',
  undo: '戻す',
  redo: 'やり直し',
  addTitle: '+ タイトル',
  addSolid: '+ カラー',
  cutSilences: '無音カット',
  closeGaps: 'ギャップ削除',
  strip: 'ストリップ',
  snap: 'スナップ',
  sticky: 'スティッキー',
  fit: '全体表示',

  ctxSplitAtPlayhead: '再生ヘッドで分割 (B)',
  ctxDuplicate: '複製 (Ctrl+D)',
  ctxCopyAttributes: '属性をコピー (Ctrl+Shift+C)',
  ctxPasteAttributes: '属性をペースト (Ctrl+Shift+V)',
  ctxDetachAudio: 'オーディオを分離',
  ctxToggleReverse: '逆再生を切り替え',
  ctxInsertFreeze: '1.5秒フリーズフレーム挿入',
  ctxToggleDissolve: '0.5秒ディゾルブ切替',
  ctxToggleMute: 'ミュート切替 (D)',
  ctxCutSilences: '無音区間を自動カット',
  ctxDelete: '削除 (Del)',
  ctxRippleDelete: 'リップル削除 (Shift+Del)',

  sequence: 'シーケンス',
  gradeHeader: 'カラーグレーディング (GPU)',
  abBypass: 'A/B',
  reset: 'リセット',
  shadows: 'シャドウ',
  midtones: 'ミッドトーン',
  highlights: 'ハイライト',
  exposure: '露出',
  contrast: 'コントラスト',
  saturate: '彩度',
  temp: '色温度',
  tint: '色合い',
  fadeAndTransition: 'フェード＆トランジション',
  fadeIn: 'フェードイン',
  fadeOut: 'フェードアウト',
  volume: '音量',
  captions: '字幕',
  noClipHint: 'タイムライン上のクリップを選択すると、GPU 32³ 3D LUT カラー調整やエフェクトを編集できます。',

  settingsTitle: '環境設定',
  settingsSubtitle: '表示言語、外観テーマ、AI ワークスペース設定',
  settingsLanguageSection: '表示言語',
  settingsLanguageHint: 'エディタ全体の表示言語を即座に切り替えます（MCP からも制御可能）。',
  settingsAppearanceSection: '外観テーマ',
  settingsAppearanceHint: '5種類のスタジオテーマから選択、または OS 設定に連動します。',
  settingsAiSection: 'AI オーケストレーション＆MCP',
  settingsSwarmToggle: 'Magic Show 演出・エージェント常駐',
  settingsSwarmDesc: 'Magic AI や MCP 編集時にスポットライト走査、スウォーム演出、エージェントカーソルを表示します。',
  settingsOpenMcp: 'MCP サーバー設定',
  settingsOpenShortcuts: 'キーボードショートカット (?)',
  settingsShortcutHint: 'ショートカット: Ctrl+, でいつでも設定を開けます',
  close: '閉じる',

  languageSwitched: '表示言語を日本語に切り替えました'
}

const FR: TranslationDict = {
  open: 'Ouvrir',
  save: 'Enregistrer',
  autoSaving: 'Sauvegarde…',
  savedAt: 'Enregistré',
  synced: 'Synchronisé',
  themeLabel: 'Thème',
  themeDark: 'Sombre',
  themeGrey: 'Gris',
  themeAmber: 'Ambre',
  themeLight: 'Clair',
  themeSystem: 'Système',
  health: 'Diagnostic',
  magicAi: 'Magic AI',
  autoEdit: 'Montage Auto',
  cutting: 'Montage...',
  settings: 'Paramètres',
  exportBtn: 'Exporter',
  shortcuts: 'Raccourcis',

  mediaHeader: 'MÉDIAS',
  casesBtn: 'Cas',
  browseCasesCta: 'Explorer les 5 modèles',
  demo: 'Démo',
  importBtn: '+ Importer',
  loadDemoMedia: '+ Charger médias démo',
  searchPlaceholder: 'Rechercher médias, tags ou "paroles"...',
  filterAll: 'Tous',
  filterVideo: 'Vidéo',
  filterImage: 'Image',
  filterAudio: 'Audio',
  allItems: 'Tous',
  newFolder: '+ Dossier',
  hiddenItems: 'Masqués',
  dropMediaHint: 'Déposez vos vidéos, audios ou images ici ou cliquez sur + Importer (Ctrl+I)',
  noMatchingMedia: 'Aucun média correspondant',

  split: 'Couper',
  deleteBtn: 'Supprimer',
  undo: 'Annuler',
  redo: 'Rétablir',
  addTitle: '+ Titre',
  addSolid: '+ Fond',
  cutSilences: 'Couper silences',
  closeGaps: 'Suppr. espaces',
  strip: 'Pellicule',
  snap: 'Aimant',
  sticky: 'Collant',
  fit: 'Ajuster',

  ctxSplitAtPlayhead: 'Couper à la tête de lecture (B)',
  ctxDuplicate: 'Dupliquer (Ctrl+D)',
  ctxCopyAttributes: 'Copier les attributs (Ctrl+Shift+C)',
  ctxPasteAttributes: 'Coller les attributs (Ctrl+Shift+V)',
  ctxDetachAudio: 'Détacher l’audio',
  ctxToggleReverse: 'Inverser la lecture',
  ctxInsertFreeze: 'Insérer arrêt sur image 1,5s',
  ctxToggleDissolve: 'Fondu enchaîné 0,5s',
  ctxToggleMute: 'Muet / Son (D)',
  ctxCutSilences: 'Supprimer les silences',
  ctxDelete: 'Supprimer (Suppr)',
  ctxRippleDelete: 'Suppression propagée (Maj+Suppr)',

  sequence: 'SÉQUENCE',
  gradeHeader: 'ÉTALONNAGE (GPU WGSL)',
  abBypass: 'A/B',
  reset: 'Réinit.',
  shadows: 'Ombres',
  midtones: 'Tons moyens',
  highlights: 'Hautes lum.',
  exposure: 'Exposition',
  contrast: 'Contraste',
  saturate: 'Saturation',
  temp: 'Température',
  tint: 'Teinte',
  fadeAndTransition: 'FONDUS & TRANSITIONS',
  fadeIn: 'Fondu entrée',
  fadeOut: 'Fondu sortie',
  volume: 'Volume',
  captions: 'SOUS-TITRES',
  noClipHint: 'Sélectionnez un plan sur la timeline pour étalonner avec la LUT 3D GPU 32³, régler les fondus ou effets.',

  settingsTitle: 'Paramètres',
  settingsSubtitle: 'Langue de l’interface, apparence et espace de travail IA',
  settingsLanguageSection: 'LANGUE DE L’INTERFACE',
  settingsLanguageHint: 'Changez immédiatement la langue affichée dans tout l’éditeur (contrôlable via MCP).',
  settingsAppearanceSection: 'APPARENCE & THÈME',
  settingsAppearanceHint: 'Choisissez parmi 5 thèmes studio ou suivez le mode clair/sombre du système.',
  settingsAiSection: 'ORCHESTRATION IA & MCP',
  settingsSwarmToggle: 'Magic Show & Présence Agent',
  settingsSwarmDesc: 'Affiche le scan projecteur, le spectacle Swarm et les curseurs vivants des agents Magic AI et MCP.',
  settingsOpenMcp: 'Configurer le serveur MCP',
  settingsOpenShortcuts: 'Raccourcis clavier (?)',
  settingsShortcutHint: 'Raccourci : Ctrl+, ouvre les paramètres à tout moment',
  close: 'Fermer',

  languageSwitched: 'Langue changée en Français'
}

const DE: TranslationDict = {
  open: 'Öffnen',
  save: 'Speichern',
  autoSaving: 'Speichert…',
  savedAt: 'Gespeichert',
  synced: 'Synchron',
  themeLabel: 'Design',
  themeDark: 'Dunkel',
  themeGrey: 'Grau',
  themeAmber: 'Bernstein',
  themeLight: 'Hell',
  themeSystem: 'System',
  health: 'Prüfung',
  magicAi: 'Magic AI',
  autoEdit: 'Auto-Schnitt',
  cutting: 'Schneidet...',
  settings: 'Einstellungen',
  exportBtn: 'Exportieren',
  shortcuts: 'Tastenkürzel',

  mediaHeader: 'MEDIEN',
  casesBtn: 'Fälle',
  browseCasesCta: '5 Fallstudien durchsuchen',
  demo: 'Demo',
  importBtn: '+ Import',
  loadDemoMedia: '+ Demo-Medien laden',
  searchPlaceholder: 'Medien, Tags oder "gesprochene Worte" suchen...',
  filterAll: 'Alle',
  filterVideo: 'Video',
  filterImage: 'Bild',
  filterAudio: 'Audio',
  allItems: 'Alle Medien',
  newFolder: '+ Ordner',
  hiddenItems: 'Ausgeblendet',
  dropMediaHint: 'Videos, Audio oder Bilder hier ablegen oder + Import klicken (Ctrl+I)',
  noMatchingMedia: 'Keine passenden Medien',

  split: 'Teilen',
  deleteBtn: 'Löschen',
  undo: 'Rückgängig',
  redo: 'Wiederholen',
  addTitle: '+ Titel',
  addSolid: '+ Farbfläche',
  cutSilences: 'Pausen entfernen',
  closeGaps: 'Lücken schließen',
  strip: 'Filmstreifen',
  snap: 'Einrasten',
  sticky: 'Magnetisch',
  fit: 'Einpassen',

  ctxSplitAtPlayhead: 'Am Abspielkopf teilen (B)',
  ctxDuplicate: 'Duplizieren (Ctrl+D)',
  ctxCopyAttributes: 'Attribute kopieren (Ctrl+Shift+C)',
  ctxPasteAttributes: 'Attribute einfügen (Ctrl+Shift+V)',
  ctxDetachAudio: 'Audio trennen',
  ctxToggleReverse: 'Rückwärts umschalten',
  ctxInsertFreeze: '1,5s Standbild einfügen',
  ctxToggleDissolve: '0,5s Überblendung',
  ctxToggleMute: 'Stummschalten (D)',
  ctxCutSilences: 'Stille automatisch schneiden',
  ctxDelete: 'Löschen (Entf)',
  ctxRippleDelete: 'Ripple-Löschen (Shift+Entf)',

  sequence: 'SEQUENZ',
  gradeHeader: 'FARBKORREKTUR (GPU)',
  abBypass: 'A/B',
  reset: 'Zurücksetzen',
  shadows: 'Tiefen',
  midtones: 'Mitten',
  highlights: 'Lichter',
  exposure: 'Belichtung',
  contrast: 'Kontrast',
  saturate: 'Sättigung',
  temp: 'Farbtemp.',
  tint: 'Farbton',
  fadeAndTransition: 'BLENDEN & ÜBERGÄNGE',
  fadeIn: 'Einblenden',
  fadeOut: 'Ausblenden',
  volume: 'Lautstärke',
  captions: 'UNTERTITEL',
  noClipHint: 'Wählen Sie einen Clip auf der Timeline für GPU-32³-LUT-Grading, Effekte oder Übergänge.',

  settingsTitle: 'Einstellungen',
  settingsSubtitle: 'Sprache, Erscheinungsbild und KI-Workspace-Präferenzen',
  settingsLanguageSection: 'OBERFLÄCHENSPRACHE',
  settingsLanguageHint: 'Sprache sofort im gesamten Editor umschalten (auch per MCP steuerbar).',
  settingsAppearanceSection: 'DESIGN & FARBSCHEMA',
  settingsAppearanceHint: 'Wählen Sie eines von 5 Studio-Designs oder folgen Sie dem Systemmodus.',
  settingsAiSection: 'KI-ORCHESTRIERUNG & MCP',
  settingsSwarmToggle: 'Magic Show & Agent-Präsenz',
  settingsSwarmDesc: 'Zeigt Spotlight-Scans, Swarm-Choreografie und aktive Agent-Cursor bei Magic AI & MCP.',
  settingsOpenMcp: 'MCP-Server konfigurieren',
  settingsOpenShortcuts: 'Tastenkürzel (?)',
  settingsShortcutHint: 'Tastenkürzel: Ctrl+, öffnet jederzeit die Einstellungen',
  close: 'Schließen',

  languageSwitched: 'Sprache auf Deutsch umgestellt'
}

const KO: TranslationDict = {
  open: '열기',
  save: '저장',
  autoSaving: '자동 저장 중…',
  savedAt: '저장됨',
  synced: '동기화됨',
  themeLabel: '테마',
  themeDark: '다크',
  themeGrey: '그레이',
  themeAmber: '앰버',
  themeLight: '라이트',
  themeSystem: '시스템',
  health: '점검',
  magicAi: 'Magic AI',
  autoEdit: '자동 편집',
  cutting: '편집 중...',
  settings: '설정',
  exportBtn: '내보내기',
  shortcuts: '단축키',

  mediaHeader: '미디어',
  casesBtn: '사례집',
  browseCasesCta: '5가지 사례 라이브러리 보기',
  demo: '데모',
  importBtn: '+ 가져오기',
  loadDemoMedia: '+ 데모 미디어 불러오기',
  searchPlaceholder: '미디어, 태그 또는 "대사" 검색...',
  filterAll: '전체',
  filterVideo: '비디오',
  filterImage: '이미지',
  filterAudio: '오디오',
  allItems: '전체 미디어',
  newFolder: '+ 폴더',
  hiddenItems: '숨김',
  dropMediaHint: '비디오·오디오·이미지를 드래그하거나 + 가져오기(Ctrl+I)를 클릭하세요',
  noMatchingMedia: '일치하는 미디어가 없습니다',

  split: '분할',
  deleteBtn: '삭제',
  undo: '실행 취소',
  redo: '다시 실행',
  addTitle: '+ 자막 타이틀',
  addSolid: '+ 단색',
  cutSilences: '무음 제거',
  closeGaps: '빈틈 제거',
  strip: '필름스트립',
  snap: '스냅',
  sticky: '스티키',
  fit: '전체 맞춤',

  ctxSplitAtPlayhead: '재생 헤드에서 분할 (B)',
  ctxDuplicate: '복제 (Ctrl+D)',
  ctxCopyAttributes: '속성 복사 (Ctrl+Shift+C)',
  ctxPasteAttributes: '속성 붙여넣기 (Ctrl+Shift+V)',
  ctxDetachAudio: '오디오 분리',
  ctxToggleReverse: '역재생 전환',
  ctxInsertFreeze: '1.5초 정지 프레임 삽입',
  ctxToggleDissolve: '0.5초 디졸브 전환',
  ctxToggleMute: '음소거 전환 (D)',
  ctxCutSilences: '무음 구간 자동 컷',
  ctxDelete: '삭제 (Del)',
  ctxRippleDelete: '리플 삭제 (Shift+Del)',

  sequence: '시퀀스',
  gradeHeader: '색보정 (GPU WGSL)',
  abBypass: 'A/B',
  reset: '초기화',
  shadows: '섀도우',
  midtones: '미드톤',
  highlights: '하이라이트',
  exposure: '노출',
  contrast: '대비',
  saturate: '채도',
  temp: '색온도',
  tint: '틴트',
  fadeAndTransition: '페이드 및 전환',
  fadeIn: '페이드 인',
  fadeOut: '페이드 아웃',
  volume: '볼륨',
  captions: '자막',
  noClipHint: '타임라인에서 클립을 클릭하면 GPU 32³ 3D LUT 색보정, 페이드 및 효과를 편집할 수 있습니다.',

  settingsTitle: '환경 설정',
  settingsSubtitle: '인터페이스 언어, 테마 및 AI 워크스페이스 설정',
  settingsLanguageSection: '인터페이스 언어',
  settingsLanguageHint: '편집기 전체 표시 언어를 즉시 전환합니다 (MCP set_ui_state 연동).',
  settingsAppearanceSection: '테마 및 외관',
  settingsAppearanceHint: '5가지 스튜디오 테마 중 선택하거나 시스템 다크/라이트 모드를 따릅니다.',
  settingsAiSection: 'AI 오케스트레이션 및 MCP',
  settingsSwarmToggle: 'Magic Show 및 에이전트 상주 커서',
  settingsSwarmDesc: 'Magic AI 또는 MCP 편집 시 스포트라이트 스캔, 스웜 연출 및 에이전트 커서를 표시합니다.',
  settingsOpenMcp: 'MCP 서버 구성',
  settingsOpenShortcuts: '단축키 안내 (?)',
  settingsShortcutHint: '단축키: 언제든 Ctrl+, 로 설정 열기',
  close: '닫기',

  languageSwitched: '인터페이스 언어가 한국어로 전환되었습니다'
}

export const TRANSLATIONS: Record<AppLanguage, TranslationDict> = {
  en: EN,
  'zh-CN': ZH_CN,
  ja: JA,
  fr: FR,
  de: DE,
  ko: KO
}

export function getTranslations(lang: AppLanguage): TranslationDict {
  return TRANSLATIONS[lang] ?? EN
}
