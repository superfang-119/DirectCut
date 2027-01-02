# DirectCut 剪映格式阶段 A：全常用关键帧、6 种蒙版与双端常用效果映射表架构设计

> **版本基线**：`DirectCut v3.0.0`（紧接 [设计 35](35-DirectCut-剪映高级工程双向兼容架构设计.md) 与 [设计 36](36-DirectCut-剪映加密写回架构设计.md)）  
> **设计目标**：在保持 `capcut_import.cpp` / `capcut_export.cpp` 存量零膨胀、零破坏既有 493 项原生单测与安全红线的前提下，将剪映（`lv`）与 CapCut（`cc`）双向兼容深度升级至**全常用关键帧（7 项 + `UNIFORM_SCALE`）**、**6 种几何蒙版全形状与精确中心坐标往返**、以及 **48 条双端（`lv` + `cc`）常用转场 / 画面特效 / 滤镜 / 文字动画注册表**。

---

## 一、模块拆分与文件边界（严守单文件 ≤ 1,000 行与存量棘轮红线）

| 文件路径 | 职责 | 行数控制 |
| :--- | :--- | :--- |
| `native/core/include/directcut/capcut_phase_a.hpp` | 阶段 A 共享数据结构与双向换算声明（关键帧映射、dB↔线性音量、6 种蒙版识别与坐标转换、双端转场查找） | ≤ 120 行 |
| `native/core/src/capcut_phase_a.cpp` | 阶段 A 核心实现，消除 `capcut_import.cpp` 与 `capcut_export.cpp` 两端重复硬编码 | ≤ 320 行 |
| `native/core/include/directcut/capcut_effect_registry.hpp` | 新增 `kEffectCategoryTransition` 与 `find_capcut_effect_registry_by_target(...)` 反向查询 | ≤ 60 行 |
| `native/core/src/capcut_effect_registry.cpp` | 扩充双端（`lv` + `cc`）48 条常用转场 / 画面特效 / 滤镜 / 文字动画静态注册表（来源仓库实测样本与公开 Apache-2.0 规范） | ≤ 200 行 |
| `native/core/src/capcut_import.cpp` / `capcut_export.cpp` | 改为薄调用 `capcut_phase_a` 统一辅助，存量总行数只减不增 | 净减或持平 |
| `native/cli/src/capcut_phase_a_tests.hpp` | 阶段 A 独立原生回归测试集（7 项关键帧、6 种蒙版双端往返、双端转场/特效/滤镜/动画） | ≤ 450 行 |

---

## 二、三大核心能力规范

### 2.1 全常用关键帧双向映射（7 项 + `UNIFORM_SCALE`）
- **支持列表**：`KFTypeScaleX ↔ scale_x`、`KFTypeScaleY ↔ scale_y`、`KFTypeAlpha ↔ opacity`、`KFTypePositionX ↔ x`、`KFTypePositionY ↔ y`、`KFTypeRotation ↔ rotation`、`KFTypeVolume ↔ volume`；另在导入端兼容 `UNIFORM_SCALE`（当片段缺少独立 `scale_x`/`scale_y` 时自动展开为等值双轴曲线）。
- **坐标与单位同构**：`x / y` 为半画布宽/高归一化偏移（与 `ClipTransform::x / y` 及 `media_exporter.cpp` 完全一致）；`rotation` 为顺时针度数；`opacity` 为 `[0, 1]`；
- **`KFTypeVolume` 精确 dB ↔ 线性增益换算**：
  - DirectCut `audio_mixer.cpp` 内部 `volume` 关键帧单位为 `dB`（与 `clip.gain_db` 一致）；剪映 `KFTypeVolume` 为线性增益（`1.0` = `0 dB`，`0.0` = 静音）；
  - 导入：`linear <= 1e-5 ? -91.0 : 20.0 * log10(linear)`；导出：`db <= -90.0 ? 0.0 : pow(10.0, db / 20.0)`；
  - 对非线性的 `volume` 关键帧段，若原段为贝塞尔曲线（`FreeCurveInOut` / `bezier`）则显式回退为 `Line` 并发出 `keyframe_curve_linear_fallback`，避免对数域控制点畸变；线性段实现 100% 精确可逆往返。

### 2.2 6 种几何蒙版全形状与精确中心坐标往返
- **覆盖全部 `MaskShape` 6 种形状**：`Circle (circle/ellipse)`、`Rectangle (rectangle/rect)`、`Linear (line/linear)`、`Mirror (mirror)`、`Heart (geometric_shape/heart + 636079)`、`Star (geometric_shape/star + 636081)`。
- **双端（`lv` + `cc`）新建与同步**：支持 `lv` 与 `cc` 双端对全部 6 种蒙版的新增、修改、共享克隆与删除同步；真正未知的 `resource_type`（如自定义多边形）仍保留原文并报 `unsupported_mask`。
- **精确中心坐标换算**：按剪映半画布宽/高坐标系双向无损换算：
  - 导入：`dc_x = clamp(0.5 + centerX * 0.5, 0, 1)`，`dc_y = clamp(0.5 - centerY * 0.5, 0, 1)`；
  - 导出：`centerX = (dc_x - 0.5) * 2.0`，`centerY = (0.5 - dc_y) * 2.0`（中心 `(0.5, 0.5)` 精确对应 `(0.0, 0.0)`，非中心偏移实现 `< 1e-6` 精确往返）。

### 2.3 双端（`lv` + `cc`）常用效果映射表（48 条）
- **转场（16 条）**：保留 `cc` `Dissolve`，新增 `lv` 15 套高频转场（叠化 / 四向擦除 / 四向滑动 / 模糊 / 中心旋转 / 故障 / 圆形遮罩 / 拉远 / 上下翻页）↔ DirectCut 原生 32 套 WGSL `TransitionKind`，导入导出及回环全双端打通。
- **画面特效（11 条）**：`cc` `VHS Horror` + `lv` 10 套（动感模糊 / 复古 DV / 70s / 90s画质 / CCD闪光 / 像素画 / 低像素 II / 复古发光 / 回忆胶片 / 哈苏胶片）↔ DirectCut 真实 `Wave2FxKind`。
- **滤镜（11 条）**：`cc` `Vintage` + `lv` 10 套（1980 / VHS III / Lofi II / 复古工业 / 冷白 / 冷蓝 / 情感电影 / 情绪电影 / 侘寂灰 / 喜庆胶片）↔ DirectCut 真实 `Wave2FxKind`。
- **文字动画（14 条）**：`cc` `Fade In / Fade Out` + `lv` 12 套（渐显 / 渐隐 / 四向滑动 / 弹入 / 弹出 / 放大 / 打字机 I·II / 故障打字机 / 卡拉OK）↔ DirectCut 真实 `CaptionMotionKind`（`fade_up / pop / word_pop / karaoke_pulse`）。
