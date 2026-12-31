// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/kitty_preview.hpp"
#include "directstudio/studio_types.hpp"

namespace directstudio {

struct DiscoveredModelInfo {
    std::string name;
    std::string path;
    std::string source;
    std::string family;
    double size_mb = 0.0;
    bool can_image = false;
    bool can_video = false;
};

struct TelaHardwareInfo {
    bool ok = false;
    bool configured = false;
    std::string gpu_name;
    int total_vram_mib = 0;
    int free_vram_mib = 0;
    int sm_arch = 0;
    std::string tela_version;
    std::vector<std::string> missing_components;
    std::vector<DiscoveredModelInfo> discovered_checkpoints;
    std::vector<DiscoveredModelInfo> discovered_loras;
    std::string raw_json;
    std::string error_code;
    std::string error;
    bool l2_hints = false;
    std::string cuda_toolkit;
    int host_ram_avail_mb = 0;
};

struct ExecutionPlan {
    std::string mode = "low_vram_serial_budget"; // high_vram_split_workers | balanced_split | low_vram_serial_budget
    std::string recommended_vram_budget = "auto";
    bool allow_concurrent_serve_and_upscale = false;
    bool allow_pixel_upscaler_in_serve = false; // always false on >=24GB to avoid base model deload
    std::string rationale;
};

struct LocalTelaConfig;
struct ServeModelRecipe;

struct ModelResidencyPolicy {
    std::string mode = "keep_resident";          // keep_resident | idle_timeout | unload_after_each | off
    int max_resident_slots = 1;                  // 1..4
    int idle_seconds = 300;                      // 10..86400 (idle_timeout mode, native --idle-unload-seconds)
    std::string unload_granularity = "soft";     // soft (/free keep process shell) | hard (stop process shell)
};

ModelResidencyPolicy resolve_model_residency_policy(const LocalTelaConfig& local, int total_vram_mib);
std::string decide_post_job_residency_action(
    const ModelResidencyPolicy& policy,
    bool queue_busy,
    int batch_scope_count,
    double sec_since_last_drain,
    int in_flight,
    int jobs_in_progress,
    int jobs_queued);
bool parse_tela_semver(const std::string& version_text, int& major, int& minor, int& patch);
bool tela_version_at_least(const std::string& version_text, int req_major, int req_minor, int req_patch);
inline bool tela_version_supports_residency(const std::string& version_text) {
    return tela_version_at_least(version_text, 0, 5, 26);
}

struct TelaPerfStats {
    std::string load_s;
    std::string enc_s;
    std::string dit_s;
    std::string vae_s;
    std::string total_s;
    std::string peak_vram;
    std::string streamed_blocks;
    bool deload_detected = false;
    std::string raw_line;
};

struct ProcessRunResult {
    int exit_code = -1;
    bool timed_out = false;
    bool cancelled = false;
    double wall_sec = 0.0;
    std::string output;
    TelaPerfStats perf;
    std::string error_code;
    std::string error;
    std::string served_via = "cli"; // "cli" | "serve_resident" | "serve_manual"
};

struct HttpResponse {
    int status_code = 0;
    std::string body;
    std::map<std::string, std::string> headers;
    std::string error;
    bool ok() const { return error.empty() && status_code >= 200 && status_code < 300; }
};

struct ServeWorkerStatus {
    std::string worker_id;
    std::string model_label;
    int port = 0;
    bool running = false;
    bool ready = false;
    bool weights_loaded = false;
    bool start_free = false;
    int idle_unload_seconds = 0;
    int vram_free_mb = 0;
    int jobs_in_progress = 0;
    std::string log_path;
    bool auto_managed = false;
    std::string residency_key;
    int in_flight = 0;
    int idle_remaining_sec = -1;
    std::string cuda_graph_state;
    int text_evictions = 0;
    int aux_evictions = 0;
    std::string degraded_reason;
};

struct RenderJobRecord {
    std::string job_id;
    std::string shot_id;
    std::string label;
    QualityTier tier = QualityTier::Draft;
    JobStatus status = JobStatus::Queued;
    std::string output_path;
    std::string log_path;
    double wall_sec = 0.0;
    std::string input_fingerprint;
    std::string error;
    TelaPerfStats perf;
    bool attach_take = true;
    std::string preview_take_path;
    std::string served_via = "cli";
    std::string residency_mode_override;
};

struct MediaProbeInfo {
    bool ok = false;
    int width = 0;
    int height = 0;
    int nb_frames = 0;
    double fps = 0.0;
    double duration_sec = 0.0;
    bool has_audio = false;
    int audio_sr = 0;
    double av_drift_ms = 0.0;
    double av_start_delta_ms = 0.0;
    bool decode_xerror_ok = true;
    std::string codec_name;
    std::string error;
};

struct LocalTelaConfig {
    std::string config_path;
    bool loaded_from_file = false;
    std::string active_version_id;
    std::string tela_exe;
    std::string models_dir;
    std::vector<std::string> extra_model_dirs;
    std::map<std::string, std::string> registered_files;
    std::string indextts_dir;
    std::string voxcpm2_dir;
    std::string yue2_dir;
    std::string yue2_mcp_url;
    bool yue2_auto_pause_vram = true;
    std::string hf_endpoint;
    std::string hf_token;
    // v2.10.0 低显存四档与卸载偏好（来自 tela.json）
    std::string spill_dir;
    std::string vram_budget;
    std::string vram_tier_preset;
    std::string video_vae_quant;
    bool auto_downscale_refs_1024 = true;
    bool allow_low_vram_spectral = false;
    std::string residency_mode;          // keep_resident | idle_timeout | unload_after_each | off (empty = auto)
    int residency_max_slots = -1;        // 1..4, -1 = auto by total VRAM
    int residency_idle_seconds = -1;     // 10..86400, -1 = default 300
    std::string residency_granularity;   // soft | hard (empty = soft)
};

/// Sentinel value in `env_overrides` to explicitly remove an inherited variable from child process environment.
inline constexpr const char* kEnvUnsetSentinel = "\x01UNSET";

/// Returns the local machine Tela config path (`%APPDATA%\DirectCut\engines\tela.json`,
/// overridable via `DIRECTCUT_TELA_CONFIG_PATH` for isolated tests).
std::string default_local_tela_config_path();

/// Loads local `%APPDATA%\DirectCut\engines\tela.json` (never throws; returns empty struct if missing).
LocalTelaConfig load_local_tela_config();

/// Resolves deduplicated model search roots in priority order:
/// explicit cfg dirs -> local tela.json (modelsDir, extraModelDirs) -> env (TELA_MODELS, COMFYUI_MODELS).
std::vector<std::string> resolve_tela_model_roots(const TelaConfig& cfg);

/// Resolves a model weight file from explicit path, registeredFiles, or standard subdirs under resolved model roots.
std::string resolve_tela_model_file(
    const TelaConfig& cfg,
    const std::string& explicit_or_filename,
    const std::vector<std::string>& subdirs,
    const std::vector<std::string>& fallback_filenames = {});

/// Resolves optional external TTS directory ('indextts' | 'voxcpm2') from tela.json -> DIRECTCUT_* -> DIRECTSTUDIO_*.
std::string resolve_external_tts_dir(const std::string& engine_id);

/// Locates `tela.exe` from explicit preferred path, `%APPDATA%\DirectCut\engines\tela.json`,
/// `DIRECTCUT_TELA_EXE` (compat `DIRECTSTUDIO_TELA_EXE`), or system `PATH`. Returns empty string if unconfigured.
std::string resolve_tela_executable(const std::string& preferred = {});

/// Locates bundled or system `ffmpeg.exe` / `ffprobe.exe`.
std::string resolve_ffmpeg_executable();
std::string resolve_ffprobe_executable();

/// Executes an arbitrary external CLI safely inside a Windows JobObject.
ProcessRunResult run_external_process(
    const std::string& exe_path,
    const std::vector<std::string>& args,
    const std::map<std::string, std::string>& env_overrides = {},
    const std::string& log_path = {},
    int timeout_sec = 180,
    const std::atomic<bool>* cancel_flag = nullptr);

enum class ReferenceMediaKind { Image, Video };

bool validate_reference_media_kind(const std::string& path, ReferenceMediaKind expected, std::string& error);

/// Probes a video/image/audio file via `ffprobe` (and optional `ffmpeg -xerror` full decode verification).
MediaProbeInfo probe_media_file(const std::string& path, bool run_xerror_check = false);

/// Plans high-VRAM split vs low-VRAM streaming execution based on hardware telemetry.
ExecutionPlan plan_execution(const TelaHardwareInfo& hw);

/// Parses `[tela:perf]` and `upscaler deloaded` markers from Tela log output.
TelaPerfStats parse_tela_perf(const std::string& text);

/// WinHTTP GET / POST / generic helpers for local `127.0.0.1` servers and BYOK / LAN remote providers.
HttpResponse http_get(const std::string& url, const std::map<std::string, std::string>& headers = {}, int timeout_ms = 5000);
HttpResponse http_post_json(const std::string& url, const nlohmann::json& body, const std::map<std::string, std::string>& headers = {}, int timeout_ms = 120000);
HttpResponse http_delete(const std::string& url, const std::map<std::string, std::string>& headers = {}, int timeout_ms = 5000);
HttpResponse http_download_bytes(const std::string& url, const std::map<std::string, std::string>& headers = {}, int timeout_ms = 60000);

class TelaRuntime {
public:
    explicit TelaRuntime(TelaConfig config = {});
    ~TelaRuntime();

