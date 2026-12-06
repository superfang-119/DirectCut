#include <napi.h>
#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>

#include "openeditroom/ai_engine.hpp"
#include "openeditroom/audio_engine.hpp"
#include "openeditroom/color_grade.hpp"
#include "openeditroom/editor_model.hpp"
#include "openeditroom/fcpxml_exporter.hpp"
#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/magic_fastpath.hpp"
#include "openeditroom/mcp_engine.hpp"
#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

namespace {

struct EngineState {
    std::mutex mu;
    openeditroom::WgpuCompositor gpu;
    openeditroom::DecoderPool decoders{8};
    openeditroom::AudioEngine audio;
    openeditroom::McpEngine mcp;
    openeditroom::Project project = openeditroom::Project::make_default();
    bool initialized = false;

    // Background lazy audio loader: only decodes PCM for assets actually placed on the timeline.
    // Never acquires `mu` from worker thread so there is zero lock inversion or UI stall.
    std::mutex audio_q_mu;
    std::condition_variable audio_q_cv;
    std::deque<std::pair<std::string, std::string>> audio_q;
    std::unordered_set<std::string> audio_loaded_assets;
    std::unordered_set<std::string> audio_queued_assets;
    bool audio_stop = false;
    std::thread audio_worker;

    EngineState() : mcp(decoders, gpu) {}

    void start_audio_worker_q_locked() {
        if (audio_worker.joinable()) return;
        audio_stop = false;
        audio_worker = std::thread([this]() {
            for (;;) {
                std::pair<std::string, std::string> job;
                {
                    std::unique_lock<std::mutex> lk(audio_q_mu);
                    audio_q_cv.wait(lk, [this]() { return audio_stop || !audio_q.empty(); });
                    if (audio_stop) break;
                    job = std::move(audio_q.front());
                    audio_q.pop_front();
                }

                auto pcm = openeditroom::decode_audio_48k_stereo(job.second, 600.0);

                std::lock_guard<std::mutex> lk(audio_q_mu);
                audio_queued_assets.erase(job.first);
                if (audio_stop) break;
                if (!pcm.empty()) {
                    audio.mixer().register_pcm_asset(job.first, std::move(pcm));
                    audio_loaded_assets.insert(job.first);
                }
            }
        });
    }

    void stop_audio_loader() {
        {
            std::lock_guard<std::mutex> lk(audio_q_mu);
            audio_stop = true;
            audio_q.clear();
            audio_queued_assets.clear();
        }
        audio_q_cv.notify_all();
        if (audio_worker.joinable()) {
            audio_worker.join();
        }
    }
};

EngineState& state() {
    // Heap-allocated intentional immortal singleton: prevents Windows DllMain(DLL_PROCESS_DETACH)
    // OS loader-lock deadlocks when tearing down miniaudio WASAPI threads or Vulkan drivers on exit.
    // Explicit deterministic teardown runs early in ShutdownEngine() / N-API env cleanup hook.
    static EngineState* s = new EngineState();
    return *s;
}

void enqueue_timeline_audio_assets_locked(EngineState& st) {
    // Only decode audio for assets actually referenced by clips on the timeline (0ms overhead on import).
    std::unordered_set<std::string> used_asset_ids;
    used_asset_ids.reserve(st.project.clips.size());
    for (const auto& c : st.project.clips) {
        if (c.asset_id.has_value()) used_asset_ids.insert(*c.asset_id);
    }
    if (used_asset_ids.empty()) return;

    bool added_any = false;
    {
        std::lock_guard<std::mutex> qlk(st.audio_q_mu);
        for (const auto& a : st.project.assets) {
            if (!used_asset_ids.count(a.id)) continue;
            if (!a.has_audio && a.kind != openeditroom::MediaKind::Audio) continue;
            if (st.audio_loaded_assets.count(a.id) || st.audio_queued_assets.count(a.id)) continue;
            st.audio_queued_assets.insert(a.id);
            st.audio_q.emplace_back(a.id, a.playable_path.value_or(a.path));
            added_any = true;
        }
        if (added_any) {
            st.start_audio_worker_q_locked();
        }
    }
    if (added_any) {
        st.audio_q_cv.notify_one();
    }
}

Napi::Object probe_result_to_js(Napi::Env env, const openeditroom::MediaProbeResult& res) {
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
    return obj;
}

class ProbeBatchWorker : public Napi::AsyncWorker {
public:
    ProbeBatchWorker(Napi::Env env, std::vector<std::string> paths)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          paths_(std::move(paths)) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        const size_t n = paths_.size();
        results_.resize(n);
        if (n == 0) return;
        if (n == 1) {
            results_[0] = openeditroom::probe_media_file(paths_[0]);
            return;
        }
        const unsigned hw = std::thread::hardware_concurrency();
        const size_t num_threads = std::min<size_t>({n, 8, std::max<size_t>(2, hw ? hw : 4)});
        std::atomic<size_t> next_idx{0};
        std::vector<std::thread> workers;
        workers.reserve(num_threads);
        for (size_t t = 0; t < num_threads; ++t) {
            workers.emplace_back([&]() {
                for (;;) {
                    const size_t i = next_idx.fetch_add(1, std::memory_order_relaxed);
                    if (i >= n) break;
                    results_[i] = openeditroom::probe_media_file(paths_[i]);
                }
            });
        }
        for (auto& w : workers) w.join();
    }

