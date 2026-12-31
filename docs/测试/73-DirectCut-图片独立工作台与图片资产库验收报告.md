# 73 - DirectCut 图片独立工作台与图片资产库验收报告

- 版本：`v2.12.0`（工作区改动，未提交、未推送 GitHub）
- 测试日期：2026-12-26（本机 Asia/Shanghai）
- 关联文档：
  - [32-DirectCut-六页面任务式信息架构与组件改造清单.md](../模块设计/32-DirectCut-六页面任务式信息架构与组件改造清单.md) 附录「独立图片与声音一级工作台」
  - [72-DirectCut-声音页面UI与功能深度优化验收报告.md](72-DirectCut-声音页面UI与功能深度优化验收报告.md)

## 1. 交付概述

将原先藏在「素材」二级标签里的图片生成页（`mode-image`）提升为独立一级主导航「图片」（`stage-image`，快捷键 **`Ctrl+9`**），包含两个上下文标签：

1. **生图与编辑**（`mode-image`，默认页）：
   - 单一复用并接入成熟的 `ImageStudioView`（文生图 / 图片编辑 / 局部重绘蒙版画布、模型卡、分辨率与画幅、高级采样、LoRA、Facefix、超分、画廊与预览），不复制实现。
   - 新增独立顶部工具栏 `image-stage-toolbar`：Tela 引擎配置状态徽章（`image-stage-engine-status`）、图片资产计数、刷新图片库（同时刷新 Studio 状态与 Tela 硬件/模型探测）、导入本地图片、模型下载与引擎设置。
   - 保留非阻塞 Tela 未配置横幅与四步引导弹窗；全局右上角主按钮改为「生成图片 / Generate Image」，仅在 `btn-image-studio-generate` 可用时点击。
   - **模型自动优选**：`ImageStudioView` 新增可选 `initialModelId`（`userPickedModelRef` 保护手动选择不被覆盖），配合 `pickPreferredImageModelId` 在接管引擎并加载模型列表后自动选中本机可用模型（优先 `h3_image`）。
2. **图片资产库**（`mode-image-library`，新增 `ShellSubModeId`）：
   - 左侧：搜索框（复用 `PromptTextInput` 带清空按钮）、全部/角色/道具/场景筛选、全部来源/AI 生成/本机导入来源筛选、最新优先/名称排序；三列自适应缩略图卡片网格（`studio-media://` 协议真实解码）+ 图片总数角标。
   - 右侧固定「图片详情与用途」栏：大图预览、文件名与路径、提示词、标签、目标分镜镜头下拉与 7 项真实动作：
     - 去生图页编辑此图（同步选中并跳转 `mode-image`，编辑源下拉自动预选该图）；
     - 用此图新建 I2VA 镜头（`add_shot(mode='i2va')` + `bind_shot_refs(firstFrameAssetId)`，**留在当前库页**，新镜头自动设为目标镜头并显示持久结果条）；
     - 设为所选镜头首帧（`bind_shot_refs` 只传 `firstFrameAssetId`，保留镜头其他参考引用）；
     - 超分放大图片（预填超分预选项并跳 `mode-upscale`）、送入剪辑时间线（导入剪辑媒体并上轨、跳转时间线）、打开所在文件夹（资源管理器定位）；
     - 库内还有独立的导入图片与刷新按钮。来源筛选基于 `tags` 中的 `model:` / `task:` 前缀识别 AI 生成图。

## 2. 导航兼容与既有入口迁移

- `mode-image` 的 `SubModeDef.stage` 由 `'assets'` 改为 `'image'`：所有原有 `onNavigateSubMode('mode-image')`（素材页「导入 ▾ → AI 生图」、`AssetsHubView` 与 `UnifiedAssetLibraryView` 的 `onGotoImageStudio`、制片台生成弹窗「打开完整绘图台 →」、命令面板）自动进入独立图片页。
- `AssetsStage` 移除重复 `mode-image` 渲染分支与 `LazyImageStudioView`，`assets` 上下文标签不再出现 `mode-image`；本地存储中旧的 `assets: 'mode-image'` 子模式记忆由 `loadStageSubModeMemory` 校验自动回退到 `mode-assets`。
- 主导航顺序：`start / assets / compose / image / edit / music / voice / deliver`；`Ctrl+1–9` 全局切换（`Ctrl+7` 音乐、`Ctrl+8` 声音、`Ctrl+9` 图片、`Ctrl+4` 仍兼容制片）。快捷键弹窗与命令面板搜索关键词同步。
- 仅剪辑模式（`editOnlyMode`）下 `image` 为 `aiStage: true` 被隐藏，`getPrimaryStages(true)` 仍只返回 `start / edit / deliver` 三页。
- `useStudioWorkspace` 的 `needsAiRuntime` 纳入 `activeStage === 'image'`：冷启动停留启动台/剪辑时零 Tela 探测，首次进入图片页才懒加载 Studio 与 Tela/模型状态。
- `set_ui_state` 渲染进程导航支持 `stage: 'image'`（`subview: 'library'` 进图片库）；旧的 `stage: 'assets', subview: 'image'` 仍映射到 `mode-image` 并进入新独立页。
- 纯模型层 `src/shared/imageLibraryModel.ts`（零 React 依赖）：图片资产判别（排除音视频、RefMod、GLB）、生成来源判别、多维筛选与排序、可用模型优选，配 5 项单元测试。新增 UI 文案全部进入 `i18nStudio.ts` 中英词典（英文零汉字）。

