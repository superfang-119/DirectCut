// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace directcut::fast_text {

struct DirtyRect {
    uint32_t x0 = 0;
    uint32_t y0 = 0;
    uint32_t x1 = 0; // exclusive
    uint32_t y1 = 0; // exclusive

    uint32_t width() const { return (x1 > x0) ? (x1 - x0) : 0u; }
    uint32_t height() const { return (y1 > y0) ? (y1 - y0) : 0u; }
    bool empty() const { return x1 <= x0 || y1 <= y0; }
};

inline DirtyRect make_clamped_dirty_rect(
    float fx0,
    float fy0,
    float fx1,
    float fy1,
    uint32_t canvas_w,
    uint32_t canvas_h,
    float pad = 12.0f
) {
    if (canvas_w == 0 || canvas_h == 0) return {};
    const int x0 = std::clamp(static_cast<int>(std::floor(fx0 - pad)), 0, static_cast<int>(canvas_w));
    const int y0 = std::clamp(static_cast<int>(std::floor(fy0 - pad)), 0, static_cast<int>(canvas_h));
    const int x1 = std::clamp(static_cast<int>(std::ceil(fx1 + pad)), x0, static_cast<int>(canvas_w));
    const int y1 = std::clamp(static_cast<int>(std::ceil(fy1 + pad)), y0, static_cast<int>(canvas_h));
    return DirtyRect{
        static_cast<uint32_t>(x0),
        static_cast<uint32_t>(y0),
        static_cast<uint32_t>(x1),
        static_cast<uint32_t>(y1)
    };
}

/// Exact bit-identical 64KB lookup table for (c * 255 + a/2) / a unpremultiplication.
inline const std::array<std::array<uint8_t, 256>, 256>& unpremul_lut() {
    static const auto lut = []() {
        std::array<std::array<uint8_t, 256>, 256> t{};
        for (uint32_t a = 1; a < 255; ++a) {
            const uint32_t half = a / 2u;
            for (uint32_t c = 0; c < 256; ++c) {
                t[a][c] = static_cast<uint8_t>(std::min<uint32_t>(255u, (c * 255u + half) / a));
            }
        }
        for (uint32_t c = 0; c < 256; ++c) t[255][c] = static_cast<uint8_t>(c);
        return t;
    }();
    return lut;
}

/// Converts a tight 32bpp PBGRA source tile (roi_w x roi_h) into a pre-zeroed full canvas at (dst_x0, dst_y0).
/// Skips transparent 32-bit pixels in 1 branch and uses bit-exact 64KB unpremul LUT (zero integer divides).
inline void pbgra_tile_to_straight_rgba(
    const uint8_t* src_pbgra,
    ptrdiff_t src_stride,
    uint32_t tile_w,
    uint32_t tile_h,
    uint8_t* dst_canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t dst_x0,
    uint32_t dst_y0
) {
    if (!src_pbgra || !dst_canvas || tile_w == 0 || tile_h == 0) return;
    if (dst_x0 >= canvas_w || dst_y0 >= canvas_h) return;
    const uint32_t copy_w = std::min(tile_w, canvas_w - dst_x0);
    const uint32_t copy_h = std::min(tile_h, canvas_h - dst_y0);
    const auto& lut = unpremul_lut();

    for (uint32_t y = 0; y < copy_h; ++y) {
        const auto* src_row = reinterpret_cast<const uint32_t*>(src_pbgra + static_cast<ptrdiff_t>(y) * src_stride);
        uint8_t* dst_row = dst_canvas + (static_cast<size_t>(dst_y0 + y) * canvas_w + dst_x0) * 4u;
        for (uint32_t x = 0; x < copy_w; ++x) {
            const uint32_t px = src_row[x];
            if (px == 0u) continue; // destination ROI is already zeroed
            const uint32_t a = (px >> 24u) & 0xFFu;
            if (a == 0u) continue;
            const uint32_t pb = px & 0xFFu;
            const uint32_t pg = (px >> 8u) & 0xFFu;
            const uint32_t pr = (px >> 16u) & 0xFFu;
            uint8_t* d = dst_row + static_cast<size_t>(x) * 4u;
            if (a == 255u) {
                d[0] = static_cast<uint8_t>(pr);
                d[1] = static_cast<uint8_t>(pg);
                d[2] = static_cast<uint8_t>(pb);
                d[3] = 255u;
            } else {
                const auto& row_lut = lut[a];
                d[0] = row_lut[pr];
                d[1] = row_lut[pg];
                d[2] = row_lut[pb];
                d[3] = static_cast<uint8_t>(a);
            }
        }
    }
}

