// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/types.hpp"
#include <algorithm>
#include <cmath>

namespace directcut {

/// Evaluates transform offset with per-frame dynamic canvas edge-clamping (DC-F40).
/// Prevents black borders during zoom="out", scale=1.0+zoom_from>1, or pan transitions.
inline void apply_transform_offsets_with_edge_clamp(
    const ClipTransform& tf,
    const Clip& clip,
    double local_t,
    double cur_scale,
    double cur_rotation,
    double cur_scale_x,
    double cur_scale_y,
    const auto& eval_curve,
    double& out_offset_x,
    double& out_offset_y
) {
    const double from_s_ref = tf.zoom.has_value() ? tf.zoom->from.value_or(1.0) : tf.scale;
    const double peak_scale = std::max(tf.scale, from_s_ref);
    const bool fills_canvas = (peak_scale > 1.001);
    const double zoom_off_k = (tf.zoom.has_value() && peak_scale > 1.0001)
        ? std::clamp((cur_scale - 1.0) / std::max(1e-4, peak_scale - 1.0), 0.0, 1.0)
        : 1.0;
    if (tf.x_move.has_value()) {
        const auto& xm = *tf.x_move;
        const double f = eval_curve(xm.mode, xm.p1, xm.p2, xm.p3, xm.p4, xm.smooth, local_t);
        out_offset_x = xm.from + (tf.x - xm.from) * f;
    } else {
        out_offset_x = tf.x * zoom_off_k;
    }
    if (tf.y_move.has_value()) {
        const auto& ym = *tf.y_move;
        const double f = eval_curve(ym.mode, ym.p1, ym.p2, ym.p3, ym.p4, ym.smooth, local_t);
        out_offset_y = ym.from + (tf.y - ym.from) * f;
    } else {
        out_offset_y = tf.y * zoom_off_k;
    }
    if (fills_canvas && cur_scale >= 1.0 - 1e-6 &&
        std::abs(cur_rotation) <= 1e-6 &&
        std::abs(cur_scale_x - 1.0) <= 1e-6 && std::abs(cur_scale_y - 1.0) <= 1e-6 &&
        (!clip.mask.has_value() || !clip.mask->on)) {
        const double max_off = std::max(0.0, (cur_scale - 1.0) * 0.5);
        out_offset_x = std::clamp(out_offset_x, -max_off, max_off);
        out_offset_y = std::clamp(out_offset_y, -max_off, max_off);
    }
}

} // namespace directcut
