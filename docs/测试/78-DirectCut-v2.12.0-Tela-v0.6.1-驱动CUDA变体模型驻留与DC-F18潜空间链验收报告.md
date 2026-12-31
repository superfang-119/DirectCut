# DirectCut v2.12.0 Tela v0.6.1 驱动级 CUDA 变体、模型驻留与 DC-F18 潜空间链验收报告

- 作者：方知微 (Fang Zhiwei) (@superfang119)
- 日期：2026-12-26
- 关联：[计划 27](../计划/27-DirectCut-Tela模型驻留与自动装卸策略开发计划.md)、[需求 17 `DC-F17`/`DC-F18`](../需求/17-DirectCut-待开发功能与竞品差距需求清单.md)、[需求 18（Tela 0.6.1 特性研究）](../需求/18-Tela-v0.6.1新特性研究与DirectCut加速集成报告.md)

---

## 1. 交付范围与结论

本轮完成四件事，全部通过验收：

1. **Tela 下载/安装管理按显卡驱动自动推荐 `cu128` / `cu134` 构建**，并把默认/最低支持引擎版本切到 **Tela `0.6.1`**。
2. **本机 `cu128` 0.6.1 目录清理并通过 DirectCut 安装器换装 `0.6.1 cu134`**（含 `l2_hints` L2 缓存提示与配套 W4A4 DLL，仅本机目录，安装包与源码仓库零捆绑 Tela 二进制和模型权重）。
3. **计划 27 模型驻留与自动装卸策略（`DC-F17`）**：按模型配方隔离的 `tela serve --start-free` 驻留槽位池、`residencyKey` 复用、三档驻留模式与 `off` 兼容模式、批量排空去抖卸载、显存安全阀、手动 worker 隔离、`perf`/`residency` 遥测。
4. **DC-F18 独立功能**：早停预览与断点续跑（`--stop-after-step` / `--resume-step`）、`saveLatent` 潜空间母版、无损 `--extend` 潜空间续接、`tela decode` 多段潜空间连续拼接单趟解码、`--prefix-noise-aug` 接缝柔化参数透传。

**全部真机验证结论：驻留复用实测图片约 15 倍、视频约 10 倍提速；驻留策略（常驻 / 空闲超时 / 每次生成完拆）与单次覆盖全部生效；DC-F18 全链路 23/23 真机断言通过；原生编译与双 CLI 自测 `365/365`、`70/70`，前端单测 `270/270`，HTTP MCP E2E `129/129`（`called=151/151 missing=none`）。**

---

## 2. 驱动级 CUDA 构建变体（`cu128` / `cu134`）

### 2.1 代码改动

| 文件 | 改动内容 |
|---|---|
| `apps/desktop/src/shared/telaEngineTypes.ts` | 新增 `TelaCudaBuildRecommendation` 与纯函数 `buildTelaCudaRecommendation`（驱动 `>=580 → cu134`、`570..579 → cu128`、驱动过旧告警、资产缺失回退、L2 hints 提示、双语原因说明）；`EngineStatusSnapshot.cudaRecommendation` 透传；`TelaModelResidencyPrefs` 与 `normalizeModelResidencyPrefs`。 |
| `apps/desktop/src/main/telaEngineManager.ts` | 新增 `getCudaRecommendation()` 供安装、状态快照、下载门禁共用；`resolveCudaVariant` 统一走推荐逻辑；`parseCudaEnvFromNvidiaSmiOutput`（支持 `KMD Version` / `Driver Version` / `CUDA UMD Version` 与 `NVIDIA-SMI` 头部）；`updateModelResidency` 与 `tela.json` 往返保存保护（C++ 写入的 `modelResidency` 不再被 TS 后续保存抹掉）。 |
| `apps/desktop/src/main/mcpDesktopBridge.ts` | `manage_engine(action='list_tela_versions')` 返回新增 `cudaRecommendation` 字段。 |
| `apps/desktop/src/renderer/src/components/tela/TelaVersionsSubTab.tsx` | 新增驱动与 CUDA 构建推荐卡片（驱动版本、最高 CUDA 版本、推荐变体与原因、`data-testid="tela-cuda-recommendation"`）；`auto` 下拉显示推荐变体；修复 `auto` 模式包大小预览固定按 `cu128` 计算与实际下载 `cu134` 不一致的问题；手动指定与驱动不兼容时给出琥珀提示；已安装 `cu128` 但驱动支持 `cu134` 时提示可升级。 |
| `apps/desktop/src/renderer/src/components/TelaFirstRunWizard.tsx` | 首次启动 CUDA 选项默认从硬编码 `cu128` 改为 `auto（按驱动推荐）`，安装按钮与进度文案显示实际解析出的变体。 |
| `resources/engines/tela-catalog.json` | 新增 `0.6.1` 发行条目（`cu128`/`cu134` 精确包体大小与 `minDriverVersion`），`minTelaVersion` 与 `recommendedTelaVersion` 均切到 `0.6.1`。 |

