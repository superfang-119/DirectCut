# DirectCut Tela 模型驻留与原生加速特性深度利用开发计划

- 作者：方知微 (Fang Zhiwei) (@superfang119)
- 目标版本：`DirectCut v2.12.x`（基于当前 `v2.12.0` 工作区）
- 最低引擎前提：**Tela `>= v0.6.1`（推荐 `cu134` 构建）**，驻留能力最低门禁 `>= v0.5.26`（`--start-free` / `--idle-unload-seconds` / `POST /free`）
- 状态：**已完成验收**（2026-12-26，见 [测试 78](../测试/78-DirectCut-v2.12.0-Tela-v0.6.1-驱动CUDA变体模型驻留与DC-F18潜空间链验收报告.md)；含 Tela `0.6.1` 驱动级 `cu128`/`cu134` 推荐、计划 27 模型驻留与 DC-F18 潜空间链全量真机验收）
- 关联需求：`DC-F17`（`docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md`）

---

## 1. 目标与设计原则

### 1.1 当前痛点（代码已核实）

1. **默认图片模型 `h3_image` 100% 走 CLI 子进程**：`TelaRuntime::try_render_image_via_serve`（`native/studio/src/tela_runtime.cpp:1658`）写死只接 `ideogram_4_6`，且只查已运行的 worker（`find_ready_worker`）从不自动拉起。图片页 `ImageStage` 和 `h3_fl2va_still` / `fasth3_omniref_still` / `h3_ref2va_still` 等扩展模型每次出图都冷启动 `tela render`、加载权重、退出全卸。
2. **视频驻留形同虚设**：`try_render_video_via_serve`（`tela_runtime.cpp:1705`）同样只查已存在的 `h3_fl2va` worker；用户不手动 `manage_tela_workers start` 时永远找不到 worker，`fast_executor` 返回 `false` 后回退 CLI。
3. **批量同模型反复装卸**：`batch_render_shots`（`studio_mcp_render_qa.cpp:1715`）逐条入队，未命中 serve 时每条镜头都重新启动进程、加载 TE/DiT/VAE。
4. **已有 serve 路径没有对齐 CLI 的原生加速参数**：
   - `manage_tela_workers` 的 serve 预设未透传全局 `vramBudget` / `spillDir` / `videoVaeQuant`（`LocalTelaConfig` 已经从 `tela.json` 读出了这些值，见 `tela_runtime.cpp:755-776`，但 serve 完全没用）；
   - CLI 在 `prompt_compiler.cpp:1842-1845` 支持 `--plato-key` + 小 Qwen3-VL 文本编码器加速，serve 预设完全没传；
   - CLI 在 `--vram-budget != auto` 时跳过 `--cuda-graph auto`（`prompt_compiler.cpp:1521-1525`），serve 预设却写死 `--cuda-graph auto`；
   - `h3_image` 的 VAE 参数在 CLI 是 `--image-vae`（`prompt_compiler.cpp:1312`），不是 Ideogram 的 `--vae`；
   - 现有 serve 白名单把带 `refs` / `last_frame` / `step_cache` 的任务全部推回 CLI，而这些在 Tela 0.5.26 serve 的 `options` / 请求字段里大多原生支持。

### 1.2 设计原则（充分利用 Tela 原生能力，不在外层重造轮子）

- **Tela 内建机制优先**：能用 `--idle-unload-seconds`、`/free`、`lora=` 请求级热切换、`latent-upscaler=`、`refiner-residency`、内建 `prompt_cache`、内建 CUDA Graph 与 `ref-cache` 解决的，绝不自己写进程强杀或重复计时器。
- **读取 Tela 遥测做决策，不盲猜**：直接消费 `/health` 的 `perf`（`cuda_graph`/`text_evictions`/`heap_parks`/`warnings`）与 `residency`（`aux_resident`/`aux_tier`/`host_resident_bytes`/`aux_evictions`/`degraded_reason`）字段判断驻留健康度。
- **一个模型配方一个独立槽位进程**：保证每个槽位的 CUDA Graph、内建 `prompt_cache`、`ref-cache` 和量化/TE/VAE 配置相互隔离、持续保温，绝不跨模型互相污染或反复失效。
- **诚实回退**：serve 做不到或显存/内存不足时回退 CLI，返回 `servedVia` 与 `fallbackReason`，不假装驻留加速生效。

---

## 2. Tela 0.5.26 原生特性摸底结论（`--help` + 二进制符号 + 现有代码交叉验证）

### 2.1 驻留与显存管理原生能力

| 原生能力 | 实证来源 | 我们怎么用 |
|---|---|---|
| `--start-free` | `serve --help`、实测 `/health.vram_loaded=false` | 所有自动槽位零显存起壳，首个请求或预热时再装载 |
| `--idle-unload-seconds <n>` | `serve --help`（0.5.26 新增），`/health.idle_unload_seconds` 回读 | **`idle_timeout` 模式直接传原生参数交给 Tela 内核计时卸载**，Tela 自己知道 `jobs_in_progress`/`jobs_queued`，不会卸在任务中途；其它模式传 `0` 关闭 |
| `POST /free` | 实测 200 `{"ok":true,"vram_free_mb":...}` | 软卸载权重、保留进程壳与 HTTP 服务，用于「每次生成完都拆」、LRU 显存让路和「立即释放」按钮 |
| `GET /health` 富字段 | 实测 + 二进制字符串：`status/ready/vram_loaded/idle_unload_seconds/preload_codecs/renders/jobs_queued/jobs_in_progress/strict_fastpath/has_render` + `perf` + `residency` | 槽位状态展示、安全卸载前置检查（`in_flight==0 && jobs_in_progress==0 && jobs_queued==0`）、性能退化诊断 |
| `perf` 子对象 | 二进制键：`cuda_graph`（如 `ON(nodes={},replays={},partial={})` 或 `OFF(...)`）、`pdl`、`fusions`、`text_evictions`、`heap_parks`、`warnings`、`notes` | 把真实 `cuda_graph` 命中/部分捕获、`text_evictions`（TE 被挤出显存次数）、`heap_parks`（权重停泊到内存次数）透传到 UI 与 MCP 返回，定位「为什么没加速」 |
| `residency` 子对象（辅助阶段驻留） | 二进制键：`has_aux_stages`、`preload_requested`、`aux_resident`、`aux_tier`、`host_resident_bytes`、`spill_bytes`、`aux_evictions`、`degraded_reason` | 监控 refiner / latent-upscaler 等辅助模型的驻留层级与换入换出；当 `aux_evictions` 频繁或出现 `degraded_reason` 时给出调优建议或自动调整策略 |
| `--refiner-residency auto\|host`（H3 专属） | `--help`：host 用约 1.5 GiB 系统内存；二进制警告：`refiner-residency=host requires more available RAM` | 显存吃紧但内存充裕（如剩余 RAM ≥ 16 GiB）时启用 `host`，让 refiner 驻留内存而非挤显存；内存不足严禁强开 |
| `--vram-budget` / `--ram-budget` / `--spill-dir` / `--preload-codecs` | `--help` 与现有 `LocalTelaConfig` | serve 启动参数对齐全局 `tela.json` `runtime` 设置；`budget != auto` 时不强开 `cuda-graph`；监控 `preload_codecs degraded to disk` 退化提示 |
| `/metrics` Prometheus 端点 | 二进制字符串：`tela_ready`、`tela_jobs_queued`、`tela_jobs_active`、`tela_requests_total`、`tela_renders_total`、`tela_vram_free_bytes` | 保留作为调试/压测可选观测口，常规逻辑用 `/health` 即可 |

