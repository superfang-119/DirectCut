// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/editor_model.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <queue>
#include <unordered_map>
#include <unordered_set>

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
    redo_stack_.push_back(std::move(project_));
    project_ = std::move(undo_stack_.back());
    undo_stack_.pop_back();
    dirty_ = true;
    return true;
}

bool EditorModel::redo() {
    discard_live();
    if (redo_stack_.empty()) return false;
    undo_stack_.push_back(std::move(project_));
    project_ = std::move(redo_stack_.back());
    redo_stack_.pop_back();
    dirty_ = true;
    return true;
}

std::string EditorModel::add_asset(MediaAsset asset) {
    if (asset.id.empty()) asset.id = generate_uuid();
    std::string id = asset.id;
    auto push_if_missing = [&](Project& snap) {
        if (snap.find_asset(id) == nullptr) snap.assets.push_back(asset);
    };
    // Keep media additions orthogonal to timeline Undo/Redo history without overriding explicit remove_media edits.
    push_if_missing(project_);
    for (auto& snap : undo_stack_) push_if_missing(snap);
    for (auto& snap : redo_stack_) push_if_missing(snap);
    if (live_snapshot_.has_value()) push_if_missing(*live_snapshot_);
    dirty_ = true;
    return id;
}

namespace {

std::string to_upper_ascii(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) {
            ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

double quantize_time(const Project& p, double t) {
    if (!std::isfinite(t) || t <= 0.0) return 0.0;
    return p.is_frame_quantize() ? snap_to_frame(t, p.fps) : t;
}

double effective_min_duration(const Project& p) {
    return p.is_frame_quantize() ? min_frame_duration(p.fps) : EditorModel::kMinClipDuration;
}

std::string main_video_track_id(const Project& p) {
    return p.video_tracks.empty() ? std::string{} : p.video_tracks[0].id;
}

bool is_unlocked_overlay_video_track(const Project& p, const std::string& track_id) {
    if (p.video_tracks.size() <= 1) return false;
    for (size_t i = 1; i < p.video_tracks.size(); ++i) {
        if (p.video_tracks[i].id == track_id) return !p.video_tracks[i].locked;
    }
    return false;
}

/// Collapses `[span_start, span_end)` on main track for unlocked upper video overlays (and their
/// unlocked linked audio partners) and `captions->overrides`.
/// When `remove_contained == true`, overlays/overrides inside `[span_start, span_end)` are trimmed/removed;
/// when `false` (closing an empty gap on main track), overlays/overrides strictly after `span_end` shift left
/// without deleting overlays placed inside the empty gap, clamped against preceding overlays to avoid overlap.
void apply_main_span_collapse_linkage(
    Project& p,
    double span_start,
    double span_end,
    bool remove_contained,
    const std::set<std::string>& exclude_ids
) {
    if (!p.is_linkage()) return;
    const double s0 = quantize_time(p, span_start);
    const double s1 = quantize_time(p, std::max(span_start, span_end));
    const double delta = s1 - s0;
    if (delta <= 1e-7) return;

    const double min_dur = effective_min_duration(p);
    const double eps = EditorModel::kTouchEps;

    std::set<std::string> remove_ids;
    std::set<std::string> remove_links;
    std::unordered_map<std::string, double> shifted_link_delta;

    // Group unlocked overlay clips by track so gap-close clamping can stay strictly non-overlapping.
    std::unordered_map<std::string, std::vector<size_t>> overlay_by_track;
    for (size_t i = 0; i < p.clips.size(); ++i) {
        const auto& c = p.clips[i];
        if (exclude_ids.count(c.id)) continue;
        if (is_unlocked_overlay_video_track(p, c.track_id)) {
            overlay_by_track[c.track_id].push_back(i);
        }
    }

    for (auto& [tid, idxs] : overlay_by_track) {
        (void)tid;
        std::sort(idxs.begin(), idxs.end(), [&](size_t a, size_t b) {
            return p.clips[a].start < p.clips[b].start;
        });

        if (remove_contained) {
            for (size_t idx : idxs) {
                Clip& c = p.clips[idx];
                const double cs = c.start;
                const double ce = c.end();
                if (ce <= s0 + eps) continue;

                if (cs >= s1 - eps) {
                    const double ns = quantize_time(p, cs - delta);
                    const double actual_shift = ns - cs;
                    c.start = ns;
                    if (c.link_id.has_value()) shifted_link_delta[*c.link_id] = actual_shift;
                } else if (cs >= s0 - eps && ce <= s1 + eps) {
                    remove_ids.insert(c.id);
                    if (c.link_id.has_value()) remove_links.insert(*c.link_id);
                } else if (cs >= s0 - eps && ce > s1 + eps) {
                    c.trim_head_to(s1);
                    c.start = s0;
                    c.duration = quantize_time(p, c.duration);
                    if (c.duration < min_dur - 1e-6) {
                        remove_ids.insert(c.id);
                        if (c.link_id.has_value()) remove_links.insert(*c.link_id);
                    }
                } else if (cs < s0 - eps && ce <= s1 + eps) {
                    c.trim_tail_to(s0);
                    c.duration = quantize_time(p, c.duration);
                    if (c.duration < min_dur - 1e-6) {
                        remove_ids.insert(c.id);
                        if (c.link_id.has_value()) remove_links.insert(*c.link_id);
                    }
                } else {
                    // Spans across [s0, s1]: shorten tail by delta to stay synchronized & non-overlapping.
                    const double target_end = quantize_time(p, ce - delta);
                    c.trim_tail_to(std::max(cs + min_dur, target_end));
                    c.duration = quantize_time(p, c.duration);
                    if (c.duration < min_dur - 1e-6) {
                        remove_ids.insert(c.id);
                        if (c.link_id.has_value()) remove_links.insert(*c.link_id);
                    }
                }
            }
        } else {
            double floor_end = 0.0;
            for (size_t idx : idxs) {
                Clip& c = p.clips[idx];
                if (c.start >= s1 - eps) {
                    const double desired = quantize_time(p, c.start - delta);
                    const double ns = std::max(floor_end, desired);
                    const double actual_shift = ns - c.start;
                    c.start = ns;
                    if (c.link_id.has_value()) shifted_link_delta[*c.link_id] = actual_shift;
                }
                floor_end = std::max(floor_end, c.end());
            }
        }
    }

    // Propagate removals/shifts to unlocked linked partners not on main track.
    const std::string main_id = main_video_track_id(p);
    if (!remove_links.empty() || !shifted_link_delta.empty()) {
        for (auto& c : p.clips) {
            if (exclude_ids.count(c.id) || c.track_id == main_id || p.is_track_locked(c.track_id)) continue;
            if (is_unlocked_overlay_video_track(p, c.track_id)) continue;
            if (!c.link_id.has_value()) continue;
            if (remove_links.count(*c.link_id)) {
                remove_ids.insert(c.id);
            } else {
                auto sit = shifted_link_delta.find(*c.link_id);
                if (sit != shifted_link_delta.end()) {
                    c.start = quantize_time(p, c.start + sit->second);
                }
            }
        }
    }

    if (!remove_ids.empty()) {
        p.clips.erase(std::remove_if(p.clips.begin(), p.clips.end(), [&](const Clip& c) {
            return remove_ids.count(c.id) > 0;
        }), p.clips.end());
    }

    if (p.captions.has_value() && !p.captions->overrides.empty()) {
        std::vector<CaptionOverride> next_ov;
        next_ov.reserve(p.captions->overrides.size());
        for (auto ov : p.captions->overrides) {
            if (remove_contained && ov.time >= s0 - eps && ov.time < s1 - eps) {
                continue;
            }
            if (ov.time >= s1 - eps) {
                ov.time = quantize_time(p, ov.time - delta);
                if (ov.end.has_value()) ov.end = quantize_time(p, *ov.end - delta);
                if (ov.words.has_value()) {
                    for (auto& word : *ov.words) {
                        word.start = quantize_time(p, word.start - delta);
                        word.end = quantize_time(p, word.end - delta);
                    }
                }
            } else if (p.is_frame_quantize()) {
                ov.time = quantize_time(p, ov.time);
            }
            next_ov.push_back(std::move(ov));
        }
        p.captions->overrides = std::move(next_ov);
    }
}

/// Shifts unlocked upper video overlays (and their unlocked linked partners) plus `captions->overrides`
/// at/after `pivot` right by `shift > 0`.
void apply_main_shift_right_linkage(
    Project& p,
    double pivot,
    double shift,
    const std::set<std::string>& already_moved_ids
) {
    if (!p.is_linkage() || shift <= 1e-7) return;
    const double piv = quantize_time(p, pivot);
    const double eps = EditorModel::kTouchEps;

    std::set<std::string> moved_links;
    for (auto& c : p.clips) {
        if (already_moved_ids.count(c.id)) continue;
        if (is_unlocked_overlay_video_track(p, c.track_id) && c.start >= piv - eps) {
            c.start = quantize_time(p, c.start + shift);
            if (c.link_id.has_value()) moved_links.insert(*c.link_id);
        }
    }
    if (!moved_links.empty()) {
        const std::string main_id = main_video_track_id(p);
        for (auto& c : p.clips) {
            if (already_moved_ids.count(c.id) || c.track_id == main_id || p.is_track_locked(c.track_id)) continue;
            if (is_unlocked_overlay_video_track(p, c.track_id)) continue;
            if (c.link_id.has_value() && moved_links.count(*c.link_id)) {
                c.start = quantize_time(p, c.start + shift);
            }
        }
    }
    if (p.captions.has_value() && !p.captions->overrides.empty()) {
        for (auto& ov : p.captions->overrides) {
            if (ov.time >= piv - eps) {
                ov.time = quantize_time(p, ov.time + shift);
                if (ov.end.has_value()) ov.end = quantize_time(p, *ov.end + shift);
                if (ov.words.has_value()) {
                    for (auto& word : *ov.words) {
                        word.start = quantize_time(p, word.start + shift);
                        word.end = quantize_time(p, word.end + shift);
                    }
                }
            }
        }
    }
}

/// Closes any remaining gaps on `main_id` (used when `magnetic_timeline == true`),
/// propagating collapsed gap spans to linked overlays and caption overrides if `linkage` is true.
void compact_main_track_magnetic(Project& p) {
    if (!p.is_magnetic_timeline()) return;
    const std::string main_id = main_video_track_id(p);
    if (main_id.empty() || p.is_track_locked(main_id)) return;

    std::vector<size_t> indices;
    for (size_t i = 0; i < p.clips.size(); ++i) {
        if (p.clips[i].track_id == main_id) indices.push_back(i);
    }
    if (indices.empty()) return;

    std::sort(indices.begin(), indices.end(), [&](size_t a, size_t b) {
        return p.clips[a].start < p.clips[b].start;
    });

    // Collect gaps from original layout first so linkage collapses them right-to-left cleanly.
    std::vector<std::pair<double, double>> gaps;
    double cursor = 0.0;
    for (size_t idx : indices) {
        const double st = quantize_time(p, p.clips[idx].start);
        const double dur = std::max(effective_min_duration(p), quantize_time(p, p.clips[idx].duration));
        if (st > cursor + EditorModel::kTouchEps) {
            gaps.emplace_back(cursor, st);
        }
        cursor = std::max(cursor, st) + dur;
    }

    // Apply compact layout on main track.
    double write_cursor = 0.0;
    for (size_t idx : indices) {
        p.clips[idx].start = quantize_time(p, write_cursor);
        if (p.is_frame_quantize()) {
            p.clips[idx].duration = std::max(effective_min_duration(p), quantize_time(p, p.clips[idx].duration));
        }
        write_cursor = p.clips[idx].end();
    }

    if (p.is_linkage() && !gaps.empty()) {
        for (auto it = gaps.rbegin(); it != gaps.rend(); ++it) {
            apply_main_span_collapse_linkage(p, it->first, it->second, /*remove_contained=*/false, {});
        }
    }
}

} // namespace

std::string EditorModel::add_clip(Clip clip) {
    if (clip.id.empty()) clip.id = generate_uuid();
    const std::string id = clip.id;
    mutate([&](Project& p) {
        if (p.is_frame_quantize()) {
            clip.start = snap_to_frame(std::max(0.0, clip.start), p.fps);
            clip.duration = std::max(min_frame_duration(p.fps), snap_to_frame(clip.duration, p.fps));
        }
        p.clips.push_back(clip);
    });
    return id;
}

std::vector<std::string> EditorModel::split_at(double time, const std::set<std::string>& filter_ids) {
    std::vector<std::string> created_ids;
    mutate([&](Project& p) {
        const bool qz = p.is_frame_quantize();
        const double split_t = qz ? snap_to_frame(time, p.fps) : time;
        const double min_dur = effective_min_duration(p);
        std::vector<Clip> additions;
        std::unordered_map<std::string, std::string> new_links;
        for (auto& c : p.clips) {
            if (!filter_ids.empty() && !filter_ids.count(c.id)) continue;
            if (split_t < c.start + min_dur - 1e-6 || split_t > c.end() - min_dur + 1e-6) continue;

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
            right.trim_head_to(split_t);
            right.transition_in.reset();
            c.trim_tail_to(split_t);
            if (qz) {
                right.start = snap_to_frame(right.start, p.fps);
                right.duration = std::max(min_dur, snap_to_frame(right.duration, p.fps));
                c.duration = std::max(min_dur, snap_to_frame(c.duration, p.fps));
            }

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
        const std::string main_id = main_video_track_id(p);
        const bool magnetic_main = p.is_magnetic_timeline() && !main_id.empty() && !p.is_track_locked(main_id);

        struct Hole { std::string track_id; double start; double duration; };
        std::vector<Hole> holes;
        std::vector<Clip> kept;
        for (const auto& c : p.clips) {
            if (ids.count(c.id)) {
                if (ripple || (magnetic_main && c.track_id == main_id)) {
                    holes.push_back({c.track_id, c.start, c.duration});
                }
            } else {
                kept.push_back(c);
            }
        }
        p.clips = std::move(kept);

        if (!holes.empty()) {
            // Sort holes right-to-left so shifting downstream clips & linked overlays composes cleanly.
            std::sort(holes.begin(), holes.end(), [](const Hole& a, const Hole& b) {
                return a.start > b.start;
            });
            for (const auto& h : holes) {
                const double h_start = quantize_time(p, h.start);
                const double h_dur = p.is_frame_quantize()
                    ? std::max(min_frame_duration(p.fps), snap_to_frame(h.duration, p.fps))
                    : h.duration;
                for (auto& c : p.clips) {
                    if (c.track_id == h.track_id && c.start >= h.start + h.duration - kTouchEps) {
                        c.start = quantize_time(p, c.start - h_dur);
                    }
                }
                if (h.track_id == main_id && p.is_linkage()) {
                    apply_main_span_collapse_linkage(p, h_start, h_start + h_dur, /*remove_contained=*/true, {});
                }
            }
        }

        if (magnetic_main) {
            compact_main_track_magnetic(p);
        }
    });
}

double EditorModel::sticky_trim_tail(const std::string& clip_id, double target_end) {
    trim_blockers_.clear();
    double applied_end = target_end;

    mutate([&](Project& p) {
        auto it = std::find_if(p.clips.begin(), p.clips.end(), [&](const Clip& c) { return c.id == clip_id; });
        if (it == p.clips.end()) return;

        const bool qz = p.is_frame_quantize();
        const double min_dur = effective_min_duration(p);
        const double old_end = it->end();
        const double min_end = it->start + min_dur;
        double max_end = qz ? snap_to_frame(target_end, p.fps) : target_end;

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

        if (qz) {
            const double ef = effective_fps(p.fps);
            const double q_end = snap_to_frame(old_end + safe_delta, p.fps);
            double q_delta = q_end - old_end;
            if (!fits_delta(q_delta, nullptr) || old_end + q_delta < min_end - 1e-6) {
                q_delta = (safe_delta >= 0.0)
                    ? (std::floor(safe_delta * ef + 1e-6) / ef)
                    : (std::ceil(safe_delta * ef - 1e-6) / ef);
            }
            if (fits_delta(q_delta, nullptr) && old_end + q_delta >= min_end - 1e-6) {
                safe_delta = q_delta;
            }
        }

        applied_end = quantize_time(p, old_end + safe_delta);
        if (applied_end < min_end - 1e-6) applied_end = min_end;
        it->trim_tail_to(applied_end);
        for (auto& c : p.clips) {
            if (carried.count(c.id)) {
                c.start = quantize_time(p, c.start + (applied_end - old_end));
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

    if (p.is_frame_quantize()) {
        const double ef = effective_fps(p.fps);
        const double snapped = (lo >= 0.0)
            ? (std::floor(lo * ef + 1e-6) / ef)
            : (std::ceil(lo * ef - 1e-6) / ef);
        if (std::abs(snapped) > 1e-6 && is_safe(snapped)) return snapped;
    }
    return is_safe(lo) ? lo : 0.0;
}

} // namespace

bool EditorModel::ripple_trim_head(const std::string& clip_id, double target_start) {
    return mutate([&](Project& p) {
        const Clip* main = p.find_clip(clip_id);
        if (!main || p.is_track_locked(main->track_id)) return;

        const bool qz = p.is_frame_quantize();
        const double min_dur = effective_min_duration(p);
        const std::string main_id = main_video_track_id(p);
        const bool is_main_track = (!main_id.empty() && main->track_id == main_id);
        const double orig_main_start = main->start;
        const double orig_main_end = main->end();

        const auto group = p.unlocked_ids(p.linked_ids({clip_id}));
        if (group.empty()) return;

        // Compute allowable delta = target_start - main->start bounded by source bounds and min duration across linked group.
        double desired_delta = quantize_time(p, target_start) - main->start;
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
            c.start = quantize_time(p, orig_start);
            if (qz) c.duration = std::max(min_dur, snap_to_frame(c.duration, p.fps));
        }

        for (auto& c : p.clips) {
            if (downstream.count(c.id)) {
                c.start = quantize_time(p, c.start + safe_shift);
            }
        }

        if (is_main_track && p.is_linkage()) {
            std::set<std::string> excl = group;
            excl.insert(downstream.begin(), downstream.end());
            if (safe_shift < 0.0) {
                apply_main_span_collapse_linkage(p, orig_main_start, orig_main_start + applied_delta, /*remove_contained=*/true, excl);
            } else {
                apply_main_shift_right_linkage(p, orig_main_end, safe_shift, excl);
            }
        }
    });
}

bool EditorModel::ripple_trim_tail(const std::string& clip_id, double target_end) {
    return mutate([&](Project& p) {
        const Clip* main = p.find_clip(clip_id);
        if (!main || p.is_track_locked(main->track_id)) return;

        const bool qz = p.is_frame_quantize();
        const double min_dur = effective_min_duration(p);
        const std::string main_id = main_video_track_id(p);
        const bool is_main_track = (!main_id.empty() && main->track_id == main_id);
        const double orig_main_end = main->end();

        const auto group = p.unlocked_ids(p.linked_ids({clip_id}));
        if (group.empty()) return;

        double desired_delta = quantize_time(p, target_end) - main->end();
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
            if (qz) c.duration = std::max(min_dur, snap_to_frame(c.duration, p.fps));
        }

        for (auto& c : p.clips) {
            if (downstream.count(c.id)) {
                c.start = quantize_time(p, c.start + safe_shift);
            }
        }

        if (is_main_track && p.is_linkage()) {
            std::set<std::string> excl = group;
            excl.insert(downstream.begin(), downstream.end());
            if (safe_shift < 0.0) {
                apply_main_span_collapse_linkage(p, orig_main_end + safe_shift, orig_main_end, /*remove_contained=*/true, excl);
            } else {
                apply_main_shift_right_linkage(p, orig_main_end, safe_shift, excl);
            }
        }
    });
}

bool EditorModel::close_all_gaps(const std::string& track_id) {
    return mutate([&](Project& p) {
        const std::string main_id = main_video_track_id(p);
        if (p.is_magnetic_timeline() && track_id == main_id && !p.is_track_locked(track_id)) {
            compact_main_track_magnetic(p);
            return;
        }

        const bool qz = p.is_frame_quantize();
        const double min_dur = effective_min_duration(p);
        std::vector<size_t> indices;
        for (size_t i = 0; i < p.clips.size(); ++i) {
            if (p.clips[i].track_id == track_id) indices.push_back(i);
        }
        std::sort(indices.begin(), indices.end(), [&](size_t a, size_t b) {
            return p.clips[a].start < p.clips[b].start;
        });
        double cursor = 0.0;
        for (size_t idx : indices) {
            p.clips[idx].start = quantize_time(p, cursor);
            if (qz) {
                p.clips[idx].duration = std::max(min_dur, snap_to_frame(p.clips[idx].duration, p.fps));
            }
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
        double req_delta = delta_sec;
        if (p.is_frame_quantize()) {
            const double ef = effective_fps(p.fps);
            req_delta = std::round(delta_sec * ef) / ef;
        }
        const double clamped = std::clamp(req_delta, min_delta, max_delta);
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

std::string EditorModel::merge_clips(
    const std::vector<std::string>& clip_ids,
    std::string* out_error,
    bool* out_linked_audio_merged
) {
    if (out_error) out_error->clear();
    if (out_linked_audio_merged) *out_linked_audio_merged = false;

    auto fail = [&](const std::string& msg) -> std::string {
        if (out_error) *out_error = msg;
        return {};
    };

    if (clip_ids.size() < 2) {
        return fail("Need at least 2 clips to merge.");
    }

    const Project& cur = project_;
    std::vector<const Clip*> selected;
    std::unordered_set<std::string> seen_ids;
    for (const auto& raw_id : clip_ids) {
        const Clip* found = cur.find_clip(raw_id);
        if (!found) {
            const std::string up = to_upper_ascii(raw_id);
            for (const auto& c : cur.clips) {
                if (to_upper_ascii(c.id) == up) {
                    found = &c;
                    break;
                }
            }
        }
        if (!found) return fail("Clip not found: " + raw_id);
        if (seen_ids.insert(found->id).second) selected.push_back(found);
    }
    if (selected.size() < 2) {
        return fail("Need at least 2 distinct clips to merge.");
    }

    std::stable_sort(selected.begin(), selected.end(), [](const Clip* a, const Clip* b) {
        return a->start < b->start;
    });

    const Clip& head = *selected.front();
    if (cur.is_track_locked(head.track_id)) {
        return fail("Track is locked.");
    }

    const double ef = effective_fps(cur.fps);
    const double tl_tol = std::max(1e-3, 0.5 / ef);
    const double src_tol = std::max(0.05, 1.5 / ef);

    auto validate_chain = [&](const std::vector<const Clip*>& chain, std::string& err) -> bool {
        if (chain.size() < 2) {
            err = "Need at least 2 clips to merge.";
            return false;
        }
        const Clip& first = *chain.front();
        if (cur.is_track_locked(first.track_id)) {
            err = "Track is locked.";
            return false;
        }
        for (size_t i = 0; i < chain.size(); ++i) {
            const Clip& c = *chain[i];
            if (c.track_id != first.track_id) {
                err = "All clips to merge must be on the same track.";
                return false;
            }
            if (c.kind != first.kind) {
                err = "All clips to merge must have the same clip kind.";
                return false;
            }
            if (c.is_freeze() != first.is_freeze()) {
                err = "Cannot merge freeze-frame clips with regular clips.";
                return false;
            }
            if (clip_uses_source(first.kind)) {
                if (!c.asset_id.has_value() || !first.asset_id.has_value() || *c.asset_id != *first.asset_id) {
                    err = "All source clips to merge must reference the same media asset.";
                    return false;
                }
            }
            if (std::abs(c.speed - first.speed) > 1e-4 || c.is_reversed() != first.is_reversed()) {
                err = "All clips to merge must have matching speed and direction.";
                return false;
            }
            if (c.is_ramped() || first.is_ramped()) {
                err = "Cannot merge clips with speed ramps.";
                return false;
            }
            if (i > 0) {
                const Clip& prev = *chain[i - 1];
                if (std::abs(prev.end() - c.start) > tl_tol) {
                    err = "Clips are not contiguous on the timeline.";
                    return false;
                }
                if (prev.plays_source()) {
                    const double prev_src_end = prev.source_time_at(prev.end());
                    if (std::abs(prev_src_end - c.source_start) > src_tol) {
                        err = "Source timestamps are not contiguous.";
                        return false;
                    }
                }
            }
        }
        return true;
    };

    std::string val_err;
    if (!validate_chain(selected, val_err)) {
        return fail(val_err);
    }

    // Check if every clip has a paired contiguous linked audio slice on an unlocked audio track.
    std::vector<const Clip*> linked_audio;
    bool can_merge_linked_audio = false;
    if (head.kind != ClipKind::Audio) {
        bool all_have_partner = true;
        std::unordered_set<std::string> seen_audio_ids;
        for (const Clip* mc : selected) {
            if (!mc->link_id.has_value() || mc->link_id->empty()) {
                all_have_partner = false;
                break;
            }
            const Clip* partner = nullptr;
            for (const auto& cand : cur.clips) {
                if (cand.id == mc->id || seen_ids.count(cand.id)) continue;
                if (cand.kind == ClipKind::Audio && cand.link_id == mc->link_id && !cur.is_track_locked(cand.track_id)) {
                    partner = &cand;
                    break;
                }
            }
            if (!partner || !seen_audio_ids.insert(partner->id).second) {
                all_have_partner = false;
                break;
            }
            linked_audio.push_back(partner);
        }
        if (all_have_partner && linked_audio.size() == selected.size()) {
            std::stable_sort(linked_audio.begin(), linked_audio.end(), [](const Clip* a, const Clip* b) {
                return a->start < b->start;
            });
            std::string audio_err;
            if (validate_chain(linked_audio, audio_err)) {
                can_merge_linked_audio = true;
            }
        }
    }

    auto build_merged = [](const std::vector<const Clip*>& pieces, const Project& p) -> Clip {
        Clip merged = *pieces.front();
        const Clip& tail = *pieces.back();
        const bool qz = p.is_frame_quantize();
        const double min_dur = effective_min_duration(p);
        const double m_start = qz ? snap_to_frame(std::max(0.0, merged.start), p.fps) : std::max(0.0, merged.start);
        const double m_end = qz ? snap_to_frame(std::max(m_start, tail.end()), p.fps) : std::max(m_start, tail.end());
        merged.start = m_start;
        merged.duration = std::max(min_dur, qz ? snap_to_frame(m_end - m_start, p.fps) : (m_end - m_start));
        merged.fade_out = tail.fade_out;
        merged.fade_out_curve = tail.fade_out_curve;
        merged.clamp_fades();

        std::map<std::string, std::vector<KeyframePoint>> merged_kf;
        for (const Clip* piece : pieces) {
            if (!piece->keyframes.has_value()) continue;
            const double offset = piece->start - merged.start;
            for (const auto& [prop, pts] : *piece->keyframes) {
                auto& dst = merged_kf[prop];
                for (KeyframePoint kp : pts) {
                    kp.time = std::clamp(kp.time + offset, 0.0, merged.duration);
                    if (!dst.empty() &&
                        std::abs(dst.back().time - kp.time) <= 1e-4 &&
                        std::abs(dst.back().value - kp.value) <= 1e-5) {
                        continue;
                    }
                    dst.push_back(std::move(kp));
                }
            }
        }
        if (!merged_kf.empty()) {
            for (auto& [_, pts] : merged_kf) {
                std::stable_sort(pts.begin(), pts.end(), [](const KeyframePoint& a, const KeyframePoint& b) {
                    return a.time < b.time;
                });
            }
            merged.keyframes = std::move(merged_kf);
        } else {
            merged.keyframes.reset();
        }
        if (merged.transform.has_value()) {
            merged.transform->fit(merged.duration);
        }
        bool same_studio_lineage = true;
        for (size_t i = 1; i < pieces.size(); ++i) {
            if (pieces[i]->studio_shot_id != merged.studio_shot_id ||
                pieces[i]->studio_take_id != merged.studio_take_id) {
                same_studio_lineage = false;
                break;
            }
        }
        if (!same_studio_lineage) {
            merged.studio_shot_id.reset();
            merged.studio_take_id.reset();
        }
        return merged;
    };

    const std::string merged_id = head.id;
    std::unordered_set<std::string> remove_set = seen_ids;
    std::vector<std::string> audio_id_order;
    if (can_merge_linked_audio) {
        for (const Clip* ac : linked_audio) {
            remove_set.insert(ac->id);
            audio_id_order.push_back(ac->id);
        }
    }
    std::vector<std::string> main_id_order;
    main_id_order.reserve(selected.size());
    for (const Clip* mc : selected) main_id_order.push_back(mc->id);

    const bool did_merge = mutate([&](Project& p) {
        std::vector<const Clip*> main_ptrs;
        main_ptrs.reserve(main_id_order.size());
        for (const auto& cid : main_id_order) {
            const Clip* mc = p.find_clip(cid);
            if (!mc) return;
            main_ptrs.push_back(mc);
        }
        Clip merged_main = build_merged(main_ptrs, p);

        std::optional<Clip> merged_audio;
        std::set<std::string> old_links;
        for (const Clip* mc : main_ptrs) {
            if (mc->link_id.has_value()) old_links.insert(*mc->link_id);
        }

        if (can_merge_linked_audio) {
            std::vector<const Clip*> audio_ptrs;
            audio_ptrs.reserve(audio_id_order.size());
            for (const auto& aid : audio_id_order) {
                const Clip* ac = p.find_clip(aid);
                if (ac) audio_ptrs.push_back(ac);
            }
            if (audio_ptrs.size() == main_ptrs.size()) {
                Clip ma = build_merged(audio_ptrs, p);
                const std::string lid = (merged_main.link_id.has_value() && !merged_main.link_id->empty())
                    ? *merged_main.link_id
                    : generate_uuid();
                merged_main.link_id = lid;
                ma.link_id = lid;
                merged_audio = std::move(ma);
            }
        }
        if (!merged_audio.has_value()) {
            merged_main.link_id.reset();
        }

        p.clips.erase(std::remove_if(p.clips.begin(), p.clips.end(), [&](const Clip& c) {
            return remove_set.count(c.id) > 0;
        }), p.clips.end());

        // Clear any orphaned single-member link_id left behind when only main clips merged.
        if (!merged_audio.has_value() && !old_links.empty()) {
            std::unordered_map<std::string, int> lcnt;
            for (const auto& c : p.clips) {
                if (c.link_id.has_value() && old_links.count(*c.link_id)) lcnt[*c.link_id] += 1;
            }
            for (auto& c : p.clips) {
                if (c.link_id.has_value() && old_links.count(*c.link_id) && lcnt[*c.link_id] < 2) {
                    c.link_id.reset();
                }
            }
        }

        p.clips.push_back(std::move(merged_main));
        if (merged_audio.has_value()) {
            p.clips.push_back(std::move(*merged_audio));
        }
    });

    if (!did_merge) {
        return fail("Failed to commit clip merge.");
    }
    if (out_linked_audio_merged) {
        *out_linked_audio_merged = can_merge_linked_audio;
    }
    return merged_id;
}

bool EditorModel::reverse_clip(const std::string& clip_id) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        double asset_dur = 0.0;
        if (c->asset_id.has_value()) {
            if (const auto* asset = p.find_asset(*c->asset_id)) {
                asset_dur = asset->duration;
            }
        }
        *c = c->reversed_from(asset_dur);
    });
}

std::string EditorModel::add_clip_mask(const std::string& clip_id, ClipMaskItem item) {
    if (item.id.empty()) item.id = generate_uuid();
    std::string created_id;
    mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!c->masks.has_value()) c->masks = std::vector<ClipMaskItem>{};
        for (const auto& existing : *c->masks) {
            if (existing.id == item.id) {
                item.id = generate_uuid();
                break;
            }
        }
        created_id = item.id;
        c->masks->push_back(std::move(item));
    });
    return created_id;
}

bool EditorModel::update_clip_mask(
    const std::string& clip_id,
    const std::string& mask_id,
    const std::function<void(ClipMaskItem&)>& fn
) {
    if (!fn) return false;
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id) || !c->masks.has_value()) return;
        for (auto& m : *c->masks) {
            if (m.id == mask_id) {
                fn(m);
                if (m.id.empty()) m.id = mask_id;
                break;
            }
        }
    });
}

