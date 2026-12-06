# Wave 2 全栈极限优化基准对比与真机终审报告（`v1.2.0`）

> **验收日期**：2026-12-07 | **对比口径**：Wave 1 Baseline (`HEAD c995fd2`) vs Wave 2.5 终态（同机零改口径复测）
> **硬件环境**：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC / WASAPI]`
> **验收范围**：C++20 原生自测、色卡与编解码矩阵、4K60 合成与倒放基准、前端构建与 Bundle 审计、65 工具全量 HTTP MCP E2E（含 `413` 安全门禁）、Electron 冷启动/Heap/帧率同口径复测及 4 场景 6 帧全窗口原图目视终审

---

## 1. 全套自动化门禁验收汇总（全部 0 failed）

| 验收门禁 | 执行命令 | Before (`c995fd2`) | After (Wave 2.5) | 关键增量与说明 | 结论 |
|---|---|---:|---:|---|---|
| **C++20 无头自测** | `pnpm selftest` | `159/159` (`5.76s`) | **`163/163` (`4.42s`, `-23.3%`)** | 新增 `PERF_GPU` / `PERF_AUDIO` (`rt_ms=0.0052`) / `PERF_DECODER` (`rev_avg_ms=1.912`) / `PERF_MCP` 4 项回归全绿 | **PASS** |
| **色卡与 4 路编码往返** | `pnpm format-check` | `PASS` (`5.32s`) | **`PASS` (`3.24s`, `-39.1%`)** | `Film print` 6 色卡 + 256 灰阶零退化（`max_abs_err=1/255, MAE=0.3093, RMSE=0.3711`）；4 路 NVENC 往返从 `44.26 / 40.25 / 41.33 / 34.18 fps` 跃升至 **`67.52 / 81.46 / 87.44 / 83.98 fps`** | **PASS** |
| **4K60 与倒放基准** | `pnpm bench` | `BENCH OK` (`7.84s`) | **`BENCH OK` (`3.72s`, `-52.6%`)** | 4K LUT `155.04 fps`、4K 3 层 `106.97 fps`、1080p 倒放 `96.60 fps`、4K 倒放 `31.29 fps`、ScrubCache `1,331.59 fps` | **PASS** |
| **前端类型检查与构建** | `pnpm typecheck && pnpm build` | `0 error` (`2.18s + 2.28s`) | **`0 error`**（renderer 增量构建 `~687ms`） | 入口 JS `1,225,217 B → 212,042 B`（`-82.7%`），7 弹窗 `React.lazy` 独立分包 | **PASS** |
| **全量 HTTP MCP + 4 路导出** | `pnpm test:mcp:full` | `39/39` (`22.55s`) | **`39/39` (`17.10s`, `-24.2%`)** | 覆盖 65 工具、异步 N-API、720p/9:16/ProRes/HEVC10 导出，新增流式 `>32 MiB` **`413 Payload Too Large`** 安全守卫 | **PASS** |
| **终态快速 MCP 复验** | `pnpm test:mcp` | — | **`36/36` (`5.53s`, `MCP SELFTEST OK`)** | 最终 UI 示波器修复落盘后终态全绿复验 | **PASS** |

---

## 2. 同口径 Before (`c995fd2`) vs After (Wave 2.5) 详细性能数据

### 2.1 原生 GPU / 解码 / 缓存基准（`pnpm bench`）
| 压测项 | Before (`c995fd2`) | After (Wave 2.5) | 提升幅度 | 60fps 目标 |
|---|---:|---:|---:|---|
| **`pnpm bench` 全套总耗时** | `7.84 s` | **`3.72 s`** | **`-52.6%`** | — |
| **4K (`3840×2160`) 32³ LUT WGSL Compute** | `11.60 ms` (`86.19 fps`) | **`6.45 ms` (`155.04 fps`)** | **`+79.9%`** | **MET** |
| **4K (`3840×2160`) 3 层多轨 WGSL 合成 + LUT + Mask + Title** | `12.67 ms` (`78.93 fps`) | **`9.35 ms` (`106.97 fps`)** | **`+35.5%`** | **MET** |
| **1080p H.264 逆序 `decode_at` (D3D11VA)** | `40.75 ms` (`24.54 fps`) | **`10.35 ms` (`96.60 fps`)** | **`3.94×`** | **MET** |
| **4K H.264 逆序 `decode_at` (D3D11VA)** | `105.34 ms` (`9.49 fps`) | **`31.96 ms` (`31.29 fps`)** | **`3.30×`** | — |
| **12fps `ScrubCache` mmap 倒放** | `0.98 ms` (`1,019.52 fps`) | **`0.75 ms` (`1,331.59 fps`)** | **`+30.6%`** | **MET** |

### 2.2 隔离 Electron 冷启动、内存、真实预览与导出抽样（同脚本 `measure_baseline.mjs`）
| 指标项 | Before (`c995fd2`) | After (Wave 2.5) | 提升幅度 |
|---|---:|---:|---:|
| **冷启动 `mcpReadyMs`** | `1,305.2 ms` | **`882.5 ms`** | **`-32.4%`** |
| **冷启动 `didFinishLoadMs`** | `1,447.8 ms` | **`963.8 ms`** | **`-33.4%`** |
| **冷启动首屏就绪 `rendererFirstScreenReadyMs`** | `1,552.1 ms` | **`1,057.1 ms`** | **`-31.9%`** |
| **空态 `JSHeapUsed` / `JSEventListeners`** | `5.59 MB` / `389` | **`4.88 MB` / `261`** | **`-12.7%` / `-32.9%`** |
| **Case 2 载入耗时 (`loadMs`)** | `12.85 ms` | **`5.57 ms`** | **`2.31×`** |
| **Case 2 IPC `renderFrame` 30 帧 (`960×540`)** | `22.49 ms` (`44.46 fps`, max `133.1 ms`) | **`9.86 ms` (`101.45 fps`, max `31.7 ms`)** | **`2.28×`（破百帧）** |
| **Case 2 MCP `get_frame` 10 帧 PNG 往返** | `85.02 ms` (`11.76 fps`) | **`24.25 ms` (`41.24 fps`)** | **`3.51×`** |
| **Case 2 720p 408 帧 `h264_nvenc` 导出** | `6,831.2 ms` (`59.73 fps`) | **`5,888.0 ms` (`69.29 fps`)** | **`+16.0%`** |
| **Case 4 绿幕载入耗时 (`loadMs`)** | `7.07 ms` | **`4.07 ms`** | **`1.74×`** |
| **Case 4 绿幕 IPC `renderFrame` 30 帧 (`960×540`)** | `16.18 ms` (`61.80 fps`) | **`10.70 ms` (`93.46 fps`, max `23.2 ms`)** | **`+51.2%`** |
| **Case 4 绿幕 MCP `get_frame` 10 帧 PNG 往返** | `90.95 ms` (`10.99 fps`) | **`25.52 ms` (`39.18 fps`)** | **`3.56×`** |
| **纯空闲暂停 `rAF` 频率 / 1s 播放期顶栏 DOM 重绘** | `60 Hz` / 高频 | **`0 Hz` (0 次/500ms) / `0 次`** | **彻底静默 & 零重排** |

### 2.3 Bundle 体积与代码可维护性指标
| 指标项 | Before (`c995fd2`) | After (Wave 2.5) | 变化幅度 |
|---|---:|---:|---:|
| **Renderer 主入口 JS (`index-*.js`)** | `1,225,217 B` | **`212,042 B`** | **`-82.7%`** |
| **Renderer 首屏同步 JS 总计（含 `vendor-react` + `i18n`）** | `1,225,217 B` | **`518,682 B`** (+7 懒加载 `48,533 B`) | **`-57.7%`** |
| **Renderer CSS (`index-*.css`)** | `56,561 B` | **`46,628 B`** | **`-17.6%`** |
| **`App.tsx` 代码行数** | `3,995` 行 | **`1,499` 行**（拆 6 面板 + 7 Hooks） | **`-62.5%`** |
| **`mcp_engine.cpp` 代码行数** | `3,883` 行 | **`1,184` 行**（拆 4 域模块） | **`-69.5%`** |

---

## 3. 审片阶段 4 项真 Bug 拦截与闭环复验记录

1. **`#62 → #63`（P0 · Electron V8 Memory Cage External Buffer 弹窗冻死）**：`addon.cpp` `make_owned_buffer` 改用 `Napi::Buffer::Copy` 并为全部 7 个 `AsyncWorker::OnOK` 补 `try/catch`；在真实 Electron 二进制下复测 `electronV8CageOk: true` 且 `pnpm test:mcp:full` **39/39** 零异常。
2. **`#64 → #65`（P0 · 选中片段时预览画布挤飞 `-378px`）**：`theme.css` 与 `ViewerOverlay.tsx` 统一 `.viewer-overlay` 绝对定位与完整选框/手柄/安全线样式；复测 **`previewOffsetDx = 0px`**。
3. **`#64 → #65`（P0 · 切主题后时间轴卡死旧色 + MCP seek 时间码未刷新）**：`App.tsx` 改 `useLayoutEffect` 写 `data-theme`，`TimelineCanvas.tsx` 按 `${themeKey}:${domTheme}` 缓存刷新调色板并联动重绘动态层，补齐 `onMcpPlayback` `updateReadoutRef`；复测 `dark→light→dark` 秒回 `rgb(13,13,13)`，时间码同步刷新。
4. **`#66 → #67`（高危 · `VideoScopeBus` 首帧丢弃致示波器空白）**：增加零开销 `lastRawFrame` 缓存 + 订阅即算机制；复测 Case 2 RGB Parade（`14,769 px`）与 Case 4 波形图点选即刻点亮。

