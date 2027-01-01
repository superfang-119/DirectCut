// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/video_enhance_stabilize.hpp"
#include "directcut/ai_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/neural_tts.hpp"
#include "directcut/room_io.hpp"
#include "directcut/slimsam_segmenter.hpp"
#include "directcut/speech_synthesizer.hpp"
#include "directcut/spleeter_separator.hpp"
#include "directcut/str_util.hpp"
#include "stabilize_fast.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <numeric>
#include <random>
#include <sstream>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/display.h>
#include <libswscale/swscale.h>
}

namespace fs = std::filesystem;

namespace directcut {

namespace {

// ============================================================================
// Shared Low-Level Math & Image Helpers
// ============================================================================

inline float clamp_f(float v, float lo, float hi) {
    return std::max(lo, std::min(hi, v));
}

inline float smoothstep_vec(float e0, float e1, float x) {
    if (e1 <= e0) return (x >= e1) ? 1.0f : 0.0f;
    const float t = clamp_f((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

inline void sample_rgba_bilinear_f(
    const uint8_t* rgba,
    uint32_t w,
    uint32_t h,
    double sx,
    double sy,
    float& r_out,
    float& g_out,
    float& b_out,
    float* a_out = nullptr
) {
    sx = std::clamp(sx, 0.0, static_cast<double>(w - 1u));
    sy = std::clamp(sy, 0.0, static_cast<double>(h - 1u));
    const uint32_t x0 = static_cast<uint32_t>(sx);
    const uint32_t y0 = static_cast<uint32_t>(sy);
    const uint32_t x1 = std::min(w - 1u, x0 + 1u);
    const uint32_t y1 = std::min(h - 1u, y0 + 1u);
    const float fx = static_cast<float>(sx - x0);
    const float fy = static_cast<float>(sy - y0);
    const float w00 = (1.0f - fx) * (1.0f - fy);
    const float w10 = fx * (1.0f - fy);
    const float w01 = (1.0f - fx) * fy;
    const float w11 = fx * fy;

    const size_t i00 = (static_cast<size_t>(y0) * w + x0) * 4u;
    const size_t i10 = (static_cast<size_t>(y0) * w + x1) * 4u;
    const size_t i01 = (static_cast<size_t>(y1) * w + x0) * 4u;
    const size_t i11 = (static_cast<size_t>(y1) * w + x1) * 4u;

    r_out = w00 * rgba[i00 + 0] + w10 * rgba[i10 + 0] + w01 * rgba[i01 + 0] + w11 * rgba[i11 + 0];
    g_out = w00 * rgba[i00 + 1] + w10 * rgba[i10 + 1] + w01 * rgba[i01 + 1] + w11 * rgba[i11 + 1];
    b_out = w00 * rgba[i00 + 2] + w10 * rgba[i10 + 2] + w01 * rgba[i01 + 2] + w11 * rgba[i11 + 2];
    if (a_out) {
        *a_out = w00 * rgba[i00 + 3] + w10 * rgba[i10 + 3] + w01 * rgba[i01 + 3] + w11 * rgba[i11 + 3];
    }
}

uint32_t make_even_u32(uint32_t v) {
    return std::max<uint32_t>(2u, (v / 2u) * 2u);
}

// ============================================================================
// Video Stabilization: Grid Shi-Tomasi + 3-Level FB LK + RANSAC 2D Similarity
// ============================================================================

struct GrayLevel {
    uint32_t w = 0;
    uint32_t h = 0;
    std::vector<float> pix;
    std::vector<float> gx;
    std::vector<float> gy;

    float sample(float x, float y) const {
        x = clamp_f(x, 0.0f, static_cast<float>(w - 1u));
        y = clamp_f(y, 0.0f, static_cast<float>(h - 1u));
        const uint32_t x0 = static_cast<uint32_t>(x);
        const uint32_t y0 = static_cast<uint32_t>(y);
        const uint32_t x1 = std::min(w - 1u, x0 + 1u);
        const uint32_t y1 = std::min(h - 1u, y0 + 1u);
        const float fx = x - static_cast<float>(x0);
        const float fy = y - static_cast<float>(y0);
        const float p00 = pix[static_cast<size_t>(y0) * w + x0];
        const float p10 = pix[static_cast<size_t>(y0) * w + x1];
        const float p01 = pix[static_cast<size_t>(y1) * w + x0];
        const float p11 = pix[static_cast<size_t>(y1) * w + x1];
        return (p00 * (1.0f - fx) + p10 * fx) * (1.0f - fy) + (p01 * (1.0f - fx) + p11 * fx) * fy;
    }

    void sample_grad(float x, float y, float& out_gx, float& out_gy) const {
        x = clamp_f(x, 0.0f, static_cast<float>(w - 1u));
        y = clamp_f(y, 0.0f, static_cast<float>(h - 1u));
        const uint32_t x0 = static_cast<uint32_t>(x);
        const uint32_t y0 = static_cast<uint32_t>(y);
        const uint32_t x1 = std::min(w - 1u, x0 + 1u);
        const uint32_t y1 = std::min(h - 1u, y0 + 1u);
        const float fx = x - static_cast<float>(x0);
        const float fy = y - static_cast<float>(y0);
        const size_t i00 = static_cast<size_t>(y0) * w + x0;
        const size_t i10 = static_cast<size_t>(y0) * w + x1;
        const size_t i01 = static_cast<size_t>(y1) * w + x0;
        const size_t i11 = static_cast<size_t>(y1) * w + x1;
        out_gx = (gx[i00] * (1.0f - fx) + gx[i10] * fx) * (1.0f - fy) + (gx[i01] * (1.0f - fx) + gx[i11] * fx) * fy;
        out_gy = (gy[i00] * (1.0f - fx) + gy[i10] * fx) * (1.0f - fy) + (gy[i01] * (1.0f - fx) + gy[i11] * fx) * fy;
    }
};

void compute_gradients(GrayLevel& lvl) {
    const uint32_t w = lvl.w;
    const uint32_t h = lvl.h;
    lvl.gx.assign(static_cast<size_t>(w) * h, 0.0f);
    lvl.gy.assign(static_cast<size_t>(w) * h, 0.0f);
    if (w < 3 || h < 3) return;
    for (uint32_t y = 1; y + 1 < h; ++y) {
        const float* row_m = lvl.pix.data() + static_cast<size_t>(y - 1) * w;
        const float* row_c = lvl.pix.data() + static_cast<size_t>(y) * w;
        const float* row_p = lvl.pix.data() + static_cast<size_t>(y + 1) * w;
        float* dgx = lvl.gx.data() + static_cast<size_t>(y) * w;
        float* dgy = lvl.gy.data() + static_cast<size_t>(y) * w;
        for (uint32_t x = 1; x + 1 < w; ++x) {
            // Scharr-like 3x3 smoothed gradient for sub-pixel optical flow stability.
            dgx[x] = (row_m[x + 1] - row_m[x - 1]) * 0.1875f +
                     (row_c[x + 1] - row_c[x - 1]) * 0.625f +
                     (row_p[x + 1] - row_p[x - 1]) * 0.1875f;
            dgy[x] = (row_p[x - 1] - row_m[x - 1]) * 0.1875f +
                     (row_p[x]     - row_m[x])     * 0.625f +
                     (row_p[x + 1] - row_m[x + 1]) * 0.1875f;
        }
    }
}

using GrayPyramid = std::array<GrayLevel, 3>;

GrayPyramid build_gray_pyramid(const uint8_t* gray, uint32_t w, uint32_t h) {
    GrayPyramid pyr;
    pyr[0].w = w;
    pyr[0].h = h;
    pyr[0].pix.resize(static_cast<size_t>(w) * h);
    for (size_t i = 0; i < pyr[0].pix.size(); ++i) {
        pyr[0].pix[i] = static_cast<float>(gray[i]);
    }
    compute_gradients(pyr[0]);

    for (size_t l = 1; l < 3; ++l) {
        const auto& prev = pyr[l - 1];
        auto& cur = pyr[l];
        cur.w = std::max<uint32_t>(4u, prev.w / 2u);
        cur.h = std::max<uint32_t>(4u, prev.h / 2u);
        cur.pix.resize(static_cast<size_t>(cur.w) * cur.h);
        for (uint32_t y = 0; y < cur.h; ++y) {
            const uint32_t sy = std::min(prev.h - 1u, y * 2u);
            const uint32_t sy1 = std::min(prev.h - 1u, sy + 1u);
            for (uint32_t x = 0; x < cur.w; ++x) {
                const uint32_t sx = std::min(prev.w - 1u, x * 2u);
                const uint32_t sx1 = std::min(prev.w - 1u, sx + 1u);
                const float s = prev.pix[static_cast<size_t>(sy) * prev.w + sx] +
                                prev.pix[static_cast<size_t>(sy) * prev.w + sx1] +
                                prev.pix[static_cast<size_t>(sy1) * prev.w + sx] +
                                prev.pix[static_cast<size_t>(sy1) * prev.w + sx1];
                cur.pix[static_cast<size_t>(y) * cur.w + x] = s * 0.25f;
            }
        }
        compute_gradients(cur);
    }
    return pyr;
}

struct FeaturePt {
    float x = 0.0f;
    float y = 0.0f;
    float score = 0.0f;
};

std::vector<FeaturePt> extract_grid_corners(const GrayLevel& lvl) {
    std::vector<FeaturePt> out;
    if (lvl.w < 32 || lvl.h < 32) return out;

    constexpr int kMargin = 10;
    constexpr int kCols = 8;
    constexpr int kRows = 6;
    constexpr int kMaxPerCell = 3;
    constexpr float kMinDistSq = 36.0f;
    constexpr float kCornerThresh = 20.0f;

    const int inner_w = static_cast<int>(lvl.w) - 2 * kMargin;
    const int inner_h = static_cast<int>(lvl.h) - 2 * kMargin;
    if (inner_w <= 8 || inner_h <= 8) return out;

    std::vector<float> lambda(static_cast<size_t>(lvl.w) * lvl.h, 0.0f);
    for (int y = kMargin; y < static_cast<int>(lvl.h) - kMargin; ++y) {
        for (int x = kMargin; x < static_cast<int>(lvl.w) - kMargin; ++x) {
            float gxx = 0.0f, gyy = 0.0f, gxy = 0.0f;
            for (int dy = -1; dy <= 1; ++dy) {
                const size_t row = static_cast<size_t>(y + dy) * lvl.w;
                for (int dx = -1; dx <= 1; ++dx) {
                    const float ix = lvl.gx[row + static_cast<size_t>(x + dx)];
                    const float iy = lvl.gy[row + static_cast<size_t>(x + dx)];
                    gxx += ix * ix;
                    gyy += iy * iy;
                    gxy += ix * iy;
                }
            }
            const float trace = gxx + gyy;
            const float diff = gxx - gyy;
            const float disc = std::sqrt(std::max(0.0f, diff * diff + 4.0f * gxy * gxy));
            lambda[static_cast<size_t>(y) * lvl.w + static_cast<size_t>(x)] = 0.5f * (trace - disc);
        }
    }

    for (int r = 0; r < kRows; ++r) {
        const int y0 = kMargin + (r * inner_h) / kRows;
        const int y1 = kMargin + ((r + 1) * inner_h) / kRows;
        for (int c = 0; c < kCols; ++c) {
            const int x0 = kMargin + (c * inner_w) / kCols;
            const int x1 = kMargin + ((c + 1) * inner_w) / kCols;
            std::vector<FeaturePt> cell_pts;
            for (int y = y0; y < y1; y += 2) {
                for (int x = x0; x < x1; x += 2) {
                    const float s = lambda[static_cast<size_t>(y) * lvl.w + static_cast<size_t>(x)];
                    if (s >= kCornerThresh) {
                        cell_pts.push_back({static_cast<float>(x), static_cast<float>(y), s});
                    }
                }
            }
            std::sort(cell_pts.begin(), cell_pts.end(), [](const FeaturePt& a, const FeaturePt& b) {
                return a.score > b.score;
            });
            int kept = 0;
            for (const auto& cand : cell_pts) {
                bool too_close = false;
                for (const auto& prev : out) {
                    const float dx = cand.x - prev.x;
                    const float dy = cand.y - prev.y;
                    if (dx * dx + dy * dy < kMinDistSq) {
                        too_close = true;
                        break;
                    }
                }
                if (!too_close) {
                    out.push_back(cand);
                    if (++kept >= kMaxPerCell) break;
                }
            }
        }
    }
    return out;
}

bool track_lk_single(
    const GrayPyramid& pyr_a,
    const GrayPyramid& pyr_b,
    float ax,
    float ay,
    float& out_bx,
    float& out_by
) {
    return stab_fast::track_lk_single_cached(pyr_a, pyr_b, ax, ay, out_bx, out_by);
}

bool solve_4x4_linear(double A[4][4], double b[4], double x[4]) {
    for (int i = 0; i < 4; ++i) {
        int piv = i;
        double best = std::abs(A[i][i]);
        for (int r = i + 1; r < 4; ++r) {
            if (std::abs(A[r][i]) > best) {
                best = std::abs(A[r][i]);
                piv = r;
            }
        }
        if (best < 1e-10) return false;
        if (piv != i) {
            for (int c = i; c < 4; ++c) std::swap(A[i][c], A[piv][c]);
            std::swap(b[i], b[piv]);
        }
        const double inv = 1.0 / A[i][i];
        for (int c = i; c < 4; ++c) A[i][c] *= inv;
        b[i] *= inv;
        for (int r = 0; r < 4; ++r) {
            if (r == i) continue;
            const double f = A[r][i];
            if (std::abs(f) < 1e-15) continue;
            for (int c = i; c < 4; ++c) A[r][c] -= f * A[i][c];
            b[r] -= f * b[i];
        }
    }
    for (int i = 0; i < 4; ++i) x[i] = b[i];
    return true;
}

int get_cw_rotation_deg_av(const AVCodecParameters* vp) {
    if (!vp) return 0;
    if (const AVPacketSideData* sd = av_packet_side_data_get(
            vp->coded_side_data, vp->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX)) {
        if (sd->size >= 9 * sizeof(int32_t)) {
            const double rot = -av_display_rotation_get(reinterpret_cast<const int32_t*>(sd->data));
            int deg = static_cast<int>(std::lround(rot / 90.0)) * 90 % 360;
            if (deg < 0) deg += 360;
            return deg;
        }
    }
    return 0;
}

void rotate_gray_u8(const uint8_t* src, uint32_t sw, uint32_t sh, int deg, std::vector<uint8_t>& dst, uint32_t& dw, uint32_t& dh) {
    if (deg == 90) {
        dw = sh; dh = sw;
        dst.resize(static_cast<size_t>(dw) * dh);
        for (uint32_t y = 0; y < dh; ++y) {
            for (uint32_t x = 0; x < dw; ++x) {
                dst[static_cast<size_t>(y) * dw + x] = src[static_cast<size_t>(sh - 1u - x) * sw + y];
            }
        }
    } else if (deg == 270) {
        dw = sh; dh = sw;
        dst.resize(static_cast<size_t>(dw) * dh);
        for (uint32_t y = 0; y < dh; ++y) {
            for (uint32_t x = 0; x < dw; ++x) {
                dst[static_cast<size_t>(y) * dw + x] = src[static_cast<size_t>(x) * sw + (sw - 1u - y)];
            }
        }
    } else if (deg == 180) {
        dw = sw; dh = sh;
        dst.resize(static_cast<size_t>(dw) * dh);
        for (uint32_t y = 0; y < dh; ++y) {
            for (uint32_t x = 0; x < dw; ++x) {
                dst[static_cast<size_t>(y) * dw + x] = src[static_cast<size_t>(sh - 1u - y) * sw + (sw - 1u - x)];
            }
        }
    }
}

std::mutex& stabilize_runtime_mutex() {
    static std::mutex mu;
    return mu;
}

std::unordered_map<std::string, StabilizeSolution>& stabilize_solution_cache() {
    static std::unordered_map<std::string, StabilizeSolution> cache;
    return cache;
}

bool video_stabilize_provider_bridge(
    const std::string& media_path,
    double source_time_sec,
    const StabilizeConfig& cfg,
    StabilizeFrameTransform& out_transform
) {
    out_transform = {};
    if (!cfg.enabled || media_path.empty()) return false;

    const std::string stamp = cfg.cache_key.has_value() && !cfg.cache_key->empty()
        ? *cfg.cache_key
        : media_file_stamp_key(media_path);
    std::ostringstream key_oss;
    key_oss << stamp << "|" << static_cast<int>(std::lround(cfg.smoothness * 1000.0))
            << "|" << static_cast<int>(std::lround(cfg.max_zoom * 1000.0))
            << "|" << cfg.method;
    const std::string sol_key = key_oss.str();

    StabilizeSolution sol;
    bool found = false;
    {
        std::lock_guard<std::mutex> lk(stabilize_runtime_mutex());
        auto& sc = stabilize_solution_cache();
        auto it = sc.find(sol_key);
        if (it != sc.end()) {
            sol = it->second;
            found = true;
        }
    }

    if (!found) {
        StabilizeCacheData cache_data;
        if (cfg.cache_key.has_value() && !cfg.cache_key->empty()) {
            load_stabilize_cache(*cfg.cache_key, cache_data);
        }
        if (!cache_data.ok) {
            cache_data = stabilize_analyze_video(media_path, true);
        }
        if (!cache_data.ok) return false;
        sol = stabilize_solve_path(cache_data, cfg.smoothness, cfg.max_zoom, cfg.method);
        if (!sol.ok) return false;
        std::lock_guard<std::mutex> lk(stabilize_runtime_mutex());
        auto& sc = stabilize_solution_cache();
        if (sc.size() > 16u) sc.clear();
        sc[sol_key] = sol;
    }

    out_transform = sample_stabilize_transform_at(sol, source_time_sec);
    return out_transform.valid;
}

// ============================================================================
// 2K Enhancement: ONNX Tile Inference + Pure C++20 Deblock + Bilateral Sharpen
// ============================================================================

std::string resolve_realesr_model_path(const std::string& explicit_path) {
    std::error_code ec;
    if (!explicit_path.empty() && fs::exists(utf8_to_path(explicit_path), ec) &&
        fs::is_regular_file(utf8_to_path(explicit_path), ec)) {
        return explicit_path;
    }
    if (const std::string env_p = get_env_directcut("REALESR_ONNX"); !env_p.empty() &&
        fs::exists(utf8_to_path(env_p), ec) && fs::is_regular_file(utf8_to_path(env_p), ec)) {
        return env_p;
    }
    if (const std::string reg_p = resolve_active_model_path("enhance_onnx"); !reg_p.empty()) {
        return reg_p;
    }
    const fs::path mdir = utf8_to_path(models_cache_dir());
    for (const char* cand : {"realesr-general-x4v3.onnx", "realesr-general-x4v3/model.onnx", "realesrgan-x4.onnx"}) {
        const fs::path fp = mdir / cand;
        if (fs::exists(fp, ec) && fs::is_regular_file(fp, ec)) {
            return path_to_generic_utf8(fp);
        }
    }
    return {};
}

void compute_target_2k_dims(
    uint32_t in_w,
    uint32_t in_h,
    const EnhanceConfig& cfg,
    uint32_t& out_w,
    uint32_t& out_h
) {
    const uint32_t cap_long = static_cast<uint32_t>(std::clamp(cfg.max_long_edge, 64, 2560));
    const uint32_t cap_short = static_cast<uint32_t>(std::clamp(cfg.max_short_edge, 64, 1440));
    const bool landscape = (in_w >= in_h);
    const uint32_t max_w = landscape ? cap_long : cap_short;
    const uint32_t max_h = landscape ? cap_short : cap_long;

    if (in_w <= max_w && in_h <= max_h) {
        const double sx = static_cast<double>(max_w) / static_cast<double>(in_w);
        const double sy = static_cast<double>(max_h) / static_cast<double>(in_h);
        const double s = std::min(2.0, std::min(sx, sy));
        out_w = make_even_u32(static_cast<uint32_t>(std::lround(static_cast<double>(in_w) * s)));
        out_h = make_even_u32(static_cast<uint32_t>(std::lround(static_cast<double>(in_h) * s)));
    } else {
        const double sx = static_cast<double>(max_w) / static_cast<double>(in_w);
        const double sy = static_cast<double>(max_h) / static_cast<double>(in_h);
        const double s = std::min(sx, sy);
        out_w = make_even_u32(static_cast<uint32_t>(std::lround(static_cast<double>(in_w) * s)));
        out_h = make_even_u32(static_cast<uint32_t>(std::lround(static_cast<double>(in_h) * s)));
    }
    out_w = std::min(out_w, max_w);
    out_h = std::min(out_h, max_h);
}

inline float cubic_catmull_rom(float x) {
    const float ax = std::abs(x);
    if (ax < 1.0f) return 1.5f * ax * ax * ax - 2.5f * ax * ax + 1.0f;
    if (ax < 2.0f) return -0.5f * ax * ax * ax + 2.5f * ax * ax - 4.0f * ax + 2.0f;
    return 0.0f;
}

void resize_rgba_bicubic(
    const uint8_t* src,
    uint32_t sw,
    uint32_t sh,
    std::vector<uint8_t>& dst,
    uint32_t dw,
    uint32_t dh
) {
    dst.resize(static_cast<size_t>(dw) * dh * 4u);
    if (sw == dw && sh == dh) {
        std::memcpy(dst.data(), src, dst.size());
        return;
    }
    std::vector<int> x_idx(dw * 4u);
    std::vector<float> x_w(dw * 4u);
    for (uint32_t x = 0; x < dw; ++x) {
        const float fx_pos = (static_cast<float>(x) + 0.5f) * static_cast<float>(sw) / static_cast<float>(dw) - 0.5f;
        const int ix = static_cast<int>(std::floor(fx_pos));
        const float t = fx_pos - static_cast<float>(ix);
        for (int k = 0; k < 4; ++k) {
            x_idx[x * 4u + static_cast<size_t>(k)] = std::clamp(ix + k - 1, 0, static_cast<int>(sw) - 1);
            x_w[x * 4u + static_cast<size_t>(k)] = cubic_catmull_rom(static_cast<float>(k - 1) - t);
        }
    }

    for (uint32_t y = 0; y < dh; ++y) {
        const float fy_pos = (static_cast<float>(y) + 0.5f) * static_cast<float>(sh) / static_cast<float>(dh) - 0.5f;
        const int iy = static_cast<int>(std::floor(fy_pos));
        const float ty = fy_pos - static_cast<float>(iy);
        std::array<int, 4> y_idx{};
        std::array<float, 4> y_w{};
        for (int k = 0; k < 4; ++k) {
            y_idx[static_cast<size_t>(k)] = std::clamp(iy + k - 1, 0, static_cast<int>(sh) - 1);
            y_w[static_cast<size_t>(k)] = cubic_catmull_rom(static_cast<float>(k - 1) - ty);
        }

        uint8_t* dst_row = dst.data() + static_cast<size_t>(y) * dw * 4u;
        for (uint32_t x = 0; x < dw; ++x) {
            float acc[4] = {0.0f, 0.0f, 0.0f, 0.0f};
            for (int ky = 0; ky < 4; ++ky) {
                const float wy = y_w[static_cast<size_t>(ky)];
                const uint8_t* srow = src + static_cast<size_t>(y_idx[static_cast<size_t>(ky)]) * sw * 4u;
                for (int kx = 0; kx < 4; ++kx) {
                    const float w = wy * x_w[x * 4u + static_cast<size_t>(kx)];
                    const uint8_t* sp = srow + static_cast<size_t>(x_idx[x * 4u + static_cast<size_t>(kx)]) * 4u;
                    acc[0] += w * sp[0];
                    acc[1] += w * sp[1];
                    acc[2] += w * sp[2];
                    acc[3] += w * sp[3];
                }
            }
            for (int c = 0; c < 4; ++c) {
                dst_row[x * 4u + static_cast<size_t>(c)] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(acc[c])), 0, 255));
            }
        }
    }
}

void enhance_cpp20_deblock_bilateral_sharpen(
    const uint8_t* base_rgba,
    uint32_t w,
    uint32_t h,
    double strength,
    std::vector<uint8_t>& out_rgba
) {
    const size_t npix = static_cast<size_t>(w) * h;
    out_rgba.assign(base_rgba, base_rgba + npix * 4u);
    const float str = static_cast<float>(std::clamp(strength, 0.0, 1.0));
    if (str <= 1e-4f || w < 4 || h < 4) return;

    // 1. Multi-scale deblocking & edge-preserving bilateral base layer on luma + chrominance smoothing.
    std::vector<float> luma(npix, 0.0f);
    for (size_t i = 0; i < npix; ++i) {
        const size_t o = i * 4u;
        luma[i] = 0.299f * base_rgba[o + 0] + 0.587f * base_rgba[o + 1] + 0.114f * base_rgba[o + 2];
    }

    // Deblocking pass: gentle 3-tap filter across low-contrast block boundaries (8x8 / 16x16 grid harmonics).
    std::vector<float> deblocked = luma;
    const int iw = static_cast<int>(w);
    const int ih = static_cast<int>(h);
    for (int y = 1; y + 1 < ih; ++y) {
        const size_t row = static_cast<size_t>(y) * w;
        for (int x = 1; x + 1 < iw; ++x) {
            const float c = luma[row + static_cast<size_t>(x)];
            const float l = luma[row + static_cast<size_t>(x - 1)];
            const float r = luma[row + static_cast<size_t>(x + 1)];
            const float u = luma[row - w + static_cast<size_t>(x)];
            const float d = luma[row + w + static_cast<size_t>(x)];
            const float grad_x = std::abs(r - l);
            const float grad_y = std::abs(d - u);
            if (grad_x < 18.0f && grad_y < 18.0f) {
                const float avg = (c * 4.0f + l + r + u + d) * 0.125f;
                deblocked[row + static_cast<size_t>(x)] = c + (avg - c) * (0.45f * str);
            }
        }
    }

    // 2. Edge-preserving 5x5 bilateral filter to separate clean base from micro-texture & noise.
    std::vector<float> bilateral(npix, 0.0f);
    constexpr float kInvTwoSigmaS2 = 1.0f / (2.0f * 1.8f * 1.8f);
    constexpr float kInvTwoSigmaR2 = 1.0f / (2.0f * 22.0f * 22.0f);
    for (int y = 0; y < ih; ++y) {
        for (int x = 0; x < iw; ++x) {
            const float c = deblocked[static_cast<size_t>(y) * w + static_cast<size_t>(x)];
            float sum_w = 0.0f;
            float sum_v = 0.0f;
            for (int dy = -2; dy <= 2; ++dy) {
                const int yy = std::clamp(y + dy, 0, ih - 1);
                const float* srow = deblocked.data() + static_cast<size_t>(yy) * w;
                for (int dx = -2; dx <= 2; ++dx) {
                    const int xx = std::clamp(x + dx, 0, iw - 1);
                    const float nb = srow[static_cast<size_t>(xx)];
                    const float dr = nb - c;
                    const float ds2 = static_cast<float>(dx * dx + dy * dy);
                    const float wgt = std::exp(-(ds2 * kInvTwoSigmaS2 + dr * dr * kInvTwoSigmaR2));
                    sum_w += wgt;
                    sum_v += wgt * nb;
                }
            }
            bilateral[static_cast<size_t>(y) * w + static_cast<size_t>(x)] = (sum_w > 1e-6f) ? (sum_v / sum_w) : c;
        }
    }

    // 3. Clamped anti-ringing edge-preserving detail boost applied uniformly to RGB via luma delta.
    const float gain = 0.85f * str;
    for (int y = 0; y < ih; ++y) {
        for (int x = 0; x < iw; ++x) {
            const size_t idx = static_cast<size_t>(y) * w + static_cast<size_t>(x);
            const float c = deblocked[idx];
            const float base_v = bilateral[idx];
            const float detail = c - base_v;

            // Local 3x3 min/max bounds suppress overshoot / white halo ringing.
            float lo_nb = c, hi_nb = c;
            for (int dy = -1; dy <= 1; ++dy) {
                const int yy = std::clamp(y + dy, 0, ih - 1);
                for (int dx = -1; dx <= 1; ++dx) {
                    const int xx = std::clamp(x + dx, 0, iw - 1);
                    const float v = deblocked[static_cast<size_t>(yy) * w + static_cast<size_t>(xx)];
                    lo_nb = std::min(lo_nb, v);
                    hi_nb = std::max(hi_nb, v);
                }
            }

            // Coring suppresses flat-area quantization noise (< 2.5 luma levels) while boosting true edges.
            const float ad = std::abs(detail);
            const float coring = smoothstep_vec(2.0f, 7.5f, ad);
            const float boosted_y = clamp_f(c + detail * gain * coring, std::max(0.0f, lo_nb - 4.0f), std::min(255.0f, hi_nb + 4.0f));
            const float dy_delta = boosted_y - luma[idx];

            const size_t o = idx * 4u;
            out_rgba[o + 0] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_rgba[o + 0] + dy_delta)), 0, 255));
            out_rgba[o + 1] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_rgba[o + 1] + dy_delta)), 0, 255));
            out_rgba[o + 2] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_rgba[o + 2] + dy_delta)), 0, 255));
            out_rgba[o + 3] = base_rgba[o + 3];
        }
    }
}

