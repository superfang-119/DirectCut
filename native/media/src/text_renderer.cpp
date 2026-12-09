#include "directcut/text_renderer.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <list>
#include <mutex>
#include <set>
#include <sstream>
#include <unordered_map>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#elif defined(__APPLE__)
#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <CoreText/CoreText.h>
#elif defined(DIRECTCUT_HAS_FREETYPE)
#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_GLYPH_H
#include FT_STROKER_H
#endif

namespace directcut {

namespace {

std::string build_cache_key(const TextStyle& s, uint32_t w, uint32_t h, int64_t anim_bucket = -1) {
    std::ostringstream oss;
    oss << w << "x" << h << "|" << s.text << "|" << s.font_name << "|" << s.bold << "|"
        << static_cast<int>(std::lround(s.size * 10.0)) << "|"
        << static_cast<int>(std::lround(s.color.r * 255)) << ","
        << static_cast<int>(std::lround(s.color.g * 255)) << ","
        << static_cast<int>(std::lround(s.color.b * 255)) << ","
        << static_cast<int>(std::lround(s.color.a * 255)) << "|"
        << static_cast<int>(std::lround(s.x * 1000)) << ","
        << static_cast<int>(std::lround(s.y * 1000));
    if (s.outline.has_value() && s.outline->on) {
        const auto& o = *s.outline;
        oss << "|O:" << static_cast<int>(std::lround(o.width * 10)) << ","
            << static_cast<int>(std::lround(o.color.r * 255)) << ","
            << static_cast<int>(std::lround(o.color.g * 255)) << ","
            << static_cast<int>(std::lround(o.color.b * 255)) << ","
            << static_cast<int>(std::lround(o.color.a * 255));
    }
    if (s.shadow.has_value() && s.shadow->on) {
        const auto& sh = *s.shadow;
        oss << "|S:" << static_cast<int>(std::lround(sh.opacity * 100)) << ","
            << static_cast<int>(std::lround(sh.blur * 10)) << ","
            << static_cast<int>(std::lround(sh.distance * 10)) << ","
            << static_cast<int>(std::lround(sh.color.r * 255)) << ","
            << static_cast<int>(std::lround(sh.color.g * 255)) << ","
            << static_cast<int>(std::lround(sh.color.b * 255));
    }
    if (s.has_animation()) {
        oss << "|A:" << *s.animation;
        if (s.animation_duration.has_value()) {
            oss << "," << static_cast<int>(std::lround(*s.animation_duration * 100.0));
        }
        if (s.animation_loop.has_value()) {
            oss << "," << (*s.animation_loop ? 1 : 0);
        }
        if (s.animation_accent.has_value()) {
            const auto& ac = *s.animation_accent;
            oss << "|AC:" << static_cast<int>(std::lround(ac.r * 255)) << ","
                << static_cast<int>(std::lround(ac.g * 255)) << ","
                << static_cast<int>(std::lround(ac.b * 255)) << ","
                << static_cast<int>(std::lround(ac.a * 255));
        }
        if (s.secondary_text.has_value() && !s.secondary_text->empty()) {
            oss << "|T2:" << *s.secondary_text;
        }
        if (anim_bucket >= 0) {
            oss << "|B:" << anim_bucket;
        }
    }
    return oss.str();
}

const std::vector<TextAnimationPresetSpec>& text_animation_preset_table() {
    static const std::vector<TextAnimationPresetSpec> kPresets = {
        {"mask_reveal", "entrance", "Mask Reveal", "遮罩浮现", "FOCUS", "", 0.75},
        {"blur_reveal", "entrance", "Blur Reveal", "虚焦清晰", "CLEAR", "", 0.80},
        {"tracking_expand", "entrance", "Tracking Expand", "字距呼吸", "SPACING", "", 0.85},
        {"bounce_drop", "impact", "Bounce Drop", "弹性坠落", "IMPACT", "", 0.70},
        {"rapid_zoom", "impact", "Rapid Zoom", "急速缩放", "ZOOM", "", 0.65},
        {"highlight_underline", "impact", "Highlight Underline", "重点划线", "HIGHLIGHT", "", 0.75},
        {"char_stagger", "stylish", "Char Stagger", "逐字渐显", "DESIGN", "", 0.90},
        {"wave_motion", "stylish", "Wave Motion", "波浪律动", "MOTION", "", 0.95},
        {"outline_fill", "stylish", "Outline Fill", "描边转实心", "OUTLINE", "", 0.85},
        {"cross_slide", "transition", "Cross Slide", "交错滑切", "START", "NEXT", 0.80},
        {"slice_split", "transition", "Slice Split", "水平分割", "SPLIT", "", 0.75},
        {"width_morph", "transition", "Width Morph", "宽窄形变", "MORPH", "", 0.85},
    };
    return kPresets;
}

const TextAnimationPresetSpec* find_text_animation_preset(const std::string& id) {
    for (const auto& p : text_animation_preset_table()) {
        if (p.id == id) return &p;
    }
    return nullptr;
}

double resolve_effective_anim_duration(const TextStyle& style, const TextAnimationPresetSpec& spec) {
    if (style.animation_duration.has_value()) {
        return std::clamp(*style.animation_duration, 0.15, 5.0);
    }
    return spec.default_duration;
}

// Returns normalized progress in [0, 1], or -1.0 when static / settled.
double compute_anim_progress(const TextStyle& style, double local_time_sec, double /*clip_duration_sec*/) {
    if (!style.has_animation()) return -1.0;
    const auto* spec = find_text_animation_preset(*style.animation);
    if (!spec) return -1.0;
    const double anim_dur = resolve_effective_anim_duration(style, *spec);
    const double t = std::max(0.0, local_time_sec);
    const bool loop = style.animation_loop.value_or(false);
    if (!loop) {
        if (t >= anim_dur - 1e-6) return -1.0;
        return std::clamp(t / anim_dur, 0.0, 1.0);
    }
    const double period = (spec->id == "wave_motion") ? anim_dur : (anim_dur + 0.30);
    const double cycle_t = std::fmod(t, period);
    return std::clamp(cycle_t / anim_dur, 0.0, 1.0);
}

double ease_out_quad(double x) {
    x = std::clamp(x, 0.0, 1.0);
    return 1.0 - (1.0 - x) * (1.0 - x);
}

double ease_out_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double inv = 1.0 - x;
    return 1.0 - inv * inv * inv;
}

double ease_in_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    return x * x * x;
}

double ease_out_quint(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double inv = 1.0 - x;
    return 1.0 - inv * inv * inv * inv * inv;
}

double ease_in_out_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    if (x < 0.5) return 4.0 * x * x * x;
    const double t = -2.0 * x + 2.0;
    return 1.0 - (t * t * t) * 0.5;
}

double ease_out_back(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double c1 = 1.70158;
    const double c3 = c1 + 1.0;
    const double t = x - 1.0;
    return 1.0 + c3 * t * t * t + c1 * t * t;
}

double ease_out_bounce(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double n1 = 7.5625;
    const double d1 = 2.75;
    if (x < 1.0 / d1) {
        return n1 * x * x;
    } else if (x < 2.0 / d1) {
        const double t = x - 1.5 / d1;
        return n1 * t * t + 0.75;
    } else if (x < 2.5 / d1) {
        const double t = x - 2.25 / d1;
        return n1 * t * t + 0.9375;
    } else {
        const double t = x - 2.625 / d1;
        return n1 * t * t + 0.984375;
    }
}

void apply_separable_box_blur_roi_rgba(
    std::vector<uint8_t>& rgba,
    uint32_t w,
    uint32_t h,
    int rx0,
    int ry0,
    int rx1,
    int ry1,
    int radius
) {
    if (radius <= 0 || w == 0 || h == 0 || rgba.size() < static_cast<size_t>(w) * h * 4) return;
    rx0 = std::clamp(rx0, 0, static_cast<int>(w));
    ry0 = std::clamp(ry0, 0, static_cast<int>(h));
    rx1 = std::clamp(rx1, 0, static_cast<int>(w));
    ry1 = std::clamp(ry1, 0, static_cast<int>(h));
    const int rw = rx1 - rx0;
    const int rh = ry1 - ry0;
    if (rw <= 1 || rh <= 1) return;

    const int rad = std::clamp(radius, 1, 36);
    const size_t n_pix = static_cast<size_t>(rw) * rh;
    std::vector<float> buf_a(n_pix * 4, 0.0f);
    std::vector<float> buf_b(n_pix * 4, 0.0f);

    // Convert Straight RGBA8 ROI -> Premultiplied float RGBA
    for (int y = 0; y < rh; ++y) {
        const uint8_t* src_row = rgba.data() + (static_cast<size_t>(ry0 + y) * w + rx0) * 4;
        float* dst_row = buf_a.data() + static_cast<size_t>(y) * rw * 4;
        for (int x = 0; x < rw; ++x) {
            const float a = static_cast<float>(src_row[x * 4 + 3]);
            const float norm_a = a / 255.0f;
            dst_row[x * 4 + 0] = static_cast<float>(src_row[x * 4 + 0]) * norm_a;
            dst_row[x * 4 + 1] = static_cast<float>(src_row[x * 4 + 1]) * norm_a;
            dst_row[x * 4 + 2] = static_cast<float>(src_row[x * 4 + 2]) * norm_a;
            dst_row[x * 4 + 3] = a;
        }
    }

    auto box_pass_h = [&](const std::vector<float>& src, std::vector<float>& dst) {
        std::vector<float> pref(static_cast<size_t>(rw + 1) * 4, 0.0f);
        for (int y = 0; y < rh; ++y) {
            const float* srow = src.data() + static_cast<size_t>(y) * rw * 4;
            float* drow = dst.data() + static_cast<size_t>(y) * rw * 4;
            pref[0] = pref[1] = pref[2] = pref[3] = 0.0f;
            for (int x = 0; x < rw; ++x) {
                pref[(x + 1) * 4 + 0] = pref[x * 4 + 0] + srow[x * 4 + 0];
                pref[(x + 1) * 4 + 1] = pref[x * 4 + 1] + srow[x * 4 + 1];
                pref[(x + 1) * 4 + 2] = pref[x * 4 + 2] + srow[x * 4 + 2];
                pref[(x + 1) * 4 + 3] = pref[x * 4 + 3] + srow[x * 4 + 3];
            }
            for (int x = 0; x < rw; ++x) {
                const int lo = std::max(0, x - rad);
                const int hi = std::min(rw - 1, x + rad);
                const float inv = 1.0f / static_cast<float>(hi - lo + 1);
                drow[x * 4 + 0] = (pref[(hi + 1) * 4 + 0] - pref[lo * 4 + 0]) * inv;
                drow[x * 4 + 1] = (pref[(hi + 1) * 4 + 1] - pref[lo * 4 + 1]) * inv;
                drow[x * 4 + 2] = (pref[(hi + 1) * 4 + 2] - pref[lo * 4 + 2]) * inv;
                drow[x * 4 + 3] = (pref[(hi + 1) * 4 + 3] - pref[lo * 4 + 3]) * inv;
            }
        }
    };

    auto box_pass_v = [&](const std::vector<float>& src, std::vector<float>& dst) {
        std::vector<float> pref(static_cast<size_t>(rh + 1) * 4, 0.0f);
        for (int x = 0; x < rw; ++x) {
            pref[0] = pref[1] = pref[2] = pref[3] = 0.0f;
            for (int y = 0; y < rh; ++y) {
                const float* p = src.data() + (static_cast<size_t>(y) * rw + x) * 4;
                pref[(y + 1) * 4 + 0] = pref[y * 4 + 0] + p[0];
                pref[(y + 1) * 4 + 1] = pref[y * 4 + 1] + p[1];
                pref[(y + 1) * 4 + 2] = pref[y * 4 + 2] + p[2];
                pref[(y + 1) * 4 + 3] = pref[y * 4 + 3] + p[3];
            }
            for (int y = 0; y < rh; ++y) {
                const int lo = std::max(0, y - rad);
                const int hi = std::min(rh - 1, y + rad);
                const float inv = 1.0f / static_cast<float>(hi - lo + 1);
                float* d = dst.data() + (static_cast<size_t>(y) * rw + x) * 4;
                d[0] = (pref[(hi + 1) * 4 + 0] - pref[lo * 4 + 0]) * inv;
                d[1] = (pref[(hi + 1) * 4 + 1] - pref[lo * 4 + 1]) * inv;
                d[2] = (pref[(hi + 1) * 4 + 2] - pref[lo * 4 + 2]) * inv;
                d[3] = (pref[(hi + 1) * 4 + 3] - pref[lo * 4 + 3]) * inv;
            }
        }
    };

    // 2 iterations of separable box blur closely approximate a smooth Gaussian blur
    box_pass_h(buf_a, buf_b);
    box_pass_v(buf_b, buf_a);
    box_pass_h(buf_a, buf_b);
    box_pass_v(buf_b, buf_a);

    // Unpremultiply back into Straight RGBA8
    for (int y = 0; y < rh; ++y) {
        uint8_t* dst_row = rgba.data() + (static_cast<size_t>(ry0 + y) * w + rx0) * 4;
        const float* src_row = buf_a.data() + static_cast<size_t>(y) * rw * 4;
        for (int x = 0; x < rw; ++x) {
            const float a = src_row[x * 4 + 3];
            if (a <= 0.5f) {
                dst_row[x * 4 + 0] = 0;
                dst_row[x * 4 + 1] = 0;
                dst_row[x * 4 + 2] = 0;
                dst_row[x * 4 + 3] = 0;
            } else {
                const float inv_norm_a = 255.0f / a;
                dst_row[x * 4 + 0] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(src_row[x * 4 + 0] * inv_norm_a)), 0, 255));
                dst_row[x * 4 + 1] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(src_row[x * 4 + 1] * inv_norm_a)), 0, 255));
                dst_row[x * 4 + 2] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(src_row[x * 4 + 2] * inv_norm_a)), 0, 255));
                dst_row[x * 4 + 3] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(a)), 0, 255));
            }
        }
    }
}

struct TextRenderCache {
    static constexpr size_t kMaxEntries = 48;
    static constexpr size_t kMaxBytes = 128ULL * 1024ULL * 1024ULL; // 128 MB byte cap (prevents 4K 1.59GB blowup)
    using Payload = std::shared_ptr<const std::vector<uint8_t>>;
    struct Item {
        std::string key;
        Payload data;
        size_t bytes = 0;
    };
    std::mutex mu;
    std::list<Item> lru;
    std::unordered_map<std::string, decltype(lru)::iterator> index;
    size_t total_bytes = 0;

    Payload find(const std::string& key) {
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it == index.end()) return nullptr;
        lru.splice(lru.begin(), lru, it->second);
        return it->second->data;
    }

    void put(const std::string& key, const Payload& val) {
        if (!val) return;
        const size_t bytes = val->size();
        std::lock_guard<std::mutex> lk(mu);
        auto it = index.find(key);
        if (it != index.end()) {
            total_bytes = (total_bytes >= it->second->bytes) ? (total_bytes - it->second->bytes) : 0;
            it->second->data = val;
            it->second->bytes = bytes;
            total_bytes += bytes;
            lru.splice(lru.begin(), lru, it->second);
        } else {
            lru.push_front({key, val, bytes});
            index[key] = lru.begin();
            total_bytes += bytes;
        }
        while (lru.size() > 1 && (lru.size() > kMaxEntries || total_bytes > kMaxBytes)) {
            total_bytes = (total_bytes >= lru.back().bytes) ? (total_bytes - lru.back().bytes) : 0;
            index.erase(lru.back().key);
            lru.pop_back();
        }
    }
};

TextRenderCache& text_cache() {
    static TextRenderCache cache;
    return cache;
}

// Cross-platform UTF-8 helpers shared by macOS CoreText, Linux FreeType2, and 5x7 fallback rasterizers.
[[maybe_unused]] bool is_utf8_cjk_or_breakable_cp(uint32_t cp) {
    return (cp >= 0x2E80u && cp <= 0x9FFFu) ||
           (cp >= 0xF900u && cp <= 0xFAFFu) ||
           (cp >= 0x3000u && cp <= 0x30FFu) ||
           (cp >= 0xFF00u && cp <= 0xFFEFu) ||
           (cp >= 0xAC00u && cp <= 0xD7AFu);
}

[[maybe_unused]] bool is_utf8_no_line_start_punct_cp(uint32_t cp) {
    switch (cp) {
        case ',': case '.': case '!': case '?': case ';': case ':':
        case ')': case ']': case '}': case '%':
        case 0xFF0Cu: case 0x3002u: case 0xFF01u: case 0xFF1Fu:
        case 0x3001u: case 0xFF1Bu: case 0xFF1Au: case 0xFF09u:
        case 0x300Bu: case 0x300Du: case 0x300Fu: case 0x3011u:
            return true;
        default:
            return false;
    }
}

[[maybe_unused]] std::string sanitize_utf8_text(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    size_t i = 0;
    const size_t n = s.size();
    while (i < n) {
        const unsigned char b = static_cast<unsigned char>(s[i]);
        if (b < 0x80u) {
            out.push_back(static_cast<char>(b));
            ++i;
        } else if ((b & 0xE0u) == 0xC0u && i + 1 < n && (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u) {
            out.append(s, i, 2);
            i += 2;
        } else if ((b & 0xF0u) == 0xE0u && i + 2 < n &&
                   (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 2]) & 0xC0u) == 0x80u) {
            out.append(s, i, 3);
            i += 3;
        } else if ((b & 0xF8u) == 0xF0u && i + 3 < n &&
                   (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 2]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 3]) & 0xC0u) == 0x80u) {
            out.append(s, i, 4);
            i += 4;
        } else {
            // Replace malformed UTF-8 byte with U+FFFD so CoreText / FreeType never fails on bad input.
            out.append("\xEF\xBF\xBD");
            ++i;
        }
    }
    return out;
}

[[maybe_unused]] std::vector<uint32_t> decode_utf8_codepoints_safe(const std::string& s) {
    std::vector<uint32_t> cps;
    cps.reserve(s.size());
    size_t i = 0;
    const size_t n = s.size();
    while (i < n) {
        const unsigned char b = static_cast<unsigned char>(s[i]);
        if ((b & 0x80u) == 0u) {
            cps.push_back(b);
            ++i;
        } else if ((b & 0xE0u) == 0xC0u && i + 1 < n && (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u) {
            cps.push_back(((b & 0x1Fu) << 6) | (static_cast<unsigned char>(s[i + 1]) & 0x3Fu));
            i += 2;
        } else if ((b & 0xF0u) == 0xE0u && i + 2 < n &&
                   (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 2]) & 0xC0u) == 0x80u) {
            cps.push_back(((b & 0x0Fu) << 12) |
                          ((static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 6) |
                          (static_cast<unsigned char>(s[i + 2]) & 0x3Fu));
            i += 3;
        } else if ((b & 0xF8u) == 0xF0u && i + 3 < n &&
                   (static_cast<unsigned char>(s[i + 1]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 2]) & 0xC0u) == 0x80u &&
                   (static_cast<unsigned char>(s[i + 3]) & 0xC0u) == 0x80u) {
            cps.push_back(((b & 0x07u) << 18) |
                          ((static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 12) |
                          ((static_cast<unsigned char>(s[i + 2]) & 0x3Fu) << 6) |
                          (static_cast<unsigned char>(s[i + 3]) & 0x3Fu));
            i += 4;
        } else {
            cps.push_back(0xFFFDu);
            ++i;
        }
    }
    return cps;
}

struct Utf8ByteSpan {
    size_t start = 0;
    size_t end = 0;
};

// Matches split_utf8_display_tokens() & Windows tokenize_wide_line() so karaoke word indices align across all 3 OSes.
[[maybe_unused]] std::vector<Utf8ByteSpan> split_utf8_karaoke_spans(const std::string& text) {
    std::vector<Utf8ByteSpan> out;
    size_t i = 0;
    const size_t n = text.size();
    auto is_space = [](unsigned char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
    while (i < n) {
        while (i < n && is_space(static_cast<unsigned char>(text[i]))) ++i;
        if (i >= n) break;
        const unsigned char b = static_cast<unsigned char>(text[i]);
        if (b >= 0xE2u) {
            size_t len = (b >= 0xF0u) ? 4 : 3;
            if (i + len > n) len = n - i;
            out.push_back({i, i + len});
            i += len;
        } else {
            const size_t st = i;
            while (i < n && !is_space(static_cast<unsigned char>(text[i])) && static_cast<unsigned char>(text[i]) < 0xE2u) {
                ++i;
            }
            out.push_back({st, i});
        }
    }
    return out;
}

[[maybe_unused]] bool contains_non_ascii_utf8(const std::string& s) {
    for (unsigned char c : s) {
        if (c >= 0x80u) return true;
    }
    return false;
}

[[maybe_unused]] void blend_straight_rgba_pixel(
    uint8_t* dst,
    uint8_t sr,
    uint8_t sg,
    uint8_t sb,
    uint8_t sa
) {
    if (sa == 0) return;
    if (sa == 255 || dst[3] == 0) {
        dst[0] = sr;
        dst[1] = sg;
        dst[2] = sb;
        dst[3] = sa;
        return;
    }
    const double s_a = sa / 255.0;
    const double d_a = dst[3] / 255.0;
    const double out_a = s_a + d_a * (1.0 - s_a);
    if (out_a <= 1e-6) {
        dst[0] = dst[1] = dst[2] = dst[3] = 0;
        return;
    }
    const double inv = 1.0 / out_a;
    dst[0] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround((sr * s_a + dst[0] * d_a * (1.0 - s_a)) * inv)), 0, 255));
    dst[1] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround((sg * s_a + dst[1] * d_a * (1.0 - s_a)) * inv)), 0, 255));
    dst[2] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround((sb * s_a + dst[2] * d_a * (1.0 - s_a)) * inv)), 0, 255));
    dst[3] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(out_a * 255.0)), 0, 255));
}

