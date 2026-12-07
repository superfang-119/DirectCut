import type { AppLanguage } from './i18n'

export interface WaveBTranslations {
  // P1-1 Inspector upgrades
  seqPreset: string
  seqCustom: string
  seqWidth: string
  seqHeight: string
  seqFps: string
  seqHdr: string
  wheelLevel: string
  secAxisMove: string
  lblAxisX: string
  lblAxisY: string
  lblRotation: string
  lblInvertMask: string
  secDropShadow: string
  lblOffsetX: string
  lblOffsetY: string
  secTransitions: string
  lblTransIn: string
  lblTransOut: string
  transNone: string
  transDissolve: string
  transDipBlack: string
  transWipe: string
  lblDuration: string
  lblFadeCurve: string
  curveLinear: string
  curveEaseIn: string
  curveEaseOut: string
  curveSmooth: string
  fontSearchPlaceholder: string
  secCopy: string
  secPaste: string
  secReset: string
  paramInputHint: string

  // P1-2 Captions & C1 Track
  capTextColor: string
  capHighlightColor: string
  capOutlineWidth: string
  capOutlineColor: string
  capTrackLabel: string
  capEditTitle: string
  capDeleteCue: string
  capSaveCue: string

  // P1-3 Preview & Fullscreen Viewer
  viewerFullscreen: string
  viewerExitFullscreen: string
  viewerZoomFit: string
  viewerPrevEdit: string
  viewerNextEdit: string
  viewerPrevFrame: string
  viewerNextFrame: string
  viewerLoop: string
  viewerTimecodeHint: string
  viewerEmptyTitle: string
  viewerEmptySub: string
  viewerSourcePreview: string
  viewerTrimPreview: string
  viewerClipped: string

  // P1-4/5/8 Media & Timeline
  mediaViewGrid: string
  mediaViewList: string
  mediaOffline: string
  mediaSelectedCount: string
  ctxDeleteMedia: string
  ctxDeleteMediaInUse: string
  ctxShowInExplorer: string
  ctxReloadDisk: string
  ctxMatchSequence: string
  toastMatchedSequence: string
  toastReloadedMedia: string
  toastDeletedMedia: string
  skimToggle: string
  markerEditTitle: string
  markerNamePlaceholder: string
  markerAllList: string
  markerDelete: string
  gainLineHint: string
  duckNone: string
  duckUnderLabel: string
  duckDepthLabel: string
  rowHeightHint: string
  ctxDeleteGap: string
  ctxCloseTrackGaps: string
  ctxCopyGrade: string
  ctxPasteGrade: string
  ctxEvenOutLevels: string
  ctxRevealInMedia: string
  ctxCopyClips: string
  ctxCutClips: string
  ctxPasteClips: string
  toastCopiedClips: string
  toastPastedClips: string
  toastCopiedGrade: string
  toastPastedGrade: string
  toastEvenOutDone: string
  toastDeletedGap: string

  // P1-6/7/9/12 Export / Shortcuts / MagicBar / Tabs
  exportQuality: string
  exportQualityHigh: string
  exportQualityWeb: string
  exportNoAudio: string
  exportEstSize: string
  exportPreviewHint: string
  exportDragReframeHint: string
  exportFcpxmlSummary: string
  scSearchPlaceholder: string
  scRecordPrompt: string
  scResetAll: string
  scResetOne: string
  scConflictReplaced: string
  scCloseTab: string
  scNextTab: string
  scExport: string
  scFullscreen: string
  scPrevNextEdit: string
  scLoop: string
  scCopyCutPaste: string
  scRevealMedia: string
  scSkim: string
  tabMoreCount: string
  tabCloseOne: string
  tabCloseOthers: string
  magicInOutMention: string
  magicFolderMention: string
  magicShiftEnterHint: string
}

