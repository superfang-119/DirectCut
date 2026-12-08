# DirectCut v2.0.0 全功能 82/82 MCP 实机测试报告

> **测试日期**：2026-12-08（UTC 遥测生成时间 `2026-12-08T13:15:57.235Z`）
> **被测版本**：`DirectCut v2.0.0`（Git Commit `16c9a46`，MCP 协议版本 `2025-06-18`，Schema `2.0.0`）
> **遥测数据源**：`outputs/mcp_audit/mcp_82_tools_report.json`（由隔离真机运行全套测试采集，0 手工估算）
> **验收总评**：**ALL PASS（0 failed）**——五大核心测试套件全绿，STANDARD（526 次 RPC）与 FULL（534 次 RPC）双模式均达成 **`called=82/82 missing=none`**（100% 工具实机覆盖），12 大功能域、多格式硬件编码导出 `ffprobe`/响度后测与 5 项安全并发门禁全部通过。

---

## 一、测试概览与真机软硬件环境

### 1.1 测试范围与执行策略

- **测试目标**：对 `DirectCut v2.0.0`（Commit `16c9a46`）全部 **82 个** Streamable HTTP JSON-RPC 2.0 MCP 工具进行真机逐项功能与耗时审计，并同步复核 C++20 原生引擎、Desktop TypeScript 单元测试、多格式硬件编码导出及真实 Electron CDP 点击级桌面 UI 闭环。
- **隔离执行纪律**：全部 MCP 与 UI 端到端测试均自动拉起隔离的 `DirectCut v2.0.0` Electron 桌面实例（独立端口与临时工作区），测试结束后自动销毁进程，零污染用户常驻工作区，且测试过程未改动任何受控业务或测试源码。
- **覆盖度硬门禁**：双模式（`pnpm test:mcp` 与 `pnpm test:mcp:full`）均强制断言 `MCP.100pct_all_82_tools_called_and_passed`（`called=82/82 missing=none`），其中 FULL 模式覆盖 `518` 次正向业务调用与 `16` 次负向护栏/越界/写保护拦截验证（合计 `534` 次，双模式总计 `1,060` 次实机 RPC 调用）。

### 1.2 真机软硬件与二进制快照环境

| 环境维度 | 实测规格 / 快照真值 |
|---|---|
| **项目与版本** | `DirectCut v2.0.0`（Git Commit `16c9a46`，MCP 协议 `2025-06-18`） |
| **操作系统** | `Windows_NT 10.0.26300 (x64)` |
| **处理器（CPU）** | AMD Ryzen 9 9950X 16-Core Processor（`32` 逻辑线程） |
| **系统内存（RAM）** | `125.6 GB` |
| **图形处理器（GPU）** | NVIDIA RTX PRO 6000 Blackwell Workstation Edition, 97887 MiB, 616.64 |
| **Node.js 运行时** | `v22.19.0` |
| **FFmpeg 版本** | `ffmpeg 8.1.1-essentials_build`（`www.gyan.dev`） |
| **原生 CLI 二进制** | `directcut-cli.exe`（`5,485,056 B`，构建时间 `2026-12-08T10:45:32.456Z`） |
| **Node-API 原生插件** | `directcut_core.node`（`4,935,680 B`，构建时间 `2026-12-08T10:45:52.597Z`） |

---

## 二、五大核心测试套件总表

| # | 测试套件命令 | 测试引擎 / 覆盖范围 | 通过 / 失败 | RPC 调用与工具覆盖 | 实测耗时 | 退出码 | 结论 |
|---:|---|---|---:|---|---:|---:|:---:|
| 1 | `pnpm selftest` | C++20 Native CLI (directcut-cli.exe --selftest) | **252 / 0** | N/A（原生 C++20 全栈断言） | 14.65s | 0 | **PASS** |
| 2 | `pnpm test:unit` | Node 22 Test Runner (@directcut/desktop TypeScript Unit Tests)（22 suites） | **50 / 0** | N/A（前端状态与契约单测） | 0.77s | 0 | **PASS** |
| 3 | `pnpm test:mcp` | DirectCut Isolated Desktop + Real Streamable HTTP JSON-RPC 2.0 (STANDARD) | **81 / 0** | **526 calls**，`called=82/82 missing=none` | 16.32s | 0 | **PASS** |
| 4 | `pnpm test:mcp:full` | DirectCut Isolated Desktop + Real Streamable HTTP JSON-RPC 2.0 (FULL + Multi-Format Exports) | **84 / 0** | **534 calls**，`called=82/82 missing=none` | 28.96s | 0 | **PASS** |
| 5 | `pnpm test:ui` | Real Electron CDP Click-Level UI E2E (11 Checks + Screenshots) | **11 / 0** | `exceptions=0 / consoleErrors=0` | 15.75s | 0 | **PASS** |

### 2.1 `pnpm selftest`（252/252）关键 Wave 2 与音频高亮断言

