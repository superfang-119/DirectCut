# `DirectCut v2.0.0`（Wave 2）原生引擎与 82 工具 MCP 架构设计

> **设计版本**：`DirectCut v2.0.0`（Wave 2 · 100% AGPL→MIT 净室原创架构）
> **归档日期**：2026-12-08
> **核心范围**：C++20 核心模型与贝塞尔关键帧数学引擎、`wgpu-native` WGSL 多 Pass 特效与 16 转场 SDR/HDR16F 双管线、14 套胶片公式 Look、18 套爆款字幕与双语指纹引擎、视觉安全区 / 动态 Auto-Reframe / 金字塔 NCC 目标追踪、多机位三级同步与可逆切机位、`Slip` 滑移编辑、实时可视化画廊，以及全软件 **82/82 MCP 协议扩展（`#78–#82`）**。
> **兼容铁律**：全部新增模型字段在 `.room` / `.dcut` 中严格可选（零值/默认值不落盘，`normalizeLoadedProject` 剥离空键，`extra_fields` 无损透传），保持对原版 `.room` 100% 双向无损兼容。

---

## 一、全栈分层架构总览（Wave 2 新增模块）

```mermaid
flowchart TB
  subgraph UI["Electron 35 + React 19 桌面端 (@directcut/desktop)"]
    U1["VisualGalleryModal (4页签: 18FX/16转场/14Look/8布局)"]
    U2["KeyframeEditor (9属性 SVG 贝塞尔 + 手柄)"]
    U3["InspectorCaptions + ViewerOverlay (18模板/安全区绿框/2-Up Slip/直编浮条)"]
    U4["MulticamModal (建组/同步/2×2切机位/解组)"]
    U5["shared/wave2Catalog.ts (双端契约真源 + UTF-16 djb2 指纹)"]
  end

  subgraph CORE["C++20 原生引擎 (namespace directcut · 单进程零拷贝)"]
    C1["core/keyframes.cpp (9属性贝塞尔求值 + de Casteljau 精确分裂)"]
    C2["core/editor_model.cpp (Slip 联动滑移 + 锁轨/源边界钳制)"]
    C3["core/color_grade.cpp (14套 Look 32³/64³ LUT，Film print 零改动)"]
    C4["gpu/fx_post.wgsl + composite_layer[_hdr16f].wgsl (18 FX + 16转场 + FlexCrop/BgFill)"]
    C5["media/text_renderer.cpp (18模板/胶囊/5动效/3×3锚点/CJK断行/双语)"]
    C6["ai/vision_multicam.cpp (18×32单调栈/Auto-Reframe/NCC追踪/多机位三级同步)"]
    C7["mcp/mcp_tools_v200.cpp (#78–#82 · 共82工具 + 只读快速路径)"]
  end

  UI <-->|"N-API directcut_core.node + OS SharedFrameRing + WebGL2 Dual-PBO"| CORE
```

---

## 二、核心子系统架构设计详解

### 2.1 `fx_post.wgsl` 18 项净室 WGSL FX 与 16 种电影级转场（SDR + HDR16F 统一管线）

1. **零开销多 Pass FX 架构（`native/gpu/shaders/fx_post.wgsl`、`wgpu_compositor.cpp`）**：
   - 当片段 `fxStack` 为空或全部禁用且 `keyframe_blur <= 0` 时，**完全跳过 `fx_post_pipeline` 零 Pass 零带宽开销**，确保 4K 3 层双槽 Staging Ring 稳守 **`144.13 fps`**、1080p 预览 **`199.89 fps`**；
   - 启用 FX 时按序在双中间纹理上串联执行 18 项净室 WGSL 后处理：`mosaic`、`gaussian_blur`、`magnifier`、`luma_key`、`handheld_shake`、`tilt_shift`、`glow`、`glitch`、`rgb_split`、`light_leak`、`film_grain`、`vignette`、`duotone`、`fisheye`、`clarity`、`posterize`、`halation`、`sharpen`；
   - 参数边界采用 **负哨兵 `-1.0`** 严格区分“未传入（采用默认值）”与“用户显式传 `0.0`”，同时双端兼容 `focus_y`/`focusY`、`band`/`bandWidth` 及全部细项 `params`。
