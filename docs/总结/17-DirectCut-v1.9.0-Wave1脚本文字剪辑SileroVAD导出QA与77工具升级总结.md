# `DirectCut v1.9.0`（Wave 1）脚本文字剪辑、Silero-VAD、导出 QA 与 77 工具升级总结

> **版本里程碑**：`DirectCut v1.9.0`（Wave 1 · 100% MIT 净室独立实现）
> **完成日期**：2026-12-08
> **核心主题**：落地《OpenChatCut 全量源码深度分析与净室路线图》Wave 1 全部高 ROI 能力——① **快赢安全与 6 客户端原子接入** + ② **Magic AI 视觉闭环与长任务防幻觉架构** + ③ **`timeline.md` 声明式脚本 & 逐词真音画双轨剪辑（`#73`/`#74`）** + ④ **Silero-VAD ONNX 第 8 模型** + ⑤ **导出成片自动 QA（`#75`）& Contact Sheet 拼图看帧（`#76`）** + ⑥ **双端共享版本快照（`#77`）与手感/防损精修**，推动全软件 MCP 从 `72` 扩展至 **`77/77`（双模式 100% 强制覆盖）**。
> **质量闭环**：三方物理隔离并行开发（**72 业务/测试文件，含 14 新建**）→ `@auditor` 两轮逐行审查与 `@verifier` 真机多轮压测共拦截并闭环清零 **17 项真 Bug**（UI 9 项 + Native 7 项 + 音频轨道序确定性 1 项）→ 全部 **9 大双轨门禁（连续 3/3 轮 `242/242` selftest、`43/43` 单测、`74/74` & `77/77` 双模式 `called=77/77`、`10/10` CDP UI E2E）+ 6 张原图视觉终审**全绿通过。

---

## 一、`v1.9.0` 共享接口与双端磁盘契约

1. **版本与工具总数全线对齐**：根 `package.json`、`apps/desktop/package.json`、`native/CMakeLists.txt`、`mcp_engine.cpp`、`addon.cpp` 全线升级 `"1.9.0"`；`mcp_schemas.cpp` `instructions()` 同步升级为 `(77 MCP tools)`。
2. **新增 5 个高内聚 MCP 工具（`#73–#77`，总工具数精确 `77`）**：
   - **`#73 script_edit`**（`action: "read" \| "plan" \| "apply"`）：导出/规划/原子应用无帧号 `timeline.md`（`[cN]`/`[sN]`/`[silence=Xs]` + djb2 `script_stamp` 乐观锁 + 原词指纹防 LLM 篡改台词，兼容删除行与 `~~删词~~`），**真切视频 + 联动 `link_id` 音频双轨**并支持单步 Undo；
   - **`#74 transcript_edit`**（`action: "get_words" \| "delete_words" \| "clean_fillers" \| "compress_silences"`）：词级查看、删词、EN/ZH 口癖清理与 4 模式静音压缩（`tight`/`natural`/`broadcast`/`custom` + 双向呼吸气口 `cut_pad_sec`），共享 `ripple_cut_linked_ranges()` 实现真音画双轨联动切分；
   - **`#75 verify_export_qa`**：原生 FFmpeg + BS.1770-4 单趟扫描黑帧、静帧、静音段、真峰值削波（`> -0.3 dBTP`）、封装参数偏差与 5% 安全区字幕贴边，输出 `score (0..100)`、`passed`、`metrics`、`issues` 与可选切点前后双栏对比 JPEG；
   - **`#76 view_contact_sheet`**：支持 `timeline`（GPU 真合成）与 `asset`，渲染单张带 `[1] 0.00s` 清晰角标的网格拼图 JPEG 并返回标准 MCP `image` 内容块 + 每格元数据；
   - **`#77 manage_versions`**（`action: "list" \| "save" \| "restore" \| "delete"`）：C++ 与 Electron 字节级共享 `<ai_cache_root>/Versions/<projectKey>/index.json` + `<id>.room`（FNV-1a64 键、手动永不淘汰、自动里程碑滚动上限 30 份并按 SHA-256 去重、`restore` 前自动保存备份、Draft 沙箱拦截与 `../` 路径穿越防线）。
