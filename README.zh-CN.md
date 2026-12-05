# OpenEditroom（简体中文）

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron + C++20 原生引擎 + `wgpu-native` (WGSL)** 架构。
>
> 灵感源自并 100% 兼容 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）的 `.room` 单文件工程格式与 44 工具 MCP 协议。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md)

---

## 核心特性与架构

1. **Electron 跨平台界面 + 零拷贝 C++20 原生引擎**
   - 界面层采用 Electron + React 19 + TypeScript，1:1 复刻原版 5 套视觉主题（Dark `#0A0A0A` + `#FF4A1C` / Grey / Amber / Light / Auto）、4pt 网格、1.3pt 矢量线框图标与双层 `<canvas>` 动静分层时间轴；
   - 底层媒体解码、GPU 合成、实时音频混音与硬编导出全部运行在 C++20 原生模块（`openeditroom_core.node` / `openeditroom-cli`），通过 Electron `sharedTexture`（Windows D3D11 NT Handle / macOS IOSurface / Linux DMA-BUF）零拷贝直出 `VideoFrame`，辅以 `SharedArrayBuffer` 60Hz 同步时钟与电平表，彻底绕过 React 虚拟 DOM 与 IPC 序列化瓶颈。
2. **一套 WGSL 着色器通吃三端（`wgpu-native`）**
   - 预览、Scrub 合成、调色缩略图、4K/HDR 导出与无头 `--selftest` 共用同一套 WGSL 着色器，原生运行于 Windows（DX12/Vulkan）、macOS（Metal）与 Linux（Vulkan）。
3. **专业调色、WGSL 特效与广播级音频母带（Phase 3 已完成 · 84/84 真机自测全绿）**
   - 8 款内置电影 Look（含 20 参数 Kodak 2383 `Film print`）+ `.cube` 3D LUT、7 色域 Hue/Sat、实时 64-bin Levels 直方图、48³ 绿/蓝幕抠像与 SDF 圆角羽化蒙版、64³ Apple Log / HLG / PQ 色彩管理及 MIT 开源 AMD FidelityFX FSR 1.0（EASU + RCAS）WGSL 超分；
   - ITU-R BS.1770-4 K-加权综合响度计 + 4× 过采样 16-tap Sinc `-1.0 dBTP` 砖墙限幅器 + 4 轮迭代 `-14 / -16 / -23 LUFS` 母带闭环 + 7 步双干声人声隔离；
   - 完整 `FCPXML 1.10` 导出（兼容 Final Cut Pro / DaVinci Resolve）、9:16 / 1:1 / 4:5 Reframe 横转竖导出与检查器 `76pt` 交互曲线。
4. **AI 原生剪辑（44 MCP 工具 + Magic 编排）**
   - 本地 `127.0.0.1:47920/mcp` Streamable HTTP 服务 + 零弹窗轻量原生 `openeditroom-cli --mcp` Stdio 桥接；
   - `?draft=<token>` 内存隔离草稿 + 语义 Diff DAG + 全窗透明蜂群光标演出；
   - 全部本地 AI 模型（`whisper.cpp` / `sherpa-onnx`、`DeepFilterNet3`、`SigLIP 2`、`YuNet`）均采用 MIT / Apache-2.0 商用友好协议并按需下载。
4. **`.room` 跨平台工程互通 + 内建无头自测**
   - 与 macOS 版 Editroom `.room` / `.cutplay` 双向兼容，保留未知字段透传；
   - 原生命令行内建 `openeditroom-cli --selftest`，逐阶段落地像素真值、音频采样真值与编辑状态机不变量回归测试。

---

## 快速开始（Windows 10/11）

```powershell
# 1. 拉取轻量原生依赖（wgpu-native 预编译库 + nlohmann/json）
pwsh -File scripts/fetch-deps.ps1

# 2. 编译 C++20 原生核心并运行无头自测（含真实 GPU WGSL 像素真值测试）
cmake -S native -B native/build -A x64
cmake --build native/build --config Release
.\native\build\cli\Release\openeditroom-cli.exe --selftest

# 3. 安装前端依赖并启动 Electron 开发模式
pnpm install
pnpm --filter @openeditroom/desktop dev
```

详细文档索引请参阅 [docs/INDEX.md](docs/INDEX.md)。
