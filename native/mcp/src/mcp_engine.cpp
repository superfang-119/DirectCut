#include "openeditroom/audio_engine.hpp"
#include "openeditroom/audio_mastering.hpp"
#include "openeditroom/color_grade.hpp"
#include "openeditroom/fcpxml_exporter.hpp"
#include "openeditroom/magic_fastpath.hpp"
#include "openeditroom/mcp_engine.hpp"
#include "openeditroom/project_health.hpp"
#include "openeditroom/room_io.hpp"
#include "openeditroom/text_renderer.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_set>

namespace fs = std::filesystem;

namespace openeditroom {

namespace {

struct ToolError : public std::runtime_error {
    using std::runtime_error::runtime_error;
};

double round3(double v) {
    return std::round(v * 1000.0) / 1000.0;
}

std::string to_upper(std::string s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

std::string to_lower(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

std::string trim_str(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    const auto b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

std::string rgba_to_hex(const RGBA& c) {
    auto byte = [](double v) { return static_cast<int>(std::clamp(std::lround(v * 255.0), 0L, 255L)); };
    std::ostringstream oss;
    oss << '#' << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << byte(c.r)
        << std::setw(2) << byte(c.g)
        << std::setw(2) << byte(c.b);
    return oss.str();
}

std::optional<RGBA> parse_hex_color(const nlohmann::json& j) {
    if (!j.is_string()) return std::nullopt;
    std::string s = trim_str(j.get<std::string>());
    if (!s.empty() && s[0] == '#') s.erase(s.begin());
    if (s.size() != 6) throw ToolError("Colors are hex, like #FF4A1C.");
    unsigned int val = 0;
    for (char ch : s) {
        if (!std::isxdigit(static_cast<unsigned char>(ch))) throw ToolError("Colors are hex, like #FF4A1C.");
    }
    val = static_cast<unsigned int>(std::stoul(s, nullptr, 16));
    return RGBA{
        static_cast<double>((val >> 16) & 0xFF) / 255.0,
        static_cast<double>((val >> 8) & 0xFF) / 255.0,
        static_cast<double>(val & 0xFF) / 255.0,
        1.0
    };
}

std::optional<double> opt_num(const nlohmann::json& args, const std::string& key) {
    if (args.contains(key) && args[key].is_number()) return args[key].get<double>();
    return std::nullopt;
}

double req_num(const nlohmann::json& args, const std::string& key) {
    if (auto v = opt_num(args, key)) return *v;
    throw ToolError(key + " is needed, in seconds.");
}

double standard_fps(double fps) {
    static constexpr double kStd[] = {23.976, 24.0, 25.0, 29.97, 30.0, 50.0, 59.94, 60.0, 100.0, 119.88, 120.0};
    double best = 30.0;
    double best_d = 1e9;
    for (double s : kStd) {
        const double d = std::abs(fps - s);
        if (d < best_d) { best_d = d; best = s; }
    }
    return best;
}

nlohmann::json text_content(const std::string& s) {
    return nlohmann::json::array({{{"type", "text"}, {"text", s}}});
}

nlohmann::json json_content(const nlohmann::json& v) {
    return text_content(v.dump(2));
}

const MediaAsset& find_asset_arg(const nlohmann::json& args, const Project& p) {
    if (!args.contains("asset_id") || !args["asset_id"].is_string()) {
        throw ToolError("asset_id is needed (see list_media).");
    }
    const std::string q = args["asset_id"].get<std::string>();
    const std::string qu = to_upper(q);
    for (const auto& a : p.assets) {
        if (to_upper(a.id) == qu || a.name == q) return a;
    }
    throw ToolError("No library item with id " + q + ". list_media has them.");
}

const Clip& find_clip_arg(const nlohmann::json& args, const Project& p) {
    if (!args.contains("clip_id") || !args["clip_id"].is_string()) {
        throw ToolError("clip_id is needed (see get_project).");
    }
    const std::string qu = to_upper(args["clip_id"].get<std::string>());
    for (const auto& c : p.clips) {
        if (to_upper(c.id) == qu) {
            if (p.is_track_locked(c.track_id)) throw ToolError("That clip is on a locked track.");
            return c;
        }
    }
    throw ToolError("No clip with id " + args["clip_id"].get<std::string>() + ". get_project has them.");
}

std::string resolve_track_id(const std::string& name, const Project& p, TrackKind kind) {
    const std::string n = to_upper(trim_str(name));
    const char prefix = (kind == TrackKind::Video) ? 'V' : 'A';
    if (n.size() < 2 || n[0] != prefix) {
        throw ToolError(name + " isn't a " + (kind == TrackKind::Video ? "video track (V1, V2...)" : "audio track (A1, A2...)"));
    }
    int idx = 0;
    try { idx = std::stoi(n.substr(1)); } catch (...) { idx = 0; }
    const auto& list = (kind == TrackKind::Video) ? p.video_tracks : p.audio_tracks;
    if (idx < 1 || idx > static_cast<int>(list.size())) {
        throw ToolError("There's no " + n + "; there are " + std::to_string(list.size()) + ". add_track adds one.");
    }
    if (list[static_cast<size_t>(idx - 1)].locked) throw ToolError(n + " is locked.");
    return list[static_cast<size_t>(idx - 1)].id;
}

bool is_supported_media_ext(const fs::path& p) {
    static const std::set<std::string> kExts = {
        ".mp4", ".mov", ".mkv", ".webm", ".avi", ".mxf", ".ts", ".mts", ".m2ts", ".m4v",
        ".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".opus",
        ".png", ".jpg", ".jpeg", ".webp", ".bmp"
    };
    return kExts.count(to_lower(p.extension().string())) > 0;
}

} // namespace

McpEngine::McpEngine(DecoderPool& decoders, WgpuCompositor& gpu)
    : decoders_(decoders), gpu_(gpu), model_(Project::make_default()) {}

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

// ============================================================================
// Draft Sandbox Lifecycle (?draft=<token>)
// ============================================================================

std::string McpEngine::open_draft() {
    std::lock_guard<std::mutex> lk(mu_);
    std::string raw = generate_uuid();
    std::string tok;
    for (char c : raw) if (c != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
    drafts_.emplace(tok, DraftSession(tok, model_.project()));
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
            if (bit->second->green_screen != c.green_screen || bit->second->mask != c.mask || bit->second->voice_isolation != c.voice_isolation) fields.push_back("effects");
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
        const std::string tk = (c.transition_in->kind == TransitionKind::DipToBlack) ? "dipToBlack"
            : (c.transition_in->kind == TransitionKind::Wipe ? "wipe" : "dissolve");
        d["transition_in"] = {{"kind", tk}, {"duration", round3(c.transition_in->duration)}};
    }
    if (c.kind == ClipKind::Text) {
        d["text"] = c.text.text;
        d["style"] = {
            {"font", c.text.font_name.empty() ? "System" : c.text.font_name},
            {"size", round3(c.text.size)},
            {"bold", c.text.bold},
            {"color", rgba_to_hex(c.text.color)},
            {"x", round3(c.text.x)},
            {"y", round3(c.text.y)}
        };
    }
    if (c.kind == ClipKind::Solid) d["color"] = rgba_to_hex(c.color);
    if (c.transform.has_value() && !c.transform->is_identity()) {
        nlohmann::json tj = {
            {"scale", round3(c.transform->scale)},
            {"x", round3(c.transform->x)},
            {"y", round3(c.transform->y)}
        };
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
            {"feather", round3(m.feather)}, {"corners", round3(m.corners)}, {"shadow", round3(m.shadow)}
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
        {"caption_fixes", cap_fixes_j}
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

    std::lock_guard<std::mutex> lk(mu_);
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

    // ---- 1. get_project ----
    if (name == "get_project") {
        return json_content(project_to_mcp_json_locked(p, draft ? draft->playhead : playhead_));
    }

    // ---- 2. list_media ----
    if (name == "list_media") {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& a : p.assets) arr.push_back(asset_to_mcp_json_locked(a, true, &p));
        return json_content(arr);
    }

    // ---- 3. list_looks ----
    if (name == "list_looks") {
        return json_content(ColorGrade::built_in_looks());
    }

    // ---- 4. import_media ----
    if (name == "import_media") {
        not_in_draft();
        if (!args.contains("paths") || !args["paths"].is_array()) throw ToolError("paths array is required.");
        std::vector<fs::path> files;
        for (const auto& pj : args["paths"]) {
            if (!pj.is_string()) continue;
            fs::path fp = utf8_to_path(pj.get<std::string>());
            if (!fs::exists(fp)) throw ToolError("No file at " + pj.get<std::string>());
            if (fs::is_directory(fp)) {
                for (const auto& entry : fs::recursive_directory_iterator(fp)) {
                    if (entry.is_regular_file() && is_supported_media_ext(entry.path())) {
                        files.push_back(entry.path());
                    }
                }
            } else {
                files.push_back(fp);
            }
        }
        nlohmann::json imported = nlohmann::json::array();
        int failed = 0;
        int deduplicated = 0;
        auto norm_path = [](std::string s) {
            for (char& ch : s) {
                if (ch == '\\') ch = '/';
                if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
            return s;
        };
        for (const auto& fp : files) {
            const std::string utf8p = path_to_generic_utf8(fp);
            const std::string key = norm_path(utf8p);
            const MediaAsset* existing = nullptr;
            for (const auto& a : active.project().assets) {
                if (norm_path(a.path) == key) { existing = &a; break; }
            }
            if (existing) {
                ++deduplicated;
                imported.push_back(asset_to_mcp_json_locked(*existing, false));
                continue;
            }
            const auto probed = probe_media_file(utf8p);
            if (!probed.ok) { ++failed; continue; }
            MediaAsset asset = probed.asset;
            active.add_asset(asset);
            meta.live_project_mutated = true;
            imported.push_back(asset_to_mcp_json_locked(asset, false));
        }
        return json_content({{"imported", imported}, {"failed", failed}, {"deduplicated", deduplicated}});
    }

    // ---- 5. download_media ----
    if (name == "download_media") {
        const std::string url = trim_str(args.value("url", ""));
        if (url.rfind("https://", 0) != 0) throw ToolError("url is needed: an https link to the audio file.");
        for (char ch : url) {
            if (ch == '"' || ch == '\'' || ch == ';' || ch == '&' || ch == '|' || ch == '\n' || ch == '\r') {
                throw ToolError("Invalid character in url.");
            }
        }
        fs::path dl_dir = utf8_to_path(ai_cache_root()) / "Downloads";
        std::error_code ec;
        fs::create_directories(dl_dir, ec);
        std::string safe_name = trim_str(args.value("name", "audio-" + generate_uuid().substr(0, 8)));
        for (char& ch : safe_name) {
            if (!(std::isalnum(static_cast<unsigned char>(ch)) || ch == '-' || ch == '_' || ch == '.' || ch == ' ')) ch = '_';
        }
        std::string ext = ".mp3";
        if (to_lower(url).find(".wav") != std::string::npos) ext = ".wav";
        else if (to_lower(url).find(".m4a") != std::string::npos) ext = ".m4a";
        if (to_lower(safe_name).find(ext) == std::string::npos) safe_name += ext;
        const fs::path dst = dl_dir / utf8_to_path(safe_name);

        const std::string cmd = "curl -fLsS --retry 2 --connect-timeout 15 -o \"" + path_to_generic_utf8(dst) + "\" \"" + url + "\"";
        const int rc = std::system(cmd.c_str());
        if (rc != 0 || !fs::exists(dst)) throw ToolError("Couldn't download audio from " + url);

        const auto probed = probe_media_file(path_to_generic_utf8(dst));
        if (!probed.ok) throw ToolError("Downloaded file is not readable audio.");
        MediaAsset asset = probed.asset;
        active.add_asset(asset);
        if (!draft) meta.live_project_mutated = true;
        else draft->base.assets.push_back(asset);

        nlohmann::json added = asset_to_mcp_json_locked(asset, false);
        added["saved_to"] = path_to_generic_utf8(dst);
        return json_content({{"added", added}, {"note", "In the library now; add it with add_clip."}});
    }

    // ---- 6. analyze_media ----
    if (name == "analyze_media") {
        const auto& a = find_asset_arg(args, p);
        const std::string src = a.playable_path.value_or(a.path);
        if (a.kind == MediaKind::Audio) {
            auto m = analyze_music_file(src, true);
            if (!m.has_value()) throw ToolError("Couldn't read the sound in " + a.name + ".");
            nlohmann::json bars = nlohmann::json::array();
            for (size_t i = 0; i < m->beats.size() && bars.size() < 80; ++i) {
                if (m->is_bar_start(static_cast<int>(i))) bars.push_back(round3(m->beats[i]));
            }
            return json_content({
                {"bpm", round3(m->bpm)},
                {"beat_length", round3(m->period())},
                {"beat_count", m->beats.size()},
                {"first_beat", round3(m->beats.empty() ? 0.0 : m->beats.front())},
                {"bar_starts", bars}
            });
        }
        auto ca = analyze_clip_file(src, a.kind, decoders_, true);
        if (!ca.has_value()) throw ToolError("Couldn't look at " + a.name + ".");
        const double len = opt_num(args, "moment_length").value_or(2.0);
        const auto moments = find_best_moments(*ca, a.duration, len, 5);
        double luma_sum = 0.0;
        bool has_faces = false;
        bool has_utility = false;
        for (const auto& s : ca->samples) {
            luma_sum += s.luma;
            if (s.faces > 0) has_faces = true;
            if (s.utility.value_or(false)) has_utility = true;
        }
        nlohmann::json mj = nlohmann::json::array();
        for (const auto& m : moments) {
            mj.push_back({{"start", round3(m.start)}, {"end", round3(m.end)}, {"score", round3(m.score)}, {"faces", m.faces}});
        }
        nlohmann::json out = {
            {"duration", round3(std::min(ca->duration, a.duration > 0.0 ? a.duration : ca->duration))},
            {"best_moments", mj},
            {"average_brightness", round3(luma_sum / static_cast<double>(std::max<size_t>(1, ca->samples.size())))},
            {"has_faces", has_faces}
        };
        if (has_utility) out["looks_like_a_screenshot_or_document"] = true;
        return json_content(out);
    }

    // ---- 7. get_transcript ----
    if (name == "get_transcript") {
        const auto& a = find_asset_arg(args, p);
        if (a.kind == MediaKind::Image || (a.kind == MediaKind::Video && !a.has_audio)) {
            return json_content({{"asset_id", a.id}, {"status", "no_sound"}, {"note", a.name + " has no sound."}});
        }
        const auto res = get_or_create_transcript(a.playable_path.value_or(a.path), true);
        if (!res.transcript.has_value()) {
            return json_content({{"asset_id", a.id}, {"status", res.status}, {"note", res.note}});
        }
        const auto& t = *res.transcript;
        nlohmann::json d = {{"asset_id", a.id}, {"name", a.name}, {"duration", round3(a.duration)}};
        if (t.empty()) {
            d["status"] = "no_speech";
            d["note"] = "Nobody talks in it (or only music or noise).";
            return json_content(d);
        }
        d["status"] = "ready";
        d["language"] = t.language;
        d["times"] = "Seconds in the file. A clip plays the file from its source_start.";
        nlohmann::json sents = nlohmann::json::array();
        for (const auto& s : t.sentences()) {
            sents.push_back({{"start", round3(s.start)}, {"end", round3(s.end)}, {"text", s.text}});
        }
        d["sentences"] = sents;
        nlohmann::json pauses = nlohmann::json::array();
        double at = 0.0;
        for (const auto& sp : t.speech_spans()) {
            if (sp.first - at >= 0.5) pauses.push_back({{"start", round3(at)}, {"end", round3(sp.first)}});
            at = sp.second;
        }
        if (a.duration - at >= 0.5) pauses.push_back({{"start", round3(at)}, {"end", round3(a.duration)}});
        d["pauses"] = pauses;
        if (args.value("words", false)) {
            nlohmann::json ws = nlohmann::json::array();
            for (const auto& w : t.words) ws.push_back({round3(w.start), round3(w.end), w.text});
            d["words"] = ws;
        }
        return json_content(d);
    }

    // ---- 8. look_at_media ----
    if (name == "look_at_media") {
        const auto& a = find_asset_arg(args, p);
        if (a.kind == MediaKind::Audio) throw ToolError(a.name + " is sound only; analyze_media finds its beats.");
        const int frames = args.value("frames", 6);
        std::vector<double> times;
        if (args.contains("times") && args["times"].is_array()) {
            for (const auto& tj : args["times"]) if (tj.is_number()) times.push_back(tj.get<double>());
        }
        auto sheet = make_contact_sheet(a, decoders_, frames, times);
        if (!sheet.has_value()) throw ToolError("Couldn't look at " + a.name + ".");

        std::ostringstream note;
        if (a.kind == MediaKind::Image) {
            note << a.name << ", a photo.";
        } else {
            note << a.name << ", " << std::fixed << std::setprecision(1) << a.duration << "s long. Frames at ";
            for (size_t i = 0; i < sheet->times.size(); ++i) {
                if (i > 0) note << ", ";
                note << std::fixed << std::setprecision(1) << sheet->times[i] << "s";
            }
            note << ", left to right, top to bottom.";
        }
        if (auto saved = load_media_note(a.path)) {
            note << " Its saved notes: " << *saved << " Update them with note_media if you see more.";
        } else {
            note << " Save what you see with note_media.";
        }
        return nlohmann::json::array({
            {{"type", "image"}, {"data", base64_encode(sheet->jpeg.data(), sheet->jpeg.size())}, {"mimeType", "image/jpeg"}},
            {{"type", "text"}, {"text", note.str()}}
        });
    }

    // ---- 9. note_media ----
    if (name == "note_media") {
        const auto& a = find_asset_arg(args, p);
        const std::string notes = trim_str(args.value("notes", ""));
        if (notes.empty()) throw ToolError("Give notes: what's in it, with times.");
        save_media_note(a.path, notes, client_name);
        return text_content("Saved. list_media will show it with " + a.name + ".");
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

    // ---- 11. add_clip ----
    if (name == "add_clip") {
        const auto& a = find_asset_arg(args, p);
        const bool audio_only = (a.kind == MediaKind::Audio);
        const std::string track_id = resolve_track_id(args.value("track", audio_only ? "A1" : "V1"), p,
                                                      audio_only ? TrackKind::Audio : TrackKind::Video);
        double default_start = 0.0;
        for (const auto& c : p.clips) if (c.track_id == track_id) default_start = std::max(default_start, c.end());
        const double start = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(default_start)));
        const double src_start = std::max(0.0, opt_num(args, "source_start").value_or(0.0));
        if (a.kind != MediaKind::Image && a.duration > 0.0 && src_start >= a.duration - 0.05) {
            throw ToolError("source_start is past the end of " + a.name + ".");
        }
        const double rest = (a.kind == MediaKind::Image) ? 5.0 : std::max(0.1, a.duration - src_start);
        const double req_len = opt_num(args, "duration").value_or(rest);
        const double dur = p.snap_frame(std::clamp(req_len, 1.0 / std::max(1.0, p.fps), a.kind == MediaKind::Image ? 3600.0 : rest));

        std::vector<std::string> created_ids;
        mutate([&](Project& q) {
            std::set<std::string> keeping;
            if (audio_only) {
                Clip ac;
                ac.id = generate_uuid();
                ac.track_id = track_id;
                ac.kind = ClipKind::Audio;
                ac.asset_id = a.id;
                ac.start = start;
                ac.duration = dur;
                ac.source_start = src_start;
                created_ids.push_back(ac.id);
                keeping.insert(ac.id);
                q.clips.push_back(std::move(ac));
            } else {
                Clip vc;
                vc.id = generate_uuid();
                vc.track_id = track_id;
                vc.kind = (a.kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
                vc.asset_id = a.id;
                vc.start = start;
                vc.duration = dur;
                vc.source_start = (a.kind == MediaKind::Image) ? 0.0 : src_start;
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
        return json_content({{"added", added}});
    }

    // ---- 12. add_title ----
    if (name == "add_title") {
        const std::string words = trim_str(args.value("text", ""));
        if (words.empty()) throw ToolError("The title needs some text.");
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
            tc.text.text = words;
            q.clips.push_back(std::move(tc));
            q.resolve_overlaps({new_id});
        });
        const auto* c = active.project().find_clip(new_id);
        return json_content({{"added", {{"id", c->id}, {"track", active.project().track_name(c->track_id)}, {"start", round3(c->start)}, {"end", round3(c->end())}}}});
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
        return json_content(clips_json_by_ids({new_id}));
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
        if (ne - ns < 1.0 / std::max(1.0, p.fps)) throw ToolError("That would leave the clip with no length.");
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
        if (at <= c.start + 0.5 / std::max(1.0, p.fps) || at >= c.end() - 0.5 / std::max(1.0, p.fps)) {
            throw ToolError("Split time isn't inside the clip.");
        }
        const auto ids = p.unlocked_ids(p.linked_ids({c.id}));
        const auto created = active.split_at(at, ids);
        if (!created.empty() && !draft) meta.live_project_mutated = true;
        return json_content({{"left", clips_json_by_ids({ids.begin(), ids.end()})}, {"right", clips_json_by_ids(created)}});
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
        auto speed_opt = opt_num(args, "speed");
        if (!speed_opt.has_value()) throw ToolError("speed is needed (or remove: true).");
        const double speed = std::clamp(*speed_opt, 0.05, 100.0);
        const double s0 = c.source_start;
        const double L = std::max(1e-6, c.source_length());
        const double s1 = s0 + L;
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

    // ---- 21. set_captions ----
    if (name == "set_captions") {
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
        return json_content({{"captions", {
            {"hidden", cur.captions->hidden},
            {"size", cur.captions->style.size},
            {"position", cur.captions->style.y},
            {"highlight", cur.captions->style.highlight},
            {"clip_ids", cids},
            {"overrides", ovs},
            {"fixes", fixes_j}
        }}, {"fixes", fixes_j}});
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
        for (const auto& s : raw) {
            const std::string qu = to_upper(s);
            const Clip* found = nullptr;
            for (const auto& c : p.clips) if (to_upper(c.id) == qu) { found = &c; break; }
            if (!found) throw ToolError("No clip with id " + s + ".");
            if (found->kind == ClipKind::Audio) throw ToolError(p.clip_name(*found) + " is sound; it has no color.");
            if (found->kind != ClipKind::Video && found->kind != ClipKind::Image) {
                throw ToolError(p.clip_name(*found) + " cannot be graded with set_grade.");
            }
            targets.push_back(found->id);
        }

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
        TransitionKind tk = TransitionKind::Dissolve;
        if (kind == "dissolve") tk = TransitionKind::Dissolve;
        else if (kind == "dipToBlack") tk = TransitionKind::DipToBlack;
        else if (kind == "wipe") tk = TransitionKind::Wipe;
        else throw ToolError("kind is dissolve, dipToBlack, wipe or none.");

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
        mutate([&](Project& q) {
            if (sz) { q.width = sz->first; q.height = sz->second; }
            if (fps) q.fps = standard_fps(*fps);
            if (hdr) q.hdr = *hdr ? std::optional<bool>(true) : std::nullopt;
            q.settings_locked = true;
        });
        const Project& cur = active.project();
        return json_content({{"width", cur.width}, {"height", cur.height}, {"fps", cur.fps}, {"hdr", cur.hdr.value_or(false)}});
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

    // ---- 30. auto_edit ----
    if (name == "auto_edit") {
        std::vector<std::pair<MediaAsset, ClipAnalysis>> visual_clips;
        std::optional<std::pair<MediaAsset, MusicAnalysis>> music_track;
        for (const auto& a : p.assets) {
            const std::string src = a.playable_path.value_or(a.path);
            if (a.kind == MediaKind::Audio && !music_track.has_value()) {
                if (auto m = analyze_music_file(src, true)) music_track = {a, std::move(*m)};
            } else if (a.kind != MediaKind::Audio) {
                if (auto ca = analyze_clip_file(src, a.kind, decoders_, true)) {
                    visual_clips.push_back({a, std::move(*ca)});
                }
            }
        }
        if (visual_clips.empty()) throw ToolError("No video or photo assets in the library to auto-edit.");
        auto decision = plan_auto_edit(visual_clips, music_track);
        if (!decision.has_value()) throw ToolError("Couldn't build an automatic cut from the current library.");
        mutate([&](Project& q) { apply_auto_edit_to_project(q, *decision); });
        return json_content(project_to_mcp_json_locked(active.project(), playhead_));
    }

    // ---- 31. save_project ----
    if (name == "save_project") {
        not_in_draft();
        std::string target_path = project_file_path_;
        if (args.contains("path") && args["path"].is_string()) {
            std::string req_p = trim_str(args["path"].get<std::string>());
            if (!req_p.empty()) {
                if (to_lower(fs::path(utf8_to_path(req_p)).extension().string()) != ".room") {
                    req_p += ".room";
                }
                target_path = req_p;
            }
        }
        if (target_path.empty()) {
            throw ToolError("Pass `path` (e.g. D:/Projects/demo.room) to save a new project.");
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
            const bool ok = export_fcpxml_1_10(p, base.empty() ? "OpenEditroom" : base, out_path, &err);
            ExportJobRecord rec;
            rec.output_path = out_path;
            rec.size_label = "fcpxml-1.10";
            rec.status = ok ? "done" : "failed";
            rec.error = err;
            rec.progress = ok ? 1.0 : 0.0;
            exports_.push_back(rec);
            if (!ok) throw ToolError("FCPXML export failed: " + err);
            return json_content({{"file", out_path}, {"format", "fcpxml"}, {"status", "done"}});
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

        opts.include_audio = args.value("include_audio", true);
        opts.upscale_fsr1 = args.value("upscale_fsr1", true);
        opts.range_only = args.value("range_only", false);
        if (auto lu = opt_num(args, "loudness")) {
            opts.target_lufs = std::clamp(*lu, -40.0, -5.0);
        }
        if (auto rx = opt_num(args, "reframe_x")) opts.reframe_x = std::clamp(*rx, 0.0, 1.0);
        if (auto ry = opt_num(args, "reframe_y")) opts.reframe_y = std::clamp(*ry, 0.0, 1.0);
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

        const auto res = export_project(p, gpu_, opts);
        ExportJobRecord rec;
        rec.output_path = opts.output_path;
        rec.size_label = (opts.format == ExportFormat::Wav)
            ? "audio"
            : (std::to_string(opts.width) + "x" + std::to_string(opts.height));
        rec.status = res.ok ? "done" : "failed";
        rec.error = res.error;
        rec.progress = res.ok ? 1.0 : 0.0;
        exports_.push_back(rec);

        if (!res.ok) throw ToolError("The export failed: " + res.error);
        nlohmann::json out = {
            {"file", rec.output_path},
            {"size", rec.size_label},
            {"status", "done"},
            {"encoder", res.video_encoder_used}
        };
        if (res.measured_lufs.has_value()) out["loudness_lufs"] = std::round(*res.measured_lufs * 100.0) / 100.0;
        if (res.true_peak_dbtp.has_value()) out["true_peak_dbtp"] = std::round(*res.true_peak_dbtp * 100.0) / 100.0;
        return json_content(out);
    }

    // ---- 33. export_status ----
    if (name == "export_status") {
        nlohmann::json items = nlohmann::json::array();
        for (const auto& e : exports_) {
            items.push_back({
                {"file", e.output_path},
                {"status", e.status == "failed" ? ("failed: " + e.error) : e.status},
                {"size", e.size_label}
            });
        }
        nlohmann::json out = {{"exports", items}};
        if (items.empty()) out["note"] = "Nothing exporting, and nothing finished recently.";
        return json_content(out);
    }

    // ---- 34. search_media ----
    if (name == "search_media") {
        const std::string shows = to_lower(trim_str(args.value("shows", "")));
        const std::string said = trim_str(args.value("said", ""));
        if (shows.empty() && said.empty()) throw ToolError("Give shows and/or said.");

        static const std::set<std::string> kStop = {"a", "an", "the", "of", "in", "on", "at", "with"};
        std::vector<std::string> show_words;
        {
            std::istringstream iss(shows);
            std::string w;
            while (iss >> w) if (!kStop.count(w)) show_words.push_back(w);
        }

        nlohmann::json found = nlohmann::json::array();
        int unseen = 0, unheard = 0;
        for (const auto& a : p.assets) {
            nlohmann::json hit = {{"asset_id", a.id}, {"name", a.name}};
            if (!show_words.empty()) {
                auto tags = get_or_create_scene_tags(a.path, a.kind, a.duration, decoders_, a.kind != MediaKind::Audio);
                if (!tags.has_value() && a.kind != MediaKind::Audio) ++unseen;
                const auto note = load_media_note(a.path);
                const std::string note_low = note.has_value() ? to_lower(*note) : "";
                const std::string name_low = to_lower(a.name);
                bool all_match = true;
                nlohmann::json matched_tags = nlohmann::json::array();
                for (const auto& w : show_words) {
                    const bool in_name = name_low.find(w) != std::string::npos;
                    const bool in_note = !note_low.empty() && note_low.find(w) != std::string::npos;
                    const bool in_tag = tags.has_value() && tags->shows(w);
                    if (!in_name && !in_note && !in_tag) {
                        all_match = false;
                        break;
                    }
                    if (in_tag) {
                        for (const auto& mt : tags->matching(w)) {
                            nlohmann::json ts = nlohmann::json::array();
                            for (size_t i = 0; i < std::min<size_t>(8, mt.times.size()); ++i) ts.push_back(round3(mt.times[i]));
                            matched_tags.push_back({{"tag", mt.name}, {"times", ts}});
                        }
                    }
                }
                if (!all_match) continue;
                if (!matched_tags.empty()) hit["shows"] = matched_tags;
                if (note.has_value()) hit["notes"] = *note;
            }
            if (!said.empty()) {
                if (a.kind == MediaKind::Image) continue;
                const auto tr = get_or_create_transcript(a.playable_path.value_or(a.path), false);
                if (!tr.transcript.has_value()) { ++unheard; continue; }
                const auto occ = tr.transcript->occurrences(said);
                if (occ.empty()) continue;
                nlohmann::json oj = nlohmann::json::array();
                for (size_t i = 0; i < std::min<size_t>(10, occ.size()); ++i) {
                    oj.push_back({{"start", round3(occ[i].start)}, {"end", round3(occ[i].end)}, {"words", occ[i].context}});
                }
                hit["said"] = oj;
            }
            found.push_back(std::move(hit));
        }
        nlohmann::json out = {{"found", found}, {"times", "Seconds in each file, like source_start."}};
        if (unseen > 0 || unheard > 0) {
            out["note"] = "Some items have not been analyzed or transcribed yet.";
        }
        return json_content(out);
    }

    // ---- 35. set_marker ----
    if (name == "set_marker") {
        static const std::set<std::string> kTints = {"white", "yellow", "green", "blue", "purple", "red"};
        std::optional<std::string> tint;
        if (args.contains("color") && args["color"].is_string()) {
            const std::string col = args["color"].get<std::string>();
            if (!kTints.count(col)) throw ToolError("color is white, yellow, green, blue, purple or red.");
            tint = col;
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
        std::set<std::string> ids;
        if (args.value("all", false)) {
            if (p.markers.has_value()) for (const auto& m : *p.markers) ids.insert(m.id);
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

    // ---- 38. set_effects ----
    if (name == "set_effects") {
        const auto& c = find_clip_arg(args, p);
        const std::string cid = c.id;
        auto is_remove = [](const nlohmann::json& v) {
            return (v.is_boolean() && !v.get<bool>()) || (v.is_object() && v.value("remove", false));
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
            if (!cm || !cm->is_transformable()) return;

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
                    if (auto v = opt_num(mj, "feather")) m.feather = std::clamp(*v, 0.0, 200.0);
                    if (auto v = opt_num(mj, "corners")) m.corners = std::clamp(*v, 0.0, 100.0);
                    if (auto v = opt_num(mj, "shadow")) m.shadow = std::clamp(*v, 0.0, 100.0);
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
                    HueSaturation hs = cm->hue_saturation.value_or(HueSaturation{});
                    hs.on = hj.value("on", true);
                    const std::string rng = to_lower(hj.value("range", "master"));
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
        if (args.contains("zoom") && args["zoom"].is_string()) {
            const std::string z = args["zoom"].get<std::string>();
            if (z == "off") {
                tf.zoom.reset();
            } else if (z == "in" || z == "out" || z == "in_out") {
                if (!opt_num(args, "scale").has_value() && tf.scale <= 1.01) tf.scale = 2.0;
                ZoomMove zm;
                zm.mode = z;
                const double span = std::clamp(opt_num(args, "zoom_seconds").value_or(std::clamp(c.duration * 0.25, 0.5, 2.0)), 0.05, c.duration);
                const double st = opt_num(args, "zoom_start").value_or(z == "out" ? std::max(0.0, c.duration - span) : 0.0);
                if (z == "in") { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = c.duration; zm.p4 = c.duration; }
                else if (z == "out") { zm.p1 = 0.0; zm.p2 = 0.0; zm.p3 = st; zm.p4 = std::min(c.duration, st + span); }
                else { zm.p1 = st; zm.p2 = std::min(c.duration, st + span); zm.p3 = std::max(zm.p2, c.duration - span); zm.p4 = c.duration; }
                zm.smooth = args.value("zoom_smooth", true);
                if (auto zf = opt_num(args, "zoom_from")) zm.from = std::clamp(*zf, 0.05, 10.0);
                tf.zoom = zm;
            } else {
                throw ToolError("zoom is in, in_out, out or off.");
            }
        }
        if (auto fx = opt_num(args, "focus_x")) tf.x = std::clamp(-(std::clamp(*fx, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);
        if (auto fy = opt_num(args, "focus_y")) tf.y = std::clamp(-(std::clamp(*fy, 0.0, 1.0) - 0.5) * tf.scale, -5.0, 5.0);

        auto apply_axis_move = [&](const std::string& axis_key, const std::string& from_key, const std::string& focus_from_key,
                                   const std::string& sec_key, const std::string& start_key, const std::string& smooth_key,
                                   std::optional<AxisMove>& dst) {
            if (!args.contains(axis_key) || !args[axis_key].is_string()) return;
            const std::string mode = args[axis_key].get<std::string>();
            if (mode == "off") {
                dst.reset();
                return;
            }
            if (mode != "in" && mode != "out" && mode != "in_out") {
                throw ToolError(axis_key + " is in, in_out, out or off.");
            }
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

        mutate([&](Project& q) {
            if (auto* cm = q.find_clip_mut(cid)) {
                if (tf.is_identity()) cm->transform.reset(); else cm->transform = tf;
            }
        });
        return json_content(clips_json_by_ids({cid}));
    }

    // ---- 40. set_title_style ----
    if (name == "set_title_style") {
        const auto& c = find_clip_arg(args, p);
        if (c.kind != ClipKind::Text) throw ToolError("That clip isn't a title.");
        const std::string cid = c.id;
        auto col = args.contains("color") ? parse_hex_color(args["color"]) : std::nullopt;
        auto ocol = args.contains("outline_color") ? parse_hex_color(args["outline_color"]) : std::nullopt;
        auto scol = args.contains("shadow_color") ? parse_hex_color(args["shadow_color"]) : std::nullopt;
        mutate([&](Project& q) {
            auto* cm = q.find_clip_mut(cid);
            if (!cm) return;
            if (args.contains("text") && args["text"].is_string()) cm->text.text = args["text"].get<std::string>();
            if (args.contains("font") && args["font"].is_string()) {
                const std::string f = trim_str(args["font"].get<std::string>());
                cm->text.font_name = (to_lower(f) == "system") ? "" : f;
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
        });
        return json_content(clips_json_by_ids({cid}));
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
                f.transform = orig->transform;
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

    // ---- 47. load_demo_media ----
    if (name == "load_demo_media") {
        std::vector<fs::path> candidates;
        if (!samples_dir_.empty()) candidates.push_back(utf8_to_path(samples_dir_));
        std::error_code ec;
        fs::path cur_dir = fs::current_path(ec);
        for (int up = 0; up < 5 && !cur_dir.empty(); ++up) {
            candidates.push_back(cur_dir / "samples" / "media");
            if (!cur_dir.has_parent_path() || cur_dir.parent_path() == cur_dir) break;
            cur_dir = cur_dir.parent_path();
        }
        fs::path found_dir;
        for (const auto& cdir : candidates) {
            if (fs::exists(cdir, ec) && fs::is_directory(cdir, ec)) {
                found_dir = cdir;
                break;
            }
        }
        if (found_dir.empty()) throw ToolError("Built-in samples/media directory not found.");

        std::vector<fs::path> media_files;
        for (const auto& ent : fs::directory_iterator(found_dir, ec)) {
            if (ent.is_regular_file(ec) && is_supported_media_ext(ent.path())) {
                media_files.push_back(ent.path());
            }
        }
        std::sort(media_files.begin(), media_files.end(), [](const fs::path& a, const fs::path& b) {
            return path_to_utf8(a.filename()) < path_to_utf8(b.filename());
        });
        if (media_files.empty()) throw ToolError("No supported demo media files found in " + path_to_generic_utf8(found_dir));

        std::set<std::string> existing;
        for (const auto& a : active.project().assets) existing.insert(to_lower(a.path));

        nlohmann::json imported = nlohmann::json::array();
        bool any_added = false;
        const MediaAsset* first_video_meta = nullptr;
        MediaAsset first_video_copy;

        for (const auto& fp : media_files) {
            const std::string utf8_p = path_to_generic_utf8(fp);
            if (existing.count(to_lower(utf8_p))) continue;
            auto pr = probe_media_file(utf8_p);
            if (!pr.ok) continue;
            if (!first_video_meta && pr.asset.kind == MediaKind::Video && pr.asset.width > 0) {
                first_video_copy = pr.asset;
                first_video_meta = &first_video_copy;
            }
            const MediaAsset saved_a = pr.asset;
            active.add_asset(std::move(pr.asset));
            imported.push_back(asset_to_mcp_json_locked(saved_a, false));
            existing.insert(to_lower(utf8_p));
            any_added = true;
        }
        if (any_added) {
            if (!active.project().settings_locked && first_video_meta) {
                Project next_p = active.project();
                next_p.width = first_video_meta->width;
                next_p.height = first_video_meta->height;
                next_p.fps = standard_fps(first_video_meta->fps);
                next_p.settings_locked = true;
                active.set_project_direct(std::move(next_p));
            }
            if (!draft) meta.live_project_mutated = true;
        }
        return json_content({{"imported", imported}, {"total_assets", active.project().assets.size()}, {"samples_dir", path_to_generic_utf8(found_dir)}});
    }

    // ---- 48. remove_media ----
    if (name == "remove_media") {
        if (!args.contains("asset_ids") || !args["asset_ids"].is_array() || args["asset_ids"].empty()) {
            throw ToolError("asset_ids array is required.");
        }
        const bool remove_clips = args.value("remove_clips", true);
        std::set<std::string> target_ids;
        for (const auto& x : args["asset_ids"]) {
            if (!x.is_string()) continue;
            const std::string q = x.get<std::string>();
            const std::string qu = to_upper(q);
            bool matched = false;
            for (const auto& a : p.assets) {
                if (to_upper(a.id) == qu || a.name == q) {
                    target_ids.insert(a.id);
                    matched = true;
                    break;
                }
            }
            if (!matched) throw ToolError("No library item matching " + q + ".");
        }
        size_t removed_clips = 0;
        mutate([&](Project& q) {
            if (remove_clips) {
                std::set<std::string> cids;
                for (const auto& c : q.clips) {
                    if (c.asset_id.has_value() && target_ids.count(*c.asset_id)) cids.insert(c.id);
                }
                cids = q.linked_ids(cids);
                removed_clips = cids.size();
                q.clips.erase(std::remove_if(q.clips.begin(), q.clips.end(), [&](const Clip& c) {
                    return cids.count(c.id) > 0;
                }), q.clips.end());
            }
            q.assets.erase(std::remove_if(q.assets.begin(), q.assets.end(), [&](const MediaAsset& a) {
                return target_ids.count(a.id) > 0;
            }), q.assets.end());
            if (q.folders.has_value()) {
                for (auto& f : *q.folders) {
                    f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(), [&](const std::string& aid) {
                        return target_ids.count(aid) > 0;
                    }), f.asset_ids.end());
                }
            }
            if (q.hidden_media.has_value()) {
                q.hidden_media->erase(std::remove_if(q.hidden_media->begin(), q.hidden_media->end(), [&](const std::string& aid) {
                    return target_ids.count(aid) > 0;
                }), q.hidden_media->end());
                if (q.hidden_media->empty()) q.hidden_media.reset();
            }
        });
        return json_content({
            {"removed_assets", target_ids.size()},
            {"removed_clips", removed_clips},
            {"remaining_assets", active.project().assets.size()}
        });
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

    // ---- 53. draft_session ----
    if (name == "draft_session") {
        not_in_draft();
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action == "open") {
            std::string raw = generate_uuid();
            std::string tok;
            for (char ch : raw) if (ch != '-') tok.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
            drafts_.emplace(tok, DraftSession(tok, model_.project()));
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
            const std::string v = to_lower(args["tool"].get<std::string>());
            if (v != "select" && v != "blade") throw ToolError("tool is select or blade.");
            patch["tool"] = v;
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
            if (v != "none" && v != "export" && v != "mcp" && v != "magic" && v != "shortcuts" && v != "health" && v != "settings" && v != "cases") {
                throw ToolError("modal is none, export, mcp, magic, shortcuts, health, settings or cases.");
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
        if (args.contains("toast") && args["toast"].is_string()) {
            patch["toast"] = args["toast"].get<std::string>();
        }
        if (patch.empty()) throw ToolError("Provide at least one UI field to update.");

        for (auto it = patch.begin(); it != patch.end(); ++it) {
            if (it.key() != "toast") ui_state_[it.key()] = it.value();
            meta.ui_patch[it.key()] = it.value();
        }
        meta.ui_changed = true;
        return json_content({{"applied", patch}, {"ui_state", ui_state_}});
    }

    // ---- 55. get_workspace_state ----
    if (name == "get_workspace_state") {
        const auto& gs = gpu_.summary();
        return json_content({
            {"version", "1.2.0"},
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

    // ---- 57. organize_media ----
    if (name == "organize_media") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action.empty()) {
            throw ToolError("action is create_folder, rename_folder, delete_folder, move_to_folder, hide or unhide.");
        }

        auto resolve_asset_ids = [&](bool required) -> std::vector<std::string> {
            std::vector<std::string> out;
            if (!args.contains("asset_ids") || !args["asset_ids"].is_array()) {
                if (required) throw ToolError("asset_ids array is required for " + action + ".");
                return out;
            }
            for (const auto& x : args["asset_ids"]) {
                if (!x.is_string()) continue;
                const std::string q = x.get<std::string>();
                const std::string qu = to_upper(q);
                bool matched = false;
                for (const auto& a : p.assets) {
                    if (to_upper(a.id) == qu || a.name == q) {
                        if (std::find(out.begin(), out.end(), a.id) == out.end()) out.push_back(a.id);
                        matched = true;
                        break;
                    }
                }
                if (!matched) throw ToolError("No library item matching " + q + ".");
            }
            if (required && out.empty()) throw ToolError("asset_ids must contain at least one valid asset.");
            return out;
        };

        auto find_folder_idx = [&](const std::vector<MediaFolder>& fs_list, const std::string& fid, const std::string& fname) -> int {
            const std::string fidu = to_upper(fid);
            if (!fidu.empty()) {
                for (size_t i = 0; i < fs_list.size(); ++i) {
                    if (to_upper(fs_list[i].id) == fidu) return static_cast<int>(i);
                }
            }
            if (!fname.empty()) {
                for (size_t i = 0; i < fs_list.size(); ++i) {
                    if (fs_list[i].name == fname) return static_cast<int>(i);
                }
            }
            return -1;
        };

        const std::string req_fid = (args.contains("folder_id") && args["folder_id"].is_string())
            ? trim_str(args["folder_id"].get<std::string>()) : "";
        const std::string req_fname = (args.contains("folder_name") && args["folder_name"].is_string())
            ? trim_str(args["folder_name"].get<std::string>()) : "";

        if (action == "create_folder") {
            if (req_fname.empty()) throw ToolError("folder_name is required for create_folder.");
            const auto aids = resolve_asset_ids(false);
            mutate([&](Project& q) {
                if (!q.folders.has_value()) q.folders = std::vector<MediaFolder>{};
                if (!aids.empty()) {
                    for (auto& existing : *q.folders) {
                        existing.asset_ids.erase(std::remove_if(existing.asset_ids.begin(), existing.asset_ids.end(),
                            [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                            existing.asset_ids.end());
                    }
                }
                MediaFolder nf;
                nf.id = generate_uuid();
                nf.name = req_fname;
                nf.asset_ids = aids;
                q.folders->push_back(std::move(nf));
            });
        } else if (action == "rename_folder") {
            if (req_fid.empty()) throw ToolError("folder_id is required for rename_folder.");
            if (req_fname.empty()) throw ToolError("folder_name is required for rename_folder.");
            const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
            const int idx = find_folder_idx(cur_fs, req_fid, "");
            if (idx < 0) throw ToolError("No folder with id " + req_fid + ".");
            mutate([&](Project& q) {
                if (q.folders.has_value() && static_cast<size_t>(idx) < q.folders->size()) {
                    (*q.folders)[static_cast<size_t>(idx)].name = req_fname;
                }
            });
        } else if (action == "delete_folder") {
            if (req_fid.empty() && req_fname.empty()) throw ToolError("folder_id or folder_name is required for delete_folder.");
            const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
            const int idx = find_folder_idx(cur_fs, req_fid, req_fname);
            if (idx < 0) throw ToolError("Folder not found.");
            mutate([&](Project& q) {
                if (q.folders.has_value() && static_cast<size_t>(idx) < q.folders->size()) {
                    q.folders->erase(q.folders->begin() + idx);
                    if (q.folders->empty()) q.folders.reset();
                }
            });
        } else if (action == "move_to_folder") {
            const auto aids = resolve_asset_ids(true);
            const bool to_root = req_fid.empty() && req_fname.empty();
            int target_idx = -1;
            if (!to_root) {
                const auto& cur_fs = p.folders.value_or(std::vector<MediaFolder>{});
                target_idx = find_folder_idx(cur_fs, req_fid, req_fname);
                if (target_idx < 0) throw ToolError("Target folder not found.");
            }
            mutate([&](Project& q) {
                if (!q.folders.has_value()) return;
                for (auto& f : *q.folders) {
                    f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(),
                        [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                        f.asset_ids.end());
                }
                if (!to_root && target_idx >= 0 && static_cast<size_t>(target_idx) < q.folders->size()) {
                    auto& dst = (*q.folders)[static_cast<size_t>(target_idx)].asset_ids;
                    for (const auto& id : aids) {
                        if (std::find(dst.begin(), dst.end(), id) == dst.end()) dst.push_back(id);
                    }
                }
            });
        } else if (action == "hide") {
            const auto aids = resolve_asset_ids(true);
            mutate([&](Project& q) {
                if (!q.hidden_media.has_value()) q.hidden_media = std::vector<std::string>{};
                for (const auto& id : aids) {
                    if (std::find(q.hidden_media->begin(), q.hidden_media->end(), id) == q.hidden_media->end()) {
                        q.hidden_media->push_back(id);
                    }
                }
            });
        } else if (action == "unhide") {
            const auto aids = resolve_asset_ids(true);
            mutate([&](Project& q) {
                if (!q.hidden_media.has_value()) return;
                q.hidden_media->erase(std::remove_if(q.hidden_media->begin(), q.hidden_media->end(),
                    [&](const std::string& id) { return std::find(aids.begin(), aids.end(), id) != aids.end(); }),
                    q.hidden_media->end());
                if (q.hidden_media->empty()) q.hidden_media.reset();
            });
        } else {
            throw ToolError("action is create_folder, rename_folder, delete_folder, move_to_folder, hide or unhide.");
        }

        const Project& cur = active.project();
        nlohmann::json folders_j = nlohmann::json::array();
        if (cur.folders.has_value()) {
            for (const auto& f : *cur.folders) {
                folders_j.push_back({{"id", f.id}, {"name", f.name}, {"assetIDs", f.asset_ids}});
            }
        }
        nlohmann::json hidden_j = nlohmann::json::array();
        if (cur.hidden_media.has_value()) {
            for (const auto& id : *cur.hidden_media) hidden_j.push_back(id);
        }
        return json_content({{"folders", folders_j}, {"hidden_media", hidden_j}});
    }

    // ---- 58. remove_silences ----
    if (name == "remove_silences") {
        SilenceCutOptions opts;
        if (args.contains("clip_id") && args["clip_id"].is_string()) {
            const auto& c = find_clip_arg(args, p);
            opts.clip_id = c.id;
        }
        if (args.contains("track") && args["track"].is_string() && !trim_str(args["track"].get<std::string>()).empty()) {
            const std::string tn = to_upper(trim_str(args["track"].get<std::string>()));
            const TrackKind tk = (!tn.empty() && tn[0] == 'A') ? TrackKind::Audio : TrackKind::Video;
            opts.track_id = resolve_track_id(tn, p, tk);
        }
        if (auto v = opt_num(args, "threshold_db")) opts.threshold_db = std::clamp(*v, -90.0, -3.0);
        if (auto v = opt_num(args, "min_silence_sec")) opts.min_silence_sec = std::clamp(*v, 0.05, 30.0);
        if (auto v = opt_num(args, "padding_sec")) opts.padding_sec = std::clamp(*v, 0.0, 2.0);
        opts.dry_run = args.value("dry_run", false);

        SilenceCutReport rep;
        if (opts.dry_run) {
            Project copy = p;
            rep = remove_silences_in_project(copy, opts);
        } else {
            mutate([&](Project& q) {
                rep = remove_silences_in_project(q, opts);
            });
        }

        nlohmann::json sils = nlohmann::json::array();
        for (const auto& s : rep.silences) {
            sils.push_back({
                {"start", round3(s.start)},
                {"end", round3(s.end)},
                {"duration", round3(s.duration)},
                {"avg_db", std::round(s.avg_db * 100.0) / 100.0}
            });
        }
        return json_content({
            {"dry_run", rep.dry_run},
            {"threshold_db", round3(rep.threshold_db)},
            {"min_silence_sec", round3(rep.min_silence_sec)},
            {"padding_sec", round3(rep.padding_sec)},
            {"clips_processed", rep.clips_processed},
            {"segments_removed", rep.segments_removed},
            {"removed_seconds", round3(rep.removed_seconds)},
            {"silences", sils}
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
            }}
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
                    dst->drop_shadow = src.drop_shadow;
                    applied_any = true;
                }
                if (attr_set.count("transform") && dst->is_transformable() && src.is_transformable()) {
                    dst->transform = src.transform;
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

    // ---- 62. project_health_check ----
    if (name == "project_health_check") {
        HealthCheckOptions opts;
        opts.auto_fix = args.value("auto_fix", false);
        opts.prune_unused_media = args.value("prune_unused_media", false);
        opts.check_loudness = args.value("check_loudness", false);
        if (args.contains("fix_codes") && args["fix_codes"].is_array()) {
            for (const auto& fc : args["fix_codes"]) {
                if (fc.is_string()) opts.fix_codes.insert(to_upper(trim_str(fc.get<std::string>())));
            }
        }

        if (opts.check_loudness && p.duration() > 0.05) {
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
                auto pcm = decode_audio_48k_stereo(a.playable_path.value_or(a.path), 300.0);
                if (!pcm.empty()) mixer.register_pcm_asset(a.id, std::move(pcm));
            }
            const double span = std::min(p.duration(), 300.0);
            const int64_t total_samples = static_cast<int64_t>(std::llround(span * AudioMixerCore::kSampleRate));
            if (total_samples > 0) {
                std::vector<float> buf(static_cast<size_t>(total_samples) * 2, 0.0f);
                constexpr int64_t kChunk = 8192;
                for (int64_t off = 0; off < total_samples; off += kChunk) {
                    const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, total_samples - off));
                    mixer.render_block(off, buf.data() + static_cast<size_t>(off) * 2, n);
                }
                const auto lu = measure_loudness_bs1770(buf.data(), static_cast<size_t>(total_samples));
                if (lu.valid) {
                    opts.measured_lufs = lu.lufs;
                    opts.measured_true_peak_dbtp = lu.true_peak_dbtp;
                }
            }
        }

        HealthCheckReport rep;
        const bool wants_fix = opts.auto_fix || !opts.fix_codes.empty() || opts.prune_unused_media;
        if (!wants_fix) {
            Project copy = p;
            rep = run_project_health_check(copy, opts);
        } else {
            mutate([&](Project& q) {
                rep = run_project_health_check(q, opts);
            });
        }
        return json_content(rep.to_json());
    }

    // ---- 63. relink_media ----
    if (name == "relink_media") {
        const std::string asset_q = trim_str(args.value("asset_id", ""));
        const std::string new_path_str = trim_str(args.value("new_path", ""));
        const std::string search_dir_str = trim_str(args.value("search_dir", ""));
        if (new_path_str.empty() && search_dir_str.empty()) {
            throw ToolError("Provide either (asset_id + new_path) or search_dir.");
        }

        std::error_code ec;
        nlohmann::json relinked = nlohmann::json::array();
        nlohmann::json still_missing = nlohmann::json::array();

        if (!new_path_str.empty()) {
            if (asset_q.empty()) throw ToolError("asset_id is required when specifying new_path.");
            const auto& target_a = find_asset_arg(args, p);
            const fs::path np = utf8_to_path(new_path_str);
            if (!fs::exists(np, ec) || !fs::is_regular_file(np, ec)) {
                throw ToolError("Target file does not exist: " + new_path_str);
            }
            const std::string canonical = path_to_generic_utf8(fs::weakly_canonical(np, ec));
            const auto pr = probe_media_file(canonical);
            const std::string aid = target_a.id;
            mutate([&](Project& q) {
                for (auto& a : q.assets) {
                    if (a.id != aid) continue;
                    a.path = canonical;
                    a.playable_path.reset();
                    a.name = path_to_utf8(np.filename());
                    if (pr.ok) {
                        a.duration = pr.asset.duration;
                        a.width = pr.asset.width;
                        a.height = pr.asset.height;
                        a.fps = pr.asset.fps;
                        a.has_audio = pr.asset.has_audio;
                        a.kind = pr.asset.kind;
                    }
                    break;
                }
            });
            relinked.push_back({{"id", aid}, {"new_path", canonical}});
        } else {
            const fs::path sdir = utf8_to_path(search_dir_str);
            if (!fs::exists(sdir, ec) || !fs::is_directory(sdir, ec)) {
                throw ToolError("search_dir is not an existing directory: " + search_dir_str);
            }
            // Build lowercase filename -> full path map (bounded depth scan).
            std::unordered_map<std::string, fs::path> index;
            for (const auto& entry : fs::recursive_directory_iterator(sdir, fs::directory_options::skip_permission_denied, ec)) {
                if (entry.is_regular_file(ec)) {
                    const std::string key = to_lower(path_to_utf8(entry.path().filename()));
                    if (!index.count(key)) index.emplace(key, entry.path());
                }
            }
            std::vector<std::pair<std::string, std::string>> matches;
            for (const auto& a : p.assets) {
                const fs::path cur_p = utf8_to_path(a.playable_path.value_or(a.path));
                if (fs::exists(cur_p, ec)) continue;
                const std::string fname_key = to_lower(a.name.empty() ? path_to_utf8(cur_p.filename()) : a.name);
                auto it = index.find(fname_key);
                if (it != index.end()) {
                    matches.emplace_back(a.id, path_to_generic_utf8(fs::weakly_canonical(it->second, ec)));
                } else {
                    still_missing.push_back({{"id", a.id}, {"name", a.name}, {"old_path", a.path}});
                }
            }
            if (!matches.empty()) {
                mutate([&](Project& q) {
                    for (const auto& [aid, found_path] : matches) {
                        const auto pr = probe_media_file(found_path);
                        for (auto& a : q.assets) {
                            if (a.id != aid) continue;
                            a.path = found_path;
                            a.playable_path.reset();
                            if (pr.ok) {
                                a.duration = pr.asset.duration;
                                a.width = pr.asset.width;
                                a.height = pr.asset.height;
                                a.fps = pr.asset.fps;
                                a.has_audio = pr.asset.has_audio;
                            }
                            break;
                        }
                    }
                });
                for (const auto& [aid, found_path] : matches) {
                    relinked.push_back({{"id", aid}, {"new_path", found_path}});
                }
            }
        }
        return json_content({
            {"relinked_count", relinked.size()},
            {"relinked", relinked},
            {"still_missing", still_missing}
        });
    }

    // ---- 64. transcribe_media ----
    if (name == "transcribe_media") {
        std::string target_asset_id;
        std::string target_file;
        if (args.contains("asset_id") && args["asset_id"].is_string() && !trim_str(args["asset_id"].get<std::string>()).empty()) {
            const auto& a = find_asset_arg(args, p);
            target_asset_id = a.id;
            target_file = a.playable_path.value_or(a.path);
        } else if (args.contains("clip_id") && args["clip_id"].is_string() && !trim_str(args["clip_id"].get<std::string>()).empty()) {
            const auto& c = find_clip_arg(args, p);
            if (!c.asset_id.has_value()) throw ToolError("That clip does not reference a media file.");
            const auto* a = p.find_asset(*c.asset_id);
            if (!a) throw ToolError("Referenced media asset not found.");
            target_asset_id = a->id;
            target_file = a->playable_path.value_or(a->path);
        } else {
            // Auto-pick first audio-bearing asset used on timeline, or first audio-bearing library asset.
            for (const auto& c : p.clips) {
                if ((c.kind == ClipKind::Audio || c.kind == ClipKind::Video) && c.asset_id.has_value()) {
                    if (const auto* a = p.find_asset(*c.asset_id); a && (a->has_audio || a->kind == MediaKind::Audio)) {
                        target_asset_id = a->id;
                        target_file = a->playable_path.value_or(a->path);
                        break;
                    }
                }
            }
            if (target_file.empty()) {
                for (const auto& a : p.assets) {
                    if (a.has_audio || a.kind == MediaKind::Audio) {
                        target_asset_id = a.id;
                        target_file = a.playable_path.value_or(a.path);
                        break;
                    }
                }
            }
            if (target_file.empty()) throw ToolError("Provide asset_id or clip_id with audio to transcribe.");
        }

        AsrOptions aopts;
        aopts.language = args.value("language", "auto");
        aopts.whisper_bin = args.value("whisper_bin", "");
        aopts.model_path = args.value("model_path", "");
        aopts.force = args.value("force", false);
        aopts.vad_fallback = args.value("vad_fallback", true);
        const bool apply_caps = args.value("apply_to_captions", true);
        const int max_chars = args.value("max_chars_per_line", 36);
        const bool replace_existing = args.value("replace_existing", true);

        const auto tres = transcribe_media_offline(target_file, aopts);
        int cues_written = 0;
        if (tres.ok && !tres.transcript.empty() && apply_caps) {
            mutate([&](Project& q) {
                cues_written = apply_transcript_to_captions(q, target_asset_id, tres.transcript, max_chars, replace_existing);
            });
        }
        nlohmann::json words_j = nlohmann::json::array();
        for (size_t i = 0; i < std::min<size_t>(tres.transcript.words.size(), 200); ++i) {
            const auto& w = tres.transcript.words[i];
            words_j.push_back({{"start", round3(w.start)}, {"end", round3(w.end)}, {"text", w.text}});
        }
        return json_content({
            {"ok", tres.ok},
            {"status", tres.status},
            {"backend", tres.backend},
            {"note", tres.note},
            {"asset_id", target_asset_id},
            {"language", tres.transcript.language},
            {"word_count", tres.transcript.words.size()},
            {"cues_written", cues_written},
            {"full_text", tres.transcript.full_text()},
            {"words", words_j}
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

    throw ToolError("No tool called " + name + ".");
}

} // namespace openeditroom
