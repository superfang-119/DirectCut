# Wave B（`v1.3.0`）P1 专业剪辑 1:1 拉齐双轨自测与 10 帧原图终审报告

> **验收日期**：2026-12-07
> **目标范围**：拉齐 [`04-Editroom全量源码逐文件功能对账与差距审计总报告.md`](../需求/04-Editroom全量源码逐文件功能对账与差距审计总报告.md) 中的全部核心 **P1 专业剪辑体验缺口**（`P1-1 ~ P1-12` 及 `P1-13` 真 dBFS LED 电平表）与 `P2-9 / P2-10` 边角契约（MCP 60% 公共标签过滤、`filmed` 日期、纯音频特效拦截、WAV `-1.1` / MP4 `-1.5 dBTP` 限幅分化、无头多连接并发与 `claude-app -32001` 软断连）。
> **验收结论**：**C++20 183/183 + 色卡 4 路编码全过 + 4K60 基准达标 + 桌面端构建 0 error + 44/44 真实 HTTP MCP 全量测试 + 隔离 Electron 5 大场景 10 帧高清原图逐张亲眼终审 100% 零缺陷通过！**

---

## 一、双轨自动化门禁与性能基准真值

| 验收项目 | 执行命令 | 实测结果 | 详细量化真值 |
|---|---|---|---|
| **C++20 原生自测** | `pnpm selftest` | **183 passed, 0 failed (`SELFTEST OK`)** | 新增 6 项 `WAVEB_*` 断言（由 177 → 183）：GPU 13-tap 投影 `shd_rgb=(242,35,35)`、卡拉 OK 逐词像素变色与源片段动态跟随、10 帧 Filmstrip **`17.12 ms`**（目标 `<80 ms`）、真 dBFS/PeakHold `-21.0 dB` 弹道、WAV `-1.10 dBTP` vs MP4 `-1.50 dBTP`、4 路并发 + `claude-app -32001` |
| **色卡与多格式回归** | `pnpm format-check` | **`FORMAT_CHECK OK`** | GPU Film print 32³ LUT `max_abs_err=1/255, MAE=0.3093, RMSE=0.3711`；H.264/HEVC × 16:9/9:16 全部 PASS（`59.6–82.3 fps`） |
| **4K60 / 倒放基准** | `pnpm bench` | **`BENCH OK`**（全部 MET 60fps） | 4K 32³ LUT **`114.58 fps`**（`8.73 ms`）；4K 3 层 WGSL 合成+LUT+遮罩+标题 **`94.50 fps`**（`10.58 ms`）；1080p D3D11VA 倒放 **`109.13 fps`**（`p50=0.45 ms`）；12fps `ScrubCache` mmap 倒放 **`1,327.95 fps`**（`0.75 ms`） |
| **前端类型与构建** | `pnpm typecheck && pnpm build` | **0 error / PASS** | `out/main/index.js 145.16 kB`、`out/preload/index.js 8.82 kB`、`index.js 340.49 kB`、`index.css 67.44 kB` + 7 异步按需 chunk（`ShortcutsModal 3.40 kB`、`ExportModal 13.89 kB`、`MagicBar 16.42 kB` 等） |
| **真实 HTTP MCP 全量** | `pnpm test:mcp:full` | **44 passed, 0 failed (`20.52s`, `MCP SELFTEST OK`)** | 65 工具 + NVENC 720p/9:16/ProRes/HEVC10 + 异步导出取消 + 新增 3 项 Wave B 回归：`WAVEB.drop_shadow_gpu_and_audio_effect_guard`、`WAVEB.karaoke_captions_4colors_and_render`、`WAVEB.list_media_and_analyze_filmed_contract`（实测 `filmed=2026-06-15T09:30:00.000000Z`, `audioFxRejected=true`） |

---

## 二、首轮原图审片拦截缺陷与秒修闭环复验

在隔离 Electron 5 大场景原图逐张审查中，首轮精准抓出 **1 项硬阻断真 Bug** 与 **2 组 UI 视觉瑕疵**，退回修复后全部重拍核验归零：

