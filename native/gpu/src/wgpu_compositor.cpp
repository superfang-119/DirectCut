#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <stdexcept>

#include <webgpu/webgpu.h>
#include <webgpu/wgpu.h>

namespace fs = std::filesystem;

namespace openeditroom {

namespace {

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
        case WGPUBackendType_D3D12:  return "D3D12";
        case WGPUBackendType_D3D11:  return "D3D11";
        case WGPUBackendType_Vulkan: return "Vulkan";
        case WGPUBackendType_Metal:  return "Metal";
        case WGPUBackendType_OpenGL: return "OpenGL";
        case WGPUBackendType_OpenGLES: return "OpenGLES";
        case WGPUBackendType_WebGPU: return "WebGPU";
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

} // namespace

struct WgpuCompositor::Impl {
    WGPUInstance instance = nullptr;
    WGPUAdapter adapter = nullptr;
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    WGPUComputePipeline grade_pipeline = nullptr;
    WGPUSampler lut_sampler = nullptr;
    GpuAdapterSummary summary;

    ~Impl() {
        if (lut_sampler)    wgpuSamplerRelease(lut_sampler);
        if (grade_pipeline) wgpuComputePipelineRelease(grade_pipeline);
        if (queue)          wgpuQueueRelease(queue);
        if (device)         wgpuDeviceRelease(device);
        if (adapter)        wgpuAdapterRelease(adapter);
        if (instance)       wgpuInstanceRelease(instance);
    }
};

WgpuCompositor::WgpuCompositor() : impl_(std::make_unique<Impl>()) {}
WgpuCompositor::~WgpuCompositor() = default;

bool WgpuCompositor::is_ready() const {
    return impl_->summary.available && impl_->device != nullptr && impl_->grade_pipeline != nullptr;
}

const GpuAdapterSummary& WgpuCompositor::summary() const {
    return impl_->summary;
}

GpuAdapterSummary WgpuCompositor::initialize(const std::string& shader_dir) {
    impl_->summary = {};

    WGPUInstanceDescriptor inst_desc = WGPU_INSTANCE_DESCRIPTOR_INIT;
    impl_->instance = wgpuCreateInstance(&inst_desc);
    if (!impl_->instance) {
        impl_->summary.error = "wgpuCreateInstance failed";
        return impl_->summary;
    }

    struct AdapterResult {
        WGPUAdapter adapter = nullptr;
        std::string error;
        bool done = false;
    } adapter_res;

    WGPURequestAdapterOptions adapter_opts = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
    adapter_opts.powerPreference = WGPUPowerPreference_HighPerformance;

    WGPURequestAdapterCallbackInfo adapter_cb = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;
    adapter_cb.mode = WGPUCallbackMode_AllowSpontaneous;
    adapter_cb.userdata1 = &adapter_res;
    adapter_cb.callback = [](WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView msg, void* ud1, void*) {
        auto* r = static_cast<AdapterResult*>(ud1);
        if (status == WGPURequestAdapterStatus_Success && adapter) {
            r->adapter = adapter;
        } else {
            r->error = from_wgpu_str(msg);
            if (r->error.empty()) r->error = "No compatible WebGPU adapter found";
        }
        r->done = true;
    };

    wgpuInstanceRequestAdapter(impl_->instance, &adapter_opts, adapter_cb);
    if (!adapter_res.adapter) {
        impl_->summary.error = adapter_res.error.empty() ? "Adapter request did not return a GPU" : adapter_res.error;
        return impl_->summary;
    }
    impl_->adapter = adapter_res.adapter;

    WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
    if (wgpuAdapterGetInfo(impl_->adapter, &info) == WGPUStatus_Success) {
        impl_->summary.device_name = from_wgpu_str(info.device);
        impl_->summary.backend_name = backend_to_string(info.backendType);
        wgpuAdapterInfoFreeMembers(info);
    }

    struct DeviceResult {
        WGPUDevice device = nullptr;
        std::string error;
        bool done = false;
    } dev_res;

    WGPUDeviceDescriptor dev_desc = WGPU_DEVICE_DESCRIPTOR_INIT;
    dev_desc.label = to_wgpu_str("OpenEditroom GPU Device");

    WGPURequestDeviceCallbackInfo dev_cb = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;
    dev_cb.mode = WGPUCallbackMode_AllowSpontaneous;
    dev_cb.userdata1 = &dev_res;
    dev_cb.callback = [](WGPURequestDeviceStatus status, WGPUDevice device, WGPUStringView msg, void* ud1, void*) {
        auto* r = static_cast<DeviceResult*>(ud1);
        if (status == WGPURequestDeviceStatus_Success && device) {
            r->device = device;
        } else {
            r->error = from_wgpu_str(msg);
            if (r->error.empty()) r->error = "wgpuAdapterRequestDevice failed";
        }
        r->done = true;
    };

    wgpuAdapterRequestDevice(impl_->adapter, &dev_desc, dev_cb);
    if (!dev_res.device) {
        impl_->summary.error = dev_res.error.empty() ? "Device request failed" : dev_res.error;
        return impl_->summary;
    }
    impl_->device = dev_res.device;
    impl_->queue = wgpuDeviceGetQueue(impl_->device);

    // Load & compile single-source WGSL shader.
    std::string wgsl_source;
    try {
        wgsl_source = load_text_file(utf8_to_path(shader_dir) / "grade_lut.wgsl");
    } catch (const std::exception& ex) {
        impl_->summary.error = ex.what();
        return impl_->summary;
    }

    WGPUShaderSourceWGSL wgsl_chain = WGPU_SHADER_SOURCE_WGSL_INIT;
    wgsl_chain.code = {wgsl_source.data(), wgsl_source.size()};

    WGPUShaderModuleDescriptor sm_desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    sm_desc.nextInChain = &wgsl_chain.chain;
    sm_desc.label = to_wgpu_str("grade_lut.wgsl");

    WGPUShaderModule shader = wgpuDeviceCreateShaderModule(impl_->device, &sm_desc);
    if (!shader) {
        impl_->summary.error = "Failed to compile grade_lut.wgsl";
        return impl_->summary;
    }

    WGPUComputePipelineDescriptor pipe_desc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
    pipe_desc.label = to_wgpu_str("OpenEditroom GradeLUT32 Pipeline");
    pipe_desc.compute.module = shader;
    pipe_desc.compute.entryPoint = to_wgpu_str("main");

    impl_->grade_pipeline = wgpuDeviceCreateComputePipeline(impl_->device, &pipe_desc);
    wgpuShaderModuleRelease(shader);
    if (!impl_->grade_pipeline) {
        impl_->summary.error = "Failed to create compute pipeline for grade_lut.wgsl";
        return impl_->summary;
    }

    WGPUSamplerDescriptor samp_desc = WGPU_SAMPLER_DESCRIPTOR_INIT;
    samp_desc.addressModeU = WGPUAddressMode_ClampToEdge;
    samp_desc.addressModeV = WGPUAddressMode_ClampToEdge;
    samp_desc.addressModeW = WGPUAddressMode_ClampToEdge;
    samp_desc.magFilter = WGPUFilterMode_Linear;
    samp_desc.minFilter = WGPUFilterMode_Linear;
    samp_desc.mipmapFilter = WGPUMipmapFilterMode_Nearest;
    samp_desc.maxAnisotropy = 1;
    impl_->lut_sampler = wgpuDeviceCreateSampler(impl_->device, &samp_desc);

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

    // 1. Create source 2D texture.
    WGPUTextureDescriptor src_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    src_desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    src_desc.dimension = WGPUTextureDimension_2D;
    src_desc.size = {width, height, 1};
    src_desc.format = WGPUTextureFormat_RGBA8Unorm;
    src_desc.mipLevelCount = 1;
    src_desc.sampleCount = 1;
    WGPUTexture src_tex = wgpuDeviceCreateTexture(impl_->device, &src_desc);
    WGPUTextureView src_view = wgpuTextureCreateView(src_tex, nullptr);

    WGPUTexelCopyTextureInfo src_copy = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    src_copy.texture = src_tex;
    WGPUTexelCopyBufferLayout src_layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    src_layout.bytesPerRow = width * 4;
    src_layout.rowsPerImage = height;
    WGPUExtent3D img_extent = {width, height, 1};
    wgpuQueueWriteTexture(impl_->queue, &src_copy, rgba8_in.data(), rgba8_in.size(), &src_layout, &img_extent);

    // 2. Bake and upload 32x32x32 RGBA8 3D LUT.
    constexpr uint32_t kLutN = 32;
    const std::vector<uint8_t> lut_bytes = grade.bake_lut32_rgba8();
    WGPUTextureDescriptor lut_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    lut_desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    lut_desc.dimension = WGPUTextureDimension_3D;
    lut_desc.size = {kLutN, kLutN, kLutN};
    lut_desc.format = WGPUTextureFormat_RGBA8Unorm;
    lut_desc.mipLevelCount = 1;
    lut_desc.sampleCount = 1;
    WGPUTexture lut_tex = wgpuDeviceCreateTexture(impl_->device, &lut_desc);
    WGPUTextureView lut_view = wgpuTextureCreateView(lut_tex, nullptr);

    WGPUTexelCopyTextureInfo lut_copy = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    lut_copy.texture = lut_tex;
    WGPUTexelCopyBufferLayout lut_layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
    lut_layout.bytesPerRow = kLutN * 4;
    lut_layout.rowsPerImage = kLutN;
    WGPUExtent3D lut_extent = {kLutN, kLutN, kLutN};
    wgpuQueueWriteTexture(impl_->queue, &lut_copy, lut_bytes.data(), lut_bytes.size(), &lut_layout, &lut_extent);

    // 3. Create output storage texture.
    WGPUTextureDescriptor dst_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    dst_desc.usage = WGPUTextureUsage_StorageBinding | WGPUTextureUsage_CopySrc;
    dst_desc.dimension = WGPUTextureDimension_2D;
    dst_desc.size = {width, height, 1};
    dst_desc.format = WGPUTextureFormat_RGBA8Unorm;
    dst_desc.mipLevelCount = 1;
    dst_desc.sampleCount = 1;
    WGPUTexture dst_tex = wgpuDeviceCreateTexture(impl_->device, &dst_desc);
    WGPUTextureView dst_view = wgpuTextureCreateView(dst_tex, nullptr);

    // 4. Bind group matching @group(0) bindings 0..3.
    WGPUBindGroupLayout bgl = wgpuComputePipelineGetBindGroupLayout(impl_->grade_pipeline, 0);
    WGPUBindGroupEntry entries[4] = {
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT,
        WGPU_BIND_GROUP_ENTRY_INIT
    };
    entries[0].binding = 0; entries[0].textureView = src_view;
    entries[1].binding = 1; entries[1].textureView = lut_view;
    entries[2].binding = 2; entries[2].sampler = impl_->lut_sampler;
    entries[3].binding = 3; entries[3].textureView = dst_view;

    WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bg_desc.layout = bgl;
    bg_desc.entryCount = 4;
    bg_desc.entries = entries;
    WGPUBindGroup bind_group = wgpuDeviceCreateBindGroup(impl_->device, &bg_desc);

    // 5. Readback staging buffer (WebGPU requires bytesPerRow to be a multiple of 256).
    const uint32_t padded_bpr = align_up(width * 4, 256);
    const uint64_t readback_size = static_cast<uint64_t>(padded_bpr) * height;
    WGPUBufferDescriptor rb_desc = WGPU_BUFFER_DESCRIPTOR_INIT;
    rb_desc.usage = WGPUBufferUsage_CopyDst | WGPUBufferUsage_MapRead;
    rb_desc.size = readback_size;
    WGPUBuffer readback_buf = wgpuDeviceCreateBuffer(impl_->device, &rb_desc);

    // 6. Encode compute dispatch + copyTextureToBuffer.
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

    // 7. Map readback buffer and poll device synchronously.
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
        wgpuDevicePoll(impl_->device, 1, nullptr);
    }

