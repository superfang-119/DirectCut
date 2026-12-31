# DirectCut 逐词字幕、内容库与剪映工程兼容验收报告

> 状态：已完成验收，完整 UI **65/65**。对应 `DC-F24～F26`；原生、前端、HTTP MCP、真实 UI、静态与发版门禁均通过。
> 对应 `DC-F24～F26` 与 [计划 31](../计划/31-DirectCut-真实逐词字幕与局部样式开发计划.md)、[计划 32](../计划/32-DirectCut-统一创作内容库与精选字幕包开发计划.md)、[计划 33](../计划/33-DirectCut-剪映工程导入与兼容降级开发计划.md)。

## 1. 范围

本轮保持 DirectCut **`2.12.0`** 和 **151 个 MCP 工具**，复用 `set_captions` 与 `open_project`，覆盖三项工作包：

1. 真实逐词时间、局部颜色／字重／字号倍率，以及它们在编辑、预览、原生渲染和工程保存中的一致性。
2. 原生与桌面统一的 31 套字幕内容包，视觉库分类、搜索、预览和应用。
3. 常见明文剪映／CapCut 草稿的安全导入、dry-run、最近工程重开、降级报告与源文件只读。

## 2. 已取得的门禁结果

| 门禁 | 实测结果 |
|---|---|
| SSOT | `151/151`，`sha256=d00442a9ac53`，`max_tool_json=7804B`，`ssot_full_driven=true` |
| i18n / testid | 84 个 Studio 文件 `0` 硬编码中文、`0` 功能 emoji；203 个文件、1,515 个静态 testid，`0` 冲突 |
| DirectCut 原生 | **375/375**，`SELFTEST OK`；包含真实逐词、31 套预设及剪映视频／图片／音频／文本映射 |
| DirectStudio 原生 | **84/84**，`STUDIO SELFTEST OK` |
| Node-API | `native/build-addon/Release/directcut_core.node` Release 构建成功，未关闭用户开发窗口 |
| 前端单测 | **298/298**，81 suites，0 failed |
| TypeScript / build | 零错误通过；保留既有 chunk 体积提示 |
| Stdio MCP | `151 tools, 5 groups, 9 resources, 14 aliases` 通过 |
| 全量 HTTP MCP | **135/135**，47.92 秒，`called=151/151 missing=none`，`MCP SELFTEST OK` |
| 逐词字幕 UI 专项 | **1/1**，12.36 秒；真实词样式、查找替换、平移、拆分、合并、Undo，`errors=0/0` |
| 内容库 UI 专项 | **1/1**，5.55 秒；31 套、分类、搜索、空结果与真实应用，`errors=0/0` |
| 剪映 UI 专项 | **1/1**，3.19 秒；dry-run、最近工程点击重开、字幕、降级提示、空保存路径和源文件只读，`errors=0/0` |
| 完整 UI | **65/65**，345.50 秒，0 failed；M33／M34 与 M40／M41／M42 全部通过，`exceptions=0 consoleErrors=0`，`UI E2E SELFTEST OK` |
| 图标 / 发版 | `make-icon --check` 通过；`DRY-RUN OK (v2.12.0)`，扫描 378 个文件，`forbidden=0` |
| 脚本 / 差异 | 两个 E2E 脚本语法检查通过；`git diff --check` 通过 |
| 文档链接 | 266 个 Markdown 文件、1,463 条相对链接，`0` 缺失；历史 `file:///` 与字节数文本单独识别 |

## 3. DC-F24：真实逐词字幕与局部样式

- `CaptionWord` 保存绝对秒、文本以及可选 `color/fontWeight/fontScale`；`CaptionOverride.words` 为可选字段，旧字幕继续使用等时插值。
- ASR 字幕覆盖项保存真实词时间；显式逐词数据用于预览和原生渲染。
- DirectWrite 文本 range 应用局部颜色、字重与字号倍率，缓存键区分局部样式；原生断言测得局部颜色真实像素差异。
- `set_captions(action='edit_overrides', operation='style_words')` 支持逐词局部样式和清除。
- 平移同步全部词，拆分按时间分配，合并保留词序；文本修改清除失效逐词数据，避免错误时间继续传播。
- `.room` 与统一工程保存保留逐词字段，HTTP 实测第二个词为 `3.5–4.5s`、`#00FF00FF`、字重 `800`、字号倍率 `1.2`。

关键断言：

- `CAPTION_EDITOR_V2.model_roundtrip_and_real_timestamps`
- `CAPTION_EDITOR_V2.word_style_render_and_edit_invariants`
- `CAPTION_EDITOR_V2.http_real_word_style_and_roundtrip`
- `M40_caption_editor_style_preview_batch_edit_and_undo`

## 4. DC-F25：统一内容库与精选字幕包

- 原生 23 套基础上新增 `creator_lower_third`、`podcast_voice`、`lecture_board`、`product_spotlight`、`lyric_stage`、`documentary_lower`、`live_commentary`、`minimal_subtitle`。
- 桌面补齐 4 套既有思源预设后，与原生保持同一组 **31 个唯一 ID**。
- 新增用途预设通过真实本地像素渲染，既有 `V200_WAVE2` 也完成 `rendered=31/31`。
- 视觉库新增字幕标签，支持用途筛选、中文／英文／ID 搜索、空结果、真实样式预览和选中态；点击后通过 `set_captions` 应用。
- 空工程应用预设时建立字幕轨道，不新增第二套内容数据源或平行 MCP 工具。
- 本项仅完成 DC-F06 的首批字幕内容包，其他消费级素材与持续运营仍按原需求跟踪。

