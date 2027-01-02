<div align="center">

<img src="apps/desktop/build/icon.png" alt="DirectCut Logo" width="108" />

# DirectCut

**开源、本地优先的一体化 AI 制片、独立音乐创作与 4K60 专业非编剪辑单应用 —— 9 阶段全流程工作台（`Ctrl+1–9`），`v3.1.0` 生产一线批量剪辑与双语动画/3D 科普 12 项实战升级（`#153 apply_timeline_blueprint` 单次声明式建轨同源直出 + 独立双语/ASS 字幕 + Windows 中文路径自动暂存、`#154 align_script_to_audio` 剧本强对齐与帧级头尾去静音、44 首 CC0 音频含 14 款动画喜剧拟声 + `place_batch` + `bgm_duck_db` 自动压限、避脸渐变封面与 `1440×1440` 闪卡、环回 MCP 会话自动续期、`verify_export_qa` 非实拍 3D/动画档位 + 手机 UI 三色安全区叠层 + `.srt` 逐词核对、`set_transform` 满段推镜与逐帧防黑边钳制、零跳动纯色字幕与 32 套字幕包、无头 `--mcp-serve --ready-file --keep-alive` 与 `add_clip(path)` 一步上轨、以及 `release_vram` 一键软释显存），内置多 Agent 导演级交互升级、消费级 6G+ 低显存小剧组加固、群众演员工坊（`#147`）、鼓点帧锁硬切（`#27`）、工业交付打包（`#148`）、独立音乐制作工作台（`Ctrl+7`）、唱片级 AI MV 引擎（`#142–145`）、OFL 思源 SC 字体管理（`#146`）、5D 法医视觉 QA、本地配音与声纹工作室、154 工具统一 MCP（`:47920` · `?compact=1` 瘦身 58.1%）、外挂 Tela `v0.6.1` 全量模型、C++20 & WebGPU 4K 145+ FPS（缓存 338+ FPS），以及统一单文件 `.dcut` v2 容器。**