/// Zeroes only a rectangular region of an RGBA8 canvas.
inline void zero_rgba_rect(uint8_t* canvas, uint32_t canvas_w, uint32_t canvas_h, const DirtyRect& r) {
    if (!canvas || r.empty()) return;
    const uint32_t x0 = std::min(r.x0, canvas_w);
    const uint32_t y0 = std::min(r.y0, canvas_h);
    const uint32_t x1 = std::min(r.x1, canvas_w);
    const uint32_t y1 = std::min(r.y1, canvas_h);
    if (x1 <= x0 || y1 <= y0) return;
    if (x0 == 0 && x1 == canvas_w) {
        std::memset(canvas + static_cast<size_t>(y0) * canvas_w * 4u, 0, static_cast<size_t>(y1 - y0) * canvas_w * 4u);
        return;
    }
    const size_t row_bytes = static_cast<size_t>(x1 - x0) * 4u;
    for (uint32_t y = y0; y < y1; ++y) {
        std::memset(canvas + (static_cast<size_t>(y) * canvas_w + x0) * 4u, 0, row_bytes);
    }
}

/// Pool of full-canvas RGBA8 buffers with dirty-rect tracking to eliminate 8,100 Windows 4KB page faults per 4K frame.
/// Uses weak_ptr<State> inside custom shared_ptr deleters so static destruction order is 100% safe (zero UAF on exit).
class TextCanvasBufferPool {
public:
    static TextCanvasBufferPool& shared() {
        static TextCanvasBufferPool pool;
        return pool;
    }

    std::shared_ptr<std::vector<uint8_t>> acquire(uint32_t w, uint32_t h, const DirtyRect& written_dirty) {
        const size_t nbytes = static_cast<size_t>(w) * h * 4u;
        if (nbytes < 2ULL * 1024ULL * 1024ULL) {
            return std::make_shared<std::vector<uint8_t>>(nbytes, 0);
        }

        std::vector<uint8_t>* raw_vec = nullptr;
        DirtyRect prev_dirty{0, 0, w, h};
        {
            std::lock_guard<std::mutex> lk(state_->mu);
            for (size_t i = 0; i < state_->slots.size(); ++i) {
                if (state_->slots[i].w == w && state_->slots[i].h == h && state_->slots[i].vec) {
                    raw_vec = state_->slots[i].vec.release();
                    prev_dirty = state_->slots[i].dirty;
                    state_->slots.erase(state_->slots.begin() + static_cast<ptrdiff_t>(i));
                    break;
                }
            }
        }

        if (raw_vec) {
            if (raw_vec->size() != nbytes) raw_vec->assign(nbytes, 0);
            else zero_rgba_rect(raw_vec->data(), w, h, prev_dirty);
        } else {
            raw_vec = new std::vector<uint8_t>(nbytes, 0);
        }

        const DirtyRect rec_dirty = written_dirty.empty() ? DirtyRect{0, 0, w, h} : written_dirty;
        std::weak_ptr<State> weak_state = state_;
        return std::shared_ptr<std::vector<uint8_t>>(raw_vec, [weak_state, w, h, rec_dirty](std::vector<uint8_t>* ptr) {
            if (!ptr) return;
            if (auto st = weak_state.lock()) {
                st->release(ptr, w, h, rec_dirty);
            } else {
                delete ptr;
            }
        });
    }

private:
    struct PooledSlot {
        uint32_t w = 0;
        uint32_t h = 0;
        DirtyRect dirty{};
        std::unique_ptr<std::vector<uint8_t>> vec;
    };

    struct State {
        std::mutex mu;
        std::vector<PooledSlot> slots;

        void release(std::vector<uint8_t>* ptr, uint32_t w, uint32_t h, const DirtyRect& dirty) {
            std::unique_ptr<std::vector<uint8_t>> owned(ptr);
            const size_t nbytes = static_cast<size_t>(w) * h * 4u;
            if (owned->size() != nbytes) return;
            std::lock_guard<std::mutex> lk(mu);
            constexpr size_t kMaxPoolBytes = 192ULL * 1024ULL * 1024ULL;
            size_t cur_bytes = 0;
            for (const auto& s : slots) cur_bytes += s.vec ? s.vec->size() : 0u;
            while (!slots.empty() && (slots.size() >= 6u || cur_bytes + nbytes > kMaxPoolBytes)) {
                cur_bytes -= slots.front().vec ? slots.front().vec->size() : 0u;
                slots.erase(slots.begin());
            }
            if (cur_bytes + nbytes <= kMaxPoolBytes) {
                slots.push_back(PooledSlot{w, h, dirty, std::move(owned)});
            }
        }
    };

    std::shared_ptr<State> state_ = std::make_shared<State>();
};

/// Thread-safe cache for DirectWrite resolved system font family names.
class FontNameLookupCache {
public:
    static FontNameLookupCache& shared() {
        static FontNameLookupCache c;
        return c;
    }

    bool find(const std::string& key, std::wstring& out) const {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = map_.find(key);
        if (it == map_.end()) return false;
        out = it->second;
        return true;
    }

