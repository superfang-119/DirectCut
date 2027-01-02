// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/comedy_sfx_synth.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <map>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace mcp_detail {

void apply_caption_v31_style_args(const nlohmann::json& args, CaptionStyle& style) {
    if (args.contains("bilingual_style") || args.contains("bilingualStyle")) {
        const auto& bv = args.contains("bilingual_style") ? args["bilingual_style"] : args["bilingualStyle"];
        if (bv.is_null()) {
            style.bilingual_style.reset();
        } else if (bv.is_object()) {
            nlohmann::json wrap = {{"bilingualStyle", bv}};
            CaptionStyle tmp;
            deserialize_caption_style_v31_extensions(wrap, tmp);
            if (tmp.bilingual_style.has_value() && !tmp.bilingual_style->empty()) {
                style.bilingual_style = std::move(*tmp.bilingual_style);
            }
        }
    }
    if (args.contains("ass_path") || args.contains("assPath")) {
        const auto& av = args.contains("ass_path") ? args["ass_path"] : args["assPath"];
        if (av.is_null()) {
            style.ass_path.reset();
        } else if (av.is_string()) {
            const std::string ap = trim_str(av.get<std::string>());
            if (ap.empty()) style.ass_path.reset();
            else style.ass_path = ap;
        }
    }
    if (auto mv = opt_num(args, "margin_v")) {
        style.margin_v = std::clamp(static_cast<int>(std::lround(*mv)), 0, 600);
    } else if (auto mv2 = opt_num(args, "marginV")) {
        style.margin_v = std::clamp(static_cast<int>(std::lround(*mv2)), 0, 600);
    }
    if (auto fi = opt_num(args, "fade_in_ms")) {
        const int v = std::clamp(static_cast<int>(std::lround(*fi)), 0, 2000);
        if (v <= 0) style.fade_in_ms.reset();
        else style.fade_in_ms = v;
    } else if (auto fi2 = opt_num(args, "fadeInMs")) {
        const int v = std::clamp(static_cast<int>(std::lround(*fi2)), 0, 2000);
        if (v <= 0) style.fade_in_ms.reset();
        else style.fade_in_ms = v;
    }
    if (auto fo = opt_num(args, "fade_out_ms")) {
        const int v = std::clamp(static_cast<int>(std::lround(*fo)), 0, 2000);
        if (v <= 0) style.fade_out_ms.reset();
        else style.fade_out_ms = v;
    } else if (auto fo2 = opt_num(args, "fadeOutMs")) {
        const int v = std::clamp(static_cast<int>(std::lround(*fo2)), 0, 2000);
        if (v <= 0) style.fade_out_ms.reset();
        else style.fade_out_ms = v;
    }
}

bool apply_export_bgm_ducking_args(const nlohmann::json& args, Project& target_proj) {
    auto duck_opt = opt_num(args, "bgm_duck_db");
    if (!duck_opt) duck_opt = opt_num(args, "bgmDuckDb");
    if (!duck_opt) return false;
    if (target_proj.audio_tracks.size() < 2) return false;

    const double duck_db = std::clamp(*duck_opt, -40.0, 0.0);
    auto find_audio_track_idx = [&](const std::string& name) -> int {
        const std::string up = to_upper(trim_str(name));
        if (up.size() >= 2 && up[0] == 'A') {
            try {
                const int idx = std::stoi(up.substr(1));
                if (idx >= 1 && idx <= static_cast<int>(target_proj.audio_tracks.size())) return idx - 1;
            } catch (...) {}
        }
        return -1;
    };

    int dlg_idx = find_audio_track_idx(args.value("dialogue_track", args.value("dialogueTrack", "A1")));
    if (dlg_idx < 0) dlg_idx = 0;

    int bgm_idx = find_audio_track_idx(args.value("bgm_duck_track", args.value("bgmDuckTrack", "")));
    if (bgm_idx < 0 || bgm_idx == dlg_idx) {
        // Default to A2 (or first audio track other than dialogue track that has clips).
        for (size_t i = 0; i < target_proj.audio_tracks.size(); ++i) {
            if (static_cast<int>(i) == dlg_idx) continue;
            const std::string& tid = target_proj.audio_tracks[i].id;
            const bool has_clip = std::any_of(target_proj.clips.begin(), target_proj.clips.end(),
                                              [&](const Clip& c) { return c.track_id == tid; });
            if (has_clip) { bgm_idx = static_cast<int>(i); break; }
        }
        if (bgm_idx < 0) bgm_idx = (dlg_idx == 0) ? 1 : 0;
    }

    if (bgm_idx >= 0 && bgm_idx < static_cast<int>(target_proj.audio_tracks.size()) && bgm_idx != dlg_idx) {
        target_proj.audio_tracks[static_cast<size_t>(bgm_idx)].duck_under =
            target_proj.audio_tracks[static_cast<size_t>(dlg_idx)].id;
        target_proj.audio_tracks[static_cast<size_t>(bgm_idx)].duck_db = duck_db;
        return true;
    }
    return false;
}

} // namespace mcp_detail

