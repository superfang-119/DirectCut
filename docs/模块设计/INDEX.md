# 模块设计索引（`v1.2.0`）

## 已完成
- [01-总体架构与Electron零拷贝方案.md](01-总体架构与Electron零拷贝方案.md) — Electron + C++20 + `wgpu-native` WGSL + `sharedTexture` / `SharedArrayBuffer` 零拷贝架构
- [02-C++20核心模型与非线性编辑状态机.md](02-C++20核心模型与非线性编辑状态机.md) — `.room` v1 数据模型（含 `folders`/`hiddenMedia`/`captionFixes`/`magicHistory` 透传）、SpeedRamp Simpson/二分、200 步快照 Undo/Redo、Q/W 波纹裁剪、Sticky Edges 24 步二分防碰撞与同轨联动音频清理
- [03-WGSL渲染管线与FFmpeg硬件解码桥接.md](03-WGSL渲染管线与FFmpeg硬件解码桥接.md) — FFmpeg 9.1 LGPL D3D11VA 硬解、`mmap` ScrubCache 与 WGSL 多轨合成
- [04-miniaudio音频主时钟与DSP母带管线.md](04-miniaudio音频主时钟与DSP母带管线.md) — WASAPI 音频主时钟、无锁多轨混音、等功率交叉淡化与波形提取
- [05-MCP服务端与Magic沙箱Diff架构.md](05-MCP服务端与Magic沙箱Diff架构.md) — `127.0.0.1:47920/mcp`、**65 工具**全软件 C++20 MCP 引擎（按 4 域模块化拆分 + 32 LRU 沙箱 + 15s 超时 + `413` 守卫）、`?draft=` 隔离沙箱与 `--mcp` 静默桥接架构
- [06-Editroom-AI操作特色动画与蜂群演出架构.md](06-Editroom-AI操作特色动画与蜂群演出架构.md) — **Editroom 5 大 AI 动画子系统 1:1 复刻架构**（`MagicThinking` 挖孔暗幕/扫描/点阵/蚂蚁线幽灵、`MagicShow` 14–64 黄金角蜂群与 4 大道具、`Performer` + `AgentPresence` 12s 呼吸停泊、顶栏活态动词流/`MagicNotePopover` 与 C++20/Main/Preload 零阻塞异步契约）

## 未完成
- `v1.2.0` 全部核心模块设计文档已归档完毕。
