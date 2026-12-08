# `DirectCut v2.0.0` 全栈 9 大门禁与 82 工具 100% 覆盖验收报告

> **验收日期**：2026-12-08
> **验证硬件与最终锁定二进制快照**：NVIDIA RTX PRO 6000 Blackwell（Vulkan）；全部 9 大门禁均在 `#269` 根治多机位静音伪峰 P0 Bug 后的同一锁定快照上实跑完成——`directcut-cli.exe`（`5,485,056 B`, 18:45:32）、`directcut_core.node`（`4,935,680 B`, 18:45:52）与 `apps/desktop/out/main/index.js`（`298,286 B`）
> **验收结论**：**全部 9 大双轨自动化门禁 0 失败绿灯通过（`selftest` 连续 2/2 轮 `252/252`、`test:unit 50/50`、双模式 `test:mcp 81/81` & `test:mcp:full 84/84` 均强制通过 `called=82/82 missing=none`、`test:ui 11/11` 0 异常）+ 6 张最终二进制新渲染帧与 UI 截图原图目视终审全部 PASS！**

---

## 一、最终锁定二进制全套 9 大双轨门禁精确真值总表

| # | 门禁命令 | 结果 | 精确量化实测真值 |
|---:|---|---|---|
| 1 | `pnpm selftest` ×2 | **PASS** | **Run 1 = `252/252 PASS` (`SELFTEST OK`)；Run 2 = `252/252 PASS` (`SELFTEST OK`)**；全部 10 项 `V200_WAVE2.*` 全绿：`gpu_fx_diff=18/18`、`trans=16/16`、`looks=14/14`、`captions=18/18`、`bezier max_err=0.000000`、`layouts=8/8`、`ncc_px_err=0.3827px`、`multicam aac_off=0.200000s / aac_conf=1.000000` |
| 2 | `pnpm format-check` | **PASS** | **`FORMAT_CHECK OK`**：32³ `Film print` LUT `max_abs_err=1/255, MAE=0.3093, RMSE=0.3711`；H.264/HEVC 16:9 & 9:16 往返 `73.9–99.8 fps`；**10-bit HEVC HLG & PQ 6-Patch 色卡双 PASS** |
| 3 | `pnpm bench` | **PASS** | **`BENCH OK`**（全面稳守 4K60+ 红线，无 FX 零开销）：4K LUT **`8.04 ms / 124.31 fps`**；4K 3 层合成 `10.91 ms / 91.64 fps`；**双槽 Staging Ring 4K `6.94 ms / 144.13 fps`**（`reuses=18`）；**1080p 预览 `5.00 ms / 199.89 fps`**；`ScrubCache` mmap 倒放 **`0.77 ms / 1,305.73 fps`** |
| 4 | `pnpm typecheck && pnpm build` | **PASS** | `tsconfig.node.json` + `tsconfig.web.json` **0 errors**；`electron-vite build` 全 PASS（main `298.29 kB` / preload `13.97 kB` / renderer `1.01s`，含 `VisualGalleryModal` 与 `MulticamModal` 异步分包） |
| 5 | `pnpm test:unit` | **PASS** | **50 passed, 0 failed**（22 suites；含 Wave 2 全部 7 项专项单测及 `#252` 审计防回归，含双份贝塞尔/转场交叉一致性校验） |
| 6 | `node scripts/make-icon.mjs --check` | **PASS** | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) 三端魔数与尺寸全过 |
| 7 | `pnpm release:dry-run` | **PASS** | **`DRY-RUN OK (v2.0.0)`**（root / desktop / `mcp_engine.cpp` 三处 `2.0.0` 一致 + 图标校验 + 元数据干跑全绿） |
| 8 | `pnpm test:mcp` & `pnpm test:mcp:full` | **PASS** | **双模式 82/82 全工具硬覆盖红线全绿**：<br>• **Gate 8a `pnpm test:mcp` (STANDARD)**：**81 / 81 PASS (`16.29s`)**，`MCP.100pct_all_82_tools_called_and_passed`（**`called=82/82 missing=none`**）、`V200.multicam`（`offset=0.200s sw=0->1->0 dissolved=true`）、`V200.keyframes_bezier`（`splitMaxErr=4.44e-16`）；<br>• **Gate 8b `pnpm test:mcp:full` (FULL)**：**84 / 84 PASS (`28.46s`)**，**`called=82/82 missing=none`**，`h264_nvenc` 720p (`7.43 MB`)、9:16 竖屏 (`4.34 MB, -14.11 LUFS`)、`prores_ks` (`43.00 MB`)、`hevc_nvenc` 10-bit HLG (`2.48 MB`)、导出后测 `-16.00 LUFS / -13.65 dBTP` 及 `--scrub-test` (`rc=0, avgMs=18.98`) 全绿 |
| 9 | `pnpm test:ui` | **PASS** | **11 / 11 PASS (`15.69s`, `UI E2E SELFTEST OK`)**：纯 Node 22 零依赖真实 Electron CDP 点击级自动化，`UI.10` 画廊 4 页签（`fx=18, tr=16, looks=14, layouts=8`）+ 多机位弹窗全通，`UI.11` **`exceptions=0, consoleErrors=0`** |

