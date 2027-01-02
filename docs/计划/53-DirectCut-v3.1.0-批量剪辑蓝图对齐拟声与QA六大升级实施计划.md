# DirectCut v3.1.0 批量剪辑蓝图、剧本对齐、拟声混音与 QA 六大升级实施计划

> **对应需求**：[需求 21](../需求/21-DirectCut-v3.1.0-生产一线批量剪辑与双语动画工作流升级需求.md)（`DC-F33` ～ `DC-F38`）  
> **状态**：**待用户审核拍板**  
> **SSOT 演进**：`152 → 154`（新增 `#153 apply_timeline_blueprint`、`#154 align_script_to_audio`，其余 4 项复用既有工具扩展）

---

## 分 3 个原子 Wave 实施路线（每 Wave 独立可测、独立可交付）

### Wave 1（P0 · 彻底终结双轨割裂 + 零外挂脚本对齐精裁）
1. **W1.1 · 高级双语独立样式字幕 + Windows 中文路径无感托管（`DC-F33`）**：
   - 在 `types.hpp` / `room_io.cpp` 扩展 `CaptionStyle` 稀疏可选 `bilingual_style`（次语言独立 `font_name`、`size`、`outline_width`、`shadow`、`color`、`margin_v`、`fade_ms`）与 `ass_path`；
   - 在 `ffmpeg_filter.cpp` 与 `media_exporter.cpp` 实现：
     - 双语 `libass` 导出自动生成独立 `[V4+ Styles]`（`Primary` + `Secondary` 两套完整样式与 `\fad(in,out)`）并同步给 DirectWrite 实时预览；
     - `ffmpeg_filter(run_graph)` 自动识别 `filter_complex` 中含非 ASCII 或盘符冒号的 `.ass`/`.srt` 路径，在内部安全临时目录建立纯 ASCII 硬链接/副本并透明重写路径，运行完 RAII 清理，彻底消除 Windows 中文路径转义报错。
2. **W1.2 · 单次声明式时间轴蓝图 `#153 apply_timeline_blueprint`（`DC-F33`）**：
   - 新建独立模块 `native/mcp/src/mcp_timeline_blueprint.cpp`（≤ 600 行），一次原子调用支持声明：`project`（宽高/fps/标题）、`media`（自动导入并按逻辑名映射）、`tracks`（含 `muted` / `duck_under` / `duck_db`）、`clips`（按轨道/逻辑名/起止裁剪/转场/调色/滤镜）、`sfx`（批量音效落点）、`captions`（含高级双语独立样式或 `.ass`）、可选 `export`（直出 MP4）与 `save_projects`（同步落盘 `.dcut` + `.room`）；
   - 失败时支持原子回滚，确保成片与 `.dcut/.room` 100% 同源可编辑。
3. **W1.3 · 剧本强对齐 + 头尾去静音精裁 `#154 align_script_to_audio`（`DC-F34`）**：
   - 复用现有 `Qwen3-ForcedAligner` 客户端 + 10ms RMS 干声 VAD 吸附引擎 + 原生 Silero-VAD，支持传入片段/音频列表与已知中英标准台词（`lines: [{en, zh, clip_id}]`）；
   - 锁定原文零错词、不跨意群断行，自动输出词级/句级时间戳并可选直接写入可编辑双语 `captions` 轨；
   - 新增 `auto_trim_edges`（`pad_head_ms`、`pad_tail_ms`、`max_opening_silence_ms`），在时间轴上自动帧级裁掉每镜冗余头尾静音并顺次无缝拼紧（保留自然气口）。
4. **Wave 1 验收门禁**：
   - SSOT `154/154` 同步、原生 `--selftest` + `apply_timeline_blueprint` / `align_script_to_audio` 专项测试、中文路径真机 `libass` 导出直出 + 打开 `.dcut` 验证全轨可编辑、`pnpm test:mcp` 全绿。

---

