// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_phase_a.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>

namespace directcut::capcut {

namespace {

std::string str_field(const nlohmann::json& obj, const char* key) {
    if (!obj.is_object()) return {};
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_string()) return {};
    return it->get<std::string>();
}

bool finite_num(const nlohmann::json& obj, const char* key, double& out) {
    if (!obj.is_object()) return false;
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_number()) return false;
    out = it->get<double>();
    return std::isfinite(out);
}

std::string lower_ascii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

} // namespace

const std::vector<KeyframePropMapping>& supported_keyframe_mappings() {
    static const std::vector<KeyframePropMapping> kMappings = {
        {"scale_x",  "KFTypeScaleX",    false},
        {"scale_y",  "KFTypeScaleY",    false},
        {"opacity",  "KFTypeAlpha",     false},
        {"x",        "KFTypePositionX", false},
        {"y",        "KFTypePositionY", false},
        {"rotation", "KFTypeRotation",  false},
        {"volume",   "KFTypeVolume",    true}
    };
    return kMappings;
}

const KeyframePropMapping* find_keyframe_by_cc_type(const std::string& property_type) {
    for (const auto& m : supported_keyframe_mappings()) {
        if (property_type == m.cc_type) return &m;
    }
    return nullptr;
}

const KeyframePropMapping* find_keyframe_by_dc_prop(const std::string& dc_prop) {
    for (const auto& m : supported_keyframe_mappings()) {
        if (dc_prop == m.dc_prop) return &m;
    }
    return nullptr;
}

bool is_supported_cc_keyframe_type(const std::string& property_type) {
    return find_keyframe_by_cc_type(property_type) != nullptr;
}

bool is_supported_dc_keyframe_prop(const std::string& dc_prop) {
    return find_keyframe_by_dc_prop(dc_prop) != nullptr;
}

double linear_volume_to_db(double linear) {
    if (!std::isfinite(linear) || linear <= 1e-5) return -91.0;
    return std::clamp(20.0 * std::log10(linear), -91.0, 24.0);
}

double db_to_linear_volume(double db) {
    if (!std::isfinite(db) || db <= -90.0) return 0.0;
    return std::clamp(std::pow(10.0, db / 20.0), 0.0, 16.0);
}

double keyframe_value_from_capcut(const KeyframePropMapping& mapping, double cc_val) {
    return mapping.is_volume_db ? linear_volume_to_db(cc_val) : cc_val;
}

double keyframe_value_to_capcut(const KeyframePropMapping& mapping, double dc_val) {
    return mapping.is_volume_db ? db_to_linear_volume(dc_val) : dc_val;
}

const CapCutMaskSpec& mask_spec_for_shape(MaskShape shape) {
    static const CapCutMaskSpec kCircle{
        MaskShape::Circle, "circle", "636075", "\xe5\x9c\x86\xe5\xbd\xa2", "7374021188315517456", "Circle"
    };
    static const CapCutMaskSpec kRectangle{
        MaskShape::Rectangle, "rectangle", "636077", "\xe7\x9f\xa9\xe5\xbd\xa2", "636077", "Rectangle"
    };
    static const CapCutMaskSpec kLinear{
        MaskShape::Linear, "line", "636071", "\xe7\xba\xbf\xe6\x80\xa7", "636071", "Split"
    };
    static const CapCutMaskSpec kMirror{
        MaskShape::Mirror, "mirror", "636073", "\xe9\x95\x9c\xe9\x9d\xa2", "636073", "Mirror"
    };
    static const CapCutMaskSpec kHeart{
        MaskShape::Heart, "geometric_shape", "636079", "\xe7\x88\xb1\xe5\xbf\x83", "636079", "Heart"
    };
    static const CapCutMaskSpec kStar{
        MaskShape::Star, "geometric_shape", "636081", "\xe6\x98\x9f\xe5\xbd\xa2", "636081", "Star"
    };
    switch (shape) {
        case MaskShape::Circle:    return kCircle;
        case MaskShape::Rectangle: return kRectangle;
        case MaskShape::Linear:    return kLinear;
        case MaskShape::Mirror:    return kMirror;
        case MaskShape::Heart:     return kHeart;
        case MaskShape::Star:      return kStar;
    }
    return kCircle;
}

std::optional<MaskShape> parse_capcut_common_mask_shape(const nlohmann::json& mask_mat) {
    if (!mask_mat.is_object()) return std::nullopt;
    const std::string rtype = lower_ascii(str_field(mask_mat, "resource_type"));
    const std::string rid = str_field(mask_mat, "resource_id");
    const std::string name = str_field(mask_mat, "name");
    const std::string lname = lower_ascii(name);

    if (rtype == "circle" || rtype == "ellipse") return MaskShape::Circle;
    if (rtype == "rectangle" || rtype == "rect") return MaskShape::Rectangle;
    if (rtype == "line" || rtype == "linear" || rtype == "split") return MaskShape::Linear;
    if (rtype == "mirror") return MaskShape::Mirror;
    if (rtype == "heart") return MaskShape::Heart;
    if (rtype == "star") return MaskShape::Star;

    if (rtype == "geometric_shape") {
        if (rid == "636079" || rid == "6794051276482023949" ||
            lname.find("heart") != std::string::npos ||
            name.find("\xe7\x88\xb1\xe5\xbf\x83") != std::string::npos) {
            return MaskShape::Heart;
        }
        if (rid == "636081" || rid == "6794051169434997255" ||
            lname.find("star") != std::string::npos ||
            name.find("\xe6\x98\x9f") != std::string::npos) {
            return MaskShape::Star;
        }
    }
    return std::nullopt;
}