    void OnOK() override {
        Napi::Env env = Env();
        Napi::Array arr = Napi::Array::New(env, results_.size());
        for (size_t i = 0; i < results_.size(); ++i) {
            arr.Set(static_cast<uint32_t>(i), probe_result_to_js(env, results_[i]));
        }
        deferred_.Resolve(arr);
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::vector<std::string> paths_;
    std::vector<openeditroom::MediaProbeResult> results_;
};

class ThumbnailJpegWorker : public Napi::AsyncWorker {
public:
    ThumbnailJpegWorker(Napi::Env env, std::string path, double time_sec, uint32_t max_edge)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          time_sec_(time_sec),
          max_edge_(max_edge) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        jpeg_ = openeditroom::render_thumbnail_jpeg(path_, time_sec_, max_edge_, 6);
    }

    void OnOK() override {
        Napi::Env env = Env();
        if (jpeg_.empty()) {
            deferred_.Resolve(env.Null());
            return;
        }
        deferred_.Resolve(Napi::Buffer<uint8_t>::Copy(env, jpeg_.data(), jpeg_.size()));
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    double time_sec_;
    uint32_t max_edge_;
    std::vector<uint8_t> jpeg_;
};

class WaveformWorker : public Napi::AsyncWorker {
public:
    WaveformWorker(Napi::Env env, std::string path, int peaks_per_sec)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          peaks_per_sec_(peaks_per_sec) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        wf_ = openeditroom::extract_waveform(path_, peaks_per_sec_);
    }

