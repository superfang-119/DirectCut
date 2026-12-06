# OpenEditroom `v1.0.0`（简体中文）

[![CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml)
[![Release: v1.0.0](https://img.shields.io/badge/版本-v1.0.0-ff4a1c.svg)](docs/总结/06-Phase5-4K60压测与完整复刻收官复盘.md)
[![MCP Tools: 57](https://img.shields.io/badge/MCP%20工具-57-10b981.svg)](docs/需求/02-MCP56全软件控制工具契约.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron 35 + C++20 原生引擎 + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio`** 架构。
>
> **`v1.0.0` Editroom 全功能完整复刻版**，灵感源自并 100% 双向兼容 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）的 `.room` 单文件工程格式，并提供 **57 项全软件 MCP 控制面**。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md) | [Phase 5 v1.0.0 收官实测复盘](docs/总结/06-Phase5-4K60压测与完整复刻收官复盘.md)

---

## 核心特性与 v1.0.0 亮点

1. **100% Editroom 桌面端体验复刻（Electron 35 + React 19 + TypeScript）**
   - **5 套完整视觉主题**：Dark（`#0A0A0A` + `#FF4A1C`）、Grey、Amber、Light 及 **`system`**（实时跟随操作系统浅/深色切换）；
   - **多项目 Tab 栏与 2 秒原子自动保存**：每标签独立工程、200 步 Undo/Redo 栈与播放头，`Ctrl+S` 与 2 秒防抖通过 `.tmp + rename` 原子落盘，彻底杜绝写盘损坏；
   - **专业非编快捷键与中文 IME 四重防线**：双层 `<canvas>` 动静分层时间轴、**J/K/L**（`1×/2×/4×` 正反梭播）、**Q/W** 波纹首尾裁剪（全轨跨轨联动 BFS 传递闭包 + 24 步二分防碰撞）、Sticky Edges 粘性边界、`?` 快捷键速查弹窗与右键上下文菜单，严守 `isComposing` / `keyCode === 229` 隔离红线，中文输入选字零误触；
   - **完整素材组织与检查器面板**：支持素材文件夹分组（`folders`）、隐藏/显示（`hiddenMedia`），检查器按片段类型呈现 **Text**（字体/字号/描边/阴影/坐标）、**Solid**（10 色色板取色）与 **Captions**（单句覆写 `overrides` + 全局错词替换 `captionFixes`）专属面板。
2. **一套 WGSL 着色器通吃三端，真机实测稳达 4K60（`wgpu-native` + FFmpeg 9.1 LGPL）**
   - 预览、Scrub 合成、调色缩略图、4K/HDR 导出、`--format-check`、`--bench` 与 `--selftest` 共用同一套 WGSL 着色器，原生运行于 Windows（DX12/Vulkan）、macOS（Metal）与 Linux（Vulkan）；
   - 8 款内置电影 Look（含 20 参数 Kodak 2383 `Film print`）+ `.cube` 3D LUT、7 色域 Hue/Sat、实时 64-bin 严格 PMF 直方图、48³ 绿/蓝幕抠像与 SDF 圆角羽化蒙版、64³ Apple Log/HLG/PQ 还原、MIT 开源 AMD FidelityFX FSR 1.0（EASU + RCAS）超分；
   - **9:16 竖屏 Reframe 安全区自动换行**：底图裁剪缩放与文字叠加分层解耦，按输出画幅 `88%` 安全宽自动中英文换行与等比缩字号，彻底根治竖屏导出左右裁字；同轨覆盖视频同步清理联动孤儿音频。
3. **广播级音频主时钟与全格式交付**
   - 独立 `miniaudio` 音频主时钟（WASAPI / CoreAudio / PipeWire）、无锁多轨混音与声轨自动闪避（`duckUnder`）、ITU-R BS.1770-4 K-加权综合响度计 + 4× 过采样 16-tap Sinc `-1.0 dBTP` 砖墙限幅 + 4 轮迭代 `-14 / -16 / -23 LUFS` 母带闭环 + 7 步双干声人声隔离；
   - 原生支持硬件 H.264/HEVC MP4（`h264_nvenc`/`hevc_nvenc`）、9:16/1:1/4:5 Reframe、24-bit WAV 与 `FCPXML 1.10`（兼容 Final Cut Pro / DaVinci Resolve）。
4. **AI 原生剪辑：57 项全软件 MCP 工具 + Magic AI 编排 + 蜂群光标**
   - 本地环回 `http://127.0.0.1:47920/mcp` Streamable HTTP 服务（DNS Rebinding 防护）+ 零弹窗 `openeditroom-cli --mcp` Stdio 桥接，一键接入 Claude Code / Codex / Claude Desktop；
   - **57 项全软件 MCP 工具**（含 v1.0.0 新增 `#57 organize_media`、`set_captions(fixes)`、`trim_clip(ripple)`、`set_ui_state(theme:"system", modal:"shortcuts")`），支持 `?draft=<token>` 内存隔离试剪沙箱与语义 Diff 审阅、`Ctrl+K` 中文 `@` 提及 MagicBar（11 组 `< 0.25 ms` 零延迟确定性快路径 + 本地 Ollama/LM Studio/OpenAI 工具编排）及全窗 `pointer-events: none` 透明多智能体蜂群光标演出。

---

## `v1.0.0` 真机实测验收指标

实测环境：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`

| 验收项目 | 执行命令 | 实机真值结果 | 结论 |
|---|---|---|---|
| **C++20 无头全量自测** | `pnpm selftest` | **131 / 131 passed, 0 failed**（含 20 轮 500 步 `SeededRandom` 洗牌、`100/100` `.room` 往返、0 并发错误、57 工具、9:16 边缘裁字 `edge_px=0`） | **PASS** |
| **色卡与多格式回归** | `pnpm format-check` | `Film print` 6 色卡 + 256 灰阶 GPU vs CPU：**`max_abs_err = 1/255`**，`MAE = 0.3093`，`RMSE = 0.3711`，`black_lift = 9`，`white = 238`；H.264/HEVC × 16:9 & 9:16 往返 4/4 | **PASS** |
| **4K 32³ LUT Compute** | `pnpm bench` | `3840×2160`：平均 **`12.33 ms`**（`p50 11.83 ms`, `p95 15.08 ms`）→ **`81.11 fps`** | **达标（60fps+）** |
| **4K 3 层多轨 WGSL 合成** | `pnpm bench` | `3840×2160` 3 层 + 32³ LUT + Mask + Title：平均 **`16.35 ms`**（`p50 16.45 ms`）→ **`61.17 fps`** | **达标（60fps+）** |
| **12fps `ScrubCache` mmap 倒放** | `pnpm bench` | Win32 `MapViewOfFile` 零拷贝倒放：平均 **`0.83 ms`**（`p50 0.79 ms`）→ **`1,202.72 fps`** | **达标（20× 余量）** |
| **真实 HTTP MCP 端到端** | `pnpm test:mcp:full` | **26 / 26 passed, 0 failed (`13.88s`)**；720p & 9:16 NVENC MP4 音画差均为 **`19 ms`**，9:16 响度 **`-14.08 LUFS`**，抽帧目视核验长标题自动折 3 行、字幕应用 `captionFixes` 折 2 行、零裁边 | **PASS** |

完整详测报告：[色卡与多格式回归报告](docs/测试/03-色卡与多格式回归报告.md) | [4K60 实时合成与倒放基准数据](docs/测试/04-4K60实时合成与倒放基准数据.md) | [快捷键与中文 IME 交互规格](docs/需求/03-快捷键与中文IME交互规格.md)

---

## 快速开始与 Windows 打包（Windows 10/11）

```powershell
# 1. 拉取原生预编译依赖（wgpu-native v29.0.1.1 / FFmpeg 9.1 LGPL / miniaudio / nlohmann/json）
pwsh -File scripts/fetch-deps.ps1

# 2. 安装前端依赖并串行编译 C++20 CLI 与 Node-API 插件
pnpm install
pnpm build:native
pnpm build:addon

# 3. 运行全套双轨真机自测与压测
pnpm selftest         # 131 项 C++20 无头断言
pnpm format-check     # Film print 32³ LUT 色卡与 H.264/HEVC 往返校验
pnpm bench            # 4K60 WGSL 多轨合成与倒放基准压测
pnpm typecheck        # TypeScript 严格类型检查
pnpm build            # Electron 生产构建
pnpm test:mcp:full    # 57 工具真实 HTTP MCP 全量验收 + NVENC / 9:16 导出

# 4. 启动 Electron 开发模式，或打包 Windows NSIS 安装包 + Portable 便携版（产物输出至 ./dist/）
pnpm dev
pnpm dist:win
```

> 仓库已配置覆盖 **Windows x64（主平台）、macOS arm64、Linux x64** 的三端 CI 工作流（[.github/workflows/ci.yml](.github/workflows/ci.yml)）与跨平台发行打包配置（[apps/desktop/electron-builder.yml](apps/desktop/electron-builder.yml)）。全量分类文档索引请参阅 [docs/INDEX.md](docs/INDEX.md)。

---

## 开源许可

MIT License — 详见 [LICENSE](LICENSE)。
FFmpeg 9.1 LGPL 动态库保持独立于 ASAR 之外并随发行包附带 `LGPL 2.1+` 许可文本，允许用户自由替换。致敬 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）。
