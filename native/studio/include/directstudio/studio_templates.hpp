// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_types.hpp"

namespace directstudio {

struct StudioTemplateInfo {
    std::string id;
    std::string name;
    std::string category;     // short-drama | comic-drama | music-mv | commercial | motion-ref | ab-test | director3d | custom
    std::string aspect_ratio; // 9:16 | 16:9
    std::string resolution;   // 544p | 768p
    int shot_count = 0;
    std::string description;
    std::vector<std::string> tags;
    std::string author = "DirectStudio 官方";
    std::string badge;
    std::string poster_gradient;
    std::string poster_accent;
    std::string poster_tag;
    std::string est_time_hint;
    bool builtin = true;
    std::vector<std::string> workflow_highlights;
    std::string sample_premise;
    nlohmann::json workflow_recipe = nullptr;
};

nlohmann::json validate_studio_workflow(
    const std::string& template_id,
    const nlohmann::json& workflow_inputs);
nlohmann::json validate_studio_workflow_info(
    const StudioTemplateInfo& info,
    const nlohmann::json& workflow_inputs);
void apply_studio_workflow_recipe(
    StudioProject& project,
    const StudioTemplateInfo& info,
    const nlohmann::json& workflow_inputs);

nlohmann::json to_json(const StudioTemplateInfo& info);
StudioTemplateInfo template_info_from_json(const nlohmann::json& j);

/// Lists all 24 built-in local production templates.
std::vector<StudioTemplateInfo> list_studio_templates();

/// Lists all built-in + user custom templates under <workspaceDir>/templates/*.dstudio-template.json.
std::vector<StudioTemplateInfo> list_all_studio_templates(const std::string& workspace_dir);

/// Deep-clones a StudioProject with freshly regenerated UUIDs for project/assets/shots/takes/subtitles and refreshed canvas DAG.
StudioProject clone_project_with_fresh_ids(
    const StudioProject& src,
    const std::string& project_name = {});

/// Instantiates a fresh StudioProject from a built-in template ID.
std::optional<StudioProject> instantiate_studio_template(
    const std::string& template_id,
    const std::string& project_name = {});

/// Instantiates a fresh StudioProject from either a built-in template or a user custom template in <workspaceDir>/templates/.
std::optional<StudioProject> instantiate_any_template(
    const std::string& workspace_dir,
    const std::string& template_id,
    const std::string& project_name = {},
    std::string* err_out = nullptr);

/// Saves a StudioProject snapshot as a user custom template under <workspaceDir>/templates/<slug>.dstudio-template.json.
std::optional<StudioTemplateInfo> save_custom_template_file(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const nlohmann::json& meta_overrides,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

/// Loads a user custom template bundle JSON {meta, projectSnapshot, createdAt, updatedAt} by templateId.
std::optional<nlohmann::json> load_custom_template_bundle(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

/// Deletes a user custom template file by templateId (refuses built-in templates).
bool delete_custom_template_file(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* err_out = nullptr);

/// Exports either a built-in or user template as a standalone {meta, projectSnapshot} JSON bundle.
std::optional<nlohmann::json> export_template_bundle_json(
    const std::string& workspace_dir,
    const std::string& template_id,
    std::string* err_out = nullptr);

/// Imports a template JSON bundle string/object into <workspaceDir>/templates/<slug>.dstudio-template.json.
std::optional<StudioTemplateInfo> import_custom_template_json(
    const std::string& workspace_dir,
    const nlohmann::json& bundle_or_raw,
    std::string* out_file_path = nullptr,
    std::string* err_out = nullptr);

/// Remixes any template with a new premise and optional character replacements (LLM/VLM when enabled, else deterministic offline rewrite).
std::optional<StudioProject> remix_studio_template(
    const std::string& workspace_dir,
    const std::string& template_id,
    const std::string& remix_premise,
    const nlohmann::json& character_overrides,
    bool use_provider_vlm,
    std::string* out_engine_used = nullptr,
    std::string* err_out = nullptr);

/// Syncs a static template feed JSON (local path or http(s) URL) into <workspaceDir>/templates/.
nlohmann::json sync_template_feed(
    const std::string& workspace_dir,
    const std::string& feed_url_or_path,
    std::string* err_out = nullptr);

} // namespace directstudio
