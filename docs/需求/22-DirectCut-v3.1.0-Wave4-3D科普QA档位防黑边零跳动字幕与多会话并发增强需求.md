# DirectCut v3.1.0 Wave 4：3D 科普 QA 档位、防黑边推镜、零跳动字幕与多会话并发增强需求（`DC-F39` ～ `DC-F44`）

- **文档版本**：`v3.1.0-wave4`
- **日期**：`2027-01-02`
- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **状态**：已审核拍板（全量落地 `DC-F39` ～ `DC-F44`，`set_transform` 采用选项 A：`fill_clip: true` 向后兼容 + 全局逐帧防露黑边动态钳制）
- **基线前提**：紧接 `4d8fa17`（`DC-F33` ～ `DC-F38`，SSOT **154** 主工具）增量实施，**0 新增工具膨胀（保持 154 工具）**，严守文件行数上限与存量巨文件只减不增棘轮。

---

## 一、背景与真实生产痛点（YouTube 3D 科普 + 多会话并发 + 跨模块实测）

在完成抖音双语动画批量生产线升级（`DC-F33` ～ `DC-F38`）后，回溯 YouTube 9:16 3D 机械科普（`H1-04` / `H1-05` / `H1-06-OG`）、多会话并发剪片、100 支运镜压测与活人感实拍记录，识别出 6 项尚未立项的高价值原生缺口：

| 编号 | 优先级 | 真实痛点与源码根因 | 验收目标 |
| :---: | :---: | :--- | :--- |
| **DC-F39** | **P0** | `verify_export_qa` 仅按实拍人像扣分，把 3D 铜/土层误判为 `OIL_GLARE_HIGH`、把刻意设计的幕间跳切误判为 `CUT_COLOR_DRIFT`、把匀速推镜误判为 `STATIC_SHOT_TOO_LONG`，好片被判 `score=0`；缺少手机 UI 三色安全区叠层板与 `.srt` 对照脚本核对。 | 新增 `profile`（`live_action` 默认 / `3d_explainer` / `animation` / `infographic`）、`safe_zone_overlay`（`none` / `youtube_shorts` / `douyin`）与 `srt_path` + `reference_script` 逐词核对，3D 科普片零误报并通过 QA。 |
| **DC-F40** | **P0** | `set_transform` 缺省 `zoom_seconds` 仅动前 `25%`（`0.5–2.0s`），后 `75%` 突停；`zoom="out"` 播至尾帧 `scale → 1.0` 时偏心偏移未随实时缩放回中，导致结尾露黑边；`get_frame` / `view_contact_sheet` 无法直接叠手机 UI 安全区预览。 | `set_transform` 新增 `fill_clip: true` 铺满全片段（默认不破坏旧单测）；渲染层按当前帧实时 `cur_scale` 做动态防露黑边钳制（覆盖 `zoom="out"` 与 `scale=1.0, zoom_from>1`）；`get_frame` / `view_contact_sheet` 接入 `safe_zone_overlay`。 |
| **DC-F41** | **P0** | `text_renderer.cpp` 渲染字幕时未读取 `style.max_chars_per_line`（竖屏硬回落 `26` 列导致强行劈行）；`word_pop`/`karaoke_pulse` 会放大当前词引起整行宽高抖动；`set_captions` 重传 `preset` 或漏传 `clip_ids`/`pill_bg` 会静默重置黑底与音频轨 `captioned`。 | 渲染器优先尊重 `style.max_chars_per_line`；新增纯变色无跳动 `motion: "color_only"`（`hl_scale=1.0`）与 `us_shorts_static` 预设（共 `32` 套原生/桌面同步）；局部样式更新不覆写已有 `pill_bg` / `max_chars_per_line` / `captioned`。 |
| **DC-F42** | **P1** | 无头 `directcut-cli --mcp-serve` 就绪日志只打 `stderr` 且依赖 `stdin` 阻塞（无管道即 EOF 退出）；`add_clip` 不能传 `path` 一步上轨；`add_clip` / `add_title` / `add_solid` / `split_clip` 返回字段不统一。 | `--mcp-serve` 新增 `--ready-file <path>`、`--ready-json`（`stdout` 一行 JSON）与 `--keep-alive`；`add_clip` 支持 `path` 一步幂等入库上轨；`add_clip`/`add_title`/`split_clip` 补顶层 `clip_id`/`clip_ids`，`add_solid(envelope=true)` 返回统一对象且兼容默认数组。 |
| **DC-F43** | **P1** | `lint_h3_prompt` 用无词边界子串 `find("no music")` 误杀 `"piano music"`，且缺油光/颗粒毒词与三段头校验；内置 `Kokoro ONNX` 英文规则 G2P 缺高频词例外表且默认语速偏快；`directorPresets.ts` `char-lifelike-natural` 缺中近景与穿搭锚点；`resolve_ideogram_skin_lora_path` 仅认单键名。 | `lint_h3_prompt` 改严格英文词边界匹配并增补毒词/三段头提示；`Kokoro` 增补独立英文高频词与双字母辅音 G2P 例外辞典及温和默认语速校准；`char-lifelike-natural` 补中近景与自然穿搭；`skin_lora` 兼容多键名。 |
| **DC-F44** | **P1** | 多任务并发时后台 DirectCut/Tela 显存占用不可一眼可见，释显存分散在 Tela / Voice / Music 三个工具中。 | `get_workspace_state` 注入 `gpu_live` 与常驻模型槽位摘要；`manage_engine` 新增 `action: "release_vram"` 一键联动软释 Tela + Voice + Music + Qwen Aligner 显存并返回释放前后 MB 对比。 |

---

## 二、兼容与工程硬红线

1. **0 新增工具膨胀**：全部能力以向后兼容的可选参数/Action 扩展既有 **154** 个 SSOT 工具；单工具 Schema JSON 严格 `< 8000B`。
2. **向后兼容零破坏**：`verify_export_qa` 默认 `profile="live_action"`；`set_transform` 未传 `fill_clip` 时维持原 `zoom_seconds` 默认值；`add_solid` 未传 `envelope: true` 时维持数组返回；`generate_speech` 显式传 `speed` 时优先尊重点传。
3. **模块化与棘轮红线**：新增 C++ 文件 `≤ 1,000` 行、新增 TS/测试文件 `≤ 800` 行，全仓通过 `scripts/check-file-size.mjs` 零膨胀校验。
4. **全栈验收闭环**：通过 5 项静态门禁、原生 `--selftest`、前端 `test:unit && typecheck && build`、`pnpm mcp:check`、`pnpm test:mcp` 及 9:16 真实样片目视核验（安全区板、零黑边拉镜、零跳动字幕、3D 科普档 QA 评分）。
