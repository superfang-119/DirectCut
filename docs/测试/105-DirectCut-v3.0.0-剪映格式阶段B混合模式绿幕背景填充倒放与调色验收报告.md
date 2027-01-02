# DirectCut v3.0.0 剪映格式阶段 B（混合模式、绿幕抠像、背景填充、倒放保调与基础调色）验收报告

> **状态**：**已完成全栈专项验收（全绿）**  
> **对应文档**：[模块设计 39](../模块设计/39-DirectCut-剪映格式阶段B混合模式绿幕背景填充倒放与调色架构设计.md) · [计划 52](../计划/52-DirectCut-剪映格式阶段B实施计划.md)  
> **作者**：方知微 (Fang Zhiwei) (`@superfang119`)  
> **开源合规与诚实边界声明**：阶段 B 新增 `mix_mode`、`chromas`、`canvases`、`reverse`、`is_tone_modify` 字段规范均交叉核验自公开 **Apache-2.0** 协议元数据源（`GuanYixuan/pyJianYingDraft`）与仓库自有 MIT 样本（`samples/cases/capcut/`）；对公开社区存在 `x` 域定义冲突的 `curve_speed` 及闭源云贴纸库保持原有原文保留与诚实告警契约，不伪造未实证协议。

---

## 1. 交付能力范围

| 模块 | DirectCut 原生模型 | 剪映 / CapCut JSON 落点 | 双向读写与回环保障 |
| :--- | :--- | :--- | :--- |
| **B1 · 8 种 GPU 混合模式** | `Clip.blend_mode` (`BlendMode`) | `materials.effects` (`type == "mix_mode"`) + `extra_material_refs` | 覆盖 `Multiply / Screen / Add (Color Dodge) / Lighten / Darken / Overlay / SoftLight` 双端（`lv` 短码+中文 / `cc` 长码+英文）双向精确读写；切回 `Normal` 精准清理旧 `mix_mode` ref，不触碰滤镜 |
| **B2 · 色度抠图 / 绿幕抠像** | `Clip.green_screen` (`ChromaKey`) | `materials.chromas` (`type == "chroma"`, `version == "v2"`) + `extra_material_refs` | 精确双向映射 `color (#RRGGBBAA)`（同步 `blue` 标志）、`intensity_value` (`threshold/100`)、`edge_smooth_value` (`feather/100`)、`spill_value` (`spill/100`)、`shadow_value` (`shadows/100`) |
| **B3 · 背景填充** | `Clip.background_fill` (`BackgroundFill`) | `materials.canvases` (`canvas_blur` / `canvas_color`) + `extra_material_refs` | `canvas_blur`（`blur [0.0625..1.0]` ↔ `blur_radius`）与非空 `canvas_color`（`#RRGGBBAA` ↔ `solid`）精确往返；默认空占位（`color == "" && blur == 0.0`）保持未启用零误判 |
| **B4 · 倒放与变速保调** | `Clip.reversed`、`Clip.preserve_pitch` | `segment.reverse`、`segment.is_tone_modify` | 实证对齐 `is_tone_modify == true` 表示“变速跟随变调”（`preserve_pitch = false`），默认 `false` 即保调；与 `reverse` 均完成双向同步 |
| **B5 · 片段基础调色** | `Clip.grade` (`ColorGrade`) | `materials.effects` (`type == "adjust"`, `adjust_params`) + `extra_material_refs` | 双向映射 7 项核心调色滑块（`brightness`↔`exposure`、`contrast`、`saturation`、`temperature`、`tone`↔`tint`、`highlight`↔`highlights_level`、`shadow`↔`shadows_level`），与 `filter` 轨滤镜物理正交共存 |

---

## 2. 源码模块化与巨文件棘轮核验

| 文件 | 变更类型 | 行数 / 净变化 | 门禁结果 |
| :--- | :--- | :--- | :--- |
| `native/core/include/directcut/capcut_phase_b.hpp` | 新增 | `66` 行（≤ 1,000） | PASS |
| `native/core/src/capcut_phase_b.cpp` | 新增 | `525` 行（≤ 1,000） | PASS |
| `native/cli/src/capcut_phase_b_tests.hpp` | 新增 | `322` 行（≤ 1,000） | PASS |
| `native/core/src/capcut_import.cpp` | 薄装配调用 | `1,960` 行（≤ 基线 `1,973`） | PASS（0 膨胀） |
| `native/core/src/capcut_export.cpp` | 薄装配调用 | `4,669` 行（≤ 基线 `4,741`） | PASS（0 膨胀） |
| `native/core/src/capcut_common.cpp` | 能力矩阵更新 | `952` 行（≤ 1,000） | PASS |
| `native/cli/src/main.cpp` | 挂载测试入口 | `27,682` 行（≤ 基线 `27,682`） | PASS（0 膨胀） |