| # | 首轮拦截缺陷 | 根因定位 | 修复方案与重拍复验结论 |
|---|---|---|---|
| 1 | **🔴【硬阻断】按 `F` 切入全屏监视器（`ViewerScreen`）画布整屏黑屏** | 切入/退出全屏改变 `<canvas width/height>` 属性触发 DOM 位图清空，但 `App.tsx` 未监听 `[previewRenderDims.w, previewRenderDims.h, fullscreenViewer]` 重新绘制 | `ResizeObserver` 监听 `fullscreenViewer` 并新增 `useEffect` 在 `requestAnimationFrame` 后立调 `paintPreviewAt(playheadRef.current)`；全屏态同步隐藏红色选中框 `ViewerOverlay`。**复验**：1440×900 全屏实拍高清真人画面（`974.7 KB, rgb=[157,113,117]`）+ 底部浮层控制条，按 `Esc` 完整还原三栏。 |
| 2 | **🟠 `1280×720` 中文浅色 3 处折行/贴边穿帮**（LED `削波` 竖排折行、快捷键组合键胶囊折两行、序列宽高行 `×` 贴紧「高度」） | `.led-meter-clip` 与 `.shortcut-kbd-btn` 缺少 `white-space: nowrap; flex-shrink: 0;`；序列尺寸行缺间距 | `theme.css` 补全不换行约束、放宽 `.shortcuts-sheet-wide` 至 `min(900px, calc(100vw - 28px))` 并新增 `.seq-dims-row` / `.seq-dim-field`。**复验**：50 项快捷键胶囊 100% 单行（`maxKbdH=18px`）、LED `削波` 单行（`clipH=14px`）、序列宽高对齐清爽。 |
| 3 | **🟠 `C1` 字幕轨短间隔字幕块重叠重影 + 浅色文字对比度不足** | `TimelineCanvas.tsx` 绘制 `cw = Math.max(44, dur * pps)` 未按下一字幕起点钳位，且浅色主题沿用浅米字色 `#f5e9d4` | 提取 `computeCaptionCueBox` 统一绘制与命中，遇 `nextCue` 钳位至 `timeToX(nextCue.time) - cx - 2`；浅色主题切深琥珀 `#5c3b09`。**复验**：Case 4 密集字幕零重叠重影，深浅双主题高对比清晰。 |

---

## 三、隔离 Electron 5 大场景 10 帧原图逐张终审明细

全部 10 帧真机截屏与 GPU 输出原帧均经逐张原图目视核验，确认零黑屏、零重叠、零文字溢出、零硬编码英文：

| 场景 | 视口与主题 | 实测覆盖能力与原图核验结论 |
|---|---|---|
| **场景 1（2 帧）** | `1440×900` 暗色（Case 4 播客） | 顶部 **`C1` 独立字幕轨**防重叠胶囊清晰可点、V2 真实多帧 **Filmstrip** 胶片条、720p 高清预览呈现卡拉 OK 亮黄发声词 `to` + 轮廓投影、底部双握把 `ZoomScrollBar` + 右侧 `RowScaleBar` + **16 段 `-60..0 dBFS` LED 电平表**（静音零假电平显示 `-∞`）；右侧检查器三色轮亮度条、`TRANSITIONS In/Out`、`LEVELS`、`CHROMA KEY`、`MASK`（旋转/反选）、`DROP SHADOW`、`TRANSFORM & X/Y Motion Curve` 全部齐整零溢出。 |
| **场景 2（1 帧）** | `1440×900` 暗色（`ExportModal` 9:16） | 内嵌实时预览帧 + 所见即所得橙边 `1080×1920` 竖屏 **Reframe 裁剪框**实测拖拽联动 `Reframe X` 至 `67%`，`Est. Size: ~24.6 MB`、`1440p`、`High / Web`、`No Audio`、FSR 1.0 全部精准展示零溢出。 |
| **场景 3（1 帧）** | `1440×900` 暗色（全屏监视器） | 按 `F` 进入无干扰大画幅全屏监视器，高清画面完整满屏呈现、无红框干扰、底部悬浮传输控制栏与 LED 电平表清晰可操，按 `Esc` 瞬时恢复工作区。 |
| **场景 4（3 帧）** | `1280×720` 中文浅色紧凑屏 | ① **50 项自定义快捷键录制器弹窗**：全中文单行胶囊零溢出（`maxKbdH=18px`），点击进入脉冲录制态「`请按下组合键…`」；② **Case 2 标尺 Marker 浮窗**：弹出「`编辑标记 · 0.00s`」含改名/6 色点/删除/全列表跳转，LED `削波` 单行（`14px`）、序列宽高排版清爽；③ **多行 `MagicBar`**：高亮展示 `@selected` / `@in-out` 胶囊与区间提示条零溢出。 |
| **场景 5（3 帧）** | GPU / 渲染像素级原帧 | ① **WGSL 13-tap 轮廓投影**：红色投影精准贴合 `22°` 旋转圆角遮罩边缘，柔和自然无锯齿；② **卡拉 OK 首词高亮（`t=0.25s`）**：首词 `OpenEditroom` 亮黄 + 6px 蓝描边，其余词纯白；③ **卡拉 OK 推进至第 3 词（`t=2.10s`）**：`B` 切换亮黄，前词准确恢复纯白。 |
