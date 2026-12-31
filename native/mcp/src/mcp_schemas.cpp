// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/mcp_engine.hpp"
#include "directcut/mcp_generated_catalog.hpp"
#include "directstudio/studio_mcp_engine.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <mutex>
#include <sstream>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace directcut {

namespace {

std::string lower_ascii_s(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

std::string trim_ascii_s(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    const auto b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

std::string get_env_str_s(const char* name) {
    return get_env_utf8(name);
}

const nlohmann::json& build_mcp_tool_schemas() {
    static const nlohmann::json cached = []() {
        nlohmann::json arr = nlohmann::json::array();
        for (const std::string_view raw_json : mcp_ssot::kSsotAllToolDefinitionJsons) {
            arr.push_back(nlohmann::json::parse(raw_json.begin(), raw_json.end()));
        }
        return arr;
    }();
    return cached;
}

nlohmann::json build_groups_resource_payload() {
    nlohmann::json groups_obj = nlohmann::json::object();
    nlohmann::json counts_obj = nlohmann::json::object();
    for (const std::string_view grp : mcp_ssot::kSsotGroups) {
        const std::string gname(grp);
        nlohmann::json names = nlohmann::json::array();
        for (const auto& entry : mcp_ssot::kSsotToolCatalog) {
            if (entry.group == grp) {
                names.push_back(std::string(entry.name));
            }
        }
        counts_obj[gname] = names.size();
        groups_obj[gname] = std::move(names);
    }
    nlohmann::json aliases_arr = nlohmann::json::array();
    for (const auto& a : mcp_ssot::kSsotToolAliases) {
        aliases_arr.push_back({
            {"old_name", std::string(a.old_name)},
            {"target_name", std::string(a.target_name)},
            {"remove_in", std::string(a.remove_in)},
            {"hint", std::string(a.hint)}
        });
    }
    return {
        {"version", mcp_ssot::kSsotVersion},
        {"total_tools", mcp_ssot::kSsotMcpToolCount},
        {"total_aliases", mcp_ssot::kSsotAliasCount},
        {"group_counts", std::move(counts_obj)},
        {"groups", std::move(groups_obj)},
        {"aliases", std::move(aliases_arr)},
        {"usage", {
            {"all_tools_query", "http://127.0.0.1:47920/mcp?groups=all"},
            {"compact_query", "http://127.0.0.1:47920/mcp?groups=all&compact=1"},
            {"edit_only_query", "http://127.0.0.1:47920/mcp?groups=edit,media,export,system"},
            {"edit_compact_query", "http://127.0.0.1:47920/mcp?groups=edit,media,export,system&compact=1"},
            {"studio_only_query", "http://127.0.0.1:47920/mcp?groups=studio"},
            {"studio_compact_query", "http://127.0.0.1:47920/mcp?groups=studio&compact=1"},
            {"include_aliases_query", "http://127.0.0.1:47920/mcp?groups=all&include_aliases=true"},
            {"env_var", "DIRECTCUT_MCP_GROUPS"}
        }}
    };
}

} // namespace

const std::string& McpEngine::instructions() {
    static const std::string kInstructions =
        std::string("DirectCut v") + std::string(mcp_ssot::kSsotVersion) +
        " is an all-in-one AI-native video editor & AI video production studio where 100% of software capabilities (152 MCP tools across 5 groups: edit[61], studio[47], media[12], export[8], system[24] + 9 MCP Resources + 14 v2.x compatibility aliases) are agent-controllable. Times are in seconds. "
        "Tool groups filter `tools/list` via `?groups=all` or `?groups=edit,media,export,system` (or `DIRECTCUT_MCP_GROUPS`), while `tools/call` always accepts all 152 primary tools and 14 legacy aliases. "
        "Video tracks are V1, V2, ... (V1 is the bottom; higher tracks cover lower ones) and audio tracks are A1, A2, .... "
        "A video with sound is placed as a linked pair: moving, trimming or deleting either moves both. "
        "Start with get_workspace_state, get_project and list_media (or load_demo_media for built-in samples). "
        "For AI video/short-drama production (Assets -> Compose -> Produce -> Edit -> Deliver): call manage_engine(action='status') to check external Tela AI engine & models (downloads > threshold or unaccepted third-party licenses return PENDING_USER_CONFIRMATION for explicit user approval), "
        "use build_drama_workflow / generate_asset_image / add_shot / bind_shot_refs / render_shot_draft / refine_shot / upscale_media / batch_render_shots / apply_lip_sync / get_canvas_graph / mutate_canvas_graph / manage_templates / manage_stage3d / adapt_short_drama / manage_interactive_story / manage_sculta_3d / manage_localization / manage_providers / manage_series_bible / manage_music_studio / manage_voice_studio / build_mv_pipeline / forensic_qa_repair / manage_extras_studio, "
        "and call studio_shots_to_timeline(action='append'|'insert'|'replace_outdated'|'sync_status') to send storyboard takes straight onto the editing timeline with lineage tracking (studio_shot_id / studio_take_id) and single-step atomic Undo. "
        "Resources (resources/list & resources/read): directcut://skills/editor, directcut://tools/groups, directcut://skills/director, directcut://skills/short-drama, directcut://skills/drama-byoa, directcut://skills/motion2va, directcut://skills/upscaler, directcut://project/current/state, directcut://project/current/canvas (legacy directstudio:// URIs remain read-compatible). "
        "Editing capabilities include 44 WGSL visual FX + 12 open declarative FX packages (manage_fx_packages), 32 transitions, 36 film looks + .cube LUTs, 19 caption templates, 12 pro text animations, Bezier keyframes, FlexCrop/Auto-Reframe, multicam, FFmpeg libavfilter/libass/alimiter, script_edit/transcript_edit, auto_edit (including beat_onset_cut drum-stem frame-locked hard cutting & fit_bgm_bars), verify_export_qa, view_contact_sheet, manage_delivery_pack (blind review gate, vertical Chinese plaque overlay, dual clean/signed export & 3:4/4:3/16:9 covers), manage_masks, interactive_matte, enhance_and_stabilize, separate_vocals, generate_speech, record_voiceover, manage_proxies, batch_edit (atomic across Edit + Studio), draft_session, set_ui_state, and export (MP4/MOV/AV1/WAV/FCPXML/room/dcut).";
    return kInstructions;
}

nlohmann::json McpEngine::tool_definitions() {
    return build_mcp_tool_schemas();
}

std::string compact_first_sentence_utf8(const std::string& raw, std::size_t max_bytes = 140) {
    std::string s = trim_ascii_s(raw);
    if (s.empty()) return s;
    std::size_t cut = s.size();
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '.' || s[i] == '\n') {
            if (s[i] == '.' && i + 1 < s.size() && s[i + 1] != ' ' && s[i + 1] != '\t' && s[i + 1] != '\n') {
                continue;
            }
            cut = (s[i] == '.') ? (i + 1) : i;
            break;
        }
    }
    if (cut > max_bytes) {
        cut = max_bytes;
        while (cut > 0 && (static_cast<unsigned char>(s[cut]) & 0xC0) == 0x80) {
            --cut;
        }
        if (cut > 3) {
            const std::size_t sp = s.rfind(' ', cut);
            if (sp != std::string::npos && sp >= max_bytes / 2) cut = sp;
            return trim_ascii_s(s.substr(0, cut)) + "...";
        }
    }
    return trim_ascii_s(s.substr(0, cut));
}

