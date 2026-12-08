#include "directcut/color_grade.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>
#include <mutex>
#include <sstream>
#include <unordered_map>

namespace directcut {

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

// Wave 2 (v2.0.0) clean-room film stock simulation curves (+6 looks, total 14 built-in)
RGB3 look_classic_chrome(const RGB3& in) {
    RGB3 c = clamp_rgb(in);
    c = look_contrast(c, 0.18);
    c = hue_band(c, 215.0, 50.0, -14.0, 0.82, 0.96); // cyan-shifted documentary blues
    c = hue_band(c, 120.0, 50.0, -8.0, 0.78, 0.94);  // muted olive greens
    c = hue_band(c, 15.0, 30.0, 4.0, 0.88, 1.02);    // restrained warm skin/brick
    c = look_split(c, {-0.02, 0.005, 0.025}, {0.025, 0.015, -0.01});
    c = look_saturate(c, 0.84);
    return look_fade(c, 0.028);
}

RGB3 look_portra_400(const RGB3& in) {
    RGB3 c = {std::pow(clamp01(in[0]), 0.94), std::pow(clamp01(in[1]), 0.95), std::pow(clamp01(in[2]), 0.97)};
    c = hue_band(c, 28.0, 32.0, 3.0, 1.06, 1.04);    // flattering warm portrait skin
    c = hue_band(c, 130.0, 55.0, -10.0, 0.86, 0.98); // soft sage greens
    c = look_split(c, {0.018, 0.012, 0.022}, {0.038, 0.022, -0.018});
    c = look_contrast(c, -0.06);
    c = look_saturate(c, 0.95);
    return look_fade(c, 0.032);
}

RGB3 look_velvia_50(const RGB3& in) {
    RGB3 c = clamp_rgb(in);
    c = look_contrast(c, 0.28);
    c = hue_band(c, 125.0, 48.0, 6.0, 1.24, 1.02);   // lush landscape emerald
    c = hue_band(c, 230.0, 45.0, 8.0, 1.20, 0.96);   // deep cobalt sky
    c = hue_band(c, 355.0, 30.0, -6.0, 1.18, 1.00);  // vivid magenta-red
    c = look_split(c, {-0.015, -0.005, 0.028}, {0.025, 0.008, 0.015});
    return look_saturate(c, 1.28);
}

RGB3 look_ricoh_gr(const RGB3& in) {
    RGB3 c = clamp_rgb(in);
    c = look_contrast(c, 0.34);
    c = hue_band(c, 210.0, 55.0, -8.0, 1.10, 0.92);  // punchy urban cyan/blue
    c = look_split(c, {-0.035, -0.012, 0.032}, {0.028, 0.022, -0.012});
    c = look_saturate(c, 0.92);
    return look_fade(c, 0.018);
}

RGB3 look_kodak_gold_200(const RGB3& in) {
    RGB3 c = clamp_rgb(in);
    c = look_add(c, {0.032, 0.014, -0.032});
    c = hue_band(c, 48.0, 42.0, -5.0, 1.16, 1.04);   // sunlit amber golds
    c = hue_band(c, 205.0, 45.0, -10.0, 0.94, 0.98); // warm nostalgic cyan sky
    c = look_split(c, {0.025, 0.008, -0.018}, {0.065, 0.038, -0.048});
    c = look_contrast(c, 0.12);
    c = look_saturate(c, 1.08);
    return look_fade(c, 0.024);
}

RGB3 look_cinestill_800t(const RGB3& in) {
    RGB3 c = clamp_rgb(in);
    // Tungsten-balanced cool shadows + crimson-amber highlight halation shift
    c = look_add(c, {-0.024, 0.004, 0.038});
    c = hue_band(c, 200.0, 55.0, -8.0, 1.14, 0.98);
    c = hue_band(c, 12.0, 35.0, -6.0, 1.22, 1.05);
    c = look_split(c, {-0.045, 0.008, 0.058}, {0.072, 0.012, -0.025});
    c = look_contrast(c, 0.20);
    c = look_saturate(c, 1.06);
    return look_fade(c, 0.022);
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
    if (name == "Classic Chrome") return look_classic_chrome(rgb);
    if (name == "Portra 400")     return look_portra_400(rgb);
    if (name == "Velvia 50")      return look_velvia_50(rgb);
    if (name == "Ricoh GR")       return look_ricoh_gr(rgb);
    if (name == "Kodak Gold 200") return look_kodak_gold_200(rgb);
    if (name == "CineStill 800T") return look_cinestill_800t(rgb);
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

// ============================================================================
// Phase 3.2: Hue/Saturation (7 Ranges), Levels, 64-Bin Histogram & 48^3 Chroma Key
// ============================================================================

namespace {

std::array<double, 3> rgb_to_hsl(const RGB3& c) {
    const double mx = std::max({c[0], c[1], c[2]});
    const double mn = std::min({c[0], c[1], c[2]});
    const double l = 0.5 * (mx + mn);
    const double d = mx - mn;
    if (d <= 1e-9) return {0.0, 0.0, l};
    const double s = (l > 0.5) ? (d / (2.0 - mx - mn)) : (d / (mx + mn));
    double h = 0.0;
    if (mx == c[0]) h = (c[1] - c[2]) / d + (c[1] < c[2] ? 6.0 : 0.0);
    else if (mx == c[1]) h = (c[2] - c[0]) / d + 2.0;
    else h = (c[0] - c[1]) / d + 4.0;
    return {h * 60.0, s, l};
}

RGB3 hsl_to_rgb(double h, double s, double l) {
    if (s <= 1e-9) return {l, l, l};
    const double q = (l < 0.5) ? (l * (1.0 + s)) : (l + s - l * s);
    const double p = 2.0 * l - q;
    auto f = [p, q](double t) {
        if (t < 0.0) t += 1.0;
        if (t > 1.0) t -= 1.0;
        if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
        if (t < 0.5) return q;
        if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        return p;
    };
    const double hh = h / 360.0;
    return {clamp01(f(hh + 1.0 / 3.0)), clamp01(f(hh)), clamp01(f(hh - 1.0 / 3.0))};
}

double smoothstep_d(double a, double b, double x) {
    if (b <= a) return x >= a ? 1.0 : 0.0;
    const double t = clamp01((x - a) / (b - a));
    return t * t * (3.0 - 2.0 * t);
}

std::optional<double> hue_range_center(const std::string& name) {
    if (name == "reds")     return 0.0;
    if (name == "yellows")  return 60.0;
    if (name == "greens")   return 120.0;
    if (name == "cyans")    return 180.0;
    if (name == "blues")    return 240.0;
    if (name == "magentas") return 300.0;
    return std::nullopt; // master
}

} // namespace

RGB3 apply_hue_saturation(const RGB3& rgb, const HueSaturation& hs) {
    if (!hs.on || hs.shifts.empty()) return rgb;
    auto [h, s, l] = rgb_to_hsl(clamp_rgb(rgb));
    double dh = 0.0, ds = 0.0, dl = 0.0;
    for (const auto& [range_name, shift] : hs.shifts) {
        if (shift.is_zero()) continue;
        double w = 1.0;
        if (auto centre = hue_range_center(range_name)) {
            double d = std::abs(std::fmod(h - *centre + 540.0, 360.0) - 180.0);
            w = (d <= 15.0) ? 1.0 : (d >= 45.0 ? 0.0 : 1.0 - (d - 15.0) / 30.0);
            if (w <= 0.0) continue;
        }
        dh += shift.hue * w;
        ds += (shift.saturation / 100.0) * w;
        dl += (shift.lightness / 100.0) * w;
    }
    ds = std::clamp(ds, -1.0, 1.0);
    dl = std::clamp(dl, -1.0, 1.0);
    h = std::fmod(h + dh + 720.0, 360.0);
    s = (ds < 0.0) ? (s * (1.0 + ds)) : (s + (1.0 - s) * ds);
    l = (dl < 0.0) ? (l * (1.0 + dl)) : (l + (1.0 - l) * dl);
    return hsl_to_rgb(h, clamp01(s), clamp01(l));
}

RGB3 apply_levels(const RGB3& rgb, const LevelsAdjust& lv) {
    if (!lv.on) return rgb;
    const double lo = std::clamp(lv.black, 0.0, 254.0) / 255.0;
    const double hi = std::max(lo + 1.0 / 255.0, std::clamp(lv.white, 1.0, 255.0) / 255.0);
    // Aligns 1:1 with Editroom ClipEffects.swift: power = 1 / gamma (>1 brightens midtones, <1 darkens).
    const double power = 1.0 / lv.gamma();
    auto adj = [lo, hi, power](double v) {
        const double x = clamp01((v - lo) / (hi - lo));
        return std::pow(x, power);
    };
    return {adj(rgb[0]), adj(rgb[1]), adj(rgb[2])};
}

// ============================================================================
// Phase 3.3: 64^3 Apple Log / Apple Log 2 / HLG / PQ Color Management
// ============================================================================

namespace {

using Mat3 = std::array<std::array<double, 3>, 3>;

Mat3 mat3_mul(const Mat3& a, const Mat3& b) {
    Mat3 r{};
    for (int i = 0; i < 3; ++i)
        for (int j = 0; j < 3; ++j)
            r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    return r;
}

Mat3 mat3_inv(const Mat3& m) {
    const double a = m[0][0], b = m[0][1], c = m[0][2];
    const double d = m[1][0], e = m[1][1], f = m[1][2];
    const double g = m[2][0], h = m[2][1], i = m[2][2];
    const double det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    return {{
        {(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det},
        {(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det},
        {(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det}
    }};
}

Mat3 primaries_to_xyz(const std::array<std::pair<double, double>, 3>& p) {
    constexpr double wx = 0.3127, wy = 0.3290; // D65
    Mat3 m{};
    for (int col = 0; col < 3; ++col) {
        m[0][col] = p[col].first / p[col].second;
        m[1][col] = 1.0;
        m[2][col] = (1.0 - p[col].first - p[col].second) / p[col].second;
    }
    const std::array<double, 3> w = {wx / wy, 1.0, (1.0 - wx - wy) / wy};
    const Mat3 inv = mat3_inv(m);
    std::array<double, 3> s{};
    for (int r = 0; r < 3; ++r) s[r] = inv[r][0] * w[0] + inv[r][1] * w[1] + inv[r][2] * w[2];
    Mat3 out{};
    for (int r = 0; r < 3; ++r)
        for (int c = 0; c < 3; ++c)
            out[r][c] = m[r][c] * s[c];
    return out;
}

Mat3 make_gamut_matrix(const std::array<std::pair<double, double>, 3>& from_p,
                       const std::array<std::pair<double, double>, 3>& to_p) {
    return mat3_mul(mat3_inv(primaries_to_xyz(to_p)), primaries_to_xyz(from_p));
}

const Mat3& rec2020_to_709_matrix() {
    static const Mat3 m = make_gamut_matrix(
        {{{0.708, 0.292}, {0.170, 0.797}, {0.131, 0.046}}},
        {{{0.640, 0.330}, {0.300, 0.600}, {0.150, 0.060}}}
    );
    return m;
}

const Mat3& apple_wide_to_709_matrix() {
    static const Mat3 m = make_gamut_matrix(
        {{{0.725, 0.301}, {0.221, 0.814}, {0.068, -0.076}}},
        {{{0.640, 0.330}, {0.300, 0.600}, {0.150, 0.060}}}
    );
    return m;
}

double decode_transfer(SourceColorSpace space, double v) {
    v = clamp01(v);
    switch (space) {
        case SourceColorSpace::Standard:
            return v;
        case SourceColorSpace::HLG: {
            constexpr double a = 0.17883277, b = 0.28466892, c = 0.55991073;
            const double e = (v <= 0.5) ? (v * v / 3.0) : ((std::exp((v - c) / a) + b) / 12.0);
            return e / 0.2647;
        }
        case SourceColorSpace::PQ: {
            constexpr double m1 = 0.1593017578125, m2 = 78.84375;
            constexpr double c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875;
            const double p = std::pow(v, 1.0 / m2);
            const double y = std::pow(std::max(0.0, p - c1) / std::max(1e-9, c2 - c3 * p), 1.0 / m1);
            return y * (10000.0 / 203.0);
        }
        case SourceColorSpace::AppleLog:
        case SourceColorSpace::AppleLog2: {
            constexpr double R0 = -0.05641088, Rt = 0.01, c = 47.28711236;
            constexpr double b = 0.00964052, g = 0.08550479, be = 0.69336945;
            const double Pt = c * (Rt - R0) * (Rt - R0);
            if (v >= Pt) return std::pow(2.0, (v - be) / g) - b;
            if (v > 0.0) return std::sqrt(v / c) + R0;
            return R0;
        }
    }
    return v;
}

double encode_rec709_oetf(double x) {
    const double v = clamp01(x);
    return (v < 0.018) ? (4.5 * v) : (1.099 * std::pow(v, 0.45) - 0.099);
}

} // namespace

RGB3 convert_source_to_rec709(SourceColorSpace space, const RGB3& rgb) {
    if (space == SourceColorSpace::Standard) return clamp_rgb(rgb);
    const RGB3 lin = {
        decode_transfer(space, rgb[0]),
        decode_transfer(space, rgb[1]),
        decode_transfer(space, rgb[2])
    };
    const Mat3& m = (space == SourceColorSpace::AppleLog2) ? apple_wide_to_709_matrix() : rec2020_to_709_matrix();
    RGB3 c = {
        std::max(0.0, m[0][0] * lin[0] + m[0][1] * lin[1] + m[0][2] * lin[2]),
        std::max(0.0, m[1][0] * lin[0] + m[1][1] * lin[1] + m[1][2] * lin[2]),
        std::max(0.0, m[2][0] * lin[0] + m[2][1] * lin[1] + m[2][2] * lin[2])
    };

    const bool is_hdr = (space == SourceColorSpace::HLG || space == SourceColorSpace::PQ);
    if (is_hdr) {
        const double y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        if (y > 1e-6) {
            constexpr double hdr_gain = 0.317, hdr_power = 0.88, hdr_lift = 0.0143, hdr_sat = 0.88;
            const double target = hdr_gain * std::pow(y, hdr_power) + hdr_lift * std::min(1.0, y / 0.02);
            const double scale = target / y;
            c[0] *= scale; c[1] *= scale; c[2] *= scale;
            const double g = y * scale;
            c[0] = g + (c[0] - g) * hdr_sat;
            c[1] = g + (c[1] - g) * hdr_sat;
            c[2] = g + (c[2] - g) * hdr_sat;
        }
    }

    const double k = is_hdr ? 0.85 : 0.90;
    const double peak = std::max({c[0], c[1], c[2]});
    if (peak > k) {
        const double eased = k + (1.0 - k) * (1.0 - std::exp(-(peak - k) / (1.0 - k)));
        const double s = eased / peak;
        c[0] *= s; c[1] *= s; c[2] *= s;
    }
    return {encode_rec709_oetf(c[0]), encode_rec709_oetf(c[1]), encode_rec709_oetf(c[2])};
}

std::vector<uint8_t> bake_source_color_lut64_rgba8(SourceColorSpace space) {
    constexpr int N = 64;
    std::vector<uint8_t> cube(static_cast<size_t>(N) * N * N * 4);
    size_t idx = 0;
    for (int bi = 0; bi < N; ++bi) {
        const double bf = static_cast<double>(bi) / (N - 1);
        for (int gi = 0; gi < N; ++gi) {
            const double gf = static_cast<double>(gi) / (N - 1);
            for (int ri = 0; ri < N; ++ri) {
                const double rf = static_cast<double>(ri) / (N - 1);
                const RGB3 out = convert_source_to_rec709(space, {rf, gf, bf});
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(out[0]) * 255.0));
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(out[1]) * 255.0));
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(out[2]) * 255.0));
                cube[idx++] = 255;
            }
        }
    }
    return cube;
}

