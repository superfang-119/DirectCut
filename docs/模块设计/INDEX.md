# 模块设计索引

## 已完成
- [01-总体架构与Electron零拷贝方案.md](01-总体架构与Electron零拷贝方案.md) — Electron + C++20 + `wgpu-native` WGSL + `sharedTexture` / `SharedArrayBuffer` 零拷贝架构
- [03-WGSL渲染管线与FFmpeg硬件解码桥接.md](03-WGSL渲染管线与FFmpeg硬件解码桥接.md) — FFmpeg 9.1 LGPL D3D11VA 硬解、`mmap` ScrubCache 与 WGSL 多轨合成
- [04-miniaudio音频主时钟与DSP母带管线.md](04-miniaudio音频主时钟与DSP母带管线.md) — WASAPI 音频主时钟、无锁多轨混音、等功率交叉淡化与波形提取
- [05-MCP服务端与Magic沙箱Diff架构.md](05-MCP服务端与Magic沙箱Diff架构.md) — `127.0.0.1:47920/mcp`、44 工具 C++20 引擎、`?draft=` 隔离沙箱与 `--mcp` 静默桥接架构

## 未完成
- [ ] `02-C++20核心模型与非线性编辑状态机.md`
