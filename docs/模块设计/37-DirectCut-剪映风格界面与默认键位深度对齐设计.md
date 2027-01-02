# DirectCut 剪映风格界面与默认键位深度对齐架构设计

- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **对应计划**：[计划 50](../计划/50-DirectCut-剪映风格界面深度对齐实施计划.md)
- **方案定位**：方案 B（全应用深度向剪映看齐）—— 保留 DirectCut 9 页面 AI 制片与剪辑统一架构、152/152 SSOT MCP 全可控与全部既有 `data-testid` 兼容契约，将**剪映专业版快捷键方案**与**剪映暗黑青高对比主题**设为默认（并保留一键切回 DirectCut 原版键位与原有四主题的入口），同时升级剪辑页 4 大高频肌肉记忆交互。

## 1. 六大模块化改造清单（严守单文件 ≤ 800 行与存量零膨胀）

| 模块 | 新增独立文件 | 装配入口（0 膨胀约束） | 核心体验对齐 |
| :--- | :--- | :--- | :--- |
| **M1. 剪映默认键位方案** | `renderer/src/utils/shortcutPresets.ts` | `utils/shortcuts.ts`、`components/ShortcutEditorPanel.tsx`、`hooks/useEditorShortcuts.ts` | 默认启用 `jianying` 方案（`A` 选择、`B` 刀片、`Ctrl+B` 分割、`Q/W` 左右裁剪、`P` 主轨磁吸、`N` 自动吸附、`Shift+Z` 适应全局、`Backspace/Delete` 删除）；顶部一键切换回 `directcut` 原版键位 |
| **M2. 剪映暗黑青默认主题** | `renderer/src/styles/jianying-theme.css`、`renderer/src/components/ThemePreviewThumb.tsx` | `main.tsx`、`TopTitleBar.tsx`、`SettingsModal.tsx`、`StatusBar.tsx`、`App.tsx` | 纯黑高对比暗底（`#111214`/`#181a1f`）+ 标志青蓝高亮（`#00cae0`）+ 剪映风格时间轴片段配色与青蓝播放头；`StatusBar` 保持 `idx 0..3` 原序确保 M09 四主题回归兼容 |
| **M3. 时间线工具栏直达键** | `renderer/src/components/TimelineJianyingQuickBar.tsx` | `components/TimelineToolbarAndHeaders.tsx`、`App.tsx` | 左侧外露向左裁/向右裁/定格/倒放/镜像/旋转 90°；右侧外露主轨磁吸 (`P`) / 自动吸附 (`N`) / 音画联动 / 预览轴高亮开关，同时保留原 `吸附与联动 ▾` 菜单 |
| **M4. 播放器右下画幅速切** | `renderer/src/components/ViewerAspectPicker.tsx` | `components/PreviewStagePane.tsx`、`App.tsx` | 播放器底部传输栏右侧一键切换 `16:9 / 9:16 / 1:1 / 4:3 / 4:5 / 4K 16:9` 序列画幅 |
| **M5. 资源坞左分类树+悬浮 `+`** | `renderer/src/components/ResourceDockCategoryRail.tsx` | `components/ResourceDockPane.tsx` | 音频/特效/转场/滤镜升级为剪映式「左竖向二级分类树 + 右卡片网格 + 悬停青色 `+` 一键入轨」 |
| **M6. 属性「画面」二级子标签** | `renderer/src/components/InspectorVideoSubTabs.tsx` | `components/InspectorPane.tsx` | 在「画面」页签顶栏提供 `全部 / 基础 / 抠像 / 蒙版` 二级分段（默认 `全部` 保证既有 UI 自动化零破坏，点击 `基础`/`抠像`/`蒙版` 秒切聚焦） |

## 2. 兼容与测试守卫

1. **零破坏既有 UI 自动化与 MCP**：保留 `tl-btn-insert`、`tl-btn-snap-menu`、`btn-merge-clips`、`inspector-tab-*`、`chroma-key-section`、`masks-section` 与 `StatusBar` 前 4 项主题索引；`SHORTCUT_DEFS` 由 60 项扩至 61 项（新增 `toggleMagnetic`），满足 `manage_shortcuts` `count >= 60` 与 `playPause === 'Space'` 契约。
2. **文件行数棘轮**：所有新样式落入独立 `styles/jianying-theme.css` 与 `styles/jianying-pro-fidelity.css`，`SettingsModal.tsx` 抽离 `ThemePreviewThumb.tsx`，时间线剪映绘制抽离 `timelineJianyingPaint.ts`，确保 `check-file-size.mjs` 0 违规、0 膨胀。

## 七、Phase B+：剪映专业版 95% 最大限度视觉与交互还原精装

1. **四象限纯黑 4px 缝隙 + 6px 圆角卡片骨架**：全工作区采用剪映 PC 端标志性暗墨圆角四窗格分隔。
2. **左侧 9 页导航一键折叠/展开（`btn-toggle-stage-rail`）**：默认保持展开，点击一键收起即化为纯粹剪映 4 窗格沉浸编辑模式。
3. **左上资源栏默认宽 356px + 精细细线 SVG 图标 + 两字标签常驻**：`ResourceDockIcons.tsx` 替换杂乱符号，中文文字隐藏阈值降至 `230px`。
4. **媒体库剪映式大青色 `+ 导入` 虚线拖拽区**：无素材空态直接呈现剪映同款居中虚线卡与青色 `+ 导入` 按钮。
5. **播放器零遮挡 30px 顶栏 + 剪映传输条**：将缩放/参考线/安全区/画布操控移至播放器顶栏右侧，黑幕画面 0 浮层遮挡；底栏左侧青色时间码、居中透明白播放键、右侧 `16:9 ▾` + 电平 + 全屏按钮。
6. **时间线剪映纯正 Canvas 绘制（`timelineJianyingPaint.ts`）**：纯白护盾播放头 + `1.5px` 白线、选中片段 `2px` 纯白高亮框 + 左右 `6px` 白色圆角裁切抓手、主视频轨 V1 槽底微亮与左青线标示。
7. **极简平面时间线工具栏 + 剪映式 `3px` 暗轨/`11px` 纯白圆柄参数滑块**。
8. **首页启动台剪映专业版化**：大青色渐变 `+ 开始创作` 主 Hero 卡 + 16:9 缩略图草稿卡片网格（`HomeRecentDraftGrid.tsx`）。