void strip_schema_descriptions(nlohmann::json& node) {
    if (!node.is_object()) return;
    if (node.contains("properties") && node["properties"].is_object()) {
        for (auto it = node["properties"].begin(); it != node["properties"].end(); ++it) {
            if (it.value().is_object()) {
                it.value().erase("description");
                strip_schema_descriptions(it.value());
            }
        }
    }
    if (node.contains("items")) {
        if (node["items"].is_object()) {
            node["items"].erase("description");
            strip_schema_descriptions(node["items"]);
        } else if (node["items"].is_array()) {
            for (auto& el : node["items"]) {
                if (el.is_object()) {
                    el.erase("description");
                    strip_schema_descriptions(el);
                }
            }
        }
    }
    for (const char* kw : {"oneOf", "anyOf", "allOf"}) {
        if (node.contains(kw) && node[kw].is_array()) {
            for (auto& el : node[kw]) {
                if (el.is_object()) {
                    el.erase("description");
                    strip_schema_descriptions(el);
                }
            }
        }
    }
    if (node.contains("additionalProperties") && node["additionalProperties"].is_object()) {
        node["additionalProperties"].erase("description");
        strip_schema_descriptions(node["additionalProperties"]);
    }
}

nlohmann::json compact_tool_def(const nlohmann::json& full) {
    nlohmann::json out = nlohmann::json::object();
    if (full.contains("name")) out["name"] = full["name"];
    if (full.contains("description") && full["description"].is_string()) {
        out["description"] = compact_first_sentence_utf8(full["description"].get<std::string>());
    }
    if (full.contains("inputSchema")) {
        nlohmann::json schema = full["inputSchema"];
        strip_schema_descriptions(schema);
        out["inputSchema"] = std::move(schema);
    }
    return out;
}

