# Phase 2 详细迭代任务书：AI 自动剪辑核心与 44 工具 MCP 平台

> 状态：执行中（2026-12-06）  
> 目标：在 Windows 优先的跨平台架构下，100% 复刻原版 Editroom 的 **本地零网络媒体分析（STFT 节拍 + 7 维镜头打分 + 自动剪辑）** 与 **完整 44 工具本地 MCP 平台（`127.0.0.1:47920/mcp` + `openeditroom-cli --mcp` 静默按需桥接 + `?draft=` 沙箱）**。

---

## 一、核心交付清单

### 1. C++20 核心模型补全 (`native/core`)
- 补齐原版 44 个 MCP 工具所需的全部 `.room` v1 数据模型（100% 双向 JSON 兼容 + 未知字段透传）：
  - `ClipMask`（中心点、尺寸、圆角、羽化、阴影）
  - `HueSaturation`（`master` + 6 色域色相/饱和度/亮度偏移）
  - `LevelsAdjust`（黑白场与中灰映射）
  - `DropShadow`、`ZoomMove` / `AxisMove`（关键帧推拉与平移摇镜参数）
  - `CaptionTrack` / `CaptionStyle` / `CaptionOverride`（随片段裁剪移动的字幕轨）
  - `BuiltInLook` 8 款内置调色 Look（`Warm film`、`Golden hour`、`Film print`、`Teal and orange`、`Pastel`、`Bleach bypass`、`Mono`、`Cool night` + 历史兼容 `Faded`）
- 扩充 `EditorModel` 原子编辑原语：移动/跨轨、头尾裁剪、变速/变速曲线、倒放、静帧插入、音画分离、复制片段、批量轨道与序列参数变更、标记与入出点维护。

### 2. C++20 本地零网络 AI 分析引擎 (`native/ai`)
- **音乐节拍检测 (`analyze_music_beats`)**：
  - FFmpeg `libswresample` 解码 22050Hz 单声道 Float32；
  - 零外部依赖 Radix-2 Cooley-Tukey 1024 点 FFT（Hann 窗、`hop=512`）、对数频谱通量 `log1p(100 * mag)`、`150Hz` 低频通道、`0.25s` 滑动去趋势；
  - `70.0–180.0 BPM`（步进 `0.2`）自相关 × `120 BPM` 高斯先验、低频+全频相位锁定、±8% 窗口逐拍跟踪、残差 `<0.03s` 刚性回归拟合、4 拍小节起拍 `barPhase` 与每拍归一化 RMS 能量。
- **7 维镜头质量采样与打分 (`analyze_clip_file` / `score_clip_samples` / `find_best_moments`)**：
  - 抽取 `160×90` 灰度与 `48×27` sRGB，计算 Luma、4 邻域拉普拉斯方差（清晰度）、帧间运动量、Hasler-Süsstrunk 色彩丰富度、Utility 截图检测及人脸/美学插槽；
  - FNV-1a 64-bit 路径+大小+mtime 哈希缓存落盘。
- **自动剪辑规划器 (`AutoPlanner`)**：
  - 按时间排序轮询选取各素材高分不重叠窗口、自动匹配曝光、若有音乐则严格按整拍/半拍落点、4 小节溶叠、自动选取音乐高能抬升小节并自动压低镜头原声至 `-16 dB`。
- **联系表拼图与帧编码 (`make_contact_sheet_jpeg` / `encode_rgba_to_png`)**：
  - 基于 FFmpeg 内置 MJPEG / PNG 编码器零依赖输出 `look_at_media` 网格图（内建 5×7 点阵时间戳叠印）与 `get_frame` PNG。
- **本地转录、视觉标签与媒体笔记 (`TranscriptStore` / `SceneTagStore` / `MediaNotesStore`)**：
  - 支持 `whisper.cpp` (`whisper-cli.exe`) / `sherpa-onnx` 可插拔离线逐词识别及 `.srt`/`.vtt` 缓存加载；
  - 复刻原版 120+ 条视觉同义词与词干匹配引擎（可插拔 ONNX DirectML `SigLIP 2` + `YuNet` 推理，并内置零依赖启发式色彩/场景基础标签兜底）；
  - `note_media` 本地持久化，跨工程复用。

### 3. C++20 44 工具 MCP 引擎、沙箱与桥接 (`native/mcp` & `native/cli`)
- 实现原版全部 **44 个 MCP 工具** 定义与调度逻辑（见 [05-MCP服务端与Magic沙箱Diff架构.md](../模块设计/05-MCP服务端与Magic沙箱Diff架构.md)）。
- 实现 `?draft=<token>` 隔离沙箱（独立快照 Undo/Redo、语义 Diff 摘要，不污染主工程）。
- 实现跨平台本地 HTTP/1.1 Streamable MCP Server（Winsock2 / POSIX，强制绑定 `127.0.0.1:47920`，严格校验 `Host` 与 `Origin` 防 DNS Rebinding）。
- 升级 `openeditroom-cli --mcp [--from <app>]`：静默响应 `initialize`/`ping`/`tools/list`/`resources/list`/`prompts/list`，仅在首次 `tools/call` 时按需静默拉起桌面端并重放握手。

### 4. Node-API 桥接、Electron 服务端与桌面端体验 (`native/addon` & `apps/desktop`)
- `openeditroom_core.node` 新增导出：`analyzeMedia`、`autoEditProject`、`mcpCall`（含全部 44 工具与 `?draft=` 路由）、`renderContactSheet`、`getFramePng`。
- Electron 主进程启动 `http://127.0.0.1:47920/mcp` Streamable HTTP Server，所有 MCP 写操作执行后经 IPC 实时同步回 React 渲染进程刷新时间轴与 GPU 预览。
- 新增 `agentConnect.ts` Windows 客户端一键接入（Claude Code / Codex / Claude Desktop / 通用配置复制）及桌面端 **MCP 状态徽章弹窗** 与 **一键 Auto Edit** 按钮、媒体库引号台词与场景标签搜索。

---

## 二、验收门禁（必须真机实测全绿）
1. `openeditroom-cli --selftest`：新增 Phase 2 全部测试套件（**>= 45 项断言全绿，0 警告**），覆盖：
   - 128 BPM 合成节拍检测误差 `< 0.5 BPM` 与 4/4 拍 `barPhase`；
   - 7 维镜头清晰度/曝光/抖动打分与 `AutoPlanner` 卡拍成片；
   - 本地 TCP HTTP `127.0.0.1` 真实 JSON-RPC 握手、DNS Rebinding `Host: evil.com` 返回 `403`、`tools/list` 恰好返回 44 个工具；
   - 44 工具核心全链调用 + 连续 `history(undo)` 完整回零 + `?draft=<token>` 隔离验证；
   - `look_at_media` JPEG 联系表与 `get_frame` PNG 真实字节校验；
   - `openeditroom-cli --mcp` Stdio 管道静默握手与 `tools/list` 实测。
2. `pnpm build:addon` + `pnpm typecheck` + `pnpm build` 零错误。
3. GitHub Actions `windows-latest` 云端 CI 全绿。