### 2.2 推理与采样加速原生能力

| 原生能力 | 参数/接口 | 加速点与互斥规则（二进制已验证） |
|---|---|---|
| 内建提示词缓存 `prompt_cache` | 进程内自动（日志/字符串 `prompt_cache=hit`） | 同槽位重复提示词免跑文本编码器；**这是同槽位复用优于每次重开进程的核心收益之一** |
| 请求级 LoRA 热切换 | `options: ["lora=<file>:<strength>"]` 或 `"lora=none"`（现有 `tela_runtime.cpp:1758-1762` 与 `prompt_compiler.cpp:2140` 已在用） | 同一底模换普通 LoRA/权重**不用新建槽位、不用重启进程**；二进制亦显示支持 `branch`/`ref` 类型。仅**启动期 `:fold` 折叠 LoRA** 改变基础权重结构，必须计入配方键 |
| 原地潜空间超分 `latent-upscaler` | `options: ["latent-upscaler=<spec>"]`（现有代码 `tela_runtime.cpp:1763-1773` 已用） | `BalancedLatentUp` / 两步法潜空间放大无需离开 serve 进程；配合 `--refiner-residency` 与 `aux_resident` 保持辅助模型热驻留。**像素超分 `--upscaler` 继续禁用进 serve**（防 32B TE deload 20s 惩罚，`build_serve_payload_safe` 安全守卫保留） |
| 稀疏注意力 `--spark` | CLI `--spark on --spark-reblock-reuse on`；serve `options: ["spark=on"]`（`build_serve_payload_safe` 已传 `spark=on`） | 稀疏注意力加速；注意 `shot.spark` 默认 `true`。二进制有 `spark_fallback=dense` 日志，压测时确认未退化稠密 |
| 步缓存 `--step-cache` | `off` / `liteca` / `tea` / `taylor` / `reuse`（`shot.step_cache` 支持 `off|liteca|tea`） | `liteca` 对 ≥10 步确定性 ODE（如 `euler`）加速明显。**互斥硬规则（二进制原文）**：`liteca disables ref_cache and reuse`；ControlNet 不支持 step-cache/reuse/ref-cache |
| 参考缓存 `--ref-cache` | `off` / `auto` / `dna` / `dna:<steps>`（`shot.ref_cache_dna` 控制，CLI 传 `dna`） | Ref2VA / 多参考图重复出片时缓存参考编码，避免每次重算参考 tokens。**互斥**：`liteca`、`spectral_trace`、`keyframe_until`、ControlNet 会关闭或不支持 ref_cache/reuse（触发这些条件时不传 `ref-cache`） |
| CUDA Graph 与严格快速路径 | `--cuda-graph off\|on\|auto`、`--strict-fastpath on\|off` | 默认 `--cuda-graph auto` 保持内核捕获与重放（`/health.perf.cuda_graph` 验证 `replays` 增长）；`strict-fastpath on` 作为诊断开关，让 Tela 明确报出为什么没走快路径（`strict_fastpath` 字段与 `notes`），默认不强开以免报错中断出图 |
| `swiglu-quant` 与细粒度量化 | `--swiglu-quant on\|off`、`--quant attn=fp8\|fp4\|int8`、`vae-video-dec=int8\|int8:bf16\|int4\|fp16` | `videoVaeQuant`（已在 `tela.json`）映射为 `--quant vae-video-dec=<q>` 加速 VAE 解码；`dit`/`text` 量化严格沿用 `resolve_image_model_bundle` 的 `dit_quant`/`text_quant` 与模型文件名推断（不擅自改默认精度，避免画质漂移） |
| 快速预览解码 TAEH3 | `payload["preview"]="on"` + `/v1/videos/{id}/preview`（现有代码已实现） | 继续沿用，实时预览不拖慢主去噪（`/preview` 仅在 `in_progress` 可用，二进制已确认） |

### 2.3 serve 原生 HTTP 接口全景（二进制路由与错误文案实证）

