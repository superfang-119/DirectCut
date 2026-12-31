# DirectCut 剪映高级工程双向兼容实施计划（DC-F32）

> 状态：L0 明文双向结构兼容与 L1 双引擎真实解密已完成验收；L2 配对引擎无头导出与 L3 原生 App 回读待专项。验收见 [测试 99](../测试/99-DirectCut-剪映高级工程双向兼容验收报告.md)。

## 1. 背景与目标

DC-F26 已支持常见明文剪映／CapCut 草稿的单向导入与降级报告。本工作包升级为可验证的双向兼容：

1. 高级属性可导入、可编辑并保存到 `.room/.dcut`。
2. 未映射原始 JSON 可保留，导出时按源 ID 合并，当前 DirectCut 编辑值优先。
3. 既有 `export` 支持输出新的剪映草稿目录和素材注册信息。
4. 每项能力有版本化证据、结构化诊断和独立的真实回读状态。

## 2. 技术路线

采用 **版本化映射注册表＋原始 JSON 保留＋原生字段转换＋新目录原子导出＋双层回读验收**。

- C++20 核心统一解析、映射、合并和导出，桌面与 MCP 共用。
- `cc/lv` 分开登记效果与资源 ID，不跨命名空间匹配。
- 原始草稿保存在 `project.extra_fields.capcutSource`；媒体、文本和效果以当前原生模型为准，原文只补充未映射字段。
- 已知本机绝对路径在 `.dcut` 来源包中替换为可逆令牌和逐位置资产映射，避免泄露用户目录。
- `verify_roundtrip` 表示结构回读；剪映原生打开与导出是独立门禁。
- 参考 `capcut-cli`、`pyJianYingDraft` 和 `jianying-draft-scripting` 的字段与回读方法；第三方许可与证据等级单独登记。

## 3. 工作包

### 工作包 0：真实样本与能力矩阵

- 在 `samples/cases/capcut/` 建立许可公开、固定 commit、最小化脱敏 fixtures 和 `manifest.json`。
- 分开记录 App 版本、最后写入平台、草稿 `version/new_version`、来源类别和 SHA-256。
- 覆盖透明度、关键帧、转场、蒙版、速度、音频、文本 range、特效／滤镜／动画和素材注册。
- 无真实证据的速度曲线、蒙版几何关键帧、专有参数、花字及中文+emoji range 标为 `unverified`，不用合成数据冒充。

### 工作包 1：兼容核心

- 以 `(kind,id)` 索引材料；支持主时间线选择、明文回退和直接文件明确错误。
- 读取 `draft_meta_info.json`，跨组按 `local_material_id` 和 `file_Path` 重链，展开草稿路径占位符。
- 保存完整来源文档、源 segment/track/material 身份和路径映射，验证 `.room/.dcut` 往返。
- 报告增加 variant、版本、raw 计数、五态 featureMatrix 和结构化 warning；修复静音、蒙版和音频淡化漏报。

### 工作包 2：高级属性映射

- 透明度单点、真实 ScaleX/Y 与 Bezier、KFTypeAlpha；重复组和极端数值必须可诊断。
- 真实 cc Dissolve 从源前段转接到 DirectCut 后段 `transition_in`。
- 真实圆形 `common_mask` 与 `audio_fades`；非零蒙版中心和速度曲线保持原文并标待采样。
- 每条字幕独立 CaptionStyle 与 UTF-16 range；DirectWrite 应用颜色、字重、字号和可选字体族，缓存包含所有视觉字段。
- 字幕 retime/update/find_replace/split/merge 保留或清除范围，避免旧偏移错染。
- 版本化效果注册表只映射真实 VHS、Vintage 和文本 Fade；限定作用域并记录近似原因、去重和时间外推。

### 工作包 3：草稿导出与结构往返

- 新增原生 `export_capcut_project` 和既有 MCP `export(format="capcut_draft")`，工具总数保持不变。
- `target_variant=cc|lv`；导入工程默认继承来源，禁止未经映射的跨 variant 转换。
- 写回当前媒体、轨道、文本、素材路径与 `draft_materials` 注册；识别已导入后删除和原本未导入需保留的片段。
- 恢复路径令牌及双重 JSON 内部路径；无法恢复的资源必须诊断，不输出私有令牌。
- 目标新目录使用 staging 完成后原子改名；已存在目录、来源同目录和写入失败不得留下伪成功结果。
- `verify_roundtrip=true` 重读导出目录并比较当前语义；报告明确 `nativeReadback=unverified`，直到真实 App 验证完成。
- 高级字段按后续任务补齐全编辑反向同步。

### 工作包 4：桌面报告与交付闭环

- 导入报告按功能分组，展示缺失素材、近似、原文保留和不可映射项，支持定位片段。
- 交付页增加剪映草稿目录、目标 variant、新目录选择、导出报告和打开目录。
- 导出期间禁止重复提交，失败保留输入，取消不修改工程。
- 增加 `--capcut-compat-only` 真实 Electron 专项。

### 工作包 5：加密草稿与真实回读

- 仅在用户本机存在版本匹配的官方组件时评估加密读取，安装包不携带专有 DLL 或资源。
- 加密适配器与明文转换核心隔离，组件／缓存／版本状态必须可观测。
- 真实回读记录 App 版本、草稿哈希、打开结果、原生导出和关键帧／蒙版／透明度／速度抽帧证据。
- 本机缺少应用与组件时保留待验状态，不把结构测试写成真实兼容。

## 4. 自动化验收

- `CAPCUT_COMPAT_V2/V3`：来源选择、注册、原文、关键帧、转场、蒙版、音频和边界。
- `CAPTION_RANGE_V1`：每条样式、UTF-16、DirectWrite 像素、缓存与编辑保持。
- `CAPCUT_EFFECT_V1`：注册表、作用域、去重、计数与时间外推。
- `CAPCUT_EXPORT_V1`：双 variant、素材注册、原子导出、结构往返与 HTTP MCP。
- `CAPCUT_COMPAT_V2.ui_import_export_and_recovery`：真实桌面闭环，零未解释异常。
- 局部改动跑专项；导出格式集成执行完整 HTTP MCP；界面集成与发版前执行完整 UI 和发版门禁。

## 5. 文档与状态口径

- 需求 17 登记 DC-F32，关联 DC-F26 与 DC-F06。
- 新增模块设计说明草稿 DOM、原文合并、映射注册表、路径恢复和原子导出。
- 测试报告区分公开样本、DirectCut 自动化结果、近似映射和真实 App 回读。
- 不预设所有版本、所有效果或全部字段无损；未采样能力保留原文并明确后续入口。
