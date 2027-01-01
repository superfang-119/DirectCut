// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <thread>
#include <vector>

namespace directcut::stab_fast {

/// Optimized Pyramidal Lucas-Kanade single-point tracker:
/// Pre-caches the 81-pixel template intensities AND spatial gradients (gx_a, gy_a) once per pyramid level,
/// eliminating 83% of redundant bilinear gradient sampling inside the 6-iteration Gauss-Newton loop.
template <typename PyramidT>
inline bool track_lk_single_cached(
    const PyramidT& pyr_a,
    const PyramidT& pyr_b,
    float ax,
    float ay,
    float& out_bx,
    float& out_by
) {
    float ux = 0.0f, uy = 0.0f;
    constexpr int kWinR = 4;
    constexpr int kIters = 6;

    for (int lvl = 2; lvl >= 0; --lvl) {
        const auto& la = pyr_a[static_cast<size_t>(lvl)];
        const auto& lb = pyr_b[static_cast<size_t>(lvl)];
        const float scale = 1.0f / static_cast<float>(1 << lvl);
        const float px = ax * scale;
        const float py = ay * scale;

        if (px < 2.0f || py < 2.0f || px >= static_cast<float>(la.w) - 2.0f || py >= static_cast<float>(la.h) - 2.0f) {
            return false;
        }

        std::array<float, 81> patch_a{};
        std::array<float, 81> grad_x{};
        std::array<float, 81> grad_y{};
        float gxx = 0.0f, gyy = 0.0f, gxy = 0.0f;
        int p_idx = 0;
        for (int dy = -kWinR; dy <= kWinR; ++dy) {
            const float sy = py + static_cast<float>(dy);
            for (int dx = -kWinR; dx <= kWinR; ++dx) {
                const float sx = px + static_cast<float>(dx);
                patch_a[static_cast<size_t>(p_idx)] = la.sample(sx, sy);
                float gx = 0.0f, gy = 0.0f;
                la.sample_grad(sx, sy, gx, gy);
                grad_x[static_cast<size_t>(p_idx)] = gx;
                grad_y[static_cast<size_t>(p_idx)] = gy;
                ++p_idx;
                gxx += gx * gx;
                gyy += gy * gy;
                gxy += gx * gy;
            }
        }
        const float det = gxx * gyy - gxy * gxy;
        if (det < 1e-2f) return false;
        const float inv_det = 1.0f / det;

        const float lb_max_x = static_cast<float>(lb.w - 1);
        const float lb_max_y = static_cast<float>(lb.h - 1);
        const uint32_t lb_w = lb.w;
        const float* lb_data = lb.pix.data();

        for (int it = 0; it < kIters; ++it) {
            float bx = 0.0f, by = 0.0f;
            const float base_x = px + ux;
            const float base_y = py + uy;
            // Fast interior path: skip per-pixel clamp when entire 9x9 window lies inside lb.
            const bool inside = (base_x - kWinR >= 0.0f) && (base_y - kWinR >= 0.0f) &&
                                (base_x + kWinR < lb_max_x) && (base_y + kWinR < lb_max_y);
            p_idx = 0;
            if (inside) {
                const int ix0 = static_cast<int>(base_x - kWinR);
                const int iy0 = static_cast<int>(base_y - kWinR);
                const float fx = (base_x - kWinR) - static_cast<float>(ix0);
                const float fy = (base_y - kWinR) - static_cast<float>(iy0);
                const float w00 = (1.0f - fx) * (1.0f - fy);
                const float w10 = fx * (1.0f - fy);
                const float w01 = (1.0f - fx) * fy;
                const float w11 = fx * fy;
                for (int dy = 0; dy <= 2 * kWinR; ++dy) {
                    const float* r0 = lb_data + static_cast<size_t>(iy0 + dy) * lb_w + ix0;
                    const float* r1 = r0 + lb_w;
                    for (int dx = 0; dx <= 2 * kWinR; ++dx) {
                        const float ib = r0[dx] * w00 + r0[dx + 1] * w10 + r1[dx] * w01 + r1[dx + 1] * w11;
                        const float diff = patch_a[static_cast<size_t>(p_idx)] - ib;
                        bx += diff * grad_x[static_cast<size_t>(p_idx)];
                        by += diff * grad_y[static_cast<size_t>(p_idx)];
                        ++p_idx;
                    }
                }
            } else {
                for (int dy = -kWinR; dy <= kWinR; ++dy) {
                    const float sy = base_y + static_cast<float>(dy);
                    for (int dx = -kWinR; dx <= kWinR; ++dx) {
                        const float ib = lb.sample(base_x + static_cast<float>(dx), sy);
                        const float diff = patch_a[static_cast<size_t>(p_idx)] - ib;
                        bx += diff * grad_x[static_cast<size_t>(p_idx)];
                        by += diff * grad_y[static_cast<size_t>(p_idx)];
                        ++p_idx;
                    }
                }
            }
            const float step_x = (gyy * bx - gxy * by) * inv_det;
            const float step_y = (-gxy * bx + gxx * by) * inv_det;
            ux += step_x;
            uy += step_y;
            if (!std::isfinite(ux) || !std::isfinite(uy)) return false;
            if (step_x * step_x + step_y * step_y < 0.001f) break;
        }

        if (lvl > 0) {
            ux *= 2.0f;
            uy *= 2.0f;
        }
    }

    out_bx = ax + ux;
    out_by = ay + uy;
    return out_bx >= 1.0f && out_by >= 1.0f &&
           out_bx <= static_cast<float>(pyr_b[0].w) - 2.0f &&
           out_by <= static_cast<float>(pyr_b[0].h) - 2.0f;
}

/// Runs a batch of gray frames across multiple CPU cores:
/// 1) Builds each frame's 3-level pyramid ONCE (reusing previous batch's tail pyramid = 50% fewer pyramids).
/// 2) Runs deterministic per-pair LK + RANSAC in parallel with identical `frame_seed`.
template <typename PyramidT, typename MotionT, typename BuildPyrFn, typename EstPairFn>
inline void process_stabilize_batch_parallel(
    const std::vector<std::vector<uint8_t>>& grays,
    const std::vector<double>& pts_list,
    uint32_t first_frame_idx,
    bool has_anchor_pyr,
    PyramidT& anchor_pyr,
    BuildPyrFn&& build_pyr,
    EstPairFn&& est_pair,
    std::vector<MotionT>& out_motions
) {
    const size_t n = grays.size();
    if (n == 0) return;

    const unsigned hw = std::thread::hardware_concurrency();
    const size_t n_threads = (hw >= 2 && n >= 4) ? std::min<size_t>({6u, static_cast<size_t>(hw), n}) : 1u;

    std::vector<PyramidT> pyrs(n);
    if (n_threads <= 1u) {
        for (size_t i = 0; i < n; ++i) pyrs[i] = build_pyr(grays[i]);
    } else {
        std::atomic<size_t> cursor{0};
        std::vector<std::thread> workers;
        workers.reserve(n_threads - 1u);
        auto work_pyr = [&]() {
            while (true) {
                const size_t idx = cursor.fetch_add(1, std::memory_order_relaxed);
                if (idx >= n) break;
                pyrs[idx] = build_pyr(grays[idx]);
            }
        };
        for (size_t t = 1; t < n_threads; ++t) workers.emplace_back(work_pyr);
        work_pyr();
        for (auto& th : workers) th.join();
    }

    const size_t pair_start = has_anchor_pyr ? 0u : 1u;
    std::vector<MotionT> batch_out(n);
    if (!has_anchor_pyr) {
        batch_out[0] = MotionT{};
        batch_out[0].time_sec = pts_list[0];
    }

    auto compute_pair = [&](size_t i) {
        const PyramidT& prev_p = (i == 0) ? anchor_pyr : pyrs[i - 1u];
        batch_out[i] = est_pair(prev_p, pyrs[i], pts_list[i], first_frame_idx + static_cast<uint32_t>(i));
    };

    if (n_threads <= 1u || n <= pair_start + 1u) {
        for (size_t i = pair_start; i < n; ++i) compute_pair(i);
    } else {
        std::atomic<size_t> cursor{pair_start};
        std::vector<std::thread> workers;
        workers.reserve(n_threads - 1u);
        auto work_pair = [&]() {
            while (true) {
                const size_t idx = cursor.fetch_add(1, std::memory_order_relaxed);
                if (idx >= n) break;
                compute_pair(idx);
            }
        };
        for (size_t t = 1; t < n_threads; ++t) workers.emplace_back(work_pair);
        work_pair();
        for (auto& th : workers) th.join();
    }

    anchor_pyr = std::move(pyrs.back());
    out_motions.reserve(out_motions.size() + n);
    for (auto& m : batch_out) out_motions.push_back(std::move(m));
}

} // namespace directcut::stab_fast
