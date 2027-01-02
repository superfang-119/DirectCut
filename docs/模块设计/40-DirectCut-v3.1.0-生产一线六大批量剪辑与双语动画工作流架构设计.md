# DirectCut v3.1.0 生产一线六大批量剪辑与双语动画工作流架构设计（`DC-F33` ～ `DC-F38`）

- **作者**：方知微 (Fang Zhiwei) (`@superfang119`)
- **日期**：2027-01-02
- **对应需求**：[21-DirectCut-v3.1.0-生产一线批量剪辑与双语动画工作流升级需求.md](../需求/21-DirectCut-v3.1.0-生产一线批量剪辑与双语动画工作流升级需求.md)
- **对应计划**：[53-DirectCut-v3.1.0-批量剪辑蓝图对齐拟声与QA六大升级实施计划.md](../计划/53-DirectCut-v3.1.0-批量剪辑蓝图对齐拟声与QA六大升级实施计划.md)
- **验收报告**：[107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md](../测试/107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md)

---

## 一、设计目标与模块化拆分原则

面向几十集连续批量生产的双语动画/短剧/科普真实一线场景，彻底消除以下 6 类工程摩擦，并严格遵循「新增单文件 ≤ 1,000 行（C++）/ ≤ 800 行（TS/脚本）、存量巨文件只减不增」的棘轮红线：

| 编号 | 模块 | 新增独立源文件 | 存量巨文件瘦身效果 |
| :--- | :--- | :--- | :--- |
| **DC-F33** | 单次声明式蓝图 `#153` + 双语独立样式字幕 + Windows 中文路径托管 | `native/core/include/directcut/caption_bilingual_types.hpp`<br/>`native/core/src/caption_style_v31_io.cpp`<br/>`native/media/src/ffmpeg_ass_and_staging.cpp`<br/>`native/mcp/src/mcp_timeline_blueprint.cpp` | `ffmpeg_filter.cpp` `-261` 行；`types.hpp` `-6` 行；`room_io.cpp` `-2` 行 |
| **DC-F34** | 已知剧本强对齐与帧级去头尾静音 `#154` | `native/mcp/src/mcp_script_align.cpp` | `mcp_engine.cpp` `±0` 行 |
| **DC-F35** | 14 款 CC0 动画喜剧拟声 + `place_batch` + 原生自动 Ducking | `native/audio/include/directcut/comedy_sfx_synth.hpp`<br/>`native/audio/src/comedy_sfx_synth.cpp`<br/>`native/mcp/src/mcp_tools_sound_library.cpp` | `mcp_tools_v200.cpp` `-190` 行 |
| **DC-F36** | 避脸爆款渐变三比例封面 + `1440×1440` 评论区闪卡 | `native/mcp/src/mcp_delivery_flashcard.cpp` | `mcp_tools_effects_export.cpp` `-221` 行 |
| **DC-F37** | MCP 会话无感续期 + `import_media`/`list_media` 统一 `assets` 键 | `apps/desktop/src/main/mcpSessionRecovery.ts` | `mcpServer.ts` `-12` 行；`mcp_tools_media_ai.cpp` `-3` 行 |
| **DC-F38** | `verify_export_qa` 头尾声学红线 + 字幕越界审计 + 8 格联系表 | `native/media/include/directcut/export_qa_v31.hpp`<br/>`native/media/src/export_qa_v31.cpp`<br/>`native/mcp/src/mcp_tools_export_qa.cpp` | `mcp_tools_v190.cpp` `-206` 行 |

---

## 二、核心技术架构

### 1. 高级双语独立样式 ASS 与 Windows 非 ASCII 路径托管（`DC-F33`）
- **稀疏数据结构**：`CaptionStyle` 新增 `bilingual_style`（`BilingualCaptionStyle`）、`ass_path`、`margin_v`、`fade_in_ms`、`fade_out_ms`，全部为稀疏可选字段，未设置时零序列化，100% 兼容历史 `.room`/`.dcut` 工程。
- **双样式 `[V4+ Styles]`**：`build_ass_from_project_captions()` 支持两种直出路径：① 若设置 `ass_path`，自动校验 UTF-8 BOM 并原样直通外部 `.ass`；② 若设置 `bilingual_style`，同时输出 `Style: Default`（主语）与 `Style: Secondary`（次语），支持完全独立的字体、字号、描边宽度、阴影、颜色、精确 `MarginV` 与 `{\fad(in,out)}` 淡入淡出，在 `[Events]` 中分层发出 `Layer 0` 与 `Layer 1` 事件。
- **RAII 纯 ASCII 暂存器（`ScopedAsciiFilterStaging`）**：在 `run_ffmpeg_filter_graph()` 与 `MediaExporter` 启动 `libass` 前自动扫描 `ass=` / `subtitles=` 路径；一旦检测到非 ASCII 字符（如中文目录）、空格或未转义 Windows 盘符冒号，自动复制到纯 ASCII 临时目录 `dc_ff_stage/` 并改写为安全转义路径，析构自动清理。

