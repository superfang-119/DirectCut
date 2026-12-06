# OpenEditroom 内置默认测试素材索引（`samples/`）

本目录收录由本机 **MiniMax H3-Image** 与 **MiniMax H3** 原生生成的开源默认测试素材，供首次启动软件、端到端功能回归与多画幅/调色/抠像/音频节拍测试开箱使用。在软件 MEDIA 面板点击 **`Demo`** 或 **`+ Load Demo Media`** 即可一键导入全部素材。

## 素材清单（`samples/media/`）

| 序号 | 文件名 | 类型 | 分辨率 / 比例 | 生成引擎 | 核心测试场景 |
|---|---|---|---|---|---|
| 01 | `01_coastal_cafe_16x9.mp4` | 视频（有声） | `1280×720` (`16:9`) | H3-Image → MiniMax H3 (`turbo8` + `kj_sol`) | 16:9 主轨播放、Look / 3D LUT 调色、转场与自然海浪声景 |
| 02 | `02_sunny_street_portrait_9x16.mp4` | 视频（有声对白） | `720×1280` (`9:16`) | H3-Image → MiniMax H3 (`turbo8` + `kj_sol`) | 9:16 竖屏原比例与 16:9 左右黑边（Pillarbox）、原生英文对白、人声隔离与音轨闪避 |
| 03 | `03_golden_retriever_run_16x9.mp4` | 视频（有声高动态） | `1280×720` (`16:9`) | H3-Image → MiniMax H3 (`pih3_1_5_4step` + `kj_sol`) | 高动态运动追踪、7 维 AI 质量打分、Auto Edit 自动混剪与变速曲线 |
| 04 | `04_sunlit_coffee_desk_16x9.jpg` | 图片 | `1920×1080` (`16:9`) | MiniMax H3-Image (`4MP`) | 静帧入轨、Ken Burns 推拉动效、Levels 直方图与 7 色域 Hue/Sat 调色 |
| 05 | `05_botanical_poster_2x3.jpg` | 图片 | `1080×1620` (`2:3`) | MiniMax H3-Image (`4MP`) | 2:3 竖图原比例黑边展示、圆角羽化蒙版与画中画叠加 |
| 06 | `06_greenscreen_host_1x1.jpg` | 图片（纯绿幕） | `1080×1080` (`1:1`) | MiniMax H3-Image (`4MP`, 4:4:4) | 1:1 方形比例测试、48³ Chroma Key 绿幕抠像与溢色抑制 |
| 07 | `07_upbeat_124bpm_demo.m4a` | 纯音频 | `48kHz Stereo` (`124 BPM`) | 确定性合成鼓点+电钢和弦 | STFT 124 BPM 节拍检测、时间轴波形、Auto Edit 音乐卡点、Ducking 与 `-14 LUFS` 标准化 |

## 提示词双轨档案（`samples/prompts/`）

- `samples/prompts/raw/`：原始中文需求记录
- `samples/prompts/expanded_h3/`：H3-Image 4MP 单段纯英文提示词
- `samples/prompts/video_h3/`：通过 `h3_director_cli.py lint`（0 errors, 0 warnings）校验的 MiniMax H3 `I2VA` 三段式多模态视频提示词
- `samples/prompts/prompt_pairs.json`：图像双轨生成元数据索引
