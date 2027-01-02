# DirectCut 项目级工程与验收铁律（Workspace Rules）

凡在本仓库（**`DirectCut`**，原 OpenEditroom，已于 **`v2.0.0`** 将兄弟项目 `DirectStudio` 深度合并为单应用，于 **`v2.1.0`** 吸纳双轨算力网关、跨集剧集资产圣经与 24 套模板 Remix，于 **`v2.2.0`** 落地多 Agent 剧组指挥舱、单卡 GPU 串行锁与导演批注闭环，于 **`v2.3.0`** 落地时间轴原地生成、静默清洗与 6 维排分器、Spend Desk 预算熔断与本地 ETA 预测，并于 **`v2.4.0`** 落地 2D 俯视走位与 12 套经典场记机位覆盖、Overnight Batch Hunt 夜间挂机选片与晨报、跨模型色彩中值拉齐 / BGM 小节对齐循环 / FCP7·EDL·ZIP 交换导出、`#141 build_website_sizzle` 与 5 套算力预设，远端仓库 `https://github.com/superfang-119/DirectCut`）进行任何功能开发、Bug 修复、AI 制片/剪辑/渲染/音频修改或桌面端改版，必须严格遵守以下交付门禁：

## 1. 单应用形态与合规红线（`v2.4.0`）
- **唯一单应用架构**：全仓以 `apps/desktop`（`@directcut/desktop`）为唯一桌面端，提供 **9 个一级任务页面**（首页 / 素材 / 创作 / 图片 / 视频 / 剪辑 / 音乐 / 声音 / 交付，`Ctrl+1–9` 依次对应首页/素材/创作/制片/剪辑/交付/音乐/声音/图片（按快捷键编号，不按导航位置）、`Alt+0` 切视频页，`Ctrl+0` 保留给无限画布全部适应；含 `produce` 分镜制片台等子模式，默认进入「首页」启动台；支持「仅剪辑模式」仅显示首页/剪辑/交付且冷启动零 Tela 探测）。
- **严禁捆绑 Tela 与大模型权重**：安装包与源码仓库**绝对不得包含** `tela.exe`（`BUSL-1.1`）、`videoeditor.dll`、`tela_w4a4` DLL 或任何 `.safetensors`/`.onnx`/`.bin` 大模型权重文件，由内置 `TelaEngineManager` 在用户明示确认许可后直接从官方或自选镜像源按需下载至用户本机目录，或零拷贝接管本机已有目录。源码中（测试样例除外）**零硬编码本机盘符绝对路径**。
- **对外合规脱敏**：任何对外 README、文档、界面文案、代码注释与发版说明严禁露出非本地商业云服务名称；作者统一署名 `方知微 (Fang Zhiwei) (@superfang119)`。
- **禁止巨型文件与模块化拆分铁律**：
  - **新增源码硬上限**：前端源码与样式文件（`apps/desktop/src/**/*.{ts,tsx,css}`）单文件 **≤ 800 行**（推荐 300–600 行）；C++20 原生源码与着色器（`native/**/*.{cpp,hpp,h,c,wgsl}`）单文件 **≤ 1,000 行**；自动化/验证脚本与测试文件（`scripts/**/*.{mjs,js}`、`*.test.ts`）单文件 **≤ 800 行**。新功能必须按职责拆分为独立模块、子组件、Hook、样式分片与独立测试文件，禁止把多职责逻辑堆进同一文件。
  - **存量巨型文件“只减不增”棘轮红线**：对历史已超上限的单体文件（如 `native/cli/src/main.cpp`、`scripts/ui-e2e-selftest.mjs`、`scripts/mcp-e2e-selftest.mjs`、`apps/desktop/src/renderer/src/App.tsx`、`apps/desktop/src/main/index.ts`、`theme.css` 等），**严禁借口存量庞大继续堆砌代码**；凡新增功能、IPC、视图或回归用例，必须抽离至独立子模块/子测试文件，仅在原入口保留轻量薄装配，推动存量只减不增。
  - **豁免范围**：自动代码生成物（`mcpGeneratedCatalog.ts`、`mcp_generated_catalog.hpp`、`mcp_schemas.cpp`、`history_film_example.hpp`）、静态 Schema / 纯数据目录文件（`schemas/*.json`、`telaShowcaseCatalog.ts`）及锁文件豁免行数上限。

