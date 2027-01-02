// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/ai_engine.hpp"
#include "directcut/mcp_generated_catalog.hpp"
#include "directstudio/blocking_and_sizzle.hpp"
#include "directstudio/directcut_bridge.hpp"
#include "directstudio/studio_audit.hpp"
#include "directstudio/studio_features.hpp"
#include "directstudio/studio_history_film.hpp"
#include "directstudio/studio_mcp_engine.hpp"
#include "directstudio/studio_providers.hpp"
#include "directstudio/tela_runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

std::string env_str_bridge(const char* name) {
    return get_env_utf8(name);
}

bool is_tela_config_disabled_env() {
    const std::string env_p = to_lower(trim_str(env_str_bridge("DIRECTCUT_TELA_CONFIG_PATH")));
    return env_p == "none" || env_p == "disabled" || env_p == "off";
}

fs::path resolve_tela_config_file_path() {
    if (is_tela_config_disabled_env()) return {};
    const std::string cfg = trim_str(directstudio::default_local_tela_config_path());
    return cfg.empty() ? fs::path{} : utf8_to_path(cfg);
}

fs::path resolve_tela_catalog_file_path(const std::string& samples_dir) {
    const std::string env_p = trim_str(env_str_bridge("DIRECTCUT_TELA_CATALOG_PATH"));
    std::error_code ec;
    if (!env_p.empty()) {
        const fs::path ep = utf8_to_path(env_p);
        if (fs::exists(ep, ec)) return ep;
    }
    if (!samples_dir.empty()) {
        fs::path cur = utf8_to_path(samples_dir);
        for (int i = 0; i < 6 && !cur.empty(); ++i) {
            const fs::path cand = cur / "resources" / "engines" / "tela-catalog.json";
            if (fs::exists(cand, ec)) return cand;
            if (!cur.has_parent_path() || cur.parent_path() == cur) break;
            cur = cur.parent_path();
        }
    }
    fs::path cwd = fs::current_path(ec);
    for (int i = 0; i < 7 && !cwd.empty(); ++i) {
        const fs::path cand = cwd / "resources" / "engines" / "tela-catalog.json";
        if (fs::exists(cand, ec)) return cand;
        if (!cwd.has_parent_path() || cwd.parent_path() == cwd) break;
        cwd = cwd.parent_path();
    }
    return {};
}

nlohmann::json read_json_file_or_empty(const fs::path& p) {
    if (p.empty()) return nlohmann::json::object();
    std::error_code ec;
    if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) return nlohmann::json::object();
    try {
        std::ifstream ifs(p, std::ios::binary);
        if (!ifs) return nlohmann::json::object();
        auto parsed = nlohmann::json::parse(ifs);
        return parsed.is_object() ? parsed : nlohmann::json::object();
    } catch (...) {
        return nlohmann::json::object();
    }
}

bool write_json_file_atomic(const fs::path& p, const nlohmann::json& j) {
    if (p.empty()) return false;
    std::error_code ec;
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    const fs::path tmp = p.parent_path() / (p.filename().wstring() + L".tmp_" + utf8_to_path(generate_uuid().substr(0, 8)).wstring());
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs) return false;
        const std::string data = j.dump(2) + "\n";
        ofs.write(data.data(), static_cast<std::streamsize>(data.size()));
        ofs.flush();
        if (!ofs) return false;
    }
    fs::rename(tmp, p, ec);
    if (ec) {
        fs::remove(p, ec);
        ec.clear();
        fs::rename(tmp, p, ec);
    }
    return !ec;
}

std::string today_ymd_local_bridge() {
    const auto now = std::chrono::system_clock::now();
    const std::time_t tt = std::chrono::system_clock::to_time_t(now);
    std::tm tm_buf{};
#ifdef _WIN32
    localtime_s(&tm_buf, &tt);
#else
    localtime_r(&tt, &tm_buf);
#endif
    std::ostringstream oss;
    oss << std::put_time(&tm_buf, "%Y-%m-%d");
    return oss.str();
}

fs::path resolve_engines_json_path_bridge(const char* env_override_name, const char* filename) {
    const std::string env_p = trim_str(env_str_bridge(env_override_name));
    if (!env_p.empty()) return utf8_to_path(env_p);
#ifdef _WIN32
    const std::string appdata = trim_str(env_str_bridge("APPDATA"));
    if (!appdata.empty()) {
        return utf8_to_path(appdata) / "DirectCut" / "engines" / filename;
    }
#else
    const std::string xdg = trim_str(env_str_bridge("XDG_CONFIG_HOME"));
    if (!xdg.empty()) {
        return utf8_to_path(xdg) / "DirectCut" / "engines" / filename;
    }
    const std::string home = trim_str(env_str_bridge("HOME"));
    if (!home.empty()) {
        return utf8_to_path(home) / ".config" / "DirectCut" / "engines" / filename;
    }
#endif
    return fs::temp_directory_path() / "DirectCut" / "engines" / filename;
}

double compute_eta_work_units_bridge(const std::string& kind, double mp, int frames, int steps) {
    const double eff_mp = std::max(0.1, mp);
    const double eff_steps = static_cast<double>(std::max(1, steps));
    const double eff_frames = (kind == "image") ? 1.0 : static_cast<double>(std::max(1, frames));
    return eff_mp * eff_frames * eff_steps;
}

nlohmann::json estimate_eta_headless_bridge(const nlohmann::json& args) {
    const std::string mode = to_lower(trim_str(args.value("mode", "t2va")));
    const std::string kind = to_lower(trim_str(args.value("kind", (mode == "image") ? "image" : "video")));
    const double mp = std::max(0.1, opt_num(args, "megapixels").value_or((kind == "image") ? 1.0 : 0.5));
    const int frames = (kind == "image") ? 1 : std::max(1, args.value("frames", 73));
    const int takes = std::max(1, args.value("takes", 1));
    const int steps = std::max(1, args.value("steps", (kind == "image") ? 8 : 4));
    const double target_wu = compute_eta_work_units_bridge(kind, mp, frames, steps);

    const fs::path p = resolve_engines_json_path_bridge("DIRECTCUT_RENDER_TIMING_PATH", "render-timing.json");
    const nlohmann::json store = read_json_file_or_empty(p);
    std::vector<double> exact_walls;
    std::vector<double> ratios;
    if (store.contains("samples") && store["samples"].is_array()) {
        for (const auto& s : store["samples"]) {
            if (!s.is_object()) continue;
            const std::string sk = to_lower(s.value("kind", "video"));
            const std::string sm = to_lower(s.value("mode", ""));
            const double sw = s.value("wallSec", 0.0);
            if (sw <= 0.0 || sk != kind) continue;
            const double smp = std::max(0.1, s.value("megapixels", mp));
            const int sfr = (kind == "image") ? 1 : std::max(1, s.value("frames", frames));
            const int sst = std::max(1, s.value("steps", steps));
            const double swu = compute_eta_work_units_bridge(sk, smp, sfr, sst);
            if (swu > 0.0) ratios.push_back(sw / swu);
            if (sm == mode && std::abs(smp - mp) <= 0.15 && std::abs(sfr - frames) <= 12 && std::abs(sst - steps) <= 2) {
                exact_walls.push_back(sw);
            }
        }
    }
    auto median_of = [](std::vector<double>& v) -> double {
        std::sort(v.begin(), v.end());
        const size_t n = v.size();
        return (n % 2 == 1) ? v[n / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
    };
    double per_take = 0.0;
    std::string source = "reference_fallback";
    int sample_count = 0;
    if (!exact_walls.empty()) {
        per_take = median_of(exact_walls);
        source = "exact_median";
        sample_count = static_cast<int>(exact_walls.size());
    } else if (!ratios.empty()) {
        per_take = median_of(ratios) * target_wu;
        source = "work_scaled";
        sample_count = static_cast<int>(ratios.size());
    } else {
        if (kind == "image") per_take = std::max(2.0, target_wu * 0.65);
        else if (kind == "upscale") per_take = std::max(3.0, target_wu * 0.08);
        else if (kind == "lipsync") per_take = std::max(4.0, target_wu * 0.12);
        else per_take = std::max(6.0, target_wu * 0.22);
    }
    per_take = std::round(per_take * 100.0) / 100.0;
    const double total = std::round(per_take * static_cast<double>(takes) * 100.0) / 100.0;
    return {
        {"ok", true},
        {"mode", mode},
        {"kind", kind},
        {"megapixels", mp},
        {"frames", frames},
        {"takes", takes},
        {"steps", steps},
        {"perTakeSec", per_take},
        {"estimatedSec", total},
        {"estimatedTotalSec", total},
        {"source", source},
        {"sampleCount", sample_count},
        {"storagePath", path_to_generic_utf8(p)}
    };
}

nlohmann::json explain_failure_headless_bridge(const std::string& raw_error, const std::string& lang) {
    const std::string low = to_lower(raw_error);
    const bool zh = to_lower(lang).rfind("zh", 0) == 0 || lang.empty();
    std::string category = "unknown";
    std::string title = zh ? "执行失败" : "Execution failed";
    std::string reason = zh ? "引擎返回了未分类错误，可展开原始详情查看。" : "Engine returned an unclassified error; inspect raw detail.";
    nlohmann::json fixes = nlohmann::json::array({
        {{"actionId", "retry"}, {"label", zh ? "重试" : "Retry"}}
    });
    if (low.find("spend_confirmation_required") != std::string::npos || low.find("budget") != std::string::npos) {
        category = "spend_limit_blocked";
        title = zh ? "已触发预算确认熔断" : "Spend confirmation required";
        reason = zh ? "本次远端付费调用需要审批或已超出预算上限。" : "This remote paid call requires approval or exceeds budget.";
        fixes = nlohmann::json::array({{{"actionId", "open_spend_desk"}, {"label", zh ? "审批预算" : "Review budget"}}});
    } else if (low.find("out of memory") != std::string::npos || low.find("cuda oom") != std::string::npos || low.find("vram") != std::string::npos) {
        category = "oom_vram";
        title = zh ? "显存不足 (VRAM OOM)" : "Out of GPU memory (VRAM)";
        reason = zh ? "当前分辨率或帧数超出显卡可用显存，建议降为 draft 或减少候选数。" : "Resolution or frame count exceeded available VRAM.";
        fixes = nlohmann::json::array({{{"actionId", "switch_draft"}, {"label", zh ? "切到快速预览" : "Switch to draft"}}});
    } else if (low.find("engine_not_configured") != std::string::npos || low.find("tela") != std::string::npos && low.find("not installed") != std::string::npos) {
        category = "engine_not_configured";
        title = zh ? "尚未配置本地 AI 引擎" : "Local AI engine not configured";
        reason = zh ? "请先在设置中安装或接管本机 Tela 可执行文件。" : "Install or adopt a local Tela executable in Settings.";
        fixes = nlohmann::json::array({{{"actionId", "open_engine_settings"}, {"label", zh ? "打开引擎设置" : "Open engine settings"}}});
    } else if (low.find("missing") != std::string::npos && (low.find("model") != std::string::npos || low.find("safetensors") != std::string::npos)) {
        category = "missing_model_weights";
        title = zh ? "缺少模型权重文件" : "Missing model weights";
        reason = zh ? "当前任务依赖的模型权重尚未下载或路径不正确。" : "Required model weights are missing or misconfigured.";
        fixes = nlohmann::json::array({{{"actionId", "open_models"}, {"label", zh ? "管理模型包" : "Manage models"}}});
    } else if (low.find("disk") != std::string::npos || low.find("enospc") != std::string::npos) {
        category = "disk_full";
        title = zh ? "磁盘空间不足" : "Insufficient disk space";
        reason = zh ? "输出盘可用空间不足以写入渲染结果。" : "Output drive does not have enough free space.";
    }
    return {
        {"category", category},
        {"title", title},
        {"plainReason", reason},
        {"fixes", std::move(fixes)},
        {"rawDetail", raw_error}
    };
}

struct SpendPolicyStateBridge {
    bool enabled = true;
    double daily_limit_usd = 5.0;
    double per_call_confirm_usd = 0.5;
    bool auto_approve_within_budget = false;
};

nlohmann::json load_spend_store_bridge(const fs::path& p) {
    nlohmann::json s = read_json_file_or_empty(p);
    if (!s.contains("policy") || !s["policy"].is_object()) {
        s["policy"] = {
            {"enabled", true},
            {"autoApproveWithinBudget", false},
            {"perStepLimitUsd", 0.5},
            {"dailyBudgetUsd", 5.0},
            {"dailyLimitUsd", 5.0},
            {"perCallConfirmUsd", 0.5},
            {"providerRates", nlohmann::json::object()}
        };
    }
    const std::string today = today_ymd_local_bridge();
    if (s.value("dayKey", "") != today) {
        s["dayKey"] = today;
        s["spentTodayUsd"] = 0.0;
        s["ledger"] = nlohmann::json::array();
    }
    if (!s.contains("pending") || !s["pending"].is_array()) s["pending"] = nlohmann::json::array();
    if (!s.contains("ledger") || !s["ledger"].is_array()) s["ledger"] = nlohmann::json::array();
    return s;
}

double estimate_spend_usd_bridge(const nlohmann::json& args) {
    const std::string tool = to_lower(trim_str(args.value("tool_name", args.value("toolName", "render_shot_draft"))));
    const double dur = std::max(0.0, opt_num(args, "duration_sec").value_or(opt_num(args, "durationSec").value_or(5.0)));
    const int cands = std::max(1, args.value("candidates", args.value("count", 1)));
    const int chars = std::max(0, args.value("chars", 0));
    if (tool.find("speech") != std::string::npos || tool.find("tts") != std::string::npos) {
        return std::round((static_cast<double>(std::max(100, chars)) / 1000.0) * 0.015 * 10000.0) / 10000.0;
    }
    if (tool.find("image") != std::string::npos) {
        return std::round(0.04 * static_cast<double>(cands) * 10000.0) / 10000.0;
    }
    if (tool.find("upscale") != std::string::npos) {
        return std::round(0.02 * dur * static_cast<double>(cands) * 10000.0) / 10000.0;
    }
    return std::round(0.06 * std::max(1.0, dur) * static_cast<double>(cands) * 10000.0) / 10000.0;
}

std::string resolve_studio_gen_png_path(directstudio::StudioMcpEngine& sm, const std::string& tag) {
    fs::path dir = utf8_to_path(sm.workspace_dir()) / "timeline_gen";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return path_to_generic_utf8(dir / (tag + "_" + generate_uuid().substr(0, 8) + ".png"));
}

bool write_binary_file_bridge(const std::string& path, const std::vector<uint8_t>& bytes) {
    if (path.empty() || bytes.empty()) return false;
    const fs::path p = utf8_to_path(path);
    std::error_code ec;
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    ofs.flush();
    return ofs.good();
}

int parse_video_track_idx_bridge(const std::string& label) {
    const std::string up = to_upper(trim_str(label));
    if (up.size() >= 2 && up[0] == 'V') {
        try {
            const int n = std::stoi(up.substr(1));
            if (n >= 1 && n <= 32) return n - 1;
        } catch (...) {}
    }
    return 0;
}

nlohmann::json extract_clean_stretch_json(const directstudio::ShotTake* tk) {
    if (!tk || !tk->extra_fields.is_object() || !tk->extra_fields.contains("cleanStretch")) return nullptr;
    const auto& cs = tk->extra_fields.at("cleanStretch");
    if (!cs.is_object()) return nullptr;
    const double in_s = cs.value("inSec", cs.value("in_sec", 0.0));
    const double out_s = cs.value("outSec", cs.value("out_sec", 0.0));
    const double dur_s = cs.value("durationSec", cs.value("duration_sec", out_s - in_s));
    if (dur_s < 0.5 || out_s <= in_s) return nullptr;
    return {{"inSec", std::max(0.0, in_s)}, {"outSec", out_s}, {"durationSec", dur_s}};
}

struct TelaLocalConfigSummary {
    bool configured = false;
    std::string source = "none";
    std::string tela_exe;
    std::string active_version;
    std::vector<std::string> model_dirs;
    std::string hf_mirror = "official";
    std::string hf_mirror_custom_url;
    std::string proxy_url;
    double agent_confirm_threshold_gb = 5.0;
    std::set<std::string> accepted_licenses;
    nlohmann::json raw = nlohmann::json::object();
};

TelaLocalConfigSummary load_tela_local_config_fast(const std::string& studio_override_exe = "") {
    TelaLocalConfigSummary out;
    if (is_tela_config_disabled_env()) {
        return out;
    }

    const fs::path cfg_path = resolve_tela_config_file_path();
    out.raw = read_json_file_or_empty(cfg_path);
    std::error_code ec;

    if (out.raw.contains("activeVersion") && out.raw["activeVersion"].is_string()) {
        out.active_version = trim_str(out.raw["activeVersion"].get<std::string>());
    }
    if (out.raw.contains("telaExe") && out.raw["telaExe"].is_string()) {
        const std::string exe = trim_str(out.raw["telaExe"].get<std::string>());
        if (!exe.empty() && fs::exists(utf8_to_path(exe), ec)) {
            out.tela_exe = exe;
            out.configured = true;
            out.source = "config";
        }
    }
    if (!out.configured && out.raw.contains("installedVersions") && out.raw["installedVersions"].is_object()) {
        const auto& iv = out.raw["installedVersions"];
        if (!out.active_version.empty() && iv.contains(out.active_version) && iv[out.active_version].is_object()) {
            const std::string exe = trim_str(iv[out.active_version].value("exePath", ""));
            if (!exe.empty() && fs::exists(utf8_to_path(exe), ec)) {
                out.tela_exe = exe;
                out.configured = true;
                out.source = "managed";
            }
        }
    }
    if (out.raw.contains("adoptedTelaExe") && out.raw["adoptedTelaExe"].is_string() && !out.configured) {
        const std::string exe = trim_str(out.raw["adoptedTelaExe"].get<std::string>());
        if (!exe.empty() && fs::exists(utf8_to_path(exe), ec)) {
            out.tela_exe = exe;
            out.configured = true;
            out.source = "adopted";
        }
    }
    if (out.raw.contains("modelDirs") && out.raw["modelDirs"].is_array()) {
        for (const auto& d : out.raw["modelDirs"]) {
            if (d.is_string() && !trim_str(d.get<std::string>()).empty()) {
                out.model_dirs.push_back(trim_str(d.get<std::string>()));
            }
        }
    } else if (out.raw.contains("modelsDir") && out.raw["modelsDir"].is_string() && !trim_str(out.raw["modelsDir"].get<std::string>()).empty()) {
        out.model_dirs.push_back(trim_str(out.raw["modelsDir"].get<std::string>()));
    }
    if (out.raw.contains("network") && out.raw["network"].is_object()) {
        const auto& nw = out.raw["network"];
        if (nw.contains("hfMirror") && nw["hfMirror"].is_string()) out.hf_mirror = nw["hfMirror"].get<std::string>();
        if (nw.contains("hfMirrorCustomUrl") && nw["hfMirrorCustomUrl"].is_string()) out.hf_mirror_custom_url = nw["hfMirrorCustomUrl"].get<std::string>();
        if (nw.contains("proxyUrl") && nw["proxyUrl"].is_string()) out.proxy_url = nw["proxyUrl"].get<std::string>();
    } else {
        if (out.raw.contains("hfMirror") && out.raw["hfMirror"].is_string()) out.hf_mirror = out.raw["hfMirror"].get<std::string>();
        if (out.raw.contains("hfMirrorCustomUrl") && out.raw["hfMirrorCustomUrl"].is_string()) out.hf_mirror_custom_url = out.raw["hfMirrorCustomUrl"].get<std::string>();
        if (out.raw.contains("proxyUrl") && out.raw["proxyUrl"].is_string()) out.proxy_url = out.raw["proxyUrl"].get<std::string>();
    }
    if (out.raw.contains("agentConfirmThresholdGb") && out.raw["agentConfirmThresholdGb"].is_number()) {
        out.agent_confirm_threshold_gb = std::max(0.0, out.raw["agentConfirmThresholdGb"].get<double>());
    }
    if (out.raw.contains("acceptedLicenses") && out.raw["acceptedLicenses"].is_array()) {
        for (const auto& lic : out.raw["acceptedLicenses"]) {
            if (lic.is_string()) out.accepted_licenses.insert(lic.get<std::string>());
        }
    } else if (out.raw.contains("acceptedLicenses") && out.raw["acceptedLicenses"].is_object()) {
        for (auto it = out.raw["acceptedLicenses"].begin(); it != out.raw["acceptedLicenses"].end(); ++it) {
            out.accepted_licenses.insert(it.key());
        }
    }

    if (!out.configured && !studio_override_exe.empty() && fs::exists(utf8_to_path(studio_override_exe), ec)) {
        out.tela_exe = studio_override_exe;
        out.configured = true;
        out.source = "project_config";
    }
    if (!out.configured) {
        const std::string env_exe = trim_str(env_str_bridge("TELA_EXE"));
        if (!env_exe.empty() && fs::exists(utf8_to_path(env_exe), ec)) {
            out.tela_exe = env_exe;
            out.configured = true;
            out.source = "env";
        }
    }
    return out;
}

bool is_tela_configured_for_bridge(const std::string& studio_override_exe) {
    if (is_tela_config_disabled_env()) return false;
    const auto cfg = load_tela_local_config_fast(studio_override_exe);
    if (cfg.configured) return true;
    const std::string resolved = directstudio::resolve_tela_executable(studio_override_exe);
    return !resolved.empty();
}

void throw_engine_not_configured(const std::string& tool_name) {
    const nlohmann::json err = {
        {"code", "ENGINE_NOT_CONFIGURED"},
        {"tool", tool_name},
        {"message", "Tela AI engine is not installed or configured. Call manage_engine(action='status') or open Settings -> AI Engine to install or adopt Tela."},
        {"suggested_tool", "manage_engine"}
    };
    throw ToolError(err.dump());
}

nlohmann::json unwrap_studio_tool_result(const nlohmann::json& ds_res) {
    if (!ds_res.is_object()) {
        throw ToolError("Unexpected studio tool response.");
    }
    if (ds_res.value("isError", false)) {
        std::string msg = "Studio tool failed.";
        if (ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()) {
            const auto& first = ds_res["content"][0];
            if (first.is_object() && first.contains("text") && first["text"].is_string()) {
                msg = first["text"].get<std::string>();
            }
        }
        throw ToolError(msg);
    }
    if (ds_res.contains("content") && ds_res["content"].is_array()) {
        return ds_res["content"];
    }
    return json_content(ds_res);
}

// Convert snake_case keys cleanly to camelCase keys expected by StudioMcpEngine while preserving existing camelCase keys
nlohmann::json normalize_studio_args(const nlohmann::json& raw) {
    if (!raw.is_object()) return nlohmann::json::object();
    static const std::unordered_map<std::string, std::string> kSnakeToCamel = {
        {"shot_id", "shotId"},
        {"shot_ids", "shotIds"},
        {"ordered_shot_ids", "orderedShotIds"},
        {"asset_id", "assetId"},
        {"ref_asset_id", "refAssetId"},
        {"ref_asset_ids", "refAssetIds"},
        {"source_asset_id", "sourceAssetId"},
        {"source_image_path", "sourceImagePath"},
        {"mask_image_path", "maskImagePath"},
        {"first_frame_asset_id", "firstFrameAssetId"},
        {"last_frame_asset_id", "lastFrameAssetId"},
        {"motion_video_asset_id", "motionVideoAssetId"},
        {"motion_video_path", "motionVideoPath"},
        {"motion_engine", "motionEngine"},
        {"motion_strength", "motionStrength"},
        {"motion_end_pct", "motionEndPct"},
        {"motion_audio_mode", "motionAudioMode"},
        {"ref_cache_dna", "refCacheDna"},
        {"video_engine", "videoEngine"},
        {"two_stage_upscaler", "twoStageUpscaler"},
        {"viggle_quant", "viggleQuant"},
        {"viggle_pins", "vigglePins"},
        {"viggle_megapixels", "viggleMegapixels"},
        {"spectral_mode", "spectralMode"},
        {"spectral_schedule", "spectralSchedule"},
        {"step_cache", "stepCache"},
        {"window_blend", "windowBlend"},
        {"ref_tokens_mode", "refTokensMode"},
        {"diff_diffusion", "diffDiffusion"},
        {"scene_tag", "sceneTag"},
        {"cut_to_next", "cutToNext"},
        {"insert_index", "insertIndex"},
        {"audio_prompt", "audioPrompt"},
        {"preferred_tier", "preferredTier"},
        {"aspect_ratio", "aspectRatio"},
        {"duration_sec", "durationSec"},
        {"generate_audio", "generateAudio"},
        {"strict_lint", "strictLint"},
        {"take_id", "takeId"},
        {"left_take_id", "leftTakeId"},
        {"right_take_id", "rightTakeId"},
        {"time_sec", "timeSec"},
        {"out_path", "outPath"},
        {"output_path", "outputPath"},
        {"output_dir", "outputDir"},
        {"input_path", "inputPath"},
        {"vram_budget", "vramBudget"},
        {"reuse_unchanged", "reuseUnchanged"},
        {"force_rerun", "forceRerun"},
        {"dry_run", "dryRun"},
        {"job_id", "jobId"},
        {"timeout_sec", "timeoutSec"},
        {"audit_project", "auditProject"},
        {"auto_sync", "autoSync"},
        {"auto_layout", "autoLayout"},
        {"expected_revision", "expectedRevision"},
        {"add_nodes", "addNodes"},
        {"update_nodes", "updateNodes"},
        {"delete_node_ids", "deleteNodeIds"},
        {"connect_edges", "connectEdges"},
        {"disconnect_edge_ids", "disconnectEdgeIds"},
        {"project_name", "projectName"},
        {"reset_project", "resetProject"},
        {"auto_generate_subtitles", "autoGenerateSubtitles"},
        {"audio_asset_id", "audioAssetId"},
        {"audio_path", "audioPath"},
        {"align_frames_to_audio", "alignFramesToAudio"},
        {"template_id", "templateId"},
        {"template_json", "templateJson"},
        {"preset_id", "presetId"},
        {"camera_id", "cameraId"},
        {"create_new_shot", "createNewShot"},
        {"captured_image_path", "capturedImagePath"},
        {"compiled_prompt", "compiledPrompt"},
        {"sample_id", "sampleId"},
        {"story_text", "storyText"},
        {"reference_video_path", "referenceVideoPath"},
        {"direction_id", "directionId"},
        {"custom_direction", "customDirection"},
        {"shot_count", "shotCount"},
        {"project_path", "projectPath"},
        {"platform_preset", "platformPreset"},
        {"translated_text", "translatedText"},
        {"worker_id", "workerId"},
        {"serve_args", "serveArgs"},
        {"concept_type", "conceptType"},
        {"custom_checkpoint", "customCheckpoint"},
        {"use_skin_lora", "useSkinLora"},
        {"lora_path", "loraPath"},
        {"lora_strength", "loraStrength"},
        {"upscale_tier", "upscaleTier"},
        {"color_fix", "colorFix"},
        {"tile_overlap", "tileOverlap"},
        {"auto_import", "autoImport"},
        {"include_image", "includeImage"},
        {"max_image_width", "maxImageWidth"},
        {"kitty_preview", "kittyPreview"},
        {"kitty_cols", "kittyCols"},
        {"kitty_rows", "kittyRows"},
        {"kitty_scale", "kittyScale"},
        {"show_speaker_prefix", "showSpeakerPrefix"},
        {"srt_path", "srtPath"},
        {"provider_id", "providerId"},
        {"timeout_ms", "timeoutMs"},
        {"bible_id", "bibleId"},
        {"visual_style_lock", "visualStyleLock"},
        {"wardrobe_overrides", "wardrobeOverrides"},
        {"apply_style_lock", "applyStyleLock"},
        {"output_path", "outputPath"},
        {"bundle_json", "bundleJson"},
        {"remix_premise", "remixPremise"},
        {"character_overrides", "characterOverrides"},
        {"use_provider_vlm", "useProviderVlm"},
        {"feed_url_or_path", "feedUrlOrPath"},
        {"use_vlm", "useVlm"},
        {"frame_count", "frameCount"},
        {"take_ids", "takeIds"},
        {"weights_path", "weightsPath"},
        {"strategy_hint", "strategyHint"},
        {"has_identity_lora", "hasIdentityLora"},
        {"apply_fix", "applyFix"},
        {"use_clean_stretch", "useCleanStretch"},
        {"extra_fields", "extraFields"}
    };

    nlohmann::json out = raw;
    for (auto it = raw.begin(); it != raw.end(); ++it) {
        auto mit = kSnakeToCamel.find(it.key());
        if (mit != kSnakeToCamel.end() && !out.contains(mit->second)) {
            out[mit->second] = it.value();
        }
    }
    if (out.contains("take") && out["take"].is_object()) {
        auto& tk = out["take"];
        if (tk.contains("filePath") && !tk.contains("outputPath")) tk["outputPath"] = tk["filePath"];
        if (tk.contains("output_path") && !tk.contains("outputPath")) tk["outputPath"] = tk["output_path"];
    }
    return out;
}

const directstudio::ShotTake* resolve_shot_take(const directstudio::StudioShot& shot) {
    if (shot.takes.empty()) return nullptr;
    if (shot.active_take_id.has_value() && !shot.active_take_id->empty()) {
        for (const auto& t : shot.takes) {
            if (t.id == *shot.active_take_id) return &t;
        }
    }
    return &shot.takes.back();
}

std::string canonical_generic_path_str(const std::string& raw_path) {
    std::error_code ec;
    const fs::path p = utf8_to_path(raw_path);
    const fs::path c = fs::weakly_canonical(p, ec);
    return path_to_generic_utf8(ec ? p : c);
}

const std::unordered_set<std::string>& studio_unique_tool_set() {
    static const std::unordered_set<std::string> kSet = {
        "get_studio_state",
        "list_assets",
        "import_asset",
        "generate_asset_image",
        "bake_refmod",
        "update_asset",
        "delete_asset",
        "list_shots",
        "add_shot",
        "update_shot",
        "reorder_shots",
        "delete_shots",
        "bind_shot_refs",
        "set_shot_prompt",
        "manage_takes",
        "render_shot_draft",
        "refine_shot",
        "upscale_media",
        "batch_render_shots",
        "get_job_queue",
        "cancel_job",
        "wait_for_jobs",
        "lint_h3_prompt",
        "compare_takes",
        "get_canvas_graph",
        "mutate_canvas_graph",
        "build_drama_workflow",
        "apply_lip_sync",
        "manage_templates",
        "manage_stage3d",
        "adapt_short_drama",
        "manage_interactive_story",
        "manage_sculta_3d",
        "manage_localization",
        "list_recent_projects",
        "manage_tela_workers",
        "manage_providers",
        "manage_series_bible",
        "manage_consistency_lock",
        "manage_canvas_documents",
        "stitch_rough_cut",
        "manage_history_film"
    };
    return kSet;
}

const std::unordered_set<std::string>& pure_studio_lockfree_tool_set() {
    static const std::unordered_set<std::string> kSet = {
        "get_studio_state",
        "list_assets",
        "import_asset",
        "generate_asset_image",
        "bake_refmod",
        "update_asset",
        "delete_asset",
        "list_shots",
        "add_shot",
        "update_shot",
        "reorder_shots",
        "delete_shots",
        "bind_shot_refs",
        "set_shot_prompt",
        "manage_takes",
        "render_shot_draft",
        "refine_shot",
        "upscale_media",
        "batch_render_shots",
        "get_job_queue",
        "cancel_job",
        "wait_for_jobs",
        "lint_h3_prompt",
        "compare_takes",
        "get_canvas_graph",
        "mutate_canvas_graph",
        "build_drama_workflow",
        "apply_lip_sync",
        "manage_templates",
        "manage_stage3d",
        "adapt_short_drama",
        "manage_interactive_story",
        "manage_sculta_3d",
        "manage_localization",
        "list_recent_projects",
        "manage_tela_workers",
        "manage_providers",
        "manage_series_bible",
        "get_hardware_and_tela_status",
        "stitch_rough_cut"
    };
    return kSet;
}

// Exception-safe RAII guard that temporarily unlocks McpEngine::mu_ while running
// pure Studio operations that never touch EditorModel or live project state.
class ScopedMcpUnlock {
public:
    explicit ScopedMcpUnlock(std::unique_lock<std::mutex>*& slot)
        : slot_(slot), saved_(slot) {
        if (saved_ && saved_->owns_lock()) {
            slot_ = nullptr;
            saved_->unlock();
            unlocked_ = true;
        }
    }
    ~ScopedMcpUnlock() {
        if (unlocked_ && saved_) {
            saved_->lock();
            slot_ = saved_;
        }
    }
    ScopedMcpUnlock(const ScopedMcpUnlock&) = delete;
    ScopedMcpUnlock& operator=(const ScopedMcpUnlock&) = delete;
private:
    std::unique_lock<std::mutex>*& slot_;
    std::unique_lock<std::mutex>* saved_;
    bool unlocked_ = false;
};

} // namespace

