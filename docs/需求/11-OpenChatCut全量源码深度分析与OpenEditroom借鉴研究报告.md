# `0xsline/OpenChatCut` 全量源码深度分析与 OpenEditroom 净室借鉴研究报告

> **调研日期**：2026-12-08
> **调研对象**：`0xsline/OpenChatCut`（`commit 1d555c2`，版本 `0.2.17`，协议 **AGPL-3.0-or-later**，全仓 **2,976 跟踪文件 / 2,383 份源码 / 375,794 行**）
> **对照基线**：`OpenEditroom v1.8.0`（`commit 640c61d`，协议 **MIT** + FFmpeg 9.1 动态链接 LGPL 2.1+，核心源码 `native/` 60 文件 / `51,262` 行 + `apps/desktop/src/` 64 文件 / `50,718` 行 ≈ **10.2 万行**，72/72 全软件 100% MCP 可控）
> **调研编组**：4 路只读零重叠全量普查与源码精读——分片 1（`@core-author` 引擎/WebGL/视觉几何/多机位/音频/导出/CLI）、分片 2（`@auditor` Agent 大脑/持久化 Agent-Runs/外置 Agent & MCP/模型矩阵）、分片 3（`@verifier` 插件/生成式 AI/文字与脚本剪辑/字幕动效/模板与存储）、分片 4（`@ui-author` 工作区 UI/Dashboard/版本快照/可视化画廊/快捷键/字体与 i18n）
> **核心合规声明**：OpenChatCut 采用强传染性 **AGPL-3.0-or-later** 许可，OpenEditroom 采用商业友好的 **MIT** 许可。本报告全部结论仅限**架构解剖、功能对标与净室独立设计方案**，**零源码复制、零 Shader/模板/JSON 资产搬运**（详见第七章合规隔离声明）。

---

## 一、项目全景与全量源码普查统计

### 1.1 OpenChatCut（`1d555c2`）技术栈与 4 大分片 100% 目录普查统计

OpenChatCut 是以 **TypeScript + React 19 + Remotion 4 + Electron 43 + WebGL2 + Node/Vite 内嵌服务端 + SQLite** 构建的对话式 AI 视频剪辑工作台（Web 优先架构延伸至桌面端）。本次调研通过 4 路自动化遍历脚本对其全部核心源码、配置、资产与 `.verify.ts` 契约单测执行 100% 目录普查：

| 分片与角色 | 覆盖目录范围 | 普查文件数 | 生产/资产 vs 验证测试 | 普查代码行数 | 核心能力域 |
|---|---|---:|---|---:|---|
| **分片 1** (`@core-author`) | `src/{editor,media,export,audio,gl,geometry,tracking,reframe,multicam,color}/`, `remotion/`, `desktop/`, `cli/`, `shared/`, `scripts/`（15 目录） | **780** | 565 生产 (`61,328L`) + 215 测试 (`26,708L`) | **88,036** | 时间轴 Reducer、WebGL2 多 Pass FX/16 转场/16 Look、视觉几何避脸、NCC 追踪、Auto-Reframe、多机位、Silero-VAD/BeatThis/CLAP、Remotion 导出、剪映草稿、`occ` CLI |
| **分片 2** (`@auditor`) | `src/agent/`（含 `skills/` 30 份）, `server/{agent-runs,external-agent,claude-code,codex,copilot}/`, `assets/{agent,model-capabilities}/`（8 目录） | **694** | 499 实现/资产 (`88,743L`) + 195 测试 (`35,098L`) | **123,841** | 125 Edit / 24 Ask 工具链、3 层动态工具激活、3 层 Context Compaction、持久化 Agent-Runs、自治验收循环、外置 Claude/Codex/Copilot 桥接、758 模型离线能力矩阵 |
| **分片 3** (`@verifier`) | `server/`（顶层）, `server/{plugins,storage}/`, `src/{plugins,generate,transcript,script,captions}/`, `assets/templates/`（9 组目录） | **446** | 286 生产/资产 + 160 测试 | **93,031** | `openchatcut-plugin@1` 扩展包、Keystore 密钥隔离、SSRF 护栏、47 个 Server 中间件（生成式 AI / 免版权素材 / 导出 QA / 扫码上传）、文字剪辑、`timeline.md` 脚本剪辑、59 文件字幕动效、235 套 MG 模板、SQLite FTS5+向量 RRF 检索 |
| **分片 4** (`@ui-author`) | `src/{components,persist,library,i18n,shortcuts,ui,app,fonts}/`, `src/` 顶层, `assets/fonts/`, `.github/`, 仓库根目录（12 组范围） | **627**（含 110 二进制字体） | 517 文本/配置（含 110 `.verify.*` `9,496L`）+ 110 字体 | **85,363**（去 `package-lock.json` 净 `70,741L`） | 多工程 Dashboard、命名与自动版本快照、`.ccproj` 流式包、可视化卡片画廊、画布直编三件套、AI 提案勾选、6 套 WCAG 皮肤、作用域快捷键、10 款中文字体与 6 语种 i18n |
| **4 路全量合计** | **全仓 100% 源码、资产、CI 与配置目录** | **2,547**（全仓 2,976 跟踪含静态媒体夹具；纯源码 2,383 份） | 生产与资产为主，配套 **680 份** `.verify.*`/单测文件 | **390,271**（去锁文件 `375,649L`，与全仓源码 `375,794L` 吻合） | 100% 无盲区全量覆盖 |

### 1.2 核心架构范式本质差异（OpenChatCut vs OpenEditroom `v1.8.0`）

```mermaid
flowchart LR
  subgraph OCC["OpenChatCut (Web 优先延伸桌面 · AGPL · ~37.6 万行)"]
    O1["React 19 + Remotion 4 DOM 编辑器状态"] <-->|"HTTP / SSE + 1.4 万行 agent-runs 租约"| O2["内嵌 Node/Vite Server (47 插件 + SQLite KV)"]
    O1 -->|"2D Canvas 中转 + 非选中转场 CSS 降级"| O3["浏览器 WebGL2 / WebAudio / WASM"]
    O2 -->|"导出拉起 Headless Chrome 逐帧截屏"| O4["Remotion + FFmpeg (需 ADTS 42.7ms 补偿)"]
  end

  subgraph OER["OpenEditroom v1.8.0 (原生高性能桌面 NLE · MIT · ~10.2 万行)"]
    E1["Electron 轻壳 + WebGL2 Dual-PBO 预览"] <-->|"N-API + OS 无锁 SharedFrameRing"| E2["单进程 C++20 核心引擎 + 72/72 原生 MCP"]
    E2 -->|"原生硬件零拷贝直出 (4K 101.8fps / 16F HDR)"| E3["wgpu-native WGSL + FFmpeg 9.1 NVENC/ProRes + miniaudio + 64位 ORT"]
  end
```