## 2. 变更范围专项验收与发版全量门禁
每次开发或修改完功能后，**默认只运行与改动相关的专项测试，通过后即可交付；仅在用户明确要求或发版前运行以下全套自测。不得仅为例行开发盲目执行全量回归。**
1. **SSOT 与前端静态门禁**：
   - `node scripts/codegen-mcp-schema.mjs --check --strict-cpp`：要求 `schemas/mcp-tools.ssot.json` 与 C++/TS 生成物 **154/154** 100% 同步（`ssot_full_driven=true`）；
   - `node scripts/codegen-history-example.mjs --check`：要求历史制片六场景共享 JSON 与活动原生构建目录的 `history_film_example.hpp` 同步；
   - `node scripts/check-studio-i18n.mjs`：要求 `apps/desktop/src/renderer/src/studio/` 下 **0 硬编码中文、0 功能 emoji**；
   - `node scripts/check-testid-conflicts.mjs`：要求全量 `data-testid` **0 冲突**；
   - `node scripts/check-file-size.mjs`：要求新增源码不超行数上限（前端/样式/脚本/测试 `≤ 800` 行，C++/WGSL `≤ 1,000` 行）且存量巨型文件相对 `scripts/file-size-ratchet.json` **0 膨胀**。
2. **C++20 原生自测**（改动 `native/` 时按范围执行，发版前全量执行）：
   - 串行编译 CLI（`directcut-cli.exe`）与唯一 Node-API 插件（`directcut_core.node`）（`-j 4`，绝不并行跑两个 MSBuild；若 `directcut_core.node` 或 DLL 被用户桌面窗口锁定，用 NTFS 热改名替换，**严禁强杀用户已打开的桌面窗口**）；
   - 运行 `pnpm selftest`（`directcut-cli.exe --selftest`），要求 **0 failed (`SELFTEST OK`，最新全量基线 `505/505`)**；改动制片底层引擎时同步运行 `pnpm studio:selftest`（`95/95`）；涉及色彩/编解码或 4K60+ 性能改动时同步运行 `pnpm format-check`（色卡与 H.264/HEVC 16:9 & 9:16 + 10-bit HLG/PQ 往返）与 `pnpm bench`（4K60+ WGSL 合成、双槽 Staging Ring、常驻纹理缓存与倒放基准）。
3. **前端单测、类型检查与构建**（按改动范围选择相关测试，发版前全量执行）：
   - 运行 `pnpm test:unit && pnpm typecheck && pnpm build`（`@directcut/desktop`，最新基线 `398/398` 单测）零错误通过；改动图标、资源目录或发版流程时同步运行 `node scripts/make-icon.mjs --check` 与 `pnpm release:dry-run`（断言输出 `v3.0.0`、`DRY-RUN OK`，且不包含 Tela 二进制与模型权重）。
