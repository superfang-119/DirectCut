# DirectCut 历史制片工作流与地域程序化配乐验收报告

> 编号：DC-F31
> 状态：全部验收通过
> 对应需求：[需求 20](../需求/20-DirectCut-历史制片与地域程序化配乐需求.md)
> 对应设计：[模块设计 34](../模块设计/34-DirectCut-历史制片工作流与地域程序化配乐架构设计.md)
> 对应计划：[计划 36](../计划/36-DirectCut-历史制片工作流与地域程序化配乐实施计划.md)

## 1. 交付范围

- 第 27 个内置模板 `tpl_history_film_21x9`，支持史实、传说和文化 Bible、来源、AI／虚构声明及 60–600 秒排期。
- `#152 manage_history_film` 的 `status | upsert_bible | audit | build | approve_pilot | plan | music`；统一编目 152 工具，`studio` 组 47 个，独立 Studio 编目 57 个。
- 真实视频 Take、实际转写和明确用户批准后才允许批量生成；非法 Bible 不改变原工程。
- 正式音乐路径使用 DirectCut `MusicStudioManager.createSong` 及既有引擎预设；无引擎时使用内置 PCM 兜底，标明实际引擎和 `fallbackReason`。
- 真实转写复用 `transcribe_media`，配音口型复用 `synthesize_voiceover` 和 `apply_lip_sync`，镜头字幕上时间线复用 `studio_shots_to_timeline`，粗剪、字幕和 BGM 闪避复用 `stitch_rough_cut`。
- `.dcut`、`.dstudio` 保存重开、音乐记录持久化、历史面板和音乐页真实试听。

## 2. 全栈门禁结果

| 门禁 | 实测结果 |
|---|---|
| DirectCut C++ 自测 | **381/381，0 failed，`SELFTEST OK`**；含历史 Bible、真实 Take、批准、`.dcut` 往返和 60 秒实际镜头时长 |
| DirectStudio 自测 | **93/93，0 failed，`STUDIO SELFTEST OK`**；含 57 工具、27 模板、音乐记录和 `.dstudio` 往返 |
| 前端单测 | **325/325，0 failed**；含 DirectCut 音乐正式调用、离线回退、拒绝静默降级、PCM 与历史模型 |
| 类型检查与构建 | `pnpm typecheck && pnpm build` 通过 |
| SSOT | `152/152` 同步，`ssot_full_driven=true`，最大工具 JSON `7981B`，通过 strict-cpp |
| 静态检查 | Studio 硬编码中文 `0`、功能 emoji `0`；`1546` 个静态 `data-testid`，冲突 `0` |
| Stdio MCP | **152 tools、5 groups、9 resources、14 aliases** 全部通过 |
| HTTP MCP | **143/143**；`called=152/152 missing=none extra=none` |
| 格式矩阵 | 色卡最大误差 `1/255`；H.264／HEVC 的 16:9、9:16 音视频起始差和时长差均 `0ms`；10-bit HLG／PQ 通过 |
| 性能 | 4K LUT `108.63 fps`、三层合成 `84.12 fps`、双槽环 `132.77 fps`、1080p 预览 `182.57 fps`、静态纹理缓存 `342.73 fps`，目标均满足 |
| M48 历史制片点击工作流 | **1/1 通过**，`exceptions=0 consoleErrors=0`，1280×800 无横向溢出 |
| 完整 UI | **71/71，0 failed**，`exceptions=0 consoleErrors=0` |

## 3. 真实业务链路证据

### 3.1 Bible、排期与工程往返

- 缺来源、缺声明、缺人物介绍、因果倒置、59／601 秒、假媒体、错误台词和缺少实际转写均能被拒绝。
- 合法 Bible 创建 3 个真实镜头，排期和实际镜头总时长均为 60 秒，误差不超过一帧。
- 长留白使用静帧，按实际镜头游标补偿生成帧网格误差；无留白场景时添加收尾静帧。
- `.dstudio` 保存重开后，历史 Bible、试镜批准、音乐记录和排期保留。
- `.dcut` 返回 `saved=true`、`has_studio=true`；重开后批准记录有效，`audit(requirePilot=true)` 为 `errorCount=0`。

### 3.2 试镜批准与防伪造

- 未批准批量请求返回 `PILOT_APPROVAL_REQUIRED`，前后任务队列均为 `count=0`。
- Bible 内直接写入 `approved=true` 不能绕过审批；只保留与真实镜头、Take、输出路径、用户确认、批准时间和对白分数相符的记录。
- 缺少实际转写返回 `PILOT_DIALOGUE_REQUIRED`，错误转写返回 `PILOT_DIALOGUE_MISMATCH`，不能用目标台词自动充当真实转写。
- 合法视频 Take 与 `We sail home` 转写匹配，记录 `actualCostUsd=0.12`；批准不重新生成试镜。
- 批准后仅进入正常未配置引擎门禁，队列为 0，不产生付费生成。
- 修改剧情场景会清除旧批准；重新构建排期会清除旧音乐记录。

