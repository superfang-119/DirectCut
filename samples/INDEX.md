> **语言 / Languages**: [English](../docs/i18n/en/samples/INDEX.md) · **简体中文** · [日本語](../docs/i18n/ja/samples/INDEX.md) · [한국어](../docs/i18n/ko/samples/INDEX.md)

# DirectCut 内置默认测试素材、9 大社区案例库、Tela Showcase 与群演示范母表索引（`samples/`）

本目录提供四套开箱即用的开源内置资产（本地 `samples/cases/` 共 **80 文件 / `26,232,239 B` / `25.01 MB`**）：
1. **`samples/media/`（基础 Demo 素材包，7 项）**：由本机 **MiniMax H3-Image** 与 **MiniMax H3** 原生生成，用于首次启动快速体验与基础功能回归（MEDIA 面板点击 **`Demo`** 或 **`+ Load Demo Media`** 一键导入）。
2. **`samples/cases/`（内置 9 大社区案例库）**：包含历史 5 大 Editroom 案例、2 套活人感展示案例（`case6`、`case7`）以及新增 **2 套群演实拍案例（`case8`、`case9`）**，支持在软件 **Cases / 案例库** 弹窗中一键 **「打开工程」** 或 **「✨ AI 演出复现」**，亦可通过 MCP `#65 case_library` 全程自动化调用（随 `apps/desktop/electron-builder.yml` `extraResources` 自动打包分发）。
3. **`samples/cases/extras/`（群演工坊开箱即用示范母表库，7 文件）**：内置 5 套 `2688×1536`（4MP）JPEG 实拍群演母表与 1 张配套换人样卡（`608×1024`）及 `catalog.json`，可在「资产 → 群演工坊」下拉栏、空蓝图底部快捷胶囊及「单格回贴」Tab 中零配置一键体验。
4. **Tela Showcase（31 组、194 个输出变体）**：覆盖 Tela README 的 12 组 Visual Showcase、Ideogram、超分、Plato、ControlNet 等案例；`apps/desktop/src/shared/telaShowcaseCatalog.ts` 为唯一目录。案例库共 40 组（原 9 个工程案例＋31 个 Tela 案例组），卡片可选择输出变体并进入对应工作台。原始成品按需下载到本机 `TelaShowcaseCache`，不向安装包写入大体积视频、16MP 图片或模型权重。

---

## 一、基础默认素材清单（`samples/media/`）

| 序号 | 文件名 | 类型 | 分辨率 / 比例 | 生成引擎 | 核心测试场景 |
|---|---|---|---|---|---|
| 01 | `01_coastal_cafe_16x9.mp4` | 视频（有声） | `1280×720` (`16:9`) | H3-Image → MiniMax H3 (`turbo8` + `kj_sol`) | 16:9 主轨播放、Look / 3D LUT 调色、转场与自然海浪声景 |
| 02 | `02_sunny_street_portrait_9x16.mp4` | 视频（有声对白） | `720×1280` (`9:16`) | H3-Image → MiniMax H3 (`turbo8` + `kj_sol`) | 9:16 竖屏原比例与 16:9 左右黑边（Pillarbox）、原生英文对白、人声隔离与音轨闪避 |
| 03 | `03_golden_retriever_run_16x9.mp4` | 视频（有声高动态） | `1280×720` (`16:9`) | H3-Image → MiniMax H3 (`pih3_1_5_4step` + `kj_sol`) | 高动态运动追踪、7 维 AI 质量打分、Auto Edit 自动混剪与变速曲线 |
| 04 | `04_sunlit_coffee_desk_16x9.jpg` | 图片 | `1920×1080` (`16:9`) | MiniMax H3-Image (`4MP`) | 静帧入轨、Ken Burns 推拉动效、Levels 直方图与 7 色域 Hue/Sat 调色 |
| 05 | `05_botanical_poster_2x3.jpg` | 图片 | `1080×1620` (`2:3`) | MiniMax H3-Image (`4MP`) | 2:3 竖图原比例黑边展示、圆角羽化蒙版与画中画叠加 |
| 06 | `06_greenscreen_host_1x1.jpg` | 图片（纯绿幕） | `1080×1080` (`1:1`) | MiniMax H3-Image (`4MP`, 4:4:4) | 1:1 方形比例测试、48³ Chroma Key 绿幕抠像与溢色抑制 |
| 07 | `07_upbeat_124bpm_demo.m4a` | 纯音频 | `48kHz Stereo` (`124 BPM`) | 确定性合成鼓点+电钢和弦 | STFT 124 BPM 节拍检测、时间轴波形、Auto Edit 音乐卡点、Ducking 与 `-14 LUFS` 标准化（亦为 `samples/cases/` 通用复用 BGM） |