const EN: WaveBTranslations = {
  seqPreset: 'Preset',
  seqCustom: 'Custom',
  seqWidth: 'Width',
  seqHeight: 'Height',
  seqFps: 'FPS',
  seqHdr: 'HDR (HLG)',
  wheelLevel: 'Level',
  secAxisMove: 'X / Y Motion Curve',
  lblAxisX: 'Move X',
  lblAxisY: 'Move Y',
  lblRotation: 'Rotation',
  lblInvertMask: 'Invert (Keep Outside)',
  secDropShadow: 'Drop Shadow',
  lblOffsetX: 'Offset X',
  lblOffsetY: 'Offset Y',
  secTransitions: 'Transitions',
  lblTransIn: 'In',
  lblTransOut: 'Out',
  transNone: 'None',
  transDissolve: 'Dissolve',
  transDipBlack: 'Dip to Black',
  transWipe: 'Wipe',
  lblDuration: 'Duration',
  lblFadeCurve: 'Curve',
  curveLinear: 'Linear',
  curveEaseIn: 'Ease In',
  curveEaseOut: 'Ease Out',
  curveSmooth: 'Smooth',
  fontSearchPlaceholder: 'Search system fonts...',
  secCopy: 'Copy',
  secPaste: 'Paste',
  secReset: 'Reset',
  paramInputHint: 'Click to edit, ↑/↓ to nudge (Shift 10×)',

  capTextColor: 'Text Color',
  capHighlightColor: 'Highlight',
  capOutlineWidth: 'Outline',
  capOutlineColor: 'Outline Color',
  capTrackLabel: 'C1',
  capEditTitle: 'Edit Caption',
  capDeleteCue: 'Delete',
  capSaveCue: 'Save',

  viewerFullscreen: 'Fullscreen Viewer (F)',
  viewerExitFullscreen: 'Exit Fullscreen (F / Esc)',
  viewerZoomFit: 'Fit',
  viewerPrevEdit: 'Previous Edit (↑)',
  viewerNextEdit: 'Next Edit (↓)',
  viewerPrevFrame: 'Previous Frame (←)',
  viewerNextFrame: 'Next Frame (→)',
  viewerLoop: 'Loop Playback (L)',
  viewerTimecodeHint: 'Click to type timecode (HH:MM:SS:FF or seconds)',
  viewerEmptyTitle: 'Timeline is empty',
  viewerEmptySub: 'Import footage or drag clips onto the timeline to start editing',
  viewerSourcePreview: 'SOURCE',
  viewerTrimPreview: 'TRIM',
  viewerClipped: 'CLIP',

  mediaViewGrid: 'Thumbnails',
  mediaViewList: 'List',
  mediaOffline: 'Offline',
  mediaSelectedCount: 'selected',
  ctxDeleteMedia: 'Delete from Media',
  ctxDeleteMediaInUse: 'Delete from Media (in timeline)',
  ctxShowInExplorer: 'Show in Folder',
  ctxReloadDisk: 'Reload from Disk',
  ctxMatchSequence: 'Match Sequence to Clip',
  toastMatchedSequence: 'Matched sequence to',
  toastReloadedMedia: 'Reloaded from disk',
  toastDeletedMedia: 'Removed media',
  skimToggle: 'Skim',
  markerEditTitle: 'Marker',
  markerNamePlaceholder: 'Marker name...',
  markerAllList: 'All Markers',
  markerDelete: 'Delete',
  gainLineHint: 'Drag gain line, double-click for 0 dB',
  duckNone: 'Off',
  duckUnderLabel: 'Duck Under',
  duckDepthLabel: 'Depth',
  rowHeightHint: 'Track height',
  ctxDeleteGap: 'Delete Gap',
  ctxCloseTrackGaps: 'Close All Gaps on Track',
  ctxCopyGrade: 'Copy Color Grade',
  ctxPasteGrade: 'Paste Color Grade',
  ctxEvenOutLevels: 'Even Out Audio Levels',
  ctxRevealInMedia: 'Reveal in Media',
  ctxCopyClips: 'Copy',
  ctxCutClips: 'Cut',
  ctxPasteClips: 'Paste',
  toastCopiedClips: 'Copied clips',
  toastPastedClips: 'Pasted clips',
  toastCopiedGrade: 'Copied color grade',
  toastPastedGrade: 'Pasted color grade',
  toastEvenOutDone: 'Normalized clip audio level',
  toastDeletedGap: 'Deleted gap',

  exportQuality: 'Quality',
  exportQualityHigh: 'High (Mastering)',
  exportQualityWeb: 'Web (Compact)',
  exportNoAudio: 'No Audio (Video only)',
  exportEstSize: 'Est. Size',
  exportPreviewHint: 'Live Frame Preview',
  exportDragReframeHint: 'Drag frame box to reframe',
  exportFcpxmlSummary: 'FCPXML 1.10 Summary',
  scSearchPlaceholder: 'Search shortcuts...',
  scRecordPrompt: 'Press keys...',
  scResetAll: 'Reset All',
  scResetOne: 'Reset',
  scConflictReplaced: 'Reassigned from',
  scCloseTab: 'Close Current Tab',
  scNextTab: 'Switch Next / Prev Tab',
  scExport: 'Open Export',
  scFullscreen: 'Fullscreen Viewer',
  scPrevNextEdit: 'Previous / Next Edit Point',
  scLoop: 'Toggle Loop',
  scCopyCutPaste: 'Copy / Cut / Paste Clips',
  scRevealMedia: 'Reveal Clip in Media',
  scSkim: 'Toggle Skimming',
  tabMoreCount: 'more',
  tabCloseOne: 'Close Tab',
  tabCloseOthers: 'Close Other Tabs',
  magicInOutMention: 'In / Out Range',
  magicFolderMention: 'Media Folder',
  magicShiftEnterHint: 'Enter to run · Shift+Enter newline · ↑/↓ history'
}

