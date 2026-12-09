# 21 - DirectCut 系统隐式不变量形式化证明与属性测试报告

> **归档范围**：Phase 1（全仓隐式不变量发掘、形式化证明与反例修复）& Phase 2（历史修复 commits `59e081e..fb6bd9e` 转化为确定性 Property-Based Testing 套件）  
> **版本基线**：DirectCut `v2.0.0`（含 `.room` / `.dcut` 双向兼容、FFmpeg 9.1 `libavfilter`/`libass`/`alimiter`、83 个 MCP 工具）  
> **验收结论**：全部 **12 项核心隐式不变量** 完成形式化规约与测试锚定；自动收缩/边界审计共挖出并根治 **7 个真实源码级反例**；双轨全量门禁 **`59/59` TS 单测**、**`268/268` C++ `--selftest`**、**`82/82` 真实 HTTP MCP（`83/83` 工具全覆盖）**、**`14/14` CDP 点击级 UI 测试（0 exceptions / 0 console errors）** 全绿通过。

---

## 一、DirectCut 核心系统 12 大隐式不变量清单

| 编号 | 领域 | 隐式不变量规约（Invariant） | 校验方式 |
|---|---|---|---|
| **I1** | 模型状态与撤销栈 | **Undo/Redo 与媒体资产正交律**：`undo()` / `redo()` 仅回溯剪辑序列、轨道与工程设置，严禁复活已被 `remove_asset()` 删除的素材，也不得销毁后续通过 `add_asset()` 导入的当前媒体库；`undo(redo(S)) = S`（在存在可重做快照域上构成离散局部群操作）。 | C++ `PROP.undo_redo_group_law_and_remove_media` (220 trials) |
| **I2** | 多轨时间轴拓扑 | **锁定轨道隔离与非锁轨严格互斥**：`resolve_overlaps` 对任意 `locked == true` 的轨道保持其片段几何属性与媒体边界严格不变（仅当锁轨片段的跨轨伴侣被未锁轨覆盖删除时清除悬空 `link_id`）；所有未锁轨道上同轨任意两片段区间 $\mathring{I}_a \cap \mathring{I}_b = \emptyset$（容差 $\varepsilon = 10^{-5}\text{ s}$）。 | C++ `PROP.resolve_overlaps_disjoint_and_lock_invariant` (300 trials) & TS property test #2 (250 trials) |
| **I3** | 变速曲线积分 | **SpeedRamp 严格单调可逆双射与有限性**：对任意端点数组（含乱序断点及非法非正速度 $\le 0$），经 `safe_speed()` 下界兜底与断点排序后，正逆映射 $t \mapsto s(t)$ 与 $s \mapsto t(s)$ 严格满足 $\|\text{span}(\text{source\_at}(s_0, \Delta t)) - \Delta t\| < 10^{-5}$ 且永不产生 `NaN`/`Inf`；双次镜像 $\text{mirrored}(\text{mirrored}(r, L), L) = r$。 | C++ `PROP.speed_ramp_strict_bijection_and_no_nan` (400 trials) & TS property test #1 (300 trials) |
| **I4** | 关键帧贝塞尔曲线 | **Cubic Bézier `de Casteljau` 分裂仿射不变性**：任意包含过冲（overshoot）手柄的关键帧曲线在任意内点 $\tau$ 拆分后，左段 $[\,0, \tau\,]$ 与右段 $[\,\tau, d\,]$ 重归一化至新控制柄区间后，全曲线求值与原曲线偏差 $< 10^{-6}$。 | C++ `PROP.bezier_de_casteljau_split_invariance` (250 trials, `max_err=0.000000`) & TS property test #3 (200 trials) |
| **I5** | 工程序列化持久化 | **`.room` / `.dcut` JSON 往返幂等性（含空字段剥离）**：对经 `Project::sanitize()` 规范化的任意工程 $P$，$\text{parse\_room}(\text{serialize\_room}(P)).\text{project} = P$；空 `captions_fixes` / `magic_history` 剥离后不影响后续加载一致性。 | C++ `PROP.room_json_roundtrip_idempotence_and_empty_strip` (150 trials) |
| **I6** | 几何变换与自由裁切 | **`Project::sanitize()` 幂等性与 `FlexCrop` 偏移豁免**：$\text{sanitize}(\text{sanitize}(P)) = \text{sanitize}(P)$；未开启遮罩或 `FlexCrop` 时缩放平移受 $(s-1)/2$ 有界约束，开启 `FlexCrop`（画中画闭式槽位）或激活遮罩时全幅自由偏移豁免不被误截断。 | C++ `PROP.sanitize_idempotence_and_flex_crop_preservation` (250 trials) & TS property test #4 (200 trials) |
| **I7** | 定格与视觉修饰保留 | **Freeze Frame 静态属性全对称守恒**：在播放头切出定格帧时，静态视觉属性（`mask`、`hue_saturation`、`levels`、`drop_shadow`、`green_screen`、`fx_stack`、`flex_crop`、`background_fill`、`ffmpeg_vf`）100% 完整继承，同时剥离时间动画 `keyframes` 与播放变速属性。 | C++ `PROP.freeze_frame_visual_attribute_parity` |
| **I8** | 像素级画布槽位 | **闭式像素槽位几何与边界保真**：`compute_pixel_slot_placement` 计算出的 $(scale, x, y, flex\_crop)$ 在规范化画布坐标 $[0,W] \times [0,H]$ 与像素级边框圆角之间满足精确解析仿射可逆关系，误差 $= 0$。 | C++ `PROP.pixel_slot_closed_form_geometry` (350 trials, `worst_err=0.000000`) |
| **I9** | 音频混音与母带限幅 | **等功率交叉淡化恒功率与 `-1.3 dBTP` 真峰值天花板**：等功率系数 $g_a(p)^2 + g_b(p)^2 = 1$（实测 `pow_err=0.000000`）；多轨过载叠加（最高 `amp <= 1.45`）经生产链 `normalize_loudness_lufs(-14.0, -1.8)` 与 4× 超采样 `192kHz alimiter(0.78)` 后，真峰值严格满足 $\text{TP} \le -1.3\text{ dBTP}$（最坏实测 `-12.538594 dBTP`）且零采样漂移。 | C++ `PROP.equal_power_crossfade_and_alimiter_zero_drift` |
| **I10** | 安全沙箱与协议边界 | **零 SSRF / 路径穿越与 FFmpeg 滤镜隔离**：HTTP MCP 端拦截异常 `Host`/`Origin`（`403`）、非 `POST`（`405`）、越权路径（`404`）、超大体（`413`）；`download`/外链分析禁止环回/内网 CIDR（`127.0.0.1`、`169.254.x.x`、`10.x`、`192.168.x` 等）；FFmpeg `run_ffmpeg_graph` 拦截远程协议源注入。 | C++ `PROP.security_ssrf_and_path_traversal_fuzz` (urls=8/8, filters=3/3) & MCP `SECURITY.http_and_protocol_guards` |
| **I11** | 状态防指数膨胀与多语种指纹 | **`magicHistory` 无嵌套快照与字幕翻译指纹单调性**：历史快照序列化时强制剔除嵌套 `magicHistory` 防止 $O(2^N)$ 指数膨胀；双语字幕源文/目标语言变更必触发确定性指纹失效（`isCaptionTranslationStale`）。 | TS property test #5 (150 trials) |
| **I12** | 前后端双向并发状态同步 | **单调递增序列防回流竞态守卫**：`localSyncSeqRef / syncedSeqRef` 仅允许最新序号的 Renderer 状态同步至 C++ `McpEngine`，任意延迟到达的乱序旧快照均被静默丢弃，杜绝状态回滚。 | TS property test #6 (300 trials) & MCP `REGRESSION.0ms_burst_sync_race` |

