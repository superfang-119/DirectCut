# DirectCut v3.0.0 剪映格式阶段 A（全常用关键帧 + 6 种蒙版 + 双端效果表）验收报告

> **状态**：**已完成全栈专项验收（全绿）**  
> **对应文档**：[模块设计 38](../模块设计/38-DirectCut-剪映格式阶段A关键帧蒙版与双端效果表架构设计.md) · [计划 51](../计划/51-DirectCut-剪映格式阶段A实施计划.md)  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)  
> **开源合规声明**：阶段 A 新增剪映（`lv`）高频转场／特效／滤镜／文字动画及蒙版元数据仅交叉核验自公开 **Apache-2.0** 协议元数据源（`GuanYixuan/pyJianYingDraft`）与仓库自有夹具，未引入任何非商用或无开源协议仓库代码。

---

## 1. 交付能力范围

| 模块 | 新增 / 升级内容 | 双向读写与回环保障 |
| :--- | :--- | :--- |
| **全常用关键帧（7 项 + `UNIFORM_SCALE`）** | 支持 `scale_x` (`KFTypeScaleX`)、`scale_y` (`KFTypeScaleY`)、`opacity` (`KFTypeAlpha`)、`x` (`KFTypePositionX`)、`y` (`KFTypePositionY`)、`rotation` (`KFTypeRotation`)、`volume` (`KFTypeVolume`) 完整双向读写；导入 `UNIFORM_SCALE` 自动拆分为 `scale_x` + `scale_y` | `volume` 精确换算剪映线性增益 ↔ DirectCut `dB`（`20*log10(linear)` ↔ `10^(db/20)`，`-91 dB` 对应静音 `0.0`，与 `audio_mixer.cpp` 及 `clip.gain_db` 100% 同构；非线性域贝塞尔段安全回退 `Line`）；未知关键帧类型（如 `KFTypeUnknownCustom`）维持 100% 原样保留 |
| **6 种几何蒙版完整双向支持（`lv` + `cc`）** | 完整支持 `Circle`（`circle` / `636075` & `7374021188315517456`）、`Rectangle`（`rectangle` / `636077`）、`Linear`（`line` / `636071`）、`Mirror`（`mirror` / `636073`）、`Heart`（`geometric_shape` / `636079`）、`Star`（`geometric_shape` / `636081`） | 落地剪映半画布宽/高中心偏移双向精确映射（`dc_x = clamp(0.5 + centerX * 0.5, 0, 1)`、`dc_y = clamp(0.5 - centerY * 0.5, 0, 1)` 及逆变换），支持非中心坐标（如 `(0.65, 0.35)`）、旋转、羽化、圆角与 `invert` 零失真往返 |
| **双端常用效果映射表（53 条）** | `capcut_effect_registry` 扩充至 **53 条**（`cc` + `lv` 双端）：转场 **16 条**（`cc` `Dissolve` + `lv` 15 套高频转场）、画面特效 **11 条**、滤镜 **11 条**、文字入/出场动画 **15 条**（含 `fade_up`、`pop`、`word_pop`、`karaoke_pulse`） | 全部映射至 DirectCut 原生 `TransitionKind` / `Wave2FxKind` / `CaptionMotionKind`；支持双向导入、导出与回环校验（含 `lv` 转场与特效/滤镜新建写出、`lv` 文字动画导入及 `fade_up` 写回） |

---

## 2. 源码模块化与巨文件棘轮核验

本轮按「禁止巨型文件与模块化拆分」铁律将阶段 A 核心逻辑独立封装至 `capcut_phase_a.{hpp,cpp}` 与独立测试头文件 `capcut_phase_a_tests.hpp`，存量巨文件实现**零膨胀并持续净瘦身**：

| 文件 | 变更类型 | 行数 / 净变化 | 门禁结果 |
| :--- | :--- | :--- | :--- |
| `native/core/include/directcut/capcut_phase_a.hpp` | 新增 | `82` 行（≤ 1,000） | PASS |
| `native/core/src/capcut_phase_a.cpp` | 新增 | `240` 行（≤ 1,000） | PASS |
| `native/core/src/capcut_effect_registry.cpp` | 扩充 | `162` 行（≤ 1,000） | PASS |
| `native/cli/src/capcut_phase_a_tests.hpp` | 新增 | `507` 行（≤ 1,000） | PASS |
| `native/core/src/capcut_export.cpp` | 重构接入 | 存量净瘦身（`-76` 行级） | PASS（0 膨胀） |
| `native/core/src/capcut_import.cpp` | 重构接入 | 存量净瘦身 | PASS（0 膨胀） |
| `native/cli/src/main.cpp` | 挂载与反例修正 | 存量净瘦身 | PASS（0 膨胀） |

---

## 3. 全链路专项验收结果

