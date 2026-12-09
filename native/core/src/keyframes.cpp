#include "directcut/keyframes.hpp"

#include <algorithm>
#include <cmath>

namespace directcut {

namespace {

inline double cubic_bezier_1d(double p0, double p1, double p2, double p3, double s) {
    const double u = 1.0 - s;
    return u * u * u * p0
         + 3.0 * u * u * s * p1
         + 3.0 * u * s * s * p2
         + s * s * s * p3;
}

inline double cubic_bezier_1d_deriv(double p0, double p1, double p2, double p3, double s) {
    const double u = 1.0 - s;
    return 3.0 * u * u * (p1 - p0)
         + 6.0 * u * s * (p2 - p1)
         + 3.0 * s * s * (p3 - p2);
}

/// Solves B_x(s) = target_x for s in [0..1] where P0.x = 0, P3.x = 1, P1.x = x1 in [0..1], P2.x = x2 in [0..1].
/// Guaranteed monotonic because 0 <= x1, x2 <= 1; combines Newton-Raphson with 50-step bisection fallback.
double solve_bezier_s_for_x(double x1, double x2, double target_x) {
    if (target_x <= 0.0) return 0.0;
    if (target_x >= 1.0) return 1.0;

    double s = target_x;
    for (int i = 0; i < 8; ++i) {
        const double fx = cubic_bezier_1d(0.0, x1, x2, 1.0, s) - target_x;
        if (std::abs(fx) < 1e-13) return std::clamp(s, 0.0, 1.0);
        const double dfx = cubic_bezier_1d_deriv(0.0, x1, x2, 1.0, s);
        if (std::abs(dfx) < 1e-12) break;
        const double next = s - fx / dfx;
        if (next < 0.0 || next > 1.0) break;
        s = next;
    }

    // Guaranteed convergence bisection to < 1e-15.
    double lo = 0.0, hi = 1.0;
    for (int i = 0; i < 52; ++i) {
        const double mid = 0.5 * (lo + hi);
        const double val = cubic_bezier_1d(0.0, x1, x2, 1.0, mid);
        if (val < target_x) lo = mid;
        else hi = mid;
    }
    return 0.5 * (lo + hi);
}

struct Vec2 {
    double x = 0.0;
    double y = 0.0;
};

inline Vec2 lerp2(Vec2 a, Vec2 b, double t) {
    return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t};
}

std::vector<KeyframePoint> sorted_copy(const std::vector<KeyframePoint>& track) {
    std::vector<KeyframePoint> out = track;
    std::stable_sort(out.begin(), out.end(), [](const KeyframePoint& a, const KeyframePoint& b) {
        return a.time < b.time;
    });
    return out;
}

} // namespace

std::pair<std::array<double, 2>, std::array<double, 2>> resolve_segment_bezier_handles(
    const KeyframePoint& k0,
    const KeyframePoint& k1
) {
    const std::string& e = k0.easing;
    if (e == "bezier") {
        std::array<double, 2> h1 = k0.handle_out.value_or(std::array<double, 2>{0.3333333333333333, 0.3333333333333333});
        std::array<double, 2> h2 = k1.handle_in.value_or(std::array<double, 2>{0.6666666666666667, 0.6666666666666667});
        h1[0] = std::clamp(h1[0], -0.5, 1.5);
        h2[0] = std::clamp(h2[0], -0.5, 1.5);
        return {h1, h2};
    }
    if (e == "ease_in" || e == "easeIn") {
        return {{0.42, 0.0}, {1.0, 1.0}};
    }
    if (e == "ease_out" || e == "easeOut") {
        return {{0.0, 0.0}, {0.58, 1.0}};
    }
    if (e == "ease_in_out" || e == "easeInOut" || e == "smooth") {
        return {{0.42, 0.0}, {0.58, 1.0}};
    }
    return {{1.0 / 3.0, 1.0 / 3.0}, {2.0 / 3.0, 2.0 / 3.0}};
}

