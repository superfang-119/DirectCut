#include <napi.h>
#include <algorithm>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_set>

#include "openeditroom/audio_engine.hpp"
#include "openeditroom/editor_model.hpp"
#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

namespace {

struct EngineState {
    std::mutex mu;
    openeditroom::WgpuCompositor gpu;
    openeditroom::DecoderPool decoders{8};
    openeditroom::AudioEngine audio;
    openeditroom::Project project = openeditroom::Project::make_default();
    std::unordered_set<std::string> audio_loaded_assets;
    bool initialized = false;
};

EngineState& state() {
    static EngineState s;
    return s;
}

Napi::Value GetCoreInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("name", "openeditroom_core");
    obj.Set("version", "0.2.0");
    obj.Set("cppStandard", "C++20");
    obj.Set("gpuEngine", "wgpu-native + WGSL");
    obj.Set("mediaEngine", "FFmpeg 9.1 LGPL (D3D11VA/NVENC)");
    obj.Set("audioEngine", "miniaudio (WASAPI 48kHz)");
    return obj;
}

Napi::Value InitEngine(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string shader_dir = (info.Length() >= 1 && info[0].IsString())
        ? info[0].As<Napi::String>().Utf8Value()
        : "shaders";

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    auto summary = st.gpu.is_ready() ? st.gpu.summary() : st.gpu.initialize(shader_dir);
    const bool audio_ok = st.audio.is_initialized() ? true : st.audio.initialize();
    st.initialized = true;

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("gpuAvailable", summary.available);
    obj.Set("deviceName", summary.device_name);
    obj.Set("backendName", summary.backend_name);
    obj.Set("gpuError", summary.error);
    obj.Set("audioAvailable", audio_ok);
    return obj;
}

Napi::Value ProbeMedia(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected filePath string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const auto res = openeditroom::probe_media_file(path);

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("ok", res.ok);
    obj.Set("error", res.error);
    if (!res.ok) return obj;

    obj.Set("id", res.asset.id);
    obj.Set("path", res.asset.path);
    obj.Set("name", res.asset.name);
    obj.Set("kind", res.asset.kind == openeditroom::MediaKind::Audio ? "audio"
        : (res.asset.kind == openeditroom::MediaKind::Image ? "image" : "video"));
    obj.Set("duration", res.asset.duration);
    obj.Set("width", res.asset.width);
    obj.Set("height", res.asset.height);
    obj.Set("fps", res.asset.fps);
    obj.Set("hasAudio", res.asset.has_audio);
    obj.Set("videoCodec", res.video_codec);
    obj.Set("audioCodec", res.audio_codec);

    if (res.asset.has_audio || res.asset.kind == openeditroom::MediaKind::Audio) {
        const auto wf = openeditroom::extract_waveform(path, 50); // compact 50 peaks/s for fast IPC transfer
        auto arr = Napi::Float32Array::New(env, wf.rms.size());
        for (size_t i = 0; i < wf.rms.size(); ++i) arr[i] = wf.rms[i];
        obj.Set("waveformRms", arr);
        obj.Set("waveformRate", wf.peaks_per_sec);
    }
    return obj;
}

Napi::Value SetProjectJson(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);

    try {
        auto doc = openeditroom::parse_room(info[0].As<Napi::String>().Utf8Value());
        auto& st = state();
        std::lock_guard<std::mutex> lk(st.mu);
        st.project = std::move(doc.project);
        st.audio.mixer().set_project(st.project);

        // Decode audio PCM lazily for newly added audio-bearing assets.
        for (const auto& a : st.project.assets) {
            if (!a.has_audio && a.kind != openeditroom::MediaKind::Audio) continue;
            if (st.audio_loaded_assets.count(a.id)) continue;
            auto pcm = openeditroom::decode_audio_48k_stereo(a.playable_path.value_or(a.path), 600.0);
            if (!pcm.empty()) {
                st.audio.mixer().register_pcm_asset(a.id, std::move(pcm));
                st.audio_loaded_assets.insert(a.id);
            }
        }
        return Napi::Boolean::New(env, true);
    } catch (const std::exception& ex) {
        Napi::Error::New(env, ex.what()).ThrowAsJavaScriptException();
        return env.Null();
    }
}

Napi::Value RenderFrame(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const double time_sec = info.Length() >= 1 ? info[0].As<Napi::Number>().DoubleValue() : 0.0;
    const uint32_t width  = info.Length() >= 2 ? info[1].As<Napi::Number>().Uint32Value() : 960;
    const uint32_t height = info.Length() >= 3 ? info[2].As<Napi::Number>().Uint32Value() : 540;

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    auto rgba = openeditroom::render_project_frame(st.project, time_sec, width, height, st.decoders, st.gpu);
    auto buf = Napi::Buffer<uint8_t>::Copy(env, rgba.data(), rgba.size());

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("width", (width / 2) * 2);
    obj.Set("height", (height / 2) * 2);
    obj.Set("rgba", buf);
    return obj;
}

