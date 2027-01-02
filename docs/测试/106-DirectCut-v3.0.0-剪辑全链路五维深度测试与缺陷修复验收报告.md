# DirectCut v3.0.0 剪辑全链路五维深度测试与缺陷修复验收报告

> **状态**：**全链路深度测试与 3 项实测缺陷根治全部全绿通过**  
> **测试环境**：Windows 11 + NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / NVENC / D3D11VA] + 剪映 5.9.0 (`E:\win\JianyingPro_5.9.0\5.9.0.11632`) + CapCut 5.7.1 (`E:\win\CapCut\Apps\5.7.1.2152`)  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)

---

## 1. 五维深度测试全景汇总

| 维度 | 覆盖范围与命令 | 最终实测成绩 |
| :--- | :--- | :--- |
| **Layer 1 · 原生引擎硬核与极限性能基准** | `--selftest` / `--format-check` / `--bench` / `--bench-wave1` / `--bench-wave2` | `--selftest` **499/499 PASS**；`--format-check` 6 色卡最大误差 `1/255`（`MAE=0.3093`）、H.264/HEVC 16:9 & 9:16 音画偏移 **`0.0ms`**、10-bit HLG/PQ 全通；4K 3 层合成 Dual-Slot Staging Ring **`131.44 fps` (`7.61 ms`)**；4K 常驻纹理缓存 **`293.56 fps` (`3.41 ms`)**；4K 卡拉 OK 字幕 **`303.61 fps`**；4K 动态导出 **`95.82 fps`**；1080p 动态导出 **`345.21 fps`**；600 片段剪映导出修复后 **`482.30 ms`** |
| **Layer 2 · 全量 HTTP MCP E2E** | `pnpm test:mcp:full`（挂载真机剪映 5.9.0 引擎）+ `pnpm mcp:check` | **`154 passed, 0 failed` (`55.10s`)**，`MCP.100pct_all_152_tools_called_and_passed` (`called=152/152 missing=none extra=none`)；Stdio `152 tools, 5 groups, 9 resources, 14 aliases` PASS |
| **Layer 3 · 桌面剪辑与剪映高还原 CDP UI** | `ui-jianying-selftest.mjs` + `--caption-editor-only` + `--content-library-only` + `--autosave-failure-only` + `--p0-ui-only` + 3× 连续 `--capcut-compat-only` | 剪映风格界面 **11/11 PASS**（`12s`, `exceptions=0`）；字幕工作台 **1/1**、内容库 31 预设 **1/1**、自动保存故障恢复 **1/1**、P0 专项 **2/2**；修复弹窗竞态后连续 3 次 `--capcut-compat-only` **3/3 PASS**（每次 `15.6s`, `errors=[0,0]`） |
| **Layer 4 · 自研极限多轨剪辑 + 边界 Bug 狩猎 + 真机双引擎二次渲染** | `deep_edit_stress_test.mjs`（仅剪辑模式 105 工具，真媒体多轨 + 7 关键帧 + 2 布尔蒙版 + 混叠 + 绿幕 + 倒放 + 保调 + SpeedRamp + 调色 + 标题 + 字幕 + 边界狩猎 + 500 片段压力 + 双引擎加密重开二次出片） | **`14 passed, 0 failed`**：1080p30 烧字幕 -14 LUFS 真导出 **`835 ms`** (`7.70 MB`) 且 `verify_export_qa` **`pass=true`**；贝塞尔关键帧分裂守恒误差 **`0.00000`**；1 帧边界防非法分裂 + 波纹删剪零重叠；`reversed + bullet SpeedRamp` 同开渲染无崩；多时间线隔离 + 6 步 Undo/Redo 无漂移；双 `?draft=` 隔离沙箱并发丢弃/合并精确生效；**500 V1 片段 / 1,000 总联动片段**批量入轨 `1,079 ms`、`close_gaps` **`3 ms`**、`.dcut` 落盘 **`18 ms`**；剪映 5.9.0 / CapCut 5.7.1 真机加密→解密重开（含 `preserve_pitch=false` 完整回读）→二次导出 3.5 MB / 3.2 MB MP4 全通 |
| **Layer 5 · 静态与前端工程治理** | `pnpm typecheck` + `pnpm build` + `pnpm test:unit` + 5 项静态治理门禁 | `typecheck` & `build` 零错；前端单测 **`398/398 PASS`**；5 项静态门禁 5/5 全绿（594 文件 0 违规、0 棘轮膨胀、16 巨文件净瘦身、0 硬编码中文、1,622 testid 0 冲突、152/152 SSOT 同步） |

