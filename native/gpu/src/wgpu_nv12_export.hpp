// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include <webgpu/webgpu.h>
#include <webgpu/wgpu.h>

#include "directcut/gpu_compositor.hpp"

namespace directcut::gpu_nv12 {

struct alignas(16) Nv12Uniforms {
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t y_stride_u32 = 0;
    uint32_t uv_offset_u32 = 0;
    float y_r = 0.0f, y_g = 0.0f, y_b = 0.0f, y_off = 16.0f;
    float u_r = 0.0f, u_g = 0.0f, u_b = 0.0f, _pad0 = 0.0f;
    float v_r = 0.0f, v_g = 0.0f, v_b = 0.0f, _pad1 = 0.0f;
};
static_assert(sizeof(Nv12Uniforms) == 64, "Nv12Uniforms must match WGSL 64-byte layout");

struct alignas(16) Nv12DecodeUniforms {
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t _pad0 = 0;
    uint32_t _pad1 = 0;
    float y_mul = 1.0f;
    float y_off = 0.0f;
    float rv = 0.0f;
    float gu = 0.0f;
    float gv = 0.0f;
    float bu = 0.0f;
    float _pad2 = 0.0f;
    float _pad3 = 0.0f;
};
static_assert(sizeof(Nv12DecodeUniforms) == 48, "Nv12DecodeUniforms must match WGSL 48-byte layout");

struct PendingNv12Decode {
    uint32_t slot = 0;
    uint32_t width = 0;
    uint32_t height = 0;
    WGPUTextureView dst_view = nullptr;
};

inline uint32_t align4(uint32_t v) { return (v + 3u) & ~3u; }

inline Nv12Uniforms make_nv12_uniforms(const Nv12OutputSpec& spec) {
    Nv12Uniforms u{};
    const uint32_t w = (spec.width / 2u) * 2u;
    const uint32_t h = (spec.height / 2u) * 2u;
    const uint32_t stride_bytes = (spec.y_stride >= w && (spec.y_stride % 4u) == 0u) ? spec.y_stride : align4(w);
    u.width = w;
    u.height = h;
    u.y_stride_u32 = stride_bytes / 4u;
    u.uv_offset_u32 = u.y_stride_u32 * h;

    // Exact ITU-R BT.709 / BT.601 RGB->YCbCr matrices matching FFmpeg libswscale.
    const double kr = spec.bt601 ? 0.299 : 0.2126;
    const double kb = spec.bt601 ? 0.114 : 0.0722;
    const double kg = 1.0 - kr - kb;
    const double y_scale = spec.full_range ? 255.0 : 219.0;
    const double c_scale = spec.full_range ? 255.0 : 224.0;
    const double u_denom = 2.0 * (1.0 - kb);
    const double v_denom = 2.0 * (1.0 - kr);

    u.y_r = static_cast<float>(y_scale * kr);
    u.y_g = static_cast<float>(y_scale * kg);
    u.y_b = static_cast<float>(y_scale * kb);
    u.y_off = spec.full_range ? 0.0f : 16.0f;

    u.u_r = static_cast<float>(c_scale * (-kr / u_denom));
    u.u_g = static_cast<float>(c_scale * (-kg / u_denom));
    u.u_b = static_cast<float>(c_scale * ((1.0 - kb) / u_denom));

    u.v_r = static_cast<float>(c_scale * ((1.0 - kr) / v_denom));
    u.v_g = static_cast<float>(c_scale * (-kg / v_denom));
    u.v_b = static_cast<float>(c_scale * (-kb / v_denom));
    return u;
}

inline Nv12DecodeUniforms make_nv12_decode_uniforms(uint32_t w, uint32_t h, int cs, bool full_range) {
    double kr = 0.2126, kb = 0.0722; // BT.709 default
    if (cs == 1) { kr = 0.299; kb = 0.114; }      // BT.601
    else if (cs == 2) { kr = 0.2627; kb = 0.0593; } // BT.2020
    const double kg = 1.0 - kr - kb;
    const double y_scale = full_range ? 1.0 : (255.0 / 219.0);
    const double c_scale = full_range ? 1.0 : (255.0 / 224.0);

    Nv12DecodeUniforms u{};
    u.width = w;
    u.height = h;
    u.y_mul = static_cast<float>(y_scale);
    u.y_off = full_range ? 0.0f : static_cast<float>(16.0 / 255.0);
    u.rv = static_cast<float>(c_scale * 2.0 * (1.0 - kr));
    u.bu = static_cast<float>(c_scale * 2.0 * (1.0 - kb));
    u.gv = static_cast<float>(-c_scale * 2.0 * kr * (1.0 - kr) / kg);
    u.gu = static_cast<float>(-c_scale * 2.0 * kb * (1.0 - kb) / kg);
    return u;
}

inline const char* embedded_nv12_decode_wgsl() {
    return R"WGSL(
struct Nv12DecodeUniforms {
    width: u32, height: u32, _pad0: u32, _pad1: u32,
    y_mul: f32, y_off: f32, rv: f32, gu: f32,
    gv: f32, bu: f32, _pad2: f32, _pad3: f32,
};
@group(0) @binding(0) var y_tex: texture_2d<f32>;
@group(0) @binding(1) var uv_tex: texture_2d<f32>;
@group(0) @binding(2) var dst_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<uniform> u: Nv12DecodeUniforms;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= u.width || gid.y >= u.height) { return; }
    let y_raw = textureLoad(y_tex, vec2<i32>(i32(gid.x), i32(gid.y)), 0).r;
    let uv_raw = textureLoad(uv_tex, vec2<i32>(i32(gid.x >> 1u), i32(gid.y >> 1u)), 0).rg;
    let yv = (y_raw - u.y_off) * u.y_mul;
    let cb = uv_raw.x - (128.0 / 255.0);
    let cr = uv_raw.y - (128.0 / 255.0);
    textureStore(dst_tex, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(
        clamp(yv + u.rv * cr, 0.0, 1.0),
        clamp(yv + u.gu * cb + u.gv * cr, 0.0, 1.0),
        clamp(yv + u.bu * cb, 0.0, 1.0),
        1.0
    ));
}
)WGSL";
}