bool enhance_realesr_onnx_tiled(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    uint32_t target_w,
    uint32_t target_h,
    double strength,
    std::vector<uint8_t>& out_rgba
) {
    if (!rgba || width == 0 || height == 0 || model_path.empty() || !onnx_runtime_available()) {
        return false;
    }

    const OnnxModelIoSpec io = inspect_onnx_model_io(model_path);
    if (!io.valid || io.input_names.empty() || io.output_names.empty()) {
        return false;
    }

    // Cap pre-SR input dimension at <= 1280x720 so 4x tile inference fits comfortably in 2K budget.
    uint32_t sr_in_w = width;
    uint32_t sr_in_h = height;
    std::vector<uint8_t> scaled_in;
    const uint8_t* sr_in_ptr = rgba;
    const uint32_t max_in_edge = std::max(sr_in_w, sr_in_h);
    if (max_in_edge > 1280u) {
        const double k = 1280.0 / static_cast<double>(max_in_edge);
        sr_in_w = make_even_u32(static_cast<uint32_t>(std::lround(width * k)));
        sr_in_h = make_even_u32(static_cast<uint32_t>(std::lround(height * k)));
        resize_rgba_bicubic(rgba, width, height, scaled_in, sr_in_w, sr_in_h);
        sr_in_ptr = scaled_in.data();
    }

    constexpr uint32_t kTileSize = 256;
    constexpr uint32_t kOverlap = 16;
    constexpr uint32_t kStride = kTileSize - kOverlap; // 240px

    uint32_t tile_w = kTileSize;
    uint32_t tile_h = kTileSize;
    if (!io.input_shapes.empty() && io.input_shapes[0].size() == 4) {
        const auto& s = io.input_shapes[0];
        if (s[2] >= 16 && s[2] <= 512) tile_h = static_cast<uint32_t>(s[2]);
        if (s[3] >= 16 && s[3] <= 512) tile_w = static_cast<uint32_t>(s[3]);
    }
    const uint32_t eff_overlap_x = std::min(kOverlap, tile_w / 4u);
    const uint32_t eff_overlap_y = std::min(kOverlap, tile_h / 4u);
    const uint32_t stride_x = std::max<uint32_t>(1u, tile_w - eff_overlap_x);
    const uint32_t stride_y = std::max<uint32_t>(1u, tile_h - eff_overlap_y);
    (void)kStride;

    std::vector<uint32_t> xs, ys;
    for (uint32_t x = 0;; x += stride_x) {
        xs.push_back(x);
        if (x + tile_w >= sr_in_w) break;
    }
    for (uint32_t y = 0;; y += stride_y) {
        ys.push_back(y);
        if (y + tile_h >= sr_in_h) break;
    }

    uint32_t sr_scale = 0;
    std::vector<float> accum_r, accum_g, accum_b, accum_w;
    uint32_t sr_out_w = 0, sr_out_h = 0;

    const size_t tile_plane = static_cast<size_t>(tile_w) * tile_h;
    OnnxFloatTensor inp;
    inp.name = io.input_names[0];
    inp.shape = {1, 3, static_cast<int64_t>(tile_h), static_cast<int64_t>(tile_w)};
    inp.data.resize(3u * tile_plane);

    for (uint32_t ty0 : ys) {
        for (uint32_t tx0 : xs) {
            for (uint32_t y = 0; y < tile_h; ++y) {
                const uint32_t sy = std::min(sr_in_h - 1u, ty0 + y);
                const uint8_t* row = sr_in_ptr + static_cast<size_t>(sy) * sr_in_w * 4u;
                for (uint32_t x = 0; x < tile_w; ++x) {
                    const uint32_t sx = std::min(sr_in_w - 1u, tx0 + x);
                    const uint8_t* px = row + static_cast<size_t>(sx) * 4u;
                    const size_t idx = static_cast<size_t>(y) * tile_w + x;
                    inp.data[0u * tile_plane + idx] = static_cast<float>(px[0]) / 255.0f;
                    inp.data[1u * tile_plane + idx] = static_cast<float>(px[1]) / 255.0f;
                    inp.data[2u * tile_plane + idx] = static_cast<float>(px[2]) / 255.0f;
                }
            }

            const OnnxRunResult r = run_onnx_model_file_float(model_path, {inp});
            if (!r.ok || !r.executed || r.outputs.empty() || r.outputs[0].data.empty()) {
                return false;
            }
            const auto& out_t = r.outputs[0];
            uint32_t ot_h = tile_h;
            uint32_t ot_w = tile_w;
            if (out_t.shape.size() == 4 && out_t.shape[2] > 0 && out_t.shape[3] > 0) {
                ot_h = static_cast<uint32_t>(out_t.shape[2]);
                ot_w = static_cast<uint32_t>(out_t.shape[3]);
            }
            if (out_t.data.size() < 3u * static_cast<size_t>(ot_w) * ot_h) return false;

            const uint32_t tile_scale = std::max<uint32_t>(1u, ot_w / tile_w);
            if (sr_scale == 0) {
                sr_scale = tile_scale;
                sr_out_w = sr_in_w * sr_scale;
                sr_out_h = sr_in_h * sr_scale;
                const size_t full_n = static_cast<size_t>(sr_out_w) * sr_out_h;
                accum_r.assign(full_n, 0.0f);
                accum_g.assign(full_n, 0.0f);
                accum_b.assign(full_n, 0.0f);
                accum_w.assign(full_n, 0.0f);
            }

            const size_t ot_plane = static_cast<size_t>(ot_w) * ot_h;
            const uint32_t ov_x = eff_overlap_x * sr_scale;
            const uint32_t ov_y = eff_overlap_y * sr_scale;
            const uint32_t dst_x0 = tx0 * sr_scale;
            const uint32_t dst_y0 = ty0 * sr_scale;

            for (uint32_t y = 0; y < ot_h; ++y) {
                const uint32_t gy = dst_y0 + y;
                if (gy >= sr_out_h) break;
                float wy = 1.0f;
                if (ty0 > 0 && y < ov_y && ov_y > 0) wy *= static_cast<float>(y + 1u) / static_cast<float>(ov_y + 1u);
                if (ty0 + tile_h < sr_in_h && y + ov_y >= ot_h && ov_y > 0) {
                    wy *= static_cast<float>(ot_h - y) / static_cast<float>(ov_y + 1u);
                }
                for (uint32_t x = 0; x < ot_w; ++x) {
                    const uint32_t gx = dst_x0 + x;
                    if (gx >= sr_out_w) break;
                    float wx = 1.0f;
                    if (tx0 > 0 && x < ov_x && ov_x > 0) wx *= static_cast<float>(x + 1u) / static_cast<float>(ov_x + 1u);
                    if (tx0 + tile_w < sr_in_w && x + ov_x >= ot_w && ov_x > 0) {
                        wx *= static_cast<float>(ot_w - x) / static_cast<float>(ov_x + 1u);
                    }
                    const float wgt = std::max(1e-3f, wx * wy);
                    const size_t si = static_cast<size_t>(y) * ot_w + x;
                    const size_t di = static_cast<size_t>(gy) * sr_out_w + gx;
                    accum_r[di] += clamp_f(out_t.data[0u * ot_plane + si], 0.0f, 1.0f) * 255.0f * wgt;
                    accum_g[di] += clamp_f(out_t.data[1u * ot_plane + si], 0.0f, 1.0f) * 255.0f * wgt;
                    accum_b[di] += clamp_f(out_t.data[2u * ot_plane + si], 0.0f, 1.0f) * 255.0f * wgt;
                    accum_w[di] += wgt;
                }
            }
        }
    }

    if (sr_out_w == 0 || sr_out_h == 0) return false;
    std::vector<uint8_t> sr_rgba(static_cast<size_t>(sr_out_w) * sr_out_h * 4u, 255);
    for (size_t i = 0; i < static_cast<size_t>(sr_out_w) * sr_out_h; ++i) {
        const float inv = (accum_w[i] > 1e-6f) ? (1.0f / accum_w[i]) : 1.0f;
        sr_rgba[i * 4u + 0] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(accum_r[i] * inv)), 0, 255));
        sr_rgba[i * 4u + 1] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(accum_g[i] * inv)), 0, 255));
        sr_rgba[i * 4u + 2] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(accum_b[i] * inv)), 0, 255));
    }

    std::vector<uint8_t> sr_final;
    resize_rgba_bicubic(sr_rgba.data(), sr_out_w, sr_out_h, sr_final, target_w, target_h);

    std::vector<uint8_t> base_final;
    resize_rgba_bicubic(rgba, width, height, base_final, target_w, target_h);

    const float str = static_cast<float>(std::clamp(strength, 0.0, 1.0));
    out_rgba.resize(static_cast<size_t>(target_w) * target_h * 4u);
    for (size_t i = 0; i < static_cast<size_t>(target_w) * target_h; ++i) {
        const size_t o = i * 4u;
        out_rgba[o + 0] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_final[o + 0] * (1.0f - str) + sr_final[o + 0] * str)), 0, 255));
        out_rgba[o + 1] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_final[o + 1] * (1.0f - str) + sr_final[o + 1] * str)), 0, 255));
        out_rgba[o + 2] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(base_final[o + 2] * (1.0f - str) + sr_final[o + 2] * str)), 0, 255));
        out_rgba[o + 3] = base_final[o + 3];
    }
    return true;
}

