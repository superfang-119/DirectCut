# DirectCut 画布 5.0 模型与 Tela 设置优化验收报告

> 日期：2026-12-30
> 状态：新模型、Tela 设置与完整 UI 验收已完成。原生语音分词断言的既有失败独立保留。

## 1. 实现内容

- 图片页新增画布 5.0 Pro／Lite 独立模型卡，默认 2K，Pro／Lite 均开放 4K。
- `generate_asset_image` 新增两个预设并映射到 CLI 规范模型 ID；生成历史和资产标签保留预设 ID。
- 三个画布 CLI 模型全部豁免本地 GPU 串行锁，本地 Tela 模型继续加锁。
- Tela 设置新增共享折叠组件：安装选项、版本详情、模型预设、能力表、自定义导入、存储高级项和网络配置分区收纳；下载队列保持可见。

## 2. 实测结果

| 检查 | 结果 |
|---|---|
| 前端单测 | **361/361，97 suites，0 failed** |
| 实时模型目录 | Pro：`seedream_5.0_pro`，1.5K／2K／4K；Lite：`seedream_5.0_lite`，2K／4K |
| GPU 锁单测 | 三个画布 CLI 预设均不获取锁；`h3_image` 继续获取锁 |
| 图片模型单测 | 新增两个模型默认均为 2K |
| `CANVAS_CLI.image_5_0_pro_and_lite_presets_dry_run` | 两个预设均 `ok=true dry=true`，返回各自预设 ID |
| 全量 HTTP MCP | **146/146，56.72s**，`called=152/152 missing=none extra=none` |
| `UI.02` Tela 设置 | `telaDisclosures=true`，全部分区默认折叠及展开后控件通过；`telaQueueBtns=true` |
| M36 图片页 | `canvasCli50ProAndLiteCards=1(pro=true/4k=true lite=true dry=true/true)` |
| 完整 Electron UI | **71/71，388.69s**；`exceptions=0 consoleErrors=0` |
| DirectStudio 自测 | **95/95** |
| 原生自测 | **381/382**；仍为 `WAVE7.CHATTERBOX...` 的 `real_tok=0` |
| SSOT 与 testid | **152/152**，sha256=`69b34a5d73b8`；1555 个静态 testid，0 冲突 |
| 发版干跑 | `DRY-RUN OK`，386 个 staged 文件，`forbidden=0` |

## 3. 边界

- Pro／Lite 未执行真实付费生成，只验证实时目录、MCP 与真实 CLI dry-run。
- 最终完整 UI 为 **71/71**，此前出现过的 M32 超时已在自然复验中恢复通过，新模型与 Tela 设置断言全部通过。
- 原生语音分词断言既有失败与本次改动路径无关。
