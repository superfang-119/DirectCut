#include <napi.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "directcut/ai_engine.hpp"
#include "directcut/audio_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/color_grade.hpp"
#include "directcut/editor_model.hpp"
#include "directcut/fcpxml_exporter.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/magic_fastpath.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/project_health.hpp"
#include "directcut/room_io.hpp"
#include "directcut/shared_frame_ring.hpp"
#include "directcut/text_renderer.hpp"

namespace {

struct EngineState {
    std::mutex mu;
    directcut::WgpuCompositor gpu;
    directcut::DecoderPool decoders{8};
    directcut::DualPreloadDecoder preloader;
    directcut::AudioEngine audio;
    directcut::McpEngine mcp;
    directcut::Project project = directcut::Project::make_default();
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

    // Guards PlaybackGate begin/end against redundant play/pause calls.
    std::atomic<bool> playback_gate_held{false};

    // Tracks in-flight N-API AsyncWorkers so ShutdownEngine drains active FFmpeg/GPU tasks before clearing pools.
    std::atomic<bool> shutting_down{false};
    std::atomic<int> active_workers{0};

    // Active cancellable export job tokens (jobId -> cancel_flag).
    std::mutex export_cancel_mu;
    std::unordered_map<std::string, std::shared_ptr<std::atomic<bool>>> export_cancel_flags;

    // Persistent OS dual-slot SharedFrameRing for zero-intermediate-allocation preview transport (v1.7.0).
    // Wrapped in shared_ptr so in-flight N-API workers safely hold their slot even across resize/shutdown.
    struct SharedPreviewRingHandle {
        directcut::SharedFrameRing ring;
        std::array<std::atomic<bool>, 2> slot_in_flight{};
        uint32_t capacity_bytes = 0;
        SharedPreviewRingHandle() {
            slot_in_flight[0].store(false, std::memory_order_relaxed);
            slot_in_flight[1].store(false, std::memory_order_relaxed);
        }
    };
    std::mutex preview_ring_mu;
    std::shared_ptr<SharedPreviewRingHandle> preview_ring_handle;
    std::atomic<bool> use_hdr16f_preview{false};
    std::atomic<uint64_t> preview_frames_rendered{0};
    std::atomic<uint64_t> preview_shared_ring_frames{0};
    std::atomic<uint64_t> preview_hdr16f_frames{0};
    std::atomic<uint64_t> preview_total_compose_us{0};
    std::atomic<uint64_t> preview_last_compose_us{0};
    std::atomic<int> preview_last_transport_mode{0}; // 0=staging_ring_zero_alloc, 1=shared_ring

    std::shared_ptr<SharedPreviewRingHandle> ensure_preview_ring_locked(uint32_t width, uint32_t height) {
        const uint32_t need_bytes = width * height * 4u;
        if (preview_ring_handle && preview_ring_handle->ring.is_open() && preview_ring_handle->capacity_bytes >= need_bytes) {
            return preview_ring_handle;
        }
        const uint32_t alloc_w = std::max<uint32_t>(width, 1280u);
        const uint32_t alloc_h = std::max<uint32_t>(height, 720u);
        auto next = std::make_shared<SharedPreviewRingHandle>();
        const std::string ring_name = "preview_" + directcut::generate_uuid().substr(0, 12);
        if (next->ring.create(ring_name, alloc_w, alloc_h, 4u)) {
            next->capacity_bytes = next->ring.slot_capacity_bytes();
            preview_ring_handle = next;
            return preview_ring_handle;
        }
        return nullptr;
    }

    void close_preview_ring() {
        std::lock_guard<std::mutex> lk(preview_ring_mu);
        preview_ring_handle.reset();
    }

    void cancel_all_exports() {
        std::lock_guard<std::mutex> lk(export_cancel_mu);
        for (auto& [_, flag] : export_cancel_flags) {
            if (flag) flag->store(true, std::memory_order_release);
        }
    }

    nlohmann::json build_preview_transport_json() {
        const auto ring_stats = gpu.staging_ring_stats();
        const auto tex_cap = gpu.probe_shared_texture_support();
        const uint64_t frames = preview_frames_rendered.load(std::memory_order_relaxed);
        const uint64_t total_us = preview_total_compose_us.load(std::memory_order_relaxed);
        const uint64_t last_us = preview_last_compose_us.load(std::memory_order_relaxed);
        const double avg_ms = frames > 0 ? (static_cast<double>(total_us) / 1000.0 / static_cast<double>(frames)) : 0.0;
        const double last_ms = static_cast<double>(last_us) / 1000.0;

        bool shared_open = false;
        std::string shared_name;
        uint64_t shared_seq = 0;
        {
            std::lock_guard<std::mutex> rlk(preview_ring_mu);
            if (preview_ring_handle && preview_ring_handle->ring.is_open()) {
                shared_open = true;
                shared_name = preview_ring_handle->ring.name();
                shared_seq = preview_ring_handle->ring.latest_seq();
            }
        }

        return {
            {"transportMode", preview_last_transport_mode.load(std::memory_order_relaxed) == 1 ? "shared_ring" : "staging_ring_zero_alloc"},
            {"stagingRingAllocs", ring_stats.allocations},
            {"stagingRingReuses", ring_stats.reuses},
            {"stagingSlotBytes", ring_stats.slot_bytes},
            {"stagingRingSlots", ring_stats.ring_slots},
            {"sharedRingAvailable", shared_open},
            {"sharedRingName", shared_name},
            {"sharedRingSeq", shared_seq},
            {"sharedTextureSupport", tex_cap.supported},
            {"sharedTextureInfo", {
                {"supported", tex_cap.supported},
                {"backend", tex_cap.backend},
                {"handleKind", tex_cap.handle_kind},
                {"deviceName", tex_cap.device_name},
                {"reason", tex_cap.reason}
            }},
            {"useHdr16fPreview", use_hdr16f_preview.load(std::memory_order_acquire)},
            {"hdr16fReady", gpu.is_hdr16f_ready()},
            {"framesRendered", frames},
            {"sharedRingFrames", preview_shared_ring_frames.load(std::memory_order_relaxed)},
            {"hdr16fFrames", preview_hdr16f_frames.load(std::memory_order_relaxed)},
            {"lastComposeMs", std::round(last_ms * 100.0) / 100.0},
            {"avgComposeMs", std::round(avg_ms * 100.0) / 100.0},
            {"activeDecoders", decoders.active_decoder_count()},
            {"peakDecoders", decoders.peak_decoder_count()}
        };
    }

    EngineState() : mcp(decoders, gpu) {
        // Lock-free telemetry bridge for MCP tool #69 `get_telemetry` (never acquires EngineState::mu).
        directcut::McpTelemetryHooks hooks;
        hooks.get_audio_meters = [this]() -> directcut::AudioMeterSnapshot {
            return audio.meter_snapshot();
        };
        hooks.get_preview_transport = [this]() -> nlohmann::json {
            return build_preview_transport_json();
        };
        hooks.set_hdr16f_preview = [this](bool enabled) -> bool {
            use_hdr16f_preview.store(enabled, std::memory_order_release);
            return use_hdr16f_preview.load(std::memory_order_acquire);
        };
        mcp.set_telemetry_hooks(std::move(hooks));
    }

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