/// Manages both RGBA8->NV12 export compute + dual-slot async readback AND NV12->RGBA8 GPU input upload.
class Nv12ExportEngine {
public:
    ~Nv12ExportEngine() { release_all(); }

    void release_all() {
        for (auto& sl : slots_) {
            if (sl.mapped_pending && sl.stage_buf && device_) {
                while (!sl.map_state->done.load(std::memory_order_acquire)) {
                    wgpuDevicePoll(device_, 1, nullptr);
                }
                if (sl.map_state->status == WGPUMapAsyncStatus_Success) {
                    wgpuBufferUnmap(sl.stage_buf);
                }
                sl.mapped_pending = false;
            }
            if (sl.stage_buf) { wgpuBufferRelease(sl.stage_buf); sl.stage_buf = nullptr; }
            if (sl.gpu_buf)   { wgpuBufferRelease(sl.gpu_buf); sl.gpu_buf = nullptr; }
            if (sl.ubuf)      { wgpuBufferRelease(sl.ubuf); sl.ubuf = nullptr; }
            sl.buf_bytes = 0;
        }
        for (auto& dsl : dec_slots_) {
            if (dsl.y_view)  { wgpuTextureViewRelease(dsl.y_view); dsl.y_view = nullptr; }
            if (dsl.uv_view) { wgpuTextureViewRelease(dsl.uv_view); dsl.uv_view = nullptr; }
            if (dsl.y_tex)   { wgpuTextureRelease(dsl.y_tex); dsl.y_tex = nullptr; }
            if (dsl.uv_tex)  { wgpuTextureRelease(dsl.uv_tex); dsl.uv_tex = nullptr; }
            if (dsl.ubuf)    { wgpuBufferRelease(dsl.ubuf); dsl.ubuf = nullptr; }
            dsl.w = 0; dsl.h = 0;
        }
        if (dec_bgl_)      { wgpuBindGroupLayoutRelease(dec_bgl_); dec_bgl_ = nullptr; }
        if (dec_pipeline_) { wgpuComputePipelineRelease(dec_pipeline_); dec_pipeline_ = nullptr; }
        if (bgl_)          { wgpuBindGroupLayoutRelease(bgl_); bgl_ = nullptr; }
        if (pipeline_)     { wgpuComputePipelineRelease(pipeline_); pipeline_ = nullptr; }
        device_ = nullptr;
        queue_ = nullptr;
        attempted_ = false;
        ready_ = false;
        dec_attempted_ = false;
        dec_ready_ = false;
    }

