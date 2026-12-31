// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_types.hpp"

namespace directstudio {

struct SeriesWardrobeVariant {
    std::string id;
    std::string label;
    std::string file_path;
    std::string prompt_fragment;
    bool is_default = false;
};

struct SeriesVoiceProfile {
    std::string engine = "indextts";
    std::string speaker_ref_audio;
    std::string voice_id;
    std::string tone_notes;
    double speed = 1.0;
    std::string voice_description;
    double median_f0_hz = 0.0;
    int sample_rate = 48000;
    nlohmann::json emo_presets = nlohmann::json::object();
};

struct SeriesTurnaroundSheet {
    std::string front_path;
    std::string three_quarter_path;
    std::string back_path;
    std::string neutral_expression_inset_path;
    std::string background = "neutral_studio";
};

struct SeriesReferenceAsset {
    std::string role;
    std::string view;
    std::string file_path;
    std::string wardrobe_id;
    std::string sha256;
    bool stale = false;
};

struct SeriesCharacterEntry {
    std::string id;
    std::string name;
    std::string master_image_path;
    std::string refmod_path;
    std::string base_prompt;
    std::vector<SeriesWardrobeVariant> wardrobes;
    SeriesVoiceProfile voice_profile;
    std::vector<std::string> tags;
    std::vector<std::string> appearance_invariants;
    SeriesTurnaroundSheet turnaround;
    bool consistency_lock = false;
    int64_t reference_set_revision = 0;
    bool master_approved = false;
    std::vector<SeriesReferenceAsset> reference_assets;
};

nlohmann::json compile_character_consistency_lock(const SeriesCharacterEntry& character);

bool update_character_reference_set(
    SeriesCharacterEntry& current,
    SeriesCharacterEntry next,
    std::string* err_out = nullptr);

struct SeriesAnchorEntry {
    std::string id;
    std::string kind = "scene"; // "scene" | "prop"
    std::string name;
    std::string file_path;
    std::string prompt;
    std::vector<std::string> tags;
};

struct SeriesAssetBible {
    std::string id;
    std::string title;
    std::string genre;
    std::string aspect_ratio = "9:16";
    std::string visual_style_lock;
    int64_t revision = 1;
    std::vector<SeriesCharacterEntry> characters;
    std::vector<SeriesAnchorEntry> scenes;
    std::vector<SeriesAnchorEntry> props;
    std::string created_at;
    std::string updated_at;
};

nlohmann::json to_json(const SeriesAssetBible& b);
SeriesAssetBible series_bible_from_json(const nlohmann::json& j);

/// Lists all saved Series Bibles under `<workspaceDir>/series/*.dcut-bible.json`.
std::vector<SeriesAssetBible> list_series_bibles(const std::string& workspace_dir);

/// Loads a Series Bible by id/slug (path-traversal safe).
std::optional<SeriesAssetBible> load_series_bible(
    const std::string& workspace_dir,
    const std::string& bible_id,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

/// Atomically writes a Series Bible, auto-incrementing revision when updating an existing file.
std::optional<SeriesAssetBible> save_series_bible(
    const std::string& workspace_dir,
    SeriesAssetBible bible,
    bool bump_revision = true,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

bool delete_series_bible(
    const std::string& workspace_dir,
    const std::string& bible_id,
    std::string* err_out = nullptr);

/// Promotes current project's character/scene/prop assets into a reusable Series Bible.
std::optional<SeriesAssetBible> promote_project_to_series_bible(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const nlohmann::json& overrides,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

/// Idempotently mounts or refreshes a Series Bible into a StudioProject, matching assets by
/// `extra_fields["bibleEntityId"]` and returning a diff report (`added`, `updated`, `staleShotIds`).
nlohmann::json mount_series_bible_to_project(
    StudioProject& proj,
    const SeriesAssetBible& bible,
    const std::map<std::string, std::string>& wardrobe_overrides,
    bool apply_style_lock);

/// Checks revision drift between a StudioProject and its mounted Series Bible.
nlohmann::json check_project_series_bible_sync(
    const std::string& workspace_dir,
    const StudioProject& proj);

/// Exports `<bibleId>.dcut-bible.json` and `SERIES_BIBLE.md` into `output_path`.
nlohmann::json export_series_bible_bundle(
    const std::string& workspace_dir,
    const SeriesAssetBible& bible,
    const std::string& output_path,
    std::string* err_out = nullptr);

/// Imports a Series Bible JSON bundle object into `<workspaceDir>/series/`.
std::optional<SeriesAssetBible> import_series_bible_bundle(
    const std::string& workspace_dir,
    const nlohmann::json& bundle,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

} // namespace directstudio
