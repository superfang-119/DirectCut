# Tela v0.6.1 新特性研究与 DirectCut 加速／驻留集成报告

- 作者：方知微 (Fang Zhiwei) (@superfang119)
- 日期：2026-12-26
- 研究对象：官方 `sfumato-ai/tela` `v0.6.1`（发布于 `2026-12-25T20:53Z`）与 `v0.6.0`（`2026-12-25T14:37Z`；`0.5.26 → 0.6.1` 之间仅隔 `0.6.0` 一个版本）
- 证据来源：本机 `0.6.1` 二进制 `--help` / `doctor --json` / `pull --list` / `tela.dll` 字符串 diff（对比 `0.5.26`）+ 官方 GitHub Release Notes 与 PR `#499/#500/#540(#544)/#545/#546/#551/#554/#556/#557` 正文交叉核对。所有结论均区分「官方说明」「本机实测」与「待验证」。
- 关联文档：[计划 27（Tela 模型驻留与原生加速方案）](../计划/27-DirectCut-Tela模型驻留与自动装卸策略开发计划.md)

---

## 1. 一句话结论

**Tela `0.6.1` 对 DirectCut 的速度和驻留价值很大，值得升级并作为驻留方案的推荐底座**——它不仅带来流式解码（官方实测解码阶段内存峰值下降 **92.9%**）、多线程分词和统一内存账本，还**修掉了 `0.5.26` 在 serve 多镜头/重置选项下丢失启动模型配置的 bug（#540）**，并首次打通「无损潜空间续拍 + 多段潜空间一趟拼接解码」链路。

但**本机当前手动放进引擎目录的这份 `0.6.1` 不建议直接切换使用**，因为它是不带 L2 加速提示的 `cu128` 降级构建、缺少配套 DLL 且未在 DirectCut 登记。正确姿势是清理后通过 DirectCut 自带的版本安装器安装 **`0.6.1 cu134`**（本机驱动已满足）。

---

## 2. 本机 `0.6.1` 现状体检（实测）

