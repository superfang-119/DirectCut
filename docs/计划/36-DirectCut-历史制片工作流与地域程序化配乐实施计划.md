# DirectCut 历史制片工作流与地域程序化配乐实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Current session uses inline execution; do not create Git commits or push unless the user explicitly requests them.

**Goal:** 在历史模板中提供来源可追溯、试镜批准后批量、60–600 秒排期、对白闪避和三类地域程序化 WAV 的完整可测工作流。

**Architecture:** C++20 原生 Bible／排期／试镜校验复用 `StudioProject.extra_fields` 和现有事务。正式音乐路径复用 DirectCut `MusicStudioManager.createSong`、引擎预设、音乐库和时间线；未配置引擎时使用共享 TypeScript PCM 兜底，返回真实 WAV、实际引擎和回退原因。桌面复用现有模板弹窗、历史面板、渲染队列、时间线和交付链路。

**Tech Stack:** C++20、nlohmann/json、TypeScript、React 19、Electron、Node 22 built-in test、CMake、现有 HTTP MCP／Electron CDP 自测。

## Global Constraints

- 统一 MCP 从 151 增至 152；studio 组 46→47；独立 Studio 编目 56→57；其他工具行为不变。
- 不新增依赖、模型权重、音频样本、本机绝对路径或商业云服务名称；不复制 film-sejarah 的代码或媒体。
- 默认不访问网络、不调用模型、不发起付费生成；试镜批准必须引用真实视频 Take 和用户确认。
- 历史事实缺来源、虚构内容缺声明均不可通过审计；未批准试镜不得批量生成。
- 保持 `.dcut`、`.room`、`.dstudio` 和既有 26 个模板兼容；事务修改必须一次 Undo 回滚。
- 地域音乐明确为程序化近似风格，非传统演奏或调式的权威复原；真实 WAV 与试听共用同一 PCM。
- 修改 `native/` 时串行构建，绝不并行两个 MSBuild；被桌面窗口锁定的插件按 NTFS 热改名处理，不强杀用户窗口。
- 完成后必须跑真实静态、原生、前端、HTTP MCP、格式、性能和完整 UI 门禁，不以单测或编译代替真实场景。

---

### Task 1: 原生历史 Bible、排期与试镜校验

**Files:**
- Create: `native/studio/include/directstudio/studio_history_film.hpp`
- Create: `native/studio/src/studio_history_film.cpp`
- Modify: `native/studio/CMakeLists.txt`
- Modify: `native/studio_cli/src/main.cpp`

**Interfaces:**
- Consumes: `nlohmann::json`、`StudioProject`、`ShotTake`、`probe_media_file`。
- Produces:
  - `HistoryAuditResult { findings, errorCount, warningCount }`
  - `audit_history_film(const nlohmann::json& bible, bool requirePilot): HistoryAuditResult`
  - `build_history_schedule(const nlohmann::json& bible): nlohmann::json`
  - `score_pilot_dialogue(const std::string& expected, const std::string& actual): double`
  - `validate_pilot_take(const StudioShot& shot, const ShotTake& take, const std::string& expected, const std::string& actual, bool approved, std::string& error): bool`

- [x] **Step 1: 写原生失败回归**

在 `native/studio_cli/src/main.cpp` 增加 `features.history_film_sources_schedule_and_pilot`：

