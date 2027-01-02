// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <nlohmann/json.hpp>
#include <optional>
#include <string>

namespace directcut {

struct RGBA;
struct CaptionStyle;

/// Independent secondary-language subtitle styling (v3.1.0 DC-F33).
/// All fields are sparse optionals so legacy projects stay 100% untouched.
struct BilingualCaptionStyle {
    std::optional<std::string> font_name;
    std::optional<double> size;            // px at 1080p short edge (14..160)
    std::optional<double> outline_width;   // px stroke (0..40)
    std::optional<double> shadow;          // drop shadow distance in px (0..30)
    std::optional<int> margin_v;           // independent ASS MarginV in px (0..600)
    std::optional<int> fade_in_ms;         // independent ASS \fad in (0..2000)
    std::optional<int> fade_out_ms;        // independent ASS \fad out (0..2000)
    std::optional<bool> bold;
    std::optional<std::string> text_color_hex;    // "#RRGGBB" or "#RRGGBBAA"
    std::optional<std::string> outline_color_hex; // "#RRGGBB" or "#RRGGBBAA"

    bool empty() const {
        return !font_name.has_value() && !size.has_value() && !outline_width.has_value() &&
               !shadow.has_value() && !margin_v.has_value() && !fade_in_ms.has_value() &&
               !fade_out_ms.has_value() && !bold.has_value() &&
               !text_color_hex.has_value() && !outline_color_hex.has_value();
    }

    bool operator==(const BilingualCaptionStyle&) const = default;
};

/// Sparse serialization helpers for v3.1.0 CaptionStyle extensions (bilingual_style, ass_path, margin_v, fade_in_ms, fade_out_ms).
void serialize_caption_style_v31_extensions(const CaptionStyle& style, nlohmann::json& out);
void deserialize_caption_style_v31_extensions(const nlohmann::json& st, CaptionStyle& out);
bool is_caption_style_v31_extension_key(const std::string& key);

} // namespace directcut
