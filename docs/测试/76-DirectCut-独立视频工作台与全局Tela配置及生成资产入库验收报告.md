# DirectCut 独立视频工作台、全局 Tela 配置共享与生成内容入素材页验收报告（76 号）

- 版本：`v2.12.0`（SSOT `148` 工具，hash 前缀 `5a47ee903cbc`）
- 作者：方知微 (Fang Zhiwei) (@superfang119)
- 测试环境：Windows + Electron 35.7.5（内置 Node v22.16.0，`node:sqlite` 开箱可用）+ RTX PRO 6000 Blackwell（97GB 显存）+ 隔离配置 `E:\ai\tela`（接管 `v0.5.23`，模型库 `E:\ai\tela\models`）

## 1. 交付范围

1. **独立视频一级主导航（`stage-video` / `Alt+0`）**：位于左侧主导航「图片」之后，9 个主页面之一；含「视频创作 / 视频库 / 历史记录」三个上下文标签，支持 `Alt+0` 全局切换与记忆（`Ctrl+0` 保留给无限画布全部适应）、命令面板检索、顶部主操作按钮、`set_ui_state` 前端桥接路由；仅剪辑模式下隐藏且不探测 Tela。
2. **视频创作台（`mode-video-create`）**：支持文生视频（`t2va`）、图生视频（`i2va`）、首尾帧（`fl2va`）、参考生视频（`ref2va`）、动作迁移（`motion2va`）五种模式高亮切换与对应首帧/尾帧/多参考图/动作视频选择器（可项目内选也可本地导入）；13 档推理引擎选择；提示词输入框自带清空按钮与右键粘贴；音效提示词、原生音效、说话人与台词；分辨率/画幅/时长高亮胶囊与 H3 `17k+5` 帧数实时对齐提示；参数校验未满足时禁用生成并显示原因。右侧监视器直接播放生成结果、右下角显示「耗时 X.XXs」浮标，支持切换同一任务多个 Take、Pass-2 精修、视频超分、上时间线；右侧视频任务列表与渲染队列支持预览、回填、Draft 重跑、精修跳转和任务取消。内置 6 分类 15 条离线视频实例提示词库。
3. **视频库与历史记录**：
   - 视频库汇总全部镜头视频 Take 与导入视频（按路径去重），支持搜索清空、模式/来源筛选、排序、详情播放、回填再创作、精修与超分。
   - 历史记录使用内置 `node:sqlite` 默认持久化 `video-generation-history.db`（WAL、上限 200 条收藏优先截断、旧 JSON 自动迁移备份、失败降级 JSON），记录完整参数快照、结果路径与耗时；支持模式/收藏/搜索筛选、`<video>` 播放、一键恢复参数、复制提示词、上时间线、查看镜头与两步清空（不删磁盘视频文件）。
4. **全局 Tela 配置共享（图片与视频共用）**：
   - 图片页与视频页新增统一「全局 Tela 配置」条（`TelaGlobalConfigBar`），支持一键「接管目录…」（选根目录自动识别最高版本 `bin/tela.exe` 与同级 `models`）、「接管引擎…」「接管模型库…」与「全局设置」。
   - 新增主进程 `tela:adopt-root-dir` 与全局 `'tela:config-changed'` 广播；`tela:set-config`、`adopt-exe`、`adopt-model-dir`、`adopt-root-dir` 任一触发后，所有已打开的 AI 页面自动刷新引擎状态、模型能力（`hwStatus`）与 Studio 状态；切换页面与窗口聚焦亦会自动同步。
5. **生成的内容在素材页均可查看**：
   - 生成视频 Take 自动桥接为 Studio `StudioAsset`（原地引用 mp4 路径，不复制文件，带 `ai-generated` / `video-generation` / `take:` / `wall:` 标签），覆盖视频页、制片台、批量渲染和 MCP 渲染；素材页「全部素材」与「视频」筛选可直接看到视频卡片、在右侧详情播放并一键上时间线；同会话删除资产不会被重复导入。
   - 生成图片原已写入 `project.assets`，现补齐进入「素材」页自动刷新状态，确保从图片页生成后立刻在素材页可见；素材页导入菜单新增「AI 视频」直达入口。

## 2. 自动化与真机验收结果

### 2.1 静态、类型与单测门禁