bool is_supported_common_mask_material(const nlohmann::json* m) {
    if (!m || !m->is_object()) return false;
    const auto shape = parse_capcut_common_mask_shape(*m);
    if (!shape.has_value()) return false;
    if (!m->contains("config") || !m->at("config").is_object()) return false;
    const auto& cfg = m->at("config");
    double w = 0.0, h = 0.0;
    const bool has_w = finite_num(cfg, "width", w);
    const bool has_h = finite_num(cfg, "height", h);
    if (*shape == MaskShape::Linear) {
        // Linear split masks may omit width/height or store 0.0; finite non-negative is valid.
        return (!has_w || w >= 0.0) && (!has_h || h >= 0.0);
    }
    return has_w && w > 0.0 && has_h && h > 0.0;
}

double mask_center_x_from_capcut(double cx) {
    if (!std::isfinite(cx)) return 0.5;
    return std::clamp(0.5 + cx * 0.5, 0.0, 1.0);
}

double mask_center_y_from_capcut(double cy) {
    if (!std::isfinite(cy)) return 0.5;
    return std::clamp(0.5 - cy * 0.5, 0.0, 1.0);
}

double mask_center_x_to_capcut(double dc_x) {
    if (!std::isfinite(dc_x)) return 0.0;
    const double v = (dc_x - 0.5) * 2.0;
    return std::abs(v) <= 1e-12 ? 0.0 : v;
}

double mask_center_y_to_capcut(double dc_y) {
    if (!std::isfinite(dc_y)) return 0.0;
    const double v = (0.5 - dc_y) * 2.0;
    return std::abs(v) <= 1e-12 ? 0.0 : v;
}

void fill_common_mask_identity(nlohmann::json& mat, MaskShape shape, const std::string& variant) {
    const auto& spec = mask_spec_for_shape(shape);
    const bool is_cc = (variant == "cc");
    mat["type"] = "mask";
    mat["resource_type"] = spec.resource_type;
    mat["resource_id"] = is_cc ? spec.cc_resource_id : spec.lv_resource_id;
    mat["name"] = is_cc ? spec.cc_name : spec.lv_name;
    if (!mat.contains("platform") || !mat.at("platform").is_string()) mat["platform"] = "all";
    if (!mat.contains("category") || !mat.at("category").is_string()) mat["category"] = "video";
    if (!mat.contains("path") || !mat.at("path").is_string()) mat["path"] = "";
}

void write_common_mask_config(nlohmann::json& mat, const ClipMaskItem& item) {
    nlohmann::json cfg = (mat.contains("config") && mat.at("config").is_object())
        ? mat.at("config")
        : nlohmann::json::object();
    cfg["width"] = (std::isfinite(item.width) && item.width > 0.0) ? item.width : 0.5;
    cfg["height"] = (std::isfinite(item.height) && item.height > 0.0) ? item.height : 0.5;
    cfg["rotation"] = std::isfinite(item.rotation) ? item.rotation : 0.0;
    cfg["feather"] = std::max(0.0, std::isfinite(item.feather) ? item.feather : 0.0);
    cfg["roundCorner"] = std::max(0.0, std::isfinite(item.corners) ? item.corners : 0.0);
    cfg["invert"] = item.keep_outside;
    cfg["centerX"] = mask_center_x_to_capcut(item.x);
    cfg["centerY"] = mask_center_y_to_capcut(item.y);
    mat["config"] = std::move(cfg);
}

std::optional<TransitionKind> find_transition_kind_for_capcut(
    const std::string& variant,
    const nlohmann::json& trans_mat) {
    if (!trans_mat.is_object() || str_field(trans_mat, "type") != "transition") return std::nullopt;
    const std::string eid = str_field(trans_mat, "effect_id");
    const std::string rid = str_field(trans_mat, "resource_id");
    const auto* reg = find_capcut_effect_registry_entry(variant, kEffectCategoryTransition, eid, rid);
    if (!reg || reg->status == "unverified") return std::nullopt;
    // For cc Dissolve preserve strict name check so synthetic name-only or tampered tests behave deterministically.
    if (variant == "cc" && eid == "6724846004274729480" && str_field(trans_mat, "name") != "Dissolve") {
        return std::nullopt;
    }
    return parse_transition_kind_opt(reg->target_kind);
}

const CapCutEffectRegistryEntry* find_capcut_transition_entry_for_kind(
    const std::string& variant,
    TransitionKind kind) {
    return find_capcut_effect_registry_by_target(variant, kEffectCategoryTransition, transition_kind_to_string(kind));
}

bool is_verified_capcut_transition(const std::string& variant, const nlohmann::json& m) {
    return find_transition_kind_for_capcut(variant, m).has_value();
}

} // namespace directcut::capcut
