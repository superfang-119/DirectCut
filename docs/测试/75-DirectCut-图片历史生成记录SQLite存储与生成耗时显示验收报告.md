# 75 - DirectCut 图片历史生成记录、SQLite 存储与生成耗时显示验收报告

- 版本：`v2.12.0`（工作区改动，未提交、未推送 GitHub）
- 测试日期：2026-12-26（本机 Asia/Shanghai）
- 关联文档：[74-DirectCut-图片页实例提示词库集成验收报告.md](74-DirectCut-图片页实例提示词库集成验收报告.md)、[32-DirectCut-六页面任务式信息架构与组件改造清单.md](../模块设计/32-DirectCut-六页面任务式信息架构与组件改造清单.md) 附录

## 1. 交付内容

### 1.1 持久化「历史生成记录」（图片页第三个上下文标签）

- **入口**：图片阶段新增上下文标签 `mode-image-history`（中文「历史记录」/ 英文 `History`），顺序为「生图与编辑 / 图片资产库 / 历史记录」；同时「生图与编辑」与「图片资产库」工具栏提供带实时条数角标的按钮（`btn-image-history-entry` / `btn-image-lib-history-entry`），`set_ui_state` 支持 `stage: 'image', subview: 'history'`。
- **自动记录**：在 `ImageStage` 的 `onGenerateImage`（文生图 / 图片编辑 / 局部重绘）与 `onUpscaleAsset`（页内快速超分）成功产出新资产后自动写入历史库，字段包含名称、完整提示词、任务类型、资产类别、模型、输出宽高、画幅、seed、steps、cfg/sampler/denoise/snapback/lora/facefix/diffDiffusion/upscaler/refAssetIds 完整表单快照 `form`、原图 `sourceImagePath`、结果 `outputPath` 与 `assetId`、耗时 `wallSec` 与 `createdAt`。记录通过窗口事件 `IMAGE_HISTORY_CHANGED_EVENT` 实时刷新角标与已打开面板；历史写入 best-effort，失败绝不阻塞生成。
- **存储位置**：`<userData>/image-generation-history.db`（测试隔离 Electron 实例随 `--user-data-dir` 自动隔离到各自临时目录，不触碰宿主用户历史；也支持环境变量 `DIRECTCUT_IMAGE_HISTORY_PATH` 覆盖）。IPC 通过 `window.directCut.imageHistory` 暴露 `list / add / remove / clear / setFavorite`。
- **面板能力（`ImageHistoryPanel`）**：
  - 任务筛选（全部/文生图/图片编辑/局部重绘/超分）、「仅看收藏」开关、跨名称/提示词/模型搜索（带清空按钮）与手动刷新；
  - 卡片缩略图（文件丢失时显示「文件已不在原位置」占位而非裂图）、任务色签、星标收藏、耗时胶囊标签；
  - 详情大图预览与「前后对比」并排双图（`原图` vs `结果`，超分/编辑/重绘记录可用）；
  - **「回填全部参数到生成器」**：通过 `ImageStudioView` 的 `restoredForm`（`seq` 递增）精确回填模型、提示词、名称、类别、档位/画幅/尺寸、seed/steps/sampler/cfg、denoise/lora 等全部参数与任务子模式，并锁定 `userPickedModelRef` 防止异步优选覆盖回填模型；
  - 「在生图页查看此图」（当前工程存在该资产时可用）、复制提示词（已复制反馈）、收藏/取消收藏、「送入剪辑时间线」、删除单条与两步确认「清空记录」。**删除或清空记录均不删除磁盘图片文件。**

### 1.2 SQLite 支持（内置 `node:sqlite` + JSON 自动降级 + 旧数据迁移）

