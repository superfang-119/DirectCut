# DirectCut 本地 Editor 插件 API 验收报告

> 状态：已完成验收，完整 UI **66/66**。对应 `DC-F27` 与 [计划 34](../计划/34-DirectCut-本地Editor插件API开发计划.md)、[设计 33](../模块设计/33-DirectCut-本地Editor插件API设计.md)；原生、前端、HTTP MCP、静态与发版门禁均通过。

## 1. 范围

保持 DirectCut **`2.12.0`** 与 **151 个 MCP 工具**，验收两部分：

1. 本地 `editor-plugin.json` 的 Editor Plugin API v1：白名单、权限、生命周期、输入映射、dry-run、真实编辑与撤销。
2. 移除 Web 页面、双端静态路由、桌面入口和独立 Web 测试，保留本地插件宿主与完整 MCP 能力。

现有关键帧体系继续使用，不新增动画注册表、脚本执行器或第二套工程模型。

## 2. 门禁结果

| 门禁 | 当前实测 |
|---|---|
| SSOT | `151/151`，`sha256=46c27d7c26f8`，`ssot_full_driven=true` |
| DirectCut 原生 | **378/378**，`SELFTEST OK` |
| DirectStudio 原生 | **84/84**，`STUDIO SELFTEST OK` |
| Node-API | 最新 Release 构建通过，完整 HTTP MCP 已加载验证 |
| 前端单测 | **298/298**，81 suites，0 failed |
| TypeScript / build | 零错误通过；保留既有 chunk 提示 |
| Stdio MCP | `151 tools, 5 groups, 9 resources, 14 aliases` |
| 全量 HTTP MCP | **137/137**，45.20 秒，`called=151/151 missing=none` |
| 桌面移除专项 | **1/1**，按钮不存在，HTML／JS／CSS 均 404，`errors=0/0` |
| 完整 UI | **66/66**，340.99 秒，M43 通过，`exceptions=0 consoleErrors=0` |
| 静态与发版 | i18n 中文／功能 emoji `0/0`；203 个文件、1,515 个 testid `0` 冲突；`DRY-RUN OK (v2.12.0)`，扫描 381 个文件，`forbidden=0` |
| 文档 | 269 个 Markdown 文件、1,474 条相对链接，`0` 缺失 |

## 3. DC-F27：本地 Editor 插件 API

本地配置位于 `resources/fx-packages/<目录>/editor-plugin.json`，支持目录根文件、子目录文件和 `extra_dirs`，单文件最大 64 KiB。

- 仅接受 `apiVersion=1`、语义版本、白名单工具及对应权限。
- `set_captions` 需要 `captions.write`，`manage_keyframes` 需要 `timeline.write`，`manage_fx_packages` 需要 `effects.write`。
- 拒绝未知工具、缺失权限、非法输入类型、重复 ID、重复或不安全路径。
- 调用输入按本地 `inputSchema` 校验必填、类型、长度与范围，未声明字段被拒绝。
- 生命周期为 `discovered → validated → previewed|applied|failed`。

`manage_fx_packages` 保持原 13 个特效包，同时提供：

- `editor_api`：版本、配置名、权限、生命周期和能力。
- `list`：`editor_plugins`、`invalid_editor_plugins` 和 `editor_api`。
- `inspect`：完整清单与输入契约。
- `apply`：`plugin_id`、`input`、`dryRun`、解析后参数和真实结果。

三个真实示例均保留：

- `directcut.creator-lower-third`：写入字幕预设、文本与区间。
- `directcut.scale-pulse`：写入选中视频片段的缩放关键帧。
- `directcut.crt-phosphor`：向选中视频片段应用 CRT 特效包。

原生实测确认 dry-run 不修改工程；三个真实调用分别可以一步 Undo；未知输入不会改变工程。

关键断言：

- `EDITOR_PLUGIN_V1.local_config_discovery_and_validation`
- `EDITOR_PLUGIN_V1.host_dry_run_apply_and_undo`
- `EDITOR_PLUGIN_V1.http_local_config_dry_run_and_real_apply`

## 4. Web 工作台移除回归

### 4.1 失败测试先行

移除前已观察到三项预期失败：

- 原生 `/editor`、`/editor.js`、`/editor.css` 均返回 200，汇总 377/378。
- 真实 HTTP MCP 三个路由均返回 200，汇总 136/137；151 个工具仍全部调用成功。
- 展开桌面工程菜单后 `btn-open-web-editor` 存在，三个路由均返回 200。

### 4.2 实现与通过证据

已删除 Web 源文件、Electron 资源适配、URL 构造、独立 Web E2E、对应前端单测和 CMake 内嵌资源模板；已移除双端 GET 静态分支、桌面子窗口和工程菜单按钮。

保留 Host／Origin、DNS Rebinding、请求大小、会话和 MCP 协议校验。原生、完整 HTTP 与完整 UI 均确认三个静态路由为 404，路径穿越为 404，`GET /mcp` 为 405；M43 展开工程菜单后确认 `btn-open-web-editor` 不存在，运行期 `exceptions=0 consoleErrors=0`。

关键断言：

- `WEB_WORKBENCH_REMOVAL.native_routes_absent`
- `WEB_WORKBENCH_REMOVAL.http_routes_absent`
- `WEB_WORKBENCH_REMOVAL.entry_absent`
- `M43_web_workbench_removed`

## 5. 完成闭环

- DirectCut 原生 **378/378**、DirectStudio **84/84**、前端 **298/298**、HTTP MCP **137/137**、完整 UI **66/66**（340.99 秒），全部 0 failed。
- 151 个工具保持完整调用覆盖，三个插件的原生与 HTTP 断言全部通过。
- 桌面工程菜单不存在 Web 入口，三个静态路由均为 404，`GET /mcp` 为 405。
- SSOT、i18n、testid、发版干跑和文档链接通过；`forbidden=0`，269 个 Markdown 文件、1,474 条相对链接无缺失。
- `DC-F27`、计划 34、设计 33、需求索引、测试索引和 `AGENTS.md` 已与最终实现同步。