关键断言：

- `CONTENT_LIBRARY_V1.caption_packs_31_and_pixel_diff`
- `M41_content_library_search_filter_and_apply`

## 5. DC-F26：剪映明文工程导入与兼容降级

- `open_project` 自动识别草稿目录、`draft_content.json`、`draft_info.json`，也接受 `sourceFormat='capcut'`。
- 微秒转换为秒；保留素材、轨道、源内裁剪、速度、音量、基础缩放／位移／旋转／翻转与文本区间；图片与音频映射到正确类型和轨道。
- `dryRun=true` 只返回标题与导入报告，不改变当前工程。
- 报告包含 `sourceFormat/assetCount/clipCount/captionCount/missingAssets/warnings/degradedCount`，并保存到 `project.extra_fields.capcutImportReport`。
- 未支持的特效、转场、蒙版、动画、关键帧和富文本 range 样式进入警告；缺失媒体保留可诊断路径。
- 正式导入后原生 `file_path` 为空，标题为 `<草稿名>.dcut`；Renderer 也不把源 JSON 作为工程保存路径，因此自动保存不会覆盖来源。
- 桌面打开过滤接受草稿 JSON，保留 `sourceFilePath` 供诊断；最近工程记录可重新导入并显示实际片段、字幕、缺失素材和降级数量。
- 原生夹具包含视频、缺失视频、图片、音频、文本、速度／变换和未支持效果，验证四个素材、四个片段、一条字幕与一条缺失媒体警告。
- 本项针对可识别的明文草稿，不宣称覆盖加密草稿、所有剪映版本或全部效果的无损转换。

关键断言：

- `CAPCUT_IMPORT_V1.native_dry_run_roundtrip_and_degrade`
- `CAPCUT_IMPORT_V1.http_dry_run_import_and_source_readonly`
- `M42_capcut_import_preview_apply_and_degrade`

剪映专项通过重新加载隔离应用读取最近工程，使用真实鼠标点击工程菜单中的草稿，再检查字幕值、`UI CapCut.dcut`、空保存路径、Renderer 标签路径和中文降级提示；源 JSON 在操作前后保持一致。

## 6. 本轮修正

- 修正原生剪映测试夹具中 `canvas_config` 的闭合括号，避免 `materials/tracks` 被错误嵌套到画布对象；通过真实 MCP 复现并确认草稿结构后修复。
- 将 `ProjectImportReport` 放到正确的 TypeScript 声明作用域，Renderer 使用既有 `preload/index.d` 类型导入约定。
- 剪映桌面 dry-run 返回 `{ok:true,data:{dryRun:true,...}}`，UI 断言按实际桥接契约检查，同时验证调用前后片段完全不变。
- 移除 `[capcut-parser]` 等临时诊断输出和 `out/capcut_probe/` 临时目录。

## 7. 完整 UI 复验闭环

首轮完整 `pnpm test:ui` 为 **63/65**（372.70 秒），当时新增三项检查均通过，M33／M34 受宿主剪贴板故障影响：

- `M40_caption_editor_style_preview_batch_edit_and_undo` 通过，逐词样式、预览、批量编辑与 Undo 完整工作。
- `M41_content_library_search_filter_and_apply` 通过，31 套内容包、筛选、搜索与应用完整工作。
- `M42_capcut_import_preview_apply_and_degrade` 通过，dry-run、最近工程重开、降级提示、空保存路径与源文件只读完整工作。
- `UI.11_zero_console_errors_and_uncaught_exceptions`：`exceptions=0 consoleErrors=0`。
- `M33_prompt_input_clear_context_paste_and_native_save` 失败：`paste=false native=false/true`，宿主编码板文本读取为空。
- `M34_canvas_clipboard_images_dedupe_select_and_single_undo` 失败：系统位图返回 `READY:0x0`，`nativeBitmap=false`。

在完整 UI 执行期间及测试进程回收后，分别用独立只读 Win32 探针调用 `OpenClipboard`，两次均返回错误 **5**，`GetOpenClipboardWindow` 未返回可定位的占用窗口。该结果与两项失败的共同症状一致，原有产品逻辑与断言保持不变。

随后只读 Win32 探针恢复为 `OpenClipboard=1`，并成功取得 Unicode 文本句柄。`--prompt-input-only` **1/1 通过（10.01 秒）**，文本粘贴与原生保存均为 `errors=0/0`；`--canvas-image-paste-only` **1/1 通过（7.83 秒）**，系统位图返回 `READY:1x1`，`nativeBitmap=true`，画布满粘贴与 Undo 均通过。

恢复后完整 `pnpm test:ui` 实测 **65/65（345.50 秒，0 failed）**，`UI E2E SELFTEST OK`。M33 文本粘贴与原生保存、M34 系统位图粘贴均通过；M40／M41／M42 再次通过，`UI.11` 为 `exceptions=0 consoleErrors=0`。`DC-F24～F26` 与计划 31～33 的全部验收项完成。
