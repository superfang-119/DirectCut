# DirectCut 图片页面响应式排版优化验收报告

> 日期：2026-12-29
> 结论：图片页桌面三栏比例与窄窗口响应式排版已落地。桌面和窄窗口 M36 断言、完整 Electron UI **71/71**、前端单测 **334/334**、HTTP MCP **143/143** 和 DirectStudio **95/95** 均已通过。DirectCut CLI 的 `0xC0000409` 异常仍作为独立待处理项保留。

## 1. 排版调整

- 生图主工作区侧栏由固定 `360px + 252px` 调整为 `minmax(280px, 320px)` 与 `minmax(200px, 224px)`，中央预览使用 `minmax(0, 1fr)` 获得更多空间。
- 图片库详情栏使用 `clamp(280px, 24vw, 320px)`，历史详情栏使用 `clamp(290px, 25vw, 340px)`，随窗口宽度弹性变化。
- 1100px 以下进一步收窄参数栏，优先保留预览面积。
- 900px 以下图库移动到预览下方；图库与历史详情改为单列，容器允许纵向滚动，详情最大高度为 420px。
- 640px 以下生图工作区改为单栏，中央预览保留最小高度。
- 布局选择器使用真实 `data-testid`，与 M36 自动化导航和元素定位保持一致。

实施位置：`apps/desktop/src/renderer/src/stages/ImageStage.css`；实施计划见 [计划 41](../计划/41-DirectCut-图片页面响应式排版优化计划.md)。

## 2. 真实布局回归

M36 在 `scripts/ui-e2e-selftest.mjs` 中新增 `responsiveImageLayout` 断言。测试先进入 `stage-image`，再进入 `mode-image`，确保测量的是生图主工作区。

| 视口 | 断言 |
|---|---|
| 1280×800 | 参数侧栏宽度 `<=324px`；图库侧栏宽度 `<=228px`；中央预览宽度 `>=500px` |
| 860×800 | 图库顶部位于预览底部之后，允许 2px 舍入误差；文档横向溢出 `<=2px` |

独立 M36 与最终完整 UI 内 M36 均记录：

```text
responsiveImageLayout=1(desktop=true narrow=true)
```

完整 UI 最终结果为 **71/71，397.81 秒，`exceptions=0 consoleErrors=0`**。M32 在中间一轮曾出现超时，专项复核与最终完整重跑均通过。

## 3. 截图复核

- [生图主工作区](../../outputs/image_stage_studio_m36.png)：1280×800 下三栏比例更平衡，中央图片预览完整且占据主要空间。
- [历史记录](../../outputs/image_history_panel_m36.png)：历史卡片、前后对比、详情参数与操作按钮完整可见。

## 4. 全量验证记录

| 门禁 | 结果 |
|---|---|
| `pnpm test:unit` | **334/334**，0 failed |
| `pnpm typecheck` | Node 与 Web 双配置通过 |
| `pnpm build` | Electron main／preload／renderer 构建通过 |
| `pnpm test:mcp:full` | **143/143**，`called=152/152 missing=none extra=none` |
| `pnpm studio:selftest` | **95/95** |
| 完整 Electron UI | **71/71**，397.81 秒，零异常、零控制台错误 |
| `git diff --check` | 无空白错误，仅既有行尾提示 |

## 5. 独立待处理项

DirectCut CLI 仍在历史用例前以十进制 `3221226505`（`0xC0000409`）异常退出，根因尚未定位。该项与本次 CSS 排版改造分属不同路径，不能写成通过；后续需单独定位并重跑 `pnpm selftest`。
