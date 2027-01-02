// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/capcut_import.hpp"
#include "directcut/capcut_crypto.hpp"
#include "directcut/mcp_generated_catalog.hpp"
#include "directstudio/studio_mcp_engine.hpp"

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shellapi.h>
#endif

namespace fs = std::filesystem;

namespace {

std::string resolve_default_export_dir_utf8() {
    std::error_code ec;
#ifdef _WIN32
    if (const std::string up = directcut::get_env_utf8("USERPROFILE"); !up.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(up) / "Videos" / "DirectCut");
    }
#elif defined(__APPLE__)
    if (const std::string hm = directcut::get_env_utf8("HOME"); !hm.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(hm) / "Movies" / "DirectCut");
    }
#else
    if (const std::string hm = directcut::get_env_utf8("HOME"); !hm.empty()) {
        return directcut::path_to_generic_utf8(directcut::utf8_to_path(hm) / "Videos" / "DirectCut");
    }
#endif
    return directcut::path_to_generic_utf8(fs::temp_directory_path(ec) / "DirectCutExports");
}

bool write_os_clipboard_utf8(const std::string& text) {
#ifdef _WIN32
    const int need = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), nullptr, 0);
    if (need < 0) return false;
    std::wstring w(static_cast<size_t>(need) + 1u, L'\0');
    if (need > 0) {
        MultiByteToWideChar(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), w.data(), need);
    }
    if (!OpenClipboard(nullptr)) return false;
    EmptyClipboard();
    const size_t bytes = (static_cast<size_t>(need) + 1u) * sizeof(wchar_t);
    HGLOBAL hg = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (!hg) {
        CloseClipboard();
        return false;
    }
    void* mem = GlobalLock(hg);
    if (!mem) {
        GlobalFree(hg);
        CloseClipboard();
        return false;
    }
    std::memcpy(mem, w.c_str(), bytes);
    GlobalUnlock(hg);
    if (!SetClipboardData(CF_UNICODETEXT, hg)) {
        GlobalFree(hg);
        CloseClipboard();
        return false;
    }
    CloseClipboard();
    return true;
#else
    (void)text;
    return false;
#endif
}

bool reveal_path_os_shell(const fs::path& target, bool is_dir) {
#ifdef _WIN32
    if (is_dir) {
        const std::wstring wdir = target.wstring();
        const HINSTANCE hi = ShellExecuteW(nullptr, L"open", wdir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return reinterpret_cast<intptr_t>(hi) > 32;
    }
    const std::wstring arg = L"/select,\"" + target.wstring() + L"\"";
    const HINSTANCE hi = ShellExecuteW(nullptr, L"open", L"explorer.exe", arg.c_str(), nullptr, SW_SHOWNORMAL);
    return reinterpret_cast<intptr_t>(hi) > 32;
#else
    (void)target;
    (void)is_dir;
    return false;
#endif
}

} // namespace

