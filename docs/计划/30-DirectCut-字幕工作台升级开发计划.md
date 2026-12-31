# DirectCut 字幕工作台升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`（当前会话内联执行）。Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留现有字幕渲染与工程兼容性的基础上，提供样式卡预览、批量查找替换、时间平移、拆分、合并、文本编辑和逐字预览。

**Architecture:** 复用 `CaptionTrack.overrides`，为 `CaptionOverride` 增加可选 `id/end`，不引入第二套字幕模型。`set_captions(action='edit_overrides')` 在原生引擎内一次提交，支持 dry-run 与一次 Undo；UI 通过统一 MCP 调用获取 `updatedRoomJson`，不把 Renderer 旧快照倒灌回原生引擎。样式卡和逐字预览使用同一预设参数与真实字幕文本。

**Tech Stack:** C++20、nlohmann/json、Electron、React 19、TypeScript、Node 22 `node:test`、现有 MCP/CLI/CDP 自测。

## Global Constraints

- 保持 **151 个 MCP 工具**，扩展 `set_captions`，不新增平行工具。
- 旧覆盖项 `{time,text}` 无需 `id/end` 即可读取；旧 `.room`、`.dcut`、`.dstudio` 路径与字段不得丢失。
- 新操作默认原子提交；`dryRun=true` 不得修改工程；所有时间必须有限、非负且 `time < end`。
- 合并仅允许按时间排序后连续的选中项；拆分必须位于原条目显示区间内；不得产生空字幕或重复 ID。
- 样式卡继续复用 `CAPTION_STYLE_PRESETS`；逐字预览只展示预览，不伪造真实渲染或导出成功。
- 遵守 `localSyncSeqRef / syncedSeqRef` 单调守卫、零捆绑模型权重和现有测试门禁。

---

### Task 1: 字幕覆盖项模型与原生批量操作

**Files:**
- Modify: `native/core/include/directcut/types.hpp`
- Modify: `native/core/src/room_io.cpp`
- Modify: `native/media/src/text_renderer.cpp`
- Modify: `native/mcp/src/mcp_tools_effects_export.cpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Modify: `native/cli/src/main.cpp`
- Modify: `apps/desktop/src/renderer/src/types/project.ts`

**Interfaces:**

```ts
interface CaptionOverride {
  id?: string
  time: number
  end?: number
  text: string
}
```

`set_captions` 新增 `action='edit_overrides'`：

- `find_replace`：`find`、`replace`、`overrideIds?`、`caseSensitive?`、`dryRun?`。
- `retime`：`deltaSec`、`overrideIds?`、`dryRun?`，同时平移 `time/end`。
- `split`：`overrideId`、`splitTime`、可选 `splitText`、`dryRun?`。
- `merge`：至少两个连续 `overrideIds`、可选 `joiner`、`dryRun?`。
- `update_text`：`overrideId`、非空 `text`、`dryRun?`。

- [x] **Step 1: 写入失败断言**

在 `native/cli/src/main.cpp` 增加 `CAPTION_EDITOR_V1.batch_operations_and_legacy_roundtrip`：验证旧覆盖项兼容、五类操作、连续合并约束、拆分区间、空文本、重复 ID、dry-run 不变和一次 Undo。

- [x] **Step 2: 运行原生自测确认失败**

Run: `cmake --build native/build --config Release --target directcut-cli -j 4 && native/build/cli/Release/directcut-cli.exe --selftest`
Expected: 新断言因 `edit_overrides` 未实现而失败。

- [x] **Step 3: 实现模型、序列化与原子操作**

`id/end` 均为可选字段。渲染和 SRT 导出优先使用 `end`，缺省时沿用旧的下一字幕或 3.5 秒规则。新 ID 使用 `cap_` + UUID，选中项按 `(time,id)` 稳定排序。

- [x] **Step 4: 重新运行原生与 SSOT 检查**

Run: `node scripts/codegen-mcp-schema.mjs --write && node scripts/codegen-mcp-schema.mjs --check --strict-cpp && native/build/cli/Release/directcut-cli.exe --selftest`
Expected: 151/151 同步，新增原生断言通过。

### Task 2: 样式卡与逐字预览

**Files:**
- Create: `apps/desktop/src/renderer/src/components/CaptionPreview.tsx`
- Create: `apps/desktop/src/renderer/src/components/captionPreviewModel.ts`
- Create: `apps/desktop/src/renderer/src/components/__tests__/captionPreviewModel.test.ts`
- Modify: `apps/desktop/src/renderer/src/components/InspectorCaptions.tsx`
- Modify: `apps/desktop/src/renderer/src/styles/theme.css`

**Interfaces:**

```ts
export function captionOverrideEnd(overrides: CaptionOverride[], index: number): number
export function captionWords(text: string): string[]
export function activeCaptionWordIndex(words: string[], progress: number): number
```

- [x] **Step 1: 写入失败单测**

覆盖旧 `end` 回退、CJK／英文分词、进度 0/1 边界、连续 ID 与真实 preset 样式映射。

- [x] **Step 2: 运行单测确认失败**

Run: `node --test --experimental-strip-types apps/desktop/src/renderer/src/components/__tests__/captionPreviewModel.test.ts`
Expected: 模块不存在而失败。

- [x] **Step 3: 实现样式卡和逐字预览**

样式卡展示实际 preset 文本色、强调色、底块、圆角、描边和 motion；预览支持播放、暂停、重播和当前字索引，使用 `requestAnimationFrame`，卸载时取消，避免后台计时器泄漏。

- [x] **Step 4: 运行单测与类型检查**

Run: `node --test --experimental-strip-types apps/desktop/src/renderer/src/components/__tests__/captionPreviewModel.test.ts && pnpm typecheck`
Expected: 单测通过，TypeScript 零错误。

### Task 3: 批量字幕编辑面板与 MCP 联调

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/InspectorCaptions.tsx`
- Modify: `schemas/mcp-tools.ssot.json`
- Modify: `scripts/mcp-e2e-selftest.mjs`
- Modify: `scripts/ui-e2e-selftest.mjs`

