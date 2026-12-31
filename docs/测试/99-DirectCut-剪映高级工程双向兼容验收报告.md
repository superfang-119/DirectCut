# DirectCut 剪映高级工程双向兼容验收报告（DC-F32）

> 状态：L0 明文双向结构兼容与 L1 双引擎真实解密已通过；L2 配对引擎无头导出与 L3 原生 App 回读待专项。对应 [计划 48](../计划/48-DirectCut-剪映高级工程双向兼容实施计划.md) 与 [模块设计 35](../模块设计/35-DirectCut-剪映高级工程双向兼容架构设计.md)。

## 1. 交付范围

本轮完成：

- 10 组真实公开草稿、17 个登记文件的来源与哈希矩阵，另附公开密文和加密侧车。
- 主时间线与明文回退、素材注册、路径占位符、来源包和逐位置路径恢复。
- 透明度、ScaleX/Y／Alpha 关键帧、cc Dissolve、Circle 蒙版、音频淡化、VHS／Vintage／文本 Fade 的证据受限映射。
- 每条字幕独立样式、UTF-16 range、DirectWrite 真实像素、缓存与字幕编辑保持。
- `export(format="capcut_draft")` 原子目录、素材注册、当前编辑反向同步和严格结构回读。
- 桌面分组导入报告、精确定位、variant 选择、caption-only 导出、失败恢复与重导入。
- `open_project(encryptedDraft=...)` 隔离解密，剪映 5.9 和 CapCut 5.7.1 双引擎真实回环。

未提升为完成的能力：速度曲线编码、蒙版几何关键帧、专有滤镜／花字／气泡、中文+emoji 的 App 原生 range 样本、L2 无头导出和 L3 GUI App 回读。

## 2. 真实样本与许可

`samples/cases/capcut/` 现有 19 个文件、414,872 B。主 fixtures 来自 3 个 MIT 仓库的固定 commit；能力分析另参考 Apache-2.0 与 MIT 源码。每个文件记录来源、许可、版本、依赖、脱敏后 SHA-256 和验证状态。

真实密文来自 `renezander030/capcut-cli@ebc75380d193f3ba81338134c3327b2c086e3b2b`：主文档 2,984 B，加密侧车 3,364 B。测试后的源哈希与目录集合均未改变。

官方 `jy-draftc` 来自 `wenshui330/jy-draftc` 的 `v11.6.0.14552-26101320` 发布：

- zip 310,841 B，SHA-256 `f9dd7a6dd27541dce4ba78b8d8eb93db599346f2fe8736723284d4261e543dff`。
- 适配器 625,152 B，SHA-256 `3f60a95c30977b7deb10e0c282d8e4e9669318380c469be9055dd9282f0bac7e`。
- MIT LICENSE、来源与 SHA256SUMS 随包；`videoeditor.dll` 不进入仓库或安装包。

## 3. 最终门禁结果

| 门禁 | 实测结果 |
|---|---|
| DirectCut 原生 | **482 passed / 2 failed**；全部 `CAPCUT_*` 通过。剩余为既有 `WAVE7.CHATTERBOX...` 与间歇 `MERGE_P2.all_14_a2_aliases_deprecation`，详见第 8 节 |
| DirectStudio 原生 | **95/95**，`STUDIO SELFTEST OK` |
| 前端单测 | **392/392**，0 failed |
| TypeScript / build | 零错误通过；addon 与 CLI Release 构建成功 |
| SSOT | **152/152**，`ssot_full_driven=true`；Stdio `152 tools, 5 groups, 9 resources, 14 aliases` |
| HTTP MCP（每套引擎） | **149/149**，`MCP SELFTEST OK`，`called=152/152 missing=none`；包含静态与真实加密用例 |
| 标准 HTTP（无引擎变量） | **145/145**；真实加密用例明确未注册，不冒充通过 |
| UI 专项 | `--capcut-compat-only` **1/1**，`errors=[0,0]`；M42 **1/1** |
| 完整 UI | **69/71**，412.70 秒；新增 CapCut 相关检查通过，`exceptions=0 consoleErrors=0`。M33／M34 为既有宿主剪贴板为空问题，两个独立专项亦复现同样失败 |
| i18n / testid | 0 硬编码中文、0 功能 emoji；testid 0 冲突 |
| 发布 | `DRY-RUN OK (v2.12.0)`，`forbidden=0`；`videoeditor.dll` 负向注入可被禁止规则拦截 |