bool EditorModel::set_clip_masks(const std::string& clip_id, std::optional<std::vector<ClipMaskItem>> masks) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!masks.has_value() || masks->empty()) {
            c->masks.reset();
            if (c->keyframes.has_value()) {
                for (auto it = c->keyframes->begin(); it != c->keyframes->end(); ) {
                    if (it->first.rfind("mask:", 0) == 0) it = c->keyframes->erase(it);
                    else ++it;
                }
                if (c->keyframes->empty()) c->keyframes.reset();
            }
            return;
        }
        for (auto& m : *masks) {
            if (m.id.empty()) m.id = generate_uuid();
        }
        c->masks = std::move(*masks);
    });
}

bool EditorModel::remove_clip_mask(const std::string& clip_id, const std::string& mask_id) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id) || !c->masks.has_value()) return;
        const size_t before = c->masks->size();
        c->masks->erase(std::remove_if(c->masks->begin(), c->masks->end(), [&](const ClipMaskItem& m) {
            return m.id == mask_id;
        }), c->masks->end());
        if (c->masks->size() == before) return;
        if (c->masks->empty()) c->masks.reset();
        if (c->keyframes.has_value()) {
            const std::string prefix = "mask:" + mask_id + ".";
            for (auto it = c->keyframes->begin(); it != c->keyframes->end(); ) {
                if (it->first.rfind(prefix, 0) == 0) it = c->keyframes->erase(it);
                else ++it;
            }
            if (c->keyframes->empty()) c->keyframes.reset();
        }
    });
}