struct CaptionRenderExtra {
    bool pill_bg = false;
    RGBA pill_color = {0.0, 0.0, 0.0, 0.72};
    double pill_radius = 16.0;
    double hl_scale = 1.0;
};

#ifdef _WIN32

struct GdiplusRuntime {
    ULONG_PTR token = 0;
    bool ok = false;
    std::mutex mu;

    GdiplusRuntime() {
        Gdiplus::GdiplusStartupInput input;
        ok = (Gdiplus::GdiplusStartup(&token, &input, nullptr) == Gdiplus::Ok);
    }
    ~GdiplusRuntime() {
        if (ok) Gdiplus::GdiplusShutdown(token);
    }
};

GdiplusRuntime& gdiplus_runtime() {
    static GdiplusRuntime rt;
    return rt;
}

std::wstring utf8_to_wide(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return L"";
    std::wstring w(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

std::string wide_to_utf8(const std::wstring& w) {
    if (w.empty()) return "";
    const int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return "";
    std::string s(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), n, nullptr, nullptr);
    return s;
}

BYTE to_u8(double v) {
    return static_cast<BYTE>(std::clamp(static_cast<int>(std::lround(v * 255.0)), 0, 255));
}

bool contains_non_ascii(const std::string& s) {
    for (unsigned char c : s) {
        if (c >= 0x80) return true;
    }
    return false;
}

std::unique_ptr<Gdiplus::FontFamily> resolve_font_family(const std::string& requested, bool needs_cjk) {
    auto try_name = [](const std::wstring& w) -> std::unique_ptr<Gdiplus::FontFamily> {
        if (w.empty()) return nullptr;
        auto fam = std::make_unique<Gdiplus::FontFamily>(w.c_str());
        if (fam->IsAvailable()) return fam;
        return nullptr;
    };

    // If CJK characters are present and requested font is Helvetica/System/Arial, prefer Microsoft YaHei UI for crisp glyphs.
    const bool generic_latin = requested.empty() || requested == "System" || requested == "Helvetica" || requested == "Helvetica Neue";
    if (!generic_latin && !needs_cjk) {
        if (auto f = try_name(utf8_to_wide(requested))) return f;
    }
    if (!generic_latin && needs_cjk) {
        if (auto f = try_name(utf8_to_wide(requested))) return f;
    }
    if (auto f = try_name(L"Microsoft YaHei UI")) return f;
    if (auto f = try_name(L"Microsoft YaHei")) return f;
    if (auto f = try_name(L"Segoe UI")) return f;
    if (auto f = try_name(L"Arial")) return f;
    return std::unique_ptr<Gdiplus::FontFamily>(Gdiplus::FontFamily::GenericSansSerif()->Clone());
}

bool is_cjk_or_breakable(wchar_t ch) {
    return (ch >= 0x2E80 && ch <= 0x9FFF) ||
           (ch >= 0xF900 && ch <= 0xFAFF) ||
           (ch >= 0x3000 && ch <= 0x30FF) ||
           (ch >= 0xFF00 && ch <= 0xFFEF) ||
           (ch >= 0xAC00 && ch <= 0xD7AF);
}

bool is_no_line_start_punct(wchar_t ch) {
    switch (ch) {
        case L',': case L'.': case L'!': case L'?': case L';': case L':':
        case L')': case L']': case L'}': case L'%':
        case 0xFF0C: case 0x3002: case 0xFF01: case 0xFF1F:
        case 0x3001: case 0xFF1B: case 0xFF1A: case 0xFF09:
        case 0x300B: case 0x300D: case 0x300F: case 0x3011:
            return true;
        default:
            return false;
    }
}

struct WideToken {
    std::wstring text;
    bool space_before = false;
};

std::vector<WideToken> tokenize_wide_line(const std::wstring& line) {
    std::vector<WideToken> tokens;
    size_t i = 0;
    bool pending_space = false;
    while (i < line.size()) {
        if (line[i] == L' ' || line[i] == L'\t') {
            pending_space = true;
            ++i;
            continue;
        }
        if (is_cjk_or_breakable(line[i])) {
            std::wstring tok(1, line[i]);
            ++i;
            while (i < line.size() && is_no_line_start_punct(line[i])) {
                tok.push_back(line[i]);
                ++i;
            }
            if (!tokens.empty() && tok.size() == 1 && is_no_line_start_punct(tok[0]) && !pending_space) {
                tokens.back().text += tok;
            } else {
                tokens.push_back({std::move(tok), pending_space});
            }
            pending_space = false;
        } else {
            size_t start = i;
            ++i;
            while (i < line.size() && line[i] != L' ' && line[i] != L'\t' && !is_cjk_or_breakable(line[i])) {
                ++i;
            }
            while (i < line.size() && is_no_line_start_punct(line[i])) {
                ++i;
            }
            tokens.push_back({line.substr(start, i - start), pending_space});
            pending_space = false;
        }
    }
    return tokens;
}

float measure_line_width(
    const std::wstring& line,
    const Gdiplus::FontFamily* family,
    INT font_style,
    float em_size
) {
    if (line.empty()) return 0.0f;
    Gdiplus::GraphicsPath p(Gdiplus::FillModeWinding);
    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap | Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);
    p.AddString(line.c_str(), static_cast<INT>(line.size()), family, font_style, em_size, Gdiplus::PointF(0.0f, 0.0f), &sf);
    Gdiplus::RectF rc{};
    if (p.GetBounds(&rc) != Gdiplus::Ok) return 0.0f;
    return std::max(0.0f, std::max(rc.Width, rc.X + rc.Width));
}

std::vector<std::wstring> wrap_paragraphs(
    const std::vector<std::wstring>& raw_lines,
    const Gdiplus::FontFamily* family,
    INT font_style,
    float em_size,
    float max_w,
    float& out_max_line_w,
    bool& out_had_oversize_token
) {
    std::vector<std::wstring> result;
    out_max_line_w = 0.0f;
    out_had_oversize_token = false;

    for (const auto& raw : raw_lines) {
        if (raw.empty()) {
            result.push_back(L"");
            continue;
        }
        const float full_w = measure_line_width(raw, family, font_style, em_size);
        if (full_w <= max_w) {
            result.push_back(raw);
            out_max_line_w = std::max(out_max_line_w, full_w);
            continue;
        }

        const auto tokens = tokenize_wide_line(raw);
        if (tokens.empty()) {
            result.push_back(L"");
            continue;
        }

        std::wstring cur;
        float cur_w = 0.0f;
        for (const auto& tok : tokens) {
            if (cur.empty()) {
                cur = tok.text;
                cur_w = measure_line_width(cur, family, font_style, em_size);
                if (cur_w > max_w) out_had_oversize_token = true;
            } else {
                const std::wstring cand = cur + (tok.space_before ? L" " : L"") + tok.text;
                const float cand_w = measure_line_width(cand, family, font_style, em_size);
                if (cand_w <= max_w) {
                    cur = cand;
                    cur_w = cand_w;
                } else {
                    result.push_back(cur);
                    out_max_line_w = std::max(out_max_line_w, cur_w);
                    cur = tok.text;
                    cur_w = measure_line_width(cur, family, font_style, em_size);
                    if (cur_w > max_w) out_had_oversize_token = true;
                }
            }
        }
        if (!cur.empty()) {
            result.push_back(cur);
            out_max_line_w = std::max(out_max_line_w, cur_w);
        }
    }
    return result;
}

void pargb_bitmap_to_rgba(Gdiplus::Bitmap& b, uint32_t w, uint32_t h, std::vector<uint8_t>& out_rgba) {
    Gdiplus::BitmapData bd{};
    Gdiplus::Rect lock_rc(0, 0, static_cast<INT>(w), static_cast<INT>(h));
    if (b.LockBits(&lock_rc, Gdiplus::ImageLockModeRead, PixelFormat32bppPARGB, &bd) != Gdiplus::Ok) return;
    const auto* base = static_cast<const uint8_t*>(bd.Scan0);
    for (uint32_t y = 0; y < h; ++y) {
        const uint8_t* row = base + static_cast<ptrdiff_t>(y) * bd.Stride;
        uint8_t* dst = out_rgba.data() + static_cast<size_t>(y) * w * 4;
        for (uint32_t x = 0; x < w; ++x) {
            const uint8_t pb = row[x * 4 + 0];
            const uint8_t pg = row[x * 4 + 1];
            const uint8_t pr = row[x * 4 + 2];
            const uint8_t a  = row[x * 4 + 3];
            if (a == 0) {
                dst[x * 4 + 0] = 0;
                dst[x * 4 + 1] = 0;
                dst[x * 4 + 2] = 0;
                dst[x * 4 + 3] = 0;
            } else if (a == 255) {
                dst[x * 4 + 0] = pr;
                dst[x * 4 + 1] = pg;
                dst[x * 4 + 2] = pb;
                dst[x * 4 + 3] = 255;
            } else {
                const uint32_t half = a / 2;
                dst[x * 4 + 0] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pr) * 255 + half) / a));
                dst[x * 4 + 1] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pg) * 255 + half) / a));
                dst[x * 4 + 2] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(pb) * 255 + half) / a));
                dst[x * 4 + 3] = a;
            }
        }
    }
    b.UnlockBits(&bd);
}

std::vector<uint8_t> rasterize_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx = -1,
    const RGBA* highlight_color = nullptr,
    const CaptionRenderExtra* extra = nullptr
) {
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;

    auto& rt = gdiplus_runtime();
    if (!rt.ok) return rgba;

    std::lock_guard<std::mutex> lk(rt.mu);

    Gdiplus::Bitmap bmp(static_cast<INT>(out_w), static_cast<INT>(out_h), PixelFormat32bppPARGB);
    if (bmp.GetLastStatus() != Gdiplus::Ok) return rgba;

    Gdiplus::Graphics g(&bmp);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
    g.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHighQuality);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintAntiAliasGridFit);
    g.Clear(Gdiplus::Color(0, 0, 0, 0));

    const double base_scale = static_cast<double>(out_h) / 1080.0;
    const double out_aspect = static_cast<double>(out_w) / std::max<double>(1.0, static_cast<double>(out_h));
    // Adapt base em-size gracefully for narrow aspect ratios (e.g., 9:16 vertical, 4:5 portrait, 1:1 square)
    // while keeping 16:9 landscape layout untouched.
    const double narrow_factor = (out_aspect < 1.35)
        ? std::clamp(std::sqrt(out_aspect / (16.0 / 9.0)), 0.56, 1.0)
        : 1.0;
    const double initial_scale = base_scale * narrow_factor;
    const float initial_em = static_cast<float>(std::clamp(style.size * initial_scale, 8.0, static_cast<double>(out_h) * 0.80));
    const INT font_style = style.bold ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular;
    auto family = resolve_font_family(style.font_name, contains_non_ascii(style.text));
    if (!family || !family->IsAvailable()) return rgba;

    // Split explicit user paragraphs on '\n'.
    std::vector<std::wstring> raw_lines;
    {
        std::istringstream iss(style.text);
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            raw_lines.push_back(utf8_to_wide(line));
        }
        if (raw_lines.empty()) raw_lines.push_back(utf8_to_wide(style.text));
    }

    const float safe_w = static_cast<float>(out_w) * 0.88f;
    const float safe_h = static_cast<float>(out_h) * 0.86f;
    const float margin_x = static_cast<float>(out_w) * 0.055f;
    const float margin_y = static_cast<float>(out_h) * 0.045f;

    auto compute_effect_pad = [&](double eff_scale, float& pad_x, float& pad_y) {
        float ox = 0.0f, oy = 0.0f;
        if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
            const float pen_w = static_cast<float>(std::max(1.0, style.outline->width * eff_scale * 2.0));
            ox += pen_w + 2.0f;
            oy += pen_w + 2.0f;
        }
        if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
            const float dist = static_cast<float>(std::max(0.0, style.shadow->distance) * eff_scale);
            const float blur = static_cast<float>(std::max(0.0, style.shadow->blur) * eff_scale);
            ox += dist * 0.65f + blur * 0.55f + 2.0f;
            oy += dist * 0.95f + blur * 0.55f + 2.0f;
        }
        pad_x = ox;
        pad_y = oy;
    };

    // Iteratively word/CJK-wrap and proportionally shrink font size until all lines fit inside safe area.
    float em_size = initial_em;
    std::vector<std::wstring> lines;
    for (int attempt = 0; attempt < 10; ++attempt) {
        const double eff_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
        float pad_x = 0.0f, pad_y = 0.0f;
        compute_effect_pad(eff_scale, pad_x, pad_y);
        const float max_glyph_w = std::max(12.0f, safe_w - pad_x);

        float max_line_w = 0.0f;
        bool had_oversize = false;
        lines = wrap_paragraphs(raw_lines, family.get(), font_style, em_size, max_glyph_w, max_line_w, had_oversize);

        const float line_h = em_size * 1.24f;
        const float total_h = line_h * static_cast<float>(lines.size()) + pad_y;
        const bool w_ok = (!had_oversize) && (max_line_w <= max_glyph_w + 0.5f);
        const bool h_ok = (total_h <= safe_h + 0.5f);
        if (w_ok && h_ok) break;
        if (em_size <= 8.05f) break;

        float shrink = 0.88f;
        if (max_line_w > max_glyph_w && max_line_w > 1.0f) {
            shrink = std::min(shrink, (max_glyph_w / max_line_w) * 0.94f);
        }
        if (total_h > safe_h && total_h > 1.0f) {
            shrink = std::min(shrink, (safe_h / total_h) * 0.94f);
        }
        em_size = std::max(8.0f, em_size * std::clamp(shrink, 0.50f, 0.92f));
    }

    const double final_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
    const float line_height = em_size * 1.24f;
    const float total_h = line_height * static_cast<float>(lines.size());
    const float cx = static_cast<float>(style.x * static_cast<double>(out_w));
    const float cy = static_cast<float>(style.y * static_cast<double>(out_h));
    const float top_y = cy - total_h * 0.5f;

    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap | Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);

    const bool use_karaoke = (highlight_word_idx >= 0 && highlight_color != nullptr);
    Gdiplus::GraphicsPath path(Gdiplus::FillModeWinding);
    Gdiplus::GraphicsPath norm_path(Gdiplus::FillModeWinding);
    Gdiplus::GraphicsPath hl_path(Gdiplus::FillModeWinding);
    int global_tok_idx = 0;

    for (size_t i = 0; i < lines.size(); ++i) {
        if (lines[i].empty()) continue;
        Gdiplus::GraphicsPath line_path(Gdiplus::FillModeWinding);
        line_path.AddString(lines[i].c_str(), static_cast<INT>(lines[i].size()), family.get(), font_style, em_size, Gdiplus::PointF(0.0f, 0.0f), &sf);
        Gdiplus::RectF lrc{};
        if (line_path.GetBounds(&lrc) != Gdiplus::Ok || lrc.Width <= 0.0f) continue;
        const float ly = top_y + (static_cast<float>(i) + 0.5f) * line_height;
        const float dx = cx - (lrc.X + lrc.Width * 0.5f);
        const float dy = ly - (lrc.Y + lrc.Height * 0.5f);

        if (!use_karaoke) {
            Gdiplus::Matrix lm;
            lm.Translate(dx, dy);
            line_path.Transform(&lm);
            path.AddPath(&line_path, FALSE);
        } else {
            const auto line_tokens = tokenize_wide_line(lines[i]);
            std::wstring prefix;
            for (const auto& tok : line_tokens) {
                std::wstring with_space = prefix;
                if (!with_space.empty() && tok.space_before) with_space.push_back(L' ');
                const std::wstring prefix_and_tok = with_space + tok.text;
                const float tok_w = measure_line_width(tok.text, family.get(), font_style, em_size);
                const float end_w = measure_line_width(prefix_and_tok, family.get(), font_style, em_size);
                const float x_off = with_space.empty() ? 0.0f : std::max(0.0f, end_w - tok_w);

                Gdiplus::GraphicsPath tpath(Gdiplus::FillModeWinding);
                tpath.AddString(tok.text.c_str(), static_cast<INT>(tok.text.size()), family.get(), font_style, em_size, Gdiplus::PointF(x_off, 0.0f), &sf);
                Gdiplus::Matrix lm;
                lm.Translate(dx, dy);
                tpath.Transform(&lm);
                if (global_tok_idx == highlight_word_idx) {
                    if (extra && extra->hl_scale > 1.005) {
                        Gdiplus::RectF hrc{};
                        if (tpath.GetBounds(&hrc) == Gdiplus::Ok && hrc.Width > 0.5f && hrc.Height > 0.5f) {
                            const float hcx = hrc.X + hrc.Width * 0.5f;
                            const float hcy = hrc.Y + hrc.Height * 0.5f;
                            const float hs = static_cast<float>(std::clamp(extra->hl_scale, 0.85, 1.35));
                            Gdiplus::Matrix hm;
                            hm.Translate(hcx, hcy);
                            hm.Scale(hs, hs);
                            hm.Translate(-hcx, -hcy);
                            tpath.Transform(&hm);
                        }
                    }
                    path.AddPath(&tpath, FALSE);
                    hl_path.AddPath(&tpath, FALSE);
                } else {
                    path.AddPath(&tpath, FALSE);
                    norm_path.AddPath(&tpath, FALSE);
                }
                prefix = prefix_and_tok;
                ++global_tok_idx;
            }
        }
    }

    // Hard safety-box guarantee: account for outline stroke + drop shadow halo so no pixel is clipped at canvas edges.
    float outline_half = 0.0f;
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        outline_half = static_cast<float>(std::max(1.0, style.outline->width * final_scale * 2.0)) * 0.5f + 1.0f;
    }
    float sh_left = 0.0f, sh_right = 0.0f, sh_top = 0.0f, sh_bottom = 0.0f;
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        const float dist = static_cast<float>(std::max(0.0, style.shadow->distance) * final_scale);
        const float blur = static_cast<float>(std::max(0.0, style.shadow->blur) * final_scale);
        const float bdx = dist * 0.55f;
        const float bdy = dist * 0.85f;
        const float halo = blur * 0.25f;
        sh_left = std::max(0.0f, -(bdx - halo));
        sh_right = std::max(0.0f, bdx + halo);
        sh_top = std::max(0.0f, -(bdy - halo));
        sh_bottom = std::max(0.0f, bdy + halo);
    }

    Gdiplus::RectF bounds{};
    if (path.GetBounds(&bounds) == Gdiplus::Ok && bounds.Width > 0.5f && bounds.Height > 0.5f) {
        const float max_inner_w = std::max(8.0f, static_cast<float>(out_w) - 2.0f * margin_x - 2.0f * outline_half - sh_left - sh_right);
        const float max_inner_h = std::max(8.0f, static_cast<float>(out_h) - 2.0f * margin_y - 2.0f * outline_half - sh_top - sh_bottom);
        if (bounds.Width > max_inner_w || bounds.Height > max_inner_h) {
            const float s = std::min(max_inner_w / bounds.Width, max_inner_h / bounds.Height);
            const float bcx = bounds.X + bounds.Width * 0.5f;
            const float bcy = bounds.Y + bounds.Height * 0.5f;
            Gdiplus::Matrix sm;
            sm.Translate(bcx, bcy);
            sm.Scale(s, s);
            sm.Translate(-bcx, -bcy);
            path.Transform(&sm);
            if (use_karaoke) {
                norm_path.Transform(&sm);
                hl_path.Transform(&sm);
            }
            path.GetBounds(&bounds);
        }
        const float eff_left = bounds.X - outline_half - sh_left;
        const float eff_right = bounds.X + bounds.Width + outline_half + sh_right;
        const float eff_top = bounds.Y - outline_half - sh_top;
        const float eff_bottom = bounds.Y + bounds.Height + outline_half + sh_bottom;
        float shift_x = 0.0f;
        float shift_y = 0.0f;
        if (eff_left < margin_x) shift_x = margin_x - eff_left;
        else if (eff_right > static_cast<float>(out_w) - margin_x) shift_x = (static_cast<float>(out_w) - margin_x) - eff_right;
        if (eff_top < margin_y) shift_y = margin_y - eff_top;
        else if (eff_bottom > static_cast<float>(out_h) - margin_y) shift_y = (static_cast<float>(out_h) - margin_y) - eff_bottom;
        if (std::abs(shift_x) > 0.25f || std::abs(shift_y) > 0.25f) {
            Gdiplus::Matrix tm;
            tm.Translate(shift_x, shift_y);
            path.Transform(&tm);
            if (use_karaoke) {
                norm_path.Transform(&tm);
                hl_path.Transform(&tm);
            }
        }
    }

    // 0. Optional rounded pill background behind shadow/outline/glyphs (Wave 2 viral caption templates)
    if (extra && extra->pill_bg && extra->pill_color.a > 0.01) {
        Gdiplus::RectF pb{};
        if (path.GetBounds(&pb) == Gdiplus::Ok && pb.Width > 0.5f && pb.Height > 0.5f) {
            const float pad_x = std::max(8.0f, em_size * 0.42f) + outline_half;
            const float pad_y = std::max(4.0f, em_size * 0.24f) + outline_half;
            const float rx0 = std::max(2.0f, pb.X - pad_x);
            const float ry0 = std::max(2.0f, pb.Y - pad_y);
            const float rx1 = std::min(static_cast<float>(out_w) - 2.0f, pb.X + pb.Width + pad_x);
            const float ry1 = std::min(static_cast<float>(out_h) - 2.0f, pb.Y + pb.Height + pad_y);
            const float rw = std::max(4.0f, rx1 - rx0);
            const float rh = std::max(4.0f, ry1 - ry0);
            const float rad = std::clamp(static_cast<float>(extra->pill_radius * final_scale), 0.0f, std::min(rw, rh) * 0.49f);
            Gdiplus::GraphicsPath pill;
            if (rad > 0.5f) {
                const float d = rad * 2.0f;
                pill.AddArc(rx0, ry0, d, d, 180.0f, 90.0f);
                pill.AddArc(rx1 - d, ry0, d, d, 270.0f, 90.0f);
                pill.AddArc(rx1 - d, ry1 - d, d, d, 0.0f, 90.0f);
                pill.AddArc(rx0, ry1 - d, d, d, 90.0f, 90.0f);
                pill.CloseFigure();
            } else {
                pill.AddRectangle(Gdiplus::RectF(rx0, ry0, rw, rh));
            }
            Gdiplus::SolidBrush pill_brush(Gdiplus::Color(
                to_u8(extra->pill_color.a),
                to_u8(extra->pill_color.r),
                to_u8(extra->pill_color.g),
                to_u8(extra->pill_color.b)
            ));
            g.FillPath(&pill_brush, &pill);
        }
    }

    // 1. Optional drop shadow (multi-tap soft halo + offset)
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        const auto& sh = *style.shadow;
        const float dist = static_cast<float>(std::max(0.0, sh.distance) * final_scale);
        const float blur = static_cast<float>(std::max(0.0, sh.blur) * final_scale);
        const float base_dx = dist * 0.55f;
        const float base_dy = dist * 0.85f;
        const int taps = blur > 1.5f ? 5 : 1;
        const float tap_alpha = static_cast<float>(std::clamp(sh.opacity, 0.0, 1.0)) / static_cast<float>(taps);
        const Gdiplus::Color sh_col(
            to_u8(tap_alpha * sh.color.a),
            to_u8(sh.color.r),
            to_u8(sh.color.g),
            to_u8(sh.color.b)
        );
        Gdiplus::SolidBrush sh_brush(sh_col);
        static constexpr float kOff[5][2] = {{0.0f, 0.0f}, {-0.6f, 0.0f}, {0.6f, 0.0f}, {0.0f, -0.6f}, {0.0f, 0.6f}};
        for (int t = 0; t < taps; ++t) {
            Gdiplus::Matrix m;
            m.Translate(base_dx + kOff[t][0] * blur * 0.35f, base_dy + kOff[t][1] * blur * 0.35f);
            Gdiplus::GraphicsPath sp;
            sp.AddPath(&path, FALSE);
            sp.Transform(&m);
            g.FillPath(&sh_brush, &sp);
        }
    }

    // 2. Optional rounded vector outline (drawn before fill so interior stays sharp)
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        const auto& o = *style.outline;
        const float pen_w = static_cast<float>(std::max(1.0, o.width * final_scale * 2.0));
        Gdiplus::Pen pen(Gdiplus::Color(to_u8(o.color.a), to_u8(o.color.r), to_u8(o.color.g), to_u8(o.color.b)), pen_w);
        pen.SetLineJoin(Gdiplus::LineJoinRound);
        g.DrawPath(&pen, &path);
    }

    // 3. Main crisp fill (splits active karaoke word into highlight_color when enabled)
    Gdiplus::SolidBrush brush(Gdiplus::Color(to_u8(style.color.a), to_u8(style.color.r), to_u8(style.color.g), to_u8(style.color.b)));
    if (use_karaoke) {
        g.FillPath(&brush, &norm_path);
        Gdiplus::SolidBrush hl_brush(Gdiplus::Color(
            to_u8(highlight_color->a), to_u8(highlight_color->r),
            to_u8(highlight_color->g), to_u8(highlight_color->b)
        ));
        g.FillPath(&hl_brush, &hl_path);
    } else {
        g.FillPath(&brush, &path);
    }

    // 4. Lock bits and convert PARGB (BGRA premultiplied) -> Straight RGBA8 for WGSL compositor
    pargb_bitmap_to_rgba(bmp, out_w, out_h, rgba);
    return rgba;
}