- 实测 Electron 35.7.5 内置 Node **v22.16.0** 无需任何启动参数即可加载 `node:sqlite` 并执行 `DatabaseSync` 建表/写入/查询，因此采用零原生编译、零新增 npm 依赖的内置 SQLite 作为默认存储后端（`imageHistoryStore.ts`）。
- **表结构**：`image_history(id TEXT PRIMARY KEY, created_at INTEGER, task TEXT, model TEXT, favorite INTEGER, wall_sec REAL, payload TEXT)` + `created_at DESC` 索引，`PRAGMA journal_mode=WAL`、`synchronous=NORMAL`；完整记录以 JSON 存 `payload` 保证字段演进无迁移负担，常用列支持 SQL 直接筛选。
- **容量保护**：默认上限 200 条；`add` 事务内执行 SQL 截断，超容时仅淘汰最旧的非收藏记录，收藏记录永不因容量被挤占。
- **迁移与降级**：
  - 若同目录存在旧版 `image-generation-history.json` 且 SQLite 表为空，自动在事务内迁移全部合法记录进 SQLite，并将旧 JSON 改名为 `.json.migrated` 备份（迁移失败不破坏原文件、不重复导入）。
  - 若 SQLite 打开/建表失败自动降级为原子 JSON（临时文件 + `rename`），亦支持构造参数 `forceJson` 显式选择 JSON；UI 工具栏显示后端徽章（`SQLITE` / `JSON`，`data-testid="image-history-backend"`）。
- **句柄回收**：退出 `will-quit` 关闭共享 `DatabaseSync` 句柄，Windows 下不留文件占用锁。

### 1.3 生成耗时显示在图片上（持久化 `wall:` 标签）

- 文生图与快速超分完成后，把原生返回的 `wallSec` 格式化为 `wall:X.XXs` 标签写入该资产的 `StudioAsset.tags`（`update_asset` 持久化到当前 Studio 工程，替换旧 `wall:` 标签而不动其他标签），纯函数 `formatWallTimeTag` / `parseAssetWallSeconds` 统一读写。
- **显示位置**：
  1. **监视器图片右下角**：新增 `MediaViewer` 可选插槽 `cornerOverlay`，在图片上直接渲染深色毛玻璃徽章「耗时 X.XXs」（`image-preview-elapsed-badge`）；
  2. **监视器副标题**：`宽×高 · 模型 · 耗时` 同样读取资产 `wall:` 标签，切换标签重进或重选历史图片后依然显示，不再依赖仅存活于当次内存的 `lastMeta`；
  3. **图片资产库缩略图**右下角：耗时小标签 `image-lib-wall-badge`；
  4. **历史记录卡片与详情**：卡片耗时胶囊 `image-history-wall-badge` 与详情「耗时: X.XXs」（超分历史现在同样记录原生超分 `wallSec`）。

### 1.4 测试时序稳定性修复

- 上一轮完整 UI 中 M36 在点击「历史记录」入口时被晚到的 Tela 首装向导弹窗遮罩盖住按钮（`telaStatus` 异步返回后 `wizardDismissed` 仍为 false 导致弹窗延迟弹出）。在 M36 初始进入图片页和点击历史按钮前加入多轮有界弹窗检查关闭循环，并配合 `elementFromPoint` 真实命中校验，消除偶发遮挡失败，业务断言未放宽。

## 2. 门禁与实测结果

| 门禁 | 结果 |
|---|---|
| SSOT / Studio i18n / testid / 图标 | `148/148`（`sha256=5a47ee903cbc`）；`0/0`；`1301` 静态 testid 冲突 `0`；`make-icon --check` 通过 |
| `typecheck` / `build` / `git diff --check` | 通过（最终 `typecheck` 零错误，构建成功） |
| 前端单元测试 | **260/260（73 suites）**（含 `imageHistory.test.ts` 6 项：快照字段完整与任务归一、超分来源关联、筛选与收藏抗截断、`wall:` 标签读写、JSON 后端跨实例持久化与不删媒体文件、**真 SQLite SQL 截断与跨实例重读**、**旧 JSON 自动迁移与备份**） |
| C++ 原生 / Studio 底层自测 | **353/353（SELFTEST OK）**、**62/62**（C++ 未改，复跑确认） |
| MCP 探活 / 全量 HTTP MCP | `148 tools, 5 groups, 9 resources, 14 aliases`；`mcp-e2e-selftest.mjs --full` **128/128（called=148/148 missing=none，46.56s）**（验证引入 `node:sqlite` 后主进程与全部工具正常） |
| `release:dry-run` | `DRY-RUN OK (v2.12.0)`、`forbidden=0` |

