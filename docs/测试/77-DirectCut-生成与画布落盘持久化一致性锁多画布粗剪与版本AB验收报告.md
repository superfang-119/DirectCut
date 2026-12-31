# DirectCut 生成与画布落盘持久化、画布一致性锁、多画布、粗剪与版本 A/B 验收报告（77 号）

- 版本：`v2.12.0`（SSOT 工具数 **`151`**，hash 前缀 `709f80d8ab6c`，较上版新增 3 个工具）
- 作者：方知微 (Fang Zhiwei) (@superfang119)
- 测试环境：Windows x64、MSBuild 18.4（全程串行单 MSBuild、`-j 4`，未并行编译）、Electron 35.7.5（内置 Node 22.16）、FFmpeg 9.1（`libopenh264` 主编码 + `h264_nvenc` 自动回退）

## 1. 交付范围（对应 OpenTV 对比选型 1、2、3、5 + 素材页两处小修）

### 1.1 第 1 项：生成与画布状态实时落盘持久化 + 外部文件编辑同步

- `StudioMcpEngine` 新增工作区自动落盘与后台守护线程（`autosave_worker_loop`，成员线程 + 条件变量优雅停机 `join`，非游离 detached 线程）：文件位置 `<StudioWorkspace>/studio-autosave.dstudio`（`StudioWorkspace` 由 `DIRECTCUT_CACHE_DIR` 决定，隔离测试自动隔离，正式桌面使用本机常驻目录）。
- 写入采用 `save_studio_file`（内部 `write_file_atomic_utf8` 临时文件原子替换）并附带内部元数据 `__autosaveProjectPath` / `__autosaveSavedAtMs`（恢复时剥离，不污染用户工程字段）。触发时机包括：
  - 任何非只读 `call_tool` 成功返回后标记脏并唤醒条件变量（只读工具白名单不触发）；
  - 异步渲染任务完成回调 `on_render_job_completed` 追加新 Take 后立即标记脏并唤醒（**生成视频完成即落盘**）；
  - `load_project_snapshot`、工程显式新建/打开后同步落盘；析构前 `join` 工作线程并在仍有脏数据时做最后一次落盘。
- **启动自动恢复**：构造函数在非自测环境自动 `restore_autosave_snapshot()` 恢复镜头、参考资产、画布与锁定配置，并推高 `canvas.revision` 防止旧快照被前端当作最新缓存；`--selftest` 与 Studio 自测入口统一设置 `DIRECTCUT_STUDIO_DISABLE_AUTOSAVE_RESTORE=1` 保证自测跨进程零串扰，测试可用公开的 `restore_autosave_snapshot()` / `flush_autosave_now()` 做确定性验证。
- **外部编辑优先的 `fs.watch` 等价文件监听（mtime 轮询守护）**：后台每 500ms 检查磁盘文件 mtime 与上次自写 mtime；发现外部修改先解析 JSON（写入中解析失败安全跳过下轮重试），复核 mtime 稳定后再 `model_.reset` 重载进当前模型并递增 `canvas.revision`、清零待写脏标记。**本地写盘前同样校验磁盘 mtime 未被外部改动**，确保外部修改永远优先、不被后台快照覆盖。
- `get_studio_state` 新增 `autosave` 观测块（`path` / `lastSavedAtMs` / `lastExternalLoadAtMs` / `saveCount` / `externalLoadCount` / `dirty`）。

### 1.2 第 2 项：画布级 `consistencyLock` 全局一致性锁 + 画风/色板预设自动注入 + 角色固定音色

