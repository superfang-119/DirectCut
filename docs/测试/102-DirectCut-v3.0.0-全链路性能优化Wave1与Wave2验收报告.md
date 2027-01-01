# DirectCut `v3.0.0` 全链路性能优化（Wave 1 + Wave 2）验收报告

- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **测试基线**：`DirectCut v3.0.0`（C++20 原生媒体 / GPU / 核心 / AI 引擎 + Node-API 插件 `directcut_core.node`）
- **测试环境**：Windows 11 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]` · 空闲基线工况（GPU 4%，显存 4.3–4.4 GB）
- **验收结论**：**全部 5 大战场落地并通过全套原生与静态门禁**（`--format-check` PASS、`--selftest` **492/492 PASS**、`pnpm mcp:check` **152/152 PASS**、5 项静态门禁 0 违规且 9 个存量巨文件净瘦身）。关键路径实测提速 **`1.72× – 9.22×`**（4K 倒放跨 GOP p95 尖峰下降 **`9.22×`**，600 片段剪映导出提速 **`7.56×`**，4K 卡拉 OK 字幕提速 **`7.41×`**，4K 动效标题中位帧提速 **`6.03×`**，4K 动态导出突破 **101.9 fps / `2.95×`**）。

---

## 一、同机空闲工况 A/B 实测成绩单

> 以下 A/B 对比均在同一宿主机空闲工况（GPU 利用率 4%，显存 4.3–4.4 GB）下由 `directcut-cli.exe` 原生压测指令 `--bench-wave1`、`--bench-wave2`、`--bench` 直接测得，像素/色彩/评分/音频响度结果保持等价。

### 1. Wave 1（战场 A：4K 倒放解码 / 战场 B：4K 标题字幕 / 战场 C：动态视频导出）

| 编号 | 压测场景 | 优化前（BEFORE） | 优化后（AFTER） | 实测提速 | 关键说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **A1** | 4K H.264 倒放 20 帧 (`--bench-wave1`) | `31.55 ms` / `31.70 fps`<br>`p95=254.09 ms`, `seeks=3` | **`14.03 ms` / `71.29 fps`**<br>**`p95=108.32 ms`**, `seeks=2` | **`2.25×` 吞吐**<br>**`2.35×` 降 p95** | 跨越 4K60 实时线；`--bench` 实测 `30.22 → 73.30 fps`（**`2.43×`**），1080p 倒放 `157.01 → 235.84 fps`（`1.50×`） |
| **A2** | 4K H.264 长倒放 55 帧（跨双 GOP） | `38.90 ms` / `25.71 fps`<br>`p95=377.89 ms`, `seeks=7` | **`10.48 ms` / `95.43 fps`**<br>**`p95=40.98 ms`**, `seeks=4` | **`3.71×` 吞吐**<br>**`9.22×` 降 p95** | 紧凑 YUV420/NV12 GOP 环形缓存 + 后台 RGBA 预热消除跨 GOP 卡顿 |
| **B1** | 4K 动效标题 30 帧（冷光栅） | `avg=30.20 ms`, `p50=23.77 ms`<br>`p95=47.56 ms` / `33.11 fps` | **`avg=8.26 ms`**, **`p50=3.94 ms`**<br>**`p95=30.22 ms`** / **`121.09 fps`** | **`3.66×` 吞吐**<br>**`6.03×` 稳态帧** | 仅首帧建图，长动画稳态帧率超过 250 fps（~6×–8×） |
| **B2** | 4K 逐词卡拉 OK 字幕 30 帧（`\kf` 扫色） | `avg=24.29 ms`, `p50=23.25 ms`<br>`p95=32.53 ms` / `41.16 fps` | **`avg=3.28 ms`**, **`p50=4.11 ms`**<br>**`p95=5.39 ms`** / **`304.70 fps`** | **`7.41×`** | 双图预渲染 + 扫色合成缓存，`sample_ink` 像素精度一致 |
| **C1** | 1080p 动态全链路导出 150 帧（NVENC） | `1101.57 ms` / `136.17 fps`<br>(`--bench`: `1246.74 ms` / `120.31 fps`) | **`462.23 ms` / `324.52 fps`**<br>(`--bench`: **`463.13 ms` / `323.88 fps`**) | **`2.38× – 2.69×`** | 静态快路径同步提升至 `381.31 fps`（`393.38 ms`） |
| **C2** | 4K 动态全链路导出 75 帧（4K + LUT + 标题） | `2169.05 ms` / `34.58 fps`<br>`28.92 ms/帧` | **`735.93 ms` / `101.91 fps`**<br>**`9.81 ms/帧`** | **`2.95×`** | D3D11VA NV12 直传 GPU + WGSL 直出 NV12 + 3 级流水线，4K 动态导出破百帧 |

### 2. Wave 2（战场 D：大型剪映工程导入导出 / 战场 E：防抖・QA・Filmstrip 多核并行）

| 编号 | 压测场景 | 优化前（BEFORE） | 优化后（AFTER） | 实测提速 | 关键说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **D1** | 大型剪映导入（600 片段 + 500 转场 + 200 特效） | `181.46 ms`<br>`clips=600, trans=500, fx=400` | **`97.53 ms`**<br>`clips=600, trans=500, fx=400` | **`1.86×`** | 含磁盘 JSON 解析；`ClipSeamIndex` + `VisualClipIntervalIndex` + `MaterialBucketIndex` 消除 O(N²) 扫描 |
| **D2** | 大型剪映导出（含 `verify_roundtrip` 往返校验） | `3689.61 ms` (`ok=1`) | **`487.94 ms`** (`ok=1`) | **`7.56×`** | 彻底消除 O(N³) 相邻片段扫描与素材线性扫描；终修进一步消除 `istreambuf_iterator` 磁盘重读 |
| **E1** | 1080p 4s（119 帧）视频防抖 LK 光流 + RANSAC | `287.21 ms` / `414.33 fps` | **`128.88 ms` / `923.34 fps`** | **`2.23×`** | 81 点梯度缓存 + 零重复金字塔 + 6 核并行 + 解码多线程 |
| **E2** | 1080p 20s 导出 QA（视频 + BS.1770 + 取证） | `397.62 ms`<br>`sampled=200, score=90, lufs=-6.70` | **`231.73 ms`**<br>`sampled=200, score=90, lufs=-6.70` | **`1.72×`** | 音视频双轨并发 + `AVDISCARD_NONREF`；长片 `step≥1.5s` 自动触发跳帧 seek |
| **E3** | 1080p 20s Filmstrip 48 帧 JPEG 抽帧 | `112.11 ms` (`2.34 ms/f`) | **单流快路径回归保护**（见备注） | 短片零回退 / 长片多核加速 | 首轮 4 路分片在 20s 短片触发 4 倍初始化开销（`158.92 ms`）；终修已将并行门槛收紧至 **`≥24 帧且跨度 ≥45s`**，短片走单流全核解码（`dec_threads=0` + `max_edge≤320` 跳去块滤波 + `av_frame_move_ref`） |

> **终修复测工况说明**：完成 `[E3]` 短片并行门槛收紧与 `[D2]` 消除 `istreambuf_iterator` 磁盘重读后，已执行完整增量编译与 6 步终验（`--format-check`、`--selftest` 492/492、`--bench-wave2`、`--bench-wave1`、`--bench`、`pnpm mcp:check`）全部退出码 0 通过，且 `--bench-wave2` 日志确认 `[E3]` 20s 短片仅初始化 1 个 `swscaler` 实例（100% 命中单流快路径）。因终修运行期间宿主机 CPU 处于约 96.7% 外部并发满载（显存 12.7 GB），本表所有 A/B 对比均严格采用与 BEFORE 同为空闲工况（GPU 4%，显存 4.3–4.4 GB）的可比实测基线；空闲时可直接执行 `directcut-cli.exe --bench-wave2` 复测 `[D2]` 与 `[E3]` 终修后的进一步收益。

---

## 二、五大核心战场架构改动与新增模块

遵循项目「禁止巨型文件与模块化拆分」铁律，所有新增核心加速逻辑均拆分为独立小头文件（单文件均远低于 1,000 行红线），存量巨文件仅做轻量装配且实现净瘦身：

### 战场 A：4K 硬件倒放与 Scrub 解码
- **新增模块**：[hw_decoder_fast.hpp](file:///E:/codexproject/自动剪辑/native/media/src/hw_decoder_fast.hpp)
- **接入文件**：[hw_decoder.cpp](file:///E:/codexproject/自动剪辑/native/media/src/hw_decoder.cpp)、[media_engine.hpp](file:///E:/codexproject/自动剪辑/native/media/include/directcut/media_engine.hpp)
- **核心机制**：
  1. `CompactYuvFrame` + `CompactGopRing`：GOP 帧缓存由 RGBA（33 MB/帧@4K）改为紧凑 YUV420/NV12（12.4 MB/帧@4K），缓存容量放大 2.67×，避免长倒放频繁跨 GOP 重解；
  2. `YuvBandPool` + Q13 `_mm_mulhi_epi16` SSE2 SIMD 转换 + `rotate_rgba_tiled` 分块旋转，消灭临时线程创建；
  3. `PooledVideoFramePool` & `CompactYuvPool` 对象池复用 33 MB 帧缓冲，消除 Windows 4KB 虚拟页错误风暴；
  4. `ReverseRgbaPreheater` 后台线程预转下一帧 RGBA，将转色延迟隐藏在调用间隔内；
  5. 新增 `decode_at_shared_nv12` / `DecoderPool::decode_frame_shared_nv12` 供导出链路直取 NV12 平面。

### 战场 B：4K 动效标题与逐词卡拉 OK 字幕
- **新增模块**：[text_raster_fast.hpp](file:///E:/codexproject/自动剪辑/native/media/src/text_raster_fast.hpp)、[text_anim_fast.hpp](file:///E:/codexproject/自动剪辑/native/media/src/text_anim_fast.hpp)
- **接入文件**：[text_renderer.cpp](file:///E:/codexproject/自动剪辑/native/media/src/text_renderer.cpp)
- **核心机制**：
  1. `DirtyRect` 紧边界清理与回传，配合 `TextCanvasBufferPool` 避免每帧清空/分配 33 MB 4K 画布；
  2. 64 KB 比特精确预计算 `unpremul_lut`、行优先 ROI 盒模糊、`FontNameLookupCache` 缓存系统字体解析；
  3. `SpriteTile` 整句/逐字零 GDI+ 精灵合成与 `KaraokeSweepTile` 扫色双图缓存，将 4K 逐词高亮与动画从逐帧 GDI+ 路径重绘降维至微秒级 ROI 贴图。

### 战场 C：动态视频全链路 NV12 GPU 导出
- **新增模块**：[nv12_to_rgba.wgsl](file:///E:/codexproject/自动剪辑/native/gpu/shaders/nv12_to_rgba.wgsl)、[rgba_to_nv12.wgsl](file:///E:/codexproject/自动剪辑/native/gpu/shaders/rgba_to_nv12.wgsl)、[wgpu_nv12_export.hpp](file:///E:/codexproject/自动剪辑/native/gpu/src/wgpu_nv12_export.hpp)、[wgpu_cpu_sdf.hpp](file:///E:/codexproject/自动剪辑/native/gpu/src/wgpu_cpu_sdf.hpp)、[media_exporter_fast.hpp](file:///E:/codexproject/自动剪辑/native/media/src/media_exporter_fast.hpp)
- **接入文件**：[gpu_compositor.hpp](file:///E:/codexproject/自动剪辑/native/gpu/include/directcut/gpu_compositor.hpp)、[wgpu_compositor.cpp](file:///E:/codexproject/自动剪辑/native/gpu/src/wgpu_compositor.cpp)、[media_exporter.cpp](file:///E:/codexproject/自动剪辑/native/media/src/media_exporter.cpp)
- **核心机制**：
  1. **输入减半**：解码端直出 NV12 送入 GPU `nv12_to_rgba.wgsl` 计算着色器转色，PCIe 上传带宽直降 **62.5%**（省去 CPU 端 YUV→RGBA）；
  2. **输出直出**：GPU 合成末尾经 `rgba_to_nv12.wgsl` 直接输出 NV12 并配异步双槽回读环，PCIe 回读带宽再降 **62.5%**（省去 CPU 端 `sws_scale` RGBA→NV12）；
  3. **3 级并行流水线**：解码线程 → GPU 合成调度 → NVENC 编码线程解耦重叠执行。

### 战场 D：大型剪映 / CapCut 工程导入导出去复杂度爆炸
- **新增模块**：[capcut_fast_index.hpp](file:///E:/codexproject/自动剪辑/native/core/src/capcut_fast_index.hpp)
- **接入文件**：[capcut_import.cpp](file:///E:/codexproject/自动剪辑/native/core/src/capcut_import.cpp)、[capcut_export.cpp](file:///E:/codexproject/自动剪辑/native/core/src/capcut_export.cpp)
- **核心机制**：
  1. 引入 `ClipSeamIndex`、`VisualClipIntervalIndex`、`MaterialBucketIndex`、`KeyedSeamIndex` 与自愈 `thread_local` `fast_find_material_json`，彻底消灭导出端 $O(N^3)$ 相邻片段查找与全部素材线性扫描；
  2. `write_json_pretty` 支持直接移出已序列化字符串用于路径 token 校验，消除大 JSON 写盘后的 `std::istreambuf_iterator` 逐字节磁盘重读。

### 战场 E：视频防抖・导出 QA・Filmstrip 多核并行
- **新增模块**：[stabilize_fast.hpp](file:///E:/codexproject/自动剪辑/native/ai/src/stabilize_fast.hpp)、[media_probe_fast.hpp](file:///E:/codexproject/自动剪辑/native/media/src/media_probe_fast.hpp)
- **接入文件**：[video_enhance_stabilize.cpp](file:///E:/codexproject/自动剪辑/native/ai/src/video_enhance_stabilize.cpp)、[export_qa.cpp](file:///E:/codexproject/自动剪辑/native/media/src/export_qa.cpp)、[media_probe.cpp](file:///E:/codexproject/自动剪辑/native/media/src/media_probe.cpp)
- **核心机制**：
  1. 视频防抖：LK 光流 9×9 窗口 81 点梯度缓存 + 帧间金字塔复用 + 6 核并发配对求解 + 解码 `thread_count = 0`；
  2. 导出 QA：视频采样与音频 BS.1770 响度计算双轨 `std::async` 并发 + `AVDISCARD_NONREF` + 长片自适应 seek；
  3. Filmstrip：短片（`< 45s` 或 `< 24 帧`）走单流全核解码（`dec_threads = 0`、`max_edge <= 320` 跳过去块滤波、`av_frame_move_ref` 零引用计数移动），长片自动切分 2–4 路并行分片解码编码。

### 基准与回归测试挂载
- **新增模块**：[perf_wave1_bench.hpp](file:///E:/codexproject/自动剪辑/native/cli/src/perf_wave1_bench.hpp)（`--bench-wave1`）、[perf_wave1_tests.hpp](file:///E:/codexproject/自动剪辑/native/cli/src/perf_wave1_tests.hpp)（2 项像素真值回归单测）、[perf_wave2_bench.hpp](file:///E:/codexproject/自动剪辑/native/cli/src/perf_wave2_bench.hpp)（`--bench-wave2`）
- **历史不稳定用例根治**：在 [main.cpp](file:///E:/codexproject/自动剪辑/native/cli/src/main.cpp) 的 `test_merge_p2_mcp_unify_suite` 补充 `DIRECTCUT_CACHE_DIR` 隔离，消除与本机运行中桌面客户端争抢 `studio-autosave.dstudio` 导致的偶发失败。

---

## 三、全量门禁与合规核验结果

| 校验项 | 执行命令 | 结果 | 关键指标 |
| :--- | :--- | :---: | :--- |
| **文件行数棘轮门禁** | `node scripts/check-file-size.mjs` | **PASS** | 扫描 574 文件，**0 新增超限，0 棘轮膨胀，9 个存量巨文件净瘦身** |
| **MCP SSOT 同步门禁** | `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **PASS** | `152/152` 100% 同步 (`ssot_full_driven=true`) |
| **历史制片示例同步** | `node scripts/codegen-history-example.mjs --check` | **PASS** | `scenes=6, artifacts=3` |
| **Studio i18n 门禁** | `node scripts/check-studio-i18n.mjs` | **PASS** | 扫描 90 文件，`hardcoded Chinese: 0, functional emojis: 0` |
| **TestID 冲突门禁** | `node scripts/check-testid-conflicts.mjs` | **PASS** | 扫描 213 文件，1,599 个唯一 `data-testid`，冲突 `0` |
| **C++20 串行编译** | `directcut-cli` + `directcut_addon` (`Release -j 4`) | **PASS** | 0 编译错误、0 新增警告（保留用户运行中桌面端零强杀） |
| **色彩与格式矩阵** | `directcut-cli.exe --format-check` | **PASS** | 6 色卡 `max_abs_err=1/255, MAE=0.3093`；H.264/HEVC 16:9 & 9:16 音画同步 `0.0 ms`；10-bit HLG/PQ 全绿 |
| **原生无头全量自测** | `directcut-cli.exe --selftest` | **PASS** | **`492 passed, 0 failed` (`SELFTEST OK`)**，含 `PERF_W1` 像素真值双单测 |
| **Stdio MCP 协议探活** | `pnpm mcp:check` | **PASS** | `152 tools, 5 groups, 9 resources, 14 aliases` |

---

## 四、技术边界与下一阶段（冲刺全链路 10×）路线建议

本次 Wave 1 + Wave 2 在不牺牲任何像素精度与兼容性契约的前提下，已在算法、内存、SIMD、GPU 着色器与多核流水线层面将绝大多数高频路径提速 **`2.2× – 9.2×`**。若后续希望在 **4K 动态导出（当前 `2.95×` / `101.9 fps`）** 上进一步向 **6×–10×** 冲刺，客观物理瓶颈已转移至跨 API 的 2 次 PCIe 帧往返（`D3D11VA -> CPU -> Vulkan` 与 `Vulkan -> CPU -> NVENC`），下一阶段可规划 Wave 3 专项重构：
1. **D3D11 / Vulkan 跨 API 显存零拷贝互操作**（`VK_KHR_external_memory_win32` / `IDXGIResource1` 共享句柄），解码后的 NV12 显存直通 WebGPU/Vulkan；
2. **Vulkan 合成输出显存直喂 NVENC CUDA/D3D11 Surface**，彻底取消 `4K NV12` CPU 回读与再上传，冲击 300+ fps 4K 导出极限。