目录：`%LOCALAPPDATA%\DirectCut\engines\tela\0.6.1\`

| 检查项 | 本机这份 `0.6.1` | 当前激活的 `0.5.26` | 结论与影响 |
|---|---|---|---|
| 版本字符串 | `sfumato tela 0.6.1 (abi v5)` | `sfumato tela 0.5.26 (abi v5)` | C ABI 主版本 `v5` 未变，兼容基础一致 |
| `tela.json` `versions` 登记 | **未登记** | 已登记（`managed-0.5.26-cu134`） | `listTelaVersions`（`telaEngineManager.ts:741`）按 `config.versions` 匹配，DirectCut 版本页目前会把这份 0.6.1 视为**未安装** |
| CUDA 运行库 | **CUDA 12.8**（`cudart64_12.dll` / `cublasLt64_12.dll`） | **CUDA 13.4**（`cudart64_13.dll`） | 本机这份是官方 `cu128` 回退包 |
| `doctor.build.l2_hints` | **`false`**（`l2_hints_reason: "built with CUDA 12.8, needs 13.4+"`） | **`true`**（CUDA 13.4） | **若直接切到这份 0.6.1，L2 缓存提示加速会倒退！** |
| `tela_w4a4` DLL | **缺失** | 有（`tela_w4a4-...-cu134.dll`） | 官方 Release 将 `tela_w4a4` 作为独立资产发布；`w4a4` 插件未随这份目录就位（`int8`/`nvfp4`/`w4a8` 内核已内嵌在 `tela.dll` 中） |
| `tela.exe doctor --json --models E:\ai\tela\models` | **`ok: true`**（不带 `--models` 时因默认 `~/.tela/models` 为空而 `ok:false`） | `ok: true` | 现有模型权重与 `0.6.1` 完全兼容，`abi v5` 可用 |
| 本机硬件条件 | GPU：`RTX PRO 6000 Blackwell`（97,859 MB 显存，`cc=120` / `sm_120`，内核镜像 `kernel_image_ok=true`），驱动 `616.64`（`driver_version=13040` 支持 CUDA 13.4）；内存：总计 **128 GB**、可用 **约 80 GB** | 同左 | 驱动已满足 `cu134`（官方要求驱动 R580+ / CUDA 13.0+），且本机内存极充裕，`refiner-residency=host` / 权重内存停泊成本极低 |
| 内建磁盘缓存（`~/.cache/tela/`） | 已有 `text-nvfp4-comfy`（**14.9 GB** 预量化文本编码器缓存）与 `prompts`（**1.07 GB / 178 个文件** 持久化提示词嵌入缓存） | 同目录共享 | Tela 原生已有**跨进程提示词磁盘缓存**与预量化权重缓存；驻留 serve 在此之上进一步省掉进程启动、权重装载与 VAE 反复初始化 |

DirectCut 自带安装器完全支持 `0.6.1`：`telaEngineManager.ts` 中 `resolveCudaVariant` 在驱动主版本 `>= 580` 时自动选 `cu134`（`telaEngineManager.ts:2198-2203`），`fetchGitHubTelaReleases` 能解析 `tela-windows-x86_64-cu134.zip` 与独立的 `tela_w4a4-...-cu134.dll` 资产（`:2424-2443`），`installTelaVersion` 带 `SHA256SUMS.txt` 哈希校验与可选 `includeW4a4` 下载（`:1175-1200`）。

**正确切换步骤（后续实施时执行）**：
1. 备份或删除未登记的 `%LOCALAPPDATA%\DirectCut\engines\tela\0.6.1` 目录（避免直接覆盖解压后残留 `cudart64_12.dll` / `cublasLt64_12.dll` 混用）。
2. 通过 `installTelaVersion`（或版本设置页）安装 `0.6.1` 的 `cu134` 包（按需勾选 `includeW4a4` 并确认许可），安装器会自动登记进 `tela.json` 并激活。
3. 切完后跑 `doctor --json --models E:\ai\tela\models` 确认 `build.l2_hints == true` 且 `kernel_image_ok == true`，再跑 DirectCut 现有视频/图片渲染回归。

---

## 3. `0.6.0` / `0.6.1` 核心新特性详解（按对 DirectCut 的价值排序）

### 3.1 流式 `FrameSink` 解码与消除虚假 `decode_evict` 抖动（`>= 0.6.0`，升级即自动享有）

- **官方依据**：PR `#546`（Wave F：CUDA-free `memory_plan`、streaming `FrameSink` & serve eviction）与 PR `#500`（`SpillFrameSink` / `SpillFrameSource` / `MemoryFrameSink`）。
- **机制与收益**：
  - VAE 解码改为**流式逐帧/分批帧汇（Streaming `FrameSink`）**，不再把整个视频的全部 RGB 帧一次性堆在主机内存里。官方在 RTX 3090 实测 `E1` 场景**主机内存占用（RSS）从 `15,064 MiB` 降到 `1,076 MiB`（-92.9%）**。
  - 提供三种汇实现：`MemoryFrameSink`（内存缓冲直接供 serve 返回，减少磁盘临时文件往返）、`SpillFrameSink`/`SpillFrameSource`（超长视频/4K 帧溢写到磁盘，避免爆内存）；二进制中亦确认 `vae::Decoder::decode: null frame callback` 流式解码接口。
  - 修复了 oneshot DiT 在 VAE 解码前未干净释放导致的**虚假 `heap_parks=1 (decode_evict)` 停泊抖动**，并记录 `dit_resident_blocks` 使 `streamed_blocks` 指标更准确。
- **对 DirectCut 的意义**：4K 与长视频的 VAE 解码阶段内存尖峰大幅降低、减少分页/磁盘交换卡顿，serve 返回图片/视频帧路径也更干净。**这是升级到 0.6.x 最直接、无参数风险的纯速度/稳定性收益。**
- 注意：二进制里的 `encode_evict` / `decode_evict` 是 `heap_parks` 的**原因标签**（编码/解码前驱逐权重产生的停泊计数），不是给用户传的 CLI 参数（已验证无 `--encode-evict` 参数定义）。

