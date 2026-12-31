# DirectCut 全应用问题代码修复验收报告

> 日期：2026-12-30
> 状态：修复已实现并完成全栈验收。完整 Electron UI **69/71**，仅 M33／M34 因宿主剪贴板 `ExternalException` 待环境恢复后复验；其余检查全部通过。

## 1. 修复内容

- 工程保存加入单调版本守卫、同路径写入队列、唯一临时文件和原子替换；原生 Windows 目标替换串行化，失败保留原文件。
- Tela 案例按变体 ID 隔离缓存，流式下载执行真实字节上限，生产 CSP 支持指定案例图片域。
- 更新下载强制 HTTPS 与 SHA-512，主窗口采用精确应用文档和开发 origin 白名单。
- 生成资产与视频历史仅在写入成功后标记完成，失败保留待办并进行最多三次有界重试。
- Electron 升级至 `42.11.18`，`tar` 升级至 `8.2.3`，依赖审计无已知漏洞。
- React Flow、Lexical、MCP 编目和工程模型独立分包，移除循环 Chunk 和无效动态导入。

## 2. 缺陷回归证据

- 新增保存版本、原子写入、导航、更新、生成登记、缓存隔离与下载限额测试，均先在当前实现上失败，再转绿。
- 原生旧实现的 12 线程同目标保存回归失败：`writers=0`。
- 初版原子替换出现真实 `Win32 error=5`，确认并发替换冲突；加入替换串行锁后同一断言为 `writers=1 roundtrip=1 temp=0`。
- Tela 缓存回归在旧实现上返回首个变体目录，修复后按 `variant.id` 分离；超限流在修复前未被拒绝，修复后立即中止并清理临时文件。

## 3. 已通过检查

| 检查 | 结果 |
|---|---|
| 前端单测 | **350/350，93 suites，0 failed** |
| `pnpm typecheck` | Node 与 Web 双配置通过 |
| `pnpm build` | 通过，无循环 Chunk、无大 Chunk 警告，最大 Chunk 约 356 KB |
| `pnpm selftest` | **382/382**，含并发原子保存回归 |
| `pnpm studio:selftest` | **95/95** |
| `pnpm mcp:check` | **152 tools、5 groups、9 resources、14 aliases** |
| SSOT／历史示例／i18n／testid | 全部通过；testid 冲突 0 |
| `pnpm audit` | **No known vulnerabilities found** |
| Electron 实际运行版本 | **42.11.18** |
| Node-API 插件 | 标准路径 `native/build-addon/Release/directcut_core.node` 可加载，`getCoreInfo.mcpTools=152` |
| `pnpm test:mcp:full` | **143/143**，`called=152/152 missing=none extra=none`，45.14 秒 |
| `pnpm release:dry-run` | `DRY-RUN OK`，386 个 staged 文件，`forbidden=0` |
| 完整 Electron UI | **69/71**，402.97 秒，`exceptions=0 consoleErrors=0`；仅 M33／M34 宿主剪贴板阻塞 |

## 4. 当前专项证据

- M44 生产 CSP 下 Tela 缩略图断言为 `thumb=true`，图片和视频案例均能真实下载、导入并预览。
- M46 初轮因 UUID 临时文件名去重失败；补充回归并修正错误归一化后，专项为 `deduplicated=true recovered=true`，1/1 通过。
- M33／M34 的独立 Electron 35 与 42 探针均无法读取文本和位图；Windows `Set-Clipboard`／`Get-Clipboard` 同时抛出 `ExternalException`。启动系统 `rdpclip.exe` 后仍未恢复，因此这两项属于宿主剪贴板阻塞，未通过修改应用逻辑规避。

## 5. 待宿主环境复验

- Windows 剪贴板恢复后重跑 M33／M34 及完整 UI，确认系统文本粘贴和原生位图粘贴恢复。
