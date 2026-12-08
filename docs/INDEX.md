# DirectCut 文档总索引（`v1.9.0` · Wave 1 脚本文字剪辑、Silero-VAD、导出 QA 与 77/77 全软件 MCP 收官）

> **品牌与兼容声明**：本项目已于 Phase 0 完成全仓无损品牌重构为 **`DirectCut`**（原生二进制 `directcut-cli` / `directcut_core.node`、桌面包 `@directcut/desktop`、Windows 启动脚本 `start-directcut.bat`），**100% 保持对 `.room` 工程格式双向无损兼容，同时支持 `.dcut` 专属后缀**；历史阶段归档文档保留原貌只读留痕，远端仓库地址沿用 `https://github.com/superfang-119/OpenEditroom`。

本项目严格按**需求、计划、模块设计、测试、总结、培训**六大目录分类维护文档；每个子目录下均维护独立 `INDEX.md`，持续追踪已完成与待完成内容。

| 目录 | 职责 | 索引入口 | 当前状态 |
|---|---|---|---|
| **需求** | 产品规格、`.room`/`.dcut` 兼容契约、全软件 77 MCP 工具契约与 103 IPC 映射、快捷键/中文 IME 规格、原版 93 文件六轮对账及 OpenChatCut 净室路线图 | [docs/需求/INDEX.md](需求/INDEX.md) | 已落盘 11 篇（含 `04`–`09` 六轮对账、`10` MCP 103 IPC 核验、`11` 净室路线图，**Wave 1 已于 `v1.9.0` 落地并扩至 `77/77` MCP**） |
| **计划** | Windows 优先总路线图、阶段里程碑与任务分解 | [docs/计划/INDEX.md](计划/INDEX.md) | **Phase 0–5 (`v1.0.0`)、`v1.1.0` 超越版与 `v1.2.0` 迭代规划全部归档** |
| **模块设计** | 总体架构、Electron 零拷贝、C++20 核心与 NLE 状态机、`wgpu-native` WGSL、音频、MCP 4 域拆解与 AI 特色动画架构 | [docs/模块设计/INDEX.md](模块设计/INDEX.md) | **6 篇核心架构与模块设计文档全部落盘**（含全软件 MCP 架构与 `06-Editroom-AI操作特色动画与蜂群演出架构.md`） |
| **测试** | 无头 `--selftest`、前端单测、色卡与 10-bit HLG/PQ、4K60+ 压测、77/77 双模式 MCP 验收与 CDP 点击级 UI 审片报告 | [docs/测试/INDEX.md](测试/INDEX.md) | **DirectCut `v1.9.0` 9 大门禁全绿**：连续 3/3 轮 **242/242** `--selftest` + **43/43** 前端单测 + 双模式 **`test:mcp` 74/74 & `test:mcp:full` 77/77 (`called=77/77`)** + **10/10** `test:ui` + 4K 双槽 Staging Ring **`141.74 fps`** / 1080p **`198.99 fps`** + 6 张原图终审全绿（共 18 篇测试报告） |
| **总结** | 阶段复盘、极限性能优化、差距清零、`v1.3.1`–`v1.8.0` 与 `DirectCut v1.9.0`（Wave 1）脚本文字剪辑/Silero-VAD/导出 QA 升级总结 | [docs/总结/INDEX.md](总结/INDEX.md) | 已归档 Phase 0–5（`v1.0.0`）至 **`DirectCut v1.9.0`（Wave 1）脚本文字剪辑、Silero-VAD、导出 QA 与 77 工具升级总结**（共 17 篇） |
| **培训** | Windows 开发构建、AI Agent 5 大案例库实战与跨平台签名发版/三端 CI 运维手册 | [docs/培训/INDEX.md](培训/INDEX.md) | 已落盘 3 篇（含 **`03-跨平台签名发版与三端CI运维手册.md`**、Windows 构建指南与 5 大社区案例库实战手册） |
