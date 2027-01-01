// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/types.hpp"

#include <cstdint>
#include <filesystem>
#include <map>
#include <optional>
#include <string>

namespace directcut::capcut {

std::string string_field(const nlohmann::json& object, const char* key, const std::string& fallback = "");
double number_field(const nlohmann::json& object, const char* key, double fallback);
bool bool_field(const nlohmann::json& object, const char* key, bool fallback);
const nlohmann::json& object_field_or_empty(const nlohmann::json& object, const char* key);
const nlohmann::json& object_field_or_empty(const nlohmann::json&& object, const char* key) = delete;
const nlohmann::json& array_field_or_empty(const nlohmann::json& object, const char* key);
const nlohmann::json& array_field_or_empty(const nlohmann::json&& object, const char* key) = delete;
int64_t seconds_to_microseconds(double seconds);
std::filesystem::path canonical_path(const std::filesystem::path& path);
std::filesystem::path draft_root_from_source_file(const std::filesystem::path& source_file);
nlohmann::json text_content_object(const nlohmann::json& material, bool* out_is_string = nullptr);
std::string text_from_material(const nlohmann::json& material, nlohmann::json* parsed_content = nullptr);

double microseconds_to_seconds(const nlohmann::json& value);
double microseconds_to_seconds(double microseconds);
std::optional<RGBA> parse_color(const nlohmann::json& value);

bool is_supported_plaintext_draft(const nlohmann::json& value);
bool read_plaintext_json_object(const std::filesystem::path& path, nlohmann::json& out, std::string* error = nullptr);
bool read_supported_plaintext_draft(const std::filesystem::path& path, nlohmann::json& out, std::string* error = nullptr);

std::filesystem::path expand_draft_path(const std::filesystem::path& draft_root, const std::string& raw_path);
std::string resolve_media_path(const std::filesystem::path& draft_root, const std::string& raw_path);
bool is_local_absolute_path(const std::string& raw_path);

std::string variant_from_platform(const nlohmann::json& root);
std::string app_version_from_platform(const nlohmann::json& root);
nlohmann::json draft_version_from_root(const nlohmann::json& root);
std::string draft_new_version_from_root(const nlohmann::json& root);

nlohmann::json feature_matrix();
void append_warning(nlohmann::json& warnings, const std::string& code, const std::string& message,
                    const std::string& segment_id = "", const std::string& feature = "",
                    const std::string& material_id = "", const std::string& severity = "warning",
                    bool raw_preserved = true);

struct SourcePathAssetContext {
    std::map<std::string, std::string> owner_pointer_assets;
    std::map<std::string, std::string> resolved_path_assets;
};

nlohmann::json build_source_package(const nlohmann::json& document,
                                   const nlohmann::json* meta_info,
                                   const std::filesystem::path& draft_root,
                                   const std::string& source_file,
                                   const SourcePathAssetContext& asset_context,
                                   size_t* raw_preserved_count = nullptr);

size_t utf16_length(const std::string& text);
std::string rgba_to_hex_string(const RGBA& color, bool include_alpha = true);
nlohmann::json rgba_to_color_array(const RGBA& color);
const nlohmann::json* find_by_json_pointer(const nlohmann::json& root, const std::string& pointer);

struct CapCutPathRestoreOptions {
    const nlohmann::json* path_map = nullptr;
    const std::map<std::string, std::string>* asset_paths = nullptr;
    const nlohmann::json* source_document = nullptr;
    const nlohmann::json* source_meta_info = nullptr;
    const nlohmann::json* current_document = nullptr;
    std::filesystem::path draft_root;
    nlohmann::json* warnings = nullptr;
};
void restore_capcut_source_paths(nlohmann::json& root, const std::string& target_name,
                                const CapCutPathRestoreOptions& options);

} // namespace directcut::capcut