- `[OK]   V160_AUDIO.auto_rolling_prebuffer_on_seek_play_and_spare_tracks - frames=24000 spares=2 hits=1 spare_hits=2`
- `[OK]   V200_WAVE2.mcp82_version_modals_and_room_compat - tools=82 zero_poll=1 rich_rt=1`
- `[OK]   V200_WAVE2.fx_stack_18_wgsl_pixel_diff_and_crud - gpu_fx_diff=18/18`
- `[OK]   V200_WAVE2.transitions_16_and_looks_14_film_print_exact - trans=16/16 looks=14/14 fp_blk=0.035000 fp_mid=(0.602142,0.593789)`
- `[OK]   V200_WAVE2.captions_18_presets_cjk_wrap_bilingual_stale - rendered=18/18 fp=cap_f210036f`
- `[OK]   V200_WAVE2.bezier_keyframes_de_casteljau_split_under_1e6 - max_err=0.000000 rms_ratio=12.445023`
- `[OK]   V200_WAVE2.transform_rot_flexcrop_bgfill_layout_reframe_slip - layouts=8/8 border_lit=1`
- `[OK]   V200_WAVE2.safe_zones_18x32_avoid_face_and_ncc_track_under_2px - max_ncc_px_err=0.382735 rec_y=0.277778`
- `[OK]   V200_WAVE2.multicam_audio_sync_under_5ms_and_reversible_switch - audio_sync_err_ms=0.000000 conf=1.000000`
- `[OK]   V200_WAVE2.audit_fixes_hdr16f_readonly_audio_fp_and_guards - hdr16f=1 fx_p=1 vol=1 ro=1 dry=1 aud=1 fp=1 outl=1 pill=1 ov_f=1 ov_err=0.000000 ex=1 frz=1 mc=1`
- `[OK]   V200_WAVE2.multicam_silent_edges_aac_clap_sync_no_false_peak - mem_err_ms=0.000000 mem_conf=1.000000 aac_off=0.200000 aac_conf=1.000000`

### 2.2 `pnpm test:ui`（11/11）真实 Electron CDP 点击级核验清单

- `[PASS] UI.01_boot_and_core_layout — title="DirectCut" bridge=true/true media-library-pane=281x579, preview-canvas=840x473, timeline-canvas=1270x263, inspector-pane=326x579, top-bar-settings=56x26, top-bar-magic=87x26`
- `[PASS] UI.02_settings_5_tabs_and_models — tabs=general>shortcuts>ai>models>updates cards=8 sileroVad=true onnxReady=true badge="ONNX Runtime 已就绪 (C API v28)<local-ort-dir>"`
- `[PASS] UI.03_case_library_and_open_project — cases=5 opened="9:16 竖屏小游戏买量 · 五步防盲剪" duration="/ 00:00:07:03"`
- `[PASS] UI.04_preview_and_timeline_live_pixels — badge="WebGL2-PBO · 154.7ms · 1080×1920" backend=webgl2-pbo mode=shared_ring preview(mean=174.6,std=48.8,nonBlk=99.9%,colors=679) timeline(std=44.5,colors=452)`
- `[PASS] UI.05_playback_button_and_space_hotkey — tc=00:00:00:00->00:00:00:17->00:00:00:24`
- `[PASS] UI.06_fullscreen_viewer_f_hotkey — normal=267x475 fullscreen=510x907`
- `[PASS] UI.07_magic_bar_input_effort_and_engine_modes — input=652x54 effort=low>high>medium engine=local>api>cli>local`
- `[PASS] UI.08_export_modal_and_inline_preview — previewCanvas=94x168 nonBlk=100.0% std=50.3`
- `[PASS] UI.09_versions_modal_and_transcript_panel — versions=640x302 transcript=820x352`
- `[PASS] UI.10_gallery_modal_4_tabs_and_multicam_modal — gallery=1480x939 tabs(fx=18,tr=16,looks=14,layouts=8) multicam=1480x939`
- `[PASS] UI.11_zero_console_errors_and_uncaught_exceptions — exceptions=0 consoleErrors=0`

---

## 三、12 大功能域覆盖汇总表

全部 **82** 个 MCP 工具零遗漏归入 **12** 大中文功能域（0 未归类），均在真实桌面进程与 HTTP JSON-RPC 2.0 通道上 100% 通过。FULL 模式 534 次调用累计耗时 `19002.59 ms`（整体均耗 `35.59 ms`）；其中「专业导出与工程交换」域的 21 次真实媒体编码导出占总耗时 `72.0%`（`13686.09 ms`），**剔除编码导出后其余 11 个编辑/预览/分析/AI 域共 513 次实机 RPC 调用仅耗时 `5316.50 ms`，平均单次响应 `10.36 ms`**。

| # | 功能域 | 工具数 | PASS 数 | STANDARD 调用次 | FULL 调用次 | 含负向护栏次 | FULL 累计耗时 (ms) | FULL 均耗 (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 时间轴与精剪引擎 | 20 | **20/20** | 65 | 65 | 0 | 272.93 | 4.20 |
| 2 | 媒体库与资产分析 | 12 | **12/12** | 82 | 82 | 6 | 1380.61 | 16.84 |
| 3 | 工程与版本管理 | 8 | **8/8** | 105 | 105 | 3 | 653.21 | 6.22 |
| 4 | 桌面 UI、遥测与系统集成 | 6 | **6/6** | 67 | 67 | 1 | 721.42 | 10.77 |
| 5 | 实时渲染预览与视觉 QA | 6 | **6/6** | 46 | 46 | 0 | 1281.88 | 27.87 |
| 6 | 调色、WGSL 特效与转场 | 6 | **6/6** | 46 | 46 | 2 | 164.34 | 3.57 |
| 7 | 字幕与动态文字排版 | 6 | **6/6** | 26 | 26 | 0 | 94.96 | 3.65 |
| 8 | AI 导演、文字剪辑与多机位 | 5 | **5/5** | 25 | 25 | 2 | 362.29 | 14.49 |
| 9 | 变换、关键帧与智能构图 | 4 | **4/4** | 21 | 21 | 0 | 223.93 | 10.66 |
| 10 | 音频混音与响度工程 | 4 | **4/4** | 9 | 9 | 0 | 103.81 | 11.53 |
| 11 | 历史与事务安全 | 3 | **3/3** | 21 | 21 | 1 | 57.12 | 2.72 |
| 12 | 专业导出与工程交换 | 2 | **2/2** | 13 | 21 | 1 | 13686.09 | 651.72 |
| **合计** | **12 大功能域全覆盖** | **82** | **82/82** | **526** | **534** | **16** | **19002.59** | **35.59** |

