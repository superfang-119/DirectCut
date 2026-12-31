<!-- Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut -->
<!-- Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial -->

# 23 · DirectCut v2.5.0：本地配音与声纹工坊架构设计

> **版本**：`DirectCut v2.5.0`  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)  
> **状态**：已完成验收（SSOT `143` 工具 / 统一 6 阶段桌面端）

---

## 1. 背景与设计目标

在 `DirectCut v2.4.0` 打通原创配乐与分轨（`#142 manage_music_studio`）后，影视短剧、商业广告与知识口播仍缺少**零版权原创声线定制、48kHz 全频宽零样本克隆、高一致性多情绪与多音字演绎、量化自然听感质检（Voice QC）以及常驻显存友好调度**的一体化本地工坊。

本次 `DirectCut v2.5.0` 遵循单应用架构、零捆绑与“声音自然好听优先”原则：

1. **零捆绑外挂桥接**：源码仓与安装包**绝不捆绑** Python 虚拟环境或 `VoxCPM2` / `IndexTTS 2.5` 任何权重；通过 `<configDir>/tela.json`（同步读写顶层 `indexttsDir` / `voxcpm2Dir` 与 `voice` 节点）或环境变量 `DIRECTCUT_VOXCPM2_DIR` / `DIRECTCUT_INDEXTTS_DIR` 接管用户本机安装目录。
2. **强隔离与仅剪辑模式**：支持 `DIRECTCUT_VOICE_CONFIG_PATH=none`（及继承 `DIRECTCUT_TELA_CONFIG_PATH=none`）实现零探测完全隔离；`DIRECTCUT_EDIT_ONLY=1` 时主进程绝不实例化 `VoiceStudioManager`，对外 MCP 稳守 **`103`** 工具纯净裁剪面。
3. **常驻按需 NDJSON Worker**：摒弃旧版逐句冷启动 Python 重载模型的低效做法，改为按引擎懒拉起双子进程池（`voxcpm2` 与 `indextts`），**单次加载连续多句秒级复用**，支持空闲自动卸载与显式 `unload()` 释放 GPU 显存。
4. **自然听感与呼吸节奏硬门禁**：内置纯 TS 零依赖 `voiceQcEngine.ts`，自动测算 `48kHz` 采样率、有效语速（中 `3.8–4.6 字/秒`，英 `130–160 词/分`）、20ms 能量帧发声占比（`65%–78%`）与自相关中位基频 `F0`（成年女声 `195–275 Hz`，`>= 350 Hz` 拦截童声漂移）；严格禁止为卡秒数做暴力 `atempo` 加速。

---

## 2. 系统分层与数据流

```mermaid
flowchart TB
  UI["资产阶段 · 配音工坊 (VoiceStudioView)\n设置 · 存储 (TelaVoiceCard)\n剧集圣经 (SeriesBibleModal)"]
  BRIDGE["Electron 主进程\nmcpDesktopBridge.ts\n(#143 manage_voice_studio / #93 generate_speech)"]
  QC["共享纯 TS 质检引擎\nvoiceQcEngine.ts\n(WAV PCM16 / 自相关 F0 / 情感限幅 / Kokoro 限速)"]
  MGR["外挂调度器\nVoiceStudioManager\n(双常驻 NDJSON Worker / 黄金母带 / 立体声混响)"]
  LOCK["单卡 GPU 串行锁\nGpuSerialMutex"]
  CPP["C++20 无头引擎\nmcp_tools_studio_bridge.cpp\nSeriesVoiceProfile (F0/48kHz/desc/emoPresets)"]
  EXT["本机外挂 Python 环境\nVoxCPM2 (48kHz 捏声线/克隆)\nIndexTTS 2.5 (BF16 多情绪/多音字)"]

  UI --> BRIDGE
  BRIDGE --> QC
  BRIDGE --> LOCK --> MGR
  BRIDGE --> CPP
  MGR --> EXT
```

---

## 3. 核心模块设计

### 3.1 SSOT 协议升版（`142 → 143`）

- 唯一真源 `schemas/mcp-tools.ssot.json` 同步生成 C++/TS 编目（`v2.5.0`, `sha256=59e2d614ae57`, `ssot_full_driven=true`）：
  - 分组分布：`edit=61` / `studio=40` / `media=12` / `export=7` / `system=23`，合计 **`143`** 主工具 + `14` 个 A2 兼容别名（`include_aliases=true` 为 **`157`**），`DIRECTCUT_EDIT_ONLY=1` 维持 **`103`**。
