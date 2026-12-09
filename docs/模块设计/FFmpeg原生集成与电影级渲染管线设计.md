# DirectCut FFmpeg 9.1 原生集成与电影级渲染管线设计（v2.0.0+）

## 1. 背景与设计目标

在 `DirectCut v2.0.0` 仅依靠自有 `wgpu-native` + `stb_truetype`（含部分 CPU 近似）处理高规格成片制作时，面对以下电影级与广电级交付需求存在瓶颈：
1. **单行无框高质量字幕排版与字体保真**：缺乏类似 `libass`（DirectWrite + HarfBuzz-ng + FriBidi）的矢量亚像素抗锯齿描边与影院清透单行排版引擎。
2. **音频真峰值超采样砖墙限幅（`<= -1.3 dBTP`）**：广播级 `-14.0 LUFS` 标准化后，纯样本域峰值限幅无法完全消除 FFmpeg 原生 AAC 编码器的 MDCT 瞬态振铃过冲。
3. **像素级槽位坐标与居中保真**：画中画（如主屏金环/圆窗/方窗）需要按最终 1080p 像素框 `(x, y, width, height, shape, focus_y)` 进行闭式反向缩放与裁切对齐，避免手算归一化百分比偏移截头。
4. **可扩展的 `libavfilter` + 受控 CLI 滤波生态**：需要同时支持内置链接库 `libavfilter` 零子进程开销滤镜，以及带白名单安全校验的受控 `ffmpeg.exe` 图执行。

为此，DirectCut 原生引入仓库随附的 **FFmpeg 9.1 LGPL**（`third_party/ffmpeg/`，`avfilter 12.8.100`、`libass 0x1705000`），在不破坏跨平台与 `.room` 双向无损兼容的前提下升级为全栈渲染与母带管线。

---

## 2. 总体架构与核心模块

### 2.1 `native/media/include/directcut/ffmpeg_filter.hpp` & `ffmpeg_filter.cpp`
- **构建与链接**：`native/CMakeLists.txt` 与 `native/media/CMakeLists.txt` 链接 `avfilter.lib` 并纳入 `src/ffmpeg_filter.cpp`。
- **能力探测（`inspect_ffmpeg_capabilities()`）**：实时查询 `avfilter` 版本（`12.8.100`）、`libass`（`ass` 滤镜）、`alimiter`、`atadenoise` 与本地随附 CLI（`third_party/ffmpeg/bin/ffmpeg.exe`）可用性。
- **6 套 LGPL 安全预设**：由于随附 FFmpeg 9.1 为 LGPL 编译（不包含 `eq`、`hqdn3d` 等 GPL 滤镜），预设全部采用 LGPL 原生等价组合：
  - `broadcast_voice`：广电人声高频空气感与压缩修饰
  - `broadcast_limiter` / `broadcast_master_14lufs`：广电砖墙与 `-14.0 LUFS` 标准化预设
  - `cinema_sharpen`：轻量锐化
  - `cinema_optics_subtle`：`hue=s=1.03,curves=all='0/0 0.25/0.24 0.75/0.76 1/1',unsharp=5:5:0.35:3:3:0.0`
  - `denoise_light`：`atadenoise=0a=0.02:0b=0.04:1a=0.02:1b=0.04:2a=0.02:2b=0.04`
- **RGBA 视频滤镜会话（`FfmpegVideoFilterSession` / `apply_ffmpeg_video_filter_rgba`）**：
  - 封装 `abuffer` -> `AVFilterGraph` -> `buffersink` 管线，配合 6 槽 LRU 缓存。
  - 通过 `allow_eof_flush` 参数隔离逐帧随机预览与流式导出，流式导出禁用每帧 EOF flush，防止多帧状态丢失与性能退化。
- **48kHz 立体声音频滤镜（`apply_ffmpeg_audio_filter_stereo48k`）**：
  - 采用 `AV_SAMPLE_FMT_FLT`（`48000Hz stereo`）零漂移对齐（输出严格补/截至输入 `total_samples * 2`，`0.0ms` 音画漂移）。
- **受控 CLI 图执行（`run_ffmpeg_filter_graph`）**：
  - Win32 使用 `CreateProcessW` 直接拉起，严禁壳注入并拦截 `http://` 等远程协议拉流。

