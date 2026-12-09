# 22 - DirectCut 热路径极限加速实测基准报告

> **归档范围**：Phase 3（时间轴与字幕 $O(\log N)$ 索引、GPU 静态纹理常驻显存缓存、导出内容指纹零重绘复用 + 3 槽 SPSC 双线程流水线、以及 `ShutdownEngine()` 退出竞态根治）  
> **测试环境**：NVIDIA RTX PRO 6000 Blackwell Workstation Edition (`Vulkan`)、FFmpeg 9.1 LGPL (`h264_nvenc` / `hevc_nvenc` / `prores_ks`)、Windows x64  
> **验收结论**：全部 **5 大全栈门禁** 一次性全绿通过——`test:unit` **`59/59`**、`--selftest` **`271/271`**（新增 3 项 `PERF.*` 全过）、`--format-check` **PASS**（Film print `MAE=0.3093` + 10-bit HLG/PQ 双通过）、`--bench` 4K 常驻静态缓存 **`236.52 fps`（`4.23 ms`）** & 1080p 静态快速导出 **`319.56 fps`**、`test:mcp:full` **`85/85`（`83/83` 工具 + 全格式导出）**、`test:ui` **`14/14`**。

---

## 一、四项热路径架构级优化与并发退出根治

### 1. 长轴时间轴区间二分索引与 $O(1)$ 资产查表（[media_exporter.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/src/media_exporter.cpp)、[text_renderer.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/src/text_renderer.cpp)）
- **机制**：
  - `prepare_project_context()` 在帧循环外一次性构建 `asset_by_id` 哈希表与各视频轨的 `prefix_max_end[i] = max_{k <= i} clips[k].end()`、`min_start`、`max_end`、`max_trans`；
  - `build_project_layers()` 移除每帧全轨遍历，使用 `std::lower_bound(prefix_max_end, time_sec - margin)` 精确裁剪左侧无效切片，并在 `c.start - margin > time_sec` 时提前截断，单帧搜索复杂度由 $O(N_{\text{clips}} + N_{\text{assets}})$ 降至 **$O(\log N_{\text{clips}} + k)$**；
  - `resolve_caption_cue_at()` 优先检测 `std::is_sorted`，命中时**零堆分配**直接通过 `std::upper_bound` 定位唯一候选 `CaptionOverride`，复杂度从每帧复制排序 + 全扫的 $O(M \log M)$ 降至 **$O(\log M)$**（1,000 次 400 条字幕查表仅耗 **`0.23 ms`**，单次 **`0.23 μs`**）。

### 2. 不可变帧全局 UID 与 GPU 静态源纹理常驻缓存（[media_engine.hpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/include/directcut/media_engine.hpp)、[wgpu_compositor.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/gpu/src/wgpu_compositor.cpp)）
- **机制**：
  - `VideoFrameRGBA` 新增递增 `frame_uid`（最高位保留 `0`），在 [hw_decoder.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/src/hw_decoder.cpp) 与 [scrub_cache.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/src/scrub_cache.cpp) 生成解码像素时赋唯一 UID；
  - `ClipKind::Text` 与非逐帧连续缩放字幕层由确定性 64 位 FNV-1a 内容/样式哈希生成 `0x8000000000000000 | h` 隔离键（连续 `word_pop` / `karaoke_pulse` 自动设 `0` 走实时上传）；
  - `WgpuCompositor` 源纹理池扩充至 **24 槽**，优先保留非零 `cached_key` 常驻纹理，命中后 **100% 跳过 `wgpuQueueWriteTexture` CPU→GPU PCIe 传输**；新增 `src_tex_cache_hits()` 与 `src_tex_uploads()` 只读遥测。

### 3. 导出帧内容指纹零重绘快路径 + 3 槽预分配 RGBA SPSC 双线程编码流水线（[media_exporter.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/media/src/media_exporter.cpp)）
- **机制**：
  - **保守完整性判定** `layers_semantically_equal()`：校验前后帧全部层数量、全部 `src_cache_key != 0` 与宽高/Alpha 一致性，及所有位置/缩放/旋转/裁剪/转场/LUT/遮罩/阴影参数（凡挂载 `fx_stack` 时间驱动特效即强制走完整 GPU 管线重绘）；
  - **Layer A 复用**：命中等价且挂有 `libass` / `master_ffmpeg_vf` 时跳过 GPU 合成与 GPU Readback；
  - **Layer B 零拷贝复用**：命中等价且无 `master_vf` 时仅递增 FFmpeg `AVBufferRef` 引用计数（`av_frame_ref(dup_yuv_ref, prev_yuv_ref)`），彻底跳过 **GPU 合成 + Readback + RGBA 拷贝 + `sws_scale`**；
  - **3 槽有界 SPSC 流水线**：主线程解码/GPU 合成写入预分配的 `ExportPipeSlot::rgba`（零每帧堆分配），独立编码线程独占 `vsws` / `vframe` / `avcodec_send_frame` / `write_packets` / `on_progress`，使动态运动视频亦与 NVENC 编码并行重叠。

