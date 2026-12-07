# 原版 `robbietilton/Editroom` 全量源码二轮逐文件复审对账报告（`v1.3.0` / 93 份 / 44,797 行）

> **复审日期**：2026-12-07
> **复审方式**：四路**交叉换防**独立只读逐行核验（作者不审己代码：`@core-author` 审 App/Model/Meta、`@auditor` 审 Engine、`@ui-author` 审 Magic/MCP、`@verifier` 审 UI；零修改源码）
> **原版基线**：`robbietilton/Editroom`（`v1.2.8`，全部 **93 份**文件，含全部 **82 份**核心 Swift 源码，磁盘逐行实测 **44,797 行**，核心 Swift **43,949 行**）
> **一轮历史基线**：[`04-Editroom全量源码逐文件功能对账与差距审计总报告.md`](04-Editroom全量源码逐文件功能对账与差距审计总报告.md)（`OpenEditroom HEAD 6a7e040`，`v1.2.0` + Wave 2.5，完整保留只读不动）
> **二轮复审目标**：`OpenEditroom` `HEAD bd7b637`（`v1.3.0`，含 Wave A `1b61ec7` + Wave B `bd7b637` 全量修复落地）
> **审计铁律**：不轻信历史提交说明，只认 `bd7b637` 磁盘真实源码与精确行号；专门捉拿「假闭环 / 半吊子接线 / 量纲错位 / 新引入 Schema 冲突」。

---

## 一、执行摘要与两轮达成度跃迁（`6a7e040` 一轮 → `bd7b637` 二轮）

### 1.1 全量 93 份文件（44,797 行）五级状态前后对比

| 实现状态 | 一轮 (`6a7e040`) | 一轮占比 | 二轮 (`bd7b637`) | 二轮占比 | 净变化 | 跃迁解读 |
|---|---:|---:|---:|---:|---:|---|
| `🚀 已超越实现` | 6 | `6.5%` | **6** | **`6.5%`** | `0` | `ColorGrade`、`AudioScrubber`、`Limiter`、`LocalSpeech`、`MCPTools`、`Theme` 稳居超越 |
| `✅ 已完整实现` | 7 | `7.5%` | **17** | **`18.3%`** | **`+10`** | 增幅 **`+142.9%`**（5 份从 `❌` 直升 + 5 份从 `🟡` 晋级） |
| `🟡 部分实现` | 60 | `64.5%` | **60** | **`64.5%`** | `0` | 5 份晋升 `✅`，5 份由 `❌` 脱红补位；另有 30+ 份内部实现度大幅跃升 |
| `❌ 未实现` | 13 | `14.0%` | **3** | **`3.2%`** | **`-10`** | 降幅 **`-76.9%`**；仅余 `Updates.swift`、`scripts/make-icon.sh`、`appcast.xml` 3 项 `v1.4.0` 分发/图标基建 |
| `🔄 平台等价替代 / macOS 专属无需照搬` | 7 | `7.5%` | **7** | **`7.5%`** | `0` | macOS AppKit / Sparkle / Apple Photos / 离线设计脚本 |
| **全量总计** | **93** | **`100.0%`** | **93** | **`100.0%`** | **—** | **已完整或超越：`14.0% → 24.7%`（+10.7 pp）；非平台专属已落地率：`73/86 (84.9%) → 83/86 (96.5%)`** |

### 1.2 82 份核心 Swift 源码（43,949 行）五级状态前后对比

| 实现状态 | 一轮 (`6a7e040`) | 一轮占比 | 二轮 (`bd7b637`) | 二轮占比 | 净变化 | 关键里程碑 |
|---|---:|---:|---:|---:|---:|---|
| `🚀 已超越实现` | 6 | `7.3%` | **6** | **`7.3%`** | `0` | — |
| `✅ 已完整实现` | 7 | `8.5%` | **16** | **`19.5%`** | **`+9`** | 完整及以上核心 Swift 由 `13/82 (15.9%)` 升至 **`22/82 (26.8%)`** |
| `🟡 部分实现` | 56 | `68.3%` | **56** | **`68.3%`** | `0` | 5 份晋升 `✅`，5 份从 `❌` 脱红 |
| `❌ 未实现` | 10 | `12.2%` | **1** | **`1.2%`** | **`-9`** | **`Model/`、`Engine/`、`Magic/`、`MCP/`、`UI/` 五大核心目录全部「零 ❌」**，82 份中仅剩 1 份 `App/Updates.swift` |
| `🔄 平台等价替代 / macOS 专属无需照搬` | 3 | `3.7%` | **3** | **`3.7%`** | `0` | `UpdateDriver.swift`、`PromisedMedia.swift`、`EditroomAlert.swift` |
| **核心 Swift 总计** | **82** | **`100.0%`** | **82** | **`100.0%`** | **—** | **排除 3 份 macOS 专属后，核心代码落地覆盖率由 `69/79 (87.3%)` 跃升至 `78/79 (98.7%)`！** |

### 1.3 七大目录分域跃迁汇总表

| 目录 / 分类 | 文件数 | 实测行数 | 一轮分布（🚀/✅/🟡/❌/🔄） | 二轮分布（🚀/✅/🟡/❌/🔄） | 净变化亮点 |
|---|---:|---:|:---:|:---:|---|
| `Editroom/App/` | 6 | 4,527 | `0 / 0 / 4 / 1 / 1` | **`0 / 0 / 4 / 1 / 1`** | `EditroomApp`/`SelfTest`(163→183)/`Shortcuts`(50 项录制) 实质大跃迁 |
| `Editroom/Model/` | 10 | 6,336 | `1 / 0 / 7 / 1 / 1` | **`1 / 1 / 7 / 0 / 1`** | **`❌ 清零`**（`SourcePreview` ❌→✅）；6 份核心模型大幅补强 |
| `Editroom/Engine/` | 22 | 9,358 | `2 / 2 / 17 / 1 / 0` | **`2 / 3 / 17 / 0 / 0`** | **`❌ 清零`**（`CaptionRenderer` 🟡→✅、`ScrubStrips` ❌→🟡） |
| `Editroom/Magic/` | 21 | 7,307 | `1 / 3 / 12 / 5 / 0` | **`1 / 7 / 13 / 0 / 0`** | **`❌ 5 项全清零`**（完整及以上 19.0% → **38.1%**） |
| `Editroom/MCP/` | 6 | 2,719 | `1 / 2 / 3 / 0 / 0` | **`1 / 3 / 2 / 0 / 0`** | `MediaDownload` 🟡→✅（完整及以上 50.0% → **66.7%**） |
| `Editroom/UI/` | 17 | 13,702 | `1 / 0 / 13 / 2 / 1` | **`1 / 2 / 13 / 0 / 1`** | **`❌ 清零`**（`ExportProgress` ❌→✅、`TabStrip` 🟡→✅、`ViewerScreen` ❌→🟡） |
| **核心 Swift 小计** | **82** | **43,949** | `6 / 7 / 56 / 10 / 3` | **`6 / 16 / 56 / 1 / 3`** | **9 份晋级 `✅`，核心 `❌` 仅余 `Updates.swift`** |
| 顶层配置 / 设计 / 脚本 | 11 | 848 | `0 / 0 / 4 / 3 / 4` | **`0 / 1 / 4 / 2 / 4`** | `.githooks/pre-commit` ❌→✅；`Info.plist` 运行时双击接管闭环 |
| **全量总计** | **93** | **44,797** | **`6 / 7 / 60 / 13 / 7`** | **`6 / 17 / 60 / 3 / 7`** | **15 份文件正式升档，10 份脱红** |

### 1.4 全部 15 份状态升档文件速查表

| 跃迁类型 | 数量 | 精确文件清单 |
|---|---:|---|
| **`❌ → ✅`（从 0 直达完整闭环）** | **5** | `Editroom/Model/SourcePreview.swift`、`Editroom/Magic/LocalRamp.swift`、`Editroom/Magic/LocalZoom.swift`、`Editroom/UI/ExportProgress.swift`、`.githooks/pre-commit` |
| **`🟡 → ✅`（补齐关键缺口晋级完整）** | **5** | `Editroom/Engine/CaptionRenderer.swift`、`Editroom/Magic/MagicHistory.swift`、`Editroom/Magic/MCPDraft.swift`、`Editroom/MCP/MediaDownload.swift`、`Editroom/UI/TabStrip.swift` |
| **`❌ → 🟡`（从 0 脱红落地主干）** | **5** | `Editroom/Engine/ScrubStrips.swift`、`Editroom/Magic/LocalAdd.swift`、`Editroom/Magic/LocalCombined.swift`、`Editroom/Magic/LocalImprover.swift`、`Editroom/UI/ViewerScreen.swift` |

### 1.5 原版 44 项 vs OpenEditroom 65 项 MCP 工具达成度跃迁摘要

| 轮次 | 原版 44 项分布（`🚀 / ✅ / 🟡 / ❌`） | 原版完整及以上占比 | OpenEditroom 独创工具 | MCP 总工具数 |
|---|---|---:|---:|---:|
| 一轮 (`6a7e040`) | `🚀 7` / `✅ 28` / `🟡 9` / `❌ 0` | `35/44 (79.5%)` | 21 项（`#45–#65`） | 65 项 |
| **二轮 (`bd7b637`)** | **`🚀 9 (+2)` / `✅ 32 (+4)` / `🟡 3 (-6)` / `❌ 0`** | **`41/44 (93.2%)`** | **21 项（`#45–#65`）** | **65 项** |

> **6 项正式跃迁的原版 MCP 工具**：`#2 list_media`（`🟡→✅`）、`#4 download_media`（`🟡→✅`）、`#16 set_captions`（`🟡→✅`）、`#29 export`（`🟡→🚀`）、`#30 export_status`（`🟡→🚀`）、`#35 set_effects`（`🟡→✅`）。原版 44 项工具目前仅剩 3 项 `🟡`：`#3 import_media`、`#5 analyze_media`、`#37 set_title_style`（详见第五章全量 65 项参数复验矩阵）。

---

## 二、交叉换防复审战果：去重后的 8 项 🔴 P0 真 Bug / 假接线 / 量纲与 Schema 冲突清单（`v1.3.1` 必先热修）

本轮实行**严格交叉换防**（作者不审自己刚写的代码）+ 全仓库 `git grep` 链路核验，共实锤捉出 **8 项 🔴 P0 级真 Bug / 假接线 / 量纲与 Schema 冲突**（其中前 3 项由两路审计员**完全独立交叉命中互证**），总修复体量轻巧明确（建议全部纳入 `v1.3.1` 紧急热修并配齐端到端回归断言）：