    bool ensure_pipeline(WGPUDevice device, WGPUQueue queue, const std::filesystem::path& shader_dir) {
        if (ready_) return true;
        if (attempted_ || !device || !queue) return false;
        attempted_ = true;
        device_ = device;
        queue_ = queue;

        const auto wgsl_path = shader_dir / "rgba_to_nv12.wgsl";
        std::ifstream ifs(wgsl_path, std::ios::binary);
        if (!ifs) return false;
        std::ostringstream oss;
        oss << ifs.rdbuf();
        const std::string src = oss.str();
        if (src.empty()) return false;

        WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
        wgsl_chain.code = {src.data(), src.size()};
        WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
        sm_desc.nextInChain = &wgsl_chain.chain;
        sm_desc.label = {"rgba_to_nv12", 12};
        WGPUShaderModule shader = wgpuDeviceCreateShaderModule(device, &sm_desc);
        if (!shader) return false;

        WGPUComputePipelineDescriptor pdesc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        pdesc.label = {"rgba_to_nv12_pipe", 17};
        pdesc.compute.module = shader;
        pdesc.compute.entryPoint = {"main", 4};
        pipeline_ = wgpuDeviceCreateComputePipeline(device, &pdesc);
        wgpuShaderModuleRelease(shader);
        if (!pipeline_) return false;

        bgl_ = wgpuComputePipelineGetBindGroupLayout(pipeline_, 0);
        if (!bgl_) {
            wgpuComputePipelineRelease(pipeline_);
            pipeline_ = nullptr;
            return false;
        }
        ready_ = true;
        return true;
    }

    bool ensure_decode_pipeline(WGPUDevice device, WGPUQueue queue, const std::filesystem::path& shader_dir) {
        if (dec_ready_) return true;
        if (dec_attempted_ || !device || !queue) return false;
        dec_attempted_ = true;
        device_ = device;
        queue_ = queue;

        std::string src;
        if (std::ifstream ifs(shader_dir / "nv12_to_rgba.wgsl", std::ios::binary); ifs) {
            std::ostringstream oss;
            oss << ifs.rdbuf();
            src = oss.str();
        }
        if (src.empty()) src = embedded_nv12_decode_wgsl();

        WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
        wgsl_chain.code = {src.data(), src.size()};
        WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
        sm_desc.nextInChain = &wgsl_chain.chain;
        sm_desc.label = {"nv12_to_rgba", 12};
        WGPUShaderModule shader = wgpuDeviceCreateShaderModule(device, &sm_desc);
        if (!shader) return false;

        WGPUComputePipelineDescriptor pdesc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        pdesc.label = {"nv12_to_rgba_pipe", 17};
        pdesc.compute.module = shader;
        pdesc.compute.entryPoint = {"main", 4};
        dec_pipeline_ = wgpuDeviceCreateComputePipeline(device, &pdesc);
        wgpuShaderModuleRelease(shader);
        if (!dec_pipeline_) return false;

        dec_bgl_ = wgpuComputePipelineGetBindGroupLayout(dec_pipeline_, 0);
        if (!dec_bgl_) {
            wgpuComputePipelineRelease(dec_pipeline_);
            dec_pipeline_ = nullptr;
            return false;
        }
        dec_ready_ = true;
        return true;
    }