---

## 四、全量 `#1`–`#82` MCP 工具逐项实测明细表

> 以下全部 **82** 行数据严格提取自 `outputs/mcp_audit/mcp_82_tools_report.json` 真机遥测结果（按 MCP 注册序号 `#1`–`#82` 升序排列）；耗时列（均耗 / 最小 / 最大）基于 `pnpm test:mcp:full` 全量模式实测值统计。

| 序号 | 工具名 | 功能域 | STANDARD 次数 | FULL 次数 | 均耗 (ms) | 最小 (ms) | 最大 (ms) | 结论 | 关键验证点摘要 |
|---:|---|---|---:|---:|---:|---:|---:|:---:|---|
| #1 | `get_project` | 工程与版本管理 | 47 | 47 | 3.23 | 1.26 | 11.84 | **PASS** | 读取完整工程树、轨道/片段、媒体库与序列配置 |
| #2 | `list_media` | 媒体库与资产分析 | 20 | 20 | 11.59 | 5.37 | 18.09 | **PASS** | 列出媒体元数据、filmed 拍摄时间、文件夹与隐藏状态 |
| #3 | `import_media` | 媒体库与资产分析 | 19 | 19 | 14.00 | 1.87 | 25.98 | **PASS** | 单文件/递归目录树导入、路径去重与磁盘目录挂载 |
| #4 | `download_media` | 媒体库与资产分析 | 3 | 3 | 2.08 | 1.73 | 2.30 | **PASS** | 远程媒体下载与双路 SSRF / 3xx 重定向安全拦截校验 [含 3 次负向参数/越界/写保护拦截验证] |
| #5 | `analyze_media` | 媒体库与资产分析 | 5 | 5 | 25.18 | 6.44 | 41.92 | **PASS** | 提取 BPM、人脸框、ONNX 状态、场景标签、摘要与拍摄时间 |
| #6 | `get_transcript` | 字幕与动态文字排版 | 1 | 1 | 2.14 | 2.14 | 2.14 | **PASS** | 读取素材与时间轴词级/句级转写文稿结构 |
| #7 | `look_at_media` | 媒体库与资产分析 | 1 | 1 | 176.76 | 176.76 | 176.76 | **PASS** | 无损抽取单素材 JPEG 关键帧供多模态视觉审片 |
| #8 | `note_media` | 媒体库与资产分析 | 1 | 1 | 3.48 | 3.48 | 3.48 | **PASS** | 写入素材语义备注/评分元数据用于智能检索 |
| #9 | `get_frame` | 实时渲染预览与视觉 QA | 31 | 31 | 29.89 | 8.37 | 100.28 | **PASS** | GPU 实时合成任意时间点 PNG 预览帧（SDR & HDR16F） |
| #10 | `add_clip` | 时间轴与精剪引擎 | 25 | 25 | 4.21 | 1.78 | 8.68 | **PASS** | 在指定轨道区间添加素材片段并返回新增片段 ID |
| #11 | `add_title` | 字幕与动态文字排版 | 7 | 7 | 3.42 | 1.73 | 7.22 | **PASS** | 添加文字标题层、淡入淡出与安全区自动换行 |
| #12 | `move_clip` | 时间轴与精剪引擎 | 6 | 6 | 4.64 | 1.74 | 12.10 | **PASS** | 跨轨道与时间点精准移动片段并保持声画同步 |
| #13 | `trim_clip` | 时间轴与精剪引擎 | 1 | 1 | 2.62 | 2.62 | 2.62 | **PASS** | 头部/尾部修剪与波纹模式重排（含贝塞尔关键帧重算） |
| #14 | `set_speed` | 时间轴与精剪引擎 | 1 | 1 | 7.87 | 7.87 | 7.87 | **PASS** | 片段恒定变速与保调开关（preserve_pitch）精准重算时长 |
| #15 | `set_speed_ramp` | 时间轴与精剪引擎 | 3 | 3 | 1.87 | 1.49 | 2.25 | **PASS** | 变速曲线 Simpson 数值积分与二分求逆时长重算 |
| #16 | `set_captions` | 字幕与动态文字排版 | 8 | 8 | 3.00 | 2.04 | 4.36 | **PASS** | Wave 2 升级：18 套爆款字幕预设、胶囊底块、卡拉OK 4色、CJK 语义断行与双语过期指纹 [实测 actions: list_presets] |
| #17 | `split_clip` | 时间轴与精剪引擎 | 2 | 2 | 3.88 | 1.58 | 6.17 | **PASS** | 切分片段并执行立方贝塞尔 de Casteljau 精准分裂（误差 <1e-15） |
| #18 | `delete_clips` | 时间轴与精剪引擎 | 2 | 2 | 1.99 | 1.85 | 2.12 | **PASS** | 批量删除与波纹删除时间轴片段并维护声画联动 |
| #19 | `set_grade` | 调色、WGSL 特效与转场 | 13 | 13 | 4.22 | 1.82 | 9.46 | **PASS** | 应用 14 套胶片 Look 与色轮三段亮度（-100~100）实时调色 |
| #20 | `list_looks` | 调色、WGSL 特效与转场 | 2 | 2 | 2.40 | 2.28 | 2.51 | **PASS** | 列出 14 套内置 32³ 3D LUT 胶片 Look 预设 |
| #21 | `set_audio` | 音频混音与响度工程 | 2 | 2 | 3.29 | 1.75 | 4.82 | **PASS** | 轨道/片段增益、淡入淡出、降噪与闪避（Ducking）参数控制 |
| #22 | `set_transition` | 调色、WGSL 特效与转场 | 5 | 5 | 4.26 | 2.24 | 5.74 | **PASS** | Wave 2 升级：16 款电影级 WGSL 转场（含 whipPanLeft/zoomBlur）手柄混合渲染 |
| #23 | `add_track` | 时间轴与精剪引擎 | 6 | 6 | 3.79 | 2.06 | 7.21 | **PASS** | 新增视频/音频轨道并经 0ms 高频并发持久化测试 |
| #24 | `set_sequence` | 工程与版本管理 | 2 | 2 | 4.92 | 2.89 | 6.96 | **PASS** | 动态切换序列画幅（16:9 / 9:16）、帧率与 HDR16F 渲染配置 |
| #25 | `playback` | 实时渲染预览与视觉 QA | 1 | 1 | 1.08 | 1.08 | 1.08 | **PASS** | 控制播放头定位、播放/暂停与驱动 SharedFrameRing 零拷贝预览 [实测 actions: seek] |
| #26 | `history` | 历史与事务安全 | 12 | 12 | 2.79 | 1.32 | 6.66 | **PASS** | 时间轴确定性 Undo/Redo 历史栈与多步状态回溯（10->0->10） [实测 actions: undo, redo] |
| #27 | `auto_edit` | AI 导演、文字剪辑与多机位 | 1 | 1 | 191.23 | 191.23 | 191.23 | **PASS** | 一键自动粗剪编排多段素材并支持完整 Undo/Redo |
| #28 | `save_project` | 工程与版本管理 | 11 | 11 | 5.73 | 2.66 | 12.43 | **PASS** | 原子落盘 .room 与 .dcut 双向无损工程文件 |
| #29 | `export` | 专业导出与工程交换 | 8 | 15 | 910.17 | 2.47 | 5265.94 | **PASS** | 全格式真机导出：H.264/HEVC NVENC、ProRes 422 HQ、10-bit HLG、9:16 竖屏、48kHz WAV、FCPXML、异步队列、零音轨防护与 -16 LUFS 后测 [含 1 次负向参数/越界/写保护拦截验证] |
| #30 | `export_status` | 专业导出与工程交换 | 5 | 6 | 5.59 | 2.00 | 21.25 | **PASS** | 异步导出任务进度查询、并发只读状态检查与中途安全取消零残留 [实测 actions: list, clear_finished] |
| #31 | `search_media` | 媒体库与资产分析 | 1 | 1 | 215.37 | 215.37 | 215.37 | **PASS** | 按标签/备注/关键词毫秒级检索素材库 |
| #32 | `set_marker` | 时间轴与精剪引擎 | 2 | 2 | 2.27 | 2.23 | 2.31 | **PASS** | 添加与更新章节/节拍/审核时间轴标记点 |
| #33 | `delete_markers` | 时间轴与精剪引擎 | 2 | 2 | 4.31 | 2.02 | 6.60 | **PASS** | 按 ID 或范围清理时间轴标记点 |
| #34 | `set_in_out` | 时间轴与精剪引擎 | 2 | 2 | 4.51 | 1.90 | 7.13 | **PASS** | 设置时间轴局部出入点用于选区预览与导出 |
| #35 | `set_effects` | 调色、WGSL 特效与转场 | 17 | 17 | 3.07 | 1.42 | 7.28 | **PASS** | 调节色键抠像、色相范围 7 枚举守卫、羽化腐蚀与高斯投影 [含 2 次负向参数/越界/写保护拦截验证] |
| #36 | `set_transform` | 变换、关键帧与智能构图 | 4 | 4 | 5.34 | 1.70 | 8.22 | **PASS** | 位置/缩放/旋转/不透明度/混合模式变换设置 |
| #37 | `set_title_style` | 字幕与动态文字排版 | 4 | 4 | 2.38 | 1.57 | 3.05 | **PASS** | 字体可用性真机校验、回退建议与描边阴影样式控制 |
| #38 | `freeze_frame` | 时间轴与精剪引擎 | 1 | 1 | 1.68 | 1.68 | 1.68 | **PASS** | 定格帧生成与旋转/缩放属性保留（含审计回归守卫） |
| #39 | `reverse_clip` | 时间轴与精剪引擎 | 1 | 1 | 1.90 | 1.90 | 1.90 | **PASS** | 启用片段倒放并对接 ScrubCache 倒放解码管线 |
| #40 | `detach_audio` | 时间轴与精剪引擎 | 1 | 1 | 2.20 | 2.20 | 2.20 | **PASS** | 从视频片段无损分离独立音轨并建立链接关系 |
| #41 | `duplicate_clip` | 时间轴与精剪引擎 | 1 | 1 | 2.11 | 2.11 | 2.11 | **PASS** | 克隆片段完整属性、特效与关键帧 |
| #42 | `set_track` | 音频混音与响度工程 | 4 | 4 | 3.66 | 2.08 | 5.20 | **PASS** | 整轨音量、静音、独奏、闪避与锁定状态配置 |
| #43 | `add_solid` | 时间轴与精剪引擎 | 2 | 2 | 2.58 | 1.45 | 3.72 | **PASS** | 生成纯色底片/遮罩层片段并落轨 |
| #44 | `set_solid_color` | 调色、WGSL 特效与转场 | 1 | 1 | 6.80 | 6.80 | 6.80 | **PASS** | 动态修改纯色片段 RGBA 颜色并验证像素合成输出 |
| #45 | `new_project` | 工程与版本管理 | 16 | 16 | 3.08 | 1.25 | 6.34 | **PASS** | 新建空白工程并初始化分辨率/帧率/默认轨 |
| #46 | `open_project` | 工程与版本管理 | 4 | 4 | 3.66 | 2.56 | 5.31 | **PASS** | 无损加载 .room / .dcut 工程与 macOS 双契约兼容 |
| #47 | `load_demo_media` | 媒体库与资产分析 | 3 | 3 | 31.43 | 28.49 | 35.40 | **PASS** | 一键加载内置测试/示例媒体套件至工程媒体库 |
| #48 | `remove_media` | 媒体库与资产分析 | 1 | 1 | 2.30 | 2.30 | 2.30 | **PASS** | 安全移除未引用/指定素材并维护引用完整性 |
| #49 | `delete_track` | 时间轴与精剪引擎 | 1 | 1 | 2.53 | 2.53 | 2.53 | **PASS** | 删除指定轨道并维护轨道索引完整性 |
| #50 | `close_gaps` | 时间轴与精剪引擎 | 1 | 1 | 1.52 | 1.52 | 1.52 | **PASS** | 自动检测并收拢轨道空白间隙提升工程健康分 |
| #51 | `get_histogram` | 实时渲染预览与视觉 QA | 9 | 9 | 16.62 | 3.53 | 75.36 | **PASS** | 64-bin 亮度直方图 PMF 概率分布数学核验 |
| #52 | `measure_loudness` | 音频混音与响度工程 | 1 | 1 | 59.82 | 59.82 | 59.82 | **PASS** | ITU-R BS.1770-4 积分响度（LUFS）与真峰值（dBTP）测量 |
| #53 | `draft_session` | 历史与事务安全 | 7 | 7 | 2.63 | 1.22 | 7.73 | **PASS** | Draft 沙箱开启、隔离 diff（planOps/ghostClips）、合并/安全丢弃与导出保护 [实测 actions: open, diff, discard] |
| #54 | `set_ui_state` | 桌面 UI、遥测与系统集成 | 27 | 27 | 2.41 | 1.13 | 11.89 | **PASS** | 控制 5 主题/6 语言/示波器/画廊/多机位/版本/健康/模型弹窗与安全区显示 [含 1 次负向参数/越界/写保护拦截验证] |
| #55 | `get_workspace_state` | 桌面 UI、遥测与系统集成 | 18 | 18 | 30.95 | 1.95 | 209.70 | **PASS** | 查询桌面端当前窗口/主题/语言/弹窗/示波器/安全区与播放头实时状态 |
| #56 | `batch_edit` | 历史与事务安全 | 2 | 2 | 2.58 | 2.24 | 2.92 | **PASS** | 多步批量事务执行与异常原子回滚零残留 [含 1 次负向参数/越界/写保护拦截验证] |
| #57 | `organize_media` | 媒体库与资产分析 | 12 | 12 | 4.71 | 2.29 | 9.92 | **PASS** | 虚拟文件夹分组、隐藏素材与 diskPath 磁盘目录双向同步/清理 [实测 actions: create_folder, rename_folder, move_to_folder, hide, unhide, sync_folders, watch_disk, list_watched, unwatch_disk] [含 1 次负向参数/越界/写保护拦截验证] |
| #58 | `remove_silences` | 音频混音与响度工程 | 2 | 2 | 11.38 | 9.84 | 12.93 | **PASS** | 静音区间 dry-run 探测与波纹静音裁剪 |
| #59 | `get_scopes` | 实时渲染预览与视觉 QA | 1 | 1 | 13.81 | 13.81 | 13.81 | **PASS** | 三合一示波器（波形/矢量/直方图 PMF）与 12 色相区间统计 |
| #60 | `import_export_captions` | 字幕与动态文字排版 | 3 | 3 | 7.40 | 5.12 | 11.33 | **PASS** | SRT / VTT UTF-8 BOM 无损导入导出往返 [实测 actions: export, import] |
| #61 | `copy_attributes` | 时间轴与精剪引擎 | 1 | 1 | 5.02 | 5.02 | 5.02 | **PASS** | 批量拷贝调色/变换/FX 属性并跳过不兼容片段 |
| #62 | `project_health_check` | 工程与版本管理 | 5 | 5 | 19.68 | 4.16 | 69.63 | **PASS** | 体检评分、脱机/间隙/安全区诊断与安全自动修复 |
| #63 | `relink_media` | 媒体库与资产分析 | 1 | 1 | 15.51 | 15.51 | 15.51 | **PASS** | 按目录扫描自动找回脱机素材并将健康分恢复至 100 |
| #64 | `transcribe_media` | 字幕与动态文字排版 | 3 | 3 | 4.37 | 3.47 | 5.82 | **PASS** | Sidecar / Whisper 自动语音转写生成词级时间轴字幕 |
| #65 | `case_library` | 桌面 UI、遥测与系统集成 | 3 | 3 | 5.65 | 3.16 | 10.49 | **PASS** | 5 套内置社区案例库浏览、加载、渲染与一键撤回 [实测 actions: list, load] |
| #66 | `model_manager` | 媒体库与资产分析 | 15 | 15 | 12.42 | 3.35 | 51.50 | **PASS** | 8 款内置模型（含 silero-vad）HTTP 下载、SHA-256 校验、SSRF 防护、激活/删除与 ORT 状态 [实测 actions: list, download, activate, status, register_local, delete, set_mirror, set_onnx_runtime] [含 2 次负向参数/越界/写保护拦截验证] |
| #67 | `magic_director` | AI 导演、文字剪辑与多机位 | 7 | 7 | 6.56 | 2.11 | 17.42 | **PASS** | LocalBrain 结构化槽位、Choreographer V2 深度 DAG 规划/节拍对齐与自动执行 [实测 actions: get_config, set_config, plan, run, compile_slots] |
| #68 | `manage_tabs` | 工程与版本管理 | 12 | 12 | 18.57 | 2.84 | 61.63 | **PASS** | 多工程标签页新建、切换、独立恢复与非法目标拦截 [实测 actions: list, new, switch, close, close_others, list_recovery, clear_recovery] [含 2 次负向参数/越界/写保护拦截验证] |
| #69 | `get_telemetry` | 桌面 UI、遥测与系统集成 | 7 | 7 | 3.18 | 1.90 | 8.54 | **PASS** | 实时采集 WebGL2-PBO、双槽 Staging Ring 复用、电平表与 HDR16F 切换遥测 [实测 actions: all, audio_meters, enhance_progress, preview_transport, set_preview_options] |
| #70 | `quick_timeline_ops` | 时间轴与精剪引擎 | 4 | 4 | 11.27 | 1.79 | 34.14 | **PASS** | 高频快捷操作：Slip 滑移编辑、均分/裁切、倒放副本与撤销还原 [实测 actions: even_out_audio, reverse_copy, crop_project, slip] |
| #71 | `manage_shortcuts` | 桌面 UI、遥测与系统集成 | 5 | 5 | 9.80 | 2.11 | 12.78 | **PASS** | 61 项快捷键读取、重绑定、冲突拦截与一键重置 [实测 actions: list, set, reset] |
| #72 | `app_updater` | 桌面 UI、遥测与系统集成 | 7 | 7 | 1.58 | 1.09 | 2.52 | **PASS** | 离线安全更新探针、关于版本（v2.0.0）与不安全更新源拦截 [实测 actions: status, check, set_auto_check, download, install, about] |
| #73 | `script_edit` | AI 导演、文字剪辑与多机位 | 5 | 5 | 2.93 | 2.19 | 4.48 | **PASS** | 脚本剪辑只读快照、状态戳防篡改/过期校验与声画联动删改 [实测 actions: read, plan, apply] [含 2 次负向参数/越界/写保护拦截验证] |
| #74 | `transcript_edit` | AI 导演、文字剪辑与多机位 | 6 | 6 | 3.58 | 2.36 | 6.87 | **PASS** | 词级文稿编辑、语气词/静音探测（VAD）与声画联动删句 [实测 actions: get_words, clean_fillers, compress_silences, delete_words] |
| #75 | `verify_export_qa` | 实时渲染预览与视觉 QA | 2 | 2 | 38.65 | 9.28 | 68.01 | **PASS** | 成片黑场/静默/分辨率/响度自动打分与切点拼图 QA |
| #76 | `view_contact_sheet` | 实时渲染预览与视觉 QA | 2 | 2 | 56.81 | 50.71 | 62.92 | **PASS** | 时间轴与单素材高清网格拼图看帧（防 AI 盲剪） |
| #77 | `manage_versions` | 工程与版本管理 | 8 | 8 | 5.42 | 2.14 | 12.15 | **PASS** | 内容去重版本快照创建、列表、还原、删除与 Draft 写保护 [实测 actions: save, list, restore, delete] [含 1 次负向参数/越界/写保护拦截验证] |
| #78 | `set_fx_stack` | 调色、WGSL 特效与转场 | 8 | 8 | 3.04 | 1.41 | 6.95 | **PASS** | Wave 2 #78：18 款 GPU WGSL FX 特效栈（rgb_split/vignette 等）增删改排与像素差值验证 [实测 actions: list_presets, add, update, reorder, get, remove, clear] |
| #79 | `manage_keyframes` | 变换、关键帧与智能构图 | 7 | 7 | 3.02 | 1.27 | 8.06 | **PASS** | Wave 2 #79：9 属性立方贝塞尔关键帧编辑、de Casteljau 精准分裂（4.44e-16）与平滑插值 [实测 actions: set, evaluate, get, remove, clear] |
| #80 | `apply_layout_and_reframe` | 变换、关键帧与智能构图 | 5 | 5 | 12.35 | 2.01 | 52.51 | **PASS** | Wave 2 #80：8 套命名布局、FlexCrop 圆角裁剪、高斯模糊背景填充与动态 Auto-Reframe [实测 actions: list_layouts, set_flex_crop, set_background_fill, apply_named_layout, auto_reframe] |
| #81 | `track_and_safe_zones` | 变换、关键帧与智能构图 | 5 | 5 | 23.94 | 4.83 | 57.40 | **PASS** | Wave 2 #81：18×32 单调栈避脸安全区推荐与两级金字塔 NCC 目标追踪（误差 <0.4px） [实测 actions: analyze_safe_zones, apply_caption_avoidance, place_in_safe_zone, track_object] |
| #82 | `multicam_edit` | AI 导演、文字剪辑与多机位 | 6 | 6 | 14.84 | 1.87 | 39.56 | **PASS** | Wave 2 #82：多机位建组、三拍手 AAC 波形互相关精准对齐（+0.200s）、可逆切机位与溶解组 [实测 actions: create_group, list_groups, sync_audio, switch_cam, dissolve_group] |