    void OnOK() override {
        Napi::Env env = Env();
        Napi::Object obj = Napi::Object::New(env);
        auto arr = Napi::Float32Array::New(env, wf_.rms.size());
        if (!wf_.rms.empty()) {
            std::memcpy(arr.Data(), wf_.rms.data(), wf_.rms.size() * sizeof(float));
        }
        obj.Set("waveformRms", arr);
        obj.Set("waveformRate", wf_.peaks_per_sec);
        deferred_.Resolve(obj);
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    int peaks_per_sec_;
    openeditroom::WaveformData wf_;
};

class AnalyzeMediaWorker : public Napi::AsyncWorker {
public:
    AnalyzeMediaWorker(Napi::Env env, std::string path, std::string kind)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          kind_(std::move(kind)) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        if (kind_ == "audio") {
            auto m = openeditroom::analyze_music_file(path_, true);
            if (!m.has_value()) {
                result_json_ = R"({"ok":false})";
                return;
            }
            nlohmann::json j = {
                {"ok", true},
                {"kind", "audio"},
                {"bpm", m->bpm},
                {"beatCount", m->beats.size()},
                {"barPhase", m->bar_phase}
            };
            result_json_ = j.dump();
            return;
        }
        openeditroom::DecoderPool local_decoders{2};
        const auto mk = (kind_ == "image") ? openeditroom::MediaKind::Image : openeditroom::MediaKind::Video;
        auto ca = openeditroom::analyze_clip_file(path_, mk, local_decoders, true);
        if (!ca.has_value()) {
            result_json_ = R"({"ok":false})";
            return;
        }
        const auto moments = openeditroom::find_best_moments(*ca, ca->duration, 2.0, 5);
        nlohmann::json mj = nlohmann::json::array();
        for (const auto& m : moments) mj.push_back({{"start", m.start}, {"end", m.end}, {"score", m.score}});
        nlohmann::json j = {{"ok", true}, {"kind", kind_}, {"samples", ca->samples.size()}, {"bestMoments", mj}};
        result_json_ = j.dump();
    }

    void OnOK() override {
        deferred_.Resolve(Napi::String::New(Env(), result_json_));
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    std::string kind_;
    std::string result_json_;
};

Napi::Value GetCoreInfo(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("name", "openeditroom_core");
    obj.Set("version", "1.0.0");
    obj.Set("cppStandard", "C++20");
    obj.Set("gpuEngine", "wgpu-native + WGSL");
    obj.Set("mediaEngine", "FFmpeg 9.1 LGPL (D3D11VA/NVENC)");
    obj.Set("audioEngine", "miniaudio (WASAPI 48kHz)");
    obj.Set("mcpTools", static_cast<uint32_t>(openeditroom::McpEngine::tool_definitions().size()));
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

Napi::Value ShutdownEngine(const Napi::CallbackInfo& info) {
    auto& st = state();
    st.stop_audio_loader();
    std::lock_guard<std::mutex> lk(st.mu);
    st.audio.shutdown();
    st.decoders.clear();
    st.initialized = false;
    return Napi::Boolean::New(info.Env(), true);
}

Napi::Value ProbeMedia(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected filePath string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const auto res = openeditroom::probe_media_file(path);
    return probe_result_to_js(env, res);
}

Napi::Value ProbeMediaBatchAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsArray()) {
        Napi::TypeError::New(env, "Expected string[] filePaths").ThrowAsJavaScriptException();
        return env.Null();
    }
    const auto arr = info[0].As<Napi::Array>();
    std::vector<std::string> paths;
    paths.reserve(arr.Length());
    for (uint32_t i = 0; i < arr.Length(); ++i) {
        const auto v = arr.Get(i);
        if (v.IsString()) paths.push_back(v.As<Napi::String>().Utf8Value());
    }
    auto* worker = new ProbeBatchWorker(env, std::move(paths));
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value RenderThumbnailJpegAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected filePath string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const double time_sec = (info.Length() >= 2 && info[1].IsNumber()) ? info[1].As<Napi::Number>().DoubleValue() : 0.5;
    const uint32_t max_edge = (info.Length() >= 3 && info[2].IsNumber()) ? info[2].As<Napi::Number>().Uint32Value() : 240;
    auto* worker = new ThumbnailJpegWorker(env, path, time_sec, max_edge);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value ExtractWaveformAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected filePath string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const int peaks_per_sec = (info.Length() >= 2 && info[1].IsNumber()) ? info[1].As<Napi::Number>().Int32Value() : 50;
    auto* worker = new WaveformWorker(env, path, peaks_per_sec);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value AnalyzeMediaAsyncNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected filePath string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const std::string kind = (info.Length() >= 2 && info[1].IsString())
        ? info[1].As<Napi::String>().Utf8Value() : "video";
    auto* worker = new AnalyzeMediaWorker(env, path, kind);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value SetProjectJson(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);

