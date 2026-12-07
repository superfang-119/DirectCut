# Wave A（`v1.2.1`）全部 9 项 P0 真 Bug 止血与 `.room` 双向互操作验收报告

> **验收日期**：2026-12-07
> **目标范围**：彻底清零 [`04-Editroom全量源码逐文件功能对账与差距审计总报告.md`](../需求/04-Editroom全量源码逐文件功能对账与差距审计总报告.md) 中识别的全部 **9 项 P0（`P0-1 ~ P0-9`）** 真 Bug 与跨端互操作断层，并同步补齐 `P2-2` 仓库防泄露钩子（`.githooks/pre-commit`）。
> **验收结论**：**双轨自动化门禁 + 隔离 Electron 真机 4 项专项实证 + 8 帧原图目视终审 100% 全绿通过**（零性能回退，首轮真机拦截的 3 项联调缺陷已全部秒修闭环复验）。

---

## 一、双轨自动化门禁实测汇总

| 验收项目 | 执行命令 | 实测结果 | 关键量化指标 |
|---|---|---|---|
| **C++20 原生自测** | `pnpm selftest` | **177 passed, 0 failed (`SELFTEST OK`)** | 新增 14 项 `WAVEA_P01/02/03/04/07/09` 回归断言（由 163 → 177） |
| **色卡与多格式回归** | `pnpm format-check` | **`FORMAT_CHECK OK`** | GPU Film print 32³ LUT `max_abs_err=1/255, MAE=0.3093, RMSE=0.3711`；H.264/HEVC 16:9 & 9:16 往返 `72.5–100.2 fps` |
| **4K60 / 倒放基准** | `pnpm bench` | **`BENCH OK`**（零回退） | 4K 32³ LUT **`159.73 fps`**（`6.26 ms`）；4K 3 层 WGSL 合成 **`113.66 fps`**（`8.80 ms`）；1080p D3D11VA 倒放 **`119.83 fps`**（`p50=0.43 ms`）；`ScrubCache` 倒放 **`1,375.76 fps`**（`0.73 ms`） |
| **前端类型与构建** | `pnpm typecheck && pnpm build` | **0 error / PASS** | `out/main/index.js 140.32 kB`、`out/preload/index.js 8.26 kB`、`out/renderer/assets/index.js 233.09 kB` |
| **真实 HTTP MCP 全量** | `pnpm test:mcp:full` | **41 passed, 0 failed (`19.98s`, `MCP SELFTEST OK`)** | 65 工具 + NVENC 720p/9:16/ProRes/HEVC10 + 新增 `WAVEA.macos_room_dual_schema_and_mask_render` 与 `WAVEA.mcp_async_export_web_and_status`（`cancel_status=cancelled leftover=false`） |

---

## 二、9 项 P0 止血清单与实测真值

