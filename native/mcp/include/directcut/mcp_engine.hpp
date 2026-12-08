#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/ai_engine.hpp"
#include "directcut/audio_engine.hpp"
#include "directcut/editor_model.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/media_engine.hpp"

#include <unordered_set>

namespace directcut {

struct ExportJobRecord {
    std::string job_id;
    std::string output_path;
    std::string size_label;
    std::string status = "done"; // waiting | running | done | failed | cancelled
    std::string stage;
    std::string encoder;
    std::string error;
    std::string note;
    double progress = 1.0;
    std::optional<double> target_lufs;
    std::optional<double> loudness_lufs;
    std::optional<double> true_peak_dbtp;
    std::shared_ptr<std::atomic<bool>> cancel_flag;
};

struct DraftSession {
    std::string token;
    Project base;
    EditorModel model;
    double playhead = 0.0;
    int calls = 0;
    std::string last_tool;
    uint64_t last_used = 0;

    explicit DraftSession(std::string tok, Project initial)
        : token(std::move(tok)), base(initial), model(std::move(initial)) {}
};

/// Optional host telemetry hooks so `get_telemetry` returns live AudioEngine meters,
/// SharedFrameRing/preview transport telemetry, and HDR16F preview toggle in both Addon & CLI modes.
struct McpTelemetryHooks {
    std::function<AudioMeterSnapshot()> get_audio_meters;
    std::function<nlohmann::json()> get_preview_transport;
    std::function<bool(bool)> set_hdr16f_preview;
};

/// Single-source-of-truth C++20 MCP engine implementing all 82 full-software DirectCut tools,
/// `?draft=<token>` isolated sandbox + semantic diff, bidirectional UI control, and JSON-RPC 2.0 dispatch.
class McpEngine {
public:
    static constexpr uint16_t kDefaultPort = 47920;
    static constexpr size_t kMaxDrafts = 32;

    McpEngine(DecoderPool& decoders, WgpuCompositor& gpu);
    ~McpEngine();

    // Static handshake & 82-tool catalog (usable headless without opening the editor).
    static const std::string& instructions();
    static nlohmann::json tool_definitions();
    static std::optional<nlohmann::json> handle_handshake(const nlohmann::json& req);
    static bool opens_editor(const std::string& method);
    static nlohmann::json jsonrpc_error(const nlohmann::json& id, int code, const std::string& message);
    static nlohmann::json tool_failure(const std::string& message);
    /// Formats a provenance entry for Downloads/Sources.txt (supports MCP schema `source_page` + `licence` and legacy `license`/`credit`).
    static std::string format_download_source_entry(
        const std::string& filename,
        const std::string& url,
        const nlohmann::json& args,
        const std::string& iso_utc_timestamp = ""
    );

    // Project & workspace state synchronization with Electron / CLI host.
    void load_project(Project p, const std::string& title = "Untitled", const std::string& file_path = "");
    Project snapshot_project() const;
    std::string serialize_project_json() const;
    std::string project_title() const;
    std::string project_file_path() const;
    bool set_playhead(double sec, bool playing = false);
    double playhead() const;
    bool is_playing() const;
    void set_ui_state_from_host(const nlohmann::json& state);
    nlohmann::json ui_state() const;
    void set_samples_dir(const std::string& dir);
    void set_telemetry_hooks(McpTelemetryHooks hooks);

    // Draft sandbox lifecycle (?draft=<token>).
    std::string open_draft();
    bool has_draft(const std::string& token) const;
    std::optional<Project> snapshot_draft_project(const std::string& token) const;
    nlohmann::json compute_draft_diff(const std::string& token) const;
    bool commit_draft(const std::string& token);
    void close_draft(const std::string& token);

    // Main JSON-RPC 2.0 dispatcher. Returns `mutated = true` if the live project changed.
    struct DispatchResult {
        nlohmann::json response;
        bool is_notification = false;
        bool live_project_mutated = false;
        bool playback_changed = false;
        std::string playback_action;
        double playback_time = 0.0;
        bool ui_changed = false;
        nlohmann::json ui_patch = nlohmann::json::object();
        bool project_meta_changed = false;
        std::string project_title;
        std::string project_file_path;
    };

    DispatchResult dispatch_jsonrpc(
        const nlohmann::json& req,
        const std::string& client_name = "Agent",
        const std::string& draft_token = ""
    );

