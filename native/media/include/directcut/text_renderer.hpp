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

/// Resolved caption preset parameters for the 18 Wave 2 viral subtitle templates.
struct CaptionPresetSpec {
    std::string id;
    std::string label;
    std::string font_name = "Microsoft YaHei UI";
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

} // namespace directcut