3. **既有工具无破坏扩展与安全加固**：
   - **`#66 model_manager`**：双端字节级同步纳入第 8 款内置模型 **`silero-vad`**（`kind: "vad_onnx"`, `filename: "silero_vad.onnx"`, `repo: "onnx-community/silero-vad"`, `repoFile: "resolve/main/onnx/model.onnx"`, `approxBytes: 2300000`, `active.vad_onnx` 槽位）；
   - **`#4 download_media`**：移除 `curl -L`，改为最多 5 跳手动重定向循环，每跳 `getaddrinfo` 逐 IP 封杀私网/回环/链路本地/云元数据/多播/CGNAT IP + `--resolve` 钉 IP + `--proto =https`（禁降级 HTTP）+ 分阶段超时 + 报错路径脱敏（测试态仅 `DIRECTCUT_ALLOW_LOCAL_DOWNLOAD=1` 放行回环）；
   - **`#59 get_scopes`**：补齐暗/中/亮三段 `tonal_casts`（`warm_cool`/`green_magenta`/`pixel_pct`）+ 12 命名 `hue_distribution` + LLM 一句话色彩摘要；
   - **`#3 import_media`** & `addon.cpp`：探测并输出 `is_vfr`/`vfr_ratio`/`vfr_note`；`TranscriptWord` 新增可选 `speaker` 字段；`#54 set_ui_state` `modal` 新增 `"versions"` 与 `"transcript"`。

---

## 二、六大核心专题双端落地明细

### 2.1 AI 闭环加固与 6 客户端一键原子接入
- **KV Prefix Cache 修复 + Claude CLI 纵深沙箱 + 流式 Idle 看门狗**（新建 `apps/desktop/src/shared/magicLoopHelpers.ts`，联动 `magicOrchestrator.ts`）：
  - 固定系统剪辑规范 `STATIC_EDITOR_SYSTEM_PREFIX` 严格置顶，动态工作区上下文与 `User Request` 置尾，消除多轮缓存击穿；
  - Claude CLI 显式 `--disallowedTools Bash Read Edit Write Glob Grep WebFetch WebSearch Task Agent mcp__directcut-builtin__export mcp__directcut-builtin__save_project`；
  - 90s 流式 Idle 超时配合 `countClaudeStreamToolDelta` 精确跟踪并发 `tool_use`/`tool_result` 计数，活跃工具期挂起防误杀（15m 硬上限）。
- **多模态看帧 + 视觉副模型旁路 + 三层 Context Compaction + 自治验收闭环**：
  - 提取 `get_frame`/`look_at_media`/`view_contact_sheet` 的 MCP `image` 块直传视觉模型，纯文本主模型配置 `visionModel`/`visionBaseUrl` 时自动旁路转译视觉证据；
  - 旧工具结果机械微压单行 stub + 正则强补未覆盖 UUID/短 ID/媒体路径防幻觉 + 超大输出剥离密钥落盘 `<userData>/Magic/artifacts/<id>.txt`；
  - 自治验收状态机检测写后未核验即收尾时自动注入看帧/体检核验提示。
- **6 家 AI 客户端一键原子接入**（新建 `agentConfigHelpers.ts`，升级 `agentConnect.ts`）：覆盖 Claude Code / Codex / Claude Desktop / **Cursor / Antigravity / Windsurf**，全量 `.tmp + rename` 原子写入并清理旧 `openeditroom` 残留。

