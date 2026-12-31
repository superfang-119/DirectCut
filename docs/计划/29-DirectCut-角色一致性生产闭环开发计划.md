# DirectCut 角色一致性生产闭环开发计划

> 状态：已完成验收。对应需求 `DC-F22`，承接 `DC-F20` 的剧本与角色资产基础。

## 1. 目标与边界

把角色一致性从“提示词与参考图注入”推进到可核查的生产闭环：批准的母版与派生参考、逐镜角色绑定、真实人脸／服装／声音检查、可解释的候选选择和有界修复。

本轮保持 **151 个 MCP 工具**、**26 套内置模板**与既有工程格式，复用 `manage_series_bible`、`manage_consistency_lock`、`manage_takes`、`bind_shot_refs` 和多语言配音路径，不新增平行角色数据模型。

参考图库 `anhao/ai-pose-gallery-zh` 仅完成线上协议调研，尚未实现 `manage_reference_gallery`。后续接入需按需调用 Remote MCP，默认 SFW，保留来源与许可信息，设置缓存策略，并对中文检索结果进行本地校验和空结果兜底；Depth 只在 ComfyUI 能力核实后接入，不假设 Tela 已支持。

## 2. 数据契约与参考生命周期

- Series Bible 角色保存 `masterImagePath`、`masterApproved`、`referenceSetRevision`、`referenceAssets`、`identityPrompt`、`wardrobePrompt` 与参考文件 SHA-256。
- 正面、三分之四、背面、中性表情 inset 按角色／视角／服装幂等挂载；母版变化递增 revision 并标记派生引用过期。
- 提示词中的身份描述与定妆中性背景要求分离，避免背景词污染后续镜头。
- 缺少批准母版、参考视图或文件校验不满足时，拒绝把参考集标记为已批准。
- 四视图生成与参考绑定沿用现有 MCP 和 UI，不把外部图库计数当作已导入的本地资产。

## 3. 逐镜绑定与生成编译

解析优先级固定为：

1. 镜头 `characterBindings`；
2. 镜头显式角色 refs；
3. 旧全局角色锁回退，并返回 `legacyFallback=true`。

`manage_consistency_lock(preview)` 返回 `resolvedBindings`、`referenceBudget` 与回退状态。图片参考最多四张，超限返回 `reference_budget_exceeded`，不能静默丢弃角色参考。

`Character` 与 `RefMod` 可以各自产生一次真实 `--refmod`，相同路径去重；语音路由按显式配置优先，其次读取角色 `voiceProfile`，返回实际 `speakerRefAudio` 与来源。

## 4. 真实身份与外观检查

- YuNet 输出五点人脸 landmarks；SFace 使用官方 112×112 对齐与 0–255 BGR 输入，输出身份嵌入相似度。
- 声纹模型使用 CAM++ ONNX，通过项目现有 ONNX Runtime 执行 80 维 Kaldi 风格 Fbank 与全局均值归一化；不依赖不兼容的旧 sherpa 模型 API。
- CLIP 对全身区域计算服装相似度，与人脸身份分数分别报告。
- 身份审计按镜头与 Take 内容指纹缓存，旧结果不得回写新镜头、新 Take 或新参考 revision。
- 多人场景报告逐帧角色分配、覆盖率、歧义和 `not_observable`；无身份参考或纯音频时不进行无意义视频抽帧。
- 排分器返回 `consistencySource`，缺失可观测证据时不得把身份项伪装为通过。

## 5. 有界修复与人工控制

- `manage_takes(review_memory)` 默认 dry-run，按缺陷生成参考、服装、声纹或人工复核策略。
- `applyRepair=true` 恢复原参考与 active Take 后重试，`maxAttempts=2`；第三次返回 `retry_budget_exhausted`。
- 修复使用递归锁保护，不能在原生引擎内死锁；失败保留原资产与原始候选。
- 画布提供逐镜解析预览、身份检查、修复预览和执行修复入口，显示参考 revision、预算、身份／服装／声纹结果。
- 自动验收不主动执行真实 Tela 修复渲染；付费或耗时生成需另行明确确认。

## 6. 实施位置

| 层级 | 主要位置 | 责任 |
|---|---|---|
| 角色资产 | `native/studio/src/studio_series_bible.cpp` | 参考集、批准、revision、过期与文件哈希 |
| 逐镜解析 | `native/studio/src/studio_character_consistency.cpp` | 绑定优先级、预算、回退状态 |
| 生成编译 | `native/studio/src/prompt_compiler.cpp` | `Character`／`RefMod` 的 `--refmod` 去重输出 |
| 身份推理 | `native/ai/src/onnx_runtime_runner.cpp` | SFace、CAM++ 与 CLIP 本地推理 |
| 审计排分 | `native/studio/src/character_identity_audit.cpp`、`take_ranker.cpp` | 可观测性、身份／服装／声纹与修复计划 |
| MCP 编排 | `native/studio_mcp/src/studio_mcp_engine.cpp`、`studio_mcp_features.cpp` | 快照防回写、有界修复与音色路由 |
| 桌面 | `SeriesCharacterLockEditor.tsx`、`CanvasConsistencyControl.tsx` | 母版批准、逐镜预览、QA 与修复操作 |

## 7. 验收矩阵

1. SSOT 151/151、i18n 零硬编码中文／功能 emoji、testid 零冲突。
2. DirectCut 与 DirectStudio 原生自测、前端单测、类型检查与生产构建全部通过。
3. Stdio MCP 探活与全量 HTTP MCP 覆盖 151/151 工具，新增角色参考、身份审计与修复协议断言通过。
4. `--character-consistency-only` 在真实 Electron 验证母版批准、逐镜绑定、身份结果、五参考拒绝与第三轮修复停止。
5. 完整 `test:ui` 验证既有画布、提示词、剪贴板、素材、图片／视频／声音与交付流程，无未解释回归。
6. 真人同人／不同人、同声／异声与服装真机样本记录相似度和可观测性，保留结果 JSON。
7. `make-icon --check` 与 `release:dry-run` 验证版本及零 Tela 二进制、零大模型权重捆绑。

最终结果与未验证边界记录于 [测试 80](../测试/80-DirectCut-角色一致性生产闭环验收报告.md)：原生 368/368、制片 84/84、前端 286/286、HTTP MCP 132/132（151/151 工具）、M15 与角色一致性专项各 1/1、完整 UI 62/62，发版干跑 `forbidden=0`。