- 新增 **`#143 manage_voice_studio`**（`group: "studio"`, `category: "audio"`），共 **10** 个 `action`：
  - 状态与资源：`status`、`configure`、`unload`
  - 创作与演绎：`design_voice`、`clone_voice`、`synthesize_line`、`batch_synthesize_shots`
  - 质检与绑定：`analyze_voice_qc`、`bind_bible_voice`、`apply_scene_reverb`
- 增强 **`#93 generate_speech`**：补充 `emo_vector`、`emo_audio_prompt`、`emo_alpha`、`duration_factor`、`prompt_text` 参数；桌面端直通新引擎，并对 `Kokoro ONNX` 施加自然语速护栏（中文默认 `0.95`，上限 `1.02`；英文默认 `0.98`，上限 `1.08`）。

### 3.2 纯 TS 声学质检与护栏引擎（`voiceQcEngine.ts`）

- **零依赖 PCM16 WAV 解析器**：直接计算 `sampleRate`、`channels`、`durationSec`、`dcOffset`、`peakDbfs`、`rmsDbfs` 与 20ms 能量帧 `speakingRatio`。
- **防童声基频估算（`estimatePitchSeriesHz`）**：70–550 Hz 归一化自相关 + 首峰优选防八度倍频误差 + 抛物线插值；成年女声目标 `195–275 Hz`，`>= 350 Hz` 直接判 `fail`。
- **8 维情感向量防抽泣护栏（`clampIndexTtsEmoVector`）**：按 `[happy, angry, sad, afraid, disgusted, melancholic, surprised, calm]` 顺序，强制 `sad`（idx 2）/ `melancholic`（idx 5）`<= 0.12`，总和 `<= 0.80`。

### 3.3 常驻 NDJSON Worker 调度器（`voiceStudioManager.ts`）

- **环境变量严格隔离**：`VoxCPM2` 启动时强制将 `TMP`/`TEMP`/`HF_HOME`/`MODELSCOPE_CACHE` 指向其自身目录并传 `local_files_only=True`；`IndexTTS 2.5` 固定工作目录与 `checkpoints/hf_cache`。
- **48kHz 黄金母带后处理（`masterGoldenReferenceWav`）**：
  - 采用 `highpass=f=20` 消直流 → 正向 `silenceremove=start_periods=1:-42dB` 裁首静音 → `areverse` 反向裁尾静音（**避免 `stop_periods=1` 误杀句中呼吸气口**）→ 首尾 `15ms` 淡入淡出 → `80ms` 呼吸留白 → `loudnorm=I=-16:TP=-1.5:LRA=7` → `48kHz stereo PCM16`。
- **场景立体声混响（`applySceneReverb`）**：提供 `room_045s`（室内房感轻混响）与 `stage_pa_15s`（全频宽 `125Hz–15.5kHz` + `1.5s` 混响，严禁 `< 13.5kHz` 砖墙低通）。
- **GPU 互斥锁**：`LOCAL_GPU_HEAVY_TOOLS` 纳管 `manage_voice_studio`，豁免 6 项非 GPU 动作（`status`/`configure`/`unload`/`analyze_voice_qc`/`bind_bible_voice`/`apply_scene_reverb`）。
- **C++20 `SeriesVoiceProfile` 向后兼容扩展**：新增 `voice_description`、`median_f0_hz`、`sample_rate`、`emo_presets`，旧版剧集圣经 JSON 零破坏加载。

### 3.4 桌面 UI 与 6 阶段壳层联动

- **资产阶段新增 `mode-voice` 子模式**（`VoiceStudioView.tsx`，通过 `check-studio-i18n.mjs` 0 硬编码中文 / 0 功能 emoji 校验）：支持 4 档模式切换（一键串联 / 捏声线 / 48kHz 克隆 / IndexTTS 演绎）、字幕 `text` 与多音字 `tts_text` 双框分离、8 维情绪滑块与限幅提示、右侧三标签页（Voice QC 仪表盘 + 试听 / 角色声纹圣经绑定 / 分镜批配与对口型）。
- **设置面板与角色圣经**：`TelaVoiceCard.tsx` 挂载于设置 → Tela → 存储子 Tab 底部；`SeriesBibleModal.tsx` 展示角色声纹引擎、采样率与 `F0` 数值徽章。

---

## 4. 安全与合规约束

- 零捆绑 Python 环境与大模型权重；`release:dry-run` 扫描 `287` 个 staged 文件 `forbidden=0`。
- 源码与对外文档零硬编码本机盘符绝对路径与禁用商业云服务名。
- 应用退出 `before-quit` / `window-all-closed` 自动调用 `voiceStudioManager.unload('all')` 回收常驻子进程。

---