### 2. 单次声明式多轨蓝图 `#153 apply_timeline_blueprint`（`DC-F33`）
- 一次 MCP 调用按序执行：`project` 参数配置 → `media` 去重导入与别名表 → `tracks` 轨配置与 `duck_under` → `clips` 顺序自动游标与联动音频入轨 → `captions` 独立双语样式/内联台词入轨 → 原子 `EditorModel::mutate`（1 步 Undo，异常自动完整回滚）→ 可选 `sfx` 批量落 `A3` 轨 → 可选 `save_projects`（`.dcut` + `.room`）→ 可选同源 `export`（MP4/MOV/WAV）。彻底消除「先 `run_graph` 渲染再手拼工程」的双轨割裂。

### 3. 已知剧本强对齐与帧级头尾去静音 `#154 align_script_to_audio`（`DC-F34`）
- 基于 48kHz 立体声 PCM 的 10ms RMS 能量包络 + 自适应底噪门限 + 静音桥接检测有效人声活跃岛；
- 若传入 `qwen_aligner_url`，严守环回白名单（仅允许 `127.0.0.1` / `localhost`）优先调用本机 `Qwen3-ForcedAligner` 并在不可达时无缝回退本地 RMS+VAD；
- 支持「多镜 1 对 1 映射」与「按音节/词权重分配至活跃语音段」两种策略，锁死标准中英原文零错词并生成词级时间戳 `words`；
- `auto_trim_edges: true` 时依据每镜首个起音 `- pad_head_ms` 与末句尾音 `+ pad_tail_ms` 帧级裁剪 `source_start`/`duration`（同步联动音视频轨）并自动顺次拼紧，同时将对齐后的精确时间戳写入可编辑双语字幕轨。

### 4. 44 音效库（含 14 款 CC0 喜剧拟声）、批量落点与原生自动 Ducking（`DC-F35`）
- `comedy_sfx_synth.cpp` 以纯 C++20 程序化合成 14 款 48kHz 立体声 PCM16 CC0 动画喜剧拟声（零仓库二进制膨胀），首次使用时物化并缓存至 `<ai_cache_root>/ComedySfxCache/`；
- `sound_library` 融合 30 首静态清单素材 + 14 款喜剧拟声共 **44** 首，新增 `action="place_batch"` 一键将整集多点音效落入独立 `A3` 轨（自动建轨并防重叠）；
- `apply_export_bgm_ducking_args` 直接复用原生 `audio_mixer.cpp` 采样级 `Track.duck_under` / `Track.duck_db` 侧链自动压限，导出时在快照副本上无损应用。

### 5. 避脸爆款封面与 `1440×1440` 评论区闪卡（`DC-F36`）
- `generate_covers` 渲染底图前强制隐藏时间轴字幕与覆盖轨，防字幕叠字；接入 `detect_faces_onnx_yunet`（无模型时降级肤色团估计）将人脸框投影至 `3:4` / `4:3` / `16:9` 裁切空间，底部有人脸时自动抬升标题至顶部安全区；新增 `cover_style: "viral_gradient"` 渲染立体深描边 + 暖白金到橙金垂直渐变中文大字与独立英文副标。
- `generate_flashcard` 自动按项目字幕中点（或显式 `flashcard_times`/`flashcard_lines`）抽取 4 帧干净画面，按 `1x4`（默认宽幅条状）或 `2x2` 拼合为 `1440×1440` 带编号金块徽章与双语描边大字的评论区置顶闪卡 PNG。

### 6. MCP 会话无感续期、统一 `assets` Schema 与 QA 升级（`DC-F37` / `DC-F38`）
- **会话续期**：`mcp_transport.cpp` 与 `mcpSessionRecovery.ts` 保持严格环回 Host/Origin 防护前提下，对过期/重启后的 `Mcp-Session-Id` 透明补录续期，对省略会话头的无状态环回请求自动签发并回传 `Mcp-Session-Id`。
- **Schema 统一**：`import_media` 同时返回 `assets` 与兼容 `imported`；`list_media` 默认保持数组 100% 向后兼容，传入 `envelope: true` 返回 `{assets, media, count}`。
- **QA 升级**：`export_qa_v31.cpp` 通过 `png_encoder` 依赖注入规避 `media -> ai` 循环依赖，新增 `opening_silence_ms`（5ms 精度）、`tail_clip_check`（末 25ms vs 前 180–40ms 能量落差检测）、`caption_bounds_audit`（外侧 2.5% 边沿描边入侵与 `>=3` 垂直文本带意外折行检测）与按时间排序的 `4×2` 8 格字幕中点高清 QA 联系表 PNG。

---

## 三、SSOT 契约演进（`152 → 154`）

- 新增 `#153 apply_timeline_blueprint`（`group: "edit"`，`edit: 61 → 62`）
- 新增 `#154 align_script_to_audio`（`group: "media"`，`media: 12 → 13`）
- 总计：**154** 主工具（`edit 62 / studio 47 / media 13 / export 8 / system 24`）+ **9 Resources** + **14 兼容别名**；Edit-Only 模式 **107** 工具。