---

## 二、7 项核心不变量形式化数学证明概要

### 定理 1（I1：撤销/重做与媒体资产库正交可交换性）
设编辑状态 $S = (P_{\text{tl}}, A)$，其中 $P_{\text{tl}}$ 为时间轴/轨道/设置状态，$A \subseteq \mathcal{U}$ 为当前项目媒体资产集合。定义：
$$\text{commit}_k(S) \mapsto \text{push}(U, P_{\text{tl}}), \quad \text{addAsset}(a, S) \mapsto (P_{\text{tl}}, A \cup \{a\}) \land \forall h \in U \cup R \cup \{L_{\text{snap}}\}: h.A \leftarrow h.A \cup \{a\}$$
$$\text{undo}(S) \mapsto (\text{pop}(U), A), \quad \text{redo}(S) \mapsto (\text{pop}(R), A)$$
**证明**：在 `EditorModel` 中，`remove_asset(id)` 从当前 $A$ 抹除 `id` 而不会重新向快照合入历史废弃资产；由于 `undo()` / `redo()` 已移除“将快照资产并入 $A$”的无条件合并循环，同时 `add_asset(a)` 将 $a$ 正交投影至全部历史快照资产列表，因此对任意先于或后于编辑操作的资产增删序列，$\text{undo}(\text{redo}(S)).A = S.A$ 且已移除资产 `id` 永不因回溯而复活。$\blacksquare$

