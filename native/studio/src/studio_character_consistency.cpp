// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_character_consistency.hpp"

#include <algorithm>
#include <set>

namespace directstudio {
namespace {

void append_unique(std::string& base, const std::string& fragment) {
    if (fragment.empty() || base.find(fragment) != std::string::npos) return;
    if (!base.empty()) base += "; ";
    base += fragment;
}

const StudioAsset* find_main_asset(
    const StudioProject& project,
    const std::string& asset_id,
    const std::string& character_id) {
    if (!asset_id.empty()) {
        if (const auto* asset = project.find_asset(asset_id)) return asset;
    }
    for (const auto& asset : project.assets) {
        if (!character_id.empty() && asset.extra_fields.value("bibleEntityId", "") == character_id &&
            asset.extra_fields.value("referenceRole", "").empty()) {
            return &asset;
        }
    }
    return nullptr;
}

std::string character_id_for_asset(const StudioAsset& asset) {
    return asset.extra_fields.value("bibleEntityId", asset.id);
}

ResolvedCharacterBinding make_binding(
    const StudioShot& shot,
    const StudioProject& project,
    const nlohmann::json& spec,
    const StudioAsset& asset,
    bool select_views,
    bool explicit_only) {
    ResolvedCharacterBinding out;
    out.character_id = spec.value("characterId", character_id_for_asset(asset));
    out.asset_id = asset.id;
    out.wardrobe_id = spec.value("wardrobeId", asset.extra_fields.value("wardrobeId", ""));
    out.reference_set_revision = spec.value(
        "referenceSetRevision", asset.extra_fields.value("referenceSetRevision", int64_t{0}));
    const auto& lock = project.extra_fields.value("consistencyLock", nlohmann::json::object());
    const auto& prompts = lock.value("characterPrompts", nlohmann::json::object());
    if (prompts.is_object() && prompts.contains(asset.id) && prompts.at(asset.id).is_string()) {
        out.identity_prompt = prompts.at(asset.id).get<std::string>();
    }
    const auto& compiled = asset.extra_fields.value("characterConsistencyLock", nlohmann::json::object());
    if (out.identity_prompt.empty() && compiled.is_object()) {
        out.identity_prompt = compiled.value("identityPrompt", "");
    }
    if (out.identity_prompt.empty()) out.identity_prompt = asset.prompt;
    if (out.identity_prompt.empty()) out.identity_prompt = asset.name;
    append_unique(out.identity_prompt, asset.extra_fields.value("wardrobePrompt", ""));
    if (asset.refmod_path.has_value()) out.refmod_path = *asset.refmod_path;

    auto add_main_ref = [&]() {
        if (!asset.file_path.empty()) {
            out.refs.push_back(ShotRefBinding{asset.id, explicit_only ? "ref" : "identity", "match", 1.0});
        }
    };
    if (explicit_only) {
        for (const auto& ref : shot.refs) {
            if (ref.asset_id == asset.id) out.refs.push_back(ref);
        }
    } else if (select_views) {
        const std::string view_hint = spec.value("viewHint", "three_quarter");
        std::vector<const StudioAsset*> candidates;
        for (const auto& candidate : project.assets) {
            const auto& extra = candidate.extra_fields;
            const bool belongs = extra.value("parentAssetId", "") == asset.id ||
                (extra.value("bibleEntityId", "") == out.character_id && !extra.value("referenceRole", "").empty());
            if (!belongs) continue;
            const std::string ref_wardrobe = extra.value("referenceWardrobeId", "");
            if (!out.wardrobe_id.empty() && !ref_wardrobe.empty() && ref_wardrobe != out.wardrobe_id) continue;
            const int64_t ref_revision = extra.value("referenceSetRevision", int64_t{0});
            if (out.reference_set_revision > 0 && ref_revision > 0 && ref_revision != out.reference_set_revision) {
                out.findings.push_back({{"code", "stale_reference_set"}, {"severity", "error"}, {"assetId", candidate.id}});
                continue;
            }
            if (extra.value("stale", false)) {
                out.findings.push_back({{"code", "stale_reference_set"}, {"severity", "error"}, {"assetId", candidate.id}});
                continue;
            }
            candidates.push_back(&candidate);
        }
        const auto add_view = [&](const std::string& role, const std::string& view) {
            const auto found = std::find_if(candidates.begin(), candidates.end(), [&](const auto* candidate) {
                return candidate->extra_fields.value("referenceRole", "") == role &&
                    (view.empty() || candidate->extra_fields.value("referenceView", "") == view);
            });
            if (found != candidates.end() && !(*found)->file_path.empty()) {
                out.refs.push_back(ShotRefBinding{(*found)->id, role, "match", 1.0});
                return true;
            }
            return false;
        };
        add_view("identity_face", "neutral_expression");
        if (!add_view("full_body", view_hint) && !view_hint.empty()) add_view("full_body", "");
        if (candidates.empty()) add_main_ref();
    } else {
        add_main_ref();
    }
    if (!out.refmod_path.empty()) {
        out.refs.push_back(ShotRefBinding{asset.id, "refmod", "match", 1.0});
    }
    if (out.refs.empty()) {
        out.findings.push_back({{"code", "missing_character_reference"}, {"severity", "error"}, {"assetId", asset.id}});
    }
    return out;
}

} // namespace

CharacterConsistencyResolution resolve_character_consistency(
    const StudioShot& shot,
    const StudioProject& project) {
    CharacterConsistencyResolution resolution;
    const auto& extra = shot.extra_fields.is_object() ? shot.extra_fields : nlohmann::json::object();
    const auto& bindings = extra.value("characterBindings", nlohmann::json::array());
    if (bindings.is_array() && !bindings.empty()) {
        for (const auto& spec : bindings) {
            if (!spec.is_object()) continue;
            const std::string asset_id = spec.value("assetId", "");
            const std::string character_id = spec.value("characterId", "");
            const auto* asset = find_main_asset(project, asset_id, character_id);
            if (!asset) {
                resolution.findings.push_back({
                    {"code", "missing_character_asset"}, {"severity", "error"},
                    {"characterId", character_id}, {"assetId", asset_id}
                });
                continue;
            }
            auto resolved = make_binding(shot, project, spec, *asset, true, false);
            for (const auto& finding : resolved.findings) resolution.findings.push_back(finding);
            resolution.bindings.push_back(std::move(resolved));
        }
        return resolution;
    }

    std::set<std::string> explicit_ids;
    for (const auto& ref : shot.refs) {
        const auto* asset = project.find_asset(ref.asset_id);
        if (!asset || (asset->kind != AssetKind::Character && asset->kind != AssetKind::RefMod)) continue;
        if (!explicit_ids.insert(asset->id).second) continue;
        nlohmann::json spec = {
            {"characterId", character_id_for_asset(*asset)},
            {"assetId", asset->id},
            {"wardrobeId", asset->extra_fields.value("wardrobeId", "")},
            {"referenceSetRevision", asset->extra_fields.value("referenceSetRevision", int64_t{0})}
        };
        resolution.bindings.push_back(make_binding(shot, project, spec, *asset, false, true));
    }
    if (!explicit_ids.empty()) return resolution;

    resolution.legacy_fallback = true;
    const auto& lock = project.extra_fields.value("consistencyLock", nlohmann::json::object());
    const auto& ids = lock.value("characterIds", nlohmann::json::array());
    if (ids.is_array()) {
        for (const auto& id : ids) {
            if (!id.is_string()) continue;
            const auto* asset = find_main_asset(project, id.get<std::string>(), "");
            if (!asset) continue;
            nlohmann::json spec = {{"characterId", character_id_for_asset(*asset)}, {"assetId", asset->id}};
            resolution.bindings.push_back(make_binding(shot, project, spec, *asset, false, false));
        }
    }
    return resolution;
}

std::vector<ResolvedCharacterBinding> resolve_character_bindings(
    const StudioShot& shot,
    const StudioProject& project) {
    return resolve_character_consistency(shot, project).bindings;
}

nlohmann::json to_json(const ResolvedCharacterBinding& binding) {
    nlohmann::json refs = nlohmann::json::array();
    for (const auto& ref : binding.refs) refs.push_back(to_json(ref));
    return {
        {"characterId", binding.character_id},
        {"assetId", binding.asset_id},
        {"wardrobeId", binding.wardrobe_id},
        {"referenceSetRevision", binding.reference_set_revision},
        {"identityPrompt", binding.identity_prompt},
        {"refmodPath", binding.refmod_path},
        {"refs", std::move(refs)},
        {"findings", binding.findings}
    };
}

nlohmann::json character_reference_budget(
    const StudioShot& shot,
    const StudioProject& project) {
    std::set<std::string> image_assets;
    for (const auto& ref : shot.refs) {
        const auto* asset = project.find_asset(ref.asset_id);
        if (!asset || asset->kind == AssetKind::Audio || ref.role == "audio" || ref.role == "refmod") continue;
        if (!asset->file_path.empty() && asset->file_path != shot.source_image_path) image_assets.insert(asset->id);
    }
    const bool is_image = shot.mode == ShotMode::Image;
    const int limit = is_image ? 4 : -1;
    const bool ok = !is_image || static_cast<int>(image_assets.size()) <= limit;
    return {
        {"ok", ok},
        {"code", ok ? "" : "reference_budget_exceeded"},
        {"requested", image_assets.size()},
        {"limit", limit},
        {"assetIds", image_assets}
    };
}

} // namespace directstudio
