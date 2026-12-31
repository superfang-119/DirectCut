// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/capcut_import.hpp"
#include "directstudio/studio_mcp_engine.hpp"
#include <iomanip>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shellapi.h>
#endif

namespace fs = std::filesystem;

namespace {

std::string resolve_export_default_dir_utf8() {
    std::error_code ec;
#ifdef _WIN32
    if (const std::string up = directcut::get_env_utf8("USERPROFILE"); !up.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(up) / "Videos" / "DirectCut");
    }
#elif defined(__APPLE__)
    if (const std::string hm = directcut::get_env_utf8("HOME"); !hm.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(hm) / "Movies" / "DirectCut");
    }
#else
    if (const std::string hm = directcut::get_env_utf8("HOME"); !hm.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(hm) / "Videos" / "DirectCut");
    }
#endif
    return directcut::path_to_generic_utf8(fs::temp_directory_path(ec) / "DirectCutExports");
}

bool show_export_path_in_os_folder(const fs::path& target, bool is_dir) {
#ifdef _WIN32
    if (is_dir) {
        const std::wstring wdir = target.wstring();
        const HINSTANCE hi = ShellExecuteW(nullptr, L"open", wdir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return reinterpret_cast<intptr_t>(hi) > 32;
    }
    const std::wstring arg = L"/select,\"" + target.wstring() + L"\"";
    const HINSTANCE hi = ShellExecuteW(nullptr, L"open", L"explorer.exe", arg.c_str(), nullptr, SW_SHOWNORMAL);
    return reinterpret_cast<intptr_t>(hi) > 32;
#else
    (void)target;
    (void)is_dir;
    return false;
#endif
}

// ---- #148 manage_delivery_pack pure C++20 UTF-8 / RGBA8 / DirectWrite helpers ----

std::vector<std::string> dp_split_utf8_chars(const std::string& s) {
    std::vector<std::string> out;
    size_t i = 0;
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i]);
        size_t len = 1;
        if ((c & 0x80u) == 0x00u) len = 1;
        else if ((c & 0xE0u) == 0xC0u) len = 2;
        else if ((c & 0xF0u) == 0xE0u) len = 3;
        else if ((c & 0xF8u) == 0xF0u) len = 4;
        if (i + len > s.size()) len = s.size() - i;
        out.push_back(s.substr(i, len));
        i += len;
    }
    return out;
}

size_t dp_count_visible_chars(const std::string& s) {
    size_t n = 0;
    for (const auto& ch : dp_split_utf8_chars(s)) {
        if (ch == " " || ch == "\t" || ch == "\r" || ch == "\n") continue;
        ++n;
    }
    return n;
}

std::string dp_sanitize_filename_stem(const std::string& raw, const std::string& fallback) {
    std::string out;
    out.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (ch < 32 || ch == '<' || ch == '>' || ch == ':' || ch == '"' ||
            ch == '/' || ch == '\\' || ch == '|' || ch == '?' || ch == '*') {
            out.push_back('_');
        } else {
            out.push_back(static_cast<char>(ch));
        }
    }
    while (!out.empty() && (out.back() == ' ' || out.back() == '.' || out.back() == '_')) out.pop_back();
    while (!out.empty() && (out.front() == ' ' || out.front() == '.' || out.front() == '_')) out.erase(out.begin());
    return out.empty() ? fallback : out;
}

std::string dp_pick_installed_font(const std::vector<std::string>& candidates, const std::string& fallback) {
    for (const auto& name : candidates) {
        const auto vr = directcut::verify_system_font(name);
        if (vr.installed && !vr.matched_family.empty()) return vr.matched_family;
    }
    return fallback;
}

inline void dp_blend_pixel(uint8_t* dst, uint8_t sr, uint8_t sg, uint8_t sb, uint8_t sa) {
    if (sa == 0) return;
    if (sa == 255) {
        dst[0] = sr; dst[1] = sg; dst[2] = sb; dst[3] = 255;
        return;
    }
    const float a_s = static_cast<float>(sa) / 255.0f;
    const float a_d = static_cast<float>(dst[3]) / 255.0f;
    const float a_out = a_s + a_d * (1.0f - a_s);
    if (a_out <= 1e-6f) {
        dst[0] = dst[1] = dst[2] = dst[3] = 0;
        return;
    }
    const float r = (static_cast<float>(sr) * a_s + static_cast<float>(dst[0]) * a_d * (1.0f - a_s)) / a_out;
    const float g = (static_cast<float>(sg) * a_s + static_cast<float>(dst[1]) * a_d * (1.0f - a_s)) / a_out;
    const float b = (static_cast<float>(sb) * a_s + static_cast<float>(dst[2]) * a_d * (1.0f - a_s)) / a_out;
    dst[0] = static_cast<uint8_t>(std::clamp(std::lround(r), 0L, 255L));
    dst[1] = static_cast<uint8_t>(std::clamp(std::lround(g), 0L, 255L));
    dst[2] = static_cast<uint8_t>(std::clamp(std::lround(b), 0L, 255L));
    dst[3] = static_cast<uint8_t>(std::clamp(std::lround(a_out * 255.0f), 0L, 255L));
}

float dp_rounded_rect_sdf(float px, float py, float cx, float cy, float hx, float hy, float r) {
    const float qx = std::abs(px - cx) - (hx - r);
    const float qy = std::abs(py - cy) - (hy - r);
    const float ox = std::max(qx, 0.0f);
    const float oy = std::max(qy, 0.0f);
    return std::hypot(ox, oy) + std::min(std::max(qx, qy), 0.0f) - r;
}

void dp_fill_rounded_rect(
    std::vector<uint8_t>& canvas,
    uint32_t w,
    uint32_t h,
    float x0,
    float y0,
    float rw,
    float rh,
    float radius,
    uint8_t r,
    uint8_t g,
    uint8_t b,
    uint8_t a
) {
    if (rw <= 0.0f || rh <= 0.0f || a == 0) return;
    const float cx = x0 + rw * 0.5f;
    const float cy = y0 + rh * 0.5f;
    const float hx = rw * 0.5f;
    const float hy = rh * 0.5f;
    const float rad = std::clamp(radius, 0.0f, std::min(hx, hy));
    const int ix0 = std::max(0, static_cast<int>(std::floor(x0 - 1.5f)));
    const int iy0 = std::max(0, static_cast<int>(std::floor(y0 - 1.5f)));
    const int ix1 = std::min(static_cast<int>(w) - 1, static_cast<int>(std::ceil(x0 + rw + 1.5f)));
    const int iy1 = std::min(static_cast<int>(h) - 1, static_cast<int>(std::ceil(y0 + rh + 1.5f)));
    for (int y = iy0; y <= iy1; ++y) {
        for (int x = ix0; x <= ix1; ++x) {
            const float d = dp_rounded_rect_sdf(static_cast<float>(x) + 0.5f, static_cast<float>(y) + 0.5f, cx, cy, hx, hy, rad);
            const float cov = std::clamp(0.5f - d, 0.0f, 1.0f);
            if (cov <= 0.0f) continue;
            const uint8_t eff_a = static_cast<uint8_t>(std::clamp(std::lround(static_cast<float>(a) * cov), 0L, 255L));
            dp_blend_pixel(canvas.data() + (static_cast<size_t>(y) * w + static_cast<size_t>(x)) * 4, r, g, b, eff_a);
        }
    }
}

void dp_stroke_rounded_rect(
    std::vector<uint8_t>& canvas,
    uint32_t w,
    uint32_t h,
    float x0,
    float y0,
    float rw,
    float rh,
    float radius,
    float thickness,
    uint8_t r,
    uint8_t g,
    uint8_t b,
    uint8_t a
) {
    if (rw <= 0.0f || rh <= 0.0f || thickness <= 0.0f || a == 0) return;
    const float cx = x0 + rw * 0.5f;
    const float cy = y0 + rh * 0.5f;
    const float hx = rw * 0.5f;
    const float hy = rh * 0.5f;
    const float rad = std::clamp(radius, 0.0f, std::min(hx, hy));
    const float half_t = thickness * 0.5f;
    const int ix0 = std::max(0, static_cast<int>(std::floor(x0 - half_t - 2.0f)));
    const int iy0 = std::max(0, static_cast<int>(std::floor(y0 - half_t - 2.0f)));
    const int ix1 = std::min(static_cast<int>(w) - 1, static_cast<int>(std::ceil(x0 + rw + half_t + 2.0f)));
    const int iy1 = std::min(static_cast<int>(h) - 1, static_cast<int>(std::ceil(y0 + rh + half_t + 2.0f)));
    for (int y = iy0; y <= iy1; ++y) {
        for (int x = ix0; x <= ix1; ++x) {
            const float d = std::abs(dp_rounded_rect_sdf(static_cast<float>(x) + 0.5f, static_cast<float>(y) + 0.5f, cx, cy, hx, hy, rad)) - half_t;
            const float cov = std::clamp(0.5f - d, 0.0f, 1.0f);
            if (cov <= 0.0f) continue;
            const uint8_t eff_a = static_cast<uint8_t>(std::clamp(std::lround(static_cast<float>(a) * cov), 0L, 255L));
            dp_blend_pixel(canvas.data() + (static_cast<size_t>(y) * w + static_cast<size_t>(x)) * 4, r, g, b, eff_a);
        }
    }
}

void dp_blit_rgba_over(
    std::vector<uint8_t>& dst,
    uint32_t dw,
    uint32_t dh,
    const std::vector<uint8_t>& src,
    uint32_t sw,
    uint32_t sh,
    int dst_x,
    int dst_y
) {
    if (src.size() < static_cast<size_t>(sw) * sh * 4) return;
    const int x_start = std::max(0, -dst_x);
    const int y_start = std::max(0, -dst_y);
    const int x_end = std::min(static_cast<int>(sw), static_cast<int>(dw) - dst_x);
    const int y_end = std::min(static_cast<int>(sh), static_cast<int>(dh) - dst_y);
    for (int sy = y_start; sy < y_end; ++sy) {
        const size_t drow = static_cast<size_t>(dst_y + sy) * dw;
        const size_t srow = static_cast<size_t>(sy) * sw;
        for (int sx = x_start; sx < x_end; ++sx) {
            const uint8_t* sp = src.data() + (srow + static_cast<size_t>(sx)) * 4;
            if (sp[3] == 0) continue;
            dp_blend_pixel(dst.data() + (drow + static_cast<size_t>(dst_x + sx)) * 4, sp[0], sp[1], sp[2], sp[3]);
        }
    }
}

void dp_draw_glyph_centered(
    std::vector<uint8_t>& canvas,
    uint32_t cw,
    uint32_t ch,
    const std::string& glyph_utf8,
    const std::string& font_name,
    double desired_px,
    const directcut::RGBA& color,
    bool bold,
    int cx,
    int cy
) {
    if (glyph_utf8.empty()) return;
    // 16:9 tile (320x180) keeps DirectWrite narrow_factor == 1.0 and base_scale == 180/1080 = 1/6.
    constexpr uint32_t kTw = 320;
    constexpr uint32_t kTh = 180;
    directcut::TextStyle ts;
    ts.text = glyph_utf8;
    ts.font_name = font_name;
    ts.bold = bold;
    ts.size = std::clamp(desired_px * (1080.0 / static_cast<double>(kTh)), 48.0, 720.0);
    ts.color = color;
    ts.x = 0.5;
    ts.y = 0.5;
    const auto tile = directcut::render_text_layer_rgba(ts, kTw, kTh);
    if (tile.size() < static_cast<size_t>(kTw) * kTh * 4) return;
    dp_blit_rgba_over(canvas, cw, ch, tile, kTw, kTh, cx - static_cast<int>(kTw / 2), cy - static_cast<int>(kTh / 2));
}

void dp_draw_vertical_plaque_onto(
    std::vector<uint8_t>& canvas,
    uint32_t cw,
    uint32_t ch,
    const std::string& vertical_text,
    const std::string& seal_text,
    const std::string& signature_text,
    const std::string& style_id
) {
    const double unit = static_cast<double>(std::min(cw, ch)) / 1080.0;
    std::vector<std::string> chars;
    for (const auto& cp : dp_split_utf8_chars(vertical_text)) {
        if (cp == " " || cp == "\t" || cp == "\r" || cp == "\n") continue;
        chars.push_back(cp);
        if (chars.size() >= 10) break;
    }
    if (chars.empty()) {
        chars = dp_split_utf8_chars("全本地卡点");
    }

    std::vector<std::string> seal_chars;
    for (const auto& cp : dp_split_utf8_chars(seal_text)) {
        if (cp == " " || cp == "\t" || cp == "\r" || cp == "\n") continue;
        seal_chars.push_back(cp);
        if (seal_chars.size() >= 4) break;
    }

    // Theme palette
    uint8_t bg_r = 246, bg_g = 239, bg_b = 224, bg_a = 236;
    uint8_t border_r = 166, border_g = 52, border_b = 44, border_a = 225;
    uint8_t inner_r = 194, inner_g = 152, inner_b = 98, inner_a = 170;
    directcut::RGBA text_col{0.11, 0.10, 0.09, 1.0};
    uint8_t seal_r = 186, seal_g = 38, seal_b = 34, seal_a = 242;
    directcut::RGBA seal_text_col{0.98, 0.95, 0.90, 1.0};

    if (style_id == "dark_gold") {
        bg_r = 18; bg_g = 16; bg_b = 15; bg_a = 228;
        border_r = 212; border_g = 175; border_b = 95; border_a = 235;
        inner_r = 150; inner_g = 118; inner_b = 58; inner_a = 180;
        text_col = directcut::RGBA{0.96, 0.89, 0.72, 1.0};
        seal_r = 180; seal_g = 36; seal_b = 32; seal_a = 242;
    } else if (style_id == "minimal_ink") {
        bg_r = 250; bg_g = 250; bg_b = 248; bg_a = 218;
        border_r = 38; border_g = 38; border_b = 42; border_a = 215;
        inner_r = 120; inner_g = 120; inner_b = 128; inner_a = 135;
        text_col = directcut::RGBA{0.09, 0.09, 0.11, 1.0};
        seal_r = 192; seal_g = 42; seal_b = 38; seal_a = 238;
    }

    const double glyph_px = std::clamp(44.0 * unit, 22.0, 72.0);
    const double step_y = glyph_px * 1.24;
    const double pad_top = std::max(18.0, 28.0 * unit);
    const double pad_bot = std::max(18.0, 24.0 * unit);
    const double seal_box = seal_chars.empty() ? 0.0 : std::clamp(44.0 * unit, 24.0, 68.0);
    const double seal_gap = seal_chars.empty() ? 0.0 : std::max(10.0, 16.0 * unit);

    const float plaque_w = static_cast<float>(std::clamp(92.0 * unit, 52.0, 150.0));
    const float plaque_h = static_cast<float>(std::min(
        static_cast<double>(ch) * 0.78,
        pad_top + static_cast<double>(chars.size()) * step_y + seal_gap + seal_box + pad_bot
    ));
    const float margin_r = static_cast<float>(std::max(28.0, 56.0 * unit));
    const float margin_t = static_cast<float>(std::max(28.0, 48.0 * unit));
    const float px0 = std::max(8.0f, static_cast<float>(cw) - margin_r - plaque_w);
    const float py0 = margin_t;
    const float radius = static_cast<float>(std::max(4.0, 10.0 * unit));

    // Soft drop shadow
    dp_fill_rounded_rect(canvas, cw, ch, px0 + static_cast<float>(4.0 * unit), py0 + static_cast<float>(6.0 * unit),
                         plaque_w, plaque_h, radius + 2.0f, 0, 0, 0, 88);
    // Plaque body + double traditional border
    dp_fill_rounded_rect(canvas, cw, ch, px0, py0, plaque_w, plaque_h, radius, bg_r, bg_g, bg_b, bg_a);
    dp_stroke_rounded_rect(canvas, cw, ch, px0 + 2.0f, py0 + 2.0f, plaque_w - 4.0f, plaque_h - 4.0f,
                           std::max(2.0f, radius - 2.0f), static_cast<float>(std::max(1.5, 2.4 * unit)),
                           border_r, border_g, border_b, border_a);
    dp_stroke_rounded_rect(canvas, cw, ch, px0 + static_cast<float>(7.0 * unit), py0 + static_cast<float>(7.0 * unit),
                           plaque_w - static_cast<float>(14.0 * unit), plaque_h - static_cast<float>(14.0 * unit),
                           std::max(1.0f, radius - 5.0f), static_cast<float>(std::max(1.0, 1.2 * unit)),
                           inner_r, inner_g, inner_b, inner_a);

    const std::string font_serif = dp_pick_installed_font(
        {"KaiTi", "STKaiti", "FangSong", "STSong", "SimSun", "Noto Serif SC", "Microsoft YaHei"}, "Microsoft YaHei");
    const std::string font_sans = dp_pick_installed_font(
        {"Microsoft YaHei", "Noto Sans SC", "PingFang SC", "SimHei"}, "Microsoft YaHei");

    const int cx = static_cast<int>(std::lround(px0 + plaque_w * 0.5f));
    const double usable_text_h = std::max(step_y, static_cast<double>(plaque_h) - pad_top - pad_bot - seal_gap - seal_box);
    const double eff_step = std::min(step_y, usable_text_h / static_cast<double>(chars.size()));
    const double eff_glyph_px = std::min(glyph_px, eff_step * 0.86);
    const double start_cy = static_cast<double>(py0) + pad_top + eff_step * 0.5;
    for (size_t i = 0; i < chars.size(); ++i) {
        const int cy = static_cast<int>(std::lround(start_cy + static_cast<double>(i) * eff_step));
        dp_draw_glyph_centered(canvas, cw, ch, chars[i], font_serif, eff_glyph_px, text_col, true, cx, cy);
    }

    // Traditional red square seal stamp at bottom of plaque
    if (!seal_chars.empty() && seal_box > 10.0) {
        const float sb = static_cast<float>(seal_box);
        const float sx0 = px0 + (plaque_w - sb) * 0.5f;
        const float sy0 = py0 + plaque_h - static_cast<float>(pad_bot) - sb;
        dp_fill_rounded_rect(canvas, cw, ch, sx0, sy0, sb, sb, static_cast<float>(std::max(2.0, 4.0 * unit)),
                             seal_r, seal_g, seal_b, seal_a);
        dp_stroke_rounded_rect(canvas, cw, ch, sx0 + 2.0f, sy0 + 2.0f, sb - 4.0f, sb - 4.0f,
                               static_cast<float>(std::max(1.0, 3.0 * unit)), 1.2f, 250, 232, 224, 195);
        if (seal_chars.size() <= 2) {
            const double spx = std::clamp(sb * 0.42, 11.0, 28.0);
            for (size_t i = 0; i < seal_chars.size(); ++i) {
                const float frac = (seal_chars.size() == 1) ? 0.5f : (i == 0 ? 0.30f : 0.72f);
                dp_draw_glyph_centered(canvas, cw, ch, seal_chars[i], font_serif, spx, seal_text_col, true,
                                       static_cast<int>(std::lround(sx0 + sb * 0.5f)),
                                       static_cast<int>(std::lround(sy0 + sb * frac)));
            }
        } else {
            const double spx = std::clamp(sb * 0.36, 10.0, 22.0);
            const float ox[4] = {0.70f, 0.70f, 0.30f, 0.30f};
            const float oy[4] = {0.30f, 0.72f, 0.30f, 0.72f};
            for (size_t i = 0; i < seal_chars.size() && i < 4; ++i) {
                dp_draw_glyph_centered(canvas, cw, ch, seal_chars[i], font_serif, spx, seal_text_col, true,
                                       static_cast<int>(std::lround(sx0 + sb * ox[i])),
                                       static_cast<int>(std::lround(sy0 + sb * oy[i])));
            }
        }
    }

    // Optional subtle bottom-left author signature strip
    if (!signature_text.empty()) {
        directcut::TextStyle sig;
        sig.text = signature_text;
        sig.font_name = font_sans;
        sig.bold = false;
        sig.size = 28.0;
        sig.color = directcut::RGBA{0.96, 0.96, 0.96, 0.92};
        sig.x = 0.18;
        sig.y = 0.935;
        sig.background = directcut::TextBackground{true, directcut::RGBA{0.05, 0.05, 0.06, 1.0}, 0.56, 22.0, 10.0, 12.0};
        const auto layer = directcut::render_text_layer_rgba(sig, cw, ch);
        if (layer.size() == static_cast<size_t>(cw) * ch * 4) {
            dp_blit_rgba_over(canvas, cw, ch, layer, cw, ch, 0, 0);
        }
    }
}

std::vector<uint8_t> dp_resize_cover_crop_rgba(
    const uint8_t* src,
    uint32_t sw,
    uint32_t sh,
    uint32_t dw,
    uint32_t dh
) {
    std::vector<uint8_t> out(static_cast<size_t>(dw) * dh * 4, 0);
    if (!src || sw == 0 || sh == 0 || dw == 0 || dh == 0) return out;
    const double src_aspect = static_cast<double>(sw) / static_cast<double>(sh);
    const double dst_aspect = static_cast<double>(dw) / static_cast<double>(dh);
    double crop_w = static_cast<double>(sw);
    double crop_h = static_cast<double>(sh);
    double crop_x = 0.0;
    double crop_y = 0.0;
    if (src_aspect > dst_aspect) {
        crop_w = static_cast<double>(sh) * dst_aspect;
        crop_x = (static_cast<double>(sw) - crop_w) * 0.5;
    } else {
        crop_h = static_cast<double>(sw) / dst_aspect;
        crop_y = (static_cast<double>(sh) - crop_h) * 0.5;
    }
    for (uint32_t y = 0; y < dh; ++y) {
        const double sy = crop_y + (static_cast<double>(y) + 0.5) * crop_h / static_cast<double>(dh) - 0.5;
        const int y0 = std::clamp(static_cast<int>(std::floor(sy)), 0, static_cast<int>(sh) - 1);
        const int y1 = std::min(static_cast<int>(sh) - 1, y0 + 1);
        const double fy = std::clamp(sy - static_cast<double>(y0), 0.0, 1.0);
        for (uint32_t x = 0; x < dw; ++x) {
            const double sx = crop_x + (static_cast<double>(x) + 0.5) * crop_w / static_cast<double>(dw) - 0.5;
            const int x0 = std::clamp(static_cast<int>(std::floor(sx)), 0, static_cast<int>(sw) - 1);
            const int x1 = std::min(static_cast<int>(sw) - 1, x0 + 1);
            const double fx = std::clamp(sx - static_cast<double>(x0), 0.0, 1.0);
            const uint8_t* p00 = src + (static_cast<size_t>(y0) * sw + static_cast<size_t>(x0)) * 4;
            const uint8_t* p10 = src + (static_cast<size_t>(y0) * sw + static_cast<size_t>(x1)) * 4;
            const uint8_t* p01 = src + (static_cast<size_t>(y1) * sw + static_cast<size_t>(x0)) * 4;
            const uint8_t* p11 = src + (static_cast<size_t>(y1) * sw + static_cast<size_t>(x1)) * 4;
            uint8_t* dp = out.data() + (static_cast<size_t>(y) * dw + static_cast<size_t>(x)) * 4;
            for (int c = 0; c < 4; ++c) {
                const double top = p00[c] * (1.0 - fx) + p10[c] * fx;
                const double bot = p01[c] * (1.0 - fx) + p11[c] * fx;
                dp[c] = static_cast<uint8_t>(std::clamp(std::lround(top * (1.0 - fy) + bot * fy), 0L, 255L));
            }
        }
    }
    return out;
}

bool dp_write_binary_file(const fs::path& fp, const void* data, size_t len) {
    std::error_code ec;
    if (fp.has_parent_path()) fs::create_directories(fp.parent_path(), ec);
    std::ofstream ofs(fp, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(len));
    ofs.flush();
    return static_cast<bool>(ofs);
}

} // namespace