---

## 五、真实多格式导出 `ffprobe` 规格与响度验证矩阵

### 5.1 多格式真机导出规格与 ITU-R BS.1770-4 响度后测总表

| # | 导出目标 | 编码器 / 容器 | 分辨率与帧率 | 时长 / 体积 | 码率与色彩空间 | 音频与响度实测 | 结论 |
|---:|---|---|---|---|---|---|:---:|
| 1 | **720p H.264 NVENC MP4 (16:9)** | `h264` (`h264_nvenc`, High) | `1280×720` @ `30 fps` (`yuv420p`) | `9.90s` / `7,433,936 B` (7.09 MiB) | 总 `6007.2 kbps`（视频 `5752.2 kbps`）；`bt709/bt709/bt709` | `aac` `48000 Hz` 2ch，`246.4 kbps` | **PASS** |
| 2 | **9:16 竖屏安全区 H.264 NVENC MP4** | `h264` (`h264_nvenc`, High) | `540×960` @ `30 fps` (`yuv420p`) | `9.90s` / `4,338,692 B` (4.14 MiB) | 总 `3506 kbps`（视频 `3251 kbps`）；`bt709` | `aac` `48000 Hz` 2ch，`246.4 kbps`；实测 **`-14.11 LUFS`** | **PASS** |
| 3 | **ProRes 422 HQ MOV** | `prores_ks` (MOV) | 专业母带中间编码 | `42,998,501 B` (41.01 MiB) | ProRes 422 HQ 广播级无损工作流 | 通过 `V1_2.export_prores_mov_and_hevc10_hdr` 断言 | **PASS** |
| 4 | **10-bit HEVC HLG HDR MP4** | `hevc_nvenc` (10-bit MP4) | 10-bit HDR 硬件编码 | `2,483,861 B` (2.37 MiB) | `arib-std-b67` (HLG HDR) | 通过 `V1_2.export_prores_mov_and_hevc10_hdr` 断言 | **PASS** |
| 5 | **48kHz 无损 WAV 混音 + 工程交换** | `wav` + `.room` + FCPXML | 音频母带（`48,000 Hz`） | WAV `2,849,466 B` (2.72 MiB) | `.room` v1 往返 `v1Room=true` + FCPXML 导出 | 后测 **`-16.00 LUFS`** / **`-13.64 dBTP`** | **PASS** |
| 6 | **`-16 LUFS` 响度标准化 MP4 后测** | `mp4` (`h264_nvenc`) | 标准化响度目标 `-16.0 LUFS` | 通过导出后实时响度回测 | 符合广播/播客响度容差（误差 `0.00 LU`） | 后测 **`-16.00 LUFS`** / **`-13.65 dBTP`** | **PASS** |

