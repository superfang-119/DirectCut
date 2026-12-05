# Windows 开发与构建指南

## 1. 环境前置要求
- Windows 10/11 x64
- Visual Studio 2022 或 Visual Studio 2026（勾选“使用 C++ 的桌面开发”与 Windows 10/11 SDK）
- CMake `>= 3.24`
- Node.js `>= 22` 与 `pnpm >= 10`
- 支持 DirectX 12 或 Vulkan 的现代显卡驱动（用于 `wgpu-native` WGSL 渲染）

## 2. 一键拉取原生依赖
```powershell
pwsh -File scripts/fetch-deps.ps1
```
下载产物保存在 `./third_party/`（已加入 `.gitignore`，不污染开源仓库）。

## 3. 编译 C++20 核心与运行无头自测
```powershell
cmake -S native -B native/build -A x64
cmake --build native/build --config Release
.\native\build\cli\Release\openeditroom-cli.exe --selftest
```

## 4. 启动 Electron 桌面端
```powershell
pnpm install
pnpm --filter @openeditroom/desktop dev
```
