# DirectCut `v2.0.0`

[![Cross-Platform CI](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/OpenEditroom/actions/workflows/ci-cross-platform.yml)
[![Release: v2.0.0](https://img.shields.io/badge/Version-v2.0.0-ff4a1c.svg)](docs/总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md)
[![MCP Tools: 82/82](https://img.shields.io/badge/MCP%20Tools-82%2F82%20(100%25)-10b981.svg)](docs/模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Fast, open-source, AI-native cross-platform video editor — **Windows-first**, built with **Electron 35 + C++20 Native Core + `wgpu-native` (WGSL) + FFmpeg 9.1 LGPL + `miniaudio` + Dynamic ONNX Runtime**.
>
> **DirectCut `v2.0.0`** *(rebranded from OpenEditroom)* preserves **100% lossless bidirectional `.room` project compatibility** with [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT) while also supporting the native **`.dcut`** extension, delivering **82/82 full-software MCP control**, **18 WGSL FX + 16 cinematic transitions + 14 film looks**, **18 caption templates & bilingual fingerprint**, **9-property Bezier de Casteljau keyframes**, **`18×32` safe zones / Auto-Reframe / NCC motion tracking**, **3-stage multicam sync & reversible angle switching**, **declarative `timeline.md` & linked A/V text editing**, and **4K 144+ fps GPU compositing**.

[简体中文说明](README.zh-CN.md) | [Documentation Index](docs/INDEX.md) | [v2.0.0 Architecture](docs/模块设计/07-DirectCut-v2.0.0-Wave2原生引擎与82工具MCP架构设计.md) | [v2.0.0 Wave 2 Summary](docs/总结/18-DirectCut-v2.0.0-Wave2视觉特效多机位与82工具终极升级总结.md)

---

## Key Capabilities (`v2.0.0`)

- **100% Bidirectional `.room` & `.dcut` Interoperability**: Open, edit, and save standard `.room` projects losslessly alongside native `.dcut` files (all Wave 2 fields are sparse/optional), with corrupted project auto-save blocking, shared named & auto-milestone version snapshots (`#77 manage_versions`), backward-compatible `DIRECTCUT_*` / `OPENEDITROOM_*` env vars, `directcut.*` storage migration, and dual `X-DirectCut-From` / `X-Editroom-From` headers.
- **True 100% Full-Software MCP Control Plane (`82 / 82 Tools`)**: Loopback Streamable HTTP (`http://127.0.0.1:47920/mcp`, DNS-rebinding guarded) + `directcut-cli --mcp` stdio bridge + 6-client atomic one-click connect (Claude Code / Codex / Claude Desktop / Cursor / Antigravity / Windsurf). Includes all 44 Editroom-compatible tools + 38 DirectCut exclusives — expanded in `v2.0.0` with **`#78 set_fx_stack` (18 WGSL FX)**, **`#79 manage_keyframes` (9-property cubic Bezier + de Casteljau split)**, **`#80 apply_layout_and_reframe` (FlexCrop / BackgroundFill / 8 layouts / dynamic Auto-Reframe)**, **`#81 track_and_safe_zones` (`18×32` monotone-stack safe zones + two-stage NCC tracking)**, and **`#82 multicam_edit` (3-stage sync + reversible switching)**, enforced by a mandatory **`82/82` coverage gate** in both `test:mcp` and `test:mcp:full`.
- **Single-Source 4K144+ WGSL, 18 FX, 16 Transitions & Visual Gallery**: Dual-slot persistent GPU Staging Ring + lock-free OS `SharedFrameRing` + WebGL2 Dual-PBO async DMA upload, unified SDR & 16F linear HDR preview (`fx_post.wgsl` 18 FX with zero-pass bypass when unused, 16 cinematic WGSL transitions, 14 film formula looks + `.cube` 3D LUT, 18 viral caption templates with rounded pills / 5 frame-deterministic motions / semantic CJK wrapping / UTF-16 djb2 bilingual fingerprint, `Y`-key `Slip` with 2-Up monitor, and a 4-tab live Visual Gallery).
- **Broadcast Audio & Pro Deliverables**: Independent `miniaudio` master clock (WASAPI / CoreAudio / PipeWire), lock-free mixer with rolling background prebuffer & per-track spare slots, auto-ducking (`duckUnder`), ITU-R BS.1770-4 loudness metering + 4× Sinc `-1.0 dBTP` limiter, WSOLA pitch-preserving speed & dual-stage MMSE-LSA voice isolation, hardware `h264_nvenc` / `hevc_nvenc` (incl. 10-bit HLG & PQ HDR), Apple ProRes 422 HQ / 4444, 24-bit WAV, FCPXML 1.10, and `.srt`/`.vtt`.
- **Local-First AI & Magic Director**: Dynamic native ONNX Runtime C API v28 (`YuNet`, `CLIP ViT-B/32`, `Aesthetic MLP` & **`Silero-VAD`** across 8 built-in models with mirror toggle & SHA-256 verification), `<5ms` C++ deterministic fast-paths + `Choreographer V2` DAG + `LocalBrain` Ollama structured-slot compiler, KV Prefix-Cache-optimized multimodal LLM loop + vision bypass + 3-tier Context Compaction + autonomous acceptance loop + per-step checkbox proposals & session-level audit rollback.

---

## Verified Wave 2 (`DirectCut v2.0.0`) Benchmarks & 9 Quality Gates

Measured on Windows 11 x64 (`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / NVENC]`):

| # | Gate / Benchmark | Command | Verified Result | Status |
|---:|---|---|---|---|
| 1 | **C++20 Headless Self-Test** | `pnpm selftest` | **252 / 252 passed, 0 failed** (2/2 consecutive runs; incl. 10 `V200_WAVE2.*` suites: 18/18 WGSL FX, 16/16 transitions, 14/14 looks, 18/18 captions, Bezier `max_err=0.000000`, NCC `0.3827px`, multicam AAC `0.200000s / conf=1.0`) | **PASS** |
| 2 | **Color Card & HDR10 Matrix** | `pnpm format-check` | `Film print` 32³ LUT `max_abs_err = 1/255`, `MAE = 0.3093`, `RMSE = 0.3711`; H.264/HEVC × 16:9/9:16 4/4 (`73.9–99.8 fps`); **10-bit HEVC HLG & PQ** 6-patch fidelity PASS | **PASS** |
| 3 | **4K60+ GPU & Reverse Bench** | `pnpm bench` | 4K 32³ LUT **`8.04 ms / 124.31 fps`**; 4K 3-Layer Dual Staging Ring **`6.94 ms / 144.13 fps`**; 1080p Preview **`5.00 ms / 199.89 fps`**; `ScrubCache` mmap **`0.77 ms / 1,305.73 fps`** | **60fps+ MET** |
| 4 | **TypeScript & Desktop Build** | `pnpm typecheck && pnpm build` | **0 errors** (`@directcut/desktop`: main `298.29 kB` / preload `13.97 kB` / renderer `1.01s`) | **PASS** |
| 5 | **Frontend Unit Tests** | `pnpm test:unit` | **50 / 50 passed, 0 failed** (22 suites, incl. 7 Wave 2 suites & Bezier cross-parity tests) | **PASS** |
| 6 | **Cross-Platform Brand Icons** | `node scripts/make-icon.mjs --check` | `icon.png` (`221,361 B`) / `icon.ico` (`64,373 B`) / `icon.icns` (`372,842 B`) magic & size verified | **PASS** |
| 7 | **Release Preflight Dry-Run** | `pnpm release:dry-run` | **`DRY-RUN OK (v2.0.0)`** (3-source version parity + icons + in-memory `SHA256SUMS` / `latest.yml` / `appcast.xml`) | **PASS** |
| 8 | **Live HTTP MCP 82/82 E2E** | `pnpm test:mcp` / `pnpm test:mcp:full` | Standard **81 / 81 (`16.29s`)** & Full **84 / 84 (`28.46s`)**; both enforce **`called=82/82 missing=none`** + NVENC 720p, 9:16, ProRes 422 HQ, 10-bit HLG & multicam AAC sync | **PASS** |
| 9 | **CDP Click-Level UI E2E** | `pnpm test:ui` | **11 / 11 passed (`15.69s`)**; real Electron CDP clicks/keys/screenshots (incl. 4-tab Gallery `18/16/14/8` & Multicam modal, **0 exceptions / 0 console errors**) | **PASS** |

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
pnpm selftest         # 252 C++20 headless assertions (directcut-cli.exe)
pnpm format-check     # Film print 32³ LUT color card + H.264/HEVC + 10-bit HLG/PQ
pnpm bench            # 4K60+ WGSL compositing, Dual Staging Ring & reverse decode throughput
pnpm test:unit        # 50 frontend unit tests (@directcut/desktop)
pnpm typecheck        # TypeScript node + web strict check
pnpm build            # Electron production bundle
pnpm release:dry-run  # Version parity, icon check & release metadata preflight
pnpm test:mcp:full    # Live HTTP MCP 82/82 mandatory coverage + NVENC / ProRes / HLG export
pnpm test:ui          # Pure Node 22 CDP click-level desktop UI E2E (11/11)
```

### 4. Launch Desktop App or Package Windows Installers (NSIS + Portable)
```powershell
# One-click Windows launcher
.\start-directcut.bat

# Or launch development mode directly
pnpm dev

# Build Windows NSIS Setup + Portable EXE into ./dist/
pnpm dist:win
```

---

## Project Structure

```text
├── .github/workflows/
│   ├── ci.yml                         # Core CI workflow
│   ├── ci-cross-platform.yml          # 3-OS native & desktop CI (windows-latest, macos-14, ubuntu-24.04)
│   └── release.yml                    # Signed cross-platform release & SHA256SUMS / appcast publishing
├── apps/desktop/                      # @directcut/desktop (Electron 35 + React 19 + WebGL2 Dual-PBO UI)
│   ├── build/icon.{png,ico,icns}      # DirectCut brand icons
│   ├── electron-builder.yml           # Windows NSIS/Portable, macOS dmg/zip, Linux AppImage/deb (.room & .dcut)
│   └── src/                           # Main, Preload, Renderer & Shared brand/MCP helpers
├── native/                            # Cross-platform C++20 engine (namespace directcut, include/directcut/)
│   ├── core/                          # .room/.dcut model, EditorModel, VideoScopes, ProjectHealth, FCPXML
│   ├── gpu/                           # wgpu-native Dual Staging Ring, OS SharedFrameRing & WGSL shaders
│   ├── audio/                         # miniaudio master clock, rolling prebuffer, BS.1770-4 & MMSE-LSA
│   ├── media/                         # FFmpeg 9.1 LGPL active-window decode pool, ScrubCache, text & NVENC/ProRes
│   ├── ai/                            # Dynamic ONNX Runtime runner, Whisper/VAD, silence cutter, Choreographer V2
│   ├── mcp/                           # 82/82 full-software MCP tools, ?draft= sandbox, HTTP & stdio bridge
│   ├── cli/                           # directcut-cli (--selftest / --format-check / --bench / --make-test-clip / --mcp)
│   └── addon/                         # Node-API v8 bridge (directcut_core.node)
├── samples/                           # Built-in demo media & 5 community case-study projects
├── scripts/                           # fetch-deps, make-icon, release.mjs, mcp-e2e-selftest, ui-e2e-selftest
├── start-directcut.bat                # Windows quick launcher
└── docs/                              # Categorized documentation (需求 / 计划 / 模块设计 / 测试 / 总结 / 培训)
```

---

## License

MIT License — see [LICENSE](LICENSE).
FFmpeg 9.1 LGPL shared libraries are dynamically linked and distributed as standalone files outside ASAR with their accompanying LGPL 2.1+ license notice.
Repository remote remains `https://github.com/superfang-119/OpenEditroom`. Inspired by [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT).