bool video_enhance_provider_bridge(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const EnhanceConfig& cfg,
    std::vector<uint8_t>& out_rgba,
    uint32_t& out_width,
    uint32_t& out_height,
    std::string* out_backend
) {
    const EnhanceResult res = enhance_frame_2k_rgba(rgba, width, height, cfg);
    if (!res.ok || res.rgba.empty()) return false;
    out_rgba = std::move(res.rgba);
    out_width = res.out_width;
    out_height = res.out_height;
    if (out_backend) *out_backend = res.backend;
    return true;
}

// ============================================================================
// Object & Person Matting Routing (IS-Net / RVM / MODNet / Guided Saliency CV)
// ============================================================================

std::string resolve_object_isnet_path() {
    std::error_code ec;
    if (const std::string env_p = get_env_directcut("ISNET_ONNX"); !env_p.empty() &&
        fs::exists(utf8_to_path(env_p), ec) && fs::is_regular_file(utf8_to_path(env_p), ec)) {
        return env_p;
    }
    if (const std::string reg_p = resolve_active_model_path("object_matting_onnx"); !reg_p.empty()) {
        return reg_p;
    }
    const fs::path mdir = utf8_to_path(models_cache_dir());
    for (const char* cand : {"isnet-general-use.onnx", "isnet-general-use/model.onnx", "isnet.onnx"}) {
        const fs::path fp = mdir / cand;
        if (fs::exists(fp, ec) && fs::is_regular_file(fp, ec)) {
            return path_to_generic_utf8(fp);
        }
    }
    return {};
}

