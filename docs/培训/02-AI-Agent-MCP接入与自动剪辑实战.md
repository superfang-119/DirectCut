# Editroom 社区真实用法调研与 OpenEditroom AI Agent 实战手册（`v1.2.0`）

本手册汇总了 **2026 年 11–12 月全网（X / GitHub / shattered.io / Reddit / 中文创作者社区）** 真实用户使用原版 `robbietilton/Editroom` 的五大高频工作流与避坑守则，并在 Windows 原生 **OpenEditroom `v1.2.0`（65 MCP 工具 + 软件内置 5 大案例库）** 上逐一完成真机实测、内置开箱模板与一键复现脚本沉淀。

> **一键在本地复跑全部 5 大真实案例**：
> ```bash
> pnpm demo:cases
> # 指定导出产物目录：
> node scripts/run-community-cases.mjs --out ./out_cases
> # 挂载本地 AI 生成的 1:1 社区同题材专属素材目录重跑：
> node scripts/run-community-cases.mjs --assets-dir ./community_ai_assets --out ./out_ai_cases
> ```

---

## 一、全网社区真实用法与痛点全景

| 真实来源 | 社区场景与代表玩法 | 原版 Editroom 的局限 / 社区痛点 | OpenEditroom `v1.2.0` 的原生能力与增强 |
|---|---|---|---|
| **X `@KiwiCoderWu`**（12-05） | 微信小游戏买量 9:16 竖屏短视频（5 步防盲剪：联系表读图 → 顺序上轨防漂移 → 2× 加速 → 底部安全区花字 `get_frame` 抽检 → `-14 LUFS` 混音导出） | 不能铺完轨道再统一变速否则漂移；AI 容易“盲剪”或把字压到 HUD 上；加速变调发尖 | 内置 `look_at_media` 接触表 + `set_speed(preserve_pitch: true)` **WSOLA 变速不变调** + `get_frame` 抽帧发现横屏留黑边后自动 `set_transform(scale: 3.16)` 满屏铺满 |
| **X `@KobinFlow`**（12-05） | 54 秒黑金电影感短片《Time Kintsugi》（直连 `127.0.0.1:47920/mcp` 5 轨精剪：`Film print` + 变速曲线 + 叠层遮幅/标题 + 静音停顿 + 彩色节拍标记） | 手动逐段复制调色繁琐；缺少实时波形/RGB 分量示波器 | 同端口 `127.0.0.1:47920/mcp` + **`#61 copy_attributes`** 一键批量粘贴调色 + **`#59 get_scopes`** RGB Parade 验色 + 12 枚彩色节拍标记 |
| **X `@robbietilton` / `@mikenevermiss` / `@justinxjx`** | 官方经典 Magic/MCP Prompt：`"Make an intro montage from the best moments. Cut to the beat. Slow-mo on @clip"` + `@片段名` / `@playhead` + 无损撤回 | Apple 端侧本地模型效果不稳定（`@Globetown` 反馈）；缺少修改前 Diff 预览 | 本地 STFT 节拍 + 7 维质量打分 `auto_edit` + **`draft_session` 隔离试剪沙箱（Diff 审阅后再 Commit）** + 200 步 Undo/Redo |
| **YouTube / Podcaster 社区** | 口播与播客剪辑（绿幕换背景 + 去掉气口停顿 + 语音转字幕 + 错词修复 + `-14/-16 LUFS` 响度合规） | 原版缺少自动静音跳剪与标准 `.srt`/`.vtt` 导出；字幕输入框曾误触发快捷键（`@lenymo`） | **`#58 remove_silences`** 自动跳剪气口 + **MMSE-LSA 人声降噪** + **`#64 transcribe_media`** 离线 ASR + `captionFixes` 错词纠偏 + **`#60 import_export_captions`** + 中文 IME/输入框四重快捷键隔离 |
| **`shattered.io` Jarlan Perez & X Windows 用户群** | 强烈呼吁 **Headless CLI 零窗口后台渲染模式**（让 AI Agent 后台自动接管出片）与 **Windows 原生支持** | 原版仅限 macOS 且无 Headless 渲染服务器 | Windows 原生 RTX/Vulkan/NVENC + **`openeditroom-cli --mcp-serve`** 零窗口 Headless MCP 服务器 + **`#63 relink_media`** 跨机失联重连 + **`#62 project_health_check`** + **ProRes 422 HQ / HEVC 10-bit HLG HDR / FCPXML 1.10** |

