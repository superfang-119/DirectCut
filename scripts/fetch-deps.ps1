#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Downloads pinned prebuilt/header-only native dependencies into ./third_party
    (kept out of Git to keep the open-source repository clean and small).
#>
param(
    [string]$WgpuVersion = "v29.0.1.1",
    [string]$JsonVersion = "v3.12.0",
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
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "OpenEditroom" -o $zipPath $url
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
    & curl.exe -fL --retry 3 --connect-timeout 20 -A "OpenEditroom" -o $JsonHeader $jurl
    if ($LASTEXITCODE -ne 0) { throw "curl failed downloading nlohmann/json (exit $LASTEXITCODE)" }
    Write-Host "[deps] Saved $JsonHeader" -ForegroundColor Green
} else {
    Write-Host "[deps] nlohmann/json already present at $JsonHeader" -ForegroundColor DarkGray
}

Write-Host "[deps] All Phase 0 native dependencies ready." -ForegroundColor Green