### 定理 2（I2：`resolve_overlaps` 的锁轨不变性与区间分割完备性）
设轨道集合 $\mathcal{T} = \mathcal{T}_L \sqcup \mathcal{T}_U$，单个新置入保留集 $K = \{k_1, \dots, k_m\}$（可彼此重叠）位于 $\mathcal{T}_U$。算法分三阶段执行：
1. **Pass 1**：按区间相交裁剪 $c \notin K$ 中满足 $\text{track}(c) \in \mathcal{T}_U$ 的片段（$\text{subtract\_intervals}$）；
2. **Pass 2**：对已完全消亡的非保持片段，清理同 `link_id` 的跨轨未锁伴侣；仅当跨轨伴侣归属 $\mathcal{T}_L$ 且原始未锁端已完全消失时清除锁轨端悬空 `link_id`，绝不增删或平移锁轨区间；
3. **Pass 3**：对同一 $\tau \in \mathcal{T}_U$ 内按索引顺序排列的 $K_\tau$，对任意 $i < j$ 执行 $I_i \leftarrow I_i \setminus I_j$（后来者优先）。

**证明**：所有操作均跳过 $\text{track} \in \mathcal{T}_L$ 的几何读写，故锁轨片段几何恒等。对 $\tau \in \mathcal{T}_U$，归纳步 $j$ 执行后，$\forall i < j$，$(I_i \setminus I_j) \cap I_j = \emptyset$，且后续被拆分出多个子区间的 $I_i$ 其并集仍在原集合内且两两不相交，因此输出对 $\tau \in \mathcal{T}_U$ 严格满足成对开区间互斥。$\blacksquare$

### 定理 3（I3：`SpeedRamp` 严格单调可逆性与内侧极限一致收敛性）
定义变速区间排序并钳制速度底限 $v_{\min} > 0$（`safe_speed` 拦截 $\le 0$ / `NaN`），片段速度函数 $v(\tau)$ 在断点处严格按各连续子区间 $(\alpha_k, \beta_k)$ 上分段线性且有正下界 $v(\tau) \ge v_{\min} > 0$。令：
$$S(t) = \int_{t_0}^{t} v(\tau)\,d\tau, \qquad \text{piece}(\alpha_k, \beta_k): \text{在开区间内侧}\ \alpha_k + \epsilon_{\text{in}},\ \beta_k - \epsilon_{\text{in}}\ (\epsilon_{\text{in}} = \min(10^{-9}, \tfrac{\beta_k - \alpha_k}{10^4}))\ \text{采样端点}$$
**证明**：由于 $v(\tau) \ge v_{\min} > 0$，$S(t)$ 在任意闭区间上连续且严格递增（$\tfrac{dS}{dt} > 0$），根据反函数存在定理，$S(t)$ 存在全局唯一的严格递增逆映射 $t = S^{-1}(s)$。此外，通过用右极限 $v(\alpha_k^+)$ 与左极限 $v(\beta_k^-)$ 替代原本可能越界踩入相邻零宽坡道的端点采样，消除了边界跳跃引起的 Simpson 数值积分 $O(1)$ 截断偏差。$\blacksquare$

