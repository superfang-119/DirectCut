// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/comedy_sfx_synth.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

fs::path locate_sound_library_dir(const std::string& samples_dir, fs::path& out_manifest) {
    std::error_code ec;
    std::vector<fs::path> candidates;
    if (!samples_dir.empty()) {
        const fs::path sp = utf8_to_path(samples_dir);
        candidates.push_back(sp.parent_path() / "audio-library");
        candidates.push_back(sp / "audio-library");
    }
    fs::path cur_dir = fs::current_path(ec);
    for (int up = 0; up < 5 && !cur_dir.empty(); ++up) {
        candidates.push_back(cur_dir / "samples" / "audio-library");
        if (!cur_dir.has_parent_path() || cur_dir.parent_path() == cur_dir) break;
        cur_dir = cur_dir.parent_path();
    }
    for (const auto& cdir : candidates) {
        const fs::path mp = cdir / "manifest.json";
        if (fs::exists(mp, ec) && fs::is_regular_file(mp, ec)) {
            out_manifest = mp;
            return cdir;
        }
    }
    return {};
}

std::string comedy_sfx_cache_dir() {
    std::error_code ec;
    const fs::path dir = utf8_to_path(ai_cache_root()) / "ComedySfxCache";
    fs::create_directories(dir, ec);
    return path_to_generic_utf8(dir);
}

} // namespace