---

## 3. 全链路专项验收结果

| 验收门禁 | 执行命令 / 范围 | 实测结果 |
| :--- | :--- | :--- |
| **原生全量 `--selftest`** | `directcut-cli.exe --selftest`（无过滤全量） | **`499 passed, 0 failed` (`SELFTEST OK`)**；`CAPCUT_PHASE_B` 3/3 + `CAPCUT_PHASE_A` 3/3 全绿 |
| **真机剪映 5.9.0 加密/解密回环** | `DIRECTCUT_SELFTEST_ONLY=CAPCUT_PHASE_A,CAPCUT_PHASE_B,CAPCUT_CRYPTO_V2` + `E:\win\JianyingPro_5.9.0\5.9.0.11632` | **`33 passed, 0 failed`**（含 `CAPCUT_CRYPTO_V2` 10/10 + 阶段 A & 阶段 B `variant=lv` 真实加密→解密零失真闭环） |
| **真机 CapCut 5.7.1 加密/解密回环** | `DIRECTCUT_SELFTEST_ONLY=CAPCUT_PHASE_A,CAPCUT_PHASE_B,CAPCUT_CRYPTO_V2` + `E:\win\CapCut\Apps\5.7.1.2152` | **`33 passed, 0 failed`**（含 `CAPCUT_CRYPTO_V2` 10/10 + 阶段 A & 阶段 B `variant=cc` 真实加密→解密零失真闭环） |
| **Node-API 插件构建** | `pnpm build:addon`（含 `capcut_phase_b.cpp`） | **`directcut_core.node` 编译链接零错误通过** |
| **Stdio MCP 协议探活** | `pnpm mcp:check` | **PASS**（`152 tools, 5 groups, 9 resources, 14 aliases`） |
| **前端全量单测** | `pnpm test:unit` | **`398 / 398 PASS, 0 fail`** |
| **桌面剪映明文兼容 E2E** | `node scripts/ui-e2e-selftest.mjs --capcut-compat-only` | **`1 passed, 0 failed` (`15.87s`, `errors=[0,0]`)** |
| **桌面剪映真实加密导出 E2E** | `DIRECTCUT_JY_ENGINE_DIR=E:\win\JianyingPro_5.9.0\5.9.0.11632` + `node scripts/ui-e2e-selftest.mjs --capcut-encrypt-only` | **`2 passed, 0 failed` (`10.43s`, `errors=[0,0]`)** |
| **5 项静态治理门禁** | `check-file-size` / `check-studio-i18n` / `check-testid-conflicts` / `codegen-mcp-schema --strict-cpp` / `codegen-history-example` | **5/5 全绿**（594 文件 0 违规、16 巨文件净瘦身、0 硬编码中文、1,622 testid 0 冲突、152/152 SSOT 100% 同步） |

---

## 4. 关键验证证据摘要

1. **7 种非默认混合模式 × (`lv` + `cc`) 往返与还原**：
   - `CAPCUT_PHASE_B.all_7_blend_modes_lv_cc_roundtrip_and_clear` — `7 modes x (lv+cc) + clear to Normal exact`。
2. **绿幕／蓝幕色度抠图 + 模糊／纯色背景填充 + 空占位防误判**：
   - `CAPCUT_PHASE_B.chroma_key_and_background_fill_roundtrip` — `ok=1 chroma=1 bg=1 placeholderClean=1`。
3. **倒放 + 变速保调 + 7 项基础调色滑块与滤镜轨共存**：
   - `CAPCUT_PHASE_B.reverse_pitch_and_basic_color_adjust_roundtrip` — `ok=1 rev=1 grade=1 fltCoexist=1`。
4. **双引擎真机加密/解密闭环**：
   - 剪映 5.9.0（`variant=lv`）与 CapCut 5.7.1（`variant=cc`）均将同时含 `Screen` 混合模式、`reversed=true`、`preserve_pitch=false`、绿幕抠像、`canvas_blur` 与基础调色的完整草稿加密落盘，经 `open_project(encryptedDraft=require)` 解密回读全部语义零失真通过。