                auto pcm = directcut::decode_audio_48k_stereo(job.second, 600.0);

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

struct WorkerFlightGuard {
    EngineState& st;
    bool ok = false;
    explicit WorkerFlightGuard(EngineState& s) : st(s) {
        if (st.shutting_down.load(std::memory_order_acquire)) return;
        st.active_workers.fetch_add(1, std::memory_order_acq_rel);
        if (st.shutting_down.load(std::memory_order_acquire)) {
            st.active_workers.fetch_sub(1, std::memory_order_acq_rel);
            return;
        }
        ok = true;
    }
    ~WorkerFlightGuard() {
        if (ok) {
            st.active_workers.fetch_sub(1, std::memory_order_acq_rel);
        }
    }
    bool acquired() const { return ok; }
};

Napi::Buffer<uint8_t> make_owned_buffer(Napi::Env env, std::vector<uint8_t>&& vec) {
    if (vec.empty()) {
        return Napi::Buffer<uint8_t>::New(env, 0);
    }
    // Electron enables V8 Memory Cage / Sandbox (napi_no_external_buffers_allowed),
    // so always allocate inside the V8 cage via Buffer::Copy and immediately release the C++ vector.
    auto buf = Napi::Buffer<uint8_t>::Copy(env, vec.data(), vec.size());
    std::vector<uint8_t>{}.swap(vec);
    return buf;
}

bool is_readonly_mcp_tool(const std::string& name, const nlohmann::json& args) {
    static const std::unordered_set<std::string> kPureReadOnly = {
        "get_project", "list_media", "list_looks", "analyze_media",
        "get_transcript", "look_at_media", "get_frame", "export_status",
        "search_media", "get_histogram", "measure_loudness",
        "get_workspace_state", "get_scopes",
        "get_telemetry", "manage_shortcuts", "app_updater",
        "verify_export_qa", "view_contact_sheet"
    };
    if (kPureReadOnly.count(name) > 0) return true;
    std::string act = args.value("action", "");
    for (char& ch : act) {
        if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (name == "case_library" && act == "list") return true;
    if (name == "model_manager") {
        if (act == "list" || act == "status" || act == "set_mirror" || act == "set_onnx_runtime") return true;
    }
    if (name == "organize_media" && act == "list_watched") return true;
    if (name == "magic_director") {
        if (act == "get_config" || act == "set_config" || act == "plan") return true;
        if (act == "compile_slots" && !args.value("execute", false)) return true;
    }
    if (name == "manage_tabs") {
        if (act == "list" || act == "list_recovery" || act == "clear_recovery") return true;
    }
    if (name == "draft_session") {
        if (act == "list" || act == "diff") return true;
    }
    if (name == "script_edit" && (act == "read" || act == "plan")) return true;
    if (name == "transcript_edit" && (act == "get_words" || args.value("dry_run", false))) return true;
    if (name == "manage_versions" && act == "list") return true;
    if (name == "project_health_check" && !args.value("auto_fix", false)) return true;
    if (name == "remove_silences" && args.value("dry_run", false)) return true;
    if (name == "set_captions" && act == "list_presets") return true;
    if (name == "set_fx_stack" && (act == "list_presets" || act == "get")) return true;
    if (name == "manage_keyframes" && (act == "get" || act == "evaluate")) return true;
    if (name == "apply_layout_and_reframe" && (act == "list_layouts" || (act == "auto_reframe" && args.value("dry_run", false)))) return true;
    if (name == "track_and_safe_zones" && (act == "analyze_safe_zones" || ((act == "apply_caption_avoidance" || act == "place_in_safe_zone" || act == "track_object") && args.value("dry_run", false)))) return true;
    if (name == "multicam_edit" && act == "list_groups") return true;
    if (name == "ffmpeg_filter" && (act == "inspect_capabilities" || act == "list_presets")) return true;
    return false;
}

void enqueue_timeline_audio_assets_locked(EngineState& st) {
    // Only decode audio for assets actually referenced by clips on the timeline (0ms overhead on import).
    std::unordered_set<std::string> used_asset_ids;
    used_asset_ids.reserve(st.project.clips.size());
    for (const auto& c : st.project.clips) {
        if (c.asset_id.has_value()) used_asset_ids.insert(*c.asset_id);
    }
    std::unordered_set<std::string> project_asset_ids = used_asset_ids;
    for (const auto& a : st.project.assets) project_asset_ids.insert(a.id);

    bool added_any = false;
    {
        std::lock_guard<std::mutex> qlk(st.audio_q_mu);
        // Prune stale loaded-asset markers when switching projects so AudioMixerCore LRU eviction stays consistent.
        if (!project_asset_ids.empty()) {
            for (auto it = st.audio_loaded_assets.begin(); it != st.audio_loaded_assets.end(); ) {
                if (!project_asset_ids.count(*it)) it = st.audio_loaded_assets.erase(it);
                else ++it;
            }
        }
        if (used_asset_ids.empty()) return;
        for (const auto& a : st.project.assets) {
            if (!used_asset_ids.count(a.id)) continue;
            if (!a.has_audio && a.kind != directcut::MediaKind::Audio) continue;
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

Napi::Object probe_result_to_js(Napi::Env env, const directcut::MediaProbeResult& res) {
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("ok", res.ok);
    obj.Set("error", res.error);
    if (!res.ok) return obj;

    obj.Set("id", res.asset.id);
    obj.Set("path", res.asset.path);
    obj.Set("name", res.asset.name);
    obj.Set("kind", res.asset.kind == directcut::MediaKind::Audio ? "audio"
        : (res.asset.kind == directcut::MediaKind::Image ? "image" : "video"));
    obj.Set("duration", res.asset.duration);
    obj.Set("width", res.asset.width);
    obj.Set("height", res.asset.height);
    obj.Set("fps", res.asset.fps);
    obj.Set("hasAudio", res.asset.has_audio);
    obj.Set("sourceColor", directcut::source_color_to_string(res.asset.source_color));
    obj.Set("videoCodec", res.video_codec);
    obj.Set("audioCodec", res.audio_codec);
    obj.Set("isVfr", res.is_vfr);
    obj.Set("vfrRatio", res.vfr_ratio);
    if (!res.vfr_note.empty()) obj.Set("vfrNote", res.vfr_note);
    if (!res.creation_time.empty()) obj.Set("creationTime", res.creation_time);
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
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        const size_t n = paths_.size();
        results_.resize(n);
        if (n == 0) return;
        if (n == 1) {
            results_[0] = directcut::probe_media_file(paths_[0]);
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
                    results_[i] = directcut::probe_media_file(paths_[i]);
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
    std::vector<directcut::MediaProbeResult> results_;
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
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        jpeg_ = directcut::render_thumbnail_jpeg(path_, time_sec_, max_edge_, 6);
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            if (jpeg_.empty()) {
                deferred_.Resolve(env.Null());
                return;
            }
            deferred_.Resolve(make_owned_buffer(env, std::move(jpeg_)));
        } catch (const std::exception& ex) {
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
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
    WaveformWorker(Napi::Env env, std::string path, int peaks_per_sec, bool reversed = false)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          peaks_per_sec_(peaks_per_sec),
          reversed_(reversed) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        wf_ = directcut::extract_waveform(path_, peaks_per_sec_, reversed_);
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
    bool reversed_ = false;
    directcut::WaveformData wf_;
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
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        if (kind_ == "audio") {
            auto m = directcut::analyze_music_file(path_, true);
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
        directcut::DecoderPool local_decoders{2};
        const auto mk = (kind_ == "image") ? directcut::MediaKind::Image : directcut::MediaKind::Video;
        auto ca = directcut::analyze_clip_file(path_, mk, local_decoders, true);
        if (!ca.has_value()) {
            result_json_ = R"({"ok":false})";
            return;
        }
        const auto moments = directcut::find_best_moments(*ca, ca->duration, 2.0, 5);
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
    obj.Set("name", "directcut_core");
    obj.Set("version", "2.0.0");
    obj.Set("cppStandard", "C++20");
    obj.Set("gpuEngine", "wgpu-native + WGSL");
    obj.Set("mediaEngine", "FFmpeg 9.1 LGPL (D3D11VA/NVENC)");
    obj.Set("audioEngine", "miniaudio (WASAPI 48kHz)");
    obj.Set("mcpTools", static_cast<uint32_t>(directcut::McpEngine::tool_definitions().size()));
    const auto ff = directcut::inspect_ffmpeg_capabilities();
    obj.Set("ffmpegVersion", ff.avfilter_version.empty() ? std::string("9.1") : ff.avfilter_version);
    obj.Set("avfilterAvailable", ff.avfilter_available);
    obj.Set("libassAvailable", ff.filters.count("ass") ? ff.filters.at("ass") : false);
    obj.Set("ffmpegCliPath", ff.ffmpeg_cli_path);
    const auto ort = directcut::get_onnx_runtime_status();
    Napi::Object ort_j = Napi::Object::New(env);
    ort_j.Set("available", ort.available);
    ort_j.Set("path", ort.path);
    ort_j.Set("apiVersion", ort.api_version);
    ort_j.Set("version", ort.version_string);
    obj.Set("onnxRuntime", ort_j);
    return obj;
}

Napi::Value InitEngine(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    std::string shader_dir = (info.Length() >= 1 && info[0].IsString())
        ? info[0].As<Napi::String>().Utf8Value()
        : "shaders";

    auto& st = state();
    st.shutting_down.store(false, std::memory_order_release);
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
    st.shutting_down.store(true, std::memory_order_release);
    st.cancel_all_exports();
    st.stop_audio_loader();
    st.preloader.shutdown();
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(800);
    while (st.active_workers.load(std::memory_order_acquire) > 0 &&
           std::chrono::steady_clock::now() < deadline) {
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    if (st.playback_gate_held.exchange(false, std::memory_order_acq_rel)) {
        directcut::PlaybackGate::shared().end_playback();
    }
    std::lock_guard<std::mutex> lk(st.mu);
    st.close_preview_ring();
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
    const auto res = directcut::probe_media_file(path);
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
    const bool reversed = (info.Length() >= 3 && info[2].IsBoolean()) ? info[2].As<Napi::Boolean>().Value() : false;
    auto* worker = new WaveformWorker(env, path, peaks_per_sec, reversed);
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
        auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string title = (info.Length() >= 2 && info[1].IsString())
            ? info[1].As<Napi::String>().Utf8Value() : "Untitled";
        const std::string file_path = (info.Length() >= 3 && info[2].IsString())
            ? info[2].As<Napi::String>().Utf8Value() : "";

        auto& st = state();
        std::lock_guard<std::mutex> lk(st.mu);
        st.project = std::move(doc.project);
        st.preloader.clear();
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
    directcut::Project proj_copy;
    {
        std::lock_guard<std::mutex> lk(st.mu);
        proj_copy = st.project;
    }
    auto rgba = directcut::render_project_frame(proj_copy, time_sec, width, height, st.decoders, st.gpu);

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("width", (width / 2) * 2);
    obj.Set("height", (height / 2) * 2);
    obj.Set("rgba", make_owned_buffer(env, std::move(rgba)));
    return obj;
}

class RenderFrameWorker : public Napi::AsyncWorker {
public:
    RenderFrameWorker(Napi::Env env, double time_sec, uint32_t width, uint32_t height, bool prefer_hdr16f)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          time_sec_(time_sec),
          width_(std::max<uint32_t>(2u, (width / 2u) * 2u)),
          height_(std::max<uint32_t>(2u, (height / 2u) * 2u)),
          prefer_hdr16f_(prefer_hdr16f) {}

    ~RenderFrameWorker() override {
        release_ring_slot();
    }

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        const auto t0 = std::chrono::steady_clock::now();
        auto& st = state();
        WorkerFlightGuard flight(st);
        if (!flight.acquired()) return;
        directcut::Project proj_copy;
        {
            std::lock_guard<std::mutex> lk(st.mu);
            proj_copy = st.project;
        }
        const size_t frame_bytes = static_cast<size_t>(width_) * height_ * 4u;
        const bool effective_hdr16f = prefer_hdr16f_ || st.use_hdr16f_preview.load(std::memory_order_acquire) || proj_copy.hdr.value_or(false);
        used_hdr16f_ = effective_hdr16f && st.gpu.is_hdr16f_ready();

        // Short-lock slot acquisition: release `preview_ring_mu` BEFORE heavy `render_project_frame_into`
        // so main-thread `getPreviewTransportStats()` / `ShutdownEngine()` and concurrent workers never block.
        uint8_t* slot_dst_ptr = nullptr;
        {
            std::lock_guard<std::mutex> rlk(st.preview_ring_mu);
            auto handle = st.ensure_preview_ring_locked(width_, height_);
            if (handle && handle->ring.is_open()) {
                uint32_t slot_idx = 0;
                uint8_t* dst_ptr = nullptr;
                uint32_t cap = 0;
                if (handle->ring.begin_write_slot(slot_idx, dst_ptr, cap) &&
                    slot_idx <= 1u && dst_ptr != nullptr && cap >= frame_bytes) {
                    bool expected = false;
                    if (handle->slot_in_flight[slot_idx].compare_exchange_strong(expected, true, std::memory_order_acq_rel)) {
                        // Immediately hand ownership to RAII members so any exception always frees slot_in_flight.
                        ring_handle_ = std::move(handle);
                        ring_slot_idx_ = static_cast<int>(slot_idx);
                        ring_bytes_ = frame_bytes;
                        slot_dst_ptr = dst_ptr;
                    }
                }
            }
        }

        if (ring_handle_ && slot_dst_ptr != nullptr) {
            bool ok = false;
            try {
                ok = directcut::render_project_frame_into(
                    proj_copy, time_sec_, width_, height_, slot_dst_ptr, frame_bytes,
                    st.decoders, st.gpu, &st.preloader, &preload_hit_, effective_hdr16f
                );
            } catch (...) {
                release_ring_slot();
                throw;
            }
            if (ok) {
                std::lock_guard<std::mutex> rlk(st.preview_ring_mu);
                ring_handle_->ring.commit_write_slot(
                    static_cast<uint32_t>(ring_slot_idx_), width_, height_, width_ * 4u, time_sec_,
                    directcut::SharedFramePixelFormat::Rgba8
                );
                transport_mode_ = "shared_ring";
            } else {
                release_ring_slot();
            }
        }

        // Fallback when both OS shared ring slots are concurrently in-flight: direct zero-copy staging ring into worker buffer.
        if (!ring_handle_) {
            rgba_.resize(frame_bytes, 0);
            const bool ok = directcut::render_project_frame_into(
                proj_copy, time_sec_, width_, height_, rgba_.data(), rgba_.size(),
                st.decoders, st.gpu, &st.preloader, &preload_hit_, effective_hdr16f
            );
            if (!ok) rgba_.clear();
            transport_mode_ = "staging_ring_zero_alloc";
        }

        const auto us = static_cast<uint64_t>(
            std::max<int64_t>(0, std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - t0).count())
        );
        compose_ms_ = static_cast<double>(us) / 1000.0;
        st.preview_frames_rendered.fetch_add(1, std::memory_order_relaxed);
        st.preview_total_compose_us.fetch_add(us, std::memory_order_relaxed);
        st.preview_last_compose_us.store(us, std::memory_order_relaxed);
        if (ring_handle_) {
            st.preview_shared_ring_frames.fetch_add(1, std::memory_order_relaxed);
            st.preview_last_transport_mode.store(1, std::memory_order_relaxed);
        } else {
            st.preview_last_transport_mode.store(0, std::memory_order_relaxed);
        }
        if (used_hdr16f_) {
            st.preview_hdr16f_frames.fetch_add(1, std::memory_order_relaxed);
        }
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            Napi::Object obj = Napi::Object::New(env);
            obj.Set("width", width_);
            obj.Set("height", height_);
            // Strictly obey Electron V8 Memory Cage (never use external buffers): copy once straight into V8 Buffer.
            if (ring_handle_ && ring_slot_idx_ >= 0 && ring_bytes_ > 0) {
                const uint8_t* ptr = ring_handle_->ring.slot_data_ptr(static_cast<uint32_t>(ring_slot_idx_));
                if (ptr) {
                    obj.Set("rgba", Napi::Buffer<uint8_t>::Copy(env, ptr, ring_bytes_));
                } else {
                    obj.Set("rgba", Napi::Buffer<uint8_t>::New(env, 0));
                }
                release_ring_slot();
            } else {
                obj.Set("rgba", make_owned_buffer(env, std::move(rgba_)));
            }
            obj.Set("preloadHit", preload_hit_);
            obj.Set("transportMode", transport_mode_);
            obj.Set("composeMs", std::round(compose_ms_ * 100.0) / 100.0);
            obj.Set("hdr16f", used_hdr16f_);
            deferred_.Resolve(obj);
        } catch (const std::exception& ex) {
            release_ring_slot();
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
    }

    void OnError(const Napi::Error& e) override {
        release_ring_slot();
        deferred_.Reject(e.Value());
    }

private:
    void release_ring_slot() {
        if (ring_handle_ && ring_slot_idx_ >= 0 && ring_slot_idx_ <= 1) {
            ring_handle_->slot_in_flight[static_cast<size_t>(ring_slot_idx_)].store(false, std::memory_order_release);
        }
        ring_slot_idx_ = -1;
        ring_bytes_ = 0;
        ring_handle_.reset();
    }

    Napi::Promise::Deferred deferred_;
    double time_sec_;
    uint32_t width_;
    uint32_t height_;
    bool prefer_hdr16f_ = false;
    bool used_hdr16f_ = false;
    bool preload_hit_ = false;
    double compose_ms_ = 0.0;
    std::string transport_mode_ = "staging_ring_zero_alloc";
    std::shared_ptr<EngineState::SharedPreviewRingHandle> ring_handle_;
    int ring_slot_idx_ = -1;
    size_t ring_bytes_ = 0;
    std::vector<uint8_t> rgba_;
};

Napi::Value RenderFrameAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const double time_sec = info.Length() >= 1 ? info[0].As<Napi::Number>().DoubleValue() : 0.0;
    const uint32_t width  = std::clamp<uint32_t>(info.Length() >= 2 ? info[1].As<Napi::Number>().Uint32Value() : 1280u, 2u, 3840u);
    const uint32_t height = std::clamp<uint32_t>(info.Length() >= 3 ? info[2].As<Napi::Number>().Uint32Value() : 720u, 2u, 2160u);
    bool prefer_hdr16f = false;
    if (info.Length() >= 4) {
        if (info[3].IsBoolean()) {
            prefer_hdr16f = info[3].As<Napi::Boolean>().Value();
        } else if (info[3].IsObject()) {
            const auto opt = info[3].As<Napi::Object>();
            if (opt.Has("useHdr16fPreview") && opt.Get("useHdr16fPreview").IsBoolean()) {
                prefer_hdr16f = opt.Get("useHdr16fPreview").As<Napi::Boolean>().Value();
            }
        }
    }

    auto* worker = new RenderFrameWorker(env, time_sec, width, height, prefer_hdr16f);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

/// Zero-intermediate-allocation RGBA8 preview path for WebGL2 dual-PBO DMA upload (v1.7.0).
Napi::Value RenderFrameRawRgbaAsync(const Napi::CallbackInfo& info) {
    return RenderFrameAsync(info);
}

Napi::Value SetHdr16fPreviewNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto& st = state();
    bool enabled = st.use_hdr16f_preview.load(std::memory_order_acquire);
    if (info.Length() >= 1) {
        if (info[0].IsBoolean()) {
            enabled = info[0].As<Napi::Boolean>().Value();
        } else if (info[0].IsObject()) {
            const auto opt = info[0].As<Napi::Object>();
            if (opt.Has("useHdr16fPreview") && opt.Get("useHdr16fPreview").IsBoolean()) {
                enabled = opt.Get("useHdr16fPreview").As<Napi::Boolean>().Value();
            }
        }
    }
    st.use_hdr16f_preview.store(enabled, std::memory_order_release);
    return Napi::Boolean::New(env, enabled);
}

Napi::Value GetPreviewTransportStatsNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto& st = state();
    const auto ring_stats = st.gpu.staging_ring_stats();
    const auto tex_cap = st.gpu.probe_shared_texture_support();
    const uint64_t frames = st.preview_frames_rendered.load(std::memory_order_relaxed);
    const uint64_t total_us = st.preview_total_compose_us.load(std::memory_order_relaxed);
    const uint64_t last_us = st.preview_last_compose_us.load(std::memory_order_relaxed);
    const double avg_ms = frames > 0 ? (static_cast<double>(total_us) / 1000.0 / static_cast<double>(frames)) : 0.0;
    const double last_ms = static_cast<double>(last_us) / 1000.0;

    bool shared_open = false;
    std::string shared_name;
    uint64_t shared_seq = 0;
    {
        std::lock_guard<std::mutex> rlk(st.preview_ring_mu);
        if (st.preview_ring_handle && st.preview_ring_handle->ring.is_open()) {
            shared_open = true;
            shared_name = st.preview_ring_handle->ring.name();
            shared_seq = st.preview_ring_handle->ring.latest_seq();
        }
    }

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("transportMode", st.preview_last_transport_mode.load(std::memory_order_relaxed) == 1 ? "shared_ring" : "staging_ring_zero_alloc");
    obj.Set("stagingRingAllocs", static_cast<double>(ring_stats.allocations));
    obj.Set("stagingRingReuses", static_cast<double>(ring_stats.reuses));
    obj.Set("stagingSlotBytes", static_cast<double>(ring_stats.slot_bytes));
    obj.Set("stagingRingSlots", ring_stats.ring_slots);
    obj.Set("sharedRingAvailable", shared_open);
    obj.Set("sharedRingName", shared_name);
    obj.Set("sharedRingSeq", static_cast<double>(shared_seq));
    obj.Set("sharedTextureSupport", tex_cap.supported);
    Napi::Object tex_obj = Napi::Object::New(env);
    tex_obj.Set("supported", tex_cap.supported);
    tex_obj.Set("backend", tex_cap.backend);
    tex_obj.Set("handleKind", tex_cap.handle_kind);
    tex_obj.Set("deviceName", tex_cap.device_name);
    tex_obj.Set("reason", tex_cap.reason);
    obj.Set("sharedTextureInfo", tex_obj);
    obj.Set("useHdr16fPreview", st.use_hdr16f_preview.load(std::memory_order_acquire));
    obj.Set("hdr16fReady", st.gpu.is_hdr16f_ready());
    obj.Set("framesRendered", static_cast<double>(frames));
    obj.Set("sharedRingFrames", static_cast<double>(st.preview_shared_ring_frames.load(std::memory_order_relaxed)));
    obj.Set("hdr16fFrames", static_cast<double>(st.preview_hdr16f_frames.load(std::memory_order_relaxed)));
    obj.Set("lastComposeMs", std::round(last_ms * 100.0) / 100.0);
    obj.Set("avgComposeMs", std::round(avg_ms * 100.0) / 100.0);
    obj.Set("activeDecoders", static_cast<double>(st.decoders.active_decoder_count()));
    obj.Set("peakDecoders", static_cast<double>(st.decoders.peak_decoder_count()));
    return obj;
}

class RenderAssetFrameWorker : public Napi::AsyncWorker {
public:
    RenderAssetFrameWorker(Napi::Env env, std::string path, double time_sec, uint32_t width, uint32_t height)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          time_sec_(time_sec),
          width_(width),
          height_(height) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        try {
            auto& st = state();
            WorkerFlightGuard flight(st);
            if (!flight.acquired()) return;
            ok_ = directcut::render_asset_frame_rgba(path_, time_sec_, width_, height_, st.decoders, frame_);
        } catch (...) {
            ok_ = false;
        }
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            if (!ok_ || frame_.rgba.empty() || frame_.width == 0 || frame_.height == 0) {
                deferred_.Resolve(env.Null());
                return;
            }
            Napi::Object obj = Napi::Object::New(env);
            obj.Set("width", frame_.width);
            obj.Set("height", frame_.height);
            obj.Set("rgba", Napi::Buffer<uint8_t>::Copy(env, frame_.rgba.data(), frame_.rgba.size()));
            deferred_.Resolve(obj);
        } catch (const std::exception& ex) {
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    double time_sec_ = 0.0;
    uint32_t width_ = 0;
    uint32_t height_ = 0;
    bool ok_ = false;
    directcut::VideoFrameRGBA frame_;
};

Napi::Value RenderAssetFrameAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::TypeError::New(env, "Expected (filePath, timeSec?, width?, height?)").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const double time_sec = (info.Length() >= 2 && info[1].IsNumber()) ? info[1].As<Napi::Number>().DoubleValue() : 0.0;
    const uint32_t width  = (info.Length() >= 3 && info[2].IsNumber()) ? std::clamp<uint32_t>(info[2].As<Napi::Number>().Uint32Value(), 0u, 3840u) : 640u;
    const uint32_t height = (info.Length() >= 4 && info[3].IsNumber()) ? std::clamp<uint32_t>(info[3].As<Napi::Number>().Uint32Value(), 0u, 2160u) : 360u;
    auto* worker = new RenderAssetFrameWorker(env, path, time_sec, width, height);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

class ExtractFilmstripWorker : public Napi::AsyncWorker {
public:
    ExtractFilmstripWorker(Napi::Env env, std::string path, std::vector<double> times, uint32_t max_edge, std::string grade_json)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          times_(std::move(times)),
          max_edge_(max_edge),
          grade_json_(std::move(grade_json)) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        try {
            WorkerFlightGuard flight(state());
            if (!flight.acquired()) {
                jpegs_.assign(times_.size(), {});
                return;
            }
            jpegs_ = directcut::extract_filmstrip_jpegs(path_, times_, max_edge_, 6, grade_json_);
        } catch (...) {
            jpegs_.assign(times_.size(), {});
        }
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            Napi::Array arr = Napi::Array::New(env, jpegs_.size());
            for (size_t i = 0; i < jpegs_.size(); ++i) {
                if (jpegs_[i].empty()) {
                    arr.Set(static_cast<uint32_t>(i), env.Null());
                } else {
                    arr.Set(static_cast<uint32_t>(i), Napi::Buffer<uint8_t>::Copy(env, jpegs_[i].data(), jpegs_[i].size()));
                }
            }
            deferred_.Resolve(arr);
        } catch (const std::exception& ex) {
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    std::vector<double> times_;
    uint32_t max_edge_ = 160;
    std::string grade_json_;
    std::vector<std::vector<uint8_t>> jpegs_;
};

Napi::Value ExtractFilmstripAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsArray()) {
        Napi::TypeError::New(env, "Expected (filePath, timesSec[], maxEdge?, gradeJson?)").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const auto arr = info[1].As<Napi::Array>();
    const uint32_t n = std::min<uint32_t>(arr.Length(), 120u);
    std::vector<double> times;
    times.reserve(n);
    for (uint32_t i = 0; i < n; ++i) {
        const auto v = arr.Get(i);
        times.push_back(v.IsNumber() ? std::max(0.0, v.As<Napi::Number>().DoubleValue()) : 0.0);
    }
    const uint32_t max_edge = (info.Length() >= 3 && info[2].IsNumber())
        ? std::clamp<uint32_t>(info[2].As<Napi::Number>().Uint32Value(), 32u, 640u)
        : 160u;
    const std::string grade_json = (info.Length() >= 4 && info[3].IsString())
        ? info[3].As<Napi::String>().Utf8Value()
        : "";
    auto* worker = new ExtractFilmstripWorker(env, path, std::move(times), max_edge, grade_json);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

class WarmAssetCacheWorker : public Napi::AsyncWorker {
public:
    WarmAssetCacheWorker(Napi::Env env, std::string path, directcut::MediaKind kind, double duration)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          path_(std::move(path)),
          kind_(kind),
          duration_(duration) {}
    Napi::Promise Promise() { return deferred_.Promise(); }
    void Execute() override {
        try {
            WorkerFlightGuard flight(state());
            if (!flight.acquired()) { warmed_ = false; return; }
            warmed_ = directcut::warm_asset_cache(path_, kind_, duration_);
        } catch (...) { warmed_ = false; }
    }
    void OnOK() override { deferred_.Resolve(Napi::Boolean::New(Env(), warmed_)); }
    void OnError(const Napi::Error& e) override { deferred_.Reject(e.Value()); }
private:
    Napi::Promise::Deferred deferred_;
    std::string path_;
    directcut::MediaKind kind_ = directcut::MediaKind::Video;
    double duration_ = 0.0;
    bool warmed_ = false;
};

Napi::Value WarmAssetCacheAsync(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const std::string kind_s = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "video";
    const double dur = (info.Length() >= 3 && info[2].IsNumber()) ? info[2].As<Napi::Number>().DoubleValue() : 0.0;
    const auto kind = (kind_s == "audio") ? directcut::MediaKind::Audio
        : (kind_s == "image" ? directcut::MediaKind::Image : directcut::MediaKind::Video);
    auto* worker = new WarmAssetCacheWorker(env, path, kind, dur);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value RenderThumbnail(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return env.Null();
    const std::string path = info[0].As<Napi::String>().Utf8Value();
    const double time_sec = info.Length() >= 2 ? info[1].As<Napi::Number>().DoubleValue() : 0.5;
    const uint32_t max_edge = info.Length() >= 3 ? info[2].As<Napi::Number>().Uint32Value() : 320;

    auto& st = state();
    directcut::VideoFrameRGBA f;
    if (!st.decoders.decode_frame(path, time_sec, max_edge, f)) return env.Null();

    Napi::Object obj = Napi::Object::New(env);
    obj.Set("width", f.width);
    obj.Set("height", f.height);
    obj.Set("rgba", make_owned_buffer(env, std::move(f.rgba)));
    return obj;
}

Napi::Object audio_snapshot_to_js(Napi::Env env, const directcut::AudioMeterSnapshot& snap) {
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("timelineSec", snap.timeline_sec);
    obj.Set("playing", snap.playing);
    obj.Set("peakL", snap.peak_l);
    obj.Set("peakR", snap.peak_r);
    obj.Set("rmsL", snap.rms_l);
    obj.Set("rmsR", snap.rms_r);
    obj.Set("dbL", snap.db_l);
    obj.Set("dbR", snap.db_r);
    obj.Set("peakHoldDbL", snap.peak_hold_db_l);
    obj.Set("peakHoldDbR", snap.peak_hold_db_r);
    obj.Set("clipped", snap.clipped);
    Napi::Object tracks_obj = Napi::Object::New(env);
    for (const auto& [tid, tm] : snap.tracks) {
        Napi::Object t = Napi::Object::New(env);
        t.Set("peakL", tm.peak_l);
        t.Set("peakR", tm.peak_r);
        t.Set("peakDb", tm.peak_db);
        t.Set("clipped", tm.clipped);
        tracks_obj.Set(tid, t);
    }
    obj.Set("tracks", tracks_obj);
    return obj;
}

Napi::Value AudioControl(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string cmd = info.Length() >= 1 ? info[0].As<Napi::String>().Utf8Value() : "poll";
    auto& st = state();

    if (cmd == "play") {
        if (!st.playback_gate_held.exchange(true, std::memory_order_acq_rel)) {
            directcut::PlaybackGate::shared().begin_playback();
        }
        st.audio.play();
        directcut::Project proj_copy;
        {
            std::lock_guard<std::mutex> lk(st.mu);
            proj_copy = st.project;
        }
        st.preloader.schedule_next_cut(proj_copy, st.audio.timeline_time(), 1280);
    } else if (cmd == "pause") {
        st.audio.pause();
        if (st.playback_gate_held.exchange(false, std::memory_order_acq_rel)) {
            directcut::PlaybackGate::shared().end_playback();
        }
    } else if (cmd == "seek" && info.Length() >= 2) {
        const double t_seek = info[1].As<Napi::Number>().DoubleValue();
        st.audio.seek(t_seek);
        directcut::Project proj_copy;
        {
            std::lock_guard<std::mutex> lk(st.mu);
            proj_copy = st.project;
        }
        st.preloader.schedule_next_cut(proj_copy, t_seek, 1280);
    } else if (cmd == "scrub" && info.Length() >= 2) {
        st.audio.scrub_slice(info[1].As<Napi::Number>().DoubleValue());
    } else if (cmd == "loop" && info.Length() >= 4) {
        st.audio.set_loop(
            info[1].As<Napi::Boolean>().Value(),
            info[2].As<Napi::Number>().DoubleValue(),
            info[3].As<Napi::Number>().DoubleValue()
        );
    } else if (cmd == "keepAlive" && info.Length() >= 2 && info[1].IsBoolean()) {
        st.audio.set_keep_alive(info[1].As<Napi::Boolean>().Value());
    }

    const auto snap = st.audio.meter_snapshot();
    st.mcp.set_playhead(snap.timeline_sec, snap.playing);
    return audio_snapshot_to_js(env, snap);
}

Napi::Value GetAudioMeters(const Napi::CallbackInfo& info) {
    auto& st = state();
    return audio_snapshot_to_js(info.Env(), st.audio.meter_snapshot());
}

Napi::Value GetEnhanceProgress(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string asset_id = (info.Length() >= 1 && info[0].IsString())
        ? info[0].As<Napi::String>().Utf8Value()
        : "";
    const auto p = directcut::get_voice_enhance_progress(asset_id);
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("active", p.active);
    obj.Set("progress", p.progress);
    obj.Set("stage", p.stage);
    obj.Set("assetId", p.asset_id);
    obj.Set("done", p.done);
    obj.Set("fromCache", p.from_cache);
    obj.Set("cancelled", p.cancelled);
    Napi::Object items = Napi::Object::New(env);
    if (!p.asset_id.empty()) {
        Napi::Object entry = Napi::Object::New(env);
        entry.Set("active", p.active);
        entry.Set("progress", p.progress);
        entry.Set("stage", p.stage);
        items.Set(p.asset_id, entry);
    }
    obj.Set("items", items);
    return obj;
}

Napi::Value ListSystemFonts(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const auto fonts = directcut::list_installed_system_fonts();
    Napi::Array arr = Napi::Array::New(env, fonts.size());
    for (size_t i = 0; i < fonts.size(); ++i) {
        arr.Set(static_cast<uint32_t>(i), fonts[i]);
    }
    return arr;
}

directcut::ExportOptions parse_export_options_json(const nlohmann::json& j) {
    directcut::ExportOptions opts;
    if (!j.is_object()) return opts;
    if (j.contains("outputPath") && j["outputPath"].is_string()) {
        opts.output_path = j["outputPath"].get<std::string>();
    } else if (j.contains("output_path") && j["output_path"].is_string()) {
        opts.output_path = j["output_path"].get<std::string>();
    }
    if (j.contains("format") && j["format"].is_string()) {
        const std::string fmt_s = j["format"].get<std::string>();
        if (fmt_s == "wav" || fmt_s == "audio") opts.format = directcut::ExportFormat::Wav;
        else if (fmt_s == "mov") opts.format = directcut::ExportFormat::Mov;
        else opts.format = directcut::ExportFormat::Mp4;
    }
    if (j.contains("codec") && j["codec"].is_string()) {
        const std::string c_s = j["codec"].get<std::string>();
        if (c_s == "hevc10") opts.codec = directcut::ExportCodec::Hevc10;
        else if (c_s == "prores422hq") { opts.codec = directcut::ExportCodec::ProRes422HQ; opts.format = directcut::ExportFormat::Mov; }
        else if (c_s == "prores4444") { opts.codec = directcut::ExportCodec::ProRes4444; opts.format = directcut::ExportFormat::Mov; }
        else if (c_s == "hevc") opts.codec = directcut::ExportCodec::Hevc;
        else opts.codec = directcut::ExportCodec::H264;
    }
    if (j.contains("colorSpace") && j["colorSpace"].is_string()) {
        const std::string cs_s = j["colorSpace"].get<std::string>();
        if (cs_s == "hlg") opts.color_space = directcut::ExportColorSpace::HdrHlg;
        else if (cs_s == "pq") opts.color_space = directcut::ExportColorSpace::HdrPq;
        else opts.color_space = directcut::ExportColorSpace::Sdr709;
    } else if (j.contains("color_space") && j["color_space"].is_string()) {
        const std::string cs_s = j["color_space"].get<std::string>();
        if (cs_s == "hlg") opts.color_space = directcut::ExportColorSpace::HdrHlg;
        else if (cs_s == "pq") opts.color_space = directcut::ExportColorSpace::HdrPq;
        else opts.color_space = directcut::ExportColorSpace::Sdr709;
    }
    if (j.contains("quality") && j["quality"].is_string()) {
        const std::string q_s = j["quality"].get<std::string>();
        if (q_s == "web" || q_s == "Web") opts.quality = "web";
        else opts.quality = "high";
    }
    if (j.contains("width") && j["width"].is_number()) opts.width = j["width"].get<uint32_t>();
    if (j.contains("height") && j["height"].is_number()) opts.height = j["height"].get<uint32_t>();
    if (j.contains("fps") && j["fps"].is_number()) opts.fps = j["fps"].get<double>();
    if (j.contains("includeAudio") && j["includeAudio"].is_boolean()) opts.include_audio = j["includeAudio"].get<bool>();
    else if (j.contains("include_audio") && j["include_audio"].is_boolean()) opts.include_audio = j["include_audio"].get<bool>();
    if ((j.contains("noAudio") && j["noAudio"].is_boolean() && j["noAudio"].get<bool>()) ||
        (j.contains("no_audio") && j["no_audio"].is_boolean() && j["no_audio"].get<bool>())) {
        opts.include_audio = false;
    }
    if (j.contains("rangeOnly") && j["rangeOnly"].is_boolean()) opts.range_only = j["rangeOnly"].get<bool>();
    else if (j.contains("range_only") && j["range_only"].is_boolean()) opts.range_only = j["range_only"].get<bool>();
    if (j.contains("targetLufs") && j["targetLufs"].is_number()) {
        opts.target_lufs = std::clamp(j["targetLufs"].get<double>(), -40.0, -5.0);
    } else if (j.contains("loudness") && j["loudness"].is_number()) {
        opts.target_lufs = std::clamp(j["loudness"].get<double>(), -40.0, -5.0);
    }
    if (j.contains("reframeX") && j["reframeX"].is_number()) opts.reframe_x = std::clamp(j["reframeX"].get<double>(), 0.0, 1.0);
    if (j.contains("reframeY") && j["reframeY"].is_number()) opts.reframe_y = std::clamp(j["reframeY"].get<double>(), 0.0, 1.0);
    if (j.contains("upscaleFsr1") && j["upscaleFsr1"].is_boolean()) opts.upscale_fsr1 = j["upscaleFsr1"].get<bool>();
    if (j.contains("masteringEngine") && j["masteringEngine"].is_string()) opts.mastering_engine = j["masteringEngine"].get<std::string>();
    else if (j.contains("mastering_engine") && j["mastering_engine"].is_string()) opts.mastering_engine = j["mastering_engine"].get<std::string>();
    if (j.contains("subtitleEngine") && j["subtitleEngine"].is_string()) opts.subtitle_engine = j["subtitleEngine"].get<std::string>();
    else if (j.contains("subtitle_engine") && j["subtitle_engine"].is_string()) opts.subtitle_engine = j["subtitle_engine"].get<std::string>();
    return opts;
}

directcut::ExportOptions parse_export_options(const Napi::Object& opts_obj) {
    directcut::ExportOptions opts;
    opts.output_path = opts_obj.Get("outputPath").As<Napi::String>().Utf8Value();
    if (opts_obj.Has("format") && opts_obj.Get("format").IsString()) {
        const std::string fmt_s = opts_obj.Get("format").As<Napi::String>().Utf8Value();
        if (fmt_s == "wav") opts.format = directcut::ExportFormat::Wav;
        else if (fmt_s == "mov") opts.format = directcut::ExportFormat::Mov;
        else opts.format = directcut::ExportFormat::Mp4;
    }
    if (opts_obj.Has("codec") && opts_obj.Get("codec").IsString()) {
        const std::string c_s = opts_obj.Get("codec").As<Napi::String>().Utf8Value();
        if (c_s == "hevc10") opts.codec = directcut::ExportCodec::Hevc10;
        else if (c_s == "prores422hq") { opts.codec = directcut::ExportCodec::ProRes422HQ; opts.format = directcut::ExportFormat::Mov; }
        else if (c_s == "prores4444") { opts.codec = directcut::ExportCodec::ProRes4444; opts.format = directcut::ExportFormat::Mov; }
        else if (c_s == "hevc") opts.codec = directcut::ExportCodec::Hevc;
        else opts.codec = directcut::ExportCodec::H264;
    }
    if (opts_obj.Has("colorSpace") && opts_obj.Get("colorSpace").IsString()) {
        const std::string cs_s = opts_obj.Get("colorSpace").As<Napi::String>().Utf8Value();
        if (cs_s == "hlg") opts.color_space = directcut::ExportColorSpace::HdrHlg;
        else if (cs_s == "pq") opts.color_space = directcut::ExportColorSpace::HdrPq;
        else opts.color_space = directcut::ExportColorSpace::Sdr709;
    }
    if (opts_obj.Has("quality") && opts_obj.Get("quality").IsString()) {
        const std::string q_s = opts_obj.Get("quality").As<Napi::String>().Utf8Value();
        if (q_s == "web" || q_s == "Web") opts.quality = "web";
        else opts.quality = "high";
    }
    if (opts_obj.Has("width") && opts_obj.Get("width").IsNumber())  opts.width = opts_obj.Get("width").As<Napi::Number>().Uint32Value();
    if (opts_obj.Has("height") && opts_obj.Get("height").IsNumber()) opts.height = opts_obj.Get("height").As<Napi::Number>().Uint32Value();
    if (opts_obj.Has("fps") && opts_obj.Get("fps").IsNumber())      opts.fps = opts_obj.Get("fps").As<Napi::Number>().DoubleValue();
    if (opts_obj.Has("includeAudio") && opts_obj.Get("includeAudio").IsBoolean()) opts.include_audio = opts_obj.Get("includeAudio").As<Napi::Boolean>().Value();
    else if (opts_obj.Has("include_audio") && opts_obj.Get("include_audio").IsBoolean()) opts.include_audio = opts_obj.Get("include_audio").As<Napi::Boolean>().Value();
    if ((opts_obj.Has("noAudio") && opts_obj.Get("noAudio").IsBoolean() && opts_obj.Get("noAudio").As<Napi::Boolean>().Value()) ||
        (opts_obj.Has("no_audio") && opts_obj.Get("no_audio").IsBoolean() && opts_obj.Get("no_audio").As<Napi::Boolean>().Value())) {
        opts.include_audio = false;
    }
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
    if (opts_obj.Has("masteringEngine") && opts_obj.Get("masteringEngine").IsString()) {
        opts.mastering_engine = opts_obj.Get("masteringEngine").As<Napi::String>().Utf8Value();
    } else if (opts_obj.Has("mastering_engine") && opts_obj.Get("mastering_engine").IsString()) {
        opts.mastering_engine = opts_obj.Get("mastering_engine").As<Napi::String>().Utf8Value();
    }
    if (opts_obj.Has("subtitleEngine") && opts_obj.Get("subtitleEngine").IsString()) {
        opts.subtitle_engine = opts_obj.Get("subtitleEngine").As<Napi::String>().Utf8Value();
    } else if (opts_obj.Has("subtitle_engine") && opts_obj.Get("subtitle_engine").IsString()) {
        opts.subtitle_engine = opts_obj.Get("subtitle_engine").As<Napi::String>().Utf8Value();
    }
    return opts;
}

Napi::Object export_result_to_js(Napi::Env env, const directcut::ExportResult& res,
                                 const std::string& job_id = "", const std::string& output_path = "") {
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", res.ok);
    if (!job_id.empty()) out.Set("jobId", job_id);
    out.Set("cancelled", res.cancelled);
    if (!output_path.empty()) {
        out.Set("outputPath", output_path);
        std::error_code ec;
        if (res.ok && std::filesystem::exists(directcut::utf8_to_path(output_path), ec)) {
            out.Set("bytes", static_cast<double>(std::filesystem::file_size(directcut::utf8_to_path(output_path), ec)));
        }
    }
    out.Set("error", res.error);
    out.Set("encoder", res.video_encoder_used);
    out.Set("framesWritten", static_cast<double>(res.frames_written));
    out.Set("durationSec", res.duration_sec);
    if (res.measured_lufs.has_value()) {
        out.Set("measuredLufs", *res.measured_lufs);
        out.Set("loudnessLufs", *res.measured_lufs);
    }
    if (res.true_peak_dbtp.has_value()) out.Set("truePeakDbtp", *res.true_peak_dbtp);
    return out;
}

Napi::Value ExportProjectNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsObject()) {
        Napi::TypeError::New(env, "Expected (roomJson, options)").ThrowAsJavaScriptException();
        return env.Null();
    }
    const auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
    const auto opts = parse_export_options(info[1].As<Napi::Object>());
    auto& st = state();
    const auto res = directcut::export_project(doc.project, st.gpu, opts);
    return export_result_to_js(env, res, "", opts.output_path);
}

class ExportProjectWorker : public Napi::AsyncWorker {
public:
    ExportProjectWorker(Napi::Env env, std::string room_json, directcut::ExportOptions opts)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          room_json_(std::move(room_json)),
          opts_(std::move(opts)) {}

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        try {
            auto& st = state();
            WorkerFlightGuard flight(st);
            if (!flight.acquired()) {
                res_.ok = false;
                res_.error = "Engine shutting down";
                return;
            }
            const auto doc = directcut::parse_room(room_json_);
            res_ = directcut::export_project(doc.project, st.gpu, opts_);
        } catch (const std::exception& ex) {
            res_.ok = false;
            res_.error = ex.what();
        }
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            deferred_.Resolve(export_result_to_js(env, res_, "", opts_.output_path));
        } catch (const std::exception& ex) {
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
    }

    void OnError(const Napi::Error& e) override {
        deferred_.Reject(e.Value());
    }

private:
    Napi::Promise::Deferred deferred_;
    std::string room_json_;
    directcut::ExportOptions opts_;
    directcut::ExportResult res_;
};

Napi::Value ExportProjectAsyncNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsObject()) {
        Napi::TypeError::New(env, "Expected (roomJson, options)").ThrowAsJavaScriptException();
        return env.Null();
    }
    const std::string room_json = info[0].As<Napi::String>().Utf8Value();
    const auto opts = parse_export_options(info[1].As<Napi::Object>());
    auto* worker = new ExportProjectWorker(env, room_json, opts);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

struct ExportProgressPayload {
    std::string job_id;
    double progress = 0.0;
    std::string stage;
    double eta_sec = -1.0;
};

class ExportWithProgressWorker : public Napi::AsyncWorker {
public:
    ExportWithProgressWorker(
        Napi::Env env,
        std::string job_id,
        directcut::Project project_snapshot,
        directcut::ExportOptions opts,
        std::shared_ptr<std::atomic<bool>> cancel_flag,
        Napi::Function progress_cb,
        bool has_cb
    )
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          job_id_(std::move(job_id)),
          project_(std::move(project_snapshot)),
          opts_(std::move(opts)),
          cancel_flag_(std::move(cancel_flag)),
          has_cb_(has_cb) {
        if (has_cb_) {
            tsfn_ = Napi::ThreadSafeFunction::New(env, progress_cb, "ExportProgressTSFN", 0, 1);
        }
    }

