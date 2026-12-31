# DirectCut Tela 全量演示案例库验收报告

> 状态：已完成验收。对应 `DC-F29`，保持 DirectCut `2.12.0` 与 151 个统一 MCP 工具；完整 UI **68/68**。

## 1. 交付范围

- 将 Tela README 的 12 组 Visual Showcase、Ideogram 图片编辑、超分、Qwen、Plato Keys、ControlNet、显存阶梯、RefMod、局部重绘与采样器案例整理为 **31 个案例组、194 个输出变体**。
- 保留原有 9 个本地工程案例，案例库共 40 组。
- 每个变体可选择原始 MP4／PNG 成品；目录与轻量预览内置，原始文件按需下载到本机 `TelaShowcaseCache`，避免安装包膨胀。
- 成品只进入图片、视频或超分工作台：导入 Studio 素材库并显示／播放，不修改当前剪辑工程或时间线；MCP 使用现有 `case_library` 的 `source='tela'` 与 `variant_id`。

## 2. 当前门禁证据

| 门禁 | 当前实测 |
|---|---|
| SSOT | 151/151，`sha256=1719c1d6f12d`，`ssot_full_driven=true` |
| 目录单测 | 4/4：全家族与媒体路由、URL 安全、纯媒体交接、独立视频预览边界 |
| 全量源链接 | **194/194 可访问，0 失败** |
| 真实 HTTP 下载 | `TELA_SHOWCASE.http_catalog_variant_download_and_open` 通过，HTTP MCP 136/136，`called=151/151` |
| M44 图片专项 | 1/1；首页选择换装完成图，Studio 入库、选中并真实渲染，剪辑工程不变 |
| M45 视频专项 | 1/1；首页选择视频变体并真实播放，旧 Take 不混入，剪辑工程不变 |
| 完整 UI | **68/68**，349.07 秒，M44、M45 通过，`exceptions=0 consoleErrors=0` |
| 静态与发版 | SSOT 151/151；i18n `0/0`；203 个文件、1,519 个 testid `0` 冲突；`DRY-RUN OK`，381 个暂存文件，`forbidden=0` |
| DirectCut 原生 | 378/378，`SELFTEST OK` |
| DirectStudio 原生 | 85/85，`STUDIO SELFTEST OK` |
| 前端单测 | 303/303，82 suites，0 failed |
| TypeScript / build | 零错误通过；保留既有 chunk 提示 |

## 3. 目录与纯媒体交接

`apps/desktop/src/shared/telaShowcaseCatalog.ts` 统一声明案例组、标题、摘要、目标工作台和输出变体。案例 ID 与变体 ID 唯一；重复文件名自动附带父目录，避免 Plato 编码器变体互相覆盖。

`buildTelaShowcaseForStudio` 只生成媒体交接数据：文件路径、图片／视频类型、名称、提示词、案例／变体标签、目标工作台、真实规格、时长与音轨标记，不包含片段、轨道或工程替换数据。下载后使用原生 `probeMedia` 读取真实尺寸、时长、FPS 和音轨，不根据文件扩展名伪造媒体元数据。

## 4. 按需下载与安全边界

- 初始 URL 仅允许 `https://huggingface.co/datasets/sfumato-ai/tela-showcase/resolve/main/`。
- 重定向仅允许 Hugging Face 及其 `*.hf.co` 下载域，最多 5 次、单次 30 秒、单文件最大 512 MB。
- 拒绝其他主机、非 HTTPS、路径穿越和不支持的媒体扩展名。
- 下载先写临时文件，成功后原子改名；失败删除临时文件，已有非空缓存直接复用。
- 不下载 Tela 二进制或模型权重，案例媒体与 AI 引擎安装完全分离。

## 5. 界面与 MCP 闭环

- 首页和案例库的 Tela 卡片均提供输出变体下拉框，只显示媒体打开入口，不提供剪辑演出复现。
- `case_library(action='list', source='tela')` 返回完整 31 组目录；原社区目录行为保持兼容。
- `case_library(action='load', case_id, variant_id)` 下载所选输出，调用现有 `import_asset` 导入 Studio，`set_studio_ui` 选中素材，再跳转对应图片／视频工作台；不调用剪辑工程替换。
- M44 从首页选择 `sheet_02_dama_outfit_swap.png`，验证真实下载、Studio 素材入库与选中、实际图片渲染，以及剪辑工程前后完全一致。
- M45 从首页选择 `dama_w4a8.mp4`，验证真实视频加载、素材入库、独立播放器，以及已有旧镜头时不错误显示旧 Take；剪辑工程前后完全一致。
- HTTP 测试放在插件测试之后，隔离其他验收依赖；完整 136 项 HTTP MCP 已通过。

## 6. 完成闭环

- DirectCut 原生 **378/378**、DirectStudio **85/85**、前端 **303/303**、HTTP MCP **136/136**、完整 UI **68/68**（349.07 秒）全部通过。
- 全部 **194/194** 源 URL 可访问；真实变体下载、缓存、媒体探测、纯媒体交接、素材入库和工作台显示／播放均通过。
- SSOT 151/151、i18n、testid、发版干跑与文档链接通过；`forbidden=0`，无大体积成品或模型权重进入安装包。
- `DC-F29`、`samples/INDEX.md`、需求索引、测试索引和 `AGENTS.md` 已与实现同步。