### 3.2 无损 AV 潜空间续拍 `--extend <latent.safetensors>` 与 `:head` / `:tail` 双向扩展（`>= 0.6.0`）

- **官方依据**：PR `#500`（lossless latent `--extend`）与 `0.6.1` 实测 `render --help`（`--extend <path>[:<frames>][:at=<idx>][:head|:tail][:no-audio][:soft]`，0.5.26 无 `:head|:tail`）。
- **核心突破**：定义统一的 `tela_av_latent_v1` 格式（单个 `.safetensors` 同时封装**视频 latent + 音频 latent**，强制 H3 `(1,4,4,4,4)` 相位对齐：`5+17k` 帧 / `5k+2` 潜空间步）。
- **速度收益**：
  - 链式续拍直接读取上一段的潜空间，**100% 无损**（消除「解码成 MP4 → 再编码回 latent」的画质损失和两次 VAE 编解码耗时）。
  - 代码层面显式跳过 Video/Audio VAE **编码器**的加载（`gates VAE encoder loading on !is_latent_canvas_path`），冷启动更省。
  - `tela serve` 支持 `canvas` 和 `extend` 上传 base64 / multipart `.safetensors`（`OptionDef::allow_latent_upload`）——意味着**驻留 serve 槽位也能直接接收 latent 做无损续拍**。
- **`:head` / `:tail` 规则（PR `#500` 明确）**：
  - 普通视频文件：默认 `:head`；显式 `:tail` 时读取视频尾部 RGB + 立体声 PCM 往后续拍。
  - `.safetensors` latent：`:at >= 0` 时默认 `:tail`（接着上一段往后生成）；`:at < 0` 时默认 `:head`（向前补拍 / 支持双侧重拍 seamless loop）。
- **硬约束（不满足会快速报错）**：
  - latent `--extend` 不能改变几何尺寸（`--size` 须与源 latent 一致或省略），**不能与改变分辨率的两步 `--latent-upscaler` 同用**（如需放大请先跑 upscale-only 或同尺寸精修 `none:denoise=<d>`）。
  - 不能与 `--canvas` 同用（`--extend <clip>:soft` 除外）；`--frames >= 5`；latent 内若含未完成的 `audio_state`（早停半成品）会被拒绝进入 `--extend`（应走 `--canvas --resume-step`）。

### 3.3 多段潜空间连续拼接与单趟解码 `tela decode`（`>= 0.6.0`）

- **官方依据**：PR `#500` 与本机 `tela decode --help` 实测输出。
- **命令用法**：
  ```
  tela decode seg1.safetensors seg2.safetensors:overlap=auto ... -o out.mp4 \
      [--overlap auto|N] [--crf 0..51] [--pix-fmt ...] [--video-codec ...] \
      [--models dir] [--vram-budget spec] [--ram-budget spec] [--spill-dir dir] \
      [--video-vae-decode path] [--image-vae ...] [--audio-vae path] \
      [--quant vae-video-dec=int8|int8:bf16|int4|fp16]
  ```
- **三大价值点**：
  1. **消除多段拼接接缝、只跑一趟解码**：将 N 段 latent 先无缝拼接，再统一做一次连续的 Video VAE + BigVGAN Halo（`256+32`）解码，避免逐段解码后再拿 MP4 拼接造成的边界色差与重复解码开销。
  2. **智能重叠检测与音画同步**：
     - 重叠帧数必须落在 H3 `5+17k` 网格（合法值 `5, 22, 39, ...`）；`overlap=auto` 自动选满足 `L1 <= 1e-4` 的最大精确重叠段数，遇到歧义（次优解接近）时 **fail-closed 报错**并提示显式传 `--overlap N`（绝不静默乱拼）。
     - 音频按 `audio_ticks_for_frames` 无漂移累计对齐；重叠区音频波形有差异（`L1 > 1e-4`）时自动施加 **4-tick 对称半余弦 crossfade**，避免爆音。有声段与无声段混拼会被拒绝（要求音轨属性一致）。
  3. **纯 CPU 拼接模式**：`-o <out.safetensors>` 时 **100% CPU 运行、零 CUDA 调用**（无 GPU 也能先把多段 latent 缝合成一条长 latent，最后统一上卡解码或直接交给外部流程）。
