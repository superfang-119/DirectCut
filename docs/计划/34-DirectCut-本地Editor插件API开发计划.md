# DirectCut 本地 Editor 插件 API 开发计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`（当前会话内联执行）。Steps use checkbox (`- [x]`) syntax for tracking.

> **当前状态：已完成验收。** 原生 378/378、DirectStudio 84/84、前端 298/298、HTTP MCP 137/137 与完整 UI 66/66 全部通过，详见 [测试 83](../测试/83-DirectCut-本地Editor插件API验收报告.md)。

**Goal:** 用本地 JSON 插件声明让 Agent 与桌面共享真实编辑能力，并保持插件权限、输入约束和撤销语义可验证。

**Architecture:** 复用 `McpEngine`、`manage_fx_packages`、`manage_keyframes` 和现有 MCP 服务，不新增 MCP 工具、动画注册表、脚本执行器或第二套项目模型。

**Tech Stack:** C++20、nlohmann/json、Electron、React 19、TypeScript、Node `node:test`、现有 MCP/CLI/CDP 自测。

## Global Constraints

- 保持 DirectCut `2.12.0` 和 151 个 MCP 工具；SSOT 先于实现。
- 保持既有工程格式与数值关键帧行为。
- 插件只能调用白名单工具；MCP 仅监听回环地址。
- 先写失败测试，再实现；不提交、不推送，除非用户明确要求。

---

### Task 1: 本地插件加载与校验

**Files:**
- Create: `native/core/include/directcut/editor_plugin.hpp`
- Create: `native/core/src/editor_plugin.cpp`
- Create: `resources/fx-packages/directcut.{creator-lower-third,scale-pulse,crt-phosphor}/editor-plugin.json`
- Test: `native/cli/src/main.cpp`

**Interfaces:** `load_editor_plugins(directories)`、`find_editor_plugin`、`resolve_editor_plugin_invocation`。

- [x] **Step 1: 添加加载失败断言**

验证三个有效插件、生命周期、权限、未知工具拒绝和根目录无效配置。

- [x] **Step 2: 实现本地 JSON 加载**

限制 64 KiB，校验版本、权限、工具白名单、输入类型与 JSON Pointer，重复 ID 进入无效列表。

- [x] **Step 3: 运行原生回归**

Run: `cmake --build native/build --config Release --target directcut-cli -j 4 && pnpm selftest`
Expected: `EDITOR_PLUGIN_V1.local_config_discovery_and_validation` 通过。

### Task 2: 插件宿主与真实调用

**Files:**
- Modify: `native/mcp/src/mcp_tools_wave6.cpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Test: `native/cli/src/main.cpp`
- Test: `scripts/mcp-e2e-selftest.mjs`

- [x] **Step 1: 添加宿主失败断言**

dry-run 工程不变，三个真实调用均可撤销，非法输入不修改工程。

- [x] **Step 2: 实现 editor_api／inspect／apply**

`apply` 返回 `plugin.lifecycle`、`resolvedArguments`、dry-run 状态和真实工具结果；内部复用 `execute_tool_locked`。

- [x] **Step 3: 运行原生与 HTTP 回归**

验证 `EDITOR_PLUGIN_V1.host_dry_run_apply_and_undo` 和 `EDITOR_PLUGIN_V1.http_local_config_dry_run_and_real_apply`。

### Task 3: 收敛到本地插件 API

**Files:**
- Delete: `apps/web/`、Web 静态资源适配、Web URL 构造、独立 Web E2E 与对应前端单测。
- Modify: `native/mcp/src/mcp_transport.cpp`、`native/mcp/CMakeLists.txt`。
- Modify: `apps/desktop/src/main/mcpServer.ts`、`apps/desktop/src/main/index.ts`。
- Modify: `apps/desktop/src/renderer/src/App.tsx`、`apps/desktop/src/renderer/src/shell/TitleBar.tsx`。
- Test: `native/cli/src/main.cpp`、`scripts/mcp-e2e-selftest.mjs`、`scripts/ui-e2e-selftest.mjs`。

- [x] **Step 1: 先验证移除测试失败**

原生与 HTTP 的三个 `/editor` 路由仍返回 200，工程菜单仍存在 `btn-open-web-editor`，三项测试均按预期失败。

- [x] **Step 2: 删除 Web 实现并保留插件实现**

移除静态页面、双端路由、子窗口和菜单入口；保留插件加载器、宿主、三个清单、SSOT 字段和 `EDITOR_PLUGIN_V1` 回归。

- [x] **Step 3: 运行专项与全栈回归**

Run: `node scripts/ui-e2e-selftest.mjs --web-editor-only`，随后执行完整原生、前端、HTTP MCP 与 UI 门禁。
Expected: 三个静态路由均为 404，`GET /mcp` 为 405，M43 确认菜单无 Web 入口，插件全部通过。

### Task 4: 全栈验收与归档

**Files:**
- Modify: `docs/测试/83-DirectCut-本地Editor插件API验收报告.md`
- Modify: `docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md`
- Modify: `docs/INDEX.md`、`docs/{模块设计,计划,测试,需求}/INDEX.md`
- Modify: `AGENTS.md`

- [x] **Step 1: 原生双轨与前端**

Run: `pnpm selftest && pnpm studio:selftest && pnpm test:unit && pnpm typecheck && pnpm build`
Expected: 0 failed，Node-API 使用最新实现。

- [x] **Step 2: 协议与真实 UI**

Run: `pnpm mcp:check && pnpm test:mcp:full && pnpm test:ui`
Expected: 151 工具全部调用，完整 UI 0 失败。

- [x] **Step 3: 静态、发版与文档**

Run: `node scripts/codegen-mcp-schema.mjs --check --strict-cpp && node scripts/check-studio-i18n.mjs && node scripts/check-testid-conflicts.mjs && pnpm release:dry-run && git diff --check`
Expected: `forbidden=0`、0 死链；以实测回写需求、计划、索引和基线。