- 纯函数层（`studio_features.cpp` / `studio_features.hpp`）：`consistency_lock_presets()`（6 种画风预设 + 6 种色板预设，含中英标签与英文提示词）、`normalize_consistency_lock()`、`apply_consistency_lock_to_shot()`、`preview_consistency_lock()`。锁定配置存于 `project.extra_fields["consistencyLock"]`，随 `to_json(StudioProject)` 扁平序列化为 `project.consistencyLock` 并自动持久化。
- **生产路径真实注入**：`render_shot_draft` / `refine_shot`（在参数快照、`compute_shot_input_fingerprint`、lint、`prepare_shot_for_render` 与 `build_tela_render_args` 之前应用到局部镜头副本）、`batch_render_shots`（入队 `items` 构建时应用，结果返回 `consistencyAppliedCount`）、`generate_asset_image`（在构造参考绑定后应用到 `pseudo`）全部调用同一纯函数：
  - 自动拼接画风提示词、色板提示词、自定义 `stylePrompt` 与锁定角色资产的外观描述锚点（支持 `characterPrompts` 覆盖或取资产 `prompt`，超 220 字截断）；
  - `Ref2VA` 镜头自动将锁定角色参考资产合并进 `refs`（去重）；`t2i` 的 `ref2va`/`omniref` 参考类生图模型同样自动附带角色参考图；
  - `speaker` 命中 `voiceBindings`（支持大小写不敏感匹配）时写入 `lockedVoiceId` / `voiceId` 到镜头扩展字段；
  - 返回结果附带 `consistencyApplied` / `consistencyAppliedCount` 便于观测。
- 新 MCP 工具 **`manage_consistency_lock`**（`group: studio`）：`action` 支持 `get / set / clear / presets / preview`；`preview` 无需 GPU 即可返回精确 `effectivePrompt`、`refAssetIds`、`lockedVoiceId` 与注入布尔标记。
- UI：画布 `pages-bar` 右侧新增「一致性锁」控件（`CanvasConsistencyControl.tsx`，`createPortal` 弹层不被画布容器裁剪），支持开关、画风/色板预设下拉、附加画风提示词、角色参考多选胶囊、应用与清除，弹层按钮状态 `data-locked` 实时反映锁定状态。

### 1.3 第 3 项：画布节点 Take 版本胶囊与指定引擎 A/B 分支

- 画布 `shot` 节点在 `takes.length >= 2` 时新增直接可见的版本胶囊行（`canvas-take-pills-<nodeId>`、`canvas-take-pill` 带 `data-take-id` / `data-index` / `aria-pressed` 与 `.is-active`），点击直接调既有 `onSwitchActiveTake`（`manage_takes(action:'set_active')`）切换主用 Take；保留原 `‹ 1/N ›` 切换器兼容旧测试。
- 扩展既有 `mutate_canvas_graph` 的 `duplicateNodeIds` + `branchAb` 分支能力：新增可选参数 **`branchEngine`**（SSOT `inputSchema.properties.branchEngine` 已登记）。指定时复制出的新镜头设置 `video_engine` 为该引擎、标题追加 `[B]·<engine>`、画布节点 `data.videoEngine` 同步更新、`takes` 清空为独立 A/B 分支，参考图绑定与上游非 flow 连线完整复制（C++ 已有逻辑）。UI 节点操作行新增紧凑引擎下拉 `canvas-node-ab-engine-<nodeId>`（FastH3 / H3 FL2VA / Pi-H3 4-step / LightX2V），选中即创建对应引擎的 A/B 分支节点，默认向下偏移 `280px` 避免遮挡原节点。

### 1.4 第 5 项：一键快速粗剪样片（`stitch_rough_cut`）与多画布独立文档（`manage_canvas_documents`）

