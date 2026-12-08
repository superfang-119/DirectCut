#pragma once

#include <functional>
#include <set>
#include <string>
#include <vector>

#include "directcut/types.hpp"

namespace directcut {

/// Core non-linear editor state machine with 200-step value-snapshot Undo/Redo,
/// live-edit coalescing, split, ripple delete, Sticky Edges 24-step bisection, and gap closing.
class EditorModel {
public:
    static constexpr size_t kMaxUndoSteps = 200;
    static constexpr double kMinClipDuration = 1.0 / 30.0;
    static constexpr double kTouchEps = 1e-4;

    explicit EditorModel(Project initial = Project::make_default());

    const Project& project() const { return project_; }
    void set_project_direct(Project p) {
        live_snapshot_.reset();
        project_ = std::move(p);
        project_.sanitize();
    }
    void clear_history() {
        undo_stack_.clear();
        redo_stack_.clear();
        live_snapshot_.reset();
    }
    bool is_dirty() const { return dirty_; }
    bool can_undo() const { return !undo_stack_.empty(); }
    bool can_redo() const { return !redo_stack_.empty(); }
    size_t undo_count() const { return undo_stack_.size(); }
    size_t redo_count() const { return redo_stack_.size(); }
    const std::set<std::string>& trim_blockers() const { return trim_blockers_; }

    /// Standard atomic mutation that pushes a snapshot onto the Undo stack.
    bool mutate(const std::function<void(Project&)>& fn);

    /// High-frequency interactive mutation (slider/drag) without pushing each intermediate frame.
    void live(const std::function<void(Project&)>& fn);
    bool commit_live();
    void discard_live();

    bool undo();
    bool redo();

    /// Media import does not enter Undo history (matching Editroom's media/history isolation).
    std::string add_asset(MediaAsset asset);

    /// Core NLE editing primitives.
    std::string add_clip(Clip clip);
    std::vector<std::string> split_at(double time, const std::set<std::string>& filter_ids = {});
    bool remove_clips(const std::set<std::string>& ids, bool ripple = false);

    /// Sticky Edges tail trim on a single clip: pushes/pulls adjacent downstream chain using
    /// 24-step bisection to stop cleanly before blocking static clips.
    double sticky_trim_tail(const std::string& clip_id, double target_end);

    /// Ripple trim head (Q): trims clip (and linked partner) head to `target_start`, pulls the clip back
    /// to its original start, and shifts downstream clips on affected unlocked tracks to eliminate/open gaps.
    bool ripple_trim_head(const std::string& clip_id, double target_start);

    /// Ripple trim tail (W): trims clip (and linked partner) tail to `target_end` and shifts downstream
    /// clips on affected unlocked tracks by the exact duration delta without overlaps.
    bool ripple_trim_tail(const std::string& clip_id, double target_end);

    /// Closes all empty gaps on the specified track by pulling downstream clips left.
    bool close_all_gaps(const std::string& track_id);

    /// Slip edit (Y tool): shifts `source_start` by `delta_sec` across the clip and its linked A/V peers
    /// while keeping timeline `start` and `duration` strictly fixed, clamped to all linked assets' media bounds.
    /// Returns the actual applied source delta in seconds.
    double slip_clip(const std::string& clip_id, double delta_sec);

private:
    Project project_;
    std::vector<Project> undo_stack_;
    std::vector<Project> redo_stack_;
    std::optional<Project> live_snapshot_;
    std::set<std::string> trim_blockers_;
    bool dirty_ = false;

    void push_undo(const Project& prev);
};

} // namespace directcut