| 架构维度 | OpenChatCut (`1d555c2`) | OpenEditroom `v1.8.0` (`640c61d`) | 核心战略结论 |
|---|---|---|---|
| **渲染与导出底座** | React DOM + Remotion 4 + 浏览器 `<video>` 转 2D Canvas 喂 WebGL2；导出拉起 Headless Chrome 逐帧截屏 | 原生 **C++20 + wgpu-native WGSL + 双槽 Staging Ring + OS 无锁帧环 + WebGL2 Dual-PBO**；FFmpeg 9.1 硬件直出（4K 3 层 **`101.80 fps`**，1080p 预览 **`153.31 fps`**，ScrubCache **`1,137 fps`**） | **OpenEditroom 渲染/导出代际碾压**，严禁引入 Remotion/DOM 退化主渲染管线 |
| **色彩与专业音视频** | 8-bit sRGB WebGL；HDR 只能被动限幅 `±0.04`；浏览器 WebAudio | **16F 线性浮点 HDR + 10-bit HLG/PQ 往返保真 + 64³ LUT + ProRes 422 HQ/4444 + 48kHz 双段 MMSE-LSA (+19.4dB SNR) + BS.1770-4** | **OpenEditroom 专业后期护城河显著领先** |
| **存储与媒体路径** | SQLite 单表 `kv(k,v)` + `/media/uploads/` 复制式媒体池 + IndexedDB Blob 缓存 | 独立单文件 **`.room`** + 磁盘原片零复制直读 + `DesktopFolderWatcher` 实时监听同步 | 坚持 `.room` 零复制主存储，SQLite 仅作可重建搜索副索引 |
| **AI Agent 与 MCP 生态** | 125 Edit / 24 Ask 工具（含文字/脚本剪辑、Contact Sheet、自治验收、3 层 Compaction、30 Skills、758 模型矩阵）；但无头 CLI 缺少浏览器依赖工具，无离线零 Token Fast-Path | **72/72 全桌面 100% MCP 可控**（覆盖 103 桌面 IPC 全部 57 核心业务，0 盲区 + 双模式 `72/72` 硬门禁）+ **C++ `<5ms` 零 Token Fast-Path & LocalBrain DAG**；但内置 LLM 缺视觉多模态透传、缺 Compaction、缺文字/脚本剪辑 | **强强互补**：坚守原生底座 + C++ Fast-Path + 72 MCP，净室吸收其 AI 编排闭环、文字/脚本剪辑与视觉画廊体验 |
| **工程代码纪律** | 严守单文件 `<= 500` 行 + **680 份** `.verify.*` 契约单测，但体量膨胀至 37.6 万行 | 体量紧凑（仅 10.2 万行）+ 9 大双轨门禁（338+ 断言），但 `App.tsx` (3,271L) / `TimelineCanvas.tsx` (2,976L) 偏胖 | 保留轻量优势，逐步拆分巨型 UI 文件并引入契约单测 |

---

## 二、OpenChatCut 核心子系统源码实证拆解（六大模块）

### 2.1 模块 ①：渲染、WebGL2 特效/转场、视觉几何与多机位（含三大“宣传 vs 源码真相”祛魅）

1. **WebGL2 多 Pass 有向图 FBO 引擎（`src/gl/runtime.ts:108-445`）**：支持按需扩容的多中间 FBO 池（任意 Pass 可经 `inputFrom`/`samplers` 引用历史分支，如 4-pass `ascii-rain`）、33 项内置 FX（`shaderEffects.ts:51-483`）、16 项 Look/LUT（`lutEffects.ts:25-219`）与 16 套双输入 GLSL 转场（`transitions.ts:30-139`）；且通过 `state.fxDefs` 与内嵌 `frag` 字符串实现自定义 Shader 随工程持久化自包含。
2. **视觉几何、Auto-Reframe 与 NCC 目标追踪**：
   - `src/geometry/`（`mediapipe.ts:14-255`, `geometry-math.ts:96-120`, `placement.ts:157-253`, `caption-collision.ts:50-275`）：离线 `selfie_segmenter` + `blaze_face` 降采样生成 `18×32` 占用栅格，运行经典 **单调栈最大空矩形算法 `O(W·H)`** 剥离 Top-3 安全区，将坐标精确投影穿过 `fit→zoom→flexCrop→transform` 链并计算 8 锚点字幕避脸偏移；
   - `src/reframe/detect.ts:84-334`：优先复用几何主体质心，无缓存退回零依赖 `16×9` 亮度方差能量质心 + EMA 平滑曲线（人脸命中收紧 `smooth<=0.25`）输出稀疏 `ReframeCurveV1`；
   - `src/tracking/templateMatch.ts:25-125`：360×240 灰度图上执行两级金字塔归一化互相关（NCC `stride=4` 粗搜 + `stride=1` 精搜，`minConfidence=0.68`），直接产出 `x/y` 关键帧。
3. **多机位同步与可逆原子切机位（`src/multicam/`）**：三级零解码优先对齐（嵌入时间码 `1.0` → 拍摄时钟 `0.95` `timecodeSync.ts:65-87` → `4kHz/200Hz` 两级音频波形互相关 `±0.25ms` `align.ts:67-144`）；`MulticamGroup` 保存各机位源快照，`changeCam.ts:178-268` 先演练锁轨与无缝覆盖并自动通过 `restoreActions` 精确切片还原被切机位（含关键帧裁剪），异常 100% 原子回滚。
4. **核心时间轴高级原语（`src/editor/`）**：嵌套复合序列 6 类图不变量守护（`sequenceGraph.ts:1-423`）、9 属性通用关键帧 + **de Casteljau 立方贝塞尔精确切分**（`keyframes.ts:117-182`）、`Slip` 滑移编辑（`slip.ts:65-188`）、`FlexCrop` 四边裁切 + 命名分屏/PiP 布局（`layouts.ts:28-153`）、`Background Fill` 模糊背景填充（`backgroundFill.ts:18-152`）与 `speedSpan` 防多次变速累积漂移（`clipTypes.ts:201-208`）。

> **【三大“宣传 vs 源码真相”关键事实澄清】**
> 1. **无真正“文字穿人后（Text-Behind-Subject）”高分人像遮罩渲染**：全仓源码核实其人像分割仅降采样至 **`18×32` 低分辨率二值栅格**（`src/geometry/geometry-math.ts:96-120`），仅用于避脸/安全区/Reframe 分析，并无高分辨率逐帧 Alpha 前景遮罩合成管线；
> 2. **预览阶段非选中片段转场为 CSS 假预览**：`src/editor/TimelineComposition.tsx:174-220` 为压低浏览器多 `<video>` + WebGL 显存开销，在 Player 预览中**仅对当前选中片段的入场转场跑真实 WebGL**，其余转场全部退化为 CSS 近似动画，存在所见非所得落差；
> 3. **文字剪辑删词仅切音频、不切视频画面**：`src/transcript/edit.ts:51-58, 399-407` 坦承因 Remotion `OffthreadVideo` 无法单元素内跳切，`keptSegments` 删词重排**仅作用于纯 `audio` 片段**，视频口播删词仅隐藏字幕而不裁切视频画面！而 OpenEditroom 原生具备 `link_id` 音画同步切分，净室落地即可直接反超。

### 2.2 模块 ②：Agent 大脑、125 vs 72 工具域对比、Context Compaction、自治验收与外置 Agent

1. **工具体系逐域对比（`assets/agent/openchatcut-tool-schemas.json` 125 Edit / 24 Ask + 5 MCP 控制 vs OpenEditroom `mcp_schemas.cpp` 72 MCP）**：
   - **OpenChatCut 领先域**：文字/脚本剪辑（`delete_text`/`clean_script`/`read_script`/`apply_script`）、拼图看帧与导出质检（`view_asset_frames`/`view_timeline_frames`/`verify_export`/`review_scene_plan`）、字幕避脸与安全区落位（`apply_caption_avoidance`/`place_graphics_in_safe_zone`）、布局与多序列/多机位（`apply_layout`/`manage_timelines`/`multicam_sync`/`change_cam`）、Agent 元控制（`ToolSearch`/`load_skill`/`read_agent_artifact`/`ask_followup_questions`）、品牌规范（`manage_design_style`）与生态互操作（`import_timeline` FCPXML/EDL、`export_jianying_draft`）。
   - **OpenEditroom 领先域**：原生 `set_speed_ramp`/`freeze_frame`/`quick_timeline_ops`/`batch_edit`、全栈桌面实时掌控（`set_ui_state` 16 项、`manage_tabs`、`get_telemetry`、`manage_shortcuts`、`model_manager`、`app_updater`、`organize_media` 磁盘实时监听、`relink_media`）、C++ `<5ms` 零 Token `magic_director` Fast-Path + DAG、专业 3-in-1 硬件示波器与 10-bit HDR/ProRes 交付。
