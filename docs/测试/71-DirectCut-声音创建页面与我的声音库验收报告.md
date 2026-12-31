# 71 - DirectCut 声音创建页面与我的声音库验收报告

- 版本：`v2.12.0`（功能工作区改动，未提交、未推送）
- 测试日期：2026-12-26（本机 Asia/Shanghai）
- 测试环境：Windows 11 + Git Bash，真实 Electron CDP 点击级自动化（Node 22），本机已安装外部引擎 VoxCPM2 与 IndexTTS 2.5（模型目录通过测试进程环境变量传入，不写入源码与提交脚本）
- 关联设计文档：[23-DirectCut-v2.5.0-本地配音与声纹工坊架构设计.md](../模块设计/23-DirectCut-v2.5.0-本地配音与声纹工坊架构设计.md) 第 5 节

## 1. 交付内容

1. **新增一级「声音」创建页**（`ShellStageId='voice'`，`stage-voice`，中文「声音」/ 英文 `Voice`，快捷键 `Ctrl+8`，默认子模式 `mode-voice-create`）：
   - 保留原音乐入口：`stage-music` 标签改为「音乐 / Music」，快捷键仍为 `Ctrl+7`，音乐工坊视图不变。
   - 上下文标签提供「创建声音」（`mode-voice-create`）与「配音工坊」（`mode-voice`）。原配音工坊 `VoiceStudioView` 继续由 `AssetsStage` 渲染，`getNavigationStage` 将 `mode-voice` 映射到 `voice` 导航高亮，旧命令与路径不破坏。
   - 仅剪辑模式（`editOnlyMode`）下隐藏 `voice` 入口并屏蔽 `Ctrl+8`，不触发语音引擎探测。
2. **四种创建模式**（`VoiceCreatorStage.tsx` + 纯函数模型 `src/shared/voiceCreatorModel.ts`）：
   - 文字提声线（`design` → VoxCPM2 `design_voice`）；
   - 高保真克隆（`clone` → `clone_voice`，强制参考 WAV 与参考原文成对填写）；
   - 情感演绎（`indextts` → `synthesize_line(engine='indextts')`，支持继承 / 情绪音频 / 8 维情绪向量限幅 / 文本情绪与时长系数）；
   - 组合创建（`combo` → `synthesize_line(engine='voxcpm2_indextts')`）。
3. **「我的声音库」与剧集圣经同源**：
   - 持久化于固定剧集圣经 `voice-library` 的 `characters[].voiceProfile`；扩展创作参数与试听 WAV 路径保存在 `voiceProfile.emoPresets.creator`，与 MCP `manage_series_bible` 读写同一文件。
   - 支持试听、载入回草稿（重新试听后才允许覆盖保存）、跨视图重挂载保留、新建目标圣经与绑定已有目标圣经（`bind_bible_voice`）、移除条目但保留磁盘 WAV 文件。
   - 保存按钮带 `previewFresh` 参数新鲜度门禁：草稿在试听成功后发生任何修改即禁用保存并提示重新试听。
4. **应用到分镜镜头与送入时间线**：
   - 页面直接读取 `get_studio_state` 的原生分镜并合并 `studio.shots`，支持手动刷新镜头列表。
   - 修复 `mcpDesktopBridge.ts` 的 `synthesize_line` 镜头绑定：原先向 `update_shot` 顶层传 `audioPath`（未传 `patch` 且字段不存在），现改为 `update_shot(patch: { dialogue, speaker })` + `import_asset(kind='audio')` + `bind_shot_refs`（替换旧 `role='audio'` 引用并保留其他参考），返回 `boundToStudioSlot` 与 `audioAssetId`；顺带修复 `batch_synthesize_shots` 读取 `data.project.shots` 路径。
   - 桌面预览提供「送入时间线」按钮，复用 App 的 `importAudioToTimeline`。
5. **通用体验与合规**：
   - 所有提示词与名称输入复用 `PromptTextInput` / `PromptTextarea`，自带非空清空按钮与右键粘贴菜单；引擎目录内嵌配置面板写入隔离/指定配置文件。
   - 全部 UI 文案走 `i18nStudio.ts` 中英双词典；默认草稿文案按语言本地化（英文界面默认草稿零中文），主按钮前景使用主题变量 `--on-text`，复选框横向对齐。
   - 零捆绑 Python 环境与模型权重，源码无硬编码本机盘符路径，未新增 MCP 工具（保持 148 工具）。

