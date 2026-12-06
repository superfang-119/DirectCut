import type { AppLanguage } from './i18n'

export interface ExtraTranslationDict {
  // Preview Canvas Overlay & Media Context
  guidesBtn: string
  overlayBtn: string
  overlayTransform: string
  overlayMask: string
  overlayTitle: string
  relinkFile: string
  relinkFolder: string
  ctxAddToTimeline: string
  ctxMoveToRoot: string
  ctxMoveToFolder: string
  ctxNewFolderWithMedia: string
  ctxHideMedia: string
  ctxUnhideMedia: string
  ctxRelinkMedia: string
  ctxRenameFolder: string
  ctxDeleteFolder: string

  // Settings Modal ASR Section
  settingsAsrSection: string
  settingsAsrHint: string
  settingsWhisperBin: string
  settingsWhisperModel: string
  browse: string
  autoDetectPlaceholder: string

  // Export Modal
  exportTitle: string
  exportFormat: string
  exportFmtMp4: string
  exportFmtMov: string
  exportFmtWav: string
  exportFmtFcpxml: string
  exportFmtSrt: string
  exportFmtVtt: string
  exportShape: string
  exportShapeOriginal: string
  exportShapeVertical: string
  exportShapeSquare: string
  exportShapePortrait: string
  exportResolution: string
  exportSource: string
  exportCodec: string
  exportCodecH264: string
  exportCodecHevc: string
  exportCodecHevc10: string
  exportCodecProRes422HQ: string
  exportCodecProRes4444: string
  exportColorSpace: string
  exportCsSdr: string
  exportCsHlg: string
  exportCsPq: string
  exportReframeX: string
  exportReframeY: string
  exportFsr1: string
  exportLoudness: string
  exportLoudOff: string
  exportLoudYt: string
  exportLoudPodcast: string
  exportLoudBroadcast: string
  exportRangeOnly: string
  exporting: string
  exportAction: string

  // Health Check Modal
  healthTitle: string
  healthSubtitle: string
  healthScanning: string
  healthAllClear: string
  healthItemsFound: string
  healthErrors: string
  healthWarnings: string
  healthInfo: string
  healthAutoFixable: string
  healthRescan: string
  healthIncludeLoudness: string
  healthAllowPrune: string
  healthEmptyOk: string
  healthFix: string
  healthFixAll: string
  healthFixing: string

  // Inspector Effects
  secLookLut: string
  lblLook: string
  lblNoneRec709: string
  lblIntensity: string
  secScopesLevels: string
  tabHist: string
  tabWave: string
  tabParade: string
  lblBlack: string
  lblWhite: string
  secHueSat: string
  lblOn: string
  lblHue: string
  lblSat: string
  lblLight: string
  secChromaKey: string
  lblGreenScreen: string
  lblBlueScreen: string
  lblThreshold: string
  lblFeather: string
  secMask: string
  lblWidth: string
  lblHeight: string
  lblCorners: string
  lblShadow: string
  secTransformZoom: string
  lblScale: string
  lblPosX: string
  lblPosY: string
  lblFrom: string
  lblSmoothEase: string
  secSpeedRamp: string
  lblRamp: string
  lblSpeed: string
  lblPreservePitch: string
  secVoiceIso: string
  lblAmount: string

  // Inspector Captions & ASR
  capImport: string
  capExport: string
  capClear: string
  capAutoTranscribe: string
  capTranscribing: string
  capLangAuto: string
  capSize: string
  capWordHighlight: string
  capHide: string
  capTimedOverrides: string
  capAtPlayhead: string
  capOverridePlaceholder: string
  capWordFixes: string
  capWrongPlaceholder: string
  capRightPlaceholder: string

  // Inspector Text & Solid
  secTitleText: string
  txtPlaceholder: string
  lblFont: string
  lblColor: string
  lblCenter: string
  lblLower3rd: string
  lblTop: string
  lblOutline: string
  lblDropShadow: string
  lblOpacity: string
  lblBlur: string
  lblDistance: string
  secSolidColor: string
  lblFill: string

  // Shortcuts Modal
  shortcutsTitle: string
  shortcutsSubtitle: string
  shortcutsDone: string
  scGroupPlayback: string
  scGroupTimeline: string
  scGroupWorkspace: string
  scPlayPause: string
  scShuttleRev: string
  scShuttleStop: string
  scShuttleFwd: string
  scStepFrame: string
  scJumpSec: string
  scHomeEnd: string
  scSelectBlade: string
  scSplit: string
  scRippleTrim: string
  scDuplicate: string
  scCopyPasteAttr: string
  scMute: string
  scDeleteRipple: string
  scZoomFit: string
  scMultiSelect: string
  scFadeHandles: string
  scSnapSticky: string
  scInOutClear: string
  scAddMarker: string
  scNewTab: string
  scOpenProj: string
  scSaveProj: string
  scImportMedia: string
  scUndoRedo: string
  scMagicBar: string
  scSettings: string
  scToggleShortcuts: string

  // MCP Agents Modal
  mcpTitle: string
  mcpSubtitle: string
  mcpCopyUrl: string
  mcpEnabled: string
  mcpDisabled: string
  mcpOneClickSetup: string
  mcpConnected: string
  mcpReady: string
  mcpNotDetected: string
  mcpConnect: string
  mcpDisconnect: string
  mcpStdioTitle: string
  mcpCopyJson: string
  mcpRecentActivity: string
  mcpStopped: string

  // Magic Bar
  magicTitle: string
  magicDraftReview: string
  magicModelSettings: string
  magicPlaceholder: string
  magicRun: string
  magicRunning: string
  magicProvider: string
  magicModelName: string
  magicBaseUrl: string
  magicApiKey: string
  magicDetectBtn: string
  magicDetecting: string
  magicApplyDraft: string
  magicDiscardDraft: string
  magicRecent: string
  magicEscCancel: string
  magicStop: string
  magicStatusLooking: string
  magicStatusAnalyzing: string
  magicStatusThinking: string
  magicStatusEditing: string
  magicNoteDone: string
  magicNoteUndo: string
  magicNoteSpaceHint: string
  magicShowToggle: string
  magicQuickPrompts: Array<{ label: string; prompt: string }>

  // Case Library Modal
  casesModalTitle: string
  casesModalSubtitle: string
  casesAllFilter: string
  casesCategoryShorts: string
  casesCategoryCinema: string
  casesCategoryMontage: string
  casesCategoryPodcast: string
  casesCategoryHdr: string
  casesOpenDirect: string
  casesPlayMagicShow: string
  casesLoading: string
  casesEmpty: string
  casesClipsLabel: string
  casesAssetsLabel: string
  casesExportHint: string
  casesImportBasicDemo: string
  casesFooterHint: string
  casesLoadedToast: string
  casesLoadFailed: string
}

