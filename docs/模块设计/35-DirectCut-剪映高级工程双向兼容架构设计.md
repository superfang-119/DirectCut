# DirectCut 剪映高级工程双向兼容架构设计（DC-F32）

> 状态：L0 明文结构往返与 L1 官方组件解密读取已验收；L2 配对引擎无头导出与 L3 原生 App 回读保持独立待验。

## 1. 范围与原则

本设计把 DC-F26 的单向明文导入扩展为双向兼容层，覆盖真实样本、原生高级映射、原文保留、原子导出、桌面交付和隔离解密。核心约束：

- `cc` 与 `lv` 的效果、资源、版本和验收结果分开，不交叉复用 ID。
- 当前 DirectCut 工程值优先，原始 JSON 只补充未映射字段。
- 源草稿只读；导出只创建新目录；失败不能留下看似成功的产物。
- 近似、未验证和有意降级进入机器可读报告，不冒称无损或 App 已回读。
- 不捆绑 `videoeditor.dll`、剪映／CapCut 应用、专有素材或模型权重。

主要实现：`native/core/src/capcut_import.cpp`、`capcut_export.cpp`、`capcut_crypto.cpp`、`capcut_common.cpp`、`capcut_effect_registry.cpp`。

## 2. 真实样本与证据分层

`samples/cases/capcut/` 是唯一兼容样本目录：

- `manifest.json` 记录固定 commit、MIT 许可、原文件与脱敏后 SHA-256、字节数、App 与草稿版本、依赖和 provenance。
- 真实公开样本覆盖 CapCut 8.2–8.7、剪映 5.5 与 9.0；正文、嵌套主时间线、侧车和公开密文分别保存。
- 密文使用 `.txt`，防止被普通 JSON 测试误解析；不把密文与 `draft_info.json` 当等价样本。
- `CAPABILITY_MATRIX.md` 区分 `native / approximate / preserved / unsupported / unverified`，并区分第三方能力声明、DirectCut 静态判断和真实运行证据。
- 合成数据只用于 DirectCut 边界逻辑，不冒充 App 落盘证据。

## 3. 导入管线

### 3.1 来源选择

目录候选按以下顺序，每个候选先尝试明文，再按模式尝试解密：

1. `Timelines/project.json` 的 `main_timeline_id` 对应嵌套 `draft_content.json`；
2. 根 `draft_content.json`；
3. 根 `draft_info.json`。

直接给定文件时只处理该文件。默认 `plaintext_only` 沿用原明文逻辑且零适配器探测；`auto` 允许失败后继续候选；`require` 在必须解密而失败时返回明确错误。

`candidateAttempts` 记录候选、真实明文解析错误、解密结果和最终选择。回退到较低优先级明文时，之前失败的解密尝试会生成 warning 并计入降级。

### 3.2 材料与媒体解析

- 材料以 `(kind,id)` 建索引，`extra_material_refs` 只按 ID 解析，不依赖槽位。
- `draft_meta_info.json` 的 `draft_materials[].value[]` 跨组建 `id/file_Path` 索引；分组 `type` 不解释成媒体类型。
- 路径按有效原路径、`local_material_id` 重链、路径匹配回退处理；草稿占位符相对原草稿根展开。
- 主文档和侧车均可独立明文／解密，解密侧车失败不会伪造素材注册。

### 3.3 映射注册表

`capcut_effect_registry` 使用 `variant/category/effect_id/resource_id/target_kind/status/evidence_fixture` 精确匹配。启用项仅有真实证据的 VHS、Vintage 和文本 Fade，状态均为 approximate。宽泛类别保持 unsupported，具体 ID 单独标 approximate。

## 4. 来源包与路径隐私

`project.extra_fields.capcutSource` 保存：

- `schemaVersion/variant/appVersion/draftVersion/draftNewVersion`；
- 原始 `sourceFile/draftRoot/sourceFileName` 和主时间线 `document`；
- 可选 `metaInfo`；
- `importedSegmentIds/importedSegmentSources`，用于区分已导入后删除与原本未导入需保留的片段；
- `pathMap`；
- 加密来源的 `wasEncrypted/decryptedFiles/cryptoStatus/encryption`。

`clip`、`MediaAsset` 和 `CaptionTrack` 分别保存 segment、track、material、caption 的源身份，空 ID 片段使用 source pointer 关联。

### 路径令牌

已知本机绝对 `path/*_path` 字段替换为 `$dc_capcut_path:N`。`pathMap` 的每个 location 记录：