    ~ExportWithProgressWorker() override {
        unregister_flag();
    }

    Napi::Promise Promise() { return deferred_.Promise(); }

    void Execute() override {
        auto& st = state();
        WorkerFlightGuard flight(st);
        if (!flight.acquired()) {
            res_.ok = false;
            res_.error = "Engine shutting down";
            unregister_flag();
            if (has_cb_) {
                tsfn_.Release();
                has_cb_ = false;
            }
            return;
        }
        const auto t_start = std::chrono::steady_clock::now();
        auto last_emit = t_start - std::chrono::milliseconds(100);
        std::string last_stage;

        opts_.cancel_flag = cancel_flag_.get();
        opts_.on_progress = [&](double prog, const std::string& stage) {
            if (!has_cb_) return;
            const auto now = std::chrono::steady_clock::now();
            const double clamped = std::clamp(prog, 0.0, 1.0);
            const bool throttle_ok = (now - last_emit) >= std::chrono::milliseconds(40) ||
                                     stage != last_stage || clamped >= 0.999 || clamped <= 0.02;
            if (!throttle_ok) return;
            last_emit = now;
            last_stage = stage;

            const double elapsed = std::chrono::duration<double>(now - t_start).count();
            double eta = -1.0;
            if (clamped > 0.02 && clamped < 0.999 && elapsed > 0.05) {
                eta = std::max(0.0, elapsed * (1.0 - clamped) / clamped);
            } else if (clamped >= 0.999) {
                eta = 0.0;
            }
            auto* payload = new ExportProgressPayload{job_id_, clamped, stage, eta};
            const auto status = tsfn_.NonBlockingCall(payload, [](Napi::Env env, Napi::Function js_cb, ExportProgressPayload* p) {
                if (env != nullptr && js_cb != nullptr && p != nullptr) {
                    Napi::Object ev = Napi::Object::New(env);
                    ev.Set("jobId", p->job_id);
                    ev.Set("progress", p->progress);
                    ev.Set("stage", p->stage);
                    if (p->eta_sec >= 0.0) ev.Set("etaSec", std::round(p->eta_sec * 10.0) / 10.0);
                    js_cb.Call({ev});
                }
                delete p;
            });
            if (status != napi_ok) {
                delete payload;
            }
        };

        try {
            auto& st = state();
            res_ = directcut::export_project(project_, st.gpu, opts_);
        } catch (const std::exception& ex) {
            res_.ok = false;
            res_.error = ex.what();
        }
        unregister_flag();
        if (has_cb_) {
            tsfn_.Release();
            has_cb_ = false;
        }
    }