double evaluate_keyframe_track(
    const std::vector<KeyframePoint>& track,
    double local_time,
    double default_value
) {
    if (track.empty()) return default_value;
    const auto pts = sorted_copy(track);
    if (pts.size() == 1 || local_time <= pts.front().time) return pts.front().value;
    if (local_time >= pts.back().time) return pts.back().value;

    for (size_t i = 0; i + 1 < pts.size(); ++i) {
        const auto& k0 = pts[i];
        const auto& k1 = pts[i + 1];
        if (local_time <= k1.time) {
            const double dt = k1.time - k0.time;
            if (dt <= 1e-12) return k1.value;
            const double ux = std::clamp((local_time - k0.time) / dt, 0.0, 1.0);
            if (k0.easing == "linear" && !k0.handle_out.has_value() && !k1.handle_in.has_value()) {
                return k0.value + (k1.value - k0.value) * ux;
            }
            const auto [h1, h2] = resolve_segment_bezier_handles(k0, k1);
            const double s = solve_bezier_s_for_x(h1[0], h2[0], ux);
            const double uy = cubic_bezier_1d(0.0, h1[1], h2[1], 1.0, s);
            return k0.value + (k1.value - k0.value) * uy;
        }
    }
    return pts.back().value;
}

double default_clip_property_value(const Clip& clip, const std::string& prop) {
    if (prop == "x") return clip.transform.has_value() ? clip.transform->x : 0.0;
    if (prop == "y") return clip.transform.has_value() ? clip.transform->y : 0.0;
    if (prop == "scale") return clip.transform.has_value() ? clip.transform->scale : 1.0;
    if (prop == "scale_x") return clip.transform.has_value() ? clip.transform->scale_x : 1.0;
    if (prop == "scale_y") return clip.transform.has_value() ? clip.transform->scale_y : 1.0;
    if (prop == "rotation") return clip.transform.has_value() ? clip.transform->rotation : 0.0;
    if (prop == "opacity") return 1.0;
    if (prop == "volume") return clip.gain_db;
    if (prop == "blur") return 0.0;
    return 0.0;
}

double evaluate_clip_keyframe(
    const Clip& clip,
    const std::string& prop,
    double local_time,
    double fallback
) {
    if (!clip.keyframes.has_value()) return fallback;
    auto it = clip.keyframes->find(prop);
    if (it == clip.keyframes->end() || it->second.empty()) return fallback;
    return evaluate_keyframe_track(it->second, local_time, fallback);
}