| 验收门禁 | 执行命令 / 范围 | 实测结果 |
| :--- | :--- | :--- |
| **原生全量 `--selftest`** | `directcut-cli.exe --selftest`（无过滤全量） | **`496 passed, 0 failed` (`SELFTEST OK`)**；`CAPCUT_PHASE_A` 3/3 全绿 |
| **真机剪映 5.9.0 加密/解密回环** | `DIRECTCUT_SELFTEST_ONLY=CAPCUT_PHASE_A,CAPCUT_CRYPTO_V2` + `E:\win\JianyingPro_5.9.0\5.9.0.11632` | **`29 passed, 0 failed`**（含 `CAPCUT_CRYPTO_V2` 10/10 + `CAPCUT_PHASE_A.real_engine_encrypted_roundtrip_keyframes_masks_effects` `variant=lv ex=1 enc=1 kf=1 mask=1 fx=1 tr=1 cap=1`） |
| **真机 CapCut 5.7.1 加密/解密回环** | `DIRECTCUT_SELFTEST_ONLY=CAPCUT_PHASE_A,CAPCUT_CRYPTO_V2` + `E:\win\CapCut\Apps\5.7.1.2152` | **`29 passed, 0 failed`**（含 `CAPCUT_CRYPTO_V2` 10/10 + `CAPCUT_PHASE_A.real_engine_encrypted_roundtrip_keyframes_masks_effects` `variant=cc ex=1 enc=1 kf=1 mask=1 fx=1 tr=1 cap=1`） |
| **Node-API 插件构建** | `pnpm build:addon`（含 `capcut_phase_a.cpp`） | **`directcut_core.node` 编译链接零错误通过** |
| **Stdio MCP 协议探活** | `pnpm mcp:check` | **PASS**（`152 tools, 5 groups, 9 resources, 14 aliases`） |
| **前端全量单测** | `pnpm test:unit` | **`398 / 398 PASS, 0 fail`** |
| **桌面剪映明文兼容 E2E** | `node scripts/ui-e2e-selftest.mjs --capcut-compat-only` | **`1 passed, 0 failed` (`15.96s`, `errors=[0,0]`)** |
| **桌面剪映真实加密导出 E2E** | `DIRECTCUT_JY_ENGINE_DIR=E:\win\JianyingPro_5.9.0\5.9.0.11632` + `node scripts/ui-e2e-selftest.mjs --capcut-encrypt-only` | **`2 passed, 0 failed` (`10.14s`, `errors=[0,0]`)** |
| **5 项静态治理门禁** | `check-file-size` / `check-studio-i18n` / `check-testid-conflicts` / `codegen-mcp-schema --strict-cpp` / `codegen-history-example` | **5/5 全绿**（591 文件 0 违规、17 巨文件净瘦身、0 硬编码中文、1,622 testid 0 冲突、152/152 SSOT 100% 同步） |

---

## 4. 关键验证证据摘要

1. **7 项关键帧 + `UNIFORM_SCALE` + `volume` dB↔线性**：
   - `CAPCUT_PHASE_A.all_7_keyframes_bezier_uniform_scale_and_volume_db_roundtrip` — `ok=1 ckf=7 volLin=1 re=1 uni=1`，实证导出 `KFTypeVolume` 为线性值 `[1.0, 0.5, 0.0]`、回读还原为 `[0.0, -6.0206, -91.0] dB`，`x` 贝塞尔控制柄与 `UNIFORM_SCALE` 拆双轴全部精确往返。
2. **6 种蒙版 × 双端（`lv` + `cc`）精确中心往返**：
   - `CAPCUT_PHASE_A.all_6_masks_lv_cc_and_exact_center_roundtrip` — 一次性覆盖 `Circle / Rectangle / Linear / Mirror / Heart / Star` × (`lv` + `cc`) 共 12 组导出与重导入，中心坐标 `(0.65, 0.35)`、尺寸、旋转 `18°`、羽化 `0.06`、圆角 `0.12` 与 `keep_outside` 交替反转全部零误差通过。
3. **53 条双端效果/转场/滤镜/文字动画与真机加密闭环**：
   - `CAPCUT_PHASE_A.lv_cc_transitions_effects_filters_and_text_animations` — `reg=53 ok=1 fx=1 tr=1 cap=1 lvWordPop=1`；
   - 真机剪映 5.9.0（`variant=lv`）与真机 CapCut 5.7.1（`variant=cc`）分别将含 7 项关键帧 + 心形/星形非中心蒙版 + `vhs_tape` + `sepia_vintage` + 转场（`GlitchCut` / `Dissolve`）+ `fade_up` 文字动画的完整工程加密写盘，再以 `open_project(encryptedDraft=require)` 解密回读，全部语义字段零失真通过。

---

## 5. 已知边界与后续方向

- **尚未涵盖（规划归属阶段 B / 阶段 C）**：剪映变速曲线（`curve_speed`）、贴纸／画中画叠加渲染、高级调色细项（HSL/曲线色轮）、复合片段递归展开，以及 L2 配对引擎无头导出与 L3 剪映/CapCut 原生 App 人工打开保存验证（当前 `nativeReadback` 维持诚实标记 `unverified`）。