    bool is_ready() const { return ready_; }

    /// Uploads packed NV12 Y + UV planes (12.44 MB on 4K vs 33.18 MB RGBA8) and queues GPU decode into `dst_view`.
    bool stage_nv12_upload(
        WGPUDevice device,
        WGPUQueue queue,
        const std::filesystem::path& shader_dir,
        const CompositeLayer& l,
        WGPUTextureView dst_view,
        std::vector<PendingNv12Decode>& pending
    ) {
        if (!l.src_nv12_y || !l.src_nv12_uv || !dst_view) return false;
        if (l.src_width < 2u || l.src_height < 2u || (l.src_width & 1u) || (l.src_height & 1u)) return false;
        if (pending.size() >= dec_slots_.size()) return false;
        if (!ensure_decode_pipeline(device, queue, shader_dir)) return false;

        const uint32_t slot_idx = static_cast<uint32_t>(pending.size());
        auto& dsl = dec_slots_[slot_idx];
        if (!ensure_decode_slot(dsl, l.src_width, l.src_height)) return false;

        // Upload Y plane (R8Unorm: w * h)
        {
            WGPUTexelCopyTextureInfo dst = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
            dst.texture = dsl.y_tex;
            WGPUTexelCopyBufferLayout lay = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
            lay.bytesPerRow = l.src_width;
            lay.rowsPerImage = l.src_height;
            WGPUExtent3D ext = {l.src_width, l.src_height, 1};
            wgpuQueueWriteTexture(queue_, &dst, l.src_nv12_y, static_cast<size_t>(l.src_width) * l.src_height, &lay, &ext);
        }
        // Upload UV plane (RG8Unorm: (w/2) * (h/2) * 2 = w * (h/2))
        {
            const uint32_t uvw = l.src_width >> 1u;
            const uint32_t uvh = l.src_height >> 1u;
            WGPUTexelCopyTextureInfo dst = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
            dst.texture = dsl.uv_tex;
            WGPUTexelCopyBufferLayout lay = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
            lay.bytesPerRow = l.src_width;
            lay.rowsPerImage = uvh;
            WGPUExtent3D ext = {uvw, uvh, 1};
            wgpuQueueWriteTexture(queue_, &dst, l.src_nv12_uv, static_cast<size_t>(l.src_width) * uvh, &lay, &ext);
        }
        const Nv12DecodeUniforms u = make_nv12_decode_uniforms(l.src_width, l.src_height, l.src_nv12_cs, l.src_nv12_full_range);
        wgpuQueueWriteBuffer(queue_, dsl.ubuf, 0, &u, sizeof(u));
        pending.push_back(PendingNv12Decode{slot_idx, l.src_width, l.src_height, dst_view});
        return true;
    }

    void encode_pending_decodes(WGPUCommandEncoder enc, const std::vector<PendingNv12Decode>& pending) {
        if (!dec_ready_ || !enc || pending.empty()) return;
        for (const auto& item : pending) {
            auto& dsl = dec_slots_[item.slot];
            WGPUBindGroupEntry entries[4] = {
                WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT,
                WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT
            };
            entries[0].binding = 0; entries[0].textureView = dsl.y_view;
            entries[1].binding = 1; entries[1].textureView = dsl.uv_view;
            entries[2].binding = 2; entries[2].textureView = item.dst_view;
            entries[3].binding = 3; entries[3].buffer = dsl.ubuf; entries[3].offset = 0; entries[3].size = sizeof(Nv12DecodeUniforms);

            WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
            bgd.layout = dec_bgl_;
            bgd.entryCount = 4;
            bgd.entries = entries;
            WGPUBindGroup bg = wgpuDeviceCreateBindGroup(device_, &bgd);
            if (!bg) continue;

            WGPUComputePassDescriptor cpd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
            WGPUComputePassEncoder cp = wgpuCommandEncoderBeginComputePass(enc, &cpd);
            wgpuComputePassEncoderSetPipeline(cp, dec_pipeline_);
            wgpuComputePassEncoderSetBindGroup(cp, 0, bg, 0, nullptr);
            wgpuComputePassEncoderDispatchWorkgroups(cp, (item.width + 7u) / 8u, (item.height + 7u) / 8u, 1u);
            wgpuComputePassEncoderEnd(cp);
            wgpuComputePassEncoderRelease(cp);
            wgpuBindGroupRelease(bg);
        }
    }

