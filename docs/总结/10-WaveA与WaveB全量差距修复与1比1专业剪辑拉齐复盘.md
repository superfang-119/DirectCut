# Wave A（`v1.2.1`）与 Wave B（`v1.3.0`）全量差距修复与 1:1 专业剪辑体验拉齐复盘

> **复盘日期**：2026-12-07
> **审计起点**：[`04-Editroom全量源码逐文件功能对账与差距审计总报告.md`](../需求/04-Editroom全量源码逐文件功能对账与差距审计总报告.md)（`08e0f6a`，覆盖原版 `robbietilton/Editroom` v1.2.8 全部 **93 份 / 44,797 行**逐文件对账）
> **交付里程碑**：
> - **Wave A（`v1.2.1`，`1b61ec7`）**：**100% 清零全部 9 项 P0 实测真 Bug 与 `.room` 跨端互操作断层** + 补齐 `.githooks/pre-commit`（`P2-2`）；
> - **Wave B（`v1.3.0`）**：**全面拉齐核心 P1 专业剪辑 1:1 体验（`P1-1 ~ P1-12` + `P1-13` 真 dBFS LED 电平表）与 `P2-9 / P2-10` 边角契约**。

---

## 一、两波攻坚架构总览与跨端共享契约

本轮迭代严格遵循「**先全量源码对账定标 → Wave A 止血全部 P0 根因 → Wave B 并行拉齐 P1 专业交互 → 每波双轨门禁 + 隔离 Electron 原图目视终审**」的工程纪律，前后端在共享跨端契约下零冲突并行推进：

### 1.1 Wave A（`v1.2.1`）：9 项 P0 彻底止血（50 文件，`1b61ec7`）
- **音频与色彩渲染根治（`P0-1 / P0-2 / P0-3`）**：
  - `AudioMixerCore` 严格只混 `ClipKind::Audio`（孤立无关联音频旧视频兜底），根除联动 A/V +6 dB 双倍混音与 Mute/Solo/删音轨漏音，并自动继承视频转场等功率/线性交叉淡化与 `leadIn/tailOut` 借帧；
  - 打通离线/实时混音（含 WSOLA）、闪避与波形提取全链路的 `clip.is_reversed()` 反向 PCM 采样（彻底消除“画倒声正”）；
  - `media_probe.cpp` 解析 QuickTime `camera.log`/`LogTransferFunction`（Apple Log / Log 2）与 HLG/PQ 元数据，持久化至 `.room` `sourceColor` 并透传至 `CompositeLayer::source_color`。
- **`.room` 5 项双向 Schema 兼容 + TS 编辑收口（`P0-4 / P0-5`）**：
  - 统一双向无损兼容 `LevelsAdjust.midtones`（Photoshop Gamma 1.0 兼容旧 0.5）、`ClipMask` `rotation`/`keepOutside`（GPU WGSL 112B uniform 真渲染）、`ZoomMove`/`AxisMove` `"inOut"`/`"in_out"`、`captionFixes` 数组/词典双读与 `magicHistory` `{text,tab,date}` 双读去重；
  - 前端拖放/新增/复制/移动/裁剪全面收敛至 `resolveOverlapsInProject`、`SpeedRamp` 24 段 Simpson 积分 + 40 步二分、`fit/shiftClipTransform`，右键 Freeze 真拆插 `2.0s` 定格帧（0 重叠）、Reverse 镜像 `sourceStart`/`ramp.mirrored` 并联动音轨。