const EN_EXTRA: ExtraTranslationDict = {
  guidesBtn: 'Guides',
  overlayBtn: 'Overlay',
  overlayTransform: 'Transform',
  overlayMask: 'Mask',
  overlayTitle: 'Title',
  relinkFile: 'Relink File',
  relinkFolder: 'Relink Folder',
  ctxAddToTimeline: 'Add to Timeline',
  ctxMoveToRoot: 'Move to Root (No Folder)',
  ctxMoveToFolder: 'Move to',
  ctxNewFolderWithMedia: '+ New Folder with Media...',
  ctxHideMedia: 'Hide Media',
  ctxUnhideMedia: 'Unhide Media',
  ctxRelinkMedia: 'Relink Media File...',
  ctxRenameFolder: 'Rename Folder...',
  ctxDeleteFolder: 'Delete Folder',

  settingsAsrSection: 'OFFLINE SPEECH-TO-TEXT (WHISPER.CPP)',
  settingsAsrHint: 'Optional paths for local whisper.cpp CLI & GGML model. Leave blank for auto-discovery + pure C++ VAD fallback.',
  settingsWhisperBin: 'Whisper CLI Executable',
  settingsWhisperModel: 'Whisper Model (.bin)',
  browse: 'Browse...',
  autoDetectPlaceholder: 'Auto-detect (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: 'Export & Mastering',
  exportFormat: 'Format',
  exportFmtMp4: 'MP4 Video (H.264 / HEVC / 10-bit HDR + AAC)',
  exportFmtMov: 'MOV Master (Apple ProRes 422 HQ / 4444 + 24-bit PCM)',
  exportFmtWav: 'WAV Audio (48kHz 24-bit Stereo PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
  exportFmtSrt: 'SRT Subtitles (.srt)',
  exportFmtVtt: 'WebVTT Subtitles (.vtt)',
  exportShape: 'Shape',
  exportShapeOriginal: 'Original',
  exportShapeVertical: 'Vertical 9:16 (Shorts / Reels / Douyin)',
  exportShapeSquare: 'Square 1:1',
  exportShapePortrait: 'Portrait 4:5 (X / Instagram)',
  exportResolution: 'Resolution',
  exportSource: 'Source',
  exportCodec: 'Codec',
  exportCodecH264: 'H.264 8-bit (Maximum compatibility)',
  exportCodecHevc: 'HEVC / H.265 8-bit (Smaller file size)',
  exportCodecHevc10: 'HEVC 10-bit Main10 (HDR / High bit-depth)',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ (10-bit 4:2:2 Master)',
  exportCodecProRes4444: 'Apple ProRes 4444 (10-bit 4:4:4 + Alpha)',
  exportColorSpace: 'Color Space',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: 'Reframe X',
  exportReframeY: 'Reframe Y',
  exportFsr1: 'AMD FidelityFX FSR 1.0 GPU upscale (EASU + RCAS) when enlarging',
  exportLoudness: 'Loudness',
  exportLoudOff: 'Off (Original mix)',
  exportLoudYt: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple Podcasts (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: 'Broadcast EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: 'Export In / Out range only',
  exporting: 'Exporting…',
  exportAction: 'Export…',

  healthTitle: 'Project Health Check',
  healthSubtitle: '7-point timeline & media diagnostics with one-click safe auto-fix & media relink',
  healthScanning: 'Scanning project...',
  healthAllClear: 'All clear — ready to master',
  healthItemsFound: 'diagnostic items found',
  healthErrors: 'Errors',
  healthWarnings: 'Warnings',
  healthInfo: 'Info',
  healthAutoFixable: 'Auto-fixable',
  healthRescan: 'Re-scan',
  healthIncludeLoudness: 'Include loudness risk check (ITU-R BS.1770)',
  healthAllowPrune: 'Allow pruning unused media on Fix All',
  healthEmptyOk: 'No missing media, gaps, orphan links, or title safe-area issues detected.',
  healthFix: 'Fix',
  healthFixAll: 'Fix All',
  healthFixing: 'Fixing…',

  secLookLut: 'LOOK & 3D LUT',
  lblLook: 'Look',
  lblNoneRec709: 'None (Rec.709)',
  lblIntensity: 'Intensity',
  secScopesLevels: 'SCOPES & LEVELS',
  tabHist: 'Hist',
  tabWave: 'Wave',
  tabParade: 'Parade',
  lblBlack: 'Black',
  lblWhite: 'White',
  secHueSat: 'HUE / SATURATION',
  lblOn: 'On',
  lblHue: 'Hue',
  lblSat: 'Sat',
  lblLight: 'Light',
  secChromaKey: 'CHROMA KEY',
  lblGreenScreen: 'Green Screen',
  lblBlueScreen: 'Blue Screen',
  lblThreshold: 'Threshold',
  lblFeather: 'Feather',
  secMask: 'MASK (SDF ROUNDED)',
  lblWidth: 'Width',
  lblHeight: 'Height',
  lblCorners: 'Corners',
  lblShadow: 'Shadow',
  secTransformZoom: 'TRANSFORM & ZOOM CURVE',
  lblScale: 'Scale',
  lblPosX: 'Pos X',
  lblPosY: 'Pos Y',
  lblFrom: 'From',
  lblSmoothEase: 'Smooth Ease',
  secSpeedRamp: 'SPEED & RAMP',
  lblRamp: 'Ramp',
  lblSpeed: 'Speed',
  lblPreservePitch: 'Preserve Pitch (WSOLA)',
  secVoiceIso: 'VOICE ISOLATION (MMSE-LSA)',
  lblAmount: 'Amount',

  capImport: 'Import',
  capExport: 'Export',
  capClear: 'Clear',
  capAutoTranscribe: 'Auto Transcribe',
  capTranscribing: 'Transcribing…',
  capLangAuto: 'Auto',
  capSize: 'Size',
  capWordHighlight: 'Word Highlight',
  capHide: 'Hide',
  capTimedOverrides: 'Timed Overrides',
  capAtPlayhead: '@ Playhead',
  capOverridePlaceholder: 'Override text at time...',
  capWordFixes: 'Word Fixes',
  capWrongPlaceholder: 'Wrong...',
  capRightPlaceholder: 'Right...',

  secTitleText: 'TITLE TEXT',
  txtPlaceholder: 'Enter title text...',
  lblFont: 'Font',
  lblColor: 'Color',
  lblCenter: 'Center',
  lblLower3rd: 'Lower 3rd',
  lblTop: 'Top',
  lblOutline: 'Outline',
  lblDropShadow: 'Drop Shadow',
  lblOpacity: 'Opacity',
  lblBlur: 'Blur',
  lblDistance: 'Distance',
  secSolidColor: 'SOLID COLOR',
  lblFill: 'Fill',

  shortcutsTitle: 'Keyboard Shortcuts',
  shortcutsSubtitle: 'Editroom-compatible darkroom shortcuts · CJK IME & text inputs safely isolated',
  shortcutsDone: 'Done',
  scGroupPlayback: 'PLAYBACK & SHUTTLE',
  scGroupTimeline: 'TIMELINE EDITING',
  scGroupWorkspace: 'PROJECT & AI WORKSPACE',
  scPlayPause: 'Play / Pause',
  scShuttleRev: 'Shuttle reverse (1× / 2× / 4×)',
  scShuttleStop: 'Pause / Stop shuttle',
  scShuttleFwd: 'Shuttle forward (1× / 2× / 4×)',
  scStepFrame: 'Step 1 frame backward / forward',
  scJumpSec: 'Jump ±1 second',
  scHomeEnd: 'Jump to timeline start / end',
  scSelectBlade: 'Select tool / Blade tool',
  scSplit: 'Split clip(s) at playhead',
  scRippleTrim: 'Ripple trim head / tail to playhead',
  scDuplicate: 'Duplicate selected clip(s)',
  scCopyPasteAttr: 'Copy / Paste clip attributes',
  scMute: 'Mute / Unmute selected clip(s)',
  scDeleteRipple: 'Delete / Ripple delete selected clip(s)',
  scZoomFit: 'Zoom timeline to fit full sequence',
  scMultiSelect: 'Multi-select clips / Marquee box select',
  scFadeHandles: 'Drag clip top corners for Fade In / Out',
  scSnapSticky: 'Toggle Snapping / Sticky edges',
  scInOutClear: 'Set In / Set Out / Clear In & Out',
  scAddMarker: 'Add marker at playhead',
  scNewTab: 'New project tab',
  scOpenProj: 'Open .room project',
  scSaveProj: 'Save .room project',
  scImportMedia: 'Import local media',
  scUndoRedo: 'Undo / Redo (200 steps)',
  scMagicBar: 'Toggle Magic AI Command Bar',
  scSettings: 'Open / Close Settings (Language & Theme)',
  scToggleShortcuts: 'Open / Close keyboard shortcuts',

  mcpTitle: 'AI Agents & MCP Platform',
  mcpSubtitle: 'Local loopback-only Streamable HTTP server for full-software AI control',
  mcpCopyUrl: 'Copy URL',
  mcpEnabled: 'Enabled',
  mcpDisabled: 'Disabled',
  mcpOneClickSetup: 'ONE-CLICK WINDOWS CLIENT SETUP',
  mcpConnected: 'Connected',
  mcpReady: 'Ready',
  mcpNotDetected: 'Not Detected',
  mcpConnect: 'Connect',
  mcpDisconnect: 'Disconnect',
  mcpStdioTitle: 'ANTIGRAVITY / CURSOR / GENERIC STDIO CONFIG',
  mcpCopyJson: 'Copy JSON',
  mcpRecentActivity: 'RECENT AGENT TOOL ACTIVITY',
  mcpStopped: 'Stopped',

  magicTitle: 'Magic AI Director',
  magicDraftReview: 'Draft Review',
  magicModelSettings: 'Model Config',
  magicPlaceholder: 'Type an edit command, supports @playhead / @selected / @marker: / @clip: ... (Enter)',
  magicRun: 'Run',
  magicRunning: 'Running...',
  magicProvider: 'Provider',
  magicModelName: 'Model Name',
  magicBaseUrl: 'Base URL (Optional)',
  magicApiKey: 'API Key (Optional for local)',
  magicDetectBtn: 'Detect Local Ollama / LM Studio',
  magicDetecting: 'Detecting...',
  magicApplyDraft: 'Apply to Timeline',
  magicDiscardDraft: 'Discard Draft',
  magicRecent: 'RECENT:',
  magicEscCancel: 'Press esc to cancel',
  magicStop: 'Stop',
  magicStatusLooking: 'Looking over the footage…',
  magicStatusAnalyzing: 'Analyzing media…',
  magicStatusThinking: 'Planning the edit…',
  magicStatusEditing: 'Editing…',
  magicNoteDone: 'Done',
  magicNoteUndo: 'Undo',
  magicNoteSpaceHint: 'Space to preview',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: 'Load Demo Media', prompt: 'Load demo media' },
    { label: 'Auto Edit', prompt: 'Auto edit' },
    { label: 'Auto Captions', prompt: 'Auto captions' },
    { label: 'Film Look', prompt: 'Apply film look to all clips' },
    { label: 'Dissolve All', prompt: 'Add 0.5s dissolve to all clips' },
    { label: 'Cut Silences', prompt: 'Remove silences' },
    { label: 'Show Guides', prompt: 'Show safe guides' },
    { label: 'Add Title', prompt: 'Add title "OpenEditroom" at @playhead' }
  ],

  casesModalTitle: 'Community Case Library',
  casesModalSubtitle: '5 real Editroom production timelines — open directly or replay live with Magic Show swarm choreography',
  casesAllFilter: 'All',
  casesCategoryShorts: '9:16 Shorts',
  casesCategoryCinema: 'Cinema',
  casesCategoryMontage: 'Montage',
  casesCategoryPodcast: 'Podcast',
  casesCategoryHdr: 'HDR / Pro',
  casesOpenDirect: 'Open Project',
  casesPlayMagicShow: 'AI Magic Replay',
  casesLoading: 'Loading case library...',
  casesEmpty: 'No built-in cases found in samples/cases',
  casesClipsLabel: 'clips',
  casesAssetsLabel: 'assets',
  casesExportHint: 'Export',
  casesImportBasicDemo: 'Import Basic Demo Pack (7 items)',
  casesFooterHint: 'All cases are 100% local & controllable via MCP case_library (#65) · Ctrl+Z undoes any load',
  casesLoadedToast: 'Loaded case template',
  casesLoadFailed: 'Failed to load case template'
}

