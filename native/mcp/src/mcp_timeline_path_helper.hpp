// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "mcp_internal.hpp"

#include <filesystem>

namespace directcut::mcp_detail {

/// Resolves an asset for add_clip from either `asset_id` or local file `path`.
/// When `path` is supplied and not yet in the library, idempotently probes and imports it.
inline std::string resolve_or_import_clip_asset_id(
    const nlohmann::json& args,
    EditorModel& active,
    bool is_draft,
    bool& live_mutated
) {
    if (args.contains("asset_id") && args["asset_id"].is_string() &&
        !trim_str(args["asset_id"].get<std::string>()).empty()) {
        return find_asset_arg(args, active.project()).id;
    }
    const std::string raw_path = trim_str(args.value("path", ""));
    if (raw_path.empty()) {
        throw ToolError("add_clip requires either asset_id or path.");
    }
    std::error_code ec;
    const auto canon = std::filesystem::weakly_canonical(utf8_to_path(raw_path), ec);
    const std::string norm_key = to_lower(path_to_generic_utf8(ec ? utf8_to_path(raw_path) : canon));
    for (const auto& existing : active.project().assets) {
        std::error_code ec2;
        const auto ex_canon = std::filesystem::weakly_canonical(utf8_to_path(existing.path), ec2);
        const std::string ex_key = to_lower(path_to_generic_utf8(ec2 ? utf8_to_path(existing.path) : ex_canon));
        if (ex_key == norm_key) return existing.id;
    }
    const auto pr = probe_media_file(raw_path);
    if (!pr.ok) {
        throw ToolError("add_clip failed to import path '" + raw_path + "': " + pr.error);
    }
    MediaAsset imported = pr.asset;
    const std::string new_aid = imported.id;
    const bool changed = active.mutate([&](Project& q) { q.assets.push_back(std::move(imported)); });
    if (changed && !is_draft) live_mutated = true;
    return new_aid;
}

} // namespace directcut::mcp_detail