- **可控性、稳定性与零 `std::system()` 安全升级（`P0-6 / P0-7 / P0-8 / P0-9 / P2-2`）**：
  - `MagicShow` 引入延迟草稿提交与全阶段 capture `Escape` 监听，演播中断 100% 零痕迹回滚前后端；
  - `PlaybackGate::end_playback()` 无锁 CAS 防下溢；导出补齐 NTSC 精确有理数帧率（`24000/1001`、`30000/1001`、`60000/1001`）、N-API `exportProjectWithProgress`/`cancelExport`（TSFN 限频推送 + 取消删残片）、MCP `export(wait:false, quality:"web")` 与桌面端后台 `ExportQueue` + 顶栏 `ExportProgressPill`；
  - 落地单实例锁 + `second-instance`/`argv`/`open-file` 双击 `.room` 打开、Untitled 2.5s 防抖 `userData/Recovery/`、Tab 槽位恢复与 6 语种脏 Tab 关闭确认；
  - 离线补齐 `LocalZoom`/`LocalRamp`/`LocalAdd`/`LocalImprover`/`LocalCombined` 5 大本地快路径与 `"Faded"` Look，主进程新增免 Key 直驱本机 `claude -p`/`codex exec` CLI 适配器与 87 行专业剪辑师 System Prompt；`whisper.cpp` 与 `download_media` 全线告别 `std::system()` 改用 `CreateProcessW(CREATE_NO_WINDOW)`/`posix_spawn`，`download_media` 补全 200MB/MIME/音轨 `>=1s`/`Downloads/Sources.txt` 版权溯源；仓库新增 `.githooks/pre-commit`（`100755`）。

### 1.2 Wave B（`v1.3.0`）：核心 P1 专业剪辑 1:1 体验全面拉齐
- **新增共享跨端数据与 N-API 契约**：
  - 数据模型向后兼容扩展 `Clip.dropShadow { on, color, blur, opacity, offsetX, offsetY }`、`CaptionStyle { textColor, highlightColor, outline, outlineColor }` 与 `AudioSnapshot { dbL, dbR, peakHoldDbL, peakHoldDbR, clipped }`；
  - `openeditroom_core.node` 新增 V8 Cage 安全（`Buffer::Copy` + `OnOK try/catch`）的 `renderAssetFrameAsync` 与 `extractFilmstripAsync`（单解码器顺序抽帧 + 复用 MJPEG 编码器，10 帧仅 **`13.9–17.1 ms`**），同时 `renderFrameAsync` 突破 480p 升级至自适应 720p/1080p（支持至 4K）。
- **GPU 渲染、动态卡拉 OK 与专业音频指标（C++20 底层）**：
  - `composite_layer.wgsl`（`LayerUniforms` 扩至 144B，仍在 256B 对齐槽内零额外显存）+ CPU 兜底实现 13-tap 轮廓投影 pre-pass；`ZoomMove` 补齐 `clampOffsets` 防出画黑边；`Solid`/`Text` 强制跳过 `grade`；导出挂 RAII `WgpuCompositor::purge_transient_pools()` 及时回收 4K 临时池；
  - `CaptionRenderer` 实现 GDI+ 普通/高亮双路径卡拉 OK 逐词变色与自定义描边，支持源片段移/裁/变速/倒放动态跟随；
  - 彻底清除无音频设备时的 `0.35/0.32` 假电平，上线真实 `-96..0 dBFS` + 1.2s Peak Hold + 18 dB/s 弹道缓落 + `clipped` 红灯；
  - 补全 `P2-9 / P2-10` 边角契约：`list_media` 过滤 `>=60%` 公共标签、`analyze_media` 输出 `filmed`、`set_effects` 拦截纯音频传视频特效、WAV `-1.1 dBTP` / MP4 `-1.5 dBTP` 限幅分化、`McpHttpServer` 有界多连接并发与 `X-Editroom-From: claude-app` `-32001` 软断连。
