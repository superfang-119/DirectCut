# Editroom AI 操作特色动画与蜂群演出架构设计（`v1.2.0`）

> **模块定位**：本架构以 1:1 像素级与时序级复刻 `robbietilton/Editroom` 全部 **5 大 AI 操作特色动画子系统**为目标，横跨 C++20 原生引擎（`native/ai`、`native/mcp`、`native/addon`）、Electron 主进程/Preload 异步总线（`apps/desktop/src/main`、`src/preload`）与 React 19 + Canvas 2D / SVG 渲染层（`apps/desktop/src/renderer`），在保证 **HTTP `/mcp` 接口零阻塞** 与 **React 零回灌同步** 的前提下，为本地 `Auto Edit`、`MagicBar`（Tier 1 快路径 & Tier 2 LLM）及外部 MCP Agent（Claude / Codex / ChatGPT / Antigravity）提供统一的可视化协作舞台。

---

## 1. 总体三层异步数据流

```mermaid
flowchart LR
    subgraph Native["C++20 原生层 (native/)"]
        A["McpEngine / AutoEdit"] -->|before/after 快照差值| B["describe_swarm_event_for_tool (5参)"]
        A -->|draft diff| C["build_magic_show_diff → planOps + ghostClips"]
    end

    subgraph Main["Electron 主进程 & Preload (完全异步不阻塞 HTTP)"]
        B --> D["mcpServer.ts / magicOrchestrator.ts"]
        C --> D
        D -->|实时非 draft 调用| E["IPC: mcp:swarm-event (SwarmEvent)"]
        D -->|draft / Magic / AutoEdit 阶段| F["IPC: mcp:magic-stage (MagicStageEvent)"]
        G["IPC: magic:abort"] -->|AbortController + discardDraft| D
    end

    subgraph Renderer["React 19 渲染层 (零第三方动画库 · 60fps RAF)"]
        F --> H["MagicThinkingOverlay (SVG 挖孔暗幕 + Scan + DotField + Ghost + MagicLock)"]
        F --> I["MagicShowOverlay (Swarm 14–64 光标 + 4 大道具 + MagicMarks)"]
        E --> I
        I --> J["Performer (4x 单光标) & AgentPresence (12s 停泊呼吸)"]
        I --> K["TimelineCanvas.magicMarksRef (60Hz 动态画布直绘)"]
        F --> L["顶栏 MagicButton 活态动词流 / Stop + MagicNotePopover"]
    end
```

---

## 2. 原版 Editroom 5 大 AI 动画子系统规格对齐

### 2.1 `MagicThinking`（思考、审片与构思全窗演出）
- **SVG `evenodd` 挖孔暗幕**：全窗覆盖暗幕（暗/灰/琥珀题 `rgba(0,0,0,0.45)`，浅色题 `rgba(0,0,0,0.34)`），通过 `fill-rule="evenodd"` 精确追踪 `[data-magic-anchor="magic-button"]` 并外扩 `3px` 胶囊洞保持按钮唯一高亮；入场 `350ms`、退场 `600ms`。
- **三阶段只进不退状态机**：`looking`（扫媒体库）→ `analyzing`（扫时间轴 + 媒体库 + 预览，支持 `focusAssetId` 优先插队）→ `thinking`（无新事件 `2.5s` 自动推进或 `get_frame` / `plan` 触发）。
- **并发扫描线与四角 L 取景框 (`Scan` + `viewerBrackets`)**：并发数 `min(6, max(1, targets/2 + 1))`、间隔 `>180ms`、首扫延迟 `250ms`；扫掠时长 `random(1.0..1.5) * clamp(w/220, 0.8, 1.6)s`；浅白展开矩形 `rgba(255,255,255,0.07)` + `1.5px` 亮白前沿竖线 `rgba(255,255,255,0.80)` + 外扩 `1.5px` 线宽 `1px` 四角 L 框（媒体卡片臂长 `3px`，预览画布常驻臂长 `6px`）；扫完 `box/bar` `300ms` 淡出，角框延迟 `250ms` 再 `300ms` 淡出；`light` 浅色主题自动切换高对比红橙色扫描线。
- **预览画布三频噪波点阵 (`DotField`)**：压暗底 `rgba(0,0,0,0.22)`，网格 `spacing = max(6, min(w,h)/55)`，三频三角噪波：
  $$\text{noise} = 0.5\sin(1.7a + \sin(1.3b)) + 0.3\sin(2.1b - 0.6a) + 0.2\sin(0.9(a+b))$$
  其中 $a = 4u + 0.6t$、$b = 3.2v - 0.44t$，能量 $n = \min(1, (\text{noise}\cdot 0.5 + 0.5)^{2.6}\cdot 1.2)\cdot 0.65$，圆点半径 `0.35 + level * spacing * 0.16`，颜色为 Agent 色混 `55%` 白并随 `level` 增亮（淡入 `1.2/s`、淡出 `3.0/s`）。
