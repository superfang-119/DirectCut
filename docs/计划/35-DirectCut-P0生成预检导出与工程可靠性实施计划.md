# DirectCut P0 生成预检、导出与工程可靠性实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 让无效生成在调用前被拦截，逐镜成本可解释，导出音画同步可验证，保存失败对用户可见且可恢复。

**当前验收状态：** 全部完成。Task 1–5 均通过；完整 UI **70/70**，`exceptions=0 consoleErrors=0`。实测详见 [测试 86](../测试/86-DirectCut-P0生成预检导出与工程可靠性验收报告.md)。

**Architecture:** 复用现有 `audit_canvas_project`、Tela 媒体探测、RenderEtaPredictor、Spend Desk、Recovery 与通知中心。原生共享媒体类型判定同时服务画布预检和实际渲染入口；前端按真实镜头规格汇总串行 ETA；格式检查增加音视频时长与起始时间差；自动保存与 Recovery 失败统一进入用户通知。

**Tech Stack:** C++20、Electron、React 19、TypeScript、Node 22 built-in test、CMake、现有 Electron CDP／HTTP MCP 自测。

## Global Constraints

- 保持现有 151 个统一 MCP 工具；本次只增强既有工具，不新增工具或改变 SSOT hash。
- 不引入新依赖，不硬编码本机绝对路径，不捆绑 Tela 或模型权重。
- 无效引用必须在真实生成调用前失败；不得触发付费生成或破坏其他有效分支。
- 保留 `.dcut` v2、`.room`、`.dstudio` 兼容和 `localSyncSeqRef / syncedSeqRef` 单调守卫。
- 不强杀用户窗口；Node-API 锁定时按仓库规则做 NTFS 热改名，不并行运行两个 MSBuild。
- 每项先跑失败回归，再写最小实现；不以编译通过替代真实 MCP、UI 和原生场景。
- 未经用户明确要求不提交或推送 Git 历史。

---

### Task 1: 引用媒体类型与真实渲染门禁

**Files:**
- Modify: `native/studio/include/directstudio/tela_runtime.hpp`
- Modify: `native/studio/src/tela_runtime.cpp`
- Modify: `native/studio_mcp/include/directstudio/studio_mcp_engine.hpp`
- Modify: `native/studio_mcp/src/studio_mcp_render_qa.cpp`
- Modify: `native/mcp/src/mcp_tools_studio_bridge.cpp`
- Modify: `native/studio/src/studio_canvas_audit.cpp`
- Modify: `native/studio_cli/src/main.cpp`
- Modify: `apps/desktop/src/renderer/src/i18nStudio.ts`
- Modify: `scripts/mcp-e2e-selftest.mjs`

**Interfaces:**
- Consumes: 现有 `probe_media_file(path, bool)`、`StudioShot`、`StudioAsset`、`prepare_shot_for_render`。
- Produces: `enum class ReferenceMediaKind { Image, Video }`、`validate_reference_media_kind(path, kind, error): bool` 与 `validate_shot_reference_inputs(shot, assets, error): bool`；新增审计代码 `incompatible_reference_type`，统一 MCP 在 `ENGINE_NOT_CONFIGURED` 和算力路由前执行同一校验。

- [x] **Step 1: 写原生失败回归**

在 `native/studio_cli/src/main.cpp` 的画布审计区创建真实 PNG、MP4 和 WAV：首帧绑定 MP4、动作参考绑定 PNG、动作参考绑定 WAV。断言画布审计包含 `incompatible_reference_type`，合法图片首帧与合法 MP4 动作参考不产生该错误。

```cpp
const auto bad_types = audit_canvas_project(type_project, {}, false);
std::set<std::string> codes;
for (const auto& finding : bad_types["findings"]) codes.insert(finding.value("code", ""));
tr.check("features.reference_media_type_preflight",
         codes.count("incompatible_reference_type") == 1,
         bad_types.dump());
```

- [x] **Step 2: 先运行证明当前漏检**