const ZH_CN_EXTRA: ExtraTranslationDict = {
  guidesBtn: '参考线',
  overlayBtn: '画布操控',
  overlayTransform: '变换',
  overlayMask: '遮罩',
  overlayTitle: '标题',
  relinkFile: '重连文件',
  relinkFolder: '目录批量重连',
  ctxAddToTimeline: '添加到时间轴',
  ctxMoveToRoot: '移至根目录（取消分类）',
  ctxMoveToFolder: '移动到',
  ctxNewFolderWithMedia: '+ 新建文件夹并归类...',
  ctxHideMedia: '隐藏素材',
  ctxUnhideMedia: '取消隐藏素材',
  ctxRelinkMedia: '重新链接素材文件...',
  ctxRenameFolder: '重命名文件夹...',
  ctxDeleteFolder: '删除文件夹',

  settingsAsrSection: '离线语音转写 (WHISPER.CPP)',
  settingsAsrHint: '可选配置本地 whisper.cpp 可执行文件与 GGML 模型路径；留空时自动扫描本机并启用纯 C++ VAD 语音段兜底。',
  settingsWhisperBin: 'Whisper CLI 程序路径',
  settingsWhisperModel: 'Whisper 模型文件 (.bin)',
  browse: '浏览...',
  autoDetectPlaceholder: '留空自动发现 (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: '导出与母带封装',
  exportFormat: '输出格式',
  exportFmtMp4: 'MP4 视频 (H.264 / HEVC / 10-bit HDR + AAC)',
  exportFmtMov: 'MOV 专业母带 (Apple ProRes 422 HQ / 4444 + 24-bit PCM)',
  exportFmtWav: 'WAV 音频 (48kHz 24-bit 立体声 PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 工程交换 (Final Cut Pro / 达芬奇)',
  exportFmtSrt: 'SRT 字幕文件 (.srt)',
  exportFmtVtt: 'WebVTT 字幕文件 (.vtt)',
  exportShape: '画幅比例',
  exportShapeOriginal: '原始画幅',
  exportShapeVertical: '竖屏 9:16 (抖音 / Shorts / Reels)',
  exportShapeSquare: '方屏 1:1',
  exportShapePortrait: '竖版 4:5 (X / Instagram)',
  exportResolution: '分辨率',
  exportSource: '源分辨率',
  exportCodec: '视频编码',
  exportCodecH264: 'H.264 8-bit（最佳全平台兼容）',
  exportCodecHevc: 'HEVC / H.265 8-bit（体积更小）',
  exportCodecHevc10: 'HEVC 10-bit Main10（HDR / 高色深母带）',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ（10-bit 4:2:2 广播母带）',
  exportCodecProRes4444: 'Apple ProRes 4444（10-bit 4:4:4 含透明通道）',
  exportColorSpace: '色彩空间',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: '构图裁切 X',
  exportReframeY: '构图裁切 Y',
  exportFsr1: '放大画面时启用 AMD FidelityFX FSR 1.0 GPU 超分 (EASU + RCAS)',
  exportLoudness: '响度标准化',
  exportLoudOff: '关闭（保持原混音）',
  exportLoudYt: 'B站 / YouTube (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple 播客 (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: '广电标准 EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: '仅导出入点 / 出点 (In / Out) 区间',
  exporting: '正在导出…',
  exportAction: '开始导出…',

  healthTitle: '工程体检与失联修复',
  healthSubtitle: '7 大类时间轴与素材健康巡检，支持一键安全修复与失联素材重连',
  healthScanning: '正在扫描工程...',
  healthAllClear: '一切就绪 — 可直接母带导出',
  healthItemsFound: '项体检发现',
  healthErrors: '错误',
  healthWarnings: '警告',
  healthInfo: '提示',
  healthAutoFixable: '可一键修复',
  healthRescan: '重新扫描',
  healthIncludeLoudness: '同时检测响度爆音风险 (ITU-R BS.1770)',
  healthAllowPrune: '一键全修时允许清理未使用的素材',
  healthEmptyOk: '未检测到失联素材、时间轴黑场、孤立音画链接或标题越界问题。',
  healthFix: '修复',
  healthFixAll: '一键全修',
  healthFixing: '修复中…',

  secLookLut: '风格预设与 3D LUT',
  lblLook: '风格',
  lblNoneRec709: '无 (Rec.709)',
  lblIntensity: '强度',
  secScopesLevels: '示波器与色阶',
  tabHist: '直方图',
  tabWave: '波形图',
  tabParade: 'RGB分量',
  lblBlack: '黑场',
  lblWhite: '白场',
  secHueSat: '色相 / 饱和度',
  lblOn: '开启',
  lblHue: '色相',
  lblSat: '饱和度',
  lblLight: '明度',
  secChromaKey: '色度抠像',
  lblGreenScreen: '绿幕抠像',
  lblBlueScreen: '蓝幕抠像',
  lblThreshold: '容差',
  lblFeather: '羽化',
  secMask: '圆角羽化遮罩 (SDF)',
  lblWidth: '宽度',
  lblHeight: '高度',
  lblCorners: '圆角',
  lblShadow: '阴影',
  secTransformZoom: '画面变换与推拉曲线',
  lblScale: '缩放',
  lblPosX: '水平 X',
  lblPosY: '垂直 Y',
  lblFrom: '起始缩放',
  lblSmoothEase: '平滑缓动',
  secSpeedRamp: '变速与速度曲线',
  lblRamp: '曲线变速',
  lblSpeed: '倍速',
  lblPreservePitch: '变速不变调 (WSOLA)',
  secVoiceIso: '人声分离降噪 (MMSE-LSA)',
  lblAmount: '降噪强度',

  capImport: '导入',
  capExport: '导出',
  capClear: '清空',
  capAutoTranscribe: '自动识别字幕',
  capTranscribing: '识别中…',
  capLangAuto: '自动',
  capSize: '字号',
  capWordHighlight: '逐词高亮',
  capHide: '隐藏',
  capTimedOverrides: '时间轴字幕条',
  capAtPlayhead: '@ 播放头',
  capOverridePlaceholder: '输入该时间点的字幕内容...',
  capWordFixes: '错词纠偏词典',
  capWrongPlaceholder: '原错词...',
  capRightPlaceholder: '替换为...',

  secTitleText: '标题文字',
  txtPlaceholder: '输入标题文字...',
  lblFont: '字体',
  lblColor: '颜色',
  lblCenter: '居中',
  lblLower3rd: '下方三分',
  lblTop: '顶部',
  lblOutline: '描边',
  lblDropShadow: '投影',
  lblOpacity: '不透明度',
  lblBlur: '模糊',
  lblDistance: '偏移距离',
  secSolidColor: '纯色卡',
  lblFill: '填充色',

  shortcutsTitle: '快捷键速查',
  shortcutsSubtitle: '兼容 Editroom 暗房剪辑快捷键 · 严格隔离中文输入法与文本框',
  shortcutsDone: '完成',
  scGroupPlayback: '播放与穿梭控制',
  scGroupTimeline: '时间轴剪辑操作',
  scGroupWorkspace: '工程与 AI 工作区',
  scPlayPause: '播放 / 暂停',
  scShuttleRev: '倒放穿梭 (1× / 2× / 4×)',
  scShuttleStop: '暂停 / 停止穿梭',
  scShuttleFwd: '快进穿梭 (1× / 2× / 4×)',
  scStepFrame: '逐帧后退 / 前进',
  scJumpSec: '快退 / 快进 ±1 秒',
  scHomeEnd: '跳至时间轴开头 / 结尾',
  scSelectBlade: '选择工具 / 剃刀工具',
  scSplit: '在播放头处分割片段',
  scRippleTrim: '波纹裁剪片头 / 片尾至播放头',
  scDuplicate: '复制选中片段',
  scCopyPasteAttr: '复制 / 粘贴片段属性',
  scMute: '静音 / 取消静音选中片段',
  scDeleteRipple: '删除 / 波纹删除选中片段',
  scZoomFit: '缩放时间轴以完整显示全片',
  scMultiSelect: '多选片段 / 框选拉选',
  scFadeHandles: '拖动片段顶角调节淡入淡出',
  scSnapSticky: '开关磁吸对齐 / 吸附边缘',
  scInOutClear: '设入点 / 设出点 / 清除区间',
  scAddMarker: '在播放头添加标记',
  scNewTab: '新建工程标签页',
  scOpenProj: '打开 .room 工程',
  scSaveProj: '保存 .room 工程',
  scImportMedia: '导入本地素材',
  scUndoRedo: '撤销 / 重做（200 步）',
  scMagicBar: '展开 / 收起 Magic AI 导演栏',
  scSettings: '打开 / 关闭设置（语言与主题）',
  scToggleShortcuts: '打开 / 关闭快捷键面板',

  mcpTitle: 'AI 智能体与 MCP 平台',
  mcpSubtitle: '仅监听本机回环的 Streamable HTTP 服务，支持全软件 AI 控制',
  mcpCopyUrl: '复制地址',
  mcpEnabled: '已启用',
  mcpDisabled: '已停用',
  mcpOneClickSetup: 'Windows 一键接入客户端',
  mcpConnected: '已连接',
  mcpReady: '已就绪',
  mcpNotDetected: '未检测到',
  mcpConnect: '一键连接',
  mcpDisconnect: '断开连接',
  mcpStdioTitle: 'ANTIGRAVITY / CURSOR / 通用 STDIO 配置',
  mcpCopyJson: '复制 JSON',
  mcpRecentActivity: '近期智能体工具调用记录',
  mcpStopped: '已停止',

  magicTitle: 'Magic AI 导演栏',
  magicDraftReview: 'Draft 审阅',
  magicModelSettings: '模型设置',
  magicPlaceholder: '输入剪辑指令，支持 @playhead / @selected / @marker: / @clip: / @track: ...（回车运行）',
  magicRun: '运行',
  magicRunning: '执行中...',
  magicProvider: '模型提供方',
  magicModelName: '模型名称',
  magicBaseUrl: 'Base URL（可选）',
  magicApiKey: 'API Key（本地可留空）',
  magicDetectBtn: '一键探测本地 Ollama / LM Studio',
  magicDetecting: '探测中...',
  magicApplyDraft: '应用至时间轴',
  magicDiscardDraft: '丢弃草稿',
  magicRecent: '最近记录：',
  magicEscCancel: '按 Esc 取消',
  magicStop: '停止',
  magicStatusLooking: '正在审阅素材…',
  magicStatusAnalyzing: '正在分析媒体…',
  magicStatusThinking: '正在规划剪辑…',
  magicStatusEditing: '正在剪辑…',
  magicNoteDone: '完成',
  magicNoteUndo: '撤销',
  magicNoteSpaceHint: '按空格预览',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: '加载示例素材', prompt: '加载示例素材' },
    { label: '一键混剪', prompt: '一键混剪' },
    { label: '自动字幕', prompt: '自动字幕' },
    { label: '全片电影感', prompt: '全片加电影感调色' },
    { label: '全部叠化转场', prompt: '全部加叠化转场 0.5s' },
    { label: '去静音', prompt: '去静音' },
    { label: '开启参考线', prompt: '显示参考线' },
    { label: '加标题', prompt: '在 @playhead 加标题 "OpenEditroom"' }
  ],

  casesModalTitle: '社区实战案例库',
  casesModalSubtitle: '内置 5 大真实 Editroom 社区剪辑工程 —— 支持一键直接打开或触发 AI 蜂群演出复现',
  casesAllFilter: '全部',
  casesCategoryShorts: '竖屏口播',
  casesCategoryCinema: '电影感',
  casesCategoryMontage: '节拍混剪',
  casesCategoryPodcast: '播客抠像',
  casesCategoryHdr: 'HDR / 无头',
  casesOpenDirect: '打开工程',
  casesPlayMagicShow: 'AI 演出复现',
  casesLoading: '正在加载案例库...',
  casesEmpty: '未在 samples/cases 中找到内置案例',
  casesClipsLabel: '片段',
  casesAssetsLabel: '素材',
  casesExportHint: '推荐导出',
  casesImportBasicDemo: '导入基础 Demo 素材包（7 项）',
  casesFooterHint: '全部案例本地免外网可播，支持 MCP case_library (#65) 驱动 · Ctrl+Z 可一步撤销',
  casesLoadedToast: '已载入案例工程',
  casesLoadFailed: '载入案例工程失败'
}

