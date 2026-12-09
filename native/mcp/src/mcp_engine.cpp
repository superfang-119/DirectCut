#include "mcp_internal.hpp"

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

McpEngine::McpEngine(DecoderPool& decoders, WgpuCompositor& gpu)
    : decoders_(decoders), gpu_(gpu), model_(Project::make_default()) {}

McpEngine::~McpEngine() {
    {
        std::lock_guard<std::mutex> lk(exports_mu_);
        for (auto& rec : exports_) {
            if (rec.cancel_flag) rec.cancel_flag->store(true, std::memory_order_release);
        }
    }
    for (auto& th : export_threads_) {
        if (th.joinable()) th.join();
    }
}

void McpEngine::load_project(Project p, const std::string& title, const std::string& file_path) {
    std::lock_guard<std::mutex> lk(mu_);
    model_.set_project_direct(std::move(p));
    project_title_ = title.empty() ? "Untitled" : title;
    if (!file_path.empty()) project_file_path_ = file_path;
}

Project McpEngine::snapshot_project() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.project();
}

std::string McpEngine::serialize_project_json() const {
    std::lock_guard<std::mutex> lk(mu_);
    SavedDocument doc;
    doc.version = 1;
    doc.project = model_.project();
    return serialize_room(doc);
}

bool McpEngine::set_playhead(double sec, bool playing) {
    std::lock_guard<std::mutex> lk(mu_);
    playhead_ = std::max(0.0, sec);
    playing_ = playing;
    return true;
}

double McpEngine::playhead() const {
    std::lock_guard<std::mutex> lk(mu_);
    return playhead_;
}

bool McpEngine::is_playing() const {
    std::lock_guard<std::mutex> lk(mu_);
    return playing_;
}

std::string McpEngine::project_title() const {
    std::lock_guard<std::mutex> lk(mu_);
    return project_title_;
}

std::string McpEngine::project_file_path() const {
    std::lock_guard<std::mutex> lk(mu_);
    return project_file_path_;
}

void McpEngine::set_ui_state_from_host(const nlohmann::json& state) {
    if (!state.is_object()) return;
    std::lock_guard<std::mutex> lk(mu_);
    for (auto it = state.begin(); it != state.end(); ++it) {
        ui_state_[it.key()] = it.value();
    }
}

nlohmann::json McpEngine::ui_state() const {
    std::lock_guard<std::mutex> lk(mu_);
    return ui_state_;
}

void McpEngine::set_samples_dir(const std::string& dir) {
    std::lock_guard<std::mutex> lk(mu_);
    samples_dir_ = dir;
}

void McpEngine::set_telemetry_hooks(McpTelemetryHooks hooks) {
    std::lock_guard<std::mutex> lk(mu_);
    telemetry_hooks_ = std::move(hooks);
}

// ============================================================================
// Draft Sandbox Lifecycle (?draft=<token>)
// ============================================================================

