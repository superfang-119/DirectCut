// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_types.hpp"

namespace directstudio {

struct ResolvedCharacterBinding {
    std::string character_id;
    std::string asset_id;
    std::string wardrobe_id;
    int64_t reference_set_revision = 0;
    std::string identity_prompt;
    std::string refmod_path;
    std::vector<ShotRefBinding> refs;
    nlohmann::json findings = nlohmann::json::array();
};

struct CharacterConsistencyResolution {
    std::vector<ResolvedCharacterBinding> bindings;
    bool legacy_fallback = false;
    nlohmann::json findings = nlohmann::json::array();
};

CharacterConsistencyResolution resolve_character_consistency(
    const StudioShot& shot,
    const StudioProject& project);

std::vector<ResolvedCharacterBinding> resolve_character_bindings(
    const StudioShot& shot,
    const StudioProject& project);

nlohmann::json to_json(const ResolvedCharacterBinding& binding);
nlohmann::json character_reference_budget(
    const StudioShot& shot,
    const StudioProject& project);

} // namespace directstudio