| 编号 | 独立交叉实锤 | 缺陷标题 | 双端磁盘精确证据（`文件:行号`） | 复现根因与影响 | 精确修复方案 |
|---|---|---|---|---|---|
| **R2-P0-1** | **双路交叉实锤**（`#103 @verifier` × `#106 @auditor`） | **导出「无音频 (No Audio)」全链条 100% 静默失效 + `project:export` 漏传 `quality`/`includeAudio`** | 前端：`ExportModal.tsx:268` (`noAudio`)；<br>主进程：`main/index.ts:836` (`nativeOpts.noAudio = true`)、`main/index.ts:765-777`（`project:export` 未转 `quality`/`noAudio`）；<br>底层：`native/addon/src/addon.cpp:869-870,915`（只认 `includeAudio`/`include_audio`） | 前后端字段名错配：`opts.include_audio` 恒为默认 `true`，桌面端勾选“No Audio”导出 MP4/MOV 依然静默输出完整音轨；回退直出通路同时丢弃 `quality:"web"`。 | `main/index.ts:765-777` 与 `822-836` 统一传 `includeAudio: !opts.noAudio` 与 `quality`；同时在 `addon.cpp:869-870,915` 兼容识别 `noAudio`/`no_audio` 双保险，并在 `mcp-e2e-selftest.mjs` 验证导出流 0 音轨。 |
| **R2-P0-2** | **双路交叉实锤**（`#104 @core-author` × `#106 @auditor`） | **桌面 UI 导入/重载素材静默丢弃 `sourceColor`，导致 HDR/Apple Log 还原在 UI 路径完全断链** | 底层全通：`media_probe.cpp:284-324,411`、`addon.cpp:204`、`main/index.ts:344-361`、`media_exporter.cpp:409`；<br>前端断链：`useMediaAssets.ts:345-352`（`reloadAssetFromDisk`）、`386-396`（`importFiles`）、`nativeBridge.ts`/`preload/index.d.ts` 漏声明与拷贝；<br>关联色差：`media_probe.cpp:454-1019`（缩略图/胶片/悬停源帧未转色） | 经 Electron UI 拖入或对话框导入的 iPhone HLG/PQ/Apple Log 素材 `MediaAsset.sourceColor` 恒为 `undefined`，同步回 C++ 后退化为 `Standard`（仅 MCP `import_media` 生效）；缩略图/胶片/源预览发灰，与时间线存在色差。 | `useMediaAssets.ts:345-352,386-396` 补写 `sourceColor: info.sourceColor ?? ...` 并补齐 `nativeBridge.ts`/`preload/index.d.ts` 类型；同步为 `render_thumbnail_jpeg`、`extract_filmstrip_jpegs`、`render_asset_frame_rgba` 套用 `SourceColor` 转换。 |
| **R2-P0-3** | **双路交叉实锤**（`#103 @verifier` × `#104 @core-author`） | **检查器调 `Gain` / 右键 `Even Out Audio Levels` 听感 0 变化 + 调速（`Speed`/`SpeedRamp`）不 `retime()` 且不联动伴音轨** | 音量断链：`InspectorPane.tsx:730-741` → `useTimelineActions.ts:535-551`、`useTimelineActions.ts:885-926`（均未展开 `linkID`）；<br>调速断链：`InspectorEffects.tsx:290,1178,1197,1216` → `useTimelineActions.ts:544-551`（仅改 `clip.speed`/`ramp`，未按 `clipSourceLength` 重算 `duration` 与联动 A1） | Wave A `P0-1` 修复后 `AudioMixerCore` 对带联动 A1 的 V1 视频不再混音 V1，但点击 V1 调检查器 `Gain` 或右键 `Even Out Audio Levels` 只改了 V1 未改 A1，导致听感 0 变化；调速仅覆写 `speed` 不重算时长与联动伴音，且 `InspectorEffects.tsx:290` `rampSpan` 仍用线性 `duration*speed`。 | 音量/均音量路径统一展开 `linkID` 联动更新 A1（且 `handleEvenOutAudioLevels` 用 `clipSourceLength` 兼容变速/倒放）；在 `useTimelineActions` 封装 `retimeSelectedClips`，调速/开关 Ramp 按 `clipSourceLength` 积分重算 `duration`、联动伴音并支持 Sticky 顺延。 |
| **R2-P0-4** | `#105 @ui-author` 实锤 | **`LocalImprover` 调用不存在的 MCP 工具 `"remove_clip"`，触发删除步骤必炸** | 规划器发出：`native/ai/src/magic_fastpath.cpp:1006,1144,1151`（及 `describe_swarm_event_for_tool` L2023/2185/2263）；<br>真实工具名：`native/mcp/src/mcp_tools_timeline.cpp:295`（`"delete_clips"`，参数 `clip_ids` 数组） | `native/mcp/` 根本无 `"remove_clip"` 工具；一旦 `LocalImprover` 命中同源去重、删最弱 25% 或删重叠标题，进入 `mcp_engine.cpp:1217` 必抛 `ToolError("No tool called remove_clip.")`（旧 `selftest` 仅检查了 JSON 未实执行）。 | 全部替换为 `"delete_clips"` + `{"clip_ids": [id], "ripple": false}`；在 `openeditroom-cli --selftest` 增补把 `try_plan_local_improver` 产出 steps 真实送入 `McpEngine::dispatch_jsonrpc` 执行并断言 0 error 的端到端回归测试。 |
| **R2-P0-5** | `#104 @core-author` 实锤 | **`CaptionStyle.outline` 双向 `.room` Schema 类型冲突（Wave B 新引入）** | 原版：`Editroom/Model/Captions.swift:22,37`（`var outline = true: Bool`）；<br>现版：`types.hpp:467`、`room_io.cpp:725,822-828`、`types/project.ts:169`（`number`） | 打开原版 `.room`（`"outline": false`）时 `room_io.cpp:822` 仅判 `is_number()` 且把 `"outline"` 排出了 `extra_fields`，静默丢失关闭态；OpenEditroom 写出 `"outline": 5.0` 会致原版 macOS `JSONDecoder` 抛 `typeMismatch` 拒载整个工程！ | 序列化改为原版兼容的 `"outline": bool` + 扩展字段 `"outlineWidth": number`；反序列化同时兼容 `bool`（`true -> default`, `false -> 0`）与旧 `number`，并补双向往返 `selftest`。 |
| **R2-P0-6** | `#103 @verifier` 实锤 | **三色轮亮度滑杆（`shadows/midtones/highlightsLevel`）100 倍量纲错位** | 前端：`ColorWheel.tsx:94-103`（存 `-1..1`，UI 显示 ×100）；<br>底层：`types.hpp:149,155-157`、`room_io.cpp:156,179`（按 `-100..100` 除以 `100.0 * 0.2`） | UI 拖到满格只向引擎提交 `1.0`（实际仅生效 `1%` 近乎无感）；打开原版 `.room` 中的 `-100..100` 数值会在 UI 错显 `+4000` 并破框。 | 将 `ColorWheel.tsx:94-103` 滑杆直接改为 `min={-100} max={100} step={1}` 并直接读写 `-100..100`（核查 `InspectorPane` / `project.ts` 同步对齐 `-100..100`）。 |
| **R2-P0-7** | `#103 @verifier` 实锤 | **时间轴拖动 / 裁剪 / `Alt` 复制未展开 `linkID` 伴音轨联动，操作后音画立即脱节** | `apps/desktop/src/renderer/src/components/TimelineCanvas.tsx:1387-1437,1648` | 点击拖动视频或裁边未自动带出同 `linkID` 的 A1 音频，导致拖/裁视频后伴音原地不动、音画立刻脱节；多选裁边强制退化为单选；多选拖动锁死 `origTrackID` 不可跨轨；`Alt` 复制仅限单选且丢失 `linkID`。 | 在 `TimelineCanvas.tsx` 移动/裁剪/`Alt` 复制入口统一调用 `expandLinkedClipIds(project, ids)` 同步联动所有伴音轨，支持多选同步裁边，并按组重分配新 `linkID`。 |
| **R2-P0-8** | `#103 @verifier` 实锤 | **Inspector 多选批量编辑假闭环（仅 `ColorGrade` 广播多选）** | `apps/desktop/src/renderer/src/hooks/useTimelineActions.ts:535-551`（`updateSelectedClip`/`updateSelectedClipLive` 仅改 `c.id === sid`） | 用户框选多个片段后在检查器调 Transform、Mask、DropShadow、ChromaKey、Levels、Hue/Sat、Fade、Volume、Speed 时，仅首个 `selectedClipId` 生效，其余选中片段纹丝不动。 | 按片段 `kind` 兼容过滤（并按需展开音频 `linkID`），将 `updateSelectedClip`/`updateSelectedClipLive` 广播至全部未锁定的 `selectedClipIds`。 |

---

## 三、剩余 🟠 P1 核心半闭环与 🟡 P2 打磨清单 & `v1.3.1` / `v1.4.0` 迭代路线图

### 3.1 剩余 🟠 P1 核心半闭环清单（全局去重，共 16 项）

| 编号 | 领域 | 精准半闭环问题与磁盘证据 |
|---|---|---|
| **R2-P1-1** | 桌面 MCP 隔离 | `apps/desktop/src/main/mcpServer.ts:333-338` 未实现 `X-Editroom-From: claude-app` `-32001` 软断连（仅 C++ 无头端做了），且 `setEnabled(false)` 直接 `stop()` 停服未保留内部 `?draft=` 通路，导致关闭外部开关后内置 `claude-cli`/`codex-cli` Magic 断开。 |
| **R2-P1-2** | `@mention` 同名消歧 | `MagicBar.tsx:210,218` 生成 `@clip:foo·2` / `@media:foo·2`，但 `magic_fastpath.cpp:264-308` 未拆解 `·N` 直接拿整串 `find()` 致 100% 匹配失败；另缺 `between A and B` 区间解析、`@folder:x:only` 与 `markersAsTimes`。 |
| **R2-P1-3** | `PlaybackGate` 空转 | 生产者已修好（CAS 防下溢），但全仓 `git grep` 证实 `wait_until_idle()` 仅在死代码 `scrub_cache.cpp:248` 调用 1 次，所有真实后台重活（Filmstrip/缩略图/波形/AI/转录/混音 DSP）均未向播放让路；缺 `BlockingWork` 限流池与 15s `StallGuard`。 |
| **R2-P1-4** | `ScrubCache` 孤岛死代码 | `addon.cpp`/`media_exporter.cpp`/`apps/desktop/` 0 调用；`scrub_cache.cpp:242-257` 整片 JPEG 攒内存 `vector` 存在长片 OOM 风险且缺 6GB LRU（需明确接入流式+LRU 激活或清理）。 |
| **R2-P1-5** | 倒放波形/胶片未镜像 | `main/index.ts:523` 未转发 `reversed`，`TimelineCanvas.tsx:672,695` 未按 `c.reversed` 反转采样坐标（仅画 `REV` 角标）；`audio_mixer.cpp:706-716` 倒放+WSOLA 相位未翻转且未自动豁免语音隔离。 |
| **R2-P1-6** | `closeOtherTabs` 闭包 Bug | `App.tsx:1201-1210` 循环同步调 `requestCloseTab` 致 `useProjectTabs.ts:298-324` 多干净 Tab 读旧 `tabsRef` 仅关最后一个、多脏 Tab 覆写单值 `pendingCloseTab` 仅最后一个弹窗；另缺 Magic 运行切 Tab 锁与 `libWidth`/`timelineHeight` 持久化。 |
| **R2-P1-7** | `ZoomMove`/`AxisMove` 切裁与纵拖 | ① C++ `Clip::trim_head_to`/`tail_to`（`types.hpp:648-660`）与 `sanitize` 未偏移曲线；② TS 左裁拖动（`useTimelineActions.ts:598-603`）每帧递增 `shift+clamp` 往返拖动销毁原曲线；③ 改 `scale` 未即刻 `clampOffsets()`；④ `ZoomGraph`/`AxisGraph`（`InspectorEffects.tsx:269,1127`）丢弃 `ny` 只能横拖时间且无播放头联动。 |
| **R2-P1-8** | `ViewerScreen` 真 OS 全屏 | 当前仅 `.preview-fullscreen` 窗内 CSS 铺满，未调 Electron `BrowserWindow.setFullScreen(true)` 与保存/恢复窗体坐标，无法隐藏任务栏与边框实现真物理全屏监视器。 |
| **R2-P1-9** | `ViewerOverlay` Mask 旋转投影 | `ViewerOverlay.tsx:119-123,207-227,303-322` 未处理 `mask.rotation` 2D 旋转投影与逆旋转拖拽，缺 6px 正方形黄色磁吸提示；平移拖拽未适配 `AxisMove` 起点与 `scale>1` 防黑边钳位。 |
| **R2-P1-10** | 时间轴标尺吸顶/左端 Sticky/碰撞红边 | `.timeline-body` 垂直滚屏会把 Canvas 内 `RULER_H` 滚出视口；`trim-left` 不支持 Sticky；`trim-right` 缺碰撞探测红边 `trimBlockers`；转场仅画在入片段左半侧、缺 `makeRoomForTransitions` 与 Fade 按 4 曲线弯曲绘制。 |
| **R2-P1-11** | 分轨 LED 电平表 + Audio Scrub | `AudioMeterSnapshot` 未携带按轨 `tracks[UUID]` 峰值，时间线音轨头无独立 LED 电平表；工具栏缺 `Audio Scrub (Shift+S)` 开关（Skim 无声）；`GainPill` 不可点击直输 dB。 |
| **R2-P1-12** | `LocalImprover` / `LocalAdd` 假闭环 | `LocalImprover` 响度拉平（`magic_fastpath.cpp:883-909,1184-1196`）仅读 `gain_db` 中位数未测音频 RMS/LUFS、`shot_score` 未接 `MediaAnalyzer`；`LocalAdd` 跨段切开重建右半段（L816-830）丢属性且固定插 V1 未寻空音轨。 |
| **R2-P1-13** | `MagicShow` 4 槽与后台兜底 + `AgentConnect` | `MagicShowOverlay.tsx:722` 仍硬帽 4 张调色卡未做 4 槽循环、`1038-1047` 缺后台标签页 `setTimeout` 兜底、演播期缺全局 `pointer-events:none` 防误触锁；`AgentConnect` `disconnectAgentClient('claudeCode')`（L240-250）未调 `claude mcp remove`、`locateDesktopExe` 未分打包/开发态。 |
| **R2-P1-14** | `Transcripts` 语言缓存 & SRT 合并 | `media_intelligence.cpp:816-835` 读缓存未校验 `opts.language`；`text_renderer.cpp:1146-1187` 导出 SRT/VTT 漏读磁盘词级 `Transcripts/*.json`；`load_sidecar_srt_cached` 未查 `mtime`。 |
| **R2-P1-15** | `ExportModal` 内联播放与目录记忆 | `ExportModal` 缺独立音视频实时播放器（`PreviewPlayer`）与内联 Filename/Location 目录记忆及覆写警示。 |
| **R2-P1-16** | 高频交互与安全边角（4 小项） | ① 删在用素材无二次确认（`useTimelineActions.ts:817-834`）；② 倒放/变速裁边 `SourcePreview` 未换算源时间（`TimelineCanvas.tsx:1679,1697`）；③ `Shortcuts` 缺 10 项原版动作、`utils/shortcuts.ts:265-300` 英文后缀混拼且 `allowInInput` 未按 `typesText` 动态防误触；④ 全锁轨 `appendAsset`/`pasteClips` 兜底硬写 `tracks[0]`。 |

### 3.2 剩余 🟡 P2 打磨、分发基建与深水区演进清单（全局去重，共 14 项）

1. **分发与自动更新基建（3 项剩余 `❌` 归口）**：引入 `electron-updater`（`Updates.swift` + `appcast.xml`/`latest.yml`）、补齐 `apps/desktop/build/` 跨平台品牌图标（`make-icon.sh`）、建立 `.github/workflows/release.yml` 与签名/公证及系统音视频“打开方式”关联。
2. **真 10-bit / 16-bit 浮点线性 HDR 管线**：10-bit 解码 + `RGBA16Float` 线性 Rec.2020 合成 + 64³ Float32 LUT + HDR/EDR 实时监视器输出。
3. **逐图层 FSR1 超分 + 1/4 可分离真高斯阴影 + 遮罩形态学腐蚀**：`scale > 1.05` 或低分源图层先超分再合成；替换 13-tap 固定采样消除大半径重影；补齐 `ClipMask` 向内形态学腐蚀。
4. **本地轻量 ONNX 视觉与人脸/美学模型**：`SceneTags` 与 `MediaAnalyzer` 接入 SigLIP2/CLIP/YuNet 等本地 ONNX 模型（替 8 色启发式与 `faces=0`）、扩充 130+ 同义词、`analyze_media` 改读容器 `creation_time`。
5. **非 Windows 文本渲染与音频生态细节**：macOS/Linux 补齐 FreeType/CoreText `TextRenderer`（替色块占位）；音频设备热插拔自动重建、`AudioKeepAlive`（防蓝牙/DAC 吞头）、`outputLatency` 音画延迟补偿；`AudioEnhancer` 双干声磁盘缓存、进度/取消与 Stage5 二次对齐。
6. **磁盘持久化缓存与解除 6 资产截断**：移除 `useMediaAssets.ts:314` `slice(0, 6)` 截断，补 `.strip`（自适应 24–60 帧）与 `.wave`（双声道 L/R）磁盘缓存；实现真实磁盘目录镜像 `MediaTree` 与 `FileStamp` 自动热重载。
7. **导出细节闭环**：`exportQueue.ts:206` 补传 `truePeakDbtp`；`media_exporter.cpp:706` `quality:"web"` AAC 降至 160kbps；90s 编码器停滞看门狗与编码后复测 LUFS；视频转场 `media_exporter.cpp:249-284` 对称音频借帧。
8. **前端 `C1` 动态词流字幕与检查器打磨**：`C1` 轨对接动态 `CaptionBlock` + 词级 `assetCaptionFixes` 编辑 + 框选/右键；检查器补顶栏 `+ Add Effect`/`⋯ Clip Properties`、全区块 Copy/Paste、`Levels` 直方图三线拖拽、`Text` X/Y 像素直输、`Voice Isolation` 进度百分比。
9. **设置页与菜单栏统一**：统一 4 Tab `SettingsModal`（`ThemePreview`、`TimeStyle` 时间码/简明秒、Auto-save 开关、隐藏 Magic、`OwnAgentRow`、`Updates`）；补齐原生菜单栏、`Open Recent` 与 FFmpeg LGPL 致谢 About 面板。
10. **Magic 深度打磨**：`LocalCombined` 内存副本顺序推演；`LocalTitle` 自适应时长/字号 130/淡入淡出；`LocalCaptions` 联动 `wantedWithCut` 自动转写；`MagicAgent` 模型 Effort 档位/401 自动登录/后台提醒；`MentionField` 输入框原地富文本高亮 + `Esc` `dismissed` 守卫；分类 `IdeasMenu`（填入不直发）+ 空提交直跑自动剪辑；`MagicBar.tsx:433` 等 `onShowComplete` 再记历史。
11. **素材库与时间轴长尾视觉**：语音搜索台词摘录 `SaidLine`、`+Text`/`+Solid` 拖入时间轴；时间轴自定义剪刀光标、空轴提示、顶/底“新建轨道区”与左侧轨道头拖放、`.cube` 拖入、拖入文件夹递归扫描、Filmstrip 套 LUT 与调色小色轮标记。
12. **MCP 3 项剩余工具细节与 4 处极小瑕疵**：`#3 import_media` 目录建树、`#5 analyze_media` 容器 `creation_time`/人脸、`#37 set_title_style` 系统字体校验；`#16 set_captions` 回显 4 色字段、`#35 set_effects` 校验 7 色域枚举、`#29 export(wait:true)` 释放 `mu_` 锁防阻塞、`#55 get_workspace_state` 版本号 `"1.2.0" → "1.3.0"`。
13. **测试工具链扩展**：`--format-check <outDir> <file>...` 外部多格式混剪色准回读、`--bench-files`、`--enhance-check`、独立 10-bit 6 色块标准测试片生成器及前端 TS 核心模型单测。
14. **倒放长片增强**：前一块 GOP 后台异步预取与 2s 空闲跨流释放、倒放音频磁盘缓存突破 600s 内存上限。

