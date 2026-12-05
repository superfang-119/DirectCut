#include "openeditroom/color_grade.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <mutex>
#include <sstream>
#include <unordered_map>

namespace openeditroom {

namespace {

inline double clamp01(double x) { return std::clamp(x, 0.0, 1.0); }
inline double luma709(const RGB3& c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }

RGB3 clamp_rgb(const RGB3& c) { return {clamp01(c[0]), clamp01(c[1]), clamp01(c[2])}; }

RGB3 look_contrast(const RGB3& c, double k) {
    auto f = [k](double x) {
        x = clamp01(x);
        const double s = x * x * (3.0 - 2.0 * x);
        return clamp01(x + k * (s - x) * 2.0);
    };
    return {f(c[0]), f(c[1]), f(c[2])};
}

RGB3 look_fade(const RGB3& c, double f) {
    return {f + (1.0 - f) * c[0], f + (1.0 - f) * c[1], f + (1.0 - f) * c[2]};
}

RGB3 look_saturate(const RGB3& c, double s) {
    const double l = luma709(c);
    return {clamp01(l + s * (c[0] - l)), clamp01(l + s * (c[1] - l)), clamp01(l + s * (c[2] - l))};
}

RGB3 look_add(const RGB3& c, const RGB3& t, double w = 1.0) {
    return {clamp01(c[0] + t[0] * w), clamp01(c[1] + t[1] * w), clamp01(c[2] + t[2] * w)};
}

RGB3 look_split(const RGB3& c, const RGB3& shadows, const RGB3& highlights) {
    const double l = clamp01(luma709(c));
    return look_add(look_add(c, shadows, (1.0 - l) * (1.0 - l)), highlights, l * l);
}

std::array<double, 3> rgb_to_hsv(const RGB3& c) {
    const double mx = std::max({c[0], c[1], c[2]});
    const double mn = std::min({c[0], c[1], c[2]});
    const double d = mx - mn;
    double h = 0.0;
    if (d > 1e-6) {
        if (mx == c[0]) h = 60.0 * std::fmod((c[1] - c[2]) / d, 6.0);
        else if (mx == c[1]) h = 60.0 * ((c[2] - c[0]) / d + 2.0);
        else h = 60.0 * ((c[0] - c[1]) / d + 4.0);
    }
    if (h < 0.0) h += 360.0;
    return {h, mx > 0.0 ? d / mx : 0.0, mx};
}

RGB3 hsv_to_rgb(double h, double s, double v) {
    const double c = v * s;
    const double x = c * (1.0 - std::abs(std::fmod(h / 60.0, 2.0) - 1.0));
    const double m = v - c;
    if (h < 60.0)  return {c + m, x + m, m};
    if (h < 120.0) return {x + m, c + m, m};
    if (h < 180.0) return {m, c + m, x + m};
    if (h < 240.0) return {m, x + m, c + m};
    if (h < 300.0) return {x + m, m, c + m};
    return {c + m, m, x + m};
}

RGB3 hue_band(const RGB3& c, double center, double width, double shift, double sat, double value = 1.0) {
    auto [h, s, v] = rgb_to_hsv(c);
    double d = std::abs(h - center);
    if (d > 180.0) d = 360.0 - d;
    if (d >= width) return c;
    const double w = (0.5 + 0.5 * std::cos(d / width * kPi)) * std::min(1.0, s * 2.5);
    h = std::fmod(h + shift * w + 360.0, 360.0);
    s = clamp01(s * (1.0 + (sat - 1.0) * w));
    v = clamp01(v * (1.0 + (value - 1.0) * w));
    return hsv_to_rgb(h, s, v);
}

struct SimpleRecipe {
    double exposure = 0.0;
    double contrast = 0.0;
    double saturation = 0.0;
    double temperature = 0.0;
    double tint = 0.0;
    RGB3 lift = {0.0, 0.0, 0.0};
    RGB3 shadows = {0.0, 0.0, 0.0};
    RGB3 midtones = {0.0, 0.0, 0.0};
    RGB3 highlights = {0.0, 0.0, 0.0};
    double fade = 0.0;