- `typecheck`（`tsconfig.node.json` + `tsconfig.web.json`）：**0 错误通过**。
- 前端/主进程单测 `test:unit`：**267/267 通过（74 suites）**（新增 `src/main/__tests__/videoHistory.test.ts` 7 个用例，覆盖 `17k+5` 帧对齐、各模式参数校验、refs 负载构造、历史清洗与收藏保留截断、视频库去重筛选、英文实例提示词无汉字、真 SQLite 跨实例持久化与 SQL 收藏优先淘汰、清空不删文件、旧 JSON 迁移 `.migrated` 与强制 JSON 降级；并登记进 `package.json` `test:unit`）。
- `codegen-mcp-schema.mjs --check --strict-cpp`：**148/148 同步，`ssot_full_driven=true`**（本轮未改 C++ 与 SSOT，工具总数保持 148）。
- `check-studio-i18n.mjs`：`studio/` 目录 **0 硬编码中文、0 功能 emoji**；新增界面词条全部走 `i18nStudio` 中英词典（英文 0 汉字）。
- `check-testid-conflicts.mjs`：**1420 个唯一静态 testid，0 冲突**（修复初版 `video-duration-input` 与 `SpecTab` 重名为 `video-duration-sec-input`）。
- `build`：生产构建成功；`mcp:check`：`148 tools, 5 groups, 9 resources, 14 aliases` PASS。

### 2.2 全量 HTTP MCP E2E

- `scripts/mcp-e2e-selftest.mjs --full`：**`128 passed, 0 failed (47.41s)`**，`MCP.100pct_all_148_tools_called_and_passed — called=148/148 missing=none`。加入 `tela:adopt-root-dir` 与 `'tela:config-changed'` 广播后全部 MCP 工具与编码导出回归不受影响。

### 2.3 独立视频页专项（`--video-only`，接入真实 `E:\ai\tela`）

命令：`UI_TEST_TELA_DIR='E:/ai/tela' npx --yes --package node@22 node scripts/ui-e2e-selftest.mjs --video-only`

- 汇总：**`1 passed, 0 failed (43.25s)` — `UI E2E SELFTEST OK`**（内部 17 项子断言全为 1（含快捷键与画布保护联合断言），实测值如下）：
  - `independentNavAndTabs=1`：主导航「视频」高亮，上下文标签精确为 `mode-video-create,mode-video-library,mode-video-history`。
  - `alt0ShortcutAndCtrl0CanvasReserved=1`：从剪辑页发送 `Alt+0` 成功回到视频创作页；并回归验证在无限画布内发送 `Ctrl+0` 仍留在画布执行全部适应、不会被切到视频页。
  - `modeSwitchHighlightAndFields=1`：五种模式 `.is-active` 高亮与首帧/尾帧/多参考/动作参考字段联动正确，缺参时生成按钮禁用。
  - `specPresetsAndAlignedFrames=1`：`480p` + `9:16` 高亮后尺寸 `480×832`，时长 `1.625s` 自动对齐 `39` 帧（`17×2+5`）。
  - `promptClearAndValidation=1`：引擎切换生效，提示词填入后生成可用，点击清空按钮 `video-prompt-input-clear` 后清空并重新禁用生成。
  - `promptLibraryFilterAndApply=1`：提示词库搜索 `coffee` 命中并填入。
  - `videoLibraryImportFilterSearchClear=1`：导入真实示例 mp4 后出现在视频库，来源筛选正确，搜索与清空按钮生效。
  - `historySqliteFavRestoreAndSafeClear=1`：`backendText=SQLITE`、初始空态、耗时胶囊 `8.25s`、星标与只看收藏筛选、无结果空态、改动画幅/提示词后「恢复参数」真实覆盖回 `9:16` 与原提示词；清空需两步且首次点击记录保留，二次确认后清空且磁盘示例 mp4 文件保留。
  - `englishZeroLeakAndNoOverflow=1(enLeaks=[] docOv=0)`：英文模式下视频创作页可见文本节点 **0 汉字泄漏**，1280×800 水平溢出 0。
  - `runtimeZeroExceptionsAndConsoleErrors=1(errs=0)`：全程 0 未捕获异常、0 `console.error`。
  - `telaGlobalConfigSharedByImageAndVideo=1(ver=v0.5.23 initCold=true adoptRoot=true autoUiReady=true imageShared=true)`：隔离实例初始冷启动未配置 Tela，调用新的全局 `tela.adoptRootDir('E:/ai/tela')` 一次后，视频页**未经手动刷新**即自动切为已就绪（状态广播驱动），随后切换到图片页同样直接显示已就绪与全局配置条已配置（图片与视频共用同一全局 Tela 配置验证成立）。
  - `realVideoRender=1(elapsed=13.5s out=1403014B jobWall=13.18s)`：在页面上真实提交文生视频（`h3_fl2va`、`480p` `16:9` 即 `832×480`、39 帧、4 步、关原生音轨），`13.18s` 渲染出 `1,403,014` 字节的真实 mp4 文件。
  - `realVideoPreviewAndElapsedBadge=1({vw:832, vh:480, wall:13.18, text:"耗时 13.18s"})`：完成后监视器自动加载该结果视频（`readyState=4`、解码尺寸 `832×480`）并显示「耗时 13.18s」浮标。
  - `realVideoHistorySqliteRecorded=1(backend=sqlite count=1 wall=13.23 dbBytes=4096)`：完成结果自动写入 SQLite `.db` 文件，`wallSec` 与输出路径一致。
  - `realVideoHistoryLibraryRestoreUi=1`：历史页 `<video>` 解码真实视频尺寸 `832×480`；点击恢复参数回到创作页且提示词逐字一致；视频库 `generated` 来源筛选可见该成片（`genLibCount=1`）。
  - `generatedVideoVisibleOnAssetsPage=1(bridged=true detailVideo=true)`：生成的 mp4 自动桥接进工程 `StudioAsset`；进入「素材」页在统一素材库搜索该文件名并点击卡片后，详情区出现对应 `<video>` 播放器。
  - `realVideoHistorySurvivesRestart=1(persistedCount=1 badgeSec=13.18)`：完全关闭并重新拉起隔离 Electron 实例（同一 SQLite 路径）后，历史记录与耗时胶囊完整保留。