std::vector<uint8_t> bake_combined_lut32_rgba8(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space
) {
    const bool has_src = (source_space != SourceColorSpace::Standard);
    const bool has_hs = hue_sat.has_value() && hue_sat->on && !hue_sat->shifts.empty();
    const bool has_lv = levels.has_value() && levels->on && !levels->is_neutral();
    if (!has_src && !has_hs && !has_lv) return bake_grade_lut32_rgba8(grade);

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
                RGB3 c = has_src ? convert_source_to_rec709(source_space, {rf, gf, bf}) : RGB3{rf, gf, bf};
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
                if (has_hs) c = apply_hue_saturation(c, *hue_sat);
                if (has_lv) c = apply_levels(c, *levels);
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[0]) * 255.0));
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[1]) * 255.0));
                data[idx++] = static_cast<uint8_t>(std::lround(clamp01(c[2]) * 255.0));
                data[idx++] = 255;
            }
        }
    }
    return data;
}

uint16_t float32_to_float16_bits(float v) {
    uint32_t f = 0;
    std::memcpy(&f, &v, sizeof(f));
    const uint32_t sign = (f >> 16) & 0x8000u;
    int32_t exp = static_cast<int32_t>((f >> 23) & 0xFFu) - 127 + 15;
    uint32_t mant = f & 0x007FFFFFu;
    if (exp <= 0) {
        if (exp < -10) return static_cast<uint16_t>(sign);
        mant = (mant | 0x00800000u) >> (1 - exp);
        return static_cast<uint16_t>(sign | ((mant + 0x00001000u) >> 13));
    }
    if (exp >= 31) {
        return static_cast<uint16_t>(sign | 0x7BFFu);
    }
    return static_cast<uint16_t>(sign | (static_cast<uint32_t>(exp) << 10) | ((mant + 0x00001000u) >> 13));
}

