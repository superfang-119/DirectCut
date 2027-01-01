// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/color_grade.hpp"
#include "directcut/fx_package_loader.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/room_io.hpp"
#include "directcut/shared_frame_ring.hpp"
#include "wgpu_cpu_sdf.hpp"
#include "wgpu_nv12_export.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <unordered_map>

#include <webgpu/webgpu.h>
#include <webgpu/wgpu.h>

namespace fs = std::filesystem;

namespace directcut {

namespace {

struct alignas(16) LayerUniforms {
    float scale_x;
    float scale_y;
    float offset_x;
    float offset_y;
    float opacity;
    float wipe_progress;
    uint32_t wipe_mode;
    uint32_t is_solid;
    float solid_r;
    float solid_g;
    float solid_b;
    float solid_a;

    uint32_t key_mode;   // 0=off, 1=green, 2=blue
    float key_low;
    float key_width;
    uint32_t mask_on;

    float mask_x;
    float mask_y;
    float mask_w;
    float mask_h;
    float mask_corners;
    float mask_feather;
    float mask_shadow;
    uint32_t flags;      // bit0 = clear_base, bit1 = lut_bypass

    float mask_rot_cos;
    float mask_rot_sin;
    uint32_t mask_keep_outside;
    float mask_erode;

    float ds_r;
    float ds_g;
    float ds_b;
    float ds_opacity;

    float ds_offset_x;
    float ds_offset_y;
    float ds_blur;
    uint32_t blend_mode;

    // Wave 2 (v2.0.0): Layer rotation, 16 transitions, FlexCrop & BackgroundFill (offset 144..191)
    float layer_rot_cos;
    float layer_rot_sin;
    uint32_t trans_mode;
    float trans_progress;

    float crop_top;
    float crop_bottom;
    float crop_left;
    float crop_right;

    float crop_radius;
    uint32_t trans_outgoing;
    float time_sec;
    float bg_blur_dim;

    // Wave 5 Phase A1: Stabilization similarity compensation + ChromaKey V2 (offset 192..255 -> 256 bytes)
    float stab_dx;
    float stab_dy;
    float stab_rot_cos;
    float stab_rot_sin;

    float stab_zoom;
    float key_r;
    float key_g;
    float key_b;

    float key_spill;
    float key_clip_black;
    float key_clip_white;
    float key_shadows;

    float key_restore;
    uint32_t key_view_matte;
    uint32_t _pad_w5_0;
    uint32_t _pad_w5_1;
};
static_assert(sizeof(LayerUniforms) == 256, "LayerUniforms must match WGSL 256-byte layout");
static_assert(sizeof(LayerUniforms) % 16 == 0, "LayerUniforms must be 16-byte aligned");

constexpr size_t kMaxGpuMasks = 8;

struct alignas(16) MaskItemUniform {
    float x;
    float y;
    float width;
    float height;

    float rot_cos;
    float rot_sin;
    float feather;
    float corners;

    float erode;
    float shadow;
    uint32_t shape;      // 0=rectangle, 1=circle, 2=linear, 3=mirror, 4=heart, 5=star
    uint32_t mode_flags; // bits 0..1: mode (0=add,1=subtract,2=intersect), bit2 (4u)=enabled, bit3 (8u)=keep_outside
};
static_assert(sizeof(MaskItemUniform) == 48, "MaskItemUniform must match WGSL 48-byte layout");
static_assert(sizeof(MaskItemUniform) % 16 == 0, "MaskItemUniform stride must be a multiple of 16 bytes");

struct alignas(16) MaskStackUniform {
    uint32_t count;
    uint32_t _pad0;
    uint32_t _pad1;
    uint32_t _pad2;
    MaskItemUniform items[kMaxGpuMasks];
};
static_assert(sizeof(MaskStackUniform) == 400, "MaskStackUniform must match WGSL 400-byte layout");
static_assert(sizeof(MaskStackUniform) % 16 == 0, "MaskStackUniform must be 16-byte aligned");

struct alignas(16) FxPostUniforms {
    uint32_t fx_kind;
    float intensity;
    float time_sec;
    float aspect;

    float p0;
    float p1;
    float p2;
    float p3;

    float p4;
    float p5;
    float p6;
    float p7;

    uint32_t is_solid;
    float solid_r;
    float solid_g;
    float solid_b;
};
static_assert(sizeof(FxPostUniforms) == 64, "FxPostUniforms must match WGSL 64-byte layout");

struct alignas(16) FxPkgUniforms {
    float res_x;
    float res_y;
    float time;
    float intensity;
    float p[16];
};
static_assert(sizeof(FxPkgUniforms) == 80, "FxPkgUniforms must match WGSL 80-byte layout");
static_assert(sizeof(FxPkgUniforms) % 16 == 0, "FxPkgUniforms must be 16-byte aligned");

struct alignas(16) TransitionPkgUniforms {
    float res_x;
    float res_y;
    float progress;
    float time;
    float p[16];
};
static_assert(sizeof(TransitionPkgUniforms) == 80, "TransitionPkgUniforms must match WGSL 80-byte layout");
static_assert(sizeof(TransitionPkgUniforms) % 16 == 0, "TransitionPkgUniforms must be 16-byte aligned");

uint64_t hash_wgsl_source(const std::string& src) {
    uint64_t h = 14695981039346656037ull;
    for (unsigned char c : src) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ull;
    }
    return h;
}

FxPkgUniforms build_fx_pkg_uniforms(
    const FxPackageManifest& manifest,
    const std::map<std::string, double>& params,
    uint32_t width,
    uint32_t height,
    double time_sec,
    double intensity
) {
    FxPkgUniforms u{};
    u.res_x = static_cast<float>(std::max<uint32_t>(1u, width));
    u.res_y = static_cast<float>(std::max<uint32_t>(1u, height));
    u.time = std::isfinite(time_sec) ? static_cast<float>(time_sec) : 0.0f;
    u.intensity = std::isfinite(intensity) ? static_cast<float>(std::clamp(intensity, 0.0, 1.0)) : 0.0f;
    for (const auto& ps : manifest.params) {
        if (ps.slot < 0 || ps.slot >= 16) continue;
        double val = ps.default_value;
        auto it = params.find(ps.id);
        if (it != params.end() && std::isfinite(it->second)) {
            val = it->second;
        }
        val = std::clamp(val, ps.min_value, ps.max_value);
        if (ps.type == "int") {
            val = std::round(val);
        } else if (ps.type == "bool") {
            val = (val >= 0.5) ? 1.0 : 0.0;
        }
        u.p[ps.slot] = static_cast<float>(val);
    }
    return u;
}

TransitionPkgUniforms build_transition_pkg_uniforms(
    const FxPackageManifest& manifest,
    const std::map<std::string, double>& params,
    uint32_t width,
    uint32_t height,
    double progress,
    double time_sec
) {
    TransitionPkgUniforms u{};
    u.res_x = static_cast<float>(std::max<uint32_t>(1u, width));
    u.res_y = static_cast<float>(std::max<uint32_t>(1u, height));
    u.progress = std::isfinite(progress) ? static_cast<float>(std::clamp(progress, 0.0, 1.0)) : 0.0f;
    u.time = std::isfinite(time_sec) ? static_cast<float>(time_sec) : 0.0f;
    for (const auto& ps : manifest.params) {
        if (ps.slot < 0 || ps.slot >= 16) continue;
        double val = ps.default_value;
        auto it = params.find(ps.id);
        if (it != params.end() && std::isfinite(it->second)) {
            val = it->second;
        }
        val = std::clamp(val, ps.min_value, ps.max_value);
        if (ps.type == "int") {
            val = std::round(val);
        } else if (ps.type == "bool") {
            val = (val >= 0.5) ? 1.0 : 0.0;
        }
        u.p[ps.slot] = static_cast<float>(val);
    }
    return u;
}

struct TransitionPkgPrep {
    TransitionPkgUniforms uniforms{};
    WGPURenderPipeline pipeline = nullptr;
    WGPUBindGroupLayout bgl = nullptr;

    bool is_active() const { return pipeline != nullptr && bgl != nullptr; }
};

struct FxPassItem {
    FxPostUniforms builtin_u{};
    FxPkgUniforms pkg_u{};
    WGPURenderPipeline pkg_pipeline = nullptr;
    WGPUBindGroupLayout pkg_bgl = nullptr;

    bool is_package() const { return pkg_pipeline != nullptr && pkg_bgl != nullptr; }
};

struct FxChainState {
    bool active = false;
    bool solid_init = false;
    RGBA solid_color = RGBA::black();
    uint32_t width = 0;
    uint32_t height = 0;
    std::vector<FxPassItem> passes;
};

uint32_t transition_kind_to_gpu_mode(TransitionKind k) {
    switch (k) {
        case TransitionKind::Dissolve:         return 0u;
        case TransitionKind::Wipe:             return 1u;
        case TransitionKind::DipToBlack:       return 2u;
        case TransitionKind::WhipPanLeft:      return 3u;
        case TransitionKind::WhipPanRight:     return 4u;
        case TransitionKind::AnticipationZoom: return 5u;
        case TransitionKind::ImpactShake:      return 6u;
        case TransitionKind::RackFocus:        return 7u;
        case TransitionKind::BurnDissolve:     return 8u;
        case TransitionKind::PageCurl:         return 9u;
        case TransitionKind::GlitchCut:        return 10u;
        case TransitionKind::FlashWhite:       return 11u;
        case TransitionKind::ZoomBlur:         return 12u;
        case TransitionKind::SlideLeft:        return 13u;
        case TransitionKind::SlideUp:          return 14u;
        case TransitionKind::IrisCircle:       return 15u;
        case TransitionKind::WipeRight:        return 16u;
        case TransitionKind::WipeUp:           return 17u;
        case TransitionKind::WipeDown:         return 18u;
        case TransitionKind::DiagonalWipe:     return 19u;
        case TransitionKind::SlideRight:       return 20u;
        case TransitionKind::SlideDown:        return 21u;
        case TransitionKind::ZoomOut:          return 22u;
        case TransitionKind::SpinBlur:         return 23u;
        case TransitionKind::CrossZoom:        return 24u;
        case TransitionKind::LightLeakCut:     return 25u;
        case TransitionKind::LumaFade:         return 26u;
        case TransitionKind::PixelateCut:      return 27u;
        case TransitionKind::SplitHorizontal:  return 28u;
        case TransitionKind::SplitVertical:    return 29u;
        case TransitionKind::DiamondIris:      return 30u;
        case TransitionKind::RgbGlitchCut:     return 31u;
    }
    return 0u;
}

int fx_kind_to_gpu_id(const std::string& kind) {
    const auto& all = ClipFxItem::built_in_kinds();
    for (size_t i = 0; i < all.size(); ++i) {
        if (all[i] == kind) return static_cast<int>(i);
    }
    return -1;
}

FxPostUniforms build_fx_post_uniforms(
    const ClipFxItem& item,
    float fx_aspect,
    bool is_solid_first,
    const RGBA& solid_color,
    double time_sec
) {
    FxPostUniforms fu{};
    const int gid = fx_kind_to_gpu_id(item.kind);
    fu.fx_kind = static_cast<uint32_t>(std::max(0, gid));
    fu.intensity = static_cast<float>(std::clamp(item.intensity, 0.0, 1.0));
    fu.time_sec = static_cast<float>(time_sec);
    fu.aspect = fx_aspect;

    // Negative sentinel (-1.0f) distinguishes unset params from explicit 0.0 values in fx_post.wgsl.
    auto gp_any = [&](std::initializer_list<const char*> keys, float def = -1.0f) -> float {
        for (const char* k : keys) {
            auto it = item.params.find(k);
            if (it != item.params.end() && std::isfinite(it->second)) {
                return static_cast<float>(it->second);
            }
        }
        return def;
    };

    if (item.kind == "rgb_split") {
        fu.p0 = gp_any({"angle", "p0"}, 0.0f);
        fu.p1 = gp_any({"offset", "p1"}, -1.0f);
        fu.p2 = gp_any({"p2"}, -1.0f);
        fu.p3 = gp_any({"p3"}, -1.0f);
    } else if (item.kind == "duotone") {
        fu.p0 = gp_any({"p0"}, -1.0f);
        fu.p1 = gp_any({"p1"}, -1.0f);
        fu.p2 = gp_any({"hueShadow", "hue_shadow", "p2"}, -1.0f);
        fu.p3 = gp_any({"hueHighlight", "hue_highlight", "p3"}, -1.0f);
    } else {
        fu.p0 = gp_any({"blockSize", "cell_size", "cx", "threshold", "frequency", "slices", "warmth", "size", "curvature", "levels", "strength", "segments", "angle", "p0"}, -1.0f);
        fu.p1 = gp_any({"cy", "feather", "amplitude", "focus_y", "focusY", "jitter", "roughness", "softness", "scanlines", "speed", "p1"}, -1.0f);
        fu.p2 = gp_any({"radius", "band", "bandWidth", "band_width", "spread", "dots", "p2"}, -1.0f);
        fu.p3 = gp_any({"zoom", "invert", "p3"}, -1.0f);
    }
    fu.p4 = gp_any({"region_x", "regionX"}, 0.5f);
    fu.p5 = gp_any({"region_y", "regionY"}, 0.5f);
    fu.p6 = gp_any({"region_w", "regionW"}, 0.0f);
    fu.p7 = gp_any({"region_h", "regionH"}, 0.0f);
    fu.is_solid = is_solid_first ? 1u : 0u;
    fu.solid_r = static_cast<float>(solid_color.r);
    fu.solid_g = static_cast<float>(solid_color.g);
    fu.solid_b = static_cast<float>(solid_color.b);
    return fu;
}

struct alignas(16) ShadowBlurUniforms {
    float scale_x;
    float scale_y;
    float offset_x;
    float offset_y;

    float ds_offset_x;
    float ds_offset_y;
    float sigma_px;
    float step_scale;

    uint32_t is_solid;
    float solid_a;
    uint32_t key_mode;
    float key_low;

    float key_width;
    uint32_t mask_on;
    float mask_x;
    float mask_y;

    float mask_w;
    float mask_h;
    float mask_corners;
    float mask_feather;

    float mask_rot_cos;
    float mask_rot_sin;
    uint32_t mask_keep_outside;
    float mask_erode;

    uint32_t pass_mode;
    float canvas_aspect;
    uint32_t flags;
    uint32_t _pad1;

    // Wave 5 Phase A1: Layer rotation, stabilization & ChromaKey V2 alpha parity (offset 112..175 -> 176 bytes)
    float layer_rot_cos;
    float layer_rot_sin;
    float stab_dx;
    float stab_dy;

    float stab_rot_cos;
    float stab_rot_sin;
    float stab_zoom;
    float key_r;

    float key_g;
    float key_b;
    float key_clip_black;
    float key_clip_white;

    float key_shadows;
    uint32_t _pad2;
    uint32_t _pad3;
    uint32_t _pad4;
};
static_assert(sizeof(ShadowBlurUniforms) == 176, "ShadowBlurUniforms must match WGSL 176-byte layout");
static_assert(sizeof(ShadowBlurUniforms) % 16 == 0, "ShadowBlurUniforms must be 16-byte aligned");

constexpr uint32_t kUniformSlotStride = 256;
constexpr uint32_t kMaskStackSlotStride = 512;

uint32_t mask_shape_to_gpu_id(MaskShape s) {
    switch (s) {
        case MaskShape::Rectangle: return 0u;
        case MaskShape::Circle:    return 1u;
        case MaskShape::Linear:    return 2u;
        case MaskShape::Mirror:    return 3u;
        case MaskShape::Heart:     return 4u;
        case MaskShape::Star:      return 5u;
    }
    return 0u;
}

uint32_t mask_blend_mode_to_gpu_id(MaskBlendMode m) {
    switch (m) {
        case MaskBlendMode::Add:       return 0u;
        case MaskBlendMode::Subtract:  return 1u;
        case MaskBlendMode::Intersect: return 2u;
    }
    return 0u;
}

void populate_layer_stabilize(const CompositeLayer& l, LayerUniforms& u) {
    u.stab_dx = std::isfinite(l.stabilize_dx) ? static_cast<float>(l.stabilize_dx) : 0.0f;
    u.stab_dy = std::isfinite(l.stabilize_dy) ? static_cast<float>(l.stabilize_dy) : 0.0f;
    const double rad = std::isfinite(l.stabilize_rotation_rad) ? l.stabilize_rotation_rad : 0.0;
    u.stab_rot_cos = static_cast<float>(std::cos(rad));
    u.stab_rot_sin = static_cast<float>(std::sin(rad));
    u.stab_zoom = (std::isfinite(l.stabilize_zoom) && l.stabilize_zoom > 1e-4)
        ? static_cast<float>(l.stabilize_zoom)
        : 1.0f;
}

void populate_layer_chroma_key(const CompositeLayer& l, LayerUniforms& u) {
    u.key_mode = 0u;
    u.key_low = 0.0f;
    u.key_width = 0.1f;
    u.key_r = 0.0f;
    u.key_g = 1.0f;
    u.key_b = 0.0f;
    u.key_spill = 1.0f;
    u.key_clip_black = 0.0f;
    u.key_clip_white = 1.0f;
    u.key_shadows = 0.0f;
    u.key_restore = 0.0f;
    u.key_view_matte = 0u;

    if (!l.green_screen.has_value() || !l.green_screen->on) return;
    const auto& gs = *l.green_screen;
    u.key_low = static_cast<float>(0.32 * (1.0 - std::clamp(gs.threshold, 0.0, 100.0) / 100.0) + 0.02);
    u.key_width = static_cast<float>(0.01 + std::clamp(gs.feather, 0.0, 100.0) / 100.0 * 0.30);

    const bool has_v2 = gs.key_color.has_value() || gs.spill.has_value() ||
                        gs.clip_black.has_value() || gs.clip_white.has_value() ||
                        gs.shadows.has_value() || gs.restore.has_value() ||
                        gs.view_matte.value_or(false);
    if (!has_v2) {
        u.key_mode = gs.blue ? 2u : 1u;
        return;
    }

    u.key_mode = 3u;
    if (gs.key_color.has_value()) {
        u.key_r = static_cast<float>(std::clamp(gs.key_color->r, 0.0, 1.0));
        u.key_g = static_cast<float>(std::clamp(gs.key_color->g, 0.0, 1.0));
        u.key_b = static_cast<float>(std::clamp(gs.key_color->b, 0.0, 1.0));
    } else if (gs.blue) {
        u.key_r = 0.0f; u.key_g = 0.0f; u.key_b = 1.0f;
    } else {
        u.key_r = 0.0f; u.key_g = 1.0f; u.key_b = 0.0f;
    }
    u.key_spill = gs.spill.has_value() ? static_cast<float>(std::clamp(*gs.spill, 0.0, 100.0) / 100.0) : 1.0f;
    u.key_clip_black = static_cast<float>(std::clamp(gs.clip_black.value_or(0.0), 0.0, 98.0) / 100.0);
    const double cw = std::clamp(gs.clip_white.value_or(100.0), 1.0, 100.0) / 100.0;
    u.key_clip_white = static_cast<float>(std::max(cw, static_cast<double>(u.key_clip_black) + 0.01));
    u.key_shadows = static_cast<float>(std::clamp(gs.shadows.value_or(0.0), 0.0, 100.0) / 100.0);
    u.key_restore = static_cast<float>(std::clamp(gs.restore.value_or(0.0), 0.0, 100.0) / 100.0);
    u.key_view_matte = gs.view_matte.value_or(false) ? 1u : 0u;
}

MaskStackUniform build_mask_stack_uniform(const CompositeLayer& l, LayerUniforms& u) {
    MaskStackUniform ms{};
    u.mask_on = 0u;
    u.mask_rot_cos = 1.0f;
    u.mask_rot_sin = 0.0f;
    u.mask_keep_outside = 0u;
    u.mask_erode = 0.0f;

    if (!l.masks.empty()) {
        uint32_t cnt = 0;
        for (const auto& m : l.masks) {
            if (!m.enabled) continue;
            if (cnt >= kMaxGpuMasks) break;
            auto& dst = ms.items[cnt++];
            dst.x = static_cast<float>(m.x);
            dst.y = static_cast<float>(m.y);
            dst.width = static_cast<float>(m.width);
            dst.height = static_cast<float>(m.height);
            const double rr = m.rotation * kPi / 180.0;
            dst.rot_cos = static_cast<float>(std::cos(rr));
            dst.rot_sin = static_cast<float>(std::sin(rr));
            dst.feather = static_cast<float>(std::clamp(m.feather, 0.0, 200.0) / 1080.0);
            dst.corners = static_cast<float>(std::clamp(m.corners, 0.0, 100.0));
            dst.erode = static_cast<float>(std::clamp(m.erode, 0.0, 100.0));
            dst.shadow = static_cast<float>(std::clamp(m.shadow, 0.0, 100.0));
            dst.shape = mask_shape_to_gpu_id(m.shape);
            dst.mode_flags = mask_blend_mode_to_gpu_id(m.mode) | 4u | (m.keep_outside ? 8u : 0u);
        }
        ms.count = cnt;
        return ms;
    }

    if (l.mask.has_value() && l.mask->on) {
        u.mask_on = 1u;
        u.mask_x = static_cast<float>(l.mask->x);
        u.mask_y = static_cast<float>(l.mask->y);
        u.mask_w = static_cast<float>(l.mask->width);
        u.mask_h = static_cast<float>(l.mask->height);
        u.mask_corners = static_cast<float>(l.mask->corners);
        u.mask_feather = static_cast<float>(std::clamp(l.mask->feather, 0.0, 200.0) / 1080.0);
        u.mask_shadow = static_cast<float>(l.mask->shadow);
        const double rad_rot = l.mask->rotation * kPi / 180.0;
        u.mask_rot_cos = static_cast<float>(std::cos(rad_rot));
        u.mask_rot_sin = static_cast<float>(std::sin(rad_rot));
        u.mask_keep_outside = l.mask->keep_outside ? 1u : 0u;
        u.mask_erode = static_cast<float>(std::clamp(l.mask->erode, 0.0, 100.0));
    }
    return ms;
}

using namespace wgpu_cpu;

double cpu_eval_mask_alpha(const CompositeLayer& l, double su, double sv, double aspect) {
    auto eval_item = [&](const ClipMaskItem& mk) -> double {
        const double hw = std::max(0.01, mk.width * 0.5) * aspect;
        const double hh = std::max(0.01, mk.height * 0.5);
        const double dx_m = (su - mk.x) * aspect;
        const double dy_m = sv - mk.y;
        const double rad_rot = mk.rotation * kPi / 180.0;
        const double rc = std::cos(rad_rot), rs = std::sin(rad_rot);
        const double px_m = dx_m * rc + dy_m * rs;
        const double py_m = -dx_m * rs + dy_m * rc;
        const double max_r = std::min(hw, hh);
        double d = 0.0;
        switch (mk.shape) {
            case MaskShape::Circle:    d = cpu_sd_ellipse(px_m, py_m, hw, hh); break;
            case MaskShape::Linear:    d = py_m; break;
            case MaskShape::Mirror:    d = std::abs(py_m) - hh; break;
            case MaskShape::Heart:     d = cpu_sd_heart(px_m, py_m, hw, hh); break;
            case MaskShape::Star:      d = cpu_sd_star5(px_m, py_m, hw, hh); break;
            case MaskShape::Rectangle:
            default: {
                const double rad = max_r * std::clamp(mk.corners / 100.0, 0.0, 1.0);
                d = cpu_sd_rounded_box(px_m, py_m, hw, hh, rad);
                break;
            }
        }
        const double erode_d = std::clamp(mk.erode / 100.0, 0.0, 0.95) * max_r * 0.5;
        const double dist = d + erode_d;
        const double fth = std::max(0.001, std::clamp(mk.feather, 0.0, 200.0) / 1080.0);
        const double inside_a = 1.0 - cpu_smoothstep(-fth, 0.001, dist);
        return mk.keep_outside ? (1.0 - inside_a) : inside_a;
    };

    if (!l.masks.empty()) {
        bool has_any = false;
        double acc = 1.0;
        size_t cnt = 0;
        for (const auto& mk : l.masks) {
            if (!mk.enabled) continue;
            if (cnt++ >= kMaxGpuMasks) break;
            const double m = eval_item(mk);
            if (!has_any) {
                acc = (mk.mode == MaskBlendMode::Subtract) ? (1.0 - m) : m;
                has_any = true;
            } else if (mk.mode == MaskBlendMode::Add) {
                acc = std::max(acc, m);
            } else if (mk.mode == MaskBlendMode::Subtract) {
                acc = acc * (1.0 - m);
            } else {
                acc = std::min(acc, m);
            }
        }
        return has_any ? acc : 1.0;
    }

    if (l.mask.has_value() && l.mask->on) {
        ClipMaskItem legacy;
        legacy.enabled = true;
        legacy.shape = MaskShape::Rectangle;
        legacy.mode = MaskBlendMode::Add;
        legacy.x = l.mask->x; legacy.y = l.mask->y;
        legacy.width = l.mask->width; legacy.height = l.mask->height;
        legacy.rotation = l.mask->rotation;
        legacy.feather = l.mask->feather;
        legacy.corners = l.mask->corners;
        legacy.erode = l.mask->erode;
        legacy.keep_outside = l.mask->keep_outside;
        return eval_item(legacy);
    }
    return 1.0;
}

std::array<double, 5> cpu_eval_chroma_key_v2(const RGB3& rgb, const ChromaKey& gs) {
    if (!gs.on) return {rgb[0], rgb[1], rgb[2], 1.0, 1.0};
    const bool has_v2 = gs.key_color.has_value() || gs.spill.has_value() ||
                        gs.clip_black.has_value() || gs.clip_white.has_value() ||
                        gs.shadows.has_value() || gs.restore.has_value() ||
                        gs.view_matte.value_or(false);
    if (!has_v2) {
        const auto v1 = evaluate_chroma_key(rgb, gs);
        return {v1[0], v1[1], v1[2], v1[3], v1[3]};
    }
    const double key_low = 0.32 * (1.0 - std::clamp(gs.threshold, 0.0, 100.0) / 100.0) + 0.02;
    const double key_width = 0.01 + std::clamp(gs.feather, 0.0, 100.0) / 100.0 * 0.30;
    double kr = gs.blue ? 0.0 : 0.0, kg = gs.blue ? 0.0 : 1.0, kb = gs.blue ? 1.0 : 0.0;
    if (gs.key_color.has_value()) {
        kr = std::clamp(gs.key_color->r, 0.0, 1.0);
        kg = std::clamp(gs.key_color->g, 0.0, 1.0);
        kb = std::clamp(gs.key_color->b, 0.0, 1.0);
    }
    const double cr = cpu_rec709_to_linear(rgb[0]);
    const double cg = cpu_rec709_to_linear(rgb[1]);
    const double cb_l = cpu_rec709_to_linear(rgb[2]);
    double klr = cpu_rec709_to_linear(kr), klg = cpu_rec709_to_linear(kg), klb = cpu_rec709_to_linear(kb);
    double klen = std::sqrt(klr * klr + klg * klg + klb * klb);
    if (klen < 1e-4) { klr = 0.0; klg = 1.0; klb = 0.0; klen = 1.0; }
    const double kux = klr / klen, kuy = klg / klen, kuz = klb / klen;
    const double proj = cr * kux + cg * kuy + cb_l * kuz;
    const double px = cr - proj * kux, py = cg - proj * kuy, pz = cb_l - proj * kuz;
    const double perp = std::sqrt(px * px + py * py + pz * pz);
    const double raw_amount = proj - 1.2 * perp;
    const double shadows_k = std::clamp(gs.shadows.value_or(0.0), 0.0, 100.0) / 100.0;
    const double sh_norm = 1.0 + (std::clamp(proj, 0.12, 1.0) - 1.0) * (shadows_k * 0.85);
    const double luma_gate = cpu_smoothstep(0.005, 0.04, proj);
    const double amount = (raw_amount / sh_norm) * (1.0 + (luma_gate - 1.0) * shadows_k);
    double matte = 1.0 - cpu_smoothstep(key_low, key_low + key_width, amount);
    const double cblack = std::clamp(gs.clip_black.value_or(0.0), 0.0, 98.0) / 100.0;
    const double cwhite = std::max(std::clamp(gs.clip_white.value_or(100.0), 1.0, 100.0) / 100.0, cblack + 0.01);
    matte = std::clamp((matte - cblack) / (cwhite - cblack), 0.0, 1.0);
    if (gs.view_matte.value_or(false)) {
        return {matte, matte, matte, 1.0, matte};
    }
    const double sp_k = gs.spill.has_value() ? std::clamp(*gs.spill, 0.0, 100.0) / 100.0 : 1.0;
    const double unmix_amt = std::clamp((1.0 - matte) * 0.85, 0.0, 0.85);
    const double p_pos = std::max(proj, 0.0);
    double fr = std::max(cr - kux * p_pos * unmix_amt, 0.0);
    double fg = std::max(cg - kuy * p_pos * unmix_amt, 0.0);
    double fb = std::max(cb_l - kuz * p_pos * unmix_amt, 0.0);
    if (matte > 0.02 && matte < 0.99) {
        const double sc = 1.0 + (std::max(matte, 0.15) - 1.0) * 0.35;
        fr /= sc; fg /= sc; fb /= sc;
    }
    const double l_before = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
    const double fg_proj = fr * kux + fg * kuy + fb * kuz;
    const double fpx = fr - fg_proj * kux, fpy = fg - fg_proj * kuy, fpz = fb - fg_proj * kuz;
    const double fg_perp = std::sqrt(fpx * fpx + fpy * fpy + fpz * fpz);
    const double spill_w = cpu_smoothstep(0.0, key_low + key_width, raw_amount) * sp_k;
    const double excess = std::max(fg_proj - fg_perp * 0.95, 0.0);
    fr = std::max(fr - kux * excess * spill_w, 0.0);
    fg = std::max(fg - kuy * excess * spill_w, 0.0);
    fb = std::max(fb - kuz * excess * spill_w, 0.0);
    const double l_after = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
    const double l_loss = std::max(l_before - l_after, 0.0) * (std::clamp(gs.restore.value_or(0.0), 0.0, 100.0) / 100.0);
    return {
        cpu_linear_to_rec709(fr + l_loss),
        cpu_linear_to_rec709(fg + l_loss),
        cpu_linear_to_rec709(fb + l_loss),
        matte,
        matte
    };
}

void cpu_apply_stabilize_inv(double lu, double lv, double aspect, const CompositeLayer& l, double& su, double& sv) {
    const double sz = (std::isfinite(l.stabilize_zoom) && l.stabilize_zoom > 1e-4) ? l.stabilize_zoom : 1.0;
    const double rad = std::isfinite(l.stabilize_rotation_rad) ? l.stabilize_rotation_rad : 0.0;
    const double rc = std::cos(rad), rs = std::sin(rad);
    const double dx = (lu - 0.5 - (std::isfinite(l.stabilize_dx) ? l.stabilize_dx : 0.0)) * aspect;
    const double dy = lv - 0.5 - (std::isfinite(l.stabilize_dy) ? l.stabilize_dy : 0.0);
    su = (dx * rc + dy * rs) / (sz * std::max(aspect, 0.01)) + 0.5;
    sv = (-dx * rs + dy * rc) / sz + 0.5;
}

bool is_identity_grade_stack(
    const ColorGrade& g,
    const std::optional<HueSaturation>& hs,
    const std::optional<LevelsAdjust>& lv,
    SourceColorSpace src_cs
) {
    if (src_cs != SourceColorSpace::Standard) return false;
    if (hs.has_value() && hs->on && !hs->shifts.empty()) return false;
    if (lv.has_value() && lv->on && !lv->is_neutral()) return false;
    if (g.off) return true;
    if (g.look.has_value() && !g.look->empty() && g.look_intensity > 1e-4) return false;
    if (std::abs(g.exposure) > 1e-4 || std::abs(g.contrast) > 1e-4 || std::abs(g.saturation) > 1e-4 ||
        std::abs(g.temperature) > 1e-4 || std::abs(g.tint) > 1e-4) {
        return false;
    }
    if (std::abs(g.shadows.x) > 1e-4 || std::abs(g.shadows.y) > 1e-4 ||
        std::abs(g.midtones.x) > 1e-4 || std::abs(g.midtones.y) > 1e-4 ||
        std::abs(g.highlights.x) > 1e-4 || std::abs(g.highlights.y) > 1e-4 ||
        std::abs(g.shadows_level) > 1e-4 || std::abs(g.midtones_level) > 1e-4 ||
        std::abs(g.highlights_level) > 1e-4) {
        return false;
    }
    return true;
}

struct alignas(16) FsrUniforms {
    float in_w;
    float in_h;
    float out_w;
    float out_h;
    float sharpness;
    uint32_t pass_mode;
    uint32_t _pad0;
    uint32_t _pad1;
};
static_assert(sizeof(FsrUniforms) == 32, "FsrUniforms must match WGSL 32-byte layout");

WGPUStringView to_wgpu_str(const char* s) {
    if (!s) return {nullptr, 0};
    return {s, std::strlen(s)};
}

std::string from_wgpu_str(WGPUStringView v) {
    if (!v.data || v.length == 0) return {};
    if (v.length == WGPU_STRLEN) return std::string(v.data);
    return std::string(v.data, v.length);
}

std::string backend_to_string(WGPUBackendType t) {
    switch (t) {
        case WGPUBackendType_D3D12:    return "D3D12";
        case WGPUBackendType_D3D11:    return "D3D11";
        case WGPUBackendType_Vulkan:   return "Vulkan";
        case WGPUBackendType_Metal:    return "Metal";
        case WGPUBackendType_OpenGL:   return "OpenGL";
        case WGPUBackendType_OpenGLES: return "OpenGLES";
        case WGPUBackendType_WebGPU:   return "WebGPU";
        default: return "Unknown";
    }
}

std::string load_text_file(const fs::path& p) {
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs) throw std::runtime_error("Cannot open WGSL shader: " + path_to_utf8(p));
    std::ostringstream oss;
    oss << ifs.rdbuf();
    return oss.str();
}

