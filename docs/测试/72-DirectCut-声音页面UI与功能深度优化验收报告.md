# 72 - DirectCut 声音页面 UI 与功能深度优化验收报告

- 版本：`v2.12.0`（基于 71 号声音创建页继续做深度优化；工作区改动，未提交、未推送）
- 测试日期：2026-12-26（本机 Asia/Shanghai）
- 测试环境：Windows 11 + Git Bash，隔离 Electron CDP 点击级自动化（Node 22），真实外部 VoxCPM2 与 IndexTTS 2.5 引擎（目录通过测试环境变量注入）
- 关联文档：
  - [71-DirectCut-声音创建页面与我的声音库验收报告.md](71-DirectCut-声音创建页面与我的声音库验收报告.md)
  - [23-DirectCut-v2.5.0-本地配音与声纹工坊架构设计.md](../模块设计/23-DirectCut-v2.5.0-本地配音与声纹工坊架构设计.md) 第 5.5 节

## 1. 优化动机

71 号版本已实现四模式创建与声音库，但实测仍存在以下体验短板：

1. 预览播放器位于左侧长表单底部，1280×800 首屏看不到播放器，点完“生成试听”需要滚屏找声音。
2. 参数表单与右侧四张堆叠卡片过长，试听、批量配音与圣经绑定入口分散。
3. 每次试听覆盖上一次结果，无法做 A/B 候选对比，也无法只给已有声音即时试不同空间混响（原逻辑需重跑 TTS）。
4. 声音库没有搜索、筛选、另存副本和删除防误触；修改已有声音后缺少明确的覆盖/新建语义。
5. 镜头配音只支持逐个点选单镜头；参考音频在克隆/演绎前无法预先做质量体检；显存释放要跳出页面去设置里找。

## 2. 本轮深度优化内容

### 2.1 DAW 式固定底部试听台（`voice-audition-dock`）

- `.vc-page` 改为纵向 flex 满高布局，中部 `.vc-scroll-body` 独立滚动，底部试听台 `flex-shrink: 0` **始终钉在视口底部**：1280×800 首屏与任意滚动位置均可见、可点。
- **真实 WAV 波形**：新增纯函数 `computeWavPeaks`（`voiceCreatorModel.ts`），解析 RIFF `fmt ` / `data` 块（PCM16 16/24/32-bit 与 IEEE float32），输出 96 桶归一化峰值；播放时按 `timeupdate` 染成主题强调色，点击波形按比例跳转播放位置，支持左右方向键 5% 微调。
- **走带控制**：自定义播放/暂停键、原生 `<audio controls>` 紧凑条、倍速循环（`1x → 1.25x → 1.5x → 0.75x`）、自动播放开关。
- **即时混响试听（免重跑模型）**：试听台一键切换 `none` / `room_045s` / `stage_pa_15s`，调用既有 `manage_voice_studio(action='apply_scene_reverb')` 用 FFmpeg 对已生成母带派生空间效果，并按 `wavPath + preset` 缓存结果；派生混响仅用于播放器，`lastOutcome` 与入库参考仍保持干净母带（切回“无混响”直接恢复原音频 data URL）。
- **文件操作**：一键复制 WAV 路径（toast 提示）、调用 `directStudio.openPath` 在系统资源管理器中定位 WAV 文件。

### 2.2 会话候选 Takes 与 A/B 对比闭环

- 每次成功试听自动追加 `VoiceTake` 快照（含 `draftSnapshot`、`draftSignature`、`outcome`、`wavPath`、`createdAt`，上限 16 条、同路径去重）。
- 试听台「候选试听」下拉可在候选间快速切换试听；若当前表单参数与选中候选不一致，「套用该试听参数」按钮可用，一键恢复该候选的精确生成参数并使保存立即可用。
- `previewFresh` 机制升级为“参数 ↔ 音频配对”不变式：
  - 新预览：`previewSignature = JSON.stringify(draftAtStart)`，生成过程中用户继续改参数也不会误判为新鲜。
  - 切换候选：配对到该候选快照的签名。
  - 载入声音库卡片：恢复已保存草稿与对应试听 WAV 的配对，未改参数即可直接重新保存；改动任意参数立即要求重新试听。
  - 卡片“载入试听”与“镜头配音”不再破坏或劫持当前可保存的配对（卡片试听只切播放器并禁用保存；镜头配音成功后保持主试听台不动）。