### 3. M36 专项实测（独立与真 Tela 链路）

- 独立运行 `UI_TEST_TELA_DIR='E:/ai/tela' node scripts/ui-e2e-selftest.mjs --image-only`：**`1 passed, 0 failed`（59.11s）**，全部断言组通过：
  - `historyTabAndEmptyState=1 (backend=SQLITE)`：空态历史面板工具栏即正确显示 `SQLITE` 后端徽章；
  - 真实 T2I 与真实 RelayVSR 超分完成后，历史面板自动出现 **2** 张记录卡（任务筛选 `超分=1 / 文生图=1 / 全部=2`），卡片缩略图全部解码成功；
  - `diskSqlite=true`：磁盘上生成的数据库文件以 `.db` 结尾且真实存在，`imageHistory.list()` 返回 `backend='sqlite'` 且至少 2 条记录；
  - **耗时全链路**：`monWall=true`、`upWallTag=wall:2.44s`、`cardWalls=true/true` —— 监视器图片耗时徽章显示 `2.44s`，原生超分资产带 `wall:2.44s` 标签，图片资产库缩略图与历史卡片耗时徽章全部存在且数值为正；历史中文生图记录耗时 `9.50s`、超分记录耗时 `2.44s`；
  - 历史详情「前后对比」并排显示原图与结果图且两张均加载成功（`pair=true`）；
  - 收藏切换与「仅看收藏」过滤精确到 1 条（`fav=true/1`）；
  - 点选文生图历史记录执行「回填全部参数到生成器」后，跳回编辑器且提示词、`512×512` 尺寸与 `h3_image` 选中卡均与记录完全一致（`restore=true`）；
  - 切到其他标签再切回强制面板重挂载后从 `.db` 读回记录；复制提示词反馈正常；单条删除使记录数减 1；两步确认清空后数据库 `items` 为空且显示空态，**磁盘上的原图与超分 PNG 文件均仍存在**（`filesKept=true`）。

### 3.1 截图目视复核

- `outputs/image_upscale_compare_m36.png`：超分后卷帘分屏「原图 / 超分后」，图片右下角深色胶囊「耗时 2.44s」清晰可见，副标题 `1024×1024 · 2.44s`，顶部工具栏「历史记录 (2)」实时角标与「对比」高亮并存。
- `outputs/image_history_panel_m36.png`：顶部 `SQLITE` 后端徽章与「2 条记录」、紧凑单行搜索框与下方筛选胶囊（布局间隙问题已修复）、卡片任务色签与橙色耗时胶囊（`2.44s`、`9.50s`）、右侧并排「原图 / 结果」双图对比和「耗时: 2.44s」元数据，整体无溢出、无乱码。

### 3.2 完整 UI 套件

- 完整命令：`UI_TEST_VOXCPM2_DIR=... UI_TEST_INDEXTTS_DIR=... node scripts/ui-e2e-selftest.mjs`（Node 22）。
- 最终结果：**`58 passed, 1 failed (408.61s)`**。
  - **M36 在完整套件内 PASS**（含三标签顺序与 `historyTabAndEmptyState (backend=SQLITE)`、扩展模型高亮、实例提示词库注入、真实导入与镜头/时间线绑定全部通过）；M35（真 TTS 声音全链路）、M33、M34、M32、UI.11（`exceptions=0 consoleErrors=0`）全部 PASS。
  - `M08` 英文零泄漏 `enLeaks=0`、`M09` 四主题对比度（每主题约 562 个元素 `invisible=0`）、`M12` 含 `image` 页零溢出、`M10` 仅剪辑模式三页与 105 工具、`M26` 主导航顺序均 PASS。
  - 唯一失败仍为既有 `M15_opentv_canvas_v2_dock_quickconnect_and_bars`（画布子节点选择/拟合波动，与 70 号基线报告记录一致，未改动画布实现、未放宽断言）。