- **时间轴蚂蚁线虚线幽灵草图 (`Ghost`)**：在未来片段精确屏幕矩形（内缩 `1×3px`，圆角 `6px`）错峰 `120ms`（联动音视频对共享 `linkBorn` 同步）在 `700ms` 内渐进描边，采用截断前缀 `[7, 6, ..., rem, rest]` dash 数组确保 0→700ms 描边全程锐利虚线不断裂为实线，蚂蚁线持续流动 `dashOffset = -t * 24`（暗题 `rgba(255,255,255,0.65)`，浅题深炭灰 `rgba(24,24,28,0.82)` `1.75px` + `rgba(18,22,28,0.08)` 淡暗填充）；**交棒 (`handOver()`)** 时暗幕/扫描/点阵 `600ms` 淡出，幽灵槽保留直至对应真实片段在 `landedClipIdsRef` 落地才各自 `300ms` 消散。
- **编辑锁 (`MagicLock`) 与底部取消胶囊**：思考期屏蔽主编辑区误操作（放行 `Esc`、Stop 按钮、思考期 `Space` 播停与 MagicBar 审阅操作）；底部居中 `y = h - 26` 渲染 `140×22px r=11px` `rgba(0,0,0,0.70)` 胶囊 `Press esc to cancel`（`0.6s` 后 `0.4s` 淡入），拦截误触触发 `450ms` `+8%` 弹跳增亮。

### 2.2 `MagicShow`（黄金角蜂群协作演出 + 4 大标志性道具）
- **蜂群光标体系**：`count = clamp(tasks/2.4, 14, 64)` 只黄金角（`0.61803398875`，HSB `s=0.68, b=0.97`）彩色光标从 `magic-button` 喷出（`birth = 2.4 * (i/n)^0.7 ± 0.06s`），沿屏内钳位二次贝塞尔弧线（三次缓动）奔赴真实 DOM/时间轴坐标；`>6` 步长计划自动拉伸至 `targetLength = 7.0s`，`<=6` 步轻量操作不强拉。
- **精准 7 顶点矢量指针与标签胶囊**：`18×24px` 7 顶点轮廓 `[(2,2),(2,18.5),(6.2,14.6),(9.1,21),(11.6,19.9),(8.8,13.6),(14.4,13.6)]`（锚点 `(2,2)`，Agent 色填充 + `1.3px` 白描边 + `2.5px` 阴影）；诞生 `120ms` `scale 0.45→1`，拖拽按下态 `pressed` 缩放 `0.88×`；标签胶囊 `h=16px r=4px`（光标色混 `18%` 黑 + `10px semibold` 白字）偏移 `(+10, +26)` 实时显示动词与打字机进度。
- **4 大标志性演出道具**：
  1. **拖曳缩略图幽灵卡 (`ghost`)**：`place` 时从 `[data-magic-asset-id]` 抓起真实媒体缩略图（`1.5px` 光标色边框、`r=4px`、`opacity 0.9`），平滑变形插值至时间轴目标片段矩形落地；
  2. **检查器堆叠调色卡 (`Card` + 高不透明度 `backdrop`)**：批量调色时在 `[data-magic-anchor="inspector"]` 上方铺设 `0.97` 不透明度遮罩（外扩 `1px` 完整盖住 `SEQUENCE` 标题行，暗题 `rgba(14,14,15,0.97)`、浅题 `rgba(244,244,242,0.97)`，零透底重影）并标示 `Color N clips`，最多 `4` 张 `96px` 高 `GRADE` 卡从右侧 `+40px` `160ms` 滑入堆叠（`Look` 芯片 + `Exposure/Contrast/Saturation` 3 滑轨），多光标同步推拉滑钮后整卡 `160ms` 缩至 `0.3×` 飞向对应时间轴片段中心；
  3. **切口模拟右键转场菜单 (`menu`)**：在切口正上方弹出 `116×70px r=7px` 菜单（`Dissolve`/`Dip to Black`/`Wipe`，`scale 0.85→1`），光标滑入点亮 Agent 彩色选中条；
  4. **预览快闪选镜 (`flashViewer`)**：镜头排布期首帧 `700ms` 后每 `300ms` 轮播已落位片段 `sourceStart + dur * 0.6` 画面。