- **配套能力（断点续拍）**：`--stop-after-step <k> -o x.safetensors`（配 `--stop-preview x.mp4`）保存第 k 步的中间 latent（含 `audio_state`），之后用 `--canvas x.safetensors --resume-step <k>` 从中断步继续去噪。二进制已确认 `resume-step` / `stop-preview` 均在 `options` 键表中（serve 也可用，版本门禁 `>= 0.5.26` 已有，但与 0.6.1 的 `tela decode` 组合才能完整闭环无损长片流水线）。

### 3.4 非对称前缀噪声增强 `--prefix-noise-aug`（`>= 0.6.0`，serve 原生支持）

- **官方依据**：PR `#499` 与本机 `0.6.1` `options` 键表（含 `prefix-noise-aug`）。
- **作用**：在长视频窗口拼接（`--window-blend pin|warmup`）或 `--extend` mask-bridge 链中，给冻结的前缀 tokens 施加极小的流匹配时间步偏移（`0.0–0.5`），打破逐像素硬拷贝导致的「复制感/接缝」，让衔接更自然。
- **性能代价**：**零新 CUDA kernel、零额外显存、零额外去噪步数（NFE）**。默认值 `0.0` 与旧版**逐位一致**。
- **接入便利**：已在 `options.cpp::option_defs()` 注册为 `H::allow`，即 **CLI、`--from`、`tela serve` 的 `options`（`prefix-noise-aug=0.08`）三处全部支持**。
- **约束**：取值必须有限且在 `[0, 0.5]`；与 `--dub`、`--canvas`、`--mask`、`--facefix` 互斥（不能同时传）；两步法 stage-2 会自动重置为 `0`。

### 3.5 统一内存账本 `MemoryLedger` 与 WDDM/VMM 容量准入加固（`0.6.0`–`0.6.1`）

- **官方依据**：PR `#545`（Wave E unified memory ledger）+ PR `#542`（WDDM Heap / NTFS / HostCapacity / NVML SEH-TDR 加固）+ PR `#558`（`0.6.1` Wave M1 单一 WDDM/WSL2 真相、DXGI/NVML 准入安全）。
- **机制**：显存（VRAM）、主机内存（host RAM）、锁页内存（host pinned）、提交量（commit）统一由 `MemoryLedger`/`MemoryGrant` 记账准入；所有 VMM / arena / pinned / ring 分配走统一容量规划器 `plan_memory` / `pick_evictions`（纯 CUDA-free 计算可测），Windows 上改用 DXGI/WDDM 真实可用提交量校准锁页内存，锁页失败自动回滚（二进制确认 `host_pin_rollback_failed` / `previous_pin_lost` 保护逻辑）。
- **对驻留方案的价值**：多模型驻留、长视频流式解码、超分同时开启时，Tela 内部的内存准入与驱逐决策更可靠，减少「显存看似够但提交内存爆了」导致的崩溃。我们的外层槽位显存安全阀保留作为双保险。

### 3.6 ControlNet Ring 流式注入（`>= 0.6.0`）

- **官方依据**：PR `#551`（Wave G ControlNet Ring streaming #465）与二进制字符串 `controlnet_stream` / `controlnet::inject: streamed control block requires an active Ring` / `controlnet: --controlnet needs --quant dit=int8 or dit=bf16`。
- **收益**：ControlNet 权重控制块通过内存 Ring 按需流式注入，降低 ControlNet 对显存的长期占用，使其更容易与常驻主模型在同一张卡上共存。
- **限制（必须遵守）**：ControlNet 只支持 `dit=int8` 或 `dit=bf16`；与 `step-cache`、`reuse`、`ref-cache`、`ref-tokens pcrg`、`window-frames`、`:ref` LoRA 等特性互斥（所以 DirectCut 中 ControlNet 任务仍建议走受控 CLI 或显式关闭上述缓存的 serve 路径）。

