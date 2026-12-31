// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_model.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <random>
#include <set>
#include <unordered_map>
#include <unordered_set>
#include <utility>

#include "directcut/room_io.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_features.hpp"

namespace directstudio {

StudioModel::StudioModel(StudioProject initial) : project_(std::move(initial)) {
    project_.sanitize();
}

void StudioModel::reset(StudioProject next, std::string path) {
    next.sanitize();
    project_ = std::move(next);
    file_path_ = std::move(path);
    undo_stack_.clear();
    redo_stack_.clear();
    tx_snapshot_.reset();
    tx_mutated_ = false;
}

void StudioModel::push_undo_snapshot() {
    if (tx_snapshot_.has_value()) {
        tx_mutated_ = true;
        return;
    }
    undo_stack_.push_back(project_);
    if (undo_stack_.size() > kMaxUndoSteps) {
        undo_stack_.erase(undo_stack_.begin());
    }
    redo_stack_.clear();
}

bool StudioModel::undo() {
    if (undo_stack_.empty()) return false;
    redo_stack_.push_back(project_);
    if (redo_stack_.size() > kMaxUndoSteps) {
        redo_stack_.erase(redo_stack_.begin());
    }
    project_ = std::move(undo_stack_.back());
    undo_stack_.pop_back();
    return true;
}

bool StudioModel::redo() {
    if (redo_stack_.empty()) return false;
    undo_stack_.push_back(project_);
    if (undo_stack_.size() > kMaxUndoSteps) {
        undo_stack_.erase(undo_stack_.begin());
    }
    project_ = std::move(redo_stack_.back());
    redo_stack_.pop_back();
    return true;
}

void StudioModel::begin_transaction(const std::string& label) {
    (void)label;
    tx_snapshot_ = project_;
    tx_mutated_ = false;
}

void StudioModel::commit_transaction() {
    if (!tx_snapshot_.has_value()) return;
    if (tx_mutated_) {
        undo_stack_.push_back(std::move(*tx_snapshot_));
        if (undo_stack_.size() > kMaxUndoSteps) {
            undo_stack_.erase(undo_stack_.begin());
        }
        redo_stack_.clear();
    }
    tx_snapshot_.reset();
    tx_mutated_ = false;
}

bool StudioModel::rollback_transaction() {
    if (!tx_snapshot_.has_value()) return false;
    project_ = std::move(*tx_snapshot_);
    tx_snapshot_.reset();
    tx_mutated_ = false;
    return true;
}

std::string StudioModel::next_shot_code() const {
    int max_n = 0;
    for (const auto& s : project_.shots) {
        if (s.code.size() >= 2 && (s.code[0] == 'S' || s.code[0] == 's')) {
            try {
                max_n = std::max(max_n, std::stoi(s.code.substr(1)));
            } catch (...) {
            }
        }
    }
    const int next = std::max(max_n + 1, static_cast<int>(project_.shots.size()) + 1);
    std::string num = std::to_string(next);
    if (num.size() == 1) num = "0" + num;
    return "S" + num;
}

std::string StudioModel::add_asset(StudioAsset asset) {
    push_undo_snapshot();
    if (asset.id.empty()) asset.id = directcut::generate_uuid();
    const std::string id = asset.id;
    project_.assets.push_back(std::move(asset));
    return id;
}

bool StudioModel::update_asset(const std::string& asset_id, const nlohmann::json& patch) {
    StudioAsset* a = project_.find_asset_mut(asset_id);
    if (!a || !patch.is_object()) return false;
    push_undo_snapshot();
    if (patch.contains("name") && patch.at("name").is_string()) a->name = patch.at("name").get<std::string>();
    if (patch.contains("filePath") && patch.at("filePath").is_string()) a->file_path = patch.at("filePath").get<std::string>();
    if (patch.contains("refmodPath") && patch.at("refmodPath").is_string()) a->refmod_path = patch.at("refmodPath").get<std::string>();
    if (patch.contains("prompt") && patch.at("prompt").is_string()) a->prompt = patch.at("prompt").get<std::string>();
    if (patch.contains("tags") && patch.at("tags").is_array()) a->tags = patch.at("tags").get<std::vector<std::string>>();
    if (patch.contains("kind") && patch.at("kind").is_string()) {
        if (auto k = parse_asset_kind(patch.at("kind").get<std::string>())) a->kind = *k;
    }
    return true;
}

bool StudioModel::delete_asset(const std::string& asset_id) {
    auto it = std::find_if(project_.assets.begin(), project_.assets.end(), [&](const StudioAsset& a) {
        return a.id == asset_id;
    });
    if (it == project_.assets.end()) return false;
    push_undo_snapshot();
    project_.assets.erase(it);
    for (auto& s : project_.shots) {
        if (s.first_frame_asset_id == asset_id) s.first_frame_asset_id.reset();
        if (s.last_frame_asset_id == asset_id)  s.last_frame_asset_id.reset();
        if (s.motion_video_asset_id == asset_id) s.motion_video_asset_id.reset();
        s.refs.erase(std::remove_if(s.refs.begin(), s.refs.end(), [&](const ShotRefBinding& r) {
            return r.asset_id == asset_id;
        }), s.refs.end());
    }
    return true;
}

std::string StudioModel::add_shot(StudioShot shot, int insert_index) {
    push_undo_snapshot();
    if (shot.id.empty()) shot.id = directcut::generate_uuid();
    if (shot.code.empty()) shot.code = next_shot_code();
    const std::string id = shot.id;
    if (insert_index < 0 || insert_index >= static_cast<int>(project_.shots.size())) {
        project_.shots.push_back(std::move(shot));
    } else {
        project_.shots.insert(project_.shots.begin() + insert_index, std::move(shot));
    }
    project_.sanitize();
    return id;
}

bool StudioModel::update_shot(const std::string& shot_id, const nlohmann::json& patch) {
    StudioShot* s = project_.find_shot_mut(shot_id);
    if (!s || !patch.is_object()) return false;
    push_undo_snapshot();
    if (patch.contains("code") && patch.at("code").is_string())   s->code = patch.at("code").get<std::string>();
    if (patch.contains("title") && patch.at("title").is_string()) s->title = patch.at("title").get<std::string>();
    if (patch.contains("prompt") && patch.at("prompt").is_string()) s->prompt = patch.at("prompt").get<std::string>();
    if (patch.contains("audioPrompt") && patch.at("audioPrompt").is_string()) s->audio_prompt = patch.at("audioPrompt").get<std::string>();
    if (patch.contains("speaker") && patch.at("speaker").is_string()) s->speaker = patch.at("speaker").get<std::string>();
    if (patch.contains("dialogue") && patch.at("dialogue").is_string()) s->dialogue = patch.at("dialogue").get<std::string>();
    if (patch.contains("mode") && patch.at("mode").is_string()) {
        if (auto m = parse_shot_mode(patch.at("mode").get<std::string>())) s->mode = *m;
    }
    if (patch.contains("preferredTier") && patch.at("preferredTier").is_string()) {
        if (auto t = parse_quality_tier(patch.at("preferredTier").get<std::string>())) s->preferred_tier = *t;
    }
    if (patch.contains("width") && patch.at("width").is_number_integer())   s->width = patch.at("width").get<int>();
    if (patch.contains("height") && patch.at("height").is_number_integer()) s->height = patch.at("height").get<int>();
    if (patch.contains("videoResolution") && patch.at("videoResolution").is_string()) {
        s->video_resolution = patch.at("videoResolution").get<std::string>();
    }
    if (patch.contains("videoAspectRatio") && patch.at("videoAspectRatio").is_string()) {
        s->video_aspect_ratio = patch.at("videoAspectRatio").get<std::string>();
    }
    if ((patch.contains("videoResolution") || patch.contains("videoAspectRatio")) &&
        !patch.contains("width") && !patch.contains("height") &&
        s->video_resolution != "custom" && s->mode != ShotMode::Image) {
        const auto dims = resolve_video_preset_dims(s->video_resolution, s->video_aspect_ratio);
        s->width = dims.first;
        s->height = dims.second;
    }
    if (patch.contains("frames") && patch.at("frames").is_number_integer()) s->frames = patch.at("frames").get<int>();
    if (patch.contains("fps") && patch.at("fps").is_number())               s->fps = patch.at("fps").get<double>();
    if (patch.contains("durationSec") && patch.at("durationSec").is_number() && !patch.contains("frames")) {
        s->frames = frames_from_duration_sec(patch.at("durationSec").get<double>(), s->fps);
    }
    if (patch.contains("steps") && patch.at("steps").is_number_integer())   s->steps = patch.at("steps").get<int>();
    if (patch.contains("seed") && patch.at("seed").is_number_integer())     s->seed = patch.at("seed").get<int64_t>();
    if (patch.contains("spark") && patch.at("spark").is_boolean())          s->spark = patch.at("spark").get<bool>();
    if (patch.contains("generateAudio") && patch.at("generateAudio").is_boolean()) s->generate_audio = patch.at("generateAudio").get<bool>();
    if (patch.contains("dials") && patch.at("dials").is_array())            s->dials = patch.at("dials").get<std::vector<std::string>>();
    if (patch.contains("sceneTag") && patch.at("sceneTag").is_string())    s->scene_tag = patch.at("sceneTag").get<std::string>();
    if (patch.contains("cutToNext")) {
        const auto& c = patch.at("cutToNext");
        if (c.is_null()) {
            s->cut_to_next = {};
        } else if (c.is_object()) {
            const std::string k = c.value("kind", s->cut_to_next.kind);
            if (k.empty()) {
                s->cut_to_next = {};
            } else {
                if (k == "action" || k == "reaction") s->cut_to_next.kind = k;
                if (c.contains("leadOut") && c.at("leadOut").is_string()) s->cut_to_next.lead_out = c.at("leadOut").get<std::string>();
                if (c.contains("nextFrame") && c.at("nextFrame").is_string()) s->cut_to_next.next_frame = c.at("nextFrame").get<std::string>();
                if (c.contains("match") && c.at("match").is_string()) s->cut_to_next.match = c.at("match").get<std::string>();
            }
        }
    }
    if (patch.contains("notes") && patch.at("notes").is_string())           s->notes = patch.at("notes").get<std::string>();
    if (patch.contains("imageModel") && patch.at("imageModel").is_string()) s->image_model = patch.at("imageModel").get<std::string>();
    if (patch.contains("customCheckpoint") && patch.at("customCheckpoint").is_string()) s->custom_checkpoint = patch.at("customCheckpoint").get<std::string>();
    if (patch.contains("loraPath") && patch.at("loraPath").is_string())     s->lora_path = patch.at("loraPath").get<std::string>();
    if (patch.contains("loraStrength") && patch.at("loraStrength").is_number()) s->lora_strength = patch.at("loraStrength").get<double>();
    if (patch.contains("sampler") && patch.at("sampler").is_string())       s->sampler = patch.at("sampler").get<std::string>();
    if (patch.contains("cfgScale") && patch.at("cfgScale").is_number())     s->cfg_scale = patch.at("cfgScale").get<double>();
    if (patch.contains("upscaleAfter") && patch.at("upscaleAfter").is_string()) s->upscale_after = patch.at("upscaleAfter").get<std::string>();
    if (patch.contains("firstFrameAssetId") && patch.at("firstFrameAssetId").is_string()) {
        const std::string v = patch.at("firstFrameAssetId").get<std::string>();
        if (v.empty()) s->first_frame_asset_id.reset();
        else s->first_frame_asset_id = v;
    }
    if (patch.contains("lastFrameAssetId") && patch.at("lastFrameAssetId").is_string()) {
        const std::string v = patch.at("lastFrameAssetId").get<std::string>();
        if (v.empty()) s->last_frame_asset_id.reset();
        else s->last_frame_asset_id = v;
    }
    if (patch.contains("motionVideoAssetId") && patch.at("motionVideoAssetId").is_string()) {
        const std::string v = patch.at("motionVideoAssetId").get<std::string>();
        if (v.empty()) s->motion_video_asset_id.reset();
        else s->motion_video_asset_id = v;
    }
    if (patch.contains("motionVideoPath") && patch.at("motionVideoPath").is_string()) {
        s->motion_video_path = patch.at("motionVideoPath").get<std::string>();
    }
    if (patch.contains("motionEngine") && patch.at("motionEngine").is_string()) {
        s->motion_engine = patch.at("motionEngine").get<std::string>();
    }
    if (patch.contains("motionStrength") && patch.at("motionStrength").is_number()) {
        s->motion_strength = std::clamp(patch.at("motionStrength").get<double>(), 0.1, 2.0);
    }
    if (patch.contains("motionEndPct") && patch.at("motionEndPct").is_number()) {
        s->motion_end_pct = std::clamp(patch.at("motionEndPct").get<double>(), 0.1, 1.0);
    }
    if (patch.contains("motionAudioMode") && patch.at("motionAudioMode").is_string()) {
        s->motion_audio_mode = patch.at("motionAudioMode").get<std::string>();
    }
    if (patch.contains("refCacheDna") && patch.at("refCacheDna").is_boolean()) {
        s->ref_cache_dna = patch.at("refCacheDna").get<bool>();
    }
    if (patch.contains("videoEngine") && patch.at("videoEngine").is_string()) {
        s->video_engine = patch.at("videoEngine").get<std::string>();
    }
    if (patch.contains("twoStageUpscaler") && patch.at("twoStageUpscaler").is_string()) {
        s->two_stage_upscaler = patch.at("twoStageUpscaler").get<std::string>();
    }
    if (patch.contains("viggleQuant") && patch.at("viggleQuant").is_string()) {
        s->viggle_quant = patch.at("viggleQuant").get<std::string>();
    }
    if (patch.contains("vigglePins") && patch.at("vigglePins").is_string()) {
        s->viggle_pins = patch.at("vigglePins").get<std::string>();
    }
    if (patch.contains("viggleMegapixels") && patch.at("viggleMegapixels").is_number()) {
        s->viggle_megapixels = std::clamp(patch.at("viggleMegapixels").get<double>(), 0.15, 0.85);
    }
    if (patch.contains("spectralMode") && patch.at("spectralMode").is_string()) {
        s->spectral_mode = patch.at("spectralMode").get<std::string>();
    }
    if (patch.contains("spectralSchedule") && patch.at("spectralSchedule").is_string()) {
        s->spectral_schedule = patch.at("spectralSchedule").get<std::string>();
    }
    const char* extra_key = patch.contains("extraFields") ? "extraFields"
                          : (patch.contains("extra_fields") ? "extra_fields" : nullptr);
    if (extra_key && patch.at(extra_key).is_object()) {
        if (!s->extra_fields.is_object()) s->extra_fields = nlohmann::json::object();
        const auto& ef = patch.at(extra_key);
        for (auto it = ef.begin(); it != ef.end(); ++it) {
            s->extra_fields[it.key()] = it.value();
        }
    }
    project_.sanitize();
    return true;
}

bool StudioModel::reorder_shots(const std::vector<std::string>& ordered_ids) {
    if (ordered_ids.empty()) return false;
    std::unordered_map<std::string, StudioShot> by_id;
    for (const auto& s : project_.shots) by_id[s.id] = s;
    std::vector<StudioShot> next;
    next.reserve(project_.shots.size());
    std::set<std::string> seen;
    for (const auto& id : ordered_ids) {
        auto it = by_id.find(id);
        if (it != by_id.end() && seen.insert(id).second) {
            next.push_back(it->second);
        }
    }
    for (const auto& s : project_.shots) {
        if (seen.insert(s.id).second) next.push_back(s);
    }
    if (next == project_.shots) return false;
    push_undo_snapshot();
    project_.shots = std::move(next);
    return true;
}

int StudioModel::delete_shots(const std::vector<std::string>& shot_ids) {
    std::set<std::string> targets(shot_ids.begin(), shot_ids.end());
    const size_t before = project_.shots.size();
    bool any = false;
    for (const auto& s : project_.shots) {
        if (targets.count(s.id)) {
            any = true;
            break;
        }
    }
    if (!any) return 0;
    push_undo_snapshot();
    project_.shots.erase(std::remove_if(project_.shots.begin(), project_.shots.end(), [&](const StudioShot& s) {
        return targets.count(s.id) > 0;
    }), project_.shots.end());
    return static_cast<int>(before - project_.shots.size());
}

bool StudioModel::bind_shot_refs(
    const std::string& shot_id,
    std::optional<std::string> first_frame_asset_id,
    std::optional<std::string> last_frame_asset_id,
    const std::vector<ShotRefBinding>& refs) {
    StudioShot* s = project_.find_shot_mut(shot_id);
    if (!s) return false;
    push_undo_snapshot();
    if (first_frame_asset_id.has_value()) {
        if (first_frame_asset_id->empty()) s->first_frame_asset_id.reset();
        else s->first_frame_asset_id = *first_frame_asset_id;
    }
    if (last_frame_asset_id.has_value()) {
        if (last_frame_asset_id->empty()) s->last_frame_asset_id.reset();
        else s->last_frame_asset_id = *last_frame_asset_id;
    }
    s->refs = refs;
    return true;
}

namespace {

void propagate_stale_downstream(
    StudioCanvasGraph& g,
    const std::vector<std::string>& seed_ids,
    const StudioProject* completed_filter_proj = nullptr,
    const std::string& reason = {}) {
    if (seed_ids.empty()) return;
    std::unordered_map<std::string, std::vector<std::string>> adj;
    for (const auto& e : g.edges) {
        adj[e.from_node_id].push_back(e.to_node_id);
    }
    std::unordered_map<std::string, StudioCanvasNode*> node_map;
    for (auto& n : g.nodes) {
        node_map[n.id] = &n;
    }
    std::unordered_set<std::string> seed_set(seed_ids.begin(), seed_ids.end());
    std::unordered_set<std::string> visited(seed_ids.begin(), seed_ids.end());
    std::queue<std::string> q;
    for (const auto& sid : seed_ids) q.push(sid);
    while (!q.empty()) {
        const std::string cur = q.front();
        q.pop();
        auto it = adj.find(cur);
        if (it == adj.end()) continue;
        for (const auto& nxt : it->second) {
            if (!visited.insert(nxt).second) continue;
            auto nit = node_map.find(nxt);
            if (nit != node_map.end() && !seed_set.count(nxt)) {
                StudioCanvasNode* node = nit->second;
                bool should_mark = true;
                if (completed_filter_proj != nullptr) {
                    if (node->kind == "shot") {
                        const auto* sh = completed_filter_proj->find_shot(node->ref_id);
                        const bool has_tk = (sh && sh->resolved_take() != nullptr) ||
                                            (node->data.is_object() && node->data.value("hasTake", false));
                        should_mark = has_tk;
                    } else if (node->kind == "export" || node->kind == "subtitle") {
                        should_mark = true;
                    } else {
                        should_mark = false;
                    }
                }
                if (should_mark) {
                    if (!node->data.is_object()) node->data = nlohmann::json::object();
                    node->data["stale"] = true;
                    if (!reason.empty()) node->data["staleReason"] = reason;
                }
            }
            q.push(nxt);
        }
    }
}

void clear_stale_nodes(StudioCanvasGraph& g, const std::vector<std::string>& node_ids) {
    if (node_ids.empty()) return;
    std::unordered_set<std::string> targets(node_ids.begin(), node_ids.end());
    for (auto& n : g.nodes) {
        if (!targets.count(n.id)) continue;
        if (!n.data.is_object()) n.data = nlohmann::json::object();
        n.data["stale"] = false;
        if (n.data.contains("staleReason")) n.data.erase("staleReason");
    }
}

} // namespace

std::string StudioModel::add_take(const std::string& shot_id, ShotTake take, bool set_active) {
    StudioShot* s = project_.find_shot_mut(shot_id);
    if (!s) return {};
    push_undo_snapshot();
    if (take.id.empty()) take.id = directcut::generate_uuid();
    const std::string tid = take.id;
    s->takes.push_back(std::move(take));
    if (set_active || !s->active_take_id.has_value()) {
        s->active_take_id = tid;
    }
    const std::string shot_nid = "node_shot_" + shot_id;
    bool found_canvas_node = false;
    for (auto& n : project_.canvas.nodes) {
        if (n.id == shot_nid) {
            found_canvas_node = true;
            if (!n.data.is_object()) n.data = nlohmann::json::object();
            const auto* tk = s->resolved_take();
            n.data["takeCount"] = s->takes.size();
            n.data["hasTake"] = (tk != nullptr);
            n.data["takePath"] = tk ? tk->output_path : "";
            n.data["stale"] = false;
            if (n.data.contains("staleReason")) n.data.erase("staleReason");
            break;
        }
    }
    if (found_canvas_node) {
        propagate_stale_downstream(project_.canvas, {shot_nid}, &project_, "upstream_take_updated");
    }
    return tid;
}

bool StudioModel::set_active_take(const std::string& shot_id, const std::string& take_id) {
    StudioShot* s = project_.find_shot_mut(shot_id);
    if (!s || s->find_take(take_id) == nullptr) return false;
    if (s->active_take_id == take_id) return true;
    push_undo_snapshot();
    s->active_take_id = take_id;
    const ShotTake* active_tk = s->resolved_take();
    const std::string take_path = active_tk ? active_tk->output_path : std::string();
    std::vector<std::string> source_nids;
    for (auto& n : project_.canvas.nodes) {
        if (n.ref_id == shot_id || n.id == "node_shot_" + shot_id) {
            if (!n.data.is_object()) n.data = nlohmann::json::object();
            n.data["stale"] = false;
            if (n.data.contains("staleReason")) n.data.erase("staleReason");
            n.data["takePath"] = take_path;
            n.data["hasTake"] = (active_tk != nullptr);
            n.data["takeCount"] = s->takes.size();
            source_nids.push_back(n.id);
        }
    }
    if (!source_nids.empty()) {
        propagate_stale_downstream(project_.canvas, source_nids, &project_, "upstream_take_switched");
        project_.canvas.revision = std::max<int64_t>(1, project_.canvas.revision) + 1;
    }
    return true;
}

bool StudioModel::delete_take(const std::string& shot_id, const std::string& take_id) {
    StudioShot* s = project_.find_shot_mut(shot_id);
    if (!s) return false;
    auto it = std::find_if(s->takes.begin(), s->takes.end(), [&](const ShotTake& t) {
        return t.id == take_id;
    });
    if (it == s->takes.end()) return false;
    push_undo_snapshot();
    s->takes.erase(it);
    if (s->active_take_id == take_id) {
        if (s->takes.empty()) s->active_take_id.reset();
        else s->active_take_id = s->takes.back().id;
    }
    return true;
}

namespace {

std::string asset_canvas_kind(AssetKind k) {
    switch (k) {
        case AssetKind::Character: return "character";
        case AssetKind::Prop:      return "prop";
        case AssetKind::Scene:     return "scene";
        case AssetKind::RefMod:    return "character";
        case AssetKind::Audio:     return "voice";
    }
    return "character";
}

std::pair<double, double> default_canvas_node_dims(const std::string& kind, const std::string& aspect_ratio) {
    if (kind == "script" || kind == "stage3d" || kind == "export") {
        return {296.0, 188.0};
    }
    if (kind == "voice" || kind == "subtitle") {
        return {264.0, 148.0};
    }
    if (aspect_ratio == "9:16") {
        return {236.0, 348.0};
    }
    if (aspect_ratio == "3:4" || aspect_ratio == "2:3") {
        return {252.0, 316.0};
    }
    if (aspect_ratio == "1:1") {
        return {276.0, 276.0};
    }
    if (aspect_ratio == "4:3" || aspect_ratio == "3:2") {
        return {304.0, 236.0};
    }
    if (aspect_ratio == "21:9") {
        return {356.0, 204.0};
    }
    return {328.0, 224.0};
}

double shot_duration_sec(const StudioShot& s, double fallback_fps) {
    if (const auto* tk = s.resolved_take(); tk && tk->duration_sec > 0.01) {
        return tk->duration_sec;
    }
    const double fps = s.fps > 0.0 ? s.fps : (fallback_fps > 0.0 ? fallback_fps : 24.0);
    return std::round((static_cast<double>(std::max(1, s.frames)) / fps) * 100.0) / 100.0;
}

std::string infer_asset_aspect_ratio(const StudioAsset& a) {
    if (a.extra_fields.is_object() && a.extra_fields.contains("aspectRatio") &&
        a.extra_fields.at("aspectRatio").is_string()) {
        return a.extra_fields.at("aspectRatio").get<std::string>();
    }
    if (a.width > 0 && a.height > 0) {
        const double r = static_cast<double>(a.width) / static_cast<double>(a.height);
        if (r < 0.65) return "9:16";
        if (r < 0.85) return "3:4";
        if (r < 1.15) return "1:1";
        if (r < 1.55) return "4:3";
        if (r > 2.05) return "21:9";
    }
    return "16:9";
}

bool has_nonempty_stage3d_cameras(const StudioProject& proj) {
    return proj.extra_fields.is_object() &&
           proj.extra_fields.contains("stage3d") &&
           proj.extra_fields.at("stage3d").is_object() &&
           proj.extra_fields.at("stage3d").contains("cameras") &&
           proj.extra_fields.at("stage3d").at("cameras").is_array() &&
           !proj.extra_fields.at("stage3d").at("cameras").empty();
}

StudioCanvasGraph build_synced_canvas_graph(const StudioProject& proj, bool force_layout) {
    StudioCanvasGraph out;
    out.revision = std::max<int64_t>(1, proj.canvas.revision);

    std::unordered_map<std::string, StudioCanvasNode> prev_by_id;
    for (const auto& n : proj.canvas.nodes) {
        prev_by_id[n.id] = n;
    }

    auto make_or_preserve = [&](const std::string& id,
                                const std::string& kind,
                                const std::string& ref_id,
                                const std::string& label,
                                double def_x,
                                double def_y,
                                double def_w,
                                double def_h,
                                nlohmann::json data) -> StudioCanvasNode {
        StudioCanvasNode node;
        node.id = id;
        node.kind = kind;
        node.ref_id = ref_id;
        node.label = label;
        node.width = def_w;
        node.height = def_h;
        node.data = std::move(data);
        auto it = prev_by_id.find(id);
        if (it != prev_by_id.end()) {
            if (it->second.data.is_object()) {
                for (auto dit = it->second.data.begin(); dit != it->second.data.end(); ++dit) {
                    if (!node.data.contains(dit.key())) {
                        node.data[dit.key()] = dit.value();
                    }
                }
                if (node.data.contains("stale") && it->second.data.contains("stale") &&
                    it->second.data["stale"].is_boolean()) {
                    node.data["stale"] = it->second.data["stale"];
                }
            }
            if (!force_layout) {
                node.x = it->second.x;
                node.y = it->second.y;
                node.width = it->second.width > 120.0 ? it->second.width : def_w;
                node.height = it->second.height > 64.0 ? it->second.height : def_h;
            } else {
                node.x = def_x;
                node.y = def_y;
            }
        } else {
            node.x = def_x;
            node.y = def_y;
        }
        return node;
    };

    std::set<std::string> valid_node_ids;
    constexpr double kGapY = 36.0;
    double col0_y = 40.0; // script / stage3d
    double col1_y = 40.0; // character / prop / scene
    double col2_y = 40.0; // voice
    double col3_y = 40.0; // shot
    double col4_y = 40.0; // subtitle / export

    if (has_nonempty_stage3d_cameras(proj)) {
        const auto& s3d = proj.extra_fields.at("stage3d");
        const auto [dw, dh] = default_canvas_node_dims("stage3d", "16:9");
        const std::string s3d_id = "node_stage3d_main";
        const std::string preset_title = s3d.value("title", s3d.value("presetId", std::string("Stage3D")));
        const size_t cam_count = s3d.at("cameras").size();
        const size_t actor_count = (s3d.contains("actors") && s3d.at("actors").is_array()) ? s3d.at("actors").size() : 0;
        nlohmann::json nd = {
            {"presetId", s3d.value("presetId", "")},
            {"activeCameraId", s3d.value("activeCameraId", "")},
            {"cameraCount", cam_count},
            {"actorCount", actor_count}
        };
        out.nodes.push_back(make_or_preserve(
            s3d_id,
            "stage3d",
            "stage3d",
            "Stage3D · " + preset_title,
            48.0,
            col0_y,
            dw,
            dh,
            std::move(nd)));
        col0_y += dh + kGapY;
        valid_node_ids.insert(s3d_id);
    }

    for (const auto& a : proj.assets) {
        const std::string nid = "node_asset_" + a.id;
        const std::string kind = asset_canvas_kind(a.kind);
        const bool is_audio = (a.kind == AssetKind::Audio);
        const std::string ar = is_audio ? "16:9" : infer_asset_aspect_ratio(a);
        const auto [dw, dh] = default_canvas_node_dims(kind, ar);
        const double x = is_audio ? 784.0 : 416.0;
        const double y = is_audio ? col2_y : col1_y;
        if (is_audio) col2_y += dh + kGapY;
        else col1_y += dh + kGapY;
        nlohmann::json nd = {
            {"assetKind", to_string(a.kind)},
            {"filePath", a.file_path},
            {"duration", a.duration},
            {"aspectRatio", ar},
            {"hasFile", !a.file_path.empty()}
        };
        out.nodes.push_back(make_or_preserve(
            nid,
            kind,
            a.id,
            a.name.empty() ? to_string(a.kind) : a.name,
            x,
            y,
            dw,
            dh,
            std::move(nd)));
        valid_node_ids.insert(nid);
    }

    for (const auto& s : proj.shots) {
        const std::string nid = "node_shot_" + s.id;
        const auto [dw, dh] = default_canvas_node_dims("shot", s.video_aspect_ratio);
        const double x = 1120.0;
        const double y = col3_y;
        col3_y += dh + kGapY;
        const auto* tk = s.resolved_take();
        nlohmann::json nd = {
            {"code", s.code},
            {"mode", to_string(s.mode)},
            {"prompt", s.prompt},
            {"videoEngine", s.video_engine},
            {"twoStageUpscaler", s.two_stage_upscaler},
            {"resolution", s.video_resolution},
            {"aspectRatio", s.video_aspect_ratio},
            {"width", s.width},
            {"height", s.height},
            {"frames", s.frames},
            {"durationSec", shot_duration_sec(s, proj.target_fps)},
            {"speaker", s.speaker},
            {"dialogue", s.dialogue},
            {"takeCount", s.takes.size()},
            {"hasTake", tk != nullptr},
            {"takePath", tk ? tk->output_path : ""},
            {"stale", false}
        };
        out.nodes.push_back(make_or_preserve(
            nid,
            "shot",
            s.id,
            (s.code.empty() ? "Shot" : s.code) + " · " + (s.title.empty() ? "Untitled" : s.title),
            x,
            y,
            dw,
            dh,
            std::move(nd)));
        valid_node_ids.insert(nid);
    }

    if (!proj.subtitles.empty()) {
        const std::string sub_id = "node_subtitle_track";
        const auto [dw, dh] = default_canvas_node_dims("subtitle", "16:9");
        out.nodes.push_back(make_or_preserve(
            sub_id,
            "subtitle",
            "subtitles",
            "字幕轨 (" + std::to_string(proj.subtitles.size()) + " cues)",
            1540.0,
            col4_y,
            dw,
            dh,
            {{"cueCount", proj.subtitles.size()}}));
        col4_y += dh + kGapY;
        valid_node_ids.insert(sub_id);
    }

    const std::string exp_id = "node_export_master";
    {
        const auto [dw, dh] = default_canvas_node_dims("export", "16:9");
        out.nodes.push_back(make_or_preserve(
            exp_id,
            "export",
            "export",
            "FFmpeg 成片 / DirectCut .room",
            1540.0,
            col4_y,
            dw,
            dh,
            {{"targetWidth", proj.target_width}, {"targetHeight", proj.target_height}, {"fps", proj.target_fps}}));
        valid_node_ids.insert(exp_id);
    }

    // Preserve user custom nodes (e.g. script notes) whose IDs do not collide with managed prefixes
    for (const auto& prev_n : proj.canvas.nodes) {
        if (valid_node_ids.count(prev_n.id)) continue;
        if (prev_n.id.rfind("node_asset_", 0) == 0 ||
            prev_n.id.rfind("node_shot_", 0) == 0 ||
            prev_n.id == "node_stage3d_main" ||
            prev_n.id == "node_subtitle_track" ||
            prev_n.id == "node_export_master") {
            continue;
        }
        StudioCanvasNode kept = prev_n;
        if (force_layout && kept.kind == "script") {
            const auto [dw, dh] = default_canvas_node_dims("script", "16:9");
            kept.x = 48.0;
            kept.y = col0_y;
            if (kept.width <= 120.0) kept.width = dw;
            if (kept.height <= 64.0) kept.height = dh;
            col0_y += kept.height + kGapY;
        }
        out.nodes.push_back(std::move(kept));
        valid_node_ids.insert(prev_n.id);
    }

    std::set<std::string> edge_keys;
    auto push_edge = [&](const std::string& id,
                         const std::string& from_id,
                         const std::string& to_id,
                         const std::string& port) {
        if (!valid_node_ids.count(from_id) || !valid_node_ids.count(to_id)) return;
        const std::string key = from_id + "->" + to_id + ":" + port;
        if (!edge_keys.insert(key).second) return;
        out.edges.push_back({id, from_id, to_id, port});
    };

    for (size_t i = 0; i < proj.shots.size(); ++i) {
        const auto& s = proj.shots[i];
        const std::string shot_nid = "node_shot_" + s.id;
        if (s.first_frame_asset_id.has_value()) {
            const std::string src = "node_asset_" + *s.first_frame_asset_id;
            push_edge("edge_ff_" + s.id, src, shot_nid, "first_frame");
        }
        if (s.last_frame_asset_id.has_value()) {
            const std::string src = "node_asset_" + *s.last_frame_asset_id;
            push_edge("edge_lf_" + s.id, src, shot_nid, "last_frame");
        }
        if (s.motion_video_asset_id.has_value()) {
            const std::string src = "node_asset_" + *s.motion_video_asset_id;
            push_edge("edge_motion_" + s.id, src, shot_nid, "motion");
        }
        for (const auto& r : s.refs) {
            const std::string src = "node_asset_" + r.asset_id;
            const std::string port = r.role.empty() ? "ref" : r.role;
            push_edge("edge_" + port + "_" + s.id + "_" + r.asset_id, src, shot_nid, port);
        }
        if (i + 1 < proj.shots.size()) {
            push_edge("edge_flow_" + s.id + "_" + proj.shots[i + 1].id,
                      shot_nid,
                      "node_shot_" + proj.shots[i + 1].id,
                      "flow");
        } else {
            push_edge("edge_export_" + s.id, shot_nid, exp_id, "flow");
        }
    }

    if (!proj.subtitles.empty()) {
        push_edge("edge_sub_export", "node_subtitle_track", exp_id, "subtitle");
    }

    auto is_generated_edge = [&](const StudioCanvasEdge& edge) {
        if (edge.id == "edge_sub_export") {
            return edge.from_node_id == "node_subtitle_track" && edge.to_node_id == exp_id;
        }
        if (edge.from_node_id.rfind("node_shot_", 0) == 0 && edge.to_node_id == exp_id) {
            return edge.id == "edge_export_" + edge.from_node_id.substr(10);
        }
        if (edge.from_node_id.rfind("node_shot_", 0) == 0 && edge.to_node_id.rfind("node_shot_", 0) == 0) {
            return edge.id == "edge_flow_" + edge.from_node_id.substr(10) + "_" + edge.to_node_id.substr(10);
        }
        if (edge.from_node_id.rfind("node_asset_", 0) != 0 || edge.to_node_id.rfind("node_shot_", 0) != 0) return false;
        const std::string asset_id = edge.from_node_id.substr(11);
        const std::string shot_id = edge.to_node_id.substr(10);
        if (edge.id == "edge_ff_" + shot_id || edge.id == "edge_lf_" + shot_id || edge.id == "edge_motion_" + shot_id) return true;
        return edge.id == "edge_" + edge.port + "_" + shot_id + "_" + asset_id;
    };
    // Preserve custom edge_* IDs; discard only generated IDs with their matching managed endpoints.
    for (const auto& prev_e : proj.canvas.edges) {
        if (is_generated_edge(prev_e)) continue;
        push_edge(prev_e.id, prev_e.from_node_id, prev_e.to_node_id, prev_e.port);
    }

    return out;
}

std::string trim_summary(const std::string& raw, size_t max_len = 500) {
    size_t start = 0;
    while (start < raw.size() && static_cast<unsigned char>(raw[start]) <= ' ') ++start;
    size_t end = raw.size();
    while (end > start && static_cast<unsigned char>(raw[end - 1]) <= ' ') --end;
    std::string out = raw.substr(start, end - start);
    if (out.size() > max_len) out.resize(max_len);
    return out;
}

bool is_empty_or_default_prompt(const std::string& p) {
    const std::string t = trim_summary(p);
    return t.empty() || t == "Untitled" || t == "New shot" || t == "Shot";
}

} // namespace

void StudioModel::sync_canvas_from_project(bool force_layout) {
    StudioCanvasGraph synced = build_synced_canvas_graph(project_, force_layout);
    if (synced == project_.canvas) {
        return;
    }
    if (force_layout) {
        push_undo_snapshot();
    }
    project_.canvas = std::move(synced);
}

bool StudioModel::mutate_canvas(
    const nlohmann::json& ops,
    std::optional<int64_t> expected_revision,
    std::string* err_out,
    CanvasMutateMeta* meta_out) {
    if (!ops.is_object()) {
        if (err_out) *err_out = "mutate_canvas expects an object payload";
        return false;
    }
    if (ops.contains("historyAction") && ops.at("historyAction").is_string()) {
        const std::string h_act = ops.at("historyAction").get<std::string>();
        if (h_act == "undo") {
            if (!this->undo()) {
                if (err_out) *err_out = "Nothing to undo";
                return false;
            }
            project_.canvas = build_synced_canvas_graph(project_, false);
            return true;
        }
        if (h_act == "redo") {
            if (!this->redo()) {
                if (err_out) *err_out = "Nothing to redo";
                return false;
            }
            project_.canvas = build_synced_canvas_graph(project_, false);
            return true;
        }
        if (err_out) *err_out = "Invalid historyAction: " + h_act;
        return false;
    }
    const int64_t current_rev = std::max<int64_t>(1, project_.canvas.revision);
    if (expected_revision.has_value() && *expected_revision != current_rev) {
        if (err_out) {
            *err_out = "REVISION_CONFLICT: expected revision " + std::to_string(*expected_revision) +
                       " but current canvas revision is " + std::to_string(current_rev);
        }
        return false;
    }

    push_undo_snapshot();
    project_.canvas.revision = current_rev;

    const bool create_linked_entities = ops.value("createLinkedEntities", true);
    const bool sync_project_entities = ops.value("syncProjectEntities", true);
    std::unordered_map<std::string, std::string> id_remap;
    auto resolve_id = [&](const std::string& raw_id) -> std::string {
        auto it = id_remap.find(raw_id);
        return it != id_remap.end() ? it->second : raw_id;
    };

    if (ops.contains("addNodes") && ops.at("addNodes").is_array()) {
        for (const auto& item : ops.at("addNodes")) {
            if (!item.is_object()) continue;
            StudioCanvasNode n = canvas_node_from_json(item);
            const std::string orig_id = n.id;
            const bool explicit_w = item.contains("width") && item.at("width").is_number();
            const bool explicit_h = item.contains("height") && item.at("height").is_number();

            if (create_linked_entities && n.kind == "shot" && n.ref_id.empty()) {
                StudioShot s;
                s.id = directcut::generate_uuid();
                const nlohmann::json d = n.data.is_object() ? n.data : nlohmann::json::object();
                s.code = d.value("code", next_shot_code());
                s.title = d.value("title", n.label.empty() ? "Untitled" : n.label);
                if (d.contains("mode") && d.at("mode").is_string()) {
                    if (auto m = parse_shot_mode(d.at("mode").get<std::string>())) s.mode = *m;
                } else {
                    s.mode = ShotMode::T2VA;
                }
                if (d.contains("prompt") && d.at("prompt").is_string()) {
                    s.prompt = d.at("prompt").get<std::string>();
                }
                if (d.contains("speaker") && d.at("speaker").is_string()) {
                    s.speaker = d.at("speaker").get<std::string>();
                }
                if (d.contains("dialogue") && d.at("dialogue").is_string()) {
                    s.dialogue = d.at("dialogue").get<std::string>();
                }
                if (d.contains("aspectRatio") && d.at("aspectRatio").is_string()) {
                    s.video_aspect_ratio = d.at("aspectRatio").get<std::string>();
                } else if (d.contains("videoAspectRatio") && d.at("videoAspectRatio").is_string()) {
                    s.video_aspect_ratio = d.at("videoAspectRatio").get<std::string>();
                }
                if (d.contains("resolution") && d.at("resolution").is_string()) {
                    s.video_resolution = d.at("resolution").get<std::string>();
                } else if (d.contains("videoResolution") && d.at("videoResolution").is_string()) {
                    s.video_resolution = d.at("videoResolution").get<std::string>();
                }
                if (s.mode != ShotMode::Image && s.video_resolution != "custom") {
                    const auto dims = resolve_video_preset_dims(s.video_resolution, s.video_aspect_ratio);
                    if (dims.first > 0 && dims.second > 0) {
                        s.width = dims.first;
                        s.height = dims.second;
                    }
                }
                if (d.contains("width") && d.at("width").is_number_integer()) s.width = d.at("width").get<int>();
                if (d.contains("height") && d.at("height").is_number_integer()) s.height = d.at("height").get<int>();
                if (d.contains("fps") && d.at("fps").is_number()) s.fps = d.at("fps").get<double>();
                if (d.contains("frames") && d.at("frames").is_number_integer()) {
                    s.frames = d.at("frames").get<int>();
                } else if (d.contains("durationSec") && d.at("durationSec").is_number()) {
                    s.frames = frames_from_duration_sec(d.at("durationSec").get<double>(), s.fps);
                }
                if (d.contains("videoEngine") && d.at("videoEngine").is_string()) {
                    s.video_engine = d.at("videoEngine").get<std::string>();
                }
                if (d.contains("twoStageUpscaler") && d.at("twoStageUpscaler").is_string()) {
                    s.two_stage_upscaler = d.at("twoStageUpscaler").get<std::string>();
                }

                const std::string shot_id = s.id;
                const std::string real_nid = "node_shot_" + shot_id;
                n.ref_id = shot_id;
                n.id = real_nid;
                if (!orig_id.empty() && orig_id != real_nid) {
                    id_remap[orig_id] = real_nid;
                    if (meta_out) meta_out->remapped_node_ids[orig_id] = real_nid;
                }
                if (n.label.empty()) {
                    n.label = s.code + " · " + (s.title.empty() ? "Untitled" : s.title);
                }
                if (!explicit_w || !explicit_h) {
                    const auto [dw, dh] = default_canvas_node_dims("shot", s.video_aspect_ratio);
                    if (!explicit_w) n.width = dw;
                    if (!explicit_h) n.height = dh;
                }
                if (!n.data.is_object()) n.data = nlohmann::json::object();
                n.data["code"] = s.code;
                n.data["mode"] = to_string(s.mode);
                n.data["resolution"] = s.video_resolution;
                n.data["aspectRatio"] = s.video_aspect_ratio;
                n.data["width"] = s.width;
                n.data["height"] = s.height;
                n.data["frames"] = s.frames;
                n.data["durationSec"] = shot_duration_sec(s, project_.target_fps);
                n.data["prompt"] = s.prompt;
                n.data["videoEngine"] = s.video_engine;
                n.data["twoStageUpscaler"] = s.two_stage_upscaler;
                n.data["takeCount"] = 0;
                n.data["hasTake"] = false;
                if (!n.data.contains("stale")) n.data["stale"] = false;

                project_.shots.push_back(std::move(s));
                if (meta_out) meta_out->created_shot_ids.push_back(shot_id);
            } else {
                if (n.id.empty()) n.id = directcut::generate_uuid();
                if (!explicit_w || !explicit_h) {
                    const std::string ar = (n.data.is_object() && n.data.contains("aspectRatio") && n.data["aspectRatio"].is_string())
                        ? n.data["aspectRatio"].get<std::string>() : "16:9";
                    const auto [dw, dh] = default_canvas_node_dims(n.kind, ar);
                    if (!explicit_w) n.width = dw;
                    if (!explicit_h) n.height = dh;
                }
            }

            if (meta_out) meta_out->created_node_ids.push_back(n.id);
            auto it = std::find_if(project_.canvas.nodes.begin(), project_.canvas.nodes.end(), [&](const StudioCanvasNode& ex) {
                return ex.id == n.id;
            });
            if (it != project_.canvas.nodes.end()) {
                *it = std::move(n);
            } else {
                project_.canvas.nodes.push_back(std::move(n));
            }
        }
    }

    if (ops.contains("updateNodes") && ops.at("updateNodes").is_array()) {
        for (const auto& item : ops.at("updateNodes")) {
            if (!item.is_object()) continue;
            const std::string nid = resolve_id(item.value("id", ""));
            if (nid.empty()) continue;
            for (auto& n : project_.canvas.nodes) {
                if (n.id != nid) continue;
                if (item.contains("label") && item.at("label").is_string()) n.label = item.at("label").get<std::string>();
                if (item.contains("kind") && item.at("kind").is_string())   n.kind = item.at("kind").get<std::string>();
                if (item.contains("x") && item.at("x").is_number())         n.x = item.at("x").get<double>();
                if (item.contains("y") && item.at("y").is_number())         n.y = item.at("y").get<double>();
                if (item.contains("width") && item.at("width").is_number()) n.width = item.at("width").get<double>();
                if (item.contains("height") && item.at("height").is_number()) n.height = item.at("height").get<double>();
                if (item.contains("data") && item.at("data").is_object()) {
                    if (!n.data.is_object()) n.data = nlohmann::json::object();
                    for (auto dit = item.at("data").begin(); dit != item.at("data").end(); ++dit) {
                        n.data[dit.key()] = dit.value();
                    }
                }
                break;
            }
        }
    }

    std::set<std::string> del_node_ids;
    for (const char* key : {"deleteNodeIds", "removeNodeIds"}) {
        if (ops.contains(key) && ops.at(key).is_array()) {
            for (const auto& x : ops.at(key)) {
                if (x.is_string()) del_node_ids.insert(resolve_id(x.get<std::string>()));
            }
        }
    }
    del_node_ids.erase("node_export_master");
    if (!del_node_ids.empty()) {
        if (sync_project_entities) {
            std::set<std::string> del_shot_ids;
            for (const auto& n : project_.canvas.nodes) {
                if (del_node_ids.count(n.id) && n.kind == "shot" && !n.ref_id.empty()) {
                    del_shot_ids.insert(n.ref_id);
                }
            }
            if (!del_shot_ids.empty()) {
                project_.shots.erase(std::remove_if(project_.shots.begin(), project_.shots.end(), [&](const StudioShot& s) {
                    return del_shot_ids.count(s.id) > 0;
                }), project_.shots.end());
            }
        }
        project_.canvas.nodes.erase(std::remove_if(project_.canvas.nodes.begin(), project_.canvas.nodes.end(), [&](const StudioCanvasNode& n) {
            return del_node_ids.count(n.id) > 0;
        }), project_.canvas.nodes.end());
        project_.canvas.edges.erase(std::remove_if(project_.canvas.edges.begin(), project_.canvas.edges.end(), [&](const StudioCanvasEdge& e) {
            return del_node_ids.count(e.from_node_id) > 0 || del_node_ids.count(e.to_node_id) > 0;
        }), project_.canvas.edges.end());
    }

    auto find_node = [&](const std::string& nid) -> const StudioCanvasNode* {
        for (const auto& n : project_.canvas.nodes) {
            if (n.id == nid) return &n;
        }
        return nullptr;
    };

    for (const char* key : {"connectEdges", "addEdges"}) {
        if (!ops.contains(key) || !ops.at(key).is_array()) continue;
        for (const auto& item : ops.at(key)) {
            if (!item.is_object()) continue;
            StudioCanvasEdge e = canvas_edge_from_json(item);
            e.from_node_id = resolve_id(e.from_node_id);
            e.to_node_id = resolve_id(e.to_node_id);
            if (e.from_node_id.empty() || e.to_node_id.empty()) continue;
            if (e.id.empty()) e.id = directcut::generate_uuid();
            const auto* from_n = find_node(e.from_node_id);
            const auto* to_n = find_node(e.to_node_id);
            if (e.port.empty()) {
                if (from_n && from_n->kind == "voice") e.port = "audio";
                else if (from_n && (from_n->kind == "character" || from_n->kind == "prop" || from_n->kind == "scene")) e.port = "ref";
                else e.port = "flow";
            }
            const bool exists_dup = std::any_of(project_.canvas.edges.begin(), project_.canvas.edges.end(), [&](const StudioCanvasEdge& ex) {
                return ex.id == e.id || (ex.from_node_id == e.from_node_id && ex.to_node_id == e.to_node_id && ex.port == e.port);
            });
            if (!exists_dup) {
                project_.canvas.edges.push_back(e);
            }
            if (sync_project_entities && from_n && to_n && to_n->kind == "shot" && !to_n->ref_id.empty()) {
                if (auto* shot = project_.find_shot_mut(to_n->ref_id)) {
                    if (from_n->kind == "script" && is_empty_or_default_prompt(shot->prompt)) {
                        std::string script_txt;
                        if (from_n->data.is_object()) {
                            if (from_n->data.contains("text") && from_n->data.at("text").is_string()) {
                                script_txt = from_n->data.at("text").get<std::string>();
                            } else if (from_n->data.contains("prompt") && from_n->data.at("prompt").is_string()) {
                                script_txt = from_n->data.at("prompt").get<std::string>();
                            }
                        }
                        if (script_txt.empty()) script_txt = from_n->label;
                        shot->prompt = trim_summary(script_txt);
                    } else if (!from_n->ref_id.empty()) {
                        if (const auto* asset = project_.find_asset(from_n->ref_id)) {
                            if (e.port == "first_frame") {
                                shot->first_frame_asset_id = from_n->ref_id;
                                if (shot->mode == ShotMode::T2VA) {
                                    shot->mode = shot->last_frame_asset_id.has_value() ? ShotMode::FL2VA : ShotMode::I2VA;
                                }
                            } else if (e.port == "last_frame") {
                                shot->last_frame_asset_id = from_n->ref_id;
                                if (shot->first_frame_asset_id.has_value() &&
                                    (shot->mode == ShotMode::T2VA || shot->mode == ShotMode::I2VA)) {
                                    shot->mode = ShotMode::FL2VA;
                                }
                            } else if (e.port == "motion" || e.port == "motion_video") {
                                shot->motion_video_asset_id = from_n->ref_id;
                                shot->motion_video_path = asset->file_path;
                                shot->mode = ShotMode::Motion2VA;
                            } else {
                                const std::string role = (e.port == "audio" || from_n->kind == "voice" || asset->kind == AssetKind::Audio)
                                    ? "audio" : "ref";
                                if (role == "audio") {
                                    shot->refs.erase(std::remove_if(shot->refs.begin(), shot->refs.end(), [](const ShotRefBinding& b) {
                                        return b.role == "audio";
                                    }), shot->refs.end());
                                }
                                const bool has_ref = std::any_of(shot->refs.begin(), shot->refs.end(), [&](const ShotRefBinding& b) {
                                    return b.asset_id == from_n->ref_id && b.role == role;
                                });
                                if (!has_ref) {
                                    shot->refs.push_back({from_n->ref_id, role, "match", 1.0});
                                }
                                if (role == "ref" && shot->mode == ShotMode::T2VA) {
                                    shot->mode = ShotMode::Ref2VA;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    std::set<std::string> del_eids;
    for (const char* key : {"disconnectEdgeIds", "removeEdgeIds"}) {
        if (ops.contains(key) && ops.at(key).is_array()) {
            for (const auto& x : ops.at(key)) {
                if (x.is_string()) del_eids.insert(x.get<std::string>());
            }
        }
    }
    if (!del_eids.empty()) {
        if (sync_project_entities) {
            for (const auto& e : project_.canvas.edges) {
                if (!del_eids.count(e.id)) continue;
                const auto* to_n = find_node(e.to_node_id);
                if (!to_n || to_n->kind != "shot" || to_n->ref_id.empty()) continue;
                auto* shot = project_.find_shot_mut(to_n->ref_id);
                if (!shot) continue;

                std::string src_asset_id;
                if (const auto* from_n = find_node(e.from_node_id); from_n && !from_n->ref_id.empty()) {
                    src_asset_id = from_n->ref_id;
                } else if (e.from_node_id.rfind("node_asset_", 0) == 0) {
                    src_asset_id = e.from_node_id.substr(std::string("node_asset_").size());
                }

                if (e.port == "first_frame" || e.id == "edge_ff_" + shot->id) {
                    if (src_asset_id.empty() || shot->first_frame_asset_id == src_asset_id) {
                        shot->first_frame_asset_id.reset();
                    }
                } else if (e.port == "last_frame" || e.id == "edge_lf_" + shot->id) {
                    if (src_asset_id.empty() || shot->last_frame_asset_id == src_asset_id) {
                        shot->last_frame_asset_id.reset();
                    }
                } else if (e.port == "motion" || e.port == "motion_video" || e.id == "edge_motion_" + shot->id) {
                    if (src_asset_id.empty() || shot->motion_video_asset_id == src_asset_id) {
                        shot->motion_video_asset_id.reset();
                        shot->motion_video_path.clear();
                    }
                } else if (!src_asset_id.empty()) {
                    shot->refs.erase(std::remove_if(shot->refs.begin(), shot->refs.end(), [&](const ShotRefBinding& b) {
                        if (b.asset_id != src_asset_id) return false;
                        return b.role == e.port || e.port == "flow" || e.port.empty();
                    }), shot->refs.end());
                }
            }
        }
        project_.canvas.edges.erase(std::remove_if(project_.canvas.edges.begin(), project_.canvas.edges.end(), [&](const StudioCanvasEdge& e) {
            return del_eids.count(e.id) > 0;
        }), project_.canvas.edges.end());
    }

    if (ops.contains("duplicateNodeIds") && ops.at("duplicateNodeIds").is_array()) {
        const bool branch_ab = ops.value("branchAb", false);
        std::string branch_engine = ops.value("branchEngine", std::string());
        if (branch_engine.size() > 64) branch_engine = branch_engine.substr(0, 64);
        const auto& duplicate_offset = ops.contains("duplicateOffset") && ops.at("duplicateOffset").is_object()
            ? ops.at("duplicateOffset") : nlohmann::json::object();
        const double duplicate_offset_x = duplicate_offset.contains("x") && duplicate_offset.at("x").is_number()
            ? duplicate_offset.at("x").get<double>() : 44.0;
        const double duplicate_offset_y = duplicate_offset.contains("y") && duplicate_offset.at("y").is_number()
            ? duplicate_offset.at("y").get<double>() : 44.0;
        const bool duplicate_internal_edges = ops.value("duplicateInternalEdges", false);
        std::unordered_map<std::string, std::string> duplicated_node_ids;
        std::random_device rd;
        std::mt19937_64 rng(rd());
        std::uniform_int_distribution<int64_t> seed_dist(100000, 2147483000);

        std::vector<StudioCanvasNode> added_nodes;
        std::vector<StudioCanvasEdge> added_edges;
        for (const auto& x : ops.at("duplicateNodeIds")) {
            if (!x.is_string()) continue;
            const std::string src_id = resolve_id(x.get<std::string>());
            if (src_id == "node_export_master" || src_id == "node_subtitle_track") continue;
            const auto* orig = find_node(src_id);
            if (!orig) continue;

            if (orig->kind == "shot" && !orig->ref_id.empty()) {
                if (const auto* orig_shot = project_.find_shot(orig->ref_id)) {
                    StudioShot copy = *orig_shot;
                    copy.id = directcut::generate_uuid();
                    copy.code = next_shot_code();
                    if (branch_ab) {
                        int64_t new_seed = seed_dist(rng);
                        if (new_seed == orig_shot->seed) new_seed += 1;
                        copy.seed = new_seed;
                        copy.takes.clear();
                        copy.active_take_id.reset();
                        copy.title = (copy.title.empty() ? "Untitled" : copy.title) + " [B]";
                        if (!branch_engine.empty()) {
                            copy.video_engine = branch_engine;
                            copy.title += "·" + branch_engine;
                        }
                    }
                    StudioCanvasNode dup = *orig;
                    dup.id = "node_shot_" + copy.id;
                    dup.ref_id = copy.id;
                    dup.x = orig->x + duplicate_offset_x;
                    dup.y = orig->y + duplicate_offset_y;
                    dup.label = copy.code + " · " + (copy.title.empty() ? "Untitled" : copy.title);
                    if (!dup.data.is_object()) dup.data = nlohmann::json::object();
                    dup.data["code"] = copy.code;
                    dup.data["seed"] = copy.seed;
                    dup.data["takeCount"] = copy.takes.size();
                    dup.data["videoEngine"] = copy.video_engine;
                    const auto* tk = copy.resolved_take();
                    dup.data["hasTake"] = (tk != nullptr);
                    dup.data["takePath"] = tk ? tk->output_path : "";
                    dup.data["stale"] = false;
                    if (dup.data.contains("staleReason")) dup.data.erase("staleReason");
                    duplicated_node_ids[orig->id] = dup.id;
                    if (branch_ab) {
                        dup.data["branch"] = "B";
                        dup.data["isAltBranch"] = true;
                        dup.data["branchOf"] = orig->id;
                    }

                    for (const auto& e : project_.canvas.edges) {
                        if (e.to_node_id == orig->id && e.port != "flow") {
                            StudioCanvasEdge ce;
                            ce.id = "edge_dup_" + directcut::generate_uuid().substr(0, 8);
                            ce.from_node_id = e.from_node_id;
                            ce.to_node_id = dup.id;
                            ce.port = e.port;
                            added_edges.push_back(std::move(ce));
                        }
                    }

                    if (meta_out) {
                        meta_out->created_node_ids.push_back(dup.id);
                        meta_out->created_shot_ids.push_back(copy.id);
                    }
                    project_.shots.push_back(std::move(copy));
                    added_nodes.push_back(std::move(dup));
                    continue;
                }
            }

            StudioCanvasNode dup = *orig;
            dup.id = directcut::generate_uuid();
            dup.x = orig->x + duplicate_offset_x;
            dup.y = orig->y + duplicate_offset_y;
            if (branch_ab) dup.label += " [B]";
            duplicated_node_ids[orig->id] = dup.id;
            if (meta_out) meta_out->created_node_ids.push_back(dup.id);
            added_nodes.push_back(std::move(dup));
        }
        if (duplicate_internal_edges) {
            for (const auto& edge : project_.canvas.edges) {
                const auto from_it = duplicated_node_ids.find(edge.from_node_id);
                const auto to_it = duplicated_node_ids.find(edge.to_node_id);
                if (from_it == duplicated_node_ids.end() || to_it == duplicated_node_ids.end()) continue;
                const bool already_copied = std::any_of(added_edges.begin(), added_edges.end(), [&](const StudioCanvasEdge& added) {
                    return added.from_node_id == from_it->second &&
                           added.to_node_id == to_it->second &&
                           added.port == edge.port;
                });
                if (already_copied) continue;
                StudioCanvasEdge copied = edge;
                copied.id = "edge_paste_" + directcut::generate_uuid();
                copied.from_node_id = from_it->second;
                copied.to_node_id = to_it->second;
                added_edges.push_back(std::move(copied));
            }
        }
        for (auto& dn : added_nodes) project_.canvas.nodes.push_back(std::move(dn));
        for (auto& de : added_edges) project_.canvas.edges.push_back(std::move(de));
    }

    if (ops.contains("alignNodes") && ops.at("alignNodes").is_object()) {
        const auto& al = ops.at("alignNodes");
        const std::string mode = al.value("mode", "");
        if (al.contains("nodeIds") && al.at("nodeIds").is_array()) {
            std::set<std::string> target_ids;
            for (const auto& x : al.at("nodeIds")) {
                if (x.is_string()) target_ids.insert(resolve_id(x.get<std::string>()));
            }
            std::vector<StudioCanvasNode*> targets;
            for (auto& n : project_.canvas.nodes) {
                if (target_ids.count(n.id)) targets.push_back(&n);
            }
            if (targets.size() >= 2) {
                if (mode == "left") {
                    double min_x = targets[0]->x;
                    for (const auto* n : targets) min_x = std::min(min_x, n->x);
                    for (auto* n : targets) n->x = min_x;
                } else if (mode == "top") {
                    double min_y = targets[0]->y;
                    for (const auto* n : targets) min_y = std::min(min_y, n->y);
                    for (auto* n : targets) n->y = min_y;
                } else if (mode == "center-y") {
                    double sum_cy = 0.0;
                    for (const auto* n : targets) sum_cy += n->y + n->height * 0.5;
                    const double avg_cy = sum_cy / static_cast<double>(targets.size());
                    for (auto* n : targets) n->y = avg_cy - n->height * 0.5;
                } else if (mode == "distribute-x" && targets.size() >= 3) {
                    std::sort(targets.begin(), targets.end(), [](const StudioCanvasNode* a, const StudioCanvasNode* b) {
                        return a->x < b->x;
                    });
                    const double min_x = targets.front()->x;
                    const double max_x = targets.back()->x;
                    const double step = (max_x - min_x) / static_cast<double>(targets.size() - 1);
                    for (size_t i = 1; i + 1 < targets.size(); ++i) {
                        targets[i]->x = min_x + static_cast<double>(i) * step;
                    }
                }
            }
        }
    }

    if (ops.contains("markStaleFromNodeIds") && ops.at("markStaleFromNodeIds").is_array()) {
        std::vector<std::string> seeds;
        for (const auto& x : ops.at("markStaleFromNodeIds")) {
            if (x.is_string()) seeds.push_back(resolve_id(x.get<std::string>()));
        }
        propagate_stale_downstream(project_.canvas, seeds, nullptr, "marked_stale");
    }

    if (ops.contains("clearStaleNodeIds") && ops.at("clearStaleNodeIds").is_array()) {
        std::vector<std::string> ids;
        for (const auto& x : ops.at("clearStaleNodeIds")) {
            if (x.is_string()) ids.push_back(resolve_id(x.get<std::string>()));
        }
        clear_stale_nodes(project_.canvas, ids);
    }

    if (ops.contains("assignCanvasPage") && ops.at("assignCanvasPage").is_object()) {
        const auto& pg = ops.at("assignCanvasPage");
        const std::string page_id = pg.value("pageId", "");
        const std::string page_title = pg.value("pageTitle", "");
        if (pg.contains("nodeIds") && pg.at("nodeIds").is_array()) {
            std::set<std::string> target_ids;
            for (const auto& x : pg.at("nodeIds")) {
                if (x.is_string()) target_ids.insert(resolve_id(x.get<std::string>()));
            }
            for (auto& n : project_.canvas.nodes) {
                if (!target_ids.count(n.id)) continue;
                if (!n.data.is_object()) n.data = nlohmann::json::object();
                if (page_id.empty() || page_id == "all") {
                    if (n.data.contains("canvasPageId")) n.data.erase("canvasPageId");
                    if (n.data.contains("canvasPageTitle")) n.data.erase("canvasPageTitle");
                } else {
                    n.data["canvasPageId"] = page_id;
                    if (!page_title.empty()) n.data["canvasPageTitle"] = page_title;
                }
            }
        }
    }

    if (ops.value("fanoutStage3dCameras", false)) {
        if (!project_.extra_fields.is_object()) project_.extra_fields = nlohmann::json::object();
        nlohmann::json s3d;
        if (project_.extra_fields.contains("stage3d") && project_.extra_fields.at("stage3d").is_object()) {
            s3d = normalize_stage3d_state(project_.extra_fields.at("stage3d"));
        } else {
            s3d = *make_stage3d_preset_json("rooftop_noir");
        }
        if (!s3d.contains("cameras") || !s3d.at("cameras").is_array() || s3d.at("cameras").empty()) {
            const auto def_preset = *make_stage3d_preset_json("rooftop_noir");
            s3d["cameras"] = def_preset.at("cameras");
            s3d["activeCameraId"] = def_preset.value("activeCameraId", "cam_master");
        }
        project_.extra_fields["stage3d"] = s3d;

        std::vector<std::string> shared_ref_asset_ids;
        for (const auto& a : project_.assets) {
            if (a.kind == AssetKind::Character || a.kind == AssetKind::Scene) {
                shared_ref_asset_ids.push_back(a.id);
            }
        }

        std::vector<std::pair<std::string, std::string>> fanned_cam_shots;
        for (const auto& cam : s3d.at("cameras")) {
            if (!cam.is_object()) continue;
            const std::string cam_id = cam.value("id", directcut::generate_uuid().substr(0, 8));
            const std::string cam_name = cam.value("name", cam_id);
            StudioShot s;
            s.id = directcut::generate_uuid();
            s.code = next_shot_code();
            s.title = "3D · " + cam_name;
            s.mode = shared_ref_asset_ids.empty() ? ShotMode::T2VA : ShotMode::Ref2VA;
            s.video_aspect_ratio = cam.value("aspectRatio", "16:9");
            s.video_resolution = "544p";
            const auto dims = resolve_video_preset_dims(s.video_resolution, s.video_aspect_ratio);
            if (dims.first > 0 && dims.second > 0) {
                s.width = dims.first;
                s.height = dims.second;
            }
            s.fps = project_.target_fps > 0.0 ? project_.target_fps : 24.0;
            s.frames = frames_from_duration_sec(3.0, s.fps);
            s.prompt = compile_stage3d_camera_prompt(s3d, cam_id);
            for (const auto& aid : shared_ref_asset_ids) {
                s.refs.push_back({aid, "ref", "match", 1.0});
            }
            s.extra_fields["stage3dCameraId"] = cam_id;
            const std::string sid = s.id;
            fanned_cam_shots.emplace_back(cam_id, sid);
            if (meta_out) {
                meta_out->created_shot_ids.push_back(sid);
                meta_out->created_node_ids.push_back("node_shot_" + sid);
            }
            project_.shots.push_back(std::move(s));
        }

        project_.canvas = build_synced_canvas_graph(project_, false);
        for (const auto& [cam_id, sid] : fanned_cam_shots) {
            const std::string to_nid = "node_shot_" + sid;
            const bool has_e = std::any_of(project_.canvas.edges.begin(), project_.canvas.edges.end(), [&](const StudioCanvasEdge& e) {
                return e.from_node_id == "node_stage3d_main" && e.to_node_id == to_nid;
            });
            if (!has_e) {
                project_.canvas.edges.push_back({
                    "s3d_fanout_" + cam_id + "_" + sid,
                    "node_stage3d_main",
                    to_nid,
                    "flow"
                });
            }
        }
    }

    if (ops.value("autoLayout", false)) {
        project_.canvas = build_synced_canvas_graph(project_, true);
    }

    project_.canvas.revision = current_rev + 1;
    project_.sanitize();
    return true;
}

bool StudioModel::canvas_documents_op(const nlohmann::json& args, nlohmann::json* result_out, std::string* err_out) {
    const std::string action = args.value("action", std::string("list"));

    auto nodes_to_json = [&]() {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& n : project_.canvas.nodes) arr.push_back(to_json(n));
        return arr;
    };
    auto edges_to_json = [&]() {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& e : project_.canvas.edges) arr.push_back(to_json(e));
        return arr;
    };
    auto current_lock_json = [&]() -> nlohmann::json {
        if (project_.extra_fields.is_object() && project_.extra_fields.contains("consistencyLock")) {
            return normalize_consistency_lock(project_.extra_fields.at("consistencyLock"));
        }
        return normalize_consistency_lock(nlohmann::json::object());
    };
    auto ensure_docs = [&]() -> nlohmann::json {
        nlohmann::json cd = (project_.extra_fields.is_object() && project_.extra_fields.contains("canvasDocuments") &&
                             project_.extra_fields.at("canvasDocuments").is_object())
            ? project_.extra_fields.at("canvasDocuments")
            : nlohmann::json::object();
        if (!cd.contains("docs") || !cd.at("docs").is_array()) cd["docs"] = nlohmann::json::array();
        if (cd.at("docs").empty()) {
            cd["docs"].push_back({
                {"id", "doc_default"},
                {"name", project_.name.empty() ? std::string("Canvas 1") : project_.name},
                {"nodes", nodes_to_json()},
                {"edges", edges_to_json()},
                {"consistencyLock", current_lock_json()},
                {"manual", false},
                {"revision", project_.canvas.revision}
            });
        }
        std::string active_id = cd.value("activeDocId", std::string());
        bool found = false;
        for (const auto& d : cd.at("docs")) {
            if (d.value("id", std::string()) == active_id) { found = true; break; }
        }
        if (!found) active_id = cd.at("docs").at(0).value("id", std::string("doc_default"));
        cd["activeDocId"] = active_id;
        project_.extra_fields["canvasDocuments"] = cd;
        return cd;
    };
    auto sync_active_back = [&](nlohmann::json& cd) {
        const std::string active_id = cd.value("activeDocId", std::string());
        for (auto& d : cd.at("docs")) {
            if (d.value("id", std::string()) == active_id) {
                d["nodes"] = nodes_to_json();
                d["edges"] = edges_to_json();
                d["consistencyLock"] = current_lock_json();
                d["revision"] = project_.canvas.revision;
                break;
            }
        }
    };
    auto load_doc_into_canvas = [&](const nlohmann::json& doc) {
        std::vector<StudioCanvasNode> nodes;
        if (doc.contains("nodes") && doc.at("nodes").is_array()) {
            for (const auto& n : doc.at("nodes")) nodes.push_back(canvas_node_from_json(n));
        }
        std::vector<StudioCanvasEdge> edges;
        if (doc.contains("edges") && doc.at("edges").is_array()) {
            for (const auto& e : doc.at("edges")) edges.push_back(canvas_edge_from_json(e));
        }
        const int64_t next_rev = std::max<int64_t>(1, project_.canvas.revision) + 1;
        project_.canvas.nodes = std::move(nodes);
        project_.canvas.edges = std::move(edges);
        project_.canvas.revision = next_rev;
        const nlohmann::json doc_lock = doc.value("consistencyLock", normalize_consistency_lock(nlohmann::json::object()));
        project_.extra_fields["consistencyLock"] = normalize_consistency_lock(doc_lock);
        project_.sanitize();
    };

    if (action == "list") {
        const nlohmann::json cd = ensure_docs();
        nlohmann::json summaries = nlohmann::json::array();
        for (const auto& d : cd.at("docs")) {
            summaries.push_back({
                {"id", d.value("id", std::string())},
                {"name", d.value("name", std::string())},
                {"nodeCount", d.value("nodes", nlohmann::json::array()).size()},
                {"edgeCount", d.value("edges", nlohmann::json::array()).size()},
                {"manual", d.value("manual", false)},
                {"revision", d.value("revision", int64_t{1})}
            });
        }
        if (result_out) {
            *result_out = {{"ok", true}, {"action", "list"}, {"activeDocId", cd.value("activeDocId", std::string())}, {"docs", summaries}};
        }
        return true;
    }

    push_undo_snapshot();
    nlohmann::json cd = ensure_docs();
    sync_active_back(cd);
    const std::string req_id = args.value("docId", std::string());
    const std::string req_name = args.value("name", std::string());

    if (action == "create") {
        const std::string new_id = "doc_" + directcut::generate_uuid().substr(0, 8);
        const std::string name = req_name.empty() ? ("Canvas " + std::to_string(cd.at("docs").size() + 1)) : req_name;
        const bool clone_current = args.value("cloneCurrent", false);
        nlohmann::json new_doc = {
            {"id", new_id},
            {"name", name},
            {"nodes", clone_current ? nodes_to_json() : nlohmann::json::array()},
            {"edges", clone_current ? edges_to_json() : nlohmann::json::array()},
            {"consistencyLock", clone_current ? current_lock_json() : normalize_consistency_lock(nlohmann::json::object())},
            {"manual", true},
            {"revision", int64_t{1}}
        };
        cd.at("docs").push_back(new_doc);
        const bool switch_to = args.value("switchTo", true);
        cd["activeDocId"] = switch_to ? new_id : cd.value("activeDocId", std::string());
        project_.extra_fields["canvasDocuments"] = cd;
        if (switch_to) load_doc_into_canvas(new_doc);
        if (result_out) {
            *result_out = {{"ok", true}, {"action", "create"}, {"docId", new_id}, {"activeDocId", cd.value("activeDocId", std::string())}, {"name", name}};
        }
        return true;
    }

    size_t found_idx = cd.at("docs").size();
    for (size_t i = 0; i < cd.at("docs").size(); ++i) {
        if (cd.at("docs").at(i).value("id", std::string()) == req_id) { found_idx = i; break; }
    }

    if (action == "switch") {
        if (found_idx == cd.at("docs").size()) {
            if (err_out) *err_out = "Canvas document not found: " + req_id;
            return false;
        }
        const nlohmann::json target_doc = cd.at("docs").at(found_idx);
        cd["activeDocId"] = target_doc.value("id", std::string());
        project_.extra_fields["canvasDocuments"] = cd;
        load_doc_into_canvas(target_doc);
        if (result_out) {
            *result_out = {{"ok", true}, {"action", "switch"}, {"activeDocId", cd.value("activeDocId", std::string())}, {"docId", cd.value("activeDocId", std::string())}, {"name", target_doc.value("name", std::string())}};
        }
        return true;
    }

    if (action == "rename") {
        if (found_idx == cd.at("docs").size() || req_name.empty()) {
            if (err_out) *err_out = found_idx == cd.at("docs").size() ? ("Canvas document not found: " + req_id) : "rename requires non-empty name";
            return false;
        }
        cd.at("docs").at(found_idx)["name"] = req_name;
        project_.extra_fields["canvasDocuments"] = cd;
        if (result_out) *result_out = {{"ok", true}, {"action", "rename"}, {"docId", req_id}, {"name", req_name}};
        return true;
    }

    if (action == "duplicate") {
        if (found_idx == cd.at("docs").size()) {
            if (err_out) *err_out = "Canvas document not found: " + req_id;
            return false;
        }
        nlohmann::json copy_doc = cd.at("docs").at(found_idx);
        const std::string new_id = "doc_" + directcut::generate_uuid().substr(0, 8);
        copy_doc["id"] = new_id;
        copy_doc["name"] = req_name.empty() ? (copy_doc.value("name", std::string("Canvas")) + " Copy") : req_name;
        cd.at("docs").push_back(copy_doc);
        const bool switch_to = args.value("switchTo", true);
        if (switch_to) {
            cd["activeDocId"] = new_id;
        }
        project_.extra_fields["canvasDocuments"] = cd;
        if (switch_to) load_doc_into_canvas(copy_doc);
        if (result_out) *result_out = {{"ok", true}, {"action", "duplicate"}, {"docId", new_id}, {"activeDocId", cd.value("activeDocId", std::string())}};
        return true;
    }

    if (action == "delete") {
        if (found_idx == cd.at("docs").size()) {
            if (err_out) *err_out = "Canvas document not found: " + req_id;
            return false;
        }
        const std::string active_before = cd.value("activeDocId", std::string());
        cd.at("docs").erase(cd.at("docs").begin() + static_cast<std::ptrdiff_t>(found_idx));
        if (cd.at("docs").empty()) {
            cd["docs"].push_back({
                {"id", "doc_default"},
                {"name", std::string("Canvas 1")},
                {"nodes", nlohmann::json::array()},
                {"edges", nlohmann::json::array()},
                {"consistencyLock", normalize_consistency_lock(nlohmann::json::object())},
                {"manual", true},
                {"revision", int64_t{1}}
            });
        }
        bool active_still_exists = false;
        for (const auto& d : cd.at("docs")) {
            if (d.value("id", std::string()) == active_before) active_still_exists = true;
        }
        const std::string next_active = active_still_exists ? active_before : cd.at("docs").at(0).value("id", std::string());
        cd["activeDocId"] = next_active;
        project_.extra_fields["canvasDocuments"] = cd;
        if (!active_still_exists) {
            load_doc_into_canvas(cd.at("docs").at(0));
        }
        if (result_out) *result_out = {{"ok", true}, {"action", "delete"}, {"deletedDocId", req_id}, {"activeDocId", next_active}};
        return true;
    }

    if (err_out) *err_out = "Unknown manage_canvas_documents action: " + action;
    return false;
}

void StudioModel::set_subtitles(std::vector<StudioSubtitleCue> cues) {
    push_undo_snapshot();
    project_.subtitles = std::move(cues);
    project_.sanitize();
    project_.canvas = build_synced_canvas_graph(project_, false);
}

} // namespace directstudio