    /// Encodes RGBA8 -> NV12 compute pass and CopyBufferToBuffer into `slot_idx` (0 or 1).
    bool encode_pass(
        WGPUCommandEncoder enc,
        WGPUTextureView src_rgba_view,
        const Nv12OutputSpec& spec,
        uint32_t slot_idx
    ) {
        if (!ready_ || !enc || !src_rgba_view) return false;
        auto& sl = slots_[slot_idx & 1u];
        if (sl.mapped_pending) {
            while (!sl.map_state->done.load(std::memory_order_acquire)) {
                wgpuDevicePoll(device_, 1, nullptr);
            }
            if (sl.map_state->status == WGPUMapAsyncStatus_Success) {
                wgpuBufferUnmap(sl.stage_buf);
            }
            sl.mapped_pending = false;
        }

        const Nv12Uniforms u = make_nv12_uniforms(spec);
        if (u.width < 2u || u.height < 2u) return false;
        const uint64_t total_u32 = static_cast<uint64_t>(u.y_stride_u32) * (static_cast<uint64_t>(u.height) * 3u / 2u);
        const uint64_t req_bytes = total_u32 * 4u;
        if (!ensure_slot_buffers(sl, req_bytes)) return false;

        wgpuQueueWriteBuffer(queue_, sl.ubuf, 0, &u, sizeof(u));

        WGPUBindGroupEntry entries[3] = {
            WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT,
            WGPU_BIND_GROUP_ENTRY_INIT
        };
        entries[0].binding = 0; entries[0].textureView = src_rgba_view;
        entries[1].binding = 1; entries[1].buffer = sl.gpu_buf; entries[1].offset = 0; entries[1].size = req_bytes;
        entries[2].binding = 2; entries[2].buffer = sl.ubuf; entries[2].offset = 0; entries[2].size = sizeof(Nv12Uniforms);

        WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bgd.layout = bgl_;
        bgd.entryCount = 3;
        bgd.entries = entries;
        WGPUBindGroup bg = wgpuDeviceCreateBindGroup(device_, &bgd);
        if (!bg) return false;

        WGPUComputePassDescriptor cpd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder cp = wgpuCommandEncoderBeginComputePass(enc, &cpd);
        wgpuComputePassEncoderSetPipeline(cp, pipeline_);
        wgpuComputePassEncoderSetBindGroup(cp, 0, bg, 0, nullptr);
        const uint32_t gx = (u.y_stride_u32 + 7u) / 8u;
        const uint32_t gy = ((u.height / 2u) + 7u) / 8u;
        wgpuComputePassEncoderDispatchWorkgroups(cp, gx, gy, 1u);
        wgpuComputePassEncoderEnd(cp);
        wgpuComputePassEncoderRelease(cp);
        wgpuBindGroupRelease(bg);

        wgpuCommandEncoderCopyBufferToBuffer(enc, sl.gpu_buf, 0, sl.stage_buf, 0, req_bytes);
        sl.pending_bytes = req_bytes;
        return true;
    }

