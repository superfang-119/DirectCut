// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_features.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <unordered_map>
#include <unordered_set>

#include "directcut/room_io.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace directstudio {

nlohmann::json audit_canvas_project(
    const StudioProject& proj,
    const std::vector<std::string>& audit_node_ids,
    bool probe_media) {
    nlohmann::json findings = nlohmann::json::array();
    int error_count = 0;
    int warning_count = 0;
    auto add_finding = [&](const char* code, const char* severity, const char* message_key,
                           const StudioCanvasNode* node, const StudioCanvasEdge* edge,
                           const StudioShot* shot, nlohmann::json params,
                           nlohmann::json fix = nullptr) {
        nlohmann::json finding{
            {"code", code}, {"severity", severity}, {"messageKey", message_key},
            {"params", std::move(params)}
        };
        if (node) finding["nodeId"] = node->id;
        if (edge) finding["edgeId"] = edge->id;
        if (shot) finding["shotId"] = shot->id;
        if (!fix.is_null()) finding["fix"] = std::move(fix);
        findings.push_back(std::move(finding));
        if (std::string(severity) == "error") ++error_count;
        else ++warning_count;
    };

    std::unordered_map<std::string, const StudioCanvasNode*> nodes;
    std::unordered_map<std::string, const StudioAsset*> assets;
    std::unordered_map<std::string, const StudioShot*> shots;
    for (const auto& node : proj.canvas.nodes) nodes[node.id] = &node;
    for (const auto& asset : proj.assets) assets[asset.id] = &asset;
    for (const auto& shot : proj.shots) shots[shot.id] = &shot;
    const std::unordered_set<std::string> selected(audit_node_ids.begin(), audit_node_ids.end());
    auto is_selected = [&](const std::string& node_id) { return selected.empty() || selected.count(node_id) > 0; };

    for (const auto& edge : proj.canvas.edges) {
        if (!is_selected(edge.from_node_id) && !is_selected(edge.to_node_id)) continue;
        const bool missing_from = nodes.count(edge.from_node_id) == 0;
        const bool missing_to = nodes.count(edge.to_node_id) == 0;
        if (missing_from || missing_to) {
            add_finding("dangling_edge", "error", "canvasAuditDanglingEdge", nullptr, &edge, nullptr,
                        {{"fromNodeId", edge.from_node_id}, {"toNodeId", edge.to_node_id}},
                        {{"kind", "disconnect_edge"}});
        }
    }

    std::unordered_map<std::string, std::vector<std::string>> adjacency;
    std::unordered_map<std::string, std::vector<const StudioCanvasEdge*>> incoming;
    for (const auto& edge : proj.canvas.edges) {
        adjacency[edge.from_node_id].push_back(edge.to_node_id);
        incoming[edge.to_node_id].push_back(&edge);
    }
    std::unordered_map<std::string, int> visit_state;
    std::unordered_set<std::string> reported_cycles;
    auto visit = [&](auto&& self, const std::string& id) -> void {
        visit_state[id] = 1;
        for (const auto& next : adjacency[id]) {
            if (visit_state[next] == 1 && reported_cycles.insert(id + "->" + next).second) {
                const auto edge_it = std::find_if(proj.canvas.edges.begin(), proj.canvas.edges.end(), [&](const auto& edge) {
                    return edge.from_node_id == id && edge.to_node_id == next;
                });
                add_finding("cycle_detected", "error", "canvasAuditCycle", nodes.count(id) ? nodes[id] : nullptr,
                            edge_it != proj.canvas.edges.end() ? &*edge_it : nullptr, nullptr,
                            {{"fromNodeId", id}, {"toNodeId", next}});
            }
            if (visit_state[next] == 0) self(self, next);
        }
        visit_state[id] = 2;
    };
    for (const auto& [id, node] : nodes) {
        (void)node;
        if (visit_state[id] == 0) visit(visit, id);
    }

    std::unordered_set<std::string> reachable_to_export;
    if (nodes.count("node_export_master")) {
        std::vector<std::string> queue{"node_export_master"};
        reachable_to_export.insert("node_export_master");
        for (size_t i = 0; i < queue.size(); ++i) {
            for (const auto* edge : incoming[queue[i]]) {
                if (reachable_to_export.insert(edge->from_node_id).second) queue.push_back(edge->from_node_id);
            }
        }
    }
    std::unordered_set<std::string> main_shot_nodes;
    std::unordered_set<std::string> alt_shot_nodes;
    for (const auto& node : proj.canvas.nodes) {
        if (node.kind != "shot") continue;
        const bool explicit_alt = node.data.value("isAltBranch", false) || node.data.value("branch", "") == "B" ||
                                  (node.label.size() >= 3 && node.label.compare(node.label.size() - 3, 3, "[B]") == 0);
        if (explicit_alt) alt_shot_nodes.insert(node.id);
        else if (reachable_to_export.empty() || reachable_to_export.count(node.id)) main_shot_nodes.insert(node.id);
        else alt_shot_nodes.insert(node.id);
    }
    if (main_shot_nodes.empty() && !alt_shot_nodes.empty()) {
        for (const auto& node : proj.canvas.nodes) {
            if (node.kind == "shot" && !node.data.value("isAltBranch", false) && node.data.value("branch", "") != "B") {
                main_shot_nodes.insert(node.id);
                alt_shot_nodes.erase(node.id);
            }
        }
    }

    const std::unordered_map<std::string, std::unordered_set<std::string>> capabilities{
        {"h3_fl2va", {"t2va", "i2va", "fl2va", "ref2va"}},
        {"fasth3_omniref", {"t2va", "i2va", "fl2va", "ref2va", "motion2va"}},
        {"pi_h3_1_5_4step", {"t2va", "i2va", "fl2va", "ref2va", "motion2va"}},
        {"anyflow2_ref2va", {"ref2va", "i2va"}},
        {"anyflow2_t2va", {"t2va"}},
        {"pika_h3_flex", {"t2va", "i2va", "fl2va", "ref2va"}},
        {"lightx2v_turbo", {"ref2va", "i2va"}},
        {"codec_opsd_ref2va", {"ref2va", "i2va"}},
        {"viggle_swap", {"motion2va", "ref2va"}}
    };
    std::unordered_set<std::string> probed_paths;
    double main_duration = 0.0;
    nlohmann::json duration_by_act = nlohmann::json::object();

    for (const auto& node : proj.canvas.nodes) {
        if (!is_selected(node.id)) continue;
        if (node.kind != "shot") {
            if ((node.kind == "character" || node.kind == "scene" || node.kind == "prop" || node.kind == "voice") &&
                !node.ref_id.empty() && assets.count(node.ref_id) == 0) {
                add_finding("missing_reference", "error", "canvasAuditMissingAsset", &node, nullptr, nullptr,
                            {{"assetId", node.ref_id}}, {{"kind", "select_asset"}});
            }
            continue;
        }
        const auto shot_it = shots.find(node.ref_id);
        if (shot_it == shots.end()) {
            add_finding("missing_reference", "error", "canvasAuditMissingShot", &node, nullptr, nullptr,
                        {{"shotId", node.ref_id}});
            continue;
        }
        const auto* shot = shot_it->second;
        const StudioShot shot_for_refs = apply_consistency_lock_to_shot(*shot, proj);
        const auto& incoming_edges = incoming[node.id];
        const bool has_visual_in = std::any_of(incoming_edges.begin(), incoming_edges.end(), [&](const auto* edge) {
            const auto source = nodes.find(edge->from_node_id);
            if (edge->port == "first_frame" || edge->port == "ref") return true;
            return source != nodes.end() && (source->second->kind == "character" || source->second->kind == "scene" || source->second->kind == "prop" || source->second->kind == "stage3d");
        });
        const bool has_motion_in = std::any_of(incoming_edges.begin(), incoming_edges.end(), [](const auto* edge) { return edge->port == "motion"; });
        if ((shot->mode == ShotMode::I2VA || shot->mode == ShotMode::FL2VA) && !shot->first_frame_asset_id && !has_visual_in) {
            add_finding("missing_reference", "error", "canvasAuditMissingFirstFrame", &node, nullptr, shot, {}, {{"kind", "select_asset"}});
        }
        if (shot->mode == ShotMode::Ref2VA && shot_for_refs.refs.empty() && !has_visual_in) {
            add_finding("missing_reference", "error", "canvasAuditMissingRefs", &node, nullptr, shot, {}, {{"kind", "select_asset"}});
        }
        if (shot->mode == ShotMode::Motion2VA && !shot->motion_video_asset_id && shot->motion_video_path.empty() && !has_motion_in) {
            add_finding("missing_reference", "error", "canvasAuditMissingMotion", &node, nullptr, shot, {}, {{"kind", "select_asset"}});
        }

        const auto reference_preview = preview_consistency_lock({{"shotId", shot->id}}, proj);
        if (reference_preview.contains("referenceBudget") &&
            !reference_preview.at("referenceBudget").value("ok", true)) {
            add_finding("reference_budget_exceeded", "error", "canvasAuditReferenceBudget", &node, nullptr, shot,
                        reference_preview.at("referenceBudget"));
        }
        for (const auto& finding : shot_for_refs.extra_fields.value("characterResolutionFindings", nlohmann::json::array())) {
            if (finding.value("severity", "error") == "error") {
                add_finding(finding.value("code", "character_reference_error").c_str(), "error", "canvasAuditCharacterReference",
                            &node, nullptr, shot, finding);
            }
        }

        std::vector<std::string> asset_ids;
        for (const auto& ref : shot_for_refs.refs) asset_ids.push_back(ref.asset_id);
        if (shot->first_frame_asset_id) asset_ids.push_back(*shot->first_frame_asset_id);
        if (shot->last_frame_asset_id) asset_ids.push_back(*shot->last_frame_asset_id);
        if (shot->motion_video_asset_id) asset_ids.push_back(*shot->motion_video_asset_id);
        for (const auto& asset_id : asset_ids) {
            const auto asset_it = assets.find(asset_id);
            if (asset_it == assets.end()) {
                add_finding("missing_reference", "error", "canvasAuditMissingAsset", &node, nullptr, shot,
                            {{"assetId", asset_id}}, {{"kind", "select_asset"}});
                continue;
            }
            if (asset_it->second->refmod_path.has_value() && !asset_it->second->refmod_path->empty()) {
                const std::string& refmod_path = *asset_it->second->refmod_path;
                std::error_code refmod_ec;
                if (!fs::exists(directcut::utf8_to_path(refmod_path), refmod_ec)) {
                    add_finding("media_missing", "error", "canvasAuditMediaMissing", &node, nullptr, shot,
                                {{"assetId", asset_id}, {"path", refmod_path}, {"kind", "refmod"}}, {{"kind", "select_asset"}});
                }
            }
            const auto& path = asset_it->second->file_path;
            if (path.empty() || !probed_paths.insert(path).second) continue;
            std::error_code ec;
            if (!fs::exists(directcut::utf8_to_path(path), ec)) {
                add_finding("media_missing", "error", "canvasAuditMediaMissing", &node, nullptr, shot,
                            {{"assetId", asset_id}, {"path", path}}, {{"kind", "select_asset"}});
            } else if (probe_media) {
                const auto pb = probe_media_file(path, false);
                if (!pb.ok) {
                    add_finding("media_unreadable", "error", "canvasAuditMediaUnreadable", &node, nullptr, shot,
                                {{"assetId", asset_id}, {"path", path}, {"error", pb.error}}, {{"kind", "select_asset"}});
                } else {
                    const bool is_frame = (shot->first_frame_asset_id && asset_id == *shot->first_frame_asset_id) ||
                                          (shot->last_frame_asset_id && asset_id == *shot->last_frame_asset_id);
                    const bool is_motion = shot->motion_video_asset_id && asset_id == *shot->motion_video_asset_id;
                    const bool is_image_ref = std::any_of(shot_for_refs.refs.begin(), shot_for_refs.refs.end(), [&](const auto& ref) {
                        return ref.asset_id == asset_id && ref.role == "ref";
                    });
                    if (is_frame || is_motion || is_image_ref) {
                        const auto expected = is_motion ? ReferenceMediaKind::Video : ReferenceMediaKind::Image;
                        std::string type_error;
                        if (!validate_reference_media_kind(path, expected, type_error)) {
                            add_finding("incompatible_reference_type", "error", "canvasAuditIncompatibleReferenceType", &node, nullptr, shot,
                                        {{"assetId", asset_id}, {"path", path}, {"required", is_motion ? "video" : "image"}, {"error", type_error}},
                                        {{"kind", "select_asset"}});
                        }
                    }
                }
            }
        }
        if (!shot->motion_video_path.empty() && probed_paths.insert(shot->motion_video_path).second) {
            std::error_code ec;
            if (!fs::exists(directcut::utf8_to_path(shot->motion_video_path), ec)) {
                add_finding("media_missing", "error", "canvasAuditMediaMissing", &node, nullptr, shot,
                            {{"path", shot->motion_video_path}}, {{"kind", "select_asset"}});
            } else if (probe_media) {
                const auto pb = probe_media_file(shot->motion_video_path, false);
                if (!pb.ok) {
                    add_finding("media_unreadable", "error", "canvasAuditMediaUnreadable", &node, nullptr, shot,
                                {{"path", shot->motion_video_path}, {"error", pb.error}}, {{"kind", "select_asset"}});
                } else {
                    std::string type_error;
                    if (!validate_reference_media_kind(shot->motion_video_path, ReferenceMediaKind::Video, type_error)) {
                        add_finding("incompatible_reference_type", "error", "canvasAuditIncompatibleReferenceType", &node, nullptr, shot,
                                    {{"path", shot->motion_video_path}, {"required", "video"}, {"error", type_error}},
                                    {{"kind", "select_asset"}});
                    }
                }
            }
        }

        const std::string engine = shot->video_engine.empty() ? "auto" : shot->video_engine;
        const std::string mode = to_string(shot->mode);
        const auto capability = capabilities.find(engine);
        if (capability != capabilities.end() && capability->second.count(mode) == 0) {
            add_finding("incompatible_model_mode", "error", "canvasAuditIncompatibleEngine", &node, nullptr, shot,
                        {{"engine", engine}, {"mode", mode}}, {{"kind", "use_auto_engine"}});
        }
        if (shot->width > 0 && shot->height > 0 && proj.target_width > 0 && proj.target_height > 0 &&
            static_cast<int64_t>(shot->width) * proj.target_height != static_cast<int64_t>(shot->height) * proj.target_width) {
            add_finding("aspect_ratio_mismatch", "warning", "canvasAuditAspectRatio", &node, nullptr, shot,
                        {{"shotWidth", shot->width}, {"shotHeight", shot->height},
                         {"projectWidth", proj.target_width}, {"projectHeight", proj.target_height}},
                        {{"kind", "unify_aspect_ratio"}});
        }
        if (shot->mode != ShotMode::Image && (shot->frames <= 0 || !std::isfinite(shot->fps) || shot->fps <= 0.0)) {
            add_finding("duration_mismatch", "error", "canvasAuditDuration", &node, nullptr, shot,
                        {{"frames", shot->frames}, {"fps", shot->fps}});
        } else if (shot->mode != ShotMode::Image && main_shot_nodes.count(node.id)) {
            const double duration = static_cast<double>(shot->frames) / shot->fps;
            main_duration += duration;
            const std::string act_id = shot->extra_fields.value("actId", "main");
            duration_by_act[act_id] = duration_by_act.value(act_id, 0.0) + duration;
        }
    }

    return {
        {"revision", proj.canvas.revision},
        {"findings", std::move(findings)},
        {"errorCount", error_count},
        {"warningCount", warning_count},
        {"mainDurationSec", main_duration},
        {"durationByAct", std::move(duration_by_act)}
    };
}

} // namespace directstudio