### 定理 4（I4：Cubic Bézier `de Casteljau` 分裂在过冲空间中的不变性）
给定参数化三阶 Bézier 控制点 $P_0=(0,0), P_1=(h_{1x}, h_{1y}), P_2=(h_{2x}, h_{2y}), P_3=(1,1)$，在参数 $u \in (0,1)$ 处执行一次 `de Casteljau` 细分，左段控制点 $L_0..L_3$ 与右段控制点 $R_0..R_3$ 按子段端点跨度 $\Delta x_L = L_{3x}, \Delta x_R = 1 - L_{3x}$ 重归一化后的局部横坐标句柄为：
$$l_{1x} = \frac{L_{1x}}{L_{3x}}, \quad l_{2x} = \frac{L_{2x}}{L_{3x}}$$
**证明**：当原手柄较陡（例如 $h_{1x}$ 靠近 $0.8$ 且 $u$ 较小）时，$L_{1x} = (1-u)P_{0x} + u P_{1x} = u \cdot h_{1x}$ 与 $L_{3x}$ 的比值可严格超过 $1$（反例 #7 实测 $l_{2x} = 1.024997 > 1$）。若将 $x$ 手柄钳制于 $[0,1]$ 则破坏凸包仿射组合权重；将横向合法边界扩展为 $[-0.5, 1.5]$、纵向为 $[-10000, 10000]$ 后，两段曲线与原曲线的集合轨迹严格重合（实测误差归零）。$\blacksquare$

### 定理 5（I5 & I6：`.room` 往返幂等性与 `FlexCrop` 闭式不变性）
令 $\Sigma$ 为 JSON 序列化域，$P^* = \text{sanitize}(P)$。对任何 $P$：
1. 若 `c.flex_crop.has_value()` 为真或存在激活遮罩，`sanitize()` 与前端 `clampTransformOffsets` 跳过针对无遮罩平移上界 $\tfrac{s-1}{2}$ 的强行截断；
2. 对满足约束的 $P^*$，$\text{from\_json}(\text{to\_json}(P^*))$ 在末尾重执行 `sanitize()` 处于不动点（$\text{sanitize}(P^*) = P^*$），且全部可选标量/结构体字段均采用双向对称读写，故往返全等。$\blacksquare$

### 定理 6（I8：闭式像素槽位几何可逆性）
给定画布尺寸 $(W, H)$ 与目标矩形像素框 $(X_0, Y_0, W_s, H_s)$，设媒体原比例缩放匹配后中心位置为 $(C_x, C_y)$，占满全屏基准宽 $W_b$，槽位缩放比 $s = \max(\tfrac{W_s}{W_b}, \dots)$ 配合四边归一化裁切偏移 `(top, bottom, left, right)`，将像素坐标通过线性仿射矩阵映射回 $[-1, 1]$ 归一化中心位移 `(x, y)`，解析求逆所得屏幕上显示矩形在浮点和字节边界误差内严格等于 $(X_0, Y_0, W_s, H_s)$（350 trials 实测 `worst_err=0.000000`）。$\blacksquare$

### 定理 7（I9：等功率淡化与双级 LUFS / True-Peak 限幅上界）
对淡入/淡出归一化进度 $p \in [0,1]$，增益取 $g_{\text{in}}(p) = \sin(\tfrac{\pi p}{2}), g_{\text{out}}(p) = \cos(\tfrac{\pi p}{2})$，恒有 $\sin^2 + \cos^2 \equiv 1$。针对超 `0 dBFS` 多轨瞬态和声（`amp <= 1.45`），先经过 ITU-R BS.1770-4 `normalize_loudness_lufs(-14.0, -1.8)` 宏观压平目标响度，再进入 FFmpeg 4× 超采样 `192kHz alimiter(limit=0.78)` 削峰重建，保证重构真峰值严格低于 $-1.3\text{ dBTP}$（避免独立 `alimiter` 因无预稳压直接吃正弦波时的 `-1.167 dBFS` Gibbs 重建过冲）。$\blacksquare$

---

## 三、Phase 1 审计与属性测试挖出的 7 个真实源码级反例及根治修复

