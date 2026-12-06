# OpenEditroom 快捷键、高密度时间轴与中文 IME 交互规格（v1.1.0）

> **适用范围**：Electron 桌面端全窗口快捷键调度（`apps/desktop/src/renderer/src/App.tsx`）、双层 Canvas 时间轴高密度交互（`TimelineCanvas.tsx`）、Magic AI 导演栏 `@` 提及输入（`MagicBar.tsx`）及 Windows / macOS / Linux 三端键位统一映射。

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
| `Z` | `Z` | 时间轴缩放适配全长（Zoom to Fit） | **v1.1.0 新增**：一键自动计算最优 `pps` 并重置 `scrollX = 0`，将整个序列完整适配当前视口宽度 |

### 2.2 工具切换、核心非线性编辑与批量属性复制

| Windows / Linux | macOS | 功能说明 | 底层对应原语 / 行为 |
|---|---|---|---|
| `V` | `V` | 切换至选择工具 (`select`) | 默认拖拽、裁剪、多选与 Marquee 框选模式；同步回写 C++ `uiState.tool` |
| `C` | `C` | 切换至刀片工具 (`blade`) | 时间轴点击片段位置即刻执行单点切分 |
| `B` | `B` | 在播放头位置切分片段 | 调用 `splitProjectAt` / `split_at`；有选中项时仅切分选中项及其 `linkID` 联动项，否则切分播放头下所有未锁定片段 |
| `Q` | `Q` | 波纹裁剪片段首部至播放头 | 调用 `ripple_trim_head`：裁去播放头左侧部分并将该片段及全轨跨轨联动下游链左移补齐空隙（跳过锁定轨） |
| `W` | `W` | 波纹裁剪片段尾部至播放头 | 调用 `ripple_trim_tail`：裁去播放头右侧部分并将下游链左移补齐空隙（跳过锁定轨） |
| `Delete` / `Backspace` | `Delete` / `⌫` | 删除选中片段（支持多选，留空隙） | 删除整个 `selectedClipIds` 集合及其 `linkID` 联动音视频片段，保留时间轴原位空隙 |
| `Shift + Delete` / `Shift + Backspace` | `⇧ + ⌫` | 波纹删除选中片段（支持多选，自动闭合空隙） | `removeClipsFromProject(..., ripple=true)`，同轨下游片段按洞右向左顺序精准左移 |
| `Ctrl + D` | `⌘ + D` | 复制选中片段（支持多选） | 克隆选中片段（重新生成 UUID 与独立 `linkID`） |
| `Ctrl + Shift + C` | `⌘ + ⇧ + C` | **v1.1.0 新增**：复制选中片段属性 | 捕获当前主选中片段的 `grade`、`effects`、`transform`、`audio` 四大属性组至剪贴板状态（严格对齐 `#61 copy_attributes` 契约） |
| `Ctrl + Shift + V` | `⌘ + ⇧ + V` | **v1.1.0 新增**：粘贴属性至选中片段（支持多选） | 将已复制属性批量写入 `selectedClipIds` 中全部未锁定且类型兼容的片段，单步 `Ctrl+Z` 原子可逆 |
| `D` | `D` | 切换选中片段静音状态（支持多选） | 在正常增益与静音之间快速切换，单步 `Ctrl+Z` 可撤销 |
| `S` | `S` | 开关磁吸吸附 (`Snap`) | 控制拖拽/裁剪/素材投放时对播放头、片段边缘与标记的磁吸对齐 |
| `R` | `R` | 开关粘性边界 (`Sticky Edges`) | 控制尾端拖拽是否携带相邻下游片段链并执行 24 步二分防碰撞 |

### 2.3 标记、入出点与区间管理

| Windows / Linux | macOS | 功能说明 | 底层对应行为 |
|---|---|---|---|
| `M` | `M` | 在当前播放头添加标记 (`Marker`) | 追加 `{ id, time, name, tint: "yellow" }` 到 `project.markers` |
| `I` | `I` | 设置序列入点 (`inPoint`) | 将 `project.inPoint` 设为当前播放头时间（驱动循环播放、标尺高亮条与区间导出） |
| `O` | `O` | 设置序列出点 (`outPoint`) | 将 `project.outPoint` 设为当前播放头时间 |
| `X` | `X` | 清除入点与出点 | 重置 `inPoint = undefined`、`outPoint = undefined` |

### 2.4 工程、多 Tab、历史与 AI / 帮助面板

