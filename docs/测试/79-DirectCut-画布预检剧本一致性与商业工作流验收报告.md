# DirectCut 画布预检、剧本一致性与商业工作流验收报告

> 状态：已完成验收。对应 `DC-F19`、`DC-F20`、`DC-F21` 与 [计划 28](../计划/28-DirectCut-画布预检剧本一致性与商业工作流开发计划.md)。

## 1. 已通过的自动门禁

| 门禁 | 实测结果 |
|---|---|
| SSOT | `151/151`，`ssot_full_driven=true` |
| i18n / testid | `0` 硬编码中文、`0` 功能 emoji、`0` testid 冲突 |
| DirectCut 原生 | **366/366**，`SELFTEST OK` |
| DirectStudio 原生 | **76/76**，`STUDIO SELFTEST OK` |
| 前端单测 | **282/282** |
| TypeScript / build | 零错误 |
| HTTP MCP E2E | **132/132**，`called=151/151 missing=none` |
| M15 专项 | 多节点重挂载、fitAll/fitSelection、真实 dock、前后快捷连线全过 |
| M39 专项 | 三表生成/审计/应用与 UGC recipe 实例化全过 |

## 2. 根因与修复证据

### 2.1 画布

1. `onMoveStart` 在受控视口更新时取消 fit 动画，缩放停在第一帧。现仅真实鼠标/触摸平移取消，滚轮仍走原取消路径；专项轨迹可连续推进到目标缩放。
2. 参数 dock 在上下空间不足时覆盖端口。现按真实 DOM 卡片矩形计算，优先下方、上方，再选择不遮挡的左右侧。
3. 原生新增节点与模式切换并发刷新产生旧图覆盖。`refreshCanvasGraph` 使用单调请求序号，仅最新请求写 React 状态；每次进入画布刷新；fit 使用 `autoSync=false` 拉取原生完整图，避免手工节点被过滤。旧请求不能覆盖状态，但仍可向本次调用返回数据。`graph → nodes` 另加 revision 单调守卫，诊断确认 fit 输入不再由 5 节点回退为旧 2 节点；空图或仅导出节点的新工程会重置 revision 基线，避免旧工程 revision 阻挡 `new_project`。
4. toolbar 与 dock 同层、底部工具栏层级更低，fit 与输入模式菜单会被遮挡。现 toolbar 为 `48`、底部工具栏为 `34`、dock 为 `32`。

### 2.2 剧本与角色

- 三表 dry-run 不改工程；缺少确认会拒绝；确认后资产、镜头、字幕、三表和 DAG 在一个事务中生成，一次 Undo 恢复构建前工程。
- `resetProject` 不再调用清空历史的 `model_.reset`，而是在事务快照内替换并净化项目。
- 旧 Series Bible 默认 `consistencyLock=false`；三条外观不变量、四视图、voiceProfile 与 lock 编译可往返；缺项以 findings 暴露。

### 2.3 商业与多语言

- 实测内置模板为 **26 套**，六条 recipe 不增加模板数。
- UGC 原模板为 343 帧 / 24fps（14.29 秒），第二镜由 90 帧修正为 107 帧，合计 **360 帧 / 15 秒**。
- 自定义模板校验与实例化保持兼容，不再误报 `unknown_template`。
- 多语言配音不再固定 SAPI；唇形状态按 `dry_run/pending/done/failed/skipped` 记录，成功才写 `lipSynced=true`。
- 本地化 rough-cut 按 locale 选择配音与翻译，源工程不变；dry-run 生成五语言文件计划与 manifest。

## 3. 专项场景

### M15：真实 React Flow 与参数 dock

`--canvas-m15-only` 覆盖高媒体卡、直接原生新增 3 个节点、模式切换、fit many、fit all、fit selection、dock 与两次快捷连线，结果 **1/1 PASS**，`exceptions=0 consoleErrors=0`。

### M39：三表与商业工作流

`--workflow-innovation-only` 使用真实 CDP 输入剧本，生成 4 镜三表、审计并应用；首页先经 `set_ui_state(subview='storyboard')` 定位并清空搜索、切到全部模板，避免历史筛选记忆遮挡网格；随后打开 UGC 模板 recipe，填写产品图、校验并实例化，结果 **1/1 PASS**：
`breakdownShots=4 audit=true applied=4 recipe=ugc_15s errors=0/0`。

## 4. Tela 与发版门禁

真机 `tela doctor --json --models E:/ai/tela/models`：`ok=true`、`version=0.6.1`、`cuda_toolkit=13.4`、`l2_hints=true`、`kernel_image_ok=true`，GPU 为 NVIDIA RTX PRO 6000 Blackwell，模型目录可读写且 `missing_components=[]`。

`release:dry-run`：`DRY-RUN OK (v2.12.0)`，扫描 377 个 staged files，`forbidden=0`，未捆绑 Tela 二进制与模型权重。`make-icon --check` 与 `mcp:check`（151 tools / 5 groups / 9 resources / 14 aliases）均通过。

## 5. 最终完整 UI

最终完整 UI 回归为 **62 passed / 0 failed**，`UI E2E SELFTEST OK`，`exceptions=0 consoleErrors=0`。M15 的 fit 按钮命中为真实 `btn-canvas-fit`，M39 的 `storyboard` 合法导航、三表和 UGC recipe 全部通过；M33/M34 的系统剪贴文本与位图粘贴也通过。

NTFS 热改名生成的 `directcut_core.node.stale` 已清理。最终 `git diff --check` 无 whitespace 错误，未新增需要保留的临时探针或测试日志。
