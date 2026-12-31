# DirectCut P0 生成预检、导出与工程可靠性验收报告

> 日期：2026-12-29。需求来源：[公开评论研究](../需求/19-DirectCut-同类软件用户需求与痛点公开评论研究.md)；实施计划：[计划 35](../计划/35-DirectCut-P0生成预检导出与工程可靠性实施计划.md)。对应需求 `DC-F30`。

## 1. 本轮落地范围

1. **生成前媒体类型与成本检查**：首帧、尾帧和普通图片引用必须能解码为真实图片；动作源必须为带画面的真实视频，纯音频不能冒充视频。画布审计、统一 MCP 引擎门禁、制片本地渲染、远程算力路由和 DC-F18 分支共享引用校验。
2. **逐镜串行 ETA**：按镜头真实模式、分辨率、帧数、FPS 和步数计算，累加预计值、上下界、样本数与工作量。跳过、复用、未修复阻塞及原生审计错误镜头不计入，强制重跑后只增加对应镜头。
3. **导出音画同步矩阵**：ffprobe 分别记录音视频起始差与时长差，H.264／HEVC、16:9／9:16 成品均检查音轨和一帧容差；保留原有色彩、HDR、编解码与尺寸断言。
4. **自动保存与异常恢复**：`{ok:false}` 与 Promise rejection 统一通知，保留 dirty 和后续编辑版本；成功保存才清除对应 dirty。Recovery 返回并显示系统错误原因，关闭自动保存后不创建恢复快照。相同文件与错误 15 秒限频，临时文件名的时间戳变化不会绕过限频。
5. **显存与性能回归**：复核既有低显存预算、模型驻留、缓存和导出管线。长任务灾难恢复矩阵继续按既有 `GAP-02` 跟踪，本轮不以基准测试替代该专项。

## 2. 已确认的根因

- 统一 MCP 在制片渲染器之前返回 `ENGINE_NOT_CONFIGURED`，远程算力与 DC-F18 分支又跳过 `prepare_shot_for_render`，使部分无效引用绕过媒体类型检查。现由 `validate_shot_reference_inputs` 在算力门禁前统一拦截，返回 `REFERENCE_IMAGE_REQUIRED` 或 `REFERENCE_VIDEO_REQUIRED`。
- 画布曾使用统一生成规格估算，且原生审计错误未传入 ETA 过滤。现按真实镜头汇总，并将 `incompatible_reference_type` 接入前端类型与中英文文案。
- MCP 新工程后，原生画布节点已更新，但画布页的 React `shots` 可能仍是旧工程，导致运行计划为空。现打开运行确认时读取权威图与镜头快照并传给 ETA，同时进入画布页会刷新状态；预热制片状态后新建工程的回归已从稳定失败变为通过。
- 原导出探测只有时长差，无法识别音频起点偏移。新增 `av_start_delta_ms`；自测夹具使用 `asetpts=PTS+0.25/TB`，实际探测起始差为 **228.667 ms**。
- 自动保存曾忽略 `{ok:false}` 和 rejection；Recovery 主进程只返回 `{ok:false}` 而丢失异常原因。原子保存的临时文件名又使同一系统错误的完整字符串每次不同。现统一异步结果处理、透传原因并归一化临时文件名后再限频。
- UI 故障测试最初给冻结的 Electron `contextBridge` 赋值，注入从未生效。现使用隔离实例的真实文件系统故障：同名目录令原子重命名失败，`Recovery` 文件冲突令快照失败；没有放宽生产安全边界或增加可覆盖的生产桥接对象。

## 3. 真实场景结果