### 4. `ShutdownEngine()` 并发退出竞态根治（[addon.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/addon/src/addon.cpp)、[main/index.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/main/index.ts)）
- **机制**：
  - 在 `addon.cpp` 新增 `WorkerFlightGuard` + `shutting_down` + `active_workers` 对全部 **14 个** `AsyncWorker::Execute()` 实施在途引用计数保护；`ShutdownEngine()` 先置停机位再最多排干 800 ms 等待全部在途 worker 安全退出后方才清理池与音频；
  - 桌面端 `app:report-scrub-test` 退出时先调用 `mainWin.destroy()` 阻断新 IPC 请求，随后安全 `shutdownNativeEngine()` + `app.exit()`，根治此前偶发的 `0xC0000409` (`3221226505`) 退出竞态。

---

## 二、优化前后 `--bench` 实机基准对照

| 基准项 | Phase 3 优化前实测基线 | Phase 3 优化后实测结果 | 变化 / 说明 |
|---|---|---|---|
| **4K 32³ LUT WGSL Compute** `[1]` | `8.95 ms` (`111.69 fps`) | `8.95 ms` (`111.77 fps`) | 稳定保持 111+ fps |
| **4K 3-Layer Composite + LUT + Mask + Title** `[2]` | `14.64 ms` (`68.32 fps`) | `14.45 ms` (`69.21 fps`) | — |
| **4K 3-Layer Dual-Slot Staging Ring** `[2b]` | `9.20 ms` (`108.64 fps`) | `9.30 ms` (`107.52 fps`) | — |
| **4K 3-Layer + GPU 静态纹理常驻缓存** `[5]` *(新增)* | — *(对照基线 `[2b]` `9.30 ms` / `[2]` `14.45 ms`)* | **`4.23 ms` (`236.52 fps`, `p50=4.13 ms`)** | **实测 `2.20×` vs `[2b]`（`3.42×` vs `[2]`），51 次零重传命中 / 3 次初始上传** |
| **1080p Preview Staging Ring** `[2b]` | `6.40 ms` (`156.36 fps`) | `6.36 ms` (`157.36 fps`) | — |
| **12fps ScrubCache mmap 倒放** `[3]` | `0.69 ms` (`1,455.05 fps`) | `0.80 ms` (`1,253.18 fps`) | 微秒/亚毫秒级零解码读取 |
| **400 Caption Overrides × 1,000 次查表** `[4]` *(新增)* | `1.16 ms` *(未排序 `upper_bound` 回退路径)* | **`0.23 ms`（单次 `0.23 μs`）** | **`5.10×` 加速 & 零堆分配** |
| **1080p 150 帧动态视频全管线导出 (`h264_nvenc` + LUT)** `[6b]` *(新增)* | — | **`1,386.80 ms` (`108.16 fps`)** | 解码/GPU 与 `sws_scale`/NVENC 双线程重叠突破 `108+ fps` |
| **1080p 150 帧静态段导出（内容指纹 + YUV Ref 复用）** `[6a]` *(新增)* | — | **`469.39 ms` (`319.56 fps`, `reused=149/150`)** | 跳过 149 帧 GPU 合成 + Readback + `sws_scale`，实测比动态全流程快 **`2.95×`**（仅含编码/封装开销，渲染侧算力接近零开销） |

---

## 三、全量 5 大双轨门禁最新实测验收记录

| 门禁指令 | 测试项 | 最新实测结论 |
|---|---|---|
| `pnpm test:unit && pnpm typecheck && pnpm build` | TS 24 suites（含 6 项属性测试）、类型检查、桌面端构建 | **59 passed, 0 failed**，0 TS errors，Electron 构建成功 |
| `pnpm selftest` | 原生引擎 258 + FFmpeg 6 + 属性测试 10 + Phase 3 新增 3 (`PERF.*`) | **271 passed, 0 failed (`SELFTEST OK`)**<br>• `PERF.timeline_binary_search_and_caption_parity` (`cap=1 px=1`)<br>• `PERF.gpu_static_tex_cache_zero_reupload` (`uploads=2 hits=18 diff=0`)<br>• `PERF.export_fastpath_reuse_and_pipeline_parity` (`frames=120 reused=59 dur=4.000000 diff=11024514`) |
| `pnpm format-check` | `Film print` 32³ LUT 色卡与 256 灰阶 + H.264/HEVC 16:9 & 9:16 + 10-bit HLG/PQ | **`FORMAT_CHECK OK`** (`MAE=0.3093`, `max_abs_err=1/255`, HLG/PQ 双 `patch_fidelity=OK`) |
| `pnpm test:mcp:full` | 真实隔离桌面端 83 工具全覆盖 + NVENC / 9:16 / ProRes / 10-bit HLG + `--scrub-test` | **85 passed, 0 failed (`31.52s`, `MCP SELFTEST OK`)**，`called=83/83 missing=none`，`scrub rc=0` |
| `pnpm test:ui` | 纯 Node CDP 点击级桌面 UI 自动化 + 1280×720 零溢出审计 + 滚轴/追焦校验 | **14 passed, 0 failed (`17.79s`, `UI E2E SELFTEST OK`)**，`exceptions=0, consoleErrors=0` |