    TelaRuntime(const TelaRuntime&) = delete;
    TelaRuntime& operator=(const TelaRuntime&) = delete;

    void set_config(TelaConfig cfg);
    const TelaConfig& config() const { return config_; }

    /// Builds sanitized child environment overrides for spawning `tela.exe` (strips PROGRAMFILES/PROGRAMW6432 on Chinese Windows).
    std::map<std::string, std::string> build_child_env() const;

    /// Runs `tela doctor --json` and parses GPU/VRAM telemetry (with 30s TTL cache unless force_refresh).
    TelaHardwareInfo run_doctor(bool force_refresh = false) const;

    /// Finds a running & healthy resident `tela serve` worker by preset label ('ideogram' | 'h3_fl2va').
    std::optional<std::pair<ServeWorkerStatus, std::string>> find_ready_worker(const std::string& model_label) const;

    /// Routes eligible still image generation through resident `tela serve` (`/v1/images/generations`), returning false for graceful CLI fallback.
    bool try_render_image_via_serve(
        const StudioShot& shot,
        const std::string& output_path,
        ProcessRunResult& out_res,
        std::string& out_worker_id,
        const std::string& residency_mode_override = {});

    /// Routes eligible Draft/BalancedLatentUp video generation (T2VA/I2VA/FL2VA) through resident `tela serve` (`/v1/videos`), returning false for graceful CLI fallback.
    bool try_render_video_via_serve(
        const StudioShot& shot,
        QualityTier tier,
        const std::vector<StudioAsset>& assets,
        const std::string& compiled_prompt,
        const std::string& output_path,
        ProcessRunResult& out_res,
        std::string& out_worker_id,
        const std::atomic<bool>* cancel_flag = nullptr,
        const std::string& residency_mode_override = {});

