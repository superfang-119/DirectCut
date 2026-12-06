# OpenEditroom `v1.1.0`（简体中文）

[![CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml)
[![Release: v1.1.0](https://img.shields.io/badge/版本-v1.1.0-ff4a1c.svg)](docs/总结/07-v1.1.0-他有我有他无我也有超越版实测复盘.md)
[![MCP Tools: 62](https://img.shields.io/badge/MCP%20工具-62-10b981.svg)](docs/需求/02-MCP56全软件控制工具契约.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron 35 + C++20 原生引擎 + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio`** 架构。
>
> **`v1.1.0`「他有我有 · 他无我也有」全能超越版**：100% 双向兼容 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）的 `.room` 单文件工程格式与全套桌面剪辑体验，并独创 **5 大纯本地 C++20 生产力引擎**与 **62 项全软件 MCP 控制面**。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md) | [v1.1.0 超越版实测复盘](docs/总结/07-v1.1.0-他有我有他无我也有超越版实测复盘.md)

---

## `v1.1.0` 核心亮点：「他有我有 · 他无我也有」

### 五大独创超越杀手锏（MCP 57 → **62 项工具**）
1. **纯本地 C++20 静音/气口波纹跳剪（`#58 remove_silences`）**：48kHz 立体声 PCM 分窗 RMS 精准检测停顿，支持 `dry_run` 预检、音视频 `link_id` 成对切分、锁轨保护与 BFS 防碰撞波纹前移；内置工具栏/右键 `Cut Silences` 及 Magic AI 快路径（`去静音`/`切气口`/`remove silence`）。
2. **三合一实时专业视频示波器（`#59 get_scopes`）**：单遍扫描输出 **64-bin 亮度直方图 + `128×64` 亮度波形 Waveform + RGB Parade** 及通道裁切率、9 类偏色诊断；检查器一键切换 `Hist | Wave | Parade`，与 `set_ui_state(scope_mode)` 双向同步。
3. **标准 SRT / WebVTT 字幕双向互通（`#60 import_export_captions`）**：兼容 UTF-8 BOM、SRT `,` 与 VTT `.` 时间码，导出自动应用 `captionFixes` 错词替换表，在检查器与导出弹窗均可一键导入/导出。
4. **片段属性跨片段批量复制粘贴（`#61 copy_attributes`）**：支持 `grade` / `effects` / `transform` / `audio` 四大属性组批量复制粘贴（`Ctrl+Shift+C` / `Ctrl+Shift+V` 及右键菜单），自动跳过锁定轨与不兼容片段类型。
5. **AI 工程体检与一键安全修复（`#62 project_health_check`）**：扫描断链素材、未使用素材、黑场空隙、孤儿联动、静音片段、标题安全区越界与响度风险 7 大类问题，给出 `0–100` 健康评分与原子安全修复（默认绝不误删未使用素材），顶栏 `Health` 弹窗直达。

### 全栈桌面交互、4K60+ GPU 管线与广播音频
- **100% Editroom 高密度桌面体验（Electron 35 + React 19 + TS）**：5 套主题（Dark/Grey/Amber/Light/`system`）、多项目 Tab 栏与 2 秒原子自动保存、`stripMode` 真绘制视频/静图胶片条缩略图、多选 + 空白区 Marquee 框选、缩放滑块 + `Z` 适配全长 + 光标锚点滚轮缩放、可拖拽淡入淡出圆柄（Fade Handles）、双三角斜纹转场微标、MEDIA 卡片拖拽直投时间轴、J/K/L 正反梭播、Q/W 波纹裁剪、`grade.off` A/B 绕过对比与一键重置、`.cube` LUT 清除、素材文件夹（`folders`）与隐藏（`hiddenMedia`）、Text/Solid/Captions 专属检查器，以及严守 `isComposing`/`keyCode === 229` 的中文 IME 四重防线。
- **一套 WGSL 着色器通吃三端（`wgpu-native` + FFmpeg 9.1 LGPL）**：8 款电影 Look（含 Kodak 2383 `Film print`）+ `.cube` 3D LUT、7 色域 Hue/Sat、48³ 绿/蓝幕抠像、SDF 圆角羽化蒙版、64³ Apple Log/HLG/PQ、MIT AMD FidelityFX FSR 1.0（EASU + RCAS）超分、**9:16 竖屏 Reframe 88% 安全宽自动换行（零裁字）**与同轨覆盖联动音频防孤儿清理。
- **广播级音频主时钟与全格式交付**：独立 `miniaudio` 音频主时钟（WASAPI / CoreAudio / PipeWire）、无锁混音与声轨自动闪避（`duckUnder`）、ITU-R BS.1770-4 + 4× Sinc `-1.0 dBTP` 限幅 + `-14/-16/-23 LUFS` 闭环、7 步人声隔离、NVENC H.264/HEVC MP4、24-bit WAV、FCPXML 1.10 与 `.srt`/`.vtt`。
- **AI 原生剪辑平台**：环回 Streamable HTTP MCP（`http://127.0.0.1:47920/mcp`，DNS Rebinding 防护）+ `openeditroom-cli --mcp` Stdio 桥接 + `?draft=<token>` 隔离沙箱 Diff 审阅 + `Ctrl+K` Magic AI 导演栏（零延迟确定性快路径 + 本地 Ollama/LM Studio/OpenAI 编排）+ 全窗透明蜂群光标演出。

---

## `v1.1.0` 真机实测验收指标

实测环境：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`

| 验收项目 | 执行命令 | `v1.1.0` 实机真值结果 | 结论 |
|---|---|---|---|
| **C++20 无头全量自测** | `pnpm selftest` | **147 / 147 passed, 0 failed**（含 16 项 `v1.1.0` 专项断言、20 轮 500 步 `SeededRandom` 洗牌、`100/100` `.room` 往返、0 并发错误、62 工具、9:16 `edge_px=0`） | **PASS** |
| **色卡与多格式回归** | `pnpm format-check` | `Film print` 6 色卡 + 256 灰阶 GPU vs CPU：**`max_abs_err = 1/255`**，`MAE = 0.3093`，`RMSE = 0.3711`，`black_lift = 9`，`white = 238`；H.264/HEVC × 16:9 & 9:16 往返 4/4（`48.45–59.49 fps`） | **PASS** |
| **4K 32³ LUT Compute** | `pnpm bench` | `3840×2160`：平均 **`8.50 ms`**（`p50 8.62 ms`, `p95 9.04 ms`）→ **`117.63 fps`** | **达标（60fps+）** |
| **4K 3 层多轨 WGSL 合成** | `pnpm bench` | `3840×2160` 3 层 + 32³ LUT + Mask + Title：平均 **`10.84 ms`**（`p50 10.84 ms`）→ **`92.25 fps`** | **达标（60fps+）** |
| **12fps `ScrubCache` mmap 倒放** | `pnpm bench` | Win32 `MapViewOfFile` 零拷贝倒放：平均 **`0.97 ms`**（`p50 0.85 ms`）→ **`1,033.73 fps`** | **达标（17× 余量）** |
| **62 工具真实 HTTP MCP E2E** | `pnpm test:mcp:full` | **31 / 31 passed, 0 failed (`15.03s`)**；720p & 9:16 NVENC MP4 音画差均为 **`19 ms`**，9:16 响度 **`-14.08 LUFS`**，抽帧目视核验长标题自动折 3 行、字幕应用 `captionFixes` 折 2 行、零裁边 | **PASS** |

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
pnpm selftest         # 147 项 C++20 无头断言
pnpm format-check     # Film print 32³ LUT 色卡与 H.264/HEVC 往返校验
pnpm bench            # 4K60 WGSL 多轨合成与倒放基准压测
pnpm typecheck        # TypeScript 严格类型检查
pnpm build            # Electron 生产构建
pnpm test:mcp:full    # 62 工具真实 HTTP MCP 全量验收 + NVENC / 9:16 导出

# 4. 启动 Electron 开发模式，或打包 Windows NSIS 安装包 + Portable 便携版（产物输出至 ./dist/）
pnpm dev
pnpm dist:win
```

> 仓库已配置覆盖 **Windows x64（主平台）、macOS arm64、Linux x64** 的三端 CI 工作流（[.github/workflows/ci.yml](.github/workflows/ci.yml)）与跨平台发行打包配置（[apps/desktop/electron-builder.yml](apps/desktop/electron-builder.yml)）。全量分类文档索引请参阅 [docs/INDEX.md](docs/INDEX.md)。

---

## 开源许可

MIT License — 详见 [LICENSE](LICENSE)。
FFmpeg 9.1 LGPL 动态库保持独立于 ASAR 之外并随发行包附带 `LGPL 2.1+` 许可文本，允许用户自由替换。致敬 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）。