float float16_bits_to_float32(uint16_t h) {
    const uint32_t sign = static_cast<uint32_t>(h & 0x8000u) << 16;
    const uint32_t exp = (h >> 10) & 0x1Fu;
    const uint32_t mant = h & 0x03FFu;
    uint32_t f = 0;
    if (exp == 0) {
        if (mant == 0) {
            f = sign;
        } else {
            uint32_t m = mant;
            int32_t e = -14;
            while ((m & 0x0400u) == 0) { m <<= 1; --e; }
            m &= 0x03FFu;
            f = sign | (static_cast<uint32_t>(e + 127) << 23) | (m << 13);
        }
    } else if (exp == 31) {
        f = sign | 0x7F800000u | (mant << 13);
    } else {
        f = sign | ((exp + 112u) << 23) | (mant << 13);
    }
    float out = 0.0f;
    std::memcpy(&out, &f, sizeof(out));
    return out;
}

namespace {
double rec709_eotf_lin(double v) {
    v = clamp01(v);
    return (v < 0.081) ? (v / 4.5) : std::pow((v + 0.099) / 1.099, 1.0 / 0.45);
}
} // namespace

std::vector<float> bake_combined_lut64_rgba32f(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space,
    bool linear_output
) {
    constexpr int N = 64;
    std::vector<float> data(static_cast<size_t>(N) * N * N * 4);
    const bool has_src = (source_space != SourceColorSpace::Standard);
    const bool has_hs = hue_sat.has_value() && hue_sat->on && !hue_sat->shifts.empty();
    const bool has_lv = levels.has_value() && levels->on && !levels->is_neutral();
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
                RGB3 c = has_src ? convert_source_to_rec709(source_space, {rf, gf, bf}) : RGB3{rf, gf, bf};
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
                if (has_hs) c = apply_hue_saturation(c, *hue_sat);
                if (has_lv) c = apply_levels(c, *levels);
                if (linear_output) {
                    data[idx++] = static_cast<float>(rec709_eotf_lin(c[0]));
                    data[idx++] = static_cast<float>(rec709_eotf_lin(c[1]));
                    data[idx++] = static_cast<float>(rec709_eotf_lin(c[2]));
                } else {
                    data[idx++] = static_cast<float>(clamp01(c[0]));
                    data[idx++] = static_cast<float>(clamp01(c[1]));
                    data[idx++] = static_cast<float>(clamp01(c[2]));
                }
                data[idx++] = 1.0f;
            }
        }
    }
    return data;
}