- **桌面端全维度 1:1 专业交互升级（React + Electron，6 语种 × 5 主题零溢出）**：
  - **检查器全能化**：新增 `InspectorPrimitives.tsx`（点击直输+`↑↓`微调、折叠记忆+修改红点+分区级 Copy/Paste/Reset、系统全字体搜索 `FontPicker`），补齐 Sequence 编辑、三色轮亮度条、独立进/出 `Transitions`、Fade 4 曲线、Mask 旋转/反选、独立 `Drop Shadow`、Transform X/Y `AxisMove` 曲线、Speed `10%–5000%` 对数调节与字幕 4 项卡拉 OK 配色；
  - **监视器与导出**：新增 `F` 键无干扰全屏监视器（`ViewerScreen`）、`Fit/25%/50%/100%/200%` 缩放、可点击直输时间码 `TimecodeField`、5 键步进传输与 `Loop (L)`、16 段 `-60..0 dBFS` Canvas LED 电平表、空时间轴引导卡；`ExportModal` 内嵌实时预览帧 + 所见即所得拖拽 9:16/1:1/4:5 Reframe 裁剪框 + `1440p`/`High-Web`/`No Audio`/预估体积/`FCPXML 1.10` 摘要卡；
  - **时间轴、素材库、快捷键与 MagicBar**：上线顶部 `C1` 独立字幕轨、真多帧 Filmstrip、Skim (`K`)、裁边/悬停 `SourcePreview`、Marker 改名/6 色/跳转浮窗、标尺 In/Out 与转场边拖拽、音频内联 Gain 线（双击归 0 dB）、`Alt`-克隆、边缘自动滚屏、外部文件直拖落轨、双握把 `ZoomScrollBar` + `RowScaleBar`、音轨 `GainPill` + 多轨 `Duck Under`；素材库新增列表视图、多选批拖、悬停擦洗、离线红标与 `Delete from Media`；跨 Tab 片段剪贴板（`Ctrl+C/X/V`）；50 项自定义快捷键搜索/录制/冲突抢占；多行自增高 `MagicBar`（草稿保持、`@selected`/`@in-out`/`@folder:` 高亮胶囊、同名 `·2` 消歧、`↑↓` 历史回溯、Markdown 链接 `MagicNotePopover`）与顶栏 Tab 溢出折叠菜单。

---

## 二、两轮真机测试与原图审片累计拦截根治的 6 项真缺陷

坚持「**先跑双轨自动化门禁 + 隔离 Electron 实机逐张原图审片，发现瑕疵即刻退回秒修重拍**」机制，在 Wave A 与 Wave B 两轮中合计拦截并彻底根治了 **6 项**肉眼单靠编译与单测无法发现的真实联调与视觉 Bug：

| 轮次 | 拦截缺陷 | 根因与闭环修法 | 复验结果 |
|---|---|---|---|
| **Wave A #1** | **P0-6 `MagicShow` 演播中按 `Escape` 无响应且 Case 2 动画模式提前写脏 C++** | `Escape` 监听在切入 `editing` 后卸载，`caseLibrary.ts` 演前即调 `setProjectJson` | 新增全阶段 capture `Escape` 监听、动画模式延后提交并在中断时回写 C++；复验 0 片段零残留。 |
| **Wave A #2** | **P0-5 右键定格帧 6 语种文案仍写 `1.5s`** | `i18n.ts` 旧文案与新 `2.0s` 行为脱节 | 全 6 语种统一改 `2s / 2 秒` 并实测核验。 |
| **Wave A #3** | **P0-9 `download_media` 漏读 `source_page` 与英式 `licence`** | 写 `Sources.txt` 时仅读 `credit`/`license` | 抽统一 `format_download_source_entry()` 兼容读取并防 CRLF 注入，加 `WAVEA_P09` 断言。 |
| **Wave B #4** | **🔴 按 `F` 切入全屏监视器画布整屏黑屏** | DOM 重设 `<canvas width/height>` 清空位图后未触发 `paintPreviewAt` 重绘 | 监听 `[previewRenderDims.w, previewRenderDims.h, fullscreenViewer]` 在 rAF 后立调重绘并隐藏全屏红框；重拍 1440×900 高清实拍全绿。 |
| **Wave B #5** | **`1280×720` 中文浅色 LED `削波`、快捷键胶囊折行与序列宽高贴边** | 胶囊缺 `white-space: nowrap; flex-shrink: 0;` 与行间距 | `theme.css` 与 `.seq-dims-row` 精细加固；重拍 `maxKbdH=18px`、`clipH=14px` 全部严格单行。 |
| **Wave B #6** | **`C1` 字幕轨短间隔重叠重影 + 浅色低对比度** | 字幕宽 `Math.max(44, dur*pps)` 未按下一字幕起点钳位 | 提取 `computeCaptionCueBox` 遇 `nextCue` 严格钳位，浅色切深琥珀 `#5c3b09`；重拍零重影高对比。 |