    bool begin_async_map(uint32_t slot_idx) {
        auto& sl = slots_[slot_idx & 1u];
        if (!sl.stage_buf || sl.pending_bytes == 0) return false;
        sl.map_state->done.store(false, std::memory_order_release);
        sl.map_state->status = WGPUMapAsyncStatus_Error;

        WGPUBufferMapCallbackInfo cb = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
        cb.mode = WGPUCallbackMode_AllowSpontaneous;
        cb.userdata1 = sl.map_state.get();
        cb.callback = [](WGPUMapAsyncStatus status, WGPUStringView, void* ud1, void*) {
            auto* st = static_cast<MapState*>(ud1);
            st->status = status;
            st->done.store(true, std::memory_order_release);
        };
        wgpuBufferMapAsync(sl.stage_buf, WGPUMapMode_Read, 0, sl.pending_bytes, cb);
        sl.mapped_pending = true;
        wgpuDevicePoll(device_, 0, nullptr);
        return true;
    }

    bool collect(uint32_t slot_idx, uint8_t* dst_nv12, size_t dst_bytes) {
        auto& sl = slots_[slot_idx & 1u];
        if (!sl.mapped_pending || !sl.stage_buf || !dst_nv12 || dst_bytes < sl.pending_bytes) {
            return false;
        }
        while (!sl.map_state->done.load(std::memory_order_acquire)) {
            wgpuDevicePoll(device_, 1, nullptr);
        }
        sl.mapped_pending = false;
        if (sl.map_state->status != WGPUMapAsyncStatus_Success) {
            return false;
        }
        const void* mapped = wgpuBufferGetConstMappedRange(sl.stage_buf, 0, sl.pending_bytes);
        if (!mapped) {
            wgpuBufferUnmap(sl.stage_buf);
            return false;
        }
        std::memcpy(dst_nv12, mapped, static_cast<size_t>(sl.pending_bytes));
        wgpuBufferUnmap(sl.stage_buf);
        return true;
    }

    void discard_slot(uint32_t slot_idx) {
        auto& sl = slots_[slot_idx & 1u];
        if (!sl.mapped_pending || !sl.stage_buf || !device_) return;
        while (!sl.map_state->done.load(std::memory_order_acquire)) {
            wgpuDevicePoll(device_, 1, nullptr);
        }
        if (sl.map_state->status == WGPUMapAsyncStatus_Success) {
            wgpuBufferUnmap(sl.stage_buf);
        }
        sl.mapped_pending = false;
    }

private:
    struct MapState {
        std::atomic<bool> done{false};
        WGPUMapAsyncStatus status = WGPUMapAsyncStatus_Error;
    };

    struct Slot {
        WGPUBuffer gpu_buf = nullptr;
        WGPUBuffer stage_buf = nullptr;
        WGPUBuffer ubuf = nullptr;
        uint64_t buf_bytes = 0;
        uint64_t pending_bytes = 0;
        bool mapped_pending = false;
        std::unique_ptr<MapState> map_state = std::make_unique<MapState>();
    };

    struct DecodeSlot {
        uint32_t w = 0;
        uint32_t h = 0;
        WGPUTexture y_tex = nullptr;
        WGPUTexture uv_tex = nullptr;
        WGPUTextureView y_view = nullptr;
        WGPUTextureView uv_view = nullptr;
        WGPUBuffer ubuf = nullptr;
    };

