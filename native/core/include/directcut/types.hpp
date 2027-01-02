// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "directcut/caption_bilingual_types.hpp"
#include <nlohmann/json.hpp>

namespace directcut {

constexpr double kPi = 3.14159265358979323846;

/// Returns exact rational frame rate for NTSC rates (23.976->24000/1001, 29.97->30000/1001,
/// 59.94->60000/1001, 119.88->120000/1001) and clamped positive fps otherwise.
inline double effective_fps(double fps) {
    if (!std::isfinite(fps) || fps <= 0.0) return 30.0;
    const double f = std::clamp(fps, 1.0, 240.0);
    if (std::abs(f - 23.976) < 0.01 || std::abs(f - 24000.0 / 1001.0) < 0.005) return 24000.0 / 1001.0;
    if (std::abs(f - 29.97) < 0.01 || std::abs(f - 30000.0 / 1001.0) < 0.005) return 30000.0 / 1001.0;
    if (std::abs(f - 59.94) < 0.01 || std::abs(f - 60000.0 / 1001.0) < 0.005) return 60000.0 / 1001.0;
    if (std::abs(f - 119.88) < 0.01 || std::abs(f - 120000.0 / 1001.0) < 0.005) return 120000.0 / 1001.0;
    return f;
}

/// Converts timeline seconds to non-negative nearest integer frame index.
inline int64_t time_to_frame_index(double sec, double fps) {
    if (!std::isfinite(sec) || sec <= 0.0) return 0;
    const double ef = effective_fps(fps);
    return std::max<int64_t>(0, static_cast<int64_t>(std::llround(sec * ef)));
}

/// Quantizes timeline seconds to the nearest frame boundary for the given frame rate.
inline double snap_to_frame(double sec, double fps) {
    if (!std::isfinite(sec) || sec <= 0.0) return 0.0;
    const double ef = effective_fps(fps);
    const double idx = static_cast<double>(time_to_frame_index(sec, ef));
    return std::max(0.0, idx / ef);
}

/// Minimum valid clip duration (exactly 1 frame) for the given frame rate.
inline double min_frame_duration(double fps) {
    return 1.0 / effective_fps(fps);
}

/// Reads an environment variable as UTF-8 (on Windows uses `_wdupenv_s` so non-ASCII/CJK paths never fail ACP conversion).
inline std::string get_env_utf8(const char* name) {
    if (!name || !*name) return {};
#ifdef _WIN32
    std::wstring wname;
    for (const char* p = name; *p; ++p) wname.push_back(static_cast<wchar_t>(static_cast<unsigned char>(*p)));
    wchar_t* wval = nullptr;
    size_t len = 0;
    if (_wdupenv_s(&wval, &len, wname.c_str()) == 0 && wval) {
        std::string out;
        if (*wval) {
            const auto u8 = std::filesystem::path(wval).u8string();
            out.assign(reinterpret_cast<const char*>(u8.data()), u8.size());
        }
        std::free(wval);
        return out;
    }
    return {};
#else
    if (const char* v = std::getenv(name); v && *v) return std::string(v);
    return {};
#endif
}

/// Reads `DIRECTCUT_<suffix>` environment variable as UTF-8.
inline std::string get_env_directcut(const char* suffix) {
    const std::string key = std::string("DIRECTCUT_") + suffix;
    return get_env_utf8(key.c_str());
}

/// Generates an uppercase RFC-4122 v4 UUID string matching Swift UUID.uuidString.
std::string generate_uuid();

struct RGBA {
    double r = 1.0;
    double g = 1.0;
    double b = 1.0;
    double a = 1.0;

    static constexpr RGBA white() { return {1.0, 1.0, 1.0, 1.0}; }
    static constexpr RGBA black() { return {0.0, 0.0, 0.0, 1.0}; }
    static constexpr RGBA default_solid() { return {0.16, 0.16, 0.2, 1.0}; }

    bool operator==(const RGBA&) const = default;
};

enum class TrackKind { Video, Audio };

struct Track {
    std::string id;
    TrackKind kind = TrackKind::Video;
    bool hidden = false;
    bool muted = false;
    double gain_db = 0.0;
    bool solo = false;
    bool locked = false;
    std::optional<std::string> duck_under;
    double duck_db = -12.0;
    nlohmann::json extra_fields = nlohmann::json::object();

    static Track make(TrackKind k) {
        Track t;
        t.id = generate_uuid();
        t.kind = k;
        return t;
    }

    bool operator==(const Track&) const = default;
};

enum class ClipKind { Video, Audio, Image, Solid, Text, Shape, Transition };

inline TrackKind clip_track_kind(ClipKind k) {
    return k == ClipKind::Audio ? TrackKind::Audio : TrackKind::Video;
}

inline bool clip_uses_source(ClipKind k) {
    return k == ClipKind::Video || k == ClipKind::Audio;
}

/// Wave 4 Phase B: 8 GPU-accelerated layer blend modes.
enum class BlendMode {
    Normal = 0,
    Multiply = 1,
    Screen = 2,
    Add = 3,
    Lighten = 4,
    Darken = 5,
    Overlay = 6,
    SoftLight = 7
};

inline std::string blend_mode_to_string(BlendMode m) {
    switch (m) {
        case BlendMode::Normal:    return "normal";
        case BlendMode::Multiply:  return "multiply";
        case BlendMode::Screen:    return "screen";
        case BlendMode::Add:       return "add";
        case BlendMode::Lighten:   return "lighten";
        case BlendMode::Darken:    return "darken";
        case BlendMode::Overlay:   return "overlay";
        case BlendMode::SoftLight: return "soft_light";
    }
    return "normal";
}

inline std::optional<BlendMode> parse_blend_mode_opt(const std::string& raw) {
    std::string k;
    k.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (ch == '_' || ch == '-' || ch == ' ') continue;
        k.push_back(static_cast<char>(std::tolower(ch)));
    }
    if (k == "normal" || k == "none") return BlendMode::Normal;
    if (k == "multiply") return BlendMode::Multiply;
    if (k == "screen") return BlendMode::Screen;
    if (k == "add" || k == "lineardodge" || k == "pluslighter") return BlendMode::Add;
    if (k == "lighten" || k == "max") return BlendMode::Lighten;
    if (k == "darken" || k == "min") return BlendMode::Darken;
    if (k == "overlay") return BlendMode::Overlay;
    if (k == "softlight") return BlendMode::SoftLight;
    return std::nullopt;
}

enum class FadeCurve { Linear, EaseIn, EaseOut, Smooth };

inline double apply_fade_curve(FadeCurve curve, double x) {
    x = std::clamp(x, 0.0, 1.0);
    switch (curve) {
        case FadeCurve::Linear:  return x;
        case FadeCurve::EaseIn:  return x * x * x;
        case FadeCurve::EaseOut: return 1.0 - std::pow(1.0 - x, 3.0);
        case FadeCurve::Smooth:  return x * x * (3.0 - 2.0 * x);
    }
    return x;
}

struct TextOutline {
    bool on = true;
    RGBA color = RGBA::black();
    double width = 6.0;
    bool operator==(const TextOutline&) const = default;
};

struct TextShadow {
    bool on = true;
    RGBA color = RGBA::black();
    double opacity = 0.6;
    double blur = 14.0;
    double distance = 5.0;
    bool operator==(const TextShadow&) const = default;
};

struct TextBackground {
    bool on = false;
    RGBA color = RGBA::black();
    double opacity = 0.72;
    double padding_x = 24.0;
    double padding_y = 12.0;
    double radius = 14.0;
    bool operator==(const TextBackground&) const = default;
};

struct TextStyle {
    std::string text = "Text";
    std::string font_name = "Helvetica";
    bool bold = true;
    double size = 110.0;
    RGBA color = RGBA::white();
    double x = 0.5;
    double y = 0.5;
    std::optional<TextOutline> outline;
    std::optional<TextShadow> shadow;
    // 12 Pro Text Animations (sparse optional fields; omitted when unset/"none" for zero .room pollution)
    std::optional<std::string> animation;
    std::optional<double> animation_duration;
    std::optional<bool> animation_loop;
    std::optional<RGBA> animation_accent;
    std::optional<std::string> secondary_text;
    // Wave 4 Phase 3: Title Backdrop, 15 Language Presets & RTL Writing Direction (sparse optional)
    std::optional<TextBackground> background;
    std::optional<std::string> preset;
    std::optional<std::string> writing_direction; // "ltr" | "rtl" (unset = auto-detect)
    // Open-source OFL typography precision controls (sparse optional; omitted when unset)
    std::optional<int> font_weight;       // 100..900 (200=ExtraLight, 400=Regular, 500=Medium, 600=SemiBold, 700=Bold, 900=Heavy)
    std::optional<double> letter_spacing; // static tracking in px @ 1080p short edge (-30..160)
    nlohmann::json extra_fields = nlohmann::json::object();

    bool has_animation() const {
        return animation.has_value() && !animation->empty() && *animation != "none";
    }

    bool operator==(const TextStyle&) const = default;
};

/// Wave 3 Phase A: First-class parametric vector Shape clip style.
struct ShapeStyle {
    std::string kind = "rounded_rect"; // rectangle | rounded_rect | circle | ellipse | triangle | star | arrow | capsule
    double x = 0.5;
    double y = 0.5;
    double width = 0.30;
    double height = 0.24;
    double corner_radius = 0.16;
    int points = 5;
    double inner_ratio = 0.45;
    RGBA fill = RGBA{0.18, 0.56, 1.0, 1.0};
    bool gradient = false;
    RGBA fill_end = RGBA{0.58, 0.26, 0.98, 1.0};
    double gradient_angle = 45.0;
    bool stroke = false;
    RGBA stroke_color = RGBA::white();
    double stroke_width = 6.0;
    bool shadow = false;
    RGBA shadow_color = RGBA::black();
    double shadow_opacity = 0.45;
    double shadow_blur = 18.0;
    double shadow_distance = 8.0;
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const ShapeStyle&) const = default;
};

/// Wave 3 Phase A: Universal In / Out / Loop animation slot applied on top of any visual clip.
struct MotionSlot {
    std::string kind;
    double duration = 0.45;
    double intensity = 1.0;
    double speed = 1.0;

    bool is_active() const {
        return !kind.empty() && kind != "none";
    }

    bool operator==(const MotionSlot&) const = default;
};

struct ClipMotion {
    std::optional<MotionSlot> in;
    std::optional<MotionSlot> out;
    std::optional<MotionSlot> loop;

    bool is_active() const {
        return (in.has_value() && in->is_active()) ||
               (out.has_value() && out->is_active()) ||
               (loop.has_value() && loop->is_active());
    }

    bool operator==(const ClipMotion&) const = default;
};

enum class TransitionKind {
    Dissolve,
    DipToBlack,
    Wipe,
    WhipPanLeft,
    WhipPanRight,
    AnticipationZoom,
    ImpactShake,
    RackFocus,
    BurnDissolve,
    PageCurl,
    GlitchCut,
    FlashWhite,
    ZoomBlur,
    SlideLeft,
    SlideUp,
    IrisCircle,
    // Wave 3 Phase C (16 new real-time GPU transitions -> 32 total)
    WipeRight,
    WipeUp,
    WipeDown,
    DiagonalWipe,
    SlideRight,
    SlideDown,
    ZoomOut,
    SpinBlur,
    CrossZoom,
    LightLeakCut,
    LumaFade,
    PixelateCut,
    SplitHorizontal,
    SplitVertical,
    DiamondIris,
    RgbGlitchCut
};

inline std::string transition_kind_to_string(TransitionKind k) {
    switch (k) {
        case TransitionKind::Dissolve:         return "dissolve";
        case TransitionKind::DipToBlack:       return "dipToBlack";
        case TransitionKind::Wipe:             return "wipe";
        case TransitionKind::WhipPanLeft:      return "whipPanLeft";
        case TransitionKind::WhipPanRight:     return "whipPanRight";
        case TransitionKind::AnticipationZoom: return "anticipationZoom";
        case TransitionKind::ImpactShake:      return "impactShake";
        case TransitionKind::RackFocus:        return "rackFocus";
        case TransitionKind::BurnDissolve:     return "burnDissolve";
        case TransitionKind::PageCurl:         return "pageCurl";
        case TransitionKind::GlitchCut:        return "glitchCut";
        case TransitionKind::FlashWhite:       return "flashWhite";
        case TransitionKind::ZoomBlur:         return "zoomBlur";
        case TransitionKind::SlideLeft:        return "slideLeft";
        case TransitionKind::SlideUp:          return "slideUp";
        case TransitionKind::IrisCircle:       return "irisCircle";
        case TransitionKind::WipeRight:        return "wipeRight";
        case TransitionKind::WipeUp:           return "wipeUp";
        case TransitionKind::WipeDown:         return "wipeDown";
        case TransitionKind::DiagonalWipe:     return "diagonalWipe";
        case TransitionKind::SlideRight:       return "slideRight";
        case TransitionKind::SlideDown:        return "slideDown";
        case TransitionKind::ZoomOut:          return "zoomOut";
        case TransitionKind::SpinBlur:         return "spinBlur";
        case TransitionKind::CrossZoom:        return "crossZoom";
        case TransitionKind::LightLeakCut:     return "lightLeakCut";
        case TransitionKind::LumaFade:         return "lumaFade";
        case TransitionKind::PixelateCut:      return "pixelateCut";
        case TransitionKind::SplitHorizontal:  return "splitHorizontal";
        case TransitionKind::SplitVertical:    return "splitVertical";
        case TransitionKind::DiamondIris:      return "diamondIris";
        case TransitionKind::RgbGlitchCut:     return "rgbGlitchCut";
    }
    return "dissolve";
}

