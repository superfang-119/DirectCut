# DirectCut 视频人物替换工作台验收报告

> 状态：已完成验收。对应 `DC-F28`，保持 DirectCut `2.12.0` 与 151 个统一 MCP 工具；完整 UI **66/66**，真实 Tela 0.6.1 换角通过。

## 1. 交付范围

- 视频页新增 `mode-video-swap` 独立“人物替换”Tab。
- 使用 Tela Viggle-Remake Swap：源视频＋目标人物参考图，保留动作、场景光影和源音轨。
- 支持 `auto/nvfp4/nvfp4a8/int8/int4/w4a8` 量化、默认不钉帧（可选 `--pins`）和 `0.15–0.85 MP` 像素预算。
- 复用 `add_shot → bind_shot_refs → render_shot_draft(async)`，完成任务进入预览、视频库、素材页、SQLite 历史和时间线流程。
- 模型未配置或缺失时提供明确状态和模型管理入口。

## 2. 当前门禁证据

| 门禁 | 当前实测 |
|---|---|
| SSOT | 151/151，`sha256=323a44fef5de`，`ssot_full_driven=true` |
| DirectCut 原生 | 378/378，`SELFTEST OK` |
| DirectStudio 原生 | 85/85；新增 `engines.h3_nested_text_encoder_resolution` |
| 前端单测 | 299/299，81 suites，0 failed |
| TypeScript / build | 零错误通过；保留既有 chunk 提示 |
| Stdio MCP | 151 tools、5 groups、9 resources、14 aliases |
| 完整 HTTP MCP | 138/138，`called=151/151 missing=none` |
| 视频专项 CDP | 1/1；四个 Tab、真实换角镜头创建、参数和未配置引擎门禁通过 |
| 完整 UI | **66/66**，340.46 秒，M37 人物替换与全部既有工作台通过，`exceptions=0 consoleErrors=0` |
| Tela 0.6.1 真机 | 换角输出 839,985 B、480×832、12.81 秒；预览、历史与恢复通过；抽帧确认源街景保留、目标人物正确替换 |
| 静态与发版 | i18n `0/0`；203 个文件、1,517 个 testid `0` 冲突；`DRY-RUN OK`，`forbidden=0` |

## 3. 测试先行与界面闭环

新增前端测试首先因 `viggle_swap` 被回退为 `t2va` 而失败；视频 CDP 专项首先因 `mode-video-swap` 不存在而失败。实现后：

- 表单强制要求源视频和目标人物图，换角模式固定使用 `viggle_swap` 引擎。
- 普通创作、人物替换、视频库和历史记录四个 Tab 均可访问。
- 真实点击导入源视频与目标人物图，创建镜头后核对模式、引擎、量化、锚点、像素预算和引用 ID。
- 未配置 Tela 的隔离实例返回 `ENGINE_NOT_CONFIGURED`，不会伪造完成结果。
- 历史模型保存换角表单与引擎，恢复时返回人物替换 Tab。
- HTTP 新增 `VIDEO_SWAP_V1.http_source_character_payload_and_engine_gate`，真实 MCP 校验通过。

## 4. 嵌套模型目录兼容性修复

真机首轮同时暴露普通 H3 与 Viggle 文本编码器缺失：模型实际位于 `text_encoders/H3/` 等嵌套目录，编译参数没有传递已登记编码器。

新增原生失败断言后实现：

- 普通 H3 渲染优先解析 NVFP4 AWQ 编码器并传递 `text=nvfp4`。
- Viggle 优先解析 INT8 编码器并传递 `text=int8`。
- 同时支持 `registeredFiles` 与 `text_encoders/H3` 目录解析，保留 Plato 小编码器覆盖路径。
- `engines.h3_nested_text_encoder_resolution` 已从 `pi=0、vg=0` 失败转为通过，DirectStudio 85/85 通过。

真机输出、预览和历史恢复已通过：普通视频 1,403,221 B，人物替换 839,985 B、480×832、39 帧、24 fps、12.81 秒，SQLite 重启后保留两条记录。

## 5. 默认锚点与画面复核

首次成功生成后抽帧发现，虽然人物正确，但默认 `pins=12` 把绿幕人物参考图钉入输出，源街景被绿幕替换。上游 `--pins` 语义是按原始参考图顺序将整张图钉到指定输出帧，因此人物替换 Tab 改为默认留空，用户明确需要时才设置锚点。

改为默认不钉帧后重新生成并抽帧复核：源街景、自然光影和手持动作得到保留，目标人物发型与服装正确进入原视频，绿幕背景不再出现。真实换角输出为 839,985 B，耗时 12.81 秒；预览、SQLite 历史类型、引擎字段及恢复回独立 Tab 均通过。

## 6. Tela Skill 与 DirectCut 的配合边界

上游 Tela Skill 是 CLI 参数与任务 playbook，适用于外部 Agent 获取模型知识。DirectCut MCP 负责工程状态和任务闭环：`doctor` 对应 `manage_engine`，`render` 对应生成与渲染工具，`serve` 对应模型驻留，`pull` 对应模型下载管理。直接 CLI 生成的文件需通过 `import_asset` 入库；通过 MCP 生成则自动进入工程、历史和后续时间线流程。