struct WideGraphemeUnit {
    std::wstring glyph;
    bool is_space = false;
};

std::vector<WideGraphemeUnit> split_wide_graphemes(const std::wstring& line) {
    std::vector<WideGraphemeUnit> units;
    units.reserve(line.size());
    for (size_t i = 0; i < line.size(); ++i) {
        const wchar_t wc = line[i];
        if (wc >= 0xD800 && wc <= 0xDBFF && i + 1 < line.size()) {
            const wchar_t wc2 = line[i + 1];
            if (wc2 >= 0xDC00 && wc2 <= 0xDFFF) {
                std::wstring pair;
                pair.push_back(wc);
                pair.push_back(wc2);
                units.push_back({std::move(pair), false});
                ++i;
                continue;
            }
        }
        units.push_back({std::wstring(1, wc), wc == L' ' || wc == L'\t'});
    }
    return units;
}

std::vector<uint8_t> rasterize_animated_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    double p
) {
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;

    const std::string& anim = *style.animation;
    const bool is_cross = (anim == "cross_slide");
    const bool has_secondary = is_cross && style.secondary_text.has_value() && !style.secondary_text->empty();
    const std::string& active_text = (has_secondary && p >= 0.5) ? *style.secondary_text : style.text;
    if (active_text.empty()) return rgba;

    auto& rt = gdiplus_runtime();
    if (!rt.ok) return rgba;
    std::lock_guard<std::mutex> lk(rt.mu);

    Gdiplus::Bitmap bmp(static_cast<INT>(out_w), static_cast<INT>(out_h), PixelFormat32bppPARGB);
    if (bmp.GetLastStatus() != Gdiplus::Ok) return rgba;

    Gdiplus::Graphics g(&bmp);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
    g.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHighQuality);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintAntiAliasGridFit);
    g.Clear(Gdiplus::Color(0, 0, 0, 0));

    const double base_scale = static_cast<double>(out_h) / 1080.0;
    const double out_aspect = static_cast<double>(out_w) / std::max<double>(1.0, static_cast<double>(out_h));
    const double narrow_factor = (out_aspect < 1.35)
        ? std::clamp(std::sqrt(out_aspect / (16.0 / 9.0)), 0.56, 1.0)
        : 1.0;
    const double initial_scale = base_scale * narrow_factor;
    const float initial_em = static_cast<float>(std::clamp(style.size * initial_scale, 8.0, static_cast<double>(out_h) * 0.80));
    const INT font_style = style.bold ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular;
    auto family = resolve_font_family(style.font_name, contains_non_ascii(active_text));
    if (!family || !family->IsAvailable()) return rgba;

    std::vector<std::wstring> raw_lines;
    {
        std::istringstream iss(active_text);
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            raw_lines.push_back(utf8_to_wide(line));
        }
        if (raw_lines.empty()) raw_lines.push_back(utf8_to_wide(active_text));
    }

    const float safe_w = static_cast<float>(out_w) * 0.88f;
    const float safe_h = static_cast<float>(out_h) * 0.86f;
    const float margin_x = static_cast<float>(out_w) * 0.055f;
    const float margin_y = static_cast<float>(out_h) * 0.045f;

    float em_size = initial_em;
    std::vector<std::wstring> lines;
    for (int attempt = 0; attempt < 10; ++attempt) {
        const double eff_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
        float pad_x = 0.0f, pad_y = 0.0f;
        if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
            const float pen_w = static_cast<float>(std::max(1.0, style.outline->width * eff_scale * 2.0));
            pad_x += pen_w + 2.0f;
            pad_y += pen_w + 2.0f;
        }
        if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
            const float dist = static_cast<float>(std::max(0.0, style.shadow->distance) * eff_scale);
            const float blur = static_cast<float>(std::max(0.0, style.shadow->blur) * eff_scale);
            pad_x += dist * 0.65f + blur * 0.55f + 2.0f;
            pad_y += dist * 0.95f + blur * 0.55f + 2.0f;
        }
        const float max_glyph_w = std::max(12.0f, safe_w - pad_x);
        float max_line_w = 0.0f;
        bool had_oversize = false;
        lines = wrap_paragraphs(raw_lines, family.get(), font_style, em_size, max_glyph_w, max_line_w, had_oversize);

        const float line_h = em_size * 1.24f;
        const float total_h = line_h * static_cast<float>(lines.size()) + pad_y;
        if ((!had_oversize && max_line_w <= max_glyph_w + 0.5f) && (total_h <= safe_h + 0.5f)) break;
        if (em_size <= 8.05f) break;
        float shrink = 0.88f;
        if (max_line_w > max_glyph_w && max_line_w > 1.0f) shrink = std::min(shrink, (max_glyph_w / max_line_w) * 0.94f);
        if (total_h > safe_h && total_h > 1.0f) shrink = std::min(shrink, (safe_h / total_h) * 0.94f);
        em_size = std::max(8.0f, em_size * std::clamp(shrink, 0.50f, 0.92f));
    }

    const double final_scale = initial_scale * (static_cast<double>(em_size) / std::max(1.0f, initial_em));
    const float line_height = em_size * 1.24f;
    const float total_h = line_height * static_cast<float>(lines.size());
    const float cx = static_cast<float>(style.x * static_cast<double>(out_w));
    const float cy = static_cast<float>(style.y * static_cast<double>(out_h));
    const float top_y = cy - total_h * 0.5f;

    Gdiplus::StringFormat sf(Gdiplus::StringFormat::GenericTypographic());
    sf.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap | Gdiplus::StringFormatFlagsNoClip | Gdiplus::StringFormatFlagsMeasureTrailingSpaces);

    auto draw_styled_path = [&](const Gdiplus::GraphicsPath& pth, double alpha_mul, bool skip_fill = false, float extra_outline_w = 0.0f, const RGBA* override_outline = nullptr) {
        const double am = std::clamp(alpha_mul, 0.0, 1.0);
        if (am <= 0.005) return;
        if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
            const auto& sh = *style.shadow;
            const float dist = static_cast<float>(std::max(0.0, sh.distance) * final_scale);
            const float blur = static_cast<float>(std::max(0.0, sh.blur) * final_scale);
            const float base_dx = dist * 0.55f;
            const float base_dy = dist * 0.85f;
            const int taps = blur > 1.5f ? 5 : 1;
            const float tap_alpha = static_cast<float>(std::clamp(sh.opacity * am, 0.0, 1.0)) / static_cast<float>(taps);
            Gdiplus::SolidBrush sh_brush(Gdiplus::Color(to_u8(tap_alpha * sh.color.a), to_u8(sh.color.r), to_u8(sh.color.g), to_u8(sh.color.b)));
            static constexpr float kOff[5][2] = {{0.0f, 0.0f}, {-0.6f, 0.0f}, {0.6f, 0.0f}, {0.0f, -0.6f}, {0.0f, 0.6f}};
            for (int t = 0; t < taps; ++t) {
                Gdiplus::Matrix m;
                m.Translate(base_dx + kOff[t][0] * blur * 0.35f, base_dy + kOff[t][1] * blur * 0.35f);
                Gdiplus::GraphicsPath sp;
                sp.AddPath(&pth, FALSE);
                sp.Transform(&m);
                g.FillPath(&sh_brush, &sp);
            }
        }
        if ((style.outline.has_value() && style.outline->on && style.outline->width > 0.05) || extra_outline_w > 0.1f) {
            const RGBA& oc = override_outline ? *override_outline : ((style.outline.has_value() && style.outline->on) ? style.outline->color : style.color);
            const float base_ow = (style.outline.has_value() && style.outline->on) ? static_cast<float>(std::max(1.0, style.outline->width * final_scale * 2.0)) : 0.0f;
            const float pen_w = std::max(base_ow, extra_outline_w);
            if (pen_w > 0.1f) {
                Gdiplus::Pen pen(Gdiplus::Color(to_u8(oc.a * am), to_u8(oc.r), to_u8(oc.g), to_u8(oc.b)), pen_w);
                pen.SetLineJoin(Gdiplus::LineJoinRound);
                g.DrawPath(&pen, &pth);
            }
        }
        if (!skip_fill) {
            Gdiplus::SolidBrush brush(Gdiplus::Color(to_u8(style.color.a * am), to_u8(style.color.r), to_u8(style.color.g), to_u8(style.color.b)));
            g.FillPath(&brush, &pth);
        }
    };

    // Build centered & safe-box fitted base path, plus optional per-character metrics.
    Gdiplus::GraphicsPath base_path(Gdiplus::FillModeWinding);
    struct CharPlacement {
        std::wstring glyph;
        float x0 = 0.0f;
        float line_dy = 0.0f;
        float line_cx = 0.0f;
        float char_cx = 0.0f;
        float char_cy = 0.0f;
        int visible_idx = 0;
    };
    std::vector<CharPlacement> char_units;
    int total_visible_chars = 0;

    for (size_t i = 0; i < lines.size(); ++i) {
        if (lines[i].empty()) continue;
        Gdiplus::GraphicsPath line_path(Gdiplus::FillModeWinding);
        line_path.AddString(lines[i].c_str(), static_cast<INT>(lines[i].size()), family.get(), font_style, em_size, Gdiplus::PointF(0.0f, 0.0f), &sf);
        Gdiplus::RectF lrc{};
        if (line_path.GetBounds(&lrc) != Gdiplus::Ok || lrc.Width <= 0.0f) continue;
        const float ly = top_y + (static_cast<float>(i) + 0.5f) * line_height;
        const float dx = cx - (lrc.X + lrc.Width * 0.5f);
        const float dy = ly - (lrc.Y + lrc.Height * 0.5f);

        Gdiplus::Matrix lm;
        lm.Translate(dx, dy);
        line_path.Transform(&lm);
        base_path.AddPath(&line_path, FALSE);

        const auto units = split_wide_graphemes(lines[i]);
        std::wstring prefix;
        for (const auto& u : units) {
            const float cw = measure_line_width(u.glyph, family.get(), font_style, em_size);
            const std::wstring next_prefix = prefix + u.glyph;
            const float end_w = measure_line_width(next_prefix, family.get(), font_style, em_size);
            const float gx_rel = prefix.empty() ? 0.0f : std::max(0.0f, end_w - cw);
            if (!u.is_space) {
                Gdiplus::GraphicsPath cp_test(Gdiplus::FillModeWinding);
                cp_test.AddString(u.glyph.c_str(), static_cast<INT>(u.glyph.size()), family.get(), font_style, em_size, Gdiplus::PointF(dx + gx_rel, dy), &sf);
                Gdiplus::RectF crc{};
                float ccx = dx + gx_rel + cw * 0.5f;
                float ccy = ly;
                if (cp_test.GetBounds(&crc) == Gdiplus::Ok && crc.Width > 0.1f) {
                    ccx = crc.X + crc.Width * 0.5f;
                    ccy = crc.Y + crc.Height * 0.5f;
                }
                char_units.push_back({u.glyph, dx + gx_rel, dy, cx, ccx, ccy, total_visible_chars++});
            }
            prefix = next_prefix;
        }
    }

    Gdiplus::RectF bounds{};
    if (base_path.GetBounds(&bounds) != Gdiplus::Ok || bounds.Width <= 0.5f || bounds.Height <= 0.5f) {
        return rgba;
    }

    // Apply safety shrink/clamp identical to static text_renderer
    float extra_scale_fit = 1.0f;
    float fit_shift_x = 0.0f;
    float fit_shift_y = 0.0f;
    {
        const float max_inner_w = std::max(8.0f, static_cast<float>(out_w) - 2.0f * margin_x - 8.0f);
        const float max_inner_h = std::max(8.0f, static_cast<float>(out_h) - 2.0f * margin_y - 8.0f);
        if (bounds.Width > max_inner_w || bounds.Height > max_inner_h) {
            extra_scale_fit = std::min(max_inner_w / bounds.Width, max_inner_h / bounds.Height);
            const float bcx = bounds.X + bounds.Width * 0.5f;
            const float bcy = bounds.Y + bounds.Height * 0.5f;
            Gdiplus::Matrix sm;
            sm.Translate(bcx, bcy);
            sm.Scale(extra_scale_fit, extra_scale_fit);
            sm.Translate(-bcx, -bcy);
            base_path.Transform(&sm);
            base_path.GetBounds(&bounds);
        }
        if (bounds.X < margin_x) fit_shift_x = margin_x - bounds.X;
        else if (bounds.GetRight() > static_cast<float>(out_w) - margin_x) fit_shift_x = (static_cast<float>(out_w) - margin_x) - bounds.GetRight();
        if (bounds.Y < margin_y) fit_shift_y = margin_y - bounds.Y;
        else if (bounds.GetBottom() > static_cast<float>(out_h) - margin_y) fit_shift_y = (static_cast<float>(out_h) - margin_y) - bounds.GetBottom();
        if (std::abs(fit_shift_x) > 0.25f || std::abs(fit_shift_y) > 0.25f) {
            Gdiplus::Matrix tm;
            tm.Translate(fit_shift_x, fit_shift_y);
            base_path.Transform(&tm);
            base_path.GetBounds(&bounds);
        }
    }

    const float fitted_em = em_size * extra_scale_fit;
    const float bcx = bounds.X + bounds.Width * 0.5f;
    const float bcy = bounds.Y + bounds.Height * 0.5f;
    const RGBA accent_col = style.animation_accent.value_or(RGBA{1.0, 0.84, 0.12, 0.96});
    int post_blur_radius = 0;

    if (anim == "mask_reveal") {
        const double e = ease_out_cubic(p);
        const float clip_pad = std::max(12.0f, fitted_em * 0.35f);
        const Gdiplus::RectF clip_rc(
            bounds.X - clip_pad,
            bounds.Y - clip_pad,
            bounds.Width + clip_pad * 2.0f,
            bounds.Height + clip_pad * 2.0f
        );
        g.SetClip(clip_rc);
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(0.0f, static_cast<float>((1.0 - e) * (bounds.Height * 0.92f + fitted_em * 0.28f)));
        pth.Transform(&m);
        draw_styled_path(pth, 0.18 + 0.82 * e);
        g.ResetClip();
    } else if (anim == "blur_reveal") {
        const double e = ease_out_cubic(p);
        const float sc = static_cast<float>(1.0 + (1.0 - e) * 0.14);
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(bcx, bcy);
        m.Scale(sc, sc);
        m.Translate(-bcx, -bcy);
        pth.Transform(&m);
        draw_styled_path(pth, 0.28 + 0.72 * ease_out_quad(p));
        post_blur_radius = static_cast<int>(std::lround((1.0 - e) * std::clamp(fitted_em * 0.26, 5.0, 26.0)));
    } else if (anim == "tracking_expand") {
        const double e = ease_out_quint(p);
        const float extra_gap = static_cast<float>((1.0 - e) * fitted_em * 0.36);
        const float max_half_w = (static_cast<float>(out_w) * 0.46f);
        const float orig_half_w = std::max(1.0f, bounds.Width * 0.5f);
        const float spread_scale = std::min(1.0f, max_half_w / std::max(1.0f, orig_half_w + extra_gap * std::max<float>(1.0f, static_cast<float>(char_units.size()) * 0.5f)));
        Gdiplus::GraphicsPath pth(Gdiplus::FillModeWinding);
        const float mid_idx = (static_cast<float>(std::max(1, total_visible_chars)) - 1.0f) * 0.5f;
        for (const auto& cu : char_units) {
            const float cx_adj = cu.x0 + fit_shift_x;
            const float cy_adj = cu.line_dy + fit_shift_y;
            const float offset_x = (static_cast<float>(cu.visible_idx) - mid_idx) * extra_gap * spread_scale;
            Gdiplus::GraphicsPath gp(Gdiplus::FillModeWinding);
            gp.AddString(cu.glyph.c_str(), static_cast<INT>(cu.glyph.size()), family.get(), font_style, fitted_em, Gdiplus::PointF(cx_adj + offset_x, cy_adj), &sf);
            pth.AddPath(&gp, FALSE);
        }
        draw_styled_path(pth, 0.25 + 0.75 * ease_out_quad(p));
    } else if (anim == "bounce_drop") {
        const double eb = ease_out_bounce(p);
        const float drop_dist = std::max(fitted_em * 1.4f, static_cast<float>(out_h) * 0.28f);
        const float dy = -static_cast<float>(1.0 - eb) * drop_dist;
        // Brief squash right as it lands near p=0.37 and subtle settle
        const double squash_pulse = std::exp(-std::pow((p - 0.38) * 14.0, 2.0));
        const float sy = static_cast<float>(1.0 - 0.10 * squash_pulse);
        const float sx = static_cast<float>(1.0 + 0.08 * squash_pulse);
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(bcx, bcy + dy);
        m.Scale(sx, sy);
        m.Translate(-bcx, -bcy);
        pth.Transform(&m);
        draw_styled_path(pth, std::clamp(p * 4.5, 0.25, 1.0));
    } else if (anim == "rapid_zoom") {
        float sc = 1.0f;
        double alpha_mul = 1.0;
        if (p < 0.42) {
            const double t1 = ease_out_quint(p / 0.42);
            sc = static_cast<float>(2.45 - 1.52 * t1);
            alpha_mul = 0.25 + 0.75 * t1;
            post_blur_radius = static_cast<int>(std::lround((1.0 - t1) * 10.0));
        } else {
            const double t2 = ease_out_back((p - 0.42) / 0.58);
            sc = static_cast<float>(0.93 + 0.07 * t2);
        }
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(bcx, bcy);
        m.Scale(sc, sc);
        m.Translate(-bcx, -bcy);
        pth.Transform(&m);
        draw_styled_path(pth, alpha_mul);
    } else if (anim == "highlight_underline") {
        const double text_e = ease_out_cubic(std::clamp(p / 0.48, 0.0, 1.0));
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(0.0f, static_cast<float>((1.0 - text_e) * fitted_em * 0.24));
        pth.Transform(&m);
        draw_styled_path(pth, 0.25 + 0.75 * text_e);

        const double bar_e = ease_in_out_cubic(std::clamp((p - 0.16) / 0.84, 0.0, 1.0));
        if (bar_e > 0.01) {
            const float bar_h = std::max(3.5f, fitted_em * 0.11f);
            const float bar_w = std::max(2.0f, bounds.Width * 1.04f * static_cast<float>(bar_e));
            const float bx = bounds.X - bounds.Width * 0.02f;
            const float by = std::min(static_cast<float>(out_h) - bar_h - 4.0f, bounds.GetBottom() + std::max(4.0f, fitted_em * 0.10f));
            const float rad = bar_h * 0.48f;
            Gdiplus::GraphicsPath bar;
            const float d = std::min(bar_w, rad * 2.0f);
            if (d > 1.5f && bar_w > d * 1.2f) {
                bar.AddArc(bx, by, d, bar_h, 90.0f, 180.0f);
                bar.AddArc(bx + bar_w - d, by, d, bar_h, 270.0f, 180.0f);
                bar.CloseFigure();
            } else {
                bar.AddRectangle(Gdiplus::RectF(bx, by, bar_w, bar_h));
            }
            Gdiplus::SolidBrush bar_brush(Gdiplus::Color(to_u8(accent_col.a), to_u8(accent_col.r), to_u8(accent_col.g), to_u8(accent_col.b)));
            g.FillPath(&bar_brush, &bar);
        }
    } else if (anim == "char_stagger") {
        const int n = std::max(1, total_visible_chars);
        for (const auto& cu : char_units) {
            const double start_t = (static_cast<double>(cu.visible_idx) / static_cast<double>(n)) * 0.56;
            const double local_p = std::clamp((p - start_t) / 0.44, 0.0, 1.0);
            if (local_p <= 0.005) continue;
            const double ce = ease_out_cubic(local_p);
            const float c_sc = static_cast<float>(0.80 + 0.20 * ce);
            const float c_dy = static_cast<float>((1.0 - ce) * fitted_em * 0.45);
            Gdiplus::GraphicsPath gp(Gdiplus::FillModeWinding);
            gp.AddString(cu.glyph.c_str(), static_cast<INT>(cu.glyph.size()), family.get(), font_style, fitted_em, Gdiplus::PointF(cu.x0 + fit_shift_x, cu.line_dy + fit_shift_y), &sf);
            Gdiplus::Matrix m;
            m.Translate(cu.char_cx + fit_shift_x, cu.char_cy + fit_shift_y + c_dy);
            m.Scale(c_sc, c_sc);
            m.Translate(-(cu.char_cx + fit_shift_x), -(cu.char_cy + fit_shift_y));
            gp.Transform(&m);
            draw_styled_path(gp, ce);
        }
    } else if (anim == "wave_motion") {
        constexpr double kTwoPi = 6.283185307179586;
        const bool loop = style.animation_loop.value_or(false);
        const double env = loop ? 1.0 : std::sin(p * 3.141592653589793);
        const float amp = fitted_em * 0.26f * static_cast<float>(env);
        Gdiplus::GraphicsPath pth(Gdiplus::FillModeWinding);
        for (const auto& cu : char_units) {
            const double phase = p * kTwoPi * (loop ? 1.0 : 1.5) - static_cast<double>(cu.visible_idx) * 0.62;
            const float c_dy = static_cast<float>(std::sin(phase)) * amp;
            const float rot = static_cast<float>(std::cos(phase) * 7.5 * env);
            Gdiplus::GraphicsPath gp(Gdiplus::FillModeWinding);
            gp.AddString(cu.glyph.c_str(), static_cast<INT>(cu.glyph.size()), family.get(), font_style, fitted_em, Gdiplus::PointF(cu.x0 + fit_shift_x, cu.line_dy + fit_shift_y), &sf);
            Gdiplus::Matrix m;
            m.Translate(cu.char_cx + fit_shift_x, cu.char_cy + fit_shift_y + c_dy);
            m.Rotate(rot);
            m.Translate(-(cu.char_cx + fit_shift_x), -(cu.char_cy + fit_shift_y));
            gp.Transform(&m);
            pth.AddPath(&gp, FALSE);
        }
        draw_styled_path(pth, loop ? 1.0 : std::clamp(p * 5.0 + 0.2, 0.25, 1.0));
    } else if (anim == "outline_fill") {
        const double stroke_e = ease_out_cubic(std::clamp(p / 0.55, 0.0, 1.0));
        const float outline_w = std::max(2.0f, fitted_em * 0.05f) * static_cast<float>(stroke_e);
        const RGBA stroke_col = style.animation_accent.value_or(style.color);
        draw_styled_path(base_path, stroke_e, true, outline_w, &stroke_col);

        const double fill_e = ease_in_out_cubic(std::clamp((p - 0.35) / 0.65, 0.0, 1.0));
        if (fill_e > 0.01) {
            const float pad = std::max(8.0f, outline_w * 2.0f);
            g.SetClip(Gdiplus::RectF(bounds.X - pad, bounds.Y - pad, (bounds.Width + pad * 2.0f) * static_cast<float>(fill_e), bounds.Height + pad * 2.0f));
            draw_styled_path(base_path, 1.0, false);
            g.ResetClip();
        }
    } else if (anim == "cross_slide") {
        const float slide_dist = std::max(fitted_em * 2.2f, bounds.Width * 0.65f);
        if (has_secondary) {
            if (p < 0.5) {
                const double t1 = ease_in_cubic(p / 0.5);
                Gdiplus::GraphicsPath pth;
                pth.AddPath(&base_path, FALSE);
                Gdiplus::Matrix m;
                m.Translate(-static_cast<float>(t1) * slide_dist, 0.0f);
                pth.Transform(&m);
                draw_styled_path(pth, 1.0 - t1);
            } else {
                const double t2 = ease_out_quint((p - 0.5) / 0.5);
                Gdiplus::GraphicsPath pth;
                pth.AddPath(&base_path, FALSE);
                Gdiplus::Matrix m;
                m.Translate(static_cast<float>(1.0 - t2) * slide_dist, 0.0f);
                pth.Transform(&m);
                draw_styled_path(pth, t2);
            }
        } else {
            const double e = ease_out_quint(p);
            const float offset = static_cast<float>(1.0 - e) * slide_dist;
            if (offset > 1.0f) {
                Gdiplus::GraphicsPath ghost;
                ghost.AddPath(&base_path, FALSE);
                Gdiplus::Matrix gm;
                gm.Translate(-offset, 0.0f);
                ghost.Transform(&gm);
                draw_styled_path(ghost, 0.42 * (1.0 - e) + 0.25 * e);
            }
            Gdiplus::GraphicsPath pth;
            pth.AddPath(&base_path, FALSE);
            Gdiplus::Matrix m;
            m.Translate(offset, 0.0f);
            pth.Transform(&m);
            draw_styled_path(pth, 0.25 + 0.75 * e);
        }
    } else if (anim == "slice_split") {
        const double e = ease_out_quint(p);
        const float slide_dist = std::max(fitted_em * 1.6f, bounds.Width * 0.45f) * static_cast<float>(1.0 - e);
        const float clip_pad = std::max(16.0f, fitted_em * 0.4f);
        const float half_y = bcy;
        const double alpha = 0.22 + 0.78 * ease_out_quad(p);

        // Top half slides in from left
        g.SetClip(Gdiplus::RectF(0.0f, 0.0f, static_cast<float>(out_w), half_y));
        Gdiplus::GraphicsPath top_p;
        top_p.AddPath(&base_path, FALSE);
        Gdiplus::Matrix tm;
        tm.Translate(-slide_dist, 0.0f);
        top_p.Transform(&tm);
        draw_styled_path(top_p, alpha);
        g.ResetClip();

        // Bottom half slides in from right
        g.SetClip(Gdiplus::RectF(0.0f, half_y, static_cast<float>(out_w), static_cast<float>(out_h) - half_y));
        Gdiplus::GraphicsPath bot_p;
        bot_p.AddPath(&base_path, FALSE);
        Gdiplus::Matrix bm;
        bm.Translate(slide_dist, 0.0f);
        bot_p.Transform(&bm);
        draw_styled_path(bot_p, alpha);
        g.ResetClip();

        if (p < 0.92) {
            const double seam_alpha = std::sin(p * 3.141592653589793) * 0.85;
            Gdiplus::Pen seam(Gdiplus::Color(to_u8(seam_alpha * accent_col.a), to_u8(accent_col.r), to_u8(accent_col.g), to_u8(accent_col.b)), std::max(1.5f, fitted_em * 0.035f));
            g.DrawLine(&seam, bounds.X - clip_pad * 0.5f, half_y, bounds.GetRight() + clip_pad * 0.5f, half_y);
        }
    } else if (anim == "width_morph") {
        const double e = ease_out_back(p);
        const float sx = static_cast<float>(0.24 + 0.76 * e);
        const float sy = static_cast<float>(std::clamp(1.62 - 0.62 * e, 0.72, 1.65));
        Gdiplus::GraphicsPath pth;
        pth.AddPath(&base_path, FALSE);
        Gdiplus::Matrix m;
        m.Translate(bcx, bcy);
        m.Scale(sx, sy);
        m.Translate(-bcx, -bcy);
        pth.Transform(&m);
        draw_styled_path(pth, 0.25 + 0.75 * ease_out_quad(p));
    } else {
        draw_styled_path(base_path, 1.0);
    }

    pargb_bitmap_to_rgba(bmp, out_w, out_h, rgba);
    if (post_blur_radius > 0) {
        const int pad = post_blur_radius + 8;
        apply_separable_box_blur_roi_rgba(
            rgba, out_w, out_h,
            static_cast<int>(std::floor(bounds.X)) - pad * 2,
            static_cast<int>(std::floor(bounds.Y)) - pad * 2,
            static_cast<int>(std::ceil(bounds.GetRight())) + pad * 2,
            static_cast<int>(std::ceil(bounds.GetBottom())) + pad * 2,
            post_blur_radius
        );
    }
    return rgba;
}