---

## 二、Wave 2 新增端到端测试脚本覆盖摘要

- **`scripts/mcp-e2e-selftest.mjs`（+546 行）**：全线升级 `v2.0.0` / `82` 工具、硬门禁升级 **`MCP.100pct_all_82_tools_called_and_passed (called=82/82 missing=none)`**、`COLOR.list_looks_14`，新增 **7 项 `V200.*`** 端到端链路断言（覆盖 18 WGSL FX、16 转场、18 字幕模板与双语指纹、9 属性贝塞尔 de Casteljau 切分误差 `4.44e-16`、FlexCrop/BgFill/8 布局/Auto-Reframe、18×32 安全区避脸与 NCC 追踪，以及真实 H.264+AAC 非对称三拍手 `+0.200s` 多机位同步与 `0→1→0` 可逆切机位）；
- **`scripts/ui-e2e-selftest.mjs`（+66 行）**：新增 `UI.10_gallery_modal_4_tabs_and_multicam_modal`（点击验证 4 页签 `18/16/14/8` 与多机位弹窗并截屏）及 `UI.11` 零错门禁；
- **`scripts/run-community-cases.mjs`**：同步 `v2.0.0` 标识。

---

## 三、6 张最终二进制原图视觉终审结论

全部 6 张最终锁定二进制输出帧与全窗体 UI 截图均已通过 `read_file` 原图亲眼核验 PASS：

1. **`v200_fx_stack_render.png`**：WGSL `rgb_split` 色散分离与 `vignette` 暗角效果清晰自然、零块状伪影；
2. **`v200_transition_whippan.png`**：`whipPanLeft` 中点双镜无缝交界配真实水平运动模糊拖影，零黑缝零撕裂；
3. **`v200_caption_pill_bilingual.png`**：圆角深色胶囊底块 + 中英 4 行语义混排 + 关键词明黄高亮，字形锐利零方块零裁边；
4. **`v200_flexcrop_bgfill_layout.png`**：9:16 竖屏居中原画 + 同源模糊上下满填零黑边 + 右下角等距圆角 PiP 平滑无锯齿；
5. **`ui_09_gallery_modal.png`**：顶栏清晰显示 `MCP 82`、`画廊`、`多机位` 入口，可视化画廊 4 页签缩略图网格排列整齐清爽；
6. **`ui_10_multicam_modal.png`**：多机位弹窗建组/同步/切机位交互区域对齐清晰，零重叠零溢出。

关联归档文档：[`07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md`](../模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md)、[`18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md`](../总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md)。
