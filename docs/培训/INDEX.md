# 培训与使用指南索引（`DirectCut v3.0.0`）

## 已完成
- [01-Windows开发与构建指南.md](01-Windows开发与构建指南.md) — Windows 10/11 本地拉取依赖、串行编译 C++20/WGSL 与 Node-API 插件、运行双轨自测/压测与 `electron-builder` NSIS/Portable 发行打包指南
- [02-AI-Agent-MCP接入与自动剪辑实战.md](02-AI-Agent-MCP接入与自动剪辑实战.md) — **Editroom 社区 5 大真实工作流调研 + 软件内置 5 大案例库 & MCP `#65 case_library` 一键复现实战手册**（`pnpm demo:cases` / 启动台案例库）
- [03-跨平台签名发版与三端CI运维手册.md](03-跨平台签名发版与三端CI运维手册.md) — **跨平台签名发版与三端 CI 运维手册**：Windows Authenticode 与 Apple Developer ID/公证 GitHub Secrets 注入清单、`pnpm release:dry-run` 本地预检、`ci-cross-platform.yml` 三端真机矩阵核验与带 Tag 正式签名发版全流程
- [04-DirectCut-83工具MCP外部AI智能体接入与避坑指南.md](04-DirectCut-83工具MCP外部AI智能体接入与避坑指南.md) — **外部 AI 智能体（Claude Code / Codex / Cursor / Antigravity）MCP 接入、6 步防盲剪 SOP、7 大实测排雷与三体裁即拷配方**（`v2.0.0` 135/135 统一版速查见 [docs/i18n/zh-CN/AI_AGENT_GUIDE.md](../i18n/zh-CN/AI_AGENT_GUIDE.md) 与英文版 [docs/AI_AGENT_GUIDE.md](../AI_AGENT_GUIDE.md)）
- [05-DirectCut-无绿幕AI人像抠像与一键字在人后实战案例.md](05-DirectCut-无绿幕AI人像抠像与一键字在人后实战案例.md) — **无绿幕 AI 人像抠像（`MODNet ONNX, Apache-2.0` + 离线引导滤波回退）与一键「字在人后（`text_behind`）」四层三明治合成实战指南**（含 [portrait-matte-showcase.jpg](../assets/portrait-matte-showcase.jpg) 四联对比图）
- [06-DirectCut-双工视觉二审闭环实战指南.md](06-DirectCut-双工视觉二审闭环实战指南.md) — **双工视觉二审闭环实战指南**：`#76 view_contact_sheet` 36/108 帧高密分页图板与 `source="file"` 直扫、`#75 verify_export_qa` 三大视觉节律/光学检测及 `repair_patches` + `?draft=` 沙箱五步闭环 SOP
- [09-DirectCut-v3.0.0-Agent开发交接与续作指南.md](09-DirectCut-v3.0.0-Agent开发交接与续作指南.md) — **当前开发交接主入口**：v3.0.0 发布基线、代码地图、跨平台修复、真实测试命令、合规红线、后续待办及可直接复用的 agent 引导词

## 未完成
- [ ] `07-全部快捷键速查卡.md`（当前完整规格见 [docs/需求/03-快捷键与中文IME交互规格.md](../需求/03-快捷键与中文IME交互规格.md) 与 [docs/计划/11-DirectCut-v2.0.0-合并详细实施规划.md](../计划/11-DirectCut-v2.0.0-合并详细实施规划.md) 三作用域快捷键表，应用内按 `?` 可随时查看）
- [ ] `08-DirectCut-v2.0.0-135工具一体化AI制片与精剪实战手册.md`（将在阶段 5 同步更新跨智能体技能后配套沉淀，当前核心操作与 Tela 外挂安装说明已完整覆盖于 [README.zh-CN.md](../../README.zh-CN.md)）