std::string resolve_person_rvm_path() {
    std::error_code ec;
    if (const std::string env_p = get_env_directcut("RVM_ONNX"); !env_p.empty() &&
        fs::exists(utf8_to_path(env_p), ec) && fs::is_regular_file(utf8_to_path(env_p), ec)) {
        return env_p;
    }
    const fs::path mdir = utf8_to_path(models_cache_dir());
    for (const char* cand : {"rvm-mobilenetv3.onnx", "rvm_mobilenetv3_fp32.onnx", "rvm-mobilenetv3/model.onnx"}) {
        const fs::path fp = mdir / cand;
        if (fs::exists(fp, ec) && fs::is_regular_file(fp, ec)) {
            return path_to_generic_utf8(fp);
        }
    }
    return {};
}

bool run_isnet_object_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<float>& out_prob,
    uint32_t& out_pw,
    uint32_t& out_ph
) {
    if (!rgba || width == 0 || height == 0 || model_path.empty() || !onnx_runtime_available()) return false;
    const OnnxModelIoSpec io = inspect_onnx_model_io(model_path);
    if (!io.valid || io.input_names.empty() || io.output_names.empty()) return false;

    int in_h = 512, in_w = 512;
    if (!io.input_shapes.empty() && io.input_shapes[0].size() == 4) {
        const auto& s = io.input_shapes[0];
        if (s[2] >= 64 && s[2] <= 1024) in_h = static_cast<int>(s[2]);
        if (s[3] >= 64 && s[3] <= 1024) in_w = static_cast<int>(s[3]);
    }

    const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
    OnnxFloatTensor inp;
    inp.name = io.input_names[0];
    inp.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
    inp.data.resize(3u * plane);

    for (int y = 0; y < in_h; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * height / in_h - 0.5;
        for (int x = 0; x < in_w; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * width / in_w - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear_f(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
            inp.data[0u * plane + idx] = (r / 255.0f) - 0.5f;
            inp.data[1u * plane + idx] = (g / 255.0f) - 0.5f;
            inp.data[2u * plane + idx] = (b / 255.0f) - 0.5f;
        }
    }

    const OnnxRunResult res = run_onnx_model_file_float(model_path, {inp});
    if (!res.ok || !res.executed || res.outputs.empty() || res.outputs[0].data.empty()) return false;

    const auto& t0 = res.outputs[0];
    uint32_t ow = static_cast<uint32_t>(in_w);
    uint32_t oh = static_cast<uint32_t>(in_h);
    if (t0.shape.size() == 4 && t0.shape[2] > 0 && t0.shape[3] > 0) {
        oh = static_cast<uint32_t>(t0.shape[2]);
        ow = static_cast<uint32_t>(t0.shape[3]);
    } else if (t0.shape.size() == 3 && t0.shape[1] > 0 && t0.shape[2] > 0) {
        oh = static_cast<uint32_t>(t0.shape[1]);
        ow = static_cast<uint32_t>(t0.shape[2]);
    }
    const size_t n = static_cast<size_t>(ow) * oh;
    if (t0.data.size() < n) return false;

    float min_v = t0.data[0], max_v = t0.data[0];
    for (size_t i = 0; i < n; ++i) {
        min_v = std::min(min_v, t0.data[i]);
        max_v = std::max(max_v, t0.data[i]);
    }
    out_prob.resize(n);
    const bool already_unit = (min_v >= -0.05f && max_v <= 1.05f);
    if (already_unit) {
        for (size_t i = 0; i < n; ++i) out_prob[i] = clamp_f(t0.data[i], 0.0f, 1.0f);
    } else {
        const float span = std::max(1e-5f, max_v - min_v);
        for (size_t i = 0; i < n; ++i) out_prob[i] = clamp_f((t0.data[i] - min_v) / span, 0.0f, 1.0f);
    }
    out_pw = ow;
    out_ph = oh;
    return true;
}

bool run_rvm_person_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<float>& out_prob,
    uint32_t& out_pw,
    uint32_t& out_ph
) {
    if (!rgba || width == 0 || height == 0 || model_path.empty() || !onnx_runtime_available()) return false;
    const OnnxModelIoSpec io = inspect_onnx_model_io(model_path);
    if (!io.valid || io.input_names.empty() || io.output_names.empty()) return false;

    int in_h = 512, in_w = 512;
    if (!io.input_shapes.empty() && io.input_shapes[0].size() == 4) {
        const auto& s = io.input_shapes[0];
        if (s[2] >= 64 && s[2] <= 1024) in_h = static_cast<int>(s[2]);
        if (s[3] >= 64 && s[3] <= 1024) in_w = static_cast<int>(s[3]);
    } else {
        const uint32_t long_e = std::max(width, height);
        const double sc = long_e > 0 ? (512.0 / static_cast<double>(long_e)) : 1.0;
        in_w = std::clamp(static_cast<int>(std::lround(width * sc)), 64, 512);
        in_h = std::clamp(static_cast<int>(std::lround(height * sc)), 64, 512);
    }

    const size_t plane = static_cast<size_t>(in_w) * static_cast<size_t>(in_h);
    std::vector<OnnxFloatTensor> inputs;
    inputs.reserve(io.input_names.size());

    OnnxFloatTensor src_t;
    src_t.name = io.input_names[0];
    src_t.shape = {1, 3, static_cast<int64_t>(in_h), static_cast<int64_t>(in_w)};
    src_t.data.resize(3u * plane);
    for (int y = 0; y < in_h; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * height / in_h - 0.5;
        for (int x = 0; x < in_w; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * width / in_w - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear_f(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * static_cast<size_t>(in_w) + static_cast<size_t>(x);
            src_t.data[0u * plane + idx] = r / 255.0f;
            src_t.data[1u * plane + idx] = g / 255.0f;
            src_t.data[2u * plane + idx] = b / 255.0f;
        }
    }
    inputs.push_back(std::move(src_t));

    // Populate recurrent state inputs (r1i..r4i) and downsample_ratio if RVM exposes multi-input signature.
    for (size_t i = 1; i < io.input_names.size(); ++i) {
        OnnxFloatTensor extra_t;
        extra_t.name = io.input_names[i];
        const std::string low_n = to_lower_ascii(extra_t.name);
        if (low_n.find("downsample") != std::string::npos || low_n.find("ratio") != std::string::npos) {
            extra_t.shape = {1};
            extra_t.data = {0.5f};
        } else {
            extra_t.shape = {1, 1, 1, 1};
            extra_t.data = {0.0f};
        }
        inputs.push_back(std::move(extra_t));
    }

    const OnnxRunResult res = run_onnx_model_file_float(model_path, inputs);
    if (!res.ok || !res.executed || res.outputs.empty()) return false;

    const OnnxFloatTensor* pha = nullptr;
    for (const auto& o : res.outputs) {
        if (to_lower_ascii(o.name).find("pha") != std::string::npos) {
            pha = &o;
            break;
        }
    }
    if (!pha) {
        pha = (res.outputs.size() >= 2 && res.outputs[1].shape.size() == 4 && res.outputs[1].shape[1] == 1)
            ? &res.outputs[1]
            : &res.outputs[0];
    }
    uint32_t ow = static_cast<uint32_t>(in_w);
    uint32_t oh = static_cast<uint32_t>(in_h);
    if (pha->shape.size() == 4 && pha->shape[2] > 0 && pha->shape[3] > 0) {
        oh = static_cast<uint32_t>(pha->shape[2]);
        ow = static_cast<uint32_t>(pha->shape[3]);
    }
    const size_t n = static_cast<size_t>(ow) * oh;
    if (pha->data.size() < n) return false;

    out_prob.resize(n);
    for (size_t i = 0; i < n; ++i) {
        out_prob[i] = clamp_f(pha->data[i], 0.0f, 1.0f);
    }
    out_pw = ow;
    out_ph = oh;
    return true;
}

bool subject_matte_provider_bridge(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double threshold,
    double feather,
    double erode,
    const char* subject_type,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
) {
    const std::string stype = (subject_type && *subject_type) ? std::string(subject_type) : std::string("person");
    return compute_subject_matte_alpha(rgba, width, height, threshold, feather, erode, stype, out_alpha, out_backend);
}

} // namespace