### 2.2 文字驱动剪辑与 `timeline.md` 声明式脚本（真音画双轨联动）
- **C++20 引擎**（新建 `native/ai/include/directcut/script_edit.hpp`、`native/ai/src/script_transcript_edit.cpp`）：实现无帧号 `timeline.md` 序列化/解析/校验、词级删除、EN/ZH 口癖清理、4 模式静音压缩（双向钳制 `keep_before/keep_after` 确保 0.06s 短中文口癖 100% 切除且不侵占邻词）、整组 `group_has_locked_track` 判锁防 A/V 撕裂及 `ripple_cut_linked_ranges()` 同步真切视频 + 联动音频双轨。
- **桌面双视图面板**（新建 `TranscriptEditorPanel.tsx`）：顶栏 `top-bar-transcript` 直达，支持「逐词文字剪辑」（说话人标色、单选/Shift 连选、口癖清、3 档静音压缩、可调气口 `cutPad`、一键转写）与「`timeline.md` 脚本」（读→改→`Plan` 预览→原子应用）一键切换。

### 2.3 Silero-VAD ONNX 真推理与 8 模型注册表
- `onnx_runtime_runner.cpp` 净室实现混合 Float32/Int64 输入的 `run_silero_vad_onnx()`（支持 Silero v5 动态 context 拼接与 `state[2,1,128]` 及 v4 `h/c[2,1,64]`，按名称匹配输出张量，无模型/异常零崩溃降级 `energy_fallback`），同步接入 `silence_cutter.cpp` 与 `media_intelligence.cpp` Pre-Whisper 人声门禁（仅在真跑 VAD 或峰值 `< -50 dBFS` 时跳过，不误杀轻声旁白）。

### 2.4 导出成片自动 QA（`#75`）与 Contact Sheet 网格看帧（`#76`）
- 新建 `native/media/src/export_qa.cpp`（5 个 RAII guard 托管全部 FFmpeg 句柄，支持帧尺寸/格式变化重建 `sws` 与时间基线校准）与 `native/mcp/src/mcp_tools_v190.cpp`；`ExportModal.tsx` 导出完成后支持一键运行 `verify_export_qa` 呈现评分、问题清单与切点双栏对比图。

### 2.5 双端共享版本快照（`#77`）、AI 提案逐项勾选与整会话回滚
- 新建 `versionStoreHelpers.ts`、`versionStore.ts`、`VersionHistoryModal.tsx`、`useAutoMilestones.ts`（30s 空闲防抖 + 5m 保底里程碑，按 `projectIdentity` 防跨 Tab 串存），与 C++ `#77 manage_versions` 字节级共享快照目录；
- 升级 `MagicBar.tsx` 支持逐项 Checkbox 部分应用（`buildPartialProposalProject` 双向 `linkID` 闭包）与工程变动 `STALE` 过期警示；新建 `MagicAuditLogPopover.tsx` 留存剥离嵌套的 `beforeRoomJson`（最新 5 条）支持整会话一键回滚。

### 2.6 UI 快赢手感与工程损坏防覆盖
- `ParamValueInput` 升级水平 PointerCapture 拖拽 Scrub（`Shift` 10× / `Alt` 0.1×）+ 多选 `mixed`（`—`）态；
- 新建 `shortcutSurface.ts` 并给 4 大面板与全部 9 个弹窗标注 `data-shortcut-surface`，在 `useEditorShortcuts.ts` 彻底阻断跨区误删；
- `main/index.ts` 与 `useProjectTabs.ts` 区分 `missing` vs `unreadable` 损坏态，损坏时锁定 `blockedAutoSavePathsRef` 阻断 2s 自动保存覆盖原 `.room`/`.dcut`（显式另存/保存成功后解封）；
- 新建 `useIdlePrefetch.ts` 空闲静默预热全部 9 个 `React.lazy` 弹窗；前端单测扩充至 **21 suites / 43 tests 全绿**。

---

## 三、独立审查与真机拦截清零的 17 项真 Bug（UI 9 + Native 7 + 音频确定性 1）