    void OnOK() override {
        Napi::Env env = Env();
        try {
            deferred_.Resolve(export_result_to_js(env, res_, job_id_, opts_.output_path));
        } catch (const std::exception& ex) {
            deferred_.Reject(Napi::Error::New(env, ex.what()).Value());
        }
    }

    void OnError(const Napi::Error& e) override {
        unregister_flag();
        if (has_cb_) {
            tsfn_.Release();
            has_cb_ = false;
        }
        deferred_.Reject(e.Value());
    }

private:
    void unregister_flag() {
        auto& st = state();
        std::lock_guard<std::mutex> lk(st.export_cancel_mu);
        auto it = st.export_cancel_flags.find(job_id_);
        if (it != st.export_cancel_flags.end() && it->second == cancel_flag_) {
            st.export_cancel_flags.erase(it);
        }
    }

    Napi::Promise::Deferred deferred_;
    std::string job_id_;
    directcut::Project project_;
    directcut::ExportOptions opts_;
    std::shared_ptr<std::atomic<bool>> cancel_flag_;
    Napi::ThreadSafeFunction tsfn_;
    bool has_cb_ = false;
    directcut::ExportResult res_;
};

Napi::Value ExportProjectWithProgressNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto& st = state();
    if (info.Length() < 1) {
        Napi::TypeError::New(env, "Expected (optsJson, onProgress?) or (roomJson, opts, onProgress?)").ThrowAsJavaScriptException();
        return env.Null();
    }