## 5. 独立「声音」创建页与「我的声音库」（Voice Creator）

### 5.1 壳层入口与导航兼容

- 新增主导航 `ShellStageId = 'voice'`（`data-testid="stage-voice"`，中文「声音」、英文 `Voice`，`Ctrl+8`），`aiStage: true`，在「仅剪辑模式」下自动隐藏且不探测语音引擎。
- 原 `stage-music` 中文标签由「声音」调整为「音乐」（英文 `Music`），保留 `Ctrl+7` 与音乐工坊视图不变；主导航顺序为 `start / assets / compose / edit / music / voice / deliver`。
- `voice` 阶段的上下文标签为「创建声音」（`mode-voice-create`，渲染 `VoiceCreatorStage.tsx`）与「配音工坊」（`mode-voice`）。`mode-voice` 底层仍归属 `assets` 阶段并复用原 `AssetsStage` / `VoiceStudioView`；`getNavigationStage` 将 `mode-voice` 高亮映射到 `voice`，旧入口与外部命令零破坏。

### 5.2 四种创建模式与参数新鲜度门禁

- `VoiceCreatorDraft` 纯数据模型位于 `src/shared/voiceCreatorModel.ts`（零 React / Electron 依赖，含独立属性与单元测试）：
  - `design`（文字提声线）→ `design_voice`（VoxCPM2 48kHz 母带）；
  - `clone`（高保真克隆）→ `clone_voice`（强制校验参考 WAV 与参考原文 `prompt_text` 成对提供）；
  - `indextts`（情感演绎）→ `synthesize_line(engine='indextts')`（支持继承 / 音频 / 8 维向量 / 文本四种情绪模式，向量经 `clampIndexTtsEmoVector` 防抽泣限幅）；
  - `combo`（组合创建）→ `synthesize_line(engine='voxcpm2_indextts')`。
- 所有提示词与名称输入复用 `PromptTextInput` / `PromptTextarea`，统一具备清空按钮与右键粘贴菜单；默认示例文案由 `createDefaultVoiceDraft(locale)` 本地化，切换界面语言时仅替换未改动的默认示例，保证英文界面零 CJK 泄漏。主按钮前景使用主题变量 `var(--on-text)` 保证四主题对比度，「打开引擎设置」直达 Tela 存储子 Tab 的语音卡片。
- **保存新鲜度门禁**：`previewFresh` 要求最近一次试听成功且 `previewSignature === JSON.stringify(draft)`；修改任何参数后保存按钮自动禁用并提示重新试听，避免把旧音频或旧参考路径存到新参数名下。卡片「载入」后仅回填草稿与原试听播放器，需重新试听才能覆盖保存。

### 5.3 「我的声音库」数据模型（与 MCP 同源）

- 不引入独立 localStorage 数据库：固定存储在专用剧集圣经 `VOICE_LIBRARY_BIBLE_ID = 'voice-library'` 的 `characters[]` 中，UI 通过 `manage_series_bible`（`list` / `create` / `update` / `get`）读写。
- `voiceProfile` 固定字段映射：`speakerRefAudio`（设计／克隆母带参考；组合模式优先已设计母带）、`engine`、`voiceDescription`、`toneNotes`（参考原文）、`speed`、`medianF0Hz`、`sampleRate=48000`、`voiceId`。
- 试听 WAV 路径、源模式、语言、声部、提示文本与情绪参数保存在 `voiceProfile.emoPresets.creator`（C++ `voice_from_json` / `voice_to_json` 原样透传任意 JSON 对象），保证跨视图重挂载与 MCP 查询一致。
- 删除卡片仅从圣经角色数组移除条目，**不删除磁盘上的 WAV 母带与试听文件**；「应用到目标圣经」复用 `bind_bible_voice` 写入任意已有或新建圣经的同名角色声纹。

### 5.4 应用到分镜镜头与桥接修复

- 页面通过 `get_studio_state` 直接拉取原生分镜（并合并 `studio.shots`），支持手动刷新镜头列表，避免 Renderer 尚未水合 Studio hook 时镜头下拉为空。
- `mcpDesktopBridge.ts` 的 `synthesize_line` 镜头绑定修复了原先 `update_shot` 未传 `patch` 且写入不存在字段 `audioPath` 的缺陷，改为：
  1. `update_shot({ shotId, patch: { dialogue, speaker } })` 更新台词与说话人；
  2. `import_asset({ path: wavPath, kind: 'audio' })` 登记 Studio 音频资产；
  3. 读取原 `shot.refs`，替换旧 `role === 'audio'` 引用后追加新 `{ assetId, role: 'audio' }` 并调用 `bind_shot_refs`（保留首帧、尾帧等其他参考不变），返回 `boundToStudioSlot` 与 `audioAssetId`。
