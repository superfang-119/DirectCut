# 04 - Phase 3 实测复盘：专业调色、GPU 特效、广播级音频母带与 FCPXML 1.10

> 日期：2026-12-06  
> 真机硬件：Windows 11 x64 (`10.0.26300`) · MSVC 19.50 (C++20) · NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan] · WASAPI

---

## 一、原子交付与 Git 提交记录

| 原子项 | 核心交付内容 | Commit |
|---|---|---|
| **项 3.1** | 8 款内置 Look 数学曲线（含 20 参数 Kodak 2383 `Film print`、`Golden hour`、`Bleach bypass`、`Pastel`、`Warm film`、`Teal and orange`、`Mono`、`Cool night` + 历史兼容 `Faded`）、`.cube` 3D LUT 解析器与三线性插值、`lookIntensity` 融合烘焙进 32³ GPU LUT | `9891d9f` |
| **项 3.2** | Photoshop 7 色域 `Hue/Saturation`（15°–45° 渐变权重）、`Levels` 黑白场/中灰与 64-bin 真实亮度直方图、48³ 绿/蓝幕抠像与溢色抑制、SDF 圆角羽化蒙版与投影（单 Pass WGSL `composite_layer.wgsl` 96B 统一缓冲 + `media_exporter.cpp` `ZoomMove`/`AxisMove` 曲线接入） | `65966e4` |
| **项 3.3** | 64³ `SourceColorSpace` 色彩还原（Apple Log / Apple Log 2 / Rec.2020 HLG / PQ + CIE XYZ D65 精确色域矩阵 + HDR→SDR 滚落）、MIT 开源 AMD FidelityFX FSR 1.0 两阶段 WGSL Compute Shader（Pass 0 12-tap EASU 方向自适应上采样 + Pass 1 5-tap RCAS 鲁棒锐化） | `97b6423` |
| **项 3.4** | ITU-R BS.1770-4 K-加权综合响度计（48kHz 双级 Biquad + 400ms 75% 重叠门控块）、4× 过采样 16-tap Hann-Sinc 真峰值检测与 5ms 前瞻 `-1.0 dBTP` 砖墙限幅器、4 轮迭代 `-14/-16/-23 LUFS` 闭环、7 步双干声人声隔离 DSP（STFT 谱减 + 二阶差分互相关对齐 + 6 段播音室 EQ + 10.5kHz 门控气声回收），贯通 WAV/MP4 导出与 MCP 回执 | `e36a78a` |
| **项 3.5** | 完整 `FCPXML 1.10` 导出器（精确约分 `Rational`、音画联动 `<asset-clip>`、正负泳道、转场/标记/标题/变速）、横转竖 9:16 / 1:1 / 4:5 Reframe 焦点裁剪 + FSR 1.0 导出、桌面端专业检查器 UI（Look / `.cube` / 64-bin 实时直方图 Levels / 7 色域 HueSat / 抠像 / SDF 蒙版 / `76pt` SpeedRamp & Zoom 曲线 / Voice Isolation）与 `openeditroom_core.node` 重编 | `e4280c4` |

---

## 二、真机定量实测结果（`openeditroom-cli.exe --selftest`）

| 验证维度 | 实测输出指标 | 状态 |
|---|---|---|
| C++20 全模块编译（`core`/`gpu`/`audio`/`media`/`ai`/`mcp`/`cli`/`addon`） | 自有代码 **0 警告 0 错误** | ✅ |
| 全量无头自测总计 | **84 passed, 0 failed (`SELFTEST OK`)** | ✅ |
| `.cube` 3D LUT + `Mono` Look（真实 Vulkan GPU） | `gpu_cube_swap_rb: rgb=(20,40,220)`；`gpu_mono_look: rgb=(68,68,68)` | ✅ |
| WGSL 单 Pass 绿幕抠像与圆角羽化蒙版 | 绿幕透出纯蓝背景 `left_rgb=(0,0,255)`，前景保色 `right_rgb=(210,190,40)`；蒙版中心 `255`、圆角外 `0` | ✅ |
| 64³ Apple Log & HDR (HLG/PQ) 色彩还原 | Apple Log 18% 灰精准映射 `mid=0.398805`，`hlg75=0.569745`，`pq58=0.567826` | ✅ |
| AMD FidelityFX FSR 1.0 (WGSL EASU + RCAS) 2× 超分 | 斜边 2× 放大无振铃 `range=[25,240]`，边缘梯度能量 `edge_grad=16400` | ✅ |
| ITU-R BS.1770-4 K-加权响度标定（0.5 振幅 1kHz 立体声） | 实测 `-6.0139 LUFS`（理论 `-6.02 LUFS`，误差 `0.006 LU`）、真峰值 `-6.0206 dBTP` | ✅ |
| 4 轮迭代 `-14 LUFS` 标准化 + 4× 过采样砖墙限幅 | 实测收敛至 **`-14.0527 LUFS`**，真峰值锁死 **`-1.000001 dBTP`**，总帧数 0 漂移 | ✅ |
| 7 步双干声人声隔离（含 55Hz 交流声 + 宽带白噪） | 信噪比从 `10.65 dB` 提升至 **`27.37 dB`**（净提升 **`+16.73 dB`**） | ✅ |
| FCPXML 1.10 生成与约分帧率精度 | 输出 `2874 bytes`，`30fps → 1/30s`、`29.97fps → 1001/30000s`，全标签与 `file:///` URI 完整 | ✅ |
| 9:16 竖屏 Reframe + FSR 1.0 + `-14 LUFS` 实机 MP4 导出 | 输出 `180×320`（`h264_nvenc`），实测 **`-14.000000 LUFS`**、`tp=-14.05 dBTP` | ✅ |
| `openeditroom_core.node` Node-API 实机加载冒烟 + Electron 构建 | `looksCount=8`、`histLen=64`、`fcpOk=true`；`pnpm typecheck` & `pnpm build` 0 错误 | ✅ |

---

## 三、自测捕获并修复的隐蔽问题
1. **FCPXML 帧率表顺序误配陷阱**：原版候选表将 `29.97` 排在 `30.0` 之前且采用 `|cand - fps| < 0.05` 首个命中策略，由于 `|29.97 - 30.0| = 0.03 < 0.05`，会导致 `30fps` 工程被错误标成 `1001/30000s`（29.97fps）。已在 `fcpxml_exporter.cpp` 改为**最小差值最近邻匹配**，同时覆盖 `30fps -> 1/30s` 与 `29.97fps -> 1001/30000s` 双向断言。
2. **C++20 `std::filesystem::u8path` 与 N-API `size_t` 编译告警**：改为标准 C++20 `std::u8string_view` 路径构造与显式 `uint32_t` 索引转换，保持全工程自有源码 **0 警告**。

---

## 四、进入 Phase 4 准备
- Phase 4 将聚焦 **Magic AI 编排与全窗透明光标蜂群演出**：`@clip` / `@playhead` / `@selected` / `@marker` 中文 IME 友好提及输入、7 大确定性快路径、本地 LLM（Ollama / LM Studio / OpenAI-compatible）与外部只读 CLI 沙箱调度、`?draft=<token>` 语义 Diff DAG 与全窗蜂群光标动画。