```cpp
auto bible = nlohmann::json({
  {"kind", "history"}, {"title", "History Test"}, {"targetDurationSec", 60},
  {"musicCulture", "jawa"}, {"requirePilotApproval", true},
  {"aiDisclosure", "AI illustration; dramatized dialogue; approximate procedural music"},
  {"sources", nlohmann::json::array({{{"id", "src1"}, {"title", "Archive"}, {"url", "https://example.org/archive"}}})},
  {"claims", nlohmann::json::array({{{"id", "c1"}, {"text", "Dated event"}, {"sourceIds", nlohmann::json::array({"src1"})}}})},
  {"scenes", nlohmann::json::array({
    {{"id", "h1"}, {"kind", "narration"}, {"role", "hook"}, {"title", "Hook"}, {"text", "A ship strikes the reef"}, {"visualPrompt", "Ship hits reef in first second"}, {"mood", "storm"}},
    {{"id", "i1"}, {"kind", "dialogue"}, {"role", "introduction"}, {"title", "Captain"}, {"text", "We sail home"}, {"speaker", "Captain"}, {"characters", nlohmann::json::array({"Captain"})}, {"mood", "calm"}},
    {{"id", "e1"}, {"kind", "silence"}, {"role", "effect"}, {"title", "Aftermath"}, {"text", "Dawn"}, {"mood", "lament"}}
  })}
});
const auto good = audit_history_film(bible, false);
const auto schedule = build_history_schedule(bible);
auto missing = bible;
missing["sources"] = nlohmann::json::array();
const auto bad = audit_history_film(missing, true);
tr.check("features.history_film_sources_schedule_and_pilot",
         good.errorCount == 0 && bad.errorCount >= 2 &&
         schedule["scenes"].size() == 3 &&
         schedule["totalDurationSec"].get<double>() >= 60.0 &&
         schedule["scenes"][1]["duckRatio"].get<double>() == 5.0 &&
         score_pilot_dialogue("We sail home", "we sail home") >= 0.99,
         schedule.dump() + bad.dump());
```

再断言无人物介绍、超过 600 秒、错误试镜路径和错误台词分别失败。

- [x] **Step 2: 先运行证明缺失**

Run: `cmake --build native/build-studio --config Release --target directstudio-cli -j 4 && native/build-studio/studio_cli/Release/directstudio-cli.exe --selftest`
Expected: 新断言因 `audit_history_film` 未定义而失败。

- [x] **Step 3: 实现纯校验与排期**

`audit_history_film` 必须验证：
- `kind=history` 的非虚构论断至少关联一个已声明来源；虚构论断与所有项目必须有 `aiDisclosure`。
- 第一场景 `role=hook` 且 `visualPrompt` 非空；主要角色在冲突／结果前具有 `introduction`。
- `targetDurationSec` 为 60–600；`scenes` 连续、无空 ID、无未知引用。
- `requirePilot=true` 时检查 `pilotApproval.approved=true` 和真实媒体字段。

`build_history_schedule` 输出连续 `scenes[]` 和汇总：每行 `id/kind/startSec/endSec/speechStartSec/speechEndSec/melodyStartSec/mood/estimated/duckUnder/duckRatio/threshold`。旁白使用真实音频时长或 `text.length()/14+0.3`，对白展示至少 1.4 秒，情绪留白只在 0.75–1.6 倍内调整；返回 `totalDurationSec/generationSeconds/silenceSeconds/suppressedMelodySeconds/musicCulture/approximation`。

`score_pilot_dialogue` 对大小写、空白和标点归一化后的 token 集合计算 F1；不得简单比较包含子串。`validate_pilot_take` 必须验证输出文件存在、可解码为视频、用户明确批准、对白 F1≥0.90，并返回 `PILOT_MEDIA_INVALID`、`PILOT_DIALOGUE_MISMATCH` 或 `PILOT_APPROVAL_REQUIRED`。

- [x] **Step 4: 运行原生回归**

Run: 同 Step 2。
Expected: 全部既有断言及新断言通过，合法历史项目不被误报。

- [x] **Step 5: 复核无生成副作用**

确认所有函数仅处理 JSON 和本地媒体，不联网、不启动渲染、不创建模型任务；`requirePilot=false` 的审计不强制批准。

---

### Task 2: 新 MCP 工具、试镜批量门禁与历史模板