- **时间轴实时 `MagicMarks` 与收尾 Fit**：通过 `magicMarksRef` 零重渲染直驱 `TimelineCanvas` 动态画布绘制白选框、左右裁剪发光竖边、音量电平亮线、淡入淡出角柄高亮、带两端 `6px` 圆点的吸附竖线与 `1.5px` 纯白剃刀切割线；收尾期通过 `fitTimelineAnimated` 平滑缩放适配全片时长。

### 2.3 `Performer` + `AgentPresence`（外部实时 MCP 单光标与 12s 呼吸停泊）
- **品牌色映射（C++/TS 严格同源 `agent_color_hex`）**：Claude `#D97757`、Codex / ChatGPT `#10A37F`、Antigravity `#4EA1FF`、Magic `#F59E0B`、其余客户名按 64-bit FNV-1a 哈希映射到黄金角 HSB 色盘。
- **迅捷表演与停泊接力**：非 draft 实时 MCP 调用触发 `4.0×` 速单光标 `Performer`，从该 Agent 上次停泊坐标无缝起飞（无则从 `magic-button` 出发），用户任意点击/按键立调 `fastForward()`；动作完成后原地按 `bob = sin(t * 2.2 + hash % 7) * 2px` 轻柔呼吸停泊 `12.0s` 后 `500ms` 淡出，`12s` 内再次调用由 `take(agent)` 原地接力。

### 2.4 顶栏活态动词流、`Stop` 切换与 `MagicNotePopover`
- 顶栏 `Magic AI` 按钮左侧设 `.magic-activity-stream`（空闲 `max-width: 0` 零占位，工作态平滑展开至 `max-width: 156px` 省略截断，`200ms` 淡入淡出自然语言动词），并在 `<=1520px` 挂载 `.magic-working` 自动将 `.gpu-badge` 折叠为紧凑胶囊，保障 `1440×900` 顶栏 `Open`/`Save` 按钮（`flex-shrink: 0`）永不截断。
- 按钮内部锁宽防抖：运行中展示旋转微 spinner + 执行者名，悬停 `120ms` 切换红点 `Stop`（点击或 `Esc` 触发 `abortMagic()` 中止 LLM `AbortController` 并安全丢弃草稿）。
- 演出结束 `350ms` 后在 `magic-button` 正下方弹出 `340px` 宽 `MagicNotePopover`（Agent 色点、摘要、模型/来源明细、`Undo`、`Done`，且放行 `Space` 播停验收不关弹窗）。

### 2.5 减弱动效与开关降级
- 关闭设置中 `Magic Show & Agent Presence` 开关或系统启用 `prefers-reduced-motion: reduce` 时，跳过全窗视觉演出直接无缝落定终态工程，仅保留顶栏状态与完成气泡。

---

## 3. C++20 / N-API / Main / Preload 异步事件契约