### 5.2 导出控制、异步队列与健壮性专项断言

- **异步队列与中途安全取消零残留**：`[PASS] WAVEA.mcp_async_export_web_and_status — job=BBE0ED62 status=done enc=h264_nvenc bytes=288412 cancel_status=cancelled(Cancelled) leftover=false`（异步任务提交耗时仅 `4.22 ms`，完成产物 `288,412 B`；取消指令 `2.00 ms` 即生效且 `leftover=false` 零半成品残留）。
- **零音轨防错守卫**：`[PASS] V131.no_audio_export_zero_streams — noAudio(v=1,a=0) incFalse(v=1,a=0)`（`noAudio=true` 与 `include_audio=false` 两种参数契约均精确输出 `v=1, a=0` 纯视频流）。
- **Draft 沙箱导出拦截**：在 Draft 隔离会话中发起 `export` 时，引擎在 `2.51 ms` 内拒绝并返回明确提示 `export isn't available while making a Magic edit.`，防止未确认草稿误覆盖交付件。
- **FULL 模式 21 次导出相关 RPC 分布**：`export` 共 15 次（14 次成功 + 1 次 Draft 拦截，单次范围 `2.47–5,265.94 ms`，其中 ProRes 422 HQ 编码 `5,265.94 ms`、9:16 竖屏 `3,890.90 ms`、720p NVENC `1,814.43 ms`、10-bit HLG `1,005.60 ms`）；`export_status` 共 6 次（均耗 `5.59 ms`）。