nlohmann::json McpEngine::tool_definitions_filtered(
    const std::string& groups_csv,
    bool include_aliases,
    bool compact
) {
    const std::string norm = lower_ascii_s(trim_ascii_s(groups_csv));
    bool allow_all = norm.empty() || norm == "all" || norm == "*";
    std::vector<std::string> sorted_groups;
    std::unordered_set<std::string> allowed_groups;
    if (!allow_all) {
        std::istringstream iss(norm);
        std::string tok;
        while (std::getline(iss, tok, ',')) {
            tok = trim_ascii_s(tok);
            if (!tok.empty()) {
                if (tok == "all" || tok == "*") {
                    allow_all = true;
                    allowed_groups.clear();
                    sorted_groups.clear();
                    break;
                }
                if (allowed_groups.insert(tok).second) {
                    sorted_groups.push_back(tok);
                }
            }
        }
        std::sort(sorted_groups.begin(), sorted_groups.end());
    }

    std::string cache_key = allow_all ? "all" : "";
    if (!allow_all) {
        for (std::size_t i = 0; i < sorted_groups.size(); ++i) {
            if (i > 0) cache_key.push_back(',');
            cache_key += sorted_groups[i];
        }
    }
    cache_key += include_aliases ? "|a=1" : "|a=0";
    cache_key += compact ? "|c=1" : "|c=0";

    static std::mutex cache_mu;
    static std::unordered_map<std::string, nlohmann::json> cache;
    {
        std::lock_guard<std::mutex> lk(cache_mu);
        auto it = cache.find(cache_key);
        if (it != cache.end()) return it->second;
    }

    const auto& all_defs = build_mcp_tool_schemas();
    nlohmann::json out = nlohmann::json::array();
    for (std::size_t i = 0; i < mcp_ssot::kSsotMcpToolCount && i < all_defs.size(); ++i) {
        const std::string grp(mcp_ssot::kSsotToolCatalog[i].group);
        if (allow_all || allowed_groups.empty() || allowed_groups.count(grp) > 0) {
            out.push_back(compact ? compact_tool_def(all_defs[i]) : all_defs[i]);
        }
    }

    if (include_aliases) {
        for (const auto& alias : mcp_ssot::kSsotToolAliases) {
            nlohmann::json target_schema = {
                {"type", "object"},
                {"properties", nlohmann::json::object()},
                {"required", nlohmann::json::array()}
            };
            nlohmann::json target_ann = {
                {"readOnlyHint", false},
                {"destructiveHint", false},
                {"openWorldHint", false}
            };
            for (std::size_t i = 0; i < mcp_ssot::kSsotMcpToolCount && i < all_defs.size(); ++i) {
                if (mcp_ssot::kSsotToolCatalog[i].name == alias.target_name) {
                    if (all_defs[i].contains("inputSchema")) target_schema = all_defs[i]["inputSchema"];
                    if (all_defs[i].contains("annotations")) target_ann = all_defs[i]["annotations"];
                    break;
                }
            }
            nlohmann::json alias_def = {
                {"name", std::string(alias.old_name)},
                {"title", "[Deprecated] " + std::string(alias.old_name)},
                {"description", "[DEPRECATED in v2.0.0 -> renamed to " + std::string(alias.target_name) +
                                ", removed in " + std::string(alias.remove_in) + "] " + std::string(alias.hint)},
                {"inputSchema", std::move(target_schema)},
                {"annotations", std::move(target_ann)}
            };
            out.push_back(compact ? compact_tool_def(alias_def) : std::move(alias_def));
        }
    }

    {
        std::lock_guard<std::mutex> lk(cache_mu);
        if (cache.size() >= 64) cache.clear();
        auto [it, _] = cache.emplace(std::move(cache_key), std::move(out));
        return it->second;
    }
}