bool EditorModel::clear_clip_masks(const std::string& clip_id, bool clear_legacy_mask) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        c->masks.reset();
        if (clear_legacy_mask) c->mask.reset();
        if (c->keyframes.has_value()) {
            for (auto it = c->keyframes->begin(); it != c->keyframes->end(); ) {
                if (it->first.rfind("mask:", 0) == 0) it = c->keyframes->erase(it);
                else ++it;
            }
            if (c->keyframes->empty()) c->keyframes.reset();
        }
    });
}

bool EditorModel::reorder_clip_masks(const std::string& clip_id, const std::vector<std::string>& ordered_ids) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id) || !c->masks.has_value() || c->masks->size() < 2) return;
        std::vector<ClipMaskItem> next;
        next.reserve(c->masks->size());
        std::unordered_set<std::string> placed;
        for (const auto& id : ordered_ids) {
            if (placed.count(id)) continue;
            for (const auto& m : *c->masks) {
                if (m.id == id) {
                    next.push_back(m);
                    placed.insert(id);
                    break;
                }
            }
        }
        for (const auto& m : *c->masks) {
            if (!placed.count(m.id)) next.push_back(m);
        }
        c->masks = std::move(next);
    });
}

bool EditorModel::set_clip_stabilize(const std::string& clip_id, std::optional<StabilizeConfig> cfg) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!cfg.has_value() || cfg->is_default()) {
            c->stabilize.reset();
            return;
        }
        c->stabilize = std::move(*cfg);
    });
}

