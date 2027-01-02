<div align="center">

<img src="apps/desktop/build/icon.png" alt="DirectCut Logo" width="108" />

# DirectCut

**Open-source, local-first AI video production, dedicated songwriting & music studio, and 4K60 NLE unified desktop app — 9-stage workflow (`Ctrl+1–9`), `v3.1.0` batch-editing & bilingual animation upgrades (`#153 apply_timeline_blueprint` atomic multi-track blueprint + native independent bilingual/ASS subtitles + Windows non-ASCII filter staging, `#154 align_script_to_audio` script-locked alignment & edge trim, 44 CC0 audio assets incl. 14 comedy SFX + `place_batch` + `bgm_duck_db`, face-avoidant gradient covers & `1440×1440` flashcards, loopback MCP session auto-renewal, `verify_export_qa` 3D/animation profiles + mobile UI safe-zone overlays + `.srt` LCS script check, `set_transform` full-clip edge-clamped pan/zoom, zero-jump `color_only` captions & 32 packs, headless `--mcp-serve --ready-file --keep-alive` & one-step `add_clip(path)`, and one-click `release_vram`), Multi-Agent Crew Director Upgrade, Consumer-GPU Solo-Crew Hardening (6G–32G+), Extras Casting Studio (`#147`), Beat-Onset Drum-Lock Cut (`#27`), Industrial Delivery Pack (`#148`), Dedicated Music Production Studio (`Ctrl+7`), record-grade MV engine (`#142–145`), OFL Source Han SC font manager (`#146`), 5D Forensic QA, local Voice & Voiceprint Studio, 154-tool unified MCP (`:47920` · `?compact=1` -58.1% tokens), external Tela `v0.6.1` full suite, native C++20 & WebGPU at 4K 145+ FPS (338+ FPS cached), and single-file `.dcut` v2 container.**