    try {
        auto doc = openeditroom::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string title = (info.Length() >= 2 && info[1].IsString())
            ? info[1].As<Napi::String>().Utf8Value() : "Untitled";
        const std::string file_path = (info.Length() >= 3 && info[2].IsString())
            ? info[2].As<Napi::String>().Utf8Value() : "";

        auto& st = state();
        std::lock_guard<std::mutex> lk(st.mu);
        st.project = std::move(doc.project);
        st.audio.mixer().set_project(st.project);
        st.mcp.load_project(st.project, title, file_path);
        enqueue_timeline_audio_assets_locked(st);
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
    st.mcp.set_playhead(snap.timeline_sec, snap.playing);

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
    if (opts_obj.Has("targetLufs") && opts_obj.Get("targetLufs").IsNumber()) {
        opts.target_lufs = std::clamp(opts_obj.Get("targetLufs").As<Napi::Number>().DoubleValue(), -40.0, -5.0);
    }
    if (opts_obj.Has("reframeX") && opts_obj.Get("reframeX").IsNumber()) {
        opts.reframe_x = std::clamp(opts_obj.Get("reframeX").As<Napi::Number>().DoubleValue(), 0.0, 1.0);
    }
    if (opts_obj.Has("reframeY") && opts_obj.Get("reframeY").IsNumber()) {
        opts.reframe_y = std::clamp(opts_obj.Get("reframeY").As<Napi::Number>().DoubleValue(), 0.0, 1.0);
    }
    if (opts_obj.Has("upscaleFsr1") && opts_obj.Get("upscaleFsr1").IsBoolean()) {
        opts.upscale_fsr1 = opts_obj.Get("upscaleFsr1").As<Napi::Boolean>().Value();
    }

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto res = openeditroom::export_project(doc.project, st.gpu, opts);

    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", res.ok);
    out.Set("error", res.error);
    out.Set("encoder", res.video_encoder_used);
    out.Set("framesWritten", static_cast<double>(res.frames_written));
    out.Set("durationSec", res.duration_sec);
    if (res.measured_lufs.has_value()) out.Set("measuredLufs", *res.measured_lufs);
    if (res.true_peak_dbtp.has_value()) out.Set("truePeakDbtp", *res.true_peak_dbtp);
    return out;
}

Napi::Value ExportFcpxmlNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 3 || !info[0].IsString() || !info[1].IsString() || !info[2].IsString()) {
        Napi::TypeError::New(env, "Expected (roomJson, title, outputPath)").ThrowAsJavaScriptException();
        return env.Null();
    }
    Napi::Object out = Napi::Object::New(env);
    try {
        const auto doc = openeditroom::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string title = info[1].As<Napi::String>().Utf8Value();
        const std::string output_path = info[2].As<Napi::String>().Utf8Value();
        std::string err;
        const bool ok = openeditroom::export_fcpxml_1_10(doc.project, title, output_path, &err);
        out.Set("ok", ok);
        out.Set("error", err);
        out.Set("outputPath", output_path);
    } catch (const std::exception& ex) {
        out.Set("ok", false);
        out.Set("error", ex.what());
    }
    return out;
}

Napi::Value ComputeFrameHistogram64(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const double time_sec = (info.Length() >= 1 && info[0].IsNumber()) ? info[0].As<Napi::Number>().DoubleValue() : 0.0;
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto rgba = openeditroom::render_project_frame(st.project, time_sec, 320, 180, st.decoders, st.gpu);
    const auto bins = openeditroom::compute_histogram_64(rgba.data(), 320, 180);
    auto arr = Napi::Float32Array::New(env, 64);
    for (size_t i = 0; i < 64; ++i) arr[i] = bins[i];
    return arr;
}

