// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/media_engine.hpp"
#include "directcut/safe_zone_overlay.hpp"

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace directcut {

struct ExportQaV31Options {
    double max_opening_silence_ms = 0.0; // > 0 emits OPENING_SILENCE_EXCESSIVE when exceeded
    bool check_tail_clip = true;
    bool check_caption_bounds = true;
    bool include_caption_midpoint_sheet = false;
    std::string caption_midpoint_sheet_path;
    std::vector<double> caption_midpoints;
    /// v3.1.0 Wave 4 DC-F39 mobile UI safe-zone overlay for midpoint QA sheet ("none" | "youtube_shorts" | "douyin")
    SafeZoneOverlayKind safe_zone_overlay = SafeZoneOverlayKind::None;
    /// v3.1.0 Wave 4 DC-F39 optional SRT vs reference script word-by-word audit
    std::string srt_path;
    std::string reference_script;
    std::string fallback_caption_text;
    /// Optional PNG encoder callback (avoids media->ai link cycle; injected by MCP layer).
    std::function<std::vector<uint8_t>(const uint8_t*, uint32_t, uint32_t)> png_encoder;
};

struct ExportQaV31Result {
    double opening_silence_ms = 0.0;
    bool opening_silence_measured = false;
    bool opening_silence_exceeded = false;

    bool tail_clip_checked = false;
    bool tail_clipped = false;
    double tail_end_dbfs = -96.0;
    double tail_prev_dbfs = -96.0;

    bool caption_bounds_checked = false;
    int caption_margin_clip_frames = 0;
    int caption_unexpected_wrap_frames = 0;
    int caption_max_detected_bands = 0;

    bool midpoint_sheet_written = false;
    std::string midpoint_sheet_path;
    uint32_t midpoint_sheet_width = 0;
    uint32_t midpoint_sheet_height = 0;
    std::vector<double> midpoint_sheet_times;
    std::string safe_zone_overlay = "none";

    SrtScriptAuditResult srt_audit;
};

/// Runs v3.1.0 DC-F38 acoustic head/tail redlines, caption pixel bounds/wrap audit,
/// and optional 8-frame (4x2) caption-midpoint QA contact sheet PNG generation.
ExportQaV31Result run_export_qa_v31_extensions(
    const ExportQaOptions& base_opts,
    const ExportQaV31Options& ext_opts,
    ExportQaReport& report
);

} // namespace directcut