// ============================================================================
// Stabilization Public API
// ============================================================================

std::string stabilize_cache_dir() {
    const fs::path dir = utf8_to_path(ai_cache_root()) / "Stabilize";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return path_to_generic_utf8(dir);
}

std::string stabilize_cache_path_for(const std::string& media_path_or_key) {
    if (media_path_or_key.empty()) return {};
    const fs::path in_p = utf8_to_path(media_path_or_key);
    std::error_code ec;
    if (media_path_or_key.size() >= 5 &&
        media_path_or_key.compare(media_path_or_key.size() - 5, 5, ".stab") == 0) {
        return media_path_or_key;
    }
    const bool is_media = fs::exists(in_p, ec) && fs::is_regular_file(in_p, ec);
    const std::string key = is_media ? media_file_stamp_key(media_path_or_key) : media_path_or_key;
    return path_to_generic_utf8(utf8_to_path(stabilize_cache_dir()) / (key + ".stab"));
}

bool save_stabilize_cache(const StabilizeCacheData& cache, const std::string& out_path) {
    const std::string dst_str = !out_path.empty()
        ? out_path
        : (!cache.cache_path.empty() ? cache.cache_path : stabilize_cache_path_for(cache.stamp_key));
    if (dst_str.empty()) return false;

    const fs::path dst_p = utf8_to_path(dst_str);
    std::error_code ec;
    fs::create_directories(dst_p.parent_path(), ec);

    nlohmann::json motions_j = nlohmann::json::array();
    for (const auto& m : cache.motions) {
        motions_j.push_back({
            {"t", m.time_sec},
            {"dx", m.dx},
            {"dy", m.dy},
            {"dTheta", m.d_theta},
            {"dScale", m.d_scale},
            {"inliers", m.inliers}
        });
    }
    nlohmann::json root = {
        {"version", cache.version},
        {"mediaPath", cache.media_path},
        {"stampKey", cache.stamp_key},
        {"analysisWidth", cache.analysis_width},
        {"analysisHeight", cache.analysis_height},
        {"fps", cache.fps},
        {"duration", cache.duration_sec},
        {"motions", std::move(motions_j)}
    };

    static std::atomic<uint64_t> seq{0};
    const fs::path tmp_p = dst_p.parent_path() /
        utf8_to_path(dst_p.filename().string() + ".tmp." + std::to_string(seq.fetch_add(1, std::memory_order_relaxed)));
    {
        std::ofstream ofs(tmp_p, std::ios::binary | std::ios::trunc);
        if (!ofs) return false;
        ofs << root.dump() << "\n";
        ofs.flush();
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp_p, ec);
            return false;
        }
    }
    fs::remove(dst_p, ec);
    ec.clear();
    fs::rename(tmp_p, dst_p, ec);
    if (ec) {
        fs::copy_file(tmp_p, dst_p, fs::copy_options::overwrite_existing, ec);
        fs::remove(tmp_p, ec);
        return !ec;
    }
    return true;
}

bool load_stabilize_cache(const std::string& path_or_key, StabilizeCacheData& out_cache) {
    out_cache = {};
    if (path_or_key.empty()) return false;

    std::error_code ec;
    fs::path p = utf8_to_path(path_or_key);
    if (!(fs::exists(p, ec) && fs::is_regular_file(p, ec) &&
          path_or_key.size() >= 5 && path_or_key.compare(path_or_key.size() - 5, 5, ".stab") == 0)) {
        p = utf8_to_path(stabilize_cache_path_for(path_or_key));
    }
    if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) return false;

    try {
        std::ifstream ifs(p, std::ios::binary);
        if (!ifs) return false;
        nlohmann::json j = nlohmann::json::parse(ifs);
        if (!j.is_object() || !j.contains("motions") || !j["motions"].is_array()) return false;
        out_cache.version = j.value("version", 1);
        out_cache.media_path = j.value("mediaPath", "");
        out_cache.stamp_key = j.value("stampKey", "");
        out_cache.cache_path = path_to_generic_utf8(p);
        out_cache.analysis_width = j.value("analysisWidth", 0u);
        out_cache.analysis_height = j.value("analysisHeight", 0u);
        out_cache.fps = j.value("fps", 30.0);
        out_cache.duration_sec = j.value("duration", 0.0);
        out_cache.motions.reserve(j["motions"].size());
        for (const auto& mj : j["motions"]) {
            if (!mj.is_object()) continue;
            StabilizeFrameMotion m;
            m.time_sec = mj.value("t", 0.0);
            m.dx = mj.value("dx", 0.0);
            m.dy = mj.value("dy", 0.0);
            m.d_theta = mj.value("dTheta", 0.0);
            m.d_scale = mj.value("dScale", 1.0);
            m.inliers = mj.value("inliers", 0);
            out_cache.motions.push_back(m);
        }
        out_cache.ok = !out_cache.motions.empty() && out_cache.analysis_width > 0 && out_cache.analysis_height > 0;
        return out_cache.ok;
    } catch (...) {
        out_cache = {};
        return false;
    }
}

