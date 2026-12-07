#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "openeditroom/color_grade.hpp"
#include "openeditroom/types.hpp"

namespace openeditroom {

struct GpuAdapterSummary {
    bool available = false;
    std::string device_name;
    std::string backend_name;
    std::string error;
};

/// Result of probing OS/driver external shared GPU texture handle support.
struct SharedTextureCapability {
    bool supported = false;
    std::string backend;
    std::string handle_kind;
    std::string device_name;
    std::string reason;
};

/// Telemetry for the persistent dual-slot GPU readback staging ring.
struct StagingRingStats {
    uint64_t allocations = 0;
    uint64_t reuses = 0;
    uint64_t slot_bytes = 0;
    uint32_t ring_slots = 2;
};

/// Single visual layer fed into the cross-platform WGSL multi-track compositor.
struct CompositeLayer {
    bool is_solid = false;
    bool has_alpha = false; // true for titles, captions, or transparent overlays (disables opaque occlusion culling)
    RGBA solid_color = RGBA::black();
    uint32_t src_width = 0;
    uint32_t src_height = 0;
    const uint8_t* src_rgba = nullptr; // non-owning pointer valid during compose_frame()

    double scale = 1.0;
    double offset_x = 0.0; // fraction of canvas width
    double offset_y = 0.0; // fraction of canvas height
    double opacity = 1.0;  // 0...1 (includes fade & dissolve/dip)

    bool wipe_enabled = false;
    double wipe_progress = 1.0; // smoothstep progress 0...1

    ColorGrade grade; // identity if untouched
    SourceColorSpace source_color = SourceColorSpace::Standard;
    std::optional<HueSaturation> hue_saturation;
    std::optional<LevelsAdjust> levels;
    std::optional<ChromaKey> green_screen;
    std::optional<ClipMask> mask;
    std::optional<DropShadow> drop_shadow;
    bool enable_fsr1 = false; // per-layer GPU AMD FSR 1.0 sharpen/upscale when enlarged or low-res source
};

/// Cross-platform WebGPU compositor powered by wgpu-native + single-source WGSL shaders.
class WgpuCompositor {
public:
    WgpuCompositor();
    ~WgpuCompositor();

    WgpuCompositor(const WgpuCompositor&) = delete;
    WgpuCompositor& operator=(const WgpuCompositor&) = delete;

    /// Initializes WebGPU instance, adapter, device, and compiles grade_lut.wgsl + composite_layer.wgsl.
    GpuAdapterSummary initialize(const std::string& shader_dir);

    bool is_ready() const;
    bool is_hdr16f_ready() const;
    bool is_separable_shadow_ready() const;
    const GpuAdapterSummary& summary() const;

    /// Telemetry for the persistent dual-slot GPU staging readback ring (allocations vs zero-alloc reuses).
    StagingRingStats staging_ring_stats() const;

    /// Probes active WebGPU adapter/OS external shared texture capability (DXGI/Vulkan Win32/IOSurface/dma-buf).
    SharedTextureCapability probe_shared_texture_support() const;

    /// Releases transient 4K ping-pong, source texture pools, and readback buffers after heavy export jobs.
    void purge_transient_pools();

    /// Runs the cross-platform 32^3 3D LUT WGSL compute shader on an RGBA8 image on the GPU.
    std::vector<uint8_t> apply_grade_lut32(
        const std::vector<uint8_t>& rgba8_in,
        uint32_t width,
        uint32_t height,
        const ColorGrade& grade
    );

    /// Zero-intermediate-allocation direct compositing into caller-supplied RGBA8 memory
    /// (such as a SharedFrameRing slot or reusable staging buffer) via persistent dual-slot GPU staging buffers.
    bool compose_frame_into(
        const std::vector<CompositeLayer>& layers,
        uint32_t out_width,
        uint32_t out_height,
        uint8_t* dst_rgba,
        size_t dst_bytes,
        bool linear_hdr_16f = false
    );

    /// Composites ordered bottom-to-top layers into an RGBA8 canvas using composite_layer.wgsl
    /// (with opaque full-canvas occlusion culling, aspect-fit, transform, LUT, wipe, separable shadow, per-layer FSR1, and SourceOver).
    /// Automatically engages RGBA16Float linear HDR working space + 64^3 Float16 LUT when `linear_hdr_16f` is true
    /// or any layer uses non-standard HDR/Log source color.
    std::vector<uint8_t> compose_frame(
        const std::vector<CompositeLayer>& layers,
        uint32_t out_width,
        uint32_t out_height,
        bool linear_hdr_16f = false
    );

    /// Composites layers in true 16-bit floating-point linear HDR working space (`RGBA16Float`) and returns raw half-float pixels.
    std::vector<uint16_t> compose_frame_rgba16f(
        const std::vector<CompositeLayer>& layers,
        uint32_t out_width,
        uint32_t out_height
    );

    /// Upscales RGBA8 image using cross-platform AMD FidelityFX FSR 1.0 (EASU + RCAS) WGSL compute shader.
    std::vector<uint8_t> upscale_fsr1(
        const std::vector<uint8_t>& rgba8_in,
        uint32_t in_width,
        uint32_t in_height,
        uint32_t out_width,
        uint32_t out_height,
        float sharpness = 0.35f
    );

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace openeditroom