---

## 二、内置 5 大社区案例库清单（`samples/cases/` · 25 文件 · `9.47 MB`）

### 2.1 SSOT 索引、模板与封面（11 文件）
- **SSOT 目录清单**：`samples/cases/catalog.json`（`9,841 B`，含 `en / zh-CN / ja / fr / de / ko` 6 语种标题与简介、`prompt`、`highlights`、`recommendedExport`）
- **5 套零路径硬编码工程模板（`samples/cases/templates/*.room.json`）**：全部使用 `{{CASES_MEDIA}}` 与 `{{DEMO_MEDIA}}` 占位符，运行时由 C++ `McpEngine` 与 Electron 主进程 `caseLibrary.ts` 动态解析为本机绝对路径：
  1. `case1_kiwi_vertical.room.json`（`10,042 B` · `1080×1920` 9:16 · 9 片段 / 4 资产 · `6.80s` · `@KiwiCoderWu`）
  2. `case2_kobin_kintsugi.room.json`（`16,268 B` · `1920×1080` 16:9 · 11 片段 / 5 资产 · `13.57s` · `@KobinFlow`）
  3. `case3_birthday_montage.room.json`（`10,751 B` · `1920×1080` 16:9 · 8 片段 / 4 资产 · `5.45s` · `@robbietilton`）
  4. `case4_podcast_greenscreen.room.json`（`9,742 B` · `1920×1080` 16:9 · 8 片段 / 3 资产 · `10.77s` · `YouTube & Podcast`）
  5. `case5_alpine_hdr_headless.room.json`（`5,784 B` · `1920×1080` 16:9 HDR · 4 片段 / 2 资产 · `4.80s` · `Jarlan Perez`）
- **5 张 `480×270` 实拍 JPEG 封面（`samples/cases/thumbs/*.jpg`）**：
  - `case1_kiwi_vertical.jpg`（`17,399 B`）、`case2_kobin_kintsugi.jpg`（`19,781 B`）、`case3_birthday_montage.jpg`（`39,599 B`）、`case4_podcast_greenscreen.jpg`（`28,419 B`）、`case5_alpine_hdr_headless.jpg`（`42,884 B`）

### 2.2 专属轻量高清媒体包（`samples/cases/media/` · 14 文件）

| 所属案例 | 文件名 | 规格与编码说明 | 体积 |
|---|---|---|---:|
| **Case 1** | `case1_game_slice_01_9x16.mp4` | `540×960` 竖屏游戏实机（H.264 CRF 24, `+faststart`, 48kHz AAC） | `1,145,604 B` |
| **Case 1** | `case1_game_slice_02_9x16.mp4` | `540×960` 竖屏连击爆汁片段（H.264 CRF 24, `+faststart`, 48kHz AAC） | `1,091,566 B` |
| **Case 1** | `case1_kiwi_vo_zh.m4a` | 中文元气买量口播干声（48kHz 128k AAC） | `91,926 B` |
| **Case 2** | `case2_kintsugi_gold_16x9.mp4` | `960×540` 24K 液态金缮茶碗（H.264 CRF 23, `+faststart`） | `453,717 B` |
| **Case 2** | `case2_watch_gears_16x9.mp4` | `960×540` 怀表黄铜齿轮（供 `0.45×` SpeedRamp，H.264 CRF 23） | `1,061,657 B` |
| **Case 2** | `case2_gold_foil_16x9.mp4` | `960×540` 黑丝绒金箔质感镜头（H.264 CRF 23） | `737,140 B` |
| **Case 2** | `case2_kintsugi_frame_overlay.png` | 原样无损 `1920×1080` RGBA 透明 2.39:1 黑金宽银幕遮幅 | `19,499 B` |
| **Case 3** | `case3_birthday-party_cake_throw_16x9.mp4` | `960×540` 抛草莓蛋糕瞬间（供 `0.55×` 慢放与推镜，H.264 CRF 24） | `1,015,690 B` |
| **Case 3** | `case3_birthday-party_candles_16x9.mp4` | `960×540` 吹生日蜡烛镜头（H.264 CRF 24） | `636,320 B` |
| **Case 3** | `case3_party_toast_16x9.mp4` | `960×540` 好友碰杯镜头（H.264 CRF 24） | `715,544 B` |
| **Case 4** | `case4_greenscreen_host_voiced_16x9.mp4` | `960×540` 纯平绿幕口播博主（CRF 21 保纯净色度与边缘 + 48kHz 原声） | `1,059,425 B` |
| **Case 4** | `case4_greenscreen_host_voiced_16x9.srt` | 配套原始英文侧车字幕（含供 `captionFixes` 演示的错词） | `298 B` |
| **Case 4** | `case4_podcast_studio_bg_16x9.jpg` | `1920×1080` 阳光橡木播客演播室背景（JPEG Q86） | `245,860 B` |
| **Case 5** | `case5_hdr_alpine_sunset_16x9.mp4` | `1280×720` 阿尔卑斯金红日落高动态范围航拍（CRF 22） | `1,448,290 B` |

