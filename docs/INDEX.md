# OpenEditroom 文档总索引（`v1.2.0`）

本项目严格按**需求、计划、模块设计、测试、总结、培训**六大目录分类维护文档；每个子目录下均维护独立 `INDEX.md`，持续追踪已完成与待完成内容。

| 目录 | 职责 | 索引入口 | 当前状态 |
|---|---|---|---|
| **需求** | 产品规格、`.room` v1 兼容契约、全软件 MCP 工具规格、快捷键/高密度时间轴与中文 IME 规格 | [docs/需求/INDEX.md](需求/INDEX.md) | 已全部落盘（产品规格 + 全软件 MCP 契约 + 快捷键/Marquee/Fade Handles 与中文 IME 四重防线） |
| **计划** | Windows 优先总路线图、阶段里程碑与任务分解 | [docs/计划/INDEX.md](计划/INDEX.md) | **Phase 0–5 (`v1.0.0`)、`v1.1.0` 超越版与 `v1.2.0` 迭代规划全部归档** |
| **模块设计** | 总体架构、Electron 零拷贝、C++20 核心与 NLE 状态机、`wgpu-native` WGSL、音频、MCP 与 AI 特色动画架构 | [docs/模块设计/INDEX.md](模块设计/INDEX.md) | **6 篇核心架构与模块设计文档全部落盘**（含 `06-Editroom-AI操作特色动画与蜂群演出架构.md`） |
| **测试** | 无头 `--selftest` 断言基线、多智能体 MCP 验收、色卡回归、4K60 压测与 AI 动画真机审片报告 | [docs/测试/INDEX.md](测试/INDEX.md) | **158/158** 无头断言全绿 + **35/35** `test:mcp`（`6.03s` / `11ms` 零阻塞）+ `v1.2.0` **36/36** `test:mcp:full` + 1440×900 6 帧 AI 动画视觉审片全绿（共 7 篇测试报告） |
| **总结** | 阶段复盘、性能优化实测与架构演进记录 | [docs/总结/INDEX.md](总结/INDEX.md) | 已归档 Phase 0–5（`v1.0.0`）与后续版本实测复盘 |
| **培训** | Windows 开发环境配置、编译压测、发行打包与 AI Agent 接入指南 | [docs/培训/INDEX.md](培训/INDEX.md) | 已更新 Windows 开发、双轨自测与 NSIS/Portable 打包指南 |
