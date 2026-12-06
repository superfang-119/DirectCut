# OpenEditroom 快捷键与中文 IME 交互规格（v1.0.0）

> **适用范围**：Electron 桌面端全窗口快捷键调度（`apps/desktop/src/renderer/src/App.tsx`）、双层 Canvas 时间轴交互（`TimelineCanvas.tsx`）、Magic AI 导演栏 `@` 提及输入（`MagicBar.tsx`）及 Windows / macOS / Linux 三端键位统一映射。

---

## 1. 跨平台修饰键约定

| 语义修饰键 | Windows / Linux | macOS | 代码判定方式 |
|---|---|---|---|
| 主命令键 (`Mod`) | `Ctrl` | `⌘ (Command)` | `const mod = e.ctrlKey \|\| e.metaKey` |
| 辅助功能键 (`Shift`) | `Shift` | `⇧ (Shift)` | `e.shiftKey` |
| 选项键 (`Alt`) | `Alt` | `⌥ (Option)` | `e.altKey` |

> **设计原则**：在 Windows / Linux 上默认以 `Ctrl` 替代 macOS Editroom 的 `⌘`，同时通过 `e.ctrlKey || e.metaKey` 保持三端代码零分叉，避免与浏览器/系统键位冲突。

---

## 2. 完整快捷键矩阵

### 2.1 播放控制与 J/K/L 梭播导航

| Windows / Linux | macOS | 功能说明 | 状态机与边界行为 |
|---|---|---|---|
| `Space` | `Space` | 播放 / 暂停切换 | 阻止页面默认滚动；播放时重置并锁定 WASAPI 音频主时钟 |
| `L` | `L` | 正向梭播 / 逐级提速 | 停止时按 `L` 以 `1x` 正向播放；连续按 `L` 依次升档 `1x → 2x → 4x` |
| `K` | `K` | 停止梭播 / 立即暂停 | 清零梭播速度档位并停在当前播放头 |
| `J` | `J` | 逆向梭播 / 倒放步进 | 正向播放时降档或转为逆向倒放步进，支持连续加档快速回退 |
| `←` (`ArrowLeft`) | `←` | 播放头后退 1 帧 | 步长 `1 / project.fps`，钳位 `>= 0` 并即时刷新 GPU 预览帧 |
| `→` (`ArrowRight`) | `→` | 播放头前进 1 帧 | 步长 `1 / project.fps`，钳位 `<= totalDur` 并即时刷新 GPU 预览帧 |
| `Shift + ←` | `⇧ + ←` | 播放头后退 1 秒 | 步长 `-1.0s`，用于粗定位与台词回听 |
| `Shift + →` | `⇧ + →` | 播放头前进 1 秒 | 步长 `+1.0s` |
| `Home` | `Home` / `Fn+←` | 跳至工程起点 (`00:00:00:00`) | 自动暂停梭播并刷新预览 |
| `End` | `End` / `Fn+→` | 跳至工程末尾 (`projectDuration`) | 自动暂停梭播并刷新预览 |

### 2.2 工具切换与核心非线性编辑

| Windows / Linux | macOS | 功能说明 | 底层对应原语 / 行为 |
|---|---|---|---|
| `V` | `V` | 切换至选择工具 (`select`) | 默认拖拽、裁剪、框选模式；同步回写 C++ `uiState.tool` |
| `C` | `C` | 切换至刀片工具 (`blade`) | 时间轴点击片段位置即刻执行单点切分 |
| `B` | `B` | 在播放头位置切分片段 | 调用 `splitProjectAt` / `split_at`；有选中项时仅切分选中项及其 `linkID` 联动项，否则切分播放头下所有未锁定片段 |
| `Q` | `Q` | 波纹裁剪片段首部至播放头 | 调用 `ripple_trim_head`：裁去播放头左侧部分并将该片段及下游片段左移补齐空隙（跳过锁定轨，支持 `linkID` 联动） |
| `W` | `W` | 波纹裁剪片段尾部至播放头 | 调用 `ripple_trim_tail`：裁去播放头右侧部分并将下游片段左移补齐空隙（跳过锁定轨，支持 `linkID` 联动） |
| `Delete` / `Backspace` | `Delete` / `⌫` | 删除选中片段（留空隙） | 连同 `linkID` 联动音视频片段一起删除，保留时间轴原位空隙 |
| `Shift + Delete` / `Shift + Backspace` | `⇧ + ⌫` | 波纹删除选中片段（自动闭合空隙） | `removeClipsFromProject(..., ripple=true)`，同轨下游片段按洞右向左顺序精准左移 |
| `Ctrl + D` | `⌘ + D` | 复制选中片段 | 在同轨尾部或紧邻位置克隆选中片段（重新生成 UUID 与独立 `linkID`） |
| `D` | `D` | 切换选中片段静音状态 | 在正常增益与静音之间快速切换，支持单步 `Ctrl+Z` 撤销 |
| `S` | `S` | 开关磁吸吸附 (`Snap`) | 控制拖拽/裁剪时对播放头、片段边缘与标记的磁吸对齐 |
| `R` | `R` | 开关粘性边界 (`Sticky Edges`) | 控制尾端拖拽是否携带相邻下游片段链并执行 24 步二分防碰撞 |

