# DirectCut 历史制片复用与运行效率优化验收报告

> 日期：2026-12-29
> 结论：本轮代码改造及相关回归均已验证；DirectCut 原生、DirectStudio、前端单测、类型检查、构建、Stdio、格式、性能、全量 HTTP MCP 与 M48 均通过。项目级完整 UI 门禁目前为 **68/71**，其中 M32 已单独复验通过，M33／M34 受宿主 Windows 剪贴板 `ExternalException` 阻塞，环境恢复后仍需重跑完整 UI。

## 1. 实施结果

| 优化项 | 实际改造 | 兼容结果 |
|---|---|---|
| 示例 Bible 双维护 | `historyFilmExample.json` 为唯一来源；TS 深拷贝，CMake 调用零依赖 Node 脚本生成 C++ 头文件 | 六场景一致；原生 120 秒、UI 60 秒；三个构建目录生成物同步 |
| 历史状态重复读取 | 新增 `resolveRegionalHistoryContext`，优先一次 `status`，旧工程才回退 `plan` | 保留显式参数、音乐记录与 `MISSING_HISTORY_BIBLE` |
| 重复引擎在线探测 | 前置 `getStatus({ probeOnline: false })` | 真实 `createSong`、离线 PCM 与显式引擎错误路径通过 |
| 生成后整库刷新 | 共享 `prependMusicTrack`；有效 `track` 直接增量更新，旧响应回退整库刷新 | 路径去重、活动曲目、输入和草稿状态保持 |
| PCM 逐帧线性查找 | 单调场景游标替代 `findIndex` | 基准和重叠场景 WAV 字节完全一致 |
| 只读操作误写盘 | 历史只读动作加入 `is_readonly_action` | 只读 mtime 不变，`music(record)` mtime 正常改变 |
| 无用原生依赖 | 删除两个未使用头文件 | 三个原生目标均编译通过 |

统一 MCP 工具保持 **152 个**，未增加工具、环境变量或工程格式分支。

## 2. 失败先行证据

- 示例测试先以 2 项失败暴露 TS／canonical JSON 文案漂移及生成器缺失，实施后 6/6 通过。
- 历史调用测试先暴露辅助函数缺失，引擎探测先暴露 `probeOnline=true`；实施后相关 9/9 通过。
- 曲目辅助函数先因不存在而失败，实施后置首、去重和不可变输入测试通过。
- PCM 优化前，60 秒音频触发 **2,880,000** 次 `findIndex`，回归以 `2880000 !== 0` 失败；优化后为 **0**。
- 自动保存测试先得到 **94/95**：只读操作前后 mtime 改变；加入只读判定后 **95/95**。
- 类型检查首次发现新辅助函数缺少 `RegionalSceneInput` 导入，补齐后 Node／Web 双 tsconfig 均通过。

## 3. PCM 字节兼容与实测性能

基准：24 场、60 秒、Minang；每三场一个静默场。优化前三轮：

```text
682.92ms, 683.40ms, 668.30ms
中位数 682.92ms
```

优化后五轮：

```text
630.04ms, 612.26ms, 619.46ms, 638.07ms, 625.78ms
中位数 625.78ms
```

中位耗时减少 **57.14ms（约 8.4%）**，约为原速度的 **1.09×**。该数据来自同机无 Proxy 的正式函数调用；Proxy 回归只用于计数，不作为性能数据。

| 场景 | eventCount | bytes | peak | SHA256 | 结果 |
|---|---:|---:|---:|---|---|
| 24 场／60 秒 | 232 | 11520044 | 0.78 | `bfbb6bc8bda1d8dbe3b3df5674e243542a25d4e4e963028c8a2525ea843a6713` | 优化前后一致 |
| 重叠场景／4 秒 | 24 | 768044 | 0.78 | `24926ae35b277344af3ee19fd6889cdced662158f7096401804251c78cea260b` | 优化前后一致 |