**Files:**
- Create: `native/studio_mcp/src/studio_mcp_history.cpp`
- Modify: `native/studio_mcp/include/directstudio/studio_mcp_engine.hpp`
- Modify: `native/studio_mcp/src/studio_mcp_engine.cpp`
- Modify: `native/studio_mcp/src/studio_mcp_schemas.cpp`
- Modify: `native/studio_mcp/src/studio_mcp_render_qa.cpp`
- Modify: `native/studio/src/studio_templates.cpp`
- Modify: `native/studio_cli/src/main.cpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Modify: `scripts/mcp-e2e-selftest.mjs`

**Interfaces:**
- Consumes: Task 1 的纯函数、`StudioModel` 事务、`ShotTake`、`manage_templates` 和 `batch_render_shots`。
- Produces: `manage_history_film(status|upsert_bible|audit|build|approve_pilot|plan|music)；`tpl_history_film_21x9`；试镜未批准时 `PILOT_APPROVAL_REQUIRED`。

- [x] **Step 1: 登记 SSOT 并写 HTTP 失败回归**

在 `schemas/mcp-tools.ssot.json` 添加 `manage_history_film`，包含 `action`、`bible`、`confirmApply`、`resetProject`、`shotId`、`takeId`、`transcript`、`approved`、`actualCostUsd`、`requirePilot`。

执行：

```bash
node scripts/codegen-mcp-schema.mjs
```

在 `scripts/mcp-e2e-selftest.mjs` 新增 `HISTORY_FILM_V1.http_sources_pilot_music_and_gate`：
1. `status` 返回空历史状态；
2. 缺来源 `upsert_bible` 返回 `MISSING_FACT_SOURCE`；
3. 合法 Bible `audit` 无错误，`build` 产生真实镜头；
4. `batch_render_shots(dryRun=false)` 在未批准时返回 `PILOT_APPROVAL_REQUIRED`；
5. 通过 `manage_takes` 关联真实样片，`approve_pilot(approved=true,transcript='We sail home')` 成功；
6. `music` 返回 `musicCulture`、事件和近似风格声明。

- [x] **Step 2: 验证工具未实现与门禁未接入**

Run: `node scripts/codegen-mcp-schema.mjs --check --strict-cpp && pnpm test:mcp:full`
Expected: 新工具路由不存在；历史批量没有试镜门禁。

- [x] **Step 3: 实现成员路由与一次事务**

在 `studio_mcp_engine.hpp` 声明：

```cpp
std::optional<nlohmann::json> dispatch_history_film_tool(const std::string& name, const nlohmann::json& args);
```

在 `studio_mcp_engine.cpp` 的 feature 分派之前调用该成员。`studio_mcp_history.cpp` 使用 `model_.project()` 读取状态；`upsert_bible/build` 在 `begin_transaction` 后保存 Bible、排期、镜头、字幕和画布节点，失败回滚，成功一次提交。`build` 必须 `confirmApply=true`，`resetProject=false` 默认保留既有镜头与资产。

`approve_pilot` 根据 `shotId/takeId` 找真实 Take，调用 Task 1 校验后写入：

```json
{
  "approved": true,
  "shotId": "...",
  "takeId": "...",
  "outputPath": "...",
  "transcriptScore": 1.0,
  "actualCostUsd": 0,
  "approvedBy": "user",
  "approvedAt": "ISO-8601 timestamp"
}
```

`batch_render_shots` 在 `target_ids` 和 `items` 构建前，仅对 `project.extra_fields.historyFilm.requirePilotApproval=true` 且未批准的项目返回 `PILOT_APPROVAL_REQUIRED`。`render_shot_draft` 保持可生成单镜试镜。

- [x] **Step 4: 加入第 27 个模板并验证**

在 `studio_templates.cpp` 的 `attach_workflow_recipes` 注册 `tpl_history_film_21x9`：

```cpp
info.workflow_recipe = make_workflow_recipe("history_film",
  {{{"id", "bibleJson"}, {"type", "text"}, {"required", true}},
   {{"id", "targetDurationSec"}, {"type", "number"}, {"required", true}},
   {{"id", "musicCulture"}, {"type", "text"}, {"required", true}},
   {{"id", "requirePilotApproval"}, {"type", "boolean"}, {"required", false}}},
  {"fact ledger", "hook and character introductions", "narration/dialogue/silence schedule", "pilot approval", "regional PCM and delivery"},
  {{"minSec", 60.0}, {"maxSec", 600.0}}, {"21:9", "history_wav", "source_manifest", "srt"});
```