Napi::Value GetBuiltInLooks(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const auto looks = openeditroom::ColorGrade::built_in_looks();
    auto arr = Napi::Array::New(env, looks.size());
    for (size_t i = 0; i < looks.size(); ++i) arr.Set(static_cast<uint32_t>(i), Napi::String::New(env, looks[i]));
    return arr;
}

Napi::Value McpDispatch(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected JSON-RPC string").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string body = info[0].As<Napi::String>().Utf8Value();
    const std::string client_name = (info.Length() >= 2 && info[1].IsString())
        ? info[1].As<Napi::String>().Utf8Value() : "Agent";
    const std::string draft_token = (info.Length() >= 3 && info[2].IsString())
        ? info[2].As<Napi::String>().Utf8Value() : "";

    nlohmann::json req;
    try {
        req = nlohmann::json::parse(body);
    } catch (...) {
        Napi::Object obj = Napi::Object::New(env);
        obj.Set("parseError", true);
        obj.Set("responseJson", openeditroom::McpEngine::jsonrpc_error(nullptr, -32700, "Parse error").dump());
        return obj;
    }

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto res = st.mcp.dispatch_jsonrpc(req, client_name, draft_token);

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("parseError", false);
    obj.Set("isNotification", res.is_notification);
    obj.Set("responseJson", res.is_notification ? "" : res.response.dump());
    obj.Set("liveProjectMutated", res.live_project_mutated);
    obj.Set("playbackChanged", res.playback_changed);
    obj.Set("playbackAction", res.playback_action);
    obj.Set("playbackTime", res.playback_time);
    obj.Set("uiChanged", res.ui_changed);
    if (res.ui_changed) {
        obj.Set("uiPatchJson", res.ui_patch.dump());
    }
    obj.Set("projectMetaChanged", res.project_meta_changed);
    if (res.project_meta_changed) {
        obj.Set("projectTitle", res.project_title);
        obj.Set("projectFilePath", res.project_file_path);
    }

    if (res.live_project_mutated) {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
        obj.Set("updatedRoomJson", st.mcp.serialize_project_json());
    }

    if (req.is_object() && req.value("method", "") == "tools/call" && req.contains("params") && req["params"].is_object()) {
        const std::string tname = req["params"].value("name", "");
        const nlohmann::json targs = req["params"].contains("arguments") && req["params"]["arguments"].is_object()
            ? req["params"]["arguments"] : nlohmann::json::object();
        if (!tname.empty()) {
            auto sw = openeditroom::describe_swarm_event_for_tool(client_name, tname, targs);
            sw["draft"] = !draft_token.empty();
            obj.Set("swarmEventJson", sw.dump());
        }
    }
    return obj;
}

Napi::Value SyncUiStateNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
    try {
        auto j = nlohmann::json::parse(info[0].As<Napi::String>().Utf8Value());
        auto& st = state();
        st.mcp.set_ui_state_from_host(j);
        return Napi::Boolean::New(env, true);
    } catch (...) {
        return Napi::Boolean::New(env, false);
    }
}

Napi::Value SetSamplesDirNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
    auto& st = state();
    st.mcp.set_samples_dir(info[0].As<Napi::String>().Utf8Value());
    return Napi::Boolean::New(env, true);
}

Napi::Value McpToolList(const Napi::CallbackInfo& info) {
    return Napi::String::New(info.Env(), openeditroom::McpEngine::tool_definitions().dump());
}

