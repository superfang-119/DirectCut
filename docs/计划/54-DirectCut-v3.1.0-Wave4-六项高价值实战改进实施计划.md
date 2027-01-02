# DirectCut v3.1.0 Wave 4：六项高价值实战改进实施计划（`DC-F39` ～ `DC-F44`）

- **日期**：`2027-01-02`
- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **前置基线**：`4d8fa17`（`DC-F33` ～ `DC-F38` 原子提交，SSOT 154 工具）
- **对应需求 / 设计**：[需求 22](../需求/22-DirectCut-v3.1.0-Wave4-3D科普QA档位防黑边零跳动字幕与多会话并发增强需求.md) · [模块设计 41](../模块设计/41-DirectCut-v3.1.0-Wave4-QA档位安全区零跳动字幕无头并发与全局显存控制架构设计.md)

---

## 分阶段执行清单

1. **Step 1 — SSOT 契约更新（0 新增工具，保持 154 工具）**
   - 在 `schemas/mcp-tools.ssot.json` 扩展 `verify_export_qa`、`set_transform`、`get_frame`、`view_contact_sheet`、`set_captions`、`add_clip`、`add_solid`、`manage_engine` 参数定义；运行 `node scripts/codegen-mcp-schema.mjs --write` 并核验 `154/154` 同步及单工具 JSON `< 8000B`。
2. **Step 2 — 原生 C++20 引擎实现（`DC-F39` ～ `DC-F43` + `DC-F44` 无头兜底）**
   - 新建 `safe_zone_overlay.{hpp,cpp}`、`mcp_serve_runner.hpp`、`kokoro_en_lexicon.hpp`；
   - 接入 `export_qa.cpp` / `export_qa_v31.cpp` / `mcp_tools_export_qa.cpp`、`media_exporter.cpp`、`text_renderer.cpp`、`mcp_tools_effects_export.cpp`、`mcp_tools_v190.cpp`、`mcp_tools_timeline.cpp`、`main.cpp`、`prompt_compiler.cpp`、`neural_tts.cpp`、`mcp_tools_studio_bridge.cpp`。
3. **Step 3 — 桌面端实现（`DC-F43` 人像预设 + `DC-F41` 32 预设同步 + `DC-F44` 全局显存控制）**
   - 新建 `apps/desktop/src/main/vramController.ts` 接入 `mcpDesktopBridge.ts`（`get_workspace_state` 与 `manage_engine(action='release_vram')`）；
   - 更新 `directorPresets.ts` 与字幕预设目录同步至 `32` 套（新增 `us_shorts_static`）。
4. **Step 4 — 全栈构建、自动化测试与 9:16 真实样片目视复审**
   - 新增 `native/cli/src/v31_wave4_tests.hpp`、`scripts/mcp-e2e-v31-wave4.mjs`、`apps/desktop/src/main/__tests__/vramController.test.ts`；
   - 串行编译 CLI 与 `directcut_core.node`（`-j 4`，绝不杀用户桌面窗口）；
   - 跑完 5 项静态门禁、原生 `--selftest`、制片 `studio:selftest`、前端 `test:unit && typecheck && build`、`pnpm mcp:check`、`pnpm test:mcp` 及 9:16 样片实拍目视验收。
5. **Step 5 — 归档报告与同步全局技能/规则及个人知识库**
   - 归档 `docs/测试/108-*.md` 并同步全库 `INDEX.md`；
   - 同步全局 DirectCut / H3 技能与规则及个人知识库 `40-项目/DirectCut.md`。
