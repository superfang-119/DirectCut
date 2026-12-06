#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "openeditroom/types.hpp"

namespace openeditroom {

/// Zero-copy cached title rasterizer returning an immutable shared_ptr (128MB LRU budget).
std::shared_ptr<const std::vector<uint8_t>> render_text_layer_rgba_shared(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

/// Renders a TextStyle title into a full-canvas straight-alpha RGBA8 buffer (out_width x out_height).
/// Uses native Windows GDI+ (full CJK/Unicode anti-aliased vector glyphs + rounded outline + soft shadow)
/// with an internal byte-bounded LRU cache so static titles hit cache in <0.02ms during 60fps playback.
std::vector<uint8_t> render_text_layer_rgba(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

/// Resolves active caption text at timeline `time_sec` from CaptionTrack overrides or sidecar .srt/.vtt
/// belonging to active clips at `time_sec`. Returns empty string if no caption is active.
std::string resolve_caption_text_at(const Project& project, double time_sec);

/// Zero-copy cached caption rasterizer returning an immutable shared_ptr (128MB LRU budget).
std::shared_ptr<const std::vector<uint8_t>> render_caption_layer_rgba_shared(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

/// Renders an active CaptionTrack line at the bottom of the frame using broadcast styling.
std::vector<uint8_t> render_caption_layer_rgba(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

/// Standard subtitle cue used for SRT / WebVTT bidirectional import & export.
struct SubtitleCue {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

/// Parses standard SRT (comma decimals) and WebVTT (dot decimals, WEBVTT header, UTF-8 BOM) subtitle text.
std::vector<SubtitleCue> parse_subtitle_text(const std::string& content);

/// Serializes project captions into standard SubRip (.srt) format, optionally applying project.caption_fixes.
std::string serialize_captions_srt(const Project& project, bool apply_fixes = true);

/// Serializes project captions into standard WebVTT (.vtt) format, optionally applying project.caption_fixes.
std::string serialize_captions_vtt(const Project& project, bool apply_fixes = true);

} // namespace openeditroom