    bool ensure_decode_slot(DecodeSlot& dsl, uint32_t w, uint32_t h) {
        if (!dsl.ubuf) {
            WGPUBufferDescriptor ud = WGPU_BUFFER_DESCRIPTOR_INIT;
            ud.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
            ud.size = sizeof(Nv12DecodeUniforms);
            dsl.ubuf = wgpuDeviceCreateBuffer(device_, &ud);
            if (!dsl.ubuf) return false;
        }
        if (dsl.y_tex && dsl.uv_tex && dsl.w == w && dsl.h == h) return true;
        if (dsl.y_view)  { wgpuTextureViewRelease(dsl.y_view); dsl.y_view = nullptr; }
        if (dsl.uv_view) { wgpuTextureViewRelease(dsl.uv_view); dsl.uv_view = nullptr; }
        if (dsl.y_tex)   { wgpuTextureRelease(dsl.y_tex); dsl.y_tex = nullptr; }
        if (dsl.uv_tex)  { wgpuTextureRelease(dsl.uv_tex); dsl.uv_tex = nullptr; }
        dsl.w = 0; dsl.h = 0;

        WGPUTextureDescriptor yd = WGPU_TEXTURE_DESCRIPTOR_INIT;
        yd.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        yd.dimension = WGPUTextureDimension_2D;
        yd.size = {w, h, 1};
        yd.format = WGPUTextureFormat_R8Unorm;
        yd.mipLevelCount = 1;
        yd.sampleCount = 1;
        dsl.y_tex = wgpuDeviceCreateTexture(device_, &yd);

        WGPUTextureDescriptor uvd = yd;
        uvd.size = {w >> 1u, h >> 1u, 1};
        uvd.format = WGPUTextureFormat_RG8Unorm;
        dsl.uv_tex = wgpuDeviceCreateTexture(device_, &uvd);

        if (!dsl.y_tex || !dsl.uv_tex) {
            if (dsl.y_tex) { wgpuTextureRelease(dsl.y_tex); dsl.y_tex = nullptr; }
            if (dsl.uv_tex) { wgpuTextureRelease(dsl.uv_tex); dsl.uv_tex = nullptr; }
            return false;
        }
        dsl.y_view = wgpuTextureCreateView(dsl.y_tex, nullptr);
        dsl.uv_view = wgpuTextureCreateView(dsl.uv_tex, nullptr);
        dsl.w = w; dsl.h = h;
        return true;
    }

    bool ensure_slot_buffers(Slot& sl, uint64_t req_bytes) {
        if (!sl.ubuf) {
            WGPUBufferDescriptor ud = WGPU_BUFFER_DESCRIPTOR_INIT;
            ud.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
            ud.size = sizeof(Nv12Uniforms);
            sl.ubuf = wgpuDeviceCreateBuffer(device_, &ud);
            if (!sl.ubuf) return false;
        }
        if (sl.gpu_buf && sl.stage_buf && sl.buf_bytes >= req_bytes) return true;
        if (sl.gpu_buf)   { wgpuBufferRelease(sl.gpu_buf); sl.gpu_buf = nullptr; }
        if (sl.stage_buf) { wgpuBufferRelease(sl.stage_buf); sl.stage_buf = nullptr; }
        sl.buf_bytes = 0;

        WGPUBufferDescriptor gd = WGPU_BUFFER_DESCRIPTOR_INIT;
        gd.usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc;
        gd.size = req_bytes;
        sl.gpu_buf = wgpuDeviceCreateBuffer(device_, &gd);

        WGPUBufferDescriptor sd = WGPU_BUFFER_DESCRIPTOR_INIT;
        sd.usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead;
        sd.size = req_bytes;
        sl.stage_buf = wgpuDeviceCreateBuffer(device_, &sd);

        if (!sl.gpu_buf || !sl.stage_buf) {
            if (sl.gpu_buf)   { wgpuBufferRelease(sl.gpu_buf); sl.gpu_buf = nullptr; }
            if (sl.stage_buf) { wgpuBufferRelease(sl.stage_buf); sl.stage_buf = nullptr; }
            return false;
        }
        sl.buf_bytes = req_bytes;
        return true;
    }

    WGPUDevice device_ = nullptr;
    WGPUQueue queue_ = nullptr;
    WGPUComputePipeline pipeline_ = nullptr;
    WGPUBindGroupLayout bgl_ = nullptr;
    WGPUComputePipeline dec_pipeline_ = nullptr;
    WGPUBindGroupLayout dec_bgl_ = nullptr;
    std::array<Slot, 2> slots_{};
    std::array<DecodeSlot, 4> dec_slots_{};
    bool attempted_ = false;
    bool ready_ = false;
    bool dec_attempted_ = false;
    bool dec_ready_ = false;
};

} // namespace directcut::gpu_nv12