| 编号 | 修复内容与核心落地模块 | 实测验证真值 |
|---|---|---|
| **P0-1** | **根治视频 + 联动音轨 +6 dB 双倍混音与 Mute/Solo 漏音**（`native/audio/src/audio_mixer.cpp`） | 仅混 `ClipKind::Audio`（孤立无关联音频旧工程视频兜底）；实测联动 A/V 峰值 **`0.500000`**（零 +6 dB），Mute A1 / Solo 他轨 / 删 A1 均 **`0.000000`** 零漏音；联动音频继承视频 `transition_in` 等功率/线性交叉淡化与 `leadIn/tailOut` 借帧（`t=1.25:+0.270598 / t=1.50:0.000000 / t=1.75:-0.270598`）。 |
| **P0-2** | **完整倒放音频（`ReverseAudio`）与倒放波形镜像**（`audio_mixer.cpp`、`media_probe.cpp`、`addon.cpp`） | 离线/实时混音（含 WSOLA）与闪避检测全链路支持 `clip.is_reversed()` 反向 PCM 采样（递增斜坡倒放实测 `t=0.2s:0.900000 / t=1.8s:0.100000`）；`extractWaveformAsync` 同步返回镜像波形。 |
| **P0-3** | **`SourceColor` 探测与渲染管线全链路打通**（`media_probe.cpp`、`room_io.cpp`、`media_exporter.cpp`、`addon.cpp`） | 探测并持久化 QuickTime `camera.log`/`LogTransferFunction`（Apple Log / Log 2）与 `ARIB_STD_B67` (HLG) / `SMPTE2084` (PQ) 至 `sourceColor`，真实透传至 `CompositeLayer::source_color`（HLG 探测命中 `hlg`；Standard vs AppleLog2 渲染最大色差 `37/255`）。 |
| **P0-4** | **`.room` 5 项双向 Schema 兼容 + 旋转/反选遮罩真渲染**（`types.hpp`、`color_grade.cpp`、`room_io.cpp`、`composite_layer.wgsl`、`wgpu_compositor.cpp`、`types/project.ts`） | ① `LevelsAdjust.midtones` 对齐 Gamma `1.0` 并双读旧 `0.5`；② `ClipMask` 落地 `rotation` + `keepOutside`（WGSL `LayerUniforms` 112B 零额外显存，GPU/CPU 双路径像素验证通过）；③ `ZoomMove`/`AxisMove` 双读 `"in_out"`/`"inOut"` 统一输出 `"inOut"`；④ `captionFixes` 双读词典与原版数组无损保留；⑤ `magicHistory` 双读原版 `{text,tab,date}` 与现存格式并去重。 |
| **P0-5** | **前端 TS 编辑路径全面收口**（`types/project.ts`、`useTimelineActions.ts`、`useContextMenus.ts`、`i18n.ts`） | 拖放/新增/复制/移动/裁剪统一走 `resolveOverlapsInProject`（0 同轨重叠）；`splitProjectAt` / `rippleTrimHead` 接入 24 段 Simpson 积分 + 40 步二分 `SpeedRamp` 及 `fit/shiftClipTransform`；右键 Freeze 真拆插 **`2.0s`** 定格帧（V1 拆为 3 段、`FRZ`、0 重叠）；右键 Reverse 翻转 `sourceStart`、`ramp.mirrored` 并联动音频同步倒放（`REV`）。 |
| **P0-6** | **`MagicShow` 演播中途按 `Esc`/`Stop` 零痕迹真回滚**（`useMagicChoreography.ts`、`caseLibrary.ts`、`magicOrchestrator.ts`） | 引入延迟草稿提交与 `preShowSnapshotRef{project,title,path}`，覆盖 `looking/analyzing/thinking/editing` 全阶段全局 capture `Escape` 监听；演播中途中断立即还原 React 状态并递增 `localSyncSeqRef` 同步回写 C++（双端 0 片段零残留）。 |
| **P0-7** | **`PlaybackGate` 防下溢 + NTSC 精确有理数帧率 + 后台异步导出队列与顶栏胶囊**（`media_probe.cpp`、`media_exporter.cpp`、`addon.cpp`、`mcp_tools_effects_export.cpp`、`main/exportQueue.ts`、`ExportProgressPill.tsx`） | `end_playback()` CAS 钳位下限 0；`rational_fps_for()` 输出 `24000/1001`、`30000/1001`（实测 `29.970030 fps`）、`60000/1001`；N-API `exportProjectWithProgress`/`cancelExport`（TSFN 限频推送 + 取消删残片）；MCP `export(wait:false, quality:"web")` + 响度偏差 `note` + `export_status(cancel:true)`；桌面端导出自动收起弹窗，顶栏实时进度胶囊完成后切「打开所在文件夹」。 |
| **P0-8** | **未保存防丢失闭环 + 双击 `.room` 系统打开 + 崩溃 Recovery**（`main/index.ts`、`useProjectTabs.ts`、`App.tsx`） | 单实例锁 + `second-instance`/`argv`/`open-file` 与拖入 `.room` 去重跳转 Tab；Untitled 2.5s 防抖落盘 `userData/Recovery/` 与 Tab 槽位重启恢复；脏 Tab/窗口关闭弹出 6 语种三按钮确认模态框，干净窗口 **`392ms`** 零弹窗秒退。 |
| **P0-9** | **5 大离线本地 AI 引擎 + 免 Key `claude`/`codex` CLI + 零 `std::system()` 安全子进程**（`magic_fastpath.cpp`、`media_intelligence.cpp`、`mcp_tools_media_ai.cpp`、`magicOrchestrator.ts`、`agentConnect.ts`） | 落地 `LocalZoom`/`LocalRamp`/`LocalAdd`/`LocalImprover`/`LocalCombined` 及 `"Faded"` Look；`whisper.cpp` 与 `download_media` 全部改为 `CreateProcessW(CREATE_NO_WINDOW)`/`posix_spawn`，`download_media` 补齐 200MB/MIME/音轨 `>=1s`/防 `&` 误拦/`Downloads/Sources.txt` 版权溯源；新增免 Key `claude -p`/`codex exec` 适配器与专业剪辑师 System Prompt；`agentConnect.ts` 补传 `--launch` 与 `config.toml.before-editroom` 备份及 300s 超时。 |