- 顺带修复 `batch_synthesize_shots` 读取镜头列表路径（优先 `get_studio_state` 返回的 `data.project.shots`）。
- 桌面预览「送入时间线」直接调用 App 的 `importAudioToTimeline` 导入渲染进程工程并跳转到时间线。

### 5.5 录音棚式布局与深度功能扩展（第二轮优化）

- **固定底部试听台（Audition Deck）**：`.vc-page` 改为纵向 flex 满高容器，中部 `.vc-scroll-body` 独立滚动，底部 `voice-audition-dock` 常驻视口底边，生成/试听/保存按钮无需滚屏即可触达（DAW 走带台体验）。
  - 内嵌 **WAV 峰值波形**（`computeWavPeaks` 纯 TS 解析 RIFF PCM16 16/24/32-bit 与 float32，96 桶归一化峰值）：点击波形任意位置按比例 seek，播放时按 `timeupdate` 高亮已播部分；支持方向键微调进度。
  - 提供播放/暂停、倍速循环（`1 / 1.25 / 1.5 / 0.75x`）、自动播放开关、复制 WAV 路径与 `showItemInFolder` 定位文件。
  - **免重跑模型的混响试听**：调用 `manage_voice_studio` 的 `apply_scene_reverb` 对已生成母带派生 `room_045s` / `stage_pa_15s` WAV，并以 `(wavPath, preset)` 做内存缓存；播放器切到派生效果时 `lastOutcome` 与保存引用仍指向干净母带。
- **会话候选（Takes）与 A/B 对比**：每次成功试听生成不可变快照 `VoiceTake`（`draftSnapshot` + `draftSignature` + `outcome`，上限 16 条）。下拉切换候选即载入对应音频；若当前表单参数与所选候选不同，`previewFresh` 自动为 false，可一键「套用该试听参数」把草稿恢复到该候选精确参数后立即可保存，从机制上杜绝音频与参数错配。
- **声音参数工具箱**：
  - `VOICE_STYLE_PRESETS` 6 套声线预设（电影旁白女声、磁性纪录男声、元气少女、新闻主播、冷峻反派、温柔睡前故事），中英描述与示例双语提供，英文界面零 CJK。
  - `VOICE_DESCRIPTOR_TAGS` 12 个音色标签一键去重追加到 `voiceDescription`。
  - 高级参数折叠面板收纳情绪控制（含 6 组防抽泣限幅情绪向量快选 `EMOTION_VECTOR_PRESETS`）、多音字文本、时长系数滑杆、声部、混响与母带开关；支持 `Ctrl+Enter` 在输入框聚焦时直接生成试听。
- **参考音频离线 QC**：`btn-voice-qc-ref` 调用 `analyze_voice_qc` 在不加载语音模型的前提下分析参考 WAV 的时长、基频 F0、发声占比与 verdict，修改参考路径时自动清空旧报告。
- **右侧三分页工作区**：
  - **声音库**：搜索（复用可清空输入框）、按创建模式筛选、按名称排序与无匹配空态恢复；显示正在编辑提示与「另存为新副本」（`upsertVoiceCharacter` 传 `saveAsNew` 生成新 ID 不覆盖原条目）；移除改为**二次确认**（首次点击进入 3.5s 确认态）。`creator` 同时持久化 `durationSec`、`emotionText`、`emotionAudioPath`。载入已有声音时同步恢复其生成参数与母带配对（`previewSignature` 对齐已保存草稿），使未改参数的原版试听可直接重新保存，一旦修改参数即重新要求试听。卡片「试听」只切播放器并禁用旧配对保存，不覆盖表单草稿。
  - **应用到镜头**：分段切换「单镜头 / 批量配音」。批量模式支持「仅有台词镜头」过滤、全选/清空、逐镜头勾选，串行调用修复后的 `synthesize_line`（单并发保护显存），提供真实 `done / total / failed` 进度条、逐镜头状态列表与「取消剩余批次」协作式中断（当前句完成后停止后续），结束后刷新原生镜头与 Studio 状态。
  - **绑定圣经**：独立标签页展示当前参考声线路径与各圣经角色数，绑定到已有或新建圣经。
- **引擎状态与显存管理**：顶部拆分显示 VoxCPM2 / IndexTTS 引擎就绪与 Worker 常驻状态，新增「释放显存」按钮调用 `unload(engine='all')` 并在完成后刷新状态；配置面板支持 `auto_unload_vram` 开关。