const ZH: WaveBTranslations = {
  seqPreset: '画幅预设',
  seqCustom: '自定义',
  seqWidth: '宽度',
  seqHeight: '高度',
  seqFps: '帧率',
  seqHdr: 'HDR (HLG)',
  wheelLevel: '亮度',
  secAxisMove: 'X / Y 平移动画曲线',
  lblAxisX: 'X 平移',
  lblAxisY: 'Y 平移',
  lblRotation: '旋转角度',
  lblInvertMask: '反选遮罩（保留外部）',
  secDropShadow: '独立投影 (Drop Shadow)',
  lblOffsetX: '水平偏移',
  lblOffsetY: '垂直偏移',
  secTransitions: '进/出转场',
  lblTransIn: '入场',
  lblTransOut: '出场',
  transNone: '无',
  transDissolve: '叠化',
  transDipBlack: '闪黑',
  transWipe: '划像',
  lblDuration: '时长',
  lblFadeCurve: '曲线',
  curveLinear: '线性',
  curveEaseIn: '缓入',
  curveEaseOut: '缓出',
  curveSmooth: '平滑',
  fontSearchPlaceholder: '搜索本机全部系统字体...',
  secCopy: '复制',
  secPaste: '粘贴',
  secReset: '重置',
  paramInputHint: '点击直接输入数值，↑/↓ 微调（Shift 10×）',

  capTextColor: '文字颜色',
  capHighlightColor: '高亮词色',
  capOutlineWidth: '描边粗细',
  capOutlineColor: '描边颜色',
  capTrackLabel: 'C1',
  capEditTitle: '编辑字幕块',
  capDeleteCue: '删除',
  capSaveCue: '保存',

  viewerFullscreen: '全屏监视器 (F)',
  viewerExitFullscreen: '退出全屏 (F / Esc)',
  viewerZoomFit: '适应',
  viewerPrevEdit: '上一剪辑点 (↑)',
  viewerNextEdit: '下一剪辑点 (↓)',
  viewerPrevFrame: '上一帧 (←)',
  viewerNextFrame: '下一帧 (→)',
  viewerLoop: '循环播放 (L)',
  viewerTimecodeHint: '点击输入时间码（HH:MM:SS:FF 或秒数）直接跳转',
  viewerEmptyTitle: '时间轴为空',
  viewerEmptySub: '导入素材或将素材拖入下方时间轴开始剪辑',
  viewerSourcePreview: '源素材',
  viewerTrimPreview: '裁剪预览',
  viewerClipped: '削波',

  mediaViewGrid: '网格',
  mediaViewList: '列表',
  mediaOffline: '离线',
  mediaSelectedCount: '项已选',
  ctxDeleteMedia: '从素材库删除',
  ctxDeleteMediaInUse: '从素材库删除（时间轴已引用）',
  ctxShowInExplorer: '在文件夹中显示',
  ctxReloadDisk: '从磁盘重新加载',
  ctxMatchSequence: '序列匹配此素材',
  toastMatchedSequence: '序列已匹配为',
  toastReloadedMedia: '已从磁盘重新加载',
  toastDeletedMedia: '已删除素材',
  skimToggle: '悬停预览',
  markerEditTitle: '编辑标记',
  markerNamePlaceholder: '标记名称...',
  markerAllList: '全部标记',
  markerDelete: '删除标记',
  gainLineHint: '上下拖动调整音量，双击归 0 dB',
  duckNone: '关闭',
  duckUnderLabel: '闪避目标轨',
  duckDepthLabel: '压低深度',
  rowHeightHint: '调整轨道行高',
  ctxDeleteGap: '删除此处黑场空隙',
  ctxCloseTrackGaps: '消除本轨全部空隙',
  ctxCopyGrade: '仅复制调色',
  ctxPasteGrade: '仅粘贴调色',
  ctxEvenOutLevels: '拉平音量电平',
  ctxRevealInMedia: '在素材库中定位',
  ctxCopyClips: '复制片段',
  ctxCutClips: '剪切片段',
  ctxPasteClips: '粘贴片段',
  toastCopiedClips: '已复制片段',
  toastPastedClips: '已粘贴片段',
  toastCopiedGrade: '已复制调色参数',
  toastPastedGrade: '已粘贴调色参数',
  toastEvenOutDone: '已拉平音频电平',
  toastDeletedGap: '已删除空隙',

  exportQuality: '画质档位',
  exportQualityHigh: '高码率（母带）',
  exportQualityWeb: '网络精简（Web）',
  exportNoAudio: '无音轨（仅视频）',
  exportEstSize: '预估体积',
  exportPreviewHint: '实时预览帧',
  exportDragReframeHint: '拖动画面裁剪框实时构图',
  exportFcpxmlSummary: 'FCPXML 1.10 工程摘要',
  scSearchPlaceholder: '搜索快捷键...',
  scRecordPrompt: '请按下组合键...',
  scResetAll: '全部恢复默认',
  scResetOne: '还原',
  scConflictReplaced: '已自动覆盖原绑定',
  scCloseTab: '关闭当前标签页',
  scNextTab: '切换上/下标签页',
  scExport: '打开导出面板',
  scFullscreen: '全屏监视器',
  scPrevNextEdit: '跳至上/下剪辑点',
  scLoop: '开关循环播放',
  scCopyCutPaste: '复制 / 剪切 / 粘贴片段',
  scRevealMedia: '在素材库定位片段',
  scSkim: '开关时间轴悬停预览',
  tabMoreCount: '个更多',
  tabCloseOne: '关闭标签页',
  tabCloseOthers: '关闭其他标签页',
  magicInOutMention: '入出点区间',
  magicFolderMention: '素材文件夹',
  magicShiftEnterHint: 'Enter 执行 · Shift+Enter 换行 · ↑/↓ 回溯历史'
}