### 2.2 `libass` 电影无框字幕与 `cinema_clean` 预设
- **字体解析与样式统一**：`native/media/include/directcut/text_renderer.hpp/.cpp` 与 `ffmpeg_filter.cpp` 共用 `collect_project_export_cues`，将横屏无框字幕安全单行上限放宽至 `44` 字并新增 `"cinema_clean"` 预设（默认匹配 `HarmonyOS Sans SC` / 回退 `Microsoft YaHei UI`）。
- **`.ass` 生成与安全清理（`build_ass_from_project_captions` / `escape_libavfilter_ass_path`）**：
  - `MarginV` 按 `max(18, round((1.0 - clamp(st.y, 0.10, 0.96)) * res_h - font_size * 0.35))` 缩放，支持 `" "`（单空格）作为时间戳清屏终结哨兵，避免静默/盲测段落残留前句文字。
  - `media_exporter.cpp` 采用 RAII 守卫在导出结束后自动删除临时 `.ass` 文件。

### 2.3 `compute_pixel_slot_placement` 闭式像素槽位求解
- 定义于 `native/core/include/directcut/types.hpp` / `room_io.cpp`，供 MCP `#80 apply_layout_and_reframe(action="set_pixel_slot")` 与底层同步调用。
- 直接根据目标画布像素 `(canvas_w, canvas_h)`、槽位 `(x, y, width, height)`、形态（`rect` / `circle` / `rounded`）以及人物垂直关注锚点（如 `focus_y = 0.18` 用于特写人物头肩防截顶），闭式求解 `FlexCrop` 与 `ClipTransform`，确保源视频无畸变居中落位在主屏预设视窗内（如 `(1520, 608, 320x320)` 圆窗与 `(1190, 214, 640x360)` 方窗）。

### 2.4 音频母带 4× 真峰值超采样 `alimiter` 定案
- **实测问题定位**：早期直接对 48kHz PCM 应用 `alimiter=limit=0.82` 时，`alimiter` 默认行为 `level=true` 会自动推回 `0 dBFS`；即便显式禁用自动增益（`:level=disabled:latency=enabled`），对于高能量 2.4kHz 强谐波瞬态（如 EP-Tech05 第 433.2s 双人互怼样本），`0.82` 样本封顶在经过 FFmpeg 原生 `aac` 编码器的 MDCT 变换后仍会产生振铃过冲，导致交付成片 `True peak = -0.38 / -0.4 dBFS`。
- **工程定案（`native/media/src/media_exporter.cpp`）**：
  - 仅在用户显式启用响度标准化（`options.target_lufs.has_value()`）且 `mastering_engine == "ffmpeg_avfilter"`（默认值）时激活限幅器，保留未标准化 Export QA 削波检测能力。
  - 升级为 **192kHz 4× 真峰值超采样**前瞻砖墙限幅：
    - **WAV 无损导出**：`ceiling_dbtp = -1.1`，滤镜为 `aresample=192000,alimiter=level_in=1:level_out=1:limit=0.88:attack=5:release=50:level=disabled:latency=enabled,aresample=48000`
    - **MP4 / MOV 有损编码导出**：`ceiling_dbtp = -1.8`，滤镜为 `aresample=192000,alimiter=level_in=1:level_out=1:limit=0.78:attack=5:release=50:level=disabled:latency=enabled,aresample=48000`（`-2.16 dBTP` 极限压限为 AAC MDCT 振铃预留 `~0.85 dB` 裕量，确保交付后测量稳定低于 `-1.3 dBTP`）。

---

## 3. MCP `#83` 协议与桌面端集成

- **`.room` / `.dcut` 兼容扩展**：`Clip` 新增 `ffmpeg_vf` / `ffmpeg_af`，`Project` 新增 `master_ffmpeg_vf` / `master_ffmpeg_af` / `subtitle_render_engine`，导出时保留空值省略机制以确保旧版 `.room` 字节级往返无损。
- **MCP 83 工具扩展（`native/mcp/`）**：
  - 新增第 83 号工具 **`ffmpeg_filter`**（`capabilities`、`presets`、`set_clip_filter`、`set_master_filter`、`set_subtitle_engine`、`run_graph`）；
  - `#80 apply_layout_and_reframe` 新增 `set_pixel_slot` 动作；
  - `export` 工具暴露 `mastering_engine`（`ffmpeg_avfilter` / `native`）与 `subtitle_engine`（`ffmpeg_ass` / `native`）；
  - `set_captions` 支持 `"cinema_clean"` 与 `" "` 空白终结哨兵，同时修正 `freeze_frame` 在长片混合编排后可由调用端按需沿用槽位裁剪。
