# Phase 4 — Magic AI 编排与全窗透明光标蜂群演出任务书

> **阶段定位**：在 Phase 0–3 工业级音视频核心与 v0.4.0 56 项全软件 MCP 控制面基础上，构建软件内嵌的 **Magic AI 导演工作台**（中文 IME 友好 `@` 提及指挥栏 + 10 大零延迟确定性快路径 + 本地 Ollama / LM Studio / OpenAI-Compatible 工具编排 + `?draft=<token>` 语义 Diff 审查 + 全窗透明蜂群光标演出），让软件内 AI 与外部 MCP 智能体实现实时可视化协同剪辑。

## 原子任务分解（每完成一项即实测提交推送 Git）

### 4.1 C++20 Magic 确定性快路径、提及解析与沙箱桥接
- [x] 新增 `native/ai/include/openeditroom/magic_fastpath.hpp` 与 `native/ai/src/magic_fastpath.cpp`：
  - 支持 `@playhead`、`@selected`、`@marker:<name>`、`@clip:<name>`、`@track:<name>`、`@media:<name>` 提及上下文解析；
  - 覆盖 11 组纯确定性中英文零延迟快路径（加载示例/建工程、自动卡点混剪、撤销重做、去黑隙、8 款 Look 与调色/复位、批量转场、变速/倒放/定格、绿蓝幕抠像/圆角蒙版、人声隔离/音频自动闪避、加标题/字幕/标记/切分、测响度/直方图/导出 FCPXML/主题切换），直接编译为标准 MCP 工具调用序列；
  - 新增 `describe_swarm_event_for_tool` 蜂群锚区与标签转换器（含 UTF-8 安全中文截断）；
- [x] 在 `native/addon/src/addon.cpp` 暴露 `openDraft`、`computeDraftDiff`、`commitDraft`、`discardDraft`、`planMagicFastPath`、`describeSwarmEvent` 与 `mcpDispatch().swarmEventJson`；
- [x] 扩充 `openeditroom-cli --selftest` 覆盖全部确定性快路径与沙箱生命周期（**104/104 全绿**）。

### 4.2 统一 Magic AI 编排网关与实时 MCP 蜂群事件广播
- [x] 新增 `apps/desktop/src/main/magicOrchestrator.ts`：
  - Tier 1：C++ 确定性快路径（实测 `0.21 ms`，零 Token，离线直出）；
  - Tier 2：统一 OpenAI-Compatible Tool Calling 循环（原生自动探测本地 **Ollama** `127.0.0.1:11434`、**LM Studio** `127.0.0.1:1234` 与任意自定义 OpenAI-Compatible API），自动装载 MCP 工具 Schema，在 `?draft=<token>` 隔离沙箱内多轮执行并实时发射蜂群演出事件；
  - 配置持久化至 `userData/magic-config.json`（不落入 Git）；
- [x] 升级 `apps/desktop/src/main/mcpServer.ts`：任何外部智能体（Antigravity / Claude Code / Codex / Claude Desktop）调用 56 个 MCP 工具时，同样实时向桌面主窗广播 `mcp:swarm-event` 蜂群演出事件。

### 4.3 中文 IME 友好 `@` 提及指挥栏（`MagicBar`）+ 全窗蜂群光标层（`SwarmOverlay`）
- [x] 新增 `apps/desktop/src/renderer/src/components/MagicBar.tsx`：
  - `Ctrl+K` 快捷键唤起/收起，严格保护中文输入法 `compositionstart` / `compositionend` 组合态；
  - `@` 触发实时动态补全弹层（播放头、选中片段、素材、时间轴片段、轨道、标记）；
  - 沙箱试剪语义 Diff 审阅卡片（一键 **Apply** / **Discard**）与一键模型配置面板（自动拉取本地 Ollama/LM Studio 模型）；
  - 对话记录持久化进 `project.magicHistory`；
- [x] 新增 `apps/desktop/src/renderer/src/components/SwarmOverlay.tsx`：
  - 全窗 `pointer-events: none` 透明演出层，支持多智能体彩色署名光标（`Magic AI` / `Claude` / `Codex` / `Antigravity`）、贝塞尔平滑轨迹、目标锚点脉冲波纹与动作胶囊标签，并可一键开关。

### 4.4 全量验收、实测复盘与索引同步
- [x] `openeditroom-cli --selftest` 全绿通过（实测 **104/104**）；
- [x] 前端 `typecheck` & `electron-vite build` 零错通过；
- [x] 真机端到端演练 Magic 快路径 + Draft Diff + 蜂群事件全链路；
- [x] 落盘 `docs/总结/05-Phase4-Magic编排与蜂群光标实测复盘.md` 并更新全部 `INDEX.md`。