namespace directcut {

using namespace mcp_detail;

namespace {

double caption_override_end_at(const std::vector<CaptionOverride>& overrides, size_t index) {
    const auto& ov = overrides.at(index);
    if (ov.end.has_value()) return *ov.end;
    if (index + 1 < overrides.size()) return std::min(ov.time + 10.0, overrides[index + 1].time);
    return ov.time + 3.5;
}

void ensure_caption_override_ids(std::vector<CaptionOverride>& overrides) {
    std::set<std::string> used;
    for (size_t index = 0; index < overrides.size(); ++index) {
        auto& ov = overrides[index];
        if (!ov.id.has_value() || ov.id->empty() || used.count(*ov.id)) {
            std::ostringstream legacy;
            legacy << "override:" << index << ":" << std::fixed << std::setprecision(3) << ov.time;
            std::string id = legacy.str();
            if (used.count(id)) {
                do { id = "cap_" + generate_uuid(); } while (used.count(id));
            }
            ov.id = id;
        }
        used.insert(*ov.id);
    }
}

size_t caption_override_index(const std::vector<CaptionOverride>& overrides, const std::string& id) {
    for (size_t i = 0; i < overrides.size(); ++i) {
        if (overrides[i].id.has_value() && *overrides[i].id == id) return i;
    }
    return overrides.size();
}

std::set<std::string> requested_caption_override_ids(const nlohmann::json& args) {
    std::set<std::string> ids;
    if (args.contains("overrideIds") && args.at("overrideIds").is_array()) {
        for (const auto& item : args.at("overrideIds")) {
            if (item.is_string()) ids.insert(item.get<std::string>());
        }
    }
    if (args.contains("overrideId") && args.at("overrideId").is_string()) {
        ids.insert(trim_str(args.at("overrideId").get<std::string>()));
    }
    return ids;
}

void validate_caption_words(const CaptionOverride& override) {
    if (!override.words.has_value()) return;
    for (const auto& word : *override.words) {
        if (!std::isfinite(word.start) || !std::isfinite(word.end) ||
            word.start < override.time - 1e-6 || word.end <= word.start ||
            (override.end.has_value() && word.end > *override.end + 1e-6)) {
            throw ToolError("Caption words must stay inside their override display interval.");
        }
        if (word.text.empty()) throw ToolError("Caption word text cannot be empty.");
        if (word.font_weight.has_value() && (*word.font_weight < 100 || *word.font_weight > 900)) {
            throw ToolError("Caption word fontWeight must be 100..900.");
        }
        if (word.font_scale.has_value() &&
            (!std::isfinite(*word.font_scale) || *word.font_scale < 0.5 || *word.font_scale > 2.0)) {
            throw ToolError("Caption word fontScale must be 0.5..2.0.");
        }
    }
}

void apply_caption_words_payload(CaptionOverride& override, const nlohmann::json& args) {
    if (!args.contains("words")) return;
    if (!args.at("words").is_array()) throw ToolError("Caption words must be an array.");
    std::vector<CaptionWord> words;
    for (const auto& item : args.at("words")) words.push_back(caption_word_from_json(item));
    if (words.empty()) override.words.reset();
    else override.words = std::move(words);
    validate_caption_words(override);
}

uint32_t caption_utf16_units_in(const std::string& text, size_t byte_limit = std::string::npos) {
    const size_t limit = std::min(byte_limit, text.size());
    uint32_t units = 0;
    for (size_t i = 0; i < limit;) {
        const unsigned char lead = static_cast<unsigned char>(text[i]);
        uint32_t cp = lead;
        size_t width = 1;
        if ((lead & 0xE0u) == 0xC0u && i + 1 < limit) {
            cp = ((lead & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu); width = 2;
        } else if ((lead & 0xF0u) == 0xE0u && i + 2 < limit) {
            cp = ((lead & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(text[i + 2]) & 0x3Fu); width = 3;
        } else if ((lead & 0xF8u) == 0xF0u && i + 3 < limit) {
            cp = ((lead & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) | (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            width = 4;
        }
        units += cp > 0xFFFFu ? 2u : 1u;
        i += width;
    }
    return units;
}

size_t caption_leading_trim_bytes(const std::string& s) {
    const size_t pos = s.find_first_not_of(" \t\r\n");
    return pos == std::string::npos ? s.size() : pos;
}

std::vector<CaptionStyleRange> remap_caption_style_ranges(
    const std::vector<CaptionStyleRange>& src, uint32_t src_lo, uint32_t src_hi, uint32_t dst_lo_for_src_lo) {
    std::vector<CaptionStyleRange> out;
    for (const auto& r : src) {
        if (r.start >= r.end || r.end <= src_lo || r.start >= src_hi) continue;
        const uint32_t lo = std::max(r.start, src_lo);
        const uint32_t hi = std::min(r.end, src_hi);
        if (lo >= hi) continue;
        CaptionStyleRange mapped = r;
        mapped.start = dst_lo_for_src_lo + (lo - src_lo);
        mapped.end = dst_lo_for_src_lo + (hi - src_lo);
        out.push_back(std::move(mapped));
    }
    return out;
}

struct CaptionMergeEffectiveBase {
    RGBA text_color = RGBA::white();
    int font_weight = 400;
};

CaptionMergeEffectiveBase caption_merge_effective_base(const CaptionStyle& st, bool portrait) {
    const auto preset = resolve_caption_preset(st.preset.value_or("default"));
    CaptionMergeEffectiveBase eff;
    eff.text_color = st.text_color.value_or(preset.text_color);
    const int preset_fw = portrait && preset.portrait_font_weight > 0 ? preset.portrait_font_weight : preset.font_weight;
    if (st.font_weight.has_value()) {
        eff.font_weight = std::clamp(*st.font_weight, 100, 900);
    } else if (preset_fw > 0) {
        eff.font_weight = std::clamp(preset_fw, 100, 900);
    } else {
        eff.font_weight = preset.bold ? 700 : 400;
    }
    return eff;
}

nlohmann::json apply_caption_override_edit(Project& project, const nlohmann::json& args) {
    if (!project.captions.has_value() || project.captions->overrides.empty()) {
        throw ToolError("No caption overrides to edit.");
    }
    auto& overrides = project.captions->overrides;
    ensure_caption_override_ids(overrides);
    const std::string operation = to_lower(trim_str(args.value("operation", "")));
    const auto ids = requested_caption_override_ids(args);
    for (const auto& id : ids) {
        if (caption_override_index(overrides, id) == overrides.size()) {
            throw ToolError("Unknown caption override id: " + id);
        }
    }
    int changed = 0;
    int replacement_count = 0;
    nlohmann::json style_warnings = nlohmann::json::array();

    if (operation == "find_replace") {
        const std::string find = args.value("find", "");
        const std::string replace = args.value("replace", "");
        if (find.empty()) throw ToolError("find_replace requires a non-empty find string.");
        const bool case_sensitive = args.value("caseSensitive", true);
        const std::string needle = case_sensitive ? find : to_lower(find);
        for (auto& ov : overrides) {
            if (!ids.empty() && !ids.count(*ov.id)) continue;
            const std::string original = ov.text;
            std::string text = original;
            size_t pos = 0;
            while (true) {
                const std::string haystack = case_sensitive ? text : to_lower(text);
                pos = haystack.find(needle, pos);
                if (pos == std::string::npos) break;
                text.replace(pos, find.size(), replace);
                pos += replace.size();
                ++replacement_count;
            }
            if (text != original) {
                if (trim_str(text).empty()) throw ToolError("Caption text cannot be empty after replacement.");
                ov.text = std::move(text);
                ov.words.reset();
                ov.style_ranges.clear();
                ++changed;
            }
        }
    } else if (operation == "retime") {
        const double delta = opt_num(args, "deltaSec").value_or(0.0);
        if (!std::isfinite(delta)) throw ToolError("retime deltaSec must be finite.");
        for (auto& ov : overrides) {
            if (!ids.empty() && !ids.count(*ov.id)) continue;
            ov.time = std::max(0.0, ov.time + delta);
            if (ov.end.has_value()) ov.end = std::max(0.0, *ov.end + delta);
            if (ov.words.has_value()) {
                for (auto& word : *ov.words) {
                    word.start = std::max(0.0, word.start + delta);
                    word.end = std::max(0.0, word.end + delta);
                }
            }
            ++changed;
        }
    } else if (operation == "split") {
        if (ids.size() != 1) throw ToolError("split requires exactly one overrideId.");
        const size_t index = caption_override_index(overrides, *ids.begin());
        auto& ov = overrides[index];
        const double split_time = opt_num(args, "splitTime").value_or(std::numeric_limits<double>::quiet_NaN());
        const double original_end = caption_override_end_at(overrides, index);
        if (!std::isfinite(split_time) || split_time <= ov.time || split_time >= original_end) {
            throw ToolError("splitTime must be inside the caption display interval.");
        }
        std::string left;
        std::string right;
        size_t split_prefix_bytes = 0;
        const std::string split_text = args.value("splitText", "");
        if (!split_text.empty()) {
            if (ov.text.rfind(split_text, 0) != 0) throw ToolError("splitText must be a non-empty prefix of the caption.");
            split_prefix_bytes = split_text.size();
            left = trim_str(split_text);
            right = trim_str(ov.text.substr(split_text.size()));
        } else {
            const auto chars = dp_split_utf8_chars(ov.text);
            if (chars.size() < 2) throw ToolError("Caption needs at least two characters to split.");
            const double ratio = (split_time - ov.time) / (original_end - ov.time);
            const size_t left_count = std::clamp<size_t>(static_cast<size_t>(std::floor(chars.size() * ratio)), 1, chars.size() - 1);
            for (size_t i = 0; i < chars.size(); ++i) {
                if (i < left_count) {
                    left += chars[i];
                    split_prefix_bytes += chars[i].size();
                } else {
                    right += chars[i];
                }
            }
            left = trim_str(left);
            right = trim_str(right);
        }
        if (left.empty() || right.empty()) throw ToolError("split must produce two non-empty captions.");
        const std::string raw_left = ov.text.substr(0, split_prefix_bytes);
        const std::string raw_right = ov.text.substr(split_prefix_bytes);
        const uint32_t left_lo = caption_utf16_units_in(raw_left, caption_leading_trim_bytes(raw_left));
        const uint32_t left_hi = left_lo + caption_utf16_units_in(left);
        const uint32_t right_lo = caption_utf16_units_in(ov.text, split_prefix_bytes + caption_leading_trim_bytes(raw_right));
        const uint32_t right_hi = right_lo + caption_utf16_units_in(right);
        auto left_ranges = remap_caption_style_ranges(ov.style_ranges, left_lo, left_hi, 0);
        auto right_ranges = remap_caption_style_ranges(ov.style_ranges, right_lo, right_hi, 0);
        std::optional<std::vector<CaptionWord>> left_words;
        std::optional<std::vector<CaptionWord>> right_words;
        if (ov.words.has_value()) {
            left_words = std::vector<CaptionWord>{};
            right_words = std::vector<CaptionWord>{};
            bool crosses_split = false;
            for (const auto& word : *ov.words) {
                if (word.start < split_time && word.end > split_time) crosses_split = true;
                if (word.end <= split_time) left_words->push_back(word);
                if (word.start >= split_time) right_words->push_back(word);
            }
            if (crosses_split || left_words->empty() || right_words->empty()) {
                left_words.reset();
                right_words.reset();
            }
        }
        CaptionOverride second = ov;
        second.id.reset();
        second.time = split_time;
        second.text = std::move(right);
        second.words = std::move(right_words);
        second.style_ranges = std::move(right_ranges);
        ov.end = split_time;
        ov.text = std::move(left);
        ov.words = std::move(left_words);
        ov.style_ranges = std::move(left_ranges);
        overrides.insert(overrides.begin() + static_cast<std::ptrdiff_t>(index + 1), std::move(second));
        ensure_caption_override_ids(overrides);
        changed = 2;
    } else if (operation == "merge") {
        if (ids.size() < 2) throw ToolError("merge requires at least two consecutive overrideIds.");
        std::vector<size_t> indices;
        for (const auto& id : ids) indices.push_back(caption_override_index(overrides, id));
        std::sort(indices.begin(), indices.end());
        for (size_t i = 1; i < indices.size(); ++i) {
            if (indices[i] == indices[i - 1]) throw ToolError("merge overrideIds must be unique.");
            if (indices[i] != indices[i - 1] + 1) throw ToolError("merge requires consecutive captions in timeline order.");
        }
        const size_t first = indices.front();
        const size_t last = indices.back();
        const std::string joiner = args.value("joiner", " ");
        std::string text;
        uint32_t merged_units = 0;
        std::vector<CaptionStyleRange> merged_ranges;
        const CaptionStyle merged_base = overrides[first].style.value_or(project.captions->style);
        const bool merge_portrait = project.width < project.height;
        const auto merged_eff = caption_merge_effective_base(merged_base, merge_portrait);
        for (size_t i = first; i <= last; ++i) {
            const std::string part = trim_str(overrides[i].text);
            if (part.empty()) continue;
            if (!text.empty()) {
                text += joiner;
                merged_units += caption_utf16_units_in(joiner);
            }
            const std::string& raw_part = overrides[i].text;
            const uint32_t part_src_lo = caption_utf16_units_in(raw_part, caption_leading_trim_bytes(raw_part));
            const uint32_t part_units = caption_utf16_units_in(part);
            const uint32_t seg_start = merged_units;
            text += part;
            merged_units += part_units;
            const uint32_t seg_end = merged_units;

            const CaptionStyle part_base = overrides[i].style.value_or(project.captions->style);
            const auto part_eff = caption_merge_effective_base(part_base, merge_portrait);
            const bool color_diff = part_eff.text_color != merged_eff.text_color;
            const bool fw_diff = part_eff.font_weight != merged_eff.font_weight;
            const bool size_diff = std::abs(part_base.size - merged_base.size) > 1e-6;
            const bool font_diff = part_base.font_name != merged_base.font_name;
            std::optional<CaptionStyleRange> base_span_opt;
            if (color_diff || fw_diff || size_diff || font_diff) {
                CaptionStyleRange base_span;
                base_span.start = seg_start;
                base_span.end = seg_end;
                if (color_diff) base_span.color = part_eff.text_color;
                if (fw_diff) base_span.font_weight = part_eff.font_weight;
                if (size_diff) {
                    const double raw_ratio = part_base.size / std::max(1.0, merged_base.size);
                    const double clamped_ratio = std::clamp(raw_ratio, 0.25, 4.0);
                    base_span.font_scale = clamped_ratio;
                    if (std::abs(raw_ratio - clamped_ratio) > 1e-9) {
                        std::ostringstream rmsg;
                        rmsg << "Merged segment " << (i - first) << " fontScale ratio " << raw_ratio
                             << " was clamped to [0.25, 4.0] (" << clamped_ratio << "); segment size ratio is approximate.";
                        style_warnings.push_back(rmsg.str());
                    }
                }
                if (font_diff && part_base.font_name.has_value() && !part_base.font_name->empty()) {
                    base_span.font_name = part_base.font_name;
                }
                base_span_opt = base_span;
                if (font_diff && !part_base.font_name.has_value()) {
                    style_warnings.push_back("Merged segment " + std::to_string(i - first) +
                        " inherits default font family while merged base has an explicit fontName; font family for that segment is approximate.");
                }
            }

            auto part_ranges = remap_caption_style_ranges(overrides[i].style_ranges, part_src_lo, part_src_lo + part_units, seg_start);
            std::vector<uint32_t> cuts{seg_start, seg_end};
            if (base_span_opt) {
                cuts.push_back(base_span_opt->start);
                cuts.push_back(base_span_opt->end);
            }
            for (const auto& pr : part_ranges) {
                cuts.push_back(std::clamp(pr.start, seg_start, seg_end));
                cuts.push_back(std::clamp(pr.end, seg_start, seg_end));
            }
            std::sort(cuts.begin(), cuts.end());
            cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());
            auto merge_range_fields = [](CaptionStyleRange& dst, const CaptionStyleRange& src) {
                if (src.color.has_value()) dst.color = src.color;
                if (src.font_weight.has_value()) dst.font_weight = src.font_weight;
                if (src.font_scale.has_value()) dst.font_scale = src.font_scale;
                if (src.font_name.has_value()) dst.font_name = src.font_name;
            };
            for (size_t ci = 0; ci + 1 < cuts.size(); ++ci) {
                const uint32_t lo = cuts[ci];
                const uint32_t hi = cuts[ci + 1];
                if (lo >= hi) continue;
                CaptionStyleRange combined;
                combined.start = lo;
                combined.end = hi;
                if (base_span_opt && base_span_opt->start <= lo && hi <= base_span_opt->end) {
                    merge_range_fields(combined, *base_span_opt);
                }
                for (const auto& pr : part_ranges) {
                    if (pr.start <= lo && hi <= pr.end) merge_range_fields(combined, pr);
                }
                const bool has_any = combined.color.has_value() || combined.font_weight.has_value() ||
                    combined.font_scale.has_value() || combined.font_name.has_value();
                if (!has_any) continue;
                if (!merged_ranges.empty() && merged_ranges.back().end == lo &&
                    merged_ranges.back().color == combined.color &&
                    merged_ranges.back().font_weight == combined.font_weight &&
                    merged_ranges.back().font_scale == combined.font_scale &&
                    merged_ranges.back().font_name == combined.font_name) {
                    merged_ranges.back().end = hi;
                } else {
                    merged_ranges.push_back(std::move(combined));
                }
            }

            std::vector<std::string> unmapped;
            if (part_base.outline != merged_base.outline ||
                (part_base.outline && part_base.outline_width != merged_base.outline_width) ||
                part_base.outline_color != merged_base.outline_color) unmapped.push_back("outline");
            if (std::abs(part_base.y - merged_base.y) > 1e-6) unmapped.push_back("y");
            if (part_base.preset != merged_base.preset) unmapped.push_back("preset");
            if (part_base.pill_bg != merged_base.pill_bg) unmapped.push_back("pillBg");
            if (part_base.motion != merged_base.motion) unmapped.push_back("motion");
            if (part_base.anchor != merged_base.anchor) unmapped.push_back("anchor");
            if (part_base.shadow != merged_base.shadow) unmapped.push_back("shadow");
            if (part_base.letter_spacing != merged_base.letter_spacing) unmapped.push_back("letterSpacing");
            if (part_base.highlight != merged_base.highlight) unmapped.push_back("highlight");
            if (part_base.highlight_color != merged_base.highlight_color) unmapped.push_back("highlightColor");
            if (part_base.pill_color != merged_base.pill_color) unmapped.push_back("pillColor");
            if (part_base.pill_radius != merged_base.pill_radius) unmapped.push_back("pillRadius");
            if (part_base.bilingual_enabled != merged_base.bilingual_enabled) unmapped.push_back("bilingualEnabled");
            if (part_base.bilingual_lines != merged_base.bilingual_lines) unmapped.push_back("bilingualLines");
            if (part_base.bilingual_scale != merged_base.bilingual_scale) unmapped.push_back("bilingualScale");
            if (!unmapped.empty()) {
                std::string list;
                for (size_t k = 0; k < unmapped.size(); ++k) {
                    if (k > 0) list += ",";
                    list += unmapped[k];
                }
                style_warnings.push_back("Merged segment " + std::to_string(i - first) +
                    " has differing base style attributes not representable in styleRanges (" + list +
                    "); merged base keeps first caption values for those attributes instead of silently misapplying them per character.");
            }
        }
        if (text.empty()) throw ToolError("merge cannot produce an empty caption.");
        auto& target = overrides[first];
        std::optional<std::vector<CaptionWord>> merged_words = std::vector<CaptionWord>{};
        for (size_t i = first; i <= last; ++i) {
            if (!overrides[i].words.has_value()) {
                merged_words.reset();
                break;
            }
            merged_words->insert(merged_words->end(), overrides[i].words->begin(), overrides[i].words->end());
        }
        target.end = caption_override_end_at(overrides, last);
        target.text = std::move(text);
        target.words = std::move(merged_words);
        target.style_ranges = std::move(merged_ranges);
        overrides.erase(overrides.begin() + static_cast<std::ptrdiff_t>(first + 1),
                        overrides.begin() + static_cast<std::ptrdiff_t>(last + 1));
        changed = 1;
    } else if (operation == "style_words") {
        if (ids.size() != 1) throw ToolError("style_words requires exactly one overrideId.");
        auto& override = overrides[caption_override_index(overrides, *ids.begin())];
        if (!override.words.has_value() || override.words->empty()) {
            throw ToolError("style_words requires real word timings on the selected override.");
        }
        if (!args.contains("wordColor") && !args.contains("fontWeight") && !args.contains("fontScale")) {
            throw ToolError("style_words requires wordColor, fontWeight or fontScale.");
        }
        std::vector<size_t> indices;
        if (args.contains("wordIndex")) {
            if (!args.at("wordIndex").is_number_integer()) throw ToolError("wordIndex must be a non-negative integer.");
            const int index = args.at("wordIndex").get<int>();
            if (index < 0 || static_cast<size_t>(index) >= override.words->size()) {
                throw ToolError("wordIndex is outside the timed word list.");
            }
            indices.push_back(static_cast<size_t>(index));
        } else {
            for (size_t index = 0; index < override.words->size(); ++index) indices.push_back(index);
        }
        for (const size_t index : indices) {
            auto& word = (*override.words)[index];
            if (args.contains("wordColor")) {
                if (args.at("wordColor").is_null() || args.at("wordColor") == "") word.color.reset();
                else if (auto color = parse_hex_color(args.at("wordColor"))) word.color = *color;
                else throw ToolError("wordColor must be #RRGGBBAA.");
            }
            if (args.contains("fontWeight")) {
                if (args.at("fontWeight").is_null()) word.font_weight.reset();
                else {
                    if (!args.at("fontWeight").is_number_integer()) throw ToolError("fontWeight must be an integer.");
                    const int weight = args.at("fontWeight").get<int>();
                    if (weight < 100 || weight > 900) throw ToolError("fontWeight must be 100..900.");
                    word.font_weight = weight;
                }
            }
            if (args.contains("fontScale")) {
                if (args.at("fontScale").is_null()) word.font_scale.reset();
                else {
                    if (!args.at("fontScale").is_number()) throw ToolError("fontScale must be numeric.");
                    const double scale = args.at("fontScale").get<double>();
                    if (!std::isfinite(scale) || scale < 0.5 || scale > 2.0) throw ToolError("fontScale must be 0.5..2.0.");
                    word.font_scale = scale;
                }
            }
            ++changed;
        }
    } else if (operation == "update_text") {
        if (ids.size() != 1) throw ToolError("update_text requires exactly one overrideId.");
        const std::string text = trim_str(args.value("text", ""));
        if (text.empty()) throw ToolError("Caption text cannot be empty.");
        auto& target = overrides[caption_override_index(overrides, *ids.begin())];
        target.text = text;
        target.words.reset();
        target.style_ranges.clear();
        changed = 1;
    } else {
        throw ToolError("operation is find_replace, retime, split, merge, update_text or style_words.");
    }

    std::sort(overrides.begin(), overrides.end(), [](const CaptionOverride& a, const CaptionOverride& b) {
        if (a.time != b.time) return a.time < b.time;
        return a.id.value_or("") < b.id.value_or("");
    });
    std::set<std::string> unique_ids;
    for (const auto& ov : overrides) {
        if (!ov.id.has_value() || ov.id->empty() || !unique_ids.insert(*ov.id).second) {
            throw ToolError("Caption override IDs must be unique.");
        }
        if (ov.end.has_value() && (!std::isfinite(*ov.end) || *ov.end <= ov.time)) {
            throw ToolError("Caption end must be greater than time.");
        }
        validate_caption_words(ov);
    }
    return {
        {"ok", true}, {"action", "edit_overrides"}, {"operation", operation},
        {"changed", changed}, {"replacementCount", replacement_count},
        {"dryRun", args.value("dryRun", false)}, {"styleWarnings", style_warnings},
        {"overrides", caption_overrides_to_json(overrides)}
    };
}

} // namespace

nlohmann::json McpEngine::render_frame_content(
    const Project& snapshot,
    const nlohmann::json& args,
    double fallback_playhead
) {
    if (snapshot.clips.empty()) throw ToolError("The timeline is empty.");
    const double t = opt_num(args, "time").value_or(fallback_playhead);
    const double aspect = static_cast<double>(std::max(1, snapshot.width)) / static_cast<double>(std::max(1, snapshot.height));
    uint32_t out_w = 640;
    uint32_t out_h = 360;
    if (aspect >= 1.0) {
        out_w = 640;
        out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 / aspect)) / 2) * 2);
    } else {
        out_h = 640;
        out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 * aspect)) / 2) * 2);
    }
    const auto rgba = render_project_frame(snapshot, t, out_w, out_h, decoders_, gpu_);
    const auto png = encode_rgba_to_png(rgba.data(), out_w, out_h);
    if (png.empty()) throw ToolError("Couldn't render a frame at " + std::to_string(round3(t)) + "s.");
    std::ostringstream oss;
    oss << "Frame at " << round3(t) << "s.";
    return nlohmann::json::array({
        {{"type", "image"}, {"data", base64_encode(png.data(), png.size())}, {"mimeType", "image/png"}},
        {{"type", "text"}, {"text", oss.str()}}
    });
}

