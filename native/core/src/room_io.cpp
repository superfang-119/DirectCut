// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/room_io.hpp"

#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_map>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace fs = std::filesystem;

namespace directcut {

std::string generate_uuid() {
    thread_local std::mt19937_64 rng{std::random_device{}()};
    std::uniform_int_distribution<uint64_t> dist;
    uint64_t a = dist(rng);
    uint64_t b = dist(rng);

    // RFC-4122 version 4 & variant bits
    a = (a & 0xFFFFFFFFFFFF0FFFULL) | 0x0000000000004000ULL;
    b = (b & 0x3FFFFFFFFFFFFFFFULL) | 0x8000000000000000ULL;

    std::ostringstream oss;
    oss << std::uppercase << std::hex << std::setfill('0')
        << std::setw(8) << ((a >> 32) & 0xFFFFFFFFULL) << '-'
        << std::setw(4) << ((a >> 16) & 0xFFFFULL) << '-'
        << std::setw(4) << (a & 0xFFFFULL) << '-'
        << std::setw(4) << ((b >> 48) & 0xFFFFULL) << '-'
        << std::setw(12) << (b & 0xFFFFFFFFFFFFULL);
    return oss.str();
}

namespace {

std::string track_kind_str(TrackKind k) { return k == TrackKind::Audio ? "audio" : "video"; }
TrackKind parse_track_kind(const std::string& s) { return s == "audio" ? TrackKind::Audio : TrackKind::Video; }

std::string clip_kind_str(ClipKind k) {
    switch (k) {
        case ClipKind::Video:      return "video";
        case ClipKind::Audio:      return "audio";
        case ClipKind::Image:      return "image";
        case ClipKind::Solid:      return "solid";
        case ClipKind::Text:       return "text";
        case ClipKind::Shape:      return "shape";
        case ClipKind::Transition: return "transition";
    }
    return "video";
}

ClipKind parse_clip_kind(const std::string& s) {
    if (s == "audio")      return ClipKind::Audio;
    if (s == "image")      return ClipKind::Image;
    if (s == "solid")      return ClipKind::Solid;
    if (s == "text")       return ClipKind::Text;
    if (s == "shape")      return ClipKind::Shape;
    if (s == "transition") return ClipKind::Transition;
    return ClipKind::Video;
}

std::string media_kind_str(MediaKind k) {
    switch (k) {
        case MediaKind::Video: return "video";
        case MediaKind::Audio: return "audio";
        case MediaKind::Image: return "image";
    }
    return "video";
}

MediaKind parse_media_kind(const std::string& s) {
    if (s == "audio") return MediaKind::Audio;
    if (s == "image") return MediaKind::Image;
    return MediaKind::Video;
}

std::string fade_curve_str(FadeCurve c) {
    switch (c) {
        case FadeCurve::Linear:  return "linear";
        case FadeCurve::EaseIn:  return "easeIn";
        case FadeCurve::EaseOut: return "easeOut";
        case FadeCurve::Smooth:  return "smooth";
    }
    return "linear";
}

FadeCurve parse_fade_curve(const std::string& s) {
    if (s == "easeIn")  return FadeCurve::EaseIn;
    if (s == "easeOut") return FadeCurve::EaseOut;
    if (s == "smooth")  return FadeCurve::Smooth;
    return FadeCurve::Linear;
}

std::string transition_kind_str(TransitionKind k) {
    return transition_kind_to_string(k);
}

TransitionKind parse_transition_kind(const std::string& s) {
    return parse_transition_kind_opt(s).value_or(TransitionKind::Dissolve);
}

nlohmann::json extract_unknown(const nlohmann::json& src, const std::set<std::string>& known) {
    nlohmann::json extra = nlohmann::json::object();
    if (!src.is_object()) return extra;
    for (auto it = src.begin(); it != src.end(); ++it) {
        if (!known.count(it.key())) extra[it.key()] = it.value();
    }
    return extra;
}

void merge_extra(nlohmann::json& dst, const nlohmann::json& extra) {
    if (!extra.is_object()) return;
    for (auto it = extra.begin(); it != extra.end(); ++it) {
        if (!dst.contains(it.key())) dst[it.key()] = it.value();
    }
}

nlohmann::json rgba_to_json(const RGBA& c) {
    return {{"r", c.r}, {"g", c.g}, {"b", c.b}, {"a", c.a}};
}

RGBA rgba_from_json(const nlohmann::json& j, RGBA fallback = RGBA::white()) {
    if (!j.is_object()) return fallback;
    return {
        j.value("r", fallback.r),
        j.value("g", fallback.g),
        j.value("b", fallback.b),
        j.value("a", fallback.a)
    };
}

std::string caption_word_color_hex(const RGBA& c) {
    auto byte = [](double value) {
        return static_cast<int>(std::clamp(std::lround(value * 255.0), 0L, 255L));
    };
    std::ostringstream out;
    out << '#' << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << byte(c.r) << std::setw(2) << byte(c.g)
        << std::setw(2) << byte(c.b) << std::setw(2) << byte(c.a);
    return out.str();
}

RGBA caption_word_color_from_json(const nlohmann::json& j) {
    if (j.is_object()) return rgba_from_json(j);
    if (!j.is_string()) throw std::invalid_argument("Caption word color must be #RRGGBBAA.");
    std::string text = j.get<std::string>();
    if (!text.empty() && text.front() == '#') text.erase(text.begin());
    if (text.size() != 8) throw std::invalid_argument("Caption word color must be #RRGGBBAA.");
    auto byte = [&](size_t offset) {
        return static_cast<double>(std::stoi(text.substr(offset, 2), nullptr, 16)) / 255.0;
    };
    try {
        return RGBA{byte(0), byte(2), byte(4), byte(6)};
    } catch (const std::exception&) {
        throw std::invalid_argument("Caption word color must be #RRGGBBAA.");
    }
}

nlohmann::json wheel_to_json(const WheelPoint& p) {
    return {{"x", p.x}, {"y", p.y}};
}

WheelPoint wheel_from_json(const nlohmann::json& j) {
    if (!j.is_object()) return {};
    return {j.value("x", 0.0), j.value("y", 0.0)};
}

nlohmann::json grade_to_json(const ColorGrade& g) {
    nlohmann::json j = {
        {"lookIntensity", g.look_intensity},
        {"exposure", g.exposure},
        {"contrast", g.contrast},
        {"saturation", g.saturation},
        {"temperature", g.temperature},
        {"tint", g.tint},
        {"shadows", wheel_to_json(g.shadows)},
        {"midtones", wheel_to_json(g.midtones)},
        {"highlights", wheel_to_json(g.highlights)},
        {"shadowsLevel", g.shadows_level},
        {"midtonesLevel", g.midtones_level},
        {"highlightsLevel", g.highlights_level},
        {"off", g.off}
    };
    if (g.look.has_value()) j["look"] = *g.look;
    merge_extra(j, g.extra_fields);
    return j;
}

ColorGrade grade_from_json(const nlohmann::json& j) {
    ColorGrade g;
    if (!j.is_object()) return g;
    if (j.contains("look") && j["look"].is_string()) g.look = j["look"].get<std::string>();
    g.look_intensity = j.value("lookIntensity", 1.0);
    g.exposure = j.value("exposure", 0.0);
    g.contrast = j.value("contrast", 0.0);
    g.saturation = j.value("saturation", 0.0);
    g.temperature = j.value("temperature", 0.0);
    g.tint = j.value("tint", 0.0);
    if (j.contains("shadows"))    g.shadows = wheel_from_json(j["shadows"]);
    if (j.contains("midtones"))   g.midtones = wheel_from_json(j["midtones"]);
    if (j.contains("highlights")) g.highlights = wheel_from_json(j["highlights"]);
    g.shadows_level = j.value("shadowsLevel", 0.0);
    g.midtones_level = j.value("midtonesLevel", 0.0);
    g.highlights_level = j.value("highlightsLevel", 0.0);
    g.off = j.value("off", false);
    g.extra_fields = extract_unknown(j, {
        "look", "lookIntensity", "exposure", "contrast", "saturation", "temperature", "tint",
        "shadows", "midtones", "highlights", "shadowsLevel", "midtonesLevel", "highlightsLevel", "off"
    });
    return g;
}

nlohmann::json ramp_to_json(const SpeedRamp& r) {
    nlohmann::json j = {
        {"inFrom", r.in_from}, {"inTo", r.in_to},
        {"outFrom", r.out_from}, {"outTo", r.out_to},
        {"startSpeed", r.start_speed}, {"endSpeed", r.end_speed}
    };
    if (r.curve_points.has_value() && !r.curve_points->empty()) {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& pt : *r.curve_points) {
            arr.push_back({
                {"time_norm", pt.time_norm},
                {"speed", pt.speed},
                {"smooth", pt.smooth}
            });
        }
        j["curvePoints"] = std::move(arr);
    }
    if (r.preset.has_value() && !r.preset->empty()) {
        j["preset"] = *r.preset;
    }
    return j;
}

SpeedRamp ramp_from_json(const nlohmann::json& j) {
    SpeedRamp r;
    r.in_from = j.value("inFrom", 0.0);
    r.in_to = j.value("inTo", 0.0);
    r.out_from = j.value("outFrom", 0.0);
    r.out_to = j.value("outTo", 0.0);
    r.start_speed = j.value("startSpeed", 1.0);
    r.end_speed = j.value("endSpeed", 1.0);
    const char* cp_key = j.contains("curvePoints") ? "curvePoints" : (j.contains("curve_points") ? "curve_points" : nullptr);
    if (cp_key && j[cp_key].is_array()) {
        std::vector<SpeedCurvePoint> pts;
        for (const auto& pj : j[cp_key]) {
            if (!pj.is_object()) continue;
            SpeedCurvePoint pt;
            double tn = 0.0;
            if (pj.contains("time_norm") && pj["time_norm"].is_number()) tn = pj["time_norm"].get<double>();
            else if (pj.contains("t") && pj["t"].is_number()) tn = pj["t"].get<double>();
            else if (pj.contains("timeNorm") && pj["timeNorm"].is_number()) tn = pj["timeNorm"].get<double>();
            pt.time_norm = std::isfinite(tn) ? std::clamp(tn, 0.0, 1.0) : 0.0;
            pt.speed = SpeedRamp::safe_speed(pj.value("speed", 1.0));
            pt.smooth = pj.value("smooth", true);
            pts.push_back(pt);
        }
        if (!pts.empty()) {
            std::stable_sort(pts.begin(), pts.end(), [](const SpeedCurvePoint& a, const SpeedCurvePoint& b) {
                return a.time_norm < b.time_norm;
            });
            r.curve_points = std::move(pts);
        }
    }
    if (j.contains("preset") && j["preset"].is_string()) {
        const std::string p = j["preset"].get<std::string>();
        if (!p.empty()) r.preset = p;
    }
    return r;
}

nlohmann::json text_to_json(const TextStyle& t) {
    nlohmann::json j = {
        {"string", t.text},
        {"fontName", t.font_name},
        {"bold", t.bold},
        {"size", t.size},
        {"color", rgba_to_json(t.color)},
        {"x", t.x},
        {"y", t.y}
    };
    if (t.outline.has_value()) {
        j["outline"] = {{"on", t.outline->on}, {"color", rgba_to_json(t.outline->color)}, {"width", t.outline->width}};
    }
    if (t.shadow.has_value()) {
        j["shadow"] = {
            {"on", t.shadow->on}, {"color", rgba_to_json(t.shadow->color)},
            {"opacity", t.shadow->opacity}, {"blur", t.shadow->blur}, {"distance", t.shadow->distance}
        };
    }
    if (t.has_animation()) {
        j["animation"] = *t.animation;
    }
    if (t.animation_duration.has_value()) {
        j["animationDuration"] = *t.animation_duration;
    }
    if (t.animation_loop.has_value() && *t.animation_loop) {
        j["animationLoop"] = true;
    }
    if (t.animation_accent.has_value()) {
        j["animationAccent"] = rgba_to_json(*t.animation_accent);
    }
    if (t.secondary_text.has_value() && !t.secondary_text->empty()) {
        j["secondaryText"] = *t.secondary_text;
    }
    if (t.background.has_value() && t.background->on) {
        j["background"] = {
            {"on", true},
            {"color", rgba_to_json(t.background->color)},
            {"opacity", t.background->opacity},
            {"paddingX", t.background->padding_x},
            {"paddingY", t.background->padding_y},
            {"radius", t.background->radius}
        };
    }
    if (t.preset.has_value() && !t.preset->empty()) {
        j["preset"] = *t.preset;
    }
    if (t.writing_direction.has_value() &&
        (*t.writing_direction == "ltr" || *t.writing_direction == "rtl")) {
        j["writingDirection"] = *t.writing_direction;
    }
    if (t.font_weight.has_value()) {
        j["fontWeight"] = std::clamp(*t.font_weight, 100, 900);
    }
    if (t.letter_spacing.has_value()) {
        j["letterSpacing"] = std::clamp(*t.letter_spacing, -30.0, 160.0);
    }
    merge_extra(j, t.extra_fields);
    return j;
}

TextStyle text_from_json(const nlohmann::json& j) {
    TextStyle t;
    if (!j.is_object()) return t;
    t.text = j.value("string", "Text");
    t.font_name = j.value("fontName", "Helvetica");
    t.bold = j.value("bold", true);
    t.size = j.value("size", 110.0);
    if (j.contains("color")) t.color = rgba_from_json(j["color"], RGBA::white());
    t.x = j.value("x", 0.5);
    t.y = j.value("y", 0.5);
    if (j.contains("outline") && j["outline"].is_object()) {
        const auto& o = j["outline"];
        t.outline = TextOutline{o.value("on", true), rgba_from_json(o.value("color", nlohmann::json::object()), RGBA::black()), o.value("width", 6.0)};
    }
    if (j.contains("shadow") && j["shadow"].is_object()) {
        const auto& s = j["shadow"];
        t.shadow = TextShadow{s.value("on", true), rgba_from_json(s.value("color", nlohmann::json::object()), RGBA::black()), s.value("opacity", 0.6), s.value("blur", 14.0), s.value("distance", 5.0)};
    }
    if (j.contains("animation") && j["animation"].is_string()) {
        const std::string av = j["animation"].get<std::string>();
        if (!av.empty() && av != "none") t.animation = av;
    }
    if (j.contains("animationDuration") && j["animationDuration"].is_number()) {
        const double d = j["animationDuration"].get<double>();
        if (std::isfinite(d)) t.animation_duration = std::clamp(d, 0.15, 5.0);
    }
    if (j.contains("animationLoop") && j["animationLoop"].is_boolean()) {
        if (j["animationLoop"].get<bool>()) t.animation_loop = true;
    }
    if (j.contains("animationAccent") && j["animationAccent"].is_object()) {
        t.animation_accent = rgba_from_json(j["animationAccent"], RGBA{1.0, 0.29, 0.11, 1.0});
    }
    if (j.contains("secondaryText") && j["secondaryText"].is_string()) {
        const std::string st = j["secondaryText"].get<std::string>();
        if (!st.empty()) t.secondary_text = st;
    }
    if (j.contains("background") && j["background"].is_object()) {
        const auto& b = j["background"];
        if (b.value("on", false)) {
            TextBackground bg;
            bg.on = true;
            if (b.contains("color")) bg.color = rgba_from_json(b["color"], RGBA::black());
            const double op = b.value("opacity", 0.72);
            bg.opacity = std::isfinite(op) ? std::clamp(op, 0.0, 1.0) : 0.72;
            const double px = b.contains("paddingX") ? b.value("paddingX", 24.0) : b.value("padding_x", 24.0);
            bg.padding_x = std::isfinite(px) ? std::clamp(px, 0.0, 160.0) : 24.0;
            const double py = b.contains("paddingY") ? b.value("paddingY", 12.0) : b.value("padding_y", 12.0);
            bg.padding_y = std::isfinite(py) ? std::clamp(py, 0.0, 160.0) : 12.0;
            const double rad = b.value("radius", 14.0);
            bg.radius = std::isfinite(rad) ? std::clamp(rad, 0.0, 120.0) : 14.0;
            t.background = bg;
        }
    }
    if (j.contains("preset") && j["preset"].is_string()) {
        const std::string pr = j["preset"].get<std::string>();
        if (!pr.empty()) t.preset = pr;
    }
    if (j.contains("writingDirection") && j["writingDirection"].is_string()) {
        std::string wd = j["writingDirection"].get<std::string>();
        for (char& ch : wd) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        if (wd == "ltr" || wd == "rtl") t.writing_direction = wd;
    } else if (j.contains("writing_direction") && j["writing_direction"].is_string()) {
        std::string wd = j["writing_direction"].get<std::string>();
        for (char& ch : wd) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        if (wd == "ltr" || wd == "rtl") t.writing_direction = wd;
    }
    if (j.contains("fontWeight") && j["fontWeight"].is_number()) {
        t.font_weight = std::clamp(static_cast<int>(std::lround(j["fontWeight"].get<double>())), 100, 900);
    } else if (j.contains("font_weight") && j["font_weight"].is_number()) {
        t.font_weight = std::clamp(static_cast<int>(std::lround(j["font_weight"].get<double>())), 100, 900);
    }
    if (j.contains("letterSpacing") && j["letterSpacing"].is_number()) {
        const double ls = j["letterSpacing"].get<double>();
        if (std::isfinite(ls)) t.letter_spacing = std::clamp(ls, -30.0, 160.0);
    } else if (j.contains("letter_spacing") && j["letter_spacing"].is_number()) {
        const double ls = j["letter_spacing"].get<double>();
        if (std::isfinite(ls)) t.letter_spacing = std::clamp(ls, -30.0, 160.0);
    }
    t.extra_fields = extract_unknown(j, {"string", "fontName", "bold", "size", "color", "x", "y", "outline", "shadow",
                                          "animation", "animationDuration", "animationLoop", "animationAccent", "secondaryText",
                                          "background", "preset", "writingDirection", "writing_direction",
                                          "fontWeight", "font_weight", "letterSpacing", "letter_spacing"});
    return t;
}

nlohmann::json track_to_json(const Track& t) {
    nlohmann::json j = {
        {"id", t.id},
        {"kind", track_kind_str(t.kind)},
        {"hidden", t.hidden},
        {"muted", t.muted},
        {"gainDB", t.gain_db},
        {"solo", t.solo},
        {"locked", t.locked},
        {"duckDB", t.duck_db}
    };
    if (t.duck_under.has_value()) j["duckUnder"] = *t.duck_under;
    merge_extra(j, t.extra_fields);
    return j;
}

Track track_from_json(const nlohmann::json& j) {
    Track t;
    t.id = j.value("id", generate_uuid());
    t.kind = parse_track_kind(j.value("kind", "video"));
    t.hidden = j.value("hidden", false);
    t.muted = j.value("muted", false);
    t.gain_db = j.value("gainDB", 0.0);
    t.solo = j.value("solo", false);
    t.locked = j.value("locked", false);
    if (j.contains("duckUnder") && j["duckUnder"].is_string()) t.duck_under = j["duckUnder"].get<std::string>();
    t.duck_db = j.value("duckDB", -12.0);
    t.extra_fields = extract_unknown(j, {"id", "kind", "hidden", "muted", "gainDB", "solo", "locked", "duckUnder", "duckDB"});
    return t;
}

nlohmann::json asset_to_json(const MediaAsset& a) {
    nlohmann::json j = {
        {"id", a.id},
        {"path", a.path},
        {"name", a.name},
        {"kind", media_kind_str(a.kind)},
        {"duration", a.duration},
        {"width", a.width},
        {"height", a.height},
        {"fps", a.fps},
        {"hasAudio", a.has_audio}
    };
    if (a.source_color != SourceColorSpace::Standard) j["sourceColor"] = source_color_to_string(a.source_color);
    if (a.relative_path.has_value())   j["relativePath"] = *a.relative_path;
    if (a.playable_path.has_value())   j["playablePath"] = *a.playable_path;
    if (a.bookmark_base64.has_value()) j["bookmark"] = *a.bookmark_base64;
    if (a.proxy_path.has_value() && !a.proxy_path->empty()) j["proxyPath"] = *a.proxy_path;
    merge_extra(j, a.extra_fields);
    return j;
}

MediaAsset asset_from_json(const nlohmann::json& j) {
    MediaAsset a;
    a.id = j.value("id", generate_uuid());
    a.path = j.value("path", "");
    if (j.contains("relativePath") && j["relativePath"].is_string()) a.relative_path = j["relativePath"].get<std::string>();
    if (j.contains("playablePath") && j["playablePath"].is_string()) a.playable_path = j["playablePath"].get<std::string>();
    a.name = j.value("name", "");
    a.kind = parse_media_kind(j.value("kind", "video"));
    a.duration = j.value("duration", 0.0);
    a.width = j.value("width", 0);
    a.height = j.value("height", 0);
    a.fps = j.value("fps", 30.0);
    a.has_audio = j.value("hasAudio", false);
    if (j.contains("sourceColor") && j["sourceColor"].is_string()) {
        a.source_color = parse_source_color(j["sourceColor"].get<std::string>());
    } else if (j.contains("source_color") && j["source_color"].is_string()) {
        a.source_color = parse_source_color(j["source_color"].get<std::string>());
    }
    if (j.contains("bookmark") && j["bookmark"].is_string()) a.bookmark_base64 = j["bookmark"].get<std::string>();
    if (j.contains("proxyPath") && j["proxyPath"].is_string() && !j["proxyPath"].get<std::string>().empty()) {
        a.proxy_path = j["proxyPath"].get<std::string>();
    } else if (j.contains("proxy_path") && j["proxy_path"].is_string() && !j["proxy_path"].get<std::string>().empty()) {
        a.proxy_path = j["proxy_path"].get<std::string>();
    }
    a.extra_fields = extract_unknown(j, {
        "id", "path", "relativePath", "playablePath", "name", "kind",
        "duration", "width", "height", "fps", "hasAudio", "sourceColor", "source_color",
        "bookmark", "proxyPath", "proxy_path"
    });
    return a;
}

nlohmann::json clip_to_json(const Clip& c) {
    nlohmann::json j = {
        {"id", c.id},
        {"trackID", c.track_id},
        {"kind", clip_kind_str(c.kind)},
        {"start", c.start},
        {"duration", c.duration},
        {"sourceStart", c.source_start},
        {"speed", c.speed},
        {"fadeIn", c.fade_in},
        {"fadeOut", c.fade_out},
        {"gainDB", c.gain_db},
        {"color", rgba_to_json(c.color)},
        {"text", text_to_json(c.text)}
    };
    if (c.asset_id.has_value())       j["assetID"] = *c.asset_id;
    if (c.fade_in_curve.has_value())  j["fadeInCurve"] = fade_curve_str(*c.fade_in_curve);
    if (c.fade_out_curve.has_value()) j["fadeOutCurve"] = fade_curve_str(*c.fade_out_curve);
    if (c.link_id.has_value())        j["linkID"] = *c.link_id;
    if (c.grade.has_value())          j["grade"] = grade_to_json(*c.grade);
    if (c.transform.has_value()) {
        nlohmann::json tj = {{"scale", c.transform->scale}, {"x", c.transform->x}, {"y", c.transform->y}};
        if (std::abs(c.transform->rotation) > 1e-6) tj["rotation"] = c.transform->rotation;
        if (std::abs(c.transform->scale_x - 1.0) > 1e-6) tj["scaleX"] = c.transform->scale_x;
        if (std::abs(c.transform->scale_y - 1.0) > 1e-6) tj["scaleY"] = c.transform->scale_y;
        if (c.transform->flip_h) tj["flipH"] = true;
        if (c.transform->flip_v) tj["flipV"] = true;
        if (c.transform->zoom.has_value()) {
            const auto& z = *c.transform->zoom;
            nlohmann::json zj = {{"mode", normalize_move_mode(z.mode)}, {"p1", z.p1}, {"p2", z.p2}, {"p3", z.p3}, {"p4", z.p4}, {"smooth", z.smooth}};
            if (z.from.has_value()) zj["from"] = *z.from;
            tj["zoom"] = zj;
        }
        if (c.transform->x_move.has_value()) {
            const auto& m = *c.transform->x_move;
            tj["xMove"] = {{"mode", normalize_move_mode(m.mode)}, {"from", m.from}, {"p1", m.p1}, {"p2", m.p2}, {"p3", m.p3}, {"p4", m.p4}, {"smooth", m.smooth}};
        }
        if (c.transform->y_move.has_value()) {
            const auto& m = *c.transform->y_move;
            tj["yMove"] = {{"mode", normalize_move_mode(m.mode)}, {"from", m.from}, {"p1", m.p1}, {"p2", m.p2}, {"p3", m.p3}, {"p4", m.p4}, {"smooth", m.smooth}};
        }
        merge_extra(tj, c.transform->extra_fields);
        j["transform"] = tj;
    }
    if (c.transition_in.has_value()) {
        nlohmann::json trj = {
            {"kind", transition_kind_str(c.transition_in->kind)},
            {"duration", c.transition_in->duration}
        };
        if (c.transition_in->package_id.has_value() &&
            ClipFxItem::is_valid_package_token(*c.transition_in->package_id)) {
            trj["packageId"] = *c.transition_in->package_id;
            if (!c.transition_in->params.empty()) {
                nlohmann::json pj = nlohmann::json::object();
                for (const auto& [pk, pv] : c.transition_in->params) {
                    if (!pk.empty() && std::isfinite(pv)) pj[pk] = pv;
                }
                if (!pj.empty()) trj["params"] = std::move(pj);
            }
        }
        j["transitionIn"] = std::move(trj);
    }
    if (c.freeze.has_value())    j["freeze"] = *c.freeze;
    if (c.reversed.has_value())  j["reversed"] = *c.reversed;
    if (c.ramp.has_value())      j["ramp"] = ramp_to_json(*c.ramp);
    if (c.captioned.has_value()) j["captioned"] = *c.captioned;
    if (c.mask.has_value()) {
        j["mask"] = {
            {"on", c.mask->on}, {"x", c.mask->x}, {"y", c.mask->y},
            {"width", c.mask->width}, {"height", c.mask->height},
            {"rotation", c.mask->rotation},
            {"feather", c.mask->feather}, {"corners", c.mask->corners},
            {"keepOutside", c.mask->keep_outside},
            {"shadow", c.mask->shadow}
        };
        if (std::abs(c.mask->erode) > 1e-6) j["mask"]["erode"] = c.mask->erode;
    }
    if (c.masks.has_value() && !c.masks->empty()) {
        nlohmann::json marr = nlohmann::json::array();
        for (const auto& m : *c.masks) {
            nlohmann::json mj = {
                {"id", m.id},
                {"enabled", m.enabled},
                {"shape", mask_shape_to_string(m.shape)},
                {"mode", mask_blend_mode_to_string(m.mode)},
                {"x", m.x},
                {"y", m.y},
                {"width", m.width},
                {"height", m.height},
                {"rotation", m.rotation},
                {"feather", m.feather},
                {"corners", m.corners},
                {"keepOutside", m.keep_outside},
                {"shadow", m.shadow}
            };
            if (std::abs(m.erode) > 1e-6) mj["erode"] = m.erode;
            marr.push_back(std::move(mj));
        }
        j["masks"] = std::move(marr);
    }
    if (c.hue_saturation.has_value()) {
        nlohmann::json shifts = nlohmann::json::object();
        for (const auto& [rk, sv] : c.hue_saturation->shifts) {
            shifts[rk] = {{"hue", sv.hue}, {"saturation", sv.saturation}, {"lightness", sv.lightness}};
        }
        j["hueSaturation"] = {{"on", c.hue_saturation->on}, {"shifts", shifts}};
    }
    if (c.levels.has_value()) {
        nlohmann::json lj = {
            {"on", c.levels->on},
            {"black", c.levels->black},
            {"white", c.levels->white},
            {"midtones", c.levels->midtones}
        };
        if (std::abs(c.levels->midtones - 0.5) < 1e-4) {
            lj["midtonesGamma"] = true;
        }
        j["levels"] = std::move(lj);
    }
    if (c.drop_shadow.has_value()) {
        j["dropShadow"] = {
            {"on", c.drop_shadow->on}, {"color", rgba_to_json(c.drop_shadow->color)},
            {"opacity", c.drop_shadow->opacity}, {"blur", c.drop_shadow->blur},
            {"offsetX", c.drop_shadow->offset_x}, {"offsetY", c.drop_shadow->offset_y},
            {"distance", std::hypot(c.drop_shadow->offset_x, c.drop_shadow->offset_y)}
        };
    }
    if (c.green_screen.has_value()) {
        nlohmann::json gsj = {
            {"on", c.green_screen->on}, {"blue", c.green_screen->blue},
            {"threshold", c.green_screen->threshold}, {"feather", c.green_screen->feather}
        };
        if (c.green_screen->auto_pick.has_value() && *c.green_screen->auto_pick) {
            gsj["autoPick"] = true;
        }
        if (c.green_screen->key_color.has_value()) {
            gsj["keyColor"] = rgba_to_json(*c.green_screen->key_color);
        }
        if (c.green_screen->spill.has_value() && std::abs(*c.green_screen->spill) > 1e-6) {
            gsj["spill"] = *c.green_screen->spill;
        }
        if (c.green_screen->clip_black.has_value() && std::abs(*c.green_screen->clip_black) > 1e-6) {
            gsj["clipBlack"] = *c.green_screen->clip_black;
        }
        if (c.green_screen->clip_white.has_value() && std::abs(*c.green_screen->clip_white - 100.0) > 1e-6) {
            gsj["clipWhite"] = *c.green_screen->clip_white;
        }
        if (c.green_screen->shadows.has_value() && std::abs(*c.green_screen->shadows) > 1e-6) {
            gsj["shadows"] = *c.green_screen->shadows;
        }
        if (c.green_screen->restore.has_value() && std::abs(*c.green_screen->restore) > 1e-6) {
            gsj["restore"] = *c.green_screen->restore;
        }
        if (c.green_screen->view_matte.has_value() && *c.green_screen->view_matte) {
            gsj["viewMatte"] = true;
        }
        j["greenScreen"] = std::move(gsj);
    }
    if (c.portrait_matte.has_value()) {
        nlohmann::json pmj = {
            {"on", c.portrait_matte->on},
            {"mode", c.portrait_matte->mode == "text_behind" ? "text_behind" : "cutout"},
            {"threshold", c.portrait_matte->threshold},
            {"feather", c.portrait_matte->feather},
            {"erode", c.portrait_matte->erode}
        };
        if (c.portrait_matte->subject_type.has_value() &&
            !c.portrait_matte->subject_type->empty() &&
            *c.portrait_matte->subject_type != "person") {
            pmj["subjectType"] = *c.portrait_matte->subject_type;
        }
        j["portraitMatte"] = std::move(pmj);
    }
    if (c.voice_isolation.has_value()) {
        nlohmann::json vij = {{"on", c.voice_isolation->on}, {"amount", c.voice_isolation->amount}};
        if (c.voice_isolation->vocal_gain.has_value()) {
            vij["vocalGain"] = *c.voice_isolation->vocal_gain;
        }
        if (c.voice_isolation->background_gain.has_value()) {
            vij["backgroundGain"] = *c.voice_isolation->background_gain;
        }
        if (c.voice_isolation->sep_mode.has_value() &&
            (*c.voice_isolation->sep_mode == "vocals_only" ||
             *c.voice_isolation->sep_mode == "remove_vocals" ||
             *c.voice_isolation->sep_mode == "custom")) {
            vij["sepMode"] = *c.voice_isolation->sep_mode;
        }
        if (c.voice_isolation->stem_engine.has_value() &&
            !c.voice_isolation->stem_engine->empty() &&
            *c.voice_isolation->stem_engine != "auto" &&
            VoiceIsolation::is_valid_stem_engine(*c.voice_isolation->stem_engine)) {
            vij["stemEngine"] = *c.voice_isolation->stem_engine;
        }
        j["voiceIsolation"] = std::move(vij);
    }
    if (!c.preserve_pitch) {
        j["preservePitch"] = false;
    }
    if (c.fx_stack.has_value() && !c.fx_stack->empty()) {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& fx : *c.fx_stack) {
            nlohmann::json fj = {{"id", fx.id}, {"kind", fx.kind}, {"enabled", fx.enabled}, {"intensity", fx.intensity}};
            if (!fx.params.empty()) {
                nlohmann::json pj = nlohmann::json::object();
                for (const auto& [pk, pv] : fx.params) {
                    if (std::isfinite(pv)) pj[pk] = pv;
                }
                if (!pj.empty()) fj["params"] = std::move(pj);
            }
            arr.push_back(std::move(fj));
        }
        j["fxStack"] = std::move(arr);
    }
    if (c.keyframes.has_value() && !c.keyframes->empty()) {
        nlohmann::json kobj = nlohmann::json::object();
        for (const auto& [prop, pts] : *c.keyframes) {
            if (pts.empty()) continue;
            nlohmann::json parr = nlohmann::json::array();
            for (const auto& kp : pts) {
                nlohmann::json pj = {{"time", kp.time}, {"value", kp.value}};
                if (!kp.easing.empty() && kp.easing != "linear") pj["easing"] = kp.easing;
                if (kp.handle_out.has_value()) pj["handleOut"] = {(*kp.handle_out)[0], (*kp.handle_out)[1]};
                if (kp.handle_in.has_value())  pj["handleIn"]  = {(*kp.handle_in)[0], (*kp.handle_in)[1]};
                parr.push_back(std::move(pj));
            }
            kobj[prop] = std::move(parr);
        }
        if (!kobj.empty()) j["keyframes"] = std::move(kobj);
    }
    if (c.flex_crop.has_value() && !c.flex_crop->is_identity()) {
        nlohmann::json fc = {
            {"top", c.flex_crop->top},
            {"bottom", c.flex_crop->bottom},
            {"left", c.flex_crop->left},
            {"right", c.flex_crop->right}
        };
        if (c.flex_crop->corner_radius > 1e-6) fc["cornerRadius"] = c.flex_crop->corner_radius;
        j["flexCrop"] = std::move(fc);
    }
    if (c.background_fill.has_value() && c.background_fill->is_active()) {
        nlohmann::json bf = {{"mode", c.background_fill->mode}};
        if (c.background_fill->mode == "blur") {
            bf["blurRadius"] = c.background_fill->blur_radius;
            bf["dim"] = c.background_fill->dim;
        } else {
            bf["color"] = rgba_to_json(c.background_fill->color);
        }
        j["backgroundFill"] = std::move(bf);
    }
    if (c.multicam_group_id.has_value() && !c.multicam_group_id->empty()) {
        j["multicamGroupId"] = *c.multicam_group_id;
    }
    if (c.multicam_angle_index.has_value()) {
        j["multicamAngleIndex"] = *c.multicam_angle_index;
    }
    if (c.ffmpeg_vf.has_value() && !c.ffmpeg_vf->empty()) {
        j["ffmpegVf"] = *c.ffmpeg_vf;
    }
    if (c.ffmpeg_af.has_value() && !c.ffmpeg_af->empty()) {
        j["ffmpegAf"] = *c.ffmpeg_af;
    }
    if (c.kind == ClipKind::Shape || c.shape.has_value()) {
        const ShapeStyle& sh = c.shape.has_value() ? *c.shape : ShapeStyle{};
        nlohmann::json sj = {
            {"kind", sh.kind},
            {"x", sh.x},
            {"y", sh.y},
            {"width", sh.width},
            {"height", sh.height},
            {"cornerRadius", sh.corner_radius},
            {"points", sh.points},
            {"innerRatio", sh.inner_ratio},
            {"fill", rgba_to_json(sh.fill)},
            {"gradient", sh.gradient},
            {"fillEnd", rgba_to_json(sh.fill_end)},
            {"gradientAngle", sh.gradient_angle},
            {"stroke", sh.stroke},
            {"strokeColor", rgba_to_json(sh.stroke_color)},
            {"strokeWidth", sh.stroke_width},
            {"shadow", sh.shadow},
            {"shadowColor", rgba_to_json(sh.shadow_color)},
            {"shadowOpacity", sh.shadow_opacity},
            {"shadowBlur", sh.shadow_blur},
            {"shadowDistance", sh.shadow_distance}
        };
        merge_extra(sj, sh.extra_fields);
        j["shape"] = std::move(sj);
    }
    if (c.motion.has_value() && c.motion->is_active()) {
        nlohmann::json mj = nlohmann::json::object();
        if (c.motion->in.has_value() && c.motion->in->is_active()) {
            mj["in"] = {{"kind", c.motion->in->kind}, {"duration", c.motion->in->duration}, {"intensity", c.motion->in->intensity}};
        }
        if (c.motion->out.has_value() && c.motion->out->is_active()) {
            mj["out"] = {{"kind", c.motion->out->kind}, {"duration", c.motion->out->duration}, {"intensity", c.motion->out->intensity}};
        }
        if (c.motion->loop.has_value() && c.motion->loop->is_active()) {
            mj["loop"] = {{"kind", c.motion->loop->kind}, {"speed", c.motion->loop->speed}, {"intensity", c.motion->loop->intensity}};
        }
        if (!mj.empty()) j["motion"] = std::move(mj);
    }
    if (c.kind == ClipKind::Transition || c.transition_clip.has_value()) {
        const TransitionClipStyle& tc = c.transition_clip.has_value() ? *c.transition_clip : TransitionClipStyle{};
        nlohmann::json tcj = {
            {"kind", transition_kind_str(tc.kind)},
            {"intensity", tc.intensity}
        };
        if (tc.target_track_id.has_value() && !tc.target_track_id->empty()) {
            tcj["targetTrackID"] = *tc.target_track_id;
        }
        if (tc.package_id.has_value() && ClipFxItem::is_valid_package_token(*tc.package_id)) {
            tcj["packageId"] = *tc.package_id;
            if (!tc.params.empty()) {
                nlohmann::json pj = nlohmann::json::object();
                for (const auto& [pk, pv] : tc.params) {
                    if (!pk.empty() && std::isfinite(pv)) pj[pk] = pv;
                }
                if (!pj.empty()) tcj["params"] = std::move(pj);
            }
        }
        merge_extra(tcj, tc.extra_fields);
        j["transitionClip"] = std::move(tcj);
    }
    if (c.blend_mode.has_value() && *c.blend_mode != BlendMode::Normal) {
        j["blendMode"] = blend_mode_to_string(*c.blend_mode);
    }
    if (c.stabilize.has_value() && !c.stabilize->is_default()) {
        nlohmann::json stj = {
            {"enabled", c.stabilize->enabled},
            {"smoothness", c.stabilize->smoothness},
            {"maxZoom", c.stabilize->max_zoom},
            {"method", c.stabilize->method}
        };
        if (c.stabilize->cache_key.has_value() && !c.stabilize->cache_key->empty()) {
            stj["cacheKey"] = *c.stabilize->cache_key;
        }
        j["stabilize"] = std::move(stj);
    }
    if (c.enhance.has_value() && !c.enhance->is_default()) {
        j["enhance"] = {
            {"enabled", c.enhance->enabled},
            {"strength", c.enhance->strength},
            {"maxLongEdge", c.enhance->max_long_edge},
            {"maxShortEdge", c.enhance->max_short_edge},
            {"mode", c.enhance->mode}
        };
    }
    if (c.voice_fx.has_value() && !c.voice_fx->is_default()) {
        j["voiceFx"] = {
            {"enabled", c.voice_fx->enabled},
            {"preset", c.voice_fx->preset},
            {"intensity", c.voice_fx->intensity},
            {"pitchSemitones", c.voice_fx->pitch_semitones},
            {"oneClickClean", c.voice_fx->one_click_clean}
        };
    }
    if (c.interactive_matte.has_value() &&
        (c.interactive_matte->enabled || !c.interactive_matte->points.empty() || c.interactive_matte->has_point_tracks())) {
        const auto& im = *c.interactive_matte;
        nlohmann::json pts = nlohmann::json::array();
        for (const auto& pt : im.points) {
            pts.push_back({
                {"x", pt.x},
                {"y", pt.y},
                {"positive", pt.positive}
            });
        }
        nlohmann::json imj = {
            {"enabled", im.enabled},
            {"points", std::move(pts)},
            {"feather", im.feather},
            {"erode", im.erode},
            {"invert", im.invert},
            {"engine", InteractiveMatteConfig::is_valid_engine(im.engine) ? im.engine : std::string("auto")}
        };
        if (!im.point_tracks.empty()) {
            nlohmann::json tracks_j = nlohmann::json::array();
            for (const auto& tr : im.point_tracks) {
                if (tr.keyframes.empty()) continue;
                nlohmann::json kfs_j = nlohmann::json::array();
                for (const auto& kf : tr.keyframes) {
                    kfs_j.push_back({
                        {"time", kf.time},
                        {"x", kf.x},
                        {"y", kf.y}
                    });
                }
                tracks_j.push_back({
                    {"positive", tr.positive},
                    {"keyframes", std::move(kfs_j)}
                });
            }
            if (!tracks_j.empty()) {
                imj["pointTracks"] = std::move(tracks_j);
            }
        }
        j["interactiveMatte"] = std::move(imj);
    }
    if (c.studio_shot_id.has_value() && !c.studio_shot_id->empty()) {
        j["studioShotId"] = *c.studio_shot_id;
    }
    if (c.studio_take_id.has_value() && !c.studio_take_id->empty()) {
        j["studioTakeId"] = *c.studio_take_id;
    }
    merge_extra(j, c.extra_fields);
    return j;
}

