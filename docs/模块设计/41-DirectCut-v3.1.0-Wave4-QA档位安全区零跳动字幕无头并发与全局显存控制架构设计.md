# DirectCut v3.1.0 Wave 4：QA 档位、安全区叠层、零跳动字幕、无头并发与全局显存控制架构设计（`DC-F39` ～ `DC-F44`）

- **文档版本**：`v3.1.0-wave4`
- **日期**：`2027-01-02`
- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **对应需求**：[需求 22](../需求/22-DirectCut-v3.1.0-Wave4-3D科普QA档位防黑边零跳动字幕与多会话并发增强需求.md)

---

## 一、模块化拆分蓝图（严守单文件行数上限与巨文件棘轮）

| 模块 | 新增独立文件 | 薄装配挂载点 | 核心职责 |
| :--- | :--- | :--- | :--- |
| **安全区叠层 + `.srt` 脚本核对 + QA 场景档位**（`DC-F39` / `DC-F40`） | `native/media/include/directcut/safe_zone_overlay.hpp`<br>`native/media/src/safe_zone_overlay.cpp` | `export_qa.cpp`、`export_qa_v31.cpp`、`mcp_tools_export_qa.cpp`、`mcp_tools_effects_export.cpp` (`get_frame`)、`mcp_tools_v190.cpp` (`view_contact_sheet`) | ① 共享 9:16 手机 UI 三色安全区遮挡板绘制（`youtube_shorts`：顶部蓝区/右侧红区/底部橙区；`douyin`：顶部搜索蓝区/右侧互动红区/底部文案橙区）；② `.srt` 解析与 `reference_script` 规范化逐词 LCS Diff（报漏词/错词/多词与准确率）；③ `ExportQaOptions::profile` 档位规则（`3d_explainer` / `animation` / `infographic` 关闭人脸油光/肤色高光与跨幕撞色惩罚，放宽平稳推镜静态阈值）。 |
| **满段推镜 + 逐帧防露黑边动态钳制**（`DC-F40`） | 复用 `types.hpp` 与 `media_exporter.cpp` | `mcp_tools_effects_export.cpp` (`set_transform`)、`media_exporter.cpp` (`build_frame_layers`) | ① `set_transform` 支持 `fill_clip: true` 将未显式指定 `zoom_seconds` / `x_seconds` / `y_seconds` 铺满 `c.duration`；② `media_exporter.cpp` 将 `fills_canvas` 扩展为 `tf.scale > 1.001 || (tf.zoom && tf.zoom->from.value_or(1.0) > 1.001)`，并按当前帧实时 `layer.scale` 钳制 `layer.offset_x/y ∈ [-(layer.scale-1)*0.5, +(layer.scale-1)*0.5]`（无 mask/rotation/非均匀缩放时），彻底消灭 `zoom="out"` 结尾黑边。 |
| **零跳动字幕 + 修复 `max_chars_per_line` + `us_shorts_static` 预设**（`DC-F41`） | —（定点精修 + 32 套预设双端同步） | `text_renderer.cpp`、`types.hpp`、`mcp_tools_effects_export.cpp`、`captionPresets.ts` | ① `render_caption_layer_rgba` 优先使用 `style.max_chars_per_line` 作为 `wrap_limit`；② `motion: "color_only"` 强制 `extra.hl_scale = 1.0` 仅变色不改字号；③ 新增 `us_shorts_static`（纯白厚黑描边、`pill_bg: false`、`motion: "none"`、竖屏 `y=0.76`、`default_v_max_chars=42`），原生/桌面同步至 `32` 套；④ `set_captions` 局部修改不重置已有 `pill_bg`/`max_chars_per_line`，且在已有 `captioned` 片段且未传 `clip_ids` 时不覆盖现有勾选。 |
| **无头 `--mcp-serve` 与创建接口统一**（`DC-F42`） | `native/cli/src/mcp_serve_runner.hpp` | `native/cli/src/main.cpp`、`native/mcp/src/mcp_tools_timeline.cpp` | ① `--mcp-serve` 支持 `--ready-file <path>`（原子写入 `{ready,port,endpoint,pid}`）、`--ready-json`（`stdout` 输出一行 JSON 并 flush）、`--keep-alive`（注册 SIGINT/SIGTERM 信号等待而非 `getline(cin)`）；② `add_clip` 支持 `path` 自动幂等去重入库并上轨；③ `add_clip` / `add_title` / `split_clip` 统一附加顶层 `clip_id` & `clip_ids`，`add_solid(envelope=true)` 返回 `{clip_id, clip_ids, clips}`。 |
| **AI 制片三小项精修**（`DC-F43`） | `native/ai/src/kokoro_en_lexicon.hpp` | `native/studio/src/prompt_compiler.cpp`、`native/ai/src/neural_tts.cpp`、`apps/desktop/src/renderer/src/studio/directorPresets.ts` | ① `lint_h3_prompt` 使用严格 ASCII 词边界匹配修复 `"piano music"` 误杀，并增补油光/颗粒毒词告警与长提示词三段头建议；② `resolve_ideogram_skin_lora_path` 兼容 `ideogram_skin_lora`/`ideogramSkinLora`/`skin_lora`；③ `kokoro_en_lexicon.hpp` 提供 120+ 常用科普/英语高频例外词与双字母辅音 G2P，且未显式传 `speed` 时按语言温和校准（`zh: 0.90 / en: 0.95`）；④ `char-lifelike-natural` 增加中近景景别与日常自然穿搭锚点。 |
| **全局显存观测与一键软释放**（`DC-F44`） | `apps/desktop/src/main/vramController.ts` | `apps/desktop/src/main/mcpDesktopBridge.ts`、`native/mcp/src/mcp_tools_studio_bridge.cpp` | ① `get_workspace_state` 在桌面桥接层自动注入 `gpu_live` + `vram_slots`（Tela / Voice / Music / Aligner 常驻状态）；② `manage_engine(action="release_vram")` 一键联动软释四路常驻模型（Tela `/free` + Voice `unload('all')` + Music `unload` + Aligner 卸载），返回 `{ok, vram_before_mb, vram_after_mb, freed_mb, released_slots}`；无头 C++ 侧同样返回结构化释显存结果。 |