inline std::optional<TransitionKind> parse_transition_kind_opt(const std::string& raw) {
    std::string k;
    k.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (ch == '_' || ch == '-' || ch == ' ') continue;
        k.push_back(static_cast<char>(std::tolower(ch)));
    }
    if (k == "dissolve" || k == "crossdissolve" || k == "crossfade") return TransitionKind::Dissolve;
    if (k == "diptoblack" || k == "dip" || k == "fadeblack")        return TransitionKind::DipToBlack;
    if (k == "wipe" || k == "linearwipe" || k == "wipeleft")        return TransitionKind::Wipe;
    if (k == "whippanleft" || k == "whipleft")                       return TransitionKind::WhipPanLeft;
    if (k == "whippanright" || k == "whipright")                     return TransitionKind::WhipPanRight;
    if (k == "anticipationzoom" || k == "zoomin")                    return TransitionKind::AnticipationZoom;
    if (k == "impactshake" || k == "shake")                          return TransitionKind::ImpactShake;
    if (k == "rackfocus" || k == "blurfocus")                        return TransitionKind::RackFocus;
    if (k == "burndissolve" || k == "burn" || k == "filmburn")       return TransitionKind::BurnDissolve;
    if (k == "pagecurl" || k == "curl")                              return TransitionKind::PageCurl;
    if (k == "glitchcut" || k == "glitch")                           return TransitionKind::GlitchCut;
    if (k == "flashwhite" || k == "flash" || k == "diptowhite")      return TransitionKind::FlashWhite;
    if (k == "zoomblur" || k == "radialzoom")                        return TransitionKind::ZoomBlur;
    if (k == "slideleft" || k == "pushleft")                         return TransitionKind::SlideLeft;
    if (k == "slideup" || k == "pushup")                             return TransitionKind::SlideUp;
    if (k == "iriscircle" || k == "iris")                            return TransitionKind::IrisCircle;
    if (k == "wiperight")                                            return TransitionKind::WipeRight;
    if (k == "wipeup")                                               return TransitionKind::WipeUp;
    if (k == "wipedown")                                             return TransitionKind::WipeDown;
    if (k == "diagonalwipe" || k == "wipe45")                        return TransitionKind::DiagonalWipe;
    if (k == "slideright" || k == "pushright")                       return TransitionKind::SlideRight;
    if (k == "slidedown" || k == "pushdown")                         return TransitionKind::SlideDown;
    if (k == "zoomout")                                              return TransitionKind::ZoomOut;
    if (k == "spinblur" || k == "spin" || k == "swirlcut")           return TransitionKind::SpinBlur;
    if (k == "crosszoom")                                            return TransitionKind::CrossZoom;
    if (k == "lightleakcut" || k == "leakcut")                       return TransitionKind::LightLeakCut;
    if (k == "lumafade" || k == "lumawipe")                          return TransitionKind::LumaFade;
    if (k == "pixelatecut" || k == "mosaiccut")                      return TransitionKind::PixelateCut;
    if (k == "splithorizontal" || k == "barhsplit")                  return TransitionKind::SplitHorizontal;
    if (k == "splitvertical" || k == "curtain" || k == "barvsplit")  return TransitionKind::SplitVertical;
    if (k == "diamondiris" || k == "diamond")                        return TransitionKind::DiamondIris;
    if (k == "rgbglitchcut" || k == "rgbcut")                        return TransitionKind::RgbGlitchCut;
    return std::nullopt;
}

inline const std::vector<TransitionKind>& all_transition_kinds() {
    static const std::vector<TransitionKind> kAll = {
        TransitionKind::Dissolve,
        TransitionKind::DipToBlack,
        TransitionKind::Wipe,
        TransitionKind::WhipPanLeft,
        TransitionKind::WhipPanRight,
        TransitionKind::AnticipationZoom,
        TransitionKind::ImpactShake,
        TransitionKind::RackFocus,
        TransitionKind::BurnDissolve,
        TransitionKind::PageCurl,
        TransitionKind::GlitchCut,
        TransitionKind::FlashWhite,
        TransitionKind::ZoomBlur,
        TransitionKind::SlideLeft,
        TransitionKind::SlideUp,
        TransitionKind::IrisCircle,
        TransitionKind::WipeRight,
        TransitionKind::WipeUp,
        TransitionKind::WipeDown,
        TransitionKind::DiagonalWipe,
        TransitionKind::SlideRight,
        TransitionKind::SlideDown,
        TransitionKind::ZoomOut,
        TransitionKind::SpinBlur,
        TransitionKind::CrossZoom,
        TransitionKind::LightLeakCut,
        TransitionKind::LumaFade,
        TransitionKind::PixelateCut,
        TransitionKind::SplitHorizontal,
        TransitionKind::SplitVertical,
        TransitionKind::DiamondIris,
        TransitionKind::RgbGlitchCut
    };
    return kAll;
}

struct Transition {
    TransitionKind kind = TransitionKind::Dissolve;
    double duration = 0.5;
    std::optional<std::string> package_id; // e.g. "directcut.trans-glitch-slice"
    std::map<std::string, double> params;  // sparse dynamic parameters
    bool operator==(const Transition&) const = default;
};

/// Wave 3 Phase B: Independent movable/trimmable transition clip overlay style.
struct TransitionClipStyle {
    TransitionKind kind = TransitionKind::Dissolve;
    std::optional<std::string> target_track_id; // empty => applies to same track or nearest underlying visual track
    double intensity = 1.0;
    std::optional<std::string> package_id; // e.g. "directcut.trans-glitch-slice"
    std::map<std::string, double> params;  // sparse dynamic parameters
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const TransitionClipStyle&) const = default;
};

struct WheelPoint {
    double x = 0.0;
    double y = 0.0;

    /// RGB offset matching Editroom ColorGrade.swift WheelPoint.offset.
    std::array<double, 3> offset() const {
        const double m = std::min(1.0, std::sqrt(x * x + y * y)) * 0.22;
        if (m <= 0.0) return {0.0, 0.0, 0.0};
        const double a = std::atan2(y, x);
        const double third = 2.0 * kPi / 3.0;
        return {std::cos(a) * m, std::cos(a - third) * m, std::cos(a + third) * m};
    }

    bool operator==(const WheelPoint&) const = default;
};

struct ColorGrade {
    std::optional<std::string> look;
    double look_intensity = 1.0;
    double exposure = 0.0;      // -2 ... 2 stops
    double contrast = 0.0;      // -50 ... 50
    double saturation = 0.0;    // -100 ... 100
    double temperature = 0.0;   // -50 ... 50
    double tint = 0.0;          // -50 ... 50
    WheelPoint shadows;
    WheelPoint midtones;
    WheelPoint highlights;
    double shadows_level = 0.0;    // -100 ... 100
    double midtones_level = 0.0;   // -100 ... 100
    double highlights_level = 0.0; // -100 ... 100
    bool off = false;
    nlohmann::json extra_fields = nlohmann::json::object();

    static double level_offset(double level) {
        return std::clamp(level, -100.0, 100.0) / 100.0 * 0.2;
    }

    /// Evaluates the user grade math on an RGB triplet in [0, 1], identical to Editroom GradeRecipe.apply.
    std::array<double, 3> apply_rgb(const std::array<double, 3>& rgb) const {
        if (off) return rgb;
        double r = rgb[0], g = rgb[1], b = rgb[2];
        const double gain = std::pow(2.0, exposure);
        r *= gain; g *= gain; b *= gain;

        const double t = temperature / 50.0 * 0.12;
        const double ti = tint / 50.0 * 0.10;
        r += t; b -= t; g -= ti;

        const double l = std::clamp(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.0, 1.0);
        const double sh_w = 1.0 - l;
        const double mid_w = 4.0 * l * (1.0 - l);

        auto sh = shadows.offset();
        auto mi = midtones.offset();
        auto hi = highlights.offset();
        const double sh_lvl = level_offset(shadows_level);
        const double mi_lvl = level_offset(midtones_level);
        const double hi_lvl = level_offset(highlights_level);

        r += (sh[0] + sh_lvl) * sh_w + (mi[0] + mi_lvl) * mid_w + (hi[0] + hi_lvl) * l;
        g += (sh[1] + sh_lvl) * sh_w + (mi[1] + mi_lvl) * mid_w + (hi[1] + hi_lvl) * l;
        b += (sh[2] + sh_lvl) * sh_w + (mi[2] + mi_lvl) * mid_w + (hi[2] + hi_lvl) * l;

        const double k = 1.0 + contrast / 50.0 * 0.6;
        r = (r - 0.5) * k + 0.5;
        g = (g - 0.5) * k + 0.5;
        b = (b - 0.5) * k + 0.5;

        const double l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const double s = 1.0 + saturation / 100.0;
        r = l2 + (r - l2) * s;
        g = l2 + (g - l2) * s;
        b = l2 + (b - l2) * s;

        return {std::clamp(r, 0.0, 1.0), std::clamp(g, 0.0, 1.0), std::clamp(b, 0.0, 1.0)};
    }

    /// Bakes Look (built-in or .cube) + user grade into a 32x32x32 RGBA8 3D LUT (implemented in color_grade.cpp).
    std::vector<uint8_t> bake_lut32_rgba8() const;

    bool is_neutral() const {
        return !look.has_value()
            && std::abs(exposure) < 1e-6 && std::abs(contrast) < 1e-6
            && std::abs(saturation) < 1e-6 && std::abs(temperature) < 1e-6 && std::abs(tint) < 1e-6
            && std::abs(shadows.x) < 1e-6 && std::abs(shadows.y) < 1e-6
            && std::abs(midtones.x) < 1e-6 && std::abs(midtones.y) < 1e-6
            && std::abs(highlights.x) < 1e-6 && std::abs(highlights.y) < 1e-6
            && std::abs(shadows_level) < 1e-6 && std::abs(midtones_level) < 1e-6 && std::abs(highlights_level) < 1e-6
            && !off;
    }

    static const std::vector<std::string>& built_in_looks() {
        static const std::vector<std::string> kLooks = {
            "Warm film",
            "Golden hour",
            "Film print",
            "Teal and orange",
            "Pastel",
            "Bleach bypass",
            "Mono",
            "Cool night",
            "Classic Chrome",
            "Portra 400",
            "Velvia 50",
            "Ricoh GR",
            "Kodak Gold 200",
            "CineStill 800T",
            // Wave 3 Phase C (22 new cinema/film looks -> 36 total)
            "Fuji Eterna",
            "Kodak 2383",
            "Kodak Vision3 500T",
            "Agfa Vista 400",
            "Ilford HP5",
            "Tri-X 400",
            "Fujicolor Pro 400H",
            "Cyberpunk Neon",
            "Tokyo Night",
            "Nordic Frost",
            "Desert Dune",
            "Emerald Forest",
            "Sunset Amber",
            "Vintage 70s",
            "Moody Matte",
            "Clean Commercial",
            "High Key Airy",
            "Noir Contrast",
            "Hong Kong 90s",
            "Cyber Mint",
            "Rose Cinema",
            "Autumn Copper"
        };
        return kLooks;
    }

    static bool is_known_look(const std::string& name) {
        if (name == "Faded") return true; // Retired built-in look kept for compatibility.
        for (const auto& l : built_in_looks()) {
            if (l == name) return true;
        }
        return false;
    }

    bool operator==(const ColorGrade&) const = default;
};

struct SpeedCurvePoint {
    double time_norm = 0.0;
    double speed = 1.0;
    bool smooth = true;
    bool operator==(const SpeedCurvePoint&) const = default;
};