| 方法与路由 | 关键请求/响应字段 | 本期利用方式 |
|---|---|---|
| `POST /v1/images/generations` | `prompt`、`model`、`size`（`WxH` 字符串）、`steps`、`seed`、`n`(1..10)、`cfg`/`options`（`cfg=`、`prompt-neg=`、`sampler=`、`lora=`、`shift=`、`knots=` 等 key=value 字符串或 JSON）、`response_format: b64_json` | 主力图片生成接口；放开到 `h3_image` 及 H3 系 still 模型 |
| `POST /v1/images/edits` | `image`（data URI / multipart 文件 / `image_url`）、`mask`、`mask_invert`、`mask_grow`、`mask_feather` 或 `inpaint_mask`、`prompt`、`denoise` | 阶段 2 可选：图片编辑/局部重绘走驻留槽位，替代 `tela render --canvas ... --mask` CLI 冷启动 |
| `POST /v1/videos` | `prompt`、`model`、`size`、`frames`、`steps`、`seed`、`options`（含 `lora=`、`cfg=`、`shift=`、`spark=`、`audio=`、`latent-upscaler=`、`lora=`、`window-*`、`ref-cache=`、`step-cache=` 等）、`input_reference`（字符串 data URI 或 `{"image_url":"..."}`）、`preview`；首尾帧/参考图对应 option 键 `first-frame`、`last-frame` 或结构化 `ref`（支持 `size: match\|max`、`window`、`prompt_only`）/ `refmod` | 主力视频接口；阶段 0 探针确认 `first-frame`/`last-frame`/`ref` 放置位置后扩大白名单（FL2VA 尾帧、带参考图镜头） |
| `GET /v1/videos/{id}` / `GET .../preview` | `status`（`queued`/`in_progress`/`completed`/`failed`）、`progress`、`preview_available` | 沿用现有轮询与预览逻辑，补上 `cancel_flag` 协作取消 |
| `POST /v1/videos/{id}/remix` | 已完成 `video_id` + `prompt` 等（二进制：`video job must be completed before remixing`） | 阶段 2 可选：视频 Remix/变体直接复用 serve 内已完成任务上下文，省掉重新装载与初始化 |
| `POST /v1/refmods` | `ref`/`refs`、`out`（必填字符串）、`name` 等；响应含 **`wall_ms` / `dit_ms` / `encode_ms` / `decode_ms` / `io_ms` / `cache_hit`** | 阶段 2：替代 `tela refmod` CLI 子进程做参考模型烘焙，直接吃驻留 TE/VAE 并拿到分项耗时 |
| `GET /v1/models` | 本地 checkpoint 列表（`id` 为文件名，`capabilities` 区分 image/video） | 校验配方 checkpoint 存在性；若 payload 传 `"model"` 可快速 404 自检 |
| 优雅停机 / 排空 | 二进制含 `draining` / `server is shutting down` / `shutdown complete (renders={})`，未发现公开 `/shutdown` 路由 | 不依赖未公开路由；停止自动槽位仍用 JobObject 托管进程退出（`stop_serve_worker`），先 `free` 软卸再停壳非必需 |

### 2.4 为什么坚持「每配方独立槽位进程」而不是单进程 `"model"` 来回切

1. **保护 CUDA Graph 与 `prompt_cache` 命中**：CUDA Graph 捕获和提示词缓存都绑定具体模型与量化布局；单进程内频繁换模型会导致 Graph 重捕获、`prompt_cache` 失效和权重反复换载。
2. **隔离启动期参数**：`--image-vae`（H3 图片）与 `--vae`（Ideogram）、`--lora ...:fold`、`--quant`、TE 文件各不相同；独立进程各自固定启动参数，永远不会串配置。
3. **本机显存充裕，池化收益极高**：当前机器实测 `/health` 报告 `vram_total_mb ≈ 97859`（约 96 GB 显存），默认即可安全开启 `maxResidentSlots = 2`（图片 + 视频各驻留一个模型），同时保留小显存机器的安全默认值与 VRAM 安全阀。

---

## 3. 驻留模式与 Tela 原生参数映射

### 3.1 模式映射表（修订：空闲卸载交给 Tela 原生 `--idle-unload-seconds`）

| `residencyMode` | 中文名 | serve 启动参数 | C++ 策略层动作 | 下次同模型生成 |
|---|---|---|---|---|
| `keep_resident` | 常驻不拆（默认） | `--start-free --idle-unload-seconds 0` | 生成后不动；仅当超出 `maxResidentSlots` 或显存安全阀触发时按 LRU 处理自动槽位 | 权重在显存 + CUDA Graph 热 + prompt_cache 命中，最快 |
| `idle_timeout` | 空闲超时后拆 | `--start-free --idle-unload-seconds <idleSeconds>` | **不写外部空闲计时器**；只读 `/health.idle_unload_seconds` 与 `vram_loaded` 展示剩余状态（Tela 内核按自身任务队列安全卸载）；如需卸载强度为 `hard` 才在到期且空闲时停进程壳（默认 soft 交给原生即可） | 超时内直接命中；超时后壳仍在、自动重载权重 |
| `unload_after_each` | 每次生成完都拆 | `--start-free --idle-unload-seconds 0` | 图片任务整体结束（含超分前让路）或视频队列排空去抖 2s 后，对目标自动槽位执行 `soft`（`POST /free`）或 `hard`（停进程） | 重新加载权重（`soft` 免进程启动） |
| `off` | 关闭驻留（兼容） | 不拉起自动槽位 | 渲染直接走既有 `tela render` CLI 路径，与现状 100% 一致 | 每次冷启动 |

其它参数：
- `maxResidentSlots`：整数 `1–4`。默认规则：检测到总显存 `>= 48 GiB` 默认 `2`（图视双驻留），`24–48 GiB` 默认 `1`，`< 24 GiB` 默认 `1` 且默认模式降为 `idle_timeout`（`idleSeconds=180`）。
- `idleSeconds`：`10–86400`，默认 `300`，仅 `idle_timeout` 生效。
- `unloadGranularity`：`soft`（默认，`/free`）| `hard`（停进程壳）。
- **修改 `idleSeconds` 或 `unloadGranularity` 的生效方式**：`--idle-unload-seconds` 是启动参数，因此 `set_residency` 修改它时，平滑回收当前空闲（`in_flight==0` 且 `/health` 无任务）的 `auto_managed` 槽位进程壳（`stop`），下次生成按新参数自动拉起；正在干活的槽位标记待回收，跑完当前任务后由 2s  housekeeping tick 回收，**绝不打断在跑任务**。`keep_resident` ↔ `unload_after_each` 切换不需要重启壳（`idle-unload-seconds` 同为 0，仅 C++ 策略行为改变）。

### 3.2 配置持久化与优先级

- 持久化在 `%APPDATA%\DirectCut\engines\tela.json` 的 `modelResidency`（与 `runtime` 平级，不写工程文件）：

```json
{
  "modelResidency": {
    "mode": "keep_resident",
    "maxResidentSlots": 2,
    "idleSeconds": 300,
    "unloadGranularity": "soft",
    "strictFastpath": false
  }
}
```

