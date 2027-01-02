# DirectCut 剪映格式阶段 B（混合模式、绿幕抠像、背景填充、倒放保调与基础调色）架构设计

> **版本基线**：`DirectCut v3.0.0`（紧接阶段 A 提交 `e06900d`）  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)  
> **开源合规与诚实边界声明**：阶段 B 所有 `mix_mode`、`chromas`、`canvases`、`reverse`、`is_tone_modify` 字段规范均交叉核验自公开 **Apache-2.0** 协议源码（`GuanYixuan/pyJianYingDraft` `video_segment.py` / `segment.py` / `script_material.py` / `metadata/mix_mode_meta.py`）与仓库自有 MIT 样本（`samples/cases/capcut/`）；对公开社区存在 `x` 域定义冲突的 `curve_speed` 及闭源云贴纸库维持既有原文保留与诚实告警边界，绝不伪造未实证协议。

---

## 1. 目标与核心范围

在阶段 A 完成 7 项关键帧、6 种蒙版与 53 条双端效果表的基础上，阶段 B 聚焦 **5 组与 DirectCut 原生 WGSL / 音频 / 倒放引擎 1:1 真渲染对齐的高频剪映能力**，全部封装于独立模块化文件 `capcut_phase_b.{hpp,cpp}`（遵守新增 C++ ≤ 1,000 行、存量巨文件 0 膨胀棘轮）：

| 编号 | 能力模块 | DirectCut 原生模型 | 剪映 / CapCut JSON 落点 | 双向语义 |
| :--- | :--- | :--- | :--- | :--- |
| **B1** | **8 种 GPU 混合模式** | `Clip.blend_mode` (`BlendMode`) | `materials.effects` (`type == "mix_mode"`) + `extra_material_refs` | `Multiply / Screen / Add(Color Dodge) / Lighten / Darken / Overlay / SoftLight` 双端（`lv` 短码 + 中文 / `cc` 长码 + 英文）双向精确读写；`Normal` 清理旧 `mix_mode` |
| **B2** | **色度抠图 / 绿幕抠像** | `Clip.green_screen` (`ChromaKey`) | `materials.chromas` (`type == "chroma"`, `version == "v2"`) + `extra_material_refs` | `color (#RRGGBBAA)` ↔ `key_color`（同步更新 `blue`）；`intensity_value/edge_smooth_value/spill_value/shadow_value` `[0..1]` ↔ `threshold/feather/spill/shadows` `[0..100]` |
| **B3** | **背景填充（画布模糊 / 纯色）** | `Clip.background_fill` (`BackgroundFill`) | `materials.canvases` (`canvas_blur` / `canvas_color`) + `extra_material_refs` | `canvas_blur` `blur [0.0625..1.0]` ↔ `blur_radius [2..64]`；非空 `canvas_color` `#RRGGBBAA` ↔ `solid color`；默认空占位（`color == "" && blur == 0`）视为未启用，零副作用 |
| **B4** | **倒放与变速保调** | `Clip.reversed`、`Clip.preserve_pitch` | `segment.reverse`、`segment.is_tone_modify` | `reverse == true` ↔ `reversed = true`；`is_tone_modify == true` ↔ `preserve_pitch = false`（剪映默认 `false` 即保调） |
| **B5** | **片段基础调色** | `Clip.grade` (`ColorGrade`) | `materials.effects` (`type == "adjust"`, `adjust_params`) + `extra_material_refs` | 双向映射 7 项核心调色滑块：`brightness`↔`exposure`、`contrast`、`saturation`、`temperature`、`tone`↔`tint`、`highlight`↔`highlights_level`、`shadow`↔`shadows_level`；与 `type == "filter"` / `type == "mix_mode"` 物理正交零冲突 |

---

## 2. 模块划分与非侵入集成

- **新增** `native/core/include/directcut/capcut_phase_b.hpp`（≤ 100 行）与 `native/core/src/capcut_phase_b.cpp`（≤ 450 行）：
  - `import_segment_phase_b(...)`：单入口解析 `reverse`、`is_tone_modify` 及 `extra_material_refs` 中的 `mix_mode`、`chromas`、`canvases`、`adjust` 并写回 `Clip`；
  - `export_segment_phase_b(...)`：单入口同步 `reverse`、`is_tone_modify` 及 `materials.{effects,chromas,canvases}` 与 `extra_material_refs`（仅操作由阶段 B 管理的条目，绝不误删 `filter`、`video_effects`、未启用空占位 `canvas_color` 或未知材质）；
  - `verify_clip_phase_b_roundtrip(...)`：在 `export_capcut_project` 内部回环校验中精确对比重导入后的 `blend_mode`、`green_screen`、`background_fill`、`reversed`、`preserve_pitch` 与 `grade`。
- **薄装配接入**：
  - `native/core/src/capcut_import.cpp`：调用 `capcut::import_segment_phase_b(...)`；
  - `native/core/src/capcut_export.cpp`：调用 `capcut::export_segment_phase_b(...)` 与 `capcut::verify_clip_phase_b_roundtrip(...)`；
  - `native/core/src/capcut_common.cpp`：`feature_matrix()` 增补 6 项能力矩阵状态；
  - `native/cli/src/capcut_phase_b_tests.hpp`：独立测试文件覆盖明文双向往返 + 剪映 5.9.0 / CapCut 5.7.1 真机加密回环。

---

## 3. 防回归与防污染红线

1. **绝不把空占位 `canvases` 误当黑色背景**：仓库所有真实剪映/CapCut 样本均自带 `{"type":"canvas_color","color":"","blur":0.0}` 默认占位；只有 `canvas_blur && blur > 1e-6` 或 `canvas_color && !color.empty()` 才映射为活跃 `BackgroundFill`。
2. **绝不与 `materials.effects` 滤镜轨冲突**：阶段 B 只认 `type == "mix_mode"` 与 `type == "adjust"`，对 `type == "filter"` 保持完全只读不触碰。
3. **不破坏既有 `curve_speed` 与 `sticker` 保留契约**：既有 `CAPCUT_EXPORT_V1/V2`、`CAPCUT_EFFECT_V1`、`CAPCUT_T11` 全部 0 破坏。