4. **真实 MCP 与 CDP 点击级 UI 验收（按变更范围选择相关流程；发版或用户明确要求时执行全量，不得仅凭单测或编译通过宣告完成！）**：
   - **Stdio 协议探活**：运行 **`pnpm mcp:check`**，必须通过 **`154 tools, 5 groups, 9 resources, 14 aliases`** 校验；
   - **全量 HTTP MCP E2E**：常规变动运行 **`pnpm test:mcp`**，涉及编码/渲染/合成/导出格式变更运行 **`pnpm test:mcp:full`**（自动拉起隔离临时端口与子进程的最新版 DirectCut Electron 实例，经统一端口 `:47920/mcp` 校验 **154/154 统一工具**、5 大分组 `edit(62)/studio(47)/media(13)/export(8)/system(24)`、9 Resources、14 个兼容别名、`?compact=1` Schema 瘦身、`apply_timeline_blueprint` 单次声明式全轨蓝图与同源导出、`align_script_to_audio` 剧本强对齐与头尾去静音、`sound_library(place_batch)` 44 音效与 `bgm_duck_db` 自动压限、`manage_delivery_pack(generate_covers/generate_flashcard)`、`verify_export_qa` 声学头尾/字幕越界/8 格联系表、过期 Session 自动续期、`.dcut` v2 / `.room` / `.dstudio` / 剪映加密草稿无损往返，强制通过 `MCP.100pct_all_154_tools_called_and_passed` [`called=154/154 missing=none`]，结束后自动回收临时进程）；
   - **CDP 点击级 UI 自动化**：涉及桌面界面布局、九页面任务壳层（含历史阶段子模式）、主题、多语言、弹窗或交互路径改动时运行 **`pnpm test:ui`**（纯 Node 22 零依赖真实 Electron CDP 点击级 UI 自动化，v2.4.0 涵盖 `UI.01–23` + `M01–19` 合并、创作画布 `v2.5`、算力网关、剧集圣经、27 套模板、多 Agent 剧组指挥舱、时间轴原地生成弹窗、Website Sizzle、2D 走位面板、夜间挂机选片弹窗与 FCP7/EDL/ZIP 导出，强制要求 `exceptions=0, consoleErrors=0` 与四主题对比度、1280×800 零溢出及真实像素渲染核验；历史全绿基线 `71/71`，M15、角色一致性、字幕工作台、逐词字幕、内容库与剪映导入专项各 `1/1`；v3.0.0 发版复验为 `71/71`（410.50 秒），UI.01 GPU 实时指标、UI.02 Tela 折叠分区、M13 对比缩放、M32／M33／M34／M36／M44／M46／M48 及零控制台错误全部通过，详见 [测试 95](docs/测试/95-DirectCut-画布5.0模型与Tela设置优化验收报告.md) 与 [测试 96](docs/测试/96-DirectCut-超分对比缩放与GPU实时状态栏优化验收报告.md)）。

