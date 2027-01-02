# DirectCut 剪映风格界面深度对齐实施计划（方案 B）

- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **对应设计**：[模块设计 37](../模块设计/37-DirectCut-剪映风格界面与默认键位深度对齐设计.md)

## 实施批次

1. **Phase 1 — 剪映默认键位方案 + 剪映暗黑青默认主题（M1 + M2）**
   - 新增 `utils/shortcutPresets.ts`、`styles/jianying-theme.css`、`components/ThemePreviewThumb.tsx`。
   - 接入 `shortcuts.ts`、`useEditorShortcuts.ts`、`ShortcutEditorPanel.tsx`、`TopTitleBar.tsx`、`SettingsModal.tsx`、`StatusBar.tsx`、`main.tsx`、`App.tsx`。
   - 补充单测验证两套键位方案切换、冲突抢占、`toggleMagnetic (P)`、单键恢复与全部重置。
2. **Phase 2 — 时间线直达栏 + 播放器画幅速切（M3 + M4）**
   - 新增 `components/TimelineJianyingQuickBar.tsx` 与 `components/ViewerAspectPicker.tsx`。
   - 接入 `TimelineToolbarAndHeaders.tsx`、`PreviewStagePane.tsx`、`EditStage.tsx` 与 `App.tsx`（含镜像翻转、顺时针旋转 90°、一键切换序列画幅回调）。
3. **Phase 3 — 资源坞左树右卡 + 属性栏画面二级分段（M5 + M6）**
   - 新增 `components/ResourceDockCategoryRail.tsx` 与 `components/InspectorVideoSubTabs.tsx`。
   - 装配至 `ResourceDockPane.tsx` 与 `InspectorPane.tsx`，保持两文件净瘦身且 0 破坏既有 `data-testid`。
4. **Phase 4 — 静态门禁、前端单测、生产构建与真实 Electron CDP UI 验收**
   - 执行 `check-file-size`、`check-studio-i18n`、`check-testid-conflicts`、`pnpm test:unit`、`pnpm typecheck`、`pnpm build`。
   - 执行真实 Electron CDP 专项截图与交互验收（验证默认剪映主题、剪映键位切换、时间线直达栏、画幅速切、资源坞左树右卡、属性栏二级分段、0 控制台错误与 WCAG 对比度），归档测试报告。
5. **Phase B+（95% 最大限度剪映 PC 端精装）**：
   - 落地 `jianying-pro-fidelity.css`、`timelineJianyingPaint.ts`、`ResourceDockIcons.tsx`、`HomeRecentDraftGrid.tsx`；
   - 实现四象限纯黑间隙圆角骨架、左侧 9 页导航一键折叠（`btn-toggle-stage-rail`）、资源栏默认 `356px` 图标+文字常驻、媒体大青色 `+ 导入` 虚线卡、播放器 30px 零遮挡顶栏与剪映传输条、纯白播放头与白框裁切抓手、首页大青色 `+ 开始创作` Hero 与 16:9 草稿网格，并完成多场景真机高清截图复审与全回归验收。
