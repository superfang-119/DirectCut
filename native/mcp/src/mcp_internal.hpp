// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/audio_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/clip_motion.hpp"
#include "directcut/color_grade.hpp"
#include "directcut/fcpxml_exporter.hpp"
#include "directcut/interchange_exporter.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/fx_package_loader.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/magic_fastpath.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/project_health.hpp"
#include "directcut/proxy_manager.hpp"
#include "directcut/room_io.hpp"
#include "directcut/script_edit.hpp"
#include "directcut/speech_synthesizer.hpp"
#include "directcut/text_renderer.hpp"
#include "directcut/video_enhance_stabilize.hpp"
#include "directcut/vision_multicam.hpp"
#include "directcut/voiceover_recorder.hpp"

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

namespace directcut::mcp_detail {

struct ToolError : public std::runtime_error {
    using std::runtime_error::runtime_error;
};

inline double round3(double v) {
    return std::round(v * 1000.0) / 1000.0;
}

inline std::string to_upper(std::string s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

inline std::string to_lower(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

inline std::string trim_str(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    const auto b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

inline std::string rgba_to_hex(const RGBA& c) {
    auto byte = [](double v) { return static_cast<int>(std::clamp(std::lround(v * 255.0), 0L, 255L)); };
    std::ostringstream oss;
    oss << '#' << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << byte(c.r)
        << std::setw(2) << byte(c.g)
        << std::setw(2) << byte(c.b);
    return oss.str();
}

inline std::optional<RGBA> parse_hex_color(const nlohmann::json& j) {
    if (!j.is_string()) return std::nullopt;
    std::string s = trim_str(j.get<std::string>());
    if (!s.empty() && s[0] == '#') s.erase(s.begin());
    if (s.size() != 6 && s.size() != 8) throw ToolError("Colors are hex, like #FF4A1C or #FF4A1CCC.");
    for (char ch : s) {
        if (!std::isxdigit(static_cast<unsigned char>(ch))) throw ToolError("Colors are hex, like #FF4A1C or #FF4A1CCC.");
    }
    const unsigned int val = static_cast<unsigned int>(std::stoul(s, nullptr, 16));
    const bool with_alpha = s.size() == 8;
    return RGBA{
        static_cast<double>((val >> (with_alpha ? 24 : 16)) & 0xFF) / 255.0,
        static_cast<double>((val >> (with_alpha ? 16 : 8)) & 0xFF) / 255.0,
        static_cast<double>((val >> (with_alpha ? 8 : 0)) & 0xFF) / 255.0,
        with_alpha ? static_cast<double>(val & 0xFF) / 255.0 : 1.0
    };
}

inline std::optional<double> opt_num(const nlohmann::json& args, const std::string& key) {
    if (args.contains(key) && args[key].is_number()) return args[key].get<double>();
    return std::nullopt;
}

inline double req_num(const nlohmann::json& args, const std::string& key) {
    if (auto v = opt_num(args, key)) return *v;
    throw ToolError(key + " is needed, in seconds.");
}

/// Throws ToolError when `url` fails SSRF checks (private/loopback/link-local/non-HTTP).
void validate_public_url_ssrf_guard(const std::string& url, bool allow_local_loopback);

inline double standard_fps(double fps) {
    static constexpr double kStd[] = {23.976, 24.0, 25.0, 29.97, 30.0, 50.0, 59.94, 60.0, 100.0, 119.88, 120.0};
    double best = 30.0;
    double best_d = 1e9;
    for (double s : kStd) {
        const double d = std::abs(fps - s);
        if (d < best_d) { best_d = d; best = s; }
    }
    return best;
}

inline nlohmann::json text_content(const std::string& s) {
    return nlohmann::json::array({{{"type", "text"}, {"text", s}}});
}

inline nlohmann::json json_content(const nlohmann::json& v) {
    return text_content(v.dump(2));
}

inline const MediaAsset& find_asset_arg(const nlohmann::json& args, const Project& p) {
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

inline const Clip& find_clip_arg(const nlohmann::json& args, const Project& p) {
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

inline std::string resolve_track_id(const std::string& name, const Project& p, TrackKind kind) {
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

inline bool is_supported_media_ext(const std::filesystem::path& p) {
    static const std::set<std::string> kExts = {
        ".mp4", ".mov", ".mkv", ".webm", ".avi", ".mxf", ".ts", ".mts", ".m2ts", ".m4v",
        ".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".opus",
        ".png", ".jpg", ".jpeg", ".webp", ".bmp"
    };
    return kExts.count(to_lower(p.extension().string())) > 0;
}

inline void apply_title_language_preset_to_style(
    const TitleLanguagePresetSpec& spec,
    TextStyle& ts,
    bool replace_text
) {
    ts.preset = spec.id;
    ts.writing_direction = spec.writing_direction;
    if (replace_text) ts.text = spec.sample_text;
    ts.font_name = spec.font_name;
    ts.bold = spec.bold;
    ts.size = spec.size;
    ts.color = spec.color;
    if (spec.outline) {
        ts.outline = TextOutline{true, spec.outline_color, spec.outline_width};
    } else {
        ts.outline.reset();
    }
    if (spec.shadow) {
        ts.shadow = TextShadow{true, RGBA::black(), 0.65, 12.0, 5.0};
    }
    if (spec.backdrop_on) {
        TextBackground bg = ts.background.value_or(TextBackground{});
        bg.on = true;
        bg.color = spec.backdrop_color;
        bg.opacity = spec.backdrop_opacity;
        ts.background = bg;
    } else {
        ts.background.reset();
    }
}

inline void apply_title_backdrop_and_direction_args(const nlohmann::json& args, TextStyle& ts) {
    if (args.contains("writing_direction")) {
        const auto& wd_j = args["writing_direction"];
        if (wd_j.is_null()) {
            ts.writing_direction.reset();
        } else if (wd_j.is_string()) {
            const std::string wd = to_lower(trim_str(wd_j.get<std::string>()));
            if (wd.empty() || wd == "auto") {
                ts.writing_direction.reset();
            } else if (wd == "ltr" || wd == "rtl") {
                ts.writing_direction = wd;
            } else {
                throw ToolError("writing_direction must be 'auto', 'ltr' or 'rtl'.");
            }
        } else {
            throw ToolError("writing_direction must be a string ('auto', 'ltr', or 'rtl').");
        }
    }
    if (args.contains("background")) {
        const auto& bj = args["background"];
        if (bj.is_null()) {
            ts.background.reset();
        } else if (bj.is_boolean()) {
            if (bj.get<bool>()) {
                TextBackground bg = ts.background.value_or(TextBackground{});
                bg.on = true;
                ts.background = bg;
            } else {
                ts.background.reset();
            }
        } else if (bj.is_object()) {
            TextBackground bg = ts.background.value_or(TextBackground{});
            const bool next_on = bj.contains("on") && bj["on"].is_boolean() ? bj["on"].get<bool>() : true;
            if (!next_on) {
                ts.background.reset();
            } else {
                bg.on = true;
                if (bj.contains("color")) {
                    if (bj["color"].is_string()) {
                        if (auto col = parse_hex_color(bj["color"])) bg.color = *col;
                    } else if (bj["color"].is_object()) {
                        const auto& co = bj["color"];
                        bg.color = RGBA{
                            std::clamp(co.value("r", bg.color.r), 0.0, 1.0),
                            std::clamp(co.value("g", bg.color.g), 0.0, 1.0),
                            std::clamp(co.value("b", bg.color.b), 0.0, 1.0),
                            std::clamp(co.value("a", bg.color.a), 0.0, 1.0)
                        };
                    }
                }
                if (auto op = opt_num(bj, "opacity")) bg.opacity = std::clamp(*op, 0.0, 1.0);
                if (auto px = opt_num(bj, "padding_x")) bg.padding_x = std::clamp(*px, 0.0, 160.0);
                else if (auto px2 = opt_num(bj, "paddingX")) bg.padding_x = std::clamp(*px2, 0.0, 160.0);
                if (auto py = opt_num(bj, "padding_y")) bg.padding_y = std::clamp(*py, 0.0, 160.0);
                else if (auto py2 = opt_num(bj, "paddingY")) bg.padding_y = std::clamp(*py2, 0.0, 160.0);
                if (auto rad = opt_num(bj, "radius")) bg.radius = std::clamp(*rad, 0.0, 120.0);
                ts.background = bg;
            }
        } else {
            throw ToolError("background must be a boolean or {on, color, opacity, padding_x, padding_y, radius} object.");
        }
    }
}

inline const Clip& find_clip_readonly(const nlohmann::json& args, const Project& p) {
    if (!args.contains("clip_id") || !args["clip_id"].is_string()) {
        throw ToolError("clip_id is needed (see get_project).");
    }
    const std::string qu = to_upper(args["clip_id"].get<std::string>());
    for (const auto& c : p.clips) {
        if (to_upper(c.id) == qu) return c;
    }
    throw ToolError("No clip with id " + args["clip_id"].get<std::string>() + ". get_project has them.");
}

inline std::optional<RGBA> parse_rgba_flexible(const nlohmann::json& v) {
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
}

inline void apply_chroma_key_v2_json(const nlohmann::json& gj, ChromaKey& k) {
    if (!gj.is_object()) throw ToolError("chroma_key / green_screen must be an object.");
    if (gj.contains("on") && gj["on"].is_boolean()) k.on = gj["on"].get<bool>();
    else if (!gj.contains("on")) k.on = true;

    if (gj.contains("blue") && gj["blue"].is_boolean()) k.blue = gj["blue"].get<bool>();
    if (gj.contains("screen") && gj["screen"].is_string()) {
        k.blue = (to_lower(trim_str(gj["screen"].get<std::string>())) == "blue");
    }
    if (auto v = opt_num(gj, "threshold")) k.threshold = std::clamp(*v, 0.0, 100.0);
    if (auto v = opt_num(gj, "feather")) k.feather = std::clamp(*v, 0.0, 100.0);

    if (gj.contains("auto_pick")) {
        if (gj["auto_pick"].is_null()) k.auto_pick.reset();
        else if (gj["auto_pick"].is_boolean()) k.auto_pick = gj["auto_pick"].get<bool>();
    } else if (gj.contains("autoPick")) {
        if (gj["autoPick"].is_null()) k.auto_pick.reset();
        else if (gj["autoPick"].is_boolean()) k.auto_pick = gj["autoPick"].get<bool>();
    }

    if (gj.contains("key_color") || gj.contains("keyColor")) {
        const auto& kc = gj.contains("key_color") ? gj["key_color"] : gj["keyColor"];
        if (kc.is_null() || (kc.is_string() && trim_str(kc.get<std::string>()).empty())) {
            k.key_color.reset();
        } else if (auto c = parse_rgba_flexible(kc)) {
            k.key_color = *c;
        }
    }

    if (auto v = opt_num(gj, "spill")) k.spill = std::clamp(*v, 0.0, 100.0);
    if (auto v = opt_num(gj, "clip_black")) k.clip_black = std::clamp(*v, 0.0, 100.0);
    else if (auto v2 = opt_num(gj, "clipBlack")) k.clip_black = std::clamp(*v2, 0.0, 100.0);
    if (auto v = opt_num(gj, "clip_white")) k.clip_white = std::clamp(*v, 0.0, 100.0);
    else if (auto v2 = opt_num(gj, "clipWhite")) k.clip_white = std::clamp(*v2, 0.0, 100.0);
    if (auto v = opt_num(gj, "shadows")) k.shadows = std::clamp(*v, 0.0, 100.0);
    if (auto v = opt_num(gj, "restore")) k.restore = std::clamp(*v, 0.0, 100.0);

    if (gj.contains("view_matte")) {
        if (gj["view_matte"].is_null()) k.view_matte.reset();
        else if (gj["view_matte"].is_boolean()) k.view_matte = gj["view_matte"].get<bool>();
    } else if (gj.contains("viewMatte")) {
        if (gj["viewMatte"].is_null()) k.view_matte.reset();
        else if (gj["viewMatte"].is_boolean()) k.view_matte = gj["viewMatte"].get<bool>();
    }
}

inline nlohmann::json chroma_key_to_json(const ChromaKey& k) {
    nlohmann::json j = {
        {"on", k.on},
        {"blue", k.blue},
        {"screen", k.blue ? "blue" : "green"},
        {"threshold", round3(k.threshold)},
        {"feather", round3(k.feather)}
    };
    if (k.auto_pick.has_value()) j["auto_pick"] = *k.auto_pick;
    if (k.key_color.has_value()) j["key_color"] = rgba_to_hex(*k.key_color);
    if (k.spill.has_value()) j["spill"] = round3(*k.spill);
    if (k.clip_black.has_value()) j["clip_black"] = round3(*k.clip_black);
    if (k.clip_white.has_value()) j["clip_white"] = round3(*k.clip_white);
    if (k.shadows.has_value()) j["shadows"] = round3(*k.shadows);
    if (k.restore.has_value()) j["restore"] = round3(*k.restore);
    if (k.view_matte.has_value()) j["view_matte"] = *k.view_matte;
    return j;
}

inline void apply_caption_preset_style_defaults(CaptionStyle& style, const std::string& preset_id) {
    const std::string pv = to_lower(trim_str(preset_id));
    if (pv.empty() || pv == "none") return;
    if (!CaptionStyle::is_known_preset(pv)) {
        throw ToolError("Unknown caption preset '" + pv + "'. Call set_captions(action:\"list_presets\") for all 32 presets.");
    }
    const CaptionPresetSpec spec = resolve_caption_preset(pv);
    style.preset = spec.id;
    style.font_name = spec.font_name;
    if (spec.font_weight > 0) style.font_weight = spec.font_weight;
    else style.font_weight.reset();
    style.letter_spacing = (std::abs(spec.letter_spacing) > 0.01) ? std::optional<double>(spec.letter_spacing) : std::nullopt;
    style.shadow = TextShadow{spec.shadow_opacity > 0.01, RGBA::black(), spec.shadow_opacity, spec.shadow_blur, spec.shadow_distance};
    style.bilingual_scale = spec.bilingual_scale;
    style.text_color = spec.text_color;
    style.highlight_color = spec.highlight_color;
    style.outline = spec.outline;
    style.outline_width = spec.outline ? spec.outline_width : 0.0;
    style.outline_color = spec.outline_color;
    style.pill_bg = spec.pill_bg;
    style.pill_color = spec.pill_color;
    style.pill_radius = spec.pill_radius;
    if (spec.default_motion != "none") {
        style.motion = spec.default_motion;
    } else {
        style.motion.reset();
    }
}

void apply_caption_v31_style_args(const nlohmann::json& args, CaptionStyle& style);
bool apply_export_bgm_ducking_args(const nlohmann::json& args, Project& target_proj);

} // namespace directcut::mcp_detail
