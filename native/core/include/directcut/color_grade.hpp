#pragma once

#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "directcut/types.hpp"

namespace directcut {

using RGB3 = std::array<double, 3>;

/// Adobe/DaVinci Resolve 3D .cube LUT with trilinear interpolation.
struct CubeLUT {
    int size = 0;
    std::vector<float> values; // size^3 * 3 floats, R fastest, then G, then B

    static std::optional<CubeLUT> parse_text(const std::string& text);
    static std::optional<CubeLUT> load_file(const std::string& utf8_path);

    RGB3 sample(const RGB3& rgb) const;
};

/// Evaluates any of the 8 built-in Looks (+ retired "Faded") on Rec.709 RGB in [0..1].
std::optional<RGB3> apply_built_in_look(const std::string& look_name, const RGB3& rgb);

/// Thread-safe cached loader for .cube files.
std::shared_ptr<const CubeLUT> get_cached_cube_lut(const std::string& utf8_path);

/// Bakes Look (built-in or .cube) mixed at `look_intensity`, followed by user grade/wheels,
/// into a 32x32x32 RGBA8 3D LUT matching Editroom GradeBaker.
std::vector<uint8_t> bake_grade_lut32_rgba8(const ColorGrade& grade);

/// Evaluates the complete ColorGrade (Look + mix + user grade) on a single RGB triplet.
RGB3 evaluate_color_grade_rgb(const ColorGrade& grade, const RGB3& rgb);

/// Photoshop-compatible 7-range Hue/Saturation adjustment (master + 6 hue bands, 15..45 deg falloff).
RGB3 apply_hue_saturation(const RGB3& rgb, const HueSaturation& hs);

/// Black/White/Midtones Levels adjustment.
RGB3 apply_levels(const RGB3& rgb, const LevelsAdjust& lv);

/// Converts an encoded pixel in `space` into Rec.709 [0..1] with smooth highlight roll-off.
RGB3 convert_source_to_rec709(SourceColorSpace space, const RGB3& rgb);

/// Bakes a 64x64x64 RGBA8 3D LUT for Apple Log / Apple Log 2 / HLG / PQ -> Rec.709 restoration.
std::vector<uint8_t> bake_source_color_lut64_rgba8(SourceColorSpace space);

/// Unified 32^3 LUT baker combining optional SourceColorSpace -> ColorGrade -> HueSaturation -> Levels.
std::vector<uint8_t> bake_combined_lut32_rgba8(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space = SourceColorSpace::Standard
);

/// Converts IEEE-754 float32 to IEEE-754 binary16 (half-float) bits for RGBA16Float GPU textures.
uint16_t float32_to_float16_bits(float v);
float float16_bits_to_float32(uint16_t h);

/// High-precision 64^3 Float32 3D LUT combining SourceColorSpace -> ColorGrade -> HueSaturation -> Levels.
/// When `linear_output == true`, converts final RGB through exact Rec.709 EOTF into linear light for RGBA16Float compositing.
std::vector<float> bake_combined_lut64_rgba32f(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space = SourceColorSpace::Standard,
    bool linear_output = true
);

/// Packed 64^3 RGBA16Float (uint16_t half-float) 3D LUT ready for hardware trilinear WebGPU sampling.
std::vector<uint16_t> bake_combined_lut64_rgba16f(
    const ColorGrade& grade,
    const std::optional<HueSaturation>& hue_sat,
    const std::optional<LevelsAdjust>& levels,
    SourceColorSpace source_space = SourceColorSpace::Standard,
    bool linear_output = true
);

/// Evaluates green/blue screen chroma key with spill suppression, returning {r, g, b, alpha}.
std::array<double, 4> evaluate_chroma_key(const RGB3& rgb, const ChromaKey& key);

/// Bakes a 48x48x48 premultiplied RGBA8 chroma-key LUT matching Editroom ClipEffects.table.
std::vector<uint8_t> bake_chroma_key_lut48_rgba8(const ChromaKey& key);

/// Computes a normalized 64-bin Rec.709 luminance histogram [0..1] from RGBA8 pixels.
std::array<float, 64> compute_histogram_64(const uint8_t* rgba, uint32_t width, uint32_t height);

struct LumaZoneCast {
    double warm_cool = 0.0;     // (R - B) in [-1..1] (>0 warm, <0 cool)
    double green_magenta = 0.0; // (G - 0.5*(R+B)) in [-1..1] (>0 green, <0 magenta)
    double pixel_pct = 0.0;     // percentage of frame pixels in this luma band [0..100]
};

struct NamedHueBucket {
    std::string name; // 12 named hues: red, orange, yellow, yellow_green, green, cyan_green, cyan, sky_blue, blue, purple, magenta, rose
    double pct = 0.0; // percentage of saturated pixels [0..100]
};

/// Professional 3-in-1 video scopes: 64-bin Luma Histogram + 128x64 Luma Waveform + 128x64 RGB Parade
/// plus statistical exposure, 3-zone tonal color-cast, 12-hue distribution & LLM summary diagnostics.
struct VideoScopes {
    static constexpr uint32_t kCols = 128;
    static constexpr uint32_t kRows = 64;

    std::array<float, 64> histogram_luma{}; // peak-normalized [0..1]
    // 128x64 density grids (row 0 = top/brightest 255, row 63 = bottom/darkest 0), values [0..255]
    std::vector<uint8_t> waveform_luma;
    std::vector<uint8_t> parade_r;
    std::vector<uint8_t> parade_g;
    std::vector<uint8_t> parade_b;

    double mean_luma = 0.0;
    double mean_r = 0.0;
    double mean_g = 0.0;
    double mean_b = 0.0;
    double p5 = 0.0;
    double p50 = 0.0;
    double p95 = 0.0;
    double clipped_black_pct = 0.0;
    double clipped_white_pct = 0.0;
    double clipped_r_pct = 0.0;
    double clipped_g_pct = 0.0;
    double clipped_b_pct = 0.0;
    std::string color_cast = "neutral";

    // v1.9.0: 3-zone tonal cast (shadows Y<0.30, midtones 0.30..0.70, highlights Y>0.70) & 12 named hues.
    LumaZoneCast shadows_cast;
    LumaZoneCast midtones_cast;
    LumaZoneCast highlights_cast;
    double neutral_pixel_pct = 100.0;
    std::vector<NamedHueBucket> hue_distribution_12;
    std::string summary;
};

/// Computes 3-in-1 VideoScopes (Histogram + 128x64 Waveform + 128x64 RGB Parade + RGB/cast stats) in a single pass.
VideoScopes compute_video_scopes(const uint8_t* rgba, uint32_t width, uint32_t height);

} // namespace directcut