    std::string job_id;
    directcut::ExportOptions opts;
    std::optional<directcut::Project> explicit_project;
    Napi::Function progress_cb;
    bool has_cb = false;

    try {
        // Support both shared contract:
        //   1) (optsJson: string, onProgress?: fn) — optsJson may embed `roomJson` or `project`, else uses live engine project.
        //   2) (roomJson: string, opts: string | object, onProgress?: fn)
        if (info.Length() >= 2 && info[0].IsString() && (info[1].IsObject() && !info[1].IsFunction())) {
            const auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
            explicit_project = doc.project;
            const auto obj = info[1].As<Napi::Object>();
            opts = parse_export_options(obj);
            if (obj.Has("jobId") && obj.Get("jobId").IsString()) job_id = obj.Get("jobId").As<Napi::String>().Utf8Value();
            if (info.Length() >= 3 && info[2].IsFunction()) {
                progress_cb = info[2].As<Napi::Function>();
                has_cb = true;
            }
        } else if (info.Length() >= 2 && info[0].IsString() && info[1].IsString()) {
            const auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
            explicit_project = doc.project;
            const auto j = nlohmann::json::parse(info[1].As<Napi::String>().Utf8Value());
            opts = parse_export_options_json(j);
            if (j.contains("jobId") && j["jobId"].is_string()) job_id = j["jobId"].get<std::string>();
            if (info.Length() >= 3 && info[2].IsFunction()) {
                progress_cb = info[2].As<Napi::Function>();
                has_cb = true;
            }
        } else if (info[0].IsString()) {
            const auto j = nlohmann::json::parse(info[0].As<Napi::String>().Utf8Value());
            opts = parse_export_options_json(j);
            if (j.contains("jobId") && j["jobId"].is_string()) job_id = j["jobId"].get<std::string>();
            if (j.contains("roomJson") && j["roomJson"].is_string() && !j["roomJson"].get<std::string>().empty()) {
                explicit_project = directcut::parse_room(j["roomJson"].get<std::string>()).project;
            } else if (j.contains("project") && j["project"].is_object()) {
                explicit_project = directcut::from_json_doc(j).project;
            }
            if (info.Length() >= 2 && info[1].IsFunction()) {
                progress_cb = info[1].As<Napi::Function>();
                has_cb = true;
            }
        } else if (info[0].IsObject()) {
            const auto obj = info[0].As<Napi::Object>();
            opts = parse_export_options(obj);
            if (obj.Has("jobId") && obj.Get("jobId").IsString()) job_id = obj.Get("jobId").As<Napi::String>().Utf8Value();
            if (obj.Has("roomJson") && obj.Get("roomJson").IsString()) {
                explicit_project = directcut::parse_room(obj.Get("roomJson").As<Napi::String>().Utf8Value()).project;
            }
            if (info.Length() >= 2 && info[1].IsFunction()) {
                progress_cb = info[1].As<Napi::Function>();
                has_cb = true;
            }
        } else {
            Napi::TypeError::New(env, "First argument must be optsJson string or options object").ThrowAsJavaScriptException();
            return env.Null();
        }
    } catch (const std::exception& ex) {
        auto deferred = Napi::Promise::Deferred::New(env);
        Napi::Object err_obj = Napi::Object::New(env);
        err_obj.Set("ok", false);
        err_obj.Set("error", std::string("Invalid export arguments: ") + ex.what());
        deferred.Resolve(err_obj);
        return deferred.Promise();
    }

    if (job_id.empty()) job_id = directcut::generate_uuid();
    directcut::Project proj_snap;
    if (explicit_project.has_value()) {
        proj_snap = std::move(*explicit_project);
    } else {
        std::lock_guard<std::mutex> lk(st.mu);
        proj_snap = st.project;
    }

    auto cancel_flag = std::make_shared<std::atomic<bool>>(false);
    {
        std::lock_guard<std::mutex> lk(st.export_cancel_mu);
        st.export_cancel_flags[job_id] = cancel_flag;
    }

    auto* worker = new ExportWithProgressWorker(env, job_id, std::move(proj_snap), std::move(opts), cancel_flag, progress_cb, has_cb);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value CancelExportNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
    const std::string job_id = info[0].As<Napi::String>().Utf8Value();
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.export_cancel_mu);
    auto it = st.export_cancel_flags.find(job_id);
    if (it == st.export_cancel_flags.end() || !it->second) return Napi::Boolean::New(env, false);
    it->second->store(true, std::memory_order_release);
    return Napi::Boolean::New(env, true);
}

Napi::Value ExportFcpxmlNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 3 || !info[0].IsString() || !info[1].IsString() || !info[2].IsString()) {
        Napi::TypeError::New(env, "Expected (roomJson, title, outputPath)").ThrowAsJavaScriptException();
        return env.Null();
    }
    Napi::Object out = Napi::Object::New(env);
    try {
        const auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string title = info[1].As<Napi::String>().Utf8Value();
        const std::string output_path = info[2].As<Napi::String>().Utf8Value();
        std::string err;
        const bool ok = directcut::export_fcpxml_1_10(doc.project, title, output_path, &err);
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
    const auto rgba = directcut::render_project_frame(st.project, time_sec, 320, 180, st.decoders, st.gpu);
    const auto bins = directcut::compute_histogram_64(rgba.data(), 320, 180);
    auto arr = Napi::Float32Array::New(env, 64);
    for (size_t i = 0; i < 64; ++i) arr[i] = bins[i];
    return arr;
}

Napi::Value GetBuiltInLooks(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const auto looks = directcut::ColorGrade::built_in_looks();
    auto arr = Napi::Array::New(env, looks.size());
    for (size_t i = 0; i < looks.size(); ++i) arr.Set(static_cast<uint32_t>(i), Napi::String::New(env, looks[i]));
    return arr;
}