/// Exact port of Editroom SpeedRamp.swift (log-speed smoothstep, 24-step Simpson integration, 40-step bisection),
/// extended in Wave 5 with multi-point hand-drawn speed curves and 6 built-in presets.
struct SpeedRamp {
    double in_from = 0.0;
    double in_to = 0.0;
    double out_from = 0.0;
    double out_to = 0.0;
    double start_speed = 1.0;
    double end_speed = 1.0;
    // Wave 5 sparse optional multi-point curve & preset name (omitted from .room when unset)
    std::optional<std::vector<SpeedCurvePoint>> curve_points;
    std::optional<std::string> preset;

    static double safe_speed(double v) {
        return (std::isfinite(v) && v > 0.0) ? std::clamp(v, 0.05, 100.0) : 1.0;
    }

    static double blend(double a, double b, double u) {
        u = std::clamp(u, 0.0, 1.0);
        const double e = u * u * (3.0 - 2.0 * u);
        const double sa = safe_speed(a);
        const double sb = safe_speed(b);
        return std::exp(std::log(sa) + (std::log(sb) - std::log(sa)) * e);
    }

    bool has_curve() const {
        return curve_points.has_value() && curve_points->size() >= 2;
    }

    std::pair<double, double> curve_domain() const {
        if (out_to > in_from + 1e-9) {
            return {in_from, out_to};
        }
        return {0.0, std::max(1e-6, in_from > 0.0 ? in_from : 1.0)};
    }

    static const std::vector<std::string>& preset_names() {
        static const std::vector<std::string> kPresets = {
            "montage", "hero", "bullet", "jump_cut", "flash_in", "flash_out"
        };
        return kPresets;
    }

    static std::optional<SpeedRamp> from_preset(const std::string& name, double span_duration = 1.0) {
        std::string key;
        key.reserve(name.size());
        for (unsigned char ch : name) {
            if (ch == '-' || ch == ' ') key.push_back('_');
            else key.push_back(static_cast<char>(std::tolower(ch)));
        }
        std::vector<SpeedCurvePoint> pts;
        if (key == "montage") {
            pts = {
                {0.00, 2.5, true}, {0.25, 2.5, true},
                {0.40, 0.5, true}, {0.65, 0.5, true},
                {0.80, 2.5, true}, {1.00, 2.5, true}
            };
        } else if (key == "hero") {
            pts = {
                {0.00, 1.0, true}, {0.20, 1.0, true},
                {0.35, 0.25, true}, {0.65, 0.25, true},
                {0.80, 1.0, true}, {1.00, 1.0, true}
            };
        } else if (key == "bullet") {
            pts = {
                {0.00, 1.0, true}, {0.25, 3.0, true},
                {0.42, 0.2, true}, {0.62, 0.2, true},
                {0.78, 3.0, true}, {1.00, 1.0, true}
            };
        } else if (key == "jump_cut" || key == "jumpcut") {
            key = "jump_cut";
            pts = {
                {0.00, 1.0, false}, {0.25, 3.0, false},
                {0.50, 0.5, false}, {0.75, 4.0, false},
                {1.00, 1.0, false}
            };
        } else if (key == "flash_in" || key == "flashin") {
            key = "flash_in";
            pts = {
                {0.00, 6.0, true}, {0.25, 1.0, true}, {1.00, 1.0, true}
            };
        } else if (key == "flash_out" || key == "flashout") {
            key = "flash_out";
            pts = {
                {0.00, 1.0, true}, {0.75, 1.0, true}, {1.00, 6.0, true}
            };
        } else {
            return std::nullopt;
        }
        const double len = (std::isfinite(span_duration) && span_duration > 1e-6) ? span_duration : 1.0;
        SpeedRamp r;
        r.in_from = 0.0;
        r.in_to = 0.0;
        r.out_from = 0.0;
        r.out_to = len;
        r.start_speed = pts.front().speed;
        r.end_speed = pts.back().speed;
        r.curve_points = std::move(pts);
        r.preset = key;
        return r;
    }

    static std::optional<SpeedRamp> make_montage(double span_duration = 1.0) { return from_preset("montage", span_duration); }
    static std::optional<SpeedRamp> make_hero(double span_duration = 1.0) { return from_preset("hero", span_duration); }
    static std::optional<SpeedRamp> make_bullet(double span_duration = 1.0) { return from_preset("bullet", span_duration); }
    static std::optional<SpeedRamp> make_jump_cut(double span_duration = 1.0) { return from_preset("jump_cut", span_duration); }
    static std::optional<SpeedRamp> make_flash_in(double span_duration = 1.0) { return from_preset("flash_in", span_duration); }
    static std::optional<SpeedRamp> make_flash_out(double span_duration = 1.0) { return from_preset("flash_out", span_duration); }

    std::vector<SpeedCurvePoint> sorted_curve_points() const {
        if (!curve_points.has_value()) return {};
        std::vector<SpeedCurvePoint> pts = *curve_points;
        for (auto& pt : pts) {
            pt.time_norm = std::isfinite(pt.time_norm) ? std::clamp(pt.time_norm, 0.0, 1.0) : 0.0;
            pt.speed = safe_speed(pt.speed);
        }
        std::stable_sort(pts.begin(), pts.end(), [](const SpeedCurvePoint& a, const SpeedCurvePoint& b) {
            return a.time_norm < b.time_norm;
        });
        return pts;
    }

    double speed_at(double s, double mid) const {
        if (has_curve()) {
            const auto pts = sorted_curve_points();
            const auto [dom_a, dom_b] = curve_domain();
            const double span_len = std::max(1e-9, dom_b - dom_a);
            const double u = (s - dom_a) / span_len;
            if (u <= pts.front().time_norm) return safe_speed(pts.front().speed);
            if (u >= pts.back().time_norm) return safe_speed(pts.back().speed);
            for (size_t i = 0; i + 1 < pts.size(); ++i) {
                const auto& p0 = pts[i];
                const auto& p1 = pts[i + 1];
                if (u <= p1.time_norm) {
                    const double dt_u = p1.time_norm - p0.time_norm;
                    if (dt_u <= 1e-12) return safe_speed(p1.speed);
                    const double local_u = std::clamp((u - p0.time_norm) / dt_u, 0.0, 1.0);
                    if (p0.smooth) {
                        return blend(p0.speed, p1.speed, local_u);
                    }
                    const double sa = safe_speed(p0.speed);
                    const double sb = safe_speed(p1.speed);
                    return sa + (sb - sa) * local_u;
                }
            }
            return safe_speed(pts.back().speed);
        }

        const double m = safe_speed(mid);
        if (s < in_to) {
            if (s <= in_from) return safe_speed(start_speed);
            const double denom = in_to - in_from;
            if (denom <= 1e-9) return m;
            return blend(start_speed, m, (s - in_from) / denom);
        }
        if (s > out_from) {
            if (s >= out_to) return safe_speed(end_speed);
            const double denom = out_to - out_from;
            if (denom <= 1e-9) return safe_speed(end_speed);
            return blend(m, end_speed, (s - out_from) / denom);
        }
        return m;
    }

    double piece(double a, double b, double mid) const {
        if (b <= a) return 0.0;
        const double eps_in = std::min(1e-9, (b - a) * 1e-4);
        const double va = speed_at(a + eps_in, mid);
        const double vb = speed_at(b - eps_in, mid);
        const double vm = speed_at(0.5 * (a + b), mid);
        if (std::abs(va - vb) < 1e-12 && std::abs(va - vm) < 1e-12) {
            return (b - a) / va;
        }
        constexpr int n = 24;
        const double h = (b - a) / n;
        double sum = 1.0 / va + 1.0 / vb;
        for (int i = 1; i < n; ++i) {
            sum += (i % 2 == 0 ? 2.0 : 4.0) / speed_at(a + i * h, mid);
        }
        return sum * h / 3.0;
    }

    std::vector<double> curve_breakpoints() const {
        const auto pts = sorted_curve_points();
        const auto [dom_a, dom_b] = curve_domain();
        const double span_len = dom_b - dom_a;
        std::vector<double> bps;
        bps.reserve(pts.size());
        for (const auto& pt : pts) {
            bps.push_back(dom_a + pt.time_norm * span_len);
        }
        return bps;
    }

    double span(double s0, double s1, double mid) const {
        if (s1 < s0) return -span(s1, s0, mid);
        if (has_curve()) {
            std::vector<double> pts = curve_breakpoints();
            pts.push_back(s1);
            std::sort(pts.begin(), pts.end());
            double total = 0.0;
            double a = s0;
            for (double m : pts) {
                if (m > a) {
                    const double b = std::min(m, s1);
                    total += piece(a, b, mid);
                    a = b;
                    if (a >= s1) break;
                }
            }
            return total;
        }
        std::array<double, 5> pts = {in_from, in_to, out_from, out_to, s1};
        std::sort(pts.begin(), pts.end());
        double total = 0.0;
        double a = s0;
        for (double m : pts) {
            if (m > a) {
                const double b = std::min(m, s1);
                total += piece(a, b, mid);
                a = b;
                if (a >= s1) break;
            }
        }
        return total;
    }

    double solve(double a, double b, double time, double mid) const {
        double lo = 0.0, hi = 1.0;
        for (int i = 0; i < 40; ++i) {
            const double m = 0.5 * (lo + hi);
            if (std::abs(span(a, a + (b - a) * m, mid)) < time) {
                lo = m;
            } else {
                hi = m;
            }
        }
        return a + (b - a) * 0.5 * (lo + hi);
    }

    double source(double s0, double dt, double mid) const {
        if (std::abs(dt) < 1e-12) return s0;
        const bool forward = dt > 0.0;
        double left = std::abs(dt);
        double a = s0;
        std::vector<double> stops;
        if (has_curve()) {
            for (double m : curve_breakpoints()) {
                if (forward ? (m > s0) : (m < s0)) stops.push_back(m);
            }
        } else {
            for (double m : {in_from, in_to, out_from, out_to}) {
                if (forward ? (m > s0) : (m < s0)) stops.push_back(m);
            }
        }
        if (forward) {
            std::sort(stops.begin(), stops.end());
        } else {
            std::sort(stops.begin(), stops.end(), std::greater<double>());
        }
        for (double m : stops) {
            const double t = std::abs(span(a, m, mid));
            if (t >= left) return solve(a, m, left, mid);
            left -= t;
            a = m;
        }
        const double v = speed_at(forward ? a + 1e-9 : a - 1e-9, mid);
        return a + (forward ? 1.0 : -1.0) * left * v;
    }

    SpeedRamp mirrored(double length) const {
        if (has_curve()) {
            const auto pts = sorted_curve_points();
            const auto [dom_a, dom_b] = curve_domain();
            SpeedRamp out;
            out.in_from = length - dom_b;
            out.out_to = length - dom_a;
            out.in_to = out.in_from;
            out.out_from = out.in_from;
            std::vector<SpeedCurvePoint> rev(pts.size());
            const size_t n = pts.size();
            for (size_t j = 0; j < n; ++j) {
                rev[j].time_norm = std::clamp(1.0 - pts[n - 1 - j].time_norm, 0.0, 1.0);
                rev[j].speed = pts[n - 1 - j].speed;
                rev[j].smooth = (j + 1 < n) ? pts[n - 2 - j].smooth : pts[0].smooth;
            }
            out.start_speed = rev.front().speed;
            out.end_speed = rev.back().speed;
            out.curve_points = std::move(rev);
            out.preset = preset;
            return out;
        }
        return {
            length - out_to,
            length - out_from,
            length - in_to,
            length - in_from,
            end_speed,
            start_speed
        };
    }

    bool operator==(const SpeedRamp&) const = default;
};

inline std::string normalize_move_mode(const std::string& m) {
    if (m == "out") return "out";
    if (m == "inOut" || m == "in_out") return "inOut";
    return "in";
}

struct ZoomMove {
    std::string mode = "in"; // "in", "out", "inOut" (also reads legacy "in_out")
    std::optional<double> from;
    double p1 = 0.0;
    double p2 = 0.5;
    double p3 = 1.0;
    double p4 = 1.0;
    bool smooth = true;

    void fit(double length) {
        const double L = std::max(0.0, length);
        auto cl = [L](double v) { return std::clamp(v, 0.0, L); };
        p1 = cl(p1);
        p2 = std::max(p1, cl(p2));
        p3 = std::max(p2, cl(p3));
        p4 = std::max(p3, cl(p4));
    }

    void shift(double delta, double length) {
        p1 -= delta; p2 -= delta; p3 -= delta; p4 -= delta;
        fit(length);
    }

    bool operator==(const ZoomMove&) const = default;
};

struct AxisMove {
    std::string mode = "in"; // "in", "out", "inOut" (also reads legacy "in_out")
    double from = 0.0;
    double p1 = 0.0;
    double p2 = 0.5;
    double p3 = 1.0;
    double p4 = 1.0;
    bool smooth = true;