| # | 领域 | 拦截来源与真 Bug 描述 | 闭环返修方案 |
|---:|---|---|---|
| 1 | UI | **`beforeRoomJson` 递归嵌套 `magicHistory` 致 `.room` $O(2^N)$ 膨胀 + 立即应用漏快照** | `stripMagicHistoryForRollback` 剥离嵌套、`normalizeMagicHistory` 仅留最新 5 条、全 4 路透传且回滚保留历史。 |
| 2 | UI | **`buildPartialProposalProject` 误写 `tracks` 且未联动 `linkID` 伴音** | 改为双向 `linkID` 闭包 + 真实 `videoTracks`/`audioTracks`/`assets` 合并并统一 `STALE` 覆盖范围。 |
| 3 | UI | **`mcp:call-tool` / `versions:action` Undo 双入栈、`isUnknownTool` 误吞报错与 200ms 竞态** | 改为调用方单口入 Undo、`App.tsx` 同步递增 `milestoneRev`、仅 `-32601`/未注册才回退、`save`/`restore` 前先 `setProjectJson`。 |
| 4 | UI | **Claude CLI 并发多 `tool_use` 致 `inFlightToolCalls` 泄漏瘫痪 90s Idle 看门狗** | 抽离 `countClaudeStreamToolDelta` 精确批量扣减 `tool_result`。 |
| 5 | UI | **`FileVersionStore` `entry.file` 路径穿越漏洞** | 增补 `isSafeVersionFilename` + `resolveSafeVersionFilePath` 全链路守卫。 |
| 6 | UI | **`READ_ONLY_MCP_TOOLS` 误标写工具与含假工具名** | 拆分 `MULTI_ACTION_READONLY_MAP` 按 `action` 精确分流并补齐只读工具。 |
| 7 | UI | **`useAutoMilestones` 切 Tab 未清 `ceilingTimerRef` 致跨 Tab 串存** | 按 `projectIdentity` 清理双定时器、重置基线并触发前双重核验身份。 |
| 8 | UI | **`useProjectTabs` 显式保存后未解封 `blockedAutoSavePathsRef`** | 静默/另存成功后清除阻塞标记。 |
| 9 | UI | **5 个旧弹窗缺 `data-shortcut-surface="modal"` + `McpAgentsModal` 旧工具数 `65`** | 全部 5 个旧弹窗补齐标记，fallback 工具数升 `77`。 |
| 10 | Native | **`download_media` `curl -L` 3xx 重定向 SSRF 绕过风险** | 移除 `-L`，改为最多 5 跳手动循环、每跳重跑 SSRF 校验 + 重钉 `--resolve` + 禁 HTTPS→HTTP 降级 + 302 实弹回归。 |
| 11 | Native | **`manage_versions` 与前端 `projectKey`/响应字段不完全一致** | `sanitize_project_key` 与 `computeProjectVersionKey` 字节级对齐，双兼容 `entry`/`snapshot`、`entries`/`versions` 等键名。 |
| 12 | Native | **`apply_timeline_script_edit` 重排+整删与锁轨保护存在 A/V 撕裂隐患** | 改为 `group_has_locked_track` 整组判锁，先删未锁整删组再顺排保留组并平移内部切点，最后执行联动波纹切分。 |
| 13 | Native | **`addon.cpp` `is_readonly_mcp_tool` 漏判新工具只读分支** | 补全 `verify_export_qa`、`view_contact_sheet`、`script_edit(read/plan)`、`transcript_edit(get_words/dry_run)`、`manage_versions(list)`（小写归一）。 |
| 14 | Native | **`run_silero_vad_onnx` v5 动态 context 拼接与按名匹配输出张量不完备** | 动态 v5 按采样率拼接 64/32 样本 context，`find_output_tensor` 优先按名匹配 `output`/`stateN`/`hn`/`cn`。 |
| 15 | Native | **0.06s 短中文口癖切不干净 + Pre-Whisper 门禁误杀轻声旁白** | `keep_before/keep_after` 双向钳制保短词切除；Pre-Whisper 仅真跑 VAD 或峰值 `< -50 dBFS` 才跳过。 |
| 16 | Native | **`export_qa.cpp` FFmpeg 句柄清理、基线偏移与动态分辨率重建隐患** | 5 个 RAII guard 托管全部句柄、判空 `pkt`/`frame`、减 `start_offset_sec`、分辨率变化重建 `sws`、结尾黑帧精准钳制。 |
| 17 | Native (`#243→#244`) | **`audio_mixer.cpp` 遍历 `std::unordered_map` 致 50% 概率实时多轨电平槽位乱序** | 改为按 `project.audio_tracks -> video_tracks` 确定性顺序遍历 `by_track`，连续 6/6 + 3/3 轮 `242/242` 全绿根治。 |

