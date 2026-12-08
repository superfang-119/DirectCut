# DirectCut `v1.9.0`（简体中文）

[![三端 CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml)
[![版本: v1.9.0](https://img.shields.io/badge/版本-v1.9.0-ff4a1c.svg)](docs/总结/17-DirectCut-v1.9.0-Wave1脚本文字剪辑SileroVAD导出QA与77工具升级总结.md)
[![MCP 工具: 77/77](https://img.shields.io/badge/MCP%20工具-77%2F77%20(100%25)-10b981.svg)](docs/总结/17-DirectCut-v1.9.0-Wave1脚本文字剪辑SileroVAD导出QA与77工具升级总结.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> 极速、开源、AI 原生的跨平台视频剪辑软件 —— **Windows 优先落地**，基于 **Electron 35 + C++20 原生引擎 + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio` + 动态 ONNX Runtime** 架构。
>
> **DirectCut**（原 OpenEditroom 无损品牌升级）：**100% 保持对 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）`.room` 工程格式的双向无损兼容，同时支持 `.dcut` 专属后缀**，提供 **77/77 真正 100% 全软件 MCP 可控**、**`timeline.md` 声明式脚本与真音画双轨文字剪辑**、**Silero-VAD ONNX**、**导出自动 QA**、**4K 140+ fps 零拷贝 GPU 实时合成**与 **10-bit HLG/PQ HDR & ProRes 广播交付**。

[English README](README.md) | [全项目文档总索引](docs/INDEX.md) | [v1.9.0 Wave 1 升级总结](docs/总结/17-DirectCut-v1.9.0-Wave1脚本文字剪辑SileroVAD导出QA与77工具升级总结.md) | [跨平台签名发版与三端 CI 手册](docs/培训/03-跨平台签名发版与三端CI运维手册.md)

---

## 核心特性（`v1.9.0`）

- **100% `.room` 双向无损兼容 + `.dcut` 专属后缀 + 版本快照防损**：无缝打开、编辑与保存 `.room` 与 `.dcut` 工程；损坏/高版本工程自动阻断 2s 自动保存覆盖；双端共享命名版本快照与 30s/5m 自动里程碑（`#77 manage_versions`）；主环境变量 `DIRECTCUT_*` 自动回退 `OPENEDITROOM_*`，`localStorage` 与 HTTP 双头平滑兼容。
- **真正 100% 全软件 MCP 可控（`77 / 77 工具`）**：环回 Streamable HTTP（`http://127.0.0.1:47920/mcp`，防 DNS Rebinding）+ `directcut-cli --mcp` Stdio 桥接 + **6 家客户端一键原子接入**（Claude Code / Codex / Claude Desktop / Cursor / Antigravity / Windsurf）；原版 44 项 100% 拉齐 + 33 项独创能力（`v1.9.0` 新增 **`#73 script_edit`** `timeline.md`、**`#74 transcript_edit`** 逐词/口癖/静音真音画切分、**`#75 verify_export_qa`** 导后成片体检、**`#76 view_contact_sheet`** 网格拼图看帧与 **`#77 manage_versions`** 共享版本快照），由 `test:mcp` 与 `test:mcp:full` 双模式强制守卫 **`called=77/77 missing=none`**。
- **一套 WGSL 通吃三端的 4K140+ 实时 GPU 管线**：双槽持久化 GPU Staging Ring + OS 跨进程无锁 `SharedFrameRing` + WebGL2 双 PBO 异步 DMA 直传、16F 线性浮点 HDR 预览、32³/64³ 3D LUT（8 款内置电影 Look + `.cube`）、7 色域 Hue/Sat、48³ 绿/蓝幕抠像、SDF 圆角羽化蒙版与可分离高斯阴影、AMD FidelityFX FSR 1.0、活跃轨分段解码窗口化与 **9:16 竖屏安全区自动换行**。
- **广播级音频主时钟与全格式母带交付**：独立 `miniaudio` 音频主时钟（WASAPI / CoreAudio / PipeWire）、自动滚动后台预渲染与每轨独立预备槽、声轨自动闪避（`duckUnder`）、ITU-R BS.1770-4 响度母带 + 4× Sinc `-1.0 dBTP` 真峰值限制、纯 C++20 WSOLA 变速不变调与双段 MMSE-LSA 人声增强、硬件 `h264_nvenc` / `hevc_nvenc`（含 10-bit HLG & PQ HDR）、Apple ProRes 422 HQ / 4444、24-bit WAV、FCPXML 1.10 与 `.srt`/`.vtt`。
- **本地优先离线 AI 与导演编排**：零依赖动态挂接原生 ONNX Runtime C API v28（`YuNet` 人脸、`CLIP ViT-B/32`、`Aesthetic MLP` 与 **`Silero-VAD`** 共 8 款内置模型，支持热切 DLL 与官方/HF-Mirror 镜像切换）、`<5ms` C++ 零 Token 确定性快路径 + `Choreographer V2` 真 DAG + `LocalBrain` 结构化槽位编译、KV Prefix Cache 优化多模态视觉看帧循环 + 视觉副模型旁路 + 三层 Context Compaction + 自治验收闭环 + AI 提案逐项勾选与整会话审计回滚。

---

## Wave 1（`DirectCut v1.9.0`）9 大双轨门禁真机实测

实测环境：Windows 11 x64 · `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`

| # | 验收门禁 | 执行命令 | `DirectCut v1.9.0` 实机真值结果 | 结论 |
|---:|---|---|---|---|
| 1 | **C++20 无头全量自测** | `pnpm selftest` | **连续 3/3 轮 `242 / 242 passed, 0 failed`**（`directcut-cli.exe --selftest`；含 12 项 `V190_WAVE1.*`、真 `silero_onnx`、302 SSRF 拦截与确定性混音器全绿） | **PASS** |
| 2 | **色卡与 HDR10 回归** | `pnpm format-check` | `Film print` 32³ LUT `max_abs_err = 1/255`, `MAE = 0.3093`, `RMSE = 0.3711`；H.264/HEVC × 16:9/9:16 4/4（`71.6–96.2 fps`）；**10-bit HEVC HLG & PQ** 6 色块双 PASS | **PASS** |
| 3 | **4K60+ 合成与倒放压测** | `pnpm bench` | 4K 32³ LUT **`142.58+ fps`**；4K 3 层双槽 Staging Ring **`7.06 ms / 141.74 fps`**；1080p 预览 **`5.03 ms / 198.99 fps`**；1080p 倒放 `109.55 fps`；`ScrubCache` mmap **`0.71 ms / 1,402.17 fps`** | **达标（60fps+）** |
| 4 | **前端类型与生产构建** | `pnpm typecheck && pnpm build` | **0 errors**（`@directcut/desktop` node + web 严格类型检查与 `electron-vite build` 全 PASS） | **PASS** |
| 5 | **前端单元测试** | `pnpm test:unit` | **43 / 43 passed, 0 failed**（21 suites，含 Wave 1 8 项新增专项单测） | **PASS** |
| 6 | **跨平台品牌图标校验** | `node scripts/make-icon.mjs --check` | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) 三端魔数与尺寸全过 | **PASS** |
| 7 | **发版前置干跑校验** | `pnpm release:dry-run` | **`DRY-RUN OK (v1.9.0)`**（三源版本一致 + 图标校验 + 内存预览 `SHA256SUMS` / `latest.yml` / `appcast.xml`） | **PASS** |
| 8 | **77/77 真实 HTTP MCP E2E** | `pnpm test:mcp` / `pnpm test:mcp:full` | 标准 **74 / 74 (`15.34s`)** 与全量 **77 / 77 (`28.46s`)**；双模式均强制 **`called=77/77 missing=none`**，覆盖 NVENC 720p、9:16、ProRes 422 HQ、10-bit HLG 与 `.room`/`.dcut` 往返 | **PASS** |
| 9 | **CDP 点击级 UI E2E** | `pnpm test:ui` | **10 / 10 passed (`10.76s`)**；纯 Node 22 零依赖真实 Electron CDP 点击/按键/截屏（含 8 模型、版本快照与文字脚本面板，**0 exceptions / 0 console errors**） | **PASS** |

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
pnpm selftest         # 242 项 C++20 无头断言
pnpm format-check     # Film print 32³ LUT 色卡与 H.264/HEVC/HDR10 往返校验
pnpm bench            # 4K60+ WGSL 多轨合成、双槽 Staging Ring 与倒放基准
pnpm test:unit        # 43 项前端核心单测（@directcut/desktop）
pnpm typecheck        # TypeScript 严格类型检查
pnpm build            # Electron 生产构建
pnpm release:dry-run  # 三源版本一致、图标与发版元数据预检
pnpm test:mcp:full    # 77/77 全工具真实 HTTP MCP 验收 + NVENC / ProRes / HLG 导出
pnpm test:ui          # 纯 Node 22 真实 CDP 点击级桌面 UI 自动化（10/10）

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
