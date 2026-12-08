#pragma once

#include <array>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "directcut/types.hpp"

namespace directcut {

/// Resolves normalized cubic Bezier handles (P1 = handleOut, P2 = handleIn) in [0..1]x[0..1]
/// for a segment spanning k0 -> k1 according to easing preset or explicit bezier handles.
std::pair<std::array<double, 2>, std::array<double, 2>> resolve_segment_bezier_handles(
    const KeyframePoint& k0,
    const KeyframePoint& k1
);

/// Evaluates a sorted keyframe track at clip-local `local_time` using exact cubic Bezier Newton/bisection.
/// Returns `default_value` if track is empty.
double evaluate_keyframe_track(
    const std::vector<KeyframePoint>& track,
    double local_time,
    double default_value
);

/// Evaluates a named keyframe property on a clip at clip-local `local_time`, falling back to `fallback`.
double evaluate_clip_keyframe(
    const Clip& clip,
    const std::string& prop,
    double local_time,
    double fallback
);

/// Splits a single keyframe track at clip-local `split_time` using exact de Casteljau subdivision
/// so both left [0..split_time] and right [0..(dur - split_time)] reproduce the original curve
/// to < 1e-9 accuracy (far tighter than the 1e-6 gate).
struct SplitKeyframesResult {
    std::vector<KeyframePoint> left;
    std::vector<KeyframePoint> right;
};

SplitKeyframesResult split_keyframe_track_de_casteljau(
    const std::vector<KeyframePoint>& track,
    double split_time
);

/// Inserts or updates a keyframe point in `track` (deduplicating points within 1e-4s and keeping sorted order).
void upsert_keyframe_point(std::vector<KeyframePoint>& track, const KeyframePoint& pt);

/// Removes keyframe(s) within `tol_sec` of `time_sec`. Returns number of points removed.
size_t remove_keyframe_at(std::vector<KeyframePoint>& track, double time_sec, double tol_sec = 0.02);

/// Returns default fallback value for each of the 9 standard keyframe properties on `clip`.
double default_clip_property_value(const Clip& clip, const std::string& prop);

} // namespace directcut