- **C++ 读取直接挂在现有 `LocalTelaConfig` 缓存加载器里**（`tela_runtime.cpp:755-795` 已实现按文件 mtime/size 缓存读取 `tela.json`，含 `runtime.vramBudget` / `spillDir` / `videoVaeQuant` 与 `DIRECTCUT_TELA_*` 环境变量覆盖）：在 `LocalTelaConfig` 中增加 `residency_mode` / `residency_max_slots` / `residency_idle_seconds` / `residency_granularity` 字段一并解析并享受同一份 mtime 缓存，不另起文件监听。
- 优先级：单次 MCP 参数覆盖 > 环境变量（`DIRECTCUT_TELA_RESIDENCY_MODE` / `DIRECTCUT_TELA_IDLE_SECONDS` / `DIRECTCUT_TELA_MAX_SLOTS`）> `tela.json` `modelResidency` > 按显存分档默认值。
- 版本门禁：`tela --version` 输出为 `sfumato tela 0.5.26 (abi v5)`，解析用正则 `(\d+)\.(\d+)\.(\d+)` 提取三段版本号（不能假设行首就是数字），结果按 `tela_exe` 路径缓存。`< 0.5.26` 时强制按 `off` 处理并返回 `supported:false, minTelaVersion:"0.5.26"`。

---

## 4. 配方生成、槽位调度与安全不变式

### 4.1 `ModelRecipe` 与 `residencyKey`（修订：严格对齐 CLI 分支与互斥规则）

每个配方包含 `family`（`model_label`）、`serve_args`（进程固定参数）与 `residency_key`。

**图片配方 `resolve_serve_recipe_image(shot, cfg)`**（白名单内才生成，其余返回不支持原因走 CLI）：
- `h3_image`（`image_task` 为空或 `t2i`）：
  - `--checkpoint <resolve_image_model_bundle("h3_image", cfg).checkpoint_path || cfg.h3_image_checkpoint>`
  - `--image-vae <bundle.vae_path || cfg.h3_image_vae>`（**注意是 `--image-vae` 不是 `--vae`**）
  - `--quant dit=<bundle.dit_quant>`、`--quant text=<bundle.text_quant || "nvfp4">`
  - `bundle.text_encoder_path` 非空时传 `--text-encoder <path>`；若该模型分支适用 `resolve_plato_text_encoder_and_key(cfg)` 且与 CLI 分支一致，传 `--plato-key`（阶段 0 对 `h3_image` 验证 plato 兼容性，CLI `h3_image` 分支本身未加 plato 时图片 serve 也不加，保持与对应 CLI 分支严格一致）。
  - `--audio none` 不传（`h3_image` CLI 分支未传则 serve 也不传，以 CLI 为准）。
- `ideogram_4_6`：沿用现有 `manage_tela_workers` ideogram 参数（`--checkpoint` / `--text-encoder` / `--vae` / `--quant dit=... text=...`），皮肤折叠 LoRA（`resolve_ideogram_skin_lora_path` `:fold`）**计入 `residencyKey`**；普通 `shot.lora_path` 走请求 `options` 的 `lora=`，**不进** `residencyKey`。
- `h3_fl2va_still` / `fasth3_omniref_still` / `h3_ref2va_still`（无 refs 或白名单允许的 still 场景）：对齐 CLI `--checkpoint` + `--quant dit=... text=nvfp4` + `--audio none`；默认 `h3_fl2va_still` 的 turbo8 LoRA 若非 fold 则可通过 `options` 的 `lora=` 下发（阶段 0 验证）。
- `custom` checkpoint 暂不进入自动 serve 白名单（family 推导复杂），走原 CLI。

**视频配方 `resolve_serve_recipe_video(shot, tier, cfg)`**：
- 底参：`--checkpoint <cfg.h3_fl2va_checkpoint 或解析路径>` + `--lora <h3_turbo4_lora>:1.0`（若该 turbo4 是配方固定的常挂 LoRA 则计入 `residencyKey`；`BalancedLatentUp` 场景按现有代码在请求 `options` 里用 `lora=none` + `lora=<turbo8>:1.0` 切换——阶段 0 需验证：在启动带 `--lora turbo4:1.0` 的 worker 上发 `options:["lora=none", "lora=turbo8:1.0"]` 是否干净生效；若叠加有残留，则把 `turbo4` 基础 LoRA 改为请求级下发或按 LoRA 组合分槽，保证与 CLI 完全一致）。**这条列入阶段 0 必测项，绝不靠猜。**
- 量化与 VAE：传 `--quant dit=int8`、`--quant text=nvfp4`（与 CLI/现有 preset 对齐）；若 `LocalTelaConfig.video_vae_quant` 非空则加 `--quant vae-video-dec=<video_vae_quant>`。
- 显存预算与 CUDA Graph（严格对齐 `prompt_compiler.cpp:1521-1525`）：
  - `vram_budget` 非空且 `!= "auto"`：传 `--vram-budget <budget>`（及 `--spill-dir <dir>` 若配置），**不传 `--cuda-graph auto`**。
  - 否则：传 `--cuda-graph auto`；`preload_codecs` 开启且 RAM 充裕时传 `--preload-codecs on`（若 `/health` 报 `preload_codecs degraded to disk`，自动去掉该 flag 重建壳并记录原因）。
- `refiner-residency`：当 `hw.free_ram_mib` 充裕（≥16 GiB）且（显存偏紧或观测到 `aux_evictions` 持续增长）时传 `--refiner-residency host`，否则默认 `auto`。
- 首版自动白名单与分阶段扩大：
  - **阶段 1 直接放开**：现有 `t2va`/`i2va` Draft/BalancedLatentUp 白名单（移除「必须已手动启动 worker」限制，改为自动确保槽位）+ `h3_image` 及 H3 still 图片白名单。
  - **阶段 0 验证后在阶段 1 尾/阶段 2 放开**：
    - `FL2VA` 尾帧与多参考：确认 `/v1/videos` 的 `first-frame` / `last-frame` 或 `ref` 字段格式后放开 `last_frame_asset_id` 与常见 `shot.refs`（`size_mode` 映射 `match`/`max`）；
    - `step_cache`（`liteca`/`tea`）：通过 `options` 传 `step-cache=<val>`，并执行原生互斥守卫：`step_cache=="liteca"` 时强制不带 `ref-cache`（二进制：`liteca disables ref_cache and reuse`）；ControlNet / `keyframe_until` / `spectral` 非 off 保持 CLI 回退（项目实测 spectral 关闭 cuda_graph 且影响画质，`prompt_compiler.cpp:2153` 明确禁用）；
    - `ref_cache_dna`：通过 `options` 传 `ref-cache=dna`，仅在非 `liteca`、非 ControlNet 时附带；
    - `facefix` / 复杂 `dials` / `window_blend` 非默认：保持 CLI 回退（serve options 虽部分支持，但收益小风险高，不盲目扩）。