bool EditorModel::set_clip_enhance(const std::string& clip_id, std::optional<EnhanceConfig> cfg) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!cfg.has_value() || cfg->is_default()) {
            c->enhance.reset();
            return;
        }
        c->enhance = std::move(*cfg);
    });
}

bool EditorModel::set_clip_voice_isolation(const std::string& clip_id, std::optional<VoiceIsolation> vi) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!vi.has_value()) {
            c->voice_isolation.reset();
            return;
        }
        vi->amount = std::clamp(vi->amount, 0.0, 100.0);
        c->voice_isolation = std::move(*vi);
    });
}

bool EditorModel::set_clip_voice_fx(const std::string& clip_id, std::optional<VoiceFxConfig> cfg) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!cfg.has_value() || cfg->is_default()) {
            c->voice_fx.reset();
            return;
        }
        c->voice_fx = std::move(*cfg);
    });
}

bool EditorModel::set_clip_speed_ramp(const std::string& clip_id, std::optional<SpeedRamp> ramp) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!ramp.has_value()) {
            c->ramp.reset();
            return;
        }
        c->ramp = std::move(*ramp);
    });
}

bool EditorModel::set_clip_chroma_key(const std::string& clip_id, std::optional<ChromaKey> key) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!key.has_value()) {
            c->green_screen.reset();
            return;
        }
        c->green_screen = std::move(*key);
    });
}

