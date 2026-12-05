#include "openeditroom/editor_model.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <unordered_map>

namespace openeditroom {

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

} // namespace openeditroom