std::string McpEngine::open_draft() {
    std::lock_guard<std::mutex> lk(mu_);
    while (drafts_.size() >= kMaxDrafts) {
        auto victim = drafts_.begin();
        for (auto it = drafts_.begin(); it != drafts_.end(); ++it) {
            if (it->second.last_used < victim->second.last_used) victim = it;
        }
        drafts_.erase(victim);
    }
    std::string raw = generate_uuid();
    std::string tok;
    for (char c : raw) if (c != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
    auto [it, _] = drafts_.emplace(tok, DraftSession(tok, model_.project()));
    it->second.last_used = ++draft_tick_;
    return tok;
}

bool McpEngine::has_draft(const std::string& token) const {
    std::lock_guard<std::mutex> lk(mu_);
    return drafts_.count(token) > 0;
}

std::optional<Project> McpEngine::snapshot_draft_project(const std::string& token) const {
    std::lock_guard<std::mutex> lk(mu_);
    auto it = drafts_.find(token);
    if (it == drafts_.end()) return std::nullopt;
    return it->second.model.project();
}

nlohmann::json McpEngine::compute_draft_diff(const std::string& token) const {
    std::lock_guard<std::mutex> lk(mu_);
    return compute_draft_diff_locked(token);
}

nlohmann::json McpEngine::compute_draft_diff_locked(const std::string& token) const {
    auto it = drafts_.find(token);
    if (it == drafts_.end()) return {{"ok", false}, {"error", "Unknown draft token"}};

    const Project& base = it->second.base;
    const Project& cur = it->second.model.project();

    std::unordered_map<std::string, const Clip*> base_map;
    std::unordered_map<std::string, const Clip*> cur_map;
    for (const auto& c : base.clips) base_map[c.id] = &c;
    for (const auto& c : cur.clips) cur_map[c.id] = &c;

    nlohmann::json removed = nlohmann::json::array();
    nlohmann::json added = nlohmann::json::array();
    nlohmann::json modified = nlohmann::json::array();

    for (const auto& c : base.clips) {
        if (!cur_map.count(c.id)) {
            removed.push_back({{"id", c.id}, {"name", base.clip_name(c)}, {"kind", "clip"}, {"track", base.track_name(c.track_id)}, {"start", round3(c.start)}});
        }
    }
    for (const auto& c : cur.clips) {
        auto bit = base_map.find(c.id);
        if (bit == base_map.end()) {
            added.push_back({{"id", c.id}, {"name", cur.clip_name(c)}, {"kind", "clip"}, {"track", cur.track_name(c.track_id)}, {"start", round3(c.start)}, {"end", round3(c.end())}});
        } else if (!(*bit->second == c)) {
            nlohmann::json fields = nlohmann::json::array();
            if (std::abs(bit->second->start - c.start) > 1e-6 || bit->second->track_id != c.track_id) fields.push_back("move");
            if (std::abs(bit->second->duration - c.duration) > 1e-6) fields.push_back("trim");
            if (bit->second->grade != c.grade) fields.push_back("grade");
            if (std::abs(bit->second->gain_db - c.gain_db) > 0.05) fields.push_back("audio");
            if (bit->second->transition_in != c.transition_in) fields.push_back("transition");
            if (bit->second->transform != c.transform) fields.push_back("transform");
            if (bit->second->speed != c.speed || bit->second->ramp != c.ramp) fields.push_back("speed");
            if (bit->second->green_screen != c.green_screen || bit->second->mask != c.mask || bit->second->voice_isolation != c.voice_isolation ||
                bit->second->fx_stack != c.fx_stack) fields.push_back("effects");
            if (bit->second->keyframes != c.keyframes) fields.push_back("keyframes");
            if (bit->second->flex_crop != c.flex_crop || bit->second->background_fill != c.background_fill) fields.push_back("layout");
            if (bit->second->multicam_group_id != c.multicam_group_id || bit->second->multicam_angle_index != c.multicam_angle_index) fields.push_back("multicam");
            modified.push_back({{"id", c.id}, {"name", cur.clip_name(c)}, {"changes", fields}, {"fields", fields}});
        }
    }
    // Also surface media asset additions/removals in Draft Diff so "load_demo_media" previews cleanly.
    std::unordered_set<std::string> base_assets;
    for (const auto& a : base.assets) base_assets.insert(a.id);
    for (const auto& a : cur.assets) {
        if (!base_assets.count(a.id)) {
            added.push_back({{"id", a.id}, {"name", a.name}, {"kind", "media"}});
        }
    }

    const auto show_diff = build_magic_show_diff(base, cur);
    SavedDocument base_doc;
    base_doc.version = 1;
    base_doc.project = base;
    SavedDocument cur_doc;
    cur_doc.version = 1;
    cur_doc.project = cur;

    return {
        {"ok", true},
        {"token", token},
        {"calls", it->second.calls},
        {"lastTool", it->second.last_tool},
        {"removed", removed},
        {"added", added},
        {"modified", modified},
        {"planOps", show_diff["planOps"]},
        {"ghostClips", show_diff["ghostClips"]},
        {"baseRoomJson", serialize_room(base_doc)},
        {"finalRoomJson", serialize_room(cur_doc)}
    };
}

bool McpEngine::commit_draft(const std::string& token) {
    std::lock_guard<std::mutex> lk(mu_);
    auto it = drafts_.find(token);
    if (it == drafts_.end()) return false;
    Project final_proj = it->second.model.project();
    model_.mutate([&](Project& p) { p = final_proj; });
    drafts_.erase(it);
    return true;
}

void McpEngine::close_draft(const std::string& token) {
    std::lock_guard<std::mutex> lk(mu_);
    drafts_.erase(token);
}

// ============================================================================
// JSON View Serializers for MCP Responses
// ============================================================================

nlohmann::json McpEngine::asset_to_mcp_json_locked(const MediaAsset& a, bool rich, const Project* project_ctx) const {
    const std::string kind = (a.kind == MediaKind::Audio) ? "audio" : (a.kind == MediaKind::Image ? "image" : "video");
    nlohmann::json d = {{"id", a.id}, {"name", a.name}, {"kind", kind}, {"path", a.path}};
    if (a.kind != MediaKind::Image) d["duration"] = round3(a.duration);
    if (a.kind != MediaKind::Audio) {
        d["width"] = a.width;
        d["height"] = a.height;
    }
    if (a.kind == MediaKind::Video) {
        d["fps"] = round3(a.fps);
        d["has_audio"] = a.has_audio;
        if (a.source_color != SourceColorSpace::Standard) {
            d["source_color"] = source_color_to_string(a.source_color);
        }
    }
    if (project_ctx) {
        nlohmann::json fid = nullptr;
        nlohmann::json fname = nullptr;
        if (project_ctx->folders.has_value()) {
            for (const auto& f : *project_ctx->folders) {
                if (std::find(f.asset_ids.begin(), f.asset_ids.end(), a.id) != f.asset_ids.end()) {
                    fid = f.id;
                    fname = f.name;
                    break;
                }
            }
        }
        bool is_hidden = false;
        if (project_ctx->hidden_media.has_value()) {
            is_hidden = std::find(project_ctx->hidden_media->begin(), project_ctx->hidden_media->end(), a.id)
                != project_ctx->hidden_media->end();
        }
        d["folder_id"] = fid;
        d["folder_name"] = fname;
        d["hidden"] = is_hidden;
    }
    if (rich) {
        if (auto note = load_media_note(a.path)) d["notes"] = *note;
        if (auto tags = get_or_create_scene_tags(a.path, a.kind, a.duration, decoders_, false)) {
            const auto top = tags->top(8);
            if (!top.empty()) d["shows"] = top;
        }
        if (a.kind != MediaKind::Image) {
            const auto tr = get_or_create_transcript(a.path, false);
            if (tr.transcript.has_value()) {
                d["speech"] = !tr.transcript->empty();
                if (!tr.transcript->empty()) {
                    std::string txt = tr.transcript->full_text();
                    if (txt.size() > 120) txt = txt.substr(0, 120) + "...";
                    d["says"] = txt;
                }
            }
        }
    }
    return d;
}

nlohmann::json McpEngine::clip_to_mcp_json_locked(const Clip& c, const Project& p) const {
    std::string kind = "video";
    if (c.kind == ClipKind::Audio) kind = "audio";
    else if (c.kind == ClipKind::Image) kind = "image";
    else if (c.kind == ClipKind::Solid) kind = "solid";
    else if (c.kind == ClipKind::Text) kind = "text";

    nlohmann::json d = {
        {"id", c.id},
        {"name", p.clip_name(c)},
        {"kind", kind},
        {"track", p.track_name(c.track_id)},
        {"start", round3(c.start)},
        {"end", round3(c.end())},
        {"duration", round3(c.duration)}
    };
    if (clip_uses_source(c.kind)) {
        d["source_start"] = round3(c.source_start);
        d["asset_id"] = c.asset_id.value_or("");
    } else if (c.kind == ClipKind::Image && c.asset_id.has_value()) {
        d["asset_id"] = *c.asset_id;
    }
    if (std::abs(c.speed - 1.0) > 1e-6) d["speed"] = c.speed;
    if (c.is_ramped()) {
        const auto& r = *c.ramp;
        d["speed_ramp"] = {
            {"from", round3(r.in_to)}, {"to", round3(r.out_from)},
            {"ease_in", round3(r.in_to - r.in_from)}, {"ease_out", round3(r.out_to - r.out_from)},
            {"start_speed", r.start_speed}, {"end_speed", r.end_speed}
        };
    }
    if (c.is_reversed()) d["reversed"] = true;
    if (c.is_freeze()) d["freeze_frame"] = true;
    if (c.link_id.has_value()) {
        for (const auto& o : p.clips) {
            if (o.link_id == c.link_id && o.id != c.id) {
                d["linked_to"] = o.id;
                break;
            }
        }
    }
    if (c.kind == ClipKind::Audio || std::abs(c.gain_db) > 1e-6) d["gain_db"] = round3(c.gain_db);
    auto curve_str = [](FadeCurve fc) -> const char* {
        switch (fc) {
            case FadeCurve::EaseIn:  return "easeIn";
            case FadeCurve::EaseOut: return "easeOut";
            case FadeCurve::Smooth:  return "smooth";
            default:                 return "linear";
        }
    };
    if (c.fade_in > 0.0) d["fade_in"] = round3(c.fade_in);
    if (c.fade_in_curve.has_value()) d["fade_in_curve"] = curve_str(*c.fade_in_curve);
    if (c.fade_out > 0.0) d["fade_out"] = round3(c.fade_out);
    if (c.fade_out_curve.has_value()) d["fade_out_curve"] = curve_str(*c.fade_out_curve);
    if (c.transition_in.has_value()) {
        d["transition_in"] = {{"kind", transition_kind_to_string(c.transition_in->kind)}, {"duration", round3(c.transition_in->duration)}};
    }
    if (c.kind == ClipKind::Text) {
        d["text"] = c.text.text;
        nlohmann::json st = {
            {"font", c.text.font_name.empty() ? "System" : c.text.font_name},
            {"size", round3(c.text.size)},
            {"bold", c.text.bold},
            {"color", rgba_to_hex(c.text.color)},
            {"x", round3(c.text.x)},
            {"y", round3(c.text.y)}
        };
        if (c.text.has_animation()) st["animation"] = *c.text.animation;
        if (c.text.animation_duration.has_value()) st["animation_duration"] = round3(*c.text.animation_duration);
        if (c.text.animation_loop.has_value()) st["animation_loop"] = *c.text.animation_loop;
        if (c.text.animation_accent.has_value()) st["animation_accent"] = rgba_to_hex(*c.text.animation_accent);
        if (c.text.secondary_text.has_value() && !c.text.secondary_text->empty()) st["secondary_text"] = *c.text.secondary_text;
        d["style"] = std::move(st);
    }
    if (c.kind == ClipKind::Solid) d["color"] = rgba_to_hex(c.color);
    if (c.transform.has_value() && !c.transform->is_identity()) {
        nlohmann::json tj = {
            {"scale", round3(c.transform->scale)},
            {"x", round3(c.transform->x)},
            {"y", round3(c.transform->y)}
        };
        if (std::abs(c.transform->rotation) > 1e-6) tj["rotation"] = round3(c.transform->rotation);
        if (std::abs(c.transform->scale_x - 1.0) > 1e-6) tj["scale_x"] = round3(c.transform->scale_x);
        if (std::abs(c.transform->scale_y - 1.0) > 1e-6) tj["scale_y"] = round3(c.transform->scale_y);
        if (c.transform->zoom.has_value()) {
            const auto& z = *c.transform->zoom;
            nlohmann::json zj = {{"mode", z.mode}, {"smooth", z.smooth}};
            if (z.from.has_value()) zj["from"] = round3(*z.from);
            if (z.mode != "out") zj["in"] = {round3(z.p1), round3(z.p2)};
            if (z.mode != "in") zj["out"] = {round3(z.p3), round3(z.p4)};
            tj["zoom"] = zj;
        }
        auto axis_json = [](const AxisMove& am) {
            nlohmann::json aj = {{"mode", am.mode}, {"from", round3(am.from)}, {"smooth", am.smooth}};
            if (am.mode != "out") aj["in"] = {round3(am.p1), round3(am.p2)};
            if (am.mode != "in") aj["out"] = {round3(am.p3), round3(am.p4)};
            return aj;
        };
        if (c.transform->x_move.has_value()) tj["x_move"] = axis_json(*c.transform->x_move);
        if (c.transform->y_move.has_value()) tj["y_move"] = axis_json(*c.transform->y_move);
        d["transform"] = tj;
    }
    if (c.mask.has_value()) {
        const auto& m = *c.mask;
        d["mask"] = {
            {"on", m.on}, {"x", round3(m.x)}, {"y", round3(m.y)},
            {"width", round3(m.width)}, {"height", round3(m.height)},
            {"rotation", round3(m.rotation)},
            {"feather", round3(m.feather)}, {"corners", round3(m.corners)},
            {"keep_outside", m.keep_outside},
            {"shadow", round3(m.shadow)}
        };
    }
    if (c.hue_saturation.has_value()) {
        nlohmann::json ranges = nlohmann::json::object();
        for (const auto& [rk, sv] : c.hue_saturation->shifts) {
            if (!sv.is_zero()) ranges[rk] = {{"hue", sv.hue}, {"saturation", sv.saturation}, {"lightness", sv.lightness}};
        }
        d["hue_saturation"] = {{"on", c.hue_saturation->on}, {"ranges", ranges}};
    }
    if (c.levels.has_value()) {
        d["levels"] = {{"on", c.levels->on}, {"black", c.levels->black}, {"white", c.levels->white}, {"midtones", round3(c.levels->mid_point())}};
    }
    if (c.green_screen.has_value()) {
        d["green_screen"] = {
            {"on", c.green_screen->on}, {"screen", c.green_screen->blue ? "blue" : "green"},
            {"threshold", round3(c.green_screen->threshold)}, {"feather", round3(c.green_screen->feather)}
        };
    }
    if (c.drop_shadow.has_value()) {
        const auto& ds = *c.drop_shadow;
        d["drop_shadow"] = {
            {"on", ds.on},
            {"color", {{"r", round3(ds.color.r)}, {"g", round3(ds.color.g)}, {"b", round3(ds.color.b)}, {"a", round3(ds.color.a)}}},
            {"opacity", round3(ds.opacity)},
            {"blur", round3(ds.blur)},
            {"offset_x", round3(ds.offset_x)},
            {"offset_y", round3(ds.offset_y)}
        };
    }
    if (c.voice_isolation.has_value()) {
        d["voice_isolation"] = {{"on", c.voice_isolation->on}, {"amount", c.voice_isolation->amount}};
    }
    if (c.grade.has_value()) {
        const auto& g = *c.grade;
        nlohmann::json gd = nlohmann::json::object();
        if (g.look.has_value()) gd["look"] = *g.look;
        if (std::abs(g.look_intensity - 1.0) > 1e-6) gd["look_intensity"] = round3(g.look_intensity);
        if (g.off) gd["enabled"] = false;
        if (std::abs(g.exposure) > 1e-6) gd["exposure"] = round3(g.exposure);
        if (std::abs(g.contrast) > 1e-6) gd["contrast"] = round3(g.contrast);
        if (std::abs(g.saturation) > 1e-6) gd["saturation"] = round3(g.saturation);
        if (std::abs(g.temperature) > 1e-6) gd["temperature"] = round3(g.temperature);
        if (std::abs(g.tint) > 1e-6) gd["tint"] = round3(g.tint);
        if (std::abs(g.shadows.x) > 1e-6 || std::abs(g.shadows.y) > 1e-6) gd["shadows"] = {{"x", round3(g.shadows.x)}, {"y", round3(g.shadows.y)}};
        if (std::abs(g.midtones.x) > 1e-6 || std::abs(g.midtones.y) > 1e-6) gd["midtones"] = {{"x", round3(g.midtones.x)}, {"y", round3(g.midtones.y)}};
        if (std::abs(g.highlights.x) > 1e-6 || std::abs(g.highlights.y) > 1e-6) gd["highlights"] = {{"x", round3(g.highlights.x)}, {"y", round3(g.highlights.y)}};
        if (std::abs(g.shadows_level) > 1e-6) gd["shadows_level"] = round3(g.shadows_level);
        if (std::abs(g.midtones_level) > 1e-6) gd["midtones_level"] = round3(g.midtones_level);
        if (std::abs(g.highlights_level) > 1e-6) gd["highlights_level"] = round3(g.highlights_level);
        d["grade"] = gd;
    }
    if (c.fx_stack.has_value() && !c.fx_stack->empty()) {
        nlohmann::json fx_arr = nlohmann::json::array();
        for (const auto& fx : *c.fx_stack) {
            nlohmann::json pj = nlohmann::json::object();
            for (const auto& [pk, pv] : fx.params) pj[pk] = round3(pv);
            fx_arr.push_back({
                {"id", fx.id}, {"kind", fx.kind}, {"enabled", fx.enabled},
                {"intensity", round3(fx.intensity)}, {"params", pj}
            });
        }
        d["fx_stack"] = std::move(fx_arr);
    }
    if (c.keyframes.has_value() && !c.keyframes->empty()) {
        nlohmann::json kfj = nlohmann::json::object();
        for (const auto& [prop, pts] : *c.keyframes) {
            if (pts.empty()) continue;
            nlohmann::json parr = nlohmann::json::array();
            for (const auto& pt : pts) {
                nlohmann::json pj = {{"time", round3(pt.time)}, {"value", pt.value}, {"easing", pt.easing}};
                if (pt.handle_out.has_value()) pj["handle_out"] = nlohmann::json::array({(*pt.handle_out)[0], (*pt.handle_out)[1]});
                if (pt.handle_in.has_value()) pj["handle_in"] = nlohmann::json::array({(*pt.handle_in)[0], (*pt.handle_in)[1]});
                parr.push_back(std::move(pj));
            }
            kfj[prop] = std::move(parr);
        }
        if (!kfj.empty()) d["keyframes"] = std::move(kfj);
    }
    if (c.flex_crop.has_value() && !c.flex_crop->is_identity()) {
        const auto& fc = *c.flex_crop;
        d["flex_crop"] = {
            {"top", round3(fc.top)}, {"bottom", round3(fc.bottom)},
            {"left", round3(fc.left)}, {"right", round3(fc.right)},
            {"corner_radius", round3(fc.corner_radius)}
        };
    }
    if (c.background_fill.has_value() && c.background_fill->is_active()) {
        const auto& bf = *c.background_fill;
        d["background_fill"] = {
            {"mode", bf.mode}, {"blur_radius", round3(bf.blur_radius)},
            {"dim", round3(bf.dim)}, {"color", rgba_to_hex(bf.color)}
        };
    }
    if (c.multicam_group_id.has_value() && !c.multicam_group_id->empty()) {
        d["multicam_group_id"] = *c.multicam_group_id;
        if (c.multicam_angle_index.has_value()) d["multicam_angle_index"] = *c.multicam_angle_index;
    }
    if (c.ffmpeg_vf.has_value() && !c.ffmpeg_vf->empty()) {
        d["ffmpeg_vf"] = *c.ffmpeg_vf;
    }
    if (c.ffmpeg_af.has_value() && !c.ffmpeg_af->empty()) {
        d["ffmpeg_af"] = *c.ffmpeg_af;
    }
    return d;
}

nlohmann::json McpEngine::project_to_mcp_json_locked(const Project& p, double ph) const {
    nlohmann::json tracks = nlohmann::json::array();
    for (int i = static_cast<int>(p.video_tracks.size()) - 1; i >= 0; --i) {
        const auto& t = p.video_tracks[static_cast<size_t>(i)];
        tracks.push_back({{"name", "V" + std::to_string(i + 1)}, {"kind", "video"}, {"hidden", t.hidden}, {"locked", t.locked}});
    }
    for (size_t i = 0; i < p.audio_tracks.size(); ++i) {
        const auto& t = p.audio_tracks[i];
        nlohmann::json tj = {
            {"name", "A" + std::to_string(i + 1)}, {"kind", "audio"},
            {"muted", t.muted}, {"solo", t.solo}, {"locked", t.locked}, {"gain_db", round3(t.gain_db)}
        };
        if (t.duck_under.has_value()) {
            const std::string under_name = p.track_name(*t.duck_under);
            if (!under_name.empty()) {
                tj["duck_under"] = under_name;
                tj["duck_db"] = round3(t.duck_db);
            }
        }
        tracks.push_back(std::move(tj));
    }

    std::vector<const Clip*> sorted;
    for (const auto& c : p.clips) sorted.push_back(&c);
    std::sort(sorted.begin(), sorted.end(), [&](const Clip* a, const Clip* b) {
        const std::string ta = p.track_name(a->track_id);
        const std::string tb = p.track_name(b->track_id);
        return std::tie(ta, a->start) < std::tie(tb, b->start);
    });
    nlohmann::json clips_j = nlohmann::json::array();
    for (const auto* c : sorted) clips_j.push_back(clip_to_mcp_json_locked(*c, p));

    nlohmann::json markers_j = nlohmann::json::array();
    if (p.markers.has_value()) {
        for (const auto& m : *p.markers) {
            markers_j.push_back({{"id", m.id}, {"time", round3(m.time)}, {"name", m.name}, {"color", m.tint}});
        }
    }

    nlohmann::json in_out = nullptr;
    if (p.in_point.has_value() || p.out_point.has_value()) {
        in_out = {
            {"in", p.in_point.has_value() ? nlohmann::json(round3(*p.in_point)) : nlohmann::json(nullptr)},
            {"out", p.out_point.has_value() ? nlohmann::json(round3(*p.out_point)) : nlohmann::json(nullptr)}
        };
    }

    nlohmann::json cap_fixes_j = nlohmann::json::object();
    if (p.caption_fixes.has_value()) {
        for (const auto& [fk, fv] : *p.caption_fixes) cap_fixes_j[fk] = fv;
    }

    nlohmann::json cap_j = nullptr;
    if (p.captions.has_value()) {
        nlohmann::json cids = nlohmann::json::array();
        for (const auto& c : p.clips) if (c.captioned.value_or(false)) cids.push_back(c.id);
        nlohmann::json ovs = nlohmann::json::array();
        for (const auto& ov : p.captions->overrides) {
            ovs.push_back({{"at", round3(ov.time)}, {"text", ov.text}});
        }
        cap_j = {
            {"hidden", p.captions->hidden},
            {"size", p.captions->style.size},
            {"position", p.captions->style.y},
            {"highlight", p.captions->style.highlight},
            {"clip_ids", cids},
            {"overrides", ovs},
            {"fixes", cap_fixes_j}
        };
        auto rgba_j = [](const RGBA& c) {
            return nlohmann::json{{"r", round3(c.r)}, {"g", round3(c.g)}, {"b", round3(c.b)}, {"a", round3(c.a)}};
        };
        if (p.captions->style.text_color.has_value())      cap_j["text_color"] = rgba_j(*p.captions->style.text_color);
        if (p.captions->style.highlight_color.has_value()) cap_j["highlight_color"] = rgba_j(*p.captions->style.highlight_color);
        cap_j["outline"] = p.captions->style.outline;
        cap_j["outline_width"] = p.captions->style.outline
            ? round3(p.captions->style.outline_width.value_or(5.0))
            : 0.0;
        if (p.captions->style.outline_color.has_value())   cap_j["outline_color"] = rgba_j(*p.captions->style.outline_color);
        if (p.captions->style.preset.has_value())          cap_j["preset"] = *p.captions->style.preset;
        if (p.captions->style.motion.has_value())          cap_j["motion"] = *p.captions->style.motion;
        if (p.captions->style.anchor.has_value())          cap_j["anchor"] = *p.captions->style.anchor;
        if (p.captions->style.pill_bg.has_value())         cap_j["pill_bg"] = *p.captions->style.pill_bg;
        if (p.captions->style.pill_color.has_value())      cap_j["pill_color"] = rgba_j(*p.captions->style.pill_color);
        if (p.captions->style.pill_radius.has_value())     cap_j["pill_radius"] = round3(*p.captions->style.pill_radius);
        if (p.captions->style.bilingual_enabled.has_value()) {
            cap_j["bilingual_enabled"] = *p.captions->style.bilingual_enabled;
            cap_j["source_fingerprint"] = compute_captions_source_fingerprint(p);
            cap_j["translation_stale"] = is_bilingual_translation_stale(p);
        }
        if (p.captions->style.bilingual_lines.has_value() && !p.captions->style.bilingual_lines->empty()) {
            nlohmann::json bl = nlohmann::json::object();
            for (const auto& [bk, bv] : *p.captions->style.bilingual_lines) bl[bk] = bv;
            cap_j["bilingual_lines"] = std::move(bl);
        }
        if (p.captions->style.translation_fingerprint.has_value()) {
            cap_j["translation_fingerprint"] = *p.captions->style.translation_fingerprint;
        }
    }

    nlohmann::json mc_groups_j = nlohmann::json::array();
    if (p.multicam_groups.has_value()) {
        for (const auto& g : *p.multicam_groups) {
            nlohmann::json angs = nlohmann::json::array();
            for (const auto& a : g.angles) {
                angs.push_back({
                    {"angle_index", a.angle_index}, {"asset_id", a.asset_id}, {"name", a.name},
                    {"offset_sec", std::round(a.offset_sec * 10000.0) / 10000.0},
                    {"confidence", round3(a.confidence)}, {"muted", a.muted}
                });
            }
            mc_groups_j.push_back({
                {"id", g.id}, {"name", g.name}, {"sync_method", g.sync_method}, {"angles", angs}
            });
        }
    }

    nlohmann::json folders_j = nlohmann::json::array();
    if (p.folders.has_value()) {
        for (const auto& f : *p.folders) {
            folders_j.push_back({{"id", f.id}, {"name", f.name}, {"assetIDs", f.asset_ids}});
        }
    }
    nlohmann::json hidden_j = nlohmann::json::array();
    if (p.hidden_media.has_value()) {
        for (const auto& hid : *p.hidden_media) hidden_j.push_back(hid);
    }

    return {
        {"name", project_title_},
        {"sequence", {{"width", p.width}, {"height", p.height}, {"fps", p.fps}, {"hdr", p.hdr.value_or(false)}, {"duration", round3(p.duration())}}},
        {"playhead", round3(ph)},
        {"tracks", tracks},
        {"clips", clips_j},
        {"markers", markers_j},
        {"in_out", in_out},
        {"captions", cap_j},
        {"folders", folders_j},
        {"hidden_media", hidden_j},
        {"caption_fixes", cap_fixes_j},
        {"multicam_groups", mc_groups_j},
        {"master_ffmpeg_vf", p.master_ffmpeg_vf.has_value() ? nlohmann::json(*p.master_ffmpeg_vf) : nlohmann::json(nullptr)},
        {"master_ffmpeg_af", p.master_ffmpeg_af.has_value() ? nlohmann::json(*p.master_ffmpeg_af) : nlohmann::json(nullptr)},
        {"subtitle_render_engine", p.subtitle_render_engine.value_or("native")}
    };
}

// ============================================================================
// JSON-RPC 2.0 Dispatcher & All 44 Tools Execution
// ============================================================================

McpEngine::DispatchResult McpEngine::dispatch_jsonrpc(
    const nlohmann::json& req,
    const std::string& client_name,
    const std::string& draft_token
) {
    DispatchResult res;
    if (!req.contains("id") || req["id"].is_null()) {
        res.is_notification = true;
        return res;
    }
    if (auto hs = handle_handshake(req)) {
        res.response = std::move(*hs);
        return res;
    }

    const nlohmann::json id = req["id"];
    const std::string method = req.value("method", "");
    const nlohmann::json params = (req.contains("params") && req["params"].is_object())
        ? req["params"] : nlohmann::json::object();

    if (method != "tools/call") {
        res.response = jsonrpc_error(id, -32601, "Method not found");
        return res;
    }

    const std::string tool_name = params.value("name", "");
    const nlohmann::json args = (params.contains("arguments") && params["arguments"].is_object())
        ? params["arguments"] : nlohmann::json::object();

    std::unique_lock<std::mutex> lk(mu_);
    struct ActiveLockGuard {
        std::unique_lock<std::mutex>*& slot;
        ActiveLockGuard(std::unique_lock<std::mutex>*& s, std::unique_lock<std::mutex>* cur) : slot(s) { slot = cur; }
        ~ActiveLockGuard() { slot = nullptr; }
    } active_lock_guard(active_mu_lock_, &lk);
    DraftSession* draft = nullptr;
    if (!draft_token.empty()) {
        auto it = drafts_.find(draft_token);
        if (it == drafts_.end()) {
            res.response = {{"jsonrpc", "2.0"}, {"id", id}, {"result", tool_failure("This Magic edit was stopped or has finished. Stop now.")}};
            return res;
        }
        draft = &it->second;
    }

    try {
        nlohmann::json content = execute_tool_locked(tool_name, args, client_name, draft, res);
        res.response = {{"jsonrpc", "2.0"}, {"id", id}, {"result", {{"content", std::move(content)}, {"isError", false}}}};
    } catch (const ToolError& e) {
        res.response = {{"jsonrpc", "2.0"}, {"id", id}, {"result", tool_failure(e.what())}};
    } catch (const std::exception& e) {
        res.response = {{"jsonrpc", "2.0"}, {"id", id}, {"result", tool_failure(e.what())}};
    }
    return res;
}

nlohmann::json McpEngine::call_tool(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    const std::string& draft_token
) {
    nlohmann::json req = {
        {"jsonrpc", "2.0"},
        {"id", 1},
        {"method", "tools/call"},
        {"params", {{"name", name}, {"arguments", args}}}
    };
    auto r = dispatch_jsonrpc(req, client_name, draft_token);
    return r.response.value("result", nlohmann::json::object());
}

nlohmann::json McpEngine::execute_tool_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();
    if (draft) {
        draft->calls += 1;
        draft->last_tool = name;
        draft->last_used = ++draft_tick_;
    }

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };

    auto clips_json_by_ids = [&](const std::vector<std::string>& ids) {
        nlohmann::json arr = nlohmann::json::array();
        const Project& cur = active.project();
        for (const auto& cid : ids) {
            if (const auto* c = cur.find_clip(cid)) arr.push_back(clip_to_mcp_json_locked(*c, cur));
        }
        return arr;
    };

    (void)clips_json_by_ids;

    if (auto out = dispatch_timeline_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_media_ai_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_effects_export_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_v190_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_v200_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);

    // ---- 1. get_project ----
    if (name == "get_project") {
        return json_content(project_to_mcp_json_locked(p, draft ? draft->playhead : playhead_));
    }

    // ---- 28. playback ----
    if (name == "playback") {
        const std::string action = args.value("action", "");
        if (draft) {
            if (action == "seek") draft->playhead = std::max(0.0, req_num(args, "time"));
            std::ostringstream oss;
            oss << "Playhead at " << std::fixed << std::setprecision(3) << draft->playhead
                << "s. Playback is off while making a Magic edit; use get_frame to see the cut.";
            return text_content(oss.str());
        }
        if (action == "play") {
            playing_ = true;
            meta.playback_changed = true;
            meta.playback_action = "play";
            meta.playback_time = playhead_;
        } else if (action == "pause") {
            playing_ = false;
            meta.playback_changed = true;
            meta.playback_action = "pause";
            meta.playback_time = playhead_;
        } else if (action == "seek") {
            playhead_ = std::max(0.0, req_num(args, "time"));
            meta.playback_changed = true;
            meta.playback_action = "seek";
            meta.playback_time = playhead_;
        } else {
            throw ToolError("action is play, pause or seek.");
        }
        std::ostringstream oss;
        oss << "Playhead at " << std::fixed << std::setprecision(3) << playhead_ << "s, " << (playing_ ? "playing." : "paused.");
        return text_content(oss.str());
    }

    // ---- 29. history ----
    if (name == "history") {
        const std::string action = args.value("action", "");
        if (action == "undo") {
            if (!active.can_undo()) throw ToolError("Nothing to undo.");
            active.undo();
            if (!draft) meta.live_project_mutated = true;
        } else if (action == "redo") {
            if (!active.can_redo()) throw ToolError("Nothing to redo.");
            active.redo();
            if (!draft) meta.live_project_mutated = true;
        } else {
            throw ToolError("action is undo or redo.");
        }
        return text_content("Done. " + std::to_string(active.project().clips.size()) + " clips on the timeline.");
    }

    // ---- 31. save_project ----
    if (name == "save_project") {
        not_in_draft();
        std::string target_path = project_file_path_;
        if (args.contains("path") && args["path"].is_string()) {
            std::string req_p = trim_str(args["path"].get<std::string>());
            if (!req_p.empty()) {
                const std::string ext = to_lower(fs::path(utf8_to_path(req_p)).extension().string());
                if (ext != ".room" && ext != ".dcut") {
                    req_p += ".room";
                }
                target_path = req_p;
            }
        }
        if (target_path.empty()) {
            throw ToolError("Pass `path` (e.g. D:/Projects/demo.room or demo.dcut) to save a new project.");
        }
        const fs::path tp = utf8_to_path(target_path);
        std::error_code ec;
        if (tp.has_parent_path()) fs::create_directories(tp.parent_path(), ec);
        SavedDocument doc;
        doc.version = 1;
        doc.project = active.project();
        save_room_file(target_path, std::move(doc));
        project_file_path_ = path_to_generic_utf8(tp);
        project_title_ = path_to_utf8(tp.filename());
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;
        return json_content({{"saved", true}, {"path", project_file_path_}, {"title", project_title_}});
    }

    // ---- 45. new_project ----
    if (name == "new_project") {
        not_in_draft();
        Project np = Project::make_default();
        if (args.contains("width") && args["width"].is_number()) {
            const int w = args["width"].get<int>();
            if (w < 16 || w > 8192) throw ToolError("width is 16..8192.");
            np.width = w;
            np.settings_locked = true;
        }
        if (args.contains("height") && args["height"].is_number()) {
            const int h = args["height"].get<int>();
            if (h < 16 || h > 8192) throw ToolError("height is 16..8192.");
            np.height = h;
            np.settings_locked = true;
        }
        if (auto f = opt_num(args, "fps")) {
            np.fps = standard_fps(*f);
            np.settings_locked = true;
        }
        if (args.contains("hdr") && args["hdr"].is_boolean()) {
            if (args["hdr"].get<bool>()) np.hdr = true; else np.hdr.reset();
        }
        const std::string title = trim_str(args.value("title", "Untitled.room"));
        active.set_project_direct(std::move(np));
        active.clear_history();
        playhead_ = 0.0;
        playing_ = false;
        project_title_ = title.empty() ? "Untitled.room" : title;
        project_file_path_.clear();
        ui_state_["selected_clip_id"] = nullptr;

        meta.live_project_mutated = true;
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;
        meta.playback_changed = true;
        meta.playback_action = "seek";
        meta.playback_time = 0.0;
        meta.ui_changed = true;
        meta.ui_patch["selected_clip_id"] = nullptr;
        return json_content(project_to_mcp_json_locked(active.project(), playhead_));
    }

    // ---- 46. open_project ----
    if (name == "open_project") {
        not_in_draft();
        const std::string path = trim_str(args.value("path", ""));
        if (path.empty()) throw ToolError("path is required.");
        const fs::path fp = utf8_to_path(path);
        if (!fs::exists(fp)) throw ToolError("Project file not found: " + path);
        SavedDocument doc = load_room_file(path);
        active.set_project_direct(std::move(doc.project));
        active.clear_history();
        playhead_ = 0.0;
        playing_ = false;
        project_file_path_ = path_to_generic_utf8(fp);
        project_title_ = path_to_utf8(fp.filename());
        ui_state_["selected_clip_id"] = nullptr;

        meta.live_project_mutated = true;
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;
        meta.playback_changed = true;
        meta.playback_action = "seek";
        meta.playback_time = 0.0;
        meta.ui_changed = true;
        meta.ui_patch["selected_clip_id"] = nullptr;
        return json_content(project_to_mcp_json_locked(active.project(), playhead_));
    }

    // ---- 53. draft_session ----
    if (name == "draft_session") {
        not_in_draft();
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action == "open") {
            while (drafts_.size() >= kMaxDrafts) {
                auto victim = drafts_.begin();
                for (auto it = drafts_.begin(); it != drafts_.end(); ++it) {
                    if (it->second.last_used < victim->second.last_used) victim = it;
                }
                drafts_.erase(victim);
            }
            std::string raw = generate_uuid();
            std::string tok;
            for (char ch : raw) if (ch != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
            auto [it, _] = drafts_.emplace(tok, DraftSession(tok, model_.project()));
            it->second.last_used = ++draft_tick_;
            return json_content({
                {"ok", true},
                {"token", tok},
                {"endpoint_query", "?draft=" + tok},
                {"active_drafts", drafts_.size()}
            });
        }
        if (action == "list") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& [tok, ds] : drafts_) {
                arr.push_back({{"token", tok}, {"calls", ds.calls}, {"last_tool", ds.last_tool}, {"clips", ds.model.project().clips.size()}});
            }
            return json_content({{"drafts", arr}});
        }
        const std::string tok = trim_str(args.value("token", ""));
        if (tok.empty()) throw ToolError("token is required for " + action + ".");
        if (action == "diff") {
            return json_content(compute_draft_diff_locked(tok));
        }
        if (action == "commit") {
            auto it = drafts_.find(tok);
            if (it == drafts_.end()) throw ToolError("Unknown draft token: " + tok);
            const auto diff = compute_draft_diff_locked(tok);
            Project final_proj = it->second.model.project();
            model_.mutate([&](Project& q) { q = final_proj; });
            drafts_.erase(it);
            meta.live_project_mutated = true;
            return json_content({{"committed", true}, {"token", tok}, {"diff", diff}});
        }
        if (action == "discard") {
            const size_t erased = drafts_.erase(tok);
            if (erased == 0) throw ToolError("Unknown draft token: " + tok);
            return json_content({{"discarded", true}, {"token", tok}, {"active_drafts", drafts_.size()}});
        }
        throw ToolError("action is open, diff, commit, discard or list.");
    }

    // ---- 54. set_ui_state ----
    if (name == "set_ui_state") {
        not_in_draft();
        nlohmann::json patch = nlohmann::json::object();

        if (args.contains("selected_clip_id")) {
            if (args["selected_clip_id"].is_null()) {
                patch["selected_clip_id"] = nullptr;
            } else if (args["selected_clip_id"].is_string()) {
                const std::string raw_id = trim_str(args["selected_clip_id"].get<std::string>());
                if (raw_id.empty() || to_lower(raw_id) == "none") {
                    patch["selected_clip_id"] = nullptr;
                } else {
                    const std::string qu = to_upper(raw_id);
                    const Clip* found = nullptr;
                    for (const auto& c : p.clips) if (to_upper(c.id) == qu) { found = &c; break; }
                    if (!found) throw ToolError("No clip with id " + raw_id + ".");
                    patch["selected_clip_id"] = found->id;
                }
            }
        }
        if (args.contains("tool") && args["tool"].is_string()) {
            const std::string v = to_lower(trim_str(args["tool"].get<std::string>()));
            if (v == "select") {
                patch["tool"] = "select";
                patch["active_tool"] = "select";
            } else if (v == "blade" || v == "razor") {
                patch["tool"] = "blade";
                patch["active_tool"] = "razor";
            } else if (v == "slip") {
                patch["tool"] = "slip";
                patch["active_tool"] = "slip";
            } else {
                throw ToolError("tool is select, blade, razor or slip.");
            }
        }
        if (args.contains("active_tool") && args["active_tool"].is_string()) {
            const std::string v = to_lower(trim_str(args["active_tool"].get<std::string>()));
            if (v == "select") {
                patch["active_tool"] = "select";
                patch["tool"] = "select";
            } else if (v == "razor" || v == "blade") {
                patch["active_tool"] = "razor";
                patch["tool"] = "blade";
            } else if (v == "slip") {
                patch["active_tool"] = "slip";
                patch["tool"] = "slip";
            } else {
                throw ToolError("active_tool is select, razor or slip.");
            }
        }
        if (args.contains("theme") && args["theme"].is_string()) {
            const std::string v = to_lower(args["theme"].get<std::string>());
            if (v != "dark" && v != "grey" && v != "amber" && v != "light" && v != "system") {
                throw ToolError("theme is dark, grey, amber, light or system.");
            }
            patch["theme"] = v;
        }
        if (args.contains("language") && args["language"].is_string()) {
            const std::string raw = to_lower(trim_str(args["language"].get<std::string>()));
            std::string norm;
            if (raw == "en" || raw == "en-us" || raw == "en-gb" || raw == "english") norm = "en";
            else if (raw == "zh" || raw == "zh-cn" || raw == "zh_cn" || raw == "zh-hans" || raw == "cn" || raw == "chinese") norm = "zh-CN";
            else if (raw == "ja" || raw == "ja-jp" || raw == "jp" || raw == "japanese") norm = "ja";
            else if (raw == "fr" || raw == "fr-fr" || raw == "french") norm = "fr";
            else if (raw == "de" || raw == "de-de" || raw == "german") norm = "de";
            else if (raw == "ko" || raw == "ko-kr" || raw == "kr" || raw == "korean") norm = "ko";
            else throw ToolError("language is en, zh-CN, ja, fr, de or ko.");
            patch["language"] = norm;
        }
        if (args.contains("strip_mode") && args["strip_mode"].is_boolean()) patch["strip_mode"] = args["strip_mode"].get<bool>();
        if (args.contains("snap") && args["snap"].is_boolean()) patch["snap"] = args["snap"].get<bool>();
        if (args.contains("sticky") && args["sticky"].is_boolean()) patch["sticky"] = args["sticky"].get<bool>();
        if (args.contains("media_filter") && args["media_filter"].is_string()) {
            const std::string v = to_lower(args["media_filter"].get<std::string>());
            if (v != "all" && v != "video" && v != "image" && v != "audio") throw ToolError("media_filter is all, video, image or audio.");
            patch["media_filter"] = v;
        }
        if (args.contains("active_folder")) {
            if (args["active_folder"].is_null()) {
                patch["active_folder"] = nullptr;
            } else if (args["active_folder"].is_string()) {
                const std::string v = trim_str(args["active_folder"].get<std::string>());
                if (v.empty() || to_lower(v) == "none" || to_lower(v) == "all") patch["active_folder"] = nullptr;
                else patch["active_folder"] = v;
            }
        }
        if (args.contains("show_hidden_media") && args["show_hidden_media"].is_boolean()) {
            patch["show_hidden_media"] = args["show_hidden_media"].get<bool>();
        }
        if (args.contains("search_query") && args["search_query"].is_string()) {
            patch["search_query"] = args["search_query"].get<std::string>();
        }
        if (args.contains("modal") && args["modal"].is_string()) {
            const std::string v = to_lower(args["modal"].get<std::string>());
            if (v != "none" && v != "export" && v != "mcp" && v != "magic" && v != "shortcuts" &&
                v != "health" && v != "settings" && v != "cases" && v != "models" &&
                v != "versions" && v != "transcript" && v != "gallery" && v != "multicam") {
                throw ToolError("modal is none, export, mcp, magic, shortcuts, health, settings, cases, models, versions, transcript, gallery or multicam.");
            }
            patch["modal"] = v;
        }
        if (args.contains("scope_mode") && args["scope_mode"].is_string()) {
            const std::string v = to_lower(args["scope_mode"].get<std::string>());
            if (v != "histogram" && v != "waveform" && v != "parade") {
                throw ToolError("scope_mode is histogram, waveform or parade.");
            }
            patch["scope_mode"] = v;
        }
        if (args.contains("show_guides") && args["show_guides"].is_boolean()) {
            patch["show_guides"] = args["show_guides"].get<bool>();
        }
        if (args.contains("show_safe_zones") && args["show_safe_zones"].is_boolean()) {
            patch["show_safe_zones"] = args["show_safe_zones"].get<bool>();
        }
        if (args.contains("time_style") && args["time_style"].is_string()) {
            const std::string v = to_lower(trim_str(args["time_style"].get<std::string>()));
            if (v != "timecode" && v != "seconds") throw ToolError("time_style is timecode or seconds.");
            patch["time_style"] = v;
        }
        if (args.contains("auto_save") && args["auto_save"].is_boolean()) {
            patch["auto_save"] = args["auto_save"].get<bool>();
        }
        if (args.contains("hide_magic") && args["hide_magic"].is_boolean()) {
            patch["hide_magic"] = args["hide_magic"].get<bool>();
        }
        if (args.contains("audio_scrub") && args["audio_scrub"].is_boolean()) {
            patch["audio_scrub"] = args["audio_scrub"].get<bool>();
        }
        if (args.contains("carry_overlays") && args["carry_overlays"].is_boolean()) {
            patch["carry_overlays"] = args["carry_overlays"].get<bool>();
        }
        if (args.contains("fullscreen") && args["fullscreen"].is_boolean()) {
            patch["fullscreen"] = args["fullscreen"].get<bool>();
        }
        if (args.contains("magic_engine") && args["magic_engine"].is_string()) {
            const std::string v = to_lower(trim_str(args["magic_engine"].get<std::string>()));
            if (v != "local" && v != "cli" && v != "api") throw ToolError("magic_engine is local, cli or api.");
            patch["magic_engine"] = v;
        }
        if (args.contains("magic_effort") && args["magic_effort"].is_string()) {
            const std::string v = to_lower(trim_str(args["magic_effort"].get<std::string>()));
            if (v != "low" && v != "medium" && v != "high") throw ToolError("magic_effort is low, medium or high.");
            patch["magic_effort"] = v;
        }
        if (args.contains("toast") && args["toast"].is_string()) {
            patch["toast"] = args["toast"].get<std::string>();
        }
        if (patch.empty()) throw ToolError("Provide at least one UI field to update.");

        for (auto it = patch.begin(); it != patch.end(); ++it) {
            if (it.key() != "toast") ui_state_[it.key()] = it.value();
            meta.ui_patch[it.key()] = it.value();
        }
        if (patch.contains("magic_engine")) magic_config_["engine_mode"] = patch["magic_engine"];
        if (patch.contains("magic_effort")) magic_config_["effort"] = patch["magic_effort"];
        meta.ui_changed = true;
        return json_content({{"applied", patch}, {"ui_state", ui_state_}});
    }

    // ---- 55. get_workspace_state ----
    if (name == "get_workspace_state") {
        const auto& gs = gpu_.summary();
        return json_content({
            {"version", "1.0.0"},
            {"tool_count", tool_definitions().size()},
            {"engine", {
                {"gpu_available", gs.available},
                {"device_name", gs.device_name},
                {"backend_name", gs.backend_name}
            }},
            {"project", {
                {"title", project_title_},
                {"file_path", project_file_path_},
                {"width", p.width},
                {"height", p.height},
                {"fps", p.fps},
                {"hdr", p.hdr.value_or(false)},
                {"duration", round3(p.duration())},
                {"asset_count", p.assets.size()},
                {"clip_count", p.clips.size()},
                {"video_tracks", p.video_tracks.size()},
                {"audio_tracks", p.audio_tracks.size()}
            }},
            {"playback", {
                {"playhead", round3(draft ? draft->playhead : playhead_)},
                {"playing", draft ? false : playing_}
            }},
            {"history", {
                {"can_undo", active.can_undo()},
                {"can_redo", active.can_redo()},
                {"undo_steps", active.undo_count()},
                {"redo_steps", active.redo_count()}
            }},
            {"active_drafts", drafts_.size()},
            {"ui", ui_state_}
        });
    }

    // ---- 56. batch_edit ----
    if (name == "batch_edit") {
        if (in_batch_) throw ToolError("batch_edit cannot be nested inside another batch_edit.");
        if (!args.contains("steps") || !args["steps"].is_array() || args["steps"].empty()) {
            throw ToolError("steps array (1..64 items) is required.");
        }
        const auto& steps = args["steps"];
        if (steps.size() > 64) throw ToolError("batch_edit supports at most 64 steps per call.");
        const bool stop_on_error = args.value("stop_on_error", true);

        const Project rollback_proj = active.project();
        const double rollback_ph = draft ? draft->playhead : playhead_;
        const bool rollback_playing = playing_;
        const nlohmann::json rollback_ui = ui_state_;
        const std::string rollback_title = project_title_;
        const std::string rollback_path = project_file_path_;

        struct BatchGuard {
            bool& flag;
            explicit BatchGuard(bool& f) : flag(f) { flag = true; }
            ~BatchGuard() { flag = false; }
        } guard(in_batch_);

        nlohmann::json results = nlohmann::json::array();
        size_t ok_count = 0;

        for (size_t idx = 0; idx < steps.size(); ++idx) {
            const auto& st = steps[idx];
            if (!st.is_object() || !st.contains("tool") || !st["tool"].is_string()) {
                if (stop_on_error) {
                    active.set_project_direct(rollback_proj);
                    if (draft) draft->playhead = rollback_ph; else { playhead_ = rollback_ph; playing_ = rollback_playing; }
                    ui_state_ = rollback_ui;
                    project_title_ = rollback_title;
                    project_file_path_ = rollback_path;
                    meta.live_project_mutated = false;
                    meta.ui_changed = false;
                    meta.ui_patch = nlohmann::json::object();
                    throw ToolError("batch_edit rolled back at step " + std::to_string(idx) + ": missing tool name.");
                }
                results.push_back({{"step", idx}, {"ok", false}, {"error", "missing tool name"}});
                continue;
            }
            const std::string step_tool = st["tool"].get<std::string>();
            const nlohmann::json step_args = (st.contains("arguments") && st["arguments"].is_object())
                ? st["arguments"] : nlohmann::json::object();
            try {
                auto content = execute_tool_locked(step_tool, step_args, client_name, draft, meta);
                ++ok_count;
                std::string summary;
                if (content.is_array() && !content.empty() && content[0].is_object() && content[0].contains("text")) {
                    summary = content[0]["text"].get<std::string>();
                }
                results.push_back({{"step", idx}, {"tool", step_tool}, {"ok", true}, {"text", summary}});
            } catch (const std::exception& ex) {
                if (stop_on_error) {
                    active.set_project_direct(rollback_proj);
                    if (draft) draft->playhead = rollback_ph; else { playhead_ = rollback_ph; playing_ = rollback_playing; }
                    ui_state_ = rollback_ui;
                    project_title_ = rollback_title;
                    project_file_path_ = rollback_path;
                    meta.live_project_mutated = false;
                    meta.ui_changed = false;
                    meta.ui_patch = nlohmann::json::object();
                    throw ToolError("batch_edit rolled back at step " + std::to_string(idx) + " (" + step_tool + "): " + ex.what());
                }
                results.push_back({{"step", idx}, {"tool", step_tool}, {"ok", false}, {"error", ex.what()}});
            }
        }
        return json_content({
            {"completed", ok_count},
            {"total", steps.size()},
            {"results", results}
        });
    }

    // ---- 65. case_library ----
    if (name == "case_library") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "load") {
            throw ToolError("action is list or load.");
        }

        std::error_code ec;
        auto resolve_cases_dir = [&]() -> fs::path {
            if (!samples_dir_.empty()) {
                const fs::path cand = utf8_to_path(samples_dir_).parent_path() / "cases";
                if (fs::exists(cand / "catalog.json", ec)) return fs::weakly_canonical(cand, ec);
            }
            fs::path cur_dir = fs::current_path(ec);
            for (int up = 0; up < 7 && !cur_dir.empty(); ++up) {
                const fs::path cand = cur_dir / "samples" / "cases";
                if (fs::exists(cand / "catalog.json", ec)) return fs::weakly_canonical(cand, ec);
                if (!cur_dir.has_parent_path() || cur_dir.parent_path() == cur_dir) break;
                cur_dir = cur_dir.parent_path();
            }
            return {};
        };

        const fs::path cases_dir = resolve_cases_dir();
        if (cases_dir.empty()) {
            throw ToolError("Built-in case library directory (samples/cases/catalog.json) not found.");
        }

        std::ifstream cat_ifs(cases_dir / "catalog.json", std::ios::binary);
        if (!cat_ifs) throw ToolError("Failed to read samples/cases/catalog.json.");
        std::ostringstream cat_oss;
        cat_oss << cat_ifs.rdbuf();
        nlohmann::json catalog;
        try {
            catalog = nlohmann::json::parse(cat_oss.str());
        } catch (const std::exception& ex) {
            throw ToolError(std::string("Invalid catalog.json: ") + ex.what());
        }
        const auto& cases_arr = (catalog.contains("cases") && catalog["cases"].is_array())
            ? catalog["cases"] : nlohmann::json::array();

        if (action == "list") {
            nlohmann::json items = nlohmann::json::array();
            for (const auto& item : cases_arr) {
                if (!item.is_object()) continue;
                items.push_back({
                    {"id", item.value("id", "")},
                    {"aspect", item.value("aspect", "16:9")},
                    {"width", item.value("width", 1920)},
                    {"height", item.value("height", 1080)},
                    {"fps", item.value("fps", 30)},
                    {"durationSec", item.value("durationSec", 0.0)},
                    {"author", item.value("author", "")},
                    {"category", item.value("category", "")},
                    {"title", item.contains("title") ? item["title"] : nlohmann::json::object()},
                    {"subtitle", item.contains("subtitle") ? item["subtitle"] : nlohmann::json::object()},
                    {"prompt", item.value("prompt", "")},
                    {"highlights", item.contains("highlights") ? item["highlights"] : nlohmann::json::array()},
                    {"clipCount", item.value("clipCount", 0)},
                    {"assetCount", item.value("assetCount", 0)},
                    {"recommendedExport", item.value("recommendedExport", "")}
                });
            }
            return json_content({
                {"count", items.size()},
                {"cases_dir", path_to_generic_utf8(cases_dir)},
                {"cases", items}
            });
        }

        // action == "load"
        const std::string req_id = trim_str(args.value("case_id", ""));
        if (req_id.empty()) throw ToolError("case_id is required when action is load.");
        const bool animate = args.value("animate", false);

        const nlohmann::json* matched = nullptr;
        for (const auto& item : cases_arr) {
            if (item.is_object() && item.value("id", "") == req_id) {
                matched = &item;
                break;
            }
        }
        if (!matched) throw ToolError("Unknown case_id: " + req_id);

        const std::string tpl_rel = matched->value("template", "templates/" + req_id + ".room.json");
        const fs::path tpl_path = cases_dir / utf8_to_path(tpl_rel);
        std::ifstream tpl_ifs(tpl_path, std::ios::binary);
        if (!tpl_ifs) throw ToolError("Case template file not found: " + path_to_generic_utf8(tpl_path));
        std::ostringstream tpl_oss;
        tpl_oss << tpl_ifs.rdbuf();
        std::string raw_room = tpl_oss.str();

        const std::string cases_media_dir = path_to_generic_utf8(cases_dir / "media");
        fs::path demo_media_p = !samples_dir_.empty()
            ? utf8_to_path(samples_dir_)
            : (cases_dir.parent_path() / "media");
        if (!fs::exists(demo_media_p, ec)) demo_media_p = cases_dir.parent_path() / "media";
        const std::string demo_media_dir = path_to_generic_utf8(fs::weakly_canonical(demo_media_p, ec));

        auto replace_all = [](std::string& str, const std::string& from, const std::string& to) {
            if (from.empty()) return;
            size_t pos = 0;
            while ((pos = str.find(from, pos)) != std::string::npos) {
                str.replace(pos, from.size(), to);
                pos += to.size();
            }
        };
        replace_all(raw_room, "{{CASES_MEDIA}}", cases_media_dir);
        replace_all(raw_room, "{{DEMO_MEDIA}}", demo_media_dir);

        SavedDocument doc = parse_room(raw_room);
        doc.project.sanitize();

        mutate([&](Project& q) {
            q = doc.project;
        });

        std::string display_title = req_id + ".room";
        if (matched->contains("title") && (*matched)["title"].is_object() && (*matched)["title"].contains("en")) {
            display_title = (*matched)["title"]["en"].get<std::string>();
        }
        if (!draft) {
            project_title_ = req_id + ".room";
            project_file_path_.clear();
            playhead_ = 0.0;
            meta.project_meta_changed = true;
            meta.project_title = project_title_;
            meta.project_file_path = "";
        }

        const Project& cur = active.project();
        return json_content({
            {"loaded", true},
            {"case_id", req_id},
            {"title", display_title},
            {"animate", animate},
            {"clips", cur.clips.size()},
            {"assets", cur.assets.size()},
            {"width", cur.width},
            {"height", cur.height},
            {"fps", cur.fps},
            {"hdr", cur.hdr.value_or(false)},
            {"duration", round3(cur.duration())}
        });
    }

    // ---- 67. magic_director ----
    if (name == "magic_director") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "plan" && action != "run" && action != "compile_slots" &&
            action != "get_config" && action != "set_config") {
            throw ToolError("action is plan, run, compile_slots, get_config or set_config.");
        }

        if (action == "get_config") {
            return json_content({
                {"action", "get_config"},
                {"config", magic_config_},
                {"magic_engine", ui_state_.value("magic_engine", "local")},
                {"magic_effort", ui_state_.value("magic_effort", "medium")}
            });
        }

        if (action == "set_config") {
            not_in_draft();
            nlohmann::json applied = nlohmann::json::object();
            if (args.contains("engine_mode") && args["engine_mode"].is_string()) {
                const std::string v = to_lower(trim_str(args["engine_mode"].get<std::string>()));
                if (v != "local" && v != "cli" && v != "api") throw ToolError("engine_mode is local, cli or api.");
                magic_config_["engine_mode"] = v;
                ui_state_["magic_engine"] = v;
                meta.ui_patch["magic_engine"] = v;
                meta.ui_changed = true;
                applied["engine_mode"] = v;
            }
            if (args.contains("effort") && args["effort"].is_string()) {
                const std::string v = to_lower(trim_str(args["effort"].get<std::string>()));
                if (v != "low" && v != "medium" && v != "high") throw ToolError("effort is low, medium or high.");
                magic_config_["effort"] = v;
                ui_state_["magic_effort"] = v;
                meta.ui_patch["magic_effort"] = v;
                meta.ui_changed = true;
                applied["effort"] = v;
            }
            if (args.contains("model") && args["model"].is_string()) {
                const std::string v = trim_str(args["model"].get<std::string>());
                magic_config_["model"] = v;
                applied["model"] = v;
            }
            if (args.contains("base_url") && args["base_url"].is_string()) {
                const std::string v = trim_str(args["base_url"].get<std::string>());
                magic_config_["base_url"] = v;
                applied["base_url"] = v;
            }
            if (applied.empty()) throw ToolError("Provide engine_mode, effort, model or base_url for set_config.");
            return json_content({
                {"action", "set_config"},
                {"ok", true},
                {"applied", applied},
                {"config", magic_config_}
            });
        }

        MagicContext mctx;
        mctx.playhead = opt_num(args, "playhead").value_or(draft ? draft->playhead : playhead_);
        if (args.contains("selected_clip_id") && args["selected_clip_id"].is_string()) {
            mctx.selected_clip_id = trim_str(args["selected_clip_id"].get<std::string>());
        } else if (ui_state_.contains("selected_clip_id") && ui_state_["selected_clip_id"].is_string()) {
            mctx.selected_clip_id = ui_state_["selected_clip_id"].get<std::string>();
        }
        mctx.effort = (args.contains("effort") && args["effort"].is_string())
            ? to_lower(trim_str(args["effort"].get<std::string>()))
            : magic_config_.value("effort", "medium");

        MagicFastPathPlan plan;
        if (action == "compile_slots") {
            if (!args.contains("slots")) throw ToolError("slots JSON object is required for compile_slots.");
            const std::string slots_str = args["slots"].is_string()
                ? args["slots"].get<std::string>() : args["slots"].dump();
            plan = compile_structured_intent_slots(p, slots_str, mctx);
        } else {
            const std::string prompt = args.contains("prompt") && args["prompt"].is_string()
                ? trim_str(args["prompt"].get<std::string>()) : "";
            if (prompt.empty()) throw ToolError("prompt is required for magic_director plan/run.");
            plan = plan_magic_fast_path(p, prompt, mctx);
        }

        nlohmann::json steps_j = nlohmann::json::array();
        for (const auto& s : plan.steps) {
            steps_j.push_back({
                {"tool", s.tool},
                {"arguments", s.arguments},
                {"swarmZone", s.swarm_zone},
                {"swarmLabel", s.swarm_label}
            });
        }
        const nlohmann::json dag_j = magic_dag_to_json(plan.dag_tasks);

        const bool should_exec = (action == "run") || args.value("execute", false);
        nlohmann::json resp = {
            {"action", action},
            {"matched", plan.matched},
            {"route", plan.route},
            {"summary", plan.summary},
            {"effort", plan.effort},
            {"mutates_project", plan.mutates_project},
            {"resolved_mentions", plan.resolved_mentions},
            {"steps", steps_j},
            {"dag", dag_j},
            {"executed", false}
        };

        if (should_exec && plan.matched && (!plan.steps.empty() || !plan.dag_tasks.empty())) {
            if (in_batch_) throw ToolError("magic_director execute cannot nest inside batch_edit.");
            // Build topological execution list from DAG tasks when available, else fall back to linear steps.
            struct ExecStep { std::string tool; nlohmann::json args; };
            std::vector<ExecStep> exec_list;
            std::vector<MagicDagTask> sorted_dag;
            if (!plan.dag_tasks.empty() && toposort_magic_dag(plan.dag_tasks, sorted_dag)) {
                exec_list.reserve(sorted_dag.size());
                for (const auto& dt : sorted_dag) {
                    exec_list.push_back({dt.tool, dt.args});
                }
            } else {
                exec_list.reserve(plan.steps.size());
                for (const auto& s : plan.steps) {
                    exec_list.push_back({s.tool, s.arguments});
                }
            }

            for (const auto& st : exec_list) {
                if (st.tool == "magic_director" || st.tool == "batch_edit" || st.tool == "draft_session") {
                    throw ToolError("magic_director cannot execute nested " + st.tool + ".");
                }
            }

            const EditorModel rollback_model = active;
            const double rollback_ph = draft ? draft->playhead : playhead_;
            const nlohmann::json rollback_ui = ui_state_;
            const nlohmann::json rollback_magic_cfg = magic_config_;
            struct ExecGuard {
                bool& flag;
                explicit ExecGuard(bool& f) : flag(f) { flag = true; }
                ~ExecGuard() { flag = false; }
            } eguard(in_batch_);

            nlohmann::json step_results = nlohmann::json::array();
            for (size_t idx = 0; idx < exec_list.size(); ++idx) {
                const auto& st = exec_list[idx];
                try {
                    (void)execute_tool_locked(st.tool, st.args, client_name, draft, meta);
                    step_results.push_back({{"step_index", idx}, {"tool", st.tool}, {"ok", true}});
                } catch (const std::exception& ex) {
                    active = rollback_model;
                    if (draft) draft->playhead = rollback_ph; else playhead_ = rollback_ph;
                    ui_state_ = rollback_ui;
                    magic_config_ = rollback_magic_cfg;
                    meta.live_project_mutated = false;
                    meta.ui_changed = false;
                    meta.ui_patch = nlohmann::json::object();
                    throw ToolError("magic_director rolled back at step " + std::to_string(idx) + " (" + st.tool + "): " + ex.what());
                }
            }
            resp["executed"] = true;
            resp["executed_steps"] = step_results.size();
            resp["step_results"] = step_results;
        }
        return json_content(resp);
    }

    // ---- 68. manage_tabs ----
    if (name == "manage_tabs") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "new" && action != "switch" && action != "close" &&
            action != "close_others" && action != "list_recovery" && action != "clear_recovery") {
            throw ToolError("action is list, new, switch, close, close_others, list_recovery or clear_recovery.");
        }

        const fs::path rec_dir = utf8_to_path(ai_cache_root()) / "Recovery";
        if (action == "list_recovery" || action == "clear_recovery") {
            if (action == "clear_recovery") not_in_draft();
            std::error_code ec;
            nlohmann::json files = nlohmann::json::array();
            size_t cleared = 0;
            if (fs::exists(rec_dir, ec) && fs::is_directory(rec_dir, ec)) {
                for (const auto& ent : fs::directory_iterator(rec_dir, ec)) {
                    if (!ent.is_regular_file(ec)) continue;
                    const std::string fname = path_to_utf8(ent.path().filename());
                    const std::string fpath = path_to_generic_utf8(ent.path());
                    if (action == "clear_recovery") {
                        if (fs::remove(ent.path(), ec)) ++cleared;
                    } else {
                        files.push_back({{"name", fname}, {"path", fpath}, {"bytes", fs::file_size(ent.path(), ec)}});
                    }
                }
            }
            return json_content({
                {"action", action},
                {"ok", true},
                {"mode", "headless"},
                {"recovery_dir", path_to_generic_utf8(rec_dir)},
                {"recovery_files", files},
                {"cleared", cleared}
            });
        }

        if (action != "list") not_in_draft();
        if (action == "new") {
            const std::string title = args.contains("title") && args["title"].is_string() && !trim_str(args["title"].get<std::string>()).empty()
                ? trim_str(args["title"].get<std::string>()) : "Untitled";
            model_.set_project_direct(Project::make_default());
            model_.clear_history();
            project_title_ = title;
            project_file_path_.clear();
            playhead_ = 0.0;
            playing_ = false;
            meta.live_project_mutated = true;
            meta.project_meta_changed = true;
            meta.project_title = project_title_;
            meta.project_file_path = "";
        }

        nlohmann::json tab_item = {
            {"id", "tab-primary"},
            {"index", 0},
            {"title", project_title_},
            {"file_path", project_file_path_},
            {"dirty", active.can_undo()},
            {"active", true}
        };
        return json_content({
            {"action", action},
            {"ok", true},
            {"mode", "headless"},
            {"active_tab_id", "tab-primary"},
            {"count", 1},
            {"tabs", nlohmann::json::array({tab_item})}
        });
    }

    // ---- 69. get_telemetry ----
    if (name == "get_telemetry") {
        const std::string action = to_lower(trim_str(args.value("action", "all")));
        if (action != "all" && action != "audio_meters" && action != "enhance_progress" &&
            action != "preview_transport" && action != "set_preview_options") {
            throw ToolError("action is all, audio_meters, enhance_progress, preview_transport or set_preview_options.");
        }

        if (action == "set_preview_options") {
            not_in_draft();
            bool has_opt = false;
            bool enabled = hdr16f_preview_;
            if (args.contains("hdr16f_preview") && args["hdr16f_preview"].is_boolean()) {
                enabled = args["hdr16f_preview"].get<bool>();
                has_opt = true;
            } else if (args.contains("use_hdr16f_preview") && args["use_hdr16f_preview"].is_boolean()) {
                enabled = args["use_hdr16f_preview"].get<bool>();
                has_opt = true;
            } else if (args.contains("useHdr16fPreview") && args["useHdr16fPreview"].is_boolean()) {
                enabled = args["useHdr16fPreview"].get<bool>();
                has_opt = true;
            }
            if (!has_opt) throw ToolError("hdr16f_preview boolean is required for set_preview_options.");
            hdr16f_preview_ = enabled;
            if (telemetry_hooks_.set_hdr16f_preview) {
                hdr16f_preview_ = telemetry_hooks_.set_hdr16f_preview(enabled);
            }
            return json_content({
                {"action", "set_preview_options"},
                {"ok", true},
                {"hdr16f_preview", hdr16f_preview_},
                {"hdr16f_ready", gpu_.is_hdr16f_ready()}
            });
        }

        auto build_audio_meters = [&]() -> nlohmann::json {
            AudioMeterSnapshot snap = telemetry_hooks_.get_audio_meters
                ? telemetry_hooks_.get_audio_meters() : AudioMeterSnapshot{};
            nlohmann::json tracks_j = nlohmann::json::object();
            for (const auto& [tid, tm] : snap.tracks) {
                tracks_j[tid] = {
                    {"peak_l", round3(tm.peak_l)},
                    {"peak_r", round3(tm.peak_r)},
                    {"peak_db", round3(tm.peak_db)},
                    {"clipped", tm.clipped}
                };
            }
            return {
                {"peak_l", round3(snap.peak_l)},
                {"peak_r", round3(snap.peak_r)},
                {"rms_l", round3(snap.rms_l)},
                {"rms_r", round3(snap.rms_r)},
                {"db_l", round3(snap.db_l)},
                {"db_r", round3(snap.db_r)},
                {"clipped", snap.clipped},
                {"timeline_sec", round3(snap.timeline_sec)},
                {"tracks", tracks_j}
            };
        };

        auto build_enhance_progress = [&]() -> nlohmann::json {
            const std::string aid = args.contains("asset_id") && args["asset_id"].is_string()
                ? trim_str(args["asset_id"].get<std::string>()) : "";
            const auto ep = get_voice_enhance_progress(aid);
            return {
                {"active", ep.active},
                {"progress", round3(ep.progress)},
                {"stage", ep.stage},
                {"asset_id", ep.asset_id},
                {"done", ep.done},
                {"from_cache", ep.from_cache},
                {"cancelled", ep.cancelled}
            };
        };

        auto build_preview_transport = [&]() -> nlohmann::json {
            if (telemetry_hooks_.get_preview_transport) {
                return telemetry_hooks_.get_preview_transport();
            }
            const auto rs = gpu_.staging_ring_stats();
            const auto tc = gpu_.probe_shared_texture_support();
            return {
                {"transportMode", "staging_ring_zero_alloc"},
                {"stagingRingAllocs", rs.allocations},
                {"stagingRingReuses", rs.reuses},
                {"stagingSlotBytes", rs.slot_bytes},
                {"stagingRingSlots", rs.ring_slots},
                {"sharedRingAvailable", false},
                {"sharedTextureSupport", tc.supported},
                {"sharedTextureInfo", {
                    {"supported", tc.supported},
                    {"backend", tc.backend},
                    {"handleKind", tc.handle_kind},
                    {"deviceName", tc.device_name},
                    {"reason", tc.reason}
                }},
                {"useHdr16fPreview", hdr16f_preview_},
                {"hdr16fReady", gpu_.is_hdr16f_ready()},
                {"activeDecoders", decoders_.active_decoder_count()},
                {"peakDecoders", decoders_.peak_decoder_count()}
            };
        };

        if (action == "audio_meters") {
            return json_content({{"action", action}, {"audio_meters", build_audio_meters()}});
        }
        if (action == "enhance_progress") {
            return json_content({{"action", action}, {"enhance_progress", build_enhance_progress()}});
        }
        if (action == "preview_transport") {
            return json_content({{"action", action}, {"preview_transport", build_preview_transport()}});
        }
        return json_content({
            {"action", "all"},
            {"audio_meters", build_audio_meters()},
            {"enhance_progress", build_enhance_progress()},
            {"preview_transport", build_preview_transport()}
        });
    }

    // ---- 71. manage_shortcuts ----
    if (name == "manage_shortcuts") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "set" && action != "reset") {
            throw ToolError("action is list, set or reset.");
        }
        static const nlohmann::json kDefaultShortcuts = {
            {"playback.toggle", "Space"},
            {"playback.back", "J"},
            {"playback.stop", "K"},
            {"playback.forward", "L"},
            {"playback.stepBack", "ArrowLeft"},
            {"playback.stepForward", "ArrowRight"},
            {"edit.split", "S"},
            {"edit.delete", "Delete"},
            {"edit.rippleDelete", "Shift+Delete"},
            {"edit.trimHead", "Q"},
            {"edit.trimTail", "W"},
            {"edit.undo", "Ctrl+Z"},
            {"edit.redo", "Ctrl+Shift+Z"},
            {"edit.copy", "Ctrl+C"},
            {"edit.paste", "Ctrl+V"},
            {"edit.duplicate", "Ctrl+D"},
            {"edit.selectAll", "Ctrl+A"},
            {"tool.select", "V"},
            {"tool.blade", "B"},
            {"tool.slip", "Y"},
            {"view.zoomIn", "Ctrl+="},
            {"view.zoomOut", "Ctrl+-"},
            {"view.zoomFit", "Shift+Z"},
            {"view.fullscreen", "F"},
            {"view.snap", "N"},
            {"view.marker", "M"},
            {"view.inPoint", "I"},
            {"view.outPoint", "O"},
            {"file.save", "Ctrl+S"},
            {"file.export", "Ctrl+E"},
            {"ai.magic", "Ctrl+K"}
        };

        auto effective_shortcuts = [&]() -> nlohmann::json {
            nlohmann::json cur = kDefaultShortcuts;
            for (auto it = shortcut_overrides_.begin(); it != shortcut_overrides_.end(); ++it) {
                cur[it.key()] = it.value();
            }
            return cur;
        };

        if (action == "list") {
            const auto eff = effective_shortcuts();
            return json_content({
                {"action", "list"},
                {"count", eff.size()},
                {"shortcuts", eff},
                {"overrides", shortcut_overrides_}
            });
        }

        if (action == "reset") {
            not_in_draft();
            const bool reset_all = args.value("all", false);
            const std::string aid = args.contains("action_id") && args["action_id"].is_string()
                ? trim_str(args["action_id"].get<std::string>()) : "";
            if (reset_all || aid.empty()) {
                shortcut_overrides_ = nlohmann::json::object();
            } else {
                shortcut_overrides_.erase(aid);
            }
            const auto eff = effective_shortcuts();
            return json_content({
                {"action", "reset"},
                {"ok", true},
                {"reset_all", reset_all || aid.empty()},
                {"action_id", aid},
                {"shortcuts", eff},
                {"overrides", shortcut_overrides_}
            });
        }

        // action == "set"
        not_in_draft();
        const std::string aid = args.contains("action_id") && args["action_id"].is_string()
            ? trim_str(args["action_id"].get<std::string>()) : "";
        if (aid.empty()) throw ToolError("action_id is required for manage_shortcuts(set).");
        if (!args.contains("shortcut") || !args["shortcut"].is_string()) {
            throw ToolError("shortcut string is required for manage_shortcuts(set).");
        }
        const std::string combo = trim_str(args["shortcut"].get<std::string>());
        const std::string combo_low = to_lower(combo);

        nlohmann::json conflicts = nlohmann::json::array();
        if (!combo_low.empty()) {
            const auto cur = effective_shortcuts();
            for (auto it = cur.begin(); it != cur.end(); ++it) {
                if (it.key() == aid || !it.value().is_string()) continue;
                if (to_lower(trim_str(it.value().get<std::string>())) == combo_low) {
                    shortcut_overrides_[it.key()] = "";
                    conflicts.push_back(it.key());
                }
            }
        }
        shortcut_overrides_[aid] = combo;
        const auto eff = effective_shortcuts();
        return json_content({
            {"action", "set"},
            {"ok", true},
            {"action_id", aid},
            {"shortcut", combo},
            {"reassigned_conflicts", conflicts},
            {"shortcuts", eff},
            {"overrides", shortcut_overrides_}
        });
    }

    // ---- 72. app_updater ----
    if (name == "app_updater") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "status" && action != "check" && action != "set_auto_check" &&
            action != "download" && action != "install" && action != "about") {
            throw ToolError("action is status, check, set_auto_check, download, install or about.");
        }
        if (action == "set_auto_check") {
            not_in_draft();
            if (!args.contains("enabled") || !args["enabled"].is_boolean()) {
                throw ToolError("enabled boolean is required for set_auto_check.");
            }
            updater_auto_check_ = args["enabled"].get<bool>();
            return json_content({
                {"action", "set_auto_check"},
                {"ok", true},
                {"auto_check", updater_auto_check_}
            });
        }
        if (action == "about") {
            return json_content({
                {"action", "about"},
                {"app_name", "DirectCut"},
                {"version", "1.0.0"},
                {"license", "MIT"},
                {"mcp_tools", tool_definitions().size()},
                {"engine", "C++20 + wgpu-native WGSL + FFmpeg 9.1 LGPL 2.1+ + miniaudio + dynamic ONNX Runtime"},
                {"ffmpeg_compliance", "Dynamically linked LGPL 2.1+ shared FFmpeg libraries (no GPL/libx264/libx265 bundled)."},
                {"repository", "https://github.com/superfang-119/DirectCut"}
            });
        }
        if (action == "check") {
            return json_content({
                {"action", "check"},
                {"ok", true},
                {"checked", true},
                {"packaged", false},
                {"current_version", "1.0.0"},
                {"update_available", false},
                {"auto_check", updater_auto_check_},
                {"note", "Headless/unpackaged mode skips remote update network polling."}
            });
        }
        if (action == "download" || action == "install") {
            not_in_draft();
            return json_content({
                {"action", action},
                {"ok", false},
                {"packaged", false},
                {"state", "idle"},
                {"reason", "No downloaded update package available in headless/unpackaged mode."}
            });
        }
        // status
        return json_content({
            {"action", "status"},
            {"version", "1.0.0"},
            {"current_version", "1.0.0"},
            {"auto_check", updater_auto_check_},
            {"state", "idle"},
            {"update_available", false},
            {"packaged", false},
            {"mode", "headless"}
        });
    }

    throw ToolError("No tool called " + name + ".");
}

} // namespace directcut