- 新 MCP 工具 **`stitch_rough_cut`**（`group: studio`，加入 `pure_studio_lockfree_tool_set` 在 FFmpeg 执行期间释放 MCP 外层锁，C++ 内部仅在读写模型快照时短暂持 `mu_`）：
  - 镜头选择支持显式 `shotIds`、`storyboard` 分镜顺序或 `canvas` 画布 `(y,x)` 位置顺序；默认取所有有 Take 的视频镜头 `resolved_take()`；
  - FFmpeg `scale + pad + setsar=1 + fps + setpts=PTS-STARTPTS + format=yuv420p` 标准化与 `concat` 拼接；源片无音轨时自动补等长 `anullsrc` 静音轨保证 concat 流数一致；所有音频统一 48kHz stereo `fltp` 并 `asetpts`；
  - BGM（`bgmPath` 或 `bgmAssetId`）经 `-stream_loop -1` 循环、`atrim` 到总时长并乘以 `bgmVolume`（默认 `0.25`），用 `amix=...:normalize=0` 与原声混音而不压低原声；
  - 根据镜头 `dialogue` 生成 UTF-8 `.srt` 文件（时间轴按成片真实探测时长累加）；**仅在有非空台词（`srtCueCount > 0`）时才作为输入并用 `mov_text` 封装进 mp4**（修复空 SRT 输入导致 `AVERROR_INVALIDDATA` 的边界缺陷），同时保留 `.srt` 旁挂文件；
  - 编码器优先 `libopenh264`，失败自动回退 `h264_nvenc`；结果自动注册为 `Scene` 类型 `StudioAsset`（`rough_cut` / `ai_generated` 标签）进入 `project.assets` 从而**在素材页立即可见**，并触发自动落盘；
  - UI：视频页工具栏新增「快速粗剪样片」按钮（`btn-video-rough-cut`）弹窗支持分镜/画布顺序、项目音频资产 BGM 选择、字幕开关、一键执行、结果内嵌播放器与「上时间线」按钮。
- 新 MCP 工具 **`manage_canvas_documents`**（`group: studio`）：`action` 支持 `list / create / switch / rename / duplicate / delete`。实现于 `StudioModel::canvas_documents_op`（带撤销栈快照与乐观 `revision` 递增）：活动文档始终驻留 `project.canvas`（所有既有画布工具/UI/连线/同步零改动兼容），非活动文档连同各自 `consistencyLock` 存于 `extra_fields.canvasDocuments.docs`；新建文档默认 `manual: true`，`get_canvas_graph` 对 `manual` 活动文档跳过自动项目实体填充以隔离不同画布。UI 在 `pages-bar` 提供文档下拉 `canvas-doc-select` 与 `+` 新建按钮 `btn-canvas-doc-create`。

### 1.5 顺带修复的两个素材页问题（源于抖动排查）

- **点击卡片高亮不更新**：`useStudioWorkspace.runAction` 对 `set_studio_ui` 原直接提前返回、不更新本地 `studioState.uiState`，现把返回的 `uiState`（或传入 `selectedAssetId`）合并进本地状态，参考资产点击高亮立即跟随。
- **「参考资产 ↔ 全部素材/剪辑媒体」切换跳变**：`AssetsStage` 改为两个子视图首次访问后**保活挂载**（非活动视图 `display:none`），切换不再卸载重建 `<img>/<video>` 缩略图、不丢滚动位置、不触发卡片尺寸突变。

## 2. 路由、SSOT 与代码生成

- 新增 3 个工具全部登记至 `schemas/mcp-tools.ssot.json`（`index` 149–151，`total: 151`），`mutate_canvas_graph` 增补 `branchEngine` 属性；执行 `node scripts/codegen-mcp-schema.mjs --write` 生成 `mcp_generated_catalog.hpp` 与 `mcpGeneratedCatalog.ts`（新 hash 前缀 `709f80d8ab6c`）。
- `McpEngine` Studio 路由集合 `studio_unique_tool_set()` 加入 3 个工具，`stitch_rough_cut` 加入 `pure_studio_lockfree_tool_set()`；独立 Studio 编目 `StudioMcpEngine::all_tool_schemas()` 同步补入 3 个工具（53 → **56**）。
- `mcp_schemas.cpp` 服务说明更新为 `151 MCP tools ... studio[46]`；`buildMcpAboutPayload` 默认 `toolCount` 同步改为 `151`。