[![Release v3.1.0](https://img.shields.io/badge/Version-v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![Windows x64](https://img.shields.io/badge/Download-Windows%20x64-0078d6?style=for-the-badge&logo=windows)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![MCP Tools 154/154](https://img.shields.io/badge/MCP%20Tools-154%2F154%20(5%20Groups)-10b981?style=for-the-badge)](#mcp-154-en)
[![9-Stage Unified App](https://img.shields.io/badge/Workflow-9--Stage%20Video%20%2B%20Music%20%2B%20NLE-f59e0b?style=for-the-badge)](#why-en)
[![4K GPU 145 FPS](https://img.shields.io/badge/4K%20GPU-145.4%20FPS%20%7C%20338.4%20Cached-8b5cf6?style=for-the-badge)](#benchmarks-en)
[![License GPLv3 OR Commercial](https://img.shields.io/badge/License-GPLv3%20%2F%20Commercial-3b82f6?style=for-the-badge)](LICENSE)

[![Cross-Platform CI](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml)

[Download v3.1.0](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) ·
[Enable Local AI Production (Tela)](#tela-ai-production-en) ·
[Live Demo](#demo-en) ·
[30s Agent Setup (154 MCP)](#quickstart-en) ·
[Capabilities](#capabilities-en) ·
[v3.1.0 Benchmarks](#benchmarks-en) ·
[FAQ](#faq-en) ·
[简体中文](README.zh-CN.md) ·
[日本語](README.ja.md) ·
[한국어](README.ko.md)

<br />

<img src="docs/assets/hero-workspace.jpg" alt="DirectCut v3.1.0 Unified 9-Stage AI Video, Music Studio & 4K60 NLE Desktop App — Real-time WebGPU preview, persistent resource dock, inspector, magnetic multi-timeline, and 154-tool MCP control" width="100%" />

<sub><em>DirectCut v3.1.0 unifies AI production, dedicated image/video/voice/music workbenches, and 4K60 non-linear editing in one C++20 + WebGPU + Electron 42 application with nine task pages (<code>Ctrl+1–9</code>, <code>Alt+0</code> for Video), unified <code>:47920</code> MCP (154 tools / 5 groups / 9 resources / 14 aliases), and zero-overhead Edit-Only mode.</em></sub>

</div>

---

<a id="why-en"></a>

## ✨ Why DirectCut `v3.1.0`?

AI filmmaking breaks when character cards, crowd extras, infinite canvas DAGs, generative video/image/music synthesis, lip-sync, upscaling, and frame-exact timeline editing live in disconnected scripts or cloud subscriptions. **DirectCut `v3.1.0`** merges **full-stack AI video production, Multi-Agent Crew orchestration, songwriting & music studio, and 4K60 NLE** into **one open-source, local-first desktop application** powered by **C++20 + `wgpu-native` + FFmpeg 9.1 LGPL + DirectML ONNX**—with optional external **Tela** and local audio engine management:

- 🚀 **NEW in `v3.1.0` · Production Batch-Editing, Bilingual Animation & 3D Explainer Hardening (`DC-F33 ～ DC-F44`)**:
  - **One-Call Declarative Blueprint (`#153 apply_timeline_blueprint`) & Script Alignment (`#154 align_script_to_audio`)**: Atomically construct V/A/SFX/bilingual-caption tracks, apply independent primary/secondary `bilingual_style` or native `.ass` tracks (with RAII `ScopedAsciiFilterStaging` for Windows non-ASCII/colon paths), and export MP4 + editable `.dcut`/`.room` from the exact same timeline; align known scripts via 48kHz RMS/VAD (+ optional loopback `Qwen3-ForcedAligner`) with frame-accurate `auto_trim_edges` silence trimming.
  - **44 CC0 Audio Assets + Auto-Ducking + Face-Avoidant Covers & Flashcards**: Expanded `sound_library` with 14 procedural 48kHz comedy SFX (`comedy_sfx`) + `place_batch` + `bgm_duck_db` binding native `Track.duck_under`; `manage_delivery_pack` adds `viral_gradient` face-avoidant covers & `generate_flashcard` (`1440×1440` bilingual study cards).
  - **Non-Live-Action QA Profiles, Edge-Clamped Zoom, Zero-Jump Captions & Headless Serve**: `verify_export_qa` adds `profile` (`live_action` / `3d_explainer` / `animation` / `infographic`), `opening_silence_ms`/`tail_clip_check`, `caption_bounds_audit`, 8-panel midpoint QA sheets, mobile UI `safe_zone_overlay` (`youtube_shorts` / `douyin`), and `.srt` vs script LCS audit; `set_transform` adds `fill_clip: true` and per-frame black-border clamping; `set_captions` adds zero-jump `motion: "color_only"` + `us_shorts_static` (32 packs total); `--mcp-serve` adds `--ready-file`/`--ready-json`/`--keep-alive`, `add_clip(path)` supports one-step idempotent ingest, loopback MCP auto-renews expired sessions, and `manage_engine(action="release_vram")` soft-releases local GPU memory.
- 🎬 **Unified 9-Stage Studio (`Ctrl+1–9`) + Multi-Agent Crew Director Upgrade + Consumer-GPU Solo-Crew Hardening**:
  - **Director-Grade Multi-Agent Crew (`#138/#139` · Zero Tool Bloat)**: Paused-frame vector markup (rect/ellipse/arrow) with joint normalized ROI & configurable PNG folder, auto-queue when busy + one-click **Merge All Queued**, real CLI `session_id` resume (`claude --resume` / `codex exec resume`) + turn diff summary cards, unified **`Needs You` Inbox** (`Ctrl+F` filter + inline reply to resume), and dual-layer plaintext **`CREW_MEMORY.md`** with human approval gate.
  - **Consumer-GPU Solo-Crew Hardening (6 GB+ Friendly)**: Windows `.cmd`/`.bat` zero-`EINVAL` launcher (8/8 local CLIs verified), hard server-side `?groups=` `-32003 GROUP_SCOPE_DENIED` enforcement & CLI MCP URL auto-binding, Chinese-Windows `PROGRAMFILES` env stripping for `tela.exe`, **4-tier VRAM presets (`6G–8G` / `12G–16G` / `24G` / `32G+`)** with `--spill-dir` + quantized VAE (`int8:bf16`) + draft-only `--spectral on`, oil-glare/backlight prompt sanitizer + `<=1024px` 16px-aligned ref auto-resize cache, one-click **3-Desk Crew** + `Ctrl+Shift+J` fuzzy desk jump, and cross-process OS atomic GPU lockfile (`~/.directcut/gpu_serial.lock`).
  - **9 Task Pages**: **① Start** · **② Assets** · **③ Compose** (React Flow canvas + Produce submode) · **④ Image** · **⑤ Video** (`Alt+0`) · **⑥ Edit** (4K60 NLE) · **⑦ Music** · **⑧ Voice** · **⑨ Deliver**. Shortcuts: `Ctrl+1` Start, `Ctrl+2` Assets, `Ctrl+3` Compose, `Ctrl+4` Produce, `Ctrl+5` Edit, `Ctrl+6` Deliver, `Ctrl+7` Music, `Ctrl+8` Voice, `Ctrl+9` Image; `Alt+0` Video. Pure editors can enable **Edit-Only Mode** with **0 Tela probes** at startup.
- 🤖 **Unified 154-Tool SSOT MCP (`:47920` · `?compact=1` -58.1% · 5 Groups · 9 Resources · 14 Aliases)**: Single Streamable HTTP (`http://127.0.0.1:47920/mcp`) and headless stdio (`directcut-cli --mcp`) plane with strict per-desk group scoping (`edit` 62 / `studio` 47 / `media` 13 / `export` 8 / `system` 24; default Edit-Only `107` tools), **`?compact=1`** schema slimming (`251.5 KB → 105.3 KB`), unified `Ctrl+K` Command Palette + `Ctrl+Shift+J` crew switcher + `>` Magic AI director, `?draft=` sandboxes, atomic cross-engine undo rollback, and mandatory `called=154/154 missing=none` E2E coverage.
- ⚡ **4K 145+ FPS WebGPU, Lock-Free 60Hz Playback, DirectML AI & Declarative FX Packs**: Resident GPU texture caching (**`338.39 fps`** 4K 3-layer), decoupled MCP locks + `ETag/304` async caching & RAF/Memo canvas optimizations, SPSC NVENC/AV1/ProRes/10-bit HLG·PQ HDR export (**`348.90 fps`** static fast-path), **DirectML GPU ONNX** (SlimSAM-77 tracked matting `20.74×`, Spleeter 2-stem separation `3.39×`, Kokoro 82M TTS, Chatterbox/Pocket voice cloning, SenseVoice ASR, Silero-VAD, MODNet portrait matte & text-behind-person), plus 12 hot-loadable declarative WGSL FX & dual-texture transition packs.
- 🧭 **Task-First Production & Delivery Loop**: Nine task pages with a shared asset library, preflight and task center, creation wizard with Take A/B review, multi-select inspector, dedicated creation histories, and purpose-led delivery with QA repair preview.
- 🎨 **React Flow Canvas, Inline Mentions & Recovery Center**: Controlled React Flow graph with atomic edge reconnect and subgraph copy, Lexical inline `@` references with stable identity and `@[label]` file compatibility, clear/right-click-paste prompt controls, deduplicated multi-image clipboard placement with single Undo, and failure groups by shared error category with per-group retry.
- 🚀 **Dedicated Creation Workbenches + Tela `v0.6.1`**: Independent Image, Video and Voice pages with global engine configuration, SQLite generation history, model residency and automatic unloading, CUDA `cu128`/`cu134` recommendations, lossless latent continuation, character-consistency locks, pose/reference workflows, and history-film production.
- 💬 **Captions & CapCut Interchange**: Real word-level timing and local styles, 32 caption packs (incl. zero-jump `us_shorts_static` & `motion: "color_only"`), plaintext and encrypted JianYing/CapCut draft import/export, source-path restoration, atomic writes, structured compatibility reports, and lossless `.dcut` / `.room` / `.dstudio` roundtrips.
- ⚡ **Faster MCP & Reverse Decoding**: `list_media` **`10.567 → 2.273 ms` (-78.5%)**; 16-way workspace throughput **`471.05 → 940.60 calls/s`**; snapshot-based `get_frame` rendering releases the global project lock. 4K reverse decode **`23.10 → 31.26 fps` (+35.3%)** with a bounded 512 MiB GOP cache.
- 🔄 **Unified Single-File `.dcut` v2 Container + Lossless `.room` / `.dstudio` Compatibility**: `.dcut` v2 (introduced in `v2.0.0` and preserved seamlessly in `v3.1.0`) bundles both editing `project` and AI production `studio` inside one file while roundtripping standard `.room` ([robbietilton/Editroom](https://github.com/robbietilton/Editroom)) and legacy `.dstudio`/`.dstudio.zip` projects (automatically stripping legacy drive paths on save).

| Dimension | Cloud AI Video SaaS | Traditional Desktop NLE | **DirectCut `v3.1.0`** |
|---|---|---|---|
| **Workflow Scope** | Fragmented clips, weak timeline | Editing only, no native AI production | **Single App: 9-Stage AI Video + Music + Extras + 4K60 NLE** |
| **Cost & Privacy** | Monthly fee · uploads raw footage | Perpetual or subscription · local | **GPLv3 Open Source · 100% Local · Zero Forced Weights** |
| **AI Control Depth** | Black-box prompts | None or closed scripts | **154 / 154 SSOT MCP (5 Groups + 9 Resources) + `?draft=`** |
| **Preview & Render** | Cloud queue wait | Fast GPU, closed SDKs | **C++20 + WebGPU (`145.4 fps` 4K LUT · `338.4 fps` cached) + NVENC/AV1** |
| **Project Portability** | Proprietary lock-in | Proprietary binaries | **Lossless `.room` + `.dcut` + `.dstudio` + FCPXML 1.10** |

<a id="capcut-comparison-en"></a>

### DirectCut vs JianYing Professional

Based on the official [JianYing feature overview](https://www.capcut.cn/) and [platform guide](https://www.capcut.cn/learning), plus this repository's verified capabilities. This is a feature and architecture comparison; no same-machine benchmark against JianYing has been performed.

| Dimension | JianYing Professional | **DirectCut `v3.1.0`** |
|---|---|---|
| **Primary focus** | Fast, approachable everyday video creation with a mature template and cross-device ecosystem | Local-first, programmable AI production, precision editing and auditable delivery |
| **Editing experience** | GUI-led workflow, rich templates, filters and music resources, with a low learning curve | Nine task pages with shared preflight and task center, plus deeper controls available when needed |
| **AI production** | AI generation, beautification, image enhancement, smart cutout, color adjustment and frame interpolation | Script-to-storyboard workflow, recurring asset consistency, Take review, timeline generation, music/MV production and QA repair loop |
| **Agent automation** | The reviewed official feature pages do not list an MCP control plane | 154 MCP tools over HTTP/stdio, draft sandboxes, per-desk permissions and atomic undo across editing and production |
| **Local control & privacy** | Desktop editing combined with online AI and platform services; data scope depends on the feature and account settings | Local editing works without bundled models; optional local engines and models expose dependencies, cost, permissions and data boundaries |
| **Openness & migration** | Commercial product with its own project and cross-device ecosystem | GPL/commercial dual licensing, open `.dcut` / `.room` / `.dstudio` compatibility, FCPXML/FCP7/EDL/ZIP export paths |
| **Performance evidence** | Requires a dedicated same-device test project before drawing speed conclusions | Existing [MCP benchmark](docs/测试/65-DirectCut-MCP调用延迟与吞吐优化验收报告.md) and [reverse-decode A/B](docs/测试/64-DirectCut-倒放GOP缓存提速与全栈回归验收报告.md) cover DirectCut itself |

**Choose JianYing** for rapid general-purpose editing and its template/cross-device ecosystem. **Choose DirectCut** for repeatable AI production, external-agent automation, local control and auditable engineering workflows.

See the [pending development requirements backlog](docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md) for tracked gaps, priorities and acceptance criteria.

---

<a id="tela-ai-production-en"></a>

## 🧠 Enable Local AI Production (External Tela Engine & Model Manager)

DirectCut `v3.1.0` separates **editing** from **heavy generative AI inference** by design:

- **Zero Bundled Tela Binary or Model Weights**: DirectCut installers and portable executables **do NOT bundle `tela.exe` (`BUSL-1.1`) or any generative model weights**. Out of the box, pure video editing, color grading, DirectWrite titles, audio mastering, and hardware export work immediately with zero extra setup—and **Edit-Only Mode** hides AI stages with **0 Tela probes** at startup.
- **Settings › AI Engine (Tela) — 4 Dedicated Tabs & First-Run 4-Step Wizard**:
  1. **Engine Configuration Tab**: Fetch GitHub `sfumato-ai/tela` Releases, install the recommended stable release (Catalog `2026.12.26.1` · recommended **`v0.6.1`**, minimum supported version **`v0.6.1`**; `cu128` / `cu134` + optional `tela_w4a4` DLL) with `SHA256SUMS.txt` verification, switch/rollback across multiple versions, or **adopt an existing local `tela.exe`** without copying files.
  2. **Models & Weights Tab (`v0.6.1` · Full Suite)**: Choose one-click recommended profiles—**Minimal (~47 GB)**, **Standard (Recommended, ~128 GB)**, or **Full (~204 GB)**—covering MiniMax H3 FL2VA/Ref2VA, FastH3 OmniRef, `pi-H3 1.5`, Viggle-Remake, **MiniMax H3-Image `4K`/`16MP` & Ostris 2D VAE**, **Ideogram 4.6 dev native Inpainting**, **6 new video & distilled engines (`anyflow2_ref2va`, `anyflow2_t2va`, `pika_h3_flex`, `lightx2v_turbo`, `singularity_v1_3`, `codec_opsd_ref2va`)**, **`TaoMate-RefVSR` 2× latent video upscaling**, RelayVSR 2×/4×, SeedVR2 3B/7B/7B-Sharp, and TAEH3 (~10 MB), plus **1,433-frame long-video sliding windows & `--step-cache`**. On **Blackwell (`sm_120`) GPUs**, DirectCut recommends compact **NVFP4** variants (INT8 / INT4 otherwise). **`minimax_h3_latent_upscaler_3d_conv_v1_bf16`** and custom LoRAs support **local file import** or custom URL registration.
  3. **Downloads & Storage Tab**: Pick primary writable + read-only extra model directories (`TELA_MODELS` / `COMFYUI_MODELS`), **adopt existing Tela or ComfyUI model folders** (zero re-download, background SHA-256 verification), switch seamlessly at any time between **Official GitHub / Hugging Face** and **mirror / custom endpoints**, configure HTTP proxy / HF Token / concurrency / speed limit, with **HTTP Range resume**, **disk-space preflight checks**, **LFS SHA-256 verification**, and unified **StatusBar Task Center** progress/cancel controls.
  4. **AI Providers Tab**: Review sanitized provider routing, capability presets, spending limits, local-first defaults, and budget circuit breakers without changing the shared Tela engine configuration.
- **First-Run 4-Step Wizard**: Entering an AI stage without Tela opens a centered 4-step wizard (*1. Tela Engine → 2. Storage Path → 3. Model Profile → 4. License Review & Start*) that downloads in the background while you keep editing.
- **MCP Safety Gate (`manage_engine`)**: AI agents can inspect engine/capability status or request downloads via `manage_engine`, but downloads exceeding **5 GB** (configurable) or requiring unaccepted upstream licenses (`BUSL-1.1` / model cards) always pause with `PENDING_USER_CONFIRMATION` and prompt explicit human approval in the desktop UI. When Tela is unconfigured, Tela-dependent MCP tools cleanly return `ENGINE_NOT_CONFIGURED`.

<br />

<div align="center">

<img src="docs/assets/tela-v0525-engine-center.jpg" alt="DirectCut Tela Model Library & Pre-Run Canvas Review Modal" width="100%" />

<sub><em>Left: Settings › AI Engine (Tela) Model Library (3 one-click profiles &amp; AI readiness matrix with sanitized paths; current catalog updated to <code>2026.12.26.1</code> / Tela <code>v0.6.1</code>). Right: Canvas <code>CanvasRunReviewModal</code> pre-run gate (<code>Run / Reuse / Blocked</code> summary, one-click auto-fix, and branch scope).</em></sub>

</div>

---

<a id="demo-en"></a>

## 🎬 Live AI Editing Demo

Watch an external AI agent connect to DirectCut over **Streamable HTTP MCP (`:47920/mcp`)**, animate Ghost Clips onto the multi-track timeline, configure transitions and circular PiP inside a `?draft=` sandbox, and apply **96 edits** in real time:

<div align="center">

<img src="docs/assets/demo-mcp-live.gif" alt="Live AI MCP Editing in DirectCut — Multi-agent animated Ghost Clips, transitions, PiP layout, and draft confirmation" width="96%" />

</div>

**What you can ask your AI agent to do out of the box:**

> *"Open Extras Casting Studio (`manage_extras_studio`), load the Night BBQ `2×6` built-in sample, patch cell `R1C1` losslessly (`4px` feather), crop 3 `Ref2VA` cards into the project, and dispatch them to Shot 1 without tripping the `M4` acting-pair guard."*

> *"Detect drum transients with `auto_edit(action='beat_onset_cut')` snapped to `24fps`, run `manage_delivery_pack(blind_review)`, stamp a vertical Chinese title plaque on `V2`, export both `_clean.mp4` and `_signed.mp4`, and generate `16:9`/`3:4`/`4:3` covers."*

> *"Create a 4-shot 9:16 short drama in Produce, render Draft takes via Tela, push winning takes onto V1/A1 with `studio_shots_to_timeline`, separate vocals with DirectML Spleeter, and verify `-14 LUFS` export via `verify_export_qa`."*

---

<a id="quickstart-en"></a>

## 🚀 Quick Start: Download & Connect Your AI (154 MCP Tools)

### 1. Download DirectCut `v3.1.0` (Windows x64)

No Python environment, manual FFmpeg install, or compiler needed—FFmpeg 9.1 (GNU LGPL v3.0 shared libraries), `wgpu_native.dll`, declarative WGSL FX/transition packages, `tela-catalog.json`, 44 offline CC0 audio assets (incl. 14 procedural comedy SFX), **9 built-in cases + 5 extras sample sheets**, and `directcut-cli.exe` are bundled out of the box (**zero Tela binary or model weights bundled**).

| Package | Best For | Download |
|---|---|---|
| **Windows x64 Installer (NSIS Setup)** | Everyday desktop use, Start Menu shortcut & `.room`/`.dcut`/`.dstudio` associations | [**`DirectCut-3.1.0-win-x64-setup.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) (`205.34 MiB`) |
| **Windows x64 Portable** | Zero-install single executable for USB drives or workstations | [**`DirectCut-3.1.0-win-x64-portable.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) (`185.14 MiB`) |
| **Checksums & Update Metadata** | Verifying download integrity (`SHA256SUMS.txt`, `latest.yml`, `appcast.xml`) | [**View Release Assets**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) |

> **Note on unsigned Windows builds:** DirectCut `v3.1.0` Windows installers are built in `--unsigned` mode. Verify the SHA-256 hash against `SHA256SUMS.txt`, then click **More info → Run anyway** if SmartScreen prompts. macOS and Linux CI workflows live in [ci-cross-platform.yml](.github/workflows/ci-cross-platform.yml).

### 2. Connect Your AI Agent in 30 Seconds (`:47920` Unified Endpoint)

DirectCut `v3.1.0` consolidates editing, AI video production, Extras Casting, Music Studio, and Industrial Delivery onto **one loopback port (`:47920`, retiring legacy `:47921`)** with DNS-rebinding (`403`) defense, transparent loopback session auto-renewal, and strict per-desk `?groups=` (`-32003 GROUP_SCOPE_DENIED`) enforcement. Run `pnpm setup:mcp` or use the in-app **BYOA / MCP Setup** modal to configure **Claude Code, Codex CLI, Claude Desktop, Cursor, Antigravity, Windsurf, DeepSeek DSH, WorkBuddy, OpenCode, Gemini CLI, Kimi Code, or Qwen** (legacy `directstudio:47921` configs are auto-detected and migrated).

**Option A — Streamable HTTP MCP (Full 154 Tools or Group-Filtered)**

```json
{
  "mcpServers": {
    "directcut": {
      "url": "http://127.0.0.1:47920/mcp?groups=all"
    }
  }
}
```

<sub>Tip: Omit `?groups=all` to expose the lean default **107-tool** NLE set (`edit,media,export,system`). Add **`&compact=1`** (e.g., `/mcp?groups=all&compact=1`) to shrink `tools/list` JSON from **`251.5 KB` to `105.3 KB`** (**-58.1%** tokens). When a crew desk binds `?groups=studio`, out-of-scope calls are rejected with `-32003 GROUP_SCOPE_DENIED`; full-scope endpoints accept all **154** canonical tools plus 14 v2.x aliases.</sub>

**Option B — Headless Stdio Bridge (`directcut-cli --mcp`)**

```json
{
  "mcpServers": {
    "directcut": {
      "command": "directcut-cli.exe",
      "args": ["--mcp", "--groups=all", "--from", "cursor"]
    }
  }
}
```

---

<a id="capabilities-en"></a>

## 🎨 Capabilities & Visual Showcase

<div align="center">

<img src="docs/assets/extras-casting-v29-showcase.jpg" alt="DirectCut v2.9.0 Extras Casting Studio (#147) & 9 Built-in Cases — 1x6+1x6 sitcom acting sheet with M4 guard, light 1280x800 Night BBQ 2x6 lossless cell patcher, and case8 timeline" width="100%" />

<sub><em><strong>NEW in <code>v2.9.0</code> · Extras Casting Studio (<code>Assets → Extras</code> · <code>#147</code>) &amp; 9 Built-in Cases:</strong> Top: Dark-mode <code>1×6+1×6</code> sitcom acting sheet with auto-activated <code>M4</code> safety guard &amp; 28 vertical presets · Bottom-left: Light <code>1280×800</code> Night BBQ <code>2×6</code> lifelike sheet with zero overflow &amp; prefilled lossless feathered single-cell patcher (<code>PSNR=∞</code> on 11 untouched cells) · Bottom-right: Built-in <code>case8</code> 6-scene lifelike extras montage loaded on a <code>1920×1080 24fps</code> timeline with markers &amp; captions.</em></sub>

<br /><br />

<img src="docs/assets/music-studio-v28-showcase.jpg" alt="DirectCut Dedicated Music Production Studio — Centered serif songbook canvas, floating composer & chord popover, spinning vinyl player, and 560px slide-over 6-stem mixer / ABC synth / MV drawer" width="100%" />

<sub><em><strong>Dedicated Music Production Studio (<code>Ctrl+7</code> · Zero Tela Gate):</strong> Top: Centered Source Han Serif songbook canvas with inline AI lyric polish, rhyme cues, collapsible songbook drafts, floating glass generate dock &amp; sculptural spinning vinyl waveform player · Bottom-left: Upward composer popover (AI one-line full song, 8 style presets, 8 classic chord progressions with Web Audio audition, 5-tier local engines) · Bottom-right: 560px frosted slide-over post drawer (6-stem M/S mixer, ABC soft-synth preview, Qwen3+VAD karaoke alignment &amp; 6-step MV pipeline).</em></sub>

<br /><br />

<img src="docs/assets/canvas-v25-showcase.jpg" alt="DirectCut Streaming Canvas v2.5 — Multi-page tabs, aspect-adaptive video cards, Take carousel, A/B branches, semantic glowing edges, and floating NodeParamDock" width="100%" />

<sub><em><strong>Streaming Canvas <code>v2.5</code> (③ Compose):</strong> Zero-bloat RAF 60Hz pan/zoom, multi-page tabs (<code>CanvasPagesBar</code>), aspect-adaptive <code>16:9</code>/<code>9:16</code> media cards, inline <code>&lt; 2/2 &gt;</code> Take carousel &amp; frame-grab-to-<code>i2va</code> continuation, <code>A/B</code> branches, semantic glowing edges, floating <code>NodeParamDock</code> (<code>@</code> mention chips + <code>×</code> remove + <code>+ Style</code> 9 cinema presets), atomic <code>Undo/Redo</code>, and <code>Auto / Mouse / Pad</code> input modes.</em></sub>

<br /><br />

<img src="docs/assets/six-stage-studio-grid.jpg" alt="DirectCut Unified Workbench Grid — Start Templates, Produce Storyboard & Multi-Take, Edit Lineage New Version Badge, Deliver Dual-Column Master Export" width="100%" />

<sub><em><strong>Historical six-stage interface (current navigation has nine task pages; Produce is a Compose submode):</strong> Top-left ① Start (26 AI templates + 9 built-in cases + drama adapt) · Top-right ④ Produce (3-card refs + H3 CFG=1.0 lint + multi-take <code>A/B</code> frame-locked compare) · Bottom-left ⑤ Edit (in-process <code>studio_shots_to_timeline</code> + orange <strong>New Version</strong> badge preserving trim In/Out + dual-color captions) · Bottom-right ⑥ Deliver (dual-column export + industrial delivery pack + localization + green preflight checklist).</em></sub>

<br /><br />

<img src="docs/assets/features-showcase.jpg" alt="DirectCut Features — Multi-agent Ghost Clips, Live GPU Visual Gallery, Multi-layer PiP & Captions, 9:16 Auto-Reframe" width="100%" />

<sub><em>Clockwise from top-left: Multi-agent Ghost Clips timeline orchestration · Embedded GPU Visual Gallery · 9:16 Auto-Reframe &amp; Safe Zones · Multi-layer PiP &amp; dynamic overlay.</em></sub>

<br /><br />

<img src="docs/assets/directml-fx-transitions-grid.jpg" alt="DirectCut DirectML SlimSAM Matting, Declarative WGSL FX & Dual-Texture Transition Packs, Vector Gradient Shapes & DirectWrite 15-Language Typography" width="100%" />

<sub><em>Top-left: DirectML SlimSAM-77 interactive matting + declarative CRT WGSL FX pack · Top-right: ZNCC cross-frame tracking + 4 dual-texture transition packs &amp; handle guard · Bottom-left: Gradient-stroked stars &amp; arrows · Bottom-right: DirectWrite color emoji &amp; RTL Arabic/Hindi/Thai/CJK 15-language typography.</em></sub>

<br /><br />

<img src="docs/assets/text-animations-12-grid.jpg" alt="DirectCut 12 Pro Text Animations — Mask Reveal, Blur Reveal, Tracking Expand, Bounce Drop, Rapid Zoom, Highlight Underline, Char Stagger, Wave Motion, Outline Fill, Cross Slide, Slice Split, Width Morph" width="100%" />

<sub><em>Native C++20 1080p60 render of all 12 built-in pro text animations across 4 categories (Entrance, Impact, Stylish, Transition).</em></sub>

<br /><br />

<img src="docs/assets/portrait-matte-showcase.jpg" alt="DirectCut AI Portrait Matte & Text Behind Person Showcase" width="100%" />

<sub><em>Green-screen-free 2K real-world test: one-click <code>text_behind</code> sandwiching, <code>cutout</code> background swap via on-demand MODNet ONNX, and zero-dependency C++20 guided-filter fallback comparison.</em></sub>

</div>

<table>
<tr>
<td width="50%" valign="top">

### 🎬 9-Stage AI Production, Extras Casting & Music Studio
- **Extras Casting Studio (`mode-extras` · `#147`)**: 28 vertical presets (drama 8 / commercial 8 / lifelike 12), 16MP `2×6`/`1×6+1×6` compiler with toxic-skin auto-sanitizer, pure Node `zlib` lossless PNG crop & `4px` feathered cell patch (`PSNR=∞` across 11 untouched cells), `M4` acting guard & 5 built-in sample sheets
- **Streaming Canvas `v2.5`, 2D Blocking & 26 Templates**: Bidirectional DAG, `NodeParamDock`, `< Take m/n >` carousel, frame-grab-to-`i2va`, 2D top-down blocking (12 coverage presets), Sculta `.glb`, Overnight Batch Hunt, Website Sizzle (`#141`), Series Bible (`#137`), Multi-Agent Crew & single-GPU mutex
- **Dedicated Music (`Ctrl+7`) & Local Voice Studio**: Centered serif songbook, AI songwriting/rhyme polish, 8 classic chord progressions with Web Audio audition, 6-stem M/S mixer, ABC soft-synth, local VoxCPM2 48kHz / IndexTTS 2.5 voiceprint workers & `build_mv_pipeline` (`#142–145`)

</td>
<td width="50%" valign="top">

### 🎞️ 4K60 NLE, Drum-Lock Beat Cuts & OFL Typography
- **Frame-Exact Magnetic Multi-Timeline & `#27 beat_onset_cut`**: Frame-grid quantization, magnetic ripple, **`beat_onset_cut` drum-stem/BGM onset detection (`0.000f` snap error)**, in-place timeline generative editing (`#140`), `merge_clips`, multi-timeline sequences, 8 GPU blend modes, 6-shape boolean SDF masks, ChromaKey V2, LK+RANSAC stabilization & 960p All-Intra proxies
- **112+ Real-Time WGSL Catalog & 12 Hot-Loadable Packages**: 44 post FX (incl. Lifelike Optical WGSL pack), 32 GPU transitions, 36 film looks, 28 clip motions & declarative `effect.toml + effect.wgsl` packs
- **OFL Source Han SC Font Manager (`#146`) & DirectWrite**: 15 built-in SIL OFL fonts with Range resume, color emoji, 15 languages (RTL BiDi), 12 pro text animations, 32 caption packs (incl. zero-jump `color_only` & `us_shorts_static`), `18×32` face-avoidance & 3-stage multicam sync

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🧠 DirectML Neural AI, Qwen3+VAD Align & 5D Forensic QA
- **DirectML GPU ONNX Runtime**: Hardware-accelerated **SlimSAM-77** interactive point matting + ZNCC tracking, **Spleeter 2-stems FP16** separation, **Kokoro 82M** TTS, **Chatterbox Turbo / Pocket** cloning, **`sherpa-onnx` SenseVoice** ASR, **Silero-VAD**, **MODNet** portrait matte & **Qwen3-ForcedAligner 0.6B** word-level sync
- **Declarative `timeline.md` & Word-Level Transcript Edit**: Content-hashed Markdown structural cuts (`script_edit`) and filler/silence removal (`transcript_edit`) synced across V/A tracks
- **5D Forensic Visual QA & Unified Health Check**: `forensic_qa_repair` (YuNet lip-sync check), `verify_export_qa` (`repair_patches`), `view_contact_sheet` (`review_36`/`review_108`) & joint DC 7-dim + Studio 5-dim **Project Health Check**

</td>
<td width="50%" valign="top">

### 📦 Industrial Delivery Pack (`#148`), Audio & Safety Guardrails
- **Industrial Delivery Pack (`Ctrl+6` · `#148 manage_delivery_pack`)**: `blind_review` zero-context anti-slop gate, native DirectWrite transparent RGBA8 vertical Chinese title plaque + red seal, one-click `_clean.mp4` + `_signed.mp4` + `.room` + `.dcut` dual export, face-avoidant `viral_gradient` covers, `1440×1440` bilingual flashcards (`generate_flashcard`) & 4-platform drafts
- **Master Export & `miniaudio` Clock**: NVENC H.264/HEVC, **AV1 8/10-bit**, 10-bit **HLG/PQ HDR**, **ProRes 422 HQ/4444**, FCPXML 1.10, **ITU-R BS.1770-4** (`-14 LUFS`, `<= -1.3 dBTP`), 44 CC0 audio assets (incl. 14 comedy SFX + `place_batch` + `bgm_duck_db` auto-ducking) & 3-in-1 video scopes
- **Safety First**: Isolated `?draft=` sandbox, atomic `batch_edit` rollback across both engines, 200-step undo, HTTP `403` DNS Rebinding & SSRF 3xx defenses, and 12 formally specified invariants

</td>
</tr>
</table>

<a id="mcp-135-en"></a>
<a id="mcp-152-en"></a>
<a id="mcp-154-en"></a>

<details>
<summary><b>🧰 Complete List of All 154 Unified MCP Tools (5 Groups · 9 Resources · 14 v2.x Aliases)</b></summary>

| Group | Count | Canonical Tools (`schemas/mcp-tools.ssot.json` · `v3.1.0`) |
|---|---:|---|
| **`edit`** | 62 | `get_transcript`, `add_clip`, `add_title`, `move_clip`, `trim_clip`, `set_speed`, `set_speed_ramp`, `set_captions`, `split_clip`, `delete_clips`, `set_grade`, `list_looks`, `set_audio`, `set_transition`, `add_track`, `auto_edit`, `set_marker`, `delete_markers`, `set_in_out`, `set_effects`, `set_transform`, `set_title_style`, `freeze_frame`, `reverse_clip`, `detach_audio`, `duplicate_clip`, `set_track`, `add_solid`, `set_solid_color`, `delete_track`, `close_gaps`, `get_histogram`, `measure_loudness`, `draft_session`, `remove_silences`, `get_scopes`, `import_export_captions`, `copy_attributes`, `transcribe_media`, `magic_director`, `quick_timeline_ops`, `script_edit`, `transcript_edit`, `set_fx_stack`, `manage_keyframes`, `apply_layout_and_reframe`, `track_and_safe_zones`, `multicam_edit`, `ffmpeg_filter`, `manage_shape`, `set_clip_motion`, `manage_transition_clip`, `sound_library`, `merge_clips`, `manage_masks`, `enhance_and_stabilize`, `separate_vocals`, `generate_speech`, `record_voiceover`, `interactive_matte`, `manage_fx_packages`, `apply_timeline_blueprint` |
| **`studio`** | 47 | `get_studio_state`, `list_assets`, `import_asset`, `generate_asset_image`, `bake_refmod`, `update_asset`, `delete_asset`, `list_shots`, `add_shot`, `update_shot`, `reorder_shots`, `delete_shots`, `bind_shot_refs`, `set_shot_prompt`, `manage_takes`, `render_shot_draft`, `refine_shot`, `upscale_media`, `batch_render_shots`, `get_job_queue`, `cancel_job`, `wait_for_jobs`, `lint_h3_prompt`, `compare_takes`, `get_canvas_graph`, `mutate_canvas_graph`, `build_drama_workflow`, `apply_lip_sync`, `manage_templates`, `manage_stage3d`, `adapt_short_drama`, `manage_interactive_story`, `manage_sculta_3d`, `studio_shots_to_timeline`, `manage_providers`, `manage_series_bible`, `timeline_generative_edit`, `build_website_sizzle`, `manage_music_studio`, `manage_voice_studio`, `build_mv_pipeline`, `forensic_qa_repair`, `manage_extras_studio`, `manage_consistency_lock`, `manage_canvas_documents`, `stitch_rough_cut`, `manage_history_film` |
| **`media`** | 13 | `list_media`, `import_media`, `download_media`, `analyze_media`, `look_at_media`, `note_media`, `search_media`, `load_demo_media`, `remove_media`, `organize_media`, `relink_media`, `manage_proxies`, `align_script_to_audio` |
| **`export`** | 8 | `get_frame`, `export`, `export_status`, `verify_export_qa`, `view_contact_sheet`, `manage_localization`, `list_recent_projects`, `manage_delivery_pack` |
| **`system`** | 24 | `get_project`, `set_sequence`, `playback`, `history`, `save_project`, `new_project`, `open_project`, `set_ui_state`, `get_workspace_state`, `batch_edit`, `project_health_check`, `case_library`, `model_manager`, `manage_tabs`, `get_telemetry`, `manage_shortcuts`, `app_updater`, `manage_versions`, `manage_timelines`, `manage_tela_workers`, `manage_engine`, `manage_agent_crew`, `manage_director_notes`, `manage_fonts` |

- **9 MCP Resources** (`directcut://` canonical + 7 `directstudio://` read-only compatibility URIs): `directcut://skills/director`, `directcut://skills/short-drama`, `directcut://skills/motion2va`, `directcut://skills/upscaler`, `directcut://skills/drama-byoa`, `directcut://skills/editor`, `directcut://project/current/state`, `directcut://project/current/canvas`, `directcut://tools/groups`.
- **14 v2.x Compatibility Aliases** (still available in `v3.1.0` with `_deprecation` hints, scheduled for removal in `v4.0.0`): `batch_studio_ops→batch_edit`, `set_studio_ui→set_ui_state`, `new_studio_project→new_project`, `open_studio_project→open_project`, `open_in_directcut→open_project`, `save_studio_project→save_project`, `export_rough_cut→export`, `export_to_directcut→export`, `verify_media_qa→verify_export_qa`, `get_shot_contact_sheet→view_contact_sheet`, `inspect_asset_frame→look_at_media`, `manage_subtitles→import_export_captions`, `synthesize_voiceover→generate_speech`, `get_hardware_and_tela_status→manage_engine`.

</details>

---

## 🏗️ Unified Single-Process Architecture

```mermaid
flowchart LR
    Agent["AI Agents (Claude / Codex / Cursor / Antigravity / BYOA)"] <-->|"Streamable HTTP :47920/mcp (?groups= & ?compact=1) or --mcp"| MCP["154-Tool SSOT MCP (5 Groups · 9 Resources · 14 Aliases) + ?draft="]
    MCP <-->|"Single Node-API v8 (directcut_core.node)"| Desktop["Electron 42 + React 19 · 9-Stage Shell (Video + Music + Extras + Canvas v2.5)"]
    MCP --> Core["C++20 Core Engine (.dcut v2 / .room / .dstudio · Blueprint · Drum-Lock Cut · Delivery Pack)"]
    MCP -.->|"Lazy-Loaded on AI Stage"| Studio["C++20 Studio Engine (DAG · 3-Card · Extras · Series Bible · Multi-Agent)"]
    Studio -.->|"Isolated External Processes (User-Downloaded)"| Tela["Tela v0.6.1+ & Local Audio (H3 / AnyFlow2 / YuE2 / VoxCPM2 / IndexTTS 2.5)"]
    Core --> GPU["wgpu-native WGSL GPU (8 Blends · 112+ FX · 12 Declarative Packs · DirectWrite)"]
    Core --> Media["FFmpeg 9.1 LGPL v3.0 (D3D11VA / NVENC / AV1 / ProRes / libavfilter / libass)"]
    Core --> Audio["miniaudio Master Clock (WASAPI / BS.1770-4 / 44 CC0 Assets + Auto-Ducking)"]
    Core --> AI["DirectML ONNX & Qwen3/sherpa-onnx (SlimSAM / Spleeter / Kokoro / SenseVoice / MODNet)"]
```

---

<a id="benchmarks-en"></a>

## 📊 Verified `v3.1.0` Benchmarks & Full-Stack Quality Gates

Measured on Windows 11 x64 (`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / DirectML / NVENC]`):

| # | Gate / Benchmark | Command | Verified `v3.1.0` Result | Status |
|---:|---|---|---|---|
| 1 | **SSOT Schema Codegen** | `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **`154/154`** synced (`v3.1.0`, `sha256=ede4ce911d66`, `ssot_full_driven=true`, max tool `7,981 B` `[manage_music_studio]`) | **PASS** |
| 2 | **i18n, TestID & File-Size Gates** | `check-studio-i18n.mjs`, `check-testid-conflicts.mjs`, `check-file-size.mjs` | `91` Studio files: **`0/0`** · `223` files / `1,622` testids: **`0` conflicts** · `620` files: **`0` oversized / `0` regressions** | **PASS** |
| 3 | **C++20 Native & Format-Check** | `pnpm selftest`, `pnpm studio:selftest`, `pnpm format-check` | **`517/517`** (`SELFTEST OK`) + **`95/95`** (`STUDIO SELFTEST OK`) + `FORMAT_CHECK OK` (`MAE=0.3093`, 10-bit HLG/PQ) | **PASS** |
| 4 | **Desktop Unit Tests & Build** | `pnpm test:unit && pnpm typecheck && pnpm build` | **`400/400`** passed · **0 TS errors** · `electron-vite build` PASS | **PASS** |
| 5 | **Stdio MCP Protocol Probe** | `pnpm mcp:check` | **`154 tools, 5 groups, 9 resources, 14 aliases`** (`?compact=1` **`251.5 KB → 105.3 KB`, `-58.1%`**) | **PASS** |
| 6 | **Live HTTP MCP E2E (154/154)** | `pnpm test:mcp` | **`160/160`** passed (`46.92s`), incl. `DC-F33..F44` & mandatory **`called=154/154 missing=none`** | **PASS** |
| 7 | **Click-Level CDP UI** | `pnpm test:ui` | **`71/71`** checks in `410.50s`, `exceptions=0, consoleErrors=0` | **PASS** |
| 8 | **4K GPU, Reverse Decode & MCP Hot Paths** | `pnpm bench` & `pnpm bench:mcp -- --iterations 256` | 4K60+ targets MET; 4K reverse-decode A/B **`23.10 → 31.26 fps` (+35.3%)**; `list_media` **`10.567 → 2.273 ms`**; workspace 16-way **`471.05 → 940.60 calls/s`** | **PASS** |
| 9 | **Packaging & Zero-Bundled Audit** | `pnpm release:dry-run` & installer verify | **`DRY-RUN OK (v3.1.0)`**, `445` staged files, **`forbidden=0`** (5-way version parity + zero Tela binary / model weights) | **PASS** |

---

<details>
<summary><b>🛠️ Build from Source & Package (Windows 10/11)</b></summary>

### Prerequisites
- Windows 10/11 x64 with Visual Studio 2022+ (MSVC C++20) & CMake 3.24+
- Node.js 22+ & `pnpm` 10+

```powershell
# 1. Fetch native dependencies (wgpu-native, FFmpeg 9.1 LGPL, miniaudio, nlohmann/json)
pwsh -File scripts/fetch-deps.ps1

# 2. Install JS dependencies & build native CLI + unified Node-API addon (serial build)
pnpm install
pnpm build:native
pnpm build:addon

# 3. Verify full v3.1.0 quality gates
node scripts/codegen-mcp-schema.mjs --check --strict-cpp
node scripts/check-studio-i18n.mjs
node scripts/check-testid-conflicts.mjs
pnpm selftest
pnpm test:unit && pnpm typecheck && pnpm build
pnpm mcp:check
pnpm release:dry-run
pnpm test:mcp:full
pnpm test:ui

# 4. Launch desktop app or package Windows NSIS + Portable installers into ./dist/
.\start-directcut.bat
# or:
pnpm dev
pnpm dist:win
```

</details>

---

<a id="faq-en"></a>

## ❓ FAQ

<details>
<summary><b>1. Are my `.room`, `.dcut`, and legacy DirectStudio `.dstudio` projects compatible?</b></summary>
Yes. DirectCut `v3.1.0` continues to use the **unified single-file `.dcut` v2 container** (introduced in `v2.0.0`, storing both editing `project` and AI production `studio` in one file), while maintaining 100% lossless compatibility with standard `.room` and legacy `.dstudio`/`.dstudio.zip` projects. Lineage fields (`studioShotId`, `studioTakeId`, `studioProjectPath`) are stored sparsely when unused; opening a legacy `.dstudio` containing hardcoded local drive paths offers to adopt local engine settings and automatically strips drive paths when saved.
</details>

<details>
<summary><b>2. Do I have to install Tela or download 47–204 GB of models just to edit video?</b></summary>
No. DirectCut installers ship zero Tela binaries and zero model weights. All 4K60 timeline editing, color grading, WGSL FX, DirectWrite typography, audio mastering, **built-in 9 community cases & 5 extras sample sheets**, and hardware export work immediately without Tela. You can also turn on **Edit-Only Mode** in Settings (or launch with `DIRECTCUT_EDIT_ONLY=1`) to hide AI production stages completely with zero Tela detection.
</details>

<details>
<summary><b>3. What happens if an AI agent tries to download large models or make destructive timeline edits?</b></summary>
For model/engine management, `manage_engine` enforces a **5 GB** threshold and upstream license gate (`PENDING_USER_CONFIRMATION`)—agents can never accept licenses silently. For timeline edits, DirectCut provides isolated `?draft=` sandboxes with Ghost Clip previews, strict per-desk `?groups=` (`-32003`) scoping, atomic `batch_edit` rollback across both engines, named version snapshots (`manage_versions`), and a 200-step undo/redo stack.
</details>

<details>
<summary><b>4. Why does Windows show a SmartScreen warning on the `v3.1.0` installer?</b></summary>
DirectCut `v3.1.0` Windows installers are built cleanly in `--unsigned` mode without an Authenticode EV certificate. Every release ships with `SHA256SUMS.txt`, `latest.yml`, and `appcast.xml` so you can verify exact binary checksums before clicking **More info → Run anyway**.
</details>

<details>
<summary><b>5. How are DirectCut, FFmpeg, Tela, and AI models licensed?</b></summary>
DirectCut is dual-licensed under **GNU GPL v3.0 or later** ([LICENSE](LICENSE)) and an optional **Commercial License** ([COMMERCIAL_LICENSE.md](COMMERCIAL_LICENSE.md) · [CLA.md](CLA.md) · [TRADEMARKS.md](TRADEMARKS.md)). Creator-exported videos/images/audio and external AI agents connected over out-of-process MCP HTTP/stdio are **never** subject to GPL copyleft. FFmpeg 9.1 is dynamically linked using pure **GNU LGPL v3.0** shared libraries outside `app.asar`. External **Tela** (`BUSL-1.1`) and all Hugging Face AI models are **never bundled or redistributed** by DirectCut; users download them directly from upstream after reviewing each license ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
</details>

---

<a id="star-history-en"></a>

## ⭐ Star History

<div align="center">
<a href="https://star-history.com/#superfang-119/DirectCut&amp;Date">
  <img src="https://api.star-history.com/svg?repos=superfang-119/DirectCut&amp;type=Date" alt="DirectCut GitHub star history chart" width="96%" />
</a>
</div>

---

## 📄 Author, License, Documentation & Credits

- **Author & Copyright Holder**: **方知微 (Fang Zhiwei)** ([`@superfang119`](https://github.com/superfang119))
- **License & Governance**: **GPL-3.0-or-later OR Commercial** — see [LICENSE](LICENSE), [COMMERCIAL_LICENSE.md](COMMERCIAL_LICENSE.md), [CLA.md](CLA.md), [TRADEMARKS.md](TRADEMARKS.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [CONTRIBUTING.md](CONTRIBUTING.md).
- **Documentation (English · 简体中文 · 日本語 · 한국어)**: Browse **272** categorized engineering specs, benchmarks, and reports in [docs/i18n/en/INDEX.md](docs/i18n/en/INDEX.md) and [docs/INDEX.md](docs/INDEX.md) — latest highlights include **[v3.1.0 Batch-Editing & Bilingual Workflow Acceptance #107 (ZH)](docs/测试/107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md)**, **[v3.1.0 Wave 4 Six High-Value Production Upgrades Acceptance #108 (ZH)](docs/测试/108-DirectCut-v3.1.0-Wave4-六项高价值实战改进验收报告.md)**, **[v3.0.0 Nine-Page Creation Workbench Summary #39 (ZH)](docs/总结/39-DirectCut-v3.0.0-九页面创作工作台与全栈互通升级总结.md)**, **[v2.10.0 Director UX Parity & Multi-Agent Architecture (ZH)](docs/模块设计/31-DirectCut-v2.9.0-方案A对标Orca导演交互代差清零架构设计.md)**, **[Extras Casting Studio Architecture (ZH)](docs/模块设计/29-DirectCut-群众演员工坊专项页面与147工具MCP架构设计.md)**, **[Built-in 9 Cases & Samples Index](samples/INDEX.md)**, **[`directcut-editor` Skill](skills/directcut-editor/SKILL.md)**, and **[`directstudio-director` Skill](skills/directstudio-director/SKILL.md)**.
- **Inspiration**: Built with gratitude toward [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT) for pioneering the `.room` open editing paradigm.

<div align="center">

<br />

**If DirectCut v3.1.0 unifies your local AI video, Multi-Agent crew, music, extras casting, and 4K60 editing workflow, consider giving the repo a ⭐ Star!**

[![Download v3.1.0](https://img.shields.io/badge/Get%20DirectCut%20v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![简体中文首页](https://img.shields.io/badge/阅读-简体中文说明-10b981?style=for-the-badge)](README.zh-CN.md)
[![日本語 README](https://img.shields.io/badge/読む-日本語版%20README-8b5cf6?style=for-the-badge)](README.ja.md)
[![한국어 README](https://img.shields.io/badge/읽기-한국어%20README-ec4899?style=for-the-badge)](README.ko.md)

</div>
