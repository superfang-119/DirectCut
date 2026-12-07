# 总结文档索引（`v1.8.0`）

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
- [10-WaveA与WaveB全量差距修复与1比1专业剪辑拉齐复盘.md](10-WaveA与WaveB全量差距修复与1比1专业剪辑拉齐复盘.md) — **Wave A（`v1.2.1`）+ Wave B（`v1.3.0`）全量差距清零复盘**：9 项 P0 彻底止血 + 核心 P1 专业剪辑 1:1 拉齐 + 双轮真机拦截闭环根治 6 项真 Bug（`183/183` selftest、`44/44` `test:mcp:full`）
- [11-v1.3.1紧急热修与P0-P1半闭环清零总结.md](11-v1.3.1紧急热修与P0-P1半闭环清零总结.md) — **`v1.3.1` 紧急热修与半闭环清零总结**：100% 清零二轮交叉复审全部 **8 项 🔴 P0** 与 **11 项 🟠 P1** 半闭环（41 业务/测试文件、独立 diff 审现场返修 6 项真 Bug、`190/190` selftest、`49/49` `test:mcp:full`）
- [12-v1.4.0深水画质专业交互与商业分发版升级总结.md](12-v1.4.0深水画质专业交互与商业分发版升级总结.md) — **`v1.4.0` 深水画质、专业交互与商业分发收官总结**：16F 线性 HDR + 64³ LUT + 1/4 可分离真高斯阴影 + 逐图层 FSR1 + Mask 腐蚀 + `ScrubCache` v2 流式 LRU + 32 槽分轨 LED + 跨平台品牌图标/自动更新/`release.yml` + 返修 10 项真 Bug，达成 **93 文件 `0 ❌` & 原版 44 MCP `100%`**
- [13-v1.5.0Magic深度规划时间轴细节与模型管理器升级总结.md](13-v1.5.0Magic深度规划时间轴细节与模型管理器升级总结.md) — **`v1.5.0` 三大深度专题收官总结**：Magic 口播防腰斩 / `LocalRecipe` / `keepOnly` & `takeOut` / Beat-Sync / 程序化 SFX / `reorder()` / Kahn DAG 屏障 / 三端 `EffortChip` & 401 登录续跑 + 32³ LUT Filmstrip / 逐帧标尺 / 转场余量条 / 跨轨 Carried / 30 步避障 / 1.2s Undo 合并 / RCU 预备缓冲槽 + 应用内 7 模型管理器与 `#66 model_manager`（两轮审查闭环返修 12 项真 Bug）
- [14-v1.6.0真ONNX推理WebGL2直出双向磁盘同步与Choreographer升级总结.md](14-v1.6.0真ONNX推理WebGL2直出双向磁盘同步与Choreographer升级总结.md) — **`v1.6.0` 终极深水技术满格版收官总结**：真 `OrtSession::Run` C++ ONNX 推理（YuNet/CLIP/Aesthetic + DLL 热切换）+ WebGL2 纹理直出 & `DualPreloadDecoder` 双槽无闪预读 + 双向磁盘目录 `folderWatcher` & `sync_folders` + 音频自动滚动预渲染 & 1× CPU 每轨 `spare_track_slots` + `Choreographer V2` & `LocalBrain` Ollama JSON Schema 槽位编译 + `--make-test-clip` / `--open/--seek/--scrub-test` / `timelineLayout.ts`（43 业务/测试文件，两轮审查闭环返修 11 项真 Bug）
- [15-v1.7.0零拷贝帧环双PBO活跃轨分段解码与CDPE2E升级总结.md](15-v1.7.0零拷贝帧环双PBO活跃轨分段解码与CDPE2E升级总结.md) — **`v1.7.0` 巅峰收官升级总结**：双槽持久化 GPU Staging Ring（4K 3 层 **`119.61 fps`** [+42.6%]）+ OS 无锁 `SharedFrameRing` + 16F HDR 预览直出 + WebGL2 双 PBO DMA 上传 + 活跃轨分段解码窗口化（`peak=1`）+ 非 Win CoreText/FreeType2 与 CMake 加固 + `scripts/release.mjs` & 三端真机 CI + 纯 Node 22 零依赖 CDP 点击级桌面 UI E2E `scripts/ui-e2e-selftest.mjs`（40 业务/CI/测试文件，两轮审查闭环返修 8 项真 Bug）
- [16-v1.8.0真正100%全软件MCP可控72工具与自动化覆盖升级总结.md](16-v1.8.0真正100%全软件MCP可控72工具与自动化覆盖升级总结.md) — **`v1.8.0` 全软件 100% MCP 可控升级总结**：MCP 从 `66` 扩展至精确 **`72` 工具**（新增 `#67–#72` + 扩展 4 工具）、桌面实时双向代理 `mcpDesktopBridge.ts` + 共享纯函数 `mcpBridgeHelpers.ts`、无锁 C++ `McpTelemetryHooks`、103 桌面 IPC 全量映射 0 核心业务盲区、双模式 `72/72` 强制覆盖红线（34 业务/测试文件，两轮审查闭环返修 8 项真 Bug）

## 未完成
- Phase 0–5 (`v1.0.0`) 至 `v1.8.0` 全部阶段架构与升级复盘均已完整归档完毕。