### 2.2 本机引擎换装（实测）

- 本机手动放置的 `cu128` 0.6.1 目录（`l2_hints=false`、缺配套 DLL、未登记 `tela.json` `versions`）已**清理**，随后用生产代码 `TelaEngineManager.installTelaVersion({ version: '0.6.1', cudaVariant: 'cu134', includeW4a4: true, activate: true })` 干净安装并激活 `managed-0.6.1-cu134`（SHA-256 校验通过）。
- 换装后 `tela.exe doctor --json --models E:/ai/tela/models` 实测：`ok: true`、`version: "0.6.1"`、`cuda_toolkit: "13.4"`、**`l2_hints: true`**、`kernel_image_ok: true`；`bin/` 内只有 `cudart64_13.dll` / `cublasLt64_13.dll`（无 CUDA 12 残留）与 `tela_w4a4-windows-x86_64-cu134.dll`。
- 本机 GPU：`NVIDIA RTX PRO 6000 Blackwell Workstation Edition`（97,859 MB 显存、CC 120），驱动 `616.64`（支持 CUDA 13.4），驱动级推荐实测返回 `cu134`（`l2HintsAvailable: true`）。
- 本机现有图片/视频真机回归：`ui-e2e-selftest.mjs --image-only`（真实 T2I 出图、超分对比、SQLite 历史）与 `--video-only`（真实视频渲染 `wallSec=21.02s`）在 `0.6.1 cu134` 上均 `1/1 PASS`。

---

## 3. 计划 27 模型驻留与自动装卸策略（`DC-F17`）

### 3.1 实现架构（已落地）

- **槽位池**：一个模型配方对应一个独立 `tela serve --start-free` 进程（`--allow-local-paths`、按配置传 `--models`、`--idle-unload-seconds`），`residencyKey` 由模型标签 + 启动参数（checkpoint/VAE/TE/量化/折叠 LoRA/显存预算/cuda-graph）稳定哈希决定；采样参数、prompt、seed、尺寸、普通 LoRA 不进键。
- **配方严格对齐 CLI**：
  - `h3_image`：`--checkpoint` + **`--image-vae`**（不是 Ideogram 的 `--vae`）+ `--quant dit` / `text` + 可选 `--text-encoder`。
  - `ideogram_4_6`：`--vae` + 皮肤折叠 LoRA（与 CLI 同条件计入启动配方）。
  - `h3_fl2va_still` / `fasth3_omniref_still` / `h3_ref2va_still`：`--audio none`，`h3_fl2va_still` 默认 turbo8 走请求级 `lora=`。
  - 视频 `h3_fl2va`：`--checkpoint` + turbo4 启动 LoRA + `--quant dit=int8/text=nvfp4/vae-video-enc=fp16`（`videoVaeQuant` 追加 `vae-video-dec`）。
  - `vramBudget != auto` 时传 `--vram-budget`（及 `--spill-dir`）并**不**开 `--cuda-graph`（与 CLI `prompt_compiler.cpp` 既有互斥规则一致），否则 `--cuda-graph auto`（视频追加 `--preload-codecs on`）。