std::shared_ptr<const std::string> McpEngine::tool_definitions_json_filtered(
    const std::string& groups_csv,
    bool include_aliases,
    bool compact
) const {
    const std::string key = groups_csv + (include_aliases ? "|a=1" : "|a=0") + (compact ? "|c=1" : "|c=0");
    static std::mutex serialized_mu;
    static std::unordered_map<std::string, std::shared_ptr<const std::string>> serialized_cache;
    {
        std::lock_guard<std::mutex> lk(serialized_mu);
        auto it = serialized_cache.find(key);
        if (it != serialized_cache.end()) return it->second;
    }
    auto payload = std::make_shared<const std::string>(tool_definitions_filtered(groups_csv, include_aliases, compact).dump());
    std::lock_guard<std::mutex> lk(serialized_mu);
    auto [it, inserted] = serialized_cache.emplace(key, std::move(payload));
    if (!inserted) return it->second;
    if (serialized_cache.size() > 64) {
        for (auto entry = serialized_cache.begin(); entry != serialized_cache.end();) {
            if (entry != it) entry = serialized_cache.erase(entry);
            else ++entry;
            if (serialized_cache.size() <= 64) break;
        }
    }
    return it->second;
}

nlohmann::json McpEngine::resource_definitions() {
    return nlohmann::json::array({
        {
            {"uri", "directcut://skills/editor"},
            {"name", "DirectCut 剪辑、特效与质检规范"},
            {"description", "Core DirectCut v2.0 editing discipline: linked A/V tracks, WGSL FX/transitions/captions, script_edit/transcript_edit, studio_shots_to_timeline, and verify_export_qa."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://tools/groups"},
            {"name", "DirectCut 142 MCP 工具分组与兼容别名索引"},
            {"description", "Machine-readable JSON index of all 142 primary tools across 5 groups (edit/studio/media/export/system) and 14 deprecated A2 aliases."},
            {"mimeType", "application/json"}
        },
        {
            {"uri", "directcut://skills/director"},
            {"name", "DirectCut AI 制片导演与 H3 编译规范"},
            {"description", "Core H3 CFG=1.0 positive grammar, 3-card character/prop/scene discipline, and cross-shot cutToNext continuity rules (legacy URI: directstudio://skills/director)."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://skills/short-drama"},
            {"name", "DirectCut 竖屏短剧与漫剧工作流"},
            {"description", "9:16 vertical short-drama pacing, Draft->1088p Refine, and 17k+5 duration/aspect guidelines (legacy URI: directstudio://skills/short-drama)."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://skills/drama-byoa"},
            {"name", "DirectCut BYOA 编程 Agent 执导短剧 SOP"},
            {"description", "End-to-end headless SOP for coding agents directing short dramas and sending takes onto the editing timeline (legacy URI: directstudio://skills/drama-byoa)."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://skills/motion2va"},
            {"name", "DirectCut Motion2VA 动作复刻指南"},
            {"description", "Dual-route Motion2VA guide: FastH3 OmniRef 0.25mp vs Fun ControlNet Union Canny (legacy URI: directstudio://skills/motion2va)."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://skills/upscaler"},
            {"name", "DirectCut RelayVSR & SeedVR2 超分路由指南"},
            {"description", "2D/3D upscaling routing: RelayVSR 2x/4x speed presets vs SeedVR2 3B/7B/7B Sharp lab color-fix (legacy URI: directstudio://skills/upscaler)."},
            {"mimeType", "text/markdown"}
        },
        {
            {"uri", "directcut://project/current/state"},
            {"name", "当前工程实时状态（剪辑 + 制片 + 发射前巡检）"},
            {"description", "Live JSON snapshot of active DirectCut edit timeline and AI Studio assets/shots/audit status (legacy URI: directstudio://project/current/state)."},
            {"mimeType", "application/json"}
        },
        {
            {"uri", "directcut://project/current/canvas"},
            {"name", "当前无限画布 DAG 与字幕轨实时快照"},
            {"description", "Live JSON snapshot of AI Studio infinite canvas DAG (revision, nodes, edges) and subtitles (legacy URI: directstudio://project/current/canvas)."},
            {"mimeType", "application/json"}
        }
    });
}

nlohmann::json McpEngine::read_static_resource(const std::string& uri) {
    if (uri == "directcut://skills/editor") {
        return {
            {"uri", uri},
            {"mimeType", "text/markdown"},
            {"text",
             "# DirectCut v2.0 Editor & QA Protocol\n\n"
             "1. **Track Topology & Linked A/V**: Video tracks are `V1..Vn` (bottom-to-top) and audio tracks `A1..An`. Moving, trimming, or deleting a linked video/audio clip updates both automatically.\n"
             "2. **Studio-to-Timeline Bridge**: Call `studio_shots_to_timeline({action: 'append'|'insert'|'replace_outdated'|'sync_status'})` to place AI Studio storyboard takes onto the timeline in one atomic Undo transaction while preserving `studio_shot_id`/`studio_take_id` lineage and existing effects/keyframes on updates.\n"
             "3. **Atomic Multi-Step Edits**: Group compound timeline + studio mutations inside `batch_edit` so any failure rolls back both EditorModel and StudioModel cleanly.\n"
             "4. **Visual & Quantitative QA**: Inspect frames via `view_contact_sheet` / `look_at_media` and run `verify_export_qa` before final delivery.\n"
             "5. **AI Engine Management**: Use `manage_engine(action='status')` to inspect external Tela & model packs; large downloads (>5 GB default) or unaccepted upstream licenses always return `PENDING_USER_CONFIRMATION` for explicit user approval.\n"}
        };
    }
    if (uri == "directcut://tools/groups") {
        return {
            {"uri", uri},
            {"mimeType", "application/json"},
            {"text", build_groups_resource_payload().dump(2)}
        };
    }

    // Normalize directcut://skills/... -> directstudio://skills/... for static skill playbooks
    std::string ds_uri;
    if (uri.rfind("directcut://skills/", 0) == 0) {
        ds_uri = "directstudio://" + uri.substr(std::string("directcut://").size());
    } else if (uri.rfind("directstudio://skills/", 0) == 0) {
        ds_uri = uri;
    }

    if (!ds_uri.empty()) {
        // Static markdown docs do not need any live StudioProject state — read via clean inline texts
        if (ds_uri == "directstudio://skills/director") {
            return {
                {"uri", uri},
                {"mimeType", "text/markdown"},
                {"text",
                 "# DirectCut AI Studio Director & H3 Compilation Protocol\n\n"
                 "1. **CFG=1.0 Positive Grammar**: MiniMax H3 uses CFG=1.0 without negative prompt slots. Never write `no music`, `without blur`, or `no subtitle`; describe quiet diegetic room tone and crisp focus positively.\n"
                 "2. **Frame Grid & 32px Alignment**: H3 frames auto-snap to `17k + 5` inside `[5, 362]` (2s=56f, 3s=73f, 5s=124f, 8s=192f, 10s=243f, 15s=362f). Width and height must be multiples of 32.\n"
                 "3. **3-Card Disciplines**: Always import or generate clean reference cards (`character`, `prop`, `scene`) or `.safetensors` `refmod` before batch rendering.\n"
                 "4. **Cross-Shot Continuity (`cutToNext`)**: Pair consecutive shots sharing the same `sceneTag` with `{kind: 'action'|'reaction', leadOut, nextFrame, match}` (English, <= 24 words each).\n"
                 "5. **Pre-Flight Audit Before GPU**: Run `project_health_check({scope: 'studio'})` or `lint_h3_prompt({scope: 'project'})` and inspect `view_contact_sheet({source: 'continuity_strip'})` before `batch_render_shots`.\n"}
            };
        }
        if (ds_uri == "directstudio://skills/short-drama") {
            return {
                {"uri", uri},
                {"mimeType", "text/markdown"},
                {"text",
                 "# DirectCut Vertical Short-Drama & Motion Comic Playbook\n\n"
                 "- **3-Second Opening Hook**: Use `9:16` (`544x960` draft -> `1088x1920` refine or `768p`), `2s–3s` (`56f–73f`) punchy cuts with clear foreground subject framing.\n"
                 "- **Clean Natural Optical Baseline**: Prefer soft daylight / Morandi palettes, matte skin texture, and balanced key-to-fill ratios rather than crushed shadows or over-saturated templates.\n"
                 "- **Incremental Fingerprints**: Keep `reuseUnchanged: true` during `batch_render_shots`, then send verified takes directly to the editing timeline via `studio_shots_to_timeline`.\n"}
            };
        }
        if (ds_uri == "directstudio://skills/drama-byoa") {
            return {
                {"uri", uri},
                {"mimeType", "text/markdown"},
                {"text",
                 "# DirectCut v2.0 Native BYOA Short-Drama Director SOP\n\n"
                 "Designed for headless coding agents (**GPT-6.3 Astra / Codex**, **Claude Code**, **DeepSeek DSH**, **Antigravity**, **WorkBuddy**, **OpenCode**, **Cursor**):\n\n"
                 "1. **Check Engine**: Call `manage_engine({action: 'status'})` first.\n"
                 "2. **One-Shot DAG Setup**: Call `build_drama_workflow` to atomically initialize 3-card assets, storyboard shots (with `speaker` & `dialogue`), infinite canvas layout, and initial subtitles.\n"
                 "3. **3-Card Painting & Editing**: Render character/prop/scene stills via `generate_asset_image` (`ideogram_4_6` or `h3_image`), then inspect with `look_at_media({asset_id, include_image: true})`.\n"
                 "4. **Voiceover & Lip-Sync**: Call `generate_speech({action: 'synthesize', engine: 'indextts'|'voxcpm2'|'auto', text, speaker, shot_id})` followed by `apply_lip_sync`.\n"
                 "5. **Bridge to Timeline & Master**: Send approved takes straight to the editing timeline with `studio_shots_to_timeline`, polish with WGSL FX / captions / audio mastering, verify via `verify_export_qa`, and deliver via `export`.\n"}
            };
        }
        if (ds_uri == "directstudio://skills/motion2va") {
            return {
                {"uri", uri},
                {"mimeType", "text/markdown"},
                {"text",
                 "# DirectCut Motion2VA Dual-Route Guide\n\n"
                 "- **OmniRef Motion (`omniref_motion`)**: Feeds the driving clip via `--ref <video>:0.25mp` and supports `--audio forced` (for singing/dialogue lip-sync) plus `--ref-cache dna`.\n"
                 "- **Fun ControlNet Union (`controlnet_canny`)**: Auto-extracts a resolution-matched Canny contour MP4 via FFmpeg and applies `--controlnet <path>:<strength>:0.0:<endPct>` (`0.90 / 0.65` default) for choreography and martial arts transfer.\n"}
            };
        }
        if (ds_uri == "directstudio://skills/upscaler") {
            return {
                {"uri", uri},
                {"mimeType", "text/markdown"},
                {"text",
                 "# DirectCut RelayVSR & SeedVR2 Routing\n\n"
                 "- **Draft -> Refine**: Keep `balanced_latent_up` (`minimax_h3_latent_upscaler_3d`, ~0.89s, zero deload) as default Pass-2.\n"
                 "- **RelayVSR (`relayvsr_x2` / `relayvsr_x4`)**: Ultra-fast real-time pixel upscaling for clean 2D/video previews (`interval=15` default, `49` ultra-fast).\n"
                 "- **SeedVR2 (`seedvr2_7b` / `seedvr2_7b_sharp`)**: High-detail diffusion restoration with `:color-fix=lab` (or `wavelet`). Always run upscaling through isolated CLI workers (`upscale_media`) rather than inside `tela serve`.\n"}
            };
        }
    }

    return nullptr;
}

nlohmann::json McpEngine::jsonrpc_error(const nlohmann::json& id, int code, const std::string& message) {
    return {
        {"jsonrpc", "2.0"},
        {"id", id.is_null() ? nlohmann::json(nullptr) : id},
        {"error", {{"code", code}, {"message", message}}}
    };
}

nlohmann::json McpEngine::tool_failure(const std::string& message) {
    return {
        {"content", nlohmann::json::array({{{"type", "text"}, {"text", message}}})},
        {"isError", true}
    };
}

bool McpEngine::opens_editor(const std::string& method) {
    return method == "tools/call";
}

std::optional<nlohmann::json> McpEngine::handle_handshake(const nlohmann::json& req, const DispatchOptions& opts) {
    static const std::vector<std::string> kVersions = {"2025-06-18", "2025-03-26", "2024-11-05"};
    const nlohmann::json id = req.contains("id") ? req["id"] : nlohmann::json(nullptr);
    const std::string method = req.value("method", "");
    const nlohmann::json params = (req.contains("params") && req["params"].is_object())
        ? req["params"] : nlohmann::json::object();

    auto ok = [&](nlohmann::json result) -> nlohmann::json {
        return {{"jsonrpc", "2.0"}, {"id", id}, {"result", std::move(result)}};
    };

    if (method == "initialize") {
        const std::string asked = params.value("protocolVersion", kVersions[0]);
        const bool supported = std::find(kVersions.begin(), kVersions.end(), asked) != kVersions.end();
        return ok({
            {"protocolVersion", supported ? asked : kVersions[0]},
            {"capabilities", {
                {"tools", {{"listChanged", true}}},
                {"resources", {{"subscribe", false}, {"listChanged", false}}}
            }},
            {"serverInfo", {{"name", "DirectCut"}, {"title", "DirectCut"}, {"version", mcp_ssot::kSsotVersion}}},
            {"instructions", instructions()}
        });
    }
    if (method == "ping") return ok(nlohmann::json::object());
    if (method == "tools/list") {
        std::string groups_csv;
        if (params.contains("groups") && params["groups"].is_string()) {
            groups_csv = trim_ascii_s(params["groups"].get<std::string>());
        }
        if (groups_csv.empty()) {
            groups_csv = trim_ascii_s(opts.groups_query);
        }
        if (groups_csv.empty()) {
            groups_csv = trim_ascii_s(get_env_str_s("DIRECTCUT_MCP_GROUPS"));
        }
        // In offline static handshake without explicit filter, expose edit+media+export+system (104) unless groups=all
        if (groups_csv.empty()) {
            groups_csv = "edit,media,export,system";
        }
        bool inc_aliases = opts.include_aliases;
        if (!inc_aliases && params.contains("include_aliases") && params["include_aliases"].is_boolean()) {
            inc_aliases = params["include_aliases"].get<bool>();
        }
        bool compact = opts.compact;
        if (!compact && params.contains("compact") && params["compact"].is_boolean()) {
            compact = params["compact"].get<bool>();
        }
        return ok({{"tools", tool_definitions_filtered(groups_csv, inc_aliases, compact)}});
    }
    if (method == "resources/list") return ok({{"resources", resource_definitions()}});
    if (method == "resources/read") {
        const std::string uri = params.value("uri", "");
        if (uri.empty()) {
            return jsonrpc_error(id, -32602, "resources/read requires params.uri");
        }
        nlohmann::json doc = read_static_resource(uri);
        if (!doc.is_null()) {
            return ok({{"contents", nlohmann::json::array({std::move(doc)})}});
        }
        if (uri == "directcut://project/current/state" || uri == "directstudio://project/current/state") {
            const nlohmann::json empty_state = {
                {"mode", "offline_handshake"},
                {"studioLoaded", false},
                {"note", "Open DirectCut Desktop or run --mcp-serve for live project state."}
            };
            return ok({{"contents", nlohmann::json::array({{{"uri", uri}, {"mimeType", "application/json"}, {"text", empty_state.dump(2)}}})}});
        }
        if (uri == "directcut://project/current/canvas" || uri == "directstudio://project/current/canvas") {
            const nlohmann::json empty_canvas = {
                {"mode", "offline_handshake"},
                {"studioLoaded", false},
                {"canvas", {{"revision", 0}, {"nodes", nlohmann::json::array()}, {"edges", nlohmann::json::array()}}},
                {"subtitles", nlohmann::json::array()}
            };
            return ok({{"contents", nlohmann::json::array({{{"uri", uri}, {"mimeType", "application/json"}, {"text", empty_canvas.dump(2)}}})}});
        }
        return jsonrpc_error(id, -32002, "Resource not found: " + uri);
    }
    if (method == "resources/templates/list") return ok({{"resourceTemplates", nlohmann::json::array()}});
    if (method == "prompts/list") return ok({{"prompts", nlohmann::json::array()}});
    return std::nullopt;
}

} // namespace directcut