std::vector<uint16_t> bake_combined_lut64_rgba16f(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space,
    bool linear_output
) {
    const auto f32 = bake_combined_lut64_rgba32f(grade, hue_sat, levels, source_space, linear_output);
    std::vector<uint16_t> out(f32.size());
    for (size_t i = 0; i < f32.size(); ++i) {
        out[i] = float32_to_float16_bits(f32[i]);
    }
    return out;
}

std::array<double, 4> evaluate_chroma_key(const RGB3& rgb, const ChromaKey& key) {
    if (!key.on) return {rgb[0], rgb[1], rgb[2], 1.0};
    const double low = 0.32 * (1.0 - std::clamp(key.threshold, 0.0, 100.0) / 100.0) + 0.02;
    const double width = 0.01 + std::clamp(key.feather, 0.0, 100.0) / 100.0 * 0.30;
    const double screen = key.blue ? rgb[2] : rgb[1];
    const double others = key.blue ? std::max(rgb[0], rgb[1]) : std::max(rgb[0], rgb[2]);
    const double amount = screen - others;
    const double gone = smoothstep_d(low, low + width, amount);
    const double alpha = 1.0 - gone;
    const double spill = (amount > 0.0) ? smoothstep_d(0.0, low + width, amount) : 0.0;
    const double cleaned = screen - (screen - others) * spill;
    RGB3 out = rgb;
    if (key.blue) out[2] = cleaned;
    else out[1] = cleaned;
    return {clamp01(out[0]), clamp01(out[1]), clamp01(out[2]), clamp01(alpha)};
}

