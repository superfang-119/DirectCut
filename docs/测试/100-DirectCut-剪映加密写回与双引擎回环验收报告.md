# DirectCut 剪映加密写回与双引擎回环验收报告（DC-F32 阶段 1）

> 状态：阶段 0／1 已完成。`output_encryption=plaintext|encrypted` 已落地，明文默认行为保持不变；剪映 5.9 与 CapCut 5.7.1 均完成真实加密／解密回环。L2 配对引擎无头导出与 L3 原生 App 回读仍为独立待验项。
> 对应 [计划 49](../计划/49-DirectCut-剪映加密写回与真机回读开发计划.md) 与 [模块设计 36](../模块设计/36-DirectCut-剪映加密写回架构设计.md)。

## 1. 交付范围

- 既有 `export` 新增 `output_encryption`、`engine_dir`、`adapter_path`、`timeout_ms`，工具总数保持 152。
- 明文导出完成后，在独立 staging 中加密主文件，明文保留 `draft_meta_info.json` 与 `Timelines/project.json`。
- 加密主文件必须为非 JSON；`open_project(encryptedDraft=require)` 重读并比较当前模型，成功后才原子改名。
- 桌面默认不勾选“输出为加密草稿”；本地 JSON 原子保存 `engineDir/adapterPath`，显式参数优先于配置。
- 失败报告包含 `outputEncryption`、独立 `roundtrip.stage`、`plaintextRoundtrip` 与真实错误，不把明文阶段成功误写成加密阶段成功。

## 2. 最终验证结果

| 门禁 | 结果 |
|---|---|
| 原生 CapCut（每套引擎） | **126/126**，其中 `CAPCUT_CRYPTO_V2` **10/10** |
| HTTP MCP（每套引擎） | **154/154**，`MCP SELFTEST OK`，`called=152/152` |
| 无引擎环境 HTTP | **152/152**；真实引擎用例明确未注册，不冒充通过 |
| UI 加密专项（每套引擎） | **2/2**，`errors=[0,0]`；无引擎环境 **1/1** |
| 既有剪映 UI 专项 | **1/1** |
| 前端单测 | **396/396**；配置相关单测 **109/109** |
| 完整原生自测 | **496 passed / 2 failed**；剩余为既有 `WAVE7` 与间歇 `MERGE_P2`，详见第 6 节 |
| DirectStudio | **95/95** |
| TypeScript / build | 零错误通过；CLI 与 Node addon Release 构建成功 |
| SSOT / Stdio | **152/152**；`152 tools, 5 groups, 9 resources, 14 aliases` |
| i18n / testid | 0 硬编码中文、0 功能 emoji；1599 个静态 testid 0 冲突 |
| 发布干跑 | `DRY-RUN OK (v2.12.0)`，`forbidden=0` |
| 最终独立评审 | **Approved** |

本轮执行的是 CapCut 相关 UI 专项，未重新执行完整 `pnpm test:ui`；此前完整基线为 69/71，M33／M34 为独立宿主剪贴板问题。

## 3. 双引擎真实回环

适配器 SHA-256：`3f60a95c30977b7deb10e0c282d8e4e9669318380c469be9055dd9282f0bac7e`。

剪映 5.9 引擎 SHA-256：`fbeffc14379871dbbb0ee7e5f4ecd88407063753d6000a9a481cf7019f4d9974`。

CapCut 5.7.1 引擎 SHA-256：`2d07a6d79c567935f8c4a098c91164784842b862130859681e1ddd14916a2efb`。

两套引擎分别验证：

- 根布局和嵌套 `Timelines` 布局均可加密导出，主文件为非 JSON，侧车与 `Timelines/project.json` 保持明文。
- `roundtrip.ok=true`、`plaintextRoundtrip.ok=true`，`nativeReadback=unverified`、`l2=unpaired`、`l3=unverified`。
- 使用全新隔离 `McpEngine` 执行 `open_project(encryptedDraft=require)`，得到 `documentWasEncrypted=true`、`wasEncrypted=true`、`metaWasEncrypted=false`，素材、片段、字幕与时间语义一致。
- 两次 `-ec` 的密文 SHA-256 不同，`-dc` 后规范化 JSON 相等，符合随机 IV。
- 源目录哈希不变，目标重复导出拒绝，临时目录与 `.tmp` 残留为零。
- 近 `MAX_PATH` 父目录边界下，短明文／加密 staging 均可完成导出和重导入。

## 4. 桌面与配置

- 复选框初始关闭，切换格式后强制恢复关闭，避免用户未重新确认就执行加密。
- `engineDir` 输入失焦原子保存；真实目录选择取消不修改配置。
- 显式空字符串、空白字符串和非法类型均原样传给原生校验，不被本地配置或默认适配器覆盖。
- 主进程内部调用、桌面 IPC 与 HTTP MCP 三处导出参数注入一致。
- 成功面板显示 `outputEncryption`、`roundtrip.ok`、`nativeReadback=unverified`；请求加密但报告不是 encrypted 时按失败处理。

## 5. 独立评审修复

- 显式参数由非空判断改为属性存在判断，保证显式参数优先。
- 加密失败统一携带独立 `roundtrip.stage` 与 `ok=false`，不再误用明文回读结果。
- 复选框通过 `[format]` effect 重置，并增加先勾选再切换格式的真实 UI 断言。
- 明文与加密 staging 均使用短随机名，补充近 `MAX_PATH` 用例。
- 清理失败交给 guard 析构重试；明文默认测试验证父目录只剩目标子目录。
- 最终净 diff 共 19 个文件，包含生成的 `mcp_generated_catalog.hpp` 与配置测试，评审已通过。

## 6. 独立既有问题与后续门禁

- `WAVE7.CHATTERBOX...` 仍为 `real_tok=0`，属于本轮前既有失败。
- `MERGE_P2` 在外部共享 `StudioWorkspace` 时间歇失败；HTTP full 四轮均通过。
- 一次 `pnpm selftest` 包装器在全部 V1/V2 通过后出现未复现的 `0xC0000409`，直接 CLI 完整复跑只剩上述两个既有失败。
- 本轮未修改无关 WAVE7、MERGE_P2 或宿主剪贴板逻辑。

后续仍需独立完成：L2 配对引擎无头导出、L3 原生 App 隔离打开／另存／导出、速度曲线与蒙版几何采样。完成前，`nativeReadback` 保持 `unverified`。
