// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <functional>
#include <string>
#include <unordered_set>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/types.hpp"

namespace directcut::capcut {

struct MixModeSpec {
    BlendMode mode;
    const char* effect_id;
    const char* lv_resource_id;
    const char* lv_name;
    const char* cc_name;
};

struct PhaseBExpectedCheck {
    BlendMode blend_mode = BlendMode::Normal;
    bool has_chroma = false;
    ChromaKey chroma;
    bool has_bg_fill = false;
    BackgroundFill bg_fill;
    bool reversed = false;
    bool preserve_pitch = true;
    bool has_adjust = false;
    ColorGrade grade;
};

const std::vector<MixModeSpec>& supported_mix_mode_specs();
const MixModeSpec* find_mix_mode_spec(BlendMode mode);
std::optional<BlendMode> parse_capcut_mix_mode(const nlohmann::json& effect_mat);

std::string rgba_to_hex_rrggbbaa(const RGBA& c);
bool is_mix_mode_effect(const nlohmann::json* m);
bool is_basic_adjust_effect(const nlohmann::json* m);

// Imports B1 (mix_mode), B2 (chromas), B3 (canvases), B4 (reverse / is_tone_modify), B5 (adjust) into clip.
void import_segment_phase_b(
    const nlohmann::json& segment,
    const std::function<const nlohmann::json*(const std::string& bucket, const std::string& id)>& find_material,
    Clip& clip);

struct PhaseBMaterialIndex {
    std::unordered_set<std::string> mix_mode_ids;
    std::unordered_set<std::string> adjust_ids;
    std::unordered_set<std::string> chroma_ids;
    std::unordered_set<std::string> canvas_ids;
    std::unordered_set<std::string> placeholder_canvas_ids;

    bool has_any_non_placeholder() const {
        return !mix_mode_ids.empty() || !adjust_ids.empty() || !chroma_ids.empty() ||
               canvas_ids.size() > placeholder_canvas_ids.size();
    }
};

PhaseBMaterialIndex build_phase_b_material_index(const nlohmann::json& document);

// Exports B1-B5 from clip into segment + document["materials"], updating extra_material_refs cleanly
// without disturbing filters, video_effects, empty placeholder canvases, or unknown refs.
void export_segment_phase_b(
    nlohmann::json& document,
    nlohmann::json& segment,
    const Clip& clip,
    const std::string& variant,
    const std::function<std::string(const std::string& bucket)>& make_unique_id,
    PhaseBExpectedCheck& expected_out,
    const PhaseBMaterialIndex* mat_index = nullptr);

// Verifies re-imported clip matches expected Phase B semantics.
bool verify_clip_phase_b_roundtrip(
    const Clip& reimported,
    const PhaseBExpectedCheck& expected,
    std::string& detail_out);

} // namespace directcut::capcut