实例化与 `apply_studio_workflow_recipe` 必须写入 Bible、排期、来源和 `workflowRecipe`；`bibleJson` 非法 JSON 必须返回错误，不得清空原工程。

运行 `node scripts/codegen-mcp-schema.mjs --check --strict-cpp`、`pnpm studio:selftest`、`pnpm test:mcp:full`。预期独立编目 57、统一编目 152，新负例与真实 Take 均通过。

- [x] **Step 5: 复核无重复扣费与普通项目兼容**

确认试镜批准只读真实 Take 并写批准记录，不重新生成；`reuseUnchanged=true` 继续复用试镜；非历史项目批量行为完全不变。

---

### Task 3: 三类地域 PCM 与真实 WAV 音乐库

**Files:**
- Create: `apps/desktop/src/main/regionalScoreRenderer.ts`
- Create: `apps/desktop/src/shared/regionalMusicEngine.ts`
- Create: `apps/desktop/src/main/__tests__/regionalMusicEngine.test.ts`
- Modify: `apps/desktop/src/main/mcpDesktopBridge.ts`
- Modify: `apps/desktop/package.json`

**Interfaces:**
- Consumes: `culture`、`scenes`、`targetDurationSec`、历史排期。
- Produces:
  - `compileRegionalScore(input: RegionalScoreInput): RegionalScore`
  - `renderRegionalWav(score: RegionalScore): RegionalWav`
  - `RegionalScore { culture, durationSec, events, approximation }`
  - `RegionalWav { bytes, sampleRate, channels, durationSec, peak, eventCount }`
  - `manage_music_studio(action='render_regional_score')`

- [x] **Step 1: 写 PCM 失败单测**

新建 `regionalMusicEngine.test.ts` 并加入 `apps/desktop/package.json` 的 `test:unit`：

```ts
for (const culture of ['jawa', 'sunda', 'minang'] as const) {
  const score = compileRegionalScore({
    culture,
    targetDurationSec: 12,
    scenes: [
      { id: 'speech', kind: 'narration', startSec: 0, endSec: 5, speechStartSec: 1, speechEndSec: 4, mood: 'calm' },
      { id: 'silence', kind: 'silence', startSec: 5, endSec: 12, mood: 'legacy' }
    ]
  })
  const wav = renderRegionalWav(score)
  assert.equal(wav.sampleRate, 48000)
  assert.equal(wav.channels, 2)
  assert.ok(wav.eventCount >= 3)
  assert.ok(wav.peak > 0.01 && wav.peak < 0.95)
  assert.ok(score.events.every((event) => event.startSec < 1 || event.startSec >= 4))
  assert.deepEqual([...wav.bytes.subarray(0, 4)], [82, 73, 70, 70])
  assert.equal(wav.bytes.length, 44 + Math.round(12 * 48000) * 4)
}
```

另断言同一输入字节完全一致、空场景拒绝、未知风格拒绝、总时长与声部统计正确。

- [x] **Step 2: 运行证明缺少真实 PCM**

Run: `node --test --experimental-strip-types apps/desktop/src/main/__tests__/regionalMusicEngine.test.ts`
Expected: `regionalMusicEngine.ts` 不存在。

- [x] **Step 3: 实现确定性音乐与 WAV**

`compileRegionalScore` 必须生成低频持续、节奏和旋律三层事件；言语区间内不生成旋律事件，留白恢复。事件接口：

```ts
interface RegionalNoteEvent {
  startSec: number
  durationSec: number
  midi: number
  role: 'drone' | 'pulse' | 'melody' | 'gong' | 'drum'
  velocity: number
  pan: number
}
```