nlohmann::json McpEngine::handle_sound_library_locked(
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();
    (void)client_name;
    auto mutate = [&](auto&& fn) {
        active.mutate(std::forward<decltype(fn)>(fn));
        if (!draft) meta.live_project_mutated = true;
    };

    const std::string action = to_lower(trim_str(args.value("action", "")));
    if (action != "list" && action != "insert" && action != "verify" && action != "place_batch") {
        throw ToolError("action must be list, insert, verify or place_batch.");
    }

    std::error_code ec;
    fs::path manifest_path;
    const fs::path lib_dir = locate_sound_library_dir(samples_dir_, manifest_path);
    nlohmann::json manifest = nlohmann::json::object();
    nlohmann::json raw_items = nlohmann::json::array();
    if (!manifest_path.empty()) {
        std::ifstream mf_in(manifest_path, std::ios::binary);
        if (!mf_in) throw ToolError("Failed to open sound library manifest: " + path_to_generic_utf8(manifest_path));
        manifest = nlohmann::json::parse(mf_in);
        if (manifest.contains("items") && manifest["items"].is_array()) raw_items = manifest["items"];
    } else if (action == "verify") {
        throw ToolError("Built-in audio-library manifest.json not found.");
    }

    if (action == "verify") {
        nlohmann::json mismatches = nlohmann::json::array();
        size_t verified = 0;
        for (const auto& it : raw_items) {
            const std::string id = it.value("id", "");
            const std::string fname = it.value("filename", "");
            const std::string exp_sha = to_lower(trim_str(it.value("sha256", "")));
            const uintmax_t exp_bytes = it.value("bytes", static_cast<uintmax_t>(0));
            const fs::path fp = lib_dir / fname;
            if (!fs::exists(fp, ec) || !fs::is_regular_file(fp, ec)) {
                mismatches.push_back({{"id", id}, {"reason", "missing_file"}, {"file", path_to_generic_utf8(fp)}});
                continue;
            }
            const uintmax_t actual_bytes = fs::file_size(fp, ec);
            const std::string actual_sha = to_lower(compute_file_sha256_hex(path_to_generic_utf8(fp)));
            if (actual_bytes != exp_bytes || (!exp_sha.empty() && actual_sha != exp_sha)) {
                mismatches.push_back({
                    {"id", id}, {"reason", "digest_mismatch"},
                    {"expected_sha256", exp_sha}, {"actual_sha256", actual_sha},
                    {"expected_bytes", exp_bytes}, {"actual_bytes", actual_bytes}
                });
                continue;
            }
            verified += 1;
        }
        return json_content({
            {"action", "verify"},
            {"library_dir", path_to_generic_utf8(lib_dir)},
            {"total", raw_items.size()},
            {"verified", verified},
            {"comedy_sfx_count", list_comedy_sfx_specs().size()},
            {"ok", mismatches.empty() && verified == raw_items.size()},
            {"mismatches", std::move(mismatches)}
        });
    }

    if (action == "list") {
        const std::string cat_filter = to_lower(trim_str(args.value("category", "all")));
        const std::string query = to_lower(trim_str(args.value("query", "")));
        nlohmann::json filtered = nlohmann::json::array();

        for (const auto& it : raw_items) {
            const std::string cat = to_lower(it.value("category", ""));
            if (!cat_filter.empty() && cat_filter != "all" && cat != cat_filter) continue;
            if (!query.empty()) {
                const std::string hay = to_lower(
                    it.value("id", "") + " " + it.value("name_en", "") + " " + it.value("name_zh", "") +
                    (it.contains("tags") ? it["tags"].dump() : "")
                );
                if (hay.find(query) == std::string::npos) continue;
            }
            nlohmann::json entry = it;
            const fs::path fp = lib_dir / it.value("filename", "");
            entry["abs_path"] = path_to_generic_utf8(fp);
            entry["exists"] = fs::exists(fp, ec);
            filtered.push_back(std::move(entry));
        }

        // Append 14 built-in CC0 procedural cartoon/comedy SFX assets
        const std::string cdir = comedy_sfx_cache_dir();
        for (const auto& cs : list_comedy_sfx_specs()) {
            if (!cat_filter.empty() && cat_filter != "all" && cat_filter != cs.category) continue;
            nlohmann::json tags_j = cs.tags;
            if (!query.empty()) {
                const std::string hay = to_lower(cs.id + " " + cs.name_en + " " + cs.name_zh + " " + tags_j.dump());
                if (hay.find(query) == std::string::npos) continue;
            }
            filtered.push_back({
                {"id", cs.id},
                {"name_en", cs.name_en},
                {"name_zh", cs.name_zh},
                {"category", cs.category},
                {"duration", cs.duration_sec},
                {"tags", std::move(tags_j)},
                {"procedural", true},
                {"license", "CC0-1.0"},
                {"cache_path", path_to_generic_utf8(utf8_to_path(cdir) / ("comedy_" + cs.id + ".wav"))},
                {"exists", true}
            });
        }

        return json_content({
            {"action", "list"},
            {"library_dir", path_to_generic_utf8(lib_dir)},
            {"license", manifest.value("license", "CC0-1.0")},
            {"count", filtered.size()},
            {"items", std::move(filtered)}
        });
    }

    // Shared resolver for both static manifest sounds and procedural comedy SFX
    struct ResolvedSound {
        std::string sound_id;
        std::string abs_path;
        std::string name_en;
        std::string category;
        double duration = 1.0;
    };
    auto resolve_sound = [&](const std::string& sound_id) -> ResolvedSound {
        if (const auto* cs = find_comedy_sfx_spec(sound_id)) {
            std::string wav_path;
            std::string synth_err;
            if (!ensure_comedy_sfx_wav_file(sound_id, comedy_sfx_cache_dir(), wav_path, synth_err)) {
                throw ToolError("Failed to synthesize comedy SFX '" + sound_id + "': " + synth_err);
            }
            return {cs->id, wav_path, cs->name_en, cs->category, cs->duration_sec};
        }
        for (const auto& it : raw_items) {
            if (it.value("id", "") == sound_id) {
                const fs::path fp = lib_dir / it.value("filename", "");
                if (!fs::exists(fp, ec)) throw ToolError("Audio asset file missing: " + path_to_generic_utf8(fp));
                return {
                    sound_id,
                    path_to_generic_utf8(fp),
                    it.value("name_en", sound_id),
                    to_lower(it.value("category", "sfx")),
                    it.value("duration", 1.0)
                };
            }
        }
        throw ToolError("Unknown sound_id '" + sound_id + "'. Call sound_library(action='list') for all 44 assets.");
    };

    auto ensure_asset_for_sound = [&](const ResolvedSound& rs, double& out_dur) -> std::string {
        out_dur = rs.duration;
        for (const auto& a : active.project().assets) {
            if (to_lower(a.path) == to_lower(rs.abs_path)) {
                if (a.duration > 0.0) out_dur = a.duration;
                return a.id;
            }
        }
        auto pr = probe_media_file(rs.abs_path);
        if (!pr.ok) throw ToolError("Failed to probe audio asset: " + pr.error);
        pr.asset.name = rs.name_en;
        const std::string aid = pr.asset.id;
        if (pr.asset.duration > 0.0) out_dur = pr.asset.duration;
        active.add_asset(std::move(pr.asset));
        return aid;
    };

    if (action == "place_batch") {
        if (!args.contains("placements") || !args["placements"].is_array() || args["placements"].empty()) {
            throw ToolError("placements array (non-empty) is required for action='place_batch'.");
        }
        const std::string default_track_label = to_upper(trim_str(args.value("track", "A3")));

        struct PreparedPlace {
            std::string sound_id;
            std::string asset_id;
            std::string clip_id;
            std::string track_label;
            std::string category;
            double start = 0.0;
            double duration = 0.5;
            double gain_db = -3.0;
        };
        std::vector<PreparedPlace> prepared;
        for (const auto& pl : args["placements"]) {
            if (!pl.is_object()) continue;
            const std::string sid = trim_str(pl.value("sound_id", ""));
            if (sid.empty()) throw ToolError("Each placement requires a non-empty sound_id.");
            const ResolvedSound rs = resolve_sound(sid);
            double asset_dur = rs.duration;
            const std::string aid = ensure_asset_for_sound(rs, asset_dur);
            const double start_t = p.snap_frame(std::max(0.0, opt_num(pl, "time").value_or(opt_num(pl, "start").value_or(0.0))));
            const double dur = p.snap_frame(std::clamp(opt_num(pl, "duration").value_or(asset_dur), 0.05, std::max(0.05, asset_dur)));
            const double def_g = (rs.category == "bgm" || rs.category == "ambience") ? -14.0 : -3.0;
            const double gain_db = std::clamp(opt_num(pl, "gain_db").value_or(def_g), -60.0, 12.0);
            const std::string trk = to_upper(trim_str(pl.value("track", default_track_label)));
            prepared.push_back({sid, aid, generate_uuid(), trk.empty() ? "A3" : trk, rs.category, start_t, dur, gain_db});
        }

        std::set<std::string> new_ids;
        mutate([&](Project& q) {
            for (const auto& pp : prepared) {
                int target_idx = 3;
                if (pp.track_label.size() >= 2 && pp.track_label[0] == 'A') {
                    try { target_idx = std::max(1, std::stoi(pp.track_label.substr(1))); } catch (...) { target_idx = 3; }
                }
                while (static_cast<int>(q.audio_tracks.size()) < target_idx) {
                    q.audio_tracks.push_back(Track::make(TrackKind::Audio));
                }
                const std::string tid = q.audio_tracks[static_cast<size_t>(target_idx - 1)].id;
                if (q.is_track_locked(tid)) throw ToolError("Target audio track " + pp.track_label + " is locked.");
                Clip ac;
                ac.id = pp.clip_id;
                ac.track_id = tid;
                ac.kind = ClipKind::Audio;
                ac.asset_id = pp.asset_id;
                ac.start = pp.start;
                ac.duration = pp.duration;
                ac.gain_db = pp.gain_db;
                ac.fade_in = std::min(0.005, pp.duration * 0.05);
                ac.fade_out = std::min(0.02, pp.duration * 0.15);
                ac.clamp_fades();
                q.clips.push_back(std::move(ac));
                new_ids.insert(pp.clip_id);
            }
            q.resolve_overlaps(new_ids);
        });

        nlohmann::json placed_j = nlohmann::json::array();
        for (const auto& pp : prepared) {
            const auto* inserted = active.project().find_clip(pp.clip_id);
            placed_j.push_back({
                {"sound_id", pp.sound_id},
                {"clip_id", pp.clip_id},
                {"asset_id", pp.asset_id},
                {"track", pp.track_label},
                {"time", round3(pp.start)},
                {"duration", round3(pp.duration)},
                {"gain_db", round3(pp.gain_db)},
                {"clip", inserted ? clip_to_mcp_json_locked(*inserted, active.project()) : nlohmann::json::object()}
            });
        }
        return json_content({
            {"ok", true},
            {"action", "place_batch"},
            {"placed_count", placed_j.size()},
            {"placements", std::move(placed_j)}
        });
    }

    // action == "insert"
    const std::string sound_id = trim_str(args.value("sound_id", ""));
    if (sound_id.empty()) throw ToolError("sound_id is required for action='insert'.");
    const ResolvedSound rs = resolve_sound(sound_id);

    std::string explicit_track;
    if (args.contains("track") && args["track"].is_string()) {
        const std::string rt = trim_str(args["track"].get<std::string>());
        if (!rt.empty()) {
            explicit_track = resolve_track_id(rt, p, TrackKind::Audio);
            if (p.is_track_locked(explicit_track)) throw ToolError("Target audio track is locked.");
        }
    }

    double asset_dur = rs.duration;
    const std::string asset_id = ensure_asset_for_sound(rs, asset_dur);
    const double cur_ph = draft ? draft->playhead : playhead_load();
    const double start_t = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(cur_ph)));
    double dur = opt_num(args, "duration").value_or(asset_dur);
    dur = p.snap_frame(std::clamp(dur, 0.05, std::max(0.05, asset_dur)));
    const double default_gain = (rs.category == "bgm" || rs.category == "ambience") ? -14.0 : -3.0;
    const double gain_db = std::clamp(opt_num(args, "gain_db").value_or(default_gain), -60.0, 12.0);
    const std::string new_clip_id = generate_uuid();

    mutate([&](Project& q) {
        std::string tid = explicit_track;
        if (tid.empty()) {
            if (auto ft = q.free_track(TrackKind::Audio, start_t, dur, false)) {
                tid = *ft;
            } else {
                Track nt = Track::make(TrackKind::Audio);
                tid = nt.id;
                q.audio_tracks.push_back(std::move(nt));
            }
        }
        Clip ac;
        ac.id = new_clip_id;
        ac.track_id = tid;
        ac.kind = ClipKind::Audio;
        ac.asset_id = asset_id;
        ac.start = start_t;
        ac.duration = dur;
        ac.gain_db = gain_db;
        if (rs.category == "bgm" || rs.category == "ambience") {
            ac.fade_in = std::min(0.35, dur * 0.2);
            ac.fade_out = std::min(0.60, dur * 0.3);
        } else {
            ac.fade_in = std::min(0.005, dur * 0.05);
            ac.fade_out = std::min(0.02, dur * 0.15);
        }
        ac.clamp_fades();
        q.clips.push_back(std::move(ac));
        q.resolve_overlaps({new_clip_id});
    });

    const auto* inserted = active.project().find_clip(new_clip_id);
    return json_content({
        {"action", "insert"},
        {"sound_id", sound_id},
        {"clip_id", new_clip_id},
        {"asset_id", asset_id},
        {"clip", inserted ? clip_to_mcp_json_locked(*inserted, active.project()) : nlohmann::json::object()}
    });
}

} // namespace directcut
