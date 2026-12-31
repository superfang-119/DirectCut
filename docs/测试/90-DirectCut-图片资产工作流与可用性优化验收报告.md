# DirectCut 图片资产工作流与可用性优化验收报告

> 日期：2026-12-29
> 结论：四项图片页交互优化均已实现并通过真实点击。独立 M36、完整 UI 内 M36、完整 Electron UI **71/71**、前端单测 **334/334**、HTTP MCP **143/143** 和 DirectStudio **95/95** 全部通过。DirectCut CLI 仍在历史用例前以 `0xC0000409` 异常退出，根因尚未定位，单独保留为待处理项。

## 1. 交付内容

### 1.1 一键复用生成参数

- 图片详情新增「复用生成参数」按钮，通过 `buildImageAssetReuseForm` 生成既有 `ImageGeneratorFormSnapshot`，再复用历史表单的恢复路径。
- 恢复名称、资产类型、提示词、模型标签、自定义宽高和最接近的标准画幅。
- `edit`／`inpaint` 恢复源图片和编辑模式；导入图回到文生图；缺少尺寸信息时使用既有默认值。
- 分辨率设为 `custom`，不会因为默认 4K 档位改变原图尺寸。

### 1.2 复制提示词

- 提示词标题行新增复制按钮，调用真实 `window.directCut.copyText`。
- 无提示词时禁用；成功后按钮显示「已复制」，详情底部显示持久反馈。

### 1.3 筛选空态复位

- 搜索、类型或来源筛选生效且没有结果时显示「清除筛选」。
- 一键恢复全部图片，保留排序方式，不需要逐项手动还原。

### 1.4 键盘操作

- 图片资产卡与实例提示词卡支持 Enter 和空格选择。
- 添加按钮角色、Tab 焦点和焦点轮廓；嵌套操作按钮不会同时触发父卡片。

统一 MCP 保持 **152 个工具**，未新增依赖、存储格式或第二套参数恢复实现。

## 2. 测试证据

### 2.1 纯模型与静态门禁

| 项目 | 结果 |
|---|---|
| 参数恢复单元测试 | 文生图、局部重绘、导入图、16:9／2:3、模型标签和缺省尺寸全部通过 |
| `pnpm test:unit` | **334/334**，88 suites，0 failed |
| `pnpm typecheck` | Node 与 Web 双配置通过 |
| `pnpm build` | Electron main／preload／renderer 构建通过 |
| i18n | 硬编码中文 0、功能 emoji 0；完整 UI 英文零中文泄漏 |
| testid | **1549** 个静态值，冲突 0 |
| MCP SSOT | **152/152** 同步 |

### 2.2 M36 真实点击

独立 `--image-only` 和完整 UI 内 M36 均通过。新增 `libraryReuseCopyResetAndKeyboard` 断言：

```text
copy=true reuse=true keyboard=true
```

覆盖：

1. 在筛选空态点击「清除筛选」后恢复全部 3 张真实图片，来源筛选恢复 `all`。
2. 点击复制提示词，出现 `data-kind="copy"` 的成功反馈。
3. 点击「复用生成参数」后返回生图页，提示词精确为 `Real sample import for image page check`，宽高与原生资产完全一致，文生图和 `custom` 分辨率均为活动状态。
4. 聚焦另一张卡片后按 Enter，正确选中 `CoffeeDesk`。

既有断言继续全部通过：真实 JPEG 导入与解码、搜索和分类、首帧绑定、I2VA 新建镜头、编辑源预选、蒙版绘制与撤销、Facefix、模型高亮、提示词库复制注入、时间线导入及零运行时错误。

### 2.3 完整 Electron UI

```text
71 passed, 0 failed (377.50s)
exceptions=0 consoleErrors=0
```

M34、M36、M48、四主题、1280×800 零溢出、真实像素渲染和其余页面均通过。

### 2.4 HTTP MCP 与原生制片

- `pnpm test:mcp:full`：**143/143**，`called=152/152 missing=none extra=none`。
- `pnpm studio:selftest`：**95/95**。
- `git diff --check`：无空白错误，仅既有行尾提示。

### 2.5 截图复核

复核 `outputs/image_stage_library_m36.png` 与 `outputs/image_stage_studio_m36.png`：详情栏新增动作排列清晰、提示词复制入口可见、图片与表单真实渲染，1280×800 无横向溢出或文字叠影。

## 3. 独立待处理项

最后单独执行 `pnpm selftest` 时，DirectCut CLI 仍在历史用例前以 **3221226505（0xC0000409）** 退出。当前没有崩溃堆栈，本轮未修改该原生路径，不能把异常归因于图片页改动，也不能把该项写成通过。

后续仍需定位 CLI 异常并重跑 `pnpm selftest`，这不影响本次已验证的图片页交互结果。
