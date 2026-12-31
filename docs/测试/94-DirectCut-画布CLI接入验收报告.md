# DirectCut 画布 CLI 接入验收报告

> 日期：2026-12-30
> 状态：画布 CLI 功能、200 积分上限真实生成、下载入库、同任务恢复修复及完整 UI 验收已完成。原生自测有一项语音分词断言失败，串行复现且不在本次改动路径。

## 1. 已实现能力

- `manage_providers(action='canvas_cli')`：状态、模型目录、画布列表／创建／选择、图片节点创建、任务状态和资源下载八种操作。
- `generate_asset_image(model='canvas_cli')`：复用图片资产入口，支持画布模型、画布 ID、比例、引用、任务恢复、运行预算和输出路径。
- 图片页新增“画布 CLI”模型卡，默认 2K，不触发本地 Tela 模型缺失提示。
- CLI 通过无 shell 的参数数组执行；结构化错误、绝对下载路径和敏感字段脱敏有单元测试覆盖。
- 真实终态资源下载后复用 `import_asset` 入库；本轮使用模拟资源验证下载与导入调用链。

## 2. 契约与真实 CLI 核对

- `generate_asset_image.model` 已加入 `canvas_cli`，并登记 `cliModel`、`canvasId`、`creditCeiling`、`creditToken`、`wait`、`refs`、`command`、`profile`、`dryRun`、`outputPath`。
- C++／TypeScript 编目同步为 **152/152**，`ssot_full_driven=true`，编目哈希为 `90fa551a3c8b`。
- 本机 CLI 状态可用，真实图片模型目录返回 **18** 项。
- 已按本机 CLI 帮助核对 `canvas ls --limit`、`operation status <submitId>` 与 `resource download <resource-id> --output <path>`，封装参数一致。

## 3. 验收结果

| 检查 | 实测结果 |
|---|---|
| 前端单测 | **358/358，95 suites，0 failed** |
| `pnpm typecheck` | Node 与 Web 双配置通过 |
| `pnpm build` | 通过，无循环 Chunk 或大 Chunk 警告 |
| `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **152/152** 同步 |
| `node scripts/codegen-history-example.mjs --check` | 6 场景、3 个生成物同步 |
| `node scripts/check-studio-i18n.mjs` | 0 硬编码中文、0 功能 emoji |
| `node scripts/check-testid-conflicts.mjs` | 1549 个静态 testid，0 冲突 |
| `pnpm selftest` | **381 passed / 1 failed**；失败为 `WAVE7.CHATTERBOX_KV_CACHE_AND_BPE_AUTOREGRESSIVE`，`real_tok=0 bpe_n=3 steps=4 eos=1 kv_grow=1`；串行复验结果相同 |
| `pnpm studio:selftest` | **95/95** |
| `pnpm mcp:check` | **152 tools、5 groups、9 resources、14 aliases** |
| `pnpm test:mcp:full` | **145/145，57.79s**，`called=152/152 missing=none extra=none` |
| 画布 CLI HTTP dry-run | `available=true models=18 dryRun=true sideEffects=0` |
| 图片资产路由 HTTP dry-run | `available=true dryRun=true model=canvas_cli` |
| 图片页专项 | **1/1，38.22s**；`canvasCliModelAndDryRun=1(selected=true available=true dryRun=true)`，零运行时错误 |
| `pnpm release:dry-run` | `DRY-RUN OK`，386 个 staged 文件，`forbidden=0` |
| 完整 Electron UI | **71/71，378.52s**；`canvasCliModelAndDryRun=1`，`exceptions=0 consoleErrors=0` |

## 4. UI 截图超时修复

初轮完整 UI 在 `UI.20` 后的 `Page.captureScreenshot` 超时。根因是 `UI.17` 后保留了一段无条件整窗截图，并写入固定本机绝对路径，绕过了 `--save-screenshots` 开关。

现改为复用 `saveWindowScreenshot('wave4_ui_final.png')`，未显式指定截图目录时直接返回。复验已越过原阻塞点并通过 `UI.21`，截图开关行为恢复一致，同时移除该固定路径。

## 5. 200 积分上限真实测试

- 用户明确授权最多 200 积分，执行 **1 张、2K、16:9、文生图**新任务，未重复提交。
- 节点 `node_mdvg6n1n0n`、提交 `c191824e-d15a-4667-b70d-56a37b4e04d1` 均已固定；`operation status` 为 `succeeded`，资源 `49827301-2ed6-456d-b58c-a8e0b7b13e50` 为成功图片。
- 最新报价 `totalMaxCredits=6`，资源预扣快照 `creditsAmount=6`，低于 200 上限；未查询最终积分账本，因此不将预扣快照表述为最终净消费。
- 图片实际为 **2560×1440 PNG、3,309,154 字节**，已读取检查内容；SHA-256 为 `a55b1b8f5de18d8036d0591b7064a48fe39cbe1be0fb28d5df8cc40294505f1b`，与 CLI 下载返回值一致。
- 文件保存在 `outputs/canvas_cli_live/directcut-canvas-2k.png`。DirectCut `manage_providers(operation='download')` 真实下载并导入成功，素材 ID 为 `9C579683-D047-4422-AB02-A4C9565F1793`；`get_studio_state` 已核对素材路径、类型和尺寸。

### 真实响应恢复缺陷与修复

首次真实生成成功后，DirectCut 返回 `CLI_RESOURCE_ID_REQUIRED`，原因是生成响应未在既有解析路径中提供资源 ID。未重新提交生成；通过原提交 ID 查询到成功资源后，下载与素材入库完成。

现已增加同一 `submitId` 的 `operation status` 回退查询，支持从嵌套 `items` 提取资源或提交标识，并为跨画布状态查询和下载补充 `--project-id`。新增回归测试先复现失败，再验证只调用一次图片节点、随后查询原任务并下载；画布 CLI 专项单测 **8/8** 通过。

## 6. 剩余边界

- 画布创建、任务状态和图片生成已通过本机 CLI 真实验证；DirectCut 对应的 `create_canvas`、`use_canvas`、`operation_status` action 未逐一做真实写操作，参数封装与恢复路径由单元测试覆盖。
- `refs` 支持 CLI 公开的节点／资源引用；DirectCut 本地素材 ID 到画布引用的上传映射尚未实现，本地素材驱动的 I2I 不属于已验证能力。
- 原生语音分词断言的本机模型状态需要独立排查，本轮未修改语音代码或本机模型文件。