Run: `cmake --build native/build-studio --config Release --target directstudio-cli -j 4 && native/build-studio/studio_cli/Release/directstudio-cli.exe --selftest`
Expected: 新断言失败，当前只检查文件存在和解码，不检查引用角色对应的媒体类型。

- [x] **Step 3: 实现共享类型判定并接入两处入口**

在 `tela_runtime` 中实现：

```cpp
enum class ReferenceMediaKind { Image, Video };
bool validate_reference_media_kind(const std::string& path, ReferenceMediaKind expected, std::string& error);
```

判定必须实际探测媒体，视频扩展名只作兜底：有画面且属于视频帧序列／时长／视频容器才为视频；首帧和尾帧要求 Image；动作源要求 Video 且不能是音频流。`prepare_shot_for_render` 在构建渲染参数和任何付费调用前返回错误；`audit_canvas_project` 用同一函数产生 `incompatible_reference_type`。i18n 增加对应中文／英文说明。

- [x] **Step 4: 验证合法与非法调用**

Run: 同 Step 2 的原生自测，并新增 HTTP MCP 负例：首帧绑定 MP4 时 `render_shot_draft` 返回包含 `image` 的错误，状态为 `isError=true`。
Expected: 合法引用不被误伤；非法引用在引擎未配置或付费生成之前即被拒绝。

- [x] **Step 5: 复核检查点**

确认没有仅凭扩展名拒绝合法素材，没有向远端发起调用，原有缺失引用、模型模式和能力预算回归仍通过。

---

### Task 2: 按真实镜头规格汇总串行 ETA

**Files:**
- Create: `apps/desktop/src/renderer/src/studio/components/canvas/canvasRunEstimate.ts`
- Create: `apps/desktop/src/renderer/src/studio/__tests__/canvasRunEstimate.test.ts`
- Modify: `apps/desktop/src/renderer/src/studio/components/canvas/CanvasRunReviewModal.tsx`
- Modify: `apps/desktop/src/renderer/src/studio/components/CanvasStudioView.tsx`
- Modify: `apps/desktop/src/renderer/src/stages/useStudioWorkspace.ts`
- Modify: `apps/desktop/src/renderer/src/studio/components/CreationBatchBar.tsx`
- Modify: `apps/desktop/package.json`

**Interfaces:**
- Consumes: `CanvasRunReviewRow`、`StudioShot`、`RenderEtaRequest`、`RenderEtaResult`。
- Produces: `collectCanvasRunEstimateRequests(..., audit?): RenderEtaRequest[]` 与 `summarizeRenderEtaResults(results): CanvasRunEstimateSummary`；排除跳过、复用、未修复阻塞及原生审计错误镜头。

- [x] **Step 1: 写失败单测**

两个不同规格镜头分别产生 4 秒和 8 秒估算时，总估算必须为 12 秒；被跳过、未修复阻塞和复用镜头不能计入。

```ts
const requests = collectCanvasRunEstimateRequests(rows, shots, {}, {})
assert.equal(requests.length, 2)
assert.deepEqual(requests.map((r) => [r.width, r.height, r.frames, r.steps]), [
  [544, 960, 73, 4], [1280, 720, 121, 8]
])
const total = summarizeRenderEtaResults([eta(4, 3, 5, 10), eta(8, 6, 10, 20)])
assert.deepEqual([total.estimatedSec, total.minSec, total.maxSec, total.sampleCount], [12, 9, 15, 30])
```

- [x] **Step 2: 验证当前缺失误差**

Run: `node --test --experimental-strip-types apps/desktop/src/renderer/src/studio/__tests__/canvasRunEstimate.test.ts`
Expected: FAIL，当前画布用固定 `t2va/73f/4steps`，批量页用最大规格乘镜头数，没有逐镜汇总函数。

- [x] **Step 3: 实现纯函数并接入现有预检**