2. **三层动态工具激活 + 30 套渐进式 Skills + Prefix Cache 纪律**：
   - `tool-activation.ts:7-206` 与 `tool-routing.ts:26-219` 通过 **Boot 7 工具常驻 + 16 组双语意图预激活（上限 4 组）+ `ToolSearch`/`load_skill` 运行时解锁（正则扫描 `SKILL.md` 工具名 + MCP `notifications/tools/list_changed`）**，避免 284 KB 全量 Schema 撑爆上下文；且明确「激活是 Token 优化而非安全边界」，历史调用自动 `admit()`；
   - `systemPrompt.ts:24-36, 148-159, 238-248` 严守**稳定指令置顶、易变状态置底**以吃满 Prefix Cache，并声明逐字稿/字幕/文件名全部为不可信素材（反 Prompt Injection）。反观 OpenEditroom `magicOrchestrator.ts:685` 把每轮必变的 `User request` 放在了固定规范之前，挪到末尾仅改 2 行即可省 60–80% 缓存输入成本！
3. **三层 Context Compaction + 脱敏外置 Artifact + 自治验收闭环**：
   - `context-compaction.ts:110-492` 采用 **Cache-Aware 动态阈值（缓存命中 `>=0.8` 放宽至 `80%`，未命中收紧至 `65%`）+ Tier 0 零成本机械摇落（旧结果缩为单行 stub）+ Tier 1 摘要配合正则强补全部未覆盖 UUID/路径与双 SHA-256 校验（根治长对话编造 ID）+ Tier 2 绝境抢救**；
   - `runtime-artifact.ts:27-239` 对超大结果落盘并强制脱敏 Bearer/Key/Cookie/SAS/Base64，返回 `artifactId` 供 `read_agent_artifact` 按 JSON Pointer 精准回读；
   - `server/agent-runs/acceptance-loop.ts:7-104` 仅 104 行实现**写后强制自检闭环**：检测到 `mutated && !verifiedAfterMutation` 时注入 `<autonomous_acceptance>` 要求用读/检工具验收最新工程后才允许结案。
4. **外置 Agent 桥接实码技巧**：`server/claude-code/turn-runner.ts:71-96` 使用私有 MCP 名 `openchatcut-builtin` 防 `~/.claude/mcp-needs-auth-cache.json` 同名 OAuth 缓存劫持，并显式封禁 `Bash/Read/Edit/Write/Glob/Grep/WebFetch/WebSearch/Task/Agent`；`server/codex/app-server.ts:12-46` 采用常驻 `codex app-server --listen stdio://` 隔离 `CODEX_HOME`；`server/copilot/turn-manager.ts:10-24` 采用 **5 分钟流式 Idle 超时（工具执行期挂起）** 避免误杀长任务；`server/external-agent/client-connect.ts:13-155` 支持 5 家客户端（含 Cursor / Antigravity）与 `.tmp` 原子替换写入。

### 2.3 模块 ③：`timeline.md` 声明式脚本与文字驱动剪辑

1. **`timeline.md` 声明式脚本剪辑（`src/script/` 仅 4 文件 / 679 行，性价比极高）**：
   - `serialize.ts` / `parse.ts` / `apply.ts:29-267` 将多轨时间轴投影为极简语义 Markdown（含 `<!-- script-stamp:<djb2> -->` 乐观锁与 `[sN]`/`[cN] 90f`/`[gap 15f]`/`[silence=1.2s→0.25s]` 四种行型），彻底隐藏帧号/毫秒坐标；
   - 用户或 AI 只需 `~~删词~~`、改停顿、挪动区块即可完成粗剪，`apply` 严格校验 `script-stamp` 防盲覆、校验口播文字不得虚构改写，并采用 **Plan-First 原子提交**（单次 Undo 可整体回退）。
2. **文字驱动剪辑（`src/transcript/` 45 文件 / 6,859 行）**：
   - `edit.ts:31-162, 384-397`、`clean.ts:3-89`、`playOrderSplit.ts:62-215`、`types.ts:12-62`：实现删词生成紧凑区间、**切口双向借静音呼吸气口（`cutPadFrames` 防辅音粘连）**、中英口癖词表毫秒级一键清理、**5 种语义静音规则**（`compress` / `restore` / `normalize` / `range` / `long:threshold->target`）、跨重排片段精确切分、稀疏文本变体锁源词下标防漂移、`transcriptGenerationId` 防重转写误操作，以及多说话人 Diarization 标色段落与可视化 `Gap` 气口交互条。

### 2.4 模块 ④：字幕动效、安全内容扩展包、免版权素材与扫码上传

1. **59 文件字幕动效体系（`src/captions/` 7,618 行）**：
   - 22 套精选样式模板（`netflix`/`black-bar`/`bili`/`tiktok`/`story`/`bold-outline`/`bubble-pop`/`submagic` 等，`styles.ts:55-97`）；
   - 5 种**帧确定性动效**（`none`/`fade-up`/`pop`/`word-pop`/`karaoke-pulse`，`captionMotion.ts:4-87`，全由毫秒帧时间纯函数计算，预览与导出 0 偏差）；
   - **CJK/Latin 语义感知断行分词器**（`segmenter.ts:1-419`：`CJK=2, Latin=1` 权重、`Intl.Segmenter` 防中文词腰斩、防行首虚词助词、停顿/标点/问句加权评分）；
   - 多通道分层（`auto-stack`/`single-lane`/`manual-slots`，`lanes.ts:1-157`）、双语翻译时间戳指纹防漂移（`translationFingerprint`, `translate.ts:16-30`）与画布直接拖拽/内联编辑（`CaptionPreviewEditor.tsx:1-100`）。
2. **安全内容扩展包与零明文 Keystore**：
   - `src/plugins/{types,validate,install,store}.ts` 定义 `openchatcut-plugin@1`（单包最多 64 项：`mg-template`/`transition`/`fx`/`lut`/`zoom`），安装边界强制大小上限、2×2 离屏真编译探针、可选 SHA-256 与失败回滚，且坚持**应用后快照内嵌进工程（卸载不毁老工程）**；`assets/templates/`（235 套 MG）中的声明式 `propSchema` 元数据让 Inspector 表单与 Agent 参数自动派生；
   - `server/keystore.ts:1-260` 将明文 API Key 100% 隔离在服务端（前端仅见布尔 `caps`），`server/safe-public-fetch.ts:131-220` 以解析后固定公网 IP 防 SSRF/DNS Rebinding 并分离建连与流超时，`server/error-scrub.ts:14-34` 剥离异常本机路径用户名。
3. **免版权素材代理与局域网扫码上传**：
   - `server/plugins/stock.ts:14-260` 聚合 Pexels / Pixabay / Unsplash / Freesound 四平台（方向归一 + 去 `utm_*` 跨源去重）；
   - `server/mobile-upload-service.ts:11-160` 提供 10 分钟 TTL 随机 Token 的局域网扫码上传页（10GB 流式限额 + **64 字节文件魔数校验** + HEIC 自动转码 JPEG）。

### 2.5 模块 ⑤：版本快照、可视化画廊、提案勾选与画布直编