Napi::Value json_to_napi(Napi::Env env, const nlohmann::json& j);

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
        obj.Set("responseJson", directcut::McpEngine::jsonrpc_error(nullptr, -32700, "Parse error").dump());
        return obj;
    }

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);

    const bool is_tool_call = req.is_object() && req.value("method", "") == "tools/call" &&
        req.contains("params") && req["params"].is_object();
    const std::string tname = is_tool_call ? req["params"].value("name", "") : "";
    const nlohmann::json targs = (is_tool_call && req["params"].contains("arguments") && req["params"]["arguments"].is_object())
        ? req["params"]["arguments"] : nlohmann::json::object();
    const bool skip_proj_snapshots = is_tool_call && is_readonly_mcp_tool(tname, targs);

    std::optional<directcut::Project> before_proj;
    nlohmann::json committed_show_diff;
    if (is_tool_call && !tname.empty()) {
        if (!skip_proj_snapshots) {
            if (!draft_token.empty()) {
                before_proj = st.mcp.snapshot_draft_project(draft_token);
            }
            if (!before_proj.has_value()) {
                before_proj = st.mcp.snapshot_project();
            }
        }
        if (tname == "draft_session" && targs.value("action", "") == "commit" &&
            targs.contains("token") && targs["token"].is_string()) {
            const std::string ctok = targs["token"].get<std::string>();
            if (!ctok.empty() && st.mcp.has_draft(ctok)) {
                committed_show_diff = st.mcp.compute_draft_diff(ctok);
            }
        }
    }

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

    if (is_tool_call && !tname.empty()) {
        std::optional<directcut::Project> after_proj;
        if (!skip_proj_snapshots) {
            if (!draft_token.empty()) {
                after_proj = st.mcp.snapshot_draft_project(draft_token);
            }
            if (!after_proj.has_value()) {
                after_proj = st.mcp.snapshot_project();
            }
        }
        auto sw = directcut::describe_swarm_event_for_tool(
            client_name, tname, targs,
            before_proj.has_value() ? &(*before_proj) : nullptr,
            after_proj.has_value() ? &(*after_proj) : nullptr
        );
        sw["draft"] = !draft_token.empty();
        const bool tool_err = res.response.is_object() &&
            res.response.contains("result") && res.response["result"].is_object() &&
            res.response["result"].value("isError", false);
        if (tool_err) sw["phase"] = "error";
        obj.Set("swarmEventJson", sw.dump());
        if (committed_show_diff.is_object() && committed_show_diff.value("ok", false) && res.live_project_mutated) {
            obj.Set("committedShowDiffJson", committed_show_diff.dump());
        } else if (tname == "case_library" && targs.value("action", "") == "load" &&
                   targs.value("animate", false) && res.live_project_mutated && !tool_err) {
            directcut::Project base_empty = st.project;
            base_empty.clips.clear();
            base_empty.markers.reset();
            base_empty.captions.reset();
            directcut::SavedDocument base_doc;
            base_doc.version = 1;
            base_doc.project = base_empty;
            const auto show_diff = directcut::build_magic_show_diff(base_empty, st.project);
            nlohmann::json case_diff = {
                {"ok", true},
                {"caseId", targs.value("case_id", "")},
                {"baseRoomJson", directcut::serialize_room(base_doc)},
                {"finalRoomJson", st.mcp.serialize_project_json()},
                {"planOps", show_diff["planOps"]},
                {"ghostClips", show_diff["ghostClips"]}
            };
            obj.Set("committedShowDiffJson", case_diff.dump());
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
    static const std::string kCachedSchemaJson = directcut::McpEngine::tool_definitions().dump();
    return Napi::String::New(info.Env(), kCachedSchemaJson);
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
        auto m = directcut::analyze_music_file(path, true);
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
    const auto mk = (kind == "image") ? directcut::MediaKind::Image : directcut::MediaKind::Video;
    auto ca = directcut::analyze_clip_file(path, mk, st.decoders, true);
    if (!ca.has_value()) return Napi::String::New(env, R"({"ok":false})");
    const auto moments = directcut::find_best_moments(*ca, ca->duration, 2.0, 5);
    nlohmann::json mj = nlohmann::json::array();
    for (const auto& m : moments) mj.push_back({{"start", m.start}, {"end", m.end}, {"score", m.score}});
    nlohmann::json j = {{"ok", true}, {"kind", kind}, {"samples", ca->samples.size()}, {"bestMoments", mj}};
    return Napi::String::New(env, j.dump());
}

struct AutoEditOutcome {
    bool ok = false;
    std::string error;
    std::string room_json;
    std::string base_room_json;
    std::string final_room_json;
    nlohmann::json plan_ops = nlohmann::json::array();
    nlohmann::json ghost_clips = nlohmann::json::array();
    std::string summary;
};

AutoEditOutcome run_auto_edit_core() {
    AutoEditOutcome out;
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const directcut::Project base_proj = st.mcp.snapshot_project();
    const std::string base_room = st.mcp.serialize_project_json();

    const auto res = st.mcp.call_tool("auto_edit", nlohmann::json::object(), "DirectCutUI", "");
    const bool is_err = res.value("isError", false);
    out.ok = !is_err;
    if (is_err) {
        out.error = (res.contains("content") && res["content"].is_array() && !res["content"].empty())
            ? res["content"][0].value("text", "Auto edit failed") : "Auto edit failed";
    } else {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
        const std::string final_room = st.mcp.serialize_project_json();
        const auto show_diff = directcut::build_magic_show_diff(base_proj, st.project);
        out.room_json = final_room;
        out.base_room_json = base_room;
        out.final_room_json = final_room;
        out.plan_ops = show_diff["planOps"];
        out.ghost_clips = show_diff["ghostClips"];
        out.summary = "Auto Edit: " + std::to_string(st.project.clips.size()) + " clips synced to beat";
    }
    return out;
}

Napi::Object auto_edit_outcome_to_js(Napi::Env env, const AutoEditOutcome& o) {
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", o.ok);
    if (!o.ok) {
        out.Set("error", o.error);
    } else {
        out.Set("roomJson", o.room_json);
        out.Set("baseRoomJson", o.base_room_json);
        out.Set("finalRoomJson", o.final_room_json);
        out.Set("showOps", json_to_napi(env, o.plan_ops));
        out.Set("ghostClips", json_to_napi(env, o.ghost_clips));
        out.Set("summary", o.summary);
    }
    return out;
}

Napi::Value AutoEditNative(const Napi::CallbackInfo& info) {
    return auto_edit_outcome_to_js(info.Env(), run_auto_edit_core());
}

class AutoEditWorker : public Napi::AsyncWorker {
public:
    explicit AutoEditWorker(Napi::Env env)
        : Napi::AsyncWorker(env), deferred_(Napi::Promise::Deferred::New(env)) {}
    Napi::Promise Promise() { return deferred_.Promise(); }
    void Execute() override {
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        outcome_ = run_auto_edit_core();
    }
    void OnOK() override {
        Napi::Env env = Env();
        try { deferred_.Resolve(auto_edit_outcome_to_js(env, outcome_)); }
        catch (const std::exception& ex) { deferred_.Reject(Napi::Error::New(env, ex.what()).Value()); }
    }
    void OnError(const Napi::Error& e) override { deferred_.Reject(e.Value()); }
private:
    Napi::Promise::Deferred deferred_;
    AutoEditOutcome outcome_;
};

Napi::Value AutoEditAsyncNative(const Napi::CallbackInfo& info) {
    auto* worker = new AutoEditWorker(info.Env());
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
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
    const auto res = st.mcp.call_tool("search_media", args, "DirectCutUI", "");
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
    directcut::MagicContext ctx;
    if (info.Length() >= 2 && info[1].IsNumber()) ctx.playhead = info[1].As<Napi::Number>().DoubleValue();
    if (info.Length() >= 3 && info[2].IsString()) ctx.selected_clip_id = info[2].As<Napi::String>().Utf8Value();
    if (info.Length() >= 4 && info[3].IsString()) ctx.effort = info[3].As<Napi::String>().Utf8Value();

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto plan = directcut::plan_magic_fast_path(st.project, prompt, ctx);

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
        {"effort", plan.effort},
        {"mutatesProject", plan.mutates_project},
        {"steps", steps},
        {"dag", directcut::magic_dag_to_json(plan.dag_tasks)},
        {"resolvedMentions", plan.resolved_mentions}
    };
    return Napi::String::New(env, out.dump());
}

Napi::Value CompileIntentSlotsNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        return Napi::String::New(env, R"({"matched":false,"route":"local_brain_invalid_args","steps":[],"dag":{"tasks":[]}})");
    }
    const std::string slots_json = info[0].As<Napi::String>().Utf8Value();
    directcut::MagicContext ctx;
    if (info.Length() >= 2 && info[1].IsNumber()) ctx.playhead = info[1].As<Napi::Number>().DoubleValue();
    if (info.Length() >= 3 && info[2].IsString()) ctx.selected_clip_id = info[2].As<Napi::String>().Utf8Value();
    if (info.Length() >= 4 && info[3].IsString()) ctx.effort = info[3].As<Napi::String>().Utf8Value();

    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto plan = directcut::compile_structured_intent_slots(st.project, slots_json, ctx);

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
        {"effort", plan.effort},
        {"mutatesProject", plan.mutates_project},
        {"steps", steps},
        {"dag", directcut::magic_dag_to_json(plan.dag_tasks)}
    };
    return Napi::String::New(env, out.dump());
}

Napi::Object ort_status_to_js(Napi::Env env, const directcut::OnnxRuntimeStatus& s) {
    Napi::Object obj = Napi::Object::New(env);
    obj.Set("available", s.available);
    obj.Set("path", s.path);
    obj.Set("apiVersion", s.api_version);
    obj.Set("version", s.version_string);
    return obj;
}

Napi::Value GetOnnxRuntimeStatusNative(const Napi::CallbackInfo& info) {
    return ort_status_to_js(info.Env(), directcut::get_onnx_runtime_status());
}

Napi::Value SetOnnxRuntimeDllNative(const Napi::CallbackInfo& info) {
    if (info.Length() >= 1 && info[0].IsString()) {
        directcut::set_onnx_runtime_dll_override(info[0].As<Napi::String>().Utf8Value());
    }
    return ort_status_to_js(info.Env(), directcut::get_onnx_runtime_status());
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
    const auto pre_diff = st.mcp.has_draft(tok) ? st.mcp.compute_draft_diff(tok) : nlohmann::json::object();
    const bool ok = st.mcp.commit_draft(tok);
    out.Set("ok", ok);
    if (ok) {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
        const std::string final_room = st.mcp.serialize_project_json();
        out.Set("updatedRoomJson", final_room);
        if (pre_diff.is_object() && pre_diff.value("ok", false)) {
            out.Set("baseRoomJson", pre_diff.value("baseRoomJson", final_room));
            out.Set("finalRoomJson", pre_diff.value("finalRoomJson", final_room));
            if (pre_diff.contains("planOps")) out.Set("planOps", json_to_napi(env, pre_diff["planOps"]));
            if (pre_diff.contains("ghostClips")) out.Set("ghostClips", json_to_napi(env, pre_diff["ghostClips"]));
        }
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
    return Napi::String::New(env, directcut::describe_swarm_event_for_tool(client, tool, args).dump());
}

Napi::Value json_to_napi(Napi::Env env, const nlohmann::json& j) {
    if (j.is_null()) return env.Null();
    if (j.is_boolean()) return Napi::Boolean::New(env, j.get<bool>());
    if (j.is_number_integer()) return Napi::Number::New(env, static_cast<double>(j.get<int64_t>()));
    if (j.is_number_unsigned()) return Napi::Number::New(env, static_cast<double>(j.get<uint64_t>()));
    if (j.is_number_float()) return Napi::Number::New(env, j.get<double>());
    if (j.is_string()) return Napi::String::New(env, j.get<std::string>());
    if (j.is_array()) {
        Napi::Array arr = Napi::Array::New(env, j.size());
        for (size_t i = 0; i < j.size(); ++i) arr.Set(static_cast<uint32_t>(i), json_to_napi(env, j[i]));
        return arr;
    }
    if (j.is_object()) {
        Napi::Object obj = Napi::Object::New(env);
        for (auto it = j.begin(); it != j.end(); ++it) obj.Set(it.key(), json_to_napi(env, it.value()));
        return obj;
    }
    return env.Null();
}

Napi::Value ComputeVideoScopesNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const double time_sec = (info.Length() >= 1 && info[0].IsNumber()) ? info[0].As<Napi::Number>().DoubleValue() : 0.0;
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const double aspect = static_cast<double>(std::max(1, st.project.width)) / static_cast<double>(std::max(1, st.project.height));
    uint32_t out_w = 320, out_h = 180;
    if (aspect >= 1.0) {
        out_w = 320;
        out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 / aspect)) / 2) * 2);
    } else {
        out_h = 320;
        out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(320.0 * aspect)) / 2) * 2);
    }
    const auto rgba = directcut::render_project_frame(st.project, time_sec, out_w, out_h, st.decoders, st.gpu);
    const auto sc = directcut::compute_video_scopes(rgba.data(), out_w, out_h);

    auto make_u8 = [&](const std::vector<uint8_t>& v) {
        auto arr = Napi::Uint8Array::New(env, v.size());
        if (!v.empty()) std::memcpy(arr.Data(), v.data(), v.size());
        return arr;
    };
    auto hist = Napi::Float32Array::New(env, 64);
    for (size_t i = 0; i < 64; ++i) hist[i] = sc.histogram_luma[i];

    Napi::Object stats = Napi::Object::New(env);
    stats.Set("meanLuma", sc.mean_luma);
    stats.Set("meanR", sc.mean_r);
    stats.Set("meanG", sc.mean_g);
    stats.Set("meanB", sc.mean_b);
    stats.Set("p5", sc.p5);
    stats.Set("p50", sc.p50);
    stats.Set("p95", sc.p95);
    stats.Set("clippedBlackPct", sc.clipped_black_pct);
    stats.Set("clippedWhitePct", sc.clipped_white_pct);
    stats.Set("clippedRPct", sc.clipped_r_pct);
    stats.Set("clippedGPct", sc.clipped_g_pct);
    stats.Set("clippedBPct", sc.clipped_b_pct);
    stats.Set("colorCast", sc.color_cast);
    // Snake_case aliases aligned with MCP get_scopes
    stats.Set("mean_luma", sc.mean_luma);
    stats.Set("mean_r", sc.mean_r);
    stats.Set("mean_g", sc.mean_g);
    stats.Set("mean_b", sc.mean_b);
    stats.Set("clipped_black_pct", sc.clipped_black_pct);
    stats.Set("clipped_white_pct", sc.clipped_white_pct);
    stats.Set("clipped_r_pct", sc.clipped_r_pct);
    stats.Set("clipped_g_pct", sc.clipped_g_pct);
    stats.Set("clipped_b_pct", sc.clipped_b_pct);
    stats.Set("color_cast", sc.color_cast);

    auto zone_obj = [&](const directcut::LumaZoneCast& z) {
        Napi::Object o = Napi::Object::New(env);
        o.Set("warm_cool", z.warm_cool);
        o.Set("green_magenta", z.green_magenta);
        o.Set("pixel_pct", z.pixel_pct);
        return o;
    };
    Napi::Object tonal = Napi::Object::New(env);
    tonal.Set("shadows", zone_obj(sc.shadows_cast));
    tonal.Set("midtones", zone_obj(sc.midtones_cast));
    tonal.Set("highlights", zone_obj(sc.highlights_cast));
    Napi::Array hues = Napi::Array::New(env, sc.hue_distribution_12.size());
    for (size_t i = 0; i < sc.hue_distribution_12.size(); ++i) {
        Napi::Object h = Napi::Object::New(env);
        h.Set("name", sc.hue_distribution_12[i].name);
        h.Set("pct", sc.hue_distribution_12[i].pct);
        hues.Set(static_cast<uint32_t>(i), h);
    }

    Napi::Object out = Napi::Object::New(env);
    out.Set("width", out_w);
    out.Set("height", out_h);
    out.Set("cols", directcut::VideoScopes::kCols);
    out.Set("rows", directcut::VideoScopes::kRows);
    out.Set("histogram", hist);
    out.Set("waveformLuma", make_u8(sc.waveform_luma));
    out.Set("paradeR", make_u8(sc.parade_r));
    out.Set("paradeG", make_u8(sc.parade_g));
    out.Set("paradeB", make_u8(sc.parade_b));
    out.Set("stats", stats);
    out.Set("tonalCasts", tonal);
    out.Set("hueDistribution", hues);
    out.Set("neutralPixelPct", sc.neutral_pixel_pct);
    out.Set("summary", sc.summary);
    return out;
}