---

## 三、首轮真机拦截的 3 项联调缺陷与闭环复验

| # | 首轮真机实测拦截缺陷 | 根因定位 | 修复闭环与复验结论 |
|---|---|---|---|
| 1 | **P0-6 演播中 `Escape` 无响应且 Case 2 提前写脏 C++** | `MagicThinkingOverlay` 切入 `editing` 后卸载 `Escape` 监听；`caseLibrary.ts` 动画模式提前调 `setProjectJson` | 新增全阶段 capture `Escape` 监听、将 `setProjectJson` 移至 `mode !== 'animated'` 并在中断时回滚回写 C++；复验 Case 2 演播中按 `Esc` 立即还原标题与 `0` 片段。 |
| 2 | **P0-5 右键定格帧 6 语种文案仍写 `1.5s`** | `i18n.ts` 中 `ctxInsertFreeze` 旧文案未与真实 `2.0s` 对齐 | 全 6 语种统一更新为 `2s / 2 秒` 并经中文桌面端右键实测核验一致。 |
| 3 | **P0-9 `download_media` 漏读 Schema `source_page` 与英式 `licence`** | `mcp_tools_media_ai.cpp` 仅读 `credit`/`license` 未读 `source_page`/`licence` | 抽取 `McpEngine::format_download_source_entry()` 统一双兼容读取并清洗 CRLF 防注入，补齐 `WAVEA_P09.download_media_sources_txt_schema_fields` 断言（`177/177` PASS）。 |

---

## 四、隔离 Electron 真机 8 帧原图审片结论（1440×900）

全部 8 张真机截屏与 GPU 输出原帧均经原图目视核验，零视觉破绽、零布局挤压：

1. **P0-6 `MagicShow` 中途 `Escape` 真回滚**：演播中断后工作区恢复空白干净状态，标题还原 `CleanBeforeMagic.room`，前后端均为 `0` 片段零残留；
2. **P0-7 后台导出运行态与完成态**：提交 Case 2 1080p MP4 导出后弹窗收起不阻塞编辑，顶栏出现环形进度胶囊（`1% ×`），导出完成（`22.49 MB`）平滑切至绿色「`● 打开所在文件夹 ▾`」（右缘 `1245/1440`，零溢出）；
3. **P0-4 原版 macOS `.room` 互开 + 旋转/反选遮罩双对比**：原版格式（`levels.midtones: 1.0`、`mask.rotation: 22`、`keepOutside: true/false`、`zoom.mode: "inOut"`、数组型 `captionFixes`、`{text,tab,date}` `magicHistory`）加载无报错，GPU WGSL `22°` 旋转圆角反选/正选遮罩像素级精准平滑、色阶自然，MagicBar 正确显示 `"add cinematic look"`；
4. **P0-5 真 2.0s 定格帧与联动倒放**：时间轴 V1 精准呈现 3 段拆片（`FRZ`、0 重叠），V1/A1 同步展示 `REV` 与镜像音频波形；
5. **P0-8 脏 Tab 6 语种确认弹窗**：关闭脏 Tab 优雅居中弹出三按钮模态框（`取消 / 不保存 / 保存并关闭`），放弃保存后干净窗口 `392ms` 无弹窗秒退。