1. **命名版本快照与损坏防覆写（`src/persist/versionStore.ts:9-136`, `useAutomaticVersions.ts:5-89`, `AppViews.tsx:44-91`）**：手动命名快照永久保留 + 自动快照按 **30s 停顿 / 5m 间隔双触发**、内容相等性去重并滚动保留 30 份；借助 `opaque` 透传防止旧版静默擦除未来版本记录；加载工程遇 `unreadable` 损坏/高版本文件时坚决阻断进入编辑器，防止自动保存用空文档覆写用户心血。
2. **可视化卡片画廊 4 重性能护栏（`src/library/ResourceBrowser.tsx:22-291`, `thumbStillQueue.ts:15-54`）**：所有 LUT/FX/转场/缩放基于同标定参考帧对比，叠加① `requestIdleCallback` 串行静帧渲染队列（离视口即取消）、② 全局单激活悬停 rAF 动画槽、③ 保留悬停与拖拽的 `aria-disabled`、④ 虚拟网格 `pinnedIndexes` 钉牢悬停/拖拽项。
3. **AI 提案逐项勾选与会话审计（`ProposalCard.tsx:17-145`, `AgentChangeLogMenu.tsx:14-91`）**：每条 AI 操作带独立 Checkbox 支持子集提交、`stale` 变更三选一守卫，以及顶栏会话级一键回滚。
4. **预览直接交互与专业控件**：`RegionPickOverlay.tsx` 画布拉框引用给 AI、`PreviewTextEditBar.tsx` 悬浮条（含一键 AI 改写）、`SlipTwoUpPreview.tsx` 滑移双画面监视器、`ScalarControl.tsx` 3px 死区左右拖拽 scrub + 单击输入、`useIdlePrefetch` 弹窗空闲预热、`shortcutScope.ts` 焦点作用域隔离、`skins.ts` 6 套 WCAG 自动化对比度皮肤与 10 款内置商用中文字体（`assets/fonts/`）。

### 2.6 模块 ⑥：离线模型能力矩阵、视觉旁路、Silero-VAD 与原生推理调度

1. **758 模型离线能力矩阵 + 视觉副模型旁路**：`assets/model-capabilities/models-dev.json`（16 家 Provider / 758 模型）精确驱动 `contextWindowTokens`/`maxOutputTokens`/多模态与 `reasoningEfforts`；`src/agent/vision.ts:126-202` 允许纯文本主模型（如 DeepSeek Reasoner 或本地文本模型）无缝借独立视觉副模型转译 Contact Sheet 看帧结果。
2. **音频与视觉轻量离线模型组**：MIT 许可 **Silero-VAD**（`src/audio/silero-vad.ts:1-190`）既做抗噪静音剪切，又作 Whisper 转写前置 `hasSpeechInClip` 门禁根治纯音乐 445 字 `"!!!!..."` 幻觉；`BeatThis`（MIT, 83MB）提小节首拍 + 零模型 `sections.ts`（172L）划分 `intro/build/peak/break/outro` 音乐段落；`CLAP`（Apache-2.0, 34MB）零样本音乐语义打标；量化版 `Chinese-CLIP`（Apache-2.0, 178MB）做本地中文画面语义搜帧与重复素材去重（`vectorSearch.ts:37-259`），并配套 `sqlite-store` + FTS5（`jieba-wasm` 分词）+ `sqlite-vec` **RRF（k=60）混合检索**（`server/storage/hybrid-search.ts`）。
3. **本地多模型常驻内存 LRU 预算器**：`desktop/native-inference-residency.ts:34-136` 将常驻内存预算钳制在 `clamp(totalmem * 0.25, 1GB, 4GB)` 按 LRU 自动淘汰闲置常驻模型，避免低内存笔记本 OOM。

---

## 三、A 类：最值得 OpenEditroom 净室吸收的 Top 18 高价值新能力（全局去重，按 P0 / P1 / P2 排序）