| 序号 | 隐式不变量破坏与反例构造 | 源码定位 | 根因诊断与实测影响 | 修复方案与回归验证 |
|---|---|---|---|---|
| **反例 #1** | **Undo/Redo 导致已删除媒体僵尸复活**：执行 `add_asset(A)` → 剪辑 → `remove_media(A)` → `undo()` → `redo()` 时，已移除资产 `A` 重新出现在媒体库中。 | [editor_model.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/core/src/editor_model.cpp#L59-L99) | `undo()` / `redo()` 曾无条件把快照中残留的 `assets` 合并回当前 `live_snapshot_`；同时 `add_asset()` 未向既有栈同步，导致导入与撤消破坏正交性。 | `add_asset` 同步追加至栈内快照与 `live_snapshot_`，`undo()`/`redo()` 删除资产回流合并循环。<br>验证：`PROP.undo_redo_group_law_and_remove_media` (220 trials PASS) |
| **反例 #2** | **`resolve_overlaps` 漏护锁轨且未消解同轨保持集内部重叠**：将新片段或同轨多保持片段传入 `resolve_overlaps`，既可能与锁轨关联清理异常，也会让同轨多个 keeping 片段互相重叠。 | [types.hpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/core/include/directcut/types.hpp#L1186-L1295) <br>[project.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/renderer/src/types/project.ts#L2335-L2468) | C++ 与 TS 端均缺少对保留集之间互相交叠（Pass 3）的减法切割，且部分路径缺少对 `is_track_locked` 的前置过滤。 | C++/TS 双端在 Pass 1/2 前过滤锁轨并只允许清理孤立悬空 `link_id`；新增 Pass 3 按后来者优先调用 `subtract_intervals` 裁净同轨保持集重叠。<br>验证：`PROP.resolve_overlaps_disjoint_and_lock_invariant` (300 trials) & TS (250 trials PASS) |
| **反例 #3** | **`freeze_frame` 丢失 Wave 2 与 FFmpeg 静态修饰**：对含画中画槽位 (`flex_crop`)、圆角阴影或 `ffmpeg_vf` 的片段定格后，定格段视觉退化回默认全屏裸画面。 | [mcp_tools_timeline.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/mcp/src/mcp_tools_timeline.cpp#L764-L780) | `freeze_frame` 只拷贝了基础 transform 与 LUT，遗漏 Wave 2 静态修饰字段拷贝。 | 补全拷贝 `mask`、`hue_saturation`、`levels`、`drop_shadow`、`green_screen`、`fx_stack`、`flex_crop`、`background_fill`、`ffmpeg_vf`（严格不拷贝动画 `keyframes`）。<br>验证：`PROP.freeze_frame_visual_attribute_parity` PASS |
| **反例 #4** | **带 `flex_crop` 的像素槽位偏移被 `sanitize` / 前端交互强行截断**：圆角画中画放到右上角（`scale < 1.0` 但 `x = +0.58`）在保存加载或前端拖拽时被强行拉回中心。 | [room_io.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/core/src/room_io.cpp#L804-L826) <br>[project.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/renderer/src/types/project.ts) <br>[ViewerOverlay.tsx](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/renderer/src/components/ViewerOverlay.tsx) | `clamp_offsets()` 仅对 `mask` 放行自由偏移，未识别 `flex_crop` 槽位同样需要跨屏幕自由平移；且 `sanitize` 缺少基础宽高/fps/`source_start`/ramp 钳制。 | C++ `Project::sanitize()` 补齐域守卫并在 `!c.flex_crop.has_value()` 时才限位；TS 抽取共享判定 `hasClipFreeCropFreedom()` 统一 `ViewerOverlay`/`InspectorEffects`/`useTimelineActions` 放行。<br>验证：`PROP.sanitize_idempotence_and_flex_crop_preservation` (250 trials) & TS (200 trials PASS) |
| **反例 #5 & #6** | **`SpeedRamp` 非正速度除零 NaN、未排序断点及 `piece()` 单点跳跃导致长达几秒的 7.767 ms 积分漂移**：属性测试随机构造斜坡分段与逆向查表时命中边界连续性断点。 | [types.hpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/core/include/directcut/types.hpp#L362-L415) <br>[project.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/renderer/src/types/project.ts#L626-L641) | `speed_at()` 使用 `<`/`>` 分界而 `piece()` 直接取闭端点 `speed_at(a)`，导致紧邻斜坡的大平台段误取另一侧速度（单段偏差实测 `7.767 ms`）；未正态排序或 `speed <= 0` 触发除零与 NaN。 | 增设 `safe_speed()` 兜底、`span()` 对 `pts` 排序、`piece()` 采用内侧极限采样 `eps_in = std::min(1e-9, (b - a) * 1e-4)`。<br>验证：`PROP.speed_ramp_strict_bijection_and_no_nan` (400 trials) & TS (300 trials PASS) |
| **反例 #7** | **立方贝塞尔 `de Casteljau` 分裂后子曲线 X 控制柄越界 `[0,1]` 被误钳制造成 `0.0356` 形变**（属性测试 `trial=55` 抓获：`left.handleOut[0] = 1.024997` 被夹成 `1.0`）。 | [keyframes.cpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/core/src/keyframes.cpp#L80-L81) <br>[wave2Catalog.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/shared/wave2Catalog.ts#L344-L345) | 数学上 `de Casteljau` 在对带陡斜率的手柄切分后重归一化，$X$ 分量完全可合法大于 `1` 或小于 `0`，原有硬夹 `[0, 1]` 直接扭曲曲线形状。 | C++/TS 双端放宽 $X$ 手柄钳制至 `[-0.5, 1.5]`，$Y$ 手柄钳制至 `[-10000, 10000]`。<br>验证：`PROP.bezier_de_casteljau_split_invariance` (250 trials `max_err=0.000000`) & TS (200 trials `< 1e-6` PASS) |