- `target=document|metaInfo`；
- RFC 6901 `pointer` 和可选双重 JSON `innerPointer`；
- 每位置独立 `assetId`，token 级 ID 仅作兼容回退；
- `relativePath/originalFileName`，不保存原绝对路径。

恢复顺序为当前资产路径、原始明文指针、相对路径、空路径加 warning。加密源不从磁盘密文强行当明文读取。输出前再次扫描，禁止 `$dc_capcut_path:` 或私有来源包泄漏到目标草稿。

## 5. 原生模型映射

### 5.1 视频、转场、蒙版与音频

- 静态 alpha 使用单点 opacity 轨道；真实 ScaleX/Y 和 KFTypeAlpha 使用公共关键帧，Bezier 句柄在源微秒／值差与 DirectCut 归一化坐标间转换。
- 重复属性组采用首个有效组生效、后续明确告警；极端值、重复时间和非法曲线不产生 NaN。
- 真实 cc Dissolve 从源前段引用转换为后段 `transition_in`；导出再写回前段。
- 真实 Circle `common_mask` 映射 `ClipMaskItem`；非零中心保持近似并诊断，蒙版几何关键帧不猜。
- `audio_fades` 映射 fade 时长；`volume=0` 使用 -91 dB 静音语义。
- VHS／Vintage 只在目标作用域明确时映射到 `fx_stack`，记录去重、时间外推和近似原因。

速度曲线的 x 域存在公开实现冲突，保持 `unverified`；新增 DirectCut ramp 导出时明确降级为常量速度，不能用旧曲线冒充当前 ramp。

### 5.2 每条字幕与 UTF-16 range

`CaptionOverride` 增加可选 `style`、`style_ranges` 和 `extra_fields`。range 支持 UTF-16 `start/end`、颜色、字重、字号倍率和可选字体族。全局 CaptionStyle 与逐条样式共用同一 JSON 转换。

`ResolvedCaptionCue` 携带活动样式与 ranges，两个原生字幕叠加入口使用同一数据。DirectWrite 先应用 ranges，再应用显式逐词样式，确保逐词编辑优先。含 ranges 的主行不经过会插入换行的语义换行函数，避免偏移漂移；双语追加行不移动原 range。

缓存键覆盖每条样式、ranges、逐词位置、optional 存在性、阴影、双语比例和有效译文。中文+emoji 有真实 RGBA 像素验证，但仍标为合成逻辑证据。

字幕编辑保持：retime 不改 range；文本替换清除失效 range；split 按 UTF-16 切分；merge 偏移并尽量保留不同基础样式，不可表示属性进入 `styleWarnings`。

## 6. 原子导出与合并规则

`export_capcut_project(Project, options)` 执行：

1. 校验输出目录、目标 variant 和来源冲突；导入工程禁止未经映射的跨 variant 转换。
2. 克隆来源 document/metaInfo，或按显式 `cc/lv` 创建最小草稿。
3. 按源身份写回当前媒体、时间、固定速度、音量、变换、字幕与高级字段。
4. 保留原生不支持片段和未知轨道；已导入后删除的片段不写出；共享材料按需克隆，避免污染保留段。
5. 更新 `draft_materials[type=0]` 注册与 `local_material_id`，保留允许存在的未引用旧条目。
6. 恢复路径，写主 JSON、侧车和 `capcut-export-report.json`。
7. 可选 `verify_roundtrip` 在 staging 内重导入并比较规范化语义。
8. 全部通过后同卷原子改名到目标新目录；任何失败清理 staging。

高级同步覆盖公共关键帧、转场、圆形蒙版、音频淡化、效果／滤镜和文字动画。`advancedSync.counts` 从最终文档或明确的 emitted 范围计算；`intentionalUnverifiedDegradations` 记录 Line 回退、跳点、clamp、作用域外推、跳过效果和 stale 引用清理。`losslessAdvanced` 不由 warning 名称推断，而由这些显式记录决定。

回读比较不仅检查计数，还检查文本 range、Bezier、转场归属、蒙版、淡化、速度材料、效果强度与目标、素材字段和注册信息。失败时 `result.report` 保留完整 comparison 与 importReport。

## 7. 加密隔离适配

`capcut_crypto` 只运行官方 MIT `jy-draftc.exe`，不在宿主进程加载 `videoeditor.dll`。

安全边界：