## 3. 100% AI 可控、三格式兼容与回归沉淀原则
- **新增任何用户可见功能或编辑/制片能力**，必须先登记至唯一真源 `schemas/mcp-tools.ssot.json`，通过 `node scripts/codegen-mcp-schema.mjs --write` 同步生成 C++/TS 编目，并在 `scripts/mcp-e2e-selftest.mjs` 与 `directcut-cli --selftest` 中补充对应自动化回归断言，确保软件始终保持 100% 全功能可由智能体控制。
- **画布 CLI 图片工作流**：`manage_providers(action='canvas_cli')` 提供状态、模型、画布、图片节点、任务恢复与下载操作；`generate_asset_image(model='canvas_cli')` 复用图片资产路由。图片页提供对应模型卡与默认 2K 档位。CLI 使用无 shell 参数调用，dry-run 零副作用，真实运行须显式积分授权；下载后复用 `import_asset` 入库，敏感凭据不持久化。200 积分上限真实测试已成功生成并入库 1 张 2K 图片，资源缺失时按原 `submitId` 恢复，不重复生成。验收见 `docs/测试/94-DirectCut-画布CLI接入验收报告.md`。
- **画布 5.0 模型与 Tela 设置分区**：图片页提供 `canvas_cli_5_0_pro` / `canvas_cli_5_0_lite` 独立模型卡，统一映射到 CLI 规范模型 ID，默认 2K 并开放 4K；三个画布 CLI 预设全部豁免本地 GPU 串行锁，本地模型继续加锁。Tela 安装选项、版本详情、模型预设、能力表、自定义导入、存储高级项与网络配置使用共享折叠组件，下载队列保持可见。验收见 `docs/测试/95-DirectCut-画布5.0模型与Tela设置优化验收报告.md`。
- **图片页参数分区与输出摘要**：图片页左栏使用“模型”和“画面设置”页签，控件保持挂载并仅切换可见状态，底部始终显示当前模型、宽高、画幅和 MP。专项使用 `node scripts/ui-e2e-selftest.mjs --image-only`，验收见 `docs/测试/97-DirectCut-图片页参数分区与输出摘要优化验收报告.md`。
- **引擎与模型配置归并**：Tela 子页统一为“引擎配置”“模型与权重”“下载与存储”“算力网关”；VoxCPM2、IndexTTS 与 YuE2 配置从存储页移至引擎页，本地 ONNX 模型在模型页集中进入，存储页只保留目录与下载。专项使用 `node scripts/ui-e2e-selftest.mjs --settings-only`，验收见 `docs/测试/98-DirectCut-引擎与模型配置归并优化验收报告.md`。
- **超分对比缩放与 GPU 实时状态栏**：`MediaViewer` 与 `StudioPrecisionPlayer` 支持 50%–400% 同步缩放、Ctrl＋滚轮和 100% 复位，采用合成层缩放与异步解码。主进程通过 `nvidia-smi` 周期采样，底部栏显示 GPU 计算利用率与显存已用／总量，`get_telemetry` 返回同源 `gpu_live`；无 NVIDIA 环境使用既有硬件状态回退。验收见 `docs/测试/96-DirectCut-超分对比缩放与GPU实时状态栏优化验收报告.md`。
- **画布一致性锁、多画布文档、快速粗剪与自动落盘**：`manage_consistency_lock`（画布级 `consistencyLock` 自动注入生图/单镜与批量渲染）、`manage_canvas_documents`（独立多画布文档持久化）、`stitch_rough_cut`（FFmpeg 快速粗剪 + BGM duck 0.25 循环 + SRT 封装并入素材库）与 `StudioMcpEngine` 工作区自动落盘（`<StudioWorkspace>/studio-autosave.dstudio`，外部修改自动重载）均已登记入 SSOT；Tela 为全局配置，图片与视频页共用并通过 `'tela:config-changed'` 广播同步。
- **Tela 引擎、驱动变体与模型驻留**：默认/最低支持 `Tela v0.6.1`（`cu134` 优先，驱动 ≥R580 推荐；`cu128` 兼容 R570+），`manage_engine` 按驱动推荐并返回 `cudaRecommendation`。`manage_tela_workers` 支持 `set_residency`（`keep_resident` / `idle_timeout` / `unload_after_each` / `off`）与 `modelResidency` 全局 `tela.json` 持久化；`generate_asset_image`、`render_shot_draft`、`refine_shot`、`batch_render_shots` 支持单次 `residencyMode` 覆盖与 `servedVia` 驻留命中返回；`render_shot_draft` / `refine_shot` 支持 DC-F18 无损潜空间链（`saveLatent` 母版、`stopAfterStep` 早停预览与 `resumeFromLatent` / `resumeStep` 断点续跑、`extendFromPath` / `extendFrames` / `extendPosition` 无损续接、`prefixNoiseAug`、`stitchLatents` / `stitchOverlaps` / `stitchOutputPath` 多段潜空间 `tela decode` 单趟拼接）。
- **视频人物替换与 Tela 模型解析**：视频页提供 `mode-video-swap` 独立 Tab，复用 `add_shot` / `bind_shot_refs` / `render_shot_draft` 调用 Viggle-Remake Swap，强制源视频与目标人物图，支持量化、默认不钉帧（可选 `--pins`）、像素预算、模型管理、历史恢复与素材入库。普通 H3 与 Viggle 分别传递匹配的 NVFP4／INT8 文本编码器，兼容 `registeredFiles` 和嵌套 `text_encoders/H3`。
- **Tela 全量演示案例库**：`case_library` 支持 `source='tela'` 与 `variant_id`，内置 31 组、194 个输出变体；`apps/desktop/src/shared/telaShowcaseCatalog.ts` 为唯一目录，首页与案例库均可选择变体。原成品按需下载至 `TelaShowcaseCache`，只导入 Studio 素材库并在图片／视频／超分工作台显示或播放，不修改当前剪辑工程或时间线；仅允许指定数据集与 Hugging Face 下载域，限制重定向、512 MB 和媒体类型，不捆绑大体积成品或模型权重。UI 回归覆盖 M44 图片与 M45 视频独立预览。
- **真实逐词字幕、内容库与剪映导入**：`CaptionOverride.words` 保存真实逐词时间及可选局部颜色／字重／字号倍率，旧字幕继续使用等时插值；`set_captions` 支持 `style_words` 和 31 套原生／桌面同步预设。`open_project` 支持剪映明文草稿目录与 `draft_content.json` / `draft_info.json`、`dryRun` 和降级报告；正式导入后工程路径为空，源 JSON 只读，最近工程可重新导入。详见 `docs/测试/82-DirectCut-逐词字幕内容库与剪映工程兼容验收报告.md`。
- **本地 Editor 插件 API**：`resources/fx-packages/*/editor-plugin.json` 采用 `apiVersion=1` 本地配置，`manage_fx_packages` 提供 `editor_api` / `inspect` / `apply`，白名单 `set_captions(captions.write)`、`manage_keyframes(timeline.write)`、`manage_fx_packages(effects.write)`；dry-run 不改工程，真实调用沿用目标工具历史与撤销。MCP HTTP 仅提供 `/mcp`，`/editor` 等静态路径返回 404；UI 回归 M43 验证桌面无 Web 工作台入口。
- **工程格式与环境变量向后兼容**：必须 100% 保持对统一单文件 `.dcut` v2 容器、标准 `.room` 与历史 `.dstudio`/`.dstudio.zip` 工程格式的双向无损兼容（打开旧 `.dstudio` 时导入本机配置并在保存时剥离遗留本机绝对路径）；新增环境变量统一以 `DIRECTCUT_*` 为主并按需向下兼容 `DIRECTSTUDIO_*` / `OPENEDITROOM_*`。
- **单进程懒加载与同步守卫**：`McpEngine` 内部 `StudioMcpEngine` 与主进程 `TelaEngineManager` 必须保持严格懒初始化，禁止拖慢冷启动或在仅剪辑模式下探测 Tela；涉及 React 桌面状态与 C++ 原生引擎同步时，坚守 `localSyncSeqRef / syncedSeqRef` 单调版本守卫，禁止把滞后的 Renderer 快照倒灌回 `McpEngine`。
- **P0 可靠创作门禁（DC-F30）**：首帧／尾帧／图片引用必须真实可解码且为图片，动作源必须为带画面的视频；画布审计、统一 MCP 引擎门禁、本地／远程渲染与 DC-F18 分支共用引用校验，失败在生成调用前返回 `REFERENCE_IMAGE_REQUIRED` / `REFERENCE_VIDEO_REQUIRED`。运行预检使用同一原生图与镜头快照，ETA 按真实镜头串行求和并排除跳过、复用、未修复阻塞及原生审计错误镜头；导出矩阵分别检查音视频起始差与时长差且不超过一帧；自动保存与 Recovery 失败必须显示真实原因并保留 dirty，成功后才清除对应版本，重复错误按文件和归一化原因限频。

