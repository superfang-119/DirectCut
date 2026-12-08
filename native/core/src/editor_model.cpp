#include "directcut/editor_model.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <unordered_map>

namespace directcut {

EditorModel::EditorModel(Project initial) : project_(std::move(initial)) {
    project_.sanitize();
}

void EditorModel::push_undo(const Project& prev) {
    undo_stack_.push_back(prev);
    if (undo_stack_.size() > kMaxUndoSteps) {
        undo_stack_.erase(undo_stack_.begin());
    }
    redo_stack_.clear();
}

bool EditorModel::mutate(const std::function<void(Project&)>& fn) {
    commit_live();
    Project next = project_;
    fn(next);
    next.sanitize();
    if (next == project_) return false;
    push_undo(project_);
    project_ = std::move(next);
    dirty_ = true;
    return true;
}

void EditorModel::live(const std::function<void(Project&)>& fn) {
    if (!live_snapshot_.has_value()) {
        live_snapshot_ = project_;
    }
    fn(project_);
    project_.sanitize();
    dirty_ = true;
}

bool EditorModel::commit_live() {
    if (!live_snapshot_.has_value()) return false;
    Project base = std::move(*live_snapshot_);
    live_snapshot_.reset();
    if (project_ == base) return false;
    push_undo(base);
    dirty_ = true;
    return true;
}

void EditorModel::discard_live() {
    if (!live_snapshot_.has_value()) return;
    project_ = std::move(*live_snapshot_);
    live_snapshot_.reset();
}

bool EditorModel::undo() {
    discard_live();
    if (undo_stack_.empty()) return false;
    const auto saved_assets = project_.assets;
    redo_stack_.push_back(project_);
    project_ = std::move(undo_stack_.back());
    undo_stack_.pop_back();
    // Preserve imported media library across Undo (matching Editroom).
    for (const auto& a : saved_assets) {
        if (project_.find_asset(a.id) == nullptr) {
            project_.assets.push_back(a);
        }
    }
    dirty_ = true;
    return true;
}

bool EditorModel::redo() {
    discard_live();
    if (redo_stack_.empty()) return false;
    const auto saved_assets = project_.assets;
    undo_stack_.push_back(project_);
    project_ = std::move(redo_stack_.back());
    redo_stack_.pop_back();
    for (const auto& a : saved_assets) {
        if (project_.find_asset(a.id) == nullptr) {
            project_.assets.push_back(a);
        }
    }
    dirty_ = true;
    return true;
}

std::string EditorModel::add_asset(MediaAsset asset) {
    if (asset.id.empty()) asset.id = generate_uuid();
    std::string id = asset.id;
    project_.assets.push_back(std::move(asset));
    dirty_ = true;
    return id;
}

std::string EditorModel::add_clip(Clip clip) {
    if (clip.id.empty()) clip.id = generate_uuid();
    const std::string id = clip.id;
    mutate([&](Project& p) {
        p.clips.push_back(clip);
    });
    return id;
}

std::vector<std::string> EditorModel::split_at(double time, const std::set<std::string>& filter_ids) {
    std::vector<std::string> created_ids;
    mutate([&](Project& p) {
        std::vector<Clip> additions;
        std::unordered_map<std::string, std::string> new_links;
        for (auto& c : p.clips) {
            if (!filter_ids.empty() && !filter_ids.count(c.id)) continue;
            if (time <= c.start + kMinClipDuration || time >= c.end() - kMinClipDuration) continue;

            Clip right = c;
            right.id = generate_uuid();
            if (c.link_id.has_value()) {
                auto it = new_links.find(*c.link_id);
                if (it == new_links.end()) {
                    std::string nl = generate_uuid();
                    new_links[*c.link_id] = nl;
                    right.link_id = nl;
                } else {
                    right.link_id = it->second;
                }
            }
            right.trim_head_to(time);
            right.transition_in.reset();
            c.trim_tail_to(time);

            created_ids.push_back(right.id);
            additions.push_back(std::move(right));
        }
        for (auto& r : additions) p.clips.push_back(std::move(r));
    });
    return created_ids;
}

bool EditorModel::remove_clips(const std::set<std::string>& ids, bool ripple) {
    if (ids.empty()) return false;
    return mutate([&](Project& p) {
        struct Hole { std::string track_id; double start; double duration; };
        std::vector<Hole> holes;
        std::vector<Clip> kept;
        for (const auto& c : p.clips) {
            if (ids.count(c.id)) {
                if (ripple) holes.push_back({c.track_id, c.start, c.duration});
            } else {
                kept.push_back(c);
            }
        }
        if (ripple && !holes.empty()) {
            // Sort holes right-to-left so shifting downstream clips composes cleanly.
            std::sort(holes.begin(), holes.end(), [](const Hole& a, const Hole& b) {
                return a.start > b.start;
            });
            for (const auto& h : holes) {
                for (auto& c : kept) {
                    if (c.track_id == h.track_id && c.start >= h.start + h.duration - kTouchEps) {
                        c.start = std::max(0.0, c.start - h.duration);
                    }
                }
            }
        }
        p.clips = std::move(kept);
    });
}

double EditorModel::sticky_trim_tail(const std::string& clip_id, double target_end) {
    trim_blockers_.clear();
    double applied_end = target_end;

    mutate([&](Project& p) {
        auto it = std::find_if(p.clips.begin(), p.clips.end(), [&](const Clip& c) { return c.id == clip_id; });
        if (it == p.clips.end()) return;

        const double old_end = it->end();
        double min_end = it->start + kMinClipDuration;
        double max_end = target_end;

        // Enforce source length upper bound if asset is known.
        if (it->plays_source() && it->asset_id.has_value()) {
            if (const auto* asset = p.find_asset(*it->asset_id)) {
                const double avail_src = std::max(0.0, asset->duration - it->source_start);
                if (!it->is_ramped()) {
                    max_end = std::min(max_end, it->start + avail_src / it->speed);
                }
            }
        }

        const double clamped_target = std::max(min_end, max_end);
        const double desired_delta = clamped_target - old_end;
        if (std::abs(desired_delta) < 1e-9) {
            applied_end = old_end;
            return;
        }

        // BFS to collect contiguous downstream chain attached to the trimmed clip.
        std::set<std::string> carried;
        std::queue<size_t> q;
        for (size_t i = 0; i < p.clips.size(); ++i) {
            if (p.clips[i].id == clip_id) continue;
            if (p.clips[i].track_id == it->track_id && std::abs(p.clips[i].start - old_end) <= kTouchEps) {
                carried.insert(p.clips[i].id);
                q.push(i);
            }
        }
        while (!q.empty()) {
            const Clip cur = p.clips[q.front()];
            q.pop();
            for (size_t i = 0; i < p.clips.size(); ++i) {
                const auto& cand = p.clips[i];
                if (cand.id == clip_id || carried.count(cand.id)) continue;
                const bool touches_right = (cand.track_id == cur.track_id && std::abs(cand.start - cur.end()) <= kTouchEps);
                const bool is_linked = (cur.link_id.has_value() && cand.link_id == cur.link_id);
                if (touches_right || is_linked) {
                    carried.insert(cand.id);
                    q.push(i);
                }
            }
        }

        auto fits_delta = [&](double d, std::set<std::string>* blockers) -> bool {
            if (blockers) blockers->clear();
            bool ok = true;
            if (d > 0.0) {
                const double new_end = old_end + d;
                for (const auto& st : p.clips) {
                    if (st.id == clip_id || carried.count(st.id)) continue;
                    if (st.track_id != it->track_id) continue;
                    if (st.start >= old_end - kTouchEps && new_end > st.start + kTouchEps) {
                        ok = false;
                        if (blockers) blockers->insert(st.id);
                    }
                }
            }
            for (const auto& moved : p.clips) {
                if (!carried.count(moved.id)) continue;
                const double ns = moved.start + d;
                const double ne = moved.end() + d;
                if (ns < -1e-9) ok = false;
                for (const auto& st : p.clips) {
                    if (st.id == clip_id || carried.count(st.id)) continue;
                    if (st.track_id != moved.track_id) continue;
                    if (ns < st.end() - kTouchEps && ne > st.start + kTouchEps) {
                        ok = false;
                        if (blockers) blockers->insert(st.id);
                    }
                }
            }
            return ok;
        };

        double safe_delta = desired_delta;
        if (!fits_delta(desired_delta, &trim_blockers_)) {
            // 24-step bisection for exact collision stop (matching Editroom TimelineCanvas.swift).
            double lo = 0.0, hi = desired_delta;
            for (int iter = 0; iter < 24; ++iter) {
                const double mid = 0.5 * (lo + hi);
                if (fits_delta(mid, nullptr)) {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            safe_delta = lo;
            fits_delta(desired_delta, &trim_blockers_);
        }

        applied_end = old_end + safe_delta;
        it->trim_tail_to(applied_end);
        for (auto& c : p.clips) {
            if (carried.count(c.id)) {
                c.start = std::max(0.0, c.start + safe_delta);
            }
        }
    });

    return applied_end;
}

namespace {

/// Collects the full transitive downstream closure (same-track clips to the right of any
/// affected clip + their unlocked linked partners + downstream clips on newly reached tracks).
std::set<std::string> collect_ripple_downstream(
    const Project& p,
    const std::set<std::string>& group,
    double touch_eps
) {
    std::unordered_map<std::string, double> track_pivot_end;
    for (const auto& c : p.clips) {
        if (!group.count(c.id)) continue;
        auto it = track_pivot_end.find(c.track_id);
        if (it == track_pivot_end.end() || c.end() > it->second) {
            track_pivot_end[c.track_id] = c.end();
        }
    }

    std::set<std::string> downstream;
    std::queue<size_t> q;
    for (size_t i = 0; i < p.clips.size(); ++i) {
        const auto& c = p.clips[i];
        if (group.count(c.id) || p.is_track_locked(c.track_id)) continue;
        auto it = track_pivot_end.find(c.track_id);
        if (it != track_pivot_end.end() && c.start >= it->second - touch_eps) {
            if (downstream.insert(c.id).second) q.push(i);
        }
    }

    while (!q.empty()) {
        const Clip cur = p.clips[q.front()];
        q.pop();
        for (size_t i = 0; i < p.clips.size(); ++i) {
            const auto& cand = p.clips[i];
            if (group.count(cand.id) || downstream.count(cand.id) || p.is_track_locked(cand.track_id)) continue;
            const bool is_linked = (cur.link_id.has_value() && cand.link_id == cur.link_id);
            const bool is_right_on_track = (cand.track_id == cur.track_id && cand.start >= cur.end() - touch_eps);
            if (is_linked || is_right_on_track) {
                downstream.insert(cand.id);
                q.push(i);
            }
        }
    }
    return downstream;
}

/// Validates and, if blocked by any static/locked clip, 24-step bisects `desired_shift`
/// so that applying `end += shift` to `group` and `start += shift` to `downstream` is
/// guaranteed free of negative starts, sub-minimum durations, or same-track overlaps.
double solve_safe_ripple_shift(
    const Project& p,
    const std::set<std::string>& group,
    const std::set<std::string>& downstream,
    double desired_shift,
    double min_dur,
    double touch_eps
) {
    auto is_safe = [&](double sh) -> bool {
        struct Span { double s; double e; };
        std::unordered_map<std::string, std::vector<Span>> by_track;
        for (const auto& c : p.clips) {
            double ns = c.start;
            double ne = c.end();
            if (group.count(c.id)) {
                ne = c.end() + sh;
                if (ne - ns < min_dur - 1e-6) return false;
            } else if (downstream.count(c.id)) {
                ns = c.start + sh;
                ne = c.end() + sh;
                if (ns < -1e-6) return false;
            }
            by_track[c.track_id].push_back({ns, ne});
        }
        for (auto& kv : by_track) {
            auto& spans = kv.second;
            if (spans.size() < 2) continue;
            std::sort(spans.begin(), spans.end(), [](const Span& a, const Span& b) {
                return a.s < b.s;
            });
            for (size_t i = 1; i < spans.size(); ++i) {
                if (spans[i - 1].e > spans[i].s + touch_eps) return false;
            }
        }
        return true;
    };

    if (is_safe(desired_shift)) return desired_shift;

    double lo = 0.0;
    double hi = desired_shift;
    for (int iter = 0; iter < 24; ++iter) {
        const double mid = 0.5 * (lo + hi);
        if (is_safe(mid)) lo = mid;
        else hi = mid;
    }

    const double fps = std::max(1.0, p.fps);
    const double snapped = (lo >= 0.0)
        ? (std::floor(lo * fps + 1e-6) / fps)
        : (std::ceil(lo * fps - 1e-6) / fps);
    if (std::abs(snapped) > 1e-6 && is_safe(snapped)) return snapped;
    return is_safe(lo) ? lo : 0.0;
}

} // namespace

bool EditorModel::ripple_trim_head(const std::string& clip_id, double target_start) {
    return mutate([&](Project& p) {
        const Clip* main = p.find_clip(clip_id);
        if (!main || p.is_track_locked(main->track_id)) return;

        const double min_dur = std::max(kMinClipDuration, 1.0 / std::max(1.0, p.fps));
        const auto group = p.unlocked_ids(p.linked_ids({clip_id}));
        if (group.empty()) return;

        // Compute allowable delta = target_start - main->start bounded by source bounds and min duration across linked group.
        double desired_delta = p.snap_frame(target_start) - main->start;
        double min_delta = -1e12;
        double max_delta = 1e12;
        for (const auto& c : p.clips) {
            if (!group.count(c.id)) continue;
            max_delta = std::min(max_delta, c.duration - min_dur);
            if (c.plays_source()) {
                min_delta = std::max(min_delta, -c.source_start / std::max(0.05, c.speed));
            }
        }
        const double bounded_delta = std::clamp(desired_delta, min_delta, max_delta);
        if (std::abs(bounded_delta) < 1e-6) return;

        const auto downstream = collect_ripple_downstream(p, group, kTouchEps);
        // Shortening head by +delta shifts group end & downstream by shift = -delta.
        const double safe_shift = solve_safe_ripple_shift(p, group, downstream, -bounded_delta, min_dur, kTouchEps);
        const double applied_delta = -safe_shift;
        if (std::abs(applied_delta) < 1e-6) return;

        // Trim head of each clip in group, then keep left edge flush (zero gap).
        for (auto& c : p.clips) {
            if (!group.count(c.id)) continue;
            const double orig_start = c.start;
            c.trim_head_to(orig_start + applied_delta);
            c.start = std::max(0.0, orig_start);
        }

        for (auto& c : p.clips) {
            if (downstream.count(c.id)) {
                c.start = std::max(0.0, c.start + safe_shift);
            }
        }
    });
}

bool EditorModel::ripple_trim_tail(const std::string& clip_id, double target_end) {
    return mutate([&](Project& p) {
        const Clip* main = p.find_clip(clip_id);
        if (!main || p.is_track_locked(main->track_id)) return;

        const double min_dur = std::max(kMinClipDuration, 1.0 / std::max(1.0, p.fps));
        const auto group = p.unlocked_ids(p.linked_ids({clip_id}));
        if (group.empty()) return;

        double desired_delta = p.snap_frame(target_end) - main->end();
        double min_delta = -1e12;
        double max_delta = 1e12;
        for (const auto& c : p.clips) {
            if (!group.count(c.id)) continue;
            min_delta = std::max(min_delta, min_dur - c.duration);
            if (c.plays_source() && c.asset_id.has_value() && !c.is_ramped()) {
                if (const auto* asset = p.find_asset(*c.asset_id)) {
                    const double avail_src = std::max(0.0, asset->duration - c.source_start);
                    const double max_c_dur = avail_src / std::max(0.05, c.speed);
                    max_delta = std::min(max_delta, max_c_dur - c.duration);
                }
            }
        }
        const double bounded_delta = std::clamp(desired_delta, min_delta, max_delta);
        if (std::abs(bounded_delta) < 1e-6) return;

        const auto downstream = collect_ripple_downstream(p, group, kTouchEps);
        const double safe_shift = solve_safe_ripple_shift(p, group, downstream, bounded_delta, min_dur, kTouchEps);
        if (std::abs(safe_shift) < 1e-6) return;

        for (auto& c : p.clips) {
            if (!group.count(c.id)) continue;
            c.trim_tail_to(c.end() + safe_shift);
        }

        for (auto& c : p.clips) {
            if (downstream.count(c.id)) {
                c.start = std::max(0.0, c.start + safe_shift);
            }
        }
    });
}

bool EditorModel::close_all_gaps(const std::string& track_id) {
    return mutate([&](Project& p) {
        std::vector<size_t> indices;
        for (size_t i = 0; i < p.clips.size(); ++i) {
            if (p.clips[i].track_id == track_id) indices.push_back(i);
        }
        std::sort(indices.begin(), indices.end(), [&](size_t a, size_t b) {
            return p.clips[a].start < p.clips[b].start;
        });
        double cursor = 0.0;
        for (size_t idx : indices) {
            p.clips[idx].start = cursor;
            cursor = p.clips[idx].end();
        }
    });
}

double EditorModel::slip_clip(const std::string& clip_id, double delta_sec) {
    double applied_delta = 0.0;
    if (std::abs(delta_sec) < 1e-9) return 0.0;
    mutate([&](Project& p) {
        const Clip* main = p.find_clip(clip_id);
        if (!main || !main->plays_source()) return;
        const auto group = p.linked_ids({clip_id});
        // Reject if any member of the linked group is on a locked track (prevent A/V desync).
        for (const auto& cid : group) {
            const Clip* mc = p.find_clip(cid);
            if (!mc || p.is_track_locked(mc->track_id)) return;
        }
        double min_delta = -1e12;
        double max_delta = 1e12;
        for (const auto& cid : group) {
            const Clip* mc = p.find_clip(cid);
            if (!mc || !mc->plays_source()) continue;
            min_delta = std::max(min_delta, -mc->source_start);
            if (mc->asset_id.has_value()) {
                if (const auto* asset = p.find_asset(*mc->asset_id); asset && asset->duration > 0.0) {
                    const double src_len = mc->source_length();
                    const double headroom_tail = std::max(0.0, asset->duration - (mc->source_start + src_len));
                    max_delta = std::min(max_delta, headroom_tail);
                }
            }
        }
        if (min_delta > max_delta) return;
        const double clamped = std::clamp(delta_sec, min_delta, max_delta);
        if (std::abs(clamped) < 1e-6) return;
        applied_delta = clamped;
        for (auto& c : p.clips) {
            if (!group.count(c.id) || !c.plays_source()) continue;
            c.source_start = std::max(0.0, c.source_start + clamped);
            if (c.ramp.has_value()) {
                c.ramp->in_from  = std::max(0.0, c.ramp->in_from + clamped);
                c.ramp->in_to    = std::max(c.ramp->in_from, c.ramp->in_to + clamped);
                c.ramp->out_from = std::max(c.ramp->in_to, c.ramp->out_from + clamped);
                c.ramp->out_to   = std::max(c.ramp->out_from, c.ramp->out_to + clamped);
            }
        }
    });
    return applied_delta;
}

} // namespace directcut
