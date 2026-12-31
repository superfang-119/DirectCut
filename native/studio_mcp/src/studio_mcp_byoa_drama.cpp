// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_mcp_engine.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <unordered_map>

#include "directcut/room_io.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_features.hpp"
#include "directstudio/studio_script_breakdown.hpp"
#include "directstudio/studio_providers.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

std::string lower_ascii_str(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

std::string sanitize_token(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
            out.push_back(static_cast<char>(c));
        }
    }
    return out.empty() ? "vo" : out;
}

std::string format_srt_timestamp(double sec) {
    if (sec < 0.0) sec = 0.0;
    const int64_t total_ms = static_cast<int64_t>(std::llround(sec * 1000.0));
    const int64_t ms = total_ms % 1000;
    const int64_t total_s = total_ms / 1000;
    const int64_t s = total_s % 60;
    const int64_t total_m = total_s / 60;
    const int64_t m = total_m % 60;
    const int64_t h = total_m / 60;
    std::ostringstream oss;
    oss << std::setw(2) << std::setfill('0') << h << ":"
        << std::setw(2) << std::setfill('0') << m << ":"
        << std::setw(2) << std::setfill('0') << s << ","
        << std::setw(3) << std::setfill('0') << ms;
    return oss.str();
}

double parse_srt_timestamp(const std::string& ts) {
    int h = 0, m = 0, s = 0, ms = 0;
    char sep1 = 0, sep2 = 0, sep3 = 0;
    std::istringstream iss(ts);
    if (iss >> h >> sep1 >> m >> sep2 >> s >> sep3 >> ms) {
        return static_cast<double>(h) * 3600.0 + static_cast<double>(m) * 60.0 +
               static_cast<double>(s) + static_cast<double>(ms) / 1000.0;
    }
    return 0.0;
}

std::string build_srt_text(const std::vector<StudioSubtitleCue>& cues, bool show_speaker_prefix) {
    std::ostringstream oss;
    int idx = 1;
    for (const auto& c : cues) {
        if (c.text.empty()) continue;
        oss << idx++ << "\n"
            << format_srt_timestamp(c.start_sec) << " --> " << format_srt_timestamp(std::max(c.start_sec + 0.1, c.end_sec)) << "\n";
        if (show_speaker_prefix && !c.speaker.empty()) {
            oss << c.speaker << ": ";
        }
        oss << c.text << "\n\n";
    }
    return oss.str();
}

std::vector<StudioSubtitleCue> parse_srt_text(const std::string& raw) {
    std::vector<StudioSubtitleCue> out;
    std::string norm;
    norm.reserve(raw.size());
    for (char c : raw) {
        if (c != '\r') norm.push_back(c);
    }
    std::istringstream iss(norm);
    std::string line;
    enum class State { Index, Timing, Body };
    State st = State::Index;
    StudioSubtitleCue cur;
    auto flush_cur = [&]() {
        while (!cur.text.empty() && (cur.text.back() == '\n' || cur.text.back() == ' ')) {
            cur.text.pop_back();
        }
        if (!cur.text.empty()) {
            if (cur.id.empty()) cur.id = directcut::generate_uuid();
            out.push_back(cur);
        }
        cur = StudioSubtitleCue{};
    };

    while (std::getline(iss, line)) {
        if (line.empty()) {
            if (st == State::Body) {
                flush_cur();
                st = State::Index;
            }
            continue;
        }
        if (st == State::Index) {
            // Skip UTF-8 BOM if present
            if (line.size() >= 3 &&
                static_cast<unsigned char>(line[0]) == 0xEF &&
                static_cast<unsigned char>(line[1]) == 0xBB &&
                static_cast<unsigned char>(line[2]) == 0xBF) {
                line.erase(0, 3);
            }
            if (line.find("-->") != std::string::npos) {
                const auto pos = line.find("-->");
                cur.start_sec = parse_srt_timestamp(line.substr(0, pos));
                cur.end_sec = parse_srt_timestamp(line.substr(pos + 3));
                st = State::Body;
            } else {
                st = State::Timing;
            }
            continue;
        }
        if (st == State::Timing) {
            const auto pos = line.find("-->");
            if (pos != std::string::npos) {
                cur.start_sec = parse_srt_timestamp(line.substr(0, pos));
                cur.end_sec = parse_srt_timestamp(line.substr(pos + 3));
                st = State::Body;
            }
            continue;
        }
        if (!cur.text.empty()) cur.text.push_back('\n');
        cur.text += line;
    }
    if (st == State::Body) {
        flush_cur();
    }
    return out;
}

std::vector<StudioSubtitleCue> generate_cues_from_project_shots(const StudioProject& proj, bool show_speaker) {
    std::vector<StudioSubtitleCue> cues;
    double cursor = 0.0;
    for (const auto& s : proj.shots) {
        double dur = 0.0;
        if (const auto* tk = s.resolved_take(); tk && tk->duration_sec > 0.05) {
            dur = tk->duration_sec;
        } else {
            const double fps = s.fps > 0.0 ? s.fps : (proj.target_fps > 0.0 ? proj.target_fps : 24.0);
            dur = std::max(0.5, static_cast<double>(std::max(5, s.frames)) / fps);
        }
        const std::string line = !s.dialogue.empty() ? s.dialogue : "";
        if (!line.empty()) {
            StudioSubtitleCue c;
            c.id = directcut::generate_uuid();
            c.shot_id = s.id;
            c.speaker = s.speaker;
            c.text = (show_speaker && !s.speaker.empty()) ? (s.speaker + ": " + line) : line;
            c.start_sec = std::round(cursor * 1000.0) / 1000.0;
            c.end_sec = std::round((cursor + dur) * 1000.0) / 1000.0;
            cues.push_back(std::move(c));
        }
        cursor += dur;
    }
    return cues;
}