> 通用 124 BPM 音乐轨道统一复用 `samples/media/07_upbeat_124bpm_demo.m4a`（零冗余）。含后续新增 `case6`–`case9`、`extras/` 与 `capcut/` 后，全 `samples/cases/` 共 **80 文件、`26,232,239 B`（`25.01 MB`）**。

### 2.3 新增轨道 1：群演实拍社区案例（`case8` & `case9` · 15 文件）

- **模板与封面（4 文件）**：
  - `templates/case8_extras_lifelike_showcase.room.json`（`22,943 B` · `1920×1080` `24fps` · 6 视频 + 6 音轨 + 6 字幕胶囊 + 6 Markers · 挂 `directcut.lifelike-optical` WGSL）
  - `thumbs/case8_extras_lifelike_showcase.jpg`（`46,049 B` · `640×360`）
  - `templates/case9_extras_drama_genres.room.json`（`19,223 B` · `1920×1080` `24fps` · 5 视频 + 5 音轨 + 5 字幕胶囊 + 5 Markers · 挂 `directcut.lifelike-optical` WGSL）
  - `thumbs/case9_extras_drama_genres.jpg`（`45,612 B` · `640×360`）
- **专属轻量高清媒体包（`samples/cases/media/` · 11 文件，`960×540` `24fps` `H.264` + `48kHz` AAC `96k` `+faststart`，单段 `5.17s`）**：

| 所属案例 | 文件名 | 场景内容 | 体积 |
|---|---|---|---:|
| **Case 8** | `case8_extras_01_night_bbq.mp4` | 深夜烧烤摊活人群演实拍 | `793,727 B` |
| **Case 8** | `case8_extras_02_hospital_er.mp4` | 医院急诊室医护与家属群像 | `840,346 B` |
| **Case 8** | `case8_extras_03_retro_cafe.mp4` | 90s 港风茶餐厅复古胶片质感 | `738,271 B` |
| **Case 8** | `case8_extras_04_livehouse.mp4` | Livehouse 暗场演出观众群像 | `720,404 B` |
| **Case 8** | `case8_extras_05_kitchen.mp4` | 粤菜后厨烟火群像 | `814,299 B` |
| **Case 8** | `case8_extras_06_seniors.mp4` | 公园银发长辈自然互动群像 | `697,092 B` |
| **Case 9** | `case9_drama_01_historical.mp4` | 古装朝堂权谋群像 | `825,234 B` |
| **Case 9** | `case9_drama_02_mythology.mp4` | 玄幻神话群像 | `704,406 B` |
| **Case 9** | `case9_drama_03_suspense.mp4` | 悬疑刑侦群像 | `770,924 B` |
| **Case 9** | `case9_drama_04_scifi.mp4` | 硬核科幻群像 | `890,764 B` |
| **Case 9** | `case9_drama_05_corporate.mp4` | 职场商战群像 | `841,559 B` |

### 2.4 新增轨道 2：群演工坊开箱即用示范母表库（`samples/cases/extras/` · 7 文件）

