# Phase 0 骨架搭建与 WGSL 真机首测复盘

## 1. 验收结果（Windows 11 x64 真机实测）
- **编译器**：Visual Studio 18 (2026) / MSVC `19.50.35728` + Windows SDK `10.0.26100.0` + CMake `4.3.2`，`openeditroom_core` / `openeditroom_gpu` / `openeditroom-cli` 均 **0 警告 0 错误**通过。
- **GPU 与 WGSL 实测**：`wgpu-native v29.0.1.1` 在 `NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan]` 成功加载并运行跨平台单源 `grade_lut.wgsl` Compute Pipeline：
  - 恒等 32³ 3D LUT 最大通道误差：`0 / 255`
  - 曝光 `+1.0 EV`：`rgb(64,64,64) → rgb(128,128,128)`
  - 饱和度 `-100`：`rgb(200,40,20) → rgb(73,73,73)`（严格 Rec.709 灰阶）
  - 暗部红色轮偏移：`rgb(30,30,30) → rgb(80,5,5)`
- **核心数学与状态机**：`openeditroom-cli --selftest` **19/19 项断言全过**（`.room` 未知字段透传、相对路径重连、200 步 Undo 裁剪、Live 拖拽合并、`SpeedRamp` `max_err = 0.000000`、Sticky 24 步二分阻挡与 `close_all_gaps`）。
- **Electron 应用层**：`tsc --noEmit` 0 报错、`electron-vite build` 0.5 秒完成主进程/预加载/渲染进程构建。

## 2. 本阶段规避的关键坑点
1. **C++20 `char8_t` 与 Windows 中文路径**：替换掉已废弃的 `fs::u8path`，在 `room_io.hpp` 统一提供 `utf8_to_path / path_to_utf8 / path_to_generic_utf8`，并在 Windows 下用 `GetModuleFileNameW` 获取可执行文件目录，确保项目放在中文路径（如 `E:\codexproject\自动剪辑`）也能正确定位 `shaders/grade_lut.wgsl`。
2. **PowerShell 下载 GitHub Release 挂起**：`scripts/fetch-deps.ps1` 改用 `curl.exe -fL --retry 3`，8 秒即可满速拉完 `wgpu-native`。
3. **`pnpm v10` 忽略构建脚本**：在根 `package.json` 显式配置 `pnpm.onlyBuiltDependencies = ["electron", "esbuild"]`，防止他人克隆后无法运行 Electron。
