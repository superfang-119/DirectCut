# DirectCut `v1.8.0`（简体中文）

[![三端 CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml)
[![版本: v1.8.0](https://img.shields.io/badge/版本-v1.8.0-ff4a1c.svg)](docs/总结/16-v1.8.0真正100%全软件MCP可控72工具与自动化覆盖升级总结.md)
[![MCP 工具: 72/72](https://img.shields.io/badge/MCP%20工具-72%2F72%20(100%25)-10b981.svg)](docs/需求/10-MCP72全软件100%可控契约与桌面103IPC映射核验-v1.8.0.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron 35 + C++20 原生引擎 + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio` + 动态 ONNX Runtime** 架构。
>
> **DirectCut**（原 OpenEditroom 无损品牌升级）：**100% 保持对 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）`.room` 工程格式的双向无损兼容，同时支持 `.dcut` 专属后缀**，提供 **72/72 真正 100% 全软件 MCP 可控**、**4K 140+ fps 零拷贝 GPU 实时合成**、**10-bit HLG/PQ HDR & ProRes 广播交付**与**纯本地离线 AI 剪辑闭环**。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md) | [MCP 72 工具全量契约](docs/需求/10-MCP72全软件100%可控契约与桌面103IPC映射核验-v1.8.0.md) | [跨平台签名发版与三端 CI 手册](docs/培训/03-跨平台签名发版与三端CI运维手册.md)

---

## 核心特性（`v1.8.0`）

- **100% `.room` 双向无损兼容 + `.dcut` 专属后缀**：无缝打开、编辑与保存原版 `.room` 与全新 `.dcut` 工程；主环境变量 `DIRECTCUT_*` 自动回退兼容旧 `OPENEDITROOM_*`，`localStorage`（`directcut.*`）自动平滑迁移旧 `openeditroom.*`，HTTP 软断连头同时识别 `X-DirectCut-From` 与 `X-Editroom-From`。
- **真正 100% 全软件 MCP 可控（`72 / 72 工具`）**：环回 Streamable HTTP（`http://127.0.0.1:47920/mcp`，防 DNS Rebinding）+ `directcut-cli --mcp` Stdio 桥接，经独立审计确认覆盖桌面全部 57 项核心业务通道（**0 核心业务盲区**）：原版 44 项 100% 拉齐 + 28 项独创高阶能力（多标签页与崩溃恢复 `manage_tabs`、60 项快捷键热重绑 `manage_shortcuts`、实时硬件遥测 `get_telemetry`、AI 导演编排 `magic_director`、快捷时间轴 `quick_timeline_ops`、应用内 7 模型管理 `model_manager`、自动更新 `app_updater`、静音波纹跳剪 `remove_silences`、三合一示波器 `get_scopes`、SRT/VTT 互通 `import_export_captions`、属性批量复制 `copy_attributes`、工程体检 `project_health_check`、失联重连 `relink_media`、离线转写 `transcribe_media`、5 大社区案例库 `case_library`、`?draft=` 沙箱与原子 `batch_edit`），并由 `test:mcp` 与 `test:mcp:full` 双模式强制守卫 **`called=72/72 missing=none`**。
- **一套 WGSL 通吃三端的 4K140+ 实时 GPU 管线**：双槽持久化 GPU Staging Ring + OS 跨进程无锁 `SharedFrameRing` + WebGL2 双 PBO 异步 DMA 直传、16F 线性浮点 HDR 预览、32³/64³ 3D LUT（8 款内置电影 Look + `.cube`）、7 色域 Hue/Sat、48³ 绿/蓝幕抠像、SDF 圆角羽化蒙版与可分离高斯阴影、AMD FidelityFX FSR 1.0、活跃轨分段解码窗口化与 **9:16 竖屏安全区自动换行**。
- **广播级音频主时钟与全格式母带交付**：独立 `miniaudio` 音频主时钟（WASAPI / CoreAudio / PipeWire）、自动滚动后台预渲染与每轨独立预备槽、声轨自动闪避（`duckUnder`）、ITU-R BS.1770-4 响度母带 + 4× Sinc `-1.0 dBTP` 真峰值限制、纯 C++20 WSOLA 变速不变调与双段 MMSE-LSA 人声增强、硬件 `h264_nvenc` / `hevc_nvenc`（含 10-bit HLG & PQ HDR）、Apple ProRes 422 HQ / 4444、24-bit WAV、FCPXML 1.10 与 `.srt`/`.vtt`。
- **本地优先离线 AI 与导演编排**：零依赖动态挂接原生 ONNX Runtime C API v28（`YuNet` 人脸、`CLIP ViT-B/32`、`Aesthetic MLP` 支持热切 DLL）、内置 7 款 Whisper/ONNX 模型管理器（支持官方/HF-Mirror 镜像切换与 SHA-256 校验）、`<5ms` C++ 零 Token 确定性快路径 + `Choreographer V2` 真 DAG + `LocalBrain` Ollama 结构化槽位编译 + Claude Code / Codex CLI 编排（内置隔离 `directcut-builtin` 防缓存劫持）+ 双向磁盘目录监听同步（`DesktopFolderWatcher`）。

---

## Phase 0（`DirectCut v1.8.0`）9 大双轨门禁真机实测

实测环境：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`

| # | 验收门禁 | 执行命令 | `DirectCut v1.8.0` 实机真值结果 | 结论 |
|---:|---|---|---|---|
| 1 | **C++20 无头全量自测** | `pnpm selftest` | **230 / 230 passed, 0 failed**（`directcut-cli.exe --selftest`；含 `.room`/`.dcut` 往返、环境变量回退、双头软断连、真 ONNX `OrtSession::Run`、双槽 Staging Ring 与 72 工具全绿） | **PASS** |
| 2 | **色卡与 HDR10 回归** | `pnpm format-check` | `Film print` 32³ LUT `max_abs_err = 1/255`, `MAE = 0.3093`, `RMSE = 0.3711`；H.264/HEVC × 16:9/9:16 4/4（`74.2–98.3 fps`）；**10-bit HEVC HLG & PQ** 6 色块双 PASS | **PASS** |
| 3 | **4K60+ 合成与倒放压测** | `pnpm bench` | 4K 32³ LUT **`6.95 ms / 143.86 fps`**；4K 3 层双槽 Staging Ring **`6.84 ms / 146.24 fps`**；1080p 预览 **`5.15 ms / 194.36 fps`**；1080p 倒放 `106.36 fps`；`ScrubCache` mmap **`0.70 ms / 1,418.58 fps`** | **达标（60fps+）** |
| 4 | **前端类型与生产构建** | `pnpm typecheck && pnpm build` | **0 errors**（`@directcut/desktop`：main `260.68 kB` / preload `13.66 kB` / renderer `437.90 kB`） | **PASS** |
| 5 | **前端单元测试** | `pnpm test:unit` | **35 / 35 passed, 0 failed**（20 suites，含 `brand.ts` 向下兼容单测） | **PASS** |
| 6 | **跨平台品牌图标校验** | `node scripts/make-icon.mjs --check` | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) 三端魔数与尺寸全过 | **PASS** |
| 7 | **发版前置干跑校验** | `pnpm release:dry-run` | **`DRY-RUN OK (v1.8.0)`**（三源版本一致 + 图标校验 + 内存预览 `SHA256SUMS` / `latest.yml` / `appcast.xml`） | **PASS** |
| 8 | **72/72 真实 HTTP MCP E2E** | `pnpm test:mcp` / `pnpm test:mcp:full` | 标准 **69 / 69 (`14.63s`)** 与全量 **72 / 72 (`26.27s`)**；双模式均强制 **`called=72/72 missing=none`**，覆盖 NVENC 720p、9:16（`-14.11 LUFS`）、ProRes 422 HQ、10-bit HLG 与 `.room`/`.dcut` 双向无损往返 | **PASS** |
| 9 | **CDP 点击级 UI E2E** | `pnpm test:ui` | **9 / 9 passed (`11.22s`)**；纯 Node 22 零依赖真实 Electron CDP 点击/按键/截屏（`WebGL2-PBO`，**0 exceptions / 0 console errors**） | **PASS** |

---

## 快速开始与 Windows 打包（Windows 10/11）

```powershell
# 1. 拉取原生预编译依赖（wgpu-native v29.0.1.1 / FFmpeg 9.1 LGPL / miniaudio / nlohmann/json）
pwsh -File scripts/fetch-deps.ps1

# 2. 安装前端依赖并串行编译 C++20 CLI（directcut-cli.exe）与 Node-API 插件（directcut_core.node）
pnpm install
pnpm build:native
pnpm build:addon

# 3. 运行全套 9 大双轨真机自测与压测
pnpm selftest         # 230 项 C++20 无头断言
pnpm format-check     # Film print 32³ LUT 色卡与 H.264/HEVC/HDR10 往返校验
pnpm bench            # 4K60+ WGSL 多轨合成、双槽 Staging Ring 与倒放基准
pnpm test:unit        # 35 项前端核心单测（@directcut/desktop）
pnpm typecheck        # TypeScript 严格类型检查
pnpm build            # Electron 生产构建
pnpm release:dry-run  # 三源版本一致、图标与发版元数据预检
pnpm test:mcp:full    # 72/72 全工具真实 HTTP MCP 验收 + NVENC / ProRes / HLG 导出
pnpm test:ui          # 纯 Node 22 真实 CDP 点击级桌面 UI 自动化

# 4. 一键启动 DirectCut，或打包 Windows NSIS 安装包 + Portable 便携版（产物输出至 ./dist/）
.\start-directcut.bat
pnpm dev
pnpm dist:win
```

> 仓库已配置覆盖 **Windows x64（主平台）、macOS arm64、Linux x64** 的三端真机 CI（[.github/workflows/ci-cross-platform.yml](.github/workflows/ci-cross-platform.yml)）与签名发布流水线（[.github/workflows/release.yml](.github/workflows/release.yml)、[apps/desktop/electron-builder.yml](apps/desktop/electron-builder.yml)）。全量分类文档索引请参阅 [docs/INDEX.md](docs/INDEX.md)。

---

## 开源许可

MIT License — 详见 [LICENSE](LICENSE)。
FFmpeg 9.1 LGPL 动态库保持独立于 ASAR 之外并随发行包附带 `LGPL 2.1+` 许可文本，允许用户自由替换。远端仓库地址沿用 `https://github.com/superfang-119/OpenEditroom`。致敬 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）。
