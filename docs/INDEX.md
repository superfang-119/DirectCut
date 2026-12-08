# DirectCut 文档总索引（`v2.0.0` · Wave 2 18 WGSL FX、16 转场、多机位、视觉追踪与 82/82 全软件 MCP 收官）

> **品牌与兼容声明**：本项目已于 Phase 0 完成全仓无损品牌重构为 **`DirectCut`**（原生二进制 `directcut-cli` / `directcut_core.node`、桌面包 `@directcut/desktop`、Windows 启动脚本 `start-directcut.bat`），**100% 保持对 `.room` 工程格式双向无损兼容，同时支持 `.dcut` 专属后缀**；历史阶段归档文档保留原貌只读留痕，远端仓库地址沿用 `https://github.com/superfang-119/OpenEditroom`。

本项目严格按**需求、计划、模块设计、测试、总结、培训**六大目录分类维护文档；每个子目录下均维护独立 `INDEX.md`，持续追踪已完成与待完成内容。

| 目录 | 职责 | 索引入口 | 当前状态 |
|---|---|---|---|
| **需求** | 产品规格、`.room`/`.dcut` 兼容契约、全软件 82 MCP 工具契约与 103 IPC 映射、快捷键/中文 IME 规格、原版 93 文件六轮对账及 OpenChatCut 净室路线图 | [docs/需求/INDEX.md](需求/INDEX.md) | 已落盘 11 篇（含 `04`–`09` 六轮对账、`10` MCP 103 IPC 核验、`11` 净室路线图，**Wave 1 + Wave 2 均已落地并扩至 `82/82` MCP**） |
| **计划** | Windows 优先总路线图、阶段里程碑与任务分解 | [docs/计划/INDEX.md](计划/INDEX.md) | **Phase 0–5 (`v1.0.0`)、`v1.1.0` 超越版与 `v1.2.0` 迭代规划全部归档** |
| **模块设计** | 总体架构、Electron 零拷贝、C++20 核心与 NLE 状态机、`wgpu-native` WGSL、音频、MCP、AI 动画及 `v2.0.0` Wave 2 原生引擎与 82 工具架构 | [docs/模块设计/INDEX.md](模块设计/INDEX.md) | **7 篇核心架构与模块设计文档全部落盘**（最新新增 **`07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md`**） |
| **测试** | 无头 `--selftest`、前端单测、色卡与 10-bit HLG/PQ、4K60+ 压测、82/82 双模式 MCP 逐工具实测验收与 CDP 点击级 UI 审片报告 | [docs/测试/INDEX.md](测试/INDEX.md) | **DirectCut `v2.0.0` 9 大门禁 + 82/82 逐工具实测全绿**：`selftest` **252/252** + `test:unit` **50/50** + 双模式 **`test:mcp` 81/81 (526 calls) & `test:mcp:full` 84/84 (534 calls, `called=82/82`)** + `test:ui` **11/11** + 4K 双槽 Staging Ring **`144.13 fps`** / 1080p **`199.89 fps`**（共 20 篇测试报告，含 `#1`–`#82` 全明细表） |
| **总结** | 阶段复盘、极限性能优化、差距清零、`v1.3.1`–`v2.0.0` 升级总结与全 MCP 实战成片交付报告 | [docs/总结/INDEX.md](总结/INDEX.md) | 已归档 Phase 0–5（`v1.0.0`）至 **`DirectCut v2.0.0` Wave 2 升级总结 & EP-Tech05 396 次 MCP 实战成片与 115.75s 全程高清录屏交付报告（`APPROVE`）**（共 19 篇） |
| **培训** | Windows 开发构建、AI Agent 5 大案例库实战与跨平台签名发版/三端 CI 运维手册 | [docs/培训/INDEX.md](培训/INDEX.md) | 已落盘 3 篇（含 **`03-跨平台签名发版与三端CI运维手册.md`**、Windows 构建指南与 5 大社区案例库实战手册） |
