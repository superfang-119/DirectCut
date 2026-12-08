# `DirectCut v2.0.0`（Wave 2）视觉特效、多机位与 82 工具终极升级总结

> **版本里程碑**：`DirectCut v2.0.0`（Wave 2 巅峰收官版 · 100% AGPL→MIT 净室原创实现）
> **完成日期**：2026-12-08
> **主攻方向**：全面落地 Wave 2 创作表现力、视觉智能与多机位专业能力——① **`fx_post.wgsl` 18 项净室 WGSL FX + 16 电影级转场（SDR & HDR16F 一致）+ 14 套经典胶片 Look**；② **18 套爆款字幕模板 / 胶囊底块 / 5 动效 / 3×3 锚点 / 语义 CJK 断行 / UTF-16 djb2 双语指纹 + 画布直编悬浮条**；③ **9 属性立方贝塞尔关键帧（de Casteljau 精确分裂）+ `FlexCrop` + `BackgroundFill` + 8 套命名分屏布局 + 动态 `Auto-Reframe` + `Y` 键 `Slip` 2-Up 滑移**；④ **`18×32` 单调栈安全区避脸 + 两级金字塔 NCC 目标追踪**；⑤ **多机位三级同步（局部零均值 Pearson + 能量门控）与可逆切机位**；⑥ **实时可视化 4 页签画廊** + 全软件 MCP 扩至 **`82/82`（双模式 100% 强制覆盖）**。
> **质量闭环**：双路零碰撞并行开发（**66 业务/测试文件，含 10 新建**）→ `@auditor` 全栈两轮逐行只读审计（`#256` UI 过审 + `#265` 全栈 **0 Blocker / 0 High / 0 Medium / 0 Low**）+ `@verifier` 真机多机位 AAC 端到端实测拦截 1 项信号处理 P0 Bug（`#267→#269` 彻底根治），**累计清零 23 项真 Bug（UI 10 + Native 12 + 真机多机位 P0 1）** → 最终锁定二进制全部 **9 大双轨门禁（`selftest` ×2 `252/252`、`test:unit 50/50`、`test:mcp 81/81` & `test:mcp:full 84/84` [`called=82/82`]、`test:ui 11/11`）+ 6 张原图终审** 100% 绿灯通过。

---

## 一、净室合规与 `.room` 双向无损兼容保障

1. **100% AGPL → MIT 净室独立实现**：严守 `docs/需求/11` 第七章五条合规铁律，零 OpenChatCut 源码、Shader 或 JSON 资产复制，全部 18 项 WGSL FX、16 转场、14 Look、18 字幕预设、de Casteljau 贝塞尔引擎、单调栈安全区、NCC 追踪与两级多机位同步均基于公开数学原理在 `DirectCut` C++20/WGSL/React 架构下从零编写。
2. **100% `.room` / `.dcut` 双向无损兼容**：全部 Wave 2 扩展字段（`fxStack`、`keyframes`、`flexCrop`、`backgroundFill`、`rotation`/`scaleX`/`scaleY`、`multicamGroups`、字幕扩展）均采用可选稀疏序列化，零值/默认值不写入 JSON，`normalizeLoadedProject` 主动剥离空数组/全零对象，老 `.room` 工程加载、编辑与写回零污染零退化。
3. **跨端字节级契约锁定**：经 `#260` 统一裁决并双端复检闭环——`FlexCrop.cornerRadius` 统一 `[0.0, 0.5]` 归一化浮点；`translationFingerprint` 统一 `overrides`/ASR `.toFixed(3)` + `\n` + 可选 `|fx:` + 无符号 32 位 UTF-16 djb2（`cap_<8hex>`）；`pillRadius` 统一钳制 `[0, 64]`。

---

## 二、全栈审查与真机拦截清零的 23 项真 Bug 明细（UI 10 + Native 12 + 真机 1）

### 2.1 桌面端 UI 审查清零 10 项（`#252 → #254 → #256`）