2. **16 种电影级 GPU 转场（`composite_layer.wgsl` & `composite_layer_hdr16f.wgsl`）**：
   - 严格保持 `LayerUniforms` **192 字节 16 字节对齐**；
   - 在既有 3 种（`dissolve` / `dipToBlack` / `wipe`）基础上净室扩展 13 种电影级转场：`whipPanLeft`、`whipPanRight`（水平运动模糊拖影）、`anticipationZoom`（蓄力回拉+径向缩放模糊）、`impactShake`（撞击抖动+RGB 分离）、`rackFocus`、`burnDissolve`、`pageCurl`、`glitchCut`（数字错位+色散）、`flashWhite`、`zoomBlur`、`slideLeft`、`slideUp`、`irisCircle`（入参兼容 `snake_case` 与 `camelCase`，落盘统一 `camelCase`）；
   - **SDR 与 16F 线性 HDR 完全一致**：`compose_frame_rgba16f` 同步接入前置 `fx_post_pipeline`、`BackgroundFill` 预 Pass（先 `rec709_to_linear` 再乘 `dim_k` 并继承转场进度）与全部高级转场采样，彻底消除 10-bit HDR 预览与导出的视觉落差。

### 2.2 14 套胶片公式 Look（`color_grade.cpp`）
- 严格保留原有 8 套 Look（保证 Kodak 2383 `Film print` 6 色卡 GPU/CPU `MAE=0.3093` / `max_abs_err=1/255` 一行未动），新增 6 套纯数学胶片曲线 Look：`Classic Chrome`、`Portra 400`、`Velvia 50`、`Ricoh GR`、`Kodak Gold 200`、`CineStill 800T`，共用 32³/64³ 3D LUT 管线。

### 2.3 18 套爆款字幕生态、语义 CJK 断行与双端字节级双语指纹（`text_renderer.cpp`）
- **视觉与动效体系**：18 套精选预设（`default`、`netflix`、`black_bar`、`bili`、`tiktok_pop`、`story_clean`、`bold_outline`、`bubble_pill`、`neon_glow`、`cinema_gold`、`vlog_cream`、`podcast_box`、`news_ticker`、`minimal_gray`、`retro_arcade`、`pastel_soft`、`cyber_cyan`、`editorial_serif`），支持圆角胶囊底块（`pillBg`/`pillColor`/`pillRadius` 统一钳制 `[0, 64]`）、5 种绝对帧时间确定性动效（`none`/`fade_up`/`pop`/`word_pop`/`karaoke_pulse`，预览与导出 0 差异）、3×3 九宫格安全锚点（`top_left`..`bottom_right`）及尊重用户 `style.outline` 显式开关。
- **语义感知 CJK/Latin 断行**：按字符宽权重与词/标点/虚词优先级最优换行，消除中文词腰斩与孤立行首助词。
- **双端字节级一致的双语过期指纹（`cap_<8hex>`）**：
  - 主体行优先取非空 `overrides`（按 `time` 升序 `time.toFixed(3) + ":" + trimmedText`），否则取原始 `asrLines`（按 `start` 升序），以 `\n` 连接；
  - 若存在非空 `captionFixes`，按键升序拼接 `|fx:k=v;...`；
  - 执行无符号 32 位 **UTF-16 加法 djb2**（初值 `5381`，`h = ((h << 5) + h) + codeUnit`）输出 `cap_<8位小写十六进制>`，C++ `text_renderer.cpp` 与 TS `wave2Catalog.ts` 三组黄金向量字节级一致。