`renderRegionalWav` 用确定性振荡器、包络、声像和 LCG 噪声生成 48kHz 双声道 PCM，输出标准 16-bit RIFF/WAVE。锣使用多层衰减泛音，金属排钟快速衰减，竹笛使用正弦颤音，鼓使用降频振荡与衰减噪声；最终峰值必须小于 0.95。所有计算不依赖 Node、DOM 或 Web Audio。

- [x] **Step 4: 接入音乐库与真实文件**

在 `manage_music_studio` 增加 `render_regional_score`：接受 `culture/scenes/targetDurationSec/outputPath`，缺省场景时读取 `project.extra_fields.historySchedule.scenes`。输出到隔离用户音乐目录或显式合法路径，调用 `upsertTrack` 保存 `title/filePath/engineLabel/styleSummary/bpm/keySignature/durationSec/createdAt`，返回 WAV 路径、峰值、事件数和声明。

运行单测与 `pnpm typecheck`。预期三种风格、非静音、峰值、言语避让、WAV 头与文件写入全部通过。

- [x] **Step 5: 真实 MCP 读取文件**

HTTP 调用 `render_regional_score`，读取返回文件确认 `RIFF` 和非零 PCM，验证同一文件可由现有音乐库和 `stitch_rough_cut(bgmPath)` 使用。不得返回“计划”冒充真实音频。

---

### Task 4: 历史面板、模板入口与音乐试听

**Files:**
- Create: `apps/desktop/src/shared/historyFilmModel.ts`
- Create: `apps/desktop/src/renderer/src/studio/components/HistoryFilmPanel.tsx`
- Modify: `apps/desktop/src/renderer/src/studio/studioTypes.ts`
- Modify: `apps/desktop/src/renderer/src/studio/components/HomeStudioView.tsx`
- Modify: `apps/desktop/src/renderer/src/studio/components/TemplateWorkflowModal.tsx`
- Modify: `apps/desktop/src/renderer/src/stages/music/MusicStage.tsx`
- Modify: `apps/desktop/src/renderer/src/stages/music/MusicPostDrawer.tsx`
- Modify: `apps/desktop/src/renderer/src/stages/music/musicAudioEngine.ts`
- Modify: `apps/desktop/src/renderer/src/i18nStudio.ts`

**Interfaces:**
- Consumes: `manage_history_film`、`render_regional_score`、`StudioProject.extra_fields`、真实 Take。
- Produces: `HistoryFilmPanel`、`HistoryFilmState`、可播放地域 WAV 与现有时间线音频入口。

- [x] **Step 1: 写模型与交互失败回归**

`historyFilmModel.ts` 提供：

```ts
export function historyFilmFromProject(project: StudioProject): HistoryFilmState | null
export function pilotCandidates(project: StudioProject): PilotCandidate[]
export function historyFilmFindingsText(findings: HistoryFinding[], lang: UILanguage): string
```

测试：缺 `extra_fields` 返回 null；读取 Bible、排期、音乐与试镜状态；多 Take 只返回真实输出文件；`historyFilmFindingsText` 中英映射无硬编码中文。UI 测试必须覆盖模板校验、创建、真实 Take 批准和试听，不只检查静态文本。

- [x] **Step 2: 实现历史面板**

`HistoryFilmPanel` 展示来源／论断数、排期总时长、审计结果、音乐文化和试镜状态。Take 下拉框只包含真实输出路径；对白默认填场景原文，用户可编辑实际转写。`approve_pilot` 调用后刷新状态，未批准时显示真实错误。音乐按钮调用 `render_regional_score`，播放返回的同一 WAV，提供上时间线入口。实际转写复用 `transcribe_media`，配音与口型预演复用 `synthesize_voiceover` 和 `apply_lip_sync`，镜头字幕上时间线复用 `studio_shots_to_timeline`，真实粗剪与 BGM 闪避复用 `stitch_rough_cut`。

`HomeStudioView` 仅在 `project.extra_fields.historyFilm` 存在时挂载；进入制片页刷新真实状态。`StudioProject` 与 `StudioShot` 增加可选 `extra_fields?: Record<string, unknown>`，不复制第二份 Bible。