## 3. 门禁结果

| 门禁 | 结果 |
|---|---|
| SSOT 严格检查 | `148/148`（`sha256=5a47ee903cbc`，`ssot_full_driven=true`），工具数未变 |
| Studio i18n / testid 冲突 / 图标 | 75 文件 `0/0`；183 文件 `1255` 个静态 testid 冲突 `0`；`make-icon --check` 通过 |
| `typecheck` / `build` | 通过（node + web 零错误，Vite 构建成功） |
| 前端单元测试 | **251/251（71 suites）**，新增 `imageLibraryModel.test.ts` 5 项 |
| C++ 原生 / Studio 底层自测 | **353/353（SELFTEST OK）**、**62/62**（C++ 未改，复跑确认） |
| MCP 探活 / 全量 HTTP MCP | `148 tools, 5 groups, 9 resources, 14 aliases`；`mcp-e2e-selftest.mjs --full` **128/128（called=148/148 missing=none，44.46s）** |
| `release:dry-run` / `git diff --check` | `DRY-RUN OK (v2.12.0)`、`forbidden=0`；`diff --check` 无空白错误 |

## 4. M36 图片独立页专项实测（`--image-only`）

### 4.1 确定性真实工作流（完整 UI 内也通过）

独立实跑 **`1 passed, 0 failed`**（约 28s；全通过稳定性验证连续 3 次 `28.43s / 28.68s / 28.15s` 全绿）。9 大组断言：

1. `independentNavAndTabs`：`stage-image` 高亮，上下文标签精确为 `['mode-image', 'mode-image-library']`，`ImageStudioView` 三栏挂载。
2. `ctrl9AndLegacyAssetsEntry`：素材页上下文标签不再含 `mode-image`；从素材页「导入 ▾ → AI 生图」真实点击菜单跳转到独立图片页；`Ctrl+9` 从剪辑页直达图片页。
3. `realImportAndThumbnails`：导入 3 张仓库真实 JPEG（角色/道具/场景）后卡片数量为 3，所有缩略图 `complete && naturalWidth > 0`（`studio-media://` 协议真实解码成功）。
4. `libraryFiltersSearchClear`：场景/角色筛选精确为 1；搜索 `CoffeeDesk` 为 1；点击 `image-lib-search-clear` 恢复全部；AI 生成来源筛选对纯导入资产显示独立空态；切回全部恢复。
5. `realBindFirstAndCreateShot`：详情大图加载成功；选目标镜头后绑定首帧，后端 `get_studio_state` 核实 `firstFrameAssetId` 等于目标图片；「新建 I2VA 镜头」生成 `mode='i2va'` 且首帧为该图的新镜头、尺寸匹配，且页面仍停留在图片资产库。
6. `editPreselectAndInpaintMaskReal`：从详情点「去生图页编辑此图」后编辑源下拉 `edit-source-select` 已预选该图；局部重绘蒙版画布上用真实 CDP 鼠标按住拖画一笔后撤销/清空按钮启用，撤销/清空后恢复禁用；Facefix 勾选生效，去噪滑杆调到 `0.60` 标签同步。
7. `promptClearRatioAndModelControls`：提示词清空按钮使生成按钮禁用；切 16:9 比例宽高 32 对齐且 `W>H`；输入 `640×480` 后点交换按钮精确变 `480×640`；点击 `h3_image` 模型卡进入 `.active`。
8. `sendImageToTimelineReal`：从库内点击「送入剪辑时间线」后自动切到剪辑时间线，原生 `get_project` 的 `clips` 数量从 2 增加且工程包含该图片素材。
9. `overflowAndZeroRuntimeErrors`：文档横向溢出 `0`，页面运行期 `exceptions=0, console.error=0`。

- **测试脚本自身的稳定性修正（不放宽任何业务断言）**：
  - 发现异步 `telaStatus` 晚到时首装向导可能在首次 `dismissWiz` 之后才弹出并盖住素材页按钮；改为进入素材页后做有界多轮弹窗检查/关闭。
  - 点击辅助函数加入 `elementFromPoint` 真实命中校验与 `scrollIntoView({ block: 'nearest' })`，避免把 36px 顶栏按钮居中滚进标题栏下方。

### 4.2 按用户指定 `E:\ai\tela` 目录接管配置后真实 T2I 测试

测试命令（目录经环境变量注入，脚本不硬编码盘符）：

```bash
UI_TEST_TELA_DIR='E:/ai/tela' node scripts/ui-e2e-selftest.mjs --image-only
```