### 2.3 标记、入出点与区间管理

| Windows / Linux | macOS | 功能说明 | 底层对应行为 |
|---|---|---|---|
| `M` | `M` | 在当前播放头添加标记 (`Marker`) | 追加 `{ id, time, name, tint: "yellow" }` 到 `project.markers` |
| `I` | `I` | 设置序列入点 (`inPoint`) | 将 `project.inPoint` 设为当前播放头时间（驱动循环播放与区间导出） |
| `O` | `O` | 设置序列出点 (`outPoint`) | 将 `project.outPoint` 设为当前播放头时间 |
| `X` | `X` | 清除入点与出点 | 重置 `inPoint = undefined`、`outPoint = undefined` |

### 2.4 工程、多 Tab、历史与 AI / 帮助面板

| Windows / Linux | macOS | 功能说明 | 底层对应行为 |
|---|---|---|---|
| `Ctrl + Z` | `⌘ + Z` | 撤销（最高 200 步） | 弹出价值快照栈并保留媒体库 `project.assets` 不丢素材 |
| `Ctrl + Shift + Z` | `⌘ + ⇧ + Z` | 重做 | 从重做栈恢复快照并递增 `localSyncSeqRef` |
| `Ctrl + N` | `⌘ + N` | 新建空白工程 Tab | 在顶部标签栏新增独立 Tab（独立工程、Undo/Redo 栈与播放头） |
| `Ctrl + O` | `⌘ + O` | 打开 `.room` / `.cutplay` 工程 | 弹出文件选择框，在新 Tab 或当前空白 Tab 载入并解析相对路径 |
| `Ctrl + S` | `⌘ + S` | 保存工程 | 已绑定磁盘路径时经 `project:save-silent` 原子静默写盘（`.tmp` + `renameSync`）；未绑定路径时弹“另存为”对话框 |
| `Ctrl + I` | `⌘ + I` | 导入本地媒体文件 | 弹出多选对话框，经 C++ 多线程 `probeMediaBatchAsync` 毫秒级入库 |
| `Ctrl + K` | `⌘ + K` | 唤起 / 收起 Magic AI 导演栏 | **唯一允许在任意焦点（非 IME 组合态）下全局生效的快捷开关**；同步至 MCP `uiState.modal = "magic"` |
| `?`（即 `Shift + /`） | `?` | 打开 / 关闭快捷键速查弹窗 | 展示完整分组快捷键速查卡，同步至 MCP `uiState.modal = "shortcuts"` |
| `Esc` | `Esc` | 层级关闭 / 取消 | 优先级：① 关闭 `@` 提及补全菜单 → ② 关闭活动弹窗（快捷键/导出/MCP/MagicBar/右键菜单）→ ③ 取消当前选中状态 |

---

## 3. 中文 IME（及 CJK 输入法）严格隔离与交互规格

Windows 微软拼音、搜狗、小狼毫（Rime）、macOS 简体拼音及 Linux fcitx5/IBus 在输入中文时，会频繁触发 `Space`、`Enter`、`Backspace`、`ArrowUp/Down/Left/Right`、`Escape` 及字母键。为彻底杜绝“打中文选字时误触发播放/切分/删除或提前提交 AI 指令”，全应用执行 **四重刚性防线**：

### 3.1 全局快捷键焦点与组合态门禁（`App.tsx`）
1. **第一门禁 — IME 组合态拦截**：在全局 `keydown` 处理器最顶部检查：
   ```ts
   if (e.isComposing || e.keyCode === 229) return
   ```
   凡处于输入法组词/选字状态，全局快捷键（含 `Ctrl+K`、单字母键、方向键、回车、空格）一律直接放行给操作系统 IME，**禁止调用 `e.preventDefault()`**。
2. **第二门禁 — 输入控件焦点隔离**：除已通过组合态检查的 `Ctrl+K` 之外，只要事件目标属于可编辑元素：
   ```ts
   const target = e.target as HTMLElement | null
   const tag = target?.tagName
   if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
   ```
   全部单键快捷键（`Space` / `J/K/L` / `Q/W` / `V/C/B` / `Delete` / `?` 等）一律静默退出，确保在素材搜索框、Text 标题内容框、Captions 覆写框、文件夹重命名框和 MagicBar 输入中文时零误触。

### 3.2 Magic AI 导演栏 `@` 提及与中文 IME 状态机（`MagicBar.tsx`）
`MagicBar` 维护显式组合态引用 `isComposingRef`，与浏览器原生事件形成双保险：