### 4.2 槽位池、状态与 `in_flight` 保护

- 槽位 ID：`auto_<family>_<hash8>`，`WorkerEntry` 扩展：
  - `bool auto_managed = false`（手动 `manage_tela_workers start` 为 `false`，自动策略永不淘汰或 `/free` 手动 worker）；
  - `std::string residency_key`、`int in_flight = 0`、`std::chrono::steady_clock::time_point last_used_at`、`bool recycle_pending = false`（改了 `idleSeconds` 待回收标记）。
- 状态派生自 `/health` + 本地计数：`parked`（壳在 `vram_loaded=false`）、`loading`（`in_flight>0 && !vram_loaded`）、`ready_resident`（`vram_loaded && in_flight==0`）、`busy`（`in_flight>0 || jobs_in_progress>0 || jobs_queued>0`）、`stopped`（进程退出）。
- `ensure_resident_slot(recipe, policy)` 流程：
  1. `policy.mode == "off"` 或 Tela `< 0.5.26` → 返回空（走 CLI）。
  2. 锁内查 `auto_managed && residency_key == recipe.residency_key` 且进程存活且无 `recycle_pending` 的槽位 → 复用；若无，进入 `residency_mu_` 串行化创建流程（双检查防并发重复拉起）。
  3. 若 `auto_managed` 槽位数量已达 `maxResidentSlots`：选 `last_used_at` 最旧且 `in_flight==0` 的自动槽位，先 `POST /free` 确认显存回落或直接 `stop_serve_worker` 回收（跨模型淘汰直接 `stop` 连壳释放最干净；同模型壳若因 `idleSeconds` 参数变更回收也走 `stop`）。
  4. **显存安全阀**：结合 `run_doctor()` 与存活槽位 `/health.vram_free_mb` 检查可用显存；不足时先对空闲非目标自动槽位 `/free`，仍不足则放弃本次 serve 回退 CLI 并记录 `fallbackReason="vram_pressure"`。
  5. 动态分配空闲 loopback 端口（Winsock 绑 `127.0.0.1:0` 取端口后关闭，最多重试 5 次），调 `start_serve_worker(..., start_free=true, idle_unload_seconds=idle_or_zero)`；同时把 `--start-free` 与 `--idle-unload-seconds N` 由 `start_serve_worker` 内部统一拼装并去重（`manage_tela_workers start` 不再重复手动 push，避免一份命令行出现两次 flag）。
  6. 轮询 `/health` 至 `status=="ok"`（`--start-free` 下不要求 `vram_loaded=true`，最多 60s）；失败则停壳清理并回退 CLI。
  7. 所有 HTTP 请求带 `Authorization: Bearer <api_key>`；同时给 `find_ready_worker` / `list_workers` 的 `/health` GET 补上 Bearer 头（防止开启 `--api-key` 后 `/health` 401 误判未就绪）。

### 4.3 请求执行与可观测性增强

- `try_render_image_via_serve` / `try_render_video_via_serve` 改为非 `const`（调用处 `runtime_` 均非 const）：
  - 拿到槽位后先在 `mu_` 下 `in_flight++`，结束（含异常、取消）在 RAII 守卫里 `in_flight--`、`last_used_at = now`。
  - 视频取消：轮询循环检查 `cancel_flag` 时，若有可用取消接口则调用，否则停止本地轮询并标记该槽位 `recycle_pending`（因为 serve 端任务可能还在跑，**绝不立即 `/free`**，等 `/health.jobs_in_progress==0` 后再回收）——这修复了「取消后直接回退 CLI 导致 CLI 和 serve 同时抢显存」的隐患（二进制有 `cannot delete a video job while in_progress` 提示，所以不盲目调 DELETE 当取消用）。
  - 解析并附带性能信息：从 serve 日志解析既有 `parse_tela_perf`（`load` / `enc` / `dit` / `vae` / `total` / `peak_vram` / `cuda_graph` / `text_evictions` 行格式在二进制中已确认）和 `/health` 的 `perf`/`residency` 摘要，写入 `out_res.perf.raw_line` 及工具返回 JSON 的可选 `residencyInfo` 字段（`servedVia` = `"serve_resident"` | `"serve_on_demand"` | `"cli_fallback"`、`fallbackReason`、`wallSec`、`promptCacheHint`、`cudaGraph` 摘要）。UI 图片/视频卡片可在详情里展示「驻留命中 · 0 加载」标签。

### 4.4 「生成完」边界（批量安全 + 超分让路）

- **图片 `generate_asset_image`**：
  - `unload_after_each`：若需像素超分，**在调超分 CLI 之前先 `/free` 当前图片自动槽位**（避免像素超分 CLI 与常驻 DiT/TE 抢显存；超分完成时图片本就已卸）；无需超分时在结果落盘并 `probe_media_file` 校验通过后 `/free`（`soft`）或停壳（`hard`）。
  - `keep_resident` 但后续像素超分 CLI 显存不足时：超分前检查 `free_vram_mb`，低于阈值时自动 `/free` 空闲自动槽位让路并记录原因（不杀正在跑的槽位）。
- **视频队列 `RenderJobQueue`**：
  - 新增 `batch_scope_count` 与 RAII `BatchScope`（`begin_batch_scope`/`end_batch_scope`），`batch_render_shots` 整批入队循环持有该 scope；`has_pending_or_running()` 检查 `!queue_.empty() || any Running`。
  - `worker_loop()` 完成一个 job（状态落盘、回调 `cb(snapshot)` 执行完、`next->record.status` 更新、`cv_.notify_all()` 之后，`tela_runtime.cpp:2072-2079`）检查若队列排空且 `batch_scope_count==0`，通知 `runtime_.on_render_queue_drained()`。
  - C++ 2s 轻量 housekeeping tick（`std::condition_variable` 可唤醒）负责三件事，不发多余网络请求：
    1. `unload_after_each`：对满足「`in_flight==0`、距上次完成 ≥2s 去抖、`batch_scope_count==0`、队列无 pending/running」的自动槽位，再查一次 `/health`（`jobs_in_progress==0 && jobs_queued==0`）后执行 `soft`/`hard` 拆卸。
    2. `recycle_pending==true` 的槽位：确认空闲后 `stop` 回收。
    3. `idle_timeout` 模式下**不做主动 `/free`**（已由原生 `--idle-unload-seconds` 负责），只更新内部缓存供 `list` 快速读取。