    void fit(double length) {
        const double L = std::max(0.0, length);
        auto cl = [L](double v) { return std::clamp(v, 0.0, L); };
        p1 = cl(p1);
        p2 = std::max(p1, cl(p2));
        p3 = std::max(p2, cl(p3));
        p4 = std::max(p3, cl(p4));
    }

    void shift(double delta, double length) {
        p1 -= delta; p2 -= delta; p3 -= delta; p4 -= delta;
        fit(length);
    }

    bool operator==(const AxisMove&) const = default;
};

struct ClipTransform {
    double scale = 1.0;
    double x = 0.0;
    double y = 0.0;
    double rotation = 0.0; // degrees clockwise
    double scale_x = 1.0;  // independent horizontal scale multiplier
    double scale_y = 1.0;  // independent vertical scale multiplier
    bool flip_h = false;   // horizontal mirror flip
    bool flip_v = false;   // vertical mirror flip
    std::optional<ZoomMove> zoom;
    std::optional<AxisMove> x_move;
    std::optional<AxisMove> y_move;
    nlohmann::json extra_fields = nlohmann::json::object();

    bool fills() const { return scale > 1.001; }

    double clamped_axis(double v) const {
        if (!fills()) return v;
        const double m = (scale - 1.0) * 0.5;
        return std::clamp(v, -m, m);
    }

    void clamp_offsets() {
        if (!fills()) return;
        // Preserve free layout/reframe offsets whenever rotation or non-uniform scaling is active.
        if (std::abs(rotation) > 1e-6 || std::abs(scale_x - 1.0) > 1e-6 || std::abs(scale_y - 1.0) > 1e-6) return;
        x = clamped_axis(x);
        y = clamped_axis(y);
        if (x_move.has_value()) x_move->from = clamped_axis(x_move->from);
        if (y_move.has_value()) y_move->from = clamped_axis(y_move->from);
    }

    void fit(double length) {
        if (zoom.has_value()) zoom->fit(length);
        if (x_move.has_value()) x_move->fit(length);
        if (y_move.has_value()) y_move->fit(length);
    }

    void shift(double delta, double length) {
        if (zoom.has_value()) zoom->shift(delta, length);
        if (x_move.has_value()) x_move->shift(delta, length);
        if (y_move.has_value()) y_move->shift(delta, length);
    }

    bool is_identity() const {
        return std::abs(scale - 1.0) < 1e-6 && std::abs(x) < 1e-6 && std::abs(y) < 1e-6
            && std::abs(rotation) < 1e-6 && std::abs(scale_x - 1.0) < 1e-6 && std::abs(scale_y - 1.0) < 1e-6
            && !flip_h && !flip_v
            && !zoom.has_value() && !x_move.has_value() && !y_move.has_value();
    }

    bool operator==(const ClipTransform&) const = default;
};

struct ClipFxItem {
    std::string id;
    std::string kind; // 44 built-in WGSL FX kinds or declarative FX package id ("directcut.<slug>" / "pkg:<id>")
    bool enabled = true;
    double intensity = 0.5; // 0..1
    std::map<std::string, double> params;

    static const std::vector<std::string>& built_in_kinds() {
        static const std::vector<std::string> kKinds = {
            // 0..17 (Wave 2 baseline)
            "mosaic", "gaussian_blur", "magnifier", "luma_key", "handheld_shake",
            "tilt_shift", "glow", "glitch", "rgb_split", "light_leak",
            "film_grain", "vignette", "duotone", "fisheye", "clarity",
            "posterize", "halation", "sharpen",
            // 18..43 (Wave 3 Phase C: Kinetic Shake, Retro VHS/CRT, Optics, Stylized)
            "impact_shake", "camera_zoom_pulse", "earthquake", "speed_lines",
            "vhs_tape", "crt_scanlines", "old_film", "sepia_vintage", "polaroid_fade", "bad_tv", "chromatic_pulse",
            "radial_blur", "directional_blur", "prism_refraction", "anamorphic_flare", "dreamy_soft", "lens_vignette_warm", "mirror_kaleidoscope",
            "pixel_art", "halftone_dots", "sketch_edges", "thermal_vision", "night_vision", "neon_edges", "emboss", "solarize"
        };
        return kKinds;
    }

    static bool is_valid_package_token(const std::string& tok) {
        if (tok.empty() || tok.size() > 128) return false;
        if (tok.front() == '.' || tok.back() == '.') return false;
        if (tok.find("..") != std::string::npos) return false;
        for (unsigned char ch : tok) {
            const bool ok = (ch >= 'a' && ch <= 'z') ||
                            (ch >= 'A' && ch <= 'Z') ||
                            (ch >= '0' && ch <= '9') ||
                            ch == '_' || ch == '-' || ch == '.';
            if (!ok) return false;
        }
        return true;
    }

    static bool is_package_kind(const std::string& k) {
        if (k.rfind("directcut.", 0) == 0) {
            return is_valid_package_token(k.substr(10));
        }
        if (k.rfind("pkg:", 0) == 0) {
            return is_valid_package_token(k.substr(4));
        }
        return false;
    }

    static bool is_built_in_kind(const std::string& k) {
        for (const auto& s : built_in_kinds()) {
            if (s == k) return true;
        }
        return false;
    }

    static bool is_known_kind(const std::string& k) {
        return is_built_in_kind(k) || is_package_kind(k);
    }

    bool operator==(const ClipFxItem&) const = default;
};

struct KeyframePoint {
    double time = 0.0; // clip-local time in seconds [0..duration]
    double value = 0.0;
    std::string easing = "linear"; // linear|ease_in|ease_out|ease_in_out|bezier
    std::optional<std::array<double, 2>> handle_out; // [dx, dy] normalized in [0..1]
    std::optional<std::array<double, 2>> handle_in;  // [dx, dy] normalized in [0..1]

    static const std::vector<std::string>& valid_properties() {
        static const std::vector<std::string> kProps = {
            "x", "y", "scale", "scale_x", "scale_y", "rotation", "opacity", "volume", "blur"
        };
        return kProps;
    }

    static const std::vector<std::string>& valid_mask_fields() {
        static const std::vector<std::string> kFields = {
            "x", "y", "width", "height", "rotation", "feather", "corners", "erode"
        };
        return kFields;
    }

    static bool is_valid_token(const std::string& tok) {
        if (tok.empty()) return false;
        for (unsigned char ch : tok) {
            if (std::isspace(ch) || ch == '.') return false;
        }
        return true;
    }

    static bool parse_fx_property(const std::string& p, std::string& out_fx_id, std::string& out_param_key) {
        if (p.rfind("fx:", 0) != 0) return false;
        const size_t dot = p.find('.', 3);
        if (dot == std::string::npos) return false;
        std::string fx_id = p.substr(3, dot - 3);
        std::string param_key = p.substr(dot + 1);
        if (!is_valid_token(fx_id) || !is_valid_token(param_key)) return false;
        out_fx_id = std::move(fx_id);
        out_param_key = std::move(param_key);
        return true;
    }

    static bool parse_mask_property(const std::string& p, std::string& out_mask_id, std::string& out_field) {
        if (p.rfind("mask:", 0) != 0) return false;
        const size_t dot = p.find('.', 5);
        if (dot == std::string::npos) return false;
        std::string mask_id = p.substr(5, dot - 5);
        std::string field = p.substr(dot + 1);
        if (!is_valid_token(mask_id)) return false;
        bool field_ok = false;
        for (const auto& f : valid_mask_fields()) {
            if (f == field) { field_ok = true; break; }
        }
        if (!field_ok) return false;
        out_mask_id = std::move(mask_id);
        out_field = std::move(field);
        return true;
    }

    static bool is_valid_property(const std::string& p) {
        for (const auto& s : valid_properties()) {
            if (s == p) return true;
        }
        std::string id, key;
        return parse_fx_property(p, id, key) || parse_mask_property(p, id, key);
    }

    bool operator==(const KeyframePoint&) const = default;
};

struct FlexCrop {
    double top = 0.0;           // 0..0.49
    double bottom = 0.0;        // 0..0.49
    double left = 0.0;          // 0..0.49
    double right = 0.0;         // 0..0.49
    double corner_radius = 0.0; // 0..0.5 normalized to min(w,h)

    bool is_identity() const {
        return top <= 1e-6 && bottom <= 1e-6 && left <= 1e-6 && right <= 1e-6 && corner_radius <= 1e-6;
    }

    bool operator==(const FlexCrop&) const = default;
};

struct BackgroundFill {
    std::string mode = "none"; // none|blur|solid
    double blur_radius = 24.0;
    double dim = 0.25;         // 0..1 darkening factor over blurred background
    RGBA color = RGBA::black();

    bool is_active() const { return mode == "blur" || mode == "solid"; }

    bool operator==(const BackgroundFill&) const = default;
};

struct MulticamAngle {
    int angle_index = 0;
    std::string asset_id;
    std::string name;
    double offset_sec = 0.0;
    double confidence = 1.0;
    bool muted = false;

    bool operator==(const MulticamAngle&) const = default;
};

struct MulticamGroup {
    std::string id;
    std::string name;
    std::string sync_method = "audio"; // timecode|creation_time|audio|manual
    std::vector<MulticamAngle> angles;
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const MulticamGroup&) const = default;
};

// Implemented in native/core/src/keyframes.cpp (de Casteljau exact cubic Bezier split).
void trim_clip_keyframes_head(std::map<std::string, std::vector<KeyframePoint>>& kf_map, double delta_sec, double new_duration);
void trim_clip_keyframes_tail(std::map<std::string, std::vector<KeyframePoint>>& kf_map, double new_duration);
void mirror_clip_keyframes(std::map<std::string, std::vector<KeyframePoint>>& kf_map, double duration);

enum class MaskShape { Rectangle, Circle, Linear, Mirror, Heart, Star };

inline std::string mask_shape_to_string(MaskShape s) {
    switch (s) {
        case MaskShape::Rectangle: return "rectangle";
        case MaskShape::Circle:    return "circle";
        case MaskShape::Linear:    return "linear";
        case MaskShape::Mirror:    return "mirror";
        case MaskShape::Heart:     return "heart";
        case MaskShape::Star:      return "star";
    }
    return "rectangle";
}

inline std::optional<MaskShape> parse_mask_shape_opt(const std::string& raw) {
    std::string k;
    k.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (ch == '_' || ch == '-' || ch == ' ') continue;
        k.push_back(static_cast<char>(std::tolower(ch)));
    }
    if (k == "rectangle" || k == "rect") return MaskShape::Rectangle;
    if (k == "circle" || k == "ellipse") return MaskShape::Circle;
    if (k == "linear")                   return MaskShape::Linear;
    if (k == "mirror")                   return MaskShape::Mirror;
    if (k == "heart")                    return MaskShape::Heart;
    if (k == "star")                     return MaskShape::Star;
    return std::nullopt;
}

inline MaskShape parse_mask_shape(const std::string& raw, MaskShape fallback = MaskShape::Rectangle) {
    return parse_mask_shape_opt(raw).value_or(fallback);
}

enum class MaskBlendMode { Add, Subtract, Intersect };

inline std::string mask_blend_mode_to_string(MaskBlendMode m) {
    switch (m) {
        case MaskBlendMode::Add:       return "add";
        case MaskBlendMode::Subtract:  return "subtract";
        case MaskBlendMode::Intersect: return "intersect";
    }
    return "add";
}

inline std::optional<MaskBlendMode> parse_mask_blend_mode_opt(const std::string& raw) {
    std::string k;
    k.reserve(raw.size());
    for (unsigned char ch : raw) {
        if (ch == '_' || ch == '-' || ch == ' ') continue;
        k.push_back(static_cast<char>(std::tolower(ch)));
    }
    if (k == "add" || k == "union")                 return MaskBlendMode::Add;
    if (k == "subtract" || k == "sub" || k == "diff") return MaskBlendMode::Subtract;
    if (k == "intersect" || k == "intersection")    return MaskBlendMode::Intersect;
    return std::nullopt;
}

inline MaskBlendMode parse_mask_blend_mode(const std::string& raw, MaskBlendMode fallback = MaskBlendMode::Add) {
    return parse_mask_blend_mode_opt(raw).value_or(fallback);
}

struct ClipMaskItem {
    std::string id;
    bool enabled = true;
    MaskShape shape = MaskShape::Rectangle;
    MaskBlendMode mode = MaskBlendMode::Add;
    double x = 0.5;
    double y = 0.5;
    double width = 0.5;
    double height = 0.5;
    double rotation = 0.0;
    double feather = 0.0;
    double corners = 0.0;
    double erode = 0.0;
    bool keep_outside = false;
    double shadow = 0.0;
    bool operator==(const ClipMaskItem&) const = default;
};

