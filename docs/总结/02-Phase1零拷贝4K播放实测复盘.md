# Phase 1 无代理 4K 播放与剪辑 MVP 实测复盘

## 1. 真机量化验收结果（Windows 11 x64 + RTX PRO 6000）
- **编译状态**：Visual Studio 18 (2026) / MSVC `19.50` 全量编译 `openeditroom_core / gpu / audio / media / cli / openeditroom_core.node` **0 警告 0 错误**。
- **无头自测（`openeditroom-cli.exe --selftest`）**：**31 passed, 0 failed (`SELFTEST OK`)**：
  - `MEDIA.hw_decode_truth`：成功激活 **`HW(D3D11VA)`** 硬件解码（前半段红 `R=218`，后半段蓝 `B=218`）；
  - `MEDIA.scrub_cache_mmap`：12fps Win32 `MapViewOfFile` 单文件缓存，单帧解码耗时 **`0.506 ms`**；
  - `WGPU_COMPOSITE.*`：`composite_layer.wgsl` 50% Dissolve 精确输出 `(127,0,127)`、50% Wipe 左右精确分界、50% 居中画中画通过；
  - `AUDIO_MIXER.equal_power_midpoint`：等功率交叉淡化中点采样值 **`0.707107`**（理论值 `0.707107`）；
  - `EXPORT.mp4_hw_pipeline`：自动选中 **`h264_nvenc`** 硬件编码导出 `+faststart` MP4，回读校验去饱和黑白真值与音轨完整；
  - `EXPORT.wav_24bit`：导出标准 48kHz 24-bit `pcm_s24le` 立体声 WAV。
- **Node-API 原生插件实测（`openeditroom_core.node`）**：Node.js 22 直接 `require()` 通过，同时激活 RTX PRO 6000 Vulkan WGSL 与 Windows WASAPI 48kHz 硬件设备，`renderFrame(0, 320, 180)` 实时返回 `230,400` 字节 RGBA8。
- **Electron 桌面端**：`tsc --noEmit` 0 错误、`electron-vite build` 0.47s 完成；支持拖拽/弹窗导入本地多格式音视频、200Hz/50Hz 真实波形、双层 Canvas 交互（移动/裁剪/Sticky/刀片/磁吸/Marker/In-Out/Undo-Redo）、三色轮实时 GPU 调色与 MP4/WAV 导出弹窗。

## 2. 本阶段规避的关键坑点
1. **`miniaudio.h` 触发 Windows `min/max` 宏污染**：在 `native/CMakeLists.txt` 全局添加 `NOMINMAX WIN32_LEAN_AND_MEAN`，彻底避免与 `<algorithm>` 冲突。
2. **`cmake-js` + `pnpm` 相对路径找不到 `napi.h`**：`require('node-addon-api').include_dir` 在 pnpm 下返回相对路径，需用绝对路径 `${CMAKE_CURRENT_SOURCE_DIR}/../../node_modules/node-addon-api` 并在回退分支用 `path.resolve(...)`。
3. **Windows 加载 `.node` 时依赖 DLL 查找**：在 `nativeBridge.ts` 加载 `openeditroom_core.node` 前将同目录前置注入 `process.env.PATH`，确保 `wgpu_native.dll` 与 FFmpeg LGPL DLL 零配置秒加载。
4. **`pnpm v10` 脚本白名单位置**：需配置在 `pnpm-workspace.yaml` 的顶层 `onlyBuiltDependencies` 中才能生效。
