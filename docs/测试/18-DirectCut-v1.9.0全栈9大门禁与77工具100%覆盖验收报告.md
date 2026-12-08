# `DirectCut v1.9.0` 全栈 9 大门禁与 77 工具 100% 覆盖验收报告

> **验收日期**：2026-12-08
> **验证硬件与基线**：NVIDIA RTX PRO 6000 Blackwell（Vulkan）；基于 `#244` 根治 `audio_mixer.cpp` 轨道顺序确定性后重编的最终锁定 Release 产物——`directcut-cli.exe`（`4,679,680 B`）与 `directcut_core.node`（`4,299,776 B`）
> **验收结论**：**全部 9 大双轨自动化门禁 100% 绿灯通过（`selftest` 连续 3/3 轮 `242/242`、`test:unit 43/43`、双模式 `test:mcp 74/74` & `test:mcp:full 77/77` 均强过 `called=77/77 missing=none` 硬门禁、`test:ui 10/10` 0 异常）+ 6 张代表性新产出原图目视终审全部 PASS！**

---

## 一、最终锁定二进制全套 9 大双轨门禁实测总表

| # | 门禁命令 | 结果 | 核心实测量化指标 |
|---:|---|---|---|
| 1 | `pnpm selftest` | **PASS** | **连续 3/3 轮 `242 passed, 0 failed` (`SELFTEST OK`)**（`directcut-cli.exe --selftest`；全部 12 项 `V190_WAVE1.*` 与根治后的 `V160_AUDIO` 确定性全绿，含真实 ONNX `silero_onnx`、302 私网 SSRF 拦截与双轨联动切分） |
| 2 | `pnpm format-check` | **PASS** | **`FORMAT_CHECK OK`**：`Film print` 32³ LUT `max_abs_err=1/255, MAE=0.3093, RMSE=0.3711`；H.264 16:9 `71.6 fps` / 9:16 `87.6 fps`；HEVC 16:9 `96.2 fps` / 9:16 `88.3 fps`；**10-bit HEVC HLG & PQ 6-Patch 双 PASS** |
| 3 | `pnpm bench` | **PASS** | **`BENCH OK`**（全面稳守 4K60+ 门禁）：4K 32³ LUT **`142.58+ fps`**；**Dual-Slot Staging Ring 4K `7.06 ms / 141.74 fps`**（`reuses=18`）；**1080p 预览 `5.03 ms / 198.99 fps`**；1080p 倒放 `109.55 fps`；4K 倒放 `23.81 fps`；`ScrubCache` mmap 倒放 **`0.71 ms / 1,402.17 fps`** |
| 4 | `pnpm typecheck && pnpm build` | **PASS** | `tsconfig.node.json` + `tsconfig.web.json` **0 errors**；`electron-vite build` 全 PASS |
| 5 | `pnpm test:unit` | **PASS** | **43 passed, 0 failed**（21 suites；含 Wave 1 8 项新增专项单测覆盖 KV Prefix、3 层 Compaction UUID 保全、自治验收、6 客户端原子写入、版本快照与焦点域隔离） |
| 6 | `node scripts/make-icon.mjs --check` | **PASS** | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) 三端魔数与尺寸全过 |
| 7 | `pnpm release:dry-run` | **PASS** | **`DRY-RUN OK (v1.9.0)`**（三源版本一致 `root=1.9.0 / desktop=1.9.0 / mcp_engine.cpp=1.9.0` + 图标自检 PASS） |
| 8 | `pnpm test:mcp` & `pnpm test:mcp:full` | **PASS** | **双模式 77/77 全工具硬覆盖红线全绿**：<br>• **`pnpm test:mcp` (STANDARD)**：**74 passed, 0 failed (`15.34s` / `MCP SELFTEST OK`)** — `MCP.initialize_v1_9_0` (`DirectCut/1.9.0`)、`V160` `--scrub-test` (`rc=0, webgl2-pbo, 8 frames, 20.19ms`)、全部 5 项 `V190.*`、`SECURITY` (`ssrf=true/true`)、**`called=77/77 missing=none`**<br>• **`pnpm test:mcp:full` (FULL)**：**77 passed, 0 failed (`28.46s` / `MCP SELFTEST OK`)** — 额外全绿 NVENC 720p、9:16 竖屏、ProRes 422 HQ、10-bit HEVC HLG、`--scrub-test` (`rc=0, 22ms`) 与 **`called=77/77 missing=none`** |
| 9 | `pnpm test:ui` | **PASS** | **10 passed, 0 failed (`10.76s` / `UI E2E SELFTEST OK`)**（纯 Node 22 零依赖真实 Electron CDP 点击级自动化：`UI.01` `title="DirectCut" bridge=true/true`、`UI.02` `cards=8 sileroVad=true`、`UI.09` `versions=640x302 transcript=820x352`、`UI.10` **0 exceptions / 0 consoleErrors**） |

