// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_mcp_engine.hpp"
#include "directstudio/kitty_preview.hpp"
#include "directstudio/character_identity_audit.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_audit.hpp"
#include "directstudio/studio_features.hpp"
#include "directstudio/studio_templates.hpp"
#include "directstudio/take_ranker.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

#include "directcut/room_io.hpp"
#include "directcut/speaker_identity.hpp"

namespace fs = std::filesystem;

namespace directstudio {

StudioMcpEngine::StudioMcpEngine(std::string workspace_dir)
    : model_(StudioProject::make_default()),
      runtime_(model_.project().tela_config),
      job_queue_(runtime_),
      workspace_dir_(std::move(workspace_dir)),
      ui_state_({
          {"viewMode", "storyboard"},
          {"selectedShotId", ""},
          {"selectedAssetId", ""},
          {"leftTakeId", ""},
          {"rightTakeId", ""}
      }) {
    if (workspace_dir_.empty()) {
        workspace_dir_ = directcut::path_to_utf8(fs::temp_directory_path() / "directstudio_workspace");
    }
    std::error_code ec;
    fs::create_directories(directcut::utf8_to_path(workspace_dir_), ec);

    job_queue_.set_on_complete([this](const RenderJobRecord& rec) {
        this->on_render_job_completed(rec);
    });
    const char* disable_restore_env = std::getenv("DIRECTCUT_STUDIO_DISABLE_AUTOSAVE_RESTORE");
    if (!(disable_restore_env && std::string(disable_restore_env) == "1")) {
        restore_autosave_snapshot();
    }
    autosave_thread_ = std::thread(&StudioMcpEngine::autosave_worker_loop, this);
}

StudioMcpEngine::~StudioMcpEngine() {
    autosave_stop_.store(true);
    autosave_cv_.notify_all();
    if (autosave_thread_.joinable()) autosave_thread_.join();
    job_queue_.wait_all();
    if (autosave_dirty_.load()) {
        write_autosave_snapshot_now();
    }
    runtime_.stop_all_workers();
}

namespace {

int64_t now_epoch_ms_for_autosave() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

int64_t file_mtime_ns_of(const std::string& p) {
    std::error_code ec;
    const auto t = fs::last_write_time(directcut::utf8_to_path(p), ec);
    if (ec) return 0;
    return static_cast<int64_t>(t.time_since_epoch().count());
}

} // namespace

std::string StudioMcpEngine::autosave_file_path_locked() const {
    return directcut::path_to_utf8(directcut::utf8_to_path(workspace_dir_) / "studio-autosave.dstudio");
}

bool StudioMcpEngine::write_autosave_snapshot_now() {
    StudioProject snap;
    std::string path;
    {
        std::lock_guard<std::mutex> lk(mu_);
        path = autosave_file_path_locked();
        const int64_t cur_m = file_mtime_ns_of(path);
        if (cur_m != 0 && autosave_known_mtime_ns_ != 0 && cur_m != autosave_known_mtime_ns_) {
            return false;
        }
        snap = model_.project();
        if (!snap.extra_fields.is_object()) snap.extra_fields = nlohmann::json::object();
        snap.extra_fields["__autosaveProjectPath"] = model_.project_file_path();
        snap.extra_fields["__autosaveSavedAtMs"] = now_epoch_ms_for_autosave();
    }
    try {
        save_studio_file(path, std::move(snap));
    } catch (...) {
        return false;
    }
    const int64_t mtime = file_mtime_ns_of(path);
    std::lock_guard<std::mutex> lk(mu_);
    autosave_known_mtime_ns_ = mtime;
    autosave_last_saved_at_ms_ = now_epoch_ms_for_autosave();
    autosave_save_count_ += 1;
    autosave_dirty_.store(false);
    return true;
}

bool StudioMcpEngine::restore_autosave_snapshot() {
    std::string path;
    {
        std::lock_guard<std::mutex> lk(mu_);
        path = autosave_file_path_locked();
    }
    std::error_code ec;
    if (!fs::exists(directcut::utf8_to_path(path), ec)) return false;
    StudioProject loaded;
    try {
        loaded = load_studio_file(path);
    } catch (...) {
        return false;
    }
    const int64_t mtime_after = file_mtime_ns_of(path);
    std::lock_guard<std::mutex> lk(mu_);
    std::string orig_path;
    if (loaded.extra_fields.is_object()) {
        orig_path = loaded.extra_fields.value("__autosaveProjectPath", std::string());
        loaded.extra_fields.erase("__autosaveProjectPath");
        loaded.extra_fields.erase("__autosaveSavedAtMs");
    }
    const int64_t next_rev = std::max<int64_t>(loaded.canvas.revision, model_.project().canvas.revision + 1);
    model_.reset(std::move(loaded), orig_path);
    model_.project_mut_unsafe().canvas.revision = next_rev;
    runtime_.set_config(model_.project().tela_config);
    autosave_known_mtime_ns_ = mtime_after;
    autosave_last_external_load_at_ms_ = now_epoch_ms_for_autosave();
    autosave_external_load_count_ += 1;
    autosave_dirty_.store(false);
    return true;
}

void StudioMcpEngine::autosave_worker_loop() {
    while (!autosave_stop_.load()) {
        {
            std::unique_lock<std::mutex> lk(autosave_cv_mu_);
            autosave_cv_.wait_for(lk, std::chrono::milliseconds(500), [this]() { return autosave_stop_.load(); });
        }
        if (autosave_stop_.load()) break;

        std::string path;
        int64_t known = 0;
        bool dirty_now = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            path = autosave_file_path_locked();
            known = autosave_known_mtime_ns_;
            dirty_now = autosave_dirty_.load();
        }
        const int64_t cur = file_mtime_ns_of(path);

        if (cur != 0 && cur != known) {
            StudioProject external_proj;
            try {
                external_proj = load_studio_file(path);
            } catch (...) {
                continue;
            }
            const int64_t cur_recheck = file_mtime_ns_of(path);
            if (cur_recheck != cur) continue;

            std::lock_guard<std::mutex> lk(mu_);
            if (autosave_known_mtime_ns_ != known || file_mtime_ns_of(path) != cur) continue;
            std::string orig_path = model_.project_file_path();
            if (external_proj.extra_fields.is_object()) {
                const std::string saved_orig = external_proj.extra_fields.value("__autosaveProjectPath", std::string());
                if (!saved_orig.empty()) orig_path = saved_orig;
                external_proj.extra_fields.erase("__autosaveProjectPath");
                external_proj.extra_fields.erase("__autosaveSavedAtMs");
            }
            const int64_t next_rev = std::max<int64_t>(external_proj.canvas.revision, model_.project().canvas.revision + 1);
            model_.reset(std::move(external_proj), orig_path);
            model_.project_mut_unsafe().canvas.revision = next_rev;
            runtime_.set_config(model_.project().tela_config);
            autosave_known_mtime_ns_ = cur;
            autosave_last_external_load_at_ms_ = now_epoch_ms_for_autosave();
            autosave_external_load_count_ += 1;
            autosave_dirty_.store(false);
            continue;
        }

        if (dirty_now) {
            write_autosave_snapshot_now();
        }
    }
}

nlohmann::json StudioMcpEngine::tool_ok(const nlohmann::json& payload) {
    return {
        {"content", nlohmann::json::array({
            {{"type", "text"}, {"text", payload.dump(2)}}
        })},
        {"isError", false}
    };
}

nlohmann::json StudioMcpEngine::tool_ok_with_image(
    const nlohmann::json& payload,
    const std::string& base64_data,
    const std::string& mime_type) {
    nlohmann::json content = nlohmann::json::array({
        {{"type", "text"}, {"text", payload.dump(2)}}
    });
    if (!base64_data.empty()) {
        content.push_back({
            {"type", "image"},
            {"data", base64_data},
            {"mimeType", mime_type}
        });
    }
    return {
        {"content", std::move(content)},
        {"isError", false}
    };
}

