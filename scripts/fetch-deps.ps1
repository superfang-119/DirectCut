#!/usr/bin/env pwsh
# Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
# Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
<#
.SYNOPSIS
    Downloads pinned prebuilt/header-only native dependencies into ./third_party
    (kept out of Git to keep the open-source repository clean and small).
    All components are MIT / Apache-2.0 / dynamically-linked GNU LGPL v3.0.
#>
param(
    [string]$WgpuVersion = "v29.0.1.1",
    [string]$JsonVersion = "v3.12.0",
    [string]$MiniaudioVersion = "0.11.26",
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$ThirdParty = Join-Path $Root "third_party"
New-Item -ItemType Directory -Force -Path $ThirdParty | Out-Null

# 1. wgpu-native (Windows x86_64 MSVC Release, MIT / Apache-2.0)
$WgpuDir = Join-Path $ThirdParty "wgpu-native"
$WgpuLib = Join-Path $WgpuDir "lib\wgpu_native.dll.lib"
if ($Force -or !(Test-Path $WgpuLib)) {
    Write-Host "[deps] Downloading wgpu-native $WgpuVersion (windows-x86_64-msvc-release)..." -ForegroundColor Cyan
    $zipPath = Join-Path $ThirdParty "wgpu-native.zip"
    $url = "https://github.com/gfx-rs/wgpu-native/releases/download/$WgpuVersion/wgpu-windows-x86_64-msvc-release.zip"
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "DirectCut" -o $zipPath $url
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading wgpu-native (exit $LASTEXITCODE)" }
    if (Test-Path $WgpuDir) { Remove-Item -Recurse -Force $WgpuDir }
    New-Item -ItemType Directory -Force -Path $WgpuDir | Out-Null
    Expand-Archive -Path $zipPath -DestinationPath $WgpuDir -Force
    Remove-Item -Force $zipPath
    Write-Host "[deps] Extracted wgpu-native to $WgpuDir" -ForegroundColor Green
} else {
    Write-Host "[deps] wgpu-native already present at $WgpuDir" -ForegroundColor DarkGray
}

# 2. nlohmann/json single header (MIT)
$JsonDir = Join-Path $ThirdParty "nlohmann"
$JsonHeader = Join-Path $JsonDir "json.hpp"
if ($Force -or !(Test-Path $JsonHeader)) {
    Write-Host "[deps] Downloading nlohmann/json $JsonVersion..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $JsonDir | Out-Null
    $jurl = "https://github.com/nlohmann/json/releases/download/$JsonVersion/json.hpp"
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "DirectCut" -o $JsonHeader $jurl
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading nlohmann/json (exit $LASTEXITCODE)" }
    Write-Host "[deps] Saved $JsonHeader" -ForegroundColor Green
} else {
    Write-Host "[deps] nlohmann/json already present at $JsonHeader" -ForegroundColor DarkGray
}

# 3. FFmpeg 9.1 LGPL Shared Dev SDK (Windows x64, GNU LGPL v3.0)
$FfmpegDir = Join-Path $ThirdParty "ffmpeg"
$FfmpegCheck = Join-Path $FfmpegDir "include\libavcodec\avcodec.h"
if ($Force -or !(Test-Path $FfmpegCheck)) {
    Write-Host "[deps] Downloading FFmpeg 9.1 win64-lgpl-shared SDK..." -ForegroundColor Cyan
    $ffZip = Join-Path $ThirdParty "ffmpeg-lgpl-shared.zip"
    $ffTmp = Join-Path $ThirdParty "_ffmpeg_extract"
    $ffUrl = "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip"
    & curl.exe -fL --retry 3 --connect-timeout 25 -A "DirectCut" -o $ffZip $ffUrl
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading FFmpeg LGPL SDK (exit $LASTEXITCODE)" }
    if (Test-Path $ffTmp) { Remove-Item -Recurse -Force $ffTmp }
    if (Test-Path $FfmpegDir) { Remove-Item -Recurse -Force $FfmpegDir }
    Expand-Archive -Path $ffZip -DestinationPath $ffTmp -Force
    $inner = Get-ChildItem -Directory $ffTmp | Select-Object -First 1
    Move-Item -Path $inner.FullName -Destination $FfmpegDir
    Remove-Item -Recurse -Force $ffTmp
    Remove-Item -Force $ffZip
    Write-Host "[deps] Extracted FFmpeg 9.1 LGPL SDK to $FfmpegDir" -ForegroundColor Green
} else {
    Write-Host "[deps] FFmpeg LGPL SDK already present at $FfmpegDir" -ForegroundColor DarkGray
}

# 4. miniaudio single header (MIT / Public Domain)
$MaDir = Join-Path $ThirdParty "miniaudio"
$MaHeader = Join-Path $MaDir "miniaudio.h"
if ($Force -or !(Test-Path $MaHeader)) {
    Write-Host "[deps] Downloading miniaudio $MiniaudioVersion..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $MaDir | Out-Null
    $maUrl = "https://raw.githubusercontent.com/mackron/miniaudio/$MiniaudioVersion/miniaudio.h"
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "DirectCut" -o $MaHeader $maUrl
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading miniaudio (exit $LASTEXITCODE)" }
    Write-Host "[deps] Saved $MaHeader" -ForegroundColor Green
} else {
    Write-Host "[deps] miniaudio already present at $MaHeader" -ForegroundColor DarkGray
}

# 5. sherpa-onnx C API header (Apache-2.0)
$SherpaHeader = Join-Path $ThirdParty "sherpa-onnx\include\sherpa-onnx\c-api\c-api.h"
if ($Force -or !(Test-Path $SherpaHeader)) {
    Write-Host "[deps] Downloading sherpa-onnx C API header..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Split-Path $SherpaHeader) | Out-Null
    $sherpaUrl = "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/master/sherpa-onnx/c-api/c-api.h"
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "DirectCut" -o $SherpaHeader $sherpaUrl
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading sherpa-onnx C API header (exit $LASTEXITCODE)" }
    Write-Host "[deps] Saved $SherpaHeader" -ForegroundColor Green
} else {
    Write-Host "[deps] sherpa-onnx C API header already present at $SherpaHeader" -ForegroundColor DarkGray
}

Write-Host "[deps] All Phase 1 native dependencies ready." -ForegroundColor Green
