#pragma once

#include <optional>
#include <set>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "openeditroom/types.hpp"

namespace openeditroom {

struct HealthIssue {
    std::string id;
    std::string code;       // MISSING_MEDIA | UNUSED_MEDIA | TIMELINE_GAP | ORPHAN_LINK | LINK_DESYNC | MUTED_CLIP_OR_TRACK | TITLE_SAFE_AREA | LOUDNESS_RISK
    std::string severity;   // error | warning | info
    std::string message;
    std::vector<std::string> targets;
    bool auto_fixable = false;
    std::string fix_action; // prune_unused_media | close_gaps | clear_orphan_links | clamp_title_safe_area | ""
};

struct HealthCheckOptions {
    bool auto_fix = false;
    std::set<std::string> fix_codes; // explicit issue codes to fix
    bool prune_unused_media = false; // explicit opt-in required to prune UNUSED_MEDIA
    bool check_loudness = false;
    // Optional pre-measured BS.1770-4 loudness values (populated by MCP/addon layer to avoid core->audio cycle).
    std::optional<double> measured_lufs;
    std::optional<double> measured_true_peak_dbtp;
};

struct HealthCheckReport {
    int score = 100;
    int errors = 0;
    int warnings = 0;
    int info = 0;
    int auto_fixable = 0;
    std::vector<HealthIssue> issues;
    std::vector<std::string> fixed_actions;
    bool project_mutated = false;
    std::optional<double> loudness_lufs;
    std::optional<double> true_peak_dbtp;

    nlohmann::json to_json() const;
};

/// Scans a Project for 7 diagnostic categories and optionally performs safe automated fixes
/// (never deletes unused media unless `prune_unused_media` is true or `"UNUSED_MEDIA"` is in `fix_codes`).
HealthCheckReport run_project_health_check(Project& project, const HealthCheckOptions& opts = {});

} // namespace openeditroom