// ============================================================================
// Lazy Studio Engine Accessors, Grouping Policy & Live Resources
// ============================================================================

void McpEngine::set_default_groups(const std::string& groups_csv) {
    std::lock_guard<std::mutex> lk(mu_);
    default_groups_override_ = trim_str(groups_csv);
}

std::string McpEngine::default_groups() const {
    std::lock_guard<std::mutex> lk(mu_);
    return default_groups_override_;
}

bool McpEngine::is_studio_engine_initialized() const {
    std::lock_guard<std::mutex> ilk(studio_init_mu_);
    return studio_mcp_ != nullptr;
}

directstudio::StudioMcpEngine& McpEngine::ensure_studio_mcp_threadsafe(const std::string& project_file_hint) const {
    std::lock_guard<std::mutex> ilk(studio_init_mu_);
    if (!studio_mcp_) {
        std::string ws;
        if (!project_file_hint.empty()) {
            ws = path_to_generic_utf8(utf8_to_path(project_file_hint).parent_path() / "directstudio_workspace");
        } else {
            ws = path_to_generic_utf8(utf8_to_path(ai_cache_root()) / "StudioWorkspace");
        }
        studio_mcp_ = std::make_unique<directstudio::StudioMcpEngine>(ws);
        // Propagate configured Tela exe/modelsDir if present in tela.json without probing external processes
        const auto cfg = load_tela_local_config_fast();
        if (cfg.configured || !cfg.model_dirs.empty()) {
            studio_mcp_->update_tela_config(
                cfg.configured ? cfg.tela_exe : "",
                cfg.model_dirs.empty() ? "" : cfg.model_dirs[0]
            );
        }
    }
    return *studio_mcp_;
}

directstudio::StudioMcpEngine& McpEngine::ensure_studio_mcp_locked() const {
    return ensure_studio_mcp_threadsafe(project_file_path_);
}

std::string McpEngine::resolve_effective_groups_locked(const std::string& requested_groups) const {
    const std::string req = trim_str(requested_groups);
    if (!req.empty()) return req;
    if (!default_groups_override_.empty()) return default_groups_override_;
    const std::string env_g = trim_str(env_str_bridge("DIRECTCUT_MCP_GROUPS"));
    if (!env_g.empty()) return env_g;
    const auto ui_snap = ui_state_snapshot();
    if (ui_snap.contains("mcp_groups") && ui_snap["mcp_groups"].is_string()) {
        const std::string ui_g = trim_str(ui_snap["mcp_groups"].get<std::string>());
        if (!ui_g.empty()) return ui_g;
    }
    if (edit_only_mode_ || ui_snap.value("edit_only", false)) {
        return "edit,media,export,system";
    }
    const std::string stage = to_lower(ui_snap.value("stage", "edit"));
    const bool in_studio_stage = (stage == "assets" || stage == "compose" || stage == "produce");
    const bool has_studio = studio_mcp_ && studio_mcp_->has_loaded_studio_content();
    const bool has_linked_studio_path = model_.project().studio_project_path.has_value() && !model_.project().studio_project_path->empty();
    if (in_studio_stage || has_studio || has_linked_studio_path) {
        return "all";
    }
    // Check fast local tela.json without launching any external binary
    const auto local_cfg = load_tela_local_config_fast();
    if (local_cfg.configured) {
        return "all";
    }
    return "edit,media,export,system";
}

nlohmann::json McpEngine::read_resource(const std::string& uri) {
    if (nlohmann::json st = read_static_resource(uri); !st.is_null()) {
        return st;
    }

    std::lock_guard<std::mutex> lk(mu_);
    if (uri == "directcut://project/current/state" || uri == "directstudio://project/current/state") {
        const Project& ep = model_.project();
        nlohmann::json edit_summary = {
            {"title", project_title_},
            {"filePath", project_file_path_},
            {"width", ep.width},
            {"height", ep.height},
            {"fps", ep.fps},
            {"durationSec", round3(ep.duration())},
            {"assetCount", ep.assets.size()},
            {"clipCount", ep.clips.size()},
            {"studioProjectPath", ep.studio_project_path.value_or("")}
        };

        nlohmann::json doc = {
            {"version", mcp_ssot::kSsotVersion},
            {"edit", std::move(edit_summary)},
            {"stage", ui_state_snapshot().value("stage", "edit")},
            {"studioLoaded", studio_mcp_ != nullptr}
        };

        if (studio_mcp_) {
            const nlohmann::json ds_res = studio_mcp_->read_resource("directstudio://project/current/state");
            if (ds_res.is_object() && ds_res.contains("text") && ds_res["text"].is_string()) {
                try {
                    const auto ds_json = nlohmann::json::parse(ds_res["text"].get<std::string>());
                    for (auto it = ds_json.begin(); it != ds_json.end(); ++it) {
                        doc[it.key()] = it.value();
                    }
                } catch (...) {}
            }
        } else {
            doc["assetCount"] = 0;
            doc["shotCount"] = 0;
            doc["shots"] = nlohmann::json::array();
            doc["audit"] = {{"ready", true}, {"issues", nlohmann::json::array()}};
        }
        return {
            {"uri", uri},
            {"mimeType", "application/json"},
            {"text", doc.dump(2)}
        };
    }

    if (uri == "directcut://project/current/canvas" || uri == "directstudio://project/current/canvas") {
        if (studio_mcp_) {
            nlohmann::json ds_res = studio_mcp_->read_resource("directstudio://project/current/canvas");
            if (ds_res.is_object()) {
                ds_res["uri"] = uri;
                return ds_res;
            }
        }
        const nlohmann::json empty_doc = {
            {"studioLoaded", false},
            {"projectId", ""},
            {"name", project_title_},
            {"canvas", {{"revision", 0}, {"nodes", nlohmann::json::array()}, {"edges", nlohmann::json::array()}}},
            {"subtitles", nlohmann::json::array()},
            {"shotCount", 0},
            {"assetCount", 0}
        };
        return {
            {"uri", uri},
            {"mimeType", "application/json"},
            {"text", empty_doc.dump(2)}
        };
    }

    return nullptr;
}

// ============================================================================
// Studio Bridge, `studio_shots_to_timeline`, `manage_engine` & Merged Routings
// ============================================================================