bool EditorModel::set_clip_portrait_matte(const std::string& clip_id, std::optional<PortraitMatte> matte) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!matte.has_value()) {
            c->portrait_matte.reset();
            return;
        }
        matte->mode = (matte->mode == "text_behind") ? "text_behind" : "cutout";
        matte->threshold = std::clamp(matte->threshold, 0.0, 100.0);
        matte->feather = std::clamp(matte->feather, 0.0, 100.0);
        matte->erode = std::clamp(matte->erode, -50.0, 50.0);
        c->portrait_matte = std::move(*matte);
    });
}

bool EditorModel::set_proxy_enabled(bool enabled) {
    return mutate([&](Project& p) {
        if (enabled) p.proxy_enabled = true;
        else p.proxy_enabled.reset();
    });
}

bool EditorModel::set_asset_proxy_path(const std::string& asset_id, std::optional<std::string> proxy_path) {
    return mutate([&](Project& p) {
        for (auto& a : p.assets) {
            if (a.id == asset_id) {
                if (proxy_path.has_value() && !proxy_path->empty()) {
                    a.proxy_path = std::move(*proxy_path);
                } else {
                    a.proxy_path.reset();
                }
                return;
            }
        }
    });
}

bool EditorModel::set_clip_interactive_matte(const std::string& clip_id, std::optional<InteractiveMatteConfig> cfg) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (cfg.has_value()) {
            std::vector<InteractiveMattePointTrack> clean_tracks;
            clean_tracks.reserve(cfg->point_tracks.size());
            for (auto& tr : cfg->point_tracks) {
                if (tr.keyframes.empty()) continue;
                for (auto& kf : tr.keyframes) {
                    kf.time = (std::isfinite(kf.time) && kf.time >= 0.0) ? kf.time : 0.0;
                    kf.x = std::isfinite(kf.x) ? std::clamp(kf.x, 0.0, 1.0) : 0.5;
                    kf.y = std::isfinite(kf.y) ? std::clamp(kf.y, 0.0, 1.0) : 0.5;
                }
                std::stable_sort(tr.keyframes.begin(), tr.keyframes.end(), [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) {
                    return a.time < b.time;
                });
                clean_tracks.push_back(std::move(tr));
            }
            cfg->point_tracks = std::move(clean_tracks);
        }
        if (!cfg.has_value() || (!cfg->enabled && cfg->points.empty() && cfg->point_tracks.empty())) {
            c->interactive_matte.reset();
            return;
        }
        for (auto& pt : cfg->points) {
            pt.x = std::isfinite(pt.x) ? std::clamp(pt.x, 0.0, 1.0) : 0.5;
            pt.y = std::isfinite(pt.y) ? std::clamp(pt.y, 0.0, 1.0) : 0.5;
        }
        cfg->feather = std::isfinite(cfg->feather) ? std::clamp(cfg->feather, 0.0, 100.0) : 8.0;
        cfg->erode = std::isfinite(cfg->erode) ? std::clamp(cfg->erode, -50.0, 50.0) : 0.0;
        std::string eng = cfg->engine;
        for (char& ch : eng) {
            if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
        cfg->engine = InteractiveMatteConfig::is_valid_engine(eng) ? eng : "auto";
        c->interactive_matte = std::move(*cfg);
    });
}