---

## 4. 四大场景 6 帧隔离 Electron 原图目视终审结论（全部 PASS）

1. **`wave2_verify_01_case2_parade_dark.png` — 场景 1（`1440×900` 暗色）**：Case 2 金缮 2.39:1 透明遮幅与 12 节拍标记完好，右侧 **RGB Parade** 三色示波器真实清晰点亮（`Y 14% / Blk 32.2% / Wht 1.5% / Warm`，`14,769 px`），时间码 `00:00:01:15` 精准同步。
2. **`wave2_verify_02_case4_zh_light_inspector.png` — 场景 2a（`1440×900` 中文 `zh-CN` + 浅色）**：Case 4 绿幕播客居中零偏移（`previewOffsetDx=0`）、Transform 拖拽选框精准叠加、右侧全中文检查器零英文残留且绿色波形图示波器清晰点亮。
3. **`wave2_verify_03_export_modal_zh_light.png` — 场景 2b（`1440×900` 中文浅色懒加载 `ExportModal`）**：弹窗具备 `role="dialog" aria-modal="true"`，居中无闪烁无溢出，焦点环与中文文案清晰工整。
4. **`wave2_verify_04_compact_dark_1280x720.png` — 场景 3（`1280×720` 紧凑暗色屏）**：从浅色切回暗色后底部时间轴立即恢复 `rgb(13,13,13)`，拆分后的 `TopTitleBar` / `MediaLibraryPane` / `TimelineToolbarAndHeaders` 零挤压零横向溢出（`clippedHdrButtons: []`）。
5. **`wave2_verify_05_magic_thinking_dotfield.png` — 场景 4a（`1440×900` 暗色 `MagicThinking`）**：10 档亮度桶批处理 `DotField` 与扫描光细腻流畅无色阶断层，时间轴虚线蚂蚁线幽灵槽锐利。
6. **`wave2_verify_06_magic_show_swarm_anchors.png` — 场景 4b（`1440×900` 暗色 `MagicShow` 蜂群演出）**：拆分子组件后全部 7 个 `data-magic-anchor` 坐标零漂移，蜂群多光标精准命中素材库、时间轴与检查器 3 张堆叠 `GRADE` 调色卡及顶栏胶囊。
