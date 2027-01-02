// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <string>
#include <vector>

namespace directcut::capcut {

inline constexpr const char* kEffectCategoryVideoEffect = "video_effect";
inline constexpr const char* kEffectCategoryFilter = "filter";
inline constexpr const char* kEffectCategoryTextAnimation = "text_animation";
inline constexpr const char* kEffectCategoryTransition = "transition";

struct CapCutEffectRegistryEntry {
    std::string variant;
    std::string object_category;
    std::string effect_id;
    std::string resource_id;
    std::string name;
    std::string target_kind;
    std::string status;
    std::string evidence_fixture;
};

const std::vector<CapCutEffectRegistryEntry>& capcut_effect_registry();

const CapCutEffectRegistryEntry* find_capcut_effect_registry_entry(
    const std::string& variant,
    const std::string& object_category,
    const std::string& effect_id,
    const std::string& resource_id);

const CapCutEffectRegistryEntry* find_capcut_effect_registry_by_target(
    const std::string& variant,
    const std::string& object_category,
    const std::string& target_kind);

} // namespace directcut::capcut
