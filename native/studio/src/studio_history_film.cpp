// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_history_film.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_model.hpp"
#include "directstudio/tela_runtime.hpp"
#include "directcut/room_io.hpp"
#include "history_film_example.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <map>
#include <set>

namespace directstudio {
namespace {

void add_finding(HistoryAuditResult& result, const std::string& code, const std::string& severity, const std::string& sceneId = {}) {
    result.findings.push_back({code, severity, sceneId});
    if (severity == "error") ++result.errorCount;
    else ++result.warningCount;
}

std::string lower_ascii(std::string value) {
    for (char& c : value) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return value;
}

bool is_public_source_url(const std::string& value) {
    const std::string lowered = lower_ascii(value);
    return lowered.starts_with("https://") || lowered.starts_with("http://");
}

std::set<std::string> scene_characters(const nlohmann::json& scene) {
    std::set<std::string> out;
    if (!scene.contains("characters")) return out;
    if (scene["characters"].is_string()) {
        const std::string name = scene["characters"].get<std::string>();
        if (!name.empty()) out.insert(name);
    } else if (scene["characters"].is_array()) {
        for (const auto& item : scene["characters"]) {
            if (!item.is_string()) continue;
            const std::string name = item.get<std::string>();
            if (!name.empty()) out.insert(name);
        }
    }
    return out;
}

double mood_gap_seconds(const std::string& mood) {
    static const std::map<std::string, double> gaps = {
        {"calm", 2.0}, {"warm", 1.9}, {"joy", 1.4}, {"sad", 2.5},
        {"epic", 2.0}, {"storm", 1.3}, {"lament", 2.7}, {"dark", 1.8}
    };
    const auto it = gaps.find(mood);
    return it == gaps.end() ? 2.0 : it->second;
}

std::set<std::string> token_set(const std::string& text) {
    std::set<std::string> tokens;
    std::string token;
    for (const unsigned char c : text) {
        if (c >= 128 || std::isalnum(c)) {
            token.push_back(static_cast<char>(std::tolower(c)));
        } else if (!token.empty()) {
            tokens.insert(token);
            token.clear();
        }
    }
    if (!token.empty()) tokens.insert(token);
    return {tokens.begin(), tokens.end()};
}

} // namespace

nlohmann::json HistoryAuditResult::dump() const {
    nlohmann::json jsonFindings = nlohmann::json::array();
    for (const auto& finding : this->findings) {
        jsonFindings.push_back({{"code", finding.code}, {"severity", finding.severity}, {"sceneId", finding.sceneId}});
    }
    return {{"findings", std::move(jsonFindings)}, {"errorCount", errorCount}, {"warningCount", warningCount}};
}

HistoryAuditResult audit_history_film(const nlohmann::json& bible, bool requirePilot) {
    HistoryAuditResult result;
    if (!bible.is_object()) {
        add_finding(result, "INVALID_HISTORY_BIBLE", "error");
        return result;
    }
    const std::string kind = bible.value("kind", "history");
    if (kind != "history" && kind != "legend" && kind != "culture") {
        add_finding(result, "INVALID_HISTORY_KIND", "error");
    }
    if (bible.value("aiDisclosure", "").empty()) {
        add_finding(result, "FICTION_DISCLOSURE_REQUIRED", "error");
    }
    const double target = bible.value("targetDurationSec", 0.0);
    if (target < 60.0 || target > 600.0) {
        add_finding(result, "DURATION_BUDGET_EXCEEDED", "error");
    }

    std::map<std::string, nlohmann::json> sources;
    if (bible.contains("sources") && bible["sources"].is_array()) {
        for (const auto& source : bible["sources"]) {
            if (!source.is_object()) continue;
            const std::string id = source.value("id", "");
            if (id.empty() || !is_public_source_url(source.value("url", ""))) {
                add_finding(result, "INVALID_FACT_SOURCE", "error", id);
                continue;
            }
            sources[id] = source;
        }
    }
    if (bible.contains("claims") && bible["claims"].is_array()) {
        for (const auto& claim : bible["claims"]) {
            if (!claim.is_object()) continue;
            const std::string id = claim.value("id", "");
            if (claim.value("fictional", false)) continue;
            if (kind == "legend") continue;
            const auto ids = claim.value("sourceIds", nlohmann::json::array());
            if (ids.empty()) {
                add_finding(result, "MISSING_FACT_SOURCE", "error", id);
                continue;
            }
            for (const auto& sourceId : ids) {
                if (!sourceId.is_string() || sources.count(sourceId.get<std::string>()) == 0) {
                    add_finding(result, "MISSING_FACT_SOURCE", "error", id);
                }
            }
        }
    }

    if (!bible.contains("scenes") || !bible["scenes"].is_array() || bible["scenes"].empty()) {
        add_finding(result, "MISSING_SCENES", "error");
    }
    std::set<std::string> sceneIds;
    std::set<std::string> introduced;
    std::set<std::string> allCharacters;
    if (bible.contains("scenes") && bible["scenes"].is_array()) {
        bool first = true;
        for (const auto& scene : bible["scenes"]) {
            if (!scene.is_object()) {
                add_finding(result, "INVALID_SCENE", "error");
                continue;
            }
            const std::string id = scene.value("id", "");
            const std::string role = scene.value("role", "");
            const std::string kindScene = scene.value("kind", "");
            if (id.empty() || !sceneIds.insert(id).second) {
                add_finding(result, "DUPLICATE_SCENE_ID", "error", id);
            }
            if (kindScene != "narration" && kindScene != "dialogue" && kindScene != "silence") {
                add_finding(result, "INVALID_SCENE_KIND", "error", id);
            }
            if (first && (role != "hook" || scene.value("visualPrompt", "").empty())) {
                add_finding(result, "MISSING_HOOK", "error", id);
            }
            first = false;
            const auto characters = scene_characters(scene);
            allCharacters.insert(characters.begin(), characters.end());
            if (role == "introduction") {
                if (characters.empty()) add_finding(result, "MISSING_CHARACTER_INTRODUCTION", "error", id);
                introduced.insert(characters.begin(), characters.end());
            } else if (role == "conflict" || role == "effect" || role == "resolution" || role == "legacy") {
                for (const auto& character : characters) {
                    if (introduced.count(character) == 0) {
                        add_finding(result, "CAUSALITY_ORDER_INVALID", "error", id);
                    }
                }
            }
            if (kindScene == "dialogue" && scene.value("speaker", "").empty()) {
                add_finding(result, "MISSING_SPEAKER", "error", id);
            }
            if (kindScene == "narration" && scene.value("text", "").size() > 120) {
                add_finding(result, "LONG_NARRATION", "warning", id);
            }
        }
    }
    for (const auto& character : allCharacters) {
        if (introduced.count(character) == 0) {
            add_finding(result, "MISSING_CHARACTER_INTRODUCTION", "error", character);
        }
    }
    if (requirePilot) {
        const auto approval = bible.value("pilotApproval", nlohmann::json::object());
        if (!approval.is_object() || !approval.value("approved", false) || approval.value("outputPath", "").empty()) {
            add_finding(result, "PILOT_APPROVAL_REQUIRED", "error");
        }
    }
    return result;
}

nlohmann::json build_history_schedule(const nlohmann::json& bible) {
    const auto& inputScenes = bible.at("scenes");
    double fixed = 0.0;
    double flexible = 0.0;
    for (const auto& scene : inputScenes) {
        const std::string kind = scene.value("kind", "narration");
        const std::string text = scene.value("text", "");
        if (kind == "narration") {
            const double speech = scene.value("audioDurationSec", text.size() / 14.0 + 0.3);
            fixed += 0.5 + speech;
            flexible += mood_gap_seconds(scene.value("mood", "calm"));
        } else if (kind == "dialogue") {
            fixed += scene.value("durationSec", scene.value("audioDurationSec", std::min(5.0, text.size() / 10.0 + 1.2)));
        } else {
            fixed += scene.value("durationSec", 3.0);
        }
    }
    const double target = bible.value("targetDurationSec", 60.0);
    const double scale = std::clamp((target - fixed) / std::max(0.01, flexible), 0.75, 1.6);
    nlohmann::json scenes = nlohmann::json::array();
    double cursor = 0.0;
    double generationSeconds = 0.0;
    double silenceSeconds = 0.0;
    double suppressedMelodySeconds = 0.0;
    for (const auto& scene : inputScenes) {
        const std::string kind = scene.value("kind", "narration");
        const std::string text = scene.value("text", "");
        const bool narration = kind == "narration";
        const bool dialogue = kind == "dialogue";
        const double speech = narration
            ? scene.value("audioDurationSec", text.size() / 14.0 + 0.3)
            : dialogue
                ? scene.value("durationSec", scene.value("audioDurationSec", std::min(5.0, text.size() / 10.0 + 1.2)))
                : scene.value("durationSec", 3.0);
        const double pre = narration ? 0.5 : 0.0;
        const double gap = narration ? mood_gap_seconds(scene.value("mood", "calm")) * scale : 0.0;
        const double speechStart = cursor + pre;
        const double speechEnd = speechStart + speech;
        const double end = speechEnd + gap;
        nlohmann::json out = scene;
        out["startSec"] = cursor;
        out["speechStartSec"] = speechStart;
        out["speechEndSec"] = speechEnd;
        out["endSec"] = end;
        out["melodyStartSec"] = kind == "silence" ? cursor : speechEnd + 0.15;
        out["estimated"] = !scene.contains("audioDurationSec");
        out["duckUnder"] = kind == "silence" ? "" : "voice";
        out["duckRatio"] = kind == "silence" ? 1.0 : 5.0;
        out["threshold"] = kind == "silence" ? 0.0 : 0.03;
        scenes.push_back(std::move(out));
        generationSeconds += end - cursor;
        if (kind == "silence") silenceSeconds += end - cursor;
        else suppressedMelodySeconds += speech;
        cursor = end;
    }
    const double padding = std::max(0.0, target - cursor);
    if (padding > 0.0 && !scenes.empty()) {
        int silenceIndex = -1;
        for (size_t i = 0; i < scenes.size(); ++i) {
            if (scenes[i].value("kind", "") == "silence") silenceIndex = static_cast<int>(i);
        }
        if (silenceIndex >= 0) {
            auto& silence = scenes[static_cast<size_t>(silenceIndex)];
            silence["endSec"] = silence["endSec"].get<double>() + padding;
        } else {
            auto hold = scenes.back();
            hold["id"] = scenes.back().value("id", "history") + std::string("_hold");
            hold["kind"] = "silence";
            hold["role"] = "effect";
            hold["title"] = "Closing hold";
            hold["text"] = "";
            hold["startSec"] = cursor;
            hold["speechStartSec"] = cursor;
            hold["speechEndSec"] = cursor;
            hold["endSec"] = cursor + padding;
            hold["melodyStartSec"] = cursor;
            hold["estimated"] = true;
            hold["duckUnder"] = "";
            hold["duckRatio"] = 1.0;
            hold["threshold"] = 0.0;
            hold.erase("audioDurationSec");
            hold.erase("durationSec");
            hold.erase("speaker");
            hold.erase("characters");
            scenes.push_back(std::move(hold));
        }
        generationSeconds += padding;
        silenceSeconds += padding;
        cursor += padding;
    }
    return {
        {"ok", true},
        {"scenes", std::move(scenes)},
        {"targetDurationSec", target},
        {"paddingSec", padding},
        {"totalDurationSec", cursor},
        {"generationSeconds", generationSeconds},
        {"silenceSeconds", silenceSeconds},
        {"suppressedMelodySeconds", suppressedMelodySeconds},
        {"musicCulture", bible.value("musicCulture", "jawa")},
        {"approximation", "Approximate procedural style, not an authoritative reconstruction of traditional instruments or modes"}
    };
}

nlohmann::json history_film_example_bible() {
    return nlohmann::json::parse(generated::history_film_example_json);
}

nlohmann::json sanitize_history_bible(const StudioProject& project, const nlohmann::json& bible, bool preservePilot) {
    auto sanitized = bible;
    if (!sanitized.is_object()) return sanitized;
    sanitized.erase("pilotApproval");
    if (!preservePilot) return sanitized;
    const auto previous = project.extra_fields.value("historyFilm", nlohmann::json::object());
    if (!previous.is_object() || previous.value("scenes", nlohmann::json()) != bible.value("scenes", nlohmann::json())) return sanitized;
    const auto approval = previous.value("pilotApproval", nlohmann::json::object());
    if (!approval.is_object() || !approval.value("approved", false) ||
        approval.value("approvedBy", "") != "user" || approval.value("approvedAt", "").empty() ||
        approval.value("transcriptScore", 0.0) < 0.90) return sanitized;
    const auto* shot = project.find_shot(approval.value("shotId", ""));
    const auto* take = shot ? shot->find_take(approval.value("takeId", "")) : nullptr;
    if (!shot || !take || take->output_path.empty() || take->output_path != approval.value("outputPath", "")) return sanitized;
    std::string mediaError;
    if (!validate_reference_media_kind(take->output_path, ReferenceMediaKind::Video, mediaError)) return sanitized;
    sanitized["pilotApproval"] = approval;
    return sanitized;
}

bool validate_history_music_wav(const std::string& path, double expectedDurationSec, std::string& error) {
    std::ifstream input(directcut::utf8_to_path(path), std::ios::binary);
    if (!input || expectedDurationSec <= 0.0) {
        error = "HISTORY_MUSIC_INVALID: missing WAV or invalid duration";
        return false;
    }
    char header[12]{};
    input.read(header, 12);
    if (!input || std::string(header, 4) != "RIFF" || std::string(header + 8, 4) != "WAVE") {
        error = "HISTORY_MUSIC_INVALID: RIFF/WAVE header is required";
        return false;
    }
    auto read_u16 = [&]() -> unsigned int {
        unsigned char bytes[2]{};
        input.read(reinterpret_cast<char*>(bytes), 2);
        return static_cast<unsigned int>(bytes[0]) | (static_cast<unsigned int>(bytes[1]) << 8);
    };
    auto read_u32 = [&]() -> uint32_t {
        unsigned char bytes[4]{};
        input.read(reinterpret_cast<char*>(bytes), 4);
        return static_cast<uint32_t>(bytes[0]) | (static_cast<uint32_t>(bytes[1]) << 8) |
               (static_cast<uint32_t>(bytes[2]) << 16) | (static_cast<uint32_t>(bytes[3]) << 24);
    };
    unsigned int format = 0, channels = 0, bits = 0;
    uint32_t sampleRate = 0, dataBytes = 0;
    bool hasFormat = false, hasData = false;
    while (input) {
        char kind[4]{};
        input.read(kind, 4);
        if (!input) break;
        const uint32_t size = read_u32();
        if (!input) break;
        if (std::string(kind, 4) == "fmt ") {
            if (size < 16) {
                error = "HISTORY_MUSIC_INVALID: truncated fmt chunk";
                return false;
            }
            format = read_u16();
            channels = read_u16();
            sampleRate = read_u32();
            (void)read_u32();
            (void)read_u16();
            bits = read_u16();
            hasFormat = true;
        } else if (std::string(kind, 4) == "data") {
            dataBytes = size;
            hasData = true;
        }
        const uint32_t consumed = std::string(kind, 4) == "fmt " ? 16u : 0u;
        input.seekg(static_cast<std::streamoff>(size + size % 2 - consumed), std::ios::cur);
    }
    const double actualDuration = static_cast<double>(dataBytes) / (48000.0 * 2.0 * 2.0);
    if (!hasFormat || !hasData || format != 1 || channels != 2 || sampleRate != 48000 || bits != 16 || dataBytes < 4) {
        error = "HISTORY_MUSIC_INVALID: PCM16 48kHz stereo WAV is required; format=" + std::to_string(format) +
                " channels=" + std::to_string(channels) + " sampleRate=" + std::to_string(sampleRate) +
                " bits=" + std::to_string(bits) + " dataBytes=" + std::to_string(dataBytes) +
                " hasFormat=" + std::to_string(hasFormat) + " hasData=" + std::to_string(hasData);
        return false;
    }
    if (std::abs(actualDuration - expectedDurationSec) > 1.0 / 48000.0 + 0.000001) {
        error = "HISTORY_MUSIC_INVALID: duration metadata does not match WAV";
        return false;
    }
    error.clear();
    return true;
}

bool apply_history_bible_to_project(StudioProject& project, const nlohmann::json& bible, bool resetShots, std::string& error) {
    const auto audit = audit_history_film(bible, false);
    if (audit.errorCount > 0) {
        error = audit.findings.empty() ? "INVALID_HISTORY_BIBLE" : audit.findings.front().code;
        return false;
    }
    const auto schedule = build_history_schedule(bible);
    StudioProject next = resetShots ? StudioProject::make_default(bible.value("title", project.name)) : project;
    if (!bible.value("title", "").empty()) next.name = bible.at("title").get<std::string>();
    const std::string ratio = bible.value("aspectRatio", "21:9");
    if (ratio == "21:9") { next.target_width = 1680; next.target_height = 720; }
    else if (ratio == "9:16") { next.target_width = 720; next.target_height = 1280; }
    else if (ratio == "1:1") { next.target_width = 960; next.target_height = 960; }
    else if (ratio == "4:3") { next.target_width = 960; next.target_height = 720; }
    else if (ratio == "3:4") { next.target_width = 720; next.target_height = 960; }
    else { next.target_width = 1280; next.target_height = 720; }
    next.target_fps = 24.0;
    next.extra_fields["historyFilm"] = sanitize_history_bible(project, bible, !resetShots);
    next.extra_fields["historySchedule"] = schedule;
    next.extra_fields.erase("historyMusic");
    next.extra_fields["workflowRecipe"]["kind"] = "history_film";

    double actual_shot_cursor = 0.0;
    for (const auto& scene : schedule["scenes"]) {
        StudioShot shot;
        shot.id = directcut::generate_uuid();
        shot.code = scene.value("id", "S");
        shot.title = scene.value("title", scene.value("id", "Scene"));
        shot.mode = scene.value("kind", "") == "silence" ? ShotMode::Image : ShotMode::T2VA;
        shot.video_aspect_ratio = ratio;
        shot.video_resolution = bible.value("videoResolution", "768p");
        shot.width = next.target_width;
        shot.height = next.target_height;
        shot.fps = next.target_fps;
        const double duration = std::max(1.0 / shot.fps, scene.value("endSec", 1.0) - scene.value("startSec", 0.0));
        shot.frames = shot.mode == ShotMode::Image
            ? std::max(1, static_cast<int>(std::lround((scene.value("endSec", 1.0) - actual_shot_cursor) * shot.fps)))
            : align_h3_frames(static_cast<int>(std::lround(duration * shot.fps)));
        actual_shot_cursor += static_cast<double>(shot.frames) / shot.fps;
        shot.prompt = scene.value("visualPrompt", "Cinematic historical illustration of " + shot.title);
        shot.speaker = scene.value("speaker", scene.value("kind", "") == "narration" ? "Narrator" : "");
        shot.dialogue = scene.value("kind", "") == "silence" ? "" : scene.value("text", "");
        shot.generate_audio = scene.value("kind", "") == "dialogue";
        shot.extra_fields["historyScene"] = scene;
        next.shots.push_back(std::move(shot));
        if (scene.value("kind", "") != "silence") {
            StudioSubtitleCue cue;
            cue.id = directcut::generate_uuid();
            cue.shot_id = next.shots.back().id;
            cue.speaker = next.shots.back().speaker;
            cue.text = scene.value("text", "");
            cue.start_sec = scene.value("speechStartSec", scene.value("startSec", 0.0));
            cue.end_sec = scene.value("speechEndSec", scene.value("endSec", 1.0));
            next.subtitles.push_back(std::move(cue));
        }
    }
    next.sanitize();
    StudioModel model(next);
    model.set_subtitles(next.subtitles);
    model.sync_canvas_from_project(true);
    project = model.project();
    error.clear();
    return true;
}

double score_pilot_dialogue(const std::string& expected, const std::string& actual) {
    const auto expectedTokens = token_set(expected);
    const auto actualTokens = token_set(actual);
    if (expectedTokens.empty() && actualTokens.empty()) return 1.0;
    if (expectedTokens.empty() || actualTokens.empty()) return 0.0;
    size_t common = 0;
    for (const auto& token : expectedTokens) {
        if (actualTokens.count(token) > 0) ++common;
    }
    return (2.0 * common) / static_cast<double>(expectedTokens.size() + actualTokens.size());
}

bool validate_pilot_take(
    const StudioShot& shot,
    const ShotTake& take,
    const std::string& expected,
    const std::string& actual,
    bool approved,
    std::string& error) {
    if (!approved) {
        error = "PILOT_APPROVAL_REQUIRED";
        return false;
    }
    const std::string path = take.output_path;
    std::string mediaError;
    if (path.empty() || !validate_reference_media_kind(path, ReferenceMediaKind::Video, mediaError)) {
        error = "PILOT_MEDIA_INVALID: " + (mediaError.empty() ? path : mediaError);
        return false;
    }
    const std::string expectedLine = expected.empty() ? shot.dialogue : expected;
    const double score = score_pilot_dialogue(expectedLine, actual);
    if (score < 0.90) {
        error = "PILOT_DIALOGUE_MISMATCH: score=" + std::to_string(score);
        return false;
    }
    error.clear();
    return true;
}

} // namespace directstudio