- **三档驻留模式与 `off`**：
  - `keep_resident`：权重常驻，`maxResidentSlots`（1–4，按显存默认 1 或 2）超出时按最久未使用自动槽位淘汰；手动 `manage_tela_workers start` 的 worker 标记 `auto_managed=false`，**自动策略绝不淘汰或 `/free` 手动 worker**。
  - `idle_timeout`：直接把 `--idle-unload-seconds <idleSeconds>` 传给 Tela 内核（0.6.1 原生空闲计时），不写外部重复计时器。
  - `unload_after_each`：图片单任务结束（像素超分前显存让路）或视频队列排空去抖 `2s` 后统一 `/free`（`soft`，留进程壳快速重载）或 `stop`（`hard`）。批量入队有显式 `BatchScope` 计数，`in_flight` 本地计数 + `/health` 的 `jobs_in_progress` / `jobs_queued` 双确认，**批量中途绝不卸载**；单次调用 `residencyMode` 覆盖与全局策略分别生效。
  - `off`：不自动拉起槽位，100% 走原 `tela render` CLI（仍可复用手动启动的 worker）。
- **锁与生命周期**：暖槽快速路径只持 `mu_`，冷启动串行化 `residency_mu_`（锁顺序 `residency_mu_ → mu_`，绝不持锁跨 HTTP/CreateProcess）；`/free` 前用 `in_flight = -1` 原子认领防止「刚卸又装」竞态；`TELA_TOKENIZER_THREADS=4` 仅 Tela `>=0.6.1` 时注入（版本探测只锁独立 `ver_mu_`，修复了早期版本探测递归抢 `mu_` 造成的 `EDEADLK`）；后台驻留线程析构先 `join` 再 `stop_all_workers()`，JobObject `KILL_ON_JOB_CLOSE` 兜底异常退出。
- **MCP（151 工具总数不变）**：`manage_tela_workers` 新增 `action='set_residency'`（写内存策略并原子落盘 `%APPDATA%\DirectCut\engines\tela.json` 的 `modelResidency`），`list` 返回策略与 `perf`/`residency` 遥测（`cudaGraph`、`textEvictions`、`auxEvictions`、`degradedReason`）；`generate_asset_image`、`render_shot_draft`、`refine_shot`、`batch_render_shots` 支持单次 `residencyMode` 覆盖与 `servedVia`（`serve_resident` / `serve_manual` / `cli`）返回；队列与图片结果透传 `servedVia`。
- **UI**：设置 Tela 版本页底部新增 `TelaResidencyCard`（模式、槽位数、空闲秒数、释放粒度、版本支持提示、槽位状态、逐槽 `/free` 与全部释放按钮），驱动推荐卡片（`tela-cuda-recommendation`）与视频任务卡片 `servedVia` 驻留命中标签（`video-job-served-via`）。

### 3.2 真机实测数据（`0.6.1 cu134`）

| 场景 | 冷启动 / 首次耗时 | 驻留命中耗时 | 备注 |
|---|---|---|---|
| 图片 `h3_image`（1024×1024，8 步） | 16.5s（含进程与权重加载） | **1.1s（`servedVia=serve_resident`）** | 约 **15×** 提速，第二次无新 `tela render` 进程 |
| 视频 Draft `h3_fl2va`（480p，39 帧，4 步） | 24.2s（含进程与权重加载） | **2.38s（`servedVia=serve_resident`）** | 约 **10×** 提速；图片+视频两槽位同时驻留（`maxResidentSlots=2`） |
| `unload_after_each`（`soft`） | — | 图片完成后 `h3_image.weightsLoaded=false` 且进程壳仍在 | `/free` 卸权重留壳，重载免进程启动 |
| 批量排空（`unload_after_each`） | — | 批量完成后 `h3_fl2va.weightsLoaded=false` | 实测 25GB 级模型 `/free` 卸载体感约 6–8s，断言采用轮询等待而非固定 2s |
| 原生空闲超时（`idle_timeout`，15s） | — | 到期后 Tela 原生 `vram_loaded=false`，壳仍在 | 直接使用 `--idle-unload-seconds`，无外部重复计时器 |
| 单次覆盖 | — | `batch_residencyMode=keep_resident` 批后 `weightsLoaded=true`；`=unload_after_each` 批后 `weightsLoaded=false` | 覆盖与全局策略分别生效 |

进程退出后 `tasklist` 无本次自动拉起的 `tela.exe` 残留进程。

---

## 4. DC-F18 潜空间链与早停续跑

### 4.1 参数与原生构建器（`prompt_compiler.hpp/.cpp`）

