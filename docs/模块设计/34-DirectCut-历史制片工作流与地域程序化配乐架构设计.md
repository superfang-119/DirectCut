# DirectCut 历史制片工作流与地域程序化配乐架构设计

> 日期：2026-12-29。来源：[film-sejarah](https://github.com/setyamickala/film-sejarah)（MIT）。本设计仅借鉴工作流约束，不复制其渲染器、音频或项目文件；不引入新依赖。

## 1. 目标与边界

新增历史制片闭环：来源台账、AI 插图与虚构声明、先单镜批准后批量、旁白／对白／留白排期、对白闪避、地域程序化配乐及真实 WAV 交付。支持 60–600 秒项目，保持 `.dcut`、`.room`、`.dstudio` 兼容和现有 26 个模板。

历史事实没有来源不能通过审计；虚构内容必须显式标记；单镜未获用户批准时，批量生成在调用前失败。程序化配乐仅表示近似风格，不宣称传统乐器、调式或演奏的权威复原。默认不访问网络、不调用模型、不发起付费生成。

## 2. 统一数据模型

`StudioProject.extra_fields.historyFilm` 保存：

- `kind`: `history | legend | culture`。
- `title`、`targetDurationSec`、`aspectRatio`、`musicCulture`（`jawa | sunda | minang`）、`requirePilotApproval`。
- `sources[]`: `id/title/url/note`。
- `claims[]`: `id/text/sourceIds/fictional`。
- `scenes[]`: `id/kind/title/claimIds/text/speaker/visualPrompt/mood/role/characters/durationSec/audioDurationSec/minDisplaySec`。`kind` 为 `narration | dialogue | silence`；`role` 为 `hook | introduction | cause | conflict | effect | resolution | legacy`。
- `aiDisclosure`：AI 插图、建筑与人物为近似创作、虚构对白及程序化配乐声明。
- `pilotApproval`：Take、镜头、实际媒体路径、实际成本、台词比对、批准人和时间。

`StudioShot.extra_fields.historyScene` 保存场景与排期关联；`project.extra_fields.historySchedule` 保存镜头时间、对白区间、音乐进入点与闪避参数。所有数据进入既有工程序列化和 Undo 历史，不另建工程容器。

## 3. MCP 接口

统一工具从 151 增至 152，studio 组从 46 增至 47，独立 Studio 编目从 56 增至 57。

### `manage_history_film`

- `status`：返回当前 Bible、排期、审计摘要、试镜批准与音乐计划。
- `upsert_bible`：校验并保存 Bible，要求 `confirmApply=true`，一次 Undo 回滚。
- `audit`：检查来源、虚构声明、人物介绍、因果顺序、钩子、时长和试镜状态。
- `build`：根据 Bible 和排期创建／更新镜头、字幕、画布节点与音乐计划；`resetProject` 可选，`confirmApply=true` 必需。
- `approve_pilot`：要求真实视频 Take、存在且可探测的输出文件、用户明确批准；对白场景还需台词文本比对达到 0.90。保存实际成本，未通过不写入批准。
- `plan`：只读生成排期，不修改工程。
- `music`：返回当前地域排期、音乐文化和近似风格声明，供 `render_regional_score` 生成真实事件与 WAV。

### `batch_render_shots`

历史项目 `requirePilotApproval=true` 时，在筛选镜头和任何本地／远程生成之前检查 `pilotApproval`。缺失返回 `PILOT_APPROVAL_REQUIRED`。`render_shot_draft` 可用于生成试镜，既有复用机制避免试镜重复扣费。普通项目行为不变。

### `manage_music_studio(action='render_regional_score')`

接受 `culture`、`scenes`、`targetDurationSec` 和可选输出路径；缺省时读取当前历史排期。使用共享 TypeScript 引擎生成真实 48kHz 双声道 WAV，返回路径、时长、峰值、声部统计及声明。音乐资产进入现有音乐库，可试听、上时间线或作为 `stitch_rough_cut` 的 BGM。

## 4. 排期与混音

- 旁白优先使用 `audioDurationSec`，否则按文本每秒 14 个字符加 0.3 秒估算，并标记 `estimated=true`。
- 对白按实际音频或文本估算，短台词至少展示 1.4 秒，默认估算上限为 5 秒。
- 每个场景计算 `startSec/endSec/speechStartSec/speechEndSec/melodyStartSec/mood/estimated`。
- 情绪留白按 0.75–1.6 倍有界缩放；剩余目标时长以静帧留白补齐并报告 `paddingSec`，缺少留白场景时添加收尾静帧。
- 对白／旁白区间输出 `duckUnder`、阈值 `0.03`、比率 `5`；旋律在言语后或留白进入。PCM 渲染在言语区间闪避伴奏，上时间线复用现有音轨。
- 输出总时长、真实生成秒数、留白时长、旋律压回时长和超预算错误，不虚构费用；实际费用仅来自试镜或真实任务。

## 5. 地域程序化音频

共享纯 TypeScript `regionalMusicEngine` 同时服务主进程 WAV 输出和 Renderer 试听：

- `jawa`：金属排钟、锣与分层节奏。
- `sunda`：拨弦与竹笛旋律。
- `minang`：排钟、吟唱式旋律和鼓点。
- 每种风格具有低频持续层、节奏层与旋律层；旋律避开言语区间。
- PCM 使用确定性振荡器、包络、声像和伪随机噪声，48kHz、双声道、限幅小于 0.95。
- 不下载音频、不引入采样、不复制原项目合成代码，明确近似风格。

音乐返回 `events[]`（时间、MIDI、时长、声部、力度、声像）和统一 WAV 编码，保证试听到的内容与导出文件一致。

## 6. 模板与桌面入口

新增第 27 个模板 `tpl_history_film_21x9`，复用 `TemplateWorkflowModal`。高级 Bible JSON 可由 Agent 或用户编辑；校验失败展示真实错误。

`HistoryFilmPanel` 展示来源与论断数量、排期、审计结果、音乐风格及试镜状态。用户可选择真实 Take、核对台词并批准；批量按钮继续使用既有渲染队列。音乐卡片调用同一 `render_regional_score`，显示试听、时长和输出路径，并可发送到时间线。

进入画布页或打开运行确认时读取最新原生快照，沿用 DC-F30 的同步守卫。

## 7. 错误处理与兼容

- `MISSING_FACT_SOURCE`、`FICTION_DISCLOSURE_REQUIRED`、`MISSING_CHARACTER_INTRODUCTION`、`CAUSALITY_ORDER_INVALID`、`DURATION_BUDGET_EXCEEDED`、`PILOT_APPROVAL_REQUIRED`、`PILOT_MEDIA_INVALID`、`PILOT_DIALOGUE_MISMATCH` 均为稳定错误码。
- Bible／build 采用现有事务和一次 Undo；失败不覆盖原工程或有效 Take。
- 未配置模型时仍可审计、排期、生成 WAV 和导出既有素材。
- 无新环境变量、无新依赖、无本机绝对路径、无模型权重或音频样本捆绑。

## 8. 验证

- 原生：来源、虚构、人物介绍、因果、60–600 秒边界、排期连续性、试镜门禁、真实媒体、台词比对和工程往返。
- TypeScript：三类地域音乐事件、言语避让、48kHz 双声道非静音 PCM、峰值、确定性和 WAV 头。
- HTTP MCP：新工具全动作、未批准零生成调用、真实 Take 批准、WAV 输出和 152 工具全覆盖。
- Electron：模板校验与构建、真实 Take 批准、试听、导出、批量门禁和 1280×800 零溢出。
- 最终：完整原生、制片、前端、类型、构建、格式、性能、HTTP MCP 与 UI 门禁。

## 9. 文档

实施计划归档到 `docs/计划/36-DirectCut-历史制片工作流与地域程序化配乐实施计划.md`；需求登记到 `docs/需求/20-DirectCut-历史制片与地域程序化配乐需求.md`；实测报告归档到 `docs/测试/87-DirectCut-历史制片工作流与地域程序化配乐验收报告.md`。

## 10. 实施加固

- `sanitize_history_bible` 不信任 Bible 输入中的批准字段，只保留与真实 Take、输出路径、用户确认、批准时间和对白分数匹配的记录；剧情变化会使批准失效。
- 长留白采用静帧镜头，补偿生成帧网格误差，保证实际镜头时长与排期对齐。
- `manage_history_film(action='music', confirmApply=true, record={...})` 校验真实 48kHz 双声道 WAV 后，将 `historyMusic` 写入工程；重新构建排期会使旧记录失效。历史面板导航后从原生快照恢复同一文件，不另存第二份 Bible。
- 正式音乐路径调用 DirectCut 自带 `MusicStudioManager.createSong`，复用引擎预设、48kHz WAV 导出与音乐库；未配置引擎时使用内置 PCM 兜底并返回 `fallbackReason`。显式指定不可用引擎时返回 `MUSIC_ENGINE_NOT_CONFIGURED`，不静默降级。该动作纳入单卡 GPU 串行锁。
- Renderer 试听直接使用主进程返回的 WAV 文件，不再用 Web Audio 重新合成一份音频。
- 历史面板具有明确的最小宽度与溢出约束，置于异步加载的最近工程列表之前，避免点击时发生布局位移。
- 工作流只新增史实元数据与审计；`transcribe_media` 负责实际转写，`synthesize_voiceover` + `apply_lip_sync` 负责 DirectCut 配音与口型预演，`studio_shots_to_timeline` 负责镜头与字幕上时间线，`stitch_rough_cut` 负责真实粗剪、字幕和 BGM 闪避入库，不建立平行实现。