namespace directcut {

using namespace mcp_detail;

thread_local const McpEngine* McpEngine::active_mu_lock_owner_ = nullptr;
thread_local std::unique_lock<std::mutex>* McpEngine::active_mu_lock_ = nullptr;

McpEngine::McpEngine(DecoderPool& decoders, WgpuCompositor& gpu)
    : decoders_(decoders), gpu_(gpu), model_(Project::make_default()) {
    register_ai_portrait_matte_provider();
    register_wave6_ai_providers();
}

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

std::string McpEngine::export_studio_project_json() const {
    std::lock_guard<std::mutex> lk(mu_);
    if (!studio_mcp_ || !studio_mcp_->has_loaded_studio_content()) return "";
    nlohmann::json sj = directstudio::to_json(studio_mcp_->snapshot_project());
    if (sj.contains("telaConfig") && sj["telaConfig"].is_object()) {
        sj["telaConfig"].erase("telaExe");
        sj["telaConfig"].erase("modelsDir");
        sj["telaConfig"].erase("extraModelDirs");
    }
    return sj.dump();
}

bool McpEngine::import_studio_project_json(const std::string& studio_json, const std::string& file_path) {
    if (studio_json.empty()) return false;
    try {
        const auto sj = nlohmann::json::parse(studio_json);
        if (!sj.is_object()) return false;
        std::lock_guard<std::mutex> lk(mu_);
        auto sproj = directstudio::project_from_json(sj);
        ensure_studio_mcp_locked().load_project_snapshot(std::move(sproj), file_path);
        return true;
    } catch (...) {
        return false;
    }
}

bool McpEngine::set_playhead(double sec, bool playing) {
    // Lock-free atomic update so 60Hz audioControl('poll')/seek on Electron main thread
    // NEVER blocks on `mu_` while long MCP/Studio/Export/Render tools are running.
    playhead_.store(std::max(0.0, sec), std::memory_order_release);
    playing_.store(playing, std::memory_order_release);
    return true;
}

double McpEngine::playhead() const {
    return playhead_.load(std::memory_order_acquire);
}

bool McpEngine::is_playing() const {
    return playing_.load(std::memory_order_acquire);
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
    // Dedicated leaf mutex `ui_state_mu_` keeps host UI sync sub-millisecond and immune to `mu_` stalls.
    std::lock_guard<std::mutex> ulk(ui_state_mu_);
    for (auto it = state.begin(); it != state.end(); ++it) {
        ui_state_[it.key()] = it.value();
    }
}

nlohmann::json McpEngine::ui_state() const {
    std::lock_guard<std::mutex> ulk(ui_state_mu_);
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
        auto victim = drafts_.end();
        for (auto it = drafts_.begin(); it != drafts_.end(); ++it) {
            if (it->second.pinned) continue;
            if (victim == drafts_.end() || it->second.last_used < victim->second.last_used) {
                victim = it;
            }
        }
        if (victim == drafts_.end()) {
            throw std::runtime_error("DRAFT_SLOTS_EXHAUSTED: all draft slots are currently pinned by active crew desks.");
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

bool McpEngine::set_draft_pinned(const std::string& token, bool pinned, const std::string& owner) {
    std::lock_guard<std::mutex> lk(mu_);
    auto it = drafts_.find(token);
    if (it == drafts_.end()) return false;
    it->second.pinned = pinned;
    if (!owner.empty()) it->second.owner = owner;
    return true;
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
            if (bit->second->transition_in != c.transition_in || bit->second->transition_clip != c.transition_clip) fields.push_back("transition");
            if (bit->second->transform != c.transform) fields.push_back("transform");
            if (bit->second->speed != c.speed || bit->second->ramp != c.ramp) fields.push_back("speed");
            if (bit->second->green_screen != c.green_screen || bit->second->portrait_matte != c.portrait_matte ||
                bit->second->interactive_matte != c.interactive_matte ||
                bit->second->mask != c.mask || bit->second->voice_isolation != c.voice_isolation ||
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
        if (a.proxy_path.has_value() && !a.proxy_path->empty()) {
            d["proxy_path"] = *a.proxy_path;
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
            const auto tr = get_cached_transcript(a.path);
            if (tr.transcript.has_value()) {
                d["speech"] = !tr.transcript->empty();
                if (!tr.transcript->empty()) {
                    std::string txt = tr.transcript->full_text();
                    if (txt.size() > 120) {
                        size_t cut = 120;
                        while (cut > 0 && (static_cast<unsigned char>(txt[cut]) & 0xC0u) == 0x80u) {
                            --cut;
                        }
                        txt = txt.substr(0, cut) + "...";
                    }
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
    else if (c.kind == ClipKind::Shape) kind = "shape";
    else if (c.kind == ClipKind::Transition) kind = "transition";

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
        nlohmann::json sr = {
            {"from", round3(r.in_to)}, {"to", round3(r.out_from)},
            {"ease_in", round3(r.in_to - r.in_from)}, {"ease_out", round3(r.out_to - r.out_from)},
            {"start_speed", r.start_speed}, {"end_speed", r.end_speed}
        };
        if (r.preset.has_value() && !r.preset->empty()) sr["preset"] = *r.preset;
        if (r.curve_points.has_value() && !r.curve_points->empty()) {
            nlohmann::json pts = nlohmann::json::array();
            for (const auto& pt : *r.curve_points) {
                pts.push_back({{"time_norm", round3(pt.time_norm)}, {"speed", round3(pt.speed)}, {"smooth", pt.smooth}});
            }
            sr["curve_points"] = std::move(pts);
        }
        d["speed_ramp"] = std::move(sr);
    }
    if (c.is_reversed()) d["reversed"] = true; if (!c.preserve_pitch) d["preserve_pitch"] = false;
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
        nlohmann::json trj = {
            {"kind", transition_kind_to_string(c.transition_in->kind)},
            {"duration", round3(c.transition_in->duration)}
        };
        if (c.transition_in->package_id.has_value() && !c.transition_in->package_id->empty()) {
            trj["package_id"] = *c.transition_in->package_id;
            nlohmann::json pj = nlohmann::json::object();
            for (const auto& [pk, pv] : c.transition_in->params) pj[pk] = round3(pv);
            trj["params"] = std::move(pj);
        }
        d["transition_in"] = std::move(trj);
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
        if (c.text.font_weight.has_value()) st["font_weight"] = *c.text.font_weight;
        if (c.text.letter_spacing.has_value()) st["letter_spacing"] = round3(*c.text.letter_spacing);
        if (c.text.preset.has_value() && !c.text.preset->empty()) st["preset"] = *c.text.preset;
        if (c.text.writing_direction.has_value() && !c.text.writing_direction->empty()) st["writing_direction"] = *c.text.writing_direction;
        if (c.text.background.has_value() && c.text.background->on) {
            const auto& bg = *c.text.background;
            st["background"] = {
                {"on", true},
                {"color", rgba_to_hex(bg.color)},
                {"opacity", round3(bg.opacity)},
                {"padding_x", round3(bg.padding_x)},
                {"padding_y", round3(bg.padding_y)},
                {"radius", round3(bg.radius)}
            };
        }
        d["style"] = std::move(st);
    }
    if (c.kind == ClipKind::Solid) d["color"] = rgba_to_hex(c.color);
    if (c.kind == ClipKind::Shape || c.shape.has_value()) {
        const ShapeStyle& sh = c.shape.has_value() ? *c.shape : ShapeStyle{};
        d["shape"] = {
            {"kind", sh.kind},
            {"x", round3(sh.x)}, {"y", round3(sh.y)},
            {"width", round3(sh.width)}, {"height", round3(sh.height)},
            {"corner_radius", round3(sh.corner_radius)},
            {"points", sh.points},
            {"inner_ratio", round3(sh.inner_ratio)},
            {"fill", rgba_to_hex(sh.fill)},
            {"gradient", sh.gradient},
            {"fill_end", rgba_to_hex(sh.fill_end)},
            {"gradient_angle", round3(sh.gradient_angle)},
            {"stroke", sh.stroke},
            {"stroke_color", rgba_to_hex(sh.stroke_color)},
            {"stroke_width", round3(sh.stroke_width)},
            {"shadow", sh.shadow},
            {"shadow_color", rgba_to_hex(sh.shadow_color)},
            {"shadow_opacity", round3(sh.shadow_opacity)},
            {"shadow_blur", round3(sh.shadow_blur)},
            {"shadow_distance", round3(sh.shadow_distance)}
        };
    }
    if (c.transform.has_value() && !c.transform->is_identity()) {
        nlohmann::json tj = {
            {"scale", round3(c.transform->scale)},
            {"x", round3(c.transform->x)},
            {"y", round3(c.transform->y)}
        };
        if (std::abs(c.transform->rotation) > 1e-6) tj["rotation"] = round3(c.transform->rotation);
        if (std::abs(c.transform->scale_x - 1.0) > 1e-6) tj["scale_x"] = round3(c.transform->scale_x);
        if (std::abs(c.transform->scale_y - 1.0) > 1e-6) tj["scale_y"] = round3(c.transform->scale_y);
        if (c.transform->flip_h) tj["flip_h"] = true;
        if (c.transform->flip_v) tj["flip_v"] = true;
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
    if (c.blend_mode.has_value() && *c.blend_mode != BlendMode::Normal) {
        d["blend_mode"] = blend_mode_to_string(*c.blend_mode);
    }
    if (c.mask.has_value()) {
        const auto& m = *c.mask;
        d["mask"] = {
            {"on", m.on}, {"x", round3(m.x)}, {"y", round3(m.y)},
            {"width", round3(m.width)}, {"height", round3(m.height)},
            {"rotation", round3(m.rotation)},
            {"feather", round3(m.feather)}, {"corners", round3(m.corners)},
            {"erode", round3(m.erode)},
            {"keep_outside", m.keep_outside},
            {"shadow", round3(m.shadow)}
        };
    }
    if (c.masks.has_value() && !c.masks->empty()) {
        nlohmann::json marr = nlohmann::json::array();
        for (const auto& m : *c.masks) {
            marr.push_back({
                {"id", m.id},
                {"enabled", m.enabled},
                {"shape", mask_shape_to_string(m.shape)},
                {"mode", mask_blend_mode_to_string(m.mode)},
                {"x", round3(m.x)}, {"y", round3(m.y)},
                {"width", round3(m.width)}, {"height", round3(m.height)},
                {"rotation", round3(m.rotation)},
                {"feather", round3(m.feather)},
                {"corners", round3(m.corners)},
                {"erode", round3(m.erode)},
                {"keep_outside", m.keep_outside},
                {"shadow", round3(m.shadow)}
            });
        }
        d["masks"] = std::move(marr);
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
        d["green_screen"] = chroma_key_to_json(*c.green_screen);
    }
    if (c.portrait_matte.has_value()) {
        nlohmann::json pmj = {
            {"on", c.portrait_matte->on},
            {"mode", c.portrait_matte->mode == "text_behind" ? "text_behind" : "cutout"},
            {"threshold", round3(c.portrait_matte->threshold)},
            {"feather", round3(c.portrait_matte->feather)},
            {"erode", round3(c.portrait_matte->erode)}
        };
        if (c.portrait_matte->subject_type.has_value() && !c.portrait_matte->subject_type->empty()) {
            pmj["subject_type"] = *c.portrait_matte->subject_type;
        }
        d["portrait_matte"] = std::move(pmj);
    }
    if (c.interactive_matte.has_value() && c.interactive_matte->is_active()) {
        const auto& im = *c.interactive_matte;
        nlohmann::json pts = nlohmann::json::array();
        for (const auto& pt : im.points) {
            pts.push_back({{"x", round3(pt.x)}, {"y", round3(pt.y)}, {"positive", pt.positive}});
        }
        nlohmann::json imj = {
            {"enabled", im.enabled},
            {"engine", im.engine},
            {"feather", round3(im.feather)},
            {"erode", round3(im.erode)},
            {"invert", im.invert},
            {"points", std::move(pts)},
            {"point_count", im.points.size()}
        };
        if (!im.point_tracks.empty()) {
            nlohmann::json trs = nlohmann::json::array();
            for (const auto& tr : im.point_tracks) {
                nlohmann::json kfs = nlohmann::json::array();
                for (const auto& kf : tr.keyframes) {
                    kfs.push_back({
                        {"time", round3(kf.time)},
                        {"x", round3(kf.x)},
                        {"y", round3(kf.y)}
                    });
                }
                trs.push_back({
                    {"positive", tr.positive},
                    {"keyframes", std::move(kfs)}
                });
            }
            imj["track_count"] = trs.size();
            imj["point_tracks"] = std::move(trs);
        }
        d["interactive_matte"] = std::move(imj);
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
        nlohmann::json vij = {{"on", c.voice_isolation->on}, {"amount", c.voice_isolation->amount}};
        if (c.voice_isolation->vocal_gain.has_value()) vij["vocal_gain"] = round3(*c.voice_isolation->vocal_gain);
        if (c.voice_isolation->background_gain.has_value()) vij["background_gain"] = round3(*c.voice_isolation->background_gain);
        if (c.voice_isolation->sep_mode.has_value()) vij["sep_mode"] = *c.voice_isolation->sep_mode;
        if (c.voice_isolation->stem_engine.has_value()) vij["stem_engine"] = *c.voice_isolation->stem_engine;
        d["voice_isolation"] = std::move(vij);
    }
    if (c.voice_fx.has_value() && !c.voice_fx->is_default()) {
        d["voice_fx"] = {
            {"enabled", c.voice_fx->enabled},
            {"preset", c.voice_fx->preset},
            {"intensity", round3(c.voice_fx->intensity)},
            {"pitch_semitones", round3(c.voice_fx->pitch_semitones)},
            {"one_click_clean", c.voice_fx->one_click_clean}
        };
    }
    if (c.stabilize.has_value() && !c.stabilize->is_default()) {
        nlohmann::json stj = {
            {"enabled", c.stabilize->enabled},
            {"smoothness", round3(c.stabilize->smoothness)},
            {"max_zoom", round3(c.stabilize->max_zoom)},
            {"method", c.stabilize->method}
        };
        if (c.stabilize->cache_key.has_value()) stj["cache_key"] = *c.stabilize->cache_key;
        d["stabilize"] = std::move(stj);
    }
    if (c.enhance.has_value() && !c.enhance->is_default()) {
        d["enhance"] = {
            {"enabled", c.enhance->enabled},
            {"strength", round3(c.enhance->strength)},
            {"max_long_edge", c.enhance->max_long_edge},
            {"max_short_edge", c.enhance->max_short_edge},
            {"mode", c.enhance->mode}
        };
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
    if (c.motion.has_value() && c.motion->is_active()) {
        nlohmann::json mj = nlohmann::json::object();
        if (c.motion->in.has_value() && c.motion->in->is_active()) {
            mj["in"] = {{"kind", c.motion->in->kind}, {"duration", round3(c.motion->in->duration)}, {"intensity", round3(c.motion->in->intensity)}};
        }
        if (c.motion->out.has_value() && c.motion->out->is_active()) {
            mj["out"] = {{"kind", c.motion->out->kind}, {"duration", round3(c.motion->out->duration)}, {"intensity", round3(c.motion->out->intensity)}};
        }
        if (c.motion->loop.has_value() && c.motion->loop->is_active()) {
            mj["loop"] = {{"kind", c.motion->loop->kind}, {"speed", round3(c.motion->loop->speed)}, {"intensity", round3(c.motion->loop->intensity)}};
        }
        if (!mj.empty()) d["motion"] = std::move(mj);
    }
    if (c.kind == ClipKind::Transition || c.transition_clip.has_value()) {
        const TransitionClipStyle& tc = c.transition_clip.has_value() ? *c.transition_clip : TransitionClipStyle{};
        nlohmann::json tcj = {
            {"kind", transition_kind_to_string(tc.kind)},
            {"intensity", round3(tc.intensity)}
        };
        if (tc.target_track_id.has_value() && !tc.target_track_id->empty()) {
            tcj["target_track"] = p.track_name(*tc.target_track_id);
        }
        if (tc.package_id.has_value() && !tc.package_id->empty()) {
            tcj["package_id"] = *tc.package_id;
            nlohmann::json pj = nlohmann::json::object();
            for (const auto& [pk, pv] : tc.params) pj[pk] = round3(pv);
            tcj["params"] = std::move(pj);
        }
        d["transition_clip"] = std::move(tcj);
    }
    if (c.studio_shot_id.has_value() && !c.studio_shot_id->empty()) {
        d["studio_shot_id"] = *c.studio_shot_id;
    }
    if (c.studio_take_id.has_value() && !c.studio_take_id->empty()) {
        d["studio_take_id"] = *c.studio_take_id;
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
        nlohmann::json ovs = caption_overrides_to_json(p.captions->overrides);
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
        if (p.captions->extra_fields.is_object()) {
            for (auto it = p.captions->extra_fields.begin(); it != p.captions->extra_fields.end(); ++it) {
                if (!cap_j.contains(it.key())) cap_j[it.key()] = it.value();
            }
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

    nlohmann::json timelines_j = nlohmann::json::array();
    if (p.timelines.has_value() && p.timelines->size() >= 2) {
        const std::string active_id = p.active_timeline_id.value_or((*p.timelines)[0].id);
        for (const auto& seq : *p.timelines) {
            timelines_j.push_back({
                {"id", seq.id},
                {"name", seq.name},
                {"width", seq.width},
                {"height", seq.height},
                {"fps", seq.fps},
                {"clip_count", seq.clips.size()},
                {"duration", round3(seq.duration())},
                {"active", seq.id == active_id}
            });
        }
    } else {
        timelines_j.push_back({
            {"id", p.active_timeline_id.value_or("default")},
            {"name", "Timeline 1"},
            {"width", p.width},
            {"height", p.height},
            {"fps", p.fps},
            {"clip_count", p.clips.size()},
            {"duration", round3(p.duration())},
            {"active", true}
        });
    }

    return {
        {"name", project_title_},
        {"active_timeline_id", p.active_timeline_id.has_value() ? nlohmann::json(*p.active_timeline_id) : nlohmann::json(nullptr)},
        {"timelines", timelines_j},
        {"sequence", {
            {"width", p.width}, {"height", p.height}, {"fps", p.fps}, {"hdr", p.hdr.value_or(false)},
            {"duration", round3(p.duration())},
            {"frame_quantize", p.is_frame_quantize()},
            {"magnetic_timeline", p.is_magnetic_timeline()},
            {"linkage", p.is_linkage()}
        }},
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
        {"subtitle_render_engine", p.subtitle_render_engine.value_or("native")},
        {"proxy_enabled", p.is_proxy_enabled()},
        {"studio_project_path", p.studio_project_path.has_value() ? nlohmann::json(*p.studio_project_path) : nlohmann::json(nullptr)}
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
    return dispatch_jsonrpc(req, client_name, draft_token, DispatchOptions{"", false, false, false});
}

McpEngine::DispatchResult McpEngine::dispatch_jsonrpc(
    const nlohmann::json& req,
    const std::string& client_name,
    const std::string& draft_token,
    const DispatchOptions& opts
) {
    DispatchResult res;
    if (!req.contains("id") || req["id"].is_null()) {
        res.is_notification = true;
        return res;
    }

    const nlohmann::json id = req["id"];
    const std::string method = req.value("method", "");
    const nlohmann::json params = (req.contains("params") && req["params"].is_object())
        ? req["params"] : nlohmann::json::object();

    // Instance-aware tools/list (respects ?groups=, params.groups, --groups, DIRECTCUT_MCP_GROUPS, edit_only, studio state)
    if (method == "tools/list") {
        std::string req_groups = opts.groups_query;
        if (req_groups.empty() && params.contains("groups") && params["groups"].is_string()) {
            req_groups = params["groups"].get<std::string>();
        }
        bool inc_aliases = opts.include_aliases;
        if (!inc_aliases && params.contains("include_aliases") && params["include_aliases"].is_boolean()) {
            inc_aliases = params["include_aliases"].get<bool>();
        }
        bool compact = opts.compact;
        if (!compact && params.contains("compact") && params["compact"].is_boolean()) {
            compact = params["compact"].get<bool>();
        }
        std::string eff_groups;
        {
            std::lock_guard<std::mutex> lk(mu_);
            eff_groups = resolve_effective_groups_locked(req_groups);
        }
        if (opts.prefer_serialized_response) {
            const auto tools = tool_definitions_json_filtered(eff_groups, inc_aliases, compact);
            res.serialized_response = "{\"jsonrpc\":\"2.0\",\"id\":" + id.dump() + ",\"result\":{\"tools\":" + *tools + "}}";
        } else {
            res.response = {
                {"jsonrpc", "2.0"},
                {"id", id},
                {"result", {{"tools", tool_definitions_filtered(eff_groups, inc_aliases, compact)}}}
            };
        }
        return res;
    }

    // Instance-aware resources/list & resources/read (9 unified Resources + legacy directstudio:// compatibility)
    if (method == "resources/list") {
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {{"resources", resource_definitions()}}}
        };
        return res;
    }
    if (method == "resources/read") {
        const std::string uri = params.value("uri", "");
        if (uri.empty()) {
            res.response = jsonrpc_error(id, -32602, "resources/read requires params.uri");
            return res;
        }
        nlohmann::json doc = read_resource(uri);
        if (doc.is_null()) {
            res.response = jsonrpc_error(id, -32002, "Resource not found: " + uri);
            return res;
        }
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {{"contents", nlohmann::json::array({std::move(doc)})}}}
        };
        return res;
    }

    if (auto hs = handle_handshake(req, opts)) {
        res.response = std::move(*hs);
        return res;
    }

    if (method != "tools/call") {
        res.response = jsonrpc_error(id, -32601, "Method not found");
        return res;
    }

    const std::string tool_name = params.value("name", "");
    const nlohmann::json args = (params.contains("arguments") && params["arguments"].is_object())
        ? params["arguments"] : nlohmann::json::object();

    std::unique_lock<std::mutex> lk(mu_);
    struct ActiveLockGuard {
        const McpEngine* previous_owner;
        std::unique_lock<std::mutex>* previous_slot;
        ActiveLockGuard(const McpEngine* owner, std::unique_lock<std::mutex>* cur)
            : previous_owner(active_mu_lock_owner_), previous_slot(active_mu_lock_) {
            active_mu_lock_owner_ = owner;
            active_mu_lock_ = cur;
        }
        ~ActiveLockGuard() {
            active_mu_lock_owner_ = previous_owner;
            active_mu_lock_ = previous_slot;
        }
    } active_lock_guard(this, &lk);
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
        nlohmann::json content;
        if (tool_name == "get_frame" && active_mu_lock_owner_ == this && active_mu_lock_ == &lk) {
            if (draft) {
                draft->calls += 1;
                draft->last_tool = tool_name;
                draft->last_used = ++draft_tick_;
            }
            Project snapshot = draft ? draft->model.project() : model_.project();
            const double fallback_playhead = draft ? draft->playhead : playhead_load();
            const auto frame_observer = frame_render_observer_for_test_;
            struct FrameUnlockGuard {
                std::unique_lock<std::mutex>& lk;
                explicit FrameUnlockGuard(std::unique_lock<std::mutex>& lock) : lk(lock) {
                    active_mu_lock_ = nullptr;
                    lk.unlock();
                }
                ~FrameUnlockGuard() {
                    lk.lock();
                    active_mu_lock_ = &lk;
                }
            } unlock(lk);
            if (frame_observer) frame_observer();
            content = render_frame_content(snapshot, args, fallback_playhead);
        } else {
            content = execute_tool_locked(tool_name, args, client_name, draft, res);
        }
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

void McpEngine::set_frame_render_observer_for_test(std::function<void()> observer) {
    std::lock_guard<std::mutex> lk(mu_);
    frame_render_observer_for_test_ = std::move(observer);
}

nlohmann::json McpEngine::execute_tool_locked(
    const std::string& raw_name,
    const nlohmann::json& raw_args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    // Resolve 14 deprecated A2 compatibility aliases -> canonical primary tool + parameter adaptation + _deprecation injection
    if (const auto* alias = find_ssot_alias(raw_name)) {
        const std::string canonical(alias->target_name);
        nlohmann::json adapted = raw_args.is_object() ? raw_args : nlohmann::json::object();
        auto map_key = [&](const char* from, const char* to) {
            if (adapted.contains(from) && !adapted.contains(to)) {
                adapted[to] = adapted[from];
            }
        };

        if (raw_name == "batch_studio_ops") {
            map_key("ops", "steps");
        } else if (raw_name == "set_studio_ui") {
            map_key("viewMode", "studio_view_mode");
            map_key("selectedShotId", "selected_shot_id");
            map_key("selectedAssetId", "selected_asset_id");
            map_key("leftTakeId", "left_take_id");
            map_key("rightTakeId", "right_take_id");
            map_key("previewMode", "tela_preview_mode");
            map_key("previewProto", "tela_preview_proto");
            map_key("previewScale", "tela_preview_scale");
            adapted["_allow_empty_read"] = true;
        } else if (raw_name == "new_studio_project") {
            if (!adapted.contains("mode")) adapted["mode"] = "studio";
            map_key("name", "title");
            map_key("templateId", "template_id");
            map_key("projectPath", "project_path");
            map_key("workspaceDir", "workspace_dir");
        } else if (raw_name == "open_studio_project") {
            map_key("extractDir", "extract_dir");
            adapted["_studio_open"] = true;
        } else if (raw_name == "open_in_directcut") {
            map_key("roomPath", "path");
            map_key("mcpUrl", "mcp_url");
        } else if (raw_name == "save_studio_project") {
            if (!adapted.contains("target")) adapted["target"] = "studio";
            map_key("includeTakes", "include_takes");
        } else if (raw_name == "export_rough_cut") {
            adapted["source"] = "storyboard";
            if (!adapted.contains("format")) adapted["format"] = "video";
            map_key("outPath", "output_path");
            map_key("bgmPath", "bgm_path");
            map_key("bgmVolume", "bgm_volume");
            map_key("normalizeLoudness", "normalize_loudness");
            map_key("burnSubtitles", "burn_subtitles");
            map_key("embedSubtitles", "embed_subtitles");
            map_key("srtPath", "srt_path");
            map_key("subtitleFont", "subtitle_font");
            map_key("subtitleFontSize", "subtitle_font_size");
        } else if (raw_name == "export_to_directcut") {
            adapted["source"] = "storyboard";
            map_key("roomPath", "output_path");
            map_key("verifyRoundtrip", "verify_roundtrip");
            const std::string rp = to_lower(adapted.value("output_path", ""));
            adapted["format"] = (rp.size() >= 5 && rp.substr(rp.size() - 5) == ".dcut") ? "dcut" : "room";
        } else if (raw_name == "verify_media_qa") {
            map_key("shotId", "shot_id");
            map_key("maxAvDriftMs", "max_av_drift_ms");
            adapted["check_decode_xerror"] = true;
        } else if (raw_name == "get_shot_contact_sheet") {
            const std::string m = to_lower(adapted.value("mode", "single"));
            adapted["source"] = (m == "continuity_strip") ? "continuity_strip" : "shot";
            map_key("shotId", "shot_id");
            map_key("shotIds", "shot_ids");
            map_key("outPath", "out_path");
            map_key("includeImage", "include_image");
            map_key("maxImageWidth", "max_image_width");
        } else if (raw_name == "inspect_asset_frame") {
            map_key("assetId", "asset_id");
            map_key("shotId", "shot_id");
            map_key("timeSec", "time_sec");
            map_key("outPath", "out_path");
            map_key("includeImage", "include_image");
            map_key("maxImageWidth", "max_image_width");
            map_key("kittyPreview", "kitty_preview");
            map_key("kittyCols", "kitty_cols");
            map_key("kittyRows", "kitty_rows");
            map_key("kittyScale", "kitty_scale");
            adapted["_studio_inspect"] = true;
        } else if (raw_name == "manage_subtitles") {
            adapted["scope"] = "studio";
            map_key("srtPath", "path");
            map_key("showSpeakerPrefix", "show_speaker_prefix");
        } else if (raw_name == "synthesize_voiceover") {
            if (!adapted.contains("action")) adapted["action"] = "synthesize";
            map_key("ttsText", "tts_text");
            map_key("speakerAudioPath", "clone_ref_audio_path");
            map_key("voiceDescription", "voice_description");
            map_key("lang", "language");
            map_key("shotId", "shot_id");
            map_key("bindToShot", "bind_to_shot");
            map_key("updateSubtitle", "update_subtitle");
            map_key("outPath", "out_wav_path");
            adapted["_studio_vo"] = true;
        } else if (raw_name == "get_hardware_and_tela_status") {
            adapted["action"] = "status";
            adapted["run_doctor"] = true;
        }

        nlohmann::json out = execute_tool_locked(canonical, adapted, client_name, draft, meta);
        const nlohmann::json dep_obj = {
            {"deprecated", true},
            {"old_name", std::string(alias->old_name)},
            {"renamed_to", std::string(alias->target_name)},
            {"remove_in", std::string(alias->remove_in)},
            {"hint", std::string(alias->hint)}
        };
        if (out.is_array()) {
            bool injected = false;
            for (auto& blk : out) {
                if (blk.is_object() && blk.value("type", "") == "text" && blk.contains("text") && blk["text"].is_string()) {
                    const std::string raw_txt = blk["text"].get<std::string>();
                    try {
                        nlohmann::json parsed = nlohmann::json::parse(raw_txt);
                        if (parsed.is_object()) {
                            parsed["_deprecation"] = dep_obj;
                            blk["text"] = parsed.dump(2);
                            injected = true;
                            break;
                        }
                    } catch (...) {}
                    nlohmann::json wrapped = {{"message", raw_txt}, {"_deprecation", dep_obj}};
                    blk["text"] = wrapped.dump(2);
                    injected = true;
                    break;
                }
            }
            if (!injected) {
                out.push_back({{"type", "text"}, {"text", nlohmann::json({{"_deprecation", dep_obj}}).dump(2)}});
            }
        }
        return out;
    }

    const std::string& name = raw_name;
    const nlohmann::json& args = raw_args;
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

    // Unified v2.0 Studio bridge, `studio_shots_to_timeline`, `manage_engine` & Studio-scoped merged routings
    if (auto out = dispatch_studio_bridge_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_timeline_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_media_ai_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_effects_export_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_v190_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_v200_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_wave5_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_wave6_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);
    if (auto out = dispatch_v31_tools_locked(name, args, client_name, draft, meta)) return std::move(*out);

    // ---- 1. get_project ----
    if (name == "get_project") {
        return json_content(project_to_mcp_json_locked(p, draft ? draft->playhead : playhead_load()));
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
            playing_.store(true, std::memory_order_release);
            meta.playback_changed = true;
            meta.playback_action = "play";
            meta.playback_time = playhead_load();
        } else if (action == "pause") {
            playing_.store(false, std::memory_order_release);
            meta.playback_changed = true;
            meta.playback_action = "pause";
            meta.playback_time = playhead_load();
        } else if (action == "seek") {
            const double nt = std::max(0.0, req_num(args, "time"));
            playhead_.store(nt, std::memory_order_release);
            meta.playback_changed = true;
            meta.playback_action = "seek";
            meta.playback_time = nt;
        } else {
            throw ToolError("action is play, pause or seek.");
        }
        std::ostringstream oss;
        oss << "Playhead at " << std::fixed << std::setprecision(3) << playhead_load() << "s, " << (playing_load() ? "playing." : "paused.");
        return text_content(oss.str());
    }

    // ---- 29. history ----
    if (name == "history") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        const std::string scope = to_lower(trim_str(args.value("scope", "auto")));
        if (scope != "auto" && scope != "edit" && scope != "studio") {
            throw ToolError("scope is auto, edit or studio.");
        }
        if (action == "status") {
            nlohmann::json studio_h = {
                {"loaded", studio_mcp_ != nullptr},
                {"can_undo", studio_mcp_ ? studio_mcp_->can_undo() : false},
                {"can_redo", studio_mcp_ ? studio_mcp_->can_redo() : false}
            };
            return json_content({
                {"ok", true},
                {"scope", scope},
                {"can_undo", active.can_undo() || (studio_mcp_ && studio_mcp_->can_undo())},
                {"can_redo", active.can_redo() || (studio_mcp_ && studio_mcp_->can_redo())},
                {"edit", {
                    {"can_undo", active.can_undo()},
                    {"can_redo", active.can_redo()},
                    {"undo_steps", active.undo_count()},
                    {"redo_steps", active.redo_count()}
                }},
                {"studio", std::move(studio_h)}
            });
        }
        const bool use_studio =
            (scope == "studio") ||
            (scope == "auto" && studio_mcp_ &&
             ((action == "undo" && !active.can_undo() && studio_mcp_->can_undo()) ||
              (action == "redo" && !active.can_redo() && studio_mcp_->can_redo())));
        if (use_studio) {
            auto& sm = ensure_studio_mcp_locked();
            const auto ds_res = sm.call_tool("history", {{"action", action}});
            if (ds_res.value("isError", false)) {
                const std::string msg = ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()
                    ? ds_res["content"][0].value("text", "Studio history failed.") : "Studio history failed.";
                throw ToolError(msg);
            }
            return ds_res.value("content", json_content({{"ok", true}, {"scope", "studio"}, {"action", action}}));
        }
        if (action == "undo") {
            if (!active.can_undo()) throw ToolError("Nothing to undo.");
            active.undo();
            if (!draft) meta.live_project_mutated = true;
        } else if (action == "redo") {
            if (!active.can_redo()) throw ToolError("Nothing to redo.");
            active.redo();
            if (!draft) meta.live_project_mutated = true;
        } else {
            throw ToolError("action is undo, redo or status.");
        }
        return text_content("Done. " + std::to_string(active.project().clips.size()) + " clips on the timeline.");
    }

    // ---- 31. save_project ----
    if (name == "save_project") {
        not_in_draft();
        const std::string target = to_lower(trim_str(args.value("target", "auto")));
        const std::string req_raw = (args.contains("path") && args["path"].is_string())
            ? trim_str(args["path"].get<std::string>()) : "";
        const std::string req_low = to_lower(req_raw);
        const bool is_studio_ext =
            (req_low.size() >= 8 && req_low.substr(req_low.size() - 8) == ".dstudio") ||
            (req_low.size() >= 12 && req_low.substr(req_low.size() - 12) == ".dstudio.zip") ||
            args.value("bundle", false);

        // Explicit legacy .dstudio / .dstudio.zip export path remains supported for compatibility.
        if (target == "studio" || (target == "auto" && is_studio_ext)) {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = nlohmann::json::object();
            if (!req_raw.empty()) ds_args["path"] = req_raw;
            if (args.contains("bundle")) ds_args["bundle"] = args["bundle"];
            if (args.contains("include_takes")) ds_args["includeTakes"] = args["include_takes"];
            else if (args.contains("includeTakes")) ds_args["includeTakes"] = args["includeTakes"];
            const auto ds_res = sm.call_tool("save_studio_project", ds_args);
            if (ds_res.value("isError", false)) {
                const std::string msg = ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()
                    ? ds_res["content"][0].value("text", "Failed to save studio project.") : "Failed to save studio project.";
                throw ToolError(msg);
            }
            const std::string saved_sp = sm.project_file_path();
            if (!saved_sp.empty()) {
                mutate([&](Project& q) { q.studio_project_path = saved_sp; });
            }
            return ds_res.value("content", json_content({{"saved", true}, {"target", "studio"}, {"path", saved_sp}}));
        }

        std::string target_path = project_file_path_;
        if (!req_raw.empty()) {
            std::string req_p = req_raw;
            const std::string ext = to_lower(fs::path(utf8_to_path(req_p)).extension().string());
            if (ext != ".dcut" && ext != ".room") {
                req_p += ".dcut";
            }
            target_path = req_p;
        }
        if (target_path.empty()) {
            throw ToolError("Pass `path` (e.g. D:/Projects/demo.dcut) to save a new project.");
        }
        const fs::path tp = utf8_to_path(target_path);
        std::error_code ec;
        if (tp.has_parent_path()) fs::create_directories(tp.parent_path(), ec);

        // Unified single-file .dcut v2 container: embeds AI Studio state inside `studio` whenever present.
        const bool embed_studio = (studio_mcp_ && target != "edit" &&
            (studio_mcp_->has_loaded_studio_content() || target == "all" || target == "unified"));
        SavedDocument doc;
        doc.version = embed_studio ? 2 : 1;
        doc.project = active.project();
        if (embed_studio) {
            doc.project.studio_project_path.reset();
            nlohmann::json sj = directstudio::to_json(studio_mcp_->snapshot_project());
            if (sj.contains("telaConfig") && sj["telaConfig"].is_object()) {
                sj["telaConfig"].erase("telaExe");
                sj["telaConfig"].erase("modelsDir");
                sj["telaConfig"].erase("extraModelDirs");
            }
            doc.extra_fields["studio"] = std::move(sj);
        }
        save_room_file(target_path, std::move(doc));
        project_file_path_ = path_to_generic_utf8(tp);
        project_title_ = path_to_utf8(tp.filename());
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;

        nlohmann::json resp = {
            {"saved", true},
            {"path", project_file_path_},
            {"title", project_title_},
            {"version", embed_studio ? 2 : 1},
            {"has_studio", embed_studio},
            {"unified", embed_studio}
        };
        return json_content(resp);
    }

    // ---- 45. new_project ----
    if (name == "new_project") {
        not_in_draft();
        const std::string mode = to_lower(trim_str(args.value("mode", "edit")));
        if (mode != "edit" && mode != "studio" && mode != "unified") {
            throw ToolError("mode is edit, studio or unified.");
        }
        const std::string title_raw = trim_str(args.value("title", args.value("name", "")));
        const std::string title = title_raw.empty() ? "Untitled.dcut" : title_raw;

        // Always reset the active editing timeline cleanly (prevents stale default Solid clips or 30fps mismatch).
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
        active.set_project_direct(std::move(np));
        active.clear_history();
        playhead_.store(0.0, std::memory_order_release);
        playing_.store(false, std::memory_order_release);
        project_title_ = title;
        project_file_path_.clear();
        ui_state_set_key("selected_clip_id", nullptr);

        meta.live_project_mutated = true;
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;
        meta.playback_changed = true;
        meta.playback_action = "seek";
        meta.playback_time = 0.0;
        meta.ui_changed = true;
        meta.ui_patch["selected_clip_id"] = nullptr;

        if (mode == "studio" || mode == "unified") {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = {{"name", title}};
            if (args.contains("template_id")) ds_args["templateId"] = args["template_id"];
            else if (args.contains("templateId")) ds_args["templateId"] = args["templateId"];
            if (args.contains("width")) ds_args["width"] = args["width"];
            if (args.contains("height")) ds_args["height"] = args["height"];
            if (args.contains("fps")) ds_args["fps"] = args["fps"];
            if (args.contains("project_path")) ds_args["projectPath"] = args["project_path"];
            else if (args.contains("projectPath")) ds_args["projectPath"] = args["projectPath"];
            if (args.contains("workspace_dir")) ds_args["workspaceDir"] = args["workspace_dir"];
            else if (args.contains("workspaceDir")) ds_args["workspaceDir"] = args["workspaceDir"];
            const auto ds_res = sm.call_tool("new_studio_project", ds_args);
            if (ds_res.value("isError", false)) {
                const std::string msg = ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()
                    ? ds_res["content"][0].value("text", "Failed to create studio project.") : "Failed to create studio project.";
                throw ToolError(msg);
            }
            if (mode == "studio") {
                return ds_res.value("content", json_content({{"ok", true}, {"mode", "studio"}}));
            }
        }

        nlohmann::json out = project_to_mcp_json_locked(active.project(), playhead_load());
        if (mode == "unified") out["mode"] = "unified";
        return json_content(out);
    }

    // ---- 46. open_project ----
    if (name == "open_project") {
        not_in_draft();
        const std::string path = trim_str(args.value("path", args.value("roomPath", "")));
        if (path.empty()) throw ToolError("path is required.");
        const fs::path fp = utf8_to_path(path);
        if (!fs::exists(fp)) throw ToolError("Project file not found: " + path);

        const std::string low_p = to_lower(path);
        const bool is_studio_file =
            args.value("_studio_open", false) ||
            (low_p.size() >= 8 && low_p.substr(low_p.size() - 8) == ".dstudio") ||
            (low_p.size() >= 12 && low_p.substr(low_p.size() - 12) == ".dstudio.zip");

        if (is_studio_file) {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = {{"path", path}};
            if (args.contains("extract_dir")) ds_args["extractDir"] = args["extract_dir"];
            else if (args.contains("extractDir")) ds_args["extractDir"] = args["extractDir"];
            const auto ds_res = sm.call_tool("open_studio_project", ds_args);
            if (ds_res.value("isError", false)) {
                const std::string msg = ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()
                    ? ds_res["content"][0].value("text", "Failed to open studio project.") : "Failed to open studio project.";
                throw ToolError(msg);
            }
            const std::string opened_sp = sm.project_file_path().empty() ? path_to_generic_utf8(fp) : sm.project_file_path();
            mutate([&](Project& q) { q.studio_project_path = opened_sp; });
            return ds_res.value("content", json_content({{"ok", true}, {"path", opened_sp}}));
        }

        const std::string source_format = to_lower(trim_str(args.value("sourceFormat", "")));
        if (args.contains("encryptedDraft") && !args.at("encryptedDraft").is_null() && !args.at("encryptedDraft").is_object()) {
            throw ToolError("ENCRYPTED_DRAFT_OPTIONS_INVALID: encryptedDraft must be an object.");
        }
        const bool has_encrypted_draft = args.contains("encryptedDraft") && args["encryptedDraft"].is_object();
        bool encrypted_hint_path = false;
        if (has_encrypted_draft) {
            std::error_code ecd;
            if (fs::is_directory(fp, ecd)) {
                encrypted_hint_path = true;
            } else {
                const std::string fn = to_lower(path_to_utf8(fp.filename()));
                encrypted_hint_path = fn.find("draft_content") != std::string::npos ||
                    fn.find("draft_info") != std::string::npos ||
                    (fn.size() > 9 && fn.compare(fn.size() - 9, 9, ".json.txt") == 0);
            }
        }
        if (is_capcut_project_path(path) || source_format == "capcut" || (has_encrypted_draft && encrypted_hint_path)) {
            CapCutImportOptions import_opts;
            if (has_encrypted_draft) {
                const auto& ed = args.at("encryptedDraft");
                const nlohmann::json mode_val = ed.contains("mode") ? ed.at("mode") : nlohmann::json("auto");
                if (!mode_val.is_string()) throw ToolError("ENCRYPTED_DRAFT_MODE_INVALID: encryptedDraft.mode must be a string.");
                bool mode_valid = false;
                import_opts.encrypted_mode = capcut::normalize_encrypted_draft_mode(mode_val.get<std::string>(), &mode_valid);
                if (!mode_valid) throw ToolError("ENCRYPTED_DRAFT_MODE_INVALID: mode must be plaintext_only, auto or require.");
                if (ed.contains("engineDir")) {
                    if (!ed.at("engineDir").is_string()) throw ToolError("ENCRYPTED_DRAFT_OPTIONS_INVALID: encryptedDraft.engineDir must be a string.");
                    import_opts.engine_dir = trim_str(ed.at("engineDir").get<std::string>());
                }
                if (ed.contains("adapterPath")) {
                    if (!ed.at("adapterPath").is_string()) throw ToolError("ENCRYPTED_DRAFT_OPTIONS_INVALID: encryptedDraft.adapterPath must be a string.");
                    import_opts.adapter_path = trim_str(ed.at("adapterPath").get<std::string>());
                }
                if (ed.contains("timeoutMs")) {
                    const auto& tv = ed.at("timeoutMs");
                    if (!tv.is_number_integer()) {
                        throw ToolError("ENCRYPTED_DRAFT_OPTIONS_INVALID: encryptedDraft.timeoutMs must be an integer.");
                    }
                    bool bad_range = false;
                    if (tv.is_number_unsigned()) {
                        const auto u = tv.get<uint64_t>();
                        bad_range = (u < 1 || u > 600000ULL);
                    } else {
                        const auto s = tv.get<int64_t>();
                        bad_range = (s < 1 || s > 600000LL);
                    }
                    if (bad_range) {
                        throw ToolError("ENCRYPTED_DRAFT_OPTIONS_INVALID: encryptedDraft.timeoutMs must be between 1 and 600000 (non-positive or out-of-range rejected).");
                    }
                    import_opts.timeout_ms = static_cast<int>(tv.get<int64_t>());
                }
            }
            CapCutImportResult imported;
            try {
                imported = import_capcut_project(path, import_opts);
            } catch (const std::exception& e) {
                throw ToolError(e.what());
            }
            if (args.value("dryRun", false)) {
                return json_content({{"ok", true}, {"dryRun", true}, {"title", imported.title}, {"importReport", imported.report}});
            }
            active.set_project_direct(std::move(imported.document.project));
            active.clear_history();
            playhead_.store(0.0, std::memory_order_release);
            playing_.store(false, std::memory_order_release);
            project_file_path_.clear();
            project_title_ = imported.title;
            ui_state_set_key("selected_clip_id", nullptr);

            meta.live_project_mutated = true;
            meta.project_meta_changed = true;
            meta.project_title = project_title_;
            meta.project_file_path = project_file_path_;
            meta.playback_changed = true;
            meta.playback_action = "seek";
            meta.playback_time = 0.0;
            meta.ui_changed = true;
            meta.ui_patch["selected_clip_id"] = nullptr;
            auto out = project_to_mcp_json_locked(active.project(), playhead_load());
            out["version"] = 1;
            out["title"] = project_title_;
            out["sourceFormat"] = "capcut_draft";
            out["importReport"] = std::move(imported.report);
            return json_content(std::move(out));
        }

        SavedDocument doc = load_room_file(path);
        const int doc_version = doc.version;
        bool has_studio = false;
        if (doc.extra_fields.contains("studio") && doc.extra_fields["studio"].is_object()) {
            auto sproj = directstudio::project_from_json(doc.extra_fields["studio"]);
            ensure_studio_mcp_locked().load_project_snapshot(std::move(sproj), path_to_generic_utf8(fp));
            has_studio = true;
        }
        active.set_project_direct(std::move(doc.project));
        active.clear_history();
        playhead_.store(0.0, std::memory_order_release);
        playing_.store(false, std::memory_order_release);
        project_file_path_ = path_to_generic_utf8(fp);
        project_title_ = path_to_utf8(fp.filename());
        ui_state_set_key("selected_clip_id", nullptr);

        meta.live_project_mutated = true;
        meta.project_meta_changed = true;
        meta.project_title = project_title_;
        meta.project_file_path = project_file_path_;
        meta.playback_changed = true;
        meta.playback_action = "seek";
        meta.playback_time = 0.0;
        meta.ui_changed = true;
        meta.ui_patch["selected_clip_id"] = nullptr;
        nlohmann::json out = project_to_mcp_json_locked(active.project(), playhead_load());
        out["version"] = doc_version;
        out["has_studio"] = has_studio;
        out["unified"] = has_studio;
        return json_content(out);
    }

    // ---- 53. draft_session ----
    if (name == "draft_session") {
        not_in_draft();
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action == "open") {
            while (drafts_.size() >= kMaxDrafts) {
                auto victim = drafts_.end();
                for (auto it = drafts_.begin(); it != drafts_.end(); ++it) {
                    if (it->second.pinned) continue;
                    if (victim == drafts_.end() || it->second.last_used < victim->second.last_used) {
                        victim = it;
                    }
                }
                if (victim == drafts_.end()) {
                    throw ToolError("DRAFT_SLOTS_EXHAUSTED: all draft slots are currently pinned by active crew desks.");
                }
                drafts_.erase(victim);
            }
            const bool pin_on_open = args.value("pin", false);
            const std::string owner_label = trim_str(args.value("owner", ""));
            std::string raw = generate_uuid();
            std::string tok;
            for (char ch : raw) if (ch != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
            auto [it, _] = drafts_.emplace(tok, DraftSession(tok, model_.project()));
            it->second.last_used = ++draft_tick_;
            it->second.pinned = pin_on_open;
            it->second.owner = owner_label;
            return json_content({
                {"ok", true},
                {"token", tok},
                {"endpoint_query", "?draft=" + tok},
                {"pinned", it->second.pinned},
                {"owner", it->second.owner},
                {"active_drafts", drafts_.size()}
            });
        }
        if (action == "list") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& [tok, ds] : drafts_) {
                arr.push_back({
                    {"token", tok},
                    {"calls", ds.calls},
                    {"last_tool", ds.last_tool},
                    {"clips", ds.model.project().clips.size()},
                    {"pinned", ds.pinned},
                    {"owner", ds.owner}
                });
            }
            return json_content({{"drafts", arr}});
        }
        const std::string tok = trim_str(args.value("token", ""));
        if (tok.empty()) throw ToolError("token is required for " + action + ".");
        if (action == "pin" || action == "unpin") {
            auto it = drafts_.find(tok);
            if (it == drafts_.end()) throw ToolError("Unknown draft token: " + tok);
            it->second.pinned = (action == "pin");
            const std::string owner_label = trim_str(args.value("owner", ""));
            if (!owner_label.empty()) it->second.owner = owner_label;
            return json_content({
                {"ok", true},
                {"token", tok},
                {"pinned", it->second.pinned},
                {"owner", it->second.owner}
            });
        }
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
        throw ToolError("action is open, diff, commit, discard, list, pin or unpin.");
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
        // v2.0 Unified workflow stage, studio UI & MCP group fields
        nlohmann::json studio_ui_patch = nlohmann::json::object();
        if (args.contains("stage") && args["stage"].is_string()) {
            const std::string v = to_lower(trim_str(args["stage"].get<std::string>()));
            if (v != "start" && v != "edit" && v != "assets" && v != "compose" && v != "produce" && v != "deliver") {
                throw ToolError("stage is start, edit, assets, compose, produce or deliver.");
            }
            patch["stage"] = v;
        }
        if (args.contains("subview") && args["subview"].is_string()) {
            const std::string v = to_lower(trim_str(args["subview"].get<std::string>()));
            if (v != "storyboard" && v != "canvas" && v != "stage3d" && v != "interactive" &&
                v != "adapt" && v != "sculta" && v != "localize" &&
                v != "assets" && v != "image" && v != "upscale" && v != "voice" && v != "extras") {
                throw ToolError("subview is storyboard, canvas, stage3d, interactive, adapt, sculta, localize, assets, image, upscale, voice or extras.");
            }
            patch["subview"] = v;
        }
        if (args.contains("studio_view_mode") && args["studio_view_mode"].is_string()) {
            const std::string v = to_lower(trim_str(args["studio_view_mode"].get<std::string>()));
            if (v != "storyboard" && v != "timeline") throw ToolError("studio_view_mode is storyboard or timeline.");
            patch["studio_view_mode"] = v;
            studio_ui_patch["viewMode"] = v;
        }
        if (args.contains("selected_shot_id") && (args["selected_shot_id"].is_string() || args["selected_shot_id"].is_null())) {
            patch["selected_shot_id"] = args["selected_shot_id"];
            studio_ui_patch["selectedShotId"] = args["selected_shot_id"].is_string() ? args["selected_shot_id"].get<std::string>() : "";
        }
        if (args.contains("selected_asset_id") && (args["selected_asset_id"].is_string() || args["selected_asset_id"].is_null())) {
            patch["selected_asset_id"] = args["selected_asset_id"];
            studio_ui_patch["selectedAssetId"] = args["selected_asset_id"].is_string() ? args["selected_asset_id"].get<std::string>() : "";
        }
        if (args.contains("left_take_id") && (args["left_take_id"].is_string() || args["left_take_id"].is_null())) {
            patch["left_take_id"] = args["left_take_id"];
            studio_ui_patch["leftTakeId"] = args["left_take_id"].is_string() ? args["left_take_id"].get<std::string>() : "";
        }
        if (args.contains("right_take_id") && (args["right_take_id"].is_string() || args["right_take_id"].is_null())) {
            patch["right_take_id"] = args["right_take_id"];
            studio_ui_patch["rightTakeId"] = args["right_take_id"].is_string() ? args["right_take_id"].get<std::string>() : "";
        }
        if (args.contains("tela_preview_mode") && args["tela_preview_mode"].is_string()) {
            const std::string v = to_lower(trim_str(args["tela_preview_mode"].get<std::string>()));
            if (v != "off" && v != "auto" && v != "on") throw ToolError("tela_preview_mode is off, auto or on.");
            patch["tela_preview_mode"] = v;
            studio_ui_patch["previewMode"] = v;
        }
        if (args.contains("tela_preview_proto") && args["tela_preview_proto"].is_string()) {
            const std::string v = to_lower(trim_str(args["tela_preview_proto"].get<std::string>()));
            if (v != "kitty" && v != "auto" && v != "off") throw ToolError("tela_preview_proto is kitty, auto or off.");
            patch["tela_preview_proto"] = v;
            studio_ui_patch["previewProto"] = v;
        }
        if (auto sc = opt_num(args, "tela_preview_scale")) {
            const double clamped = std::clamp(*sc, 0.5, 4.0);
            patch["tela_preview_scale"] = clamped;
            studio_ui_patch["previewScale"] = clamped;
        }
        if (args.contains("mcp_groups") && args["mcp_groups"].is_string()) {
            const std::string v = trim_str(args["mcp_groups"].get<std::string>());
            patch["mcp_groups"] = v;
            default_groups_override_ = v;
        }
        if (args.contains("edit_only") && args["edit_only"].is_boolean()) {
            const bool eo = args["edit_only"].get<bool>();
            patch["edit_only"] = eo;
            edit_only_mode_ = eo;
        }

        // OS GUI / shell / dialog / clipboard parity actions (handled natively in Desktop bridge, safe non-blocking in headless CLI)
        const bool dry_run = args.value("dry_run", false);
        const bool open_os = args.value("open_os", false) && !dry_run;
        nlohmann::json os_actions = nlohmann::json::object();

        if (args.contains("clipboard_text") && args["clipboard_text"].is_string()) {
            const std::string ctext = args["clipboard_text"].get<std::string>();
            bool written = false;
            if (!dry_run) written = write_os_clipboard_utf8(ctext);
            os_actions["clipboard"] = {
                {"ok", dry_run || written},
                {"dry_run", dry_run},
                {"written", written},
                {"bytes", ctext.size()}
            };
        }

        if (args.contains("reveal_path") && args["reveal_path"].is_string()) {
            const std::string rp = trim_str(args["reveal_path"].get<std::string>());
            if (rp.empty()) throw ToolError("reveal_path must be a non-empty local path.");
            std::error_code ec;
            const fs::path fp = utf8_to_path(rp);
            const bool exists = fs::exists(fp, ec);
            if (!exists) throw ToolError("Path not found for reveal_path: " + rp);
            const bool is_dir = fs::is_directory(fp, ec);
            const fs::path canon = fs::weakly_canonical(fp, ec);
            const fs::path final_p = ec ? fp : canon;
            bool revealed = false;
            if (open_os) revealed = reveal_path_os_shell(final_p, is_dir);
            os_actions["reveal"] = {
                {"ok", true},
                {"path", path_to_generic_utf8(final_p)},
                {"parent_dir", path_to_generic_utf8(is_dir ? final_p : final_p.parent_path())},
                {"is_dir", is_dir},
                {"exists", true},
                {"revealed", revealed},
                {"dry_run", dry_run}
            };
        }

        if (args.contains("dialog") && args["dialog"].is_string()) {
            const std::string dlg = to_lower(trim_str(args["dialog"].get<std::string>()));
            static const std::map<std::string, std::string> kDialogFallbacks = {
                {"open_project", "open_project(path)"},
                {"save_project", "save_project(path)"},
                {"import_media", "import_media(paths)"},
                {"pick_cube", "set_grade(clip_id, look='<path.cube>')"},
                {"import_captions", "import_export_captions(action='import', path)"},
                {"export_captions", "import_export_captions(action='export', path)"},
                {"pick_watch_dir", "organize_media(action='watch_disk', disk_path)"},
                {"pick_export_dir", "export(output_path)"},
                {"pick_whisper_bin", "transcribe_media(whisper_bin)"},
                {"pick_whisper_model", "model_manager(action='register_local', model_id, path)"},
                {"pick_onnx_runtime", "model_manager(action='set_onnx_runtime', dll_path)"},
                {"pick_sherpa_runtime", "model_manager(action='set_sherpa_onnx_runtime', dll_path)"}
            };
            auto dit = kDialogFallbacks.find(dlg);
            if (dit == kDialogFallbacks.end()) {
                throw ToolError("dialog is open_project, save_project, import_media, pick_cube, import_captions, export_captions, pick_watch_dir, pick_export_dir, pick_whisper_bin, pick_whisper_model, pick_onnx_runtime or pick_sherpa_runtime.");
            }
            os_actions["dialog"] = {
                {"ok", true},
                {"mode", "headless"},
                {"dialog", dlg},
                {"dry_run", dry_run},
                {"canceled", true},
                {"paths", nlohmann::json::array()},
                {"path", ""},
                {"requires_desktop_ui", true},
                {"fallback_tool", dit->second},
                {"hint", "Native OS file/save dialogs open interactively in DirectCut Desktop; in headless CLI pass an explicit path to " + dit->second + "."}
            };
        }

        if (patch.empty() && os_actions.empty() && !args.value("_allow_empty_read", false)) {
            throw ToolError("Provide at least one UI field or OS action (clipboard_text, reveal_path, dialog) to update.");
        }

        {
            std::lock_guard<std::mutex> ulk(ui_state_mu_);
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.key() != "toast") ui_state_[it.key()] = it.value();
                meta.ui_patch[it.key()] = it.value();
            }
        }
        if (!studio_ui_patch.empty() && studio_mcp_) {
            (void)studio_mcp_->call_tool("set_studio_ui", studio_ui_patch);
        }
        if (patch.contains("magic_engine")) magic_config_["engine_mode"] = patch["magic_engine"];
        if (patch.contains("magic_effort")) magic_config_["effort"] = patch["magic_effort"];
        if (!patch.empty()) meta.ui_changed = true;
        nlohmann::json resp = {{"applied", patch}, {"ui_state", ui_state_snapshot()}};
        if (!os_actions.empty()) resp["os_actions"] = std::move(os_actions);
        return json_content(resp);
    }

    // ---- 55. get_workspace_state ----
    if (name == "get_workspace_state") {
        const auto& gs = gpu_.summary();
        static const nlohmann::json lang_presets_j = []() {
            nlohmann::json out = nlohmann::json::array();
            for (const auto& lp : list_title_language_presets()) {
                out.push_back({
                    {"id", lp.id},
                    {"label", lp.label},
                    {"writing_direction", lp.writing_direction},
                    {"sample_text", lp.sample_text}
                });
            }
            return out;
        }();
        static const size_t resource_count = resource_definitions().size();
        nlohmann::json studio_summary = {{"initialized", studio_mcp_ != nullptr}};
        if (studio_mcp_) {
            const auto sp = studio_mcp_->snapshot_project();
            studio_summary["project_id"] = sp.id;
            studio_summary["name"] = sp.name;
            studio_summary["file_path"] = studio_mcp_->project_file_path();
            studio_summary["asset_count"] = sp.assets.size();
            studio_summary["shot_count"] = sp.shots.size();
            studio_summary["subtitle_count"] = sp.subtitles.size();
        }
        return json_content({
            {"version", mcp_ssot::kSsotVersion},
            {"tool_count", mcp_ssot::kSsotMcpToolCount},
            {"alias_count", mcp_ssot::kSsotAliasCount},
            {"resource_count", resource_count},
            {"title_language_presets", lang_presets_j},
            {"engine", {
                {"gpu_available", gs.available},
                {"device_name", gs.device_name},
                {"backend_name", gs.backend_name}
            }},
            {"paths", {
                {"default_export_dir", resolve_default_export_dir_utf8()},
                {"models_dir", models_cache_dir()}
            }},
            {"project", {
                {"title", project_title_},
                {"file_path", project_file_path_},
                {"width", p.width},
                {"height", p.height},
                {"fps", p.fps},
                {"hdr", p.hdr.value_or(false)},
                {"frame_quantize", p.is_frame_quantize()},
                {"magnetic_timeline", p.is_magnetic_timeline()},
                {"linkage", p.is_linkage()},
                {"duration", round3(p.duration())},
                {"asset_count", p.assets.size()},
                {"clip_count", p.clips.size()},
                {"video_tracks", p.video_tracks.size()},
                {"audio_tracks", p.audio_tracks.size()},
                {"studio_project_path", p.studio_project_path.value_or("")}
            }},
            {"studio", std::move(studio_summary)},
            {"playback", {
                {"playhead", round3(draft ? draft->playhead : playhead_load())},
                {"playing", draft ? false : playing_load()}
            }},
            {"history", {
                {"can_undo", active.can_undo()},
                {"can_redo", active.can_redo()},
                {"undo_steps", active.undo_count()},
                {"redo_steps", active.redo_count()}
            }},
            {"active_drafts", drafts_.size()},
            {"ui", ui_state_snapshot()}
        });
    }

    // ---- 56. batch_edit ----
    if (name == "batch_edit") {
        if (in_batch_) throw ToolError("batch_edit cannot be nested inside another batch_edit.");
        const nlohmann::json* steps_ptr = nullptr;
        if (args.contains("steps") && args["steps"].is_array() && !args["steps"].empty()) {
            steps_ptr = &args["steps"];
        } else if (args.contains("ops") && args["ops"].is_array() && !args["ops"].empty()) {
            steps_ptr = &args["ops"];
        } else if (args.contains("operations") && args["operations"].is_array() && !args["operations"].empty()) {
            steps_ptr = &args["operations"];
        }
        if (!steps_ptr) {
            throw ToolError("steps (or ops) array (1..64 items) is required.");
        }
        const auto& steps = *steps_ptr;
        if (steps.size() > 64) throw ToolError("batch_edit supports at most 64 steps per call.");
        const bool stop_on_error = args.value("stop_on_error", true);

        const Project rollback_proj = active.project();
        const double rollback_ph = draft ? draft->playhead : playhead_load();
        const bool rollback_playing = playing_load();
        const nlohmann::json rollback_ui = ui_state_snapshot();
        const std::string rollback_title = project_title_;
        const std::string rollback_path = project_file_path_;
        bool studio_tx_active = false;
        if (studio_mcp_) {
            studio_mcp_->begin_external_transaction("batch_edit");
            studio_tx_active = true;
        }

        struct BatchGuard {
            bool& flag;
            explicit BatchGuard(bool& f) : flag(f) { flag = true; }
            ~BatchGuard() { flag = false; }
        } guard(in_batch_);

        auto do_rollback = [&]() {
            active.set_project_direct(rollback_proj);
            if (draft) draft->playhead = rollback_ph; else { playhead_.store(rollback_ph, std::memory_order_release); playing_.store(rollback_playing, std::memory_order_release); }
            ui_state_replace(rollback_ui);
            project_title_ = rollback_title;
            project_file_path_ = rollback_path;
            if (studio_tx_active && studio_mcp_) {
                studio_mcp_->rollback_external_transaction();
                studio_tx_active = false;
            }
            meta.live_project_mutated = false;
            meta.ui_changed = false;
            meta.ui_patch = nlohmann::json::object();
        };

        nlohmann::json results = nlohmann::json::array();
        size_t ok_count = 0;

        for (size_t idx = 0; idx < steps.size(); ++idx) {
            const auto& st = steps[idx];
            if (!st.is_object() || !st.contains("tool") || !st["tool"].is_string()) {
                if (stop_on_error) {
                    do_rollback();
                    throw ToolError("batch_edit rolled back at step " + std::to_string(idx) + ": missing tool name.");
                }
                results.push_back({{"step", idx}, {"ok", false}, {"error", "missing tool name"}});
                continue;
            }
            const std::string step_tool = st["tool"].get<std::string>();
            const nlohmann::json step_args = (st.contains("arguments") && st["arguments"].is_object())
                ? st["arguments"] : nlohmann::json::object();
            // If studio_mcp_ wasn't open yet and a studio tool is about to run, open transaction first for atomic rollback
            if (!studio_tx_active) {
                const auto* cat = find_ssot_tool(step_tool);
                const auto* al = find_ssot_alias(step_tool);
                const bool touches_studio = (cat && cat->group == "studio") || (al != nullptr);
                if (touches_studio) {
                    ensure_studio_mcp_locked().begin_external_transaction("batch_edit");
                    studio_tx_active = true;
                }
            }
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
                    do_rollback();
                    throw ToolError("batch_edit rolled back at step " + std::to_string(idx) + " (" + step_tool + "): " + ex.what());
                }
                results.push_back({{"step", idx}, {"tool", step_tool}, {"ok", false}, {"error", ex.what()}});
            }
        }
        if (studio_tx_active && studio_mcp_) {
            studio_mcp_->commit_external_transaction();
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
            const auto ui_snap = ui_state_snapshot();
            return json_content({
                {"action", "get_config"},
                {"config", magic_config_},
                {"magic_engine", ui_snap.value("magic_engine", "local")},
                {"magic_effort", ui_snap.value("magic_effort", "medium")}
            });
        }

