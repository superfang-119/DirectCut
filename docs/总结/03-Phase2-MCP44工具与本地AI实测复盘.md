# 03 - Phase 2 实测复盘：本地 AI 分析与 44 工具 MCP 平台

> 日期：2026-12-06  
> 真机硬件：Windows 11 x64 (`10.0.26300`) · MSVC 19.50 (C++20) · NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan] · WASAPI

---

## 一、交付成果总览

1. **C++20 核心模型与 `.room` 完整扩展 (`native/core`)**：
   - 补齐 44 个 MCP 工具对应的全部强类型字段：`ClipMask`、`HueSaturation`、`LevelsAdjust`、`DropShadow`、`ZoomMove`/`AxisMove`、`CaptionTrack`/`CaptionStyle`/`CaptionOverride`、`BuiltInLook` 8 款内置调色 Look（+历史兼容 `Faded`）；
   - 实现 `Project::resolve_overlaps`、`snap_frame`、`linked_ids`、`unlocked_ids`、`free_track` 等与原版 Editroom 一致的时间轴覆盖与联动语义。
2. **纯 C++20 本地零网络 AI 分析模块 (`native/ai`)**：
   - **STFT 节拍检测 (`beat_and_quality.cpp`)**：22050Hz 单声道 FFmpeg 解码 + 零外部依赖 Radix-2 1024 点 Hann 窗 FFT + 对数频谱通量 + 120 BPM 高斯先验自相关 + ±8% 逐拍追踪 + 线性刚性回归 + 4/4 拍 `barPhase` + 归一化能量；
   - **7 维镜头质量打分与 AutoPlanner**：160×90 灰度 Luma / 4 邻域拉普拉斯方差 / 帧间运动量 + 48×27 Hasler-Süsstrunk 色彩丰富度 + 截图 Utility 探测 + FNV-1a 磁盘缓存 + 曝光归一化卡拍自动剪辑；
   - **联系表与本地媒体检索 (`media_intelligence.cpp`)**：基于 FFmpeg 内置 MJPEG / PNG 编码器生成带 5×7 点阵时间戳叠印的 `look_at_media` 网格图与 `get_frame` PNG；完整移植原版 120+ 同义词表与 `sameStem` 词干引擎、`.srt/.vtt` 离线逐词字幕导入、本地 `note_media` 持久化笔记与 `whisper-cli` 可插拔接入点。
3. **44 工具 MCP 引擎、沙箱与桥接 (`native/mcp` & `native/cli`)**：
   - 实现与原版 Editroom 名称、Schema、参数语义 1:1 对齐的全部 **44 个 MCP 工具**；
   - 实现 `?draft=<token>` 隔离草稿沙箱（独立 Undo 栈、禁止导出/保存、结构化 Diff 摘要）；
   - 实现跨平台 `127.0.0.1:47920/mcp` Streamable HTTP Server（强制回环绑定 + `Host`/`Origin` 防 DNS Rebinding）与 `openeditroom-cli --mcp` 静默按需 Stdio 桥接。
4. **Electron 桌面端 MCP 联动与 Windows 一键接入 (`native/addon` & `apps/desktop`)**：
   - `openeditroom_core.node` 统一承载 C++20 44 工具引擎，Electron 主进程启动 `DesktopMcpServer` 并通过 IPC 将外部 Agent 的每次修改实时推送到 React 时间轴与 WGSL 预览画布；
   - 新增顶部 `MCP :47920` 实时在线弹窗（支持 Windows 一键配置 **Claude Code / Codex / Claude Desktop** 及一键复制 Antigravity/Cursor Stdio JSON）、一键 **Auto Edit** 按钮、音频素材 **BPM 角标**与 **引号台词 + 场景标签智能搜索**。

---

## 二、真机定量实测结果

| 验证项目 | 实测结果 | 状态 |
|---|---|---|
| C++20 全模块编译 (`core`/`gpu`/`audio`/`media`/`ai`/`mcp`/`cli`/`addon`) | 自有代码 0 警告 0 错误 | ✅ |
| `openeditroom-cli.exe --selftest` 全量回归 | **64 passed, 0 failed (`SELFTEST OK`)** | ✅ |
| 128 BPM 合成 4/4 拍鼓点检测 | 实测 `128.146 BPM`（误差 `0.146 BPM`），`beats=34`, `barPhase=0` | ✅ |
| 7 维镜头清晰度/曝光/色彩判别 | 锐利高彩帧 `0.738` vs 暗模糊平帧 `0.136`（区分度 `+0.602`） | ✅ |
| 本地 TCP HTTP DNS Rebinding 防护 | 伪造 `Host: evil.example.com` → `403`，伪造 `Origin` → `403`，`GET /mcp` → `405` | ✅ |
| 44 工具全链调用 + 连续 Undo 回零 | `tools/list` 精确返回 `44` 项；14 步编辑后连续 `history(undo)` 14/14 精准回退至 `0 clips` | ✅ |
| `?draft=<token>` 沙箱隔离 | 草稿添加标题与拦截 `export` 均生效，主工程 0 污染，Diff 准确报出 `added=1` | ✅ |
| 离线静默 Stdio 桥接 (`--mcp --port 59999`) | 桌面未启动时本地直接响应 `initialize` + `tools/list`（`STDIO_LINES=2`, `STDIO_TOOLS=44`），不弹窗 | ✅ |
| 端到端真机链路（`--mcp` → Electron `:47920` → C++20 插件 → React） | `E2E_LINES=7`, `E2E_TOOLS=44`, `LOOKS=8`, `BEFORE=2 → AFTER_TITLE=3 → UNDO=2` | ✅ |

---

## 三、实机排障记录
- **端到端 E2E 捕获 Node.js `Transfer-Encoding: chunked` 兼容坑**：Electron 主进程 `http.ServerResponse` 未显式设置 `Content-Length` 时默认启用 HTTP/1.1 分块编码，导致 C++ `loopback_http_request()` 读入十六进制块头 `5de3\r\n`。已实施双保险修复：Node 侧显式写 `Content-Length: Buffer.byteLength(payload, 'utf8')`，同时 C++ 侧实现完整标准 RFC 9112 `chunked` 解码器，复测全绿。

---

## 四、进入 Phase 3 前的待续项
- Phase 3 将补齐 GPU 侧真实渲染实现：8 款内置 Look + `.cube` 3D LUT 解析、Hue/Saturation、64-bin Levels 直方图、48³ 绿幕抠像、圆角羽化蒙版、64³ Apple Log / 10-bit HDR、AMD FidelityFX FSR 1.0 WGSL 超分、ITU-R BS.1770 4 轮迭代限幅与 `DeepFilterNet3` 7 步双干声人声隔离、FCPXML 1.10 导出。