### 4.5 锁纪律与进程生命周期

- 固定锁顺序：`residency_mu_`（槽位创建/淘汰/`/free` 串行化）→ `mu_`（`workers_` map 与计数）；任何路径不得先拿 `mu_` 再拿 `residency_mu_`；两者均**绝不跨 HTTP、`CreateProcessW` 或 sleep 持有**。
- `TelaRuntime` 析构：先置 `stopping_residency_=true` 并 `notify_all` → `residency_thread_.join()` → 既有 `stop_all_workers()`（JobObject `KILL_ON_JOB_CLOSE` 兜底异常退出）。
- 核对 `StudioMcpEngine` 成员声明顺序，确保 `job_queue_` 先于 `runtime_` 析构（避免队列线程回调已析构 runtime）。
- 后台拉起的 worker 日志写到 `resolve_work_path("logs/...")`，退出时关闭文件句柄；日志文件大小不设无界增长（每次新建槽位覆盖同名或带时间戳新文件，定期由既有日志清理策略处理）。

---

## 5. 文件级改动与 MCP / UI 契约

### 5.1 C++ 与 SSOT（保持 151 工具总数不变）

| 位置 | 改动 |
|---|---|
| `native/studio/src/tela_runtime.cpp` 及对应头文件（`LocalTelaConfig`） | 在现有 mtime 缓存的 `tela.json` 解析中增加 `modelResidency` 字段与环境变量覆盖 |
| `native/studio/include/directstudio/tela_runtime.hpp` / `tela_runtime.cpp` | `ModelResidencyPolicy`、`ModelRecipe`、版本检测（正则解析 `sfumato tela X.Y.Z`）、`ensure_resident_slot`、`set_residency_policy`、`get_residency_info`、`on_render_queue_drained`、housekeeping 线程；`WorkerEntry` 扩展；`start_serve_worker` 统一拼 `--start-free` / `--idle-unload-seconds`；`list_workers` 补充 `autoManaged`、`residencyKey`、`inFlight`、`perf`（`cudaGraph`/`textEvictions`/`heapParks`）、`residency`（`auxResident`/`auxTier`/`hostResidentBytes`/`auxEvictions`/`degradedReason`）摘要；`RenderJobQueue` 增加 `BatchScope` 与排空回调；`try_render_image_via_serve` 放开 `h3_image` 及 H3 still 配方并自动拉起，`try_render_video_via_serve` 自动拉起并按验证结果扩大参数 |
| `native/studio_mcp/src/studio_mcp_render_qa.cpp` | `manage_tela_workers` 增 `action:"set_residency"`（持久化 `tela.json` + 热更新策略与按 3.1 平滑回收壳），`list` 返回顶层 `residency` 策略与版本支持信息、每个 worker 的遥测摘要；手动 `start` 保持原有行为并修复 `startFree`/`idleUnloadSeconds` 重复拼参。`generate_asset_image` / `render_shot_draft` / `batch_render_shots` 增加可选 `residencyMode` 单次覆盖、批量 `BatchScope` 与 `servedVia` / `fallbackReason` 透传 |
| RefMod 烘焙路径（同文件内 `refmod` 相关 action） | 阶段 2：优先调驻留槽位 `POST /v1/refmods`，失败回退 `tela refmod` CLI；返回 `wall_ms`/`dit_ms`/`encode_ms`/`cache_hit` |
| `schemas/mcp-tools.ssot.json` | `manage_tela_workers.action` 增 `"set_residency"`；新增属性 `residencyMode`（`keep_resident`/`idle_timeout`/`unload_after_each`/`off`）、`maxResidentSlots`（1–4）、`idleSeconds`（10–86400）、`unloadGranularity`（`soft`/`hard`）、`strictFastpath`（bool）；`generate_asset_image`、`render_shot_draft`、`batch_render_shots` 加可选 `residencyMode`。运行 `codegen-mcp-schema.mjs --write` 同步，保持 **151/151** |

### 5.2 TS 主进程与前端 UI

- TS `TelaEngineManager` 读写 `tela.json` 时合并 `modelResidency` 默认值与范围夹取；提供 `tela:set-model-residency` / `tela:get-model-residency` IPC（落盘 + 调 native `manage_tela_workers` `set_residency`/`list`；仅剪辑模式未激活 Tela 时只落盘不拉起，严守冷启动零探测红线）。
- 新增 `TelaResidencyCard.tsx`（挂在 Tela 设置页，含模式单选、槽位数、空闲秒数、释放粒度、版本门禁提示、「当前驻留槽位与遥测」实时列表、「立即释放权重 `/free`」「停止自动槽位」按钮）。
- 在「当前驻留槽位」详情里展示 Tela 原生遥测中文/英文标签：`权重已驻留` / `CUDA Graph 重放中` / `提示词缓存` / `辅助模型驻留 (GPU/Host RAM)` / `显存空闲 xx GB`，让用户直观看到 Tela 特性在工作（出现 `degradedReason` 或频繁 `auxEvictions` 时显示优化建议）。
- `TelaGlobalConfigBar.tsx` 加驻留状态胶囊与快速切换 Popover，图片页/视频页共享。全部文案走 i18n 双语词典，零硬编码中文/emoji，`data-testid` 零冲突。

---

## 6. 阶段划分与探针清单

### 阶段 0：真机探针与基线测量（先验证再编码）

临时脚本（`outputs/_residency_probe.cjs`，跑完删除）在当前激活的 `0.5.26`（`%LOCALAPPDATA%\DirectCut\engines\tela\0.5.26\bin\tela.exe`，模型根 `E:\ai\tela\models`）执行，结束回收全部探针进程：