const JA: WaveBTranslations = {
  seqPreset: 'プリセット',
  seqCustom: 'カスタム',
  seqWidth: '幅',
  seqHeight: '高さ',
  seqFps: 'FPS',
  seqHdr: 'HDR (HLG)',
  wheelLevel: '明るさ',
  secAxisMove: 'X / Y 移動カーブ',
  lblAxisX: 'X 移動',
  lblAxisY: 'Y 移動',
  lblRotation: '回転',
  lblInvertMask: '反転（外側を残す）',
  secDropShadow: 'ドロップシャドウ',
  lblOffsetX: 'オフセット X',
  lblOffsetY: 'オフセット Y',
  secTransitions: 'トランジション',
  lblTransIn: 'イン',
  lblTransOut: 'アウト',
  transNone: 'なし',
  transDissolve: 'ディゾルブ',
  transDipBlack: '暗転',
  transWipe: 'ワイプ',
  lblDuration: '長さ',
  lblFadeCurve: 'カーブ',
  curveLinear: 'リニア',
  curveEaseIn: 'イーズイン',
  curveEaseOut: 'イーズアウト',
  curveSmooth: 'スムーズ',
  fontSearchPlaceholder: 'システムフォントを検索...',
  secCopy: 'コピー',
  secPaste: 'ペースト',
  secReset: 'リセット',
  paramInputHint: 'クリックで直接入力、↑/↓で微調整 (Shift 10×)',

  capTextColor: '文字色',
  capHighlightColor: 'ハイライト色',
  capOutlineWidth: '縁取り幅',
  capOutlineColor: '縁取り色',
  capTrackLabel: 'C1',
  capEditTitle: '字幕を編集',
  capDeleteCue: '削除',
  capSaveCue: '保存',

  viewerFullscreen: 'フルスクリーン表示 (F)',
  viewerExitFullscreen: 'フルスクリーン終了 (F / Esc)',
  viewerZoomFit: '全体',
  viewerPrevEdit: '前の編集点 (↑)',
  viewerNextEdit: '次の編集点 (↓)',
  viewerPrevFrame: '1フレーム戻る (←)',
  viewerNextFrame: '1フレーム進む (→)',
  viewerLoop: 'ループ再生 (L)',
  viewerTimecodeHint: 'クリックしてタイムコードを入力 (HH:MM:SS:FF / 秒)',
  viewerEmptyTitle: 'タイムラインが空です',
  viewerEmptySub: '素材を読み込むかタイムラインにドラッグしてください',
  viewerSourcePreview: 'ソース',
  viewerTrimPreview: 'トリム',
  viewerClipped: 'CLIP',

  mediaViewGrid: 'サムネイル',
  mediaViewList: 'リスト',
  mediaOffline: 'オフライン',
  mediaSelectedCount: '件選択',
  ctxDeleteMedia: 'ライブラリから削除',
  ctxDeleteMediaInUse: 'ライブラリから削除（使用中）',
  ctxShowInExplorer: 'フォルダで表示',
  ctxReloadDisk: 'ディスクから再読み込み',
  ctxMatchSequence: 'シーケンスをクリップに合わせる',
  toastMatchedSequence: 'シーケンス設定を合わせました:',
  toastReloadedMedia: '再読み込み完了',
  toastDeletedMedia: '素材を削除しました',
  skimToggle: 'スキム',
  markerEditTitle: 'マーカー編集',
  markerNamePlaceholder: 'マーカー名...',
  markerAllList: '全マーカー',
  markerDelete: '削除',
  gainLineHint: 'ゲイン線をドラッグ、ダブルクリックで 0 dB',
  duckNone: 'オフ',
  duckUnderLabel: 'ダッキング対象',
  duckDepthLabel: '減衰量',
  rowHeightHint: 'トラック高さ',
  ctxDeleteGap: 'ギャップを削除',
  ctxCloseTrackGaps: 'トラックのギャップを全て詰める',
  ctxCopyGrade: 'カラーグレーディングをコピー',
  ctxPasteGrade: 'カラーグレーディングをペースト',
  ctxEvenOutLevels: '音量を均一化',
  ctxRevealInMedia: 'ライブラリで表示',
  ctxCopyClips: 'コピー',
  ctxCutClips: 'カット',
  ctxPasteClips: 'ペースト',
  toastCopiedClips: 'クリップをコピーしました',
  toastPastedClips: 'クリップをペーストしました',
  toastCopiedGrade: 'グレーディングをコピーしました',
  toastPastedGrade: 'グレーディングをペーストしました',
  toastEvenOutDone: '音量レベルを調整しました',
  toastDeletedGap: 'ギャップを削除しました',

  exportQuality: '品質',
  exportQualityHigh: '高品質 (マスター)',
  exportQualityWeb: 'Web (軽量)',
  exportNoAudio: '音声なし (映像のみ)',
  exportEstSize: '推定サイズ',
  exportPreviewHint: 'プレビューフレーム',
  exportDragReframeHint: '枠をドラッグしてリフレーム調整',
  exportFcpxmlSummary: 'FCPXML 1.10 サマリー',
  scSearchPlaceholder: 'ショートカットを検索...',
  scRecordPrompt: 'キーを入力...',
  scResetAll: 'すべて初期化',
  scResetOne: '初期化',
  scConflictReplaced: '重複解除:',
  scCloseTab: '現在のタブを閉じる',
  scNextTab: 'タブ切替',
  scExport: '書き出しを開く',
  scFullscreen: 'フルスクリーン表示',
  scPrevNextEdit: '前/次の編集点へ移動',
  scLoop: 'ループ切替',
  scCopyCutPaste: 'クリップのコピー/カット/ペースト',
  scRevealMedia: 'ライブラリで表示',
  scSkim: 'スキミング切替',
  tabMoreCount: '件',
  tabCloseOne: 'タブを閉じる',
  tabCloseOthers: '他のタブを閉じる',
  magicInOutMention: 'イン/アウト範囲',
  magicFolderMention: 'フォルダ',
  magicShiftEnterHint: 'Enter 実行 · Shift+Enter 改行 · ↑/↓ 履歴'
}