### 3.3 `v1.3.1` → `v1.4.0` 迭代施工路线图

| 阶段版本 | 聚焦目标 | 纳入核心项 | 门禁验收标准 |
|---|---|---|---|
| **`v1.3.1`（极速热修与半闭环清零，预计改动轻量聚焦）** | **100% 清零本轮捉出的全部 8 项 🔴 P0 真 Bug/假接线 + 高性价比 🟠 P1 半闭环** | 全部 **8 项 `R2-P0-1 ~ R2-P0-8`** + **`R2-P1-1 / 2 / 5 / 6 / 7 / 8 / 9 / 12 / 13 / 14 / 16`** + `exportQueue.ts:206 truePeakDbtp` + `get_workspace_state` `"1.3.0"` | `pnpm selftest`（新增 `LocalImprover` 真执行、`CaptionStyle.outline` 双向、`noAudio` 0 音轨断言）+ `pnpm typecheck && pnpm build` + `pnpm test:mcp:full` + 隔离 Electron 实测复验全绿 |
| **`v1.4.0`（16-bit 真 HDR、本地 ONNX 与商业级分发版）** | 攻克最后 3 项 `❌`（自动更新 & 品牌图标）与深水画质/模型基建 | `R2-P1-3 / 4 / 10 / 11 / 15`（`PlaybackGate` 全接入、`ScrubCache` 流式 LRU、标尺吸顶/左 Sticky/碰撞红边、分轨 LED、导出实时播）+ **全部 `P2-1 ~ P2-14`**（16-bit HDR、ONNX 视觉/人脸、逐图层 FSR1、`electron-updater`、品牌图标、签名发版流、非 Win FreeType/CoreText） | 三端 CI 全绿 + 10-bit HLG/PQ 6 色块色准回归 + 安装包实机验收（核心 Swift 82 份达成 **0 `❌`**） |

---

## 四、七大目录全量 93 份逐文件二轮对账详表（`HEAD bd7b637`）

> **统一列口径**：① 序号 `1–93` 连续覆盖全量 93 份原版文件（0 遗漏 0 重复）；②「行数」为磁盘逐行实测真值（总计 **44,797** 行，其中 82 份核心 Swift **43,949** 行）；③「一轮 → 二轮」右侧为 `bd7b637` 最终五级状态（`🚀 已超越实现` / `✅ 已完整实现` / `🟡 部分实现` / `❌ 未实现` / `🔄 平台等价替代 / macOS 专属无需照搬`）。

