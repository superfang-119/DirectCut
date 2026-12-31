# DirectCut 剪映工程导入与兼容降级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`（当前会话内联执行）。Steps use checkbox (`- [x]`) syntax for tracking.

> **当前状态：已完成验收。** 原生 375/375、DirectStudio 84/84、前端 298/298、HTTP MCP 135/135、完整 UI 65/65 与 M42 专项均通过，详见 [测试 82](../测试/82-DirectCut-逐词字幕内容库与剪映工程兼容验收报告.md)。

**Goal:** 将常见明文剪映/CapCut 草稿安全导入为可另存的 DirectCut 工程，保留媒体、轨道、时间、速度、基础变换和文本，并给出明确降级报告。

**Architecture:** 在 `native/core` 新增独立 `capcut_import` 解析器，`open_project` 自动识别草稿目录、`draft_content.json` 和 `draft_info.json`，支持 `dryRun`。导入工程路径留空，避免自动保存覆盖来源。桌面打开与外部文件读取共用同一 MCP 转换路径，工具总数保持 151。

**Tech Stack:** C++20、nlohmann/json、Electron、React 19、TypeScript、现有 MCP/CLI/CDP 自测。

## Global Constraints

- 只读明文草稿，不修改源 JSON，不处理加密或无法识别的格式；失败时明确报错。
- 时间统一从微秒转为秒；`target_timerange` 决定时间线，`source_timerange` 决定源内裁剪，速度保留数值。
- 支持视频、图片、音频和文本的基础映射；缺失媒体保留可诊断条目与警告。
- 未映射的特效、转场、蒙版、动画、关键帧和富文本逐 range 样式必须进入降级报告，不得伪报无损。
- 保持 `.room/.dcut/.dstudio` 既有兼容路径和 151 个 MCP 工具。
- 不提交、不推送，除非用户另行明确要求。

---

### Task 1: 草稿解析、降级报告与 dry-run

**Files:**
- Create: `native/core/include/directcut/capcut_import.hpp`
- Create: `native/core/src/capcut_import.cpp`
- Modify: `native/core/CMakeLists.txt`
- Modify: `native/mcp/src/mcp_engine.cpp`
- Modify: `schemas/mcp-tools.ssot.json`
- Test: `native/cli/src/main.cpp`

**Interfaces:**

```cpp
struct CapCutImportResult {
    SavedDocument document;
    nlohmann::json report;
    std::string title;
};

bool is_capcut_project_path(const std::string& path);
CapCutImportResult import_capcut_project(const std::string& path);
```

`report` 包含 `sourceFormat`、`assetCount`、`clipCount`、`captionCount`、`missingAssets`、`warnings[]`；每项 warning 包含 `code`、`message` 和可用的 `segmentId`。

- [x] **Step 1: 添加 `CAPCUT_IMPORT_V1.native_dry_run_roundtrip_and_degrade` 失败断言**

构造视频、音频、图片、文本、速度/变换、缺失媒体和未支持效果的草稿，验证微秒转换、基础映射、警告、dry-run 不改工程及源文件哈希不变。

- [x] **Step 2: 运行原生自测确认失败**

Expected: 当前 `open_project` 不支持剪映草稿。

- [x] **Step 3: 实现独立解析器与 `open_project` 接入**

目录自动选择 `draft_content.json` / `draft_info.json`；`dryRun=true` 只返回报告。正式导入设置 `project_file_path_=''` 和 `<name>.dcut` 标题，保留素材引用，不回写来源。

- [x] **Step 4: 运行原生与 SSOT 回归**

Run: `node scripts/codegen-mcp-schema.mjs --check --strict-cpp && native/build/cli/Release/directcut-cli.exe --selftest`
Expected: 新旧断言全部通过，151 个工具。

### Task 2: 桌面打开、最近工程与真实 UI

**Files:**
- Modify: `apps/desktop/src/main/index.ts`
- Modify: `apps/desktop/src/shared/brand.ts`
- Modify: `apps/desktop/src/preload/index.d.ts`
- Modify: `apps/desktop/src/renderer/src/hooks/useProjectTabs.ts`
- Modify: `apps/desktop/src/renderer/src/types/project.ts`
- Test: `scripts/mcp-e2e-selftest.mjs`
- Test: `scripts/ui-e2e-selftest.mjs`

**Interfaces:**

```ts
interface ProjectImportReport {
  sourceFormat: 'capcut_draft'
  assetCount: number
  clipCount: number
  captionCount: number
  missingAssets: string[]
  warnings: Array<{ code: string; message: string; segmentId?: string }>
}
```

- [x] **Step 1: 添加失败 MCP/UI 回归**

`CAPCUT_IMPORT_V1.http_dry_run_import_and_source_readonly` 验证原工程不变、正式导入和源文件只读；`M42_capcut_import_preview_apply_and_degrade` 验证打开后的素材、字幕、画幅、降级提示与未保存路径。

- [x] **Step 2: 实现桌面统一导入**

打开对话框接受草稿 JSON；读取时调用 `open_project`，返回转换后的 `updatedRoomJson`、`sourceFilePath`、标题和报告。Renderer 的导入路径为空，最近工程可以重新导入，显示真实导入数量与降级数量。

- [x] **Step 3: 运行全栈门禁**

Run: `pnpm test:unit && pnpm typecheck && pnpm build && pnpm mcp:check && pnpm test:mcp:full && node scripts/ui-e2e-selftest.mjs --capcut-import-only && pnpm test:ui`
Expected: 全部通过，零未解释异常。

- [x] **Step 4: 文档与发版检查**

Run: `node scripts/make-icon.mjs --check && pnpm release:dry-run && git diff --check`
Expected: `DRY-RUN OK (v2.12.0)`、`forbidden=0`，更新需求、索引和测试报告。