Napi::Value AnalyzeMediaNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return env.Null();
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const std::string kind = (info.Length() >= 2 && info[1].IsString())
        ? info[1].As<Napi::String>().Utf8Value() : "video";

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    if (kind == "audio") {
        auto m = openeditroom::analyze_music_file(path, true);
        if (!m.has_value()) return Napi::String::New(env, R"({"ok":false})");
        nlohmann::json j = {
            {"ok", true},
            {"kind", "audio"},
            {"bpm", m->bpm},
            {"beatCount", m->beats.size()},
            {"barPhase", m->bar_phase}
        };
        return Napi::String::New(env, j.dump());
    }
    const auto mk = (kind == "image") ? openeditroom::MediaKind::Image : openeditroom::MediaKind::Video;
    auto ca = openeditroom::analyze_clip_file(path, mk, st.decoders, true);
    if (!ca.has_value()) return Napi::String::New(env, R"({"ok":false})");
    const auto moments = openeditroom::find_best_moments(*ca, ca->duration, 2.0, 5);
    nlohmann::json mj = nlohmann::json::array();
    for (const auto& m : moments) mj.push_back({{"start", m.start}, {"end", m.end}, {"score", m.score}});
    nlohmann::json j = {{"ok", true}, {"kind", kind}, {"samples", ca->samples.size()}, {"bestMoments", mj}};
    return Napi::String::New(env, j.dump());
}

Napi::Value AutoEditNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto res = st.mcp.call_tool("auto_edit", nlohmann::json::object(), "OpenEditroomUI", "");
    const bool is_err = res.value("isError", false);
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", !is_err);
    if (is_err) {
        const std::string msg = (res.contains("content") && res["content"].is_array() && !res["content"].empty())
            ? res["content"][0].value("text", "Auto edit failed") : "Auto edit failed";
        out.Set("error", msg);
    } else {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
        out.Set("roomJson", st.mcp.serialize_project_json());
    }
    return out;
}

Napi::Value SearchMediaNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string shows = (info.Length() >= 1 && info[0].IsString()) ? info[0].As<Napi::String>().Utf8Value() : "";
    const std::string said = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    nlohmann::json args = nlohmann::json::object();
    if (!shows.empty()) args["shows"] = shows;
    if (!said.empty()) args["said"] = said;
    const auto res = st.mcp.call_tool("search_media", args, "OpenEditroomUI", "");
    const std::string txt = (res.contains("content") && res["content"].is_array() && !res["content"].empty())
        ? res["content"][0].value("text", "{}") : "{}";
    return Napi::String::New(env, txt);
}

Napi::Value PlanMagicFastPathNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        return Napi::String::New(env, R"({"matched":false})");
    }
    const std::string prompt = info[0].As<Napi::String>().Utf8Value();
    openeditroom::MagicContext ctx;
    if (info.Length() >= 2 && info[1].IsNumber()) ctx.playhead = info[1].As<Napi::Number>().DoubleValue();
    if (info.Length() >= 3 && info[2].IsString()) ctx.selected_clip_id = info[2].As<Napi::String>().Utf8Value();

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto plan = openeditroom::plan_magic_fast_path(st.project, prompt, ctx);

    nlohmann::json steps = nlohmann::json::array();
    for (const auto& s : plan.steps) {
        steps.push_back({
            {"tool", s.tool},
            {"arguments", s.arguments},
            {"swarmZone", s.swarm_zone},
            {"swarmLabel", s.swarm_label}
        });
    }
    nlohmann::json out = {
        {"matched", plan.matched},
        {"route", plan.route},
        {"summary", plan.summary},
        {"mutatesProject", plan.mutates_project},
        {"steps", steps},
        {"resolvedMentions", plan.resolved_mentions}
    };
    return Napi::String::New(env, out.dump());
}

Napi::Value OpenDraftNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    return Napi::String::New(env, st.mcp.open_draft());
}

Napi::Value ComputeDraftDiffNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::String::New(env, "{}");
    const std::string tok = info[0].As<Napi::String>().Utf8Value();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    return Napi::String::New(env, st.mcp.compute_draft_diff(tok).dump());
}

Napi::Value CommitDraftNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object out = Napi::Object::New(env);
    if (info.Length() < 1 || !info[0].IsString()) {
        out.Set("ok", false);
        return out;
    }
    const std::string tok = info[0].As<Napi::String>().Utf8Value();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const bool ok = st.mcp.commit_draft(tok);
    out.Set("ok", ok);
    if (ok) {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
        out.Set("updatedRoomJson", st.mcp.serialize_project_json());
    }
    return out;
}

