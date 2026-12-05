#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace openeditroom {

constexpr double kPi = 3.14159265358979323846;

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
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const TextStyle&) const = default;
};

enum class TransitionKind { Dissolve, DipToBlack, Wipe };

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

    /// Bakes a 32x32x32 RGBA8 3D LUT (R fastest, then G, then B) for GPU 3D texture upload.
    std::vector<uint8_t> bake_lut32_rgba8() const {
        constexpr int N = 32;
        std::vector<uint8_t> data(static_cast<size_t>(N) * N * N * 4);
        size_t idx = 0;
        for (int bi = 0; bi < N; ++bi) {
            const double bf = static_cast<double>(bi) / (N - 1);
            for (int gi = 0; gi < N; ++gi) {
                const double gf = static_cast<double>(gi) / (N - 1);
                for (int ri = 0; ri < N; ++ri) {
                    const double rf = static_cast<double>(ri) / (N - 1);
                    const auto out = apply_rgb({rf, gf, bf});
                    data[idx++] = static_cast<uint8_t>(std::lround(out[0] * 255.0));
                    data[idx++] = static_cast<uint8_t>(std::lround(out[1] * 255.0));
                    data[idx++] = static_cast<uint8_t>(std::lround(out[2] * 255.0));
                    data[idx++] = 255;
                }
            }
        }
        return data;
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

    static double blend(double a, double b, double u) {
        u = std::clamp(u, 0.0, 1.0);
        const double e = u * u * (3.0 - 2.0 * u);
        return std::exp(std::log(a) + (std::log(b) - std::log(a)) * e);
    }

    double speed_at(double s, double mid) const {
        if (s < in_to) {
            if (s <= in_from) return start_speed;
            return blend(start_speed, mid, (s - in_from) / (in_to - in_from));
        }
        if (s > out_from) {
            if (s >= out_to) return end_speed;
            return blend(mid, end_speed, (s - out_from) / (out_to - out_from));
        }
        return mid;
    }

    double piece(double a, double b, double mid) const {
        if (b <= a) return 0.0;
        const double va = speed_at(a, mid);
        const double vb = speed_at(b, mid);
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

struct ClipTransform {
    double scale = 1.0;
    double x = 0.0;
    double y = 0.0;
    nlohmann::json extra_fields = nlohmann::json::object();
    bool operator==(const ClipTransform&) const = default;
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
    std::optional<std::string> bookmark_base64; // Passthrough preservation for macOS .room files
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const MediaAsset&) const = default;
};

struct Marker {
    std::string id;
    double time = 0.0;
    std::string name;
    std::string tint = "yellow";
    nlohmann::json extra_fields = nlohmann::json::object();

    bool operator==(const Marker&) const = default;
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
    std::optional<ChromaKey> green_screen;
    std::optional<VoiceIsolation> voice_isolation;
    nlohmann::json extra_fields = nlohmann::json::object();

    double end() const { return start + duration; }
    bool is_freeze() const { return freeze.value_or(false); }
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
        clamp_fades();
    }

    void trim_tail_to(double t) {
        duration = t - start;
        clamp_fades();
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
    nlohmann::json extra_fields = nlohmann::json::object();

    static Project make_default() {
        Project p;
        p.video_tracks = {Track::make(TrackKind::Video), Track::make(TrackKind::Video)};
        p.audio_tracks = {Track::make(TrackKind::Audio), Track::make(TrackKind::Audio)};
        return p;
    }

    const MediaAsset* find_asset(const std::string& id) const {
        for (const auto& a : assets) {
            if (a.id == id) return &a;
        }
        return nullptr;
    }

    double duration() const {
        double max_end = 0.0;
        for (const auto& c : clips) {
            max_end = std::max(max_end, c.end());
        }
        return max_end;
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

} // namespace openeditroom