struct RemoveSilencesOutcome {
    bool ok = false;
    std::string error;
    std::string room_json;
    nlohmann::json report = nlohmann::json::object();
};

RemoveSilencesOutcome run_remove_silences_core(const nlohmann::json& args) {
    RemoveSilencesOutcome out;
    auto& st = state();
    std::lock_guard<std::mutex> lk(st.mu);
    const auto res = st.mcp.call_tool("remove_silences", args, "DirectCutUI", "");
    const bool is_err = res.value("isError", false);
    const std::string txt = (res.contains("content") && res["content"].is_array() && !res["content"].empty())
        ? res["content"][0].value("text", "{}") : "{}";
    out.ok = !is_err;
    if (is_err) {
        out.error = txt;
        return out;
    }
    if (!args.value("dry_run", false)) {
        st.project = st.mcp.snapshot_project();
        st.audio.mixer().set_project(st.project);
        enqueue_timeline_audio_assets_locked(st);
    }
    out.room_json = st.mcp.serialize_project_json();
    try { out.report = nlohmann::json::parse(txt); } catch (...) {}
    return out;
}

Napi::Object remove_silences_outcome_to_js(Napi::Env env, const RemoveSilencesOutcome& o) {
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", o.ok);
    if (!o.ok) {
        out.Set("error", o.error);
        return out;
    }
    out.Set("roomJson", o.room_json);
    out.Set("report", json_to_napi(env, o.report));
    return out;
}

Napi::Value RemoveSilencesNative(const Napi::CallbackInfo& info) {
    nlohmann::json args = nlohmann::json::object();
    if (info.Length() >= 1 && info[0].IsString()) {
        try { args = nlohmann::json::parse(info[0].As<Napi::String>().Utf8Value()); } catch (...) {}
    }
    return remove_silences_outcome_to_js(info.Env(), run_remove_silences_core(args));
}

class RemoveSilencesWorker : public Napi::AsyncWorker {
public:
    RemoveSilencesWorker(Napi::Env env, nlohmann::json args)
        : Napi::AsyncWorker(env), deferred_(Napi::Promise::Deferred::New(env)), args_(std::move(args)) {}
    Napi::Promise Promise() { return deferred_.Promise(); }
    void Execute() override {
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        outcome_ = run_remove_silences_core(args_);
    }
    void OnOK() override {
        Napi::Env env = Env();
        try { deferred_.Resolve(remove_silences_outcome_to_js(env, outcome_)); }
        catch (const std::exception& ex) { deferred_.Reject(Napi::Error::New(env, ex.what()).Value()); }
    }
    void OnError(const Napi::Error& e) override { deferred_.Reject(e.Value()); }
private:
    Napi::Promise::Deferred deferred_;
    nlohmann::json args_;
    RemoveSilencesOutcome outcome_;
};

Napi::Value RemoveSilencesAsyncNative(const Napi::CallbackInfo& info) {
    nlohmann::json args = nlohmann::json::object();
    if (info.Length() >= 1 && info[0].IsString()) {
        try { args = nlohmann::json::parse(info[0].As<Napi::String>().Utf8Value()); } catch (...) {}
    }
    auto* worker = new RemoveSilencesWorker(info.Env(), std::move(args));
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value ImportCaptionsFileNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object out = Napi::Object::New(env);
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsString()) {
        out.Set("ok", false);
        out.Set("error", "Expected (roomJson, filePath, replace?)");
        return out;
    }
    try {
        auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string path_str = info[1].As<Napi::String>().Utf8Value();
        const bool replace = (info.Length() >= 3 && info[2].IsBoolean()) ? info[2].As<Napi::Boolean>().Value() : true;

        std::ifstream ifs(directcut::utf8_to_path(path_str), std::ios::binary);
        if (!ifs) {
            out.Set("ok", false);
            out.Set("error", "Cannot open subtitle file: " + path_str);
            return out;
        }
        std::ostringstream oss;
        oss << ifs.rdbuf();
        const auto cues = directcut::parse_subtitle_text(oss.str());
        if (!doc.project.captions.has_value()) doc.project.captions = directcut::CaptionTrack{};
        doc.project.captions->hidden = false;
        if (replace) doc.project.captions->overrides.clear();
        for (const auto& cue : cues) {
            std::string body = cue.text;
            if (doc.project.caption_fixes.has_value() && !doc.project.caption_fixes->empty()) {
                std::vector<std::pair<std::string, std::string>> rules(
                    doc.project.caption_fixes->begin(), doc.project.caption_fixes->end()
                );
                std::sort(rules.begin(), rules.end(), [](const auto& a, const auto& b) { return a.first.size() > b.first.size(); });
                for (const auto& [from, to] : rules) {
                    if (from.empty() || from == to) continue;
                    size_t pos = 0;
                    while ((pos = body.find(from, pos)) != std::string::npos) {
                        body.replace(pos, from.size(), to);
                        pos += to.size();
                    }
                }
            }
            doc.project.captions->overrides.push_back({cue.start, std::move(body)});
        }
        std::sort(doc.project.captions->overrides.begin(), doc.project.captions->overrides.end(),
                  [](const directcut::CaptionOverride& a, const directcut::CaptionOverride& b) { return a.time < b.time; });

        out.Set("ok", true);
        out.Set("cueCount", static_cast<uint32_t>(cues.size()));
        out.Set("roomJson", directcut::serialize_room(doc));
    } catch (const std::exception& ex) {
        out.Set("ok", false);
        out.Set("error", ex.what());
    }
    return out;
}

Napi::Value ExportCaptionsFileNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    Napi::Object out = Napi::Object::New(env);
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsString()) {
        out.Set("ok", false);
        out.Set("error", "Expected (roomJson, filePath, format?)");
        return out;
    }
    try {
        const auto doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
        const std::string path_str = info[1].As<Napi::String>().Utf8Value();
        std::string fmt = (info.Length() >= 3 && info[2].IsString()) ? info[2].As<Napi::String>().Utf8Value() : "";
        const auto fp = directcut::utf8_to_path(path_str);
        if (fmt.empty()) {
            std::string ext = fp.extension().string();
            for (char& ch : ext) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
            fmt = (ext == ".vtt") ? "vtt" : "srt";
        }
        std::error_code ec;
        if (fp.has_parent_path()) std::filesystem::create_directories(fp.parent_path(), ec);
        const std::string payload = (fmt == "vtt")
            ? directcut::serialize_captions_vtt(doc.project, true)
            : directcut::serialize_captions_srt(doc.project, true);
        std::ofstream ofs(fp, std::ios::binary | std::ios::trunc);
        if (!ofs) {
            out.Set("ok", false);
            out.Set("error", "Cannot open output subtitle file: " + path_str);
            return out;
        }
        ofs.write(payload.data(), static_cast<std::streamsize>(payload.size()));
        ofs.flush();
        const size_t cue_count = directcut::parse_subtitle_text(payload).size();
        out.Set("ok", true);
        out.Set("format", fmt);
        out.Set("path", path_str);
        out.Set("cueCount", static_cast<uint32_t>(cue_count));
    } catch (const std::exception& ex) {
        out.Set("ok", false);
        out.Set("error", ex.what());
    }
    return out;
}

struct HealthCheckOutcome {
    bool ok = false;
    bool mutated = false;
    std::string error;
    std::string room_json;
    nlohmann::json report = nlohmann::json::object();
};

HealthCheckOutcome run_health_check_core(const std::string& room_json, const std::string& opts_str) {
    HealthCheckOutcome out;
    try {
        auto doc = directcut::parse_room(room_json);
        nlohmann::json opts_j = nlohmann::json::object();
        if (!opts_str.empty()) {
            try { opts_j = nlohmann::json::parse(opts_str); } catch (...) {}
        }
        directcut::HealthCheckOptions opts;
        opts.auto_fix = opts_j.value("auto_fix", false);
        opts.prune_unused_media = opts_j.value("prune_unused_media", false);
        opts.check_loudness = opts_j.value("check_loudness", false);
        if (opts_j.contains("fix_codes") && opts_j["fix_codes"].is_array()) {
            for (const auto& fc : opts_j["fix_codes"]) {
                if (fc.is_string()) opts.fix_codes.insert(fc.get<std::string>());
            }
        }
        if (opts.check_loudness && doc.project.duration() > 0.05) {
            directcut::AudioMixerCore mixer;
            mixer.set_project(doc.project);
            for (const auto& a : doc.project.assets) {
                if (!a.has_audio && a.kind != directcut::MediaKind::Audio) continue;
                auto pcm = directcut::decode_audio_48k_stereo(a.playable_path.value_or(a.path), 180.0);
                if (!pcm.empty()) mixer.register_pcm_asset(a.id, std::move(pcm));
            }
            const double span = std::min(doc.project.duration(), 180.0);
            const int64_t total_samples = static_cast<int64_t>(std::llround(span * directcut::AudioMixerCore::kSampleRate));
            if (total_samples > 0) {
                std::vector<float> buf(static_cast<size_t>(total_samples) * 2, 0.0f);
                constexpr int64_t kChunk = 8192;
                for (int64_t off = 0; off < total_samples; off += kChunk) {
                    const size_t n = static_cast<size_t>(std::min<int64_t>(kChunk, total_samples - off));
                    mixer.render_block(off, buf.data() + static_cast<size_t>(off) * 2, n);
                }
                const auto lu = directcut::measure_loudness_bs1770(buf.data(), static_cast<size_t>(total_samples));
                if (lu.valid) {
                    opts.measured_lufs = lu.lufs;
                    opts.measured_true_peak_dbtp = lu.true_peak_dbtp;
                }
            }
        }

        const auto rep = directcut::run_project_health_check(doc.project, opts);
        out.ok = true;
        out.mutated = rep.project_mutated;
        out.room_json = directcut::serialize_room(doc);
        out.report = rep.to_json();
    } catch (const std::exception& ex) {
        out.ok = false;
        out.error = ex.what();
    }
    return out;
}

Napi::Object health_check_outcome_to_js(Napi::Env env, const HealthCheckOutcome& o) {
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", o.ok);
    if (!o.ok) {
        out.Set("error", o.error);
        return out;
    }
    out.Set("mutated", o.mutated);
    out.Set("roomJson", o.room_json);
    out.Set("report", json_to_napi(env, o.report));
    return out;
}

Napi::Value RunProjectHealthCheckNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::Object out = Napi::Object::New(env);
        out.Set("ok", false);
        out.Set("error", "Expected (roomJson, optsJson?)");
        return out;
    }
    const std::string room_json = info[0].As<Napi::String>().Utf8Value();
    const std::string opts_str = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    return health_check_outcome_to_js(env, run_health_check_core(room_json, opts_str));
}