Napi::Value DiscardDraftNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
    const std::string tok = info[0].As<Napi::String>().Utf8Value();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    st.mcp.close_draft(tok);
    return Napi::Boolean::New(env, true);
}

Napi::Value DescribeSwarmEventNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string client = (info.Length() >= 1 && info[0].IsString()) ? info[0].As<Napi::String>().Utf8Value() : "Magic AI";
    const std::string tool = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    nlohmann::json args = nlohmann::json::object();
    if (info.Length() >= 3 && info[2].IsString()) {
        try { args = nlohmann::json::parse(info[2].As<Napi::String>().Utf8Value()); } catch (...) {}
    }
    return Napi::String::New(env, openeditroom::describe_swarm_event_for_tool(client, tool, args).dump());
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("getCoreInfo", Napi::Function::New(env, GetCoreInfo));
    exports.Set("initEngine", Napi::Function::New(env, InitEngine));
    exports.Set("shutdownEngine", Napi::Function::New(env, ShutdownEngine));
    exports.Set("probeMedia", Napi::Function::New(env, ProbeMedia));
    exports.Set("probeMediaBatchAsync", Napi::Function::New(env, ProbeMediaBatchAsync));
    exports.Set("renderThumbnailJpegAsync", Napi::Function::New(env, RenderThumbnailJpegAsync));
    exports.Set("extractWaveformAsync", Napi::Function::New(env, ExtractWaveformAsync));
    exports.Set("analyzeMediaAsync", Napi::Function::New(env, AnalyzeMediaAsyncNative));

    // Also stop background audio loader & WASAPI audio threads cleanly before Node tears down the environment.
    env.AddCleanupHook([]() {
        auto& st = state();
        st.stop_audio_loader();
        st.audio.shutdown();
        st.decoders.clear();
    });
    exports.Set("setProjectJson", Napi::Function::New(env, SetProjectJson));
    exports.Set("renderFrame", Napi::Function::New(env, RenderFrame));
    exports.Set("renderThumbnail", Napi::Function::New(env, RenderThumbnail));
    exports.Set("audioControl", Napi::Function::New(env, AudioControl));
    exports.Set("exportProject", Napi::Function::New(env, ExportProjectNative));
    exports.Set("exportFcpxml", Napi::Function::New(env, ExportFcpxmlNative));
    exports.Set("computeFrameHistogram64", Napi::Function::New(env, ComputeFrameHistogram64));
    exports.Set("getBuiltInLooks", Napi::Function::New(env, GetBuiltInLooks));
    exports.Set("mcpDispatch", Napi::Function::New(env, McpDispatch));
    exports.Set("mcpToolList", Napi::Function::New(env, McpToolList));
    exports.Set("syncUiState", Napi::Function::New(env, SyncUiStateNative));
    exports.Set("setSamplesDir", Napi::Function::New(env, SetSamplesDirNative));
    exports.Set("analyzeMedia", Napi::Function::New(env, AnalyzeMediaNative));
    exports.Set("autoEdit", Napi::Function::New(env, AutoEditNative));
    exports.Set("searchMedia", Napi::Function::New(env, SearchMediaNative));
    exports.Set("planMagicFastPath", Napi::Function::New(env, PlanMagicFastPathNative));
    exports.Set("openDraft", Napi::Function::New(env, OpenDraftNative));
    exports.Set("computeDraftDiff", Napi::Function::New(env, ComputeDraftDiffNative));
    exports.Set("commitDraft", Napi::Function::New(env, CommitDraftNative));
    exports.Set("discardDraft", Napi::Function::New(env, DiscardDraftNative));
    exports.Set("describeSwarmEvent", Napi::Function::New(env, DescribeSwarmEventNative));
    return exports;
}

} // namespace

NODE_API_MODULE(openeditroom_core, Init)
