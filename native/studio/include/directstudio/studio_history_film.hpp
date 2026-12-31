// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <string>
#include <vector>
#include <nlohmann/json.hpp>
#include "directstudio/studio_types.hpp"

namespace directstudio {

struct HistoryFinding {
    std::string code;
    std::string severity;
    std::string sceneId;
};

struct HistoryAuditResult {
    std::vector<HistoryFinding> findings;
    int errorCount = 0;
    int warningCount = 0;

    nlohmann::json dump() const;
};

HistoryAuditResult audit_history_film(const nlohmann::json& bible, bool requirePilot);
nlohmann::json build_history_schedule(const nlohmann::json& bible);
nlohmann::json history_film_example_bible();
nlohmann::json sanitize_history_bible(const StudioProject& project, const nlohmann::json& bible, bool preservePilot);
bool validate_history_music_wav(const std::string& path, double expectedDurationSec, std::string& error);
bool apply_history_bible_to_project(StudioProject& project, const nlohmann::json& bible, bool resetShots, std::string& error);
double score_pilot_dialogue(const std::string& expected, const std::string& actual);
bool validate_pilot_take(
    const StudioShot& shot,
    const ShotTake& take,
    const std::string& expected,
    const std::string& actual,
    bool approved,
    std::string& error);

} // namespace directstudio
