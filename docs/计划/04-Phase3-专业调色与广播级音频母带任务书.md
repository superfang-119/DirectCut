# Phase 3 详细迭代任务书：专业调色、GPU 特效与广播级音频母带

> 状态：已完成（2026-12-06，84/84 `--selftest` 全绿，5 项原子提交全部推送至 `origin/main`）  
> 交付纪律：**每完成一项独立原子任务，必过本地编译与真机 `--selftest` 验收，随后立即 `git commit && git push origin main`**。

---

## 原子任务清单

- [x] **项 3.1**：8 款内置 Look 数学曲线（`Warm film`、`Golden hour`、`Film print`、`Teal and orange`、`Pastel`、`Bleach bypass`、`Mono`、`Cool night` + 兼容 `Faded`）与 `.cube` 3D LUT 解析器（三线性插值 + `lookIntensity` 融合烘焙进 32³ GPU LUT）→ 像素真值 `--selftest` → 推送 Git
- [x] **项 3.2**：GPU WGSL 特效管线升级（`Hue/Saturation` 7 色域、`Levels` 黑白场/中灰与 64-bin 真实直方图、`48³` 绿幕/蓝幕抠像与溢色抑制、`ClipMask` 圆角羽化蒙版与阴影）→ 像素真值 `--selftest` → 推送 Git
- [x] **项 3.3**：64³ Apple Log / Apple Log 2 还原 LUT、10-bit HDR 线性合成路径与 AMD FidelityFX FSR 1.0（EASU + RCAS）WGSL 超分管线 → 像素真值与锐度 `--selftest` → 推送 Git
- [x] **项 3.4**：广播级音频母带（ITU-R BS.1770-4 K-加权综合响度计、4× 过采样 16-tap Sinc 真峰值限幅器 `-1.0 dBTP`、4 轮迭代 `-14/-16/-23 LUFS` 闭环及 7 步双干声人声隔离/可插拔 DeepFilterNet3）→ 接入导出与 MCP 回执 + `--selftest` → 推送 Git
- [x] **项 3.5**：FCPXML 1.10 完整导出器、桌面端专业检查器 UI（Look / `.cube` / HueSat / Levels 直方图 / 蒙版 / 绿幕 / `76pt` SpeedRamp & Zoom 交互曲线 / 横转竖 Reframe 导出）→ 重编 `openeditroom_core.node` + 桌面构建验收 → 推送 Git
