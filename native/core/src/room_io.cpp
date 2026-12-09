#include "directcut/room_io.hpp"

#include <filesystem>
#include <fstream>
#include <iomanip>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>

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
        case ClipKind::Video: return "video";
        case ClipKind::Audio: return "audio";
        case ClipKind::Image: return "image";
        case ClipKind::Solid: return "solid";
        case ClipKind::Text:  return "text";
    }
    return "video";
}

ClipKind parse_clip_kind(const std::string& s) {
    if (s == "audio") return ClipKind::Audio;
    if (s == "image") return ClipKind::Image;
    if (s == "solid") return ClipKind::Solid;
    if (s == "text")  return ClipKind::Text;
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
    return {
        {"inFrom", r.in_from}, {"inTo", r.in_to},
        {"outFrom", r.out_from}, {"outTo", r.out_to},
        {"startSpeed", r.start_speed}, {"endSpeed", r.end_speed}
    };
}

SpeedRamp ramp_from_json(const nlohmann::json& j) {
    return {
        j.value("inFrom", 0.0), j.value("inTo", 0.0),
        j.value("outFrom", 0.0), j.value("outTo", 0.0),
        j.value("startSpeed", 1.0), j.value("endSpeed", 1.0)
    };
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
    t.extra_fields = extract_unknown(j, {"string", "fontName", "bold", "size", "color", "x", "y", "outline", "shadow",
                                          "animation", "animationDuration", "animationLoop", "animationAccent", "secondaryText"});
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
    a.extra_fields = extract_unknown(j, {
        "id", "path", "relativePath", "playablePath", "name", "kind",
        "duration", "width", "height", "fps", "hasAudio", "sourceColor", "source_color", "bookmark"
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
        j["transitionIn"] = {{"kind", transition_kind_str(c.transition_in->kind)}, {"duration", c.transition_in->duration}};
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
        j["greenScreen"] = {
            {"on", c.green_screen->on}, {"blue", c.green_screen->blue},
            {"threshold", c.green_screen->threshold}, {"feather", c.green_screen->feather}
        };
    }
    if (c.voice_isolation.has_value()) {
        j["voiceIsolation"] = {{"on", c.voice_isolation->on}, {"amount", c.voice_isolation->amount}};
    }
    if (!c.preserve_pitch) {
        j["preservePitch"] = false;
    }
    if (c.fx_stack.has_value() && !c.fx_stack->empty()) {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& fx : *c.fx_stack) {
            nlohmann::json fj = {{"id", fx.id}, {"kind", fx.kind}, {"enabled", fx.enabled}, {"intensity", fx.intensity}};
            if (!fx.params.empty()) fj["params"] = fx.params;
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
        t.extra_fields = extract_unknown(tj, {"scale", "x", "y", "rotation", "scaleX", "scaleY", "scale_x", "scale_y", "zoom", "xMove", "yMove"});
        c.transform = t;
    }
    if (j.contains("transitionIn") && j["transitionIn"].is_object()) {
        const auto& tr = j["transitionIn"];
        c.transition_in = Transition{parse_transition_kind(tr.value("kind", "dissolve")), tr.value("duration", 0.5)};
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
        c.green_screen = ChromaKey{gs.value("on", true), gs.value("blue", false), gs.value("threshold", 40.0), gs.value("feather", 10.0)};
    }
    if (j.contains("voiceIsolation") && j["voiceIsolation"].is_object()) {
        const auto& vi = j["voiceIsolation"];
        c.voice_isolation = VoiceIsolation{vi.value("on", true), vi.value("amount", 100.0)};
    }
    if (j.contains("fxStack") && j["fxStack"].is_array()) {
        std::vector<ClipFxItem> fxs;
        for (const auto& fj : j["fxStack"]) {
            if (!fj.is_object()) continue;
            ClipFxItem item;
            item.id = fj.value("id", generate_uuid());
            item.kind = fj.value("kind", "");
            item.enabled = fj.value("enabled", true);
            item.intensity = std::clamp(fj.value("intensity", 0.5), 0.0, 1.0);
            if (fj.contains("params") && fj["params"].is_object()) {
                for (auto pit = fj["params"].begin(); pit != fj["params"].end(); ++pit) {
                    if (pit.value().is_number()) item.params[pit.key()] = pit.value().get<double>();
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
    c.extra_fields = extract_unknown(j, {
        "id", "trackID", "kind", "assetID", "start", "duration", "sourceStart", "speed", "preservePitch",
        "fadeIn", "fadeOut", "fadeInCurve", "fadeOutCurve", "gainDB", "linkID", "color", "text",
        "grade", "transform", "transitionIn", "freeze", "reversed", "ramp", "captioned",
        "mask", "hueSaturation", "levels", "dropShadow", "greenScreen", "voiceIsolation",
        "fxStack", "keyframes", "flexCrop", "backgroundFill", "multicamGroupId", "multicamGroupID", "multicamAngleIndex",
        "ffmpegVf", "ffmpegAf"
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

} // namespace

void Project::sanitize() {
    width = std::max(16, width);
    height = std::max(16, height);
    fps = (std::isfinite(fps) && fps > 0.0) ? std::clamp(fps, 1.0, 240.0) : 30.0;
    if (video_tracks.empty()) video_tracks.push_back(Track::make(TrackKind::Video));
    if (audio_tracks.empty()) audio_tracks.push_back(Track::make(TrackKind::Audio));
    for (auto& c : clips) {
        c.start = (std::isfinite(c.start) && c.start >= 0.0) ? c.start : 0.0;
        const double min_d = 1.0 / std::max(1.0, fps);
        c.duration = (std::isfinite(c.duration) && c.duration >= min_d) ? c.duration : min_d;
        c.source_start = (std::isfinite(c.source_start) && c.source_start >= 0.0) ? c.source_start : 0.0;
        c.speed = (std::isfinite(c.speed) && c.speed > 0.0) ? std::clamp(c.speed, 0.05, 100.0) : 1.0;
        if (c.ramp.has_value()) {
            c.ramp->start_speed = SpeedRamp::safe_speed(c.ramp->start_speed);
            c.ramp->end_speed = SpeedRamp::safe_speed(c.ramp->end_speed);
        }
        if (c.transform.has_value()) {
            c.transform->fit(c.duration);
            if ((!c.mask.has_value() || !c.mask->on) && !c.flex_crop.has_value()) {
                c.transform->clamp_offsets();
            }
        }
        if (c.kind == ClipKind::Text && c.text.animation_duration.has_value()) {
            const double d = *c.text.animation_duration;
            c.text.animation_duration = std::isfinite(d) ? std::clamp(d, 0.15, 5.0) : 0.65;
        }
        c.clamp_fades();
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
        const auto& cap = *doc.project.captions;
        const double out_width = cap.style.outline ? std::clamp(cap.style.outline_width.value_or(5.0), 0.0, 40.0) : 0.0;
        nlohmann::json st = {
            {"size", cap.style.size},
            {"y", cap.style.y},
            {"highlight", cap.style.highlight},
            {"outline", cap.style.outline},
            {"outlineWidth", out_width}
        };
        if (cap.style.text_color.has_value())      st["textColor"] = rgba_to_json(*cap.style.text_color);
        if (cap.style.highlight_color.has_value()) st["highlightColor"] = rgba_to_json(*cap.style.highlight_color);
        if (cap.style.outline_color.has_value())   st["outlineColor"] = rgba_to_json(*cap.style.outline_color);
        if (cap.style.preset.has_value() && !cap.style.preset->empty() && *cap.style.preset != "default") {
            st["preset"] = *cap.style.preset;
        }
        if (cap.style.motion.has_value() && !cap.style.motion->empty() && *cap.style.motion != "none") {
            st["motion"] = *cap.style.motion;
        }
        if (cap.style.anchor.has_value() && !cap.style.anchor->empty()) {
            st["anchor"] = *cap.style.anchor;
        }
        if (cap.style.pill_bg.has_value() && *cap.style.pill_bg) {
            st["pillBg"] = true;
        }
        if (cap.style.pill_color.has_value()) {
            st["pillColor"] = rgba_to_json(*cap.style.pill_color);
        }
        if (cap.style.pill_radius.has_value()) {
            st["pillRadius"] = *cap.style.pill_radius;
        }
        if (cap.style.bilingual_enabled.has_value() && *cap.style.bilingual_enabled) {
            st["bilingualEnabled"] = true;
        }
        if (cap.style.bilingual_lines.has_value() && !cap.style.bilingual_lines->empty()) {
            st["bilingualLines"] = *cap.style.bilingual_lines;
        }
        if (cap.style.translation_fingerprint.has_value() && !cap.style.translation_fingerprint->empty()) {
            st["translationFingerprint"] = *cap.style.translation_fingerprint;
        }
        merge_extra(st, cap.style.extra_fields);
        nlohmann::json cj = {{"hidden", cap.hidden}, {"style", st}};
        if (!cap.overrides.empty()) {
            nlohmann::json ovs = nlohmann::json::array();
            for (const auto& ov : cap.overrides) ovs.push_back({{"time", ov.time}, {"text", ov.text}});
            cj["overrides"] = ovs;
        }
        merge_extra(cj, cap.extra_fields);
        pj["captions"] = cj;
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
        const auto& cj = pj["captions"];
        CaptionTrack cap;
        cap.hidden = cj.value("hidden", false);
        if (cj.contains("style") && cj["style"].is_object()) {
            const auto& st = cj["style"];
            cap.style.size = st.value("size", 64.0);
            cap.style.y = st.value("y", 0.78);
            cap.style.highlight = st.value("highlight", true);
            if (st.contains("textColor") && st["textColor"].is_object()) {
                cap.style.text_color = rgba_from_json(st["textColor"], RGBA::white());
            }
            if (st.contains("highlightColor") && st["highlightColor"].is_object()) {
                cap.style.highlight_color = rgba_from_json(st["highlightColor"], RGBA{1.0, 0.86, 0.18, 1.0});
            }
            if (st.contains("outlineWidth") && st["outlineWidth"].is_number()) {
                cap.style.outline_width = std::clamp(st["outlineWidth"].get<double>(), 0.0, 40.0);
            } else if (st.contains("outline_width") && st["outline_width"].is_number()) {
                cap.style.outline_width = std::clamp(st["outline_width"].get<double>(), 0.0, 40.0);
            }
            if (st.contains("outline")) {
                if (st["outline"].is_boolean()) {
                    cap.style.outline = st["outline"].get<bool>();
                    if (!cap.style.outline) {
                        cap.style.outline_width = 0.0;
                    } else if (!cap.style.outline_width.has_value() || *cap.style.outline_width <= 0.0) {
                        cap.style.outline_width = 5.0;
                    }
                } else if (st["outline"].is_number()) {
                    // Legacy v1.3.0 numeric outline compatibility: >0 enables outline with px width.
                    const double w = std::clamp(st["outline"].get<double>(), 0.0, 40.0);
                    cap.style.outline = (w > 0.05);
                    cap.style.outline_width = w;
                }
            } else if (cap.style.outline_width.has_value()) {
                cap.style.outline = (*cap.style.outline_width > 0.05);
            }
            if (st.contains("outlineColor") && st["outlineColor"].is_object()) {
                cap.style.outline_color = rgba_from_json(st["outlineColor"], RGBA::black());
            }
            if (st.contains("preset") && st["preset"].is_string() && !st["preset"].get<std::string>().empty()) {
                cap.style.preset = st["preset"].get<std::string>();
            }
            if (st.contains("motion") && st["motion"].is_string() && !st["motion"].get<std::string>().empty()) {
                cap.style.motion = st["motion"].get<std::string>();
            }
            if (st.contains("anchor") && st["anchor"].is_string() && !st["anchor"].get<std::string>().empty()) {
                cap.style.anchor = st["anchor"].get<std::string>();
            }
            if (st.contains("pillBg") && st["pillBg"].is_boolean()) {
                cap.style.pill_bg = st["pillBg"].get<bool>();
            } else if (st.contains("pill_bg") && st["pill_bg"].is_boolean()) {
                cap.style.pill_bg = st["pill_bg"].get<bool>();
            }
            if (st.contains("pillColor") && st["pillColor"].is_object()) {
                cap.style.pill_color = rgba_from_json(st["pillColor"], RGBA{0.0, 0.0, 0.0, 0.72});
            } else if (st.contains("pill_color") && st["pill_color"].is_object()) {
                cap.style.pill_color = rgba_from_json(st["pill_color"], RGBA{0.0, 0.0, 0.0, 0.72});
            }
            if (st.contains("pillRadius") && st["pillRadius"].is_number()) {
                cap.style.pill_radius = std::clamp(st["pillRadius"].get<double>(), 0.0, 64.0);
            } else if (st.contains("pill_radius") && st["pill_radius"].is_number()) {
                cap.style.pill_radius = std::clamp(st["pill_radius"].get<double>(), 0.0, 64.0);
            }
            if (st.contains("bilingualEnabled") && st["bilingualEnabled"].is_boolean()) {
                cap.style.bilingual_enabled = st["bilingualEnabled"].get<bool>();
            } else if (st.contains("bilingual_enabled") && st["bilingual_enabled"].is_boolean()) {
                cap.style.bilingual_enabled = st["bilingual_enabled"].get<bool>();
            }
            const char* bl_k = st.contains("bilingualLines") ? "bilingualLines" : (st.contains("bilingual_lines") ? "bilingual_lines" : nullptr);
            if (bl_k && st[bl_k].is_object()) {
                std::map<std::string, std::string> bl;
                for (auto it = st[bl_k].begin(); it != st[bl_k].end(); ++it) {
                    if (it.value().is_string()) bl[it.key()] = it.value().get<std::string>();
                }
                if (!bl.empty()) cap.style.bilingual_lines = std::move(bl);
            }
            if (st.contains("translationFingerprint") && st["translationFingerprint"].is_string() && !st["translationFingerprint"].get<std::string>().empty()) {
                cap.style.translation_fingerprint = st["translationFingerprint"].get<std::string>();
            } else if (st.contains("translation_fingerprint") && st["translation_fingerprint"].is_string() && !st["translation_fingerprint"].get<std::string>().empty()) {
                cap.style.translation_fingerprint = st["translation_fingerprint"].get<std::string>();
            }
            cap.style.extra_fields = extract_unknown(st, {
                "size", "y", "highlight", "textColor", "highlightColor",
                "outline", "outlineWidth", "outline_width", "outlineColor",
                "preset", "motion", "anchor", "pillBg", "pill_bg", "pillColor", "pill_color",
                "pillRadius", "pill_radius", "bilingualEnabled", "bilingual_enabled",
                "bilingualLines", "bilingual_lines", "translationFingerprint", "translation_fingerprint"
            });
        }
        if (cj.contains("overrides") && cj["overrides"].is_array()) {
            for (const auto& ov : cj["overrides"]) {
                if (ov.is_object()) {
                    cap.overrides.push_back({ov.value("time", 0.0), ov.value("text", "")});
                }
            }
        }
        cap.extra_fields = extract_unknown(cj, {"hidden", "style", "overrides"});
        p.captions = std::move(cap);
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
    p.extra_fields = extract_unknown(pj, {
        "width", "height", "fps", "hdr", "settingsLocked", "videoTracks", "audioTracks",
        "clips", "assets", "exportName", "exportDir", "markers", "inPoint", "outPoint", "captions",
        "folders", "hiddenMedia", "captionFixes", "magicHistory", "multicamGroups",
        "masterFfmpegVf", "masterFfmpegAf", "subtitleRenderEngine"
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
    const fs::path tmp = utf8_to_path(file_path + ".tmp");
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs) throw std::runtime_error("Failed to open temp file for atomic room save");
        ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
        ofs.flush();
        if (!ofs) throw std::runtime_error("Failed to flush temp file during atomic room save");
    }
    std::error_code ec;
    fs::rename(tmp, target, ec);
    if (ec) {
        fs::copy_file(tmp, target, fs::copy_options::overwrite_existing, ec);
        fs::remove(tmp);
        if (ec) throw std::runtime_error("Failed to commit atomic room file: " + ec.message());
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