## 4. 原生与渲染验证

### 4.1 导入、来源与路径

- CapCut 8.7 嵌套主时间线优先于根文档；剪映 9.0 明文 `draft_info.json` 可回退。
- 来源包、源 ID、空 ID source pointer、metaInfo 和 pathMap 经 `.room/.dcut` 往返保持。
- 字体、节拍和双重 JSON 内部路径均做令牌化；共享路径按 location 绑定独立资产。
- `volume=0` 不再错用 0 dB；`common_mask/common_masks/audio_fades` 不再静默漏检。

### 4.2 高级映射

- 真实缩放关键帧保留本地时间、值和 Bezier 句柄；重复组、非法点和极端值有确定性处理。
- cc Dissolve 只写后段 `transition_in`，导出按当前接缝写回前段；原本未映射转场不因闭合缝隙而静默激活。
- Circle 几何、audio fade、VHS/Vintage 强度和目标作用域可往返；共享材料克隆不污染保留段。
- 非零蒙版中心、DirectCut ramp、时间外推、Line 回退和未注册效果均进入显式 degradation；原文保留本身不误判当前模型有损。

### 4.3 字幕 range

- 真实英文样本得到 `[0,13)/[13,21)/[21,25)` 白／紫／白 3 段；`font_size=15` 在模型中保留。
- 中文+emoji 合成逻辑用例中，range 着色真实产生 `red=859 / uniformRed=0 / diff=1416`；逐词绿色覆盖 range 的一部分。
- 缓存位置、optional、阴影、双语译文和比例均经真实帧差验证；无样式旧工程路径不变。
- retime/update/find_replace/split/merge 与 Undo/dry-run 均通过；纯字幕和尾部字幕定位同时核对 React 与原生播放头。
- 绝对字号仍受原生渲染器既有最小 20px 限制，描边相对单位、Fade 时序和视觉等价均为 approximate。

## 5. 双向导出验证

`CAPCUT_EXPORT_V1` 13/13、`CAPCUT_EXPORT_V2` 14/14、`CAPCUT_EXPORT_V3` 11/11，覆盖：

- 当前媒体、文本、素材注册、删除与保留、空路径、共享材料和 variant 冲突。
- 公共关键帧与 Bezier 反算、Dissolve 接缝、Circle、fade 和曲线降级。
- 效果／滤镜删除、创建、克隆、去重、禁用、强度近似与文本动画。
- 输出目录必需文件齐全（根来源为主 JSON＋`draft_meta_info.json`＋报告；嵌套来源保留 `Timelines/project.json` 与 `Timelines/<id>/draft_content.json`），不再硬编码“恰好 3 个条目”；断言无 `$dc_capcut_path:*`、无占位符残留、无 staging／`.tmp` 残留、保留引用可解析，且 `draft_fold_path` 指向目标、`draft_id` 与源不同。
- 回读失败时目标不生成，完整 comparison 和 importReport 保留。

HTTP 实测执行导入→修改→导出→重复目录拒绝→variant 冲突拒绝→重导入，源 SHA-256 不变。

## 6. 加密与桌面验证

### 6.1 L1 双引擎真实解密

`CAPCUT_CRYPTO_V1` 在剪映 5.9 和 CapCut 5.7.1 均为 **16/16**：

- 公开密文得到合法 tracks/materials；嵌套加密主时间线优先于内容不同的旧根明文。
- 真实加密侧车解密后 7 组 `draft_materials` 完整恢复。
- `-ec` 两次产生不同密文 SHA-256，`-dc` 后规范化 JSON 相等，符合随机 IV 语义。
- 明文不启动适配器；错误目录、超时、非 JSON、覆盖冲突、缺入口和非法 mode 均返回结构化错误。
- 非法 UTF-8 日志可安全替换为 U+FFFD，报告与 MCP `.dump()` 不抛异常；输出上限 64 MiB。
- Job Object 超时杀进程树、句柄白名单与临时目录清理通过；源文件哈希不变。