std::optional<nlohmann::json> McpEngine::dispatch_effects_export_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };
    (void)not_in_draft;

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };
    (void)mutate;

    auto clips_json_by_ids = [&](const std::vector<std::string>& ids) {
        nlohmann::json arr = nlohmann::json::array();
        const Project& cur = active.project();
        for (const auto& cid : ids) {
            if (const auto* c = cur.find_clip(cid)) arr.push_back(clip_to_mcp_json_locked(*c, cur));
        }
        return arr;
    };
    (void)clips_json_by_ids;

    // ---- 3. list_looks ----
    if (name == "list_looks") {
        return json_content(ColorGrade::built_in_looks());
    }

    // ---- 10. get_frame ----
    if (name == "get_frame") {
        return render_frame_content(p, args, draft ? draft->playhead : playhead_load());
    }

    // ---- 21. set_captions ----
    if (name == "set_captions") {
        const std::string cap_action = to_lower(trim_str(args.value("action", "")));
        if (cap_action == "edit_overrides") {
            const bool dry_run = args.value("dryRun", false);
            Project edited = p;
            auto result = apply_caption_override_edit(edited, args);
            if (!dry_run) mutate([&](Project& q) { q = std::move(edited); });
            result["mutated"] = !dry_run;
            return json_content(std::move(result));
        }
        if (cap_action == "list_presets") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& sp : list_caption_presets()) {
                arr.push_back({
                    {"id", sp.id},
                    {"label", sp.label},
                    {"font", sp.font_name},
                    {"bold", sp.bold},
                    {"text_color", rgba_to_hex(sp.text_color)},
                    {"highlight_color", rgba_to_hex(sp.highlight_color)},
                    {"outline", sp.outline},
                    {"outline_width", sp.outline_width},
                    {"pill_bg", sp.pill_bg},
                    {"pill_radius", sp.pill_radius},
                    {"default_motion", sp.default_motion},
                    {"font_weight", sp.font_weight},
                    {"portrait_font_weight", sp.portrait_font_weight},
                    {"letter_spacing", sp.letter_spacing},
                    {"portrait_letter_spacing", sp.portrait_letter_spacing},
                    {"bilingual_scale", sp.bilingual_scale},
                    {"default_h_size", sp.default_h_size},
                    {"default_v_size", sp.default_v_size},
                    {"default_h_max_chars", sp.default_h_max_chars},
                    {"default_v_max_chars", sp.default_v_max_chars},
                    {"license", sp.license},
                    {"category", sp.category}
                });
            }
            return json_content({{"action", "list_presets"}, {"count", arr.size()}, {"presets", arr}});
        }
        std::set<std::string> given;
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) {
                if (x.is_string()) {
                    const std::string u = to_upper(x.get<std::string>());
                    for (const auto& c : p.clips) if (to_upper(c.id) == u) given.insert(c.id);
                }
            }
        }
        const bool one_click_styled = args.value("one_click_styled", false);
        int cues_written = 0;
        std::string one_click_preset_used;
        if (args.value("remove", false)) {
            mutate([&](Project& q) {
                if (given.empty()) {
                    q.captions.reset();
                    for (auto& c : q.clips) c.captioned.reset();
                } else {
                    for (auto& c : q.clips) if (given.count(c.id)) c.captioned.reset();
                }
                if (args.value("clear_fixes", false)) q.caption_fixes.reset();
            });
        } else {
            AsrTranscribeResult pre_tres;
            std::string pre_asset_id;
            if (one_click_styled) {
                const bool has_any_cues = p.captions.has_value() && !p.captions->overrides.empty();
                if (!has_any_cues) {
                    std::string target_file;
                    for (const auto& c : p.clips) {
                        if (!given.empty() && !given.count(c.id)) continue;
                        if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                            if (const auto* a = p.find_asset(*c.asset_id); a && (a->has_audio || a->kind == MediaKind::Audio)) {
                                pre_asset_id = a->id;
                                target_file = a->playable_path.value_or(a->path);
                                break;
                            }
                        }
                    }
                    if (!target_file.empty()) {
                        AsrOptions aopts;
                        aopts.language = args.value("language", "auto");
                        aopts.vad_fallback = true;
                        pre_tres = transcribe_media_offline(target_file, aopts);
                    }
                }
            }
            mutate([&](Project& q) {
                if (!q.captions.has_value()) q.captions = CaptionTrack{};
                if (one_click_styled && pre_tres.ok && !pre_tres.transcript.empty() && !pre_asset_id.empty()) {
                    cues_written = apply_transcript_to_captions(q, pre_asset_id, pre_tres.transcript, args.value("max_chars_per_line", 36), true);
                    q.captions->hidden = false;
                }
                if (given.empty()) {
                    for (auto& c : q.clips) if (c.kind == ClipKind::Audio) c.captioned = true;
                } else {
                    for (auto& c : q.clips) if (given.count(c.id)) c.captioned = true;
                }
                if (one_click_styled) {
                    const std::string requested_preset = (args.contains("preset") && args["preset"].is_string() && !trim_str(args["preset"].get<std::string>()).empty())
                        ? trim_str(args["preset"].get<std::string>())
                        : "tiktok_pop";
                    apply_caption_preset_style_defaults(q.captions->style, requested_preset);
                    one_click_preset_used = q.captions->style.preset.value_or(requested_preset);
                }
                if (auto sz = opt_num(args, "size")) q.captions->style.size = std::clamp(*sz, 28.0, 140.0);
                if (auto pos = opt_num(args, "position")) q.captions->style.y = std::clamp(*pos, 0.1, 0.95);
                if (args.contains("max_chars_per_line")) {
                    if (args["max_chars_per_line"].is_null()) {
                        q.captions->style.max_chars_per_line.reset();
                    } else if (args["max_chars_per_line"].is_number()) {
                        const int mc = static_cast<int>(std::lround(args["max_chars_per_line"].get<double>()));
                        if (mc <= 0) q.captions->style.max_chars_per_line.reset();
                        else q.captions->style.max_chars_per_line = std::clamp(mc, 12, 80);
                    }
                }
                if (args.contains("highlight") && args["highlight"].is_boolean()) q.captions->style.highlight = args["highlight"].get<bool>();
                if (args.contains("hidden") && args["hidden"].is_boolean()) q.captions->hidden = args["hidden"].get<bool>();
                auto parse_cap_color = [](const nlohmann::json& v) -> std::optional<RGBA> {
                    if (v.is_string()) return parse_hex_color(v);
                    if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
                        return RGBA{
                            std::clamp(v.value("r", 1.0), 0.0, 1.0),
                            std::clamp(v.value("g", 1.0), 0.0, 1.0),
                            std::clamp(v.value("b", 1.0), 0.0, 1.0),
                            std::clamp(v.value("a", 1.0), 0.0, 1.0)
                        };
                    }
                    return std::nullopt;
                };
                if (args.contains("text_color") || args.contains("textColor")) {
                    const auto& cv = args.contains("text_color") ? args["text_color"] : args["textColor"];
                    if (cv.is_null()) q.captions->style.text_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.text_color = *c;
                }
                if (args.contains("highlight_color") || args.contains("highlightColor")) {
                    const auto& cv = args.contains("highlight_color") ? args["highlight_color"] : args["highlightColor"];
                    if (cv.is_null()) q.captions->style.highlight_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.highlight_color = *c;
                }
                if (auto ow = opt_num(args, "outline_width")) {
                    const double w = std::clamp(*ow, 0.0, 40.0);
                    q.captions->style.outline_width = w;
                    if (!args.contains("outline")) q.captions->style.outline = (w > 0.05);
                } else if (auto ow2 = opt_num(args, "outlineWidth")) {
                    const double w = std::clamp(*ow2, 0.0, 40.0);
                    q.captions->style.outline_width = w;
                    if (!args.contains("outline")) q.captions->style.outline = (w > 0.05);
                }
                if (args.contains("outline")) {
                    if (args["outline"].is_boolean()) {
                        const bool on = args["outline"].get<bool>();
                        q.captions->style.outline = on;
                        if (!on) {
                            q.captions->style.outline_width = 0.0;
                        } else if (!q.captions->style.outline_width.has_value() || *q.captions->style.outline_width <= 0.05) {
                            q.captions->style.outline_width = 5.0;
                        }
                    } else if (args["outline"].is_number()) {
                        const double w = std::clamp(args["outline"].get<double>(), 0.0, 40.0);
                        q.captions->style.outline = (w > 0.05);
                        q.captions->style.outline_width = w;
                    }
                }
                if (args.contains("outline_color") || args.contains("outlineColor")) {
                    const auto& cv = args.contains("outline_color") ? args["outline_color"] : args["outlineColor"];
                    if (cv.is_null()) q.captions->style.outline_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.outline_color = *c;
                }
                if (args.contains("preset")) {
                    if (args["preset"].is_null()) {
                        q.captions->style.preset.reset();
                    } else if (args["preset"].is_string()) {
                        const std::string pv = to_lower(trim_str(args["preset"].get<std::string>()));
                        if (pv.empty() || pv == "none") {
                            q.captions->style.preset.reset();
                        } else if (!CaptionStyle::is_known_preset(pv)) {
                            throw ToolError("Unknown caption preset '" + pv + "'. Call set_captions(action:\"list_presets\") for all 31 presets.");
                        } else {
                            q.captions->style.preset = pv;
                            const CaptionPresetSpec spec = resolve_caption_preset(pv);
                            // Auto-apply OFL Source Han SC preset defaults for properties not explicitly overridden
                            if (pv.rfind("source_han_", 0) == 0 || spec.category != "classic") {
                                const bool is_vert = (q.width < q.height);
                                if (!args.contains("font_name") && !args.contains("fontName") && !args.contains("font")) {
                                    q.captions->style.font_name = spec.font_name;
                                }
                                if (!args.contains("font_weight") && !args.contains("fontWeight")) {
                                    const int fw = is_vert && spec.portrait_font_weight > 0 ? spec.portrait_font_weight : spec.font_weight;
                                    if (fw > 0) q.captions->style.font_weight = fw;
                                }
                                if (!args.contains("letter_spacing") && !args.contains("letterSpacing")) {
                                    const double ls = is_vert && std::abs(spec.portrait_letter_spacing) > 0.01 ? spec.portrait_letter_spacing : spec.letter_spacing;
                                    q.captions->style.letter_spacing = ls;
                                }
                                if (!args.contains("outline") && !args.contains("outline_width") && !args.contains("outlineWidth")) {
                                    q.captions->style.outline = spec.outline;
                                    q.captions->style.outline_width = spec.outline ? spec.outline_width : 0.0;
                                }
                                if (!args.contains("outline_color") && !args.contains("outlineColor") && spec.outline) {
                                    q.captions->style.outline_color = spec.outline_color;
                                }
                                if (!args.contains("shadow")) {
                                    q.captions->style.shadow = TextShadow{spec.shadow_opacity > 0.01, RGBA::black(), spec.shadow_opacity, spec.shadow_blur, spec.shadow_distance};
                                }
                                if (!args.contains("pill_bg") && !args.contains("pillBg")) {
                                    q.captions->style.pill_bg = spec.pill_bg;
                                }
                                if (!args.contains("pill_color") && !args.contains("pillColor") && spec.pill_bg) {
                                    q.captions->style.pill_color = spec.pill_color;
                                }
                                if (!args.contains("pill_radius") && !args.contains("pillRadius") && spec.pill_bg) {
                                    q.captions->style.pill_radius = spec.pill_radius;
                                }
                                if (!args.contains("bilingual_scale") && !args.contains("bilingualScale")) {
                                    q.captions->style.bilingual_scale = spec.bilingual_scale;
                                }
                                if (!args.contains("size")) {
                                    const double ds = is_vert ? spec.default_v_size : spec.default_h_size;
                                    if (ds > 0.0) q.captions->style.size = ds;
                                }
                                if (!args.contains("position") && !args.contains("y")) {
                                    const double dy = is_vert ? spec.default_v_y : spec.default_h_y;
                                    if (dy > 0.0) q.captions->style.y = dy;
                                }
                            }
                        }
                    }
                }
                if (args.contains("motion")) {
                    if (args["motion"].is_null()) {
                        q.captions->style.motion.reset();
                    } else if (args["motion"].is_string()) {
                        const std::string mv = to_lower(trim_str(args["motion"].get<std::string>()));
                        if (mv != "none" && mv != "fade_up" && mv != "pop" && mv != "word_pop" && mv != "karaoke_pulse") {
                            throw ToolError("motion is none, fade_up, pop, word_pop or karaoke_pulse.");
                        }
                        if (mv == "none") q.captions->style.motion.reset();
                        else q.captions->style.motion = mv;
                    }
                }
                if (args.contains("anchor")) {
                    if (args["anchor"].is_null()) {
                        q.captions->style.anchor.reset();
                    } else if (args["anchor"].is_string()) {
                        const std::string av = to_lower(trim_str(args["anchor"].get<std::string>()));
                        static const std::set<std::string> kAnchors = {
                            "top_left", "top_center", "top_right",
                            "middle_left", "center", "middle_right",
                            "bottom_left", "bottom_center", "bottom_right"
                        };
                        if (!kAnchors.count(av)) {
                            throw ToolError("anchor is top_left, top_center, top_right, middle_left, center, middle_right, bottom_left, bottom_center or bottom_right.");
                        }
                        q.captions->style.anchor = av;
                    }
                }
                if (args.contains("pill_bg") || args.contains("pillBg")) {
                    const auto& pv = args.contains("pill_bg") ? args["pill_bg"] : args["pillBg"];
                    if (pv.is_null()) q.captions->style.pill_bg.reset();
                    else if (pv.is_boolean()) q.captions->style.pill_bg = pv.get<bool>();
                }
                if (args.contains("pill_color") || args.contains("pillColor")) {
                    const auto& pv = args.contains("pill_color") ? args["pill_color"] : args["pillColor"];
                    if (pv.is_null()) q.captions->style.pill_color.reset();
                    else if (auto c = parse_cap_color(pv)) q.captions->style.pill_color = *c;
                }
                if (auto pr = opt_num(args, "pill_radius")) {
                    q.captions->style.pill_radius = std::clamp(*pr, 0.0, 64.0);
                } else if (auto pr2 = opt_num(args, "pillRadius")) {
                    q.captions->style.pill_radius = std::clamp(*pr2, 0.0, 64.0);
                }
                if (args.contains("bilingual_enabled") || args.contains("bilingualEnabled")) {
                    const auto& bv = args.contains("bilingual_enabled") ? args["bilingual_enabled"] : args["bilingualEnabled"];
                    if (bv.is_null()) q.captions->style.bilingual_enabled.reset();
                    else if (bv.is_boolean()) q.captions->style.bilingual_enabled = bv.get<bool>();
                }
                if (args.value("clear_bilingual", false)) {
                    q.captions->style.bilingual_lines.reset();
                    q.captions->style.translation_fingerprint.reset();
                }
                if (args.contains("bilingual_lines") || args.contains("bilingualLines")) {
                    const auto& bl = args.contains("bilingual_lines") ? args["bilingual_lines"] : args["bilingualLines"];
                    if (bl.is_null()) {
                        q.captions->style.bilingual_lines.reset();
                    } else if (bl.is_object()) {
                        if (!q.captions->style.bilingual_lines.has_value()) {
                            q.captions->style.bilingual_lines = std::map<std::string, std::string>{};
                        }
                        for (auto it = bl.begin(); it != bl.end(); ++it) {
                            if (!it.value().is_string()) continue;
                            const std::string val = it.value().get<std::string>();
                            if (val.empty()) q.captions->style.bilingual_lines->erase(it.key());
                            else (*q.captions->style.bilingual_lines)[it.key()] = val;
                        }
                        if (q.captions->style.bilingual_lines->empty()) q.captions->style.bilingual_lines.reset();
                    }
                }
                if (args.contains("translation_fingerprint") || args.contains("translationFingerprint")) {
                    const auto& tf = args.contains("translation_fingerprint") ? args["translation_fingerprint"] : args["translationFingerprint"];
                    if (tf.is_null()) q.captions->style.translation_fingerprint.reset();
                    else if (tf.is_string()) {
                        const std::string s = trim_str(tf.get<std::string>());
                        if (s.empty()) q.captions->style.translation_fingerprint.reset();
                        else q.captions->style.translation_fingerprint = s;
                    }
                }
                if (args.contains("font_name") || args.contains("fontName") || args.contains("font")) {
                    const auto& fv = args.contains("font_name") ? args["font_name"] : (args.contains("fontName") ? args["fontName"] : args["font"]);
                    if (fv.is_null()) q.captions->style.font_name.reset();
                    else if (fv.is_string()) {
                        const std::string fn = trim_str(fv.get<std::string>());
                        if (fn.empty()) q.captions->style.font_name.reset();
                        else q.captions->style.font_name = fn;
                    }
                }
                if (auto fw = opt_num(args, "font_weight")) {
                    q.captions->style.font_weight = std::clamp(static_cast<int>(std::lround(*fw)), 100, 900);
                } else if (auto fw2 = opt_num(args, "fontWeight")) {
                    q.captions->style.font_weight = std::clamp(static_cast<int>(std::lround(*fw2)), 100, 900);
                }
                if (auto ls = opt_num(args, "letter_spacing")) {
                    q.captions->style.letter_spacing = std::clamp(*ls, -30.0, 160.0);
                } else if (auto ls2 = opt_num(args, "letterSpacing")) {
                    q.captions->style.letter_spacing = std::clamp(*ls2, -30.0, 160.0);
                }
                if (auto bs = opt_num(args, "bilingual_scale")) {
                    q.captions->style.bilingual_scale = std::clamp(*bs, 0.45, 0.90);
                } else if (auto bs2 = opt_num(args, "bilingualScale")) {
                    q.captions->style.bilingual_scale = std::clamp(*bs2, 0.45, 0.90);
                }
                if (args.contains("shadow")) {
                    const auto& sv = args["shadow"];
                    if (sv.is_null()) {
                        q.captions->style.shadow.reset();
                    } else if (sv.is_boolean()) {
                        TextShadow sh = q.captions->style.shadow.value_or(TextShadow{true, RGBA::black(), 0.45, 10.0, 2.0});
                        sh.on = sv.get<bool>();
                        q.captions->style.shadow = sh;
                    } else if (sv.is_object()) {
                        TextShadow sh = q.captions->style.shadow.value_or(TextShadow{true, RGBA::black(), 0.45, 10.0, 2.0});
                        sh.on = sv.value("on", true);
                        if (sv.contains("opacity") && sv["opacity"].is_number()) sh.opacity = std::clamp(sv["opacity"].get<double>(), 0.0, 1.0);
                        if (sv.contains("blur") && sv["blur"].is_number()) sh.blur = std::clamp(sv["blur"].get<double>(), 0.0, 60.0);
                        if (sv.contains("distance") && sv["distance"].is_number()) sh.distance = std::clamp(sv["distance"].get<double>(), 0.0, 60.0);
                        q.captions->style.shadow = sh;
                    }
                }

                auto apply_edit_arr = [&](const nlohmann::json& arr) {
                    auto& ovs = q.captions->overrides;
                    auto apply_update = [&](CaptionOverride& target, const nlohmann::json& ej, const std::string& txt, double at_sec) {
                        const bool text_changed = target.text != txt;
                        const bool timing_changed = target.time != at_sec;
                        const CaptionOverride parsed = caption_override_from_json(ej, at_sec);
                        target.time = at_sec;
                        target.text = txt;
                        if (ej.contains("end") && ej["end"].is_number()) target.end = parsed.end;
                        if (ej.contains("style") && ej["style"].is_object()) target.style = parsed.style;
                        if (parsed.extra_fields.is_object()) {
                            if (!target.extra_fields.is_object()) target.extra_fields = nlohmann::json::object();
                            for (auto xit = parsed.extra_fields.begin(); xit != parsed.extra_fields.end(); ++xit) {
                                target.extra_fields[xit.key()] = xit.value();
                            }
                        }
                        if (text_changed) {
                            target.style_ranges.clear();
                        } else if (ej.contains("styleRanges") || ej.contains("style_ranges")) {
                            target.style_ranges = parsed.style_ranges;
                        }
                        if (ej.contains("words")) apply_caption_words_payload(target, ej);
                        else {
                            if (timing_changed || text_changed) target.words.reset();
                            validate_caption_words(target);
                        }
                    };
                    auto make_created = [&](const nlohmann::json& ej, const std::string& txt, double at_sec) {
                        CaptionOverride created = caption_override_from_json(ej, at_sec);
                        created.time = at_sec;
                        created.text = txt;
                        if (!ej.contains("id") || !ej.at("id").is_string() || ej.at("id").get<std::string>().empty()) created.id.reset();
                        if (ej.contains("words")) apply_caption_words_payload(created, ej);
                        else validate_caption_words(created);
                        return created;
                    };
                    for (const auto& ej : arr) {
                        if (!ej.is_object() || !ej.contains("text") || !ej["text"].is_string()) continue;
                        double at_sec = -1.0;
                        if (ej.contains("at") && ej["at"].is_number()) at_sec = ej["at"].get<double>();
                        else if (ej.contains("time") && ej["time"].is_number()) at_sec = ej["time"].get<double>();
                        else if (ej.contains("start") && ej["start"].is_number()) at_sec = ej["start"].get<double>();
                        if (at_sec < 0.0) continue;
                        const std::string txt = ej["text"].get<std::string>();
                        const std::string requested_id = ej.value("id", "");
                        if (!requested_id.empty()) {
                            auto it = std::find_if(ovs.begin(), ovs.end(), [&](const CaptionOverride& o) {
                                return o.id.has_value() && *o.id == requested_id;
                            });
                            if (it != ovs.end()) {
                                if (txt.empty()) ovs.erase(it);
                                else apply_update(*it, ej, txt, at_sec);
                            } else if (!txt.empty()) {
                                ovs.push_back(make_created(ej, txt, at_sec));
                            }
                            continue;
                        }
                        if (txt.empty()) {
                            ovs.erase(std::remove_if(ovs.begin(), ovs.end(), [&](const CaptionOverride& o) {
                                return std::abs(o.time - at_sec) <= 0.05;
                            }), ovs.end());
                        } else {
                            bool updated = false;
                            for (auto& o : ovs) {
                                if (std::abs(o.time - at_sec) <= 0.05) {
                                    apply_update(o, ej, txt, at_sec);
                                    updated = true;
                                    break;
                                }
                            }
                            if (!updated) ovs.push_back(make_created(ej, txt, at_sec));
                        }
                    }
                    std::sort(q.captions->overrides.begin(), q.captions->overrides.end(),
                              [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; });
                };
                const bool replace_flag = (args.contains("replace") && args.at("replace").is_boolean() && args.at("replace").get<bool>());
                if (args.value("clear_overrides", false) || replace_flag) {
                    q.captions->overrides.clear();
                }
                if (args.contains("edit") && args["edit"].is_array()) apply_edit_arr(args["edit"]);
                if (args.contains("overrides") && args["overrides"].is_array()) apply_edit_arr(args["overrides"]);
                if (args.contains("cues") && args["cues"].is_array()) apply_edit_arr(args["cues"]);
                if (!args.contains("hidden") &&
                    ((args.contains("edit") && args["edit"].is_array()) ||
                     (args.contains("overrides") && args["overrides"].is_array()) ||
                     (args.contains("cues") && args["cues"].is_array()))) {
                    q.captions->hidden = false;
                }

                if (args.value("clear_fixes", false)) {
                    q.caption_fixes.reset();
                }
                if (args.contains("fixes") && args["fixes"].is_object()) {
                    if (!q.caption_fixes.has_value()) q.caption_fixes = std::map<std::string, std::string>{};
                    for (auto it = args["fixes"].begin(); it != args["fixes"].end(); ++it) {
                        if (!it.value().is_string()) continue;
                        const std::string val = it.value().get<std::string>();
                        if (val.empty()) {
                            q.caption_fixes->erase(it.key());
                        } else if (!it.key().empty()) {
                            (*q.caption_fixes)[it.key()] = val;
                        }
                    }
                    if (q.caption_fixes->empty()) q.caption_fixes.reset();
                }
                if (args.value("update_fingerprint", false)) {
                    q.captions->style.translation_fingerprint = compute_captions_source_fingerprint(q);
                }
            });
        }
        const Project& cur = active.project();
        nlohmann::json fixes_j = nlohmann::json::object();
        if (cur.caption_fixes.has_value()) {
            for (const auto& [fk, fv] : *cur.caption_fixes) fixes_j[fk] = fv;
        }
        if (!cur.captions.has_value()) return json_content({{"captions", nullptr}, {"fixes", fixes_j}});
        nlohmann::json cids = nlohmann::json::array();
        for (const auto& c : cur.clips) if (c.captioned.value_or(false)) cids.push_back(c.id);
        nlohmann::json ovs = caption_overrides_to_json(cur.captions->overrides);
        nlohmann::json cap_resp = {
            {"hidden", cur.captions->hidden},
            {"size", cur.captions->style.size},
            {"position", cur.captions->style.y},
            {"highlight", cur.captions->style.highlight},
            {"outline", cur.captions->style.outline},
            {"outline_width", cur.captions->style.outline ? round3(cur.captions->style.outline_width.value_or(5.0)) : 0.0},
            {"clip_ids", cids},
            {"overrides", ovs},
            {"fixes", fixes_j}
        };
        auto rgba_resp = [](const RGBA& c) {
            return nlohmann::json{{"r", round3(c.r)}, {"g", round3(c.g)}, {"b", round3(c.b)}, {"a", round3(c.a)}};
        };
        if (cur.captions->style.text_color.has_value())      cap_resp["text_color"] = rgba_resp(*cur.captions->style.text_color);
        if (cur.captions->style.highlight_color.has_value()) cap_resp["highlight_color"] = rgba_resp(*cur.captions->style.highlight_color);
        if (cur.captions->style.outline_color.has_value())   cap_resp["outline_color"] = rgba_resp(*cur.captions->style.outline_color);
        if (cur.captions->style.preset.has_value())          cap_resp["preset"] = *cur.captions->style.preset;
        if (cur.captions->style.motion.has_value())          cap_resp["motion"] = *cur.captions->style.motion;
        if (cur.captions->style.anchor.has_value())          cap_resp["anchor"] = *cur.captions->style.anchor;
        if (cur.captions->style.pill_bg.has_value())         cap_resp["pill_bg"] = *cur.captions->style.pill_bg;
        if (cur.captions->style.pill_color.has_value())      cap_resp["pill_color"] = rgba_resp(*cur.captions->style.pill_color);
        if (cur.captions->style.pill_radius.has_value())     cap_resp["pill_radius"] = round3(*cur.captions->style.pill_radius);
        if (cur.captions->style.bilingual_enabled.has_value()) cap_resp["bilingual_enabled"] = *cur.captions->style.bilingual_enabled;
        if (cur.captions->style.bilingual_lines.has_value()) {
            nlohmann::json bl = nlohmann::json::object();
            for (const auto& [bk, bv] : *cur.captions->style.bilingual_lines) bl[bk] = bv;
            cap_resp["bilingual_lines"] = std::move(bl);
        }
        if (cur.captions->style.translation_fingerprint.has_value()) {
            cap_resp["translation_fingerprint"] = *cur.captions->style.translation_fingerprint;
        }
        const std::string src_fp = compute_captions_source_fingerprint(cur);
        const bool stale = is_bilingual_translation_stale(cur);
        cap_resp["source_fingerprint"] = src_fp;
        cap_resp["translation_stale"] = stale;
        if (one_click_styled) {
            cap_resp["one_click_styled"] = true;
            cap_resp["cues_written"] = cues_written;
            if (!one_click_preset_used.empty()) cap_resp["preset_applied"] = one_click_preset_used;
        }
        return json_content({{"captions", cap_resp}, {"fixes", fixes_j}, {"source_fingerprint", src_fp}, {"translation_stale", stale}});
    }

    // ---- 22. set_grade ----
    if (name == "set_grade") {
        auto serialize_grade_simple = [](const ColorGrade& g) -> nlohmann::json {
            nlohmann::json j = {
                {"lookIntensity", g.look_intensity},
                {"exposure", g.exposure},
                {"contrast", g.contrast},
                {"saturation", g.saturation},
                {"temperature", g.temperature},
                {"tint", g.tint},
                {"shadows", {{"x", g.shadows.x}, {"y", g.shadows.y}}},
                {"midtones", {{"x", g.midtones.x}, {"y", g.midtones.y}}},
                {"highlights", {{"x", g.highlights.x}, {"y", g.highlights.y}}},
                {"shadowsLevel", g.shadows_level},
                {"midtonesLevel", g.midtones_level},
                {"highlightsLevel", g.highlights_level},
                {"off", g.off}
            };
            if (g.look.has_value()) j["look"] = *g.look;
            return j;
        };
        auto deserialize_grade_simple = [](const nlohmann::json& j) -> ColorGrade {
            ColorGrade g;
            if (!j.is_object()) return g;
            if (j.contains("look") && j["look"].is_string()) g.look = j["look"].get<std::string>();
            g.look_intensity = j.value("lookIntensity", 1.0);
            g.exposure = j.value("exposure", 0.0);
            g.contrast = j.value("contrast", 0.0);
            g.saturation = j.value("saturation", 0.0);
            g.temperature = j.value("temperature", 0.0);
            g.tint = j.value("tint", 0.0);
            if (j.contains("shadows") && j["shadows"].is_object()) {
                g.shadows = {j["shadows"].value("x", 0.0), j["shadows"].value("y", 0.0)};
            }
            if (j.contains("midtones") && j["midtones"].is_object()) {
                g.midtones = {j["midtones"].value("x", 0.0), j["midtones"].value("y", 0.0)};
            }
            if (j.contains("highlights") && j["highlights"].is_object()) {
                g.highlights = {j["highlights"].value("x", 0.0), j["highlights"].value("y", 0.0)};
            }
            g.shadows_level = j.value("shadowsLevel", 0.0);
            g.midtones_level = j.value("midtonesLevel", 0.0);
            g.highlights_level = j.value("highlightsLevel", 0.0);
            g.off = j.value("off", false);
            return g;
        };

        const std::string sg_action = to_lower(trim_str(args.value("action", "set")));
        std::vector<std::string> raw;
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) if (x.is_string()) raw.push_back(x.get<std::string>());
        } else if (args.contains("clip_id") && args["clip_id"].is_string()) {
            raw.push_back(args["clip_id"].get<std::string>());
        }
        if (raw.empty() && (sg_action == "auto_match_timeline" || sg_action == "toggle_as_shot")) {
            raw.push_back("*");
        }
        if (raw.empty()) throw ToolError("Give clip_ids and at least one grade setting.");

        std::vector<std::string> targets;
        std::set<std::string> seen_targets;
        for (const auto& s : raw) {
            if (s == "*") {
                for (const auto& c : p.clips) {
                    if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) && !p.is_track_locked(c.track_id)) {
                        if (seen_targets.insert(c.id).second) targets.push_back(c.id);
                    }
                }
                continue;
            }
            const std::string qu = to_upper(s);
            const Clip* found = nullptr;
            for (const auto& c : p.clips) if (to_upper(c.id) == qu) { found = &c; break; }
            if (!found) throw ToolError("No clip with id " + s + ".");
            if (found->kind == ClipKind::Audio) throw ToolError(p.clip_name(*found) + " is sound; it has no color.");
            if (found->kind != ClipKind::Video && found->kind != ClipKind::Image) {
                throw ToolError(p.clip_name(*found) + " cannot be graded with set_grade.");
            }
            if (seen_targets.insert(found->id).second) targets.push_back(found->id);
        }
        if (targets.empty()) throw ToolError("No unlocked video or image clips on the timeline to grade.");

        if (sg_action == "auto_match_timeline") {
            const double strength = std::clamp(opt_num(args, "strength").value_or(0.75), 0.0, 1.0);
            const std::string ref_id_req = trim_str(args.value("reference_clip_id", ""));
            std::string resolved_ref_id;
            if (!ref_id_req.empty()) {
                const std::string ru = to_upper(ref_id_req);
                for (const auto& c : p.clips) {
                    if (to_upper(c.id) == ru) { resolved_ref_id = c.id; break; }
                }
                if (resolved_ref_id.empty()) throw ToolError("Reference clip not found: " + ref_id_req);
            }

            std::vector<ClipColorSample> samples;
            samples.reserve(targets.size());
            std::unordered_map<std::string, ColorGrade> as_shot_map;

            for (const auto& tid : targets) {
                const Clip* c = p.find_clip(tid);
                if (!c) continue;
                const bool was_matched = c->extra_fields.is_object() && c->extra_fields.value("colorMatched", false);
                ColorGrade base_grade = c->grade.value_or(ColorGrade{});
                if (was_matched && c->extra_fields.is_object() && c->extra_fields.contains("asShotGrade") &&
                    c->extra_fields["asShotGrade"].is_object()) {
                    base_grade = deserialize_grade_simple(c->extra_fields["asShotGrade"]);
                }
                as_shot_map[tid] = base_grade;

                Project sample_proj = p;
                sample_proj.clips.clear();
                Clip single = *c;
                single.start = 0.0;
                if (base_grade.is_neutral()) single.grade.reset();
                else single.grade = base_grade;
                sample_proj.clips.push_back(single);

                const double sample_t = std::max(0.0, single.duration * 0.5);
                const uint32_t sw = 160;
                const uint32_t sh = 90;
                std::vector<uint8_t> rgba;
                try {
                    rgba = render_project_frame(sample_proj, sample_t, sw, sh, decoders_, gpu_);
                } catch (...) {}
                if (rgba.size() != static_cast<size_t>(sw) * sh * 4) {
                    rgba.assign(static_cast<size_t>(sw) * sh * 4, 128);
                    for (size_t i = 3; i < rgba.size(); i += 4) rgba[i] = 255;
                }
                samples.push_back(measure_rgba_color_sample(tid, rgba.data(), sw, sh));
            }

            const auto plans = compute_color_match_grades(samples, resolved_ref_id, strength);
            nlohmann::json plans_json = nlohmann::json::array();
            mutate([&](Project& q) {
                for (const auto& pl : plans) {
                    auto* cm = q.find_clip_mut(pl.clip_id);
                    if (!cm) continue;
                    const ColorGrade base_g = as_shot_map[pl.clip_id];
                    ColorGrade merged = base_g;
                    merged.exposure = std::clamp(merged.exposure + pl.matched_grade.exposure, -2.0, 2.0);
                    merged.contrast = std::clamp(merged.contrast + pl.matched_grade.contrast, -50.0, 50.0);
                    merged.saturation = std::clamp(merged.saturation + pl.matched_grade.saturation, -100.0, 100.0);
                    merged.temperature = std::clamp(merged.temperature + pl.matched_grade.temperature, -50.0, 50.0);
                    merged.tint = std::clamp(merged.tint + pl.matched_grade.tint, -50.0, 50.0);
                    merged.off = false;
                    if (!cm->extra_fields.is_object()) cm->extra_fields = nlohmann::json::object();
                    cm->extra_fields["asShotGrade"] = serialize_grade_simple(base_g);
                    cm->extra_fields["matchedGrade"] = serialize_grade_simple(merged);
                    cm->extra_fields["colorMatched"] = true;
                    cm->extra_fields["colorMatchMode"] = "matched";
                    if (merged.is_neutral()) cm->grade.reset();
                    else cm->grade = merged;

                    plans_json.push_back({
                        {"clip_id", pl.clip_id},
                        {"delta_luma", round3(pl.delta_luma)},
                        {"delta_contrast", round3(pl.delta_contrast)},
                        {"delta_sat", round3(pl.delta_sat)},
                        {"delta_temp", round3(pl.delta_temp)},
                        {"matched_grade", serialize_grade_simple(merged)}
                    });
                }
            });

            return json_content({
                {"action", "auto_match_timeline"},
                {"matched_count", plans.size()},
                {"reference_clip_id", resolved_ref_id},
                {"strength", round3(strength)},
                {"clips", clips_json_by_ids(targets)},
                {"plans", plans_json}
            });
        }

        if (sg_action == "toggle_as_shot") {
            const std::string mode_req = to_lower(trim_str(args.value("mode", "toggle")));
            if (mode_req != "matched" && mode_req != "as_shot" && mode_req != "toggle") {
                throw ToolError("mode must be matched, as_shot or toggle.");
            }
            int toggled_count = 0;
            std::string applied_mode = mode_req;
            mutate([&](Project& q) {
                for (const auto& tid : targets) {
                    auto* cm = q.find_clip_mut(tid);
                    if (!cm || !cm->extra_fields.is_object()) continue;
                    const bool has_pair = cm->extra_fields.contains("asShotGrade") && cm->extra_fields["asShotGrade"].is_object() &&
                                          cm->extra_fields.contains("matchedGrade") && cm->extra_fields["matchedGrade"].is_object();
                    if (!has_pair) continue;
                    const std::string cur_mode = cm->extra_fields.value("colorMatchMode", std::string("matched"));
                    const std::string next_mode = (mode_req == "toggle")
                        ? (cur_mode == "as_shot" ? "matched" : "as_shot")
                        : mode_req;
                    const ColorGrade next_g = deserialize_grade_simple(
                        next_mode == "as_shot" ? cm->extra_fields["asShotGrade"] : cm->extra_fields["matchedGrade"]);
                    cm->extra_fields["colorMatchMode"] = next_mode;
                    if (next_g.is_neutral()) cm->grade.reset();
                    else cm->grade = next_g;
                    applied_mode = next_mode;
                    ++toggled_count;
                }
            });
            return json_content({
                {"action", "toggle_as_shot"},
                {"mode", applied_mode},
                {"toggled_count", toggled_count},
                {"clips", clips_json_by_ids(targets)}
            });
        }

        if (args.contains("look") && args["look"].is_string()) {
            const std::string lk = args["look"].get<std::string>();
            if (to_lower(lk) != "none" && !ColorGrade::is_known_look(lk)) {
                const bool is_cube = to_lower(lk).size() > 5 && to_lower(lk).substr(lk.size() - 5) == ".cube";
                if (!is_cube || !fs::exists(utf8_to_path(lk)) || !get_cached_cube_lut(lk)) {
                    throw ToolError("No look called " + lk + ". list_looks has the built-in ones, or pass a valid 3D .cube LUT file.");
                }
            }
        }

        auto parse_wheel = [](const nlohmann::json& j, WheelPoint& wp) {
            if (!j.is_object()) return;
            if (j.contains("x") && j["x"].is_number()) wp.x = std::clamp(j["x"].get<double>(), -1.0, 1.0);
            if (j.contains("y") && j["y"].is_number()) wp.y = std::clamp(j["y"].get<double>(), -1.0, 1.0);
        };
        const bool do_reset = args.value("reset", false);

        mutate([&](Project& q) {
            for (const auto& tid : targets) {
                auto* cm = q.find_clip_mut(tid);
                if (!cm) continue;
                ColorGrade g = do_reset ? ColorGrade{} : cm->grade.value_or(ColorGrade{});
                if (args.contains("look") && args["look"].is_string()) {
                    const std::string lk = args["look"].get<std::string>();
                    if (to_lower(lk) == "none") g.look.reset();
                    else g.look = lk;
                }
                if (auto v = opt_num(args, "look_intensity")) g.look_intensity = std::clamp(*v, 0.0, 1.0);
                if (auto v = opt_num(args, "exposure")) g.exposure = std::clamp(*v, -2.0, 2.0);
                if (auto v = opt_num(args, "contrast")) g.contrast = std::clamp(*v, -50.0, 50.0);
                if (auto v = opt_num(args, "saturation")) g.saturation = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "temperature")) g.temperature = std::clamp(*v, -50.0, 50.0);
                if (auto v = opt_num(args, "tint")) g.tint = std::clamp(*v, -50.0, 50.0);
                if (args.contains("shadows")) parse_wheel(args["shadows"], g.shadows);
                if (args.contains("midtones")) parse_wheel(args["midtones"], g.midtones);
                if (args.contains("highlights")) parse_wheel(args["highlights"], g.highlights);
                if (auto v = opt_num(args, "shadows_level")) g.shadows_level = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "midtones_level")) g.midtones_level = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "highlights_level")) g.highlights_level = std::clamp(*v, -100.0, 100.0);
                if (args.contains("enabled") && args["enabled"].is_boolean()) g.off = !args["enabled"].get<bool>();
                if (g.is_neutral()) cm->grade.reset(); else cm->grade = g;
            }
        });
        return json_content(clips_json_by_ids(targets));
    }

    // ---- 23. set_audio ----
    if (name == "set_audio") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        auto g = opt_num(args, "gain_db");
        auto fi = opt_num(args, "fade_in");
        auto fo = opt_num(args, "fade_out");
        auto parse_curve = [&](const std::string& key) -> std::optional<FadeCurve> {
            if (!args.contains(key) || !args[key].is_string()) return std::nullopt;
            const std::string cv = to_lower(args[key].get<std::string>());
            if (cv == "linear") return FadeCurve::Linear;
            if (cv == "easein" || cv == "ease_in") return FadeCurve::EaseIn;
            if (cv == "easeout" || cv == "ease_out") return FadeCurve::EaseOut;
            if (cv == "smooth") return FadeCurve::Smooth;
            throw ToolError(key + " is linear, easeIn, easeOut or smooth.");
        };
        auto fic = parse_curve("fade_in_curve");
        auto foc = parse_curve("fade_out_curve");
        if (!g && !fi && !fo && !fic && !foc) throw ToolError("Give gain_db, fade_in, fade_out, fade_in_curve or fade_out_curve.");
        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) {
                if (g) cm->gain_db = std::clamp(*g, -60.0, 12.0);
                if (fi) cm->fade_in = std::clamp(*fi, 0.0, cm->duration);
                if (fo) cm->fade_out = std::clamp(*fo, 0.0, cm->duration);
                if (fic) cm->fade_in_curve = *fic;
                if (foc) cm->fade_out_curve = *foc;
                cm->clamp_fades();
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 24. set_transition ----
    if (name == "set_transition") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        const bool has_kind = args.contains("kind") && args["kind"].is_string() && !trim_str(args["kind"].get<std::string>()).empty();
        const std::string raw_kind = has_kind ? trim_str(args["kind"].get<std::string>()) : "";

        const bool has_pkg_arg = args.contains("package_id") || args.contains("packageId");
        std::string pkg_id;
        if (args.contains("package_id") && args["package_id"].is_string()) {
            pkg_id = trim_str(args["package_id"].get<std::string>());
        } else if (args.contains("packageId") && args["packageId"].is_string()) {
            pkg_id = trim_str(args["packageId"].get<std::string>());
        }

        if (to_lower(raw_kind) == "none" && pkg_id.empty()) {
            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) cm->transition_in.reset();
            });
            return json_content(clips_json_by_ids({cid}));
        }

        if (!pkg_id.empty()) {
            const auto pkg = FxPackageRegistry::instance().find_package(pkg_id);
            if (!pkg.has_value()) {
                throw ToolError("Declarative transition package not found: " + pkg_id);
            }
            if (pkg->kind != "transition") {
                throw ToolError("FX package '" + pkg->id + "' has kind '" + pkg->kind + "', expected 'transition'.");
            }
            std::optional<TransitionKind> explicit_tk;
            if (has_kind && to_lower(raw_kind) != "none") {
                explicit_tk = parse_transition_kind_opt(raw_kind);
                if (!explicit_tk.has_value()) {
                    throw ToolError("Unknown transition kind '" + raw_kind + "'.");
                }
            }
            std::map<std::string, const FxPackageParamSpec*> spec_by_id;
            for (const auto& pr : pkg->params) spec_by_id[pr.id] = &pr;
            std::map<std::string, double> param_map;
            if (args.contains("params") && args["params"].is_object()) {
                for (auto it = args["params"].begin(); it != args["params"].end(); ++it) {
                    double val = 0.0;
                    if (it.value().is_number()) val = it.value().get<double>();
                    else if (it.value().is_boolean()) val = it.value().get<bool>() ? 1.0 : 0.0;
                    else continue;
                    if (!std::isfinite(val)) continue;
                    if (auto sit = spec_by_id.find(it.key()); sit != spec_by_id.end()) {
                        val = std::clamp(val, sit->second->min_value, sit->second->max_value);
                    }
                    param_map[it.key()] = val;
                }
            }
            const double tdur = std::clamp(
                opt_num(args, "duration").value_or(c.transition_in.has_value() ? c.transition_in->duration : 0.5),
                0.04, 10.0
            );
            bool changed = active.set_clip_transition_package(cid, false, pkg->id, tdur, param_map);
            if (explicit_tk.has_value()) {
                if (active.mutate([&](Project& q) {
                    if (auto* cm = q.find_clip_mut(cid); cm && cm->transition_in.has_value()) {
                        cm->transition_in->kind = *explicit_tk;
                    }
                })) {
                    changed = true;
                }
            }
            if (changed && !draft) meta.live_project_mutated = true;
            return json_content(clips_json_by_ids({cid}));
        }

        if (has_pkg_arg && !has_kind) {
            const bool changed = active.set_clip_transition_package(cid, false, "", 0.5, {});
            if (changed && !draft) meta.live_project_mutated = true;
            return json_content(clips_json_by_ids({cid}));
        }

        const std::string kind = has_kind ? raw_kind : "dissolve";
        const auto tk_opt = parse_transition_kind_opt(kind);
        if (!tk_opt.has_value()) {
            throw ToolError("Unknown transition kind '" + kind + "'. Valid kinds: dissolve, dipToBlack, wipe, whipPanLeft, whipPanRight, anticipationZoom, impactShake, rackFocus, burnDissolve, pageCurl, glitchCut, flashWhite, zoomBlur, slideLeft, slideUp, irisCircle or none.");
        }
        const TransitionKind tk = *tk_opt;

        bool has_prev = false;
        for (const auto& o : p.clips) {
            if (o.track_id == c.track_id && o.id != c.id && std::abs(o.end() - c.start) < 1e-3) {
                has_prev = true;
                break;
            }
        }
        if (!has_prev) throw ToolError("Nothing ends where this clip starts on its track.");
        const double tdur = std::max(0.04, opt_num(args, "duration").value_or(0.5));
        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) cm->transition_in = Transition{tk, tdur};
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 32. export ----
    if (name == "export") {
        not_in_draft();
        const std::string fmt = to_lower(args.value("format", "video"));
        if (p.clips.empty() && fmt != "capcut_draft") throw ToolError("The timeline is empty.");

        if (fmt == "capcut_draft") {
            CapCutExportOptions exp_opts;
            exp_opts.verify_roundtrip = args.value("verify_roundtrip", true);
            if (args.contains("output_encryption")) {
                if (!args["output_encryption"].is_string()) throw ToolError("output_encryption must be a string (plaintext or encrypted)");
                exp_opts.output_encryption = to_lower(trim_str(args["output_encryption"].get<std::string>()));
                if (exp_opts.output_encryption.empty()) exp_opts.output_encryption = "plaintext";
            }
            if (exp_opts.output_encryption != "plaintext" && exp_opts.output_encryption != "encrypted") {
                throw ToolError("output_encryption must be plaintext or encrypted");
            }
            if (args.contains("engine_dir")) {
                if (!args["engine_dir"].is_string()) throw ToolError("engine_dir must be a string");
                exp_opts.engine_dir = trim_str(args["engine_dir"].get<std::string>());
            }
            if (args.contains("adapter_path")) {
                if (!args["adapter_path"].is_string()) throw ToolError("adapter_path must be a string");
                exp_opts.adapter_path = trim_str(args["adapter_path"].get<std::string>());
            }
            if (args.contains("timeout_ms")) {
                const auto& tv = args["timeout_ms"];
                if (!tv.is_number_integer()) throw ToolError("timeout_ms must be an integer between 1 and 600000");
                bool bad_timeout = false;
                if (tv.is_number_unsigned()) {
                    const auto u = tv.get<uint64_t>();
                    bad_timeout = (u < 1 || u > 600000ULL);
                } else {
                    const auto s = tv.get<int64_t>();
                    bad_timeout = (s < 1 || s > 600000LL);
                }
                if (bad_timeout) throw ToolError("timeout_ms must be an integer between 1 and 600000");
                exp_opts.timeout_ms = static_cast<int>(tv.get<int64_t>());
            }
            if (args.contains("target_variant") && args["target_variant"].is_string()) {
                exp_opts.target_variant = trim_str(args["target_variant"].get<std::string>());
            }
            if (args.contains("output_path") && args["output_path"].is_string() &&
                !trim_str(args["output_path"].get<std::string>()).empty()) {
                exp_opts.output_path = path_to_generic_utf8(utf8_to_path(trim_str(args["output_path"].get<std::string>())).lexically_normal());
            } else {
                fs::path out_dir = !project_file_path_.empty()
                    ? utf8_to_path(project_file_path_).parent_path()
                    : (utf8_to_path(ai_cache_root()) / "Exports");
                std::error_code dec;
                fs::create_directories(out_dir, dec);
                std::string base = trim_str(args.value("name", project_title_));
                if (base.empty()) base = "CapCut Draft";
                for (char& ch : base) {
                    if (ch == '/' || ch == '\\' || ch == ':' || ch == '*' || ch == '?' ||
                        ch == '"' || ch == '<' || ch == '>' || ch == '|') ch = '_';
                }
                fs::path candidate = out_dir / utf8_to_path(base + " - CapCut Draft");
                for (int n = 2; fs::exists(candidate, dec); ++n) {
                    candidate = out_dir / utf8_to_path(base + " - CapCut Draft " + std::to_string(n));
                }
                exp_opts.output_path = path_to_generic_utf8(candidate);
            }

            const auto cap_res = export_capcut_project(p, exp_opts);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = cap_res.draft_dir.empty() ? exp_opts.output_path : cap_res.draft_dir;
            rec.size_label = "capcut-draft";
            rec.status = cap_res.ok ? "done" : "failed";
            rec.stage = cap_res.ok ? "Done" : "Failed";
            rec.error = cap_res.error;
            rec.progress = cap_res.ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!cap_res.ok) throw ToolError("CapCut draft export failed: " + cap_res.error);
            return json_content({
                {"job_id", rec.job_id},
                {"file", rec.output_path},
                {"draft_dir", rec.output_path},
                {"format", "capcut_draft"},
                {"status", "done"},
                {"report", cap_res.report},
                {"roundtrip", cap_res.report.value("roundtrip", nlohmann::json::object())}
            });
        }

        auto resolve_export_file = [&](const std::string& ext) -> std::string {
            if (args.contains("output_path") && args["output_path"].is_string()) {
                std::string explicit_p = trim_str(args["output_path"].get<std::string>());
                if (!explicit_p.empty()) {
                    const fs::path ep = utf8_to_path(explicit_p);
                    std::error_code ec;
                    if (ep.has_parent_path()) fs::create_directories(ep.parent_path(), ec);
                    return path_to_generic_utf8(ep);
                }
            }
            fs::path out_dir = !project_file_path_.empty()
                ? utf8_to_path(project_file_path_).parent_path()
                : (utf8_to_path(ai_cache_root()) / "Exports");
            std::error_code ec;
            fs::create_directories(out_dir, ec);
            std::string base = trim_str(args.value("name", project_title_));
            if (base.empty()) base = "Export";
            fs::path out_file = out_dir / utf8_to_path(base + ext);
            for (int n = 2; fs::exists(out_file); ++n) {
                out_file = out_dir / utf8_to_path(base + " " + std::to_string(n) + ext);
            }
            return path_to_generic_utf8(out_file);
        };

        if (fmt == "fcpxml") {
            const std::string out_path = resolve_export_file(".fcpxml");
            const std::string base = trim_str(args.value("name", project_title_));
            std::string err;
            const bool ok = export_fcpxml_1_10(p, base.empty() ? "DirectCut" : base, out_path, &err);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = out_path;
            rec.size_label = "fcpxml-1.10";
            rec.status = ok ? "done" : "failed";
            rec.stage = ok ? "Done" : "Failed";
            rec.error = err;
            rec.progress = ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!ok) throw ToolError("FCPXML export failed: " + err);
            return json_content({{"job_id", rec.job_id}, {"file", out_path}, {"format", "fcpxml"}, {"status", "done"}});
        }

        if (fmt == "fcp7_xml" || fmt == "fcp7" || fmt == "xmeml") {
            const std::string out_path = resolve_export_file(".xml");
            const std::string base = trim_str(args.value("name", project_title_));
            std::string err;
            const bool ok = export_fcp7_xmeml(p, base.empty() ? "DirectCut" : base, out_path, &err);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = out_path;
            rec.size_label = "fcp7-xmeml-4";
            rec.status = ok ? "done" : "failed";
            rec.stage = ok ? "Done" : "Failed";
            rec.error = err;
            rec.progress = ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!ok) throw ToolError("FCP 7 XML export failed: " + err);
            return json_content({{"job_id", rec.job_id}, {"file", out_path}, {"format", "fcp7_xml"}, {"status", "done"}});
        }

        if (fmt == "edl" || fmt == "cmx3600") {
            const std::string out_path = resolve_export_file(".edl");
            const std::string base = trim_str(args.value("name", project_title_));
            std::string err;
            const bool ok = export_cmx3600_edl(p, base.empty() ? "DirectCut" : base, out_path, &err);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = out_path;
            rec.size_label = "cmx3600-edl";
            rec.status = ok ? "done" : "failed";
            rec.stage = ok ? "Done" : "Failed";
            rec.error = err;
            rec.progress = ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!ok) throw ToolError("CMX3600 EDL export failed: " + err);
            return json_content({{"job_id", rec.job_id}, {"file", out_path}, {"format", "edl"}, {"status", "done"}});
        }

        if (fmt == "interchange_zip" || fmt == "interchange") {
            const std::string out_path = resolve_export_file(".zip");
            const std::string base = trim_str(args.value("name", project_title_));
            const bool copy_media = args.value("copy_media", args.value("copyMedia", true));
            const auto br = export_interchange_bundle_zip(p, base.empty() ? "DirectCut" : base, out_path, copy_media);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = br.zip_path.empty() ? out_path : br.zip_path;
            rec.size_label = "interchange-zip";
            rec.status = br.ok ? "done" : "failed";
            rec.stage = br.ok ? "Done" : "Failed";
            rec.error = br.error;
            rec.progress = br.ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!br.ok) throw ToolError("Interchange ZIP export failed: " + br.error);
            return json_content({
                {"job_id", rec.job_id},
                {"file", rec.output_path},
                {"format", "interchange_zip"},
                {"status", "done"},
                {"copy_media", copy_media},
                {"copied_media_count", br.copied_media_count},
                {"zip_bytes", br.zip_bytes},
                {"fcpxml_name", br.fcpxml_name},
                {"fcp7_xml_name", br.fcp7_xml_name},
                {"edl_name", br.edl_name}
            });
        }

        ExportOptions opts;
        const std::string codec_str = to_lower(args.value("codec", "h264"));
        if (codec_str == "prores4444" || codec_str == "prores_4444") opts.codec = ExportCodec::ProRes4444;
        else if (codec_str == "prores422hq" || codec_str == "prores" || codec_str == "prores_422_hq") opts.codec = ExportCodec::ProRes422HQ;
        else if (codec_str == "av1_10bit" || codec_str == "av110" || codec_str == "av1_10") opts.codec = ExportCodec::Av110;
        else if (codec_str == "av1") opts.codec = ExportCodec::Av1;
        else if (codec_str == "hevc10" || codec_str == "hevc_10bit" || codec_str == "h265_10bit") opts.codec = ExportCodec::Hevc10;
        else if (codec_str == "hevc" || codec_str == "h265") opts.codec = ExportCodec::Hevc;
        else opts.codec = ExportCodec::H264;

        const bool prores_codec = (opts.codec == ExportCodec::ProRes422HQ || opts.codec == ExportCodec::ProRes4444);
        if (fmt == "audio" || fmt == "wav") opts.format = ExportFormat::Wav;
        else if (fmt == "mov" || prores_codec) opts.format = ExportFormat::Mov;
        else opts.format = ExportFormat::Mp4;

        const std::string cs_str = to_lower(args.value("color_space", p.hdr.value_or(false) ? "hlg" : "sdr"));
        if (cs_str == "hlg" || cs_str == "hdr_hlg") opts.color_space = ExportColorSpace::HdrHlg;
        else if (cs_str == "pq" || cs_str == "hdr10" || cs_str == "hdr_pq") opts.color_space = ExportColorSpace::HdrPq;
        else opts.color_space = ExportColorSpace::Sdr709;

        const std::string quality_str = to_lower(args.value("quality", "high"));
        if (quality_str != "high" && quality_str != "web") {
            throw ToolError("quality is high or web.");
        }
        opts.quality = quality_str;

        bool inc_audio = true;
        if (args.contains("include_audio") && args["include_audio"].is_boolean()) {
            inc_audio = args["include_audio"].get<bool>();
        } else if (args.contains("includeAudio") && args["includeAudio"].is_boolean()) {
            inc_audio = args["includeAudio"].get<bool>();
        }
        if (args.contains("no_audio") && args["no_audio"].is_boolean() && args["no_audio"].get<bool>()) {
            inc_audio = false;
        }
        if (args.contains("noAudio") && args["noAudio"].is_boolean() && args["noAudio"].get<bool>()) {
            inc_audio = false;
        }
        opts.include_audio = inc_audio;
        opts.upscale_fsr1 = args.value("upscale_fsr1", true);
        opts.range_only = args.value("range_only", false);
        if (auto lu = opt_num(args, "loudness")) {
            opts.target_lufs = std::clamp(*lu, -40.0, -5.0);
        }
        if (auto rx = opt_num(args, "reframe_x")) opts.reframe_x = std::clamp(*rx, 0.0, 1.0);
        if (auto ry = opt_num(args, "reframe_y")) opts.reframe_y = std::clamp(*ry, 0.0, 1.0);
        if (args.contains("mastering_engine") && args["mastering_engine"].is_string()) {
            const std::string me = to_lower(trim_str(args["mastering_engine"].get<std::string>()));
            if (me != "ffmpeg_avfilter" && me != "native") {
                throw ToolError("mastering_engine must be ffmpeg_avfilter or native.");
            }
            opts.mastering_engine = me;
        } else if (args.contains("masteringEngine") && args["masteringEngine"].is_string()) {
            const std::string me = to_lower(trim_str(args["masteringEngine"].get<std::string>()));
            if (me == "ffmpeg_avfilter" || me == "native") opts.mastering_engine = me;
        }
        if (args.contains("subtitle_engine") && args["subtitle_engine"].is_string()) {
            const std::string se = to_lower(trim_str(args["subtitle_engine"].get<std::string>()));
            if (se != "native" && se != "ffmpeg_ass" && !se.empty()) {
                throw ToolError("subtitle_engine must be native or ffmpeg_ass.");
            }
            opts.subtitle_engine = se;
        } else if (args.contains("subtitleEngine") && args["subtitleEngine"].is_string()) {
            const std::string se = to_lower(trim_str(args["subtitleEngine"].get<std::string>()));
            if (se == "native" || se == "ffmpeg_ass") opts.subtitle_engine = se;
        }
        if (opts.range_only && (!p.in_point.has_value() || !p.out_point.has_value())) {
            throw ToolError("There's no in/out range; set_in_out sets one.");
        }

        const std::string shape = args.value("shape", "original");
        int h = args.value("height", p.height);
        if (h < 144 || h > 4320) throw ToolError("height is 144..4320.");
        int w = p.width;
        if (shape == "original") {
            w = static_cast<int>(std::lround(static_cast<double>(h) * p.width / std::max(1, p.height)));
        } else if (shape == "vertical") {
            w = h;
            h = static_cast<int>(std::lround(static_cast<double>(w) * 16.0 / 9.0));
        } else if (shape == "square") {
            w = h;
        } else if (shape == "portrait") {
            w = h;
            h = static_cast<int>(std::lround(static_cast<double>(w) * 5.0 / 4.0));
        } else {
            throw ToolError("shape is original, vertical, square or portrait.");
        }
        opts.width = static_cast<uint32_t>((w / 2) * 2);
        opts.height = static_cast<uint32_t>((h / 2) * 2);
        opts.fps = p.fps;
        const std::string ext = (opts.format == ExportFormat::Wav) ? ".wav" : (opts.format == ExportFormat::Mov ? ".mov" : ".mp4");
        opts.output_path = resolve_export_file(ext);

        const std::string job_id = generate_uuid();
        const std::string size_label = (opts.format == ExportFormat::Wav)
            ? "audio"
            : (std::to_string(opts.width) + "x" + std::to_string(opts.height));
        const bool wait_for_finish = args.value("wait", true);

        auto build_loudness_note = [](const std::optional<double>& target, const std::optional<double>& measured) -> std::string {
            if (!target.has_value() || !measured.has_value()) return "";
            const double diff = *measured - *target;
            if (std::abs(diff) <= 1.0) return "";
            std::ostringstream oss;
            oss << std::fixed << std::setprecision(1)
                << "Measured loudness (" << *measured << " LUFS) differs from target (" << *target
                << " LUFS) by " << (diff > 0 ? "+" : "") << diff
                << " LU due to true-peak ceiling or short/quiet source dynamics.";
            return oss.str();
        };

        if (!wait_for_finish) {
            auto cancel_flag = std::make_shared<std::atomic<bool>>(false);
            ExportJobRecord rec;
            rec.job_id = job_id;
            rec.output_path = opts.output_path;
            rec.size_label = size_label;
            rec.status = "running";
            rec.stage = "Queued";
            rec.progress = 0.0;
            rec.target_lufs = opts.target_lufs;
            rec.cancel_flag = cancel_flag;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }

            Project proj_snapshot = p;
            ExportOptions bg_opts = opts;
            export_threads_.emplace_back([this, job_id, proj_snapshot = std::move(proj_snapshot), bg_opts = std::move(bg_opts), cancel_flag, build_loudness_note]() mutable {
                bg_opts.cancel_flag = cancel_flag.get();
                bg_opts.on_progress = [this, job_id](double prog, const std::string& stage) {
                    std::lock_guard<std::mutex> elk(exports_mu_);
                    for (auto& e : exports_) {
                        if (e.job_id == job_id) {
                            e.progress = std::clamp(prog, 0.0, 1.0);
                            e.stage = stage;
                            break;
                        }
                    }
                };
                const auto res = export_project(proj_snapshot, gpu_, bg_opts);
                std::lock_guard<std::mutex> elk(exports_mu_);
                for (auto& e : exports_) {
                    if (e.job_id == job_id) {
                        e.encoder = res.video_encoder_used;
                        e.loudness_lufs = res.measured_lufs;
                        e.true_peak_dbtp = res.true_peak_dbtp;
                        e.note = build_loudness_note(e.target_lufs, res.measured_lufs);
                        if (res.cancelled) {
                            e.status = "cancelled";
                            e.stage = "Cancelled";
                            e.error = res.error;
                        } else if (res.ok) {
                            e.status = "done";
                            e.stage = "Done";
                            e.progress = 1.0;
                        } else {
                            e.status = "failed";
                            e.stage = "Failed";
                            e.error = res.error;
                        }
                        break;
                    }
                }
            });

            return json_content({
                {"job_id", job_id},
                {"file", opts.output_path},
                {"size", size_label},
                {"quality", opts.quality},
                {"status", "running"},
                {"progress", 0.0},
                {"note", "Export started in background; poll export_status for progress or cancel."}
            });
        }

        // Synchronous wait:true path: snapshot project, register running job, and release mu_ while exporting
        // so concurrent read-only MCP calls (e.g. export_status / get_workspace_state / get_project) never stall.
        auto cancel_flag = std::make_shared<std::atomic<bool>>(false);
        {
            ExportJobRecord running_rec;
            running_rec.job_id = job_id;
            running_rec.output_path = opts.output_path;
            running_rec.size_label = size_label;
            running_rec.status = "running";
            running_rec.stage = "Exporting";
            running_rec.progress = 0.0;
            running_rec.target_lufs = opts.target_lufs;
            running_rec.cancel_flag = cancel_flag;
            std::lock_guard<std::mutex> elk(exports_mu_);
            exports_.push_back(running_rec);
        }
        Project proj_snapshot = p;
        opts.cancel_flag = cancel_flag.get();
        opts.on_progress = [this, job_id](double prog, const std::string& stage) {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (e.job_id == job_id) {
                    e.progress = std::clamp(prog, 0.0, 1.0);
                    e.stage = stage;
                    break;
                }
            }
        };

        ExportResult res;
        {
            std::unique_lock<std::mutex>* held_lock = active_mu_lock_;
            struct MuUnlockScope {
                std::unique_lock<std::mutex>*& slot;
                std::unique_lock<std::mutex>* ulk;
                MuUnlockScope(std::unique_lock<std::mutex>*& s, std::unique_lock<std::mutex>* u) : slot(s), ulk(u) {
                    if (ulk && ulk->owns_lock()) {
                        slot = nullptr;
                        ulk->unlock();
                    }
                }
                ~MuUnlockScope() {
                    if (ulk) {
                        ulk->lock();
                        slot = ulk;
                    }
                }
            } unlock_scope(active_mu_lock_, held_lock);
            res = export_project(proj_snapshot, gpu_, opts);
        }

        const std::string note_str = build_loudness_note(opts.target_lufs, res.measured_lufs);
        {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (e.job_id == job_id) {
                    e.status = res.cancelled ? "cancelled" : (res.ok ? "done" : "failed");
                    e.stage = res.cancelled ? "Cancelled" : (res.ok ? "Done" : "Failed");
                    e.encoder = res.video_encoder_used;
                    e.error = res.error;
                    e.progress = res.ok ? 1.0 : e.progress;
                    e.loudness_lufs = res.measured_lufs;
                    e.true_peak_dbtp = res.true_peak_dbtp;
                    e.note = note_str;
                    break;
                }
            }
        }

        if (!res.ok) throw ToolError("The export failed: " + res.error);
        nlohmann::json out = {
            {"job_id", job_id},
            {"file", opts.output_path},
            {"size", size_label},
            {"quality", opts.quality},
            {"status", "done"},
            {"encoder", res.video_encoder_used}
        };
        if (res.measured_lufs.has_value()) {
            const double rounded_lu = std::round(*res.measured_lufs * 100.0) / 100.0;
            out["loudness_lufs"] = rounded_lu;
            out["measured_lufs"] = rounded_lu;
        }
        if (res.true_peak_dbtp.has_value()) out["true_peak_dbtp"] = std::round(*res.true_peak_dbtp * 100.0) / 100.0;
        if (!note_str.empty()) out["note"] = note_str;
        return json_content(out);
    }

    // ---- 33. export_status ----
    if (name == "export_status") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (!action.empty() && action != "status" && action != "list" && action != "cancel" &&
            action != "clear_finished" && action != "default_dir" && action != "show_in_folder") {
            throw ToolError("action is status, list, cancel, clear_finished, default_dir or show_in_folder.");
        }
        const std::string filter_id = args.contains("job_id") && args["job_id"].is_string()
            ? trim_str(args["job_id"].get<std::string>()) : "";

        if (action == "default_dir") {
            const std::string def_dir = resolve_export_default_dir_utf8();
            std::error_code ec;
            const bool exists = fs::exists(utf8_to_path(def_dir), ec);
            return json_content({
                {"ok", true},
                {"action", "default_dir"},
                {"path", def_dir},
                {"exists", exists}
            });
        }

        if (action == "show_in_folder") {
            std::string target_path = args.contains("path") && args["path"].is_string()
                ? trim_str(args["path"].get<std::string>()) : "";
            if (target_path.empty()) {
                std::lock_guard<std::mutex> elk(exports_mu_);
                if (!filter_id.empty()) {
                    for (const auto& e : exports_) {
                        if (to_upper(e.job_id) == to_upper(filter_id) && !e.output_path.empty()) {
                            target_path = e.output_path;
                            break;
                        }
                    }
                } else {
                    for (auto it = exports_.rbegin(); it != exports_.rend(); ++it) {
                        if (!it->output_path.empty() && it->status == "done") {
                            target_path = it->output_path;
                            break;
                        }
                    }
                    if (target_path.empty()) {
                        for (auto it = exports_.rbegin(); it != exports_.rend(); ++it) {
                            if (!it->output_path.empty()) {
                                target_path = it->output_path;
                                break;
                            }
                        }
                    }
                }
            }
            if (target_path.empty()) {
                throw ToolError("Provide path or a valid job_id for export_status(action='show_in_folder').");
            }
            std::error_code ec;
            const fs::path fp = utf8_to_path(target_path);
            if (!fs::exists(fp, ec)) {
                throw ToolError("Export file or folder not found: " + target_path);
            }
            const bool is_dir = fs::is_directory(fp, ec);
            const fs::path canon = fs::weakly_canonical(fp, ec);
            const fs::path final_p = ec ? fp : canon;
            const bool dry_run = args.value("dry_run", false);
            const bool open_os = args.value("open_os", false) && !dry_run;
            bool revealed = false;
            if (open_os) revealed = show_export_path_in_os_folder(final_p, is_dir);
            return json_content({
                {"ok", true},
                {"action", "show_in_folder"},
                {"path", path_to_generic_utf8(final_p)},
                {"parent_dir", path_to_generic_utf8(is_dir ? final_p : final_p.parent_path())},
                {"is_dir", is_dir},
                {"exists", true},
                {"revealed", revealed},
                {"dry_run", dry_run}
            });
        }

        const bool do_cancel = args.value("cancel", false) || (action == "cancel");
        const bool do_clear = (action == "clear_finished");
        if (do_cancel || do_clear) not_in_draft();

        auto serialize_job = [](const ExportJobRecord& e) -> nlohmann::json {
            nlohmann::json item = {
                {"job_id", e.job_id},
                {"file", e.output_path},
                {"status", e.status == "failed" ? ("failed: " + e.error) : e.status},
                {"raw_status", e.status},
                {"progress", round3(e.progress)},
                {"stage", e.stage},
                {"size", e.size_label}
            };
            if (!e.encoder.empty()) item["encoder"] = e.encoder;
            if (e.loudness_lufs.has_value()) item["loudness_lufs"] = std::round(*e.loudness_lufs * 100.0) / 100.0;
            if (e.true_peak_dbtp.has_value()) item["true_peak_dbtp"] = std::round(*e.true_peak_dbtp * 100.0) / 100.0;
            if (!e.note.empty()) item["note"] = e.note;
            return item;
        };

        if (do_clear) {
            size_t cleared_count = 0;
            nlohmann::json remaining = nlohmann::json::array();
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                const size_t before = exports_.size();
                exports_.erase(std::remove_if(exports_.begin(), exports_.end(), [](const ExportJobRecord& e) {
                    return e.status != "running" && e.status != "waiting";
                }), exports_.end());
                cleared_count = before - exports_.size();
                for (const auto& e : exports_) remaining.push_back(serialize_job(e));
            }
            return json_content({
                {"action", "clear_finished"},
                {"cleared", cleared_count},
                {"remaining", remaining.size()},
                {"exports", remaining},
                {"jobs", remaining}
            });
        }

        nlohmann::json items = nlohmann::json::array();
        int cancelled_count = 0;
        {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (!filter_id.empty() && to_upper(e.job_id) != to_upper(filter_id)) continue;
                if (do_cancel && (e.status == "running" || e.status == "waiting") && e.cancel_flag) {
                    e.cancel_flag->store(true, std::memory_order_release);
                    e.status = "cancelled";
                    e.stage = "Cancelling";
                    ++cancelled_count;
                }
                items.push_back(serialize_job(e));
            }
        }
        nlohmann::json out = {
            {"action", action.empty() ? (do_cancel ? "cancel" : "status") : action},
            {"count", items.size()},
            {"exports", items},
            {"jobs", items}
        };
        if (do_cancel) out["cancelled_count"] = cancelled_count;
        if (items.empty()) out["note"] = "Nothing exporting, and nothing finished recently.";
        return json_content(out);
    }

    // ---- 38. set_effects ----
    if (name == "set_effects") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        const bool has_visual_effect =
            args.contains("mask") || args.contains("green_screen") || args.contains("portrait_matte") ||
            args.contains("hue_saturation") || args.contains("levels") ||
            args.contains("drop_shadow") || args.contains("blend_mode");
        if (c.kind == ClipKind::Audio && has_visual_effect) {
            throw ToolError("Audio clips do not support visual effects (mask, green_screen, portrait_matte, hue_saturation, levels, drop_shadow); use voice_isolation or set_audio instead.");
        }
        auto is_remove = [](const nlohmann::json& v) {
            return (v.is_boolean() && !v.get<bool>()) || (v.is_object() && v.value("remove", false));
        };
        auto parse_rgba_any = [](const nlohmann::json& v) -> std::optional<RGBA> {
            if (v.is_string()) return parse_hex_color(v);
            if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
                return RGBA{
                    std::clamp(v.value("r", 0.0), 0.0, 1.0),
                    std::clamp(v.value("g", 0.0), 0.0, 1.0),
                    std::clamp(v.value("b", 0.0), 0.0, 1.0),
                    std::clamp(v.value("a", 1.0), 0.0, 1.0)
                };
            }
            return std::nullopt;
        };
        mutate([&](Project& q) {
            if (args.contains("voice_isolation")) {
                const auto& vi = args["voice_isolation"];
                std::vector<std::string> snd_ids;
                if (c.kind == ClipKind::Audio) snd_ids.push_back(cid);
                else if (c.link_id.has_value()) {
                    for (const auto& o : q.clips) if (o.kind == ClipKind::Audio && o.link_id == c.link_id) snd_ids.push_back(o.id);
                }
                for (const auto& sid : snd_ids) {
                    if (auto* sm = q.find_clip_mut(sid)) {
                        if (is_remove(vi)) sm->voice_isolation.reset();
                        else if (vi.is_object()) {
                            VoiceIsolation e = sm->voice_isolation.value_or(VoiceIsolation{});
                            e.on = vi.value("on", true);
                            if (auto a = opt_num(vi, "amount")) e.amount = std::clamp(*a, 0.0, 100.0);
                            sm->voice_isolation = e;
                        }
                    }
                }
            }
            auto* cm = q.find_clip_mut(cid);
            if (!cm) return;

            if (args.contains("drop_shadow") && cm->kind != ClipKind::Audio) {
                const auto& dj = args["drop_shadow"];
                if (is_remove(dj)) cm->drop_shadow.reset();
                else if (dj.is_object()) {
                    DropShadow ds = cm->drop_shadow.value_or(DropShadow{});
                    ds.on = dj.value("on", true);
                    if (dj.contains("color")) {
                        if (auto col = parse_rgba_any(dj["color"])) ds.color = *col;
                    }
                    if (auto v = opt_num(dj, "opacity")) ds.opacity = std::clamp(*v, 0.0, 1.0);
                    if (auto v = opt_num(dj, "blur")) ds.blur = std::clamp(*v, 0.0, 200.0);
                    if (auto vx = opt_num(dj, "offset_x")) ds.offset_x = std::clamp(*vx, -400.0, 400.0);
                    else if (auto vx2 = opt_num(dj, "offsetX")) ds.offset_x = std::clamp(*vx2, -400.0, 400.0);
                    if (auto vy = opt_num(dj, "offset_y")) ds.offset_y = std::clamp(*vy, -400.0, 400.0);
                    else if (auto vy2 = opt_num(dj, "offsetY")) ds.offset_y = std::clamp(*vy2, -400.0, 400.0);
                    else if (auto vd = opt_num(dj, "distance")) ds.offset_y = std::clamp(*vd, -400.0, 400.0);
                    ds.distance = std::hypot(ds.offset_x, ds.offset_y);
                    cm->drop_shadow = ds;
                }
            }

            if (args.contains("blend_mode") && cm->kind != ClipKind::Audio && cm->kind != ClipKind::Transition) {
                const auto& bmj = args["blend_mode"];
                if (bmj.is_null()) {
                    cm->blend_mode.reset();
                } else if (bmj.is_string()) {
                    auto bm = parse_blend_mode_opt(bmj.get<std::string>());
                    if (!bm.has_value()) {
                        throw ToolError("blend_mode must be normal, multiply, screen, add, lighten, darken, overlay or soft_light.");
                    }
                    if (*bm == BlendMode::Normal) cm->blend_mode.reset();
                    else cm->blend_mode = *bm;
                } else {
                    throw ToolError("blend_mode must be a string or null.");
                }
            }

            if (!cm->is_transformable()) return;

            if (args.contains("mask")) {
                const auto& mj = args["mask"];
                if (is_remove(mj)) cm->mask.reset();
                else if (mj.is_object()) {
                    ClipMask m = cm->mask.value_or(ClipMask{});
                    m.on = mj.value("on", true);
                    if (auto v = opt_num(mj, "x")) m.x = std::clamp(*v, -1.0, 2.0);
                    if (auto v = opt_num(mj, "y")) m.y = std::clamp(*v, -1.0, 2.0);
                    if (auto v = opt_num(mj, "width")) m.width = std::clamp(*v, 0.02, 2.0);
                    if (auto v = opt_num(mj, "height")) m.height = std::clamp(*v, 0.02, 2.0);
                    if (auto v = opt_num(mj, "rotation")) m.rotation = std::clamp(*v, -360.0, 360.0);
                    if (auto v = opt_num(mj, "feather")) m.feather = std::clamp(*v, 0.0, 200.0);
                    if (auto v = opt_num(mj, "erode")) m.erode = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(mj, "corners")) m.corners = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(mj, "shadow")) m.shadow = std::clamp(*v, 0.0, 100.0);
                    if (mj.contains("keep_outside") && mj["keep_outside"].is_boolean()) m.keep_outside = mj["keep_outside"].get<bool>();
                    else if (mj.contains("keepOutside") && mj["keepOutside"].is_boolean()) m.keep_outside = mj["keepOutside"].get<bool>();
                    cm->mask = m;
                }
            }
            if (args.contains("green_screen")) {
                const auto& gj = args["green_screen"];
                if (is_remove(gj)) cm->green_screen.reset();
                else if (gj.is_object()) {
                    ChromaKey k = cm->green_screen.value_or(ChromaKey{});
                    apply_chroma_key_v2_json(gj, k);
                    cm->green_screen = k;
                }
            }
            if (args.contains("portrait_matte")) {
                const auto& pj = args["portrait_matte"];
                if (pj.is_null() || (pj.is_string() && to_lower(pj.get<std::string>()) == "none") || is_remove(pj)) {
                    cm->portrait_matte.reset();
                } else if (pj.is_object()) {
                    if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) {
                        throw ToolError("portrait_matte is only supported on video or image clips.");
                    }
                    PortraitMatte pm = cm->portrait_matte.value_or(PortraitMatte{});
                    pm.on = pj.value("on", true);
                    if (pj.contains("mode") && pj["mode"].is_string()) {
                        const std::string m = to_lower(pj["mode"].get<std::string>());
                        if (m != "cutout" && m != "text_behind") {
                            throw ToolError("portrait_matte mode must be 'cutout' or 'text_behind'.");
                        }
                        pm.mode = m;
                    }
                    if (pj.contains("subject_type") || pj.contains("subjectType")) {
                        const auto& stj = pj.contains("subject_type") ? pj["subject_type"] : pj["subjectType"];
                        if (stj.is_null()) {
                            pm.subject_type.reset();
                        } else if (stj.is_string()) {
                            const std::string st = to_lower(trim_str(stj.get<std::string>()));
                            if (st != "person" && st != "object") {
                                throw ToolError("portrait_matte subject_type must be 'person' or 'object'.");
                            }
                            if (st == "person") pm.subject_type.reset();
                            else pm.subject_type = st;
                        }
                    }
                    if (auto v = opt_num(pj, "threshold")) pm.threshold = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(pj, "feather")) pm.feather = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(pj, "erode")) pm.erode = std::clamp(*v, -50.0, 50.0);
                    cm->portrait_matte = pm;
                } else {
                    throw ToolError("portrait_matte must be an object, null, or 'none'.");
                }
            }
            if (args.contains("hue_saturation")) {
                const auto& hj = args["hue_saturation"];
                if (is_remove(hj)) cm->hue_saturation.reset();
                else if (hj.is_object()) {
                    const std::string rng = to_lower(hj.value("range", "master"));
                    static const std::set<std::string> kValidHueRanges = {
                        "master", "reds", "yellows", "greens", "cyans", "blues", "magentas"
                    };
                    if (kValidHueRanges.count(rng) == 0) {
                        throw ToolError("hue_saturation range must be master, reds, yellows, greens, cyans, blues or magentas.");
                    }
                    HueSaturation hs = cm->hue_saturation.value_or(HueSaturation{});
                    hs.on = hj.value("on", true);
                    HueSatShift sh = hs.shifts[rng];
                    if (auto v = opt_num(hj, "hue")) sh.hue = std::clamp(*v, -180.0, 180.0);
                    if (auto v = opt_num(hj, "saturation")) sh.saturation = std::clamp(*v, -100.0, 100.0);
                    if (auto v = opt_num(hj, "lightness")) sh.lightness = std::clamp(*v, -100.0, 100.0);
                    if (sh.is_zero()) hs.shifts.erase(rng); else hs.shifts[rng] = sh;
                    cm->hue_saturation = hs;
                }
            }
            if (args.contains("levels")) {
                const auto& lj = args["levels"];
                if (is_remove(lj)) cm->levels.reset();
                else if (lj.is_object()) {
                    LevelsAdjust lv = cm->levels.value_or(LevelsAdjust{});
                    lv.on = lj.value("on", true);
                    if (auto v = opt_num(lj, "black")) lv.black = std::clamp(*v, 0.0, 254.0);
                    if (auto v = opt_num(lj, "white")) lv.white = std::clamp(*v, 1.0, 255.0);
                    if (lv.white <= lv.black) lv.white = std::min(255.0, lv.black + 1.0);
                    if (auto v = opt_num(lj, "midtones")) lv.set_mid_point(*v);
                    cm->levels = lv;
                }
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 39. set_transform ----
    if (name == "set_transform") {
        const auto& c = find_clip_arg(args, p);
        if (!c.is_transformable()) throw ToolError(c.kind == ClipKind::Text ? "Titles are placed with set_title_style." : "Sound has no picture.");
        const std::string cid = c.id;
        ClipTransform tf = args.value("reset", false) ? ClipTransform{} : c.transform.value_or(ClipTransform{});
        if (auto s = opt_num(args, "scale")) tf.scale = std::clamp(*s, 0.05, 10.0);
        if (auto x = opt_num(args, "x")) tf.x = std::clamp(*x, -5.0, 5.0);
        if (auto y = opt_num(args, "y")) tf.y = std::clamp(*y, -5.0, 5.0);
        if (auto rot = opt_num(args, "rotation")) tf.rotation = std::clamp(*rot, -360.0, 360.0);
        if (auto sx = opt_num(args, "scale_x")) tf.scale_x = std::clamp(*sx, 0.05, 10.0);
        else if (auto sx2 = opt_num(args, "scaleX")) tf.scale_x = std::clamp(*sx2, 0.05, 10.0);
        if (auto sy = opt_num(args, "scale_y")) tf.scale_y = std::clamp(*sy, 0.05, 10.0);
        else if (auto sy2 = opt_num(args, "scaleY")) tf.scale_y = std::clamp(*sy2, 0.05, 10.0);
        if (args.contains("flip_h") && args["flip_h"].is_boolean()) tf.flip_h = args["flip_h"].get<bool>();
        else if (args.contains("flipH") && args["flipH"].is_boolean()) tf.flip_h = args["flipH"].get<bool>();
        if (args.contains("flip_v") && args["flip_v"].is_boolean()) tf.flip_v = args["flip_v"].get<bool>();
        else if (args.contains("flipV") && args["flipV"].is_boolean()) tf.flip_v = args["flipV"].get<bool>();
        std::optional<std::optional<BlendMode>> req_blend;
        if (args.contains("blend_mode")) {
            if (args["blend_mode"].is_null()) {
                req_blend = std::optional<BlendMode>{std::nullopt};
            } else if (args["blend_mode"].is_string()) {
                auto bm = parse_blend_mode_opt(args["blend_mode"].get<std::string>());
                if (!bm.has_value()) throw ToolError("blend_mode must be normal, multiply, screen, add, lighten, darken, overlay or soft_light.");
                req_blend = (*bm == BlendMode::Normal) ? std::optional<BlendMode>{std::nullopt} : std::optional<BlendMode>{*bm};
            } else {
                throw ToolError("blend_mode must be a string or null.");
            }
        }
        if (args.contains("zoom") && args["zoom"].is_string()) {
            const std::string z_raw = args["zoom"].get<std::string>();
            if (z_raw == "off") {
                tf.zoom.reset();
            } else if (z_raw == "in" || z_raw == "out" || z_raw == "in_out" || z_raw == "inOut") {
                const std::string z = normalize_move_mode(z_raw);
                if (!opt_num(args, "scale").has_value() && tf.scale <= 1.01) tf.scale = 2.0;
                ZoomMove zm;
                zm.mode = z;
                const double span = std::clamp(opt_num(args, "zoom_seconds").value_or(std::clamp(c.duration * 0.25, 0.5, 2.0)), 0.05, c.duration);
                const double st = opt_num(args, "zoom_start").value_or(z == "out" ? std::max(0.0, c.duration - span) : 0.0);
                if (z == "in") { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = c.duration; zm.p4 = c.duration; }
                else if (z == "out") { zm.p1 = 0.0; zm.p2 = 0.0; zm.p3 = st; zm.p4 = std::min(c.duration, st + span); }
                else if (auto ze = opt_num(args, "zoom_end"); ze.has_value() && *ze > st + 0.05) {
                    const double en = std::min(c.duration, *ze);
                    const double ramp = std::clamp((en - st) * 0.25, 0.05, std::min(1.0, (en - st) * 0.45));
                    zm.p1 = st; zm.p2 = st + ramp; zm.p3 = std::max(zm.p2, en - ramp); zm.p4 = en;
                }
                else { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = std::max(zm.p2, c.duration - span); zm.p4 = c.duration; }
                zm.smooth = args.value("zoom_smooth", true);
                if (auto zf = opt_num(args, "zoom_from")) zm.from = std::clamp(*zf, 0.05, 10.0);
                tf.zoom = zm;
            } else {
                throw ToolError("zoom is in, inOut, in_out, out or off.");
            }
        }
        if (auto fx = opt_num(args, "focus_x")) tf.x = std::clamp(-(std::clamp(*fx, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);
        if (auto fy = opt_num(args, "focus_y")) tf.y = std::clamp(-(std::clamp(*fy, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);

        auto apply_axis_move = [&](const std::string& axis_key, const std::string& from_key, const std::string& focus_from_key,
                                   const std::string& sec_key, const std::string& start_key, const std::string& smooth_key,
                                   std::optional<AxisMove>& dst) {
            if (!args.contains(axis_key) || !args[axis_key].is_string()) return;
            const std::string mode_raw = args[axis_key].get<std::string>();
            if (mode_raw == "off") {
                dst.reset();
                return;
            }
            if (mode_raw != "in" && mode_raw != "out" && mode_raw != "in_out" && mode_raw != "inOut") {
                throw ToolError(axis_key + " is in, inOut, in_out, out or off.");
            }
            const std::string mode = normalize_move_mode(mode_raw);
            AxisMove am;
            am.mode = mode;
            if (auto f = opt_num(args, from_key)) {
                am.from = std::clamp(*f, -5.0, 5.0);
            } else if (auto ff = opt_num(args, focus_from_key)) {
                am.from = std::clamp(-(std::clamp(*ff, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);
            }
            const double span = std::clamp(opt_num(args, sec_key).value_or(std::clamp(c.duration * 0.25, 0.5, 2.0)), 0.05, c.duration);
            const double st = opt_num(args, start_key).value_or(mode == "out" ? std::max(0.0, c.duration - span) : 0.0);
            if (mode == "in") { am.p1 = st; am.p2 = std::min(c.duration, st + span); am.p3 = c.duration; am.p4 = c.duration; }
            else if (mode == "out") { am.p1 = 0.0; am.p2 = 0.0; am.p3 = st; am.p4 = std::min(c.duration, st + span); }
            else { am.p1 = st; am.p2 = std::min(c.duration, st + span); am.p3 = std::max(am.p2, c.duration - span); am.p4 = c.duration; }
            am.smooth = args.value(smooth_key, true);
            dst = am;
        };
        apply_axis_move("x_move", "x_from", "from_focus_x", "x_seconds", "x_start", "x_smooth", tf.x_move);
        apply_axis_move("y_move", "y_from", "from_focus_y", "y_seconds", "y_start", "y_smooth", tf.y_move);
        tf.fit(c.duration);
        if (!c.mask.has_value() || !c.mask->on) {
            tf.clamp_offsets();
        }

        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) {
                if (tf.is_identity()) cm->transform.reset(); else cm->transform = tf;
                if (req_blend.has_value()) cm->blend_mode = *req_blend;
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 40. set_title_style ----
    if (name == "set_title_style") {
        const std::string ts_action = to_lower(trim_str(args.value("action", "")));
        if (ts_action == "list_fonts") {
            const std::string query_low = to_lower(trim_str(args.value("query", "")));
            const auto all_fonts = list_installed_system_fonts();
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& f : all_fonts) {
                if (!query_low.empty() && to_lower(f).find(query_low) == std::string::npos) continue;
                arr.push_back(f);
            }
            return json_content({
                {"action", "list_fonts"},
                {"query", query_low},
                {"total_installed", all_fonts.size()},
                {"count", arr.size()},
                {"fonts", std::move(arr)}
            });
        }
        if (ts_action == "list_presets") {
            nlohmann::json list = nlohmann::json::array();
            for (const auto& preset : list_title_language_presets()) {
                list.push_back({
                    {"id", preset.id},
                    {"label", preset.label},
                    {"writing_direction", preset.writing_direction},
                    {"sample_text", preset.sample_text},
                    {"font", preset.font_name},
                    {"bold", preset.bold},
                    {"size", preset.size},
                    {"color", rgba_to_hex(preset.color)},
                    {"outline", preset.outline},
                    {"backdrop_on", preset.backdrop_on}
                });
            }
            return json_content({
                {"action", "list_presets"},
                {"count", list.size()},
                {"presets", std::move(list)}
            });
        }
        if (ts_action == "list_animations") {
            nlohmann::json list = nlohmann::json::array();
            for (const auto& preset : list_text_animation_presets()) {
                list.push_back({
                    {"id", preset.id},
                    {"category", preset.category},
                    {"name_en", preset.name_en},
                    {"name_zh", preset.name_zh},
                    {"sample_text", preset.sample_text},
                    {"secondary_sample", preset.secondary_sample},
                    {"default_duration", round3(preset.default_duration)}
                });
            }
            return json_content({
                {"count", list.size()},
                {"categories", {
                    {"entrance", "高级感入场 (Cinematic Entrance)"},
                    {"impact", "制造冲击力 (Impact & Emphasis)"},
                    {"stylish", "时尚律动 (Stylish & Kinetic)"},
                    {"transition", "专业切换 (Dynamic Transition)"}
                }},
                {"animations", std::move(list)}
            });
        }
        const auto& c = find_clip_arg(args, p);
        if (c.kind != ClipKind::Text) throw ToolError("That clip isn't a title.");
        const std::string cid = c.id;
        auto col = args.contains("color") ? parse_hex_color(args["color"]) : std::nullopt;
        auto ocol = args.contains("outline_color") ? parse_hex_color(args["outline_color"]) : std::nullopt;
        auto scol = args.contains("shadow_color") ? parse_hex_color(args["shadow_color"]) : std::nullopt;
        bool has_anim_arg = args.contains("animation");
        std::optional<std::string> next_anim;
        if (has_anim_arg) {
            if (args["animation"].is_null()) {
                next_anim = std::nullopt;
            } else if (args["animation"].is_string()) {
                const std::string a = to_lower(trim_str(args["animation"].get<std::string>()));
                if (!is_known_text_animation(a)) {
                    throw ToolError("Unknown text animation '" + a + "'. Call set_title_style(action='list_animations') to inspect the 12 presets.");
                }
                if (!a.empty() && a != "none") next_anim = a;
            } else {
                throw ToolError("animation must be a string preset id or 'none'.");
            }
        }
        const bool clear_accent = args.contains("animation_accent") &&
            (args["animation_accent"].is_null() || (args["animation_accent"].is_string() && trim_str(args["animation_accent"].get<std::string>()).empty()));
        auto acol = (args.contains("animation_accent") && args["animation_accent"].is_string() && !clear_accent)
            ? parse_hex_color(args["animation_accent"])
            : std::nullopt;
        std::optional<FontVerifyResult> font_verify;
        if (args.contains("font") && args["font"].is_string()) {
            const std::string f = trim_str(args["font"].get<std::string>());
            if (!f.empty() && to_lower(f) != "system") {
                font_verify = verify_system_font(f);
            }
        }
        const TitleLanguagePresetSpec* lang_spec = nullptr;
        bool clear_preset = false;
        if (args.contains("preset")) {
            if (args["preset"].is_null()) {
                clear_preset = true;
            } else if (args["preset"].is_string()) {
                const std::string pid = to_lower(trim_str(args["preset"].get<std::string>()));
                if (pid.empty() || pid == "none") clear_preset = true;
                else {
                    lang_spec = resolve_title_language_preset(pid);
                    if (!lang_spec) {
                        throw ToolError("Unknown title language preset '" + pid + "'. Call set_title_style(action='list_presets') to inspect all 15.");
                    }
                }
            } else {
                throw ToolError("preset must be a string id or 'none'.");
            }
        }
        TextStyle probe_bd_wd;
        apply_title_backdrop_and_direction_args(args, probe_bd_wd);
        mutate([&](Project& q) {
            auto* cm = q.find_clip_mut(cid);
            if (!cm) return;
            if (clear_preset) {
                cm->text.preset.reset();
            } else if (lang_spec) {
                const bool has_explicit_text = args.contains("text") && args["text"].is_string() && !trim_str(args["text"].get<std::string>()).empty();
                apply_title_language_preset_to_style(*lang_spec, cm->text, !has_explicit_text);
            }
            if (args.contains("text") && args["text"].is_string()) cm->text.text = args["text"].get<std::string>();
            if (args.contains("font") && args["font"].is_string()) {
                const std::string f = trim_str(args["font"].get<std::string>());
                if (to_lower(f) == "system") {
                    cm->text.font_name = "";
                } else if (font_verify.has_value() && font_verify->installed && !font_verify->matched_family.empty()) {
                    cm->text.font_name = font_verify->matched_family;
                } else {
                    cm->text.font_name = f;
                }
            }
            if (auto sz = opt_num(args, "size")) cm->text.size = std::clamp(*sz, 12.0, 600.0);
            if (args.contains("bold") && args["bold"].is_boolean()) cm->text.bold = args["bold"].get<bool>();
            if (col) cm->text.color = *col;
            if (auto x = opt_num(args, "x")) cm->text.x = std::clamp(*x, 0.0, 1.0);
            if (auto y = opt_num(args, "y")) cm->text.y = std::clamp(*y, 0.0, 1.0);
            if (args.contains("outline") || ocol.has_value() || args.contains("outline_width")) {
                TextOutline o = cm->text.outline.value_or(TextOutline{});
                o.on = args.value("outline", true);
                if (ocol) o.color = *ocol;
                if (auto ow = opt_num(args, "outline_width")) o.width = std::clamp(*ow, 1.0, 40.0);
                cm->text.outline = o;
            }
            if (args.contains("shadow") || scol.has_value() || args.contains("shadow_opacity") ||
                args.contains("shadow_blur") || args.contains("shadow_distance")) {
                TextShadow s = cm->text.shadow.value_or(TextShadow{});
                s.on = args.value("shadow", true);
                if (scol) s.color = *scol;
                if (auto op = opt_num(args, "shadow_opacity")) s.opacity = std::clamp(*op, 0.0, 1.0);
                if (auto bl = opt_num(args, "shadow_blur")) s.blur = std::clamp(*bl, 0.0, 60.0);
                if (auto di = opt_num(args, "shadow_distance")) s.distance = std::clamp(*di, 0.0, 60.0);
                cm->text.shadow = s;
            }
            if (has_anim_arg) {
                if (next_anim.has_value()) cm->text.animation = *next_anim;
                else cm->text.animation.reset();
            }
            if (args.contains("animation_duration")) {
                if (args["animation_duration"].is_null()) cm->text.animation_duration.reset();
                else if (auto ad = opt_num(args, "animation_duration")) cm->text.animation_duration = std::clamp(*ad, 0.15, 5.0);
            }
            if (args.contains("animation_loop")) {
                if (args["animation_loop"].is_null()) cm->text.animation_loop.reset();
                else if (args["animation_loop"].is_boolean()) cm->text.animation_loop = args["animation_loop"].get<bool>();
            }
            if (clear_accent) {
                cm->text.animation_accent.reset();
            } else if (acol.has_value()) {
                cm->text.animation_accent = *acol;
            }
            if (args.contains("secondary_text")) {
                if (args["secondary_text"].is_null()) {
                    cm->text.secondary_text.reset();
                } else if (args["secondary_text"].is_string()) {
                    const std::string st = trim_str(args["secondary_text"].get<std::string>());
                    if (st.empty()) cm->text.secondary_text.reset();
                    else cm->text.secondary_text = st;
                }
            }
            if (args.contains("font_weight")) {
                if (args["font_weight"].is_null()) cm->text.font_weight.reset();
                else if (auto fw = opt_num(args, "font_weight")) cm->text.font_weight = std::clamp(static_cast<int>(std::lround(*fw)), 100, 900);
            }
            if (args.contains("letter_spacing")) {
                if (args["letter_spacing"].is_null()) cm->text.letter_spacing.reset();
                else if (auto ls = opt_num(args, "letter_spacing")) cm->text.letter_spacing = std::clamp(*ls, -30.0, 160.0);
            }
            apply_title_backdrop_and_direction_args(args, cm->text);
        });
        auto resp = clips_json_by_ids({cid});
        if (font_verify.has_value() && resp.is_array() && !resp.empty() && resp[0].is_object()) {
            resp[0]["font_installed"] = font_verify->installed;
            if (!font_verify->matched_family.empty()) resp[0]["font_matched"] = font_verify->matched_family;
            if (!font_verify->installed && !font_verify->suggestions.empty()) {
                resp[0]["font_suggestions"] = font_verify->suggestions;
            }
        }
        return json_content(resp);
    }

    // ---- 51. get_histogram ----
    if (name == "get_histogram") {
        const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
        const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        uint32_t out_w = 320;
        uint32_t out_h = 180;
        if (aspect >= 1.0) {
            out_w = 320;
            out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 / aspect)) / 2) * 2);
        } else {
            out_h = 320;
            out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 * aspect)) / 2) * 2);
        }
        const auto rgba = render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        const auto bins = compute_histogram_64(rgba.data(), out_w, out_h);

        // compute_histogram_64() is peak-normalized (max bin == 1.0) for UI scope drawing;
        // normalize to a true PMF (sum == 1.0) before computing mean_luma, percentiles, and clipping percentages.
        double bin_sum = 0.0;
        for (size_t i = 0; i < 64; ++i) bin_sum += std::max(0.0, static_cast<double>(bins[i]));

        double cdf = 0.0, mean_luma = 0.0;
        double p5 = 0.0, p50 = 0.0, p95 = 1.0;
        bool got_p5 = false, got_p50 = false, got_p95 = false;
        nlohmann::json bins_j = nlohmann::json::array();
        for (size_t i = 0; i < 64; ++i) {
            const double raw_h = std::max(0.0, static_cast<double>(bins[i]));
            const double prob = (bin_sum > 1e-9) ? (raw_h / bin_sum) : (i == 0 ? 1.0 : 0.0);
            const double center = (static_cast<double>(i) + 0.5) / 64.0;
            bins_j.push_back(std::round(raw_h * 10000.0) / 10000.0);
            mean_luma += prob * center;
            cdf += prob;
            if (!got_p5 && cdf >= 0.05) { p5 = center; got_p5 = true; }
            if (!got_p50 && cdf >= 0.50) { p50 = center; got_p50 = true; }
            if (!got_p95 && cdf >= 0.95) { p95 = center; got_p95 = true; }
        }
        const double clip_black_pct = (bin_sum > 1e-9) ? (std::max(0.0, static_cast<double>(bins[0])) / bin_sum * 100.0) : 100.0;
        const double clip_white_pct = (bin_sum > 1e-9) ? (std::max(0.0, static_cast<double>(bins[63])) / bin_sum * 100.0) : 0.0;
        return json_content({
            {"time", round3(t)},
            {"size", std::to_string(out_w) + "x" + std::to_string(out_h)},
            {"mean_luma", round3(mean_luma)},
            {"p5", round3(p5)},
            {"p50", round3(p50)},
            {"p95", round3(p95)},
            {"clipped_black_pct", std::round(clip_black_pct * 100.0) / 100.0},
            {"clipped_white_pct", std::round(clip_white_pct * 100.0) / 100.0},
            {"bins_64", bins_j}
        });
    }

    // ---- 52. measure_loudness ----
    if (name == "measure_loudness") {
        const bool range_only = args.value("range_only", false);
        const double t_start = (range_only && p.in_point.has_value()) ? std::max(0.0, *p.in_point) : 0.0;
        const double proj_end = p.duration();
        const double t_end = (range_only && p.out_point.has_value()) ? std::min(proj_end, *p.out_point) : proj_end;
        const double span = t_end - t_start;
        if (span <= 0.05) throw ToolError("Timeline audio span is empty.");

        AudioMixerCore mixer;
        mixer.set_project(p);
        std::set<std::string> used_ids;
        for (const auto& c : p.clips) {
            if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                used_ids.insert(*c.asset_id);
            }
        }
        for (const auto& a : p.assets) {
            if (!used_ids.count(a.id)) continue;
            if (!a.has_audio && a.kind != MediaKind::Audio) continue;
            auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 600.0);
            if (!pcm.empty()) mixer.register_pcm_asset(a.id, std::move(pcm));
        }

        const double clamped_span = std::min(span, 600.0);
        const int64_t start_sample = static_cast<int64_t>(std::llround(t_start * AudioMixerCore::kSampleRate));
        const int64_t total_samples = static_cast<int64_t>(std::llround(clamped_span * AudioMixerCore::kSampleRate));
        std::vector<float> buf(static_cast<size_t>(total_samples) * 2, 0.0f);
        constexpr int64_t kChunk = 8192;
        for (int64_t off = 0; off < total_samples; off += kChunk) {
            const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, total_samples - off));
            mixer.render_block(start_sample + off, buf.data() + static_cast<size_t>(off) * 2, n);
        }
        const auto lu = measure_loudness_bs1770(buf.data(), static_cast<size_t>(total_samples));
        return json_content({
            {"valid", lu.valid},
            {"duration_sec", round3(clamped_span)},
            {"integrated_lufs", lu.valid ? nlohmann::json(std::round(lu.lufs * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"true_peak_dbtp", lu.valid ? nlohmann::json(std::round(lu.true_peak_dbtp * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"youtube_target_lufs", -14.0},
            {"broadcast_ebu_r128_lufs", -23.0}
        });
    }

    // ---- 59. get_scopes ----
    if (name == "get_scopes") {
        const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
        const std::string mode = to_lower(trim_str(args.value("mode", "all")));
        if (mode != "all" && mode != "histogram" && mode != "waveform" && mode != "parade") {
            throw ToolError("mode is all, histogram, waveform or parade.");
        }
        const bool include_grids = args.value("include_grids", false);

        const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        uint32_t out_w = 320, out_h = 180;
        if (aspect >= 1.0) {
            out_w = 320;
            out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 / aspect)) / 2) * 2);
        } else {
            out_h = 320;
            out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 * aspect)) / 2) * 2);
        }
        const auto rgba = render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        const auto sc = compute_video_scopes(rgba.data(), out_w, out_h);

        nlohmann::json hist_j = nlohmann::json::array();
        for (float v : sc.histogram_luma) hist_j.push_back(std::round(static_cast<double>(v) * 10000.0) / 10000.0);

        auto zone_j = [](const LumaZoneCast& z) -> nlohmann::json {
            return {
                {"warm_cool", round3(z.warm_cool)},
                {"green_magenta", round3(z.green_magenta)},
                {"pixel_pct", std::round(z.pixel_pct * 100.0) / 100.0}
            };
        };
        nlohmann::json hues_j = nlohmann::json::array();
        for (const auto& hb : sc.hue_distribution_12) {
            hues_j.push_back({{"name", hb.name}, {"pct", std::round(hb.pct * 100.0) / 100.0}});
        }

        nlohmann::json out = {
            {"time", round3(t)},
            {"width", out_w},
            {"height", out_h},
            {"mode", mode},
            {"histogram_64", hist_j},
            {"stats", {
                {"mean_luma", round3(sc.mean_luma)},
                {"mean_r", round3(sc.mean_r)},
                {"mean_g", round3(sc.mean_g)},
                {"mean_b", round3(sc.mean_b)},
                {"p5", round3(sc.p5)},
                {"p50", round3(sc.p50)},
                {"p95", round3(sc.p95)},
                {"clipped_black_pct", std::round(sc.clipped_black_pct * 100.0) / 100.0},
                {"clipped_white_pct", std::round(sc.clipped_white_pct * 100.0) / 100.0},
                {"clipped_r_pct", std::round(sc.clipped_r_pct * 100.0) / 100.0},
                {"clipped_g_pct", std::round(sc.clipped_g_pct * 100.0) / 100.0},
                {"clipped_b_pct", std::round(sc.clipped_b_pct * 100.0) / 100.0},
                {"color_cast", sc.color_cast}
            }},
            {"tonal_casts", {
                {"shadows", zone_j(sc.shadows_cast)},
                {"midtones", zone_j(sc.midtones_cast)},
                {"highlights", zone_j(sc.highlights_cast)}
            }},
            {"neutral_pixel_pct", std::round(sc.neutral_pixel_pct * 100.0) / 100.0},
            {"hue_distribution", hues_j},
            {"summary", sc.summary}
        };
        if (include_grids) {
            out["grids"] = {
                {"cols", VideoScopes::kCols},
                {"rows", VideoScopes::kRows},
                {"waveform_luma_b64", base64_encode(sc.waveform_luma.data(), sc.waveform_luma.size())},
                {"parade_r_b64", base64_encode(sc.parade_r.data(), sc.parade_r.size())},
                {"parade_g_b64", base64_encode(sc.parade_g.data(), sc.parade_g.size())},
                {"parade_b_b64", base64_encode(sc.parade_b.data(), sc.parade_b.size())}
            };
        }
        return json_content(out);
    }

    // ---- 60. import_export_captions ----
    if (name == "import_export_captions") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        const std::string path_str = trim_str(args.value("path", ""));
        if (action != "import" && action != "export") throw ToolError("action is import or export.");
        if (path_str.empty()) throw ToolError("path is required.");

        const fs::path fp = utf8_to_path(path_str);
        std::string fmt = to_lower(trim_str(args.value("format", "")));
        if (fmt.empty()) {
            fmt = (to_lower(fp.extension().string()) == ".vtt") ? "vtt" : "srt";
        }
        if (fmt != "srt" && fmt != "vtt") throw ToolError("format is srt or vtt.");
        const bool apply_fixes = args.value("apply_fixes", true);

        if (action == "import") {
            std::ifstream ifs(fp, std::ios::binary);
            if (!ifs) throw ToolError("Cannot open subtitle file: " + path_str);
            std::ostringstream oss;
            oss << ifs.rdbuf();
            const auto cues = parse_subtitle_text(oss.str());
            const bool replace = args.value("replace", true);

            auto apply_fixes_str = [](const Project& q, std::string txt) {
                if (!q.caption_fixes.has_value() || q.caption_fixes->empty()) return txt;
                std::vector<std::pair<std::string, std::string>> rules(q.caption_fixes->begin(), q.caption_fixes->end());
                std::sort(rules.begin(), rules.end(), [](const auto& a, const auto& b) { return a.first.size() > b.first.size(); });
                for (const auto& [from, to] : rules) {
                    if (from.empty() || from == to) continue;
                    size_t pos = 0;
                    while ((pos = txt.find(from, pos)) != std::string::npos) {
                        txt.replace(pos, from.size(), to);
                        pos += to.size();
                    }
                }
                return txt;
            };

            mutate([&](Project& q) {
                if (!q.captions.has_value()) q.captions = CaptionTrack{};
                q.captions->hidden = false;
                if (replace) q.captions->overrides.clear();
                for (const auto& cue : cues) {
                    const std::string body = apply_fixes ? apply_fixes_str(q, cue.text) : cue.text;
                    q.captions->overrides.push_back({cue.start, body});
                }
                std::sort(q.captions->overrides.begin(), q.captions->overrides.end(),
                          [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; });
            });
            return json_content({
                {"ok", true},
                {"action", "import"},
                {"format", fmt},
                {"path", path_to_generic_utf8(fp)},
                {"cue_count", cues.size()}
            });
        } else {
            not_in_draft();
            std::error_code ec;
            if (fp.has_parent_path()) fs::create_directories(fp.parent_path(), ec);
            const std::string payload = (fmt == "vtt")
                ? serialize_captions_vtt(p, apply_fixes)
                : serialize_captions_srt(p, apply_fixes);
            std::ofstream ofs(fp, std::ios::binary | std::ios::trunc);
            if (!ofs) throw ToolError("Failed to open subtitle output file: " + path_str);
            ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
            ofs.flush();
            if (!ofs) throw ToolError("Failed to write subtitle output file: " + path_str);
            const size_t cue_count = parse_subtitle_text(payload).size();
            return json_content({
                {"ok", true},
                {"action", "export"},
                {"format", fmt},
                {"path", path_to_generic_utf8(fp)},
                {"cue_count", cue_count}
            });
        }
    }

    // ---- 148. manage_delivery_pack ----
    if (name == "manage_delivery_pack") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        if (action == "status") {
            return json_content({
                {"ok", true},
                {"tool", "manage_delivery_pack"},
                {"action", "status"},
                {"capabilities", nlohmann::json::array({
                    "blind_review",
                    "generate_vertical_plaque",
                    "export_dual_versions",
                    "generate_covers",
                    "export_localized_versions"
                })},
                {"plaque_styles", nlohmann::json::array({"xuan_paper", "dark_gold", "minimal_ink"})},
                {"cover_ratios", nlohmann::json::array({"3:4", "4:3", "16:9"})},
                {"project_clips", p.clips.size()},
                {"project_duration_sec", round3(p.duration())},
                {"studio_initialized", studio_mcp_ != nullptr}
            });
        }

        if (action == "blind_review") {
            const std::string title = trim_str(args.value("title", project_title_));
            const int max_chars = std::clamp(args.value("max_chars_per_shot", 28), 8, 120);

            struct ReviewShot {
                std::string id;
                std::string text;
                std::string visual;
            };
            std::vector<ReviewShot> shots;
            std::string source_kind = "shots";

            if (args.contains("shots") && args["shots"].is_array() && !args["shots"].empty()) {
                int idx = 0;
                for (const auto& sj : args["shots"]) {
                    ++idx;
                    if (sj.is_string()) {
                        shots.push_back({"S" + std::to_string(idx), sj.get<std::string>(), ""});
                    } else if (sj.is_object()) {
                        ReviewShot rs;
                        rs.id = trim_str(sj.value("id", sj.value("code", "S" + std::to_string(idx))));
                        rs.text = trim_str(sj.value("narration", sj.value("dialogue", sj.value("text", ""))));
                        rs.visual = trim_str(sj.value("visual", sj.value("prompt", "")));
                        shots.push_back(std::move(rs));
                    }
                }
            } else if (args.contains("text") && args["text"].is_string() && !trim_str(args["text"].get<std::string>()).empty()) {
                source_kind = "text";
                std::istringstream iss(args["text"].get<std::string>());
                std::string line;
                int idx = 0;
                while (std::getline(iss, line)) {
                    const std::string t = trim_str(line);
                    if (t.empty()) continue;
                    ++idx;
                    shots.push_back({"L" + std::to_string(idx), t, ""});
                }
            } else if (studio_mcp_) {
                source_kind = "studio_storyboard";
                const auto sp = studio_mcp_->snapshot_project();
                int idx = 0;
                for (const auto& st : sp.shots) {
                    ++idx;
                    ReviewShot rs;
                    rs.id = !st.code.empty() ? st.code : ("S" + std::to_string(idx));
                    rs.text = trim_str(st.dialogue);
                    rs.visual = trim_str(st.prompt);
                    shots.push_back(std::move(rs));
                }
            } else if (p.captions.has_value() && !p.captions->overrides.empty()) {
                source_kind = "timeline_captions";
                int idx = 0;
                for (const auto& ov : p.captions->overrides) {
                    ++idx;
                    shots.push_back({"C" + std::to_string(idx), trim_str(ov.text), ""});
                }
            }

            static const std::vector<std::string> kRhetoricalPatterns = {
                "你是否曾经", "你有没有想过", "你知道吗", "是不是也", "难道不", "想象一下",
                "你是否也", "你可曾", "have you ever", "did you know", "imagine a world", "what if i told you"
            };
            static const std::vector<std::string> kHollowFillerPatterns = {
                "不仅如此", "总而言之", "众所周知", "毋庸置疑", "在这个快节奏的时代",
                "令人惊叹", "震撼人心", "揭开神秘面纱", "值得我们深思", "带来前所未有的",
                "delve into", "tapestry of", "in today's fast-paced world", "game-changing", "testament to"
            };
            static const std::vector<std::string> kTemplateTransitionPatterns = {
                "接下来让我们", "话不多说", "下面我们来看看", "屏幕前的你", "让我们一起来看看",
                "let's dive in", "without further ado", "stay tuned"
            };

            nlohmann::json findings = nlohmann::json::array();
            int flagged_shots = 0;
            int total_issues = 0;

            for (const auto& s : shots) {
                const std::string low = to_lower(s.text);
                nlohmann::json shot_issues = nlohmann::json::array();

                // 1. Rhetorical question / fake engagement opening
                bool rhetorical_hit = false;
                for (const auto& pat : kRhetoricalPatterns) {
                    if (low.find(to_lower(pat)) != std::string::npos) {
                        shot_issues.push_back({
                            {"rule", "AI_RHETORICAL_QUESTION"},
                            {"severity", "error"},
                            {"matched", pat},
                            {"suggestion", "Rewrite into a direct visual fact or concrete physical action instead of an AI rhetorical question."}
                        });
                        rhetorical_hit = true;
                        break;
                    }
                }
                if (!rhetorical_hit && !s.text.empty()) {
                    const bool ends_q = (s.text.back() == '?') ||
                        (s.text.size() >= 3 && s.text.compare(s.text.size() - 3, 3, "？") == 0);
                    if (ends_q) {
                        shot_issues.push_back({
                            {"rule", "AI_RHETORICAL_QUESTION"},
                            {"severity", "warning"},
                            {"matched", "?"},
                            {"suggestion", "Prefer declarative observational lines over rhetorical questions on opening/body beats."}
                        });
                    }
                }

                // 2. Hollow AI filler
                for (const auto& pat : kHollowFillerPatterns) {
                    if (low.find(to_lower(pat)) != std::string::npos) {
                        shot_issues.push_back({
                            {"rule", "HOLLOW_FILLER_PHRASE"},
                            {"severity", "error"},
                            {"matched", pat},
                            {"suggestion", "Delete abstract filler; replace with a specific object, number, sound, or action."}
                        });
                        break;
                    }
                }

                // 3. Template presenter transitions
                for (const auto& pat : kTemplateTransitionPatterns) {
                    if (low.find(to_lower(pat)) != std::string::npos) {
                        shot_issues.push_back({
                            {"rule", "META_TEMPLATE_TRANSITION"},
                            {"severity", "warning"},
                            {"matched", pat},
                            {"suggestion", "Cut directly into the next visual beat without presenter boilerplate."}
                        });
                        break;
                    }
                }

                // 4. Per-shot caption character budget
                const size_t vis_chars = dp_count_visible_chars(s.text);
                if (vis_chars > static_cast<size_t>(max_chars)) {
                    shot_issues.push_back({
                        {"rule", "CAPTION_TOO_LONG"},
                        {"severity", "warning"},
                        {"chars", vis_chars},
                        {"limit", max_chars},
                        {"suggestion", "Trim or split across two beats so one shot stays crisp and readable."}
                    });
                }

                if (!shot_issues.empty()) {
                    ++flagged_shots;
                    total_issues += static_cast<int>(shot_issues.size());
                    findings.push_back({
                        {"shot_id", s.id},
                        {"text", s.text},
                        {"char_count", vis_chars},
                        {"issues", std::move(shot_issues)}
                    });
                }
            }

            const int total_shots = static_cast<int>(shots.size());
            const int passed_shots = std::max(0, total_shots - flagged_shots);
            const double pass_rate = total_shots > 0
                ? std::round(static_cast<double>(passed_shots) * 1000.0 / static_cast<double>(total_shots)) / 10.0
                : 100.0;
            const std::string verdict = total_shots == 0 ? "EMPTY" : (flagged_shots == 0 ? "PASS" : "REVISE");

            return json_content({
                {"ok", true},
                {"action", "blind_review"},
                {"title", title},
                {"source", source_kind},
                {"max_chars_per_shot", max_chars},
                {"total_shots", total_shots},
                {"passed_shots", passed_shots},
                {"flagged_shots", flagged_shots},
                {"issue_count", total_issues},
                {"pass_rate_pct", pass_rate},
                {"verdict", verdict},
                {"findings", std::move(findings)}
            });
        }

        if (action == "generate_vertical_plaque") {
            const std::string vtext = trim_str(args.value("vertical_text", args.value("title", "全本地卡点")));
            const std::string seal = trim_str(args.value("seal_text", "原创"));
            const std::string sig = trim_str(args.value("signature_text", ""));
            std::string style_id = to_lower(trim_str(args.value("plaque_style", "xuan_paper")));
            if (style_id != "xuan_paper" && style_id != "dark_gold" && style_id != "minimal_ink") {
                throw ToolError("plaque_style must be xuan_paper, dark_gold or minimal_ink.");
            }
            const uint32_t out_w = static_cast<uint32_t>(std::clamp(args.value("width", p.width > 0 ? p.width : 1920), 320, 3840));
            const uint32_t out_h = static_cast<uint32_t>(std::clamp(args.value("height", p.height > 0 ? p.height : 1080), 180, 2160));

            std::vector<uint8_t> canvas(static_cast<size_t>(out_w) * out_h * 4, 0);
            dp_draw_vertical_plaque_onto(canvas, out_w, out_h, vtext.empty() ? "全本地卡点" : vtext, seal, sig, style_id);
            const auto png = encode_rgba_to_png(canvas.data(), out_w, out_h);
            if (png.empty()) throw ToolError("Failed to encode vertical plaque PNG.");

            fs::path out_fp;
            const std::string req_out = trim_str(args.value("output_path", ""));
            if (!req_out.empty()) {
                out_fp = utf8_to_path(req_out);
            } else {
                const fs::path base_dir = !project_file_path_.empty()
                    ? utf8_to_path(project_file_path_).parent_path()
                    : (utf8_to_path(ai_cache_root()) / "Exports");
                out_fp = base_dir / ("vertical_plaque_" + style_id + ".png");
            }
            if (!dp_write_binary_file(out_fp, png.data(), png.size())) {
                throw ToolError("Failed to write vertical plaque PNG: " + path_to_generic_utf8(out_fp));
            }

            const std::string saved_path = path_to_generic_utf8(out_fp);
            std::string placed_asset_id;
            std::string placed_clip_id;
            std::string placed_track;

            const std::string req_track = to_upper(trim_str(args.value("place_on_track", "")));
            if (!req_track.empty()) {
                if (req_track.size() < 2 || req_track[0] != 'V') {
                    throw ToolError("place_on_track must be a video track such as V2.");
                }
                int track_idx = 0;
                try { track_idx = std::stoi(req_track.substr(1)); } catch (...) { track_idx = 0; }
                if (track_idx < 1 || track_idx > 16) throw ToolError("place_on_track index must be V1..V16.");

                const auto probed = probe_media_file(saved_path);
                if (!probed.ok) throw ToolError("Failed to probe generated plaque PNG.");

                mutate([&](Project& q) {
                    while (static_cast<int>(q.video_tracks.size()) < track_idx) {
                        q.video_tracks.push_back(Track::make(TrackKind::Video));
                    }
                    const auto& target_tr = q.video_tracks[static_cast<size_t>(track_idx - 1)];
                    if (target_tr.locked) throw ToolError(req_track + " is locked.");

                    std::string aid;
                    for (const auto& existing : q.assets) {
                        if (existing.path == saved_path) { aid = existing.id; break; }
                    }
                    if (aid.empty()) {
                        MediaAsset a = probed.asset;
                        a.kind = MediaKind::Image;
                        a.width = static_cast<int>(out_w);
                        a.height = static_cast<int>(out_h);
                        aid = a.id;
                        q.assets.push_back(std::move(a));
                    }

                    // Replace any previous plaque clip on the exact target track at t=0
                    q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                        return c.track_id == target_tr.id && c.kind == ClipKind::Image && c.asset_id.value_or("") == aid;
                    }), q.clips.end());

                    Clip nc;
                    nc.id = generate_uuid();
                    nc.track_id = target_tr.id;
                    nc.kind = ClipKind::Image;
                    nc.asset_id = aid;
                    nc.start = 0.0;
                    nc.duration = std::max(3.0, q.duration());
                    nc.source_start = 0.0;
                    nc.speed = 1.0;
                    placed_asset_id = aid;
                    placed_clip_id = nc.id;
                    placed_track = req_track;
                    q.clips.push_back(std::move(nc));
                });
            }

            nlohmann::json resp = {
                {"ok", true},
                {"action", "generate_vertical_plaque"},
                {"path", saved_path},
                {"width", out_w},
                {"height", out_h},
                {"bytes", png.size()},
                {"plaque_style", style_id},
                {"vertical_text", vtext.empty() ? "全本地卡点" : vtext},
                {"seal_text", seal}
            };
            if (!placed_clip_id.empty()) {
                resp["placed"] = true;
                resp["track"] = placed_track;
                resp["asset_id"] = placed_asset_id;
                resp["clip_id"] = placed_clip_id;
            }
            return json_content(resp);
        }

        if (action == "export_dual_versions") {
            not_in_draft();
            if (p.clips.empty()) throw ToolError("The timeline is empty.");

            fs::path out_dir;
            const std::string req_dir = trim_str(args.value("output_dir", ""));
            if (!req_dir.empty()) {
                out_dir = utf8_to_path(req_dir);
            } else if (!project_file_path_.empty()) {
                out_dir = utf8_to_path(project_file_path_).parent_path();
            } else {
                out_dir = utf8_to_path(ai_cache_root()) / "Exports";
            }
            std::error_code ec;
            fs::create_directories(out_dir, ec);

            std::string raw_base = trim_str(args.value("base_name", args.value("title", "")));
            if (raw_base.empty()) {
                raw_base = path_to_utf8(utf8_to_path(project_title_).stem());
            }
            const std::string base_name = dp_sanitize_filename_stem(raw_base, "directcut_delivery");
            const std::string overlay_track_name = to_upper(trim_str(args.value("overlay_track", "V2")));
            const bool save_projects = args.value("save_projects", true);

            // Save editable .room and .dcut project copies first
            std::string room_path_str;
            std::string dcut_path_str;
            if (save_projects) {
                const fs::path room_fp = out_dir / utf8_to_path(base_name + ".room");
                const fs::path dcut_fp = out_dir / utf8_to_path(base_name + ".dcut");
                {
                    SavedDocument doc_room;
                    doc_room.version = 1;
                    doc_room.project = p;
                    save_room_file(path_to_generic_utf8(room_fp), std::move(doc_room));
                    room_path_str = path_to_generic_utf8(room_fp);
                }
                {
                    SavedDocument doc_dcut;
                    const bool embed_studio = (studio_mcp_ && studio_mcp_->has_loaded_studio_content());
                    doc_dcut.version = embed_studio ? 2 : 1;
                    doc_dcut.project = p;
                    if (embed_studio) {
                        doc_dcut.project.studio_project_path.reset();
                        nlohmann::json sj = directstudio::to_json(studio_mcp_->snapshot_project());
                        if (sj.contains("telaConfig") && sj["telaConfig"].is_object()) {
                            sj["telaConfig"].erase("telaExe");
                            sj["telaConfig"].erase("modelsDir");
                            sj["telaConfig"].erase("extraModelDirs");
                        }
                        doc_dcut.extra_fields["studio"] = std::move(sj);
                    }
                    save_room_file(path_to_generic_utf8(dcut_fp), std::move(doc_dcut));
                    dcut_path_str = path_to_generic_utf8(dcut_fp);
                }
            }

            // Prepare ExportOptions shared across clean & signed builds
            ExportOptions base_opts;
            const std::string codec_str = to_lower(args.value("codec", "h264"));
            if (codec_str == "prores4444") base_opts.codec = ExportCodec::ProRes4444;
            else if (codec_str == "prores422hq") base_opts.codec = ExportCodec::ProRes422HQ;
            else if (codec_str == "av1_10bit") base_opts.codec = ExportCodec::Av110;
            else if (codec_str == "av1") base_opts.codec = ExportCodec::Av1;
            else if (codec_str == "hevc10") base_opts.codec = ExportCodec::Hevc10;
            else if (codec_str == "hevc") base_opts.codec = ExportCodec::Hevc;
            else base_opts.codec = ExportCodec::H264;
            const bool is_mov = (base_opts.codec == ExportCodec::ProRes422HQ || base_opts.codec == ExportCodec::ProRes4444);
            base_opts.format = is_mov ? ExportFormat::Mov : ExportFormat::Mp4;
            base_opts.quality = to_lower(args.value("quality", "high")) == "web" ? "web" : "high";
            base_opts.target_lufs = std::clamp(opt_num(args, "loudness").value_or(-14.0), -40.0, -5.0);
            base_opts.include_audio = true;
            const int h_req = std::clamp(args.value("height", p.height > 0 ? p.height : 1080), 144, 4320);
            const int w_calc = static_cast<int>(std::lround(static_cast<double>(h_req) * p.width / std::max(1, p.height)));
            base_opts.width = static_cast<uint32_t>((std::max(16, w_calc) / 2) * 2);
            base_opts.height = static_cast<uint32_t>((h_req / 2) * 2);
            base_opts.fps = p.fps > 1.0 ? p.fps : 24.0;

            const std::string ext = is_mov ? ".mov" : ".mp4";
            ExportOptions opts_clean = base_opts;
            opts_clean.output_path = path_to_generic_utf8(out_dir / utf8_to_path(base_name + "_clean" + ext));
            ExportOptions opts_signed = base_opts;
            opts_signed.output_path = path_to_generic_utf8(out_dir / utf8_to_path(base_name + "_signed" + ext));

            // Clone project into clean (overlay_track hidden) vs signed (overlay_track visible)
            Project proj_clean = p;
            Project proj_signed = p;
            bool overlay_found = false;
            if (overlay_track_name.size() >= 2 && overlay_track_name[0] == 'V') {
                int v_idx = 0;
                try { v_idx = std::stoi(overlay_track_name.substr(1)); } catch (...) { v_idx = 0; }
                if (v_idx >= 1 && v_idx <= static_cast<int>(proj_clean.video_tracks.size())) {
                    overlay_found = true;
                    proj_clean.video_tracks[static_cast<size_t>(v_idx - 1)].hidden = true;
                    proj_signed.video_tracks[static_cast<size_t>(v_idx - 1)].hidden = false;
                }
            }

            ExportResult res_clean;
            ExportResult res_signed;
            {
                std::unique_lock<std::mutex>* held_lock = active_mu_lock_;
                struct MuUnlockScope {
                    std::unique_lock<std::mutex>*& slot;
                    std::unique_lock<std::mutex>* ulk;
                    MuUnlockScope(std::unique_lock<std::mutex>*& s, std::unique_lock<std::mutex>* u) : slot(s), ulk(u) {
                        if (ulk && ulk->owns_lock()) {
                            slot = nullptr;
                            ulk->unlock();
                        }
                    }
                    ~MuUnlockScope() {
                        if (ulk) {
                            ulk->lock();
                            slot = ulk;
                        }
                    }
                } unlock_scope(active_mu_lock_, held_lock);
                res_clean = export_project(proj_clean, gpu_, opts_clean);
                if (res_clean.ok) {
                    res_signed = export_project(proj_signed, gpu_, opts_signed);
                }
            }

            if (!res_clean.ok) throw ToolError("Dual export (clean) failed: " + res_clean.error);
            if (!res_signed.ok) throw ToolError("Dual export (signed) failed: " + res_signed.error);

            auto pack_res = [](const ExportOptions& o, const ExportResult& r) {
                nlohmann::json j = {
                    {"file", o.output_path},
                    {"size", std::to_string(o.width) + "x" + std::to_string(o.height)},
                    {"encoder", r.video_encoder_used},
                    {"status", "done"}
                };
                if (r.measured_lufs.has_value()) j["loudness_lufs"] = std::round(*r.measured_lufs * 100.0) / 100.0;
                if (r.true_peak_dbtp.has_value()) j["true_peak_dbtp"] = std::round(*r.true_peak_dbtp * 100.0) / 100.0;
                return j;
            };

            return json_content({
                {"ok", true},
                {"action", "export_dual_versions"},
                {"base_name", base_name},
                {"overlay_track", overlay_track_name},
                {"overlay_track_found", overlay_found},
                {"clean_path", opts_clean.output_path},
                {"signed_path", opts_signed.output_path},
                {"room_path", room_path_str},
                {"dcut_path", dcut_path_str},
                {"clean", pack_res(opts_clean, res_clean)},
                {"signed", pack_res(opts_signed, res_signed)}
            });
        }

        if (action == "generate_covers") {
            fs::path out_dir;
            const std::string req_dir = trim_str(args.value("output_dir", ""));
            if (!req_dir.empty()) {
                out_dir = utf8_to_path(req_dir);
            } else if (!project_file_path_.empty()) {
                out_dir = utf8_to_path(project_file_path_).parent_path() / "covers";
            } else {
                out_dir = utf8_to_path(ai_cache_root()) / "Exports" / "covers";
            }
            std::error_code ec;
            fs::create_directories(out_dir, ec);

            std::string title = trim_str(args.value("title", ""));
            if (title.empty()) title = path_to_utf8(utf8_to_path(project_title_).stem());
            if (title.empty()) title = "DirectCut 本地原生交付";
            const std::string subtitle = trim_str(args.value("subtitle", "全本地原生渲染 · 帧级卡点交付"));
            std::string vtext = trim_str(args.value("vertical_text", ""));
            if (vtext.empty()) {
                const auto cps = dp_split_utf8_chars(title);
                for (const auto& cp : cps) {
                    if (cp == " " || cp == "\t") continue;
                    vtext += cp;
                    if (dp_count_visible_chars(vtext) >= 6) break;
                }
                if (vtext.empty()) vtext = "全本地卡点";
            }
            const std::string seal = trim_str(args.value("seal_text", "原创"));
            std::string style_id = to_lower(trim_str(args.value("plaque_style", "xuan_paper")));
            if (style_id != "xuan_paper" && style_id != "dark_gold" && style_id != "minimal_ink") {
                style_id = "xuan_paper";
            }

            // Render clean hero frame from active timeline (hide overlay_track / upper overlay tracks so plaque isn't doubled)
            uint32_t hero_w = 1280;
            uint32_t hero_h = 720;
            double hero_t = std::max(0.0, opt_num(args, "hero_time_sec").value_or(0.5));
            std::vector<uint8_t> hero_rgba;
            bool used_timeline = false;
            if (!p.clips.empty()) {
                Project hero_proj = p;
                const std::string ov_track = to_upper(trim_str(args.value("overlay_track", "V2")));
                if (ov_track.size() >= 2 && ov_track[0] == 'V') {
                    int v_idx = 0;
                    try { v_idx = std::stoi(ov_track.substr(1)); } catch (...) { v_idx = 0; }
                    if (v_idx >= 2 && v_idx <= static_cast<int>(hero_proj.video_tracks.size())) {
                        hero_proj.video_tracks[static_cast<size_t>(v_idx - 1)].hidden = true;
                    }
                }
                const double dur = hero_proj.duration();
                if (dur > 0.05) hero_t = std::clamp(hero_t, 0.0, std::max(0.0, dur - 0.04));
                const double aspect = static_cast<double>(std::max(1, hero_proj.width)) / static_cast<double>(std::max(1, hero_proj.height));
                if (aspect >= 1.0) {
                    hero_w = 1280;
                    hero_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(1280.0 / aspect)) / 2) * 2);
                } else {
                    hero_h = 1280;
                    hero_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(1280.0 * aspect)) / 2) * 2);
                }
                hero_rgba = render_project_frame(hero_proj, hero_t, hero_w, hero_h, decoders_, gpu_);
                if (hero_rgba.size() == static_cast<size_t>(hero_w) * hero_h * 4) used_timeline = true;
            }
            if (!used_timeline) {
                hero_w = 1280;
                hero_h = 720;
                hero_rgba.resize(static_cast<size_t>(hero_w) * hero_h * 4);
                for (uint32_t y = 0; y < hero_h; ++y) {
                    const double fy = static_cast<double>(y) / static_cast<double>(hero_h - 1);
                    for (uint32_t x = 0; x < hero_w; ++x) {
                        const double fx = static_cast<double>(x) / static_cast<double>(hero_w - 1);
                        uint8_t* px = hero_rgba.data() + (static_cast<size_t>(y) * hero_w + static_cast<size_t>(x)) * 4;
                        px[0] = static_cast<uint8_t>(24 + 58 * fx + 18 * (1.0 - fy));
                        px[1] = static_cast<uint8_t>(30 + 42 * (1.0 - fx) + 26 * fy);
                        px[2] = static_cast<uint8_t>(48 + 70 * (1.0 - fy));
                        px[3] = 255;
                    }
                }
            }

            std::vector<std::string> ratios;
            if (args.contains("ratios") && args["ratios"].is_array() && !args["ratios"].empty()) {
                for (const auto& rj : args["ratios"]) {
                    if (rj.is_string()) {
                        const std::string rs = trim_str(rj.get<std::string>());
                        if (rs == "3:4" || rs == "4:3" || rs == "16:9") ratios.push_back(rs);
                    }
                }
            }
            if (ratios.empty()) ratios = {"3:4", "4:3", "16:9"};

            const std::string font_sans = dp_pick_installed_font(
                {"Microsoft YaHei", "Noto Sans SC", "PingFang SC", "SimHei"}, "Microsoft YaHei");

            nlohmann::json covers_arr = nlohmann::json::array();
            std::unordered_map<std::string, std::string> cover_by_ratio;

            for (const auto& ratio : ratios) {
                uint32_t cw = 1600, ch = 900;
                std::string fname = "cover_16x9.png";
                if (ratio == "3:4") { cw = 1080; ch = 1440; fname = "cover_3x4.png"; }
                else if (ratio == "4:3") { cw = 1440; ch = 1080; fname = "cover_4x3.png"; }

                auto canvas = dp_resize_cover_crop_rgba(hero_rgba.data(), hero_w, hero_h, cw, ch);

                // Bottom soft dark scrim for crisp cover typography readability
                const uint32_t scrim_y0 = static_cast<uint32_t>(ch * 0.56);
                for (uint32_t y = scrim_y0; y < ch; ++y) {
                    const float t = static_cast<float>(y - scrim_y0) / static_cast<float>(std::max<uint32_t>(1, ch - scrim_y0));
                    const uint8_t a = static_cast<uint8_t>(std::clamp(std::lround(t * t * 212.0f), 0L, 220L));
                    for (uint32_t x = 0; x < cw; ++x) {
                        dp_blend_pixel(canvas.data() + (static_cast<size_t>(y) * cw + static_cast<size_t>(x)) * 4, 8, 10, 14, a);
                    }
                }

                // Vertical traditional Chinese title plaque on top-right
                dp_draw_vertical_plaque_onto(canvas, cw, ch, vtext, seal, "", style_id);

                // Main title & subtitle at bottom center-safe area
                {
                    TextStyle ts;
                    ts.text = title;
                    ts.font_name = font_sans;
                    ts.bold = true;
                    ts.size = (ratio == "3:4") ? 76.0 : 84.0;
                    ts.color = RGBA::white();
                    ts.x = 0.50;
                    ts.y = (ratio == "3:4") ? 0.81 : 0.80;
                    ts.outline = TextOutline{true, RGBA{0.05, 0.05, 0.06, 0.92}, 5.0};
                    ts.shadow = TextShadow{true, RGBA::black(), 0.78, 16.0, 6.0};
                    const auto layer = render_text_layer_rgba(ts, cw, ch);
                    if (layer.size() == static_cast<size_t>(cw) * ch * 4) {
                        dp_blit_rgba_over(canvas, cw, ch, layer, cw, ch, 0, 0);
                    }
                }
                if (!subtitle.empty()) {
                    TextStyle ss;
                    ss.text = subtitle;
                    ss.font_name = font_sans;
                    ss.bold = false;
                    ss.size = (ratio == "3:4") ? 36.0 : 40.0;
                    ss.color = RGBA{0.96, 0.88, 0.68, 0.96};
                    ss.x = 0.50;
                    ss.y = (ratio == "3:4") ? 0.89 : 0.895;
                    ss.background = TextBackground{true, RGBA{0.06, 0.06, 0.08, 1.0}, 0.62, 24.0, 10.0, 14.0};
                    const auto layer = render_text_layer_rgba(ss, cw, ch);
                    if (layer.size() == static_cast<size_t>(cw) * ch * 4) {
                        dp_blit_rgba_over(canvas, cw, ch, layer, cw, ch, 0, 0);
                    }
                }

                const auto png = encode_rgba_to_png(canvas.data(), cw, ch);
                if (png.empty()) throw ToolError("Failed to encode cover PNG for ratio " + ratio);
                const fs::path fp = out_dir / fname;
                if (!dp_write_binary_file(fp, png.data(), png.size())) {
                    throw ToolError("Failed to write cover PNG: " + path_to_generic_utf8(fp));
                }
                const std::string saved_p = path_to_generic_utf8(fp);
                cover_by_ratio[ratio] = saved_p;
                covers_arr.push_back({
                    {"ratio", ratio},
                    {"width", cw},
                    {"height", ch},
                    {"bytes", png.size()},
                    {"path", saved_p}
                });
            }

            std::vector<std::string> tags;
            if (args.contains("tags") && args["tags"].is_array()) {
                for (const auto& tj : args["tags"]) {
                    if (tj.is_string() && !trim_str(tj.get<std::string>()).empty()) {
                        tags.push_back(trim_str(tj.get<std::string>()));
                    }
                }
            }
            if (tags.empty()) tags = {"AI视频", "本地工作流", "DirectCut"};

            const std::string c34 = cover_by_ratio.count("3:4") ? cover_by_ratio["3:4"] : "";
            const std::string c43 = cover_by_ratio.count("4:3") ? cover_by_ratio["4:3"] : "";
            const std::string c169 = cover_by_ratio.count("16:9") ? cover_by_ratio["16:9"] : "";

            nlohmann::json drafts = {
                {"title", title},
                {"subtitle", subtitle},
                {"tags", tags},
                {"platforms", {
                    {"douyin", {
                        {"preferred_cover_ratio", "3:4"},
                        {"cover_path", c34},
                        {"alt_cover_path", c43},
                        {"title", title},
                        {"caption", title + " — " + subtitle}
                    }},
                    {"xiaohongshu", {
                        {"preferred_cover_ratio", "3:4"},
                        {"cover_path", c34},
                        {"title", title},
                        {"caption", title + "\n" + subtitle}
                    }},
                    {"bilibili", {
                        {"preferred_cover_ratio", "16:9"},
                        {"cover_path", c169},
                        {"alt_cover_path", c43},
                        {"title", title},
                        {"caption", subtitle}
                    }},
                    {"x_twitter", {
                        {"preferred_cover_ratio", "16:9"},
                        {"cover_path", c169},
                        {"text", title + " | " + subtitle}
                    }}
                }}
            };

            const fs::path drafts_fp = out_dir / "platform_publish_drafts.json";
            const std::string drafts_str = drafts.dump(2);
            if (!dp_write_binary_file(drafts_fp, drafts_str.data(), drafts_str.size())) {
                throw ToolError("Failed to write platform_publish_drafts.json");
            }

            return json_content({
                {"ok", true},
                {"action", "generate_covers"},
                {"output_dir", path_to_generic_utf8(out_dir)},
                {"hero_time_sec", round3(hero_t)},
                {"used_timeline_frame", used_timeline},
                {"cover_count", covers_arr.size()},
                {"covers", std::move(covers_arr)},
                {"publish_drafts_path", path_to_generic_utf8(drafts_fp)}
            });
        }

        if (action == "export_localized_versions") {
            if (!studio_mcp_) throw ToolError("export_localized_versions requires an initialized Studio project");
            const bool dry_run = args.value("dryRun", args.value("dry_run", false));
            nlohmann::json locales = args.contains("locales") && args["locales"].is_array()
                ? args["locales"]
                : nlohmann::json::array({"zh-CN", "en-US", "ja-JP", "ko-KR", "es-ES"});
            fs::path out_dir = utf8_to_path(trim_str(args.value("outputDir", args.value("output_dir", "localized_deliver"))));
            std::error_code ec;
            fs::create_directories(out_dir, ec);
            nlohmann::json files = nlohmann::json::array();
            for (const auto& locale_json : locales) {
                if (!locale_json.is_string()) continue;
                const std::string locale = locale_json.get<std::string>();
                std::string safe = locale;
                for (char& c : safe) if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_') c = '_';
                const fs::path out_path = out_dir / ("localized_" + safe + ".mp4");
                nlohmann::json entry = {{"locale", locale}, {"outputPath", path_to_generic_utf8(out_path)}, {"dryRun", dry_run}};
                if (!dry_run) {
                    const auto stitched = studio_mcp_->call_tool("stitch_rough_cut", {
                        {"locale", locale},
                        {"outPath", path_to_generic_utf8(out_path)},
                        {"subtitles", true}
                    });
                    if (stitched.value("isError", true)) return stitched;
                }
                fs::path srt_path = out_path;
                srt_path.replace_extension(".srt");
                entry["srtPath"] = path_to_generic_utf8(srt_path);
                files.push_back(std::move(entry));
            }
            const fs::path manifest_path = out_dir / "localized_manifest.json";
            const nlohmann::json manifest = {{"ok", true}, {"dryRun", dry_run}, {"files", files}};
            std::ofstream ofs(manifest_path, std::ios::binary | std::ios::trunc);
            ofs << manifest.dump(2);
            return json_content({{"ok", true}, {"dryRun", dry_run}, {"files", files}, {"manifestPath", path_to_generic_utf8(manifest_path)}});
        }

        throw ToolError("manage_delivery_pack action must be status, blind_review, generate_vertical_plaque, export_dual_versions, generate_covers, or export_localized_versions.");
    }

    return std::nullopt;
}

} // namespace directcut