const JA_EXTRA: ExtraTranslationDict = {
  guidesBtn: 'ガイド',
  overlayBtn: 'オーバーレイ',
  overlayTransform: '変形',
  overlayMask: 'マスク',
  overlayTitle: 'タイトル',
  relinkFile: '再リンク',
  relinkFolder: 'フォルダ再リンク',
  ctxAddToTimeline: 'タイムラインに追加',
  ctxMoveToRoot: 'ルートへ移動（フォルダ解除）',
  ctxMoveToFolder: '移動先:',
  ctxNewFolderWithMedia: '+ 新規フォルダを作成して移動...',
  ctxHideMedia: 'メディアを非表示',
  ctxUnhideMedia: 'メディアを再表示',
  ctxRelinkMedia: 'メディアファイルを再リンク...',
  ctxRenameFolder: 'フォルダ名を変更...',
  ctxDeleteFolder: 'フォルダを削除',

  settingsAsrSection: 'オフライン音声文字起こし (WHISPER.CPP)',
  settingsAsrHint: 'ローカル whisper.cpp CLI と GGML モデルのパスを指定します。空欄時は自動検出＋純 C++ VAD で字幕枠を生成します。',
  settingsWhisperBin: 'Whisper CLI 実行ファイル',
  settingsWhisperModel: 'Whisper モデル (.bin)',
  browse: '参照...',
  autoDetectPlaceholder: '自動検出 (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: '書き出し・マスタリング',
  exportFormat: 'フォーマット',
  exportFmtMp4: 'MP4 動画 (H.264 / HEVC / 10-bit HDR + AAC)',
  exportFmtMov: 'MOV マスター (Apple ProRes 422 HQ / 4444 + 24-bit PCM)',
  exportFmtWav: 'WAV 音声 (48kHz 24-bit ステレオ PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
  exportFmtSrt: 'SRT 字幕 (.srt)',
  exportFmtVtt: 'WebVTT 字幕 (.vtt)',
  exportShape: '画面比率',
  exportShapeOriginal: 'オリジナル',
  exportShapeVertical: '縦型 9:16 (Shorts / Reels)',
  exportShapeSquare: '正方形 1:1',
  exportShapePortrait: 'ポートレート 4:5 (X / Instagram)',
  exportResolution: '解像度',
  exportSource: 'ソース解像度',
  exportCodec: 'コーデック',
  exportCodecH264: 'H.264 8-bit（最高互換性）',
  exportCodecHevc: 'HEVC / H.265 8-bit（高圧縮）',
  exportCodecHevc10: 'HEVC 10-bit Main10（HDR / 高階調）',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ（10-bit 4:2:2 マスター）',
  exportCodecProRes4444: 'Apple ProRes 4444（10-bit 4:4:4 + アルファ）',
  exportColorSpace: '色空間',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: 'リフレーム X',
  exportReframeY: 'リフレーム Y',
  exportFsr1: '拡大時に AMD FidelityFX FSR 1.0 GPU 超解像 (EASU + RCAS) を使用',
  exportLoudness: 'ラウドネス',
  exportLoudOff: 'オフ（オリジナル）',
  exportLoudYt: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple Podcasts (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: '放送基準 EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: 'イン / アウト範囲のみ書き出し',
  exporting: '書き出し中…',
  exportAction: '書き出し…',

  healthTitle: 'プロジェクト診断・修復',
  healthSubtitle: '7 項目のタイムライン＆メディア診断、ワンクリック安全修復とリンク切れ復旧',
  healthScanning: 'スキャン中...',
  healthAllClear: '問題なし — 書き出し準備完了',
  healthItemsFound: '件の診断項目',
  healthErrors: 'エラー',
  healthWarnings: '警告',
  healthInfo: '情報',
  healthAutoFixable: '自動修復可',
  healthRescan: '再スキャン',
  healthIncludeLoudness: 'ラウドネス超過リスクを含める (ITU-R BS.1770)',
  healthAllowPrune: '一括修復時に未使用メディアを削除',
  healthEmptyOk: 'リンク切れ、空白ギャップ、孤立リンク、セーフエリア逸脱は検出されませんでした。',
  healthFix: '修復',
  healthFixAll: 'すべて修復',
  healthFixing: '修復中…',

  secLookLut: 'ルック & 3D LUT',
  lblLook: 'ルック',
  lblNoneRec709: 'なし (Rec.709)',
  lblIntensity: '強さ',
  secScopesLevels: 'スコープ & レベル',
  tabHist: 'ヒスト',
  tabWave: '波形',
  tabParade: 'パレード',
  lblBlack: '黒レベル',
  lblWhite: '白レベル',
  secHueSat: '色相 / 彩度',
  lblOn: 'オン',
  lblHue: '色相',
  lblSat: '彩度',
  lblLight: '明度',
  secChromaKey: 'クロマキー',
  lblGreenScreen: 'グリーンバック',
  lblBlueScreen: 'ブルーバック',
  lblThreshold: 'しきい値',
  lblFeather: 'ぼかし',
  secMask: '角丸マスク (SDF)',
  lblWidth: '幅',
  lblHeight: '高さ',
  lblCorners: '角丸',
  lblShadow: 'シャドウ',
  secTransformZoom: '変形 & ズームカーブ',
  lblScale: '拡大率',
  lblPosX: '位置 X',
  lblPosY: '位置 Y',
  lblFrom: '開始倍率',
  lblSmoothEase: 'スムーズ補間',
  secSpeedRamp: '速度 & ランプ',
  lblRamp: 'ランプ',
  lblSpeed: '速度',
  lblPreservePitch: 'ピッチ維持 (WSOLA)',
  secVoiceIso: '音声分離ノイズ除去 (MMSE-LSA)',
  lblAmount: '強さ',

  capImport: '読込',
  capExport: '書出',
  capClear: '削除',
  capAutoTranscribe: '自動字幕生成',
  capTranscribing: '認識中…',
  capLangAuto: '自動',
  capSize: 'サイズ',
  capWordHighlight: '単語ハイライト',
  capHide: '非表示',
  capTimedOverrides: '字幕キュー',
  capAtPlayhead: '@ 再生位置',
  capOverridePlaceholder: 'この位置の字幕テキストを入力...',
  capWordFixes: '単語置換辞書',
  capWrongPlaceholder: '誤字...',
  capRightPlaceholder: '置換後...',

  secTitleText: 'タイトルテキスト',
  txtPlaceholder: 'タイトルを入力...',
  lblFont: 'フォント',
  lblColor: '色',
  lblCenter: '中央',
  lblLower3rd: '下部 1/3',
  lblTop: '上部',
  lblOutline: '縁取り',
  lblDropShadow: 'ドロップシャドウ',
  lblOpacity: '不透明度',
  lblBlur: 'ぼかし',
  lblDistance: '距離',
  secSolidColor: '単色クリップ',
  lblFill: '塗りつぶし',

  shortcutsTitle: 'キーボードショートカット',
  shortcutsSubtitle: 'Editroom 互換ショートカット · 日本語 IME や入力欄を安全に分離',
  shortcutsDone: '閉じる',
  scGroupPlayback: '再生・シャトル操作',
  scGroupTimeline: 'タイムライン編集',
  scGroupWorkspace: 'プロジェクト・AI 作業環境',
  scPlayPause: '再生 / 一時停止',
  scShuttleRev: '逆再生シャトル (1× / 2× / 4×)',
  scShuttleStop: '停止',
  scShuttleFwd: '早送りシャトル (1× / 2× / 4×)',
  scStepFrame: '1 フレーム戻る / 進む',
  scJumpSec: '±1 秒移動',
  scHomeEnd: 'タイムライン先頭 / 末尾へ移動',
  scSelectBlade: '選択ツール / ブレードツール',
  scSplit: '再生位置でクリップ分割',
  scRippleTrim: 'リップルトリム（先頭 / 末尾）',
  scDuplicate: '選択クリップを複製',
  scCopyPasteAttr: '属性をコピー / ペースト',
  scMute: 'ミュート切替',
  scDeleteRipple: '削除 / リップル削除',
  scZoomFit: 'シーケンス全体を表示',
  scMultiSelect: '複数選択 / ドラッグ範囲選択',
  scFadeHandles: 'クリップ上端でフェード調整',
  scSnapSticky: 'スナップ / スティッキー切替',
  scInOutClear: 'イン点 / アウト点 / 解除',
  scAddMarker: 'マーカーを追加',
  scNewTab: '新規タブ',
  scOpenProj: '.room プロジェクトを開く',
  scSaveProj: '.room プロジェクトを保存',
  scImportMedia: 'ローカルメディアを読み込む',
  scUndoRedo: '元に戻す / やり直し（200 段階）',
  scMagicBar: 'Magic AI バーを開閉',
  scSettings: '設定を開閉（言語・テーマ）',
  scToggleShortcuts: 'ショートカット一覧を開閉',

  mcpTitle: 'AI エージェント & MCP プラットフォーム',
  mcpSubtitle: 'ローカル専用 Streamable HTTP サーバーによる全機能 AI 制御',
  mcpCopyUrl: 'URL をコピー',
  mcpEnabled: '有効',
  mcpDisabled: '無効',
  mcpOneClickSetup: 'Windows クライアント自動設定',
  mcpConnected: '接続済み',
  mcpReady: '準備完了',
  mcpNotDetected: '未検出',
  mcpConnect: '接続',
  mcpDisconnect: '切断',
  mcpStdioTitle: 'ANTIGRAVITY / CURSOR / 汎用 STDIO 設定',
  mcpCopyJson: 'JSON をコピー',
  mcpRecentActivity: '最近のツール実行履歴',
  mcpStopped: '停止中',

  magicTitle: 'Magic AI ディレクター',
  magicDraftReview: 'Draft プレビュー',
  magicModelSettings: 'モデル設定',
  magicPlaceholder: '編集指示を入力（@playhead / @selected / @marker: / @clip: 対応・Enter で実行）',
  magicRun: '実行',
  magicRunning: '実行中...',
  magicProvider: 'プロバイダ',
  magicModelName: 'モデル名',
  magicBaseUrl: 'Base URL（任意）',
  magicApiKey: 'API Key（ローカル不要）',
  magicDetectBtn: 'ローカル Ollama / LM Studio を自動検出',
  magicDetecting: '検出中...',
  magicApplyDraft: 'タイムラインへ適用',
  magicDiscardDraft: '下書きを破棄',
  magicRecent: '履歴:',
  magicEscCancel: 'Esc でキャンセル',
  magicStop: '停止',
  magicStatusLooking: '素材を確認中…',
  magicStatusAnalyzing: 'メディアを解析中…',
  magicStatusThinking: '編集を計画中…',
  magicStatusEditing: '編集中…',
  magicNoteDone: '完了',
  magicNoteUndo: '元に戻す',
  magicNoteSpaceHint: 'Space でプレビュー',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: 'デモ素材読込', prompt: 'Load demo media' },
    { label: '自動編集', prompt: 'Auto edit' },
    { label: '自動字幕', prompt: 'Auto captions' },
    { label: 'シネマ調', prompt: 'Apply film look to all clips' },
    { label: '全ディゾルブ', prompt: 'Add 0.5s dissolve to all clips' },
    { label: '無音カット', prompt: 'Remove silences' },
    { label: 'ガイド表示', prompt: 'Show safe guides' },
    { label: 'タイトル追加', prompt: 'Add title "OpenEditroom" at @playhead' }
  ],

  casesModalTitle: 'コミュニティ事例ライブラリ',
  casesModalSubtitle: '5つの実戦 Editroom テンプレート — 即座に開くか Magic Show スウォーム演出で再現',
  casesAllFilter: 'すべて',
  casesCategoryShorts: '9:16 縦動画',
  casesCategoryCinema: 'シネマ',
  casesCategoryMontage: 'モンタージュ',
  casesCategoryPodcast: 'ポッドキャスト',
  casesCategoryHdr: 'HDR / Pro',
  casesOpenDirect: 'プロジェクトを開く',
  casesPlayMagicShow: 'AI 演出で再現',
  casesLoading: '事例ライブラリを読み込み中...',
  casesEmpty: 'samples/cases に事例が見つかりません',
  casesClipsLabel: 'クリップ',
  casesAssetsLabel: '素材',
  casesExportHint: '推奨出力',
  casesImportBasicDemo: '基本デモ素材パックを読み込む (7点)',
  casesFooterHint: '全事例がローカル完結・MCP case_library (#65) 対応 · Ctrl+Z で元に戻せます',
  casesLoadedToast: '事例プロジェクトを読み込みました',
  casesLoadFailed: '事例プロジェクトの読み込みに失敗しました'
}

