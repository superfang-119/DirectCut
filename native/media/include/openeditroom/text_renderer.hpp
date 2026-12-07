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

/// Timeline-mapped word timing for karaoke caption highlighting.
struct CaptionWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

/// Fully resolved caption cue at a given timeline timestamp (supports dynamic clip-bound transcripts + karaoke word index).
struct ResolvedCaptionCue {
    double start = 0.0;
    double end = 0.0;
    std::string text;
    std::vector<CaptionWord> words;
    int active_word_index = -1;
};

/// Resolves active caption text at timeline `time_sec` from CaptionTrack overrides, cached word-level
/// transcripts bound to active clips (following clip start/trim/speed), or sidecar .srt/.vtt.
std::string resolve_caption_text_at(const Project& project, double time_sec);

/// Resolves full caption cue including word-level timestamps & active karaoke word index at `time_sec`.
ResolvedCaptionCue resolve_caption_cue_at(const Project& project, double time_sec);

/// Zero-copy cached karaoke caption rasterizer honoring textColor, highlightColor, outline, outlineColor & highlight.
std::shared_ptr<const std::vector<uint8_t>> render_caption_cue_rgba_shared(
    const ResolvedCaptionCue& cue,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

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

/// Result of verifying a requested font family against installed OS system fonts.
struct FontVerifyResult {
    std::string requested;
    bool installed = false;
    std::string matched_family;
    std::vector<std::string> suggestions;
};

/// Enumerates installed OS font family names (Windows GDI+, macOS CoreText, Linux font directories).
std::vector<std::string> list_installed_system_fonts();

/// Verifies whether `font_name` is installed on the host OS, returning exact/case-insensitive match or closest suggestions.
FontVerifyResult verify_system_font(const std::string& font_name);

/// Serializes project captions into standard WebVTT (.vtt) format, optionally applying project.caption_fixes.
std::string serialize_captions_vtt(const Project& project, bool apply_fixes = true);

} // namespace openeditroom