namespace {

std::string ensure_track_by_label(Project& q, const std::string& label, TrackKind fallback_kind) {
    const std::string up = to_upper(trim_str(label));
    TrackKind kind = fallback_kind;
    int target_idx = 1;
    if (up.size() >= 2 && (up[0] == 'V' || up[0] == 'A')) {
        kind = (up[0] == 'V') ? TrackKind::Video : TrackKind::Audio;
        try { target_idx = std::max(1, std::stoi(up.substr(1))); } catch (...) { target_idx = 1; }
    }
    auto& list = (kind == TrackKind::Video) ? q.video_tracks : q.audio_tracks;
    while (static_cast<int>(list.size()) < target_idx) {
        list.push_back(Track::make(kind));
    }
    return list[static_cast<size_t>(target_idx - 1)].id;
}

std::string norm_path_key(std::string s) {
    for (char& ch : s) {
        if (ch == '\\') ch = '/';
        if (static_cast<unsigned char>(ch) < 0x80u) {
            ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

} // namespace

nlohmann::json McpEngine::handle_apply_timeline_blueprint_locked(
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    EditorModel& active = draft ? draft->model : model_;
    const Project backup_project = active.project();
    const std::string backup_title = project_title_;
    const std::string backup_path = project_file_path_;

    const bool reset_project = args.value("reset_project", true);
    Project next = reset_project ? Project::make_default() : active.project();
    std::string next_title = project_title_;

    // 1. Project settings
    if (args.contains("project") && args["project"].is_object()) {
        const auto& pj = args["project"];
        if (pj.contains("width") && pj["width"].is_number_integer()) {
            next.width = std::clamp(pj["width"].get<int>(), 64, 7680);
        }
        if (pj.contains("height") && pj["height"].is_number_integer()) {
            next.height = std::clamp(pj["height"].get<int>(), 64, 4320);
        }
        if (auto fps = opt_num(pj, "fps")) {
            next.fps = standard_fps(std::clamp(*fps, 12.0, 120.0));
        }
        if (pj.contains("title") && pj["title"].is_string() && !trim_str(pj["title"].get<std::string>()).empty()) {
            next_title = trim_str(pj["title"].get<std::string>());
        }
        if (pj.contains("subtitle_engine") && pj["subtitle_engine"].is_string()) {
            const std::string se = to_lower(trim_str(pj["subtitle_engine"].get<std::string>()));
            if (se == "native" || se == "ffmpeg_ass") next.subtitle_render_engine = se;
        }
    }

    // 2. Media imports with alias table (deduplicated by normalized path)
    std::map<std::string, std::string> alias_to_asset_id;
    auto import_or_find_asset = [&](const std::string& raw_path, const std::string& alias) -> const MediaAsset& {
        const fs::path fp = utf8_to_path(raw_path);
        std::error_code ec;
        if (!fs::exists(fp, ec) || !fs::is_regular_file(fp, ec)) {
            throw ToolError("Blueprint media file not found: " + raw_path);
        }
        const std::string u8p = path_to_generic_utf8(fp);
        const std::string key = norm_path_key(u8p);
        for (const auto& a : next.assets) {
            if (norm_path_key(a.path) == key) {
                if (!alias.empty()) alias_to_asset_id[alias] = a.id;
                return a;
            }
        }
        const auto probed = probe_media_file(u8p);
        if (!probed.ok) throw ToolError("Failed to probe blueprint media '" + raw_path + "': " + probed.error);
        next.assets.push_back(probed.asset);
        if (!alias.empty()) alias_to_asset_id[alias] = next.assets.back().id;
        return next.assets.back();
    };

    if (args.contains("media") && args["media"].is_array()) {
        for (const auto& item : args["media"]) {
            if (item.is_string()) {
                (void)import_or_find_asset(trim_str(item.get<std::string>()), "");
            } else if (item.is_object()) {
                const std::string path = trim_str(item.value("path", ""));
                if (path.empty()) throw ToolError("Each blueprint media object requires a non-empty 'path'.");
                const std::string alias = trim_str(item.value("alias", item.value("id", "")));
                (void)import_or_find_asset(path, alias);
            }
        }
    }

    // 3. Track setup (including muted, locked, gain_db, duck_under, duck_db)
    struct DeferredDuck { std::string track_label; std::string under_label; double duck_db; };
    std::vector<DeferredDuck> deferred_ducks;
    if (args.contains("tracks") && args["tracks"].is_array()) {
        for (const auto& tj : args["tracks"]) {
            if (!tj.is_object()) continue;
            const std::string tname = to_upper(trim_str(tj.value("name", "")));
            if (tname.size() < 2 || (tname[0] != 'V' && tname[0] != 'A')) continue;
            const TrackKind kind = (tname[0] == 'V') ? TrackKind::Video : TrackKind::Audio;
            const std::string tid = ensure_track_by_label(next, tname, kind);
            auto& list = (kind == TrackKind::Video) ? next.video_tracks : next.audio_tracks;
            for (auto& tr : list) {
                if (tr.id != tid) continue;
                if (tj.contains("muted") && tj["muted"].is_boolean()) tr.muted = tj["muted"].get<bool>();
                if (tj.contains("hidden") && tj["hidden"].is_boolean()) tr.hidden = tj["hidden"].get<bool>();
                if (tj.contains("locked") && tj["locked"].is_boolean()) tr.locked = tj["locked"].get<bool>();
                if (auto gd = opt_num(tj, "gain_db")) tr.gain_db = std::clamp(*gd, -60.0, 24.0);
                if (kind == TrackKind::Audio && tj.contains("duck_under") && tj["duck_under"].is_string()) {
                    const std::string du = to_upper(trim_str(tj["duck_under"].get<std::string>()));
                    if (!du.empty() && du != "NONE") {
                        deferred_ducks.push_back({tname, du, std::clamp(opt_num(tj, "duck_db").value_or(-12.0), -40.0, 0.0)});
                    }
                }
                break;
            }
        }
    }

    // 4. Clips placement (auto sequential cursor per track when `start` omitted)
    std::map<std::string, double> track_cursor;
    std::vector<std::string> added_clip_ids;
    if (args.contains("clips") && args["clips"].is_array()) {
        for (const auto& cj : args["clips"]) {
            if (!cj.is_object()) continue;
            const MediaAsset* asset = nullptr;
            std::string ref = trim_str(cj.value("media", cj.value("asset_id", "")));
            if (!ref.empty()) {
                if (auto it = alias_to_asset_id.find(ref); it != alias_to_asset_id.end()) {
                    asset = next.find_asset(it->second);
                }
                if (!asset) {
                    const std::string ref_u = to_upper(ref);
                    for (const auto& a : next.assets) {
                        if (to_upper(a.id) == ref_u || a.name == ref) { asset = &a; break; }
                    }
                }
            }
            if (!asset && cj.contains("path") && cj["path"].is_string()) {
                asset = &import_or_find_asset(trim_str(cj["path"].get<std::string>()), "");
            }
            if (!asset && !ref.empty()) {
                std::error_code ec;
                if (fs::exists(utf8_to_path(ref), ec)) {
                    asset = &import_or_find_asset(ref, "");
                }
            }
            if (!asset) throw ToolError("Blueprint clip references unknown media/asset_id: " + ref);

            const bool is_audio_only = (asset->kind == MediaKind::Audio);
            const std::string track_label = trim_str(cj.value("track", is_audio_only ? "A1" : "V1"));
            const TrackKind tk = (!track_label.empty() && to_upper(track_label)[0] == 'A')
                ? TrackKind::Audio : (is_audio_only ? TrackKind::Audio : TrackKind::Video);
            const std::string tid = ensure_track_by_label(next, track_label, tk);

            const double speed = std::clamp(opt_num(cj, "speed").value_or(1.0), 0.1, 8.0);
            const double in_sec = std::max(0.0, opt_num(cj, "in_sec").value_or(opt_num(cj, "in").value_or(0.0)));
            const double default_dur = (asset->kind == MediaKind::Image)
                ? 3.0
                : std::max(0.05, (asset->duration - in_sec) / speed);
            double dur = next.snap_frame(std::max(0.05, opt_num(cj, "duration").value_or(default_dur)));
            double start_t = opt_num(cj, "start").has_value()
                ? next.snap_frame(std::max(0.0, *opt_num(cj, "start")))
                : next.snap_frame(track_cursor[tid]);

            Clip clip;
            clip.id = generate_uuid();
            clip.track_id = tid;
            clip.kind = (tk == TrackKind::Audio) ? ClipKind::Audio
                      : (asset->kind == MediaKind::Image ? ClipKind::Image : ClipKind::Video);
            clip.asset_id = asset->id;
            clip.start = start_t;
            clip.duration = dur;
            clip.source_start = in_sec;
            clip.speed = speed;
            if (auto gd = opt_num(cj, "gain_db")) clip.gain_db = std::clamp(*gd, -60.0, 24.0);
            if (auto vol = opt_num(cj, "volume")) {
                if (*vol <= 0.0001) clip.gain_db = -60.0;
                else clip.gain_db = std::clamp(20.0 * std::log10(*vol), -60.0, 24.0);
            }
            if (cj.contains("muted") && cj["muted"].is_boolean() && cj["muted"].get<bool>()) clip.gain_db = -60.0;
            if (auto fi = opt_num(cj, "fade_in")) clip.fade_in = std::max(0.0, *fi);
            if (auto fo = opt_num(cj, "fade_out")) clip.fade_out = std::max(0.0, *fo);
            if (cj.contains("blend_mode") && cj["blend_mode"].is_string()) {
                if (auto bm = parse_blend_mode_opt(cj["blend_mode"].get<std::string>())) clip.blend_mode = *bm;
            }
            if (cj.contains("transition_in") && cj["transition_in"].is_string()) {
                const std::string trk = to_lower(trim_str(cj["transition_in"].get<std::string>()));
                if (!trk.empty() && trk != "none") {
                    if (auto tk_opt = parse_transition_kind_opt(trk)) {
                        Transition tr;
                        tr.kind = *tk_opt;
                        tr.duration = std::clamp(opt_num(cj, "transition_dur").value_or(0.35), 0.05, 3.0);
                        clip.transition_in = tr;
                    }
                }
            }
            clip.clamp_fades();
            const std::string vid_id = clip.id;
            const bool add_linked_audio = (clip.kind == ClipKind::Video && asset->has_audio && !cj.value("mute_video_audio", false));
            next.clips.push_back(clip);
            added_clip_ids.push_back(vid_id);
            track_cursor[tid] = std::max(track_cursor[tid], start_t + dur);

            if (add_linked_audio) {
                const std::string at_label = trim_str(cj.value("audio_track", "A1"));
                const std::string atid = ensure_track_by_label(next, at_label, TrackKind::Audio);
                Clip ac;
                ac.id = generate_uuid();
                ac.track_id = atid;
                ac.kind = ClipKind::Audio;
                ac.asset_id = asset->id;
                ac.link_id = vid_id;
                ac.start = start_t;
                ac.duration = dur;
                ac.source_start = in_sec;
                ac.speed = speed;
                ac.gain_db = clip.gain_db;
                ac.fade_in = clip.fade_in;
                ac.fade_out = clip.fade_out;
                ac.clamp_fades();
                next.clips.back().link_id = ac.id;
                next.clips.push_back(std::move(ac));
                track_cursor[atid] = std::max(track_cursor[atid], start_t + dur);
            }
        }
    }

    // Resolve deferred duck_under and top-level bgm_duck_db
    for (const auto& dd : deferred_ducks) {
        const std::string tid = ensure_track_by_label(next, dd.track_label, TrackKind::Audio);
        const std::string uid = ensure_track_by_label(next, dd.under_label, TrackKind::Audio);
        for (auto& tr : next.audio_tracks) {
            if (tr.id == tid && tid != uid) {
                tr.duck_under = uid;
                tr.duck_db = dd.duck_db;
            }
        }
    }
    const bool ducking_applied = apply_export_bgm_ducking_args(args, next);

    // 5. Captions (including independent bilingual_style / ass_path / inline cues)
    size_t caption_cues_written = 0;
    if (args.contains("captions") && args["captions"].is_object()) {
        const auto& capj = args["captions"];
        CaptionTrack ct;
        ct.hidden = capj.value("hidden", false);
        if (capj.contains("preset") && capj["preset"].is_string()) {
            const std::string pv = to_lower(trim_str(capj["preset"].get<std::string>()));
            if (CaptionStyle::is_known_preset(pv)) ct.style.preset = pv;
        }
        if (auto sz = opt_num(capj, "size")) ct.style.size = std::clamp(*sz, 20.0, 220.0);
        if (auto pos = opt_num(capj, "position")) ct.style.y = std::clamp(*pos, 0.1, 0.96);
        if (capj.contains("highlight") && capj["highlight"].is_boolean()) ct.style.highlight = capj["highlight"].get<bool>();
        else ct.style.highlight = false; // Blueprint bilingual defaults to clean cinema look without random yellow karaoke
        if (capj.contains("font_name") && capj["font_name"].is_string()) ct.style.font_name = trim_str(capj["font_name"].get<std::string>());
        if (auto ow = opt_num(capj, "outline_width")) {
            ct.style.outline_width = std::clamp(*ow, 0.0, 40.0);
            ct.style.outline = (*ow > 0.05);
        }
        if (capj.contains("text_color") && capj["text_color"].is_string()) ct.style.text_color = parse_hex_color(capj["text_color"]);
        if (capj.contains("outline_color") && capj["outline_color"].is_string()) ct.style.outline_color = parse_hex_color(capj["outline_color"]);
        if (capj.contains("bilingual_enabled") && capj["bilingual_enabled"].is_boolean()) {
            ct.style.bilingual_enabled = capj["bilingual_enabled"].get<bool>();
        }
        if (auto bs = opt_num(capj, "bilingual_scale")) ct.style.bilingual_scale = std::clamp(*bs, 0.45, 0.90);
        apply_caption_v31_style_args(capj, ct.style);

        std::map<std::string, std::string> bl;
        if (capj.contains("bilingual_lines") && capj["bilingual_lines"].is_object()) {
            for (auto it = capj["bilingual_lines"].begin(); it != capj["bilingual_lines"].end(); ++it) {
                if (it.value().is_string() && !it.value().get<std::string>().empty()) bl[it.key()] = it.value().get<std::string>();
            }
        }
        if (capj.contains("cues") && capj["cues"].is_array()) {
            for (const auto& cue : capj["cues"]) {
                if (!cue.is_object()) continue;
                const double st_t = opt_num(cue, "start").value_or(opt_num(cue, "at").value_or(0.0));
                const std::string primary = trim_str(cue.value("text", cue.value("en", "")));
                if (primary.empty()) continue;
                CaptionOverride ov;
                ov.id = generate_uuid();
                ov.time = std::max(0.0, st_t);
                if (auto en_t = opt_num(cue, "end")) ov.end = std::max(ov.time + 0.08, *en_t);
                ov.text = primary;
                ct.overrides.push_back(std::move(ov));
                ++caption_cues_written;
                const std::string sec = trim_str(cue.value("zh", cue.value("second", "")));
                if (!sec.empty()) {
                    bl[primary] = sec;
                    ct.style.bilingual_enabled = true;
                }
            }
        }
        if (!bl.empty()) ct.style.bilingual_lines = std::move(bl);
        next.captions = std::move(ct);
    }

    next.sanitize();

    // Commit atomically to active EditorModel (1-step Undo)
    try {
        active.mutate([&](Project& q) { q = next; });
        if (!draft) {
            project_title_ = next_title;
            meta.live_project_mutated = true;
            meta.project_meta_changed = true;
            meta.project_title = project_title_;
        }

        // 6. Optional batch SFX placements via sound_library(place_batch)
        nlohmann::json sfx_result = nlohmann::json::object();
        if (args.contains("sfx") && args["sfx"].is_array() && !args["sfx"].empty()) {
            nlohmann::json sfx_args = {
                {"action", "place_batch"},
                {"track", args.value("sfx_track", "A3")},
                {"placements", args["sfx"]}
            };
            const auto res_c = execute_tool_locked("sound_library", sfx_args, client_name, draft, meta);
            if (res_c.is_array() && !res_c.empty() && res_c[0].contains("text")) {
                sfx_result = nlohmann::json::parse(res_c[0]["text"].get<std::string>());
            }
        }

        // 7. Optional save_projects (.dcut / .room) from the exact same live timeline
        nlohmann::json saved_paths = nlohmann::json::object();
        if (!draft && args.contains("save_projects") && args["save_projects"].is_object()) {
            const auto& sp = args["save_projects"];
            for (const char* key : {"dcut_path", "room_path"}) {
                if (sp.contains(key) && sp[key].is_string() && !trim_str(sp[key].get<std::string>()).empty()) {
                    const std::string out_p = trim_str(sp[key].get<std::string>());
                    const auto res_c = execute_tool_locked("save_project", {{"path", out_p}}, client_name, nullptr, meta);
                    saved_paths[key] = out_p;
                    (void)res_c;
                }
            }
        }

        // 8. Optional immediate export from the exact same timeline
        nlohmann::json export_result = nlohmann::json::object();
        if (!draft && args.contains("export") && args["export"].is_object()) {
            nlohmann::json exp_args = args["export"];
            if (!exp_args.contains("wait")) exp_args["wait"] = true;
            const auto res_c = execute_tool_locked("export", exp_args, client_name, nullptr, meta);
            if (res_c.is_array() && !res_c.empty() && res_c[0].contains("text")) {
                export_result = nlohmann::json::parse(res_c[0]["text"].get<std::string>());
            }
        }

        const Project& cur = active.project();
        nlohmann::json assets_arr = nlohmann::json::array();
        for (const auto& a : cur.assets) assets_arr.push_back(asset_to_mcp_json_locked(a, false, &cur));

        nlohmann::json resp = {
            {"ok", true},
            {"title", project_title_},
            {"width", cur.width},
            {"height", cur.height},
            {"fps", cur.fps},
            {"duration", round3(cur.duration())},
            {"video_tracks", cur.video_tracks.size()},
            {"audio_tracks", cur.audio_tracks.size()},
            {"clip_count", cur.clips.size()},
            {"caption_cues", caption_cues_written},
            {"bgm_ducking_applied", ducking_applied || !deferred_ducks.empty()},
            {"assets", std::move(assets_arr)}
        };
        if (!sfx_result.empty()) resp["sfx"] = std::move(sfx_result);
        if (!saved_paths.empty()) resp["saved_projects"] = std::move(saved_paths);
        if (!export_result.empty()) resp["export"] = std::move(export_result);
        return json_content(std::move(resp));
    } catch (...) {
        // Atomic rollback on downstream failure so timeline is never left half-built
        active.mutate([&](Project& q) { q = backup_project; });
        if (!draft) {
            project_title_ = backup_title;
            project_file_path_ = backup_path;
        }
        throw;
    }
}

std::optional<nlohmann::json> McpEngine::dispatch_v31_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    if (name == "apply_timeline_blueprint") {
        return handle_apply_timeline_blueprint_locked(args, client_name, draft, meta);
    }
    if (name == "align_script_to_audio") {
        return handle_align_script_to_audio_locked(args, client_name, draft, meta);
    }
    return std::nullopt;
}

} // namespace directcut