### 4.1 `Editroom/App/`（6 份，编号 1–6，实测 4,527 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 1 | `Editroom/App/EditroomApp.swift` | 365 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/main/index.ts:48-184,230-298,568-665,1499-1570`；`hooks/useProjectTabs.ts:502-580`；`native/cli/src/main.cpp:4636-4758` | **Wave A/B 进展**：单实例锁 + `second-instance` + `process.argv` + macOS `open-file` 与启动待开队列闭环双击 `.room`/`.cutplay`；6 语种窗口关闭未保存三选确认 + 全脏 Tab 保存；`Recovery/` 原子快照冷启恢复。<br>**超越**：6 语 i18n、无头 `--mcp-serve` 常驻、测试自动豁免单实例锁。 | `main/index.ts:297` 仍无原生菜单栏（缺 `Open Recent`、`AboutPanel` FFmpeg LGPL 致谢）；缺独立 `autosave` 开关；无 GUI 自动化 `--open/--seek` 参数；外部双击暂未直传媒体文件自动导入。 |
| 2 | `Editroom/App/FormatCheck.swift` | 165 | `🟡 部分实现` → `🟡 部分实现` | `native/cli/src/main.cpp:4221-4450,4655-4656,4701-4705`（`run_format_check`） | **已做 & 超越**：6 色块 + 256 灰阶验证 GPU `32³ Film print LUT` vs CPU（`max_abs_err=1/255, MAE=0.3093`）+ H.264/HEVC × 16:9/9:16 往返并输出 `FORMAT_CHECK_JSON`。 | `--format-check` 仍不接受外部 `<outDir> <file>...` 参数；未覆盖 `sdr/hlg/pq/applelog` 多格式实拍文件播放/倒放/导出及混剪色准回读。 |
| 3 | `Editroom/App/SelfTest.swift` | 3,376 | `🟡 部分实现` → `🟡 部分实现` | `native/cli/src/main.cpp:67-4219,4451-4632`；`scripts/mcp-e2e-selftest.mjs`；`scripts/run-community-cases.mjs` | **Wave A/B 大幅跃迁**：原生断言 `163 → 183/183` 全绿（新增 `WAVEA`/`WAVEB` 20 项回归）；`mcp-e2e-selftest.mjs` 升至 `44/44`。<br>**超越**：真实 Electron+HTTP MCP E2E、4K60 WGSL 性能门禁、RCU 音频回调耗时门禁。 | 缺 `--bench-files` 与 `--enhance-check` CLI 入口；缺前端 TS 层单测（未能拦截 `R2-P0-2/3` 与 `R2-P1-6`）；`LocalImprover` 规划未在 `selftest` 真实送入 `McpEngine` 执行（漏掉 `R2-P0-4`）。 |
| 4 | `Editroom/App/Shortcuts.swift` | 334 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/renderer/src/utils/shortcuts.ts:1-308`；`hooks/useEditorShortcuts.ts:1-343`；`components/ShortcutsModal.tsx:1-187` | **Wave B 大幅跃迁**：硬编码 28 组升级为 50 项可搜索、原地录制、冲突自动抢占、持久化与重置体系；补齐 `Ctrl+W`/`Ctrl+Tab`/`Ctrl+E`/`F`/`Shift+F`/`↑/↓`/`L`/`K`/`Ctrl+C/X/V`；保留 J/K/L 梭播。 | 缺 10 项原版动作（`addDissolve`/`detachAudio`/`freezeFrame`/`reverse`/`copyGrade`/`pasteGrade`/`addText`/`zoomIn`/`zoomOut`/`audioScrubbing`）；单绑定非多别名且无单清空键；`shortcuts.ts:265-300` 硬编码英文后缀混拼；`useEditorShortcuts.ts:103-107` 缺 `typesText` 动态防误触。 |
| 5 | `Editroom/App/UpdateDriver.swift` | 244 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | 无对应文件 | 深度绑定 macOS Sparkle `SPUUserDriver` 与 AppKit `NSAlert` 内部子视图微调，Electron 跨平台无需照搬。 | 自动更新能力归口 `Updates.swift`。 |
| 6 | `Editroom/App/Updates.swift` | 43 | `❌ 未实现` → `❌ 未实现` | 仅 `apps/desktop/electron-builder.yml:155-159` 声明 GitHub publish；`package.json` 无 `electron-updater` | — | 82 份核心 Swift 中唯一剩余 `❌`：尚未引入 `electron-updater`、自动/手动检查更新与安装流（排期 `v1.4.0`）。 |

### 4.2 `Editroom/Model/`（10 份，编号 7–16，实测 6,336 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 7 | `Editroom/Model/Captions.swift` | 279 | `🟡 部分实现` → `🟡 部分实现` | `types.hpp:461-485,554-559,680-685`；`room_io.cpp:720-761,807-868`；`text_renderer.cpp:899-1006`；`project.ts:163-182`；`TimelineCanvas.tsx:261-280,546-575`；`InspectorCaptions.tsx` | **Wave A/B 大幅跃迁**：`CaptionStyle` 补齐 4 项配色/描边 + 真实逐词卡拉 OK 高亮；`room_io.cpp` 双向无损保留原版 `[AssetUUID: [AssetCaptionFix]]`；C++ `resolve_caption_cue_at` 动态跟随移/裁/变速/倒放；前端上线 `C1` 轨与双击编辑；超越支持 SRT/VTT 双向读写。 | **【🔴 P0 `R2-P0-5`】**`outline` 原版为 `Bool`、现版为 `number`，双向 `.room` 冲突致原版 `JSONDecoder` 抛 `typeMismatch`；前端 `C1` 仅静态 `overrides` 非动态 `CaptionBlock`/词级 `assetCaptionFixes`；缺 `defaultCaptionTargets` 跳过纯音乐轨。 |
| 8 | `Editroom/Model/ColorGrade.swift` | 378 | `🚀 已超越实现` → `🚀 已超越实现` | `native/core/include/openeditroom/types.hpp:121-235`；`color_grade.hpp:1-109`；`color_grade.cpp:1-892` | **超越**：14 项 `ColorGrade` + 8 Look + `"Faded"` + Kodak 2383 + `.cube` + 32³ LUT；Wave A 对齐 `LevelsAdjust` Gamma `0.01..9.99`；集成 Hue/Sat、`64³` SourceColor、ChromaKey 与三合一实时专业示波器。 | 细微差异：32³ LUT 输出 RGBA8（最大误差 `1/255`），`.cube` 缓存 64 条（原版 200）。 |
| 9 | `Editroom/Model/EditorModel.swift` | 3,328 | `🟡 部分实现` → `🟡 部分实现` | `editor_model.hpp/.cpp`；`useTimelineActions.ts:1-1152`；`useContextMenus.ts:1-500`；`useProjectTabs.ts:1-606`；`useMediaAssets.ts:1-446`；`types/project.ts:407-1443` | **Wave A/B 大幅跃迁**：TS 全面接入 `resolveOverlapsInProject`、真 2s `Freeze`、联动 `Reverse`、跨 Tab 剪贴板（自动带入素材）、独立 `copyGrade`/`pasteGrade`、`evenOutAudioLevels`、`matchSequence`、`deleteGap`/`closeTrackGaps`、`revealInMedia`、`reloadAssetFromDisk`、`Alt`-克隆、全屏/Loop/Skimming/Recovery。<br>**超越**：一键去静音、健康检查、案例库。 | **【🔴 P0 `R2-P0-3`/`7`/`8`】**检查器 `Gain`/均音量/调速与时间轴拖/裁未展开 `linkID`、Inspector 仅单选；**【🟠 P1】**删在用素材无确认弹窗、左裁拖动递增 `shift+clamp` 毁曲线、缺跨轨 Sticky 与 `pullLeft` 30 步避障、全锁轨兜底硬写 `tracks[0]`、缺 `Open Recent`/`syncFolders`/`makeRoomForTransitions`/`amendLastStep`。 |
| 10 | `Editroom/Model/MediaFolders.swift` | 210 | `🟡 部分实现` → `🟡 部分实现` | `types.hpp:571-578,681-682`；`room_io.cpp:585-604,840-853`；`main/index.ts:301-317`；`useTimelineActions.ts:457-513` | 虚拟分组增删改/移动素材、`hiddenMedia`、MCP `organize_media`、`room_io.cpp:602` 无损透传原版 `extra_fields`。 | 缺真实磁盘目录镜像、`openDirectory`、多层 `MediaTree` 面包屑与自动同步 `pruneFolders`；打开原版磁盘 `folders` 时 `name` 为空。 |
| 11 | `Editroom/Model/Project.swift` | 1,294 | `🟡 部分实现` → `🟡 部分实现` | `types.hpp:1-952`；`room_io.cpp:1-939`；`types/project.ts:1-1577`；`PreviewStagePane.tsx:96-130` | **Wave A/B 进展**：4/5 Schema 兼容补齐（`Levels` Gamma 1.0、`ClipMask` 旋转/反选、`inOut`、`captionFixes`/`magicHistory` 双向）、`DropShadow` `offsetX/Y`、TS `trim` 偏移曲线、`parseTimecodeInput`。<br>**超越**：同轨覆写自动清理孤儿音轨、`preserve_pitch`。 | **【🔴 P0 `R2-P0-5`/`2`】**`CaptionStyle.outline` 冲突与 UI 漏拷 `sourceColor`；**【🟠 P1】**C++ `Clip::trim_head_to`/`tail_to`（`types.hpp:648-660`）与 `sanitize` 未偏移 `transform` 曲线；缺 `reversedFrom`/`makeRoomForTransitions`/`pullLeft`/`carried`/`retime`/`TimeStyle`。 |
| 12 | `Editroom/Model/PromisedMedia.swift` | 165 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | `main/index.ts:301-317`；`useMediaAssets.ts:366-431`；`App.tsx` & `TimelineCanvas.tsx` | macOS `NSFilePromiseReceiver` / Apple Photos 专属；Electron 已以原生多选与 Wave B 外部文件直拖落轨等价覆盖。 | 无平台外缺失。 |
| 13 | `Editroom/Model/SourcePreview.swift` | 101 | `❌ 未实现` → **`✅ 已完整实现`** | `media_probe.cpp` (`render_asset_frame_rgba`)；`addon.cpp` (`renderAssetFrameAsync`)；`main/index.ts:383-406`；`App.tsx:338-377`；`MediaLibraryPane.tsx:174-182`；`TimelineCanvas.tsx:1672-1709`；`PreviewStagePane.tsx:296-323` | **Wave B 从 0 完整打通**：媒体库悬停 65ms 节流与时间轴裁边 50ms 节流实时主屏源帧预览（`SOURCE`/`TRIM` 浮标），防乱序 `sourcePreviewSeqRef`、自动隐去叠加框并在离开/松手立复原。 | 细微瑕疵：`TimelineCanvas.tsx:1679,1697` 倒放/变速裁边未做源时间换算；未优先读 `ScrubCache`。 |
| 14 | `Editroom/Model/SpeedRamp.swift` | 186 | `🟡 部分实现` → `🟡 部分实现` | `types.hpp:238-347,631-641`；`types/project.ts:427-547`；`InspectorEffects.tsx:48-58,286-297,1151-1210` | **Wave A/B 进展**：TS 精确移植 24 段 Simpson 积分 + 40 步二分 `speedRampSourceAt`/`Mirrored`/`clipSourceLength`，修齐前端切裁倒放积分；补齐 `10%–5000%` 对数滑杆；超越支持 WSOLA 保调。 | **【🔴 P0 `R2-P0-3`】**检查器调速/启停 Ramp（`InspectorEffects.tsx:1178,1197`）未 `retime()` 重算 `duration` 与联动伴音，L290 `rampSpan` 用线性计算；缺 `shifted`/`drawn`/`SourceClock`。 |
| 15 | `Editroom/Model/Workspace.swift` | 173 | `🟡 部分实现` → `🟡 部分实现` | `hooks/useProjectTabs.ts:8-606`；`App.tsx:165,1195-1211,1938-1968`；`TopTitleBar.tsx:48-50,202,317-324` | **Wave A/B 大幅跃迁**：Tab 槽位持久化跨重启恢复、Untitled 2.5s `Recovery/` 崩溃保护、单 Tab 与退窗三选确认、打开同 `.room` 路径去重、`Close Other Tabs` 与 `Ctrl+W`/`Ctrl+Tab`。 | **【🟠 P1 `R2-P1-6`】**`App.tsx:1201-1210` `closeOtherTabs` 循环同步调 `requestCloseTab` 存在 `tabsRef` 闭包过期（多干净 Tab 仅关最后一个）与 `pendingCloseTab` 单值覆写；缺 Magic 运行切 Tab 锁与 `libWidth`/`timelineHeight` 持久化。 |
| 16 | `Editroom/Model/ZoomMove.swift` | 222 | `🟡 部分实现` → `🟡 部分实现` | `types.hpp:349-392,648-660`；`room_io.cpp:348-366,447-476`；`media_exporter.cpp:320-385`；`project.ts:32-67,551-616`；`useTimelineActions.ts:585-603`；`InspectorEffects.tsx:187-285,998-1146` | **Wave A/B 大幅跃迁**：全线统一 `"inOut"` 兼容 `"in_out"`；渲染器 1:1 落地 `zoomedOffset`/`clampOffsets` 防出画黑边；TS 补 `fitClipTransform`/`shiftClipTransform`；检查器上线 `X/Y AxisMove` 曲线。 | **【🟠 P1 `R2-P1-7`】**C++ `trim_head_to`/`tail_to`/`sanitize` 未偏移曲线；TS 左裁拖动（`useTimelineActions.ts:598-603`）往返拖销毁原曲线；改 `scale` 未即刻 `clampOffsets()`；`ZoomGraph`/`AxisGraph` 丢弃 `ny`；缺 `scaled(from:to:)`。 |

### 4.3 `Editroom/Engine/`（22 份，编号 17–38，实测 9,358 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 17 | `Editroom/Engine/AudioEnhancer.swift` | 538 | `🟡 部分实现` → `🟡 部分实现` | `native/audio/src/audio_mastering.cpp:209-581,880-1088`；`audio_mixer.cpp:543-592` | 7 阶段棚级 DSP（MMSE-LSA + 可选 DeepFilterNet3 安全 `CreateProcessW`/`posix_spawn` + 互相关对齐 + 7 段音色匹配 EQ + 压缩/扩展 + 10.5kHz 空气感 + `-1dBTP` 限幅），后台异步计算。 | 无 `-voice.wav`/`-rest.wav` 磁盘持久化缓存；无 UI 处理进度回调与取消；缺 Stage5 后二次延迟对齐；倒放片段未自动豁免语音隔离。 |
| 18 | `Editroom/Engine/AudioScrubber.swift` | 169 | `🚀 已超越实现` → `🚀 已超越实现` | `native/audio/src/audio_engine.cpp:29-32,78-98,168-174`；`addon.cpp:800-801` | **超越**：80ms 切片 + 96/160 采样防咔嗒包络，无需预烘 32kHz 文件且无 45 分钟上限，直出 48kHz 实时混音含全部 DSP/EQ/淡化。 | 小项：擦洗时未推送电平表跳动。 |
| 19 | `Editroom/Engine/AudioStream.swift` | 1,169 | `🟡 部分实现` → `🟡 部分实现` | `native/audio/src/audio_engine.cpp:1-258`；`audio_mixer.cpp:124-338,620-896` | **Wave A 根治 P0-1/2**：彻底修复 +6dB 双倍混音与静音/独奏/删轨漏音（`177-200`）；联动音频继承视频转场淡化与 headroom/tailroom 借帧（`224-331`）；实时倒放采样全通（`391-395,702-704`）；miniaudio + RCU 无锁 + WSOLA。 | 无设备热插拔重建；无 `AudioKeepAlive`（18Hz/-90dBFS 防 DAC/蓝牙休眠）；无 `outputLatency` 补偿；无零中断 `spareRenderers`；倒放+WSOLA 相位未反转。 |
| 20 | `Editroom/Engine/CaptionRenderer.swift` | 124 | `🟡 部分实现` → **`✅ 已完整实现`** | `native/media/src/text_renderer.cpp:318-622,721-1062`；`media_exporter.cpp:420-436,850-867` | **Wave B 正式晋级 `✅`**：Win GDI+ 实装卡拉 OK 逐词高亮、4 项自定义色/描边、Reframe 88% 安全区自适应换行、128MB 字节 LRU、动态跟随移/裁/变速/倒放并打通词级 JSON + 双层 fixes + sidecar `.srt`/`.vtt`。 | 细微瑕疵：非 Win `#else`（`624-663`）为色块占位；SRT 导出（`1146-1187`）漏读磁盘词级 JSON；`load_sidecar_srt_cached`（`769-795`）不查 `mtime`。 |
| 21 | `Editroom/Engine/ClipEffects.swift` | 269 | `🟡 部分实现` → `🟡 部分实现` | `composite_layer.wgsl:61-234`；`wgpu_compositor.cpp:776-928,1012-1057`；`color_grade.cpp:444-479,703-740` | **Wave A/B 大幅跃迁**：GPU/CPU 双路径落地 13-tap 轮廓 `DropShadow` pre-pass；`ClipMask` 补齐 `rotation` 与 `keepOutside` 反选；7 色域 Hue/Sat、Levels Gamma、ChromaKey 溢色抑制全通。 | 13-tap 固定双环在 `blur>60px` 有离散重影（弱于 1/4 下采样可分离真高斯）；`ClipMask` 缺向内形态学腐蚀；LUT 仍为 8-bit 32³ RGBA8。 |
| 22 | `Editroom/Engine/CompositionBuilder.swift` | 672 | `🟡 部分实现` → `🟡 部分实现` | `media_exporter.cpp:198-472`；`audio_mixer.cpp:124-338`；`text_renderer.cpp:318-663` | **Wave A/B 进展**：Solid/Text 豁免调色（`346-352`）；音频双倍混音修复+转场借帧；NTSC 有理数帧率；Reframe 两阶段防文字裁切。 | 视频转场（`249-284`）仍固定对称半宽，未同步音频侧 headroom/tailroom 借帧；非 Win 文本占位；缺 10-bit 线性 HDR 合成与活跃轨分段解码。 |
| 23 | `Editroom/Engine/Exporter.swift` | 686 | `🟡 部分实现` → `🟡 部分实现` | `media_exporter.cpp:29-37,474-968`；`addon.cpp:828-1259`；`exportQueue.ts:1-264`；`main/index.ts:735-853`；`ExportModal.tsx:1-632` | **Wave A/B 进展 & 超越**：NTSC 有理帧率、全链路取消与清残片、WAV `-1.1`/MP4 `-1.5 dBTP` 双顶棚、`quality:"web"` 视频档、后台串行队列（进度/ETA/取消/定位）、导出后释放 GPU 池；超越支持 MOV ProRes / HEVC10 / 硬编 / SRT-VTT。 | **【🔴 P0 `R2-P0-1`】**`noAudio` 字段错配致无音频开关 100% 失效、`project:export` 漏传 `quality`/`noAudio`；`exportQueue.ts:206` 漏传 `truePeakDbtp`；`web` AAC 未降 160kbps；无编码后二次复测 LUFS 与 90s 看门狗。 |
| 24 | `Editroom/Engine/FCPXMLExporter.swift` | 484 | `✅ 已完整实现` → `✅ 已完整实现` | `native/core/src/fcpxml_exporter.cpp:1-596`；`addon.cpp:1261-1282`；`ExportModal.tsx:241-250` | 完整输出 FCPXML 1.10（NTSC `Rational`、关联音视频去重、正负 lane、transform/timeMap/volume/title/Solid/transition/marker/HDR）+ RFC 8089 跨平台 URI。 | 无实质缺口。 |
| 25 | `Editroom/Engine/Limiter.swift` | 130 | `🚀 已超越实现` → `🚀 已超越实现` | `native/audio/src/audio_mastering.cpp:96-119,588-723` | **超越**：16-tap 4× Hann-Sinc `TruePeakDetector` + 240 帧前瞻单调队列 + 80ms release + WAV `-1.1`/MP4 `-1.5` 双顶棚 + 零整轨拷贝原地限幅（省 50% 内存）。 | 无缺失。 |
| 26 | `Editroom/Engine/Loudness.swift` | 190 | `✅ 已完整实现` → `✅ 已完整实现` | `native/audio/src/audio_mastering.cpp:729-874`；`audio_mixer.cpp:368-422,670-685` | EBU R128 / ITU BS.1770-4 双门控测量、4 轮迭代归一、对白闪避包络参数 100% 对齐。 | 无缺失。 |
| 27 | `Editroom/Engine/MediaStore.swift` | 872 | `🟡 部分实现` → `🟡 部分实现` | `media_probe.cpp:328-1246`；`addon.cpp:188-341,447-520,625-763`；`useMediaAssets.ts:1-446` | **Wave B 进展**：8 线程并发探测 + 零 FFmpeg 静图头直读、`extract_filmstrip_jpegs` + `render_asset_frame_rgba`、`reloadAssetFromDisk`、离线检测、ObjectURL 跨 Tab GC、后端 `WaveformData::mirrored()`。 | **【🔴 P0 `R2-P0-2`】**`useMediaAssets.ts:345-352,386-396` 丢弃 `sourceColor`；无 `.wave` 磁盘缓存与独立 L/R 波形；无自动 `FileStamp` 轮询；无导入后 3s 后台预热；缩略图/胶片/源帧未转色；`useMediaAssets.ts:314` 胶片条硬截断前 6 个。 |
| 28 | `Editroom/Engine/Meters.swift` | 140 | `🟡 部分实现` → `🟡 部分实现` | `audio_engine.hpp:18-30`；`audio_engine.cpp:184-256`；`addon.cpp:810-825`；`PreviewStagePane.tsx:16-94,425-436`；`App.tsx:423-488` | **Wave B 大幅跃迁**：Master L/R 升级为真 `-60..0 dBFS` 16 段 LED Canvas + 1.2s PeakHold + 18 dB/s 弹道 + `-0.1 dBFS` 削波锁存复位，彻底清除假电平 `0.35/0.32`。 | **【🟠 P1 `R2-P1-11`】**缺分轨电平表 `tracks[UUID]`（`AudioMeterSnapshot` 无轨峰值数组，时间线轨头无 LED 表）；擦洗期间未推电平快照。 |
| 29 | `Editroom/Engine/PlaybackEngine.swift` | 1,258 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/renderer/src/App.tsx:295-388,1019-1145`；`addon.cpp:546-691,783-826` | **Wave B 进展**：修复默认播完即停 + 显式 `Loop` 开关；补齐 `showStill` 悬停/裁边源帧预览；预览自适应升至 `1280×720`；J/K/L 多倍速/倒放梭播。 | 未接 `ScrubCache` 拖拽合成通路；非 1x 梭播无声；无双播放器无闪热切与播中改剪热换；IPC 每帧回传 RGBA 封顶 720p/8-bit SDR；缺 0.25s 卡死自愈 `healIfStuck()`。 |
| 30 | `Editroom/Engine/ReadGuard.swift` | 224 | `🟡 部分实现` → `🟡 部分实现` | `media_engine.hpp:19-33`；`media_probe.cpp:26-56`；`addon.cpp:57,437-439,789-797,2253-2255` | **Wave A 进展**：`PlaybackGate::end_playback()` 无锁 CAS 修复下溢；`addon.cpp` 用 `playback_gate_held` 原子防重入并在 Cleanup 自动释放。 | **【🟠 P1 `R2-P1-3`】**`wait_until_idle()` 全仓仅死代码 `scrub_cache.cpp:248` 调 1 次，所有真实后台重活均未让路；缺 3 并发 `BlockingWork`、15s `StallGuard` 与 3s `VideoFrameSampler`。 |
| 31 | `Editroom/Engine/Reverser.swift` | 464 | `🟡 部分实现` → `🟡 部分实现` | `hw_decoder.cpp:176-245,488-545`；`audio_mixer.cpp:391-395,701-705`；`media_probe.cpp:1117-1246`；`TimelineCanvas.tsx:672,695,800` | **Wave A 进展 & 超越**：实时音频倒放全通（零预烘代理磁盘等待）；`VideoDecoderStream` 192MB/32 帧 GOP 环形缓存；后端 `extract_waveform` 备妥镜像。 | **【🟠 P1 `R2-P1-5`】**`TimelineCanvas.tsx:672,695` Filmstrip 与波形未按 `c.reversed` 镜像、`main/index.ts:523` 未转发 `reversed`；倒放+WSOLA 相位未反转；缺前块 GOP 后台预取与 10-bit 保留。 |
| 32 | `Editroom/Engine/SceneTags.swift` | 393 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/media_intelligence.cpp:84-127,1137-1292` | JSON 缓存（`Scenes/*-3.json`）、词干匹配、`shows`/`matching`/`top`、39 同义词、8 项视觉统计启发式 + `note_media` 代理备注。 | 未接本地 ONNX 视觉模型（无人物/物体/场景识别）；无 12 词摘要；同义词仅 39 条（原版 130+）；无 `PlaybackGate` 让路队列。 |
| 33 | `Editroom/Engine/ScrubCache.swift` | 220 | `🟡 部分实现` → `🟡 部分实现` | `media_engine.hpp:161-190`；`native/media/src/scrub_cache.cpp:1-359` | Win32 `MapViewOfFile` / POSIX `mmap` 单文件 `.scrub` 12fps MJPEG 编解码与随机读（CLI `--selftest` 覆盖）。 | **【🟠 P1 `R2-P1-4`】**100% 孤岛死代码（`addon`/`exporter`/`desktop` 0 调用）；`build()` 全片攒内存 `vector` 有 OOM 风险；缺 6GB 磁盘 LRU 与 `SourceColor`。 |
| 34 | `Editroom/Engine/ScrubStrips.swift` | 123 | `❌ 未实现` → **`🟡 部分实现`** | `media_probe.cpp:666-945`；`addon.cpp:693-763`；`main/index.ts:408-431`；`useMediaAssets.ts:178-210,300-318`；`MediaLibraryPane.tsx:166-183`；`TimelineCanvas.tsx:655-685` | **Wave B 脱红落地**：单次顺序解码 + 复用 MJPEG 编码 `extract_filmstrip_jpegs`（10 帧 `13.9–17.1ms`）+ N-API/IPC 端到端驱动媒体库悬停擦洗与时间线多帧胶片条。 | 无 `.strip` 磁盘持久化（重启重抽）；固定 8 帧/160px（原版 24–120 帧/480px）；`useMediaAssets.ts:314` 硬截断 `slice(0,6)`；缺 `PlaybackGate` 与 `SourceColor` 转色。 |
| 35 | `Editroom/Engine/SourceColor.swift` | 311 | `🟡 部分实现` → `🟡 部分实现` | `media_probe.cpp:284-324,411`；`color_grade.cpp:485-701`；`room_io.cpp:294,315-318`；`wgpu_compositor.cpp:76,379-424`；`media_exporter.cpp:409`；`useMediaAssets.ts:345-352,386-396` | **Wave A 打通后端**：自动探测 HLG/PQ/AppleLog/AppleLog2、`.room` 持久化、注入 GPU 32³ LUT 与 CPU 兜底转换矩阵全通。 | **【🔴 P0 `R2-P0-2`】**`useMediaAssets.ts` 漏拷 `sourceColor` 致 UI 导入退化为 `Standard`；缩略图/胶片/源帧缺转色致色差；仍 8-bit RGBA8 + 32³ 8-bit LUT，无 10-bit HLG 合成。 |
| 36 | `Editroom/Engine/TimelineCompositor.swift` | 439 | `🟡 部分实现` → `🟡 部分实现` | `composite_layer.wgsl:1-234`；`wgpu_compositor.cpp:704-1136`；`media_exporter.cpp:221-458,796-873` | **Wave A/B 进展**：GPU/CPU 13-tap 轮廓 `DropShadow`、旋转/反选 `ClipMask`、Solid/Text 豁免调色、`SourceColor` 注入、全画幅遮挡剔除、Reframe 两阶段分离、导出后 `purge_transient_pools()`。 | 全程 8-bit `RGBA8Unorm`（无 `RGBA16Float` 线性 HDR 合成）；FSR1 仅整画幅后置而非逐图层；每帧回读 CPU 经 IPC 传；视频转场无媒体借帧。 |
| 37 | `Editroom/Engine/Transcripts.swift` | 387 | `🟡 部分实现` → `🟡 部分实现` | `media_intelligence.cpp:315-377,548-1131`；`addon.cpp:2084-2221`；`text_renderer.cpp:721-767,935-992` | **Wave A/B 进展**：彻底清除 `std::system()` 改为安全 `CreateProcessW`/`posix_spawn` + 180s 超时；词级 JSON 接通卡拉 OK 字幕；纯 C++20 VAD 兜底 + sidecar 自动融合。 | **【🟠 P1 `R2-P1-14`】**`media_intelligence.cpp:816-835` 读缓存不查 `opts.language`；未接 `PlaybackGate`；需自配 `whisper.cpp`；缺 `snippet()` 三段高亮摘要与插队队列。 |
| 38 | `Editroom/Engine/Upscaler.swift` | 96 | `🟡 部分实现` → `🟡 部分实现` | `fsr1_upscale.wgsl`；`wgpu_compositor.cpp:704-718,1138-1281`；`media_exporter.cpp:653-656,827-828,868-870` | **Wave B 进展**：导出后自动调用 `purge_transient_pools()` 释放临时 GPU 池；纯 WGSL FSR 1.0（EASU+RCAS）跨平台通用。 | 仅整画幅后置超分而非逐图层按缩放比超分（`scale>1.05` 或低分素材先超分）；8-bit `RGBA8Unorm` 非 16-bit 浮点。 |

