# DirectCut 地域 PCM 十倍性能优化验收报告

> 日期：2026-12-29
> 结论：相同 score 的重复渲染已超过 10 倍目标，无缓存渲染约提升 4.78 倍，所有 PCM 字节回归一致。前端单测、DirectStudio、HTTP MCP、M48、构建和静态门禁通过。完整 UI 为 **70/71**，M34 的内部 `Ctrl+V` 失败可独立复现；DirectCut CLI 亦未稳定通过，故完整交付门禁仍有待处理项。

## 1. 最终性能数据

基准：24 场、60 秒、Minang、48kHz 双声道 PCM16。原始基线来自同机三轮中位数 **682.92ms**。

| 路径 | 测量方式 | 中位耗时 | 相对原始基线 |
|---|---|---:|---:|
| 无缓存渲染 | 5 个不同内容键，均执行完整合成、混音与量化 | **142.838ms** | **4.78×** |
| 相同 score 重复渲染 | 同一内容键连续 10 次，返回独立字节副本 | **1.680ms** | **406.5×** |

无缓存五轮：`149.258, 142.838, 151.074, 114.704, 138.328ms`。
重复渲染十轮：`1.680, 1.220, 1.977, 2.454, 2.292, 2.136, 1.247, 1.245, 1.234, 2.144ms`。

另一组独立冷／热测量得到冷渲染 155.823ms、重复渲染中位 1.223ms，验证了缓存路径的数量级；正式报告采用上表同进程最终基准。

## 2. 热点消除

| 指标 | 原实现 | 最终实现 |
|---|---:|---:|
| `sin/exp/pow/sqrt` 总调用 | 53,513,280 | **2,475,584** |
| 60 秒逐帧 `findIndex` | 2,880,000 | **0** |
| `Math.imul` | 8,692,320 | **2,551** |
| `DataView.setInt16` | 5,760,000 | **0** |
| 独立波形 | 13 种 | 重复项复用，单次项不建立缓存 |
| 相同 score 第二次 `Math.sin` | 1,933,140 | **0** |

主要收益来自重复波形复用、声像与速度参数预计算、LCG 按需推进、帧边界预计算、活动事件切块、整数 PCM 写入和 24 MiB 内容键 LRU。最终 WAV 缓存使用独立副本，避免调用方修改缓存内容。

按声像与闪避预计算左右声道的试验路径因耗时升至 170.62ms 已撤回，未保留高内存低收益实现。

## 3. 字节与行为兼容

| 场景 | eventCount | bytes | peak | SHA256 | 结果 |
|---|---:|---:|---:|---|---|
| 24 场／60 秒 | 232 | 11520044 | 0.78 | `bfbb6bc8bda1d8dbe3b3df5674e243542a25d4e4e963028c8a2525ea843a6713` | 一致 |
| 重叠场景／4 秒 | 24 | 768044 | 0.78 | `24926ae35b277344af3ee19fd6889cdced662158f7096401804251c78cea260b` | 一致 |

切块首版曾暴露“先删除再混音”改变过期帧顺序的问题；最终仅每块首帧保留原删除路径后，上述哈希全部恢复。缓存命中返回不同 `ArrayBuffer`，修改第二个结果的第一个 PCM 字节不会影响第一个结果。

统一 MCP 保持 152 个工具，未增加工具、依赖或工程格式分支。

## 4. 门禁结果

| 门禁 | 结果 |
|---|---|
| `pnpm test:unit` | **333/333**，88 suites，0 failed |
| `pnpm typecheck` | **PASS**，Node 与 Web 双配置 |
| `pnpm build` | **PASS** |
| `pnpm studio:selftest` | **95/95** |
| `node scripts/codegen-history-example.mjs --check` | **PASS**，3 个构建生成物同步 |
| MCP SSOT／i18n／testid | **PASS**，152/152、中文 0、emoji 0、1546 testid 冲突 0 |
| `pnpm mcp:check` | **PASS**，152 tools、5 groups、9 resources、14 aliases |
| `pnpm test:mcp:full` | **143/143**，`called=152/152 missing=none extra=none` |
| 完整 Electron UI 中 M48 | **PASS**，真实 WAV、音乐入库、时间线、布局及错误 0/0 |
| `git diff --check` | 无空白错误，仅既有行尾提示 |

## 5. 未闭环项

### 5.1 完整 UI：70/71

完整 UI 的其余 70 项通过，包含 M33、M48 和 `exceptions=0 consoleErrors=0`。M34 结果为：

```text
internalCtrlV=false
nativeBitmap=true (ready=READY:1x1 bridgePng=true node=...)
```

独立执行 `--canvas-image-paste-only` 也复现相同结果，因此当前不能归为完整流程偶发失败。原生系统位图写入、读取和落为场景节点均已成功，剩余失败是内部 `Ctrl+V` 路径。此次 PCM 改造未触及画布或剪贴板实现，本轮未修改该无关模块。

### 5.2 DirectCut CLI 原生自测

本轮多次 `pnpm selftest` 未稳定通过：

- 与其他门禁并行时退出码 `3221226505 (0xC0000409)`。
- 单独重跑得到 **380/381**，`MERGE_P2.history_film_dcut_pilot_and_roundtrip` 返回 `audit=MISSING_HISTORY_BIBLE`。
- 后续单独运行及 `DIRECTCUT_STUDIO_DISABLE_AUTOSAVE_RESTORE=1` 对照均再次以 `0xC0000409` 退出。

Windows 可见内存约 71.5 GiB，事件日志未提供可用的 DirectCut 崩溃堆栈，本机也未发现 `cdb/lldb/gdb`。目前异常根因尚未定位，不能把该项写成通过或归因于单一环境因素。DirectStudio 95/95 与 Electron HTTP MCP 143/143 已分别通过。

后续需要优先处理 M34 内部键盘粘贴和 DirectCut CLI 的历史用例异常，再重跑 `pnpm selftest` 与 `pnpm test:ui`，才能恢复完整门禁全绿。
