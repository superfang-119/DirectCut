// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_mcp_engine.hpp"
#include "directstudio/studio_history_film.hpp"
#include "directstudio/studio_features.hpp"
#include "directcut/room_io.hpp"

namespace directstudio {

std::optional<nlohmann::json> StudioMcpEngine::dispatch_history_film_tool(const std::string& name, const nlohmann::json& args) {
    if (name != "manage_history_film") return std::nullopt;
    const std::string action = args.value("action", "status");
    if (action == "status") {
        const auto& project = model_.project();
        const auto bible = sanitize_history_bible(project, project.extra_fields.value("historyFilm", nlohmann::json()), true);
        return tool_ok({
            {"ok", true},
            {"historyFilm", bible},
            {"historySchedule", project.extra_fields.value("historySchedule", nlohmann::json::object())},
            {"historyMusic", project.extra_fields.value("historyMusic", nlohmann::json::object())},
            {"sourceCount", bible.is_object() ? bible.value("sources", nlohmann::json::array()).size() : 0},
            {"claimCount", bible.is_object() ? bible.value("claims", nlohmann::json::array()).size() : 0},
            {"pilotApproval", bible.is_object() ? bible.value("pilotApproval", nlohmann::json::object()) : nlohmann::json::object()}
        });
    }

    if (action == "music" && args.contains("record")) {
        if (!args.value("confirmApply", false)) return tool_error("confirmApply=true is required to record history music");
        if (!args.at("record").is_object()) return tool_error("HISTORY_MUSIC_INVALID: record object is required");
        if (model_.project().extra_fields.value("historyFilm", nlohmann::json::object()).empty()) return tool_error("MISSING_HISTORY_BIBLE");
        const auto record = args.at("record");
        const std::string outputPath = record.value("outputPath", "");
        std::string mediaError;
        if (outputPath.empty() || !validate_history_music_wav(outputPath, record.value("durationSec", 0.0), mediaError) ||
            record.value("durationSec", 0.0) <= 0.0 || record.value("eventCount", -1) < 0 ||
            record.value("peak", 0.0) <= 0.0 || record.value("peak", 0.0) >= 0.95 ||
            record.value("sampleRate", 0) != 48000 || record.value("channels", 0) != 2) {
            return tool_error("HISTORY_MUSIC_INVALID: " + (mediaError.empty() ? outputPath : mediaError));
        }
        std::lock_guard<std::mutex> lk(mu_);
        model_.begin_transaction("history_film_record_music");
        model_.project_mut_unsafe().extra_fields["historyMusic"] = record;
        model_.set_subtitles(model_.project().subtitles);
        model_.commit_transaction();
        return tool_ok({{"ok", true}, {"historyMusic", record}});
    }

    if (action == "audit" || action == "plan" || action == "music") {
        const auto bible = args.contains("bible") && args.at("bible").is_object()
            ? sanitize_history_bible(model_.project(), args.at("bible"), false)
            : sanitize_history_bible(model_.project(), model_.project().extra_fields.value("historyFilm", nlohmann::json::object()), true);
        if (!bible.is_object() || bible.empty()) return tool_error("MISSING_HISTORY_BIBLE");
        if (action == "audit") {
            const auto audit = audit_history_film(bible, args.value("requirePilot", false));
            auto out = audit.dump();
            out["ok"] = audit.errorCount == 0;
            return tool_ok(std::move(out));
        }
        const auto schedule = build_history_schedule(bible);
        if (action == "plan") return tool_ok(schedule);
        return tool_ok({
            {"ok", true},
            {"musicCulture", schedule.value("musicCulture", "jawa")},
            {"scenes", schedule["scenes"]},
            {"approximation", schedule["approximation"]},
            {"renderAction", "render_regional_score"}
        });
    }

    if (action == "upsert_bible") {
        if (!args.value("confirmApply", false)) return tool_error("confirmApply=true is required to update history Bible");
        if (!args.contains("bible") || !args.at("bible").is_object()) return tool_error("bible object is required");
        std::lock_guard<std::mutex> lk(mu_);
        const auto bible = sanitize_history_bible(model_.project(), args.at("bible"), true);
        const auto audit = audit_history_film(bible, false);
        if (audit.errorCount > 0) return tool_error(audit.findings.front().code);
        const auto schedule = build_history_schedule(bible);
        const auto previous = model_.project().extra_fields.value("historyFilm", nlohmann::json::object());
        const bool scheduleChanged = previous.value("scenes", nlohmann::json()) != bible.value("scenes", nlohmann::json()) ||
            previous.value("targetDurationSec", 0.0) != bible.value("targetDurationSec", 0.0) ||
            previous.value("musicCulture", "") != bible.value("musicCulture", "");
        model_.begin_transaction("history_film_upsert_bible");
        if (scheduleChanged) model_.project_mut_unsafe().extra_fields.erase("historyMusic");
        model_.project_mut_unsafe().extra_fields["historyFilm"] = bible;
        model_.project_mut_unsafe().extra_fields["historySchedule"] = schedule;
        model_.set_subtitles(model_.project().subtitles);
        model_.commit_transaction();
        return tool_ok({{"ok", true}, {"historyFilm", bible}, {"historySchedule", schedule}});
    }

    if (action == "build") {
        if (!args.value("confirmApply", false)) return tool_error("confirmApply=true is required to build history film");
        const auto bible = args.contains("bible") && args.at("bible").is_object()
            ? args.at("bible")
            : model_.project().extra_fields.value("historyFilm", nlohmann::json::object());
        if (!bible.is_object() || bible.empty()) return tool_error("MISSING_HISTORY_BIBLE");
        std::lock_guard<std::mutex> lk(mu_);
        model_.begin_transaction("history_film_build");
        std::string error;
        if (!apply_history_bible_to_project(model_.project_mut_unsafe(), bible, args.value("resetProject", false), error)) {
            model_.rollback_transaction();
            return tool_error(error);
        }
        model_.set_subtitles(model_.project().subtitles);
        model_.commit_transaction();
        return tool_ok({
            {"ok", true},
            {"projectName", model_.project().name},
            {"shotCount", model_.project().shots.size()},
            {"subtitleCount", model_.project().subtitles.size()},
            {"historySchedule", model_.project().extra_fields["historySchedule"]}
        });
    }

    if (action == "approve_pilot") {
        std::lock_guard<std::mutex> lk(mu_);
        const std::string shotId = args.value("shotId", "");
        const std::string takeId = args.value("takeId", "");
        const auto* shot = model_.project().find_shot(shotId);
        const auto* take = shot ? shot->find_take(takeId) : nullptr;
        if (!shot || !take) return tool_error("PILOT_MEDIA_INVALID: shot or take not found");
        const std::string expected = shot->dialogue;
        if (!expected.empty() && (!args.contains("transcript") || !args.at("transcript").is_string() || args.at("transcript").get<std::string>().empty())) {
            return tool_error("PILOT_DIALOGUE_REQUIRED");
        }
        const std::string transcript = args.value("transcript", "");
        std::string error;
        if (!validate_pilot_take(*shot, *take, expected, transcript, args.value("approved", false), error)) {
            return tool_error(error);
        }
        nlohmann::json approval = {
            {"approved", true},
            {"shotId", shotId},
            {"takeId", takeId},
            {"outputPath", take->output_path},
            {"transcriptScore", score_pilot_dialogue(expected, transcript)},
            {"actualCostUsd", args.value("actualCostUsd", 0.0)},
            {"approvedBy", "user"},
            {"approvedAt", current_iso8601_utc()}
        };
        model_.begin_transaction("history_film_approve_pilot");
        model_.project_mut_unsafe().extra_fields["historyFilm"]["pilotApproval"] = approval;
        model_.set_subtitles(model_.project().subtitles);
        model_.commit_transaction();
        return tool_ok({{"ok", true}, {"pilotApproval", approval}});
    }

    return tool_error("Unknown manage_history_film action: " + action);
}

} // namespace directstudio