| # | 级别 | 问题位置与根因 | 闭环修复方案 |
|---:|---|---|---|
| 1 | High | `VisualGalleryModal` / `MulticamModal` 缺 `useDialogA11y`（Esc 无法关窗、无焦点托管、`busy` 可误关） | 两弹窗统一接入 `useDialogA11y` + `tabIndex={-1}` + `aria-label`，`MulticamModal` 在 `busy` 时拦截关窗。 |
| 2 | High | `KeyframeEditor.tsx` 拖拽 4 处缺陷（缺 `pointercancel`/unmount 清理、跨点重排 `selectedIdx` 错位、切片段未重置、拖 `in` 手柄丢左半默认 `handleOut`） | `dragCleanupRef` 全路径清理、按新排下标同步 `selectedIdx`、`clip.id` 变更重置、升格 `bezier` 前用 `getSegmentBezierHandles` 保对侧手柄。 |
| 3 | High | `MulticamModal.tsx` 本地回退 `handleSwitchCam` 累加漂移 `sourceStart` 且未在 `playhead` 切分 | 改按 `targetAngle.offsetSec - prevAngleOffsetSec` 净差值调整，片内先 `splitProjectAt` 再切右半段。 |
| 4 | High | 默认/空值污染 `.room` + 属性拷贝漏清旧字段 + `freezeClipAtPlayhead` 遗留动态关键帧且丢旋转/缩放 | `updateFlexCrop`/`updateTransform`/`InspectorCaptions`/`normalizeLoadedProject` 全链路剥离默认与空值；拷贝补齐 `undefined` 清除；冻结帧清空 `keyframes` 保留静态 `rotation`/`scaleX`/`scaleY`。 |
| 5 | Medium | `VisualGalleryModal` 队列 `requestIdleCallback`/`setTimeout` 句柄未取消 + `App.tsx` 传非响应式 `playheadRef.current` | 保存双句柄在切 Tab/关窗时取消；弹窗改接响应式 `uiPlayhead`。 |
| 6 | Medium | `wave2Catalog.ts` / `project.ts` 过冲曲线除零退化线性 + 左单点未清残余手柄 | 修复过冲切分保护与左半单点手柄清理。 |
| 7 | Medium | `TimelineCanvas.tsx` Slip 撞边/锁轨 `appliedDeltaSec===0` 仍压入空 Undo | 仅实际位移非零才调 `onCommitEdit()`。 |
| 8 | Medium | 双语指纹未覆盖纯 ASR 转写字幕 + `ViewerOverlay` 缺少字幕行画布直编条 | 指纹纳入 ASR 行签名；`ViewerOverlay.tsx` 补齐 `canvas-caption-floatbar` 字幕直编与模板快切。 |
| 9 | Low | `InspectorEffects.tsx` `BUILTIN_LOOKS` 多出 `'Faded'` 与 14 套清单不齐 | 仅在老工程 `grade.look === 'Faded'` 时作为兼容项展示。 |
| 10 | Low | `project.ts` 与 `wave2Catalog.ts` 双份贝塞尔/转场表防漂移缺校验 | `project.test.ts` 新增双份交叉一致性回归断言。 |

### 2.2 原生引擎 `native/` 审查清零 12 项（`#259 → #260 → #263 → #265`）

| # | 级别 | 问题位置与根因 | 闭环修复方案 |
|---:|---|---|---|
| 11 | High | `FlexCrop.cornerRadius` 前后端单位边界未锁死 | 全链路锁死 `[0.0, 0.5]` 归一化浮点并双端同步对齐。 |
| 12 | High | `addon.cpp` 只读快速路径放行写状态动作 | `place_in_safe_zone` 补全 `dry_run: true` 只读试算，收紧 `is_readonly_mcp_tool` 仅放行真只读分支。 |
| 13 | High | `compose_frame_rgba16f` / `composite_layer_hdr16f.wgsl` 漏接前置 `fx_post`、`BackgroundFill` 与 4 类高级转场及线性域 `dim_k` 顺序错 | HDR16F 完整接入 `fx_post_pipeline`、`BackgroundFill` 预 Pass、先 `rec709_to_linear` 再乘 `dim_k` 与全部高级转场采样。 |
| 14 | High | `audio_mixer.cpp` 关键帧非 32 对齐首样本跳变爆音 + 缺 NaN/范围校验 | 引入 `kf_init` 首样本即刻求值，`kf_db` 与 `manage_keyframes` 强校验 `std::isfinite` 并钳制 `[-60, 24] dB`。 |
| 15 | High | `text_renderer.cpp` 双语指纹拼串与前端不一致 + `eff_outline` 覆盖用户显式关闭描边 | 严格对齐 UTF-16 djb2 裁决构造公式；`eff_outline` 直接尊重 `style.outline`。 |
| 16 | High | `eval_flex_crop_alpha` 非等比圆角变形 + 半透明纯色背景误触发遮挡剔除 + `BackgroundFill` 不同步转场 | 按 `eff_aspect` 计算等距圆角；`solid` 仅 `color.a >= 0.999` 触发剔除；预 Pass 继承转场进度。 |
| 17 | Medium | `fx_post.wgsl` 未区分参数未设与显式 `0.0` 及细项参数键名遗漏 | 改用 `-1.0` 哨兵并兼容 `focus_y`/`focusY`、`band`/`bandWidth` 及全部 18 FX 细项参数。 |
| 18 | Medium | `keyframes.cpp` 过冲切分除零退化 + 精确切点残留手柄 | 补齐过冲保护并在切点清理 `left.back().handle_out` 与 `right.front().handle_in`。 |
| 19 | Medium | `vision_multicam.cpp` 倒放源时间未镜像 + `switch_multicam_angle_at` `master_t + offset < 0` 越界漂移 | 倒放片段镜像 `source_time_at`；越界前置报错拒收防不可逆漂移。 |
| 20 | Medium | `mcp_tools_timeline.cpp` `freeze_frame` 残留动态 `zoom`/`x_move`/`y_move`/`keyframes` | 冻结帧仅保留静态 `transform`，彻底清空动效与关键帧。 |
| 21 | Low | `set_fx_stack(get)` 与 `manage_keyframes(get/evaluate)` 拒查锁轨片段 + `room_io.cpp` `pillRadius` 上限未统一 | 新增 `find_clip_readonly_arg` 支持锁轨只读查询；`pillRadius` 上限双端统一 `64.0`。 |
| 22 | Low | `multicam_edit(create_group)` 未校验 `sync_method` 枚举合法性 | 严格校验允许的 `sync_method` 枚举值。 |

