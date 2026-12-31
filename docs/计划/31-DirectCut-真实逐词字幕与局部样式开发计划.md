# DirectCut 真实逐词字幕与局部样式 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`（当前会话内联执行）。Steps use checkbox (`- [x]`) syntax for tracking.

> **当前状态：已完成验收。** 原生 375/375、DirectStudio 84/84、前端 298/298、HTTP MCP 135/135、完整 UI 65/65 与 M40 专项均通过，详见 [测试 82](../测试/82-DirectCut-逐词字幕内容库与剪映工程兼容验收报告.md)。

**Goal:** 让字幕覆盖项保存真实逐词时间和局部颜色、字重、字号倍率，并在预览、原生渲染、批量编辑和工程往返中保持一致。

**Architecture:** 复用 `CaptionTrack.overrides` 和 `ResolvedCaptionCue.words`，在 `CaptionOverride` 增加可选 `words`。旧字幕继续使用等时插值；有逐词数据时使用绝对秒。DirectWrite 通过文本 range 应用局部样式，继续扩展 `set_captions`，工具总数保持 151。

**Tech Stack:** C++20、nlohmann/json、DirectWrite、React 19、TypeScript、Node `node:test`、现有 MCP/CLI/CDP 自测。

## Global Constraints

- 旧 `{time,text}` 与本轮前的 `{id,time,end,text}` 全部可读；`words` 缺省时行为不变。
- `color` 使用 `#RRGGBBAA`，`fontWeight` 为 `100..900`，`fontScale` 为 `0.5..2.0`。
- 文本替换导致原逐词映射失效时清空 `words`，回退到旧的等时估算，不保留错误时间。
- 时间平移、裁剪、拆分和合并必须同步逐词时间；不得写出 NaN、负时长或越界样式。
- SRT/WebVTT 继续导出文本与时间区间，不声称保存逐词富样式。
- 不提交、不推送，除非用户另行明确要求。

---

### Task 1: 模型、持久化与真实逐词解析

**Files:**
- Modify: `native/core/include/directcut/types.hpp`
- Modify: `native/media/include/directcut/text_renderer.hpp`
- Modify: `native/core/src/room_io.cpp`
- Modify: `native/media/src/text_renderer.cpp`
- Modify: `native/ai/src/media_intelligence.cpp`
- Modify: `native/mcp/src/mcp_engine.cpp`
- Modify: `native/mcp/src/mcp_tools_effects_export.cpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Modify: `apps/desktop/src/renderer/src/types/project.ts`
- Test: `native/cli/src/main.cpp`

**Interfaces:**

```cpp
struct CaptionWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
    std::optional<RGBA> color;
    std::optional<int> font_weight;
    std::optional<double> font_scale;
};