---

## 六、安全、并发与事务门禁实测结论

全部 5 类安全、并发与事务隔离门禁在真实 HTTP MCP 端点与单元回归中 **100% PASS**：

| # | 安全 / 并发门禁项 | 核心防护与验证内容 | 实测断言真值 | 结论 |
|---:|---|---|---|:---:|
| 1 | **DNS Rebinding 与 HTTP 协议硬门禁** | Host 伪造=403, Origin 跨域=403, GET=405, 非法路径=404, 超大请求体=413 | `[PASS] SECURITY.http_and_protocol_guards — host=403 origin=403 get=405 path=404 large=413 ssrf=true/true` | **PASS** |
| 2 | **双路 SSRF、3xx 重定向与坏 SHA-256 拦截** | 双路 SSRF 内网地址拦截 + 非受信任 3xx 重定向/坏 SHA-256 哈希下载拦截均通过 | `ssrf=true/true`，`models=8 sileroVad=true httpDl=true badShaRej=true cleaned=true` | **PASS** |
| 3 | **导出并发只读零阻塞 & Claude 双头软断连** | 导出期间只读并发 4/4 零阻塞，软断连拦截写入（-32001）且 Draft 沙箱放行并可无缝重连 | `[PASS] V131.export_wait_concurrent_and_claude_soft_dc — exportMs=236 reads=4/4(max=210ms) blocked32001=true/true draftBypass=true reconnected=true` | **PASS** |
| 4 | **Draft 沙箱隔离与正式版本写保护** | Draft 隔离不污染主工程，Draft 模式下阻止写入正式版本快照 | `[PASS] SANDBOX.draft_isolation_diff_discard`；`[PASS] V190.manage_versions_dedupe_restore_delete_and_modals — id=v_1796735739325_590b63 dedup=true/true clips=6->7->6 draftBlk=true` | **PASS** |
| 5 | **路径遍历防护与状态防膨胀** | 单测与原生路径规范化双重拦截越界路径遍历 | `prevents recursive O(2^N) magicHistory bloat ... enforces path traversal guard & multi-action verify routing` | **PASS** |