### 2.3 声音创作工具箱

- **6 套声线预设**（`VOICE_STYLE_PRESETS`）：电影旁白女声、磁性纪录男声、元气少女音、新闻主播、冷峻反派、温柔睡前故事；中英描述与试听台词分开提供，英文界面零 CJK（单测覆盖）。
- **12 个音色标签**（`VOICE_DESCRIPTOR_TAGS`）：清透、磁性、温柔治愈、微沙哑颗粒、气声亲密、低沉厚重、少年感、成熟御姐、播音腔、纪录片旁白、语速从容、戏剧张力；一键追加并自动去重，按当前语言选中文或英文词组。
- **高级参数折叠面板**（`voice-advanced-details`）：收纳目标声部、空间混响、多音字文本、情绪模式、6 组防抽泣限幅情绪快选（`EMOTION_VECTOR_PRESETS`）、时长系数滑杆（带实时数值）与情绪向量网格（2 列紧凑排布）及母带开关。情绪向量/音频/文本/预设均可完整回填。
- **`Ctrl+Enter` 快捷试听**：焦点在输入框或文本域内也可触发（绕过全局输入框快捷键拦截，监听组件根节点 React `onKeyDown` 并检查 `isComposing`）。按钮旁显示快捷键提示与忙时实时秒表。

### 2.4 参考音频离线 QC 与显存生命周期管理

- **参考音质预检**：参考路径旁新增「检测参考音质」，调用 `analyze_voice_qc` 纯本地解析参考 WAV，展示 verdict 徽章、时长、中位 F0、发声占比与最多 2 条改进建议；不加载模型、不占显存；修改参考路径自动清空旧报告。
- **引擎双徽章与释放显存**：顶部拆分显示 VoxCPM2 与 IndexTTS 各自的就绪圆点与 Worker「常驻中 / 未加载」状态；新增「释放显存」按钮调用 `unload(engine='all')` 并刷新状态。配置面板新增 `auto_unload_vram` 自动释放开关（`VoiceStudioManager.configure` 原生支持）。
- 错误提示改为可关闭卡片，附「展开引擎配置」直达按钮；配置折叠面板支持原生展开状态并在需要时程序化展开滚动到位。

### 2.5 右侧三分页工作区与批量镜头配音

右侧合并为「声音库 / 应用到镜头 / 绑定圣经」三个互斥标签页（`role="tablist"`），消除四卡片堆叠长滚动：

- **声音库标签页**：
  - 搜索框（`PromptTextInput`，自带清空按钮）+ 模式筛选下拉 + 默认顺序/名称排序下拉；无匹配结果独立显示 `voice-library-no-match` 与一键恢复按钮（不混淆真空的 `voice-library-empty`）。
  - 卡片展示引擎徽章、基频 F0、语言标签；正在编辑某声音时显示编辑语义说明条与「另存为新副本」按钮（`upsertVoiceCharacter(..., { saveAsNew: true })` 强制分配新 ID）。
  - 「移除」改为**两步确认**：首次点击进入 3.5 秒确认态（按钮文案变“确认移除？”、`data-confirm="1"`），再次点击才真正删除圣经角色条目；磁盘 WAV 保留。
- **应用到镜头标签页**：
  - 分段切换「单镜头 / 批量配音」。批量模式支持「仅显示有台词镜头」过滤、全选当前、清空选择、逐镜头复选框；首次进入批量模式自动勾选有台词镜头。
  - 批量执行采用**单并发串行队列**调用已修复的 `synthesize_line`（`shot_id` + `bind_to_shot: true`），保护单卡 GPU 显存；提供真实 `done / total / failed` 计数、进度条、逐镜头状态行（等待/合成中/完成/失败及失败原因 `title`）与「取消剩余批次」协作式取消按钮（当前句完成后停止后续队列）。完成后统一刷新原生镜头列表和 `onRefreshState`。
  - 修复本轮测试暴露的真实数据优先级缺陷：`shotOptions` 原先后遍历 `shots` prop 覆盖了 `nativeShots` 新数据，导致刚拉取的原生镜头新台词被陈旧 prop 覆盖；现已改为 **prop 兜底、`nativeShots` 优先**。
  - 圣经持久化 `creator` 扩展字段补充 `durationSec`、`emotionText`、`emotionAudioPath`，载入已有声音后试听台可显示真实音频时长与完整情绪配置。