---

## 二、`v1.9.0` 新增端到端断言与稳定性加固明细

| # | 断言组名 | 实测验证结果 |
|---:|---|---|
| 1 | `V190.script_edit_read_plan_guards_and_linked_apply` | `#73 script_edit` 完整验证读 `timeline.md`、过期 `script_stamp` 拒收、篡改原词拒收、`~~删词~~` + 静音压缩规划、真音画双轨联动切分与单步 `Undo` 完整还原 PASS。 |
| 2 | `V190.transcript_edit_words_fillers_silences_and_linked_cut` | `#74 transcript_edit` 完整验证逐词输出、中英口癖自动清理、Silero-VAD / 能量降级静音压缩与删词双轨联动切分 PASS。 |
| 3 | `V190.verify_export_qa_metrics_and_cut_sheet` | `#75 verify_export_qa` 对真实导出 MP4 验证评分/维度/切点双栏对比 JPEG，并实测合成黑帧文件 100% 精准检出 PASS。 |
| 4 | `V190.view_contact_sheet_timeline_and_asset` | `#76 view_contact_sheet` 验证 6 格时间轴 GPU 合成拼图与 4 格素材拼图的标准 JPEG 魔数与每格元数据 PASS。 |
| 5 | `V190.manage_versions_dedupe_restore_delete_and_modals` | `#77 manage_versions` 验证手动/自动 SHA-256 去重、变更恢复 + 自动备份、Draft 沙箱拦截、删除及 `set_ui_state(modal: "versions"\|"transcript")` PASS。 |
| 6 | 既有工具增强 & SSRF 安全加固 | `#66 model_manager` 校验 8 模型含 `silero-vad (vad_onnx)`；`#59 get_scopes` 校验三段 `tonal_casts` + 12 命名 `hue_distribution` + `summary`；`#4 download_media` 实弹拦截 `https://127.0.0.1` 与 `http://127.0.0.1` 私网 SSRF（`ssrf=true/true`）PASS。 |
| 7 | `--scrub-test` 退出隔离根治 & `UI.09`/`UI.10` | 为 `--scrub-test` 子进程隔离独立 `scrubCacheDir` 并补齐 `DIRECTCUT_ALLOW_MULTI_INSTANCE=1` / `DIRECTCUT_NO_QUIT_PROMPT=1`，根治 Windows 退出偶发 `0xC0000409`；`scripts/ui-e2e-selftest.mjs` 新增 `UI.09` 验证 `top-bar-versions`→`versions-modal` 与 `top-bar-transcript`→`transcript-panel` 交互全绿。 |
| 8 | `MCP.100pct_all_77_tools_called_and_passed` | 不可绕过尾部硬门禁在 STANDARD 与 FULL 双模式下均精确达成 **`called=77/77 missing=none`** PASS。 |

---

## 三、6 张代表性新产出原图视觉终审结论

通过逐张原图目视核验以下 6 张真机渲染帧与全窗体 UI 截图，确认清晰度、排版与色彩均零瑕疵：

1. **`v190_contact_sheet_timeline.jpg`**（`728×272`）：3×2 网格 `[1] 0.00s`–`[6] 3.83s` 角标锐利清晰、零错位零花屏；
2. **`v190_qa_cut_sheet.jpg`**：2 栏切点前后对比 `[C1-] 0.88s` vs `[C1+] 1.12s` 清晰干净，便于机器与人工复核硬切边界；
3. **`selftest_9x16_title_frame.png`**（`540×960`）：竖屏长标题 3 行安全区自动换行 + 卡拉 OK 字幕无裁边；
4. **`ui_07_versions_modal.png`**：顶栏清晰展示 `MCP 77 · :47920`、`脚本`、`快照` 入口，版本快照弹窗完整居中展示 `0/30` 自动里程碑与对齐的 `projectKey`；
5. **`ui_08_transcript_panel.png`**：逐词文字剪辑 / `timeline.md` 双视图切换、气口滑块 `0.04s`、清口癖与静音压缩控件排版清晰零溢出；
6. **`ui_01_settings_models.png`**：偏好设置 `Models` 页 ONNX Runtime `C API v28` 绿点就绪，8 款模型（含 `silero-vad`）展示完整正常。

关联归档文档：[`17-DirectCut-v1.9.0-Wave1脚本文字剪辑SileroVAD导出QA与77工具升级总结.md`](../总结/17-DirectCut-v1.9.0-Wave1脚本文字剪辑SileroVAD导出QA与77工具升级总结.md)、[`11-OpenChatCut全量源码深度分析与OpenEditroom借鉴研究报告.md`](../需求/11-OpenChatCut全量源码深度分析与OpenEditroom借鉴研究报告.md)。
