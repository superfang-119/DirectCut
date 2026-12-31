# DirectCut 剪映加密写回架构设计（DC-F32 阶段 1）

> 状态：已实现并通过独立评审。明文默认不变，双引擎加密／解密回环通过。

## 1. 目标

在既有 `export(format="capcut_draft")` 上增加可选加密输出，复用现有明文模型、路径恢复、原子目录和加密适配器，不增加 MCP 工具数量，不改变默认明文行为。

## 2. 导出状态机

1. `output_encryption` 默认 `plaintext`，走既有导出路径。
2. `encrypted` 时强制先在明文 staging 完成导出和 `verify_roundtrip`。
3. 新建独立加密 staging，复制明文侧车、`Timelines/project.json` 与必要布局，排除主 JSON 和旧报告。
4. 使用 `encrypt_capcut_file_isolated` 将主 JSON 加密到相同相对路径，保持默认不覆盖和原子替换。
5. 同时验证主文件不是明文 JSON，防止适配器原样直通被误报为加密成功。
6. 使用底层 `import_capcut_project(encrypted_mode="require")` 重读，不替换活动编辑器模型；`compare_roundtrip` 以当前模型为 oracle，并额外要求 `documentWasEncrypted=true`、`wasEncrypted=true`、`metaWasEncrypted=false`。
7. 全部通过后才写最终报告并 `fs::rename` 到目标新目录；失败由两个 RAII guard 清理。

加密分支缺 `new_version` 时才补空字符串，因为上游 `-ec` 会跳过该键；明文分支不补。

## 3. 失败报告

进入加密分支即建立：

- `outputEncryption="encrypted"`；
- `plaintextRoundtrip`：明文预检结果；
- 独立 `roundtrip`：初始 `ok=false` 与失败 `stage`；
- `encryption`：实际适配器、引擎指纹和加密状态；
- `nativeReadback="unverified"`、`l2="unpaired"`、`l3="unverified"`。

`stage` 依次覆盖选项、明文回读、加密 staging、侧车复制与校验、加密、密文格式校验、require 回读和原子改名。只有 require 回读完成后才替换为真实结果，避免失败时误用明文成功结论。

## 4. 配置与参数优先级

`capcutCryptoConfig.ts` 负责：

- 本地 `<userData>/capcut-crypto-config.json` 仅保存 `engineDir`、`adapterPath`；
- 临时文件 + 同目录 rename 原子保存，损坏配置安全回退；
- `export` 且 `format=capcut_draft` 时注入，其他工具与格式不变；
- 通过 `hasOwnProperty` 判断显式参数是否存在，只有未提供时才注入配置或默认适配器；
- 显式空字符串、空白或非法类型均交给原生校验，不静默替换。

主进程内部 `callNativeMcpTool`、桌面 `mcp:call-tool` 和 HTTP `mcpDesktopBridge` 使用同一注入逻辑。默认适配器从 `resources/engines/jy-draftc/jy-draftc.exe` 解析，专有 `videoeditor.dll` 仍只从用户本机引擎目录加载。

## 5. 桌面交互

- “输出为加密草稿”只在 `capcut_draft` 显示，初始关闭；`[format]` effect 在非目标格式时强制关闭。
- 引擎目录输入失焦保存，目录选择取消不改值；配置只读失败不阻断普通明文导出。
- `runExportWithSyncGate`、目标存在拒绝、重复提交锁与 variant 锁定继续复用。
- 请求加密但报告不是 encrypted、缺少目录或 require 回读失败时显示错误，不展示成功。
- 成功面板同时显示 `outputEncryption`、`roundtrip.ok` 和 `nativeReadback=unverified`。

## 6. 路径与进程安全

- 明文和加密 staging 均使用短随机目录名，避免近 `MAX_PATH` 的嵌套路径溢出。
- 主文件必须非 JSON，侧车和 `Timelines/project.json` 必须可解析为明文 JSON 对象。
- 目标已存在、源同目录、类型不匹配或回读失败时，不创建目标、不覆盖源文件。
- `encrypt_capcut_file_isolated` 继续使用独立子进程、句柄白名单、Job Object 和超时进程树回收。
- 成功路径仅在清理无错误时释放 guard，否则析构重试。

## 7. 验证分层与边界

- L0：明文结构导出与模型 roundtrip。
- L1：剪映 5.9 和 CapCut 5.7.1 的真实 `-ec/-dc` 语义回环、原生／HTTP／桌面重导入。
- L2：仍需 11.5／11.6 配对引擎的无头导出，保持 `unpaired`。
- L3：仍需原生 App 隔离打开、另存与导出，保持 `unverified`。

本设计没有证明所有剪映版本、专有资源或全部字段兼容，速度曲线、蒙版几何关键帧和专有 shader 仍按各自证据状态处理。
