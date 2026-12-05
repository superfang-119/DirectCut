# 总体架构与 Electron 零拷贝方案

## 1. 三层物理隔离
1. **Electron 渲染进程 (`apps/desktop/src/renderer`)**：React 19 + TypeScript 极简原子 UI（零重型组件库）、5 套原版 CSS 变量主题、双层 `<canvas>` 动静分层时间轴、全窗 `pointer-events: none` Magic 光标演出层。
2. **Electron 主进程 (`apps/desktop/src/main`)**：多 Tab 生命周期（后台 Tab 自动挂起解码器）、`.room` 2 秒防抖原子自动保存、MCP Streamable HTTP (`127.0.0.1:47920/mcp`)、Magic 外部 CLI 沙箱调度与 `sharedTexture` 转发。
3. **C++20 原生核心 (`native/`)**：单份代码编译出两个目标——供 Electron 加载的 Node-API 插件 `openeditroom_core.node`，与供 CI/用户/MCP 桥接使用的无头原生程序 `openeditroom-cli`。

## 2. 两条零拷贝高频通道
- **视频帧通道（4K 预览封顶 1080p）**：`FFmpeg libav*` 硬件解码 → `wgpu-native` WGSL 合成 → 导出单张共享 GPU 纹理句柄（Win D3D11 NT Handle / macOS IOSurface / Linux DMA-BUF）→ Electron `sharedTexture.importSharedTexture()` → Renderer `VideoFrame` 绘制至 `<canvas>`（三缓冲池 + SyncToken 释放，老驱动自动回退预分配 `SharedArrayBuffer` 环形缓冲）。
- **时钟与电平表通道（60/120Hz）**：`miniaudio` 音频主时钟直接写 4KB `SharedArrayBuffer`（含 `playheadSec`, `frameIndex`, `peakL`, `peakR`, `rmsL`, `rmsR`, `clipFlags`），Renderer `requestAnimationFrame` 直读刷新 Canvas 播放头与电平表，**播放时 React 零重渲染**。

## 3. 单源 WGSL 一致性原则
`native/gpu/shaders/*.wgsl` 作为唯一视觉算法真源，同时服务：
1. 实时 1080p 预览与 Scrub 合成；
2. 完整 4K / 10-bit HDR 硬件导出；
3. `openeditroom-cli --selftest` 离屏像素真值回归验证。