| 文件名 | 规格 / 模式 | 作用说明 | 体积 |
|---|---|---|---:|
| `catalog.json` | JSON 清单（5 项） | 供 `manage_extras_studio(status)` 返回 `builtInSamples` | `2,648 B` |
| `extras_01_night_bbq_2x6.jpg` | `2688×1536` (`2×6`) | 深夜烧烤摊群演示范母表（预绑换人样卡） | `839,416 B` |
| `extras_02_historical_court_2x6.jpg` | `2688×1536` (`2×6`) | 古装朝堂权谋群演示范母表 | `691,352 B` |
| `extras_03_hospital_er_2x6.jpg` | `2688×1536` (`2×6`) | 医院急诊室群演示范母表 | `711,353 B` |
| `extras_04_silver_seniors_2x6.jpg` | `2688×1536` (`2×6`) | 65–85 岁银发群像示范母表 | `781,631 B` |
| `extras_05_sitcom_acting_1x6x2.jpg` | `2688×1536` (`1×6+1×6`) | 情景喜剧带戏示范母表（载入自动开启 `M4` 护盾） | `751,931 B` |
| `extras_patch_candidate_senior.jpg` | `608×1024` 单卡 | 配套银发奶奶示例换人候选卡（供「单格回贴」一键预填） | `132,945 B` |

### 2.5 Tela Showcase 全量演示案例（31 组、194 个变体）

- **目录 SSOT**：`apps/desktop/src/shared/telaShowcaseCatalog.ts`，包含案例标题、摘要、源 URL、目标工作台与全部输出变体；原 9 个工程案例继续由 `samples/cases/catalog.json` 提供。
- **覆盖范围**：Ideogram 人物编辑与三视图换装、4 组超分对比、Qwen 编码器、4 组 Plato Keys、ControlNet、7 档显存、12 组 Visual Showcase、多人音轨、源人物卡与关键帧。
- **使用方式**：在首页或案例库选择变体后，原始 MP4／PNG 成品按需下载到本机 `TelaShowcaseCache/<caseId>/`，只导入 Studio 素材库并在图片、视频或超分工作台显示／播放，不修改当前剪辑工程或时间线；MCP 使用 `case_library(action='list', source='tela')` 与 `case_library(action='load', case_id, variant_id)`。
- **体积与安全**：目录与轻量预览内置，原成品不随安装包分发。仅允许指定 Tela Showcase 数据集和 Hugging Face 下载域，最多 5 次重定向、512 MB 单文件上限；缓存可复用，不下载模型权重或 Tela 二进制。
- **验证**：全部 194 个源 URL 可访问，HTTP MCP `TELA_SHOWCASE.http_catalog_variant_download_and_open` 与 UI `M44_tela_showcase_variants_download_and_open` 均通过。

### 2.6 剪映／CapCut 工程兼容样本（`samples/cases/capcut/` · 19 文件 · 414,872 B）

- **真实公开草稿**：CapCut 8.2–8.7 与剪映 5.5／9.0 的 10 组最小化脱敏样本，覆盖关键帧、转场、蒙版、音频、文本 range、特效／滤镜／动画、嵌套主时间线和素材注册。
- **加密证据**：公开剪映 9.0 加密主文档与加密 `draft_meta_info.json` 以 `.txt` 保存，供 `open_project(encryptedDraft=...)` 的双引擎解密回归。
- **唯一清单**：`manifest.json` 记录固定 commit、MIT 许可、App／草稿版本、依赖、原文件与脱敏后 SHA-256 和字节数；`CAPABILITY_MATRIX.md` 区分 native、approximate、preserved、unsupported 与 unverified。
- **使用边界**：样本不包含媒体、模型或专有资源包，不执行第三方项目代码；合成数据只用于 DirectCut 逻辑边界，不冒充 App 落盘证据。

---

## 三、提示词双轨档案（`samples/prompts/`）

- `samples/prompts/raw/`：原始中文需求记录
- `samples/prompts/expanded_h3/`：H3-Image 4MP 单段纯英文提示词
- `samples/prompts/video_h3/`：通过 `h3_director_cli.py lint`（0 errors, 0 warnings）校验的 MiniMax H3 `I2VA` 三段式多模态视频提示词
- `samples/prompts/prompt_pairs.json`：图像双轨生成元数据索引