- **Electron 桌面端**：完成 `native/addon/src/addon.cpp`、`apps/desktop/src/main/nativeBridge.ts` 路由放行，以及 `InspectorPane.tsx` FFmpeg 滤镜折叠面板、`ExportModal.tsx` 音频限幅与 `libass` 字幕选项、`SettingsModal.tsx` FFmpeg 9.1 能力探测卡片集成。

---

## 4. 全栈测试与 EP-Tech05 747.5s 旗舰复刻实测数据

### 4.1 自动化双轨验收结果
- **前端单测与类型检查**（`pnpm test:unit && pnpm typecheck`）：`53 pass / 0 fail`（23 suites），`tsc --noEmit` 0 errors。
- **C++20 原生自测**（`pnpm selftest`）：`=== Summary: 258 passed, 0 failed === / SELFTEST OK`，包含 `FFMPEG.capabilities_avfilter_ass_alimiter_cli`、`FFMPEG.pixel_slot_circle_and_rect_exact`、`FFMPEG.avfilter_video_rgba_diff`、`FFMPEG.avfilter_audio_alimiter_zero_drift_ceiling`、`FFMPEG.export_ass_and_alimiter_roundtrip`（DirectWrite 准确匹配 `HarmonyOS_Sans_SC_Bold`）与 `FFMPEG.cli_run_graph_security_and_exec`。
- **HTTP MCP 全端到端自测**（`pnpm test:mcp`）：`82 passed, 0 failed (19.41s) / MCP SELFTEST OK`，验证 `called=83/83 missing=none`，其中 `FFMPEG.avfilter_ass_alimiter_pixel_slot_and_run_graph` 实测 `avf=true ass=true tp=-2.16 graph=true`。
- **CDP 真实桌面端 UI 自动化**（`pnpm test:ui`）：`14 passed, 0 failed (17.61s) / UI E2E SELFTEST OK`（`exceptions=0, consoleErrors=0`）。

### 4.2 EP-Tech05 全长 1:1 复刻与原版 A/B 对比验收
通过 [produce-ep-tech05-via-mcp.mjs](../../scripts/produce-ep-tech05-via-mcp.mjs) 调用隔离 DirectCut v2.0.0 桌面端 Streamable HTTP MCP，在 `outputs/ep_tech05_ffmpeg_master_1080p.mp4` 导出全长旗舰成片（`537` 次 MCP 调用，覆盖 32 个工具，0 报错，导出耗时 `285.648s`）：

| 验收维度 | 原版母带参考 | DirectCut FFmpeg 复刻版 | 结论 |
| :--- | :--- | :--- | :--- |
| 分辨率 / 帧率 / 编码 | `1920x1080` / `24 fps` / `h264 (yuv420p)` | `1920x1080` / `24 fps` / `h264 (yuv420p, bt709)` | 一致 |
| 总时长 | `00:12:27.46` (`747.46s`) | `00:12:27.50` (`747.50s`) | 一致（+1 帧尾缓冲） |
| 音频规格 | `48000 Hz stereo aac` | `48000 Hz stereo aac` (`244 kb/s`) | 一致 |
| 综合响度（`ebur128`） | `-14.6 LUFS`（`LRA 3.5 LU`） | `-14.1 LUFS`（`export` 报 `-14.12`, `LRA 3.4 LU`） | 精准贴合 `-14.0 LUFS` |
| 真峰值（`True peak`） | `-1.5 dBFS` | **`-2.1 dBFS`**（`export` 报 `-2.09 dBTP`） | 严格优于 `<= -1.3 dBTP` 红线 |
| 7 组 A/B 并排抽帧目视 | `ab_01` ~ `ab_07` 原版参考 | 圆窗/方窗对齐、定格保持、PNG 透明印章、色彩无偏橙、`libass` 单行无框字幕位置/字号与零字幕盲测段全部通过 | 通过 |