### 4.4 `Editroom/Magic/`（21 份，编号 39–59，实测 7,307 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 39 | `Editroom/Magic/AgentPresence.swift` | 122 | `✅ 已完整实现` → `✅ 已完整实现` | `apps/desktop/src/renderer/src/components/MagicShowOverlay.tsx:144-153,865-872,1335-1346,1422-1434` | 12s 停留 + 500ms 渐隐 + `sin(t*2.2+hash%7)*2` 轻浮 + `take()` 无缝续飞，多 Agent 同屏独立驻留。 | 无实质缺口。 |
| 40 | `Editroom/Magic/AutoPlanner.swift` | 401 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/beat_and_quality.cpp:723-1023` | 7 维框架、4 拍小节起始与能量窗寻优、按时间排序、防连续同源、自动曝光修正、A2 音乐裁尾淡出与原声压 `-16dB`。 | 未接入 `LocalRecipe` 配方参数；缺口播防腰斩与 `LocalCaptions.addToCut` 联动；因 `MediaAnalyzer` 缺 `faces`/`aesthetic` 真值致人像美学加权未生效；缺自动日期标题。 |
| 41 | `Editroom/Magic/LocalAdd.swift` | 218 | `❌ 未实现` → **`🟡 部分实现`** | `native/ai/src/magic_fastpath.cpp:590-835` | **Wave A 脱红落地**：中英双语位置词（片头/片尾/播放头/第 1–5 个/时间码/`@selected`/`@clip:`/`@marker:`/`@in-out`）、自动选未用库素材、中位时长 2–5s 取源中段、下游右移与跨段切开。 | **【🟠 P1 `R2-P1-12`】**跨段重建右半段（`L816-830`）用 `add_clip` 丢原片段调色/变换/特效/变速且不能切 Solid/Text（应改用 `split_clip`）；固定插 `"V1"`（`L805`）未自动寻空/新建音轨避让音乐。 |
| 42 | `Editroom/Magic/LocalBrain.swift` | 441 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/magic_fastpath.cpp:1234-1666` | **Wave A 进展 & 超越**：补回 `"Faded"` Look（`L1342`）；覆盖 10+ 垂类零 Token 规则且原生中英双语；Tier 2 支持本机 Ollama/LM Studio 与免 Key CLI。 | 离线 Tier 1 仍为关键词/正则路由，缺结构化多槽 `LocalRecipe` 语义抽取（自由组合长句须走 Tier 2）。 |
| 43 | `Editroom/Magic/LocalCaptions.swift` | 70 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/magic_fastpath.cpp:1440-1452`；`text_renderer.cpp:899-1006` | 底层已升级动态绑定源片段 + 卡拉 OK；快路径支持中英开关与删除字幕。 | 缺 `wantedWithCut`（新建剪辑顺带加字幕自动触发转写并合并单撤销步）；快路径开字幕前未自动调离线 ASR。 |
| 44 | `Editroom/Magic/LocalCombined.swift` | 53 | `❌ 未实现` → **`🟡 部分实现`** | `native/ai/src/magic_fastpath.cpp:1668-1860` | **Wave A 脱红落地**：保护短语表（`teal and orange`、`zoom in and out` 等）+ 引号感知分句器 `split_combined_clauses` + 复合串联 + `sim_end` 片尾时间推演。 | 状态演进局限：`L1815` 各子句均基于同一初始不可变 `project` 快照规划，未在内存副本上顺序 apply（后句无法感知前句新建/删改的 clip ID）。 |
| 45 | `Editroom/Magic/LocalImprover.swift` | 631 | `❌ 未实现` → **`🟡 部分实现`** | `native/ai/src/magic_fastpath.cpp:837-1232` | **Wave A 脱红落地**：幅面切换、同源 `>50%` 去重、删最弱 25%（保底 4 镜）、缩剪/6 轮延长（`growing`）、关空隙 + 音乐裁尾 1.5s 淡出、去重重叠标题、音频 `-16dB`、统一常用 Look。 | **【🔴 P0 `R2-P0-4` 必炸】**`L1006,1144,1151` 发出不存在的工具 `"remove_clip"`（真名 `"delete_clips"`）；**【🟠 P1 `R2-P1-12` 假闭环】**响度拉平仅读 `gain_db` 中位数未测音频 RMS/LUFS、`shot_score` 未接 `MediaAnalyzer`；缺 `keepOnly`/`takeOut`、卡点对齐、曝光均衡与运动峰自动铺 SFX。 |
| 46 | `Editroom/Magic/LocalPointed.swift` | 351 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/magic_fastpath.cpp:1234-1666` | 支持 `@selected`/`@clip:`/`@track:` 指向片段执行调色、Look、速度、缩放、变速斜坡、静音、音量、转场、切分。 | 缺时间区间指代（`from 0:12 to 0:18`）删段/局部调色、排除式选择、标题改词/改字号快路径与 `reorder()` 镜头重排。 |
| 47 | `Editroom/Magic/LocalRamp.swift` | 82 | `❌ 未实现` → **`✅ 已完整实现`** | `native/ai/src/magic_fastpath.cpp:454-588` | **Wave A 从 0 完整闭环**：1:1 复刻 `at_cuts` 切点 400% 变速斜坡与片段内围绕播放头/中点 20% 源长 + 10% 缓入缓出慢/加速，原生中英双语与自定义倍率。 | 无实质缺口。 |
| 48 | `Editroom/Magic/LocalSpeech.swift` | 79 | `🚀 已超越实现` → `🚀 已超越实现` | `native/ai/src/media_intelligence.cpp:811-1041`；`silence_cutter.cpp:83-331` | **Wave A 加固 & 超越**：改用 `CreateProcessW(CREATE_NO_WINDOW)`/`posix_spawn` 消除注入；纯 C++20 48kHz RMS 静音跳剪（`remove_silences`）零 ASR 依赖跨语种 + 多后端转写。 | 无实质缺口（未装 `whisper.cpp` 时自动退回 VAD 槽位，不识英语口癖 `"um"`）。 |
| 49 | `Editroom/Magic/LocalTitle.swift` | 88 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/magic_fastpath.cpp:98-119,1504-1523` | **Wave A 进展**：补齐 `at the end`/`outro`/`片尾`、`at the start`/`intro`/`片头` 与手打时间码（`0:12`/`12s`）定位；自动挑顶层空视轨。 | 时长固定 `3.0s` 未按 `clamp(editLen*0.25,1,3)` 自适应；未自动设 130 字号与 `0.4s/0.5s` 淡入淡出。 |
| 50 | `Editroom/Magic/LocalZoom.swift` | 73 | `❌ 未实现` → **`✅ 已完整实现`** | `native/ai/src/magic_fastpath.cpp:388-452` | **Wave A 从 0 完整闭环**：完整复刻中英双语 `zoom in/out/inOut/remove`、比例（`2x`/`1.5x`/`150%`）、`linear/steady` 开关、顶层可变换片段定位与 `set_transform` 透传。 | 无实质缺口。 |
| 51 | `Editroom/Magic/MagicAgent.swift` | 794 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/main/magicOrchestrator.ts:1-1417` | **Wave A 重大突破 & 超越**：新增免 Key 直驱本机 `claude -p --output-format stream-json` 与 `codex exec --json` 适配器（注入 `?draft=` + 流式上报）；升级 7 步专业影视剪辑师 System Prompt；超越支持 Ollama/LM Studio/OpenAI 兼容 API。 | 缺模型推理强度 Effort（`low..max`）UI 与透传；缺 CLI 401 自动弹登录并续跑 `lastRun`；缺后台完成任务栏提醒；HTTP API 循环上限 8 轮且屏蔽 `download_media`（`L367`）。 |
| 52 | `Editroom/Magic/MagicHistory.swift` | 24 | `🟡 部分实现` → **`✅ 已完整实现`** | `room_io.cpp:608-649,763-764,878-880`；`project.ts:664-713`；`MagicBar.tsx:617-633`；`App.tsx:1922-1926` | **Wave A/B 晋级 `✅`**：完整双向 `.room` 兼容（`prompt/text`、`mode/tab`、`time/date` 含 Apple 2001 Epoch 互转）、忽略大小写去重置顶、20 条上限与 `ArrowUp/Down` 翻阅。 | 微瑕：`MagicBar.tsx:433` 提前记历史，若延迟 Show 中途按 Esc 回滚未撤回该条历史。 |
| 53 | `Editroom/Magic/MagicMentions.swift` | 339 | `🟡 部分实现` → `🟡 部分实现` | `MagicBar.tsx:33,156-226,643-684`；`native/ai/src/magic_fastpath.cpp:98-119,187-333` | **Wave B 进展**：前端与快路径补齐 `@in-out`、`@folder:`、基础时间码与蓝色药丸；前端展示同名 `·2/·3`。 | **【🟠 P1 `R2-P1-2` 脱节 Bug】**后端 `magic_fastpath.cpp:264-308` 未拆解 `·N` 直接子串 `find()` 致 `@clip:foo·2` 100% 匹配失败；缺 `between A and B` 区间、`@folder:x:only` 与 `markersAsTimes`。 |
| 54 | `Editroom/Magic/MagicPlan.swift` | 424 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/magic_fastpath.cpp:2280-2620`；`MagicShowOverlay.tsx:710-773` | `build_magic_show_diff` 按 `remove → place → edit → grade → transition → audio` 6 桶合成结构化 `planOps` 与 `ghostClips`。 | 仍无真 DAG 依赖图（`MagicTask.after`）与 `Choreographer` V2 长手柄粗剪分镜编排；动画期非逐帧修改真实模型（末尾原子 commit）。 |
| 55 | `Editroom/Magic/MagicShow.swift` | 1,645 | `🟡 部分实现` → `🟡 部分实现` | `hooks/useMagicChoreography.ts:1-691`；`MagicShowOverlay.tsx:1-1461`；`magicOrchestrator.ts:857-874,1286-1327` | **Wave A 根治 P0-6**：延迟提交（演播结束才 `commitMagicDraft`）+ 全阶段全局 capture `Escape`/Stop 立即 `discardMagicDraft` 与双端回滚 `preShowSnapshotRef` 零残留；64 黄金角蜂群完整渲染。 | **【🟠 P1 `R2-P1-13`】**`MagicShowOverlay.tsx:722` `gradeCards.length < 4` 仍硬帽截断未做 4 槽循环；`1038-1047` 缺后台标签页 `setTimeout` 兜底；演播期缺工作区 `pointer-events:none` 防误触锁。 |
| 56 | `Editroom/Magic/MagicThinking.swift` | 640 | `✅ 已完整实现` → `✅ 已完整实现` | `MagicThinkingOverlay.tsx:1-794`；`useMagicChoreography.ts:283-358`；`magicOrchestrator.ts:770,796,939,1182` | 完整复刻全状态机、SVG 挖空、10-bucket `DotField`、蚂蚁线幽灵、`MagicLock` 弹跳，并新增 CLI 实时流式工具活动反馈。 | 无实质缺口。 |
| 57 | `Editroom/Magic/MCPDraft.swift` | 334 | `🟡 部分实现` → **`✅ 已完整实现`** | `mcp_engine.cpp:93-210,570-577,804-856`；`magic_fastpath.cpp:2280-2620`；`magicOrchestrator.ts:857-874`；`useMagicChoreography.ts:255-268,368-391` | **Wave A 晋级 `✅` & 超越**：补全延迟提交 + Esc/Stop 零污染丢弃；`?draft=<token>` 隔离、独立撤销/重做、diff 合成与公开 `draft_session` 5 动作（超越原版）。 | 轻微差异：结果态差分合成视觉等价于原版多 ripple 合并优化。 |
| 58 | `Editroom/Magic/MediaAnalyzer.swift` | 459 | `🟡 部分实现` → `🟡 部分实现` | `native/ai/src/beat_and_quality.cpp:186-717`；`mcp_tools_media_ai.cpp:428-473` | STFT 节拍/BPM/4 拍小节、锐度/曝光/运动/色彩度/截图判定与磁盘缓存完整；Wave B `analyze_media` 补齐回传 `filmed`。 | `faces` 恒 `0`、`aesthetic` 恒空（未接本地 ONNX 人脸/美学模型）；`beat_and_quality.cpp:582` 仍读文件 `last_write_time` 而非容器 `creation_time`；缺视频后台全量预热。 |
| 59 | `Editroom/Magic/MediaNotes.swift` | 39 | `✅ 已完整实现` → `✅ 已完整实现` | `native/ai/src/media_intelligence.cpp:1195-1200,1294-1326` | FNV-1a 内容签名本地持久化 `media_notes.json`，与 `note_media`/`list_media`/`search_media` 完整联动。 | 无实质缺口。 |

### 4.5 `Editroom/MCP/`（6 份，编号 60–65，实测 2,719 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 60 | `Editroom/MCP/AgentConnect.swift` | 471 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/main/agentConnect.ts:1-278` | **Wave A 进展**：Claude Desktop 自动补传 `--launch "${desktopExe}"`（`L225`）；Codex 写前生成 `config.toml.before-editroom` 备份（`L193`）并写 `tool_timeout_sec=300` / `startup_timeout_sec=30`（`L203-204`）。 | **【🟠 P1 `R2-P1-13`】**`disconnectAgentClient('claudeCode')`（`L240-250`）仍手改 `~/.claude.json` 未调 `claude mcp remove`；`locateDesktopExe()`（`L54-57`）打包/开发态未区分；缺 `followMove()` 自愈与 `claudeAppOff` 软断连开关。 |
| 61 | `Editroom/MCP/ContactSheet.swift` | 70 | `✅ 已完整实现` → `✅ 已完整实现` | `native/ai/src/media_intelligence.cpp:449-542` | 1–12 帧网格 JPEG + 5×7 点阵时间戳叠印 + 指定时间点抽帧 + 静图 768px 直出，零系统字体依赖。 | 无实质缺口。 |
| 62 | `Editroom/MCP/MCPBridge.swift` | 125 | `✅ 已完整实现` → `✅ 已完整实现` | `native/mcp/src/mcp_transport.cpp:415-614`；`apps/desktop/src/main/agentConnect.ts:225` | stdio↔Streamable HTTP 桥接、离线握手、`--launch` 无焦点自启并重放 `held_hello`、`--from` 透传；Wave A 已由 `agentConnect.ts` 补传 `--launch` 完成上下游接线；超越支持 `chunked` 与 `--mcp-serve`。 | 无实质缺口。 |
| 63 | `Editroom/MCP/MCPServer.swift` | 377 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/main/mcpServer.ts:230-751`；`native/mcp/src/mcp_transport.cpp:150-414` | Loopback 白名单 + DNS Rebinding 防护 + 端口退避 + Session 追踪；Wave B 无头端 `mcp_transport.cpp:230-265,372-382` 落地 16 路并发与 `claude-app -32001` 软断连。 | **【🟠 P1 `R2-P1-1` 半吊子接线】**桌面端实际监听 `:47920` 的 `mcpServer.ts:333-338` **零实现** `X-Editroom-From: claude-app` `-32001` 且 `setEnabled(false)` 直接停服，未对内置 Magic 保留 `?draft=` 通路。 |
| 64 | `Editroom/MCP/MCPTools.swift` | 1,566 | `🚀 已超越实现` → `🚀 已超越实现` | `mcp_schemas.cpp`；`mcp_engine.cpp`；`mcp_tools_timeline.cpp`；`mcp_tools_media_ai.cpp`；`mcp_tools_effects_export.cpp` | **超越（65 vs 44 工具，原版完整及以上由 79.5% 跃升至 93.2%）**：Wave A/B 推进 6 项原版工具升档，新增 21 项独创工具覆盖全软件操控，详见第五章逐项复验。 | 仅余 3 项原版工具（`#3 import_media`、`#5 analyze_media`、`#37 set_title_style`）及 4 处极小回显/校验瑕疵。 |
| 65 | `Editroom/MCP/MediaDownload.swift` | 110 | `🟡 部分实现` → **`✅ 已完整实现`** | `native/mcp/src/mcp_tools_media_ai.cpp:23-67,188-425` | **Wave A 正式晋级 `✅`**：全面替换 `std::system` 为 `CreateProcessW(CREATE_NO_WINDOW)`/`posix_spawnp` 放行含 `&` URL；完整落地超时、200MB 限制、Content-Type 拒 HTML/JSON/text、`probe_media_file` 验含音轨且 `>=1s`、RAII `TempFileGuard` 清理残片、防重名编号与 `Sources.txt` 记录 `source_page`/`licence`。 | 轻微差异：统一落盘 `ai_cache_root()/Downloads` 非项目旁 `Downloaded Music/`；未按 MIME 二次推后缀、未设 `User-Agent: Editroom`。 |