const FR_EXTRA: ExtraTranslationDict = {
  guidesBtn: 'Repères',
  overlayBtn: 'Contrôles',
  overlayTransform: 'Transfo',
  overlayMask: 'Masque',
  overlayTitle: 'Titre',
  relinkFile: 'Relier fichier',
  relinkFolder: 'Relier dossier',
  ctxAddToTimeline: 'Ajouter à la timeline',
  ctxMoveToRoot: 'Déplacer à la racine',
  ctxMoveToFolder: 'Déplacer vers',
  ctxNewFolderWithMedia: '+ Nouveau dossier avec média...',
  ctxHideMedia: 'Masquer le média',
  ctxUnhideMedia: 'Afficher le média',
  ctxRelinkMedia: 'Relier le fichier média...',
  ctxRenameFolder: 'Renommer le dossier...',
  ctxDeleteFolder: 'Supprimer le dossier',

  settingsAsrSection: 'TRANSCRIPTION HORS LIGNE (WHISPER.CPP)',
  settingsAsrHint: 'Chemins facultatifs pour whisper.cpp CLI et modèle GGML. Vide = détection auto + VAD C++ intégré.',
  settingsWhisperBin: 'Exécutable Whisper CLI',
  settingsWhisperModel: 'Modèle Whisper (.bin)',
  browse: 'Parcourir...',
  autoDetectPlaceholder: 'Détection auto (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: 'Exportation & Mastering',
  exportFormat: 'Format',
  exportFmtMp4: 'Vidéo MP4 (H.264 / HEVC / 10-bit HDR + AAC)',
  exportFmtMov: 'Master MOV (Apple ProRes 422 HQ / 4444 + PCM 24-bit)',
  exportFmtWav: 'Audio WAV (48kHz 24-bit Stéréo PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
  exportFmtSrt: 'Sous-titres SRT (.srt)',
  exportFmtVtt: 'Sous-titres WebVTT (.vtt)',
  exportShape: 'Ratio',
  exportShapeOriginal: 'Original',
  exportShapeVertical: 'Vertical 9:16 (Shorts / Reels)',
  exportShapeSquare: 'Carré 1:1',
  exportShapePortrait: 'Portrait 4:5 (X / Instagram)',
  exportResolution: 'Résolution',
  exportSource: 'Source',
  exportCodec: 'Codec',
  exportCodecH264: 'H.264 8-bit (Compatibilité maximale)',
  exportCodecHevc: 'HEVC / H.265 8-bit (Fichier plus léger)',
  exportCodecHevc10: 'HEVC 10-bit Main10 (HDR / Haute profondeur)',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ (Master 10-bit 4:2:2)',
  exportCodecProRes4444: 'Apple ProRes 4444 (10-bit 4:4:4 + Alpha)',
  exportColorSpace: 'Espace couleur',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: 'Recadrage X',
  exportReframeY: 'Recadrage Y',
  exportFsr1: 'Mise à l’échelle GPU AMD FidelityFX FSR 1.0 (EASU + RCAS)',
  exportLoudness: 'Volume (LUFS)',
  exportLoudOff: 'Désactivé (Mixage original)',
  exportLoudYt: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple Podcasts (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: 'Diffusion EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: 'Exporter uniquement la plage In / Out',
  exporting: 'Exportation…',
  exportAction: 'Exporter…',

  healthTitle: 'Diagnostic du projet',
  healthSubtitle: 'Contrôle en 7 points avec correction automatique et reconnexion des médias',
  healthScanning: 'Analyse en cours...',
  healthAllClear: 'Tout est prêt pour le mastering',
  healthItemsFound: 'points détectés',
  healthErrors: 'Erreurs',
  healthWarnings: 'Avertissements',
  healthInfo: 'Infos',
  healthAutoFixable: 'Auto-corrigibles',
  healthRescan: 'Réanalyser',
  healthIncludeLoudness: 'Inclure le contrôle loudness (ITU-R BS.1770)',
  healthAllowPrune: 'Supprimer les médias inutilisés lors de Tout corriger',
  healthEmptyOk: 'Aucun média manquant, espace vide, lien orphelin ou titre hors zone détecté.',
  healthFix: 'Corriger',
  healthFixAll: 'Tout corriger',
  healthFixing: 'Correction…',

  secLookLut: 'LOOK & 3D LUT',
  lblLook: 'Look',
  lblNoneRec709: 'Aucun (Rec.709)',
  lblIntensity: 'Intensité',
  secScopesLevels: 'SCOPES & NIVEAUX',
  tabHist: 'Histo',
  tabWave: 'Onde',
  tabParade: 'Parade',
  lblBlack: 'Noirs',
  lblWhite: 'Blancs',
  secHueSat: 'TEINTE / SATURATION',
  lblOn: 'Actif',
  lblHue: 'Teinte',
  lblSat: 'Sat',
  lblLight: 'Lum',
  secChromaKey: 'INCRUSTATION CHROMA',
  lblGreenScreen: 'Fond vert',
  lblBlueScreen: 'Fond bleu',
  lblThreshold: 'Seuil',
  lblFeather: 'Contour',
  secMask: 'MASQUE ARRONDI (SDF)',
  lblWidth: 'Largeur',
  lblHeight: 'Hauteur',
  lblCorners: 'Coins',
  lblShadow: 'Ombre',
  secTransformZoom: 'TRANSFO & COURBE ZOOM',
  lblScale: 'Échelle',
  lblPosX: 'Pos X',
  lblPosY: 'Pos Y',
  lblFrom: 'Départ',
  lblSmoothEase: 'Lissage',
  secSpeedRamp: 'VITESSE & RAMPE',
  lblRamp: 'Rampe',
  lblSpeed: 'Vitesse',
  lblPreservePitch: 'Conserver la tonalité (WSOLA)',
  secVoiceIso: 'ISOLATION VOCALE (MMSE-LSA)',
  lblAmount: 'Intensité',

  capImport: 'Importer',
  capExport: 'Exporter',
  capClear: 'Effacer',
  capAutoTranscribe: 'Transcrire',
  capTranscribing: 'En cours…',
  capLangAuto: 'Auto',
  capSize: 'Taille',
  capWordHighlight: 'Surligner les mots',
  capHide: 'Masquer',
  capTimedOverrides: 'Sous-titres synchronisés',
  capAtPlayhead: '@ Tête',
  capOverridePlaceholder: 'Texte du sous-titre...',
  capWordFixes: 'Corrections lexicales',
  capWrongPlaceholder: 'Erreur...',
  capRightPlaceholder: 'Corrigé...',

  secTitleText: 'TEXTE DU TITRE',
  txtPlaceholder: 'Saisir le titre...',
  lblFont: 'Police',
  lblColor: 'Couleur',
  lblCenter: 'Centre',
  lblLower3rd: 'Tiers inf.',
  lblTop: 'Haut',
  lblOutline: 'Contour',
  lblDropShadow: 'Ombre portée',
  lblOpacity: 'Opacité',
  lblBlur: 'Flou',
  lblDistance: 'Distance',
  secSolidColor: 'COULEUR UNIE',
  lblFill: 'Fond',

  shortcutsTitle: 'Raccourcis clavier',
  shortcutsSubtitle: 'Raccourcis compatibles Editroom · Champs texte et IME isolés',
  shortcutsDone: 'Fermer',
  scGroupPlayback: 'LECTURE & NAVETTE',
  scGroupTimeline: 'MONTAGE TIMELINE',
  scGroupWorkspace: 'PROJET & IA',
  scPlayPause: 'Lecture / Pause',
  scShuttleRev: 'Lecture arrière (1× / 2× / 4×)',
  scShuttleStop: 'Pause / Arrêt',
  scShuttleFwd: 'Avance rapide (1× / 2× / 4×)',
  scStepFrame: 'Avancer / reculer d’une image',
  scJumpSec: 'Sauter ±1 seconde',
  scHomeEnd: 'Début / fin de la timeline',
  scSelectBlade: 'Outil Sélection / Rasoir',
  scSplit: 'Couper à la tête de lecture',
  scRippleTrim: 'Raccord ripple début / fin',
  scDuplicate: 'Dupliquer la sélection',
  scCopyPasteAttr: 'Copier / coller les attributs',
  scMute: 'Couper / rétablir le son',
  scDeleteRipple: 'Supprimer / supprimer avec raccord',
  scZoomFit: 'Ajuster la timeline à la fenêtre',
  scMultiSelect: 'Sélection multiple / rectangle',
  scFadeHandles: 'Glisser les coins pour les fondus',
  scSnapSticky: 'Magnétisme / bords collants',
  scInOutClear: 'Point In / Out / Effacer',
  scAddMarker: 'Ajouter un marqueur',
  scNewTab: 'Nouvel onglet projet',
  scOpenProj: 'Ouvrir un projet .room',
  scSaveProj: 'Enregistrer le projet .room',
  scImportMedia: 'Importer des médias locaux',
  scUndoRedo: 'Annuler / Rétablir (200 niveaux)',
  scMagicBar: 'Afficher / masquer Magic AI',
  scSettings: 'Ouvrir / fermer Paramètres',
  scToggleShortcuts: 'Afficher / masquer les raccourcis',

  mcpTitle: 'Agents IA & Plateforme MCP',
  mcpSubtitle: 'Serveur Streamable HTTP local pour le contrôle complet par IA',
  mcpCopyUrl: 'Copier URL',
  mcpEnabled: 'Activé',
  mcpDisabled: 'Désactivé',
  mcpOneClickSetup: 'CONFIGURATION CLIENT WINDOWS EN UN CLIC',
  mcpConnected: 'Connecté',
  mcpReady: 'Prêt',
  mcpNotDetected: 'Non détecté',
  mcpConnect: 'Connecter',
  mcpDisconnect: 'Déconnecter',
  mcpStdioTitle: 'CONFIGURATION STDIO (ANTIGRAVITY / CURSOR)',
  mcpCopyJson: 'Copier JSON',
  mcpRecentActivity: 'ACTIVITÉ RÉCENTE DES AGENTS',
  mcpStopped: 'Arrêté',

  magicTitle: 'Magic AI Directeur',
  magicDraftReview: 'Mode Brouillon',
  magicModelSettings: 'Modèle',
  magicPlaceholder: 'Commande de montage (@playhead / @selected / @marker: / @clip: ... Entrée)',
  magicRun: 'Lancer',
  magicRunning: 'Exécution...',
  magicProvider: 'Fournisseur',
  magicModelName: 'Nom du modèle',
  magicBaseUrl: 'Base URL (optionnel)',
  magicApiKey: 'Clé API (vide en local)',
  magicDetectBtn: 'Détecter Ollama / LM Studio locaux',
  magicDetecting: 'Détection...',
  magicApplyDraft: 'Appliquer à la timeline',
  magicDiscardDraft: 'Ignorer le brouillon',
  magicRecent: 'RÉCENT :',
  magicEscCancel: 'Appuyez sur Échap pour annuler',
  magicStop: 'Arrêter',
  magicStatusLooking: 'Examen des rushs…',
  magicStatusAnalyzing: 'Analyse des médias…',
  magicStatusThinking: 'Planification du montage…',
  magicStatusEditing: 'Montage en cours…',
  magicNoteDone: 'Terminé',
  magicNoteUndo: 'Annuler',
  magicNoteSpaceHint: 'Espace pour lire',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: 'Médias démo', prompt: 'Load demo media' },
    { label: 'Montage auto', prompt: 'Auto edit' },
    { label: 'Sous-titres auto', prompt: 'Auto captions' },
    { label: 'Look cinéma', prompt: 'Apply film look to all clips' },
    { label: 'Fondu partout', prompt: 'Add 0.5s dissolve to all clips' },
    { label: 'Couper silences', prompt: 'Remove silences' },
    { label: 'Repères', prompt: 'Show safe guides' },
    { label: 'Ajouter titre', prompt: 'Add title "OpenEditroom" at @playhead' }
  ],

  casesModalTitle: 'Bibliothèque de Cas Communautaires',
  casesModalSubtitle: '5 montages Editroom réels — ouverture instantanée ou rejeu en direct via Magic Show',
  casesAllFilter: 'Tous',
  casesCategoryShorts: '9:16 Shorts',
  casesCategoryCinema: 'Cinéma',
  casesCategoryMontage: 'Montage',
  casesCategoryPodcast: 'Podcast',
  casesCategoryHdr: 'HDR / Pro',
  casesOpenDirect: 'Ouvrir le projet',
  casesPlayMagicShow: 'Rejeu Magic AI',
  casesLoading: 'Chargement des cas...',
  casesEmpty: 'Aucun cas trouvé dans samples/cases',
  casesClipsLabel: 'plans',
  casesAssetsLabel: 'médias',
  casesExportHint: 'Export',
  casesImportBasicDemo: 'Importer le pack Démo de base (7 fichiers)',
  casesFooterHint: '100 % local et pilotable via MCP case_library (#65) · Ctrl+Z annule le chargement',
  casesLoadedToast: 'Modèle de cas chargé',
  casesLoadFailed: 'Échec du chargement du modèle'
}

