// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace directcut {

struct ComedySfxSpec {
    std::string id;
    std::string name_en;
    std::string name_zh;
    std::string category; // "comedy_sfx"
    double duration_sec = 0.5;
    std::vector<std::string> tags;
};

/// Returns all 14 built-in CC0 procedural cartoon/comedy SFX specifications (48kHz stereo PCM16).
const std::vector<ComedySfxSpec>& list_comedy_sfx_specs();

/// Finds a built-in comedy SFX specification by id (nullptr if not found).
const ComedySfxSpec* find_comedy_sfx_spec(const std::string& id);

/// Generates stereo 48kHz interleaved float PCM samples for a built-in comedy SFX id.
bool synthesize_comedy_sfx_pcm48k(const std::string& id, std::vector<float>& out_stereo_pcm);

/// Materializes (or reuses cached) 48kHz stereo PCM16 WAV file under `cache_dir` and returns its UTF-8 path.
bool ensure_comedy_sfx_wav_file(
    const std::string& id,
    const std::string& cache_dir,
    std::string& out_wav_path,
    std::string& error_out
);

} // namespace directcut