### Wave 2（P1 · 动画喜剧拟声混音 + 避脸封面/闪卡 + MCP 会话自愈）
1. **W2.1 · `sound_library` 动画喜剧拟声包 + 批量落点 + 混音强化（`DC-F35`）**：
   - 新建独立合成模块 `native/audio/src/comedy_sfx_synth.cpp`（≤ 500 行），纯 C++20 48kHz CC0 合成 14 款高频动画喜剧拟声（`boing`、`slide_down`、`slide_up`、`pop_chime`、`crow_caw`、`gong`、`squeak_glass`、`cartoon_bonk`、`rimshot`、`record_scratch`、`whoosh_zip`、`sparkle_ding`、`suspense_boom`、`ding_correct`）；
   - `sound_library` 新增 `action: "place_batch"`，支持一次性按 `placements: [{time, sound_id, gain_db, track}]` 落入独立 `A3` SFX 轨；
   - 在 `export` 与 `apply_timeline_blueprint` 中增强原生 `duck_under` 侧链压限直达参数（`bgm_duck_db`）与两遍线性 EBU R128（`-14.0 LUFS / -1.6 dBTP`）母带直出选项。
2. **W2.2 · `manage_delivery_pack` 避脸三比例封面 + `1:1` 评论区闪卡（`DC-F36`）**：
   - 升级 `generate_covers`：调用内置 `YuNet` 检测主角人脸包围盒，自动计算避脸安全标题槽位，新增立体描边渐变中文大字 + 独立英文副标爆款样式模板；
   - 新增 `action: "generate_flashcard"`：自动按双语字幕中点抽取 4 帧高清画面，使用 DirectWrite 合成 `1440×1440`（`1×4` 竖排或 `2×2` 四宫格）双语评论区置顶闪卡 PNG。
3. **W2.3 · MCP 会话无感自愈 + 统一返回 Schema（`DC-F37`）**：
   - 在 `mcpServer.ts` 与 `mcp_transport.cpp` 中为本机有效客户端的过期/重启 `Mcp-Session-Id` 提供无感透明续期（保留严格 `127.0.0.1` + DNS Rebinding 防护）；
   - `import_media` 与 `list_media` 统一提供标准 `assets` 字段，同时保留原 `imported` / `media` 字段保持 100% 向后兼容。
4. **Wave 2 验收门禁**：
   - 48kHz 喜剧拟声波形/频谱与 `place_batch` A3 轨自测、`generate_covers` 避脸框与 `1440×1440` 闪卡像素验真、MCP 模拟过期 Session 连续 20 次调用 0 断连回归。

---

### Wave 3（P2 · `verify_export_qa` 声学头尾红线 + 字幕像素审计 + 8 格中点联系表）
1. **W3.1 · 声学头尾红线（`DC-F38`）**：
   - `export_qa.cpp` 新增 `opening_silence_ms`（精确测量片头静音时长，支持 `max_opening_silence_ms` 阈值门禁，如 `<= 80ms`）与 `tail_clip_check`（检测末尾 `150ms` 内非渐变硬截断语音能量，防结尾吞字）。
2. **W3.2 · 字幕像素越界/折行审计 + 8 格中点联系表（`DC-F38`）**：
   - 新增 `caption_bounds_audit`（结合字幕区间检查安全区边缘文字像素是否越界/裁切或出现非预期多行堆叠）；
   - 新增 `include_caption_midpoint_sheet`（自动按字幕中点抽 8 帧拼出 `4×2` 高清带时间码 QA 联系表 PNG 并返回路径）。
3. **Wave 3 验收门禁**：
   - 构造「片头 300ms 静音」「片尾截音」「字幕越界」「合规样片」4 组对照 MP4 实测全部精准捕获与放行，并以真实 16:9 双语英语动画样片跑通 `apply_timeline_blueprint → align_script_to_audio → sound_library(place_batch) → export → manage_delivery_pack(covers+flashcard) → verify_export_qa` 一条龙全栈验收。