SplitKeyframesResult split_keyframe_track_de_casteljau(
    const std::vector<KeyframePoint>& track,
    double split_time
) {
    SplitKeyframesResult out;
    if (track.empty()) return out;

    const auto pts = sorted_copy(track);

    // Case 1: split_time before or at first keyframe
    if (split_time <= pts.front().time + 1e-12) {
        KeyframePoint left_pt = pts.front();
        left_pt.time = std::max(0.0, split_time);
        left_pt.easing = "linear";
        left_pt.handle_out.reset();
        left_pt.handle_in.reset();
        out.left.push_back(left_pt);

        for (auto kp : pts) {
            kp.time = std::max(0.0, kp.time - split_time);
            out.right.push_back(std::move(kp));
        }
        return out;
    }

    // Case 2: split_time at or after last keyframe
    if (split_time >= pts.back().time - 1e-12) {
        out.left = pts;
        KeyframePoint right_pt = pts.back();
        right_pt.time = 0.0;
        right_pt.easing = "linear";
        right_pt.handle_out.reset();
        right_pt.handle_in.reset();
        out.right.push_back(right_pt);
        return out;
    }

    // Case 3: split_time strictly between pts.front().time and pts.back().time
    for (size_t i = 0; i < pts.size(); ++i) {
        if (std::abs(pts[i].time - split_time) <= 1e-9) {
            // Exact hit on an existing keyframe boundary: strip cross-boundary handles cleanly.
            for (size_t j = 0; j <= i; ++j) out.left.push_back(pts[j]);
            out.left.back().easing = "linear";
            out.left.back().handle_out.reset();
            for (size_t j = i; j < pts.size(); ++j) {
                KeyframePoint rp = pts[j];
                rp.time = std::max(0.0, rp.time - split_time);
                if (j == i) rp.handle_in.reset();
                out.right.push_back(std::move(rp));
            }
            return out;
        }
        if (i + 1 < pts.size() && pts[i].time < split_time && split_time < pts[i + 1].time) {
            // Strictly inside segment [pts[i], pts[i+1]]: exact de Casteljau subdivision!
            const auto& k0 = pts[i];
            const auto& k1 = pts[i + 1];
            const double dt = k1.time - k0.time;
            const double dv = k1.value - k0.value;
            const double ux = std::clamp((split_time - k0.time) / dt, 0.0, 1.0);
            const auto [h1, h2] = resolve_segment_bezier_handles(k0, k1);

            const double s = solve_bezier_s_for_x(h1[0], h2[0], ux);
            const Vec2 p0{0.0, 0.0};
            const Vec2 p1{h1[0], h1[1]};
            const Vec2 p2{h2[0], h2[1]};
            const Vec2 p3{1.0, 1.0};

            // de Casteljau levels
            const Vec2 q0 = lerp2(p0, p1, s);
            const Vec2 q1 = lerp2(p1, p2, s);
            const Vec2 q2 = lerp2(p2, p3, s);
            const Vec2 r0 = lerp2(q0, q1, s);
            const Vec2 r1 = lerp2(q1, q2, s);
            const Vec2 m  = lerp2(r0, r1, s); // exact point at parameter s

            const double v_split = k0.value + dv * m.y;

            // Left segment control points (p0, q0, r0, m) re-normalized to [0..1]x[0..1]
            KeyframePoint k0_left = k0;
            KeyframePoint mid_left;
            mid_left.time = split_time;
            mid_left.value = v_split;
            mid_left.easing = "linear";

            const double sx_l = std::max(1e-12, m.x);
            const bool left_has_curve = std::abs(q0.y) > 1e-9 || std::abs(r0.y - m.y) > 1e-9;
            if (std::abs(dv) > 1e-12 && (std::abs(m.y) > 1e-9 || left_has_curve)) {
                const double sy_l = (std::abs(m.y) > 1e-9) ? m.y : (q0.y >= 0.0 ? 1e-6 : -1e-6);
                k0_left.easing = "bezier";
                k0_left.handle_out = std::array<double, 2>{
                    std::clamp(q0.x / sx_l, -0.5, 1.5),
                    std::clamp(q0.y / sy_l, -10000.0, 10000.0)
                };
                mid_left.handle_in = std::array<double, 2>{
                    std::clamp(r0.x / sx_l, -0.5, 1.5),
                    std::clamp(r0.y / sy_l, -10000.0, 10000.0)
                };
            } else {
                k0_left.easing = "linear";
                k0_left.handle_out.reset();
                mid_left.handle_in.reset();
            }

            // Right segment control points (m, r1, q2, p3) re-normalized to [0..1]x[0..1]
            KeyframePoint mid_right;
            mid_right.time = 0.0;
            mid_right.value = v_split;
            KeyframePoint k1_right = k1;
            k1_right.time = std::max(0.0, k1.time - split_time);

            const double sx_r = std::max(1e-12, 1.0 - m.x);
            const double sy_r_raw = 1.0 - m.y;
            const bool right_has_curve = std::abs(r1.y - m.y) > 1e-9 || std::abs(q2.y - 1.0) > 1e-9;
            if (std::abs(dv) > 1e-12 && (std::abs(sy_r_raw) > 1e-9 || right_has_curve)) {
                const double sy_r = (std::abs(sy_r_raw) > 1e-9) ? sy_r_raw : ((r1.y - m.y) >= 0.0 ? 1e-6 : -1e-6);
                mid_right.easing = "bezier";
                mid_right.handle_out = std::array<double, 2>{
                    std::clamp((r1.x - m.x) / sx_r, -0.5, 1.5),
                    std::clamp((r1.y - m.y) / sy_r, -10000.0, 10000.0)
                };
                k1_right.handle_in = std::array<double, 2>{
                    std::clamp((q2.x - m.x) / sx_r, -0.5, 1.5),
                    std::clamp((q2.y - m.y) / sy_r, -10000.0, 10000.0)
                };
            } else {
                mid_right.easing = "linear";
                mid_right.handle_out.reset();
                k1_right.handle_in.reset();
            }

            for (size_t j = 0; j < i; ++j) out.left.push_back(pts[j]);
            out.left.push_back(std::move(k0_left));
            out.left.push_back(std::move(mid_left));

            out.right.push_back(std::move(mid_right));
            out.right.push_back(std::move(k1_right));
            for (size_t j = i + 2; j < pts.size(); ++j) {
                KeyframePoint rp = pts[j];
                rp.time = std::max(0.0, rp.time - split_time);
                out.right.push_back(std::move(rp));
            }
            return out;
        }
    }
    return out;
}

