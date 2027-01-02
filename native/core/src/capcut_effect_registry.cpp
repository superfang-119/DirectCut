// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_effect_registry.hpp"

namespace directcut::capcut {

const std::vector<CapCutEffectRegistryEntry>& capcut_effect_registry() {
    static const std::vector<CapCutEffectRegistryEntry> kEntries = {
        // ---- Verified CapCut (cc) baseline fixtures ----
        {"cc", kEffectCategoryVideoEffect, "7583016187584417032", "7583016187584417032",
         "VHS Horror", "vhs_tape", "approximate", "video_effect_vhs_and_bgm_volume"},
        {"cc", kEffectCategoryFilter, "6706773528277946894", "6706773528277946894",
         "Vintage", "sepia_vintage", "approximate", "mask_circle_common_mask_and_vintage_filter"},
        {"cc", kEffectCategoryTextAnimation, "6724916044072227332", "6724916044072227332",
         "Fade In", "fade_up", "approximate", "text_range_keyword_and_animations"},
        {"cc", kEffectCategoryTextAnimation, "6724919382104871427", "6724919382104871427",
         "Fade Out", "fade_up", "approximate", "text_range_keyword_and_animations"},
        {"cc", kEffectCategoryTransition, "6724846004274729480", "6724846004274729480",
         "Dissolve", "dissolve", "approximate", "transition_dissolve_outgoing"},

        // ---- JianYing (lv) high-frequency transitions (Apache-2.0 metadata cross-verified) ----
        {"lv", kEffectCategoryTransition, "6724845717472416269", "322577",
         "\xe5\x8f\xa0\xe5\x8c\x96", "dissolve", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724849999336706573", "2917283",
         "\xe5\x90\x91\xe5\xb7\xa6\xe6\x93\xa6\xe9\x99\xa4", "wipe", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724849898857959950", "2917284",
         "\xe5\x90\x91\xe5\x8f\xb3\xe6\x93\xa6\xe9\x99\xa4", "wipeRight", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724849456891564557", "2917281",
         "\xe5\x90\x91\xe4\xb8\x8a\xe6\x93\xa6\xe9\x99\xa4", "wipeUp", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724849752921346573", "2917282",
         "\xe5\x90\x91\xe4\xb8\x8b\xe6\x93\xa6\xe9\x99\xa4", "wipeDown", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6726711499676455435", "2917286",
         "\xe5\xb7\xa6\xe7\xa7\xbb", "slideLeft", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6726711296063967748", "2917287",
         "\xe5\x8f\xb3\xe7\xa7\xbb", "slideRight", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724846395116753416", "2917279",
         "\xe4\xb8\x8a\xe7\xa7\xbb", "slideUp", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724849276100284942", "2917280",
         "\xe4\xb8\x8b\xe7\xa7\xbb", "slideDown", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6911569618171597320", "4212596",
         "\xe6\xa8\xa1\xe7\xb3\x8a", "zoomBlur", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6858191434294497805", "878914",
         "\xe4\xb8\xad\xe5\xbf\x83\xe6\x97\x8b\xe8\xbd\xac", "spinBlur", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6725771847444468236", "2918080",
         "\xe6\x95\x85\xe9\x9a\x9c", "glitchCut", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6725767129519362573", "2916676",
         "\xe5\x9c\x86\xe5\xbd\xa2\xe9\x81\xae\xe7\xbd\xa9", "irisCircle", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "6724226338418332167", "359365",
         "\xe6\x8b\x89\xe8\xbf\x9c", "zoomOut", "approximate", "phase_a_lv_transition_catalog"},
        {"lv", kEffectCategoryTransition, "7397337005387944457", "77055399",
         "\xe4\xb8\x8a\xe4\xb8\x8b\xe7\xbf\xbb\xe9\xa1\xb5", "pageCurl", "approximate", "phase_a_lv_transition_catalog"},

        // ---- JianYing (lv) high-frequency video scene effects ----
        {"lv", kEffectCategoryVideoEffect, "7009120603055591943", "1368758",
         "\xe5\x8a\xa8\xe6\x84\x9f\xe6\xa8\xa1\xe7\xb3\x8a", "directional_blur", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6865959646092333576", "898868",
         "\xe5\xa4\x8d\xe5\x8f\xa4" "DV", "vhs_tape", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6706773500792689165", "634717",
         "70s", "old_film", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6760946510910722564", "634889",
         "90s\xe7\x94\xbb\xe8\xb4\xa8", "rgb_split", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "7130585796020539941", "4007303",
         "CCD\xe9\x97\xaa\xe5\x85\x89", "glow", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "7081557169539125791", "1663132",
         "\xe5\x83\x8f\xe7\xb4\xa0\xe7\x94\xbb", "pixel_art", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6811399125544735245", "703239",
         "\xe4\xbd\x8e\xe5\x83\x8f\xe7\xb4\xa0 II", "mosaic", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6993267867214942733", "1212776",
         "\xe5\xa4\x8d\xe5\x8f\xa4\xe5\x8f\x91\xe5\x85\x89", "halation", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "6987725478912070174", "1196624",
         "\xe5\x9b\x9e\xe5\xbf\x86\xe8\x83\xb6\xe7\x89\x87", "film_grain", "approximate", "phase_a_lv_effect_catalog"},
        {"lv", kEffectCategoryVideoEffect, "7078598928056193566", "1646830",
         "\xe5\x93\x88\xe8\x8b\x8f\xe8\x83\xb6\xe7\x89\x87", "vignette", "approximate", "phase_a_lv_effect_catalog"},

        // ---- JianYing (lv) high-frequency color filters ----
        {"lv", kEffectCategoryFilter, "7127828208690433311", "7127828208690433311",
         "1980", "sepia_vintage", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7127669764905782542", "7127669764905782542",
         "VHS III", "vhs_tape", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7232216810031025468", "7232216810031025468",
         "Lofi II", "polaroid_fade", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7127608212483820837", "7127608212483820837",
         "\xe5\xa4\x8d\xe5\x8f\xa4\xe5\xb7\xa5\xe4\xb8\x9a", "old_film", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7127614731187178783", "7127614731187178783",
         "\xe5\x86\xb7\xe7\x99\xbd", "clarity", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7127618237117877518", "7127618237117877518",
         "\xe5\x86\xb7\xe8\x93\x9d", "duotone", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7505461557237730598", "7505461557237730598",
         "\xe6\x83\x85\xe6\x84\x9f\xe7\x94\xb5\xe5\xbd\xb1", "dreamy_soft", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7420000959759224118", "7420000959759224118",
         "\xe6\x83\x85\xe7\xbb\xaa\xe7\x94\xb5\xe5\xbd\xb1", "vignette", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7127609569416711455", "7127609569416711455",
         "\xe4\xbe\x98\xe5\xaf\x82\xe7\x81\xb0", "film_grain", "approximate", "phase_a_lv_filter_catalog"},
        {"lv", kEffectCategoryFilter, "7451265649273261363", "7451265649273261363",
         "\xe5\x96\x9c\xe5\xba\x86\xe8\x83\xb6\xe7\x89\x87", "lens_vignette_warm", "approximate", "phase_a_lv_filter_catalog"},

        // ---- JianYing (lv) high-frequency text intro/outro animations ----
        {"lv", kEffectCategoryTextAnimation, "6724916044072227332", "1644304",
         "\xe6\xb8\x90\xe6\x98\xbe", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724919382104871427", "1644600",
         "\xe6\xb8\x90\xe9\x9a\x90", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6763470111253729803", "1644267",
         "\xe5\x90\x91\xe4\xb8\x8a\xe6\xbb\x91\xe5\x8a\xa8", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724921985282871816", "1644268",
         "\xe5\x90\x91\xe4\xb8\x8b\xe6\xbb\x91\xe5\x8a\xa8", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6763470195894784525", "1644277",
         "\xe5\x90\x91\xe5\xb7\xa6\xe6\xbb\x91\xe5\x8a\xa8", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724920136056181256", "1644266",
         "\xe5\x90\x91\xe5\x8f\xb3\xe6\xbb\x91\xe5\x8a\xa8", "fade_up", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6887482184844710413", "1644313",
         "\xe5\xbc\xb9\xe5\x85\xa5", "pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6887482090351235592", "1644648",
         "\xe5\xbc\xb9\xe5\x87\xba", "pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724919499042066958", "1644264",
         "\xe6\x94\xbe\xe5\xa4\xa7", "pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724920249654710791", "1644275",
         "\xe6\x89\x93\xe5\xad\x97\xe6\x9c\xba I", "word_pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6724920636403094028", "1644276",
         "\xe6\x89\x93\xe5\xad\x97\xe6\x9c\xba II", "word_pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6870061463243854350", "1644308",
         "\xe6\x95\x85\xe9\x9a\x9c\xe6\x89\x93\xe5\xad\x97\xe6\x9c\xba", "word_pop", "approximate", "phase_a_lv_text_anim_catalog"},
        {"lv", kEffectCategoryTextAnimation, "6771294855785091588", "1558840",
         "\xe5\x8d\xa1\xe6\x8b\x89OK", "karaoke_pulse", "approximate", "phase_a_lv_text_anim_catalog"},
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

const CapCutEffectRegistryEntry* find_capcut_effect_registry_by_target(
    const std::string& variant,
    const std::string& object_category,
    const std::string& target_kind) {
    if (variant.empty() || object_category.empty() || target_kind.empty()) return nullptr;
    for (const auto& entry : capcut_effect_registry()) {
        if (entry.variant == variant &&
            entry.object_category == object_category &&
            entry.target_kind == target_kind &&
            entry.status != "unverified") {
            return &entry;
        }
    }
    return nullptr;
}

} // namespace directcut::capcut