### 3.7 多线程分词器 `EncodePool`（`0.6.1` 专属新增）

- **官方依据**：PR `#554`（字节拷贝 unicode/pretokenize 核心）与 PR `#556`（Wave I2 多线程 `EncodePool`）。
- **机制**：用纯主机、零 CUDA 依赖的新 `tela_text` 子系统替换旧分词器，支持多线程并行 BPE 编码；环境变量 **`TELA_TOKENIZER_THREADS`** 控制线程数（自动夹在 `[1, 16]`），输出与单线程**逐位一致**（bit-exact）；线程创建失败自动回退串行并打一条 `[tela:perf]` 备注，不会崩溃。
- **收益**：长提示词、批量多镜头提示词的文本预处理阶段 CPU 速度提升；与内建 `prompt_cache` / `~/.cache/tela/prompts` 磁盘缓存叠加（缓存未命中时更快）。
- **接入方式**：在拉起 `serve` 或 `tela render` 的 `build_child_env()` 里，仅当版本 `>= 0.6.1` 且用户未手动设置时注入 `TELA_TOKENIZER_THREADS`（建议取 `min(8, 物理核数)`，避免 32 线程全开挤占其它线程）。

### 3.8 两个对我们极其重要的 `serve` 正确性修复（`>= 0.6.0`）

1. **修复 `0.5.26` 多镜头丢失启动模型配置的 bug（Issue `#540` → PR `#544`）**：
   - 问题：`0.5.26` 的 `tela serve` 在 `/v1/videos` 处理多镜头 storyboard（`--shots`）或带 `reset=on` 的选项时，会把服务端启动时的 checkpoint/LoRA/VAE 全部 `reset` 掉，静默回退到 `presets/default.txt` 默认预设出图/出片！
   - 修复：0.6.0 起 `build_effective_options()` 剥离任务级 `reset` 与 `checkpoint` 覆盖（除显式切换模型外），并加了 100 次回归矩阵和真实 HTTP 3 镜头 multipart 测试。
   - **结论：在 `0.5.26` 上用 serve 跑多镜头/批量 storyboard 有配置串味风险；上 serve 批处理强烈建议底座直接升到 `0.6.1`。**
2. **官方测试背书请求级 LoRA 热切换（PR `#544` 测试矩阵）**：
   - 该 PR 的测试矩阵明确覆盖了 warm `tela_set()` 下的 **additive `lora=`（追加 LoRA）、`lora=none`（清空 LoRA）、显式 checkpoint 切换**。
   - 这直接印证了我们驻留计划 27 的核心设计：普通 LoRA 无需放进 `residencyKey` 新建槽位，通过请求 `options` 的 `lora=` / `lora=none` 在同一驻留进程内切换即可。
3. **附带**：`0.6.1` PR `#557` 修复了 `#549` 图片二遍参考（two-pass ref）问题，图片参考二遍生成更稳。

### 3.9 其它值得注意的运行规则与量化配方

- **`cfg=1.0` 音频质量警告（0.6.1 新增字符串）**：当未使用音频训练 LoRA 却同时以 `cfg=1.0` 和音频生成运行时，Tela 会警告 `audio latents are unguided and may degrade`（建议配 fl2va/ref2va 音频训练 LoRA、`--cfg > 1.0` 或 `--audio none`）。DirectCut 默认 serve 视频 payload 带 `cfg=1.0`，若开启 `audio=generate` 应给出提示或自动避免冲突。
- **窗口模式缓存自动关闭事件**：`event=windowed_cache_disable reason=windowed impact=reuse_ref_and_step_cache_off` —— 窗口化长视频下 Tela 会强制关闭 reuse / ref_cache / step_cache。我们的参数白名单应与之一致（窗口模式不传这些缓存选项，避免用户误以为生效）。
- **W4A8 INT4 低显存配方（`tela pull --list` 实测）**：内置 `ref2va` 配方列出 `dit=w4a8`（`11.77 GB`，对比 int8 `20.97 GB` 省约 44%）与 `text=w4a8`（`14.73 GB`，对比 int8 `27.14 GB` 省约 46%）；`0.6.1` 还内嵌了 safetensors `_quantization_metadata` 分层量化元数据读取（带缓存 fail-closed 查询）与 `tela quantize --format int4` 校准量化（H3 与 Qwen-VL TE 均支持）。低显存机器或希望「图片+视频+Ref2VA 三模型同时常驻」的场景，W4A8 是值得评估的配方选项（画质需单独 A/B 验收，不默认强切）。