StabilizeFrameMotion estimate_frame_motion_from_pyramids(
    const GrayPyramid& pyr_prev,
    const GrayPyramid& pyr_curr,
    uint32_t width,
    uint32_t height,
    double time_sec,
    uint32_t frame_seed
) {
    StabilizeFrameMotion out;
    out.time_sec = time_sec;
    if (width < 32 || height < 32) return out;

    const std::vector<FeaturePt> corners = extract_grid_corners(pyr_prev[0]);
    if (corners.size() < 4u) return out;

    struct MatchPair {
        double u0, v0;
        double u1, v1;
    };
    const double cx = static_cast<double>(width) * 0.5;
    const double cy = static_cast<double>(height) * 0.5;

    std::vector<MatchPair> matches;
    matches.reserve(corners.size());
    for (const auto& pt : corners) {
        float fx = 0.0f, fy = 0.0f;
        if (!track_lk_single(pyr_prev, pyr_curr, pt.x, pt.y, fx, fy)) continue;
        float bx = 0.0f, by = 0.0f;
        if (!track_lk_single(pyr_curr, pyr_prev, fx, fy, bx, by)) continue;
        const float fb_err = std::hypot(bx - pt.x, by - pt.y);
        if (fb_err <= 1.5f) {
            matches.push_back({
                static_cast<double>(pt.x) - cx,
                static_cast<double>(pt.y) - cy,
                static_cast<double>(fx) - cx,
                static_cast<double>(fy) - cy
            });
        }
    }

    if (matches.size() < 2u) return out;
    if (matches.size() < 4u) {
        std::vector<double> dxs, dys;
        for (const auto& m : matches) {
            dxs.push_back(m.u1 - m.u0);
            dys.push_back(m.v1 - m.v0);
        }
        std::sort(dxs.begin(), dxs.end());
        std::sort(dys.begin(), dys.end());
        out.dx = dxs[dxs.size() / 2u];
        out.dy = dys[dys.size() / 2u];
        out.inliers = static_cast<int>(matches.size());
        return out;
    }

    // RANSAC 2D Similarity Fit: u' = a*u - b*v + tx, v' = b*u + a*v + ty
    std::mt19937 rng(frame_seed * 2654435761u + 12345u);
    std::uniform_int_distribution<size_t> dist(0, matches.size() - 1u);

    constexpr int kRansacIters = 80;
    constexpr double kInlierThreshSq = 4.0; // 2.0 px Euclidean threshold
    int best_inliers = -1;
    double best_err_sum = 1e18;
    double best_a = 1.0, best_b = 0.0, best_tx = 0.0, best_ty = 0.0;

    for (int it = 0; it < kRansacIters; ++it) {
        const size_t i0 = dist(rng);
        size_t i1 = dist(rng);
        if (i0 == i1) i1 = (i0 + 1u) % matches.size();
        const auto& m0 = matches[i0];
        const auto& m1 = matches[i1];

        const double du0 = m1.u0 - m0.u0;
        const double dv0 = m1.v0 - m0.v0;
        const double denom = du0 * du0 + dv0 * dv0;
        if (denom < 4.0) continue;

        const double du1 = m1.u1 - m0.u1;
        const double dv1 = m1.v1 - m0.v1;
        const double a = (du1 * du0 + dv1 * dv0) / denom;
        const double b = (dv1 * du0 - du1 * dv0) / denom;
        const double sc = std::hypot(a, b);
        const double th = std::atan2(b, a);
        if (sc < 0.85 || sc > 1.18 || std::abs(th) > 0.35) continue;

        const double tx = m0.u1 - (a * m0.u0 - b * m0.v0);
        const double ty = m0.v1 - (b * m0.u0 + a * m0.v0);

        int cnt = 0;
        double err_sum = 0.0;
        for (const auto& m : matches) {
            const double pu = a * m.u0 - b * m.v0 + tx;
            const double pv = b * m.u0 + a * m.v0 + ty;
            const double e2 = (pu - m.u1) * (pu - m.u1) + (pv - m.v1) * (pv - m.v1);
            if (e2 <= kInlierThreshSq) {
                ++cnt;
                err_sum += e2;
            }
        }
        if (cnt > best_inliers || (cnt == best_inliers && err_sum < best_err_sum)) {
            best_inliers = cnt;
            best_err_sum = err_sum;
            best_a = a;
            best_b = b;
            best_tx = tx;
            best_ty = ty;
        }
    }

    if (best_inliers < 3) return out;

    // Least-squares refinement over all RANSAC consensus inliers.
    double A[4][4]{};
    double rhs[4]{};
    int ref_cnt = 0;
    for (const auto& m : matches) {
        const double pu = best_a * m.u0 - best_b * m.v0 + best_tx;
        const double pv = best_b * m.u0 + best_a * m.v0 + best_ty;
        const double e2 = (pu - m.u1) * (pu - m.u1) + (pv - m.v1) * (pv - m.v1);
        if (e2 > kInlierThreshSq) continue;
        ++ref_cnt;

        // Row 1: u*a - v*b + 1*tx + 0*ty = u'
        const double r1[4] = {m.u0, -m.v0, 1.0, 0.0};
        // Row 2: v*a + u*b + 0*tx + 1*ty = v'
        const double r2[4] = {m.v0, m.u0, 0.0, 1.0};
        for (int p = 0; p < 4; ++p) {
            for (int q = 0; q < 4; ++q) {
                A[p][q] += r1[p] * r1[q] + r2[p] * r2[q];
            }
            rhs[p] += r1[p] * m.u1 + r2[p] * m.v1;
        }
    }

    double sol[4] = {best_a, best_b, best_tx, best_ty};
    if (ref_cnt >= 3) {
        double solved[4]{};
        if (solve_4x4_linear(A, rhs, solved)) {
            const double sc = std::hypot(solved[0], solved[1]);
            const double th = std::atan2(solved[1], solved[0]);
            if (sc >= 0.85 && sc <= 1.18 && std::abs(th) <= 0.35) {
                std::memcpy(sol, solved, sizeof(sol));
            }
        }
    }

    out.d_scale = std::clamp(std::hypot(sol[0], sol[1]), 0.85, 1.18);
    out.d_theta = std::atan2(sol[1], sol[0]);
    out.dx = sol[2];
    out.dy = sol[3];
    out.inliers = ref_cnt > 0 ? ref_cnt : best_inliers;
    return out;
}

StabilizeFrameMotion estimate_frame_motion_lk_ransac(
    const uint8_t* prev_gray,
    const uint8_t* curr_gray,
    uint32_t width,
    uint32_t height,
    double time_sec,
    uint32_t frame_seed
) {
    if (!prev_gray || !curr_gray || width < 32 || height < 32) {
        StabilizeFrameMotion out; out.time_sec = time_sec; return out;
    }
    return estimate_frame_motion_from_pyramids(
        build_gray_pyramid(prev_gray, width, height),
        build_gray_pyramid(curr_gray, width, height),
        width, height, time_sec, frame_seed
    );
}

StabilizeCacheData stabilize_analyze_video(
    const std::string& media_path,
    bool use_cache,
    uint32_t max_analysis_edge,
    std::atomic<bool>* cancel_flag,
    const std::function<void(double)>& on_progress
) {
    StabilizeCacheData res;
    res.media_path = media_path;
    res.stamp_key = media_file_stamp_key(media_path);
    res.cache_path = stabilize_cache_path_for(media_path);

    if (media_path.empty()) {
        res.error = "Empty media path.";
        return res;
    }

    if (use_cache) {
        StabilizeCacheData cached;
        if (load_stabilize_cache(res.cache_path, cached) && cached.stamp_key == res.stamp_key) {
            if (on_progress) on_progress(1.0);
            return cached;
        }
    }

    AVFormatContext* fmt = nullptr;
    if (avformat_open_input(&fmt, media_path.c_str(), nullptr, nullptr) < 0 || !fmt) {
        res.error = "Failed to open media file for stabilization.";
        return res;
    }
    struct FmtGuard {
        AVFormatContext* f = nullptr;
        ~FmtGuard() { if (f) avformat_close_input(&f); }
    } fmt_guard{fmt};

    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        res.error = "Failed to read stream info for stabilization.";
        return res;
    }
    const int vs_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (vs_idx < 0) {
        res.error = "No video stream found for stabilization.";
        return res;
    }

    AVStream* vs = fmt->streams[vs_idx];
    const AVCodec* dec_codec = avcodec_find_decoder(vs->codecpar->codec_id);
    if (!dec_codec) {
        res.error = "No video decoder found for stabilization.";
        return res;
    }
    AVCodecContext* dec = avcodec_alloc_context3(dec_codec);
    if (dec) dec->thread_count = 0;
    if (!dec || avcodec_parameters_to_context(dec, vs->codecpar) < 0 || avcodec_open2(dec, dec_codec, nullptr) < 0) {
        if (dec) avcodec_free_context(&dec);
        res.error = "Failed to open video decoder for stabilization.";
        return res;
    }
    struct DecGuard {
        AVCodecContext* c = nullptr;
        ~DecGuard() { if (c) avcodec_free_context(&c); }
    } dec_guard{dec};

    const int rot_deg = get_cw_rotation_deg_av(vs->codecpar);
    const uint32_t raw_w = static_cast<uint32_t>(std::max(2, vs->codecpar->width));
    const uint32_t raw_h = static_cast<uint32_t>(std::max(2, vs->codecpar->height));
    const uint32_t cap_edge = std::clamp<uint32_t>(max_analysis_edge > 0 ? max_analysis_edge : 480u, 64u, 480u);
    const uint32_t long_e = std::max(raw_w, raw_h);
    const double scale = (long_e > cap_edge) ? (static_cast<double>(cap_edge) / static_cast<double>(long_e)) : 1.0;
    const uint32_t pre_w = make_even_u32(static_cast<uint32_t>(std::lround(raw_w * scale)));
    const uint32_t pre_h = make_even_u32(static_cast<uint32_t>(std::lround(raw_h * scale)));
    const uint32_t aw = (rot_deg == 90 || rot_deg == 270) ? pre_h : pre_w;
    const uint32_t ah = (rot_deg == 90 || rot_deg == 270) ? pre_w : pre_h;

    const double tb = av_q2d(vs->time_base);
    double fps_val = av_q2d(vs->avg_frame_rate.num > 0 ? vs->avg_frame_rate : vs->r_frame_rate);
    if (!std::isfinite(fps_val) || fps_val < 1.0 || fps_val > 240.0) fps_val = 30.0;
    const double dur_sec = (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0)
        ? static_cast<double>(fmt->duration) / AV_TIME_BASE
        : 0.0;

    res.analysis_width = aw;
    res.analysis_height = ah;
    res.fps = fps_val;
    res.duration_sec = dur_sec;

    AVFrame* frame = av_frame_alloc();
    AVPacket* pkt = av_packet_alloc();
    SwsContext* sws = nullptr;
    AVPixelFormat last_pix_fmt = AV_PIX_FMT_NONE;
    int last_sw = 0, last_sh = 0;

    struct ResGuard {
        AVFrame* f;
        AVPacket* p;
        SwsContext** s;
        ~ResGuard() {
            if (*s) sws_freeContext(*s);
            if (f) av_frame_free(&f);
            if (p) av_packet_free(&p);
        }
    } rguard{frame, pkt, &sws};

    std::vector<uint8_t> pre_gray(static_cast<size_t>(pre_w) * pre_h, 0);
    std::vector<uint8_t> cur_gray(static_cast<size_t>(aw) * ah, 0);
    std::vector<std::vector<uint8_t>> batch_grays;
    std::vector<double> batch_pts;
    batch_grays.reserve(32);
    batch_pts.reserve(32);
    GrayPyramid anchor_pyr{};
    bool has_anchor_pyr = false;
    uint32_t batch_first_idx = 0;
    bool cancelled = false;
    uint32_t frame_idx = 0;

    auto flush_batch = [&]() {
        if (batch_grays.empty()) return;
        stab_fast::process_stabilize_batch_parallel(
            batch_grays, batch_pts, batch_first_idx, has_anchor_pyr, anchor_pyr,
            [aw, ah](const std::vector<uint8_t>& g) { return build_gray_pyramid(g.data(), aw, ah); },
            [aw, ah](const GrayPyramid& pa, const GrayPyramid& pb, double t, uint32_t seed) {
                return estimate_frame_motion_from_pyramids(pa, pb, aw, ah, t, seed);
            },
            res.motions
        );
        has_anchor_pyr = true;
        batch_first_idx += static_cast<uint32_t>(batch_grays.size());
        batch_grays.clear();
        batch_pts.clear();
    };

    auto process_frame = [&](AVFrame* src) {
        if (cancel_flag && cancel_flag->load(std::memory_order_acquire)) { cancelled = true; return; }
        const auto fmt_pix = static_cast<AVPixelFormat>(src->format);
        if (fmt_pix == AV_PIX_FMT_NONE || src->width <= 0 || src->height <= 0) return;
        if (!sws || last_pix_fmt != fmt_pix || last_sw != src->width || last_sh != src->height) {
            if (sws) sws_freeContext(sws);
            sws = sws_getContext(src->width, src->height, fmt_pix, static_cast<int>(pre_w), static_cast<int>(pre_h), AV_PIX_FMT_GRAY8, SWS_BILINEAR, nullptr, nullptr, nullptr);
            last_pix_fmt = fmt_pix; last_sw = src->width; last_sh = src->height;
        }
        if (!sws) return;
        uint8_t* dst_p[4] = {rot_deg == 0 ? cur_gray.data() : pre_gray.data(), nullptr, nullptr, nullptr};
        int dst_ls[4] = {static_cast<int>(pre_w), 0, 0, 0};
        sws_scale(sws, src->data, src->linesize, 0, src->height, dst_p, dst_ls);
        if (rot_deg != 0) {
            uint32_t rw = 0, rh = 0;
            rotate_gray_u8(pre_gray.data(), pre_w, pre_h, rot_deg, cur_gray, rw, rh);
        }
        const int64_t raw_pts = (src->best_effort_timestamp != AV_NOPTS_VALUE) ? src->best_effort_timestamp : src->pts;
        const double pts_sec = (raw_pts != AV_NOPTS_VALUE) ? (raw_pts * tb) : (static_cast<double>(frame_idx) / fps_val);
        batch_grays.push_back(cur_gray);
        batch_pts.push_back(pts_sec);
        ++frame_idx;
        if (batch_grays.size() >= 32u) {
            flush_batch();
            if (on_progress && dur_sec > 1e-4) on_progress(std::clamp(pts_sec / dur_sec, 0.0, 0.98));
        }
    };

    while (!cancelled && av_read_frame(fmt, pkt) >= 0) {
        if (pkt->stream_index == vs_idx && avcodec_send_packet(dec, pkt) >= 0) {
            while (avcodec_receive_frame(dec, frame) >= 0) {
                process_frame(frame);
                av_frame_unref(frame);
                if (cancelled) break;
            }
        }
        av_packet_unref(pkt);
    }
    if (!cancelled) {
        avcodec_send_packet(dec, nullptr);
        while (avcodec_receive_frame(dec, frame) >= 0) {
            process_frame(frame);
            av_frame_unref(frame);
            if (cancelled) break;
        }
        flush_batch();
    }

    if (cancelled || res.motions.empty()) {
        res.ok = false;
        res.error = cancelled ? "Stabilization analysis cancelled." : "No frames decoded for stabilization.";
        return res;
    }

    res.ok = true;
    save_stabilize_cache(res, res.cache_path);
    if (on_progress) on_progress(1.0);
    return res;
}

