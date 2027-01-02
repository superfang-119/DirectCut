// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/safe_zone_overlay.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <fstream>
#include <sstream>

namespace directcut {

namespace {

std::string to_lower_ascii_sz(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

void blend_rect(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    uint32_t rx, uint32_t ry, uint32_t rw, uint32_t rh,
    uint8_t r, uint8_t g, uint8_t b, uint8_t a
) {
    if (rw == 0 || rh == 0 || rx >= dw || ry >= dh) return;
    const uint32_t x1 = std::min(dw, rx + rw);
    const uint32_t y1 = std::min(dh, ry + rh);
    const uint32_t inv = 255u - a;
    for (uint32_t y = ry; y < y1; ++y) {
        uint8_t* row = dst.data() + static_cast<size_t>(y) * dw * 4u;
        for (uint32_t x = rx; x < x1; ++x) {
            uint8_t* dp = row + static_cast<size_t>(x) * 4u;
            dp[0] = static_cast<uint8_t>((r * a + dp[0] * inv + 127u) / 255u);
            dp[1] = static_cast<uint8_t>((g * a + dp[1] * inv + 127u) / 255u);
            dp[2] = static_cast<uint8_t>((b * a + dp[2] * inv + 127u) / 255u);
            dp[3] = 255;
        }
    }
}

void draw_rect_border(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    uint32_t rx, uint32_t ry, uint32_t rw, uint32_t rh,
    uint32_t thick, uint8_t r, uint8_t g, uint8_t b, uint8_t a
) {
    if (rw == 0 || rh == 0 || thick == 0) return;
    const uint32_t t = std::min({thick, rw, rh});
    blend_rect(dst, dw, dh, rx, ry, rw, t, r, g, b, a);
    blend_rect(dst, dw, dh, rx, ry + rh - t, rw, t, r, g, b, a);
    blend_rect(dst, dw, dh, rx, ry, t, rh, r, g, b, a);
    blend_rect(dst, dw, dh, rx + rw - t, ry, t, rh, r, g, b, a);
}

void draw_zone_box(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    uint32_t ox, uint32_t oy, uint32_t tw, uint32_t th,
    double nx0, double ny0, double nx1, double ny1,
    uint8_t r, uint8_t g, uint8_t b
) {
    const uint32_t x0 = ox + static_cast<uint32_t>(std::lround(std::clamp(nx0, 0.0, 1.0) * tw));
    const uint32_t y0 = oy + static_cast<uint32_t>(std::lround(std::clamp(ny0, 0.0, 1.0) * th));
    const uint32_t x1 = ox + static_cast<uint32_t>(std::lround(std::clamp(nx1, 0.0, 1.0) * tw));
    const uint32_t y1 = oy + static_cast<uint32_t>(std::lround(std::clamp(ny1, 0.0, 1.0) * th));
    if (x1 <= x0 || y1 <= y0) return;
    const uint32_t bw = x1 - x0;
    const uint32_t bh = y1 - y0;
    blend_rect(dst, dw, dh, x0, y0, bw, bh, r, g, b, 68);
    const uint32_t stroke = std::max<uint32_t>(2u, std::min(tw, th) / 140u);
    draw_rect_border(dst, dw, dh, x0, y0, bw, bh, stroke, r, g, b, 220);
}

std::string strip_srt_markup(const std::string& line) {
    std::string out;
    out.reserve(line.size());
    bool in_angle = false;
    bool in_brace = false;
    for (char ch : line) {
        if (ch == '<') { in_angle = true; continue; }
        if (ch == '>') { in_angle = false; continue; }
        if (ch == '{') { in_brace = true; continue; }
        if (ch == '}') { in_brace = false; continue; }
        if (!in_angle && !in_brace) out.push_back(ch);
    }
    return out;
}

bool is_srt_index_line(const std::string& s) {
    if (s.empty()) return false;
    for (unsigned char ch : s) {
        if (!std::isdigit(ch)) return false;
    }
    return true;
}

std::vector<std::string> tokenize_audit_words(const std::string& text) {
    std::vector<std::string> tokens;
    std::string cur;
    auto flush = [&]() {
        while (!cur.empty() && (cur.front() == '\'' || cur.back() == '\'')) {
            if (cur.front() == '\'') cur.erase(cur.begin());
            else cur.pop_back();
        }
        if (!cur.empty()) {
            tokens.push_back(cur);
            cur.clear();
        }
    };

    const size_t n = text.size();
    size_t i = 0;
    while (i < n) {
        const unsigned char c = static_cast<unsigned char>(text[i]);
        if (c < 0x80u) {
            if (std::isalnum(c)) {
                cur.push_back(static_cast<char>(std::tolower(c)));
            } else if ((c == '\'' || c == '-') && !cur.empty() && i + 1 < n &&
                       std::isalnum(static_cast<unsigned char>(text[i + 1]))) {
                if (c == '\'') cur.push_back('\'');
                else flush();
            } else {
                flush();
            }
            ++i;
            continue;
        }
        // Decode UTF-8 codepoint; treat each CJK ideograph as an individual token.
        flush();
        size_t len = 1;
        uint32_t cp = c;
        if ((c & 0xE0u) == 0xC0u && i + 1 < n) {
            cp = ((c & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu);
            len = 2;
        } else if ((c & 0xF0u) == 0xE0u && i + 2 < n) {
            cp = ((c & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(text[i + 2]) & 0x3Fu);
            len = 3;
        } else if ((c & 0xF8u) == 0xF0u && i + 3 < n) {
            cp = ((c & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            len = 4;
        }
        const bool is_cjk = (cp >= 0x4E00u && cp <= 0x9FFFu) || (cp >= 0x3400u && cp <= 0x4DBFu) ||
                            (cp >= 0x3040u && cp <= 0x30FFu) || (cp >= 0xAC00u && cp <= 0xD7AFu);
        if (is_cjk) {
            tokens.push_back(text.substr(i, len));
        }
        i += len;
    }
    flush();
    return tokens;
}

} // namespace

SafeZoneOverlayKind parse_safe_zone_overlay(const std::string& raw) {
    const std::string s = to_lower_ascii_sz(raw);
    if (s == "youtube_shorts" || s == "shorts" || s == "yt_shorts") return SafeZoneOverlayKind::YouTubeShorts;
    if (s == "douyin" || s == "tiktok" || s == "dy") return SafeZoneOverlayKind::Douyin;
    return SafeZoneOverlayKind::None;
}

std::string safe_zone_overlay_name(SafeZoneOverlayKind kind) {
    switch (kind) {
        case SafeZoneOverlayKind::YouTubeShorts: return "youtube_shorts";
        case SafeZoneOverlayKind::Douyin: return "douyin";
        default: return "none";
    }
}

void draw_safe_zone_overlay_rgba(
    std::vector<uint8_t>& canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t ox,
    uint32_t oy,
    uint32_t tile_w,
    uint32_t tile_h,
    SafeZoneOverlayKind kind
) {
    if (kind == SafeZoneOverlayKind::None || tile_w < 16 || tile_h < 16) return;
    if (canvas.size() < static_cast<size_t>(canvas_w) * canvas_h * 4u) return;

    if (tile_w >= tile_h) {
        // Landscape fallback: broadcast action-safe (5% blue) & title-safe (10% orange) guide rectangles.
        const uint32_t st = std::max<uint32_t>(2u, tile_h / 180u);
        const uint32_t ax = static_cast<uint32_t>(std::lround(tile_w * 0.05));
        const uint32_t ay = static_cast<uint32_t>(std::lround(tile_h * 0.05));
        draw_rect_border(canvas, canvas_w, canvas_h, ox + ax, oy + ay, tile_w - 2 * ax, tile_h - 2 * ay, st, 48, 165, 255, 190);
        const uint32_t tx = static_cast<uint32_t>(std::lround(tile_w * 0.10));
        const uint32_t ty = static_cast<uint32_t>(std::lround(tile_h * 0.10));
        draw_rect_border(canvas, canvas_w, canvas_h, ox + tx, oy + ty, tile_w - 2 * tx, tile_h - 2 * ty, st, 255, 160, 40, 210);
        return;
    }

    // 9:16 portrait 3-color mobile UI safe-zone bands:
    // Top Blue (status/search), Right Red (like/comment/share rail), Bottom Orange (caption/progress bar)
    const double top_h = (kind == SafeZoneOverlayKind::Douyin) ? 0.105 : 0.120;
    const double right_y0 = (kind == SafeZoneOverlayKind::Douyin) ? 0.40 : 0.42;
    const double right_y1 = (kind == SafeZoneOverlayKind::Douyin) ? 0.85 : 0.86;
    const double bot_y0 = (kind == SafeZoneOverlayKind::Douyin) ? 0.80 : 0.82;

    // 1. Top blue band
    draw_zone_box(canvas, canvas_w, canvas_h, ox, oy, tile_w, tile_h, 0.0, 0.0, 1.0, top_h, 38, 138, 255);
    // 2. Right red interaction rail
    draw_zone_box(canvas, canvas_w, canvas_h, ox, oy, tile_w, tile_h, 0.84, right_y0, 1.0, right_y1, 245, 62, 72);
    // 3. Bottom orange metadata/caption danger band
    draw_zone_box(canvas, canvas_w, canvas_h, ox, oy, tile_w, tile_h, 0.0, bot_y0, 1.0, 1.0, 255, 148, 32);

    // Subtle green inner safe-zone frame [0.04..0.83, top_h..bot_y0]
    const uint32_t sx0 = ox + static_cast<uint32_t>(std::lround(tile_w * 0.04));
    const uint32_t sy0 = oy + static_cast<uint32_t>(std::lround(tile_h * top_h));
    const uint32_t sx1 = ox + static_cast<uint32_t>(std::lround(tile_w * 0.83));
    const uint32_t sy1 = oy + static_cast<uint32_t>(std::lround(tile_h * bot_y0));
    if (sx1 > sx0 + 4 && sy1 > sy0 + 4) {
        draw_rect_border(canvas, canvas_w, canvas_h, sx0, sy0, sx1 - sx0, sy1 - sy0,
                         std::max<uint32_t>(1u, tile_w / 240u), 56, 224, 128, 175);
    }
}

std::string extract_plain_text_from_srt_file(const std::string& srt_path, std::string* out_error) {
    std::ifstream ifs(utf8_to_path(srt_path), std::ios::binary);
    if (!ifs.is_open()) {
        if (out_error) *out_error = "Failed to open SRT file: " + srt_path;
        return {};
    }
    std::ostringstream raw_ss;
    raw_ss << ifs.rdbuf();
    std::string content = raw_ss.str();
    if (content.size() >= 3 &&
        static_cast<unsigned char>(content[0]) == 0xEF &&
        static_cast<unsigned char>(content[1]) == 0xBB &&
        static_cast<unsigned char>(content[2]) == 0xBF) {
        content.erase(0, 3);
    }

    std::istringstream iss(content);
    std::string line;
    std::ostringstream out;
    while (std::getline(iss, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        // Trim whitespace
        size_t b = 0;
        while (b < line.size() && std::isspace(static_cast<unsigned char>(line[b]))) ++b;
        size_t e = line.size();
        while (e > b && std::isspace(static_cast<unsigned char>(line[e - 1]))) --e;
        const std::string trimmed = line.substr(b, e - b);
        if (trimmed.empty()) continue;
        if (is_srt_index_line(trimmed)) continue;
        if (trimmed.find("-->") != std::string::npos) continue;
        const std::string clean = strip_srt_markup(trimmed);
        if (!clean.empty()) {
            if (out.tellp() > 0) out << ' ';
            out << clean;
        }
    }
    return out.str();
}

SrtScriptAuditResult audit_srt_against_script(
    const std::string& reference_script,
    const std::string& srt_text,
    const std::string& source_label
) {
    SrtScriptAuditResult res;
    res.source_used = source_label;
    const auto ref_toks = tokenize_audit_words(reference_script);
    const auto srt_toks = tokenize_audit_words(srt_text);
    res.checked = true;
    res.reference_word_count = static_cast<int>(ref_toks.size());
    res.srt_word_count = static_cast<int>(srt_toks.size());

    if (ref_toks.empty()) {
        res.passed = true;
        res.match_ratio = 1.0;
        return res;
    }

    // Cap DP table safely at 2048 words per side to keep memory bounded.
    const size_t n = std::min<size_t>(ref_toks.size(), 2048u);
    const size_t m = std::min<size_t>(srt_toks.size(), 2048u);
    const size_t cols = m + 1u;
    std::vector<uint16_t> dp((n + 1u) * cols, 0u);
    for (size_t i = 1; i <= n; ++i) {
        for (size_t j = 1; j <= m; ++j) {
            if (ref_toks[i - 1] == srt_toks[j - 1]) {
                dp[i * cols + j] = static_cast<uint16_t>(dp[(i - 1) * cols + (j - 1)] + 1u);
            } else {
                dp[i * cols + j] = std::max(dp[(i - 1) * cols + j], dp[i * cols + (j - 1)]);
            }
        }
    }

    res.matched_words = static_cast<int>(dp[n * cols + m]);
    res.match_ratio = std::round((static_cast<double>(res.matched_words) / static_cast<double>(n)) * 10000.0) / 10000.0;

    // Backtrack missing & extra tokens (capped at 40 items each for concise reports)
    std::vector<std::string> missing_rev;
    std::vector<std::string> extra_rev;
    size_t i = n, j = m;
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && ref_toks[i - 1] == srt_toks[j - 1]) {
            --i; --j;
        } else if (i > 0 && (j == 0 || dp[(i - 1) * cols + j] >= dp[i * cols + (j - 1)])) {
            if (missing_rev.size() < 40u) missing_rev.push_back(ref_toks[i - 1]);
            --i;
        } else {
            if (extra_rev.size() < 40u) extra_rev.push_back(srt_toks[j - 1]);
            --j;
        }
    }
    std::reverse(missing_rev.begin(), missing_rev.end());
    std::reverse(extra_rev.begin(), extra_rev.end());
    res.missing_words = std::move(missing_rev);
    res.extra_words = std::move(extra_rev);
    res.passed = (res.missing_words.empty() && res.extra_words.empty());
    return res;
}

} // namespace directcut
