#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "openeditroom/types.hpp"

namespace openeditroom {

/// Renders a TextStyle title into a full-canvas straight-alpha RGBA8 buffer (out_width x out_height).
/// Uses native Windows GDI+ (full CJK/Unicode anti-aliased vector glyphs + rounded outline + soft shadow)
/// with an internal LRU cache so static titles hit cache in <0.02ms during 60fps playback.
std::vector<uint8_t> render_text_layer_rgba(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

/// Resolves active caption text at timeline `time_sec` from CaptionTrack overrides or sidecar .srt/.vtt
/// belonging to active clips at `time_sec`. Returns empty string if no caption is active.
std::string resolve_caption_text_at(const Project& project, double time_sec);

/// Renders an active CaptionTrack line at the bottom of the frame using broadcast styling.
std::vector<uint8_t> render_caption_layer_rgba(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
);

} // namespace openeditroom
