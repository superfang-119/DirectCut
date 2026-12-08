# 测试文档索引（`v1.9.0`）

## 已完成
- [01-无头自测与验收基线.md](01-无头自测与验收基线.md) — 继承原版 `SelfTest.swift` 思想的 `directcut-cli --selftest` 全量断言矩阵（`v1.9.0` 最新已扩展至 **242/242** 连续 3/3 轮全绿）
- [02-56工具MCP多智能体全功能自动化测试报告.md](02-56工具MCP多智能体全功能自动化测试报告.md) — 3 智能体全量 HTTP MCP 实战验收、NVENC/WAV/FCPXML 导出核验与 6 项真 Bug 根治回归报告（`v1.9.0` 最新已扩展至 **77/77 工具** & 双模式 `test:mcp` 74/74、`test:mcp:full` 77/77 全绿强制 100% 覆盖）
- [03-色卡与多格式回归报告.md](03-色卡与多格式回归报告.md) — `--format-check`（`Film print` 6 色卡+256 灰阶 `max_abs_err=1/255` + H.264/HEVC 16:9 & 9:16 往返 + 10-bit HLG/PQ 6 色块双 PASS）
- [04-4K60实时合成与倒放基准数据.md](04-4K60实时合成与倒放基准数据.md) — `--bench` 实机基准基线（`v1.9.0` 最新见 `18-DirectCut-v1.9.0全栈9大门禁与77工具100%覆盖验收报告.md`）
- [05-v1.1.0全量自测验收总报告.md](05-v1.1.0全量自测验收总报告.md) — `v1.1.0` 完整双轨自测验收总文档（147/147 `--selftest`、31/31 `test:mcp:full`）
- [06-v1.2.0全量自测验收报告.md](06-v1.2.0全量自测验收报告.md) — **`v1.2.0` 全量双轨自测验收报告**：155/155 `--selftest`、36/36 `test:mcp:full`（64 工具）、6 分辨率 × 6 语种 DOM 几何 0 溢出
- [07-AI操作特色动画双轨自测与真机视觉审片报告.md](07-AI操作特色动画双轨自测与真机视觉审片报告.md) — **Editroom AI 操作特色动画 1:1 复刻专项验收**：158/158 `--selftest`、35/35 `pnpm test:mcp`、`1440×900` 6 帧原图通过
- [08-内置5大社区案例库双轨自测与视觉审片报告.md](08-内置5大社区案例库双轨自测与视觉审片报告.md) — **内置 5 大社区案例库 + MCP `#65 case_library` 专项验收**：`samples/cases/` 25 文件 `9.47 MB`、159/159 `--selftest`、36/36 `pnpm test:mcp`
- [09-Wave2全栈极限优化基准对比与真机终审报告.md](09-Wave2全栈极限优化基准对比与真机终审报告.md) — **Wave 2/2.5 全栈极限优化终审报告**：**163/163** `--selftest`、4K LUT **`155.04 fps`** / 4K 3 层 **`106.97 fps`** / 1080p 倒放 **`96.60 fps`**、**39/39** `test:mcp:full`
- [10-WaveA-P0全量止血与互操作修复验收报告.md](10-WaveA-P0全量止血与互操作修复验收报告.md) — **Wave A（`v1.2.1`）全部 9 项 P0 止血验收**：**177/177** `--selftest`、**41/41** `test:mcp:full`、8 帧原图终审全绿
- [11-WaveB-P1专业剪辑拉齐双轨自测与10帧原图终审报告.md](11-WaveB-P1专业剪辑拉齐双轨自测与10帧原图终审报告.md) — **Wave B（`v1.3.0`）P1 专业剪辑 1:1 拉齐终审**：**183/183** `--selftest`、**44/44** `test:mcp:full`、5 大场景 10 帧原图全绿
- [12-v1.3.1全栈双轨验收与真值审片报告.md](12-v1.3.1全栈双轨验收与真值审片报告.md) — **`v1.3.1` 全栈双轨验收**：**190/190** `--selftest`（RCU **`4.3 μs`**）、**49/49** `test:mcp:full`（`18.42s`）、4 帧原图全绿
- [13-v1.4.0全栈双轨7大门禁与像素终审报告.md](13-v1.4.0全栈双轨7大门禁与像素终审报告.md) — **`v1.4.0` 全栈双轨 7 大门禁**：`make-icon --check` PASS、前端单测 **15/15**、**198/198** `--selftest`、10-bit HLG/PQ 双 PASS、4K LUT **`148.28 fps`** / 3 层 **`108.05 fps`**、**54/54** `test:mcp:full` 与 6 帧原图全绿
- [14-v1.5.0全栈双轨7大门禁与像素终审报告.md](14-v1.5.0全栈双轨7大门禁与像素终审报告.md) — **`v1.5.0` 全栈双轨 7 大门禁与像素终审报告**：`make-icon --check` PASS、前端单测 **21/21**、`typecheck+build` **0 err**、**203/203** `--selftest`、`--format-check` 10-bit HLG/PQ 双 PASS、`--bench` 4K LUT **`136.93 fps`** / 3 层 **`99.02 fps`** / `ScrubCache` **`1,023.34 fps`**、**57/57** `test:mcp:full`（`32.90s`，3 轮连过）及 5 帧原图终审全绿
- [15-v1.6.0全栈双轨7大门禁与像素终审报告.md](15-v1.6.0全栈双轨7大门禁与像素终审报告.md) — **`v1.6.0` 全栈双轨 7 大门禁与像素终审报告**：`make-icon --check` PASS、前端单测 **26/26**、`typecheck+build` **0 err**、**211/211** `--selftest`（含真 `onnxruntime.dll 1.28.2` API 28 `y=[0,1,7]`）、`--format-check` 10-bit HLG/PQ 双 PASS、`--bench` 4K LUT **`122.97 fps`** / 3 层 **`94.71 fps`** / `ScrubCache` **`1,042.55 fps`**、**61/61** `test:mcp:full`（`35.70s`）及 3 帧原图终审全绿
- [16-v1.7.0全栈9大门禁与CDP点击级UI审片报告.md](16-v1.7.0全栈9大门禁与CDP点击级UI审片报告.md) — **`v1.7.0` 全栈 9 大门禁与 CDP 点击级 UI 审片报告**：`make-icon --check` PASS、`release:dry-run` PASS、前端单测 **29/29**、`typecheck+build` **0 err**、**214/214** `--selftest`、`--format-check` 10-bit HLG/PQ 双 PASS、`--bench` 4K 3 层 Staging Ring **`119.61 fps`** (+42.6%) / 1080p 预览 **`149.33 fps`** / `ScrubCache` **`1,153.00 fps`**、**62/62** `test:mcp:full`（`41.41s`）、**9/9** `test:ui` 纯 Node CDP 点击级桌面 UI 自动化（`11.51s`）及 8 张原图终审全绿
- [17-v1.8.0全栈9大门禁与72工具100%覆盖验收报告.md](17-v1.8.0全栈9大门禁与72工具100%覆盖验收报告.md) — **`v1.8.0` 全栈 9 大门禁与 72 工具 100% 覆盖验收报告**：`make-icon --check` PASS、`release:dry-run` PASS、前端单测 **31/31**、`typecheck+build` **0 err**、**227/227** `--selftest`、`--format-check` 10-bit HLG/PQ 双 PASS、`--bench` 4K 3 层 Staging Ring **`101.80 fps`** (+56.2%) / 1080p 预览 **`153.31 fps`** / `ScrubCache` **`1,137.52 fps`**、双模式 **`test:mcp` 68/68 & `test:mcp:full` 71/71 均达 `called=72/72 missing=none`**、**9/9** `test:ui`（`11.10s`）及原图终审全绿
- [18-DirectCut-v1.9.0全栈9大门禁与77工具100%覆盖验收报告.md](18-DirectCut-v1.9.0全栈9大门禁与77工具100%覆盖验收报告.md) — **`DirectCut v1.9.0`（Wave 1）全栈 9 大门禁与 77 工具 100% 覆盖验收报告**：`selftest` 连续 3/3 轮 **242/242**、`format-check` Film Print MAE `0.3093` + 10-bit HLG/PQ、`bench` 4K Dual-Slot **`141.74 fps`** / 1080p **`198.99 fps`** / `ScrubCache` **`1,402.17 fps`**、`typecheck+build` **0 err**、`test:unit` **43/43**、`make-icon` & `release:dry-run v1.9.0` PASS、双模式 **`test:mcp` 74/74 & `test:mcp:full` 77/77 均达 `called=77/77 missing=none`**、`test:ui` **10/10**（0 errors）及 6 张原图终审全绿

## 未完成
- `DirectCut v1.9.0`（Wave 1）全栈 9 大验收门禁与 77/77 工具 100% 强制覆盖验收报告已全部归档完毕。