- `render_shot_draft` / `refine_shot` 新增可选参数（SSOT 151 工具总数不变）：
  - `saveLatent`：输出 `tela_av_latent_v1` 潜空间 `.safetensors`（不挂视频 Take，返回 `latentPath`）。
  - `stopAfterStep` + `stopPreviewPath`：早停第 k 步，输出中间 latent（含 `audio_state`）与可播放预览 MP4，预览作为正常 Take 挂回镜头并返回 `previewPath` / `resumeStep`。
  - `resumeFromLatent` + `resumeStep`：`--canvas <latent> --resume-step k` 断点续跑去噪，输出正常 MP4 Take。
  - `extendFromPath` / `extendFrames` / `extendPosition`：无损 `--extend` 续接 latent 或视频。`extendFrames` 为**续接后总帧数**（Tela 语义，`--frames` 目标总帧数），必须大于源片段长度且对齐 `5+17k`（实现中同步修正了 `--frames` 目标帧数，避免「clips cover 100% of target video leaving zero generated frames」）。
  - `prefixNoiseAug`：0.6.0+ 接缝柔化参数透传（`--prefix-noise-aug`，互斥 `--canvas`/`--mask`/`--facefix`/`--dub`）。
  - `stitchLatents` / `stitchOverlaps` / `stitchOutputPath`：`tela decode` 多段潜空间连续拼接、单趟 Video VAE + BigVGAN Halo 解码，直接挂回镜头 Take。
- `run_render_cli` 复用 `__RAW_SUBCOMMAND__` 通道调用 `tela decode`；`build_tela_decode_args` 纯函数支持 `overlap=auto` 与显式 `5+17k` 重叠（含音频 4-tick 半余弦 crossfade 的 Tela 原生行为）。
- `RenderJobRecord` 新增 `attach_take`、`preview_take_path`、`served_via`、`residency_mode_override`；`on_render_job_completed` 只为 MP4/预览挂 Take，纯 latent 文件不误挂视频 Take。

### 4.2 真机链路验证（全部 PASS）

1. `stopAfterStep=2`（4 步 Draft 的早停预览）：同时产出 `.safetensors` 中间 latent 与可播放预览 MP4，`early_preview_take_registered` 返回有效 `activeTakeId`。
2. `resumeFromLatent + resumeStep=2`：断点续跑去噪成功，产出正常 MP4 Take。
3. `saveLatent`：产出完整 `tela_av_latent_v1` 母版（含音频信息），`save_latent_master_ok` 通过。
4. `extendFromPath=segA, extendFrames=73, extendPosition=tail, saveLatent`：无损续接生成第二段 latent（`latent_extend_lossless_ok`），源片段无 VAE 往返损失。
5. `stitchLatents=[segA, segB], stitchOverlaps=['auto']`：`tela decode` 一趟连续拼接解码出 `latent_decode_*.mp4` 并挂为镜头 Take（`tela_decode_stitch_ok`）。
6. `prefixNoiseAug=0.1`：在 `0.6.1` 上正常出片（`isError=false`）。
7. `stop_all` 后 `tasklist` 无残留 `tela.exe`。

---

## 5. 全栈门禁结果