std::vector<uint8_t> bake_chroma_key_lut48_rgba8(const ChromaKey& key) {
    constexpr int N = 48;
    std::vector<uint8_t> cube(static_cast<size_t>(N) * N * N * 4);
    size_t idx = 0;
    for (int bi = 0; bi < N; ++bi) {
        const double bf = static_cast<double>(bi) / (N - 1);
        for (int gi = 0; gi < N; ++gi) {
            const double gf = static_cast<double>(gi) / (N - 1);
            for (int ri = 0; ri < N; ++ri) {
                const double rf = static_cast<double>(ri) / (N - 1);
                const auto keyed = evaluate_chroma_key({rf, gf, bf}, key);
                const double a = keyed[3];
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(keyed[0] * a) * 255.0));
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(keyed[1] * a) * 255.0));
                cube[idx++] = static_cast<uint8_t>(std::lround(clamp01(keyed[2] * a) * 255.0));
                cube[idx++] = static_cast<uint8_t>(std::lround(a * 255.0));
            }
        }
    }
    return cube;
}

std::array<float, 64> compute_histogram_64(const uint8_t* rgba, uint32_t width, uint32_t height) {
    std::array<float, 64> hist{};
    if (!rgba || width == 0 || height == 0) return hist;
    const size_t total = static_cast<size_t>(width) * height;
    const size_t step = total > 65536 ? (total / 65536) : 1;
    std::array<uint32_t, 64> counts{};
    uint32_t max_c = 1;
    for (size_t i = 0; i < total; i += step) {
        const size_t o = i * 4;
        const double lum = 0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2];
        const int bin = std::clamp(static_cast<int>(lum / 4.0), 0, 63);
        max_c = std::max(max_c, ++counts[static_cast<size_t>(bin)]);
    }
    for (size_t i = 0; i < 64; ++i) {
        hist[i] = static_cast<float>(counts[i]) / static_cast<float>(max_c);
    }
    return hist;
}