    // Direct tool call helper for selftest & addon.
    nlohmann::json call_tool(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name = "Agent",
        const std::string& draft_token = ""
    );

private:
    mutable std::mutex mu_;
    DecoderPool& decoders_;
    WgpuCompositor& gpu_;
    EditorModel model_;
    std::string project_title_ = "Untitled";
    std::string project_file_path_;
    std::string samples_dir_;
    double playhead_ = 0.0;
    bool playing_ = false;
    bool in_batch_ = false;
    nlohmann::json ui_state_ = {
        {"theme", "dark"},
        {"language", "en"},
        {"tool", "select"},
        {"active_tool", "select"},
        {"strip_mode", true},
        {"snap", true},
        {"sticky", true},
        {"media_filter", "all"},
        {"search_query", ""},
        {"modal", "none"},
        {"selected_clip_id", nullptr},
        {"active_folder", nullptr},
        {"show_hidden_media", false},
        {"scope_mode", "histogram"},
        {"show_guides", false},
        {"show_safe_zones", false},
        {"time_style", "timecode"},
        {"auto_save", true},
        {"hide_magic", false},
        {"audio_scrub", true},
        {"carry_overlays", true},
        {"fullscreen", false},
        {"magic_engine", "local"},
        {"magic_effort", "medium"}
    };
    McpTelemetryHooks telemetry_hooks_;
    bool hdr16f_preview_ = false;
    bool updater_auto_check_ = true;
    nlohmann::json magic_config_ = {
        {"engine_mode", "local"},
        {"effort", "medium"},
        {"model", ""},
        {"base_url", ""}
    };
    nlohmann::json shortcut_overrides_ = nlohmann::json::object();
    std::unordered_set<std::string> unwatched_folders_;
    mutable std::mutex exports_mu_;
    std::vector<ExportJobRecord> exports_;
    std::vector<std::thread> export_threads_;
    std::unordered_map<std::string, DraftSession> drafts_;
    uint64_t draft_tick_ = 0;
    std::unique_lock<std::mutex>* active_mu_lock_ = nullptr;

    nlohmann::json execute_tool_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    std::optional<nlohmann::json> dispatch_timeline_tools_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    std::optional<nlohmann::json> dispatch_media_ai_tools_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    std::optional<nlohmann::json> dispatch_effects_export_tools_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    std::optional<nlohmann::json> dispatch_v190_tools_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    std::optional<nlohmann::json> dispatch_v200_tools_locked(
        const std::string& name,
        const nlohmann::json& args,
        const std::string& client_name,
        DraftSession* draft,
        DispatchResult& meta
    );

    nlohmann::json compute_draft_diff_locked(const std::string& token) const;
    nlohmann::json project_to_mcp_json_locked(const Project& p, double ph) const;
    nlohmann::json clip_to_mcp_json_locked(const Clip& c, const Project& p) const;
    nlohmann::json asset_to_mcp_json_locked(const MediaAsset& a, bool rich, const Project* project_ctx = nullptr) const;
};

/// Cross-platform loopback-only HTTP/1.1 Streamable MCP server (Winsock2 / POSIX)
/// with Host & Origin DNS-Rebinding guards.
class McpHttpServer {
public:
    explicit McpHttpServer(McpEngine& engine);
    ~McpHttpServer();

    /// Binds to 127.0.0.1:`port` (port=0 picks an ephemeral free port).
    bool start(uint16_t port = McpEngine::kDefaultPort);
    void stop();
    bool is_running() const { return running_.load(); }
    uint16_t listening_port() const { return port_.load(); }
    std::string endpoint() const {
        return "http://127.0.0.1:" + std::to_string(port_.load()) + "/mcp";
    }

    /// Soft-disconnect control for `X-DirectCut-From: claude-app` (also accepts legacy `X-Editroom-From`;
    /// returns JSON-RPC -32001 when disabled without interrupting other concurrent MCP clients).
    void set_claude_app_enabled(bool enabled) { claude_app_enabled_.store(enabled, std::memory_order_release); }
    bool claude_app_enabled() const { return claude_app_enabled_.load(std::memory_order_acquire); }

private:
    McpEngine& engine_;
    std::atomic<bool> running_{false};
    std::atomic<uint16_t> port_{0};
    std::atomic<bool> claude_app_enabled_{true};
    intptr_t listen_fd_ = -1;
    std::thread accept_thread_;
    std::mutex workers_mu_;
    std::condition_variable workers_cv_;
    int active_workers_ = 0;
    std::mutex clients_mu_;
    std::unordered_map<std::string, std::string> session_clients_;

    void accept_loop();
    void handle_client(intptr_t client_fd);
};

/// Silent on-demand Stdio <-> Streamable HTTP bridge (`directcut-cli --mcp`).
/// Never writes anything except single-line JSON-RPC messages to stdout.
int run_mcp_stdio_bridge(
    uint16_t port = McpEngine::kDefaultPort,
    const std::string& from_app = "",
    const std::string& launch_command = ""
);

/// Minimal local HTTP POST client helper (127.0.0.1 only) used by bridge & selftest.
struct LoopbackHttpResponse {
    int status_code = 0; // 0 = connection refused
    std::string body;
    std::string session_id;
};

LoopbackHttpResponse loopback_http_request(
    uint16_t port,
    const std::string& method,
    const std::string& path,
    const std::string& body,
    const std::string& host_header = "127.0.0.1",
    const std::string& origin_header = "",
    const std::string& session_id = "",
    const std::string& from_header = "",
    const std::string& from_header_name = "X-DirectCut-From"
);

} // namespace directcut