#elif defined(__APPLE__)

// macOS CoreText + CoreGraphics full vector title & karaoke caption rasterizer
// (hardened for UTF-8/UTF-16 safety, iterative 88% safe-box auto-fit, outline, shadow & CJK karaoke parity).
std::vector<uint8_t> rasterize_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx = -1,
    const RGBA* highlight_color = nullptr,
    const CaptionRenderExtra* extra = nullptr
) {
    (void)extra;
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;

    const std::string clean_text = sanitize_utf8_text(style.text);
    const double base_scale = static_cast<double>(out_h) / 1080.0;
    const double out_aspect = static_cast<double>(out_w) / std::max<double>(1.0, static_cast<double>(out_h));
    const double narrow_factor = (out_aspect < 1.35)
        ? std::clamp(std::sqrt(out_aspect / (16.0 / 9.0)), 0.56, 1.0)
        : 1.0;
    const double initial_scale = base_scale * narrow_factor;
    const double initial_pt = std::clamp(style.size * initial_scale, 8.0, static_cast<double>(out_h) * 0.80);

    std::vector<uint8_t> premul(static_cast<size_t>(out_w) * out_h * 4, 0);
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    if (!cs) return rgba;
    CGContextRef ctx = CGBitmapContextCreate(
        premul.data(), out_w, out_h, 8, out_w * 4, cs,
        kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big
    );
    if (!ctx) {
        CGColorSpaceRelease(cs);
        return rgba;
    }

    const bool needs_cjk = contains_non_ascii_utf8(clean_text);
    const std::string fam = (style.font_name.empty() || style.font_name == "System" ||
                             (needs_cjk && (style.font_name == "Helvetica" || style.font_name == "Helvetica Neue")))
        ? "PingFang SC" : style.font_name;

    auto create_ct_font = [&](double pt) -> CTFontRef {
        CTFontRef f = nullptr;
        CFStringRef cf_fam = CFStringCreateWithCString(kCFAllocatorDefault, fam.c_str(), kCFStringEncodingUTF8);
        if (cf_fam) {
            f = CTFontCreateWithName(cf_fam, static_cast<CGFloat>(pt), nullptr);
            CFRelease(cf_fam);
        }
        if (!f) f = CTFontCreateWithName(CFSTR("PingFang SC"), static_cast<CGFloat>(pt), nullptr);
        if (!f) f = CTFontCreateWithName(CFSTR("Helvetica Neue"), static_cast<CGFloat>(pt), nullptr);
        if (!f) f = CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, static_cast<CGFloat>(pt), nullptr);
        if (style.bold && f) {
            CTFontRef bf = CTFontCreateCopyWithSymbolicTraits(f, static_cast<CGFloat>(pt), nullptr, kCTFontTraitBold, kCTFontTraitBold);
            if (bf) { CFRelease(f); f = bf; }
        }
        return f;
    };

    CFStringRef cf_text = CFStringCreateWithCString(kCFAllocatorDefault, clean_text.c_str(), kCFStringEncodingUTF8);
    if (!cf_text) {
        CGContextRelease(ctx);
        CGColorSpaceRelease(cs);
        return rgba;
    }

    auto utf8_to_utf16_units = [](const std::string& s, size_t byte_end) -> CFIndex {
        CFIndex u16 = 0;
        size_t i = 0;
        const size_t lim = std::min(byte_end, s.size());
        while (i < lim) {
            const unsigned char b = static_cast<unsigned char>(s[i]);
            uint32_t cp = 0;
            size_t len = 1;
            if ((b & 0x80u) == 0u) { cp = b; len = 1; }
            else if ((b & 0xE0u) == 0xC0u && i + 1 < lim) { cp = ((b & 0x1Fu) << 6) | (static_cast<unsigned char>(s[i + 1]) & 0x3Fu); len = 2; }
            else if ((b & 0xF0u) == 0xE0u && i + 2 < lim) { cp = ((b & 0x0Fu) << 12) | ((static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 6) | (static_cast<unsigned char>(s[i + 2]) & 0x3Fu); len = 3; }
            else if ((b & 0xF8u) == 0xF0u && i + 3 < lim) { cp = ((b & 0x07u) << 18) | ((static_cast<unsigned char>(s[i + 1]) & 0x3Fu) << 12) | ((static_cast<unsigned char>(s[i + 2]) & 0x3Fu) << 6) | (static_cast<unsigned char>(s[i + 3]) & 0x3Fu); len = 4; }
            u16 += (cp > 0xFFFFu) ? 2 : 1;
            i += len;
        }
        return u16;
    };

    CGFloat fill_comps[4] = {style.color.r, style.color.g, style.color.b, style.color.a};
    CGColorRef fill_col = CGColorCreate(cs, fill_comps);
    CTTextAlignment align = kCTTextAlignmentCenter;
    CTLineBreakMode lbm = kCTLineBreakByWordWrapping;
    CTParagraphStyleSetting psets[2] = {
        {kCTParagraphStyleSpecifierAlignment, sizeof(align), &align},
        {kCTParagraphStyleSpecifierLineBreakMode, sizeof(lbm), &lbm}
    };
    CTParagraphStyleRef pstyle = CTParagraphStyleCreate(psets, 2);

    const double safe_w = static_cast<double>(out_w) * 0.88;
    const double safe_h = static_cast<double>(out_h) * 0.86;
    double font_pt = initial_pt;

    CTFontRef chosen_font = nullptr;
    CFMutableAttributedStringRef chosen_attr = nullptr;
    CTFramesetterRef chosen_fs = nullptr;
    CGSize chosen_sz{0, 0};

    for (int attempt = 0; attempt < 10; ++attempt) {
        if (chosen_fs) { CFRelease(chosen_fs); chosen_fs = nullptr; }
        if (chosen_attr) { CFRelease(chosen_attr); chosen_attr = nullptr; }
        if (chosen_font) { CFRelease(chosen_font); chosen_font = nullptr; }

        const double eff_scale = initial_scale * (font_pt / std::max(1.0, initial_pt));
        double pad_x = 0.0, pad_y = 0.0;
        if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
            const double pen_w = std::max(1.0, style.outline->width * eff_scale * 2.0);
            pad_x += pen_w + 2.0;
            pad_y += pen_w + 2.0;
        }
        if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
            const double dist = std::max(0.0, style.shadow->distance) * eff_scale;
            const double blur = std::max(0.0, style.shadow->blur) * eff_scale;
            pad_x += dist * 0.65 + blur * 0.55 + 2.0;
            pad_y += dist * 0.95 + blur * 0.55 + 2.0;
        }
        const double max_glyph_w = std::max(12.0, safe_w - pad_x);
        const double max_glyph_h = std::max(12.0, safe_h - pad_y);

        chosen_font = create_ct_font(font_pt);
        chosen_attr = CFAttributedStringCreateMutable(kCFAllocatorDefault, 0);
        if (!chosen_font || !chosen_attr) break;

        CFAttributedStringReplaceString(chosen_attr, CFRangeMake(0, 0), cf_text);
        const CFRange full_range = CFRangeMake(0, CFAttributedStringGetLength(chosen_attr));
        CFAttributedStringSetAttribute(chosen_attr, full_range, kCTFontAttributeName, chosen_font);
        if (fill_col) CFAttributedStringSetAttribute(chosen_attr, full_range, kCTForegroundColorAttributeName, fill_col);
        if (pstyle) CFAttributedStringSetAttribute(chosen_attr, full_range, kCTParagraphStyleAttributeName, pstyle);

        if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
            CGFloat stroke_comps[4] = {style.outline->color.r, style.outline->color.g, style.outline->color.b, style.outline->color.a};
            CGColorRef stroke_col = CGColorCreate(cs, stroke_comps);
            const double outline_px = std::max(1.0, style.outline->width * eff_scale * 2.0);
            const float sw = -static_cast<float>(std::clamp((outline_px / std::max(8.0, font_pt)) * 100.0, 2.0, 35.0));
            CFNumberRef sw_num = CFNumberCreate(kCFAllocatorDefault, kCFNumberFloatType, &sw);
            if (sw_num) {
                CFAttributedStringSetAttribute(chosen_attr, full_range, kCTStrokeWidthAttributeName, sw_num);
                CFRelease(sw_num);
            }
            if (stroke_col) {
                CFAttributedStringSetAttribute(chosen_attr, full_range, kCTStrokeColorAttributeName, stroke_col);
                CGColorRelease(stroke_col);
            }
        }

        if (highlight_word_idx >= 0 && highlight_color != nullptr) {
            const auto spans = split_utf8_karaoke_spans(clean_text);
            if (static_cast<size_t>(highlight_word_idx) < spans.size()) {
                const auto& sp = spans[static_cast<size_t>(highlight_word_idx)];
                const CFIndex u16_st = utf8_to_utf16_units(clean_text, sp.start);
                const CFIndex u16_en = utf8_to_utf16_units(clean_text, sp.end);
                if (u16_en > u16_st && u16_en <= full_range.length) {
                    CGFloat hl_comps[4] = {highlight_color->r, highlight_color->g, highlight_color->b, highlight_color->a};
                    CGColorRef hl_col = CGColorCreate(cs, hl_comps);
                    if (hl_col) {
                        CFAttributedStringSetAttribute(chosen_attr, CFRangeMake(u16_st, u16_en - u16_st), kCTForegroundColorAttributeName, hl_col);
                        CGColorRelease(hl_col);
                    }
                }
            }
        }

        chosen_fs = CTFramesetterCreateWithAttributedString(chosen_attr);
        if (!chosen_fs) break;

        CFRange fit_range{};
        chosen_sz = CTFramesetterSuggestFrameSizeWithConstraints(
            chosen_fs, CFRangeMake(0, 0), nullptr, CGSizeMake(max_glyph_w, max_glyph_h), &fit_range
        );
        const bool all_fit = (fit_range.length >= full_range.length) &&
                             (chosen_sz.width <= max_glyph_w + 0.5) &&
                             (chosen_sz.height <= max_glyph_h + 0.5);
        if (all_fit || font_pt <= 8.05) break;

        double shrink = 0.86;
        if (chosen_sz.width > max_glyph_w && chosen_sz.width > 1.0) {
            shrink = std::min(shrink, (max_glyph_w / chosen_sz.width) * 0.94);
        }
        if (chosen_sz.height > max_glyph_h && chosen_sz.height > 1.0) {
            shrink = std::min(shrink, (max_glyph_h / chosen_sz.height) * 0.94);
        }
        font_pt = std::max(8.0, font_pt * std::clamp(shrink, 0.50, 0.90));
    }

    if (chosen_fs) {
        const double final_scale = initial_scale * (font_pt / std::max(1.0, initial_pt));
        const double box_w = std::min(static_cast<double>(out_w) * 0.88, std::max(8.0, static_cast<double>(chosen_sz.width) + 8.0));
        const double box_h = std::min(static_cast<double>(out_h) * 0.86, std::max(8.0, static_cast<double>(chosen_sz.height) + 8.0));
        const CGFloat bx = static_cast<CGFloat>(std::clamp(style.x * out_w - box_w * 0.5, out_w * 0.06, std::max<double>(out_w * 0.06, out_w * 0.94 - box_w)));
        const CGFloat by_cg = static_cast<CGFloat>(std::clamp((1.0 - style.y) * out_h - box_h * 0.5, out_h * 0.05, std::max<double>(out_h * 0.05, out_h * 0.95 - box_h)));
        CGMutablePathRef cpath = CGPathCreateMutable();
        if (cpath) {
            CGPathAddRect(cpath, nullptr, CGRectMake(bx, by_cg, box_w, box_h));
            CTFrameRef frame = CTFramesetterCreateFrame(chosen_fs, CFRangeMake(0, 0), cpath, nullptr);
            if (frame) {
                if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
                    CGFloat sh_comps[4] = {
                        style.shadow->color.r,
                        style.shadow->color.g,
                        style.shadow->color.b,
                        std::clamp(style.shadow->opacity * style.shadow->color.a, 0.0, 1.0)
                    };
                    CGColorRef sh_col = CGColorCreate(cs, sh_comps);
                    if (sh_col) {
                        const CGFloat dist = static_cast<CGFloat>(std::max(0.0, style.shadow->distance) * final_scale);
                        CGContextSetShadowWithColor(ctx, CGSizeMake(dist * 0.55, -dist * 0.85), static_cast<CGFloat>(std::max(0.0, style.shadow->blur) * final_scale), sh_col);
                        CGColorRelease(sh_col);
                    }
                }
                CTFrameDraw(frame, ctx);
                CFRelease(frame);
            }
            CGPathRelease(cpath);
        }
    }

    // Unpremultiply RGBA8 for WGSL compositor.
    for (size_t i = 0; i < static_cast<size_t>(out_w) * out_h; ++i) {
        const uint8_t a = premul[i * 4 + 3];
        if (a == 0) continue;
        if (a == 255) {
            rgba[i * 4 + 0] = premul[i * 4 + 0];
            rgba[i * 4 + 1] = premul[i * 4 + 1];
            rgba[i * 4 + 2] = premul[i * 4 + 2];
            rgba[i * 4 + 3] = 255;
        } else {
            const uint32_t half = a / 2;
            rgba[i * 4 + 0] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(premul[i * 4 + 0]) * 255 + half) / a));
            rgba[i * 4 + 1] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(premul[i * 4 + 1]) * 255 + half) / a));
            rgba[i * 4 + 2] = static_cast<uint8_t>(std::min<uint32_t>(255, (static_cast<uint32_t>(premul[i * 4 + 2]) * 255 + half) / a));
            rgba[i * 4 + 3] = a;
        }
    }

    if (chosen_fs) CFRelease(chosen_fs);
    if (chosen_attr) CFRelease(chosen_attr);
    if (chosen_font) CFRelease(chosen_font);
    if (pstyle) CFRelease(pstyle);
    if (fill_col) CGColorRelease(fill_col);
    CFRelease(cf_text);
    CGContextRelease(ctx);
    CGColorSpaceRelease(cs);
    return rgba;
}