uint32_t align_up(uint32_t val, uint32_t alignment) {
    return ((val + alignment - 1) / alignment) * alignment;
}

WGPUComputePipeline compile_compute_wgsl(WGPUDevice device, const fs::path& file_path, const char* label) {
    const std::string src = load_text_file(file_path);
    WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
    wgsl_chain.code = {src.data(), src.size()};

    WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    sm_desc.nextInChain = &wgsl_chain.chain;
    sm_desc.label = to_wgpu_str(label);

    WGPUShaderModule shader = wgpuDeviceCreateShaderModule(device, &sm_desc);
    if (!shader) return nullptr;

    WGPUComputePipelineDescriptor pipe_desc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
    pipe_desc.label = to_wgpu_str(label);
    pipe_desc.compute.module = shader;
    pipe_desc.compute.entryPoint = to_wgpu_str("main");

    WGPUComputePipeline pipe = wgpuDeviceCreateComputePipeline(device, &pipe_desc);
    wgpuShaderModuleRelease(shader);
    return pipe;
}

} // namespace

struct LutCacheKey {
    ColorGrade grade;
    std::optional<HueSaturation> hue_sat;
    std::optional<LevelsAdjust> levels;
    SourceColorSpace source_color = SourceColorSpace::Standard;

    bool operator==(const LutCacheKey& o) const {
        return grade == o.grade && hue_sat == o.hue_sat && levels == o.levels && source_color == o.source_color;
    }
};

struct LutCacheEntry {
    LutCacheKey key;
    WGPUTexture tex = nullptr;
    WGPUTextureView view = nullptr;
    uint64_t last_used = 0;
};

struct PooledSrcTex {
    uint32_t width = 0;
    uint32_t height = 0;
    WGPUTexture tex = nullptr;
    WGPUTextureView view = nullptr;
    bool in_use = false;
    uint64_t last_used = 0;
    uint64_t cached_key = 0;
};

struct WgpuCompositor::Impl {
    std::mutex gpu_mu;
    std::mutex pipeline_mu;
    fs::path shader_dir;
    bool has_hdr16f_shaders = false;
    bool has_shadow_blur_shader = false;
    bool has_fsr1_shader = false;
    bool has_fx_post_shader = false;
    std::atomic<bool> hdr16f_attempted{false};
    std::atomic<bool> hdr16f_ready{false};
    std::atomic<bool> shadow_blur_attempted{false};
    std::atomic<bool> shadow_blur_ready{false};
    std::atomic<bool> fsr1_attempted{false};
    std::atomic<bool> fsr1_ready{false};
    std::atomic<bool> fx_post_attempted{false};
    std::atomic<bool> fx_post_ready{false};
    WGPUInstance instance = nullptr;
    WGPUAdapter adapter = nullptr;
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    WGPUComputePipeline grade_pipeline = nullptr;
    WGPUComputePipeline composite_pipeline = nullptr;
    WGPUComputePipeline composite_hdr16f_pipeline = nullptr;
    WGPUComputePipeline hdr16f_resolve_pipeline = nullptr;
    WGPUComputePipeline shadow_blur_pipeline = nullptr;
    WGPUComputePipeline fsr1_pipeline = nullptr;
    WGPUComputePipeline fx_post_pipeline = nullptr;
    WGPUBindGroupLayout grade_bgl = nullptr;
    WGPUBindGroupLayout composite_bgl = nullptr;
    WGPUBindGroupLayout composite_hdr16f_bgl = nullptr;
    WGPUBindGroupLayout hdr16f_resolve_bgl = nullptr;
    WGPUBindGroupLayout shadow_blur_bgl = nullptr;
    WGPUBindGroupLayout fsr1_bgl = nullptr;
    WGPUBindGroupLayout fx_post_bgl = nullptr;
    WGPUSampler lut_sampler = nullptr;
    WGPUTexture dummy_1x1_tex = nullptr;
    WGPUTextureView dummy_1x1_view = nullptr;
    WGPUTexture dummy_lut_tex = nullptr;
    WGPUTextureView dummy_lut_view = nullptr;

    // Persistent ping-pong 4K textures (RGBA8Unorm fast SDR + RGBA16Float linear HDR),
    // 1/4-res separable shadow textures, source texture pool, aligned uniform buffers,
    // readback staging buffer, and 32^3 RGBA8 / 64^3 Float16 3D LUT caches.
    uint32_t pp_w = 0;
    uint32_t pp_h = 0;
    WGPUTexture pp_tex_a = nullptr;
    WGPUTexture pp_tex_b = nullptr;
    WGPUTextureView pp_view_a = nullptr;
    WGPUTextureView pp_view_b = nullptr;

    uint32_t pp16_w = 0;
    uint32_t pp16_h = 0;
    WGPUTexture pp16_tex_a = nullptr;
    WGPUTexture pp16_tex_b = nullptr;
    WGPUTextureView pp16_view_a = nullptr;
    WGPUTextureView pp16_view_b = nullptr;

    uint32_t sh_w = 0;
    uint32_t sh_h = 0;
    WGPUTexture sh_tex_a = nullptr;
    WGPUTexture sh_tex_b = nullptr;
    WGPUTextureView sh_view_a = nullptr;
    WGPUTextureView sh_view_b = nullptr;
    WGPUBuffer sh_ubuf = nullptr;

    std::vector<PooledSrcTex> src_tex_pool;
    uint64_t src_tex_tick = 0;
    uint64_t src_tex_cache_hits = 0;
    uint64_t src_tex_uploads = 0;

    WGPUBuffer layer_ubuf = nullptr;
    uint32_t layer_ubuf_slots = 0;
    std::vector<uint8_t> uniform_staging;

    WGPUBuffer mask_ubuf = nullptr;
    uint32_t mask_ubuf_slots = 0;
    std::vector<uint8_t> mask_staging;

    std::atomic<bool> warmup_done{false};
    std::mutex warmup_thread_mu;
    std::thread warmup_thread;

    WGPUBuffer fsr_ubuf = nullptr;
    uint32_t fsr_layer_w = 0;
    uint32_t fsr_layer_h = 0;
    WGPUTexture fsr_layer_mid = nullptr;
    WGPUTexture fsr_layer_out = nullptr;
    WGPUTextureView fsr_layer_mid_view = nullptr;
    WGPUTextureView fsr_layer_out_view = nullptr;

    uint32_t fx_w = 0;
    uint32_t fx_h = 0;
    WGPUTexture fx_tex_a = nullptr;
    WGPUTexture fx_tex_b = nullptr;
    WGPUTextureView fx_view_a = nullptr;
    WGPUTextureView fx_view_b = nullptr;

    struct PackagePipelineEntry {
        std::string package_id;
        uint64_t wgsl_hash = 0;
        WGPUShaderModule shader = nullptr;
        WGPUBindGroupLayout bgl = nullptr;
        WGPUPipelineLayout pipe_layout = nullptr;
        WGPURenderPipeline pipeline = nullptr;
        bool failed = false;
        std::string error;
    };
    std::unordered_map<std::string, PackagePipelineEntry> fx_pkg_pipelines;
    uint64_t fx_pkg_cache_gen = 0;

    std::unordered_map<std::string, PackagePipelineEntry> transition_pkg_pipelines;
    uint64_t transition_pkg_cache_gen = 0;

    uint32_t trans_b_w = 0;
    uint32_t trans_b_h = 0;
    WGPUTexture trans_b_tex_a = nullptr;
    WGPUTexture trans_b_tex_b = nullptr;
    WGPUTextureView trans_b_view_a = nullptr;
    WGPUTextureView trans_b_view_b = nullptr;

    uint32_t trans16_b_w = 0;
    uint32_t trans16_b_h = 0;
    WGPUTexture trans16_b_tex_a = nullptr;
    WGPUTexture trans16_b_tex_b = nullptr;
    WGPUTextureView trans16_b_view_a = nullptr;
    WGPUTextureView trans16_b_view_b = nullptr;

    struct StagingSlot {
        WGPUBuffer buf = nullptr;
        uint64_t size = 0;
    };
    std::array<StagingSlot, 2> staging_ring{};
    size_t staging_cursor = 0;
    uint64_t staging_allocations = 0;
    uint64_t staging_reuses = 0;

    std::vector<LutCacheEntry> lut_cache;
    std::vector<LutCacheEntry> lut64_hdr16f_cache;
    uint64_t lut_tick = 0;

    gpu_nv12::Nv12ExportEngine nv12_export;

    GpuAdapterSummary summary;

    void release_cached_resources() {
        for (auto& s : src_tex_pool) {
            if (s.view) wgpuTextureViewRelease(s.view);
            if (s.tex) wgpuTextureRelease(s.tex);
        }
        src_tex_pool.clear();
        for (auto& e : lut_cache) {
            if (e.view) wgpuTextureViewRelease(e.view);
            if (e.tex) wgpuTextureRelease(e.tex);
        }
        lut_cache.clear();
        for (auto& e : lut64_hdr16f_cache) {
            if (e.view) wgpuTextureViewRelease(e.view);
            if (e.tex) wgpuTextureRelease(e.tex);
        }
        lut64_hdr16f_cache.clear();
        if (fsr_layer_out_view) { wgpuTextureViewRelease(fsr_layer_out_view); fsr_layer_out_view = nullptr; }
        if (fsr_layer_mid_view) { wgpuTextureViewRelease(fsr_layer_mid_view); fsr_layer_mid_view = nullptr; }
        if (fsr_layer_out) { wgpuTextureRelease(fsr_layer_out); fsr_layer_out = nullptr; }
        if (fsr_layer_mid) { wgpuTextureRelease(fsr_layer_mid); fsr_layer_mid = nullptr; }
        fsr_layer_w = 0; fsr_layer_h = 0;
        if (fx_view_b) { wgpuTextureViewRelease(fx_view_b); fx_view_b = nullptr; }
        if (fx_view_a) { wgpuTextureViewRelease(fx_view_a); fx_view_a = nullptr; }
        if (fx_tex_b)  { wgpuTextureRelease(fx_tex_b); fx_tex_b = nullptr; }
        if (fx_tex_a)  { wgpuTextureRelease(fx_tex_a); fx_tex_a = nullptr; }
        fx_w = 0; fx_h = 0;
        if (trans16_b_view_b) { wgpuTextureViewRelease(trans16_b_view_b); trans16_b_view_b = nullptr; }
        if (trans16_b_view_a) { wgpuTextureViewRelease(trans16_b_view_a); trans16_b_view_a = nullptr; }
        if (trans16_b_tex_b)  { wgpuTextureRelease(trans16_b_tex_b); trans16_b_tex_b = nullptr; }
        if (trans16_b_tex_a)  { wgpuTextureRelease(trans16_b_tex_a); trans16_b_tex_a = nullptr; }
        trans16_b_w = 0; trans16_b_h = 0;
        if (trans_b_view_b) { wgpuTextureViewRelease(trans_b_view_b); trans_b_view_b = nullptr; }
        if (trans_b_view_a) { wgpuTextureViewRelease(trans_b_view_a); trans_b_view_a = nullptr; }
        if (trans_b_tex_b)  { wgpuTextureRelease(trans_b_tex_b); trans_b_tex_b = nullptr; }
        if (trans_b_tex_a)  { wgpuTextureRelease(trans_b_tex_a); trans_b_tex_a = nullptr; }
        trans_b_w = 0; trans_b_h = 0;
        if (sh_ubuf) { wgpuBufferRelease(sh_ubuf); sh_ubuf = nullptr; }
        if (sh_view_b) { wgpuTextureViewRelease(sh_view_b); sh_view_b = nullptr; }
        if (sh_view_a) { wgpuTextureViewRelease(sh_view_a); sh_view_a = nullptr; }
        if (sh_tex_b)  { wgpuTextureRelease(sh_tex_b); sh_tex_b = nullptr; }
        if (sh_tex_a)  { wgpuTextureRelease(sh_tex_a); sh_tex_a = nullptr; }
        sh_w = 0; sh_h = 0;
        if (fsr_ubuf) { wgpuBufferRelease(fsr_ubuf); fsr_ubuf = nullptr; }
        if (layer_ubuf) { wgpuBufferRelease(layer_ubuf); layer_ubuf = nullptr; layer_ubuf_slots = 0; }
        uniform_staging.clear();
        if (mask_ubuf) { wgpuBufferRelease(mask_ubuf); mask_ubuf = nullptr; mask_ubuf_slots = 0; }
        mask_staging.clear();
        for (auto& sl : staging_ring) {
            if (sl.buf) { wgpuBufferRelease(sl.buf); sl.buf = nullptr; sl.size = 0; }
        }
        staging_cursor = 0;
        if (pp16_view_b) { wgpuTextureViewRelease(pp16_view_b); pp16_view_b = nullptr; }
        if (pp16_view_a) { wgpuTextureViewRelease(pp16_view_a); pp16_view_a = nullptr; }
        if (pp16_tex_b)  { wgpuTextureRelease(pp16_tex_b); pp16_tex_b = nullptr; }
        if (pp16_tex_a)  { wgpuTextureRelease(pp16_tex_a); pp16_tex_a = nullptr; }
        pp16_w = 0; pp16_h = 0;
        if (pp_view_b) { wgpuTextureViewRelease(pp_view_b); pp_view_b = nullptr; }
        if (pp_view_a) { wgpuTextureViewRelease(pp_view_a); pp_view_a = nullptr; }
        if (pp_tex_b)  { wgpuTextureRelease(pp_tex_b); pp_tex_b = nullptr; }
        if (pp_tex_a)  { wgpuTextureRelease(pp_tex_a); pp_tex_a = nullptr; }
        pp_w = 0; pp_h = 0;
    }

    ~Impl() {
        {
            std::thread t;
            {
                std::lock_guard<std::mutex> lk(warmup_thread_mu);
                if (warmup_thread.joinable()) t = std::move(warmup_thread);
            }
            if (t.joinable()) t.join();
        }
        release_cached_resources();
        nv12_export.release_all();
        release_fx_package_pipelines();
        release_transition_package_pipelines();
        if (fx_post_bgl)           wgpuBindGroupLayoutRelease(fx_post_bgl);
        if (fsr1_bgl)              wgpuBindGroupLayoutRelease(fsr1_bgl);
        if (shadow_blur_bgl)       wgpuBindGroupLayoutRelease(shadow_blur_bgl);
        if (hdr16f_resolve_bgl)    wgpuBindGroupLayoutRelease(hdr16f_resolve_bgl);
        if (composite_hdr16f_bgl)  wgpuBindGroupLayoutRelease(composite_hdr16f_bgl);
        if (composite_bgl)         wgpuBindGroupLayoutRelease(composite_bgl);
        if (grade_bgl)             wgpuBindGroupLayoutRelease(grade_bgl);
        if (dummy_lut_view)        wgpuTextureViewRelease(dummy_lut_view);
        if (dummy_lut_tex)         wgpuTextureRelease(dummy_lut_tex);
        if (dummy_1x1_view)        wgpuTextureViewRelease(dummy_1x1_view);
        if (dummy_1x1_tex)         wgpuTextureRelease(dummy_1x1_tex);
        if (lut_sampler)           wgpuSamplerRelease(lut_sampler);
        if (fx_post_pipeline)      wgpuComputePipelineRelease(fx_post_pipeline);
        if (fsr1_pipeline)         wgpuComputePipelineRelease(fsr1_pipeline);
        if (shadow_blur_pipeline)  wgpuComputePipelineRelease(shadow_blur_pipeline);
        if (hdr16f_resolve_pipeline) wgpuComputePipelineRelease(hdr16f_resolve_pipeline);
        if (composite_hdr16f_pipeline) wgpuComputePipelineRelease(composite_hdr16f_pipeline);
        if (composite_pipeline)    wgpuComputePipelineRelease(composite_pipeline);
        if (grade_pipeline)        wgpuComputePipelineRelease(grade_pipeline);
        if (queue)                 wgpuQueueRelease(queue);
        if (device)                wgpuDeviceRelease(device);
        if (adapter)               wgpuAdapterRelease(adapter);
        if (instance)              wgpuInstanceRelease(instance);
    }

    void reset_src_tex_pool() {
        for (auto& s : src_tex_pool) s.in_use = false;
    }

    PooledSrcTex& acquire_src_tex(uint32_t width, uint32_t height, uint64_t cache_key, bool& out_already_uploaded) {
        out_already_uploaded = false;
        ++src_tex_tick;
        if (cache_key != 0) {
            for (auto& s : src_tex_pool) {
                if (s.width == width && s.height == height && s.cached_key == cache_key) {
                    s.in_use = true;
                    s.last_used = src_tex_tick;
                    out_already_uploaded = true;
                    return s;
                }
            }
        }
        for (auto& s : src_tex_pool) {
            if (!s.in_use && s.width == width && s.height == height && s.cached_key == 0) {
                s.in_use = true;
                s.last_used = src_tex_tick;
                s.cached_key = cache_key;
                return s;
            }
        }
        for (auto& s : src_tex_pool) {
            if (!s.in_use && s.width == width && s.height == height) {
                s.in_use = true;
                s.last_used = src_tex_tick;
                s.cached_key = cache_key;
                return s;
            }
        }
        constexpr size_t kMaxPooledSrc = 24;
        if (src_tex_pool.size() >= kMaxPooledSrc) {
            auto victim = src_tex_pool.end();
            for (auto it = src_tex_pool.begin(); it != src_tex_pool.end(); ++it) {
                if (it->in_use) continue;
                if (victim == src_tex_pool.end()) {
                    victim = it;
                } else {
                    const bool it_transient = (it->cached_key == 0);
                    const bool v_transient = (victim->cached_key == 0);
                    if (it_transient != v_transient) {
                        if (it_transient) victim = it;
                    } else if (it->last_used < victim->last_used) {
                        victim = it;
                    }
                }
            }
            if (victim != src_tex_pool.end()) {
                if (victim->view) wgpuTextureViewRelease(victim->view);
                if (victim->tex) wgpuTextureRelease(victim->tex);
                src_tex_pool.erase(victim);
            }
        }
        WGPUTextureDescriptor sd = WGPU_TEXTURE_DESCRIPTOR_INIT;
        sd.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_StorageBinding;
        sd.dimension = WGPUTextureDimension_2D;
        sd.size = {width, height, 1};
        sd.format = WGPUTextureFormat_RGBA8Unorm;
        sd.mipLevelCount = 1;
        sd.sampleCount = 1;
        PooledSrcTex entry;
        entry.width = width;
        entry.height = height;
        entry.tex = wgpuDeviceCreateTexture(device, &sd);
        entry.view = wgpuTextureCreateView(entry.tex, nullptr);
        entry.in_use = true;
        entry.last_used = src_tex_tick;
        entry.cached_key = cache_key;
        src_tex_pool.push_back(entry);
        return src_tex_pool.back();
    }

    WGPUBuffer ensure_layer_ubuf(uint32_t slots) {
        const uint32_t needed = std::max<uint32_t>(16u, slots);
        if (layer_ubuf && layer_ubuf_slots >= needed) return layer_ubuf;
        if (layer_ubuf) { wgpuBufferRelease(layer_ubuf); layer_ubuf = nullptr; }
        WGPUBufferDescriptor udesc = WGPU_BUFFER_DESCRIPTOR_INIT;
        udesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        udesc.size = static_cast<uint64_t>(needed) * kUniformSlotStride;
        layer_ubuf = wgpuDeviceCreateBuffer(device, &udesc);
        layer_ubuf_slots = needed;
        return layer_ubuf;
    }

    WGPUBuffer ensure_mask_ubuf(uint32_t slots) {
        const uint32_t needed = std::max<uint32_t>(16u, slots);
        if (mask_ubuf && mask_ubuf_slots >= needed) return mask_ubuf;
        if (mask_ubuf) { wgpuBufferRelease(mask_ubuf); mask_ubuf = nullptr; }
        WGPUBufferDescriptor mdesc = WGPU_BUFFER_DESCRIPTOR_INIT;
        mdesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        mdesc.size = static_cast<uint64_t>(needed) * kMaskStackSlotStride;
        mask_ubuf = wgpuDeviceCreateBuffer(device, &mdesc);
        mask_ubuf_slots = needed;
        return mask_ubuf;
    }

    WGPUBuffer ensure_fsr_ubuf() {
        if (fsr_ubuf) return fsr_ubuf;
        WGPUBufferDescriptor udesc = WGPU_BUFFER_DESCRIPTOR_INIT;
        udesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        udesc.size = static_cast<uint64_t>(2u) * kUniformSlotStride;
        fsr_ubuf = wgpuDeviceCreateBuffer(device, &udesc);
        return fsr_ubuf;
    }

    void ensure_ping_pong(uint32_t width, uint32_t height) {
        if (pp_tex_a && pp_tex_b && pp_w == width && pp_h == height) return;
        if (pp_view_b) { wgpuTextureViewRelease(pp_view_b); pp_view_b = nullptr; }
        if (pp_view_a) { wgpuTextureViewRelease(pp_view_a); pp_view_a = nullptr; }
        if (pp_tex_b)  { wgpuTextureRelease(pp_tex_b); pp_tex_b = nullptr; }
        if (pp_tex_a)  { wgpuTextureRelease(pp_tex_a); pp_tex_a = nullptr; }

        WGPUTextureDescriptor pp_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
        pp_desc.usage = WGPUTextureUsage_TextureBinding |
                        WGPUTextureUsage_StorageBinding |
                        WGPUTextureUsage_RenderAttachment |
                        WGPUTextureUsage_CopyDst |
                        WGPUTextureUsage_CopySrc;
        pp_desc.dimension = WGPUTextureDimension_2D;
        pp_desc.size = {width, height, 1};
        pp_desc.format = WGPUTextureFormat_RGBA8Unorm;
        pp_desc.mipLevelCount = 1;
        pp_desc.sampleCount = 1;

        pp_tex_a = wgpuDeviceCreateTexture(device, &pp_desc);
        pp_tex_b = wgpuDeviceCreateTexture(device, &pp_desc);
        pp_view_a = wgpuTextureCreateView(pp_tex_a, nullptr);
        pp_view_b = wgpuTextureCreateView(pp_tex_b, nullptr);
        pp_w = width;
        pp_h = height;
    }

    void ensure_ping_pong_16f(uint32_t width, uint32_t height) {
        if (pp16_tex_a && pp16_tex_b && pp16_w == width && pp16_h == height) return;
        if (pp16_view_b) { wgpuTextureViewRelease(pp16_view_b); pp16_view_b = nullptr; }
        if (pp16_view_a) { wgpuTextureViewRelease(pp16_view_a); pp16_view_a = nullptr; }
        if (pp16_tex_b)  { wgpuTextureRelease(pp16_tex_b); pp16_tex_b = nullptr; }
        if (pp16_tex_a)  { wgpuTextureRelease(pp16_tex_a); pp16_tex_a = nullptr; }

        WGPUTextureDescriptor d = WGPU_TEXTURE_DESCRIPTOR_INIT;
        d.usage = WGPUTextureUsage_TextureBinding |
                  WGPUTextureUsage_StorageBinding |
                  WGPUTextureUsage_RenderAttachment |
                  WGPUTextureUsage_CopyDst |
                  WGPUTextureUsage_CopySrc;
        d.dimension = WGPUTextureDimension_2D;
        d.size = {width, height, 1};
        d.format = WGPUTextureFormat_RGBA16Float;
        d.mipLevelCount = 1;
        d.sampleCount = 1;

        pp16_tex_a = wgpuDeviceCreateTexture(device, &d);
        pp16_tex_b = wgpuDeviceCreateTexture(device, &d);
        pp16_view_a = wgpuTextureCreateView(pp16_tex_a, nullptr);
        pp16_view_b = wgpuTextureCreateView(pp16_tex_b, nullptr);
        pp16_w = width;
        pp16_h = height;
    }