---

## 二、5 大社区案例在 OpenEditroom 上的真机实测结果

在 NVIDIA RTX PRO 6000 Blackwell + Windows 11 实机上执行 `node scripts/run-community-cases.mjs`（脚本：[scripts/run-community-cases.mjs](../../scripts/run-community-cases.mjs)），全部 5 项案例一次性 100% 通过并通过 `get_frame` 目视审片与 `ffprobe` 校验：

| 案例 | 执行通道 | 耗时 | 关键实测真值（`ffprobe` + MCP 遥测） |
|---|---|---:|---|
| **案例 1：`@KiwiCoderWu` 5 步竖屏导流流水线** | Desktop MCP (`127.0.0.1`) | `2.65s` | 接触表 `130.9 KB`；顺序上轨 `1.5×/2.0×` WSOLA 变速不变调；`get_frame` 抽检自动修复 16:9→9:16 满屏缩放；导出 `540×960` `h264_nvenc`（`2.27 MB`, **`-14.07 LUFS`**） |
| **案例 2：`@KobinFlow` 黑金多轨精剪** | Desktop MCP (`127.0.0.1`) | `5.14s` | STFT 实测 **`124.23 BPM`**；`Film print` 经 `copy_attributes` 批量复制 `2` 段；V2 SDF 圆角画中画 + V3 章节标题 + **12 枚彩色节拍标记**；`get_scopes` `neutral / luma=0.53`；导出 `1280×720`（`7.53 MB`） |
| **案例 3：官方经典卡点蒙太奇 + Draft 沙箱** | Desktop MCP (`127.0.0.1`) | `0.31s` | 语义检索 `search_media` 命中；`auto_edit` 自动排 `9` 片段；`draft_session` 沙箱 `draftIsolated=true`（`+1 added, ~6 modified`）审阅后提交，`history` 验证 `10→9→10` 无损可逆 |
| **案例 4：播客/口播绿幕 + 去静音 + 离线 ASR** | Desktop MCP (`127.0.0.1`) | `2.46s` | 48³ GPU 绿幕抠像边缘零绿边；MMSE-LSA 降噪 + `remove_silences` 精准切掉 `2` 段停顿（**`-1.40s`**）；`transcribe_media` 写 `5` 条字幕并经 `captionFixes` 100% 修正 `"OpenEditRoom" → "OpenEditroom"`；导出 `-14 LUFS` MP4（`3.93 MB`）+ 24-bit WAV（`1.56 MB`）+ `.srt/.vtt` |
| **案例 5：Jarlan Perez 零窗口 Headless CLI 母带交接** | **Headless CLI** (`openeditroom-cli --mcp-serve`) | `5.12s` | 打开模拟 Mac 迁移失联 `.room` → `relink_media` 找回 `1` 项失联视频 → `project_health_check` 消除黑场与越界标题（健康分 **`74 → 100`**）→ 零窗口直出 **ProRes 422 HQ `.mov`**（`yuv422p10le + pcm_s24le`, `22.1 MB`）、**HEVC 10-bit HLG HDR `.mp4`**（`Main 10 / yuv420p10le / bt2020nc / arib-std-b67`, `1.31 MB`）与 **FCPXML 1.10** |

### 2.2 本地 AI 1:1 复刻原版社区素材二轮真机实测（`--assets-dir`）

因原版 `robbietilton/Editroom` 仓库及 X 社区案例未公开原始媒体文件，我们使用本机 AI 全栈引擎（**MiniMax H3-Image 4MP** 11 张关键首帧 + **MiniMax H3 Video `turbo4/turbo8`** 10 支原声视频 + **VoxCPM2 48kHz** 中英文真声配音 + **1920×1080 RGBA 透明 2.39:1 遮幅 PNG**）按 5 大案例原始题材 1:1 定制生成全套素材，并在 OpenEditroom `v1.2.0` 上执行完整二轮复跑与目视/指标双轨验收：