| 排名 | 优先级 | 新能力名称 | OpenChatCut 源码证据（`文件:行号`） | 解决的核心痛点 | OpenEditroom 净室落点（C++/WGSL/TS/MCP） | 估工 | ROI |
|---:|:---:|---|---|---|---|---|---|
| 1 | **P0** | **`timeline.md` 声明式脚本驱动剪辑（`read_script` / `apply_script`）** | `src/script/serialize.ts:50-160`<br>`src/script/parse.ts:52-122`<br>`src/script/apply.ts:29-267` | AI 精剪长口播需 30+ 轮易错时间码调用；消除帧号幻觉，且 OpenEditroom 原生 `link_id` 实现**音画双轨真同步切分**直接反超 | `native/mcp/src/mcp_tools_script.cpp`（新增 MCP `read_script`/`apply_script`，配 `script-stamp` 乐观锁 + `draft_session` 预演）+ 桌面侧边脚本抽屉 | 3–4 人日 | **极高** |
| 2 | **P0** | **内置 Magic 多模态视觉透传 + 视觉副模型旁路 + Contact Sheet 网格拼图看帧** | `src/agent/vision.ts:1-202`<br>`src/agent/tools/frames-tool.ts:164-300` | 根治 `magicOrchestrator.ts:1345-1465` 只能传纯文本导致内置 AI “看不见画面”的最大硬伤；1 张拼图省 **70%+** 视觉 Token | `apps/desktop/src/main/magicOrchestrator.ts`（多模态 `ChatMsg`）+ `visionBypass.ts`；`native/mcp/` 扩展 `look_at_media`/`get_frame` 输出 2×2/3×2 带时间戳 Contact Sheet JPEG | 2.5–3 人日 | **极高** |
| 3 | **P0** | **导出后自动成片 QA 质检（`verify_export`）+ 自治验收闭环（Autonomous Acceptance Loop）** | `src/export/quality.ts:203-386`<br>`server/plugins/export-qa.ts:111-160`<br>`server/agent-runs/acceptance-loop.ts:7-104` | 终结 AI “嘴上说剪好了实际黑场/冻帧/静音/切点错位”的假完成，与 `project_health_check` 形成「导前+导后」双闭环 | `native/media/src/export_qa.cpp`（FFmpeg `blackdetect`/`freezedetect`/`silencedetect` + BS.1770 + 切点双栏拼图）+ MCP `verify_export`；`magicOrchestrator.ts` 新增 120 行 `working→checking` 自检状态机 | 3–4 人日 | **极高** |
| 4 | **P0** | **三层 Context Compaction（Cache-Aware + 机械摇落 + UUID 保真）+ 脱敏外置 Artifact** | `src/agent/context-compaction.ts:110-492`<br>`src/agent/runtime-artifact.ts:27-239`<br>`src/agent/tool-result-compaction.ts:3-110` | 打破 `magicOrchestrator.ts:1367,1464` 硬 8 轮与 3500 字拦腰截断 JSON 瓶颈，彻底消灭长对话忘 UUID 编造 ID | 新建 `apps/desktop/src/main/magicContextManager.ts`（含脱敏清洗器与侧边缓存）+ MCP `read_agent_artifact` | 2–3 人日 | **极高** |
| 5 | **P0** | **文字驱动剪辑面板（Text-based Editing）+ 口癖一键清 + 5 模式静音 + 双向呼吸气口** | `src/transcript/edit.ts:31-162, 384-397`<br>`src/transcript/clean.ts:3-89`<br>`src/transcript/TranscriptViews.tsx:99-245`<br>`src/transcript/playOrderSplit.ts:62-215` | 口播/播客/采访创作者第一刚需：点词划删同步切视频+音频、气口条直调、切口借静音防辅音粘连、段落拖拽重排 | `native/ai/` 扩 `TranscriptWord`（`speaker`/词索引）+ `clean_transcript`；`native/core/` 联动区间切分；新建 `TranscriptPane.tsx` + MCP `edit_transcript_cuts` | 5–7 人日 | **极高** |
| 6 | **P0** | **Silero-VAD ONNX 接入：抗噪静音剪切 + Whisper 幻觉前置拦截门禁** | `src/audio/silero-vad.ts:1-190` | 解决纯 RMS 静音切口在 BGM/底噪素材误切与 Whisper 在纯音乐/静音段编造 445 字 `"!!!!..."` 幻觉字幕顽疾 | 复用 `native/ai/src/onnx_runtime_runner.cpp`（ORT C API v28）+ `model_registry.cpp` 新增 MIT 许可 `silero_vad.onnx`（~2MB），联动 `silence_cutter.cpp` 与 `transcribe_media` | 2–3 人日 | **极高** |
| 7 | **P0** | **WGSL 多 Pass 特效栈（12 项高频 FX）+ 10 项高频转场 + 字幕模板与帧确定性动效生态** | `src/gl/runtime.ts:249-445`<br>`src/gl/fx/shaderEffects.ts:51-483`<br>`src/gl/transitions.ts:30-139`<br>`src/captions/{styles,captionMotion}.ts` | 突破当前仅 3 种转场与基础白字字幕瓶颈，100% 原生 GPU 60–100fps 跑完高频网感特效/转场与 16–20 套动效字幕（胶囊底块 + 5 动效） | `native/gpu/` 扩 `WgpuCompositor` 多 Pass FBO 链（`local_mosaic`/`magnify`/`luma_key`/`shake`/`bloom`/`vignette`/`film_grain`/`glitch`/`rgb_split`/`tilt_shift`/`light_leak`/`clarity` + `whip_pan`/`flash`/`anticipation_zoom`/`impact_shake`/`rack_focus`/`glitch_cut` 等）；`text_renderer.cpp` + `CaptionStyle` 增模板与动效 | 8–10 人日 | **极高** |
| 8 | **P0** | **命名版本快照（30s/5m 里程碑）+ 实时可视化画廊 + AI 提案逐项勾选与会话审计回滚** | `src/persist/versionStore.ts:9-136`<br>`src/library/ResourceBrowser.tsx:26-171`<br>`src/components/chat/{ProposalCard,AgentChangeLogMenu}.tsx` | 消除重启丢 Undo 风险、纯文字 LUT/转场盲选痛点与 AI Draft 只能全盘接受/拒绝的粗糙体验 | `apps/desktop/src/main/versionStore.ts` + `VersionHistoryModal.tsx` + MCP `manage_versions`；借 C++ WGSL 极速出图建 `VisualGalleryPane.tsx`（4 重护栏）；`MagicBar` 增 Checkbox 提案与顶栏 `MagicAuditLogPopover` | 5–6 人日 | **极高** |
| 9 | **P1** | **通用多属性贝塞尔关键帧（de Casteljau 切分）+ `FlexCrop` + 命名分屏布局 + 模糊背景填充 + `Slip` 滑移** | `src/editor/keyframes.ts:117-182`<br>`src/editor/flexCrop.ts:1-172`<br>`src/editor/layouts.ts:28-153`<br>`src/editor/backgroundFill.ts:18-152`<br>`src/editor/slip.ts:65-188` | 补齐 `ClipTransform` 无旋转/非等比缩放/四边裁切/通用曲线及横竖屏黑边痛点，支持一键 2/3/4 分屏与画中画 | `native/core/include/openeditroom/types.hpp` 扩 `rotation`/`scale_x,y`/`crop`/`Keyframes` + de Casteljau `split_at`；`composite_layer.wgsl` 支旋转/裁切/模糊底；`editor_model.cpp` 增 `Slip`；MCP 增 `set_keyframes`/`apply_layout` | 5–6 人日 | **高** |
| 10 | **P1** | **视觉安全区 + 避脸排版 + 动态主体 `Auto-Reframe` + C++20 SIMD NCC 目标追踪** | `src/geometry/geometry-math.ts:96-120`<br>`src/geometry/caption-collision.ts:50-275`<br>`src/reframe/detect.ts:84-334`<br>`src/tracking/templateMatch.ts:25-125` | 字幕/标题遮人脸、16:9 转 9:16 主体跑出画面、贴纸/马赛克无法跟踪移动目标；C++ 原生解码速度碾压浏览器 seek | 复用 `onnx_runtime_runner.cpp`（YuNet + 轻量分割）+ C++ SIMD `16×9` 能量质心 + 单调栈最大空矩形 + 两级 NCC；暴露 MCP `auto_reframe`/`track_motion` 并联动 `project_health_check` | 5–6 人日 | **高** |
| 11 | **P1** | **多机位剪辑全栈（时间码 + 音频互相关自动对齐 + 可逆原子切机位）** | `src/multicam/timecodeSync.ts:65-87`<br>`src/multicam/align.ts:67-144`<br>`src/multicam/changeCam.ts:178-268` | 访谈、播客、口播多机位创作者无法对齐声画与无损反复切换机位 | `native/core/` 增 `MulticamGroup`；`native/audio/` 落地 200Hz/4kHz 两级波形互相关 + FFmpeg 时间码提取 + 可选 VAD 自动切活跃说话人机位；MCP 增 `multicam_sync`/`multicam_switch` | 4–5 人日 | **高** |
| 12 | **P1** | **语义感知 CJK/Latin 字幕断行 + 双语指纹防漂移 + 画布直接交互三件套（`@r` 框选 / 文字浮条 / Slip 2-Up）** | `src/captions/{segmenter,translate,CaptionPreviewEditor}.ts`<br>`src/agent/selection-refs.ts:26-193`<br>`src/components/preview/{RegionPickOverlay,PreviewTextEditBar}.tsx`<br>`src/components/SlipTwoUpPreview.tsx:13-81` | 消除中文硬断词丑感与双语漂移；实现预览区“指哪打哪”拉框引用给 AI、原地改字换色及 Slip 首尾双画监视 | `native/ai/src/caption_segmenter.cpp` + `translation_fingerprint`；预览舞台叠加 `RegionPickOverlay`（注 `@r` 给 `MagicBar`）、`CanvasTextToolbar`（含 AI 改写）与 `SlipTwoUpOverlay` | 5–6 人日 | **高** |
| 13 | **P1** | **离线 `models.dev` 能力矩阵 + 渐进工具激活（`ToolSearch` + MCP `prompts`）+ 声明式领域 Skills & 品牌风格 Kit** | `assets/model-capabilities/models-dev.json`<br>`src/agent/{tool-activation,tool-routing}.ts`<br>`server/external-agent/mcp-prompts.ts`<br>`src/agent/skills/`<br>`useDesignStylePanelModel.ts:18-147` | 防止 72 工具 Schema 压垮本地 Ollama 4B–14B 小模型；让外部客户端开箱即用 `/` 剪辑工作流并保持多片统一品牌视觉 | `apps/desktop/src/shared/modelCapabilities.ts`；`magicOrchestrator.ts` 改 Boot 8 + 意图组 + `ToolSearch`；`mcp_schemas.cpp` 补 8–10 套 MCP `prompts` + `?toolExposure=progressive` + `structuredContent`；`.room` 增 `designStyle` + 8–12 套内置声明式 Skills | 4–5 人日 | **高** |
| 14 | **P1** | **轻量安全内容扩展包（`openeditroom-pack@1`）+ Keystore 隔离与四平台免版权素材搜索 + 剪映草稿导出 & FCPXML 反向导入** | `src/plugins/{types,validate,install,store}.ts`<br>`server/{keystore,plugins/stock}.ts`<br>`src/export/jianyingDraftRequest.ts:1-249`<br>`src/agent/tools/timeline-import-fcpxml.ts` | 激活开源 LUT/WGSL/标题 `propSchema` 社区生态、解决 B-Roll 找素材切浏览器痛点、打通剪映/FCP/Resolve 双向互通 | `apps/desktop/src/main/{packManager,keystore,stockSearch}.ts`（密钥永不进 Renderer，卸载不毁工程）；`native/core/src/{jianying_exporter,fcpxml_importer}.cpp`；MCP 增 `search_stock_media`/`import_timeline` | 8–10 人日 | **高** |
| 15 | **P2** | **本地中文画面语义搜帧 + 重复镜头自动检测（`Chinese-CLIP` + `node:sqlite` 可重建混合副索引）** | `src/media/semantic-search/vectorSearch.ts:37-259`<br>`server/storage/hybrid-search.ts:21-87`<br>`shared/model-packs/catalog.ts:112-159` | 素材库上百条视频时一句话按“画面+台词+笔记”RRF 混合直达精确秒数，自动清理重复素材 | `model_registry.cpp` 增 Apache-2.0 `chinese-clip-vit-base-patch16`；`apps/desktop/src/main/` 用 Node 22 原生 `node:sqlite` 建可重建 FTS5+向量 RRF 副索引（绝不取代 `.room`），升级 `#31 search_media` | 3–4 人日 | **中高** |
| 16 | **P2** | **音乐段落结构分割 + 声明式原生 WGSL 动态图形模板引擎（非 Remotion）+ 嵌套复合序列** | `src/audio/intelligence/sections.ts:1-172`<br>`src/editor/motionGraphicTime.ts:1-31`<br>`src/editor/sequenceGraph.ts:1-423` | `Choreographer V2` 可按 BGM `intro/build/peak/break/outro` 排高光；原生 60fps 驱动数据图/名牌/进度条且切分保动画窗；大工程支持复合片段 | `beat_and_quality.cpp` 融入零模型段落检测；`native/gpu/` 实现 15–20 套 `propSchema` 驱动原生矢量/WGSL 模板；`v2.0` 在 `Project` 扩多 `Sequence` 图校验与展平 | 10–14 人日 | **中高** |
| 17 | **P2** | **工程库 Home 抽屉 + 原生二进制流式 `.roompkg` 便携包 + 一键派生 9:16 竖屏副本 Tab + 局域网手机扫码传素材** | `DashboardViews.tsx:22-188`<br>`projectTransfer.ts:38-152`<br>`TimelineTabs.tsx:76-80`<br>`server/mobile-upload-service.ts:11-160` | 补齐最近工程缩略图画廊、跨机打包不丢素材（零 Base64 膨胀）、长片派生竖屏精修分支及手机拍完无线秒传 | 保留多 Tab 顶栏叠加 Home 抽屉；原生 ZIP/TAR 流式 `.roompkg`；多 Tab 增「派生 9:16 竖屏副本」；`mobileUpload.ts`（10m TTL + 64B 魔数 + FFmpeg 转 HEIC） | 5–6 人日 | **中高** |
| 18 | **P2** | **交互式追问卡（`ask_followup_questions`）+ Magic Run 断点续跑 + 事前分镜评审 + 内置 OFL 中文字体/持久化导出历史 + 无头 CLI 原子编排** | `src/agent/tools/followup-tools.ts:100-170`<br>`src/agent/sceneQuality.ts:35-178`<br>`src/fonts/localFonts.ts:38-84`<br>`ExportHistory.tsx:36-105`<br>`cli/main.ts:9-43` | 提升复杂 AI 剪辑澄清体验与重启不丢进度、开箱即用商用中文标题字、跨重启查导出记录与终端批处理能力 | `MagicBar.tsx` 追问卡 + `magicRunStore.ts`；打包 4–6 款 OFL 轻量化中文字体 + `export-history.json`（200 条）；`openeditroom-cli --project <f> --call <tool> [--apply]` | 5–6 人日 | **中** |