void write_utf8_text_file(const fs::path& p, const std::string& text) {
    if (p.has_parent_path()) {
        std::error_code ec;
        fs::create_directories(p.parent_path(), ec);
    }
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    ofs.write(text.data(), static_cast<std::streamsize>(text.size()));
    ofs.flush();
}

std::string escape_ps_single_quotes(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        if (c == '\'') out += "''";
        else out.push_back(c);
    }
    return out;
}

} // namespace

std::optional<nlohmann::json> StudioMcpEngine::dispatch_byoa_tool(const std::string& name, const nlohmann::json& args) {
    if (name == "get_canvas_graph") {
        const bool auto_sync = args.value("autoSync", true);
        const bool auto_layout = args.value("autoLayout", false);
        std::lock_guard<std::mutex> lk(mu_);
        bool manual_doc = false;
        const auto& extra = model_.project().extra_fields;
        if (extra.is_object() && extra.contains("canvasDocuments") && extra.at("canvasDocuments").is_object()) {
            const auto& cd = extra.at("canvasDocuments");
            const std::string active_id = cd.value("activeDocId", std::string());
            if (cd.contains("docs") && cd.at("docs").is_array()) {
                for (const auto& d : cd.at("docs")) {
                    if (d.value("id", std::string()) == active_id && d.value("manual", false)) {
                        manual_doc = true;
                        break;
                    }
                }
            }
        }
        if ((auto_sync && !manual_doc) || auto_layout) {
            model_.sync_canvas_from_project(auto_layout);
        }
        const auto& p = model_.project();
        nlohmann::json cg = to_json(p.canvas);
        cg["ok"] = true;
        cg["shotCount"] = p.shots.size();
        cg["assetCount"] = p.assets.size();
        cg["subtitleCount"] = p.subtitles.size();
        cg["canUndo"] = model_.can_undo();
        cg["canRedo"] = model_.can_redo();
        cg["undoDepth"] = model_.undo_depth();
        cg["redoDepth"] = model_.redo_depth();
        if (args.value("includeAudit", false)) {
            std::vector<std::string> audit_node_ids;
            if (args.contains("auditNodeIds") && args.at("auditNodeIds").is_array()) {
                for (const auto& id : args.at("auditNodeIds")) {
                    if (id.is_string()) audit_node_ids.push_back(id.get<std::string>());
                }
            }
            cg["audit"] = audit_canvas_project(p, audit_node_ids, true);
        }
        return tool_ok(std::move(cg));
    }

    if (name == "mutate_canvas_graph") {
        std::optional<int64_t> expected_rev;
        if (args.contains("expectedRevision") && args.at("expectedRevision").is_number_integer()) {
            expected_rev = args.at("expectedRevision").get<int64_t>();
        }
        std::lock_guard<std::mutex> lk(mu_);
        std::string err;
        CanvasMutateMeta meta;
        if (!model_.mutate_canvas(args, expected_rev, &err, &meta)) {
            return tool_error(err.empty() ? "mutate_canvas_graph failed" : err);
        }
        const auto& p = model_.project();
        nlohmann::json cg = to_json(p.canvas);
        cg["ok"] = true;
        cg["shotCount"] = p.shots.size();
        cg["canUndo"] = model_.can_undo();
        cg["canRedo"] = model_.can_redo();
        cg["undoDepth"] = model_.undo_depth();
        cg["redoDepth"] = model_.redo_depth();
        if (!meta.created_node_ids.empty()) cg["createdNodeIds"] = meta.created_node_ids;
        if (!meta.remapped_node_ids.empty()) cg["remappedNodeIds"] = meta.remapped_node_ids;
        if (!meta.created_shot_ids.empty()) cg["createdShotIds"] = meta.created_shot_ids;
        return tool_ok(std::move(cg));
    }

    if (name == "build_drama_workflow") {
        const std::string workflow_action = args.value("action", "build");
        if (workflow_action == "breakdown" || workflow_action == "audit") {
            nlohmann::json breakdown;
            if (args.contains("breakdown") && args.at("breakdown").is_object()) {
                breakdown = args.at("breakdown");
            } else if (workflow_action == "breakdown") {
                nlohmann::json draft_args = args;
                if (args.contains("sourceScript")) draft_args["storyText"] = args.at("sourceScript");
                if (!draft_args.contains("shotCount")) draft_args["shotCount"] = 4;
                std::string draft_err;
                const auto draft = draft_adapt_script(draft_args, &draft_err);
                if (draft.empty()) return tool_error("build_drama_workflow breakdown failed: " + draft_err);
                breakdown = make_script_breakdown(draft);
            } else {
                std::lock_guard<std::mutex> lk(mu_);
                const auto& extra = model_.project().extra_fields;
                if (extra.is_object() && extra.contains("scriptBreakdown")) breakdown = extra.at("scriptBreakdown");
            }
            if (breakdown.empty()) return tool_error("build_drama_workflow requires sourceScript or breakdown");
            if (args.contains("targetDurationSec") && args.at("targetDurationSec").is_number()) {
                breakdown["targetDurationSec"] = args.at("targetDurationSec");
            }
            const auto audit = audit_script_breakdown(breakdown);
            return tool_ok({
                {"ok", true}, {"action", workflow_action}, {"breakdown", breakdown}, {"audit", audit},
                {"providerUsed", "offline_adapt"}, {"estimatedCost", 0.0}, {"mutated", false}
            });
        }
        if (workflow_action == "build" && args.contains("breakdown")) {
            if (!args.value("confirmApply", false)) {
                return tool_error("build_drama_workflow with breakdown requires confirmApply=true after review");
            }
            nlohmann::json breakdown = args.at("breakdown");
            const auto audit = audit_script_breakdown(breakdown);
            if (!audit.value("ok", false)) return tool_error("build_drama_workflow breakdown audit failed: " + audit.dump());
            nlohmann::json next_args = args;
            next_args.erase("action");
            next_args.erase("confirmApply");
            next_args.erase("breakdown");
            next_args["shots"] = breakdown.at("shots");
            next_args["scriptBreakdownPersist"] = breakdown;
            if (breakdown.contains("globalBible")) {
                const auto& bible = breakdown.at("globalBible");
                if (bible.contains("characters")) next_args["characters"] = bible.at("characters");
                if (bible.contains("scenes")) next_args["scenes"] = bible.at("scenes");
                if (bible.contains("props")) next_args["props"] = bible.at("props");
                if (bible.contains("aspectRatio")) next_args["aspectRatio"] = bible.at("aspectRatio");
            }
            return dispatch_byoa_tool(name, next_args);
        }
        if (workflow_action != "build") return tool_error("Unknown build_drama_workflow action: " + workflow_action);
        if (!args.contains("shots") || !args.at("shots").is_array() || args.at("shots").empty()) {
            return tool_error("build_drama_workflow requires a non-empty 'shots' array");
        }
        const bool reset_proj = args.value("resetProject", false);
        const std::string proj_name = args.value("projectName", "");
        const std::string def_ratio = args.value("aspectRatio", "9:16");
        const std::string def_res = args.value("resolution", "544p");
        const double def_fps = args.value("fps", 24.0);
        const bool auto_sub = args.value("autoGenerateSubtitles", true);

        std::lock_guard<std::mutex> lk(mu_);
        model_.begin_transaction("build_drama_workflow");
        try {
            if (reset_proj) {
                StudioProject fresh = StudioProject::make_default(proj_name.empty() ? "Untitled Short Drama" : proj_name);
                const auto dims = resolve_video_preset_dims(def_res, def_ratio);
                fresh.target_width = dims.first > 0 ? dims.first : 544;
                fresh.target_height = dims.second > 0 ? dims.second : 960;
                fresh.target_fps = def_fps > 0.0 ? def_fps : 24.0;
                fresh.tela_config = model_.project().tela_config;
                fresh.sanitize();
                model_.project_mut_unsafe() = std::move(fresh);
            } else {
                auto& pm = model_.project_mut_unsafe();
                if (!proj_name.empty()) pm.name = proj_name;
                const auto dims = resolve_video_preset_dims(def_res, def_ratio);
                if (dims.first > 0 && dims.second > 0) {
                    pm.target_width = dims.first;
                    pm.target_height = dims.second;
                }
                if (def_fps > 0.0) pm.target_fps = def_fps;
            }

            std::unordered_map<std::string, std::string> name_to_asset_id;
            for (const auto& ex : model_.project().assets) {
                if (!ex.name.empty()) name_to_asset_id[lower_ascii_str(ex.name)] = ex.id;
            }

            auto register_cards = [&](const char* key, AssetKind kind) {
                if (!args.contains(key) || !args.at(key).is_array()) return;
                for (const auto& item : args.at(key)) {
                    if (!item.is_object()) continue;
                    StudioAsset a;
                    a.kind = kind;
                    a.name = item.value("name", "");
                    if (a.name.empty()) continue;
                    a.prompt = item.value("prompt", "");
                    a.file_path = item.value("filePath", "");
                    if (item.contains("tags") && item.at("tags").is_array()) {
                        a.tags = item.at("tags").get<std::vector<std::string>>();
                    }
                    if (!a.file_path.empty() && fs::exists(directcut::utf8_to_path(a.file_path))) {
                        const MediaProbeInfo pb = probe_media_file(a.file_path, false);
                        if (pb.ok) {
                            a.width = pb.width;
                            a.height = pb.height;
                            a.duration = pb.duration_sec;
                            a.has_audio = pb.has_audio;
                        }
                    }
                    const std::string aid = model_.add_asset(std::move(a));
                    name_to_asset_id[lower_ascii_str(item.value("name", ""))] = aid;
                }
            };
            register_cards("characters", AssetKind::Character);
            register_cards("props", AssetKind::Prop);
            register_cards("scenes", AssetKind::Scene);

            std::vector<std::string> created_shot_ids;
            for (const auto& item : args.at("shots")) {
                if (!item.is_object()) continue;
                StudioShot s;
                s.code = item.value("code", "");
                s.title = item.value("title", "Untitled Shot");
                s.scene_tag = item.value("sceneTag", "");
                s.speaker = item.value("speaker", "");
                s.dialogue = item.value("dialogue", "");
                s.prompt = item.value("prompt", "");
                s.audio_prompt = item.value("audioPrompt", "");
                if (s.prompt.empty()) {
                    throw std::runtime_error("Each shot in build_drama_workflow requires non-empty 'prompt'");
                }
                const std::string mode_s = item.value("mode", "ref2va");
                if (auto m = parse_shot_mode(mode_s)) s.mode = *m;
                s.video_resolution = item.value("resolution", def_res);
                s.video_aspect_ratio = item.value("aspectRatio", def_ratio);
                const auto dims = resolve_video_preset_dims(s.video_resolution, s.video_aspect_ratio);
                s.width = item.value("width", dims.first > 0 ? dims.first : 544);
                s.height = item.value("height", dims.second > 0 ? dims.second : 960);
                s.fps = item.value("fps", def_fps);
                if (item.contains("frames") && item.at("frames").is_number_integer()) {
                    s.frames = align_h3_frames(item.at("frames").get<int>());
                } else {
                    const double dsec = item.value("durationSec", 3.0);
                    s.frames = frames_from_duration_sec(dsec, s.fps);
                }
                s.generate_audio = item.value("generateAudio", true);
                if (item.contains("cutToNext") && item.at("cutToNext").is_object()) {
                    const auto& c = item.at("cutToNext");
                    const std::string k = c.value("kind", "");
                    if (k == "action" || k == "reaction") {
                        s.cut_to_next.kind = k;
                        s.cut_to_next.lead_out = c.value("leadOut", "");
                        s.cut_to_next.next_frame = c.value("nextFrame", "");
                        s.cut_to_next.match = c.value("match", "");
                    }
                }
                if (item.contains("firstFrameName") && item.at("firstFrameName").is_string()) {
                    auto it = name_to_asset_id.find(lower_ascii_str(item.at("firstFrameName").get<std::string>()));
                    if (it != name_to_asset_id.end()) s.first_frame_asset_id = it->second;
                }
                if (item.contains("lastFrameName") && item.at("lastFrameName").is_string()) {
                    auto it = name_to_asset_id.find(lower_ascii_str(item.at("lastFrameName").get<std::string>()));
                    if (it != name_to_asset_id.end()) s.last_frame_asset_id = it->second;
                }
                nlohmann::json character_bindings = item.value("characterBindings", nlohmann::json::array());
                if (item.contains("refNames") && item.at("refNames").is_array()) {
                    for (const auto& rn : item.at("refNames")) {
                        if (!rn.is_string()) continue;
                        auto it = name_to_asset_id.find(lower_ascii_str(rn.get<std::string>()));
                        if (it != name_to_asset_id.end()) {
                            s.refs.push_back({it->second, "ref", "match", 1.0});
                            if (const auto* asset = model_.project().find_asset(it->second);
                                asset && asset->kind == AssetKind::Character && asset->extra_fields.value("referenceRole", "").empty()) {
                                const bool already = std::any_of(character_bindings.begin(), character_bindings.end(), [&](const auto& binding) {
                                    return binding.value("assetId", "") == asset->id;
                                });
                                if (!already) {
                                    character_bindings.push_back({
                                        {"bibleId", asset->extra_fields.value("bibleId", "")},
                                        {"characterId", asset->extra_fields.value("bibleEntityId", asset->id)},
                                        {"assetId", asset->id},
                                        {"wardrobeId", asset->extra_fields.value("wardrobeId", "")},
                                        {"referenceSetRevision", asset->extra_fields.value("referenceSetRevision", int64_t{0})},
                                        {"viewHint", item.value("viewHint", "three_quarter")},
                                        {"screenRole", item.value("screenRole", "")}
                                    });
                                }
                            }
                        }
                    }
                }
                if (!character_bindings.empty()) s.extra_fields["characterBindings"] = std::move(character_bindings);
                created_shot_ids.push_back(model_.add_shot(std::move(s), -1));
            }

            if (auto_sub) {
                auto cues = generate_cues_from_project_shots(model_.project(), false);
                model_.set_subtitles(std::move(cues));
            }
            model_.sync_canvas_from_project(true);
            if (args.contains("scriptBreakdownPersist") && args.at("scriptBreakdownPersist").is_object()) {
                model_.project_mut_unsafe().extra_fields["scriptBreakdown"] = args.at("scriptBreakdownPersist");
            }
            model_.commit_transaction();

            return tool_ok({
                {"ok", true},
                {"projectName", model_.project().name},
                {"assetCount", model_.project().assets.size()},
                {"shotCount", model_.project().shots.size()},
                {"createdShotIds", created_shot_ids},
                {"subtitleCount", model_.project().subtitles.size()},
                {"canvasRevision", model_.project().canvas.revision},
                {"canvasNodes", model_.project().canvas.nodes.size()},
                {"canvasEdges", model_.project().canvas.edges.size()}
            });
        } catch (const std::exception& e) {
            model_.rollback_transaction();
            return tool_error(std::string("build_drama_workflow rolled back: ") + e.what());
        }
    }

    if (name == "synthesize_voiceover") {
        const std::string text = args.value("text", "");
        if (text.empty()) return tool_error("synthesize_voiceover requires 'text'");
        const std::string tts_text = args.value("ttsText", text);
        const std::string speaker = args.value("speaker", "");
        const std::string req_engine = lower_ascii_str(args.value("engine", "auto"));
        const std::string ref_wav = args.value("speakerAudioPath", "");
        const std::string voice_desc = args.value("voiceDescription", "");
        const double speed = std::clamp(args.value("speed", 1.0), 0.5, 2.0);
        const std::string lang = args.value("lang", "zh");
        const std::string shot_id = args.value("shotId", "");
        const bool bind_to_shot = args.value("bindToShot", true);
        const bool update_sub = args.value("updateSubtitle", true);

        std::string out_path;
        std::string temp_dir;
        {
            std::lock_guard<std::mutex> lk(mu_);
            const std::string req_out = args.value("outPath", "");
            const std::string stem = sanitize_token(speaker.empty() ? "voiceover" : speaker) + "_" + directcut::generate_uuid().substr(0, 8);
            out_path = req_out.empty() ? resolve_work_path(stem + ".wav", "audio") : resolve_work_path(req_out, "audio");
            temp_dir = resolve_work_path("tts_tmp", "cache");
        }

        const fs::path out_p = directcut::utf8_to_path(out_path);
        std::error_code ec;
        if (out_p.has_parent_path()) fs::create_directories(out_p.parent_path(), ec);
        fs::create_directories(directcut::utf8_to_path(temp_dir), ec);

        const std::string indextts_dir = resolve_external_tts_dir("indextts");
        const fs::path indextts_py = indextts_dir.empty() ? fs::path{} : (directcut::utf8_to_path(indextts_dir) / ".venv" / "Scripts" / "python.exe");
        const fs::path indextts_ckpt = indextts_dir.empty() ? fs::path{} : (directcut::utf8_to_path(indextts_dir) / "checkpoints");
        const bool indextts_ready = !indextts_dir.empty() && fs::exists(indextts_py, ec) && fs::exists(indextts_ckpt, ec);

        const std::string voxcpm_dir = resolve_external_tts_dir("voxcpm2");
        const fs::path voxcpm_py = voxcpm_dir.empty() ? fs::path{} : (directcut::utf8_to_path(voxcpm_dir) / ".venv" / "Scripts" / "python.exe");
        const fs::path voxcpm_ckpt = voxcpm_dir.empty() ? fs::path{} : (directcut::utf8_to_path(voxcpm_dir) / "checkpoints" / "VoxCPM2");
        const bool voxcpm_ready = !voxcpm_dir.empty() && fs::exists(voxcpm_py, ec) && fs::exists(voxcpm_ckpt, ec);

        std::string chosen_engine = req_engine;
        const bool provider_tts_ready = resolve_active_provider("tts", args.value("providerId", "")).has_value();
        if (chosen_engine == "auto" || chosen_engine.empty()) {
            if (!ref_wav.empty() && fs::exists(directcut::utf8_to_path(ref_wav), ec) && indextts_ready) {
                chosen_engine = "indextts";
            } else if (!voice_desc.empty() && voxcpm_ready) {
                chosen_engine = "voxcpm2";
            } else if (provider_tts_ready) {
                chosen_engine = "provider";
            } else {
                chosen_engine = "sapi";
            }
        }

        const std::string uid = directcut::generate_uuid().substr(0, 8);
        const fs::path raw_wav = directcut::utf8_to_path(temp_dir) / ("raw_" + uid + ".wav");
        const fs::path txt_file = directcut::utf8_to_path(temp_dir) / ("txt_" + uid + ".txt");
        write_utf8_text_file(txt_file, tts_text);

        ProcessRunResult tts_res;
        if (chosen_engine == "provider") {
            const ProviderCallResult pr = synthesize_tts_via_provider(
                tts_text,
                args.value("voice", args.value("voiceId", "alloy")),
                speed,
                directcut::path_to_utf8(raw_wav),
                args.value("providerId", ""),
                60000);
            tts_res.wall_sec = pr.wall_sec;
            if (pr.ok) {
                tts_res.exit_code = 0;
                tts_res.output = "provider:" + pr.provider_id;
            } else {
                tts_res.exit_code = 1;
                tts_res.output = pr.attempted ? pr.error : "No TTS provider configured";
            }
        } else if (chosen_engine == "indextts") {
            if (!indextts_ready) {
                fs::remove(txt_file, ec);
                return tool_error("IndexTTS 2.5 environment not found under: " + indextts_dir);
            }
            if (ref_wav.empty() || !fs::exists(directcut::utf8_to_path(ref_wav), ec)) {
                fs::remove(txt_file, ec);
                return tool_error("synthesize_voiceover(engine='indextts') requires an existing 'speakerAudioPath'");
            }
            const fs::path cfg_json = directcut::utf8_to_path(temp_dir) / ("it_cfg_" + uid + ".json");
            const nlohmann::json jobj = {
                {"modelDir", directcut::path_to_utf8(indextts_ckpt)},
                {"hfCache", directcut::path_to_utf8(indextts_ckpt / "hf_cache")},
                {"spkWav", ref_wav},
                {"outWav", directcut::path_to_utf8(raw_wav)},
                {"txtFile", directcut::path_to_utf8(txt_file)},
                {"lang", lang}
            };
            write_utf8_text_file(cfg_json, jobj.dump());
            const fs::path py_script = directcut::utf8_to_path(temp_dir) / ("run_it_" + uid + ".py");
            write_utf8_text_file(
                py_script,
                "import json, os, sys\n"
                "cfg = json.load(open(sys.argv[1], 'r', encoding='utf-8'))\n"
                "os.environ['HF_HOME'] = cfg['hfCache']\n"
                "from indextts.infer_v2_5 import IndexTTS2\n"
                "tts = IndexTTS2(cfg_path=os.path.join(cfg['modelDir'], 'config.yaml'), model_dir=cfg['modelDir'], use_bf16=True, use_cuda_kernel=False, use_qwen_emo=False)\n"
                "txt = open(cfg['txtFile'], 'r', encoding='utf-8').read().strip()\n"
                "tts.infer(spk_audio_prompt=cfg['spkWav'], text=txt, output_path=cfg['outWav'], lang=cfg.get('lang', 'zh'))\n");
            tts_res = run_external_process(
                directcut::path_to_utf8(indextts_py),
                {directcut::path_to_utf8(py_script), directcut::path_to_utf8(cfg_json)},
                {},
                {},
                240,
                nullptr);
            fs::remove(py_script, ec);
            fs::remove(cfg_json, ec);
        } else if (chosen_engine == "voxcpm2") {
            if (!voxcpm_ready) {
                fs::remove(txt_file, ec);
                return tool_error("VoxCPM2 environment not found under: " + voxcpm_dir);
            }
            const fs::path cfg_json = directcut::utf8_to_path(temp_dir) / ("vx_cfg_" + uid + ".json");
            const nlohmann::json jobj = {
                {"modelDir", directcut::path_to_utf8(voxcpm_ckpt)},
                {"cacheDir", directcut::path_to_utf8(directcut::utf8_to_path(voxcpm_dir) / "hf_cache")},
                {"msCacheDir", directcut::path_to_utf8(directcut::utf8_to_path(voxcpm_dir) / "ms_cache")},
                {"tmpDir", directcut::path_to_utf8(directcut::utf8_to_path(voxcpm_dir) / "tmp")},
                {"outWav", directcut::path_to_utf8(raw_wav)},
                {"txtFile", directcut::path_to_utf8(txt_file)},
                {"voiceDesc", voice_desc},
                {"promptWav", ref_wav}
            };
            write_utf8_text_file(cfg_json, jobj.dump());
            const fs::path py_script = directcut::utf8_to_path(temp_dir) / ("run_vx_" + uid + ".py");
            write_utf8_text_file(
                py_script,
                "import json, os, sys, soundfile as sf\n"
                "cfg = json.load(open(sys.argv[1], 'r', encoding='utf-8'))\n"
                "os.makedirs(cfg['tmpDir'], exist_ok=True)\n"
                "os.environ['TMP'] = cfg['tmpDir']\n"
                "os.environ['TEMP'] = cfg['tmpDir']\n"
                "os.environ['HF_HOME'] = cfg['cacheDir']\n"
                "os.environ['MODELSCOPE_CACHE'] = cfg['msCacheDir']\n"
                "from voxcpm import VoxCPM\n"
                "m = VoxCPM.from_pretrained(cfg['modelDir'], load_denoiser=False, cache_dir=cfg['cacheDir'], local_files_only=True, optimize=False)\n"
                "txt = open(cfg['txtFile'], 'r', encoding='utf-8').read().strip()\n"
                "prompt = f\"({cfg['voiceDesc']}){txt}\" if cfg.get('voiceDesc') else txt\n"
                "wav = m.generate(text=prompt, prompt_wav_path=cfg.get('promptWav') or None, cfg_value=2.2, inference_timesteps=15)\n"
                "sf.write(cfg['outWav'], wav, 48000)\n");
            tts_res = run_external_process(
                directcut::path_to_utf8(voxcpm_py),
                {directcut::path_to_utf8(py_script), directcut::path_to_utf8(cfg_json)},
                {},
                {},
                240,
                nullptr);
            fs::remove(py_script, ec);
            fs::remove(cfg_json, ec);
        } else if (chosen_engine == "sapi") {
            const int sapi_rate = std::clamp(static_cast<int>(std::llround((speed - 1.0) * 6.0)), -10, 10);
            const std::string ps_cmd =
                "Add-Type -AssemblyName System.Speech; "
                "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                "$s.Rate = " + std::to_string(sapi_rate) + "; "
                "$s.SetOutputToWaveFile('" + escape_ps_single_quotes(directcut::path_to_utf8(raw_wav)) + "'); "
                "$txt = [System.IO.File]::ReadAllText('" + escape_ps_single_quotes(directcut::path_to_utf8(txt_file)) + "', [System.Text.Encoding]::UTF8); "
                "$s.Speak($txt); "
                "$s.Dispose()";
            tts_res = run_external_process(
                "powershell.exe",
                {"-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps_cmd},
                {},
                {},
                60,
                nullptr);
        } else {
            fs::remove(txt_file, ec);
            return tool_error("Unknown TTS engine: " + chosen_engine);
        }

        fs::remove(txt_file, ec);
        if (tts_res.exit_code != 0 || !fs::exists(raw_wav, ec)) {
            fs::remove(raw_wav, ec);
            return tool_error("synthesize_voiceover(" + chosen_engine + ") failed: " + tts_res.output);
        }

        // Resample & normalize cleanly to 48000Hz stereo PCM WAV (natural rhythm: no aggressive atempo speeding)
        std::ostringstream af;
        af << "aresample=48000,aformat=sample_fmts=s16:sample_rates=48000:channel_layouts=stereo";
        const ProcessRunResult ff_res = run_external_process(
            resolve_ffmpeg_executable(),
            {"-y", "-i", directcut::path_to_utf8(raw_wav), "-af", af.str(), "-c:a", "pcm_s16le", out_path},
            {},
            {},
            60,
            nullptr);
        fs::remove(raw_wav, ec);
        if (ff_res.exit_code != 0 || !fs::exists(out_p, ec)) {
            return tool_error("FFmpeg 48kHz audio normalization failed: " + ff_res.output);
        }

        const MediaProbeInfo pb = probe_media_file(out_path, false);
        StudioAsset asset;
        asset.kind = AssetKind::Audio;
        asset.name = (speaker.empty() ? "Voiceover" : speaker + " · 配音") + " (" + chosen_engine + ")";
        asset.file_path = out_path;
        asset.prompt = text;
        asset.tags = {"voiceover", chosen_engine};
        asset.duration = pb.duration_sec;
        asset.has_audio = true;

        std::string asset_id;
        bool bound = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            asset_id = model_.add_asset(std::move(asset));
            if (!shot_id.empty()) {
                if (const auto* s = model_.project().find_shot(shot_id)) {
                    if (bind_to_shot) {
                        std::vector<ShotRefBinding> refs = s->refs;
                        refs.erase(std::remove_if(refs.begin(), refs.end(), [](const ShotRefBinding& r) {
                            return r.role == "audio";
                        }), refs.end());
                        refs.push_back({asset_id, "audio", "match", 1.0});
                        model_.bind_shot_refs(shot_id, std::nullopt, std::nullopt, refs);
                        bound = true;
                    }
                    if (update_sub) {
                        nlohmann::json patch = {{"dialogue", text}};
                        if (!speaker.empty()) patch["speaker"] = speaker;
                        model_.update_shot(shot_id, patch);
                    }
                }
            }
            model_.sync_canvas_from_project(false);
        }

        return tool_ok({
            {"ok", true},
            {"engine", chosen_engine},
            {"assetId", asset_id},
            {"outputPath", out_path},
            {"durationSec", pb.duration_sec},
            {"audioSr", pb.audio_sr > 0 ? pb.audio_sr : 48000},
            {"boundToShot", bound},
            {"shotId", shot_id}
        });
    }

    if (name == "apply_lip_sync") {
        const std::string shot_id = args.value("shotId", "");
        if (shot_id.empty()) return tool_error("apply_lip_sync requires 'shotId'");
        const std::string req_audio_asset = args.value("audioAssetId", "");
        const std::string req_audio_path = args.value("audioPath", "");
        const std::string tier_s = args.value("tier", "draft");
        const auto tier_opt = parse_quality_tier(tier_s);
        if (!tier_opt.has_value()) return tool_error("apply_lip_sync: invalid tier '" + tier_s + "'");
        const bool align_frames = args.value("alignFramesToAudio", true);
        const bool is_async = args.value("async", false);
        const bool dry_run = args.value("dryRun", false);

        std::string resolved_audio_asset_id = req_audio_asset;
        std::string resolved_audio_path = req_audio_path;
        std::vector<std::string> preview_cmd;
        int aligned_frames = 0;
        double audio_dur = 0.0;
        std::string compiled_mode;

        {
            std::lock_guard<std::mutex> lk(mu_);
            const auto* shot = model_.project().find_shot(shot_id);
            if (!shot) return tool_error("Shot not found: " + shot_id);

            if (!resolved_audio_asset_id.empty()) {
                const auto* a = model_.project().find_asset(resolved_audio_asset_id);
                if (!a) return tool_error("Audio asset not found: " + resolved_audio_asset_id);
                resolved_audio_path = a->file_path;
            } else if (!resolved_audio_path.empty()) {
                if (!fs::exists(directcut::utf8_to_path(resolved_audio_path))) {
                    return tool_error("Audio file not found: " + resolved_audio_path);
                }
                const MediaProbeInfo apb = probe_media_file(resolved_audio_path, false);
                StudioAsset na;
                na.kind = AssetKind::Audio;
                na.name = directcut::path_to_utf8(directcut::utf8_to_path(resolved_audio_path).filename());
                na.file_path = resolved_audio_path;
                na.duration = apb.duration_sec;
                na.has_audio = true;
                resolved_audio_asset_id = model_.add_asset(std::move(na));
            } else {
                for (const auto& r : shot->refs) {
                    if (r.role == "audio") {
                        if (const auto* a = model_.project().find_asset(r.asset_id)) {
                            resolved_audio_asset_id = a->id;
                            resolved_audio_path = a->file_path;
                            break;
                        }
                    }
                }
            }

            if (resolved_audio_path.empty() || !fs::exists(directcut::utf8_to_path(resolved_audio_path))) {
                return tool_error("apply_lip_sync requires a bound audio ref, audioAssetId, or audioPath");
            }

            const MediaProbeInfo apb = probe_media_file(resolved_audio_path, false);
            audio_dur = apb.duration_sec > 0.05 ? apb.duration_sec : 2.0;

            std::vector<ShotRefBinding> refs = shot->refs;
            refs.erase(std::remove_if(refs.begin(), refs.end(), [](const ShotRefBinding& r) {
                return r.role == "audio";
            }), refs.end());
            refs.push_back({resolved_audio_asset_id, "audio", "match", 1.0});
            model_.bind_shot_refs(shot_id, std::nullopt, std::nullopt, refs);

            nlohmann::json patch = nlohmann::json::object();
            if (shot->mode == ShotMode::Image || shot->mode == ShotMode::UpscaleOnly) {
                patch["mode"] = shot->first_frame_asset_id.has_value() ? "i2va" : "t2va";
            }
            if (align_frames) {
                const double fps = shot->fps > 0.0 ? shot->fps : 24.0;
                aligned_frames = frames_from_duration_sec(audio_dur, fps);
                patch["frames"] = aligned_frames;
            }
            if (!patch.empty()) {
                model_.update_shot(shot_id, patch);
            }
            model_.sync_canvas_from_project(false);

            const auto* updated = model_.project().find_shot(shot_id);
            aligned_frames = updated->frames;
            compiled_mode = to_string(updated->mode);
            if (dry_run) {
                const std::string dummy_out = args.value("outPath", resolve_work_path(updated->code + "_lipsync.mp4", "renders"));
                preview_cmd = build_tela_render_args(
                    *updated,
                    *tier_opt,
                    model_.project().tela_config,
                    dummy_out,
                    model_.project().assets,
                    {},
                    nullptr,
                    nullptr);
            }
        }

        if (dry_run) {
            return tool_ok({
                {"ok", true},
                {"dryRun", true},
                {"shotId", shot_id},
                {"mode", compiled_mode},
                {"tier", to_string(*tier_opt)},
                {"audioAssetId", resolved_audio_asset_id},
                {"audioPath", resolved_audio_path},
                {"audioDurationSec", audio_dur},
                {"alignedFrames", aligned_frames},
                {"compiledTelaArgs", preview_cmd}
            });
        }

        nlohmann::json render_args = {
            {"shotId", shot_id},
            {"async", is_async}
        };
        if (*tier_opt != QualityTier::Draft) {
            render_args["tier"] = to_string(*tier_opt);
        }
        if (args.contains("outPath") && args.at("outPath").is_string()) {
            render_args["outPath"] = args.at("outPath");
        }
        return call_tool(*tier_opt == QualityTier::Draft ? "render_shot_draft" : "refine_shot", render_args);
    }

    if (name == "manage_subtitles") {
        const std::string action = lower_ascii_str(args.value("action", "list"));
        const bool show_speaker = args.value("showSpeakerPrefix", false);

        if (action == "list") {
            std::lock_guard<std::mutex> lk(mu_);
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& c : model_.project().subtitles) arr.push_back(to_json(c));
            return tool_ok({{"ok", true}, {"cueCount", arr.size()}, {"cues", std::move(arr)}});
        }

        if (action == "clear") {
            std::lock_guard<std::mutex> lk(mu_);
            model_.set_subtitles({});
            return tool_ok({{"ok", true}, {"cueCount", 0}});
        }

        if (action == "set") {
            if (!args.contains("cues") || !args.at("cues").is_array()) {
                return tool_error("manage_subtitles(action='set') requires 'cues' array");
            }
            std::vector<StudioSubtitleCue> cues;
            for (const auto& item : args.at("cues")) {
                if (item.is_object()) cues.push_back(subtitle_cue_from_json(item));
            }
            std::lock_guard<std::mutex> lk(mu_);
            model_.set_subtitles(std::move(cues));
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& c : model_.project().subtitles) arr.push_back(to_json(c));
            return tool_ok({{"ok", true}, {"cueCount", arr.size()}, {"cues", std::move(arr)}});
        }

        if (action == "auto_from_shots") {
            std::lock_guard<std::mutex> lk(mu_);
            auto cues = generate_cues_from_project_shots(model_.project(), show_speaker);
            model_.set_subtitles(std::move(cues));
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& c : model_.project().subtitles) arr.push_back(to_json(c));
            return tool_ok({{"ok", true}, {"cueCount", arr.size()}, {"cues", std::move(arr)}});
        }

        if (action == "export_srt") {
            std::string srt_path;
            std::string srt_text;
            size_t count = 0;
            {
                std::lock_guard<std::mutex> lk(mu_);
                std::vector<StudioSubtitleCue> cues = model_.project().subtitles;
                if (cues.empty()) {
                    cues = generate_cues_from_project_shots(model_.project(), show_speaker);
                }
                count = cues.size();
                srt_text = build_srt_text(cues, false);
                const std::string req_srt = args.value("srtPath", "");
                srt_path = req_srt.empty() ? resolve_work_path("subtitles.srt", "deliver") : resolve_work_path(req_srt, "deliver");
            }
            write_utf8_text_file(directcut::utf8_to_path(srt_path), srt_text);
            return tool_ok({
                {"ok", true},
                {"srtPath", srt_path},
                {"cueCount", count},
                {"srtText", srt_text}
            });
        }

        if (action == "import_srt") {
            const std::string srt_path = resolve_work_path(args.value("srtPath", ""), "deliver");
            const fs::path sp = directcut::utf8_to_path(srt_path);
            if (!fs::exists(sp)) return tool_error("SRT file not found: " + srt_path);
            std::ifstream ifs(sp, std::ios::binary);
            std::string raw((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
            auto cues = parse_srt_text(raw);
            std::lock_guard<std::mutex> lk(mu_);
            model_.set_subtitles(std::move(cues));
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& c : model_.project().subtitles) arr.push_back(to_json(c));
            return tool_ok({{"ok", true}, {"srtPath", srt_path}, {"cueCount", arr.size()}, {"cues", std::move(arr)}});
        }

        return tool_error("Unknown manage_subtitles action: " + action);
    }

    return std::nullopt;
}

} // namespace directstudio