struct CaptionOverride {
    double time = 0.0;
    std::string text;
    std::optional<std::string> id;
    std::optional<double> end;
    std::optional<std::vector<CaptionWord>> words;
};
```

- [x] **Step 1: 添加 `CAPTION_EDITOR_V2.model_roundtrip_and_real_timestamps` 失败断言**

覆盖字段读写、真实 active word、旧数据回退、时间平移、裁剪和 ASR 覆盖项逐词映射。

- [x] **Step 2: 运行 DirectCut 原生自测确认新断言失败**

Run: `cmake --build native/build --config Release --target directcut-cli -j 4 && native/build/cli/Release/directcut-cli.exe --selftest`
Expected: 新断言因 `words` 尚不存在而失败。

- [x] **Step 3: 实现可选模型与 JSON 读写**

把 `CaptionWord` 移入共享 `types.hpp`，移除 `text_renderer.hpp` 的重复定义；`room_io` 仅在有逐词数据时写入 `words`。MCP 以 `at` 输出覆盖项开始时间，以 `start/end` 输出逐词时间。

- [x] **Step 4: 接入真实逐词解析与 ASR 输出**

显式 `words` 优先于等时插值；文本修正与逐词数据不一致时回退旧路径。`apply_transcript_to_captions` 同步保存每组词的时间与文本。

- [x] **Step 5: 运行原生与 SSOT 回归**

Run: `node scripts/codegen-mcp-schema.mjs --check --strict-cpp && native/build/cli/Release/directcut-cli.exe --selftest`
Expected: 新旧断言全部通过，工具数为 151。

### Task 2: 局部样式原生渲染与批量操作

**Files:**
- Modify: `native/media/src/text_renderer.cpp`
- Modify: `native/mcp/src/mcp_tools_effects_export.cpp`
- Modify: `native/core/src/editor_model.cpp`
- Modify: `native/core/include/directcut/types.hpp`
- Test: `native/cli/src/main.cpp`

**Interfaces:**

```cpp
struct CaptionWordStyleRange {
    uint32_t utf16_start = 0;
    uint32_t utf16_length = 0;
    std::optional<RGBA> color;
    std::optional<int> font_weight;
    std::optional<double> font_scale;
};
```

- [x] **Step 1: 添加 `CAPTION_EDITOR_V2.word_style_render_and_edit_invariants` 失败断言**

构造两个不同颜色的逐词样式，验证真实像素差异、局部字重/字号、缓存键隔离、拆分合并、时间平移及文本修改后的回退。

- [x] **Step 2: 运行新断言确认失败**

Expected: 逐词样式未影响渲染或批量操作丢失字段。

- [x] **Step 3: 实现 DirectWrite 文本 range 样式**

把逐词 UTF-8 token 映射为 UTF-16 range，设置 brush、font weight 和 font size；卡拉 OK 当前词高亮最后应用。缓存键包含所有局部样式，空样式走原快速路径。

- [x] **Step 4: 保持编辑不变式并复验**

`retime` 同步所有词；`split` 按时间分配词；`merge` 保留完整词序列；`find_replace/update_text` 仅对实际修改文本的条目清空 `words`。

### Task 3: 桌面预览、逐词编辑与全量验收

**Files:**
- Modify: `apps/desktop/src/renderer/src/types/project.ts`
- Modify: `apps/desktop/src/renderer/src/components/captionPreviewModel.ts`
- Modify: `apps/desktop/src/renderer/src/components/CaptionPreview.tsx`
- Modify: `apps/desktop/src/renderer/src/components/InspectorCaptions.tsx`
- Modify: `apps/desktop/src/renderer/src/styles/theme.css`
- Test: `apps/desktop/src/renderer/src/components/__tests__/captionPreviewModel.test.ts`
- Test: `scripts/mcp-e2e-selftest.mjs`
- Test: `scripts/ui-e2e-selftest.mjs`

**Interfaces:**

```ts
interface CaptionWord {
  start: number
  end: number
  text: string
  color?: string
  fontWeight?: number
  fontScale?: number
}
```

- [x] **Step 1: 添加失败单测与 MCP/UI 回归**

单测覆盖真实时间选词、局部样式、平移和旧数据；MCP 验证持久化与编辑；CDP 使用真实时间验证当前词和局部颜色。

- [x] **Step 2: 实现真实逐词预览与编辑**

预览使用 `override.words`，显示当前词并应用局部样式；允许通过 MCP 输入逐词数据，文本编辑后明确回退到自动时序。

- [x] **Step 3: 运行前端与协议门禁**

Run: `pnpm test:unit && pnpm typecheck && pnpm build && pnpm mcp:check && pnpm test:mcp:full && node scripts/ui-e2e-selftest.mjs --caption-editor-only && pnpm test:ui`
Expected: 全部通过，零未解释异常。

- [x] **Step 4: 文档与发版检查**

Run: `node scripts/make-icon.mjs --check && pnpm release:dry-run && git diff --check`
Expected: `DRY-RUN OK (v2.12.0)`、`forbidden=0`，更新需求、索引和测试报告。