    void put(const std::string& key, const std::wstring& val) {
        std::lock_guard<std::mutex> lk(mu_);
        if (map_.size() >= 256u) map_.clear();
        map_[key] = val;
    }

private:
    mutable std::mutex mu_;
    std::unordered_map<std::string, std::wstring> map_;
};

/// Computes tight conservative screen-space dirty rect for a GDI+ animated title frame (never clips glyphs/blur).
inline DirtyRect compute_anim_dirty_rect(
    const std::string& anim,
    float bx,
    float by,
    float bw,
    float bh,
    float fitted_em,
    float effect_pad_x,
    float effect_pad_y,
    int post_blur_radius,
    size_t char_count,
    uint32_t out_w,
    uint32_t out_h
) {
    float x0 = bx - effect_pad_x;
    float y0 = by - effect_pad_y;
    float x1 = bx + bw + effect_pad_x;
    float y1 = by + bh + effect_pad_y;
    const float bcx = bx + bw * 0.5f;
    const float bcy = by + bh * 0.5f;

    if (anim == "mask_reveal") {
        const float cp = std::max(12.0f, fitted_em * 0.35f) + 8.0f;
        x0 -= cp; x1 += cp; y0 -= cp; y1 += cp;
    } else if (anim == "blur_reveal") {
        const float ex = bw * 0.12f + static_cast<float>(post_blur_radius) * 2.5f + 20.0f;
        const float ey = bh * 0.12f + static_cast<float>(post_blur_radius) * 2.5f + 20.0f;
        x0 -= ex; x1 += ex; y0 -= ey; y1 += ey;
    } else if (anim == "char_stagger") {
        const float dy = fitted_em * 0.55f + 16.0f;
        x0 -= fitted_em * 0.25f; x1 += fitted_em * 0.25f;
        y0 -= dy; y1 += dy;
    } else if (anim == "highlight_underline") {
        x0 -= bw * 0.04f + 12.0f; x1 += bw * 0.04f + 12.0f;
        y0 -= fitted_em * 0.10f; y1 += fitted_em * 0.55f + 16.0f;
    } else if (anim == "outline_fill") {
        const float ep = std::max(16.0f, fitted_em * 0.25f);
        x0 -= ep; x1 += ep; y0 -= ep; y1 += ep;
    } else if (anim == "wave_motion") {
        const float amp = fitted_em * 0.45f + 20.0f;
        x0 -= amp; x1 += amp; y0 -= amp; y1 += amp;
    } else if (anim == "tracking_expand") {
        const float half_spread = std::min(
            static_cast<float>(out_w) * 0.48f,
            bw * 0.5f + fitted_em * 0.40f * std::max<float>(1.0f, static_cast<float>(char_count) * 0.5f)
        ) + effect_pad_x + 24.0f;
        x0 = bcx - half_spread;
        x1 = bcx + half_spread;
    } else if (anim == "bounce_drop") {
        const float drop = std::max(fitted_em * 1.45f, static_cast<float>(out_h) * 0.30f);
        x0 -= bw * 0.12f; x1 += bw * 0.12f;
        y0 -= drop + 16.0f; y1 += bh * 0.15f + 16.0f;
    } else if (anim == "rapid_zoom") {
        const float ex = bw * 0.85f + static_cast<float>(post_blur_radius) * 2.5f + 24.0f;
        const float ey = bh * 0.85f + static_cast<float>(post_blur_radius) * 2.5f + 24.0f;
        x0 = bcx - (bw * 0.5f + ex) - effect_pad_x;
        x1 = bcx + (bw * 0.5f + ex) + effect_pad_x;
        y0 = bcy - (bh * 0.5f + ey) - effect_pad_y;
        y1 = bcy + (bh * 0.5f + ey) + effect_pad_y;
    } else if (anim == "cross_slide" || anim == "slice_split") {
        const float sd = std::max(fitted_em * 2.3f, bw * 0.70f) + 24.0f;
        x0 -= sd; x1 += sd; y0 -= 16.0f; y1 += 16.0f;
    } else if (anim == "width_morph") {
        const float ex = bw * 0.25f + 20.0f;
        const float ey = bh * 0.45f + 20.0f;
        x0 -= ex; x1 += ex; y0 -= ey; y1 += ey;
    }

    return make_clamped_dirty_rect(x0, y0, x1, y1, out_w, out_h, 16.0f);
}

inline double ease_out_quad(double x) {
    x = std::clamp(x, 0.0, 1.0);
    return 1.0 - (1.0 - x) * (1.0 - x);
}

inline double ease_out_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double inv = 1.0 - x;
    return 1.0 - inv * inv * inv;
}

inline double ease_in_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    return x * x * x;
}