在**全新的空临时 `tela.json`** 隔离实例里走完整真实流程（结果：`1 passed, 0 failed`，总耗时 **44.81s**）：

1. **冷启动确认未配置**：进入图片页时 `image-stage-engine-status` 不带 `is-ready`，关闭首装引导后显示未配置横幅。
2. **真实 MCP 接管**：调用 `manage_engine({ action: 'adopt', tela_exe_path: <E:\ai\tela 下最高版本 bin/tela.exe>, model_dir: <E:\ai\tela\models> })`——脚本自动按语义版本选出 `v0.5.23`（`E:\ai\tela\v0.5.23\bin\tela.exe`）。
3. **页面同步验证**：确认临时 `tela.json` 已写入 adopted `tela.exe`；点击页面「刷新图片库」（同时触发 `refreshState` + `refreshHardware`），30s 内验证 `image-stage-engine-status` 变为 `is-ready` 且未配置横幅从 DOM 消失 → `telaAdoptFromDir=1 (dir=v0.5.23 initCold=true adoptMcp=true uiReady=true bannerGone=true)`。
4. **自动优选模型**：未手动点击模型卡的情况下，`image-model-card-h3_image` 已自动处于 `.active`（`autoModel=true`）。
5. **真实 T2I 出图**：用 `h3_image` 以 `512×512` 与提示词（哑光黑咖啡杯、晨光橡木桌、产品摄影）生成图片，原生资产列表出现新 PNG 文件，磁盘实测 **370,945 字节**。
6. **真实来源筛选**：库内同时有 1 张 AI 生成图（带 `model:h3_image` / `task:t2i` 标签）与 1 张预先导入的参考图；切「AI 生成」筛选恰好显示 **1** 张生成图，切「本机导入」恰好显示 **1** 张导入图（`genFilter=1, impFilter=1`），生成的 PNG 缩略图解码 `naturalWidth > 0`。

**截图目视复核**：
- `outputs/image_stage_library_m36.png`：3 张真实参考图缩略图、筛选栏、详情大图、自动选中新建镜头 `S02 · CoffeeDesk` 的下拉、7 个用途按钮与绿色持久反馈条，1280×800 无叠影溢出。
- `outputs/image_stage_studio_m36.png`：生图三栏工作台、新顶部工具栏与非阻塞 Tela 提示条、`MiniMax-H3-Image` 选中态、480×640 尺寸与提示词清空按钮正常。
- `outputs/image_stage_real_t2i.png`：状态栏显示 **`Tela v0.5.23`**，库内同时展示真实生成的哑光黑咖啡杯（512×512）与导入参考图，右侧详情展示完整提示词和 `model:h3_image` / `task:t2i` 标签。

> 合规说明：上述 adopt 与生成验证全部在**隔离临时用户目录与临时 `tela.json`** 中进行，未覆盖你本机全局的 `C:\Users\admin\AppData\Roaming\DirectCut\engines\tela.json`（你的全局配置原本就已包含 `modelsDir: E:\ai\tela\models` 与多个版本记录，本轮保持原样不动）；测试生成的临时 PNG 随隔离缓存目录自动清理，仅截图保留在 `outputs/`。零捆绑 `tela.exe` 与模型权重。

## 5. 完整 UI 套件结果（如实记录）

- 完整命令：`UI_TEST_VOXCPM2_DIR=... UI_TEST_INDEXTTS_DIR=... node scripts/ui-e2e-selftest.mjs`（Node 22）。
- 最终结果：**`58 passed, 1 failed (373.52s)`**。
  - **M36 在完整流程内 PASS**；M35（含真 TTS 批量）PASS；M33、M34、M32、UI.11（`exceptions=0 consoleErrors=0`）全部 PASS。
  - 新图片页纳入 `m08Stages` 后：`M08` 英文零中文 `enLeaks=0` PASS；`M09` 四主题对比度检查至 559 个元素、`invisible=0` 全过；`M12` 中 `image(doc=0,ws=0,tb=0,sb=0,ov=0,rail=true)` 零溢出零重叠 PASS；`M10` 仅剪辑模式仍为 3 页 PASS；`M01`（素材子视图记忆改用 `mode-upscale`）PASS；`M26` 八项主导航顺序精确匹配 PASS。
  - **唯一失败为既有 `M15_opentv_canvas_v2_dock_quickconnect_and_bars`**（本轮日志为部分节点选择 `active: "BODY"` / 拟合后部分节点未渲染尺寸 `0`，与 70 号报告基线 `56/1` 的 M15 波动同类，未改动画布实现、未放宽断言）。
  - 过程中首次尝试完整套件时曾在 UI.18 时间线坐标点选片段阶段超时退出（尚未进入任何新页面），清理环境后直接重跑即通过 UI.18 并跑完全程。
  - 相比 v2.12.0 基线 `56/1`，本次增加 M35、M36 两个独立工作台专项后完整套件达到 `58/1`，图片页功能断言 **100% 通过**。