---

## 二、手机 UI 三色安全区坐标契约（9:16 归一化画布）

| 平台预设 | 顶部安全区（蓝色半透框） | 右侧互动栏（红色半透框） | 底部文案/进度区（橙色半透框） |
| :--- | :--- | :--- | :--- |
| **`youtube_shorts`** | `y ∈ [0.00, 0.12]` | `x ∈ [0.84, 1.00], y ∈ [0.42, 0.86]` | `y ∈ [0.82, 1.00]` |
| **`douyin`** | `y ∈ [0.00, 0.105]` | `x ∈ [0.84, 1.00], y ∈ [0.40, 0.85]` | `y ∈ [0.80, 1.00]` |

- 横屏（`width >= height`）自动降级为广播 Title/Action 安全框（5% / 10% 细框），避免在 16:9 画面误画竖屏栏。
- 叠层仅作用于预览/QA 图像副本（`get_frame` / `view_contact_sheet` / `verify_export_qa` 联系表），**绝不污染成片渲染帧**。

---

## 三、测试与验收分层

1. **原生单测**：新建 `native/cli/src/v31_wave4_tests.hpp` 覆盖 `DC-F39` ～ `DC-F44` 全部断言（含 3D 科普 QA 档位对比、`.srt` 漏词/错词检出、`zoom="out"` 尾帧逐像素无黑边、`max_chars_per_line=42` 不劈行、`color_only` 零宽度抖动、`--mcp-serve --ready-file --keep-alive`、`add_clip(path)`、`lint_h3_prompt("piano music")` 不误杀、Kokoro 英文例外词 G2P）。
2. **前端单测**：新建 `apps/desktop/src/main/__tests__/vramController.test.ts` 验证 `get_workspace_state` 显存快照融合与 `manage_engine(action="release_vram")` 全槽软释逻辑；同步验证 `32` 套字幕预设双端一致。
3. **HTTP MCP E2E**：新建 `scripts/mcp-e2e-v31-wave4.mjs` 并接入 `scripts/mcp-e2e-selftest.mjs` 验证完整 154 工具端到端协议覆盖。
4. **9:16 真实样片目视复审**：生成并肉眼检查 `youtube_shorts` / `douyin` 三色安全区叠加帧、`zoom="out"` 首/中/尾帧无黑边、`color_only` 纯变色字幕帧与 3D 科普档 QA 联系表。
