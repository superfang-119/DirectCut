// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "directcut/color_grade.hpp"
#include "directcut/types.hpp"

namespace directcut {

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

/// Parameters for GPU-side RGBA8 -> NV12 (4:2:0) compute conversion & async readback.
struct Nv12OutputSpec {
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t y_stride = 0;   // align_up(width, 4); 0 = auto
    bool bt601 = false;      // false = BT.709 (default), true = BT.601
    bool full_range = false; // false = MPEG limited [16..235]/[16..240], true = JPEG full

    uint32_t effective_stride() const {
        const uint32_t w = (width / 2u) * 2u;
        return (y_stride >= w && (y_stride % 4u) == 0u) ? y_stride : ((w + 3u) & ~3u);
    }
    size_t required_bytes() const {
        const uint32_t h = (height / 2u) * 2u;
        return static_cast<size_t>(effective_stride()) * (static_cast<size_t>(h) * 3u / 2u);
    }
};

/// Single visual layer fed into the cross-platform WGSL multi-track compositor.
struct CompositeLayer {
    bool is_solid = false;
    bool has_alpha = false; // true for titles, captions, or transparent overlays (disables opaque occlusion culling)
    uint64_t src_cache_key = 0; // non-zero content UID enables resident GPU texture reuse (0 = always upload)
    RGBA solid_color = RGBA::black();
    uint32_t src_width = 0;
    uint32_t src_height = 0;
    const uint8_t* src_rgba = nullptr;    // non-owning pointer valid during compose_frame()
    const uint8_t* src_nv12_y = nullptr;  // optional packed NV12 Y plane (src_width * src_height)
    const uint8_t* src_nv12_uv = nullptr; // optional packed NV12 UV plane (src_width * (src_height / 2))
    int src_nv12_cs = 0;                  // 0 = BT.709, 1 = BT.601, 2 = BT.2020
    bool src_nv12_full_range = false;

    double scale = 1.0;
    double scale_x = 1.0;  // independent horizontal scale multiplier (Wave 2)
    double scale_y = 1.0;  // independent vertical scale multiplier (Wave 2)
    double rotation = 0.0; // clockwise degrees (Wave 2)
    double offset_x = 0.0; // fraction of canvas width
    double offset_y = 0.0; // fraction of canvas height
    double opacity = 1.0;  // 0...1 (includes fade & dissolve/dip)
    BlendMode blend_mode = BlendMode::Normal; // 8 GPU blend modes (Wave 4B)
    bool flip_h = false;   // horizontal mirror flip (Wave 4B)
    bool flip_v = false;   // vertical mirror flip (Wave 4B)

    bool wipe_enabled = false;
    double wipe_progress = 1.0; // smoothstep progress 0...1

    // Wave 2 (v2.0.0) 16 cinematic GPU transitions, FlexCrop, BackgroundFill & 18 WGSL FX Stack
    bool transition_active = false;
    TransitionKind transition_kind = TransitionKind::Dissolve;
    double transition_progress = 1.0;
    bool transition_outgoing = false;
    double time_sec = 0.0;
    double keyframe_blur = 0.0; // 0..1 normalized blur intensity from keyframes["blur"]

    ColorGrade grade; // identity if untouched
    SourceColorSpace source_color = SourceColorSpace::Standard;
    std::optional<HueSaturation> hue_saturation;
    std::optional<LevelsAdjust> levels;
    std::optional<ChromaKey> green_screen; // supports V1 + Wave 5 V2 (key_color, spill, clip_black, clip_white, shadows, restore, view_matte)
    std::optional<ClipMask> mask;          // legacy single mask (used when `masks` is empty)
    std::vector<ClipMaskItem> masks;       // Wave 5 Phase A1: up to 8 analytical SDF masks with boolean blend modes
    std::optional<DropShadow> drop_shadow;
    std::optional<FlexCrop> flex_crop;
    std::optional<BackgroundFill> background_fill;
    std::vector<ClipFxItem> fx_stack;
    bool enable_fsr1 = false; // per-layer GPU AMD FSR 1.0 sharpen/upscale when enlarged or low-res source

