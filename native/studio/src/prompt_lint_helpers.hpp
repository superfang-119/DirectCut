// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directstudio/prompt_compiler.hpp"

#include <array>
#include <string>

namespace directstudio::lint_helpers {

inline bool is_ascii_word_char(unsigned char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
}

inline std::string to_low_ascii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

inline size_t find_phrase_word_boundary(const std::string& hay_low, const std::string& needle_low, size_t from = 0) {
    size_t pos = from;
    while ((pos = hay_low.find(needle_low, pos)) != std::string::npos) {
        const bool left_ok = (pos == 0) || !is_ascii_word_char(static_cast<unsigned char>(hay_low[pos - 1]));
        const size_t end = pos + needle_low.size();
        const bool right_ok = (end >= hay_low.size()) || !is_ascii_word_char(static_cast<unsigned char>(hay_low[end]));
        if (left_ok && right_ok) return pos;
        pos += 1;
    }
    return std::string::npos;
}

inline bool replace_phrase_word_boundary_ci(std::string& s, const std::string& needle, const std::string& rep) {
    const std::string nlow = to_low_ascii(needle);
    bool hit = false;
    size_t start = 0;
    while (true) {
        const std::string slow = to_low_ascii(s);
        const size_t pos = find_phrase_word_boundary(slow, nlow, start);
        if (pos == std::string::npos) break;
        s.replace(pos, needle.size(), rep);
        start = pos + rep.size();
        hit = true;
    }
    return hit;
}

inline void append_skin_and_structure_warnings(
    const std::string& working,
    double duration_sec,
    PromptLintResult& res
) {
    const std::string low = to_low_ascii(working);
    static const std::array<const char*, 6> kSkinPoisonTokens = {{
        "dewy skin", "glossy skin", "perspiration sheen", "porcelain skin", "airbrushed", "8k hyperreal"
    }};
    for (const char* tok : kSkinPoisonTokens) {
        if (find_phrase_word_boundary(low, tok) != std::string::npos) {
            res.issues.push_back({
                "warning",
                "oily_or_plastic_skin_token",
                std::string("Skin/grain poison token detected: '") + tok + "'",
                "Use natural semi-matte skin texture with soft diffused front-side daylight.",
                ""
            });
        }
    }
    if (duration_sec >= 4.0 && working.size() < 40) {
        res.issues.push_back({
            "warning",
            "missing_three_part_header",
            "Long shot prompt is very short; consider specifying camera framing, subject motion, and lighting.",
            "Include framing/lens, concrete motion arc, and motivated daylight/acoustic cue.",
            ""
        });
    }
}

} // namespace directstudio::lint_helpers