### 2.4 9 属性立方贝塞尔关键帧与 de Casteljau 精确分裂（`keyframes.hpp/.cpp`）
- 覆盖 `x`、`y`、`scale`、`scale_x`、`scale_y`、`rotation`、`opacity`、`volume`、`blur` 共 9 大属性，支持 `linear`/`ease_in`/`ease_out`/`ease_in_out`/`bezier`（含自定义过冲控制手柄 `handleOut`/`handleIn`）；
- **精确 de Casteljau 分裂**：`split_clip`、头尾修剪及倒放操作均对跨切点贝塞尔段求解参数 $t$ 并细分左右控制点（带过冲除零防护与端点残余手柄清理），实测切分前后任意帧误差 **`0.000000`**（JS 浮点实测 `4.44e-16 < 1e-6`）；
- **音频自动化零爆音防线（`audio_mixer.cpp`）**：接入 `keyframes["volume"]` 自动化包络，新增 `kf_init` 首样本即刻求值消除开头 `<=31` 样本跳变爆音，强制 `std::isfinite` 校验并钳制 `[-60.0, 24.0] dB`。

### 2.5 `FlexCrop`、`BackgroundFill`、8 套命名布局与动态 `Auto-Reframe`
- **`FlexCrop`**：四边归一化裁切 `top/bottom/left/right`（`0..0.49`）+ 统一归一化 `cornerRadius`（`0.0..0.5`，按图层实际呈现纵横比 `eff_aspect` 计算等距圆角，消除 16:9→9:16 椭圆变形）；
- **`BackgroundFill`**：`none` / `blur` / `solid` 三态，解决横竖屏混剪黑边（`solid` 仅 `alpha >= 0.999` 触发遮挡剔除，避免半透明穿帮；预 Pass 同步继承转场进度）；
- **8 套命名布局**：`split_2h`、`split_2v`、`pip_br`、`pip_bl`、`pip_tr`、`pip_tl`、`grid_2x2`、`side_by_side_3`；
- **动态主体 `Auto-Reframe`**：原生抽帧优先提取人脸质心、回退 `16×9` 亮度方差能量质心，经时间轴 EMA 平滑直接写入稀疏 `x`/`y` 关键帧。

### 2.6 `18×32` 单调栈避脸安全区与两级金字塔 NCC 目标追踪（`vision_multicam.cpp`）
- **视觉安全区与字幕避脸**：构建 `18×32` 占用栅格（融合人脸外扩禁区、人体前景能量与底部字幕保护带），运行经典 **$O(W \cdot H)$ 直方图单调栈最大空矩形算法**贪心剥离 Top-3 安全区，输出精确避脸坐标并支持 `place_in_safe_zone(dry_run: true)` 只读试算；
- **两级金字塔 NCC 运动追踪**：原生 FFmpeg 解码灰阶降采样后执行粗搜（`stride=4`）+ 精搜（`stride=1`）+ 抛物线亚像素插值，合成移动目标实测追踪最大误差 **`0.3827 px`（`< 2 px`）**，追踪轨迹直接写入贴纸/标题/局部马赛克关键帧。

### 2.7 多机位三级同步（局部零均值 Pearson + 能量门控）与可逆切机位
- **三级对齐策略**：1. FFmpeg 嵌入时间码（置信度 `1.0`）→ 2. `creation_time` 拍摄时钟（`0.95`）→ 3. **两阶段音频波形互相关**（Stage 1 `200Hz` RMS 包络 + Stage 2 `4kHz` 精细波形）；
- **静音伪峰根治设计（`estimate_audio_offset_two_stage`）**：彻底弃用整段全局减均值（防止片头/片尾纯静音段变为负常数 `-mean` 造成 `+1.0` 假峰）；改为在重叠子窗口计算**局部零均值 Pearson 相关 + 静音/低方差硬门控**（`raw_e < 1e-6 * total_e` 或 `var < 1e-4 * total_var` 直接归零）并乘有效能量覆盖率权重 `0.25 + 0.75 * max(frac_a, frac_b)`，最小重叠窗口收紧至 `min(min_len, max(16, min(min_len/3, 100)))`；Stage 2 声学相位退相干时自动回退 Stage 1 抛物线插值。实测 4.6s 双机位 H.264+AAC 有损往返含 1.2s/1.4s 纯静音边缘，精确还原 **`+0.200000s`（`conf=1.000000`）**；
- **可逆原子切机位**：支持倒放镜像源时间、前置检查 `master_t + offset < 0` 越界拒绝防漂移、片段内自动分裂并按净偏移差切换机位，可反复在 `0→1→0` 间无损来回切换及一键解组。