    // Wave 5 Phase A1: Video stabilization similarity compensation (translation + rotation + anti-border zoom)
    double stabilize_dx = 0.0;           // horizontal compensation (fraction of canvas width)
    double stabilize_dy = 0.0;           // vertical compensation (fraction of canvas height)
    double stabilize_rotation_rad = 0.0; // clockwise rotation compensation in radians
    double stabilize_zoom = 1.0;         // anti-black-border zoom multiplier (>= 1.0)

    // Wave 7 Phase 2: Declarative dual-texture WGSL transition package
    std::string transition_package_id;             // non-empty => declarative dual-texture WGSL transition package
    std::map<std::string, double> transition_package_params;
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
    bool is_fx_post_ready() const;
    bool is_fsr1_ready() const;
    bool is_nv12_export_ready();
    const GpuAdapterSummary& summary() const;

    /// Idempotently pre-compiles optional WGSL compute pipelines (HDR16F, separable shadow blur, FSR1, FX post)
    /// and warms up default GPU uniform/LUT resources to eliminate first-scrub UI stutter. Thread-safe.
    bool warmup_pipelines();

    /// Launches non-blocking background thread warmup (safely joined on destruction). Idempotent.
    void warmup_pipelines_async();

    /// Telemetry for the persistent dual-slot GPU staging readback ring (allocations vs zero-alloc reuses).
    StagingRingStats staging_ring_stats() const;

    /// Telemetry for resident GPU source-texture cache hits vs PCIe texture uploads.
    uint64_t src_tex_cache_hits() const;
    uint64_t src_tex_uploads() const;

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

    /// Submits compositing + GPU RGBA8->NV12 compute conversion into async readback slot (0 or 1)
    /// without blocking CPU on GPU fence. Pair with `collect_compose_nv12(slot_idx, ...)`.
    bool submit_compose_nv12_async(
        const std::vector<CompositeLayer>& layers,
        const Nv12OutputSpec& spec,
        uint32_t slot_idx,
        bool linear_hdr_16f = false
    );

    /// Waits for async NV12 slot (0 or 1), copies contiguous [Y + UV] bytes to `dst_nv12`, and unmaps.
    bool collect_compose_nv12(
        uint32_t slot_idx,
        uint8_t* dst_nv12,
        size_t dst_bytes
    );

    /// Discards an uncollected async NV12 slot (e.g. on cancellation or error abort).
    void discard_compose_nv12(uint32_t slot_idx);

    /// Synchronous convenience wrapper: GPU composite + NV12 compute readback into `dst_nv12`.
    bool compose_frame_nv12_into(
        const std::vector<CompositeLayer>& layers,
        const Nv12OutputSpec& spec,
        uint8_t* dst_nv12,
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

    /// Runs a single declarative video FX package WGSL pass on an RGBA8 image offscreen for golden-pixel testing.
    /// Automatically initializes an isolated WebGPU device when needed and guards WGSL compilation with error scopes.
    bool apply_fx_package_rgba_for_test(
        const std::string& pkg_id,
        const uint8_t* src_rgba,
        uint32_t width,
        uint32_t height,
        double time_sec,
        double intensity,
        const std::map<std::string, double>& params,
        std::vector<uint8_t>& out_rgba,
        std::string* out_error = nullptr
    );

    /// Runs a single declarative dual-texture transition package WGSL pass on two RGBA8 images offscreen for golden-pixel testing.
    /// Automatically initializes an isolated WebGPU device when needed and guards WGSL compilation with validation error scopes.
    bool apply_transition_package_rgba_for_test(
        const std::string& pkg_id,
        const uint8_t* rgba_a,
        const uint8_t* rgba_b,
        uint32_t width,
        uint32_t height,
        double progress,
        double time_sec,
        const std::map<std::string, double>& params,
        std::vector<uint8_t>& out_rgba,
        std::string* out_error = nullptr
    );

private:
    bool compose_frame_dispatch(
        const std::vector<CompositeLayer>& layers,
        uint32_t out_width,
        uint32_t out_height,
        uint8_t* dst_rgba,
        size_t dst_bytes,
        bool linear_hdr_16f,
        const Nv12OutputSpec* nv12_spec,
        uint32_t nv12_slot
    );
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace directcut