const FR: WaveBTranslations = {
  seqPreset: 'Format',
  seqCustom: 'Personnalisé',
  seqWidth: 'Largeur',
  seqHeight: 'Hauteur',
  seqFps: 'IPS',
  seqHdr: 'HDR (HLG)',
  wheelLevel: 'Niveau',
  secAxisMove: 'Courbe X / Y',
  lblAxisX: 'Mouvement X',
  lblAxisY: 'Mouvement Y',
  lblRotation: 'Rotation',
  lblInvertMask: 'Inverser (extérieur)',
  secDropShadow: 'Ombre portée',
  lblOffsetX: 'Décalage X',
  lblOffsetY: 'Décalage Y',
  secTransitions: 'Transitions',
  lblTransIn: 'Entrée',
  lblTransOut: 'Sortie',
  transNone: 'Aucune',
  transDissolve: 'Fondu enchaîné',
  transDipBlack: 'Fondu au noir',
  transWipe: 'Volet',
  lblDuration: 'Durée',
  lblFadeCurve: 'Courbe',
  curveLinear: 'Linéaire',
  curveEaseIn: 'Accélération',
  curveEaseOut: 'Décélération',
  curveSmooth: 'Douce',
  fontSearchPlaceholder: 'Rechercher polices système...',
  secCopy: 'Copier',
  secPaste: 'Coller',
  secReset: 'Réinit.',
  paramInputHint: 'Cliquer pour saisir, ↑/↓ ajuster (Shift 10×)',

  capTextColor: 'Couleur texte',
  capHighlightColor: 'Surlignage',
  capOutlineWidth: 'Contour',
  capOutlineColor: 'Couleur contour',
  capTrackLabel: 'C1',
  capEditTitle: 'Modifier sous-titre',
  capDeleteCue: 'Supprimer',
  capSaveCue: 'Enregistrer',

  viewerFullscreen: 'Plein écran (F)',
  viewerExitFullscreen: 'Quitter plein écran (F / Esc)',
  viewerZoomFit: 'Ajuster',
  viewerPrevEdit: 'Coupe précédente (↑)',
  viewerNextEdit: 'Coupe suivante (↓)',
  viewerPrevFrame: 'Image précédente (←)',
  viewerNextFrame: 'Image suivante (→)',
  viewerLoop: 'Boucle (L)',
  viewerTimecodeHint: 'Cliquer pour saisir un timecode',
  viewerEmptyTitle: 'Timeline vide',
  viewerEmptySub: 'Importez ou glissez des médias sur la timeline',
  viewerSourcePreview: 'SOURCE',
  viewerTrimPreview: 'RACCORD',
  viewerClipped: 'CLIP',

  mediaViewGrid: 'Grille',
  mediaViewList: 'Liste',
  mediaOffline: 'Hors ligne',
  mediaSelectedCount: 'sélectionnés',
  ctxDeleteMedia: 'Supprimer du chutier',
  ctxDeleteMediaInUse: 'Supprimer (utilisé)',
  ctxShowInExplorer: 'Afficher dans le dossier',
  ctxReloadDisk: 'Recharger du disque',
  ctxMatchSequence: 'Adapter la séquence au clip',
  toastMatchedSequence: 'Séquence adaptée à',
  toastReloadedMedia: 'Rechargé depuis le disque',
  toastDeletedMedia: 'Média supprimé',
  skimToggle: 'Survol',
  markerEditTitle: 'Marqueur',
  markerNamePlaceholder: 'Nom du marqueur...',
  markerAllList: 'Tous les marqueurs',
  markerDelete: 'Supprimer',
  gainLineHint: 'Glisser le gain, double-clic pour 0 dB',
  duckNone: 'Désactivé',
  duckUnderLabel: 'Atténuer sous',
  duckDepthLabel: 'Atténuation',
  rowHeightHint: 'Hauteur de piste',
  ctxDeleteGap: 'Supprimer espace',
  ctxCloseTrackGaps: 'Fermer espaces de la piste',
  ctxCopyGrade: 'Copier étalonnage',
  ctxPasteGrade: 'Coller étalonnage',
  ctxEvenOutLevels: 'Égaliser les niveaux',
  ctxRevealInMedia: 'Afficher dans le chutier',
  ctxCopyClips: 'Copier',
  ctxCutClips: 'Couper',
  ctxPasteClips: 'Coller',
  toastCopiedClips: 'Clips copiés',
  toastPastedClips: 'Clips collés',
  toastCopiedGrade: 'Étalonnage copié',
  toastPastedGrade: 'Étalonnage collé',
  toastEvenOutDone: 'Niveau audio normalisé',
  toastDeletedGap: 'Espace supprimé',

  exportQuality: 'Qualité',
  exportQualityHigh: 'Élevée (Master)',
  exportQualityWeb: 'Web (Compact)',
  exportNoAudio: 'Sans audio (vidéo seule)',
  exportEstSize: 'Taille est.',
  exportPreviewHint: 'Aperçu en direct',
  exportDragReframeHint: 'Glisser le cadre pour recadrer',
  exportFcpxmlSummary: 'Résumé FCPXML 1.10',
  scSearchPlaceholder: 'Rechercher raccourcis...',
  scRecordPrompt: 'Appuyez sur une touche...',
  scResetAll: 'Tout réinitialiser',
  scResetOne: 'Réinit.',
  scConflictReplaced: 'Réassigné depuis',
  scCloseTab: 'Fermer onglet',
  scNextTab: 'Onglet suiv./préc.',
  scExport: 'Exporter',
  scFullscreen: 'Plein écran',
  scPrevNextEdit: 'Coupe préc./suiv.',
  scLoop: 'Lecture en boucle',
  scCopyCutPaste: 'Copier/Couper/Coller clips',
  scRevealMedia: 'Afficher dans chutier',
  scSkim: 'Activer survol',
  tabMoreCount: 'autres',
  tabCloseOne: 'Fermer onglet',
  tabCloseOthers: 'Fermer les autres',
  magicInOutMention: 'Plage In/Out',
  magicFolderMention: 'Dossier média',
  magicShiftEnterHint: 'Entrée exécuter · Maj+Entrée ligne · ↑/↓ historique'
}

