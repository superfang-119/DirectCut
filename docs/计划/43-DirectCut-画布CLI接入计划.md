# DirectCut 画布 CLI 接入计划

> 状态：功能已实现，200 积分上限真实生成、下载入库、同任务恢复修复、画布 CLI 专项及完整 UI 71/71 已通过；原生自测保留一项独立语音分词失败。验收结果见 [测试 94](../测试/94-DirectCut-画布CLI接入验收报告.md)。

## 1. 目标与边界

将本机已安装并完成认证的画布 CLI 接入 DirectCut 图片工作流，复用其账号、模型目录、画布、任务恢复和资源下载能力。保持现有 152 个统一 MCP 工具不变，通过既有工具扩展参数完成路由。

本轮覆盖图片生成；视频与音频仍沿用 DirectCut 既有工作台和本地引擎。验收只执行状态查询、模型发现与 dry-run，不消耗生成积分。

## 2. 调用链

- `manage_providers(action='canvas_cli')` 提供 `status`、`models`、`canvases`、`create_canvas`、`use_canvas`、`create_image`、`operation_status`、`download` 八种操作。
- `generate_asset_image(model='canvas_cli')` 复用图片资产工具，支持指定画布模型、分辨率、比例、画布 ID、认证配置、引用和输出路径。
- 主进程通过 `execFile` 参数数组调用 CLI，不经过 shell；结构化解析 JSON 错误，CLI 未安装时状态查询返回 `available=false`。
- 图片页新增“画布 CLI”模型卡，使用动态模型目录中的规范模型 ID，不经过本地 Tela 模型检查。

## 3. 运行、恢复与素材入库

- 默认规划操作使用 dry-run；真实运行显式传入 `dryRun=false`，支持 `creditCeiling`、短期确认凭据和 `submitId`。
- `wait=false` 时可保留提交标识，随后通过 `operation_status` 继续观察同一任务，避免重复提交。
- 真实终态资源通过 `resourceId` 下载到绝对路径，再复用原生 `import_asset` 导入素材库；导入结果返回 `assetId`。
- 输出、下载和导入路径均不经过 shell；敏感确认凭据、访问令牌和签名下载地址不写入返回值或持久化状态。

## 4. 契约与回归

- 在 `schemas/mcp-tools.ssot.json` 登记全部新增 action 与字段，并同步生成 C++／TypeScript 编目。
- 单元测试覆盖参数构造、dry-run、真实运行参数、结构化错误、下载和模拟素材导入。
- HTTP MCP 覆盖状态、真实模型目录及两条图片 dry-run 路由；Electron UI 覆盖图片页模型选择与 dry-run。
- 完整 UI 默认不保存诊断截图；只有显式传入 `--save-screenshots <dir>` 才调用整窗截图，避免无关截图阻塞功能验收。

## 5. 真实测试与剩余边界

- 已按用户授权的 200 积分上限完成 1 张真实 2K 图片生成；报价与预扣快照均为 6 积分，任务成功，文件和 DirectCut 素材记录已核对。最终净消费以积分账本为准。
- 真实响应暴露的资源 ID 解析遗漏已修复：缺少资源时查询原 `submitId`，不重新生成；跨画布状态查询和下载携带项目 ID。新增回归覆盖单节点一次调用、原任务恢复、下载和导入。
- `refs` 接受 CLI 已公开的节点或资源引用。DirectCut 本地素材 ID 到画布引用的上传映射尚未实现，因此本地素材驱动的 I2I 不属于已验证能力。
- CLI 可执行文件与认证配置可按单次调用传入；本轮不改动现有原生算力提供方配置格式。