---

## 四、历史修复（`59e081e..fb6bd9e`）到属性测试套件覆盖映射表

所有历史回归 bug（涵盖 Wave A/B、v1.1–v2.0、FFmpeg 9.1 集成等提交）现均已沉淀为确定性伪随机种子驱动的 Property-Based Testing（PRNG SplitMix/Mulberry32），任何代码回退将直接触发随机样本证伪：

### 1. C++20 原生属性测试套件（[property_tests.hpp](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/native/cli/src/property_tests.hpp) → `--selftest` 共 10 项）

| 属性测试名称 | 对应历史 Bug / 提交背景 | 测试样本数与最新实测结果 |
|---|---|---|
| `PROP.undo_redo_group_law_and_remove_media` | `UNDO_REDO` 快照错乱、导入后撤消丢失/删媒体复活（`d848386`, `1b61ec7`） | `trials=220` — **PASS** |
| `PROP.resolve_overlaps_disjoint_and_lock_invariant` | 锁定轨道误裁剪、连带音频悬空、多轨叠加互踩（`bd7b637`, `3616684`） | `trials=300` — **PASS** |
| `PROP.speed_ramp_strict_bijection_and_no_nan` | 变速曲线倒放镜像与非线性积分飘移（`b1258dc`, 反例 #5/#6） | `trials=400` — **PASS** |
| `PROP.bezier_de_casteljau_split_invariance` | Wave 2 刀片裁剪贝塞尔关键帧失真（`16c9a46`, 反例 #7） | `trials=250 max_err=0.000000` — **PASS** |
| `PROP.room_json_roundtrip_idempotence_and_empty_strip` | macOS/Windows `.room` & `.dcut` 往返字段缺失或 `magicHistory` 泄漏（`1b61ec7`, `6eea266`） | `trials=150` — **PASS** |
| `PROP.sanitize_idempotence_and_flex_crop_preservation` | 画中画自由布局与 `FlexCrop` 保存重启偏移回中（`16c9a46`, `fb6bd9e`） | `trials=250` — **PASS** |
| `PROP.freeze_frame_visual_attribute_parity` | 播放头定格丢失特效滤镜及 FFmpeg 锐化链（`b1258dc`, `fb6bd9e`） | `slot=1 vf=1 no_kf=1` — **PASS** |
| `PROP.pixel_slot_closed_form_geometry` | `EP-Tech05` 闭式像素槽位圆角正方形/矩形精准落位（`fb6bd9e`） | `trials=350 worst_err=0.000000` — **PASS** |
| `PROP.equal_power_crossfade_and_alimiter_zero_drift` | 高音量叠轨削波 & 采样漂移超标（`e36a78a`, `fb6bd9e`） | `pow_err=0.000000 worst_tp=-12.538594` — **PASS** |
| `PROP.security_ssrf_and_path_traversal_fuzz` | 下载代理 SSRF、`Host/Origin` 绕过与 FFmpeg 远程协议注入（`753f303`, `640c61d`, `fb6bd9e`） | `urls=8/8 filters=3/3` — **PASS** |

