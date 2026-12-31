# DirectCut 角色一致性生产闭环验收报告

> 状态：已完成验收。对应 `DC-F22` 与 [计划 29](../计划/29-DirectCut-角色一致性生产闭环开发计划.md)。

## 1. 自动门禁

| 门禁 | 当前实测结果 |
|---|---|
| SSOT | `151/151`，`sha256=f392feec21a5`，`ssot_full_driven=true` |
| i18n / testid | 84 个 Studio 文件 `0` 硬编码中文、`0` 功能 emoji；200 个文件、1,492 个静态 testid，`0` 冲突 |
| DirectCut 原生 | **368/368**，`SELFTEST OK` |
| DirectStudio 原生 | **84/84**，`STUDIO SELFTEST OK` |
| Node-API 插件 | `directcut_addon` Release 构建成功 |
| 前端单测 | **286/286**，78 suites，91.37 秒 |
| TypeScript / build | 零错误通过；构建仅有 chunk 大小、动态导入和循环 chunk 警告 |
| M15 画布专项 | **1/1**，6.74 秒，`remount=true`，全部适配与连线检查通过 |
| 角色一致性 UI 专项 | **1/1**，7.17 秒，`exceptions=0 consoleErrors=0` |
| Stdio MCP | `151 tools, 5 groups, 9 resources, 14 aliases` 通过 |
| HTTP MCP E2E | **132/132**，46.33 秒，`called=151/151 missing=none`，`MCP SELFTEST OK` |
| 完整 UI | **62/62**，331.80 秒，`UI E2E SELFTEST OK`，`exceptions=0 consoleErrors=0` |
| 图标 / 发版 | `make-icon --check` 通过；`DRY-RUN OK (v2.12.0)`，扫描 377 个 staged files，`forbidden=0` |

## 2. 已落地的闭环

1. **参考集生命周期**：母版批准、参考 revision、四视图幂等挂载、文件哈希与派生引用过期；身份提示与中性定妆背景分离。
2. **逐镜角色绑定**：`characterBindings` → 显式角色 refs → 旧全局锁回退；返回实际绑定、参考预算与回退标记。五张图片参考返回 `reference_budget_exceeded`。
3. **参考编译**：`Character` 与 `RefMod` 均支持一次真实 `--refmod`，相同路径去重。
4. **本地身份 QA**：SFace 人脸身份、CLIP 全身服装、CAM++ 声纹；按镜头／Take／参考指纹防旧结果回写，报告覆盖率与不可观测状态。
5. **有界修复**：默认 dry-run，按缺陷选择修复策略，`maxAttempts=2`，第三次返回 `retry_budget_exhausted`；递归锁避免修复路径死锁，保留原始 refs、active Take 和资产。
6. **桌面操作**：Series Bible 支持母版缩略图、参考批准与 revision；画布提供逐镜预览、身份检查、修复预览与执行入口。

## 3. 真机模型与证据

模型按需下载，源码与安装包不捆绑权重。当前登记 25 个模型，本轮使用：

| 模型 | 文件字节数 | SHA-256 |
|---|---:|---|
| SFace `onnx-sface-identity` | 38,696,353 | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |
| CAM++ `onnx-campplus-speaker` | 28,281,139 | `e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25` |
| CLIP 服装模型 | 351,686,194 | `c68d3d9a200ddd2a8c8a5510b576d4c94d1ae383bf8b36dd8c084f94e1fb4d63` |

- 同一人 SFace 身份相似度：**0.9947829781710646**，`coverage=1`、`status=pass`。
- 不同人物：未通过身份匹配，返回 `identity_not_observable` / `not_observable`，未把无匹配伪报成同一人。
- 同一声音：**voiceSimilarity=1.0**，`status=pass`。
- 不同说话人：**voiceSimilarity=0.4153849187838172**，`status=warning`。
- 服装 CLIP：**85.85609447040547**，`wardrobeMethod=dino_clip`。

