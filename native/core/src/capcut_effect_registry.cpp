// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_effect_registry.hpp"

namespace directcut::capcut {

const std::vector<CapCutEffectRegistryEntry>& capcut_effect_registry() {
    static const std::vector<CapCutEffectRegistryEntry> kEntries = {
        {"cc", kEffectCategoryVideoEffect, "7583016187584417032", "7583016187584417032",
         "VHS Horror", "vhs_tape", "approximate", "video_effect_vhs_and_bgm_volume"},
        {"cc", kEffectCategoryFilter, "6706773528277946894", "6706773528277946894",
         "Vintage", "sepia_vintage", "approximate", "mask_circle_common_mask_and_vintage_filter"},
        {"cc", kEffectCategoryTextAnimation, "6724916044072227332", "6724916044072227332",
         "Fade In", "fade_up", "approximate", "text_range_keyword_and_animations"},
        {"cc", kEffectCategoryTextAnimation, "6724919382104871427", "6724919382104871427",
         "Fade Out", "fade_up", "approximate", "text_range_keyword_and_animations"},
    };
    return kEntries;
}

const CapCutEffectRegistryEntry* find_capcut_effect_registry_entry(
    const std::string& variant,
    const std::string& object_category,
    const std::string& effect_id,
    const std::string& resource_id) {
    if (variant.empty() || object_category.empty() || effect_id.empty() || resource_id.empty()) return nullptr;
    for (const auto& entry : capcut_effect_registry()) {
        if (entry.variant == variant &&
            entry.object_category == object_category &&
            entry.effect_id == effect_id &&
            entry.resource_id == resource_id) {
            return &entry;
        }
    }
    return nullptr;
}

} // namespace directcut::capcut
