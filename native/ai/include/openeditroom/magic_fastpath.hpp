#pragma once

#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "openeditroom/types.hpp"

namespace openeditroom {

struct MagicContext {
    double playhead = 0.0;
    std::string selected_clip_id;
};

struct MagicPlanStep {
    std::string tool;
    nlohmann::json arguments = nlohmann::json::object();
    std::string swarm_zone = "timeline"; // "media" | "preview" | "inspector" | "timeline" | "topbar"
    std::string swarm_label;
};

struct MagicFastPathPlan {
    bool matched = false;
    std::string route;
    std::string summary;
    bool mutates_project = false;
    std::vector<MagicPlanStep> steps;
    nlohmann::json resolved_mentions = nlohmann::json::object();
};

/// Resolves @playhead, @selected, @clip:<name>, @marker:<name>, @track:<name>, @media:<name> mentions
/// and matches high-frequency deterministic Chinese/English editing commands in < 5ms (0 LLM tokens).
MagicFastPathPlan plan_magic_fast_path(
    const Project& project,
    const std::string& prompt,
    const MagicContext& ctx
);

/// Computes deterministic brand / FNV-1a accent hex color for an agent name.
std::string agent_color_hex(const std::string& agent_name);

/// Maps any MCP tool call (from Magic Fast-Path, local LLM, or external agent) to a rich SwarmEvent payload
/// with exact target clip/asset IDs, action semantics, timing, and natural-language activity text.
nlohmann::json describe_swarm_event_for_tool(
    const std::string& client_name,
    const std::string& tool_name,
    const nlohmann::json& args,
    const Project* before,
    const Project* after
);

/// Backwards-compatible 3-argument overload (delegates to the 5-argument version with null snapshots).
nlohmann::json describe_swarm_event_for_tool(
    const std::string& client_name,
    const std::string& tool_name,
    const nlohmann::json& args
);

/// Builds standardized MagicShowOp[] (`planOps`) and MagicGhostClip[] (`ghostClips`) by diffing two Project snapshots.
nlohmann::json build_magic_show_diff(
    const Project& base,
    const Project& cur
);

} // namespace openeditroom
