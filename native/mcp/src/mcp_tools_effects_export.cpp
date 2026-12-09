#include "mcp_internal.hpp"

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

std::optional<nlohmann::json> McpEngine::dispatch_effects_export_tools_locked(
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

    // ---- 3. list_looks ----
    if (name == "list_looks") {
        return json_content(ColorGrade::built_in_looks());
    }

    // ---- 10. get_frame ----
    if (name == "get_frame") {
        if (p.clips.empty()) throw ToolError("The timeline is empty.");
        const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_);
        const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        uint32_t out_w = 640;
        uint32_t out_h = 360;
        if (aspect >= 1.0) {
            out_w = 640;
            out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 / aspect)) / 2) * 2);
        } else {
            out_h = 640;
            out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 * aspect)) / 2) * 2);
        }
        const auto rgba = render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        const auto png = encode_rgba_to_png(rgba.data(), out_w, out_h);
        if (png.empty()) throw ToolError("Couldn't render a frame at " + std::to_string(round3(t)) + "s.");
        std::ostringstream oss;
        oss << "Frame at " << round3(t) << "s.";
        return nlohmann::json::array({
            {{"type", "image"}, {"data", base64_encode(png.data(), png.size())}, {"mimeType", "image/png"}},
            {{"type", "text"}, {"text", oss.str()}}
        });
    }

    // ---- 21. set_captions ----
    if (name == "set_captions") {
        const std::string cap_action = to_lower(trim_str(args.value("action", "")));
        if (cap_action == "list_presets") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& sp : list_caption_presets()) {
                arr.push_back({
                    {"id", sp.id},
                    {"label", sp.label},
                    {"font", sp.font_name},
                    {"bold", sp.bold},
                    {"text_color", rgba_to_hex(sp.text_color)},
                    {"highlight_color", rgba_to_hex(sp.highlight_color)},
                    {"outline", sp.outline},
                    {"outline_width", sp.outline_width},
                    {"pill_bg", sp.pill_bg},
                    {"pill_radius", sp.pill_radius},
                    {"default_motion", sp.default_motion}
                });
            }
            return json_content({{"action", "list_presets"}, {"count", arr.size()}, {"presets", arr}});
        }
        std::set<std::string> given;
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) {
                if (x.is_string()) {
                    const std::string u = to_upper(x.get<std::string>());
                    for (const auto& c : p.clips) if (to_upper(c.id) == u) given.insert(c.id);
                }
            }
        }
        if (args.value("remove", false)) {
            mutate([&](Project& q) {
                if (given.empty()) {
                    q.captions.reset();
                    for (auto& c : q.clips) c.captioned.reset();
                } else {
                    for (auto& c : q.clips) if (given.count(c.id)) c.captioned.reset();
                }
                if (args.value("clear_fixes", false)) q.caption_fixes.reset();
            });
        } else {
            mutate([&](Project& q) {
                if (!q.captions.has_value()) q.captions = CaptionTrack{};
                if (given.empty()) {
                    for (auto& c : q.clips) if (c.kind == ClipKind::Audio) c.captioned = true;
                } else {
                    for (auto& c : q.clips) if (given.count(c.id)) c.captioned = true;
                }
                if (auto sz = opt_num(args, "size")) q.captions->style.size = std::clamp(*sz, 28.0, 140.0);
                if (auto pos = opt_num(args, "position")) q.captions->style.y = std::clamp(*pos, 0.1, 0.95);
                if (args.contains("highlight") && args["highlight"].is_boolean()) q.captions->style.highlight = args["highlight"].get<bool>();
                if (args.contains("hidden") && args["hidden"].is_boolean()) q.captions->hidden = args["hidden"].get<bool>();
                auto parse_cap_color = [](const nlohmann::json& v) -> std::optional<RGBA> {
                    if (v.is_string()) return parse_hex_color(v);
                    if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
                        return RGBA{
                            std::clamp(v.value("r", 1.0), 0.0, 1.0),
                            std::clamp(v.value("g", 1.0), 0.0, 1.0),
                            std::clamp(v.value("b", 1.0), 0.0, 1.0),
                            std::clamp(v.value("a", 1.0), 0.0, 1.0)
                        };
                    }
                    return std::nullopt;
                };
                if (args.contains("text_color") || args.contains("textColor")) {
                    const auto& cv = args.contains("text_color") ? args["text_color"] : args["textColor"];
                    if (cv.is_null()) q.captions->style.text_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.text_color = *c;
                }
                if (args.contains("highlight_color") || args.contains("highlightColor")) {
                    const auto& cv = args.contains("highlight_color") ? args["highlight_color"] : args["highlightColor"];
                    if (cv.is_null()) q.captions->style.highlight_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.highlight_color = *c;
                }
                if (auto ow = opt_num(args, "outline_width")) {
                    const double w = std::clamp(*ow, 0.0, 40.0);
                    q.captions->style.outline_width = w;
                    if (!args.contains("outline")) q.captions->style.outline = (w > 0.05);
                } else if (auto ow2 = opt_num(args, "outlineWidth")) {
                    const double w = std::clamp(*ow2, 0.0, 40.0);
                    q.captions->style.outline_width = w;
                    if (!args.contains("outline")) q.captions->style.outline = (w > 0.05);
                }
                if (args.contains("outline")) {
                    if (args["outline"].is_boolean()) {
                        const bool on = args["outline"].get<bool>();
                        q.captions->style.outline = on;
                        if (!on) {
                            q.captions->style.outline_width = 0.0;
                        } else if (!q.captions->style.outline_width.has_value() || *q.captions->style.outline_width <= 0.05) {
                            q.captions->style.outline_width = 5.0;
                        }
                    } else if (args["outline"].is_number()) {
                        const double w = std::clamp(args["outline"].get<double>(), 0.0, 40.0);
                        q.captions->style.outline = (w > 0.05);
                        q.captions->style.outline_width = w;
                    }
                }
                if (args.contains("outline_color") || args.contains("outlineColor")) {
                    const auto& cv = args.contains("outline_color") ? args["outline_color"] : args["outlineColor"];
                    if (cv.is_null()) q.captions->style.outline_color.reset();
                    else if (auto c = parse_cap_color(cv)) q.captions->style.outline_color = *c;
                }
                if (args.contains("preset")) {
                    if (args["preset"].is_null()) {
                        q.captions->style.preset.reset();
                    } else if (args["preset"].is_string()) {
                        const std::string pv = to_lower(trim_str(args["preset"].get<std::string>()));
                        if (pv.empty() || pv == "none") {
                            q.captions->style.preset.reset();
                        } else if (!CaptionStyle::is_known_preset(pv)) {
                            throw ToolError("Unknown caption preset '" + pv + "'. Call set_captions(action:\"list_presets\") for all 18 presets.");
                        } else {
                            q.captions->style.preset = pv;
                        }
                    }
                }
                if (args.contains("motion")) {
                    if (args["motion"].is_null()) {
                        q.captions->style.motion.reset();
                    } else if (args["motion"].is_string()) {
                        const std::string mv = to_lower(trim_str(args["motion"].get<std::string>()));
                        if (mv != "none" && mv != "fade_up" && mv != "pop" && mv != "word_pop" && mv != "karaoke_pulse") {
                            throw ToolError("motion is none, fade_up, pop, word_pop or karaoke_pulse.");
                        }
                        if (mv == "none") q.captions->style.motion.reset();
                        else q.captions->style.motion = mv;
                    }
                }
                if (args.contains("anchor")) {
                    if (args["anchor"].is_null()) {
                        q.captions->style.anchor.reset();
                    } else if (args["anchor"].is_string()) {
                        const std::string av = to_lower(trim_str(args["anchor"].get<std::string>()));
                        static const std::set<std::string> kAnchors = {
                            "top_left", "top_center", "top_right",
                            "middle_left", "center", "middle_right",
                            "bottom_left", "bottom_center", "bottom_right"
                        };
                        if (!kAnchors.count(av)) {
                            throw ToolError("anchor is top_left, top_center, top_right, middle_left, center, middle_right, bottom_left, bottom_center or bottom_right.");
                        }
                        q.captions->style.anchor = av;
                    }
                }
                if (args.contains("pill_bg") || args.contains("pillBg")) {
                    const auto& pv = args.contains("pill_bg") ? args["pill_bg"] : args["pillBg"];
                    if (pv.is_null()) q.captions->style.pill_bg.reset();
                    else if (pv.is_boolean()) q.captions->style.pill_bg = pv.get<bool>();
                }
                if (args.contains("pill_color") || args.contains("pillColor")) {
                    const auto& pv = args.contains("pill_color") ? args["pill_color"] : args["pillColor"];
                    if (pv.is_null()) q.captions->style.pill_color.reset();
                    else if (auto c = parse_cap_color(pv)) q.captions->style.pill_color = *c;
                }
                if (auto pr = opt_num(args, "pill_radius")) {
                    q.captions->style.pill_radius = std::clamp(*pr, 0.0, 64.0);
                } else if (auto pr2 = opt_num(args, "pillRadius")) {
                    q.captions->style.pill_radius = std::clamp(*pr2, 0.0, 64.0);
                }
                if (args.contains("bilingual_enabled") || args.contains("bilingualEnabled")) {
                    const auto& bv = args.contains("bilingual_enabled") ? args["bilingual_enabled"] : args["bilingualEnabled"];
                    if (bv.is_null()) q.captions->style.bilingual_enabled.reset();
                    else if (bv.is_boolean()) q.captions->style.bilingual_enabled = bv.get<bool>();
                }
                if (args.value("clear_bilingual", false)) {
                    q.captions->style.bilingual_lines.reset();
                    q.captions->style.translation_fingerprint.reset();
                }
                if (args.contains("bilingual_lines") || args.contains("bilingualLines")) {
                    const auto& bl = args.contains("bilingual_lines") ? args["bilingual_lines"] : args["bilingualLines"];
                    if (bl.is_null()) {
                        q.captions->style.bilingual_lines.reset();
                    } else if (bl.is_object()) {
                        if (!q.captions->style.bilingual_lines.has_value()) {
                            q.captions->style.bilingual_lines = std::map<std::string, std::string>{};
                        }
                        for (auto it = bl.begin(); it != bl.end(); ++it) {
                            if (!it.value().is_string()) continue;
                            const std::string val = it.value().get<std::string>();
                            if (val.empty()) q.captions->style.bilingual_lines->erase(it.key());
                            else (*q.captions->style.bilingual_lines)[it.key()] = val;
                        }
                        if (q.captions->style.bilingual_lines->empty()) q.captions->style.bilingual_lines.reset();
                    }
                }
                if (args.contains("translation_fingerprint") || args.contains("translationFingerprint")) {
                    const auto& tf = args.contains("translation_fingerprint") ? args["translation_fingerprint"] : args["translationFingerprint"];
                    if (tf.is_null()) q.captions->style.translation_fingerprint.reset();
                    else if (tf.is_string()) {
                        const std::string s = trim_str(tf.get<std::string>());
                        if (s.empty()) q.captions->style.translation_fingerprint.reset();
                        else q.captions->style.translation_fingerprint = s;
                    }
                }

                auto apply_edit_arr = [&](const nlohmann::json& arr) {
                    for (const auto& ej : arr) {
                        if (!ej.is_object() || !ej.contains("text") || !ej["text"].is_string()) continue;
                        double at_sec = -1.0;
                        if (ej.contains("at") && ej["at"].is_number()) at_sec = ej["at"].get<double>();
                        else if (ej.contains("time") && ej["time"].is_number()) at_sec = ej["time"].get<double>();
                        if (at_sec < 0.0) continue;
                        const std::string txt = ej["text"].get<std::string>();
                        auto& ovs = q.captions->overrides;
                        if (txt.empty()) {
                            ovs.erase(std::remove_if(ovs.begin(), ovs.end(), [&](const CaptionOverride& o) {
                                return std::abs(o.time - at_sec) <= 0.05;
                            }), ovs.end());
                        } else {
                            bool updated = false;
                            for (auto& o : ovs) {
                                if (std::abs(o.time - at_sec) <= 0.05) {
                                    o.time = at_sec;
                                    o.text = txt;
                                    updated = true;
                                    break;
                                }
                            }
                            if (!updated) ovs.push_back({at_sec, txt});
                        }
                    }
                    std::sort(q.captions->overrides.begin(), q.captions->overrides.end(),
                              [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; });
                };
                if (args.contains("edit") && args["edit"].is_array()) apply_edit_arr(args["edit"]);
                if (args.contains("overrides") && args["overrides"].is_array()) apply_edit_arr(args["overrides"]);

                if (args.value("clear_fixes", false)) {
                    q.caption_fixes.reset();
                }
                if (args.contains("fixes") && args["fixes"].is_object()) {
                    if (!q.caption_fixes.has_value()) q.caption_fixes = std::map<std::string, std::string>{};
                    for (auto it = args["fixes"].begin(); it != args["fixes"].end(); ++it) {
                        if (!it.value().is_string()) continue;
                        const std::string val = it.value().get<std::string>();
                        if (val.empty()) {
                            q.caption_fixes->erase(it.key());
                        } else if (!it.key().empty()) {
                            (*q.caption_fixes)[it.key()] = val;
                        }
                    }
                    if (q.caption_fixes->empty()) q.caption_fixes.reset();
                }
                if (args.value("update_fingerprint", false)) {
                    q.captions->style.translation_fingerprint = compute_captions_source_fingerprint(q);
                }
            });
        }
        const Project& cur = active.project();
        nlohmann::json fixes_j = nlohmann::json::object();
        if (cur.caption_fixes.has_value()) {
            for (const auto& [fk, fv] : *cur.caption_fixes) fixes_j[fk] = fv;
        }
        if (!cur.captions.has_value()) return json_content({{"captions", nullptr}, {"fixes", fixes_j}});
        nlohmann::json cids = nlohmann::json::array();
        for (const auto& c : cur.clips) if (c.captioned.value_or(false)) cids.push_back(c.id);
        nlohmann::json ovs = nlohmann::json::array();
        for (const auto& ov : cur.captions->overrides) {
            ovs.push_back({{"at", round3(ov.time)}, {"text", ov.text}});
        }
        nlohmann::json cap_resp = {
            {"hidden", cur.captions->hidden},
            {"size", cur.captions->style.size},
            {"position", cur.captions->style.y},
            {"highlight", cur.captions->style.highlight},
            {"outline", cur.captions->style.outline},
            {"outline_width", cur.captions->style.outline ? round3(cur.captions->style.outline_width.value_or(5.0)) : 0.0},
            {"clip_ids", cids},
            {"overrides", ovs},
            {"fixes", fixes_j}
        };
        auto rgba_resp = [](const RGBA& c) {
            return nlohmann::json{{"r", round3(c.r)}, {"g", round3(c.g)}, {"b", round3(c.b)}, {"a", round3(c.a)}};
        };
        if (cur.captions->style.text_color.has_value())      cap_resp["text_color"] = rgba_resp(*cur.captions->style.text_color);
        if (cur.captions->style.highlight_color.has_value()) cap_resp["highlight_color"] = rgba_resp(*cur.captions->style.highlight_color);
        if (cur.captions->style.outline_color.has_value())   cap_resp["outline_color"] = rgba_resp(*cur.captions->style.outline_color);
        if (cur.captions->style.preset.has_value())          cap_resp["preset"] = *cur.captions->style.preset;
        if (cur.captions->style.motion.has_value())          cap_resp["motion"] = *cur.captions->style.motion;
        if (cur.captions->style.anchor.has_value())          cap_resp["anchor"] = *cur.captions->style.anchor;
        if (cur.captions->style.pill_bg.has_value())         cap_resp["pill_bg"] = *cur.captions->style.pill_bg;
        if (cur.captions->style.pill_color.has_value())      cap_resp["pill_color"] = rgba_resp(*cur.captions->style.pill_color);
        if (cur.captions->style.pill_radius.has_value())     cap_resp["pill_radius"] = round3(*cur.captions->style.pill_radius);
        if (cur.captions->style.bilingual_enabled.has_value()) cap_resp["bilingual_enabled"] = *cur.captions->style.bilingual_enabled;
        if (cur.captions->style.bilingual_lines.has_value()) {
            nlohmann::json bl = nlohmann::json::object();
            for (const auto& [bk, bv] : *cur.captions->style.bilingual_lines) bl[bk] = bv;
            cap_resp["bilingual_lines"] = std::move(bl);
        }
        if (cur.captions->style.translation_fingerprint.has_value()) {
            cap_resp["translation_fingerprint"] = *cur.captions->style.translation_fingerprint;
        }
        const std::string src_fp = compute_captions_source_fingerprint(cur);
        const bool stale = is_bilingual_translation_stale(cur);
        cap_resp["source_fingerprint"] = src_fp;
        cap_resp["translation_stale"] = stale;
        return json_content({{"captions", cap_resp}, {"fixes", fixes_j}, {"source_fingerprint", src_fp}, {"translation_stale", stale}});
    }

    // ---- 22. set_grade ----
    if (name == "set_grade") {
        std::vector<std::string> raw;
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) if (x.is_string()) raw.push_back(x.get<std::string>());
        } else if (args.contains("clip_id") && args["clip_id"].is_string()) {
            raw.push_back(args["clip_id"].get<std::string>());
        }
        if (raw.empty()) throw ToolError("Give clip_ids and at least one grade setting.");

        std::vector<std::string> targets;
        std::set<std::string> seen_targets;
        for (const auto& s : raw) {
            if (s == "*") {
                for (const auto& c : p.clips) {
                    if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) && !p.is_track_locked(c.track_id)) {
                        if (seen_targets.insert(c.id).second) targets.push_back(c.id);
                    }
                }
                continue;
            }
            const std::string qu = to_upper(s);
            const Clip* found = nullptr;
            for (const auto& c : p.clips) if (to_upper(c.id) == qu) { found = &c; break; }
            if (!found) throw ToolError("No clip with id " + s + ".");
            if (found->kind == ClipKind::Audio) throw ToolError(p.clip_name(*found) + " is sound; it has no color.");
            if (found->kind != ClipKind::Video && found->kind != ClipKind::Image) {
                throw ToolError(p.clip_name(*found) + " cannot be graded with set_grade.");
            }
            if (seen_targets.insert(found->id).second) targets.push_back(found->id);
        }
        if (targets.empty()) throw ToolError("No unlocked video or image clips on the timeline to grade.");

        if (args.contains("look") && args["look"].is_string()) {
            const std::string lk = args["look"].get<std::string>();
            if (to_lower(lk) != "none" && !ColorGrade::is_known_look(lk)) {
                const bool is_cube = to_lower(lk).size() > 5 && to_lower(lk).substr(lk.size() - 5) == ".cube";
                if (!is_cube || !fs::exists(utf8_to_path(lk)) || !get_cached_cube_lut(lk)) {
                    throw ToolError("No look called " + lk + ". list_looks has the built-in ones, or pass a valid 3D .cube LUT file.");
                }
            }
        }

        auto parse_wheel = [](const nlohmann::json& j, WheelPoint& wp) {
            if (!j.is_object()) return;
            if (j.contains("x") && j["x"].is_number()) wp.x = std::clamp(j["x"].get<double>(), -1.0, 1.0);
            if (j.contains("y") && j["y"].is_number()) wp.y = std::clamp(j["y"].get<double>(), -1.0, 1.0);
        };
        const bool do_reset = args.value("reset", false);

        mutate([&](Project& q) {
            for (const auto& tid : targets) {
                auto* cm = q.find_clip_mut(tid);
                if (!cm) continue;
                ColorGrade g = do_reset ? ColorGrade{} : cm->grade.value_or(ColorGrade{});
                if (args.contains("look") && args["look"].is_string()) {
                    const std::string lk = args["look"].get<std::string>();
                    if (to_lower(lk) == "none") g.look.reset();
                    else g.look = lk;
                }
                if (auto v = opt_num(args, "look_intensity")) g.look_intensity = std::clamp(*v, 0.0, 1.0);
                if (auto v = opt_num(args, "exposure")) g.exposure = std::clamp(*v, -2.0, 2.0);
                if (auto v = opt_num(args, "contrast")) g.contrast = std::clamp(*v, -50.0, 50.0);
                if (auto v = opt_num(args, "saturation")) g.saturation = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "temperature")) g.temperature = std::clamp(*v, -50.0, 50.0);
                if (auto v = opt_num(args, "tint")) g.tint = std::clamp(*v, -50.0, 50.0);
                if (args.contains("shadows")) parse_wheel(args["shadows"], g.shadows);
                if (args.contains("midtones")) parse_wheel(args["midtones"], g.midtones);
                if (args.contains("highlights")) parse_wheel(args["highlights"], g.highlights);
                if (auto v = opt_num(args, "shadows_level")) g.shadows_level = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "midtones_level")) g.midtones_level = std::clamp(*v, -100.0, 100.0);
                if (auto v = opt_num(args, "highlights_level")) g.highlights_level = std::clamp(*v, -100.0, 100.0);
                if (args.contains("enabled") && args["enabled"].is_boolean()) g.off = !args["enabled"].get<bool>();
                if (g.is_neutral()) cm->grade.reset(); else cm->grade = g;
            }
        });
        return json_content(clips_json_by_ids(targets));
    }

    // ---- 23. set_audio ----
    if (name == "set_audio") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        auto g = opt_num(args, "gain_db");
        auto fi = opt_num(args, "fade_in");
        auto fo = opt_num(args, "fade_out");
        auto parse_curve = [&](const std::string& key) -> std::optional<FadeCurve> {
            if (!args.contains(key) || !args[key].is_string()) return std::nullopt;
            const std::string cv = to_lower(args[key].get<std::string>());
            if (cv == "linear") return FadeCurve::Linear;
            if (cv == "easein" || cv == "ease_in") return FadeCurve::EaseIn;
            if (cv == "easeout" || cv == "ease_out") return FadeCurve::EaseOut;
            if (cv == "smooth") return FadeCurve::Smooth;
            throw ToolError(key + " is linear, easeIn, easeOut or smooth.");
        };
        auto fic = parse_curve("fade_in_curve");
        auto foc = parse_curve("fade_out_curve");
        if (!g && !fi && !fo && !fic && !foc) throw ToolError("Give gain_db, fade_in, fade_out, fade_in_curve or fade_out_curve.");
        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) {
                if (g) cm->gain_db = std::clamp(*g, -60.0, 12.0);
                if (fi) cm->fade_in = std::clamp(*fi, 0.0, cm->duration);
                if (fo) cm->fade_out = std::clamp(*fo, 0.0, cm->duration);
                if (fic) cm->fade_in_curve = *fic;
                if (foc) cm->fade_out_curve = *foc;
                cm->clamp_fades();
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 24. set_transition ----
    if (name == "set_transition") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        const std::string kind = args.value("kind", "dissolve");
        if (kind == "none") {
            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) cm->transition_in.reset();
            });
            return json_content(clips_json_by_ids({cid}));
        }
        const auto tk_opt = parse_transition_kind_opt(kind);
        if (!tk_opt.has_value()) {
            throw ToolError("Unknown transition kind '" + kind + "'. Valid kinds: dissolve, dipToBlack, wipe, whipPanLeft, whipPanRight, anticipationZoom, impactShake, rackFocus, burnDissolve, pageCurl, glitchCut, flashWhite, zoomBlur, slideLeft, slideUp, irisCircle or none.");
        }
        const TransitionKind tk = *tk_opt;

        bool has_prev = false;
        for (const auto& o : p.clips) {
            if (o.track_id == c.track_id && o.id != c.id && std::abs(o.end() - c.start) < 1e-3) {
                has_prev = true;
                break;
            }
        }
        if (!has_prev) throw ToolError("Nothing ends where this clip starts on its track.");
        const double tdur = std::max(0.04, opt_num(args, "duration").value_or(0.5));
        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) cm->transition_in = Transition{tk, tdur};
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 32. export ----
    if (name == "export") {
        not_in_draft();
        if (p.clips.empty()) throw ToolError("The timeline is empty.");
        const std::string fmt = to_lower(args.value("format", "video"));

        auto resolve_export_file = [&](const std::string& ext) -> std::string {
            if (args.contains("output_path") && args["output_path"].is_string()) {
                std::string explicit_p = trim_str(args["output_path"].get<std::string>());
                if (!explicit_p.empty()) {
                    const fs::path ep = utf8_to_path(explicit_p);
                    std::error_code ec;
                    if (ep.has_parent_path()) fs::create_directories(ep.parent_path(), ec);
                    return path_to_generic_utf8(ep);
                }
            }
            fs::path out_dir = !project_file_path_.empty()
                ? utf8_to_path(project_file_path_).parent_path()
                : (utf8_to_path(ai_cache_root()) / "Exports");
            std::error_code ec;
            fs::create_directories(out_dir, ec);
            std::string base = trim_str(args.value("name", project_title_));
            if (base.empty()) base = "Export";
            fs::path out_file = out_dir / utf8_to_path(base + ext);
            for (int n = 2; fs::exists(out_file); ++n) {
                out_file = out_dir / utf8_to_path(base + " " + std::to_string(n) + ext);
            }
            return path_to_generic_utf8(out_file);
        };

        if (fmt == "fcpxml") {
            const std::string out_path = resolve_export_file(".fcpxml");
            const std::string base = trim_str(args.value("name", project_title_));
            std::string err;
            const bool ok = export_fcpxml_1_10(p, base.empty() ? "DirectCut" : base, out_path, &err);
            ExportJobRecord rec;
            rec.job_id = generate_uuid();
            rec.output_path = out_path;
            rec.size_label = "fcpxml-1.10";
            rec.status = ok ? "done" : "failed";
            rec.stage = ok ? "Done" : "Failed";
            rec.error = err;
            rec.progress = ok ? 1.0 : 0.0;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }
            if (!ok) throw ToolError("FCPXML export failed: " + err);
            return json_content({{"job_id", rec.job_id}, {"file", out_path}, {"format", "fcpxml"}, {"status", "done"}});
        }

        ExportOptions opts;
        const std::string codec_str = to_lower(args.value("codec", "h264"));
        if (codec_str == "prores4444" || codec_str == "prores_4444") opts.codec = ExportCodec::ProRes4444;
        else if (codec_str == "prores422hq" || codec_str == "prores" || codec_str == "prores_422_hq") opts.codec = ExportCodec::ProRes422HQ;
        else if (codec_str == "hevc10" || codec_str == "hevc_10bit" || codec_str == "h265_10bit") opts.codec = ExportCodec::Hevc10;
        else if (codec_str == "hevc" || codec_str == "h265") opts.codec = ExportCodec::Hevc;
        else opts.codec = ExportCodec::H264;

        const bool prores_codec = (opts.codec == ExportCodec::ProRes422HQ || opts.codec == ExportCodec::ProRes4444);
        if (fmt == "audio" || fmt == "wav") opts.format = ExportFormat::Wav;
        else if (fmt == "mov" || prores_codec) opts.format = ExportFormat::Mov;
        else opts.format = ExportFormat::Mp4;

        const std::string cs_str = to_lower(args.value("color_space", p.hdr.value_or(false) ? "hlg" : "sdr"));
        if (cs_str == "hlg" || cs_str == "hdr_hlg") opts.color_space = ExportColorSpace::HdrHlg;
        else if (cs_str == "pq" || cs_str == "hdr10" || cs_str == "hdr_pq") opts.color_space = ExportColorSpace::HdrPq;
        else opts.color_space = ExportColorSpace::Sdr709;

        const std::string quality_str = to_lower(args.value("quality", "high"));
        if (quality_str != "high" && quality_str != "web") {
            throw ToolError("quality is high or web.");
        }
        opts.quality = quality_str;

        bool inc_audio = true;
        if (args.contains("include_audio") && args["include_audio"].is_boolean()) {
            inc_audio = args["include_audio"].get<bool>();
        } else if (args.contains("includeAudio") && args["includeAudio"].is_boolean()) {
            inc_audio = args["includeAudio"].get<bool>();
        }
        if (args.contains("no_audio") && args["no_audio"].is_boolean() && args["no_audio"].get<bool>()) {
            inc_audio = false;
        }
        if (args.contains("noAudio") && args["noAudio"].is_boolean() && args["noAudio"].get<bool>()) {
            inc_audio = false;
        }
        opts.include_audio = inc_audio;
        opts.upscale_fsr1 = args.value("upscale_fsr1", true);
        opts.range_only = args.value("range_only", false);
        if (auto lu = opt_num(args, "loudness")) {
            opts.target_lufs = std::clamp(*lu, -40.0, -5.0);
        }
        if (auto rx = opt_num(args, "reframe_x")) opts.reframe_x = std::clamp(*rx, 0.0, 1.0);
        if (auto ry = opt_num(args, "reframe_y")) opts.reframe_y = std::clamp(*ry, 0.0, 1.0);
        if (args.contains("mastering_engine") && args["mastering_engine"].is_string()) {
            const std::string me = to_lower(trim_str(args["mastering_engine"].get<std::string>()));
            if (me != "ffmpeg_avfilter" && me != "native") {
                throw ToolError("mastering_engine must be ffmpeg_avfilter or native.");
            }
            opts.mastering_engine = me;
        } else if (args.contains("masteringEngine") && args["masteringEngine"].is_string()) {
            const std::string me = to_lower(trim_str(args["masteringEngine"].get<std::string>()));
            if (me == "ffmpeg_avfilter" || me == "native") opts.mastering_engine = me;
        }
        if (args.contains("subtitle_engine") && args["subtitle_engine"].is_string()) {
            const std::string se = to_lower(trim_str(args["subtitle_engine"].get<std::string>()));
            if (se != "native" && se != "ffmpeg_ass" && !se.empty()) {
                throw ToolError("subtitle_engine must be native or ffmpeg_ass.");
            }
            opts.subtitle_engine = se;
        } else if (args.contains("subtitleEngine") && args["subtitleEngine"].is_string()) {
            const std::string se = to_lower(trim_str(args["subtitleEngine"].get<std::string>()));
            if (se == "native" || se == "ffmpeg_ass") opts.subtitle_engine = se;
        }
        if (opts.range_only && (!p.in_point.has_value() || !p.out_point.has_value())) {
            throw ToolError("There's no in/out range; set_in_out sets one.");
        }

        const std::string shape = args.value("shape", "original");
        int h = args.value("height", p.height);
        if (h < 144 || h > 4320) throw ToolError("height is 144..4320.");
        int w = p.width;
        if (shape == "original") {
            w = static_cast<int>(std::lround(static_cast<double>(h) * p.width / std::max(1, p.height)));
        } else if (shape == "vertical") {
            w = h;
            h = static_cast<int>(std::lround(static_cast<double>(w) * 16.0 / 9.0));
        } else if (shape == "square") {
            w = h;
        } else if (shape == "portrait") {
            w = h;
            h = static_cast<int>(std::lround(static_cast<double>(w) * 5.0 / 4.0));
        } else {
            throw ToolError("shape is original, vertical, square or portrait.");
        }
        opts.width = static_cast<uint32_t>((w / 2) * 2);
        opts.height = static_cast<uint32_t>((h / 2) * 2);
        opts.fps = p.fps;
        const std::string ext = (opts.format == ExportFormat::Wav) ? ".wav" : (opts.format == ExportFormat::Mov ? ".mov" : ".mp4");
        opts.output_path = resolve_export_file(ext);

        const std::string job_id = generate_uuid();
        const std::string size_label = (opts.format == ExportFormat::Wav)
            ? "audio"
            : (std::to_string(opts.width) + "x" + std::to_string(opts.height));
        const bool wait_for_finish = args.value("wait", true);

        auto build_loudness_note = [](const std::optional<double>& target, const std::optional<double>& measured) -> std::string {
            if (!target.has_value() || !measured.has_value()) return "";
            const double diff = *measured - *target;
            if (std::abs(diff) <= 1.0) return "";
            std::ostringstream oss;
            oss << std::fixed << std::setprecision(1)
                << "Measured loudness (" << *measured << " LUFS) differs from target (" << *target
                << " LUFS) by " << (diff > 0 ? "+" : "") << diff
                << " LU due to true-peak ceiling or short/quiet source dynamics.";
            return oss.str();
        };

        if (!wait_for_finish) {
            auto cancel_flag = std::make_shared<std::atomic<bool>>(false);
            ExportJobRecord rec;
            rec.job_id = job_id;
            rec.output_path = opts.output_path;
            rec.size_label = size_label;
            rec.status = "running";
            rec.stage = "Queued";
            rec.progress = 0.0;
            rec.target_lufs = opts.target_lufs;
            rec.cancel_flag = cancel_flag;
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                exports_.push_back(rec);
            }

            Project proj_snapshot = p;
            ExportOptions bg_opts = opts;
            export_threads_.emplace_back([this, job_id, proj_snapshot = std::move(proj_snapshot), bg_opts = std::move(bg_opts), cancel_flag, build_loudness_note]() mutable {
                bg_opts.cancel_flag = cancel_flag.get();
                bg_opts.on_progress = [this, job_id](double prog, const std::string& stage) {
                    std::lock_guard<std::mutex> elk(exports_mu_);
                    for (auto& e : exports_) {
                        if (e.job_id == job_id) {
                            e.progress = std::clamp(prog, 0.0, 1.0);
                            e.stage = stage;
                            break;
                        }
                    }
                };
                const auto res = export_project(proj_snapshot, gpu_, bg_opts);
                std::lock_guard<std::mutex> elk(exports_mu_);
                for (auto& e : exports_) {
                    if (e.job_id == job_id) {
                        e.encoder = res.video_encoder_used;
                        e.loudness_lufs = res.measured_lufs;
                        e.true_peak_dbtp = res.true_peak_dbtp;
                        e.note = build_loudness_note(e.target_lufs, res.measured_lufs);
                        if (res.cancelled) {
                            e.status = "cancelled";
                            e.stage = "Cancelled";
                            e.error = res.error;
                        } else if (res.ok) {
                            e.status = "done";
                            e.stage = "Done";
                            e.progress = 1.0;
                        } else {
                            e.status = "failed";
                            e.stage = "Failed";
                            e.error = res.error;
                        }
                        break;
                    }
                }
            });

            return json_content({
                {"job_id", job_id},
                {"file", opts.output_path},
                {"size", size_label},
                {"quality", opts.quality},
                {"status", "running"},
                {"progress", 0.0},
                {"note", "Export started in background; poll export_status for progress or cancel."}
            });
        }

        // Synchronous wait:true path: snapshot project, register running job, and release mu_ while exporting
        // so concurrent read-only MCP calls (e.g. export_status / get_workspace_state / get_project) never stall.
        auto cancel_flag = std::make_shared<std::atomic<bool>>(false);
        {
            ExportJobRecord running_rec;
            running_rec.job_id = job_id;
            running_rec.output_path = opts.output_path;
            running_rec.size_label = size_label;
            running_rec.status = "running";
            running_rec.stage = "Exporting";
            running_rec.progress = 0.0;
            running_rec.target_lufs = opts.target_lufs;
            running_rec.cancel_flag = cancel_flag;
            std::lock_guard<std::mutex> elk(exports_mu_);
            exports_.push_back(running_rec);
        }
        Project proj_snapshot = p;
        opts.cancel_flag = cancel_flag.get();
        opts.on_progress = [this, job_id](double prog, const std::string& stage) {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (e.job_id == job_id) {
                    e.progress = std::clamp(prog, 0.0, 1.0);
                    e.stage = stage;
                    break;
                }
            }
        };

        ExportResult res;
        {
            std::unique_lock<std::mutex>* held_lock = active_mu_lock_;
            struct MuUnlockScope {
                std::unique_lock<std::mutex>*& slot;
                std::unique_lock<std::mutex>* ulk;
                MuUnlockScope(std::unique_lock<std::mutex>*& s, std::unique_lock<std::mutex>* u) : slot(s), ulk(u) {
                    if (ulk && ulk->owns_lock()) {
                        slot = nullptr;
                        ulk->unlock();
                    }
                }
                ~MuUnlockScope() {
                    if (ulk) {
                        ulk->lock();
                        slot = ulk;
                    }
                }
            } unlock_scope(active_mu_lock_, held_lock);
            res = export_project(proj_snapshot, gpu_, opts);
        }

        const std::string note_str = build_loudness_note(opts.target_lufs, res.measured_lufs);
        {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (e.job_id == job_id) {
                    e.status = res.cancelled ? "cancelled" : (res.ok ? "done" : "failed");
                    e.stage = res.cancelled ? "Cancelled" : (res.ok ? "Done" : "Failed");
                    e.encoder = res.video_encoder_used;
                    e.error = res.error;
                    e.progress = res.ok ? 1.0 : e.progress;
                    e.loudness_lufs = res.measured_lufs;
                    e.true_peak_dbtp = res.true_peak_dbtp;
                    e.note = note_str;
                    break;
                }
            }
        }

        if (!res.ok) throw ToolError("The export failed: " + res.error);
        nlohmann::json out = {
            {"job_id", job_id},
            {"file", opts.output_path},
            {"size", size_label},
            {"quality", opts.quality},
            {"status", "done"},
            {"encoder", res.video_encoder_used}
        };
        if (res.measured_lufs.has_value()) {
            const double rounded_lu = std::round(*res.measured_lufs * 100.0) / 100.0;
            out["loudness_lufs"] = rounded_lu;
            out["measured_lufs"] = rounded_lu;
        }
        if (res.true_peak_dbtp.has_value()) out["true_peak_dbtp"] = std::round(*res.true_peak_dbtp * 100.0) / 100.0;
        if (!note_str.empty()) out["note"] = note_str;
        return json_content(out);
    }

    // ---- 33. export_status ----
    if (name == "export_status") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (!action.empty() && action != "status" && action != "list" && action != "cancel" && action != "clear_finished") {
            throw ToolError("action is status, list, cancel or clear_finished.");
        }
        const std::string filter_id = args.contains("job_id") && args["job_id"].is_string()
            ? trim_str(args["job_id"].get<std::string>()) : "";
        const bool do_cancel = args.value("cancel", false) || (action == "cancel");
        const bool do_clear = (action == "clear_finished");
        if (do_cancel || do_clear) not_in_draft();

        auto serialize_job = [](const ExportJobRecord& e) -> nlohmann::json {
            nlohmann::json item = {
                {"job_id", e.job_id},
                {"file", e.output_path},
                {"status", e.status == "failed" ? ("failed: " + e.error) : e.status},
                {"raw_status", e.status},
                {"progress", round3(e.progress)},
                {"stage", e.stage},
                {"size", e.size_label}
            };
            if (!e.encoder.empty()) item["encoder"] = e.encoder;
            if (e.loudness_lufs.has_value()) item["loudness_lufs"] = std::round(*e.loudness_lufs * 100.0) / 100.0;
            if (e.true_peak_dbtp.has_value()) item["true_peak_dbtp"] = std::round(*e.true_peak_dbtp * 100.0) / 100.0;
            if (!e.note.empty()) item["note"] = e.note;
            return item;
        };

        if (do_clear) {
            size_t cleared_count = 0;
            nlohmann::json remaining = nlohmann::json::array();
            {
                std::lock_guard<std::mutex> elk(exports_mu_);
                const size_t before = exports_.size();
                exports_.erase(std::remove_if(exports_.begin(), exports_.end(), [](const ExportJobRecord& e) {
                    return e.status != "running" && e.status != "waiting";
                }), exports_.end());
                cleared_count = before - exports_.size();
                for (const auto& e : exports_) remaining.push_back(serialize_job(e));
            }
            return json_content({
                {"action", "clear_finished"},
                {"cleared", cleared_count},
                {"remaining", remaining.size()},
                {"exports", remaining},
                {"jobs", remaining}
            });
        }

        nlohmann::json items = nlohmann::json::array();
        int cancelled_count = 0;
        {
            std::lock_guard<std::mutex> elk(exports_mu_);
            for (auto& e : exports_) {
                if (!filter_id.empty() && to_upper(e.job_id) != to_upper(filter_id)) continue;
                if (do_cancel && (e.status == "running" || e.status == "waiting") && e.cancel_flag) {
                    e.cancel_flag->store(true, std::memory_order_release);
                    e.status = "cancelled";
                    e.stage = "Cancelling";
                    ++cancelled_count;
                }
                items.push_back(serialize_job(e));
            }
        }
        nlohmann::json out = {
            {"action", action.empty() ? (do_cancel ? "cancel" : "status") : action},
            {"count", items.size()},
            {"exports", items},
            {"jobs", items}
        };
        if (do_cancel) out["cancelled_count"] = cancelled_count;
        if (items.empty()) out["note"] = "Nothing exporting, and nothing finished recently.";
        return json_content(out);
    }

    // ---- 38. set_effects ----
    if (name == "set_effects") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        const bool has_visual_effect =
            args.contains("mask") || args.contains("green_screen") ||
            args.contains("hue_saturation") || args.contains("levels") ||
            args.contains("drop_shadow");
        if (c.kind == ClipKind::Audio && has_visual_effect) {
            throw ToolError("Audio clips do not support visual effects (mask, green_screen, hue_saturation, levels, drop_shadow); use voice_isolation or set_audio instead.");
        }
        auto is_remove = [](const nlohmann::json& v) {
            return (v.is_boolean() && !v.get<bool>()) || (v.is_object() && v.value("remove", false));
        };
        auto parse_rgba_any = [](const nlohmann::json& v) -> std::optional<RGBA> {
            if (v.is_string()) return parse_hex_color(v);
            if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
                return RGBA{
                    std::clamp(v.value("r", 0.0), 0.0, 1.0),
                    std::clamp(v.value("g", 0.0), 0.0, 1.0),
                    std::clamp(v.value("b", 0.0), 0.0, 1.0),
                    std::clamp(v.value("a", 1.0), 0.0, 1.0)
                };
            }
            return std::nullopt;
        };
        mutate([&](Project& q) {
            if (args.contains("voice_isolation")) {
                const auto& vi = args["voice_isolation"];
                std::vector<std::string> snd_ids;
                if (c.kind == ClipKind::Audio) snd_ids.push_back(cid);
                else if (c.link_id.has_value()) {
                    for (const auto& o : q.clips) if (o.kind == ClipKind::Audio && o.link_id == c.link_id) snd_ids.push_back(o.id);
                }
                for (const auto& sid : snd_ids) {
                    if (auto* sm = q.find_clip_mut(sid)) {
                        if (is_remove(vi)) sm->voice_isolation.reset();
                        else if (vi.is_object()) {
                            VoiceIsolation e = sm->voice_isolation.value_or(VoiceIsolation{});
                            e.on = vi.value("on", true);
                            if (auto a = opt_num(vi, "amount")) e.amount = std::clamp(*a, 0.0, 100.0);
                            sm->voice_isolation = e;
                        }
                    }
                }
            }
            auto* cm = q.find_clip_mut(cid);
            if (!cm) return;

            if (args.contains("drop_shadow") && cm->kind != ClipKind::Audio) {
                const auto& dj = args["drop_shadow"];
                if (is_remove(dj)) cm->drop_shadow.reset();
                else if (dj.is_object()) {
                    DropShadow ds = cm->drop_shadow.value_or(DropShadow{});
                    ds.on = dj.value("on", true);
                    if (dj.contains("color")) {
                        if (auto col = parse_rgba_any(dj["color"])) ds.color = *col;
                    }
                    if (auto v = opt_num(dj, "opacity")) ds.opacity = std::clamp(*v, 0.0, 1.0);
                    if (auto v = opt_num(dj, "blur")) ds.blur = std::clamp(*v, 0.0, 200.0);
                    if (auto vx = opt_num(dj, "offset_x")) ds.offset_x = std::clamp(*vx, -400.0, 400.0);
                    else if (auto vx2 = opt_num(dj, "offsetX")) ds.offset_x = std::clamp(*vx2, -400.0, 400.0);
                    if (auto vy = opt_num(dj, "offset_y")) ds.offset_y = std::clamp(*vy, -400.0, 400.0);
                    else if (auto vy2 = opt_num(dj, "offsetY")) ds.offset_y = std::clamp(*vy2, -400.0, 400.0);
                    else if (auto vd = opt_num(dj, "distance")) ds.offset_y = std::clamp(*vd, -400.0, 400.0);
                    ds.distance = std::hypot(ds.offset_x, ds.offset_y);
                    cm->drop_shadow = ds;
                }
            }

            if (!cm->is_transformable()) return;

            if (args.contains("mask")) {
                const auto& mj = args["mask"];
                if (is_remove(mj)) cm->mask.reset();
                else if (mj.is_object()) {
                    ClipMask m = cm->mask.value_or(ClipMask{});
                    m.on = mj.value("on", true);
                    if (auto v = opt_num(mj, "x")) m.x = std::clamp(*v, -1.0, 2.0);
                    if (auto v = opt_num(mj, "y")) m.y = std::clamp(*v, -1.0, 2.0);
                    if (auto v = opt_num(mj, "width")) m.width = std::clamp(*v, 0.02, 2.0);
                    if (auto v = opt_num(mj, "height")) m.height = std::clamp(*v, 0.02, 2.0);
                    if (auto v = opt_num(mj, "rotation")) m.rotation = std::clamp(*v, -360.0, 360.0);
                    if (auto v = opt_num(mj, "feather")) m.feather = std::clamp(*v, 0.0, 200.0);
                    if (auto v = opt_num(mj, "erode")) m.erode = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(mj, "corners")) m.corners = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(mj, "shadow")) m.shadow = std::clamp(*v, 0.0, 100.0);
                    if (mj.contains("keep_outside") && mj["keep_outside"].is_boolean()) m.keep_outside = mj["keep_outside"].get<bool>();
                    else if (mj.contains("keepOutside") && mj["keepOutside"].is_boolean()) m.keep_outside = mj["keepOutside"].get<bool>();
                    cm->mask = m;
                }
            }
            if (args.contains("green_screen")) {
                const auto& gj = args["green_screen"];
                if (is_remove(gj)) cm->green_screen.reset();
                else if (gj.is_object()) {
                    ChromaKey k = cm->green_screen.value_or(ChromaKey{});
                    k.on = gj.value("on", true);
                    if (gj.contains("screen") && gj["screen"].is_string()) k.blue = (gj["screen"].get<std::string>() == "blue");
                    if (auto v = opt_num(gj, "threshold")) k.threshold = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(gj, "feather")) k.feather = std::clamp(*v, 0.0, 100.0);
                    cm->green_screen = k;
                }
            }
            if (args.contains("hue_saturation")) {
                const auto& hj = args["hue_saturation"];
                if (is_remove(hj)) cm->hue_saturation.reset();
                else if (hj.is_object()) {
                    const std::string rng = to_lower(hj.value("range", "master"));
                    static const std::set<std::string> kValidHueRanges = {
                        "master", "reds", "yellows", "greens", "cyans", "blues", "magentas"
                    };
                    if (kValidHueRanges.count(rng) == 0) {
                        throw ToolError("hue_saturation range must be master, reds, yellows, greens, cyans, blues or magentas.");
                    }
                    HueSaturation hs = cm->hue_saturation.value_or(HueSaturation{});
                    hs.on = hj.value("on", true);
                    HueSatShift sh = hs.shifts[rng];
                    if (auto v = opt_num(hj, "hue")) sh.hue = std::clamp(*v, -180.0, 180.0);
                    if (auto v = opt_num(hj, "saturation")) sh.saturation = std::clamp(*v, -100.0, 100.0);
                    if (auto v = opt_num(hj, "lightness")) sh.lightness = std::clamp(*v, -100.0, 100.0);
                    if (sh.is_zero()) hs.shifts.erase(rng); else hs.shifts[rng] = sh;
                    cm->hue_saturation = hs;
                }
            }
            if (args.contains("levels")) {
                const auto& lj = args["levels"];
                if (is_remove(lj)) cm->levels.reset();
                else if (lj.is_object()) {
                    LevelsAdjust lv = cm->levels.value_or(LevelsAdjust{});
                    lv.on = lj.value("on", true);
                    if (auto v = opt_num(lj, "black")) lv.black = std::clamp(*v, 0.0, 254.0);
                    if (auto v = opt_num(lj, "white")) lv.white = std::clamp(*v, 1.0, 255.0);
                    if (lv.white <= lv.black) lv.white = std::min(255.0, lv.black + 1.0);
                    if (auto v = opt_num(lj, "midtones")) lv.set_mid_point(*v);
                    cm->levels = lv;
                }
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 39. set_transform ----
    if (name == "set_transform") {
        const auto& c = find_clip_arg(args, p);
        if (!c.is_transformable()) throw ToolError(c.kind == ClipKind::Text ? "Titles are placed with set_title_style." : "Sound has no picture.");
        const std::string cid = c.id;
        ClipTransform tf = args.value("reset", false) ? ClipTransform{} : c.transform.value_or(ClipTransform{});
        if (auto s = opt_num(args, "scale")) tf.scale = std::clamp(*s, 0.05, 10.0);
        if (auto x = opt_num(args, "x")) tf.x = std::clamp(*x, -5.0, 5.0);
        if (auto y = opt_num(args, "y")) tf.y = std::clamp(*y, -5.0, 5.0);
        if (auto rot = opt_num(args, "rotation")) tf.rotation = std::clamp(*rot, -360.0, 360.0);
        if (auto sx = opt_num(args, "scale_x")) tf.scale_x = std::clamp(*sx, 0.05, 10.0);
        else if (auto sx2 = opt_num(args, "scaleX")) tf.scale_x = std::clamp(*sx2, 0.05, 10.0);
        if (auto sy = opt_num(args, "scale_y")) tf.scale_y = std::clamp(*sy, 0.05, 10.0);
        else if (auto sy2 = opt_num(args, "scaleY")) tf.scale_y = std::clamp(*sy2, 0.05, 10.0);
        if (args.contains("zoom") && args["zoom"].is_string()) {
            const std::string z_raw = args["zoom"].get<std::string>();
            if (z_raw == "off") {
                tf.zoom.reset();
            } else if (z_raw == "in" || z_raw == "out" || z_raw == "in_out" || z_raw == "inOut") {
                const std::string z = normalize_move_mode(z_raw);
                if (!opt_num(args, "scale").has_value() && tf.scale <= 1.01) tf.scale = 2.0;
                ZoomMove zm;
                zm.mode = z;
                const double span = std::clamp(opt_num(args, "zoom_seconds").value_or(std::clamp(c.duration * 0.25, 0.5, 2.0)), 0.05, c.duration);
                const double st = opt_num(args, "zoom_start").value_or(z == "out" ? std::max(0.0, c.duration - span) : 0.0);
                if (z == "in") { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = c.duration; zm.p4 = c.duration; }
                else if (z == "out") { zm.p1 = 0.0; zm.p2 = 0.0; zm.p3 = st; zm.p4 = std::min(c.duration, st + span); }
                else if (auto ze = opt_num(args, "zoom_end"); ze.has_value() && *ze > st + 0.05) {
                    const double en = std::min(c.duration, *ze);
                    const double ramp = std::clamp((en - st) * 0.25, 0.05, std::min(1.0, (en - st) * 0.45));
                    zm.p1 = st; zm.p2 = st + ramp; zm.p3 = std::max(zm.p2, en - ramp); zm.p4 = en;
                }
                else { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = std::max(zm.p2, c.duration - span); zm.p4 = c.duration; }
                zm.smooth = args.value("zoom_smooth", true);
                if (auto zf = opt_num(args, "zoom_from")) zm.from = std::clamp(*zf, 0.05, 10.0);
                tf.zoom = zm;
            } else {
                throw ToolError("zoom is in, inOut, in_out, out or off.");
            }
        }
        if (auto fx = opt_num(args, "focus_x")) tf.x = std::clamp(-(std::clamp(*fx, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);
        if (auto fy = opt_num(args, "focus_y")) tf.y = std::clamp(-(std::clamp(*fy, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);

        auto apply_axis_move = [&](const std::string& axis_key, const std::string& from_key, const std::string& focus_from_key,
                                   const std::string& sec_key, const std::string& start_key, const std::string& smooth_key,
                                   std::optional<AxisMove>& dst) {
            if (!args.contains(axis_key) || !args[axis_key].is_string()) return;
            const std::string mode_raw = args[axis_key].get<std::string>();
            if (mode_raw == "off") {
                dst.reset();
                return;
            }
            if (mode_raw != "in" && mode_raw != "out" && mode_raw != "in_out" && mode_raw != "inOut") {
                throw ToolError(axis_key + " is in, inOut, in_out, out or off.");
            }
            const std::string mode = normalize_move_mode(mode_raw);
            AxisMove am;
            am.mode = mode;
            if (auto f = opt_num(args, from_key)) {
                am.from = std::clamp(*f, -5.0, 5.0);
            } else if (auto ff = opt_num(args, focus_from_key)) {
                am.from = std::clamp(-(std::clamp(*ff, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);
            }
            const double span = std::clamp(opt_num(args, sec_key).value_or(std::clamp(c.duration * 0.25, 0.5, 2.0)), 0.05, c.duration);
            const double st = opt_num(args, start_key).value_or(mode == "out" ? std::max(0.0, c.duration - span) : 0.0);
            if (mode == "in") { am.p1 = st; am.p2 = std::min(c.duration, st + span); am.p3 = c.duration; am.p4 = c.duration; }
            else if (mode == "out") { am.p1 = 0.0; am.p2 = 0.0; am.p3 = st; am.p4 = std::min(c.duration, st + span); }
            else { am.p1 = st; am.p2 = std::min(c.duration, st + span); am.p3 = std::max(am.p2, c.duration - span); am.p4 = c.duration; }
            am.smooth = args.value(smooth_key, true);
            dst = am;
        };
        apply_axis_move("x_move", "x_from", "from_focus_x", "x_seconds", "x_start", "x_smooth", tf.x_move);
        apply_axis_move("y_move", "y_from", "from_focus_y", "y_seconds", "y_start", "y_smooth", tf.y_move);
        tf.fit(c.duration);
        if (!c.mask.has_value() || !c.mask->on) {
            tf.clamp_offsets();
        }

        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) {
                if (tf.is_identity()) cm->transform.reset(); else cm->transform = tf;
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 40. set_title_style ----
    if (name == "set_title_style") {
        if (to_lower(trim_str(args.value("action", ""))) == "list_animations") {
            nlohmann::json list = nlohmann::json::array();
            for (const auto& preset : list_text_animation_presets()) {
                list.push_back({
                    {"id", preset.id},
                    {"category", preset.category},
                    {"name_en", preset.name_en},
                    {"name_zh", preset.name_zh},
                    {"sample_text", preset.sample_text},
                    {"secondary_sample", preset.secondary_sample},
                    {"default_duration", round3(preset.default_duration)}
                });
            }
            return json_content({
                {"count", list.size()},
                {"categories", {
                    {"entrance", "高级感入场 (Cinematic Entrance)"},
                    {"impact", "制造冲击力 (Impact & Emphasis)"},
                    {"stylish", "时尚律动 (Stylish & Kinetic)"},
                    {"transition", "专业切换 (Dynamic Transition)"}
                }},
                {"animations", std::move(list)}
            });
        }
        const auto& c = find_clip_arg(args, p);
        if (c.kind != ClipKind::Text) throw ToolError("That clip isn't a title.");
        const std::string cid = c.id;
        auto col = args.contains("color") ? parse_hex_color(args["color"]) : std::nullopt;
        auto ocol = args.contains("outline_color") ? parse_hex_color(args["outline_color"]) : std::nullopt;
        auto scol = args.contains("shadow_color") ? parse_hex_color(args["shadow_color"]) : std::nullopt;
        bool has_anim_arg = args.contains("animation");
        std::optional<std::string> next_anim;
        if (has_anim_arg) {
            if (args["animation"].is_null()) {
                next_anim = std::nullopt;
            } else if (args["animation"].is_string()) {
                const std::string a = to_lower(trim_str(args["animation"].get<std::string>()));
                if (!is_known_text_animation(a)) {
                    throw ToolError("Unknown text animation '" + a + "'. Call set_title_style(action='list_animations') to inspect the 12 presets.");
                }
                if (!a.empty() && a != "none") next_anim = a;
            } else {
                throw ToolError("animation must be a string preset id or 'none'.");
            }
        }
        const bool clear_accent = args.contains("animation_accent") &&
            (args["animation_accent"].is_null() || (args["animation_accent"].is_string() && trim_str(args["animation_accent"].get<std::string>()).empty()));
        auto acol = (args.contains("animation_accent") && args["animation_accent"].is_string() && !clear_accent)
            ? parse_hex_color(args["animation_accent"])
            : std::nullopt;
        std::optional<FontVerifyResult> font_verify;
        if (args.contains("font") && args["font"].is_string()) {
            const std::string f = trim_str(args["font"].get<std::string>());
            if (!f.empty() && to_lower(f) != "system") {
                font_verify = verify_system_font(f);
            }
        }
        mutate([&](Project& q) {
            auto* cm = q.find_clip_mut(cid);
            if (!cm) return;
            if (args.contains("text") && args["text"].is_string()) cm->text.text = args["text"].get<std::string>();
            if (args.contains("font") && args["font"].is_string()) {
                const std::string f = trim_str(args["font"].get<std::string>());
                if (to_lower(f) == "system") {
                    cm->text.font_name = "";
                } else if (font_verify.has_value() && font_verify->installed && !font_verify->matched_family.empty()) {
                    cm->text.font_name = font_verify->matched_family;
                } else {
                    cm->text.font_name = f;
                }
            }
            if (auto sz = opt_num(args, "size")) cm->text.size = std::clamp(*sz, 12.0, 600.0);
            if (args.contains("bold") && args["bold"].is_boolean()) cm->text.bold = args["bold"].get<bool>();
            if (col) cm->text.color = *col;
            if (auto x = opt_num(args, "x")) cm->text.x = std::clamp(*x, 0.0, 1.0);
            if (auto y = opt_num(args, "y")) cm->text.y = std::clamp(*y, 0.0, 1.0);
            if (args.contains("outline") || ocol.has_value() || args.contains("outline_width")) {
                TextOutline o = cm->text.outline.value_or(TextOutline{});
                o.on = args.value("outline", true);
                if (ocol) o.color = *ocol;
                if (auto ow = opt_num(args, "outline_width")) o.width = std::clamp(*ow, 1.0, 40.0);
                cm->text.outline = o;
            }
            if (args.contains("shadow") || scol.has_value() || args.contains("shadow_opacity") ||
                args.contains("shadow_blur") || args.contains("shadow_distance")) {
                TextShadow s = cm->text.shadow.value_or(TextShadow{});
                s.on = args.value("shadow", true);
                if (scol) s.color = *scol;
                if (auto op = opt_num(args, "shadow_opacity")) s.opacity = std::clamp(*op, 0.0, 1.0);
                if (auto bl = opt_num(args, "shadow_blur")) s.blur = std::clamp(*bl, 0.0, 60.0);
                if (auto di = opt_num(args, "shadow_distance")) s.distance = std::clamp(*di, 0.0, 60.0);
                cm->text.shadow = s;
            }
            if (has_anim_arg) {
                if (next_anim.has_value()) cm->text.animation = *next_anim;
                else cm->text.animation.reset();
            }
            if (args.contains("animation_duration")) {
                if (args["animation_duration"].is_null()) cm->text.animation_duration.reset();
                else if (auto ad = opt_num(args, "animation_duration")) cm->text.animation_duration = std::clamp(*ad, 0.15, 5.0);
            }
            if (args.contains("animation_loop")) {
                if (args["animation_loop"].is_null()) cm->text.animation_loop.reset();
                else if (args["animation_loop"].is_boolean()) cm->text.animation_loop = args["animation_loop"].get<bool>();
            }
            if (clear_accent) {
                cm->text.animation_accent.reset();
            } else if (acol.has_value()) {
                cm->text.animation_accent = *acol;
            }
            if (args.contains("secondary_text")) {
                if (args["secondary_text"].is_null()) {
                    cm->text.secondary_text.reset();
                } else if (args["secondary_text"].is_string()) {
                    const std::string st = trim_str(args["secondary_text"].get<std::string>());
                    if (st.empty()) cm->text.secondary_text.reset();
                    else cm->text.secondary_text = st;
                }
            }
        });
        auto resp = clips_json_by_ids({cid});
        if (font_verify.has_value() && resp.is_array() && !resp.empty() && resp[0].is_object()) {
            resp[0]["font_installed"] = font_verify->installed;
            if (!font_verify->matched_family.empty()) resp[0]["font_matched"] = font_verify->matched_family;
            if (!font_verify->installed && !font_verify->suggestions.empty()) {
                resp[0]["font_suggestions"] = font_verify->suggestions;
            }
        }
        return json_content(resp);
    }

    // ---- 51. get_histogram ----
    if (name == "get_histogram") {
        const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_);
        const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        uint32_t out_w = 320;
        uint32_t out_h = 180;
        if (aspect >= 1.0) {
            out_w = 320;
            out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 / aspect)) / 2) * 2);
        } else {
            out_h = 320;
            out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 * aspect)) / 2) * 2);
        }
        const auto rgba = render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        const auto bins = compute_histogram_64(rgba.data(), out_w, out_h);

        // compute_histogram_64() is peak-normalized (max bin == 1.0) for UI scope drawing;
        // normalize to a true PMF (sum == 1.0) before computing mean_luma, percentiles, and clipping percentages.
        double bin_sum = 0.0;
        for (size_t i = 0; i < 64; ++i) bin_sum += std::max(0.0, static_cast<double>(bins[i]));

        double cdf = 0.0, mean_luma = 0.0;
        double p5 = 0.0, p50 = 0.0, p95 = 1.0;
        bool got_p5 = false, got_p50 = false, got_p95 = false;
        nlohmann::json bins_j = nlohmann::json::array();
        for (size_t i = 0; i < 64; ++i) {
            const double raw_h = std::max(0.0, static_cast<double>(bins[i]));
            const double prob = (bin_sum > 1e-9) ? (raw_h / bin_sum) : (i == 0 ? 1.0 : 0.0);
            const double center = (static_cast<double>(i) + 0.5) / 64.0;
            bins_j.push_back(std::round(raw_h * 10000.0) / 10000.0);
            mean_luma += prob * center;
            cdf += prob;
            if (!got_p5 && cdf >= 0.05) { p5 = center; got_p5 = true; }
            if (!got_p50 && cdf >= 0.50) { p50 = center; got_p50 = true; }
            if (!got_p95 && cdf >= 0.95) { p95 = center; got_p95 = true; }
        }
        const double clip_black_pct = (bin_sum > 1e-9) ? (std::max(0.0, static_cast<double>(bins[0])) / bin_sum * 100.0) : 100.0;
        const double clip_white_pct = (bin_sum > 1e-9) ? (std::max(0.0, static_cast<double>(bins[63])) / bin_sum * 100.0) : 0.0;
        return json_content({
            {"time", round3(t)},
            {"size", std::to_string(out_w) + "x" + std::to_string(out_h)},
            {"mean_luma", round3(mean_luma)},
            {"p5", round3(p5)},
            {"p50", round3(p50)},
            {"p95", round3(p95)},
            {"clipped_black_pct", std::round(clip_black_pct * 100.0) / 100.0},
            {"clipped_white_pct", std::round(clip_white_pct * 100.0) / 100.0},
            {"bins_64", bins_j}
        });
    }

    // ---- 52. measure_loudness ----
    if (name == "measure_loudness") {
        const bool range_only = args.value("range_only", false);
        const double t_start = (range_only && p.in_point.has_value()) ? std::max(0.0, *p.in_point) : 0.0;
        const double proj_end = p.duration();
        const double t_end = (range_only && p.out_point.has_value()) ? std::min(proj_end, *p.out_point) : proj_end;
        const double span = t_end - t_start;
        if (span <= 0.05) throw ToolError("Timeline audio span is empty.");

        AudioMixerCore mixer;
        mixer.set_project(p);
        std::set<std::string> used_ids;
        for (const auto& c : p.clips) {
            if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                used_ids.insert(*c.asset_id);
            }
        }
        for (const auto& a : p.assets) {
            if (!used_ids.count(a.id)) continue;
            if (!a.has_audio && a.kind != MediaKind::Audio) continue;
            auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 600.0);
            if (!pcm.empty()) mixer.register_pcm_asset(a.id, std::move(pcm));
        }

        const double clamped_span = std::min(span, 600.0);
        const int64_t start_sample = static_cast<int64_t>(std::llround(t_start * AudioMixerCore::kSampleRate));
        const int64_t total_samples = static_cast<int64_t>(std::llround(clamped_span * AudioMixerCore::kSampleRate));
        std::vector<float> buf(static_cast<size_t>(total_samples) * 2, 0.0f);
        constexpr int64_t kChunk = 8192;
        for (int64_t off = 0; off < total_samples; off += kChunk) {
            const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, total_samples - off));
            mixer.render_block(start_sample + off, buf.data() + static_cast<size_t>(off) * 2, n);
        }
        const auto lu = measure_loudness_bs1770(buf.data(), static_cast<size_t>(total_samples));
        return json_content({
            {"valid", lu.valid},
            {"duration_sec", round3(clamped_span)},
            {"integrated_lufs", lu.valid ? nlohmann::json(std::round(lu.lufs * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"true_peak_dbtp", lu.valid ? nlohmann::json(std::round(lu.true_peak_dbtp * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"youtube_target_lufs", -14.0},
            {"broadcast_ebu_r128_lufs", -23.0}
        });
    }

    // ---- 59. get_scopes ----
    if (name == "get_scopes") {
        const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_);
        const std::string mode = to_lower(trim_str(args.value("mode", "all")));
        if (mode != "all" && mode != "histogram" && mode != "waveform" && mode != "parade") {
            throw ToolError("mode is all, histogram, waveform or parade.");
        }
        const bool include_grids = args.value("include_grids", false);

        const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
        uint32_t out_w = 320, out_h = 180;
        if (aspect >= 1.0) {
            out_w = 320;
            out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 / aspect)) / 2) * 2);
        } else {
            out_h = 320;
            out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 * aspect)) / 2) * 2);
        }
        const auto rgba = render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        const auto sc = compute_video_scopes(rgba.data(), out_w, out_h);

        nlohmann::json hist_j = nlohmann::json::array();
        for (float v : sc.histogram_luma) hist_j.push_back(std::round(static_cast<double>(v) * 10000.0) / 10000.0);

        auto zone_j = [](const LumaZoneCast& z) -> nlohmann::json {
            return {
                {"warm_cool", round3(z.warm_cool)},
                {"green_magenta", round3(z.green_magenta)},
                {"pixel_pct", std::round(z.pixel_pct * 100.0) / 100.0}
            };
        };
        nlohmann::json hues_j = nlohmann::json::array();
        for (const auto& hb : sc.hue_distribution_12) {
            hues_j.push_back({{"name", hb.name}, {"pct", std::round(hb.pct * 100.0) / 100.0}});
        }

        nlohmann::json out = {
            {"time", round3(t)},
            {"width", out_w},
            {"height", out_h},
            {"mode", mode},
            {"histogram_64", hist_j},
            {"stats", {
                {"mean_luma", round3(sc.mean_luma)},
                {"mean_r", round3(sc.mean_r)},
                {"mean_g", round3(sc.mean_g)},
                {"mean_b", round3(sc.mean_b)},
                {"p5", round3(sc.p5)},
                {"p50", round3(sc.p50)},
                {"p95", round3(sc.p95)},
                {"clipped_black_pct", std::round(sc.clipped_black_pct * 100.0) / 100.0},
                {"clipped_white_pct", std::round(sc.clipped_white_pct * 100.0) / 100.0},
                {"clipped_r_pct", std::round(sc.clipped_r_pct * 100.0) / 100.0},
                {"clipped_g_pct", std::round(sc.clipped_g_pct * 100.0) / 100.0},
                {"clipped_b_pct", std::round(sc.clipped_b_pct * 100.0) / 100.0},
                {"color_cast", sc.color_cast}
            }},
            {"tonal_casts", {
                {"shadows", zone_j(sc.shadows_cast)},
                {"midtones", zone_j(sc.midtones_cast)},
                {"highlights", zone_j(sc.highlights_cast)}
            }},
            {"neutral_pixel_pct", std::round(sc.neutral_pixel_pct * 100.0) / 100.0},
            {"hue_distribution", hues_j},
            {"summary", sc.summary}
        };
        if (include_grids) {
            out["grids"] = {
                {"cols", VideoScopes::kCols},
                {"rows", VideoScopes::kRows},
                {"waveform_luma_b64", base64_encode(sc.waveform_luma.data(), sc.waveform_luma.size())},
                {"parade_r_b64", base64_encode(sc.parade_r.data(), sc.parade_r.size())},
                {"parade_g_b64", base64_encode(sc.parade_g.data(), sc.parade_g.size())},
                {"parade_b_b64", base64_encode(sc.parade_b.data(), sc.parade_b.size())}
            };
        }
        return json_content(out);
    }

    // ---- 60. import_export_captions ----
    if (name == "import_export_captions") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        const std::string path_str = trim_str(args.value("path", ""));
        if (action != "import" && action != "export") throw ToolError("action is import or export.");
        if (path_str.empty()) throw ToolError("path is required.");

        const fs::path fp = utf8_to_path(path_str);
        std::string fmt = to_lower(trim_str(args.value("format", "")));
        if (fmt.empty()) {
            fmt = (to_lower(fp.extension().string()) == ".vtt") ? "vtt" : "srt";
        }
        if (fmt != "srt" && fmt != "vtt") throw ToolError("format is srt or vtt.");
        const bool apply_fixes = args.value("apply_fixes", true);

        if (action == "import") {
            std::ifstream ifs(fp, std::ios::binary);
            if (!ifs) throw ToolError("Cannot open subtitle file: " + path_str);
            std::ostringstream oss;
            oss << ifs.rdbuf();
            const auto cues = parse_subtitle_text(oss.str());
            const bool replace = args.value("replace", true);

            auto apply_fixes_str = [](const Project& q, std::string txt) {
                if (!q.caption_fixes.has_value() || q.caption_fixes->empty()) return txt;
                std::vector<std::pair<std::string, std::string>> rules(q.caption_fixes->begin(), q.caption_fixes->end());
                std::sort(rules.begin(), rules.end(), [](const auto& a, const auto& b) { return a.first.size() > b.first.size(); });
                for (const auto& [from, to] : rules) {
                    if (from.empty() || from == to) continue;
                    size_t pos = 0;
                    while ((pos = txt.find(from, pos)) != std::string::npos) {
                        txt.replace(pos, from.size(), to);
                        pos += to.size();
                    }
                }
                return txt;
            };

            mutate([&](Project& q) {
                if (!q.captions.has_value()) q.captions = CaptionTrack{};
                q.captions->hidden = false;
                if (replace) q.captions->overrides.clear();
                for (const auto& cue : cues) {
                    const std::string body = apply_fixes ? apply_fixes_str(q, cue.text) : cue.text;
                    q.captions->overrides.push_back({cue.start, body});
                }
                std::sort(q.captions->overrides.begin(), q.captions->overrides.end(),
                          [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; });
            });
            return json_content({
                {"ok", true},
                {"action", "import"},
                {"format", fmt},
                {"path", path_to_generic_utf8(fp)},
                {"cue_count", cues.size()}
            });
        } else {
            not_in_draft();
            std::error_code ec;
            if (fp.has_parent_path()) fs::create_directories(fp.parent_path(), ec);
            const std::string payload = (fmt == "vtt")
                ? serialize_captions_vtt(p, apply_fixes)
                : serialize_captions_srt(p, apply_fixes);
            std::ofstream ofs(fp, std::ios::binary | std::ios::trunc);
            if (!ofs) throw ToolError("Failed to open subtitle output file: " + path_str);
            ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
            ofs.flush();
            if (!ofs) throw ToolError("Failed to write subtitle output file: " + path_str);
            const size_t cue_count = parse_subtitle_text(payload).size();
            return json_content({
                {"ok", true},
                {"action", "export"},
                {"format", fmt},
                {"path", path_to_generic_utf8(fp)},
                {"cue_count", cue_count}
            });
        }
    }

    return std::nullopt;
}

} // namespace directcut