---

## 三、演进量化对比（Wave 2.5 → Wave A → Wave B）

| 核心指标 | Wave 2.5（`6a7e040`） | Wave A（`1b61ec7`） | Wave B（`v1.3.0`） | 结论 |
|---|---:|---:|---:|---|
| C++20 `--selftest` | 163/163 | 177/177（+14） | **183/183（+6）** | 0 failed，全量覆盖 P0/P1 核心引擎 |
| `pnpm test:mcp:full` | 39/39（`17.10s`） | 41/41（`19.98s`） | **44/44（`20.52s`）** | 65 MCP 工具 + 异步导出 + 投影/卡拉 OK 全绿 |
| GPU Film print 色准 | `max_abs_err=1/255` | `max_abs_err=1/255` | **`max_abs_err=1/255`** | 零退化，4 路 H.264/HEVC 编解码全 PASS |
| 4K 32³ LUT / 4K 3 层合成 | `155.04 / 106.97 fps` | `159.73 / 113.66 fps` | **`114.58 / 94.50 fps`** | 新增 13-tap 投影 & 旋转反选遮罩后仍远超 60fps |
| 1080p 倒放 / `ScrubCache` 倒放 | `96.60 / 1331.59 fps` | `119.83 / 1375.76 fps` | **`109.13 / 1327.95 fps`** | 流畅高帧率无回退 |
| 10 帧 Filmstrip 抽帧 | 无（单图平铺） | 无 | **`13.9–17.1 ms`** | 远超 `<80 ms` 目标 |
| 桌面端预览分辨率上限 | `854×480` | `854×480` | **自适应 `1280×720+`** | 突破 480p，高清清晰不卡顿 |

---

## 四、后续 `v1.4.0` 明确留存项（少量非阻断演进规划）

Wave A + Wave B 已清零全部 **9 项 P0**、核心 **P1 专业剪辑 1:1 体验** 与 `P2-2 / P2-9 / P2-10`；原审计总报告中仅剩以下偏重分发基建与深水硬件/模型能力的项留归 `v1.4.0` 推进：
1. **真 16-bit 浮点线性 HDR 合成管线（`P1-13` 后半）**：HDR 工程切换 `RGBA16Float` 线性 Rec.2020 工作空间；
2. **离线 ONNX 视觉/人脸/美学推理 + 磁盘目录树实时监控热重载（`P1-14` 后半）** 与 `AutoPlanner` `LocalRecipe` 多参数配方；
3. **跨平台商业分发闭环（`P2-1` 等）**：`apps/desktop/build/` 品牌图标（`.ico`/`.icns`/`.png`）、`electron-updater` 自动更新与 `.github/workflows/release.yml` 签名公证流、非 Windows 真实 FreeType/CoreText `TextRenderer`、人声分离双干声与 `.wave` 磁盘缓存。

详细验收证据见 [`10-WaveA-P0全量止血与互操作修复验收报告.md`](../测试/10-WaveA-P0全量止血与互操作修复验收报告.md) 与 [`11-WaveB-P1专业剪辑拉齐双轨自测与10帧原图终审报告.md`](../测试/11-WaveB-P1专业剪辑拉齐双轨自测与10帧原图终审报告.md)。
