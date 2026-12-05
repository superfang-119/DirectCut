# 产品规格与 Editroom 兼容标准

## 1. 项目定位
- **品牌名**：`OpenEditroom`（MIT 开源，致敬并兼容 `robbietilton/Editroom`）。
- **平台策略**：**Windows 10/11 x64 优先**，Electron 应用层 + C++20 原生引擎 + `wgpu-native` (WGSL) 保持原生跨平台能力（后续平滑拓展 macOS / Linux）。
- **开源许可红线**：仅采用 MIT / BSD / Apache-2.0（及动态链接 LGPL 2.1+ FFmpeg）组件；严禁引入 GPL-only 或非商用研究许可模型权重（如 Apple MobileCLIP）。

## 2. `.room` 工程格式 100% 互通规范
- 顶层单一 UTF-8 JSON：`{ "version": 1, "project": { ... } }`，兼容 `.room` 与历史 `.cutplay` 扩展名。
- **字段透传保真**：读入 macOS 版 `.room` 时，未知或平台专属字段（如 `bookmark`）原样保留在节点扩展区中，保存时写回不丢失。
- **跨平台路径找回**：相对路径统一以 `/` 存储，优先按项目目录相对路径解析，Windows 辅以 NTFS File ID 与目录监听追踪重命名/移动。
- **核心实体完整对齐**：
  - `Project`（`width`, `height`, `fps`, `hdr`, `settingsLocked`, `videoTracks`, `audioTracks`, `clips`, `media`, `markers`, `inPoint`, `outPoint`, `captions`, `captionFixes`, `folders`, `hiddenMedia`, `magicHistory`）
  - `Clip`（`video / audio / image / solid / text` 五类、`SpeedRamp` 4 点源时间变速、`ColorGrade` 32³ LUT、`ClipTransform` + `ZoomMove`/`AxisMove`、`Transition`、`FadeCurve`、`ClipMask`、`ChromaKey`、`HueSaturation`、`LevelsAdjust`、`VoiceIsolation`、`freeze`/`reversed`）

## 3. 44 个 MCP 工具契约对齐
本地环回 `http://127.0.0.1:47920/mcp`（Streamable HTTP）+ 轻量原生 `openeditroom-cli --mcp` Stdio 桥接，完整对齐原版 6 大类 44 工具（项目/媒体查询 10、导入/下载 2、剪辑 10、变速/特效 5、调色/字幕/音频 6、轨道/标记/导出 9），并支持 `?draft=<token>` 内存隔离沙箱与 DNS Rebinding 防护。