        if (action == "set_config") {
            not_in_draft();
            nlohmann::json applied = nlohmann::json::object();
            if (args.contains("engine_mode") && args["engine_mode"].is_string()) {
                const std::string v = to_lower(trim_str(args["engine_mode"].get<std::string>()));
                if (v != "local" && v != "cli" && v != "api") throw ToolError("engine_mode is local, cli or api.");
                magic_config_["engine_mode"] = v;
                ui_state_set_key("magic_engine", v);
                meta.ui_patch["magic_engine"] = v;
                meta.ui_changed = true;
                applied["engine_mode"] = v;
            }
            if (args.contains("effort") && args["effort"].is_string()) {
                const std::string v = to_lower(trim_str(args["effort"].get<std::string>()));
                if (v != "low" && v != "medium" && v != "high") throw ToolError("effort is low, medium or high.");
                magic_config_["effort"] = v;
                ui_state_set_key("magic_effort", v);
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
        mctx.playhead = opt_num(args, "playhead").value_or(draft ? draft->playhead : playhead_load());
        if (args.contains("selected_clip_id") && args["selected_clip_id"].is_string()) {
            mctx.selected_clip_id = trim_str(args["selected_clip_id"].get<std::string>());
        } else {
            const auto ui_snap = ui_state_snapshot();
            if (ui_snap.contains("selected_clip_id") && ui_snap["selected_clip_id"].is_string()) {
                mctx.selected_clip_id = ui_snap["selected_clip_id"].get<std::string>();
            }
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
            const double rollback_ph = draft ? draft->playhead : playhead_load();
            const nlohmann::json rollback_ui = ui_state_snapshot();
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
                    if (draft) draft->playhead = rollback_ph; else playhead_.store(rollback_ph, std::memory_order_release);
                    ui_state_replace(rollback_ui);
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
                {"version", mcp_ssot::kSsotVersion},
                {"license", "GPL-3.0-or-later OR Commercial"},
                {"commercial_license", "COMMERCIAL_LICENSE.md"},
                {"third_party_notices", "THIRD_PARTY_NOTICES.md"},
                {"mcp_tools", tool_definitions().size()},
                {"mcp_resources", resource_definitions().size()},
                {"engine", "C++20 + wgpu-native WGSL + FFmpeg 9.1 LGPL v3.0 + miniaudio + dynamic ONNX Runtime + External Tela AI Studio"},
                {"ffmpeg_compliance", "Dynamically linked GNU LGPL v3.0 shared FFmpeg libraries (no GPL/libx264/libx265 bundled)."},
                {"repository", "https://github.com/superfang-119/DirectCut"}
            });
        }
        if (action == "check") {
            return json_content({
                {"action", "check"},
                {"ok", true},
                {"checked", true},
                {"packaged", false},
                {"current_version", mcp_ssot::kSsotVersion},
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
            {"version", mcp_ssot::kSsotVersion},
            {"current_version", mcp_ssot::kSsotVersion},
            {"auto_check", updater_auto_check_},
            {"state", "idle"},
            {"update_available", false},
            {"packaged", false},
            {"mode", "headless"}
        });
    }