- **历史制片与 DirectCut 原生能力复用（DC-F31）**：`manage_history_film` 统一史实 Bible、60–600 秒排期与真实视频 Take 审批，禁止伪造批准或缺少实际转写；静帧补偿实际镜头时长。正式音乐路径复用 `MusicStudioManager.createSong` 与 DirectCut 引擎预设，未配置时使用内置 PCM 兜底并返回 `fallbackReason`；转写复用 `transcribe_media`，配音口型复用 `synthesize_voiceover` 与 `apply_lip_sync`，镜头字幕上时间线复用 `studio_shots_to_timeline`，粗剪与 BGM 闪避复用 `stitch_rough_cut`。`historyMusic` 持久化真实 PCM16／48kHz／双声道 WAV 与引擎元数据。验收见 `docs/测试/87-DirectCut-历史制片工作流与地域程序化配乐验收报告.md`，基线为原生 `381/381`、制片 `93/93`、前端 `325/325`、HTTP `143/143`、完整 UI `71/71`。
- **生产一线批量剪辑与双语动画工作流六大能力（`DC-F33` ～ `DC-F38` · 154 工具）**：
  - **`#153 apply_timeline_blueprint` + 独立双语样式与中文路径托管（`DC-F33`）**：单次原子建构多轨时间轴、原生独立 `bilingual_style`（字体/字号/描边/阴影/`MarginV`/淡入淡出）或外部 `ass_path`、同源直出 MP4 与 `.dcut`/`.room`；`ScopedAsciiFilterStaging` 在 `ffmpeg_filter` / `libass` 底层自动暂存 Windows 非 ASCII/冒号路径并 RAII 清理。
  - **`#154 align_script_to_audio`（`DC-F34`）**：已知标准中英台词 48kHz RMS/VAD（+ 可选环回 Qwen3-ForcedAligner）强对齐、锁定原文不跨意群断行并写入可编辑双语字幕轨，支持 `auto_trim_edges` 帧级头尾去静音与自动拼紧。
  - **动画喜剧拟声包 + 批量落点 + 原生自动 Ducking（`DC-F35`）**：`sound_library` 扩展至 44 首（新增 14 款 CC0 程序化 48kHz 喜剧拟声 `category="comedy_sfx"`）并新增 `action="place_batch"` 批量落 `A3` 轨；`export` / `apply_timeline_blueprint` 直通 `bgm_duck_db` 自动绑定原生 `Track.duck_under` 侧链压限。
  - **避脸爆款三比例封面与 `1440×1440` 评论区闪卡（`DC-F36`）**：`manage_delivery_pack(generate_covers)` 自动隐藏时间轴字幕、YuNet/肤色自动避脸定位并支持 `cover_style="viral_gradient"` + `cover_subtitle_en`；新增 `action="generate_flashcard"`（`1x4` / `2x2`）生成 `1440×1440` 双语跟读闪卡 PNG。
  - **MCP 会话无感续期与统一 `assets` Schema（`DC-F37`）**：`mcp_transport.cpp` 与 `mcpSessionRecovery.ts` 对环回过期/无 `Mcp-Session-Id` 透明续期自动签发；`import_media` 与 `list_media(envelope=true)` 统一提供 `assets` 键并 100% 兼容旧格式。
  - **导出 QA 头尾声学红线、字幕越界审计与 8 格联系表（`DC-F38`）**：`verify_export_qa` 增补 `opening_silence_ms` / `max_opening_silence_ms`、`tail_clip_check`、`caption_bounds_audit` 及 `include_caption_midpoint_sheet`（按时间排序 `4×2` 8 格高清 QA 联系表 PNG）。验收见 `docs/测试/107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md`（原生 `505/505`、前端 `398/398`、HTTP `155/155 [154/154]`）。

## 4. 文档分类与原子推送规范
- 项目文档严格按 `docs/{需求,计划,模块设计,测试,总结,培训}/` 分类归档并同步维护对应 `INDEX.md`（保证全库 0 死链、0 孤儿文档）。
- 每完成一个子任务并通过全部自测后，按用户要求做原子提交（仅在用户明确指示时推送至 `origin/main`；Windows 环境下如遇 GitHub CLI 凭据路径含空格，使用 `-c "credential.https://github.com.helper=" -c 'credential.https://github.com.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential'`）。
