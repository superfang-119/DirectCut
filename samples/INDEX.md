# OpenEditroom 内置默认测试素材与 5 大社区案例库索引（`samples/`）

本目录同时提供两套开箱即用的开源内置资产：
1. **`samples/media/`（基础 Demo 素材包，7 项）**：由本机 **MiniMax H3-Image** 与 **MiniMax H3** 原生生成，用于首次启动快速体验与基础功能回归（MEDIA 面板点击 **`Demo`** 或 **`+ Load Demo Media`** 一键导入）。
2. **`samples/cases/`（内置 5 大真实社区案例库，25 文件，总计 `9,933,046 B` / `9.47 MB`）**：基于全网真实 Editroom 社区高口碑场景打造的专属轻量高清工程包，支持在软件 **Cases / 案例库** 弹窗中一键 **「打开工程」** 或 **「✨ AI 演出复现」**，亦可通过 MCP `#65 case_library` 全程自动化调用（同步打包至 `apps/desktop/electron-builder.yml` `extraResources`）。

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

> 通用 124 BPM 音乐轨道统一复用 `samples/media/07_upbeat_124bpm_demo.m4a`（零冗余）。全包总计 **25 文件、`9,933,046 B`（`9.47 MB <= 10 MB`）**。

---

## 三、提示词双轨档案（`samples/prompts/`）

- `samples/prompts/raw/`：原始中文需求记录
- `samples/prompts/expanded_h3/`：H3-Image 4MP 单段纯英文提示词
- `samples/prompts/video_h3/`：通过 `h3_director_cli.py lint`（0 errors, 0 warnings）校验的 MiniMax H3 `I2VA` 三段式多模态视频提示词
- `samples/prompts/prompt_pairs.json`：图像双轨生成元数据索引