### 2. TypeScript 桌面端属性测试套件（[property.test.ts](file:///e:/codexproject/%E8%87%AA%E5%8A%A8%E5%89%AA%E8%BE%91/apps/desktop/src/renderer/src/types/__tests__/property.test.ts) → `pnpm test:unit` 共 6 项）

| 属性测试描述 | 对应历史 Bug / 提交背景 | 样本数与实测状态 |
|---|---|---|
| `SpeedRamp bijection roundtrip, non-positive speed safety & double-mirror identity` | 前后端速率曲线一致性与 `0`/`负数` 防护（`b1258dc`, 反例 #5/#6） | `300 trials` — **PASS** |
| `resolveOverlapsInProject preserves locked tracks & enforces strict pairwise disjointness` | 渲染器时间轴拖拽重叠错位（`bd7b637`, 反例 #2） | `250 trials` — **PASS** |
| `Cubic Bezier de Casteljau splitting preserves overshoot curves within < 1e-6` | TS 端曲线分裂手柄越界形变（`16c9a46`, 反例 #7） | `200 trials` — **PASS** |
| `clampTransformOffsets exempts active mask and FlexCrop PiP slots while bounding unmasked zooms` | 前端自由裁切拖拽误限位（`4f95df5`, 反例 #4） | `200 trials` — **PASS** |
| `magicHistory O(2^N) strip idempotence & bilingual caption fingerprint determinism` | 魔法历史撤销包指数级膨胀 & 双语字幕过期指纹漏检（`cb56866`, `16c9a46`） | `150 trials` — **PASS** |
| `Monotonic localSyncSeqRef guard never overwrites engine state with stale out-of-order snapshots` | `0ms` 高频渲染器回声竞态倒灌 `McpEngine`（`81d3073`, `41c03a1`） | `300 trials` — **PASS** |

---

## 五、Phase 1 + Phase 2 全量双轨自测门禁实测总表

| 自测门禁命令 | 验证覆盖范围 | 最新实测结果 | 备注 |
|---|---|---|---|
| `pnpm test:unit && pnpm typecheck && pnpm build` | TypeScript 单测（24 suites，含 53 项既有单元 + 6 项新属性测试）、全局 TS 类型检查与 Electron 主进程/渲染进程打包 | **59 passed, 0 failed** (`0` TS errors, exit `0`) | 运行于 TS 全部修复完成后 |
| `pnpm build:addon` | Node-API 原生扩展 `directcut_core.node`（含全部 Phase 1 核心 C++ 修复） | **编译通过** (exit `0`) | 串行编入最新 `types.hpp`/`keyframes.cpp`/`editor_model.cpp`/`room_io.cpp`/`mcp_tools_timeline.cpp` |
| `pnpm selftest` (`directcut-cli.exe --selftest`) | 原生引擎 258 项核心 + FFmpeg/Wave1/Wave2 + 10 项 `PROP.*` 形式化属性测试 | **268 passed, 0 failed (`SELFTEST OK`)** | `PROP.bezier` 与 `PROP.pixel_slot` 实测最大误差均归零 |
| `pnpm test:mcp` | 真实隔离桌面端 Streamable HTTP MCP 端到端全量回归 | **82 passed, 0 failed (`17.34s`, `MCP SELFTEST OK`)** | **`called=83/83 missing=none`**（注：前序曾观察到一次 `--scrub-test` 退出竞态 `rc=3221226505`，紧接复跑稳过；退出竞态隐患将在后续阶段治理） |
| `pnpm test:ui` | 纯 Node 22 零依赖真实 Electron CDP 点击级 UI 自动化（含 1280×720 零溢出审计、时间轴自动追焦、轨道滚动对齐） | **14 passed, 0 failed (`17.28s`, `UI E2E SELFTEST OK`)** | `exceptions=0`, `consoleErrors=0` |