    void ensure_transition_scratch(uint32_t width, uint32_t height, bool hdr16f) {
        if (hdr16f) {
            if (trans16_b_tex_a && trans16_b_tex_b && trans16_b_w == width && trans16_b_h == height) return;
            if (trans16_b_view_b) { wgpuTextureViewRelease(trans16_b_view_b); trans16_b_view_b = nullptr; }
            if (trans16_b_view_a) { wgpuTextureViewRelease(trans16_b_view_a); trans16_b_view_a = nullptr; }
            if (trans16_b_tex_b)  { wgpuTextureRelease(trans16_b_tex_b); trans16_b_tex_b = nullptr; }
            if (trans16_b_tex_a)  { wgpuTextureRelease(trans16_b_tex_a); trans16_b_tex_a = nullptr; }

            WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
            td.usage = WGPUTextureUsage_TextureBinding |
                       WGPUTextureUsage_StorageBinding |
                       WGPUTextureUsage_RenderAttachment |
                       WGPUTextureUsage_CopyDst |
                       WGPUTextureUsage_CopySrc;
            td.dimension = WGPUTextureDimension_2D;
            td.size = {width, height, 1};
            td.format = WGPUTextureFormat_RGBA16Float;
            td.mipLevelCount = 1;
            td.sampleCount = 1;
            trans16_b_tex_a = wgpuDeviceCreateTexture(device, &td);
            trans16_b_tex_b = wgpuDeviceCreateTexture(device, &td);
            trans16_b_view_a = wgpuTextureCreateView(trans16_b_tex_a, nullptr);
            trans16_b_view_b = wgpuTextureCreateView(trans16_b_tex_b, nullptr);
            trans16_b_w = width;
            trans16_b_h = height;
            return;
        }
        if (trans_b_tex_a && trans_b_tex_b && trans_b_w == width && trans_b_h == height) return;
        if (trans_b_view_b) { wgpuTextureViewRelease(trans_b_view_b); trans_b_view_b = nullptr; }
        if (trans_b_view_a) { wgpuTextureViewRelease(trans_b_view_a); trans_b_view_a = nullptr; }
        if (trans_b_tex_b)  { wgpuTextureRelease(trans_b_tex_b); trans_b_tex_b = nullptr; }
        if (trans_b_tex_a)  { wgpuTextureRelease(trans_b_tex_a); trans_b_tex_a = nullptr; }

        WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
        td.usage = WGPUTextureUsage_TextureBinding |
                   WGPUTextureUsage_StorageBinding |
                   WGPUTextureUsage_RenderAttachment |
                   WGPUTextureUsage_CopyDst |
                   WGPUTextureUsage_CopySrc;
        td.dimension = WGPUTextureDimension_2D;
        td.size = {width, height, 1};
        td.format = WGPUTextureFormat_RGBA8Unorm;
        td.mipLevelCount = 1;
        td.sampleCount = 1;
        trans_b_tex_a = wgpuDeviceCreateTexture(device, &td);
        trans_b_tex_b = wgpuDeviceCreateTexture(device, &td);
        trans_b_view_a = wgpuTextureCreateView(trans_b_tex_a, nullptr);
        trans_b_view_b = wgpuTextureCreateView(trans_b_tex_b, nullptr);
        trans_b_w = width;
        trans_b_h = height;
    }

    void ensure_shadow_quarter(uint32_t out_width, uint32_t out_height) {
        const uint32_t qw = std::max<uint32_t>(16u, (out_width + 3u) / 4u);
        const uint32_t qh = std::max<uint32_t>(16u, (out_height + 3u) / 4u);
        if (!sh_ubuf) {
            WGPUBufferDescriptor ud = WGPU_BUFFER_DESCRIPTOR_INIT;
            ud.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
            ud.size = static_cast<uint64_t>(3u) * kUniformSlotStride;
            sh_ubuf = wgpuDeviceCreateBuffer(device, &ud);
        }
        if (sh_tex_a && sh_tex_b && sh_w == qw && sh_h == qh) return;
        if (sh_view_b) { wgpuTextureViewRelease(sh_view_b); sh_view_b = nullptr; }
        if (sh_view_a) { wgpuTextureViewRelease(sh_view_a); sh_view_a = nullptr; }
        if (sh_tex_b)  { wgpuTextureRelease(sh_tex_b); sh_tex_b = nullptr; }
        if (sh_tex_a)  { wgpuTextureRelease(sh_tex_a); sh_tex_a = nullptr; }

        WGPUTextureDescriptor sd = WGPU_TEXTURE_DESCRIPTOR_INIT;
        sd.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_StorageBinding;
        sd.dimension = WGPUTextureDimension_2D;
        sd.size = {qw, qh, 1};
        sd.format = WGPUTextureFormat_RGBA8Unorm;
        sd.mipLevelCount = 1;
        sd.sampleCount = 1;
        sh_tex_a = wgpuDeviceCreateTexture(device, &sd);
        sh_tex_b = wgpuDeviceCreateTexture(device, &sd);
        sh_view_a = wgpuTextureCreateView(sh_tex_a, nullptr);
        sh_view_b = wgpuTextureCreateView(sh_tex_b, nullptr);
        sh_w = qw;
        sh_h = qh;
    }

    void ensure_fsr_layer_targets(uint32_t width, uint32_t height) {
        if (fsr_layer_mid && fsr_layer_out && fsr_layer_w == width && fsr_layer_h == height) return;
        if (fsr_layer_out_view) { wgpuTextureViewRelease(fsr_layer_out_view); fsr_layer_out_view = nullptr; }
        if (fsr_layer_mid_view) { wgpuTextureViewRelease(fsr_layer_mid_view); fsr_layer_mid_view = nullptr; }
        if (fsr_layer_out) { wgpuTextureRelease(fsr_layer_out); fsr_layer_out = nullptr; }
        if (fsr_layer_mid) { wgpuTextureRelease(fsr_layer_mid); fsr_layer_mid = nullptr; }

        WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
        td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_StorageBinding;
        td.dimension = WGPUTextureDimension_2D;
        td.size = {width, height, 1};
        td.format = WGPUTextureFormat_RGBA8Unorm;
        td.mipLevelCount = 1;
        td.sampleCount = 1;
        fsr_layer_mid = wgpuDeviceCreateTexture(device, &td);
        fsr_layer_out = wgpuDeviceCreateTexture(device, &td);
        fsr_layer_mid_view = wgpuTextureCreateView(fsr_layer_mid, nullptr);
        fsr_layer_out_view = wgpuTextureCreateView(fsr_layer_out, nullptr);
        fsr_layer_w = width;
        fsr_layer_h = height;
    }

    WGPUTextureView get_or_bake_lut64_hdr16f_view(
        const ColorGrade& grade,
        const std::optional<HueSaturation>& hue_sat,
        const std::optional<LevelsAdjust>& levels,
        SourceColorSpace source_color
    ) {
        LutCacheKey key{grade, hue_sat, levels, source_color};
        ++lut_tick;
        for (auto& e : lut64_hdr16f_cache) {
            if (e.key == key) {
                e.last_used = lut_tick;
                return e.view;
            }
        }
        constexpr size_t kMaxCachedLuts64 = 12;
        if (lut64_hdr16f_cache.size() >= kMaxCachedLuts64) {
            auto victim = std::min_element(lut64_hdr16f_cache.begin(), lut64_hdr16f_cache.end(), [](const LutCacheEntry& a, const LutCacheEntry& b) {
                return a.last_used < b.last_used;
            });
            if (victim->view) wgpuTextureViewRelease(victim->view);
            if (victim->tex) wgpuTextureRelease(victim->tex);
            lut64_hdr16f_cache.erase(victim);
        }

        constexpr uint32_t kLutN = 64;
        const auto lut_half = bake_combined_lut64_rgba16f(grade, hue_sat, levels, source_color, true);
        WGPUTextureDescriptor ld = WGPU_TEXTURE_DESCRIPTOR_INIT;
        ld.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        ld.dimension = WGPUTextureDimension_3D;
        ld.size = {kLutN, kLutN, kLutN};
        ld.format = WGPUTextureFormat_RGBA16Float;
        ld.mipLevelCount = 1;
        ld.sampleCount = 1;
        WGPUTexture lut_tex = wgpuDeviceCreateTexture(device, &ld);
        WGPUTextureView lut_view = wgpuTextureCreateView(lut_tex, nullptr);
        WGPUTexelCopyTextureInfo lc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        lc.texture = lut_tex;
        WGPUTexelCopyBufferLayout ll = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
        ll.bytesPerRow = kLutN * 8; // 4 x uint16_t = 8 bytes per texel
        ll.rowsPerImage = kLutN;
        WGPUExtent3D le = {kLutN, kLutN, kLutN};
        wgpuQueueWriteTexture(queue, &lc, lut_half.data(), lut_half.size() * sizeof(uint16_t), &ll, &le);

        lut64_hdr16f_cache.push_back({std::move(key), lut_tex, lut_view, lut_tick});
        return lut_view;
    }

    std::vector<uint16_t> map_readback_rgba16f(WGPUBuffer readback_buf, uint32_t width, uint32_t height, uint32_t padded_bpr) {
        const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
        struct MapState {
            bool done = false;
            WGPUMapAsyncStatus status = WGPUMapAsyncStatus_Error;
        } map_state;
        WGPUBufferMapCallbackInfo map_cb = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
        map_cb.mode = WGPUCallbackMode_AllowSpontaneous;
        map_cb.userdata1 = &map_state;
        map_cb.callback = [](WGPUMapAsyncStatus status, WGPUStringView, void* ud1, void*) {
            auto* s = static_cast<MapState*>(ud1);
            s->status = status;
            s->done = true;
        };
        wgpuBufferMapAsync(readback_buf, WGPUMapMode_Read, 0, readback_size, map_cb);
        while (!map_state.done) {
            wgpuDevicePoll(device, 1, nullptr);
        }
        if (map_state.status != WGPUMapAsyncStatus_Success) {
            throw std::runtime_error("GPU RGBA16F readback buffer mapping failed");
        }
        const size_t row_bytes = static_cast<size_t>(width) * 8;
        const auto* mapped = static_cast<const uint8_t*>(wgpuBufferGetConstMappedRange(readback_buf, 0, readback_size));
        std::vector<uint16_t> out(static_cast<size_t>(width) * height * 4);
        for (uint32_t y = 0; y < height; ++y) {
            std::memcpy(out.data() + static_cast<size_t>(y) * width * 4, mapped + static_cast<size_t>(y) * padded_bpr, row_bytes);
        }
        wgpuBufferUnmap(readback_buf);
        return out;
    }

    WGPUBuffer ensure_readback_buffer(uint64_t required_size) {
        auto& slot = staging_ring[staging_cursor];
        staging_cursor = (staging_cursor + 1u) % staging_ring.size();
        if (slot.buf && slot.size >= required_size) {
            ++staging_reuses;
            return slot.buf;
        }
        if (slot.buf) {
            wgpuBufferRelease(slot.buf);
            slot.buf = nullptr;
            slot.size = 0;
        }
        WGPUBufferDescriptor rb_desc = WGPU_BUFFER_DESCRIPTOR_INIT;
        rb_desc.usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead;
        rb_desc.size = required_size;
        slot.buf = wgpuDeviceCreateBuffer(device, &rb_desc);
        if (slot.buf) {
            slot.size = required_size;
            ++staging_allocations;
        } else {
            slot.size = 0;
        }
        return slot.buf;
    }

    WGPUTextureView get_or_bake_lut32_view(
        const ColorGrade& grade,
        const std::optional<HueSaturation>& hue_sat,
        const std::optional<LevelsAdjust>& levels,
        SourceColorSpace source_color
    ) {
        LutCacheKey key{grade, hue_sat, levels, source_color};
        ++lut_tick;
        for (auto& e : lut_cache) {
            if (e.key == key) {
                e.last_used = lut_tick;
                return e.view;
            }
        }
        constexpr size_t kMaxCachedLuts = 16;
        if (lut_cache.size() >= kMaxCachedLuts) {
            auto victim = std::min_element(lut_cache.begin(), lut_cache.end(), [](const LutCacheEntry& a, const LutCacheEntry& b) {
                return a.last_used < b.last_used;
            });
            if (victim->view) wgpuTextureViewRelease(victim->view);
            if (victim->tex) wgpuTextureRelease(victim->tex);
            lut_cache.erase(victim);
        }

        constexpr uint32_t kLutN = 32;
        const auto lut_bytes = bake_combined_lut32_rgba8(grade, hue_sat, levels, source_color);
        WGPUTextureDescriptor ld = WGPU_TEXTURE_DESCRIPTOR_INIT;
        ld.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        ld.dimension = WGPUTextureDimension_3D;
        ld.size = {kLutN, kLutN, kLutN};
        ld.format = WGPUTextureFormat_RGBA8Unorm;
        ld.mipLevelCount = 1;
        ld.sampleCount = 1;
        WGPUTexture lut_tex = wgpuDeviceCreateTexture(device, &ld);
        WGPUTextureView lut_view = wgpuTextureCreateView(lut_tex, nullptr);
        WGPUTexelCopyTextureInfo lc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        lc.texture = lut_tex;
        WGPUTexelCopyBufferLayout ll = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
        ll.bytesPerRow = kLutN * 4;
        ll.rowsPerImage = kLutN;
        WGPUExtent3D le = {kLutN, kLutN, kLutN};
        wgpuQueueWriteTexture(queue, &lc, lut_bytes.data(), lut_bytes.size(), &ll, &le);

        lut_cache.push_back({std::move(key), lut_tex, lut_view, lut_tick});
        return lut_view;
    }

    bool map_readback_rgba8_into(
        WGPUBuffer readback_buf,
        uint32_t width,
        uint32_t height,
        uint32_t padded_bpr,
        uint8_t* dst,
        size_t dst_bytes
    ) {
        if (!readback_buf) return false;
        const size_t row_bytes = static_cast<size_t>(width) * 4;
        const size_t byte_count = row_bytes * height;
        if (!dst || dst_bytes < byte_count) return false;

        const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
        struct MapState {
            bool done = false;
            WGPUMapAsyncStatus status = WGPUMapAsyncStatus_Error;
        } map_state;

        WGPUBufferMapCallbackInfo map_cb = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
        map_cb.mode = WGPUCallbackMode_AllowSpontaneous;
        map_cb.userdata1 = &map_state;
        map_cb.callback = [](WGPUMapAsyncStatus status, WGPUStringView, void* ud1, void*) {
            auto* s = static_cast<MapState*>(ud1);
            s->status = status;
            s->done = true;
        };

        wgpuBufferMapAsync(readback_buf, WGPUMapMode_Read, 0, readback_size, map_cb);
        while (!map_state.done) {
            wgpuDevicePoll(device, 1, nullptr);
        }

        if (map_state.status != WGPUMapAsyncStatus_Success) {
            return false;
        }

        const auto* mapped = static_cast<const uint8_t*>(wgpuBufferGetConstMappedRange(readback_buf, 0, readback_size));
        if (!mapped) {
            wgpuBufferUnmap(readback_buf);
            return false;
        }
        if (padded_bpr == row_bytes) {
            std::memcpy(dst, mapped, byte_count);
        } else {
            for (uint32_t y = 0; y < height; ++y) {
                const uint8_t* row = mapped + static_cast<size_t>(y) * padded_bpr;
                std::memcpy(dst + static_cast<size_t>(y) * row_bytes, row, row_bytes);
            }
        }
        wgpuBufferUnmap(readback_buf);
        return true;
    }

    std::vector<uint8_t> map_readback_rgba8(WGPUBuffer readback_buf, uint32_t width, uint32_t height, uint32_t padded_bpr) {
        std::vector<uint8_t> out(static_cast<size_t>(width) * height * 4);
        if (!map_readback_rgba8_into(readback_buf, width, height, padded_bpr, out.data(), out.size())) {
            out.clear();
        }
        return out;
    }

    std::vector<uint8_t> readback_rgba8(WGPUTexture tex, uint32_t width, uint32_t height) {
        const uint32_t padded_bpr = align_up(width * 4, 256);
        const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
        WGPUBuffer readback_buf = ensure_readback_buffer(readback_size);
        if (!readback_buf) return {};

        WGPUCommandEncoderDescriptor enc_desc = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
        WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(device, &enc_desc);

        WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        copy_src.texture = tex;
        WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
        copy_dst.buffer = readback_buf;
        copy_dst.layout.bytesPerRow = padded_bpr;
        copy_dst.layout.rowsPerImage = height;
        WGPUExtent3D ext = {width, height, 1};
        wgpuCommandEncoderCopyTextureToBuffer(encoder, &copy_src, &copy_dst, &ext);

        WGPUCommandBufferDescriptor cmd_desc = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
        WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(encoder, &cmd_desc);
        wgpuQueueSubmit(queue, 1, &cmd);
        wgpuCommandBufferRelease(cmd);
        wgpuCommandEncoderRelease(encoder);

        return map_readback_rgba8(readback_buf, width, height, padded_bpr);
    }

    bool ensure_hdr16f_pipelines() {
        if (hdr16f_ready.load(std::memory_order_acquire)) return true;
        if (hdr16f_attempted.load(std::memory_order_acquire) || !device || !has_hdr16f_shaders) return false;
        std::lock_guard<std::mutex> lk(pipeline_mu);
        if (hdr16f_attempted.load(std::memory_order_acquire)) {
            return hdr16f_ready.load(std::memory_order_acquire);
        }
        try {
            composite_hdr16f_pipeline = compile_compute_wgsl(device, shader_dir / "composite_layer_hdr16f.wgsl", "composite_layer_hdr16f.wgsl");
            hdr16f_resolve_pipeline = compile_compute_wgsl(device, shader_dir / "hdr16f_resolve.wgsl", "hdr16f_resolve.wgsl");
            if (composite_hdr16f_pipeline && hdr16f_resolve_pipeline) {
                composite_hdr16f_bgl = wgpuComputePipelineGetBindGroupLayout(composite_hdr16f_pipeline, 0);
                hdr16f_resolve_bgl = wgpuComputePipelineGetBindGroupLayout(hdr16f_resolve_pipeline, 0);
                hdr16f_ready.store(true, std::memory_order_release);
            }
        } catch (...) {
            if (composite_hdr16f_pipeline) { wgpuComputePipelineRelease(composite_hdr16f_pipeline); composite_hdr16f_pipeline = nullptr; }
            if (hdr16f_resolve_pipeline) { wgpuComputePipelineRelease(hdr16f_resolve_pipeline); hdr16f_resolve_pipeline = nullptr; }
        }
        hdr16f_attempted.store(true, std::memory_order_release);
        return hdr16f_ready.load(std::memory_order_acquire);
    }

    bool ensure_shadow_blur_pipeline() {
        if (shadow_blur_ready.load(std::memory_order_acquire)) return true;
        if (shadow_blur_attempted.load(std::memory_order_acquire) || !device || !has_shadow_blur_shader) return false;
        std::lock_guard<std::mutex> lk(pipeline_mu);
        if (shadow_blur_attempted.load(std::memory_order_acquire)) {
            return shadow_blur_ready.load(std::memory_order_acquire);
        }
        try {
            shadow_blur_pipeline = compile_compute_wgsl(device, shader_dir / "shadow_blur.wgsl", "shadow_blur.wgsl");
            if (shadow_blur_pipeline) {
                shadow_blur_bgl = wgpuComputePipelineGetBindGroupLayout(shadow_blur_pipeline, 0);
                shadow_blur_ready.store(true, std::memory_order_release);
            }
        } catch (...) {
            if (shadow_blur_pipeline) { wgpuComputePipelineRelease(shadow_blur_pipeline); shadow_blur_pipeline = nullptr; }
        }
        shadow_blur_attempted.store(true, std::memory_order_release);
        return shadow_blur_ready.load(std::memory_order_acquire);
    }

    bool ensure_fsr1_pipeline() {
        if (fsr1_ready.load(std::memory_order_acquire)) return true;
        if (fsr1_attempted.load(std::memory_order_acquire) || !device || !has_fsr1_shader) return false;
        std::lock_guard<std::mutex> lk(pipeline_mu);
        if (fsr1_attempted.load(std::memory_order_acquire)) {
            return fsr1_ready.load(std::memory_order_acquire);
        }
        try {
            fsr1_pipeline = compile_compute_wgsl(device, shader_dir / "fsr1_upscale.wgsl", "fsr1_upscale.wgsl");
            if (fsr1_pipeline) {
                fsr1_bgl = wgpuComputePipelineGetBindGroupLayout(fsr1_pipeline, 0);
                fsr1_ready.store(true, std::memory_order_release);
            }
        } catch (...) {
            if (fsr1_pipeline) { wgpuComputePipelineRelease(fsr1_pipeline); fsr1_pipeline = nullptr; }
        }
        fsr1_attempted.store(true, std::memory_order_release);
        return fsr1_ready.load(std::memory_order_acquire);
    }

    bool ensure_fx_post_pipeline() {
        if (fx_post_ready.load(std::memory_order_acquire)) return true;
        if (fx_post_attempted.load(std::memory_order_acquire) || !device || !has_fx_post_shader) return false;
        std::lock_guard<std::mutex> lk(pipeline_mu);
        if (fx_post_attempted.load(std::memory_order_acquire)) {
            return fx_post_ready.load(std::memory_order_acquire);
        }
        try {
            fx_post_pipeline = compile_compute_wgsl(device, shader_dir / "fx_post.wgsl", "fx_post.wgsl");
            if (fx_post_pipeline) {
                fx_post_bgl = wgpuComputePipelineGetBindGroupLayout(fx_post_pipeline, 0);
                fx_post_ready.store(true, std::memory_order_release);
            }
        } catch (...) {
            if (fx_post_pipeline) { wgpuComputePipelineRelease(fx_post_pipeline); fx_post_pipeline = nullptr; }
        }
        fx_post_attempted.store(true, std::memory_order_release);
        return fx_post_ready.load(std::memory_order_acquire);
    }

    void release_fx_package_pipelines() {
        for (auto& [_, entry] : fx_pkg_pipelines) {
            if (entry.pipeline)    { wgpuRenderPipelineRelease(entry.pipeline); entry.pipeline = nullptr; }
            if (entry.pipe_layout) { wgpuPipelineLayoutRelease(entry.pipe_layout); entry.pipe_layout = nullptr; }
            if (entry.bgl)         { wgpuBindGroupLayoutRelease(entry.bgl); entry.bgl = nullptr; }
            if (entry.shader)      { wgpuShaderModuleRelease(entry.shader); entry.shader = nullptr; }
        }
        fx_pkg_pipelines.clear();
    }

    void release_transition_package_pipelines() {
        for (auto& [_, entry] : transition_pkg_pipelines) {
            if (entry.pipeline)    { wgpuRenderPipelineRelease(entry.pipeline); entry.pipeline = nullptr; }
            if (entry.pipe_layout) { wgpuPipelineLayoutRelease(entry.pipe_layout); entry.pipe_layout = nullptr; }
            if (entry.bgl)         { wgpuBindGroupLayoutRelease(entry.bgl); entry.bgl = nullptr; }
            if (entry.shader)      { wgpuShaderModuleRelease(entry.shader); entry.shader = nullptr; }
        }
        transition_pkg_pipelines.clear();
    }

    bool pop_error_scope_sync(std::string& out_error) {
        struct ErrorScopeState {
            bool done = false;
            WGPUPopErrorScopeStatus status = WGPUPopErrorScopeStatus_Error;
            WGPUErrorType type = WGPUErrorType_Unknown;
            std::string message;
        } state;

        WGPUPopErrorScopeCallbackInfo cb = WGPU_POP_ERROR_SCOPE_CALLBACK_INFO_INIT;
        cb.mode = WGPUCallbackMode_AllowSpontaneous;
        cb.userdata1 = &state;
        cb.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView msg, void* ud1, void*) {
            auto* st = static_cast<ErrorScopeState*>(ud1);
            st->status = status;
            st->type = type;
            st->message = from_wgpu_str(msg);
            st->done = true;
        };

