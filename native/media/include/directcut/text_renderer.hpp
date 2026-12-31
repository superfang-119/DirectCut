// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "directcut/types.hpp"

namespace directcut {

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

/// Metadata specification for one of the 12 pro text animation presets (4 categories x 3).
struct TextAnimationPresetSpec {
    std::string id;
    std::string category;     // entrance | impact | stylish | transition
    std::string name_en;
    std::string name_zh;
    std::string sample_text;
    std::string secondary_sample;
    double default_duration = 0.75;
};

/// Returns all 12 built-in pro text animation presets.
const std::vector<TextAnimationPresetSpec>& list_text_animation_presets();

/// Returns true if `anim_id` matches "none" or one of the 12 built-in pro text animation IDs.
bool is_known_text_animation(const std::string& anim_id);

/// Metadata specification for one of the 15 built-in multilingual & color-emoji title presets.
struct TitleLanguagePresetSpec {
    std::string id;
    std::string label;             // native script display name
    std::string writing_direction; // "ltr" | "rtl"
    std::string sample_text;
    std::string font_name;
    bool bold = true;
    double size = 96.0;
    RGBA color = RGBA::white();
    bool outline = true;
    RGBA outline_color = RGBA::black();
    double outline_width = 5.0;
    bool shadow = true;
    bool backdrop_on = false;
    RGBA backdrop_color = RGBA::black();
    double backdrop_opacity = 0.72;
};

/// Returns all 15 multilingual & color-emoji title presets (matching desktop UI).
const std::vector<TitleLanguagePresetSpec>& list_title_language_presets();

/// Looks up one of the 15 multilingual title presets by id (case-insensitive), or nullptr if unknown.
const TitleLanguagePresetSpec* resolve_title_language_preset(const std::string& id);

/// Computes the deterministic quantized 60Hz animation bucket (or -1 when static/holding) for cache keying.
int64_t compute_text_animation_bucket(
    const TextStyle& style,
    double local_time_sec,
    double clip_duration_sec
);

/// Renders an animated TextStyle clip at `local_time_sec` in [0, clip_duration_sec] with 60Hz LRU caching.
/// Falls back cleanly to `render_text_layer_rgba_shared` when `!style.has_animation()`.
std::shared_ptr<const std::vector<uint8_t>> render_text_layer_rgba_animated_shared(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double local_time_sec,
    double clip_duration_sec
);

std::vector<uint8_t> render_text_layer_rgba_animated(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double local_time_sec,
    double clip_duration_sec
);

/// Fully resolved caption cue at a given timeline timestamp (supports dynamic clip-bound transcripts + karaoke word index).
struct ResolvedCaptionCue {
    double start = 0.0;
    double end = 0.0;
    std::string text;
    std::vector<CaptionWord> words;
    int active_word_index = -1;
    std::optional<CaptionStyle> style;
    std::vector<CaptionStyleRange> style_ranges;
};

/// Resolves active caption text at timeline `time_sec` from CaptionTrack overrides, cached word-level
/// transcripts bound to active clips (following clip start/trim/speed), or sidecar .srt/.vtt.
std::string resolve_caption_text_at(const Project& project, double time_sec);

/// Resolves full caption cue including word-level timestamps & active karaoke word index at `time_sec`.
ResolvedCaptionCue resolve_caption_cue_at(const Project& project, double time_sec);

/// Resolved caption preset parameters (23 existing + 8 curated content packs = 31).
struct CaptionPresetSpec {
    std::string id;
    std::string label;
    std::string font_name = "Noto Sans SC";
    bool bold = true;
    RGBA text_color = RGBA::white();
    RGBA highlight_color = {1.0, 0.86, 0.18, 1.0};
    bool outline = true;
    double outline_width = 5.0;
    RGBA outline_color = RGBA::black();
    bool pill_bg = false;
    RGBA pill_color = {0.0, 0.0, 0.0, 0.72};
    double pill_radius = 16.0;
    std::string default_motion = "none";
    // Open-source OFL Source Han SC extensions (default-initialized for backward compatibility)
    int font_weight = 0;                // 0 = derive from bold (700/400)
    int portrait_font_weight = 0;       // 0 = same as font_weight
    double letter_spacing = 0.0;        // px @ 1080p short edge
    double portrait_letter_spacing = 0.0;
    double shadow_opacity = 0.72;
    double shadow_blur = 10.0;
    double shadow_distance = 4.0;
    double bilingual_scale = 0.68;      // 65%-70% standard per OFL typography spec
    int default_h_max_chars = 22;
    int default_v_max_chars = 15;
    double default_h_size = 0.0;        // 0 = keep caller style.size
    double default_v_size = 0.0;
    double default_h_y = 0.0;           // 0 = keep caller style.y
    double default_v_y = 0.0;
    std::string license = "SIL OFL 1.1";
    std::string category = "classic";
};

/// Looks up one of the 18 built-in viral caption presets (falls back to "default").
CaptionPresetSpec resolve_caption_preset(const std::string& preset_name);

/// Lists all 18 built-in viral caption preset specs.
const std::vector<CaptionPresetSpec>& list_caption_presets();

/// Semantically wraps CJK / Latin subtitle text at natural punctuation / clause boundaries
/// without orphaning punctuation or splitting words.
std::string semantic_wrap_subtitle_text(const std::string& text, size_t max_units_per_line = 22);

/// Computes a deterministic 64-bit hex fingerprint of all primary caption text in the project
/// so bilingual subtitle staleness can be detected whenever source captions change.
std::string compute_captions_source_fingerprint(const Project& project);

/// Returns true when bilingual captions are enabled and the stored translationFingerprint no longer
/// matches the current source caption fingerprint.
bool is_bilingual_translation_stale(const Project& project);

/// Zero-copy cached karaoke caption rasterizer honoring 18 presets, pill backgrounds, 5 frame-deterministic
/// motions, 3x3 anchor grid, semantic CJK/Latin wrapping, bilingual secondary lines & karaoke highlight.
std::shared_ptr<const std::vector<uint8_t>> render_caption_cue_rgba_shared(
    const ResolvedCaptionCue& cue,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double time_sec = -1.0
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

/// Collects all active timeline subtitle cues (overrides or clip-bound transcripts/sidecar SRT).
std::vector<SubtitleCue> collect_project_export_cues(const Project& project, bool apply_fixes = true);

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

/// Single item for multi-core parallel title pre-rasterization.
struct TitlePrewarmItem {
    TextStyle style;
    uint32_t out_width = 1920;
    uint32_t out_height = 1080;
};

/// Pre-rasterizes multiple complex/multilingual titles in parallel across CPU cores into the shared
/// LRU cache (deduplicated by cache key). Returns the number of unique titles warmed in cache.
size_t prewarm_titles_parallel(
    const std::vector<TitlePrewarmItem>& items,
    size_t max_threads = 0
);

/// Scans all active Text clips in `project` and pre-rasterizes their title layers in parallel
/// at `(out_width, out_height)` (defaults to project canvas size when 0).
size_t prewarm_titles_parallel(
    const Project& project,
    uint32_t out_width = 0,
    uint32_t out_height = 0,
    size_t max_threads = 0
);

} // namespace directcut