class HealthCheckWorker : public Napi::AsyncWorker {
public:
    HealthCheckWorker(Napi::Env env, std::string room_json, std::string opts_str)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          room_json_(std::move(room_json)),
          opts_str_(std::move(opts_str)) {}
    Napi::Promise Promise() { return deferred_.Promise(); }
    void Execute() override {
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        outcome_ = run_health_check_core(room_json_, opts_str_);
    }
    void OnOK() override {
        Napi::Env env = Env();
        try { deferred_.Resolve(health_check_outcome_to_js(env, outcome_)); }
        catch (const std::exception& ex) { deferred_.Reject(Napi::Error::New(env, ex.what()).Value()); }
    }
    void OnError(const Napi::Error& e) override { deferred_.Reject(e.Value()); }
private:
    Napi::Promise::Deferred deferred_;
    std::string room_json_;
    std::string opts_str_;
    HealthCheckOutcome outcome_;
};

Napi::Value RunProjectHealthCheckAsyncNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string room_json = (info.Length() >= 1 && info[0].IsString()) ? info[0].As<Napi::String>().Utf8Value() : "";
    const std::string opts_str = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    auto* worker = new HealthCheckWorker(env, room_json, opts_str);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

struct TranscribeOutcome {
    bool ok = false;
    std::string error;
    std::string status;
    std::string backend;
    std::string model_used;
    std::string note;
    std::string language;
    uint32_t word_count = 0;
    int cue_count = 0;
    std::string full_text;
    std::string room_json;
};

TranscribeOutcome run_transcribe_core(const std::string& room_json, const std::string& opts_str) {
    TranscribeOutcome out;
    try {
        auto doc = directcut::parse_room(room_json);
        nlohmann::json opts_j = nlohmann::json::object();
        if (!opts_str.empty()) {
            try { opts_j = nlohmann::json::parse(opts_str); } catch (...) {}
        }
        std::string target_asset_id = opts_j.value("assetId", "");
        std::string target_file;
        if (!target_asset_id.empty()) {
            if (const auto* a = doc.project.find_asset(target_asset_id)) {
                target_file = a->playable_path.value_or(a->path);
            }
        }
        if (target_file.empty()) {
            for (const auto& c : doc.project.clips) {
                if ((c.kind == directcut::ClipKind::Video || c.kind == directcut::ClipKind::Audio) && c.asset_id.has_value()) {
                    if (const auto* a = doc.project.find_asset(*c.asset_id); a && (a->has_audio || a->kind == directcut::MediaKind::Audio)) {
                        target_asset_id = a->id;
                        target_file = a->playable_path.value_or(a->path);
                        break;
                    }
                }
            }
        }
        if (target_file.empty()) {
            for (const auto& a : doc.project.assets) {
                if (a.has_audio || a.kind == directcut::MediaKind::Audio) {
                    target_asset_id = a.id;
                    target_file = a.playable_path.value_or(a.path);
                    break;
                }
            }
        }
        if (target_file.empty()) {
            out.ok = false;
            out.error = "No audio-bearing media asset found in project.";
            return out;
        }

        directcut::AsrOptions aopts;
        aopts.language = opts_j.value("language", "auto");
        aopts.whisper_bin = opts_j.value("whisperBin", "");
        aopts.model_path = opts_j.value("modelPath", "");
        aopts.force = opts_j.value("force", false);
        aopts.vad_fallback = opts_j.value("vadFallback", true);
        const bool apply_caps = opts_j.value("applyToCaptions", true);
        const int max_chars = opts_j.value("maxCharsPerLine", 36);
        const bool replace_existing = opts_j.value("replaceExisting", true);

        const auto tres = directcut::transcribe_media_offline(target_file, aopts);
        int cues = 0;
        if (tres.ok && !tres.transcript.empty() && apply_caps) {
            cues = directcut::apply_transcript_to_captions(doc.project, target_asset_id, tres.transcript, max_chars, replace_existing);
        }
        out.ok = tres.ok;
        out.status = tres.status;
        out.backend = tres.backend;
        out.model_used = tres.model_used;
        out.note = tres.note;
        out.language = tres.transcript.language;
        out.word_count = static_cast<uint32_t>(tres.transcript.words.size());
        out.cue_count = cues;
        out.full_text = tres.transcript.full_text();
        if (cues > 0) {
            out.room_json = directcut::serialize_room(doc);
        }
    } catch (const std::exception& ex) {
        out.ok = false;
        out.error = ex.what();
    }
    return out;
}

Napi::Object transcribe_outcome_to_js(Napi::Env env, const TranscribeOutcome& o) {
    Napi::Object out = Napi::Object::New(env);
    out.Set("ok", o.ok);
    if (!o.error.empty()) {
        out.Set("error", o.error);
        if (!o.ok) return out;
    }
    out.Set("status", o.status);
    out.Set("backend", o.backend);
    if (!o.model_used.empty()) out.Set("modelUsed", o.model_used);
    out.Set("note", o.note);
    out.Set("language", o.language);
    out.Set("wordCount", o.word_count);
    out.Set("cueCount", o.cue_count);
    out.Set("fullText", o.full_text);
    if (!o.room_json.empty()) {
        out.Set("roomJson", o.room_json);
    }
    return out;
}

Napi::Value TranscribeMediaNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::Object out = Napi::Object::New(env);
        out.Set("ok", false);
        out.Set("error", "Expected (roomJson, optsJson?)");
        return out;
    }
    const std::string room_json = info[0].As<Napi::String>().Utf8Value();
    const std::string opts_str = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    return transcribe_outcome_to_js(env, run_transcribe_core(room_json, opts_str));
}

class TranscribeMediaWorker : public Napi::AsyncWorker {
public:
    TranscribeMediaWorker(Napi::Env env, std::string room_json, std::string opts_str)
        : Napi::AsyncWorker(env),
          deferred_(Napi::Promise::Deferred::New(env)),
          room_json_(std::move(room_json)),
          opts_str_(std::move(opts_str)) {}
    Napi::Promise Promise() { return deferred_.Promise(); }
    void Execute() override {
        WorkerFlightGuard flight(state());
        if (!flight.acquired()) return;
        outcome_ = run_transcribe_core(room_json_, opts_str_);
    }
    void OnOK() override {
        Napi::Env env = Env();
        try { deferred_.Resolve(transcribe_outcome_to_js(env, outcome_)); }
        catch (const std::exception& ex) { deferred_.Reject(Napi::Error::New(env, ex.what()).Value()); }
    }
    void OnError(const Napi::Error& e) override { deferred_.Reject(e.Value()); }
private:
    Napi::Promise::Deferred deferred_;
    std::string room_json_;
    std::string opts_str_;
    TranscribeOutcome outcome_;
};

Napi::Value TranscribeMediaAsyncNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::string room_json = (info.Length() >= 1 && info[0].IsString()) ? info[0].As<Napi::String>().Utf8Value() : "";
    const std::string opts_str = (info.Length() >= 2 && info[1].IsString()) ? info[1].As<Napi::String>().Utf8Value() : "";
    auto* worker = new TranscribeMediaWorker(env, room_json, opts_str);
    auto promise = worker->Promise();
    worker->Queue();
    return promise;
}

Napi::Value BuildMagicShowDiffNative(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsString()) {
        return Napi::String::New(env, R"({"planOps":[],"ghostClips":[]})");
    }
    try {
        const auto base_doc = directcut::parse_room(info[0].As<Napi::String>().Utf8Value());
        const auto final_doc = directcut::parse_room(info[1].As<Napi::String>().Utf8Value());
        const auto diff = directcut::build_magic_show_diff(base_doc.project, final_doc.project);
        return Napi::String::New(env, diff.dump());
    } catch (...) {
        return Napi::String::New(env, R"({"planOps":[],"ghostClips":[]})");
    }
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

    // Also stop background audio loader, cut preloader & WASAPI audio threads cleanly before Node tears down the environment.
    env.AddCleanupHook([]() {
        auto& st = state();
        st.cancel_all_exports();
        st.stop_audio_loader();
        st.preloader.shutdown();
        if (st.playback_gate_held.exchange(false, std::memory_order_acq_rel)) {
            directcut::PlaybackGate::shared().end_playback();
        }
        st.close_preview_ring();
        st.audio.shutdown();
        st.decoders.clear();
    });
    exports.Set("setProjectJson", Napi::Function::New(env, SetProjectJson));
    exports.Set("renderFrame", Napi::Function::New(env, RenderFrame));
    exports.Set("renderFrameAsync", Napi::Function::New(env, RenderFrameAsync));
    exports.Set("renderFrameRawRgbaAsync", Napi::Function::New(env, RenderFrameRawRgbaAsync));
    exports.Set("getPreviewTransportStats", Napi::Function::New(env, GetPreviewTransportStatsNative));
    exports.Set("setHdr16fPreview", Napi::Function::New(env, SetHdr16fPreviewNative));
    exports.Set("setPreviewOptions", Napi::Function::New(env, SetHdr16fPreviewNative));
    exports.Set("renderAssetFrameAsync", Napi::Function::New(env, RenderAssetFrameAsync));
    exports.Set("extractFilmstripAsync", Napi::Function::New(env, ExtractFilmstripAsync));
    exports.Set("warmAssetCacheAsync", Napi::Function::New(env, WarmAssetCacheAsync));
    exports.Set("renderThumbnail", Napi::Function::New(env, RenderThumbnail));
    exports.Set("audioControl", Napi::Function::New(env, AudioControl));
    exports.Set("getAudioMeters", Napi::Function::New(env, GetAudioMeters));
    exports.Set("getEnhanceProgress", Napi::Function::New(env, GetEnhanceProgress));
    exports.Set("listSystemFonts", Napi::Function::New(env, ListSystemFonts));
    exports.Set("exportProject", Napi::Function::New(env, ExportProjectNative));
    exports.Set("exportProjectAsync", Napi::Function::New(env, ExportProjectAsyncNative));
    exports.Set("exportProjectWithProgress", Napi::Function::New(env, ExportProjectWithProgressNative));
    exports.Set("cancelExport", Napi::Function::New(env, CancelExportNative));
    exports.Set("exportFcpxml", Napi::Function::New(env, ExportFcpxmlNative));
    exports.Set("computeFrameHistogram64", Napi::Function::New(env, ComputeFrameHistogram64));
    exports.Set("getBuiltInLooks", Napi::Function::New(env, GetBuiltInLooks));
    exports.Set("mcpDispatch", Napi::Function::New(env, McpDispatch));
    exports.Set("mcpToolList", Napi::Function::New(env, McpToolList));
    exports.Set("syncUiState", Napi::Function::New(env, SyncUiStateNative));
    exports.Set("setSamplesDir", Napi::Function::New(env, SetSamplesDirNative));
    exports.Set("analyzeMedia", Napi::Function::New(env, AnalyzeMediaNative));
    exports.Set("autoEdit", Napi::Function::New(env, AutoEditNative));
    exports.Set("autoEditAsync", Napi::Function::New(env, AutoEditAsyncNative));
    exports.Set("searchMedia", Napi::Function::New(env, SearchMediaNative));
    exports.Set("planMagicFastPath", Napi::Function::New(env, PlanMagicFastPathNative));
    exports.Set("compileIntentSlots", Napi::Function::New(env, CompileIntentSlotsNative));
    exports.Set("getOnnxRuntimeStatus", Napi::Function::New(env, GetOnnxRuntimeStatusNative));
    exports.Set("setOnnxRuntimePath", Napi::Function::New(env, SetOnnxRuntimeDllNative));
    exports.Set("setOnnxRuntimeDll", Napi::Function::New(env, SetOnnxRuntimeDllNative));
    exports.Set("openDraft", Napi::Function::New(env, OpenDraftNative));
    exports.Set("computeDraftDiff", Napi::Function::New(env, ComputeDraftDiffNative));
    exports.Set("commitDraft", Napi::Function::New(env, CommitDraftNative));
    exports.Set("discardDraft", Napi::Function::New(env, DiscardDraftNative));
    exports.Set("describeSwarmEvent", Napi::Function::New(env, DescribeSwarmEventNative));
    exports.Set("computeVideoScopes", Napi::Function::New(env, ComputeVideoScopesNative));
    exports.Set("removeSilences", Napi::Function::New(env, RemoveSilencesNative));
    exports.Set("removeSilencesAsync", Napi::Function::New(env, RemoveSilencesAsyncNative));
    exports.Set("importCaptionsFile", Napi::Function::New(env, ImportCaptionsFileNative));
    exports.Set("exportCaptionsFile", Napi::Function::New(env, ExportCaptionsFileNative));
    exports.Set("runProjectHealthCheck", Napi::Function::New(env, RunProjectHealthCheckNative));
    exports.Set("runProjectHealthCheckAsync", Napi::Function::New(env, RunProjectHealthCheckAsyncNative));
    exports.Set("transcribeMedia", Napi::Function::New(env, TranscribeMediaNative));
    exports.Set("transcribeMediaAsync", Napi::Function::New(env, TranscribeMediaAsyncNative));
    exports.Set("buildMagicShowDiff", Napi::Function::New(env, BuildMagicShowDiffNative));
    return exports;
}

} // namespace

NODE_API_MODULE(directcut_core, Init)