原始调查日志和本轮两次独立测量均得到 60 秒基准哈希 `bfbb6bc8…a6713`；早期压缩摘要中的另一值没有对应实测记录，未用于验收。

## 4. 全量门禁结果

| 门禁 | 实测结果 |
|---|---|
| `node scripts/codegen-history-example.mjs --check` | **PASS**，六场景、3 个活动构建生成物同步 |
| `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **PASS**，152/152，`max_tool_json=7981B`，`ssot_full_driven=true` |
| `node scripts/check-studio-i18n.mjs` | **PASS**，88 文件，硬编码中文 0、功能 emoji 0 |
| `node scripts/check-testid-conflicts.mjs` | **PASS**，208 文件、1546 个静态 testid，冲突 0 |
| DirectStudio CLI 构建与 `pnpm studio:selftest` | **95/95**，包含共享示例与只读自动保存回归 |
| DirectCut CLI 构建与 `pnpm selftest` | **381/381**，`SELFTEST OK` |
| Node 插件 `directcut_addon` 构建 | **PASS**，生成 `directcut_core.node` |
| `pnpm test:unit` | **330/330**，88 suites，0 failed |
| `pnpm typecheck` | **PASS**，Node 与 Web 双配置 |
| `pnpm build` | **PASS**，Electron main／preload／renderer 全部生成 |
| `pnpm mcp:check` | **PASS**，152 tools、5 groups、9 resources、14 aliases |
| `pnpm format-check` | **PASS**，色卡最大误差 1/255，H.264／HEVC 双比例及 10-bit HLG／PQ 全过 |
| `pnpm bench` | **PASS**，4K 三层合成 71.63 fps，Staging Ring 95.40 fps，静态导出 204.94 fps |
| `pnpm test:mcp:full` | **143/143**，`called=152/152 missing=none extra=none` |
| `node scripts/ui-e2e-selftest.mjs --history-film-only` | **M48 1/1**，真实 WAV 播放、音乐入库、时间线与布局全过，错误 0/0 |
| `git diff --check` | 无空白错误；仅既有行尾转换提示 |

构建过程保留了既有 Vite 分包与体积提示，不影响构建成功或本次功能路径。

## 5. 完整 UI 与剩余阻塞

### 5.1 两轮完整运行

- 第一轮：**17/18**。`interactive-matte-canvas` 在 5 秒可见性等待处超时；第二轮同一 UI.19 及后续 Wave 7 均通过，未稳定复现。
- 第二轮：**68/71**（428.65 秒）。M33、M34、M32 失败；M48、UI.11 均通过，`exceptions=0 consoleErrors=0`。

### 5.2 已复验项目

- `node scripts/ui-e2e-selftest.mjs --canvas-recovery-only`：**1/1 PASS**。真实失败定位、分组重试、视口移动及零运行时错误均通过，因此第二轮 M32 不是稳定回归。
- UI.19 交互抠图、UI.20 DirectML 追踪抠图在第二轮完整流程内均通过。

### 5.3 宿主剪贴板证据

M33 独立 `--prompt-input-only` 仍复现：

```text
written=true readText returned empty
clipboard=""
paste=false native=false/true
```

M34 在完整 UI 中表现为：

```text
nativeBitmap=false (ready=READY:0x0 bridgePng=false node=none)
```

随后在不加载 DirectCut 代码的宿主 PowerShell 中直接执行 `Set-Clipboard`／`Get-Clipboard`，两者均抛出 `System.Runtime.InteropServices.ExternalException` 并读回空字符串。`docs/测试/77` 也记录了同机裸 Electron 最小进程的相同系统级现象。

因此当前证据指向 Windows 会话剪贴板不可用。没有改动剪贴板实现或停止用户安全输入进程。待宿主恢复后必须执行：

```bash
node scripts/ui-e2e-selftest.mjs --prompt-input-only
node scripts/ui-e2e-selftest.mjs --canvas-image-paste-only
pnpm test:ui
```

在这三项通过前，完整 UI 门禁保持待复验状态。