| Windows / Linux | macOS | 功能说明 | 底层对应行为 |
|---|---|---|---|
| `Ctrl + Z` | `⌘ + Z` | 撤销（最高 200 步） | 弹出值快照栈并保留媒体库 `project.assets` 不丢素材 |
| `Ctrl + Shift + Z` | `⌘ + ⇧ + Z` | 重做 | 从重做栈恢复快照并递增 `localSyncSeqRef` |
| `Ctrl + N` | `⌘ + N` | 新建空白工程 Tab | 在顶部标签栏新增独立 Tab（独立工程、Undo/Redo 栈与播放头） |
| `Ctrl + O` | `⌘ + O` | 打开 `.room` / `.cutplay` 工程 | 弹出文件选择框，在新 Tab 或当前空白 Tab 载入并解析相对路径 |
| `Ctrl + S` | `⌘ + S` | 保存工程 | 已绑定磁盘路径时经 `project:save-silent` 原子静默写盘（`.tmp` + `renameSync`）；未绑定路径时弹“另存为”对话框 |
| `Ctrl + I` | `⌘ + I` | 导入本地媒体文件 | 弹出多选对话框，经 C++ 多线程 `probeMediaBatchAsync` 毫秒级入库 |
| `Ctrl + K` | `⌘ + K` | 唤起 / 收起 Magic AI 导演栏 | 允许在任意焦点（非 IME 组合态）下全局生效；同步至 MCP `uiState.modal = "magic"` |
| `Ctrl + ,` | `⌘ + ,` | 打开 / 关闭偏好设置弹窗（6 国语言、5 主题与蜂群光标） | 允许在任意焦点（非 IME 组合态）下全局生效；支持 `en`/`zh-CN`/`ja`/`fr`/`de`/`ko` 实时切换并持久化至 `userData/app-settings.json`，同步至 MCP `uiState.modal = "settings"` 与 `uiState.language` |
| `?`（即 `Shift + /`） | `?` | 打开 / 关闭快捷键速查弹窗 | 展示完整分组快捷键速查卡，同步至 MCP `uiState.modal = "shortcuts"` |
| `Esc` | `Esc` | 层级关闭 / 取消 | 优先级：① 关闭 `@` 提及补全菜单 → ② 关闭活动弹窗（设置/工程体检/快捷键/导出/MCP/MagicBar/右键菜单）→ ③ 取消当前选集 |

---

## 3. 时间轴高密度鼠标交互规格（`v1.1.0` 新增与增强）

| 交互方式 | 手势与判定阈值 | 视觉反馈与状态机行为 |
|---|---|---|
| **多选片段 (`selectedClipIds`)** | `Shift + 左键` 或 `Ctrl/⌘ + 左键` 点击片段 | 在保持主焦点 `selectedClipId` 兼容检查器与 MCP `selected_clip_id` 的同时，向 `selectedClipIds` 增删目标片段；批量拖拽时整组同步保持相对偏移并跳过锁定轨 |
| **空白区 Marquee 框选** | 在轨道空白处按下左键拖拽移动距离 `> 4px` | 绘制半透明矩形选框，实时高亮相交的未锁定片段并更新 `selectedClipIds`；点击移动 `<= 4px` 则退化为普通时间轴 Seek 并清空选集 |
| **鼠标锚点滚轮缩放** | `Ctrl + 滚轮` 或 `Alt + 滚轮`（配合工具栏 `- / slider / + / Fit`） | 锁定鼠标所在时间点在屏幕上的 X 坐标不变，反向同步调整 `pps` 与 `scrollX`，避免放大后素材跑出视口 |
| **淡入淡出拖拽柄 (`Fade Handles`)** | 悬停或选中片段时，在左上/右上顶角显示 `6px` 圆形控制柄 | `hitTestClip` 优先级：`fade-in` / `fade-out` > 左右裁边 > 片段主体拖拽；拖动实时更新 `fadeIn` / `fadeOut` 并附精确秒数浮标，松手一次性 `commitLive` 入 Undo 栈 |
| **MEDIA → 时间轴拖拽投放** | 从左侧素材库拖动 `.media-card`（`application/x-openeditroom-asset`）至时间轴 | `onDragOver` 在目标轨绘制半透明落点虚影与磁吸对齐线；`onDrop` 调用 `e.stopPropagation()` 防触发顶层 OS 文件导入，按落点 `(startSec, trackId)` 精确插片（带音视频自动成对创建 `linkID`） |
| **胶片条缩略图与转场/区间视觉** | 开启 `stripMode` / 含转场 / 含入出点 | 视频与静图片段平铺 `16:9` 缩略图并叠轻暗遮罩；转场渲染双三角斜纹（bowtie hatch）+ `DIS/DIP/WIPE` 微标；标尺顶部渲染 `2px` `--accent` In-Out 高亮条 |

---

## 4. 中文 IME（及 CJK 输入法）严格隔离与交互规格

Windows 微软拼音、搜狗、小狼毫（Rime）、macOS 简体拼音及 Linux fcitx5/IBus 在输入中文时，会频繁触发 `Space`、`Enter`、`Backspace`、`ArrowUp/Down/Left/Right`、`Escape` 及字母键。为彻底杜绝“打中文选字时误触发播放/切分/删除/缩放或提前提交 AI 指令”，全应用执行 **四重刚性防线**：

