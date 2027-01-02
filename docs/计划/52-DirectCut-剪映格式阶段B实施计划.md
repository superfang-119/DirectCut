# DirectCut 剪映格式阶段 B 实施计划

> **对应设计**：[模块设计 39](../模块设计/39-DirectCut-剪映格式阶段B混合模式绿幕背景填充倒放与调色架构设计.md)  
> **前置基线**：阶段 A 提交 `e06900d`（原生 `496/496`、剪映 5.9.0 & CapCut 5.7.1 真机加密各 `29/29`、前端 `398/398`）

## 实施步骤

1. **Step 1 · 新增阶段 B 独立核心模块**：
   - 创建 `native/core/include/directcut/capcut_phase_b.hpp` 与 `native/core/src/capcut_phase_b.cpp`（并登记至 `native/core/CMakeLists.txt`）；
   - 实现 B1 混合模式（8 种 `BlendMode` ↔ `materials.effects[type="mix_mode"]`）、B2 色度抠图（`ChromaKey` ↔ `materials.chromas`）、B3 背景填充（`BackgroundFill` ↔ `materials.canvases`）、B4 倒放与变速保调（`reverse` / `is_tone_modify`）、B5 片段基础调色（`ColorGrade` ↔ `materials.effects[type="adjust"]`）及统一回环校验函数。
2. **Step 2 · 薄装配接入导入/导出/能力矩阵（0 巨文件膨胀）**：
   - 在 `native/core/src/capcut_import.cpp`、`native/core/src/capcut_export.cpp` 薄装配调用 `capcut_phase_b`，并同步 `native/core/src/capcut_common.cpp` 的 `feature_matrix()`；
   - 保持 `check-file-size.mjs` 0 违规、0 棘轮膨胀。
3. **Step 3 · 编写独立阶段 B 自测套件与双引擎真机加密回环**：
   - 创建 `native/cli/src/capcut_phase_b_tests.hpp`，挂载至 `native/cli/src/main.cpp`（支持 `DIRECTCUT_SELFTEST_ONLY=CAPCUT_PHASE_B`）；
   - 覆盖：① 7 种非默认混合模式 × (`lv` + `cc`) 往返 + 清除还原；② 绿幕/蓝幕 `ChromaKey` 全参精确往返 + 关闭清理；③ `canvas_blur` / `canvas_color` 精确往返 + 默认空占位零误判；④ `reverse` + `is_tone_modify` 往返；⑤ 7 项基础调色滑块往返 + 不干扰滤镜轨；⑥ 当 `DIRECTCUT_JY_ENGINE_DIR` 存在时执行真机剪映 5.9.0 与 CapCut 5.7.1 加密写出 → 解密回读全字段零失真闭环。
4. **Step 4 · 串行构建双产物与全链路验收归档**：
   - 串行编译 `directcut-cli.exe`（`-j 4`），跑全量 `--selftest`（预期 `500+/500+`，`0 failed`）及剪映 5.9.0 / CapCut 5.7.1 双引擎真机加密回归；
   - 串行编译 `directcut_core.node`（`pnpm build:addon`），跑 `pnpm mcp:check`、`pnpm test:unit`、`--capcut-compat-only`、`--capcut-encrypt-only` 与 5 项静态门禁；
   - 归档测试报告 105 并同步四级文档索引。
