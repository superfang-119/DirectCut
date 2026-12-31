// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_script_breakdown.hpp"

#include <cmath>
#include <string>
#include <unordered_map>
#include <unordered_set>

#include "directstudio/prompt_compiler.hpp"

namespace directstudio {

nlohmann::json make_script_breakdown(const nlohmann::json& draft) {
    nlohmann::json acts = nlohmann::json::array({
        {{"id", "act_hook"}, {"title", "Opening Hook"}, {"dramaticPurpose", "Establish the immediate conflict"}, {"targetDurationSec", 0.0}, {"shotIds", nlohmann::json::array()}},
        {{"id", "act_development"}, {"title", "Escalation"}, {"dramaticPurpose", "Advance causality and confrontation"}, {"targetDurationSec", 0.0}, {"shotIds", nlohmann::json::array()}},
        {{"id", "act_cliffhanger"}, {"title", "Cliffhanger"}, {"dramaticPurpose", "Resolve the beat and open the next question"}, {"targetDurationSec", 0.0}, {"shotIds", nlohmann::json::array()}}
    });
    nlohmann::json shots = nlohmann::json::array();
    const auto& source_shots = draft.at("shots");
    double total_duration = 0.0;
    for (size_t i = 0; i < source_shots.size(); ++i) {
        const auto& source = source_shots[i];
        const size_t act_index = i == 0 ? 0 : (i + 1 == source_shots.size() ? 2 : 1);
        auto& act = acts[act_index];
        const std::string act_id = act["id"];
        const double fps = source.value("fps", 24.0);
        const int frames = source.contains("frames") && source.at("frames").is_number_integer()
            ? source.at("frames").get<int>()
            : frames_from_duration_sec(source.value("durationSec", 3.0), fps);
        const double duration = frames / fps;
        const std::string id = source.value("code", "S" + std::to_string(i + 1));
        nlohmann::json shot = source;
        shot["id"] = id;
        shot["actId"] = act_id;
        shot["sceneId"] = source.value("sceneTag", "");
        shot["characterIds"] = source.contains("refNames") ? source.at("refNames") : nlohmann::json::array();
        shot["visualPrompt"] = source.value("prompt", "");
        shot["frames"] = frames;
        shot["fps"] = fps;
        shot["durationSec"] = duration;
        act["shotIds"].push_back(id);
        act["targetDurationSec"] = act["targetDurationSec"].get<double>() + duration;
        total_duration += duration;
        shots.push_back(std::move(shot));
    }
    return {
        {"globalBible", {
            {"title", draft.value("title", "Untitled Short Drama")},
            {"aspectRatio", draft.value("aspectRatio", "9:16")},
            {"visualStyleLock", draft.value("style", "")},
            {"characters", draft.value("characters", nlohmann::json::array())},
            {"scenes", draft.value("scenes", nlohmann::json::array())},
            {"props", draft.value("props", nlohmann::json::array())}
        }},
        {"acts", std::move(acts)},
        {"shots", std::move(shots)},
        {"targetDurationSec", total_duration}
    };
}

nlohmann::json audit_script_breakdown(const nlohmann::json& breakdown) {
    nlohmann::json findings = nlohmann::json::array();
    int error_count = 0;
    auto add_error = [&](const char* code, const char* message_key, const nlohmann::json& params) {
        findings.push_back({{"code", code}, {"severity", "error"}, {"messageKey", message_key}, {"params", params}});
        ++error_count;
    };
    if (!breakdown.is_object() || !breakdown.contains("globalBible") || !breakdown.contains("acts") || !breakdown.contains("shots")) {
        add_error("invalid_breakdown", "scriptAuditInvalidBreakdown", nlohmann::json::object());
        return {{"ok", false}, {"findings", std::move(findings)}, {"errorCount", error_count}, {"warningCount", 0}, {"mainDurationSec", 0.0}, {"durationByAct", nlohmann::json::object()}};
    }
    std::unordered_map<std::string, const nlohmann::json*> acts;
    std::unordered_map<std::string, int> act_shot_counts;
    for (const auto& act : breakdown["acts"]) {
        const std::string id = act.value("id", "");
        if (id.empty() || acts.count(id)) add_error("invalid_act", "scriptAuditInvalidAct", {{"actId", id}});
        else acts[id] = &act;
    }
    std::unordered_set<std::string> shot_ids;
    std::unordered_map<std::string, double> act_durations;
    double total_duration = 0.0;
    for (const auto& shot : breakdown["shots"]) {
        const std::string id = shot.value("id", shot.value("code", ""));
        const std::string act_id = shot.value("actId", "");
        if (id.empty() || !shot_ids.insert(id).second) add_error("duplicate_shot", "scriptAuditDuplicateShot", {{"shotId", id}});
        if (acts.count(act_id) == 0) add_error("unknown_act", "scriptAuditUnknownAct", {{"shotId", id}, {"actId", act_id}});
        if (shot.value("sceneId", "").empty()) add_error("missing_scene", "scriptAuditMissingScene", {{"shotId", id}});
        if (!shot.contains("characterIds") || !shot["characterIds"].is_array() || shot["characterIds"].empty()) {
            add_error("missing_character", "scriptAuditMissingCharacter", {{"shotId", id}});
        }
        const double fps = shot.value("fps", 0.0);
        const int frames = shot.value("frames", 0);
        if (frames <= 0 || !std::isfinite(fps) || fps <= 0.0) {
            add_error("duration_mismatch", "scriptAuditDuration", {{"shotId", id}, {"frames", frames}, {"fps", fps}});
            continue;
        }
        if (shot.value("visualPrompt", "").empty()) add_error("empty_prompt", "scriptAuditEmptyPrompt", {{"shotId", id}});
        const double duration = frames / fps;
        total_duration += duration;
        act_durations[act_id] += duration;
        act_shot_counts[act_id] += 1;
    }
    for (const auto& [act_id, act] : acts) {
        std::unordered_set<std::string> linked;
        if (act->contains("shotIds") && (*act)["shotIds"].is_array()) {
            for (const auto& id : (*act)["shotIds"]) linked.insert(id.get<std::string>());
        }
        if (static_cast<int>(linked.size()) != act_shot_counts[act_id]) {
            add_error("act_shot_link", "scriptAuditActShotLink", {{"actId", act_id}, {"linkedCount", linked.size()}, {"shotCount", act_shot_counts[act_id]}});
        }
        const double target = act->value("targetDurationSec", 0.0);
        const double tolerance = act_shot_counts[act_id] > 0 ? act_shot_counts[act_id] / 24.0 : 1.0 / 24.0;
        if (!std::isfinite(target) || std::abs(target - act_durations[act_id]) > tolerance) {
            add_error("duration_mismatch", "scriptAuditActDuration", {{"actId", act_id}, {"targetDurationSec", target}, {"actualDurationSec", act_durations[act_id]}});
        }
    }
    const double global_target = breakdown.value("targetDurationSec", total_duration);
    const double tolerance = std::max(1.0 / 24.0, static_cast<double>(shot_ids.size()) / 24.0);
    if (!std::isfinite(global_target) || std::abs(global_target - total_duration) > tolerance) {
        add_error("duration_mismatch", "scriptAuditTotalDuration", {{"targetDurationSec", global_target}, {"actualDurationSec", total_duration}});
    }
    return {
        {"ok", error_count == 0},
        {"findings", std::move(findings)},
        {"errorCount", error_count},
        {"warningCount", 0},
        {"mainDurationSec", total_duration},
        {"durationByAct", act_durations}
    };
}

} // namespace directstudio
