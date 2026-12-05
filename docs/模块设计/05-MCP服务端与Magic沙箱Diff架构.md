# 05 - MCP 服务端、44 工具引擎与 Magic 沙箱 Diff 架构设计

> 状态：已冻结（Phase 2 实施基线，兼顾 Phase 4 蜂群光标演出）

---

## 一、总体分层架构

为了确保 **C++20 无头自测 CLI (`openeditroom-cli`)** 与 **Electron 桌面端 (`apps/desktop`)** 共用同一份 100% 精确的协议实现、避免在 C++ 和 TypeScript 中双份维护 44 个工具，采用 **“C++20 唯一事实源引擎 + 传输层薄壳”** 设计：

```text
Claude Code (Streamable HTTP) ──────────┐
Codex / Claude Desktop                  │
   └── openeditroom-cli --mcp (Stdio) ──┼──► http://127.0.0.1:47920/mcp[?draft=token]
Antigravity / Cursor / Local LLM ───────┘          │
                                                   ▼
                                     Electron Main HTTP Server (或 CLI 内置 Winsock/POSIX HTTP)
                                                   │  (Host/Origin 防 DNS Rebinding 门禁)
                                                   ▼
                                     C++20 McpEngine (native/mcp)
                                     ├── 44 Tool Schemas & Dispatcher (100% 对齐 Editroom)
                                     ├── EditorModel (Live 主工程, 200步 Undo)
                                     ├── MCPDraft Map (?draft=<token> 隔离沙箱 + Diff)
                                     ├── MediaAnalyzer (STFT 节拍 + 7维镜头打分 + AutoPlanner)
                                     ├── TranscriptStore / SceneTagStore / MediaNotesStore
                                     └── ContactSheet (MJPEG) & Frame Snapshot (PNG)
                                                   │
                                                   ▼ (变更通知 IPC -> React)
                                     Electron Renderer (时间轴 + WGSL 预览实时刷新)
```

---

## 二、协议与安全红线

1. **严格回环绑定**：仅监听 `127.0.0.1:47920`（若多开导致端口占用则退回随机空闲端口，仅服务当前实例的 Magic Draft）。
2. **防 DNS Rebinding**：
   - `Host` 头的 hostname 必须属于 `{"127.0.0.1", "localhost", "[::1]"}`，否则直接返回 `403 Forbidden`；
   - 若存在非空 `Origin` 头，其 host 必须属于 `{"127.0.0.1", "localhost"}`，否则返回 `403 Forbidden`；
   - 仅开放路径前缀 `/mcp`（其余返回 `404 Not Found`），仅允许 `POST` 和 `DELETE`（其余返回 `405 Method Not Allowed` + `Allow: POST, DELETE`）。
3. **JSON-RPC 2.0 & MCP 协议版本**：
   - 支持 `protocolVersion`: `2025-06-18`、`2025-03-26`、`2024-11-05`；
   - 无 `id` 的 Notification 返回 `202 Accepted`；
   - `initialize` 分配并回传 `Mcp-Session-Id` 响应头，按客户端 `clientInfo.name` 规范化显示名（Claude / Codex / ChatGPT / 自定义名）。
4. **`--mcp` 静默按需桥接纪律**：
   - `initialize`、`ping`、`tools/list`、`resources/list`、`resources/templates/list`、`prompts/list` 若 `127.0.0.1:47920` 未启动，**由 CLI 进程内直接回复，绝不弹出桌面窗口**，并缓存 `initialize` 报文；
   - 仅当收到 `tools/call` 且端口未就绪时，按需静默启动桌面端并在最多 20 秒内轮询就绪后先重放 `initialize`，再转发工具调用；
   - `stdout` 严格仅输出单行 JSON-RPC 报文，所有诊断日志只写 `stderr`。

---

## 三、完整 44 个 MCP 工具清单（与原版 Editroom 1:1 对齐）

| 分类 | 工具清单 | 数量 |
|---|---|---:|
| **工程与素材读写** | `get_project`, `list_media`, `import_media`, `download_media`, `list_looks`, `save_project` | 6 |
| **本地 AI 分析与检索** | `analyze_media`, `get_transcript`, `look_at_media`, `note_media`, `get_frame`, `search_media`, `auto_edit` | 7 |
| **时间轴基础剪辑** | `add_clip`, `add_title`, `add_solid`, `move_clip`, `trim_clip`, `split_clip`, `delete_clips`, `duplicate_clip`, `freeze_frame`, `reverse_clip`, `detach_audio` | 11 |
| **速度、调色与特效** | `set_speed`, `set_speed_ramp`, `set_grade`, `set_audio`, `set_transition`, `set_transform`, `set_effects`, `set_title_style`, `set_solid_color`, `set_captions` | 10 |
| **轨道、标记与序列** | `add_track`, `set_track`, `set_sequence`, `set_marker`, `delete_markers`, `set_in_out` | 6 |
| **播控、历史与导出** | `playback`, `history`, `export`, `export_status` | 4 |
| **总计** | | **44** |

---

## 四、`?draft=<token>` 隔离沙箱与语义 Diff（承接 Phase 4）

- 每个 Draft 持有独立的 `base`（开箱基准快照）、`EditorModel`（支持草稿内无限次 `history(undo/redo)`）、`playhead`、`calls` 计数与 `last_tool`。
- Draft 模式下自动拦截不适用工具（`import_media` / `auto_edit` / `save_project` / `export`），返回与原版一致的友好错误说明。
- Draft 完成时可调用 `compute_draft_diff(token)` 对比 `base` 与当前 `project`，输出删除/新增/移动/裁剪/参数修改的结构化语义动作列表与并行依赖 DAG（Phase 4 直接喂给全窗透明蜂群光标层演出）。

---

## 五、本地离线 AI 模型可插拔策略（全开源商用友好许可）

- **节拍检测 & 7 维镜头质量打分**：纯 C++20 原生实现（0 模型下载、开箱即跑）。
- **逐词语音转录**：优先读取 FNV-1a 缓存或同目录 `.srt/.vtt`；若本机配置了 `whisper-cli.exe`（`whisper.cpp`，MIT）或 `OPENEDITROOM_WHISPER_BIN` + `OPENEDITROOM_WHISPER_MODEL`，自动提取 16kHz 单声道 WAV 并跑出逐词时间戳入缓存；未配置模型时返回清晰指引与基础静音/人声能量分段。
- **视觉场景标签**：优先读取缓存与 `note_media` 笔记；若配置了外部 ONNX DirectML 推理器（`SigLIP 2` Apache-2.0 + `YuNet` MIT）则自动打高精度语义标签与人脸数；零模型环境下启用原生色彩/明暗/天空/绿植/屏幕启发式基础标签器，配合原版 120+ 同义词表与词干引擎确保 `search_media` 开箱可用。