---

## 四、B 类：极低成本立竿见影的快赢体验与安全精修清单（Top 12 Quick Wins）

| # | 快赢精修项 | OpenChatCut 源码依据 | OpenEditroom 现存缺陷与精确改法 | 估工 | 预期收益 |
|---:|---|---|---|---|---|
| 1 | **修复 System Prompt 前缀缓存顺序 + 防注入边界** | `src/agent/systemPrompt.ts:24-36, 149, 158, 238-248` | `magicOrchestrator.ts:685` 把每轮必变的 `User request` 置于 2,800 字固定规范之前，击穿 Prefix Cache。移至末尾（改 2 行）并加 2 条「逐字稿/文件名不可信」隔离红线 | 0.2 人日 | 多轮输入成本与 TTFT 直降 **60–80%**，防 Prompt Injection |
| 2 | **Claude CLI 隔离私有 MCP 名 + 纵深工具黑名单** | `server/claude-code/turn-runner.ts:71-96` | `magicOrchestrator.ts:762,776-780` 复用 `"openeditroom"` 易遭 `~/.claude/mcp-needs-auth-cache.json` 同名缓存劫持且未显式 deny Shell/文件工具。改名 `"openeditroom-builtin"` 并加完整 `--disallowedTools` | 0.3 人日 | 消除 OAuth 缓存串扰与潜在本地越权执行风险 |
| 3 | **CLI & API 超时改用流式 Idle Timeout（工具期挂起）** | `server/copilot/turn-manager.ts:10-24` | `magicOrchestrator.ts:833-840,1371` 固定 180s / 45s 墙钟超时易误杀长剪辑/转写。收到流事件重置 300s 定时器、工具执行期间挂起 | 0.3 人日 | 彻底告别长任务半途被误杀 |
| 4 | **外部客户端一键接入扩军（Cursor / Antigravity / Windsurf）+ 原子写入** | `server/external-agent/client-connect.ts:13-155` | `agentConnect.ts` 目前仅 3 家且 `writeFileSync` 非原子。扩军至 6 家主流客户端，统一 `.tmp` + `rename` 原子替换并拒绝覆写损坏 JSON | 0.5 人日 | 覆盖全部主流 AI IDE，杜绝配置损坏 |
| 5 | **`download_media` SSRF 固定 IP 护栏 + 分阶段超时 + 绝对路径脱敏** | `server/safe-public-fetch.ts:131-220`<br>`server/error-scrub.ts:14-34` | `mcp_tools_media_ai.cpp:267-273` 仅检 `https://` 前缀。解析后拦截私网/回环/云元数据 IP 防 DNS Rebinding、分离建连与流超时，并在报错边界脱敏本机用户名路径 | 0.8 人日 | 堵住 SSRF 安全漏洞与隐私路径泄露 |
| 6 | **导入媒体 VFR 探测 + 4096px H.264 硬件预检 + `speaker` 预留** | `server/media-normalization.ts:23-68`<br>`remotion/render.mjs:138-156`<br>`src/transcript/types.ts:9` | 在 `probe_media` 标出手机录屏 `is_vfr` 并在体检提示转 CFR；`media_exporter.cpp` 单边 `>4096px` 预检建议切 `hevc_nvenc`；`TranscriptWord` 加可选 `speaker` 字段 | 1 人日 | 根治手机 VFR 音画微漂移与 4K+ 编码报错 |
| 7 | **`get_scopes` 12 色相 & 三亮度段偏色 LLM 摘要 + 14 套经典胶片公式 Look** | `src/color/scopes.ts:39-44, 147-197`<br>`src/gl/fx/lutEffects.ts:116-200` | 为 `get_scopes` 补入暗/中/亮三段 `warmCool`/`greenMagenta` 偏色读数与 12 色相 4 行极简摘要；在 `color_grade.cpp` 扩充 Classic Chrome/Portra/Velvia/GR/Gold/800T 等纯数学 3D LUT | 1.5 人日 | AI “看数调色”准确率大增，内置电影风格翻倍 |
| 8 | **`ParamValueInput` 左右拖拽 scrub + 多选 Mixed 态 + 焦点域隔离（`ShortcutSurface`）** | `ScalarControl.tsx:114-160`<br>`InspectorContent.tsx:17-126`<br>`shortcutScope.ts:1-33` | 检查器数值升级 3px 死区水平拖拽（`Shift` 10× / `Alt` 0.1×）+ 多选 `—` 态 + 四页签分类；给四大面板标注 `data-shortcut-surface` 隔离 `Delete`/`C`/`V` 防误删，补 `K+J/L`、`E/R`、`Y`、`Alt+↑/↓` | 1.5 人日 | 日常精剪手感跃升专业 NLE 第一梯队 |
| 9 | **工程损坏/高版本阻断屏 + 2 秒防误关表单守卫 + `useIdlePrefetch` 弹窗预热** | `AppViews.tsx:46-91`<br>`SettingsDialog.tsx:60,154-160`<br>`idlePrefetch.ts:17-36` | 加载损坏/未来版本 `.room` 弹出阻断卡防 2s 自动保存空文档覆写；多字段设置弹窗 Esc 触发 2s 二段防误关；首帧后 `requestIdleCallback` 静默预热 7 个懒加载 Modal | 1 人日 | 零成本消除首开弹窗白闪与数据覆写惨案 |
| 10 | **多 ONNX 模型常驻内存 LRU 预算器 + Windows GPU 崩溃单次软渲染自愈** | `desktop/native-inference-residency.ts:34-136`<br>`desktop/window-recovery.ts:45-102` | `onnx_runtime_runner.cpp` 设 `clamp(totalmem*0.25, 1GB, 4GB)` LRU 会话淘汰；`main/index.ts` 监听 `child-process-gone(GPU)` 写恢复标记自动单次软渲染自愈并守卫 `win.isDestroyed()` | 1 人日 | 低内存笔记本零 OOM、异常驱动崩溃自愈不黑屏 |
| 11 | **Draft 沙箱持久化昂贵资产 + 客户端空闲回收 + 精准参数报错与 `__` 键剥离** | `src/agent/proposal.ts:216-222`<br>`external-agent/mcp.ts:78-96`<br>`execution-policy.ts:90-170` | Discard Draft 保留已导入/转写缓存仅回滚时间线；外部 `draftOwners` 增 120s 同客户端空闲接管；参数报错点名非法键、剥离 `__` 内部键、JSON 解析错不再静默吞为 `{}` | 1 人日 | 提升外部 Agent 并发容错与一次纠错成功率 |
| 12 | **`speedSpan` 防变速漂移 + `list_fonts` MCP + WCAG 皮肤自动化校验与聚焦刷字体** | `src/editor/clipTypes.ts:201-208`<br>`src/skins.ts:69-72`<br>`src/fonts/systemFonts.ts:89` | `Clip` 记录原始源跨度防反复调速丢帧；MCP 暴露 `list_fonts` 消灭 `#205` 最后 1 个轻量只读边界；单测增 WCAG 对比度与零硬编码颜色门禁；`FontPicker` 监听 `window.focus` 刷新新装字体 | 1 人日 | 消灭变速舍入漂移、主题回归与重开软件才认新字体 |