**Interfaces:**

- `find_replace`：全部或选中字幕，预览数量后应用。
- `retime`：全部或选中字幕按秒平移。
- `split`：选中项按播放头时间拆分。
- `merge`：连续选中项合并。
- `update_text`：行内编辑失焦提交；所有操作一次 Undo。

- [x] **Step 1: 添加失败 MCP/UI 断言**

验证 dry-run 不修改、查找替换、时间平移、拆分合并、行内编辑、撤销、样式卡播放及旧工程兼容。

- [x] **Step 2: 运行专项确认失败**

Run: `node scripts/ui-e2e-selftest.mjs --caption-editor-only`
Expected: 新面板或操作未实现而失败。

- [x] **Step 3: 实现面板和真实调用**

UI 选择稳定 ID；操作后读取 `updatedRoomJson` 并规范化；错误以 toast 显示，不清空原字幕。

- [x] **Step 4: 复验专项和 MCP**

Run: `node scripts/ui-e2e-selftest.mjs --caption-editor-only && pnpm test:mcp:full`
Expected: 新 UI 专项通过，151/151 工具全部调用成功。

### Task 4: 全量验收与归档

**Files:**
- Modify: `docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md`
- Modify: `docs/INDEX.md`
- Modify: `docs/计划/INDEX.md`
- Create: `docs/测试/81-DirectCut-字幕工作台升级验收报告.md`
- Modify: `docs/测试/INDEX.md`
- Modify: `AGENTS.md`

- [x] **Step 1: 静态与前端检查**

Run: `node scripts/codegen-mcp-schema.mjs --check --strict-cpp && node scripts/check-studio-i18n.mjs && node scripts/check-testid-conflicts.mjs && pnpm test:unit && pnpm typecheck && pnpm build`
Expected: 全部通过。

- [x] **Step 2: 原生串行验收**

Run: `cmake --build native/build --config Release --target directcut-cli -j 4 && native/build/cli/Release/directcut-cli.exe --selftest && cmake --build native/build-studio --config Release --target directstudio-cli -j 4 && native/build-studio/studio_cli/Release/directstudio-cli.exe --selftest && cmake --build native/build-addon --config Release --target directcut_addon -j 4`
Expected: 构建成功，原生自测零失败；若插件被运行中的桌面锁定，使用 NTFS 热改名替换。

- [x] **Step 3: 真实 MCP 与 UI 验收**

Run: `pnpm mcp:check && pnpm test:mcp:full && node scripts/ui-e2e-selftest.mjs --caption-editor-only && pnpm test:ui`
Expected: 工具覆盖、专项和完整 UI 均通过，0 未解释异常。
Actual: MCP 探活、HTTP MCP 133/133、字幕专项 1/1 与完整 UI 63/63 全部通过；M33/M34/M40 均通过，`exceptions=0 consoleErrors=0`，证据见 [测试 81](../测试/81-DirectCut-字幕工作台升级验收报告.md)。

- [x] **Step 4: 发版与文档检查**

Run: `node scripts/make-icon.mjs --check && pnpm release:dry-run && git diff --check`
Expected: `DRY-RUN OK (v2.12.0)`、`forbidden=0`，更新测试基线和文档索引，清理临时探针与测试产物。
