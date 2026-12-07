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
    std::string effort = "medium"; // "low" | "medium" | "high"
};

struct MagicPlanStep {
    std::string tool;
    nlohmann::json arguments = nlohmann::json::object();
    std::string swarm_zone = "timeline"; // "media" | "preview" | "inspector" | "timeline" | "topbar"
    std::string swarm_label;
};

struct MagicDagTask {
    std::string id;
    std::vector<std::string> after;
    int wave = 1; // 1-based DAG execution wave
    std::string tool;
    nlohmann::json args = nlohmann::json::object();
    std::string label;
    std::string zone = "timeline";
};

struct MagicFastPathPlan {
    bool matched = false;
    std::string route;
    std::string summary;
    std::string effort = "medium";
    bool mutates_project = false;
    std::vector<MagicPlanStep> steps;
    std::vector<MagicDagTask> dag_tasks;
    nlohmann::json resolved_mentions = nlohmann::json::object();
};

/// Topologically sorts a list of MagicDagTask nodes by their `after` dependency edges and computes 1-based `wave` indices.
/// Returns false if a cycle is detected (leaving `out_sorted` empty).
bool toposort_magic_dag(
    const std::vector<MagicDagTask>& tasks,
    std::vector<MagicDagTask>& out_sorted
);

/// Serializes `plan.dag_tasks` to the shared v1.5.0 JSON schema `{ "tasks": [{ id, after, wave, tool, args, label }] }`.
nlohmann::json magic_dag_to_json(const std::vector<MagicDagTask>& tasks);

/// Resolves @playhead, @selected, @clip:<name>, @marker:<name>, @track:<name>, @media:<name> mentions
/// and matches high-frequency deterministic Chinese/English editing commands in < 5ms (0 LLM tokens).
MagicFastPathPlan plan_magic_fast_path(
    const Project& project,
    const std::string& prompt,
    const MagicContext& ctx
);

/// Deterministic LocalBrain slot compiler (v1.6.0): compiles a JSON Schema structured intent slot payload
/// `{ intent, targets?, exclude?, range?, look?, target_duration?, direction?, effort?, text?, criterion? }`
/// into a zero-hallucination executable MagicFastPathPlan with verified `MagicTask.after` DAG waves.
MagicFastPathPlan compile_structured_intent_slots(
    const Project& project,
    const std::string& slots_json,
    const MagicContext& ctx = {}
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
