// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/types.hpp"
#include "text_raster_fast.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

namespace directcut::fast_text {

inline std::string make_sprite_style_key(const TextStyle& style) {
    std::ostringstream oss;
    oss << static_cast<int>(std::lround(style.color.r * 255)) << ','
        << static_cast<int>(std::lround(style.color.g * 255)) << ','
        << static_cast<int>(std::lround(style.color.b * 255)) << ','
        << static_cast<int>(std::lround(style.color.a * 255));
    if (style.outline.has_value() && style.outline->on && style.outline->width > 0.05) {
        oss << "|O:" << static_cast<int>(std::lround(style.outline->width * 10.0)) << ':'
            << static_cast<int>(std::lround(style.outline->color.r * 255)) << ','
            << static_cast<int>(std::lround(style.outline->color.g * 255)) << ','
            << static_cast<int>(std::lround(style.outline->color.b * 255)) << ','
            << static_cast<int>(std::lround(style.outline->color.a * 255));
    }
    if (style.shadow.has_value() && style.shadow->on && style.shadow->opacity > 0.01) {
        oss << "|S:" << static_cast<int>(std::lround(style.shadow->distance * 10.0)) << ','
            << static_cast<int>(std::lround(style.shadow->blur * 10.0)) << ','
            << static_cast<int>(std::lround(style.shadow->opacity * 100.0)) << ':'
            << static_cast<int>(std::lround(style.shadow->color.r * 255)) << ','
            << static_cast<int>(std::lround(style.shadow->color.g * 255)) << ','
            << static_cast<int>(std::lround(style.shadow->color.b * 255)) << ','
            << static_cast<int>(std::lround(style.shadow->color.a * 255));
    }
    return oss.str();
}

struct KaraokeSweepTile {
    std::string key;
    DirtyRect dirty{};
    uint32_t tile_w = 0, tile_h = 0;
    float hit_l = 0.0f, hit_t = 0.0f, hit_w = 0.0f, hit_h = 0.0f;
    bool has_hit = false;
    std::vector<uint8_t> normal_pbgra;
    std::vector<uint8_t> swept_pbgra;
};

inline std::string make_karaoke_sweep_cache_key(
    const TextStyle& style,
    uint32_t out_w,
    uint32_t out_h,
    int highlight_word_idx,
    const RGBA& hl_color,
    double hl_scale,
    bool pill_bg,
    const RGBA& pill_color,
    double pill_radius,
    bool has_bi,
    double bi_scale
) {
    std::ostringstream sk;
    sk << style.text << '|' << style.font_name << '|' << (style.bold ? 1 : 0) << '|' << style.font_weight.value_or(0)
       << '|' << static_cast<int>(std::lround(style.size * 10.0)) << '|' << static_cast<int>(std::lround(style.x * 1000.0))
       << '|' << static_cast<int>(std::lround(style.y * 1000.0)) << '|' << out_w << 'x' << out_h
       << '|' << make_sprite_style_key(style)
       << "|HL:" << highlight_word_idx << ':' << static_cast<int>(std::lround(hl_scale * 100.0))
       << ':' << static_cast<int>(std::lround(hl_color.r * 255)) << ',' << static_cast<int>(std::lround(hl_color.g * 255))
       << ',' << static_cast<int>(std::lround(hl_color.b * 255)) << ',' << static_cast<int>(std::lround(hl_color.a * 255))
       << "|P:" << (pill_bg ? 1 : 0) << ':' << static_cast<int>(std::lround(pill_radius)) << ':'
       << static_cast<int>(std::lround(pill_color.r * 255)) << ',' << static_cast<int>(std::lround(pill_color.g * 255))
       << ',' << static_cast<int>(std::lround(pill_color.b * 255)) << ',' << static_cast<int>(std::lround(pill_color.a * 255))
       << "|B:" << (has_bi ? 1 : 0) << ':' << static_cast<int>(std::lround(bi_scale * 100.0))
       << "|LS:" << static_cast<int>(std::lround(style.letter_spacing.value_or(0.0) * 10.0));
    return sk.str();
}

inline std::shared_ptr<std::vector<uint8_t>> materialize_karaoke_sweep_entry(
    const KaraokeSweepTile& ce,
    double sweep_frac,
    uint32_t out_w,
    uint32_t out_h,
    bool full_canvas_dirty
) {
    const auto pool_dirty = full_canvas_dirty ? DirtyRect{0, 0, out_w, out_h} : ce.dirty;
    auto rgba_ptr = TextCanvasBufferPool::shared().acquire(out_w, out_h, pool_dirty);
    if (ce.has_hit && !ce.swept_pbgra.empty() && sweep_frac > 0.005) {
        const uint32_t cx0 = static_cast<uint32_t>(std::max(0.0f, std::floor(ce.hit_l - 3.0f)));
        const uint32_t cy0 = static_cast<uint32_t>(std::max(0.0f, std::floor(ce.hit_t - 6.0f)));
        const uint32_t cx1 = static_cast<uint32_t>(std::clamp(std::ceil(ce.hit_l + ce.hit_w * static_cast<float>(sweep_frac)), 0.0f, static_cast<float>(ce.tile_w)));
        const uint32_t cy1 = static_cast<uint32_t>(std::clamp(std::ceil(ce.hit_t + ce.hit_h + 6.0f), 0.0f, static_cast<float>(ce.tile_h)));
        composite_karaoke_sweep_tiles_to_rgba(
            ce.normal_pbgra.data(), ce.swept_pbgra.data(), ce.tile_w, ce.tile_h,
            ce.dirty.x0, ce.dirty.y0, cx0, cy0, cx1, cy1, rgba_ptr->data(), out_w, out_h);
    } else {
        pbgra_tile_to_straight_rgba(
            ce.normal_pbgra.data(), static_cast<ptrdiff_t>(ce.tile_w) * 4, ce.tile_w, ce.tile_h,
            rgba_ptr->data(), out_w, out_h, ce.dirty.x0, ce.dirty.y0);
    }
    return rgba_ptr;
}

inline bool anim_supports_base_sprite_fastpath(const std::string& anim) {
    return anim == "mask_reveal" || anim == "blur_reveal" || anim == "bounce_drop" ||
           anim == "rapid_zoom" || anim == "width_morph" || anim == "cross_slide";
}

inline bool anim_supports_char_sprite_fastpath(const std::string& anim) {
    return anim == "char_stagger" || anim == "tracking_expand" || anim == "wave_motion";
}

struct AnimCharPos {
    float char_cx = 0.0f;
    float char_cy = 0.0f;
    int visible_idx = 0;
};

/// Composites whole-title pre-rendered SpriteTile directly into pooled RGBA8 (0 GDI+ calls per frame!).
inline std::shared_ptr<std::vector<uint8_t>> render_base_sprite_anim_frame(
    const std::string& anim,
    const SpriteTile& sp,
    float bx,
    float by,
    float bw,
    float bh,
    float fitted_em,
    bool has_secondary,
    double p,
    const DirtyRect& dirty,
    uint32_t out_w,
    uint32_t out_h,
    bool full_canvas_dirty
) {
    const auto pool_dirty = full_canvas_dirty ? DirtyRect{0, 0, out_w, out_h} : dirty;
    auto rgba_ptr = TextCanvasBufferPool::shared().acquire(out_w, out_h, pool_dirty);
    const float bcx = bx + bw * 0.5f;
    const float bcy = by + bh * 0.5f;
    int post_blur_radius = 0;

    if (anim == "mask_reveal") {
        const double e = ease_out_cubic(p);
        const float clip_pad = std::max(12.0f, fitted_em * 0.35f);
        const DirtyRect clip = make_clamped_dirty_rect(bx, by, bx + bw, by + bh, out_w, out_h, clip_pad);
        const float dy = static_cast<float>((1.0 - e) * (bh * 0.92f + fitted_em * 0.28f));
        blit_sprite_translated_to_rgba(sp, 0.0f, dy, 0.18 + 0.82 * e, &clip, rgba_ptr->data(), out_w, out_h);
    } else if (anim == "blur_reveal") {
        const double e = ease_out_cubic(p);
        const float sc = static_cast<float>(1.0 + (1.0 - e) * 0.14);
        blit_sprite_affine_to_rgba(sp, bcx, bcy, 0.0f, 0.0f, sc, sc, 0.0f, 0.28 + 0.72 * ease_out_quad(p), rgba_ptr->data(), out_w, out_h);
        post_blur_radius = static_cast<int>(std::lround((1.0 - e) * std::clamp(fitted_em * 0.26, 5.0, 26.0)));
    } else if (anim == "bounce_drop") {
        const double eb = ease_out_bounce(p);
        const float drop_dist = std::max(fitted_em * 1.4f, static_cast<float>(out_h) * 0.28f);
        const float dy = -static_cast<float>(1.0 - eb) * drop_dist;
        const double squash_pulse = std::exp(-std::pow((p - 0.38) * 14.0, 2.0));
        const float sy = static_cast<float>(1.0 - 0.10 * squash_pulse);
        const float sx = static_cast<float>(1.0 + 0.08 * squash_pulse);
        blit_sprite_affine_to_rgba(sp, bcx, bcy, 0.0f, dy, sx, sy, 0.0f, std::clamp(p * 4.5, 0.25, 1.0), rgba_ptr->data(), out_w, out_h);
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
        blit_sprite_affine_to_rgba(sp, bcx, bcy, 0.0f, 0.0f, sc, sc, 0.0f, alpha_mul, rgba_ptr->data(), out_w, out_h);
    } else if (anim == "width_morph") {
        const double e = ease_out_back(p);
        const float sx = static_cast<float>(0.24 + 0.76 * e);
        const float sy = static_cast<float>(std::clamp(1.62 - 0.62 * e, 0.72, 1.65));
        blit_sprite_affine_to_rgba(sp, bcx, bcy, 0.0f, 0.0f, sx, sy, 0.0f, 0.25 + 0.75 * ease_out_quad(p), rgba_ptr->data(), out_w, out_h);
    } else if (anim == "cross_slide") {
        const float slide_dist = std::max(fitted_em * 2.2f, bw * 0.65f);
        if (has_secondary) {
            if (p < 0.5) {
                const double t1 = ease_in_cubic(p / 0.5);
                blit_sprite_translated_to_rgba(sp, -static_cast<float>(t1) * slide_dist, 0.0f, 1.0 - t1, nullptr, rgba_ptr->data(), out_w, out_h);
            } else {
                const double t2 = ease_out_quint((p - 0.5) / 0.5);
                blit_sprite_translated_to_rgba(sp, static_cast<float>(1.0 - t2) * slide_dist, 0.0f, t2, nullptr, rgba_ptr->data(), out_w, out_h);
            }
        } else {
            const double e = ease_out_quint(p);
            const float offset = static_cast<float>(1.0 - e) * slide_dist;
            if (offset > 1.0f) {
                blit_sprite_translated_to_rgba(sp, -offset, 0.0f, 0.42 * (1.0 - e) + 0.25 * e, nullptr, rgba_ptr->data(), out_w, out_h);
            }
            blit_sprite_translated_to_rgba(sp, offset, 0.0f, 0.25 + 0.75 * e, nullptr, rgba_ptr->data(), out_w, out_h);
        }
    }

    if (post_blur_radius > 0) {
        const int pad = post_blur_radius + 8;
        apply_separable_box_blur_roi_rgba(
            *rgba_ptr, out_w, out_h,
            static_cast<int>(std::floor(bx)) - pad * 2,
            static_cast<int>(std::floor(by)) - pad * 2,
            static_cast<int>(std::ceil(bx + bw)) + pad * 2,
            static_cast<int>(std::ceil(by + bh)) + pad * 2,
            post_blur_radius
        );
    }
    return rgba_ptr;
}

/// Composites per-character pre-rendered SpriteTiles directly into pooled RGBA8 (eliminates ~175 GDI+ calls/frame!).
inline std::shared_ptr<std::vector<uint8_t>> render_char_sprites_anim_frame(
    const std::string& anim,
    const std::vector<SpriteTile>& char_sprites,
    const std::vector<AnimCharPos>& char_pos,
    int total_visible_chars,
    float bw,
    float fitted_em,
    bool anim_loop,
    double p,
    const DirtyRect& dirty,
    uint32_t out_w,
    uint32_t out_h,
    bool full_canvas_dirty
) {
    const auto pool_dirty = full_canvas_dirty ? DirtyRect{0, 0, out_w, out_h} : dirty;
    auto rgba_ptr = TextCanvasBufferPool::shared().acquire(out_w, out_h, pool_dirty);
    const size_t cnt = std::min(char_sprites.size(), char_pos.size());
    const int n = std::max(1, total_visible_chars);

    if (anim == "char_stagger") {
        for (size_t i = 0; i < cnt; ++i) {
            const double start_t = (static_cast<double>(char_pos[i].visible_idx) / static_cast<double>(n)) * 0.56;
            const double local_p = std::clamp((p - start_t) / 0.44, 0.0, 1.0);
            if (local_p <= 0.005) continue;
            const double ce = ease_out_cubic(local_p);
            const float c_sc = static_cast<float>(0.80 + 0.20 * ce);
            const float c_dy = static_cast<float>((1.0 - ce) * fitted_em * 0.45);
            blit_sprite_affine_to_rgba(
                char_sprites[i], char_pos[i].char_cx, char_pos[i].char_cy,
                0.0f, c_dy, c_sc, c_sc, 0.0f, ce, rgba_ptr->data(), out_w, out_h);
        }
    } else if (anim == "tracking_expand") {
        const double e = ease_out_quint(p);
        const float extra_gap = static_cast<float>((1.0 - e) * fitted_em * 0.36);
        const float max_half_w = static_cast<float>(out_w) * 0.46f;
        const float orig_half_w = std::max(1.0f, bw * 0.5f);
        const float spread_scale = std::min(1.0f, max_half_w / std::max(1.0f, orig_half_w + extra_gap * std::max<float>(1.0f, static_cast<float>(cnt) * 0.5f)));
        const float mid_idx = (static_cast<float>(n) - 1.0f) * 0.5f;
        const double am = 0.25 + 0.75 * ease_out_quad(p);
        for (size_t i = 0; i < cnt; ++i) {
            const float ox = (static_cast<float>(char_pos[i].visible_idx) - mid_idx) * extra_gap * spread_scale;
            blit_sprite_translated_to_rgba(char_sprites[i], ox, 0.0f, am, nullptr, rgba_ptr->data(), out_w, out_h);
        }
    } else if (anim == "wave_motion") {
        constexpr double kTwoPi = 6.283185307179586;
        const double env = anim_loop ? 1.0 : std::sin(p * 3.141592653589793);
        const float amp = fitted_em * 0.26f * static_cast<float>(env);
        const double am = anim_loop ? 1.0 : std::clamp(p * 5.0 + 0.2, 0.25, 1.0);
        for (size_t i = 0; i < cnt; ++i) {
            const double phase = p * kTwoPi * (anim_loop ? 1.0 : 1.5) - static_cast<double>(char_pos[i].visible_idx) * 0.62;
            const float c_dy = static_cast<float>(std::sin(phase)) * amp;
            const float rot = static_cast<float>(std::cos(phase) * 7.5 * env);
            blit_sprite_affine_to_rgba(
                char_sprites[i], char_pos[i].char_cx, char_pos[i].char_cy,
                0.0f, c_dy, 1.0f, 1.0f, rot, am, rgba_ptr->data(), out_w, out_h);
        }
    }
    return rgba_ptr;
}

} // namespace directcut::fast_text
