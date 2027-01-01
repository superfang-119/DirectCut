# DirectCut v3.0.0 Agent 开发交接与续作指南

> **用途**：将当前仓库安全、可验证地交接给下一位开发 agent。
> **最近更新**：2027-01-01
> **当前版本**：DirectCut `3.0.0`
> **当前主分支提交**：`abb47941942e5f603fd6000245908fcc1a7245aa`
> **适用范围**：功能开发、Bug 修复、性能优化、测试、构建与发布续作。

---

## 1. 先读什么

按以下顺序建立上下文，不要从旧总结直接推断当前实现：

1. 仓库根目录 [AGENTS.md](../../AGENTS.md)：工程红线、测试范围、兼容性与提交规则。
2. 本文：当前发布状态、近期跨平台修复和待办入口。
3. [文档总索引](../INDEX.md)：当前工具数量、目录状态和全库文档入口。
4. [v3.0.0 升级总结](../总结/39-DirectCut-v3.0.0-九页面创作工作台与全栈互通升级总结.md)：本轮主要能力与发版验收。
5. [待开发功能与竞品差距需求清单](../需求/17-DirectCut-待开发功能与竞品差距需求清单.md)：新需求的唯一登记入口。
6. 按任务阅读对应模块设计、计划和最新测试报告。

版本冲突时，以当前代码、`AGENTS.md`、`schemas/mcp-tools.ssot.json` 和最新实测为准。`docs/AI_AGENT_GUIDE.md` 的部分版本号和工具计数仍停留在旧版，不能用它覆盖当前事实。

---

## 2. 当前交接状态

### 2.1 发布与源码状态

- 正式 Release：<https://github.com/superfang-119/DirectCut/releases/tag/v3.0.0>
- 最终 Release CI：<https://github.com/superfang-119/DirectCut/actions/runs/53026863945>
- Release CI 中预检、Windows、macOS、Ubuntu 四个 job 均为 `success`。
- CI 已生成 `directcut-win`、`directcut-linux`、`directcut-mac` 三组构建产物。
- 本地 `HEAD` 与 `origin/main` 均为 `abb4794`，交接时工作区干净。
- 公开 `v3.0.0` 标签和已发布资产不重写；后续 CI 兼容修复保留在 `main` 历史中。

macOS／Linux 当前证据是**真实编译与安装包构建成功**，不等同于两个平台的真机功能验收。首次对外提供对应安装包前，必须另做启动、原生插件加载、MCP、动态库解析和核心图片／视频／剪辑流程验证。

### 2.2 当前能力基线

- 唯一桌面应用：`apps/desktop`，包名 `@directcut/desktop`。
- 九个一级任务页面：首页、素材、创作、图片、视频、剪辑、音乐、声音、交付。
- 统一 MCP：`152` 个主工具、`5` 个分组、`9` 个 Resources、`14` 个兼容别名。
- 分组：`edit[61] / studio[47] / media[12] / export[8] / system[24]`。
- 仅剪辑模式：`105` 个工具，冷启动不得探测或初始化 Tela。
- 工程兼容：`.dcut` v2、`.room`、历史 `.dstudio`／`.dstudio.zip`。
- 默认／最低 Tela：`v0.6.1`，按驱动选择 `cu134`／`cu128`，模型与引擎按需下载。

### 2.3 发版实测基线

| 门禁 | 已确认结果 |
|---|---|
| 原生自测 | `488/488`，`SELFTEST OK` |
| DirectStudio | `95/95` |
| 前端单测 | `396/396`，109 suites；类型检查与生产构建通过 |
| 双引擎 HTTP MCP | 剪映与 CapCut 各 `154/154`，`called=152/152 missing=none` |
| 完整桌面 UI | `71/71`，`exceptions=0 consoleErrors=0` |
| SSOT | `152/152`，`sha256=48451a46099b` |
| 历史示例 | 6 场景、3 个生成物同步 |
| i18n / testid | 90 个 Studio 文件零硬编码中文、零功能 emoji；1599 个静态 testid 零冲突 |
| 发布干跑 | `DRY-RUN OK (v3.0.0)`，`forbidden=0` |
| 格式与性能 | 发布基线 `FORMAT_CHECK OK`、`BENCH OK`；后续相关改动必须重新实测 |

这些数字只代表上述提交和当轮环境。新改动必须重新运行其覆盖范围内的检查，不得复制历史结果充当新证据。

### 2.4 已发布 Windows 资产