struct ClipMask {
    bool on = true;
    double x = 0.5;
    double y = 0.5;
    double width = 0.5;
    double height = 0.5;
    double feather = 0.0;
    double corners = 0.0;
    double shadow = 0.0;
    double rotation = 0.0;      // degrees clockwise (matching Editroom ClipMask.rotation)
    bool keep_outside = false;  // invert mask (matching Editroom ClipMask.keepOutside)
    double erode = 0.0;         // 0..100 inward morphological mask erosion
    bool operator==(const ClipMask&) const = default;
};

struct HueSatShift {
    double hue = 0.0;
    double saturation = 0.0;
    double lightness = 0.0;
    bool is_zero() const {
        return std::abs(hue) < 1e-6 && std::abs(saturation) < 1e-6 && std::abs(lightness) < 1e-6;
    }
    bool operator==(const HueSatShift&) const = default;
};

struct HueSaturation {
    bool on = true;
    std::map<std::string, HueSatShift> shifts;
    bool operator==(const HueSaturation&) const = default;
};

struct LevelsAdjust {
    bool on = true;
    double black = 0.0;
    double white = 255.0;
    /// Photoshop midtones gamma (0.01..9.99, default 1.0; >1 brightens, <1 darkens; matches Editroom LevelsAdjust).
    double midtones = 1.0;

    double gamma() const { return std::clamp(midtones, 0.01, 9.99); }
    bool is_neutral() const {
        return black <= 0.01 && white >= 254.99 && std::abs(gamma() - 1.0) < 0.005;
    }
    double mid_point() const { return black + (white - black) * std::pow(0.5, gamma()); }
    void set_mid_point(double v) {
        if (white <= black) return;
        const double gap = std::min(2.0, (white - black) * 0.25);
        const double clamped = std::clamp(v, black + gap, white - gap);
        if (std::abs(clamped - (black + white) * 0.5) <= 0.5) {
            midtones = 1.0;
            return;
        }
        const double u = (clamped - black) / std::max(white - black, 1e-6);
        midtones = std::clamp(std::log(u) / std::log(0.5), 0.01, 9.99);
    }
    bool operator==(const LevelsAdjust&) const = default;
};

struct DropShadow {
    bool on = true;
    RGBA color = RGBA::black();
    double opacity = 0.6;
    double blur = 14.0;
    double distance = 5.0; // legacy fallback when offsetX/offsetY omitted
    double offset_x = 0.0;
    double offset_y = 5.0;
    bool operator==(const DropShadow&) const = default;
};

struct CaptionStyle {
    double size = 64.0;
    double y = 0.78;
    bool highlight = true;
    std::optional<RGBA> text_color;      // default white {1,1,1,1}
    std::optional<RGBA> highlight_color; // default amber yellow {1.0, 0.86, 0.18, 1.0}
    bool outline = true;                 // Editroom-compatible Bool ("outline": true/false)
    std::optional<double> outline_width; // Extension px width ("outlineWidth": 5.0; 0 when outline==false)
    std::optional<RGBA> outline_color;   // default black {0,0,0,1}

    // Wave 2 (v2.0.0) viral caption template ecosystem (all optional; omitted when default/unset in .room)
    std::optional<std::string> preset;   // 18 viral templates
    std::optional<std::string> motion;   // none|fade_up|pop|word_pop|karaoke_pulse
    std::optional<std::string> anchor;   // 3x3 grid: top_left..bottom_right
    std::optional<bool> pill_bg;
    std::optional<RGBA> pill_color;
    std::optional<double> pill_radius;
    std::optional<bool> bilingual_enabled;
    std::optional<std::map<std::string, std::string>> bilingual_lines;
    std::optional<std::string> translation_fingerprint;
    std::optional<int> max_chars_per_line; // Optional display-column cap per page (12..80; 0/unset = auto 26 portrait / 36 landscape)
    // Open-source OFL Source Han SC typography controls (sparse optional; omitted when unset)
    std::optional<std::string> font_name;
    std::optional<int> font_weight;        // 100..900 variable weight (e.g. 400/500/600/700/900)
    std::optional<double> letter_spacing;  // static tracking in px @ 1080p short edge
    std::optional<TextShadow> shadow;      // custom diffused shadow (e.g. 0px outline MV look)
    std::optional<double> bilingual_scale; // secondary line font ratio (0.45..0.90, default 0.68)
    std::optional<BilingualCaptionStyle> bilingual_style; // v3.1.0 independent secondary style
    std::optional<std::string> ass_path;   // v3.1.0 external .ass file path
    std::optional<int> margin_v;           // v3.1.0 explicit ASS MarginV (0..600)
    std::optional<int> fade_in_ms;         // v3.1.0 ASS fade-in ms
    std::optional<int> fade_out_ms;        // v3.1.0 ASS fade-out ms
    nlohmann::json extra_fields = nlohmann::json::object();
    static const std::vector<std::string>& built_in_presets() {
        static const std::vector<std::string> kPresets = {
            "default", "netflix", "black_bar", "bili", "tiktok_pop", "story_clean", "bold_outline", "bubble_pill",
            "neon_glow", "cinema_gold", "vlog_cream", "podcast_box", "news_ticker", "minimal_gray", "retro_arcade", "pastel_soft",
            "cyber_cyan", "editorial_serif", "cinema_clean", "source_han_modern", "source_han_guofeng", "source_han_mv", "source_han_tech",
            "creator_lower_third", "podcast_voice", "lecture_board", "product_spotlight", "lyric_stage", "documentary_lower", "live_commentary", "minimal_subtitle", "us_shorts_static"
        };
        return kPresets;
    }
    static bool is_known_preset(const std::string& p) { for (const auto& s : built_in_presets()) if (s == p) return true; return false; }

    bool operator==(const CaptionStyle&) const = default;
};

struct CaptionWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
    std::optional<RGBA> color;
    std::optional<int> font_weight;
    std::optional<double> font_scale;
    bool operator==(const CaptionWord&) const = default;
};

struct CaptionStyleRange {
    uint32_t start = 0; // UTF-16 code-unit offsets in [start, end)
    uint32_t end = 0;
    std::optional<RGBA> color;
    std::optional<int> font_weight;
    std::optional<double> font_scale;
    std::optional<std::string> font_name;
    bool operator==(const CaptionStyleRange&) const = default;
};

nlohmann::json caption_style_to_json(const CaptionStyle& style);
CaptionStyle caption_style_from_json(const nlohmann::json& j);
nlohmann::json caption_style_range_to_json(const CaptionStyleRange& range);
CaptionStyleRange caption_style_range_from_json(const nlohmann::json& j);

struct CaptionOverride {
    double time = 0.0;
    std::string text;
    std::optional<std::string> id;
    std::optional<double> end;
    std::optional<std::vector<CaptionWord>> words;
    std::optional<CaptionStyle> style;
    std::vector<CaptionStyleRange> style_ranges;
    nlohmann::json extra_fields = nlohmann::json::object();
    bool operator==(const CaptionOverride&) const = default;
};

struct CaptionTrack {
    bool hidden = false;
    CaptionStyle style;
    std::vector<CaptionOverride> overrides;
    nlohmann::json extra_fields = nlohmann::json::object();
    bool operator==(const CaptionTrack&) const = default;
};

struct VoiceIsolation {
    bool on = true;
    double amount = 100.0;
    // Wave 5 sparse dual-stem separation controls (omitted from .room when unset)
    std::optional<double> vocal_gain;
    std::optional<double> background_gain;
    std::optional<std::string> sep_mode; // "vocals_only"|"remove_vocals"|"custom"
    // Wave 6 / v2.4.0 sparse stem engine selection ("auto"|"bsroformer"|"htdemucs_6stems"|"spleeter"|"dsp"; omitted from .room unless non-empty and != "auto")
    std::optional<std::string> stem_engine;

    static bool is_valid_stem_engine(const std::string& eng) {
        return eng == "auto" || eng == "bsroformer" || eng == "htdemucs_6stems" || eng == "spleeter" || eng == "dsp";
    }

    bool operator==(const VoiceIsolation&) const = default;
};

struct VoiceFxConfig {
    bool enabled = false;
    std::string preset = "none"; // none|chipmunk|robot|telephone|radio|megaphone|deep|echo|cathedral
    double intensity = 1.0;
    double pitch_semitones = 0.0;
    bool one_click_clean = false;

    static const std::vector<std::string>& built_in_presets() {
        static const std::vector<std::string> kPresets = {
            "none", "chipmunk", "robot", "telephone", "radio",
            "megaphone", "deep", "echo", "cathedral"
        };
        return kPresets;
    }

    static bool is_known_preset(const std::string& p) {
        for (const auto& s : built_in_presets()) {
            if (s == p) return true;
        }
        return false;
    }

    bool is_default() const {
        return !enabled && (preset.empty() || preset == "none") &&
               std::abs(intensity - 1.0) < 1e-6 &&
               std::abs(pitch_semitones) < 1e-6 &&
               !one_click_clean;
    }

    bool operator==(const VoiceFxConfig&) const = default;
};

struct StabilizeConfig {
    bool enabled = false;
    double smoothness = 0.5;
    double max_zoom = 1.25;
    std::string method = "similarity"; // "translation" | "similarity" | "affine"
    std::optional<std::string> cache_key;

    bool is_default() const {
        return !enabled && !cache_key.has_value() &&
               std::abs(smoothness - 0.5) < 1e-6 &&
               std::abs(max_zoom - 1.25) < 1e-6 &&
               method == "similarity";
    }

    bool operator==(const StabilizeConfig&) const = default;
};

struct EnhanceConfig {
    bool enabled = false;
    double strength = 0.7;
    int max_long_edge = 2560;
    int max_short_edge = 1440;
    std::string mode = "auto";

    bool is_default() const {
        return !enabled &&
               std::abs(strength - 0.7) < 1e-6 &&
               max_long_edge == 2560 &&
               max_short_edge == 1440 &&
               mode == "auto";
    }

    bool operator==(const EnhanceConfig&) const = default;
};

struct ChromaKey {
    bool on = true;
    bool blue = false;
    double threshold = 40.0;
    double feather = 10.0;
    // Wave 5 V2 sparse optional fields (omitted from .room when unset/default)
    std::optional<bool> auto_pick;
    std::optional<RGBA> key_color;
    std::optional<double> spill;
    std::optional<double> clip_black;
    std::optional<double> clip_white;
    std::optional<double> shadows;
    std::optional<double> restore;
    std::optional<bool> view_matte;
    bool operator==(const ChromaKey&) const = default;
};

struct PortraitMatte {
    bool on = false;
    std::string mode = "cutout"; // "cutout" | "text_behind"
    double threshold = 50.0;     // 0..100
    double feather = 15.0;       // 0..100
    double erode = 0.0;          // -50..50 (+shrinks edge to remove halo, -expands)
    // Wave 5 sparse subject type ("person" | "object"; omitted from .room unless non-empty and != "person")
    std::optional<std::string> subject_type;
    bool operator==(const PortraitMatte&) const = default;
};

struct MattePointPrompt {
    double x = 0.5;
    double y = 0.5;
    bool positive = true;
    bool operator==(const MattePointPrompt&) const = default;
};

struct MatteTrackKeyframe {
    double time = 0.0; // clip-local seconds >= 0
    double x = 0.5;    // normalized [0..1]
    double y = 0.5;    // normalized [0..1]
    bool operator==(const MatteTrackKeyframe&) const = default;
};

struct InteractiveMattePointTrack {
    bool positive = true;
    std::vector<MatteTrackKeyframe> keyframes;
    bool operator==(const InteractiveMattePointTrack&) const = default;
};

struct InteractiveMatteConfig {
    bool enabled = false;
    std::vector<MattePointPrompt> points;
    std::vector<InteractiveMattePointTrack> point_tracks;
    double feather = 8.0;
    double erode = 0.0;
    bool invert = false;
    std::string engine = "auto"; /* auto|slimsam|geodesic */

    static bool is_valid_engine(const std::string& eng) {
        return eng == "auto" || eng == "slimsam" || eng == "geodesic";
    }

    bool has_point_tracks() const {
        for (const auto& tr : point_tracks) {
            if (!tr.keyframes.empty()) return true;
        }
        return false;
    }

    bool is_active() const {
        return enabled && (!points.empty() || has_point_tracks());
    }