## 2. 门禁与自测结果

| 门禁 | 结果 | 实测摘要 |
|---|---|---|
| SSOT 严格一致性 | PASS | `codegen-mcp-schema.mjs --check --strict-cpp`：`total=148 v2.12.0 sha256=5a47ee903cbc`，C++ `148/148` |
| Studio i18n 静态门禁 | PASS | 扫描 75 个文件：硬编码中文 0、功能 emoji 0 |
| `data-testid` 冲突门禁 | PASS | 扫描 182 个文件、1179 个静态 testid，冲突 0 |
| 前端类型检查与构建 | PASS | `typecheck`（node + web）零错误；`build` 成功 |
| 前端单元测试 | PASS | **243/243**（70 suites），其中新增 `voiceCreatorModel.test.ts` 6 项（含英文默认草稿零 CJK） |
| C++ 原生自测 | PASS | `directcut-cli --selftest`：**353 passed, 0 failed (`SELFTEST OK`)**（本轮未改 C++，复用现有二进制复核） |
| Studio 底层自测 | PASS | `studio:selftest`：**62/62 passed, 0 failed** |
| MCP 探活 | PASS | `mcp:check`：**148 tools, 5 groups, 9 resources, 14 aliases** |
| 全量 HTTP MCP E2E | PASS | `mcp-e2e-selftest.mjs --full`：**128 passed, 0 failed (42.49s)**，`called=148/148 missing=none` |
| 图标与发版干跑 | PASS | `make-icon.mjs --check` 通过；`release:dry-run` 输出 `DRY-RUN OK (v2.12.0)`、`forbidden=0` |
| **声音创建页专项 M35（真实模型）** | **PASS** | 单独运行 `--voice-creator-only`：**1/1 通过（55.71s）**；在完整 UI 套件内亦 **PASS** |

### 2.1 M35 真模型实跑覆盖明细（CDP 真实鼠标点击 + 键盘事件）

测试通过 `UI_TEST_VOXCPM2_DIR` / `UI_TEST_INDEXTTS_DIR` 接收外部引擎目录，并在独立隔离实例中把配置写入临时 `tela.json`（不读写宿主 `tela.json`）：

- **导航与快捷键**：`stage-voice` 打开 `view-voice-creator`；左侧「声音」「音乐」标签与两个上下文标签正确；`Ctrl+7` 进入音乐工坊、`Ctrl+8` 返回声音创建页；点击 `mode-voice` 打开旧配音工坊且 `stage-voice` 保持高亮。
- **布局与对比度**：`1280×800` 下文档与 `.vc-page` 横向溢出均为 `0`；完整 UI 的 M12 包含 `voice` 页零溢出断言并通过。
- **清空与校验**：点击 `voice-creator-desc-clear` 真实清空描述框；克隆模式缺失参考与原文时点击生成显示校验错误提示。
- **真实引擎状态**：隔离配置写入后 `status` 返回 `voxcpm2Ready=true`、`indexttsReady=true`，状态胶囊显示「双引擎就绪」。
- **真实 VoxCPM2 捏声与入库**：真实执行 `design_voice` 生成 48kHz WAV，`<audio>` 加载 data URL（完整套件内三次实测 base64 长度分别为 `1,163,902` / `1,339,838` / `1,384,518` 字节）；点击保存后通过 `manage_series_bible(action='get', bibleId='voice-library')` 从后端核实角色、`speakerRefAudio` 与 `emoPresets.creator.previewWavPath` 均已落盘且 WAV 文件真实存在于磁盘。
- **跨视图持久化与回读**：切换到 `mode-voice` 再切回 `mode-voice-create` 强制重挂载后，声音库卡片仍在；点击「载入编辑」名称正确回填表单。
- **绑定目标圣经**：页面内新建目标圣经并点击绑定，`manage_series_bible get` 验证目标圣经包含同名角色且带 `voiceProfile.speakerRefAudio`。
- **真实 IndexTTS 上镜头**：原生 `add_shot` 创建镜头后刷新下拉并选中，点击「合成并写入镜头」真实执行 IndexTTS 合成；后端 `get_studio_state` 核实该镜头 `dialogue` 已更新为镜头台词、`refs` 含 `role === 'audio'` 引用且对应音频资产 `filePath` 文件存在。
- **删除保留文件**：点击卡片「移除」后声音库为空、后端角色数为 `0`，磁盘 WAV 文件仍存在。
- **运行期零错误**：专项实例 `Runtime.exceptionThrown` 与 `console.error` 计数均为 `0`。
- **截图目视复核**：`outputs/voice_creator_m35.png`（1280×800 原图）确认左侧导航高亮、双上下文标签、我的声音卡片、提示词清空按钮、横向复选框和底部「已合成声音并写入所选镜头」提示均正常显示、无乱码叠影。