| 文件 | 大小 | SHA-256 |
|---|---:|---|
| `DirectCut-3.0.0-win-x64-setup.exe` | 204.93 MiB | `ae3028abdf20b4e51c9a80766b32ea99183c7aad9844998222a03b3b233b2369` |
| `DirectCut-3.0.0-win-x64-portable.exe` | 184.86 MiB | `336af02fbf4f8e10101a200caaf691cf954b4368184527be916e0a00832db83f` |

两个大文件已执行线上回下载逐字节比对；便携包真实启动后报告 `3.0.0` 和 152 个工具。后续若修改影响 Windows 行为，必须重新打包、重算大小／哈希并更新发布资料；不要静默覆盖现有资产。

---

## 3. 新 agent 开工流程

### 第一步：确认现场

在仓库根目录执行：

```bash
git status --short
git rev-parse HEAD
git rev-parse origin/main
git log -5 --oneline
node -p "process.version"
pnpm --version
```

同时确认：

- 用户本轮明确要完成的任务和验收条件。
- 是否存在其他未提交改动；有改动先读 diff，不覆盖、不恢复、不清理。
- 子目录是否有更具体的 `AGENTS.md`。
- 相关模型、引擎、字体、硬件和测试媒体是否实际可用。
- 当前版本、工具数和测试基线是否已经变化。

### 第二步：限定工作包

一次只处理一个可独立验收的工作包：

1. 写清目标、涉及文件、行为变化和回退边界。
2. 优先复用现有工具、主进程服务、原生引擎和共享模型。
3. 默认先跑专项测试；用户明确要求或发版前才执行全量门禁。
4. 新增用户可见能力时，先登记 SSOT，再生成 C++／TS 编目并补真实 MCP／UI 回归。
5. 不通过删除断言、跳过真实失败或缩窄交付范围制造“通过”。

### 第三步：交付前核对

- 真实功能路径已执行，而不只是 import、编译或静态检查。
- 失败日志已读到根因；已确认与假设分开陈述。
- 新文件、测试输出和临时缓存已检查；不需要的产物不进入提交。
- 旧注释、文档和索引已随行为同步。
- 只有用户明确要求时才提交、推送、打包或发布。

---

## 4. 代码地图

| 范围 | 入口 |
|---|---|
| 工程规则 | `AGENTS.md` |
| 能力唯一真源 | `schemas/mcp-tools.ssot.json` |
| 桌面主进程 | `apps/desktop/src/main/` |
| 桌面壳与全局交互 | `apps/desktop/src/renderer/src/App.tsx`、`shell/`、`hooks/` |
| 九页面与业务视图 | `apps/desktop/src/renderer/src/stages/`、`studio/`、`components/` |
| 跨端共享模型 | `apps/desktop/src/shared/` |
| 核心工程与兼容 | `native/core/`、`native/studio/` |
| 媒体、文本与导出 | `native/media/` |
| WebGPU 合成 | `native/gpu/` |
| AI、识别与增强 | `native/ai/` |
| 音频与音乐底层 | `native/audio/` |
| MCP 实现 | `native/mcp/`、`native/studio_mcp/` |
| CLI 与属性测试 | `native/cli/` |
| 唯一 Node-API 插件 | `native/addon/` |
| 自动化与发版 | `scripts/` |
| 特效与引擎目录 | `resources/fx-packages/`、`resources/engines/` |

### 必须保持的架构约束

- `McpEngine` 内部的 `StudioMcpEngine` 与主进程 `TelaEngineManager` 保持懒初始化。
- React 与原生状态同步继续使用 `localSyncSeqRef / syncedSeqRef` 单调版本守卫，禁止倒灌滞后快照。
- 新增环境变量以 `DIRECTCUT_*` 为主，按既有约定兼容旧变量。
- 不写注册表；本机状态使用受控的本地配置文件。
- 不创建第二套平行资产库、工程状态源或 MCP 工具编目。
- 生产代码不硬编码本机绝对路径、凭据或用户目录。

---

## 5. 本轮跨平台与发布修复清单

下一位 agent 在修改这些区域前，应先理解已经解决的问题：