    std::vector<MattePointPrompt> evaluate_points_at(double clip_local_sec) const {
        if (!has_point_tracks()) {
            return points;
        }
        const double t = std::isfinite(clip_local_sec) ? clip_local_sec : 0.0;
        std::vector<MattePointPrompt> out;
        out.reserve(point_tracks.size());
        for (const auto& tr : point_tracks) {
            if (tr.keyframes.empty()) continue;
            auto eval_sorted = [&](const std::vector<MatteTrackKeyframe>& kfs) -> MattePointPrompt {
                if (kfs.size() == 1 || t <= kfs.front().time) {
                    const double px = std::isfinite(kfs.front().x) ? std::clamp(kfs.front().x, 0.0, 1.0) : 0.5;
                    const double py = std::isfinite(kfs.front().y) ? std::clamp(kfs.front().y, 0.0, 1.0) : 0.5;
                    return {px, py, tr.positive};
                }
                if (t >= kfs.back().time) {
                    const double px = std::isfinite(kfs.back().x) ? std::clamp(kfs.back().x, 0.0, 1.0) : 0.5;
                    const double py = std::isfinite(kfs.back().y) ? std::clamp(kfs.back().y, 0.0, 1.0) : 0.5;
                    return {px, py, tr.positive};
                }
                const auto it = std::lower_bound(
                    kfs.begin(), kfs.end(), t,
                    [](const MatteTrackKeyframe& kf, double tv) { return kf.time < tv; }
                );
                if (it == kfs.begin()) {
                    const double px = std::isfinite(it->x) ? std::clamp(it->x, 0.0, 1.0) : 0.5;
                    const double py = std::isfinite(it->y) ? std::clamp(it->y, 0.0, 1.0) : 0.5;
                    return {px, py, tr.positive};
                }
                if (it == kfs.end()) {
                    const double px = std::isfinite(kfs.back().x) ? std::clamp(kfs.back().x, 0.0, 1.0) : 0.5;
                    const double py = std::isfinite(kfs.back().y) ? std::clamp(kfs.back().y, 0.0, 1.0) : 0.5;
                    return {px, py, tr.positive};
                }
                const auto prev = std::prev(it);
                const double dt = it->time - prev->time;
                if (dt <= 1e-12) {
                    const double px = std::isfinite(it->x) ? std::clamp(it->x, 0.0, 1.0) : 0.5;
                    const double py = std::isfinite(it->y) ? std::clamp(it->y, 0.0, 1.0) : 0.5;
                    return {px, py, tr.positive};
                }
                const double alpha = std::clamp((t - prev->time) / dt, 0.0, 1.0);
                const double x0 = std::isfinite(prev->x) ? std::clamp(prev->x, 0.0, 1.0) : 0.5;
                const double y0 = std::isfinite(prev->y) ? std::clamp(prev->y, 0.0, 1.0) : 0.5;
                const double x1 = std::isfinite(it->x) ? std::clamp(it->x, 0.0, 1.0) : 0.5;
                const double y1 = std::isfinite(it->y) ? std::clamp(it->y, 0.0, 1.0) : 0.5;
                return {
                    std::clamp(x0 + (x1 - x0) * alpha, 0.0, 1.0),
                    std::clamp(y0 + (y1 - y0) * alpha, 0.0, 1.0),
                    tr.positive
                };
            };
            const bool sorted = std::is_sorted(
                tr.keyframes.begin(), tr.keyframes.end(),
                [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) { return a.time < b.time; }
            );
            if (sorted) {
                out.push_back(eval_sorted(tr.keyframes));
            } else {
                std::vector<MatteTrackKeyframe> tmp = tr.keyframes;
                std::stable_sort(tmp.begin(), tmp.end(), [](const MatteTrackKeyframe& a, const MatteTrackKeyframe& b) {
                    return a.time < b.time;
                });
                out.push_back(eval_sorted(tmp));
            }
        }
        return out;
    }

    bool operator==(const InteractiveMatteConfig&) const = default;
};

/// Source color encoding detected from footage metadata (matching Editroom SourceColor.swift).
enum class SourceColorSpace {
    Standard,   // Rec.709 / sRGB
    HLG,        // BT.2100 HLG (iPhone HDR / Dolby Vision 8.4)
    PQ,         // SMPTE ST.2084 HDR10
    AppleLog,   // iPhone 15/16 Pro Apple Log (Rec.2020 primaries)
    AppleLog2   // iPhone 17 Pro Apple Log 2 (Apple Wide Gamut primaries)
};

inline std::string source_color_to_string(SourceColorSpace cs) {
    switch (cs) {
        case SourceColorSpace::HLG:       return "hlg";
        case SourceColorSpace::PQ:        return "pq";
        case SourceColorSpace::AppleLog:  return "appleLog";
        case SourceColorSpace::AppleLog2: return "appleLog2";
        case SourceColorSpace::Standard:
        default:                          return "standard";
    }
}

inline SourceColorSpace parse_source_color(const std::string& s) {
    std::string low = s;
    for (char& ch : low) {
        if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (low == "hlg" || low == "bt2100_hlg" || low == "arib-std-b67") return SourceColorSpace::HLG;
    if (low == "pq" || low == "hdr10" || low == "smpte2084") return SourceColorSpace::PQ;
    if (low == "applelog2" || low == "apple_log2" || low == "apple-log2" || low == "apple_log_2") return SourceColorSpace::AppleLog2;
    if (low == "applelog" || low == "apple_log" || low == "apple-log") return SourceColorSpace::AppleLog;
    return SourceColorSpace::Standard;
}

enum class MediaKind { Video, Audio, Image };

struct MediaAsset {
    std::string id;
    std::string path;
    std::optional<std::string> relative_path;
    std::optional<std::string> playable_path;
    std::string name;
    MediaKind kind = MediaKind::Video;
    double duration = 0.0;
    int width = 0;
    int height = 0;
    double fps = 30.0;
    bool has_audio = false;
    SourceColorSpace source_color = SourceColorSpace::Standard;
    std::optional<std::string> bookmark_base64; // Passthrough preservation for macOS .room files
    std::optional<std::string> proxy_path;      // Wave 5 sparse proxy file path ("proxyPath")
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const MediaAsset&) const = default;
};

struct AssetCaptionFix {
    double start = 0.0;
    std::string text;
    std::optional<bool> merged;
    bool operator==(const AssetCaptionFix&) const = default;
};

struct Marker {
    std::string id;
    double time = 0.0;
    std::string name;
    std::string tint = "yellow";
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const Marker&) const = default;
};

struct MediaFolder {
    std::string id;
    std::string name;
    std::vector<std::string> asset_ids;
    std::optional<std::string> disk_path; // Optional bound filesystem directory for two-way sync (`diskPath`)
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const MediaFolder&) const = default;
};

struct MagicHistoryEntry {
    std::string id;
    double time = 0.0;
    std::string prompt;
    std::string mode;
    std::string summary;
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const MagicHistoryEntry&) const = default;
};

struct Clip {
    std::string id;
    std::string track_id;
    ClipKind kind = ClipKind::Video;
    std::optional<std::string> asset_id;
    double start = 0.0;
    double duration = 0.0;
    double source_start = 0.0;
    double speed = 1.0;
    bool preserve_pitch = true;
    double fade_in = 0.0;
    double fade_out = 0.0;
    std::optional<FadeCurve> fade_in_curve;
    std::optional<FadeCurve> fade_out_curve;
    double gain_db = 0.0;
    std::optional<std::string> link_id;
    RGBA color = RGBA::default_solid();
    TextStyle text;
    std::optional<ColorGrade> grade;
    std::optional<ClipTransform> transform;
    std::optional<Transition> transition_in;
    std::optional<bool> freeze;
    std::optional<bool> reversed;
    std::optional<SpeedRamp> ramp;
    std::optional<bool> captioned;
    std::optional<ClipMask> mask;
    std::optional<HueSaturation> hue_saturation;
    std::optional<LevelsAdjust> levels;
    std::optional<DropShadow> drop_shadow;
    std::optional<ChromaKey> green_screen;
    std::optional<PortraitMatte> portrait_matte;
    std::optional<VoiceIsolation> voice_isolation;
    // Wave 2 (v2.0.0) optional extensions (omitted from .room when unset)
    std::optional<std::vector<ClipFxItem>> fx_stack;
    std::optional<std::map<std::string, std::vector<KeyframePoint>>> keyframes;
    std::optional<FlexCrop> flex_crop;
    std::optional<BackgroundFill> background_fill;
    std::optional<std::string> multicam_group_id;
    std::optional<int> multicam_angle_index;
    std::optional<std::string> ffmpeg_vf; // per-clip libavfilter video filtergraph / preset
    std::optional<std::string> ffmpeg_af; // per-clip libavfilter audio filtergraph / preset
    // Wave 3 Phase A optional extensions (omitted from .room when unset)
    std::optional<ShapeStyle> shape;
    std::optional<ClipMotion> motion;
    // Wave 3 Phase B optional extension (omitted from .room when unset)
    std::optional<TransitionClipStyle> transition_clip;
    // Wave 4 Phase B optional extension (omitted from .room when Normal/unset)
    std::optional<BlendMode> blend_mode;
    // Wave 5 optional extensions (omitted from .room when unset/default)
    std::optional<std::vector<ClipMaskItem>> masks;
    std::optional<StabilizeConfig> stabilize;
    std::optional<EnhanceConfig> enhance;
    std::optional<VoiceFxConfig> voice_fx;
    // Wave 6 optional extensions (omitted from .room when unset/default)
    std::optional<InteractiveMatteConfig> interactive_matte;
    // DirectCut v2.0.0 optional studio link metadata (omitted from .room/.dcut when unset)
    std::optional<std::string> studio_shot_id; // JSON key: "studioShotId"
    std::optional<std::string> studio_take_id; // JSON key: "studioTakeId"
    nlohmann::json extra_fields = nlohmann::json::object();

    std::vector<ClipMaskItem> effective_masks() const {
        if (masks.has_value() && !masks->empty()) {
            return *masks;
        }
        if (mask.has_value()) {
            ClipMaskItem item;
            item.id = "legacy";
            item.enabled = mask->on;
            item.shape = MaskShape::Rectangle;
            item.mode = MaskBlendMode::Add;
            item.x = mask->x;
            item.y = mask->y;
            item.width = mask->width;
            item.height = mask->height;
            item.rotation = mask->rotation;
            item.feather = mask->feather;
            item.corners = mask->corners;
            item.erode = mask->erode;
            item.keep_outside = mask->keep_outside;
            item.shadow = mask->shadow;
            return {item};
        }
        return {};
    }

    double end() const { return start + duration; }
    bool is_freeze() const { return freeze.value_or(false); }
    bool is_reversed() const { return reversed.value_or(false); }
    BlendMode effective_blend_mode() const { return blend_mode.value_or(BlendMode::Normal); }
    bool is_transformable() const { return kind == ClipKind::Video || kind == ClipKind::Image || kind == ClipKind::Solid || kind == ClipKind::Shape; }
    bool plays_source() const { return clip_uses_source(kind) && !is_freeze(); }
    bool is_ramped() const { return ramp.has_value() && plays_source(); }

    double source_time_at(double t) const {
        if (ramp.has_value() && plays_source()) {
            return ramp->source(source_start, t - start, speed);
        }
        return source_start + (t - start) * speed;
    }

    double timeline_time_for_source(double src_t) const {
        if (ramp.has_value() && plays_source()) {
            if (src_t >= source_start) return start + ramp->span(source_start, src_t, speed);
            return start - ramp->span(src_t, source_start, speed);
        }
        return start + (src_t - source_start) / std::max(0.05, speed);
    }

    double source_length() const {
        if (!is_ramped()) return duration * speed;
        return source_time_at(end()) - source_start;
    }

    void clamp_fades() {
        fade_in = std::min(std::max(0.0, fade_in), duration);
        fade_out = std::min(std::max(0.0, fade_out), duration - fade_in);
    }

    void trim_head_to(double t) {
        const double d = t - start;
        const double new_source = source_time_at(t);
        start = t;
        duration -= d;
        if (plays_source()) source_start = std::max(0.0, new_source);
        if (transform.has_value()) transform->shift(d, duration);
        if (keyframes.has_value()) {
            trim_clip_keyframes_head(*keyframes, d, duration);
            if (keyframes->empty()) keyframes.reset();
        }
        clamp_fades();
    }

    void trim_tail_to(double t) {
        duration = t - start;
        if (transform.has_value()) transform->fit(duration);
        if (keyframes.has_value()) {
            trim_clip_keyframes_tail(*keyframes, duration);
            if (keyframes->empty()) keyframes.reset();
        }
        clamp_fades();
    }

    /// Returns a reversed copy of this clip matching Editroom `Clip.reversedFrom` & `reverse_clip` semantics:
    /// flips `reversed`, mirrors `source_start` and `SpeedRamp` against `asset_duration`, and swaps fade-in/out.
    Clip reversed_from(double asset_duration) const {
        Clip out = *this;
        const bool next_rev = !is_reversed();
        if (next_rev) out.reversed = true;
        else out.reversed.reset();
        if (plays_source() && asset_duration > 0.0) {
            out.source_start = std::clamp(asset_duration - (source_start + source_length()), 0.0, asset_duration);
            if (out.ramp.has_value()) {
                out.ramp = out.ramp->mirrored(asset_duration);
            }
        }
        if (out.keyframes.has_value()) {
            mirror_clip_keyframes(*out.keyframes, duration);
        }
        if (out.stabilize.has_value()) {
            out.stabilize->cache_key.reset();
        }
        std::swap(out.fade_in, out.fade_out);
        std::swap(out.fade_in_curve, out.fade_out_curve);
        out.clamp_fades();
        return out;
    }