void upsert_keyframe_point(std::vector<KeyframePoint>& track, const KeyframePoint& pt) {
    bool replaced = false;
    for (auto& existing : track) {
        if (std::abs(existing.time - pt.time) <= 1e-4) {
            existing = pt;
            replaced = true;
            break;
        }
    }
    if (!replaced) track.push_back(pt);
    std::stable_sort(track.begin(), track.end(), [](const KeyframePoint& a, const KeyframePoint& b) {
        return a.time < b.time;
    });
}

size_t remove_keyframe_at(std::vector<KeyframePoint>& track, double time_sec, double tol_sec) {
    const size_t before = track.size();
    track.erase(std::remove_if(track.begin(), track.end(), [&](const KeyframePoint& kp) {
        return std::abs(kp.time - time_sec) <= tol_sec;
    }), track.end());
    return before - track.size();
}

void trim_clip_keyframes_head(
    std::map<std::string, std::vector<KeyframePoint>>& kf_map,
    double delta_sec,
    double new_duration
) {
    if (std::abs(delta_sec) < 1e-12) return;
    for (auto it = kf_map.begin(); it != kf_map.end(); ) {
        if (it->second.empty()) {
            it = kf_map.erase(it);
            continue;
        }
        if (delta_sec > 0.0) {
            auto sp = split_keyframe_track_de_casteljau(it->second, delta_sec);
            it->second = std::move(sp.right);
        } else {
            // Head extended left: shift existing keyframes right by |delta_sec|.
            for (auto& kp : it->second) {
                kp.time = std::clamp(kp.time - delta_sec, 0.0, std::max(0.0, new_duration));
            }
        }
        if (it->second.empty()) it = kf_map.erase(it);
        else ++it;
    }
}

void trim_clip_keyframes_tail(
    std::map<std::string, std::vector<KeyframePoint>>& kf_map,
    double new_duration
) {
    const double dur = std::max(0.0, new_duration);
    for (auto it = kf_map.begin(); it != kf_map.end(); ) {
        if (it->second.empty()) {
            it = kf_map.erase(it);
            continue;
        }
        const auto pts = sorted_copy(it->second);
        if (dur < pts.back().time - 1e-9) {
            auto sp = split_keyframe_track_de_casteljau(pts, dur);
            it->second = std::move(sp.left);
        }
        if (it->second.empty()) it = kf_map.erase(it);
        else ++it;
    }
}

void mirror_clip_keyframes(
    std::map<std::string, std::vector<KeyframePoint>>& kf_map,
    double duration
) {
    const double dur = std::max(0.0, duration);
    for (auto& [_, track] : kf_map) {
        if (track.empty()) continue;
        auto pts = sorted_copy(track);
        std::vector<KeyframePoint> rev;
        rev.reserve(pts.size());
        for (size_t i = pts.size(); i > 0; --i) {
            const auto& cur = pts[i - 1];
            KeyframePoint np;
            np.time = std::clamp(dur - cur.time, 0.0, dur);
            np.value = cur.value;
            if (i >= 2) {
                // Outgoing segment in reversed time corresponds to original segment [i-2 -> i-1] reversed.
                const auto& orig_prev = pts[i - 2];
                const auto [h1, h2] = resolve_segment_bezier_handles(orig_prev, cur);
                np.easing = "bezier";
                np.handle_out = std::array<double, 2>{1.0 - h2[0], 1.0 - h2[1]};
                // Incoming handle for next reversed point will be set when processing i-1.
            } else {
                np.easing = "linear";
            }
            if (i < pts.size()) {
                const auto& orig_next = pts[i];
                const auto [h1, h2] = resolve_segment_bezier_handles(cur, orig_next);
                np.handle_in = std::array<double, 2>{1.0 - h1[0], 1.0 - h1[1]};
            }
            rev.push_back(std::move(np));
        }
        track = std::move(rev);
    }
}

} // namespace directcut