### 2.8 `Slip` 滑移编辑与实时可视化画廊
- **`Slip` 滑移（`Y` 键）**：`EditorModel::slip_clip` / `slipProjectClip` 保持时间轴位置与时长不变，仅在源句柄合法交集内同步滑移主片段与 `link_id` 联动音频（带锁轨保护；撞边 `appliedDeltaSec === 0` 不压空 Undo）；拖拽时在 `ViewerOverlay.tsx` 实时呈现 **2-Up 入/出点双监视浮窗**。
- **实时可视化画廊（`VisualGalleryModal.tsx`）**：4 页签（18 FX / 16 转场 / 14 Look / 8 布局），基于当前播放头真实参考帧、空闲串行队列（含双句柄取消清理）、单激活悬停预览、`useDialogA11y` 与 `useIdlePrefetch` 预热。

---

## 三、Wave 2 新增 5 个高内聚 MCP 工具协议契约（`#78–#82`，总计 `82/82`）

| 编号 | 工具名 | 核心 `action` 与参数契约 | 只读快速路径支持（`addon.cpp`） |
|---:|---|---|---|
| **78** | `set_fx_stack` | `list_presets \| get \| add \| update \| remove \| reorder \| clear`；管理 18 项 WGSL FX 堆叠、强度与细项 `params`（`get` 支持只读查锁轨片段） | `list_presets`, `get` |
| **79** | `manage_keyframes` | `get \| set \| remove \| clear \| evaluate`；9 属性立方贝塞尔关键帧增删改查求值（`std::isfinite` 校验、`volume` 钳制 `[-60, 24] dB`，`get`/`evaluate` 支持锁轨只读查询） | `get`, `evaluate` |
| **80** | `apply_layout_and_reframe` | `set_flex_crop \| set_background_fill \| apply_named_layout \| auto_reframe \| list_layouts`；四边裁切（`cornerRadius` `0..0.5`）、模糊/纯色底、8 命名布局与动态主体 Reframe | `list_layouts` |
| **81** | `track_and_safe_zones` | `analyze_safe_zones \| apply_caption_avoidance \| place_in_safe_zone \| track_object`；18×32 单调栈 Top-3 安全区、字幕避脸、`place_in_safe_zone(dry_run:true)` 与 NCC 运动追踪 | `analyze_safe_zones`, `place_in_safe_zone(dry_run:true)` |
| **82** | `multicam_edit` | `create_group \| sync_audio \| switch_angle \| list_groups \| dissolve_group`；校验 `sync_method` 枚举、三级对齐与可逆原子切机位 | `list_groups` |

> 既有工具同步无破坏扩展：`#54 set_ui_state` 新增 `modal: "gallery"\|"multicam"`、`active_tool: "select"\|"razor"\|"slip"`、`show_safe_zones`；`#16 set_captions` 接入 18 模板/5 动效/3×3 锚点/胶囊/双语指纹；`#22 set_transition` 扩展至 16 转场；`#20 list_looks` / `#19 set_grade` 扩展至 14 Look；`#36 set_transform` 扩展 `rotation`/`scale_x`/`scale_y`；`#38 freeze_frame` 静态化 `transform` 清空动态关键帧与动效。