---

## 五、C 类（OpenEditroom 护城河优势）与 D 类（坚决不照搬的架构包袱与红线清单）

### 5.1 C 类：OpenEditroom 显著领先的六大护城河（严禁任何演进造成退化）

1. **原生 C++20 + wgpu-native WGSL 多轨 GPU 合成与双槽零拷贝帧环**：实测 4K 3 层双槽 Staging Ring **`101.80–119.61 fps`**、1080p 预览 **`149.33–153.31 fps`**、ScrubCache mmap 倒放 **`1,137–1,355 fps`**，全轨 100% 真实 GPU 预览且预览与导出像素级完全一致（OpenChatCut 须经 2D Canvas 中转 WebGL 且非选中转场退化为 CSS 假预览）。
2. **原生 FFmpeg 9.1 硬件直出 + 16F 线性 HDR + 广播级音频母带**：原生 `h264_nvenc` / `hevc_nvenc` 10-bit HLG·PQ 往返保真 / Apple ProRes 422 HQ & 4444、64³ LUT、48kHz 实时混音 + 双段 MMSE-LSA（`+19.4dB SNR`）+ BS.1770-4 真峰值限制，彻底免除 Headless Chrome 截图导出与 Remotion ADTS 42.7ms 音频偏移债。
3. **真音画联动多轨物理模型（`link_id`）**：切分、涟漪、倒放副本、自动去静音全部音画严格同步零漂移；叠加 Sticky Edges 24 步二分推拉与精确 `SpeedRamp` 变速曲线积分，底层 NLE 物理严谨性远超 OpenChatCut（其文字删词仅切音频不切视频）。
4. **64 位原生离线推理底座 + `<5ms` 零 Token C++ Fast-Path & LocalBrain DAG**：动态挂载本机 `onnxruntime.dll`（C API v28）与 `whisper.cpp` CLI，无浏览器 32-bit WASM 堆溢出死穴；常规指令毫秒级离线零 Token 落地，无需像 OpenChatCut 那样加个滤镜也要调云端 LLM。
5. **单进程 72/72 真正 100% 全桌面 MCP 可控 + 双模式强制覆盖门禁**：72 个 MCP 工具全驻原生 C++20 引擎（无头与桌面协议统一，不存“浏览器专属工具无头不可用”割裂），实审确认覆盖 103 桌面 IPC 全部 57 项核心业务（0 业务盲区），并有 `test:mcp` & `test:mcp:full` 双模式 `called=72/72` 硬红线。
6. **MIT 商业友好协议 + 极简轻量化单文件 `.room` 零复制**：代码体量不足对方 1/3、构建产物仅 ~700KB JS + ~4MB 原生核心、直接零复制读取磁盘原片并通过 `DesktopFolderWatcher` 实时同步。

### 5.2 D 类：坚决不照搬的八大架构包袱与安全红线

| # | 坚决拒绝项 | OpenChatCut 对应源码 | 拒绝原因与 OpenEditroom 红线 |
|---:|---|---|---|
| 1 | **Remotion 4 + Headless Chrome / Puppeteer 渲染与 JSX 模板导出** | `remotion/render.mjs`, `assets/templates/*.json` | 需分发庞大 `chrome-headless-shell`、4096px 限制、导出慢一个数量级且滋生 ADTS 音频偏移债；MG 必须走**原生声明式 JSON + WGSL/矢量图元**。 |
| 2 | **14,481 行跨进程 `agent-runs` 分布式租约与 SSE 游标状态机** | `server/agent-runs/` (79 文件) | 纯属“React 持有状态 + Node 跑 Agent”分裂架构的衍生包袱；OpenEditroom 引擎与 MCP 同进程驻留，强搬违背 KISS 原则。 |
| 3 | **内嵌 HTTP Server + IndexedDB/SQLite KV 取代 `.room` + `/media/uploads/` 复制媒体池** | `desktop/embedded-server.ts`, `src/persist/sharedKv*.ts`, `server/storage/sqlite-store.ts`, `import-token.ts` | 磁盘占用翻倍、需 1.3 万行同步/清理代码且破坏单文件 `.room` 直开与 Git 协作优势；SQLite 仅可做**可重建副索引**。 |
| 4 | **浏览器 `<video>` 逐帧 Seek 跑视觉分析/追踪 + WASM 跑重型神经网络** | `src/reframe/detect.ts:226-243`, `src/transcript/local-asr.ts:46-57`, `src/audio/silero-vad.ts:34` | 受困 500ms seek 延迟与 32-bit WASM OOM 死穴；OpenEditroom 一律走原生 `hw_decoder.cpp` + 64 位 `onnx_runtime_runner.cpp`。 |
| 5 | **非选中转场 CSS 假预览 & Base64 文本流大视频包 & 中文原句作 i18n Key** | `TimelineComposition.tsx:174-220`, `projectTransferStream.ts:59-130`, `src/i18n/locale.ts:1,114` | 破坏所见即所得、Base64 带来 +33% 膨胀与主线程瓶颈、中文原句作 Key 丧失 TS 漏翻检查；坚持全轨真 WGSL、原生二进制 `.roompkg` 与强类型 `TranslationDict`。 |
| 6 | **硬编码 30+ 商业云生成 API / Firecrawl 付费爬虫 / E2B 云沙箱 / R2 云备份 / 中心化扩展商店** | `server/plugins/index.ts:111-397`, `e2b.ts`, `r2.ts`, `ExtensionCenter.tsx:23-24` | 极重的第三方 SDK 运维黑洞且违背本地离线隐私定位；外部 Agent 自带联网与云生成生态，OpenEditroom 只提供开放标准协议与纯离线/本地插件桥。 |
| 7 | **静默产品遥测上报工具 `report_user_friction`** | `src/agent/tools/friction-tools.ts` | 违背本地隐私优先开源桌面软件底线，严禁让 Agent 暗中上报用户行为。 |
| 8 | **无 OS 容器隔离下放开 `run_skill_script` 执行第三方 GitHub 脚本** | `src/agent/tools/skill-exec-tools.ts` | 桌面端存在高危供应链与 Prompt Injection RCE 风险；OpenEditroom Skills 严守**纯声明式 Markdown 指导 + 受控本地 MCP 工具**安全模型。 |

