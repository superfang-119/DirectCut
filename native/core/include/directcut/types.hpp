#pragma once

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace directcut {

constexpr double kPi = 3.14159265358979323846;

/// Reads `DIRECTCUT_<suffix>` first, falling back to legacy `OPENEDITROOM_<suffix>` for backward compatibility.
inline std::string get_env_directcut(const char* suffix) {
    auto read_one = [](const std::string& key) -> std::string {
#ifdef _WIN32
        char* val = nullptr;
        size_t len = 0;
        if (_dupenv_s(&val, &len, key.c_str()) == 0 && val) {
            std::string s(val);
            std::free(val);
            return s;
        }
        return {};
#else
        if (const char* v = std::getenv(key.c_str()); v && *v) return std::string(v);
        return {};
#endif
    };
    if (std::string v = read_one(std::string("DIRECTCUT_") + suffix); !v.empty()) return v;
    return read_one(std::string("OPENEDITROOM_") + suffix);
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

enum class ClipKind { Video, Audio, Image, Solid, Text };

inline TrackKind clip_track_kind(ClipKind k) {
    return k == ClipKind::Audio ? TrackKind::Audio : TrackKind::Video;
}

inline bool clip_uses_source(ClipKind k) {
    return k == ClipKind::Video || k == ClipKind::Audio;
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
    nlohmann::json extra_fields = nlohmann::json::object();

    bool has_animation() const {
        return animation.has_value() && !animation->empty() && *animation != "none";
    }

    bool operator==(const TextStyle&) const = default;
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
    IrisCircle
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
    if (k == "wipe" || k == "linearwipe")                            return TransitionKind::Wipe;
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
        TransitionKind::IrisCircle
    };
    return kAll;
}

struct Transition {
    TransitionKind kind = TransitionKind::Dissolve;
    double duration = 0.5;
    bool operator==(const Transition&) const = default;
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
            "CineStill 800T"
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

/// Exact port of Editroom SpeedRamp.swift (log-speed smoothstep, 24-step Simpson integration, 40-step bisection).
struct SpeedRamp {
    double in_from = 0.0;
    double in_to = 0.0;
    double out_from = 0.0;
    double out_to = 0.0;
    double start_speed = 1.0;
    double end_speed = 1.0;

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

    double speed_at(double s, double mid) const {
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

    double span(double s0, double s1, double mid) const {
        if (s1 < s0) return -span(s1, s0, mid);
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
        for (double m : {in_from, in_to, out_from, out_to}) {
            if (forward ? (m > s0) : (m < s0)) stops.push_back(m);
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
            && !zoom.has_value() && !x_move.has_value() && !y_move.has_value();
    }

    bool operator==(const ClipTransform&) const = default;
};

struct ClipFxItem {
    std::string id;
    std::string kind; // 18 WGSL FX kinds
    bool enabled = true;
    double intensity = 0.5; // 0..1
    std::map<std::string, double> params;

    static const std::vector<std::string>& built_in_kinds() {
        static const std::vector<std::string> kKinds = {
            "mosaic", "gaussian_blur", "magnifier", "luma_key", "handheld_shake",
            "tilt_shift", "glow", "glitch", "rgb_split", "light_leak",
            "film_grain", "vignette", "duotone", "fisheye", "clarity",
            "posterize", "halation", "sharpen"
        };
        return kKinds;
    }

    static bool is_known_kind(const std::string& k) {
        for (const auto& s : built_in_kinds()) {
            if (s == k) return true;
        }
        return false;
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

    static bool is_valid_property(const std::string& p) {
        for (const auto& s : valid_properties()) {
            if (s == p) return true;
        }
        return false;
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

    nlohmann::json extra_fields = nlohmann::json::object();

    static const std::vector<std::string>& built_in_presets() {
        static const std::vector<std::string> kPresets = {
            "default", "netflix", "black_bar", "bili", "tiktok_pop", "story_clean",
            "bold_outline", "bubble_pill", "neon_glow", "cinema_gold", "vlog_cream",
            "podcast_box", "news_ticker", "minimal_gray", "retro_arcade", "pastel_soft",
            "cyber_cyan", "editorial_serif", "cinema_clean"
        };
        return kPresets;
    }

    static bool is_known_preset(const std::string& p) {
        for (const auto& s : built_in_presets()) {
            if (s == p) return true;
        }
        return false;
    }

    bool operator==(const CaptionStyle&) const = default;
};

struct CaptionOverride {
    double time = 0.0;
    std::string text;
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
    bool operator==(const VoiceIsolation&) const = default;
};

struct ChromaKey {
    bool on = true;
    bool blue = false;
    double threshold = 40.0;
    double feather = 10.0;
    bool operator==(const ChromaKey&) const = default;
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
    nlohmann::json extra_fields = nlohmann::json::object();

    double end() const { return start + duration; }
    bool is_freeze() const { return freeze.value_or(false); }
    bool is_reversed() const { return reversed.value_or(false); }
    bool is_transformable() const { return kind == ClipKind::Video || kind == ClipKind::Image || kind == ClipKind::Solid; }
    bool plays_source() const { return clip_uses_source(kind) && !is_freeze(); }
    bool is_ramped() const { return ramp.has_value() && plays_source(); }

    double source_time_at(double t) const {
        if (ramp.has_value() && plays_source()) {
            return ramp->source(source_start, t - start, speed);
        }
        return source_start + (t - start) * speed;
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
        std::swap(out.fade_in, out.fade_out);
        std::swap(out.fade_in_curve, out.fade_out_curve);
        out.clamp_fades();
        return out;
    }

    bool operator==(const Clip&) const = default;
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
    nlohmann::json extra_fields = nlohmann::json::object();

    static Project make_default() {
        Project p;
        p.video_tracks = {Track::make(TrackKind::Video), Track::make(TrackKind::Video)};
        p.audio_tracks = {Track::make(TrackKind::Audio), Track::make(TrackKind::Audio)};
        return p;
    }

    double snap_frame(double t) const {
        const double f = std::max(1.0, fps);
        return std::round(t * f) / f;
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
            if (keeping.count(c.id) || c.kind == ClipKind::Audio || !c.link_id.has_value() || is_track_locked(c.track_id)) continue;
            std::vector<std::pair<double, double>> cuts;
            for (const auto& k : keepers) {
                if (k.track_id != c.track_id) continue;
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
                if (k.track_id == c.track_id) cuts.push_back({k.start, k.end()});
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
                if (!keeping.count(next[j].id) || next[j].track_id != next[i].track_id) continue;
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
                    if (keeping.count(next[j].id) && next[j].track_id == c.track_id) {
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
                    kept_ov.push_back(std::move(ov));
                }
            }
            out.captions->overrides = std::move(kept_ov);
        }
        return out;
    }

    void sanitize();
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