## 3. 门禁与实测结果

### 3.1 原生 C++ 串行构建与自测

- 严格单 MSBuild 串行、`-j 4` 依次完成 `directcut-cli.exe`、`directcut_core.node`（`native/build-addon`）与 `directstudio-cli.exe` 构建，全部成功。
- `pnpm selftest`（`directcut-cli --selftest`）：**`357 passed, 0 failed` — `SELFTEST OK`**（基线 353 增至 357，新增 4 项真链路断言）：
  - `PARITY_CONSISTENCY_LOCK.auto_inject_prompt_refs_voice`：锁定提示词、角色 ref 参考图、说话人固定音色与批量 `dryRun` 注入计数全过；
  - `PARITY_CANVAS_DOCS.multi_doc_switch_and_ab_engine_branch`：新空文档不被 autoSync 污染（`blank=0`）、切回原画布节点数恢复（`restored=5`）、A/B 指定 `fasth3_omniref` 生效（`abEng=1`）；
  - `PARITY_ROUGH_CUT.ffmpeg_duck_srt_and_asset_bridge`：真 FFmpeg 拼接 `dur=4.92s`、`srtOk=1`、结果入资产库且 `delete_asset` 后磁盘 mp4 保留；
  - `PARITY_AUTOSAVE.cross_instance_restore_and_external_edit_reload`：跨实例 `flush/restore` 成功且外部写盘后另一实例工作线程自动重载（`extSeen=1, extCnt=2`）。
- `pnpm studio:selftest`：**`STUDIO SELFTEST OK (62/62 passed, 0 failed)`**（独立 Studio 工具编目 56 唯一性断言同步通过）。

### 3.2 SSOT / i18n / testid / 单测 / 构建 / MCP 探活

- `codegen-mcp-schema.mjs --check --strict-cpp`：**`total=151`、`mcp_schemas.cpp=151/151 (100% synced, ssot_full_driven=true)`**。
- `check-studio-i18n.mjs`：`studio/` 目录 **0 硬编码中文、0 功能 emoji**（77 个文件）。
- `check-testid-conflicts.mjs`：**1446 个唯一静态 testid、0 冲突**。
- `typecheck`：0 错误；前端 `build`：成功。
- 单测 `test:unit`：**`tests 267, pass 267, fail 0`（74 suites）**（`deliveryPack.test.ts` 与 `project.test.ts` 的 SSOT 工具计数断言更新为 151，`buildMcpAboutPayload` 默认值同步为 151）。
- `mcp:check`：`DIRECTCUT MCP CHECK PASS (151 tools, 5 groups, 9 resources, 14 aliases)`。

### 3.3 全量 HTTP MCP E2E（`mcp-e2e-selftest.mjs --full`）

- 总计 **`131 passed, 0 failed (42.96s)` — `MCP SELFTEST OK`**（128 项基线增至 131 项）。
- 硬门禁：**`MCP.100pct_all_151_tools_called_and_passed — called=151/151 missing=none`**；分组校验 `edit(61)/studio(46)/media(12)/export(8)/system(24)`、`gAllAliases=165`、compact Schema 均通过。
- 新增 3 项 HTTP 断言：
  - `PARITY_HTTP.manage_consistency_lock_presets_and_injection`：6+6 预设、提示词/参考图/固定音色注入全过；
  - `PARITY_HTTP.manage_canvas_documents_crud_and_restore`：CRUD 后文档数与活动文档完整还原（`orig=1 mid=2 end=1`）；
  - `PARITY_HTTP.stitch_rough_cut_bgm_srt_and_asset_library`：真实 HTTP MCP 粗剪输出 2.33s 带 BGM 与字幕 mp4 并入资产库。

### 3.4 专项 UI E2E（`--parity-only`）