        wgpuDevicePopErrorScope(device, cb);
        int polls = 0;
        while (!state.done && polls < 10000) {
            wgpuDevicePoll(device, 1, nullptr);
            ++polls;
        }
        if (!state.done) {
            out_error = "wgpuDevicePopErrorScope timed out";
            return false;
        }
        if (state.status != WGPUPopErrorScopeStatus_Success || state.type != WGPUErrorType_NoError) {
            out_error = state.message.empty() ? "WebGPU validation error" : state.message;
            return false;
        }
        return true;
    }

    bool ensure_device_only_initialized(std::string* out_error = nullptr) {
        if (device && queue && lut_sampler) return true;

        if (!instance) {
            WGPUInstanceDescriptor inst_desc = WGPU_INSTANCE_DESCRIPTOR_INIT;
            instance = wgpuCreateInstance(&inst_desc);
            if (!instance) {
                if (out_error) *out_error = "wgpuCreateInstance failed";
                return false;
            }
        }
        if (!adapter) {
            struct AdapterRes { WGPUAdapter adapter = nullptr; std::string error; } ar;
            WGPURequestAdapterOptions opts = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
            opts.powerPreference = WGPUPowerPreference_HighPerformance;
            WGPURequestAdapterCallbackInfo cb = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;
            cb.mode = WGPUCallbackMode_AllowSpontaneous;
            cb.userdata1 = &ar;
            cb.callback = [](WGPURequestAdapterStatus status, WGPUAdapter ad, WGPUStringView msg, void* ud1, void*) {
                auto* r = static_cast<AdapterRes*>(ud1);
                if (status == WGPURequestAdapterStatus_Success && ad) r->adapter = ad;
                else r->error = from_wgpu_str(msg);
            };
            wgpuInstanceRequestAdapter(instance, &opts, cb);
            if (!ar.adapter) {
                if (out_error) *out_error = ar.error.empty() ? "No compatible WebGPU adapter found" : ar.error;
                return false;
            }
            adapter = ar.adapter;
            WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
            if (wgpuAdapterGetInfo(adapter, &info) == WGPUStatus_Success) {
                summary.device_name = from_wgpu_str(info.device);
                summary.backend_name = backend_to_string(info.backendType);
                wgpuAdapterInfoFreeMembers(info);
            }
        }
        if (!device) {
            struct DeviceRes { WGPUDevice device = nullptr; std::string error; } dr;
            WGPUDeviceDescriptor dd = WGPU_DEVICE_DESCRIPTOR_INIT;
            dd.label = to_wgpu_str("DirectCut FX Package Device");
            dd.uncapturedErrorCallbackInfo = WGPU_UNCAPTURED_ERROR_CALLBACK_INFO_INIT;
            dd.uncapturedErrorCallbackInfo.callback = [](WGPUDevice const*, WGPUErrorType, WGPUStringView, void*, void*) {
                // Safe non-panicking handler for any uncaptured WebGPU errors.
            };
            WGPURequestDeviceCallbackInfo cb = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;
            cb.mode = WGPUCallbackMode_AllowSpontaneous;
            cb.userdata1 = &dr;
            cb.callback = [](WGPURequestDeviceStatus status, WGPUDevice dev, WGPUStringView msg, void* ud1, void*) {
                auto* r = static_cast<DeviceRes*>(ud1);
                if (status == WGPURequestDeviceStatus_Success && dev) r->device = dev;
                else r->error = from_wgpu_str(msg);
            };
            wgpuAdapterRequestDevice(adapter, &dd, cb);
            if (!dr.device) {
                if (out_error) *out_error = dr.error.empty() ? "WebGPU device request failed" : dr.error;
                return false;
            }
            device = dr.device;
        }
        if (!queue) {
            queue = wgpuDeviceGetQueue(device);
        }
        if (!lut_sampler) {
            WGPUSamplerDescriptor samp_desc = WGPU_SAMPLER_DESCRIPTOR_INIT;
            samp_desc.addressModeU = WGPUAddressMode_ClampToEdge;
            samp_desc.addressModeV = WGPUAddressMode_ClampToEdge;
            samp_desc.addressModeW = WGPUAddressMode_ClampToEdge;
            samp_desc.magFilter = WGPUFilterMode_Linear;
            samp_desc.minFilter = WGPUFilterMode_Linear;
            samp_desc.mipmapFilter = WGPUMipmapFilterMode_Nearest;
            samp_desc.maxAnisotropy = 1;
            lut_sampler = wgpuDeviceCreateSampler(device, &samp_desc);
        }
        if (!device || !queue || !lut_sampler) {
            if (out_error) *out_error = "Failed to initialize WebGPU device resources";
            return false;
        }
        return true;
    }

    const PackagePipelineEntry& get_or_compile_fx_package_pipeline(const FxPackageManifest& manifest) {
        const uint64_t reg_gen = FxPackageRegistry::instance().generation();
        if (fx_pkg_cache_gen != reg_gen) {
            release_fx_package_pipelines();
            fx_pkg_cache_gen = reg_gen;
        }

        const uint64_t src_hash = hash_wgsl_source(manifest.wgsl_source);
        const std::string cache_key = manifest.id + "#" + std::to_string(src_hash);
        if (auto it = fx_pkg_pipelines.find(cache_key); it != fx_pkg_pipelines.end()) {
            return it->second;
        }

        PackagePipelineEntry entry;
        entry.package_id = manifest.id;
        entry.wgsl_hash = src_hash;

        if (!device) {
            entry.failed = true;
            entry.error = "WebGPU device is not initialized";
            return fx_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 1: Compile user/package WGSL under a Validation error scope so bad shaders never crash the device.
        wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);

        WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
        wgsl_chain.code = {manifest.wgsl_source.data(), manifest.wgsl_source.size()};
        WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
        sm_desc.nextInChain = &wgsl_chain.chain;
        sm_desc.label = to_wgpu_str(manifest.id.c_str());
        WGPUShaderModule shader = wgpuDeviceCreateShaderModule(device, &sm_desc);

        std::string sm_err;
        const bool sm_ok = pop_error_scope_sync(sm_err);
        if (!sm_ok || !shader) {
            if (shader) wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = sm_err.empty() ? "WGSL shader module compilation failed" : sm_err;
            return fx_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 2: Explicit bind group layout matching the Wave 6 FxPkgUniforms contract:
        //   @group(0) @binding(0): texture_2d<f32> (Float, 2D)
        //   @group(0) @binding(1): sampler (Filtering)
        //   @group(0) @binding(2): uniform buffer (80-byte FxPkgUniforms)
        WGPUBindGroupLayoutEntry bgl_entries[3] = {
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT,
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT,
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT
        };
        bgl_entries[0].binding = 0;
        bgl_entries[0].visibility = WGPUShaderStage_Fragment;
        bgl_entries[0].texture.sampleType = WGPUTextureSampleType_Float;
        bgl_entries[0].texture.viewDimension = WGPUTextureViewDimension_2D;
        bgl_entries[0].texture.multisampled = WGPU_FALSE;

        bgl_entries[1].binding = 1;
        bgl_entries[1].visibility = WGPUShaderStage_Fragment;
        bgl_entries[1].sampler.type = WGPUSamplerBindingType_Filtering;

        bgl_entries[2].binding = 2;
        bgl_entries[2].visibility = WGPUShaderStage_Vertex | WGPUShaderStage_Fragment;
        bgl_entries[2].buffer.type = WGPUBufferBindingType_Uniform;
        bgl_entries[2].buffer.hasDynamicOffset = WGPU_FALSE;
        bgl_entries[2].buffer.minBindingSize = sizeof(FxPkgUniforms);

        WGPUBindGroupLayoutDescriptor bgl_desc = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        bgl_desc.label = to_wgpu_str(manifest.id.c_str());
        bgl_desc.entryCount = 3;
        bgl_desc.entries = bgl_entries;
        WGPUBindGroupLayout bgl = wgpuDeviceCreateBindGroupLayout(device, &bgl_desc);

        WGPUPipelineLayout pipe_layout = nullptr;
        if (bgl) {
            WGPUPipelineLayoutDescriptor pl_desc = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
            pl_desc.label = to_wgpu_str(manifest.id.c_str());
            pl_desc.bindGroupLayoutCount = 1;
            pl_desc.bindGroupLayouts = &bgl;
            pipe_layout = wgpuDeviceCreatePipelineLayout(device, &pl_desc);
        }

        if (!bgl || !pipe_layout) {
            if (pipe_layout) wgpuPipelineLayoutRelease(pipe_layout);
            if (bgl) wgpuBindGroupLayoutRelease(bgl);
            wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = "Failed to create bind group / pipeline layout for FX package";
            return fx_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 3: Build fullscreen triangle WGPURenderPipeline under a Validation error scope.
        wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);

        WGPUColorTargetState color_target = WGPU_COLOR_TARGET_STATE_INIT;
        color_target.format = WGPUTextureFormat_RGBA8Unorm;
        color_target.blend = nullptr;
        color_target.writeMask = WGPUColorWriteMask_All;

        WGPUFragmentState frag_state = WGPU_FRAGMENT_STATE_INIT;
        frag_state.module = shader;
        frag_state.entryPoint = to_wgpu_str("fs_main");
        frag_state.targetCount = 1;
        frag_state.targets = &color_target;

        WGPURenderPipelineDescriptor rp_desc = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
        rp_desc.label = to_wgpu_str(manifest.id.c_str());
        rp_desc.layout = pipe_layout;
        rp_desc.vertex.module = shader;
        rp_desc.vertex.entryPoint = to_wgpu_str("vs_main");
        rp_desc.vertex.bufferCount = 0;
        rp_desc.vertex.buffers = nullptr;
        rp_desc.primitive.topology = WGPUPrimitiveTopology_TriangleList;
        rp_desc.primitive.frontFace = WGPUFrontFace_CCW;
        rp_desc.primitive.cullMode = WGPUCullMode_None;
        rp_desc.multisample.count = 1;
        rp_desc.multisample.mask = 0xFFFFFFFFu;
        rp_desc.multisample.alphaToCoverageEnabled = WGPU_FALSE;
        rp_desc.fragment = &frag_state;

        WGPURenderPipeline pipeline = wgpuDeviceCreateRenderPipeline(device, &rp_desc);

        std::string rp_err;
        const bool rp_ok = pop_error_scope_sync(rp_err);
        if (!rp_ok || !pipeline) {
            if (pipeline) wgpuRenderPipelineRelease(pipeline);
            wgpuPipelineLayoutRelease(pipe_layout);
            wgpuBindGroupLayoutRelease(bgl);
            wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = rp_err.empty() ? "WGSL render pipeline creation failed" : rp_err;
            return fx_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        entry.shader = shader;
        entry.bgl = bgl;
        entry.pipe_layout = pipe_layout;
        entry.pipeline = pipeline;
        entry.failed = false;
        return fx_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
    }

    const PackagePipelineEntry& get_or_compile_transition_package_pipeline(
        const FxPackageManifest& manifest,
        WGPUTextureFormat color_format = WGPUTextureFormat_RGBA8Unorm
    ) {
        const uint64_t reg_gen = FxPackageRegistry::instance().generation();
        if (transition_pkg_cache_gen != reg_gen) {
            release_transition_package_pipelines();
            transition_pkg_cache_gen = reg_gen;
        }

        const uint64_t src_hash = hash_wgsl_source(manifest.wgsl_source);
        const char* format_tag = (color_format == WGPUTextureFormat_RGBA16Float) ? "rgba16f" : "rgba8";
        const std::string cache_key = manifest.id + "#" + std::to_string(src_hash) + "#" + format_tag;
        if (auto it = transition_pkg_pipelines.find(cache_key); it != transition_pkg_pipelines.end()) {
            return it->second;
        }

        PackagePipelineEntry entry;
        entry.package_id = manifest.id;
        entry.wgsl_hash = src_hash;

        if (!device) {
            entry.failed = true;
            entry.error = "WebGPU device is not initialized";
            return transition_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 1: Compile declarative transition WGSL under a Validation error scope (never WGPUErrorFilter_Internal).
        wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);

        WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
        wgsl_chain.code = {manifest.wgsl_source.data(), manifest.wgsl_source.size()};
        WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
        sm_desc.nextInChain = &wgsl_chain.chain;
        sm_desc.label = to_wgpu_str(manifest.id.c_str());
        WGPUShaderModule shader = wgpuDeviceCreateShaderModule(device, &sm_desc);

        std::string sm_err;
        const bool sm_ok = pop_error_scope_sync(sm_err);
        if (!sm_ok || !shader) {
            if (shader) wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = sm_err.empty() ? "Transition WGSL shader module compilation failed" : sm_err;
            return transition_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 2: Explicit bind group layout matching the Wave 7 TransitionPkgUniforms contract:
        //   @group(0) @binding(0): tex_a    texture_2d<f32> (Float, 2D)
        //   @group(0) @binding(1): tex_b    texture_2d<f32> (Float, 2D)
        //   @group(0) @binding(2): src_samp sampler (Filtering)
        //   @group(0) @binding(3): u        uniform buffer (80-byte TransitionPkgUniforms)
        WGPUBindGroupLayoutEntry bgl_entries[4] = {
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT,
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT,
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT,
            WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT
        };
        bgl_entries[0].binding = 0;
        bgl_entries[0].visibility = WGPUShaderStage_Fragment;
        bgl_entries[0].texture.sampleType = WGPUTextureSampleType_Float;
        bgl_entries[0].texture.viewDimension = WGPUTextureViewDimension_2D;
        bgl_entries[0].texture.multisampled = WGPU_FALSE;

        bgl_entries[1].binding = 1;
        bgl_entries[1].visibility = WGPUShaderStage_Fragment;
        bgl_entries[1].texture.sampleType = WGPUTextureSampleType_Float;
        bgl_entries[1].texture.viewDimension = WGPUTextureViewDimension_2D;
        bgl_entries[1].texture.multisampled = WGPU_FALSE;

        bgl_entries[2].binding = 2;
        bgl_entries[2].visibility = WGPUShaderStage_Fragment;
        bgl_entries[2].sampler.type = WGPUSamplerBindingType_Filtering;

        bgl_entries[3].binding = 3;
        bgl_entries[3].visibility = WGPUShaderStage_Vertex | WGPUShaderStage_Fragment;
        bgl_entries[3].buffer.type = WGPUBufferBindingType_Uniform;
        bgl_entries[3].buffer.hasDynamicOffset = WGPU_FALSE;
        bgl_entries[3].buffer.minBindingSize = sizeof(TransitionPkgUniforms);

        WGPUBindGroupLayoutDescriptor bgl_desc = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        bgl_desc.label = to_wgpu_str(manifest.id.c_str());
        bgl_desc.entryCount = 4;
        bgl_desc.entries = bgl_entries;
        WGPUBindGroupLayout bgl = wgpuDeviceCreateBindGroupLayout(device, &bgl_desc);

        WGPUPipelineLayout pipe_layout = nullptr;
        if (bgl) {
            WGPUPipelineLayoutDescriptor pl_desc = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
            pl_desc.label = to_wgpu_str(manifest.id.c_str());
            pl_desc.bindGroupLayoutCount = 1;
            pl_desc.bindGroupLayouts = &bgl;
            pipe_layout = wgpuDeviceCreatePipelineLayout(device, &pl_desc);
        }

        if (!bgl || !pipe_layout) {
            if (pipe_layout) wgpuPipelineLayoutRelease(pipe_layout);
            if (bgl) wgpuBindGroupLayoutRelease(bgl);
            wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = "Failed to create bind group / pipeline layout for transition package";
            return transition_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        // Step 3: Build fullscreen triangle WGPURenderPipeline under a Validation error scope.
        wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);

        WGPUColorTargetState color_target = WGPU_COLOR_TARGET_STATE_INIT;
        color_target.format = color_format;
        color_target.blend = nullptr;
        color_target.writeMask = WGPUColorWriteMask_All;

        WGPUFragmentState frag_state = WGPU_FRAGMENT_STATE_INIT;
        frag_state.module = shader;
        frag_state.entryPoint = to_wgpu_str("fs_main");
        frag_state.targetCount = 1;
        frag_state.targets = &color_target;

        WGPURenderPipelineDescriptor rp_desc = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
        rp_desc.label = to_wgpu_str(manifest.id.c_str());
        rp_desc.layout = pipe_layout;
        rp_desc.vertex.module = shader;
        rp_desc.vertex.entryPoint = to_wgpu_str("vs_main");
        rp_desc.vertex.bufferCount = 0;
        rp_desc.vertex.buffers = nullptr;
        rp_desc.primitive.topology = WGPUPrimitiveTopology_TriangleList;
        rp_desc.primitive.frontFace = WGPUFrontFace_CCW;
        rp_desc.primitive.cullMode = WGPUCullMode_None;
        rp_desc.multisample.count = 1;
        rp_desc.multisample.mask = 0xFFFFFFFFu;
        rp_desc.multisample.alphaToCoverageEnabled = WGPU_FALSE;
        rp_desc.fragment = &frag_state;

        WGPURenderPipeline pipeline = wgpuDeviceCreateRenderPipeline(device, &rp_desc);

        std::string rp_err;
        const bool rp_ok = pop_error_scope_sync(rp_err);
        if (!rp_ok || !pipeline) {
            if (pipeline) wgpuRenderPipelineRelease(pipeline);
            wgpuPipelineLayoutRelease(pipe_layout);
            wgpuBindGroupLayoutRelease(bgl);
            wgpuShaderModuleRelease(shader);
            entry.failed = true;
            entry.error = rp_err.empty() ? "Transition WGSL render pipeline creation failed" : rp_err;
            return transition_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
        }

        entry.shader = shader;
        entry.bgl = bgl;
        entry.pipe_layout = pipe_layout;
        entry.pipeline = pipeline;
        entry.failed = false;
        return transition_pkg_pipelines.emplace(cache_key, std::move(entry)).first->second;
    }

    void encode_transition_package_pass(
        WGPUCommandEncoder enc,
        WGPUTextureView tex_a_view,
        WGPUTextureView tex_b_view,
        WGPUTextureView dst_out_view,
        const TransitionPkgPrep& trans_pkg,
        bool clear_tex_a_first,
        std::vector<WGPUBindGroup>& temp_bgs,
        std::vector<WGPUBuffer>& temp_bufs
    ) {
        if (!trans_pkg.is_active()) return;

        if (clear_tex_a_first) {
            WGPURenderPassColorAttachment ca_clr = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            ca_clr.view = tex_a_view;
            ca_clr.loadOp = WGPULoadOp_Clear;
            ca_clr.storeOp = WGPUStoreOp_Store;
            ca_clr.clearValue = {0.0, 0.0, 0.0, 1.0};
            WGPURenderPassDescriptor rpd_clr = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            rpd_clr.colorAttachmentCount = 1;
            rpd_clr.colorAttachments = &ca_clr;
            WGPURenderPassEncoder rp_clr = wgpuCommandEncoderBeginRenderPass(enc, &rpd_clr);
            wgpuRenderPassEncoderEnd(rp_clr);
            wgpuRenderPassEncoderRelease(rp_clr);
        }

        WGPUBufferDescriptor tbd = WGPU_BUFFER_DESCRIPTOR_INIT;
        tbd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        tbd.size = sizeof(TransitionPkgUniforms);
        WGPUBuffer tbuf = wgpuDeviceCreateBuffer(device, &tbd);
        temp_bufs.push_back(tbuf);
        wgpuQueueWriteBuffer(queue, tbuf, 0, &trans_pkg.uniforms, sizeof(TransitionPkgUniforms));

        WGPUBindGroupEntry te[4] = {
            WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT
        };
        te[0].binding = 0; te[0].textureView = tex_a_view;
        te[1].binding = 1; te[1].textureView = tex_b_view;
        te[2].binding = 2; te[2].sampler = lut_sampler;
        te[3].binding = 3; te[3].buffer = tbuf; te[3].offset = 0; te[3].size = sizeof(TransitionPkgUniforms);

        WGPUBindGroupDescriptor tbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        tbgd.layout = trans_pkg.bgl;
        tbgd.entryCount = 4;
        tbgd.entries = te;
        WGPUBindGroup tbg = wgpuDeviceCreateBindGroup(device, &tbgd);
        temp_bgs.push_back(tbg);

        WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
        ca.view = dst_out_view;
        ca.loadOp = WGPULoadOp_Clear;
        ca.storeOp = WGPUStoreOp_Store;
        ca.clearValue = {0.0, 0.0, 0.0, 1.0};

        WGPURenderPassDescriptor rpd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
        rpd.colorAttachmentCount = 1;
        rpd.colorAttachments = &ca;
        WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rpd);
        wgpuRenderPassEncoderSetPipeline(rp, trans_pkg.pipeline);
        wgpuRenderPassEncoderSetBindGroup(rp, 0, tbg, 0, nullptr);
        wgpuRenderPassEncoderDraw(rp, 3, 1, 0, 0);
        wgpuRenderPassEncoderEnd(rp);
        wgpuRenderPassEncoderRelease(rp);
    }

    FxChainState prepare_layer_fx_chain(const CompositeLayer& l, uint32_t target_w, uint32_t target_h) {
        FxChainState chain{};
        const uint32_t fw = std::max<uint32_t>(1u, target_w);
        const uint32_t fh = std::max<uint32_t>(1u, target_h);
        const float fx_aspect = static_cast<float>(fw) / std::max(1.0f, static_cast<float>(fh));

        auto append_builtin = [&](const ClipFxItem& fx) {
            if (!ensure_fx_post_pipeline()) return;
            FxPassItem item{};
            const bool solid_first = chain.passes.empty() && l.is_solid;
            item.builtin_u = build_fx_post_uniforms(fx, fx_aspect, solid_first, l.solid_color, l.time_sec);
            chain.passes.push_back(std::move(item));
        };

        for (const auto& fx : l.fx_stack) {
            if (!fx.enabled || fx.intensity <= 1e-4) continue;
            if (fx_kind_to_gpu_id(fx.kind) >= 0) {
                append_builtin(fx);
            } else if (ClipFxItem::is_package_kind(fx.kind)) {
                const auto pkg = FxPackageRegistry::instance().find_package(fx.kind);
                if (!pkg.has_value() || !pkg->valid || pkg->kind != "video") continue;
                const auto& compiled = get_or_compile_fx_package_pipeline(*pkg);
                if (compiled.failed || !compiled.pipeline || !compiled.bgl) {
                    // Safe passthrough fallback: skip broken third-party WGSL package without crashing or corrupting output.
                    continue;
                }
                FxPassItem item{};
                item.pkg_u = build_fx_pkg_uniforms(*pkg, fx.params, fw, fh, l.time_sec, fx.intensity);
                item.pkg_pipeline = compiled.pipeline;
                item.pkg_bgl = compiled.bgl;
                chain.passes.push_back(std::move(item));
            }
        }

        if (l.keyframe_blur > 1e-4) {
            ClipFxItem kf_b;
            kf_b.id = "_kf_blur";
            kf_b.kind = "gaussian_blur";
            kf_b.enabled = true;
            kf_b.intensity = std::clamp(l.keyframe_blur, 0.0, 1.0);
            append_builtin(kf_b);
        }

        if (!chain.passes.empty()) {
            chain.active = true;
            chain.width = fw;
            chain.height = fh;
            if (l.is_solid && chain.passes.front().is_package()) {
                chain.solid_init = true;
                chain.solid_color = l.solid_color;
            }
        }
        return chain;
    }

    WGPUTextureView encode_layer_fx_chain(
        WGPUCommandEncoder enc,
        WGPUTextureView input_view,
        const FxChainState& fx,
        std::vector<WGPUBindGroup>& temp_bgs,
        std::vector<WGPUBuffer>& temp_bufs,
        std::vector<WGPUTexture>& temp_texs,
        std::vector<WGPUTextureView>& temp_views
    ) {
        if (!fx.active || fx.passes.empty()) return input_view;

        const uint32_t fw = fx.width;
        const uint32_t fh = fx.height;
        if (!fx_tex_a || !fx_tex_b || fx_w != fw || fx_h != fh) {
            if (fx_view_b) { temp_views.push_back(fx_view_b); fx_view_b = nullptr; }
            if (fx_view_a) { temp_views.push_back(fx_view_a); fx_view_a = nullptr; }
            if (fx_tex_b)  { temp_texs.push_back(fx_tex_b);   fx_tex_b = nullptr; }
            if (fx_tex_a)  { temp_texs.push_back(fx_tex_a);   fx_tex_a = nullptr; }
            WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
            td.usage = WGPUTextureUsage_TextureBinding |
                       WGPUTextureUsage_StorageBinding |
                       WGPUTextureUsage_RenderAttachment |
                       WGPUTextureUsage_CopySrc |
                       WGPUTextureUsage_CopyDst;
            td.dimension = WGPUTextureDimension_2D;
            td.size = {fw, fh, 1};
            td.format = WGPUTextureFormat_RGBA8Unorm;
            td.mipLevelCount = 1;
            td.sampleCount = 1;
            fx_tex_a = wgpuDeviceCreateTexture(device, &td);
            fx_tex_b = wgpuDeviceCreateTexture(device, &td);
            fx_view_a = wgpuTextureCreateView(fx_tex_a, nullptr);
            fx_view_b = wgpuTextureCreateView(fx_tex_b, nullptr);
            fx_w = fw;
            fx_h = fh;
        }

        const size_t n_fx = fx.passes.size();
        WGPUBufferDescriptor fbd = WGPU_BUFFER_DESCRIPTOR_INIT;
        fbd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        fbd.size = static_cast<uint64_t>(n_fx) * kUniformSlotStride;
        WGPUBuffer fxbuf = wgpuDeviceCreateBuffer(device, &fbd);
        temp_bufs.push_back(fxbuf);

        std::vector<uint8_t> fx_stg(n_fx * kUniformSlotStride, 0);
        for (size_t fi = 0; fi < n_fx; ++fi) {
            if (fx.passes[fi].is_package()) {
                std::memcpy(fx_stg.data() + fi * kUniformSlotStride, &fx.passes[fi].pkg_u, sizeof(FxPkgUniforms));
            } else {
                std::memcpy(fx_stg.data() + fi * kUniformSlotStride, &fx.passes[fi].builtin_u, sizeof(FxPostUniforms));
            }
        }
        wgpuQueueWriteBuffer(queue, fxbuf, 0, fx_stg.data(), fx_stg.size());

        WGPUTextureView cur_fx_in = input_view;
        WGPUTextureView cur_fx_out = fx_view_a;

        // If a solid layer's first FX pass is a declarative WGSL package, initialize fx_view_b with solid_color on GPU.
        if (fx.solid_init) {
            WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            ca.view = fx_view_b;
            ca.loadOp = WGPULoadOp_Clear;
            ca.storeOp = WGPUStoreOp_Store;
            ca.clearValue = {
                std::clamp(fx.solid_color.r, 0.0, 1.0),
                std::clamp(fx.solid_color.g, 0.0, 1.0),
                std::clamp(fx.solid_color.b, 0.0, 1.0),
                std::clamp(fx.solid_color.a, 0.0, 1.0)
            };
            WGPURenderPassDescriptor rpd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            rpd.colorAttachmentCount = 1;
            rpd.colorAttachments = &ca;
            WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rpd);
            wgpuRenderPassEncoderEnd(rp);
            wgpuRenderPassEncoderRelease(rp);
            cur_fx_in = fx_view_b;
        }

        const uint32_t fgx = (fw + 7) / 8;
        const uint32_t fgy = (fh + 7) / 8;

        for (size_t fi = 0; fi < n_fx; ++fi) {
            const auto& pass_item = fx.passes[fi];
            if (pass_item.is_package()) {
                if (!pass_item.pkg_pipeline || !pass_item.pkg_bgl) continue;

                WGPUBindGroupEntry pe[3] = {
                    WGPU_BIND_GROUP_ENTRY_INIT,
                    WGPU_BIND_GROUP_ENTRY_INIT,
                    WGPU_BIND_GROUP_ENTRY_INIT
                };
                pe[0].binding = 0; pe[0].textureView = cur_fx_in;
                pe[1].binding = 1; pe[1].sampler = lut_sampler;
                pe[2].binding = 2; pe[2].buffer = fxbuf;
                pe[2].offset = static_cast<uint64_t>(fi) * kUniformSlotStride;
                pe[2].size = sizeof(FxPkgUniforms);

                WGPUBindGroupDescriptor pbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                pbgd.layout = pass_item.pkg_bgl;
                pbgd.entryCount = 3;
                pbgd.entries = pe;
                WGPUBindGroup pbg = wgpuDeviceCreateBindGroup(device, &pbgd);
                temp_bgs.push_back(pbg);

                WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                ca.view = cur_fx_out;
                ca.loadOp = WGPULoadOp_Clear;
                ca.storeOp = WGPUStoreOp_Store;
                ca.clearValue = {0.0, 0.0, 0.0, 0.0};

                WGPURenderPassDescriptor rpd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                rpd.colorAttachmentCount = 1;
                rpd.colorAttachments = &ca;
                WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rpd);
                wgpuRenderPassEncoderSetPipeline(rp, pass_item.pkg_pipeline);
                wgpuRenderPassEncoderSetBindGroup(rp, 0, pbg, 0, nullptr);
                wgpuRenderPassEncoderDraw(rp, 3, 1, 0, 0);
                wgpuRenderPassEncoderEnd(rp);
                wgpuRenderPassEncoderRelease(rp);
            } else {
                if (!fx_post_pipeline || !fx_post_bgl) continue;

                WGPUBindGroupEntry fe[4] = {
                    WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
                    WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT
                };
                fe[0].binding = 0; fe[0].textureView = cur_fx_in;
                fe[1].binding = 1; fe[1].sampler = lut_sampler;
                fe[2].binding = 2; fe[2].textureView = cur_fx_out;
                fe[3].binding = 3; fe[3].buffer = fxbuf;
                fe[3].offset = static_cast<uint64_t>(fi) * kUniformSlotStride;
                fe[3].size = sizeof(FxPostUniforms);

                WGPUBindGroupDescriptor fbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                fbgd.layout = fx_post_bgl;
                fbgd.entryCount = 4;
                fbgd.entries = fe;
                WGPUBindGroup fbg = wgpuDeviceCreateBindGroup(device, &fbgd);
                temp_bgs.push_back(fbg);

                WGPUComputePassDescriptor fpd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
                WGPUComputePassEncoder fp = wgpuCommandEncoderBeginComputePass(enc, &fpd);
                wgpuComputePassEncoderSetPipeline(fp, fx_post_pipeline);
                wgpuComputePassEncoderSetBindGroup(fp, 0, fbg, 0, nullptr);
                wgpuComputePassEncoderDispatchWorkgroups(fp, fgx, fgy, 1);
                wgpuComputePassEncoderEnd(fp);
                wgpuComputePassEncoderRelease(fp);
            }

            cur_fx_in = cur_fx_out;
            cur_fx_out = (cur_fx_out == fx_view_a) ? fx_view_b : fx_view_a;
        }
        return cur_fx_in;
    }
};

WgpuCompositor::WgpuCompositor() : impl_(std::make_unique<Impl>()) {}
WgpuCompositor::~WgpuCompositor() = default;

bool WgpuCompositor::is_ready() const {
    return impl_->summary.available && impl_->device != nullptr && impl_->grade_pipeline != nullptr && impl_->composite_pipeline != nullptr;
}

bool WgpuCompositor::is_hdr16f_ready() const {
    return is_ready() && (impl_->hdr16f_ready.load(std::memory_order_acquire) ||
                          (!impl_->hdr16f_attempted.load(std::memory_order_acquire) && impl_->has_hdr16f_shaders));
}

bool WgpuCompositor::is_separable_shadow_ready() const {
    return is_ready() && (impl_->shadow_blur_ready.load(std::memory_order_acquire) ||
                          (!impl_->shadow_blur_attempted.load(std::memory_order_acquire) && impl_->has_shadow_blur_shader));
}

bool WgpuCompositor::is_fx_post_ready() const {
    return is_ready() && impl_->fx_post_ready.load(std::memory_order_acquire);
}

bool WgpuCompositor::is_fsr1_ready() const {
    return is_ready() && impl_->fsr1_ready.load(std::memory_order_acquire);
}

bool WgpuCompositor::is_nv12_export_ready() {
    if (!is_ready()) return false;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    return impl_->nv12_export.ensure_pipeline(impl_->device, impl_->queue, impl_->shader_dir);
}