    ModelResidencyPolicy current_residency_policy();
    bool set_residency_policy(const ModelResidencyPolicy& policy, std::string& err);
    nlohmann::json get_residency_info();
    void apply_post_image_residency(
        const std::string& worker_id,
        bool will_run_pixel_upscale,
        const std::string& residency_mode_override = {});
    void on_render_queue_activity(bool queue_busy, int batch_scope_count, const std::string& mode_override = {});
    int queue_in_flight_count() const;

    /// Executes `tela render ...` synchronously in a Windows JobObject-managed process.
    ProcessRunResult run_render_cli(
        const std::vector<std::string>& args,
        const std::string& log_path = {},
        int timeout_sec = 420,
        const std::atomic<bool>* cancel_flag = nullptr) const;

    /// Manages persistent `tela serve` workers (`deload`-safe split pool).
    bool start_serve_worker(
        const std::string& worker_id,
        const std::string& model_label,
        int port,
        const std::vector<std::string>& serve_args,
        const std::string& api_key,
        const std::string& log_path,
        std::string& out_error,
        bool start_free = false,
        int idle_unload_seconds = 0);

    bool free_serve_worker(const std::string& worker_id, nlohmann::json* out_resp = nullptr);
    int free_all_workers();
    bool stop_serve_worker(const std::string& worker_id);
    void stop_all_workers();
    std::vector<ServeWorkerStatus> list_workers() const;

