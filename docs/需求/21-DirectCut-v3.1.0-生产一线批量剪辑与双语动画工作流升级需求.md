# DirectCut v3.1.0 生产一线批量剪辑与双语动画工作流升级需求（DC-F33 ～ DC-F38）

> **来源依据**：重度生产一线（批量产出《长安小掌柜》几十集 16:9 双语英语动画，`jx_16x9_directcut_batch.py` / `build_jx21_jx22_complete.py`）使用 DirectCut MCP 真实踩坑反馈 + 对 DirectCut v3.0.0 现有 C++20／Electron 源码的逐项差距核查。  
> **状态**：**待用户审核拍板**（对应实施计划见 [计划 53](../计划/53-DirectCut-v3.1.0-批量剪辑蓝图对齐拟声与QA六大升级实施计划.md)）  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)

---

## 1. 现状对账（DirectCut 已有底座 vs 真实生产缺口）

| 编号 | 客户痛点与诉求 | DirectCut v3.0.0 现有真实底座 | 真实缺口（为什么目前还会踩坑） |
| :--- | :--- | :--- | :--- |
| **DC-F33 (P0)** | 消除「`run_graph` 出成片 + 手工再拼 `.dcut/.room`」双轨割裂；高级双语字幕独立样式 & Windows 中文路径零绕路 | 已有 `export(subtitle_engine="libass")`、`escape_libavfilter_ass_path()`、`CaptionStyle.bilingual_enabled/bilingual_lines/bilingual_scale` 与 `batch_edit`（上限 64 步） | ① `CaptionStyle` 缺少次语言独立样式（独立字体/字号/描边/阴影/颜色/独立 `MarginV`/淡入淡出）且无法挂载 `.ass` 为可编辑字幕轨；② 缺单次声明式全轨建构+直出+落盘蓝图入口；③ `ffmpeg_filter(run_graph)` 不自动把 `filter_complex` 中含中文/冒号的 `.ass`/音频路径映射到 ASCII 暂存路径 |
| **DC-F34 (P0)** | 已知中英标准剧本强对齐 + 自动裁掉每镜首尾冗余静音（保留自然气口） | 已有 `Qwen3-ForcedAligner 0.6B` 客户端（`qwenAlignerClient.ts`）、10ms RMS 干声 VAD 吸附引擎（`vocalVadAlign.ts`）、C++ 原生 `remove_silences`（Silero-VAD）与 `transcribe_media` | 以上能力分散在音乐工坊与整轨去静音里，未打通「传入片段 + 已知标准中英台词 → 强制词级/意群对齐（不跨意群断行、自动绑定中文译文）→ 帧级头尾去静音（`pad_head_ms` / `pad_tail_ms`）→ 写入可编辑双语字幕轨」的一键剪辑闭环 |
| **DC-F35 (P1)** | 动画喜剧拟声包 + 批量 SFX 落点 + 原生自动 Ducking 混音 | **惊喜底座**：`audio_mixer.cpp` 已原生实现 `Track.duck_under` + `Track.duck_db` 实时采样级侧链自动压限（Auto-Ducking），且内置 30 首离线 CC0 音效 | ① 缺少动画/喜剧高频拟声（`boing / slide_down / pop_chime / crow_caw / gong / squeak_glass` 等）；② 缺少按 `[(time, sound_id, gain_db)]` 一次批量落入独立 `A3` SFX 轨的接口；③ 现有 `duck_under` 未在蓝图与 `export` 中提供一键直觉入口，且需统一可选两遍线性 EBU R128 `-14.0 LUFS / -1.6 dBTP` 母带直出 |
| **DC-F36 (P1)** | `manage_delivery_pack` 升级：人脸避让三比例爆款封面 + `1:1` 四宫格评论区置顶闪卡 | 已内置 `yunet.onnx` 人脸检测与 `#148 manage_delivery_pack(generate_covers)`（DirectWrite 抗锯齿中文排版 + `3:4 / 4:3 / 16:9`） | ① `generate_covers` 尚未自动结合 `YuNet` 人脸框避让定位，缺立体描边渐变大字+独立英文副标爆款样式；② 缺 `generate_flashcard` 一键按字幕中点抽 4 帧生成 `1440×1440`（`1×4` / `2×2`）评论区置顶闪卡 |
| **DC-F37 (P1)** | MCP 会话无感自愈 + `import_media` / `list_media` 返回 Schema 统一 | 已具备本机 `127.0.0.1` HTTP MCP 网关、DNS Rebinding 防护与 `Mcp-Session-Id` 管理 | ① 批量跑多集或桌面热重载后旧 `Mcp-Session-Id` 会断连报错，调用方需自写重试重连；② `import_media` 返回 `imported`、`list_media` 返回 `media`，调用方必须写 `assets or imported` 兼容胶水 |
| **DC-F38 (P2)** | `verify_export_qa` 增补声学头尾红线、字幕像素越界/折行审计与 8 格字幕中点联系表 | `export_qa.cpp` 已具备单通解码、黑帧/冻帧/静音段、LUFS/TruePeak 与 5 维法医扫描 | 缺少：① `opening_silence_ms`（卡 `<= 80ms`）；② `tail_clip_check`（防结尾截断说话声）；③ 字幕安全区边缘像素越界与意外折行检测；④ `include_caption_midpoint_sheet` 按字幕中点一键输出 8 格高清 QA 联系表 PNG |

---

## 2. 规格红线与 SSOT 约束

1. **SSOT 极简克制（`152 → 154`，仅新增 2 个主工具）**：
   - 新增 **`#153 apply_timeline_blueprint`**（`edit` 组，声明式原子建构全轨 + 可选直出成片 + 同步保存 `.dcut`/`.room`）；
   - 新增 **`#154 align_script_to_audio`**（`media` 组，已知剧本强对齐 + 可选帧级头尾静音精裁 + 自动回填双语字幕轨）；
   - 其余 4 项全部在既有工具（`set_captions`、`ffmpeg_filter`、`sound_library`、`export`、`manage_delivery_pack`、`verify_export_qa`、`import_media`、`list_media`）上做向后兼容扩展，不造成工具爆炸。
2. **100% 向后兼容**：
   - `import_media` 与 `list_media` 统一补充 `assets` 标准键，同时永久保留原 `imported` / `media` 键；
   - `CaptionStyle` 新增稀疏可选字段 `bilingual_style` 与 `ass_path`，未设置时 `.room`/`.dcut` 零变化；
   - 严守文件行数棘轮（新增 C++ ≤ 1,000 行、新增 TS ≤ 800 行，存量巨文件 0 膨胀）。
3. **单一真相源直出**：
   - 通过 `apply_timeline_blueprint` 产出的 MP4 与 `.dcut`/`.room` 必须源自同一条 DirectCut 原生时间轴，桌面端打开工程可完整独立编辑 V1/V2 视频轨、A1 对白轨、A2 BGM（带 `duck_under: "A1"`）、A3 SFX 轨与可编辑双语字幕轨。