const DE_EXTRA: ExtraTranslationDict = {
  guidesBtn: 'Hilfslinien',
  overlayBtn: 'Steuerung',
  overlayTransform: 'Transf.',
  overlayMask: 'Maske',
  overlayTitle: 'Titel',
  relinkFile: 'Datei verbinden',
  relinkFolder: 'Ordner verbinden',
  ctxAddToTimeline: 'Zur Timeline hinzufügen',
  ctxMoveToRoot: 'Ins Stammverzeichnis verschieben',
  ctxMoveToFolder: 'Verschieben nach',
  ctxNewFolderWithMedia: '+ Neuer Ordner mit Medium...',
  ctxHideMedia: 'Medium ausblenden',
  ctxUnhideMedia: 'Medium einblenden',
  ctxRelinkMedia: 'Mediendatei neu verbinden...',
  ctxRenameFolder: 'Ordner umbenennen...',
  ctxDeleteFolder: 'Ordner löschen',

  settingsAsrSection: 'OFFLINE-SPRACHERKENNUNG (WHISPER.CPP)',
  settingsAsrHint: 'Optionale Pfade für lokales whisper.cpp CLI & GGML-Modell. Leer lassen für Auto-Erkennung + C++ VAD-Fallback.',
  settingsWhisperBin: 'Whisper CLI Programm',
  settingsWhisperModel: 'Whisper Modell (.bin)',
  browse: 'Durchsuchen...',
  autoDetectPlaceholder: 'Automatisch (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: 'Export & Mastering',
  exportFormat: 'Format',
  exportFmtMp4: 'MP4 Video (H.264 / HEVC / 10-Bit HDR + AAC)',
  exportFmtMov: 'MOV Master (Apple ProRes 422 HQ / 4444 + 24-Bit PCM)',
  exportFmtWav: 'WAV Audio (48kHz 24-Bit Stereo PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
  exportFmtSrt: 'SRT Untertitel (.srt)',
  exportFmtVtt: 'WebVTT Untertitel (.vtt)',
  exportShape: 'Seitenverhältnis',
  exportShapeOriginal: 'Original',
  exportShapeVertical: 'Hochformat 9:16 (Shorts / Reels)',
  exportShapeSquare: 'Quadrat 1:1',
  exportShapePortrait: 'Porträt 4:5 (X / Instagram)',
  exportResolution: 'Auflösung',
  exportSource: 'Quelle',
  exportCodec: 'Codec',
  exportCodecH264: 'H.264 8-Bit (Maximale Kompatibilität)',
  exportCodecHevc: 'HEVC / H.265 8-Bit (Kleinere Datei)',
  exportCodecHevc10: 'HEVC 10-Bit Main10 (HDR / Hohe Farbtiefe)',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ (10-Bit 4:2:2 Master)',
  exportCodecProRes4444: 'Apple ProRes 4444 (10-Bit 4:4:4 + Alpha)',
  exportColorSpace: 'Farbraum',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: 'Reframe X',
  exportReframeY: 'Reframe Y',
  exportFsr1: 'AMD FidelityFX FSR 1.0 GPU-Upscaling (EASU + RCAS) bei Vergrößerung',
  exportLoudness: 'Lautheit',
  exportLoudOff: 'Aus (Originalmix)',
  exportLoudYt: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple Podcasts (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: 'Rundfunk EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: 'Nur In / Out-Bereich exportieren',
  exporting: 'Exportiere…',
  exportAction: 'Exportieren…',

  healthTitle: 'Projekt-Gesundheitscheck',
  healthSubtitle: '7-Punkte-Diagnose mit sicherer Ein-Klick-Korrektur & Medien-Relink',
  healthScanning: 'Projekt wird geprüft...',
  healthAllClear: 'Alles in Ordnung — bereit zum Export',
  healthItemsFound: 'Hinweise gefunden',
  healthErrors: 'Fehler',
  healthWarnings: 'Warnungen',
  healthInfo: 'Info',
  healthAutoFixable: 'Auto-korrigierbar',
  healthRescan: 'Neu prüfen',
  healthIncludeLoudness: 'Lautheits-Risiko prüfen (ITU-R BS.1770)',
  healthAllowPrune: 'Unbenutzte Medien bei Alle beheben entfernen',
  healthEmptyOk: 'Keine fehlenden Medien, Lücken, verwaisten Links oder Titel-Randprobleme gefunden.',
  healthFix: 'Beheben',
  healthFixAll: 'Alle beheben',
  healthFixing: 'Behebe…',

  secLookLut: 'LOOK & 3D LUT',
  lblLook: 'Look',
  lblNoneRec709: 'Keiner (Rec.709)',
  lblIntensity: 'Stärke',
  secScopesLevels: 'SCOPES & TONWERTE',
  tabHist: 'Histo',
  tabWave: 'Welle',
  tabParade: 'Parade',
  lblBlack: 'Schwarz',
  lblWhite: 'Weiß',
  secHueSat: 'FARBTON / SÄTTIGUNG',
  lblOn: 'Ein',
  lblHue: 'Farbton',
  lblSat: 'Sätt.',
  lblLight: 'Hellig.',
  secChromaKey: 'CHROMA KEY',
  lblGreenScreen: 'Greenscreen',
  lblBlueScreen: 'Bluescreen',
  lblThreshold: 'Schwelle',
  lblFeather: 'Weichheit',
  secMask: 'MASKE (SDF ABGERUNDET)',
  lblWidth: 'Breite',
  lblHeight: 'Höhe',
  lblCorners: 'Ecken',
  lblShadow: 'Schatten',
  secTransformZoom: 'TRANSFORMATION & ZOOM',
  lblScale: 'Skalierung',
  lblPosX: 'Pos X',
  lblPosY: 'Pos Y',
  lblFrom: 'Start',
  lblSmoothEase: 'Weicher Verlauf',
  secSpeedRamp: 'GESCHWINDIGKEIT & RAMPE',
  lblRamp: 'Rampe',
  lblSpeed: 'Tempo',
  lblPreservePitch: 'Tonhöhe erhalten (WSOLA)',
  secVoiceIso: 'STIMM-ISOLATION (MMSE-LSA)',
  lblAmount: 'Stärke',

  capImport: 'Import',
  capExport: 'Export',
  capClear: 'Leeren',
  capAutoTranscribe: 'Auto-Untertitel',
  capTranscribing: 'Erkenne…',
  capLangAuto: 'Auto',
  capSize: 'Größe',
  capWordHighlight: 'Wort-Highlight',
  capHide: 'Ausblenden',
  capTimedOverrides: 'Untertitel-Einträge',
  capAtPlayhead: '@ Position',
  capOverridePlaceholder: 'Untertiteltext eingeben...',
  capWordFixes: 'Wort-Korrekturen',
  capWrongPlaceholder: 'Falsch...',
  capRightPlaceholder: 'Richtig...',

  secTitleText: 'TITELTEXT',
  txtPlaceholder: 'Titeltext eingeben...',
  lblFont: 'Schrift',
  lblColor: 'Farbe',
  lblCenter: 'Mitte',
  lblLower3rd: 'Unteres 1/3',
  lblTop: 'Oben',
  lblOutline: 'Kontur',
  lblDropShadow: 'Schlagschatten',
  lblOpacity: 'Deckkraft',
  lblBlur: 'Unschärfe',
  lblDistance: 'Abstand',
  secSolidColor: 'FARBFLÄCHE',
  lblFill: 'Füllung',

  shortcutsTitle: 'Tastaturkürzel',
  shortcutsSubtitle: 'Editroom-kompatible Kürzel · Texteingaben & IME sicher isoliert',
  shortcutsDone: 'Fertig',
  scGroupPlayback: 'WIEDERGABE & SHUTTLE',
  scGroupTimeline: 'TIMELINE-SCHNITT',
  scGroupWorkspace: 'PROJEKT & KI-WORKSPACE',
  scPlayPause: 'Wiedergabe / Pause',
  scShuttleRev: 'Rückwärts-Shuttle (1× / 2× / 4×)',
  scShuttleStop: 'Pause / Shuttle stoppen',
  scShuttleFwd: 'Vorwärts-Shuttle (1× / 2× / 4×)',
  scStepFrame: '1 Frame zurück / vor',
  scJumpSec: '±1 Sekunde springen',
  scHomeEnd: 'Anfang / Ende der Timeline',
  scSelectBlade: 'Auswahl- / Rasierklingen-Werkzeug',
  scSplit: 'Clip(s) am Abspielkopf teilen',
  scRippleTrim: 'Ripple-Trim Anfang / Ende',
  scDuplicate: 'Ausgewählte Clips duplizieren',
  scCopyPasteAttr: 'Clip-Attribute kopieren / einfügen',
  scMute: 'Stummschalten umschalten',
  scDeleteRipple: 'Löschen / Ripple-Löschen',
  scZoomFit: 'Gesamte Sequenz einpassen',
  scMultiSelect: 'Mehrfachauswahl / Rahmenauswahl',
  scFadeHandles: 'Obere Clipecken für Blenden ziehen',
  scSnapSticky: 'Einrasten / Sticky-Kanten',
  scInOutClear: 'In / Out setzen / löschen',
  scAddMarker: 'Marker am Abspielkopf',
  scNewTab: 'Neuer Projekt-Tab',
  scOpenProj: '.room-Projekt öffnen',
  scSaveProj: '.room-Projekt speichern',
  scImportMedia: 'Lokale Medien importieren',
  scUndoRedo: 'Rückgängig / Wiederholen (200 Schritte)',
  scMagicBar: 'Magic AI Befehlsleiste umschalten',
  scSettings: 'Einstellungen öffnen / schließen',
  scToggleShortcuts: 'Tastaturkürzel öffnen / schließen',

  mcpTitle: 'KI-Agenten & MCP-Plattform',
  mcpSubtitle: 'Lokaler Streamable-HTTP-Server für vollständige KI-Steuerung',
  mcpCopyUrl: 'URL kopieren',
  mcpEnabled: 'Aktiv',
  mcpDisabled: 'Inaktiv',
  mcpOneClickSetup: 'WINDOWS EIN-KLICK-CLIENT-SETUP',
  mcpConnected: 'Verbunden',
  mcpReady: 'Bereit',
  mcpNotDetected: 'Nicht erkannt',
  mcpConnect: 'Verbinden',
  mcpDisconnect: 'Trennen',
  mcpStdioTitle: 'ANTIGRAVITY / CURSOR / STDIO-KONFIGURATION',
  mcpCopyJson: 'JSON kopieren',
  mcpRecentActivity: 'LETZTE AGENTEN-AKTIVITÄT',
  mcpStopped: 'Gestoppt',

  magicTitle: 'Magic AI Regisseur',
  magicDraftReview: 'Entwurfsprüfung',
  magicModelSettings: 'Modell',
  magicPlaceholder: 'Schnittbefehl eingeben (@playhead / @selected / @marker: / @clip: ... Enter)',
  magicRun: 'Start',
  magicRunning: 'Läuft...',
  magicProvider: 'Anbieter',
  magicModelName: 'Modellname',
  magicBaseUrl: 'Base URL (optional)',
  magicApiKey: 'API Key (lokal leer)',
  magicDetectBtn: 'Lokales Ollama / LM Studio erkennen',
  magicDetecting: 'Suche...',
  magicApplyDraft: 'Auf Timeline anwenden',
  magicDiscardDraft: 'Entwurf verwerfen',
  magicRecent: 'ZULETZT:',
  magicEscCancel: 'Esc zum Abbrechen',
  magicStop: 'Stopp',
  magicStatusLooking: 'Sichtet Material…',
  magicStatusAnalyzing: 'Analysiert Medien…',
  magicStatusThinking: 'Plant den Schnitt…',
  magicStatusEditing: 'Schneidet…',
  magicNoteDone: 'Fertig',
  magicNoteUndo: 'Rückgängig',
  magicNoteSpaceHint: 'Leertaste = Vorschau',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: 'Demomedien', prompt: 'Load demo media' },
    { label: 'Auto-Schnitt', prompt: 'Auto edit' },
    { label: 'Auto-Untertitel', prompt: 'Auto captions' },
    { label: 'Film-Look', prompt: 'Apply film look to all clips' },
    { label: 'Alle Blenden', prompt: 'Add 0.5s dissolve to all clips' },
    { label: 'Stille entfernen', prompt: 'Remove silences' },
    { label: 'Hilfslinien', prompt: 'Show safe guides' },
    { label: 'Titel einfügen', prompt: 'Add title "OpenEditroom" at @playhead' }
  ],

  casesModalTitle: 'Community-Fallstudien',
  casesModalSubtitle: '5 echte Editroom-Produktionen — direkt öffnen oder per Magic Show Swarm live abspielen',
  casesAllFilter: 'Alle',
  casesCategoryShorts: '9:16 Shorts',
  casesCategoryCinema: 'Kino',
  casesCategoryMontage: 'Montage',
  casesCategoryPodcast: 'Podcast',
  casesCategoryHdr: 'HDR / Pro',
  casesOpenDirect: 'Projekt öffnen',
  casesPlayMagicShow: 'AI-Show abspielen',
  casesLoading: 'Fallstudien werden geladen...',
  casesEmpty: 'Keine integrierten Fälle in samples/cases gefunden',
  casesClipsLabel: 'Clips',
  casesAssetsLabel: 'Medien',
  casesExportHint: 'Export',
  casesImportBasicDemo: 'Basis-Demopaket importieren (7 Dateien)',
  casesFooterHint: '100 % lokal & per MCP case_library (#65) steuerbar · Ctrl+Z macht das Laden rückgängig',
  casesLoadedToast: 'Fallstudie geladen',
  casesLoadFailed: 'Fallstudie konnte nicht geladen werden'
}

