# DirectCut 项目级工程与验收铁律（Workspace Rules）

凡在本仓库（**`DirectCut`**，原 OpenEditroom，远端仓库 `https://github.com/superfang-119/DirectCut`）进行任何功能开发、Bug 修复、渲染/音频修改或桌面端改版，必须严格遵守以下交付门禁：

## 1. 强制双轨自测门禁（缺一不可，提交前必跑）
每次开发或修改完功能后，**必须在本地真机通过以下全套自测后方可提交与汇报完成**：
1. **C++20 原生自测**（改动 `native/` 时必跑）：
   - 串行编译 CLI（`directcut-cli.exe`）与 Node-API 插件（`directcut_core.node`）（`-j 4`，绝不并行跑两个 MSBuild；若 `directcut_core.node` 被用户桌面窗口锁定，用 NTFS 热改名替换，**严禁强杀用户已打开的桌面窗口**）；
   - 运行 `pnpm selftest`（`directcut-cli.exe --selftest`），要求 **0 failed (`SELFTEST OK`)**；涉及色彩/编解码或 4K60+ 性能改动时同步运行 `pnpm format-check`（色卡与 H.264/HEVC 16:9 & 9:16 + 10-bit HLG/PQ 往返）与 `pnpm bench`（4K60+ WGSL 合成、双槽 Staging Ring 与倒放基准）。
2. **前端单测、类型检查与构建**（改动 `apps/desktop/` 时必跑）：
   - 运行 `pnpm test:unit && pnpm typecheck && pnpm build`（`@directcut/desktop`）零错误通过；改动图标或发版流程时同步运行 `node scripts/make-icon.mjs --check` 与 `pnpm release:dry-run`。
3. **真实 HTTP MCP 与 CDP 点击级 UI 端到端自测（每次功能开发完毕强制必跑！）**：
   - 常规功能变动：运行 **`pnpm test:mcp`**（自动拉起隔离的最新版 DirectCut Electron 实例，经真实 Streamable HTTP JSON-RPC 2.0 端点校验 **83/83 全软件 MCP 工具**，并强制通过 `MCP.100pct_all_83_tools_called_and_passed` [`called=83/83 missing=none`]、`.room` 与 `.dcut` 双向无损往返、0ms 高频同步竞态、三合一示波器与 64-bin PMF、18 WGSL FX/16 转场/14 Look/19 字幕模板/12 专业文字动效/贝塞尔关键帧/FlexCrop/Auto-Reframe/避脸追踪/多机位同步切机位、FFmpeg 9.1 `libavfilter`/`libass`/`alimiter`、脚本与文字双轨剪辑、导出 QA、拼图看帧、版本快照、Draft 沙箱、原子回滚、FCPXML/WAV 导出与 DNS Rebinding / SSRF / 双头软断连安全门禁，结束后自动销毁临时测试进程）。
   - 涉及视频编码/渲染管线/导出格式变更：运行 **`pnpm test:mcp:full`**（额外验证 `h264_nvenc` 720p MP4、`9:16` 竖屏 Reframe 安全区自动换行、ProRes 422 HQ 与 10-bit HEVC HLG 导出），并对关键 `get_frame` / 导出抽帧进行目视核验。
   - 涉及桌面界面布局、弹窗或交互路径改动：运行 **`pnpm test:ui`**（纯 Node 22 零依赖真实 Electron CDP 点击级 UI 自动化，验证 0 exceptions / 0 console errors 与预览/时间轴真实像素渲染）。

## 2. 100% AI 可控、`.room` 兼容与回归沉淀原则
- **新增任何用户可见功能或编辑能力**，必须同步评估并暴露至 MCP 协议（`native/mcp/`），并在 `scripts/mcp-e2e-selftest.mjs` 与 `directcut-cli --selftest` 中补充对应自动化回归断言，确保软件始终保持 100% 全功能可由智能体控制。
- **工程格式与环境变量向后兼容**：必须 100% 保持对 `.room` 工程格式的双向无损兼容，同时支持 `.dcut` 专属后缀；新增环境变量统一以 `DIRECTCUT_*` 为主并按需向下兼容 `OPENEDITROOM_*`。
- 涉及 React 桌面状态与 C++ 原生引擎同步时，坚守 `localSyncSeqRef / syncedSeqRef` 单调版本守卫，禁止把滞后的 Renderer 快照倒灌回 `McpEngine`。

## 3. 文档分类与原子推送规范
- 项目文档严格按 `docs/{需求,计划,模块设计,测试,总结,培训}/` 分类归档并同步维护对应 `INDEX.md`。
- 每完成一个子任务并通过全部自测后，立即原子提交并推送至 `origin/main`（Windows 环境下如遇 GitHub CLI 凭据路径含空格，使用 `-c "credential.https://github.com.helper=" -c 'credential.https://github.com.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential'`）。