#else

// Linux / cross-platform rasterizer: uses FreeType2 + FT_Stroker when DIRECTCUT_HAS_FREETYPE is defined,
// otherwise falls back to crisp anti-aliased multi-line bitmap glyph rendering with outline, shadow & karaoke highlight.
#ifdef DIRECTCUT_HAS_FREETYPE
std::string locate_linux_font_file(const std::string& requested, bool needs_cjk, bool bold) {
    static const char* kDirs[] = {
        "/usr/share/fonts",
        "/usr/local/share/fonts",
        "/System/Library/Fonts"
    };
    auto to_low = [](std::string s) {
        std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return s;
    };
    const std::string low_req = to_low(requested);
    const bool generic_req = low_req.empty() || low_req == "system" || low_req == "sans-serif" ||
                             low_req == "microsoft yahei ui" || low_req == "helvetica" || low_req == "helvetica neue";
    std::string best_path;
    int best_score = -1;
    std::error_code ec;
    for (const char* d : kDirs) {
        if (!std::filesystem::exists(d, ec)) continue;
        std::error_code rec_ec;
        for (auto it = std::filesystem::recursive_directory_iterator(
                 d, std::filesystem::directory_options::skip_permission_denied, rec_ec);
             !rec_ec && it != std::filesystem::recursive_directory_iterator();
             it.increment(rec_ec)) {
            std::error_code fe_ec;
            if (!it->is_regular_file(fe_ec) || fe_ec) continue;
            const std::string ext = to_low(it->path().extension().string());
            if (ext != ".ttf" && ext != ".otf" && ext != ".ttc") continue;
            const std::string stem = to_low(it->path().stem().string());
            int score = 1;
            if (!generic_req && stem.find(low_req) != std::string::npos) score += 200;
            if (needs_cjk) {
                if (stem.find("notosanscjk") != std::string::npos || stem.find("sourcehan") != std::string::npos ||
                    stem.find("wqy") != std::string::npos || stem.find("wenquanyi") != std::string::npos ||
                    stem.find("droidsansfallback") != std::string::npos || stem.find("cjk") != std::string::npos) {
                    score += 120;
                }
            }
            if (stem.find("dejavusans") != std::string::npos || stem.find("liberationsans") != std::string::npos ||
                stem.find("notosans") != std::string::npos || stem.find("ubuntu") != std::string::npos ||
                stem.find("freesans") != std::string::npos) {
                score += 40;
            }
            if (bold && stem.find("bold") != std::string::npos) score += 15;
            if (!bold && stem.find("regular") != std::string::npos) score += 10;
            if (stem.find("italic") != std::string::npos || stem.find("oblique") != std::string::npos) score -= 20;
            if (score > best_score) {
                best_score = score;
                best_path = it->path().string();
                if (score >= 215) return best_path;
            }
        }
    }
    return best_path;
}
#endif

// Compact 5x7 ASCII glyph fallback bitmap (for headless Linux without FreeType2 installed).
const uint8_t* fallback_glyph_5x7(uint32_t cp) {
    static constexpr uint8_t kBlank[7] = {0,0,0,0,0,0,0};
    static constexpr uint8_t kBox[7]   = {0x1F,0x11,0x11,0x11,0x11,0x11,0x1F};
    static constexpr uint8_t kUpper[26][7] = {
        {0x0E,0x11,0x11,0x1F,0x11,0x11,0x11}, // A
        {0x1E,0x11,0x11,0x1E,0x11,0x11,0x1E}, // B
        {0x0E,0x11,0x10,0x10,0x10,0x11,0x0E}, // C
        {0x1E,0x11,0x11,0x11,0x11,0x11,0x1E}, // D
        {0x1F,0x10,0x10,0x1E,0x10,0x10,0x1F}, // E
        {0x1F,0x10,0x10,0x1E,0x10,0x10,0x10}, // F
        {0x0E,0x11,0x10,0x17,0x11,0x11,0x0F}, // G
        {0x11,0x11,0x11,0x1F,0x11,0x11,0x11}, // H
        {0x0E,0x04,0x04,0x04,0x04,0x04,0x0E}, // I
        {0x07,0x02,0x02,0x02,0x12,0x12,0x0C}, // J
        {0x11,0x12,0x14,0x18,0x14,0x12,0x11}, // K
        {0x10,0x10,0x10,0x10,0x10,0x10,0x1F}, // L
        {0x11,0x1B,0x15,0x15,0x11,0x11,0x11}, // M
        {0x11,0x19,0x15,0x13,0x11,0x11,0x11}, // N
        {0x0E,0x11,0x11,0x11,0x11,0x11,0x0E}, // O
        {0x1E,0x11,0x11,0x1E,0x10,0x10,0x10}, // P
        {0x0E,0x11,0x11,0x11,0x15,0x12,0x0D}, // Q
        {0x1E,0x11,0x11,0x1E,0x14,0x12,0x11}, // R
        {0x0F,0x10,0x10,0x0E,0x01,0x01,0x1E}, // S
        {0x1F,0x04,0x04,0x04,0x04,0x04,0x04}, // T
        {0x11,0x11,0x11,0x11,0x11,0x11,0x0E}, // U
        {0x11,0x11,0x11,0x11,0x11,0x0A,0x04}, // V
        {0x11,0x11,0x11,0x15,0x15,0x1B,0x11}, // W
        {0x11,0x11,0x0A,0x04,0x0A,0x11,0x11}, // X
        {0x11,0x11,0x0A,0x04,0x04,0x04,0x04}, // Y
        {0x1F,0x01,0x02,0x04,0x08,0x10,0x1F}, // Z
    };
    static constexpr uint8_t kDigit[10][7] = {
        {0x0E,0x11,0x13,0x15,0x19,0x11,0x0E}, {0x04,0x0C,0x04,0x04,0x04,0x04,0x0E},
        {0x0E,0x11,0x01,0x06,0x08,0x10,0x1F}, {0x1E,0x01,0x01,0x0E,0x01,0x01,0x1E},
        {0x02,0x06,0x0A,0x12,0x1F,0x02,0x02}, {0x1F,0x10,0x1E,0x01,0x01,0x11,0x0E},
        {0x0E,0x10,0x1E,0x11,0x11,0x11,0x0E}, {0x1F,0x01,0x02,0x04,0x08,0x08,0x08},
        {0x0E,0x11,0x11,0x0E,0x11,0x11,0x0E}, {0x0E,0x11,0x11,0x0F,0x01,0x02,0x0C}
    };
    if (cp == ' ' || cp == '\t') return kBlank;
    if (cp < 128u) {
        const unsigned char uc = static_cast<unsigned char>(std::toupper(static_cast<unsigned char>(cp)));
        if (uc >= 'A' && uc <= 'Z') return kUpper[uc - 'A'];
        if (uc >= '0' && uc <= '9') return kDigit[uc - '0'];
    }
    return kBox;
}

std::vector<uint8_t> rasterize_text_gdiplus(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx = -1,
    const RGBA* highlight_color = nullptr,
    const CaptionRenderExtra* extra = nullptr
) {
    (void)extra;
    std::vector<uint8_t> rgba(static_cast<size_t>(out_w) * out_h * 4, 0);
    if (style.text.empty() || out_w == 0 || out_h == 0) return rgba;

    const std::string clean_text = sanitize_utf8_text(style.text);
    const double base_scale = static_cast<double>(out_h) / 1080.0;
    const double out_aspect = static_cast<double>(out_w) / std::max<double>(1.0, static_cast<double>(out_h));
    const double narrow_factor = (out_aspect < 1.35)
        ? std::clamp(std::sqrt(out_aspect / (16.0 / 9.0)), 0.56, 1.0)
        : 1.0;
    const double initial_scale = base_scale * narrow_factor;

    auto to_u8_local = [](double v) -> uint8_t {
        return static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(v * 255.0)), 0, 255));
    };

#ifdef DIRECTCUT_HAS_FREETYPE
    {
        struct FtToken {
            std::vector<uint32_t> cps;
            bool space_before = false;
            int word_idx = -1;
        };
        auto tokenize_cp_line = [](const std::vector<uint32_t>& line, int& next_word_idx) -> std::vector<FtToken> {
            std::vector<FtToken> toks;
            size_t i = 0;
            bool pending_space = false;
            while (i < line.size()) {
                if (line[i] == ' ' || line[i] == '\t') {
                    pending_space = true;
                    ++i;
                    continue;
                }
                if (is_utf8_cjk_or_breakable_cp(line[i])) {
                    std::vector<uint32_t> cur = {line[i]};
                    ++i;
                    while (i < line.size() && is_utf8_no_line_start_punct_cp(line[i])) {
                        cur.push_back(line[i]);
                        ++i;
                    }
                    if (!toks.empty() && cur.size() == 1 && is_utf8_no_line_start_punct_cp(cur[0]) && !pending_space) {
                        toks.back().cps.push_back(cur[0]);
                    } else {
                        toks.push_back({std::move(cur), pending_space, next_word_idx++});
                    }
                    pending_space = false;
                } else {
                    std::vector<uint32_t> cur;
                    while (i < line.size() && line[i] != ' ' && line[i] != '\t' && !is_utf8_cjk_or_breakable_cp(line[i])) {
                        cur.push_back(line[i]);
                        ++i;
                    }
                    while (i < line.size() && is_utf8_no_line_start_punct_cp(line[i])) {
                        cur.push_back(line[i]);
                        ++i;
                    }
                    toks.push_back({std::move(cur), pending_space, next_word_idx++});
                    pending_space = false;
                }
            }
            return toks;
        };

        FT_Library ft = nullptr;
        const std::string font_file = locate_linux_font_file(style.font_name, contains_non_ascii_utf8(clean_text), style.bold);
        if (!font_file.empty() && FT_Init_FreeType(&ft) == 0) {
            FT_Face face = nullptr;
            if (FT_New_Face(ft, font_file.c_str(), 0, &face) == 0) {
                // Split paragraphs on '\n'.
                std::vector<std::vector<uint32_t>> raw_lines;
                {
                    std::istringstream iss(clean_text);
                    std::string line;
                    while (std::getline(iss, line)) {
                        if (!line.empty() && line.back() == '\r') line.pop_back();
                        raw_lines.push_back(decode_utf8_codepoints_safe(line));
                    }
                    if (raw_lines.empty()) raw_lines.push_back(decode_utf8_codepoints_safe(clean_text));
                }

                auto measure_cps = [&](const std::vector<uint32_t>& cps) -> int {
                    int w = 0;
                    for (uint32_t cp : cps) {
                        if (FT_Load_Char(face, static_cast<FT_ULong>(cp), FT_LOAD_DEFAULT) == 0) {
                            w += static_cast<int>(face->glyph->advance.x >> 6);
                        }
                    }
                    return w;
                };

                struct WrappedLine {
                    std::vector<FtToken> tokens;
                    int width_px = 0;
                };

                const double initial_px = std::clamp(style.size * initial_scale, 10.0, static_cast<double>(out_h) * 0.78);
                double px_f = initial_px;
                const int safe_w = std::max(16, static_cast<int>(std::lround(out_w * 0.88)));
                const int safe_h = std::max(16, static_cast<int>(std::lround(out_h * 0.86)));
                std::vector<WrappedLine> wrapped;

                for (int attempt = 0; attempt < 10; ++attempt) {
                    const uint32_t px_h = static_cast<uint32_t>(std::max(10.0, std::lround(px_f)));
                    FT_Set_Pixel_Sizes(face, 0, px_h);
                    const double eff_scale = initial_scale * (px_f / std::max(1.0, initial_px));
                    int pad_x = 0, pad_y = 0;
                    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
                        const int pw = static_cast<int>(std::ceil(std::max(1.0, style.outline->width * eff_scale * 2.0))) + 2;
                        pad_x += pw; pad_y += pw;
                    }
                    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
                        const double dist = std::max(0.0, style.shadow->distance) * eff_scale;
                        const double blur = std::max(0.0, style.shadow->blur) * eff_scale;
                        pad_x += static_cast<int>(std::ceil(dist * 0.65 + blur * 0.55 + 2.0));
                        pad_y += static_cast<int>(std::ceil(dist * 0.95 + blur * 0.55 + 2.0));
                    }
                    const int max_glyph_w = std::max(12, safe_w - pad_x);
                    const int space_w = std::max(2, measure_cps({' '}));

                    wrapped.clear();
                    int max_line_w = 0;
                    bool had_oversize = false;
                    int word_counter = 0;
                    for (const auto& rl : raw_lines) {
                        if (rl.empty()) {
                            wrapped.push_back({});
                            continue;
                        }
                        const auto toks = tokenize_cp_line(rl, word_counter);
                        WrappedLine cur;
                        for (const auto& tok : toks) {
                            const int tw = measure_cps(tok.cps);
                            const int add_sp = (!cur.tokens.empty() && tok.space_before) ? space_w : 0;
                            if (cur.tokens.empty()) {
                                cur.tokens.push_back(tok);
                                cur.width_px = tw;
                                if (tw > max_glyph_w) had_oversize = true;
                            } else if (cur.width_px + add_sp + tw <= max_glyph_w) {
                                cur.tokens.push_back(tok);
                                cur.width_px += add_sp + tw;
                            } else {
                                max_line_w = std::max(max_line_w, cur.width_px);
                                wrapped.push_back(std::move(cur));
                                cur = WrappedLine{};
                                cur.tokens.push_back(tok);
                                cur.width_px = tw;
                                if (tw > max_glyph_w) had_oversize = true;
                            }
                        }
                        if (!cur.tokens.empty()) {
                            max_line_w = std::max(max_line_w, cur.width_px);
                            wrapped.push_back(std::move(cur));
                        }
                    }

                    const int line_h = std::max<int>(12, static_cast<int>(std::lround(px_f * 1.24)));
                    const int total_h = line_h * static_cast<int>(wrapped.size()) + pad_y;
                    if (!had_oversize && max_line_w <= max_glyph_w && total_h <= safe_h) break;
                    if (px_f <= 10.05) break;
                    double shrink = 0.86;
                    if (max_line_w > max_glyph_w && max_line_w > 1) shrink = std::min(shrink, (static_cast<double>(max_glyph_w) / max_line_w) * 0.94);
                    if (total_h > safe_h && total_h > 1) shrink = std::min(shrink, (static_cast<double>(safe_h) / total_h) * 0.94);
                    px_f = std::max(10.0, px_f * std::clamp(shrink, 0.50, 0.90));
                }

                const uint32_t final_px = static_cast<uint32_t>(std::max(10.0, std::lround(px_f)));
                FT_Set_Pixel_Sizes(face, 0, final_px);
                const double final_scale = initial_scale * (px_f / std::max(1.0, initial_px));
                const int space_w = std::max(2, measure_cps({' '}));
                const int line_h = std::max<int>(12, static_cast<int>(std::lround(px_f * 1.24)));
                const int total_h = line_h * static_cast<int>(wrapped.size());
                const int margin_x = std::max(2, static_cast<int>(std::lround(out_w * 0.055)));
                const int margin_y = std::max(2, static_cast<int>(std::lround(out_h * 0.045)));
                const int top_y = std::clamp(
                    static_cast<int>(std::lround(style.y * out_h)) - total_h / 2,
                    margin_y,
                    std::max(margin_y, static_cast<int>(out_h) - margin_y - total_h)
                );

                struct PositionedGlyph {
                    uint32_t cp = 0;
                    int pen_x = 0;
                    int pen_y = 0;
                    bool highlighted = false;
                };
                std::vector<PositionedGlyph> glyphs;
                for (size_t li = 0; li < wrapped.size(); ++li) {
                    const auto& wl = wrapped[li];
                    const int base_y = top_y + static_cast<int>(li) * line_h + static_cast<int>(std::lround(px_f * 0.84));
                    int pen_x = std::clamp(
                        static_cast<int>(std::lround(style.x * out_w)) - wl.width_px / 2,
                        margin_x,
                        std::max(margin_x, static_cast<int>(out_w) - margin_x - wl.width_px)
                    );
                    for (size_t ti = 0; ti < wl.tokens.size(); ++ti) {
                        const auto& tok = wl.tokens[ti];
                        if (ti > 0 && tok.space_before) pen_x += space_w;
                        const bool is_hl = (highlight_word_idx >= 0 && highlight_color != nullptr && tok.word_idx == highlight_word_idx);
                        for (uint32_t cp : tok.cps) {
                            glyphs.push_back({cp, pen_x, base_y, is_hl});
                            if (FT_Load_Char(face, static_cast<FT_ULong>(cp), FT_LOAD_DEFAULT) == 0) {
                                pen_x += static_cast<int>(face->glyph->advance.x >> 6);
                            }
                        }
                    }
                }

                auto blit_ft_bitmap = [&](const FT_Bitmap& bm, int gx, int gy, uint8_t cr, uint8_t cg, uint8_t cb, double alpha_scale) {
                    if (!bm.buffer || bm.rows == 0 || bm.width == 0 || bm.pixel_mode != FT_PIXEL_MODE_GRAY) return;
                    const int abs_pitch = std::abs(bm.pitch);
                    for (unsigned int row = 0; row < bm.rows; ++row) {
                        const int dy = gy + static_cast<int>(row);
                        if (dy < 0 || dy >= static_cast<int>(out_h)) continue;
                        const unsigned int src_row = (bm.pitch >= 0) ? row : (bm.rows - 1u - row);
                        const uint8_t* row_ptr = bm.buffer + static_cast<size_t>(src_row) * static_cast<size_t>(abs_pitch);
                        for (unsigned int col = 0; col < bm.width; ++col) {
                            const int dx = gx + static_cast<int>(col);
                            if (dx < 0 || dx >= static_cast<int>(out_w)) continue;
                            const uint8_t cov = row_ptr[col];
                            if (cov == 0) continue;
                            const uint8_t sa = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(cov * alpha_scale)), 0, 255));
                            if (sa == 0) continue;
                            uint8_t* dst = rgba.data() + (static_cast<size_t>(dy) * out_w + static_cast<size_t>(dx)) * 4;
                            blend_straight_rgba_pixel(dst, cr, cg, cb, sa);
                        }
                    }
                };

                // Pass 1: Drop shadow (5-tap soft halo matching Windows GDI+)
                if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
                    const auto& sh = *style.shadow;
                    const double dist = std::max(0.0, sh.distance) * final_scale;
                    const double blur = std::max(0.0, sh.blur) * final_scale;
                    const double base_dx = dist * 0.55;
                    const double base_dy = dist * 0.85;
                    const int taps = blur > 1.5 ? 5 : 1;
                    const double tap_a = std::clamp(sh.opacity * sh.color.a, 0.0, 1.0) / static_cast<double>(taps);
                    const uint8_t sr = to_u8_local(sh.color.r), sg = to_u8_local(sh.color.g), sb = to_u8_local(sh.color.b);
                    static constexpr double kOff[5][2] = {{0.0, 0.0}, {-0.6, 0.0}, {0.6, 0.0}, {0.0, -0.6}, {0.0, 0.6}};
                    for (const auto& g : glyphs) {
                        if (FT_Load_Char(face, static_cast<FT_ULong>(g.cp), FT_LOAD_RENDER) != 0) continue;
                        for (int t = 0; t < taps; ++t) {
                            const int ox = static_cast<int>(std::lround(base_dx + kOff[t][0] * blur * 0.35));
                            const int oy = static_cast<int>(std::lround(base_dy + kOff[t][1] * blur * 0.35));
                            blit_ft_bitmap(face->glyph->bitmap, g.pen_x + face->glyph->bitmap_left + ox, g.pen_y - face->glyph->bitmap_top + oy, sr, sg, sb, tap_a);
                        }
                    }
                }

                // Pass 2: Rounded vector outline via FT_Stroker
                if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
                    FT_Stroker stroker = nullptr;
                    if (FT_Stroker_New(ft, &stroker) == 0 && stroker) {
                        const double radius_px = std::max(0.5, style.outline->width * final_scale);
                        FT_Stroker_Set(stroker, static_cast<FT_Fixed>(std::lround(radius_px * 64.0)), FT_STROKER_LINECAP_ROUND, FT_STROKER_LINEJOIN_ROUND, 0);
                        const uint8_t or_c = to_u8_local(style.outline->color.r);
                        const uint8_t og_c = to_u8_local(style.outline->color.g);
                        const uint8_t ob_c = to_u8_local(style.outline->color.b);
                        const double oa = std::clamp(style.outline->color.a, 0.0, 1.0);
                        for (const auto& g : glyphs) {
                            if (FT_Load_Char(face, static_cast<FT_ULong>(g.cp), FT_LOAD_NO_BITMAP) != 0) continue;
                            FT_Glyph ft_glyph = nullptr;
                            if (FT_Get_Glyph(face->glyph, &ft_glyph) != 0 || !ft_glyph) continue;
                            if (FT_Glyph_StrokeBorder(&ft_glyph, stroker, 0, 1) == 0 &&
                                FT_Glyph_To_Bitmap(&ft_glyph, FT_RENDER_MODE_NORMAL, nullptr, 1) == 0) {
                                auto bmg = reinterpret_cast<FT_BitmapGlyph>(ft_glyph);
                                blit_ft_bitmap(bmg->bitmap, g.pen_x + bmg->left, g.pen_y - bmg->top, or_c, og_c, ob_c, oa);
                            }
                            FT_Done_Glyph(ft_glyph);
                        }
                        FT_Stroker_Done(stroker);
                    }
                }

                // Pass 3: Main crisp fill with optional karaoke highlight
                for (const auto& g : glyphs) {
                    if (FT_Load_Char(face, static_cast<FT_ULong>(g.cp), FT_LOAD_RENDER) != 0) continue;
                    const RGBA& col = (g.highlighted && highlight_color) ? *highlight_color : style.color;
                    blit_ft_bitmap(
                        face->glyph->bitmap,
                        g.pen_x + face->glyph->bitmap_left,
                        g.pen_y - face->glyph->bitmap_top,
                        to_u8_local(col.r), to_u8_local(col.g), to_u8_local(col.b),
                        std::clamp(col.a, 0.0, 1.0)
                    );
                }

                FT_Done_Face(face);
                FT_Done_FreeType(ft);
                return rgba;
            }
            FT_Done_FreeType(ft);
        }
    }