bool WgpuCompositor::warmup_pipelines() {
    if (!is_ready()) return false;
    if (impl_->warmup_done.load(std::memory_order_acquire)) return true;

    impl_->ensure_hdr16f_pipelines();
    impl_->ensure_shadow_blur_pipeline();
    impl_->ensure_fsr1_pipeline();
    impl_->ensure_fx_post_pipeline();

    {
        std::lock_guard<std::mutex> lk(impl_->gpu_mu);
        impl_->ensure_layer_ubuf(16u);
        impl_->ensure_mask_ubuf(16u);
        impl_->ensure_fsr_ubuf();
        (void)impl_->get_or_bake_lut32_view(ColorGrade{}, std::nullopt, std::nullopt, SourceColorSpace::Standard);
    }

    impl_->warmup_done.store(true, std::memory_order_release);
    return true;
}

void WgpuCompositor::warmup_pipelines_async() {
    if (!is_ready() || impl_->warmup_done.load(std::memory_order_acquire)) return;
    std::lock_guard<std::mutex> lk(impl_->warmup_thread_mu);
    if (impl_->warmup_done.load(std::memory_order_acquire) || impl_->warmup_thread.joinable()) return;
    impl_->warmup_thread = std::thread([this]() {
        (void)this->warmup_pipelines();
    });
}

const GpuAdapterSummary& WgpuCompositor::summary() const {
    return impl_->summary;
}

StagingRingStats WgpuCompositor::staging_ring_stats() const {
    StagingRingStats st;
    if (!impl_) return st;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    st.allocations = impl_->staging_allocations;
    st.reuses = impl_->staging_reuses;
    st.slot_bytes = std::max(impl_->staging_ring[0].size, impl_->staging_ring[1].size);
    st.ring_slots = static_cast<uint32_t>(impl_->staging_ring.size());
    return st;
}

uint64_t WgpuCompositor::src_tex_cache_hits() const {
    if (!impl_) return 0;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    return impl_->src_tex_cache_hits;
}

uint64_t WgpuCompositor::src_tex_uploads() const {
    if (!impl_) return 0;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    return impl_->src_tex_uploads;
}

SharedTextureCapability WgpuCompositor::probe_shared_texture_support() const {
    return probe_gpu_shared_texture_support(impl_ ? impl_->summary : GpuAdapterSummary{});
}

GpuAdapterSummary WgpuCompositor::initialize(const std::string& shader_dir) {
    impl_->summary = {};

    if (!impl_->instance) {
        WGPUInstanceDescriptor inst_desc = WGPU_INSTANCE_DESCRIPTOR_INIT;
        impl_->instance = wgpuCreateInstance(&inst_desc);
        if (!impl_->instance) {
            impl_->summary.error = "wgpuCreateInstance failed";
            return impl_->summary;
        }
    }

    if (!impl_->adapter) {
        struct AdapterResult { WGPUAdapter adapter = nullptr; std::string error; } adapter_res;
        WGPURequestAdapterOptions adapter_opts = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
        adapter_opts.powerPreference = WGPUPowerPreference_HighPerformance;
        WGPURequestAdapterCallbackInfo adapter_cb = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;
        adapter_cb.mode = WGPUCallbackMode_AllowSpontaneous;
        adapter_cb.userdata1 = &adapter_res;
        adapter_cb.callback = [](WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView msg, void* ud1, void*) {
            auto* r = static_cast<AdapterResult*>(ud1);
            if (status == WGPURequestAdapterStatus_Success && adapter) r->adapter = adapter;
            else r->error = from_wgpu_str(msg);
        };

        wgpuInstanceRequestAdapter(impl_->instance, &adapter_opts, adapter_cb);
        if (!adapter_res.adapter) {
            impl_->summary.error = adapter_res.error.empty() ? "No compatible WebGPU adapter found" : adapter_res.error;
            return impl_->summary;
        }
        impl_->adapter = adapter_res.adapter;
    }

    WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
    if (wgpuAdapterGetInfo(impl_->adapter, &info) == WGPUStatus_Success) {
        impl_->summary.device_name = from_wgpu_str(info.device);
        impl_->summary.backend_name = backend_to_string(info.backendType);
        wgpuAdapterInfoFreeMembers(info);
    }

    if (!impl_->device) {
        struct DeviceResult { WGPUDevice device = nullptr; std::string error; } dev_res;
        WGPUDeviceDescriptor dev_desc = WGPU_DEVICE_DESCRIPTOR_INIT;
        dev_desc.label = to_wgpu_str("DirectCut GPU Device");
        dev_desc.uncapturedErrorCallbackInfo = WGPU_UNCAPTURED_ERROR_CALLBACK_INFO_INIT;
        dev_desc.uncapturedErrorCallbackInfo.callback = [](WGPUDevice const*, WGPUErrorType, WGPUStringView, void*, void*) {
            // Safe non-panicking handler for any uncaptured WebGPU errors.
        };
        WGPURequestDeviceCallbackInfo dev_cb = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;
        dev_cb.mode = WGPUCallbackMode_AllowSpontaneous;
        dev_cb.userdata1 = &dev_res;
        dev_cb.callback = [](WGPURequestDeviceStatus status, WGPUDevice device, WGPUStringView msg, void* ud1, void*) {
            auto* r = static_cast<DeviceResult*>(ud1);
            if (status == WGPURequestDeviceStatus_Success && device) r->device = device;
            else r->error = from_wgpu_str(msg);
        };

        wgpuAdapterRequestDevice(impl_->adapter, &dev_desc, dev_cb);
        if (!dev_res.device) {
            impl_->summary.error = dev_res.error.empty() ? "Device request failed" : dev_res.error;
            return impl_->summary;
        }
        impl_->device = dev_res.device;
    }
    if (!impl_->queue) {
        impl_->queue = wgpuDeviceGetQueue(impl_->device);
    }

    try {
        const fs::path base = utf8_to_path(shader_dir);
        impl_->shader_dir = base;
        if (!impl_->grade_pipeline) {
            impl_->grade_pipeline = compile_compute_wgsl(impl_->device, base / "grade_lut.wgsl", "grade_lut.wgsl");
        }
        if (!impl_->composite_pipeline) {
            impl_->composite_pipeline = compile_compute_wgsl(impl_->device, base / "composite_layer.wgsl", "composite_layer.wgsl");
        }
        // Defer optional heavy WGSL pipelines (HDR16F, shadow blur, FSR1, FX post) until first actual use
        // so cold startup only compiles the 2 essential compute shaders.
        impl_->has_hdr16f_shaders = fs::exists(base / "composite_layer_hdr16f.wgsl") && fs::exists(base / "hdr16f_resolve.wgsl");
        impl_->has_shadow_blur_shader = fs::exists(base / "shadow_blur.wgsl");
        impl_->has_fsr1_shader = fs::exists(base / "fsr1_upscale.wgsl");
        impl_->has_fx_post_shader = fs::exists(base / "fx_post.wgsl");
    } catch (const std::exception& ex) {
        impl_->summary.error = ex.what();
        return impl_->summary;
    }

    if (!impl_->grade_pipeline || !impl_->composite_pipeline) {
        impl_->summary.error = "Failed to compile WGSL compute pipelines";
        return impl_->summary;
    }
    if (!impl_->grade_bgl) {
        impl_->grade_bgl = wgpuComputePipelineGetBindGroupLayout(impl_->grade_pipeline, 0);
    }
    if (!impl_->composite_bgl) {
        impl_->composite_bgl = wgpuComputePipelineGetBindGroupLayout(impl_->composite_pipeline, 0);
    }

    if (!impl_->lut_sampler) {
        WGPUSamplerDescriptor samp_desc = WGPU_SAMPLER_DESCRIPTOR_INIT;
        samp_desc.addressModeU = WGPUAddressMode_ClampToEdge;
        samp_desc.addressModeV = WGPUAddressMode_ClampToEdge;
        samp_desc.addressModeW = WGPUAddressMode_ClampToEdge;
        samp_desc.magFilter = WGPUFilterMode_Linear;
        samp_desc.minFilter = WGPUFilterMode_Linear;
        samp_desc.mipmapFilter = WGPUMipmapFilterMode_Nearest;
        samp_desc.maxAnisotropy = 1;
        impl_->lut_sampler = wgpuDeviceCreateSampler(impl_->device, &samp_desc);
    }

    // 1x1 dummy 2D texture for solid layers and 1x1x1 dummy 3D texture for lut_bypass layers.
    if (!impl_->dummy_1x1_tex) {
        WGPUTextureDescriptor d1 = WGPU_TEXTURE_DESCRIPTOR_INIT;
        d1.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        d1.dimension = WGPUTextureDimension_2D;
        d1.size = {1, 1, 1};
        d1.format = WGPUTextureFormat_RGBA8Unorm;
        d1.mipLevelCount = 1;
        d1.sampleCount = 1;
        impl_->dummy_1x1_tex = wgpuDeviceCreateTexture(impl_->device, &d1);
        impl_->dummy_1x1_view = wgpuTextureCreateView(impl_->dummy_1x1_tex, nullptr);
        const uint8_t white[4] = {255, 255, 255, 255};
        WGPUTexelCopyTextureInfo c1 = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        c1.texture = impl_->dummy_1x1_tex;
        WGPUTexelCopyBufferLayout l1 = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
        l1.bytesPerRow = 4; l1.rowsPerImage = 1;
        WGPUExtent3D e1 = {1, 1, 1};
        wgpuQueueWriteTexture(impl_->queue, &c1, white, 4, &l1, &e1);

        WGPUTextureDescriptor d3 = d1;
        d3.dimension = WGPUTextureDimension_3D;
        impl_->dummy_lut_tex = wgpuDeviceCreateTexture(impl_->device, &d3);
        impl_->dummy_lut_view = wgpuTextureCreateView(impl_->dummy_lut_tex, nullptr);
        WGPUTexelCopyTextureInfo c3 = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        c3.texture = impl_->dummy_lut_tex;
        wgpuQueueWriteTexture(impl_->queue, &c3, white, 4, &l1, &e1);
    }

    impl_->summary.available = (impl_->lut_sampler != nullptr);
    return impl_->summary;
}