---

## 2. 本次深度测试揪出并当场根治的 3 项真实缺陷

### 缺陷 #1（P1 性能退化 `3.81×`）：600 片段剪映导出触发 `document["materials"]` 隐式深拷贝
- **症状**：运行 `--bench-wave2` 时发现 `[D2] CapCut Export 600c` 从 Wave 2 基线 `487.94 ms` 退化至 **`1,837.38 ms`**。
- **根因**：`native/core/src/capcut_phase_b.cpp` 中三元表达式 `document.contains("materials") && document["materials"].is_object() ? document["materials"] : nlohmann::json::object()` 右支为 prvalue 临时对象，导致 C++ 在 600 片段循环中每次都整棵深拷贝 MB 级 `document["materials"]` JSON 对象，并对 `effects`/`chromas`/`canvases` 做 $O(N^2)$ 线性扫描。
- **修复与实证**：在 [capcut_phase_b.hpp](../../native/core/include/directcut/capcut_phase_b.hpp) 与 [capcut_phase_b.cpp](../../native/core/src/capcut_phase_b.cpp) 中改为零拷贝指针 + 新增一次性 $O(M)$ `PhaseBMaterialIndex`（`unordered_set` 索引 + 标准片段 $O(1)$ 零分配快路径），在 [capcut_export.cpp](../../native/core/src/capcut_export.cpp) 600 片段循环前构建一次；复测 `[D2] CapCut Export 600c` 降至 **`482.30 ms`**（提速 **`3.81×`**，反超基线）。

### 缺陷 #2（P2 MCP 可观测性缺口）：`get_project` 片段摘要漏吐 `preserve_pitch`
- **症状**：经剪映导入 `is_tone_modify=true` 或调用 `set_speed(preserve_pitch=false)` 后，AI 调 `get_project` 读不到 `preserve_pitch` 字段（返回 `undefined`）。
- **根因**：[mcp_engine.cpp](../../native/mcp/src/mcp_engine.cpp#L476) `clip_to_summary()` 序列化了 `reversed`、`speed_ramp` 等，但遗漏 `preserve_pitch`。
- **修复与实证**：稀疏输出 `if (!c.preserve_pitch) d["preserve_pitch"] = false;`（对默认保调片段 0 增量）；复测 `D4` 剪映 5.9.0 与 CapCut 5.7.1 真机加密往返后 `get_project` 精确返回 `preserve_pitch=false`。

### 缺陷 #3（P2 UI 聚焦竞态）：模态框挂载 `0ms` 失焦窗口导致偶发失焦与 E2E 假失败
- **症状**：真机运行 `--capcut-compat-only` 时偶发 `CAPCUT_COMPAT_V2` `summary=false`（约 30%–40% 概率）。
- **根因**：[useDialogA11y.ts](../../apps/desktop/src/renderer/src/hooks/useDialogA11y.ts) 仅在 `setTimeout(..., 0)` 下一宏任务聚焦模态框，挂载瞬间存在 `0ms` 无焦空白帧；同时 [ui-e2e-selftest.mjs](../../scripts/ui-e2e-selftest.mjs) 等待弹窗就绪时仅检查节点挂载而未等待聚焦落稳。
- **修复与实证**：`useDialogA11y.ts` 改为 `useEffect` 内立即同步聚焦 + `setTimeout(0)` 兜底，并同步补齐 `ui-e2e-selftest.mjs` 三处导入报告弹窗聚焦等待条件；构建桌面端后连续 3 次 `--capcut-compat-only` **3/3 全绿（`errors=[0,0]`）**。
