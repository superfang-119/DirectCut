# OpenEditroom

[![CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Fast, open-source, AI-native cross-platform video editor — **Windows-first**, built with **Electron + C++20 Native Core + `wgpu-native` (WGSL)**.
>
> Inspired by and project-compatible (`.room`) with [robbietilton/Editroom](https://github.com/robbietilton/Editroom).

[简体中文说明](README.zh-CN.md) | [Documentation Index](docs/INDEX.md)

---

## Why OpenEditroom?

[Editroom](https://github.com/robbietilton/Editroom) pioneered a fresh category of lightweight, realtime 4K, AI-native video editing on Apple Silicon. **OpenEditroom** brings that exact editing philosophy, `.room` single-file JSON compatibility, and 44-tool MCP agent workflow to **Windows first** (with a clean cross-platform foundation for macOS and Linux).

### Core Architecture Pillars

1. **Electron UI + Zero-Copy Native C++20 Core**
   - **UI Layer**: Electron + React 19 + TypeScript + dual-layer `<canvas>` timeline (static viewport-culled filmstrip/waveform layer + independent GPU-translated playhead/skim layer) + 5 built-in themes (`dark`, `grey`, `amber`, `light`, `auto`).
   - **Native Engine (`openeditroom_core.node` & `openeditroom-cli`)**: Pure C++20 media, audio, and GPU compositor engine so 4K playback, scrubbing, audio mixing, and exports never touch the JS heap.
   - **Zero-Copy Frame Delivery**: Single composited GPU frame passed via Electron `sharedTexture` (Windows D3D11 NT Handle / macOS IOSurface / Linux DMA-BUF) → `VideoFrame`, with pre-allocated `SharedArrayBuffer` fallback. Zero child-HWND resize flicker or popup Z-order glitches.
2. **Single-Source Cross-Platform GPU Pipeline (`wgpu-native` + WGSL)**
   - One set of WGSL shaders drives preview, scrub synthesis, graded thumbnails, 4K/HDR export, and headless `--selftest` across DX12/Vulkan (Windows), Metal (macOS), and Vulkan (Linux).
   - 32³ 3D LUT color grading (3-wheel Shadows/Midtones/Highlights + 8 built-in looks + `.cube`), 64³ Apple Log restoration, 48³ chroma key, rounded feather masks, and MIT FidelityFX FSR 1.0 upscaling.
3. **Audio-Master Realtime Pipeline**
   - Independent audio master clock (`miniaudio` → WASAPI / CoreAudio / PipeWire), lock-free multi-track mixer, ITU-R BS.1770 loudness targeting (`-14 / -16 / -23 LUFS`), 4× oversampled 16-tap Sinc true-peak limiter, and 7-step dual-stem Voice Isolation (`DeepFilterNet3` ONNX).
4. **AI-Native Editing & 44 MCP Tools**
   - Local loopback Streamable HTTP MCP server (`127.0.0.1:47920/mcp`) + lightweight native `openeditroom-cli --mcp` stdio bridge (on-demand launch without starting Electron during handshake).
   - Isolated `?draft=<token>` memory sandbox + semantic diff DAG + transparent swarm cursor playback (`MagicThinking` / `MagicShow` / `AgentPresence`).
   - 100% `.room` (and legacy `.cutplay`) project JSON interoperability with macOS Editroom.
5. **Built-In Headless Self-Test (`openeditroom-cli --selftest`)**
   - Pixel-truth WGSL assertions, `.room` round-trip tests, 200-step Undo/Redo, SpeedRamp Simpson integration accuracy (`< 1e-4`), Sticky Edges collision tests, and audio DSP verification baked right into the native CLI.

---

## Roadmap (Windows-First)

- [x] **Phase 0**: Open-source monorepo, categorized `docs/` indexes, C++20 `.room` model + 200-step Undo + SpeedRamp/Sticky math + `wgpu-native` WGSL GPU compositor + headless `--selftest` + Electron 5-theme four-pane shell
- [x] **Phase 1**: FFmpeg 9.1 LGPL `libav*` D3D11VA hardware decode pool + multi-track WGSL compositor (`composite_layer.wgsl`) + `miniaudio` WASAPI 48kHz audio master clock + Win32 `MapViewOfFile` 12fps ScrubCache + `openeditroom_core.node` Node-API addon + interactive Electron timeline, live 3-wheel grading & hardware MP4/WAV export (31/31 `--selftest` passing)
- [x] **Phase 2**: Pure C++20 STFT BPM beat detection (`128.15 BPM` on 128 BPM truth) + 7-dim shot quality scoring & beat-synced `AutoPlanner` + local transcripts/scene tags/notes search + full **44-tool MCP server (`127.0.0.1:47920/mcp`)** with `?draft=` sandbox, DNS-rebinding guard, silent on-demand `openeditroom-cli --mcp` stdio bridge & one-click Windows setup for Claude Code / Codex / Claude Desktop (64/64 `--selftest` passing)
- [x] **Phase 3**: Pro grading, GPU FX & broadcast mastering — 8 built-in looks (incl. 20-param Kodak 2383 `Film print`) + `.cube` 3D LUT, 7-range Hue/Sat, live 64-bin Levels histogram, 48³ green/blue chroma key & SDF rounded feather mask (WGSL), 64³ Apple Log / Log 2 / HLG / PQ color management, MIT AMD FidelityFX FSR 1.0 WGSL upscaler (EASU + RCAS), ITU-R BS.1770-4 loudness meter + 4× Sinc `-1.0 dBTP` brickwall limiter + 4-pass `-14/-16/-23 LUFS` mastering + 7-stage voice isolation, FCPXML 1.10 exporter, 9:16/1:1/4:5 Reframe export & `76pt` inspector curve UI (**84/84 `--selftest` passing**)
- [ ] **Phase 4**: Magic AI orchestration (`@clip`/`@playhead` IME mentions, 7 deterministic fast-paths, local LLM + external CLI sandbox, Draft Diff DAG, swarm cursor overlay)
- [ ] **Phase 5**: Full 45+ `--selftest` parity, `--format-check`, 4K60 `--bench`, installers & auto-updates (Windows / macOS / Linux)

---

## Quick Start (Windows 10/11)

### Prerequisites
- Windows 10/11 x64 with Visual Studio 2022+ (MSVC C++20) & CMake 3.24+
- Node.js 22+ & `pnpm` 10+

### 1. Fetch Prebuilt Native Dependencies (`wgpu-native` & `nlohmann/json`)
```powershell
pwsh -File scripts/fetch-deps.ps1
```

### 2. Build Native C++20 Core & Run Headless Self-Test
```powershell
cmake -S native -B native/build -G "Visual Studio 17 2022" -A x64
cmake --build native/build --config Release
.\native\build\cli\Release\openeditroom-cli.exe --selftest
```

### 3. Install & Launch Electron App
```powershell
pnpm install
pnpm --filter @openeditroom/desktop dev
```

---

## Project Structure

```text
├── docs/              # Categorized documentation (需求 / 计划 / 模块设计 / 测试 / 总结 / 培训)
├── native/            # C++20 cross-platform native engine (CMake)
│   ├── core/          # .room JSON model, EditorModel, 200-step Undo, SpeedRamp/Sticky math
│   ├── gpu/           # wgpu-native context & cross-platform WGSL shaders
│   ├── audio/         # miniaudio WASAPI/CoreAudio/PipeWire master clock & lock-free mixer
│   ├── media/         # FFmpeg 9.1 LGPL D3D11VA decode pool, mmap ScrubCache & HW exporter
│   ├── ai/            # STFT beat detector, 7-dim shot quality, AutoPlanner, contact sheets, transcripts/tags
│   ├── mcp/           # All 44 Editroom MCP tools, ?draft= sandbox, loopback HTTP & stdio bridge
│   ├── cli/           # Headless CLI (--selftest / --mcp / --mcp-serve)
│   └── addon/         # Node-API v8 bridge (openeditroom_core.node)
├── apps/desktop/      # Electron + React 19 + TypeScript + dual-layer Canvas timeline
└── scripts/           # Dependency fetcher and build/release tooling
```

---

## License

MIT License — see [LICENSE](LICENSE).
Inspired by [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT).