nlohmann::json StudioMcpEngine::tool_error(const std::string& message) {
    return {
        {"content", nlohmann::json::array({
            {{"type", "text"}, {"text", nlohmann::json({{"error", message}}).dump()}}
        })},
        {"isError", true}
    };
}

void StudioMcpEngine::set_workspace_dir(const std::string& dir) {
    std::lock_guard<std::mutex> lk(mu_);
    workspace_dir_ = dir;
    if (!workspace_dir_.empty()) {
        std::error_code ec;
        fs::create_directories(directcut::utf8_to_path(workspace_dir_), ec);
    }
}

std::string StudioMcpEngine::workspace_dir() const {
    std::lock_guard<std::mutex> lk(mu_);
    return workspace_dir_;
}

StudioProject StudioMcpEngine::snapshot_project() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.project();
}

void StudioMcpEngine::load_project_snapshot(StudioProject proj, const std::string& file_path) {
    {
        std::lock_guard<std::mutex> lk(mu_);
        model_.reset(std::move(proj), file_path);
        runtime_.set_config(model_.project().tela_config);
        autosave_dirty_.store(true);
    }
    autosave_cv_.notify_all();
}

nlohmann::json StudioMcpEngine::ui_state() const {
    std::lock_guard<std::mutex> lk(mu_);
    return ui_state_;
}

std::string StudioMcpEngine::project_file_path() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.project_file_path();
}

bool StudioMcpEngine::has_loaded_studio_content() const {
    std::lock_guard<std::mutex> lk(mu_);
    const auto& proj = model_.project();
    return !model_.project_file_path().empty() ||
           !proj.shots.empty() ||
           !proj.assets.empty() ||
           !proj.subtitles.empty();
}

bool StudioMcpEngine::can_undo() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.can_undo();
}

bool StudioMcpEngine::can_redo() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.can_redo();
}

void StudioMcpEngine::begin_external_transaction(const std::string& label) {
    std::lock_guard<std::mutex> lk(mu_);
    model_.begin_transaction(label);
    in_batch_ = true;
}

void StudioMcpEngine::commit_external_transaction() {
    std::lock_guard<std::mutex> lk(mu_);
    model_.commit_transaction();
    in_batch_ = false;
}

bool StudioMcpEngine::rollback_external_transaction() {
    std::lock_guard<std::mutex> lk(mu_);
    const bool ok = model_.rollback_transaction();
    in_batch_ = false;
    return ok;
}

std::string StudioMcpEngine::configured_tela_exe() const {
    std::lock_guard<std::mutex> lk(mu_);
    return model_.project().tela_config.tela_exe;
}

void StudioMcpEngine::update_tela_config(const std::string& tela_exe, const std::string& models_dir) {
    std::lock_guard<std::mutex> lk(mu_);
    auto& tc = model_.project_mut_unsafe().tela_config;
    if (!tela_exe.empty()) tc.tela_exe = tela_exe;
    if (!models_dir.empty()) tc.models_dir = models_dir;
    runtime_.set_config(tc);
}

std::string StudioMcpEngine::resolve_work_path(const std::string& maybe_rel, const std::string& default_subdir) const {
    if (!maybe_rel.empty()) {
        const fs::path p = directcut::utf8_to_path(maybe_rel);
        if (p.is_absolute()) return maybe_rel;
        return directcut::path_to_utf8(directcut::utf8_to_path(workspace_dir_) / p);
    }
    return directcut::path_to_utf8(directcut::utf8_to_path(workspace_dir_) / default_subdir);
}

StudioMcpEngine::DispatchResult StudioMcpEngine::handle_jsonrpc(const nlohmann::json& req) {
    DispatchResult res;
    if (!req.is_object()) {
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", nullptr},
            {"error", {{"code", -32600}, {"message", "Invalid Request: expected JSON object"}}}
        };
        return res;
    }

    const bool has_id = req.contains("id") && !req.at("id").is_null();
    const nlohmann::json id = has_id ? req.at("id") : nlohmann::json(nullptr);
    const std::string method = req.value("method", "");

    if (method == "notifications/initialized" || method == "notifications/cancelled") {
        res.is_notification = true;
        return res;
    }

    if (method == "initialize") {
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {
                {"protocolVersion", "2025-03-26"},
                {"capabilities", {
                    {"tools", nlohmann::json::object()},
                    {"resources", {{"subscribe", false}, {"listChanged", false}}}
                }},
                {"serverInfo", {{"name", "directstudio"}, {"version", "1.0.0"}}},
                {"instructions", instructions()}
            }}
        };
        return res;
    }

    if (method == "ping") {
        res.response = {{"jsonrpc", "2.0"}, {"id", id}, {"result", nlohmann::json::object()}};
        return res;
    }

    if (method == "resources/list") {
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {{"resources", all_resource_descriptors()}}}
        };
        return res;
    }

    if (method == "resources/read") {
        const std::string uri = (req.contains("params") && req.at("params").is_object())
            ? req.at("params").value("uri", "")
            : std::string();
        if (uri.empty()) {
            res.response = {
                {"jsonrpc", "2.0"},
                {"id", id},
                {"error", {{"code", -32602}, {"message", "Missing uri in resources/read params"}}}
            };
            return res;
        }
        const nlohmann::json contents = read_resource(uri);
        if (contents.is_null()) {
            res.response = {
                {"jsonrpc", "2.0"},
                {"id", id},
                {"error", {{"code", -32002}, {"message", "Resource not found: " + uri}}}
            };
            return res;
        }
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {{"contents", nlohmann::json::array({contents})}}}
        };
        return res;
    }

    if (method == "tools/list") {
        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", {{"tools", all_tool_schemas()}}}
        };
        return res;
    }

    if (method == "tools/call") {
        if (!req.contains("params") || !req.at("params").is_object()) {
            res.response = {
                {"jsonrpc", "2.0"},
                {"id", id},
                {"error", {{"code", -32602}, {"message", "Missing params object for tools/call"}}}
            };
            return res;
        }
        const auto& params = req.at("params");
        const std::string tname = params.value("name", "");
        const nlohmann::json targs = (params.contains("arguments") && params.at("arguments").is_object())
            ? params.at("arguments")
            : nlohmann::json::object();

        res.response = {
            {"jsonrpc", "2.0"},
            {"id", id},
            {"result", call_tool(tname, targs)}
        };
        return res;
    }

    if (!has_id) {
        res.is_notification = true;
        return res;
    }
    res.response = {
        {"jsonrpc", "2.0"},
        {"id", id},
        {"error", {{"code", -32601}, {"message", "Method not found: " + method}}}
    };
    return res;
}

nlohmann::json StudioMcpEngine::call_tool(const std::string& name, const nlohmann::json& args) {
    if (name.empty()) return tool_error("Tool name cannot be empty");
    auto is_readonly_action = [&](const std::string& n) -> bool {
        static const std::unordered_set<std::string> kReadonly = {
            "get_studio_state", "list_assets", "list_shots", "get_canvas_graph", "get_job_queue",
            "get_hardware_and_tela_status", "lint_h3_prompt", "list_recent_projects", "inspect_asset_frame",
            "verify_media_qa", "get_shot_contact_sheet", "compare_takes"
        };
        if (kReadonly.count(n)) return true;
        const std::string act = args.value("action", std::string());
        if (n == "manage_consistency_lock" && (act == "get" || act == "presets" || act == "preview")) return true;
        if (n == "manage_canvas_documents" && act == "list") return true;
        if (n == "manage_history_film") {
            return act.empty() || act == "status" || act == "audit" || act == "plan" ||
                   (act == "music" && !args.contains("record"));
        }
        return false;
    };
    try {
        std::optional<nlohmann::json> result;
        if (auto o_core = dispatch_core_tool(name, args); o_core.has_value()) {
            result = std::move(*o_core);
        } else if (auto o_byoa = dispatch_byoa_tool(name, args); o_byoa.has_value()) {
            result = std::move(*o_byoa);
        } else if (auto o_feat = dispatch_features_tool(name, args); o_feat.has_value()) {
            result = std::move(*o_feat);
        } else if (auto o_rq = dispatch_render_qa_tool(name, args); o_rq.has_value()) {
            result = std::move(*o_rq);
        }
        if (result.has_value()) {
            if (!result->value("isError", false) && !is_readonly_action(name)) {
                autosave_dirty_.store(true);
                autosave_cv_.notify_all();
            }
            return *result;
        }
        return tool_error("Unknown DirectStudio MCP tool: " + name);
    } catch (const std::exception& e) {
        return tool_error(e.what());
    }
}