const KO_EXTRA: ExtraTranslationDict = {
  guidesBtn: '가이드',
  overlayBtn: '캔버스 조작',
  overlayTransform: '변형',
  overlayMask: '마스크',
  overlayTitle: '타이틀',
  relinkFile: '파일 다시 연결',
  relinkFolder: '폴더 일괄 연결',
  ctxAddToTimeline: '타임라인에 추가',
  ctxMoveToRoot: '루트로 이동 (폴더 해제)',
  ctxMoveToFolder: '이동:',
  ctxNewFolderWithMedia: '+ 새 폴더로 분류...',
  ctxHideMedia: '미디어 숨기기',
  ctxUnhideMedia: '미디어 숨기기 해제',
  ctxRelinkMedia: '미디어 파일 다시 연결...',
  ctxRenameFolder: '폴더 이름 변경...',
  ctxDeleteFolder: '폴더 삭제',

  settingsAsrSection: '오프라인 음성 인식 (WHISPER.CPP)',
  settingsAsrHint: '로컬 whisper.cpp CLI 및 GGML 모델 경로를 지정합니다. 비워두면 자동 탐지 + 순수 C++ VAD 자막 슬롯을 사용합니다.',
  settingsWhisperBin: 'Whisper CLI 실행 파일',
  settingsWhisperModel: 'Whisper 모델 (.bin)',
  browse: '찾아보기...',
  autoDetectPlaceholder: '자동 탐지 (PATH / OPENEDITROOM_WHISPER_BIN)',

  exportTitle: '내보내기 및 마스터링',
  exportFormat: '포맷',
  exportFmtMp4: 'MP4 비디오 (H.264 / HEVC / 10-bit HDR + AAC)',
  exportFmtMov: 'MOV 마스터 (Apple ProRes 422 HQ / 4444 + 24-bit PCM)',
  exportFmtWav: 'WAV 오디오 (48kHz 24-bit 스테레오 PCM)',
  exportFmtFcpxml: 'FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
  exportFmtSrt: 'SRT 자막 (.srt)',
  exportFmtVtt: 'WebVTT 자막 (.vtt)',
  exportShape: '화면 비율',
  exportShapeOriginal: '원본 비율',
  exportShapeVertical: '세로 9:16 (Shorts / Reels)',
  exportShapeSquare: '정사각형 1:1',
  exportShapePortrait: '세로 4:5 (X / Instagram)',
  exportResolution: '해상도',
  exportSource: '원본 해상도',
  exportCodec: '코덱',
  exportCodecH264: 'H.264 8-bit (최고 호환성)',
  exportCodecHevc: 'HEVC / H.265 8-bit (작은 용량)',
  exportCodecHevc10: 'HEVC 10-bit Main10 (HDR / 고계조)',
  exportCodecProRes422HQ: 'Apple ProRes 422 HQ (10-bit 4:2:2 마스터)',
  exportCodecProRes4444: 'Apple ProRes 4444 (10-bit 4:4:4 + 알파)',
  exportColorSpace: '색 공간',
  exportCsSdr: 'SDR Rec.709',
  exportCsHlg: 'HDR10 / HLG (BT.2020 · ARIB STD-B67)',
  exportCsPq: 'HDR10 / PQ (BT.2020 · SMPTE ST 2084)',
  exportReframeX: '리프레임 X',
  exportReframeY: '리프레임 Y',
  exportFsr1: '확대 시 AMD FidelityFX FSR 1.0 GPU 업스케일 (EASU + RCAS)',
  exportLoudness: '라우드니스',
  exportLoudOff: '끄기 (원본 믹스)',
  exportLoudYt: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)',
  exportLoudPodcast: 'Apple Podcasts (-16 LUFS · -1 dBTP)',
  exportLoudBroadcast: '방송 표준 EBU R128 (-23 LUFS · -1 dBTP)',
  exportRangeOnly: 'In / Out 구간만 내보내기',
  exporting: '내보내는 중…',
  exportAction: '내보내기…',

  healthTitle: '프로젝트 진단 및 복구',
  healthSubtitle: '7가지 타임라인·미디어 진단, 원클릭 안전 복구 및 오프라인 미디어 재연결',
  healthScanning: '프로젝트 스캔 중...',
  healthAllClear: '이상 없음 — 내보내기 준비 완료',
  healthItemsFound: '개 항목 발견',
  healthErrors: '오류',
  healthWarnings: '경고',
  healthInfo: '정보',
  healthAutoFixable: '자동 복구 가능',
  healthRescan: '다시 스캔',
  healthIncludeLoudness: '라우드니스 클리핑 검사 포함 (ITU-R BS.1770)',
  healthAllowPrune: '모두 복구 시 미사용 미디어 정리 허용',
  healthEmptyOk: '누락된 미디어, 빈틈, 고아 링크 또는 타이틀 안전 영역 문제가 없습니다.',
  healthFix: '복구',
  healthFixAll: '모두 복구',
  healthFixing: '복구 중…',

  secLookLut: '룩 & 3D LUT',
  lblLook: '룩',
  lblNoneRec709: '없음 (Rec.709)',
  lblIntensity: '강도',
  secScopesLevels: '스코프 & 레벨',
  tabHist: '히스토',
  tabWave: '파형',
  tabParade: '퍼레이드',
  lblBlack: '블랙',
  lblWhite: '화이트',
  secHueSat: '색조 / 채도',
  lblOn: '켜짐',
  lblHue: '색조',
  lblSat: '채도',
  lblLight: '명도',
  secChromaKey: '크로마 키',
  lblGreenScreen: '그린 스크린',
  lblBlueScreen: '블루 스크린',
  lblThreshold: '임계값',
  lblFeather: '페더',
  secMask: '둥근 마스크 (SDF)',
  lblWidth: '너비',
  lblHeight: '높이',
  lblCorners: '모서리',
  lblShadow: '그림자',
  secTransformZoom: '변형 & 줌 커브',
  lblScale: '크기',
  lblPosX: '위치 X',
  lblPosY: '위치 Y',
  lblFrom: '시작 배율',
  lblSmoothEase: '부드러운 가감속',
  secSpeedRamp: '속도 & 램프',
  lblRamp: '램프',
  lblSpeed: '배속',
  lblPreservePitch: '음정 유지 (WSOLA)',
  secVoiceIso: '음성 분리 노이즈 제거 (MMSE-LSA)',
  lblAmount: '강도',

  capImport: '가져오기',
  capExport: '내보내기',
  capClear: '지우기',
  capAutoTranscribe: '자동 자막 인식',
  capTranscribing: '인식 중…',
  capLangAuto: '자동',
  capSize: '크기',
  capWordHighlight: '단어 강조',
  capHide: '숨기기',
  capTimedOverrides: '시간별 자막 목록',
  capAtPlayhead: '@ 재생위치',
  capOverridePlaceholder: '해당 시점 자막 입력...',
  capWordFixes: '오타 교정 사전',
  capWrongPlaceholder: '오타...',
  capRightPlaceholder: '교정...',

  secTitleText: '타이틀 텍스트',
  txtPlaceholder: '타이틀을 입력하세요...',
  lblFont: '글꼴',
  lblColor: '색상',
  lblCenter: '중앙',
  lblLower3rd: '하단 1/3',
  lblTop: '상단',
  lblOutline: '외곽선',
  lblDropShadow: '그림자',
  lblOpacity: '불투명도',
  lblBlur: '흐림',
  lblDistance: '거리',
  secSolidColor: '단색 배경',
  lblFill: '채우기',

  shortcutsTitle: '키보드 단축키',
  shortcutsSubtitle: 'Editroom 호환 단축키 · 한글 IME 및 입력창 안전 격리',
  shortcutsDone: '닫기',
  scGroupPlayback: '재생 및 셔틀',
  scGroupTimeline: '타임라인 편집',
  scGroupWorkspace: '프로젝트 및 AI 작업공간',
  scPlayPause: '재생 / 일시정지',
  scShuttleRev: '역재생 셔틀 (1× / 2× / 4×)',
  scShuttleStop: '정지',
  scShuttleFwd: '빨리감기 셔틀 (1× / 2× / 4×)',
  scStepFrame: '1프레임 뒤로 / 앞으로',
  scJumpSec: '±1초 이동',
  scHomeEnd: '타임라인 처음 / 끝으로',
  scSelectBlade: '선택 도구 / 블레이드 도구',
  scSplit: '재생 헤드에서 클립 분할',
  scRippleTrim: '리플 트림 앞 / 뒤',
  scDuplicate: '선택 클립 복제',
  scCopyPasteAttr: '클립 속성 복사 / 붙여넣기',
  scMute: '음소거 전환',
  scDeleteRipple: '삭제 / 리플 삭제',
  scZoomFit: '전체 시퀀스 맞춤',
  scMultiSelect: '다중 선택 / 드래그 선택',
  scFadeHandles: '상단 모서리 드래그로 페이드',
  scSnapSticky: '스냅 / 스티키 전환',
  scInOutClear: 'In / Out 설정 및 해제',
  scAddMarker: '마커 추가',
  scNewTab: '새 프로젝트 탭',
  scOpenProj: '.room 프로젝트 열기',
  scSaveProj: '.room 프로젝트 저장',
  scImportMedia: '로컬 미디어 가져오기',
  scUndoRedo: '실행 취소 / 다시 실행 (200단계)',
  scMagicBar: 'Magic AI 바 열기 / 닫기',
  scSettings: '설정 열기 / 닫기 (언어·테마)',
  scToggleShortcuts: '단축키 창 열기 / 닫기',

  mcpTitle: 'AI 에이전트 및 MCP 플랫폼',
  mcpSubtitle: '로컬 전용 Streamable HTTP 서버로 전체 소프트웨어 AI 제어',
  mcpCopyUrl: 'URL 복사',
  mcpEnabled: '활성화됨',
  mcpDisabled: '비활성화됨',
  mcpOneClickSetup: 'Windows 원클릭 클라이언트 연결',
  mcpConnected: '연결됨',
  mcpReady: '준비됨',
  mcpNotDetected: '미감지',
  mcpConnect: '연결',
  mcpDisconnect: '연결 해제',
  mcpStdioTitle: 'ANTIGRAVITY / CURSOR / 범용 STDIO 설정',
  mcpCopyJson: 'JSON 복사',
  mcpRecentActivity: '최근 에이전트 도구 활동',
  mcpStopped: '중지됨',

  magicTitle: 'Magic AI 디렉터',
  magicDraftReview: 'Draft 검토',
  magicModelSettings: '모델 설정',
  magicPlaceholder: '편집 명령 입력 (@playhead / @selected / @marker: / @clip: 지원 · Enter)',
  magicRun: '실행',
  magicRunning: '실행 중...',
  magicProvider: '제공자',
  magicModelName: '모델 이름',
  magicBaseUrl: 'Base URL (선택)',
  magicApiKey: 'API Key (로컬 생략 가능)',
  magicDetectBtn: '로컬 Ollama / LM Studio 자동 탐지',
  magicDetecting: '탐지 중...',
  magicApplyDraft: '타임라인에 적용',
  magicDiscardDraft: '초안 버리기',
  magicRecent: '최근 기록:',
  magicEscCancel: 'Esc 키로 취소',
  magicStop: '중지',
  magicStatusLooking: '푸티지 확인 중…',
  magicStatusAnalyzing: '미디어 분석 중…',
  magicStatusThinking: '편집 계획 중…',
  magicStatusEditing: '편집 중…',
  magicNoteDone: '완료',
  magicNoteUndo: '실행 취소',
  magicNoteSpaceHint: 'Space 미리보기',
  magicShowToggle: 'Magic Show',
  magicQuickPrompts: [
    { label: '데모 미디어', prompt: 'Load demo media' },
    { label: '자동 편집', prompt: 'Auto edit' },
    { label: '자동 자막', prompt: 'Auto captions' },
    { label: '필름 룩', prompt: 'Apply film look to all clips' },
    { label: '전체 디졸브', prompt: 'Add 0.5s dissolve to all clips' },
    { label: '무음 제거', prompt: 'Remove silences' },
    { label: '가이드 표시', prompt: 'Show safe guides' },
    { label: '타이틀 추가', prompt: 'Add title "OpenEditroom" at @playhead' }
  ],

  casesModalTitle: '커뮤니티 실전 사례 라이브러리',
  casesModalSubtitle: '5가지 실제 Editroom 타임라인 — 즉시 열기 또는 Magic Show 스웜 연출로 라이브 재현',
  casesAllFilter: '전체',
  casesCategoryShorts: '9:16 쇼츠',
  casesCategoryCinema: '시네마',
  casesCategoryMontage: '몽타주',
  casesCategoryPodcast: '팟캐스트',
  casesCategoryHdr: 'HDR / Pro',
  casesOpenDirect: '프로젝트 열기',
  casesPlayMagicShow: 'AI 연출 재현',
  casesLoading: '사례 라이브러리 불러오는 중...',
  casesEmpty: 'samples/cases 에서 내장 사례를 찾을 수 없습니다',
  casesClipsLabel: '클립',
  casesAssetsLabel: '미디어',
  casesExportHint: '권장 내보내기',
  casesImportBasicDemo: '기본 데모 미디어 팩 가져오기 (7개)',
  casesFooterHint: '100% 로컬 실행 및 MCP case_library (#65) 지원 · Ctrl+Z 로 실행 취소 가능',
  casesLoadedToast: '사례 템플릿을 불러왔습니다',
  casesLoadFailed: '사례 템플릿 불러오기 실패'
}

const EXTRA_DICT: Record<AppLanguage, ExtraTranslationDict> = {
  en: EN_EXTRA,
  'zh-CN': ZH_CN_EXTRA,
  ja: JA_EXTRA,
  fr: FR_EXTRA,
  de: DE_EXTRA,
  ko: KO_EXTRA
}

export function getExtraTranslations(lang: AppLanguage): ExtraTranslationDict {
  return EXTRA_DICT[lang] ?? EN_EXTRA
}
