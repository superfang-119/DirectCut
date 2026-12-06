# OpenEditroom `v1.0.0`

[![CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml)
[![Release: v1.0.0](https://img.shields.io/badge/Version-v1.0.0-ff4a1c.svg)](docs/总结/06-Phase5-4K60压测与完整复刻收官复盘.md)
[![MCP Tools: 57](https://img.shields.io/badge/MCP%20Tools-57-10b981.svg)](docs/需求/02-MCP56全软件控制工具契约.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Fast, open-source, AI-native cross-platform video editor — **Windows-first**, built with **Electron 35 + C++20 Native Core + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio`**.
>
> **v1.0.0 Complete Feature-Parity Release** inspired by and `.room`-compatible with [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT).

[简体中文说明](README.zh-CN.md) | [Documentation Index](docs/INDEX.md) | [Phase 5 v1.0.0 Release Report](docs/总结/06-Phase5-4K60压测与完整复刻收官复盘.md)

---

## Why OpenEditroom?

[Editroom](https://github.com/robbietilton/Editroom) pioneered lightweight, realtime 4K, AI-native video editing on Apple Silicon. **OpenEditroom `v1.0.0`** brings complete Editroom editing parity, bidirectional `.room` / `.cutplay` single-file JSON interoperability, and a **57-tool full-software MCP agent control plane** to **Windows first** (with cross-platform CI & build foundations for macOS arm64 and Linux x64).

### Core Architecture & v1.0.0 Highlights

1. **Complete Editroom Desktop Experience (Electron 35 + React 19 + TypeScript)**
   - **5 Themes**: `dark` (`#0A0A0A` + `#FF4A1C`), `grey`, `amber`, `light`, and **`system`** (live `prefers-color-scheme` tracking).
   - **Multi-Tab Workspace & 2s Atomic Auto-Save**: Independent project tabs (separate Undo/Redo stacks, playhead, dirty indicators) with atomic `.tmp + rename` silent saves (`Ctrl+S` / 2s debounce).
   - **Pro NLE Editing & CJK IME Safety**: Dual-layer `<canvas>` timeline, **J/K/L** shuttle (`1×/2×/4×` forward/reverse), **Q/W** ripple head/tail trim (cross-track linked BFS + 24-step bisection collision safety), Sticky Edges 24-step bisection, context menus, `?` shortcuts cheat sheet, and strict CJK IME (`isComposing` / `keyCode === 229`) protection.
   - **Full Media & Inspector Parity**: Media folders (`folders`) & hidden media (`hiddenMedia`), dedicated **Text** (font/size/outline/shadow/XY), **Solid** (10-swatch palette), and **Captions** (`overrides` + `captionFixes` global typo replacement) inspectors, plus same-track overwrite linked-audio cleanup.
2. **Single-Source 4K60 WGSL GPU Pipeline (`wgpu-native` + FFmpeg 9.1 LGPL)**
   - One set of WGSL shaders drives preview, scrub synthesis, graded thumbnails, 4K/HDR export, `--format-check`, `--bench`, and `--selftest` across DX12/Vulkan (Windows), Metal (macOS), and Vulkan (Linux).
   - **Color, FX & Safe-Margin Reframe**: 32³ 3D LUT grading (3-wheel Shadows/Midtones/Highlights + 8 built-in looks incl. 20-param Kodak 2383 `Film print` + `.cube`), 7-range Hue/Sat, live 64-bin PMF Levels histogram, 48³ green/blue chroma key, SDF rounded feather masks, 64³ Apple Log / HLG / PQ restoration, MIT AMD FidelityFX FSR 1.0 (EASU + RCAS) upscaling, and **9:16 vertical Reframe auto-wrapping safe margins** (`88%` width, zero clipped characters).
3. **Broadcast Audio Master & Deliverables**
   - Independent `miniaudio` audio master clock (WASAPI / CoreAudio / PipeWire), lock-free multi-track mixer with auto-ducking (`duckUnder`), ITU-R BS.1770-4 loudness meter + 4× oversampled 16-tap Sinc `-1.0 dBTP` brickwall limiter + 4-pass `-14 / -16 / -23 LUFS` mastering, 7-stage voice isolation, hardware H.264/HEVC MP4 (`h264_nvenc`/`hevc_nvenc`), 24-bit WAV, and FCPXML 1.10 export.
4. **AI-Native Editing: 57 MCP Tools + Magic AI Bar + Swarm Cursors**
   - Local loopback Streamable HTTP MCP server (`http://127.0.0.1:47920/mcp`, DNS-rebinding guarded) + lightweight native `openeditroom-cli --mcp` stdio bridge + one-click setup for Claude Code, Codex, and Claude Desktop.
   - **57 Full-Software MCP Tools** (including v1.0.0 `#57 organize_media`, `set_captions(fixes)`, `trim_clip(ripple)`, `set_ui_state(theme:"system", modal:"shortcuts")`), isolated `?draft=<token>` memory sandbox with semantic Diff review, 11 deterministic zero-latency CN/EN fast-paths (`< 0.25 ms`), local Ollama / LM Studio / OpenAI-Compatible tool orchestration, and full-window `pointer-events: none` transparent Swarm Cursors.

---

## Verified v1.0.0 Benchmarks & Quality Gates

Measured on Windows 11 x64 (`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`):

| Verification Suite | Command | Verified Result | Status |
|---|---|---|---|
| **C++20 Headless Self-Test** | `pnpm selftest` | **131 / 131 passed, 0 failed** (incl. 20-round 500-op `SeededRandom` shuffle, `100/100` `.room` round-trips, 0 thread errors, 57 tools, `edge_px=0` vertical text) | **PASS** |
| **Color Card & Codec Matrix** | `pnpm format-check` | `Film print` 6-color + 256-gray GPU vs CPU: **`max_abs_err = 1/255`**, `MAE = 0.3093`, `RMSE = 0.3711`, `black_lift = 9`, `white = 238`; H.264 & HEVC × 16:9 & 9:16 NVENC round-trip 4/4 | **PASS** |
| **4K 32³ LUT WGSL Compute** | `pnpm bench` | `3840×2160`: avg **`12.33 ms`** (`p50 11.83 ms`, `p95 15.08 ms`) → **`81.11 fps`** | **60fps MET** |
| **4K 3-Layer Multi-Track WGSL** | `pnpm bench` | `3840×2160` 3-layer + 32³ LUT + Mask + Title: avg **`16.35 ms`** (`p50 16.45 ms`) → **`61.17 fps`** | **60fps MET** |
| **12fps `ScrubCache` mmap Reverse** | `pnpm bench` | Win32 `MapViewOfFile` reverse scrubbing: avg **`0.83 ms`** (`p50 0.79 ms`) → **`1,202.72 fps`** | **60fps MET** |
| **Live HTTP MCP E2E + Exports** | `pnpm test:mcp:full` | **26 / 26 passed, 0 failed (`13.88s`)**; 720p & 9:16 NVENC MP4 A/V delta **`19 ms`**, 9:16 Reframe **`-14.08 LUFS`**, visual frame inspection verified zero text clipping | **PASS** |

Detailed reports: [Color Card & Multi-Format Regression](docs/测试/03-色卡与多格式回归报告.md) | [4K60 & Reverse Decode Benchmarks](docs/测试/04-4K60实时合成与倒放基准数据.md)

---

## Milestones (All Complete — `v1.0.0`)

- [x] **Phase 0**: Open-source monorepo, categorized `docs/`, C++20 `.room` model + 200-step Undo + SpeedRamp/Sticky math + `wgpu-native` WGSL compositor + headless `--selftest`
- [x] **Phase 1**: FFmpeg 9.1 LGPL D3D11VA decode pool + multi-track WGSL compositor + `miniaudio` WASAPI 48kHz audio master clock + Win32 `MapViewOfFile` ScrubCache + Node-API addon + Electron MVP
- [x] **Phase 2**: C++20 STFT BPM beat detector + 7-dim shot quality + beat-synced `AutoPlanner` + local transcripts/tags/notes search + Streamable HTTP MCP server & `--mcp` stdio bridge
- [x] **Phase 3**: 8 built-in Looks (`Film print` Kodak 2383) + `.cube` LUT, 7-range Hue/Sat, 64-bin Levels, 48³ chroma key, SDF rounded feather mask, 64³ Apple Log/HLG/PQ, MIT FSR 1.0 WGSL, BS.1770-4 + 4× Sinc `-1.0 dBTP` mastering, 7-stage voice isolation & FCPXML 1.10
- [x] **Phase 4**: Magic AI orchestration (`@clip`/`@playhead` CJK IME mentions, 11 deterministic fast-paths, Ollama/LM Studio/OpenAI tool loop, Draft Diff review, full-window Swarm Cursors)
- [x] **Phase 5 (`v1.0.0`)**: Full Editroom desktop parity (5 themes incl. `system`, multi-tab + 2s auto-save, J/K/L, Q/W, folders/hidden media, Text/Solid/Captions + `captionFixes`, context menus), 57 MCP tools, 9:16 safe-margin text wrapping, linked-audio overlap cleanup, 131/131 `--selftest`, `--format-check`, 4K60 `--bench`, 3-OS CI (`windows-x64` / `macos-arm64` / `linux-x64`), and Windows NSIS/Portable packaging (`apps/desktop/electron-builder.yml`)

---

## Quick Start & Packaging (Windows 10/11)

### Prerequisites
- Windows 10/11 x64 with Visual Studio 2022+ (MSVC C++20) & CMake 3.24+
- Node.js 22+ & `pnpm` 10+

### 1. Fetch Native Dependencies (`wgpu-native`, FFmpeg 9.1 LGPL, `miniaudio`, `nlohmann/json`)
```powershell
pwsh -File scripts/fetch-deps.ps1
```

### 2. Build Native C++20 CLI & Node-API Addon (Serial Build)
```powershell
pnpm install
pnpm build:native
pnpm build:addon
```

### 3. Run Full Dual-Track Self-Tests & Benchmarks
```powershell
pnpm selftest         # 131 C++20 headless assertions
pnpm format-check     # Film print 32³ LUT color card + H.264/HEVC 16:9 & 9:16 round-trip
pnpm bench            # 4K60 WGSL compositing, 32³ LUT & reverse decode throughput
pnpm typecheck        # TypeScript node + web strict check
pnpm build            # Electron production bundle
pnpm test:mcp:full    # Live HTTP MCP 57-tool E2E + NVENC 720p & 9:16 Reframe export
```

### 4. Launch Desktop App or Package Windows Installers (NSIS + Portable)
```powershell
# Development launch
pnpm dev

# Build Windows NSIS Setup + Portable EXE into ./dist/
pnpm dist:win
```

---

## Project Structure

```text
├── .github/workflows/ci.yml           # 3-OS CI (Windows x64 primary, macOS arm64, Linux x64)
├── apps/desktop/
│   ├── electron-builder.yml           # Windows NSIS/Portable, macOS dmg/zip, Linux AppImage/deb
│   └── src/                           # Electron 35 main/preload + React 19 + dual-layer Canvas UI
├── native/                            # Cross-platform C++20 engine (CMake)
│   ├── core/                          # .room v1 JSON model, EditorModel, 200-step Undo, SpeedRamp/Sticky/Ripple
│   ├── gpu/                           # wgpu-native context, LUT/Ping-Pong caches & WGSL shaders
│   ├── audio/                         # miniaudio WASAPI/CoreAudio/PipeWire master clock, BS.1770-4 & Sinc limiter
│   ├── media/                         # FFmpeg 9.1 LGPL D3D11VA decode pool, mmap ScrubCache, 9:16 safe text & NVENC exporter
│   ├── ai/                            # STFT beat detector, 7-dim shot scoring, AutoPlanner, Magic fast-paths
│   ├── mcp/                           # 57 full-software MCP tools, ?draft= sandbox, loopback HTTP & stdio bridge
│   ├── cli/                           # openeditroom-cli (--selftest / --format-check / --bench / --mcp / --mcp-serve)
│   └── addon/                         # Node-API v8 bridge (openeditroom_core.node)
├── samples/                           # Built-in H3/H3-Image demo media pack
├── scripts/                           # Native dependency fetcher & HTTP MCP E2E verification suite
└── docs/                              # Categorized documentation (需求 / 计划 / 模块设计 / 测试 / 总结 / 培训)
```

---

## License

MIT License — see [LICENSE](LICENSE).
FFmpeg 9.1 LGPL shared libraries are dynamically linked and distributed as standalone files outside ASAR with their accompanying LGPL 2.1+ license notice.
Inspired by [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT).
