# DirectCut 剪映加密写回与真机回读开发计划（DC-F32 延续）

> 状态：阶段 0／1 已完成，加密写回与双引擎回环验收见 [测试 100](../测试/100-DirectCut-剪映加密写回与双引擎回环验收报告.md)；L2/L3 待后续专项。L0/L1 基线见 [计划 48](48-DirectCut-剪映高级工程双向兼容实施计划.md) 与 [测试 99](../测试/99-DirectCut-剪映高级工程双向兼容验收报告.md)。

## 1. 阶段 0：基线

- 保持 152 个 MCP 工具、现有工程格式、源草稿只读与原子新目录语义。
- 真实样本只读，速度曲线、蒙版几何、中文+emoji range 与专有效果单独标为待采样。
- 本轮先做加密写回，再进入 L2/L3；不提前宣称 App 已验证。

## 2. 阶段 1：加密写回

### 原生与协议

- `CapCutExportOptions` 和既有 `export` 增加 `output_encryption=plaintext|encrypted`，默认明文。
- 复用 `capcut_crypto` 的隔离适配器与 `jy-draftc -ec`，支持 `engine_dir`、`adapter_path`、`timeout_ms`。
- 先在 staging 完成明文结构回读，再加密到另一个新目录；侧车和 `Timelines/project.json` 保持明文。
- 加密后通过 `open_project(encryptedDraft=require)` 重读并比较当前模型语义，成功后才原子改名。
- 失败时清理所有临时目录，不覆盖已有目标、不修改源草稿。

### 桌面与配置

- 交付页增加“输出为加密草稿”，默认关闭，展示实际引擎、结构回读与 `nativeReadback=unverified`。
- 本地 JSON 配置保存引擎目录与适配器路径；提供目录选择，禁止写注册表和本机绝对路径硬编码。
- 复用现有主进程与 preload 模式，所有新 UI 可由既有 MCP 控制。

### 验收

- `plaintext → encrypted → decrypted` 规范化 JSON 与当前模型一致。
- 剪映 5.9 和 CapCut 5.7.1 分别通过真实回环；随机 IV 不比较密文哈希。
- 新增 `CAPCUT_CRYPTO_V2` 原生、HTTP 与真实 Electron 用例。
- 相关构建、前端单测、SSOT、HTTP full、UI 专项和发布干跑通过；既有无关失败单独记录。

## 3. 阶段 2：L2 配对引擎无头导出

- 准备 11.5／11.6 完整引擎目录，只解包并记录版本、字节数和 SHA-256。
- 新增 `engine_verify` 隔离执行器，禁止不匹配版本强跑 `-ex`。
- 用 ffprobe 和抽帧检查分辨率、FPS、时长、音轨、透明度、转场、字幕和音频淡化。
- 资源缺失单列 `resource_gap`，不能计为通过。

## 4. 阶段 3：L3 原生 App 隔离回读

- 在隔离草稿副本上打开 App，监控源目录哈希和 mtime。
- 检查打开无修复提示、轨道与素材显示、`.backup/*.load.bak`、封面比例和另存结构。
- 使用 App 原生导出并抽帧验证关键效果；通过后才把 `nativeReadback` 改为 `passed`。

## 5. 阶段 4：速度曲线、蒙版与文本采样

- 采集速度曲线、不同 trim/speed、非零蒙版中心与几何关键帧、中文+emoji range。
- 确定速度点时间域、蒙版坐标单位和 UTF-16 偏移，再实现映射。
- 无真实样本的能力继续保留原文，不伪造精确兼容。

## 6. 阶段 5：效果、其他时间线与 overlay

- 扩展真实 ID 效果注册表，记录参数、缓存依赖和近似原因。
- 保留其他时间线 ID、素材与嵌套关系。
- 为 Solid／Shape／Text overlay 使用合法原生材料表达，无法表达时明确拒绝。

## 7. 独立问题与发布

- 单独处理 WAVE7、共享 StudioWorkspace 和宿主剪贴板，不与格式兼容混合。
- 最终执行完整 HTTP MCP、完整 UI、SSOT、testid、i18n、链接检查和发布干跑。
- 验收文档归档到测试 100，并同步需求、计划、模块设计和索引。