- [x] **Step 3: 接入模板与音乐页**

`TemplateWorkflowModal` 对 `history_film` 提供 Bible JSON、目标时长、`jawa|sunda|minang` 和试镜开关；保留通用输入组件。`HomeStudioView.onConfirm` 使用现有模板实例化路径，失败不关闭弹窗。

`MusicStage`／`MusicPostDrawer` 增加地域选择、试听和生成 WAV 操作，使用与主进程一致的文件。试听可播放 `buildMediaUrl(outputPath)` 的 `<audio>`，上时间线复用现有 `importAudioToTimeline`。中英文标注“程序化近似风格／Approximate procedural style”。

- [x] **Step 4: 类型检查与真实 UI 冒烟**

运行 `pnpm typecheck && pnpm build` 和新增 CDP 场景。预期：非法 Bible 错误可见；合法模板产生镜头；试镜批准后状态改变；WAV 可播放并可上时间线；`exceptions=0 consoleErrors=0`，1280×800 零溢出。

- [x] **Step 5: 复核状态一致性**

确认新工程、MCP 外部修改、真实 Take、试镜批准和 WAV 刷新使用最新原生快照；无旧 React `shots` 覆盖新状态，无重复 Take 或重复音乐资产。

---

### Task 5: 端到端失败矩阵与回归固化

**Files:**
- Modify: `native/studio_cli/src/main.cpp`
- Modify: `native/cli/src/main.cpp`
- Modify: `scripts/mcp-e2e-selftest.mjs`
- Modify: `scripts/ui-e2e-selftest.mjs`
- Create: `apps/desktop/src/main/__tests__/regionalMusicEngine.test.ts`
- Create: `apps/desktop/src/renderer/src/studio/__tests__/historyFilmModel.test.ts`

**Interfaces:**
- Consumes: Task 1–4 的真实函数与工具。
- Produces: `features.history_film_*`、`HISTORY_FILM_V1.*`、`M48_history_film_workflow`。

- [x] **Step 1: 固化原生失败矩阵**

覆盖：缺来源、缺 AI 声明、缺人物介绍、因果倒置、59／601 秒、无试镜、假媒体、错误台词、合法 Take、真实对白匹配、工程保存与重载。

运行 `pnpm selftest && pnpm studio:selftest`，要求原基线 380／86 加新增断言全部通过。

- [x] **Step 2: 固化 HTTP MCP 全流程**

覆盖 `status/upsert_bible/audit/build/approve_pilot/plan/music`，未批准零生成调用，批准后可进入正常引擎门禁，三类 WAV 文件可读，工具保持 152/152 调用。

运行 `pnpm test:mcp:full`，预期原 140 项加新增历史断言全部通过。

- [x] **Step 3: 固化 Electron M48**

通过真实模板输入创建历史项目，验证错误提示、来源显示、排期、试镜 Take 批准、WAV 试听和现有上时间线操作。验证未批准批量不触发任务，批准后只进入正常 `ENGINE_NOT_CONFIGURED`，不产生付费调用。

运行 `node scripts/ui-e2e-selftest.mjs --history-film-only`，要求 `exceptions=0 consoleErrors=0`、1280×800 零溢出。

- [x] **Step 4: 运行完整门禁**

```bash
node scripts/codegen-mcp-schema.mjs --check --strict-cpp
node scripts/check-studio-i18n.mjs
node scripts/check-testid-conflicts.mjs
pnpm selftest
pnpm studio:selftest
pnpm test:unit
pnpm typecheck
pnpm build
pnpm mcp:check
pnpm format-check
pnpm bench
pnpm test:mcp:full
pnpm test:ui
```

只有最新原生与前端构建上的真实结果全部通过，才能报告完成。

- [x] **Step 5: 文档与工作区复核**

更新需求 20、计划索引、模块设计索引、测试 87 与总索引；检查 `git status`，删除本次生成的临时日志／截图，保留用户原有文件。未获明确要求不提交、不推送。