#endif

    // Crisp scaled multi-line 5x7 glyph bitmap fallback (respects 88% safe width, UTF-8 codepoints, shadow, outline & karaoke highlight).
    std::vector<std::vector<uint32_t>> lines;
    {
        std::istringstream iss(clean_text);
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            lines.push_back(decode_utf8_codepoints_safe(line));
        }
        if (lines.empty()) lines.push_back(decode_utf8_codepoints_safe(clean_text));
    }

    const int margin_x = std::max(2, static_cast<int>(std::lround(out_w * 0.06)));
    const int margin_y = std::max(2, static_cast<int>(std::lround(out_h * 0.05)));
    const int safe_w = std::max(12, static_cast<int>(out_w) - 2 * margin_x);
    const int safe_h = std::max(12, static_cast<int>(out_h) - 2 * margin_y);
    size_t max_chars = 1;
    for (const auto& l : lines) max_chars = std::max(max_chars, l.size());

    const int target_h = std::max(7, static_cast<int>(std::lround(style.size * initial_scale)));
    int cell = std::max(1, target_h / 7);
    if (static_cast<int>(max_chars) * cell * 6 > safe_w) {
        cell = std::max(1, safe_w / std::max(1, static_cast<int>(max_chars) * 6));
    }
    if (static_cast<int>(lines.size()) * cell * 9 > safe_h) {
        cell = std::max(1, safe_h / std::max(1, static_cast<int>(lines.size()) * 9));
    }
    const int line_h = cell * 9;
    const int total_h = std::max(cell * 7, static_cast<int>(lines.size()) * line_h);
    const int y0 = std::clamp(
        static_cast<int>(std::lround(style.y * out_h)) - total_h / 2,
        margin_y,
        std::max(margin_y, static_cast<int>(out_h) - margin_y - total_h)
    );

    auto draw_5x7_pass = [&](int ox, int oy, const RGBA* override_col, bool karaoke_fill, int dilate) {
        int word_idx = 0;
        for (size_t li = 0; li < lines.size(); ++li) {
            const auto& cps = lines[li];
            const int lw = std::min(safe_w, static_cast<int>(cps.size()) * cell * 6);
            const int x0 = std::clamp(
                static_cast<int>(std::lround(style.x * out_w)) - lw / 2,
                margin_x,
                std::max(margin_x, static_cast<int>(out_w) - margin_x - lw)
            );
            const int ly = y0 + static_cast<int>(li) * line_h;
            bool in_word = false;
            for (size_t ci = 0; ci < cps.size(); ++ci) {
                const uint32_t cp = cps[ci];
                if (cp == ' ' || cp == '\t') {
                    in_word = false;
                    continue;
                }
                const bool cjk = is_utf8_cjk_or_breakable_cp(cp);
                if (cjk) {
                    if (in_word) ++word_idx;
                    in_word = false;
                } else if (!in_word) {
                    in_word = true;
                }
                const int tok_idx = word_idx;
                if (cjk) ++word_idx;
                else if (ci + 1 == cps.size() || cps[ci + 1] == ' ' || cps[ci + 1] == '\t' || is_utf8_cjk_or_breakable_cp(cps[ci + 1])) {
                    ++word_idx;
                    in_word = false;
                }

                const bool is_hl = karaoke_fill && (highlight_word_idx >= 0 && highlight_color != nullptr && tok_idx == highlight_word_idx);
                const RGBA& col = override_col ? *override_col : (is_hl ? *highlight_color : style.color);
                const uint8_t cr = to_u8_local(col.r), cg = to_u8_local(col.g), cb = to_u8_local(col.b), ca = to_u8_local(col.a);
                const uint8_t* bits = fallback_glyph_5x7(cp);
                const int gx0 = x0 + static_cast<int>(ci) * cell * 6 + ox;
                for (int r = 0; r < 7; ++r) {
                    for (int c = 0; c < 5; ++c) {
                        if (((bits[r] >> (4 - c)) & 1) == 0) continue;
                        for (int sy = -dilate; sy < cell + dilate; ++sy) {
                            const int py = ly + oy + r * cell + sy;
                            if (py < 0 || py >= static_cast<int>(out_h)) continue;
                            for (int sx = -dilate; sx < cell + dilate; ++sx) {
                                const int px = gx0 + c * cell + sx;
                                if (px < margin_x || px >= static_cast<int>(out_w) - margin_x) continue;
                                uint8_t* dst = rgba.data() + (static_cast<size_t>(py) * out_w + static_cast<size_t>(px)) * 4;
                                blend_straight_rgba_pixel(dst, cr, cg, cb, ca);
                            }
                        }
                    }
                }
            }
        }
    };

    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        RGBA sh_col = style.shadow->color;
        sh_col.a = std::clamp(style.shadow->opacity * sh_col.a, 0.0, 1.0);
        const int sx = std::max(1, static_cast<int>(std::lround(style.shadow->distance * initial_scale * 0.55)));
        const int sy = std::max(1, static_cast<int>(std::lround(style.shadow->distance * initial_scale * 0.85)));
        draw_5x7_pass(sx, sy, &sh_col, false, 0);
    }
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        const int dil = std::clamp(static_cast<int>(std::lround(style.outline->width * initial_scale * 0.5)), 1, 3);
        draw_5x7_pass(0, 0, &style.outline->color, false, dil);
    }
    draw_5x7_pass(0, 0, nullptr, true, 0);
    return rgba;
}

#endif

std::vector<uint8_t> rasterize_animated_text_fallback(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    double p
) {
#ifdef _WIN32
    return rasterize_animated_text_gdiplus(style, out_w, out_h, p);
#else
    TextStyle tmp = style;
    const std::string& anim = *style.animation;
    const bool has_sec = (anim == "cross_slide") && style.secondary_text.has_value() && !style.secondary_text->empty();
    if (has_sec && p >= 0.5) tmp.text = *style.secondary_text;
    auto base = rasterize_text_gdiplus(tmp, out_w, out_h);
    if (base.empty()) return base;

    std::vector<uint8_t> out(base.size(), 0);
    const double alpha_mul = std::clamp(0.25 + 0.75 * ease_out_cubic(p), 0.0, 1.0);
    const int cy = static_cast<int>(std::lround(style.y * out_h));
    const int dx_max = static_cast<int>(std::max<double>(out_w * 0.12, 36.0));
    const double e = ease_out_quint(p);
    for (uint32_t y = 0; y < out_h; ++y) {
        int shift_x = 0;
        if (anim == "slice_split") {
            const int d = static_cast<int>(std::lround((1.0 - e) * dx_max));
            shift_x = (static_cast<int>(y) < cy) ? -d : d;
        } else if (anim == "cross_slide") {
            const double lt = has_sec ? ((p < 0.5) ? (p * 2.0) : ((p - 0.5) * 2.0 - 1.0)) : (1.0 - e);
            shift_x = static_cast<int>(std::lround(lt * dx_max));
        }
        for (uint32_t x = 0; x < out_w; ++x) {
            const int sx = static_cast<int>(x) - shift_x;
            if (sx < 0 || sx >= static_cast<int>(out_w)) continue;
            const uint8_t* src = base.data() + (static_cast<size_t>(y) * out_w + static_cast<size_t>(sx)) * 4;
            uint8_t* dst = out.data() + (static_cast<size_t>(y) * out_w + static_cast<size_t>(x)) * 4;
            dst[0] = src[0];
            dst[1] = src[1];
            dst[2] = src[2];
            dst[3] = static_cast<uint8_t>(std::clamp<int>(static_cast<int>(std::lround(src[3] * alpha_mul)), 0, 255));
        }
    }
    if (anim == "blur_reveal") {
        const int rad = static_cast<int>(std::lround((1.0 - ease_out_cubic(p)) * 12.0));
        if (rad > 0) apply_separable_box_blur_roi_rgba(out, out_w, out_h, 0, 0, static_cast<int>(out_w), static_cast<int>(out_h), rad);
    }
    return out;
#endif
}