[![当前版本 v3.1.0](https://img.shields.io/badge/版本-v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![Windows x64 下载](https://img.shields.io/badge/下载-Windows%20x64-0078d6?style=for-the-badge&logo=windows)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![MCP 工具 154/154](https://img.shields.io/badge/MCP%20工具-154%2F154%20(5%20分组)-10b981?style=for-the-badge)](#mcp-154-zh)
[![9 阶段单应用](https://img.shields.io/badge/工作流-9%20阶段%20视频%20%2B%20音乐%20%2B%20非编-f59e0b?style=for-the-badge)](#why-zh)
[![4K GPU 145 FPS](https://img.shields.io/badge/4K%20GPU-145.4%20FPS%20%7C%20缓存%20338.4-8b5cf6?style=for-the-badge)](#benchmarks-zh)
[![License GPLv3 OR Commercial](https://img.shields.io/badge/License-GPLv3%20%2F%20Commercial-3b82f6?style=for-the-badge)](LICENSE)

[![三端 CI](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml)

[下载 v3.1.0](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) ·
[启用本地 AI 制片（Tela）](#tela-ai-production-zh) ·
[AI 实时剪辑演示](#demo-zh) ·
[30 秒接入智能体（154 MCP）](#quickstart-zh) ·
[核心能力](#capabilities-zh) ·
[v3.1.0 性能与门禁](#benchmarks-zh) ·
[常见问题](#faq-zh) ·
[English](README.md) ·
[日本語](README.ja.md) ·
[한국어](README.ko.md)

<br />

<img src="docs/assets/hero-workspace.jpg" alt="DirectCut v3.1.0 一体化 9 阶段 AI 制片、音乐创作与 4K60 专业非编桌面工作台 —— WebGPU 实时预览、常驻资源坞、属性检查器、磁性多时间线与 154 工具 MCP 控制" width="100%" />

<sub><em>DirectCut v3.1.0 将 AI 制片、独立图片／视频／声音／音乐工作台与 4K60 专业非编整合为统一单应用：九个一级任务页面（<code>Ctrl+1–9</code>，<code>Alt+0</code> 切视频页）、唯一 <code>:47920</code> 统一 MCP（154 工具 / 5 分组 / 9 Resources / 14 别名）、以及零开销「仅剪辑模式」。</em></sub>

</div>

---

<a id="why-zh"></a>

## ✨ 为什么选择 DirectCut `v3.1.0`？

当角色三卡、群演选角、无限画布 DAG、AI 生图/生视频/写歌、口型同步、超分放大与帧精确时间轴剪辑分散在互不连通的脚本或昂贵的云端订阅平台中，创作链路就会反复断裂。**DirectCut `v3.1.0`** 将**全栈 AI 视频制片、多 Agent 剧组协同、独立音乐工作室与 4K60 专业非编**融为**一款开源、本地优先的桌面单应用**，基于 **C++20 + `wgpu-native` + FFmpeg 9.1 LGPL + DirectML ONNX** 打造，并内置可选的外挂 **Tela** 与本地音频引擎管理：

- 🚀 **`v3.1.0` 全新重磅 · 生产一线批量剪辑、双语动画与 3D 科普 12 项实战升级（`DC-F33 ～ DC-F44`）**：
  - **单次声明式全轨蓝图（`#153 apply_timeline_blueprint`）& 剧本强对齐（`#154 align_script_to_audio`）**：一次原子建构 V/A/SFX/双语字幕全轨道，支持中英独立 `bilingual_style` 或原生 `.ass` 轨（底层 `ScopedAsciiFilterStaging` 自动暂存 Windows 中文/冒号路径），同源直出 MP4 与真可编辑 `.dcut`/`.room`；已知标准台词走 48kHz RMS/VAD（+ 可选环回 `Qwen3-ForcedAligner`）强对齐锁定意群，并支持 `auto_trim_edges` 帧级头尾去静音。
  - **44 首 CC0 音效 + 自动侧链 Ducking + 避脸渐变封面与 `1440×1440` 闪卡**：`sound_library` 新增 14 款 48kHz 程序化动画喜剧拟声（`comedy_sfx`）与 `place_batch` 批量落点，`bgm_duck_db` 自动绑定原生 `Track.duck_under` 侧链压限；`manage_delivery_pack` 升级避脸 `viral_gradient` 三比例封面与 `generate_flashcard` 双语跟读闪卡。
  - **3D/动画 QA 档位、防黑边满段推镜、零跳动字幕与多会话无头服务**：`verify_export_qa` 新增 `profile`（`live_action` / `3d_explainer` / `animation` / `infographic`）、头尾声学红线（`opening_silence_ms` / `tail_clip_check`）、字幕越界审计、8 格中点联系表、手机 UI 三色安全区叠层（`youtube_shorts` / `douyin`）及 `.srt` 对照脚本逐词 LCS 核对；`set_transform` 支持 `fill_clip: true` 与逐帧防露黑边动态钳制；`set_captions` 新增零跳动纯色高亮 `motion: "color_only"` 与 `us_shorts_static`（共 32 套预设）；`--mcp-serve` 新增 `--ready-file`/`--ready-json`/`--keep-alive`、`add_clip(path)` 一步幂等上轨、环回 MCP 会话自动续期，以及 `manage_engine(action="release_vram")` 一键软释显存。
- 🎬 **统一 9 阶段工作台（`Ctrl+1–9`）+ 多 Agent 导演交互升级 + 消费级低显存小剧组加固**：
  - **导演级多 Agent 剧组交互（`#138/#139` · 零工具膨胀）**：暂停帧矢量画圈标注（矩形/椭圆/箭头）与联合归一化 ROI 直通（支持自定义 PNG 目录）、工位运行中默认自动排队 + 一键 **「合并所有排队项」**、真实 CLI `session_id` 续聊（`claude --resume` / `codex exec resume`）与结构化回合变更卡、统一 **`Needs You` 待办收件箱**（`Ctrl+F` 过滤 + 行内回复立即续跑），以及全局+项目双层明文 **`CREW_MEMORY.md`** 导演记忆人工审批门禁。
  - **消费级 6G+ 显卡「1 人顶 4 人小剧组」八项实机加固**：Windows `.cmd`/`.bat` 零 `EINVAL` 启动器（实测本机 8 款 CLI 24/24 全通）、外部 CLI 真绑定工位 `?groups=&client=&draft=` 与服务端 **`-32003 GROUP_SCOPE_DENIED`** 硬拦截、中文 Windows 自动剔除 `PROGRAMFILES` / `PROGRAMW6432`、**四档显卡一键预设（`6G–8G` / `12G–16G` / `24G` / `32G+`）** 联动 `--spill-dir` + 量化 VAE（`int8:bf16`）+ 草稿期受控 `--spectral on`、油光/逆光毒词自动净化、`<=1024px`（16px 对齐）参考图无损缓存预缩、一键 **「3 工位小剧组」** + `Ctrl+Shift+J` 模糊切工位，以及跨进程 OS 原子 GPU 锁文件（`~/.directcut/gpu_serial.lock`）。
  - **9 个一级任务页面**：**① 首页** · **② 素材** · **③ 创作**（React Flow 画布与分镜制片子模式）· **④ 图片** · **⑤ 视频**（`Alt+0`）· **⑥ 剪辑**（4K60 非编）· **⑦ 音乐** · **⑧ 声音** · **⑨ 交付**。快捷键：`Ctrl+1` 首页、`Ctrl+2` 素材、`Ctrl+3` 创作、`Ctrl+4` 制片、`Ctrl+5` 剪辑、`Ctrl+6` 交付、`Ctrl+7` 音乐、`Ctrl+8` 声音、`Ctrl+9` 图片；`Alt+0` 视频。纯剪辑用户开启 **「仅剪辑模式」** 冷启动 **0 次 Tela 探测**。
- 🤖 **统一 154 工具 SSOT MCP（`:47920` · `?compact=1` 瘦身 58.1% · 5 大分组 · 9 Resources · 14 兼容别名）**：全栈收敛至单一 Streamable HTTP（`http://127.0.0.1:47920/mcp`）与无头 Stdio（`directcut-cli --mcp`）控制面，支持按分组动态暴露与工位硬限权（`edit` 62 / `studio` 47 / `media` 13 / `export` 8 / `system` 24，默认 Edit-Only `107` 工具）与 `?compact=1` Schema 瘦身（`251.5 KB → 105.3 KB`）、`Ctrl+K` 融合命令面板 + `Ctrl+Shift+J` 切工位 + `>` Magic AI 导演、`?draft=` 沙箱预览、跨双引擎原子回滚，并受强制 `called=154/154 missing=none` 全覆盖 E2E 门禁守卫。
- ⚡ **4K 145+ FPS WebGPU、无锁 60Hz 播放、DirectML 真权重推理与声明式特效/转场包**：常驻 GPU 源纹理缓存（4K 三层 **`338.39 fps`**）、解耦 MCP 全局双锁 + `ETag/304` 异步缓存与画布 RAF/Memo 优化保障 60Hz 丝滑播放、SPSC 硬件编码导出（NVENC / AV1 8·10-bit / ProRes / 10-bit HLG·PQ HDR，1080p 静态 **`348.90 fps`**）、**DirectML GPU ONNX** 真权重推理（SlimSAM-77 交互抠图与跨帧追点 `20.74×`、Spleeter 人声分离 `3.39×`、Kokoro 82M TTS、Chatterbox/Pocket 零样本克隆、SenseVoice 字幕、Silero-VAD、MODNet 人像抠像与一键字在人后），外加 12 套开放声明式 WGSL 特效与双纹理转场包。
- 🧭 **任务式创作与交付闭环**：九个一级任务页面串联统一素材库、运行前检查与任务中心、创作向导与 Take A/B 选版、多选检查器、独立生成历史和用途式交付 QA 修复预演。
- 🎨 **React Flow 画布、行内引用与恢复中心**：受控 React Flow 图、边原子重连与子图复制；Lexical 行内 `@` 引用保留稳定身份并兼容 `@[名称]` 文本；提示词清空／右键粘贴、图片批量粘贴去重与一次 Undo、按共享错误类别分组的恢复中心和组重试。
- 🚀 **独立创作工作台 + Tela `v0.6.1`**：图片、视频、声音独立页面与全局引擎配置，SQLite 生成历史，模型驻留与自动装卸，`cu128`／`cu134` 驱动推荐，无损潜空间续跑，角色一致性锁、姿态／参考图工作流与历史制片闭环。
- 💬 **字幕与剪映工程互通**：真实逐词时间与局部样式、32 套字幕内容包（含零跳动 `us_shorts_static` 与纯变色 `motion: "color_only"`），剪映／CapCut 明文及加密草稿导入导出、源路径恢复、原子写回与结构化兼容报告，并保持 `.dcut`／`.room`／`.dstudio` 无损往返。
- ⚡ **MCP 与倒放解码提速**：`list_media` **`10.567 → 2.273 ms（-78.5%）`**；16 并发工作区读取 **`471.05 → 940.60 次/秒`**；`get_frame` 快照渲染期间释放工程全局锁。4K 顺序倒放 **`23.10 → 31.26 fps（+35.3%）`**，GOP 缓存采用 512 MiB 上限。
- 🔄 **统一单文件 `.dcut` v2 容器 + 100% 无损兼容 `.room` / `.dstudio`**：`.dcut` v2（自 `v2.0.0` 引入并在 `v3.1.0` 持续无损延续）单文件容器同时承载剪辑时间线 `project` 与 AI 制片画布/分镜 `studio`，并无缝读写标准 `.room`（兼容 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)）与历史 `.dstudio`/`.dstudio.zip` 工程（保存时自动剥离遗留本机绝对路径）。

| 对比维度 | 云端 AI 视频 SaaS | 传统桌面非编软件 | **DirectCut `v3.1.0`** |
|---|---|---|---|
| **工作流覆盖** | 碎片化生成 · 缺专业时间轴 | 仅剪辑 · 无原生 AI 制片 | **单应用全贯通：9 阶段 AI 视频 + 音乐 + 群演 + 4K60 非编** |
| **费用与隐私** | 月费订阅 · 素材上传云端 | 买断或订阅 · 纯本地 | **GPLv3 开源免费 · 100% 本地 · 零强制捆绑权重** |
| **AI 控制深度** | 黑盒提示词 · 难微调 | 无 API 或封闭插件 | **154 / 154 SSOT MCP（5 分组 + 9 Resources）+ `?draft=`** |
| **预览与导出** | 云端排队等待 | GPU 流畅但插件封闭 | **C++20 + WebGPU（4K `145.4 fps` · 缓存 `338.4 fps`）+ NVENC/AV1** |
| **工程可迁移性** | 私有平台锁定 | 私有二进制格式 | **无损 `.room` + `.dcut` + `.dstudio` + FCPXML 1.10** |

<a id="capcut-comparison-zh"></a>

### 与剪映专业版对比

依据剪映官方[功能介绍](https://www.capcut.cn/)与[全终端说明](https://www.capcut.cn/learning)，结合本仓库当前已验证能力。以下比较功能、架构和工作流；未进行剪映同机性能测试。

| 维度 | 剪映专业版 | **DirectCut `v3.1.0`** |
|---|---|---|
| **核心定位** | 低学习成本的通用视频创作，模板素材与跨端生态成熟 | 本地优先、可编程的 AI 制片、精细剪辑与可审计交付 |
| **剪辑体验** | GUI 引导直观，模板、滤镜和曲库丰富，适合快速出片 | 九个一级任务页面，统一运行前检查和任务中心，需要时可展开深度参数 |
| **AI 制片范围** | AI 生成、美颜美体、画质增强、智能抠像、智能调色、AI 补帧等 | 剧本到分镜、跨集资产一致性、Take 选版、时间线生成、音乐／MV 制作与 QA 修复闭环 |
| **Agent 自动化** | 本次查阅的官方功能页未列出 MCP 控制面 | 154 个 MCP 工具经 HTTP／Stdio 开放，支持草稿沙箱、工位权限和跨剪辑／制片原子撤销 |
| **本地控制与隐私** | 桌面剪辑结合在线 AI 与平台服务，数据范围取决于具体功能和账号设置 | 本地剪辑无需捆绑模型；可选本机引擎与模型明确展示依赖、成本、权限和数据边界 |
| **开放与迁移** | 商业产品，围绕自有工程与跨端生态 | GPL／商业双许可，开放 `.dcut`／`.room`／`.dstudio` 兼容路径，以及 FCPXML／FCP7／EDL／ZIP 导出能力 |
| **性能证据** | 需要专门搭建同素材、同机器、同导出参数的测试才能判断快慢 | 已有 [MCP 调用基准](docs/测试/65-DirectCut-MCP调用延迟与吞吐优化验收报告.md)与[倒放解码 A/B](docs/测试/64-DirectCut-倒放GOP缓存提速与全栈回归验收报告.md)，均只代表 DirectCut 自身 |

**快速通用剪辑、模板与跨端协同可优先剪映；可重复 AI 制片、外部 Agent 自动化、本地可控与工程审计可优先 DirectCut。**

完整差距、优先级与验收条件见[待开发功能需求清单](docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md)。

---

<a id="tela-ai-production-zh"></a>

## 🧠 启用本地 AI 制片（Tela 外挂引擎与模型管理）

DirectCut `v3.1.0` 在架构上严格将**专业剪辑**与**重型生成式 AI 推理**解耦：

- **安装包不含 Tela 程序（`BUSL-1.1`）与大模型权重**：DirectCut 安装包与便携版均**零捆绑** `tela.exe` 与任何扩散/超分模型权重。纯剪辑模式零依赖即开即用（剪辑、调色、字幕、混音、硬件导出全部立即可用），且冷启动 **0 次 Tela 探测**。
- **设置 › AI 引擎（Tela）四页签与首次四步引导**：
  1. **「引擎配置」页签**：联网拉取 GitHub `sfumato-ai/tela` Releases，一键自动安装推荐稳定版（目录 **`2026.12.26.1`** · 推荐 **`v0.6.1`**，最低支持 **`v0.6.1`**，可选 `cu128` / `cu134` 与 `tela_w4a4` DLL，强制 `SHA256SUMS.txt` 校验），支持多版本并存一键切换与回滚，亦支持**零拷贝接管本机已有 `tela.exe`**。
  2. **「模型与权重」页签（`v0.6.1` 全量套件）**：内置三档一键推荐配置——**最小可用（约 47 GB）**、**标准推荐（约 128 GB）**、**全量套件（约 204 GB）**，覆盖 MiniMax H3 FL2VA/Ref2VA、FastH3 OmniRef、`pi-H3 1.5`、Viggle-Remake、**MiniMax H3-Image `4K`/`16MP` 原生直出 & Ostris 2D VAE**、**Ideogram 4.6 dev 原生局部重绘（Inpaint）**、**6 大新增视频生成与蒸馏引擎（`anyflow2_ref2va`、`anyflow2_t2va`、`pika_h3_flex`、`lightx2v_turbo`、`singularity_v1_3`、`codec_opsd_ref2va`）**、**`TaoMate-RefVSR` 2× 潜空间视频超分**、RelayVSR 2×/4×、SeedVR2 3B/7B/7B-Sharp、TAEH3（~10 MB），并支持**最高 1,433 帧长视频滑窗无缝拼接与 `--step-cache` 步缓存**。检测到 **Blackwell（`sm_120`）显卡时自动推荐 NVFP4** 变体（其他显卡推荐 INT8 / INT4）。**`minimax_h3_latent_upscaler_3d_conv_v1_bf16`** 与自训 LoRA 支持**本地文件导入**或自定义 URL 登记。
  3. **「下载与存储」页签**：自由指定主模型目录与只读附加目录（兼容 `TELA_MODELS` / `COMFYUI_MODELS`），**一键接管本机已有 Tela / ComfyUI 模型目录**（零重复下载、后台 SHA-256 校验）；支持在**官方 GitHub / Hugging Face 源与加速镜像/自定义源之间随时切换**；支持代理、HF Token、并发与限速、**HTTP Range 分块断点续传**、下载前**磁盘剩余空间预检**与 **LFS SHA-256 完整性校验**，并与底部状态栏**统一任务中心**打通暂停/恢复/取消控制。
  4. **「算力网关」页签**：集中查看脱敏路由、能力预设、预算上限与 Spend Desk 熔断，本地优先配置与 Tela 引擎设置互不覆盖。
- **首次进入 AI 阶段四步引导**：未安装 Tela 时进入资产/编排/制片阶段，工作区居中弹出四步引导（*1. Tela 引擎 → 2. 存储位置 → 3. 模型配置 → 4. 确认许可并开始下载*），后台下载期间可关闭引导继续剪辑。
- **`manage_engine` MCP 安全门禁**：外部智能体通过 `manage_engine` 发起下载时，凡体积超过 **5 GB** 阈值（可配置）或涉及尚未由用户确认的许可（`BUSL-1.1` / 各 HF 模型许可），一律拦截返回 `PENDING_USER_CONFIRMATION` 并在桌面端弹出显式确认框，智能体绝不能代替用户静默同意许可；未配置 Tela 时调用依赖 Tela 的工具统一返回 `ENGINE_NOT_CONFIGURED`。

<br />

<div align="center">

<img src="docs/assets/tela-v0525-engine-center.jpg" alt="DirectCut Tela 模型库管理与画布运行前预检弹窗" width="100%" />

<sub><em>左：偏好设置 › AI 引擎（Tela）模型库页签（三档一键配置与 AI 能力就绪表，路径零硬编码脱敏；现行目录已升至 <code>2026.12.26.1</code> / Tela <code>v0.6.1</code>）；右：画布 <code>CanvasRunReviewModal</code> 运行前预检弹窗（<code>将运行 / 复用跳过 / 待处理</code> 统计、一键自动纠偏与分支作用域）。</em></sub>

</div>

---

<a id="demo-zh"></a>

## 🎬 AI 实时自动剪辑演示

下面这段实录展示了外部 AI 智能体通过 **Streamable HTTP MCP（`:47920/mcp`）** 连接 DirectCut，以群飞 Ghost Clips 动画在多轨时间轴自动拼装镜头、挂载转场与圆形画中画，并在 `?draft=` 沙箱中一次提交 **96 条剪辑操作**：

<div align="center">

<img src="docs/assets/demo-mcp-live.gif" alt="DirectCut AI MCP 实时自动剪辑实录 —— 多智能体群飞落位、转场设置、画中画排版与草稿确认" width="96%" />

</div>

**连接上之后，你可以直接让 AI 帮你完成这些操作：**

> *“打开群演工坊（`manage_extras_studio`），载入内置「深夜烧烤摊 `2×6`」母表，用 `4px` 羽化无损替换 `R1C1` 单格，精裁 3 张 `Ref2VA` 单卡并推入分镜 1（严守 `M4` 带戏防呆护盾）。”*

> *“用 `auto_edit(action='beat_onset_cut')` 按纯鼓轨瞬态 `24fps` 帧锁硬切，跑 `manage_delivery_pack(blind_review)` 零上下文盲审，在 `V2` 压上竖排中文题签，同工程一键导出纯净版与署名版 MP4 及 `16:9`/`3:4`/`4:3` 三比例封面。”*

> *“在制片阶段新建 4 镜 `9:16` 短剧分镜，用 Tela 渲染 Draft Take 后调用 `studio_shots_to_timeline` 推入剪辑 V1/A1，再用 DirectML Spleeter 分离人声并跑 `verify_export_qa` 验证 `-14 LUFS` 成片。”*

---

<a id="quickstart-zh"></a>

## 🚀 快速上手：下载安装包与 30 秒接入 AI（154 MCP）

### 1. 下载 DirectCut `v3.1.0`（Windows x64）

开箱即用，无需另装 Python、无需手动配环境变量——安装包内已随附动态链接的 **FFmpeg 9.1（GNU LGPL v3.0）**、`wgpu_native.dll`、开放声明式 WGSL 特效/转场包、`tela-catalog.json` 元数据清单、44 项离线 CC0 音频资产（含 14 款动画喜剧拟声）、**9 大内置案例与 5 套群演示范母表**以及 `directcut-cli.exe`（**不含任何 Tela 程序或模型权重**）。

| 分发包 | 适用场景 | 下载入口 |
|---|---|---|
| **Windows x64 安装版（NSIS Setup）** | 常规桌面使用，支持开始菜单快捷方式及 `.room`/`.dcut`/`.dstudio` 关联 | [**`DirectCut-3.1.0-win-x64-setup.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)（`205.34 MiB`） |
| **Windows x64 便携版（Portable）** | 免安装单文件直接运行，适合 U 盘或隔离工作站 | [**`DirectCut-3.1.0-win-x64-portable.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)（`185.14 MiB`） |
| **校验码与更新清单** | 核对文件完整性的校验数据（`SHA256SUMS.txt`、`latest.yml`、`appcast.xml`） | [**查看 Release 资产**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) |

> **关于未签名提示：** 当前 `v3.1.0` Windows 安装包采用开源 `--unsigned` 构建。首次打开如遇 SmartScreen 提示，可核对 `SHA256SUMS.txt` 一致后点击 **更多信息 → 仍要运行**。macOS 与 Linux CI 见 [ci-cross-platform.yml](.github/workflows/ci-cross-platform.yml)。

### 2. 30 秒接入你的 AI 智能体（统一端口 `:47920`）

DirectCut `v3.1.0` 将剪辑、AI 制片、群演工坊、音乐制作与工业交付打包统一收敛至单一环回端口 **`:47920`**（停用旧 `:47921`，带 `403` DNS Rebinding 防护、环回过期会话自动续期与工位 `?groups=` `-32003` 越权硬拦截）。可执行 `pnpm setup:mcp` 或在软件内一键接入 **Claude Code、Codex CLI、Claude Desktop、Cursor、Antigravity、Windsurf、DeepSeek DSH、WorkBuddy、OpenCode、Gemini CLI、Kimi Code、Qwen**（Windows `.cmd`/`.bat` 零 `EINVAL` 启动，自动检测并迁移旧 `directstudio:47921` 配置）。

**方式 A — Streamable HTTP MCP（全量 154 工具或按分组按需加载）**

```json
{
  "mcpServers": {
    "directcut": {
      "url": "http://127.0.0.1:47920/mcp?groups=all"
    }
  }
}
```

<sub>提示：省略 `?groups=all` 时默认仅暴露精简 **`107`** 工具剪辑组（`edit,media,export,system`）；追加 **`&compact=1`**（如 `/mcp?groups=all&compact=1`）可将 `tools/list` JSON 从 **`251.5 KB` 压缩至 `105.3 KB`**（直降 **58.1%** Token）。当剧组工位显式绑定 `?groups=studio` 时，越权调用会被服务端硬拒绝并返回 `-32003 GROUP_SCOPE_DENIED`；全量端点受理全部 **154** 个主工具及 14 个 v2.x 兼容别名。</sub>

**方式 B — 无头 Stdio 桥接（`directcut-cli --mcp`）**

```json
{
  "mcpServers": {
    "directcut": {
      "command": "directcut-cli.exe",
      "args": ["--mcp", "--groups=all", "--from", "cursor"]
    }
  }
}
```

---

<a id="capabilities-zh"></a>

## 🎨 核心能力与可视化画廊

<div align="center">

<img src="docs/assets/extras-casting-v29-showcase.jpg" alt="DirectCut v2.9.0 群众演员工坊 (#147) 与 9 大内置案例 —— 暗色 1x6+1x6 情景喜剧带戏母表与 M4 护盾、亮色 1280x800 深夜烧烤摊 2x6 与无损单格回贴、以及 case8 实拍混剪时间轴" width="100%" />

<sub><em><strong><code>v2.9.0</code> 全新重磅 · 群众演员工坊（<code>资产 → 群演工坊</code> · <code>#147</code>）与 9 大内置案例：</strong>上：暗色模式 <code>1×6+1×6</code> 情景喜剧带戏示范母表，自动点亮金色 <code>M4</code> 防呆护盾与 28 垂类筛选 · 左下：亮色 <code>1280×800</code> 零溢出「深夜烧烤摊 <code>2×6</code>」活人感母表 + 右栏「单格回贴」预填样卡（其余 11 格 <code>PSNR=∞</code> 比特无损）· 右下：内置 <code>case8</code> 6 场景活人群演成片载入 <code>1920×1080 24fps</code> 时间轴与分场标记。</em></sub>

<br /><br />

<img src="docs/assets/music-studio-v28-showcase.jpg" alt="DirectCut 独立音乐制作工作台页面 —— 极简中心思源宋体歌本舞台、向上展开编曲与和弦浮层、雕塑感黑胶声波播控与右侧 560px 分轨混音/乐谱/MV 侧滑抽屉" width="100%" />

<sub><em><strong>独立音乐制作工作台（<code>Ctrl+7</code> · 零 Tela 强拦截）：</strong>上：极简暖炭居中思源宋体歌本画布（行聚焦微光 AI 改词/押韵/扩写、韵脚微线、可折叠持久化歌本栏、底部浮空毛玻璃生成条与右侧旋转黑胶声波/逐字跟唱）· 左下：向上展开编曲调音浮层（一句话 AI 写整首、8 套曲风灵感词片、8 套经典和弦转调与钢琴试听、五档本地引擎）· 右下：右侧 560px 磨砂侧滑后期抽屉（6 轨 M/S 同步混音、ABC 乐谱三音色软合成试听、Qwen3+VAD 对词与 6 步唱片级 MV 流水线）。</em></sub>

<br /><br />

<img src="docs/assets/canvas-v25-showcase.jpg" alt="DirectCut 新一代流式创作画布 v2.5 —— 多子画布页签、三卡与自适应富媒体分镜卡、< 2/2 > 多 Take 轮播、A/B 分支、语义流光边与原位悬浮 NodeParamDock" width="100%" />

<sub><em><strong>新一代流式创作画布 <code>v2.5</code>（③ 编排）：</strong>零重型图库 RAF 60Hz 平移缩放、多子画布页签 <code>CanvasPagesBar</code>、三卡与画幅自适应富媒体卡（<code>16:9</code>/<code>9:16</code>）、卡面 <code>&lt; 2/2 &gt;</code> Take 轮播与视频定格帧一键续写下一镜、<code>A/B</code> 分支卡、彩色语义流光边、选中原位悬浮 <code>NodeParamDock</code>（<code>@</code> 引用芯片 + <code>×</code> 移除 + <code>+ 风格</code> 9 项清透电影预设）与底部原子 <code>Undo/Redo</code> + <code>自动/鼠标/触控板</code> 手势切换。</em></sub>

<br /><br />

<img src="docs/assets/six-stage-studio-grid.jpg" alt="DirectCut 统一工作台四宫格 —— ① 开始模板墙与案例库、④ 制片分镜台与多 Take、⑤ 剪辑制片-剪辑「新版本」溯源角标、⑥ 交付双栏母带导出" width="100%" />

<sub><em><strong>历史六阶段界面示意（当前为九个一级任务页面，Produce 为创作页子模式）：</strong>左上 ① 开始（26 套 AI 制片模板 + 9 大内置案例 + 短剧改编）· 右上 ④ 制片（三卡资产 + H3 CFG=1.0 正向词门禁 + 多 Take <code>A/B</code> 锁帧对比）· 左下 ⑤ 剪辑（<code>studio_shots_to_timeline</code> 同进程推轨 + 橙色<strong>「新版本」</strong>角标保留入出点替换 + 双色爆款字幕）· 右下 ⑥ 交付（双栏导出 + 工业交付打包 + 多语种本地化 + 交付前自检全绿）。</em></sub>

<br /><br />

<img src="docs/assets/features-showcase.jpg" alt="DirectCut 核心界面展示 —— 多智能体群飞入轨、GPU 实时特效与文字动效画廊、多层画中画合成、9:16 竖屏 Auto-Reframe" width="100%" />

<sub><em>顺时针四格展示：AI 多智能体群飞落位与 Ghost Clips · 剪辑内嵌 GPU 实时特效画廊 · 9:16 竖屏避脸重构预览 · 多层画中画与动态对比成片。</em></sub>

<br /><br />

<img src="docs/assets/directml-fx-transitions-grid.jpg" alt="DirectCut DirectML 真权重 AI、声明式 WGSL 特效与双纹理转场包、矢量形状渐变与 DirectWrite 多语种排版" width="100%" />

<sub><em>左上：DirectML SlimSAM-77 点选交互抠图 + 声明式 CRT WGSL 特效包 · 右上：ZNCC 跨帧追点 + 4 套声明式双纹理转场包与余量提示 · 左下：星形/箭头渐变描边形状引擎 · 右下：DirectWrite 彩色 Emoji 与 RTL 阿拉伯语/印地语/泰语/CJK 15 语种排版。</em></sub>

<br /><br />

<img src="docs/assets/text-animations-12-grid.jpg" alt="DirectCut 12 种专业文字动效实机渲染总览" width="100%" />

<sub><em>C++20 原生光栅 + `h264_nvenc` 1080p60 实机导出 12 种文字动效总览（高级感入场 / 制造冲击力 / 时尚律动 / 专业切换，4 大类 × 3）。</em></sub>

<br /><br />

<img src="docs/assets/portrait-matte-showcase.jpg" alt="DirectCut 无绿幕 AI 人像抠像与一键字在人后实战效果四联图" width="100%" />

<sub><em>零绿幕 2K 自然日光实拍实测：一键「字在人后」<code>text_behind</code>、按需下载 <code>MODNet ONNX</code> 无绿幕换背景，以及零依赖 C++20 引导滤波回退引擎同帧对比。</em></sub>

</div>

<table>
<tr>
<td width="50%" valign="top">

### 🎬 9 阶段 AI 制片、群众演员工坊与音乐工作台
- **群众演员工坊（`mode-extras` · `#147`）**：28 大影视/商拍/强活人感垂类、16MP `2×6`/`1×6+1×6` 提示词编译与毒词自动净化、纯 Node `zlib` 无损精裁与 `4px` 羽化单格回贴（其余 11 格 **`PSNR=∞`**）、`M4` 带戏硬防呆护盾与 5 套开箱即用示范母表
- **画布 `v2.5`、2D 走位与 26 套模板**：双向 DAG、`NodeParamDock`、`< Take m/n >` 轮播、视频定格帧续写、2D 俯视走位（12 套覆盖）、Sculta `.glb`、Overnight Batch Hunt、Website Sizzle（`#141`）、跨集剧集资产圣经（`#137`）、多 Agent 剧组指挥舱与单卡 GPU 串行锁
- **独立音乐（`Ctrl+7`）与本地配音工坊**：思源宋体歌本、AI 写歌/润色/押韵、8 套经典和弦试听、6 轨 M/S 分轨混音、ABC 软合成、本地 VoxCPM2 48kHz / IndexTTS 2.5 声纹工坊与 `build_mv_pipeline`（`#142–145`）

</td>
<td width="50%" valign="top">

### 🎞️ 4K60 专业非编、鼓点帧锁硬切与 OFL 字体
- **帧精确磁性多时间线 & `#27 beat_onset_cut`**：整帧量化、磁性联动、**纯鼓轨/BGM 起音自动跳前奏 `24fps` 帧锁硬切（误差 `0.000f`）**、时间轴原地生成（`#140`）、`merge_clips`、多时间线序列、8 种 GPU 混合模式、6 形状 SDF 蒙版、ChromaKey V2、LK+RANSAC 防抖与 960p All-Intra 代理
- **112+ 实时 WGSL 库与 12 套开放声明式包**：44 特效（含活人感光学 WGSL 包）、32 转场、36 胶片 Look、28 通用动画与开放声明式 `effect.toml + effect.wgsl` 特效/转场包
- **OFL 思源 SC 字体管理器（`#146`）& DirectWrite**：内置 15 款 SIL OFL 字体支持断点续传、彩色 Emoji、15 语种 RTL、12 种专业文字动效、32 套字幕预设（含零跳动纯色 `color_only` 与 `us_shorts_static`）、`18×32` 避脸安全区与多机位三级同步

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🧠 DirectML 真权重 AI、Qwen3+VAD 对齐与 5D 法医 QA
- **DirectML GPU ONNX 加速**：**SlimSAM-77** 点选抠图 + ZNCC 跨帧追点、**Spleeter 2-stems FP16** 分离、**Kokoro 82M** TTS、**Chatterbox Turbo / Pocket** 零样本克隆、**`sherpa-onnx` SenseVoice** ASR、**Silero-VAD**、**MODNet** 人像抠像与 **Qwen3-ForcedAligner 0.6B** 逐字对齐
- **声明式 `timeline.md` 与词级文字剪辑**：带内容指纹防过期校验的 Markdown 结构剪辑（`script_edit`）与去口水词/静音联动剪辑（`transcript_edit`）
- **5D 法医视觉 QA 与联合工程体检**：`forensic_qa_repair`（YuNet 嘴角唇动核验）、`verify_export_qa`（`repair_patches`）、`view_contact_sheet`（`review_36`/`review_108`）与 DC 7 维 + 制片 5 维联合工程体检

</td>
<td width="50%" valign="top">

### 📦 工业交付打包（`#148`）、广电音频与安全防线
- **工业交付打包（`Ctrl+6` · `#148 manage_delivery_pack`）**：`blind_review` 零上下文反 AI 腔盲审门禁、原生 DirectWrite 透明 RGBA8 竖排中文题签+朱砂红印、同工程一键导出 `_clean.mp4` + `_signed.mp4` + `.room` + `.dcut`、避脸渐变三比例爆款封面、`1440×1440` 双语跟读闪卡（`generate_flashcard`）与四平台发布草稿
- **母带导出 & `miniaudio` 独立时钟**：NVENC H.264/HEVC、**AV1 8/10-bit**、10-bit **HLG/PQ HDR**、**ProRes 422 HQ/4444**、FCPXML 1.10、**ITU-R BS.1770-4**（`-14 LUFS`, `<= -1.3 dBTP`）、44 项 CC0 音频资产（含 14 款喜剧拟声 + `place_batch` + `bgm_duck_db` 自动压限）与三合一示波器
- **三重安全护城河**：`?draft=` 沙箱预览、跨双引擎 `batch_edit` 原子回滚、200 步撤销重做、HTTP `403` DNS Rebinding / SSRF 3xx 防护及 12 项形式化不变量

</td>
</tr>
</table>

<a id="mcp-135-zh"></a>
<a id="mcp-152-zh"></a>
<a id="mcp-154-zh"></a>

<details>
<summary><b>🧰 查看全部 154 个统一 MCP 工具清单（5 大分组 · 9 Resources · 14 个 v2.x 兼容别名）</b></summary>

| 分组 | 数量 | 主实现工具列表（`schemas/mcp-tools.ssot.json` · `v3.1.0`） |
|---|---:|---|
| **`edit`** | 62 | `get_transcript`, `add_clip`, `add_title`, `move_clip`, `trim_clip`, `set_speed`, `set_speed_ramp`, `set_captions`, `split_clip`, `delete_clips`, `set_grade`, `list_looks`, `set_audio`, `set_transition`, `add_track`, `auto_edit`, `set_marker`, `delete_markers`, `set_in_out`, `set_effects`, `set_transform`, `set_title_style`, `freeze_frame`, `reverse_clip`, `detach_audio`, `duplicate_clip`, `set_track`, `add_solid`, `set_solid_color`, `delete_track`, `close_gaps`, `get_histogram`, `measure_loudness`, `draft_session`, `remove_silences`, `get_scopes`, `import_export_captions`, `copy_attributes`, `transcribe_media`, `magic_director`, `quick_timeline_ops`, `script_edit`, `transcript_edit`, `set_fx_stack`, `manage_keyframes`, `apply_layout_and_reframe`, `track_and_safe_zones`, `multicam_edit`, `ffmpeg_filter`, `manage_shape`, `set_clip_motion`, `manage_transition_clip`, `sound_library`, `merge_clips`, `manage_masks`, `enhance_and_stabilize`, `separate_vocals`, `generate_speech`, `record_voiceover`, `interactive_matte`, `manage_fx_packages`, `apply_timeline_blueprint` |
| **`studio`** | 47 | `get_studio_state`, `list_assets`, `import_asset`, `generate_asset_image`, `bake_refmod`, `update_asset`, `delete_asset`, `list_shots`, `add_shot`, `update_shot`, `reorder_shots`, `delete_shots`, `bind_shot_refs`, `set_shot_prompt`, `manage_takes`, `render_shot_draft`, `refine_shot`, `upscale_media`, `batch_render_shots`, `get_job_queue`, `cancel_job`, `wait_for_jobs`, `lint_h3_prompt`, `compare_takes`, `get_canvas_graph`, `mutate_canvas_graph`, `build_drama_workflow`, `apply_lip_sync`, `manage_templates`, `manage_stage3d`, `adapt_short_drama`, `manage_interactive_story`, `manage_sculta_3d`, `studio_shots_to_timeline`, `manage_providers`, `manage_series_bible`, `timeline_generative_edit`, `build_website_sizzle`, `manage_music_studio`, `manage_voice_studio`, `build_mv_pipeline`, `forensic_qa_repair`, `manage_extras_studio`, `manage_consistency_lock`, `manage_canvas_documents`, `stitch_rough_cut`, `manage_history_film` |
| **`media`** | 13 | `list_media`, `import_media`, `download_media`, `analyze_media`, `look_at_media`, `note_media`, `search_media`, `load_demo_media`, `remove_media`, `organize_media`, `relink_media`, `manage_proxies`, `align_script_to_audio` |
| **`export`** | 8 | `get_frame`, `export`, `export_status`, `verify_export_qa`, `view_contact_sheet`, `manage_localization`, `list_recent_projects`, `manage_delivery_pack` |
| **`system`** | 24 | `get_project`, `set_sequence`, `playback`, `history`, `save_project`, `new_project`, `open_project`, `set_ui_state`, `get_workspace_state`, `batch_edit`, `project_health_check`, `case_library`, `model_manager`, `manage_tabs`, `get_telemetry`, `manage_shortcuts`, `app_updater`, `manage_versions`, `manage_timelines`, `manage_tela_workers`, `manage_engine`, `manage_agent_crew`, `manage_director_notes`, `manage_fonts` |

- **9 项 MCP Resources**（主 URI `directcut://`，同时保留 7 项 `directstudio://` 只读兼容）：`directcut://skills/director`、`directcut://skills/short-drama`、`directcut://skills/motion2va`、`directcut://skills/upscaler`、`directcut://skills/drama-byoa`、`directcut://skills/editor`、`directcut://project/current/state`、`directcut://project/current/canvas`、`directcut://tools/groups`。
- **14 个 v2.x A2 兼容别名**（`v3.1.0` 继续可调用并返回 `_deprecation` 迁移提示，计划于 `v4.0.0` 移除）：`batch_studio_ops→batch_edit`、`set_studio_ui→set_ui_state`、`new_studio_project→new_project`、`open_studio_project→open_project`、`open_in_directcut→open_project`、`save_studio_project→save_project`、`export_rough_cut→export`、`export_to_directcut→export`、`verify_media_qa→verify_export_qa`、`get_shot_contact_sheet→view_contact_sheet`、`inspect_asset_frame→look_at_media`、`manage_subtitles→import_export_captions`、`synthesize_voiceover→generate_speech`、`get_hardware_and_tela_status→manage_engine`。

</details>

---

## 🏗️ 统一单进程架构

```mermaid
flowchart LR
    Agent["AI 智能体 (Claude / Codex / Cursor / Antigravity / BYOA)"] <-->|"Streamable HTTP :47920/mcp (?groups= & ?compact=1) 或 --mcp"| MCP["154 工具 SSOT MCP (5 分组 · 9 Resources · 14 别名) + ?draft="]
    MCP <-->|"唯一 Node-API v8 (directcut_core.node)"| Desktop["Electron 42 + React 19 · 9 阶段壳层 (视频 + 音乐 + 群演 + 画布 v2.5)"]
    MCP --> Core["C++20 核心引擎 (.dcut v2 / .room / .dstudio · 蓝图直出 · 鼓点硬切 · 交付打包)"]
    MCP -.->|"进入 AI 阶段才懒加载"| Studio["C++20 制片引擎 (DAG · 三卡 · 群演 · 剧集圣经 · 多 Agent)"]
    Studio -.->|"独立外部进程 (用户按需下载)"| Tela["Tela v0.6.1+ 与本地音频 (H3 / AnyFlow2 / YuE2 / VoxCPM2 / IndexTTS 2.5)"]
    Core --> GPU["wgpu-native WGSL GPU (8 混合模式 · 112+ 特效 · 12 声明式包 · DirectWrite)"]
    Core --> Media["FFmpeg 9.1 LGPL v3.0 (D3D11VA / NVENC / AV1 / ProRes / libavfilter / libass)"]
    Core --> Audio["miniaudio 独立时钟 (WASAPI / BS.1770-4 / 44 项 CC0 音频 + 自动 Ducking)"]
    Core --> AI["DirectML ONNX & Qwen3/sherpa-onnx (SlimSAM / Spleeter / Kokoro / SenseVoice / MODNet)"]
```

---

<a id="benchmarks-zh"></a>

## 📊 已验证的 `v3.1.0` 全栈质量门禁与性能实测

基于 Windows 11 x64（`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / DirectML / NVENC]`）真机实测：

| # | 门禁 / 实测维度 | 执行命令 | `v3.1.0` 实测结果 | 状态 |
|---:|---|---|---|---|
| 1 | **SSOT Schema 代码生成门禁** | `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **`154/154`** 100% 同步（`v3.1.0`, `sha256=ede4ce911d66`, `ssot_full_driven=true`, 最大单工具 `7,981 B` `[manage_music_studio]`） | **PASS** |
| 2 | **i18n、TestID 与文件行数门禁** | `check-studio-i18n.mjs`, `check-testid-conflicts.mjs`, `check-file-size.mjs` | `91` 份制片源码 **`0/0`**；`223` 份文件 `1,622` 唯一 testid **`0` 冲突**；`620` 文件 **`0` 超限 / `0` 回退** | **PASS** |
| 3 | **C++20 原生与色彩往返自测** | `pnpm selftest`, `pnpm studio:selftest`, `pnpm format-check` | **`517/517`**（`SELFTEST OK`）+ **`95/95`**（`STUDIO SELFTEST OK`）+ `FORMAT_CHECK OK`（`MAE=0.3093`, 10-bit HLG/PQ） | **PASS** |
| 4 | **桌面端单测、类型与打包** | `pnpm test:unit && pnpm typecheck && pnpm build` | **`400/400`** 通过 · **0 TS 错误** · `electron-vite build` 通过 | **PASS** |
| 5 | **Stdio MCP 协议探活** | `pnpm mcp:check` | **`154 tools, 5 groups, 9 resources, 14 aliases`**（`?compact=1` **`251.5 KB → 105.3 KB`, `-58.1%`**） | **PASS** |
| 6 | **真实 HTTP MCP 154/154 全量** | `pnpm test:mcp` | **`160/160`** 通过（`46.92s`），含 `DC-F33..F44` 并强制 **`called=154/154 missing=none`** | **PASS** |
| 7 | **点击级 CDP UI 全量回归** | `pnpm test:ui` | **`71/71`**，耗时 `410.50s`，**`exceptions=0, consoleErrors=0`** | **PASS** |
| 8 | **4K GPU、倒放解码与 MCP 热路径** | `pnpm bench` & `pnpm bench:mcp -- --iterations 256` | 4K60+ 目标达标；4K 倒放 A/B **`23.10 → 31.26 fps（+35.3%）**`；`list_media` **`10.567 → 2.273 ms`**；工作区 16 并发 **`471.05 → 940.60 次/秒`** | **PASS** |
| 9 | **打包审计与零捆绑脱敏门禁** | `pnpm release:dry-run` & 安装包审计 | **`DRY-RUN OK (v3.1.0)`**，`445` 个 staged 文件 **`forbidden=0`**（五处版本一致 + 安装包零 Tela 二进制与零模型权重） | **PASS** |

---

<details>
<summary><b>🛠️ 从源码编译与本地打包（Windows 10/11）</b></summary>

### 环境要求
- Windows 10/11 x64，Visual Studio 2022+（MSVC C++20）与 CMake 3.24+
- Node.js 22+ 与 `pnpm` 10+

```powershell
# 1. 拉取原生三方依赖（wgpu-native, FFmpeg 9.1 LGPL, miniaudio, nlohmann/json）
pwsh -File scripts/fetch-deps.ps1

# 2. 安装前端依赖并串行编译 CLI 与唯一 Node-API 插件
pnpm install
pnpm build:native
pnpm build:addon

# 3. 运行 v3.1.0 全栈门禁验证
node scripts/codegen-mcp-schema.mjs --check --strict-cpp
node scripts/check-studio-i18n.mjs
node scripts/check-testid-conflicts.mjs
pnpm selftest
pnpm test:unit && pnpm typecheck && pnpm build
pnpm mcp:check
pnpm release:dry-run
pnpm test:mcp:full
pnpm test:ui

# 4. 启动桌面端或打包 Windows NSIS + 便携版到 ./dist/
.\start-directcut.bat
# 或开发模式：
pnpm dev
pnpm dist:win
```

</details>

---

<a id="faq-zh"></a>

## ❓ 常见问题 (FAQ)

<details>
<summary><b>1. 我原来的 `.room`、`.dcut` 和旧版 DirectStudio `.dstudio` 工程都能直接打开吗？</b></summary>
可以。DirectCut `v3.1.0` 延续 **统一单文件 `.dcut` v2 容器**（自 `v2.0.0` 引入，单个文件即可无损承载时间线 `project` 与 AI 制片画布/分镜 `studio`），同时 100% 双向兼容标准 `.room` 以及历史 `.dstudio`/`.dstudio.zip` 工程。溯源字段（`studioShotId`、`studioTakeId`、`studioProjectPath`）采用稀疏存储；打开含旧本机绝对路径的 `.dstudio` 时会自动引导导入本机引擎配置，并在保存时彻底剥离盘符绝对路径。
</details>

<details>
<summary><b>2. 如果我只做视频剪辑，必须安装 Tela 或下载 47–204 GB 模型吗？</b></summary>
完全不需要。DirectCut 安装包不含任何 Tela 二进制与大模型权重，4K60 剪辑、调色、字幕、混音、**9 大内置社区案例与 5 套群演示范母表**以及硬件导出开箱立即可用。你还可以在设置中开启**「仅剪辑模式」**（或带 `DIRECTCUT_EDIT_ONLY=1` 启动），侧栏精简为 开始/剪辑/交付 3 阶段，全程 0 次 Tela 探测。
</details>

<details>
<summary><b>3. 万一 AI 智能体想下载超大模型或把时间轴剪乱了怎么办？</b></summary>
针对模型与引擎管理，`manage_engine` 强制执行 **5 GB** 阈值与上游许可门禁（返回 `PENDING_USER_CONFIRMATION`），必须由用户在桌面端亲自勾选确认，智能体不可代签许可。针对时间轴编辑，内置 `?draft=` 独立沙箱与 Ghost Clips 实时预览、工位 `?groups=`（`-32003`）硬限权、跨编辑与制片双引擎的 `batch_edit` 原子回滚、版本快照（`manage_versions`）及 200 步撤销栈。
</details>

<details>
<summary><b>4. 为什么首次打开 Windows 安装包会提示未识别应用（SmartScreen）？</b></summary>
目前 `v3.1.0` Windows 安装包采用开源 `--unsigned` 模式构建，尚未购买商业 EV 代码签名证书。每次发版均随附 `SHA256SUMS.txt`、`latest.yml` 与 `appcast.xml`，建议核对 SHA-256 哈希无误后点击 **更多信息 → 仍要运行**。
</details>

<details>
<summary><b>5. DirectCut、FFmpeg、Tela 与本地 AI 模型的开源及商业合规如何划分？</b></summary>
DirectCut 采用 **GNU GPL v3.0 或更高版本** 与 **商业双许可**（详见 [LICENSE](LICENSE) 英文法律正本、[COMMERCIAL_LICENSE.zh-CN.md](COMMERCIAL_LICENSE.zh-CN.md)、[CLA.zh-CN.md](CLA.zh-CN.md) 与 [TRADEMARKS.zh-CN.md](TRADEMARKS.zh-CN.md)）：创作者导出的成片成果归用户所有，外部 AI 智能体通过 MCP HTTP/stdio 跨进程调用亦不会触发 GPL 传染。FFmpeg 9.1 严格采用纯 **GNU LGPL v3.0** 动态库并独立置于 `app.asar` 之外。外挂 **Tela**（`BUSL-1.1`）与所有 Hugging Face AI 模型权重均**不随 DirectCut 捆绑或再分发**，由用户在确认各自许可后直接从官方或自选镜像下载至本地（详见 [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md)）。
</details>

---

<a id="star-history-zh"></a>

## ⭐ Star 增长趋势

<div align="center">
<a href="https://star-history.com/#superfang-119/DirectCut&amp;Date">
  <img src="https://api.star-history.com/svg?repos=superfang-119/DirectCut&amp;type=Date" alt="DirectCut GitHub Star 历史增长曲线" width="96%" />
</a>
</div>

---

## 📄 作者、开源协议、分类文档与致谢

- **作者与版权方**：**方知微 (Fang Zhiwei)**（[`@superfang119`](https://github.com/superfang119)）
- **开源与商业双许可**：主代码遵循 **[GPL-3.0-or-later](LICENSE)**（商业授权见 [COMMERCIAL_LICENSE.zh-CN.md](COMMERCIAL_LICENSE.zh-CN.md)，贡献者协议见 [CLA.zh-CN.md](CLA.zh-CN.md)，商标保护见 [TRADEMARKS.zh-CN.md](TRADEMARKS.zh-CN.md)，第三方与外挂引擎/模型分离声明见 [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md)，贡献指南见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)）。
- **工程与测试文档（中 · EN · 日 · 韩四语同步）**：按需求 / 计划 / 模块设计 / 测试 / 总结 / 培训六大目录维护（共 **272** 篇），总入口见 [docs/INDEX.md](docs/INDEX.md)（重点推荐：**[v3.1.0 生产一线六大批量剪辑与双语动画验收报告（107）](docs/测试/107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md)**、**[v3.1.0 Wave 4 六项高价值实战改进验收报告（108）](docs/测试/108-DirectCut-v3.1.0-Wave4-六项高价值实战改进验收报告.md)**、**[v3.0.0 九页面创作工作台与全栈互通升级总结（39）](docs/总结/39-DirectCut-v3.0.0-九页面创作工作台与全栈互通升级总结.md)**、**[v2.10.0 多 Agent 导演交互升级架构设计（31）](docs/模块设计/31-DirectCut-v2.9.0-方案A对标Orca导演交互代差清零架构设计.md)**、**[群众演员工坊架构设计（29）](docs/模块设计/29-DirectCut-群众演员工坊专项页面与147工具MCP架构设计.md)**、**[9 大内置案例与示范母表索引](samples/INDEX.md)**、**[`directcut-editor` Skill](skills/directcut-editor/SKILL.md)** 与 **[`directstudio-director` Skill](skills/directstudio-director/SKILL.md)**）。
- **致谢**：远端仓库 `https://github.com/superfang-119/DirectCut`，致敬 [robbietilton/Editroom](https://github.com/robbietilton/Editroom)（MIT）开创了 `.room` 单文件开放剪辑格式。

<div align="center">

<br />

**如果 DirectCut v3.1.0 帮你打通了本地 AI 制片、多 Agent 小剧组、音乐创作、群演选角与 4K60 专业剪辑全链路，欢迎点击右上角给仓库一颗 ⭐ Star！**

[![下载 DirectCut v3.1.0](https://img.shields.io/badge/立即获取-DirectCut%20v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![English README](https://img.shields.io/badge/Read-English%20README-3b82f6?style=for-the-badge)](README.md)
[![日本語 README](https://img.shields.io/badge/読む-日本語版%20README-8b5cf6?style=for-the-badge)](README.ja.md)
[![한국어 README](https://img.shields.io/badge/읽기-한국어%20README-ec4899?style=for-the-badge)](README.ko.md)

</div>
