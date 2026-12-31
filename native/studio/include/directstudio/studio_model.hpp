// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <map>
#include <optional>
#include <string>
#include <vector>

#include "directstudio/studio_types.hpp"

namespace directstudio {

struct CanvasMutateMeta {
    std::vector<std::string> created_node_ids;
    std::map<std::string, std::string> remapped_node_ids;
    std::vector<std::string> created_shot_ids;
};

class StudioModel {
public:
    static constexpr size_t kMaxUndoSteps = 200;

    explicit StudioModel(StudioProject initial = StudioProject::make_default());

    const StudioProject& project() const { return project_; }
    StudioProject& project_mut_unsafe() { return project_; }

    const std::string& project_file_path() const { return file_path_; }
    void set_project_file_path(std::string path) { file_path_ = std::move(path); }

    bool can_undo() const { return !undo_stack_.empty(); }
    bool can_redo() const { return !redo_stack_.empty(); }
    size_t undo_depth() const { return undo_stack_.size(); }
    size_t redo_depth() const { return redo_stack_.size(); }

    void reset(StudioProject next, std::string path = {});
    bool undo();
    bool redo();

    // Atomic transaction for MCP batch operations / safe rollback
    void begin_transaction(const std::string& label = {});
    void commit_transaction();
    bool rollback_transaction();
    bool in_transaction() const { return tx_snapshot_.has_value(); }

    // Assets (Character / Prop / Scene / RefMod / Audio)
    std::string add_asset(StudioAsset asset);
    bool update_asset(const std::string& asset_id, const nlohmann::json& patch);
    bool delete_asset(const std::string& asset_id);

    // Storyboard shots
    std::string add_shot(StudioShot shot, int insert_index = -1);
    bool update_shot(const std::string& shot_id, const nlohmann::json& patch);
    bool reorder_shots(const std::vector<std::string>& ordered_ids);
    int delete_shots(const std::vector<std::string>& shot_ids);
    bool bind_shot_refs(
        const std::string& shot_id,
        std::optional<std::string> first_frame_asset_id,
        std::optional<std::string> last_frame_asset_id,
        const std::vector<ShotRefBinding>& refs);

    // Takes per shot
    std::string add_take(const std::string& shot_id, ShotTake take, bool set_active = true);
    bool set_active_take(const std::string& shot_id, const std::string& take_id);
    bool delete_take(const std::string& shot_id, const std::string& take_id);

    // Infinite Canvas DAG & Subtitles
    void sync_canvas_from_project(bool force_layout = false);
    bool mutate_canvas(
        const nlohmann::json& ops,
        std::optional<int64_t> expected_revision,
        std::string* err_out = nullptr,
        CanvasMutateMeta* meta_out = nullptr);
    bool canvas_documents_op(
        const nlohmann::json& args,
        nlohmann::json* result_out = nullptr,
        std::string* err_out = nullptr);
    void set_subtitles(std::vector<StudioSubtitleCue> cues);

private:
    void push_undo_snapshot();
    std::string next_shot_code() const;

    StudioProject project_;
    std::string file_path_;
    std::vector<StudioProject> undo_stack_;
    std::vector<StudioProject> redo_stack_;
    std::optional<StudioProject> tx_snapshot_;
    bool tx_mutated_ = false;
};

} // namespace directstudio