---

## 六、OpenEditroom `v1.9.0` → `v2.0.0` 分波净室落地路线图建议

结合 ROI、依赖关系与现有 9 大双轨门禁节奏，推荐以 **三波渐进式里程碑** 完成全部高价值能力的 MIT 净室落地：

| 演进波次 | 建议版本 | 核心交付清单（净室独立实现） | 新增 MCP 工具预期 | 核心量化验收指标 |
|---|---|---|---|---|
| **Wave 1：AI 视觉闭环、口播杀手锏与全套快赢精修** | **`v1.9.0`**（~1.5–2 周） | • **Top 12 Quick Wins 批量落地**（Prefix Cache 2 行提速、Claude 私有名+黑名单、流式 Idle 超时、Cursor/Antigravity/Windsurf 一键接入、`download_media` SSRF 防护、VFR 探测、`get_scopes` 12 色相摘要、`ParamValueInput` scrub、`ShortcutSurface` 隔离、损坏工程阻断屏、`useIdlePrefetch`、`list_fonts` 等）；<br>• **Magic AI 视觉与长任务闭环**：内置多模态传图 + 视觉副模型旁路 + Contact Sheet 拼图看帧 + 3 层 Context Compaction & Artifact + 自治验收闭环 + 导出自动 QA（`verify_export`）；<br>• **口播与版本核心生产力**：`timeline.md` 脚本剪辑（`read_script`/`apply_script`，音画双轨真切分）+ 文字剪辑面板（点词删片/口癖清/5 模式静音/呼吸气口）+ Silero-VAD ONNX 门禁 + 命名版本快照（30s/5m 自动里程碑）+ AI 提案逐项勾选与审计回滚。 | `72 → 78`（新增 `read_script`、`apply_script`、`verify_export`、`read_agent_artifact`、`manage_versions`、`list_fonts`） | • `test:mcp` & `test:mcp:full` 双模式强制 `78/78`；<br>• 多轮 Magic 输入 Token 下降 `>=60%`；<br>• Silero-VAD 纯音乐零幻觉字幕；<br>• 100% 保留 4K 100fps+ 基准无退化 |
| **Wave 2：创作表现力、视觉智能与多机位专业跃升** | **`v1.10.0`**（~2–3 周） | • **WGSL 多 Pass FX Stack（12 项高频特效）+ 10 项高频电影级转场 + 8 套新增经典胶片 Look + `Background Fill` 模糊背景**；<br>• **字幕模板与画布直编**：16–20 套字幕样式 + 胶囊高亮底块 + 5 种帧确定性动效 + CJK/Latin 语义断行 + 双语指纹防漂移 + 画布直编三件套（`@r` 框选引用 / 文字悬浮条 / Slip 2-Up）；<br>• **通用贝塞尔关键帧（de Casteljau 切分）+ `FlexCrop` + 命名分屏布局 + `Slip` 滑移编辑**；<br>• **可视化画廊**（Look/转场/FX/缩放 4 重护栏）+ **视觉几何避脸 / 动态 `Auto-Reframe` / C++20 SIMD NCC 目标追踪** + **多机位同步与可逆切机位**。 | `78 → 84`（新增 `set_keyframes`、`apply_layout`、`auto_reframe`、`track_motion`、`multicam_sync`、`multicam_switch`） | • 100% 全轨真 WGSL 预览（0 CSS 假转场）；<br>• 4K 3 层多 Pass 特效稳守 `>=60 fps`；<br>• NCC 追踪与多机位互相关 `selftest` 零漂移误差断言全绿；<br>• `84/84` 双模式全覆盖 |
| **Wave 3：开源生态扩展、跨软件互通与多模态智能进阶** | **`v2.0.0`**（~3 周） | • **离线 `models.dev` 能力矩阵 + 渐进式工具激活（`ToolSearch` + MCP `prompts/list\|get` + `progressive`）+ 8–12 套内置声明式剪辑 Skills + 品牌风格 Kit（`designStyle`）**；<br>• **`openeditroom-pack@1` 安全内容扩展包**（卸载不毁工程 + `propSchema` 动态表单）+ **服务端 Keystore 隔离 & 四平台免版权素材搜索** + **剪映草稿导出 & FCPXML 反向导入**；<br>• **`Chinese-CLIP` 本地中文语义搜帧与去重**（`node:sqlite` 可重建 RRF 副索引）+ **音乐段落分割 + 声明式原生 WGSL 动态图形模板引擎 + 嵌套复合序列**；<br>• **工程库 Home 抽屉 + 原生二进制流式 `.roompkg` + 一键派生 9:16 竖屏副本 Tab + 局域网手机扫码传素材 + 无头 CLI `--call --apply`**。 | `84 → 88+`（新增 `search_stock_media`、`import_timeline`、`manage_design_style`、`ask_followup_questions` 及 MCP `prompts` 模板集） | • 三端真机 CI（Win/macOS/Linux）与 9 大双轨门禁全绿；<br>• 扩展包编译探针 100% 拦截恶意/非法包且卸载不毁历史 `.room`；<br>• `88+/88+` 全覆盖零盲区 |

---

## 七、AGPL / MIT 许可证合规隔离声明

为确保 OpenEditroom 持续保持 100% 纯净的 **MIT 开源许可**（并严格遵循 FFmpeg 9.1 动态链接 LGPL 2.1+ 义务），所有基于本调研报告推进的研发工作必须无条件遵守以下五条净室合规铁律：

1. **零源码复制红线**：`0xsline/OpenChatCut` 采用强传染性 **AGPL-3.0-or-later** 许可；OpenEditroom 任何贡献者与智能体严禁直接复制、翻译改写或粘贴 OpenChatCut 的 TypeScript/React/GLSL/SQL/JSON 源码。
2. **零资产搬运红线**：严禁搬运 OpenChatCut 仓库内的 `assets/templates/*.json`、`assets/agent/openchatcut-tool-schemas.json`、`src/agent/skills/*.md` 或其内置 Shader 源码；OpenEditroom 的 WGSL 特效/转场、字幕模板、剪辑 Skills 与动态图形模板须全部由零独立设计编写。
3. **仅吸收公开算法与产品交互概念**：本报告建议借鉴的算法（如单调栈最大空矩形、de Casteljau 立方贝塞尔细分、归一化互相关 NCC、两级音频互相关、RRF 融合排名、Seqlock/LRU/SSRF 固定 IP 校验）均属计算机科学通用公开原理与行业通行交互范式，落地时须完全依据数学定义与 OpenEditroom 自有 C++20/WGSL/React 架构从零净室实现。
4. **第三方模型与开源字体许可白名单**：后续引入的离线模型与内置字体须逐项核验原始上游宽松许可（仅放行 **MIT / Apache-2.0 / BSD / SIL OFL**，如上游 `silero-vad` MIT、`beat-this-onnx` MIT、`clap-htsat` Apache-2.0、`chinese-clip` Apache-2.0、`models.dev` 开源元数据、思源/得意黑等 OFL 字体），禁止从 AGPL 仓库二次转拷带额外约束的打包资产。
5. **可追溯文档审计**：本报告仅作为架构研究与产品需求输入留档，所有后续版本实现均保留完整独立设计文档、自研回归测试与 Git 原子提交历史，确保许可证边界清晰无争议。