std::vector<uint8_t> WgpuCompositor::apply_grade_lut32(
    const std::vector<uint8_t>& rgba8_in,
    uint32_t width,
    uint32_t height,
    const ColorGrade& grade
) {
    if (!is_ready()) throw std::runtime_error("WgpuCompositor is not initialized");
    if (rgba8_in.size() != static_cast<size_t>(width) * height * 4) {
        throw std::invalid_argument("rgba8_in buffer size does not match width * height * 4");
    }

    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    impl_->reset_src_tex_pool();
    bool dummy_hit = false;
    auto& pooled_src = impl_->acquire_src_tex(width, height, 0, dummy_hit);
    WGPUTexture src_tex = pooled_src.tex;
    WGPUTextureView src_view = pooled_src.view;

    WGPUTexelCopyTextureInfo src_copy = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    src_copy.texture = src_tex;
    WGPUTexelCopyBufferLayout src_layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    src_layout.bytesPerRow = width * 4;
    src_layout.rowsPerImage = height;
    WGPUExtent3D img_extent = {width, height, 1};
    wgpuQueueWriteTexture(impl_->queue, &src_copy, rgba8_in.data(), rgba8_in.size(), &src_layout, &img_extent);

    WGPUTextureView lut_view = impl_->get_or_bake_lut32_view(grade, std::nullopt, std::nullopt, SourceColorSpace::Standard);

    impl_->ensure_ping_pong(width, height);
    WGPUTexture dst_tex = impl_->pp_tex_a;
    WGPUTextureView dst_view = impl_->pp_view_a;

    WGPUBindGroupEntry entries[4] = {
        WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT
    };
    entries[0].binding = 0; entries[0].textureView = src_view;
    entries[1].binding = 1; entries[1].textureView = lut_view;
    entries[2].binding = 2; entries[2].sampler = impl_->lut_sampler;
    entries[3].binding = 3; entries[3].textureView = dst_view;

    WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bg_desc.layout = impl_->grade_bgl;
    bg_desc.entryCount = 4;
    bg_desc.entries = entries;
    WGPUBindGroup bind_group = wgpuDeviceCreateBindGroup(impl_->device, &bg_desc);

    const uint32_t padded_bpr = align_up(width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
    WGPUBuffer readback_buf = impl_->ensure_readback_buffer(readback_size);

    WGPUCommandEncoderDescriptor enc_desc = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(impl_->device, &enc_desc);
    WGPUComputePassDescriptor pass_desc = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
    WGPUComputePassEncoder pass = wgpuCommandEncoderBeginComputePass(encoder, &pass_desc);
    wgpuComputePassEncoderSetPipeline(pass, impl_->grade_pipeline);
    wgpuComputePassEncoderSetBindGroup(pass, 0, bind_group, 0, nullptr);
    wgpuComputePassEncoderDispatchWorkgroups(pass, (width + 7) / 8, (height + 7) / 8, 1);
    wgpuComputePassEncoderEnd(pass);
    wgpuComputePassEncoderRelease(pass);

    WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_src.texture = dst_tex;
    WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    copy_dst.buffer = readback_buf;
    copy_dst.layout.bytesPerRow = padded_bpr;
    copy_dst.layout.rowsPerImage = height;
    wgpuCommandEncoderCopyTextureToBuffer(encoder, &copy_src, &copy_dst, &img_extent);

    WGPUCommandBufferDescriptor cmd_desc = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(encoder, &cmd_desc);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(encoder);

    auto out = impl_->map_readback_rgba8(readback_buf, width, height, padded_bpr);

    wgpuBindGroupRelease(bind_group);
    return out;
}

void WgpuCompositor::purge_transient_pools() {
    if (!impl_) return;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    for (auto& s : impl_->src_tex_pool) {
        if (s.view) wgpuTextureViewRelease(s.view);
        if (s.tex) wgpuTextureRelease(s.tex);
    }
    impl_->src_tex_pool.clear();
    if (impl_->fsr_layer_out_view) { wgpuTextureViewRelease(impl_->fsr_layer_out_view); impl_->fsr_layer_out_view = nullptr; }
    if (impl_->fsr_layer_mid_view) { wgpuTextureViewRelease(impl_->fsr_layer_mid_view); impl_->fsr_layer_mid_view = nullptr; }
    if (impl_->fsr_layer_out) { wgpuTextureRelease(impl_->fsr_layer_out); impl_->fsr_layer_out = nullptr; }
    if (impl_->fsr_layer_mid) { wgpuTextureRelease(impl_->fsr_layer_mid); impl_->fsr_layer_mid = nullptr; }
    impl_->fsr_layer_w = 0; impl_->fsr_layer_h = 0;
    if (impl_->fx_view_b) { wgpuTextureViewRelease(impl_->fx_view_b); impl_->fx_view_b = nullptr; }
    if (impl_->fx_view_a) { wgpuTextureViewRelease(impl_->fx_view_a); impl_->fx_view_a = nullptr; }
    if (impl_->fx_tex_b)  { wgpuTextureRelease(impl_->fx_tex_b); impl_->fx_tex_b = nullptr; }
    if (impl_->fx_tex_a)  { wgpuTextureRelease(impl_->fx_tex_a); impl_->fx_tex_a = nullptr; }
    impl_->fx_w = 0; impl_->fx_h = 0;
    if (impl_->trans16_b_view_b) { wgpuTextureViewRelease(impl_->trans16_b_view_b); impl_->trans16_b_view_b = nullptr; }
    if (impl_->trans16_b_view_a) { wgpuTextureViewRelease(impl_->trans16_b_view_a); impl_->trans16_b_view_a = nullptr; }
    if (impl_->trans16_b_tex_b)  { wgpuTextureRelease(impl_->trans16_b_tex_b); impl_->trans16_b_tex_b = nullptr; }
    if (impl_->trans16_b_tex_a)  { wgpuTextureRelease(impl_->trans16_b_tex_a); impl_->trans16_b_tex_a = nullptr; }
    impl_->trans16_b_w = 0; impl_->trans16_b_h = 0;
    if (impl_->trans_b_view_b) { wgpuTextureViewRelease(impl_->trans_b_view_b); impl_->trans_b_view_b = nullptr; }
    if (impl_->trans_b_view_a) { wgpuTextureViewRelease(impl_->trans_b_view_a); impl_->trans_b_view_a = nullptr; }
    if (impl_->trans_b_tex_b)  { wgpuTextureRelease(impl_->trans_b_tex_b); impl_->trans_b_tex_b = nullptr; }
    if (impl_->trans_b_tex_a)  { wgpuTextureRelease(impl_->trans_b_tex_a); impl_->trans_b_tex_a = nullptr; }
    impl_->trans_b_w = 0; impl_->trans_b_h = 0;
    if (impl_->sh_view_b) { wgpuTextureViewRelease(impl_->sh_view_b); impl_->sh_view_b = nullptr; }
    if (impl_->sh_view_a) { wgpuTextureViewRelease(impl_->sh_view_a); impl_->sh_view_a = nullptr; }
    if (impl_->sh_tex_b)  { wgpuTextureRelease(impl_->sh_tex_b); impl_->sh_tex_b = nullptr; }
    if (impl_->sh_tex_a)  { wgpuTextureRelease(impl_->sh_tex_a); impl_->sh_tex_a = nullptr; }
    impl_->sh_w = 0; impl_->sh_h = 0;
    for (auto& sl : impl_->staging_ring) {
        if (sl.buf) { wgpuBufferRelease(sl.buf); sl.buf = nullptr; sl.size = 0; }
    }
    impl_->staging_cursor = 0;
    if (impl_->pp16_view_b) { wgpuTextureViewRelease(impl_->pp16_view_b); impl_->pp16_view_b = nullptr; }
    if (impl_->pp16_view_a) { wgpuTextureViewRelease(impl_->pp16_view_a); impl_->pp16_view_a = nullptr; }
    if (impl_->pp16_tex_b)  { wgpuTextureRelease(impl_->pp16_tex_b); impl_->pp16_tex_b = nullptr; }
    if (impl_->pp16_tex_a)  { wgpuTextureRelease(impl_->pp16_tex_a); impl_->pp16_tex_a = nullptr; }
    impl_->pp16_w = 0; impl_->pp16_h = 0;
    if (impl_->pp_view_b) { wgpuTextureViewRelease(impl_->pp_view_b); impl_->pp_view_b = nullptr; }
    if (impl_->pp_view_a) { wgpuTextureViewRelease(impl_->pp_view_a); impl_->pp_view_a = nullptr; }
    if (impl_->pp_tex_b)  { wgpuTextureRelease(impl_->pp_tex_b); impl_->pp_tex_b = nullptr; }
    if (impl_->pp_tex_a)  { wgpuTextureRelease(impl_->pp_tex_a); impl_->pp_tex_a = nullptr; }
    impl_->pp_w = 0; impl_->pp_h = 0;
}

bool WgpuCompositor::compose_frame_into(
    const std::vector<CompositeLayer>& layers,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    bool linear_hdr_16f
) {
    return compose_frame_dispatch(layers, out_width, out_height, dst_rgba, dst_bytes, linear_hdr_16f, nullptr, 0u);
}

bool WgpuCompositor::submit_compose_nv12_async(
    const std::vector<CompositeLayer>& layers,
    const Nv12OutputSpec& spec,
    uint32_t slot_idx,
    bool linear_hdr_16f
) {
    if (!is_ready() || spec.width < 2u || spec.height < 2u) return false;
    if (layers.empty()) {
        CompositeLayer black;
        black.is_solid = true;
        black.solid_color = RGBA::black();
        return compose_frame_dispatch({black}, spec.width, spec.height, nullptr, 0, linear_hdr_16f, &spec, slot_idx & 1u);
    }
    return compose_frame_dispatch(layers, spec.width, spec.height, nullptr, 0, linear_hdr_16f, &spec, slot_idx & 1u);
}

bool WgpuCompositor::collect_compose_nv12(uint32_t slot_idx, uint8_t* dst_nv12, size_t dst_bytes) {
    if (!is_ready()) return false;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    return impl_->nv12_export.collect(slot_idx & 1u, dst_nv12, dst_bytes);
}

void WgpuCompositor::discard_compose_nv12(uint32_t slot_idx) {
    if (!is_ready()) return;
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    impl_->nv12_export.discard_slot(slot_idx & 1u);
}

bool WgpuCompositor::compose_frame_nv12_into(
    const std::vector<CompositeLayer>& layers,
    const Nv12OutputSpec& spec,
    uint8_t* dst_nv12,
    size_t dst_bytes,
    bool linear_hdr_16f
) {
    if (!submit_compose_nv12_async(layers, spec, 0u, linear_hdr_16f)) return false;
    return collect_compose_nv12(0u, dst_nv12, dst_bytes);
}

bool WgpuCompositor::compose_frame_dispatch(
    const std::vector<CompositeLayer>& layers,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    bool linear_hdr_16f,
    const Nv12OutputSpec* nv12_spec,
    uint32_t nv12_slot
) {
    const size_t byte_count = static_cast<size_t>(out_width) * out_height * 4;
    if (byte_count == 0) return false;
    if (!nv12_spec && (!dst_rgba || dst_bytes < byte_count)) return false;
    if (nv12_spec && !is_ready()) return false;
    if (layers.empty()) {
        if (nv12_spec) return false;
        std::memset(dst_rgba, 0, byte_count);
        for (size_t i = 3; i < byte_count; i += 4) dst_rgba[i] = 255;
        return true;
    }

    auto has_clip_drop_shadow = [](const CompositeLayer& l) -> bool {
        if (l.green_screen.has_value() && l.green_screen->on && l.green_screen->view_matte.value_or(false)) {
            return false;
        }
        return l.drop_shadow.has_value() && l.drop_shadow->on && l.drop_shadow->opacity > 1e-4;
    };
    auto has_bg_fill = [](const CompositeLayer& l) -> bool {
        return l.background_fill.has_value() && l.background_fill->is_active();
    };

    // Opaque full-canvas occlusion culling (matches Editroom TimelineCompositor.compose):
    // walk top-to-bottom and stop at the highest fully opaque layer covering the whole frame.
    size_t start_idx = 0;
    const double dst_aspect = static_cast<double>(out_width) / std::max<uint32_t>(1, out_height);
    for (size_t i = layers.size(); i > 0; --i) {
        const auto& l = layers[i - 1];
        if (l.has_alpha || l.wipe_enabled || l.transition_active || !l.transition_package_id.empty() || l.opacity < 0.999 || l.blend_mode != BlendMode::Normal) continue;
        if (l.green_screen.has_value() && l.green_screen->on) continue;
        if (l.mask.has_value() && l.mask->on) continue;
        if (!l.masks.empty()) {
            bool has_active_mask = false;
            for (const auto& mk : l.masks) {
                if (mk.enabled) { has_active_mask = true; break; }
            }
            if (has_active_mask) continue;
        }
        if (std::abs(l.stabilize_dx) > 1e-4 || std::abs(l.stabilize_dy) > 1e-4 ||
            std::abs(l.stabilize_rotation_rad) > 1e-4) continue;
        if (l.flex_crop.has_value() && !l.flex_crop->is_identity()) continue;
        if (std::abs(l.rotation) > 1e-4) continue;
        if (std::abs(l.offset_x) > 1e-4 || std::abs(l.offset_y) > 1e-4) continue;
        bool has_alpha_fx = false;
        for (const auto& fx : l.fx_stack) {
            if (fx.enabled && fx.intensity > 1e-4 &&
                (fx.kind == "luma_key" || fx.kind == "fisheye" || ClipFxItem::is_package_kind(fx.kind))) {
                has_alpha_fx = true;
                break;
            }
        }
        if (has_alpha_fx) continue;
        if (has_bg_fill(l) && l.opacity >= 0.999 &&
            (l.background_fill->mode == "blur" || l.background_fill->color.a >= 0.999)) {
            start_idx = i - 1;
            break;
        }
        if (l.is_solid && l.solid_color.a >= 0.999 && l.scale * l.scale_x >= 0.999 && l.scale * l.scale_y >= 0.999) {
            start_idx = i - 1;
            break;
        }
        if (!l.is_solid && l.src_rgba && l.src_width > 0 && l.src_height > 0) {
            const double src_aspect = static_cast<double>(l.src_width) / l.src_height;
            const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
            const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
            if (fit_sx * l.scale * l.scale_x >= 0.999 && fit_sy * l.scale * l.scale_y >= 0.999) {
                start_idx = i - 1;
                break;
            }
        }
    }

    // Software fallback path when running on headless CI without a GPU adapter.
    if (!is_ready()) {
        uint8_t* canvas = dst_rgba;
        std::memset(canvas, 0, byte_count);
        for (size_t i = 3; i < byte_count; i += 4) canvas[i] = 255;
        for (size_t idx = start_idx; idx < layers.size(); ++idx) {
            const auto& l = layers[idx];
            const bool cpu_trans_pkg_fallback = l.transition_active && !l.transition_outgoing && !l.transition_package_id.empty();
            const double eff_opacity = cpu_trans_pkg_fallback
                ? std::clamp(l.opacity * std::clamp(l.transition_progress, 0.0, 1.0), 0.0, 1.0)
                : l.opacity;
            if (eff_opacity <= 1e-4) continue;
            const double src_aspect = (!l.is_solid && l.src_height > 0)
                ? static_cast<double>(l.src_width) / l.src_height
                : dst_aspect;
            const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
            const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;
            const double sx = std::max(1e-5, fit_sx * l.scale);
            const double sy = std::max(1e-5, fit_sy * l.scale);

            auto sample_layer_alpha_cpu = [&](double u, double v) -> double {
                double lu = (u - (0.5 + l.offset_x)) / sx + 0.5;
                double lv = (v - (0.5 + l.offset_y)) / sy + 0.5;
                if (l.flip_h) lu = 1.0 - lu;
                if (l.flip_v) lv = 1.0 - lv;
                if (lu < 0.0 || lu > 1.0 || lv < 0.0 || lv > 1.0) return 0.0;
                double su = lu, sv = lv;
                cpu_apply_stabilize_inv(lu, lv, dst_aspect, l, su, sv);
                if (su < 0.0 || su > 1.0 || sv < 0.0 || sv > 1.0) return 0.0;
                double r = 0, g = 0, b = 0, a = 1;
                if (l.is_solid) {
                    r = l.solid_color.r; g = l.solid_color.g; b = l.solid_color.b; a = l.solid_color.a;
                } else if (l.src_rgba) {
                    const uint32_t px = std::min(l.src_width - 1, static_cast<uint32_t>(su * l.src_width));
                    const uint32_t py = std::min(l.src_height - 1, static_cast<uint32_t>(sv * l.src_height));
                    const size_t so = (static_cast<size_t>(py) * l.src_width + px) * 4;
                    r = l.src_rgba[so] / 255.0; g = l.src_rgba[so + 1] / 255.0;
                    b = l.src_rgba[so + 2] / 255.0; a = l.src_rgba[so + 3] / 255.0;
                }
                double key_alpha = 1.0;
                if (l.green_screen.has_value() && l.green_screen->on) {
                    key_alpha = cpu_eval_chroma_key_v2({r, g, b}, *l.green_screen)[3];
                }
                const double mask_alpha = cpu_eval_mask_alpha(l, lu, lv, dst_aspect);
                return std::clamp(a * key_alpha * mask_alpha, 0.0, 1.0);
            };

            // Optional clip-level DropShadow pre-pass on CPU fallback
            if (has_clip_drop_shadow(l)) {
                const auto& ds = *l.drop_shadow;
                const double ds_ox = ds.offset_x / 1920.0;
                const double ds_oy = ds.offset_y / 1080.0;
                const double blur_y = std::clamp(ds.blur, 0.0, 200.0) / 1080.0;
                const double ds_op = std::clamp(ds.opacity, 0.0, 1.0) * eff_opacity;
                const double rx = blur_y / std::max(dst_aspect, 0.1);
                const double ry = blur_y;
                const double r_in_x = rx * 0.48, r_in_y = ry * 0.48;
                constexpr double d = 0.70710678;
                for (uint32_t y = 0; y < out_height; ++y) {
                    const double v = (y + 0.5) / out_height;
                    for (uint32_t x = 0; x < out_width; ++x) {
                        const double u = (x + 0.5) / out_width;
                        if (l.wipe_enabled && u > l.wipe_progress) continue;
                        const double cu = u - ds_ox;
                        const double cv = v - ds_oy;
                        double acc = 0.0;
                        if (blur_y < 0.0005) {
                            acc = sample_layer_alpha_cpu(cu, cv);
                        } else {
                            acc += sample_layer_alpha_cpu(cu, cv) * 0.20;
                            acc += sample_layer_alpha_cpu(cu + r_in_x, cv) * 0.10;
                            acc += sample_layer_alpha_cpu(cu - r_in_x, cv) * 0.10;
                            acc += sample_layer_alpha_cpu(cu, cv + r_in_y) * 0.10;
                            acc += sample_layer_alpha_cpu(cu, cv - r_in_y) * 0.10;
                            acc += sample_layer_alpha_cpu(cu + rx, cv) * 0.05;
                            acc += sample_layer_alpha_cpu(cu - rx, cv) * 0.05;
                            acc += sample_layer_alpha_cpu(cu, cv + ry) * 0.05;
                            acc += sample_layer_alpha_cpu(cu, cv - ry) * 0.05;
                            acc += sample_layer_alpha_cpu(cu + rx * d, cv + ry * d) * 0.05;
                            acc += sample_layer_alpha_cpu(cu - rx * d, cv + ry * d) * 0.05;
                            acc += sample_layer_alpha_cpu(cu + rx * d, cv - ry * d) * 0.05;
                            acc += sample_layer_alpha_cpu(cu - rx * d, cv - ry * d) * 0.05;
                        }
                        const double sh_a = std::clamp(acc * ds_op, 0.0, 1.0);
                        if (sh_a <= 1e-5) continue;
                        const size_t co = (static_cast<size_t>(y) * out_width + x) * 4;
                        canvas[co]     = static_cast<uint8_t>(std::lround((ds.color.r * sh_a + (canvas[co] / 255.0) * (1.0 - sh_a)) * 255.0));
                        canvas[co + 1] = static_cast<uint8_t>(std::lround((ds.color.g * sh_a + (canvas[co + 1] / 255.0) * (1.0 - sh_a)) * 255.0));
                        canvas[co + 2] = static_cast<uint8_t>(std::lround((ds.color.b * sh_a + (canvas[co + 2] / 255.0) * (1.0 - sh_a)) * 255.0));
                    }
                }
            }

            const bool is_view_matte_cpu = l.green_screen.has_value() && l.green_screen->on &&
                                           l.green_screen->view_matte.value_or(false);
            for (uint32_t y = 0; y < out_height; ++y) {
                const double v = (y + 0.5) / out_height;
                double lv = (v - (0.5 + l.offset_y)) / sy + 0.5;
                if (l.flip_v) lv = 1.0 - lv;
                if (lv < 0.0 || lv > 1.0) continue;
                for (uint32_t x = 0; x < out_width; ++x) {
                    const double u = (x + 0.5) / out_width;
                    if (l.wipe_enabled && u > l.wipe_progress) continue;
                    double lu = (u - (0.5 + l.offset_x)) / sx + 0.5;
                    if (l.flip_h) lu = 1.0 - lu;
                    if (lu < 0.0 || lu > 1.0) continue;

                    double su = lu, sv = lv;
                    cpu_apply_stabilize_inv(lu, lv, dst_aspect, l, su, sv);
                    if (su < 0.0 || su > 1.0 || sv < 0.0 || sv > 1.0) continue;

                    double r = 0, g = 0, b = 0, a = 1;
                    if (l.is_solid) {
                        r = l.solid_color.r; g = l.solid_color.g; b = l.solid_color.b; a = l.solid_color.a;
                    } else if (l.src_rgba) {
                        const uint32_t px = std::min(l.src_width - 1, static_cast<uint32_t>(su * l.src_width));
                        const uint32_t py = std::min(l.src_height - 1, static_cast<uint32_t>(sv * l.src_height));
                        const size_t so = (static_cast<size_t>(py) * l.src_width + px) * 4;
                        r = l.src_rgba[so] / 255.0;
                        g = l.src_rgba[so + 1] / 255.0;
                        b = l.src_rgba[so + 2] / 255.0;
                        a = l.src_rgba[so + 3] / 255.0;
                    }
                    double key_alpha = 1.0;
                    double matte_val = 1.0;
                    if (l.green_screen.has_value() && l.green_screen->on) {
                        const auto keyed = cpu_eval_chroma_key_v2({r, g, b}, *l.green_screen);
                        r = keyed[0]; g = keyed[1]; b = keyed[2];
                        key_alpha = keyed[3];
                        matte_val = keyed[4];
                    }
                    const double mask_alpha = cpu_eval_mask_alpha(l, lu, lv, dst_aspect);
                    if (is_view_matte_cpu) {
                        const double alpha = std::clamp(a * mask_alpha * eff_opacity, 0.0, 1.0);
                        const size_t co = (static_cast<size_t>(y) * out_width + x) * 4;
                        canvas[co]     = static_cast<uint8_t>(std::lround((matte_val * alpha + (canvas[co] / 255.0) * (1.0 - alpha)) * 255.0));
                        canvas[co + 1] = static_cast<uint8_t>(std::lround((matte_val * alpha + (canvas[co + 1] / 255.0) * (1.0 - alpha)) * 255.0));
                        canvas[co + 2] = static_cast<uint8_t>(std::lround((matte_val * alpha + (canvas[co + 2] / 255.0) * (1.0 - alpha)) * 255.0));
                        canvas[co + 3] = 255;
                        continue;
                    }
                    RGB3 base_rgb = (l.source_color != SourceColorSpace::Standard)
                        ? convert_source_to_rec709(l.source_color, {r, g, b})
                        : RGB3{r, g, b};
                    RGB3 graded = evaluate_color_grade_rgb(l.grade, base_rgb);
                    if (l.hue_saturation.has_value() && l.hue_saturation->on) {
                        graded = apply_hue_saturation(graded, *l.hue_saturation);
                    }
                    if (l.levels.has_value() && l.levels->on) {
                        graded = apply_levels(graded, *l.levels);
                    }
                    const double alpha = std::clamp(a * key_alpha * mask_alpha * eff_opacity, 0.0, 1.0);
                    const size_t co = (static_cast<size_t>(y) * out_width + x) * 4;
                    auto blend_ch = [&](double b, double s) -> double {
                        b = std::clamp(b, 0.0, 1.0);
                        s = std::clamp(s, 0.0, 1.0);
                        switch (l.blend_mode) {
                            case BlendMode::Multiply:  return b * s;
                            case BlendMode::Screen:    return 1.0 - (1.0 - b) * (1.0 - s);
                            case BlendMode::Add:       return std::min(1.0, b + s);
                            case BlendMode::Lighten:   return std::max(b, s);
                            case BlendMode::Darken:    return std::min(b, s);
                            case BlendMode::Overlay:   return (b <= 0.5) ? (2.0 * b * s) : (1.0 - 2.0 * (1.0 - b) * (1.0 - s));
                            case BlendMode::SoftLight: {
                                if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
                                const double d = (b <= 0.25) ? (((16.0 * b - 12.0) * b + 4.0) * b) : std::sqrt(std::max(b, 0.0));
                                return b + (2.0 * s - 1.0) * (d - b);
                            }
                            case BlendMode::Normal:
                            default:                   return s;
                        }
                    };
                    const double br = blend_ch(canvas[co] / 255.0, graded[0]);
                    const double bg = blend_ch(canvas[co + 1] / 255.0, graded[1]);
                    const double bb = blend_ch(canvas[co + 2] / 255.0, graded[2]);
                    canvas[co]     = static_cast<uint8_t>(std::lround((br * alpha + (canvas[co] / 255.0) * (1.0 - alpha)) * 255.0));
                    canvas[co + 1] = static_cast<uint8_t>(std::lround((bg * alpha + (canvas[co + 1] / 255.0) * (1.0 - alpha)) * 255.0));
                    canvas[co + 2] = static_cast<uint8_t>(std::lround((bb * alpha + (canvas[co + 2] / 255.0) * (1.0 - alpha)) * 255.0));
                    canvas[co + 3] = 255;
                }
            }
        }
        return true;
    }

    // Collect visible layers after occlusion culling so we can batch-upload uniforms in a single write.
    std::vector<size_t> draw_indices;
    draw_indices.reserve(layers.size() - start_idx);
    uint32_t total_passes = 0;
    bool has_non_std_source = false;
    for (size_t idx = start_idx; idx < layers.size(); ++idx) {
        if (layers[idx].opacity > 1e-4) {
            draw_indices.push_back(idx);
            ++total_passes;
            if (has_bg_fill(layers[idx])) ++total_passes;
            if (has_clip_drop_shadow(layers[idx])) ++total_passes;
            if (layers[idx].source_color != SourceColorSpace::Standard) has_non_std_source = true;
        }
    }
    if (draw_indices.empty()) {
        if (nv12_spec) {
            CompositeLayer black; black.is_solid = true; black.solid_color = RGBA::black();
            return compose_frame_dispatch({black}, out_width, out_height, nullptr, 0, linear_hdr_16f, nv12_spec, nv12_slot);
        }
        std::memset(dst_rgba, 0, byte_count);
        for (size_t i = 3; i < byte_count; i += 4) dst_rgba[i] = 255;
        return true;
    }

    const bool use_hdr16f = is_ready() && (linear_hdr_16f || has_non_std_source) && impl_->ensure_hdr16f_pipelines();

    // Persistent GPU Ping-Pong textures (RGBA8Unorm fast SDR or RGBA16Float linear HDR),
    // pooled source textures, optional per-layer FSR1 & 1/4-res two-pass separable shadow blur.
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    impl_->ensure_ping_pong(out_width, out_height);
    if (use_hdr16f) impl_->ensure_ping_pong_16f(out_width, out_height);
    impl_->reset_src_tex_pool();

    WGPUBuffer layer_ubuf = impl_->ensure_layer_ubuf(total_passes);
    impl_->uniform_staging.resize(static_cast<size_t>(total_passes) * kUniformSlotStride);
    WGPUBuffer mask_ubuf = impl_->ensure_mask_ubuf(total_passes);
    impl_->mask_staging.assign(static_cast<size_t>(total_passes) * kMaskStackSlotStride, 0);

    struct ShadowPrep {
        bool active = false;
        WGPUTextureView src_view = nullptr;
        ShadowBlurUniforms u0{};
        ShadowBlurUniforms u1{};
        ShadowBlurUniforms u2{};
    };
    struct FsrLayerPrep {
        bool active = false;
        WGPUTextureView src_view = nullptr;
        uint32_t in_w = 0, in_h = 0, dst_w = 0, dst_h = 0;
    };
    struct PreparedLayer {
        WGPUTextureView src_view = nullptr;
        WGPUTextureView lut_view = nullptr;
        uint32_t slot = 0;
        ShadowPrep shadow;
        FsrLayerPrep fsr;
        FxChainState fx;
        bool render_into_trans_b = false;
        bool trans_b_first_pass = false;
        TransitionPkgPrep trans_pkg;
    };
    std::vector<PreparedLayer> prepared;
    prepared.reserve(total_passes);
    std::vector<gpu_nv12::PendingNv12Decode> pending_nv12;
    uint32_t pass_slot = 0;
    bool main_pass_emitted = false;
    bool any_trans_pkg_active = false;
    for (size_t di = 0; di < draw_indices.size(); ++di) {
        const auto& l = layers[draw_indices[di]];

        // Resolve optional declarative dual-texture WGSL transition package (safe Dissolve fallback on broken WGSL).
        const bool wants_trans_pkg = l.transition_active && !l.transition_outgoing && !l.transition_package_id.empty();
        TransitionPkgPrep trans_pkg_prep{};
        bool trans_pkg_fallback_dissolve = false;
        if (wants_trans_pkg) {
            const auto pkg = FxPackageRegistry::instance().find_package(l.transition_package_id);
            if (pkg.has_value() && pkg->valid && pkg->kind == "transition") {
                const WGPUTextureFormat target_fmt = use_hdr16f
                    ? WGPUTextureFormat_RGBA16Float
                    : WGPUTextureFormat_RGBA8Unorm;
                const auto& compiled = impl_->get_or_compile_transition_package_pipeline(*pkg, target_fmt);
                if (!compiled.failed && compiled.pipeline && compiled.bgl) {
                    trans_pkg_prep.pipeline = compiled.pipeline;
                    trans_pkg_prep.bgl = compiled.bgl;
                    trans_pkg_prep.uniforms = build_transition_pkg_uniforms(
                        *pkg,
                        l.transition_package_params,
                        out_width,
                        out_height,
                        l.transition_progress,
                        l.time_sec
                    );
                    any_trans_pkg_active = true;
                } else {
                    trans_pkg_fallback_dissolve = true;
                }
            } else {
                trans_pkg_fallback_dissolve = true;
            }
        }

        WGPUTextureView src_view = impl_->dummy_1x1_view;
        const bool has_src_pix = (l.src_rgba != nullptr) || (l.src_nv12_y != nullptr && l.src_nv12_uv != nullptr);
        if (!l.is_solid && has_src_pix && l.src_width > 0 && l.src_height > 0) {
            bool tex_hit = false;
            auto& pooled = impl_->acquire_src_tex(l.src_width, l.src_height, l.src_cache_key, tex_hit);
            src_view = pooled.view;
            if (tex_hit) {
                ++impl_->src_tex_cache_hits;
            } else if (l.src_nv12_y && l.src_nv12_uv &&
                       impl_->nv12_export.stage_nv12_upload(impl_->device, impl_->queue, impl_->shader_dir, l, pooled.view, pending_nv12)) {
                ++impl_->src_tex_uploads;
            } else if (l.src_rgba) {
                WGPUTexelCopyTextureInfo sc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT; sc.texture = pooled.tex;
                WGPUTexelCopyBufferLayout sl = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT; sl.bytesPerRow = l.src_width * 4; sl.rowsPerImage = l.src_height;
                WGPUExtent3D se = {l.src_width, l.src_height, 1};
                wgpuQueueWriteTexture(impl_->queue, &sc, l.src_rgba, static_cast<size_t>(l.src_width) * l.src_height * 4, &sl, &se);
                ++impl_->src_tex_uploads;
            }
        }

        const bool bypass_lut = is_identity_grade_stack(l.grade, l.hue_saturation, l.levels, l.source_color);
        WGPUTextureView lut_view = impl_->dummy_lut_view;
        if (!bypass_lut) {
            lut_view = use_hdr16f
                ? impl_->get_or_bake_lut64_hdr16f_view(l.grade, l.hue_saturation, l.levels, l.source_color)
                : impl_->get_or_bake_lut32_view(l.grade, l.hue_saturation, l.levels, l.source_color);
        }

        // Aspect-fit scaling combined with ClipTransform.
        const double src_aspect = (!l.is_solid && l.src_height > 0)
            ? static_cast<double>(l.src_width) / l.src_height
            : dst_aspect;
        const double fit_sx = (src_aspect >= dst_aspect) ? 1.0 : (src_aspect / dst_aspect);
        const double fit_sy = (src_aspect >= dst_aspect) ? (dst_aspect / src_aspect) : 1.0;

        // Per-layer GPU FSR1 trigger: ONLY when effective drawn size strictly exceeds source resolution
        // (>1.05x true upscaling), preserving exact source aspect ratio and NEVER downsampling 4K/vertical sources.
        FsrLayerPrep fsr_prep{};
        if (l.enable_fsr1 && !l.is_solid && has_src_pix && l.src_width >= 16 && l.src_height >= 16 && impl_->ensure_fsr1_pipeline()) {
            const double drawn_w = static_cast<double>(out_width) * fit_sx * l.scale, drawn_h = static_cast<double>(out_height) * fit_sy * l.scale;
            if (drawn_w > static_cast<double>(l.src_width) * 1.05 && drawn_h > static_cast<double>(l.src_height) * 1.05) {
                const double up_ratio = std::clamp(std::max(drawn_w / l.src_width, drawn_h / l.src_height), 1.05, 4.0);
                uint32_t dst_w = std::max(l.src_width, static_cast<uint32_t>(std::lround(l.src_width * up_ratio)));
                uint32_t dst_h = std::max(l.src_height, static_cast<uint32_t>(std::lround(l.src_height * up_ratio)));
                const uint32_t max_fsr_dim = std::max<uint32_t>(3840u, std::max(out_width, out_height));
                if (dst_w > max_fsr_dim || dst_h > max_fsr_dim) {
                    const double clamp_s = static_cast<double>(max_fsr_dim) / static_cast<double>(std::max(dst_w, dst_h));
                    dst_w = std::max(l.src_width, static_cast<uint32_t>(std::lround(dst_w * clamp_s)));
                    dst_h = std::max(l.src_height, static_cast<uint32_t>(std::lround(dst_h * clamp_s)));
                }
                dst_w = std::max<uint32_t>(2u, (dst_w / 2u) * 2u); dst_h = std::max<uint32_t>(2u, (dst_h / 2u) * 2u);
                if (dst_w > l.src_width && dst_h > l.src_height) {
                    fsr_prep = {true, src_view, l.src_width, l.src_height, dst_w, dst_h};
                }
            }
        }

        // Prepare per-clip WGSL FX Stack (built-in 44 compute FX + declarative WGSL FX packages; zero overhead when empty!)
        const uint32_t fx_target_w = fsr_prep.active ? fsr_prep.dst_w : ((!l.is_solid && l.src_width > 0) ? l.src_width : out_width);
        const uint32_t fx_target_h = fsr_prep.active ? fsr_prep.dst_h : ((!l.is_solid && l.src_height > 0) ? l.src_height : out_height);
        FxChainState fx_prep = impl_->prepare_layer_fx_chain(l, fx_target_w, fx_target_h);

        LayerUniforms u{};
        const uint32_t flip_flags = (l.flip_h ? 32u : 0u) | (l.flip_v ? 64u : 0u);
        u.blend_mode = static_cast<uint32_t>(l.blend_mode);
        u.scale_x = static_cast<float>(fit_sx * l.scale * l.scale_x);
        u.scale_y = static_cast<float>(fit_sy * l.scale * l.scale_y);
        u.offset_x = static_cast<float>(l.offset_x);
        u.offset_y = static_cast<float>(l.offset_y);
        const double clamped_trans_prog = std::clamp(l.transition_progress, 0.0, 1.0);
        u.opacity = trans_pkg_fallback_dissolve
            ? static_cast<float>(std::clamp(l.opacity * clamped_trans_prog, 0.0, 1.0))
            : static_cast<float>(std::clamp(l.opacity, 0.0, 1.0));
        u.wipe_progress = static_cast<float>(std::clamp(l.wipe_progress, 0.0, 1.0));
        u.wipe_mode = (trans_pkg_prep.is_active() || trans_pkg_fallback_dissolve) ? 0u : (l.wipe_enabled ? 1u : 0u);
        u.is_solid = (l.is_solid && !fx_prep.active) ? 1u : 0u;
        u.solid_r = static_cast<float>(l.solid_color.r);
        u.solid_g = static_cast<float>(l.solid_color.g);
        u.solid_b = static_cast<float>(l.solid_color.b);
        u.solid_a = static_cast<float>(l.solid_color.a);

        const double l_rad = l.rotation * kPi / 180.0;
        u.layer_rot_cos = static_cast<float>(std::cos(l_rad));
        u.layer_rot_sin = static_cast<float>(std::sin(l_rad));
        if (trans_pkg_prep.is_active()) {
            u.trans_mode = 0u;
            u.trans_progress = 1.0f;
            u.trans_outgoing = 0u;
        } else if (trans_pkg_fallback_dissolve) {
            u.trans_mode = 0u;
            u.trans_progress = static_cast<float>(clamped_trans_prog);
            u.trans_outgoing = 0u;
        } else if (l.transition_active && l.transition_outgoing && !l.transition_package_id.empty()) {
            u.trans_mode = 0u;
            u.trans_progress = 1.0f;
            u.trans_outgoing = 0u;
        } else if (l.transition_active) {
            u.trans_mode = transition_kind_to_gpu_mode(l.transition_kind);
            u.trans_progress = static_cast<float>(clamped_trans_prog);
            u.trans_outgoing = l.transition_outgoing ? 1u : 0u;
        } else if (l.wipe_enabled) {
            u.trans_mode = 1u;
            u.trans_progress = u.wipe_progress;
            u.trans_outgoing = 0u;
        }
        u.time_sec = static_cast<float>(l.time_sec);
        if (l.flex_crop.has_value() && !l.flex_crop->is_identity()) {
            u.crop_top = static_cast<float>(std::clamp(l.flex_crop->top, 0.0, 0.49));
            u.crop_bottom = static_cast<float>(std::clamp(l.flex_crop->bottom, 0.0, 0.49));
            u.crop_left = static_cast<float>(std::clamp(l.flex_crop->left, 0.0, 0.49));
            u.crop_right = static_cast<float>(std::clamp(l.flex_crop->right, 0.0, 0.49));
            u.crop_radius = static_cast<float>(std::clamp(l.flex_crop->corner_radius, 0.0, 0.5));
        }

        bool trans_b_first = true;
        auto assign_pass_target = [&](PreparedLayer& pl, uint32_t& out_clear_flag) {
            if (trans_pkg_prep.is_active()) {
                pl.render_into_trans_b = true;
                pl.trans_b_first_pass = trans_b_first;
                out_clear_flag = trans_b_first ? 1u : 0u;
                trans_b_first = false;
            } else {
                pl.render_into_trans_b = false;
                pl.trans_b_first_pass = false;
                out_clear_flag = main_pass_emitted ? 0u : 1u;
                main_pass_emitted = true;
            }
        };

        // Optional BackgroundFill pre-pass (solid or blurred cover-fill behind aspect-fit/cropped clip)
        if (has_bg_fill(l)) {
            const auto& bf = *l.background_fill;
            LayerUniforms ubg{};
            ubg.opacity = u.opacity;
            ubg.layer_rot_cos = 1.0f;
            ubg.mask_rot_cos = 1.0f;
            ubg.stab_rot_cos = 1.0f;
            ubg.stab_zoom = 1.0f;
            ubg.key_spill = 1.0f;
            ubg.key_clip_white = 1.0f;
            ubg.wipe_mode = u.wipe_mode;
            ubg.wipe_progress = u.wipe_progress;
            ubg.trans_mode = u.trans_mode;
            ubg.trans_progress = u.trans_progress;
            ubg.trans_outgoing = u.trans_outgoing;
            ubg.time_sec = u.time_sec;
            PreparedLayer bg_pl;
            uint32_t bg_clear_flag = 0u;
            assign_pass_target(bg_pl, bg_clear_flag);
            if (bf.mode == "blur" && !l.is_solid && has_src_pix && l.src_width > 0 && l.src_height > 0) {
                const double cov_s = std::max(1.0 / std::max(1e-5, fit_sx), 1.0 / std::max(1e-5, fit_sy));
                ubg.scale_x = static_cast<float>(fit_sx * cov_s);
                ubg.scale_y = static_cast<float>(fit_sy * cov_s);
                ubg.ds_blur = static_cast<float>(std::clamp(bf.blur_radius, 2.0, 120.0) / 1080.0);
                ubg.bg_blur_dim = static_cast<float>(std::clamp(bf.dim, 0.0, 0.95));
                ubg.flags = bg_clear_flag | 2u | 16u;
                std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(pass_slot) * kUniformSlotStride, &ubg, sizeof(ubg));
                bg_pl.src_view = src_view;
                bg_pl.lut_view = impl_->dummy_lut_view;
                bg_pl.slot = pass_slot;
                prepared.push_back(std::move(bg_pl));
            } else {
                ubg.scale_x = 1.0f;
                ubg.scale_y = 1.0f;
                ubg.is_solid = 1u;
                ubg.solid_r = static_cast<float>(bf.color.r);
                ubg.solid_g = static_cast<float>(bf.color.g);
                ubg.solid_b = static_cast<float>(bf.color.b);
                ubg.solid_a = static_cast<float>(bf.color.a);
                ubg.flags = bg_clear_flag | 2u;
                std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(pass_slot) * kUniformSlotStride, &ubg, sizeof(ubg));
                bg_pl.src_view = impl_->dummy_1x1_view;
                bg_pl.lut_view = impl_->dummy_lut_view;
                bg_pl.slot = pass_slot;
                prepared.push_back(std::move(bg_pl));
            }
            ++pass_slot;
        }

        populate_layer_stabilize(l, u);
        populate_layer_chroma_key(l, u);
        const MaskStackUniform ms = build_mask_stack_uniform(l, u);

        // Optional Clip-level DropShadow pre-pass: two-pass 1/4-res separable true Gaussian blur (zero ghosting).
        if (has_clip_drop_shadow(l)) {
            const auto& ds = *l.drop_shadow;
            LayerUniforms us = u;
            us.ds_r = static_cast<float>(std::clamp(ds.color.r, 0.0, 1.0));
            us.ds_g = static_cast<float>(std::clamp(ds.color.g, 0.0, 1.0));
            us.ds_b = static_cast<float>(std::clamp(ds.color.b, 0.0, 1.0));
            us.ds_opacity = static_cast<float>(std::clamp(ds.opacity, 0.0, 1.0));
            us.ds_offset_x = static_cast<float>(ds.offset_x / 1920.0);
            us.ds_offset_y = static_cast<float>(ds.offset_y / 1080.0);
            us.ds_blur = static_cast<float>(std::clamp(ds.blur, 0.0, 200.0) / 1080.0);
            const bool use_sep = ds.blur > 0.5 && impl_->ensure_shadow_blur_pipeline();
            PreparedLayer pl;
            uint32_t ds_clear_flag = 0u;
            assign_pass_target(pl, ds_clear_flag);
            us.blend_mode = 0u;
            us.flags = ds_clear_flag | 2u | 4u | (use_sep ? 8u : 0u) | flip_flags;
            std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(pass_slot) * kUniformSlotStride, &us, sizeof(us));
            std::memcpy(impl_->mask_staging.data() + static_cast<size_t>(pass_slot) * kMaskStackSlotStride, &ms, sizeof(ms));

            pl.src_view = src_view;
            pl.lut_view = impl_->dummy_lut_view;
            pl.slot = pass_slot;
            if (use_sep) {
                impl_->ensure_shadow_quarter(out_width, out_height);
                const float blur_q = static_cast<float>((std::clamp(ds.blur, 0.5, 200.0) / 1080.0) * static_cast<double>(impl_->sh_h));
                const float sigma_q = std::max(0.5f, blur_q * 0.5f);
                const float step_sc = std::max(1.0f, (sigma_q * 2.5f) / 8.0f);
                ShadowBlurUniforms sb{};
                sb.scale_x = u.scale_x; sb.scale_y = u.scale_y;
                sb.offset_x = u.offset_x; sb.offset_y = u.offset_y;
                sb.ds_offset_x = us.ds_offset_x; sb.ds_offset_y = us.ds_offset_y;
                sb.sigma_px = sigma_q; sb.step_scale = step_sc;
                sb.is_solid = u.is_solid; sb.solid_a = u.solid_a;
                sb.key_mode = u.key_mode; sb.key_low = u.key_low; sb.key_width = u.key_width;
                sb.mask_on = u.mask_on; sb.mask_x = u.mask_x; sb.mask_y = u.mask_y;
                sb.mask_w = u.mask_w; sb.mask_h = u.mask_h;
                sb.mask_corners = u.mask_corners; sb.mask_feather = u.mask_feather;
                sb.mask_rot_cos = u.mask_rot_cos; sb.mask_rot_sin = u.mask_rot_sin;
                sb.mask_keep_outside = u.mask_keep_outside; sb.mask_erode = u.mask_erode;
                sb.canvas_aspect = static_cast<float>(dst_aspect);
                sb.flags = flip_flags;
                sb.layer_rot_cos = u.layer_rot_cos; sb.layer_rot_sin = u.layer_rot_sin;
                sb.stab_dx = u.stab_dx; sb.stab_dy = u.stab_dy;
                sb.stab_rot_cos = u.stab_rot_cos; sb.stab_rot_sin = u.stab_rot_sin;
                sb.stab_zoom = u.stab_zoom;
                sb.key_r = u.key_r; sb.key_g = u.key_g; sb.key_b = u.key_b;
                sb.key_clip_black = u.key_clip_black; sb.key_clip_white = u.key_clip_white;
                sb.key_shadows = u.key_shadows;
                pl.shadow.active = true;
                pl.shadow.src_view = src_view;
                pl.shadow.u0 = sb; pl.shadow.u0.pass_mode = 0u;
                pl.shadow.u1 = sb; pl.shadow.u1.pass_mode = 1u;
                pl.shadow.u2 = sb; pl.shadow.u2.pass_mode = 2u;
                pl.src_view = impl_->sh_view_a; // main shadow composite reads pre-blurred 1/4-res alpha
            }
            prepared.push_back(std::move(pl));
            ++pass_slot;
        }

        // First drawn pass clears base in-shader (flags bit0) instead of uploading a 33MB black frame.
        PreparedLayer main_pl;
        uint32_t main_clear_flag = 0u;
        assign_pass_target(main_pl, main_clear_flag);
        u.flags = main_clear_flag | (bypass_lut ? 2u : 0u) | flip_flags;
        std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(pass_slot) * kUniformSlotStride, &u, sizeof(u));
        std::memcpy(impl_->mask_staging.data() + static_cast<size_t>(pass_slot) * kMaskStackSlotStride, &ms, sizeof(ms));
        main_pl.src_view = src_view;
        main_pl.lut_view = lut_view;
        main_pl.slot = pass_slot;
        main_pl.fsr = fsr_prep;
        main_pl.fx = std::move(fx_prep);
        if (trans_pkg_prep.is_active()) {
            main_pl.trans_pkg = trans_pkg_prep;
            main_pass_emitted = true;
        }
        prepared.push_back(std::move(main_pl));
        ++pass_slot;
    }

    if (any_trans_pkg_active) {
        impl_->ensure_transition_scratch(out_width, out_height, use_hdr16f);
    }

    wgpuQueueWriteBuffer(impl_->queue, layer_ubuf, 0, impl_->uniform_staging.data(), impl_->uniform_staging.size());
    wgpuQueueWriteBuffer(impl_->queue, mask_ubuf, 0, impl_->mask_staging.data(), impl_->mask_staging.size());

    WGPUTexture cur_in_tex = use_hdr16f ? impl_->pp16_tex_a : impl_->pp_tex_a;
    WGPUTextureView cur_in_view = use_hdr16f ? impl_->pp16_view_a : impl_->pp_view_a;
    WGPUTexture cur_out_tex = use_hdr16f ? impl_->pp16_tex_b : impl_->pp_tex_b;
    WGPUTextureView cur_out_view = use_hdr16f ? impl_->pp16_view_b : impl_->pp_view_b;
    WGPUTextureView tb_in_view = use_hdr16f ? impl_->trans16_b_view_a : impl_->trans_b_view_a;
    WGPUTextureView tb_out_view = use_hdr16f ? impl_->trans16_b_view_b : impl_->trans_b_view_b;
    bool main_canvas_initialized = false;
    WGPUComputePipeline active_pipe = use_hdr16f ? impl_->composite_hdr16f_pipeline : impl_->composite_pipeline;
    WGPUBindGroupLayout active_bgl = use_hdr16f ? impl_->composite_hdr16f_bgl : impl_->composite_bgl;

    WGPUCommandEncoderDescriptor ed = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(impl_->device, &ed);
    impl_->nv12_export.encode_pending_decodes(enc, pending_nv12);

    std::vector<WGPUBindGroup> temp_bgs;
    std::vector<WGPUBuffer> temp_bufs;
    std::vector<WGPUTexture> temp_texs;
    std::vector<WGPUTextureView> temp_views;
    temp_bgs.reserve(prepared.size() * 4);

    for (const auto& p : prepared) {
        WGPUTextureView layer_src_view = p.src_view;

        // Per-layer GPU FSR1 (EASU + RCAS) in-flight aspect-preserving upscale without CPU readback.
        if (p.fsr.active) {
            auto make_fsr_tex = [&](WGPUTexture& tex, WGPUTextureView& view) {
                WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
                td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_StorageBinding;
                td.dimension = WGPUTextureDimension_2D;
                td.size = {p.fsr.dst_w, p.fsr.dst_h, 1};
                td.format = WGPUTextureFormat_RGBA8Unorm;
                td.mipLevelCount = 1;
                td.sampleCount = 1;
                tex = wgpuDeviceCreateTexture(impl_->device, &td);
                view = wgpuTextureCreateView(tex, nullptr);
                temp_texs.push_back(tex);
                temp_views.push_back(view);
            };
            WGPUTexture mid_tex = nullptr, out_tex = nullptr;
            WGPUTextureView mid_view = nullptr, out_view = nullptr;
            make_fsr_tex(mid_tex, mid_view);
            make_fsr_tex(out_tex, out_view);

            WGPUBufferDescriptor fbd = WGPU_BUFFER_DESCRIPTOR_INIT;
            fbd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
            fbd.size = 2u * kUniformSlotStride;
            WGPUBuffer fbuf = wgpuDeviceCreateBuffer(impl_->device, &fbd);
            temp_bufs.push_back(fbuf);

            std::array<uint8_t, 2 * kUniformSlotStride> fstg{};
            FsrUniforms fu0{static_cast<float>(p.fsr.in_w), static_cast<float>(p.fsr.in_h),
                            static_cast<float>(p.fsr.dst_w), static_cast<float>(p.fsr.dst_h), 0.25f, 0u, 0u, 0u};
            FsrUniforms fu1{static_cast<float>(p.fsr.dst_w), static_cast<float>(p.fsr.dst_h),
                            static_cast<float>(p.fsr.dst_w), static_cast<float>(p.fsr.dst_h), 0.25f, 1u, 0u, 0u};
            std::memcpy(fstg.data(), &fu0, sizeof(fu0));
            std::memcpy(fstg.data() + kUniformSlotStride, &fu1, sizeof(fu1));
            wgpuQueueWriteBuffer(impl_->queue, fbuf, 0, fstg.data(), fstg.size());

            auto run_fsr_pass = [&](WGPUTextureView in_v, WGPUTextureView out_v, uint64_t uoff) {
                WGPUBindGroupEntry fe[3] = {WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT};
                fe[0].binding = 0; fe[0].textureView = in_v;
                fe[1].binding = 1; fe[1].textureView = out_v;
                fe[2].binding = 2; fe[2].buffer = fbuf; fe[2].offset = uoff; fe[2].size = sizeof(FsrUniforms);
                WGPUBindGroupDescriptor fbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                fbgd.layout = impl_->fsr1_bgl; fbgd.entryCount = 3; fbgd.entries = fe;
                WGPUBindGroup fbg = wgpuDeviceCreateBindGroup(impl_->device, &fbgd);
                temp_bgs.push_back(fbg);
                WGPUComputePassDescriptor fpd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
                WGPUComputePassEncoder fp = wgpuCommandEncoderBeginComputePass(enc, &fpd);
                wgpuComputePassEncoderSetPipeline(fp, impl_->fsr1_pipeline);
                wgpuComputePassEncoderSetBindGroup(fp, 0, fbg, 0, nullptr);
                wgpuComputePassEncoderDispatchWorkgroups(fp, (p.fsr.dst_w + 7) / 8, (p.fsr.dst_h + 7) / 8, 1);
                wgpuComputePassEncoderEnd(fp);
                wgpuComputePassEncoderRelease(fp);
            };
            run_fsr_pass(p.fsr.src_view, mid_view, 0);
            run_fsr_pass(mid_view, out_view, kUniformSlotStride);
            layer_src_view = out_view;
        }

        // Per-clip WGSL FX Stack chain (built-in compute FX + declarative render FX packages; zero overhead when empty!)
        if (p.fx.active && !p.fx.passes.empty()) {
            layer_src_view = impl_->encode_layer_fx_chain(enc, layer_src_view, p.fx, temp_bgs, temp_bufs, temp_texs, temp_views);
        }

        // Two-pass 1/4-res separable true Gaussian shadow blur (Extract -> BlurH -> BlurV -> sh_view_a).
        if (p.shadow.active) {
            WGPUBufferDescriptor sbd = WGPU_BUFFER_DESCRIPTOR_INIT;
            sbd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
            sbd.size = 3u * kUniformSlotStride;
            WGPUBuffer sbuf = wgpuDeviceCreateBuffer(impl_->device, &sbd);
            temp_bufs.push_back(sbuf);

            std::array<uint8_t, 3 * kUniformSlotStride> sstg{};
            std::memcpy(sstg.data(), &p.shadow.u0, sizeof(ShadowBlurUniforms));
            std::memcpy(sstg.data() + kUniformSlotStride, &p.shadow.u1, sizeof(ShadowBlurUniforms));
            std::memcpy(sstg.data() + 2 * kUniformSlotStride, &p.shadow.u2, sizeof(ShadowBlurUniforms));
            wgpuQueueWriteBuffer(impl_->queue, sbuf, 0, sstg.data(), sstg.size());

            const uint32_t sgx = (impl_->sh_w + 7) / 8;
            const uint32_t sgy = (impl_->sh_h + 7) / 8;
            auto run_sh_pass = [&](WGPUTextureView in_v, WGPUTextureView out_v, uint64_t uoff) {
                WGPUBindGroupEntry se[5] = {
                    WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
                    WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
                    WGPU_BIND_GROUP_ENTRY_INIT
                };
                se[0].binding = 0; se[0].textureView = in_v;
                se[1].binding = 1; se[1].sampler = impl_->lut_sampler;
                se[2].binding = 2; se[2].textureView = out_v;
                se[3].binding = 3; se[3].buffer = sbuf; se[3].offset = uoff; se[3].size = sizeof(ShadowBlurUniforms);
                se[4].binding = 4; se[4].buffer = mask_ubuf;
                se[4].offset = static_cast<uint64_t>(p.slot) * kMaskStackSlotStride;
                se[4].size = sizeof(MaskStackUniform);
                WGPUBindGroupDescriptor sbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                sbgd.layout = impl_->shadow_blur_bgl; sbgd.entryCount = 5; sbgd.entries = se;
                WGPUBindGroup sbg = wgpuDeviceCreateBindGroup(impl_->device, &sbgd);
                temp_bgs.push_back(sbg);
                WGPUComputePassDescriptor spd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
                WGPUComputePassEncoder sp = wgpuCommandEncoderBeginComputePass(enc, &spd);
                wgpuComputePassEncoderSetPipeline(sp, impl_->shadow_blur_pipeline);
                wgpuComputePassEncoderSetBindGroup(sp, 0, sbg, 0, nullptr);
                wgpuComputePassEncoderDispatchWorkgroups(sp, sgx, sgy, 1);
                wgpuComputePassEncoderEnd(sp);
                wgpuComputePassEncoderRelease(sp);
            };
            run_sh_pass(p.shadow.src_view, impl_->sh_view_a, 0);
            run_sh_pass(impl_->sh_view_a, impl_->sh_view_b, kUniformSlotStride);
            run_sh_pass(impl_->sh_view_b, impl_->sh_view_a, 2 * kUniformSlotStride);
            layer_src_view = impl_->sh_view_a;
        }

        if (p.render_into_trans_b && p.trans_b_first_pass) {
            tb_in_view = use_hdr16f ? impl_->trans16_b_view_a : impl_->trans_b_view_a;
            tb_out_view = use_hdr16f ? impl_->trans16_b_view_b : impl_->trans_b_view_b;
        }

        WGPUBindGroupEntry entries[7] = {
            WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT
        };
        entries[0].binding = 0; entries[0].textureView = p.render_into_trans_b ? tb_in_view : cur_in_view;
        entries[1].binding = 1; entries[1].textureView = layer_src_view;
        entries[2].binding = 2; entries[2].textureView = p.lut_view;
        entries[3].binding = 3; entries[3].sampler = impl_->lut_sampler;
        entries[4].binding = 4; entries[4].textureView = p.render_into_trans_b ? tb_out_view : cur_out_view;
        entries[5].binding = 5; entries[5].buffer = layer_ubuf;
        entries[5].offset = static_cast<uint64_t>(p.slot) * kUniformSlotStride;
        entries[5].size = sizeof(LayerUniforms);
        entries[6].binding = 6; entries[6].buffer = mask_ubuf;
        entries[6].offset = static_cast<uint64_t>(p.slot) * kMaskStackSlotStride;
        entries[6].size = sizeof(MaskStackUniform);

        WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bgd.layout = active_bgl;
        bgd.entryCount = 7;
        bgd.entries = entries;
        WGPUBindGroup bg = wgpuDeviceCreateBindGroup(impl_->device, &bgd);
        temp_bgs.push_back(bg);

        WGPUComputePassDescriptor pd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder pass = wgpuCommandEncoderBeginComputePass(enc, &pd);
        wgpuComputePassEncoderSetPipeline(pass, active_pipe);
        wgpuComputePassEncoderSetBindGroup(pass, 0, bg, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(pass, (out_width + 7) / 8, (out_height + 7) / 8, 1);
        wgpuComputePassEncoderEnd(pass);
        wgpuComputePassEncoderRelease(pass);

        if (p.render_into_trans_b) {
            std::swap(tb_in_view, tb_out_view);
            if (p.trans_pkg.is_active()) {
                impl_->encode_transition_package_pass(
                    enc,
                    cur_in_view,
                    tb_in_view,
                    cur_out_view,
                    p.trans_pkg,
                    !main_canvas_initialized,
                    temp_bgs,
                    temp_bufs
                );
                std::swap(cur_in_tex, cur_out_tex);
                std::swap(cur_in_view, cur_out_view);
                main_canvas_initialized = true;
            }
        } else {
            std::swap(cur_in_tex, cur_out_tex);
            std::swap(cur_in_view, cur_out_view);
            main_canvas_initialized = true;
        }
    }

    WGPUTexture final_rgba8_tex = cur_in_tex;
    WGPUTextureView final_rgba8_view = cur_in_view;
    if (use_hdr16f) {
        // Resolve RGBA16Float linear working canvas -> Rec.709 OETF RGBA8Unorm output.
        WGPUBindGroupEntry re[2] = {WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT};
        re[0].binding = 0; re[0].textureView = cur_in_view;
        re[1].binding = 1; re[1].textureView = impl_->pp_view_a;
        WGPUBindGroupDescriptor rbgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        rbgd.layout = impl_->hdr16f_resolve_bgl; rbgd.entryCount = 2; rbgd.entries = re;
        WGPUBindGroup rbg = wgpuDeviceCreateBindGroup(impl_->device, &rbgd);
        temp_bgs.push_back(rbg);
        WGPUComputePassDescriptor rpd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder rp = wgpuCommandEncoderBeginComputePass(enc, &rpd);
        wgpuComputePassEncoderSetPipeline(rp, impl_->hdr16f_resolve_pipeline);
        wgpuComputePassEncoderSetBindGroup(rp, 0, rbg, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(rp, (out_width + 7) / 8, (out_height + 7) / 8, 1);
        wgpuComputePassEncoderEnd(rp);
        wgpuComputePassEncoderRelease(rp);
        final_rgba8_tex = impl_->pp_tex_a;
        final_rgba8_view = impl_->pp_view_a;
    }

    auto release_temps = [&]() {
        for (auto bg : temp_bgs) wgpuBindGroupRelease(bg);
        for (auto bf : temp_bufs) wgpuBufferRelease(bf);
        for (auto tv : temp_views) wgpuTextureViewRelease(tv);
        for (auto tx : temp_texs) wgpuTextureRelease(tx);
    };

    if (nv12_spec) {
        if (!impl_->nv12_export.ensure_pipeline(impl_->device, impl_->queue, impl_->shader_dir) ||
            !impl_->nv12_export.encode_pass(enc, final_rgba8_view, *nv12_spec, nv12_slot)) {
            wgpuCommandEncoderRelease(enc);
            release_temps();
            return false;
        }
        WGPUCommandBufferDescriptor cd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
        WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cd);
        wgpuQueueSubmit(impl_->queue, 1, &cmd);
        wgpuCommandBufferRelease(cmd);
        wgpuCommandEncoderRelease(enc);
        const bool ok = impl_->nv12_export.begin_async_map(nv12_slot);
        release_temps();
        return ok;
    }

    const uint32_t padded_bpr = align_up(out_width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * out_height;
    WGPUBuffer readback_buf = impl_->ensure_readback_buffer(readback_size);
    if (!readback_buf) {
        wgpuCommandEncoderRelease(enc);
        release_temps();
        return false;
    }

    WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_src.texture = final_rgba8_tex;
    WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    copy_dst.buffer = readback_buf;
    copy_dst.layout.bytesPerRow = padded_bpr;
    copy_dst.layout.rowsPerImage = out_height;
    WGPUExtent3D copy_ext = {out_width, out_height, 1};
    wgpuCommandEncoderCopyTextureToBuffer(enc, &copy_src, &copy_dst, &copy_ext);

    WGPUCommandBufferDescriptor cd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cd);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(enc);

    const bool ok = impl_->map_readback_rgba8_into(readback_buf, out_width, out_height, padded_bpr, dst_rgba, dst_bytes);
    release_temps();
    return ok;
}

