# DirectCut 统一创作内容库与精选字幕包 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`（当前会话内联执行）。Steps use checkbox (`- [x]`) syntax for tracking.

> **当前状态：已完成验收。** 原生 375/375、DirectStudio 84/84、前端 298/298、HTTP MCP 135/135、完整 UI 65/65 与 M41 专项均通过，详见 [测试 82](../测试/82-DirectCut-逐词字幕内容库与剪映工程兼容验收报告.md)。

**Goal:** 在现有视觉库中提供可搜索、可按用途筛选、可预览并直接应用的字幕内容库，同时保持原生与桌面预设一致。

**Architecture:** 扩展 `CaptionPresetSpec` 和 `CAPTION_STYLE_PRESETS`，原生 23 套基础上新增 8 套用途预设；桌面补齐 4 套既有思源预设后达到同一 31 套。`VisualGalleryModal` 新增 `captions` 标签，应用继续通过 `set_captions`，不新增工具。

**Tech Stack:** C++20、React 19、TypeScript、Node `node:test`、现有 MCP/CLI/CDP 自测。

## Global Constraints

- 保持版本 `2.12.0` 和 151 个 MCP 工具；不改变旧预设 ID 或旧工程样式。
- 新内容使用现有 OFL 字体和本地渲染，不增加模型权重或在线素材依赖。
- 分类用于浏览，不影响渲染；原生和桌面必须同步所有 31 个 ID。
- 不提交、不推送，除非用户另行明确要求。

---

### Task 1: 用途化预设目录与原生渲染

**Files:**
- Modify: `native/media/include/directcut/text_renderer.hpp`
- Modify: `native/media/src/text_renderer.cpp`
- Modify: `native/core/include/directcut/types.hpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Test: `native/cli/src/main.cpp`

**Interfaces:**

```cpp
struct CaptionPresetSpec {
    // Existing fields stay unchanged.
    std::string category = "classic";
};
```

新增 ID：`creator_lower_third`、`podcast_voice`、`lecture_board`、`product_spotlight`、`lyric_stage`、`documentary_lower`、`live_commentary`、`minimal_subtitle`。

- [x] **Step 1: 添加 `CONTENT_LIBRARY_V1.caption_packs_31_and_pixel_diff` 失败断言**

验证 31 个唯一 ID、8 个新分类、MCP 编目、预设实际渲染和旧预设兼容。

- [x] **Step 2: 运行原生自测确认失败**

Expected: 目录仍为 23，新 ID 未注册。

- [x] **Step 3: 实现 8 套用途预设并复验**

覆盖社交、播客、教育、电商、音乐、电影六类场景；每套具有实际颜色、描边/底块、字号、位置和 motion。

### Task 2: 视觉库分类搜索与真实应用

**Files:**
- Create: `apps/desktop/src/renderer/src/components/captionLibraryModel.ts`
- Create: `apps/desktop/src/renderer/src/components/__tests__/captionLibraryModel.test.ts`
- Modify: `apps/desktop/src/shared/wave2Catalog.ts`
- Modify: `apps/desktop/src/renderer/src/components/VisualGalleryModal.tsx`
- Modify: `apps/desktop/src/renderer/src/components/AppModalsHost.tsx`
- Modify: `apps/desktop/src/renderer/src/App.tsx`
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/src/renderer/src/styles/theme.css`
- Test: `scripts/mcp-e2e-selftest.mjs`
- Test: `scripts/ui-e2e-selftest.mjs`

**Interfaces:**

```ts
type CaptionLibraryCategory = 'classic' | 'social' | 'podcast' | 'cinema' | 'education' | 'commerce' | 'music'

function captionPresetCategory(id: string): CaptionLibraryCategory
function filterCaptionPresets(
  presets: readonly CaptionStylePresetDef[],
  category: CaptionLibraryCategory | 'all',
  query: string
): readonly CaptionStylePresetDef[]
```

- [x] **Step 1: 添加失败单测与 UI 回归**

验证 31 套唯一 ID、分类、中文/英文/ID 搜索、空结果、预设样式映射。CDP 新增 `M41_content_library_search_filter_and_apply` 和 `--content-library-only`。

- [x] **Step 2: 实现统一目录与视觉库标签**

`gallery-tab-captions` 提供用途筛选、全局搜索、真实 preset 预览和当前选中态。点击后通过 `set_captions` 应用并更新工程。

- [x] **Step 3: 运行全栈门禁**

Run: `pnpm test:unit && pnpm typecheck && pnpm build && pnpm mcp:check && pnpm test:mcp:full && node scripts/ui-e2e-selftest.mjs --content-library-only && pnpm test:ui`
Expected: 全部通过，零未解释异常。

- [x] **Step 4: 文档与发版检查**

Run: `node scripts/make-icon.mjs --check && pnpm release:dry-run && git diff --check`
Expected: `DRY-RUN OK (v2.12.0)`、`forbidden=0`，更新需求、索引和测试报告。