    bool operator==(const Clip&) const = default;
};

/// Wave 4 Phase B: Independent sequence inside a multi-timeline project (Scheme A).
struct TimelineSequence {
    std::string id;
    std::string name;
    int width = 1920;
    int height = 1080;
    double fps = 30.0;
    std::optional<bool> hdr;
    std::optional<bool> frame_quantize;
    std::optional<bool> magnetic_timeline;
    std::optional<bool> linkage;
    std::vector<Track> video_tracks;
    std::vector<Track> audio_tracks;
    std::vector<Clip> clips;
    std::optional<std::vector<Marker>> markers;
    std::optional<double> in_point;
    std::optional<double> out_point;
    std::optional<CaptionTrack> captions;
    nlohmann::json extra_fields = nlohmann::json::object();

    double duration() const {
        double max_end = 0.0;
        for (const auto& c : clips) max_end = std::max(max_end, c.end());
        return max_end;
    }

    bool operator==(const TimelineSequence&) const = default;
};

struct Project {
    int width = 1920;
    int height = 1080;
    double fps = 30.0;
    std::optional<bool> hdr;
    bool settings_locked = false;
    std::vector<Track> video_tracks;
    std::vector<Track> audio_tracks;
    std::vector<Clip> clips;
    std::vector<MediaAsset> assets;
    std::optional<std::string> export_name;
    std::optional<std::string> export_dir;
    std::optional<std::vector<Marker>> markers;
    std::optional<double> in_point;
    std::optional<double> out_point;
    std::optional<CaptionTrack> captions;
    std::optional<std::vector<MediaFolder>> folders;
    std::optional<std::vector<std::string>> hidden_media;
    std::optional<std::map<std::string, std::string>> caption_fixes;
    /// Original Editroom per-asset word-level caption fixes (`[AssetUUID: [CaptionFix]]`) preserved losslessly.
    std::optional<std::map<std::string, std::vector<AssetCaptionFix>>> asset_caption_fixes;
    std::optional<std::vector<MagicHistoryEntry>> magic_history;
    std::optional<std::vector<MulticamGroup>> multicam_groups;
    std::optional<std::string> master_ffmpeg_vf;       // project master FFmpeg VF (e.g. "none" or filtergraph)
    std::optional<std::string> master_ffmpeg_af;       // project master FFmpeg AF (e.g. "none" or filtergraph)
    std::optional<std::string> subtitle_render_engine; // ""|"native"|"ffmpeg_ass"
    // Wave 4A sparse timeline behavior flags (omitted from .room/.dcut when at defaults)
    std::optional<bool> frame_quantize;    // effective default true (serialized only when false)
    std::optional<bool> magnetic_timeline; // effective default false (serialized only when true)
    std::optional<bool> linkage;           // effective default true (serialized only when false)
    // Wave 4B sparse multi-timeline sequences (serialized ONLY when timelines->size() >= 2)
    std::optional<std::vector<TimelineSequence>> timelines;
    std::optional<std::string> active_timeline_id;
    // Wave 5 sparse proxy toggle (serialized ONLY when true)
    std::optional<bool> proxy_enabled;
    // DirectCut v2.0.0 optional link to sibling DirectStudio project (.dstudio; prefer relative path)
    std::optional<std::string> studio_project_path; // JSON key: "studioProjectPath"
    nlohmann::json extra_fields = nlohmann::json::object();

    static Project make_default() {
        Project p;
        p.video_tracks = {Track::make(TrackKind::Video), Track::make(TrackKind::Video)};
        p.audio_tracks = {Track::make(TrackKind::Audio), Track::make(TrackKind::Audio)};
        return p;
    }

    bool is_frame_quantize() const { return frame_quantize.value_or(true); }
    bool is_magnetic_timeline() const { return magnetic_timeline.value_or(false); }
    bool is_linkage() const { return linkage.value_or(true); }
    bool is_proxy_enabled() const { return proxy_enabled.value_or(false); }

    double snap_frame(double t) const {
        if (!std::isfinite(t) || t <= 0.0) return 0.0;
        if (!is_frame_quantize()) return t;
        return snap_to_frame(t, fps);
    }

    const MediaAsset* find_asset(const std::string& id) const {
        for (const auto& a : assets) {
            if (a.id == id) return &a;
        }
        return nullptr;
    }

    const Clip* find_clip(const std::string& id) const {
        for (const auto& c : clips) {
            if (c.id == id) return &c;
        }
        return nullptr;
    }

    Clip* find_clip_mut(const std::string& id) {
        for (auto& c : clips) {
            if (c.id == id) return &c;
        }
        return nullptr;
    }

    std::string clip_name(const Clip& c) const {
        if (c.asset_id.has_value()) {
            if (const auto* a = find_asset(*c.asset_id)) return a->name;
        }
        if (c.kind == ClipKind::Text) return c.text.text.empty() ? "Title" : c.text.text;
        if (c.kind == ClipKind::Solid) return "Solid";
        if (c.kind == ClipKind::Shape) return c.shape.has_value() && !c.shape->kind.empty() ? ("Shape: " + c.shape->kind) : "Shape";
        if (c.kind == ClipKind::Transition) {
            const TransitionKind tk = c.transition_clip.has_value() ? c.transition_clip->kind : TransitionKind::Dissolve;
            return "Transition: " + transition_kind_to_string(tk);
        }
        return "Clip";
    }

    std::string track_name(const std::string& track_id) const {
        for (size_t i = 0; i < video_tracks.size(); ++i) {
            if (video_tracks[i].id == track_id) return "V" + std::to_string(i + 1);
        }
        for (size_t i = 0; i < audio_tracks.size(); ++i) {
            if (audio_tracks[i].id == track_id) return "A" + std::to_string(i + 1);
        }
        return "?";
    }

    bool is_track_locked(const std::string& track_id) const {
        for (const auto& t : video_tracks) if (t.id == track_id) return t.locked;
        for (const auto& t : audio_tracks) if (t.id == track_id) return t.locked;
        return false;
    }

    std::set<std::string> linked_ids(const std::set<std::string>& seed) const {
        std::set<std::string> out = seed;
        std::set<std::string> links;
        for (const auto& c : clips) {
            if (seed.count(c.id) && c.link_id.has_value()) links.insert(*c.link_id);
        }
        if (!links.empty()) {
            for (const auto& c : clips) {
                if (c.link_id.has_value() && links.count(*c.link_id)) out.insert(c.id);
            }
        }
        return out;
    }

    std::set<std::string> unlocked_ids(const std::set<std::string>& ids) const {
        std::set<std::string> out;
        for (const auto& c : clips) {
            if (ids.count(c.id) && !is_track_locked(c.track_id)) out.insert(c.id);
        }
        return out;
    }

    std::optional<std::string> free_track(TrackKind kind, double start, double dur, bool skip_first = false) const {
        const auto& list = (kind == TrackKind::Video) ? video_tracks : audio_tracks;
        const size_t begin = skip_first ? 1 : 0;
        for (size_t i = begin; i < list.size(); ++i) {
            if (list[i].locked) continue;
            bool busy = false;
            for (const auto& c : clips) {
                if (c.track_id == list[i].id && c.start < start + dur - 1e-6 && c.end() > start + 1e-6) {
                    busy = true;
                    break;
                }
            }
            if (!busy) return list[i].id;
        }
        return std::nullopt;
    }

    /// Overwrites / splits underlying clips on the same track covered by `keeping` (matching Editroom resolveOverlaps).
    /// When a linked video clip is trimmed, split, or completely overwritten by a same-track keeper,
    /// its linked audio clip (if not in `keeping` and on an unlocked track) is trimmed, split with paired linkIDs,
    /// or deleted in lockstep so no orphan audio remains.
    void resolve_overlaps(const std::set<std::string>& keeping) {
        std::vector<Clip> keepers;
        for (const auto& c : clips) {
            if (keeping.count(c.id)) keepers.push_back(c);
        }
        if (keepers.empty()) return;

        const double min_dur = 1.0 / std::max(1.0, fps);
        auto subtract_intervals = [&](double s0, double s1, const std::vector<std::pair<double, double>>& cuts) {
            std::vector<std::pair<double, double>> spans = {{s0, s1}};
            for (const auto& cut_iv : cuts) {
                if (cut_iv.second <= cut_iv.first + 1e-6) continue;
                std::vector<std::pair<double, double>> next_spans;
                for (const auto& sp : spans) {
                    if (cut_iv.second <= sp.first + 1e-6 || cut_iv.first >= sp.second - 1e-6) {
                        next_spans.push_back(sp);
                    } else {
                        if (cut_iv.first - sp.first >= min_dur) next_spans.push_back({sp.first, cut_iv.first});
                        if (sp.second - cut_iv.second >= min_dur) next_spans.push_back({cut_iv.second, sp.second});
                    }
                }
                spans = std::move(next_spans);
                if (spans.empty()) break;
            }
            return spans;
        };

        // Pass 1: Detect same-track overlaps on linked non-audio clips so linked audio partners
        // receive the exact same cut intervals and paired split link_ids.
        struct LinkedSplitSpan {
            double start = 0.0;
            double end = 0.0;
            std::string link_id;
        };
        std::map<std::string, std::vector<std::pair<double, double>>> linked_audio_cuts;
        std::map<std::string, std::vector<LinkedSplitSpan>> linked_split_map;

        for (const auto& c : clips) {
            if (keeping.count(c.id) || c.kind == ClipKind::Audio || c.kind == ClipKind::Transition || !c.link_id.has_value() || is_track_locked(c.track_id)) continue;
            std::vector<std::pair<double, double>> cuts;
            for (const auto& k : keepers) {
                if (k.track_id != c.track_id || k.kind == ClipKind::Transition) continue;
                const double ov_a = std::max(c.start, k.start);
                const double ov_b = std::min(c.end(), k.end());
                if (ov_b > ov_a + 1e-6) cuts.push_back({ov_a, ov_b});
            }
            if (cuts.empty()) continue;

            const std::string& orig_link = *c.link_id;
            auto& dst_cuts = linked_audio_cuts[orig_link];
            dst_cuts.insert(dst_cuts.end(), cuts.begin(), cuts.end());

            const auto spans = subtract_intervals(c.start, c.end(), cuts);
            auto& split_entries = linked_split_map[orig_link];
            split_entries.clear();
            for (size_t si = 0; si < spans.size(); ++si) {
                const std::string piece_link = (si == 0) ? orig_link : generate_uuid();
                split_entries.push_back({spans[si].first, spans[si].second, piece_link});
            }
        }

        // Pass 2: Apply same-track and propagated linked-audio interval subtractions to all non-keepers.
        std::vector<Clip> next;
        next.reserve(clips.size() + 4);
        std::set<std::string> touched_links;
        for (const auto& kv : linked_audio_cuts) touched_links.insert(kv.first);

        for (const auto& c : clips) {
            if (keeping.count(c.id)) {
                next.push_back(c);
                continue;
            }
            if (is_track_locked(c.track_id)) {
                next.push_back(c);
                continue;
            }
            std::vector<std::pair<double, double>> cuts;
            for (const auto& k : keepers) {
                if (k.track_id == c.track_id && (k.kind == ClipKind::Transition) == (c.kind == ClipKind::Transition)) {
                    cuts.push_back({k.start, k.end()});
                }
            }
            const bool linked_from_video =
                (c.kind == ClipKind::Audio && c.link_id.has_value() && !is_track_locked(c.track_id) &&
                 linked_audio_cuts.count(*c.link_id) > 0);
            if (linked_from_video) {
                const auto& extra = linked_audio_cuts[*c.link_id];
                cuts.insert(cuts.end(), extra.begin(), extra.end());
            }

            if (cuts.empty()) {
                next.push_back(c);
                continue;
            }

            const auto spans = subtract_intervals(c.start, c.end(), cuts);
            for (size_t si = 0; si < spans.size(); ++si) {
                Clip piece = c;
                if (si > 0) {
                    piece.id = generate_uuid();
                    piece.transition_in.reset();
                }

                if (c.link_id.has_value() && linked_split_map.count(*c.link_id) > 0) {
                    const auto& split_entries = linked_split_map[*c.link_id];
                    std::optional<std::string> matched_link;
                    for (const auto& se : split_entries) {
                        const double ov = std::min(spans[si].second, se.end) - std::max(spans[si].first, se.start);
                        if (ov >= min_dur * 0.5) {
                            matched_link = se.link_id;
                            break;
                        }
                    }
                    if (matched_link.has_value()) {
                        piece.link_id = *matched_link;
                        touched_links.insert(*matched_link);
                    } else {
                        piece.link_id.reset();
                    }
                } else if (si > 0) {
                    piece.link_id.reset();
                }

                if (spans[si].first > c.start + 1e-6) piece.trim_head_to(spans[si].first);
                if (spans[si].second < piece.end() - 1e-6) piece.trim_tail_to(spans[si].second);
                if (piece.duration >= min_dur * 0.5) next.push_back(std::move(piece));
            }
        }

        // Pass 3: Resolve any same-track overlaps among keepers themselves (later keeper wins)
        // so that all unlocked tracks strictly satisfy pairwise disjointness on return.
        bool keeper_overlap = false;
        for (size_t i = 0; i < next.size() && !keeper_overlap; ++i) {
            if (!keeping.count(next[i].id) || is_track_locked(next[i].track_id)) continue;
            for (size_t j = i + 1; j < next.size(); ++j) {
                if (!keeping.count(next[j].id) || next[j].track_id != next[i].track_id ||
                    (next[j].kind == ClipKind::Transition) != (next[i].kind == ClipKind::Transition)) continue;
                if (std::min(next[i].end(), next[j].end()) > std::max(next[i].start, next[j].start) + 1e-6) {
                    keeper_overlap = true;
                    break;
                }
            }
        }
        if (keeper_overlap) {
            std::vector<Clip> resolved;
            resolved.reserve(next.size());
            for (size_t i = 0; i < next.size(); ++i) {
                const auto& c = next[i];
                if (!keeping.count(c.id) || is_track_locked(c.track_id)) {
                    resolved.push_back(c);
                    continue;
                }
                std::vector<std::pair<double, double>> k_cuts;
                for (size_t j = i + 1; j < next.size(); ++j) {
                    if (keeping.count(next[j].id) && next[j].track_id == c.track_id &&
                        (next[j].kind == ClipKind::Transition) == (c.kind == ClipKind::Transition)) {
                        const double ov_a = std::max(c.start, next[j].start);
                        const double ov_b = std::min(c.end(), next[j].end());
                        if (ov_b > ov_a + 1e-6) k_cuts.push_back({ov_a, ov_b});
                    }
                }
                if (k_cuts.empty()) {
                    resolved.push_back(c);
                    continue;
                }
                if (c.link_id.has_value()) touched_links.insert(*c.link_id);
                const auto spans = subtract_intervals(c.start, c.end(), k_cuts);
                for (size_t si = 0; si < spans.size(); ++si) {
                    Clip piece = c;
                    if (si > 0) {
                        piece.id = generate_uuid();
                        piece.transition_in.reset();
                        piece.link_id.reset();
                    }
                    if (spans[si].first > c.start + 1e-6) piece.trim_head_to(spans[si].first);
                    if (spans[si].second < piece.end() - 1e-6) piece.trim_tail_to(spans[si].second);
                    if (piece.duration >= min_dur * 0.5) resolved.push_back(std::move(piece));
                }
            }
            next = std::move(resolved);
        }

        // Clean up any dangling single-member link_id created during overlap resolution (e.g. locked audio track).
        if (!touched_links.empty()) {
            std::map<std::string, int> link_counts;
            for (const auto& c : next) {
                if (c.link_id.has_value() && touched_links.count(*c.link_id) > 0) {
                    link_counts[*c.link_id] += 1;
                }
            }
            for (auto& c : next) {
                if (c.link_id.has_value() && touched_links.count(*c.link_id) > 0 && link_counts[*c.link_id] < 2) {
                    c.link_id.reset();
                }
            }
        }

        clips = std::move(next);
    }

