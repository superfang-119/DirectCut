# 模块设计索引（`v2.0.0`）

## 已完成
- [01-总体架构与Electron零拷贝方案.md](01-总体架构与Electron零拷贝方案.md) — Electron + C++20 + `wgpu-native` WGSL + `sharedTexture` / `SharedArrayBuffer` 零拷贝架构
- [02-C++20核心模型与非线性编辑状态机.md](02-C++20核心模型与非线性编辑状态机.md) — `.room` v1 数据模型（含 `folders`/`hiddenMedia`/`captionFixes`/`magicHistory` 透传）、SpeedRamp Simpson/二分、200 步快照 Undo/Redo、Q/W 波纹裁剪、Sticky Edges 24 步二分防碰撞与同轨联动音频清理
- [03-WGSL渲染管线与FFmpeg硬件解码桥接.md](03-WGSL渲染管线与FFmpeg硬件解码桥接.md) — FFmpeg 9.1 LGPL D3D11VA 硬解、`mmap` ScrubCache 与 WGSL 多轨合成
- [04-miniaudio音频主时钟与DSP母带管线.md](04-miniaudio音频主时钟与DSP母带管线.md) — WASAPI 音频主时钟、无锁多轨混音、等功率交叉淡化与波形提取
- [05-MCP服务端与Magic沙箱Diff架构.md](05-MCP服务端与Magic沙箱Diff架构.md) — `127.0.0.1:47920/mcp`、**65 工具**全软件 C++20 MCP 引擎（按 4 域模块化拆分 + 32 LRU 沙箱 + 15s 超时 + `413` 守卫）、`?draft=` 隔离沙箱与 `--mcp` 静默桥接架构
- [06-Editroom-AI操作特色动画与蜂群演出架构.md](06-Editroom-AI操作特色动画与蜂群演出架构.md) — **Editroom 5 大 AI 动画子系统 1:1 复刻架构**（`MagicThinking` 挖孔暗幕/扫描/点阵/蚂蚁线幽灵、`MagicShow` 14–64 黄金角蜂群与 4 大道具、`Performer` + `AgentPresence` 12s 呼吸停泊、顶栏活态动词流/`MagicNotePopover` 与 C++20/Main/Preload 零阻塞异步契约）
- [07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md](07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md) — **`DirectCut v2.0.0`（Wave 2）原生引擎与 82 工具 MCP 架构设计**：`fx_post.wgsl` 18 特效 + 16 电影级转场（SDR/HDR16F 双通）+ 14 胶片 Look + 18 爆款字幕模板/胶囊/5 动效/3×3 锚点/CJK 断行/UTF-16 djb2 双语指纹 + 9 属性贝塞尔 de Casteljau 分裂 + `FlexCrop`/`BackgroundFill`/8 布局/Auto-Reframe + `18×32` 单调栈安全区 & 两级金字塔 NCC 追踪 + 多机位三级同步（局部零均值 Pearson+能量门控）与可逆切机位 + `Slip` 滑移 + `#78–#82` 协议契约
- [FFmpeg原生集成与电影级渲染管线设计.md](FFmpeg原生集成与电影级渲染管线设计.md) — **FFmpeg 9.1 LGPL 原生集成与电影级渲染管线设计**：`libavfilter` 6 套 LGPL 预设与 RGBA/48kHz 零漂移滤波、`libass` `cinema_clean` 单行字幕、闭式 `compute_pixel_slot_placement`、4× 超采样 `alimiter` 防 AAC MDCT 过冲（`<= -1.3 dBTP`）、`#83 ffmpeg_filter` 协议及 EP-Tech05 747.5s 全长复刻 A/B 验收实测
- [08-DirectCut-12种专业文字动效引擎与MCP架构设计.md](08-DirectCut-12种专业文字动效引擎与MCP架构设计.md) — **12 种专业文字动效引擎与 MCP 架构设计**：4 大类 12 种预设（遮罩浮现/虚焦清晰/字距呼吸/弹性坠落/急速缩放/重点划线/逐字渐显/波浪律动/描边转实心/交错滑切/水平分割/宽窄形变）、Windows GDI+ 矢量与预乘 ROI 模糊、UTF-16 安全拆字、60Hz 量化桶与 `.room` 零污染稀疏序列化、5 标签画廊与 `add_title`/`set_title_style` MCP 控制契约

## 未完成
- `DirectCut v1.0.0+` 全部核心架构与模块设计文档已归档完毕。