VideoScopes compute_video_scopes(const uint8_t* rgba, uint32_t width, uint32_t height) {
    VideoScopes sc;
    constexpr uint32_t kCols = VideoScopes::kCols;
    constexpr uint32_t kRows = VideoScopes::kRows;
    constexpr size_t kGridSize = static_cast<size_t>(kCols) * kRows;
    sc.waveform_luma.assign(kGridSize, 0);
    sc.parade_r.assign(kGridSize, 0);
    sc.parade_g.assign(kGridSize, 0);
    sc.parade_b.assign(kGridSize, 0);
    if (!rgba || width == 0 || height == 0) return sc;

    const uint32_t step_x = (width > 384) ? std::max<uint32_t>(1, width / 256) : 1;
    const uint32_t step_y = (height > 216) ? std::max<uint32_t>(1, height / 144) : 1;

    std::array<uint32_t, 64> hist_counts{};
    std::vector<uint32_t> wf_cnt(kGridSize, 0);
    std::vector<uint32_t> pr_cnt(kGridSize, 0);
    std::vector<uint32_t> pg_cnt(kGridSize, 0);
    std::vector<uint32_t> pb_cnt(kGridSize, 0);

    uint64_t sampled = 0;
    double sum_l = 0.0, sum_r = 0.0, sum_g = 0.0, sum_b = 0.0;
    uint64_t clip_blk = 0, clip_wht = 0, clip_r = 0, clip_g = 0, clip_b = 0;

    struct ZoneAccum {
        uint64_t count = 0;
        double sum_wc = 0.0;
        double sum_gm = 0.0;
    };
    ZoneAccum z_sh{}, z_mid{}, z_hi{};
    std::array<uint64_t, 12> hue_counts{};
    uint64_t sat_pixels = 0;

    for (uint32_t y = 0; y < height; y += step_y) {
        const uint8_t* row = rgba + static_cast<size_t>(y) * width * 4u;
        for (uint32_t x = 0; x < width; x += step_x) {
            const uint8_t r = row[x * 4u + 0u];
            const uint8_t g = row[x * 4u + 1u];
            const uint8_t b = row[x * 4u + 2u];
            const double lum = std::clamp(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.0, 255.0);
            const uint32_t l_bin = static_cast<uint32_t>(std::clamp(static_cast<int>(lum / 4.0), 0, 63));
            const uint32_t r_bin = static_cast<uint32_t>(r >> 2);
            const uint32_t g_bin = static_cast<uint32_t>(g >> 2);
            const uint32_t b_bin = static_cast<uint32_t>(b >> 2);
            const uint32_t col = std::min<uint32_t>(kCols - 1, static_cast<uint32_t>((static_cast<uint64_t>(x) * kCols) / width));

            ++hist_counts[l_bin];
            ++wf_cnt[static_cast<size_t>(63u - l_bin) * kCols + col];
            ++pr_cnt[static_cast<size_t>(63u - r_bin) * kCols + col];
            ++pg_cnt[static_cast<size_t>(63u - g_bin) * kCols + col];
            ++pb_cnt[static_cast<size_t>(63u - b_bin) * kCols + col];

            sum_l += lum;
            sum_r += static_cast<double>(r);
            sum_g += static_cast<double>(g);
            sum_b += static_cast<double>(b);

            const double rn = static_cast<double>(r) / 255.0;
            const double gn = static_cast<double>(g) / 255.0;
            const double bn = static_cast<double>(b) / 255.0;
            const double yn = lum / 255.0;
            const double wc = rn - bn;
            const double gm = gn - 0.5 * (rn + bn);
            ZoneAccum& za = (yn < 0.30) ? z_sh : (yn <= 0.70 ? z_mid : z_hi);
            ++za.count;
            za.sum_wc += wc;
            za.sum_gm += gm;

            const double cmax = std::max({rn, gn, bn});
            const double cmin = std::min({rn, gn, bn});
            const double delta = cmax - cmin;
            const double sat = (cmax > 1e-6) ? (delta / cmax) : 0.0;
            if (sat >= 0.12 && cmax >= 0.08 && delta > 1e-6) {
                double hue_deg = 0.0;
                if (cmax == rn) {
                    hue_deg = 60.0 * std::fmod(((gn - bn) / delta) + 6.0, 6.0);
                } else if (cmax == gn) {
                    hue_deg = 60.0 * (((bn - rn) / delta) + 2.0);
                } else {
                    hue_deg = 60.0 * (((rn - gn) / delta) + 4.0);
                }
                if (hue_deg < 0.0) hue_deg += 360.0;
                const size_t h_idx = static_cast<size_t>(std::floor(std::fmod(hue_deg + 15.0, 360.0) / 30.0)) % 12u;
                ++hue_counts[h_idx];
                ++sat_pixels;
            }

            if (lum <= 4.0) ++clip_blk;
            if (lum >= 251.0) ++clip_wht;
            if (r >= 252) ++clip_r;
            if (g >= 252) ++clip_g;
            if (b >= 252) ++clip_b;
            ++sampled;
        }
    }

    if (sampled == 0) return sc;
    const double n_d = static_cast<double>(sampled);

    uint32_t max_h = 1;
    for (uint32_t c : hist_counts) max_h = std::max(max_h, c);
    double cdf = 0.0;
    bool got_p5 = false, got_p50 = false, got_p95 = false;
    for (size_t i = 0; i < 64; ++i) {
        sc.histogram_luma[i] = static_cast<float>(hist_counts[i]) / static_cast<float>(max_h);
        const double prob = static_cast<double>(hist_counts[i]) / n_d;
        const double center = (static_cast<double>(i) + 0.5) / 64.0;
        cdf += prob;
        if (!got_p5 && cdf >= 0.05) { sc.p5 = center; got_p5 = true; }
        if (!got_p50 && cdf >= 0.50) { sc.p50 = center; got_p50 = true; }
        if (!got_p95 && cdf >= 0.95) { sc.p95 = center; got_p95 = true; }
    }

    auto normalize_grid = [](const std::vector<uint32_t>& src, std::vector<uint8_t>& dst) {
        for (uint32_t col = 0; col < kCols; ++col) {
            uint32_t col_max = 0;
            for (uint32_t row = 0; row < kRows; ++row) {
                col_max = std::max(col_max, src[static_cast<size_t>(row) * kCols + col]);
            }
            if (col_max == 0) continue;
            const double inv = 1.0 / static_cast<double>(col_max);
            for (uint32_t row = 0; row < kRows; ++row) {
                const uint32_t v = src[static_cast<size_t>(row) * kCols + col];
                if (v == 0) continue;
                const double norm = std::sqrt(static_cast<double>(v) * inv);
                dst[static_cast<size_t>(row) * kCols + col] =
                    static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(norm * 255.0)), 1, 255));
            }
        }
    };
    normalize_grid(wf_cnt, sc.waveform_luma);
    normalize_grid(pr_cnt, sc.parade_r);
    normalize_grid(pg_cnt, sc.parade_g);
    normalize_grid(pb_cnt, sc.parade_b);

    sc.mean_luma = sum_l / (n_d * 255.0);
    sc.mean_r = sum_r / (n_d * 255.0);
    sc.mean_g = sum_g / (n_d * 255.0);
    sc.mean_b = sum_b / (n_d * 255.0);
    sc.clipped_black_pct = static_cast<double>(clip_blk) / n_d * 100.0;
    sc.clipped_white_pct = static_cast<double>(clip_wht) / n_d * 100.0;
    sc.clipped_r_pct = static_cast<double>(clip_r) / n_d * 100.0;
    sc.clipped_g_pct = static_cast<double>(clip_g) / n_d * 100.0;
    sc.clipped_b_pct = static_cast<double>(clip_b) / n_d * 100.0;

    auto finish_zone = [n_d](const ZoneAccum& z) -> LumaZoneCast {
        LumaZoneCast out;
        out.pixel_pct = static_cast<double>(z.count) / n_d * 100.0;
        if (z.count > 0) {
            out.warm_cool = z.sum_wc / static_cast<double>(z.count);
            out.green_magenta = z.sum_gm / static_cast<double>(z.count);
        }
        return out;
    };
    sc.shadows_cast = finish_zone(z_sh);
    sc.midtones_cast = finish_zone(z_mid);
    sc.highlights_cast = finish_zone(z_hi);

    static constexpr const char* kHueNames[12] = {
        "red", "orange", "yellow", "yellow_green", "green", "cyan_green",
        "cyan", "sky_blue", "blue", "purple", "magenta", "rose"
    };
    sc.neutral_pixel_pct = static_cast<double>(sampled - sat_pixels) / n_d * 100.0;
    sc.hue_distribution_12.clear();
    sc.hue_distribution_12.reserve(12);
    size_t top_hue_idx = 0;
    uint64_t top_hue_cnt = 0;
    for (size_t i = 0; i < 12; ++i) {
        const double pct = (sat_pixels > 0) ? (static_cast<double>(hue_counts[i]) / static_cast<double>(sat_pixels) * 100.0) : 0.0;
        sc.hue_distribution_12.push_back({kHueNames[i], pct});
        if (hue_counts[i] > top_hue_cnt) {
            top_hue_cnt = hue_counts[i];
            top_hue_idx = i;
        }
    }

    const double avg_rgb = (sc.mean_r + sc.mean_g + sc.mean_b) / 3.0;
    const double dr = sc.mean_r - avg_rgb;
    const double dg = sc.mean_g - avg_rgb;
    const double db = sc.mean_b - avg_rgb;
    const double max_dev = std::max({std::abs(dr), std::abs(dg), std::abs(db)});
    if (max_dev < 0.035) {
        sc.color_cast = "neutral";
    } else if (dr > 0.035 && dg > 0.02 && db < -0.035) {
        sc.color_cast = "yellow";
    } else if (dr > 0.035 && db > 0.02 && dg < -0.035) {
        sc.color_cast = "magenta";
    } else if (dg > 0.035 && db > 0.02 && dr < -0.035) {
        sc.color_cast = "cyan";
    } else if (dr >= dg && dr >= db) {
        sc.color_cast = (dr > 0.12) ? "red" : "warm";
    } else if (dg >= dr && dg >= db) {
        sc.color_cast = "green";
    } else {
        sc.color_cast = (db > 0.12) ? "blue" : "cool";
    }

    // Build concise 1-sentence LLM diagnostic summary.
    auto describe_zone = [](const char* label, const LumaZoneCast& z) -> std::string {
        if (z.pixel_pct < 3.0) return "";
        if (std::abs(z.warm_cool) < 0.05 && std::abs(z.green_magenta) < 0.04) return "";
        std::string s = std::string(label) + " lean ";
        if (std::abs(z.warm_cool) >= std::abs(z.green_magenta)) {
            s += (z.warm_cool > 0.0) ? "warm" : "cool";
        } else {
            s += (z.green_magenta > 0.0) ? "green" : "magenta";
        }
        return s;
    };
    const std::string exp_label = (sc.mean_luma < 0.28) ? "underexposed/dark"
        : ((sc.mean_luma > 0.72) ? "bright/high-key" : "well-exposed");
    std::string tone_note;
    for (const auto& ztxt : {describe_zone("shadows", sc.shadows_cast),
                             describe_zone("midtones", sc.midtones_cast),
                             describe_zone("highlights", sc.highlights_cast)}) {
        if (ztxt.empty()) continue;
        if (!tone_note.empty()) tone_note += ", ";
        tone_note += ztxt;
    }
    if (tone_note.empty()) tone_note = "tonal balance is neutral across shadows/midtones/highlights";
    std::string hue_note = (sat_pixels > 0 && top_hue_cnt * 100 >= sat_pixels * 15)
        ? (std::string("dominant hue is ") + kHueNames[top_hue_idx] + " (" +
           std::to_string(static_cast<int>(std::lround(sc.hue_distribution_12[top_hue_idx].pct))) + "% of saturated pixels)")
        : "mostly neutral/achromatic palette";
    std::string clip_note;
    if (sc.clipped_white_pct > 2.0) clip_note = "; highlight clipping detected";
    else if (sc.clipped_black_pct > 8.0) clip_note = "; crushed blacks detected";
    sc.summary = "Frame is " + exp_label + " (mean luma " +
                 std::to_string(static_cast<int>(std::lround(sc.mean_luma * 100.0))) + "%), " +
                 tone_note + ", " + hue_note + clip_note + ".";
    return sc;
}

} // namespace directcut