### 4.6 `Editroom/UI/`（17 份，编号 66–82，实测 13,702 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 66 | `Editroom/UI/ContentView.swift` | 414 | `🟡 部分实现` → `🟡 部分实现` | `App.tsx:136,164-165,293,1443`；`TopTitleBar.tsx:120-340`；`utils/shortcuts.ts:1-308`；`useEditorShortcuts.ts:1-343`；`MagicThinkingOverlay.tsx` | **Wave B 进展**：全屏监视器 `F`/`Esc`；50 项可自定义快捷键；思考期锁屏；6 语种 × 5 主题零溢出。 | `libWidth`/`timelineHeight` 未持久化（`App.tsx:164-165`）；`MagicShow` 演播期未对工作区加 `pointer-events:none` 锁；快捷键缺 10 项动作与空按 `Esc` 清选区回选择工具。 |
| 67 | `Editroom/UI/EditroomAlert.swift` | 110 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | React Modal / Electron `dialog` / `useDialogA11y.ts` | macOS AppKit `NSAlert` 暗色文字修复补丁，HTML/Electron 原生模态框等价替代。 | 无。 |
| 68 | `Editroom/UI/ExportProgress.swift` | 128 | `❌ 未实现` → **`✅ 已完整实现`** | `ExportProgressPill.tsx:1-234`；`main/exportQueue.ts:1-264`；`main/index.ts:784-852` | **Wave A 从 0 完整闭环 & 超越**：顶栏环形进度胶囊、百分比、ETA、`+N` 排队徽标、取消、完成/失败/取消态、下拉任务列表、`Show in Explorer`、`Clear Finished`；超越提供 FIFO 队列与响度 LUFS 回显。 | 细微差异：历史保留 20 条、`exportQueue.ts:206` 漏传 `truePeakDbtp`。 |
| 69 | `Editroom/UI/ExportSheet.swift` | 803 | `🟡 部分实现` → `🟡 部分实现` | `ExportModal.tsx:1-632`；`main/index.ts:750-852`；`main/exportQueue.ts:175-180`；`native/addon/src/addon.cpp:861-915` | **Wave B 大幅跃迁 & 超越**：内嵌实时帧预览 + Scrub 滑条 + 所见即所得拖拽 Reframe 裁剪框、`1440p`、`High/Web`、`No Audio` UI、预估体积、FCPXML 1.10 摘要；超越支持 MOV ProRes / HEVC10 / HDR / SRT-VTT。 | **【🔴 P0 `R2-P0-1` 假接线】**`main/index.ts:836` 传 `noAudio: true` 而 `addon.cpp:869,915` 只认 `includeAudio`，致 `No Audio` 开关 100% 失效，`project:export:765-777` 更漏传 `quality`/`includeAudio`；缺弹窗独立实时播放（`PreviewPlayer`）、内联目录记忆与覆写提示。 |
| 70 | `Editroom/UI/InspectorView.swift` | 3,730 | `🟡 部分实现` → `🟡 部分实现` | `InspectorPane.tsx:1-764`；`InspectorEffects.tsx:1-1323`；`InspectorPrimitives.tsx:1-350`；`InspectorTextSolid.tsx:1-394`；`InspectorCaptions.tsx:1-513`；`ColorWheel.tsx:1-108`；`VideoScopesPanel.tsx`；`useTimelineActions.ts:515-552` | **Wave B 大幅跃迁 & 超越**：Sequence 宽高/FPS/HDR 编辑、色轮亮度条、独立 `Transitions (In/Out)` + `Fade` 4 曲线、独立 `Drop Shadow`、`X/Y AxisMove`、`Speed 10%-5000%` 对数滑杆、系统全字体 `FontPicker`、直输+`↑↓` `ParamValueInput`、记忆折叠 `CollapsibleSection`；超越 3 合 1 实时示波器 + 离线 ASR + SRT/VTT。 | **【🔴 P0 `R2-P0-6`】**`ColorWheel.tsx:94-103` 亮度滑杆存 `-1..1` 与 C++ `-100..100` 错位 100 倍；**【🔴 P0 `R2-P0-3`/`8`】**调 `Gain`/调速不联动伴音且调速不 `retime`，除 `ColorGrade` 外全属性假多选；**【🟠 P1】**`ZoomGraph`/`AxisGraph` 丢弃 `ny`、缺顶栏 `+ Add Effect`/`⋯`、缺除 Color 外区块 Copy/Paste、`Levels` 不可拖三线、`Voice Isolation` 缺进度百分比。 |
| 71 | `Editroom/UI/LibraryView.swift` | 924 | `🟡 部分实现` → `🟡 部分实现` | `MediaLibraryPane.tsx:1-612`；`useContextMenus.ts:371-490`；`useMediaAssets.ts:156-365` | **Wave B 大幅跃迁 & 超越**：Grid/List 双视图持久化、Ctrl/Shift 多选批拖、悬停多帧擦洗 + 主画布 `SourcePreview`、离线红标、`Reveal in Media` 闪烁、完整右键（含 `Delete from Media`）；超越内置 5 大案例库、示例包、类型胶囊与 BPM 徽标。 | 缺语音搜索台词摘录 `SaidLine` 与路径 `PlaceLine`；仅虚拟扁平分组缺真实磁盘目录树；`+Text`/`+Solid` 不能从素材库拖拽落轨；点空白处不清空多选。 |
| 72 | `Editroom/UI/MagicPopover.swift` | 1,497 | `🟡 部分实现` → `🟡 部分实现` | `MagicBar.tsx:1-878`；`MagicNotePopover.tsx:1-133`；`McpAgentsModal.tsx:1-256` | **Wave B 进展 & 超越**：多行自适应、草稿跨关保留、`@selected` 预填、8 类 `@` 补全（含 `@in-out`/`@folder:`/重名 `·2`）、`↑/↓` 历史循环、Draft Diff 审阅 + `MagicShow` + `Esc` 零残余撤回、`MagicNotePopover` Markdown 链接；超越多本机/云 LLM + CLI 扫描。 | 缺顶栏 Claude/ChatGPT/Local 三切换与 `EffortChip`；缺分类 `IdeasMenu`（点击芯片 `L694-697` 立即执行非填入编辑）；禁用空输入直跑自动剪辑（`L661`）；缺 `@media:audio`/`@clip:text` 二级筛选与 `@folder:x:only`。 |
| 73 | `Editroom/UI/MentionField.swift` | 197 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/src/renderer/src/components/MagicBar.tsx:560-655` | **Wave B 进展**：2–6 行自适应 `textarea`、`Shift+Enter` 换行、`Enter` 提交、CJK IME 防护、下方 `.magic-mention-pill` 胶囊展示。 | 缺输入框原地富文本着蓝加粗 `@mention` 与 `MagicTimes` 高亮；缺 `Esc` 抑制当前 `@` 位置的 `dismissed` 守卫（`L610-614` 关菜单继续打字 `L581` 复弹）。 |
| 74 | `Editroom/UI/PreviewView.swift` | 611 | `🟡 部分实现` → `🟡 部分实现` | `PreviewStagePane.tsx:1-446`；`ViewerOverlay.tsx:1-349` | **Wave B 大幅跃迁 & 超越**：自适应 720p、全屏 `F`、`Fit/25%/50%/100%/200%` 缩放平移、直输 `TimecodeField`、5 键传输 + `Loop (L)`、16 段 `-60..0 dBFS` LED 电平表 + PeakHold + `CLIP`、空轴引导、`SOURCE/TRIM` 源帧浮标；超越安全区/三分线 Guides 与数值 HUD。 | **【🟠 P1 `R2-P1-9`】**`ViewerOverlay.tsx:119-123,207-227,303-322` Mask 框未处理 `mask.rotation` 旋转投影与逆旋转拖拽、缺 6px 正方形黄色磁吸；平移未适配 `AxisMove` 起点与防黑边；无 HDR/EDR 输出；缺 `0:05.50` 简明秒格式。 |
| 75 | `Editroom/UI/SettingsView.swift` | 927 | `🟡 部分实现` → `🟡 部分实现` | `SettingsModal.tsx:1-233`；`ShortcutsModal.tsx:1-210`；`McpAgentsModal.tsx:1-256` | **Wave B 进展 & 超越**：50 项自定义快捷键录制/搜索/冲突抢占/重置、4 端 MCP 一键连接、5 主题 + 6 语种热切 + Whisper 路径配置。 | 未统一 4 Tab 设置窗；缺主题微缩预览卡（`ThemePreview`）、时间格式开关、Media 默认视图、Auto-save 开关、隐藏 Magic（`magicEnabled`）、Skimming 起点、`OwnAgentRow` 与 `Updates` 页。 |
| 76 | `Editroom/UI/TabStrip.swift` | 226 | `🟡 部分实现` → **`✅ 已完整实现`** | `TopTitleBar.tsx:122-327`；`useProjectTabs.ts:190-360`；`useEditorShortcuts.ts:279-290` | **Wave B 正式晋级 `✅`**：ResizeObserver 自动溢出折叠 `N more ⌄`（始终保活当前 Tab）、右键 `Close Tab / Close Other Tabs`、脏标记弹窗、`Ctrl+W`/`Ctrl+Tab`/`Ctrl+Shift+Tab`、`+` 新建。 | 极细微差异：单 Tab 保留药丸背景、固定 `128px` 估算溢出（另 `closeOtherTabs` 多 Tab 闭包 Bug 归口 `Workspace`/`R2-P1-6`）。 |
| 77 | `Editroom/UI/Theme.swift` | 503 | `🚀 已超越实现` → `🚀 已超越实现` | `styles/theme.css:1-160`；`App.tsx`；`Icons.tsx` | **超越**：1:1 复刻 Dark/Grey/Amber/Light + `System` 自动跟随（同步原生 `titleBarOverlay`），叠加 6 语种、AI Choreography、示波器与 `prefers-reduced-motion`。 | 仅缺全局 `TimeStyle`（时间码 vs 简明秒）状态切换。 |
| 78 | `Editroom/UI/TimelineCanvas.swift` | 2,482 | `🟡 部分实现` → `🟡 部分实现` | `TimelineCanvas.tsx:1-2144`；`useTimelineActions.ts:576-712`；`useContextMenus.ts:132-369`；`useMediaAssets.ts:178-319` | **Wave B 大幅跃迁 & 超越**：C1 字幕轨 + 双击编辑、音频 Gain 横线拖调与双击归零、Marker 点击浮窗与拖动、In/Out 端柄与转场边拖、`Alt` 复制幽灵、边缘自动滚屏、8 帧 Filmstrip、Skim 悬停出画、裁边源帧预览、空白轨与片段完整右键、外部 OS 文件直拖落轨；超越集成去静音。 | **【🔴 P0 `R2-P0-7`】**`TimelineCanvas.tsx:1387-1437` 拖/裁/Alt 复制未展开 `linkID` 伴音联动、多选裁边退化为单选、多选拖锁死 `origTrackID`、`Alt` 复制丢 `linkID`；**【🟠 P1】**`trim-left` 无 Sticky、无碰撞红边 `trimBlockers`、倒放 Filmstrip/波形未镜像、转场仅画入片段左半侧、Fade 画直线非曲线、Filmstrip 未套 LUT、Skim 无声、剪刀用 `crosshair`。 |
| 79 | `Editroom/UI/TimelineLayout.swift` | 101 | `🟡 部分实现` → `🟡 部分实现` | `TimelineCanvas.tsx:57,265-273`；`TimelineToolbarAndHeaders.tsx:8` | **Wave B 进展**：`RULER_H=26`、`CAPTION_ROW_H=30`、可变 `rowHeight (42..88px)`、`V2..V1 / A1..A2` 居中轨道序。 | 缺顶/底“新建视频/音频轨道”拖放区（`videoZoneY`/`audioZoneY`），未抽为独立共享布局计算对象。 |
| 80 | `Editroom/UI/TimelinePanel.swift` | 814 | `🟡 部分实现` → `🟡 部分实现` | `TimelineToolbarAndHeaders.tsx:1-520`；`TimelineScrollBars.tsx:1-154`；`App.tsx:1710-1829`；`theme.css:927-961` | **Wave B 大幅跃迁**：交互式 `RangeReadout`、`Skim (K)`、C1 轨头、音轨 `GainPill` 拖调与双击归零、任意目标轨 `Duck Under` 4 档菜单、双握把 `ZoomScrollBar`、右侧 `RowScaleBar`。 | **【🟠 P1 `R2-P1-10`/`11`】**`.timeline-body` 垂直滚屏把 Canvas 顶标尺滚出视口（**标尺未吸顶**）；缺每轨头独立实时 LED 电平表与工具栏 `Audio Scrub`；`GainPill` 不可点击输入；`ZoomScrollBar` 未锚定屏内播放头双侧缩放；缺轨头右键与顶/底 `+Video/+Audio` 槽。 |
| 81 | `Editroom/UI/ViewerScreen.swift` | 84 | `❌ 未实现` → **`🟡 部分实现`** | `App.tsx:136,293,1443`；`PreviewStagePane.tsx:234,275,323,337` | **Wave B 脱红落地**：应用内 CSS 无干扰大画幅全屏监视器（`.preview-fullscreen` 隐藏三栏 + 底部悬浮条 + `F`/`Esc` 瞬切与重绘闭环）。 | **【🟠 P1 `R2-P1-8` 半吊子】**未调 Electron `BrowserWindow.setFullScreen(true)` 或保存/恢复 OS 窗体坐标，无法隐藏任务栏与窗口边框实现真物理显示器全屏。 |
| 82 | `Editroom/UI/WindowDrops.swift` | 151 | `🟡 部分实现` → `🟡 部分实现` | `App.tsx:1292-1306,1465-1487`；`TimelineCanvas.tsx:1801-1918` | **Wave A/B 进展**：外部 OS 文件直拖时间轴导入并精准落轨落点；全局拖放自动分流 `.room`/`.cutplay` 打开与媒体导入。 | 缺拖入文件夹递归扫描与“合并/新建”确认；缺左侧轨道头接收拖放落于 `0s`；缺 `.cube` 直拖窗体；时间轴悬停幽灵写死 `"External Media"` 未显真实文件名。 |

### 4.7 顶层配置 / 设计工具 / 发版脚本（11 份，编号 83–93，实测 848 行）

| # | 原版文件路径 | 行数 | 一轮状态 → 二轮状态 | OpenEditroom (`bd7b637`) 精确对应文件与行号 | Wave A/B 实证进展与超越点 | 二轮核实剩余缺口 / 假闭环 |
|---:|---|---:|---|---|---|---|
| 83 | `design/fit-look.swift` | 160 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | 拟合系数固化于 `native/core/src/color_grade.cpp:135-151` | 研发期离线色彩拟合脚本，20 个 Kodak 2383 系数已 100% 合入主引擎。 | 无需复刻。 |
| 84 | `design/looks-mock.swift` | 181 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | 定稿 8 Look + `"Faded"` 已落地 `native/core/src/color_grade.cpp:283-316` | 设计期离线样张评审脚本。 | 无需复刻。 |
| 85 | `scripts/build-ffmpeg.sh` | 41 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | `scripts/fetch-deps.ps1`；`.github/workflows/ci.yml` | 跨平台直接动态链接 FFmpeg 9.1 LGPL 共享库（架构优于外挂静态 `ffmpeg` 转 `.mov`）。 | 无需复刻。 |
| 86 | `scripts/make-icon.sh` | 17 | `❌ 未实现` → `❌ 未实现` | `apps/desktop/electron-builder.yml:16`（`buildResources: build` 目录仍不存在） | — | 仍缺少跨平台自定义应用图标资产（`apps/desktop/build/icon.{ico,icns,png}`）及生成脚本（留归 `v1.4.0`）。 |
| 87 | `scripts/make-icon.swift` | 35 | `🔄 平台等价替代 / macOS 专属无需照搬` → `🔄 平台等价替代 / macOS 专属无需照搬` | 无对应文件 | macOS Big Sur+ 图标规范专属绘制脚本。 | 图标资产缺口归口 `scripts/make-icon.sh`。 |
| 88 | `scripts/make-test-clip.swift` | 137 | `🟡 部分实现` → `🟡 部分实现` | `media_exporter.cpp` (`generate_synthetic_test_mp4`)；`native/cli/src/main.cpp:3497-3560,4230-4260` | **Wave A 增强**：在 `--selftest` 新增合成带 `ARIB_STD_B67` HLG 元数据 MP4。 | 缺独立 CLI 工具按参数生成 10-bit `HLG/PQ/AppleLog` + 6 已知色块 + 运动方块基准文件。 |
| 89 | `scripts/publish.sh` | 72 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/electron-builder.yml:155-159` | 已在 `electron-builder.yml` 配置 GitHub Release 发布目标。 | 缺 `.github/workflows/release.yml` 或一键发版脚本自动构建、生成 `latest.yml` 与上传 Release Notes（留归 `v1.4.0`）。 |
| 90 | `scripts/release.sh` | 87 | `🟡 部分实现` → `🟡 部分实现` | `apps/desktop/electron-builder.yml:1-159`；`package.json:25` (`dist:win`)；`.github/workflows/ci.yml` | 完整三端 `electron-builder.yml` 编排与 `dist:win` 脚本。 | 代码签名与公证仍关闭，缺一键串联全量原生+前端+安装包脚本（留归 `v1.4.0`）。 |
| 91 | `Info.plist` | 72 | `🟡 部分实现` → `🟡 部分实现` | `electron-builder.yml:7-33,106-119`；`apps/desktop/src/main/index.ts:48-78,162-184,580-582` | **Wave A 闭环运行态**：`main/index.ts` 已完整闭环 `.room`/`.cutplay` 系统双击与单实例接管。 | 未声明音视频/图片/文件夹作为系统“打开方式”关联；缺自动更新 Feed 配置。 |
| 92 | `appcast.xml` | 17 | `❌ 未实现` → `❌ 未实现` | 无对应文件 | — | 尚未接入 `electron-updater`，无等价 `latest.yml`/`latest-mac.yml`/`latest-linux.yml`（留归 `v1.4.0`）。 |
| 93 | `.githooks/pre-commit` | 29 | `❌ 未实现` → **`✅ 已完整实现`** | `.githooks/pre-commit:1-37`（`100755` LF 可执行） | **Wave A 从 0 完整落地并跨平台增强**：1:1 复刻敏感文件名、API Key/Token/私钥正则、POSIX `$HOME` 拦截，额外增强 Windows `$USERPROFILE` 正反斜杠双格式路径拦截。 | 无实质缺口（克隆后按提示 `git config core.hooksPath .githooks` 启用）。 |