inline double ease_out_quint(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double inv = 1.0 - x;
    return 1.0 - inv * inv * inv * inv * inv;
}

inline double ease_in_out_cubic(double x) {
    x = std::clamp(x, 0.0, 1.0);
    if (x < 0.5) return 4.0 * x * x * x;
    const double t = -2.0 * x + 2.0;
    return 1.0 - (t * t * t) * 0.5;
}

inline double ease_out_back(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double c1 = 1.70158, c3 = c1 + 1.0, t = x - 1.0;
    return 1.0 + c3 * t * t * t + c1 * t * t;
}

inline double ease_out_bounce(double x) {
    x = std::clamp(x, 0.0, 1.0);
    const double n1 = 7.5625, d1 = 2.75;
    if (x < 1.0 / d1) return n1 * x * x;
    if (x < 2.0 / d1) { const double t = x - 1.5 / d1; return n1 * t * t + 0.75; }
    if (x < 2.5 / d1) { const double t = x - 2.25 / d1; return n1 * t * t + 0.9375; }
    const double t = x - 2.625 / d1;
    return n1 * t * t + 0.984375;
}

/// Cache-friendly row-major separable 2-iteration box blur on an RGBA8 ROI (eliminates column-major L1 thrashing).
inline void apply_separable_box_blur_roi_rgba(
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
    const size_t n_floats = static_cast<size_t>(rw) * rh * 4u;
    thread_local std::vector<float> buf_a;
    thread_local std::vector<float> buf_b;
    thread_local std::vector<float> scratch_line;
    if (buf_a.size() < n_floats) buf_a.resize(n_floats);
    if (buf_b.size() < n_floats) buf_b.resize(n_floats);
    const size_t row_floats = static_cast<size_t>(rw) * 4u;

    for (int y = 0; y < rh; ++y) {
        const uint8_t* src_row = rgba.data() + (static_cast<size_t>(ry0 + y) * w + rx0) * 4u;
        float* dst_row = buf_a.data() + static_cast<size_t>(y) * row_floats;
        for (int x = 0; x < rw; ++x) {
            const float a = static_cast<float>(src_row[x * 4 + 3]);
            if (a == 0.0f) {
                dst_row[x * 4 + 0] = 0.0f; dst_row[x * 4 + 1] = 0.0f;
                dst_row[x * 4 + 2] = 0.0f; dst_row[x * 4 + 3] = 0.0f;
            } else {
                const float norm_a = a * (1.0f / 255.0f);
                dst_row[x * 4 + 0] = static_cast<float>(src_row[x * 4 + 0]) * norm_a;
                dst_row[x * 4 + 1] = static_cast<float>(src_row[x * 4 + 1]) * norm_a;
                dst_row[x * 4 + 2] = static_cast<float>(src_row[x * 4 + 2]) * norm_a;
                dst_row[x * 4 + 3] = a;
            }
        }
    }

    auto box_pass_h = [&](const float* src, float* dst) {
        const size_t pref_n = static_cast<size_t>(rw + 1) * 4u;
        if (scratch_line.size() < pref_n) scratch_line.resize(pref_n);
        float* pref = scratch_line.data();
        for (int y = 0; y < rh; ++y) {
            const float* srow = src + static_cast<size_t>(y) * row_floats;
            float* drow = dst + static_cast<size_t>(y) * row_floats;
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

    // Row-major sliding-window vertical pass: 100% sequential memory access (5x-8x faster than column-major).
    auto box_pass_v = [&](const float* src, float* dst) {
        if (scratch_line.size() < row_floats) scratch_line.resize(row_floats);
        float* acc = scratch_line.data();
        std::memset(acc, 0, row_floats * sizeof(float));
        const int init_hi = std::min(rh - 1, rad);
        for (int y = 0; y <= init_hi; ++y) {
            const float* s = src + static_cast<size_t>(y) * row_floats;
            for (size_t i = 0; i < row_floats; ++i) acc[i] += s[i];
        }
        for (int y = 0; y < rh; ++y) {
            const int lo = std::max(0, y - rad);
            const int hi = std::min(rh - 1, y + rad);
            const float inv = 1.0f / static_cast<float>(hi - lo + 1);
            float* d = dst + static_cast<size_t>(y) * row_floats;
            for (size_t i = 0; i < row_floats; ++i) d[i] = acc[i] * inv;

            const int rem_y = y - rad;
            const int add_y = y + rad + 1;
            if (rem_y >= 0 && add_y < rh) {
                const float* sr = src + static_cast<size_t>(rem_y) * row_floats;
                const float* sa = src + static_cast<size_t>(add_y) * row_floats;
                for (size_t i = 0; i < row_floats; ++i) acc[i] += sa[i] - sr[i];
            } else if (rem_y >= 0) {
                const float* sr = src + static_cast<size_t>(rem_y) * row_floats;
                for (size_t i = 0; i < row_floats; ++i) acc[i] -= sr[i];
            } else if (add_y < rh) {
                const float* sa = src + static_cast<size_t>(add_y) * row_floats;
                for (size_t i = 0; i < row_floats; ++i) acc[i] += sa[i];
            }
        }
    };

    box_pass_h(buf_a.data(), buf_b.data());
    box_pass_v(buf_b.data(), buf_a.data());
    box_pass_h(buf_a.data(), buf_b.data());
    box_pass_v(buf_b.data(), buf_a.data());

    for (int y = 0; y < rh; ++y) {
        uint8_t* dst_row = rgba.data() + (static_cast<size_t>(ry0 + y) * w + rx0) * 4u;
        const float* src_row = buf_a.data() + static_cast<size_t>(y) * row_floats;
        for (int x = 0; x < rw; ++x) {
            const float a = src_row[x * 4 + 3];
            if (a <= 0.5f) {
                dst_row[x * 4 + 0] = 0; dst_row[x * 4 + 1] = 0;
                dst_row[x * 4 + 2] = 0; dst_row[x * 4 + 3] = 0;
            } else {
                const float inv_norm_a = 255.0f / a;
                dst_row[x * 4 + 0] = static_cast<uint8_t>(std::clamp(static_cast<int>(src_row[x * 4 + 0] * inv_norm_a + 0.5f), 0, 255));
                dst_row[x * 4 + 1] = static_cast<uint8_t>(std::clamp(static_cast<int>(src_row[x * 4 + 1] * inv_norm_a + 0.5f), 0, 255));
                dst_row[x * 4 + 2] = static_cast<uint8_t>(std::clamp(static_cast<int>(src_row[x * 4 + 2] * inv_norm_a + 0.5f), 0, 255));
                dst_row[x * 4 + 3] = static_cast<uint8_t>(std::clamp(static_cast<int>(a + 0.5f), 0, 255));
            }
        }
    }
}

/// Compact pre-rendered PBGRA32 sprite (includes 5-tap shadow, round outline & fill) for zero-GDI+ animation frames.
struct SpriteTile {
    int32_t x0 = 0; // screen X of tile top-left
    int32_t y0 = 0; // screen Y of tile top-left
    uint32_t w = 0;
    uint32_t h = 0;
    std::vector<uint8_t> pbgra; // tightly packed w * h * 4 premultiplied BGRA

    bool valid() const { return w > 0 && h > 0 && pbgra.size() == static_cast<size_t>(w) * h * 4u; }
};

inline void copy_pbgra_to_sprite(const uint8_t* src, ptrdiff_t src_stride, uint32_t w, uint32_t h, int32_t x0, int32_t y0, SpriteTile& out) {
    out.x0 = x0; out.y0 = y0; out.w = w; out.h = h;
    out.pbgra.resize(static_cast<size_t>(w) * h * 4u);
    const size_t row_bytes = static_cast<size_t>(w) * 4u;
    for (uint32_t y = 0; y < h; ++y) {
        std::memcpy(out.pbgra.data() + static_cast<size_t>(y) * row_bytes,
                    src + static_cast<ptrdiff_t>(y) * src_stride, row_bytes);
    }
}

/// Alpha-overs a premultiplied BGRA source pixel (scaled by `a_scale` in 0..256) into a straight-RGBA8 destination pixel.
inline void blend_pbgra_over_straight_rgba(uint8_t* dst, uint32_t px, uint32_t a_scale, const std::array<std::array<uint8_t, 256>, 256>& lut) {
    if (px == 0u || a_scale == 0u) return;
    uint32_t sa = ((px >> 24u) & 0xFFu);
    if (sa == 0u) return;
    uint32_t sb = px & 0xFFu;
    uint32_t sg = (px >> 8u) & 0xFFu;
    uint32_t sr = (px >> 16u) & 0xFFu;
    if (a_scale < 256u) {
        sr = (sr * a_scale + 128u) >> 8u;
        sg = (sg * a_scale + 128u) >> 8u;
        sb = (sb * a_scale + 128u) >> 8u;
        sa = (sa * a_scale + 128u) >> 8u;
        if (sa == 0u) return;
    }
    const uint32_t da = dst[3];
    if (da == 0u) {
        if (sa >= 255u) {
            dst[0] = static_cast<uint8_t>(std::min<uint32_t>(255u, sr));
            dst[1] = static_cast<uint8_t>(std::min<uint32_t>(255u, sg));
            dst[2] = static_cast<uint8_t>(std::min<uint32_t>(255u, sb));
            dst[3] = 255u;
        } else {
            const auto& row = lut[sa];
            dst[0] = row[std::min<uint32_t>(255u, sr)];
            dst[1] = row[std::min<uint32_t>(255u, sg)];
            dst[2] = row[std::min<uint32_t>(255u, sb)];
            dst[3] = static_cast<uint8_t>(sa);
        }
        return;
    }
    const uint32_t inv_sa = 255u - std::min<uint32_t>(255u, sa);
    const uint32_t dr_p = (static_cast<uint32_t>(dst[0]) * da + 127u) / 255u;
    const uint32_t dg_p = (static_cast<uint32_t>(dst[1]) * da + 127u) / 255u;
    const uint32_t db_p = (static_cast<uint32_t>(dst[2]) * da + 127u) / 255u;
    const uint32_t or_p = std::min<uint32_t>(255u, sr + ((dr_p * inv_sa + 127u) / 255u));
    const uint32_t og_p = std::min<uint32_t>(255u, sg + ((dg_p * inv_sa + 127u) / 255u));
    const uint32_t ob_p = std::min<uint32_t>(255u, sb + ((db_p * inv_sa + 127u) / 255u));
    const uint32_t oa   = std::min<uint32_t>(255u, sa + ((da * inv_sa + 127u) / 255u));
    if (oa == 0u) return;
    if (oa == 255u) {
        dst[0] = static_cast<uint8_t>(or_p); dst[1] = static_cast<uint8_t>(og_p);
        dst[2] = static_cast<uint8_t>(ob_p); dst[3] = 255u;
    } else {
        const auto& row = lut[oa];
        dst[0] = row[or_p]; dst[1] = row[og_p]; dst[2] = row[ob_p]; dst[3] = static_cast<uint8_t>(oa);
    }
}

/// Fast translated + clipped sprite blit directly into straight RGBA8 canvas (zero GDI+ per frame).
inline void blit_sprite_translated_to_rgba(
    const SpriteTile& sp,
    float dx,
    float dy,
    double alpha_mul,
    const DirtyRect* clip_rc,
    uint8_t* dst_canvas,
    uint32_t canvas_w,
    uint32_t canvas_h
) {
    const double am = std::clamp(alpha_mul, 0.0, 1.0);
    if (!sp.valid() || !dst_canvas || am <= 0.004) return;
    const uint32_t a_scale = static_cast<uint32_t>(std::lround(am * 256.0));
    const int32_t ix = sp.x0 + static_cast<int32_t>(std::lround(dx));
    const int32_t iy = sp.y0 + static_cast<int32_t>(std::lround(dy));

    int32_t cx0 = 0, cy0 = 0, cx1 = static_cast<int32_t>(canvas_w), cy1 = static_cast<int32_t>(canvas_h);
    if (clip_rc) {
        cx0 = std::max(cx0, static_cast<int32_t>(clip_rc->x0));
        cy0 = std::max(cy0, static_cast<int32_t>(clip_rc->y0));
        cx1 = std::min(cx1, static_cast<int32_t>(clip_rc->x1));
        cy1 = std::min(cy1, static_cast<int32_t>(clip_rc->y1));
    }
    const int32_t x0 = std::max(cx0, ix);
    const int32_t y0 = std::max(cy0, iy);
    const int32_t x1 = std::min(cx1, ix + static_cast<int32_t>(sp.w));
    const int32_t y1 = std::min(cy1, iy + static_cast<int32_t>(sp.h));
    if (x1 <= x0 || y1 <= y0) return;

    const auto& lut = unpremul_lut();
    for (int32_t y = y0; y < y1; ++y) {
        const auto* srow = reinterpret_cast<const uint32_t*>(sp.pbgra.data() + static_cast<size_t>(y - iy) * sp.w * 4u);
        uint8_t* drow = dst_canvas + (static_cast<size_t>(y) * canvas_w + static_cast<size_t>(x0)) * 4u;
        const int32_t sx_off = x0 - ix;
        const int32_t len = x1 - x0;
        for (int32_t k = 0; k < len; ++k) {
            const uint32_t px = srow[sx_off + k];
            if (px != 0u) blend_pbgra_over_straight_rgba(drow + static_cast<size_t>(k) * 4u, px, a_scale, lut);
        }
    }
}

/// Fast bilinear scaled/rotated sprite blit around anchor (pivot_x, pivot_y) directly into straight RGBA8 canvas.
inline void blit_sprite_affine_to_rgba(
    const SpriteTile& sp,
    float pivot_x,
    float pivot_y,
    float tx,
    float ty,
    float sx,
    float sy,
    float rot_deg,
    double alpha_mul,
    uint8_t* dst_canvas,
    uint32_t canvas_w,
    uint32_t canvas_h
) {
    const double am = std::clamp(alpha_mul, 0.0, 1.0);
    if (!sp.valid() || !dst_canvas || am <= 0.004 || std::abs(sx) < 1e-4f || std::abs(sy) < 1e-4f) return;
    if (std::abs(rot_deg) < 0.01f && std::abs(sx - 1.0f) < 1e-3f && std::abs(sy - 1.0f) < 1e-3f) {
        blit_sprite_translated_to_rgba(sp, tx, ty, am, nullptr, dst_canvas, canvas_w, canvas_h);
        return;
    }

    const uint32_t a_scale = static_cast<uint32_t>(std::lround(am * 256.0));
    const float rad = rot_deg * 0.017453292519943295f;
    const float c = std::cos(rad), s = std::sin(rad);

    // Forward-transform the 4 corners of `sp` to find the tight screen-space bounding box.
    const float fx[2] = {static_cast<float>(sp.x0), static_cast<float>(sp.x0 + static_cast<int32_t>(sp.w))};
    const float fy[2] = {static_cast<float>(sp.y0), static_cast<float>(sp.y0 + static_cast<int32_t>(sp.h))};
    float min_x = 1e9f, min_y = 1e9f, max_x = -1e9f, max_y = -1e9f;
    for (int i = 0; i < 2; ++i) {
        for (int j = 0; j < 2; ++j) {
            const float lx = (fx[i] - pivot_x) * sx;
            const float ly = (fy[j] - pivot_y) * sy;
            const float wx = pivot_x + tx + lx * c - ly * s;
            const float wy = pivot_y + ty + lx * s + ly * c;
            min_x = std::min(min_x, wx); max_x = std::max(max_x, wx);
            min_y = std::min(min_y, wy); max_y = std::max(max_y, wy);
        }
    }
    const int32_t x0 = std::clamp(static_cast<int32_t>(std::floor(min_x)) - 1, 0, static_cast<int32_t>(canvas_w));
    const int32_t y0 = std::clamp(static_cast<int32_t>(std::floor(min_y)) - 1, 0, static_cast<int32_t>(canvas_h));
    const int32_t x1 = std::clamp(static_cast<int32_t>(std::ceil(max_x)) + 1, x0, static_cast<int32_t>(canvas_w));
    const int32_t y1 = std::clamp(static_cast<int32_t>(std::ceil(max_y)) + 1, y0, static_cast<int32_t>(canvas_h));
    if (x1 <= x0 || y1 <= y0) return;

    const float inv_sx = 1.0f / sx;
    const float inv_sy = 1.0f / sy;
    const float sp_x0 = static_cast<float>(sp.x0);
    const float sp_y0 = static_cast<float>(sp.y0);
    const int32_t sw = static_cast<int32_t>(sp.w);
    const int32_t sh = static_cast<int32_t>(sp.h);
    const uint8_t* src = sp.pbgra.data();
    const auto& lut = unpremul_lut();

    const float dux_dx = c * inv_sx;
    const float duy_dx = -s * inv_sy;
    for (int32_t dy = y0; dy < y1; ++dy) {
        const float rel_y = static_cast<float>(dy) + 0.5f - (pivot_y + ty);
        const float rel_x0 = static_cast<float>(x0) + 0.5f - (pivot_x + tx);
        float ux = (rel_x0 * c + rel_y * s) * inv_sx + pivot_x - sp_x0 - 0.5f;
        float uy = (-rel_x0 * s + rel_y * c) * inv_sy + pivot_y - sp_y0 - 0.5f;
        uint8_t* drow = dst_canvas + (static_cast<size_t>(dy) * canvas_w + static_cast<size_t>(x0)) * 4u;

        for (int32_t dx = x0; dx < x1; ++dx, ux += dux_dx, uy += duy_dx) {
            const int32_t ix = static_cast<int32_t>(std::floor(ux));
            const int32_t iy = static_cast<int32_t>(std::floor(uy));
            if (ix < -1 || ix >= sw || iy < -1 || iy >= sh) continue;

            const uint32_t fx_w = static_cast<uint32_t>(std::clamp(static_cast<int32_t>((ux - static_cast<float>(ix)) * 256.0f + 0.5f), 0, 256));
            const uint32_t fy_w = static_cast<uint32_t>(std::clamp(static_cast<int32_t>((uy - static_cast<float>(iy)) * 256.0f + 0.5f), 0, 256));
            const uint32_t ifx = 256u - fx_w;
            const uint32_t ify = 256u - fy_w;

            auto sample = [&](int32_t sx_i, int32_t sy_i) -> uint32_t {
                if (sx_i < 0 || sx_i >= sw || sy_i < 0 || sy_i >= sh) return 0u;
                return *reinterpret_cast<const uint32_t*>(src + (static_cast<size_t>(sy_i) * sw + static_cast<size_t>(sx_i)) * 4u);
            };
            const uint32_t p00 = sample(ix, iy);
            const uint32_t p10 = sample(ix + 1, iy);
            const uint32_t p01 = sample(ix, iy + 1);
            const uint32_t p11 = sample(ix + 1, iy + 1);
            if ((p00 | p10 | p01 | p11) == 0u) continue;

            const uint32_t w00 = (ifx * ify) >> 8u;
            const uint32_t w10 = (fx_w * ify) >> 8u;
            const uint32_t w01 = (ifx * fy_w) >> 8u;
            const uint32_t w11 = (fx_w * fy_w) >> 8u;
            const uint32_t b = ((p00 & 0xFFu) * w00 + (p10 & 0xFFu) * w10 + (p01 & 0xFFu) * w01 + (p11 & 0xFFu) * w11 + 128u) >> 8u;
            const uint32_t g = (((p00 >> 8u) & 0xFFu) * w00 + ((p10 >> 8u) & 0xFFu) * w10 + ((p01 >> 8u) & 0xFFu) * w01 + ((p11 >> 8u) & 0xFFu) * w11 + 128u) >> 8u;
            const uint32_t r = (((p00 >> 16u) & 0xFFu) * w00 + ((p10 >> 16u) & 0xFFu) * w10 + ((p01 >> 16u) & 0xFFu) * w01 + ((p11 >> 16u) & 0xFFu) * w11 + 128u) >> 8u;
            const uint32_t a = (((p00 >> 24u) & 0xFFu) * w00 + ((p10 >> 24u) & 0xFFu) * w10 + ((p01 >> 24u) & 0xFFu) * w01 + ((p11 >> 24u) & 0xFFu) * w11 + 128u) >> 8u;
            if (a == 0u) continue;
            const uint32_t px = (std::min<uint32_t>(255u, a) << 24u) | (std::min<uint32_t>(255u, r) << 16u) |
                                (std::min<uint32_t>(255u, g) << 8u) | std::min<uint32_t>(255u, b);
            blend_pbgra_over_straight_rgba(drow + static_cast<size_t>(dx - x0) * 4u, px, a_scale, lut);
        }
    }
}

/// Composites a horizontal split between pre-rendered `normal_pbgra` and `swept_pbgra` inside `hit_rc`
/// directly into a pre-zeroed straight RGBA8 canvas (zero Direct2D calls across 25-step karaoke sweep!).
inline void composite_karaoke_sweep_tiles_to_rgba(
    const uint8_t* normal_pbgra,
    const uint8_t* swept_pbgra,
    uint32_t tile_w,
    uint32_t tile_h,
    uint32_t dst_x0,
    uint32_t dst_y0,
    uint32_t clip_x0,
    uint32_t clip_y0,
    uint32_t clip_x1,
    uint32_t clip_y1,
    uint8_t* dst_canvas,
    uint32_t canvas_w,
    uint32_t canvas_h
) {
    if (!normal_pbgra || !swept_pbgra || !dst_canvas || tile_w == 0 || tile_h == 0) return;
    const uint32_t copy_w = std::min(tile_w, canvas_w - std::min(dst_x0, canvas_w));
    const uint32_t copy_h = std::min(tile_h, canvas_h - std::min(dst_y0, canvas_h));
    const auto& lut = unpremul_lut();
    const uint32_t sx0 = std::min(clip_x0, copy_w);
    const uint32_t sx1 = std::min(clip_x1, copy_w);
    const uint32_t sy0 = std::min(clip_y0, copy_h);
    const uint32_t sy1 = std::min(clip_y1, copy_h);

    for (uint32_t y = 0; y < copy_h; ++y) {
        const auto* nrow = reinterpret_cast<const uint32_t*>(normal_pbgra + static_cast<size_t>(y) * tile_w * 4u);
        const auto* srow = reinterpret_cast<const uint32_t*>(swept_pbgra + static_cast<size_t>(y) * tile_w * 4u);
        uint8_t* drow = dst_canvas + (static_cast<size_t>(dst_y0 + y) * canvas_w + dst_x0) * 4u;
        const bool in_y = (y >= sy0 && y < sy1 && sx1 > sx0);
        for (uint32_t x = 0; x < copy_w; ++x) {
            const uint32_t px = (in_y && x >= sx0 && x < sx1) ? srow[x] : nrow[x];
            if (px == 0u) continue;
            const uint32_t a = (px >> 24u) & 0xFFu;
            if (a == 0u) continue;
            uint8_t* d = drow + static_cast<size_t>(x) * 4u;
            const uint32_t pb = px & 0xFFu, pg = (px >> 8u) & 0xFFu, pr = (px >> 16u) & 0xFFu;
            if (a == 255u) {
                d[0] = static_cast<uint8_t>(pr); d[1] = static_cast<uint8_t>(pg);
                d[2] = static_cast<uint8_t>(pb); d[3] = 255u;
            } else {
                const auto& row = lut[a];
                d[0] = row[pr]; d[1] = row[pg]; d[2] = row[pb]; d[3] = static_cast<uint8_t>(a);
            }
        }
    }
}

} // namespace directcut::fast_text