### 6.2 桌面闭环

- 导入报告展示分组 warning、缺失素材和原文保留；媒体、尾部字幕与纯字幕定位准确。
- 常规 modal 叠加时报告暂缓挂载，一次 Esc 只关闭顶层；数据不丢。
- `lv` 来源切到无来源工程后 variant 重置 cc；手动选择不被后续编辑反复重置。
- 真实目录取消、普通文件父路径失败、目标已存在阻断、重复提交和失败恢复均通过。
- caption-only 经真实 UI 点击导出，`clipCount=0/captionCount=1`，随后重导入保留文本与 range。

## 7. 完整 UI 与最终评审

完整 `pnpm test:ui` 实测 **69/71**：

- UI.01–23 与 M01–48 中，M42 剪映导入、字幕、画布、交付、历史工作流和 `UI.11` 均通过，`exceptions=0 consoleErrors=0`。
- M33 文本粘贴和 M34 系统位图粘贴失败，分别表现为 `paste=false native=false/true` 与 `READY:0x0`。
- 随后分别运行 `--prompt-input-only` 与 `--canvas-image-paste-only`，均复现同一宿主剪贴板为空问题，说明不是 CapCut 新功能路径引入的失败；未修改无关剪贴板代码。

最终跨模块评审结论为 **Ready to merge: Yes**。此前发现的 8 个 Important 与后续 I-1/I-2 均已修复并复验，包括字幕 range 合成、非主路径、源哈希变化、素材绑定、目标目录身份、嵌套与占位符资源、同步失败和同源源码重开。最新结果：原生 482/2（仅既有 WAVE7 与间歇 MERGE_P2）、前端 392/392、HTTP 149/149（called=152/152）、剪映 UI 专项 1/1；完整 UI 69/71，仅 M33/M34 为既有宿主剪贴板为空问题。逐项 RED/GREEN 见 `.superpowers/sdd/task-11-report.md` 与 `.superpowers/sdd/task-12-report.md`；L2/L3 保持 unpaired/unverified 待独立门禁。

## 8. 最终评审修复补充

最终跨模块评审还验证了以下数据正确性：

- 字幕 merge 按区间合成非重叠 range，模型有效样式与导出一致；普通 `set_captions` 及 replace 往返保留合法样式，文本变化清除旧 range。
- 非主 `reverse_path/preview_path/media_path` 不再错误绑定主媒体；源文件哈希变化会阻止旧指针恢复，路径兜底必须匹配外层或稳定材料身份。
- 缺失／悬空资产与不支持 ClipKind 在 staging 前返回可操作错误，不再绑定桶内首个材料；交付 preflight 同步提示。
- 导出 `draft_fold_path/draft_root_path/draft_name` 指向目标，`draft_id` 新建；嵌套 `Timelines/project.json` 使用导入快照，其他时间线明确列出为未导出。
- 相对与占位符资源按原草稿根展开，缺失文件有结构化 warning；各轨 segments 按开始时间和 ID 排序。
- Renderer→Native 同步只在真实成功后完成序号；失败会阻止导出并显示错误。同源 tab 重开只重发报告，不再重复替换原生模型。
- HTTP、桌面 IPC、Studio bridge 的 `open_project` 均在队列落定后执行且不被旧同步失败阻断；pristine 良性跳过在队列内判定。

## 9. 独立既有问题与边界

- `WAVE7.CHATTERBOX_KV_CACHE_AND_BPE_AUTOREGRESSIVE` 持续为 `real_tok=0`，属于本轮前已存在失败。
- `MERGE_P2.all_14_a2_aliases_deprecation` 在外部常驻 MCP 共享 `StudioWorkspace` 时偶发 `no rendered takes available in storyboard`；隔离缓存的对应轮次通过。未修改无关模块，也未强杀用户进程。
- 标准共享缓存偶见其他非 CapCut 波动，均单独记录，未计入本轮通过项。

L2 需要与工具配对的 11.5/11.6 完整引擎目录；L3 需要启动对应版本 GUI App，验证打开、另存、原生导出及关键帧／蒙版／透明度／速度的实际表现。在这些证据完成前，`nativeReadback` 保持 `unverified`。
