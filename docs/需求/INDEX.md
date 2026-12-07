# 需求文档索引（`v1.3.0`）

## 已完成
- [01-产品规格与Editroom兼容标准.md](01-产品规格与Editroom兼容标准.md) — 工程格式 `.room` 双向兼容规范、核心剪辑功能清单与开源许可红线
- [02-MCP56全软件控制工具契约.md](02-MCP56全软件控制工具契约.md) — `v1.3.0` 全软件 **65 项** MCP 控制工具分类契约（含 `#63 relink_media`、`#64 transcribe_media`、`#65 case_library`、WSOLA `preserve_pitch`、ProRes/HEVC 10-bit HDR 导出、`DropShadow` 与 4 色卡拉 OK 字幕、异步后台导出及 `show_guides`）
- [03-快捷键与中文IME交互规格.md](03-快捷键与中文IME交互规格.md) — `v1.3.0` Windows/macOS/Linux 全量 50 项可自定义录制快捷键矩阵、画布直接拖拽与中心磁吸、时间轴多选/Marquee 框选/Fade Handles/C1 字幕轨、中文 IME 四重防线与右键菜单规格
- [04-Editroom全量源码逐文件功能对账与差距审计总报告.md](04-Editroom全量源码逐文件功能对账与差距审计总报告.md) — 原版 `robbietilton/Editroom` v1.2.8 全量 **93 份**文件（**44,797 行**，含 82 份核心 Swift **43,949 行**）逐文件双端行号对账、44 vs 65 MCP 工具参数矩阵与全局去重 P0(9) / P1(14) / P2(10) 修复路线图（顶部已回写 **Wave A 9/9 P0 清零 + Wave B 核心 P1 专业剪辑 1:1 拉齐** 进展）

## 未完成
- Wave A（`v1.2.1`）已 100% 清零 9 项 P0，Wave B（`v1.3.0`）已全面拉齐核心 P1 专业剪辑体验；仅余少量 `v1.4.0` 深水项（16-bit 线性 HDR / ONNX 视觉推理 / 跨平台签名自动更新）按 `04` 总报告路线图规划推进。
