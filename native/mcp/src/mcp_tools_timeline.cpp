// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "mcp_timeline_path_helper.hpp"

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

std::optional<nlohmann::json> McpEngine::dispatch_timeline_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };
    (void)not_in_draft;

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };
    (void)mutate;

    auto clips_json_by_ids = [&](const std::vector<std::string>& ids) {
        nlohmann::json arr = nlohmann::json::array();
        const Project& cur = active.project();
        for (const auto& cid : ids) {
            if (const auto* c = cur.find_clip(cid)) arr.push_back(clip_to_mcp_json_locked(*c, cur));
        }
        return arr;
    };
    (void)clips_json_by_ids;

    // ---- 11. add_clip ----
    if (name == "add_clip") {
        const std::string resolved_aid = resolve_or_import_clip_asset_id(args, active, draft != nullptr, meta.live_project_mutated);
        const Project& p_cur = active.project();
        const auto* a_ptr = p_cur.find_asset(resolved_aid);
        if (!a_ptr) throw ToolError("Asset not found after resolve.");
        const MediaAsset a = *a_ptr;
        const bool audio_only = (a.kind == MediaKind::Audio);
        const std::string track_id = resolve_track_id(args.value("track", audio_only ? "A1" : "V1"), p_cur, audio_only ? TrackKind::Audio : TrackKind::Video);
        double default_start = 0.0;
        for (const auto& c : p_cur.clips) if (c.track_id == track_id) default_start = std::max(default_start, c.end());
        const double start = p_cur.snap_frame(std::max(0.0, opt_num(args, "start").value_or(default_start)));
        const double src_start = std::max(0.0, opt_num(args, "source_start").value_or(0.0));
        if (a.kind != MediaKind::Image && a.duration > 0.0 && src_start >= a.duration - 0.05) throw ToolError("source_start is past the end of " + a.name + ".");
        const std::string copy_from_id = (args.contains("copy_from_clip_id") && args["copy_from_clip_id"].is_string()) ? trim_str(args["copy_from_clip_id"].get<std::string>()) : "";
        const std::optional<double> copy_offset_opt = opt_num(args, "copy_transform_offset");
        const Clip* pre_src_clip = copy_from_id.empty() ? nullptr : p_cur.find_clip(copy_from_id);

        const double rest_src = (a.kind == MediaKind::Image) ? 5.0 : std::max(0.1, a.duration - src_start);
        double max_timeline_dur = (a.kind == MediaKind::Image) ? 3600.0 : rest_src;
        if (a.kind != MediaKind::Image && pre_src_clip) {
            const double sp = std::max(0.05, std::abs(pre_src_clip->speed));
            max_timeline_dur = std::max(max_timeline_dur, rest_src / sp);
            if (pre_src_clip->ramp.has_value() && a.duration > src_start) {
                const double ramp_dur = std::abs(pre_src_clip->ramp->span(src_start, a.duration, sp));
                max_timeline_dur = std::max(max_timeline_dur, ramp_dur + 0.05);
            }
        }
        const double req_len = opt_num(args, "duration").value_or(max_timeline_dur);
        const double min_dur = p.is_frame_quantize() ? min_frame_duration(p.fps) : (1.0 / std::max(1.0, p.fps));
        const double dur = std::max(min_dur, p.snap_frame(std::clamp(req_len, min_dur, std::max(min_dur, max_timeline_dur))));
        const std::optional<double> gain_db_opt = opt_num(args, "gain_db");
        const std::string req_clip_id = (args.contains("clip_id") && args["clip_id"].is_string())
            ? trim_str(args["clip_id"].get<std::string>()) : "";

        // Optional explicit pre-shifted ClipTransform snapshot (preserves right-half curves even after left-half trim).
        std::optional<ClipTransform> explicit_transform;
        if (args.contains("copy_transform") && args["copy_transform"].is_object()) {
            const auto& tj = args["copy_transform"];
            ClipTransform tf;
            tf.scale = std::clamp(tj.value("scale", 1.0), 0.05, 10.0);
            tf.x = std::clamp(tj.value("x", 0.0), -5.0, 5.0);
            tf.y = std::clamp(tj.value("y", 0.0), -5.0, 5.0);
            if (tj.contains("zoom") && tj["zoom"].is_object()) {
                const auto& zj = tj["zoom"];
                ZoomMove zm;
                zm.mode = normalize_move_mode(zj.value("mode", "in"));
                if (zj.contains("from") && zj["from"].is_number()) zm.from = std::clamp(zj["from"].get<double>(), 0.05, 10.0);
                zm.p1 = zj.value("p1", 0.0);
                zm.p2 = zj.value("p2", 0.5);
                zm.p3 = zj.value("p3", 1.0);
                zm.p4 = zj.value("p4", 1.0);
                zm.smooth = zj.value("smooth", true);
                tf.zoom = zm;
            }
            auto parse_axis = [](const nlohmann::json& obj, const char* key) -> std::optional<AxisMove> {
                if (!obj.contains(key) || !obj[key].is_object()) return std::nullopt;
                const auto& aj = obj[key];
                AxisMove am;
                am.mode = normalize_move_mode(aj.value("mode", "in"));
                am.from = std::clamp(aj.value("from", 0.0), -5.0, 5.0);
                am.p1 = aj.value("p1", 0.0);
                am.p2 = aj.value("p2", 0.5);
                am.p3 = aj.value("p3", 1.0);
                am.p4 = aj.value("p4", 1.0);
                am.smooth = aj.value("smooth", true);
                return am;
            };
            tf.x_move = parse_axis(tj, "x_move");
            tf.y_move = parse_axis(tj, "y_move");
            tf.fit(dur);
            explicit_transform = std::move(tf);
        }

        std::vector<std::string> created_ids;
        mutate([&](Project& q) {
            const Clip* src_clip = copy_from_id.empty() ? nullptr : q.find_clip(copy_from_id);
            const Clip* src_linked_audio = nullptr;
            if (src_clip && src_clip->link_id.has_value()) {
                for (const auto& oc : q.clips) {
                    if (oc.id != src_clip->id && oc.kind == ClipKind::Audio && oc.link_id == src_clip->link_id) {
                        src_linked_audio = &oc;
                        break;
                    }
                }
            }
            auto apply_copied_props = [&](Clip& dst, const Clip* ref, bool is_audio_partner) {
                if (!ref) return;
                dst.speed = ref->speed;
                dst.preserve_pitch = ref->preserve_pitch;
                dst.ramp = ref->ramp;
                dst.reversed = ref->reversed;
                dst.gain_db = ref->gain_db;
                dst.fade_out = std::min(ref->fade_out, dst.duration);
                dst.fade_out_curve = ref->fade_out_curve;
                dst.captioned = ref->captioned;
                dst.voice_isolation = ref->voice_isolation;
                if (!is_audio_partner) {
                    dst.grade = ref->grade;
                    if (explicit_transform.has_value()) {
                        dst.transform = explicit_transform;
                        dst.transform->fit(dst.duration);
                    } else {
                        dst.transform = ref->transform;
                        if (dst.transform.has_value()) {
                            if (copy_offset_opt.has_value()) dst.transform->shift(*copy_offset_opt, dst.duration);
                            else dst.transform->fit(dst.duration);
                        }
                    }
                    dst.mask = ref->mask;
                    dst.hue_saturation = ref->hue_saturation;
                    dst.levels = ref->levels;
                    dst.drop_shadow = ref->drop_shadow;
                    dst.green_screen = ref->green_screen;
                    dst.portrait_matte = ref->portrait_matte;
                }
                dst.clamp_fades();
            };

            auto allocate_clip_id = [&]() -> std::string {
                if (!req_clip_id.empty() && !q.find_clip(req_clip_id)) return req_clip_id;
                return generate_uuid();
            };

            std::set<std::string> keeping;
            if (audio_only) {
                Clip ac;
                ac.id = allocate_clip_id();
                ac.track_id = track_id;
                ac.kind = ClipKind::Audio;
                ac.asset_id = a.id;
                ac.start = start;
                ac.duration = dur;
                ac.source_start = src_start;
                apply_copied_props(ac, src_clip, true);
                if (gain_db_opt.has_value()) ac.gain_db = std::clamp(*gain_db_opt, -60.0, 24.0);
                created_ids.push_back(ac.id);
                keeping.insert(ac.id);
                q.clips.push_back(std::move(ac));
            } else {
                Clip vc;
                vc.id = allocate_clip_id();
                vc.track_id = track_id;
                vc.kind = (a.kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
                vc.asset_id = a.id;
                vc.start = start;
                vc.duration = dur;
                vc.source_start = (a.kind == MediaKind::Image) ? 0.0 : src_start;
                apply_copied_props(vc, src_clip, false);
                if (a.kind == MediaKind::Video && a.has_audio) {
                    const std::string link = generate_uuid();
                    vc.link_id = link;
                    std::string atr = q.free_track(TrackKind::Audio, start, dur).value_or("");
                    if (atr.empty()) {
                        Track nt = Track::make(TrackKind::Audio);
                        atr = nt.id;
                        q.audio_tracks.push_back(std::move(nt));
                    }
                    Clip ac;
                    ac.id = generate_uuid();
                    ac.track_id = atr;
                    ac.kind = ClipKind::Audio;
                    ac.asset_id = a.id;
                    ac.start = start;
                    ac.duration = dur;
                    ac.source_start = src_start;
                    ac.link_id = link;
                    apply_copied_props(ac, src_linked_audio ? src_linked_audio : src_clip, true);
                    if (gain_db_opt.has_value()) ac.gain_db = std::clamp(*gain_db_opt, -60.0, 24.0);
                    created_ids.push_back(vc.id);
                    created_ids.push_back(ac.id);
                    keeping.insert(vc.id);
                    keeping.insert(ac.id);
                    q.clips.push_back(std::move(vc));
                    q.clips.push_back(std::move(ac));
                } else {
                    created_ids.push_back(vc.id);
                    keeping.insert(vc.id);
                    q.clips.push_back(std::move(vc));
                }
            }
            q.resolve_overlaps(keeping);
        });

        nlohmann::json added = nlohmann::json::array();
        const Project& cur = active.project();
        for (const auto& cid : created_ids) {
            if (const auto* c = cur.find_clip(cid)) {
                added.push_back({{"id", c->id}, {"track", cur.track_name(c->track_id)}, {"start", round3(c->start)}, {"end", round3(c->end())}});
            }
        }
        const std::string primary_cid = created_ids.empty() ? "" : created_ids.front();
        return json_content({{"clip_id", primary_cid}, {"clip_ids", created_ids}, {"added", added}});
    }

    // ---- 12. add_title ----
    if (name == "add_title") {
        const TitleLanguagePresetSpec* lang_spec = nullptr;
        if (args.contains("preset") && args["preset"].is_string()) {
            const std::string pid = to_lower(trim_str(args["preset"].get<std::string>()));
            if (!pid.empty() && pid != "none") {
                lang_spec = resolve_title_language_preset(pid);
                if (!lang_spec) {
                    throw ToolError("Unknown title language preset '" + pid + "'. Call set_title_style(action='list_presets') to inspect all 15.");
                }
            }
        }
        std::string words = trim_str(args.value("text", ""));
        if (words.empty() && lang_spec) words = lang_spec->sample_text;
        if (words.empty()) throw ToolError("The title needs some text.");
        std::optional<std::string> req_anim;
        if (args.contains("animation") && args["animation"].is_string()) {
            const std::string a = to_lower(trim_str(args["animation"].get<std::string>()));
            if (!is_known_text_animation(a)) {
                throw ToolError("Unknown text animation '" + a + "'. Call set_title_style(action='list_animations') to inspect the 12 presets.");
            }
            if (!a.empty() && a != "none") req_anim = a;
        }
        auto req_accent = (args.contains("animation_accent") && args["animation_accent"].is_string())
            ? parse_hex_color(args["animation_accent"])
            : std::nullopt;
        auto req_color = args.contains("color") ? parse_hex_color(args["color"]) : std::nullopt;
        TextStyle seed_style;
        if (lang_spec) apply_title_language_preset_to_style(*lang_spec, seed_style, true);
        seed_style.text = words;
        apply_title_backdrop_and_direction_args(args, seed_style);
        const double start = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(0.0)));
        const double dur = p.snap_frame(std::max(0.2, opt_num(args, "duration").value_or(3.0)));
        std::string explicit_track;
        if (args.contains("track") && args["track"].is_string()) {
            explicit_track = resolve_track_id(args["track"].get<std::string>(), p, TrackKind::Video);
        }
        std::string new_id = generate_uuid();
        mutate([&](Project& q) {
            std::string tid = explicit_track;
            if (tid.empty()) {
                if (auto f = q.free_track(TrackKind::Video, start, dur, true)) {
                    tid = *f;
                } else {
                    Track nt = Track::make(TrackKind::Video);
                    tid = nt.id;
                    q.video_tracks.push_back(std::move(nt));
                }
            }
            Clip tc;
            tc.id = new_id;
            tc.track_id = tid;
            tc.kind = ClipKind::Text;
            tc.start = start;
            tc.duration = dur;
            tc.text = seed_style;
            if (auto sz = opt_num(args, "size")) tc.text.size = std::clamp(*sz, 12.0, 600.0);
            if (auto tx = opt_num(args, "x")) tc.text.x = std::clamp(*tx, 0.0, 1.0);
            if (auto ty = opt_num(args, "y")) tc.text.y = std::clamp(*ty, 0.0, 1.0);
            if (args.contains("bold") && args["bold"].is_boolean()) tc.text.bold = args["bold"].get<bool>();
            if (args.contains("font_name") && args["font_name"].is_string()) {
                const std::string fn = trim_str(args["font_name"].get<std::string>());
                if (!fn.empty()) tc.text.font_name = fn;
            } else if (args.contains("font") && args["font"].is_string()) {
                const std::string fn = trim_str(args["font"].get<std::string>());
                if (!fn.empty()) tc.text.font_name = fn;
            }
            if (auto fw = opt_num(args, "font_weight")) tc.text.font_weight = std::clamp(static_cast<int>(std::lround(*fw)), 100, 900);
            if (auto ls = opt_num(args, "letter_spacing")) tc.text.letter_spacing = std::clamp(*ls, -30.0, 160.0);
            if (args.contains("outline")) {
                if (args["outline"].is_boolean()) {
                    if (!args["outline"].get<bool>()) tc.text.outline.reset();
                    else {
                        TextOutline o = tc.text.outline.value_or(TextOutline{true, RGBA::black(), 2.0});
                        o.on = true;
                        if (auto ow = opt_num(args, "outline_width")) o.width = std::clamp(*ow, 0.0, 40.0);
                        tc.text.outline = o;
                    }
                }
            } else if (auto ow = opt_num(args, "outline_width")) {
                if (*ow > 0.05) tc.text.outline = TextOutline{true, RGBA::black(), std::clamp(*ow, 0.0, 40.0)};
                else tc.text.outline.reset();
            }
            if (args.contains("shadow") && args["shadow"].is_object()) {
                const auto& sv = args["shadow"];
                tc.text.shadow = TextShadow{
                    sv.value("on", true), RGBA::black(),
                    std::clamp(sv.value("opacity", 0.45), 0.0, 1.0),
                    std::clamp(sv.value("blur", 10.0), 0.0, 60.0),
                    std::clamp(sv.value("distance", 2.0), 0.0, 60.0)
                };
            }
            if (req_color.has_value()) tc.text.color = *req_color;
            if (req_anim.has_value()) tc.text.animation = *req_anim;
            if (auto ad = opt_num(args, "animation_duration")) tc.text.animation_duration = std::clamp(*ad, 0.15, 5.0);
            if (args.contains("animation_loop") && args["animation_loop"].is_boolean()) {
                tc.text.animation_loop = args["animation_loop"].get<bool>();
            }
            if (req_accent.has_value()) tc.text.animation_accent = *req_accent;
            if (args.contains("secondary_text") && args["secondary_text"].is_string()) {
                const std::string st = trim_str(args["secondary_text"].get<std::string>());
                if (!st.empty()) tc.text.secondary_text = st;
            }
            if (auto fi = opt_num(args, "fade_in")) tc.fade_in = std::clamp(*fi, 0.0, dur * 0.5);
            if (auto fo = opt_num(args, "fade_out")) tc.fade_out = std::clamp(*fo, 0.0, dur * 0.5);
            if (tc.fade_in > 0.0 || tc.fade_out > 0.0) {
                tc.fade_in_curve = FadeCurve::Smooth;
                tc.fade_out_curve = FadeCurve::Smooth;
                tc.clamp_fades();
            }
            q.clips.push_back(std::move(tc));
            q.resolve_overlaps({new_id});
        });
        const auto* c = active.project().find_clip(new_id);
        const nlohmann::json added_obj = {
            {"id", c->id},
            {"track", active.project().track_name(c->track_id)},
            {"start", round3(c->start)},
            {"end", round3(c->end())}
        };
        return json_content({{"clip_id", c->id}, {"clip_ids", nlohmann::json::array({c->id})}, {"added", added_obj}, {"clips", nlohmann::json::array({added_obj})}});
    }

    // ---- 13. add_solid ----
    if (name == "add_solid") {
        const RGBA color = parse_hex_color(args.value("color", nlohmann::json("#000000"))).value_or(RGBA::black());
        const double start = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(0.0)));
        const double dur = p.snap_frame(std::max(1.0 / std::max(1.0, p.fps), opt_num(args, "duration").value_or(3.0)));
        std::string explicit_track;
        if (args.contains("track") && args["track"].is_string()) {
            explicit_track = resolve_track_id(args["track"].get<std::string>(), p, TrackKind::Video);
        }
        std::string new_id = generate_uuid();
        mutate([&](Project& q) {
            std::string tid = explicit_track;
            if (tid.empty()) {
                if (auto f = q.free_track(TrackKind::Video, start, dur, false)) {
                    tid = *f;
                } else {
                    Track nt = Track::make(TrackKind::Video);
                    tid = nt.id;
                    q.video_tracks.push_back(std::move(nt));
                }
            }
            Clip sc;
            sc.id = new_id;
            sc.track_id = tid;
            sc.kind = ClipKind::Solid;
            sc.start = start;
            sc.duration = dur;
            sc.color = color;
            q.clips.push_back(std::move(sc));
            q.resolve_overlaps({new_id});
        });
        auto solid_clips = clips_json_by_ids({new_id});
        if (args.value("envelope", false)) return json_content({{"clip_id", new_id}, {"clip_ids", nlohmann::json::array({new_id})}, {"clips", std::move(solid_clips)}});
        return json_content(std::move(solid_clips));
    }

    // ---- 14. set_solid_color ----
    if (name == "set_solid_color") {
        const auto& c = find_clip_arg(args, p);
        if (c.kind != ClipKind::Solid) throw ToolError("That clip isn't a solid.");
        auto col = parse_hex_color(args.value("color", nlohmann::json()));
        if (!col.has_value()) throw ToolError("color is needed, like #000000.");
        const std::string cid = c.id;
        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) cm->color = *col;
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 15. move_clip ----
    if (name == "move_clip") {
        const auto& c = find_clip_arg(args, p);
        const double new_start = p.snap_frame(std::max(0.0, req_num(args, "start")));
        const double delta = new_start - c.start;
        std::string target_track;
        if (args.contains("track") && args["track"].is_string()) {
            target_track = resolve_track_id(args["track"].get<std::string>(), p, clip_track_kind(c.kind));
        }
        const std::string cid = c.id;
        const auto ids = p.unlocked_ids(p.linked_ids({cid}));
        mutate([&](Project& q) {
            for (auto& clip : q.clips) {
                if (!ids.count(clip.id)) continue;
                clip.start = q.snap_frame(std::max(0.0, clip.start + delta));
                if (clip.id == cid && !target_track.empty()) clip.track_id = target_track;
            }
            q.resolve_overlaps(ids);
        });
        return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
    }

    // ---- 16. trim_clip ----
    if (name == "trim_clip") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        const auto ids = p.unlocked_ids(p.linked_ids({cid}));
        const auto start_opt = opt_num(args, "start");
        const auto end_opt = opt_num(args, "end");
        const bool ripple = args.value("ripple", false);
        if (ripple) {
            if (!start_opt.has_value() && !end_opt.has_value()) {
                throw ToolError("Give start and/or end for ripple trim.");
            }
            bool any_changed = false;
            if (start_opt.has_value()) {
                if (active.ripple_trim_head(cid, *start_opt)) any_changed = true;
            }
            if (end_opt.has_value()) {
                if (active.ripple_trim_tail(cid, *end_opt)) any_changed = true;
            }
            if (any_changed && !draft) meta.live_project_mutated = true;
            return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
        }

        double ns = c.start;
        double ne = c.end();
        if (start_opt) {
            const double earliest = c.plays_source() ? (c.start - c.source_start / std::max(0.05, c.speed)) : 0.0;
            ns = p.snap_frame(std::max(std::max(0.0, earliest), *start_opt));
        }
        if (end_opt) {
            double latest = 1e12;
            if (c.plays_source() && c.asset_id.has_value()) {
                if (const auto* a = p.find_asset(*c.asset_id)) {
                    latest = c.start + std::max(0.0, a->duration - c.source_start) / std::max(0.05, c.speed);
                }
            }
            ne = p.snap_frame(std::min(latest, *end_opt));
        }
        const double min_dur = p.is_frame_quantize() ? min_frame_duration(p.fps) : (1.0 / std::max(1.0, p.fps));
        if (ne - ns < min_dur - 1e-6) throw ToolError("That would leave the clip with no length.");
        mutate([&](Project& q) {
            for (auto& clip : q.clips) {
                if (!ids.count(clip.id)) continue;
                if (std::abs(ns - clip.start) > 1e-6) clip.trim_head_to(ns);
                if (std::abs(ne - clip.end()) > 1e-6) clip.trim_tail_to(ne);
            }
            q.resolve_overlaps(ids);
        });
        return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
    }

    // ---- 17. split_clip ----
    if (name == "split_clip") {
        const auto& c = find_clip_arg(args, p);
        const double at = p.snap_frame(req_num(args, "at"));
        const double min_dur = p.is_frame_quantize() ? min_frame_duration(p.fps) : (0.5 / std::max(1.0, p.fps));
        if (at < c.start + min_dur - 1e-6 || at > c.end() - min_dur + 1e-6) {
            throw ToolError("Split time isn't inside the clip.");
        }
        const auto ids = p.unlocked_ids(p.linked_ids({c.id}));
        const auto created = active.split_at(at, ids);
        if (!created.empty() && !draft) meta.live_project_mutated = true;
        const std::string right_cid = created.empty() ? "" : created.front();
        return json_content({{"clip_id", right_cid}, {"clip_ids", created}, {"left", clips_json_by_ids({ids.begin(), ids.end()})}, {"right", clips_json_by_ids(created)}});
    }

    // ---- 88. merge_clips ----
    if (name == "merge_clips") {
        if (!args.contains("clip_ids") || !args["clip_ids"].is_array()) {
            throw ToolError("clip_ids array is required.");
        }
        std::vector<std::string> req_ids;
        std::set<std::string> seen_upper;
        for (const auto& cj : args["clip_ids"]) {
            if (!cj.is_string()) continue;
            const std::string raw = trim_str(cj.get<std::string>());
            if (raw.empty()) continue;
            if (seen_upper.insert(to_upper(raw)).second) req_ids.push_back(raw);
        }
        if (req_ids.size() < 2) {
            throw ToolError("At least 2 distinct clip_ids are required to merge.");
        }
        std::string err;
        bool linked_audio_merged = false;
        const std::string merged_id = active.merge_clips(req_ids, &err, &linked_audio_merged);
        if (merged_id.empty()) {
            throw ToolError(err.empty() ? "Failed to merge clips." : err);
        }
        if (!draft) meta.live_project_mutated = true;
        const Clip* merged = active.project().find_clip(merged_id);
        return json_content({
            {"ok", true},
            {"clip_id", merged_id},
            {"merged_count", req_ids.size()},
            {"duration", merged ? round3(merged->duration) : 0.0},
            {"linked_audio_merged", linked_audio_merged}
        });
    }

    // ---- 89. manage_timelines ----
    if (name == "manage_timelines") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "create" && action != "duplicate" &&
            action != "switch" && action != "rename" && action != "delete") {
            throw ToolError("action must be list, create, duplicate, switch, rename or delete.");
        }

        auto build_timelines_arr = [&](const Project& proj) {
            nlohmann::json arr = nlohmann::json::array();
            if (proj.timelines.has_value() && proj.timelines->size() >= 2) {
                const std::string aid = proj.active_timeline_id.value_or((*proj.timelines)[0].id);
                for (const auto& seq : *proj.timelines) {
                    arr.push_back({
                        {"id", seq.id},
                        {"name", seq.name},
                        {"width", seq.width},
                        {"height", seq.height},
                        {"fps", seq.fps},
                        {"clip_count", seq.clips.size()},
                        {"duration", round3(seq.duration())},
                        {"active", seq.id == aid}
                    });
                }
            } else {
                arr.push_back({
                    {"id", proj.active_timeline_id.value_or("default")},
                    {"name", "Timeline 1"},
                    {"width", proj.width},
                    {"height", proj.height},
                    {"fps", proj.fps},
                    {"clip_count", proj.clips.size()},
                    {"duration", round3(proj.duration())},
                    {"active", true}
                });
            }
            return arr;
        };

        auto resolve_tl_id = [&](const Project& proj, const std::string& raw) -> std::string {
            const std::string tr = trim_str(raw);
            if (tr.empty() || !proj.timelines.has_value()) return "";
            const std::string up = to_upper(tr);
            for (const auto& seq : *proj.timelines) {
                if (to_upper(seq.id) == up || seq.name == tr) return seq.id;
            }
            return "";
        };

        auto reset_playhead_after_switch = [&]() {
            if (draft) {
                draft->playhead = 0.0;
            } else {
                playhead_.store(0.0, std::memory_order_release);
                playing_.store(false, std::memory_order_release);
                ui_state_set_key("selected_clip_id", nullptr);
                meta.playback_changed = true;
                meta.playback_action = "seek";
                meta.playback_time = 0.0;
                meta.ui_changed = true;
                meta.ui_patch["selected_clip_id"] = nullptr;
            }
        };

        if (action == "list") {
            const nlohmann::json tls = build_timelines_arr(p);
            return json_content({
                {"ok", true},
                {"action", "list"},
                {"active_timeline_id", p.active_timeline_id.has_value() ? nlohmann::json(*p.active_timeline_id) : nlohmann::json(nullptr)},
                {"count", tls.size()},
                {"timelines", tls}
            });
        }

        if (action == "create" || action == "duplicate") {
            const bool is_dup = (action == "duplicate");
            const std::string req_name = args.contains("name") && args["name"].is_string()
                ? trim_str(args["name"].get<std::string>()) : "";
            std::optional<int> req_w;
            std::optional<int> req_h;
            if (args.contains("width") && args["width"].is_number_integer()) {
                const int w = args["width"].get<int>();
                if (w < 16 || w > 8192) throw ToolError("width must be 16..8192.");
                req_w = w;
            }
            if (args.contains("height") && args["height"].is_number_integer()) {
                const int h = args["height"].get<int>();
                if (h < 16 || h > 8192) throw ToolError("height must be 16..8192.");
                req_h = h;
            }
            std::optional<double> req_fps;
            if (auto f = opt_num(args, "fps")) req_fps = standard_fps(*f);
            const bool switch_to = args.value("switch_to", true);
            const std::string src_tl_raw = args.contains("timeline_id") && args["timeline_id"].is_string()
                ? trim_str(args["timeline_id"].get<std::string>()) : "";

            std::string created_id;
            mutate([&](Project& q) {
                std::string prev_active = q.active_timeline_id.value_or("");
                if (is_dup && !src_tl_raw.empty() && q.timelines.has_value() && q.timelines->size() >= 2) {
                    const std::string src_id = resolve_tl_id(q, src_tl_raw);
                    if (src_id.empty()) throw ToolError("Timeline not found: " + src_tl_raw);
                    if (src_id != prev_active) q.switch_timeline(src_id);
                }
                created_id = q.create_timeline(req_name, req_w, req_h, req_fps, is_dup, switch_to);
                if (!switch_to && !prev_active.empty() && q.active_timeline_id.value_or("") != prev_active) {
                    q.switch_timeline(prev_active);
                }
            });
            if (switch_to) reset_playhead_after_switch();
            const Project& cur = active.project();
            const nlohmann::json tls = build_timelines_arr(cur);
            return json_content({
                {"ok", true},
                {"action", action},
                {"timeline_id", created_id},
                {"active_timeline_id", cur.active_timeline_id.has_value() ? nlohmann::json(*cur.active_timeline_id) : nlohmann::json(nullptr)},
                {"count", tls.size()},
                {"timelines", tls}
            });
        }

        if (action == "switch") {
            const std::string raw_id = args.contains("timeline_id") && args["timeline_id"].is_string()
                ? trim_str(args["timeline_id"].get<std::string>()) : "";
            if (raw_id.empty()) throw ToolError("timeline_id is required for switch.");
            const std::string target_id = resolve_tl_id(p, raw_id);
            if (target_id.empty()) throw ToolError("Timeline not found: " + raw_id);
            mutate([&](Project& q) {
                if (!q.switch_timeline(target_id)) throw ToolError("Failed to switch timeline.");
            });
            reset_playhead_after_switch();
            const Project& cur = active.project();
            const nlohmann::json tls = build_timelines_arr(cur);
            return json_content({
                {"ok", true},
                {"action", "switch"},
                {"timeline_id", target_id},
                {"active_timeline_id", cur.active_timeline_id.has_value() ? nlohmann::json(*cur.active_timeline_id) : nlohmann::json(nullptr)},
                {"width", cur.width},
                {"height", cur.height},
                {"fps", cur.fps},
                {"timelines", tls}
            });
        }

        if (action == "rename") {
            const std::string new_name = args.contains("name") && args["name"].is_string()
                ? trim_str(args["name"].get<std::string>()) : "";
            if (new_name.empty()) throw ToolError("name is required for rename.");
            const std::string raw_id = args.contains("timeline_id") && args["timeline_id"].is_string()
                ? trim_str(args["timeline_id"].get<std::string>()) : p.active_timeline_id.value_or("");
            const std::string target_id = resolve_tl_id(p, raw_id);
            if (target_id.empty()) throw ToolError("Timeline not found (or only default single timeline exists).");
            mutate([&](Project& q) {
                if (!q.rename_timeline(target_id, new_name)) throw ToolError("Failed to rename timeline.");
            });
            const Project& cur = active.project();
            const nlohmann::json tls = build_timelines_arr(cur);
            return json_content({
                {"ok", true},
                {"action", "rename"},
                {"timeline_id", target_id},
                {"name", new_name},
                {"timelines", tls}
            });
        }

        // action == "delete"
        const std::string raw_id = args.contains("timeline_id") && args["timeline_id"].is_string()
            ? trim_str(args["timeline_id"].get<std::string>()) : "";
        if (raw_id.empty()) throw ToolError("timeline_id is required for delete.");
        const std::string target_id = resolve_tl_id(p, raw_id);
        if (target_id.empty()) throw ToolError("Timeline not found: " + raw_id);
        const bool was_active = (p.active_timeline_id.has_value() && *p.active_timeline_id == target_id);
        mutate([&](Project& q) {
            std::string err;
            if (!q.delete_timeline(target_id, &err)) {
                throw ToolError(err.empty() ? "Failed to delete timeline." : err);
            }
        });
        if (was_active) reset_playhead_after_switch();
        const Project& cur = active.project();
        const nlohmann::json tls = build_timelines_arr(cur);
        return json_content({
            {"ok", true},
            {"action", "delete"},
            {"deleted_timeline_id", target_id},
            {"active_timeline_id", cur.active_timeline_id.has_value() ? nlohmann::json(*cur.active_timeline_id) : nlohmann::json(nullptr)},
            {"count", tls.size()},
            {"timelines", tls}
        });
    }

    // ---- 18. delete_clips ----
    if (name == "delete_clips") {
        if (!args.contains("clip_ids") || !args["clip_ids"].is_array()) throw ToolError("clip_ids array is required.");
        std::set<std::string> seed;
        for (const auto& cj : args["clip_ids"]) {
            if (!cj.is_string()) continue;
            const std::string qu = to_upper(cj.get<std::string>());
            const Clip* found = nullptr;
            for (const auto& c : p.clips) if (to_upper(c.id) == qu) { found = &c; break; }
            if (!found) throw ToolError("No clip with id " + cj.get<std::string>() + ".");
            seed.insert(found->id);
        }
        const auto all = p.unlocked_ids(p.linked_ids(seed));
        if (all.empty()) throw ToolError("Nothing to delete (locked tracks?).");
        const bool ripple = args.value("ripple", false);
        if (active.remove_clips(all, ripple) && !draft) meta.live_project_mutated = true;
        return text_content("Deleted " + std::to_string(all.size()) + " clip" + (all.size() == 1 ? "." : "s."));
    }

    // ---- 19. set_speed ----
    if (name == "set_speed") {
        const auto& c = find_clip_arg(args, p);
        if (!c.plays_source()) throw ToolError("Only video and sound clips have a speed.");
        const double speed = std::clamp(req_num(args, "speed"), 0.05, 100.0);
        const std::optional<bool> preserve_pitch =
            (args.contains("preserve_pitch") && args["preserve_pitch"].is_boolean())
                ? std::optional<bool>(args["preserve_pitch"].get<bool>())
                : std::nullopt;
        const auto ids = p.unlocked_ids(p.linked_ids({c.id}));
        mutate([&](Project& q) {
            for (auto& clip : q.clips) {
                if (!ids.count(clip.id)) continue;
                const double old_end = clip.end();
                const double src_len = clip.source_length();
                clip.ramp.reset();
                clip.speed = speed;
                if (preserve_pitch.has_value()) clip.preserve_pitch = *preserve_pitch;
                clip.duration = std::max(1.0 / std::max(1.0, q.fps), src_len / speed);
                const double delta = clip.end() - old_end;
                for (auto& other : q.clips) {
                    if (!ids.count(other.id) && other.track_id == clip.track_id && other.start >= old_end - 1e-3) {
                        other.start = std::max(0.0, other.start + delta);
                    }
                }
            }
        });
        return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
    }

    // ---- 20. set_speed_ramp ----
    if (name == "set_speed_ramp") {
        const auto& c = find_clip_arg(args, p);
        if (!c.plays_source()) throw ToolError("Only video and sound clips have a speed.");
        const auto ids = p.unlocked_ids(p.linked_ids({c.id}));
        if (args.value("remove", false)) {
            mutate([&](Project& q) {
                for (auto& clip : q.clips) {
                    if (!ids.count(clip.id)) continue;
                    const double src_len = clip.source_length();
                    clip.ramp.reset();
                    clip.duration = std::max(1.0 / std::max(1.0, q.fps), src_len / std::max(0.05, clip.speed));
                }
            });
            return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
        }

        const bool has_curve_pts = (args.contains("curve_points") && args["curve_points"].is_array()) ||
                                   (args.contains("curvePoints") && args["curvePoints"].is_array());
        const bool has_preset = args.contains("preset") && args["preset"].is_string() && !trim_str(args["preset"].get<std::string>()).empty();
        const double s0 = c.source_start;
        const double L = std::max(1e-6, c.source_length());
        const double s1 = s0 + L;

        if (has_preset || has_curve_pts) {
            SpeedRamp ramp;
            double nominal_speed = opt_num(args, "speed").value_or(c.speed);
            if (has_preset) {
                const std::string pname = trim_str(args["preset"].get<std::string>());
                auto pr = SpeedRamp::from_preset(pname, L);
                if (!pr.has_value()) {
                    throw ToolError("Unknown speed ramp preset '" + pname + "'. Valid: montage, hero, bullet, jump_cut, flash_in, flash_out.");
                }
                ramp = std::move(*pr);
                ramp.in_from = s0;
                ramp.in_to = s0;
                ramp.out_from = s0;
                ramp.out_to = s1;
            }
            if (has_curve_pts) {
                const auto& pts_j = args.contains("curve_points") ? args["curve_points"] : args["curvePoints"];
                std::vector<SpeedCurvePoint> pts;
                for (const auto& pj : pts_j) {
                    if (!pj.is_object()) continue;
                    SpeedCurvePoint pt;
                    if (pj.contains("time_norm") && pj["time_norm"].is_number()) pt.time_norm = pj["time_norm"].get<double>();
                    else if (pj.contains("t") && pj["t"].is_number()) pt.time_norm = pj["t"].get<double>();
                    else if (pj.contains("time") && pj["time"].is_number()) pt.time_norm = pj["time"].get<double>();
                    pt.time_norm = std::clamp(pt.time_norm, 0.0, 1.0);
                    pt.speed = SpeedRamp::safe_speed(pj.value("speed", 1.0));
                    pt.smooth = pj.value("smooth", true);
                    pts.push_back(pt);
                }
                if (pts.size() < 2) {
                    throw ToolError("curve_points requires at least 2 control points.");
                }
                std::stable_sort(pts.begin(), pts.end(), [](const SpeedCurvePoint& a, const SpeedCurvePoint& b) {
                    return a.time_norm < b.time_norm;
                });
                ramp.in_from = s0;
                ramp.in_to = s0;
                ramp.out_from = s0;
                ramp.out_to = s1;
                ramp.start_speed = pts.front().speed;
                ramp.end_speed = pts.back().speed;
                ramp.curve_points = std::move(pts);
                if (!has_preset) ramp.preset.reset();
            }

            mutate([&](Project& q) {
                for (auto& clip : q.clips) {
                    if (!ids.count(clip.id)) continue;
                    const double old_end = clip.end();
                    const double src_end = clip.source_start + clip.source_length();
                    SpeedRamp cr = ramp;
                    cr.in_from = clip.source_start;
                    cr.in_to = clip.source_start;
                    cr.out_from = clip.source_start;
                    cr.out_to = std::max(clip.source_start + 1e-3, src_end);
                    clip.speed = std::clamp(nominal_speed, 0.05, 100.0);
                    clip.ramp = cr;
                    clip.duration = std::max(1.0 / std::max(1.0, q.fps), cr.span(clip.source_start, src_end, clip.speed));
                    const double delta = clip.end() - old_end;
                    for (auto& other : q.clips) {
                        if (!ids.count(other.id) && other.track_id == clip.track_id && other.start >= old_end - 1e-3) {
                            other.start = std::max(0.0, other.start + delta);
                        }
                    }
                }
            });
            return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
        }

        auto speed_opt = opt_num(args, "speed");
        if (!speed_opt.has_value()) throw ToolError("speed, preset, curve_points or remove: true is needed.");
        const double speed = std::clamp(*speed_opt, 0.05, 100.0);
        const double ease = std::max(0.04, opt_num(args, "ease").value_or(0.4));
        const double around = std::clamp(opt_num(args, "around").value_or(1.0), 0.05, 100.0);
        auto from_v = opt_num(args, "from");
        auto to_v = opt_num(args, "to");
        if (!from_v.has_value() && !to_v.has_value()) {
            throw ToolError("Give from and/or to (seconds in the file); for constant speed use set_speed.");
        }
        const double in_to = from_v.has_value() ? std::clamp(*from_v, s0, s1) : s0;
        const double in_from = from_v.has_value() ? std::max(s0, in_to - ease) : s0;
        const double out_from = to_v.has_value() ? std::clamp(*to_v, in_to, s1) : s1;
        const double out_to = to_v.has_value() ? std::min(s1, out_from + ease) : s1;
        SpeedRamp ramp{in_from, in_to, out_from, out_to, around, around};

        mutate([&](Project& q) {
            for (auto& clip : q.clips) {
                if (!ids.count(clip.id)) continue;
                const double old_end = clip.end();
                const double src_end = clip.source_start + clip.source_length();
                clip.speed = speed;
                clip.ramp = ramp;
                clip.duration = std::max(1.0 / std::max(1.0, q.fps), ramp.span(clip.source_start, src_end, speed));
                const double delta = clip.end() - old_end;
                for (auto& other : q.clips) {
                    if (!ids.count(other.id) && other.track_id == clip.track_id && other.start >= old_end - 1e-3) {
                        other.start = std::max(0.0, other.start + delta);
                    }
                }
            }
        });
        return json_content(clips_json_by_ids({ids.begin(), ids.end()}));
    }

    // ---- 25. add_track ----
    if (name == "add_track") {
        const bool is_audio = (args.value("kind", "video") == "audio");
        const TrackKind tk = is_audio ? TrackKind::Audio : TrackKind::Video;
        mutate([&](Project& q) {
            if (tk == TrackKind::Video) q.video_tracks.push_back(Track::make(TrackKind::Video));
            else q.audio_tracks.push_back(Track::make(TrackKind::Audio));
        });
        const size_t cnt = is_audio ? active.project().audio_tracks.size() : active.project().video_tracks.size();
        return text_content(std::string("Added ") + (is_audio ? "A" : "V") + std::to_string(cnt) + ".");
    }

    // ---- 26. set_track ----
    if (name == "set_track") {
        const std::string tn = to_upper(trim_str(args.value("track", "")));
        if (tn.size() < 2 || (tn[0] != 'V' && tn[0] != 'A')) throw ToolError("track is needed (V1, A1...).");
        const bool is_v = (tn[0] == 'V');
        int idx = 0;
        try { idx = std::stoi(tn.substr(1)); } catch (...) { idx = 0; }
        const size_t cnt = is_v ? p.video_tracks.size() : p.audio_tracks.size();
        if (idx < 1 || idx > static_cast<int>(cnt)) throw ToolError("There's no " + tn + ".");

        const bool has_any = args.contains("hidden") || args.contains("muted") || args.contains("solo")
                          || args.contains("locked") || args.contains("gain_db")
                          || args.contains("duck_under") || args.contains("duck_db");
        if (!has_any) throw ToolError("Give hidden, muted, solo, locked, gain_db, duck_under or duck_db.");

        // Pre-validate duck_under target if provided.
        std::optional<std::optional<std::string>> next_duck_under;
        if (args.contains("duck_under")) {
            if (is_v) throw ToolError("duck_under only applies to audio tracks.");
            if (args["duck_under"].is_null()) {
                next_duck_under = std::optional<std::string>{std::nullopt};
            } else if (args["duck_under"].is_string()) {
                const std::string du = to_upper(trim_str(args["duck_under"].get<std::string>()));
                if (du.empty() || du == "NONE" || du == "OFF") {
                    next_duck_under = std::optional<std::string>{std::nullopt};
                } else {
                    if (du.size() < 2 || du[0] != 'A') throw ToolError("duck_under must be an audio track name like A1, or \"none\".");
                    int didx = 0;
                    try { didx = std::stoi(du.substr(1)); } catch (...) { didx = 0; }
                    if (didx < 1 || didx > static_cast<int>(p.audio_tracks.size())) throw ToolError("There's no " + du + ".");
                    if (didx == idx) throw ToolError("A track cannot duck under itself.");
                    next_duck_under = std::optional<std::string>{p.audio_tracks[static_cast<size_t>(didx - 1)].id};
                }
            }
        }

        mutate([&](Project& q) {
            Track& tr = is_v ? q.video_tracks[static_cast<size_t>(idx - 1)] : q.audio_tracks[static_cast<size_t>(idx - 1)];
            if (args.contains("hidden") && args["hidden"].is_boolean()) tr.hidden = args["hidden"].get<bool>();
            if (args.contains("muted") && args["muted"].is_boolean()) tr.muted = args["muted"].get<bool>();
            if (args.contains("solo") && args["solo"].is_boolean()) tr.solo = args["solo"].get<bool>();
            if (args.contains("locked") && args["locked"].is_boolean()) tr.locked = args["locked"].get<bool>();
            if (auto g = opt_num(args, "gain_db")) tr.gain_db = std::clamp(*g, -60.0, 12.0);
            if (next_duck_under.has_value()) tr.duck_under = *next_duck_under;
            if (auto ddb = opt_num(args, "duck_db")) tr.duck_db = std::clamp(*ddb, -40.0, 0.0);
        });
        const Project& cur = active.project();
        const Track& tr = is_v ? cur.video_tracks[static_cast<size_t>(idx - 1)]
                               : cur.audio_tracks[static_cast<size_t>(idx - 1)];
        nlohmann::json out = {
            {"track", tn}, {"hidden", tr.hidden}, {"muted", tr.muted},
            {"solo", tr.solo}, {"locked", tr.locked}, {"gain_db", round3(tr.gain_db)}
        };
        if (!is_v && tr.duck_under.has_value()) {
            out["duck_under"] = cur.track_name(*tr.duck_under);
            out["duck_db"] = round3(tr.duck_db);
        }
        return json_content(out);
    }

    // ---- 27. set_sequence ----
    if (name == "set_sequence") {
        std::optional<std::pair<int, int>> sz;
        if (args.contains("width") && args.contains("height") && args["width"].is_number() && args["height"].is_number()) {
            const int w = args["width"].get<int>();
            const int h = args["height"].get<int>();
            if (w < 16 || h < 16 || w > 8192 || h > 8192) throw ToolError("Width and height are 16..8192.");
            sz = {w, h};
        }
        auto fps = opt_num(args, "fps");
        std::optional<bool> hdr;
        if (args.contains("hdr") && args["hdr"].is_boolean()) hdr = args["hdr"].get<bool>();
        std::optional<bool> fq;
        if (args.contains("frame_quantize") && args["frame_quantize"].is_boolean()) fq = args["frame_quantize"].get<bool>();
        std::optional<bool> mag;
        if (args.contains("magnetic_timeline") && args["magnetic_timeline"].is_boolean()) mag = args["magnetic_timeline"].get<bool>();
        std::optional<bool> lnk;
        if (args.contains("linkage") && args["linkage"].is_boolean()) lnk = args["linkage"].get<bool>();
        mutate([&](Project& q) {
            if (sz) { q.width = sz->first; q.height = sz->second; q.settings_locked = true; }
            if (fps) { q.fps = standard_fps(*fps); q.settings_locked = true; }
            if (hdr) { q.hdr = *hdr ? std::optional<bool>(true) : std::nullopt; q.settings_locked = true; }
            if (fq) q.frame_quantize = *fq ? std::nullopt : std::optional<bool>(false);
            if (mag) q.magnetic_timeline = *mag ? std::optional<bool>(true) : std::nullopt;
            if (lnk) q.linkage = *lnk ? std::nullopt : std::optional<bool>(false);
        });
        const Project& cur = active.project();
        return json_content({
            {"width", cur.width}, {"height", cur.height}, {"fps", cur.fps}, {"hdr", cur.hdr.value_or(false)},
            {"frame_quantize", cur.is_frame_quantize()},
            {"magnetic_timeline", cur.is_magnetic_timeline()},
            {"linkage", cur.is_linkage()}
        });
    }

    // ---- 35. set_marker ----
    if (name == "set_marker") {
        static const std::set<std::string> kTints = {"white", "yellow", "green", "blue", "purple", "red"};
        std::optional<std::string> tint;
        if (args.contains("color") && args["color"].is_string()) {
            const std::string raw_col = trim_str(args["color"].get<std::string>());
            const std::string low_col = to_lower(raw_col);
            if (kTints.count(low_col)) {
                tint = low_col;
            } else if (!raw_col.empty() && raw_col[0] == '#') {
                const std::string hex = raw_col.substr(1);
                auto is_hex = [](const std::string& s) {
                    return std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isxdigit(c) != 0; });
                };
                if (hex.size() == 3 && is_hex(hex)) {
                    std::string norm = "#";
                    for (char ch : hex) {
                        const char u = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
                        norm.push_back(u);
                        norm.push_back(u);
                    }
                    tint = std::move(norm);
                } else if (hex.size() == 6 && is_hex(hex)) {
                    tint = "#" + to_upper(hex);
                } else {
                    throw ToolError("color is white, yellow, green, blue, purple, red, or a #RGB / #RRGGBB hex color.");
                }
            } else {
                throw ToolError("color is white, yellow, green, blue, purple, red, or a #RGB / #RRGGBB hex color.");
            }
        }
        auto t_opt = opt_num(args, "time");
        std::optional<std::string> label;
        if (args.contains("name") && args["name"].is_string()) label = args["name"].get<std::string>();

        std::string mid;
        if (args.contains("marker_id") && args["marker_id"].is_string()) {
            const std::string qu = to_upper(args["marker_id"].get<std::string>());
            bool exists = false;
            if (p.markers.has_value()) {
                for (const auto& m : *p.markers) if (to_upper(m.id) == qu) { mid = m.id; exists = true; break; }
            }
            if (!exists) throw ToolError("No marker " + args["marker_id"].get<std::string>() + ".");
            mutate([&](Project& q) {
                if (!q.markers.has_value()) return;
                for (auto& m : *q.markers) {
                    if (m.id == mid) {
                        if (t_opt) m.time = q.snap_frame(std::max(0.0, *t_opt));
                        if (label) m.name = *label;
                        if (tint) m.tint = *tint;
                    }
                }
            });
        } else {
            if (!t_opt.has_value()) throw ToolError("time is needed for a new marker.");
            mid = generate_uuid();
            const size_t next_idx = (p.markers.has_value() ? p.markers->size() : 0) + 1;
            Marker m;
            m.id = mid;
            m.time = p.snap_frame(std::max(0.0, *t_opt));
            m.name = label.value_or("Marker " + std::to_string(next_idx));
            m.tint = tint.value_or("yellow");
            mutate([&](Project& q) {
                if (!q.markers.has_value()) q.markers = std::vector<Marker>{};
                q.markers->push_back(m);
            });
        }
        for (const auto& m : active.project().markers.value_or(std::vector<Marker>{})) {
            if (m.id == mid) {
                return json_content({{"id", m.id}, {"time", round3(m.time)}, {"name", m.name}, {"color", m.tint}});
            }
        }
        throw ToolError("The marker didn't stick.");
    }

    // ---- 36. delete_markers ----
    if (name == "delete_markers") {
        const bool delete_all = args.value("all", false);
        std::set<std::string> ids;
        if (delete_all) {
            if (p.markers.has_value()) for (const auto& m : *p.markers) ids.insert(m.id);
            if (ids.empty()) return text_content("0 markers left.");
        } else if (args.contains("marker_ids") && args["marker_ids"].is_array()) {
            for (const auto& x : args["marker_ids"]) if (x.is_string()) ids.insert(to_upper(x.get<std::string>()));
        }
        if (ids.empty()) throw ToolError("Give marker_ids, or all: true.");
        mutate([&](Project& q) {
            if (!q.markers.has_value()) return;
            auto& ms = *q.markers;
            ms.erase(std::remove_if(ms.begin(), ms.end(), [&](const Marker& m) {
                return ids.count(m.id) || ids.count(to_upper(m.id));
            }), ms.end());
            if (ms.empty()) q.markers.reset();
        });
        const size_t left = active.project().markers.has_value() ? active.project().markers->size() : 0;
        return text_content(std::to_string(left) + " marker" + (left == 1 ? "" : "s") + " left.");
    }

    // ---- 37. set_in_out ----
    if (name == "set_in_out") {
        if (args.value("clear", false)) {
            mutate([](Project& q) { q.in_point.reset(); q.out_point.reset(); });
            return text_content("No in/out range.");
        }
        auto in_v = opt_num(args, "in");
        auto out_v = opt_num(args, "out");
        if (!in_v && !out_v) throw ToolError("Give in and/or out, or clear: true.");
        if (in_v && out_v && *out_v <= *in_v) throw ToolError("out has to be after in.");
        mutate([&](Project& q) {
            if (in_v) {
                q.in_point = q.snap_frame(std::max(0.0, *in_v));
                if (q.out_point.has_value() && *q.out_point <= *q.in_point) q.out_point.reset();
            }
            if (out_v) {
                q.out_point = q.snap_frame(std::max(0.0, *out_v));
                if (q.in_point.has_value() && *q.in_point >= *q.out_point) q.in_point.reset();
            }
        });
        const auto& cur = active.project();
        return json_content({
            {"in", cur.in_point.has_value() ? nlohmann::json(round3(*cur.in_point)) : nlohmann::json(nullptr)},
            {"out", cur.out_point.has_value() ? nlohmann::json(round3(*cur.out_point)) : nlohmann::json(nullptr)}
        });
    }

    // ---- 41. freeze_frame ----
    if (name == "freeze_frame") {
        const auto& c = find_clip_arg(args, p);
        if (c.kind != ClipKind::Video || c.is_freeze()) throw ToolError("Freeze frames are made from a video clip.");
        const double t = p.snap_frame(opt_num(args, "at").value_or(c.start + c.duration * 0.5));
        if (t <= c.start || t >= c.end()) throw ToolError("at has to be inside the clip.");
        const double hold = std::max(1.0 / std::max(1.0, p.fps), opt_num(args, "seconds").value_or(2.0));
        double src_t = c.source_time_at(t);
        if (c.is_reversed() && c.asset_id.has_value()) {
            if (const auto* a = p.find_asset(*c.asset_id)) src_t = std::max(0.0, a->duration - src_t - 0.001);
        }
        const std::string cid = c.id;
        const std::string freeze_id = generate_uuid();
        mutate([&](Project& q) {
            const auto group = q.linked_ids({cid});
            std::set<std::string> tracks;
            std::vector<Clip> right_pieces;
            std::unordered_map<std::string, std::string> new_links;
            for (auto& clip : q.clips) {
                if (!group.count(clip.id)) continue;
                tracks.insert(clip.track_id);
                if (t > clip.start + 1e-4 && t < clip.end() - 1e-4) {
                    Clip r = clip;
                    r.id = generate_uuid();
                    if (clip.link_id.has_value()) {
                        auto& nl = new_links[*clip.link_id];
                        if (nl.empty()) nl = generate_uuid();
                        r.link_id = nl;
                    }
                    r.trim_head_to(t);
                    r.transition_in.reset();
                    clip.trim_tail_to(t);
                    right_pieces.push_back(std::move(r));
                }
            }
            for (auto& r : right_pieces) q.clips.push_back(std::move(r));

            std::set<std::string> shifting;
            for (const auto& clip : q.clips) {
                if (tracks.count(clip.track_id) && clip.start >= t - 1e-5) shifting.insert(clip.id);
            }
            shifting = q.unlocked_ids(q.linked_ids(shifting));
            for (auto& clip : q.clips) {
                if (shifting.count(clip.id)) clip.start += hold;
            }
            const auto* orig = q.find_clip(cid);
            Clip f;
            f.id = freeze_id;
            f.track_id = orig ? orig->track_id : q.video_tracks[0].id;
            f.kind = ClipKind::Video;
            f.asset_id = orig ? orig->asset_id : std::nullopt;
            f.start = t;
            f.duration = hold;
            f.source_start = src_t;
            f.freeze = true;
            if (orig) {
                f.grade = orig->grade;
                if (orig->transform.has_value()) {
                    ClipTransform static_tf = *orig->transform;
                    static_tf.zoom.reset();
                    static_tf.x_move.reset();
                    static_tf.y_move.reset();
                    if (!static_tf.is_identity()) f.transform = std::move(static_tf);
                }
                f.mask = orig->mask;
                f.hue_saturation = orig->hue_saturation;
                f.levels = orig->levels;
                f.drop_shadow = orig->drop_shadow;
                f.green_screen = orig->green_screen;
                f.portrait_matte = orig->portrait_matte;
                f.fx_stack = orig->fx_stack;
                f.flex_crop = orig->flex_crop;
                f.background_fill = orig->background_fill;
                f.ffmpeg_vf = orig->ffmpeg_vf;
            }
            q.clips.push_back(std::move(f));
            shifting.insert(freeze_id);
            q.resolve_overlaps(shifting);
        });
        return json_content(clips_json_by_ids({freeze_id}));
    }

    // ---- 42. reverse_clip ----
    if (name == "reverse_clip") {
        const auto& c = find_clip_arg(args, p);
        if (!c.plays_source()) throw ToolError("Only video and sound from a file can be reversed.");
        const auto group = p.unlocked_ids(p.linked_ids({c.id}));
        const bool backwards = !c.is_reversed();
        mutate([&](Project& q) {
            for (auto& clip : q.clips) {
                if (!group.count(clip.id) || !clip.plays_source() || !clip.asset_id.has_value()) continue;
                if (const auto* a = q.find_asset(*clip.asset_id)) {
                    clip.source_start = std::max(0.0, a->duration - (clip.source_start + clip.source_length()));
                    if (clip.ramp.has_value()) clip.ramp = clip.ramp->mirrored(a->duration);
                    if (backwards) clip.reversed = true; else clip.reversed.reset();
                }
            }
        });
        return json_content(clips_json_by_ids({group.begin(), group.end()}));
    }

    // ---- 43. detach_audio ----
    if (name == "detach_audio") {
        const auto& c = find_clip_arg(args, p);
        if (!c.link_id.has_value()) throw ToolError("That clip isn't linked to anything.");
        const auto group = p.linked_ids({c.id});
        mutate([&](Project& q) {
            for (auto& clip : q.clips) if (group.count(clip.id)) clip.link_id.reset();
        });
        return json_content(clips_json_by_ids({group.begin(), group.end()}));
    }

    // ---- 44. duplicate_clip ----
    if (name == "duplicate_clip") {
        const auto& c = find_clip_arg(args, p);
        const auto group = p.linked_ids({c.id});
        double t0 = c.start;
        double tend = c.end();
        for (const auto& clip : p.clips) {
            if (group.count(clip.id)) {
                t0 = std::min(t0, clip.start);
                tend = std::max(tend, clip.end());
            }
        }
        const double at = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(tend)));
        std::vector<std::string> copy_ids;
        mutate([&](Project& q) {
            std::unordered_map<std::string, std::string> new_links;
            std::vector<Clip> copies;
            std::set<std::string> keeping;
            for (const auto& orig : q.clips) {
                if (!group.count(orig.id)) continue;
                Clip n = orig;
                n.id = generate_uuid();
                if (n.link_id.has_value()) {
                    auto& nl = new_links[*n.link_id];
                    if (nl.empty()) nl = generate_uuid();
                    n.link_id = nl;
                }
                n.start = q.snap_frame(at + (orig.start - t0));
                copy_ids.push_back(n.id);
                keeping.insert(n.id);
                copies.push_back(std::move(n));
            }
            for (auto& cp : copies) q.clips.push_back(std::move(cp));
            q.resolve_overlaps(keeping);
        });
        return json_content(clips_json_by_ids(copy_ids));
    }

    // ---- 49. delete_track ----
    if (name == "delete_track") {
        const std::string tn = to_upper(trim_str(args.value("track", "")));
        if (tn.size() < 2 || (tn[0] != 'V' && tn[0] != 'A')) throw ToolError("track is needed (V2, A2...).");
        const bool is_v = (tn[0] == 'V');
        int idx = 0;
        try { idx = std::stoi(tn.substr(1)); } catch (...) { idx = 0; }
        const auto& list = is_v ? p.video_tracks : p.audio_tracks;
        if (idx < 1 || idx > static_cast<int>(list.size())) throw ToolError("There's no " + tn + ".");
        if (list.size() <= 1) throw ToolError("Cannot delete the last remaining " + std::string(is_v ? "video" : "audio") + " track.");
        const Track& target = list[static_cast<size_t>(idx - 1)];
        if (target.locked) throw ToolError(tn + " is locked.");

        const bool force = args.value("force", false);
        size_t clips_on_track = 0;
        for (const auto& c : p.clips) if (c.track_id == target.id) ++clips_on_track;
        if (clips_on_track > 0 && !force) {
            throw ToolError(tn + " still has " + std::to_string(clips_on_track) + " clip(s); pass force: true to delete them too.");
        }
        const std::string tid = target.id;
        mutate([&](Project& q) {
            q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                return c.track_id == tid;
            }), q.clips.end());
            if (is_v) {
                q.video_tracks.erase(q.video_tracks.begin() + (idx - 1));
            } else {
                q.audio_tracks.erase(q.audio_tracks.begin() + (idx - 1));
                for (auto& at : q.audio_tracks) {
                    if (at.duck_under.has_value() && *at.duck_under == tid) at.duck_under.reset();
                }
            }
        });
        return json_content({{"deleted_track", tn}, {"removed_clips", clips_on_track}});
    }

    // ---- 50. close_gaps ----
    if (name == "close_gaps") {
        bool any_closed = false;
        nlohmann::json affected = nlohmann::json::array();
        if (args.contains("track") && args["track"].is_string() && !trim_str(args["track"].get<std::string>()).empty()) {
            const std::string tn = to_upper(trim_str(args["track"].get<std::string>()));
            const TrackKind tk = (!tn.empty() && tn[0] == 'A') ? TrackKind::Audio : TrackKind::Video;
            const std::string tid = resolve_track_id(tn, p, tk);
            if (active.close_all_gaps(tid)) {
                any_closed = true;
                affected.push_back(tn);
            }
        } else {
            std::vector<std::pair<std::string, std::string>> to_close;
            for (size_t i = 0; i < p.video_tracks.size(); ++i) {
                if (!p.video_tracks[i].locked) to_close.emplace_back("V" + std::to_string(i + 1), p.video_tracks[i].id);
            }
            for (size_t i = 0; i < p.audio_tracks.size(); ++i) {
                if (!p.audio_tracks[i].locked) to_close.emplace_back("A" + std::to_string(i + 1), p.audio_tracks[i].id);
            }
            for (const auto& [label, tid] : to_close) {
                if (active.close_all_gaps(tid)) {
                    any_closed = true;
                    affected.push_back(label);
                }
            }
        }
        if (any_closed && !draft) meta.live_project_mutated = true;
        return json_content({
            {"closed_any", any_closed},
            {"tracks_compacted", affected},
            {"duration", round3(active.project().duration())}
        });
    }

    // ---- 61. copy_attributes ----
    if (name == "copy_attributes") {
        if (!args.contains("source_clip_id") || !args["source_clip_id"].is_string()) {
            throw ToolError("source_clip_id is required.");
        }
        if (!args.contains("target_clip_ids") || !args["target_clip_ids"].is_array() || args["target_clip_ids"].empty()) {
            throw ToolError("target_clip_ids array is required.");
        }

        const std::string src_q = to_upper(args["source_clip_id"].get<std::string>());
        const Clip* src_ptr = nullptr;
        for (const auto& c : p.clips) {
            if (to_upper(c.id) == src_q) { src_ptr = &c; break; }
        }
        if (!src_ptr) throw ToolError("No source clip with id " + args["source_clip_id"].get<std::string>() + ".");
        const Clip src = *src_ptr;

        std::set<std::string> attr_set;
        if (args.contains("attributes") && args["attributes"].is_array() && !args["attributes"].empty()) {
            for (const auto& a : args["attributes"]) {
                if (!a.is_string()) continue;
                const std::string v = to_lower(trim_str(a.get<std::string>()));
                if (v != "grade" && v != "effects" && v != "transform" && v != "audio") {
                    throw ToolError("attributes values must be grade, effects, transform or audio.");
                }
                attr_set.insert(v);
            }
        } else {
            attr_set = {"grade", "effects", "transform", "audio"};
        }

        std::vector<std::string> target_raw;
        for (const auto& t : args["target_clip_ids"]) {
            if (t.is_string()) target_raw.push_back(t.get<std::string>());
        }

        std::vector<std::string> updated_ids;
        std::vector<std::string> skipped_ids;
        mutate([&](Project& q) {
            std::set<std::string> seen;
            for (const auto& raw_tid : target_raw) {
                const std::string tqu = to_upper(raw_tid);
                Clip* dst = nullptr;
                for (auto& c : q.clips) {
                    if (to_upper(c.id) == tqu) { dst = &c; break; }
                }
                if (!dst || !seen.insert(dst->id).second) {
                    skipped_ids.push_back(raw_tid);
                    continue;
                }
                if (dst->id == src.id || q.is_track_locked(dst->track_id)) {
                    skipped_ids.push_back(dst->id);
                    continue;
                }

                bool applied_any = false;
                if (attr_set.count("grade") &&
                    (dst->kind == ClipKind::Video || dst->kind == ClipKind::Image) &&
                    (src.kind == ClipKind::Video || src.kind == ClipKind::Image)) {
                    dst->grade = src.grade;
                    applied_any = true;
                }
                if (attr_set.count("effects") && dst->is_transformable() && src.is_transformable()) {
                    dst->hue_saturation = src.hue_saturation;
                    dst->levels = src.levels;
                    dst->mask = src.mask;
                    dst->green_screen = src.green_screen;
                    dst->portrait_matte = src.portrait_matte;
                    dst->drop_shadow = src.drop_shadow;
                    dst->fx_stack = src.fx_stack;
                    applied_any = true;
                }
                if (attr_set.count("transform") && dst->is_transformable() && src.is_transformable()) {
                    dst->transform = src.transform;
                    dst->flex_crop = src.flex_crop;
                    dst->background_fill = src.background_fill;
                    applied_any = true;
                }
                if (attr_set.count("audio")) {
                    const bool dst_has_audio = (dst->kind == ClipKind::Audio || dst->kind == ClipKind::Video);
                    const bool src_has_audio = (src.kind == ClipKind::Audio || src.kind == ClipKind::Video);
                    if (dst_has_audio && src_has_audio) {
                        dst->gain_db = src.gain_db;
                        dst->fade_in = src.fade_in;
                        dst->fade_out = src.fade_out;
                        dst->fade_in_curve = src.fade_in_curve;
                        dst->fade_out_curve = src.fade_out_curve;
                        dst->voice_isolation = src.voice_isolation;
                        dst->clamp_fades();
                        applied_any = true;
                    }
                }
                if (applied_any) updated_ids.push_back(dst->id);
                else skipped_ids.push_back(dst->id);
            }
        });

        nlohmann::json attrs_j = nlohmann::json::array();
        for (const auto& a : attr_set) attrs_j.push_back(a);
        return json_content({
            {"source_clip_id", src.id},
            {"attributes", attrs_j},
            {"updated_ids", updated_ids},
            {"skipped_ids", skipped_ids},
            {"updated_count", updated_ids.size()}
        });
    }

    // ---- 70. quick_timeline_ops ----
    if (name == "quick_timeline_ops") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "even_out_audio" && action != "crop_project" && action != "reverse_copy" && action != "slip") {
            throw ToolError("action is even_out_audio, crop_project, reverse_copy or slip.");
        }

        if (action == "slip") {
            const auto& c = find_clip_arg(args, p);
            if (!c.plays_source()) throw ToolError("slip requires a video or audio clip referencing media.");
            const auto delta_opt = opt_num(args, "slip_delta")
                ? opt_num(args, "slip_delta")
                : (opt_num(args, "delta") ? opt_num(args, "delta") : opt_num(args, "delta_sec"));
            if (!delta_opt.has_value()) throw ToolError("slip_delta (seconds) is required for quick_timeline_ops(slip).");
            const std::string cid = c.id;
            const auto group = p.unlocked_ids(p.linked_ids({cid}));
            const double applied = active.slip_clip(cid, *delta_opt);
            if (std::abs(applied) > 1e-9 && !draft) meta.live_project_mutated = true;
            const Clip* updated = active.project().find_clip(cid);
            return json_content({
                {"action", "slip"},
                {"clip_id", cid},
                {"requested_delta", round3(*delta_opt)},
                {"applied_delta", round3(applied)},
                {"source_start", updated ? round3(updated->source_start) : round3(c.source_start)},
                {"clips", clips_json_by_ids({group.begin(), group.end()})}
            });
        }

        if (action == "even_out_audio") {
            const double target_lufs = std::clamp(opt_num(args, "target_lufs").value_or(-16.0), -40.0, -5.0);

            // Build lookup of linked audio clips per link_id so passing a video clip_id expands to its linked A-track clip.
            std::unordered_map<std::string, std::vector<const Clip*>> linked_audio_by_lid;
            for (const auto& c : p.clips) {
                if (c.kind == ClipKind::Audio && c.link_id.has_value() && !c.link_id->empty()) {
                    linked_audio_by_lid[*c.link_id].push_back(&c);
                }
            }

            std::vector<const Clip*> targets;
            std::unordered_set<std::string> seen_ids;
            auto add_audio_target = [&](const Clip& c) {
                if (p.is_track_locked(c.track_id)) return;
                if (c.kind == ClipKind::Video && c.link_id.has_value()) {
                    auto lit = linked_audio_by_lid.find(*c.link_id);
                    if (lit != linked_audio_by_lid.end() && !lit->second.empty()) {
                        for (const Clip* ac : lit->second) {
                            if (!p.is_track_locked(ac->track_id) && seen_ids.insert(ac->id).second) {
                                targets.push_back(ac);
                            }
                        }
                        return;
                    }
                }
                if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                    const MediaAsset* a = p.find_asset(*c.asset_id);
                    if (a && (a->kind == MediaKind::Audio || a->has_audio) && seen_ids.insert(c.id).second) {
                        targets.push_back(&c);
                    }
                }
            };

            if (args.contains("clip_ids") && args["clip_ids"].is_array() && !args["clip_ids"].empty()) {
                for (const auto& cid_j : args["clip_ids"]) {
                    if (!cid_j.is_string()) continue;
                    const std::string qu = to_upper(cid_j.get<std::string>());
                    for (const auto& c : p.clips) {
                        if (to_upper(c.id) == qu) {
                            add_audio_target(c);
                            break;
                        }
                    }
                }
            } else {
                for (const auto& c : p.clips) {
                    if (c.kind == ClipKind::Audio || c.kind == ClipKind::Video) {
                        add_audio_target(c);
                    }
                }
            }
            if (targets.empty()) {
                throw ToolError("No unlocked audio-bearing clips found to even out.");
            }

            // Decode each distinct asset once and measure per-clip BS.1770-4 loudness (with RMS fallback for very short clips).
            std::unordered_map<std::string, std::vector<float>> pcm_cache;
            struct GainAdj {
                std::string clip_id;
                double measured_lufs = 0.0;
                double old_gain_db = 0.0;
                double new_gain_db = 0.0;
                bool measured = false;
            };
            std::vector<GainAdj> plan;
            plan.reserve(targets.size());

            for (const Clip* c : targets) {
                const MediaAsset* a = p.find_asset(*c->asset_id);
                if (!a) continue;
                auto& pcm = pcm_cache[a->id];
                if (pcm.empty()) {
                    pcm = decode_audio_48k_stereo(a->playable_path.value_or(a->path), 600.0);
                }
                if (pcm.size() < 4) continue;
                const size_t total_frames = pcm.size() / 2;
                const size_t s0 = std::min(total_frames, static_cast<size_t>(std::max<long long>(0LL, std::llround(c->source_start * 48000.0))));
                const size_t want_frames = std::max<size_t>(1, static_cast<size_t>(std::max<long long>(1LL, std::llround(std::max(0.05, c->source_length()) * 48000.0))));
                const size_t s1 = std::min(total_frames, s0 + want_frames);
                if (s1 <= s0 + 16) continue;
                const size_t nframes = s1 - s0;

                // Measure with the clip's current gain applied so delta converges cleanly on repeated calls.
                const float cur_lin = static_cast<float>(std::pow(10.0, c->gain_db / 20.0));
                std::vector<float> seg(nframes * 2);
                double sq_sum = 0.0;
                for (size_t i = 0; i < nframes * 2; ++i) {
                    const float v = pcm[s0 * 2 + i] * cur_lin;
                    seg[i] = v;
                    sq_sum += static_cast<double>(v) * v;
                }
                const auto lu = measure_loudness_bs1770(seg.data(), nframes);
                double meas = 0.0;
                bool valid = false;
                if (lu.valid && std::isfinite(lu.lufs)) {
                    meas = lu.lufs;
                    valid = true;
                } else {
                    const double rms = std::sqrt(sq_sum / std::max<size_t>(1, nframes * 2));
                    if (rms > 1e-5) {
                        meas = -0.691 + 20.0 * std::log10(rms);
                        valid = true;
                    }
                }
                if (!valid) continue;
                const double delta = std::clamp(target_lufs - meas, -24.0, 24.0);
                const double next_gain = std::clamp(c->gain_db + delta, -60.0, 24.0);
                plan.push_back({c->id, meas, c->gain_db, next_gain, true});
            }

            if (plan.empty()) {
                throw ToolError("Could not measure audible loudness on the selected clips.");
            }

            mutate([&](Project& q) {
                for (const auto& adj : plan) {
                    for (auto& c : q.clips) {
                        if (c.id == adj.clip_id) {
                            c.gain_db = std::round(adj.new_gain_db * 100.0) / 100.0;
                            break;
                        }
                    }
                }
            });

            nlohmann::json adjs = nlohmann::json::array();
            for (const auto& adj : plan) {
                adjs.push_back({
                    {"clip_id", adj.clip_id},
                    {"measured_lufs", std::round(adj.measured_lufs * 100.0) / 100.0},
                    {"old_gain_db", std::round(adj.old_gain_db * 100.0) / 100.0},
                    {"new_gain_db", std::round(adj.new_gain_db * 100.0) / 100.0}
                });
            }
            return json_content({
                {"action", "even_out_audio"},
                {"target_lufs", std::round(target_lufs * 100.0) / 100.0},
                {"adjusted_count", plan.size()},
                {"adjustments", adjs}
            });
        }

        if (action == "crop_project") {
            const auto st_opt = opt_num(args, "start");
            const auto en_opt = opt_num(args, "end");
            const double st = st_opt.has_value() ? *st_opt : p.in_point.value_or(0.0);
            const double en = en_opt.has_value() ? *en_opt : p.out_point.value_or(p.duration());
            if (!st_opt.has_value() && !en_opt.has_value() && !p.in_point.has_value() && !p.out_point.has_value()) {
                throw ToolError("Provide start/end seconds or set project in_point/out_point first.");
            }
            if (st < 0.0 || en <= st + 0.05) {
                throw ToolError("crop_project requires 0 <= start and end > start + 0.05.");
            }
            mutate([&](Project& q) {
                q = q.cropped_to(st, en);
            });
            const Project& cur = active.project();
            const double new_dur = cur.duration();
            if (draft) {
                draft->playhead = std::clamp(draft->playhead, 0.0, new_dur);
            } else {
                playhead_.store(std::clamp(playhead_load(), 0.0, new_dur), std::memory_order_release);
            }
            return json_content({
                {"action", "crop_project"},
                {"range", nlohmann::json::array({round3(st), round3(en)})},
                {"duration", round3(new_dur)},
                {"clip_count", cur.clips.size()}
            });
        }

        // action == "reverse_copy"
        const Clip src = find_clip_arg(args, p);
        if (p.is_track_locked(src.track_id)) {
            throw ToolError("Source clip's track is locked.");
        }
        if (!src.plays_source() || !src.asset_id.has_value()) {
            throw ToolError("reverse_copy requires a video or audio clip referencing media.");
        }
        const MediaAsset* asset = p.find_asset(*src.asset_id);
        if (!asset || asset->duration <= 0.0) {
            throw ToolError("Referenced media asset not found or has zero duration.");
        }
        const double insert_at = std::max(0.0, opt_num(args, "insert_at").value_or(src.end()));

        Clip rev_main = src.reversed_from(asset->duration);
        rev_main.id = generate_uuid();
        rev_main.start = insert_at;
        rev_main.link_id.reset();

        std::optional<Clip> rev_partner;
        if (src.link_id.has_value() && !src.link_id->empty()) {
            for (const auto& other : p.clips) {
                if (other.id != src.id && other.link_id == src.link_id &&
                    !p.is_track_locked(other.track_id) && other.plays_source() && other.asset_id.has_value()) {
                    const MediaAsset* pa = p.find_asset(*other.asset_id);
                    if (pa && pa->duration > 0.0) {
                        Clip rp = other.reversed_from(pa->duration);
                        rp.id = generate_uuid();
                        rp.start = insert_at + (other.start - src.start);
                        if (rp.start < 0.0) rp.start = insert_at;
                        const std::string new_lid = generate_uuid();
                        rev_main.link_id = new_lid;
                        rp.link_id = new_lid;
                        rev_partner = std::move(rp);
                    }
                    break;
                }
            }
        }

        const std::string new_main_id = rev_main.id;
        const std::string new_partner_id = rev_partner.has_value() ? rev_partner->id : "";
        const bool is_rev = rev_main.is_reversed();
        const double rev_start = rev_main.start;
        const double rev_dur = rev_main.duration;

        mutate([&](Project& q) {
            std::set<std::string> keeping;
            keeping.insert(rev_main.id);
            q.clips.push_back(rev_main);
            if (rev_partner.has_value()) {
                keeping.insert(rev_partner->id);
                q.clips.push_back(*rev_partner);
            }
            q.resolve_overlaps(keeping);
        });

        nlohmann::json out = {
            {"action", "reverse_copy"},
            {"source_clip_id", src.id},
            {"new_clip_id", new_main_id},
            {"start", round3(rev_start)},
            {"duration", round3(rev_dur)},
            {"reversed", is_rev}
        };
        if (!new_partner_id.empty()) out["linked_clip_id"] = new_partner_id;
        return json_content(out);
    }

    return std::nullopt;
}

} // namespace directcut
