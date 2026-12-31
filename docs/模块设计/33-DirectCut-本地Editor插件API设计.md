# DirectCut 本地 Editor 插件 API 设计

> 状态：已完成插件能力验收。保持 DirectCut `2.12.0`、151 个 MCP 工具和现有关键帧体系，不引入新的动画注册表或脚本执行器。

## 1. 目标

通过本地 `editor-plugin.json` 声明插件、权限、动作和输入映射，支持检查、dry-run、真实编辑与撤销。插件由原生 `McpEngine` 托管，桌面与 Agent 调用同一份工程状态。

## 2. 本地插件配置

### 2.1 文件与发现

插件配置位于 `resources/fx-packages/<目录>/editor-plugin.json`，随既有资源目录打包。用户可通过 `manage_fx_packages.extra_dirs` 增加本机目录。加载器同时支持目录根文件和每个子目录一份配置，单文件上限 64 KiB，按路径排序并拒绝重复 ID。

主要字段：

```json
{
  "apiVersion": 1,
  "id": "directcut.creator-lower-third",
  "version": "1.0.0",
  "name": "Creator Lower Third",
  "permissions": ["captions.write"],
  "action": {
    "id": "apply",
    "tool": "set_captions",
    "arguments": { "preset": "creator_lower_third" }
  },
  "inputSchema": {
    "type": "object",
    "properties": {
      "text": { "type": "string", "path": "/overrides/0/text", "maxLength": 160 }
    }
  }
}
```

### 2.2 权限与调用

首批工具白名单：

- `set_captions` → `captions.write`。
- `manage_keyframes` → `timeline.write`。
- `manage_fx_packages` → `effects.write`。

加载器拒绝未知工具、缺失权限、非法 ID／版本、无效输入类型、重复路径和不安全 JSON Pointer。调用时再次校验输入类型、必填项、字符串长度和数值范围，未声明输入一律拒绝。

`manage_fx_packages` 提供 `action='editor_api'`；`list` 同时返回原特效包与 `editor_plugins`、`invalid_editor_plugins`；`inspect` 返回完整插件清单；`apply` 接受 `plugin_id`、`input`、`dryRun`。

生命周期为 `discovered → validated → previewed|applied|failed`。dry-run 只返回 `resolvedArguments`，不调用编辑工具。真实调用在现有 `execute_tool_locked` 内完成，沿用目标工具的历史和撤销语义，不重复获取互斥锁。

内置示例：

- `directcut.creator-lower-third`：字幕预设、文本与时间输入。
- `directcut.scale-pulse`：选中片段的一个数值关键帧。
- `directcut.crt-phosphor`：现有 CRT 特效包的真实应用。

## 3. 服务与桌面边界

插件继续通过现有 `/mcp` 和 Stdio 协议调用。HTTP 服务保留 Host／Origin、DNS Rebinding、请求大小、会话和协议校验，以及静态路径 404 与 `GET /mcp` 405 行为。

桌面工程菜单只保留本地工程操作。`studio:open-path` 的 HTTP URL 沿用系统打开方式，本地目录和文件沿用既有资源管理器行为。

## 4. 验收契约

- 本地加载：三个有效插件、未知工具拒绝、根目录无效配置拒绝。
- 宿主：dry-run 工程不变，字幕／关键帧／特效真实调用，各自一步 Undo，非法输入不修改工程。
- 协议：原生与 HTTP 的 `EDITOR_PLUGIN_V1` 全部通过，151 个工具保持完整覆盖。
- 路由：`/editor`、`/editor.js`、`/editor.css` 返回 404，路径穿越返回 404，恶意 Host 返回 403，`GET /mcp` 返回 405。
- 桌面：工程菜单不存在 `btn-open-web-editor`，完整 UI 的 M43 验证移除状态。
- 完成后执行原生、DirectStudio、前端、完整 HTTP MCP、完整 UI、SSOT、文档链接与发版门禁。
