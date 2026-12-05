@echo off
setlocal
set "ROOT=%~dp0"
set "ELECTRON_EXE=%ROOT%apps\desktop\node_modules\electron\dist\electron.exe"
set "APP_DIR=%ROOT%apps\desktop"

if not exist "%ELECTRON_EXE%" (
  echo [OpenEditroom] Electron binary not found. Please run: pnpm install
  pause
  exit /b 1
)

if not exist "%APP_DIR%\out\main\index.js" (
  echo [OpenEditroom] Desktop bundle not built yet. Building now...
  pushd "%ROOT%"
  call pnpm build
  popd
)

start "" "%ELECTRON_EXE%" "%APP_DIR%"
exit /b 0