- 汇总：**`1 passed, 0 failed (15.64s)` — `UI E2E SELFTEST OK`**（内部 7 项子断言全为 1）：
  - `canvasConsistencyLockUiApplyAndClear=1`
  - `canvasDocumentsUiCreateSwitch=1`（新空画布 0 节点、切回原画布节点恢复）
  - `canvasTakePillsAndAbEngineSelectUi=1`（点击 `#2` 版本胶囊主用 Take 立即切换且 `.is-active`；选引擎下拉后真实创建 `fasth3_omniref` 无 Take A/B 分支）
  - `assetsReferenceKeepMountedAndClickHighlight=1`（点击第二张卡片正确高亮；切走时参考面板 `display:none` 宽度为 0；切回后同一 DOM 节点 `__m38Keep` 标记保留且卡片矩形逐像素一致）
  - `videoRoughCutModalRealStitchUi=1`（弹窗一键粗剪出 5.17s 可播放 mp4 并自动入素材库）
  - `studioAutosaveRestartRestoreAndExternalSync=1`（真实 Electron 完全关闭并用同一 `DIRECTCUT_CACHE_DIR` 重开新进程后，之前未手动保存的镜头与参考资产全部恢复（`restoredShots=3, restoredAssets=5`）；随后从 Node 外部直接改写 `.dstudio` 自动快照 JSON，10 秒内被运行中引擎自动重载（`extReloaded=true`））
  - `parityRuntimeZeroConsoleErrors=1(errs=0)`
- 截图（已目视核验）：`outputs/canvas_consistency_takes_parity_m38.png`、`outputs/video_rough_cut_result_m38.png`。

### 3.5 完整 UI 套件（含 M38 注册项与全量 M01–M38 / UI.01–23 回归）

- 两次完整运行（注册 61 项断言：`UI.01–23` 与 `M01–M38` 及合并项）结果均为：**`58 passed, 3 failed (359.29s / 364.36s)`**。新增 **`M38_opentv_parity_consistency_docs_takes_roughcut_autosave` 在两次完整套件流程内均 PASS**（内部 7 项子断言全为 1，含真跨进程重启恢复与磁盘外部修改实时同步）。
- **通过的关键回归与门禁项**：`M08`（英文 `enLeaks=0`，含新画布控件）、`M09`（四主题对比度 `invisible=0`，含新节点胶囊与引擎下拉）、`M12`（1280×800 `compose/assets/image/video` 等全部 `ov=0` 零重叠）、`M14`（`accentOk=true`）、`M26`（9 主页面精确顺序）、`M27`（统一素材库与参考资产切换全过，含保活挂载改动）、`M32`、`M35`、`M36`、`M37`、`M38`、`UI.11`（`exceptions=0 consoleErrors=0`）均 PASS。
- **失败项如实说明（未放宽任何断言）**：
  1. `M15`：与报告 70–76 基线一致的既有画布节点拟合/选择波动（本轮表现为非致命断言失败 `fitAll=false / fitSelection=false`），未改其断言。
  2. `M33`（右键粘贴）与 `M34`（原生位图粘贴）：这两轮均失败于**系统剪贴板写入后读回为空**（M33 日志 `written=true readText returned empty`、`clipboard:""`；M34 `nativeBitmap=false`）。对比 21:35 那轮（同一套 M33/M34 代码）两者均 PASS。为确认是否为机器环境原因，用**完全不加载任何 DirectCut 代码的裸 Electron 35 最小进程**直接调用 `clipboard.writeText(...)` + `clipboard.readText()`：连续 5 次 `immediate=""` 且 `after300ms=""`，任意字符串（含普通英文长句）写入后 `clipboard.availableFormats()` 立即返回 `[]`。证实当前 Windows 会话的系统剪贴板正被外部进程/安全输入保护软件（机器上运行有 `PBCCRCPassGuardXInput(Service)` 等 `PassGuard` 输入保护组件）实时清空/拦截，属外部环境状态，与本次改动无关；未改动任何剪贴板代码，也未强停用户银行安全进程。
