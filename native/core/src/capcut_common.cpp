// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_common.hpp"
#include "directcut/room_io.hpp"
#include "directcut/str_util.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <fstream>
#include <string_view>

namespace fs = std::filesystem;

namespace directcut::capcut {
namespace {

std::string trim_ascii(const std::string& value) {
    size_t begin = 0;
    size_t end = value.size();
    while (begin < end && std::isspace(static_cast<unsigned char>(value[begin]))) ++begin;
    while (end > begin && std::isspace(static_cast<unsigned char>(value[end - 1]))) --end;
    return value.substr(begin, end - begin);
}

std::string scalar_version_string(const nlohmann::json& object, const char* key) {
    if (!object.is_object()) return {};
    auto it = object.find(key);
    if (it == object.end() || it->is_null()) return {};
    if (it->is_string()) return it->get<std::string>();
    if (it->is_number()) return it->dump();
    return {};
}

std::string escape_json_pointer(const std::string& key) {
    std::string out;
    out.reserve(key.size());
    for (const char ch : key) {
        if (ch == '~') out += "~0";
        else if (ch == '/') out += "~1";
        else out.push_back(ch);
    }
    return out;
}

size_t count_object_members(const nlohmann::json& node) {
    size_t total = 0;
    if (node.is_object()) {
        for (const auto& item : node.items()) {
            total += 1 + count_object_members(item.value());
        }
    } else if (node.is_array()) {
        for (const auto& item : node) total += count_object_members(item);
    }
    return total;
}

bool is_source_path_key(const std::string& key) {
    if (key == "path" || key == "file_Path" || key == "font_path" || key == "beats_path") return true;
    return key.size() > 5 && key.compare(key.size() - 5, 5, "_path") == 0;
}

bool decode_json_container_string(const std::string& text, nlohmann::json& out) {
    const size_t first = text.find_first_not_of(" \t\r\n");
    if (first == std::string::npos || (text[first] != '{' && text[first] != '[')) return false;
    try {
        nlohmann::json parsed = nlohmann::json::parse(text);
        if (!parsed.is_object() && !parsed.is_array()) return false;
        out = std::move(parsed);
        return true;
    } catch (const std::exception&) {
        return false;
    }
}

void sanitize_source_paths(nlohmann::json& node, const std::string& pointer,
                           const fs::path& draft_root,
                           const SourcePathAssetContext& asset_context,
                           std::map<std::string, std::string>& tokens_by_raw,
                           nlohmann::json& path_map, std::string_view target_name,
                           const std::string& container_pointer,
                           const std::string& inherited_asset_id) {
    if (node.is_object()) {
        std::string owner_asset_id;
        if (container_pointer.empty()) {
            auto owner_it = asset_context.owner_pointer_assets.find(pointer);
            if (owner_it != asset_context.owner_pointer_assets.end()) owner_asset_id = owner_it->second;
        }

        for (auto it = node.begin(); it != node.end(); ++it) {
            const std::string child_pointer = pointer + "/" + escape_json_pointer(it.key());
            if (is_source_path_key(it.key()) && it.value().is_string()) {
                const std::string raw = it.value().get<std::string>();
                if (!raw.empty() && is_local_absolute_path(raw)) {
                    const std::string resolved = resolve_media_path(draft_root, raw);
                    const bool is_primary_key = (target_name == "metaInfo") ? (it.key() == "file_Path") : (it.key() == "path");
                    std::string location_asset_id = is_primary_key ? (owner_asset_id.empty() ? inherited_asset_id : owner_asset_id) : std::string();
                    if (location_asset_id.empty()) {
                        auto asset_it = asset_context.resolved_path_assets.find(resolved);
                        if (asset_it != asset_context.resolved_path_assets.end()) location_asset_id = asset_it->second;
                    }
                    const std::string location_pointer = container_pointer.empty() ? child_pointer : container_pointer;
                    const std::string inner_pointer = container_pointer.empty() ? std::string() : child_pointer;
                    auto [token_it, inserted] = tokens_by_raw.emplace(raw, "");
                    if (inserted) {
                        token_it->second = "$dc_capcut_path:" + std::to_string(tokens_by_raw.size());
                        std::string file_name = raw;
                        std::replace(file_name.begin(), file_name.end(), '\\', '/');
                        const std::string base_name = path_to_utf8(utf8_to_path(file_name).filename());
                        nlohmann::json entry = {
                            {"assetId", location_asset_id},
                            {"originalFileName", base_name},
                            {"locations", nlohmann::json::array()}
                        };
                        std::error_code ec;
                        const fs::path rel = fs::relative(utf8_to_path(resolved), draft_root, ec);
                        if (!ec && !rel.empty()) {
                            const auto first_part = rel.begin();
                            if (first_part != rel.end() && *first_part != "..") {
                                entry["relativePath"] = path_to_generic_utf8(rel);
                            }
                        }
                        path_map[token_it->second] = std::move(entry);
                    }
                    auto& entry = path_map.at(token_it->second);
                    if (entry.value("assetId", std::string()).empty() && !location_asset_id.empty()) {
                        entry["assetId"] = location_asset_id;
                    }
                    auto& locations = entry.at("locations");
                    bool seen = false;
                    for (auto& existing : locations) {
                        if (existing.is_object() && existing.value("target", "") == target_name &&
                            existing.value("pointer", "") == location_pointer &&
                            existing.value("innerPointer", std::string()) == inner_pointer) {
                            existing["assetId"] = location_asset_id;
                            seen = true;
                            break;
                        }
                    }
                    if (!seen) {
                        nlohmann::json loc = {{"target", std::string(target_name)}, {"pointer", location_pointer}, {"assetId", location_asset_id}};
                        if (!inner_pointer.empty()) loc["innerPointer"] = inner_pointer;
                        locations.push_back(std::move(loc));
                    }
                    it.value() = token_it->second;
                    continue;
                }
            }
            if (container_pointer.empty() && it.value().is_string()) {
                nlohmann::json decoded;
                if (decode_json_container_string(it.value().get<std::string>(), decoded)) {
                    nlohmann::json sanitized = decoded;
                    sanitize_source_paths(sanitized, "", draft_root, asset_context, tokens_by_raw, path_map,
                                          target_name, child_pointer, owner_asset_id);
                    if (sanitized != decoded) it.value() = sanitized.dump();
                }
                continue;
            }
            sanitize_source_paths(it.value(), child_pointer, draft_root, asset_context, tokens_by_raw, path_map,
                                  target_name, container_pointer, "");
        }
    } else if (node.is_array()) {
        for (size_t i = 0; i < node.size(); ++i) {
            sanitize_source_paths(node.at(i), pointer + "/" + std::to_string(i),
                                  draft_root, asset_context, tokens_by_raw, path_map, target_name,
                                  container_pointer, inherited_asset_id);
        }
    }
}

} // namespace

std::string string_field(const nlohmann::json& object, const char* key, const std::string& fallback) {
    if (!object.is_object()) return fallback;
    auto it = object.find(key);
    return it != object.end() && it->is_string() ? it->get<std::string>() : fallback;
}

double number_field(const nlohmann::json& object, const char* key, double fallback) {
    if (!object.is_object()) return fallback;
    auto it = object.find(key);
    if (it == object.end() || !it->is_number()) return fallback;
    const double value = it->get<double>();
    return std::isfinite(value) ? value : fallback;
}

bool bool_field(const nlohmann::json& object, const char* key, bool fallback) {
    if (!object.is_object()) return fallback;
    auto it = object.find(key);
    return it != object.end() && it->is_boolean() ? it->get<bool>() : fallback;
}

const nlohmann::json& object_field_or_empty(const nlohmann::json& object, const char* key) {
    static const nlohmann::json kEmpty = nlohmann::json::object();
    if (!object.is_object()) return kEmpty;
    auto it = object.find(key);
    return it != object.end() && it->is_object() ? *it : kEmpty;
}

const nlohmann::json& array_field_or_empty(const nlohmann::json& object, const char* key) {
    static const nlohmann::json kEmpty = nlohmann::json::array();
    if (!object.is_object()) return kEmpty;
    auto it = object.find(key);
    return it != object.end() && it->is_array() ? *it : kEmpty;
}

int64_t seconds_to_microseconds(double seconds) {
    if (!std::isfinite(seconds)) return 0;
    return static_cast<int64_t>(std::llround(std::max(0.0, seconds) * 1000000.0));
}

fs::path canonical_path(const fs::path& path) {
    std::error_code ec;
    fs::path result = fs::weakly_canonical(path, ec);
    if (ec || result.empty()) {
        ec.clear();
        result = fs::absolute(path, ec);
        if (ec) result = path;
        result = result.lexically_normal();
    }
    return result;
}

fs::path draft_root_from_source_file(const fs::path& source_file) {
    const fs::path parent = source_file.parent_path();
    const fs::path timelines_dir = parent.parent_path();
    if (to_lower_ascii(path_to_utf8(timelines_dir.filename())) == "timelines" && timelines_dir.has_parent_path()) {
        return timelines_dir.parent_path();
    }
    return parent;
}

nlohmann::json text_content_object(const nlohmann::json& material, bool* out_is_string) {
    nlohmann::json content = nlohmann::json::object();
    bool content_is_string = true;
    if (material.contains("content")) {
        if (material.at("content").is_object()) {
            content = material.at("content");
            content_is_string = false;
        } else if (material.at("content").is_string()) {
            try {
                nlohmann::json parsed = nlohmann::json::parse(material.at("content").get<std::string>());
                if (parsed.is_object()) content = parsed;
            } catch (const std::exception&) {
            }
        }
    }
    if (out_is_string) *out_is_string = content_is_string;
    return content;
}

std::string text_from_material(const nlohmann::json& material, nlohmann::json* parsed_content) {
    auto it = material.find("content");
    if (it == material.end()) return {};
    if (it->is_object()) {
        if (parsed_content) *parsed_content = *it;
        return string_field(*it, "text");
    }
    if (!it->is_string()) return {};
    const std::string encoded = it->get<std::string>();
    if (encoded.empty()) return {};
    try {
        nlohmann::json content = nlohmann::json::parse(encoded);
        if (content.is_object()) {
            const std::string text = string_field(content, "text");
            if (parsed_content) *parsed_content = std::move(content);
            return text;
        }
    } catch (const std::exception&) {
    }
    return encoded;
}

double microseconds_to_seconds(double microseconds) {
    return std::isfinite(microseconds) ? std::max(0.0, microseconds / 1000000.0) : 0.0;
}

double microseconds_to_seconds(const nlohmann::json& value) {
    return value.is_number() ? microseconds_to_seconds(value.get<double>()) : 0.0;
}

std::optional<RGBA> parse_color(const nlohmann::json& value) {
    if (value.is_string()) {
        std::string text = trim_ascii(value.get<std::string>());
        if (!text.empty() && text.front() == '#') text.erase(text.begin());
        if (text.size() != 6 && text.size() != 8) return std::nullopt;
        for (const char ch : text) {
            if (!std::isxdigit(static_cast<unsigned char>(ch))) return std::nullopt;
        }
        const auto number = static_cast<unsigned int>(std::stoul(text, nullptr, 16));
        const bool alpha = text.size() == 8;
        return RGBA{
            static_cast<double>((number >> (alpha ? 24 : 16)) & 0xFF) / 255.0,
            static_cast<double>((number >> (alpha ? 16 : 8)) & 0xFF) / 255.0,
            static_cast<double>((number >> (alpha ? 8 : 0)) & 0xFF) / 255.0,
            alpha ? static_cast<double>(number & 0xFF) / 255.0 : 1.0
        };
    }
    if (value.is_array() && (value.size() == 3 || value.size() == 4)) {
        double components[4] = {1.0, 1.0, 1.0, 1.0};
        for (size_t i = 0; i < value.size(); ++i) {
            if (!value.at(i).is_number()) return std::nullopt;
            components[i] = std::clamp(value.at(i).get<double>(), 0.0, 1.0);
        }
        return RGBA{components[0], components[1], components[2], components[3]};
    }
    if (value.is_object() && value.contains("r") && value.contains("g") && value.contains("b") &&
        value.at("r").is_number() && value.at("g").is_number() && value.at("b").is_number()) {
        const double a = value.contains("a") && value.at("a").is_number() ? value.at("a").get<double>() : 1.0;
        return RGBA{
            std::clamp(value.at("r").get<double>(), 0.0, 1.0),
            std::clamp(value.at("g").get<double>(), 0.0, 1.0),
            std::clamp(value.at("b").get<double>(), 0.0, 1.0),
            std::clamp(a, 0.0, 1.0)
        };
    }
    return std::nullopt;
}

bool is_supported_plaintext_draft(const nlohmann::json& value) {
    return value.is_object() && value.contains("tracks") && value.at("tracks").is_array() &&
        value.contains("materials") && value.at("materials").is_object();
}

bool read_plaintext_json_object(const fs::path& path, nlohmann::json& out, std::string* error) {
    out = nlohmann::json();
    std::error_code ec;
    if (!fs::exists(path, ec) || !fs::is_regular_file(path, ec)) {
        if (error) *error = "file does not exist or is not a regular file";
        return false;
    }
    std::ifstream input(path, std::ios::binary);
    if (!input) {
        if (error) *error = "cannot open file for reading";
        return false;
    }
    std::string text((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    if (text.size() >= 3 && static_cast<unsigned char>(text[0]) == 0xEF &&
        static_cast<unsigned char>(text[1]) == 0xBB && static_cast<unsigned char>(text[2]) == 0xBF) {
        text.erase(0, 3);
    }
    if (trim_ascii(text).empty()) {
        if (error) *error = "file is empty";
        return false;
    }
    try {
        nlohmann::json parsed = nlohmann::json::parse(text);
        if (!parsed.is_object()) {
            if (error) *error = "JSON root is not an object (encrypted drafts are not plaintext JSON objects)";
            return false;
        }
        out = std::move(parsed);
        return true;
    } catch (const std::exception& e) {
        if (error) *error = std::string("invalid JSON: ") + e.what();
        return false;
    }
}

bool read_supported_plaintext_draft(const fs::path& path, nlohmann::json& out, std::string* error) {
    nlohmann::json parsed;
    if (!read_plaintext_json_object(path, parsed, error)) return false;
    if (!is_supported_plaintext_draft(parsed)) {
        if (error) *error = "JSON object lacks plaintext draft tracks array or materials object";
        return false;
    }
    out = std::move(parsed);
    return true;
}

fs::path expand_draft_path(const fs::path& draft_root, const std::string& raw_path) {
    if (raw_path.empty()) return {};
    static const std::string kPlaceholderPrefix = "##_draftpath_placeholder_";
    fs::path path;
    if (raw_path.rfind(kPlaceholderPrefix, 0) == 0) {
        const size_t close = raw_path.find("##", kPlaceholderPrefix.size());
        if (close != std::string::npos) {
            std::string suffix = raw_path.substr(close + 2);
            std::replace(suffix.begin(), suffix.end(), '\\', '/');
            while (!suffix.empty() && suffix.front() == '/') suffix.erase(suffix.begin());
            path = suffix.empty() ? draft_root : (draft_root / utf8_to_path(suffix));
        }
    }
    if (path.empty()) {
        std::string normalized = raw_path;
        std::replace(normalized.begin(), normalized.end(), '\\', '/');
        path = utf8_to_path(normalized);
        if (path.is_relative()) path = draft_root / path;
    }
    std::error_code ec;
    const fs::path canonical = fs::weakly_canonical(path, ec);
    return ec ? path.lexically_normal() : canonical;
}

std::string resolve_media_path(const fs::path& draft_root, const std::string& raw_path) {
    const fs::path expanded = expand_draft_path(draft_root, raw_path);
    return expanded.empty() ? std::string() : path_to_generic_utf8(expanded);
}

bool is_local_absolute_path(const std::string& raw_path) {
    if (raw_path.size() >= 3 && std::isalpha(static_cast<unsigned char>(raw_path[0])) &&
        raw_path[1] == ':' && (raw_path[2] == '/' || raw_path[2] == '\\')) {
        return true;
    }
    if (raw_path.rfind("\\\\", 0) == 0 || raw_path.rfind("//", 0) == 0) return true;
    if (!raw_path.empty() && raw_path.front() == '/') return true;
    return utf8_to_path(raw_path).is_absolute();
}

std::string variant_from_platform(const nlohmann::json& root) {
    if (!root.is_object() || !root.contains("platform") || !root.at("platform").is_object()) return {};
    return to_lower_ascii(scalar_version_string(root.at("platform"), "app_source"));
}

std::string app_version_from_platform(const nlohmann::json& root) {
    if (!root.is_object() || !root.contains("platform") || !root.at("platform").is_object()) return {};
    return scalar_version_string(root.at("platform"), "app_version");
}

nlohmann::json draft_version_from_root(const nlohmann::json& root) {
    if (!root.is_object()) return nullptr;
    auto it = root.find("version");
    if (it == root.end() || (!it->is_number() && !it->is_string())) return nullptr;
    return *it;
}

std::string draft_new_version_from_root(const nlohmann::json& root) {
    return scalar_version_string(root, "new_version");
}

nlohmann::json feature_matrix() {
    return {
        {"static_transform", "native"},
        {"constant_speed", "native"},
        {"constant_volume", "native"},
        {"volume_mute", "native"},
        {"plain_text", "native"},
        {"microsecond_timebase", "native"},
        {"static_position", "approximate"},
        {"base_text_style", "approximate"},
        {"raw_source_document", "preserved"},
        {"raw_source_identity", "preserved"},
        {"opacity", "approximate"},
        {"scale_keyframes", "native"},
        {"position_keyframes", "native"},
        {"rotation_keyframes", "native"},
        {"alpha_keyframes", "approximate"},
        {"volume_keyframes", "approximate"},
        {"common_keyframes", "approximate"},
        {"transitions", "approximate"},
        {"cc_dissolve_transition", "approximate"},
        {"lv_transitions", "approximate"},
        {"masks", "unsupported"},
        {"common_mask", "approximate"},
        {"common_masks", "unsupported"},
        {"audio_fades", "approximate"},
        {"video_effects", "approximate"},
        {"effects_filter", "approximate"},
        {"blend_mode", "native"},
        {"chroma_key", "native"},
        {"background_fill", "approximate"},
        {"reverse_playback", "native"},
        {"preserve_pitch", "native"},
        {"basic_color_adjust", "approximate"},
        {"cc_vhs_horror", "approximate"},
        {"cc_vintage_filter", "approximate"},
        {"cc_text_fade_animation", "approximate"},
        {"material_animations", "unsupported"},
        {"stickers", "unsupported"},
        {"text_range_styles", "approximate"},
        {"text_words", "unsupported"},
        {"curve_speed", "unverified"},
        {"mask_geometry_keyframes", "unverified"},
        {"proprietary_filter_params", "unverified"},
        {"flower_text", "unverified"},
        {"chinese_emoji_text_ranges", "unverified"}
    };
}

void append_warning(nlohmann::json& warnings, const std::string& code, const std::string& message,
                    const std::string& segment_id, const std::string& feature,
                    const std::string& material_id, const std::string& severity,
                    bool raw_preserved) {
    warnings.push_back({
        {"code", code},
        {"message", message},
        {"segmentId", segment_id},
        {"feature", feature},
        {"severity", severity},
        {"materialId", material_id},
        {"rawPreserved", raw_preserved}
    });
}

namespace {
void enrich_path_map_locations(nlohmann::json& path_map, const nlohmann::json& orig_doc,
                               const nlohmann::json* orig_meta, const std::string& target_filter);
}

nlohmann::json build_source_package(const nlohmann::json& document,
                                   const nlohmann::json* meta_info,
                                   const fs::path& draft_root,
                                   const std::string& source_file,
                                   const SourcePathAssetContext& asset_context,
                                   size_t* raw_preserved_count) {
    nlohmann::json saved_document = document;
    nlohmann::json path_map = nlohmann::json::object();
    std::map<std::string, std::string> tokens_by_raw;
    sanitize_source_paths(saved_document, "", draft_root, asset_context, tokens_by_raw, path_map, "document", "", "");

    size_t preserved_count = count_object_members(saved_document);
    nlohmann::json package = {
        {"schemaVersion", 1},
        {"variant", variant_from_platform(document)},
        {"appVersion", app_version_from_platform(document)},
        {"draftVersion", draft_version_from_root(document)},
        {"draftNewVersion", draft_new_version_from_root(document)},
        {"sourceFile", source_file},
        {"document", std::move(saved_document)},
        {"pathMap", std::move(path_map)}
    };
    if (meta_info && meta_info->is_object()) {
        nlohmann::json saved_meta = *meta_info;
        sanitize_source_paths(saved_meta, "", draft_root, asset_context, tokens_by_raw, package["pathMap"], "metaInfo", "", "");
        preserved_count += count_object_members(saved_meta);
        package["metaInfo"] = std::move(saved_meta);
    }
    enrich_path_map_locations(package["pathMap"], document, meta_info ? meta_info : nullptr, "document");
    if (meta_info) enrich_path_map_locations(package["pathMap"], document, meta_info, "metaInfo");
    package["rawPreservedCount"] = preserved_count;
    if (raw_preserved_count) *raw_preserved_count = preserved_count;
    return package;
}

size_t utf16_length(const std::string& text) {
    size_t units = 0;
    for (size_t i = 0; i < text.size();) {
        const unsigned char lead = static_cast<unsigned char>(text[i]);
        uint32_t code_point = lead;
        size_t width = 1;
        if ((lead & 0xE0u) == 0xC0u && i + 1 < text.size()) {
            code_point = ((lead & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu);
            width = 2;
        } else if ((lead & 0xF0u) == 0xE0u && i + 2 < text.size()) {
            code_point = ((lead & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                (static_cast<unsigned char>(text[i + 2]) & 0x3Fu);
            width = 3;
        } else if ((lead & 0xF8u) == 0xF0u && i + 3 < text.size()) {
            code_point = ((lead & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) |
                (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            width = 4;
        }
        units += code_point > 0xFFFFu ? 2u : 1u;
        i += width;
    }
    return units;
}

std::string rgba_to_hex_string(const RGBA& color, bool include_alpha) {
    auto clamp255 = [](double v) -> unsigned int {
        return static_cast<unsigned int>(std::lround(std::clamp(v, 0.0, 1.0) * 255.0));
    };
    const unsigned int r = clamp255(color.r);
    const unsigned int g = clamp255(color.g);
    const unsigned int b = clamp255(color.b);
    const unsigned int a = clamp255(color.a);
    const char* digits = "0123456789ABCDEF";
    auto byte_hex = [&](unsigned int v) {
        std::string s;
        s.push_back(digits[(v >> 4) & 0xF]);
        s.push_back(digits[v & 0xF]);
        return s;
    };
    std::string out = "#" + byte_hex(r) + byte_hex(g) + byte_hex(b);
    if (include_alpha) out += byte_hex(a);
    return out;
}

nlohmann::json rgba_to_color_array(const RGBA& color) {
    return nlohmann::json::array({color.r, color.g, color.b});
}

namespace {

std::string unescape_json_pointer_token(const std::string& token) {
    std::string out;
    out.reserve(token.size());
    for (size_t i = 0; i < token.size(); ++i) {
        if (token[i] == '~' && i + 1 < token.size()) {
            if (token[i + 1] == '1') { out.push_back('/'); ++i; continue; }
            if (token[i + 1] == '0') { out.push_back('~'); ++i; continue; }
        }
        out.push_back(token[i]);
    }
    return out;
}

std::string path_value_from_original(const nlohmann::json& source_root, const std::string& ptr, const std::string& inner_ptr) {
    const nlohmann::json* node = find_by_json_pointer(source_root, ptr);
    if (!node || !node->is_string()) return {};
    const std::string raw = node->get<std::string>();
    if (inner_ptr.empty()) return raw;
    nlohmann::json decoded;
    if (!decode_json_container_string(raw, decoded)) return {};
    const nlohmann::json* inner_node = find_by_json_pointer(decoded, inner_ptr);
    return (inner_node && inner_node->is_string()) ? inner_node->get<std::string>() : std::string();
}

std::string json_string_or(const nlohmann::json& obj, const char* key, const std::string& fallback = "") {
    if (!obj.is_object()) return fallback;
    auto it = obj.find(key);
    return (it != obj.end() && it->is_string()) ? it->get<std::string>() : fallback;
}

struct StablePathContext {
    std::string segment_id;
    std::string material_bucket;
    std::string material_id;
    std::string sub_pointer;
};

std::string unescape_ptr_token_local(const std::string& token) {
    std::string out;
    for (size_t i = 0; i < token.size(); ++i) {
        if (token[i] == '~' && i + 1 < token.size()) {
            if (token[i + 1] == '1') { out.push_back('/'); ++i; continue; }
            if (token[i + 1] == '0') { out.push_back('~'); ++i; continue; }
        }
        out.push_back(token[i]);
    }
    return out;
}

std::vector<std::string> split_raw_ptr_tokens(const std::string& ptr) {
    std::vector<std::string> out;
    size_t pos = 0;
    while (pos < ptr.size()) {
        if (ptr[pos] != '/') break;
        size_t slash = ptr.find('/', pos + 1);
        out.push_back(ptr.substr(pos + 1, slash == std::string::npos ? std::string::npos : slash - pos - 1));
        if (slash == std::string::npos) break;
        pos = slash;
    }
    return out;
}

std::string join_ptr_tail(const std::vector<std::string>& toks, size_t from) {
    std::string out;
    for (size_t i = from; i < toks.size(); ++i) out += "/" + toks[i];
    return out;
}

StablePathContext stable_path_context(const nlohmann::json& root, const std::string& ptr) {
    StablePathContext ctx;
    const auto toks = split_raw_ptr_tokens(ptr);
    if (toks.size() >= 5 && unescape_ptr_token_local(toks[0]) == "tracks" &&
        unescape_ptr_token_local(toks[2]) == "segments") {
        const std::string idx_s = unescape_ptr_token_local(toks[1]);
        const std::string si_s = unescape_ptr_token_local(toks[3]);
        if (!idx_s.empty() && idx_s.find_first_not_of("0123456789") == std::string::npos &&
            !si_s.empty() && si_s.find_first_not_of("0123456789") == std::string::npos) {
            const std::string seg_base = "/" + toks[0] + "/" + toks[1] + "/" + toks[2] + "/" + toks[3];
            const nlohmann::json* seg = find_by_json_pointer(root, seg_base);
            if (seg && seg->is_object()) {
                auto sit = seg->find("id");
                if (sit != seg->end() && sit->is_string()) ctx.segment_id = sit->get<std::string>();
                if (!ctx.segment_id.empty()) ctx.sub_pointer = join_ptr_tail(toks, 4);
            }
        }
    } else if (toks.size() >= 4 && unescape_ptr_token_local(toks[0]) == "materials") {
        const std::string idx_s = unescape_ptr_token_local(toks[2]);
        if (!idx_s.empty() && idx_s.find_first_not_of("0123456789") == std::string::npos) {
            const std::string mat_base = "/" + toks[0] + "/" + toks[1] + "/" + toks[2];
            const nlohmann::json* mat = find_by_json_pointer(root, mat_base);
            if (mat && mat->is_object()) {
                auto mit = mat->find("id");
                if (mit != mat->end() && mit->is_string()) ctx.material_id = mit->get<std::string>();
                if (!ctx.material_id.empty()) {
                    ctx.material_bucket = unescape_ptr_token_local(toks[1]);
                    ctx.sub_pointer = join_ptr_tail(toks, 3);
                }
            }
        }
    }
    return ctx;
}

void enrich_path_map_locations(nlohmann::json& path_map, const nlohmann::json& orig_doc,
                               const nlohmann::json* orig_meta, const std::string& target_filter) {
    if (!path_map.is_object()) return;
    for (auto& item : path_map.items()) {
        if (!item.value().is_object() || !item.value().contains("locations") || !item.value().at("locations").is_array()) continue;
        for (auto& loc : item.value().at("locations")) {
            if (!loc.is_object() || json_string_or(loc, "target") != target_filter) continue;
            const std::string lp = json_string_or(loc, "pointer");
            const nlohmann::json& root_ref = (target_filter == "metaInfo" && orig_meta) ? *orig_meta : orig_doc;
            const StablePathContext sc = stable_path_context(root_ref, lp);
            if (!sc.segment_id.empty()) loc["segmentId"] = sc.segment_id;
            if (!sc.material_id.empty()) { loc["materialId"] = sc.material_id; loc["materialBucket"] = sc.material_bucket; }
            if (!sc.sub_pointer.empty()) loc["subPointer"] = sc.sub_pointer;
        }
    }
}

std::string resolve_token_value(const std::string& token, const std::string& loc_pointer,
                                const std::string& inner_pointer, const std::string& target_name,
                                const CapCutPathRestoreOptions& options) {
    static const std::string kPrefix = "$dc_capcut_path:";
    if (token.rfind(kPrefix, 0) != 0 || token.size() == kPrefix.size()) return token;
    for (size_t i = kPrefix.size(); i < token.size(); ++i) {
        if (token[i] < '0' || token[i] > '9') return token;
    }
    const nlohmann::json* entry_ptr = nullptr;
    if (options.path_map && options.path_map->is_object()) {
        auto it = options.path_map->find(token);
        if (it != options.path_map->end() && it->is_object()) entry_ptr = &*it;
    }

    const nlohmann::json* chosen_loc = nullptr;
    std::string asset_id;
    if (entry_ptr) {
        const nlohmann::json* locs = nullptr;
        auto lit = entry_ptr->find("locations");
        if (lit != entry_ptr->end() && lit->is_array()) locs = &*lit;

        if (locs) {
            for (const auto& loc : *locs) {
                if (!loc.is_object()) continue;
                if (json_string_or(loc, "target") == target_name &&
                    json_string_or(loc, "pointer") == loc_pointer &&
                    json_string_or(loc, "innerPointer") == inner_pointer) {
                    chosen_loc = &loc;
                    break;
                }
            }
        }
        if (!chosen_loc && locs && target_name == "document" && options.current_document) {
            const StablePathContext cur_sc = stable_path_context(*options.current_document, loc_pointer);
            if (!cur_sc.sub_pointer.empty() && (!cur_sc.segment_id.empty() || !cur_sc.material_id.empty())) {
                for (const auto& loc : *locs) {
                    if (!loc.is_object() || json_string_or(loc, "target") != target_name) continue;
                    const std::string seg_match = json_string_or(loc, "segmentId");
                    const std::string sub_match = json_string_or(loc, "subPointer");
                    if (!seg_match.empty() && seg_match == cur_sc.segment_id && sub_match == cur_sc.sub_pointer) {
                        chosen_loc = &loc;
                        break;
                    }
                    const std::string mat_match = json_string_or(loc, "materialId");
                    if (!mat_match.empty() && !cur_sc.material_id.empty() && mat_match == cur_sc.material_id &&
                        json_string_or(loc, "materialBucket") == cur_sc.material_bucket && sub_match == cur_sc.sub_pointer) {
                        chosen_loc = &loc;
                        break;
                    }
                }
            }
        }
        if (!chosen_loc && locs) {
            StablePathContext cur_sc;
            bool have_cur_sc = false;
            if (target_name == "document" && options.current_document) {
                cur_sc = stable_path_context(*options.current_document, loc_pointer);
                have_cur_sc = !cur_sc.material_id.empty() && !cur_sc.sub_pointer.empty();
            }
            int best_score = 15;
            for (const auto& loc : *locs) {
                if (!loc.is_object()) continue;
                if (json_string_or(loc, "target") != target_name) continue;
                const std::string lp = json_string_or(loc, "pointer");
                const std::string lip = json_string_or(loc, "innerPointer");
                const bool outer_ptr_eq = (lp == loc_pointer);
                const bool inner_eq = (!inner_pointer.empty() && lip == inner_pointer);
                bool stable_mat_eq = false;
                if (have_cur_sc) {
                    const std::string loc_mat = json_string_or(loc, "materialId");
                    const std::string loc_sub = json_string_or(loc, "subPointer");
                    stable_mat_eq = !loc_mat.empty() && loc_mat == cur_sc.material_id &&
                        json_string_or(loc, "materialBucket") == cur_sc.material_bucket &&
                        (loc_sub.empty() || loc_sub == cur_sc.sub_pointer);
                }
                bool allow = false;
                if (inner_pointer.empty()) {
                    allow = outer_ptr_eq;
                } else {
                    allow = (outer_ptr_eq && inner_eq) || (inner_eq && stable_mat_eq);
                }
                if (!allow) continue;
                int score = 0;
                if (outer_ptr_eq) score += 32;
                if (inner_eq) score += 16;
                if (stable_mat_eq) score += 8;
                if (score > best_score) {
                    best_score = score;
                    chosen_loc = &loc;
                }
            }
        }

        std::string loc_asset_id = chosen_loc ? json_string_or(*chosen_loc, "assetId") : std::string();
        asset_id = chosen_loc ? loc_asset_id : json_string_or(*entry_ptr, "assetId");
    }

    if (!asset_id.empty()) {
        if (options.asset_paths) {
            auto ait = options.asset_paths->find(asset_id);
            if (ait != options.asset_paths->end() && !ait->second.empty()) {
                return ait->second;
            }
        }
        if (options.warnings) {
            append_warning(*options.warnings, "asset_path_unavailable",
                "Asset referenced by path token was deleted or has an empty current path; wrote an empty path instead of a stale path: " + asset_id,
                "", "path_recovery", asset_id, "warning", false);
        }
        return "";
    }

    if (chosen_loc) {
        const std::string loc_target = json_string_or(*chosen_loc, "target", target_name);
        const nlohmann::json* source_root = (loc_target == "metaInfo") ? options.source_meta_info : options.source_document;
        if (source_root) {
            const std::string original = path_value_from_original(
                *source_root, json_string_or(*chosen_loc, "pointer"), json_string_or(*chosen_loc, "innerPointer"));
            if (!original.empty() && original.rfind(kPrefix, 0) != 0) return original;
        }
    }

    std::string rel = entry_ptr ? json_string_or(*entry_ptr, "relativePath") : std::string();
    if (!rel.empty()) {
        fs::path resolved = options.draft_root.empty() ? utf8_to_path(rel) : expand_draft_path(options.draft_root, rel);
        const std::string resolved_str = path_to_generic_utf8(resolved);
        if (options.warnings) {
            append_warning(*options.warnings, "path_relative_fallback",
                "Original resource file was unavailable for pointer restore; used pathMap relativePath instead: " + token,
                "", "path_recovery", asset_id, "warning", false);
        }
        if (!resolved_str.empty()) return resolved_str;
        return rel;
    }

    if (options.warnings) {
        append_warning(*options.warnings, "path_token_unresolved",
            "Could not restore an original path token and wrote an empty string instead: " + token,
            "", "path_recovery", asset_id, "warning", false);
    }
    return "";
}

std::string replace_tokens_textually(const std::string& text, const std::string& loc_pointer,
                                     const std::string& inner_pointer, const std::string& target_name,
                                     const CapCutPathRestoreOptions& options) {
    static const std::string kPrefix = "$dc_capcut_path:";
    std::string out;
    size_t pos = 0;
    while (pos < text.size()) {
        const size_t found = text.find(kPrefix, pos);
        if (found == std::string::npos) {
            out.append(text, pos, std::string::npos);
            break;
        }
        out.append(text, pos, found - pos);
        size_t end = found + kPrefix.size();
        while (end < text.size() && text[end] >= '0' && text[end] <= '9') ++end;
        const std::string token = text.substr(found, end - found);
        const std::string restored = resolve_token_value(token, loc_pointer, inner_pointer, target_name, options);
        out += (restored.rfind(kPrefix, 0) == 0) ? std::string() : restored;
        pos = end;
    }
    return out;
}

void restore_paths_walk(nlohmann::json& node, const std::string& pointer, const std::string& container_pointer,
                        const std::string& target_name, const CapCutPathRestoreOptions& options, bool& changed) {
    if (node.is_object()) {
        for (auto it = node.begin(); it != node.end(); ++it) {
            const std::string child_pointer = pointer + "/" + escape_json_pointer(it.key());
            if (it.value().is_string()) {
                std::string s = it.value().get<std::string>();
                static const std::string kPrefix = "$dc_capcut_path:";
                if (s.rfind(kPrefix, 0) == 0) {
                    const std::string loc_ptr = container_pointer.empty() ? child_pointer : container_pointer;
                    const std::string inner_ptr = container_pointer.empty() ? std::string() : child_pointer;
                    it.value() = resolve_token_value(s, loc_ptr, inner_ptr, target_name, options);
                    changed = true;
                    continue;
                }
                if (container_pointer.empty()) {
                    nlohmann::json decoded;
                    if (decode_json_container_string(s, decoded)) {
                        bool inner_changed = false;
                        restore_paths_walk(decoded, "", child_pointer, target_name, options, inner_changed);
                        if (inner_changed) {
                            s = decoded.dump();
                            it.value() = s;
                            changed = true;
                        }
                    }
                }
                if (s.find(kPrefix) != std::string::npos) {
                    const std::string loc_ptr = container_pointer.empty() ? child_pointer : container_pointer;
                    const std::string inner_ptr = container_pointer.empty() ? std::string() : child_pointer;
                    it.value() = replace_tokens_textually(s, loc_ptr, inner_ptr, target_name, options);
                    changed = true;
                }
                continue;
            }
            restore_paths_walk(it.value(), child_pointer, container_pointer, target_name, options, changed);
        }
    } else if (node.is_array()) {
        for (size_t i = 0; i < node.size(); ++i) {
            restore_paths_walk(node.at(i), pointer + "/" + std::to_string(i), container_pointer, target_name, options, changed);
        }
    }
}

} // namespace

const nlohmann::json* find_by_json_pointer(const nlohmann::json& root, const std::string& pointer) {
    if (pointer.empty()) return &root;
    if (pointer.front() != '/') return nullptr;
    const nlohmann::json* cur = &root;
    size_t pos = 1;
    while (true) {
        const size_t slash = pointer.find('/', pos);
        const std::string raw_key = pointer.substr(pos, slash == std::string::npos ? std::string::npos : slash - pos);
        const std::string key = unescape_json_pointer_token(raw_key);
        if (cur->is_object()) {
            auto it = cur->find(key);
            if (it == cur->end()) return nullptr;
            cur = &*it;
        } else if (cur->is_array()) {
            if (key.empty() || key.find_first_not_of("0123456789") != std::string::npos) return nullptr;
            size_t idx = 0;
            try { idx = static_cast<size_t>(std::stoull(key)); } catch (...) { return nullptr; }
            if (idx >= cur->size()) return nullptr;
            cur = &cur->at(idx);
        } else {
            return nullptr;
        }
        if (slash == std::string::npos) return cur;
        pos = slash + 1;
    }
}

void restore_capcut_source_paths(nlohmann::json& root, const std::string& target_name,
                                const CapCutPathRestoreOptions& options) {
    bool changed = false;
    restore_paths_walk(root, "", "", target_name, options, changed);
}

} // namespace directcut::capcut