| 门禁 | 结果 |
|---|---|
| `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | PASS（151/151，`ssot_full_driven=true`，`sha256=6e422142d2d1`） |
| `node scripts/check-studio-i18n.mjs` | PASS（0 硬编码中文、0 功能 emoji） |
| `node scripts/check-testid-conflicts.mjs` | PASS（1466 个 `data-testid`，0 冲突） |
| 原生编译（`native/build` `directcut-cli`、`native/build-studio` `directstudio-cli`、`native/build-addon` `directcut_core.node`，全部串行 `-j 4`） | PASS（0 error） |
| `directcut-cli --selftest` | **365/365**（基线 357 + 新增 8 组：`RESIDENCY.*`、`DC_F18.*` 纯函数断言） |
| `directstudio-cli --selftest` | **70/70**（基线 62 + 8，含早期发现的 `mu_` 递归死锁修复验证） |
| 前端 `pnpm test:unit` | **270/270**（基线 267 + 新增 `cudaRecommendation` 矩阵、驻留持久化与隔离推荐契约断言） |
| `pnpm typecheck`（`tsconfig.node.json` + `tsconfig.web.json`） | 0 error |
| `pnpm build` | PASS |
| `pnpm mcp:check` | PASS（151 tools, 5 groups, 9 resources, 14 aliases） |
| `pnpm test:mcp`（全量 HTTP MCP E2E） | **129/129 PASS**，`called=151/151 missing=none`，含 `RESIDENCY_V26.set_residency_and_dcf18_validation` 与驱动推荐断言 |
| `node scripts/make-icon.mjs --check` | PASS |
| `pnpm release:dry-run` | `DRY-RUN OK (v2.12.0)`，安装包与源码零捆绑 Tela 二进制与模型权重（`forbidden=0`） |
| 真机图片 T2I / 视频渲染回归（`ui-e2e-selftest --image-only` / `--video-only`） | 各 `1/1 PASS`（`0.6.1 cu134`） |
| 完整 CDP UI E2E（`scripts/ui-e2e-selftest.mjs`） | **60 passed, 1 failed（350.00s）**，`exceptions=0, consoleErrors=0`；唯一失败为既有 M15 画布 fitAll/fitSelection 基线项（与本轮功能无关），M32 恢复条失败已修复（驻留健康等待在子进程退出时立即回退 CLI） |
| 新 UI 组件点击级专项验收（驱动推荐与驻留卡片、潜空间面板） | **7/7 PASS**：`tela-cuda-recommendation` 存在、`auto` 显示推荐变体、`TelaResidencyCard` 渲染、`unload_after_each` 与 `idle_timeout(15s)` 点击后 `tela.json` 正确持久化、`video-latent-lab` 展开后早停/潜空间段/拼接按钮齐全 |
| 生产配置驱动探测只读核验 | **3/3 PASS**：`cudaRecommendation.driverVersion = "616.64"`、`variant = "cu134"`、`l2HintsAvailable = true`（生产 `TelaEngineManager` 直接读 `nvidia-smi` 实测；隔离测试环境刻意不探测宿主机硬件，显示保守 `cu128` 回退属预期隔离行为） |
| 真机驻留与 DC-F18 综合验收 | **23/23 PASS，0 failed** |

---

## 6. 已知边界与后续事项

- `Tela >= 0.5.26` 才启用驻留（`--start-free` / `--idle-unload-seconds`）；低于该版本驻留模式自动按 `off` 处理并在 `list`/`set_residency` 返回 `supported:false, minTelaVersion:"0.5.26"`。默认与推荐引擎版本已切到 `0.6.1`。
- `h3_image` 与 `h3_fl2va` 等 serve 不支持的特殊采样/facefix/ControlNet/windowed 长视频/`spectral`/复杂 `dials` 仍明确回退 CLI，不假装驻留命中；像素超分继续独立 CLI（防 32B TE deload），`unload_after_each` 时先 `/free` 再跑超分避免显存挤兑。
- 大模型 `/free` 卸载耗时数秒到约 8 秒（25GB 级 h3_fl2va 实测约 6–8s），不是瞬时完成；UI 展示以 Tela `/health` 真实 `vram_loaded` 状态为准。
- 0.6.1 新增原生提示：`cfg=1.0` 同时使用音频生成时 Tela 会警告音频 latents 可能退化（建议音频 LoRA 或 `--cfg > 1.0` 或 `--audio none`）；窗口化长视频时 Tela 自动关闭 `reuse`/`ref-cache`/`step-cache`，DirectCut 的 serve 白名单已同步这些互斥规则。
- 后续可选项（未列入本轮交付）：`bake_refmod` 走驻留 serve `/v1/refmods`（需先验证请求字段）、`--save-request`/`--request` 请求级缓存向 MCP 暴露、 serve `/v1/images/edits` 图像编辑、视频 `/remix` 与多镜头 storyboard 直接 serve 化。
- 完整 CDP UI 回归的既有 M15 画布 fitAll/fitSelection 基线失败项按报告 70–77 记录单独对照，与本次新增功能无关；M32 恢复条失败已定位并修复（`ensure_resident_slot` 在 serve 子进程退出时立即回退 CLI，避免 fake 引擎上最长 240s 健康等待导致恢复条超时）。