---

## 五、原版 44 项 vs OpenEditroom 65 项 MCP 工具逐项参数二轮复验矩阵（`HEAD bd7b637`）

> **口径校勘说明**：严格依据磁盘原件 `Editroom/MCP/MCPTools.swift`（44 项原版工具）与 `native/mcp/src/mcp_schemas.cpp`（65 项实注册工具，前 44 项顺序与一轮 `04-...` 完全一致）逐一核验，已自动修正分片 3 二轮草稿中误把原版 `#27 auto_edit` 与独创 `#48 remove_media` 对调、以及把 `#63 relink_media` 笔误为 `export_clip_audio` 的两处表位偏差，确保与 `mcp_schemas.cpp` 磁盘注册清单 **65/65 零误差**。

### 5.1 原版 44 项 MCP 工具逐项二轮复验（`🚀 9` / `✅ 32` / `🟡 3` / `❌ 0`，完整及以上 **93.2%**）

| # | 原版工具名 | 一轮 → 二轮 | OpenEditroom 实现位置 (`bd7b637`) | 二轮真机源码逐项复验结论 |
|---:|---|---|---|---|
| 1 | `get_project` | `🚀` → **`🚀`** | `mcp_engine.cpp:431-533,647-649` | 对齐全部原版字段并超越返回 `folders`/`hidden_media`/`caption_fixes`/`duck_under`/`fade_*_curve`/三色轮及新增 4 项字幕色彩描边。 |
| 2 | `list_media` | `🟡` → **`✅`** | `mcp_tools_media_ai.cpp:103-134` | **跃迁 `✅`**：已补齐 `>= 60%` 跨素材高频公共标签过滤（`tagged_assets >= 3`, `tag_docs[t] * 10 < tagged_assets * 6`）。 |
| 3 | `import_media` | `🟡` → **`🟡`** | `mcp_tools_media_ai.cpp:137-185` | 支持文件与文件夹递归导入及路径去重；但导入目录仍展平文件，未建立原版嵌套 `linkedFolders` 树。 |
| 4 | `download_media` | `🟡` → **`✅`** | `mcp_tools_media_ai.cpp:23-67,188-425` | **跃迁 `✅`**：安全子进程（放行含 `&` URL）、超时、200MB、MIME 拒 HTML/JSON/text、ffprobe 验含音轨且 `>=1s`、RAII 清理残片、`Downloads/Sources.txt` 写 `source_page`/`licence`（含 CRLF 清洗）。 |
| 5 | `analyze_media` | `🟡` → **`🟡`** | `mcp_tools_media_ai.cpp:428-473` | 本轮补齐 `filmed` 日期（`L469-471`），但 `has_faces` 恒 `false`、`aesthetic` 无模型值，且 `filmed` 仍取文件 mtime 而非容器 `creation_time`。 |
| 6 | `get_transcript` | `✅` → **`✅`** | `mcp_tools_media_ai.cpp:532-575` | 参数 `asset_id`/`words` 及句/停顿/词返回完全对齐，底层已切 `CreateProcessW`/`posix_spawn` 安全子进程。 |
| 7 | `look_at_media` | `✅` → **`✅`** | `mcp_tools_media_ai.cpp:476-507` | 接触表 1–12 帧网格 JPEG + 5×7 点阵时间戳 + base64 图像块与已有 `notes` 完全对齐。 |
| 8 | `note_media` | `✅` → **`✅`** | `mcp_tools_media_ai.cpp:510-529` | 持久化写入/清除 `media_notes.json` 并被 `list_media`/`search_media` 复用。 |
| 9 | `get_frame` | `✅` → **`✅`** | `mcp_tools_effects_export.cpp:48-70` | 参数 `time`（默认 playhead）、640px 偶数对齐 PNG base64 与 Draft 预览渲染完全对齐。 |
| 10 | `add_clip` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:43-124` | 音画联动自动寻/建音轨、锁定轨保护与覆盖消解完全对齐。 |
| 11 | `add_title` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:127-160` | 自动寻顶层 V1 以上空轨或新建视轨与重叠消解完全对齐。 |
| 12 | `move_clip` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:210-229` | 联动音频同移、换轨、锁定保护与覆盖消解完全对齐。 |
| 13 | `trim_clip` | `🚀` → **`🚀`** | `mcp_tools_timeline.cpp:232-279` | 对齐源边界限位；**超越**：支持 `ripple: true` 波纹头尾裁剪联动下游。 |
| 14 | `set_speed` | `🚀` → **`🚀`** | `mcp_tools_timeline.cpp:314-341` | 0.05×–100× 自动推挤下游；**超越**：支持 `preserve_pitch` WSOLA 变速不变调。 |
| 15 | `set_speed_ramp` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:344-395` | 完整源时间区间、`ease`/`around`/`remove: true`、精确积分时长与下游平移完全对齐。 |
| 16 | `set_captions` | `🟡` → **`✅`** | `mcp_tools_effects_export.cpp:73-207`；`text_renderer.cpp:899-1006` | **跃迁 `✅`**：新增 `text_color`/`highlight_color`/`outline`/`outline_color` 全落地；底层已接源片段动态跟随 + 卡拉 OK 逐词高亮。（极小瑕疵：返回值 `L198-206` 漏回显这 4 字段，`get_project` 有回显）。 |
| 17 | `split_clip` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:282-292` | 帧对齐边界校验与联动音频同步切分完全对齐。 |
| 18 | `delete_clips` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:295-311` | 批量删除、联锁清理、`ripple` 波纹删与锁轨保护完全对齐。 |
| 19 | `set_grade` | `🚀` → **`🚀`** | `mcp_tools_effects_export.cpp:278-334` | 对齐全部原版参数（含 `.cube` 与 `"Faded"`）；**超越**：新增三色轮、暗/中/亮亮度与 `reset` 一键还原。 |
| 20 | `list_looks` | `✅` → **`✅`** | `mcp_tools_effects_export.cpp:337-341` | 返回 8 种现役内置 Look（`"Faded"` 兼容保留不列于展示列表）。 |
| 21 | `set_audio` | `🚀` → **`🚀`** | `mcp_tools_effects_export.cpp:210-251` | 对齐 `gain_db(-60..12)`/`fade_in`/`fade_out`；**超越**：支持 `fade_in_curve`/`fade_out_curve` 4 曲线。 |
| 22 | `set_transition` | `✅` → **`✅`** | `mcp_tools_effects_export.cpp:254-275` | `dissolve`/`dipToBlack`/`wipe`/`none` 与前置相邻校验完全对齐。 |
| 23 | `add_track` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:398-407` | 新增 `video`/`audio` 轨道完全对齐。 |
| 24 | `set_sequence` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:470-489` | 宽高 16..8192、标准帧率对齐、HDR 开关、`settings_locked` 完全对齐。 |
| 25 | `playback` | `✅` → **`✅`** | `mcp_engine.cpp:652-682` | `play`/`pause`/`seek` 与 Draft 模式提示完全对齐。 |
| 26 | `history` | `✅` → **`✅`** | `mcp_engine.cpp:685-699` | 主时间轴与 Draft 沙箱内独立 `undo`/`redo` 完全对齐。 |
| 27 | `auto_edit` | `✅` → **`✅`** | `mcp_tools_media_ai.cpp:268-286` | 一键全库节拍对齐自动剪辑并写回时间轴（底层 `AutoPlanner` 配方细节见 4.4 节 #40）。 |
| 28 | `save_project` | `🚀` → **`🚀`** | `mcp_engine.cpp:702-730` | 对齐保存既有 `.room`；**超越**：支持可选 `path` 另存为并自动建目录。 |
| 29 | `export` | `🟡` → **`🚀`** | `mcp_tools_effects_export.cpp:343-569` | **跃迁 `🚀`**：补齐 `wait: false` 后台异步线程、`quality: "high"\|"web"`、响度偏差 `>1 LU` 诊断 `note`，并超越支持 MOV ProRes / HEVC10 / HDR / FCPXML / FSR1。（微瑕：`wait: true` `L537` 仍持有 `mu_` 锁）。 |
| 30 | `export_status` | `🟡` → **`🚀`** | `mcp_tools_effects_export.cpp:572-608` | **跃迁 `🚀`**：完整实时 `waiting/running/done/cancelled/failed` + `progress`/`stage`，并超越支持 `cancel: true` 中止后台导出并删残片。 |
| 31 | `search_media` | `✅` → **`✅`** | `mcp_tools_media_ai.cpp:578-660` | 联合检索文件名、场景标签（含词干/同义词）、转写词序与备注完全对齐。 |
| 32 | `set_marker` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:492-542` | 6 色校验、新增/修改标记与帧对齐完全对齐。 |
| 33 | `delete_markers` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:545-563` | `marker_ids` / `all: true` 批量删除完全对齐。 |
| 34 | `set_in_out` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:566-590` | `in`/`out`/`clear: true` 与越界反转保护完全对齐。 |
| 35 | `set_effects` | `🟡` → **`✅`** | `mcp_tools_effects_export.cpp:611-743` | **跃迁 `✅`**：补齐纯音频传视觉特效抛错（`L614-620`）、`drop_shadow` 全参数（`L659-678`）、`mask.rotation`/`keep_outside`（`L692-697`）、`levels` 走 `set_mid_point`（`L737`）。（微瑕：`hue_saturation.range` 未校验 7 色域枚举）。 |
| 36 | `set_transform` | `✅` → **`✅`** | `mcp_tools_effects_export.cpp:746-815` | 23 项参数（含 `zoom`/`x_move`/`y_move`/`focus` 换算与 `"inOut"`/`"in_out"` 双兼容）完全对齐。 |
| 37 | `set_title_style` | `🟡` → **`🟡`** | `mcp_tools_effects_export.cpp:818-857` | 15 项样式参数齐全，但仍**未校验 `font` 是否存在于本机系统字体**（非法字体静默回退）。 |
| 38 | `freeze_frame` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:593-656` | 切分源片段、右移下游、继承调色变换与倒放源时间换算完全对齐。 |
| 39 | `reverse_clip` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:659-675` | 倒放开关、`source_start` 与 `ramp` 镜像反转及联动同步完全对齐。 |
| 40 | `detach_audio` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:678-686` | 解除关联组 `link_id` 完全对齐。 |
| 41 | `duplicate_clip` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:689-724` | 联锁成组复制重分配新 `link_id` 与覆盖消解完全对齐。 |
| 42 | `set_track` | `🚀` → **`🚀`** | `mcp_tools_timeline.cpp:410-467` | 对齐 `hidden/muted/solo/locked/gain_db`；**超越**：支持侧链闪避 `duck_under`/`duck_db(-40..0)` 防自闪避。 |
| 43 | `add_solid` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:163-194` | Hex 颜色、任意轨道与重叠消解完全对齐。 |
| 44 | `set_solid_color` | `✅` → **`✅`** | `mcp_tools_timeline.cpp:197-207` | Solid 类型校验与 Hex 更新完全对齐。 |

