#pragma once

#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "openeditroom/types.hpp"

namespace openeditroom {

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

} // namespace openeditroom