const DE: WaveBTranslations = {
  seqPreset: 'Vorlage',
  seqCustom: 'Benutzerdef.',
  seqWidth: 'Breite',
  seqHeight: 'Höhe',
  seqFps: 'FPS',
  seqHdr: 'HDR (HLG)',
  wheelLevel: 'Helligkeit',
  secAxisMove: 'X / Y Bewegungskurve',
  lblAxisX: 'X-Bewegung',
  lblAxisY: 'Y-Bewegung',
  lblRotation: 'Drehung',
  lblInvertMask: 'Umkehren (Außen)',
  secDropShadow: 'Schlagschatten',
  lblOffsetX: 'Versatz X',
  lblOffsetY: 'Versatz Y',
  secTransitions: 'Übergänge',
  lblTransIn: 'Ein',
  lblTransOut: 'Aus',
  transNone: 'Keiner',
  transDissolve: 'Überblendung',
  transDipBlack: 'Schwarzblende',
  transWipe: 'Wischblende',
  lblDuration: 'Dauer',
  lblFadeCurve: 'Kurve',
  curveLinear: 'Linear',
  curveEaseIn: 'Ease In',
  curveEaseOut: 'Ease Out',
  curveSmooth: 'Weich',
  fontSearchPlaceholder: 'Systemschriften suchen...',
  secCopy: 'Kopieren',
  secPaste: 'Einfügen',
  secReset: 'Zurücksetzen',
  paramInputHint: 'Klicken zum Eingeben, ↑/↓ feinjustieren (Shift 10×)',

  capTextColor: 'Textfarbe',
  capHighlightColor: 'Hervorhebung',
  capOutlineWidth: 'Kontur',
  capOutlineColor: 'Konturfarbe',
  capTrackLabel: 'C1',
  capEditTitle: 'Untertitel bearbeiten',
  capDeleteCue: 'Löschen',
  capSaveCue: 'Speichern',

  viewerFullscreen: 'Vollbild-Monitor (F)',
  viewerExitFullscreen: 'Vollbild beenden (F / Esc)',
  viewerZoomFit: 'Einpassen',
  viewerPrevEdit: 'Vorheriger Schnitt (↑)',
  viewerNextEdit: 'Nächster Schnitt (↓)',
  viewerPrevFrame: 'Ein Frame zurück (←)',
  viewerNextFrame: 'Ein Frame vor (→)',
  viewerLoop: 'Schleife (L)',
  viewerTimecodeHint: 'Klicken für Timecode-Eingabe',
  viewerEmptyTitle: 'Timeline ist leer',
  viewerEmptySub: 'Medien importieren oder auf die Timeline ziehen',
  viewerSourcePreview: 'QUELLE',
  viewerTrimPreview: 'TRIMMEN',
  viewerClipped: 'CLIP',

  mediaViewGrid: 'Kacheln',
  mediaViewList: 'Liste',
  mediaOffline: 'Offline',
  mediaSelectedCount: 'ausgewählt',
  ctxDeleteMedia: 'Aus Medien löschen',
  ctxDeleteMediaInUse: 'Löschen (in Timeline)',
  ctxShowInExplorer: 'Im Ordner zeigen',
  ctxReloadDisk: 'Neu laden',
  ctxMatchSequence: 'Sequenz an Clip anpassen',
  toastMatchedSequence: 'Sequenz angepasst an',
  toastReloadedMedia: 'Neu geladen',
  toastDeletedMedia: 'Medium entfernt',
  skimToggle: 'Skim',
  markerEditTitle: 'Marker',
  markerNamePlaceholder: 'Markername...',
  markerAllList: 'Alle Marker',
  markerDelete: 'Löschen',
  gainLineHint: 'Pegel ziehen, Doppelklick = 0 dB',
  duckNone: 'Aus',
  duckUnderLabel: 'Ducking unter',
  duckDepthLabel: 'Absenkung',
  rowHeightHint: 'Spurhöhe',
  ctxDeleteGap: 'Lücke löschen',
  ctxCloseTrackGaps: 'Alle Lücken der Spur schließen',
  ctxCopyGrade: 'Farbkorrektur kopieren',
  ctxPasteGrade: 'Farbkorrektur einfügen',
  ctxEvenOutLevels: 'Pegel angleichen',
  ctxRevealInMedia: 'In Medien zeigen',
  ctxCopyClips: 'Kopieren',
  ctxCutClips: 'Ausschneiden',
  ctxPasteClips: 'Einfügen',
  toastCopiedClips: 'Clips kopiert',
  toastPastedClips: 'Clips eingefügt',
  toastCopiedGrade: 'Farbkorrektur kopiert',
  toastPastedGrade: 'Farbkorrektur eingefügt',
  toastEvenOutDone: 'Audiopegel angeglichen',
  toastDeletedGap: 'Lücke entfernt',

  exportQuality: 'Qualität',
  exportQualityHigh: 'Hoch (Master)',
  exportQualityWeb: 'Web (Kompakt)',
  exportNoAudio: 'Ohne Audio (nur Video)',
  exportEstSize: 'Gesch. Größe',
  exportPreviewHint: 'Vorschau-Frame',
  exportDragReframeHint: 'Ausschnitt direkt ziehen',
  exportFcpxmlSummary: 'FCPXML 1.10 Übersicht',
  scSearchPlaceholder: 'Tastenkürzel suchen...',
  scRecordPrompt: 'Taste drücken...',
  scResetAll: 'Alle zurücksetzen',
  scResetOne: 'Zurück',
  scConflictReplaced: 'Neu zugewiesen von',
  scCloseTab: 'Tab schließen',
  scNextTab: 'Tab wechseln',
  scExport: 'Export öffnen',
  scFullscreen: 'Vollbild-Monitor',
  scPrevNextEdit: 'Vorh./Nächster Schnitt',
  scLoop: 'Schleife umschalten',
  scCopyCutPaste: 'Clips kopieren/ausschneiden/einfügen',
  scRevealMedia: 'In Medien zeigen',
  scSkim: 'Skimming umschalten',
  tabMoreCount: 'weitere',
  tabCloseOne: 'Tab schließen',
  tabCloseOthers: 'Andere Tabs schließen',
  magicInOutMention: 'In/Out-Bereich',
  magicFolderMention: 'Medienordner',
  magicShiftEnterHint: 'Enter starten · Shift+Enter Umbruch · ↑/↓ Verlauf'
}

