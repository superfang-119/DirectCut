# Contributing to OpenEditroom

Thank you for your interest in contributing to **OpenEditroom**!

## Core Engineering Principles

1. **KISS & Single Source of Truth**: Preview, scrub synthesis, export, and headless `--selftest` must share the exact same C++20 core model, WGSL shaders, and DSP math.
2. **Zero-Copy Hot Paths**: Never push raw 4K video pixels or 60Hz meters/playhead updates through JSON IPC. Use `sharedTexture` / `SharedArrayBuffer`.
3. **Permissive Licensing Only**: Every dependency bundled or downloaded by OpenEditroom must be compatible with our MIT repository (MIT / BSD / Apache-2.0, or dynamically linked LGPL 2.1+ for FFmpeg). Do **not** introduce GPL-only or non-commercial research-only model weights.
4. **Self-Testing Gate**: Every non-trivial change to `native/core`, `native/gpu`, or `native/audio` must add or update assertions in `openeditroom-cli --selftest` and pass locally before opening a PR.

## Workflow

1. Fork the repository and create a feature branch (`feat/...` or `fix/...`).
2. Keep documentation indexes under `docs/` updated whenever you complete or add milestones.
3. Run verification before committing:
   ```powershell
   cmake --build native/build --config Release
   .\native\build\cli\Release\openeditroom-cli.exe --selftest
   pnpm --filter @openeditroom/desktop typecheck
   pnpm --filter @openeditroom/desktop build
   ```
4. Submit a Pull Request with a clear summary of changes and test evidence.