    // ---- 138. manage_agent_crew (headless C++ fallback; allowed inside ?draft=) ----
    if (name == "manage_agent_crew") {
        const std::string action = to_lower(trim_str(args.value("action", "list_desks")));
        auto desk_to_json = [](const HeadlessCrewDesk& d) -> nlohmann::json {
            return {
                {"deskId", d.desk_id},
                {"title", d.title},
                {"role", d.role},
                {"color", d.color},
                {"agentId", d.agent_id},
                {"model", d.model},
                {"mcpGroups", d.mcp_groups},
                {"isolationMode", d.isolation_mode},
                {"draftToken", d.draft_token.empty() ? nlohmann::json(nullptr) : nlohmann::json(d.draft_token)},
                {"status", d.status},
                {"pendingQuestion", d.pending_question},
                {"lastPrompt", d.last_prompt},
                {"createdAt", d.created_ms}
            };
        };
        auto find_desk = [&](const std::string& id) -> HeadlessCrewDesk* {
            for (auto& d : crew_desks_) {
                if (d.desk_id == id) return &d;
            }
            return nullptr;
        };

        if (action == "list_agents") {
            const nlohmann::json agents = nlohmann::json::array({
                {{"id", "codex"}, {"label", "Codex CLI"}, {"installed", false}},
                {{"id", "claude"}, {"label", "Claude Code"}, {"installed", false}},
                {{"id", "agy"}, {"label", "Antigravity CLI"}, {"installed", false}},
                {{"id", "dsh"}, {"label", "DeepSeek Harness"}, {"installed", false}},
                {{"id", "workbuddy"}, {"label", "WorkBuddy"}, {"installed", false}},
                {{"id", "opencode"}, {"label", "OpenCode"}, {"installed", false}},
                {{"id", "gemini"}, {"label", "Gemini CLI"}, {"installed", false}},
                {{"id", "kimi"}, {"label", "Kimi Code"}, {"installed", false}},
                {{"id", "cursor"}, {"label", "Cursor Agent"}, {"installed", false}}
            });
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"agents", agents}});
        }
        if (action == "list_desks") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& d : crew_desks_) arr.push_back(desk_to_json(d));
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"desks", arr}});
        }
        if (action == "gpu_lock_status") {
            return json_content({
                {"ok", true},
                {"action", action},
                {"mode", "headless"},
                {"concurrency", 1},
                {"active", nlohmann::json::array()},
                {"queued", nlohmann::json::array()}
            });
        }
        if (action == "spawn_desk") {
            const std::string role = to_lower(trim_str(args.value("role", "editor")));
            const std::string iso = args.contains("isolation_mode") && args["isolation_mode"].is_string()
                ? to_lower(trim_str(args["isolation_mode"].get<std::string>()))
                : ((role == "editor" || role == "race") ? "draft" : "live");
            const std::string default_groups =
                role == "director" ? "all" :
                role == "storyboard" ? "studio" :
                role == "producer" ? "studio,media" :
                role == "race" ? "edit,media" :
                role == "qa" ? "edit,export,system" : "edit,export,media";
            static const char* kPalette[] = {"#38bdf8", "#a855f7", "#22c55e", "#f59e0b", "#ec4899", "#14b8a6"};
            HeadlessCrewDesk d;
            d.desk_id = trim_str(args.value("desk_id", ""));
            if (d.desk_id.empty()) {
                d.desk_id = "desk-" + role + "-" + std::to_string(++crew_seq_);
            } else {
                ++crew_seq_;
            }
            d.title = trim_str(args.value("title", d.desk_id));
            d.role = role;
            d.color = kPalette[crew_seq_ % 6];
            d.agent_id = trim_str(args.value("agent_id", "codex"));
            d.model = trim_str(args.value("model", ""));
            d.mcp_groups = trim_str(args.value("mcp_groups", default_groups));
            d.isolation_mode = iso;
            d.created_ms = static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::system_clock::now().time_since_epoch()).count());
            if (iso == "draft") {
                while (drafts_.size() >= kMaxDrafts) {
                    auto victim = drafts_.end();
                    for (auto it = drafts_.begin(); it != drafts_.end(); ++it) {
                        if (it->second.pinned) continue;
                        if (victim == drafts_.end() || it->second.last_used < victim->second.last_used) victim = it;
                    }
                    if (victim == drafts_.end()) {
                        throw ToolError("DRAFT_SLOTS_EXHAUSTED: all draft slots are currently pinned by active crew desks.");
                    }
                    drafts_.erase(victim);
                }
                std::string raw = generate_uuid();
                std::string tok;
                for (char ch : raw) if (ch != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
                auto [it, _] = drafts_.emplace(tok, DraftSession(tok, model_.project()));
                it->second.last_used = ++draft_tick_;
                it->second.pinned = true;
                it->second.owner = d.desk_id;
                d.draft_token = tok;
            }
            crew_desks_.push_back(d);
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"desk", desk_to_json(d)}});
        }
        const std::string desk_id = trim_str(args.value("desk_id", ""));
        if (action == "compare_drafts") {
            auto resolve_tok = [&](const std::string& id_or_tok) -> std::string {
                if (id_or_tok.empty()) return "";
                if (auto* dk = find_desk(id_or_tok); dk && !dk->draft_token.empty()) return dk->draft_token;
                if (drafts_.count(id_or_tok)) return id_or_tok;
                return "";
            };
            const std::string tok_a = resolve_tok(desk_id);
            const std::string tok_b = resolve_tok(trim_str(args.value("desk_id_b", "")));
            nlohmann::json out = {{"ok", true}, {"action", action}, {"mode", "headless"}};
            if (!tok_a.empty()) out["diff_a"] = compute_draft_diff_locked(tok_a);
            if (!tok_b.empty()) out["diff_b"] = compute_draft_diff_locked(tok_b);
            if (tok_a.empty() && tok_b.empty()) throw ToolError("No valid draft token found for compare_drafts.");
            return json_content(out);
        }
        auto* dk = find_desk(desk_id);
        if (!dk) throw ToolError("Unknown crew desk: " + desk_id);
        if (action == "send_prompt") {
            dk->last_prompt = trim_str(args.value("prompt", ""));
            dk->status = "idle";
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"desk", desk_to_json(*dk)}});
        }
        if (action == "cancel_desk") {
            dk->status = "idle";
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"desk", desk_to_json(*dk)}});
        }
        if (action == "resolve_needs_you") {
            dk->pending_question.clear();
            dk->status = "idle";
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"approved", args.value("approved", false)}, {"desk", desk_to_json(*dk)}});
        }
        if (action == "merge_draft") {
            if (dk->draft_token.empty()) throw ToolError("Desk has no draft sandbox to merge: " + desk_id);
            auto it = drafts_.find(dk->draft_token);
            if (it == drafts_.end()) throw ToolError("Draft token missing for desk: " + dk->draft_token);
            const auto diff = compute_draft_diff_locked(dk->draft_token);
            Project final_proj = it->second.model.project();
            model_.mutate([&](Project& q) { q = final_proj; });
            drafts_.erase(it);
            dk->draft_token.clear();
            dk->status = "done";
            meta.live_project_mutated = true;
            const std::string loser = trim_str(args.value("discard_loser_desk_id", ""));
            if (!loser.empty()) {
                if (auto* lk = find_desk(loser); lk && !lk->draft_token.empty()) {
                    drafts_.erase(lk->draft_token);
                    lk->draft_token.clear();
                }
            }
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"merged", true}, {"diff", diff}, {"desk", desk_to_json(*dk)}});
        }
        if (action == "close_desk") {
            if (!dk->draft_token.empty()) {
                drafts_.erase(dk->draft_token);
            }
            crew_desks_.erase(std::remove_if(crew_desks_.begin(), crew_desks_.end(),
                [&](const HeadlessCrewDesk& item) { return item.desk_id == desk_id; }), crew_desks_.end());
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"closed", desk_id}});
        }
        throw ToolError("Unsupported manage_agent_crew action: " + action);
    }

    // ---- 139. manage_director_notes (headless C++ fallback; allowed inside ?draft=) ----
    if (name == "manage_director_notes") {
        const std::string action = to_lower(trim_str(args.value("action", "list")));
        auto note_to_json = [](const HeadlessDirectorNote& n) -> nlohmann::json {
            return {
                {"noteId", n.note_id},
                {"anchorKind", n.anchor_kind},
                {"stage", n.stage},
                {"timecodeSec", n.timecode_sec},
                {"clipId", n.clip_id},
                {"track", n.track},
                {"shotId", n.shot_id},
                {"takeId", n.take_id},
                {"nodeId", n.node_id},
                {"draftToken", n.draft_token},
                {"comment", n.comment},
                {"frameDataUrl", n.frame_data_url},
                {"deskId", n.desk_id},
                {"status", n.status},
                {"createdAt", n.created_ms}
            };
        };
        if (action == "list") {
            const std::string f_desk = trim_str(args.value("desk_id", ""));
            const std::string f_status = to_lower(trim_str(args.value("status", "")));
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& n : director_notes_) {
                if (!f_desk.empty() && n.desk_id != f_desk) continue;
                if (!f_status.empty() && n.status != f_status) continue;
                arr.push_back(note_to_json(n));
            }
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"count", arr.size()}, {"notes", arr}});
        }
        if (action == "add") {
            const std::string comment = trim_str(args.value("comment", ""));
            if (comment.empty()) throw ToolError("comment is required for manage_director_notes(add).");
            HeadlessDirectorNote n;
            n.note_id = "note_" + std::to_string(++note_seq_);
            n.anchor_kind = trim_str(args.value("anchor_kind", "timeline_frame"));
            n.stage = trim_str(args.value("stage", "edit"));
            n.timecode_sec = args.value("timecode_sec", 0.0);
            n.clip_id = trim_str(args.value("clip_id", ""));
            n.track = trim_str(args.value("track", ""));
            n.shot_id = trim_str(args.value("shot_id", ""));
            n.take_id = trim_str(args.value("take_id", ""));
            n.node_id = trim_str(args.value("node_id", ""));
            n.draft_token = trim_str(args.value("draft_token", draft ? draft->token : ""));
            n.comment = comment;
            n.frame_data_url = trim_str(args.value("frame_data_url", ""));
            n.desk_id = trim_str(args.value("desk_id", ""));
            n.status = "open";
            n.created_ms = static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::system_clock::now().time_since_epoch()).count());
            director_notes_.push_back(n);
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"note", note_to_json(n)}});
        }
        if (action == "clear_resolved") {
            const size_t before = director_notes_.size();
            director_notes_.erase(std::remove_if(director_notes_.begin(), director_notes_.end(),
                [](const HeadlessDirectorNote& n) { return n.status == "resolved"; }), director_notes_.end());
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"removed", before - director_notes_.size()}});
        }
        const std::string nid = trim_str(args.value("note_id", ""));
        if (action == "update") {
            for (auto& n : director_notes_) {
                if (n.note_id != nid) continue;
                if (args.contains("comment") && args["comment"].is_string()) n.comment = trim_str(args["comment"].get<std::string>());
                if (args.contains("desk_id") && args["desk_id"].is_string()) n.desk_id = trim_str(args["desk_id"].get<std::string>());
                if (args.contains("status") && args["status"].is_string()) n.status = to_lower(trim_str(args["status"].get<std::string>()));
                return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"note", note_to_json(n)}});
            }
            throw ToolError("Unknown director note: " + nid);
        }
        if (action == "remove") {
            const size_t before = director_notes_.size();
            director_notes_.erase(std::remove_if(director_notes_.begin(), director_notes_.end(),
                [&](const HeadlessDirectorNote& n) { return n.note_id == nid; }), director_notes_.end());
            if (director_notes_.size() == before) throw ToolError("Unknown director note: " + nid);
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"removed", nid}});
        }
        if (action == "dispatch" || action == "resolve") {
            std::unordered_set<std::string> targets;
            if (!nid.empty()) targets.insert(nid);
            if (args.contains("note_ids") && args["note_ids"].is_array()) {
                for (const auto& v : args["note_ids"]) {
                    if (v.is_string()) targets.insert(trim_str(v.get<std::string>()));
                }
            }
            const std::string target_desk = trim_str(args.value("desk_id", ""));
            nlohmann::json updated = nlohmann::json::array();
            for (auto& n : director_notes_) {
                const bool hit = targets.empty()
                    ? (action == "dispatch" ? (n.status == "open" && (target_desk.empty() || n.desk_id.empty() || n.desk_id == target_desk)) : n.status != "resolved")
                    : (targets.count(n.note_id) > 0);
                if (!hit) continue;
                if (action == "dispatch") {
                    if (!target_desk.empty()) n.desk_id = target_desk;
                    n.status = "dispatched";
                } else {
                    n.status = "resolved";
                }
                updated.push_back(note_to_json(n));
            }
            return json_content({{"ok", true}, {"action", action}, {"mode", "headless"}, {"count", updated.size()}, {"notes", updated}});
        }
        throw ToolError("Unsupported manage_director_notes action: " + action);
    }

    throw ToolError("No tool called " + name + ".");
}

} // namespace directcut