### 2.3 真机端到端拦截清零 1 项信号处理 P0 Bug（`#267 → #268 → #269`）

| # | 级别 | 问题位置与根因 | 闭环修复方案 |
|---:|---|---|---|
| 23 | **P0（真机拦截）** | `vision_multicam.cpp` `estimate_audio_sync_offset` 整段全局去均值导致片头/片尾纯静音段变为负常数 `-mean`，两段边缘静音重叠产生 `+1.000000` 伪峰压倒真实拍手对齐峰（`+0.200s` 错算为 `-4.155s`） | 改为重叠子窗口**局部零均值 Pearson 相关 + 静音/低方差硬门控 + 有效能量覆盖比加权**，收紧最小重叠窗口并在 Stage 2 退相干时回退 Stage 1 抛物线插值；补 H.264+AAC 含纯静音边缘三拍手回归，实测精确 **`+0.200000s / conf=1.000000`**。 |

---

## 三、Wave 2 全仓交付文件清单（共 66 业务/测试文件：56 修改 + 10 新建）

- **`apps/desktop/`（31 文件：27 修改 + 4 新建）**：
  - 新建（4）：`src/shared/wave2Catalog.ts`、`src/renderer/src/components/{KeyframeEditor,MulticamModal,VisualGalleryModal}.tsx`
  - 修改（27）：`package.json`、`src/main/{index,mcpDesktopBridge,mcpServer,modelManager,nativeBridge,updater}.ts`、`src/preload/index.d.ts`、`src/shared/{magicLoopHelpers,mcpBridgeHelpers}.ts`、`src/renderer/src/{App.tsx,styles/theme.css,types/project.ts,types/__tests__/project.test.ts,utils/shortcuts.ts,hooks/useEditorShortcuts.ts}`、`src/renderer/src/components/{InspectorCaptions,InspectorEffects,InspectorPane,MagicShowOverlay,McpAgentsModal,PreviewStagePane,SettingsModal,TimelineCanvas,TimelineToolbarAndHeaders,TopTitleBar,ViewerOverlay}.tsx`
- **`native/` + 根配置（32 文件：26 修改 + 6 新建）**：
  - 新建（6）：`native/core/{include/directcut/keyframes.hpp,src/keyframes.cpp}`、`native/ai/{include/directcut/vision_multicam.hpp,src/vision_multicam.cpp}`、`native/gpu/shaders/fx_post.wgsl`、`native/mcp/src/mcp_tools_v200.cpp`
  - 修改（26）：`package.json`、`native/CMakeLists.txt`、`native/addon/src/addon.cpp`、`native/ai/CMakeLists.txt`、`native/audio/src/audio_mixer.cpp`、`native/cli/src/main.cpp`、`native/core/{CMakeLists.txt,include/directcut/{editor_model,types}.hpp,src/{color_grade,editor_model,room_io}.cpp}`、`native/gpu/{include/directcut/gpu_compositor.hpp,shaders/{composite_layer,composite_layer_hdr16f}.wgsl,src/wgpu_compositor.cpp}`、`native/mcp/{CMakeLists.txt,include/directcut/mcp_engine.hpp,src/{mcp_engine,mcp_internal.hpp,mcp_schemas,mcp_tools_effects_export,mcp_tools_timeline}.cpp}`、`native/media/{include/directcut/text_renderer.hpp,src/{media_exporter,text_renderer}.cpp}`
- **自动化测试脚本（3 文件修改）**：`scripts/{mcp-e2e-selftest,run-community-cases,ui-e2e-selftest}.mjs`

详细架构设计见 [`07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md`](../模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md)；9 大双轨门禁精确真值与 6 张原图审片见 [`19-DirectCut-v2.0.0全栈9大门禁与82工具100%覆盖验收报告.md`](../测试/19-DirectCut-v2.0.0全栈9大门禁与82工具100%覆盖验收报告.md)。
