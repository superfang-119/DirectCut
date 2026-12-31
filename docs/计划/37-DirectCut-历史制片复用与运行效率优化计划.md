# DirectCut 历史制片复用与运行效率优化计划

> 状态：代码实施及可执行门禁已完成；完整 UI 的 M33／M34 等待宿主 Windows 剪贴板恢复后复验。实测见 [测试 88](../测试/88-DirectCut-历史制片复用与运行效率优化验收报告.md)。

## 1. 目标

在历史制片与地域程序化配乐现有功能、152 个统一 MCP 工具、工程格式和界面流程保持兼容的前提下，去除重复与冲突实现，提高代码复用率，减少重复 IPC／网络探测、整库刷新、无效磁盘写入和 PCM 热点循环成本。

## 2. 实施范围

### 2.1 示例 Bible 单一来源

- 以 `apps/desktop/src/shared/historyFilmExample.json` 保存六个共享场景、史实来源、声明与原生默认 120 秒。
- `historyFilmModel.ts` 深拷贝同一 JSON 并保留 UI 默认 60 秒。
- `scripts/codegen-history-example.mjs` 在原生构建目录生成 `history_film_example.hpp`；CMake 依赖 JSON 与生成脚本，C++ 解析同一数据。
- `--check` 校验已生成头文件与 JSON 的字节同步，覆盖 CLI、Studio 和 Node 插件三个活动构建目录。

### 2.2 历史状态与引擎状态去重

- `regionalScoreRenderer.ts` 提供 `resolveRegionalHistoryContext`，常规路径只调用一次 `manage_history_film.status`。
- 仅旧工程缺少有效 `historySchedule.scenes` 时回退 `plan`；显式场景与文化参数保持有效，缺少历史 Bible 时仍返回 `MISSING_HISTORY_BIBLE`。
- 生成后复用同一 `historyBible` 写入 `historyMusic`，移除第二次 `status`。
- 前置 `getStatus` 使用 `probeOnline: false`，真实可用性继续由 `MusicStudioManager.createSong` 的既有启动与探测流程判定。

### 2.3 音乐库增量更新

- `songwritingEngine.ts` 提供 `prependMusicTrack`，统一新曲目录首和 `filePath` 去重。
- 普通生成、本地音频导入与地域生成复用该函数。
- 地域生成响应包含有效 `track` 时直接更新 Renderer 内存列表，旧后端缺少该字段时继续整库刷新。
- 当前活动曲目、非空输入与草稿不被整库刷新覆盖；原本为空的曲目和输入选择继续按既有首项逻辑补齐。

### 2.4 PCM 场景游标

- `regionalMusicEngine.ts` 用随采样时间单调前进的场景游标替代逐帧 `findIndex`。
- 仅在当前时间达到当前场景 `endSec` 且仍有后续场景时前进，保留首个匹配场景、重叠场景和末尾闪避语义。
- 活动事件增删顺序、噪声状态、PCM 布局、WAV 头、峰值归一化与量化过程保持原实现。

### 2.5 只读自动保存与死代码

- `manage_history_film` 的空动作、`status`、`audit`、`plan` 和无 `record` 的 `music` 不再标记自动保存 dirty。
- `upsert_bible`、`build`、`approve_pilot` 与 `music(record)` 继续触发后台保存。
- 删除 `studio_history_film.cpp` 已确认未使用的 `<filesystem>` 和 `<string_view>`。

## 3. 回归设计

- 示例：前端先验证 JSON 内容一致与生成器缺失失败，再验证六场景、120／60 默认时长和三份生成物同步。
- 调用序列：验证常规 `['status']`、旧工程 `['status', 'plan']`、显式参数单次 `status` 和原错误码。
- 音乐库：验证置首、同路径替换、不同路径保留和输入数组不变。
- PCM：以 Proxy 记录 `findIndex`，优化前 60 秒触发 2,880,000 次，优化后为 0；两个基准 WAV 必须保持 SHA256 完全一致。
- 自动保存：使用公开 `flush_autosave_now()` 先写盘，只读动作后等待 650ms 验证 mtime 不变，写动作后再等待并验证 mtime 改变。
- 真实链路：M48 覆盖模板、真实 Take、转写、配音、试镜、粗剪、地域 WAV、音乐页与素材库。

## 4. 交付门禁

执行示例生成物检查、MCP SSOT、i18n、testid、DirectCut／DirectStudio 原生自测、前端单测、类型检查、构建、Stdio、格式、性能、全量 HTTP MCP 和完整 Electron UI。详细命令与结果以测试 88 为准。

完整 UI 若受宿主服务影响，必须保存独立复现证据并登记待复验项，不能把专项通过或其他工具通过等同于完整 UI 全绿。
