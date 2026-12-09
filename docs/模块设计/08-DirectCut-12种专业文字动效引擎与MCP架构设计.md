# 08 · DirectCut 12 种专业文字动效引擎与 MCP 架构设计

> 关联提交：`86b2e27` · 灵感来源：`@_creatorzz_` 视频文字动效 12 选（4 大类 × 3）

---

## 一、设计目标与原则

1. **零外挂纯原生 C++20 渲染与导出统一**：同一套矢量排版与时变光栅器同时服务于桌面端 WebGPU 实时预览与 FFmpeg 硬件加速成片导出，杜绝“预览与导出不一致”。
2. **热路径零退化**：非循环动效在进入静态保持期（`local_t >= animationDuration`）后立即回退到 `anim_bucket == -1` 静态纹理缓存快路径，使 24 槽 GPU 常驻纹理与 SPSC 导出复用依然保持零重绘。
3. **100% `.room` 无损稀疏兼容**：5 个动效扩展字段仅在启用时写入 JSON，传统静态标题不产生任何字段污染。
4. **100% AI 可控且不膨胀工具总数**：严格复用现有 `add_title` 与 `set_title_style`（通过 `action='list_animations'` 发现全部 12 项预设），保持 **83/83** 全软件 MCP 契约总数零回归。

---

## 二、4 大类 12 种动效规格总表

| 分类 (`category`) | 预设 ID | 中文名 / 英文名 | 预览样词 | 默认时长 | 核心视觉数学与渲染机制 |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **高级感入场** (`entrance`) | `mask_reveal` | 遮罩浮现 / Mask Reveal | `FOCUS` | `0.75s` | 基于 `ease_out_cubic` 的基线外裁剪窗 + Y 轴向上滑入揭开 |
| | `blur_reveal` | 虚焦清晰 / Blur Reveal | `CLEAR` | `0.80s` | 1.14x→1.0x 微缩 + 预乘 Alpha ROI 两遍分离盒式模糊（平滑逼近高斯散景，零透明边缘黑晕） |
| | `tracking_expand` | 字距呼吸 / Tracking Expand | `SPACING` | `0.85s` | 围绕行中心按字元序号展开 `+0.36em` 字距后指数收拢 |
| **制造冲击力** (`impact`) | `bounce_drop` | 弹性坠落 / Bounce Drop | `IMPACT` | `0.70s` | 重力回弹曲线 `ease_out_bounce` + 落点高斯脉冲 Squash 微挤压 |
| | `rapid_zoom` | 急速缩放 / Rapid Zoom | `ZOOM` | `0.65s` | `2.45x → 0.93x → 1.0x` 两段高冲量脉冲 + 前段动态径向模糊 |
| | `highlight_underline` | 重点划线 / Highlight Underline | `HIGHLIGHT` | `0.75s` | 文字上浮就位 + 底部自左向右扫出圆角胶囊高光强调条（支持自定义 `animationAccent`） |
| **时尚律动** (`stylish`) | `char_stagger` | 逐字渐显 / Char Stagger | `DESIGN` | `0.90s` | UTF-16 代理对安全拆字，各可见字元错峰 `44%` 窗口独立位移、缩放与淡入 |
| | `wave_motion` | 波浪律动 / Wave Motion | `MOTION` | `0.95s` | 按可见字元序号调制 `0.62 rad` 相位差正弦升降与 ±7.5° 微旋转；循环态 `2π` 周期连续无跳变 |
| | `outline_fill` | 描边转实心 / Outline Fill | `OUTLINE` | `0.85s` | 前段独立渲染高质感矢量描边（支持 `animationAccent`），后段自左向右裁剪灌入实心填充 |
| **专业切换** (`transition`) | `cross_slide` | 交错滑切 / Cross Slide | `START` / `NEXT` | `0.80s` | 若提供 `secondaryText`，前半程主文案左移滑出、后半程副文案右移滑入；否则呈现双层残影交错合拢 |
| | `slice_split` | 水平分割 / Slice Split | `SPLIT` | `0.75s` | 沿文本中心线分割上下两层相向高速拼合，中途伴随 `animationAccent` 激光微光切线 |
| | `width_morph` | 宽窄形变 / Width Morph | `MORPH` | `0.85s` | 围绕几何中心进行 `sx: 0.24→1.0 / sy: 1.62→1.0` 非等比 `ease_out_back` 弹性回正 |

