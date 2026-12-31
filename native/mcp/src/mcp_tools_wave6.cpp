// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/editor_plugin.hpp"
#include "directcut/fx_package_loader.hpp"
#include "directcut/slimsam_segmenter.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <map>
#include <string>
#include <vector>

namespace directcut {

using namespace mcp_detail;

namespace {

class MuUnlockGuard {
public:
    explicit MuUnlockGuard(std::unique_lock<std::mutex>*& slot)
        : slot_(slot), lk_(slot) {
        if (lk_ && lk_->owns_lock()) {
            slot_ = nullptr;
            lk_->unlock();
        }
    }
    ~MuUnlockGuard() {
        if (lk_ && !lk_->owns_lock()) {
            lk_->lock();
            slot_ = lk_;
        }
    }
    MuUnlockGuard(const MuUnlockGuard&) = delete;
    MuUnlockGuard& operator=(const MuUnlockGuard&) = delete;
private:
    std::unique_lock<std::mutex>*& slot_;
    std::unique_lock<std::mutex>* lk_;
};

nlohmann::json matte_point_tracks_to_json(const std::vector<InteractiveMattePointTrack>& tracks) {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& tr : tracks) {
        nlohmann::json kfs = nlohmann::json::array();
        for (const auto& kf : tr.keyframes) {
            kfs.push_back({
                {"time", round3(kf.time)},
                {"x", round3(kf.x)},
                {"y", round3(kf.y)}
            });
        }
        arr.push_back({
            {"positive", tr.positive},
            {"keyframes", std::move(kfs)}
        });
    }
    return arr;
}

std::vector<InteractiveMattePointTrack> parse_matte_point_tracks_array(const nlohmann::json& arr) {
    if (!arr.is_array()) {
        throw ToolError("point_tracks must be an array of {positive, keyframes:[{time, x, y}]} objects.");
    }
    std::vector<InteractiveMattePointTrack> out;
    out.reserve(arr.size());
    for (const auto& item : arr) {
        if (!item.is_object()) {
            throw ToolError("Each item in point_tracks must be an object with keyframes array.");
        }
        if (!item.contains("keyframes") || !item["keyframes"].is_array()) {
            throw ToolError("Each point_tracks item requires a keyframes array.");
        }
        InteractiveMattePointTrack tr;
        tr.positive = item.contains("positive") && item["positive"].is_boolean()
            ? item["positive"].get<bool>()
            : true;
        for (const auto& kfj : item["keyframes"]) {
            if (!kfj.is_object()) {
                throw ToolError("Each keyframe in point_tracks must be an object with time, x and y.");
            }
            auto tv = opt_num(kfj, "time");
            auto xv = opt_num(kfj, "x");
            auto yv = opt_num(kfj, "y");
            if (!tv.has_value() || !xv.has_value() || !yv.has_value() ||
                !std::isfinite(*tv) || !std::isfinite(*xv) || !std::isfinite(*yv)) {
                throw ToolError("Each keyframe in point_tracks requires finite numeric time, x and y.");
            }
            MatteTrackKeyframe kf;
            kf.time = std::max(0.0, *tv);
            kf.x = std::clamp(*xv, 0.0, 1.0);
            kf.y = std::clamp(*yv, 0.0, 1.0);
            tr.keyframes.push_back(kf);
        }
        if (!tr.keyframes.empty()) {
            std::stable_sort(tr.keyframes.begin(), tr.keyframes.end(),
                [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) { return a.time < b.time; });
            out.push_back(std::move(tr));
        }
    }
    return out;
}

nlohmann::json interactive_matte_to_json(const std::optional<InteractiveMatteConfig>& cfg_opt) {
    const InteractiveMatteConfig cfg = cfg_opt.value_or(InteractiveMatteConfig{});
    nlohmann::json pts = nlohmann::json::array();
    for (size_t i = 0; i < cfg.points.size(); ++i) {
        pts.push_back({
            {"index", i},
            {"x", round3(cfg.points[i].x)},
            {"y", round3(cfg.points[i].y)},
            {"positive", cfg.points[i].positive}
        });
    }
    nlohmann::json trs = matte_point_tracks_to_json(cfg.point_tracks);
    return {
        {"enabled", cfg.enabled},
        {"active", cfg_opt.has_value() && cfg_opt->is_active()},
        {"engine", cfg.engine},
        {"feather", round3(cfg.feather)},
        {"erode", round3(cfg.erode)},
        {"invert", cfg.invert},
        {"points", std::move(pts)},
        {"point_count", cfg.points.size()},
        {"point_tracks", std::move(trs)},
        {"track_count", cfg.point_tracks.size()},
        {"has_point_tracks", cfg.has_point_tracks()}
    };
}

void apply_interactive_matte_params(const nlohmann::json& args, InteractiveMatteConfig& cfg) {
    if (args.contains("enabled") && args["enabled"].is_boolean()) {
        cfg.enabled = args["enabled"].get<bool>();
    }
    if (args.contains("engine") && args["engine"].is_string()) {
        const std::string eng = to_lower(trim_str(args["engine"].get<std::string>()));
        if (!InteractiveMatteConfig::is_valid_engine(eng)) {
            throw ToolError("engine must be auto, slimsam or geodesic.");
        }
        cfg.engine = eng;
    }
    if (auto v = opt_num(args, "feather")) {
        if (!std::isfinite(*v)) throw ToolError("feather must be finite.");
        cfg.feather = std::clamp(*v, 0.0, 100.0);
    }
    if (auto v = opt_num(args, "erode")) {
        if (!std::isfinite(*v)) throw ToolError("erode must be finite.");
        cfg.erode = std::clamp(*v, -50.0, 50.0);
    }
    if (args.contains("invert") && args["invert"].is_boolean()) {
        cfg.invert = args["invert"].get<bool>();
    }
}

std::vector<MattePointPrompt> parse_matte_points_array(const nlohmann::json& arr) {
    if (!arr.is_array()) {
        throw ToolError("points must be an array of {x, y, positive?} objects.");
    }
    std::vector<MattePointPrompt> out;
    out.reserve(arr.size());
    for (const auto& item : arr) {
        if (!item.is_object()) {
            throw ToolError("Each point in points must be an object with numeric x and y.");
        }
        auto xv = opt_num(item, "x");
        auto yv = opt_num(item, "y");
        if (!xv.has_value() || !yv.has_value() || !std::isfinite(*xv) || !std::isfinite(*yv)) {
            throw ToolError("Each point in points requires finite numeric x and y in [0..1].");
        }
        MattePointPrompt pt;
        pt.x = std::clamp(*xv, 0.0, 1.0);
        pt.y = std::clamp(*yv, 0.0, 1.0);
        pt.positive = item.contains("positive") && item["positive"].is_boolean()
            ? item["positive"].get<bool>()
            : true;
        out.push_back(pt);
    }
    return out;
}

std::vector<std::string> parse_extra_dirs_arg(const nlohmann::json& args) {
    std::vector<std::string> dirs;
    if (args.contains("extra_dir") && args["extra_dir"].is_string()) {
        const std::string d = trim_str(args["extra_dir"].get<std::string>());
        if (!d.empty()) dirs.push_back(d);
    }
    if (args.contains("extra_dirs") && args["extra_dirs"].is_array()) {
        for (const auto& item : args["extra_dirs"]) {
            if (item.is_string()) {
                const std::string d = trim_str(item.get<std::string>());
                if (!d.empty()) dirs.push_back(d);
            }
        }
    } else if (args.contains("extra_dirs") && args["extra_dirs"].is_string()) {
        const std::string d = trim_str(args["extra_dirs"].get<std::string>());
        if (!d.empty()) dirs.push_back(d);
    }
    return dirs;
}

nlohmann::json fx_package_to_json(const FxPackageManifest& pkg, bool detailed) {
    nlohmann::json params_arr = nlohmann::json::array();
    for (const auto& pr : pkg.params) {
        params_arr.push_back({
            {"id", pr.id},
            {"key", pr.id},
            {"label", pr.label},
            {"type", pr.type},
            {"default_value", round3(pr.default_value)},
            {"min_value", round3(pr.min_value)},
            {"max_value", round3(pr.max_value)},
            {"step", round3(pr.step)},
            {"slot", pr.slot}
        });
    }

    nlohmann::json j = {
        {"id", pkg.id},
        {"name", pkg.name},
        {"version", pkg.version},
        {"author", pkg.author},
        {"license", pkg.license},
        {"category", pkg.category},
        {"kind", pkg.kind},
        {"format", pkg.format},
        {"description", pkg.description},
        {"package_dir", pkg.package_dir},
        {"fixture_count", pkg.fixtures.size()},
        {"params", std::move(params_arr)},
        {"valid", pkg.valid}
    };
    if (!pkg.validation_error.empty()) {
        j["validation_error"] = pkg.validation_error;
    }
    if (detailed) {
        nlohmann::json fix_arr = nlohmann::json::array();
        for (const auto& fx : pkg.fixtures) {
            nlohmann::json fp = nlohmann::json::object();
            for (const auto& [k, v] : fx.params) fp[k] = round3(v);
            nlohmann::json fj = {
                {"name", fx.name},
                {"time_sec", round3(fx.time_sec)},
                {"intensity", round3(fx.intensity)},
                {"expect_nonzero_diff", fx.expect_nonzero_diff},
                {"min_luma_diff", fx.min_luma_diff},
                {"params", std::move(fp)}
            };
            if (fx.has_progress) fj["progress"] = round3(fx.progress);
            if (fx.expect_identity_a) fj["expect_identity_a"] = true;
            if (fx.expect_identity_b) fj["expect_identity_b"] = true;
            fix_arr.push_back(std::move(fj));
        }
        j["fixtures"] = std::move(fix_arr);
        j["wgsl_path"] = pkg.wgsl_path;
        j["has_wgsl"] = !pkg.wgsl_source.empty();
        j["wgsl_bytes"] = pkg.wgsl_source.size();
        if (!pkg.ffmpeg_chain_template.empty()) {
            j["ffmpeg_chain_template"] = pkg.ffmpeg_chain_template;
        }
    }
    return j;
}

nlohmann::json clip_fx_stack_to_json(const Project& proj, const std::string& clip_id) {
    nlohmann::json arr = nlohmann::json::array();
    if (const auto* cl = proj.find_clip(clip_id); cl && cl->fx_stack.has_value()) {
        for (const auto& item : *cl->fx_stack) {
            nlohmann::json pj = nlohmann::json::object();
            for (const auto& [k, v] : item.params) pj[k] = round3(v);
            arr.push_back({
                {"id", item.id},
                {"kind", item.kind},
                {"enabled", item.enabled},
                {"intensity", round3(item.intensity)},
                {"params", std::move(pj)}
            });
        }
    }
    return arr;
}

nlohmann::json build_interactive_matte_response(
    const std::string& action,
    const std::string& clip_id,
    const std::optional<InteractiveMatteConfig>& cfg_opt
) {
    nlohmann::json im = interactive_matte_to_json(cfg_opt);
    nlohmann::json resp = {
        {"action", action},
        {"ok", true},
        {"clip_id", clip_id},
        {"enabled", im["enabled"]},
        {"active", im["active"]},
        {"engine", im["engine"]},
        {"feather", im["feather"]},
        {"erode", im["erode"]},
        {"invert", im["invert"]},
        {"points", im["points"]},
        {"point_count", im["point_count"]},
        {"point_tracks", im["point_tracks"]},
        {"track_count", im["track_count"]},
        {"has_point_tracks", im["has_point_tracks"]},
        {"interactive_matte", im}
    };
    return resp;
}

} // namespace

