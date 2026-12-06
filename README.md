# OpenEditroom `v1.1.0`

[![CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml)
[![Release: v1.1.0](https://img.shields.io/badge/Version-v1.1.0-ff4a1c.svg)](docs/总结/07-v1.1.0-他有我有他无我也有超越版实测复盘.md)
[![MCP Tools: 62](https://img.shields.io/badge/MCP%20Tools-62-10b981.svg)](docs/需求/02-MCP56全软件控制工具契约.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Fast, open-source, AI-native cross-platform video editor — **Windows-first**, built with **Electron 35 + C++20 Native Core + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio`**.
>
> **`v1.1.0` Beyond-Parity Release**: Full [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT) `.room` interoperability and desktop editing parity **plus 5 local C++20 pro features & a 62-tool full-software MCP control plane**.

[简体中文说明](README.zh-CN.md) | [Documentation Index](docs/INDEX.md) | [v1.1.0 Release Report](docs/总结/07-v1.1.0-他有我有他无我也有超越版实测复盘.md)

---

## Why OpenEditroom `v1.1.0`?

**OpenEditroom** brings Editroom's lightweight, realtime 4K, AI-native workflow to **Windows first** (with macOS arm64 & Linux x64 CI/build foundations), and pushes further with five native C++20 capabilities built for real production timelines:

### Five Exclusive `v1.1.0` Power Features (57 → **62 MCP Tools**)
1. **Local Silence / Pause Ripple Jump-Cut (`#58 remove_silences`)**: Pure C++20 48kHz stereo PCM RMS silence detection (`20ms/10ms`) with linked A/V pair splitting, locked-track protection, BFS collision-safe ripple closing, `dry_run` preview, toolbar/context-menu `Cut Silences`, and Magic AI fast-paths (`remove silence` / `去静音`).
2. **3-in-1 Live Video Scopes (`#59 get_scopes`)**: Single-pass native & live canvas **64-bin Luma Histogram + `128×64` Luma Waveform + RGB Parade** with channel means, clipping percentages, and 9-category color-cast diagnostics (`Hist | Wave | Parade` synced with `set_ui_state(scope_mode)`).
3. **Bidirectional SRT / WebVTT Captions (`#60 import_export_captions`)**: UTF-8 BOM-safe `.srt`/`.vtt` import & export with automatic `captionFixes` typo correction, directly inside the Captions inspector and Export modal.
4. **Batch Copy & Paste Clip Attributes (`#61 copy_attributes`)**: Copy & paste `grade`, `effects`, `transform`, and `audio` across multi-selected clips (`Ctrl+Shift+C` / `Ctrl+Shift+V` & context menu) while safely skipping locked tracks and incompatible clip kinds.
5. **AI Project Health Check & Safe Auto-Fix (`#62 project_health_check`)**: 0–100 health score across 7 diagnostic classes (`MISSING_MEDIA`, `UNUSED_MEDIA`, `TIMELINE_GAP`, `ORPHAN_LINK`/`LINK_DESYNC`, `MUTED_CLIP_OR_TRACK`, `TITLE_SAFE_AREA`, `LOUDNESS_RISK`) with a `Health` modal and atomic `Fix All` (preserving unused media unless explicitly requested).

### Complete Desktop, GPU & Audio Architecture
- **High-Density NLE Desktop (Electron 35 + React 19 + TS)**: 5 themes (`dark`, `grey`, `amber`, `light`, `system`), multi-tab projects with 2s atomic auto-save, tiled filmstrip thumbnails (`stripMode`), multi-select + blank-track Marquee box select, cursor-anchored zoom slider + `Z` Zoom-to-Fit, draggable Fade Handles, bowtie transition badges, MEDIA-to-timeline drag & drop, J/K/L shuttle (`1×/2×/4×`), Q/W ripple trim, `grade.off` A/B bypass + Reset + `.cube` clear, media folders (`folders`) / hidden media (`hiddenMedia`), dedicated Text/Solid/Captions inspectors, and strict CJK IME (`isComposing` / `keyCode === 229`) protection.
- **Single-Source 4K60+ WGSL Pipeline (`wgpu-native` + FFmpeg 9.1 LGPL)**: 32³ 3D LUT (3-wheel + 8 built-in looks incl. Kodak 2383 `Film print` + `.cube`), 7-range Hue/Sat, 48³ green/blue chroma key, SDF rounded feather masks, 64³ Apple Log/HLG/PQ, MIT FidelityFX FSR 1.0 (EASU + RCAS), **9:16 vertical Reframe auto-wrapping safe margins** (`88%` width, zero clipped text), and linked-audio overlap cleanup.
- **Broadcast Audio & Deliverables**: Independent `miniaudio` master clock (WASAPI / CoreAudio / PipeWire), lock-free mixer with auto-ducking (`duckUnder`), ITU-R BS.1770-4 loudness meter + 4× Sinc `-1.0 dBTP` limiter + `-14/-16/-23 LUFS` mastering, 7-stage voice isolation, hardware `h264_nvenc`/`hevc_nvenc` MP4, 24-bit WAV, FCPXML 1.10, and `.srt`/`.vtt`.
- **AI-Native Agent Platform**: Loopback Streamable HTTP MCP (`http://127.0.0.1:47920/mcp`, DNS-rebinding guarded) + native `openeditroom-cli --mcp` stdio bridge + `?draft=<token>` sandbox Diff review + `Ctrl+K` Magic AI bar (deterministic fast-paths + Ollama / LM Studio / OpenAI-Compatible tools) + full-window `pointer-events: none` Swarm Cursors.

---

## Verified `v1.1.0` Benchmarks & Quality Gates

Measured on Windows 11 x64 (`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`):

| Verification Suite | Command | Verified `v1.1.0` Result | Status |
|---|---|---|---|
| **C++20 Headless Self-Test** | `pnpm selftest` | **147 / 147 passed, 0 failed** (incl. 16 `v1.1.0` engine tests, 20-round 500-op `SeededRandom` shuffle, `100/100` `.room` round-trips, 0 thread errors, 62 tools, `edge_px=0` vertical text) | **PASS** |
| **Color Card & Codec Matrix** | `pnpm format-check` | `Film print` 6-color + 256-gray GPU vs CPU: **`max_abs_err = 1/255`**, `MAE = 0.3093`, `RMSE = 0.3711`, `black_lift = 9`, `white = 238`; H.264 & HEVC × 16:9 & 9:16 NVENC round-trip 4/4 (`48.45–59.49 fps`) | **PASS** |
| **4K 32³ LUT WGSL Compute** | `pnpm bench` | `3840×2160`: avg **`8.50 ms`** (`p50 8.62 ms`, `p95 9.04 ms`) → **`117.63 fps`** | **60fps MET** |
| **4K 3-Layer Multi-Track WGSL** | `pnpm bench` | `3840×2160` 3-layer + 32³ LUT + Mask + Title: avg **`10.84 ms`** (`p50 10.84 ms`) → **`92.25 fps`** | **60fps MET** |
| **12fps `ScrubCache` mmap Reverse** | `pnpm bench` | Win32 `MapViewOfFile` reverse scrubbing: avg **`0.97 ms`** (`p50 0.85 ms`) → **`1,033.73 fps`** | **60fps MET** |
| **Live HTTP MCP 62-Tool E2E** | `pnpm test:mcp:full` | **31 / 31 passed, 0 failed (`15.03s`)**; 720p & 9:16 NVENC MP4 A/V delta **`19 ms`**, 9:16 Reframe **`-14.08 LUFS`**, visual frame inspection verified zero text clipping | **PASS** |

Detailed reports: [Color Card & Multi-Format Regression](docs/测试/03-色卡与多格式回归报告.md) | [4K60 & Reverse Decode Benchmarks](docs/测试/04-4K60实时合成与倒放基准数据.md) | [Shortcuts & CJK IME Spec](docs/需求/03-快捷键与中文IME交互规格.md)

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
pnpm selftest         # 147 C++20 headless assertions
pnpm format-check     # Film print 32³ LUT color card + H.264/HEVC 16:9 & 9:16 round-trip
pnpm bench            # 4K60 WGSL compositing, 32³ LUT & reverse decode throughput
pnpm typecheck        # TypeScript node + web strict check
pnpm build            # Electron production bundle
pnpm test:mcp:full    # Live HTTP MCP 62-tool E2E + NVENC 720p & 9:16 Reframe export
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
│   ├── core/                          # .room v1 model, EditorModel, VideoScopes, ProjectHealth, SpeedRamp/Sticky/Ripple
│   ├── gpu/                           # wgpu-native context, LUT/Ping-Pong caches & WGSL shaders
│   ├── audio/                         # miniaudio WASAPI/CoreAudio/PipeWire master clock, BS.1770-4 & Sinc limiter
│   ├── media/                         # FFmpeg 9.1 LGPL D3D11VA decode pool, ScrubCache, SRT/VTT, 9:16 safe text & NVENC
│   ├── ai/                            # Silence cutter, STFT beat detector, 7-dim shot scoring, AutoPlanner, Magic fast-paths
│   ├── mcp/                           # 62 full-software MCP tools, ?draft= sandbox, loopback HTTP & stdio bridge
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