证据文件：[`live-result.json`](../../outputs/identity_qa/live-result.json) 与 [`voice-wardrobe-result.json`](../../outputs/identity_qa/voice-wardrobe-result.json)。

ERes2Net 未作为默认声纹模型：当前 sherpa 运行库支持 API 17，而该模型要求 API 28；本轮实际使用项目现有 ONNX Runtime 1.24.4 运行 CAM++。

## 4. UI 专项与测试时序修复

`--character-consistency-only` 覆盖母版批准、逐镜绑定、真实身份结果、两轮修复预览、第三次停止和五参考预算。最终结果：

```text
shot=true preview=1 identity=1 repair=retry_budget_exhausted budget=0 errors=0/0
1 passed, 0 failed — UI E2E SELFTEST OK
```

排查中确认原生 preview 始终返回 `requested=5`、`limit=4`、`code=reference_budget_exceeded`。专项失败来自测试导航时序：切页卸载画布弹窗，且素材页默认“全部素材”不挂载参考资产子树。测试改为等待稳定页面容器、锁状态从原生加载、重新打开弹窗及预算镜头选项出现后再断言；身份和修复计数在弹窗卸载前记录。临时 DOM 探针与调试输出已移除，清理后复验通过。

### M15 全量回归排查

首次完整 UI 为 **61/62**，唯一失败是 M15。原始异常证明首要失败点是“真实拖拽后点击 3D 预演没有完成导航”，并非原生新增节点丢失。事件取证显示按钮收到相同坐标的 `pointerdown/up`，但即时 CDP 事件流未生成 `click`；为点击辅助函数增加可选 `holdMs`，在 M15 的 3D 往返导航使用 32ms 后，真实 `click` 和页面切换恢复。用于对照的 DOM `click()` 兜底已删除，没有用它替代最终验收。

导航恢复后，又明确了 `onlyRenderVisibleElements` 的虚拟化语义：视口外节点应在适配后挂载。M15 及其专项现在先检查 `data-flow-node-count` 的完整受控节点数，再执行真实适配按钮，最后检查新增节点和边可见。这样同时验证真实导航、原生图、React 受控图和虚拟化后的真实像素，不移除大数据画布性能优化。诊断 DOM 数据集、调用包装、事件探针和额外 revision 输出均已清除；最终复验结果见本报告门禁表。

## 5. 外部参考图库调研边界

已真实调通 `anhao/ai-pose-gallery-zh` Remote MCP：角色卡 1,000、姿势 1,439（SFW 765）、服装 3,224（SFW 2,505）、人像 1,499，合计 7,162。`compose_character_recipe` 可返回人像／服装／姿势有序 URL 和中文提示词。

本轮尚未实现 `manage_reference_gallery`，也未把远端条目冒充为本地资产。已发现远端分类检索可能空返回、部分自定义中文提示词乱码；后续接入需本地校验、空结果兜底、默认 SFW、来源许可与缓存策略。Depth 仅在 ComfyUI 能力核实后使用，Tela 支持情况尚未验证。

## 6. 验收边界

`applyRepair=true` 的真实 Tela 渲染没有主动执行；当前验证修复 dry-run、第三轮停止与原资产保护，避免未经确认触发生成费用。真实渲染后的身份提升幅度、长视频多人遮挡与跨集大规模角色回归仍需独立样本和明确生成确认。

完整 HTTP MCP 为 **132/132**（`called=151/151 missing=none`），完整 UI 为 **62/62**（331.80 秒，`exceptions=0 consoleErrors=0`），Stdio MCP 与发版干跑均通过。临时身份 QA 脚本、请求 JSON、临时工程、调试 DOM／事件探针和本次指定的插件热改名文件已删除；保留上述两个真机结果 JSON 作为验收证据。`git diff --check` 无 whitespace 错误，本次变更文档的本地链接检查通过。
