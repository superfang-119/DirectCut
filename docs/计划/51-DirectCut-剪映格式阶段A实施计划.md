# DirectCut 剪映格式阶段 A 实施计划（全常用关键帧 + 6 种蒙版 + 双端常用效果表）

> **对应设计**：[38-DirectCut-剪映格式阶段A关键帧蒙版与双端效果表架构设计.md](../模块设计/38-DirectCut-剪映格式阶段A关键帧蒙版与双端效果表架构设计.md)

## 实施步骤

1. **核心模块与注册表建设**：
   - 新增 `capcut_phase_a.hpp` / `capcut_phase_a.cpp` 并注册进 `native/core/CMakeLists.txt`；
   - 升级 `capcut_effect_registry.hpp` / `capcut_effect_registry.cpp` 扩充至 48+ 条双端（`lv` + `cc`）常用转场/画面特效/滤镜/文字动画映射表；
   - 更新 `capcut_common.cpp` `feature_matrix()` 同步反映已支持能力。
2. **导入/导出/回环校验双端接入**：
   - `capcut_import.cpp` 接入 7 项关键帧（+ `UNIFORM_SCALE`）、6 种 `common_mask` 与精确中心换算、双端 16 套转场与双端文字动画；
   - `capcut_export.cpp` 接入 7 项关键帧导出与回环校验、6 种 `common_mask` 双端新建/修改/中心精确往返、双端 16 套转场导出与回环校验、双端文字动画同步。
3. **测试与既有断言升级**：
   - 更新 `native/cli/src/main.cpp` 中使用旧未支持占位名（`KFTypePositionX`/`KFTypeVolume`/`heart`/`rectangle`）的反向告警测试为真正未知的占位名；
   - 新增 `native/cli/src/capcut_phase_a_tests.hpp` 全面验证阶段 A 全部能力；
   - 串行编译 `directcut-cli.exe` 与 `directcut_core.node`（`-j 4`），运行全量 `--selftest`、剪映 5.9.0 / CapCut 5.7.1 双引擎真机加解密回环测试、`--capcut-compat-only` 桌面专项与 5 项静态门禁。
4. **验收归档**：
   - 归档验收报告 `docs/测试/104-DirectCut-v3.0.0-剪映格式阶段A关键帧蒙版与双端效果表验收报告.md` 并同步更新全部文档索引。