| 案例 | AI 复刻专属素材 | 剪辑导出耗时 | 实测真值（目视审片 + `ffprobe` + `ebur128`） |
|---|---|---:|---|
| **案例 1：`@KiwiCoderWu` 竖屏切瓜买量** | 原生 9:16 切西瓜/连击爆汁手游实机 2 支（`768×1344`）+ VoxCPM2 元气中文解说 `5.67s` + 124 BPM BGM | `4.38s` | 双素材接触表防盲剪 → `1.25×/1.65×` WSOLA 变速不变调 → 三轨混音（A1 游戏原声 `-9dB` / A2 中文口播 `+2dB` / A3 闪避 BGM）→ 直出 **`1080×1920`** 满画幅 `h264_nvenc`（`11.94 MB`，实测 **`-14.0 LUFS`**） |
| **案例 2：`@KobinFlow` 黑金《Time Kintsugi》** | 24K 液态金缮茶碗 + 怀表黄铜齿轮 + 黑丝绒金箔 3 支视频 + **RGBA 透明 2.39:1 黑金遮幅 PNG** | `9.89s` | 怀表齿轮施加 `1.0×→0.45×→1.0×` SpeedRamp + `Film print` 批量 `copy_attributes` + V2 全程透明遮幅零白边 + V3 章节标题 + 12 枚节拍标记 + `get_scopes`（`warm / luma=0.143`）→ **`1920×1080`**（`23.62 MB`） |
| **案例 3：`@birthday-party` 抛蛋糕慢动作** | 阳光草坪抛草莓蛋糕 + 吹生日蜡烛 + 好友碰杯 3 支视频（文件名含 `birthday-party`）+ 124 BPM 音乐 | `3.23s` | `search_media({ shows: "cake" })` 命中 → `auto_edit` 自动卡点 7 片段 → `draft_session` 沙箱精准锁中 `cake_throw` 施加 `0.55×` 慢放与底边安全区标题（`y=0.85` 不遮挡蛋糕与笑脸）→ `8→7→8` 无损撤回重做 + 导出 `720p` MP4（`4.21 MB`） |
| **案例 4：YouTube 绿幕真人口播全流程** | `turbo8` 纯平 `#00B140` 绿幕亚洲科技男博主 + 4MP 阳光橡木演播室背景 + VoxCPM2 3 句英文真声（含 2 处 `0.85s` 轻室噪气口与故意错字 `.srt`） | `7.41s` | 48³ GPU 绿幕抠像边缘零绿边 + MMSE-LSA 人声降噪 + **`remove_silences` 实切 `2` 处气口（`-1.83s`）** + `transcribe_media` 7 条字幕经 `captionFixes` 100% 修正 `"OpenEditRoom" → "OpenEditroom"` → 导出 **`1920×1080`** MP4（`17.69 MB`, **`-14.0 LUFS`**）+ 24-bit WAV（`3.63 MB`, **`-16.0 LUFS`**） |
| **案例 5：Jarlan Perez 无头 CLI HDR 母带** | 阿尔卑斯雪山金红日落极高动态范围航拍视频（模拟 Mac 失联 `.room` 工程） | `28.02s` | 零窗口 `openeditroom-cli --mcp-serve` → `relink_media` 自动找回 `1` 项失联视频 → `project_health_check` 修复黑场与越界标题（**`74 → 100`**）→ `1.02×` 过扫满画幅直出 **`1920×1080` ProRes 422 HQ `.mov`**（`yuv422p10le + pcm_s24le`, `132.30 MB`）、**HEVC 10-bit HLG HDR `.mp4`**（`bt2020nc / arib-std-b67`, `8.92 MB`）与 **FCPXML 1.10** |

> **二轮实测顺手根治的真实工程隐患**：高频切换 `new_project → import_media` 压测中捕获到桌面端初始挂载时 `localSyncSeqRef` 初值为 `1`（高于 `syncedSeqRef=0`）导致 Electron 窗口慢加载完成瞬间把空项目快照倒灌覆盖正在进行中的 MCP 会话；已在 `apps/desktop/src/renderer/src/App.tsx` 中将两者统一对齐为 `0==0`，并通过 `pnpm typecheck && pnpm build` 与 `pnpm test:mcp`（33/33 PASS）全量回归验证。

---

## 三、给 AI Agent（Claude Code / Codex / Antigravity）的 4 条黄金操作守则

结合 `@KiwiCoderWu`、`@KobinFlow` 与 OpenEditroom 实测经验，向任何接入 `127.0.0.1:47920/mcp` 的 AI 助手下指令时，建议固定附带以下 4 条纪律：