| 生命周期事件 | 行为规范 |
|---|---|
| `onCompositionStart` | 立即置 `isComposingRef.current = true`；冻结 `@` 提及弹层更新，避免拼音字母 `pin'yin` 造成菜单闪烁 |
| `onChange` | 实时更新 `prompt` 受控值保证输入框回显流畅；**仅当 `!isComposingRef.current` 时**才调用 `extractAtQuery(val, caret)` 刷新 `@` 候选列表 |
| `onCompositionEnd` | 置 `isComposingRef.current = false`；立即读取提交后的最终中文字符与 `selectionStart`，重新执行 `extractAtQuery`（兼容中文标点后紧接 `@` 或输入 `@clip:开场` 中文素材名搜索） |
| `onKeyDown` | 顶部强制校验 `if (isComposingRef.current \|\| e.nativeEvent.isComposing \|\| e.keyCode === 229) return`；仅在非组合态下响应 `ArrowUp`/`ArrowDown` 选候选、`Enter`/`Tab` 确认补全、`Enter` 提交运行与 `Esc` 逐层关闭 |

### 3.3 `@` 提及词法触发与中英混排规则
- **触发条件**：光标前最近的 `@` 位于行首或紧跟空白字符（`at === 0 || /\s/.test(before[at - 1])`），且 `@` 至光标间不含空白符。
- **6 类实时实体补全**（最多展示前 8 条，支持中英文子串模糊匹配 `token` 与 `detail`）：
  1. `@playhead` — 当前播放头精确秒数
  2. `@selected` — 当前选中片段
  3. `@track:V1..Vn` / `@track:A1..An` — 视频/音频轨
  4. `@marker:<名称>` — 时间轴标记（空格自动折叠为 `_`）
  5. `@clip:<名称>` — 时间轴上已有片段（支持中文标题名与文件名）
  6. `@media:<名称>` — 媒体库素材（支持中文文件名）
- **插入光标恢复**：补全插入后自动追加一个尾部空格并将光标精准定位至 `mentionState.start + token.length + 1`，便于用户无缝继续输入中文指令（例如：`在 @playhead 加标题 "夏日海岸"`）。

### 3.4 2 秒自动保存与文本编辑防干扰
- 多 Tab 工程在已绑定磁盘路径且进入 `dirty` 状态时，启动 `2000ms` 防抖静默保存（`project:save-silent`，底层临时文件 `.tmp` + 原子重命名替换），**不抢占输入框焦点、不弹出系统模态框、不打断 IME 组词过程**。
- 当用户正在拖拽调色轮或时间轴片段（`liveBaseRef` 活跃）时，延迟至释放提交（`commitLive`）后触发防抖自动保存，防止高频写入半成品状态。

---

## 4. 右键上下文菜单交互规范

| 触发区域 | 上下文菜单动作 | 同步行为 |
|---|---|---|
| **时间轴片段** (`TimelineCanvas`) | 切分 (`B`)、复制 (`Ctrl+D`)、分离音频 (`Detach Audio`)、倒放 (`Reverse`)、定格 (`Freeze Frame`)、静音 (`D`)、添加叠化转场、删除 (`Delete`)、波纹删除 (`Shift+Delete`) | 右键点击未选中片段时先将其设为当前选中项，再以视口边界防溢出坐标弹出菜单；点击空白或按 `Esc` 关闭 |
| **素材库条目** (`Media Bin`) | 添加至时间轴末尾、移入文件夹（列出已有 `project.folders` 或移回根目录）、隐藏素材 / 取消隐藏（同步 `project.hiddenMedia`） | 全部写操作递增 `localSyncSeqRef` 并与 MCP `organize_media` 工具保持数据模型完全一致 |
| **轨道头** (`Track Header`) | 隐藏/显示 (`V`)、静音 (`A`)、独奏 (`S`)、锁定/解锁 (`L`)、A2 自动闪避 (`duckUnder`)、删除空轨 | 锁定轨道的片段对 `B`/`Q`/`W`/`Delete`/拖拽完全免疫 |

---

## 5. 与 MCP 控制面的状态同步约定

- UI 侧由快捷键或弹窗改变 `theme`（含 `system`）、`tool`、`snap`、`sticky`、`modal`（`none` / `export` / `mcp` / `magic` / `shortcuts`）、`active_folder`、`show_hidden_media` 时，经 `mcp:sync-ui-state` 同步至 C++ `McpEngine`，保证 `get_workspace_state` 随时返回真实前端态。
- 反向由 AI Agent 调用 `set_ui_state` 或 `organize_media` / `set_captions` 时，前端响应 `mcp:ui-patched` / `mcp:project-updated` 且**严格不递增 `localSyncSeqRef`**，避免滞后快照覆盖 C++ 内存真值。