    /// Returns latest parsed inline Kitty/HUD preview telemetry from active/last render.
    LivePreviewSnapshot live_preview() const;

private:
    struct WorkerEntry;
    struct ServeSlotHandle;

    bool find_auto_slot_for_recipe(const std::string& residency_key, ServeSlotHandle& out);
    bool ensure_resident_slot(
        const ServeModelRecipe& recipe,
        const ModelResidencyPolicy& policy,
        ServeSlotHandle& out,
        std::string& err);
    bool begin_worker_request(const std::string& worker_id);
    void end_worker_request(const std::string& worker_id);
    bool free_or_stop_auto_slot(const std::string& worker_id, bool hard);
    void residency_housekeeping_loop();
    std::string detect_tela_version_for_exe(const std::string& exe_path) const;

    TelaConfig config_;
    mutable std::mutex mu_;
    std::map<std::string, std::unique_ptr<WorkerEntry>> workers_;
    mutable std::mutex preview_mu_;
    mutable LivePreviewSnapshot live_preview_;
    mutable std::mutex doctor_mu_;
    mutable std::optional<TelaHardwareInfo> cached_doctor_;
    mutable std::chrono::steady_clock::time_point cached_doctor_at_{};

    mutable std::mutex residency_mu_;
    std::mutex policy_mu_;
    std::optional<ModelResidencyPolicy> policy_override_;
    std::string last_job_mode_override_;
    std::mutex res_cv_mu_;
    std::condition_variable res_cv_;
    std::thread res_thread_;
    std::atomic<bool> res_stop_{false};
    std::atomic<bool> render_queue_busy_{false};
    std::atomic<int> batch_scope_count_{0};
    std::atomic<int64_t> last_queue_drain_steady_ms_{0};
    mutable std::mutex ver_mu_;
    mutable std::string cached_version_for_exe_;
    mutable std::string cached_tela_version_str_;
};

class RenderJobQueue {
public:
    using CompletionCallback = std::function<void(const RenderJobRecord&)>;
    using FastExecutor = std::function<bool(ProcessRunResult&, const std::atomic<bool>*)>;

    explicit RenderJobQueue(TelaRuntime& runtime);
    ~RenderJobQueue();

    void set_on_complete(CompletionCallback cb);

    std::string enqueue_cli_job(
        const std::string& shot_id,
        const std::string& label,
        QualityTier tier,
        const std::vector<std::string>& render_args,
        const std::string& output_path,
        const std::string& log_path,
        std::string input_fingerprint = {},
        FastExecutor fast_executor = nullptr,
        std::vector<std::string> stage2_upscale_args = {},
        std::string stage1_output_path = {},
        std::string stage2_label = {},
        bool attach_take = true,
        std::string preview_take_path = {},
        std::string residency_mode_override = {});

    void begin_batch_scope();
    void end_batch_scope();
    int batch_scope_count() const { return batch_scope_count_.load(); }

    bool cancel_job(const std::string& job_id);
    std::optional<RenderJobRecord> get_job(const std::string& job_id) const;
    std::vector<RenderJobRecord> list_jobs() const;
    void wait_all();

private:
    struct PendingJob;
    void worker_loop();

    TelaRuntime& runtime_;
    mutable std::mutex mu_;
    std::condition_variable cv_;
    std::vector<std::shared_ptr<PendingJob>> queue_;
    std::vector<std::shared_ptr<PendingJob>> all_jobs_;
    bool stopping_ = false;
    std::atomic<int> batch_scope_count_{0};
    CompletionCallback on_complete_;
    std::thread worker_;
};

} // namespace directstudio