- `CreateProcessW` 独立参数 quoting，无 shell、无窗口，cwd 为 engineDir；
- `STARTUPINFOEXW + PROC_THREAD_ATTRIBUTE_HANDLE_LIST` 只继承 stdin/stdout/stderr；
- stdout/stderr 写临时日志，输入接 `NUL`；
- 子进程先挂起，加入 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job Object 后恢复，覆盖孙进程；
- 超时、等待失败和分配失败均终止并回收进程树；
- 每次全新临时目录，RAII 清理并同时验证路径不存在和无错误码；
- 日志与异常文本严格清洗为合法 UTF-8，读取上限 64 MiB；
- `adapterPath`、`engineDir` 支持显式参数和 `DIRECTCUT_JY_DRAFTC`、`DIRECTCUT_JY_ENGINE_DIR`，默认扫描仅限 `%LOCALAPPDATA%` 两个应用的直接版本目录。

`-dc` 对明文或垃圾可能直通，因此输出仍须是 JSON 对象，并满足草稿 `tracks/materials` 结构。`-ec` 回环比较规范化 JSON，不比较随机 IV 密文哈希。

分层状态：

| 层级 | 含义 | 当前状态 |
|---|---|---|
| L0 | 明文源读取与 DirectCut 结构往返 | 已验收 |
| L1 | 官方组件真实解密与语义回环 | 剪映 5.9、CapCut 5.7.1 已验收 |
| L2 | 配对版本引擎无头导出 | `unpaired`，需 11.5/11.6 配套环境 |
| L3 | 原生 App 打开、另存与导出 | `unverified`，未启动 GUI |

## 8. MCP 与桌面契约

工具总数保持 152：

- `open_project` 新增可选 `encryptedDraft={mode,engineDir,adapterPath,timeoutMs}`；未传时默认 `plaintext_only`。
- `export` 新增 `format="capcut_draft"` 与 `target_variant="cc|lv"`；`output_path` 为新目录；默认执行结构回读。
- 字幕查询输出每条 `style/styleRanges/extra_fields` 和 CaptionTrack `capcutSegments`，既有 `at/text/end/words` 不变。

桌面：

- `openCapCutDraft` 传入 auto 和解析后的 adapterPath，明文不启动子进程。
- 导入报告按 feature 分组，支持媒体与字幕精确定位；其他 modal 打开时报告暂缓挂载，避免 Esc 连关。
- 交付页支持 variant 锁定、无来源默认 cc、caption-only、目标存在阻断、重复提交锁、真实失败恢复和目录打开。
- `nativeReadback=unverified` 直接展示，不把结构成功描述为 App 成功。

## 9. 最终正确性加固

最终跨模块评审后补充了以下约束：

- 字幕 merge 生成非重叠区间，模型有效样式与导出一致；普通 `set_captions` 与 replace 共用 `caption_override_from_json/to_json`，文本实际变化时清除旧 range。
- 主 `path` 才继承材料 assetId，非主路径按自身原值或稳定身份恢复；来源主文档和 meta 记录 SHA-256，变更后禁止旧 JSON Pointer 直取。
- 新媒体 clip 必须绑定现有 video/audio/image 资产；缺失资产、类型不匹配和 Solid/Shape/Text/Transition 在 staging 前拒绝。
- 导出 meta 在路径恢复后覆写 `draft_fold_path/draft_root_path/draft_name`，并生成新 `draft_id`；`Timelines/project.json` 优先使用 `timelinesProjectSnapshot`，未导出的其他时间线明确列出。
- 相对与占位符资源按原草稿根展开；嵌套布局、源轨道映射和各轨 `(start,id)` 排序在回读前统一。
- Renderer `ProjectSyncCoordinator` 与主进程 `ProjectSyncGate` 仅在真实成功后完成序号，失败传播并阻止导出；打开新工程只等待队列落定，不被旧失败阻断。
- 同源 CapCut tab 使用 `reportOnly` 或缓存报告，不重复执行正式 `open_project`，React 与原生编辑和播放头保持一致。

## 10. 验收与未决项

自动化覆盖真实 fixtures、原生模型、DirectWrite 像素、原子目录、HTTP MCP、真实 Electron 和双引擎解密。发布扫描额外禁止 `videoeditor.dll`，MIT 适配器及许可通过白名单打包。

后续独立工作项：配对 11.5/11.6 引擎的 L2 无头导出、对应 App 的 L3 回读、速度曲线与蒙版几何关键帧采样、专有滤镜／花字／气泡资源验证，以及中文+emoji 的 App 原生 range 样本。
