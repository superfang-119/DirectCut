// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_model.hpp"
#include "directstudio/tela_runtime.hpp"

namespace directstudio {

bool validate_shot_reference_inputs(const StudioShot& shot, const std::vector<StudioAsset>& assets, std::string& err);

class StudioMcpEngine {
public:
    static constexpr uint16_t kDefaultPort = 47921;

    explicit StudioMcpEngine(std::string workspace_dir = {});
    ~StudioMcpEngine();

    StudioMcpEngine(const StudioMcpEngine&) = delete;
    StudioMcpEngine& operator=(const StudioMcpEngine&) = delete;

    static const std::string& instructions();
    static nlohmann::json all_tool_schemas();
    static nlohmann::json all_resource_descriptors();
    nlohmann::json read_resource(const std::string& uri) const;
    static nlohmann::json tool_ok(const nlohmann::json& payload);
    static nlohmann::json tool_ok_with_image(
        const nlohmann::json& payload,
        const std::string& base64_data,
        const std::string& mime_type = "image/png");
    static nlohmann::json tool_error(const std::string& message);

    void set_workspace_dir(const std::string& dir);
    std::string workspace_dir() const;

    StudioProject snapshot_project() const;
    void load_project_snapshot(StudioProject proj, const std::string& file_path = {});
    nlohmann::json ui_state() const;
    std::string project_file_path() const;
    bool has_loaded_studio_content() const;
    bool can_undo() const;
    bool can_redo() const;
    void begin_external_transaction(const std::string& label);
    void commit_external_transaction();
    bool rollback_external_transaction();
    std::string configured_tela_exe() const;
    void update_tela_config(const std::string& tela_exe, const std::string& models_dir);
    /// Reloads the workspace autosave snapshot into the live model if present (also used by selftests).
    bool restore_autosave_snapshot();
    bool flush_autosave_now() { return write_autosave_snapshot_now(); }

    struct DispatchResult {
        nlohmann::json response;
        bool is_notification = false;
    };

    DispatchResult handle_jsonrpc(const nlohmann::json& req);
    nlohmann::json call_tool(const std::string& name, const nlohmann::json& args);

private:
    friend class StudioMcpRenderQaOps;

    std::string resolve_work_path(const std::string& maybe_rel, const std::string& default_subdir = "outputs") const;
    void on_render_job_completed(const RenderJobRecord& rec);

    // Core project / asset / storyboard / history / batch / ui handlers
    std::optional<nlohmann::json> dispatch_core_tool(const std::string& name, const nlohmann::json& args);
    // Tela runtime / render / upscale / ffmpeg QA / DirectCut bridge handlers
    std::optional<nlohmann::json> dispatch_render_qa_tool(const std::string& name, const nlohmann::json& args);
    // BYOA infinite canvas / drama workflow / voiceover / lip-sync / subtitles handlers
    std::optional<nlohmann::json> dispatch_byoa_tool(const std::string& name, const nlohmann::json& args);
    // OpenTV-grade templates / Stage3D / short-drama adaptation / recent & share manifest handlers
    std::optional<nlohmann::json> dispatch_features_tool(const std::string& name, const nlohmann::json& args);
    // Historical sources, schedule, pilot approval and regional score workflow
    std::optional<nlohmann::json> dispatch_history_film_tool(const std::string& name, const nlohmann::json& args);

    void autosave_worker_loop();
    bool write_autosave_snapshot_now();
    std::string autosave_file_path_locked() const;

    mutable std::mutex mu_;
    StudioModel model_;
    TelaRuntime runtime_;
    RenderJobQueue job_queue_;
    std::string workspace_dir_;
    nlohmann::json ui_state_;
    bool in_batch_ = false;

    std::atomic<bool> autosave_stop_{false};
    std::atomic<bool> autosave_dirty_{false};
    std::condition_variable autosave_cv_;
    std::mutex autosave_cv_mu_;
    std::thread autosave_thread_;
    int64_t autosave_known_mtime_ns_ = 0;
    int autosave_save_count_ = 0;
    int autosave_external_load_count_ = 0;
    int64_t autosave_last_saved_at_ms_ = 0;
    int64_t autosave_last_external_load_at_ms_ = 0;
};

class StudioMcpHttpServer {
public:
    explicit StudioMcpHttpServer(StudioMcpEngine& engine);
    ~StudioMcpHttpServer();

    StudioMcpHttpServer(const StudioMcpHttpServer&) = delete;
    StudioMcpHttpServer& operator=(const StudioMcpHttpServer&) = delete;

    bool start(uint16_t port = StudioMcpEngine::kDefaultPort);
    void stop();
    bool is_running() const { return running_.load(); }
    uint16_t port() const { return port_.load(); }

    /// Exposed for unit testing DNS Rebinding guard cleanly.
    static bool is_loopback_host(const std::string& host_header);
    static bool is_loopback_origin(const std::string& origin_header);

private:
    void accept_loop();
    void handle_client(intptr_t client_fd);

    StudioMcpEngine& engine_;
    std::atomic<bool> running_{false};
    std::atomic<uint16_t> port_{0};
    intptr_t listen_fd_ = -1;
    std::thread accept_thread_;
    std::mutex workers_mu_;
    std::condition_variable workers_cv_;
    int active_workers_ = 0;
};

/// Runs MCP server over stdin/stdout (supporting both NDJSON lines and Content-Length framed messages).
int run_studio_mcp_stdio(StudioMcpEngine& engine);

} // namespace directstudio