---

## 七、结论与已知边界

### 7.1 总结论

1. **100% 全功能 AI 可控达标**：`DirectCut v2.0.0`（Commit `16c9a46`）全部 **82/82** 个 MCP 工具在 STANDARD 与 FULL 双模式下均 100% 实机调用且全部 PASS（`missing=none`，0 failed），12 大功能域无盲区。
2. **工业级低延迟与多格式硬编就绪**：非编码类 513 次 MCP 实机调用均耗仅 **`10.36 ms`**（时间轴精剪域 **`4.20 ms`**、历史事务域 **`2.72 ms`**）；硬件编码完整覆盖 16:9 720p H.264 NVENC、9:16 竖屏安全区、ProRes 422 HQ、10-bit HEVC HLG HDR、48kHz WAV 与 `-16.00 LUFS` 精确响度交付。
3. **五轨自动化零误差**：C++20 原生自测 `252/252`、前端单测 `50/50`、MCP STANDARD `81/81`、MCP FULL `84/84`、Electron CDP UI `11/11`（`0 exceptions / 0 consoleErrors`）全线绿灯，具备直接进入真实长片全自动生产与桌面录屏交付的工程就绪度。

### 7.2 已知边界与运行说明

1. **离线可复现性边界（`download_media` / `model_manager`）**：为保证测试完全脱离公网波动并重点锤炼安全护栏，`download_media` 在本轮自动化套件中执行 3 次负向 SSRF / 非法 3xx 重定向拦截校验（`full_negative_guard_calls=3`）；`model_manager` 通过本机环回 HTTP 服务完成真实文件下载、SHA-256 坏哈希拒绝、模型激活与清理全链路验证。
2. **硬件编码与 GPU 依赖**：本轮导出实测运行于 `NVIDIA RTX PRO 6000 Blackwell`（支持 `h264_nvenc` / `hevc_nvenc`）；无 NVIDIA GPU 的终端将自动走对应软编路径，编码耗时与本报告实测值存在预期差异。
3. **专项性能与色卡基准引用**：本报告聚焦 82/82 全 MCP 工具逐项真机实测与五大套件联审；4K60+ WGSL 合成/倒放基准（`pnpm bench`）及 32³ `Film print` LUT / 10-bit HLG/PQ 色卡精度（`pnpm format-check`）详见关联报告。

### 7.3 关联归档文档

- [19-DirectCut-v2.0.0全栈9大门禁与82工具100%覆盖验收报告.md](19-DirectCut-v2.0.0全栈9大门禁与82工具100%覆盖验收报告.md) — `v2.0.0` 全栈 9 大门禁、4K60+ `--bench`、`--format-check` 色卡与 6 张原图终审
- [02-56工具MCP多智能体全功能自动化测试报告.md](02-56工具MCP多智能体全功能自动化测试报告.md) — 早期 56 工具基线演进对照
- [07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md](../模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md) — Wave 2 原生引擎与 82 工具 MCP 架构规范
- [18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md](../总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md) — Wave 2 全量交付总结