| 文件 | 已落地修正 |
|---|---|
| `native/media/src/text_renderer.cpp` | 15 套语言预设移入全平台共享作用域；`std::lround` 与 `10L` 保持相同 `long` 类型 |
| `native/core/src/capcut_crypto.cpp` | 文件时间计数显式转换为 `long long`，兼容 Apple libc++ 的 `__int128` 表示 |
| `native/mcp/include/directcut/mcp_engine.hpp`、`native/mcp/src/mcp_engine.cpp` | `DispatchOptions` 默认实参显式提供四个字段，规避 Clang 对嵌套类型成员默认初始化的限制 |
| `native/cli/src/property_tests.hpp` | lambda 显式返回 `nlohmann::json`；依赖上下文使用 `.template get<std::string>()` |
| `native/addon/CMakeLists.txt` | 同时设置 `RUNTIME_OUTPUT_DIRECTORY` 与 `LIBRARY_OUTPUT_DIRECTORY`，确保 Unix 插件进入 `Release` 清单目录 |
| `scripts/prepare-node-headers.mjs` | 用 `curl`／`tar` 准备 cmake-js 默认缓存，校验 SHA-256，处理 Windows 反斜杠路径并支持缓存命中 |
| `scripts/ui-e2e-selftest.mjs` | `M32` 点击等待统一使用 `DEFAULT_WAIT_MS`，失败时输出节点、dock、按钮和 alert 状态 |
| `.github/workflows/release.yml` | 三平台编译与打包、Node 头文件有限重试、macOS arm64 门禁、缺插件硬失败、正确 electron-builder 配置路径、未签名 macOS 环境清理 |
| `apps/desktop/package.json` | 增加 DEB 所需 `homepage` |

### 发布 CI 的分层边界

- Release CI 负责公共 runner 可稳定执行的预检、三平台编译、桌面构建和安装包生成。
- 真实 GPU／DirectML、模型、字体和完整硬件像素验收由兼容真机承担。
- Windows 公共 runner 的 Microsoft Basic Render Driver 曾使常规 CI 的 3 个 GPU 像素断言失败并终止。不要把完整 `--selftest` 原样加回 Release CI 来替代真机验收；如需公共 runner 全量自测，应独立设计 CPU／软件渲染分层。
- 当前 macOS Release 目标为 arm64。新增 x64 前必须分别构建匹配的 CLI 与 `.node`，不能复用 arm64 二进制。

---

## 6. 常用验证命令

### 6.1 静态门禁

```bash
node scripts/codegen-mcp-schema.mjs --check --strict-cpp
node scripts/codegen-history-example.mjs --check
node scripts/check-studio-i18n.mjs
node scripts/check-testid-conflicts.mjs
node scripts/check-file-size.mjs
```

### 6.2 原生构建与测试

```bash
pnpm build:native
pnpm build:addon
pnpm selftest
pnpm studio:selftest
```

要求串行执行两个原生构建。涉及色彩、编解码或 4K60+ 性能时另跑：

```bash
pnpm format-check
pnpm bench
```

真实模型测试应使用独立 `DIRECTCUT_CACHE_DIR`，并按实际安装位置注入 `DIRECTCUT_MODELS_DIR`／`DIRECTCUT_ONNXRUNTIME_DLL`。不要把本机路径写入仓库。若用户桌面窗口锁住插件，可热改名旧文件后重建：

```bash
mv native/build-addon/Release/directcut_core.node \
  "native/build-addon/Release/directcut_core.stale-$(date +%s).node"
```

不得强杀用户已打开的桌面窗口。

### 6.3 前端、MCP 与 UI

```bash
pnpm test:unit
pnpm typecheck
pnpm build
pnpm mcp:check
pnpm test:mcp
```

涉及编码、渲染、合成或导出格式时使用：

```bash
pnpm test:mcp:full
```

涉及桌面布局、九页面壳层、主题、多语言、弹窗或交互时使用：

```bash
pnpm test:ui
```

完整 UI 需要正常显示与输入环境。M32 等含真实子进程的用例应串行验收，避免与其他重型 GPU 测试并行造成资源竞争。

### 6.4 Node 头文件准备

```bash
node scripts/prepare-node-headers.mjs
```

可用 `DIRECTCUT_NODE_HEADERS_DIR` 指向隔离测试目录。脚本会复用 cmake-js 的默认缓存结构，不改变实际编译参数。

### 6.5 发版检查与 CI

```bash
node scripts/make-icon.mjs --check
pnpm release:dry-run
gh workflow run release.yml --ref main -f publish=false -f allow_unsigned=true
gh run watch <RUN_ID> --exit-status
```

上述 `workflow_dispatch` 只生成 CI 构建产物，不覆盖正式 Release。正式发布、重新打包和资产覆盖必须由用户明确要求。