std::vector<uint8_t> WgpuCompositor::compose_frame(
    const std::vector<CompositeLayer>& layers,
    uint32_t out_width,
    uint32_t out_height,
    bool linear_hdr_16f
) {
    const size_t byte_count = static_cast<size_t>(out_width) * out_height * 4;
    std::vector<uint8_t> out(byte_count, 0);
    if (!compose_frame_into(layers, out_width, out_height, out.data(), out.size(), linear_hdr_16f)) {
        out.clear();
    }
    return out;
}

std::vector<uint16_t> WgpuCompositor::compose_frame_rgba16f(
    const std::vector<CompositeLayer>& layers,
    uint32_t out_width,
    uint32_t out_height
) {
    const size_t total_elems = static_cast<size_t>(out_width) * out_height * 4;
    if (!is_ready() || layers.empty() || !impl_->ensure_hdr16f_pipelines()) {
        const auto sdr = compose_frame(layers, out_width, out_height, false);
        std::vector<uint16_t> out(total_elems, 0);
        for (size_t i = 0; i < total_elems && i < sdr.size(); i += 4) {
            auto to_lin = [](uint8_t u8) {
                const float x = static_cast<float>(u8) / 255.0f;
                return (x < 0.081f) ? (x / 4.5f) : std::pow((x + 0.099f) / 1.099f, 1.0f / 0.45f);
            };
            out[i]     = float32_to_float16_bits(to_lin(sdr[i]));
            out[i + 1] = float32_to_float16_bits(to_lin(sdr[i + 1]));
            out[i + 2] = float32_to_float16_bits(to_lin(sdr[i + 2]));
            out[i + 3] = float32_to_float16_bits(static_cast<float>(sdr[i + 3]) / 255.0f);
        }
        return out;
    }

    // Run full 16F linear compositor directly (with full Wave 2 FX Stack & BackgroundFill parity) and read back raw RGBA16Float pixels.
    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    impl_->ensure_ping_pong_16f(out_width, out_height);
    impl_->reset_src_tex_pool();
    const double dst_aspect = static_cast<double>(out_width) / std::max<uint32_t>(1, out_height);
    const uint32_t max_slots = static_cast<uint32_t>(layers.size() * 2u + 2u);
    WGPUBuffer layer_ubuf = impl_->ensure_layer_ubuf(max_slots);
    impl_->uniform_staging.resize(static_cast<size_t>(max_slots) * kUniformSlotStride);
    WGPUBuffer mask_ubuf = impl_->ensure_mask_ubuf(max_slots);
    impl_->mask_staging.assign(static_cast<size_t>(max_slots) * kMaskStackSlotStride, 0);

    auto has_bg_fill_16 = [](const CompositeLayer& l) -> bool {
        return l.background_fill.has_value() && l.background_fill->is_active();
    };

    struct Entry {
        WGPUTextureView src_v = nullptr;
        WGPUTextureView lut_v = nullptr;
        uint32_t slot = 0;
        FxChainState fx;
        bool render_into_trans_b = false;
        bool trans_b_first_pass = false;
        TransitionPkgPrep trans_pkg;
    };
    std::vector<Entry> prep;
    prep.reserve(max_slots);
    uint32_t slot = 0;
    bool main_pass_emitted_16 = false;
    bool any_trans_pkg_16 = false;
    for (const auto& l : layers) {
        if (l.opacity <= 1e-4) continue;

        const bool wants_trans_pkg = l.transition_active && !l.transition_outgoing && !l.transition_package_id.empty();
        TransitionPkgPrep trans_pkg_prep{};
        bool trans_pkg_fallback_dissolve = false;
        if (wants_trans_pkg) {
            const auto pkg = FxPackageRegistry::instance().find_package(l.transition_package_id);
            if (pkg.has_value() && pkg->valid && pkg->kind == "transition") {
                const auto& compiled = impl_->get_or_compile_transition_package_pipeline(*pkg, WGPUTextureFormat_RGBA16Float);
                if (!compiled.failed && compiled.pipeline && compiled.bgl) {
                    trans_pkg_prep.pipeline = compiled.pipeline;
                    trans_pkg_prep.bgl = compiled.bgl;
                    trans_pkg_prep.uniforms = build_transition_pkg_uniforms(
                        *pkg,
                        l.transition_package_params,
                        out_width,
                        out_height,
                        l.transition_progress,
                        l.time_sec
                    );
                    any_trans_pkg_16 = true;
                } else {
                    trans_pkg_fallback_dissolve = true;
                }
            } else {
                trans_pkg_fallback_dissolve = true;
            }
        }

        WGPUTextureView sv = impl_->dummy_1x1_view;
        if (!l.is_solid && l.src_rgba && l.src_width > 0 && l.src_height > 0) {
            bool tex_hit = false;
            auto& pooled = impl_->acquire_src_tex(l.src_width, l.src_height, l.src_cache_key, tex_hit);
            sv = pooled.view;
            if (tex_hit) {
                ++impl_->src_tex_cache_hits;
            } else {
                WGPUTexelCopyTextureInfo sc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT; sc.texture = pooled.tex;
                WGPUTexelCopyBufferLayout sl = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
                sl.bytesPerRow = l.src_width * 4; sl.rowsPerImage = l.src_height;
                WGPUExtent3D se = {l.src_width, l.src_height, 1};
                wgpuQueueWriteTexture(impl_->queue, &sc, l.src_rgba, static_cast<size_t>(l.src_width) * l.src_height * 4, &sl, &se);
                ++impl_->src_tex_uploads;
            }
        }
        const bool bypass = is_identity_grade_stack(l.grade, l.hue_saturation, l.levels, l.source_color);
        WGPUTextureView lv = bypass ? impl_->dummy_lut_view : impl_->get_or_bake_lut64_hdr16f_view(l.grade, l.hue_saturation, l.levels, l.source_color);
        const double sa = (!l.is_solid && l.src_height > 0) ? static_cast<double>(l.src_width) / l.src_height : dst_aspect;
        const double fsx = (sa >= dst_aspect) ? 1.0 : (sa / dst_aspect);
        const double fsy = (sa >= dst_aspect) ? (dst_aspect / sa) : 1.0;

        const uint32_t fx16_w = (!l.is_solid && l.src_width > 0) ? l.src_width : out_width;
        const uint32_t fx16_h = (!l.is_solid && l.src_height > 0) ? l.src_height : out_height;
        FxChainState fx_chain = impl_->prepare_layer_fx_chain(l, fx16_w, fx16_h);

        LayerUniforms u{};
        const uint32_t flip_flags16 = (l.flip_h ? 32u : 0u) | (l.flip_v ? 64u : 0u);
        u.blend_mode = static_cast<uint32_t>(l.blend_mode);
        u.scale_x = static_cast<float>(fsx * l.scale * l.scale_x); u.scale_y = static_cast<float>(fsy * l.scale * l.scale_y);
        u.offset_x = static_cast<float>(l.offset_x); u.offset_y = static_cast<float>(l.offset_y);
        const double clamped_tp16 = std::clamp(l.transition_progress, 0.0, 1.0);
        u.opacity = trans_pkg_fallback_dissolve
            ? static_cast<float>(std::clamp(l.opacity * clamped_tp16, 0.0, 1.0))
            : static_cast<float>(std::clamp(l.opacity, 0.0, 1.0));
        u.wipe_progress = static_cast<float>(std::clamp(l.wipe_progress, 0.0, 1.0));
        u.wipe_mode = (trans_pkg_prep.is_active() || trans_pkg_fallback_dissolve) ? 0u : (l.wipe_enabled ? 1u : 0u);
        const double l_rad = l.rotation * kPi / 180.0;
        u.layer_rot_cos = static_cast<float>(std::cos(l_rad));
        u.layer_rot_sin = static_cast<float>(std::sin(l_rad));
        if (trans_pkg_prep.is_active()) {
            u.trans_mode = 0u;
            u.trans_progress = 1.0f;
            u.trans_outgoing = 0u;
        } else if (trans_pkg_fallback_dissolve) {
            u.trans_mode = 0u;
            u.trans_progress = static_cast<float>(clamped_tp16);
            u.trans_outgoing = 0u;
        } else if (l.transition_active && l.transition_outgoing && !l.transition_package_id.empty()) {
            u.trans_mode = 0u;
            u.trans_progress = 1.0f;
            u.trans_outgoing = 0u;
        } else if (l.transition_active) {
            u.trans_mode = transition_kind_to_gpu_mode(l.transition_kind);
            u.trans_progress = static_cast<float>(clamped_tp16);
            u.trans_outgoing = l.transition_outgoing ? 1u : 0u;
        } else if (l.wipe_enabled) {
            u.trans_mode = 1u;
            u.trans_progress = u.wipe_progress;
        }
        u.time_sec = static_cast<float>(l.time_sec);
        if (l.flex_crop.has_value() && !l.flex_crop->is_identity()) {
            u.crop_top = static_cast<float>(std::clamp(l.flex_crop->top, 0.0, 0.49));
            u.crop_bottom = static_cast<float>(std::clamp(l.flex_crop->bottom, 0.0, 0.49));
            u.crop_left = static_cast<float>(std::clamp(l.flex_crop->left, 0.0, 0.49));
            u.crop_right = static_cast<float>(std::clamp(l.flex_crop->right, 0.0, 0.49));
            u.crop_radius = static_cast<float>(std::clamp(l.flex_crop->corner_radius, 0.0, 0.5));
        }

        bool trans_b_first16 = true;
        auto assign_entry_target = [&](Entry& ent, uint32_t& out_clear_flag) {
            if (trans_pkg_prep.is_active()) {
                ent.render_into_trans_b = true;
                ent.trans_b_first_pass = trans_b_first16;
                out_clear_flag = trans_b_first16 ? 1u : 0u;
                trans_b_first16 = false;
            } else {
                ent.render_into_trans_b = false;
                ent.trans_b_first_pass = false;
                out_clear_flag = main_pass_emitted_16 ? 0u : 1u;
                main_pass_emitted_16 = true;
            }
        };

        // Optional BackgroundFill pre-pass (16F HDR parity with SDR)
        if (has_bg_fill_16(l)) {
            const auto& bf = *l.background_fill;
            LayerUniforms ubg{};
            ubg.opacity = u.opacity;
            ubg.layer_rot_cos = 1.0f;
            ubg.mask_rot_cos = 1.0f;
            ubg.stab_rot_cos = 1.0f;
            ubg.stab_zoom = 1.0f;
            ubg.key_spill = 1.0f;
            ubg.key_clip_white = 1.0f;
            ubg.wipe_mode = u.wipe_mode;
            ubg.wipe_progress = u.wipe_progress;
            ubg.trans_mode = u.trans_mode;
            ubg.trans_progress = u.trans_progress;
            ubg.trans_outgoing = u.trans_outgoing;
            ubg.time_sec = u.time_sec;
            Entry bg_ent;
            uint32_t bg_clear_flag16 = 0u;
            assign_entry_target(bg_ent, bg_clear_flag16);
            if (bf.mode == "blur" && !l.is_solid && l.src_rgba && l.src_width > 0 && l.src_height > 0) {
                const double cov_s = std::max(1.0 / std::max(1e-5, fsx), 1.0 / std::max(1e-5, fsy));
                ubg.scale_x = static_cast<float>(fsx * cov_s);
                ubg.scale_y = static_cast<float>(fsy * cov_s);
                ubg.ds_blur = static_cast<float>(std::clamp(bf.blur_radius, 2.0, 120.0) / 1080.0);
                ubg.bg_blur_dim = static_cast<float>(std::clamp(bf.dim, 0.0, 0.95));
                ubg.flags = bg_clear_flag16 | 2u | 16u;
                std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(slot) * kUniformSlotStride, &ubg, sizeof(ubg));
                bg_ent.src_v = sv;
                bg_ent.lut_v = impl_->dummy_lut_view;
                bg_ent.slot = slot++;
                prep.push_back(std::move(bg_ent));
            } else {
                ubg.scale_x = 1.0f;
                ubg.scale_y = 1.0f;
                ubg.is_solid = 1u;
                ubg.solid_r = static_cast<float>(bf.color.r);
                ubg.solid_g = static_cast<float>(bf.color.g);
                ubg.solid_b = static_cast<float>(bf.color.b);
                ubg.solid_a = static_cast<float>(bf.color.a);
                ubg.flags = bg_clear_flag16 | 2u;
                std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(slot) * kUniformSlotStride, &ubg, sizeof(ubg));
                bg_ent.src_v = impl_->dummy_1x1_view;
                bg_ent.lut_v = impl_->dummy_lut_view;
                bg_ent.slot = slot++;
                prep.push_back(std::move(bg_ent));
            }
        }

        u.is_solid = (l.is_solid && !fx_chain.active) ? 1u : 0u;
        u.solid_r = static_cast<float>(l.solid_color.r); u.solid_g = static_cast<float>(l.solid_color.g);
        u.solid_b = static_cast<float>(l.solid_color.b); u.solid_a = static_cast<float>(l.solid_color.a);
        populate_layer_stabilize(l, u);
        populate_layer_chroma_key(l, u);
        const MaskStackUniform ms = build_mask_stack_uniform(l, u);
        Entry main_ent;
        uint32_t main_clear_flag16 = 0u;
        assign_entry_target(main_ent, main_clear_flag16);
        u.flags = main_clear_flag16 | (bypass ? 2u : 0u) | flip_flags16;
        std::memcpy(impl_->uniform_staging.data() + static_cast<size_t>(slot) * kUniformSlotStride, &u, sizeof(u));
        std::memcpy(impl_->mask_staging.data() + static_cast<size_t>(slot) * kMaskStackSlotStride, &ms, sizeof(ms));
        main_ent.src_v = sv;
        main_ent.lut_v = lv;
        main_ent.slot = slot++;
        main_ent.fx = std::move(fx_chain);
        if (trans_pkg_prep.is_active()) {
            main_ent.trans_pkg = trans_pkg_prep;
            main_pass_emitted_16 = true;
        }
        prep.push_back(std::move(main_ent));
    }
    if (prep.empty()) {
        std::vector<uint16_t> black16(total_elems, 0u);
        for (size_t i = 3; i < total_elems; i += 4) black16[i] = 0x3C00u; // 1.0f in IEEE-754 binary16
        return black16;
    }
    if (any_trans_pkg_16) {
        impl_->ensure_transition_scratch(out_width, out_height, true);
    }
    wgpuQueueWriteBuffer(impl_->queue, layer_ubuf, 0, impl_->uniform_staging.data(), static_cast<size_t>(slot) * kUniformSlotStride);
    wgpuQueueWriteBuffer(impl_->queue, mask_ubuf, 0, impl_->mask_staging.data(), static_cast<size_t>(slot) * kMaskStackSlotStride);

    WGPUTexture cur_in = impl_->pp16_tex_a, cur_out = impl_->pp16_tex_b;
    WGPUTextureView in_v = impl_->pp16_view_a, out_v = impl_->pp16_view_b;
    WGPUTextureView tb16_in_v = impl_->trans16_b_view_a, tb16_out_v = impl_->trans16_b_view_b;
    bool main16_initialized = false;
    WGPUCommandEncoderDescriptor ed = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(impl_->device, &ed);
    std::vector<WGPUBindGroup> bgs;
    std::vector<WGPUBuffer> temp_bufs;
    std::vector<WGPUTexture> temp_texs;
    std::vector<WGPUTextureView> temp_views;
    for (const auto& p : prep) {
        WGPUTextureView layer_src_v = p.src_v;
        if (p.fx.active && !p.fx.passes.empty()) {
            layer_src_v = impl_->encode_layer_fx_chain(enc, layer_src_v, p.fx, bgs, temp_bufs, temp_texs, temp_views);
        }

        if (p.render_into_trans_b && p.trans_b_first_pass) {
            tb16_in_v = impl_->trans16_b_view_a;
            tb16_out_v = impl_->trans16_b_view_b;
        }

        WGPUBindGroupEntry e[7] = {
            WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT
        };
        e[0].binding = 0; e[0].textureView = p.render_into_trans_b ? tb16_in_v : in_v;
        e[1].binding = 1; e[1].textureView = layer_src_v;
        e[2].binding = 2; e[2].textureView = p.lut_v;
        e[3].binding = 3; e[3].sampler = impl_->lut_sampler;
        e[4].binding = 4; e[4].textureView = p.render_into_trans_b ? tb16_out_v : out_v;
        e[5].binding = 5; e[5].buffer = layer_ubuf; e[5].offset = static_cast<uint64_t>(p.slot) * kUniformSlotStride; e[5].size = sizeof(LayerUniforms);
        e[6].binding = 6; e[6].buffer = mask_ubuf; e[6].offset = static_cast<uint64_t>(p.slot) * kMaskStackSlotStride; e[6].size = sizeof(MaskStackUniform);
        WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bgd.layout = impl_->composite_hdr16f_bgl; bgd.entryCount = 7; bgd.entries = e;
        WGPUBindGroup bg = wgpuDeviceCreateBindGroup(impl_->device, &bgd);
        bgs.push_back(bg);
        WGPUComputePassDescriptor pd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder pass = wgpuCommandEncoderBeginComputePass(enc, &pd);
        wgpuComputePassEncoderSetPipeline(pass, impl_->composite_hdr16f_pipeline);
        wgpuComputePassEncoderSetBindGroup(pass, 0, bg, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(pass, (out_width + 7) / 8, (out_height + 7) / 8, 1);
        wgpuComputePassEncoderEnd(pass);
        wgpuComputePassEncoderRelease(pass);

        if (p.render_into_trans_b) {
            std::swap(tb16_in_v, tb16_out_v);
            if (p.trans_pkg.is_active()) {
                impl_->encode_transition_package_pass(
                    enc,
                    in_v,
                    tb16_in_v,
                    out_v,
                    p.trans_pkg,
                    !main16_initialized,
                    bgs,
                    temp_bufs
                );
                std::swap(cur_in, cur_out); std::swap(in_v, out_v);
                main16_initialized = true;
            }
        } else {
            std::swap(cur_in, cur_out); std::swap(in_v, out_v);
            main16_initialized = true;
        }
    }
    const uint32_t padded_bpr = align_up(out_width * 8, 256);
    const uint64_t rb_sz = static_cast<uint64_t>(padded_bpr) * out_height;
    WGPUBuffer rb = impl_->ensure_readback_buffer(rb_sz);
    WGPUTexelCopyTextureInfo cs = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT; cs.texture = cur_in;
    WGPUTexelCopyBufferInfo cd = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    cd.buffer = rb; cd.layout.bytesPerRow = padded_bpr; cd.layout.rowsPerImage = out_height;
    WGPUExtent3D ce = {out_width, out_height, 1};
    wgpuCommandEncoderCopyTextureToBuffer(enc, &cs, &cd, &ce);
    WGPUCommandBufferDescriptor cmdd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cmdd);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(enc);
    auto out = impl_->map_readback_rgba16f(rb, out_width, out_height, padded_bpr);
    for (auto bg : bgs) wgpuBindGroupRelease(bg);
    for (auto b : temp_bufs) wgpuBufferRelease(b);
    for (auto v : temp_views) wgpuTextureViewRelease(v);
    for (auto t : temp_texs) wgpuTextureRelease(t);
    return out;
}