---

## 四、Wave 1 完整交付文件汇总（共 72 业务/测试文件：58 修改 + 14 新建）

- **`apps/desktop/`（42 文件：32 修改 + 10 新建）**：
  - 新建（10）：`src/main/versionStore.ts`、`src/shared/{agentConfigHelpers,magicLoopHelpers,shortcutSurface,versionStoreHelpers}.ts`、`src/renderer/src/components/{MagicAuditLogPopover,TranscriptEditorPanel,VersionHistoryModal}.tsx`、`src/renderer/src/hooks/{useAutoMilestones,useIdlePrefetch}.ts`
  - 修改（32）：`package.json`、`src/main/{agentConnect,index,magicOrchestrator,mcpDesktopBridge,mcpServer,modelManager,nativeBridge,updater}.ts`、`src/preload/index.{ts,d.ts}`、`src/shared/mcpBridgeHelpers.ts`、`src/renderer/src/{App.tsx,styles/theme.css,types/{magicAnim,project}.ts,types/__tests__/project.test.ts}`、`src/renderer/src/hooks/{useEditorShortcuts,useMagicChoreography,useProjectTabs}.ts`、`src/renderer/src/components/{CaseLibraryModal,ExportModal,HealthCheckModal,InspectorPane,InspectorPrimitives,MagicBar,McpAgentsModal,MediaLibraryPane,PreviewStagePane,SettingsModal,ShortcutsModal,TopTitleBar}.tsx`
- **`native/` + 根配置（27 文件：23 修改 + 4 新建）**：
  - 新建（4）：`native/ai/include/directcut/script_edit.hpp`、`native/ai/src/script_transcript_edit.cpp`、`native/media/src/export_qa.cpp`、`native/mcp/src/mcp_tools_v190.cpp`
  - 修改（23）：`package.json`、`native/CMakeLists.txt`、`native/addon/src/addon.cpp`、`native/ai/{CMakeLists.txt,include/directcut/ai_engine.hpp,src/{media_intelligence,model_registry,onnx_runtime_runner,silence_cutter}.cpp}`、`native/audio/src/audio_mixer.cpp`、`native/cli/src/main.cpp`、`native/core/{include/directcut/color_grade.hpp,src/color_grade.cpp}`、`native/mcp/{CMakeLists.txt,include/directcut/mcp_engine.hpp,src/{mcp_engine,mcp_internal.hpp,mcp_schemas,mcp_tools_effects_export,mcp_tools_media_ai}.cpp}`、`native/media/{CMakeLists.txt,include/directcut/media_engine.hpp,src/media_probe.cpp}`
- **自动化测试脚本（3 文件修改）**：`scripts/{mcp-e2e-selftest,run-community-cases,ui-e2e-selftest}.mjs`

详细 9 大门禁真机实测与 6 张原图审片记录见 [`18-DirectCut-v1.9.0全栈9大门禁与77工具100%覆盖验收报告.md`](../测试/18-DirectCut-v1.9.0全栈9大门禁与77工具100%覆盖验收报告.md)。