---

## 7. 合规与操作红线

1. 安装包和源码不得捆绑 `tela.exe`、`videoeditor.dll`、`tela_w4a4` 或大模型权重。
2. 下载引擎或模型必须保留许可确认、体积说明和明确用户授权。
3. 对外文案遵守现有脱敏要求；作者统一为 `方知微 (Fang Zhiwei) (@superfang119)`。
4. 不擅自引入依赖；先确认 manifest、lockfile 和项目现有用法。
5. 不执行 `git reset --hard`、强制移动公开标签或改写 Release 历史。
6. 不为通过检查而删除测试、放宽真实像素断言或隐藏控制台错误。
7. 未经用户明确要求，不调用子代理，不提交、不推送。
8. 新增文档放入对应分类目录，并同步该目录及 `docs/INDEX.md` 索引。
9. **禁止巨型文件**：新增前端/样式/脚本与测试单文件不超过 `800` 行，新增 C++20/WGSL 源码不超过 `1,000` 行（自动生成物与纯数据 Schema 除外）；严禁继续向历史超标巨型文件（如 `native/cli/src/main.cpp`、`App.tsx`、`main/index.ts`、`scripts/ui-e2e-selftest.mjs`）堆砌新代码，新增能力与测试必须拆为独立子模块后在入口薄装配。

Windows 推送如遇 GitHub CLI 凭据路径含空格，按仓库既定方式执行：

```bash
git -c "credential.https://github.com.helper=" \
  -c 'credential.https://github.com.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential' \
  push origin main
```

---

## 8. 后续工作入口

### 8.1 产品需求

从 [需求 17](../需求/17-DirectCut-待开发功能与竞品差距需求清单.md) 选择并重新核对当前代码：

- P0 设计候选：`DC-F01` AI 运动补帧、`DC-F02` 人像美颜。
- P1 增强候选：`DC-F04` 智能镜头分割、`DC-F05` 语义音效匹配、`DC-F06` 素材与包装库、`DC-F07` 口播与人声美化。
- P2 的投稿、云协作、移动端和模板生态必须先做范围与授权评审。

### 8.2 工程与兼容性

- `DC-F32`：L0／L1 与加密写回已完成；L2 配对引擎无头导出和 L3 原生 App 回读仍是独立专项。当前 `nativeReadback=unverified`，不得改写为已验收。
- `native/core/src/capcut_common.cpp`：独立处理 C4130 字符串指针比较警告，改为内容比较并补回归。
- `native/core/src/capcut_export.cpp`：独立核查字幕遍历中临时对象与引用组合的生命周期风险，覆盖空字幕工程。
- macOS／Linux：增加真机启动和运行时动态库验收，再决定是否对外发布对应安装包。
- 常规 CI：为无真实 GPU 的 runner 设计可维护的测试分层，不用放宽断言掩盖软件渲染差异。

### 8.3 旧计划续作

[计划 26](../计划/26-DirectCut-任务式UI与创作闭环优化实施及Agent交接计划.md) 记录任务式 UI 的早期工作包和历史快照。继续其中未完成项时，必须重新读取九页面现状并更新实施范围，不能恢复旧六页面结构或旧工具计数。

---

## 9. 交接回复格式

### 开工时

```text
已读 AGENTS.md 与培训 09。
当前 HEAD：<实际提交>；工作区：<干净／已有改动摘要>。
本轮任务：<用户任务>。
计划修改：<文件范围>。
验收：<专项命令与真实场景>。
```

### 交付时

```text
完成：<实际行为结果>。
修改：<文件与关键位置>。
验证：<当轮命令、通过计数和真实场景>。
提交：<提交号；未提交则明确说明>。
剩余：<仍需用户或其他平台完成的事项>。
```

不得把“已写代码”“编译通过”或“历史测试通过”表述为“本轮功能已验收”。

---

## 10. 可直接交给下一位 agent 的引导词

```text
你接手 DirectCut 当前 main 的开发。先阅读仓库 AGENTS.md 和
docs/培训/09-DirectCut-v3.0.0-Agent开发交接与续作指南.md，
再执行 git status --short、git log -5 --oneline 确认现场。
按当前代码而非旧文档推断能力，保护所有现有改动，不擅自提交或推送。
先复述本轮任务、修改范围和验收方式，再开始实施。
本轮具体任务：<在这里填写用户任务>。
```