    std::vector<uint8_t> out(static_cast<size_t>(width) * height * 4);
    if (map_state.status == WGPUMapAsyncStatus_Success) {
        const auto* mapped = static_cast<const uint8_t*>(wgpuBufferGetConstMappedRange(readback_buf, 0, readback_size));
        for (uint32_t y = 0; y < height; ++y) {
            std::memcpy(out.data() + static_cast<size_t>(y) * width * 4, mapped + static_cast<size_t>(y) * padded_bpr, width * 4);
        }
        wgpuBufferUnmap(readback_buf);
    }

    // Release transient GPU handles.
    wgpuCommandBufferRelease(cmd);
    wgpuCommandEncoderRelease(encoder);
    wgpuBufferRelease(readback_buf);
    wgpuBindGroupRelease(bind_group);
    wgpuBindGroupLayoutRelease(bgl);
    wgpuTextureViewRelease(dst_view);
    wgpuTextureRelease(dst_tex);
    wgpuTextureViewRelease(lut_view);
    wgpuTextureRelease(lut_tex);
    wgpuTextureViewRelease(src_view);
    wgpuTextureRelease(src_tex);

    if (map_state.status != WGPUMapAsyncStatus_Success) {
        throw std::runtime_error("GPU readback buffer mapping failed");
    }
    return out;
}

} // namespace openeditroom