bool EditorModel::add_interactive_matte_point(
    const std::string& clip_id,
    MattePointPrompt point,
    bool auto_enable
) {
    point.x = std::isfinite(point.x) ? std::clamp(point.x, 0.0, 1.0) : 0.5;
    point.y = std::isfinite(point.y) ? std::clamp(point.y, 0.0, 1.0) : 0.5;
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!c->interactive_matte.has_value()) {
            c->interactive_matte = InteractiveMatteConfig{};
        }
        if (auto_enable) {
            c->interactive_matte->enabled = true;
        }
        c->interactive_matte->points.push_back(point);
    });
}

bool EditorModel::add_interactive_matte_point(
    const std::string& clip_id,
    double x,
    double y,
    bool positive,
    bool auto_enable
) {
    return add_interactive_matte_point(clip_id, MattePointPrompt{x, y, positive}, auto_enable);
}

bool EditorModel::remove_interactive_matte_point(const std::string& clip_id, size_t point_index) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id) || !c->interactive_matte.has_value()) return;
        auto& im = *c->interactive_matte;
        if (point_index >= im.points.size()) return;
        im.points.erase(im.points.begin() + static_cast<ptrdiff_t>(point_index));
        if (!im.enabled && im.points.empty() && im.point_tracks.empty()) {
            c->interactive_matte.reset();
        }
    });
}