const KO: WaveBTranslations = {
  seqPreset: '프리셋',
  seqCustom: '사용자 지정',
  seqWidth: '가로',
  seqHeight: '세로',
  seqFps: 'FPS',
  seqHdr: 'HDR (HLG)',
  wheelLevel: '밝기',
  secAxisMove: 'X / Y 이동 커브',
  lblAxisX: 'X 이동',
  lblAxisY: 'Y 이동',
  lblRotation: '회전',
  lblInvertMask: '반전 (바깥 유지)',
  secDropShadow: '그림자 (Drop Shadow)',
  lblOffsetX: '오프셋 X',
  lblOffsetY: '오프셋 Y',
  secTransitions: '전환 효과',
  lblTransIn: '인',
  lblTransOut: '아웃',
  transNone: '없음',
  transDissolve: '디졸브',
  transDipBlack: '블랙 페이드',
  transWipe: '와이프',
  lblDuration: '길이',
  lblFadeCurve: '커브',
  curveLinear: '선형',
  curveEaseIn: '이지 인',
  curveEaseOut: '이지 아웃',
  curveSmooth: '부드럽게',
  fontSearchPlaceholder: '시스템 글꼴 검색...',
  secCopy: '복사',
  secPaste: '붙여넣기',
  secReset: '초기화',
  paramInputHint: '클릭하여 직접 입력, ↑/↓ 미세 조정 (Shift 10×)',

  capTextColor: '글자 색',
  capHighlightColor: '하이라이트 색',
  capOutlineWidth: '외곽선 두께',
  capOutlineColor: '외곽선 색',
  capTrackLabel: 'C1',
  capEditTitle: '자막 편집',
  capDeleteCue: '삭제',
  capSaveCue: '저장',

  viewerFullscreen: '전체 화면 모니터 (F)',
  viewerExitFullscreen: '전체 화면 종료 (F / Esc)',
  viewerZoomFit: '맞춤',
  viewerPrevEdit: '이전 편집점 (↑)',
  viewerNextEdit: '다음 편집점 (↓)',
  viewerPrevFrame: '이전 프레임 (←)',
  viewerNextFrame: '다음 프레임 (→)',
  viewerLoop: '반복 재생 (L)',
  viewerTimecodeHint: '클릭하여 타임코드 입력 (HH:MM:SS:FF 또는 초)',
  viewerEmptyTitle: '타임라인이 비어 있습니다',
  viewerEmptySub: '미디어를 가져오거나 타임라인에 드래그하세요',
  viewerSourcePreview: '원본',
  viewerTrimPreview: '트림',
  viewerClipped: 'CLIP',

  mediaViewGrid: '그리드',
  mediaViewList: '목록',
  mediaOffline: '오프라인',
  mediaSelectedCount: '개 선택됨',
  ctxDeleteMedia: '미디어에서 삭제',
  ctxDeleteMediaInUse: '미디어에서 삭제 (사용 중)',
  ctxShowInExplorer: '폴더에서 보기',
  ctxReloadDisk: '디스크에서 다시 불러오기',
  ctxMatchSequence: '시퀀스를 클립에 맞춤',
  toastMatchedSequence: '시퀀스를 맞춤:',
  toastReloadedMedia: '다시 불러왔습니다',
  toastDeletedMedia: '미디어를 삭제했습니다',
  skimToggle: '스킴',
  markerEditTitle: '마커 편집',
  markerNamePlaceholder: '마커 이름...',
  markerAllList: '전체 마커',
  markerDelete: '삭제',
  gainLineHint: '볼륨선 드래그, 더블클릭 시 0 dB',
  duckNone: '끄기',
  duckUnderLabel: '덕킹 기준 트랙',
  duckDepthLabel: '감쇄 깊이',
  rowHeightHint: '트랙 높이',
  ctxDeleteGap: '빈 공간 삭제',
  ctxCloseTrackGaps: '트랙 빈 공간 모두 닫기',
  ctxCopyGrade: '색보정만 복사',
  ctxPasteGrade: '색보정만 붙여넣기',
  ctxEvenOutLevels: '오디오 레벨 균일화',
  ctxRevealInMedia: '미디어 라이브러리에서 찾기',
  ctxCopyClips: '복사',
  ctxCutClips: '잘라내기',
  ctxPasteClips: '붙여넣기',
  toastCopiedClips: '클립을 복사했습니다',
  toastPastedClips: '클립을 붙여넣었습니다',
  toastCopiedGrade: '색보정을 복사했습니다',
  toastPastedGrade: '색보정을 붙여넣었습니다',
  toastEvenOutDone: '오디오 레벨을 정규화했습니다',
  toastDeletedGap: '빈 공간을 삭제했습니다',

  exportQuality: '품질',
  exportQualityHigh: '고품질 (마스터)',
  exportQualityWeb: '웹 (경량)',
  exportNoAudio: '오디오 없음 (비디오만)',
  exportEstSize: '예상 크기',
  exportPreviewHint: '프레임 미리보기',
  exportDragReframeHint: '크롭 프레임을 드래그하여 리프레임',
  exportFcpxmlSummary: 'FCPXML 1.10 요약',
  scSearchPlaceholder: '단축키 검색...',
  scRecordPrompt: '키를 누르세요...',
  scResetAll: '모두 초기화',
  scResetOne: '복원',
  scConflictReplaced: '기존 할당 대체:',
  scCloseTab: '현재 탭 닫기',
  scNextTab: '다음/이전 탭',
  scExport: '내보내기 열기',
  scFullscreen: '전체 화면 모니터',
  scPrevNextEdit: '이전/다음 편집점',
  scLoop: '반복 재생 토글',
  scCopyCutPaste: '클립 복사/잘라내기/붙여넣기',
  scRevealMedia: '미디어에서 찾기',
  scSkim: '스키밍 토글',
  tabMoreCount: '개 더보기',
  tabCloseOne: '탭 닫기',
  tabCloseOthers: '다른 탭 닫기',
  magicInOutMention: '인/아웃 구간',
  magicFolderMention: '미디어 폴더',
  magicShiftEnterHint: 'Enter 실행 · Shift+Enter 줄바꿈 · ↑/↓ 기록'
}

const WAVEB_MAP: Record<AppLanguage, WaveBTranslations> = {
  en: EN,
  'zh-CN': ZH,
  ja: JA,
  fr: FR,
  de: DE,
  ko: KO
}

export function getWaveBTranslations(lang: AppLanguage): WaveBTranslations {
  return WAVEB_MAP[lang] ?? EN
}