StabilizeSolution stabilize_solve_path(
    const StabilizeCacheData& stab_cache,
    double smoothness,
    double max_zoom,
    const std::string& method
) {
    StabilizeSolution sol;
    sol.cache_key = stab_cache.stamp_key;
    sol.cache_path = stab_cache.cache_path;
    sol.smoothness = std::clamp(smoothness, 0.0, 1.0);
    sol.max_zoom = std::clamp(max_zoom, 1.0, 2.5);
    sol.method = method.empty() ? "similarity" : method;

    if (!stab_cache.ok || stab_cache.motions.empty() ||
        stab_cache.analysis_width == 0 || stab_cache.analysis_height == 0) {
        sol.error = "Invalid or empty stabilization cache.";
        return sol;
    }

    const size_t n = stab_cache.motions.size();
    const double aw = static_cast<double>(stab_cache.analysis_width);
    const double ah = static_cast<double>(stab_cache.analysis_height);
    const double aspect = aw / ah;

    const bool use_rot = (sol.method != "translation");
    const bool use_scale = (sol.method != "translation");

    // 1. Accumulate raw camera trajectory (dx/aw, dy/ah, d_theta, log(d_scale)).
    std::vector<double> cum_x(n, 0.0), cum_y(n, 0.0), cum_th(n, 0.0), cum_ls(n, 0.0);
    for (size_t i = 1; i < n; ++i) {
        const auto& m = stab_cache.motions[i];
        cum_x[i] = cum_x[i - 1] + m.dx / aw;
        cum_y[i] = cum_y[i - 1] + m.dy / ah;
        cum_th[i] = cum_th[i - 1] + (use_rot ? m.d_theta : 0.0);
        const double ds = use_scale ? std::clamp(m.d_scale, 0.85, 1.18) : 1.0;
        cum_ls[i] = cum_ls[i - 1] + std::log(ds);
    }

    // 2. Gaussian trajectory smoothing controlled by `smoothness` [0..1].
    const int radius = (sol.smoothness <= 1e-4)
        ? 0
        : std::max(1, static_cast<int>(std::lround(sol.smoothness * 30.0)));
    std::vector<double> sm_x(n, 0.0), sm_y(n, 0.0), sm_th(n, 0.0), sm_ls(n, 0.0);

    if (radius == 0) {
        sm_x = cum_x;
        sm_y = cum_y;
        sm_th = cum_th;
        sm_ls = cum_ls;
    } else {
        const double sigma = std::max(1.0, static_cast<double>(radius) * 0.42);
        std::vector<double> kern(static_cast<size_t>(2 * radius + 1), 0.0);
        double ksum = 0.0;
        for (int k = -radius; k <= radius; ++k) {
            const double w = std::exp(-0.5 * (static_cast<double>(k) * k) / (sigma * sigma));
            kern[static_cast<size_t>(k + radius)] = w;
            ksum += w;
        }
        for (double& w : kern) w /= ksum;

        for (size_t i = 0; i < n; ++i) {
            double ax = 0.0, ay = 0.0, ath = 0.0, als = 0.0;
            for (int k = -radius; k <= radius; ++k) {
                const ptrdiff_t j = std::clamp<ptrdiff_t>(static_cast<ptrdiff_t>(i) + k, 0, static_cast<ptrdiff_t>(n) - 1);
                const double w = kern[static_cast<size_t>(k + radius)];
                ax += w * cum_x[static_cast<size_t>(j)];
                ay += w * cum_y[static_cast<size_t>(j)];
                ath += w * cum_th[static_cast<size_t>(j)];
                als += w * cum_ls[static_cast<size_t>(j)];
            }
            sm_x[i] = ax;
            sm_y[i] = ay;
            sm_th[i] = ath;
            sm_ls[i] = als;
        }
    }

    // 3. Compute exact border-safe zoom required for each frame and clamp motion to honor `max_zoom` with 0 black borders.
    auto required_zoom_for = [aspect](double ox, double oy, double theta_rad, double rel_s) -> double {
        const double c = std::cos(theta_rad);
        const double s = std::sin(theta_rad);
        const double half_w = 0.5 * aspect;
        const double half_h = 0.5;
        double max_req = std::max(1.0, rel_s);
        for (int sy_s : {-1, 1}) {
            for (int sx_s : {-1, 1}) {
                const double px = static_cast<double>(sx_s) * half_w - ox * aspect;
                const double py = static_cast<double>(sy_s) * half_h - oy;
                const double rx = px * c + py * s;
                const double ry = -px * s + py * c;
                max_req = std::max(max_req, std::abs(rx) / half_w);
                max_req = std::max(max_req, std::abs(ry) / half_h);
            }
        }
        return max_req * 1.004; // 0.4% sub-pixel bilinear guard against edge bleed
    };

    sol.frames.resize(n);
    double global_req_zoom = 1.0;

    for (size_t i = 0; i < n; ++i) {
        double comp_ox = sm_x[i] - cum_x[i];
        double comp_oy = sm_y[i] - cum_y[i];
        double comp_th = sm_th[i] - cum_th[i];
        double comp_s = std::clamp(std::exp(sm_ls[i] - cum_ls[i]), 0.90, sol.max_zoom);

        double req = required_zoom_for(comp_ox, comp_oy, comp_th, comp_s);
        if (req > sol.max_zoom) {
            // Binary-search radial damping factor alpha in [0..1] so borders stay strictly covered at max_zoom.
            double lo = 0.0, hi = 1.0;
            for (int it = 0; it < 16; ++it) {
                const double mid = 0.5 * (lo + hi);
                const double s_mid = 1.0 + (comp_s - 1.0) * mid;
                if (required_zoom_for(comp_ox * mid, comp_oy * mid, comp_th * mid, s_mid) <= sol.max_zoom) {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            comp_ox *= lo;
            comp_oy *= lo;
            comp_th *= lo;
            comp_s = 1.0 + (comp_s - 1.0) * lo;
            req = required_zoom_for(comp_ox, comp_oy, comp_th, comp_s);
        }

        const double clamped_req = std::clamp(req, 1.0, sol.max_zoom);
        global_req_zoom = std::max(global_req_zoom, clamped_req);

        sol.frames[i].time_sec = stab_cache.motions[i].time_sec;
        sol.frames[i].offset_x = comp_ox;
        sol.frames[i].offset_y = comp_oy;
        sol.frames[i].rotation_deg = comp_th * (180.0 / kPi);
        sol.frames[i].scale = clamped_req;
    }

    // Apply steady global crop zoom (preventing breathing/pumping) while strictly respecting per-frame safety & max_zoom.
    sol.required_zoom = std::clamp(global_req_zoom, 1.0, sol.max_zoom);
    for (auto& f : sol.frames) {
        f.scale = std::max(f.scale, sol.required_zoom);
    }
    sol.ok = true;
    return sol;
}

StabilizeFrameTransform sample_stabilize_transform_at(const StabilizeSolution& sol, double time_sec) {
    StabilizeFrameTransform out;
    if (!sol.ok || sol.frames.empty()) return out;
    out.valid = true;
    if (sol.frames.size() == 1 || time_sec <= sol.frames.front().time_sec) {
        const auto& f = sol.frames.front();
        out.offset_x = f.offset_x;
        out.offset_y = f.offset_y;
        out.rotation_deg = f.rotation_deg;
        out.scale = f.scale;
        return out;
    }
    if (time_sec >= sol.frames.back().time_sec) {
        const auto& f = sol.frames.back();
        out.offset_x = f.offset_x;
        out.offset_y = f.offset_y;
        out.rotation_deg = f.rotation_deg;
        out.scale = f.scale;
        return out;
    }

    auto it = std::lower_bound(
        sol.frames.begin(),
        sol.frames.end(),
        time_sec,
        [](const StabilizeCompensation& a, double t) { return a.time_sec < t; }
    );
    if (it == sol.frames.begin()) {
        const auto& f = sol.frames.front();
        out.offset_x = f.offset_x;
        out.offset_y = f.offset_y;
        out.rotation_deg = f.rotation_deg;
        out.scale = f.scale;
        return out;
    }
    const auto& b = *it;
    const auto& a = *std::prev(it);
    const double span = std::max(1e-9, b.time_sec - a.time_sec);
    const double u = std::clamp((time_sec - a.time_sec) / span, 0.0, 1.0);
    out.offset_x = a.offset_x + (b.offset_x - a.offset_x) * u;
    out.offset_y = a.offset_y + (b.offset_y - a.offset_y) * u;
    out.rotation_deg = a.rotation_deg + (b.rotation_deg - a.rotation_deg) * u;
    out.scale = a.scale + (b.scale - a.scale) * u;
    return out;
}

// ============================================================================
// 2K Enhancement Public API
// ============================================================================

EnhanceResult enhance_frame_2k_rgba(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const EnhanceConfig& cfg,
    const std::string& explicit_model_path
) {
    EnhanceResult res;
    if (!rgba || width == 0 || height == 0) {
        res.error = "Invalid input RGBA frame.";
        return res;
    }

    uint32_t target_w = width;
    uint32_t target_h = height;
    compute_target_2k_dims(width, height, cfg, target_w, target_h);

    const std::string model_path = resolve_realesr_model_path(explicit_model_path);
    if (!model_path.empty() && onnx_runtime_available()) {
        std::vector<uint8_t> onnx_out;
        if (enhance_realesr_onnx_tiled(rgba, width, height, model_path, target_w, target_h, cfg.strength, onnx_out)) {
            res.ok = true;
            res.onnx_executed = true;
            res.backend = "realesr_onnx";
            res.out_width = target_w;
            res.out_height = target_h;
            res.rgba = std::move(onnx_out);
            return res;
        }
    }

    std::vector<uint8_t> base_up;
    resize_rgba_bicubic(rgba, width, height, base_up, target_w, target_h);
    enhance_cpp20_deblock_bilateral_sharpen(base_up.data(), target_w, target_h, cfg.strength, res.rgba);
    res.ok = true;
    res.onnx_executed = false;
    res.backend = "builtin_cpp20_2k";
    res.out_width = target_w;
    res.out_height = target_h;
    return res;
}

// ============================================================================
// Object & Person Matting Routing Public API
// ============================================================================

void compute_object_matte_saliency_cv(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    std::vector<float>& out_prob,
    uint32_t& out_pw,
    uint32_t& out_ph
) {
    const uint32_t long_edge = std::max(width, height);
    const double scale = (long_edge > 192u) ? (192.0 / static_cast<double>(long_edge)) : 1.0;
    const uint32_t sw = std::max<uint32_t>(8u, static_cast<uint32_t>(std::lround(width * scale)));
    const uint32_t sh = std::max<uint32_t>(8u, static_cast<uint32_t>(std::lround(height * scale)));
    const size_t sn = static_cast<size_t>(sw) * sh;

    std::vector<float> sr(sn), sg(sn), sb(sn), guide(sn);
    for (uint32_t y = 0; y < sh; ++y) {
        const double sy = (static_cast<double>(y) + 0.5) * height / sh - 0.5;
        for (uint32_t x = 0; x < sw; ++x) {
            const double sx = (static_cast<double>(x) + 0.5) * width / sw - 0.5;
            float r = 0.0f, g = 0.0f, b = 0.0f;
            sample_rgba_bilinear_f(rgba, width, height, sx, sy, r, g, b);
            const size_t idx = static_cast<size_t>(y) * sw + x;
            sr[idx] = r;
            sg[idx] = g;
            sb[idx] = b;
            guide[idx] = (0.299f * r + 0.587f * g + 0.114f * b) / 255.0f;
        }
    }

    // Sample all 4 outer borders (top, bottom, left, right) to form an object-agnostic background palette.
    struct BgColor { float r, g, b; };
    std::vector<BgColor> bg_palette;
    bg_palette.reserve(128);
    auto push_bg = [&](uint32_t x, uint32_t y) {
        const size_t idx = static_cast<size_t>(y) * sw + x;
        bg_palette.push_back({sr[idx], sg[idx], sb[idx]});
    };
    const uint32_t step_x = std::max<uint32_t>(1u, sw / 24u);
    const uint32_t step_y = std::max<uint32_t>(1u, sh / 24u);
    for (uint32_t x = 0; x < sw; x += step_x) {
        push_bg(x, 0);
        push_bg(x, sh - 1u);
    }
    for (uint32_t y = 0; y < sh; y += step_y) {
        push_bg(0, y);
        push_bg(sw - 1u, y);
    }

    double bg_mean_r = 0.0, bg_mean_g = 0.0, bg_mean_b = 0.0;
    for (const auto& c : bg_palette) {
        bg_mean_r += c.r;
        bg_mean_g += c.g;
        bg_mean_b += c.b;
    }
    const double inv_bg = bg_palette.empty() ? 1.0 : (1.0 / static_cast<double>(bg_palette.size()));
    const float mr = static_cast<float>(bg_mean_r * inv_bg);
    const float mg = static_cast<float>(bg_mean_g * inv_bg);
    const float mb = static_cast<float>(bg_mean_b * inv_bg);

    // Local 11x11 smoothed color field for center-surround contrast saliency.
    const int sal_rad = std::max(2, std::min<int>(6, static_cast<int>(std::min(sw, sh) / 16u)));
    std::vector<float> blur_r(sn), blur_g(sn), blur_b(sn);
    detail::matte_separable_box_blur_f32(sr.data(), blur_r.data(), sw, sh, sal_rad);
    detail::matte_separable_box_blur_f32(sg.data(), blur_g.data(), sw, sh, sal_rad);
    detail::matte_separable_box_blur_f32(sb.data(), blur_b.data(), sw, sh, sal_rad);

    std::vector<float> raw_prob(sn, 0.0f);
    for (uint32_t y = 0; y < sh; ++y) {
        const float ny = (static_cast<float>(y) + 0.5f) / static_cast<float>(sh);
        for (uint32_t x = 0; x < sw; ++x) {
            const float nx = (static_cast<float>(x) + 0.5f) / static_cast<float>(sw);
            const size_t idx = static_cast<size_t>(y) * sw + x;
            const float r = sr[idx], g = sg[idx], b = sb[idx];

            float min_d2 = 1e9f;
            for (const auto& s : bg_palette) {
                const float dr = r - s.r, dg = g - s.g, db = b - s.b;
                const float d2 = dr * dr + dg * dg + db * db;
                if (d2 < min_d2) min_d2 = d2;
            }
            const float d_border = std::sqrt(min_d2);
            const float border_sal = smoothstep_vec(16.0f, 54.0f, d_border);

            const float d_global = std::sqrt((r - mr) * (r - mr) + (g - mg) * (g - mg) + (b - mb) * (b - mb));
            const float global_sal = smoothstep_vec(20.0f, 70.0f, d_global);

            const float d_local = std::sqrt((r - blur_r[idx]) * (r - blur_r[idx]) +
                                            (g - blur_g[idx]) * (g - blur_g[idx]) +
                                            (b - blur_b[idx]) * (b - blur_b[idx]));
            const float local_sal = smoothstep_vec(10.0f, 44.0f, d_local);

            // Symmetric centered object prior (independent of skin tone).
            const float dx = (nx - 0.5f) / 0.44f;
            const float dy = (ny - 0.5f) / 0.44f;
            const float center_prior = smoothstep_vec(1.25f, 0.30f, std::sqrt(dx * dx + dy * dy));

            const float edge_dist = std::min({nx, 1.0f - nx, ny, 1.0f - ny});
            const float inner_gate = smoothstep_vec(0.01f, 0.07f, edge_dist);

            float p = std::max(border_sal, 0.65f * global_sal * (0.45f + 0.55f * center_prior) + 0.25f * local_sal);
            if (border_sal < 0.08f) {
                p *= inner_gate;
            }
            raw_prob[idx] = clamp_f(p, 0.0f, 1.0f);
        }
    }

    const int gf_rad = std::max(1, std::min<int>(4, static_cast<int>(std::min(sw, sh) / 32u)));
    out_prob.assign(sn, 0.0f);
    detail::matte_fast_guided_filter_f32(guide.data(), raw_prob.data(), out_prob.data(), sw, sh, gf_rad, 0.02f);
    out_pw = sw;
    out_ph = sh;
}

bool compute_subject_matte_alpha(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double threshold,
    double feather,
    double erode,
    const std::string& subject_type,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
) {
    out_alpha.clear();
    if (!rgba || width == 0 || height == 0) return false;

    const std::string stype = to_lower_ascii(trim_ascii(subject_type));
    const bool is_object = (stype == "object");

    std::vector<float> prob;
    uint32_t pw = 0, ph = 0;
    std::string backend;

    if (is_object) {
        const std::string isnet_path = resolve_object_isnet_path();
        if (!isnet_path.empty() && onnx_runtime_available()) {
            if (run_isnet_object_onnx(rgba, width, height, isnet_path, prob, pw, ph)) {
                backend = "isnet_onnx";
            }
        }
        if (prob.empty() || pw == 0 || ph == 0) {
            compute_object_matte_saliency_cv(rgba, width, height, prob, pw, ph);
            backend = "builtin_object_cv";
        }
    } else {
        const std::string rvm_path = resolve_person_rvm_path();
        if (!rvm_path.empty() && onnx_runtime_available()) {
            if (run_rvm_person_onnx(rgba, width, height, rvm_path, prob, pw, ph)) {
                backend = "rvm_onnx";
            }
        }
        if (prob.empty() || pw == 0 || ph == 0) {
            const std::string modnet_path = resolve_active_model_path("matting_onnx");
            if (!modnet_path.empty() && onnx_runtime_available()) {
                if (to_lower_ascii(modnet_path).find("rvm") != std::string::npos) {
                    if (run_rvm_person_onnx(rgba, width, height, modnet_path, prob, pw, ph)) {
                        backend = "rvm_onnx";
                    }
                } else if (detail::matte_run_modnet_onnx(rgba, width, height, modnet_path, prob, pw, ph)) {
                    backend = "modnet_onnx";
                }
            }
        }
        if (prob.empty() || pw == 0 || ph == 0) {
            detail::matte_run_portrait_builtin_cv(rgba, width, height, prob, pw, ph);
            backend = "builtin_portrait_cv";
        }
    }
    if (out_backend) *out_backend = backend;

    const size_t pn = static_cast<size_t>(pw) * ph;
    const double res_scale = static_cast<double>(pw) / static_cast<double>(std::max<uint32_t>(1u, width));
    double eff_thresh = threshold;
    int morph_r = 0;
    if (std::abs(erode) > 0.5) {
        const double raw_r = std::clamp(std::abs(erode) / 12.5, 0.0, 4.0) * res_scale;
        if (raw_r >= 0.75) {
            morph_r = std::clamp(static_cast<int>(std::lround(raw_r)), 1, 4);
        } else {
            eff_thresh = std::clamp(threshold + erode * 0.22, 5.0, 95.0);
        }
    }

    const float center = static_cast<float>(std::clamp(eff_thresh / 100.0, 0.05, 0.95));
    const float band = 0.16f;
    for (size_t i = 0; i < pn; ++i) {
        prob[i] = smoothstep_vec(center - band, center + band, prob[i]);
    }

    if (morph_r > 0) {
        std::vector<float> morphed(pn, 0.0f);
        detail::matte_separable_morph_f32(prob.data(), morphed.data(), pw, ph, morph_r, erode > 0.0);
        prob.swap(morphed);
    }

    if (feather > 0.5) {
        const double raw_f = std::clamp(feather / 18.0, 0.0, 5.0) * std::max(0.35, res_scale);
        const int f_rad = std::clamp(static_cast<int>(std::lround(raw_f)), 1, 5);
        std::vector<float> blurred(pn, 0.0f);
        detail::matte_separable_box_blur_f32(prob.data(), blurred.data(), pw, ph, f_rad);
        prob.swap(blurred);
    }

    out_alpha.resize(static_cast<size_t>(width) * height);
    detail::matte_resize_f32_bilinear_to_u8(prob.data(), pw, ph, out_alpha.data(), width, height);
    return true;
}

void register_wave6_ai_providers() {
    register_neural_stem_separator(&run_spleeter_2stems_48k);
    register_neural_tts_provider(&run_neural_tts_synthesize, &list_kokoro_voices);
    register_interactive_matte_provider(&compute_interactive_matte_alpha);
}

void register_ai_media_providers() {
    register_subject_matte_provider(&subject_matte_provider_bridge);
    register_video_enhance_provider(&video_enhance_provider_bridge);
    register_video_stabilize_provider(&video_stabilize_provider_bridge);
    register_wave6_ai_providers();
}

} // namespace directcut