std::optional<nlohmann::json> StudioMcpEngine::dispatch_core_tool(const std::string& name, const nlohmann::json& args) {
    // 1. Project Management (4 of 6)
    if (name == "get_studio_state") {
        std::lock_guard<std::mutex> lk(mu_);
        const auto jobs = job_queue_.list_jobs();
        int running = 0, queued = 0, completed = 0, failed = 0;
        for (const auto& j : jobs) {
            if (j.status == JobStatus::Running) ++running;
            else if (j.status == JobStatus::Queued) ++queued;
            else if (j.status == JobStatus::Completed) ++completed;
            else if (j.status == JobStatus::Failed) ++failed;
        }
        const auto& tcfg = model_.project().tela_config;
        nlohmann::json tpl_arr = nlohmann::json::array();
        for (const auto& tp : list_all_studio_templates(workspace_dir_)) tpl_arr.push_back(to_json(tp));
        return tool_ok({
            {"workspaceDir", workspace_dir_},
            {"projectFilePath", model_.project_file_path()},
            {"canUndo", model_.can_undo()},
            {"canRedo", model_.can_redo()},
            {"undoDepth", model_.undo_depth()},
            {"uiState", ui_state_},
            {"availableTemplates", tpl_arr},
            {"previewConfig", {
                {"previewMode", tcfg.preview_mode},
                {"previewProto", tcfg.preview_proto},
                {"previewScale", tcfg.preview_scale},
                {"terminalKittySupported", detect_kitty_terminal_support()}
            }},
            {"jobSummary", {{"running", running}, {"queued", queued}, {"completed", completed}, {"failed", failed}}},
            {"legacyPathsToAdopt", tcfg.legacy_paths_to_adopt},
            {"autosave", {
                {"enabled", true},
                {"path", autosave_file_path_locked()},
                {"lastSavedAtMs", autosave_last_saved_at_ms_},
                {"lastExternalLoadAtMs", autosave_last_external_load_at_ms_},
                {"saveCount", autosave_save_count_},
                {"externalLoadCount", autosave_external_load_count_},
                {"dirty", autosave_dirty_.load()}
            }},
            {"project", to_json(model_.project())}
        });
    }

    if (name == "new_studio_project") {
        std::lock_guard<std::mutex> lk(mu_);
        if (args.contains("workspaceDir") && args.at("workspaceDir").is_string() && !args.at("workspaceDir").get<std::string>().empty()) {
            workspace_dir_ = args.at("workspaceDir").get<std::string>();
            std::error_code ec;
            fs::create_directories(directcut::utf8_to_path(workspace_dir_), ec);
        }
        const std::string tpl_id = args.value("templateId", "");
        const std::string req_name = args.value("name", "");
        StudioProject p;
        if (!tpl_id.empty()) {
            std::string tpl_err;
            auto tpl_proj = instantiate_any_template(workspace_dir_, tpl_id, req_name, &tpl_err);
            if (!tpl_proj.has_value()) {
                return tool_error(tpl_err.empty() ? ("Unknown templateId: " + tpl_id) : tpl_err);
            }
            p = std::move(*tpl_proj);
        } else {
            p = StudioProject::make_default(req_name.empty() ? "Untitled DirectCut" : req_name);
        }
        if (args.contains("width") && args.at("width").is_number_integer()) p.target_width = args.at("width").get<int>();
        if (args.contains("height") && args.at("height").is_number_integer()) p.target_height = args.at("height").get<int>();
        if (args.contains("fps") && args.at("fps").is_number()) p.target_fps = args.at("fps").get<double>();
        p.tela_config.output_dir = resolve_work_path("", "outputs");
        p.sanitize();
        const std::string path = args.value("projectPath", "");
        model_.reset(p, path);
        runtime_.set_config(model_.project().tela_config);
        if (!path.empty()) {
            save_studio_file(path, model_.project());
            record_recent_project(workspace_dir_, model_.project(), path, "", tpl_id);
        } else if (!tpl_id.empty()) {
            record_recent_project(workspace_dir_, model_.project(), "", "", tpl_id);
        }
        return tool_ok({
            {"ok", true},
            {"projectId", p.id},
            {"name", p.name},
            {"templateId", tpl_id},
            {"shotCount", p.shots.size()},
            {"projectPath", path},
            {"workspaceDir", workspace_dir_}
        });
    }

    if (name == "open_studio_project") {
        const std::string path = args.value("path", "");
        if (path.empty()) return tool_error("open_studio_project requires 'path'");
        std::string low = path;
        std::transform(low.begin(), low.end(), low.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        const bool is_zip = (low.size() >= 4 && low.compare(low.size() - 4, 4, ".zip") == 0);
        if (is_zip) {
            std::string ex_dir;
            {
                std::lock_guard<std::mutex> lk(mu_);
                const std::string req_ex = args.value("extractDir", "");
                ex_dir = req_ex.empty()
                    ? resolve_work_path("imported_" + directcut::generate_uuid().substr(0, 8), "imports")
                    : resolve_work_path(req_ex, "imports");
            }
            StudioProject loaded;
            std::string dstudio_path;
            std::string err;
            if (!import_portable_studio_zip(path, ex_dir, loaded, dstudio_path, err)) {
                return tool_error("Failed to import .dstudio.zip: " + err);
            }
            std::lock_guard<std::mutex> lk(mu_);
            model_.reset(loaded, dstudio_path);
            runtime_.set_config(model_.project().tela_config);
            record_recent_project(workspace_dir_, model_.project(), dstudio_path);
            return tool_ok({
                {"ok", true},
                {"importedFromZip", true},
                {"zipPath", path},
                {"extractedDir", ex_dir},
                {"path", dstudio_path},
                {"name", loaded.name},
                {"assetCount", loaded.assets.size()},
                {"shotCount", loaded.shots.size()}
            });
        }
        StudioProject loaded = load_studio_file(path);
        std::lock_guard<std::mutex> lk(mu_);
        model_.reset(loaded, path);
        runtime_.set_config(model_.project().tela_config);
        record_recent_project(workspace_dir_, model_.project(), path);
        return tool_ok({
            {"ok", true},
            {"path", path},
            {"name", loaded.name},
            {"assetCount", loaded.assets.size()},
            {"shotCount", loaded.shots.size()},
            {"legacyPathsToAdopt", loaded.tela_config.legacy_paths_to_adopt}
        });
    }

    if (name == "save_studio_project") {
        std::lock_guard<std::mutex> lk(mu_);
        std::string path = args.value("path", "");
        const bool req_bundle = args.value("bundle", false);
        const bool include_takes = args.value("includeTakes", true);
        std::string low = path;
        std::transform(low.begin(), low.end(), low.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        const bool is_zip = req_bundle || (low.size() >= 4 && low.compare(low.size() - 4, 4, ".zip") == 0);
        if (is_zip) {
            if (path.empty()) {
                path = resolve_work_path("project.dstudio.zip", "");
            } else if (low.size() < 4 || low.compare(low.size() - 4, 4, ".zip") != 0) {
                path += ".zip";
            }
            std::string err;
            if (!export_portable_studio_zip(model_.project(), path, include_takes, err)) {
                return tool_error("Failed to export portable .dstudio.zip: " + err);
            }
            return tool_ok({{"ok", true}, {"bundledZip", true}, {"includeTakes", include_takes}, {"path", path}});
        }
        if (path.empty()) path = model_.project_file_path();
        if (path.empty()) {
            path = resolve_work_path("project.dstudio", "");
        }
        save_studio_file(path, model_.project());
        model_.set_project_file_path(path);
        record_recent_project(workspace_dir_, model_.project(), path);
        return tool_ok({{"ok", true}, {"path", path}});
    }

    // 2. Three-Card Assets (non-Tela CRUD: 4 of 7)
    if (name == "list_assets") {
        std::lock_guard<std::mutex> lk(mu_);
        const std::string kind_filter = args.value("kind", "");
        std::optional<AssetKind> kf;
        if (!kind_filter.empty()) kf = parse_asset_kind(kind_filter);
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& a : model_.project().assets) {
            if (!kf.has_value() || a.kind == *kf) arr.push_back(to_json(a));
        }
        return tool_ok({{"assets", arr}, {"count", arr.size()}});
    }

    if (name == "import_asset") {
        const std::string path = args.value("path", "");
        const std::string kind_s = args.value("kind", "character");
        if (path.empty()) return tool_error("import_asset requires 'path'");
        std::error_code ec;
        if (!fs::exists(directcut::utf8_to_path(path), ec)) {
            return tool_error("File not found: " + path);
        }
        const auto ak = parse_asset_kind(kind_s);
        if (!ak.has_value()) return tool_error("Invalid asset kind: " + kind_s);

        const MediaProbeInfo pb = (*ak == AssetKind::RefMod) ? MediaProbeInfo{} : probe_media_file(path, false);

        StudioAsset a;
        a.kind = *ak;
        a.file_path = path;
        if (*ak == AssetKind::RefMod) a.refmod_path = path;
        a.name = args.value("name", directcut::path_to_utf8(directcut::utf8_to_path(path).filename()));
        a.prompt = args.value("prompt", "");
        if (args.contains("tags") && args.at("tags").is_array()) {
            a.tags = args.at("tags").get<std::vector<std::string>>();
        }
        if (pb.ok) {
            a.width = pb.width;
            a.height = pb.height;
            a.duration = pb.duration_sec;
            a.has_audio = pb.has_audio;
        }
        std::lock_guard<std::mutex> lk(mu_);
        const std::string id = model_.add_asset(a);
        return tool_ok({{"ok", true}, {"assetId", id}, {"asset", to_json(*model_.project().find_asset(id))}});
    }

    if (name == "update_asset") {
        const std::string id = args.value("assetId", "");
        const nlohmann::json patch = args.contains("patch") ? args.at("patch") : nlohmann::json::object();
        std::lock_guard<std::mutex> lk(mu_);
        if (!model_.update_asset(id, patch)) {
            return tool_error("Asset not found or invalid patch: " + id);
        }
        return tool_ok({{"ok", true}, {"asset", to_json(*model_.project().find_asset(id))}});
    }

    if (name == "delete_asset") {
        const std::string id = args.value("assetId", "");
        std::lock_guard<std::mutex> lk(mu_);
        if (!model_.delete_asset(id)) {
            return tool_error("Asset not found: " + id);
        }
        return tool_ok({{"ok", true}, {"deletedAssetId", id}});
    }

    // 3. Storyboard & Takes (8 of 8)
    if (name == "list_shots") {
        std::lock_guard<std::mutex> lk(mu_);
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& s : model_.project().shots) arr.push_back(to_json(s));
        return tool_ok({{"shots", arr}, {"count", arr.size()}});
    }

    if (name == "add_shot") {
        StudioShot s;
        s.title = args.value("title", "Untitled Shot");
        s.code = args.value("code", "");
        if (args.contains("mode") && args.at("mode").is_string()) {
            if (auto m = parse_shot_mode(args.at("mode").get<std::string>())) s.mode = *m;
            else return tool_error("Invalid mode: " + args.at("mode").get<std::string>());
        }
        if (args.contains("preferredTier") && args.at("preferredTier").is_string()) {
            if (auto q = parse_quality_tier(args.at("preferredTier").get<std::string>())) s.preferred_tier = *q;
            else return tool_error("Invalid preferredTier: " + args.at("preferredTier").get<std::string>());
        }
        s.prompt = args.value("prompt", "");
        s.speaker = args.value("speaker", "");
        s.dialogue = args.value("dialogue", "");
        if (args.contains("audioPrompt") && args.at("audioPrompt").is_string()) {
            s.audio_prompt = args.at("audioPrompt").get<std::string>();
        }
        if (args.contains("fps") && args.at("fps").is_number()) s.fps = args.at("fps").get<double>();
        if (args.contains("resolution") && args.at("resolution").is_string()) {
            s.video_resolution = args.at("resolution").get<std::string>();
        } else if (args.contains("videoResolution") && args.at("videoResolution").is_string()) {
            s.video_resolution = args.at("videoResolution").get<std::string>();
        }
        if (args.contains("aspectRatio") && args.at("aspectRatio").is_string()) {
            s.video_aspect_ratio = args.at("aspectRatio").get<std::string>();
        } else if (args.contains("videoAspectRatio") && args.at("videoAspectRatio").is_string()) {
            s.video_aspect_ratio = args.at("videoAspectRatio").get<std::string>();
        }
        const bool has_explicit_w = args.contains("width") && args.at("width").is_number_integer();
        const bool has_explicit_h = args.contains("height") && args.at("height").is_number_integer();
        if (has_explicit_w) s.width = args.at("width").get<int>();
        if (has_explicit_h) s.height = args.at("height").get<int>();
        if (!has_explicit_w && !has_explicit_h && s.mode != ShotMode::Image && s.video_resolution != "custom") {
            const auto dims = resolve_video_preset_dims(s.video_resolution, s.video_aspect_ratio);
            s.width = dims.first;
            s.height = dims.second;
        }
        if (args.contains("frames") && args.at("frames").is_number_integer()) {
            s.frames = args.at("frames").get<int>();
        } else if (args.contains("durationSec") && args.at("durationSec").is_number()) {
            s.frames = frames_from_duration_sec(args.at("durationSec").get<double>(), s.fps);
        }
        if (args.contains("steps") && args.at("steps").is_number_integer()) s.steps = args.at("steps").get<int>();
        if (args.contains("seed") && args.at("seed").is_number_integer()) s.seed = args.at("seed").get<int64_t>();
        if (args.contains("spark") && args.at("spark").is_boolean()) s.spark = args.at("spark").get<bool>();
        if (args.contains("generateAudio") && args.at("generateAudio").is_boolean()) s.generate_audio = args.at("generateAudio").get<bool>();
        if (args.contains("firstFrameAssetId") && args.at("firstFrameAssetId").is_string()) {
            const std::string fid = args.at("firstFrameAssetId").get<std::string>();
            if (!fid.empty()) s.first_frame_asset_id = fid;
        }
        if (args.contains("lastFrameAssetId") && args.at("lastFrameAssetId").is_string()) {
            const std::string lid = args.at("lastFrameAssetId").get<std::string>();
            if (!lid.empty()) s.last_frame_asset_id = lid;
        }
        if (args.contains("motionVideoAssetId") && args.at("motionVideoAssetId").is_string()) {
            const std::string mid = args.at("motionVideoAssetId").get<std::string>();
            if (!mid.empty()) s.motion_video_asset_id = mid;
        }
        if (args.contains("motionVideoPath") && args.at("motionVideoPath").is_string()) {
            s.motion_video_path = args.at("motionVideoPath").get<std::string>();
        }
        if (args.contains("motionEngine") && args.at("motionEngine").is_string()) {
            s.motion_engine = args.at("motionEngine").get<std::string>();
        }
        if (args.contains("motionStrength") && args.at("motionStrength").is_number()) {
            s.motion_strength = std::clamp(args.at("motionStrength").get<double>(), 0.1, 2.0);
        }
        if (args.contains("motionEndPct") && args.at("motionEndPct").is_number()) {
            s.motion_end_pct = std::clamp(args.at("motionEndPct").get<double>(), 0.1, 1.0);
        }
        if (args.contains("motionAudioMode") && args.at("motionAudioMode").is_string()) {
            s.motion_audio_mode = args.at("motionAudioMode").get<std::string>();
        }
        if (args.contains("refCacheDna") && args.at("refCacheDna").is_boolean()) {
            s.ref_cache_dna = args.at("refCacheDna").get<bool>();
        }
        if (args.contains("videoEngine") && args.at("videoEngine").is_string()) {
            s.video_engine = args.at("videoEngine").get<std::string>();
        }
        if (args.contains("twoStageUpscaler") && args.at("twoStageUpscaler").is_string()) {
            s.two_stage_upscaler = args.at("twoStageUpscaler").get<std::string>();
        }
        if (args.contains("viggleQuant") && args.at("viggleQuant").is_string()) {
            s.viggle_quant = args.at("viggleQuant").get<std::string>();
        }
        if (args.contains("vigglePins") && args.at("vigglePins").is_string()) {
            s.viggle_pins = args.at("vigglePins").get<std::string>();
        }
        if (args.contains("viggleMegapixels") && args.at("viggleMegapixels").is_number()) {
            s.viggle_megapixels = std::clamp(args.at("viggleMegapixels").get<double>(), 0.15, 0.85);
        }
        if (args.contains("spectralMode") && args.at("spectralMode").is_string()) {
            s.spectral_mode = args.at("spectralMode").get<std::string>();
        }
        if (args.contains("spectralSchedule") && args.at("spectralSchedule").is_string()) {
            s.spectral_schedule = args.at("spectralSchedule").get<std::string>();
        }
        if (args.contains("stepCache") && args.at("stepCache").is_string()) {
            s.step_cache = args.at("stepCache").get<std::string>();
        }
        if (args.contains("windowBlend") && args.at("windowBlend").is_string()) {
            s.window_blend = args.at("windowBlend").get<std::string>();
        }
        if (args.contains("refTokensMode") && args.at("refTokensMode").is_string()) {
            s.ref_tokens_mode = args.at("refTokensMode").get<std::string>();
        }
        if (args.contains("facefix") && args.at("facefix").is_boolean()) {
            s.facefix = args.at("facefix").get<bool>();
        }
        if (args.contains("diffDiffusion") && args.at("diffDiffusion").is_boolean()) {
            s.diff_diffusion = args.at("diffDiffusion").get<bool>();
        }
        if (args.contains("sceneTag") && args.at("sceneTag").is_string()) {
            s.scene_tag = args.at("sceneTag").get<std::string>();
        }
        if (args.contains("cutToNext") && args.at("cutToNext").is_object()) {
            const auto& c = args.at("cutToNext");
            const std::string k = c.value("kind", "");
            if (k == "action" || k == "reaction") {
                s.cut_to_next.kind = k;
                s.cut_to_next.lead_out = c.value("leadOut", "");
                s.cut_to_next.next_frame = c.value("nextFrame", "");
                s.cut_to_next.match = c.value("match", "");
            }
        }
        const int idx = args.value("insertIndex", -1);
        std::lock_guard<std::mutex> lk(mu_);
        const std::string id = model_.add_shot(std::move(s), idx);
        return tool_ok({{"ok", true}, {"shotId", id}, {"shot", to_json(*model_.project().find_shot(id))}});
    }

    if (name == "update_shot") {
        const std::string id = args.value("shotId", "");
        const nlohmann::json patch = args.contains("patch") ? args.at("patch") : nlohmann::json::object();
        std::lock_guard<std::mutex> lk(mu_);
        if (!model_.update_shot(id, patch)) return tool_error("Shot not found: " + id);
        if (auto* ms = model_.project_mut_unsafe().find_shot_mut(id); ms && patch.is_object()) {
            if (patch.contains("stepCache") && patch.at("stepCache").is_string()) {
                ms->step_cache = patch.at("stepCache").get<std::string>();
            }
            if (patch.contains("windowBlend") && patch.at("windowBlend").is_string()) {
                ms->window_blend = patch.at("windowBlend").get<std::string>();
            }
            if (patch.contains("refTokensMode") && patch.at("refTokensMode").is_string()) {
                ms->ref_tokens_mode = patch.at("refTokensMode").get<std::string>();
            }
            if (patch.contains("facefix") && patch.at("facefix").is_boolean()) {
                ms->facefix = patch.at("facefix").get<bool>();
            }
            if (patch.contains("diffDiffusion") && patch.at("diffDiffusion").is_boolean()) {
                ms->diff_diffusion = patch.at("diffDiffusion").get<bool>();
            }
        }
        return tool_ok({{"ok", true}, {"shot", to_json(*model_.project().find_shot(id))}});
    }

    if (name == "reorder_shots") {
        if (!args.contains("orderedShotIds") || !args.at("orderedShotIds").is_array()) {
            return tool_error("reorder_shots requires orderedShotIds array");
        }
        const auto ids = args.at("orderedShotIds").get<std::vector<std::string>>();
        std::lock_guard<std::mutex> lk(mu_);
        const bool changed = model_.reorder_shots(ids);
        nlohmann::json order = nlohmann::json::array();
        for (const auto& s : model_.project().shots) order.push_back(s.id);
        return tool_ok({{"ok", true}, {"changed", changed}, {"orderedShotIds", order}});
    }

    if (name == "delete_shots") {
        if (!args.contains("shotIds") || !args.at("shotIds").is_array()) {
            return tool_error("delete_shots requires shotIds array");
        }
        const auto ids = args.at("shotIds").get<std::vector<std::string>>();
        std::lock_guard<std::mutex> lk(mu_);
        const int deleted = model_.delete_shots(ids);
        return tool_ok({{"ok", true}, {"deletedCount", deleted}, {"remainingShots", model_.project().shots.size()}});
    }

    if (name == "bind_shot_refs") {
        const std::string id = args.value("shotId", "");
        std::optional<std::string> ff;
        std::optional<std::string> lf;
        if (args.contains("firstFrameAssetId") && args.at("firstFrameAssetId").is_string()) {
            ff = args.at("firstFrameAssetId").get<std::string>();
        }
        if (args.contains("lastFrameAssetId") && args.at("lastFrameAssetId").is_string()) {
            lf = args.at("lastFrameAssetId").get<std::string>();
        }
        std::vector<ShotRefBinding> refs;
        std::lock_guard<std::mutex> lk(mu_);
        const StudioShot* existing = model_.project().find_shot(id);
        if (!existing) return tool_error("Shot not found: " + id);
        if (args.contains("refs") && args.at("refs").is_array()) {
            for (const auto& rj : args.at("refs")) refs.push_back(ref_binding_from_json(rj));
        } else {
            refs = existing->refs;
        }
        model_.bind_shot_refs(id, ff, lf, refs);
        nlohmann::json extra_patch = nlohmann::json::object();
        if (args.contains("motionVideoAssetId") && args.at("motionVideoAssetId").is_string()) {
            extra_patch["motionVideoAssetId"] = args.at("motionVideoAssetId").get<std::string>();
        }
        if (args.contains("motionVideoPath") && args.at("motionVideoPath").is_string()) {
            extra_patch["motionVideoPath"] = args.at("motionVideoPath").get<std::string>();
        }
        if (!extra_patch.empty()) {
            model_.update_shot(id, extra_patch);
        }
        return tool_ok({{"ok", true}, {"shot", to_json(*model_.project().find_shot(id))}});
    }

    if (name == "set_shot_prompt") {
        const std::string id = args.value("shotId", "");
        const std::string prompt = args.value("prompt", "");
        const bool strict_lint = args.value("strictLint", true);

        std::lock_guard<std::mutex> lk(mu_);
        const StudioShot* existing = model_.project().find_shot(id);
        if (!existing) return tool_error("Shot not found: " + id);

        const auto lr = lint_h3_prompt(prompt, existing->mode, 1.0);
        if (strict_lint && !lr.ok) {
            return tool_error("H3 prompt lint failed: " + (lr.issues.empty() ? "invalid prompt" : lr.issues[0].message));
        }
        nlohmann::json patch = {{"prompt", prompt}};
        if (args.contains("audioPrompt") && args.at("audioPrompt").is_string()) {
            patch["audioPrompt"] = args.at("audioPrompt").get<std::string>();
        }
        model_.update_shot(id, patch);
        return tool_ok({
            {"ok", true},
            {"lintOk", lr.ok},
            {"shot", to_json(*model_.project().find_shot(id))}
        });
    }

    if (name == "manage_takes") {
        const std::string id = args.contains("shotId") && args.at("shotId").is_string()
            ? args.at("shotId").get<std::string>()
            : args.value("shot_id", "");
        const std::string action = args.value("action", "list");
        const std::string req_take_id = args.contains("takeId") && args.at("takeId").is_string()
            ? args.at("takeId").get<std::string>()
            : args.value("take_id", "");
        const std::string req_weights_path = args.contains("weightsPath") && args.at("weightsPath").is_string()
            ? args.at("weightsPath").get<std::string>()
            : args.value("weights_path", "");

        std::unordered_map<std::string, CharacterIdentityAudit> identity_audits;
        std::unordered_map<std::string, directcut::SpeakerSimilarityResult> voice_audits;
        bool identity_audit_stale = false;
        bool identity_revision_changed = false;
        if (action == "rank" && args.value("identityAudit", false)) {
            StudioProject snapshot;
            std::vector<std::string> selected_take_ids;
            {
                std::lock_guard<std::mutex> lk(mu_);
                snapshot = model_.project();
                if (args.contains("takeIds") && args.at("takeIds").is_array()) {
                    for (const auto& value : args.at("takeIds")) if (value.is_string()) selected_take_ids.push_back(value.get<std::string>());
                } else if (args.contains("take_ids") && args.at("take_ids").is_array()) {
                    for (const auto& value : args.at("take_ids")) if (value.is_string()) selected_take_ids.push_back(value.get<std::string>());
                }
            }
            const auto* shot = snapshot.find_shot(id);
            if (!shot) return tool_error("Shot not found: " + id);
            const auto identity_fingerprint = [](const StudioShot& value) {
                nlohmann::json refs = nlohmann::json::array();
                for (const auto& ref : value.refs) refs.push_back(to_json(ref));
                nlohmann::json takes = nlohmann::json::array();
                for (const auto& take : value.takes) takes.push_back({{"id", take.id}, {"outputPath", take.output_path}});
                return nlohmann::json{
                    {"id", value.id}, {"mode", to_string(value.mode)}, {"prompt", value.prompt},
                    {"refs", std::move(refs)}, {"characterBindings", value.extra_fields.value("characterBindings", nlohmann::json::array())},
                    {"takes", std::move(takes)}
                }.dump();
            };
            const std::string snapshot_fingerprint = identity_fingerprint(*shot);
            std::string voice_reference;
            if (!shot->speaker.empty()) {
                const auto lower = [](std::string value) {
                    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
                    return value;
                };
                for (const auto& asset : snapshot.assets) {
                    const std::string entity_id = asset.extra_fields.value("bibleEntityId", "");
                    if (lower(asset.name) != lower(shot->speaker) && lower(entity_id) != lower(shot->speaker)) continue;
                    if (asset.extra_fields.contains("voiceProfile") && asset.extra_fields.at("voiceProfile").is_object()) {
                        voice_reference = asset.extra_fields.at("voiceProfile").value("speakerRefAudio", "");
                        if (!voice_reference.empty()) break;
                    }
                }
            }
            for (const auto& take : shot->takes) {
                if (!selected_take_ids.empty() &&
                    std::find(selected_take_ids.begin(), selected_take_ids.end(), take.id) == selected_take_ids.end()) continue;
                CharacterIdentityAuditOptions options;
                options.max_frames = std::clamp(args.value("identityMaxFrames", 8), 3, 16);
                identity_audits.emplace(take.id, audit_take_character_identity(*shot, take, snapshot, options));
                if (!shot->speaker.empty()) {
                    if (voice_reference.empty()) {
                        voice_audits.emplace(take.id, directcut::SpeakerSimilarityResult{
                            "not_observable", 0.0, 0.0, "missing_voice_reference"
                        });
                    } else {
                        voice_audits.emplace(take.id, directcut::compare_speaker_audio(
                            voice_reference, take.audio_path.value_or(take.output_path)));
                    }
                }
            }
            std::lock_guard<std::mutex> lk(mu_);
            identity_revision_changed = model_.project().canvas.revision != snapshot.canvas.revision;
            auto* current = model_.project_mut_unsafe().find_shot_mut(id);
            identity_audit_stale = !current || identity_fingerprint(*current) != snapshot_fingerprint;
            if (!identity_audit_stale) {
                for (auto& take : current->takes) {
                    const auto audit = identity_audits.find(take.id);
                    if (audit == identity_audits.end()) continue;
                    take.extra_fields["identityAudit"] = to_json(audit->second);
                    take.extra_fields["identityScore"] = audit->second.identity_score;
                    take.extra_fields["consistencySource"] = audit->second.consistency_source;
                    const auto voice = voice_audits.find(take.id);
                    if (voice != voice_audits.end()) {
                        take.extra_fields["voiceAudit"] = {
                            {"status", voice->second.status}, {"voiceSimilarity", voice->second.similarity},
                            {"evaluableSeconds", voice->second.evaluable_seconds}, {"error", voice->second.error}
                        };
                    }
                }
            }
        }

        std::unique_lock<std::mutex> lk(mu_);
        StudioShot* s_mut = model_.project_mut_unsafe().find_shot_mut(id);
        if (!s_mut) return tool_error("Shot not found: " + id);

        if (action == "list") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& t : s_mut->takes) arr.push_back(to_json(t));
            return tool_ok({
                {"ok", true},
                {"shotId", id},
                {"activeTakeId", s_mut->active_take_id.value_or("")},
                {"takes", arr}
            });
        }
        if (action == "set_active" || action == "select") {
            if (!model_.set_active_take(id, req_take_id)) return tool_error("Take not found: " + req_take_id);
            nlohmann::json resp = {{"ok", true}, {"shotId", id}, {"activeTakeId", req_take_id}};
            if (action == "select") {
                StudioShot* updated_s = model_.project_mut_unsafe().find_shot_mut(id);
                const ShotTake* picked_tk = updated_s ? updated_s->find_take(req_take_id) : nullptr;
                bool updated_weights = false;
                RankWeights weights = load_rank_weights(req_weights_path);
                if (updated_s && picked_tk) {
                    int scored_count = 0;
                    for (const auto& t : updated_s->takes) {
                        if (t.extra_fields.is_object() &&
                            (t.extra_fields.contains("rankScore") || t.extra_fields.contains("rankBreakdown"))) {
                            ++scored_count;
                        }
                    }
                    if (scored_count >= 2) {
                        auto get_breakdown = [&](const ShotTake& t) -> TakeScoreBreakdown {
                            if (t.extra_fields.is_object() && t.extra_fields.contains("rankBreakdown") &&
                                t.extra_fields.at("rankBreakdown").is_object()) {
                                return take_score_breakdown_from_json(t.extra_fields.at("rankBreakdown"));
                            }
                            return score_take(*updated_s, t, weights).scores;
                        };
                        const TakeScoreBreakdown picked_scores = get_breakdown(*picked_tk);
                        std::vector<TakeScoreBreakdown> others;
                        for (const auto& t : updated_s->takes) {
                            if (t.id == picked_tk->id) continue;
                            others.push_back(get_breakdown(t));
                        }
                        if (!others.empty()) {
                            weights = record_pick_and_update_weights(picked_scores, others, req_weights_path);
                            updated_weights = true;
                        }
                    }
                }
                resp["weightsUpdated"] = updated_weights;
                resp["weights"] = to_json(weights);
            }
            return tool_ok(resp);
        }
        if (action == "delete") {
            if (!model_.delete_take(id, req_take_id)) return tool_error("Take not found: " + req_take_id);
            const auto* updated = model_.project().find_shot(id);
            return tool_ok({{"ok", true}, {"shotId", id}, {"activeTakeId", updated->active_take_id.value_or("")}});
        }
        if (action == "add") {
            if (!args.contains("take") || !args.at("take").is_object()) return tool_error("manage_takes action=add requires 'take' object");
            ShotTake t = take_from_json(args.at("take"));
            const std::string tid = model_.add_take(id, std::move(t), true);
            return tool_ok({{"ok", true}, {"shotId", id}, {"takeId", tid}});
        }
        if (action == "rank") {
            std::vector<std::string> take_ids;
            if (args.contains("takeIds") && args.at("takeIds").is_array()) {
                for (const auto& v : args.at("takeIds")) {
                    if (v.is_string()) take_ids.push_back(v.get<std::string>());
                }
            } else if (args.contains("take_ids") && args.at("take_ids").is_array()) {
                for (const auto& v : args.at("take_ids")) {
                    if (v.is_string()) take_ids.push_back(v.get<std::string>());
                }
            }
            nlohmann::json hints_by_take = nlohmann::json::object();
            if (args.contains("hintsByTake") && args.at("hintsByTake").is_object()) {
                hints_by_take = args.at("hintsByTake");
            } else if (args.contains("hints_by_take") && args.at("hints_by_take").is_object()) {
                hints_by_take = args.at("hints_by_take");
            } else if (args.contains("hints") && args.at("hints").is_object()) {
                hints_by_take = args.at("hints");
            }
            if (!identity_audit_stale) {
                for (const auto& [take_id, audit] : identity_audits) {
                    const auto* take = s_mut->find_take(take_id);
                    auto& hint = hints_by_take[take_id];
                    const bool external_score =
                        (hint.is_object() && (hint.contains("consistencyScore") || hint.contains("consistency_score"))) ||
                        (take && take->extra_fields.is_object() &&
                         (take->extra_fields.contains("consistencyScore") || take->extra_fields.contains("consistency_score")));
                    if (!external_score && audit.model_available) hint["consistencyScore"] = audit.identity_score;
                    hint["consistencySource"] = external_score ? "external_hint" : audit.consistency_source;
                    hint["identityScore"] = audit.identity_score;
                }
            }
            const RankWeights weights = load_rank_weights(req_weights_path);
            const auto ranked = rank_shot_takes(*s_mut, take_ids, weights, hints_by_take);
            nlohmann::json ranked_arr = nlohmann::json::array();
            for (const auto& r : ranked) {
                for (auto& t : s_mut->takes) {
                    if (t.id == r.take_id) {
                        if (!t.extra_fields.is_object()) t.extra_fields = nlohmann::json::object();
                        t.extra_fields["rankScore"] = r.scores.total_weighted;
                        t.extra_fields["rankBreakdown"] = to_json(r.scores);
                        t.extra_fields["cleanStretch"] = to_json(r.clean_stretch);
                        t.extra_fields["unexpectedCutsSec"] = r.unexpected_cuts_sec;
                        t.extra_fields["defects"] = r.defects;
                        break;
                    }
                }
                ranked_arr.push_back(to_json(r));
            }
            const std::string best_id = ranked.empty() ? std::string{} : ranked.front().take_id;
            nlohmann::json identity_json = nlohmann::json::object();
            for (const auto& [take_id, audit] : identity_audits) {
                identity_json[take_id] = to_json(audit);
                const auto voice = voice_audits.find(take_id);
                if (voice != voice_audits.end()) {
                    identity_json[take_id]["voiceAudit"] = {
                        {"status", voice->second.status}, {"voiceSimilarity", voice->second.similarity},
                        {"evaluableSeconds", voice->second.evaluable_seconds}, {"error", voice->second.error}
                    };
                }
            }
            return tool_ok({
                {"ok", true},
                {"shotId", id},
                {"ranked", std::move(ranked_arr)},
                {"bestTakeId", best_id},
                {"weights", to_json(weights)},
                {"identityAudits", std::move(identity_json)},
                {"identityAuditStale", identity_audit_stale},
                {"identityAuditRevisionChanged", identity_revision_changed}
            });
        }
        if (action == "record_pick") {
            const std::string picked_id = !req_take_id.empty() ? req_take_id : s_mut->active_take_id.value_or("");
            const ShotTake* picked_tk = picked_id.empty() ? s_mut->resolved_take() : s_mut->find_take(picked_id);
            if (!picked_tk) return tool_error("manage_takes action=record_pick: take not found: " + picked_id);

            const RankWeights cur_weights = load_rank_weights(req_weights_path);
            auto get_scores = [&](const ShotTake& t) -> TakeScoreBreakdown {
                if (t.extra_fields.is_object() && t.extra_fields.contains("rankBreakdown") &&
                    t.extra_fields.at("rankBreakdown").is_object()) {
                    return take_score_breakdown_from_json(t.extra_fields.at("rankBreakdown"));
                }
                return score_take(*s_mut, t, cur_weights).scores;
            };

            const TakeScoreBreakdown picked_scores = get_scores(*picked_tk);
            std::vector<TakeScoreBreakdown> others;
            for (const auto& t : s_mut->takes) {
                if (t.id == picked_tk->id) continue;
                others.push_back(get_scores(t));
            }
            const bool updated = !others.empty();
            const RankWeights new_weights = updated
                ? record_pick_and_update_weights(picked_scores, others, req_weights_path)
                : cur_weights;
            return tool_ok({
                {"ok", true},
                {"shotId", id},
                {"pickedTakeId", picked_tk->id},
                {"weights", to_json(new_weights)},
                {"updated", updated}
            });
        }
        if (action == "review_memory") {
            std::vector<ReviewIssue> issues;
            if (args.contains("issues") && args.at("issues").is_array()) {
                issues = review_issues_from_json(args.at("issues"));
            }
            CleanStretch cs;
            if (args.contains("cleanStretch") && args.at("cleanStretch").is_object()) {
                cs = clean_stretch_from_json(args.at("cleanStretch"));
            } else if (args.contains("clean_stretch") && args.at("clean_stretch").is_object()) {
                cs = clean_stretch_from_json(args.at("clean_stretch"));
            } else {
                const ShotTake* ref_tk = !req_take_id.empty() ? s_mut->find_take(req_take_id) : s_mut->resolved_take();
                if (ref_tk && ref_tk->extra_fields.is_object() &&
                    ref_tk->extra_fields.contains("cleanStretch") &&
                    ref_tk->extra_fields.at("cleanStretch").is_object()) {
                    cs = clean_stretch_from_json(ref_tk->extra_fields.at("cleanStretch"));
                } else if (ref_tk) {
                    const auto rr = score_take(*s_mut, *ref_tk, load_rank_weights(req_weights_path));
                    cs = rr.clean_stretch;
                    if (issues.empty()) {
                        for (const auto& d : rr.defects) {
                            issues.push_back({d, "warning", d});
                        }
                    }
                }
            }
            if (issues.empty() && !args.contains("issues")) {
                const auto ranked = rank_shot_takes(*s_mut, {}, load_rank_weights(req_weights_path));
                if (!ranked.empty()) {
                    if (cs.duration_sec <= 0.0) cs = ranked.front().clean_stretch;
                    for (const auto& d : ranked.front().defects) {
                        issues.push_back({d, "warning", d});
                    }
                }
            }
            const std::string strategy_hint = args.contains("strategyHint") && args.at("strategyHint").is_string()
                ? args.at("strategyHint").get<std::string>()
                : args.value("strategy_hint", "revise_prompt");
            const auto mem = evaluate_review_memory(*s_mut, issues, cs, strategy_hint);
            nlohmann::json out = to_json(mem);
            out["ok"] = true;
            out["shotId"] = id;
            const int max_attempts = std::clamp(args.value("maxAttempts", 2), 1, 2);
            const auto repair_plan = build_review_repair_plan(*s_mut, model_.project(), mem, max_attempts);
            out["repairPlan"] = repair_plan;
            out["repairApplied"] = false;
            out["dryRun"] = true;
            if (!args.value("applyRepair", false)) return tool_ok(out);
            out["dryRun"] = false;
            if (!repair_plan.value("ok", false)) {
                out["ok"] = false;
                out["code"] = repair_plan.value("code", "retry_budget_exhausted");
                return tool_ok(out);
            }
            const auto& operation = repair_plan["operations"][0];
            const std::string kind = operation.value("kind", "");
            if (operation.value("requiresManualReview", false) ||
                (kind != "change_reference" && kind != "change_wardrobe_reference" &&
                 kind != "regenerate_keyframe" && kind != "restore_voice_profile")) {
                out["requiresManualReview"] = true;
                return tool_ok(out);
            }

            const auto original_refs = s_mut->refs;
            const auto original_active = s_mut->active_take_id;
            nlohmann::json rendered;
            if (kind == "restore_voice_profile") {
                nlohmann::json synth_args = {{"shotId", id}};
                if (operation.contains("voiceProfile")) {
                    const auto& profile = operation.at("voiceProfile");
                    synth_args["engine"] = profile.value("engine", "auto");
                    synth_args["voiceId"] = profile.value("voiceId", "");
                    synth_args["speakerAudioPath"] = profile.value("speakerRefAudio", "");
                    synth_args["voiceDescription"] = profile.value("voiceDescription", "");
                }
                lk.unlock();
                rendered = call_tool("synthesize_voiceover", synth_args);
                lk.lock();
            } else {
                if (operation.contains("referenceBindings") && operation.at("referenceBindings").is_array()) {
                    std::vector<ShotRefBinding> repaired_refs;
                    for (const auto& ref : operation.at("referenceBindings")) repaired_refs.push_back(ref_binding_from_json(ref));
                    model_.bind_shot_refs(id, std::nullopt, std::nullopt, repaired_refs);
                }
                lk.unlock();
                rendered = call_tool("render_shot_draft", {{"shotId", id}, {"reuseUnchanged", false}});
                lk.lock();
            }
            model_.bind_shot_refs(id, std::nullopt, std::nullopt, original_refs);
            if (auto* current = model_.project_mut_unsafe().find_shot_mut(id)) current->active_take_id = original_active;

            nlohmann::json render_data = rendered;
            if (rendered.contains("content") && !rendered.at("content").empty()) {
                render_data = nlohmann::json::parse(rendered.at("content").at(0).at("text").get<std::string>());
            }
            if (rendered.value("isError", true) || !render_data.value("ok", false)) {
                out["ok"] = false;
                out["repairError"] = render_data.is_string() ? render_data.get<std::string>() : render_data.dump();
                return tool_ok(out);
            }
            out["repairApplied"] = true;
            out["repairResult"] = render_data;
            out["newTakeId"] = render_data.value("activeTakeId", "");
            out["activeTakeId"] = original_active.value_or("");
            return tool_ok(out);
        }
        return tool_error("Unknown manage_takes action: " + action);
    }

    // 4. History, Atomic Batch & UI (3 of 3)
    if (name == "history") {
        const std::string action = args.value("action", "status");
        std::lock_guard<std::mutex> lk(mu_);
        if (action == "undo") {
            const bool did = model_.undo();
            return tool_ok({{"ok", true}, {"undone", did}, {"canUndo", model_.can_undo()}, {"canRedo", model_.can_redo()}});
        }
        if (action == "redo") {
            const bool did = model_.redo();
            return tool_ok({{"ok", true}, {"redone", did}, {"canUndo", model_.can_undo()}, {"canRedo", model_.can_redo()}});
        }
        return tool_ok({
            {"ok", true},
            {"canUndo", model_.can_undo()},
            {"canRedo", model_.can_redo()},
            {"undoDepth", model_.undo_depth()},
            {"redoDepth", model_.redo_depth()}
        });
    }

    if (name == "batch_studio_ops") {
        if (!args.contains("ops") || !args.at("ops").is_array()) {
            return tool_error("batch_studio_ops requires 'ops' array");
        }
        const auto& ops = args.at("ops");
        {
            std::lock_guard<std::mutex> lk(mu_);
            if (in_batch_) return tool_error("Nested batch_studio_ops calls are not allowed");
            in_batch_ = true;
            model_.begin_transaction("batch_studio_ops");
        }

        nlohmann::json results = nlohmann::json::array();
        for (size_t i = 0; i < ops.size(); ++i) {
            const auto& op = ops.at(i);
            const std::string op_tool = op.value("tool", "");
            const nlohmann::json op_args = op.contains("arguments") && op.at("arguments").is_object()
                ? op.at("arguments") : nlohmann::json::object();
            if (op_tool == "batch_studio_ops") {
                std::lock_guard<std::mutex> lk(mu_);
                model_.rollback_transaction();
                in_batch_ = false;
                return tool_error("Op #" + std::to_string(i) + ": nested batch_studio_ops forbidden; rolled back");
            }
            const nlohmann::json r = call_tool(op_tool, op_args);
            if (r.value("isError", false)) {
                std::lock_guard<std::mutex> lk(mu_);
                model_.rollback_transaction();
                in_batch_ = false;
                return tool_error("batch_studio_ops rolled back at op #" + std::to_string(i) + " (" + op_tool + "): " + r.dump());
            }
            results.push_back({{"index", i}, {"tool", op_tool}, {"ok", true}});
        }

        {
            std::lock_guard<std::mutex> lk(mu_);
            model_.commit_transaction();
            in_batch_ = false;
        }
        return tool_ok({{"ok", true}, {"executed", results.size()}, {"results", results}});
    }

    if (name == "set_studio_ui") {
        std::lock_guard<std::mutex> lk(mu_);
        for (const char* k : {"viewMode", "selectedShotId", "selectedAssetId", "leftTakeId", "rightTakeId"}) {
            if (args.contains(k) && args.at(k).is_string()) {
                ui_state_[k] = args.at(k).get<std::string>();
            }
        }
        bool tela_cfg_changed = false;
        auto& tcfg = model_.project_mut_unsafe().tela_config;
        if (args.contains("previewMode") && args.at("previewMode").is_string()) {
            const std::string pm = args.at("previewMode").get<std::string>();
            if (pm == "off" || pm == "auto" || pm == "on") {
                tcfg.preview_mode = pm;
                tela_cfg_changed = true;
            }
        }
        if (args.contains("previewProto") && args.at("previewProto").is_string()) {
            const std::string pp = args.at("previewProto").get<std::string>();
            if (pp == "kitty" || pp == "auto" || pp == "off") {
                tcfg.preview_proto = pp;
                tela_cfg_changed = true;
            }
        }
        if (args.contains("previewScale") && args.at("previewScale").is_number()) {
            tcfg.preview_scale = std::clamp(args.at("previewScale").get<double>(), 0.5, 4.0);
            tela_cfg_changed = true;
        }
        if (tela_cfg_changed) {
            runtime_.set_config(tcfg);
        }
        return tool_ok({
            {"ok", true},
            {"uiState", ui_state_},
            {"previewConfig", {
                {"previewMode", tcfg.preview_mode},
                {"previewProto", tcfg.preview_proto},
                {"previewScale", tcfg.preview_scale},
                {"terminalKittySupported", detect_kitty_terminal_support()}
            }}
        });
    }

    return std::nullopt;
}

} // namespace directstudio