| 场景 | 结果 |
|---|---|
| MP4 作为首帧 | 统一 MCP 返回 `REFERENCE_IMAGE_REQUIRED`，不再被 `ENGINE_NOT_CONFIGURED` 覆盖 |
| 合法图片首帧 | 通过引用检查，继续进入正常 `ENGINE_NOT_CONFIGURED` 门禁；未发起付费生成 |
| 图片／纯音频作为动作源 | 原生审计返回 `incompatible_reference_type`；合法 MP4 动作源通过 |
| 逐镜 ETA | 初始 `12.2s (8.5–17.1s)`；强制重跑后 `83.6s (58.5–117s)`，与逐镜调用之和完全一致 |
| 审计错误 ETA | 中文“引用媒体类型与用途不匹配”可见，错误镜头被排除，汇总回到 `12.2s (8.5–17.1s)` |
| 自动保存失败 | 显示实际 `EPERM` 原因，dirty 保留；重复错误只出现一次；恢复文件后保存成功并清除 dirty |
| Recovery 失败与关闭自动保存 | 显示实际 `EEXIST` 原因；关闭后 Recovery 错误计数不增加；`exceptions=0`、`consoleErrors=0` |
| H.264 16:9／9:16 | 均含音轨，起始差 `0 ms`、时长差 `0 ms`、`within_one_frame=true` |
| HEVC 16:9／9:16 | 均含音轨，起始差 `0 ms`、时长差 `0 ms`、`within_one_frame=true` |
| HDR 与色彩 | 10-bit HLG／PQ 通过；色卡 `max_abs_err=1/255`、MAE `0.3093`、RMSE `0.3711` |

## 4. 全栈门禁实测

| 门禁 | 实测结果 |
|---|---|
| SSOT | **151/151** 同步，`ssot_full_driven=true`，未新增工具或改变 SSOT hash |
| Studio i18n / testid | **0** 硬编码中文、**0** 功能 emoji；**1519** 个静态 testid、**0** 冲突 |
| `pnpm selftest` | **380/380**；含 `P0.av_start_delta_probe` 和 `P0.reference_type_precedes_engine_gate` |
| `pnpm studio:selftest` | **86/86** |
| `pnpm test:unit` | **313/313** |
| `pnpm typecheck` / `pnpm build` | 均通过；构建仅有既有 chunk 大小与循环拆分警告 |
| `pnpm mcp:check` | **151 tools / 5 groups / 9 resources / 14 aliases** |
| `pnpm test:mcp:full` | **140/140**，`called=151/151 missing=none` |
| `pnpm format-check` | `FORMAT_CHECK OK`，四个音画同步案例全部通过 |
| `pnpm bench` | `BENCH OK`；4K LUT **126.55 fps**、4K 三层 **97.45 fps**、双槽 Staging Ring **144.05 fps**、常驻纹理 **364.07 fps** |
| 保存失败专项 | **1/1**，错误通知、去重、dirty 保留、恢复、Recovery 与关闭自动保存全部通过 |
| 逐镜 ETA 专项 | **1/1**，逐镜求和、复用排除、审计文案与审计错误排除全部通过 |
| `pnpm test:ui` | **70/70**，`exceptions=0 consoleErrors=0`；M15、M33、M34、M46、M47 全部通过 |

## 5. 完整 UI 与剪贴板恢复

最终完整 UI **70/70** 通过，耗时 **364.54 秒**，`exceptions=0 consoleErrors=0`。M15 画布交互、M33 文本剪贴板、M34 系统位图、M46 保存恢复与 M47 逐镜 ETA 全部通过。

此前自动锁屏导致 Windows `OpenClipboard` 返回错误 5；会话解锁后两项剪贴板专项均恢复。UI 测试现使用限时防休眠保护，仅覆盖测试进程生命周期，结束后自动恢复，避免完整回归期间再次自动锁屏。

## 6. 主要实现位置

- `native/studio/src/tela_runtime.cpp`：共享媒体探测与引用类型判定。
- `native/studio_mcp/src/studio_mcp_render_qa.cpp`：本地、远程与 DC-F18 的引用输入校验。
- `native/mcp/src/mcp_tools_studio_bridge.cpp`：统一 MCP 在引擎可用性门禁之前校验镜头引用。
- `apps/desktop/src/renderer/src/studio/components/canvas/canvasRunEstimate.ts`：真实镜头 ETA 请求收集、审计过滤与串行求和。
- `native/cli/src/main.cpp`：导出音画同步矩阵及新增原生回归。
- `apps/desktop/src/renderer/src/hooks/autoSaveErrorModel.ts`、`useProjectTabs.ts`：异步错误处理、限频和 dirty 版本保护。
- `scripts/ui-e2e-selftest.mjs`：真实文件系统故障与完整 React／Electron 场景。
- `scripts/mcp-e2e-selftest.mjs`：HTTP MCP 非法／合法引用对照。