- **绑定圣经标签页**：独立展示当前参考声线路径、目标圣经角色数、新建圣经与绑定操作，不再挤在右栏底部。

## 3. 门禁与自测结果

| 门禁 | 结果 | 实测摘要 |
|---|---|---|
| SSOT 严格一致性 | PASS | `codegen-mcp-schema.mjs --check --strict-cpp`：`total=148 v2.12.0 sha256=5a47ee903cbc`，`ssot_full_driven=true` |
| Studio i18n 静态门禁 | PASS | 75 文件硬编码中文 0、功能 emoji 0 |
| `data-testid` 冲突门禁 | PASS | 182 文件、1226 静态 testid，冲突 0（新增控件均使用静态 testid + data 属性或受控索引） |
| 前端类型检查与构建 | PASS | `typecheck`（node + web）零错误；`build` 通过 |
| 前端单元测试 | PASS | **246/246**（70 suites；`voiceCreatorModel.test.ts` 由 6 项扩到 **9 项**，覆盖标签去重/预设英文零 CJK、情绪限幅、A/B 去重与另存副本、PCM16 波形峰值） |
| C++ 原生自测 | PASS | `directcut-cli --selftest`：**353/353（SELFTEST OK）**（C++ 未改，复跑确认） |
| Studio 底层自测 | PASS | `studio:selftest`：**62/62** |
| MCP 探活 / 全量 HTTP MCP | PASS | `mcp:check` 148/5/9/14；`mcp-e2e-selftest.mjs --full` **128/128（called=148/148 missing=none，48.06s）** |
| 图标 / 发版干跑 / diff 检查 | PASS | `make-icon --check` 通过；`release:dry-run` `DRY-RUN OK (v2.12.0)`、`forbidden=0`；`git diff --check` 零空白错误 |

### 3.1 深度版 M35 真模型专项（`--voice-creator-only`）

- 单独实跑：**`1 passed, 0 failed (63.60s)`**，19 组断言 **100% 通过**；在完整 UI 套件内亦 **PASS**。
- 19 组真机断言明细（全部基于真实鼠标点击、真实键盘事件与后端状态核对）：

| 断言项 | 结果 | 验证内容 |
|---|---|---|
| `nav` / `dockPinnedOnOpenAndNoOverflow` | PASS | 左导航「声音」激活、「音乐」保留 `Ctrl+7` 标签；底部试听台首屏未滚动即完整位于视口内；横向溢出 `doc=0, page=0` |
| `presetAndTagCompose` | PASS | 点击预设 + 标签芯片后描述文本正确拼接且去重 |
| `clearAndValidation` | PASS | 清空按钮清空描述框、克隆缺参显示校验错误、关闭提示按钮有效 |
| `sideTabsExclusive` | PASS | 声音库 / 应用到镜头 / 绑定圣经三个面板互斥渲染 |
| `shortcutsAndLegacyTabs` | PASS | `Ctrl+7` 音乐工坊、`Ctrl+8` 声音创建页、旧配音工坊在「声音」高亮下正常打开 |
| `engineConfigReady` | PASS | 隔离配置写入后 `voxcpm2Ready=true`、`indexttsReady=true` |
| `designPreviewRealWaveform` | PASS | 真实 VoxCPM2 生成 WAV（data URL 实测 `1,063,466` / `1,058,750` 字节）并渲染 96 根波形柱 |
| `dockSeekRateReverbAudition` | PASS | 波形点击定位至 25%（`aria-valuenow` 命中 20–30）、倍速切到 `1.25x`、即时切换室内混响派生新音频后再切回干声原 URL，且保存按钮始终有效 |
| `takeAbCompareAndRestore` | PASS | 输入框聚焦下 `Ctrl+Enter` 生成第二条真实候选 → 下拉切回候选 1 → 「套用该试听参数」恢复原文本并立即可保存 |
| `libraryPersistedToBible` | PASS | 角色与 `voiceProfile` 写入 `voice-library` 圣经，WAV 文件在磁盘存在 |
| `librarySearchAndFilter` | PASS | 搜索无结果显示 `voice-library-no-match`，一键恢复后卡片重现 |
| `loadFromLibraryFreshPairing` | PASS | 跨旧配音工坊视图重挂载后卡片仍在，「载入编辑」名称回填且原版配对允许直接保存 |
| `saveAsNewAndTwoStepDelete` | PASS | 另存为新副本使卡片与圣经角色数变为 2 且 ID 不同；副本第一次点击只进入确认态（`data-confirm='1'`），第二次点击删除并恢复为 1 张卡片 |
| `bindToTargetBible` | PASS | 新建目标圣经并绑定声纹，后端核实角色带 `speakerRefAudio` |
| `referenceQcOffline` | PASS | 克隆模式参考音频离线 QC 返回真实 verdict 并渲染结果框 |
| `applyToShotReal` | PASS | IndexTTS 单镜头合成写入原生 `dialogue` 与 `role='audio'` 引用，WAV 文件存在 |
| `batchApplyTwoShotsReal` | PASS | 批量模式精选 2 个镜头串行真跑 IndexTTS，`done=2, total=2, failedCount=0`，两个镜头各自写入对应台词与不同音频资产引用且文件均存在 |
| `unloadVramFromPage` | PASS | 页面按钮释放显存后，后端状态 `voxcpm2.running=false` 且 `indextts.running=false` |
| `deleteKeepsWavFile` / `finalDockPinnedAndNoOverflow` / `runtimeErrorsZero` | PASS | 删除原卡片后圣经角色为 0 但 WAV 文件仍在；试听台仍钉在视口且无溢出；运行期异常与 `console.error` 均为 0 |