    RGB3 apply(const RGB3& in) const {
        double r = in[0], g = in[1], b = in[2];
        const double gain = std::pow(2.0, exposure);
        r *= gain; g *= gain; b *= gain;

        const double t = temperature / 50.0 * 0.12;
        const double ti = tint / 50.0 * 0.10;
        r += t + lift[0];
        g += -ti + lift[1];
        b += -t + lift[2];

        const double l = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
        const double sh_w = 1.0 - l;
        const double mid_w = 4.0 * l * (1.0 - l);
        r += shadows[0] * sh_w + midtones[0] * mid_w + highlights[0] * l;
        g += shadows[1] * sh_w + midtones[1] * mid_w + highlights[1] * l;
        b += shadows[2] * sh_w + midtones[2] * mid_w + highlights[2] * l;

        const double k = 1.0 + contrast / 50.0 * 0.6;
        r = (r - 0.5) * k + 0.5;
        g = (g - 0.5) * k + 0.5;
        b = (b - 0.5) * k + 0.5;

        const double l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const double s = 1.0 + saturation / 100.0;
        r = clamp01(l2 + (r - l2) * s);
        g = clamp01(l2 + (g - l2) * s);
        b = clamp01(l2 + (b - l2) * s);

        if (fade > 0.0) {
            r = fade + (1.0 - fade) * r;
            g = fade + (1.0 - fade) * g;
            b = fade + (1.0 - fade) * b;
        }
        return {clamp01(r), clamp01(g), clamp01(b)};
    }
};

RGB3 look_film_print(const RGB3& in) {
    // Exact 20-parameter Kodak 2383 inspired curve from Editroom LookMath.filmPrint.
    static constexpr double p[20] = {
        0.1260, 0.0872, 0.1130, 0.9273, 4.3723, 1.1754, -6.7912, 0.8993, -3.0058, 1.0943,
        -0.2338, -0.1982, -0.2908, -0.1016, -0.0275, -0.0710, 0.1846, 0.8248, 1.0324, 1.0304
    };
    RGB3 c = look_add(clamp_rgb(in), {p[0], p[1], p[2]});
    c = {std::pow(clamp01(c[0]), p[3]), std::pow(clamp01(c[1]), p[3]), std::pow(clamp01(c[2]), p[3])};
    c = hue_band(c, 28.0, 22.0, p[4], p[5]);
    c = hue_band(c, 110.0, 60.0, p[6], p[7]);
    c = hue_band(c, 210.0, 45.0, p[8], p[9]);
    c = look_split(c, {p[10], p[11], p[12]}, {p[13], p[14], p[15]});
    c = look_contrast(c, p[16]);
    c = look_saturate(c, p[17]);
    c = hue_band(c, 356.0, 20.0, 0.0, p[18], p[19]);
    return look_fade(c, 0.035);
}

RGB3 look_golden_hour(const RGB3& in) {
    RGB3 c = look_split(clamp_rgb(in), {-0.012, 0.0, 0.03}, {0.085, 0.04, -0.06});
    c = look_contrast(c, 0.08);
    return look_saturate(c, 1.08);
}

RGB3 look_bleach_bypass(const RGB3& in) {
    RGB3 c = look_saturate(clamp_rgb(in), 0.42);
    c = look_contrast(c, 0.42);
    return look_add(c, {-0.01, 0.0, 0.008});
}

RGB3 look_pastel(const RGB3& in) {
    RGB3 c = {std::pow(clamp01(in[0]), 0.8), std::pow(clamp01(in[1]), 0.8), std::pow(clamp01(in[2]), 0.8)};
    c = look_contrast(c, -0.36);
    c = look_fade(c, 0.14);
    c = look_split(c, {0.03, 0.0, 0.05}, {0.01, 0.0, 0.012});
    return look_saturate(c, 0.8);
}

std::mutex& cube_cache_mutex() {
    static std::mutex m;
    return m;
}

std::unordered_map<std::string, std::shared_ptr<const CubeLUT>>& cube_cache_map() {
    static std::unordered_map<std::string, std::shared_ptr<const CubeLUT>> map;
    return map;
}

} // namespace

// ============================================================================
// CubeLUT (.cube 3D LUT Parser & Trilinear Sampler)
// ============================================================================

std::optional<CubeLUT> CubeLUT::parse_text(const std::string& text) {
    CubeLUT lut;
    std::istringstream iss(text);
    std::string line;
    while (std::getline(iss, line)) {
        const auto hash = line.find('#');
        if (hash != std::string::npos) line.resize(hash);
        std::istringstream ls(line);
        std::string tok;
        if (!(ls >> tok)) continue;
        if (tok == "LUT_3D_SIZE") {
            int sz = 0;
            if (ls >> sz && sz >= 2 && sz <= 256) {
                lut.size = sz;
                lut.values.reserve(static_cast<size_t>(sz) * sz * sz * 3);
            }
            continue;
        }
        // Skip metadata keywords (TITLE, DOMAIN_MIN, DOMAIN_MAX, LUT_1D_SIZE, etc.)
        char* endp = nullptr;
        const float r = std::strtof(tok.c_str(), &endp);
        if (endp == tok.c_str() || *endp != '\0') continue;
        float g = 0.0f, b = 0.0f;
        std::string extra;
        if ((ls >> g >> b) && !(ls >> extra)) {
            lut.values.push_back(r);
            lut.values.push_back(g);
            lut.values.push_back(b);
        }
    }
    if (lut.size < 2 || lut.size > 256) return std::nullopt;
    const size_t expected = static_cast<size_t>(lut.size) * lut.size * lut.size * 3;
    if (lut.values.size() != expected) return std::nullopt;
    return lut;
}

std::optional<CubeLUT> CubeLUT::load_file(const std::string& utf8_path) {
    std::ifstream ifs(utf8_to_path(utf8_path), std::ios::binary);
    if (!ifs) return std::nullopt;
    std::ostringstream oss;
    oss << ifs.rdbuf();
    return parse_text(oss.str());
}

RGB3 CubeLUT::sample(const RGB3& rgb) const {
    if (size < 2 || values.empty()) return rgb;
    const double n = static_cast<double>(size - 1);
    auto split = [this, n](double v) -> std::tuple<int, int, double> {
        const double p = clamp01(v) * n;
        const int i = std::min(size - 2, static_cast<int>(p));
        return {i, i + 1, p - static_cast<double>(i)};
    };
    const auto [r0, r1, fr] = split(rgb[0]);
    const auto [g0, g1, fg] = split(rgb[1]);
    const auto [b0, b1, fb] = split(rgb[2]);

    auto at = [this](int r, int g, int b, int c) -> double {
        const size_t idx = (static_cast<size_t>((b * size + g) * size + r) * 3) + static_cast<size_t>(c);
        return static_cast<double>(values[idx]);
    };

    RGB3 out{};
    for (int c = 0; c < 3; ++c) {
        const double c00 = at(r0, g0, b0, c) * (1.0 - fr) + at(r1, g0, b0, c) * fr;
        const double c10 = at(r0, g1, b0, c) * (1.0 - fr) + at(r1, g1, b0, c) * fr;
        const double c01 = at(r0, g0, b1, c) * (1.0 - fr) + at(r1, g0, b1, c) * fr;
        const double c11 = at(r0, g1, b1, c) * (1.0 - fr) + at(r1, g1, b1, c) * fr;
        out[c] = clamp01((c00 * (1.0 - fg) + c10 * fg) * (1.0 - fb) + (c01 * (1.0 - fg) + c11 * fg) * fb);
    }
    return out;
}

std::shared_ptr<const CubeLUT> get_cached_cube_lut(const std::string& utf8_path) {
    if (utf8_path.empty()) return nullptr;
    {
        std::lock_guard<std::mutex> lk(cube_cache_mutex());
        auto it = cube_cache_map().find(utf8_path);
        if (it != cube_cache_map().end()) return it->second;
    }
    auto loaded = CubeLUT::load_file(utf8_path);
    if (!loaded.has_value()) return nullptr;
    auto sp = std::make_shared<CubeLUT>(std::move(*loaded));
    {
        std::lock_guard<std::mutex> lk(cube_cache_mutex());
        if (cube_cache_map().size() > 64) cube_cache_map().clear();
        cube_cache_map()[utf8_path] = sp;
    }
    return sp;
}

// ============================================================================
// Built-In Looks + Unified 32^3 GPU LUT Baker
// ============================================================================

std::optional<RGB3> apply_built_in_look(const std::string& name, const RGB3& rgb) {
    if (name == "Warm film") {
        SimpleRecipe r;
        r.contrast = 8.0; r.saturation = -8.0; r.temperature = 18.0;
        r.lift = {0.02, 0.0, -0.02}; r.fade = 0.03;
        return r.apply(rgb);
    }
    if (name == "Golden hour") return look_golden_hour(rgb);
    if (name == "Film print")  return look_film_print(rgb);
    if (name == "Teal and orange") {
        SimpleRecipe r;
        r.contrast = 12.0; r.saturation = 10.0;
        r.shadows = {-0.05, 0.01, 0.05};
        r.highlights = {0.06, 0.01, -0.05};
        return r.apply(rgb);
    }
    if (name == "Pastel")        return look_pastel(rgb);
    if (name == "Bleach bypass") return look_bleach_bypass(rgb);
    if (name == "Mono") {
        SimpleRecipe r;
        r.contrast = 14.0; r.saturation = -100.0;
        return r.apply(rgb);
    }
    if (name == "Cool night") {
        SimpleRecipe r;
        r.exposure = -0.25; r.contrast = 6.0; r.saturation = -15.0; r.temperature = -22.0;
        return r.apply(rgb);
    }
    if (name == "Faded") {
        SimpleRecipe r;
        r.contrast = -18.0; r.saturation = -20.0; r.fade = 0.07;
        return r.apply(rgb);
    }
    return std::nullopt;
}

RGB3 evaluate_color_grade_rgb(const ColorGrade& grade, const RGB3& rgb) {
    if (grade.off) return rgb;
    RGB3 c = rgb;
    const double mix = clamp01(grade.look_intensity);
    if (mix > 0.0 && grade.look.has_value() && !grade.look->empty()) {
        std::optional<RGB3> looked = apply_built_in_look(*grade.look, c);
        if (!looked.has_value()) {
            if (auto cube = get_cached_cube_lut(*grade.look)) {
                looked = cube->sample(c);
            }
        }
        if (looked.has_value()) {
            c = {
                c[0] + ((*looked)[0] - c[0]) * mix,
                c[1] + ((*looked)[1] - c[1]) * mix,
                c[2] + ((*looked)[2] - c[2]) * mix
            };
        }
    }
    return grade.apply_rgb(c);
}

std::vector<uint8_t> bake_grade_lut32_rgba8(const ColorGrade& grade) {
    constexpr int N = 32;
    std::vector<uint8_t> data(static_cast<size_t>(N) * N * N * 4);
    const double mix = clamp01(grade.look_intensity);
    const bool has_look = !grade.off && mix > 0.0 && grade.look.has_value() && !grade.look->empty();
    const bool is_builtin = has_look && ColorGrade::is_known_look(*grade.look);
    std::shared_ptr<const CubeLUT> cube = (has_look && !is_builtin) ? get_cached_cube_lut(*grade.look) : nullptr;

    size_t idx = 0;
    for (int bi = 0; bi < N; ++bi) {
        const double bf = static_cast<double>(bi) / (N - 1);
        for (int gi = 0; gi < N; ++gi) {
            const double gf = static_cast<double>(gi) / (N - 1);
            for (int ri = 0; ri < N; ++ri) {
                const double rf = static_cast<double>(ri) / (N - 1);
                RGB3 c = {rf, gf, bf};
                if (!grade.off) {
                    if (is_builtin) {
                        if (auto looked = apply_built_in_look(*grade.look, c)) {
                            c = {
                                c[0] + ((*looked)[0] - c[0]) * mix,
                                c[1] + ((*looked)[1] - c[1]) * mix,
                                c[2] + ((*looked)[2] - c[2]) * mix
                            };
                        }
                    } else if (cube) {
                        const RGB3 looked = cube->sample(c);
                        c = {
                            c[0] + (looked[0] - c[0]) * mix,
                            c[1] + (looked[1] - c[1]) * mix,
                            c[2] + (looked[2] - c[2]) * mix
                        };
                    }
                    c = grade.apply_rgb(c);
                }
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[0]) * 255.0));
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[1]) * 255.0));
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[2]) * 255.0));
                data[idx++] = 255;
            }
        }
    }
    return data;
}

std::vector<uint8_t> ColorGrade::bake_lut32_rgba8() const {
    return bake_grade_lut32_rgba8(*this);
}

} // namespace openeditroom
