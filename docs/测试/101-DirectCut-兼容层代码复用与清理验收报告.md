# DirectCut 兼容层代码复用与清理验收报告

> 状态：已完成。此次为剪映兼容层的行为保持型重构，统一重复辅助逻辑并删除零调用旧代码；不改变工程格式、导入导出结果、错误回退或 152 个 MCP 工具契约。前置验收见 [测试 99](99-DirectCut-剪映高级工程双向兼容验收报告.md) 与 [测试 100](100-DirectCut-剪映加密写回与双引擎回环验收报告.md)。

## 1. 清理范围

- 在 `capcut_common` 统一字符串、数值、布尔字段读取，对象／数组空值回退，秒转微秒，路径规范化与源文件草稿根目录推导。
- 合并导入端 `text_from_material` 与导出端 `sim_text_content`，并集中 `text_content_object`：编辑场景遇到无效内容仍回退空对象；读取场景仍返回原始字符串；只有有效对象内容才写 `parsed_content`。
- 删除导入端零调用的 `utf16_code_unit_length`；保留仍在使用且语义不同的 UTF-16 边界计算。
- `capcut_import.cpp` 从 2063 行降至 1972 行，`capcut_export.cpp` 从 4815 行降至 4734 行，`capcut_common.cpp` 从 842 行增至 943 行，三份核心实现合计减少 **71 行**。
- 保留导入／导出对非有限速度值的不同处理，不强行合并；未改动语义不同的桌面同步守卫。

## 2. 回归断言

在既有 `CAPCUT_COMPAT_V2.native_common_helpers_micros_color_and_plaintext` 中补充：

- 字段类型不匹配、非有限数、空对象与空数组回退。
- 微秒取整、负数、正负无穷与 NaN。
- 普通路径、缺失深路径、嵌套 `Timelines`、非嵌套路径与空路径。
- 直接对象文本、编码对象文本、非法 JSON、合法但非对象 JSON、缺失／非字符串内容。
- `parsed_content` 哨兵在失败分支保持不变，成功分支准确替换。

## 3. 最终验证

| 门禁 | 结果 |
|---|---|
| CLI 与 Node addon Release 构建 | 通过 |
| 无引擎原生 CapCut 专项 | **120/120** |
| 剪映 5.9 / CapCut 5.7.1 原生专项 | 各 **126/126** |
| 前端单测 | **396/396**，109 suites |
| TypeScript / Electron 生产构建 | 零错误通过 |
| 桌面明文剪映专项 | **1/1** |
| 两套引擎桌面加密专项 | 各 **2/2**，`errors=[0,0]` |
| 两套引擎全量 HTTP MCP | 各 **154/154**，`called=152/152 missing=none` |
| SSOT / Stdio | **152/152**；`152 tools, 5 groups, 9 resources, 14 aliases` |
| i18n / testid | 0 硬编码中文、0 功能 emoji；1599 个静态 testid 0 冲突 |
| 发布干跑 | `DRY-RUN OK (v2.12.0)`，`forbidden=0` |
| 独立评审 | **Ready to merge: Yes**；Critical 0、Important 0 |

桌面加密专项首次执行使用相对适配器路径，Electron 工作目录导致 IPC 组合断言失败；仅在测试命令中改为绝对路径后，两套引擎均通过，生产代码未因此修改。

本轮按变更范围执行 CapCut 原生、桌面专项及全量 HTTP MCP，未重复执行与本次无关的完整原生 `pnpm selftest` 和完整 UI `pnpm test:ui`。

## 4. 独立评审与保留边界

- 评审确认字段、路径、文本回退、默认参数、异常处理及 UTF-8 转换链保持既有语义，无本轮新增悬垂引用或旧函数残留。
- 两项 Minor 测试建议已补齐对象文本、哨兵保留、非对象 JSON、空路径、缺失路径及更多时间边界断言，并重新通过上述原生专项。
- 基线 `capcut_common.cpp` 仍有 `target_name == "metaInfo"` 的 C4130 指针比较警告；不属于本次净差异，后续应独立改为字符串内容比较并补回归。
- 基线 `capcut_export.cpp` 的字幕遍历存在三元表达式临时对象与返回引用组合的生命周期风险；不属于本次净差异，后续应改为显式分支并验证空字幕工程。
- DC-F32 的 L2 配对引擎无头导出与 L3 原生 App 回读仍是独立阶段，本次清理未改变其状态。