## 3. 完整 UI 套件实测结果（如实记录）

- 完整命令：`UI_TEST_VOXCPM2_DIR=... UI_TEST_INDEXTTS_DIR=... node scripts/ui-e2e-selftest.mjs`（Node 22 运行器）。
- 第一次完整运行（修复前）：`52 passed, 6 failed`，暴露并随后修复了 3 项本次新功能引起的回归：
  1. **M08**：英文界面下草稿默认中文示例文案残留 → 已改为 `createDefaultVoiceDraft(locale)` 本地化默认值并随界面语言同步未改动的默认值；复跑 `enLeaks=0` PASS。
  2. **M09**：amber 主题下主按钮硬编码白字对比度 `1.98` → 已改用主题变量 `var(--on-text)`；复跑四主题全部 PASS。
  3. **M21**：测试仍在 `stage-music` 下寻找 `mode-voice` → 已更新测试从新的 `stage-voice` 导航进入原配音工坊，保留原有控件/标签/零溢出/设置卡片全部断言；复跑 PASS。
- 最终完整运行结果：**`55 passed, 3 failed (350.50s)`**。
  - **通过的本次相关与全链路门禁**：`UI.01–UI.23`、`M01–M14`（含 M08/M09/M10 仅剪辑模式仅 3 页且 105 工具 / M12 含 voice 页零溢出）、`M16–M32`、`M35`（含真 VoxCPM2 与真 IndexTTS）以及 `UI.11`（`exceptions=0 consoleErrors=0`）。
  - **剩余 3 项非本功能失败（未放宽断言）**：
    - **M33**（提示词右键粘贴）：日志显示 `copyText` 返回 `written=true`，紧接着 `window.directStudio.readText()` 返回空字符串（`clipboard:""`），导致粘贴断言未拿到剪贴板文本；清空按钮、`clearUndo`、`menu=true`、mention 原子删除均通过，`errors=0/0`。
    - **M34**（画布剪贴板图片）：内部 `Ctrl+V` 已通过（`internalCtrlV=true`），失败在系统位图读取 `nativeBitmap=false (ready=READY:0x0 bridgePng=false)`，即本机系统剪贴板返回 `0×0` 位图。
    - **M15**（画布 React Flow 交互与视口）：夹具节点部分处于视口外（`renderedWidth=0`），出现既有 `fitAll=false / fitSelection=false` 与部分选择状态为空（`active: "BODY"`），与 v2.12.0 基线记录的画布交互稳定性波动一致。
  - 结论：声音创建页功能自身在专项与完整套件中 **100% 通过**；完整 UI 套件因当前宿主系统剪贴板读取异常（文本与位图均为空）及既有 M15 波动未能达到全绿，不宣称全套通过。后续在本机剪贴板恢复可读后重跑 `pnpm test:ui` 即可复核这 3 项。

## 4. 合规检查

- 未提交、未推送 Git（用户本轮未要求提交）。
- 未修改 C++ 源码与 MCP SSOT，工具数保持 `148`。
- 源码与提交测试脚本中零硬编码模型盘符路径（引擎路径仅经环境变量或页面配置输入传入），零捆绑模型权重与 `tela.exe`。