std::optional<nlohmann::json> McpEngine::dispatch_studio_bridge_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;

    auto not_in_draft = [&]() {
        if (draft) throw ToolError(name + " isn't available while making a Magic edit.");
    };

    // ---- NEW #135: manage_engine (Headless C++ native implementation) ----
    if (name == "manage_engine") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidActions = {
            "status", "list_tela_versions", "install_tela", "activate_tela",
            "list_models", "download_models",
            "list_downloads", "pause_download", "resume_download", "retry_download", "cancel_download", "clear_downloads",
            "adopt", "set_config", "estimate_eta", "record_render_sample", "explain_failure",
            "list_recipes", "verify_recipe", "release_vram"
        };
        if (!kValidActions.count(action)) {
            throw ToolError("action must be status, list_tela_versions, install_tela, activate_tela, list_models, download_models, list_downloads, pause_download, resume_download, retry_download, cancel_download, clear_downloads, adopt, set_config, estimate_eta, record_render_sample, explain_failure, list_recipes, verify_recipe or release_vram.");
        }
        if (action == "release_vram") {
            nlohmann::json released = nlohmann::json::array();
            if (studio_mcp_) {
                try { (void)studio_mcp_->call_tool("manage_tela_workers", {{"action", "free_vram"}}); released.push_back("tela_workers"); } catch (...) {}
            }
            return json_content({{"ok", true}, {"action", "release_vram"}, {"headless", true}, {"released_slots", std::move(released)}, {"vram_before_mb", nullptr}, {"vram_after_mb", nullptr}, {"freed_mb", 0}});
        }

        if (action == "list_recipes" || action == "verify_recipe") {
            const std::string tela_exe = directstudio::resolve_tela_executable();
            if (tela_exe.empty()) {
                return json_content({
                    {"ok", false},
                    {"action", action},
                    {"code", "ENGINE_NOT_CONFIGURED"},
                    {"error", "Tela engine is not configured. Install or adopt Tela v0.5.26+ first."}
                });
            }
            const auto local_cfg = directstudio::load_local_tela_config();
            std::map<std::string, std::string> env_ov;
            if (!local_cfg.models_dir.empty()) env_ov["TELA_MODELS"] = local_cfg.models_dir;
            if (!local_cfg.extra_model_dirs.empty()) env_ov["COMFYUI_MODELS"] = local_cfg.extra_model_dirs.front();
            if (!local_cfg.hf_endpoint.empty()) env_ov["HF_ENDPOINT"] = local_cfg.hf_endpoint;
            if (!local_cfg.hf_token.empty()) env_ov["HF_TOKEN"] = local_cfg.hf_token;

            if (action == "list_recipes") {
                const auto r = directstudio::run_external_process(tela_exe, {"pull", "--list"}, env_ov, {}, 20, nullptr);
                return json_content({
                    {"ok", r.exit_code == 0},
                    {"action", "list_recipes"},
                    {"exitCode", r.exit_code},
                    {"output", r.output}
                });
            }
            const std::string recipe = trim_str(args.value("recipe", "ref2va"));
            if (recipe.empty() || recipe.size() > 64) {
                throw ToolError("verify_recipe requires a valid recipe name.");
            }
            for (unsigned char ch : recipe) {
                if (!(std::isalnum(ch) || ch == '_' || ch == '-' || ch == '.')) {
                    throw ToolError("verify_recipe recipe name contains unsupported characters.");
                }
            }
            const auto r = directstudio::run_external_process(tela_exe, {"pull", recipe, "--offline"}, env_ov, {}, 30, nullptr);
            return json_content({
                {"ok", true},
                {"action", "verify_recipe"},
                {"recipe", recipe},
                {"verified", r.exit_code == 0},
                {"exitCode", r.exit_code},
                {"output", r.output}
            });
        }

        if (action == "estimate_eta") {
            return json_content(estimate_eta_headless_bridge(args));
        }

        if (action == "record_render_sample") {
            const std::string mode = to_lower(trim_str(args.value("mode", "t2va")));
            const std::string kind = to_lower(trim_str(args.value("kind", (mode == "image") ? "image" : "video")));
            const double mp = std::max(0.1, opt_num(args, "megapixels").value_or((kind == "image") ? 1.0 : 0.5));
            const int frames = (kind == "image") ? 1 : std::max(1, args.value("frames", 73));
            const int steps = std::max(1, args.value("steps", (kind == "image") ? 8 : 4));
            const double wall_sec = opt_num(args, "wall_sec").value_or(opt_num(args, "wallSec").value_or(0.0));
            if (wall_sec <= 0.0) throw ToolError("record_render_sample requires positive wall_sec.");
            const fs::path p = resolve_engines_json_path_bridge("DIRECTCUT_RENDER_TIMING_PATH", "render-timing.json");
            nlohmann::json store = read_json_file_or_empty(p);
            if (!store.contains("samples") || !store["samples"].is_array()) store["samples"] = nlohmann::json::array();
            nlohmann::json entry = {
                {"mode", mode},
                {"kind", kind},
                {"megapixels", mp},
                {"frames", frames},
                {"steps", steps},
                {"wallSec", wall_sec},
                {"recordedAt", std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::system_clock::now().time_since_epoch()).count()}
            };
            store["samples"].push_back(entry);
            while (store["samples"].size() > 200) {
                store["samples"].erase(store["samples"].begin());
            }
            write_json_file_atomic(p, store);
            return json_content({
                {"ok", true},
                {"action", "record_render_sample"},
                {"sample", std::move(entry)},
                {"sampleCount", store["samples"].size()},
                {"storagePath", path_to_generic_utf8(p)}
            });
        }

        if (action == "explain_failure") {
            const std::string raw_err = args.value("raw_error", args.value("rawError", ""));
            const std::string lang = args.value("lang", "zh");
            return json_content({
                {"ok", true},
                {"action", "explain_failure"},
                {"failure", explain_failure_headless_bridge(raw_err, lang)}
            });
        }

        const fs::path cfg_path = resolve_tela_config_file_path();
        const fs::path cat_path = resolve_tela_catalog_file_path(samples_dir_);
        const nlohmann::json catalog = read_json_file_or_empty(cat_path);
        const std::string studio_exe = studio_mcp_ ? studio_mcp_->configured_tela_exe() : "";
        const auto cfg = load_tela_local_config_fast(studio_exe);

        if (action == "status") {
            const bool is_cfg = is_tela_configured_for_bridge(studio_exe);
            std::string resolved_exe = cfg.tela_exe;
            if (resolved_exe.empty() && is_cfg && !is_tela_config_disabled_env()) {
                resolved_exe = directstudio::resolve_tela_executable(studio_exe);
            }
            nlohmann::json resp = {
                {"ok", true},
                {"action", "status"},
                {"configured", is_cfg},
                {"source", is_cfg ? (cfg.configured ? cfg.source : "path") : "none"},
                {"tela_exe", resolved_exe},
                {"active_version", cfg.active_version},
                {"model_dirs", cfg.model_dirs},
                {"hf_mirror", cfg.hf_mirror},
                {"hf_mirror_custom_url", cfg.hf_mirror_custom_url},
                {"proxy_url", cfg.proxy_url},
                {"agent_confirm_threshold_gb", cfg.agent_confirm_threshold_gb},
                {"accepted_licenses", std::vector<std::string>(cfg.accepted_licenses.begin(), cfg.accepted_licenses.end())},
                {"config_path", cfg_path.empty() ? "" : path_to_generic_utf8(cfg_path)},
                {"catalog_path", cat_path.empty() ? "" : path_to_generic_utf8(cat_path)},
                {"mode", "headless"}
            };
            if (!is_cfg) {
                resp["code"] = "ENGINE_NOT_CONFIGURED";
                resp["hint"] = "Install Tela via Settings -> AI Engine or adopt a local tela.exe with manage_engine(action='adopt', tela_exe_path='...').";
            }
            const bool want_doctor = args.value("run_doctor", false);
            const bool studio_ready = is_studio_engine_initialized();
            if (want_doctor || studio_ready) {
                const std::string pfp_hint = project_file_path_;
                nlohmann::json dr_json;
                bool dr_ok = false;
                auto run_probe = [&]() {
                    auto& sm = ensure_studio_mcp_threadsafe(pfp_hint);
                    if (is_cfg && !resolved_exe.empty()) sm.update_tela_config(resolved_exe, "");
                    const nlohmann::json dr = sm.call_tool("get_hardware_and_tela_status", nlohmann::json::object());
                    if (!dr.value("isError", false) && dr.contains("content") && dr["content"].is_array() && !dr["content"].empty()) {
                        dr_json = nlohmann::json::parse(dr["content"][0].value("text", "{}"));
                        dr_ok = dr_json.is_object();
                    }
                };
                try {
                    if (draft == nullptr) {
                        ScopedMcpUnlock unlk(active_mu_lock_);
                        run_probe();
                    } else {
                        run_probe();
                    }
                } catch (...) {
                    dr_ok = false;
                }
                if (dr_ok) {
                    if (want_doctor) {
                        resp["doctor"] = dr_json;
                    }
                    // Merge rich hardware/model capabilities at top level for both CLI and alias callers
                    for (const char* k : {"gpu", "imageModels", "upscalerModels", "videoCapabilities", "discoveredCheckpoints", "discoveredLoras", "workers"}) {
                        if (dr_json.contains(k)) {
                            resp[k] = dr_json[k];
                        }
                    }
                } else if (want_doctor) {
                    resp["doctor"] = {{"ok", false}, {"note", "tela doctor probe failed"}};
                }
            }
            return json_content(resp);
        }

        if (action == "list_tela_versions") {
            const nlohmann::json versions =
                (catalog.contains("telaReleases") && catalog["telaReleases"].is_array())
                    ? catalog["telaReleases"]
                    : ((catalog.contains("telaVersions") && catalog["telaVersions"].is_array())
                           ? catalog["telaVersions"]
                           : nlohmann::json::array());
            return json_content({
                {"ok", true},
                {"action", "list_tela_versions"},
                {"active_version", cfg.active_version},
                {"count", versions.size()},
                {"versions", versions},
                {"catalog_version", catalog.value("catalogVersion", "")}
            });
        }

        if (action == "list_models") {
            const nlohmann::json packs = (catalog.contains("modelPacks") && catalog["modelPacks"].is_array())
                ? catalog["modelPacks"] : nlohmann::json::array();
            const nlohmann::json presets = catalog.contains("presets")
                ? catalog["presets"] : nlohmann::json::array();
            nlohmann::json enriched = nlohmann::json::array();
            for (const auto& pk : packs) {
                if (!pk.is_object()) continue;
                nlohmann::json item = pk;
                std::string lic_id;
                if (pk.contains("license") && pk["license"].is_object()) {
                    lic_id = pk["license"].value("id", "");
                } else if (pk.contains("licenseId") && pk["licenseId"].is_string()) {
                    lic_id = pk["licenseId"].get<std::string>();
                } else if (pk.contains("license") && pk["license"].is_string()) {
                    lic_id = pk["license"].get<std::string>();
                }
                item["license_accepted"] = lic_id.empty() || cfg.accepted_licenses.count(lic_id) > 0;
                enriched.push_back(std::move(item));
            }
            return json_content({
                {"ok", true},
                {"action", "list_models"},
                {"model_dirs", cfg.model_dirs},
                {"agent_confirm_threshold_gb", cfg.agent_confirm_threshold_gb},
                {"count", enriched.size()},
                {"model_packs", std::move(enriched)},
                {"presets", presets}
            });
        }

        if (action == "adopt") {
            not_in_draft();
            const std::string tela_p = trim_str(args.value("tela_exe_path", args.value("telaExePath", "")));
            const std::string mdir_p = trim_str(args.value("model_dir", args.value("modelDir", "")));
            if (tela_p.empty() && mdir_p.empty()) {
                throw ToolError("adopt requires tela_exe_path and/or model_dir.");
            }
            std::error_code ec;
            nlohmann::json next_raw = cfg.raw.is_object() ? cfg.raw : nlohmann::json::object();
            std::string adopted_exe;
            std::string adopted_dir;
            if (!tela_p.empty()) {
                const fs::path tp = utf8_to_path(tela_p);
                if (!fs::exists(tp, ec) || !fs::is_regular_file(tp, ec)) {
                    throw ToolError("tela_exe_path does not exist: " + tela_p);
                }
                adopted_exe = path_to_generic_utf8(fs::weakly_canonical(tp, ec));
                next_raw["telaExe"] = adopted_exe;
                next_raw["adoptedTelaExe"] = adopted_exe;
            }
            if (!mdir_p.empty()) {
                const fs::path dp = utf8_to_path(mdir_p);
                if (!fs::exists(dp, ec) || !fs::is_directory(dp, ec)) {
                    throw ToolError("model_dir does not exist or is not a directory: " + mdir_p);
                }
                adopted_dir = path_to_generic_utf8(fs::weakly_canonical(dp, ec));
                nlohmann::json dirs = (next_raw.contains("modelDirs") && next_raw["modelDirs"].is_array())
                    ? next_raw["modelDirs"] : nlohmann::json::array();
                bool exists = false;
                for (const auto& d : dirs) if (d.is_string() && d.get<std::string>() == adopted_dir) exists = true;
                if (!exists) dirs.push_back(adopted_dir);
                next_raw["modelDirs"] = dirs;
                next_raw["modelsDir"] = adopted_dir;
            }
            if (!cfg_path.empty()) {
                write_json_file_atomic(cfg_path, next_raw);
            }
            if (studio_mcp_) {
                studio_mcp_->update_tela_config(adopted_exe, adopted_dir);
            }
            return json_content({
                {"ok", true},
                {"action", "adopt"},
                {"tela_exe", adopted_exe},
                {"model_dir", adopted_dir},
                {"configured", !adopted_exe.empty() || cfg.configured}
            });
        }

        if (action == "set_config") {
            not_in_draft();
            nlohmann::json next_raw = cfg.raw.is_object() ? cfg.raw : nlohmann::json::object();
            nlohmann::json applied = nlohmann::json::object();
            if (args.contains("hf_mirror") && args["hf_mirror"].is_string()) {
                const std::string m = to_lower(trim_str(args["hf_mirror"].get<std::string>()));
                if (m != "official" && m != "hf-mirror" && m != "custom") {
                    throw ToolError("hf_mirror must be official, hf-mirror, or custom.");
                }
                next_raw["network"]["hfMirror"] = m;
                next_raw["hfMirror"] = m;
                applied["hf_mirror"] = m;
            }
            if (args.contains("hf_mirror_custom_url") && args["hf_mirror_custom_url"].is_string()) {
                const std::string u = trim_str(args["hf_mirror_custom_url"].get<std::string>());
                next_raw["network"]["hfMirrorCustomUrl"] = u;
                next_raw["hfMirrorCustomUrl"] = u;
                applied["hf_mirror_custom_url"] = u;
            }
            if (args.contains("proxy_url") && args["proxy_url"].is_string()) {
                const std::string u = trim_str(args["proxy_url"].get<std::string>());
                next_raw["network"]["proxyUrl"] = u;
                next_raw["proxyUrl"] = u;
                applied["proxy_url"] = u;
            }
            if (args.contains("hf_token") && args["hf_token"].is_string()) {
                const std::string tok = trim_str(args["hf_token"].get<std::string>());
                next_raw["network"]["hfTokenConfigured"] = !tok.empty();
                applied["hf_token_configured"] = !tok.empty();
            }
            if (auto th = opt_num(args, "agent_confirm_threshold_gb")) {
                const double clamped = std::clamp(*th, 0.0, 500.0);
                next_raw["agentConfirmThresholdGb"] = clamped;
                applied["agent_confirm_threshold_gb"] = clamped;
            }
            if (args.contains("model_dirs") && args["model_dirs"].is_array()) {
                nlohmann::json dirs = nlohmann::json::array();
                for (const auto& d : args["model_dirs"]) {
                    if (d.is_string() && !trim_str(d.get<std::string>()).empty()) {
                        dirs.push_back(trim_str(d.get<std::string>()));
                    }
                }
                next_raw["modelDirs"] = dirs;
                if (!dirs.empty()) next_raw["modelsDir"] = dirs[0];
                applied["model_dirs"] = dirs;
            } else if (args.contains("model_dir") && args["model_dir"].is_string()) {
                const std::string d = trim_str(args["model_dir"].get<std::string>());
                if (!d.empty()) {
                    next_raw["modelDirs"] = nlohmann::json::array({d});
                    next_raw["modelsDir"] = d;
                    applied["model_dir"] = d;
                }
            }
            if (applied.empty()) {
                throw ToolError("Provide at least one config field for set_config.");
            }
            if (!cfg_path.empty()) {
                write_json_file_atomic(cfg_path, next_raw);
            }
            return json_content({
                {"ok", true},
                {"action", "set_config"},
                {"applied", std::move(applied)},
                {"config_path", cfg_path.empty() ? "" : path_to_generic_utf8(cfg_path)}
            });
        }

        if (action == "activate_tela") {
            not_in_draft();
            const std::string ver = trim_str(args.value("version", ""));
            if (ver.empty()) throw ToolError("version is required for activate_tela.");
            if (cfg.raw.contains("installedVersions") && cfg.raw["installedVersions"].is_object() &&
                cfg.raw["installedVersions"].contains(ver)) {
                nlohmann::json next_raw = cfg.raw;
                next_raw["activeVersion"] = ver;
                const std::string exe = next_raw["installedVersions"][ver].value("exePath", "");
                if (!exe.empty()) next_raw["telaExe"] = exe;
                if (!cfg_path.empty()) write_json_file_atomic(cfg_path, next_raw);
                if (studio_mcp_ && !exe.empty()) studio_mcp_->update_tela_config(exe, "");
                return json_content({{"ok", true}, {"action", "activate_tela"}, {"active_version", ver}, {"tela_exe", exe}});
            }
            throw ToolError("Tela version '" + ver + "' is not installed locally.");
        }

        if (action == "list_downloads" || action == "pause_download" || action == "resume_download" ||
            action == "retry_download" || action == "cancel_download" || action == "clear_downloads") {
            const fs::path qpath = resolve_engines_json_path_bridge("DIRECTCUT_TELA_QUEUE_PATH", "download-queue.json");
            nlohmann::json queue = {
                {"schemaVersion", 1},
                {"activeCount", 0},
                {"queuedCount", 0},
                {"pausedCount", 0},
                {"failedCount", 0},
                {"completedCount", 0},
                {"totalBytes", 0},
                {"downloadedBytes", 0},
                {"aggregateSpeedBytesPerSec", 0},
                {"tasks", nlohmann::json::array()}
            };
            std::error_code ec;
            if (fs::exists(qpath, ec)) {
                std::ifstream ifs(qpath, std::ios::binary);
                if (ifs) {
                    try {
                        nlohmann::json loaded = nlohmann::json::parse(ifs);
                        if (loaded.is_object() && loaded.contains("tasks") && loaded["tasks"].is_array()) {
                            queue = std::move(loaded);
                        }
                    } catch (...) {
                    }
                }
            }
            const std::string target_id = trim_str(args.value("task_id", ""));
            int affected = 0;
            if (action != "list_downloads") {
                nlohmann::json next_tasks = nlohmann::json::array();
                for (auto& t : queue["tasks"]) {
                    if (!t.is_object()) continue;
                    const std::string tid = t.value("id", "");
                    const std::string st = t.value("state", "");
                    const bool match = target_id.empty() || tid == target_id;
                    if (action == "clear_downloads") {
                        if (st == "completed" || st == "cancelled" || st == "failed") {
                            ++affected;
                            continue;
                        }
                        next_tasks.push_back(t);
                        continue;
                    }
                    if (match) {
                        if (action == "pause_download" && (st == "downloading" || st == "queued" || st == "verifying")) {
                            t["state"] = "paused";
                            t["speedBytesPerSec"] = 0;
                            ++affected;
                        } else if ((action == "resume_download" || action == "retry_download") && (st == "paused" || st == "failed")) {
                            t["state"] = "queued";
                            ++affected;
                        } else if (action == "cancel_download" && st != "completed" && st != "cancelled") {
                            t["state"] = "cancelled";
                            t["speedBytesPerSec"] = 0;
                            ++affected;
                        }
                    }
                    next_tasks.push_back(t);
                }
                if (action == "clear_downloads") queue["tasks"] = std::move(next_tasks);
                int act_c = 0, q_c = 0, p_c = 0, f_c = 0, ok_c = 0;
                for (const auto& t : queue["tasks"]) {
                    const std::string st = t.value("state", "");
                    if (st == "downloading" || st == "verifying" || st == "extracting") ++act_c;
                    else if (st == "queued") ++q_c;
                    else if (st == "paused") ++p_c;
                    else if (st == "failed") ++f_c;
                    else if (st == "completed") ++ok_c;
                }
                queue["activeCount"] = act_c;
                queue["queuedCount"] = q_c;
                queue["pausedCount"] = p_c;
                queue["failedCount"] = f_c;
                queue["completedCount"] = ok_c;
                if (affected > 0) write_json_file_atomic(qpath, queue);
            }
            nlohmann::json resp = {
                {"ok", true},
                {"action", action},
                {"task_id", target_id},
                {"mode", "headless"},
                {"queue", std::move(queue)}
            };
            if (action == "pause_download") resp["paused"] = affected;
            if (action == "resume_download" || action == "retry_download") resp["resumed"] = affected;
            if (action == "cancel_download") resp["canceled"] = affected;
            if (action == "clear_downloads") resp["cleared"] = affected;
            return json_content(resp);
        }

        // install_tela / download_models: enforce mandatory user-confirmation gate (> thresholdGb or unaccepted license)
        if (action == "install_tela" || action == "download_models") {
            not_in_draft();
            double total_bytes = 0.0;
            nlohmann::json licenses_to_accept = nlohmann::json::array();
            std::set<std::string> seen_lics;
            nlohmann::json target_ids = nlohmann::json::array();

            if (action == "install_tela") {
                const std::string ver = trim_str(args.value("version", ""));
                const nlohmann::json versions =
                    (catalog.contains("telaReleases") && catalog["telaReleases"].is_array())
                        ? catalog["telaReleases"]
                        : ((catalog.contains("telaVersions") && catalog["telaVersions"].is_array())
                               ? catalog["telaVersions"]
                               : nlohmann::json::array());
                const nlohmann::json* picked = nullptr;
                for (const auto& v : versions) {
                    if (!v.is_object()) continue;
                    if (ver.empty() && v.value("recommended", false)) { picked = &v; break; }
                    if (!ver.empty() && (v.value("version", "") == ver || v.value("tag", "") == ver)) { picked = &v; break; }
                }
                if (!picked && !versions.empty() && ver.empty()) picked = &versions[0];
                if (!picked) throw ToolError("Unknown Tela version: " + ver);
                total_bytes = picked->value("approxBytes", 0.0);
                if (total_bytes <= 0.0 && picked->contains("assets") && (*picked)["assets"].is_object()) {
                    const auto& assets = (*picked)["assets"];
                    if (assets.contains("cu128") && assets["cu128"].is_object()) {
                        total_bytes = assets["cu128"].value("approxBytes", 600000000.0);
                    } else if (!assets.empty() && assets.begin().value().is_object()) {
                        total_bytes = assets.begin().value().value("approxBytes", 600000000.0);
                    }
                }
                if (total_bytes <= 0.0) total_bytes = 600000000.0;
                target_ids.push_back(picked->value("version", ver));
                std::string lic_id;
                std::string lic_name;
                std::string lic_url;
                if (picked->contains("license") && (*picked)["license"].is_object()) {
                    lic_id = (*picked)["license"].value("id", "");
                    lic_name = (*picked)["license"].value("name", lic_id);
                    lic_url = (*picked)["license"].value("url", "");
                } else if (catalog.contains("telaLicense") && catalog["telaLicense"].is_object()) {
                    lic_id = catalog["telaLicense"].value("id", "");
                    lic_name = catalog["telaLicense"].value("name", lic_id);
                    lic_url = catalog["telaLicense"].value("url", "");
                }
                if (!lic_id.empty() && !cfg.accepted_licenses.count(lic_id)) {
                    licenses_to_accept.push_back({{"id", lic_id}, {"name", lic_name}, {"url", lic_url}});
                }
            } else {
                std::vector<std::string> req_packs;
                if (args.contains("pack_ids") && args["pack_ids"].is_array()) {
                    for (const auto& id : args["pack_ids"]) {
                        if (id.is_string() && !trim_str(id.get<std::string>()).empty()) {
                            req_packs.push_back(trim_str(id.get<std::string>()));
                        }
                    }
                }
                const std::string preset = to_lower(trim_str(args.value("preset", "")));
                if (req_packs.empty() && !preset.empty() && catalog.contains("presets")) {
                    const auto& prs = catalog["presets"];
                    if (prs.is_array()) {
                        for (const auto& pr : prs) {
                            if (pr.is_object() && to_lower(pr.value("id", "")) == preset &&
                                pr.contains("packIds") && pr["packIds"].is_array()) {
                                for (const auto& id : pr["packIds"]) {
                                    if (id.is_string()) req_packs.push_back(id.get<std::string>());
                                }
                                break;
                            }
                        }
                    } else if (prs.is_object() && prs.contains(preset)) {
                        const auto& pr = prs[preset];
                        const nlohmann::json& p_arr = pr.is_object() && pr.contains("packIds") ? pr["packIds"] : pr;
                        if (p_arr.is_array()) {
                            for (const auto& id : p_arr) {
                                if (id.is_string()) req_packs.push_back(id.get<std::string>());
                            }
                        }
                    }
                }
                if (req_packs.empty()) {
                    throw ToolError("download_models requires pack_ids or preset (minimal | standard | full | upscale).");
                }
                const nlohmann::json packs = (catalog.contains("modelPacks") && catalog["modelPacks"].is_array())
                    ? catalog["modelPacks"] : nlohmann::json::array();
                for (const auto& pid : req_packs) {
                    bool found = false;
                    for (const auto& pk : packs) {
                        if (!pk.is_object() || pk.value("id", "") != pid) continue;
                        found = true;
                        target_ids.push_back(pid);
                        double pack_bytes = pk.value("approxBytes", 0.0);
                        if (pack_bytes <= 0.0 && pk.contains("variants") && pk["variants"].is_object()) {
                            const std::string def_v = pk.value("defaultVariant", "");
                            const nlohmann::json* vobj = nullptr;
                            if (!def_v.empty() && pk["variants"].contains(def_v) && pk["variants"][def_v].is_object()) {
                                vobj = &pk["variants"][def_v];
                            } else if (!pk["variants"].empty() && pk["variants"].begin().value().is_object()) {
                                vobj = &pk["variants"].begin().value();
                            }
                            if (vobj && vobj->contains("files") && (*vobj)["files"].is_array()) {
                                for (const auto& f : (*vobj)["files"]) {
                                    if (f.is_object() && f.value("required", true)) {
                                        pack_bytes += f.value("approxBytes", f.value("sizeBytes", 0.0));
                                    }
                                }
                            }
                        }
                        if (pack_bytes <= 0.0 && pk.contains("files") && pk["files"].is_array()) {
                            for (const auto& f : pk["files"]) {
                                if (f.is_object()) pack_bytes += f.value("approxBytes", f.value("sizeBytes", 0.0));
                            }
                        }
                        if (pack_bytes <= 0.0 && pk.contains("sizeGb") && pk["sizeGb"].is_number()) {
                            pack_bytes = pk["sizeGb"].get<double>() * 1e9;
                        }
                        total_bytes += pack_bytes;
                        std::string lic_id;
                        std::string lic_name;
                        std::string lic_url;
                        if (pk.contains("license") && pk["license"].is_object()) {
                            lic_id = pk["license"].value("id", "");
                            lic_name = pk["license"].value("name", lic_id);
                            lic_url = pk["license"].value("url", "");
                        } else {
                            lic_id = pk.value("licenseId", pk.value("license", ""));
                            lic_name = pk.value("licenseName", lic_id);
                            lic_url = pk.value("licenseUrl", "");
                        }
                        if (!lic_id.empty() && !cfg.accepted_licenses.count(lic_id) && !seen_lics.count(lic_id)) {
                            seen_lics.insert(lic_id);
                            licenses_to_accept.push_back({
                                {"id", lic_id},
                                {"name", lic_name},
                                {"url", lic_url},
                                {"pack_id", pid}
                            });
                        }
                        break;
                    }
                    if (!found) throw ToolError("Unknown model pack id: " + pid);
                }
            }

            const double total_gb = std::round((total_bytes / 1e9) * 100.0) / 100.0;
            const bool exceeds_threshold = total_gb > cfg.agent_confirm_threshold_gb;
            const bool needs_license = !licenses_to_accept.empty();

            if (exceeds_threshold || needs_license) {
                nlohmann::json reasons = nlohmann::json::array();
                if (exceeds_threshold) reasons.push_back("EXCEEDS_SIZE_THRESHOLD");
                if (needs_license) reasons.push_back("LICENSE_ACCEPTANCE_REQUIRED");
                const std::string primary_reason = exceeds_threshold && needs_license
                    ? "EXCEEDS_SIZE_THRESHOLD_AND_LICENSE_REQUIRED"
                    : (exceeds_threshold ? "EXCEEDS_SIZE_THRESHOLD" : "LICENSE_ACCEPTANCE_REQUIRED");
                return json_content({
                    {"ok", true},
                    {"action", action},
                    {"status", "PENDING_USER_CONFIRMATION"},
                    {"confirmation_id", "confirm_" + generate_uuid().substr(0, 12)},
                    {"reason", primary_reason},
                    {"reasons", std::move(reasons)},
                    {"targets", std::move(target_ids)},
                    {"total_download_gb", total_gb},
                    {"threshold_gb", cfg.agent_confirm_threshold_gb},
                    {"licenses_to_accept", std::move(licenses_to_accept)},
                    {"ui_prompt_dispatched", false},
                    {"message", "Download requires explicit user confirmation (size threshold or third-party license acceptance). Open Settings -> AI Engine in DirectCut Desktop to review and approve."}
                });
            }

            return json_content({{"ok", false}, {"action", action}, {"status", "REQUIRES_DESKTOP_DOWNLOADER"}, {"targets", std::move(target_ids)}, {"total_download_gb", total_gb}, {"threshold_gb", cfg.agent_confirm_threshold_gb}, {"message", "Headless CLI does not perform background downloads; run via DirectCut Desktop HTTP MCP or adopt an existing installation with manage_engine(action='adopt')."}});
        }
    }

    // ---- NEW #134: studio_shots_to_timeline (In-process Studio -> Edit Timeline Bridge) ----
    if (name == "studio_shots_to_timeline") {
        const std::string action = to_lower(trim_str(args.value("action", "append")));
        if (action != "append" && action != "insert" && action != "replace_outdated" && action != "sync_status") {
            throw ToolError("action must be append, insert, replace_outdated or sync_status.");
        }

        auto& sm = ensure_studio_mcp_locked();
        const directstudio::StudioProject sproj = sm.snapshot_project();
        const std::string studio_path = sm.project_file_path();

        std::unordered_map<std::string, const directstudio::StudioShot*> shot_by_id;
        for (const auto& s : sproj.shots) shot_by_id[s.id] = &s;

        std::vector<std::string> filter_ids;
        std::unordered_set<std::string> filter_set;
        if (args.contains("shot_ids") && args["shot_ids"].is_array()) {
            for (const auto& v : args["shot_ids"]) {
                if (v.is_string() && !trim_str(v.get<std::string>()).empty()) {
                    const std::string sid = trim_str(v.get<std::string>());
                    filter_ids.push_back(sid);
                    filter_set.insert(sid);
                }
            }
        }

        if (action == "sync_status") {
            const Project& cur_p = active.project();
            int synced = 0;
            int outdated = 0;
            int missing = 0;
            nlohmann::json items = nlohmann::json::array();
            for (const auto& c : cur_p.clips) {
                if (!c.studio_shot_id.has_value() || c.studio_shot_id->empty()) continue;
                if (c.kind == ClipKind::Audio) continue; // Count per visual shot clip
                if (!filter_set.empty() && !filter_set.count(*c.studio_shot_id)) continue;

                const std::string sid = *c.studio_shot_id;
                const std::string tl_tid = c.studio_take_id.value_or("");
                auto sit = shot_by_id.find(sid);
                std::string st = "missing_shot";
                std::string active_tid;
                std::string code;
                if (sit != shot_by_id.end()) {
                    code = sit->second->code;
                    const auto* tk = resolve_shot_take(*sit->second);
                    if (!tk) {
                        st = "no_take";
                        ++missing;
                    } else {
                        active_tid = tk->id;
                        if (active_tid == tl_tid) {
                            st = "synced";
                            ++synced;
                        } else {
                            st = "outdated";
                            ++outdated;
                        }
                    }
                } else {
                    ++missing;
                }
                items.push_back({
                    {"clip_id", c.id},
                    {"shot_id", sid},
                    {"shot_code", code},
                    {"timeline_take_id", tl_tid},
                    {"studio_active_take_id", active_tid},
                    {"status", st}
                });
            }
            return json_content({
                {"ok", true},
                {"action", "sync_status"},
                {"studio_project_path", cur_p.studio_project_path.value_or(studio_path)},
                {"total_linked_clips", items.size()},
                {"synced_count", synced},
                {"outdated_count", outdated},
                {"missing_in_studio_count", missing},
                {"items", std::move(items)}
            });
        }

        if (action == "replace_outdated") {
            // Collect replacements outside mutate first (probing media files before taking mutation snapshot)
            struct ReplacementPlan {
                std::string clip_id;
                std::string shot_id;
                std::string old_take_id;
                std::string new_take_id;
                std::string canon_path;
                MediaAsset probed_asset;
                bool clamped_duration = false;
                double original_duration = 0.0;
                double final_duration = 0.0;
            };
            std::vector<ReplacementPlan> plans;
            int skipped = 0;
            const Project& cur_p = active.project();
            std::error_code ec;

            for (const auto& c : cur_p.clips) {
                if (!c.studio_shot_id.has_value() || c.studio_shot_id->empty()) continue;
                if (c.kind == ClipKind::Audio) continue;
                if (!filter_set.empty() && !filter_set.count(*c.studio_shot_id)) continue;

                auto sit = shot_by_id.find(*c.studio_shot_id);
                if (sit == shot_by_id.end()) { ++skipped; continue; }
                const auto* tk = resolve_shot_take(*sit->second);
                if (!tk || tk->output_path.empty()) { ++skipped; continue; }
                if (c.studio_take_id.has_value() && *c.studio_take_id == tk->id) { ++skipped; continue; }
                if (!fs::exists(utf8_to_path(tk->output_path), ec)) { ++skipped; continue; }

                const std::string cpath = canonical_generic_path_str(tk->output_path);
                const auto pr = probe_media_file(cpath);
                MediaAsset ma;
                if (pr.ok) {
                    ma = pr.asset;
                } else {
                    ma.id = generate_uuid();
                    ma.name = path_to_utf8(utf8_to_path(cpath).filename());
                    ma.path = cpath;
                    ma.kind = MediaKind::Video;
                    ma.duration = tk->duration_sec > 0.05 ? tk->duration_sec
                        : (static_cast<double>(std::max(1, sit->second->frames)) / std::max(1.0, sit->second->fps));
                    ma.width = sit->second->width > 0 ? sit->second->width : 1920;
                    ma.height = sit->second->height > 0 ? sit->second->height : 1080;
                    ma.fps = sit->second->fps > 0.0 ? sit->second->fps : 24.0;
                    ma.has_audio = tk->has_audio;
                }
                plans.push_back({c.id, *c.studio_shot_id, c.studio_take_id.value_or(""), tk->id, cpath, std::move(ma), false, c.duration, c.duration});
            }

            if (!plans.empty()) {
                const bool changed = active.mutate([&](Project& q) {
                    if (!studio_path.empty()) q.studio_project_path = studio_path;
                    for (auto& pl : plans) {
                        std::string aid;
                        for (const auto& existing : q.assets) {
                            if (canonical_generic_path_str(existing.path) == pl.canon_path) {
                                aid = existing.id;
                                break;
                            }
                        }
                        if (aid.empty()) {
                            aid = pl.probed_asset.id.empty() ? generate_uuid() : pl.probed_asset.id;
                            pl.probed_asset.id = aid;
                            pl.probed_asset.path = pl.canon_path;
                            q.assets.push_back(pl.probed_asset);
                        }

                        Clip* vc = q.find_clip_mut(pl.clip_id);
                        if (!vc) continue;
                        vc->asset_id = aid;
                        vc->studio_take_id = pl.new_take_id;

                        // Clamp duration / source_start safely if new take is shorter while preserving effects/keyframes/start
                        const double new_media_dur = pl.probed_asset.duration;
                        if (vc->kind != ClipKind::Image && new_media_dur > 0.05) {
                            const double eff_spd = std::max(0.05, std::abs(vc->speed));
                            if (vc->source_start >= new_media_dur - 0.04) {
                                vc->source_start = 0.0;
                            }
                            const double max_tl_dur = std::max(0.04, (new_media_dur - vc->source_start) / eff_spd);
                            if (vc->duration > max_tl_dur + 1e-6) {
                                vc->duration = max_tl_dur;
                                pl.clamped_duration = true;
                            }
                        }
                        pl.final_duration = vc->duration;

                        // Update linked audio clip in tandem
                        if (vc->link_id.has_value()) {
                            for (auto& oc : q.clips) {
                                if (oc.id != vc->id && oc.link_id == vc->link_id) {
                                    oc.asset_id = aid;
                                    oc.studio_take_id = pl.new_take_id;
                                    oc.source_start = vc->source_start;
                                    oc.duration = vc->duration;
                                }
                            }
                        }
                    }
                });
                if (changed && !draft) meta.live_project_mutated = true;
            }

            nlohmann::json rep_arr = nlohmann::json::array();
            for (const auto& pl : plans) {
                rep_arr.push_back({
                    {"clip_id", pl.clip_id},
                    {"shot_id", pl.shot_id},
                    {"old_take_id", pl.old_take_id},
                    {"new_take_id", pl.new_take_id},
                    {"clamped_duration", pl.clamped_duration},
                    {"original_duration", round3(pl.original_duration)},
                    {"final_duration", round3(pl.final_duration)}
                });
            }
            return json_content({
                {"ok", true},
                {"action", "replace_outdated"},
                {"replaced_count", plans.size()},
                {"skipped_count", skipped},
                {"replaced", std::move(rep_arr)}
            });
        }

        // action == "append" or "insert"
        std::vector<const directstudio::StudioShot*> ordered_shots;
        if (!filter_ids.empty()) {
            for (const auto& sid : filter_ids) {
                auto it = shot_by_id.find(sid);
                if (it == shot_by_id.end()) throw ToolError("Unknown studio shot_id: " + sid);
                ordered_shots.push_back(it->second);
            }
        } else {
            for (const auto& s : sproj.shots) ordered_shots.push_back(&s);
        }

        struct ShotPlacementPlan {
            const directstudio::StudioShot* shot = nullptr;
            const directstudio::ShotTake* take = nullptr;
            std::string canon_path;
            MediaAsset probed_asset;
            double source_start = 0.0;
            double duration = 0.0;
            bool used_clean_stretch = false;
        };
        const bool use_clean_stretch = args.value("use_clean_stretch", args.value("useCleanStretch", false));
        std::vector<ShotPlacementPlan> placements;
        std::error_code ec;
        for (const auto* s : ordered_shots) {
            const auto* tk = resolve_shot_take(*s);
            if (!tk || tk->output_path.empty()) continue;
            if (!fs::exists(utf8_to_path(tk->output_path), ec)) continue;
            const std::string cpath = canonical_generic_path_str(tk->output_path);
            const auto pr = probe_media_file(cpath);
            MediaAsset ma;
            if (pr.ok) {
                ma = pr.asset;
            } else {
                const std::string ext = to_lower(utf8_to_path(cpath).extension().string());
                const bool is_img = (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp" || ext == ".bmp");
                ma.id = generate_uuid();
                ma.name = path_to_utf8(utf8_to_path(cpath).filename());
                ma.path = cpath;
                ma.kind = is_img ? MediaKind::Image : MediaKind::Video;
                ma.duration = tk->duration_sec > 0.05 ? tk->duration_sec
                    : (static_cast<double>(std::max(1, s->frames)) / std::max(1.0, s->fps));
                ma.width = s->width > 0 ? s->width : 1920;
                ma.height = s->height > 0 ? s->height : 1080;
                ma.fps = s->fps > 0.0 ? s->fps : 24.0;
                ma.has_audio = !is_img && tk->has_audio;
            }
            double src_start = 0.0;
            double dur = (ma.kind == MediaKind::Image)
                ? (tk->duration_sec > 0.05 ? tk->duration_sec : (static_cast<double>(std::max(1, s->frames)) / std::max(1.0, s->fps)))
                : (ma.duration > 0.05 ? ma.duration : (tk->duration_sec > 0.05 ? tk->duration_sec : 3.0));
            bool used_cs = false;
            if (use_clean_stretch && ma.kind != MediaKind::Image) {
                const nlohmann::json cs = extract_clean_stretch_json(tk);
                if (cs.is_object()) {
                    const double cs_in = cs.value("inSec", 0.0);
                    const double cs_dur = cs.value("durationSec", 0.0);
                    const double max_dur = ma.duration > 0.05 ? ma.duration : (tk->duration_sec > 0.05 ? tk->duration_sec : cs_in + cs_dur);
                    if (cs_in < max_dur - 0.1 && cs_dur >= 0.5) {
                        src_start = cs_in;
                        dur = std::min(cs_dur, std::max(0.5, max_dur - cs_in));
                        used_cs = true;
                    }
                }
            }
            dur = std::max(0.1, dur);
            placements.push_back({s, tk, cpath, std::move(ma), src_start, dur, used_cs});
        }

        if (placements.empty()) {
            throw ToolError("No storyboard shots with existing rendered takes found to send to timeline.");
        }

        const std::string vtrack_req = to_upper(trim_str(args.value("video_track", "V1")));
        const std::string atrack_req = to_upper(trim_str(args.value("audio_track", "A1")));
        const bool add_markers = args.value("add_markers", true);
        const bool sync_subtitles = args.value("sync_subtitles", false);

        auto parse_track_index = [](const std::string& label, char prefix) -> int {
            if (label.size() >= 2 && label[0] == prefix) {
                try {
                    const int n = std::stoi(label.substr(1));
                    if (n >= 1 && n <= 32) return n - 1;
                } catch (...) {}
            }
            return 0;
        };
        const int v_idx = parse_track_index(vtrack_req, 'V');
        const int a_idx = parse_track_index(atrack_req, 'A');

        double batch_start = 0.0;
        double batch_end = 0.0;
        int placed_v = 0;
        int placed_a = 0;
        int markers_added = 0;
        int subs_synced = 0;
        std::vector<std::string> created_clip_ids;
        const std::string effective_studio_path = !studio_path.empty()
            ? studio_path
            : (!sproj.id.empty() ? ("studio://" + sproj.id) : "");

        const bool changed = active.mutate([&](Project& q) {
            while (static_cast<int>(q.video_tracks.size()) <= v_idx) {
                Track nt;
                nt.id = generate_uuid();
                nt.kind = TrackKind::Video;
                q.video_tracks.push_back(std::move(nt));
            }
            while (static_cast<int>(q.audio_tracks.size()) <= a_idx) {
                Track nt;
                nt.id = generate_uuid();
                nt.kind = TrackKind::Audio;
                q.audio_tracks.push_back(std::move(nt));
            }
            const std::string vid_track_id = q.video_tracks[static_cast<size_t>(v_idx)].id;
            const std::string aud_track_id = q.audio_tracks[static_cast<size_t>(a_idx)].id;

            double cursor = 0.0;
            if (action == "insert") {
                cursor = std::max(0.0, opt_num(args, "insert_at").value_or(draft ? draft->playhead : playhead_load()));
            } else {
                for (const auto& c : q.clips) {
                    if (c.track_id == vid_track_id) cursor = std::max(cursor, c.end());
                }
            }
            batch_start = cursor;

            if (!effective_studio_path.empty()) {
                q.studio_project_path = effective_studio_path;
            }

            // Adopt first shot dimensions when project is still unlocked & empty
            if (!q.settings_locked && q.clips.empty() && placements[0].probed_asset.width > 0 && placements[0].probed_asset.height > 0) {
                q.width = placements[0].probed_asset.width;
                q.height = placements[0].probed_asset.height;
                if (placements[0].probed_asset.fps > 1.0) q.fps = standard_fps(placements[0].probed_asset.fps);
            }

            for (auto& pl : placements) {
                std::string aid;
                bool has_audio = pl.probed_asset.has_audio;
                MediaKind mkind = pl.probed_asset.kind;
                for (const auto& existing : q.assets) {
                    if (canonical_generic_path_str(existing.path) == pl.canon_path) {
                        aid = existing.id;
                        has_audio = existing.has_audio;
                        mkind = existing.kind;
                        break;
                    }
                }
                if (aid.empty()) {
                    aid = pl.probed_asset.id.empty() ? generate_uuid() : pl.probed_asset.id;
                    pl.probed_asset.id = aid;
                    pl.probed_asset.path = pl.canon_path;
                    q.assets.push_back(pl.probed_asset);
                }

                const std::string link_id = (mkind == MediaKind::Video && has_audio) ? generate_uuid() : "";

                Clip vc;
                vc.id = generate_uuid();
                vc.kind = (mkind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
                vc.track_id = vid_track_id;
                vc.start = cursor;
                vc.duration = pl.duration;
                vc.source_start = pl.source_start;
                vc.asset_id = aid;
                if (!link_id.empty()) vc.link_id = link_id;
                vc.studio_shot_id = pl.shot->id;
                vc.studio_take_id = pl.take->id;
                created_clip_ids.push_back(vc.id);
                q.clips.push_back(std::move(vc));
                ++placed_v;

                if (!link_id.empty()) {
                    Clip ac;
                    ac.id = generate_uuid();
                    ac.kind = ClipKind::Audio;
                    ac.track_id = aud_track_id;
                    ac.start = cursor;
                    ac.duration = pl.duration;
                    ac.source_start = pl.source_start;
                    ac.asset_id = aid;
                    ac.link_id = link_id;
                    ac.studio_shot_id = pl.shot->id;
                    ac.studio_take_id = pl.take->id;
                    created_clip_ids.push_back(ac.id);
                    q.clips.push_back(std::move(ac));
                    ++placed_a;
                }

                if (add_markers) {
                    if (!q.markers.has_value()) q.markers = std::vector<Marker>{};
                    Marker m;
                    m.id = generate_uuid();
                    m.time = cursor;
                    m.name = (pl.shot->code.empty() ? "" : (pl.shot->code + " ")) + pl.shot->title;
                    m.tint = "blue";
                    q.markers->push_back(std::move(m));
                    ++markers_added;
                }

                if (sync_subtitles) {
                    std::string line_txt = trim_str(pl.shot->dialogue);
                    if (line_txt.empty()) {
                        for (const auto& cue : sproj.subtitles) {
                            if (cue.shot_id == pl.shot->id && !trim_str(cue.text).empty()) {
                                line_txt = trim_str(cue.text);
                                break;
                            }
                        }
                    }
                    if (!line_txt.empty()) {
                        if (!q.captions.has_value()) q.captions = CaptionTrack{};
                        q.captions->hidden = false;
                        q.captions->overrides.push_back({cursor, line_txt});
                        ++subs_synced;
                    }
                }

                cursor += pl.duration;
            }
            if (subs_synced > 0 && q.captions.has_value()) {
                std::sort(q.captions->overrides.begin(), q.captions->overrides.end(),
                          [](const CaptionOverride& a, const CaptionOverride& b) { return a.time < b.time; });
            }
            batch_end = cursor;
        });
        if (changed && !draft) meta.live_project_mutated = true;

        nlohmann::json clips_out = nlohmann::json::array();
        const Project& after_p = active.project();
        for (const auto& cid : created_clip_ids) {
            if (const auto* c = after_p.find_clip(cid)) {
                clips_out.push_back(clip_to_mcp_json_locked(*c, after_p));
            }
        }
        return json_content({
            {"ok", true},
            {"action", action},
            {"placed_shots", placements.size()},
            {"placed_video_clips", placed_v},
            {"placed_audio_clips", placed_a},
            {"markers_added", markers_added},
            {"subtitles_synced", subs_synced},
            {"start_sec", round3(batch_start)},
            {"end_sec", round3(batch_end)},
            {"studio_project_path", after_p.studio_project_path.value_or("")},
            {"clips", std::move(clips_out)}
        });
    }

    // ---- #136 manage_providers Spend Desk headless fallback ----
    if (name == "manage_providers") {
        const std::string action = to_lower(trim_str(args.value("action", "list")));
        if (action == "get_budget" || action == "set_budget" || action == "estimate_cost" ||
            action == "approve_spend" || action == "reject_spend") {
            const fs::path sp_path = resolve_engines_json_path_bridge("DIRECTCUT_SPENDING_CONFIG_PATH", "spending.json");
            nlohmann::json store = load_spend_store_bridge(sp_path);
            if (action == "get_budget") {
                return json_content({
                    {"ok", true},
                    {"action", action},
                    {"mode", "headless"},
                    {"policy", store["policy"]},
                    {"dayKey", store.value("dayKey", today_ymd_local_bridge())},
                    {"spentTodayUsd", store.value("spentTodayUsd", 0.0)},
                    {"pending", store["pending"]},
                    {"ledger", store["ledger"]},
                    {"storagePath", path_to_generic_utf8(sp_path)}
                });
            }
            if (action == "set_budget") {
                if (args.contains("policy") && args["policy"].is_object()) {
                    for (auto it = args["policy"].begin(); it != args["policy"].end(); ++it) {
                        store["policy"][it.key()] = it.value();
                    }
                    if (args["policy"].contains("dailyLimitUsd") && !args["policy"].contains("dailyBudgetUsd")) {
                        store["policy"]["dailyBudgetUsd"] = args["policy"]["dailyLimitUsd"];
                    } else if (args["policy"].contains("dailyBudgetUsd") && !args["policy"].contains("dailyLimitUsd")) {
                        store["policy"]["dailyLimitUsd"] = args["policy"]["dailyBudgetUsd"];
                    }
                    if (args["policy"].contains("perCallConfirmUsd") && !args["policy"].contains("perStepLimitUsd")) {
                        store["policy"]["perStepLimitUsd"] = args["policy"]["perCallConfirmUsd"];
                    } else if (args["policy"].contains("perStepLimitUsd") && !args["policy"].contains("perCallConfirmUsd")) {
                        store["policy"]["perCallConfirmUsd"] = args["policy"]["perStepLimitUsd"];
                    }
                }
                write_json_file_atomic(sp_path, store);
                return json_content({
                    {"ok", true},
                    {"action", action},
                    {"mode", "headless"},
                    {"policy", store["policy"]},
                    {"storagePath", path_to_generic_utf8(sp_path)}
                });
            }
            if (action == "estimate_cost") {
                const double est = estimate_spend_usd_bridge(args);
                const std::string pv = trim_str(args.value("provider_id", args.value("providerId", "")));
                const bool is_local = pv.empty() || to_lower(pv) == "local" || to_lower(pv) == "tela" || to_lower(pv) == "ollama_local";
                return json_content({
                    {"ok", true},
                    {"action", action},
                    {"mode", "headless"},
                    {"providerId", pv},
                    {"estimatedUsd", is_local ? 0.0 : est},
                    {"exempt", is_local},
                    {"currency", "USD"}
                });
            }
            if (action == "approve_spend" || action == "reject_spend") {
                const std::string aid = trim_str(args.value("approval_id", args.value("approvalId", "")));
                if (aid.empty()) throw ToolError(action + " requires approval_id.");
                const std::string note = trim_str(args.value("note", ""));
                bool found = false;
                std::string token;
                for (auto& pitem : store["pending"]) {
                    if (pitem.is_object() && pitem.value("approvalId", "") == aid) {
                        found = true;
                        pitem["status"] = (action == "approve_spend") ? "approved" : "rejected";
                        pitem["note"] = note;
                        if (action == "approve_spend") {
                            token = "tok_" + generate_uuid().substr(0, 16);
                            pitem["approvalToken"] = token;
                        }
                        break;
                    }
                }
                if (!found) throw ToolError("Unknown spend approval_id: " + aid);
                write_json_file_atomic(sp_path, store);
                return json_content({
                    {"ok", true},
                    {"action", action},
                    {"mode", "headless"},
                    {"approvalId", aid},
                    {"approvalToken", token},
                    {"status", (action == "approve_spend") ? "approved" : "rejected"}
                });
            }
        }
    }

    // ---- NEW #140: timeline_generative_edit (In-Place Bridge / Extend / Dub-Retake / Apply Take) ----
    if (name == "timeline_generative_edit") {
        const std::string action = to_lower(trim_str(args.value("action", "list_ops")));
        if (action != "bridge_gap" && action != "extend_clip" && action != "dub_or_retake" &&
            action != "apply_take" && action != "list_ops") {
            throw ToolError("action must be bridge_gap, extend_clip, dub_or_retake, apply_take or list_ops.");
        }
        auto& sm = ensure_studio_mcp_locked();

        auto parse_ds_obj = [](const nlohmann::json& ds_res) -> nlohmann::json {
            if (ds_res.value("isError", false)) return nlohmann::json::object();
            if (ds_res.contains("content") && ds_res["content"].is_array() && !ds_res["content"].empty()) {
                try {
                    return nlohmann::json::parse(ds_res["content"][0].value("text", "{}"));
                } catch (...) {}
            }
            return nlohmann::json::object();
        };

        auto render_and_import_png = [&](double time_sec, const std::string& label) -> std::pair<std::string, std::string> {
            const Project& cur = active.project();
            const double aspect = static_cast<double>(std::max(1, cur.width)) / static_cast<double>(std::max(1, cur.height));
            uint32_t out_w = 640;
            uint32_t out_h = 360;
            if (aspect >= 1.0) {
                out_w = 640;
                out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 / aspect)) / 2) * 2);
            } else {
                out_h = 640;
                out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(640.0 * aspect)) / 2) * 2);
            }
            std::vector<uint8_t> rgba;
            try {
                rgba = render_project_frame(cur, std::max(0.0, time_sec), out_w, out_h, decoders_, gpu_);
            } catch (...) {}
            if (rgba.size() != static_cast<size_t>(out_w) * out_h * 4) {
                rgba.assign(static_cast<size_t>(out_w) * out_h * 4, 24);
                for (size_t i = 3; i < rgba.size(); i += 4) rgba[i] = 255;
            }
            const auto png = encode_rgba_to_png(rgba.data(), out_w, out_h);
            const std::string png_path = resolve_studio_gen_png_path(sm, label);
            if (!write_binary_file_bridge(png_path, png)) {
                return {"", ""};
            }
            const nlohmann::json imp = parse_ds_obj(sm.call_tool("import_asset", {
                {"kind", "scene"},
                {"name", label},
                {"filePath", png_path}
            }));
            std::string aid;
            if (imp.contains("asset") && imp["asset"].is_object()) aid = imp["asset"].value("id", "");
            if (aid.empty()) aid = imp.value("assetId", imp.value("id", ""));
            return {aid, png_path};
        };

        auto copy_lineage_into_shot_args = [&](const Clip* src_clip, nlohmann::json& shot_args,
                                               std::string& lineage_shot_id, std::string& lineage_shot_code,
                                               nlohmann::json& lineage_labels) {
            lineage_labels = nlohmann::json::array();
            if (!src_clip || !src_clip->studio_shot_id.has_value() || src_clip->studio_shot_id->empty()) return;
            const auto sproj = sm.snapshot_project();
            const auto* src_shot = sproj.find_shot(*src_clip->studio_shot_id);
            if (!src_shot) return;
            lineage_shot_id = src_shot->id;
            lineage_shot_code = src_shot->code;
            if (!src_shot->video_aspect_ratio.empty()) shot_args["aspectRatio"] = src_shot->video_aspect_ratio;
            if (!src_shot->video_resolution.empty()) shot_args["resolution"] = src_shot->video_resolution;
            if (!src_shot->scene_tag.empty()) {
                shot_args["sceneTag"] = src_shot->scene_tag;
                lineage_labels.push_back(src_shot->scene_tag);
            }
            if (!src_shot->video_engine.empty() && src_shot->video_engine != "auto") shot_args["videoEngine"] = src_shot->video_engine;
            if (!src_shot->lora_path.empty()) {
                lineage_labels.push_back("LoRA");
            }
            if (!src_shot->refs.empty()) {
                lineage_labels.push_back("refs:" + std::to_string(src_shot->refs.size()));
            }
        };

        auto apply_lineage_patch = [&](const std::string& new_shot_id, const std::string& lineage_shot_id,
                                       const nlohmann::json& op_meta, const std::string& first_aid, const std::string& last_aid) {
            nlohmann::json patch = {{"extraFields", {{"timelineGenOp", op_meta}}}};
            if (!lineage_shot_id.empty()) {
                const auto sproj = sm.snapshot_project();
                if (const auto* src = sproj.find_shot(lineage_shot_id)) {
                    if (!src->lora_path.empty()) {
                        patch["loraPath"] = src->lora_path;
                        patch["loraStrength"] = src->lora_strength;
                    }
                    if (!src->scene_tag.empty()) patch["sceneTag"] = src->scene_tag;
                    if (!src->refs.empty()) {
                        nlohmann::json refs_arr = nlohmann::json::array();
                        for (const auto& rb : src->refs) {
                            refs_arr.push_back({
                                {"assetId", rb.asset_id},
                                {"role", rb.role},
                                {"sizeMode", rb.size_mode},
                                {"strength", rb.strength}
                            });
                        }
                        nlohmann::json bind_args = {{"shotId", new_shot_id}, {"refs", refs_arr}};
                        if (!first_aid.empty()) bind_args["firstFrameAssetId"] = first_aid;
                        if (!last_aid.empty()) bind_args["lastFrameAssetId"] = last_aid;
                        (void)sm.call_tool("bind_shot_refs", bind_args);
                    }
                }
            }
            if (!first_aid.empty() || !last_aid.empty()) {
                nlohmann::json bind_args = {{"shotId", new_shot_id}};
                if (!first_aid.empty()) bind_args["firstFrameAssetId"] = first_aid;
                if (!last_aid.empty()) bind_args["lastFrameAssetId"] = last_aid;
                (void)sm.call_tool("bind_shot_refs", bind_args);
            }
            (void)sm.call_tool("update_shot", {{"shotId", new_shot_id}, {"patch", patch}});
        };

        if (action == "list_ops") {
            const auto sproj = sm.snapshot_project();
            nlohmann::json ops = nlohmann::json::array();
            for (const auto& s : sproj.shots) {
                if (!s.extra_fields.is_object() || !s.extra_fields.contains("timelineGenOp")) continue;
                const auto& meta_op = s.extra_fields.at("timelineGenOp");
                if (!meta_op.is_object()) continue;
                nlohmann::json takes_arr = nlohmann::json::array();
                for (const auto& tk : s.takes) {
                    takes_arr.push_back({
                        {"id", tk.id},
                        {"tier", directstudio::to_string(tk.tier)},
                        {"outputPath", tk.output_path},
                        {"durationSec", tk.duration_sec}
                    });
                }
                ops.push_back({
                    {"opId", meta_op.value("opId", "")},
                    {"shotId", s.id},
                    {"shotCode", s.code},
                    {"action", meta_op.value("action", "")},
                    {"applied", meta_op.value("applied", false)},
                    {"appliedTakeId", meta_op.value("appliedTakeId", "")},
                    {"appliedClipId", meta_op.value("appliedClipId", "")},
                    {"activeTakeId", s.active_take_id.value_or("")},
                    {"takes", std::move(takes_arr)},
                    {"timelineGenOp", meta_op}
                });
            }
            return json_content({{"ok", true}, {"action", "list_ops"}, {"count", ops.size()}, {"ops", std::move(ops)}});
        }

        if (action == "bridge_gap" || action == "extend_clip" || action == "dub_or_retake") {
            const Project& cur = active.project();
            const bool dry_run = args.value("dry_run", args.value("dryRun", false));
            const bool plan_only = args.value("plan_only", args.value("planOnly", false));
            const bool ripple = args.value("ripple", true);
            const int candidates = std::clamp(args.value("candidates", 1), 1, 8);
            const std::string op_id = "tgo_" + generate_uuid().substr(0, 10);
            const std::string user_prompt = trim_str(args.value("prompt", ""));

            const std::string raw_track = trim_str(args.value("track", "V1"));
            const int v_idx = parse_video_track_idx_bridge(raw_track);
            std::string target_track_id;
            std::string track_label = "V" + std::to_string(v_idx + 1);
            if (!cur.video_tracks.empty()) {
                bool matched_id = false;
                for (size_t i = 0; i < cur.video_tracks.size(); ++i) {
                    if (cur.video_tracks[i].id == raw_track) {
                        target_track_id = cur.video_tracks[i].id;
                        track_label = "V" + std::to_string(i + 1);
                        matched_id = true;
                        break;
                    }
                }
                if (!matched_id) {
                    const size_t safe_idx = std::min(static_cast<size_t>(v_idx), cur.video_tracks.size() - 1);
                    target_track_id = cur.video_tracks[safe_idx].id;
                    track_label = "V" + std::to_string(safe_idx + 1);
                }
            }

            std::string mode_str = "fl2va";
            double dur_sec = 3.0;
            double insert_at = 0.0;
            double range_start = 0.0;
            double range_end = 0.0;
            std::string retake_mode = to_lower(trim_str(args.value("retake_mode", args.value("retakeMode", "retake_both"))));
            const std::string dialogue = trim_str(args.value("dialogue", ""));
            const std::string speaker = trim_str(args.value("speaker", ""));
            const Clip* lineage_clip = nullptr;
            std::string left_id;
            std::string right_id;
            std::string clip_id;
            std::string first_aid, first_png;
            std::string last_aid, last_png;

            if (action == "bridge_gap") {
                mode_str = "fl2va";
                const std::string req_left = trim_str(args.value("left_clip_id", args.value("leftClipId", "")));
                const std::string req_right = trim_str(args.value("right_clip_id", args.value("rightClipId", "")));
                const Clip* left_c = !req_left.empty() ? cur.find_clip(req_left) : nullptr;
                const Clip* right_c = !req_right.empty() ? cur.find_clip(req_right) : nullptr;
                if (left_c && !left_c->track_id.empty()) target_track_id = left_c->track_id;
                else if (right_c && !right_c->track_id.empty()) target_track_id = right_c->track_id;

                if (!left_c || !right_c) {
                    const double gap_t = opt_num(args, "gap_time").value_or(opt_num(args, "gapTime").value_or(playhead_load()));
                    std::vector<const Clip*> track_clips;
                    for (const auto& c : cur.clips) {
                        if (c.kind != ClipKind::Audio && c.track_id == target_track_id) track_clips.push_back(&c);
                    }
                    std::sort(track_clips.begin(), track_clips.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
                    for (const auto* c : track_clips) {
                        if (c->end() <= gap_t + 0.05) left_c = c;
                        if (!right_c && c->start >= gap_t - 0.05) right_c = c;
                    }
                }
                if (left_c) left_id = left_c->id;
                if (right_c) right_id = right_c->id;
                lineage_clip = left_c ? left_c : right_c;
                const double left_end = left_c ? left_c->end() : 0.0;
                const double right_start = right_c ? right_c->start : (left_end + 3.0);
                const double gap_dur = std::max(0.0, right_start - left_end);
                const double req_dur = opt_num(args, "duration_sec").value_or(opt_num(args, "durationSec").value_or(gap_dur >= 2.0 ? gap_dur : 3.0));
                dur_sec = std::clamp(req_dur, 2.0, 15.0);
                insert_at = left_end;
                auto f1 = render_and_import_png(std::max(0.0, left_end - 0.04), "bridge_first");
                auto f2 = render_and_import_png(std::max(0.0, right_start), "bridge_last");
                first_aid = f1.first; first_png = f1.second;
                last_aid = f2.first; last_png = f2.second;
            } else if (action == "extend_clip") {
                mode_str = "i2va";
                clip_id = trim_str(args.value("clip_id", args.value("clipId", "")));
                const Clip* c = !clip_id.empty() ? cur.find_clip(clip_id) : nullptr;
                if (!c) throw ToolError("extend_clip requires a valid clip_id.");
                target_track_id = c->track_id;
                lineage_clip = c;
                dur_sec = std::clamp(opt_num(args, "extend_sec").value_or(opt_num(args, "extendSec").value_or(
                    opt_num(args, "duration_sec").value_or(5.0))), 1.0, 15.0);
                insert_at = c->end();
                auto f1 = render_and_import_png(std::max(0.0, c->end() - 0.04), "extend_tail");
                first_aid = f1.first; first_png = f1.second;
            } else {
                mode_str = (retake_mode == "dub_lipsync") ? "ref2va" : "i2va";
                clip_id = trim_str(args.value("clip_id", args.value("clipId", "")));
                const Clip* c = !clip_id.empty() ? cur.find_clip(clip_id) : nullptr;
                if (c) {
                    target_track_id = c->track_id;
                    lineage_clip = c;
                    range_start = opt_num(args, "range_start").value_or(opt_num(args, "rangeStart").value_or(c->start));
                    range_end = opt_num(args, "range_end").value_or(opt_num(args, "rangeEnd").value_or(c->end()));
                } else {
                    range_start = std::max(0.0, opt_num(args, "range_start").value_or(opt_num(args, "rangeStart").value_or(0.0)));
                    range_end = std::max(range_start + 1.0, opt_num(args, "range_end").value_or(opt_num(args, "rangeEnd").value_or(range_start + 3.0)));
                }
                if (range_end <= range_start) range_end = range_start + 2.0;
                dur_sec = std::clamp(range_end - range_start, 1.0, 15.0);
                insert_at = range_start;
                auto f1 = render_and_import_png(range_start, "retake_start");
                first_aid = f1.first; first_png = f1.second;
            }

            nlohmann::json shot_args = {
                {"title", "GenEdit " + action},
                {"mode", mode_str},
                {"durationSec", dur_sec},
                {"prompt", user_prompt.empty() ? ("Smooth cinematic transition for " + action) : user_prompt}
            };
            if (!dialogue.empty()) shot_args["dialogue"] = dialogue;
            if (!speaker.empty()) shot_args["speaker"] = speaker;

            std::string lineage_shot_id, lineage_shot_code;
            nlohmann::json lineage_labels;
            copy_lineage_into_shot_args(lineage_clip, shot_args, lineage_shot_id, lineage_shot_code, lineage_labels);

            const nlohmann::json add_res = parse_ds_obj(sm.call_tool("add_shot", shot_args));
            std::string new_shot_id;
            std::string new_shot_code;
            if (add_res.contains("shot") && add_res["shot"].is_object()) {
                new_shot_id = add_res["shot"].value("id", "");
                new_shot_code = add_res["shot"].value("code", "");
            }
            if (new_shot_id.empty()) new_shot_id = add_res.value("shotId", add_res.value("id", ""));

            nlohmann::json op_meta = {
                {"opId", op_id},
                {"action", action},
                {"track", track_label},
                {"trackId", target_track_id},
                {"leftClipId", left_id},
                {"rightClipId", right_id},
                {"clipId", clip_id},
                {"insertAt", round3(insert_at)},
                {"rangeStart", round3(range_start)},
                {"rangeEnd", round3(range_end)},
                {"durationSec", round3(dur_sec)},
                {"retakeMode", retake_mode},
                {"ripple", ripple},
                {"candidates", candidates},
                {"firstFrameAssetId", first_aid},
                {"lastFrameAssetId", last_aid},
                {"firstFramePath", first_png},
                {"lastFramePath", last_png},
                {"lineageShotId", lineage_shot_id},
                {"lineageShotCode", lineage_shot_code},
                {"lineageLabels", lineage_labels},
                {"applied", false}
            };
            if (!new_shot_id.empty()) {
                apply_lineage_patch(new_shot_id, lineage_shot_id, op_meta, first_aid, last_aid);
            }

            const auto eta = estimate_eta_headless_bridge({
                {"mode", mode_str},
                {"kind", "video"},
                {"frames", static_cast<int>(std::lround(dur_sec * 24.0))},
                {"takes", candidates},
                {"steps", 4}
            });
            const bool local_tela_ok = is_tela_configured_for_bridge(sm.configured_tela_exe());
            const bool is_planned = dry_run || plan_only || !local_tela_ok;
            return json_content({
                {"ok", true},
                {"action", action},
                {"status", (dry_run || plan_only) ? "planned" : (local_tela_ok ? "ready" : "planned_engine_not_configured")},
                {"opId", op_id},
                {"shotId", new_shot_id},
                {"shotCode", new_shot_code},
                {"mode", mode_str},
                {"durationSec", round3(dur_sec)},
                {"insertAt", round3(insert_at)},
                {"ripple", ripple},
                {"candidates", candidates},
                {"lineageShotId", lineage_shot_id},
                {"lineageShotCode", lineage_shot_code},
                {"lineageLabels", lineage_labels},
                {"firstFrameAssetId", first_aid},
                {"lastFrameAssetId", last_aid},
                {"eta", eta},
                {"dryRun", is_planned},
                {"timelineGenOp", op_meta}
            });
        }

        // apply_take
        const std::string req_shot_id = trim_str(args.value("shot_id", args.value("shotId", "")));
        const std::string req_op_id = trim_str(args.value("op_id", args.value("opId", "")));
        const std::string req_take_id = trim_str(args.value("take_id", args.value("takeId", "")));
        const std::string req_media_path = trim_str(args.value("media_path", args.value("mediaPath", "")));

        const auto sproj_before = sm.snapshot_project();
        const directstudio::StudioShot* target_shot = nullptr;
        for (const auto& s : sproj_before.shots) {
            if (!req_shot_id.empty() && s.id == req_shot_id) { target_shot = &s; break; }
            if (!req_op_id.empty() && s.extra_fields.is_object() && s.extra_fields.contains("timelineGenOp")) {
                if (s.extra_fields["timelineGenOp"].value("opId", "") == req_op_id) { target_shot = &s; break; }
            }
        }
        if (!target_shot) throw ToolError("apply_take could not locate matching timelineGenOp shot (provide shot_id or op_id).");
        const std::string shot_id = target_shot->id;
        nlohmann::json op_meta = (target_shot->extra_fields.is_object() && target_shot->extra_fields.contains("timelineGenOp"))
            ? target_shot->extra_fields["timelineGenOp"] : nlohmann::json::object();

        std::string take_id = req_take_id;
        std::string media_path;
        std::error_code ec;
        if (!req_media_path.empty() && fs::exists(utf8_to_path(req_media_path), ec)) {
            const std::string cpath = canonical_generic_path_str(req_media_path);
            const auto add_tk = parse_ds_obj(sm.call_tool("manage_takes", {
                {"shotId", shot_id},
                {"action", "add"},
                {"take", {
                    {"tier", "draft"},
                    {"outputPath", cpath},
                    {"durationSec", op_meta.value("durationSec", 3.0)}
                }}
            }));
            if (add_tk.contains("take") && add_tk["take"].is_object()) {
                take_id = add_tk["take"].value("id", "");
            } else {
                take_id = add_tk.value("takeId", "");
            }
            if (!take_id.empty()) {
                (void)sm.call_tool("manage_takes", {{"shotId", shot_id}, {"action", "set_active"}, {"takeId", take_id}});
            }
            media_path = cpath;
        } else {
            const directstudio::ShotTake* tk = !take_id.empty() ? target_shot->find_take(take_id) : resolve_shot_take(*target_shot);
            if (!tk || tk->output_path.empty()) throw ToolError("apply_take found no take with output media (pass media_path or render first).");
            take_id = tk->id;
            media_path = canonical_generic_path_str(tk->output_path);
        }

        const auto pr = probe_media_file(media_path);
        MediaAsset ma;
        if (pr.ok) {
            ma = pr.asset;
        } else {
            ma.id = generate_uuid();
            ma.name = path_to_utf8(utf8_to_path(media_path).filename());
            ma.path = media_path;
            ma.kind = MediaKind::Video;
            ma.duration = op_meta.value("durationSec", 3.0);
            ma.width = target_shot->width > 0 ? target_shot->width : 1280;
            ma.height = target_shot->height > 0 ? target_shot->height : 720;
            ma.fps = target_shot->fps > 0.0 ? target_shot->fps : 24.0;
        }
        const double clip_dur = std::max(0.2, op_meta.value("durationSec", ma.duration > 0.1 ? ma.duration : 3.0));
        const double insert_at = std::max(0.0, op_meta.value("insertAt", 0.0));
        const bool ripple = args.contains("ripple") ? args.value("ripple", true) : op_meta.value("ripple", true);
        const std::string op_action = op_meta.value("action", "bridge_gap");
        std::string applied_clip_id;

        const bool changed = active.mutate([&](Project& q) {
            if (q.video_tracks.empty()) {
                Track vt;
                vt.id = generate_uuid();
                vt.kind = TrackKind::Video;
                q.video_tracks.push_back(std::move(vt));
            }
            std::string tid = op_meta.value("trackId", "");
            bool tid_valid = false;
            for (const auto& t : q.video_tracks) if (t.id == tid) { tid_valid = true; break; }
            if (!tid_valid) tid = q.video_tracks[0].id;

            std::string aid;
            for (const auto& existing : q.assets) {
                if (canonical_generic_path_str(existing.path) == media_path) {
                    aid = existing.id;
                    break;
                }
            }
            if (aid.empty()) {
                aid = ma.id.empty() ? generate_uuid() : ma.id;
                ma.id = aid;
                ma.path = media_path;
                q.assets.push_back(ma);
            }

            if (op_action == "dub_or_retake") {
                const double rs = std::max(0.0, op_meta.value("rangeStart", insert_at));
                const double re = std::max(rs + 0.2, op_meta.value("rangeEnd", rs + clip_dur));
                const std::string src_cid = op_meta.value("clipId", "");
                // Remove or trim overlapping portion on target track
                std::vector<Clip> extras;
                for (auto it = q.clips.begin(); it != q.clips.end();) {
                    const bool match_clip = (!src_cid.empty() && it->id == src_cid) ||
                                            (it->kind != ClipKind::Audio && it->track_id == tid && it->end() > rs + 0.01 && it->start < re - 0.01);
                    if (!match_clip) { ++it; continue; }
                    if (it->start >= rs - 0.01 && it->end() <= re + 0.01) {
                        it = q.clips.erase(it);
                    } else if (it->start < rs && it->end() > re) {
                        Clip right_part = *it;
                        right_part.id = generate_uuid();
                        const double cut_off = re - it->start;
                        right_part.start = re;
                        right_part.duration = it->end() - re;
                        right_part.source_start += cut_off;
                        it->duration = rs - it->start;
                        extras.push_back(std::move(right_part));
                        ++it;
                    } else if (it->start < rs) {
                        it->duration = rs - it->start;
                        ++it;
                    } else {
                        const double cut_off = re - it->start;
                        it->duration = it->end() - re;
                        it->start = re;
                        it->source_start += cut_off;
                        ++it;
                    }
                }
                for (auto& ex : extras) q.clips.push_back(std::move(ex));
                Clip nc;
                nc.id = generate_uuid();
                nc.kind = ClipKind::Video;
                nc.track_id = tid;
                nc.start = rs;
                nc.duration = re - rs;
                nc.source_start = 0.0;
                nc.asset_id = aid;
                nc.studio_shot_id = shot_id;
                nc.studio_take_id = take_id;
                applied_clip_id = nc.id;
                q.clips.push_back(std::move(nc));
            } else {
                if (ripple) {
                    for (auto& c : q.clips) {
                        if (c.start >= insert_at - 0.01) {
                            c.start += clip_dur;
                        }
                    }
                }
                Clip nc;
                nc.id = generate_uuid();
                nc.kind = ClipKind::Video;
                nc.track_id = tid;
                nc.start = insert_at;
                nc.duration = clip_dur;
                nc.source_start = 0.0;
                nc.asset_id = aid;
                nc.studio_shot_id = shot_id;
                nc.studio_take_id = take_id;
                applied_clip_id = nc.id;
                q.clips.push_back(std::move(nc));
            }
        });
        if (changed && !draft) meta.live_project_mutated = true;

        op_meta["applied"] = true;
        op_meta["appliedTakeId"] = take_id;
        op_meta["appliedClipId"] = applied_clip_id;
        (void)sm.call_tool("update_shot", {{"shotId", shot_id}, {"patch", {{"extraFields", {{"timelineGenOp", op_meta}}}}}});

        return json_content({
            {"ok", true},
            {"action", "apply_take"},
            {"opId", op_meta.value("opId", "")},
            {"shotId", shot_id},
            {"takeId", take_id},
            {"clipId", applied_clip_id},
            {"insertAt", round3(insert_at)},
            {"durationSec", round3(clip_dur)},
            {"ripple", ripple},
            {"mediaPath", media_path}
        });
    }

    // ---- NEW #141: build_website_sizzle (Real-Claim Website / Product Sizzle Reel) ----
    if (name == "build_website_sizzle") {
        const std::string action = to_lower(trim_str(args.value("action", "analyze_and_plan")));
        if (action != "analyze_and_plan" && action != "assemble_cut" && action != "one_click") {
            throw ToolError("action must be analyze_and_plan, assemble_cut or one_click.");
        }

        const std::string raw_url = trim_str(args.value("url", ""));
        const std::string raw_html = args.value("html", "");
        const std::string raw_html_path = trim_str(args.value("html_path", args.value("htmlPath", "")));
        const bool allow_loopback_arg = args.value("allow_loopback", args.value("allowLoopback", false));
        const bool env_allow_lb = (trim_str(env_str_bridge("DIRECTCUT_ALLOW_LOOPBACK_SIZZLE")) == "1");
        const bool allow_lb = allow_loopback_arg && env_allow_lb;

        if (!raw_url.empty() && raw_html.empty() && raw_html_path.empty()) {
            // SSRF defense: block private, link-local, loopback (unless explicitly enabled for tests).
            validate_public_url_ssrf_guard(raw_url, allow_lb);
        }

        nlohmann::json src_args = nlohmann::json::object();
        if (!raw_url.empty()) src_args["url"] = raw_url;
        if (!raw_html.empty()) src_args["html"] = raw_html;
        if (!raw_html_path.empty()) {
            const fs::path hp = utf8_to_path(raw_html_path);
            std::error_code ec;
            if (!fs::exists(hp, ec)) throw ToolError("html_path not found: " + raw_html_path);
            std::ifstream ifs(hp, std::ios::binary);
            std::string file_html((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
            if (file_html.size() > 512 * 1024) file_html.resize(512 * 1024);
            src_args["html"] = std::move(file_html);
        }
        if (args.contains("product_name")) src_args["productName"] = args["product_name"];
        else if (args.contains("productName")) src_args["productName"] = args["productName"];
        if (args.contains("tagline")) src_args["tagline"] = args["tagline"];
        if (args.contains("highlights")) src_args["highlights"] = args["highlights"];
        if (args.contains("brand_color")) src_args["brandColor"] = args["brand_color"];
        else if (args.contains("brandColor")) src_args["brandColor"] = args["brandColor"];
        if (args.contains("screenshot_paths")) src_args["screenshotPaths"] = args["screenshot_paths"];
        else if (args.contains("screenshotPaths")) src_args["screenshotPaths"] = args["screenshotPaths"];

        const std::string aspect = trim_str(args.value("aspect_ratio", args.value("aspectRatio", "16:9")));
        const double duration_sec = std::clamp(opt_num(args, "duration_sec").value_or(opt_num(args, "durationSec").value_or(15.0)), 15.0, 60.0);
        src_args["aspectRatio"] = (aspect == "9:16" || aspect == "1:1") ? aspect : "16:9";
        src_args["durationSec"] = duration_sec;

        std::string a_err;
        nlohmann::json analysis = directstudio::analyze_website_sizzle_source(src_args, &a_err);
        if (!a_err.empty() || !analysis.value("ok", false)) {
            throw ToolError(a_err.empty() ? "Failed to analyze website sizzle source." : a_err);
        }

        // Merge request presentation fields so blueprint preserves overrides.
        nlohmann::json bp_in = analysis;
        bp_in["aspectRatio"] = src_args["aspectRatio"];
        bp_in["durationSec"] = duration_sec;
        if (src_args.contains("brandColor")) bp_in["brandColor"] = src_args["brandColor"];
        if (src_args.contains("productName")) bp_in["productName"] = src_args["productName"];
        if (src_args.contains("tagline")) bp_in["tagline"] = src_args["tagline"];
        if (src_args.contains("highlights")) bp_in["highlights"] = src_args["highlights"];

        const bool populate_studio = args.value("populate_studio", args.value("populateStudio", false));
        std::string bp_err;
        nlohmann::json blueprint;
        if (populate_studio) {
            auto& sm = ensure_studio_mcp_locked();
            directstudio::StudioProject sp = sm.snapshot_project();
            blueprint = directstudio::build_sizzle_storyboard_and_timeline_spec(&sp, bp_in, &bp_err);
            if (!bp_err.empty() || !blueprint.value("ok", false)) {
                throw ToolError(bp_err.empty() ? "Failed to build sizzle storyboard." : bp_err);
            }
            for (const auto& shot_j : blueprint.value("shots", nlohmann::json::array())) {
                if (shot_j.is_object()) (void)sm.call_tool("add_shot", shot_j);
            }
        } else {
            blueprint = directstudio::build_sizzle_storyboard_and_timeline_spec(nullptr, bp_in, &bp_err);
            if (!bp_err.empty() || !blueprint.value("ok", false)) {
                throw ToolError(bp_err.empty() ? "Failed to build sizzle blueprint." : bp_err);
            }
        }

        if (action == "analyze_and_plan") {
            return json_content({
                {"ok", true},
                {"action", action},
                {"analysis", analysis},
                {"blueprint", blueprint},
                {"assembled", false}
            });
        }

        // Assemble multi-track timeline cut directly inside `active` (supports live & ?draft=)
        const std::string eff_aspect = src_args["aspectRatio"].get<std::string>();
        int out_w = 1920, out_h = 1080;
        if (eff_aspect == "9:16") { out_w = 1080; out_h = 1920; }
        else if (eff_aspect == "1:1") { out_w = 1080; out_h = 1080; }

        RGBA accent{0.15, 0.39, 0.92, 1.0};
        const std::string hex_c = trim_str(analysis.value("brandColor", src_args.value("brandColor", "#2563EB")));
        try {
            if (auto pc = parse_hex_color(hex_c)) accent = *pc;
        } catch (...) {}

        std::vector<std::string> shots_paths;
        if (args.contains("screenshot_paths") && args["screenshot_paths"].is_array()) {
            for (const auto& sp : args["screenshot_paths"]) if (sp.is_string() && !sp.get<std::string>().empty()) shots_paths.push_back(sp.get<std::string>());
        }
        const std::string bgm_path = trim_str(args.value("bgm_path", args.value("bgmPath", "")));
        const std::string bgm_asset_req = trim_str(args.value("bgm_asset_id", args.value("bgmAssetId", "")));

        nlohmann::json acts = blueprint.value("acts", nlohmann::json::array());
        if (acts.empty() && blueprint.contains("timelineSpec") && blueprint["timelineSpec"].is_object()) {
            acts = blueprint["timelineSpec"].value("segments", nlohmann::json::array());
        }
        if (acts.empty()) {
            acts = nlohmann::json::array({
                {{"title", analysis.value("productName", "Product")}, {"subtitle", analysis.value("tagline", "")}, {"durationSec", duration_sec / 5.0}},
                {{"title", "Key Benefit 1"}, {"subtitle", ""}, {"durationSec", duration_sec / 5.0}},
                {{"title", "Key Benefit 2"}, {"subtitle", ""}, {"durationSec", duration_sec / 5.0}},
                {{"title", "In Action"}, {"subtitle", ""}, {"durationSec", duration_sec / 5.0}},
                {{"title", analysis.value("productName", "Try It Today")}, {"subtitle", raw_url}, {"durationSec", duration_sec / 5.0}}
            });
        }

        int created_video_clips = 0;
        int created_shape_clips = 0;
        int created_title_clips = 0;
        int created_bgm_clips = 0;
        double total_built_dur = 0.0;

        active.mutate([&](Project& q) {
            q.width = out_w;
            q.height = out_h;
            q.fps = 30.0;

            auto ensure_track = [&](TrackKind kind, size_t min_index) -> std::string {
                auto& list = (kind == TrackKind::Audio) ? q.audio_tracks : q.video_tracks;
                while (list.size() <= min_index) {
                    Track nt;
                    nt.id = generate_uuid();
                    nt.kind = kind;
                    list.push_back(nt);
                }
                return list[min_index].id;
            };

            const std::string v1 = ensure_track(TrackKind::Video, 0);
            const std::string v2 = ensure_track(TrackKind::Video, 1);
            const std::string v3 = ensure_track(TrackKind::Video, 2);
            const std::string a1 = ensure_track(TrackKind::Audio, 0);

            std::vector<std::string> imported_img_ids;
            for (const auto& img_p : shots_paths) {
                std::error_code ec;
                if (!fs::exists(utf8_to_path(img_p), ec)) continue;
                MediaAsset ma;
                ma.id = generate_uuid();
                ma.path = img_p;
                ma.name = path_to_utf8(utf8_to_path(img_p).filename());
                ma.kind = MediaKind::Image;
                ma.duration = 5.0;
                ma.width = out_w;
                ma.height = out_h;
                imported_img_ids.push_back(ma.id);
                q.assets.push_back(std::move(ma));
            }

            double cursor = 0.0;
            const size_t n_acts = acts.size();
            for (size_t i = 0; i < n_acts; ++i) {
                const auto& act = acts[i];
                const double act_dur = std::max(1.0, act.value("durationSec", act.value("duration", duration_sec / static_cast<double>(std::max<size_t>(1, n_acts)))));
                const std::string headline = act.value("headline", act.value("title", analysis.value("productName", "Product")));
                const std::string subline = act.value("subheadline", act.value("subtitle", act.value("caption", "")));

                // V1: Background solid or screenshot with Ken Burns motion + transition
                Clip bg;
                bg.id = generate_uuid();
                bg.track_id = v1;
                bg.start = cursor;
                bg.duration = act_dur;
                if (!imported_img_ids.empty()) {
                    bg.kind = ClipKind::Image;
                    bg.asset_id = imported_img_ids[i % imported_img_ids.size()];
                } else {
                    bg.kind = ClipKind::Solid;
                    const double shade = (i % 2 == 0) ? 0.08 : 0.13;
                    bg.color = RGBA{shade + accent.r * 0.08, shade + accent.g * 0.08, shade + accent.b * 0.12, 1.0};
                }
                ClipMotion cm;
                cm.loop = MotionSlot{"ken_burns_in", 0.45, 0.35, 1.0};
                bg.motion = cm;
                if (i > 0) {
                    bg.transition_in = Transition{TransitionKind::Dissolve, std::min(0.45, act_dur * 0.25)};
                }
                q.clips.push_back(std::move(bg));
                ++created_video_clips;

                // V2: Brand accent lower bar Shape
                Clip bar;
                bar.id = generate_uuid();
                bar.track_id = v2;
                bar.kind = ClipKind::Shape;
                bar.start = cursor;
                bar.duration = act_dur;
                ShapeStyle sh;
                sh.kind = "rounded_rect";
                sh.x = 0.5;
                sh.y = (eff_aspect == "9:16") ? 0.72 : 0.80;
                sh.width = (eff_aspect == "9:16") ? 0.78 : 0.56;
                sh.height = 0.012;
                sh.corner_radius = 0.5;
                sh.fill = accent;
                bar.shape = sh;
                q.clips.push_back(std::move(bar));
                ++created_shape_clips;

                // V3: Dynamic Title card
                Clip tt;
                tt.id = generate_uuid();
                tt.track_id = v3;
                tt.kind = ClipKind::Text;
                tt.start = cursor + 0.08;
                tt.duration = std::max(0.6, act_dur - 0.16);
                tt.text.text = headline;
                if (!subline.empty()) tt.text.secondary_text = subline;
                tt.text.size = (eff_aspect == "9:16") ? 76.0 : 92.0;
                tt.text.bold = true;
                tt.text.x = 0.5;
                tt.text.y = 0.48;
                tt.text.color = RGBA::white();
                tt.text.animation = "slide_up";
                tt.text.animation_duration = 0.42;
                tt.text.animation_accent = accent;
                q.clips.push_back(std::move(tt));
                ++created_title_clips;

                cursor += act_dur;
            }
            total_built_dur = cursor;

            // Optional BGM aligned to bars on A1
            std::string bgm_aid;
            double bgm_src_dur = 0.0;
            if (!bgm_asset_req.empty()) {
                if (const auto* ea = q.find_asset(bgm_asset_req)) {
                    bgm_aid = ea->id;
                    bgm_src_dur = std::max(0.5, ea->duration);
                }
            } else if (!bgm_path.empty()) {
                std::error_code ec;
                if (fs::exists(utf8_to_path(bgm_path), ec)) {
                    MediaAsset bm;
                    bm.id = generate_uuid();
                    bm.path = bgm_path;
                    bm.name = path_to_utf8(utf8_to_path(bgm_path).filename());
                    bm.kind = MediaKind::Audio;
                    bm.has_audio = true;
                    bm.duration = 8.0;
                    if (auto ma = analyze_music_file(bgm_path, true)) {
                        if (ma->duration > 0.5) bm.duration = ma->duration;
                    }
                    bgm_aid = bm.id;
                    bgm_src_dur = bm.duration;
                    q.assets.push_back(std::move(bm));
                }
            }
            if (!bgm_aid.empty() && total_built_dur > 0.5) {
                const auto fit = plan_bar_aligned_bgm_segments(bgm_src_dur, total_built_dur, 120.0, 4, 0.0, 0.12, 1.5);
                for (const auto& seg : fit.segments) {
                    Clip ac;
                    ac.id = generate_uuid();
                    ac.track_id = a1;
                    ac.kind = ClipKind::Audio;
                    ac.asset_id = bgm_aid;
                    ac.start = seg.timeline_start;
                    ac.duration = seg.duration;
                    ac.source_start = seg.source_start;
                    ac.gain_db = -8.0;
                    ac.fade_in = seg.fade_in;
                    ac.fade_out = seg.fade_out;
                    ac.clamp_fades();
                    q.clips.push_back(std::move(ac));
                    ++created_bgm_clips;
                }
            }
        });
        if (!draft) meta.live_project_mutated = true;

        return json_content({
            {"ok", true},
            {"action", action},
            {"assembled", true},
            {"aspect_ratio", eff_aspect},
            {"width", out_w},
            {"height", out_h},
            {"duration_sec", round3(total_built_dur)},
            {"brand_color", hex_c},
            {"created_video_clips", created_video_clips},
            {"created_shape_clips", created_shape_clips},
            {"created_title_clips", created_title_clips},
            {"created_bgm_clips", created_bgm_clips},
            {"analysis", analysis},
            {"blueprint", blueprint}
        });
    }

    // ---- NEW #142: manage_music_studio (Zero-bundle YuE2 Studio bridge) ----
    if (name == "manage_music_studio") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidMusicActions = {
            "status", "configure", "engine_pause", "engine_resume", "list_loras",
            "compile_style", "abc_inspect", "abc_compare", "abc_strip_chords",
            "abc_compile", "abc_instrumentalize", "compose_score", "transcribe_score",
            "create_song", "split_stems", "slice_vocals_for_shots",
            "align_karaoke_to_captions", "refine_lrc_vad", "restore_audio",
            "list_music_engines", "install_music_recipe", "music_pair_unload",
            "write_song", "list_library", "save_library_item", "delete_library_item",
            "raw_mcp"
        };
        if (kValidMusicActions.count(action) == 0) {
            throw ToolError("Invalid action for manage_music_studio: " + action);
        }

        const std::string yue2_cfg_env = to_lower(trim_str(env_str_bridge("DIRECTCUT_YUE2_CONFIG_PATH")));
        const bool yue2_isolated = is_tela_config_disabled_env() ||
                                   yue2_cfg_env == "none" || yue2_cfg_env == "off" || yue2_cfg_env == "disabled";

        if (action == "status") {
            const directstudio::LocalTelaConfig cfg = directstudio::load_local_tela_config();
            const std::string install_dir = trim_str(cfg.yue2_dir);
            const std::string mcp_url = trim_str(cfg.yue2_mcp_url).empty()
                ? std::string("http://127.0.0.1:8791/mcp")
                : trim_str(cfg.yue2_mcp_url);
            bool exe_found = false;
            if (!yue2_isolated && !install_dir.empty()) {
                std::error_code ec;
                const fs::path exe_p = utf8_to_path(install_dir) / "YuE2-Studio.exe";
                exe_found = fs::exists(exe_p, ec) && fs::is_regular_file(exe_p, ec);
            }
            const bool configured = !install_dir.empty() || !trim_str(cfg.yue2_mcp_url).empty();
            return json_content({
                {"ok", true},
                {"action", "status"},
                {"configured", configured},
                {"isolated", yue2_isolated},
                {"install_dir", install_dir},
                {"mcp_url", mcp_url},
                {"auto_pause_vram", cfg.yue2_auto_pause_vram},
                {"exe_found", exe_found},
                {"online", false},
                {"zero_bundled_weights", true},
                {"headless_mode", true}
            });
        }

        if (action == "configure") {
            const directstudio::LocalTelaConfig cur = directstudio::load_local_tela_config();
            std::string install_dir = cur.yue2_dir;
            if (args.contains("install_dir") && args["install_dir"].is_string()) {
                install_dir = trim_str(args["install_dir"].get<std::string>());
            } else if (args.contains("installDir") && args["installDir"].is_string()) {
                install_dir = trim_str(args["installDir"].get<std::string>());
            }
            std::string mcp_url = cur.yue2_mcp_url.empty() ? std::string("http://127.0.0.1:8791/mcp") : cur.yue2_mcp_url;
            if (args.contains("mcp_url") && args["mcp_url"].is_string()) {
                const std::string v = trim_str(args["mcp_url"].get<std::string>());
                if (!v.empty()) mcp_url = v;
            } else if (args.contains("mcpUrl") && args["mcpUrl"].is_string()) {
                const std::string v = trim_str(args["mcpUrl"].get<std::string>());
                if (!v.empty()) mcp_url = v;
            }
            bool auto_pause = cur.yue2_auto_pause_vram;
            if (args.contains("auto_pause_vram") && args["auto_pause_vram"].is_boolean()) {
                auto_pause = args["auto_pause_vram"].get<bool>();
            } else if (args.contains("autoPauseVram") && args["autoPauseVram"].is_boolean()) {
                auto_pause = args["autoPauseVram"].get<bool>();
            }

            if (yue2_isolated) {
                return json_content({
                    {"ok", true},
                    {"action", "configure"},
                    {"persisted", false},
                    {"isolated", true},
                    {"install_dir", install_dir},
                    {"mcp_url", mcp_url},
                    {"auto_pause_vram", auto_pause}
                });
            }

            const fs::path cfg_path = resolve_tela_config_file_path();
            if (cfg_path.empty()) {
                return json_content({
                    {"ok", false},
                    {"action", "configure"},
                    {"persisted", false},
                    {"error", "No writable tela.json config path available."}
                });
            }
            nlohmann::json root = read_json_file_or_empty(cfg_path);
            root["yue2"] = {
                {"installDir", install_dir},
                {"mcpUrl", mcp_url},
                {"autoPauseVram", auto_pause}
            };
            const bool saved = write_json_file_atomic(cfg_path, root);
            return json_content({
                {"ok", saved},
                {"action", "configure"},
                {"persisted", saved},
                {"install_dir", install_dir},
                {"mcp_url", mcp_url},
                {"auto_pause_vram", auto_pause},
                {"config_path", path_to_generic_utf8(cfg_path)}
            });
        }

        if (action == "compile_style") {
            const nlohmann::json spec = (args.contains("style_spec") && args["style_spec"].is_object())
                ? args["style_spec"]
                : ((args.contains("styleSpec") && args["styleSpec"].is_object()) ? args["styleSpec"] : nlohmann::json::object());

            auto read_str_spec = [&](const char* k1, const char* k2 = nullptr) -> std::string {
                if (spec.contains(k1) && spec[k1].is_string()) return trim_str(spec[k1].get<std::string>());
                if (k2 && spec.contains(k2) && spec[k2].is_string()) return trim_str(spec[k2].get<std::string>());
                if (args.contains(k1) && args[k1].is_string()) return trim_str(args[k1].get<std::string>());
                if (k2 && args.contains(k2) && args[k2].is_string()) return trim_str(args[k2].get<std::string>());
                return {};
            };

            std::string lang = read_str_spec("language", "lang");
            std::string genre = read_str_spec("genre");
            std::string vocal = read_str_spec("vocal", "vocals");
            std::string mood = read_str_spec("mood");
            std::string instruments;
            auto read_instruments = [&](const nlohmann::json& obj) {
                if (!obj.contains("instruments")) return;
                const auto& iv = obj["instruments"];
                if (iv.is_string()) {
                    instruments = trim_str(iv.get<std::string>());
                } else if (iv.is_array()) {
                    std::string joined;
                    for (const auto& el : iv) {
                        if (el.is_string()) {
                            const std::string t = trim_str(el.get<std::string>());
                            if (!t.empty()) {
                                if (!joined.empty()) joined += ", ";
                                joined += t;
                            }
                        }
                    }
                    instruments = std::move(joined);
                }
            };
            read_instruments(spec);
            if (instruments.empty()) read_instruments(args);

            std::string bpm_str;
            auto read_bpm = [&](const nlohmann::json& obj) {
                if (!obj.contains("bpm")) return;
                if (obj["bpm"].is_number()) {
                    const int b = std::max(1, static_cast<int>(std::lround(obj["bpm"].get<double>())));
                    bpm_str = std::to_string(b) + " BPM";
                } else if (obj["bpm"].is_string()) {
                    std::string t = trim_str(obj["bpm"].get<std::string>());
                    if (!t.empty()) {
                        const std::string low = to_lower(t);
                        bpm_str = (low.find("bpm") != std::string::npos) ? t : (t + " BPM");
                    }
                }
            };
            read_bpm(spec);
            if (bpm_str.empty()) read_bpm(args);

            bool instrumental = args.value("instrumental", false) || spec.value("instrumental", false);
            const std::string lang_low = to_lower(lang);
            if (lang_low == "instrumental" || lang_low == "none") instrumental = true;

            const std::string raw_style = trim_str(args.value("style", ""));
            std::string compiled_style;
            nlohmann::json parts = nlohmann::json::array();
            if (!raw_style.empty() && spec.empty()) {
                compiled_style = raw_style;
            } else {
                const std::string p_lang = instrumental ? "Instrumental" : (lang.empty() ? "Mandarin" : lang);
                const std::string p_genre = genre.empty() ? "Cinematic Pop" : genre;
                const std::string p_vocal = instrumental ? "pure instrumental" : (vocal.empty() ? "warm expressive vocal" : vocal);
                const std::string p_inst = instruments.empty() ? "piano, strings, soft drums" : instruments;
                const std::string p_mood = mood.empty() ? "uplifting" : mood;
                const std::string p_bpm = bpm_str.empty() ? "96 BPM" : bpm_str;
                parts = nlohmann::json::array({p_lang, p_genre, p_vocal, p_inst, p_mood, p_bpm});
                compiled_style = p_lang + ", " + p_genre + ", " + p_vocal + ", " + p_inst + ", " + p_mood + ", " + p_bpm;
            }

            if (instrumental) {
                const std::string low_st = to_lower(compiled_style);
                if (low_st.rfind("instrumental", 0) != 0) {
                    compiled_style = "Instrumental, " + compiled_style;
                }
                const std::string guard_suffix = "no vocals, no singing, no choir, no spoken words.";
                if (to_lower(compiled_style).find("no vocals") == std::string::npos) {
                    while (!compiled_style.empty() && (compiled_style.back() == ' ' || compiled_style.back() == ',' || compiled_style.back() == '.')) {
                        compiled_style.pop_back();
                    }
                    compiled_style += ", " + guard_suffix;
                }
            }

            std::string out_lyrics = args.value("lyrics", "");
            if (instrumental && trim_str(out_lyrics).empty()) {
                const nlohmann::json* secs = nullptr;
                if (spec.contains("sections") && spec["sections"].is_array()) secs = &spec["sections"];
                else if (args.contains("sections") && args["sections"].is_array()) secs = &args["sections"];
                if (secs && !secs->empty()) {
                    std::string buf;
                    for (const auto& s : *secs) {
                        if (!s.is_string()) continue;
                        std::string tag = trim_str(s.get<std::string>());
                        if (tag.empty()) continue;
                        if (tag.front() != '[') tag = "[" + tag + "]";
                        if (!buf.empty()) buf += "\n\n";
                        buf += tag;
                    }
                    out_lyrics = std::move(buf);
                } else {
                    out_lyrics = "[Intro]\n\n[Verse]\n\n[Chorus]\n\n[Outro]";
                }
            }

            return json_content({
                {"ok", true},
                {"action", "compile_style"},
                {"style", compiled_style},
                {"instrumental", instrumental},
                {"lyrics", out_lyrics},
                {"parts", std::move(parts)}
            });
        }

        if (action == "list_music_engines") {
            nlohmann::json presets = nlohmann::json::array({
                {{"id", "ace_compose_yue2_render"}, {"title", "ACE Compose + YuE2 Render"}, {"ready", false}, {"combo", true}},
                {{"id", "ace_flash"}, {"title", "ACE Music V1 Flash"}, {"ready", false}, {"defaultLoopDepth", 3}},
                {{"id", "yue2"}, {"title", "YuE2 Clean Vocal"}, {"ready", false}},
                {{"id", "minimax_music3"}, {"title", "MiniMax-Music3"}, {"ready", false}},
                {{"id", "acestep_1_5"}, {"title", "ACE-Step 1.5 (MIT)"}, {"ready", false}}
            });
            return json_content({
                {"ok", true},
                {"action", "list_music_engines"},
                {"online", false},
                {"isolated", yue2_isolated},
                {"headless_mode", true},
                {"presets", std::move(presets)},
                {"profiles", nlohmann::json::array()}
            });
        }

        if (action == "install_music_recipe") {
            const bool confirmed = args.value("confirm_install", args.value("confirmInstall", false));
            const std::string engine = trim_str(args.value("recipe_engine", args.value("recipeEngine", std::string("acemusic-cpp"))));
            const std::string model = trim_str(args.value("recipe_model", args.value("recipeModel", std::string("acemusic-flash-bf16"))));
            if (!confirmed) {
                return json_content({
                    {"ok", true},
                    {"action", "install_music_recipe"},
                    {"status", "PENDING_USER_CONFIRMATION"},
                    {"engine", engine},
                    {"model", model},
                    {"message", "Confirm recipe license and download size with confirm_install=true before installing via Desktop Music Studio bridge."}
                });
            }
            return json_content({
                {"ok", false},
                {"action", "install_music_recipe"},
                {"headless_unsupported", true},
                {"code", "DESKTOP_BRIDGE_REQUIRED"},
                {"engine", engine},
                {"model", model},
                {"message", "Recipe installation must run through the DirectCut Desktop Music Studio bridge."}
            });
        }

        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Action '" + action + "' is executed by the DirectCut Desktop Music Studio bridge (YuE2-Studio external process / pure TS ABC engine). Run via DirectCut Desktop or the Desktop HTTP MCP server."}
        });
    }

    // ---- NEW #143: manage_voice_studio (Zero-bundle VoxCPM2 48kHz + IndexTTS 2.5 bridge) ----
    if (name == "manage_voice_studio") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidVoiceActions = {
            "status", "configure", "unload", "design_voice", "clone_voice",
            "synthesize_line", "batch_synthesize_shots", "analyze_voice_qc",
            "bind_bible_voice", "apply_scene_reverb"
        };
        if (kValidVoiceActions.count(action) == 0) {
            throw ToolError("Invalid action for manage_voice_studio: " + action);
        }

        const std::string voice_cfg_env = to_lower(trim_str(env_str_bridge("DIRECTCUT_VOICE_CONFIG_PATH")));
        const bool voice_isolated = is_tela_config_disabled_env() ||
                                    voice_cfg_env == "none" || voice_cfg_env == "off" || voice_cfg_env == "disabled";

        if (action == "status") {
            const std::string indextts_dir = directstudio::resolve_external_tts_dir("indextts");
            const std::string voxcpm_dir = directstudio::resolve_external_tts_dir("voxcpm2");
            std::error_code ec;
            const bool indextts_ready = !indextts_dir.empty() &&
                                        fs::exists(utf8_to_path(indextts_dir) / ".venv" / "Scripts" / "python.exe", ec) &&
                                        fs::exists(utf8_to_path(indextts_dir) / "checkpoints", ec);
            const bool voxcpm_ready = !voxcpm_dir.empty() &&
                                      fs::exists(utf8_to_path(voxcpm_dir) / ".venv" / "Scripts" / "python.exe", ec) &&
                                      fs::exists(utf8_to_path(voxcpm_dir) / "checkpoints" / "VoxCPM2", ec);
            return json_content({
                {"ok", true},
                {"action", "status"},
                {"configured", !indextts_dir.empty() || !voxcpm_dir.empty()},
                {"isolated", voice_isolated},
                {"indexttsDir", indextts_dir},
                {"voxcpm2Dir", voxcpm_dir},
                {"indexttsReady", indextts_ready},
                {"voxcpm2Ready", voxcpm_ready},
                {"zero_bundled_weights", true},
                {"headless_mode", true}
            });
        }

        if (action == "unload") {
            return json_content({
                {"ok", true},
                {"action", "unload"},
                {"unloaded", false},
                {"isolated", voice_isolated},
                {"headless_mode", true}
            });
        }

        if (action == "analyze_voice_qc") {
            const std::string text = trim_str(args.value("tts_text", args.value("text", "")));
            const double dur = std::max(0.0, args.value("duration_sec", args.value("durationSec", 0.0)));
            const std::string lang = to_lower(trim_str(args.value("language", "zh")));
            // Count CJK characters (UTF-8 3-byte sequences starting 0xE4..0xE9) as approximate Han chars
            int cjk_chars = 0;
            for (size_t i = 0; i + 2 < text.size(); ) {
                const unsigned char b0 = static_cast<unsigned char>(text[i]);
                if (b0 >= 0xE4 && b0 <= 0xE9) {
                    ++cjk_chars;
                    i += 3;
                } else if (b0 >= 0xC0) {
                    i += (b0 >= 0xF0 ? 4 : (b0 >= 0xE0 ? 3 : 2));
                } else {
                    ++i;
                }
            }
            const double cps = (dur > 0.0 && cjk_chars > 0) ? (static_cast<double>(cjk_chars) / dur) : 0.0;
            const std::string verdict = (dur > 0.0 && cps > 4.8) ? "warn" : "pass";
            return json_content({
                {"ok", true},
                {"action", "analyze_voice_qc"},
                {"headless_mode", true},
                {"language", lang},
                {"cjkChars", cjk_chars},
                {"durationSec", dur},
                {"effectiveCps", cps},
                {"verdict", verdict},
                {"issues", verdict == "warn" ? nlohmann::json::array({"speech_too_fast_over_4_8_cps"}) : nlohmann::json::array()}
            });
        }

        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Action '" + action + "' is executed by the DirectCut Desktop Voice Studio bridge (persistent VoxCPM2 / IndexTTS 2.5 NDJSON workers). Run via DirectCut Desktop or the Desktop HTTP MCP server."}
        });
    }

    // ---- NEW #144: build_mv_pipeline (Automated MV beat-sync storyboard, vocal slicing & assembly) ----
    if (name == "build_mv_pipeline") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidMvActions = {
            "status", "plan_storyboard", "slice_vocals", "assemble_beat_cut", "run_full_mv",
            "list_skills", "compile_prompts", "check_storyboard", "render_mv_shots"
        };
        if (kValidMvActions.count(action) == 0) {
            throw ToolError("Invalid action for build_mv_pipeline: " + action);
        }

        if (action == "list_skills") {
            return json_content({
                {"ok", true},
                {"action", "list_skills"},
                {"headless_mode", true},
                {"styleMotherCount", 14},
                {"genreCount", 17},
                {"trackMixCount", 4},
                {"routeSpecCount", 7},
                {"bridgeLockCount", 5}
            });
        }
        if (action == "check_storyboard") {
            const auto& sb = args.contains("storyboard") && args["storyboard"].is_array() ? args["storyboard"] : nlohmann::json::array();
            return json_content({
                {"ok", !sb.empty()},
                {"action", "check_storyboard"},
                {"headless_mode", true},
                {"shotCount", sb.size()},
                {"score", sb.empty() ? 0 : 100}
            });
        }
        if (action == "compile_prompts" || action == "render_mv_shots") {
            return json_content({
                {"ok", true},
                {"action", action},
                {"dry_run", args.value("dry_run", true)},
                {"headless_mode", true},
                {"skill_key", args.value("skill_key", "lofi_vlog")},
                {"render_tier", args.value("render_tier", "cinema_1344")}
            });
        }

        if (action == "status") {
            return json_content({
                {"ok", true},
                {"action", "status"},
                {"ready", true},
                {"headless_mode", true},
                {"supported_actions", nlohmann::json::array({"status", "plan_storyboard", "slice_vocals", "assemble_beat_cut", "run_full_mv"})}
            });
        }

        if (action == "plan_storyboard" || (action == "run_full_mv" && args.value("dry_run", false))) {
            const double bpm = std::clamp(args.value("bpm", 108.0), 40.0, 220.0);
            const double duration_sec = std::clamp(args.value("duration_sec", 48.0), 4.0, 600.0);
            const double beat_sec = 60.0 / bpm;
            const double bar_sec = beat_sec * 4.0;
            const int total_bars = std::max(1, static_cast<int>(std::round(duration_sec / bar_sec)));
            const std::string aspect = args.value("aspect_ratio", "16:9");
            const std::string caption_style = args.value("caption_style", "cinema");

            nlohmann::json shots = nlohmann::json::array();
            nlohmann::json vocal_slices = nlohmann::json::array();
            double cursor = 0.0;
            int bar_idx = 0;
            int shot_idx = 0;
            while (cursor + 0.2 < duration_sec && bar_idx < total_bars + 4) {
                const double progress = cursor / duration_sec;
                const char* section = "verse";
                int shot_bars = 2;
                double energy = 0.55;
                const char* scale = "MS";
                bool lip_sync = false;
                if (progress < 0.14) {
                    section = "intro"; shot_bars = 2; energy = 0.35; scale = "WS";
                } else if (progress < 0.42) {
                    section = "verse"; shot_bars = 2; energy = 0.55; scale = (shot_idx % 2 == 0) ? "MS" : "MCU";
                    lip_sync = (shot_idx % 2 == 1);
                } else if (progress < 0.80) {
                    section = "chorus"; shot_bars = 1; energy = 0.90; scale = (shot_idx % 3 == 0) ? "CU" : "MS";
                    lip_sync = (shot_idx % 2 == 0);
                } else {
                    section = "outro"; shot_bars = 2; energy = 0.40; scale = "WS";
                }
                const double end_t = std::min(duration_sec, cursor + shot_bars * bar_sec);
                const double dur = std::max(0.5, end_t - cursor);
                shots.push_back({
                    {"shotIndex", shot_idx + 1},
                    {"shotId", std::string("MV_") + (shot_idx + 1 < 10 ? "0" : "") + std::to_string(shot_idx + 1)},
                    {"section", section},
                    {"startSec", std::round(cursor * 1000.0) / 1000.0},
                    {"endSec", std::round(end_t * 1000.0) / 1000.0},
                    {"durationSec", std::round(dur * 1000.0) / 1000.0},
                    {"bars", shot_bars},
                    {"energy", energy},
                    {"shotScale", scale},
                    {"lipSync", lip_sync}
                });
                if (lip_sync) {
                    vocal_slices.push_back({
                        {"shotId", std::string("MV_") + (shot_idx + 1 < 10 ? "0" : "") + std::to_string(shot_idx + 1)},
                        {"startSec", std::round(std::max(0.0, cursor) * 1000.0) / 1000.0},
                        {"endSec", std::round(std::min(duration_sec, end_t + 0.6) * 1000.0) / 1000.0}
                    });
                }
                cursor = end_t;
                bar_idx += shot_bars;
                ++shot_idx;
            }
            return json_content({
                {"ok", true},
                {"action", action},
                {"dry_run", args.value("dry_run", false)},
                {"headless_mode", true},
                {"plan", {
                    {"bpm", bpm},
                    {"meter", "4/4"},
                    {"beatSec", std::round(beat_sec * 1000.0) / 1000.0},
                    {"barSec", std::round(bar_sec * 1000.0) / 1000.0},
                    {"durationSec", duration_sec},
                    {"aspectRatio", aspect},
                    {"captionStyle", caption_style},
                    {"shotCount", shots.size()},
                    {"lipSyncShotCount", vocal_slices.size()},
                    {"shots", shots},
                    {"vocalSlices", vocal_slices}
                }}
            });
        }

        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Action '" + action + "' is executed by the DirectCut Desktop MV pipeline bridge (MusicStudioManager + timeline assembler)."}
        });
    }

    // ---- NEW #145: forensic_qa_repair (5-dimension forensic visual/audio QA & auto-repair loop) ----
    if (name == "forensic_qa_repair") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidForensicActions = {
            "status", "audit_media", "audit_project_shots", "auto_repair_loop"
        };
        if (kValidForensicActions.count(action) == 0) {
            throw ToolError("Invalid action for forensic_qa_repair: " + action);
        }

        if (action == "status") {
            return json_content({
                {"ok", true},
                {"action", "status"},
                {"ready", true},
                {"headless_mode", true},
                {"dimensions", nlohmann::json::array({"skin_optics", "freeze_motion", "cut_color_drift", "dynamic_range_sat", "lip_audio_sync"})},
                {"default_target_score", 95},
                {"default_max_rounds", 3}
            });
        }

        if (action == "audit_media" || action == "auto_repair_loop") {
            const std::string media_path = trim_str(args.value("path", ""));
            if (media_path.empty()) {
                throw ToolError("path is required for forensic_qa_repair(" + action + ").");
            }
            ExportQaOptions qopts;
            qopts.path = media_path;
            qopts.enable_forensics = true;
            qopts.skin_clip_max_pct = args.value("skin_clip_max_pct", 1.0);
            qopts.oil_gap_max = args.value("oil_gap_max", 0.23);
            qopts.cut_color_drift_threshold = args.value("cut_color_drift_max", 28.0);
            if (args.contains("target_lufs") && args["target_lufs"].is_number()) {
                qopts.target_lufs = args["target_lufs"].get<double>();
            }
            if (args.contains("expected_width") && args["expected_width"].is_number_integer()) {
                qopts.expected_width = args["expected_width"].get<int>();
            }
            if (args.contains("expected_height") && args["expected_height"].is_number_integer()) {
                qopts.expected_height = args["expected_height"].get<int>();
            }
            if (args.contains("expected_fps") && args["expected_fps"].is_number()) {
                qopts.expected_fps = args["expected_fps"].get<double>();
            }
            if (args.contains("cut_times") && args["cut_times"].is_array()) {
                for (const auto& tv : args["cut_times"]) {
                    if (tv.is_number()) qopts.cut_times.push_back(tv.get<double>());
                }
            }
            if (qopts.enable_forensics) {
                const std::string face_onnx_path = resolve_active_model_path("face_onnx");
                if (!face_onnx_path.empty() && onnx_runtime_available()) {
                    qopts.face_detector = [face_onnx_path](const uint8_t* rgba, uint32_t w, uint32_t h) {
                        std::vector<std::array<double, 4>> out;
                        std::vector<FaceBox> boxes;
                        bool exec_ok = false;
                        if (detect_faces_onnx_yunet(rgba, w, h, face_onnx_path, boxes, exec_ok) && exec_ok) {
                            out.reserve(boxes.size());
                            for (const auto& fb : boxes) out.push_back({fb.x, fb.y, fb.w, fb.h});
                        }
                        return out;
                    };
                }
            }
            const auto rep = verify_export_qa_file(qopts);
            if (!rep.ok) throw ToolError(rep.error);

            const double freeze_max = args.value("freeze_ratio_max_pct", 8.0);
            const double target_score = args.value("target_score", 95.0);
            nlohmann::json prescriptions = nlohmann::json::array();
            int fscore = 100;

            auto add_rx = [&](const std::string& code, const std::string& sev, double val, double thr,
                              const std::string& tool, const nlohmann::json& targs, bool auto_fix,
                              const std::string& reason, int penalty) {
                fscore -= penalty;
                prescriptions.push_back({
                    {"code", code},
                    {"severity", sev},
                    {"metricValue", std::round(val * 1000.0) / 1000.0},
                    {"threshold", thr},
                    {"toolName", tool},
                    {"toolArgs", targs},
                    {"autoFixable", auto_fix},
                    {"reason", reason}
                });
            };

            if (rep.forensics.skin_coverage_pct >= 1.5 && rep.forensics.skin_clip_pct > qopts.skin_clip_max_pct) {
                add_rx("SKIN_CLIP_HIGH", "warning", rep.forensics.skin_clip_pct, qopts.skin_clip_max_pct,
                       "set_grade", {{"highlights", -0.28}, {"exposure", -0.14}}, true,
                       "Facial/skin highlight clipping exceeds threshold.", 12);
            }
            if (rep.forensics.skin_coverage_pct >= 1.5 && rep.forensics.oil_gap > qopts.oil_gap_max) {
                add_rx("OIL_GLARE_HIGH", "warning", rep.forensics.oil_gap, qopts.oil_gap_max,
                       "set_grade", {{"highlights", -0.22}, {"contrast", -0.08}}, true,
                       "Skin specular glare oil gap exceeds matte threshold.", 8);
            }
            if (rep.forensics.freeze_ratio_pct > freeze_max || rep.forensics.max_freeze_sec >= 1.5) {
                add_rx("FREEZE_FRAMES", "warning", rep.forensics.max_freeze_sec, 1.5,
                       "trim_clip", {{"note", "Trim frozen tail or replace shot"}}, true,
                       "Excessive consecutive frozen frames detected.", 14);
            }
            if (rep.forensics.cut_color_drift_max >= qopts.cut_color_drift_threshold && !rep.forensics.cut_drifts.empty()) {
                add_rx("CUT_COLOR_DRIFT", "warning", rep.forensics.cut_color_drift_max, qopts.cut_color_drift_threshold,
                       "set_grade", {{"action", "match_color"}}, true,
                       "Cross-cut RGB color drift exceeds continuity threshold.", 12);
            }
            if (rep.clipping_detected) {
                add_rx("AUDIO_CLIPPING", "error", rep.true_peak_dbtp.value_or(0.0), -1.3,
                       "set_audio", {{"target_lufs", qopts.target_lufs.value_or(-14.0)}, {"true_peak_ceiling_db", -1.3}}, true,
                       "True-peak clipping detected above safe mastering ceiling.", 20);
            } else if (qopts.target_lufs.has_value() && rep.integrated_lufs.has_value() &&
                       std::abs(*rep.integrated_lufs - *qopts.target_lufs) > 2.0) {
                add_rx("LOUDNESS_DEVIATION", "warning", *rep.integrated_lufs, *qopts.target_lufs,
                       "set_audio", {{"target_lufs", *qopts.target_lufs}, {"true_peak_ceiling_db", -1.3}}, true,
                       "Integrated loudness deviates from target by > 2.0 LU.", 8);
            }
            fscore = std::clamp(fscore, 0, 100);

            nlohmann::json cut_drifts_j = nlohmann::json::array();
            for (const auto& cd : rep.forensics.cut_drifts) {
                cut_drifts_j.push_back({
                    {"time", std::round(cd.time_sec * 1000.0) / 1000.0},
                    {"rgb_drift", std::round(cd.rgb_drift * 1000.0) / 1000.0},
                    {"luma_jump", std::round(cd.luma_jump * 1000.0) / 1000.0}
                });
            }

            nlohmann::json out = {
                {"ok", true},
                {"action", action},
                {"headless_mode", true},
                {"path", rep.path},
                {"score", fscore},
                {"passed", static_cast<double>(fscore) >= target_score},
                {"targetScore", target_score},
                {"forensics", {
                    {"skin_clip_pct", std::round(rep.forensics.skin_clip_pct * 1000.0) / 1000.0},
                    {"skin_coverage_pct", std::round(rep.forensics.skin_coverage_pct * 1000.0) / 1000.0},
                    {"oil_gap", std::round(rep.forensics.oil_gap * 1000.0) / 1000.0},
                    {"freeze_ratio_pct", std::round(rep.forensics.freeze_ratio_pct * 1000.0) / 1000.0},
                    {"max_freeze_sec", std::round(rep.forensics.max_freeze_sec * 1000.0) / 1000.0},
                    {"cut_color_drift_max", std::round(rep.forensics.cut_color_drift_max * 1000.0) / 1000.0},
                    {"cut_luma_jump_max", std::round(rep.forensics.cut_luma_jump_max * 1000.0) / 1000.0},
                    {"luma_p5", std::round(rep.forensics.luma_p5 * 1000.0) / 1000.0},
                    {"luma_p95", std::round(rep.forensics.luma_p95 * 1000.0) / 1000.0},
                    {"sat_mean", std::round(rep.forensics.sat_mean * 1000.0) / 1000.0},
                    {"lip_motion_audio_corr", std::round(rep.forensics.lip_motion_audio_corr * 1000.0) / 1000.0},
                    {"lip_roi_face_frames", rep.forensics.lip_roi_face_frames},
                    {"lip_sync_measured", rep.forensics.lip_sync_measured},
                    {"cut_drifts", cut_drifts_j}
                }},
                {"prescriptions", prescriptions}
            };
            if (action == "auto_repair_loop") {
                out["dry_run"] = args.value("dry_run", false);
                out["rounds"] = nlohmann::json::array({{
                    {"round", 1},
                    {"beforeScore", fscore},
                    {"plannedFixes", prescriptions.size()},
                    {"note", args.value("dry_run", false)
                        ? "Dry-run plan computed natively; no timeline mutations applied."
                        : "Headless CLI emits repair plan; execute via Desktop bridge to mutate timeline/shots."}
                }});
            }
            return json_content(out);
        }

        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Action '" + action + "' is executed by the DirectCut Desktop Forensic QA bridge."}
        });
    }

    // ---- NEW #146: manage_fonts (Headless C++ system OFL scan + JP conflict warning) ----
    if (name == "manage_fonts") {
        const std::string action = to_lower(trim_str(args.value("action", "list")));
        if (action == "list" || action == "status" || action == "scan_system") {
            std::vector<std::filesystem::path> scan_dirs;
#ifdef _WIN32
            if (const char* wd = std::getenv("WINDIR"); wd && *wd) {
                scan_dirs.push_back(std::filesystem::path(wd) / "Fonts");
            } else {
                scan_dirs.push_back(std::filesystem::path("C:\\Windows\\Fonts"));
            }
            if (const char* lad = std::getenv("LOCALAPPDATA"); lad && *lad) {
                scan_dirs.push_back(std::filesystem::path(lad) / "Microsoft" / "Windows" / "Fonts");
            }
#elif defined(__APPLE__)
            scan_dirs.push_back("/Library/Fonts");
            scan_dirs.push_back("/System/Library/Fonts");
            if (const char* home = std::getenv("HOME"); home && *home) {
                scan_dirs.push_back(std::filesystem::path(home) / "Library" / "Fonts");
            }
#else
            scan_dirs.push_back("/usr/share/fonts");
            scan_dirs.push_back("/usr/local/share/fonts");
            if (const char* home = std::getenv("HOME"); home && *home) {
                scan_dirs.push_back(std::filesystem::path(home) / ".local" / "share" / "fonts");
            }
#endif
            nlohmann::json ofl_found = nlohmann::json::array();
            nlohmann::json jp_warnings = nlohmann::json::array();
            std::error_code ec;
            for (const auto& dir : scan_dirs) {
                if (!std::filesystem::exists(dir, ec)) continue;
                for (const auto& ent : std::filesystem::directory_iterator(dir, ec)) {
                    if (!ent.is_regular_file(ec)) continue;
                    const std::string fname = ent.path().filename().string();
                    const std::string flow = to_lower(fname);
                    const bool is_font =
                        (flow.size() > 4 && (flow.substr(flow.size() - 4) == ".ttf" ||
                                             flow.substr(flow.size() - 4) == ".otf" ||
                                             flow.substr(flow.size() - 4) == ".ttc"));
                    if (!is_font) continue;
                    const bool is_ofl_cjk =
                        flow.find("notosanssc") != std::string::npos ||
                        flow.find("notoserifsc") != std::string::npos ||
                        flow.find("notosanscjksc") != std::string::npos ||
                        flow.find("notoserifcjksc") != std::string::npos ||
                        flow.find("lxgwwenkai") != std::string::npos ||
                        flow.find("zcoolkuaile") != std::string::npos ||
                        flow.find("zcoolxiaowei") != std::string::npos ||
                        flow.find("mashanzheng") != std::string::npos;
                    if (is_ofl_cjk) {
                        ofl_found.push_back({
                            {"filename", fname},
                            {"path", ent.path().generic_string()},
                            {"license", "SIL OFL 1.1"}
                        });
                    }
                    const bool is_jp_cjk =
                        (flow.find("sourcehan") != std::string::npos ||
                         flow.find("notosanscjk") != std::string::npos ||
                         flow.find("notoserifcjk") != std::string::npos) &&
                        flow.find("jp") != std::string::npos;
                    if (is_jp_cjk) {
                        jp_warnings.push_back({
                            {"filename", fname},
                            {"path", ent.path().generic_string()},
                            {"reason", "Detected Japanese (JP) Source Han font; DirectCut enforces SC lock."}
                        });
                    }
                }
            }
            return json_content({
                {"ok", true},
                {"action", action},
                {"headless_mode", true},
                {"license", "SIL OFL 1.1"},
                {"catalogCount", 15},
                {"systemOflCount", ofl_found.size()},
                {"installedFonts", ofl_found},
                {"jpConflictCount", jp_warnings.size()},
                {"jpConflictWarnings", jp_warnings}
            });
        }
        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Font downloads, queue controls, mirror persistence, and user font registration are handled by the DirectCut Desktop bridge."}
        });
    }

    // ---- NEW #147: manage_extras_studio (28 presets, 16MP 2x6 sheet, lossless crop & feathered patch) ----
    if (name == "manage_extras_studio") {
        const std::string action = to_lower(trim_str(args.value("action", "status")));
        static const std::unordered_set<std::string> kValidExtrasActions = {
            "status", "list_presets", "compile_prompt", "generate_sheet",
            "crop_cells", "patch_cell", "downscale_sheet", "dispatch_to_shot"
        };
        if (kValidExtrasActions.count(action) == 0) {
            throw ToolError("Invalid action for manage_extras_studio: " + action);
        }

        if (action == "status") {
            return json_content({
                {"ok", true},
                {"action", "status"},
                {"headless_mode", true},
                {"presetCount", 28},
                {"categories", nlohmann::json::array({"drama", "commercial", "lifelike"})},
                {"layouts", nlohmann::json::array({"grid_2x6", "acting_1x6_1x6", "single_replace"})},
                {"supports16mpSupersampling", true},
                {"supportsLosslessCellPatch", true},
                {"m4ActingGuardEnabled", true}
            });
        }

        if (action == "list_presets") {
            const std::string cat = to_lower(trim_str(args.value("category", "all")));
            static const std::vector<std::tuple<std::string, std::string, std::string, std::string>> kPresets = {
                {"urban_family_drama", "drama", "Urban Life & Family Drama", "grid_2x6"},
                {"historical_court_drama", "drama", "Historical & Court Intrigue", "grid_2x6"},
                {"wuxia_xianxia_drama", "drama", "Wuxia & Xianxia Martial World", "grid_2x6"},
                {"fantasy_mythology_drama", "drama", "Eastern Fantasy & Mythology", "grid_2x6"},
                {"suspense_crime_drama", "drama", "Suspense & Crime Investigation", "grid_2x6"},
                {"romance_youth_drama", "drama", "Romance & Youth Campus", "grid_2x6"},
                {"sitcom_comedy_acting", "drama", "Sitcom & Comedy (Acting Sheet)", "acting_1x6_1x6"},
                {"scifi_space_opera", "drama", "Sci-Fi & Orbital Crew", "grid_2x6"},
                {"thriller_mystery_acting", "commercial", "Psychological Thriller (Acting Sheet)", "acting_1x6_1x6"},
                {"military_espionage_drama", "commercial", "Military & Period Espionage", "grid_2x6"},
                {"corporate_finance_war", "commercial", "Corporate & Financial Drama", "grid_2x6"},
                {"haute_fashion_editorial", "commercial", "High-Fashion & Editorial Crew", "grid_2x6"},
                {"musical_theater_stage", "commercial", "Musical Theater & Stage Ensemble", "grid_2x6"},
                {"mv_dance_pop_crew", "commercial", "Music Video & Street Dance Crew", "grid_2x6"},
                {"commercial_lifestyle_ad", "commercial", "Commercial & Lifestyle Ad", "grid_2x6"},
                {"city_promo_documentary", "commercial", "City Promo & Civic Film", "grid_2x6"},
                {"night_bbq_streetfood", "lifelike", "Late-Night BBQ & Street Food", "grid_2x6"},
                {"hospital_er_crew", "lifelike", "Hospital ER Staff & Families", "grid_2x6"},
                {"retro_hk_cha_chaan_teng", "lifelike", "1990s Hong Kong Cha Chaan Teng", "grid_2x6"},
                {"sports_stadium_sideline", "lifelike", "Sports Arena, Coaches & Fans", "grid_2x6"},
                {"courtroom_legal_drama", "lifelike", "Courtroom & Legal Ensemble", "grid_2x6"},
                {"unfiltered_campus_life", "lifelike", "Unfiltered Real Campus", "grid_2x6"},
                {"rural_heritage_village", "lifelike", "Rural Heritage & Village Folk", "grid_2x6"},
                {"international_airport_hub", "lifelike", "International Airport & Travelers", "grid_2x6"},
                {"livehouse_indie_night", "lifelike", "Livehouse & Indie Night Crowd", "grid_2x6"},
                {"rescue_field_expedition", "lifelike", "Rescue & Field Expedition Team", "grid_2x6"},
                {"cantonese_kitchen_brigade", "lifelike", "Cantonese Kitchen Brigade", "grid_2x6"},
                {"silver_generation_seniors", "lifelike", "Silver Generation Seniors (65-85)", "grid_2x6"}
            };
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& [id, pcat, title, lay] : kPresets) {
                if (cat != "all" && !cat.empty() && pcat != cat) continue;
                arr.push_back({{"id", id}, {"category", pcat}, {"nameEn", title}, {"recommendedLayout", lay}});
            }
            return json_content({
                {"ok", true},
                {"action", "list_presets"},
                {"headless_mode", true},
                {"total", arr.size()},
                {"presets", arr}
            });
        }

        if (action == "compile_prompt") {
            const std::string preset_id = trim_str(args.value("preset_id", "urban_family_drama"));
            const std::string layout = to_lower(trim_str(args.value("layout_mode", "grid_2x6")));
            const std::string model = to_lower(trim_str(args.value("model", "h3_image")));
            const std::string res = to_lower(trim_str(args.value("resolution", model == "h3_image" ? "16mp" : "2k")));
            const bool lifelike = args.value("lifelike_skin", true);
            const bool has_ref = !trim_str(args.value("style_ref_asset_id", "")).empty();
            const std::string extra = trim_str(args.value("extra_notes", ""));

            int w = 5472, h = 3072;
            std::string eff_res = res;
            if (model != "h3_image" && (res == "16mp" || res == "4k")) {
                w = 2048; h = 1152; eff_res = "2k";
            } else if (res == "4k") {
                w = 2688; h = 1536;
            } else if (res == "2k") {
                w = 2048; h = 1152;
            }

            std::string prompt =
                (layout == "acting_1x6_1x6"
                    ? "Seamless 2-row by 6-column acting reference sheet (1x6 full-body + 1x6 matching expression close-ups, zero borders, zero text, neutral light-gray studio backdrop) for "
                    : (layout == "single_replace"
                        ? "Single background-extra replacement portrait matching uniform neutral light-gray studio backdrop for "
                        : "Seamless 2-row by 6-column background-extras casting contact sheet showing 12 distinct ordinary people (zero borders, zero text, uniform neutral light-gray studio backdrop) for ")) +
                preset_id + ".";
            if (lifelike) {
                prompt += " Lifelike natural skin pores, authentic age creases, semi-matte cheeks, relaxed 10-20 degree natural shoulder angle, zero airbrushed influencer symmetry.";
            }
            if (has_ref) {
                prompt += " STYLE-ONLY REFERENCE LOCK: match grain and lighting only; DO NOT copy reference person face, hair or outfit.";
            }
            if (!extra.empty()) {
                prompt += " " + extra;
            }

            nlohmann::json sanitized = nlohmann::json::array();
            auto scrub = [&](const std::string& needle, const std::string& repl) {
                std::string low = to_lower(prompt);
                std::size_t pos = low.find(needle);
                if (pos != std::string::npos) {
                    sanitized.push_back(needle);
                    while (pos != std::string::npos) {
                        prompt.replace(pos, needle.size(), repl);
                        low = to_lower(prompt);
                        pos = low.find(needle, pos + repl.size());
                    }
                }
            };
            scrub("wind-reddened cheeks", "natural even complexion");
            scrub("rosy cheeks", "natural skin tone");
            scrub("porcelain skin", "authentic natural skin");
            scrub("airbrushed", "unretouched");

            return json_content({
                {"ok", true},
                {"action", "compile_prompt"},
                {"headless_mode", true},
                {"presetId", preset_id},
                {"layoutMode", layout},
                {"model", model},
                {"resolution", eff_res},
                {"width", w},
                {"height", h},
                {"cellWidth", w / 6},
                {"cellHeight", h / 2},
                {"m4GuardActive", layout == "acting_1x6_1x6"},
                {"sanitizedTerms", sanitized},
                {"prompt", prompt}
            });
        }

        return json_content({
            {"ok", false},
            {"action", action},
            {"headless_unsupported", true},
            {"code", "DESKTOP_BRIDGE_REQUIRED"},
            {"message", "Action '" + action + "' is executed by the DirectCut Desktop Extras Studio bridge (lossless PNG cell crop/patch, 16MP sheet generation & V3/V4 shot dispatch). Run via DirectCut Desktop or the Desktop HTTP MCP server."}
        });
    }

    // ---- 39 Unique DirectStudio Tools ----
    if (studio_unique_tool_set().count(name) > 0) {
        const nlohmann::json ds_args = normalize_studio_args(args);
        // Check Tela availability gate for Tela-dependent tools before invoking StudioMcpEngine
        const bool is_dry_run = ds_args.value("dryRun", false);
        const std::string br_action_lc = to_lower(trim_str(ds_args.value("action", "")));
        const bool batch_needs_tela =
            name == "batch_render_shots" &&
            !is_dry_run &&
            (br_action_lc.empty() || br_action_lc == "run" || br_action_lc == "start_overnight");
        const bool needs_tela =
            name == "render_shot_draft" ||
            name == "refine_shot" ||
            name == "upscale_media" ||
            name == "generate_asset_image" ||
            name == "bake_refmod" ||
            (name == "manage_tela_workers" && br_action_lc == "start") ||
            batch_needs_tela ||
            (name == "apply_lip_sync" && !is_dry_run);

        if (needs_tela) {
            auto& sm = ensure_studio_mcp_locked();
            if (name == "batch_render_shots" && !is_dry_run) {
                const auto project = sm.snapshot_project();
                const auto history = directstudio::sanitize_history_bible(
                    project, project.extra_fields.value("historyFilm", nlohmann::json::object()), true);
                if (history.value("requirePilotApproval", false) &&
                    !history.value("pilotApproval", nlohmann::json::object()).value("approved", false)) {
                    throw ToolError("PILOT_APPROVAL_REQUIRED");
                }
            }
            if (name == "render_shot_draft" || name == "refine_shot") {
                const auto proj = sm.snapshot_project();
                const std::string shot_id = ds_args.value("shotId", "");
                if (const auto* shot = proj.find_shot(shot_id)) {
                    std::string reference_error;
                    const auto resolved_shot = directstudio::apply_consistency_lock_to_shot(*shot, proj);
                    if (!directstudio::validate_shot_reference_inputs(resolved_shot, proj.assets, reference_error)) {
                        const auto separator = reference_error.find(':');
                        throw ToolError(nlohmann::json({
                            {"code", separator == std::string::npos ? "REFERENCE_INPUT_INVALID" : reference_error.substr(0, separator)},
                            {"message", reference_error},
                            {"shotId", shot_id}
                        }).dump());
                    }
                }
            }
            const std::string studio_exe = studio_mcp_ ? studio_mcp_->configured_tela_exe() : "";
            const bool local_ok = is_tela_configured_for_bridge(studio_exe);
            const bool remote_ok = directstudio::can_satisfy_tool_via_remote_provider(name, ds_args);
            if (!local_ok && !remote_ok) {
                throw_engine_not_configured(name);
            }
        }

        const std::string pfp_hint = project_file_path_;
        if (draft == nullptr && pure_studio_lockfree_tool_set().count(name) > 0) {
            nlohmann::json ds_res;
            {
                ScopedMcpUnlock unlk(active_mu_lock_);
                auto& sm = ensure_studio_mcp_threadsafe(pfp_hint);
                ds_res = sm.call_tool(name, ds_args);
            }
            return unwrap_studio_tool_result(ds_res);
        }
        auto& sm = ensure_studio_mcp_locked();
        const nlohmann::json ds_res = sm.call_tool(name, ds_args);
        return unwrap_studio_tool_result(ds_res);
    }

    // ---- Merged Overlap Routings (only intercept when Studio semantics requested; else fall through to DC) ----

    // 1) export(source="storyboard" | format="room"|"dcut")
    if (name == "export") {
        const std::string src = to_lower(trim_str(args.value("source", "timeline")));
        const std::string fmt = to_lower(trim_str(args.value("format", "video")));
        if (src == "storyboard" || fmt == "room" || fmt == "dcut") {
            not_in_draft();
            auto& sm = ensure_studio_mcp_locked();
            if (fmt == "room" || fmt == "dcut") {
                std::string room_path = trim_str(args.value("output_path", args.value("roomPath", "")));
                if (room_path.empty()) {
                    const fs::path base_dir = utf8_to_path(ai_cache_root()) / "Exports";
                    std::error_code ec;
                    fs::create_directories(base_dir, ec);
                    const std::string ext = (fmt == "dcut") ? ".dcut" : ".room";
                    room_path = path_to_generic_utf8(base_dir / ("storyboard_" + generate_uuid().substr(0, 8) + ext));
                }
                nlohmann::json ds_args = {
                    {"roomPath", room_path},
                    {"verifyRoundtrip", args.value("verify_roundtrip", args.value("verifyRoundtrip", true))}
                };
                return unwrap_studio_tool_result(sm.call_tool("export_to_directcut", ds_args));
            }
            nlohmann::json ds_args = nlohmann::json::object();
            if (args.contains("output_path")) ds_args["outPath"] = args["output_path"];
            else if (args.contains("outPath")) ds_args["outPath"] = args["outPath"];
            if (args.contains("width")) ds_args["width"] = args["width"];
            if (args.contains("height")) ds_args["height"] = args["height"];
            if (args.contains("bgm_path")) ds_args["bgmPath"] = args["bgm_path"];
            else if (args.contains("bgmPath")) ds_args["bgmPath"] = args["bgmPath"];
            if (args.contains("bgm_volume")) ds_args["bgmVolume"] = args["bgm_volume"];
            if (args.contains("normalize_loudness")) ds_args["normalizeLoudness"] = args["normalize_loudness"];
            if (args.contains("burn_subtitles")) ds_args["burnSubtitles"] = args["burn_subtitles"];
            if (args.contains("embed_subtitles")) ds_args["embedSubtitles"] = args["embed_subtitles"];
            if (args.contains("srt_path")) ds_args["srtPath"] = args["srt_path"];
            if (args.contains("subtitles")) ds_args["subtitles"] = args["subtitles"];
            if (args.contains("subtitle_font")) ds_args["subtitleFont"] = args["subtitle_font"];
            if (args.contains("subtitle_font_size")) ds_args["subtitleFontSize"] = args["subtitle_font_size"];
            return unwrap_studio_tool_result(sm.call_tool("export_rough_cut", ds_args));
        }
        return std::nullopt;
    }

    // 2) verify_export_qa(shot_id | check_decode_xerror without timeline QA params)
    if (name == "verify_export_qa") {
        const bool has_shot = (args.contains("shot_id") && args["shot_id"].is_string() && !trim_str(args["shot_id"].get<std::string>()).empty()) ||
                              (args.contains("shotId") && args["shotId"].is_string() && !trim_str(args["shotId"].get<std::string>()).empty());
        const bool wants_xerror = args.value("check_decode_xerror", false);
        const bool has_timeline_qa =
            args.contains("expected_width") || args.contains("expected_height") ||
            args.contains("expected_fps") || args.contains("target_lufs") ||
            args.contains("cut_times") || args.value("include_cut_contact_sheet", false);
        if (has_shot || (wants_xerror && !has_timeline_qa)) {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = nlohmann::json::object();
            if (args.contains("path") && args["path"].is_string()) ds_args["path"] = args["path"];
            if (args.contains("shot_id") && args["shot_id"].is_string()) ds_args["shotId"] = args["shot_id"];
            else if (args.contains("shotId") && args["shotId"].is_string()) ds_args["shotId"] = args["shotId"];
            if (auto v = opt_num(args, "max_av_drift_ms")) ds_args["maxAvDriftMs"] = *v;
            else if (auto v2 = opt_num(args, "maxAvDriftMs")) ds_args["maxAvDriftMs"] = *v2;
            nlohmann::json content = unwrap_studio_tool_result(sm.call_tool("verify_media_qa", ds_args));
            // Ensure snake_case + camelCase compatibility keys in returned JSON
            if (content.is_array() && !content.empty() && content[0].contains("text") && content[0]["text"].is_string()) {
                try {
                    auto j = nlohmann::json::parse(content[0]["text"].get<std::string>());
                    if (j.is_object()) {
                        if (j.contains("pass") && !j.contains("ok")) j["ok"] = j["pass"];
                        if (j.contains("avDriftMs") && !j.contains("av_drift_ms")) j["av_drift_ms"] = j["avDriftMs"];
                        if (j.contains("decodeXerrorOk") && !j.contains("decode_xerror_ok")) j["decode_xerror_ok"] = j["decodeXerrorOk"];
                        content[0]["text"] = j.dump(2);
                    }
                } catch (...) {}
            }
            return content;
        }
        return std::nullopt;
    }

    // 3) view_contact_sheet(source="shot" | "continuity_strip")
    if (name == "view_contact_sheet") {
        const std::string src = to_lower(trim_str(args.value("source", "timeline")));
        if (src == "shot" || src == "continuity_strip") {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = normalize_studio_args(args);
            ds_args["mode"] = (src == "continuity_strip") ? "continuity_strip" : "single";
            return unwrap_studio_tool_result(sm.call_tool("get_shot_contact_sheet", ds_args));
        }
        return std::nullopt;
    }

    // 4) look_at_media(shot_id | path | kitty_preview | studio asset_id)
    if (name == "look_at_media") {
        const bool has_shot = (args.contains("shot_id") && args["shot_id"].is_string() && !trim_str(args["shot_id"].get<std::string>()).empty()) ||
                              (args.contains("shotId") && args["shotId"].is_string() && !trim_str(args["shotId"].get<std::string>()).empty());
        const bool has_path = args.contains("path") && args["path"].is_string() && !trim_str(args["path"].get<std::string>()).empty();
        const bool has_kitty = args.value("kitty_preview", false) || args.value("kittyPreview", false);
        const bool studio_hint = args.value("_studio_inspect", false);
        bool matched_studio_asset = false;
        if (!has_shot && !has_path && studio_mcp_) {
            const std::string aid = trim_str(args.value("asset_id", args.value("assetId", "")));
            if (!aid.empty() && !active.project().find_asset(aid)) {
                const auto sp = studio_mcp_->snapshot_project();
                for (const auto& sa : sp.assets) {
                    if (sa.id == aid) { matched_studio_asset = true; break; }
                }
            }
        }
        if (has_shot || has_path || has_kitty || studio_hint || matched_studio_asset) {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = normalize_studio_args(args);
            ds_args.erase("_studio_inspect");
            return unwrap_studio_tool_result(sm.call_tool("inspect_asset_frame", ds_args));
        }
        return std::nullopt;
    }

    // 5) import_export_captions(scope="studio" or studio actions)
    if (name == "import_export_captions") {
        const std::string scope = to_lower(trim_str(args.value("scope", "auto")));
        const std::string act = to_lower(trim_str(args.value("action", "")));
        const bool is_studio_action = (act == "list" || act == "set" || act == "auto_from_shots" ||
                                       act == "import_srt" || act == "export_srt" || act == "clear");
        if (scope == "studio" || (scope != "timeline" && is_studio_action)) {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = normalize_studio_args(args);
            if (act == "import") ds_args["action"] = "import_srt";
            else if (act == "export") ds_args["action"] = "export_srt";
            if (!ds_args.contains("srtPath") && args.contains("path")) ds_args["srtPath"] = args["path"];
            return unwrap_studio_tool_result(sm.call_tool("manage_subtitles", ds_args));
        }
        return std::nullopt;
    }

    // 6) generate_speech(engine=indextts|voxcpm2|sapi or shot_id/speaker/voice_description/tts_text)
    if (name == "generate_speech") {
        const std::string eng = to_lower(trim_str(args.value("engine", "auto")));
        const bool has_studio_fields =
            eng == "indextts" || eng == "voxcpm2" || eng == "sapi" ||
            args.value("_studio_vo", false) ||
            (args.contains("shot_id") && args["shot_id"].is_string() && !trim_str(args["shot_id"].get<std::string>()).empty()) ||
            (args.contains("shotId") && args["shotId"].is_string() && !trim_str(args["shotId"].get<std::string>()).empty()) ||
            (args.contains("voice_description") && args["voice_description"].is_string() && !trim_str(args["voice_description"].get<std::string>()).empty()) ||
            (args.contains("tts_text") && args["tts_text"].is_string() && !trim_str(args["tts_text"].get<std::string>()).empty()) ||
            (args.contains("speaker") && args["speaker"].is_string() && !trim_str(args["speaker"].get<std::string>()).empty());

        if (has_studio_fields && to_lower(trim_str(args.value("action", "synthesize"))) != "list_voices") {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = nlohmann::json::object();
            if (args.contains("text")) ds_args["text"] = args["text"];
            if (args.contains("tts_text")) ds_args["ttsText"] = args["tts_text"];
            else if (args.contains("ttsText")) ds_args["ttsText"] = args["ttsText"];
            if (args.contains("speaker")) ds_args["speaker"] = args["speaker"];
            if (eng == "indextts" || eng == "voxcpm2" || eng == "sapi" || eng == "auto") {
                ds_args["engine"] = eng;
            } else {
                ds_args["engine"] = "auto";
            }
            if (args.contains("clone_ref_audio_path")) ds_args["speakerAudioPath"] = args["clone_ref_audio_path"];
            else if (args.contains("speakerAudioPath")) ds_args["speakerAudioPath"] = args["speakerAudioPath"];
            if (args.contains("voice_description")) ds_args["voiceDescription"] = args["voice_description"];
            else if (args.contains("voiceDescription")) ds_args["voiceDescription"] = args["voiceDescription"];
            if (args.contains("speed")) ds_args["speed"] = args["speed"];
            if (args.contains("language")) ds_args["lang"] = args["language"];
            else if (args.contains("lang")) ds_args["lang"] = args["lang"];
            if (args.contains("shot_id")) ds_args["shotId"] = args["shot_id"];
            else if (args.contains("shotId")) ds_args["shotId"] = args["shotId"];
            if (args.contains("bind_to_shot")) ds_args["bindToShot"] = args["bind_to_shot"];
            else if (args.contains("bindToShot")) ds_args["bindToShot"] = args["bindToShot"];
            if (args.contains("update_subtitle")) ds_args["updateSubtitle"] = args["update_subtitle"];
            else if (args.contains("updateSubtitle")) ds_args["updateSubtitle"] = args["updateSubtitle"];
            if (args.contains("out_wav_path")) ds_args["outPath"] = args["out_wav_path"];
            else if (args.contains("outPath")) ds_args["outPath"] = args["outPath"];
            return unwrap_studio_tool_result(sm.call_tool("synthesize_voiceover", ds_args));
        }
        return std::nullopt;
    }

    // 7) project_health_check(scope="studio")
    if (name == "project_health_check") {
        const std::string scope = to_lower(trim_str(args.value("scope", "edit")));
        if (scope == "studio") {
            auto& sm = ensure_studio_mcp_locked();
            nlohmann::json ds_args = {
                {"scope", "project"},
                {"tier", args.value("tier", "draft")}
            };
            return unwrap_studio_tool_result(sm.call_tool("lint_h3_prompt", ds_args));
        }
        return std::nullopt;
    }

    return std::nullopt;
}

} // namespace directcut