---

## 4. 版本门禁与构建变体策略（更新计划 27 的前提）

| 能力 | 最低 Tela 版本 | 说明 |
|---|---|---|
| 驻留基础：`--start-free`、`--idle-unload-seconds`、`/free`、`options` `lora=` | `0.5.26` | 原计划 27 的基础可用线 |
| **推荐驻留生产底座** | **`0.6.1`（`cu134` 构建）** | 包含 #540 多镜头重置修复、流式 FrameSink 解码（-92.9% RAM）、多线程分词、统一内存账本与 WDDM 准入加固；避免 0.5.26 批量 storyboard 串配置风险 |
| 无损 latent `--extend`、`tela decode` 拼接、`--prefix-noise-aug`、`:head|:tail` | `0.6.0` | 调用前必须检查 `version >= 0.6.0`，否则回退传统 MP4 解码重编码续拍 / FFmpeg 拼接 |
| `TELA_TOKENIZER_THREADS` 环境变量 | `0.6.1` | 低于 0.6.1 不注入该变量 |
| `l2_hints` L2 缓存提示加速 | 构建期属性（需 `cu134` 包） | 由 `doctor --json` 的 `build.l2_hints` 字段确认；若用户装了 `cu128` 包且驱动 >= 580，UI 提示可切换 `cu134` 提速 |

`detect_tela_version()` 注意点不变：`--version` 输出为 `sfumato tela 0.6.1 (abi v5)`，需用正则提取 `0.6.1`；`build.l2_hints` 直接复用现有 `run_doctor()` 通道（`TelaHardwareInfo` 增加 `l2_hints` / `cuda_toolkit` 字段解析即可，无需额外子进程）。

---

## 5. 建议落地顺序（与计划 27 衔接）

1. **P0 · 先把本机 0.6.1 底座换干净（小改动、大前提）**
   - 清理未登记的 `cu128` `0.6.1` 目录（或重命名备份），通过 `installTelaVersion` 安装 `0.6.1` `cu134`（建议 `includeW4a4` 按需）并激活。
   - 验证 `doctor` `l2_hints=true`，跑现有 `--parity-only` / `--video-only` 和 C++ 自测确认 0.6.1 与 DirectCut 现有调用 100% 兼容（`abi v5` 参数未发生破坏性变更）。
2. **P1 · 在 0.6.1 底座上实施计划 27 的驻留与原生加速**
   - 槽位池 + 原生 `--idle-unload-seconds` + `/free` + 普通 LoRA `options` `lora=`/`lora=none` 热切换 + `TELA_TOKENIZER_THREADS` 注入 + `/health` `perf`/`residency` 遥测展示。
   - 流式 FrameSink 解码与 L2 提示自动随 `cu134` 0.6.1 生效，零额外适配代码。
3. **P2 · 0.6.x 独有能力产品化（建议登记为后续独立工作包）**
   - **无损潜空间长片链**：镜头渲染保存 `tela_av_latent_v1`（`.safetensors`）→ 下段用 `--extend <prev.safetensors>`（驻留 serve 通过 base64/multipart 上传）无损接续 → 全链完成后调一次 `tela decode` 单趟解码出无缝音画 MP4（省掉每段 VAE 编码与重复解码）。
   - **早停预览 → 确认后续跑**：Draft 用 `--stop-after-step` 出低成本预览让用户确认运动与构图，满意后 `--canvas --resume-step` 续跑剩余步数，减少废片全步数返工。
   - **长视频接缝柔化**：对 `window_blend=pin|warmup` 或 `--extend` 链开启小值 `prefix-noise-aug`（先以 `0.05` / `0.1` 做 A/B 画质对比再定默认值）。
