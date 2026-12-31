// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_types.hpp"

namespace directstudio {

/// Returns current UTC timestamp in ISO-8601 format (e.g. 2026-12-18T12:00:00Z).
std::string current_iso8601_utc();

/// Lists the 6 built-in Stage3D scene preset IDs.
std::vector<std::string> list_stage3d_preset_ids();

/// Builds a full Stage3DSceneState JSON object for a built-in preset ID.
std::optional<nlohmann::json> make_stage3d_preset_json(const std::string& preset_id);

/// Normalizes / merges a partial or full Stage3DSceneState JSON object with safe defaults.
nlohmann::json normalize_stage3d_state(const nlohmann::json& raw);

/// Compiles a deterministic H3 CFG=1.0 positive camera/blocking/lighting prompt from Stage3D state.
std::string compile_stage3d_camera_prompt(const nlohmann::json& stage3d, const std::string& camera_id = {});

/// Lists the 4 built-in short-drama adaptation samples.
nlohmann::json list_adapt_samples_json();

/// Analyzes a sampleId, storyText, or referenceVideoPath into causalChain, characters, scenes, and 3 directions.
nlohmann::json analyze_adapt_source(const nlohmann::json& args, std::string* err_out = nullptr);

/// Generates an editable AdaptDraftScript JSON object from analysis + direction/style/shotCount options.
nlohmann::json draft_adapt_script(const nlohmann::json& args, std::string* err_out = nullptr);

/// Loads <workspaceDir>/recent_projects.json (returning an array of RecentProjectEntry objects).
nlohmann::json load_recent_projects(const std::string& workspace_dir);

/// Records or updates a project entry in <workspaceDir>/recent_projects.json and returns updated list.
nlohmann::json record_recent_project(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const std::string& project_path,
    const std::string& last_output_path = {},
    const std::string& template_id = {});

/// Records an explicit entry payload in <workspaceDir>/recent_projects.json and returns updated list.
nlohmann::json record_recent_project_entry(
    const std::string& workspace_dir,
    const nlohmann::json& entry);

/// Generates standard Markdown + JSON share export manifest and writes files into output directory.
nlohmann::json build_and_write_share_manifest(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const std::string& project_path,
    const std::string& output_path,
    const std::string& platform_preset);

/// Built-in style & palette presets for canvas-level consistency lock (prompts are English, labelZh/labelEn provided).
nlohmann::json consistency_lock_presets();

/// Normalizes a consistencyLock JSON object to its canonical shape with safe defaults.
nlohmann::json normalize_consistency_lock(const nlohmann::json& raw);

/// Applies an active canvas consistencyLock to a shot copy (prompt suffix, ref2va/image refs and locked speaker voice).
StudioShot apply_consistency_lock_to_shot(const StudioShot& shot, const StudioProject& proj);

/// Pure preview of consistency lock auto-injection for a sample prompt or existing shotId (no GPU / Tela required).
nlohmann::json preview_consistency_lock(const nlohmann::json& args, const StudioProject& proj);

/// Audits canvas wiring, referenced media, mode/engine compatibility and main-branch duration without mutating the project.
nlohmann::json audit_canvas_project(
    const StudioProject& proj,
    const std::vector<std::string>& audit_node_ids = {},
    bool probe_media = true);

} // namespace directstudio