1. **防盲剪铁律**：下刀前先调 `look_at_media` 看接触表、调 `analyze_media` 拿 BPM 和高光时间点，严禁凭空猜测入出点。
2. **顺序上轨变速**：涉及变速镜头时，按 **`add_clip` → 立即 `set_speed(..., preserve_pitch: true)` → 读取新尾点再 `add_clip` 下一段** 的顺序执行，彻底杜绝后续时间轴偏移。
3. **视觉闭环自检**：加完花字、绿幕抠像或跨比例素材后，强制调 `get_frame` 抽查头/中/尾关键帧（如发现横屏素材在 9:16 竖屏里留有上下黑边，立即调 `set_transform(scale: 3.16)` 铺满，文字安全区保持 `y ∈ [0.15, 0.85]`）。
4. **交付前体检兜底**：每次导出前调用一次 `project_health_check`（含失联检测、黑场检测、标题安全区与响度风险）与 `get_scopes`（防过曝/偏色），高危复杂改动先走 `draft_session` 审阅 Diff 再 Commit。

---

## 四、软件内置 5 大案例库与 MCP `#65 case_library` 一键复现

上述 5 大真实社区案例的专属轻量高清素材（25 文件、`9.47 MB`，已随 `electron-builder.yml` 随包分发）与零路径硬编码 `.room.json` 工程模板已直接内置于 **`samples/cases/`**（索引见 [samples/INDEX.md](../../samples/INDEX.md)），无需命令行或手动准备素材，打开软件即可开箱体验：

### 4.1 桌面端一键打开与「✨ AI 演出复现」
- **双入口直达**：在左侧 MEDIA 面板头部点击 **`案例库 / Cases`**，或在空白工程引导区点击 **`✨ 浏览 5 大社区案例库`**（支持 6 语种切换与 5 套主题高对比，支持分类筛选与 `1280×720` 小屏自适应滚动）。
- **两种加载模式**：
  1. **「打开工程（Open Project）」**：瞬间载入完整多轨时间轴、调色、绿幕抠像、字幕与节拍标记，支持直接按 `Space` 实时预览与单步 `Ctrl+Z` 撤回（清空模板磁盘路径，绝不误覆盖内置模板）。
  2. **「✨ AI 演出复现（AI Magic Replay）」**：静默铺好素材库与缩略图后，自动串联完整 1:1 Editroom 动画管线——`MagicThinking`（挖孔暗幕 + 媒体扫描 + `DotField` 点阵 + 蚂蚁线幽灵槽）→ `MagicShow`（14–64 只黄金角蜂群拖曳真实缩略图上轨、检查器堆叠调色卡推拉、切口模拟右键转场菜单与预览快闪选镜）→ 落定后弹出 `MagicNotePopover`（`Undo` / `Done`）。

### 4.2 MCP `#65 case_library` 与 `set_ui_state({ modal: "cases" })` 全自动调用
任何接入 `http://127.0.0.1:47920/mcp` 或 `openeditroom-cli --mcp` 的 AI Agent（Claude Code / Codex / Antigravity）均可通过新增的第 **65** 号工具直接列举、打开或以蜂群动画复现全部 5 大案例：

```json
// 1. 打开桌面端「案例库」弹窗
{ "name": "set_ui_state", "arguments": { "modal": "cases" } }

// 2. 枚举内置 5 大社区案例清单（含 6 语种元数据、高亮标签与推荐导出规格）
{ "name": "case_library", "arguments": { "action": "list" } }

// 3. 直接加载 Case 4 绿幕播客工程（记录干净 Undo 点，支持随时撤回）
{ "name": "case_library", "arguments": { "action": "load", "case_id": "case4_podcast_greenscreen" } }

// 4. 以 AI 蜂群演出模式复现 Case 2《Time Kintsugi》（同步触发 MagicThinking -> MagicShow -> MagicNotePopover）
{ "name": "case_library", "arguments": { "action": "load", "case_id": "case2_kobin_kintsugi", "animate": true } }
```

- **可用 `case_id` 枚举**：`case1_kiwi_vertical`、`case2_kobin_kintsugi`、`case3_birthday_montage`、`case4_podcast_greenscreen`、`case5_alpine_hdr_headless`。
- **验收报告**：全量双轨自测（`pnpm selftest` 159/159、`pnpm test:mcp` 36/36 `7.24s`）与 6 帧原图目视审片详见 [08-内置5大社区案例库双轨自测与视觉审片报告.md](../测试/08-内置5大社区案例库双轨自测与视觉审片报告.md)。
