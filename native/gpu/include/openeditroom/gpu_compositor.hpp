#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "openeditroom/types.hpp"

namespace openeditroom {

struct GpuAdapterSummary {
    bool available = false;
    std::string device_name;
    std::string backend_name;
    std::string error;
};

/// Cross-platform WebGPU compositor powered by wgpu-native + single-source WGSL shaders.
class WgpuCompositor {
public:
    WgpuCompositor();
    ~WgpuCompositor();

    WgpuCompositor(const WgpuCompositor&) = delete;
    WgpuCompositor& operator=(const WgpuCompositor&) = delete;

    /// Initializes WebGPU instance, adapter, device, and compiles grade_lut.wgsl.
    GpuAdapterSummary initialize(const std::string& shader_dir);

    bool is_ready() const;
    const GpuAdapterSummary& summary() const;

    /// Runs the cross-platform 32^3 3D LUT WGSL compute shader on an RGBA8 image on the GPU.
    std::vector<uint8_t> apply_grade_lut32(
        const std::vector<uint8_t>& rgba8_in,
        uint32_t width,
        uint32_t height,
        const ColorGrade& grade
    );

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace openeditroom