bool EditorModel::clear_interactive_matte(const std::string& clip_id) {
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        c->interactive_matte.reset();
    });
}

bool EditorModel::set_clip_voice_stem_engine(const std::string& clip_id, const std::string& stem_engine) {
    std::string norm;
    norm.reserve(stem_engine.size());
    for (unsigned char ch : stem_engine) {
        if (std::isspace(ch)) continue;
        norm.push_back(static_cast<char>(std::tolower(ch)));
    }
    if (!norm.empty() && !VoiceIsolation::is_valid_stem_engine(norm)) {
        return false;
    }
    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (norm.empty() || norm == "auto") {
            if (c->voice_isolation.has_value()) {
                c->voice_isolation->stem_engine.reset();
            }
            return;
        }
        if (!c->voice_isolation.has_value()) {
            c->voice_isolation = VoiceIsolation{};
        }
        c->voice_isolation->stem_engine = norm;
    });
}

std::string EditorModel::upsert_clip_fx_package(
    const std::string& clip_id,
    const std::string& package_kind,
    const std::map<std::string, double>& params,
    double intensity,
    bool enabled,
    const std::string& fx_id
) {
    auto trim_ws = [](const std::string& s) -> std::string {
        size_t a = 0;
        while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
        size_t b = s.size();
        while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
        return s.substr(a, b - a);
    };
    const std::string kind = trim_ws(package_kind);
    if (!ClipFxItem::is_package_kind(kind)) {
        return {};
    }
    const std::string req_id = trim_ws(fx_id);
    const double clean_intensity = std::isfinite(intensity) ? std::clamp(intensity, 0.0, 1.0) : 1.0;
    std::map<std::string, double> clean_params;
    for (const auto& [k, v] : params) {
        if (!k.empty() && std::isfinite(v)) {
            clean_params[k] = v;
        }
    }

    std::string result_id;
    mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!c->fx_stack.has_value()) {
            c->fx_stack = std::vector<ClipFxItem>{};
        }
        auto& stack = *c->fx_stack;
        ClipFxItem* target = nullptr;
        if (!req_id.empty()) {
            const std::string req_up = to_upper_ascii(req_id);
            for (auto& item : stack) {
                if (item.id == req_id || to_upper_ascii(item.id) == req_up) {
                    target = &item;
                    break;
                }
            }
        } else {
            for (auto& item : stack) {
                if (item.kind == kind) {
                    target = &item;
                    break;
                }
            }
        }
        if (target) {
            target->kind = kind;
            target->enabled = enabled;
            target->intensity = clean_intensity;
            target->params = clean_params;
            if (target->id.empty()) target->id = generate_uuid();
            result_id = target->id;
        } else {
            ClipFxItem item;
            item.id = req_id.empty() ? generate_uuid() : req_id;
            item.kind = kind;
            item.enabled = enabled;
            item.intensity = clean_intensity;
            item.params = clean_params;
            result_id = item.id;
            stack.push_back(std::move(item));
        }
    });
    return result_id;
}