Clip clip_from_json(const nlohmann::json& j) {
    Clip c;
    c.id = j.value("id", generate_uuid());
    c.track_id = j.value("trackID", "");
    c.kind = parse_clip_kind(j.value("kind", "video"));
    if (j.contains("assetID") && j["assetID"].is_string()) c.asset_id = j["assetID"].get<std::string>();
    c.start = j.value("start", 0.0);
    c.duration = j.value("duration", 0.0);
    c.source_start = j.value("sourceStart", 0.0);
    c.speed = j.value("speed", 1.0);
    c.preserve_pitch = j.value("preservePitch", true);
    c.fade_in = j.value("fadeIn", 0.0);
    c.fade_out = j.value("fadeOut", 0.0);
    if (j.contains("fadeInCurve") && j["fadeInCurve"].is_string())   c.fade_in_curve = parse_fade_curve(j["fadeInCurve"].get<std::string>());
    if (j.contains("fadeOutCurve") && j["fadeOutCurve"].is_string()) c.fade_out_curve = parse_fade_curve(j["fadeOutCurve"].get<std::string>());
    c.gain_db = j.value("gainDB", 0.0);
    if (j.contains("linkID") && j["linkID"].is_string()) c.link_id = j["linkID"].get<std::string>();
    if (j.contains("color")) c.color = rgba_from_json(j["color"], RGBA::default_solid());
    if (j.contains("text"))  c.text = text_from_json(j["text"]);
    if (j.contains("grade") && j["grade"].is_object()) c.grade = grade_from_json(j["grade"]);
    if (j.contains("transform") && j["transform"].is_object()) {
        const auto& tj = j["transform"];
        ClipTransform t;
        t.scale = tj.value("scale", 1.0);
        t.x = tj.value("x", 0.0);
        t.y = tj.value("y", 0.0);
        t.rotation = tj.value("rotation", 0.0);
        if (tj.contains("scaleX") && tj["scaleX"].is_number()) t.scale_x = tj["scaleX"].get<double>();
        else if (tj.contains("scale_x") && tj["scale_x"].is_number()) t.scale_x = tj["scale_x"].get<double>();
        if (tj.contains("scaleY") && tj["scaleY"].is_number()) t.scale_y = tj["scaleY"].get<double>();
        else if (tj.contains("scale_y") && tj["scale_y"].is_number()) t.scale_y = tj["scale_y"].get<double>();
        if (tj.contains("flipH") && tj["flipH"].is_boolean()) t.flip_h = tj["flipH"].get<bool>();
        else if (tj.contains("flip_h") && tj["flip_h"].is_boolean()) t.flip_h = tj["flip_h"].get<bool>();
        if (tj.contains("flipV") && tj["flipV"].is_boolean()) t.flip_v = tj["flipV"].get<bool>();
        else if (tj.contains("flip_v") && tj["flip_v"].is_boolean()) t.flip_v = tj["flip_v"].get<bool>();
        if (tj.contains("zoom") && tj["zoom"].is_object()) {
            const auto& zj = tj["zoom"];
            ZoomMove z;
            z.mode = normalize_move_mode(zj.value("mode", "in"));
            if (zj.contains("from") && zj["from"].is_number()) z.from = zj["from"].get<double>();
            z.p1 = zj.value("p1", 0.0); z.p2 = zj.value("p2", 0.5);
            z.p3 = zj.value("p3", 1.0); z.p4 = zj.value("p4", 1.0);
            z.smooth = zj.value("smooth", true);
            t.zoom = z;
        }
        auto parse_axis = [](const nlohmann::json& aj) {
            AxisMove m;
            m.mode = normalize_move_mode(aj.value("mode", "in"));
            m.from = aj.value("from", 0.0);
            m.p1 = aj.value("p1", 0.0); m.p2 = aj.value("p2", 0.5);
            m.p3 = aj.value("p3", 1.0); m.p4 = aj.value("p4", 1.0);
            m.smooth = aj.value("smooth", true);
            return m;
        };
        if (tj.contains("xMove") && tj["xMove"].is_object()) t.x_move = parse_axis(tj["xMove"]);
        if (tj.contains("yMove") && tj["yMove"].is_object()) t.y_move = parse_axis(tj["yMove"]);
        t.extra_fields = extract_unknown(tj, {
            "scale", "x", "y", "rotation", "scaleX", "scaleY", "scale_x", "scale_y",
            "flipH", "flip_h", "flipV", "flip_v", "zoom", "xMove", "yMove"
        });
        c.transform = t;
    }
    if (j.contains("transitionIn") && j["transitionIn"].is_object()) {
        const auto& trj = j["transitionIn"];
        Transition tr;
        tr.kind = parse_transition_kind(trj.value("kind", "dissolve"));
        const double dur = trj.value("duration", 0.5);
        tr.duration = std::isfinite(dur) ? std::clamp(dur, 0.04, 10.0) : 0.5;
        const char* pid_k = trj.contains("packageId") ? "packageId"
                            : (trj.contains("package_id") ? "package_id" : nullptr);
        if (pid_k && trj[pid_k].is_string()) {
            const std::string pid = trj[pid_k].get<std::string>();
            if (ClipFxItem::is_valid_package_token(pid)) {
                tr.package_id = pid;
                if (trj.contains("params") && trj["params"].is_object()) {
                    for (auto pit = trj["params"].begin(); pit != trj["params"].end(); ++pit) {
                        if (!pit.key().empty() && pit.value().is_number()) {
                            const double pv = pit.value().get<double>();
                            if (std::isfinite(pv)) tr.params[pit.key()] = pv;
                        }
                    }
                }
            }
        }
        c.transition_in = std::move(tr);
    }
    if (j.contains("freeze") && j["freeze"].is_boolean())       c.freeze = j["freeze"].get<bool>();
    if (j.contains("reversed") && j["reversed"].is_boolean())   c.reversed = j["reversed"].get<bool>();
    if (j.contains("ramp") && j["ramp"].is_object())            c.ramp = ramp_from_json(j["ramp"]);
    if (j.contains("captioned") && j["captioned"].is_boolean()) c.captioned = j["captioned"].get<bool>();
    if (j.contains("mask") && j["mask"].is_object()) {
        const auto& mj = j["mask"];
        ClipMask m;
        m.on = mj.value("on", true);
        m.x = mj.value("x", 0.5);
        m.y = mj.value("y", 0.5);
        m.width = mj.value("width", 0.5);
        m.height = mj.value("height", 0.5);
        m.feather = mj.value("feather", 0.0);
        m.corners = mj.value("corners", 0.0);
        m.shadow = (mj.contains("shadow") && mj["shadow"].is_number()) ? mj["shadow"].get<double>() : 0.0;
        m.rotation = mj.value("rotation", 0.0);
        m.keep_outside = mj.contains("keepOutside") ? mj.value("keepOutside", false) : mj.value("keep_outside", false);
        m.erode = (mj.contains("erode") && mj["erode"].is_number()) ? std::clamp(mj["erode"].get<double>(), 0.0, 100.0) : 0.0;
        c.mask = m;
    }
    if (j.contains("masks") && j["masks"].is_array()) {
        std::vector<ClipMaskItem> items;
        for (const auto& mj : j["masks"]) {
            if (!mj.is_object()) continue;
            ClipMaskItem m;
            m.id = mj.value("id", generate_uuid());
            if (m.id.empty()) m.id = generate_uuid();
            m.enabled = mj.value("enabled", true);
            if (mj.contains("shape") && mj["shape"].is_string()) {
                m.shape = parse_mask_shape(mj["shape"].get<std::string>());
            }
            if (mj.contains("mode") && mj["mode"].is_string()) {
                m.mode = parse_mask_blend_mode(mj["mode"].get<std::string>());
            }
            m.x = mj.value("x", 0.5);
            m.y = mj.value("y", 0.5);
            m.width = mj.value("width", 0.5);
            m.height = mj.value("height", 0.5);
            m.rotation = mj.value("rotation", 0.0);
            m.feather = std::max(0.0, mj.value("feather", 0.0));
            m.corners = std::max(0.0, mj.value("corners", 0.0));
            m.erode = (mj.contains("erode") && mj["erode"].is_number()) ? std::clamp(mj["erode"].get<double>(), 0.0, 100.0) : 0.0;
            m.keep_outside = mj.contains("keepOutside") ? mj.value("keepOutside", false) : mj.value("keep_outside", false);
            m.shadow = (mj.contains("shadow") && mj["shadow"].is_number()) ? std::max(0.0, mj["shadow"].get<double>()) : 0.0;
            items.push_back(std::move(m));
        }
        if (!items.empty()) c.masks = std::move(items);
    }
    if (j.contains("hueSaturation") && j["hueSaturation"].is_object()) {
        const auto& hsj = j["hueSaturation"];
        HueSaturation hs;
        hs.on = hsj.value("on", true);
        if (hsj.contains("shifts") && hsj["shifts"].is_object()) {
            for (auto it = hsj["shifts"].begin(); it != hsj["shifts"].end(); ++it) {
                if (!it.value().is_object()) continue;
                hs.shifts[it.key()] = HueSatShift{
                    it.value().value("hue", 0.0),
                    it.value().value("saturation", 0.0),
                    it.value().value("lightness", 0.0)
                };
            }
        }
        c.hue_saturation = hs;
    }
    if (j.contains("levels") && j["levels"].is_object()) {
        const auto& lj = j["levels"];
        LevelsAdjust lv;
        lv.on = lj.value("on", true);
        lv.black = lj.value("black", 0.0);
        lv.white = lj.value("white", 255.0);
        if (lj.contains("midtones") && lj["midtones"].is_number()) {
            const double raw_mid = lj["midtones"].get<double>();
            // Backward-compatibility: legacy DirectCut files stored normalized 0.5 for neutral gamma (1.0).
            if (std::abs(raw_mid - 0.5) < 1e-6 && !lj.value("midtonesGamma", false)) {
                lv.midtones = 1.0;
            } else {
                lv.midtones = std::clamp(raw_mid, 0.01, 9.99);
            }
        } else {
            lv.midtones = 1.0;
        }
        c.levels = lv;
    }
    if (j.contains("dropShadow") && j["dropShadow"].is_object()) {
        const auto& ds = j["dropShadow"];
        DropShadow d;
        d.on = ds.value("on", true);
        d.color = rgba_from_json(ds.value("color", nlohmann::json::object()), RGBA::black());
        d.opacity = ds.value("opacity", 0.6);
        d.blur = ds.value("blur", 14.0);
        d.distance = ds.value("distance", 5.0);
        if (ds.contains("offsetX") && ds["offsetX"].is_number()) d.offset_x = ds["offsetX"].get<double>();
        else if (ds.contains("offset_x") && ds["offset_x"].is_number()) d.offset_x = ds["offset_x"].get<double>();
        else d.offset_x = 0.0;
        if (ds.contains("offsetY") && ds["offsetY"].is_number()) d.offset_y = ds["offsetY"].get<double>();
        else if (ds.contains("offset_y") && ds["offset_y"].is_number()) d.offset_y = ds["offset_y"].get<double>();
        else d.offset_y = d.distance;
        d.distance = std::hypot(d.offset_x, d.offset_y);
        c.drop_shadow = d;
    }
    if (j.contains("greenScreen") && j["greenScreen"].is_object()) {
        const auto& gs = j["greenScreen"];
        ChromaKey ck;
        ck.on = gs.value("on", true);
        ck.blue = gs.value("blue", false);
        ck.threshold = gs.value("threshold", 40.0);
        ck.feather = gs.value("feather", 10.0);
        if (gs.contains("autoPick") && gs["autoPick"].is_boolean()) {
            if (gs["autoPick"].get<bool>()) ck.auto_pick = true;
        } else if (gs.contains("auto_pick") && gs["auto_pick"].is_boolean()) {
            if (gs["auto_pick"].get<bool>()) ck.auto_pick = true;
        }
        if (gs.contains("keyColor") && gs["keyColor"].is_object()) {
            ck.key_color = rgba_from_json(gs["keyColor"], RGBA{0.0, 1.0, 0.0, 1.0});
        } else if (gs.contains("key_color") && gs["key_color"].is_object()) {
            ck.key_color = rgba_from_json(gs["key_color"], RGBA{0.0, 1.0, 0.0, 1.0});
        }
        if (gs.contains("spill") && gs["spill"].is_number()) {
            const double v = std::clamp(gs["spill"].get<double>(), 0.0, 100.0);
            if (std::abs(v) > 1e-6) ck.spill = v;
        }
        if (gs.contains("clipBlack") && gs["clipBlack"].is_number()) {
            const double v = std::clamp(gs["clipBlack"].get<double>(), 0.0, 100.0);
            if (std::abs(v) > 1e-6) ck.clip_black = v;
        } else if (gs.contains("clip_black") && gs["clip_black"].is_number()) {
            const double v = std::clamp(gs["clip_black"].get<double>(), 0.0, 100.0);
            if (std::abs(v) > 1e-6) ck.clip_black = v;
        }
        if (gs.contains("clipWhite") && gs["clipWhite"].is_number()) {
            const double v = std::clamp(gs["clipWhite"].get<double>(), 0.0, 100.0);
            if (std::abs(v - 100.0) > 1e-6) ck.clip_white = v;
        } else if (gs.contains("clip_white") && gs["clip_white"].is_number()) {
            const double v = std::clamp(gs["clip_white"].get<double>(), 0.0, 100.0);
            if (std::abs(v - 100.0) > 1e-6) ck.clip_white = v;
        }
        if (gs.contains("shadows") && gs["shadows"].is_number()) {
            const double v = std::clamp(gs["shadows"].get<double>(), 0.0, 100.0);
            if (std::abs(v) > 1e-6) ck.shadows = v;
        }
        if (gs.contains("restore") && gs["restore"].is_number()) {
            const double v = std::clamp(gs["restore"].get<double>(), 0.0, 100.0);
            if (std::abs(v) > 1e-6) ck.restore = v;
        }
        if (gs.contains("viewMatte") && gs["viewMatte"].is_boolean()) {
            if (gs["viewMatte"].get<bool>()) ck.view_matte = true;
        } else if (gs.contains("view_matte") && gs["view_matte"].is_boolean()) {
            if (gs["view_matte"].get<bool>()) ck.view_matte = true;
        }
        c.green_screen = ck;
    }
    if (j.contains("portraitMatte") && j["portraitMatte"].is_object()) {
        const auto& pm = j["portraitMatte"];
        PortraitMatte matte;
        matte.on = pm.value("on", true);
        const std::string raw_mode = pm.value("mode", std::string("cutout"));
        matte.mode = (raw_mode == "text_behind") ? "text_behind" : "cutout";
        matte.threshold = std::clamp(pm.value("threshold", 50.0), 0.0, 100.0);
        matte.feather = std::clamp(pm.value("feather", 15.0), 0.0, 100.0);
        matte.erode = std::clamp(pm.value("erode", 0.0), -50.0, 50.0);
        if (pm.contains("subjectType") && pm["subjectType"].is_string()) {
            const std::string st = pm["subjectType"].get<std::string>();
            if (!st.empty() && st != "person") matte.subject_type = st;
        } else if (pm.contains("subject_type") && pm["subject_type"].is_string()) {
            const std::string st = pm["subject_type"].get<std::string>();
            if (!st.empty() && st != "person") matte.subject_type = st;
        }
        c.portrait_matte = matte;
    }
    if (j.contains("voiceIsolation") && j["voiceIsolation"].is_object()) {
        const auto& vi = j["voiceIsolation"];
        VoiceIsolation iso;
        iso.on = vi.value("on", true);
        iso.amount = vi.value("amount", 100.0);
        if (vi.contains("vocalGain") && vi["vocalGain"].is_number()) {
            const double vg = vi["vocalGain"].get<double>();
            if (std::isfinite(vg)) iso.vocal_gain = std::clamp(vg, 0.0, 200.0);
        } else if (vi.contains("vocal_gain") && vi["vocal_gain"].is_number()) {
            const double vg = vi["vocal_gain"].get<double>();
            if (std::isfinite(vg)) iso.vocal_gain = std::clamp(vg, 0.0, 200.0);
        }
        if (vi.contains("backgroundGain") && vi["backgroundGain"].is_number()) {
            const double bg = vi["backgroundGain"].get<double>();
            if (std::isfinite(bg)) iso.background_gain = std::clamp(bg, 0.0, 200.0);
        } else if (vi.contains("background_gain") && vi["background_gain"].is_number()) {
            const double bg = vi["background_gain"].get<double>();
            if (std::isfinite(bg)) iso.background_gain = std::clamp(bg, 0.0, 200.0);
        }
        const char* sm_k = vi.contains("sepMode") ? "sepMode" : (vi.contains("sep_mode") ? "sep_mode" : nullptr);
        if (sm_k && vi[sm_k].is_string()) {
            const std::string sm = vi[sm_k].get<std::string>();
            if (sm == "vocals_only" || sm == "remove_vocals" || sm == "custom") {
                iso.sep_mode = sm;
            }
        }
        const char* se_k = vi.contains("stemEngine") ? "stemEngine" : (vi.contains("stem_engine") ? "stem_engine" : nullptr);
        if (se_k && vi[se_k].is_string()) {
            std::string se = vi[se_k].get<std::string>();
            for (char& ch : se) {
                if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
            if (VoiceIsolation::is_valid_stem_engine(se) && se != "auto") {
                iso.stem_engine = se;
            }
        }
        c.voice_isolation = iso;
    }
    if (j.contains("fxStack") && j["fxStack"].is_array()) {
        std::vector<ClipFxItem> fxs;
        for (const auto& fj : j["fxStack"]) {
            if (!fj.is_object()) continue;
            ClipFxItem item;
            item.id = fj.value("id", generate_uuid());
            if (item.id.empty()) item.id = generate_uuid();
            item.kind = fj.value("kind", "");
            item.enabled = fj.value("enabled", true);
            const double inten = fj.value("intensity", 0.5);
            item.intensity = std::isfinite(inten) ? std::clamp(inten, 0.0, 1.0) : 0.5;
            if (fj.contains("params") && fj["params"].is_object()) {
                for (auto pit = fj["params"].begin(); pit != fj["params"].end(); ++pit) {
                    if (pit.value().is_number()) {
                        const double pv = pit.value().get<double>();
                        if (std::isfinite(pv)) item.params[pit.key()] = pv;
                    }
                }
            }
            if (!item.kind.empty()) fxs.push_back(std::move(item));
        }
        if (!fxs.empty()) c.fx_stack = std::move(fxs);
    }
    if (j.contains("keyframes") && j["keyframes"].is_object()) {
        std::map<std::string, std::vector<KeyframePoint>> kmap;
        for (auto kit = j["keyframes"].begin(); kit != j["keyframes"].end(); ++kit) {
            if (!kit.value().is_array()) continue;
            std::vector<KeyframePoint> pts;
            for (const auto& pj : kit.value()) {
                if (!pj.is_object()) continue;
                KeyframePoint kp;
                kp.time = std::max(0.0, pj.value("time", 0.0));
                kp.value = pj.value("value", 0.0);
                kp.easing = pj.value("easing", "linear");
                const char* ho_k = pj.contains("handleOut") ? "handleOut" : (pj.contains("handle_out") ? "handle_out" : nullptr);
                if (ho_k && pj[ho_k].is_array() && pj[ho_k].size() == 2 && pj[ho_k][0].is_number() && pj[ho_k][1].is_number()) {
                    kp.handle_out = std::array<double, 2>{pj[ho_k][0].get<double>(), pj[ho_k][1].get<double>()};
                }
                const char* hi_k = pj.contains("handleIn") ? "handleIn" : (pj.contains("handle_in") ? "handle_in" : nullptr);
                if (hi_k && pj[hi_k].is_array() && pj[hi_k].size() == 2 && pj[hi_k][0].is_number() && pj[hi_k][1].is_number()) {
                    kp.handle_in = std::array<double, 2>{pj[hi_k][0].get<double>(), pj[hi_k][1].get<double>()};
                }
                pts.push_back(std::move(kp));
            }
            if (!pts.empty()) {
                std::stable_sort(pts.begin(), pts.end(), [](const KeyframePoint& a, const KeyframePoint& b) {
                    return a.time < b.time;
                });
                kmap[kit.key()] = std::move(pts);
            }
        }
        if (!kmap.empty()) c.keyframes = std::move(kmap);
    }
    if (j.contains("flexCrop") && j["flexCrop"].is_object()) {
        const auto& fc = j["flexCrop"];
        FlexCrop crop;
        crop.top = std::clamp(fc.value("top", 0.0), 0.0, 0.49);
        crop.bottom = std::clamp(fc.value("bottom", 0.0), 0.0, 0.49);
        crop.left = std::clamp(fc.value("left", 0.0), 0.0, 0.49);
        crop.right = std::clamp(fc.value("right", 0.0), 0.0, 0.49);
        if (fc.contains("cornerRadius") && fc["cornerRadius"].is_number()) crop.corner_radius = std::clamp(fc["cornerRadius"].get<double>(), 0.0, 0.5);
        else if (fc.contains("corner_radius") && fc["corner_radius"].is_number()) crop.corner_radius = std::clamp(fc["corner_radius"].get<double>(), 0.0, 0.5);
        if (!crop.is_identity()) c.flex_crop = crop;
    }
    if (j.contains("backgroundFill") && j["backgroundFill"].is_object()) {
        const auto& bf = j["backgroundFill"];
        BackgroundFill fill;
        fill.mode = bf.value("mode", "none");
        if (bf.contains("blurRadius") && bf["blurRadius"].is_number()) fill.blur_radius = std::clamp(bf["blurRadius"].get<double>(), 0.0, 120.0);
        else if (bf.contains("blur_radius") && bf["blur_radius"].is_number()) fill.blur_radius = std::clamp(bf["blur_radius"].get<double>(), 0.0, 120.0);
        fill.dim = std::clamp(bf.value("dim", 0.25), 0.0, 1.0);
        if (bf.contains("color") && bf["color"].is_object()) fill.color = rgba_from_json(bf["color"], RGBA::black());
        if (fill.is_active()) c.background_fill = fill;
    }
    if (j.contains("multicamGroupId") && j["multicamGroupId"].is_string() && !j["multicamGroupId"].get<std::string>().empty()) {
        c.multicam_group_id = j["multicamGroupId"].get<std::string>();
    } else if (j.contains("multicamGroupID") && j["multicamGroupID"].is_string() && !j["multicamGroupID"].get<std::string>().empty()) {
        c.multicam_group_id = j["multicamGroupID"].get<std::string>();
    }
    if (j.contains("multicamAngleIndex") && j["multicamAngleIndex"].is_number_integer()) {
        c.multicam_angle_index = j["multicamAngleIndex"].get<int>();
    }
    if (j.contains("ffmpegVf") && j["ffmpegVf"].is_string()) {
        c.ffmpeg_vf = j["ffmpegVf"].get<std::string>();
    }
    if (j.contains("ffmpegAf") && j["ffmpegAf"].is_string()) {
        c.ffmpeg_af = j["ffmpegAf"].get<std::string>();
    }
    if (j.contains("shape") && j["shape"].is_object()) {
        const auto& sj = j["shape"];
        ShapeStyle sh;
        sh.kind = sj.value("kind", "rounded_rect");
        sh.x = std::clamp(sj.value("x", 0.5), -1.0, 2.0);
        sh.y = std::clamp(sj.value("y", 0.5), -1.0, 2.0);
        sh.width = std::clamp(sj.value("width", 0.30), 0.01, 2.0);
        sh.height = std::clamp(sj.value("height", 0.24), 0.01, 2.0);
        if (sj.contains("cornerRadius") && sj["cornerRadius"].is_number()) sh.corner_radius = std::clamp(sj["cornerRadius"].get<double>(), 0.0, 0.5);
        else if (sj.contains("corner_radius") && sj["corner_radius"].is_number()) sh.corner_radius = std::clamp(sj["corner_radius"].get<double>(), 0.0, 0.5);
        sh.points = std::clamp(sj.value("points", 5), 3, 16);
        if (sj.contains("innerRatio") && sj["innerRatio"].is_number()) sh.inner_ratio = std::clamp(sj["innerRatio"].get<double>(), 0.15, 0.9);
        else if (sj.contains("inner_ratio") && sj["inner_ratio"].is_number()) sh.inner_ratio = std::clamp(sj["inner_ratio"].get<double>(), 0.15, 0.9);
        if (sj.contains("fill")) sh.fill = rgba_from_json(sj["fill"], sh.fill);
        sh.gradient = sj.value("gradient", false);
        if (sj.contains("fillEnd")) sh.fill_end = rgba_from_json(sj["fillEnd"], sh.fill_end);
        else if (sj.contains("fill_end")) sh.fill_end = rgba_from_json(sj["fill_end"], sh.fill_end);
        if (sj.contains("gradientAngle") && sj["gradientAngle"].is_number()) sh.gradient_angle = sj["gradientAngle"].get<double>();
        else if (sj.contains("gradient_angle") && sj["gradient_angle"].is_number()) sh.gradient_angle = sj["gradient_angle"].get<double>();
        sh.stroke = sj.value("stroke", false);
        if (sj.contains("strokeColor")) sh.stroke_color = rgba_from_json(sj["strokeColor"], sh.stroke_color);
        else if (sj.contains("stroke_color")) sh.stroke_color = rgba_from_json(sj["stroke_color"], sh.stroke_color);
        if (sj.contains("strokeWidth") && sj["strokeWidth"].is_number()) sh.stroke_width = std::clamp(sj["strokeWidth"].get<double>(), 0.0, 80.0);
        else if (sj.contains("stroke_width") && sj["stroke_width"].is_number()) sh.stroke_width = std::clamp(sj["stroke_width"].get<double>(), 0.0, 80.0);
        sh.shadow = sj.value("shadow", false);
        if (sj.contains("shadowColor")) sh.shadow_color = rgba_from_json(sj["shadowColor"], sh.shadow_color);
        else if (sj.contains("shadow_color")) sh.shadow_color = rgba_from_json(sj["shadow_color"], sh.shadow_color);
        if (sj.contains("shadowOpacity") && sj["shadowOpacity"].is_number()) sh.shadow_opacity = std::clamp(sj["shadowOpacity"].get<double>(), 0.0, 1.0);
        else if (sj.contains("shadow_opacity") && sj["shadow_opacity"].is_number()) sh.shadow_opacity = std::clamp(sj["shadow_opacity"].get<double>(), 0.0, 1.0);
        if (sj.contains("shadowBlur") && sj["shadowBlur"].is_number()) sh.shadow_blur = std::clamp(sj["shadowBlur"].get<double>(), 0.0, 100.0);
        else if (sj.contains("shadow_blur") && sj["shadow_blur"].is_number()) sh.shadow_blur = std::clamp(sj["shadow_blur"].get<double>(), 0.0, 100.0);
        if (sj.contains("shadowDistance") && sj["shadowDistance"].is_number()) sh.shadow_distance = std::clamp(sj["shadowDistance"].get<double>(), 0.0, 100.0);
        else if (sj.contains("shadow_distance") && sj["shadow_distance"].is_number()) sh.shadow_distance = std::clamp(sj["shadow_distance"].get<double>(), 0.0, 100.0);
        sh.extra_fields = extract_unknown(sj, {
            "kind", "x", "y", "width", "height", "cornerRadius", "corner_radius", "points", "innerRatio", "inner_ratio",
            "fill", "gradient", "fillEnd", "fill_end", "gradientAngle", "gradient_angle",
            "stroke", "strokeColor", "stroke_color", "strokeWidth", "stroke_width",
            "shadow", "shadowColor", "shadow_color", "shadowOpacity", "shadow_opacity",
            "shadowBlur", "shadow_blur", "shadowDistance", "shadow_distance"
        });
        c.shape = std::move(sh);
    } else if (c.kind == ClipKind::Shape) {
        c.shape = ShapeStyle{};
    }
    if (j.contains("motion") && j["motion"].is_object()) {
        const auto& mj = j["motion"];
        ClipMotion cm;
        auto parse_slot = [](const nlohmann::json& v, bool is_loop) -> std::optional<MotionSlot> {
            if (v.is_string()) {
                MotionSlot s;
                s.kind = v.get<std::string>();
                if (s.is_active()) return s;
                return std::nullopt;
            }
            if (!v.is_object()) return std::nullopt;
            MotionSlot s;
            s.kind = v.value("kind", "");
            s.duration = std::clamp(v.value("duration", 0.45), 0.05, 10.0);
            s.intensity = std::clamp(v.value("intensity", 1.0), 0.05, 3.0);
            s.speed = std::clamp(v.value("speed", is_loop ? 1.0 : 1.0), 0.1, 5.0);
            if (s.is_active()) return s;
            return std::nullopt;
        };
        if (mj.contains("in"))   cm.in = parse_slot(mj["in"], false);
        if (mj.contains("out"))  cm.out = parse_slot(mj["out"], false);
        if (mj.contains("loop")) cm.loop = parse_slot(mj["loop"], true);
        if (cm.is_active()) c.motion = std::move(cm);
    }
    if (j.contains("transitionClip") && j["transitionClip"].is_object()) {
        const auto& tcj = j["transitionClip"];
        TransitionClipStyle tc;
        tc.kind = parse_transition_kind(tcj.value("kind", "dissolve"));
        if (tcj.contains("targetTrackID") && tcj["targetTrackID"].is_string() && !tcj["targetTrackID"].get<std::string>().empty()) {
            tc.target_track_id = tcj["targetTrackID"].get<std::string>();
        } else if (tcj.contains("target_track_id") && tcj["target_track_id"].is_string() && !tcj["target_track_id"].get<std::string>().empty()) {
            tc.target_track_id = tcj["target_track_id"].get<std::string>();
        }
        tc.intensity = std::clamp(tcj.value("intensity", 1.0), 0.0, 2.0);
        const char* pid_k = tcj.contains("packageId") ? "packageId"
                            : (tcj.contains("package_id") ? "package_id" : nullptr);
        if (pid_k && tcj[pid_k].is_string()) {
            const std::string pid = tcj[pid_k].get<std::string>();
            if (ClipFxItem::is_valid_package_token(pid)) {
                tc.package_id = pid;
                if (tcj.contains("params") && tcj["params"].is_object()) {
                    for (auto pit = tcj["params"].begin(); pit != tcj["params"].end(); ++pit) {
                        if (!pit.key().empty() && pit.value().is_number()) {
                            const double pv = pit.value().get<double>();
                            if (std::isfinite(pv)) tc.params[pit.key()] = pv;
                        }
                    }
                }
            }
        }
        tc.extra_fields = extract_unknown(tcj, {
            "kind", "targetTrackID", "target_track_id", "intensity", "packageId", "package_id", "params"
        });
        c.transition_clip = std::move(tc);
    } else if (c.kind == ClipKind::Transition) {
        c.transition_clip = TransitionClipStyle{};
    }
    if (j.contains("blendMode") && j["blendMode"].is_string()) {
        if (auto bm = parse_blend_mode_opt(j["blendMode"].get<std::string>()); bm.has_value() && *bm != BlendMode::Normal) {
            c.blend_mode = *bm;
        }
    } else if (j.contains("blend_mode") && j["blend_mode"].is_string()) {
        if (auto bm = parse_blend_mode_opt(j["blend_mode"].get<std::string>()); bm.has_value() && *bm != BlendMode::Normal) {
            c.blend_mode = *bm;
        }
    }
    if (j.contains("stabilize") && j["stabilize"].is_object()) {
        const auto& stj = j["stabilize"];
        StabilizeConfig st;
        st.enabled = stj.value("enabled", false);
        st.smoothness = std::clamp(stj.value("smoothness", 0.5), 0.0, 1.0);
        st.max_zoom = stj.contains("maxZoom")
            ? std::clamp(stj.value("maxZoom", 1.25), 1.0, 2.0)
            : std::clamp(stj.value("max_zoom", 1.25), 1.0, 2.0);
        const std::string m = stj.value("method", std::string("similarity"));
        st.method = (m == "translation" || m == "affine" || m == "similarity") ? m : "similarity";
        if (stj.contains("cacheKey") && stj["cacheKey"].is_string() && !stj["cacheKey"].get<std::string>().empty()) {
            st.cache_key = stj["cacheKey"].get<std::string>();
        } else if (stj.contains("cache_key") && stj["cache_key"].is_string() && !stj["cache_key"].get<std::string>().empty()) {
            st.cache_key = stj["cache_key"].get<std::string>();
        }
        if (!st.is_default()) c.stabilize = std::move(st);
    }
    if (j.contains("enhance") && j["enhance"].is_object()) {
        const auto& ej = j["enhance"];
        EnhanceConfig en;
        en.enabled = ej.value("enabled", false);
        en.strength = std::clamp(ej.value("strength", 0.7), 0.0, 1.0);
        en.max_long_edge = ej.contains("maxLongEdge")
            ? std::clamp(ej.value("maxLongEdge", 2560), 640, 4096)
            : std::clamp(ej.value("max_long_edge", 2560), 640, 4096);
        en.max_short_edge = ej.contains("maxShortEdge")
            ? std::clamp(ej.value("maxShortEdge", 1440), 360, 2160)
            : std::clamp(ej.value("max_short_edge", 1440), 360, 2160);
        en.mode = ej.value("mode", std::string("auto"));
        if (en.mode.empty()) en.mode = "auto";
        if (!en.is_default()) c.enhance = std::move(en);
    }
    const char* vfx_k = j.contains("voiceFx") ? "voiceFx" : (j.contains("voice_fx") ? "voice_fx" : nullptr);
    if (vfx_k && j[vfx_k].is_object()) {
        const auto& vj = j[vfx_k];
        VoiceFxConfig vfx;
        vfx.enabled = vj.value("enabled", false);
        const std::string raw_preset = vj.value("preset", std::string("none"));
        vfx.preset = VoiceFxConfig::is_known_preset(raw_preset) ? raw_preset : "none";
        vfx.intensity = std::clamp(vj.value("intensity", 1.0), 0.0, 2.0);
        vfx.pitch_semitones = vj.contains("pitchSemitones")
            ? std::clamp(vj.value("pitchSemitones", 0.0), -24.0, 24.0)
            : std::clamp(vj.value("pitch_semitones", 0.0), -24.0, 24.0);
        vfx.one_click_clean = vj.contains("oneClickClean")
            ? vj.value("oneClickClean", false)
            : vj.value("one_click_clean", false);
        if (!vfx.is_default()) c.voice_fx = std::move(vfx);
    }
    const char* im_k = j.contains("interactiveMatte") ? "interactiveMatte"
                       : (j.contains("interactive_matte") ? "interactive_matte" : nullptr);
    if (im_k && j[im_k].is_object()) {
        const auto& imj = j[im_k];
        InteractiveMatteConfig im;
        im.enabled = imj.value("enabled", false);
        if (imj.contains("points") && imj["points"].is_array()) {
            for (const auto& pj : imj["points"]) {
                if (!pj.is_object()) continue;
                MattePointPrompt pt;
                const double px = pj.value("x", 0.5);
                const double py = pj.value("y", 0.5);
                pt.x = std::isfinite(px) ? std::clamp(px, 0.0, 1.0) : 0.5;
                pt.y = std::isfinite(py) ? std::clamp(py, 0.0, 1.0) : 0.5;
                if (pj.contains("positive") && pj["positive"].is_boolean()) {
                    pt.positive = pj["positive"].get<bool>();
                } else if (pj.contains("label") && pj["label"].is_number_integer()) {
                    pt.positive = (pj["label"].get<int>() != 0);
                } else {
                    pt.positive = true;
                }
                im.points.push_back(pt);
            }
        }
        const char* pt_k = imj.contains("pointTracks") ? "pointTracks"
                           : (imj.contains("point_tracks") ? "point_tracks" : nullptr);
        if (pt_k && imj[pt_k].is_array()) {
            for (const auto& tj : imj[pt_k]) {
                if (!tj.is_object()) continue;
                InteractiveMattePointTrack tr;
                if (tj.contains("positive") && tj["positive"].is_boolean()) {
                    tr.positive = tj["positive"].get<bool>();
                } else if (tj.contains("label") && tj["label"].is_number_integer()) {
                    tr.positive = (tj["label"].get<int>() != 0);
                } else {
                    tr.positive = true;
                }
                if (tj.contains("keyframes") && tj["keyframes"].is_array()) {
                    for (const auto& kfj : tj["keyframes"]) {
                        if (!kfj.is_object()) continue;
                        MatteTrackKeyframe kf;
                        const double kt = kfj.value("time", 0.0);
                        const double kx = kfj.value("x", 0.5);
                        const double ky = kfj.value("y", 0.5);
                        kf.time = (std::isfinite(kt) && kt >= 0.0) ? kt : 0.0;
                        kf.x = std::isfinite(kx) ? std::clamp(kx, 0.0, 1.0) : 0.5;
                        kf.y = std::isfinite(ky) ? std::clamp(ky, 0.0, 1.0) : 0.5;
                        tr.keyframes.push_back(kf);
                    }
                }
                if (!tr.keyframes.empty()) {
                    std::stable_sort(tr.keyframes.begin(), tr.keyframes.end(), [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) {
                        return a.time < b.time;
                    });
                    im.point_tracks.push_back(std::move(tr));
                }
            }
        }
        const double feather = imj.value("feather", 8.0);
        im.feather = std::isfinite(feather) ? std::clamp(feather, 0.0, 100.0) : 8.0;
        const double erode = imj.value("erode", 0.0);
        im.erode = std::isfinite(erode) ? std::clamp(erode, -50.0, 50.0) : 0.0;
        im.invert = imj.value("invert", false);
        std::string raw_eng = imj.value("engine", std::string("auto"));
        for (char& ch : raw_eng) {
            if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
        im.engine = InteractiveMatteConfig::is_valid_engine(raw_eng) ? raw_eng : "auto";
        if (im.enabled || !im.points.empty() || !im.point_tracks.empty()) {
            c.interactive_matte = std::move(im);
        }
    }
    if (j.contains("studioShotId") && j["studioShotId"].is_string() && !j["studioShotId"].get<std::string>().empty()) {
        c.studio_shot_id = j["studioShotId"].get<std::string>();
    } else if (j.contains("studio_shot_id") && j["studio_shot_id"].is_string() && !j["studio_shot_id"].get<std::string>().empty()) {
        c.studio_shot_id = j["studio_shot_id"].get<std::string>();
    }
    if (j.contains("studioTakeId") && j["studioTakeId"].is_string() && !j["studioTakeId"].get<std::string>().empty()) {
        c.studio_take_id = j["studioTakeId"].get<std::string>();
    } else if (j.contains("studio_take_id") && j["studio_take_id"].is_string() && !j["studio_take_id"].get<std::string>().empty()) {
        c.studio_take_id = j["studio_take_id"].get<std::string>();
    }
    c.extra_fields = extract_unknown(j, {
        "id", "trackID", "kind", "assetID", "start", "duration", "sourceStart", "speed", "preservePitch",
        "fadeIn", "fadeOut", "fadeInCurve", "fadeOutCurve", "gainDB", "linkID", "color", "text",
        "grade", "transform", "transitionIn", "freeze", "reversed", "ramp", "captioned",
        "mask", "masks", "hueSaturation", "levels", "dropShadow", "greenScreen", "portraitMatte", "voiceIsolation",
        "fxStack", "keyframes", "flexCrop", "backgroundFill", "multicamGroupId", "multicamGroupID", "multicamAngleIndex",
        "ffmpegVf", "ffmpegAf", "shape", "motion", "transitionClip", "blendMode", "blend_mode",
        "stabilize", "enhance", "voiceFx", "voice_fx", "interactiveMatte", "interactive_matte",
        "studioShotId", "studio_shot_id", "studioTakeId", "studio_take_id"
    });
    return c;
}

nlohmann::json marker_to_json(const Marker& m) {
    nlohmann::json j = {{"id", m.id}, {"time", m.time}, {"name", m.name}, {"tint", m.tint}};
    merge_extra(j, m.extra_fields);
    return j;
}

Marker marker_from_json(const nlohmann::json& j) {
    Marker m;
    m.id = j.value("id", generate_uuid());
    m.time = j.value("time", 0.0);
    m.name = j.value("name", "");
    m.tint = j.value("tint", "yellow");
    m.extra_fields = extract_unknown(j, {"id", "time", "name", "tint"});
    return m;
}

nlohmann::json folder_to_json(const MediaFolder& f) {
    nlohmann::json j = {{"id", f.id}, {"name", f.name}, {"assetIDs", f.asset_ids}};
    if (f.disk_path.has_value() && !f.disk_path->empty()) j["diskPath"] = *f.disk_path;
    merge_extra(j, f.extra_fields);
    return j;
}

MediaFolder folder_from_json(const nlohmann::json& j) {
    MediaFolder f;
    if (!j.is_object()) return f;
    f.id = j.value("id", generate_uuid());
    f.name = j.value("name", "");
    const char* key = j.contains("assetIDs") ? "assetIDs" : (j.contains("assetIds") ? "assetIds" : nullptr);
    if (key && j[key].is_array()) {
        for (const auto& item : j[key]) {
            if (item.is_string()) f.asset_ids.push_back(item.get<std::string>());
        }
    }
    if (j.contains("diskPath") && j["diskPath"].is_string() && !j["diskPath"].get<std::string>().empty()) {
        f.disk_path = j["diskPath"].get<std::string>();
    } else if (j.contains("disk_path") && j["disk_path"].is_string() && !j["disk_path"].get<std::string>().empty()) {
        f.disk_path = j["disk_path"].get<std::string>();
    }
    f.extra_fields = extract_unknown(j, {"id", "name", "assetIDs", "assetIds", "diskPath", "disk_path"});
    return f;
}

constexpr double kAppleRefEpochOffset = 978307200.0; // 2001-01-01T00:00:00Z - 1970-01-01T00:00:00Z

nlohmann::json magic_history_to_json(const MagicHistoryEntry& e) {
    nlohmann::json j = {{"prompt", e.prompt}, {"text", e.prompt}};
    if (!e.id.empty()) j["id"] = e.id;
    if (e.time != 0.0 || !e.id.empty()) {
        j["time"] = e.time;
        const double unix_sec = (e.time > 1e12) ? (e.time / 1000.0) : e.time;
        j["date"] = (unix_sec > kAppleRefEpochOffset) ? (unix_sec - kAppleRefEpochOffset) : unix_sec;
    }
    if (!e.mode.empty()) {
        j["mode"] = e.mode;
        j["tab"] = e.mode;
    }
    if (!e.summary.empty()) j["summary"] = e.summary;
    merge_extra(j, e.extra_fields);
    return j;
}

MagicHistoryEntry magic_history_from_json(const nlohmann::json& j) {
    MagicHistoryEntry e;
    if (!j.is_object()) return e;
    e.id = j.value("id", "");
    if (j.contains("time") && j["time"].is_number()) {
        e.time = j["time"].get<double>();
    } else if (j.contains("date") && j["date"].is_number()) {
        const double d = j["date"].get<double>();
        // Editroom Swift JSONEncoder encodes Date as seconds since 2001-01-01 (~5e8..1.2e9).
        e.time = (d > 1e8 && d < 1.2e9) ? (d + kAppleRefEpochOffset) : d;
    }
    if (j.contains("prompt") && j["prompt"].is_string() && !j["prompt"].get<std::string>().empty()) {
        e.prompt = j["prompt"].get<std::string>();
    } else if (j.contains("text") && j["text"].is_string()) {
        e.prompt = j["text"].get<std::string>();
    }
    if (j.contains("mode") && j["mode"].is_string() && !j["mode"].get<std::string>().empty()) {
        e.mode = j["mode"].get<std::string>();
    } else if (j.contains("tab") && j["tab"].is_string()) {
        e.mode = j["tab"].get<std::string>();
    }
    e.summary = j.value("summary", "");
    e.extra_fields = extract_unknown(j, {"id", "time", "prompt", "mode", "summary", "text", "tab", "date"});
    return e;
}

uint32_t room_utf16_boundaries(const std::string& text, std::vector<bool>& out_boundary) {
    uint32_t units = 0;
    std::vector<uint64_t> interior_positions;
    for (size_t i = 0; i < text.size();) {
        const unsigned char lead = static_cast<unsigned char>(text[i]);
        uint32_t cp = lead;
        size_t width = 1;
        if ((lead & 0xE0u) == 0xC0u && i + 1 < text.size()) {
            cp = ((lead & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu); width = 2;
        } else if ((lead & 0xF0u) == 0xE0u && i + 2 < text.size()) {
            cp = ((lead & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(text[i + 2]) & 0x3Fu); width = 3;
        } else if ((lead & 0xF8u) == 0xF0u && i + 3 < text.size()) {
            cp = ((lead & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) | (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            width = 4;
        }
        if (cp > 0xFFFFu) interior_positions.push_back(units + 1);
        units += cp > 0xFFFFu ? 2u : 1u;
        i += width;
    }
    out_boundary.assign(static_cast<size_t>(units) + 1, true);
    for (const auto pos : interior_positions) {
        if (pos < out_boundary.size()) out_boundary[static_cast<size_t>(pos)] = false;
    }
    return units;
}

nlohmann::json captions_to_json(const CaptionTrack& cap) {
    nlohmann::json cj = {{"hidden", cap.hidden}, {"style", caption_style_to_json(cap.style)}};
    if (!cap.overrides.empty()) {
        nlohmann::json ovs = nlohmann::json::array();
        for (const auto& ov : cap.overrides) {
            nlohmann::json item = {{"time", ov.time}, {"text", ov.text}};
            if (ov.id.has_value()) item["id"] = *ov.id;
            if (ov.end.has_value()) item["end"] = *ov.end;
            if (ov.words.has_value() && !ov.words->empty()) {
                item["words"] = nlohmann::json::array();
                for (const auto& word : *ov.words) item["words"].push_back(caption_word_to_json(word));
            }
            if (ov.style.has_value()) item["style"] = caption_style_to_json(*ov.style);
            if (!ov.style_ranges.empty()) {
                item["styleRanges"] = nlohmann::json::array();
                for (const auto& r : ov.style_ranges) item["styleRanges"].push_back(caption_style_range_to_json(r));
            }
            merge_extra(item, ov.extra_fields);
            ovs.push_back(std::move(item));
        }
        cj["overrides"] = ovs;
    }
    merge_extra(cj, cap.extra_fields);
    return cj;
}

CaptionTrack captions_from_json(const nlohmann::json& cj) {
    CaptionTrack cap;
    cap.hidden = cj.value("hidden", false);
    if (cj.contains("style") && cj["style"].is_object()) {
        cap.style = caption_style_from_json(cj["style"]);
    }
    if (cj.contains("overrides") && cj["overrides"].is_array()) {
        for (const auto& ov : cj["overrides"]) {
            if (ov.is_object()) cap.overrides.push_back(caption_override_from_json(ov, 0.0));
        }
    }
    cap.extra_fields = extract_unknown(cj, {"hidden", "style", "overrides"});
    return cap;
}

nlohmann::json timeline_sequence_to_json(const TimelineSequence& seq) {
    nlohmann::json j = {
        {"id", seq.id},
        {"name", seq.name},
        {"width", seq.width},
        {"height", seq.height},
        {"fps", seq.fps},
        {"videoTracks", nlohmann::json::array()},
        {"audioTracks", nlohmann::json::array()},
        {"clips", nlohmann::json::array()}
    };
    for (const auto& t : seq.video_tracks) j["videoTracks"].push_back(track_to_json(t));
    for (const auto& t : seq.audio_tracks) j["audioTracks"].push_back(track_to_json(t));
    for (const auto& c : seq.clips)        j["clips"].push_back(clip_to_json(c));
    if (seq.hdr.has_value() && *seq.hdr)                               j["hdr"] = true;
    if (seq.frame_quantize.has_value() && !*seq.frame_quantize)        j["frameQuantize"] = false;
    if (seq.magnetic_timeline.has_value() && *seq.magnetic_timeline)   j["magneticTimeline"] = true;
    if (seq.linkage.has_value() && !*seq.linkage)                      j["linkage"] = false;
    if (seq.in_point.has_value())                                      j["inPoint"] = *seq.in_point;
    if (seq.out_point.has_value())                                     j["outPoint"] = *seq.out_point;
    if (seq.markers.has_value()) {
        j["markers"] = nlohmann::json::array();
        for (const auto& m : *seq.markers) j["markers"].push_back(marker_to_json(m));
    }
    if (seq.captions.has_value()) {
        j["captions"] = captions_to_json(*seq.captions);
    }
    merge_extra(j, seq.extra_fields);
    return j;
}

TimelineSequence timeline_sequence_from_json(const nlohmann::json& j) {
    TimelineSequence seq;
    seq.id = j.value("id", generate_uuid());
    seq.name = j.value("name", "Timeline");
    seq.width = j.value("width", 1920);
    seq.height = j.value("height", 1080);
    seq.fps = j.value("fps", 30.0);
    if (j.contains("hdr") && j["hdr"].is_boolean() && j["hdr"].get<bool>()) seq.hdr = true;
    if (j.contains("frameQuantize") && j["frameQuantize"].is_boolean()) {
        seq.frame_quantize = j["frameQuantize"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    } else if (j.contains("frame_quantize") && j["frame_quantize"].is_boolean()) {
        seq.frame_quantize = j["frame_quantize"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    }
    if (j.contains("magneticTimeline") && j["magneticTimeline"].is_boolean()) {
        seq.magnetic_timeline = j["magneticTimeline"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    } else if (j.contains("magnetic_timeline") && j["magnetic_timeline"].is_boolean()) {
        seq.magnetic_timeline = j["magnetic_timeline"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    }
    if (j.contains("linkage") && j["linkage"].is_boolean()) {
        seq.linkage = j["linkage"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    }
    if (j.contains("videoTracks") && j["videoTracks"].is_array()) {
        for (const auto& t : j["videoTracks"]) seq.video_tracks.push_back(track_from_json(t));
    }
    if (j.contains("audioTracks") && j["audioTracks"].is_array()) {
        for (const auto& t : j["audioTracks"]) seq.audio_tracks.push_back(track_from_json(t));
    }
    if (j.contains("clips") && j["clips"].is_array()) {
        for (const auto& c : j["clips"]) seq.clips.push_back(clip_from_json(c));
    }
    if (j.contains("inPoint") && j["inPoint"].is_number())   seq.in_point = j["inPoint"].get<double>();
    if (j.contains("outPoint") && j["outPoint"].is_number()) seq.out_point = j["outPoint"].get<double>();
    if (j.contains("markers") && j["markers"].is_array()) {
        std::vector<Marker> ms;
        for (const auto& m : j["markers"]) ms.push_back(marker_from_json(m));
        seq.markers = std::move(ms);
    }
    if (j.contains("captions") && j["captions"].is_object()) {
        seq.captions = captions_from_json(j["captions"]);
    }
    seq.extra_fields = extract_unknown(j, {
        "id", "name", "width", "height", "fps", "hdr",
        "frameQuantize", "frame_quantize", "magneticTimeline", "magnetic_timeline", "linkage",
        "videoTracks", "audioTracks", "clips", "inPoint", "outPoint", "markers", "captions"
    });
    return seq;
}

void sanitize_sequence_fields(
    int& width,
    int& height,
    double& fps,
    std::optional<bool>& hdr,
    std::optional<bool>& frame_quantize,
    std::optional<bool>& magnetic_timeline,
    std::optional<bool>& linkage,
    std::vector<Track>& video_tracks,
    std::vector<Track>& audio_tracks,
    std::vector<Clip>& clips
) {
    width = std::max(16, width);
    height = std::max(16, height);
    fps = (std::isfinite(fps) && fps > 0.0) ? std::clamp(fps, 1.0, 240.0) : 30.0;
    if (hdr.has_value() && !*hdr) hdr.reset();
    if (frame_quantize.has_value() && *frame_quantize) frame_quantize.reset();
    if (magnetic_timeline.has_value() && !*magnetic_timeline) magnetic_timeline.reset();
    if (linkage.has_value() && *linkage) linkage.reset();
    if (video_tracks.empty()) video_tracks.push_back(Track::make(TrackKind::Video));
    if (audio_tracks.empty()) audio_tracks.push_back(Track::make(TrackKind::Audio));
    for (auto& c : clips) {
        c.start = (std::isfinite(c.start) && c.start >= 0.0) ? c.start : 0.0;
        const double min_d = min_frame_duration(fps);
        c.duration = (std::isfinite(c.duration) && c.duration >= min_d) ? c.duration : min_d;
        c.source_start = (std::isfinite(c.source_start) && c.source_start >= 0.0) ? c.source_start : 0.0;
        c.speed = (std::isfinite(c.speed) && c.speed > 0.0) ? std::clamp(c.speed, 0.05, 100.0) : 1.0;
        if (c.ramp.has_value()) {
            c.ramp->start_speed = SpeedRamp::safe_speed(c.ramp->start_speed);
            c.ramp->end_speed = SpeedRamp::safe_speed(c.ramp->end_speed);
            if (c.ramp->curve_points.has_value()) {
                c.ramp->curve_points = c.ramp->sorted_curve_points();
            }
        }
        if (c.masks.has_value()) {
            for (auto& m : *c.masks) {
                if (m.id.empty()) m.id = generate_uuid();
                m.feather = std::max(0.0, m.feather);
                m.corners = std::max(0.0, m.corners);
                m.erode = std::clamp(m.erode, 0.0, 100.0);
                m.shadow = std::max(0.0, m.shadow);
            }
            if (c.masks->empty()) c.masks.reset();
        }
        if (c.transform.has_value()) {
            c.transform->fit(c.duration);
            bool has_active_mask = (c.mask.has_value() && c.mask->on);
            if (!has_active_mask && c.masks.has_value()) {
                for (const auto& m : *c.masks) {
                    if (m.enabled) { has_active_mask = true; break; }
                }
            }
            if (!has_active_mask && !c.flex_crop.has_value()) {
                c.transform->clamp_offsets();
            }
        }
        if (c.green_screen.has_value()) {
            auto& gs = *c.green_screen;
            if (gs.auto_pick.has_value() && !*gs.auto_pick) gs.auto_pick.reset();
            if (gs.spill.has_value()) {
                gs.spill = std::clamp(*gs.spill, 0.0, 100.0);
                if (std::abs(*gs.spill) <= 1e-6) gs.spill.reset();
            }
            if (gs.clip_black.has_value()) {
                gs.clip_black = std::clamp(*gs.clip_black, 0.0, 100.0);
                if (std::abs(*gs.clip_black) <= 1e-6) gs.clip_black.reset();
            }
            if (gs.clip_white.has_value()) {
                gs.clip_white = std::clamp(*gs.clip_white, 0.0, 100.0);
                if (std::abs(*gs.clip_white - 100.0) <= 1e-6) gs.clip_white.reset();
            }
            if (gs.shadows.has_value()) {
                gs.shadows = std::clamp(*gs.shadows, 0.0, 100.0);
                if (std::abs(*gs.shadows) <= 1e-6) gs.shadows.reset();
            }
            if (gs.restore.has_value()) {
                gs.restore = std::clamp(*gs.restore, 0.0, 100.0);
                if (std::abs(*gs.restore) <= 1e-6) gs.restore.reset();
            }
            if (gs.view_matte.has_value() && !*gs.view_matte) gs.view_matte.reset();
        }
        if (c.portrait_matte.has_value()) {
            auto& pm = *c.portrait_matte;
            if (pm.subject_type.has_value() && (pm.subject_type->empty() || *pm.subject_type == "person")) {
                pm.subject_type.reset();
            }
        }
        if (c.voice_isolation.has_value()) {
            auto& vi = *c.voice_isolation;
            if (vi.vocal_gain.has_value()) {
                vi.vocal_gain = std::isfinite(*vi.vocal_gain) ? std::clamp(*vi.vocal_gain, 0.0, 200.0) : 100.0;
            }
            if (vi.background_gain.has_value()) {
                vi.background_gain = std::isfinite(*vi.background_gain) ? std::clamp(*vi.background_gain, 0.0, 200.0) : 0.0;
            }
            if (vi.sep_mode.has_value() &&
                *vi.sep_mode != "vocals_only" &&
                *vi.sep_mode != "remove_vocals" &&
                *vi.sep_mode != "custom") {
                vi.sep_mode.reset();
            }
            if (vi.stem_engine.has_value()) {
                std::string se = *vi.stem_engine;
                for (char& ch : se) {
                    if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
                }
                if (VoiceIsolation::is_valid_stem_engine(se) && se != "auto") {
                    vi.stem_engine = se;
                } else {
                    vi.stem_engine.reset();
                }
            }
        }
        if (c.fx_stack.has_value()) {
            for (auto& fx : *c.fx_stack) {
                if (fx.id.empty()) fx.id = generate_uuid();
                fx.intensity = std::isfinite(fx.intensity) ? std::clamp(fx.intensity, 0.0, 1.0) : 0.5;
                for (auto pit = fx.params.begin(); pit != fx.params.end(); ) {
                    if (!std::isfinite(pit->second)) pit = fx.params.erase(pit);
                    else ++pit;
                }
            }
            c.fx_stack->erase(std::remove_if(c.fx_stack->begin(), c.fx_stack->end(), [](const ClipFxItem& fx) {
                return fx.kind.empty();
            }), c.fx_stack->end());
            if (c.fx_stack->empty()) c.fx_stack.reset();
        }
        if (c.stabilize.has_value()) {
            auto& st = *c.stabilize;
            st.smoothness = std::clamp(st.smoothness, 0.0, 1.0);
            st.max_zoom = std::clamp(st.max_zoom, 1.0, 2.0);
            if (st.method != "translation" && st.method != "similarity" && st.method != "affine") {
                st.method = "similarity";
            }
            if (st.cache_key.has_value() && st.cache_key->empty()) st.cache_key.reset();
            if (st.is_default()) c.stabilize.reset();
        }
        if (c.enhance.has_value()) {
            auto& en = *c.enhance;
            en.strength = std::clamp(en.strength, 0.0, 1.0);
            en.max_long_edge = std::clamp(en.max_long_edge, 640, 4096);
            en.max_short_edge = std::clamp(en.max_short_edge, 360, 2160);
            if (en.mode.empty()) en.mode = "auto";
            if (en.is_default()) c.enhance.reset();
        }
        if (c.voice_fx.has_value()) {
            auto& vfx = *c.voice_fx;
            if (!VoiceFxConfig::is_known_preset(vfx.preset)) vfx.preset = "none";
            vfx.intensity = std::clamp(vfx.intensity, 0.0, 2.0);
            vfx.pitch_semitones = std::clamp(vfx.pitch_semitones, -24.0, 24.0);
            if (vfx.is_default()) c.voice_fx.reset();
        }
        if (c.transition_in.has_value()) {
            auto& tr = *c.transition_in;
            tr.duration = std::isfinite(tr.duration) ? std::clamp(tr.duration, 0.04, 10.0) : 0.5;
            if (tr.package_id.has_value()) {
                if (!ClipFxItem::is_valid_package_token(*tr.package_id)) {
                    tr.package_id.reset();
                    tr.params.clear();
                } else {
                    for (auto pit = tr.params.begin(); pit != tr.params.end(); ) {
                        if (pit->first.empty() || !std::isfinite(pit->second)) pit = tr.params.erase(pit);
                        else ++pit;
                    }
                }
            } else if (!tr.params.empty()) {
                tr.params.clear();
            }
        }
        if (c.transition_clip.has_value()) {
            auto& tc = *c.transition_clip;
            tc.intensity = std::isfinite(tc.intensity) ? std::clamp(tc.intensity, 0.0, 2.0) : 1.0;
            if (tc.package_id.has_value()) {
                if (!ClipFxItem::is_valid_package_token(*tc.package_id)) {
                    tc.package_id.reset();
                    tc.params.clear();
                } else {
                    for (auto pit = tc.params.begin(); pit != tc.params.end(); ) {
                        if (pit->first.empty() || !std::isfinite(pit->second)) pit = tc.params.erase(pit);
                        else ++pit;
                    }
                }
            } else if (!tc.params.empty()) {
                tc.params.clear();
            }
        }
        if (c.interactive_matte.has_value()) {
            auto& im = *c.interactive_matte;
            for (auto& pt : im.points) {
                pt.x = std::isfinite(pt.x) ? std::clamp(pt.x, 0.0, 1.0) : 0.5;
                pt.y = std::isfinite(pt.y) ? std::clamp(pt.y, 0.0, 1.0) : 0.5;
            }
            std::vector<InteractiveMattePointTrack> clean_tracks;
            clean_tracks.reserve(im.point_tracks.size());
            for (auto& tr : im.point_tracks) {
                if (tr.keyframes.empty()) continue;
                for (auto& kf : tr.keyframes) {
                    kf.time = (std::isfinite(kf.time) && kf.time >= 0.0) ? kf.time : 0.0;
                    kf.x = std::isfinite(kf.x) ? std::clamp(kf.x, 0.0, 1.0) : 0.5;
                    kf.y = std::isfinite(kf.y) ? std::clamp(kf.y, 0.0, 1.0) : 0.5;
                }
                std::stable_sort(tr.keyframes.begin(), tr.keyframes.end(), [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) {
                    return a.time < b.time;
                });
                clean_tracks.push_back(std::move(tr));
            }
            im.point_tracks = std::move(clean_tracks);
            im.feather = std::isfinite(im.feather) ? std::clamp(im.feather, 0.0, 100.0) : 8.0;
            im.erode = std::isfinite(im.erode) ? std::clamp(im.erode, -50.0, 50.0) : 0.0;
            std::string eng = im.engine;
            for (char& ch : eng) {
                if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            }
            im.engine = InteractiveMatteConfig::is_valid_engine(eng) ? eng : "auto";
            if (!im.enabled && im.points.empty() && im.point_tracks.empty()) {
                c.interactive_matte.reset();
            }
        }
        if (c.kind == ClipKind::Text) {
            if (c.text.animation_duration.has_value()) {
                const double d = *c.text.animation_duration;
                c.text.animation_duration = std::isfinite(d) ? std::clamp(d, 0.15, 5.0) : 0.65;
            }
            if (c.text.background.has_value() && !c.text.background->on) {
                c.text.background.reset();
            }
            if (c.text.preset.has_value() && c.text.preset->empty()) {
                c.text.preset.reset();
            }
            if (c.text.writing_direction.has_value() &&
                *c.text.writing_direction != "ltr" && *c.text.writing_direction != "rtl") {
                c.text.writing_direction.reset();
            }
        }
        if (c.blend_mode.has_value() && *c.blend_mode == BlendMode::Normal) {
            c.blend_mode.reset();
        }
        if (c.studio_shot_id.has_value() && c.studio_shot_id->empty()) {
            c.studio_shot_id.reset();
        }
        if (c.studio_take_id.has_value() && c.studio_take_id->empty()) {
            c.studio_take_id.reset();
        }
        c.clamp_fades();
    }
}

TimelineSequence snapshot_active_sequence(const Project& p, const std::string& id, const std::string& name) {
    TimelineSequence seq;
    seq.id = id;
    seq.name = name;
    seq.width = p.width;
    seq.height = p.height;
    seq.fps = p.fps;
    seq.hdr = (p.hdr.has_value() && *p.hdr) ? std::optional<bool>(true) : std::nullopt;
    seq.frame_quantize = p.frame_quantize;
    seq.magnetic_timeline = p.magnetic_timeline;
    seq.linkage = p.linkage;
    seq.video_tracks = p.video_tracks;
    seq.audio_tracks = p.audio_tracks;
    seq.clips = p.clips;
    seq.markers = p.markers;
    seq.in_point = p.in_point;
    seq.out_point = p.out_point;
    seq.captions = p.captions;
    return seq;
}

} // namespace

void Project::sync_active_to_timelines() {
    if (!timelines.has_value()) {
        active_timeline_id.reset();
        return;
    }
    if (timelines->size() < 2) {
        timelines.reset();
        active_timeline_id.reset();
        return;
    }
    size_t active_idx = 0;
    if (active_timeline_id.has_value()) {
        for (size_t i = 0; i < timelines->size(); ++i) {
            if ((*timelines)[i].id == *active_timeline_id) {
                active_idx = i;
                break;
            }
        }
    }
    auto& dst = (*timelines)[active_idx];
    if (dst.id.empty()) dst.id = generate_uuid();
    if (dst.name.empty()) dst.name = "Timeline " + std::to_string(active_idx + 1);
    active_timeline_id = dst.id;
    const nlohmann::json preserved_extra = dst.extra_fields;
    dst = snapshot_active_sequence(*this, dst.id, dst.name);
    dst.extra_fields = preserved_extra;
}

void Project::apply_timeline_to_active(const TimelineSequence& seq) {
    width = seq.width;
    height = seq.height;
    fps = seq.fps;
    hdr = (seq.hdr.has_value() && *seq.hdr) ? std::optional<bool>(true) : std::nullopt;
    frame_quantize = seq.frame_quantize;
    magnetic_timeline = seq.magnetic_timeline;
    linkage = seq.linkage;
    video_tracks = seq.video_tracks;
    audio_tracks = seq.audio_tracks;
    clips = seq.clips;
    markers = seq.markers;
    in_point = seq.in_point;
    out_point = seq.out_point;
    captions = seq.captions;
    active_timeline_id = seq.id;
    sanitize();
}

std::string Project::create_timeline(
    const std::string& name,
    std::optional<int> req_w,
    std::optional<int> req_h,
    std::optional<double> req_fps,
    bool duplicate_active,
    bool switch_to
) {
    if (!timelines.has_value() || timelines->empty()) {
        const std::string first_id = (active_timeline_id.has_value() && !active_timeline_id->empty())
            ? *active_timeline_id
            : generate_uuid();
        timelines = std::vector<TimelineSequence>{snapshot_active_sequence(*this, first_id, "Timeline 1")};
        active_timeline_id = first_id;
    } else {
        sync_active_to_timelines();
    }

    TimelineSequence nt;
    nt.id = generate_uuid();
    nt.name = name.empty() ? ("Timeline " + std::to_string(timelines->size() + 1)) : name;
    if (duplicate_active) {
        nt = snapshot_active_sequence(*this, nt.id, nt.name);
        std::unordered_map<std::string, std::string> track_remap;
        for (auto& vt : nt.video_tracks) {
            const std::string old_id = vt.id;
            vt.id = generate_uuid();
            track_remap[old_id] = vt.id;
        }
        for (auto& at : nt.audio_tracks) {
            const std::string old_id = at.id;
            at.id = generate_uuid();
            track_remap[old_id] = at.id;
        }
        for (auto& at : nt.audio_tracks) {
            if (at.duck_under.has_value()) {
                auto it = track_remap.find(*at.duck_under);
                if (it != track_remap.end()) at.duck_under = it->second;
            }
        }
        std::unordered_map<std::string, std::string> link_remap;
        for (auto& c : nt.clips) {
            c.id = generate_uuid();
            if (auto it = track_remap.find(c.track_id); it != track_remap.end()) {
                c.track_id = it->second;
            }
            if (c.link_id.has_value() && !c.link_id->empty()) {
                auto& nl = link_remap[*c.link_id];
                if (nl.empty()) nl = generate_uuid();
                c.link_id = nl;
            }
            if (c.transition_clip.has_value() && c.transition_clip->target_track_id.has_value()) {
                auto it = track_remap.find(*c.transition_clip->target_track_id);
                if (it != track_remap.end()) c.transition_clip->target_track_id = it->second;
            }
        }
        if (nt.markers.has_value()) {
            for (auto& m : *nt.markers) m.id = generate_uuid();
        }
    } else {
        nt.width = width;
        nt.height = height;
        nt.fps = fps;
        nt.hdr = hdr;
        nt.frame_quantize = frame_quantize;
        nt.magnetic_timeline = magnetic_timeline;
        nt.linkage = linkage;
        nt.video_tracks = {Track::make(TrackKind::Video), Track::make(TrackKind::Video)};
        nt.audio_tracks = {Track::make(TrackKind::Audio), Track::make(TrackKind::Audio)};
    }

    if (req_w.has_value()) nt.width = std::clamp(*req_w, 16, 8192);
    if (req_h.has_value()) nt.height = std::clamp(*req_h, 16, 8192);
    if (req_fps.has_value() && std::isfinite(*req_fps) && *req_fps > 0.0) {
        nt.fps = std::clamp(*req_fps, 1.0, 240.0);
    }
    sanitize_sequence_fields(
        nt.width, nt.height, nt.fps, nt.hdr,
        nt.frame_quantize, nt.magnetic_timeline, nt.linkage,
        nt.video_tracks, nt.audio_tracks, nt.clips
    );

    const std::string created_id = nt.id;
    timelines->push_back(nt);
    if (switch_to) {
        apply_timeline_to_active(nt);
    } else {
        sanitize();
    }
    return created_id;
}

bool Project::switch_timeline(const std::string& timeline_id) {
    if (!timelines.has_value() || timelines->empty()) return false;
    sync_active_to_timelines();
    for (const auto& seq : *timelines) {
        if (seq.id == timeline_id) {
            apply_timeline_to_active(seq);
            return true;
        }
    }
    return false;
}

bool Project::rename_timeline(const std::string& timeline_id, const std::string& new_name) {
    if (new_name.empty()) return false;
    if (!timelines.has_value() || timelines->empty()) return false;
    sync_active_to_timelines();
    for (auto& seq : *timelines) {
        if (seq.id == timeline_id) {
            seq.name = new_name;
            return true;
        }
    }
    return false;
}

bool Project::delete_timeline(const std::string& timeline_id, std::string* out_error) {
    if (!timelines.has_value() || timelines->size() <= 1) {
        if (out_error) *out_error = "Cannot delete the only remaining timeline.";
        return false;
    }
    sync_active_to_timelines();
    size_t rm_idx = timelines->size();
    for (size_t i = 0; i < timelines->size(); ++i) {
        if ((*timelines)[i].id == timeline_id) {
            rm_idx = i;
            break;
        }
    }
    if (rm_idx >= timelines->size()) {
        if (out_error) *out_error = "Timeline not found: " + timeline_id;
        return false;
    }
    const bool deleting_active = (active_timeline_id.has_value() && *active_timeline_id == timeline_id);
    timelines->erase(timelines->begin() + static_cast<ptrdiff_t>(rm_idx));
    if (deleting_active) {
        apply_timeline_to_active((*timelines)[0]);
    } else if (timelines->size() < 2) {
        timelines.reset();
        active_timeline_id.reset();
    }
    return true;
}

void Project::sanitize() {
    if (proxy_enabled.has_value() && !*proxy_enabled) proxy_enabled.reset();
    if (studio_project_path.has_value() && studio_project_path->empty()) studio_project_path.reset();
    for (auto& a : assets) {
        if (a.proxy_path.has_value() && a.proxy_path->empty()) a.proxy_path.reset();
    }
    sanitize_sequence_fields(
        width, height, fps, hdr,
        frame_quantize, magnetic_timeline, linkage,
        video_tracks, audio_tracks, clips
    );
    if (timelines.has_value()) {
        if (timelines->size() < 2) {
            timelines.reset();
            active_timeline_id.reset();
        } else {
            for (auto& seq : *timelines) {
                if (seq.id.empty()) seq.id = generate_uuid();
                sanitize_sequence_fields(
                    seq.width, seq.height, seq.fps, seq.hdr,
                    seq.frame_quantize, seq.magnetic_timeline, seq.linkage,
                    seq.video_tracks, seq.audio_tracks, seq.clips
                );
            }
            sync_active_to_timelines();
        }
    } else {
        active_timeline_id.reset();
    }
}

void Project::stamp_relative_paths(const std::string& project_dir) {
    std::error_code ec;
    const fs::path base = fs::weakly_canonical(utf8_to_path(project_dir), ec);
    if (ec) return;
    for (auto& a : assets) {
        if (a.path.empty()) continue;
        const fs::path target = fs::weakly_canonical(utf8_to_path(a.path), ec);
        if (ec) continue;
        const fs::path rel = fs::relative(target, base, ec);
        if (!ec && !rel.empty()) {
            a.relative_path = path_to_generic_utf8(rel);
        }
    }
}

int Project::resolve_moved_media(const std::string& project_dir) {
    int found = 0;
    std::error_code ec;
    const fs::path base = utf8_to_path(project_dir);
    for (auto& a : assets) {
        if (!a.path.empty() && fs::exists(utf8_to_path(a.path), ec)) continue;
        if (!a.relative_path.has_value()) continue;
        const fs::path candidate = fs::weakly_canonical(base / utf8_to_path(*a.relative_path), ec);
        if (!ec && fs::exists(candidate, ec)) {
            a.path = path_to_generic_utf8(candidate);
            ++found;
        }
    }
    return found;
}

nlohmann::json caption_style_to_json(const CaptionStyle& style) {
    const double out_width = style.outline ? std::clamp(style.outline_width.value_or(5.0), 0.0, 40.0) : 0.0;
    nlohmann::json st = {
        {"size", style.size},
        {"y", style.y},
        {"highlight", style.highlight},
        {"outline", style.outline},
        {"outlineWidth", out_width}
    };
    if (style.text_color.has_value())      st["textColor"] = rgba_to_json(*style.text_color);
    if (style.highlight_color.has_value()) st["highlightColor"] = rgba_to_json(*style.highlight_color);
    if (style.outline_color.has_value())   st["outlineColor"] = rgba_to_json(*style.outline_color);
    if (style.preset.has_value() && !style.preset->empty() && *style.preset != "default") {
        st["preset"] = *style.preset;
    }
    if (style.motion.has_value() && !style.motion->empty() && *style.motion != "none") {
        st["motion"] = *style.motion;
    }
    if (style.anchor.has_value() && !style.anchor->empty()) {
        st["anchor"] = *style.anchor;
    }
    if (style.pill_bg.has_value() && *style.pill_bg) {
        st["pillBg"] = true;
    }
    if (style.pill_color.has_value()) {
        st["pillColor"] = rgba_to_json(*style.pill_color);
    }
    if (style.pill_radius.has_value()) {
        st["pillRadius"] = *style.pill_radius;
    }
    if (style.bilingual_enabled.has_value() && *style.bilingual_enabled) {
        st["bilingualEnabled"] = true;
    }
    if (style.bilingual_lines.has_value() && !style.bilingual_lines->empty()) {
        st["bilingualLines"] = *style.bilingual_lines;
    }
    if (style.translation_fingerprint.has_value() && !style.translation_fingerprint->empty()) {
        st["translationFingerprint"] = *style.translation_fingerprint;
    }
    if (style.max_chars_per_line.has_value() && *style.max_chars_per_line > 0) {
        st["maxCharsPerLine"] = *style.max_chars_per_line;
    }
    if (style.font_name.has_value() && !style.font_name->empty()) {
        st["fontName"] = *style.font_name;
    }
    if (style.font_weight.has_value()) {
        st["fontWeight"] = std::clamp(*style.font_weight, 100, 900);
    }
    if (style.letter_spacing.has_value()) {
        st["letterSpacing"] = std::clamp(*style.letter_spacing, -30.0, 160.0);
    }
    if (style.shadow.has_value()) {
        st["shadow"] = {
            {"on", style.shadow->on},
            {"color", rgba_to_json(style.shadow->color)},
            {"opacity", style.shadow->opacity},
            {"blur", style.shadow->blur},
            {"distance", style.shadow->distance}
        };
    }
    if (style.bilingual_scale.has_value()) st["bilingualScale"] = std::clamp(*style.bilingual_scale, 0.45, 0.90);
    serialize_caption_style_v31_extensions(style, st);
    merge_extra(st, style.extra_fields);
    return st;
}

CaptionOverride caption_override_from_json(const nlohmann::json& ov, double fallback_time) {
    CaptionOverride parsed;
    parsed.time = fallback_time;
    if (ov.is_object()) {
        if (ov.contains("time") && ov["time"].is_number()) parsed.time = ov["time"].get<double>();
        else if (ov.contains("at") && ov["at"].is_number()) parsed.time = ov["at"].get<double>();
        else if (ov.contains("start") && ov["start"].is_number()) parsed.time = ov["start"].get<double>();
        if (ov.contains("text") && ov["text"].is_string()) parsed.text = ov["text"].get<std::string>();
        if (ov.contains("id") && ov["id"].is_string()) parsed.id = ov["id"].get<std::string>();
        if (ov.contains("end") && ov["end"].is_number()) parsed.end = ov["end"].get<double>();
        if (ov.contains("words") && ov["words"].is_array()) {
            parsed.words = std::vector<CaptionWord>{};
            for (const auto& word : ov["words"]) parsed.words->push_back(caption_word_from_json(word));
        }
        if (ov.contains("style") && ov["style"].is_object()) {
            parsed.style = caption_style_from_json(ov["style"]);
        }
        const nlohmann::json* ranges_j = nullptr;
        if (ov.contains("styleRanges") && ov["styleRanges"].is_array()) ranges_j = &ov["styleRanges"];
        else if (ov.contains("style_ranges") && ov["style_ranges"].is_array()) ranges_j = &ov["style_ranges"];
        if (ranges_j) {
            std::vector<bool> boundary;
            const uint32_t total_units = room_utf16_boundaries(parsed.text, boundary);
            for (const auto& item : *ranges_j) {
                try {
                    CaptionStyleRange r = caption_style_range_from_json(item);
                    if (r.end <= total_units && r.end < boundary.size() && boundary[r.start] && boundary[r.end]) {
                        parsed.style_ranges.push_back(std::move(r));
                    }
                } catch (const std::exception&) {
                }
            }
        }
        parsed.extra_fields = extract_unknown(ov, {
            "time", "at", "start", "text", "id", "end", "words", "style", "styleRanges", "style_ranges", "extra_fields"
        });
        if (ov.contains("extra_fields") && ov["extra_fields"].is_object()) {
            for (auto it = ov["extra_fields"].begin(); it != ov["extra_fields"].end(); ++it) {
                parsed.extra_fields[it.key()] = it.value();
            }
        }
    }
    return parsed;
}

nlohmann::json caption_override_to_json(const CaptionOverride& ov) {
    auto r3 = [](double v) { return std::round(v * 1000.0) / 1000.0; };
    nlohmann::json item = {{"at", r3(ov.time)}, {"text", ov.text}};
    if (ov.id.has_value()) item["id"] = *ov.id;
    if (ov.end.has_value()) item["end"] = r3(*ov.end);
    if (ov.words.has_value() && !ov.words->empty()) {
        item["words"] = nlohmann::json::array();
        for (const auto& word : *ov.words) item["words"].push_back(caption_word_to_json(word));
    }
    if (ov.style.has_value()) item["style"] = caption_style_to_json(*ov.style);
    if (!ov.style_ranges.empty()) {
        item["styleRanges"] = nlohmann::json::array();
        for (const auto& r : ov.style_ranges) item["styleRanges"].push_back(caption_style_range_to_json(r));
    }
    if (ov.extra_fields.is_object()) {
        for (auto it = ov.extra_fields.begin(); it != ov.extra_fields.end(); ++it) {
            if (!item.contains(it.key())) item[it.key()] = it.value();
        }
    }
    return item;
}

nlohmann::json caption_overrides_to_json(const std::vector<CaptionOverride>& overrides) {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& ov : overrides) arr.push_back(caption_override_to_json(ov));
    return arr;
}

CaptionStyle caption_style_from_json(const nlohmann::json& st) {
    CaptionStyle s;
    if (!st.is_object()) return s;
    s.size = st.value("size", 64.0);
    s.y = st.value("y", 0.78);
    s.highlight = st.value("highlight", true);
    if (st.contains("textColor") && st["textColor"].is_object()) {
        s.text_color = rgba_from_json(st["textColor"], RGBA::white());
    } else if (st.contains("text_color") && st["text_color"].is_object()) {
        s.text_color = rgba_from_json(st["text_color"], RGBA::white());
    }
    if (st.contains("highlightColor") && st["highlightColor"].is_object()) {
        s.highlight_color = rgba_from_json(st["highlightColor"], RGBA{1.0, 0.86, 0.18, 1.0});
    } else if (st.contains("highlight_color") && st["highlight_color"].is_object()) {
        s.highlight_color = rgba_from_json(st["highlight_color"], RGBA{1.0, 0.86, 0.18, 1.0});
    }
    if (st.contains("outlineWidth") && st["outlineWidth"].is_number()) {
        s.outline_width = std::clamp(st["outlineWidth"].get<double>(), 0.0, 40.0);
    } else if (st.contains("outline_width") && st["outline_width"].is_number()) {
        s.outline_width = std::clamp(st["outline_width"].get<double>(), 0.0, 40.0);
    }
    if (st.contains("outline")) {
        if (st["outline"].is_boolean()) {
            s.outline = st["outline"].get<bool>();
            if (!s.outline) {
                s.outline_width = 0.0;
            } else if (!s.outline_width.has_value() || *s.outline_width <= 0.0) {
                s.outline_width = 5.0;
            }
        } else if (st["outline"].is_number()) {
            const double w = std::clamp(st["outline"].get<double>(), 0.0, 40.0);
            s.outline = (w > 0.05);
            s.outline_width = w;
        }
    } else if (s.outline_width.has_value()) {
        s.outline = (*s.outline_width > 0.05);
    }
    if (st.contains("outlineColor") && st["outlineColor"].is_object()) {
        s.outline_color = rgba_from_json(st["outlineColor"], RGBA::black());
    } else if (st.contains("outline_color") && st["outline_color"].is_object()) {
        s.outline_color = rgba_from_json(st["outline_color"], RGBA::black());
    }
    if (st.contains("preset") && st["preset"].is_string() && !st["preset"].get<std::string>().empty()) {
        s.preset = st["preset"].get<std::string>();
    }
    if (st.contains("motion") && st["motion"].is_string() && !st["motion"].get<std::string>().empty()) {
        s.motion = st["motion"].get<std::string>();
    }
    if (st.contains("anchor") && st["anchor"].is_string() && !st["anchor"].get<std::string>().empty()) {
        s.anchor = st["anchor"].get<std::string>();
    }
    if (st.contains("pillBg") && st["pillBg"].is_boolean()) {
        s.pill_bg = st["pillBg"].get<bool>();
    } else if (st.contains("pill_bg") && st["pill_bg"].is_boolean()) {
        s.pill_bg = st["pill_bg"].get<bool>();
    }
    if (st.contains("pillColor") && st["pillColor"].is_object()) {
        s.pill_color = rgba_from_json(st["pillColor"], RGBA{0.0, 0.0, 0.0, 0.72});
    } else if (st.contains("pill_color") && st["pill_color"].is_object()) {
        s.pill_color = rgba_from_json(st["pill_color"], RGBA{0.0, 0.0, 0.0, 0.72});
    }
    if (st.contains("pillRadius") && st["pillRadius"].is_number()) {
        s.pill_radius = std::clamp(st["pillRadius"].get<double>(), 0.0, 64.0);
    } else if (st.contains("pill_radius") && st["pill_radius"].is_number()) {
        s.pill_radius = std::clamp(st["pill_radius"].get<double>(), 0.0, 64.0);
    }
    if (st.contains("bilingualEnabled") && st["bilingualEnabled"].is_boolean()) {
        s.bilingual_enabled = st["bilingualEnabled"].get<bool>();
    } else if (st.contains("bilingual_enabled") && st["bilingual_enabled"].is_boolean()) {
        s.bilingual_enabled = st["bilingual_enabled"].get<bool>();
    }
    const char* bl_k = st.contains("bilingualLines") ? "bilingualLines" : (st.contains("bilingual_lines") ? "bilingual_lines" : nullptr);
    if (bl_k && st[bl_k].is_object()) {
        std::map<std::string, std::string> bl;
        for (auto it = st[bl_k].begin(); it != st[bl_k].end(); ++it) {
            if (it.value().is_string()) bl[it.key()] = it.value().get<std::string>();
        }
        if (!bl.empty()) s.bilingual_lines = std::move(bl);
    }
    if (st.contains("translationFingerprint") && st["translationFingerprint"].is_string() && !st["translationFingerprint"].get<std::string>().empty()) {
        s.translation_fingerprint = st["translationFingerprint"].get<std::string>();
    } else if (st.contains("translation_fingerprint") && st["translation_fingerprint"].is_string() && !st["translation_fingerprint"].get<std::string>().empty()) {
        s.translation_fingerprint = st["translation_fingerprint"].get<std::string>();
    }
    if (st.contains("maxCharsPerLine") && st["maxCharsPerLine"].is_number_integer()) {
        const int mc = st["maxCharsPerLine"].get<int>();
        if (mc > 0) s.max_chars_per_line = std::clamp(mc, 12, 80);
    } else if (st.contains("max_chars_per_line") && st["max_chars_per_line"].is_number_integer()) {
        const int mc = st["max_chars_per_line"].get<int>();
        if (mc > 0) s.max_chars_per_line = std::clamp(mc, 12, 80);
    }
    if (st.contains("fontName") && st["fontName"].is_string() && !st["fontName"].get<std::string>().empty()) {
        s.font_name = st["fontName"].get<std::string>();
    } else if (st.contains("font_name") && st["font_name"].is_string() && !st["font_name"].get<std::string>().empty()) {
        s.font_name = st["font_name"].get<std::string>();
    }
    if (st.contains("fontWeight") && st["fontWeight"].is_number()) {
        const double fw = st["fontWeight"].get<double>();
        if (std::isfinite(fw)) s.font_weight = static_cast<int>(std::lround(std::clamp(fw, 100.0, 900.0)));
    } else if (st.contains("font_weight") && st["font_weight"].is_number()) {
        const double fw = st["font_weight"].get<double>();
        if (std::isfinite(fw)) s.font_weight = static_cast<int>(std::lround(std::clamp(fw, 100.0, 900.0)));
    }
    if (st.contains("letterSpacing") && st["letterSpacing"].is_number()) {
        const double ls = st["letterSpacing"].get<double>();
        if (std::isfinite(ls)) s.letter_spacing = std::clamp(ls, -30.0, 160.0);
    } else if (st.contains("letter_spacing") && st["letter_spacing"].is_number()) {
        const double ls = st["letter_spacing"].get<double>();
        if (std::isfinite(ls)) s.letter_spacing = std::clamp(ls, -30.0, 160.0);
    }
    if (st.contains("shadow") && st["shadow"].is_object()) {
        const auto& sh = st["shadow"];
        s.shadow = TextShadow{
            sh.value("on", true),
            rgba_from_json(sh.value("color", nlohmann::json::object()), RGBA::black()),
            std::clamp(sh.value("opacity", 0.50), 0.0, 1.0),
            std::clamp(sh.value("blur", 10.0), 0.0, 60.0),
            std::clamp(sh.value("distance", 3.0), 0.0, 60.0)
        };
    }
    if (st.contains("bilingualScale") && st["bilingualScale"].is_number()) {
        const double bs = st["bilingualScale"].get<double>();
        if (std::isfinite(bs)) s.bilingual_scale = std::clamp(bs, 0.45, 0.90);
    } else if (st.contains("bilingual_scale") && st["bilingual_scale"].is_number()) {
        const double bs = st["bilingual_scale"].get<double>();
        if (std::isfinite(bs)) s.bilingual_scale = std::clamp(bs, 0.45, 0.90);
    }
    deserialize_caption_style_v31_extensions(st, s);
    s.extra_fields = extract_unknown(st, {
        "size", "y", "highlight", "textColor", "text_color", "highlightColor", "highlight_color", "outline", "outlineWidth", "outline_width",
        "outlineColor", "outline_color", "preset", "motion", "anchor", "pillBg", "pill_bg", "pillColor", "pill_color", "pillRadius", "pill_radius",
        "bilingualEnabled", "bilingual_enabled", "bilingualLines", "bilingual_lines", "translationFingerprint", "translation_fingerprint",
        "maxCharsPerLine", "max_chars_per_line", "fontName", "font_name", "fontWeight", "font_weight", "letterSpacing", "letter_spacing",
        "shadow", "bilingualScale", "bilingual_scale", "bilingualStyle", "bilingual_style", "assPath", "ass_path", "marginV", "margin_v",
        "fadeInMs", "fade_in_ms", "fadeOutMs", "fade_out_ms"
    });
    return s;
}

namespace {

bool caption_range_hex_color(const std::string& raw, RGBA& out) {
    std::string text = raw;
    if (!text.empty() && text.front() == '#') text.erase(text.begin());
    if (text.size() != 6 && text.size() != 8) return false;
    for (const char ch : text) if (!std::isxdigit(static_cast<unsigned char>(ch))) return false;
    const auto number = static_cast<unsigned int>(std::stoul(text, nullptr, 16));
    const bool alpha = text.size() == 8;
    out = RGBA{
        static_cast<double>((number >> (alpha ? 24 : 16)) & 0xFF) / 255.0,
        static_cast<double>((number >> (alpha ? 16 : 8)) & 0xFF) / 255.0,
        static_cast<double>((number >> (alpha ? 8 : 0)) & 0xFF) / 255.0,
        alpha ? static_cast<double>(number & 0xFF) / 255.0 : 1.0
    };
    return true;
}

} // namespace

nlohmann::json caption_style_range_to_json(const CaptionStyleRange& range) {
    nlohmann::json item = {{"start", range.start}, {"end", range.end}};
    if (range.color.has_value()) item["color"] = rgba_to_json(*range.color);
    if (range.font_weight.has_value()) item["fontWeight"] = *range.font_weight;
    if (range.font_scale.has_value()) item["fontScale"] = *range.font_scale;
    if (range.font_name.has_value() && !range.font_name->empty()) item["fontName"] = *range.font_name;
    return item;
}

CaptionStyleRange caption_style_range_from_json(const nlohmann::json& j) {
    if (!j.is_object()) throw std::invalid_argument("Caption style range must be an object.");
    if (!j.contains("start") || !j.at("start").is_number() ||
        !j.contains("end") || !j.at("end").is_number()) {
        throw std::invalid_argument("Caption style range requires numeric start and end.");
    }
    const double s = j.at("start").get<double>();
    const double e = j.at("end").get<double>();
    if (!std::isfinite(s) || !std::isfinite(e) || std::floor(s) != s || std::floor(e) != e ||
        s < 0.0 || e <= s || e > 4294967295.0) {
        throw std::invalid_argument("Caption style range requires integer 0 <= start < end.");
    }
    CaptionStyleRange r;
    r.start = static_cast<uint32_t>(s);
    r.end = static_cast<uint32_t>(e);
    if (j.contains("color") && !j.at("color").is_null()) {
        const auto& color_j = j.at("color");
        if (color_j.is_object()) r.color = rgba_from_json(color_j, RGBA::white());
        else if (color_j.is_string()) {
            RGBA parsed_color{};
            if (!caption_range_hex_color(color_j.get<std::string>(), parsed_color)) {
                throw std::invalid_argument("Caption style range color string must be #RRGGBB or #RRGGBBAA.");
            }
            r.color = parsed_color;
        }
    }
    const char* fw_key = j.contains("fontWeight") ? "fontWeight" : (j.contains("font_weight") ? "font_weight" : nullptr);
    if (fw_key && j.at(fw_key).is_number()) {
        const double w = j.at(fw_key).get<double>();
        if (std::isfinite(w)) r.font_weight = static_cast<int>(std::lround(std::clamp(w, 100.0, 900.0)));
    }
    const char* fs_key = j.contains("fontScale") ? "fontScale" : (j.contains("font_scale") ? "font_scale" : nullptr);
    if (fs_key && j.at(fs_key).is_number()) {
        const double sc = j.at(fs_key).get<double>();
        if (std::isfinite(sc) && sc > 0.0) r.font_scale = std::clamp(sc, 0.25, 4.0);
    }
    const char* fn_key = j.contains("fontName") ? "fontName" : (j.contains("font_name") ? "font_name" : nullptr);
    if (fn_key && j.at(fn_key).is_string() && !j.at(fn_key).get<std::string>().empty()) {
        r.font_name = j.at(fn_key).get<std::string>();
    }
    return r;
}

nlohmann::json caption_word_to_json(const CaptionWord& word) {
    nlohmann::json item = {{"start", word.start}, {"end", word.end}, {"text", word.text}};
    if (word.color.has_value()) item["color"] = caption_word_color_hex(*word.color);
    if (word.font_weight.has_value()) item["fontWeight"] = *word.font_weight;
    if (word.font_scale.has_value()) item["fontScale"] = *word.font_scale;
    return item;
}

CaptionWord caption_word_from_json(const nlohmann::json& j) {
    if (!j.is_object()) throw std::invalid_argument("Caption word must be an object.");
    CaptionWord word;
    word.start = j.value("start", 0.0);
    word.end = j.value("end", 0.0);
    word.text = j.value("text", "");
    if (!std::isfinite(word.start) || !std::isfinite(word.end) || word.start < 0.0 || word.end <= word.start || word.text.empty()) {
        throw std::invalid_argument("Caption word requires non-empty text and finite 0 <= start < end.");
    }
    if (j.contains("color") && !j.at("color").is_null()) word.color = caption_word_color_from_json(j.at("color"));
    if (j.contains("fontWeight") && j.at("fontWeight").is_number_integer()) {
        const int weight = j.at("fontWeight").get<int>();
        if (weight < 100 || weight > 900) throw std::invalid_argument("Caption word fontWeight must be 100..900.");
        word.font_weight = weight;
    }
    if (j.contains("fontScale") && j.at("fontScale").is_number()) {
        const double scale = j.at("fontScale").get<double>();
        if (!std::isfinite(scale) || scale < 0.5 || scale > 2.0) {
            throw std::invalid_argument("Caption word fontScale must be 0.5..2.0.");
        }
        word.font_scale = scale;
    }
    return word;
}

nlohmann::json to_json_doc(const SavedDocument& doc) {
    nlohmann::json pj = {
        {"width", doc.project.width},
        {"height", doc.project.height},
        {"fps", doc.project.fps},
        {"settingsLocked", doc.project.settings_locked},
        {"videoTracks", nlohmann::json::array()},
        {"audioTracks", nlohmann::json::array()},
        {"clips", nlohmann::json::array()},
        {"assets", nlohmann::json::array()}
    };
    for (const auto& t : doc.project.video_tracks) pj["videoTracks"].push_back(track_to_json(t));
    for (const auto& t : doc.project.audio_tracks) pj["audioTracks"].push_back(track_to_json(t));
    for (const auto& c : doc.project.clips)        pj["clips"].push_back(clip_to_json(c));
    for (const auto& a : doc.project.assets)       pj["assets"].push_back(asset_to_json(a));

    if (doc.project.hdr.has_value())         pj["hdr"] = *doc.project.hdr;
    if (doc.project.export_name.has_value()) pj["exportName"] = *doc.project.export_name;
    if (doc.project.export_dir.has_value())  pj["exportDir"] = *doc.project.export_dir;
    if (doc.project.in_point.has_value())    pj["inPoint"] = *doc.project.in_point;
    if (doc.project.out_point.has_value())   pj["outPoint"] = *doc.project.out_point;
    if (doc.project.markers.has_value()) {
        pj["markers"] = nlohmann::json::array();
        for (const auto& m : *doc.project.markers) pj["markers"].push_back(marker_to_json(m));
    }
    if (doc.project.captions.has_value()) {
        pj["captions"] = captions_to_json(*doc.project.captions);
    }
    if (doc.project.folders.has_value()) {
        pj["folders"] = nlohmann::json::array();
        for (const auto& f : *doc.project.folders) pj["folders"].push_back(folder_to_json(f));
    }
    if (doc.project.hidden_media.has_value()) {
        pj["hiddenMedia"] = *doc.project.hidden_media;
    }
    if (doc.project.caption_fixes.has_value() || doc.project.asset_caption_fixes.has_value()) {
        nlohmann::json cf = nlohmann::json::object();
        if (doc.project.caption_fixes.has_value()) {
            for (const auto& [k, v] : *doc.project.caption_fixes) cf[k] = v;
        }
        if (doc.project.asset_caption_fixes.has_value()) {
            for (const auto& [aid, fixes] : *doc.project.asset_caption_fixes) {
                nlohmann::json arr = nlohmann::json::array();
                for (const auto& fx : fixes) {
                    nlohmann::json fj = {{"start", fx.start}, {"text", fx.text}};
                    if (fx.merged.has_value()) fj["merged"] = *fx.merged;
                    arr.push_back(std::move(fj));
                }
                cf[aid] = std::move(arr);
            }
        }
        pj["captionFixes"] = std::move(cf);
    }
    if (doc.project.magic_history.has_value()) {
        pj["magicHistory"] = nlohmann::json::array();
        for (const auto& mh : *doc.project.magic_history) pj["magicHistory"].push_back(magic_history_to_json(mh));
    }
    if (doc.project.multicam_groups.has_value() && !doc.project.multicam_groups->empty()) {
        nlohmann::json mg_arr = nlohmann::json::array();
        for (const auto& g : *doc.project.multicam_groups) {
            nlohmann::json a_arr = nlohmann::json::array();
            for (const auto& a : g.angles) {
                nlohmann::json aj = {
                    {"angleIndex", a.angle_index},
                    {"assetId", a.asset_id},
                    {"name", a.name},
                    {"offsetSec", a.offset_sec},
                    {"confidence", a.confidence}
                };
                if (a.muted) aj["muted"] = true;
                a_arr.push_back(std::move(aj));
            }
            nlohmann::json gj = {
                {"id", g.id},
                {"name", g.name},
                {"syncMethod", g.sync_method},
                {"angles", std::move(a_arr)}
            };
            merge_extra(gj, g.extra_fields);
            mg_arr.push_back(std::move(gj));
        }
        pj["multicamGroups"] = std::move(mg_arr);
    }
    if (doc.project.master_ffmpeg_vf.has_value() && !doc.project.master_ffmpeg_vf->empty()) {
        pj["masterFfmpegVf"] = *doc.project.master_ffmpeg_vf;
    }
    if (doc.project.master_ffmpeg_af.has_value() && !doc.project.master_ffmpeg_af->empty()) {
        pj["masterFfmpegAf"] = *doc.project.master_ffmpeg_af;
    }
    if (doc.project.subtitle_render_engine.has_value() && !doc.project.subtitle_render_engine->empty()) {
        pj["subtitleRenderEngine"] = *doc.project.subtitle_render_engine;
    }
    if (doc.project.frame_quantize.has_value() && !*doc.project.frame_quantize) {
        pj["frameQuantize"] = false;
    }
    if (doc.project.magnetic_timeline.has_value() && *doc.project.magnetic_timeline) {
        pj["magneticTimeline"] = true;
    }
    if (doc.project.linkage.has_value() && !*doc.project.linkage) {
        pj["linkage"] = false;
    }
    if (doc.project.proxy_enabled.has_value() && *doc.project.proxy_enabled) {
        pj["proxyEnabled"] = true;
    }
    if (doc.project.timelines.has_value() && doc.project.timelines->size() >= 2) {
        Project synced = doc.project;
        synced.sync_active_to_timelines();
        nlohmann::json tl_arr = nlohmann::json::array();
        for (const auto& seq : *synced.timelines) {
            tl_arr.push_back(timeline_sequence_to_json(seq));
        }
        pj["timelines"] = std::move(tl_arr);
        if (synced.active_timeline_id.has_value() && !synced.active_timeline_id->empty()) {
            pj["activeTimelineId"] = *synced.active_timeline_id;
        }
    }
    if (doc.project.studio_project_path.has_value() && !doc.project.studio_project_path->empty()) {
        pj["studioProjectPath"] = *doc.project.studio_project_path;
    }
    merge_extra(pj, doc.project.extra_fields);

    nlohmann::json root = {{"version", doc.version}, {"project", pj}};
    merge_extra(root, doc.extra_fields);
    return root;
}

SavedDocument from_json_doc(const nlohmann::json& root) {
    SavedDocument doc;
    doc.version = root.value("version", 1);
    doc.extra_fields = extract_unknown(root, {"version", "project"});

    const auto& pj = root.contains("project") && root["project"].is_object() ? root["project"] : root;
    Project p;
    p.width = pj.value("width", 1920);
    p.height = pj.value("height", 1080);
    p.fps = pj.value("fps", 30.0);
    if (pj.contains("hdr") && pj["hdr"].is_boolean()) p.hdr = pj["hdr"].get<bool>();
    p.settings_locked = pj.value("settingsLocked", false);

    if (pj.contains("videoTracks") && pj["videoTracks"].is_array()) {
        for (const auto& t : pj["videoTracks"]) p.video_tracks.push_back(track_from_json(t));
    }
    if (pj.contains("audioTracks") && pj["audioTracks"].is_array()) {
        for (const auto& t : pj["audioTracks"]) p.audio_tracks.push_back(track_from_json(t));
    }
    if (pj.contains("clips") && pj["clips"].is_array()) {
        for (const auto& c : pj["clips"]) p.clips.push_back(clip_from_json(c));
    }
    if (pj.contains("assets") && pj["assets"].is_array()) {
        for (const auto& a : pj["assets"]) p.assets.push_back(asset_from_json(a));
    }
    if (pj.contains("exportName") && pj["exportName"].is_string()) p.export_name = pj["exportName"].get<std::string>();
    if (pj.contains("exportDir") && pj["exportDir"].is_string())   p.export_dir = pj["exportDir"].get<std::string>();
    if (pj.contains("inPoint") && pj["inPoint"].is_number())       p.in_point = pj["inPoint"].get<double>();
    if (pj.contains("outPoint") && pj["outPoint"].is_number())     p.out_point = pj["outPoint"].get<double>();
    if (pj.contains("markers") && pj["markers"].is_array()) {
        std::vector<Marker> ms;
        for (const auto& m : pj["markers"]) ms.push_back(marker_from_json(m));
        p.markers = std::move(ms);
    }
    if (pj.contains("captions") && pj["captions"].is_object()) {
        p.captions = captions_from_json(pj["captions"]);
    }
    if (pj.contains("folders") && pj["folders"].is_array()) {
        std::vector<MediaFolder> fs;
        for (const auto& fj : pj["folders"]) {
            if (fj.is_object()) fs.push_back(folder_from_json(fj));
        }
        p.folders = std::move(fs);
    }
    if (pj.contains("hiddenMedia") && pj["hiddenMedia"].is_array()) {
        std::vector<std::string> hm;
        for (const auto& x : pj["hiddenMedia"]) {
            if (x.is_string()) hm.push_back(x.get<std::string>());
        }
        p.hidden_media = std::move(hm);
    }
    if (pj.contains("captionFixes") && pj["captionFixes"].is_object()) {
        std::map<std::string, std::string> cf;
        std::map<std::string, std::vector<AssetCaptionFix>> acf;
        for (auto it = pj["captionFixes"].begin(); it != pj["captionFixes"].end(); ++it) {
            if (it.value().is_string()) {
                cf[it.key()] = it.value().get<std::string>();
            } else if (it.value().is_array()) {
                std::vector<AssetCaptionFix> list;
                for (const auto& item : it.value()) {
                    if (!item.is_object()) continue;
                    AssetCaptionFix fx;
                    fx.start = item.value("start", 0.0);
                    fx.text = item.value("text", "");
                    if (item.contains("merged") && item["merged"].is_boolean()) {
                        fx.merged = item["merged"].get<bool>();
                    }
                    list.push_back(std::move(fx));
                }
                acf[it.key()] = std::move(list);
            }
        }
        if (!cf.empty()) p.caption_fixes = std::move(cf);
        if (!acf.empty()) p.asset_caption_fixes = std::move(acf);
    }
    if (pj.contains("magicHistory") && pj["magicHistory"].is_array()) {
        std::vector<MagicHistoryEntry> mh;
        for (const auto& mj : pj["magicHistory"]) {
            if (mj.is_object()) mh.push_back(magic_history_from_json(mj));
        }
        p.magic_history = std::move(mh);
    }
    if (pj.contains("multicamGroups") && pj["multicamGroups"].is_array()) {
        std::vector<MulticamGroup> mgs;
        for (const auto& gj : pj["multicamGroups"]) {
            if (!gj.is_object()) continue;
            MulticamGroup g;
            g.id = gj.value("id", generate_uuid());
            g.name = gj.value("name", "Multicam");
            g.sync_method = gj.contains("syncMethod") ? gj.value("syncMethod", "audio") : gj.value("sync_method", "audio");
            if (gj.contains("angles") && gj["angles"].is_array()) {
                for (const auto& aj : gj["angles"]) {
                    if (!aj.is_object()) continue;
                    MulticamAngle a;
                    a.angle_index = aj.contains("angleIndex") ? aj.value("angleIndex", 0) : aj.value("angle_index", 0);
                    if (aj.contains("assetId") && aj["assetId"].is_string()) a.asset_id = aj["assetId"].get<std::string>();
                    else if (aj.contains("assetID") && aj["assetID"].is_string()) a.asset_id = aj["assetID"].get<std::string>();
                    else if (aj.contains("asset_id") && aj["asset_id"].is_string()) a.asset_id = aj["asset_id"].get<std::string>();
                    a.name = aj.value("name", "");
                    a.offset_sec = aj.contains("offsetSec") ? aj.value("offsetSec", 0.0) : aj.value("offset_sec", 0.0);
                    a.confidence = aj.value("confidence", 1.0);
                    a.muted = aj.value("muted", false);
                    g.angles.push_back(std::move(a));
                }
            }
            g.extra_fields = extract_unknown(gj, {"id", "name", "syncMethod", "sync_method", "angles"});
            mgs.push_back(std::move(g));
        }
        if (!mgs.empty()) p.multicam_groups = std::move(mgs);
    }
    if (pj.contains("masterFfmpegVf") && pj["masterFfmpegVf"].is_string()) {
        p.master_ffmpeg_vf = pj["masterFfmpegVf"].get<std::string>();
    }
    if (pj.contains("masterFfmpegAf") && pj["masterFfmpegAf"].is_string()) {
        p.master_ffmpeg_af = pj["masterFfmpegAf"].get<std::string>();
    }
    if (pj.contains("subtitleRenderEngine") && pj["subtitleRenderEngine"].is_string()) {
        p.subtitle_render_engine = pj["subtitleRenderEngine"].get<std::string>();
    }
    if (pj.contains("frameQuantize") && pj["frameQuantize"].is_boolean()) {
        p.frame_quantize = pj["frameQuantize"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    } else if (pj.contains("frame_quantize") && pj["frame_quantize"].is_boolean()) {
        p.frame_quantize = pj["frame_quantize"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    }
    if (pj.contains("magneticTimeline") && pj["magneticTimeline"].is_boolean()) {
        p.magnetic_timeline = pj["magneticTimeline"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    } else if (pj.contains("magnetic_timeline") && pj["magnetic_timeline"].is_boolean()) {
        p.magnetic_timeline = pj["magnetic_timeline"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    }
    if (pj.contains("linkage") && pj["linkage"].is_boolean()) {
        p.linkage = pj["linkage"].get<bool>() ? std::nullopt : std::optional<bool>(false);
    }
    if (pj.contains("proxyEnabled") && pj["proxyEnabled"].is_boolean()) {
        p.proxy_enabled = pj["proxyEnabled"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    } else if (pj.contains("proxy_enabled") && pj["proxy_enabled"].is_boolean()) {
        p.proxy_enabled = pj["proxy_enabled"].get<bool>() ? std::optional<bool>(true) : std::nullopt;
    }
    if (pj.contains("timelines") && pj["timelines"].is_array()) {
        std::vector<TimelineSequence> tls;
        for (const auto& tj : pj["timelines"]) {
            if (tj.is_object()) tls.push_back(timeline_sequence_from_json(tj));
        }
        if (tls.size() >= 2) p.timelines = std::move(tls);
    }
    if (pj.contains("activeTimelineId") && pj["activeTimelineId"].is_string() && !pj["activeTimelineId"].get<std::string>().empty()) {
        p.active_timeline_id = pj["activeTimelineId"].get<std::string>();
    } else if (pj.contains("active_timeline_id") && pj["active_timeline_id"].is_string() && !pj["active_timeline_id"].get<std::string>().empty()) {
        p.active_timeline_id = pj["active_timeline_id"].get<std::string>();
    }
    if (p.timelines.has_value() && p.timelines->size() >= 2 && !pj.contains("videoTracks")) {
        const TimelineSequence* target = &(*p.timelines)[0];
        if (p.active_timeline_id.has_value()) {
            for (const auto& seq : *p.timelines) {
                if (seq.id == *p.active_timeline_id) { target = &seq; break; }
            }
        }
        p.apply_timeline_to_active(*target);
    }
    if (pj.contains("studioProjectPath") && pj["studioProjectPath"].is_string() && !pj["studioProjectPath"].get<std::string>().empty()) {
        p.studio_project_path = pj["studioProjectPath"].get<std::string>();
    } else if (pj.contains("studio_project_path") && pj["studio_project_path"].is_string() && !pj["studio_project_path"].get<std::string>().empty()) {
        p.studio_project_path = pj["studio_project_path"].get<std::string>();
    }
    p.extra_fields = extract_unknown(pj, {
        "width", "height", "fps", "hdr", "settingsLocked", "videoTracks", "audioTracks",
        "clips", "assets", "exportName", "exportDir", "markers", "inPoint", "outPoint", "captions",
        "folders", "hiddenMedia", "captionFixes", "magicHistory", "multicamGroups",
        "masterFfmpegVf", "masterFfmpegAf", "subtitleRenderEngine",
        "frameQuantize", "frame_quantize", "magneticTimeline", "magnetic_timeline", "linkage",
        "timelines", "activeTimelineId", "active_timeline_id", "proxyEnabled", "proxy_enabled",
        "studioProjectPath", "studio_project_path"
    });
    p.sanitize();
    doc.project = std::move(p);
    return doc;
}

std::string serialize_room(const SavedDocument& doc) {
    return to_json_doc(doc).dump(2) + "\n";
}

SavedDocument parse_room(const std::string& text) {
    return from_json_doc(nlohmann::json::parse(text));
}

void save_room_file(const std::string& file_path, SavedDocument doc) {
    const fs::path target = utf8_to_path(file_path);
    if (target.has_parent_path()) {
        doc.project.stamp_relative_paths(path_to_utf8(target.parent_path()));
    }
    const std::string payload = serialize_room(doc);
    const fs::path tmp = utf8_to_path(file_path + ".tmp." + generate_uuid());
    try {
        {
            std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
            if (!ofs) throw std::runtime_error("Failed to open temp file for atomic room save");
            ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
            ofs.flush();
            if (!ofs) throw std::runtime_error("Failed to flush temp file during atomic room save");
        }
#ifdef _WIN32
        static std::mutex room_replace_mutex;
        {
            std::lock_guard<std::mutex> replace_lock(room_replace_mutex);
            if (!MoveFileExW(tmp.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
                throw std::runtime_error("Failed to commit atomic room file, Win32 error=" + std::to_string(GetLastError()));
            }
        }
#else
        std::error_code ec;
        fs::rename(tmp, target, ec);
        if (ec) throw std::runtime_error("Failed to commit atomic room file: " + ec.message());
#endif
    } catch (...) {
        std::error_code cleanup_ec;
        fs::remove(tmp, cleanup_ec);
        throw;
    }
}

SavedDocument load_room_file(const std::string& file_path) {
    const fs::path src = utf8_to_path(file_path);
    std::ifstream ifs(src, std::ios::binary);
    if (!ifs) throw std::runtime_error("Failed to open room file: " + file_path);
    std::ostringstream oss;
    oss << ifs.rdbuf();
    SavedDocument doc = parse_room(oss.str());
    if (src.has_parent_path()) {
        doc.project.resolve_moved_media(path_to_utf8(src.parent_path()));
    }
    return doc;
}

} // namespace directcut
