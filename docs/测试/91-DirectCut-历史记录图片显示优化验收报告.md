# DirectCut 历史记录图片显示优化验收报告

> 日期：2026-12-29
> 结论：历史记录卡片横条与人物裁切问题已修复。真实历史记录、完整 Electron UI **71/71**、前端单测 **334/334**、HTTP MCP **143/143** 和 DirectStudio **95/95** 全部通过。DirectCut CLI 的 `0xC0000409` 异常仍作为独立待处理项保留。

## 1. 根因证据

实际 DirectCut 窗口首先出现：图片被压成细条，人物被大幅裁切，标题和元信息难以阅读。

通过临时计算样式诊断确认：

```text
缩略图容器高度：约 132px
卡片整体高度：约 26.87px
卡片 overflow：hidden
网格行高：约 26.87px
```

因此图片本身和文件读取正常，真正裁切点是网格行与卡片容器。仅修改 `object-fit` 无法解决父级裁切。

## 2. 修复内容

- `.ih-grid` 增加 `grid-auto-rows: minmax(176px, auto)`，明确约束每行最小高度。
- `.ih-card` 改为纵向 flex，正文占据剩余空间。
- `.ih-thumb-wrap` 使用 `clamp(132px, 14vw, 176px)` 与 `min-height: 132px`，提供稳定展示区域。
- 图片统一 `object-fit: contain`，竖图、横图和方图均完整显示；增加少量内边距，避免贴边。
- 详情预览继续使用 `contain`，补充内边距与圆角。

修复后同一实际窗口的计算样式变为：

```text
卡片整体高度：约 176px
网格行高：约 176px
图片 object-fit：contain
```

最终激活窗口截图也已复核：卡片、标题和元信息完整可见，不再出现横条。

## 3. 回归过程

### 3.1 先失败

在真实 Tela 生成与历史记录流程中加入显示断言：

- 卡片整体高度不低于 120px。
- 缩略图容器高度不低于 120px。
- 图片计算样式必须为 `contain`。

首次运行只有 `layout=false`，其他生成、超分、SQLite 持久化、筛选、对比、恢复、复制、删除和清空全部通过，证明显示问题可以独立复现。

### 3.2 修复后

同一真实流程恢复为 `layout=true`。独立 M36 与完整 UI 内 M36 均通过，新增断言没有放宽。

## 4. 全量验证

| 门禁 | 结果 |
|---|---|
| `pnpm test:unit` | **334/334**，88 suites，0 failed |
| `pnpm typecheck` | Node 与 Web 双配置通过 |
| `pnpm build` | Electron main／preload／renderer 构建通过 |
| `pnpm test:mcp:full` | **143/143**，`called=152/152 missing=none extra=none` |
| `pnpm studio:selftest` | **95/95** |
| 完整 Electron UI | **71/71**，395.79 秒，`exceptions=0 consoleErrors=0` |
| i18n／testid | 硬编码中文 0、功能 emoji 0；1549 个静态 testid 冲突 0 |
| MCP SSOT | **152/152** 同步；Stdio 152 tools、5 groups、9 resources、14 aliases |
| `git diff --check` | 无空白错误，仅既有行尾提示 |

真实 Tela 生成、超分和 SQLite 历史链路同时通过：保存、筛选、前后对比、参数恢复、复制、删除、两步清空及媒体文件保留。

临时 `HistoryLayout` 计算样式日志已全部移除，没有遗留调试接口或控制台错误。

## 5. 独立待处理项

DirectCut CLI 仍在历史用例前以 `0xC0000409` 异常退出，根因尚未定位。该项与本次 CSS 网格修复分属不同路径，不能写成通过；后续仍需单独处理并重跑 `pnpm selftest`。