`collectCanvasRunEstimateRequests` 按 `shotId` 查找真实镜头，返回每个可执行镜头的 `kind/mode/width/height/frames/durationSec/fps/takes=1/steps`；`summarizeRenderEtaResults` 累加 estimated/min/max/workUnits/sampleCount。画布将 `shots` 传给 Review Modal；批量页复用同一汇总函数，按单卡串行任务显示总耗时及范围。

- [x] **Step 4: 验证单测、类型和真实 UI**

Run: `node --test --experimental-strip-types apps/desktop/src/renderer/src/studio/__tests__/canvasRunEstimate.test.ts && pnpm typecheck`
Expected: 纯函数通过、TypeScript 零错误；CDP 中不同规格镜头的总 ETA 与逐镜调用之和一致，跳过和复用不计入。

- [x] **Step 5: 复核检查点**

确认没有重复计数、旧引用导致的异步覆盖、把并行耗时误写成串行总耗时，既有 `RenderEtaPredictor` 行为未改变。

---

### Task 3: 导出音画同步与完整性矩阵

**Files:**
- Modify: `native/studio/include/directstudio/tela_runtime.hpp`
- Modify: `native/studio/src/tela_runtime.cpp`
- Modify: `native/cli/src/main.cpp`

**Interfaces:**
- Consumes: 现有 ffprobe JSON 流信息、`run_format_check`、`export_project`。
- Produces: `MediaProbeInfo.av_start_delta_ms` 和 `FORMAT_CHECK_JSON.av_sync_roundtrip[]`，包含 `start_delta_ms`、`duration_delta_ms`、`within_one_frame`、`has_audio`。

- [x] **Step 1: 写失败回归**

构造带 250ms 音频延迟的 MP4，要求探测到起始时间差；格式矩阵要求每个 H.264／HEVC 案例均有音轨，起始差和时长差均不超过一帧。

```cpp
tr.check("features.av_start_delta_probe",
         std::abs(probe.av_start_delta_ms - 250.0) <= 40.0,
         std::to_string(probe.av_start_delta_ms));
```

- [x] **Step 2: 先运行证明当前无法识别**

Run: `native/build/cli/Release/directcut-cli.exe --format-check`
Expected: 当前只有 `has_audio`，没有 `av_start_delta_ms` 与 `av_sync_roundtrip`，同步断言失败。

- [x] **Step 3: 实现起始差探测与矩阵断言**

从 ffprobe 的流 `start_time` 计算音视频起始差，保留现有 `av_drift_ms` 作为时长差。每个格式案例增加：

```cpp
const double frame_ms = 1000.0 / 30.0;
const bool av_ok = pr.has_audio &&
                   av_probe.av_start_delta_ms <= frame_ms + 1.0 &&
                   av_probe.av_drift_ms <= frame_ms + 1.0;
```

将结果加入 `av_sync_roundtrip`，并纳入 `overall`，保留原有色彩、解码、尺寸和 HDR 断言。

- [x] **Step 4: 运行真实导出验证**

Run: `native/build/cli/Release/directcut-cli.exe --format-check`
Expected: `FORMAT_CHECK OK`；每个案例输出 `start_delta_ms`、`duration_delta_ms`、`within_one_frame=true`、`has_audio=true`。

- [x] **Step 5: 复核检查点**

确认 AAC 编码正常余量不被误判，超过一帧的真实错位会使 `overall=false`，没有音频的 HDR 用例不受该音画矩阵影响。

---

### Task 4: 自动保存与 Recovery 失败可见性

**Files:**
- Create: `apps/desktop/src/renderer/src/hooks/autoSaveErrorModel.ts`
- Create: `apps/desktop/src/renderer/src/hooks/__tests__/autoSaveErrorModel.test.ts`
- Modify: `apps/desktop/src/renderer/src/hooks/useProjectTabs.ts`
- Modify: `apps/desktop/src/renderer/src/App.tsx`
- Modify: `apps/desktop/package.json`
- Modify: `scripts/ui-e2e-selftest.mjs`