### 4.1 全局快捷键焦点与组合态门禁（`App.tsx`）
1. **第一门禁 — IME 组合态拦截**：在全局 `keydown` 处理器最顶部检查：
   ```ts
   if (e.isComposing || e.keyCode === 229) return
   ```
   凡处于输入法组词/选字状态，全局快捷键（含 `Ctrl+K`、`Z`、`Ctrl+Shift+C/V`、单字母键、方向键、回车、空格）一律直接放行给操作系统 IME，**禁止调用 `e.preventDefault()`**。
2. **第二门禁 — 输入控件焦点隔离**：除已通过组合态检查的 `Ctrl+K` 之外，只要事件目标属于可编辑元素：
   ```ts
   const target = e.target as HTMLElement | null
   const tag = target?.tagName
   if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
   ```
   全部单键快捷键与非输入框命令键一律静默退出，确保在素材搜索框、Text 标题框、Captions 覆写框、文件夹重命名框和 MagicBar 输入中文时零误触。

### 4.2 Magic AI 导演栏 `@` 提及与中文 IME 状态机（`MagicBar.tsx`）
`MagicBar` 维护显式组合态引用 `isComposingRef`，与浏览器原生事件形成双保险：

| 生命周期事件 | 行为规范 |
|---|---|
| `onCompositionStart` | 立即置 `isComposingRef.current = true`；冻结 `@` 提及弹层更新，避免拼音字母造成菜单闪烁 |
| `onChange` | 实时更新 `prompt` 受控值；**仅当 `!isComposingRef.current` 时**才调用 `extractAtQuery(val, caret)` 刷新 `@` 候选列表 |
| `onCompositionEnd` | 置 `isComposingRef.current = false`；立即读取提交后的中文字符与 `selectionStart` 重新触发 `extractAtQuery` |
| `onKeyDown` | 顶部强制校验 `if (isComposingRef.current \|\| e.nativeEvent.isComposing \|\| e.keyCode === 229) return`；仅非组合态下响应候选选择、回车提交与 `Esc` 关闭 |

### 4.3 `@` 提及词法触发与 2 秒防抖自动保存
- 触发条件：`@` 位于行首或紧跟空白字符且之后无空白符，覆盖 `@playhead`、`@selected`、`@track:`、`@marker:`、`@clip:`、`@media:` 六类实体，补全后自动追加尾部空格恢复光标。
- 有路径工程的 `2000ms` 防抖静默保存（`project:save-silent`）完全不抢占焦点、不打断 IME 组词，且在活跃拖拽（`liveBaseRef`）期间延后至 `commitLive` 执行。

---

## 5. 右键上下文菜单与 MCP 状态同步约定

| 触发区域 | 上下文菜单动作 | 同步行为 |
|---|---|---|
| **时间轴片段** (`TimelineCanvas`) | 切分 (`B`)、复制 (`Ctrl+D`)、**复制属性 (`Ctrl+Shift+C`)**、**粘贴属性 (`Ctrl+Shift+V`)**、**一键去静音 (`Cut Silences`)**、分离音频、倒放、定格、静音 (`D`)、添加叠化转场、删除 (`Delete`)、波纹删除 (`Shift+Delete`) | 右键点击未在当前选集中的片段时先单选它；点击已在多选集合内的片段时保留多选以便批量操作；防视口溢出定位 |
| **素材库条目** (`Media Bin`) | 添加至时间轴末尾、移入文件夹（或移回根目录）、隐藏/取消隐藏 | 全部写操作递增 `localSyncSeqRef`，与 MCP `organize_media` 完全同源 |
| **轨道头** (`Track Header`) | 隐藏/显示 (`V`)、静音 (`A`)、独奏 (`S`)、锁定/解锁 (`L`)、A2+ 自动闪避 (`duckUnder`)、删除空轨 | 锁定轨道对所有剪辑、跳剪与属性粘贴完全免疫 |

- **MCP 双向状态同步**：UI 侧变更 `theme`（5 主题）、`language`（6 国语言：`en`/`zh-CN`/`ja`/`fr`/`de`/`ko`）、`tool`、`snap`、`sticky`、`scope_mode`（`histogram` / `waveform` / `parade`）、`modal`（`none` / `export` / `mcp` / `magic` / `shortcuts` / `health` / `settings`）、`active_folder`、`show_hidden_media` 时经 `mcp:sync-ui-state` 增量写回 C++ `McpEngine`；反向接收 `mcp:ui-patched` / `mcp:project-updated` 时采用 `pendingMcpUiRef / prevRenderedUiRef` 按字段防回灌状态机且**严禁递增 `localSyncSeqRef`**，杜绝滞后快照回灌。
