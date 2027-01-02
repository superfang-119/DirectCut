// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace directcut {

enum class SafeZoneOverlayKind {
    None = 0,
    YouTubeShorts,
    Douyin,
};

SafeZoneOverlayKind parse_safe_zone_overlay(const std::string& raw);
std::string safe_zone_overlay_name(SafeZoneOverlayKind kind);

/// Draws translucent 3-color mobile UI exclusion overlays (top blue, right red, bottom orange)
/// directly onto an RGBA tile sub-rectangle [ox, oy, tile_w, tile_h] inside a canvas [canvas_w, canvas_h].
/// For landscape tiles (tile_w >= tile_h), draws subtle 5%/10% broadcast title/action safe borders instead.
void draw_safe_zone_overlay_rgba(
    std::vector<uint8_t>& canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t ox,
    uint32_t oy,
    uint32_t tile_w,
    uint32_t tile_h,
    SafeZoneOverlayKind kind
);

struct SrtScriptAuditResult {
    bool checked = false;
    bool passed = true;
    int reference_word_count = 0;
    int srt_word_count = 0;
    int matched_words = 0;
    double match_ratio = 1.0;
    std::vector<std::string> missing_words; // Words in reference_script absent from SRT
    std::vector<std::string> extra_words;   // Words in SRT absent from reference_script
    std::string source_used;                // "srt_file" | "project_captions"
    std::string error;
};

/// Parses plain text from an .srt file (stripping indices, timestamps, and HTML/ASS tags).
std::string extract_plain_text_from_srt_file(const std::string& srt_path, std::string* out_error = nullptr);

/// Performs normalized word-level LCS audit comparing reference_script against srt_text.
SrtScriptAuditResult audit_srt_against_script(
    const std::string& reference_script,
    const std::string& srt_text,
    const std::string& source_label = "srt_file"
);

} // namespace directcut
