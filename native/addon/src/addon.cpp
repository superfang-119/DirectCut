#include <napi.h>
#include <filesystem>
#include <memory>

#include "openeditroom/editor_model.hpp"
#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/room_io.hpp"

namespace {

openeditroom::WgpuCompositor& shared_gpu() {
    static openeditroom::WgpuCompositor instance;
    return instance;
}

Napi::Value GetCoreInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("name", "openeditroom_core");
    obj.Set("version", "0.1.0");
    obj.Set("cppStandard", "C++20");
    obj.Set("gpuEngine", "wgpu-native + WGSL");
    return obj;
}

Napi::Value CreateDefaultProjectJson(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    openeditroom::SavedDocument doc;
    return Napi::String::New(env, openeditroom::serialize_room(doc));
}

Napi::Value ProbeGpu(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string shader_dir = (info.Length() >= 1 && info[0].IsString())
        ? info[0].As<Napi::String>().Utf8Value()
        : "shaders";
    auto& gpu = shared_gpu();
    auto summary = gpu.is_ready() ? gpu.summary() : gpu.initialize(shader_dir);
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("available", summary.available);
    obj.Set("deviceName", summary.device_name);
    obj.Set("backendName", summary.backend_name);
    obj.Set("error", summary.error);
    return obj;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("getCoreInfo", Napi::Function::New(env, GetCoreInfo));
    exports.Set("createDefaultProjectJson", Napi::Function::New(env, CreateDefaultProjectJson));
    exports.Set("probeGpu", Napi::Function::New(env, ProbeGpu));
    return exports;
}

} // namespace

NODE_API_MODULE(openeditroom_core, Init)
