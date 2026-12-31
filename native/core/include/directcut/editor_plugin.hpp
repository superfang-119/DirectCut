// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <nlohmann/json.hpp>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace directcut {

struct EditorPluginAction {
    std::string id = "apply";
    std::string tool;
    nlohmann::json arguments = nlohmann::json::object();
};

struct EditorPlugin {
    int api_version = 1;
    std::string id;
    std::string version;
    std::string name;
    std::string description;
    std::string lifecycle;
    std::string config_path;
    std::set<std::string> permissions;
    EditorPluginAction action;
    nlohmann::json input_schema = nlohmann::json::object();
};

struct EditorPluginIssue {
    std::string config_path;
    std::string error;
};

struct EditorPluginLoadResult {
    std::vector<EditorPlugin> plugins;
    std::vector<EditorPluginIssue> invalid;
};

EditorPluginLoadResult load_editor_plugins(const std::vector<std::string>& directories);
const EditorPlugin* find_editor_plugin(const EditorPluginLoadResult& loaded, std::string_view id);
nlohmann::json editor_plugin_to_json(const EditorPlugin& plugin, bool detailed = false);
nlohmann::json editor_plugin_issue_to_json(const EditorPluginIssue& issue);
nlohmann::json resolve_editor_plugin_invocation(const EditorPlugin& plugin, const nlohmann::json& input);

} // namespace directcut