| 层级与文件 | 核心实现与边界守卫 |
|---|---|
| `native/ai/include/openeditroom/magic_fastpath.hpp` & `src/magic_fastpath.cpp` | 保留旧 3 参 `describe_swarm_event_for_tool` 重载向后兼容，新增 5 参 `(client, tool, args, before, after)` 快照差值引擎，精确计算 17 类 `actionKind`、`targetClipIds`、`targetAssetId`、`targetTrack`、`fromTime`/`toTime`/`duration`、`transitionKind`、`gradeDelta`、`typedText`、`gainDb`、`fadeSec`、`activityText`、`color`、`phase`；新增 `build_magic_show_diff(base, cur)` 统一产出 `planOps`（含 split `blade` 识别）与 `ghostClips` |
| `native/mcp/include/openeditroom/mcp_engine.hpp` & `src/mcp_engine.cpp` | 新增 `snapshot_draft_project(token)`；增强 `compute_draft_diff_locked` 返回 `planOps`、`ghostClips`、`baseRoomJson`、`finalRoomJson` |
| `native/addon/src/addon.cpp` | `McpDispatch` 前后捕获 live/draft 快照注入 5 参描述器，并在 `draft_session(action:"commit")` 前预捕获 `committedShowDiffJson`；`AutoEditNative` 与 `CommitDraftNative` 返回完整 `baseRoomJson`/`finalRoomJson`/`showOps`/`ghostClips`/`summary` |
| `apps/desktop/src/preload/index.d.ts` & `src/preload/index.ts` | 导出统一共享类型 `SwarmEvent`（富字段）、`MagicGhostClip`、`MagicShowOp`、`MagicShowPlan`、`MagicStageEvent`，暴露 `onMagicStage(cb)` 与 `abortMagic()` |
| `apps/desktop/src/main/mcpServer.ts`、`magicOrchestrator.ts`、`index.ts` | **1) 零阻塞异步推送**：HTTP `/mcp` 响应立返，动画事件纯异步发往 Renderer；**2) 身份零丢失**：去掉 `sessionId` 查找的 `!draftToken` 限制并维护 `draftOwners` 映射表，确保 `?draft=` 全程保留真实客户端名与品牌色；**3) Draft 严格隔离**：`draftToken` 非空或 `tool === 'draft_session'` 时禁止泄漏到 `onSwarmEvent`，仅经 `onMagicStage` 驱动 `MagicThinking`/`MagicShow`；**4) 延迟终态落盘**：`commit` 含非空 `showPlan` 时设 `deferredMutationToShow = true`，不抢先发 `onProjectMutated`，改由前端蜂群演出完毕在 `onShowComplete` 无缝落定 `showPlan.finalRoomJson` |

---

## 4. Renderer 五大组件、6 语种与防回灌守卫

- **核心文件**：`types/magicAnim.ts`、`components/MagicThinkingOverlay.tsx`、`components/MagicShowOverlay.tsx`（`SwarmOverlay.tsx` 兼容薄包装）、`components/MagicNotePopover.tsx`、`components/TimelineCanvas.tsx`（`forwardRef` 坐标句柄 + 60Hz `magicMarksRef`）、`components/MagicBar.tsx`、`App.tsx`、`styles/theme.css`、`i18n.ts` / `i18nExtra.ts`。
- **双保险孤立光标清理**：`MagicShowOverlay` 在 `onSwarmEvent` 入口再次过滤 `ev.draft || ev.tool === 'draft_session'`，启动 `activeShowPlan` 时清理同 Agent / 兜底 `"Agent"` / Magic 的 `performerQueuesRef`、`presenceMapRef`、`performerMenusRef` 与 `performerCardsRef`，并用 `plan.id` 去重防双播。
- **防回灌单调守卫铁律**：演出全过程、`handleShowComplete` 与 `handleAbortMagic` 落定 `finalRoomJson` 时，严格维持 `syncedSeqRef.current = localSyncSeqRef.current`（绝不递增 `localSyncSeqRef`），杜绝演出态把滞后快照倒灌回 C++ `McpEngine`。
- **完整国际化与多主题**：12 组新增动画文案与开关完整覆盖 `en / zh-CN / ja / fr / de / ko` 6 语种；严格层级顺序（`z-index: 92/94/95/96/97/98`）与 `dark / grey / amber / light / system` 5 主题对比度适配。
