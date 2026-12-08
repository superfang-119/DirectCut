# DirectCut `v2.0.0`（简体中文）

[![三端 CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml)
[![版本: v2.0.0](https://img.shields.io/badge/版本-v2.0.0-ff4a1c.svg)](docs/总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md)
[![MCP 工具: 82/82](https://img.shields.io/badge/MCP%20工具-82%2F82%20(100%25)-10b981.svg)](docs/模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron 35 + C++20 原生引擎 + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio` + 动态 ONNX Runtime** 架构。
>
> **DirectCut `v2.0.0`**（原 OpenEditroom 无损品牌升级）：**100% 保持对 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）`.room` 工程格式的双向无损兼容，同时支持 `.dcut` 专属后缀**，提供 **82/82 真正 100% 全软件 MCP 可控**、**18 WGSL FX + 16 电影级转场 + 14 胶片 Look**、**18 套爆款字幕与双语指纹**、**9 属性贝塞尔 de Casteljau 关键帧**、**`18×32` 安全区避脸 / 动态 Auto-Reframe / 金字塔 NCC 目标追踪**、**多机位三级同步与可逆切机位**、**`timeline.md` 脚本与真音画文字剪辑**及 **4K 144+ fps 零拷贝 GPU 实时合成**。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md) | [v2.0.0 原生引擎与 82 工具架构](docs/模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md) | [v2.0.0 Wave 2 升级总结](docs/总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md)

---

## 核心特性（`v2.0.0`）

- **100% `.room` 双向无损兼容 + `.dcut` 专属后缀 + 版本快照防损**：无缝打开、编辑与保存 `.room` 与 `.dcut` 工程（全部 Wave 2 扩展字段稀疏可选）；损坏/高版本工程自动阻断 2s 自动保存覆盖；双端共享命名版本快照与 30s/5m 自动里程碑（`#77 manage_versions`）；主环境变量 `DIRECTCUT_*` 自动回退 `OPENEDITROOM_*`，`localStorage` 与 HTTP 双头平滑兼容。
- **真正 100% 全软件 MCP 可控（`82 / 82 工具`）**：环回 Streamable HTTP（`http://127.0.0.1:47920/mcp`，防 DNS Rebinding）+ `directcut-cli --mcp` Stdio 桥接 + **6 家客户端一键原子接入**（Claude Code / Codex / Claude Desktop / Cursor / Antigravity / Windsurf）；原版 44 项 100% 拉齐 + 38 项独创能力（`v2.0.0` 新增 **`#78 set_fx_stack`** 18 特效、**`#79 manage_keyframes`** 9 属性立方贝塞尔关键帧、**`#80 apply_layout_and_reframe`** FlexCrop/模糊底/8 布局/Auto-Reframe、**`#81 track_and_safe_zones`** `18×32` 避脸安全区 & NCC 追踪与 **`#82 multicam_edit`** 多机位同步切机位），由 `test:mcp` 与 `test:mcp:full` 双模式强制守卫 **`called=82/82 missing=none`**。
- **一套 WGSL 通吃三端的 4K144+ 实时 GPU、特效与画廊管线**：双槽持久化 GPU Staging Ring + OS 跨进程无锁 `SharedFrameRing` + WebGL2 双 PBO 异步 DMA 直传、SDR 与 16F 线性 HDR 统一管线（`fx_post.wgsl` 18 项特效无 FX 零开销、16 电影级转场、14 套胶片公式 Look + `.cube` 3D LUT、18 套爆款字幕模板/圆角胶囊/5 帧确定性动效/语义 CJK 断行/UTF-16 djb2 双语指纹、`Y` 键 `Slip` 2-Up 滑移监视器、4 页签实时可视化画廊）。
- **广播级音频主时钟与全格式母带交付**：独立 `miniaudio` 音频主时钟（WASAPI / CoreAudio / PipeWire）、自动滚动后台预渲染与每轨独立预备槽、声轨自动闪避（`duckUnder`）、ITU-R BS.1770-4 响度母带 + 4× Sinc `-1.0 dBTP` 真峰值限制、纯 C++20 WSOLA 变速不变调与双段 MMSE-LSA 人声增强、硬件 `h264_nvenc` / `hevc_nvenc`（含 10-bit HLG & PQ HDR）、Apple ProRes 422 HQ / 4444、24-bit WAV、FCPXML 1.10 与 `.srt`/`.vtt`。
- **本地优先离线 AI 与导演编排**：零依赖动态挂接原生 ONNX Runtime C API v28（`YuNet` 人脸、`CLIP ViT-B/32`、`Aesthetic MLP` 与 **`Silero-VAD`** 共 8 款内置模型，支持热切 DLL 与官方/HF-Mirror 镜像切换）、`<5ms` C++ 零 Token 确定性快路径 + `Choreographer V2` 真 DAG + `LocalBrain` 结构化槽位编译、KV Prefix Cache 优化多模态视觉看帧循环 + 视觉副模型旁路 + 三层 Context Compaction + 自治验收闭环 + AI 提案逐项勾选与整会话审计回滚。

---

## Wave 2（`DirectCut v2.0.0`）9 大双轨门禁真机实测

实测环境：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`

| # | 验收门禁 | 执行命令 | `DirectCut v2.0.0` 实机真值结果 | 结论 |
|---:|---|---|---|---|
| 1 | **C++20 无头全量自测** | `pnpm selftest` | **连续 2/2 轮 `252 / 252 passed, 0 failed`**（含 10 项 `V200_WAVE2.*`：18/18 FX、16/16 转场、14/14 Look、18/18 字幕、Bezier `max_err=0.000000`、NCC `0.3827px`、多机位 AAC `0.200000s / conf=1.0`） | **PASS** |
| 2 | **色卡与 HDR10 回归** | `pnpm format-check` | `Film print` 32³ LUT `max_abs_err = 1/255`, `MAE = 0.3093`, `RMSE = 0.3711`；H.264/HEVC × 16:9/9:16 4/4（`73.9–99.8 fps`）；**10-bit HEVC HLG & PQ** 6 色块双 PASS | **PASS** |
| 3 | **4K60+ 合成与倒放压测** | `pnpm bench` | 4K 32³ LUT **`8.04 ms / 124.31 fps`**；4K 3 层双槽 Staging Ring **`6.94 ms / 144.13 fps`**；1080p 预览 **`5.00 ms / 199.89 fps`**；`ScrubCache` mmap **`0.77 ms / 1,305.73 fps`** | **达标（60fps+）** |
| 4 | **前端类型与生产构建** | `pnpm typecheck && pnpm build` | **0 errors**（`@directcut/desktop`：main `298.29 kB` / preload `13.97 kB` / renderer `1.01s`） | **PASS** |
| 5 | **前端单元测试** | `pnpm test:unit` | **50 / 50 passed, 0 failed**（22 suites，含 Wave 2 7 项专项与贝塞尔交叉一致性单测） | **PASS** |
| 6 | **跨平台品牌图标校验** | `node scripts/make-icon.mjs --check` | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) 三端魔数与尺寸全过 | **PASS** |
| 7 | **发版前置干跑校验** | `pnpm release:dry-run` | **`DRY-RUN OK (v2.0.0)`**（三源版本一致 + 图标校验 + 内存预览 `SHA256SUMS` / `latest.yml` / `appcast.xml`） | **PASS** |
| 8 | **82/82 真实 HTTP MCP E2E** | `pnpm test:mcp` / `pnpm test:mcp:full` | 标准 **81 / 81 (`16.29s`)** 与全量 **84 / 84 (`28.46s`)**；双模式均强制 **`called=82/82 missing=none`**，覆盖 NVENC 720p、9:16、ProRes 422 HQ、10-bit HLG 与多机位 AAC 同步切机位 | **PASS** |
| 9 | **CDP 点击级 UI E2E** | `pnpm test:ui` | **11 / 11 passed (`15.69s`)**；纯 Node 22 零依赖真实 Electron CDP 点击/按键/截屏（含画廊 4 页签 `18/16/14/8` 与多机位弹窗，**0 exceptions / 0 console errors**） | **PASS** |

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
pnpm selftest         # 252 项 C++20 无头断言
pnpm format-check     # Film print 32³ LUT 色卡与 H.264/HEVC/HDR10 往返校验
pnpm bench            # 4K60+ WGSL 多轨合成、双槽 Staging Ring 与倒放基准
pnpm test:unit        # 50 项前端核心单测（@directcut/desktop）
pnpm typecheck        # TypeScript 严格类型检查
pnpm build            # Electron 生产构建
pnpm release:dry-run  # 三源版本一致、图标与发版元数据预检
pnpm test:mcp:full    # 82/82 全工具真实 HTTP MCP 验收 + NVENC / ProRes / HLG 导出
pnpm test:ui          # 纯 Node 22 真实 CDP 点击级桌面 UI 自动化（11/11）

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