bool EditorModel::set_interactive_matte_point_tracks(
    const std::string& clip_id,
    std::vector<InteractiveMattePointTrack> tracks,
    bool auto_enable
) {
    std::vector<InteractiveMattePointTrack> clean_tracks;
    clean_tracks.reserve(tracks.size());
    for (auto& tr : tracks) {
        if (tr.keyframes.empty()) continue;
        for (auto& kf : tr.keyframes) {
            kf.time = (std::isfinite(kf.time) && kf.time >= 0.0) ? kf.time : 0.0;
            kf.x = std::isfinite(kf.x) ? std::clamp(kf.x, 0.0, 1.0) : 0.5;
            kf.y = std::isfinite(kf.y) ? std::clamp(kf.y, 0.0, 1.0) : 0.5;
        }
        std::stable_sort(tr.keyframes.begin(), tr.keyframes.end(), [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) {
            return a.time < b.time;
        });
        clean_tracks.push_back(std::move(tr));
    }

    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (!c->interactive_matte.has_value()) {
            if (clean_tracks.empty()) return;
            c->interactive_matte = InteractiveMatteConfig{};
        }
        c->interactive_matte->point_tracks = clean_tracks;
        if (auto_enable && !c->interactive_matte->point_tracks.empty()) {
            c->interactive_matte->enabled = true;
        }
        if (!c->interactive_matte->enabled &&
            c->interactive_matte->points.empty() &&
            c->interactive_matte->point_tracks.empty()) {
            c->interactive_matte.reset();
        }
    });
}

bool EditorModel::set_clip_transition_package(
    const std::string& clip_id,
    bool is_out,
    const std::string& package_id,
    double duration,
    const std::map<std::string, double>& params
) {
    auto trim_ws = [](const std::string& s) -> std::string {
        size_t a = 0;
        while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
        size_t b = s.size();
        while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
        return s.substr(a, b - a);
    };
    const std::string pid = trim_ws(package_id);
    if (!pid.empty() && !ClipFxItem::is_valid_package_token(pid)) {
        return false;
    }
    const double clean_dur = std::isfinite(duration) ? std::clamp(duration, 0.04, 10.0) : 0.5;
    std::map<std::string, double> clean_params;
    for (const auto& [k, v] : params) {
        if (!k.empty() && std::isfinite(v)) {
            clean_params[k] = v;
        }
    }

    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;

        Clip* target = c;
        if (is_out) {
            // In DirectCut's timeline model, clip A's outgoing seam transition is stored on
            // the contiguous downstream clip B's `transition_in` on the same track.
            Clip* next_clip = nullptr;
            double best_gap = 1e9;
            const double seam_t = c->end();
            for (auto& other : p.clips) {
                if (other.id == c->id || other.track_id != c->track_id || other.kind == ClipKind::Transition) {
                    continue;
                }
                const double gap = std::abs(other.start - seam_t);
                if (gap <= 1e-2 && gap < best_gap) {
                    best_gap = gap;
                    next_clip = &other;
                }
            }
            if (!next_clip) return;
            target = next_clip;
        }

        if (pid.empty()) {
            if (target->transition_in.has_value()) {
                target->transition_in->package_id.reset();
                target->transition_in->params.clear();
            }
            return;
        }

        Transition tr = target->transition_in.value_or(Transition{});
        tr.duration = clean_dur;
        tr.package_id = pid;
        tr.params = clean_params;
        target->transition_in = std::move(tr);
    });
}

bool EditorModel::set_transition_clip_package(
    const std::string& clip_id,
    const std::string& package_id,
    const std::map<std::string, double>& params,
    double intensity
) {
    auto trim_ws = [](const std::string& s) -> std::string {
        size_t a = 0;
        while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
        size_t b = s.size();
        while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
        return s.substr(a, b - a);
    };
    const std::string pid = trim_ws(package_id);
    if (!pid.empty() && !ClipFxItem::is_valid_package_token(pid)) {
        return false;
    }
    const double clean_intensity = std::isfinite(intensity) ? std::clamp(intensity, 0.0, 2.0) : 1.0;
    std::map<std::string, double> clean_params;
    for (const auto& [k, v] : params) {
        if (!k.empty() && std::isfinite(v)) {
            clean_params[k] = v;
        }
    }

    return mutate([&](Project& p) {
        Clip* c = p.find_clip_mut(clip_id);
        if (!c || p.is_track_locked(c->track_id)) return;
        if (c->kind != ClipKind::Transition && !c->transition_clip.has_value()) return;
        TransitionClipStyle tc = c->transition_clip.value_or(TransitionClipStyle{});
        tc.intensity = clean_intensity;
        if (pid.empty()) {
            tc.package_id.reset();
            tc.params.clear();
        } else {
            tc.package_id = pid;
            tc.params = clean_params;
        }
        c->transition_clip = std::move(tc);
    });
}

} // namespace directcut