1. **CLI 基线耗时**：`h3_image` 默认分辨率/4K 各 2 次、`h3_fl2va` Draft T2VA 与 I2VA 各 2 次，记录 `wall_sec` 与 `[tela:perf]` 的 `load/enc/dit/vae/peak_vram` 分段耗时。
2. **`h3_image` serve Go/No-Go**：
   - 用 `--checkpoint ... --image-vae ... --quant dit=... --quant text=... --start-free --idle-unload-seconds 0` 启动槽位，调 `/v1/images/generations` 连出 2 张，核对尺寸（含默认 4K 或对齐 32 尺寸）、画质与第 2 次耗时；
   - 测 `options` 里 `lora=<普通LoRA>:0.75` 热切换与改 prompt 时 `prompt_cache` 命中情况；
   - `/free` 后确认 `vram_loaded=false`，再发请求验证自动重载成功。
3. **视频 LoRA 切换与原生 idle 验证**：
   - 验证启动带 `--lora turbo4:1.0` 的槽位收到 `options:["lora=none","lora=turbo8:1.0","latent-upscaler=..."]` 时是否正确切换（无残留叠加）；若不可靠，改为基础不带 `--lora`、每次 `options` 下发对应 LoRA（同进 `options` 不进 `residencyKey`，阶段 0 一并测）。
   - 用 `--idle-unload-seconds 15` 起壳并出图/出短视频，验证 15s 后 Tela 原生自动把 `vram_loaded` 变 `false` 且 `idle_unload_seconds` 回读为 15，下一请求自动重载。
   - 探测 `first-frame` / `last-frame` / `ref`（object `data`/`size`）在 `/v1/videos` 的请求位置与正确性。
4. **原生加速遥测采集**：确认 `/health.perf.cuda_graph`、`text_evictions`、`prompt_cache` 日志标记与 `/v1/refmods`（小样张烘焙一次测通请求字段与返回耗时字段）真实可用。

### 阶段 1：C++ 驻留池 + 原生参数对齐 + SSOT

- 按第 4、5.1 节实现并通过新增 `directcut-cli --selftest` 断言（键稳定性、互斥规则矩阵如 `liteca` 禁带 `ref-cache`、`vram-budget != auto` 不开 `cuda-graph`、JSON 回环、版本正则 `sfumato tela 0.5.26 (abi v5)` 解析、手动 worker 不进淘汰集、`in_flight`/`recycle_pending` 守卫纯函数）。
- 串行 MSBuild `-j 4`（单实例，用户桌面占用 addon 时用 NTFS 热改名或 `CloseMainWindow()`），`pnpm selftest` 与 `pnpm studio:selftest`（62/62）全过。

### 阶段 2：TS 持久化、UI、扩展覆盖与原生端点利用

- 落地 TS IPC、`TelaResidencyCard`、`TelaGlobalConfigBar` 胶囊、i18n、前端单测；验证仅剪辑模式冷启动零 Tela 探测。
- 按阶段 0 结论放开验证通过的 `FL2VA` 尾帧/`refs`/`step-cache`/`ref-cache` 白名单扩展；接入 `/v1/refmods` 烘焙走驻留槽位（带 CLI 回退）。`/v1/images/edits` 与 `/remix` 若接口探针顺利则同步接入图片编辑/Remix 入口，否则记录为后续工作包，不影响主链路交付。

### 阶段 3：全门禁与真机加速实测

- 静态门禁（codegen `--strict-cpp`、i18n、testid）→ 串行原生编译 → `selftest` / `studio:selftest` → `pnpm test:unit && pnpm typecheck && pnpm build` → `mcp:check`（151）→ `test:mcp` 与 `test:mcp:full`（`called=151/151 missing=none`，补 `set_residency` 断言）→ `release:dry-run` / `make-icon --check` → 完整 UI E2E（含新增驻留卡片交互用例，既有基线失败项如实对比记录）。
- 撰写验收报告 `docs/测试/78-...md` 并同步 `docs/测试/INDEX.md`、`docs/INDEX.md`、`AGENTS.md` 相关说明，平滑重启用户桌面窗口并确认 `Responding=True`。

---

## 7. 真机性能与功能验收矩阵（目标在本机约 96 GB 显存上实测记录）

| 场景 | 配置 | 测量指标与通过标准 |
|---|---|---|
| 图片连续同模型加速 | `keep_resident` | `h3_image` 连出 3 次：第 2、3 次 `wall_sec` 相比 CLI 冷启动显著下降（目标降幅 ≥40%，以阶段 0 实测 `load`+`enc` 基线校准），无新 `tela render` 进程，`weightsLoaded` 保持 `true`，第 2/3 次命中内建缓存 |
| 图片扩展模型驻留 | `keep_resident` | `h3_fl2va_still` 或 `fasth3_omniref_still` 连续 2 次走 serve 成功，分辨率与画质正常 |
| 图片+视频双驻留 | `maxResidentSlots=2` | 图片 → 视频 → 再图片：第 3 步图片槽位未被驱逐，直接热命中（无重新加载） |
| 原生空闲超时卸载 | `idle_timeout`, `idleSeconds=15` | 生成后 10s `vram_loaded=true`，25s 后 Tela 原生自动变为 `vram_loaded=false` 且壳 `running=true`；再次出图自动重载成功 |
| 每次生成完拆（单次） | `unload_after_each`, `soft` | 单次图片完成后自动槽位 `vram_loaded=false` 且进程壳仍在；开启像素超分时超分开始前已 `/free` |
| 每次生成完拆（批量不中途拆） | `unload_after_each` + `batch_render_shots` 2 条 | 第 1 条完成、第 2 条开始时槽位未 `/free`（权重仍在）；整批完成后约 5s 内 `vram_loaded=false` |
| 普通 LoRA 复用同槽 | 同底模不同 `lora_path` 连出 2 次 | 不新建槽位（槽位数不变），出图 LoRA 生效且不串上一个 LoRA（若探针发现 serve `lora=` 切换有残留则回退按 LoRA 分槽并在报告说明） |
| 手动 worker 隔离 | 手动 `start` 一个 worker + 自动槽位 | 自动 LRU 淘汰与模式切换从不停止或 `/free` 手动 worker |
| `off` 与退出回收 | `off` / 关闭 DirectCut | `off` 时生成走 CLI 且不拉起新 serve；关闭应用后 `Get-Process tela` 无本次自动拉起的残留进程 |

---

## 8. 风险与回滚