- 截图（已目视核验）：`outputs/video_create_real_render_m37.png`（生成页监视器显示真实落日海面视频、「耗时 13.18s」浮标、全局 Tela 已配置条）、`outputs/video_history_real_render_m37.png`（历史页 `SQLITE` 徽章、耗时卡片与可播放详情视频）。

### 2.4 完整 UI 自动化套件（含 M37 与 M08/M09/M12/M26 回归）

- 完整流程结果：`**59 passed, 1 failed (324.84s)**`（总计 60 项，较上一基线 59 项新增 `M37_video_independent_stage_library_and_history` 且 **PASS**）。
- **新增与直接相关用例全部通过**：
  - `M37`（完整流程内）：导航与上下文标签、`Alt+0` 快捷键与画布 `Ctrl+0` 防劫持（`alt0Ok=true, ctrl0KeptCanvas=true`）、五模式切换与参数校验、规格与帧对齐、提示词清空、实例提示词库、视频库导入/筛选/搜索清空、SQLite 历史收藏/恢复参数/两步清空不删文件、英文 0 汉字泄漏与 0 溢出、运行期 0 报错。
  - `M26`：`primary=[stage-start,stage-assets,stage-compose,stage-image,stage-video,stage-edit,stage-music,stage-voice,stage-deliver]` 精确匹配 9 个主页面顺序。
  - `M08`：英文模式 `enLeaks=0`（已把 `stage-video` 纳入遍历）；`M09`：四主题对比度 `invisible=0`（含视频页与图片页全局 Tela 配置条）；`M12`：1280×800 下 `video(doc=0,ws=0,tb=0,sb=0,ov=0,rail=true)` 零溢出零重叠；`M10`：仅剪辑模式仍仅 3 页。
  - `M36`（图片页+全局 Tela 条）、`M35`（声音页）、`M27`（统一素材库）、`M33/M34`、`M14`（`accentOk=true` 全页仅顶栏一个实心主色按钮）、`UI.11`（`exceptions=0 consoleErrors=0`）全部 PASS。
- **唯一失败项**：`M15_opentv_canvas_v2_dock_quickconnect_and_bars`（`fitAll=false / fitSelection=false` 等画布节点拟合断言，与报告 70–75 记录的既有 M15 基线失败同源，未改画布代码、未放宽断言）。

### 2.5 快捷键冲突排查记录（全量回归价值验证）

- 初版视频页快捷键曾设为 `Ctrl+0`，首次跑完整 UI 时 M15 在画布内发送 `Ctrl+0` 触发全部适应，被全局快捷键捕获并切到了视频页，导致画布 DOM 消失并出现未捕获中断（两次完整 UI 均在第 7245 行 `btn-canvas-help` 处提前终止，M16–M37 未执行）。
- 源码核实 `CanvasStudioView.tsx:946` 原生绑定 `Ctrl+0` 为画布全部适应。随即将视频页快捷键改为零冲突的 `Alt+0`（已核对画布 `isMod` 仅认 Ctrl/Meta、`!e.altKey` 分支及 NLE `shortcuts.ts` 默认组合表均无 `Alt+0`），并恢复 `useGlobalShortcuts` 仅响应 `Ctrl+1..9`；在 M37 中加入画布内按 `Ctrl+0` 不切走的常驻回归断言。修正后完整 UI 顺利跑完 M16–M37。

## 3. 代码清理与注意事项

- 未改动 C++ 源码与 `schemas/mcp-tools.ssot.json`，MCP 工具总数保持 `148`。
- 删除或清空历史记录、删除桥接进素材库的资产均不删除磁盘上的原始 mp4 文件；`import_asset` 采用原地路径引用，不复制视频文件。
- 用户桌面窗口仅做 `CloseMainWindow()` 平滑重启以加载最新构建，不强杀进程。