---

## 三、核心模块实现链路

1. **核心模型与 `.room` 往返（`native/core/`）**：
   - [types.hpp](../../native/core/include/directcut/types.hpp) 为 `TextStyle` 增加 `animation`、`animation_duration`、`animation_loop`、`animation_accent`、`secondary_text` 及 `has_animation()`；
   - [room_io.cpp](../../native/core/src/room_io.cpp) 实现 camelCase（`animationDuration`/`animationLoop`/`animationAccent`/`secondaryText`）稀疏读写、未知字段透传白名单及 `Project::sanitize()` 的 `[0.15, 5.0]` 时长边界钳制。
2. **光栅化引擎与量化缓存（`native/media/`）**：
   - [text_renderer.hpp](../../native/media/include/directcut/text_renderer.hpp) 与 [text_renderer.cpp](../../native/media/src/text_renderer.cpp)：Windows 下采用 GDI+ `GraphicsPath` 抗锯齿矢量路径渲染全部 12 种效果，共享提取的 `pargb_bitmap_to_rgba()` 与 ROI 预乘两遍盒式模糊 `apply_separable_box_blur_roi_rgba()`（$O(W_{\text{roi}} \times H_{\text{roi}})$ 与模糊半径无关）；非 Windows 平台保留跨平台像素/矢量兜底；
   - `compute_text_animation_bucket()` 对非循环静态稳态返回 `-1`，动态演进阶段按 60Hz（`animation_loop=true` 时 120 级归一化周期）生成确定性缓存键，并经 [media_exporter.cpp](../../native/media/src/media_exporter.cpp) 传入 `compute_text_cache_key()` 驱动 GPU 帧合成与 NVENC/HEVC 导出。
3. **MCP 协议层（`native/mcp/`）**：
   - [mcp_schemas.cpp](../../native/mcp/src/mcp_schemas.cpp)、[mcp_engine.cpp](../../native/mcp/src/mcp_engine.cpp)、[mcp_tools_timeline.cpp](../../native/mcp/src/mcp_tools_timeline.cpp)、[mcp_tools_effects_export.cpp](../../native/mcp/src/mcp_tools_effects_export.cpp)：支持 `add_title` 直设动效、支持 `set_title_style(action="list_animations")` 返回 4 类 12 项完整目录并在设置非法动画 ID 时明确报错引导，确保标题风格在 `get_project` 中实时可观测。
4. **桌面端 UI 与 5 标签画廊（`apps/desktop/`）**：
   - [wave2Catalog.ts](../../apps/desktop/src/shared/wave2Catalog.ts) 与 [project.ts](../../apps/desktop/src/renderer/src/types/project.ts) 锁定跨进程单一目录真值与 `cloneClipDeep` 深拷贝；
   - [InspectorTextSolid.tsx](../../apps/desktop/src/renderer/src/components/InspectorTextSolid.tsx) 提供 4 分组 `<optgroup>` 预设下拉、时长滑块、循环开关、强调色取色器及 `cross_slide` 切换文案输入；
   - [VisualGalleryModal.tsx](../../apps/desktop/src/renderer/src/components/VisualGalleryModal.tsx)、[App.tsx](../../apps/desktop/src/renderer/src/App.tsx) 与 [theme.css](../../apps/desktop/src/renderer/src/styles/theme.css) 新增第 5 标签页 **文字动效 (12)**，每张卡片内置匹配 C++ 动画曲线的 CSS `@keyframes` 实时演示舞台，支持按 4 大类过滤，一键套用至当前标题或于播放头上方空轨自动插入 3 秒动态标题。