### 5.2 OpenEditroom 21 项独创超越 MCP 工具二轮复验（`#45`–`#65`，与 `mcp_schemas.cpp` 100% 一致）

| # | 工具名 | 核心能力（原版 Editroom 无） | 状态与二轮备注 |
|---:|---|---|---|
| 45 | `new_project` | AI 直接新建自定义分辨率/帧率/HDR 空白工程 | `✅`（`mcp_engine.cpp:733-774`） |
| 46 | `open_project` | AI 直接打开磁盘 `.room`/`.cutplay` 工程 | `✅`（`mcp_engine.cpp:777-802`） |
| 47 | `load_demo_media` | 一键加载内置 MiniMax H3/H3-Image 多画幅演示包 | `✅`（`mcp_tools_media_ai.cpp`） |
| 48 | `remove_media` | 删除素材库资产并联动清理时间轴/文件夹/隐藏项 | `✅`（`mcp_tools_media_ai.cpp:715-755`） |
| 49 | `delete_track` | 删除音视频轨（含非空保护 `force` 与清理闪避引用） | `✅`（`mcp_tools_timeline.cpp`） |
| 50 | `close_gaps` | 按单轨或全解锁轨一键闭合所有黑场/静音空隙 | `✅`（`mcp_tools_timeline.cpp`） |
| 51 | `get_histogram` | 64-bin Rec.709 亮度直方图 + p5/p50/p95 与黑白裁切率 | `✅`（`mcp_tools_effects_export.cpp`） |
| 52 | `measure_loudness` | ITU-R BS.1770-4 综合响度（LUFS）与 4× 真峰值（dBTP）实测 | `✅`（`mcp_tools_effects_export.cpp`） |
| 53 | `draft_session` | 暴露隔离草稿沙箱全生命周期（`open/diff/commit/discard/list`） | `✅`（`mcp_engine.cpp:804-856`） |
| 54 | `set_ui_state` | 100% 控制桌面 UI 状态（选区/工具/5 主题/6 语言/滤镜/弹窗/示波器/安全框/Toast） | `✅`（`mcp_engine.cpp`） |
| 55 | `get_workspace_state` | 查询硬件 GPU、工程概览、播放头、撤销栈深度、草稿数与实时 UI 状态 | `✅`（微瑕：`mcp_engine.cpp:960` 版本号仍写 `"1.2.0"`，应同步 `"1.3.0"`） |
| 56 | `batch_edit` | 最多 64 步多工具原子事务编排，遇错自动全量状态回滚 | `✅`（`mcp_engine.cpp`） |
| 57 | `organize_media` | 媒体文件夹增删改、素材移入/移出、隐藏与取消隐藏 | `✅`（`mcp_tools_media_ai.cpp`） |
| 58 | `remove_silences` | 纯本地 C++20 48kHz RMS 静音检测与联锁波纹跳剪（支持 `dry_run`） | `✅`（`mcp_tools_media_ai.cpp`） |
| 59 | `get_scopes` | 三合一示波器（64-bin 直方图 + 128×64 亮度波形 + RGB Parade + 偏色诊断） | `✅`（`mcp_tools_effects_export.cpp`） |
| 60 | `import_export_captions` | 标准 `.srt`/`.vtt` 字幕导入导出（UTF-8 BOM + `captionFixes`） | `✅`（`mcp_tools_effects_export.cpp`） |
| 61 | `copy_attributes` | 批量复制粘贴调色/特效/变换/音频属性（跨片段跳锁） | `✅`（`mcp_tools_timeline.cpp`） |
| 62 | `project_health_check` | 7 大维度工程体检（含响度风险）与安全一键自动修复 | `✅`（`mcp_tools_media_ai.cpp`） |
| 63 | `relink_media` | 单文件重链或递归扫描目录按文件名批量重链脱机素材 | `✅`（`mcp_tools_media_ai.cpp`） |
| 64 | `transcribe_media` | 离线 ASR 转写（缓存/sidecar/whisper.cpp 安全子进程/纯 C++ VAD 兜底）并自动上轨 | `✅`（`mcp_tools_media_ai.cpp`） |
| 65 | `case_library` | 浏览与一键加载 5 套真实社区全流程剪辑案例（支持蜂群动画回放） | `✅`（`mcp_engine.cpp`） |

---

## 六、方法论、口径核实与程序化校验记录

### 6.1 四路交叉换防分工矩阵（严格回避原作者自审）

| 分片 | 覆盖目录与规模 | 一轮审校员 | 二轮交叉审校员 | 核心战果 |
|---|---|---|---|---|
| **分片 1** | `App/` (6) + `Model/` (10) + 顶层/设计/脚本 (11) = **27 份 / 11,711 行** | `@auditor` | **`@core-author`** | 确认 `SourcePreview` & `.githooks/pre-commit` 晋 `✅`；捉出 `CaptionStyle.outline` 冲突、`useMediaAssets` 丢 `sourceColor`、检查器 `Gain`/均音量断链、`closeOtherTabs` 闭包 Bug |
| **分片 2** | `Editroom/Engine/` = **22 份 / 9,358 行** | `@core-author` | **`@auditor`** | 确认 `CaptionRenderer` 晋 `✅`、`ScrubStrips` 脱红；独立交叉实锤 `noAudio` 断链与 `sourceColor` 丢弃；捉出 `PlaybackGate` 空转、`ScrubCache` 孤岛、倒放波形/胶片未镜像 |
| **分片 3** | `Magic/` (21) + `MCP/` (6) = **27 份 / 10,026 行** + 65 MCP 工具 | `@verifier` | **`@ui-author`** | 确认 `Magic/` 5 项 `❌` 清零、8 份文件与 6 项原版 MCP 工具升档；捉出 `LocalImprover` 调不存在 `"remove_clip"` 必炸、`mcpServer.ts` 缺 `claude-app -32001`、`@clip:foo·2` 解歧断链 |
| **分片 4** | `Editroom/UI/` = **17 份 / 13,702 行** | `@ui-author` | **`@verifier`** | 确认 `UI/` `❌` 清零、`ExportProgress` & `TabStrip` 晋 `✅`；独立交叉实锤 `noAudio` 与调速不 `retime`；捉出 `ColorWheel` 100 倍量纲错位、时间轴拖/裁断链 `linkID`、Inspector 假多选 |

### 6.2 行数与工具名口径核实记录
1. **磁盘行数 100% 实测校验**：一轮 `04-...` 与二轮本报告均以磁盘原件逐行统计为准，全量 93 份总计 **`44,797` 行**（82 份核心 Swift **`43,949` 行** + 11 份顶层/设计/脚本 **`848` 行**）；已纠正直发派单草稿中分片 1 行数手误（`11,488 → 11,711`）及 `ViewerScreen`/`WindowDrops` 行数手误（`135/100 → 84/151`）。
2. **MCP 65 工具注册名磁盘校验**：通过正则表达式全量扫描原版 `Editroom/MCP/MCPTools.swift` 与现版 `native/mcp/src/mcp_schemas.cpp`，确认 44 原版 + 21 独创 = 65 项实注册名与本报告第五章 100% 一致。
3. **程序化验证项**：本报告提交前已通过自动化脚本完成 5 项强制校验：① 93 份相对路径对比 `scratch/Editroom` 磁盘原件 **93/93 唯一无重无漏**且行数逐文件 0 误差；② 全量 93 份与核心 82 份一轮/二轮五级计数与明细逐行统计 100% 吻合；③ 44 原版 + 21 独创 = 65 项 MCP 计数及五级跃迁精确吻合；④ 全文全部 Markdown 表格列完整性 100% PASS；⑤ `docs/需求/INDEX.md` 与 `docs/INDEX.md` 全部本地相对链接 **0 断链**。