| 风险 | 对策 |
|---|---|
| `h3_image` serve 的 `--image-vae` / 4K 出图参数或画质与 CLI 不一致 | 阶段 0 Go/No-Go 硬门禁；不通过则 `h3_image` 保持 CLI，其余视频与 Ideogram 驻留照常交付并如实记录 |
| serve `options` 的 `lora=` 叠加在启动 `--lora` 上有残留，或 FL2VA 尾帧/refs 字段格式不符 | 阶段 0 实测；LoRA 改为全部请求级下发或按 LoRA 分槽；未验证字段不进白名单，保持 CLI 回退 |
| `--idle-unload-seconds` 原生卸载与外部 `/free` 重叠 | `idle_timeout` 只用原生参数不在外部写 `/free` 计时器；`unload_after_each` 固定传 `--idle-unload-seconds 0`，两者互斥不混用 |
| 像素超分 CLI 与常驻权重抢显存 | 超分前检查空闲显存，必要时先 `/free` 空闲自动槽位；显存安全阀不通过直接回退 CLI |
| 视频任务取消后 serve 内部仍在跑导致显存重叠 | 取消时不立即 `/free`、不盲目 DELETE，标记 `recycle_pending` 并等 `/health.jobs_in_progress==0` 后再回收 |
| 小显存机器参数配置过激 | 默认按总显存分档（<24GB 默认 `idle_timeout`），加载前显存检查优先 `/free` 空闲自动槽位，仍不足回退 CLI |
| 用户想恢复原行为 | 模式切 `off`（或 `DIRECTCUT_TELA_RESIDENCY_MODE=off`）立即 100% 回到原 CLI 路径；配置只写全局 `tela.json`，不动工程文件；代码可按原子提交 `git revert` |

---

## 9. 补充：`Tela 0.6.1` 研究结论对底座的升级建议（2026-12-26）

详见专项报告 [需求 18](../需求/18-Tela-v0.6.1新特性研究与DirectCut加速集成报告.md)：

1. **绝对最低版本仍为 `0.5.26`（驻留三参数可用），但推荐生产底座升级为 `0.6.1` 的 `cu134` 构建**。原因：
   - `0.6.0` 已修复 `0.5.26` 的 serve 多镜头 `reset` bug（#540：多镜头 storyboard 会把服务端启动 checkpoint/LoRA/VAE 重置回默认预设）；
   - `0.6.0` 流式 `FrameSink` 解码官方实测降低内存峰值 92.9% 并消除虚假 `heap_parks=1 (decode_evict)` 抖动；
   - `0.6.1` 新增多线程分词 `EncodePool`（版本 `>= 0.6.1` 时才注入 `TELA_TOKENIZER_THREADS`）与更完善的 Windows WDDM 内存准入；
   - 官方 PR `#544` 测试矩阵背书了 serve warm `tela_set` 下 `lora=` 追加、`lora=none` 清空与显式模型切换，降低本方案普通 LoRA 同槽复用的不确定性。
2. **构建变体硬检查**：`TelaHardwareInfo` 解析 `doctor.build.l2_hints` 与 `build.cuda_toolkit`。`cu134` 包 `l2_hints=true`，`cu128` 包为 `false`；若用户在驱动 `>= 580` 的机器上运行 `cu128` 构建，UI 提示切换 `cu134` 以开启 L2 缓存提示加速。
3. **本机现有 `0.6.1` 目录不可直接用**：位于 `%LOCALAPPDATA%\DirectCut\engines\tela\0.6.1`，未登记进 `tela.json` `versions`，且为 `cu128`（`l2_hints=false`）并缺 `tela_w4a4` DLL。阶段 0/阶段 1 若决定升 `0.6.1`，先清理/备份该目录再走 `installTelaVersion` 安装 `cu134`（驱动 `616.64` 已满足），切换后先跑现有 `--parity-only` / `--video-only` 回归，再叠加驻留功能。
4. **版本二级门禁**：驻留池本身要求 `>= 0.5.26`；若后续接入无损 latent `--extend` / `tela decode` 拼接 / `prefix-noise-aug`（对应 `DC-F18`），必须按 `>= 0.6.0` 判定，低于 `0.6.0` 回退传统视频路径。

---

## 10. 实施与验收结果（已完成 · 2026-12-26）

本计划与 `DC-F18`（无损潜空间链与早停续跑）已全部落地并通过真机验收，详见 [测试 78 验收报告](../测试/78-DirectCut-v2.12.0-Tela-v0.6.1-驱动CUDA变体模型驻留与DC-F18潜空间链验收报告.md)。

**实测核心结果（`0.6.1 cu134` 真机）**：
- 图片 `h3_image`：冷启动 16.5s → 驻留命中 **1.1s**（约 15×）。
- 视频 Draft `h3_fl2va`：冷启动 24.2s → 驻留命中 **2.38s**（约 10×）。
- 三档驻留与单次覆盖、原生 `--idle-unload-seconds` 空闲卸载、批量排空去抖 `/free`、手动 worker 隔离均按设计生效。
- DC-F18：早停预览与预览 Take 注册、断点续跑、`saveLatent` 母版、无损 `--extend` 续接、`tela decode` 多段拼接单趟解码全部通过，合计 **23/23 真机断言通过**。
- 门禁：`directcut-cli --selftest` `365/365`、`directstudio-cli --selftest` `70/70`、前端单测 `270/270`、`typecheck`/`build` 零错误、HTTP MCP E2E `129/129`（`called=151/151 missing=none`）、`release:dry-run` `DRY-RUN OK`、安装包与源码零捆绑 Tela 二进制与模型权重。

**实现说明补充**：
- `extendFrames` 明确为续接后**总帧数**（Tela `--frames` 目标帧数），需大于源片段长度且对齐 `5+17k`，避免「clips cover 100% of target video leaving zero generated frames」。
- 大模型 `/free` 卸载并非瞬时（h3_fl2va 约 6–8s），验收断言采用轮询等待而非固定 2s；`idle_timeout` 使用 Tela 原生计时器。
- 统一 `McpEngine` 在 Studio 分发前对 `render_shot_draft` / `refine_shot` / `generate_asset_image` / `upscale_media` / `bake_refmod` 等做 `ENGINE_NOT_CONFIGURED` 前置拦截（`native/mcp/src/mcp_tools_studio_bridge.cpp:3935`），隔离环境（未配置 Tela）下这些工具按门禁返回该错误码，DC-F18 自定义校验文案在已配置实例上逐字验证通过。
