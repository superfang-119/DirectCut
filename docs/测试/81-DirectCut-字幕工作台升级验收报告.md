# DirectCut 字幕工作台升级验收报告

> 状态：已完成验收，完整 UI **63/63**。对应 `DC-F23` 与 [计划 30](../计划/30-DirectCut-字幕工作台升级开发计划.md)。

## 1. 范围与兼容性

本轮保持版本 **`2.12.0`** 和 **151 个 MCP 工具**，扩展 `set_captions(action='edit_overrides')`，复用现有 `CaptionTrack.overrides`，没有新建第二套字幕系统。

- `CaptionOverride` 新增可选 `id/end`；旧 `{time,text}` 不新增必填字段。
- 缺省结束时间继续使用旧的“下一条字幕或最长 10 秒”规则，最后一条默认 3.5 秒；显式 `end` 优先用于预览、渲染和 SRT 导出。
- 原生、`.room`、`.dcut` 与 `.dstudio` 既有回归通过，字幕继续走统一工程序列化路径。

## 2. 自动门禁

| 门禁 | 当前实测结果 |
|---|---|
| SSOT | `151/151`，`sha256=9de2189d232f`，`ssot_full_driven=true` |
| i18n / testid | 84 个 Studio 文件 `0` 硬编码中文、`0` 功能 emoji；202 个文件、1,507 个静态 testid，`0` 冲突 |
| DirectCut 原生 | **371/371**，`SELFTEST OK` |
| DirectStudio 原生 | **84/84**，`STUDIO SELFTEST OK` |
| Node-API 插件 | `directcut_core.node` Release 构建成功；用户窗口锁定旧插件时使用 NTFS 热改名替换 |
| 前端单测 | **294/294**，80 suites，0 failed |
| TypeScript / build | 零错误通过；仅有既有 chunk 大小、动态导入和循环 chunk 警告 |
| 字幕 UI 专项 | **1/1**，7.82 秒，`errors=0/0` |
| Stdio MCP | `151 tools, 5 groups, 9 resources, 14 aliases` 通过 |
| HTTP MCP E2E | **133/133**，44.41 秒，`called=151/151 missing=none`，`MCP SELFTEST OK` |
| 完整 UI | **63/63**，343.24 秒；M33/M34/M40 全部通过，`exceptions=0 consoleErrors=0`，`UI E2E SELFTEST OK` |
| 图标 / 发版 | `make-icon --check` 通过；`DRY-RUN OK (v2.12.0)`，扫描 377 个 staged files，`forbidden=0` |
| 差异 / 脚本 | `git diff --check` 通过；两个 E2E 脚本 `node --check` 通过 |

## 3. 已落地能力

1. **样式卡**：显示真实 preset 的文本色、强调色、描边、底块、圆角和 motion，选中态沿用现有字幕预设。
2. **逐字预览**：使用真实字幕文本与显示区间，支持播放、暂停和重播；使用 `requestAnimationFrame`，卸载时取消动画帧。
3. **批量查找替换**：支持全选或选中字幕、dry-run 预览、实际影响条数和替换处数；正式应用一次原子提交。
4. **时间平移**：同步修改 `time/end`，非法时间或结束时间反转会拒绝提交。
5. **拆分与连续合并**：拆分必须位于原显示区间内；合并要求连续选中项；保留正确 ID 和结束时间。
6. **行内编辑**：文本失焦后通过 MCP 提交，错误通过状态栏与 toast 返回，原工程不被部分修改覆盖。
7. **一次 Undo**：五种批量操作统一走原生历史，支持撤销最近的一次有效修改。

## 4. 关键回归证据

原生新增 `CAPTION_EDITOR_V1` 三组断言：

- `batch_operations_and_stable_ids`
- `end_render_export_undo_and_room_roundtrip`
- `validation_and_dry_run`

覆盖五种操作、稳定 ID、dry-run、无效合并与拆分、显式结束时间的渲染与 SRT、一次 Undo、工程往返和后续裁剪。

HTTP 新增 `CAPTION_EDITOR_V1.http_batch_dry_run_undo_and_roundtrip`，确认：

- dry-run 不修改工程，正式操作后的合并结果为 `One Second`，时间为 `1–6s`。
- 无效合并不改变字幕，也不消耗有效操作的一次 Undo。
- Undo 恢复 `One`、`Second`、`Third cue` 三条字幕。
- `.room` 中保留稳定 ID，前两段结束时间分别为 `3`、`6`。

CDP 新增 `M40_caption_editor_style_preview_batch_edit_and_undo`，支持 `--caption-editor-only` 独立复验，使用真实鼠标、键盘和原生工具调用覆盖样式卡、逐字播放、查找替换、时间平移、播放头拆分、行内编辑、连续合并和一次 Undo。

## 5. 修复与边界

- 修正桌面桥接计数读取：`changed/replacementCount` 位于响应 `data` 中，状态栏不再误报“更新 0 条”；专项同时校验 dry-run 的实际 `1 条 / 1 处`。
- 明确协议字段差异：MCP `get_project` 使用 `at` 表示开始时间，`.room` 使用 `time`；验收不再混用工作区摘要与完整工程快照。
- 逐字预览用于视觉节奏检查，不新增或伪造 ASR 逐词时间戳。
- 未显式提供 `splitText` 时，拆分按播放头在显示区间内的比例切分 UTF-8 字符，并清理切口两侧空白；需要精确左边界的调用方可提供 `splitText`。
- 本轮未修改图标、模型下载或发版签名配置；发版干跑仅验证清单和零捆绑门禁，没有生成新的安装包。

## 6. 完整 UI 复验闭环

首轮完整 `pnpm test:ui` 为 **61/63**（362.56 秒），M33 文本剪贴板和 M34 位图剪贴板失败。独立 Electron、PowerShell 与 Win32 探针确认当时宿主机 `OpenClipboard` 返回错误 **5（拒绝访问）**，字幕 M40 与零异常检查已通过。

剪贴板访问恢复后，先确认 `OpenClipboard ok=True`，再重跑完整 UI，最终结果 **63/63**（343.24 秒，`UI E2E SELFTEST OK`）：

- M33：`paste=true native=true/true inspector=true/true/true`，文本粘贴与原生保存通过。
- M34：`nativeBitmap=true`，独立 Electron 返回 `READY:1x1`，真实位图生成画布节点成功。
- M40：字幕样式预览、批量编辑和一次 Undo 全部通过。
- `UI.11_zero_console_errors_and_uncaught_exceptions`：`exceptions=0 consoleErrors=0`。

DC-F23 与计划 30 已完成全部验收。

本次创建的热改名插件 `directcut_core.locked-20261227213715.node` 已清理，历史锁定文件保持原样；临时诊断日志已移除。