std::vector<uint8_t> WgpuCompositor::upscale_fsr1(
    const std::vector<uint8_t>& rgba8_in,
    uint32_t in_width,
    uint32_t in_height,
    uint32_t out_width,
    uint32_t out_height,
    float sharpness
) {
    if (in_width == 0 || in_height == 0 || out_width == 0 || out_height == 0) return {};
    if (rgba8_in.size() != static_cast<size_t>(in_width) * in_height * 4) return {};

    // Software bilinear + mild contrast-adaptive sharpen fallback when headless CI has no GPU.
    if (!is_ready() || !impl_->ensure_fsr1_pipeline()) {
        std::vector<uint8_t> tmp(static_cast<size_t>(out_width) * out_height * 4, 255);
        for (uint32_t y = 0; y < out_height; ++y) {
            const double fy = (y + 0.5) * in_height / out_height - 0.5;
            const int y0 = std::clamp(static_cast<int>(std::floor(fy)), 0, static_cast<int>(in_height) - 1);
            const int y1 = std::min(y0 + 1, static_cast<int>(in_height) - 1);
            const double wy = std::clamp(fy - y0, 0.0, 1.0);
            for (uint32_t x = 0; x < out_width; ++x) {
                const double fx = (x + 0.5) * in_width / out_width - 0.5;
                const int x0 = std::clamp(static_cast<int>(std::floor(fx)), 0, static_cast<int>(in_width) - 1);
                const int x1 = std::min(x0 + 1, static_cast<int>(in_width) - 1);
                const double wx = std::clamp(fx - x0, 0.0, 1.0);
                const size_t o = (static_cast<size_t>(y) * out_width + x) * 4;
                for (int c = 0; c < 3; ++c) {
                    const double v00 = rgba8_in[(static_cast<size_t>(y0) * in_width + x0) * 4 + c];
                    const double v10 = rgba8_in[(static_cast<size_t>(y0) * in_width + x1) * 4 + c];
                    const double v01 = rgba8_in[(static_cast<size_t>(y1) * in_width + x0) * 4 + c];
                    const double v11 = rgba8_in[(static_cast<size_t>(y1) * in_width + x1) * 4 + c];
                    const double v = (v00 * (1.0 - wx) + v10 * wx) * (1.0 - wy) + (v01 * (1.0 - wx) + v11 * wx) * wy;
                    tmp[o + c] = static_cast<uint8_t>(std::clamp(std::lround(v), 0L, 255L));
                }
            }
        }
        return tmp;
    }

    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    impl_->reset_src_tex_pool();
    bool fsr_dummy_hit = false;
    auto& pooled_src = impl_->acquire_src_tex(in_width, in_height, 0, fsr_dummy_hit);
    WGPUTexelCopyTextureInfo sc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    sc.texture = pooled_src.tex;
    WGPUTexelCopyBufferLayout sl = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    sl.bytesPerRow = in_width * 4;
    sl.rowsPerImage = in_height;
    WGPUExtent3D se = {in_width, in_height, 1};
    wgpuQueueWriteTexture(impl_->queue, &sc, rgba8_in.data(), rgba8_in.size(), &sl, &se);

    // Reuse persistent ping-pong textures: pp_tex_a = EASU intermediate, pp_tex_b = RCAS final output.
    impl_->ensure_ping_pong(out_width, out_height);
    WGPUTextureView mid_view = impl_->pp_view_a;
    WGPUTexture dst_tex = impl_->pp_tex_b;
    WGPUTextureView dst_view = impl_->pp_view_b;

    WGPUBuffer ubuf = impl_->ensure_fsr_ubuf();
    std::array<uint8_t, 2 * kUniformSlotStride> fsr_staging{};
    FsrUniforms u0{};
    u0.in_w = static_cast<float>(in_width);
    u0.in_h = static_cast<float>(in_height);
    u0.out_w = static_cast<float>(out_width);
    u0.out_h = static_cast<float>(out_height);
    u0.sharpness = std::clamp(sharpness, 0.0f, 1.0f);
    u0.pass_mode = 0u;
    FsrUniforms u1 = u0;
    u1.in_w = static_cast<float>(out_width);
    u1.in_h = static_cast<float>(out_height);
    u1.pass_mode = 1u;
    std::memcpy(fsr_staging.data(), &u0, sizeof(u0));
    std::memcpy(fsr_staging.data() + kUniformSlotStride, &u1, sizeof(u1));
    wgpuQueueWriteBuffer(impl_->queue, ubuf, 0, fsr_staging.data(), fsr_staging.size());

    WGPUBindGroupEntry e0[3] = {
        WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT
    };
    e0[0].binding = 0; e0[0].textureView = pooled_src.view;
    e0[1].binding = 1; e0[1].textureView = mid_view;
    e0[2].binding = 2; e0[2].buffer = ubuf; e0[2].offset = 0; e0[2].size = sizeof(FsrUniforms);
    WGPUBindGroupDescriptor bgd0 = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bgd0.layout = impl_->fsr1_bgl; bgd0.entryCount = 3; bgd0.entries = e0;
    WGPUBindGroup bg0 = wgpuDeviceCreateBindGroup(impl_->device, &bgd0);

    WGPUBindGroupEntry e1[3] = {
        WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT
    };
    e1[0].binding = 0; e1[0].textureView = mid_view;
    e1[1].binding = 1; e1[1].textureView = dst_view;
    e1[2].binding = 2; e1[2].buffer = ubuf; e1[2].offset = kUniformSlotStride; e1[2].size = sizeof(FsrUniforms);
    WGPUBindGroupDescriptor bgd1 = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bgd1.layout = impl_->fsr1_bgl; bgd1.entryCount = 3; bgd1.entries = e1;
    WGPUBindGroup bg1 = wgpuDeviceCreateBindGroup(impl_->device, &bgd1);

    const uint32_t padded_bpr = align_up(out_width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * out_height;
    WGPUBuffer readback_buf = impl_->ensure_readback_buffer(readback_size);

    // Single CommandEncoder: Pass 1 (EASU) -> Pass 2 (RCAS) -> CopyTextureToBuffer -> single QueueSubmit.
    WGPUCommandEncoderDescriptor ed = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(impl_->device, &ed);

    const uint32_t gx = (out_width + 7) / 8;
    const uint32_t gy = (out_height + 7) / 8;
    {
        WGPUComputePassDescriptor pd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder pass = wgpuCommandEncoderBeginComputePass(enc, &pd);
        wgpuComputePassEncoderSetPipeline(pass, impl_->fsr1_pipeline);
        wgpuComputePassEncoderSetBindGroup(pass, 0, bg0, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(pass, gx, gy, 1);
        wgpuComputePassEncoderEnd(pass);
        wgpuComputePassEncoderRelease(pass);
    }
    {
        WGPUComputePassDescriptor pd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder pass = wgpuCommandEncoderBeginComputePass(enc, &pd);
        wgpuComputePassEncoderSetPipeline(pass, impl_->fsr1_pipeline);
        wgpuComputePassEncoderSetBindGroup(pass, 0, bg1, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(pass, gx, gy, 1);
        wgpuComputePassEncoderEnd(pass);
        wgpuComputePassEncoderRelease(pass);
    }

    WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_src.texture = dst_tex;
    WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    copy_dst.buffer = readback_buf;
    copy_dst.layout.bytesPerRow = padded_bpr;
    copy_dst.layout.rowsPerImage = out_height;
    WGPUExtent3D copy_ext = {out_width, out_height, 1};
    wgpuCommandEncoderCopyTextureToBuffer(enc, &copy_src, &copy_dst, &copy_ext);

    WGPUCommandBufferDescriptor cd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cd);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(enc);

    auto out = impl_->map_readback_rgba8(readback_buf, out_width, out_height, padded_bpr);

    wgpuBindGroupRelease(bg1);
    wgpuBindGroupRelease(bg0);
    return out;
}

bool WgpuCompositor::apply_fx_package_rgba_for_test(
    const std::string& pkg_id,
    const uint8_t* src_rgba,
    uint32_t width,
    uint32_t height,
    double time_sec,
    double intensity,
    const std::map<std::string, double>& params,
    std::vector<uint8_t>& out_rgba,
    std::string* out_error
) {
    out_rgba.clear();
    if (!src_rgba || width == 0 || height == 0) {
        if (out_error) *out_error = "Invalid source RGBA8 image dimensions";
        return false;
    }

    const auto pkg = FxPackageRegistry::instance().find_package(pkg_id);
    if (!pkg.has_value() || !pkg->valid) {
        if (out_error) *out_error = "FX package not found: " + pkg_id;
        return false;
    }
    if (pkg->kind != "video") {
        if (out_error) *out_error = "FX package '" + pkg->id + "' is not a video WGSL package";
        return false;
    }

    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    if (!impl_->ensure_device_only_initialized(out_error)) {
        return false;
    }

    const auto& compiled = impl_->get_or_compile_fx_package_pipeline(*pkg);
    if (compiled.failed || !compiled.pipeline || !compiled.bgl) {
        if (out_error) *out_error = compiled.error.empty() ? "WGSL package pipeline compilation failed" : compiled.error;
        return false;
    }

    const size_t byte_count = static_cast<size_t>(width) * height * 4;

    WGPUTextureDescriptor src_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    src_desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    src_desc.dimension = WGPUTextureDimension_2D;
    src_desc.size = {width, height, 1};
    src_desc.format = WGPUTextureFormat_RGBA8Unorm;
    src_desc.mipLevelCount = 1;
    src_desc.sampleCount = 1;
    WGPUTexture src_tex = wgpuDeviceCreateTexture(impl_->device, &src_desc);
    WGPUTextureView src_view = src_tex ? wgpuTextureCreateView(src_tex, nullptr) : nullptr;

    WGPUTextureDescriptor dst_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    dst_desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc;
    dst_desc.dimension = WGPUTextureDimension_2D;
    dst_desc.size = {width, height, 1};
    dst_desc.format = WGPUTextureFormat_RGBA8Unorm;
    dst_desc.mipLevelCount = 1;
    dst_desc.sampleCount = 1;
    WGPUTexture dst_tex = wgpuDeviceCreateTexture(impl_->device, &dst_desc);
    WGPUTextureView dst_view = dst_tex ? wgpuTextureCreateView(dst_tex, nullptr) : nullptr;

    WGPUBufferDescriptor u_desc = WGPU_BUFFER_DESCRIPTOR_INIT;
    u_desc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    u_desc.size = sizeof(FxPkgUniforms);
    WGPUBuffer u_buf = wgpuDeviceCreateBuffer(impl_->device, &u_desc);

    auto cleanup_temp = [&](WGPUBindGroup bg) {
        if (bg) wgpuBindGroupRelease(bg);
        if (u_buf) wgpuBufferRelease(u_buf);
        if (dst_view) wgpuTextureViewRelease(dst_view);
        if (dst_tex) wgpuTextureRelease(dst_tex);
        if (src_view) wgpuTextureViewRelease(src_view);
        if (src_tex) wgpuTextureRelease(src_tex);
    };

    if (!src_tex || !src_view || !dst_tex || !dst_view || !u_buf) {
        cleanup_temp(nullptr);
        if (out_error) *out_error = "Failed to allocate WebGPU textures/buffers for FX package test";
        return false;
    }

    WGPUTexelCopyTextureInfo sc = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    sc.texture = src_tex;
    WGPUTexelCopyBufferLayout sl = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    sl.bytesPerRow = width * 4;
    sl.rowsPerImage = height;
    WGPUExtent3D se = {width, height, 1};
    wgpuQueueWriteTexture(impl_->queue, &sc, src_rgba, byte_count, &sl, &se);

    const FxPkgUniforms u = build_fx_pkg_uniforms(*pkg, params, width, height, time_sec, intensity);
    wgpuQueueWriteBuffer(impl_->queue, u_buf, 0, &u, sizeof(u));

    WGPUBindGroupEntry entries[3] = {
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT
    };
    entries[0].binding = 0; entries[0].textureView = src_view;
    entries[1].binding = 1; entries[1].sampler = impl_->lut_sampler;
    entries[2].binding = 2; entries[2].buffer = u_buf; entries[2].offset = 0; entries[2].size = sizeof(FxPkgUniforms);

    WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bgd.layout = compiled.bgl;
    bgd.entryCount = 3;
    bgd.entries = entries;
    WGPUBindGroup bg = wgpuDeviceCreateBindGroup(impl_->device, &bgd);
    if (!bg) {
        cleanup_temp(nullptr);
        if (out_error) *out_error = "Failed to create bind group for FX package test";
        return false;
    }

    const uint32_t padded_bpr = align_up(width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
    WGPUBuffer readback_buf = impl_->ensure_readback_buffer(readback_size);
    if (!readback_buf) {
        cleanup_temp(bg);
        if (out_error) *out_error = "Failed to allocate GPU readback buffer";
        return false;
    }

    WGPUCommandEncoderDescriptor ed = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(impl_->device, &ed);

    WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
    ca.view = dst_view;
    ca.loadOp = WGPULoadOp_Clear;
    ca.storeOp = WGPUStoreOp_Store;
    ca.clearValue = {0.0, 0.0, 0.0, 0.0};

    WGPURenderPassDescriptor rpd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
    rpd.colorAttachmentCount = 1;
    rpd.colorAttachments = &ca;
    WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rpd);
    wgpuRenderPassEncoderSetPipeline(rp, compiled.pipeline);
    wgpuRenderPassEncoderSetBindGroup(rp, 0, bg, 0, nullptr);
    wgpuRenderPassEncoderDraw(rp, 3, 1, 0, 0);
    wgpuRenderPassEncoderEnd(rp);
    wgpuRenderPassEncoderRelease(rp);

    WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_src.texture = dst_tex;
    WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    copy_dst.buffer = readback_buf;
    copy_dst.layout.bytesPerRow = padded_bpr;
    copy_dst.layout.rowsPerImage = height;
    wgpuCommandEncoderCopyTextureToBuffer(enc, &copy_src, &copy_dst, &se);

    WGPUCommandBufferDescriptor cd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cd);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(enc);

    out_rgba = impl_->map_readback_rgba8(readback_buf, width, height, padded_bpr);
    cleanup_temp(bg);

    if (out_rgba.size() != byte_count) {
        out_rgba.clear();
        if (out_error) *out_error = "GPU readback failed for FX package test";
        return false;
    }
    if (out_error) out_error->clear();
    return true;
}

bool WgpuCompositor::apply_transition_package_rgba_for_test(
    const std::string& pkg_id,
    const uint8_t* rgba_a,
    const uint8_t* rgba_b,
    uint32_t width,
    uint32_t height,
    double progress,
    double time_sec,
    const std::map<std::string, double>& params,
    std::vector<uint8_t>& out_rgba,
    std::string* out_error
) {
    out_rgba.clear();
    if (!rgba_a || !rgba_b || width == 0 || height == 0) {
        if (out_error) *out_error = "Invalid RGBA8 image dimensions for transition package test";
        return false;
    }

    const auto pkg = FxPackageRegistry::instance().find_package(pkg_id);
    if (!pkg.has_value() || !pkg->valid) {
        if (out_error) *out_error = "Transition package not found: " + pkg_id;
        return false;
    }
    if (pkg->kind != "transition") {
        if (out_error) *out_error = "FX package '" + pkg->id + "' is not a transition WGSL package";
        return false;
    }

    std::lock_guard<std::mutex> lk(impl_->gpu_mu);
    if (!impl_->ensure_device_only_initialized(out_error)) {
        return false;
    }

    const auto& compiled = impl_->get_or_compile_transition_package_pipeline(*pkg, WGPUTextureFormat_RGBA8Unorm);
    if (compiled.failed || !compiled.pipeline || !compiled.bgl) {
        if (out_error) *out_error = compiled.error.empty() ? "Transition WGSL package pipeline compilation failed" : compiled.error;
        return false;
    }

    const size_t byte_count = static_cast<size_t>(width) * height * 4;

    WGPUTextureDescriptor src_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    src_desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    src_desc.dimension = WGPUTextureDimension_2D;
    src_desc.size = {width, height, 1};
    src_desc.format = WGPUTextureFormat_RGBA8Unorm;
    src_desc.mipLevelCount = 1;
    src_desc.sampleCount = 1;

    WGPUTexture tex_a = wgpuDeviceCreateTexture(impl_->device, &src_desc);
    WGPUTextureView view_a = tex_a ? wgpuTextureCreateView(tex_a, nullptr) : nullptr;
    WGPUTexture tex_b = wgpuDeviceCreateTexture(impl_->device, &src_desc);
    WGPUTextureView view_b = tex_b ? wgpuTextureCreateView(tex_b, nullptr) : nullptr;

    WGPUTextureDescriptor dst_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    dst_desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc;
    dst_desc.dimension = WGPUTextureDimension_2D;
    dst_desc.size = {width, height, 1};
    dst_desc.format = WGPUTextureFormat_RGBA8Unorm;
    dst_desc.mipLevelCount = 1;
    dst_desc.sampleCount = 1;
    WGPUTexture dst_tex = wgpuDeviceCreateTexture(impl_->device, &dst_desc);
    WGPUTextureView dst_view = dst_tex ? wgpuTextureCreateView(dst_tex, nullptr) : nullptr;

    WGPUBufferDescriptor u_desc = WGPU_BUFFER_DESCRIPTOR_INIT;
    u_desc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    u_desc.size = sizeof(TransitionPkgUniforms);
    WGPUBuffer u_buf = wgpuDeviceCreateBuffer(impl_->device, &u_desc);

    auto cleanup_temp = [&](WGPUBindGroup bg) {
        if (bg) wgpuBindGroupRelease(bg);
        if (u_buf) wgpuBufferRelease(u_buf);
        if (dst_view) wgpuTextureViewRelease(dst_view);
        if (dst_tex) wgpuTextureRelease(dst_tex);
        if (view_b) wgpuTextureViewRelease(view_b);
        if (tex_b) wgpuTextureRelease(tex_b);
        if (view_a) wgpuTextureViewRelease(view_a);
        if (tex_a) wgpuTextureRelease(tex_a);
    };

    if (!tex_a || !view_a || !tex_b || !view_b || !dst_tex || !dst_view || !u_buf) {
        cleanup_temp(nullptr);
        if (out_error) *out_error = "Failed to allocate WebGPU textures/buffers for transition package test";
        return false;
    }

    WGPUTexelCopyBufferLayout sl = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    sl.bytesPerRow = width * 4;
    sl.rowsPerImage = height;
    WGPUExtent3D se = {width, height, 1};

    WGPUTexelCopyTextureInfo copy_a = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_a.texture = tex_a;
    wgpuQueueWriteTexture(impl_->queue, &copy_a, rgba_a, byte_count, &sl, &se);

    WGPUTexelCopyTextureInfo copy_b = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_b.texture = tex_b;
    wgpuQueueWriteTexture(impl_->queue, &copy_b, rgba_b, byte_count, &sl, &se);

    const TransitionPkgUniforms u = build_transition_pkg_uniforms(*pkg, params, width, height, progress, time_sec);
    wgpuQueueWriteBuffer(impl_->queue, u_buf, 0, &u, sizeof(u));

    WGPUBindGroupEntry entries[4] = {
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT
    };
    entries[0].binding = 0; entries[0].textureView = view_a;
    entries[1].binding = 1; entries[1].textureView = view_b;
    entries[2].binding = 2; entries[2].sampler = impl_->lut_sampler;
    entries[3].binding = 3; entries[3].buffer = u_buf; entries[3].offset = 0; entries[3].size = sizeof(TransitionPkgUniforms);

    WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bgd.layout = compiled.bgl;
    bgd.entryCount = 4;
    bgd.entries = entries;
    WGPUBindGroup bg = wgpuDeviceCreateBindGroup(impl_->device, &bgd);
    if (!bg) {
        cleanup_temp(nullptr);
        if (out_error) *out_error = "Failed to create bind group for transition package test";
        return false;
    }

    const uint32_t padded_bpr = align_up(width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
    WGPUBuffer readback_buf = impl_->ensure_readback_buffer(readback_size);
    if (!readback_buf) {
        cleanup_temp(bg);
        if (out_error) *out_error = "Failed to allocate GPU readback buffer";
        return false;
    }

    WGPUCommandEncoderDescriptor ed = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
    WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(impl_->device, &ed);

    WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
    ca.view = dst_view;
    ca.loadOp = WGPULoadOp_Clear;
    ca.storeOp = WGPUStoreOp_Store;
    ca.clearValue = {0.0, 0.0, 0.0, 1.0};

    WGPURenderPassDescriptor rpd = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
    rpd.colorAttachmentCount = 1;
    rpd.colorAttachments = &ca;
    WGPURenderPassEncoder rp = wgpuCommandEncoderBeginRenderPass(enc, &rpd);
    wgpuRenderPassEncoderSetPipeline(rp, compiled.pipeline);
    wgpuRenderPassEncoderSetBindGroup(rp, 0, bg, 0, nullptr);
    wgpuRenderPassEncoderDraw(rp, 3, 1, 0, 0);
    wgpuRenderPassEncoderEnd(rp);
    wgpuRenderPassEncoderRelease(rp);

    WGPUTexelCopyTextureInfo copy_src = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    copy_src.texture = dst_tex;
    WGPUTexelCopyBufferInfo copy_dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
    copy_dst.buffer = readback_buf;
    copy_dst.layout.bytesPerRow = padded_bpr;
    copy_dst.layout.rowsPerImage = height;
    wgpuCommandEncoderCopyTextureToBuffer(enc, &copy_src, &copy_dst, &se);

    WGPUCommandBufferDescriptor cd = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
    WGPUCommandBuffer cmd = wgpuCommandEncoderFinish(enc, &cd);
    wgpuQueueSubmit(impl_->queue, 1, &cmd);
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(enc);

    out_rgba = impl_->map_readback_rgba8(readback_buf, width, height, padded_bpr);
    cleanup_temp(bg);

    if (out_rgba.size() != byte_count) {
        out_rgba.clear();
        if (out_error) *out_error = "GPU readback failed for transition package test";
        return false;
    }
    if (out_error) out_error->clear();
    return true;
}

} // namespace directcut