### 3.3 DirectCut 转写、配音与粗剪

- `transcribe_media` 通过统一 `directStudio.callTool` 通道读取 DirectCut 转写，测试使用独立临时视频与 SRT，真实填入 `We sail home`，不修改示例源文件。
- `synthesize_voiceover(engine='sapi')` 生成真实 48kHz 语音并绑定镜头，随后 `apply_lip_sync(dryRun=true)` 完成口型预演，没有启动视频生成。
- `studio_shots_to_timeline` 返回并应用真实工程 JSON，时间线包含试镜镜头及 `We sail home` 字幕。
- `stitch_rough_cut` 使用真实视频 Take 与 WAV BGM，返回真实视频及 SRT，入库资产可解码播放。

### 3.4 DirectCut 音乐与 PCM 兜底

- 已配置引擎时，`regionalScoreRenderer` 调用 DirectCut `createSong`，传递风格、BPM、时长、48kHz、16-bit 和输出目录；结果标记 `directcut_music_studio`。
- 未配置引擎时使用 `directcut_regional_pcm`，返回明确 `fallbackReason`；显式指定不可用引擎时返回 `MUSIC_ENGINE_NOT_CONFIGURED`，不静默替换。
- 三种 `jawa | sunda | minang` 的离线结果均为真实 48kHz 双声道 PCM16 WAV，非静音、峰值小于 0.95，同输入字节一致，言语区间无旋律且留白恢复。
- 音乐生成纳入单卡 GPU 串行锁；音乐库和 Studio 音频资产记录真实输出路径和引擎名称。
- `historyMusic` 保存输出路径、实际时长、峰值、事件数、引擎和资产 ID；导航离开再返回后从原生快照恢复同一 WAV。
- 原生 WAV 校验读取 RIFF chunk，支持 `LIST` 元数据块，已修复 `fmt` 内容被重复跳过的问题；拒绝伪造路径、格式或时长元数据。

**音乐验证边界：**DirectCut `createSong` 的正式调用接口和参数路由已验证。隔离测试未配置实际音乐模型，端到端文件与试听使用内置 PCM 兜底；本报告不将离线 PCM 结果冒充在线模型音乐质量验收。

## 4. M48 实际点击覆盖

1. 打开历史模板，默认 Bible 含完整示例；非法 JSON 显示 `invalid_history_bible`，弹窗和原工程保留。
2. 合法 Bible 创建历史工程，来源、论断和 60 秒排期可见。
3. 审计显示试镜缺失；未批准批量无任务。
4. 真实视频 Take 出现在下拉框；DirectCut 转写填入实际文本，错误转写不能批准，正确转写批准成功。
5. DirectCut 配音与口型预演成功；批准后的批量请求只进入正常未配置引擎门禁，无生成任务。
6. 生成真实 60 秒 WAV 并播放；音乐库、资产库与剪辑时间线均可使用。
7. 生成带 BGM 和字幕的真实粗剪，镜头与字幕进入剪辑时间线。
8. 返回主页后音乐记录和“在音乐页打开”仍存在；音乐页生成 2 秒 WAV 并正确解码。
9. `exceptions=0 consoleErrors=0`；面板最小宽度、溢出和最近工程异步布局位移均有回归约束。

## 5. 主要修复与兼容说明

- 统一原生扩展字段与 Renderer 的读取方式：C++ 保存于 `extra_fields`，JSON 平铺，模型同时兼容平铺与可选容器，不复制第二份 Bible。
- 试镜批准和音乐记录都使用现有事务；失败不覆盖原工程或有效 Take。
- 历史面板置于异步最近工程列表之前，并增加最小宽度与文本换行约束，避免真实点击落在视口之外。
- 转写使用统一 DirectCut IPC 通道，不放宽桌面权限白名单。
- 原生插件被已打开桌面窗口占用时按 NTFS 热改名构建，不强杀用户窗口。
- 测试媒体在隔离 Electron 退出后清理，避免视频解码器占用导致误报。

## 6. 最终结论与清理

- 完整 UI **71/71，0 failed**，`exceptions=0 consoleErrors=0`；M48 历史制片也在该完整套件内通过。
- 原生 CLI 与唯一 Node-API 插件均完成构建；被占用的插件使用 NTFS 热改名，没有关闭用户桌面窗口。
- 临时视频、SRT、诊断 WAV 和隔离音乐库均已清理；测试进程已回收。
- [需求 20](../需求/20-DirectCut-历史制片与地域程序化配乐需求.md)、[需求 17](../需求/17-DirectCut-待开发功能与竞品差距需求清单.md)、[计划 36](../计划/36-DirectCut-历史制片工作流与地域程序化配乐实施计划.md)、[模块设计 34](../模块设计/34-DirectCut-历史制片工作流与地域程序化配乐架构设计.md) 及各 `INDEX.md` 已同步。
- 所有工作保留在当前工作区，未创建提交或推送。
