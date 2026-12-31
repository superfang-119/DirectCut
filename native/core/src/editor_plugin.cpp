// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/editor_plugin.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <limits>
#include <regex>
#include <stdexcept>
#include <unordered_set>

namespace directcut {
namespace {

namespace fs = std::filesystem;

std::string required_permission_for_tool(const std::string& tool) {
    if (tool == "set_captions") return "captions.write";
    if (tool == "manage_keyframes") return "timeline.write";
    if (tool == "manage_fx_packages") return "effects.write";
    return {};
}

void validate_input_schema(const nlohmann::json& schema) {
    if (!schema.is_object() || schema.value("type", "object") != "object") {
        throw std::invalid_argument("inputSchema must be an object schema.");
    }
    const auto properties = schema.value("properties", nlohmann::json::object());
    if (!properties.is_object()) throw std::invalid_argument("inputSchema.properties must be an object.");
    std::unordered_set<std::string> paths;
    for (const auto& [key, spec] : properties.items()) {
        if (!spec.is_object()) throw std::invalid_argument("Input definition must be an object: " + key);
        const std::string type = spec.value("type", "");
        if (type != "string" && type != "number" && type != "boolean") {
            throw std::invalid_argument("Unsupported input type for " + key + ": " + type);
        }
        std::string path = spec.value("path", "/" + key);
        if (path.empty() || path.front() != '/' || path.size() > 200 || path.find('~') != std::string::npos ||
            path.find("..") != std::string::npos || !paths.insert(path).second) {
            throw std::invalid_argument("Invalid or duplicate input path for " + key + ".");
        }
        if (type == "string") {
            const int min_length = spec.value("minLength", 0);
            const int max_length = spec.value("maxLength", 4096);
            if (min_length < 0 || max_length < min_length || max_length > 4096) {
                throw std::invalid_argument("Invalid string length limits for " + key + ".");
            }
        } else if (type == "number") {
            if (spec.contains("minimum") && !spec["minimum"].is_number()) throw std::invalid_argument("Invalid minimum for " + key + ".");
            if (spec.contains("maximum") && !spec["maximum"].is_number()) throw std::invalid_argument("Invalid maximum for " + key + ".");
            const double minimum = spec.value("minimum", -std::numeric_limits<double>::infinity());
            const double maximum = spec.value("maximum", std::numeric_limits<double>::infinity());
            if (minimum > maximum) throw std::invalid_argument("Invalid numeric limits for " + key + ".");
        }
    }
    if (schema.contains("required")) {
        if (!schema["required"].is_array()) throw std::invalid_argument("inputSchema.required must be an array.");
        for (const auto& required : schema["required"]) {
            if (!required.is_string() || !properties.contains(required.get<std::string>())) {
                throw std::invalid_argument("Required input is not declared in properties.");
            }
        }
    }
}

EditorPlugin parse_editor_plugin(const fs::path& path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("Cannot read editor plugin config.");
    input.seekg(0, std::ios::end);
    const auto size = input.tellg();
    if (size < 0 || size > 65536) throw std::runtime_error("Editor plugin config exceeds the 64 KiB limit.");
    input.seekg(0, std::ios::beg);
    nlohmann::json root;
    input >> root;
    if (!root.is_object()) throw std::invalid_argument("Editor plugin config must be a JSON object.");
    if (!root.contains("apiVersion") || !root["apiVersion"].is_number_integer() || root["apiVersion"].get<int>() != 1) {
        throw std::invalid_argument("Only Editor Plugin API apiVersion=1 is supported.");
    }
    EditorPlugin plugin;
    plugin.id = root.value("id", "");
    plugin.version = root.value("version", "");
    plugin.name = root.value("name", plugin.id);
    plugin.description = root.value("description", "");
    plugin.lifecycle = "validated";
    plugin.config_path = path_to_generic_utf8(path);
    if (!std::regex_match(plugin.id, std::regex("[a-z0-9]+(?:[._-][a-z0-9]+)*")) || plugin.id.size() > 128) {
        throw std::invalid_argument("Invalid editor plugin id.");
    }
    if (!std::regex_match(plugin.version, std::regex("[0-9]+\\.[0-9]+\\.[0-9]+"))) {
        throw std::invalid_argument("Editor plugin version must use semantic major.minor.patch form.");
    }
    if (!root.contains("permissions") || !root["permissions"].is_array()) {
        throw std::invalid_argument("Editor plugin permissions array is required.");
    }
    for (const auto& permission : root["permissions"]) {
        if (!permission.is_string()) throw std::invalid_argument("Editor plugin permissions must be strings.");
        const std::string value = permission.get<std::string>();
        if (value != "captions.write" && value != "timeline.write" && value != "effects.write") {
            throw std::invalid_argument("Unsupported editor plugin permission: " + value);
        }
        plugin.permissions.insert(value);
    }
    const auto& action = root.at("action");
    if (!action.is_object()) throw std::invalid_argument("Editor plugin action must be an object.");
    plugin.action.id = action.value("id", "apply");
    plugin.action.tool = action.value("tool", "");
    plugin.action.arguments = action.value("arguments", nlohmann::json::object());
    if (plugin.action.id.empty() || plugin.action.arguments.is_null() || !plugin.action.arguments.is_object()) {
        throw std::invalid_argument("Invalid editor plugin action id or arguments.");
    }
    const std::string required = required_permission_for_tool(plugin.action.tool);
    if (required.empty()) throw std::invalid_argument("Editor plugin tool is not allowlisted: " + plugin.action.tool);
    if (plugin.permissions.count(required) == 0) {
        throw std::invalid_argument("Editor plugin tool requires permission: " + required);
    }
    plugin.input_schema = root.value("inputSchema", nlohmann::json{{"type", "object"}, {"properties", nlohmann::json::object()}});
    validate_input_schema(plugin.input_schema);
    return plugin;
}

} // namespace

EditorPluginLoadResult load_editor_plugins(const std::vector<std::string>& directories) {
    EditorPluginLoadResult result;
    std::vector<fs::path> files;
    for (const auto& raw : directories) {
        if (raw.empty()) continue;
        std::error_code ec;
        fs::path directory = utf8_to_path(raw);
        if (fs::is_regular_file(directory, ec) && directory.filename() == "editor-plugin.json") {
            files.push_back(directory);
            continue;
        }
        if (!fs::is_directory(directory, ec)) continue;
        const auto root_config = directory / "editor-plugin.json";
        if (fs::is_regular_file(root_config, ec)) files.push_back(root_config);
        for (fs::directory_iterator it(directory, fs::directory_options::skip_permission_denied, ec), end; it != end; it.increment(ec)) {
            if (ec) break;
            const auto candidate = it->path() / "editor-plugin.json";
            if (fs::is_regular_file(candidate, ec)) files.push_back(candidate);
        }
    }
    std::sort(files.begin(), files.end(), [](const fs::path& a, const fs::path& b) {
        return path_to_generic_utf8(a) < path_to_generic_utf8(b);
    });
    std::unordered_set<std::string> seen;
    for (const auto& file : files) {
        try {
            auto plugin = parse_editor_plugin(file);
            if (!seen.insert(plugin.id).second) throw std::invalid_argument("Duplicate editor plugin id: " + plugin.id);
            result.plugins.push_back(std::move(plugin));
        } catch (const std::exception& error) {
            result.invalid.push_back({path_to_generic_utf8(file), error.what()});
        }
    }
    return result;
}

const EditorPlugin* find_editor_plugin(const EditorPluginLoadResult& loaded, const std::string_view id) {
    for (const auto& plugin : loaded.plugins) {
        if (plugin.id == id) return &plugin;
    }
    return nullptr;
}

nlohmann::json editor_plugin_to_json(const EditorPlugin& plugin, const bool detailed) {
    return {
        {"apiVersion", plugin.api_version},
        {"id", plugin.id},
        {"version", plugin.version},
        {"name", plugin.name},
        {"description", plugin.description},
        {"lifecycle", plugin.lifecycle},
        {"configPath", plugin.config_path},
        {"permissions", plugin.permissions},
        {"action", {
            {"id", plugin.action.id},
            {"tool", plugin.action.tool},
            {"arguments", plugin.action.arguments}
        }},
        {"inputSchema", detailed ? plugin.input_schema : nlohmann::json::object()}
    };
}

nlohmann::json editor_plugin_issue_to_json(const EditorPluginIssue& issue) {
    return {{"configPath", issue.config_path}, {"error", issue.error}};
}

nlohmann::json resolve_editor_plugin_invocation(const EditorPlugin& plugin, const nlohmann::json& input) {
    if (plugin.lifecycle != "validated") throw std::invalid_argument("Editor plugin is not validated.");
    if (!input.is_object()) throw std::invalid_argument("Editor plugin input must be an object.");
    const auto& schema = plugin.input_schema;
    const auto properties = schema.value("properties", nlohmann::json::object());
    for (const auto& [key, value] : input.items()) {
        if (!properties.contains(key)) throw std::invalid_argument("Unknown editor plugin input: " + key);
        const auto& spec = properties.at(key);
        const std::string type = spec.at("type").get<std::string>();
        if (type == "string") {
            if (!value.is_string()) throw std::invalid_argument("Input must be a string: " + key);
            const auto length = value.get<std::string>().size();
            if (length < static_cast<size_t>(spec.value("minLength", 0)) || length > static_cast<size_t>(spec.value("maxLength", 4096))) {
                throw std::invalid_argument("Input string length is outside the allowed range: " + key);
            }
        } else if (type == "number") {
            if (!value.is_number() || !std::isfinite(value.get<double>())) throw std::invalid_argument("Input must be a finite number: " + key);
            const double number = value.get<double>();
            if (number < spec.value("minimum", -std::numeric_limits<double>::infinity()) ||
                number > spec.value("maximum", std::numeric_limits<double>::infinity())) {
                throw std::invalid_argument("Input number is outside the allowed range: " + key);
            }
        } else if (!value.is_boolean()) {
            throw std::invalid_argument("Input must be a boolean: " + key);
        }
    }
    for (const auto& required : schema.value("required", nlohmann::json::array())) {
        const auto key = required.get<std::string>();
        if (!input.contains(key)) throw std::invalid_argument("Missing required editor plugin input: " + key);
    }
    auto arguments = plugin.action.arguments;
    for (const auto& [key, value] : input.items()) {
        const auto& spec = properties.at(key);
        const std::string path = spec.value("path", "/" + key);
        arguments[nlohmann::json::json_pointer(path)] = value;
    }
    return arguments;
}

} // namespace directcut