Napi::Value RenderThumbnail(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return env.Null();
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const double time_sec = info.Length() >= 2 ? info[1].As<Napi::Number>().DoubleValue() : 0.5;
    const uint32_t max_edge = info.Length() >= 3 ? info[2].As<Napi::Number>().Uint32Value() : 320;

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    openeditroom::VideoFrameRGBA f;
    if (!st.decoders.decode_frame(path, time_sec, max_edge, f)) return env.Null();

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("width", f.width);
    obj.Set("height", f.height);
    obj.Set("rgba", Napi::Buffer<uint8_t>::Copy(env, f.rgba.data(), f.rgba.size()));
    return obj;
}

Napi::Value AudioControl(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string cmd = info.Length() >= 1 ? info[0].As<Napi::String>().Utf8Value() : "poll";
    auto& st = state();

    if (cmd == "play") {
        openeditroom::PlaybackGate::shared().begin_playback();
        st.audio.play();
    } else if (cmd == "pause") {
        st.audio.pause();
        openeditroom::PlaybackGate::shared().end_playback();
    } else if (cmd == "seek" && info.Length() >= 2) {
        st.audio.seek(info[1].As<Napi::Number>().DoubleValue());
    } else if (cmd == "scrub" && info.Length() >= 2) {
        st.audio.scrub_slice(info[1].As<Napi::Number>().DoubleValue());
    } else if (cmd == "loop" && info.Length() >= 4) {
        st.audio.set_loop(
            info[1].As<Napi::Boolean>().Value(),
            info[2].As<Napi::Number>().DoubleValue(),
            info[3].As<Napi::Number>().DoubleValue()
        );
    }

    const auto snap = st.audio.meter_snapshot();
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("timelineSec", snap.timeline_sec);
    obj.Set("playing", snap.playing);
    obj.Set("peakL", snap.peak_l);
    obj.Set("peakR", snap.peak_r);
    obj.Set("rmsL", snap.rms_l);
    obj.Set("rmsR", snap.rms_r);
    obj.Set("clipped", snap.clipped);
    return obj;
}

Napi::Value ExportProjectNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsObject()) {
        Napi::TypeError::New(env, "Expected (roomJson, options)").ThrowAsJavaScriptException();
        return env.Null();
    }
    const auto doc = openeditroom::parse_room(info[0].As<Napi::String>().Utf8Value());
    const auto opts_obj = info[1].As<Napi::Object>();

    openeditroom::ExportOptions opts;
    opts.output_path = opts_obj.Get("outputPath").As<Napi::String>().Utf8Value();
    if (opts_obj.Has("format") && opts_obj.Get("format").As<Napi::String>().Utf8Value() == "wav") {
        opts.format = openeditroom::ExportFormat::Wav;
    }
    if (opts_obj.Has("codec") && opts_obj.Get("codec").As<Napi::String>().Utf8Value() == "hevc") {
        opts.codec = openeditroom::ExportCodec::Hevc;
    }
    if (opts_obj.Has("width") && opts_obj.Get("width").IsNumber())  opts.width = opts_obj.Get("width").As<Napi::Number>().Uint32Value();
    if (opts_obj.Has("height") && opts_obj.Get("height").IsNumber()) opts.height = opts_obj.Get("height").As<Napi::Number>().Uint32Value();
    if (opts_obj.Has("fps") && opts_obj.Get("fps").IsNumber())      opts.fps = opts_obj.Get("fps").As<Napi::Number>().DoubleValue();
    if (opts_obj.Has("rangeOnly") && opts_obj.Get("rangeOnly").IsBoolean()) opts.range_only = opts_obj.Get("rangeOnly").As<Napi::Boolean>().Value();

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto res = openeditroom::export_project(doc.project, st.gpu, opts);

    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", res.ok);
    out.Set("error", res.error);
    out.Set("encoder", res.video_encoder_used);
    out.Set("framesWritten", static_cast<double>(res.frames_written));
    out.Set("durationSec", res.duration_sec);
    return out;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("getCoreInfo", Napi::Function::New(env, GetCoreInfo));
    exports.Set("initEngine", Napi::Function::New(env, InitEngine));
    exports.Set("probeMedia", Napi::Function::New(env, ProbeMedia));
    exports.Set("setProjectJson", Napi::Function::New(env, SetProjectJson));
    exports.Set("renderFrame", Napi::Function::New(env, RenderFrame));
    exports.Set("renderThumbnail", Napi::Function::New(env, RenderThumbnail));
    exports.Set("audioControl", Napi::Function::New(env, AudioControl));
    exports.Set("exportProject", Napi::Function::New(env, ExportProjectNative));
    return exports;
}

} // namespace

NODE_API_MODULE(openeditroom_core, Init)