std::optional<nlohmann::json> McpEngine::dispatch_wave6_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();
    auto sync_mutated = [&](bool changed) -> bool {
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };

    // =========================================================================
    // #96. interactive_matte — SlimSAM-77 ONNX / Geodesic point-prompt matting
    // =========================================================================
    if (name == "interactive_matte") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "add_point" && action != "remove_point" && action != "set_points" &&
            action != "clear" && action != "set_params" && action != "status" &&
            action != "set" && action != "preview" && action != "track_points") {
            throw ToolError("action must be add_point, remove_point, set_points, clear, set_params, status, track_points, set or preview.");
        }

        const bool is_read_only = (action == "status" || action == "preview");
        const auto& c = is_read_only ? find_clip_readonly(args, p) : find_clip_arg(args, p);
        if (!c.is_transformable()) {
            throw ToolError("interactive_matte applies only to visual clips (video, image, solid, shape).");
        }
        const std::string cid = c.id;

        if (action == "track_points") {
            const double sample_step_sec = std::clamp(
                opt_num(args, "sample_step_sec").value_or(opt_num(args, "sampleStepSec").value_or(0.25)),
                0.05, 5.0
            );
            const double window_radius = std::clamp(
                opt_num(args, "window_radius").value_or(opt_num(args, "windowRadius").value_or(0.08)),
                0.01, 0.25
            );

            Project project_copy = p;
            Clip clip_copy = c;
            if (args.contains("points")) {
                InteractiveMatteConfig cfg = clip_copy.interactive_matte.value_or(InteractiveMatteConfig{});
                cfg.points = parse_matte_points_array(args["points"]);
                cfg.enabled = !cfg.points.empty();
                apply_interactive_matte_params(args, cfg);
                clip_copy.interactive_matte = cfg;
                if (auto* cm = project_copy.find_clip_mut(cid)) cm->interactive_matte = cfg;
                if (active.set_clip_interactive_matte(cid, cfg)) {
                    sync_mutated(true);
                }
            }
            if (!clip_copy.interactive_matte.has_value() || clip_copy.interactive_matte->points.empty()) {
                throw ToolError("interactive_matte(track_points) requires at least one initial prompt point (add_point/set_points first).");
            }

            InteractiveMatteTrackResult tr;
            {
                MuUnlockGuard unlock(active_mu_lock_);
                tr = track_interactive_matte_points(project_copy, clip_copy, decoders_, sample_step_sec, window_radius);
            }
            if (!tr.ok) {
                throw ToolError(tr.error.empty() ? "Interactive matte point tracking failed." : tr.error);
            }

            const bool changed = active.set_interactive_matte_point_tracks(cid, tr.point_tracks, true);
            invalidate_interactive_matte_cache();
            sync_mutated(changed);

            const auto* cur = active.project().find_clip(cid);
            nlohmann::json resp = build_interactive_matte_response(
                "track_points", cid, cur ? cur->interactive_matte : std::nullopt);
            resp["track_count"] = tr.point_tracks.size();
            resp["samples_analyzed"] = tr.samples_analyzed;
            resp["mean_confidence"] = round3(tr.mean_confidence);
            resp["point_tracks"] = matte_point_tracks_to_json(tr.point_tracks);
            return json_content(resp);
        }

        if (action == "status") {
            std::string enc_path, dec_path;
            const bool slimsam_installed =
                resolve_installed_model_path("slimsam-77-encoder", enc_path) &&
                resolve_installed_model_path("slimsam-77-decoder", dec_path);
            nlohmann::json resp = build_interactive_matte_response("status", cid, c.interactive_matte);
            resp["slimsam_installed"] = slimsam_installed;
            resp["onnx_runtime_available"] = onnx_runtime_available();
            return json_content(resp);
        }

        if (action == "preview") {
            InteractiveMatteConfig cfg = c.interactive_matte.value_or(InteractiveMatteConfig{});
            if (args.contains("points")) {
                cfg.points = parse_matte_points_array(args["points"]);
                cfg.enabled = !cfg.points.empty();
            }
            if (args.contains("point_tracks") || args.contains("pointTracks")) {
                const auto& pt_val = args.contains("point_tracks") ? args["point_tracks"] : args["pointTracks"];
                if (pt_val.is_null()) cfg.point_tracks.clear();
                else cfg.point_tracks = parse_matte_point_tracks_array(pt_val);
            }
            apply_interactive_matte_params(args, cfg);
            if (cfg.points.empty() && !cfg.has_point_tracks()) {
                throw ToolError("interactive_matte(preview) requires at least one prompt point.");
            }

            const double default_t = std::clamp(draft ? draft->playhead : playhead_load(), c.start, std::max(c.start, c.end() - 1e-4));
            const double sample_t = std::clamp(opt_num(args, "time").value_or(default_t), c.start, std::max(c.start, c.end() - 1e-4));
            InteractiveMatteConfig eval_cfg = cfg;
            if (eval_cfg.has_point_tracks()) {
                auto evaluated = eval_cfg.evaluate_points_at(std::max(0.0, sample_t - c.start));
                if (!evaluated.empty()) {
                    eval_cfg.points = std::move(evaluated);
                    eval_cfg.point_tracks.clear();
                }
            }

            VideoFrameRGBA frame;
            bool got_frame = false;
            if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) && c.asset_id.has_value()) {
                if (const auto* ast = p.find_asset(*c.asset_id)) {
                    const double src_t = c.source_time_at(sample_t);
                    const std::string media_path = ast->playable_path.value_or(ast->path);
                    got_frame = decoders_.decode_frame(media_path, src_t, 640u, frame, p.is_proxy_enabled());
                }
            }
            if (!got_frame || frame.rgba.empty() || frame.width == 0 || frame.height == 0) {
                const uint32_t rw = 160u;
                const uint32_t rh = 90u;
                frame.width = rw;
                frame.height = rh;
                frame.frame_uid = next_video_frame_uid();
                frame.rgba = render_project_frame(p, sample_t, rw, rh, decoders_, gpu_);
            }

            std::vector<uint8_t> alpha;
            std::string backend;
            const bool seg_ok = compute_interactive_matte_alpha(
                frame.frame_uid ? frame.frame_uid : next_video_frame_uid(),
                frame.rgba.data(),
                frame.width,
                frame.height,
                eval_cfg,
                alpha,
                &backend
            );
            if (!seg_ok || alpha.empty()) {
                throw ToolError("Interactive matte preview segmentation failed.");
            }
            size_t fg_count = 0;
            for (uint8_t a : alpha) {
                if (a >= 128u) ++fg_count;
            }
            const double fg_ratio = static_cast<double>(fg_count) / static_cast<double>(alpha.size());

            nlohmann::json resp = build_interactive_matte_response("preview", cid, cfg);
            resp["backend"] = backend;
            resp["fg_ratio"] = round3(fg_ratio);
            resp["width"] = frame.width;
            resp["height"] = frame.height;
            resp["time"] = round3(sample_t);
            return json_content(resp);
        }

        if (action == "clear") {
            const bool changed = active.clear_interactive_matte(cid);
            invalidate_interactive_matte_cache();
            sync_mutated(changed);
            const auto* cur = active.project().find_clip(cid);
            return json_content(build_interactive_matte_response(
                "clear", cid, cur ? cur->interactive_matte : std::nullopt));
        }

        if (action == "add_point") {
            auto xv = opt_num(args, "x");
            auto yv = opt_num(args, "y");
            if (!xv.has_value() || !yv.has_value() || !std::isfinite(*xv) || !std::isfinite(*yv)) {
                throw ToolError("x and y (normalized 0..1) are required for interactive_matte(add_point).");
            }
            const bool positive = args.contains("positive") && args["positive"].is_boolean()
                ? args["positive"].get<bool>()
                : true;
            const bool auto_enable = args.contains("enabled") && args["enabled"].is_boolean()
                ? args["enabled"].get<bool>()
                : true;

            bool changed = active.add_interactive_matte_point(
                cid,
                std::clamp(*xv, 0.0, 1.0),
                std::clamp(*yv, 0.0, 1.0),
                positive,
                auto_enable
            );
            if (args.contains("enabled") || args.contains("engine") ||
                args.contains("feather") || args.contains("erode") || args.contains("invert")) {
                if (const auto* cur = active.project().find_clip(cid); cur && cur->interactive_matte.has_value()) {
                    InteractiveMatteConfig cfg = *cur->interactive_matte;
                    apply_interactive_matte_params(args, cfg);
                    if (active.set_clip_interactive_matte(cid, cfg)) changed = true;
                }
            }
            invalidate_interactive_matte_cache();
            sync_mutated(changed);
            const auto* cur = active.project().find_clip(cid);
            return json_content(build_interactive_matte_response(
                "add_point", cid, cur ? cur->interactive_matte : std::nullopt));
        }

        if (action == "remove_point") {
            if (!c.interactive_matte.has_value() || c.interactive_matte->points.empty()) {
                throw ToolError("Clip " + cid + " has no interactive matte points to remove.");
            }
            const size_t total = c.interactive_matte->points.size();
            size_t idx = total - 1u;
            if (args.contains("index")) {
                if (!args["index"].is_number_integer()) {
                    throw ToolError("index must be an integer.");
                }
                const int raw_idx = args["index"].get<int>();
                if (raw_idx < 0 || static_cast<size_t>(raw_idx) >= total) {
                    throw ToolError("index out of range (0.." + std::to_string(total - 1u) + ").");
                }
                idx = static_cast<size_t>(raw_idx);
            }
            const bool changed = active.remove_interactive_matte_point(cid, idx);
            invalidate_interactive_matte_cache();
            sync_mutated(changed);
            const auto* cur = active.project().find_clip(cid);
            nlohmann::json resp = build_interactive_matte_response(
                "remove_point", cid, cur ? cur->interactive_matte : std::nullopt);
            resp["removed_index"] = idx;
            return json_content(resp);
        }

        if (action == "set_points") {
            if (!args.contains("points")) {
                throw ToolError("points array is required for interactive_matte(set_points).");
            }
            InteractiveMatteConfig cfg = c.interactive_matte.value_or(InteractiveMatteConfig{});
            cfg.points = parse_matte_points_array(args["points"]);
            if (args.contains("point_tracks") || args.contains("pointTracks")) {
                const auto& pt_val = args.contains("point_tracks") ? args["point_tracks"] : args["pointTracks"];
                if (pt_val.is_null()) cfg.point_tracks.clear();
                else cfg.point_tracks = parse_matte_point_tracks_array(pt_val);
            }
            cfg.enabled = !cfg.points.empty() || cfg.has_point_tracks();
            apply_interactive_matte_params(args, cfg);
            const bool changed = active.set_clip_interactive_matte(cid, cfg);
            invalidate_interactive_matte_cache();
            sync_mutated(changed);
            const auto* cur = active.project().find_clip(cid);
            return json_content(build_interactive_matte_response(
                "set_points", cid, cur ? cur->interactive_matte : std::nullopt));
        }

        // action == "set_params" or "set"
        InteractiveMatteConfig cfg = c.interactive_matte.value_or(InteractiveMatteConfig{});
        if (args.contains("points")) {
            cfg.points = parse_matte_points_array(args["points"]);
            if (!args.contains("enabled")) {
                cfg.enabled = !cfg.points.empty() || cfg.has_point_tracks();
            }
        }
        if (args.contains("point_tracks") || args.contains("pointTracks")) {
            const auto& pt_val = args.contains("point_tracks") ? args["point_tracks"] : args["pointTracks"];
            if (pt_val.is_null()) {
                cfg.point_tracks.clear();
            } else {
                cfg.point_tracks = parse_matte_point_tracks_array(pt_val);
                if (!args.contains("enabled") && cfg.has_point_tracks()) {
                    cfg.enabled = true;
                }
            }
        }
        apply_interactive_matte_params(args, cfg);
        const bool changed = active.set_clip_interactive_matte(cid, cfg);
        invalidate_interactive_matte_cache();
        sync_mutated(changed);
        const auto* cur = active.project().find_clip(cid);
        return json_content(build_interactive_matte_response(
            action, cid, cur ? cur->interactive_matte : std::nullopt));
    }

    // =========================================================================
    // #97. manage_fx_packages — Open declarative WGSL & FFmpeg FX packages
    // =========================================================================
    if (name == "manage_fx_packages") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "inspect" && action != "reload" &&
            action != "apply" && action != "remove" && action != "run_fixtures" && action != "editor_api") {
            throw ToolError("action must be list, inspect, reload, apply, remove, run_fixtures or editor_api.");
        }

        auto& registry = FxPackageRegistry::instance();
        const std::vector<std::string> extra_dirs = parse_extra_dirs_arg(args);
        auto load_plugins = [&]() { return load_editor_plugins(registry.search_dirs()); };
        auto api_payload = [](const EditorPluginLoadResult& loaded) {
            auto invalid = nlohmann::json::array();
            for (const auto& issue : loaded.invalid) invalid.push_back(editor_plugin_issue_to_json(issue));
            return nlohmann::json{
                {"apiVersion", 1},
                {"configFile", "editor-plugin.json"},
                {"lifecycle", {"discovered", "validated", "previewed", "applied", "failed"}},
                {"permissions", {"captions.write", "timeline.write", "effects.write"}},
                {"capabilities", {{"dryRun", true}, {"inputSchema", true}, {"mcpToolAllowlist", 3}}},
                {"count", loaded.plugins.size()},
                {"invalid_count", loaded.invalid.size()},
                {"invalid_editor_plugins", std::move(invalid)}
            };
        };
        if (action == "editor_api") {
            if (!extra_dirs.empty()) registry.discover_and_reload(extra_dirs);
            auto response = api_payload(load_plugins());
            response["action"] = "editor_api";
            response["ok"] = true;
            return json_content(response);
        }

        auto build_list_payload = [&](const std::string& act_name) {
            const auto pkgs = registry.list_packages();
            const auto invalid_pkgs = registry.list_invalid_packages();
            nlohmann::json pkg_arr = nlohmann::json::array();
            size_t video_cnt = 0;
            size_t audio_cnt = 0;
            size_t transition_cnt = 0;
            for (const auto& pkg : pkgs) {
                if (pkg.kind == "video") ++video_cnt;
                else if (pkg.kind == "audio") ++audio_cnt;
                else if (pkg.kind == "transition") ++transition_cnt;
                pkg_arr.push_back(fx_package_to_json(pkg, false));
            }
            nlohmann::json inv_arr = nlohmann::json::array();
            for (const auto& pkg : invalid_pkgs) inv_arr.push_back(fx_package_to_json(pkg, false));
            const auto loaded = load_plugins();
            auto editor_arr = nlohmann::json::array();
            for (const auto& plugin : loaded.plugins) editor_arr.push_back(editor_plugin_to_json(plugin));
            return nlohmann::json{
                {"action", act_name},
                {"ok", true},
                {"generation", registry.generation()},
                {"search_dirs", registry.search_dirs()},
                {"count", pkg_arr.size()},
                {"video_count", video_cnt},
                {"audio_count", audio_cnt},
                {"transition_count", transition_cnt},
                {"packages", std::move(pkg_arr)},
                {"invalid_count", inv_arr.size()},
                {"invalid_packages", std::move(inv_arr)},
                {"editor_plugins", std::move(editor_arr)},
                {"editor_api", api_payload(loaded)}
            };
        };

        if (action == "list") {
            if (!extra_dirs.empty()) {
                registry.discover_and_reload(extra_dirs);
            }
            return json_content(build_list_payload("list"));
        }

        if (action == "reload") {
            const size_t loaded = registry.discover_and_reload(extra_dirs);
            nlohmann::json resp = build_list_payload("reload");
            resp["loaded_count"] = loaded;
            return json_content(resp);
        }

        auto extract_pkg_id = [&]() -> std::string {
            if (args.contains("package_id") && args["package_id"].is_string()) {
                return trim_str(args["package_id"].get<std::string>());
            }
            if (args.contains("id") && args["id"].is_string()) {
                return trim_str(args["id"].get<std::string>());
            }
            if (args.contains("kind") && args["kind"].is_string()) {
                return trim_str(args["kind"].get<std::string>());
            }
            return "";
        };

        const std::string plugin_id = trim_str(args.value("plugin_id", ""));
        if (!plugin_id.empty()) {
            const auto loaded = load_plugins();
            const auto* plugin = find_editor_plugin(loaded, plugin_id);
            if (!plugin) throw ToolError("Editor plugin not found or invalid: " + plugin_id);
            if (action == "inspect") {
                return json_content({
                    {"action", "inspect"},
                    {"ok", true},
                    {"plugin", editor_plugin_to_json(*plugin, true)}
                });
            }
            if (action != "apply") throw ToolError("Editor plugin action must be inspect or apply.");
            const auto input = args.value("input", nlohmann::json::object());
            auto resolved = resolve_editor_plugin_invocation(*plugin, input);
            const bool dry_run = args.value("dryRun", args.value("dry_run", false));
            auto response_plugin = *plugin;
            response_plugin.lifecycle = dry_run ? "previewed" : "applied";
            if (dry_run) {
                return json_content({
                    {"action", "apply"},
                    {"ok", true},
                    {"dryRun", true},
                    {"mutated", false},
                    {"plugin", editor_plugin_to_json(response_plugin, true)},
                    {"resolvedArguments", std::move(resolved)}
                });
            }
            auto tool_result = execute_tool_locked(plugin->action.tool, resolved, client_name, draft, meta);
            return json_content({
                {"action", "apply"},
                {"ok", true},
                {"dryRun", false},
                {"mutated", true},
                {"plugin", editor_plugin_to_json(response_plugin, true)},
                {"resolvedArguments", std::move(resolved)},
                {"toolResult", std::move(tool_result)}
            });
        }

        if (action == "inspect") {
            const std::string pkg_id = extract_pkg_id();
            if (pkg_id.empty()) {
                throw ToolError("package_id is required for manage_fx_packages(inspect).");
            }
            if (!extra_dirs.empty()) {
                registry.discover_and_reload(extra_dirs);
            }
            const auto pkg = registry.find_package(pkg_id);
            if (!pkg.has_value()) {
                throw ToolError("Declarative FX package not found: " + pkg_id);
            }
            return json_content({
                {"action", "inspect"},
                {"ok", true},
                {"generation", registry.generation()},
                {"package", fx_package_to_json(*pkg, true)}
            });
        }

        if (action == "apply") {
            const std::string pkg_id = extract_pkg_id();
            if (pkg_id.empty()) {
                throw ToolError("package_id is required for manage_fx_packages(apply).");
            }
            if (!extra_dirs.empty()) {
                registry.discover_and_reload(extra_dirs);
            }
            const auto pkg = registry.find_package(pkg_id);
            if (!pkg.has_value()) {
                throw ToolError("Declarative FX package not found: " + pkg_id);
            }
            const auto& c = find_clip_arg(args, p);
            if ((pkg->kind == "video" || pkg->kind == "transition") && c.kind == ClipKind::Audio) {
                throw ToolError("FX package '" + pkg->id + "' (" + pkg->kind + ") cannot be applied to an audio clip.");
            }
            const std::string cid = c.id;

            std::map<std::string, double> param_map;
            std::map<std::string, const FxPackageParamSpec*> spec_by_id;
            for (const auto& pr : pkg->params) {
                param_map[pr.id] = pr.default_value;
                spec_by_id[pr.id] = &pr;
            }
            if (args.contains("params") && args["params"].is_object()) {
                for (auto it = args["params"].begin(); it != args["params"].end(); ++it) {
                    double val = 0.0;
                    if (it.value().is_number()) {
                        val = it.value().get<double>();
                    } else if (it.value().is_boolean()) {
                        val = it.value().get<bool>() ? 1.0 : 0.0;
                    } else {
                        continue;
                    }
                    if (!std::isfinite(val)) continue;
                    auto sit = spec_by_id.find(it.key());
                    if (sit != spec_by_id.end()) {
                        val = std::clamp(val, sit->second->min_value, sit->second->max_value);
                    }
                    param_map[it.key()] = val;
                }
            }

            if (pkg->kind == "transition") {
                nlohmann::json params_j = nlohmann::json::object();
                for (const auto& [k, v] : param_map) params_j[k] = round3(v);

                if (c.kind == ClipKind::Transition) {
                    const double tr_intensity = std::clamp(opt_num(args, "intensity").value_or(1.0), 0.0, 2.0);
                    const bool changed = active.set_transition_clip_package(cid, pkg->id, param_map, tr_intensity);
                    sync_mutated(changed);
                    const auto* cur = active.project().find_clip(cid);
                    return json_content({
                        {"action", "apply"},
                        {"ok", true},
                        {"clip_id", cid},
                        {"package_id", pkg->id},
                        {"package_kind", pkg->kind},
                        {"applied_to", "transition_clip"},
                        {"intensity", round3(tr_intensity)},
                        {"params", std::move(params_j)},
                        {"clip", cur ? clip_to_mcp_json_locked(*cur, active.project()) : nlohmann::json::object()}
                    });
                }

                const double tr_dur = std::clamp(opt_num(args, "duration").value_or(0.5), 0.04, 10.0);
                const bool changed = active.set_clip_transition_package(cid, false, pkg->id, tr_dur, param_map);
                sync_mutated(changed);
                const auto* cur = active.project().find_clip(cid);
                return json_content({
                    {"action", "apply"},
                    {"ok", true},
                    {"clip_id", cid},
                    {"package_id", pkg->id},
                    {"package_kind", pkg->kind},
                    {"applied_to", "transition_in"},
                    {"duration", round3(tr_dur)},
                    {"params", std::move(params_j)},
                    {"clip", cur ? clip_to_mcp_json_locked(*cur, active.project()) : nlohmann::json::object()}
                });
            }

            const double intensity = std::clamp(opt_num(args, "intensity").value_or(0.65), 0.0, 1.0);
            const bool enabled = args.contains("enabled") && args["enabled"].is_boolean()
                ? args["enabled"].get<bool>()
                : true;
            const std::string req_fx_id = args.contains("fx_id") && args["fx_id"].is_string()
                ? trim_str(args["fx_id"].get<std::string>())
                : "";
            const std::string pkg_kind = ClipFxItem::is_package_kind(pkg->id)
                ? pkg->id
                : ("pkg:" + pkg->id);

            const std::string fx_id = active.upsert_clip_fx_package(
                cid, pkg_kind, param_map, intensity, enabled, req_fx_id);
            if (fx_id.empty()) {
                throw ToolError("Failed to apply FX package '" + pkg->id + "' to clip " + cid + ".");
            }
            sync_mutated(true);

            nlohmann::json params_j = nlohmann::json::object();
            for (const auto& [k, v] : param_map) params_j[k] = round3(v);

            return json_content({
                {"action", "apply"},
                {"ok", true},
                {"clip_id", cid},
                {"fx_id", fx_id},
                {"package_id", pkg->id},
                {"package_kind", pkg->kind},
                {"kind", pkg_kind},
                {"enabled", enabled},
                {"intensity", round3(intensity)},
                {"params", std::move(params_j)},
                {"fx_stack", clip_fx_stack_to_json(active.project(), cid)}
            });
        }

        if (action == "remove") {
            const auto& c = find_clip_arg(args, p);
            const std::string cid = c.id;
            const std::string pkg_id = extract_pkg_id();
            const std::string req_fx_id = args.contains("fx_id") && args["fx_id"].is_string()
                ? trim_str(args["fx_id"].get<std::string>())
                : "";
            if (pkg_id.empty() && req_fx_id.empty()) {
                throw ToolError("package_id or fx_id is required for manage_fx_packages(remove).");
            }

            std::string bare_pkg = pkg_id;
            if (bare_pkg.rfind("pkg:", 0) == 0) bare_pkg = bare_pkg.substr(4);
            const std::string prefixed_pkg = bare_pkg.empty() ? "" : ("pkg:" + bare_pkg);
            const std::string req_fx_up = to_upper(req_fx_id);

            size_t removed_count = 0;
            const bool changed = active.mutate([&](Project& q) {
                Clip* cm = q.find_clip_mut(cid);
                if (!cm || !cm->fx_stack.has_value()) return;
                auto& st = *cm->fx_stack;
                const size_t before = st.size();
                st.erase(std::remove_if(st.begin(), st.end(), [&](const ClipFxItem& item) {
                    if (!req_fx_id.empty() && to_upper(item.id) == req_fx_up) return true;
                    if (!bare_pkg.empty() && (item.kind == bare_pkg || item.kind == prefixed_pkg)) return true;
                    return false;
                }), st.end());
                removed_count = before - st.size();
                if (st.empty()) cm->fx_stack.reset();
            });
            sync_mutated(changed);

            return json_content({
                {"action", "remove"},
                {"ok", true},
                {"clip_id", cid},
                {"package_id", bare_pkg},
                {"removed_count", removed_count},
                {"fx_stack", clip_fx_stack_to_json(active.project(), cid)}
            });
        }

        // action == "run_fixtures"
        if (!extra_dirs.empty()) {
            registry.discover_and_reload(extra_dirs);
        }
        const std::string pkg_id = extract_pkg_id();
        const auto reports = run_fx_package_fixtures(pkg_id, &gpu_);

        int total_passed = 0;
        int total_cases = 0;
        size_t transition_cnt = 0;
        bool all_passed = !reports.empty();
        nlohmann::json reports_arr = nlohmann::json::array();
        nlohmann::json flat_cases = nlohmann::json::array();

        for (const auto& rep : reports) {
            if (rep.kind == "transition") ++transition_cnt;
            total_passed += rep.passed_count;
            total_cases += rep.total_count;
            if (!rep.ok || rep.total_count <= 0 || rep.passed_count != rep.total_count) {
                all_passed = false;
            }
            nlohmann::json cases_arr = nlohmann::json::array();
            for (const auto& cs : rep.cases) {
                nlohmann::json cj = {
                    {"fixture_name", cs.fixture_name},
                    {"passed", cs.passed},
                    {"mean_abs_diff", cs.mean_abs_diff},
                    {"max_abs_diff", cs.max_abs_diff},
                    {"detail", cs.detail}
                };
                cases_arr.push_back(cj);
                cj["package_id"] = rep.package_id;
                flat_cases.push_back(std::move(cj));
            }
            reports_arr.push_back({
                {"package_id", rep.package_id},
                {"kind", rep.kind},
                {"ok", rep.ok},
                {"passed_count", rep.passed_count},
                {"total_count", rep.total_count},
                {"error", rep.error},
                {"cases", std::move(cases_arr)}
            });
        }

        return json_content({
            {"action", "run_fixtures"},
            {"ok", true},
            {"all_passed", all_passed},
            {"package_count", reports_arr.size()},
            {"transition_count", transition_cnt},
            {"passed_count", total_passed},
            {"total_count", total_cases},
            {"reports", std::move(reports_arr)},
            {"cases", std::move(flat_cases)}
        });
    }

    return std::nullopt;
}

} // namespace directcut