- **截图目视复核**：`outputs/voice_creator_deep_ui.png`（1280×800 原图）确认：底部试听台波形橙色已播部分、`4.15s / F0 202Hz / QC: warn / 复用常驻模型` 元数据、候选下拉与套用参数按钮、混响分段按钮、复制/定位按钮；右侧声音库标签角标、编辑提示与「另存为新副本」、卡片高亮边框；左侧音色标签与预设条均清晰无乱码、无横向溢出。

## 4. 完整 UI 套件实测结果（如实记录）

- 完整命令：`UI_TEST_VOXCPM2_DIR=... UI_TEST_INDEXTTS_DIR=... node scripts/ui-e2e-selftest.mjs`（Node 22）。
- 最终结果：**`57 passed, 1 failed (334.15s)`**。
  - 本轮完整 UI 中宿主系统剪贴板恢复正常，**M33（提示词清空与右键粘贴原生保存）与 M34（画布图片与位图粘贴）均 PASS**。
  - 本功能与壳层相关项全部通过：`UI.01–UI.23`、`M01–M14`（含 `M08` 英文零中文 `enLeaks=0`、`M09` 四主题对比度检查至 491 个元素且 `invisible=0`（新增按钮/标签未引入任何对比度问题）、`M10` 仅剪辑模式仍只显示 3 个主导航页、`M12` 含 `voice` 页零溢出）、`M16–M34`（含 M21 原配音工坊、M26 七页主导航顺序、M32 画布恢复中心）、`M35` 深度真模型专项与 `UI.11`（`exceptions=0 consoleErrors=0`）。
  - **唯一失败为既有 `M15_opentv_canvas_v2_dock_quickconnect_and_bars`**：与 v2.12.0 基线（见 70 号报告 `56/1`）记录的同一项画布夹具/视口问题一致——日志显示新增 twin 节点原生图已有（`nativeNodeIds` 5 个），但部分节点在 React Flow 中 `renderedWidth=0` 不可见，导致后续选择、拟合与重连步骤失败（`fitAll=false, fitSelection=false`），全程 `runtimeErrors:[]`、`consoleErrors:[]`。本轮未修改画布实现，未放宽任何断言。完整 UI 通过率与基线相比由 `56/1` 变为 `57/1`（新增 M35 一项且通过）。

## 5. 合规与边界说明

- 未提交、未推送 Git；未强杀或干扰用户已打开的桌面窗口（所有测试均为带独立 `--user-data-dir` 与端口的隔离 Electron 实例）。
- 未新增或修改 MCP 工具与 C++ 源码；MCP 工具数保持 148，`v2.12.0` 版本号不变。
- 会话候选（Takes）仅保存在页面内存中（最多 16 条），视图重挂载后清空、声音库卡片数据不丢——已在 UI 测试中验证该行为并在空态下拉里明确提示“暂无候选（本次会话）”。
- 源码与测试脚本零硬编码本机模型路径、零捆绑模型权重。
