# Windows 开发、验证与发行构建指南（v1.1.0）

## 1. 环境前置要求
- Windows 10/11 x64
- Visual Studio 2022 或 Visual Studio 2026（勾选“使用 C++ 的桌面开发”与 Windows 10/11 SDK）
- CMake `>= 3.24`
- Node.js `>= 22` 与 `pnpm >= 10`
- 支持 DirectX 12 或 Vulkan 的现代显卡驱动（用于 `wgpu-native` WGSL 渲染与 NVENC/D3D11VA 硬件加速）

## 2. 一键拉取原生依赖
```powershell
pwsh -File scripts/fetch-deps.ps1
```
下载产物保存在 `./third_party/`（包含 `wgpu-native v29.0.1.1`、FFmpeg 9.1 LGPL Shared SDK、`miniaudio 0.11.26`、`nlohmann/json v3.12.0`，已加入 `.gitignore`，不污染开源仓库）。

## 3. 串行编译 C++20 核心与 Node-API 插件
> **Windows 编译提示**：请始终串行执行 CLI 与 Node-API 插件编译（避免并行 MSBuild 冲突）；若前台桌面窗口正在运行并锁定 `openeditroom_core.node`，可先对其执行 NTFS 热改名再重新编译，无需强杀运行中的桌面窗口。

```powershell
# 1. 安装前端与 cmake-js 依赖
pnpm install

# 2. 编译无头 CLI（openeditroom-cli.exe）
cmake -S native -B native/build -A x64 -DOPENEDITROOM_BUILD_ADDON=OFF
cmake --build native/build --config Release --target openeditroom-cli -j 4

# 3. 编译 Electron Node-API 原生插件（openeditroom_core.node）
pnpm build:addon
```

## 4. 全套双轨自测与性能压测
```powershell
# C++20 无头自测（147 项全量断言）
pnpm selftest

# 色卡误差（Film print 32³ LUT）与 H.264/HEVC 16:9 & 9:16 往返校验
pnpm format-check

# 4K60 WGSL 多轨合成 + 32³ LUT + 倒放基准压测
pnpm bench

# 前端类型检查与生产构建
pnpm typecheck
pnpm build

# 真实 HTTP MCP 全量端到端验证（自动拉起隔离 Electron 实例，覆盖 62 MCP 工具与 NVENC/9:16 导出）
pnpm test:mcp:full
```

## 5. 启动 Electron 桌面端与打包 Windows 安装包 / 便携版
```powershell
# 启动开发模式
pnpm dev

# 打包 Windows NSIS 安装包 + Portable 便携版（输出至 ./dist/）
# 自动将 openeditroom_core.node、openeditroom-cli.exe、wgpu_native.dll、FFmpeg LGPL DLLs、
# shaders/*.wgsl、samples/media/ 与 MIT/LGPL 许可声明精准打入 resources/
pnpm dist:win
```
