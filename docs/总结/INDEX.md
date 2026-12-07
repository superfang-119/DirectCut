# 总结文档索引（`v1.3.1`）

## 已完成
- [01-Phase0骨架搭建与WGSL首测复盘.md](01-Phase0骨架搭建与WGSL首测复盘.md) — Phase 0 真机编译、WGSL 像素真值测试与 Electron 构建复盘
- [02-Phase1零拷贝4K播放实测复盘.md](02-Phase1零拷贝4K播放实测复盘.md) — Phase 1 FFmpeg D3D11VA / NVENC、多轨 WGSL、WASAPI、mmap ScrubCache 与 Node-API 实测复盘
- [03-Phase2-MCP44工具与本地AI实测复盘.md](03-Phase2-MCP44工具与本地AI实测复盘.md) — Phase 2 STFT 128 BPM 节拍、7 维打分、AutoPlanner、44 MCP 工具、沙箱与端到端 Electron 实测复盘
- [04-Phase3-专业调色与广播级音频母带实测复盘.md](04-Phase3-专业调色与广播级音频母带实测复盘.md) — Phase 3 8 款 Look / `.cube` / WGSL 特效 / Apple Log & FSR 1.0 / BS.1770 响度母带 / 人声隔离 / FCPXML 1.10 / 专业检查器 UI 84 项实测复盘
- [05-Phase4-Magic编排与蜂群光标实测复盘.md](05-Phase4-Magic编排与蜂群光标实测复盘.md) — Phase 4 C++20 确定性快路径、中文 IME `@` 提及 MagicBar、Ollama/LM Studio/OpenAI 工具编排、Draft Diff 审阅与全窗透明蜂群光标 104/104 实测复盘
- [06-Phase5-4K60压测与完整复刻收官复盘.md](06-Phase5-4K60压测与完整复刻收官复盘.md) — Phase 5 **`v1.0.0`** Editroom 全功能完整复刻收官、57 MCP 工具、131/131 无头自测、26/26 `test:mcp:full`、色卡 `1/255` 回归、4K60 基准压测、三端 CI 与 Windows 打包复盘
- [07-v1.1.0-他有我有他无我也有超越版实测复盘.md](07-v1.1.0-他有我有他无我也有超越版实测复盘.md) — **`v1.1.0` 超越版**：最后 5% 时间轴/调色细节清零 + 5 大独创超越引擎、62 MCP 工具、147/147 `--selftest`、31/31 `test:mcp:full` 与 4K **`92.25 fps`** 实测复盘
- [08-v1.2.0-四大专业模块全量补齐复盘.md](08-v1.2.0-四大专业模块全量补齐复盘.md) — **`v1.2.0` 专业完整版**：画布直接拖拽/磁吸参考线 + 失联素材重连 + 离线 ASR 自动字幕 + 纯 C++20 WSOLA 变速不变调/MMSE-LSA 人声降噪 + 10-bit HEVC HDR & ProRes 母带导出 + 全软件 6 国语言 100% 收口、64 MCP 工具、155/155 `--selftest`、36/36 `test:mcp:full` 全绿复盘
- [09-全栈极限性能优化与架构淬炼复盘.md](09-全栈极限性能优化与架构淬炼复盘.md) — **Wave 1 → Wave 2.5 全栈极限性能优化复盘**：4K LUT **`155.04 fps`**（`+79.9%`）、1080p 倒放 **`96.60 fps`**（`3.94×`）、Case 2 预览 **`101.45 fps`**（`2.28×`）、MCP `get_frame` **`3.51×–3.56×`**、冷启动 **`-31.9%`**、`App.tsx` 瘦身 **`-62.5%`**、入口 JS 拆包 **`-82.7%`**、空闲 `0Hz` rAF、RCU `0.0052ms` 音频回调、CSP/413 加固及 4 项真机审片 Bug 闭环根治
- [10-WaveA与WaveB全量差距修复与1比1专业剪辑拉齐复盘.md](10-WaveA与WaveB全量差距修复与1比1专业剪辑拉齐复盘.md) — **Wave A（`v1.2.1`）+ Wave B（`v1.3.0`）全量差距清零复盘**：9 项 P0 彻底止血 + 核心 P1 专业剪辑 1:1 拉齐（GPU 13-tap 投影、动态卡拉 OK 字幕 + C1 轨、全屏监视器、`ExportModal` 可拖拽 Reframe、50 项快捷键录制、真多帧 Filmstrip `13.9–17.1ms`、16 段 `-60..0 dBFS` LED 电平表）+ 双轮真机拦截闭环根治 6 项真 Bug（`183/183` selftest、`44/44` `test:mcp:full`）
- [11-v1.3.1紧急热修与P0-P1半闭环清零总结.md](11-v1.3.1紧急热修与P0-P1半闭环清零总结.md) — **`v1.3.1` 紧急热修与半闭环清零总结**：100% 清零二轮交叉复审全部 **8 项 🔴 P0** 与 **11 项 🟠 P1** 半闭环（41 业务/测试文件、独立 diff 审现场捉出并闭环返修 6 项真 Bug、`190/190` selftest、`49/49` `test:mcp:full`）

## 未完成
- Phase 0–5 (`v1.0.0`)、`v1.1.0`、`v1.2.0`、Wave 2.5、`v1.2.1`、`v1.3.0` 与 `v1.3.1` 全部阶段复盘已归档完毕；`v1.4.0`（16-bit 线性 HDR / ONNX 推理 / 自动更新签名分发）待下一里程碑启动。