struct SrtCue {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

struct CachedTranscriptWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

std::string media_cache_root_local() {
    if (const std::string env_dir = get_env_directcut("CACHE_DIR"); !env_dir.empty()) return env_dir;
#ifdef _WIN32
    auto get_env_str = [](const char* name) -> std::string {
        char* val = nullptr;
        size_t len = 0;
        if (_dupenv_s(&val, &len, name) == 0 && val) {
            std::string s(val);
            free(val);
            return s;
        }
        return "";
    };
    if (std::string local = get_env_str("LOCALAPPDATA"); !local.empty()) {
        return (std::filesystem::path(local) / "DirectCut").generic_string();
    }
#else
    if (const char* home = std::getenv("HOME"); home && *home) {
        return (std::filesystem::path(home) / ".cache" / "DirectCut").generic_string();
    }
#endif
    return (std::filesystem::temp_directory_path() / "DirectCutCache").generic_string();
}

std::string media_fnv1a_key_local(const std::string& file_path) {
    std::error_code ec;
    const std::filesystem::path p = utf8_to_path(file_path);
    uint64_t size = 0;
    int64_t mtime = 0;
    if (std::filesystem::exists(p, ec)) {
        size = std::filesystem::file_size(p, ec);
        mtime = std::filesystem::last_write_time(p, ec).time_since_epoch().count();
    }
    const std::string stamp = file_path + "|" + std::to_string(size) + "|" + std::to_string(mtime);
    uint64_t hash = 0xcbf29ce484222325ULL;
    for (unsigned char b : stamp) {
        hash = (hash ^ b) * 0x100000001b3ULL;
    }
    std::ostringstream oss;
    oss << std::hex << hash;
    return oss.str();
}

std::vector<CachedTranscriptWord> load_cached_transcript_words(const std::string& media_path) {
    struct Entry {
        int64_t json_mtime = -1;
        std::vector<CachedTranscriptWord> words;
    };
    static std::mutex mu;
    static std::unordered_map<std::string, Entry> cache;

    std::error_code ec;
    const std::filesystem::path json_path =
        utf8_to_path(media_cache_root_local()) / "Transcripts" / (media_fnv1a_key_local(media_path) + ".json");
    if (!std::filesystem::exists(json_path, ec)) return {};
    const int64_t mtime = std::filesystem::last_write_time(json_path, ec).time_since_epoch().count();

    {
        std::lock_guard<std::mutex> lk(mu);
        auto it = cache.find(media_path);
        if (it != cache.end() && it->second.json_mtime == mtime) {
            return it->second.words;
        }
    }

    std::vector<CachedTranscriptWord> words;
    try {
        std::ifstream ifs(json_path, std::ios::binary);
        if (ifs) {
            const auto j = nlohmann::json::parse(ifs);
            if (j.contains("words") && j["words"].is_array()) {
                words.reserve(j["words"].size());
                for (const auto& wj : j["words"]) {
                    if (!wj.is_object()) continue;
                    const std::string txt = wj.value("text", "");
                    if (txt.empty()) continue;
                    const double st = wj.value("start", 0.0);
                    const double en = std::max(st + 0.04, wj.value("end", st + 0.25));
                    words.push_back({st, en, txt});
                }
            }
        }
    } catch (...) {}

    {
        std::lock_guard<std::mutex> lk(mu);
        cache[media_path] = {mtime, words};
    }
    return words;
}

std::vector<SrtCue> load_sidecar_srt_cached(const std::string& media_path) {
    struct Entry {
        std::string found_path;
        int64_t mtime = -1;
        std::vector<SrtCue> cues;
    };
    static std::mutex mu;
    static std::unordered_map<std::string, Entry> cache;

    const std::filesystem::path mp = utf8_to_path(media_path);
    std::error_code ec;
    std::filesystem::path chosen;
    int64_t cur_mtime = -1;
    for (const char* ext : {".srt", ".vtt"}) {
        std::filesystem::path sub_path = mp;
        sub_path.replace_extension(ext);
        if (std::filesystem::exists(sub_path, ec)) {
            chosen = sub_path;
            cur_mtime = std::filesystem::last_write_time(sub_path, ec).time_since_epoch().count();
            break;
        }
    }
    const std::string chosen_utf8 = chosen.empty() ? "" : path_to_utf8(chosen);

    {
        std::lock_guard<std::mutex> lk(mu);
        auto it = cache.find(media_path);
        if (it != cache.end() && it->second.found_path == chosen_utf8 && it->second.mtime == cur_mtime) {
            return it->second.cues;
        }
    }

    std::vector<SrtCue> cues;
    if (!chosen.empty()) {
        std::ifstream ifs(chosen, std::ios::binary);
        if (ifs) {
            std::ostringstream oss;
            oss << ifs.rdbuf();
            const auto parsed = parse_subtitle_text(oss.str());
            for (const auto& sc : parsed) {
                cues.push_back({sc.start, sc.end, sc.text});
            }
        }
    }

    {
        std::lock_guard<std::mutex> lk(mu);
        cache[media_path] = {chosen_utf8, cur_mtime, cues};
    }
    return cues;
}

// Splits UTF-8 cue text into display tokens aligned with tokenize_wide_line() for uniform karaoke interpolation.
std::vector<std::string> split_utf8_display_tokens(const std::string& text) {
    std::vector<std::string> out;
    size_t i = 0;
    const size_t n = text.size();
    auto is_space = [](unsigned char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
    while (i < n) {
        while (i < n && is_space(static_cast<unsigned char>(text[i]))) ++i;
        if (i >= n) break;
        const unsigned char b = static_cast<unsigned char>(text[i]);
        if (b >= 0xE2) {
            // Decode 3-byte or 4-byte UTF-8 CJK/symbol codepoint as its own karaoke token.
            size_t len = (b >= 0xF0) ? 4 : 3;
            if (i + len > n) len = n - i;
            out.push_back(text.substr(i, len));
            i += len;
        } else {
            const size_t st = i;
            while (i < n && !is_space(static_cast<unsigned char>(text[i])) && static_cast<unsigned char>(text[i]) < 0xE2) {
                ++i;
            }
            out.push_back(text.substr(st, i - st));
        }
    }
    return out;
}

ResolvedCaptionCue make_interpolated_cue(
    const std::string& text,
    double cue_start,
    double cue_end,
    double time_sec
) {
    ResolvedCaptionCue cue;
    cue.start = cue_start;
    cue.end = cue_end;
    cue.text = text;
    const auto toks = split_utf8_display_tokens(text);
    if (toks.empty()) return cue;
    const double span = std::max(0.05, cue_end - cue_start);
    const double step = span / static_cast<double>(toks.size());
    cue.words.reserve(toks.size());
    for (size_t i = 0; i < toks.size(); ++i) {
        const double ws = cue_start + step * static_cast<double>(i);
        const double we = cue_start + step * static_cast<double>(i + 1);
        cue.words.push_back({ws, we, toks[i]});
        if (time_sec >= ws && time_sec < we) {
            cue.active_word_index = static_cast<int>(i);
        }
    }
    if (cue.active_word_index < 0 && time_sec >= cue_start && time_sec <= cue_end) {
        const double frac = std::clamp((time_sec - cue_start) / span, 0.0, 0.9999);
        cue.active_word_index = std::min<int>(static_cast<int>(toks.size()) - 1, static_cast<int>(frac * toks.size()));
    }
    return cue;
}

} // namespace

std::shared_ptr<const std::vector<uint8_t>> render_text_layer_rgba_shared(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    if (style.text.empty() || out_width == 0 || out_height == 0) {
        return std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }
    const std::string key = build_cache_key(style, out_width, out_height);
    if (auto cached = text_cache().find(key)) return cached;

    auto rendered = std::make_shared<std::vector<uint8_t>>(rasterize_text_gdiplus(style, out_width, out_height));
    text_cache().put(key, rendered);
    return rendered;
}

std::vector<uint8_t> render_text_layer_rgba(const TextStyle& style, uint32_t out_width, uint32_t out_height) {
    auto shared = render_text_layer_rgba_shared(style, out_width, out_height);
    return shared ? *shared : std::vector<uint8_t>{};
}

const std::vector<TextAnimationPresetSpec>& list_text_animation_presets() {
    return text_animation_preset_table();
}

bool is_known_text_animation(const std::string& id) {
    if (id.empty() || id == "none") return true;
    return find_text_animation_preset(id) != nullptr;
}

int64_t compute_text_animation_bucket(
    const TextStyle& style,
    double local_time_sec,
    double clip_duration_sec
) {
    const double p = compute_anim_progress(style, local_time_sec, clip_duration_sec);
    if (p < 0.0) return -1;
    const auto* spec = find_text_animation_preset(*style.animation);
    const double anim_dur = spec ? resolve_effective_anim_duration(style, *spec) : 0.80;
    const bool loop = style.animation_loop.value_or(false);
    if (loop) {
        return static_cast<int64_t>(std::clamp<int64_t>(std::llround(p * 120.0), 0, 120));
    }
    return static_cast<int64_t>(std::clamp<int64_t>(std::llround(p * anim_dur * 60.0), 0, 6000));
}

std::shared_ptr<const std::vector<uint8_t>> render_text_layer_rgba_animated_shared(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double local_time_sec,
    double clip_duration_sec
) {
    if (style.text.empty() || out_width == 0 || out_height == 0) {
        return std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }
    const double p = compute_anim_progress(style, local_time_sec, clip_duration_sec);
    if (p < 0.0) {
        if (style.has_animation() && *style.animation == "cross_slide" &&
            style.secondary_text.has_value() && !style.secondary_text->empty()) {
            const std::string key = build_cache_key(style, out_width, out_height, -1);
            if (auto cached = text_cache().find(key)) return cached;
            TextStyle settled = style;
            settled.text = *style.secondary_text;
            settled.animation.reset();
            auto rendered = std::make_shared<std::vector<uint8_t>>(rasterize_text_gdiplus(settled, out_width, out_height));
            text_cache().put(key, rendered);
            return rendered;
        }
        return render_text_layer_rgba_shared(style, out_width, out_height);
    }
    const int64_t bucket = compute_text_animation_bucket(style, local_time_sec, clip_duration_sec);
    const std::string key = build_cache_key(style, out_width, out_height, bucket);
    if (auto cached = text_cache().find(key)) return cached;

    auto rendered = std::make_shared<std::vector<uint8_t>>(rasterize_animated_text_fallback(style, out_width, out_height, p));
    text_cache().put(key, rendered);
    return rendered;
}

std::vector<uint8_t> render_text_layer_rgba_animated(
    const TextStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double local_time_sec,
    double clip_duration_sec
) {
    auto shared = render_text_layer_rgba_animated_shared(style, out_width, out_height, local_time_sec, clip_duration_sec);
    return shared ? *shared : std::vector<uint8_t>{};
}

std::string apply_caption_fixes_text(const Project& project, std::string text) {
    if (text.empty() || !project.caption_fixes.has_value() || project.caption_fixes->empty()) {
        return text;
    }
    // Sort keys longest-first so longer phrases replace before shorter substrings.
    std::vector<std::pair<std::string, std::string>> rules(
        project.caption_fixes->begin(), project.caption_fixes->end()
    );
    std::sort(rules.begin(), rules.end(), [](const auto& a, const auto& b) {
        return a.first.size() > b.first.size();
    });
    for (const auto& [from, to] : rules) {
        if (from.empty() || from == to) continue;
        size_t pos = 0;
        while ((pos = text.find(from, pos)) != std::string::npos) {
            text.replace(pos, from.size(), to);
            pos += to.size();
        }
    }
    return text;
}

ResolvedCaptionCue resolve_caption_cue_at(const Project& project, double time_sec) {
    if (!project.captions.has_value() || project.captions->hidden) return {};
    const auto& cap = *project.captions;

    // 1. Check explicit CaptionOverride entries (exact match within [ov.time, ov.time + 3.0s] or next override).
    if (!cap.overrides.empty()) {
        auto by_time = [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; };
        if (std::is_sorted(cap.overrides.begin(), cap.overrides.end(), by_time)) {
            auto it = std::upper_bound(
                cap.overrides.begin(), cap.overrides.end(), time_sec,
                [](double t, const CaptionOverride& ov) { return t < ov.time; }
            );
            if (it != cap.overrides.begin()) {
                const size_t idx = static_cast<size_t>(std::distance(cap.overrides.begin(), it)) - 1;
                const double st = cap.overrides[idx].time;
                const double en = (idx + 1 < cap.overrides.size())
                    ? std::min(st + 3.0, cap.overrides[idx + 1].time)
                    : (st + 3.0);
                if (time_sec >= st && time_sec < en) {
                    const std::string fixed = apply_caption_fixes_text(project, cap.overrides[idx].text);
                    return make_interpolated_cue(fixed, st, en, time_sec);
                }
            }
        } else {
            std::vector<const CaptionOverride*> sorted;
            sorted.reserve(cap.overrides.size());
            for (const auto& ov : cap.overrides) sorted.push_back(&ov);
            std::sort(sorted.begin(), sorted.end(), [](const auto* a, const auto* b) { return a->time < b->time; });
            auto it = std::upper_bound(
                sorted.begin(), sorted.end(), time_sec,
                [](double t, const CaptionOverride* ov) { return t < ov->time; }
            );
            if (it != sorted.begin()) {
                const size_t idx = static_cast<size_t>(std::distance(sorted.begin(), it)) - 1;
                const double st = sorted[idx]->time;
                const double en = (idx + 1 < sorted.size())
                    ? std::min(st + 3.0, sorted[idx + 1]->time)
                    : (st + 3.0);
                if (time_sec >= st && time_sec < en) {
                    const std::string fixed = apply_caption_fixes_text(project, sorted[idx]->text);
                    return make_interpolated_cue(fixed, st, en, time_sec);
                }
            }
        }
    }

    // 2. Dynamic clip-bound captions: follow active media clips across move, trim, sourceStart, speed & reverse.
    //    Pass 0 prefers explicitly captioned clips; pass 1 falls back to any active media clip with transcript/sidecar.
    for (int pass = 0; pass < 2; ++pass) {
        for (const auto& c : project.clips) {
            if (!c.asset_id.has_value() || !clip_uses_source(c.kind)) continue;
            if (pass == 0 && !c.captioned.value_or(false)) continue;
            if (time_sec < c.start || time_sec >= c.end()) continue;
            const auto* asset = project.find_asset(*c.asset_id);
            if (!asset) continue;

            double src_t = c.source_time_at(time_sec);
            if (c.is_reversed() && asset->duration > 0.0) {
                src_t = std::clamp(asset->duration - src_t, 0.0, asset->duration);
            }
            const double sp = std::max(0.05, c.speed);

            // 2a. Cached word-level transcript JSON (true per-word karaoke timestamps)
            const auto twords = load_cached_transcript_words(asset->path);
            if (!twords.empty()) {
                // Group transcript words into compact phrase windows (<= 7 words, split on >0.65s pause or sentence punctuation).
                std::vector<std::pair<size_t, size_t>> phrases;
                size_t ps = 0;
                for (size_t i = 0; i < twords.size(); ++i) {
                    const bool gap_break = (i + 1 < twords.size()) && ((twords[i + 1].start - twords[i].end) > 0.65);
                    const char last_ch = twords[i].text.empty() ? '\0' : twords[i].text.back();
                    const bool punct_break = (last_ch == '.' || last_ch == '!' || last_ch == '?');
                    const bool len_break = (i - ps + 1 >= 7);
                    if (gap_break || punct_break || len_break || i + 1 == twords.size()) {
                        phrases.push_back({ps, i + 1});
                        ps = i + 1;
                    }
                }
                for (const auto& [b, e] : phrases) {
                    const double win_src_start = twords[b].start;
                    const double win_src_end = twords[e - 1].end;
                    if (src_t >= win_src_start - 0.02 && src_t < win_src_end + 0.12) {
                        const double tl_s = c.start + (win_src_start - c.source_start) / sp;
                        const double tl_e = c.start + (win_src_end - c.source_start) / sp;

                        // Check original Editroom per-asset captionFixes override first
                        if (project.asset_caption_fixes.has_value()) {
                            auto fit = project.asset_caption_fixes->find(asset->id);
                            if (fit != project.asset_caption_fixes->end()) {
                                for (const auto& afx : fit->second) {
                                    if (std::abs(afx.start - win_src_start) < 0.25 && !afx.text.empty()) {
                                        return make_interpolated_cue(apply_caption_fixes_text(project, afx.text), tl_s, tl_e, time_sec);
                                    }
                                }
                            }
                        }

                        ResolvedCaptionCue cue;
                        cue.start = tl_s;
                        cue.end = tl_e;
                        int active_idx = -1;
                        std::string joined;
                        for (size_t wi = b; wi < e; ++wi) {
                            const std::string wtxt = apply_caption_fixes_text(project, twords[wi].text);
                            if (!joined.empty()) joined.push_back(' ');
                            joined += wtxt;
                            const double w_tl_s = c.start + (twords[wi].start - c.source_start) / sp;
                            const double w_tl_e = c.start + (twords[wi].end - c.source_start) / sp;
                            cue.words.push_back({w_tl_s, w_tl_e, wtxt});
                            if (src_t >= twords[wi].start - 0.02 && src_t <= twords[wi].end + 0.04) {
                                active_idx = static_cast<int>(wi - b);
                            } else if (src_t >= twords[wi].start) {
                                active_idx = static_cast<int>(wi - b);
                            }
                        }
                        cue.text = apply_caption_fixes_text(project, joined);
                        cue.active_word_index = (active_idx >= 0) ? active_idx : 0;
                        return cue;
                    }
                }
            }

            // 2b. Sidecar .srt / .vtt fallback bound dynamically to clip source_time_at()
            const auto cues = load_sidecar_srt_cached(asset->path);
            for (const auto& sc : cues) {
                if (src_t >= sc.start && src_t < sc.end) {
                    const double tl_s = c.start + (sc.start - c.source_start) / sp;
                    const double tl_e = c.start + (sc.end - c.source_start) / sp;
                    return make_interpolated_cue(apply_caption_fixes_text(project, sc.text), tl_s, tl_e, time_sec);
                }
            }
        }
    }
    return {};
}

std::string resolve_caption_text_at(const Project& project, double time_sec) {
    return resolve_caption_cue_at(project, time_sec).text;
}

const std::vector<CaptionPresetSpec>& list_caption_presets() {
    static const std::vector<CaptionPresetSpec> kSpecs = {
        {"default",         "Default",         "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {1.00, 0.86, 0.18, 1.0}, true,  5.0, {0.00, 0.00, 0.00, 1.0}, false, {0.00, 0.00, 0.00, 0.72}, 14.0, "none"},
        {"netflix",         "Netflix",         "Microsoft YaHei UI", false, {0.98, 0.98, 0.98, 1.0}, {0.98, 0.98, 0.98, 1.0}, true,  2.5, {0.05, 0.05, 0.05, 0.9}, false, {0.00, 0.00, 0.00, 0.65}, 8.0,  "fade_up"},
        {"black_bar",       "Black Bar",       "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {1.00, 0.88, 0.25, 1.0}, false, 0.0, {0.00, 0.00, 0.00, 1.0}, true,  {0.04, 0.04, 0.05, 0.84}, 10.0, "none"},
        {"bili",            "Bili Pop",        "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {0.00, 0.68, 0.93, 1.0}, true,  5.5, {0.08, 0.14, 0.26, 1.0}, true,  {0.05, 0.08, 0.16, 0.62}, 18.0, "word_pop"},
        {"tiktok_pop",      "TikTok Pop",      "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {0.82, 1.00, 0.15, 1.0}, true,  8.0, {0.00, 0.00, 0.00, 1.0}, false, {0.00, 0.00, 0.00, 0.72}, 16.0, "word_pop"},
        {"story_clean",     "Story Clean",     "Microsoft YaHei UI", true,  {0.10, 0.11, 0.14, 1.0}, {0.92, 0.28, 0.36, 1.0}, false, 0.0, {1.00, 1.00, 1.00, 1.0}, true,  {0.98, 0.98, 0.99, 0.92}, 18.0, "pop"},
        {"bold_outline",    "Bold Outline",    "Microsoft YaHei UI", true,  {1.00, 0.92, 0.20, 1.0}, {1.00, 0.32, 0.22, 1.0}, true,  9.0, {0.00, 0.00, 0.00, 1.0}, false, {0.00, 0.00, 0.00, 0.72}, 12.0, "word_pop"},
        {"bubble_pill",     "Bubble Pill",     "Microsoft YaHei UI", true,  {0.98, 0.98, 1.00, 1.0}, {1.00, 0.84, 0.22, 1.0}, false, 0.0, {0.00, 0.00, 0.00, 1.0}, true,  {0.10, 0.16, 0.34, 0.88}, 28.0, "pop"},
        {"neon_glow",       "Neon Glow",       "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {0.00, 0.96, 1.00, 1.0}, true,  6.5, {0.88, 0.12, 0.72, 0.95}, false, {0.06, 0.02, 0.12, 0.70}, 16.0, "karaoke_pulse"},
        {"cinema_gold",     "Cinema Gold",     "Georgia",            false, {0.96, 0.84, 0.56, 1.0}, {1.00, 0.94, 0.74, 1.0}, true,  3.0, {0.14, 0.09, 0.04, 0.9}, false, {0.08, 0.06, 0.04, 0.65}, 8.0,  "fade_up"},
        {"vlog_cream",      "Vlog Cream",      "Microsoft YaHei UI", true,  {0.25, 0.18, 0.14, 1.0}, {0.86, 0.42, 0.18, 1.0}, false, 0.0, {0.25, 0.18, 0.14, 1.0}, true,  {0.98, 0.94, 0.86, 0.92}, 20.0, "fade_up"},
        {"podcast_box",     "Podcast Box",     "Microsoft YaHei UI", true,  {0.96, 0.96, 0.99, 1.0}, {0.32, 0.92, 0.84, 1.0}, false, 0.0, {0.00, 0.00, 0.00, 1.0}, true,  {0.16, 0.10, 0.28, 0.90}, 16.0, "karaoke_pulse"},
        {"news_ticker",     "News Ticker",     "Microsoft YaHei UI", true,  {1.00, 1.00, 1.00, 1.0}, {1.00, 0.90, 0.25, 1.0}, false, 0.0, {0.00, 0.00, 0.00, 1.0}, true,  {0.78, 0.08, 0.12, 0.94}, 4.0,  "none"},
        {"minimal_gray",    "Minimal Gray",    "Microsoft YaHei UI", false, {0.92, 0.94, 0.96, 1.0}, {1.00, 1.00, 1.00, 1.0}, false, 0.0, {0.00, 0.00, 0.00, 1.0}, true,  {0.14, 0.16, 0.19, 0.72}, 12.0, "fade_up"},
        {"retro_arcade",    "Retro Arcade",    "Consolas",           true,  {0.25, 1.00, 0.45, 1.0}, {1.00, 0.88, 0.15, 1.0}, true,  6.0, {0.04, 0.06, 0.04, 1.0}, true,  {0.05, 0.05, 0.08, 0.86}, 6.0,  "word_pop"},
        {"pastel_soft",     "Pastel Soft",     "Microsoft YaHei UI", true,  {0.34, 0.16, 0.30, 1.0}, {0.88, 0.26, 0.54, 1.0}, false, 0.0, {1.00, 1.00, 1.00, 1.0}, true,  {0.99, 0.88, 0.92, 0.92}, 22.0, "pop"},
        {"cyber_cyan",      "Cyber Cyan",      "Microsoft YaHei UI", true,  {0.18, 0.96, 1.00, 1.0}, {1.00, 0.24, 0.68, 1.0}, true,  4.0, {0.02, 0.14, 0.22, 1.0}, true,  {0.03, 0.06, 0.12, 0.86}, 10.0, "karaoke_pulse"},
        {"editorial_serif", "Editorial Serif", "Georgia",            false, {0.98, 0.96, 0.90, 1.0}, {0.96, 0.78, 0.36, 1.0}, true,  3.0, {0.06, 0.06, 0.06, 0.9}, false, {0.08, 0.08, 0.08, 0.65}, 8.0,  "fade_up"},
        {"cinema_clean",    "Cinema Clean",    "HarmonyOS Sans SC",  true,  {1.00, 1.00, 1.00, 1.0}, {1.00, 1.00, 1.00, 1.0}, true,  3.5, {0.00, 0.00, 0.00, 1.0}, false, {0.00, 0.00, 0.00, 0.0},  0.0,  "none"}
    };
    return kSpecs;
}

CaptionPresetSpec resolve_caption_preset(const std::string& preset_name) {
    const auto& all = list_caption_presets();
    for (const auto& s : all) {
        if (s.id == preset_name) return s;
    }
    return all.front();
}

std::string semantic_wrap_subtitle_text(const std::string& text, size_t max_units_per_line) {
    if (text.empty() || text.find('\n') != std::string::npos) return text;
    const size_t limit = std::max<size_t>(8, max_units_per_line);

    struct Seg {
        std::string utf8;
        size_t units = 0;
        bool break_after_preferred = false;
        bool break_before_preferred = false;
        bool is_space = false;
    };
    auto is_break_punct_cp = [](uint32_t cp) -> bool {
        switch (cp) {
            case ',': case '.': case '!': case '?': case ';': case ':':
            case 0xFF0Cu: case 0x3002u: case 0xFF01u: case 0xFF1Fu:
            case 0x3001u: case 0xFF1Bu: case 0xFF1Au:
                return true;
            default:
                return false;
        }
    };

    std::vector<Seg> segs;
    size_t total_units = 0;
    size_t i = 0;
    const size_t n = text.size();
    while (i < n) {
        const unsigned char b = static_cast<unsigned char>(text[i]);
        if (b == ' ' || b == '\t') {
            segs.push_back({" ", 1, true, false, true});
            ++total_units;
            ++i;
            continue;
        }
        if (b >= 0x80u) {
            size_t len = ((b & 0xF8u) == 0xF0u) ? 4 : (((b & 0xF0u) == 0xE0u) ? 3 : 2);
            if (i + len > n) len = n - i;
            const std::string ch = text.substr(i, len);
            const auto cps = decode_utf8_codepoints_safe(ch);
            const uint32_t cp = cps.empty() ? 0u : cps[0];
            if (!segs.empty() && !segs.back().is_space && is_utf8_no_line_start_punct_cp(cp)) {
                segs.back().utf8 += ch;
                segs.back().units += 2;
                if (is_break_punct_cp(cp)) segs.back().break_after_preferred = true;
            } else {
                const bool brk_after = is_break_punct_cp(cp);
                segs.push_back({ch, 2, brk_after, false, false});
            }
            total_units += 2;
            i += len;
        } else {
            const size_t st = i;
            while (i < n && static_cast<unsigned char>(text[i]) < 0x80u && text[i] != ' ' && text[i] != '\t') ++i;
            std::string word = text.substr(st, i - st);
            std::string low = word;
            for (char& c : low) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
            const bool brk_before = (low == "and" || low == "but" || low == "or" || low == "so" ||
                                     low == "because" || low == "when" || low == "that" || low == "which");
            const bool brk_after = (!word.empty() && is_break_punct_cp(static_cast<unsigned char>(word.back())));
            segs.push_back({word, word.size(), brk_after, brk_before, false});
            total_units += word.size();
        }
    }

    if (total_units <= limit || segs.size() < 2) return text;

    static const std::set<std::string> kZhConj = {
        "\xE4\xBD\x86\xE6\x98\xAF", // 但是
        "\xE8\x80\x8C\xE4\xB8\x94", // 而且
        "\xE5\x9B\xA0\xE4\xB8\xBA", // 因为
        "\xE6\x89\x80\xE4\xBB\xA5", // 所以
        "\xE7\x84\xB6\xE5\x90\x8E", // 然后
        "\xE4\xB8\x8D\xE8\xBF\x87", // 不过
        "\xE5\xA6\x82\xE6\x9E\x9C", // 如果
        "\xE4\xBB\xA5\xE5\x8F\x8A"  // 以及
    };
    for (size_t k = 0; k + 1 < segs.size(); ++k) {
        if (kZhConj.count(segs[k].utf8 + segs[k + 1].utf8)) {
            segs[k].break_before_preferred = true;
        }
    }

    const size_t target_lines = std::min<size_t>(3, (total_units + limit - 1) / limit);
    const double ideal_line_u = static_cast<double>(total_units) / static_cast<double>(target_lines);

    std::string out;
    size_t line_u = 0;
    size_t lines_emitted = 0;
    for (size_t k = 0; k < segs.size(); ++k) {
        if (lines_emitted + 1 < target_lines && line_u > 0) {
            const bool over_limit = (line_u + segs[k].units > limit);
            const bool near_ideal = (static_cast<double>(line_u) >= ideal_line_u * 0.72);
            const bool semantic_cut = (k > 0 && segs[k - 1].break_after_preferred) || segs[k].break_before_preferred;
            if (over_limit || (near_ideal && semantic_cut)) {
                while (!out.empty() && out.back() == ' ') out.pop_back();
                out.push_back('\n');
                line_u = 0;
                ++lines_emitted;
                if (segs[k].is_space) continue;
            }
        }
        if (line_u == 0 && segs[k].is_space) continue;
        out += segs[k].utf8;
        line_u += segs[k].units;
    }
    return out;
}

namespace {
std::pair<double, double> anchor_to_xy(const std::optional<std::string>& anchor, double fallback_y) {
    const double fy = std::clamp(fallback_y, 0.10, 0.95);
    if (!anchor.has_value() || anchor->empty() || *anchor == "bottom_center") return {0.50, fy};
    const std::string& a = *anchor;
    if (a == "top_left")      return {0.22, 0.14};
    if (a == "top_center")    return {0.50, 0.14};
    if (a == "top_right")     return {0.78, 0.14};
    if (a == "middle_left")   return {0.22, 0.50};
    if (a == "center")        return {0.50, 0.50};
    if (a == "middle_right")  return {0.78, 0.50};
    if (a == "bottom_left")   return {0.22, fy};
    if (a == "bottom_right")  return {0.78, fy};
    return {0.50, fy};
}
} // namespace

std::string compute_captions_source_fingerprint(const Project& project) {
    // Byte-for-byte unified ruling (#260):
    // 1. Primary lines: sorted non-empty overrides (`time.toFixed(3):trimmed`), else sorted ASR cues (`start.toFixed(3):trimmed`), joined by `\n`.
    // 2. If non-empty captionFixes exist (sorted by key `k=v` joined by `;`), append `|fx:` + fixesStr.
    // 3. Standard unsigned 32-bit UTF-16 djb2: h = 5381; h = ((h << 5) + h) + codeUnit -> `cap_<8hex>`.
    auto trim_ws = [](const std::string& s) -> std::string {
        const auto a = s.find_first_not_of(" \t\r\n");
        if (a == std::string::npos) return "";
        const auto b = s.find_last_not_of(" \t\r\n");
        return s.substr(a, b - a + 1);
    };

    std::vector<std::pair<double, std::string>> entries;
    if (project.captions.has_value() && !project.captions->overrides.empty()) {
        entries.reserve(project.captions->overrides.size());
        for (const auto& ov : project.captions->overrides) {
            entries.emplace_back(ov.time, trim_ws(ov.text));
        }
    } else {
        const auto cues = collect_project_export_cues(project, false);
        entries.reserve(cues.size());
        for (const auto& c : cues) {
            entries.emplace_back(c.start, trim_ws(c.text));
        }
    }
    std::stable_sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) {
        return a.first < b.first;
    });

    std::ostringstream payload_ss;
    for (size_t i = 0; i < entries.size(); ++i) {
        if (i > 0) payload_ss << '\n';
        payload_ss << std::fixed << std::setprecision(3) << entries[i].first << ':' << entries[i].second;
    }
    if (project.caption_fixes.has_value() && !project.caption_fixes->empty()) {
        std::ostringstream fx_ss;
        bool first_fx = true;
        for (const auto& [fk, fv] : *project.caption_fixes) {
            if (fk.empty()) continue;
            if (!first_fx) fx_ss << ';';
            first_fx = false;
            fx_ss << fk << '=' << fv;
        }
        const std::string fx_str = fx_ss.str();
        if (!fx_str.empty()) {
            payload_ss << "|fx:" << fx_str;
        }
    }
    const std::string payload = payload_ss.str();

    // Decode UTF-8 to UTF-16 code units to match JS string.charCodeAt(i) identically for ASCII, CJK, and emoji.
    uint32_t h = 5381u;
    auto step = [&](uint16_t unit) {
        h = ((h << 5) + h) + static_cast<uint32_t>(unit);
    };
    size_t i = 0;
    while (i < payload.size()) {
        const unsigned char b0 = static_cast<unsigned char>(payload[i]);
        uint32_t cp = 0;
        if (b0 < 0x80) {
            cp = b0;
            i += 1;
        } else if ((b0 & 0xE0) == 0xC0 && i + 1 < payload.size()) {
            cp = ((b0 & 0x1Fu) << 6) | (static_cast<unsigned char>(payload[i + 1]) & 0x3Fu);
            i += 2;
        } else if ((b0 & 0xF0) == 0xE0 && i + 2 < payload.size()) {
            cp = ((b0 & 0x0Fu) << 12) |
                 ((static_cast<unsigned char>(payload[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(payload[i + 2]) & 0x3Fu);
            i += 3;
        } else if ((b0 & 0xF8) == 0xF0 && i + 3 < payload.size()) {
            cp = ((b0 & 0x07u) << 18) |
                 ((static_cast<unsigned char>(payload[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(payload[i + 2]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(payload[i + 3]) & 0x3Fu);
            i += 4;
        } else {
            cp = b0;
            i += 1;
        }
        if (cp <= 0xFFFFu) {
            step(static_cast<uint16_t>(cp));
        } else {
            const uint32_t v = cp - 0x10000u;
            step(static_cast<uint16_t>(0xD800u + (v >> 10)));
            step(static_cast<uint16_t>(0xDC00u + (v & 0x3FFu)));
        }
    }

    std::ostringstream oss;
    oss << "cap_" << std::hex << std::setfill('0') << std::setw(8) << h;
    return oss.str();
}

bool is_bilingual_translation_stale(const Project& project) {
    if (!project.captions.has_value()) return false;
    const auto& st = project.captions->style;
    if (!st.bilingual_enabled.value_or(false)) return false;
    if (!st.translation_fingerprint.has_value() || st.translation_fingerprint->empty()) return true;
    return *st.translation_fingerprint != compute_captions_source_fingerprint(project);
}

std::shared_ptr<const std::vector<uint8_t>> render_caption_cue_rgba_shared(
    const ResolvedCaptionCue& cue,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height,
    double time_sec
) {
    if (cue.text.empty() || out_width == 0 || out_height == 0) {
        return std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(out_width) * out_height * 4, 0);
    }

    const auto preset = resolve_caption_preset(style.preset.value_or("default"));
    const bool has_custom_preset = style.preset.has_value() && !style.preset->empty() && *style.preset != "default";

    std::string display_text = cue.text;
    const bool eff_pill = style.pill_bg.value_or(preset.pill_bg);
    const bool clean_single_line = (preset.id == "cinema_clean" || (!eff_pill && out_width >= out_height));
    const size_t wrap_limit = (out_width < out_height) ? 18u : (clean_single_line ? 44u : 34u);
    display_text = semantic_wrap_subtitle_text(display_text, wrap_limit);

    if (style.bilingual_enabled.value_or(false) && style.bilingual_lines.has_value() && !style.bilingual_lines->empty()) {
        std::string second;
        if (auto it = style.bilingual_lines->find(cue.text); it != style.bilingual_lines->end()) {
            second = it->second;
        } else {
            std::ostringstream tk;
            tk << std::fixed << std::setprecision(2) << cue.start;
            if (auto it2 = style.bilingual_lines->find(tk.str()); it2 != style.bilingual_lines->end()) {
                second = it2->second;
            }
        }
        if (!second.empty()) {
            display_text += "\n" + semantic_wrap_subtitle_text(second, wrap_limit + 6);
        }
    }

    const auto [ax, ay] = anchor_to_xy(style.anchor, style.y);

    TextStyle ts;
    ts.text = display_text;
    ts.font_name = preset.font_name;
    ts.bold = preset.bold;
    ts.size = std::clamp(style.size, 20.0, 220.0);
    ts.color = style.text_color.value_or(preset.text_color);
    ts.x = ax;
    ts.y = ay;

    // Always honor explicit user `style.outline` (even on presets whose default outline is off);
    // only fall back to preset outline width when user did not explicitly specify `outline_width`.
    const bool eff_outline = style.outline;
    const double default_ow = (has_custom_preset && preset.outline && preset.outline_width > 0.05)
        ? preset.outline_width
        : std::max(3.0, ts.size * 0.08);
    const double out_w_px = !eff_outline
        ? 0.0
        : std::clamp(style.outline_width.value_or(default_ow), 0.0, 40.0);
    if (out_w_px > 0.05) {
        ts.outline = TextOutline{true, style.outline_color.value_or(preset.outline_color), out_w_px};
    } else {
        ts.outline.reset();
    }
    ts.shadow = TextShadow{true, RGBA::black(), 0.72, 10.0, 4.0};

    CaptionRenderExtra extra;
    extra.pill_bg = style.pill_bg.value_or(preset.pill_bg);
    extra.pill_color = style.pill_color.value_or(preset.pill_color);
    extra.pill_radius = style.pill_radius.value_or(preset.pill_radius);

    const RGBA hl_color = style.highlight_color.value_or(preset.highlight_color);
    const int hl_idx = (style.highlight && cue.active_word_index >= 0) ? cue.active_word_index : -1;

    const std::string eff_motion = style.motion.value_or(preset.default_motion);
    if (hl_idx >= 0 && time_sec >= 0.0 && static_cast<size_t>(hl_idx) < cue.words.size()) {
        const auto& w = cue.words[static_cast<size_t>(hl_idx)];
        const double w_dur = std::max(0.06, w.end - w.start);
        const double w_el = std::clamp(time_sec - w.start, 0.0, w_dur);
        if (eff_motion == "word_pop") {
            const double u = std::clamp(w_el / 0.14, 0.0, 1.0);
            const double raw_s = 1.0 + 0.18 * std::sin(u * kPi) * (1.0 - 0.35 * u);
            extra.hl_scale = std::round(raw_s * 50.0) / 50.0;
        } else if (eff_motion == "karaoke_pulse") {
            const double frac = std::clamp(w_el / w_dur, 0.0, 1.0);
            const double raw_s = 1.0 + 0.12 * std::sin(frac * kPi);
            extra.hl_scale = std::round(raw_s * 50.0) / 50.0;
        }
    }

    if (hl_idx < 0 && !extra.pill_bg) {
        return render_text_layer_rgba_shared(ts, out_width, out_height);
    }

    std::ostringstream key_oss;
    key_oss << build_cache_key(ts, out_width, out_height)
            << "|K:" << hl_idx << "|"
            << static_cast<int>(std::lround(hl_color.r * 255)) << ","
            << static_cast<int>(std::lround(hl_color.g * 255)) << ","
            << static_cast<int>(std::lround(hl_color.b * 255)) << ","
            << static_cast<int>(std::lround(hl_color.a * 255))
            << "|P:" << (extra.pill_bg ? 1 : 0) << ","
            << static_cast<int>(std::lround(extra.pill_color.r * 255)) << ","
            << static_cast<int>(std::lround(extra.pill_color.g * 255)) << ","
            << static_cast<int>(std::lround(extra.pill_color.b * 255)) << ","
            << static_cast<int>(std::lround(extra.pill_color.a * 255)) << ","
            << static_cast<int>(std::lround(extra.pill_radius))
            << "|HS:" << static_cast<int>(std::lround(extra.hl_scale * 100.0));
    const std::string key = key_oss.str();
    if (auto cached = text_cache().find(key)) return cached;

    auto rendered = std::make_shared<std::vector<uint8_t>>(
        rasterize_text_gdiplus(ts, out_width, out_height, hl_idx, &hl_color, &extra)
    );
    text_cache().put(key, rendered);
    return rendered;
}

std::shared_ptr<const std::vector<uint8_t>> render_caption_layer_rgba_shared(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    ResolvedCaptionCue cue;
    cue.text = text;
    cue.active_word_index = -1;
    return render_caption_cue_rgba_shared(cue, style, out_width, out_height);
}

std::vector<uint8_t> render_caption_layer_rgba(
    const std::string& text,
    const CaptionStyle& style,
    uint32_t out_width,
    uint32_t out_height
) {
    auto shared = render_caption_layer_rgba_shared(text, style, out_width, out_height);
    return shared ? *shared : std::vector<uint8_t>{};
}

namespace {

double parse_subtitle_timestamp(std::string s) {
    auto trim = [](std::string& x) {
        const auto a = x.find_first_not_of(" \t\r\n");
        if (a == std::string::npos) { x.clear(); return; }
        const auto b = x.find_last_not_of(" \t\r\n");
        x = x.substr(a, b - a + 1);
    };
    trim(s);
    // Strip optional trailing WebVTT cue settings (e.g. "00:00:03.500 align:center position:50%")
    const auto sp = s.find_first_of(" \t");
    if (sp != std::string::npos) s.resize(sp);
    if (s.empty()) return -1.0;

    // Normalize decimal separator ',' -> '.'
    for (char& ch : s) if (ch == ',') ch = '.';

    // Split by ':' -> supports HH:MM:SS.mmm and MM:SS.mmm
    std::vector<std::string> parts;
    std::istringstream iss(s);
    std::string tok;
    while (std::getline(iss, tok, ':')) parts.push_back(tok);
    try {
        if (parts.size() == 3) {
            const double h = std::stod(parts[0]);
            const double m = std::stod(parts[1]);
            const double sec = std::stod(parts[2]);
            if (h < 0.0 || m < 0.0 || sec < 0.0) return -1.0;
            return h * 3600.0 + m * 60.0 + sec;
        }
        if (parts.size() == 2) {
            const double m = std::stod(parts[0]);
            const double sec = std::stod(parts[1]);
            if (m < 0.0 || sec < 0.0) return -1.0;
            return m * 60.0 + sec;
        }
    } catch (...) {
        return -1.0;
    }
    return -1.0;
}

std::string format_subtitle_timestamp(double sec, char decimal_sep) {
    sec = std::max(0.0, sec);
    const int64_t total_ms = static_cast<int64_t>(std::llround(sec * 1000.0));
    const int64_t ms = total_ms % 1000;
    const int64_t total_s = total_ms / 1000;
    const int64_t s = total_s % 60;
    const int64_t m = (total_s / 60) % 60;
    const int64_t h = total_s / 3600;
    std::ostringstream oss;
    oss << std::setfill('0')
        << std::setw(2) << h << ':'
        << std::setw(2) << m << ':'
        << std::setw(2) << s << decimal_sep
        << std::setw(3) << ms;
    return oss.str();
}

} // namespace

std::vector<SubtitleCue> collect_project_export_cues(const Project& project, bool apply_fixes) {
    std::vector<SubtitleCue> cues;
    if (project.captions.has_value() && !project.captions->overrides.empty()) {
        std::vector<CaptionOverride> sorted = project.captions->overrides;
        std::sort(sorted.begin(), sorted.end(), [](const CaptionOverride& a, const CaptionOverride& b) {
            return a.time < b.time;
        });
        for (size_t i = 0; i < sorted.size(); ++i) {
            const double st = std::max(0.0, sorted[i].time);
            double en = st + 3.0;
            if (i + 1 < sorted.size()) {
                en = std::max(st + 0.25, std::min(st + 3.0, sorted[i + 1].time));
            }
            std::string body = apply_fixes ? apply_caption_fixes_text(project, sorted[i].text) : sorted[i].text;
            if (!body.empty()) cues.push_back({st, en, std::move(body)});
        }
        return cues;
    }

    // Dynamic clip-bound captions: prefer disk word-level Transcripts/*.json, falling back to sidecar .srt/.vtt.
    bool any_captioned = false;
    for (const auto& c : project.clips) {
        if (c.captioned.value_or(false)) { any_captioned = true; break; }
    }
    std::set<std::string> seen_links;
    for (const auto& c : project.clips) {
        if (!c.asset_id.has_value() || !clip_uses_source(c.kind) || c.is_reversed()) continue;
        if (any_captioned && !c.captioned.value_or(false)) continue;
        // Avoid duplicating cues when linked video + audio share the same source interval.
        if (c.link_id.has_value()) {
            if (seen_links.count(*c.link_id)) continue;
            seen_links.insert(*c.link_id);
        }
        const auto* asset = project.find_asset(*c.asset_id);
        if (!asset) continue;
        const double sp = std::max(0.05, c.speed);
        const double src_start = c.source_start;
        const double src_end = c.source_start + c.source_length();

        const auto twords = load_cached_transcript_words(asset->path);
        if (!twords.empty()) {
            // Collect transcript words overlapping this clip's source span.
            std::vector<CachedTranscriptWord> in_span;
            for (const auto& w : twords) {
                const double mid = 0.5 * (w.start + w.end);
                if (mid >= src_start && mid < src_end) in_span.push_back(w);
            }
            size_t ps = 0;
            for (size_t i = 0; i < in_span.size(); ++i) {
                const bool gap_break = (i + 1 < in_span.size()) && ((in_span[i + 1].start - in_span[i].end) > 0.65);
                const char last_ch = in_span[i].text.empty() ? '\0' : in_span[i].text.back();
                const bool punct_break = (last_ch == '.' || last_ch == '!' || last_ch == '?');
                const bool len_break = (i - ps + 1 >= 7);
                if (gap_break || punct_break || len_break || i + 1 == in_span.size()) {
                    const double s0 = std::max(in_span[ps].start, src_start);
                    const double s1 = std::min(in_span[i].end, src_end);
                    const double tl_s = c.start + (s0 - src_start) / sp;
                    const double tl_e = std::min(c.end(), std::max(tl_s + 0.15, c.start + (s1 - src_start) / sp));
                    std::string joined;
                    if (apply_fixes && project.asset_caption_fixes.has_value()) {
                        auto fit = project.asset_caption_fixes->find(asset->id);
                        if (fit != project.asset_caption_fixes->end()) {
                            for (const auto& afx : fit->second) {
                                if (std::abs(afx.start - in_span[ps].start) < 0.25 && !afx.text.empty()) {
                                    joined = afx.text;
                                    break;
                                }
                            }
                        }
                    }
                    if (joined.empty()) {
                        for (size_t wi = ps; wi <= i; ++wi) {
                            if (!joined.empty()) joined.push_back(' ');
                            joined += in_span[wi].text;
                        }
                    }
                    std::string body = apply_fixes ? apply_caption_fixes_text(project, joined) : joined;
                    if (!body.empty() && tl_e > tl_s + 0.05) {
                        cues.push_back({tl_s, tl_e, std::move(body)});
                    }
                    ps = i + 1;
                }
            }
            continue;
        }

        const auto sidecar = load_sidecar_srt_cached(asset->path);
        for (const auto& sc : sidecar) {
            if (sc.end <= src_start || sc.start >= src_end) continue;
            const double s0 = std::max(sc.start, src_start);
            const double s1 = std::min(sc.end, src_end);
            const double tl_s = c.start + (s0 - src_start) / sp;
            const double tl_e = c.start + (s1 - src_start) / sp;
            if (tl_e > tl_s + 0.05) {
                std::string body = apply_fixes ? apply_caption_fixes_text(project, sc.text) : sc.text;
                if (!body.empty()) cues.push_back({tl_s, tl_e, std::move(body)});
            }
        }
    }
    std::sort(cues.begin(), cues.end(), [](const SubtitleCue& a, const SubtitleCue& b) { return a.start < b.start; });
    return cues;
}

std::vector<SubtitleCue> parse_subtitle_text(const std::string& content) {
    std::string text = content;
    // Strip UTF-8 BOM if present
    if (text.size() >= 3 &&
        static_cast<unsigned char>(text[0]) == 0xEF &&
        static_cast<unsigned char>(text[1]) == 0xBB &&
        static_cast<unsigned char>(text[2]) == 0xBF) {
        text.erase(0, 3);
    }

    std::vector<SubtitleCue> cues;
    std::istringstream iss(text);
    std::string line;
    bool skipping_vtt_block = false;

    while (std::getline(iss, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (skipping_vtt_block) {
            if (line.empty()) skipping_vtt_block = false;
            continue;
        }
        if (line.rfind("WEBVTT", 0) == 0) continue;
        if (line.rfind("NOTE", 0) == 0 || line.rfind("STYLE", 0) == 0 || line.rfind("REGION", 0) == 0) {
            skipping_vtt_block = true;
            continue;
        }
        const size_t arrow = line.find("-->");
        if (arrow == std::string::npos) continue;

        const double st = parse_subtitle_timestamp(line.substr(0, arrow));
        const double en = parse_subtitle_timestamp(line.substr(arrow + 3));
        if (st < 0.0 || en <= st) continue;

        std::string body;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) break;
            if (!body.empty()) body += "\n";
            body += line;
        }
        if (!body.empty()) {
            cues.push_back({st, en, std::move(body)});
        }
    }

    std::sort(cues.begin(), cues.end(), [](const SubtitleCue& a, const SubtitleCue& b) { return a.start < b.start; });
    return cues;
}

std::string serialize_captions_srt(const Project& project, bool apply_fixes) {
    const auto cues = collect_project_export_cues(project, apply_fixes);
    std::ostringstream oss;
    for (size_t i = 0; i < cues.size(); ++i) {
        oss << (i + 1) << "\n"
            << format_subtitle_timestamp(cues[i].start, ',') << " --> "
            << format_subtitle_timestamp(cues[i].end, ',') << "\n"
            << cues[i].text << "\n\n";
    }
    return oss.str();
}

std::vector<std::string> list_installed_system_fonts() {
    std::set<std::string> unique;
#ifdef _WIN32
    auto& rt = gdiplus_runtime();
    if (rt.ok) {
        std::lock_guard<std::mutex> lk(rt.mu);
        Gdiplus::InstalledFontCollection ifc;
        const INT count = ifc.GetFamilyCount();
        if (count > 0) {
            std::vector<Gdiplus::FontFamily> families(static_cast<size_t>(count));
            INT found = 0;
            if (ifc.GetFamilies(count, families.data(), &found) == Gdiplus::Ok) {
                for (INT i = 0; i < found; ++i) {
                    WCHAR name[LF_FACESIZE]{};
                    if (families[static_cast<size_t>(i)].GetFamilyName(name) == Gdiplus::Ok && name[0] != L'\0') {
                        std::string u8 = wide_to_utf8(name);
                        if (!u8.empty()) unique.insert(std::move(u8));
                    }
                }
            }
        }
    }
#elif defined(__APPLE__)
#if defined(__clang__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#endif
    CFArrayRef fams = CTFontManagerCopyAvailableFontFamilyNames();
#if defined(__clang__)
#pragma clang diagnostic pop
#endif
    if (fams) {
        const CFIndex n = CFArrayGetCount(fams);
        for (CFIndex i = 0; i < n; ++i) {
            auto str = static_cast<CFStringRef>(CFArrayGetValueAtIndex(fams, i));
            if (!str) continue;
            char buf[256]{};
            if (CFStringGetCString(str, buf, sizeof(buf), kCFStringEncodingUTF8) && buf[0] != '\0') {
                unique.insert(buf);
            }
        }
        CFRelease(fams);
    }
#else
    static const char* kFontDirs[] = {"/usr/share/fonts", "/usr/local/share/fonts"};
    std::error_code ec;
    for (const char* d : kFontDirs) {
        if (!std::filesystem::exists(d, ec)) continue;
        std::error_code rec_ec;
        for (auto it = std::filesystem::recursive_directory_iterator(
                 d, std::filesystem::directory_options::skip_permission_denied, rec_ec);
             !rec_ec && it != std::filesystem::recursive_directory_iterator();
             it.increment(rec_ec)) {
            std::error_code fe_ec;
            if (!it->is_regular_file(fe_ec) || fe_ec) continue;
            auto ext = it->path().extension().string();
            std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            if (ext == ".ttf" || ext == ".otf" || ext == ".ttc") {
                unique.insert(it->path().stem().string());
            }
        }
    }
#endif
    return std::vector<std::string>(unique.begin(), unique.end());
}

FontVerifyResult verify_system_font(const std::string& font_name) {
    FontVerifyResult res;
    res.requested = font_name;
    auto to_lower = [](std::string s) {
        std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return s;
    };
    const std::string req_low = to_lower(font_name);
    if (req_low.empty() || req_low == "system" || req_low == "sans-serif") {
        res.installed = true;
        res.matched_family = font_name.empty() ? "System" : font_name;
        return res;
    }

    const auto fonts = list_installed_system_fonts();
    for (const auto& f : fonts) {
        if (to_lower(f) == req_low) {
            res.installed = true;
            res.matched_family = f;
            return res;
        }
    }

    // Collect closest suggestions by substring or shared prefix match.
    std::vector<std::pair<int, std::string>> scored;
    for (const auto& f : fonts) {
        const std::string fl = to_lower(f);
        int score = 0;
        if (fl.find(req_low) != std::string::npos || req_low.find(fl) != std::string::npos) {
            score += 100;
        } else {
            size_t pref = 0;
            while (pref < fl.size() && pref < req_low.size() && fl[pref] == req_low[pref]) ++pref;
            score += static_cast<int>(pref * 10);
        }
        if (score >= 20) scored.push_back({score, f});
    }
    std::sort(scored.begin(), scored.end(), [](const auto& a, const auto& b) {
        if (a.first != b.first) return a.first > b.first;
        return a.second < b.second;
    });
    for (size_t i = 0; i < std::min<size_t>(5, scored.size()); ++i) {
        res.suggestions.push_back(scored[i].second);
    }
    if (res.suggestions.empty()) {
        for (const char* def_f : {"Microsoft YaHei UI", "Segoe UI", "Arial", "Helvetica Neue"}) {
            for (const auto& f : fonts) {
                if (to_lower(f) == to_lower(def_f)) {
                    res.suggestions.push_back(f);
                    break;
                }
            }
            if (res.suggestions.size() >= 3) break;
        }
    }
    return res;
}

std::string serialize_captions_vtt(const Project& project, bool apply_fixes) {
    const auto cues = collect_project_export_cues(project, apply_fixes);
    std::ostringstream oss;
    oss << "WEBVTT\n\n";
    for (size_t i = 0; i < cues.size(); ++i) {
        oss << format_subtitle_timestamp(cues[i].start, '.') << " --> "
            << format_subtitle_timestamp(cues[i].end, '.') << "\n"
            << cues[i].text << "\n\n";
    }
    return oss.str();
}

} // namespace directcut
