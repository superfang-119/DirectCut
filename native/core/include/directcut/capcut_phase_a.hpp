// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/capcut_effect_registry.hpp"
#include "directcut/types.hpp"

namespace directcut::capcut {

struct KeyframePropMapping {
    const char* dc_prop = "";
    const char* cc_type = "";
    bool is_volume_db = false;
};

/// Returns all 7 verified bidirectional keyframe mappings:
/// scale_x, scale_y, opacity, x, y, rotation, volume (linear <-> dB).
const std::vector<KeyframePropMapping>& supported_keyframe_mappings();

const KeyframePropMapping* find_keyframe_by_cc_type(const std::string& property_type);
const KeyframePropMapping* find_keyframe_by_dc_prop(const std::string& dc_prop);
bool is_supported_cc_keyframe_type(const std::string& property_type);
bool is_supported_dc_keyframe_prop(const std::string& dc_prop);

/// Exact linear <-> dB conversion consistent with static clip.gain_db / segment.volume.
double linear_volume_to_db(double linear);
double db_to_linear_volume(double db);

/// Converts a keyframe value between CapCut domain and DirectCut domain.
double keyframe_value_from_capcut(const KeyframePropMapping& mapping, double cc_val);
double keyframe_value_to_capcut(const KeyframePropMapping& mapping, double dc_val);

struct CapCutMaskSpec {
    MaskShape shape = MaskShape::Circle;
    const char* resource_type = "circle";
    const char* lv_resource_id = "636075";
    const char* lv_name = "圆形";
    const char* cc_resource_id = "7374021188315517456";
    const char* cc_name = "Circle";
};

/// Parses any of the 6 standard JianYing/CapCut mask shapes from a common_mask material object.
std::optional<MaskShape> parse_capcut_common_mask_shape(const nlohmann::json& mask_mat);

/// True when `m` is one of the 6 supported common_mask shapes with valid finite geometry.
bool is_supported_common_mask_material(const nlohmann::json* m);

const CapCutMaskSpec& mask_spec_for_shape(MaskShape shape);

/// Exact normalized-center <-> CapCut half-canvas offset conversion.
double mask_center_x_from_capcut(double cx);
double mask_center_y_from_capcut(double cy);
double mask_center_x_to_capcut(double dc_x);
double mask_center_y_to_capcut(double dc_y);

/// Populates material identity fields (`type`, `name`, `resource_type`, `resource_id`) for a mask shape & variant.
void fill_common_mask_identity(nlohmann::json& mat, MaskShape shape, const std::string& variant);

/// Writes mask geometry config (`width`, `height`, `rotation`, `feather`, `roundCorner`, `invert`, `centerX`, `centerY`).
void write_common_mask_config(nlohmann::json& mat, const ClipMaskItem& item);

/// Resolves a verified transition material (`lv` or `cc`) to a DirectCut TransitionKind.
std::optional<TransitionKind> find_transition_kind_for_capcut(
    const std::string& variant,
    const nlohmann::json& trans_mat);

/// Finds the canonical registry entry for exporting a DirectCut TransitionKind to `variant` (`lv` or `cc`).
const CapCutEffectRegistryEntry* find_capcut_transition_entry_for_kind(
    const std::string& variant,
    TransitionKind kind);

/// Returns true if `m` is a verified transition material for `variant` (`lv` or `cc`).
bool is_verified_capcut_transition(const std::string& variant, const nlohmann::json& m);

} // namespace directcut::capcut