**Interfaces:**
- Consumes: `saveRoomSilent`、`saveRecoverySnapshot`、现有 `pushNotification`。
- Produces: `shouldNotifyAutoSaveError(previous, next, now): boolean`、`settleAutoSaveOperation(operation, onSuccess, onFailure)`；`onAutoSaveError({ kind, filePath, message })` 通知回调。

- [x] **Step 1: 写失败单测与 UI 回归**

相同文件和错误 15 秒内只通知一次，不同错误立即通知，成功保存后重置。UI 注入 `{ ok:false, error:'磁盘只读' }` 和 Promise rejection，必须出现用户可读错误，不能显示保存成功。

```ts
assert.equal(shouldNotifyAutoSaveError(null, failure, 1000), true)
assert.equal(shouldNotifyAutoSaveError(failure, failure, 2000), false)
assert.equal(shouldNotifyAutoSaveError(failure, failure, 16001), true)
assert.equal(shouldNotifyAutoSaveError(failure, { ...failure, message: '空间不足' }, 2000), true)
```

- [x] **Step 2: 先证明失败被静默吞掉**

Run: `node --test --experimental-strip-types apps/desktop/src/renderer/src/hooks/__tests__/autoSaveErrorModel.test.ts`
Expected: FAIL，当前没有错误去重模型；现有 `saveRoomSilent(...).then` 对 `ok:false` 直接返回且没有 rejection 处理，Recovery 也忽略 `{ok:false}`。

- [x] **Step 3: 实现错误回调与状态处理**

在 `useProjectTabs` 中统一处理 `ok:false` 和 rejection，按文件与错误内容限频；成功保存重置错误状态。Recovery 同样上报并透传真实系统原因，且在 `autoSaveEnabled=false` 时不主动创建快照。`App.tsx` 将错误转成中文／英文通知，包含保存位置、原因和另存建议。

- [x] **Step 4: 运行真实故障与恢复场景**

Run: `node scripts/ui-e2e-selftest.mjs --autosave-failure-only`
Expected: 磁盘错误提示出现；相同错误不重复轰炸；恢复成功后错误状态清除；关闭自动保存时不创建 Recovery 快照；控制台无未处理 rejection。

- [x] **Step 5: 复核检查点**

确认保存失败不能清除 dirty，成功保存不能错误清除后续编辑产生的 dirty，正常 `.room/.dcut` 往返、多标签隔离和旧 Recovery 恢复均通过。

---

### Task 5: 全栈门禁与文档闭环

**Files:**
- Create: `docs/测试/86-DirectCut-P0生成预检导出与工程可靠性验收报告.md`
- Modify: `docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md`
- Modify: `docs/需求/19-DirectCut-同类软件用户需求与痛点公开评论研究.md`
- Modify: `docs/计划/INDEX.md`
- Modify: `docs/测试/INDEX.md`
- Modify: `docs/INDEX.md`
- Modify: `AGENTS.md`（仅当测试基线或能力描述变化）

- [x] **Step 1: 运行静态、原生与前端门禁**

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
```

Expected: 151/151 SSOT 同步，i18n 和 testid 零问题，原生与前端零失败。

- [x] **Step 2: 运行真实导出、性能、HTTP MCP 与 UI**

```bash
pnpm format-check
pnpm bench
pnpm test:mcp:full
pnpm test:ui
```

Expected: 格式矩阵及音画同步通过，4K60+ 基准无回归，151/151 工具均真实调用，完整 UI 零异常、零 console.error。

- [x] **Step 3: 更新证据文档并检查交付目录**

记录实际错误场景、合法引用、导出 drift、逐镜 ETA、保存失败和恢复结果。检查 `git status`，删除本次运行产生的临时日志／截图，保留用户原有文件。

- [x] **Step 4: 最终需求核对**

逐项核对 P0：无效生成未调用、独立有效分支可运行、总 ETA 与逐镜一致、导出同步不超一帧、保存失败用户可见且后续可恢复。只有全部有实测证据才汇报完成。