    double duration() const {
        double max_end = 0.0;
        for (const auto& c : clips) {
            max_end = std::max(max_end, c.end());
        }
        return max_end;
    }

    /// Removes missing asset references from folders and deletes empty folders (matching Editroom `pruneFolders`).
    size_t prune_folders() {
        if (!folders.has_value()) return 0;
        std::set<std::string> valid_assets;
        for (const auto& a : assets) valid_assets.insert(a.id);
        const size_t before = folders->size();
        for (auto& f : *folders) {
            f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(), [&](const std::string& aid) {
                return valid_assets.count(aid) == 0;
            }), f.asset_ids.end());
        }
        folders->erase(std::remove_if(folders->begin(), folders->end(), [](const MediaFolder& f) {
            return f.asset_ids.empty();
        }), folders->end());
        const size_t pruned = before - folders->size();
        if (folders->empty()) folders.reset();
        return pruned;
    }

    /// Returns a new Project cropped to timeline window `[range_start, range_end]`, shifted to start at 0.0.
    /// Accurately trims overlapping clips (preserving SpeedRamp, ZoomMove/AxisMove curves & fades), markers, and captions.
    Project cropped_to(double range_start, double range_end) const {
        const double s0 = std::max(0.0, range_start);
        const double s1 = std::max(s0, range_end);
        const double min_dur = 1.0 / std::max(1.0, fps);

        Project out = *this;
        out.clips.clear();
        out.in_point.reset();
        out.out_point.reset();
        out.timelines.reset();
        out.active_timeline_id.reset();

        if (s1 > s0 + 1e-6) {
            for (const auto& orig : clips) {
                if (orig.end() <= s0 + 1e-6 || orig.start >= s1 - 1e-6) continue;
                Clip c = orig;
                const double ov_s = std::max(c.start, s0);
                const double ov_e = std::min(c.end(), s1);
                if (ov_e - ov_s < min_dur * 0.5) continue;
                if (ov_s > c.start + 1e-6) {
                    c.trim_head_to(ov_s);
                    c.transition_in.reset();
                }
                if (ov_e < c.end() - 1e-6) {
                    c.trim_tail_to(ov_e);
                }
                c.start = std::max(0.0, c.start - s0);
                if (c.duration >= min_dur * 0.5) {
                    out.clips.push_back(std::move(c));
                }
            }
        }

        // Clear orphaned single-member link_id when a clip's linked partner was cropped out of range (matches TS cropProjectToRange).
        {
            std::map<std::string, int> link_counts;
            for (const auto& c : out.clips) {
                if (c.link_id.has_value()) link_counts[*c.link_id] += 1;
            }
            for (auto& c : out.clips) {
                if (c.link_id.has_value() && link_counts[*c.link_id] <= 1) {
                    c.link_id.reset();
                }
            }
        }

        if (out.markers.has_value()) {
            std::vector<Marker> kept_m;
            for (auto m : *out.markers) {
                if (m.time >= s0 - 1e-6 && m.time <= s1 + 1e-6) {
                    m.time = std::max(0.0, m.time - s0);
                    kept_m.push_back(std::move(m));
                }
            }
            if (kept_m.empty()) out.markers.reset();
            else out.markers = std::move(kept_m);
        }

        if (out.captions.has_value()) {
            std::vector<CaptionOverride> kept_ov;
            for (auto ov : out.captions->overrides) {
                if (ov.time >= s0 - 1e-6 && ov.time <= s1 + 1e-6) {
                    ov.time = std::max(0.0, ov.time - s0);
                    if (ov.end.has_value()) ov.end = std::max(0.0, *ov.end - s0);
                    if (ov.words.has_value()) {
                        for (auto& word : *ov.words) {
                            word.start = std::max(0.0, word.start - s0);
                            word.end = std::max(0.0, word.end - s0);
                        }
                    }
                    kept_ov.push_back(std::move(ov));
                }
            }
            out.captions->overrides = std::move(kept_ov);
        }
        return out;
    }

    void sanitize();
    void sync_active_to_timelines();
    void apply_timeline_to_active(const TimelineSequence& seq);
    std::string create_timeline(
        const std::string& name,
        std::optional<int> req_w = std::nullopt,
        std::optional<int> req_h = std::nullopt,
        std::optional<double> req_fps = std::nullopt,
        bool duplicate_active = false,
        bool switch_to = true
    );
    bool switch_timeline(const std::string& timeline_id);
    bool rename_timeline(const std::string& timeline_id, const std::string& new_name);
    bool delete_timeline(const std::string& timeline_id, std::string* out_error = nullptr);
    void stamp_relative_paths(const std::string& project_dir);
    int resolve_moved_media(const std::string& project_dir);

    bool operator==(const Project&) const = default;
};

struct SavedDocument {
    int version = 1;
    Project project = Project::make_default();
    nlohmann::json extra_fields = nlohmann::json::object();
};

struct PixelSlotSpec {
    double x = 0.0;
    double y = 0.0;
    double width = 320.0;
    double height = 320.0;
    std::string shape = "rect"; // rect|circle|rounded
    double corner_radius = 0.0; // normalized 0..0.5 when shape=="rounded"
    double focus_y = 0.35;      // 0..1 vertical focus when top/bottom cropped
};

struct PixelSlotPlacement {
    ClipTransform transform;
    FlexCrop flex_crop;
    double actual_x = 0.0;
    double actual_y = 0.0;
    double actual_width = 0.0;
    double actual_height = 0.0;
};

inline PixelSlotPlacement compute_pixel_slot_placement(
    double canvas_w,
    double canvas_h,
    double src_w,
    double src_h,
    const PixelSlotSpec& spec) {
    PixelSlotPlacement out;
    const double cw = std::max(1.0, canvas_w);
    const double ch = std::max(1.0, canvas_h);
    const double sw = std::max(1.0, src_w);
    const double sh = std::max(1.0, src_h);
    const double w = std::max(1.0, spec.width);
    const double h = (spec.shape == "circle") ? w : std::max(1.0, spec.height);

    const double dst_aspect = cw / ch;
    const double src_aspect = sw / sh;
    const double slot_aspect = w / h;

    const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
    const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;

    FlexCrop crop;
    if (src_aspect > slot_aspect) {
        const double vis_u = std::clamp(slot_aspect / src_aspect, 0.02, 1.0);
        const double side = std::clamp(0.5 * (1.0 - vis_u), 0.0, 0.49);
        crop.left = side;
        crop.right = side;
        crop.top = 0.0;
        crop.bottom = 0.0;
    } else if (src_aspect < slot_aspect) {
        const double vis_v = std::clamp(src_aspect / slot_aspect, 0.02, 1.0);
        const double total_v = 1.0 - vis_v;
        const double fy = std::clamp(spec.focus_y, 0.0, 1.0);
        double t = std::clamp(fy * total_v, 0.0, total_v);
        double b = std::clamp(total_v - t, 0.0, total_v);
        t = std::clamp(t, 0.0, 0.49);
        b = std::clamp(b, 0.0, 0.49);
        crop.left = 0.0;
        crop.right = 0.0;
        crop.top = t;
        crop.bottom = b;
    }
    if (spec.shape == "circle") {
        crop.corner_radius = 0.5;
    } else if (spec.shape == "rounded") {
        crop.corner_radius = std::clamp(spec.corner_radius, 0.0, 0.5);
    } else {
        crop.corner_radius = 0.0;
    }

    const double vis_u = std::max(1e-5, 1.0 - crop.left - crop.right);
    const double vis_v = std::max(1e-5, 1.0 - crop.top - crop.bottom);
    const double target_wf = w / cw;
    const double target_hf = h / ch;

    const double sx_total = target_wf / (vis_u * fit_sx);
    const double sy_total = target_hf / (vis_v * fit_sy);

    ClipTransform tf;
    tf.scale = sx_total;
    tf.scale_x = 1.0;
    tf.scale_y = (std::abs(sy_total - sx_total) < 1e-6) ? 1.0 : (sy_total / std::max(1e-5, sx_total));

    const double crop_cx = 0.5 * (crop.left + (1.0 - crop.right));
    const double crop_cy = 0.5 * (crop.top + (1.0 - crop.bottom));
    const double slot_cx = (spec.x + 0.5 * w) / cw;
    const double slot_cy = (spec.y + 0.5 * h) / ch;

    tf.x = (slot_cx - 0.5) - (crop_cx - 0.5) * fit_sx * tf.scale * tf.scale_x;
    tf.y = (slot_cy - 0.5) - (crop_cy - 0.5) * fit_sy * tf.scale * tf.scale_y;

    out.transform = tf;
    out.flex_crop = crop;
    out.actual_width = vis_u * fit_sx * tf.scale * tf.scale_x * cw;
    out.actual_height = vis_v * fit_sy * tf.scale * tf.scale_y * ch;
    out.actual_x = (0.5 + tf.x + (crop.left - 0.5) * fit_sx * tf.scale * tf.scale_x) * cw;
    out.actual_y = (0.5 + tf.y + (crop.top - 0.5) * fit_sy * tf.scale * tf.scale_y) * ch;
    return out;
}

} // namespace directcut
