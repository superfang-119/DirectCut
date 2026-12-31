# DirectCut 画布预检、剧本一致性与商业工作流开发计划

> 状态：已完成验收。对应需求 `DC-F19`、`DC-F20`、`DC-F21`。

## 1. 目标与边界

在不增加 MCP 工具总数的前提下完成三项升级：

1. 修复 React Flow 画布交互并加入生成前线路预检。
2. 建立可审计的剧本三表与角色一致性生产线。
3. 将六条现有商业模板升级为可配置工作流，并补齐多语言配音、唇形、SRT 和独立版本交付。

约束：保持 **151 个 MCP 工具**、**26 套内置模板**、Tela `0.6.1 cu134`、`.dcut` v2 / `.room` / `.dstudio` 兼容；安装包与源码零捆绑 Tela 二进制和模型权重。

## 2. 架构决策

- 画布以 `get_canvas_graph(includeAudit)` 为只读审计入口，UI 继续复用 `evaluateCanvasRunPlan` 计算复用/重跑，原生 `audit_canvas_project` 负责线路、媒体、模式和时长。
- 全局角色资产存 Series Bible，单集 `scriptBreakdown` 存 `StudioProject.extra_fields`，避免跨集污染。
- 剧本拆解复用 `draft_adapt_script`，不新增远程依赖；确认构建沿用现有事务。
- 六条工作流只扩展现有模板 recipe，不复制模板或节拍算法；MV 继续由 `build_mv_pipeline` 处理。
- 本地化粗剪通过 `stitch_rough_cut(locale)` 选择对应配音与翻译，不改源工程。

## 3. 实施清单

### A. 画布与预检（DC-F19）

- `ReactFlowCanvas.tsx`：`onMoveStart` 不再取消 fit 动画；仅真实鼠标/触摸平移取消。
- `canvasViewportModel.ts`：统一 fit 边界、最小缩放、负坐标和 dock 避让；`handleFitViewLatest` 使用 `autoSync=false` 拉取原生完整图，避免手工节点在 fit 前被过滤。
- `canvasDockModel.ts`：下方/上方/侧面放置；`NodeParamDock` 优先使用真实 DOM 卡片矩形。
- `useStudioWorkspace.ts`：每次进入 `mode-canvas` 刷新图，依赖不含 `canvasGraph`；刷新请求使用单调序号，旧请求不能覆盖新状态。
- `CanvasStudioView.tsx`：`graph → nodes` 使用 revision 单调守卫，旧 revision 快照不得回写；revision 回退且节点身份不重叠时识别为新工程并重置基线。
- 画布层级：toolbar `z-index=48`、底部工具栏 `34`、参数 dock `32`，避免 fit 与输入模式菜单被遮挡。
- `studio_canvas_audit.cpp`：缺引用、悬空边、模型/模式、画幅、媒体、环依赖、帧率帧数和 A/B 主分支时长。
- `CanvasRunReviewModal`：错误/警告/时长、定位、删除悬空边、自动引擎；异步序号防旧审计回写。

### B. 剧本与角色（DC-F20）

- `studio_script_breakdown.*`：Global Bible、三幕预算、逐镜表、时长与引用审计。
- `build_drama_workflow`：新增 `breakdown/audit/build`；旧调用省略 action 不变；缺 `confirmApply=true` 拒绝写入。
- 修复 `resetProject` 事务：不再在事务中清空 Undo 历史。
- `ScriptBreakdownModal`：源剧本、三表编辑、错误展示和确认应用；提示词统一清空与右键粘贴。
- Series Bible：三条外观不变量、四视图、voiceProfile、consistencyLock 编译与 findings。
- `SeriesCharacterLockEditor`：逐视图生成/替换、路径编辑、lock 开关与错误显示；`generate_asset_image` 支持 bible/character/view/lock 参数。

### C. 商业与多语言（DC-F21）

- 六条 recipe：
  - `tpl_ecommerce_ugc_15s_9x16` → `ugc_15s`，360 帧 / 24fps。
  - `tpl_luxury_product_hero_16x9` → `product_hero`。
  - `tpl_game_pv_hybrid_16x9` → `game_pv`。
  - `tpl_guofeng_motion_comic_16x9` → `anime_25d`。
  - `tpl_suspense_hook_duel_9x16` → `action_choreography`。
  - `tpl_mv_stage` → `music_mv`。
- `manage_templates(validate_workflow)` 同时支持内置与自定义模板；dry-run 不改工程。
- `TemplateWorkflowModal` 统一收集输入、显示错误/警告和交付物。
- `manage_localization`：自动引擎与 speaker voiceProfile、dry-run、`sync_lip_sync`、真实状态与部分失败。
- `stitch_rough_cut(locale)`：使用对应配音与翻译；`manage_delivery_pack(export_localized_versions)` 输出独立 MP4/SRT/manifest。
- `ExportShareView`：语言状态、单镜唇形、语言版本导出与打开。

## 4. 自动化验收

已确认：

- SSOT `151/151` 同步；i18n `0`；testid `0 冲突`。
- `directcut-cli --selftest` **366/366**。
- `directstudio-cli --selftest` **76/76**。
- 前端单测 **282/282**；typecheck/build 零错误。
- HTTP MCP E2E **132/132**，`called=151/151 missing=none`。
- `--canvas-m15-only`：多节点重挂载、fitAll/fitSelection、真实 dock、前后快捷连线全过。
- `--workflow-innovation-only`：三表生成/审计/应用与 UGC recipe 实例化全过。
- 最终完整 UI 结果写入 [测试 79](../测试/79-DirectCut-画布预检剧本一致性与商业工作流验收报告.md)。

## 5. 关键回归

- M15 原始三问题：fit 动画停在第一帧、dock 覆盖端口、原生新节点未进入 fit。
- 剧本重置事务：Undo 从空白恢复为构建前工程。
- UGC 时长：由 343 帧修正为 360 帧。
- 自定义模板校验：不再误报 `unknown_template`。
- 多语言：不再硬编码 `engine=sapi`，不再提前写 `lipSynced=true`。

## 6. 交付纪律

最终报告必须记录完整 UI 实际数字、M33/M34 宿主剪贴板状态、发版干跑、临时文件清理和未验证边界；不得用专项通过替代完整回归。
