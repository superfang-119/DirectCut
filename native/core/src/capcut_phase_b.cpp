// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_phase_b.hpp"
#include "directcut/capcut_common.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <set>

namespace directcut::capcut {

namespace {

std::string str_field_b(const nlohmann::json& obj, const char* key) {
    if (!obj.is_object()) return {};
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_string()) return {};
    return it->get<std::string>();
}

bool bool_field_b(const nlohmann::json& obj, const char* key, bool def) {
    if (!obj.is_object()) return def;
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_boolean()) return def;
    return it->get<bool>();
}

bool finite_num_b(const nlohmann::json& obj, const char* key, double& out) {
    if (!obj.is_object()) return false;
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_number()) return false;
    out = it->get<double>();
    return std::isfinite(out);
}

std::string lower_ascii_b(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

const nlohmann::json* find_mat_in_doc(const nlohmann::json& mats, const char* bucket, const std::string& id) {
    if (!mats.is_object() || id.empty()) return nullptr;
    auto bit = mats.find(bucket);
    if (bit == mats.end() || !bit->is_array()) return nullptr;
    for (const auto& m : *bit) {
        if (m.is_object() && str_field_b(m, "id") == id) return &m;
    }
    return nullptr;
}

nlohmann::json& ensure_bucket(nlohmann::json& doc, const char* bucket) {
    if (!doc.contains("materials") || !doc["materials"].is_object()) {
        doc["materials"] = nlohmann::json::object();
    }
    auto& mats = doc["materials"];
    if (!mats.contains(bucket) || !mats[bucket].is_array()) {
        mats[bucket] = nlohmann::json::array();
    }
    return mats[bucket];
}

void replace_seg_refs(nlohmann::json& seg, const std::set<std::string>& remove_ids, const std::string& add_id) {
    nlohmann::json out = nlohmann::json::array();
    bool inserted = false;
    if (seg.contains("extra_material_refs") && seg["extra_material_refs"].is_array()) {
        for (const auto& r : seg["extra_material_refs"]) {
            if (r.is_string() && remove_ids.count(r.get<std::string>())) {
                if (!inserted && !add_id.empty()) {
                    out.push_back(add_id);
                    inserted = true;
                }
                continue;
            }
            out.push_back(r);
        }
    }
    if (!inserted && !add_id.empty()) out.push_back(add_id);
    seg["extra_material_refs"] = std::move(out);
}

bool near_b(double a, double b, double eps = 1e-2) {
    return std::isfinite(a) && std::isfinite(b) && std::abs(a - b) <= eps;
}

bool rgba_near_b(const RGBA& a, const RGBA& b, double eps = 0.02) {
    return near_b(a.r, b.r, eps) && near_b(a.g, b.g, eps) && near_b(a.b, b.b, eps) && near_b(a.a, b.a, eps);
}

bool has_basic_grade_values(const ColorGrade& g) {
    return !g.off && (
        std::abs(g.exposure) > 1e-4 || std::abs(g.contrast) > 1e-4 ||
        std::abs(g.saturation) > 1e-4 || std::abs(g.temperature) > 1e-4 ||
        std::abs(g.tint) > 1e-4 || std::abs(g.highlights_level) > 1e-4 ||
        std::abs(g.shadows_level) > 1e-4);
}

} // namespace

const std::vector<MixModeSpec>& supported_mix_mode_specs() {
    // Verified from Apache-2.0 GuanYixuan/pyJianYingDraft metadata/mix_mode_meta.py
    static const std::vector<MixModeSpec> kSpecs = {
        {BlendMode::Multiply,  "6758325895519277582", "871333", "\xe6\xad\xa3\xe7\x89\x87\xe5\x8f\xa0\xe5\xba\x95", "Multiply"},
        {BlendMode::Screen,    "6758325170760323597", "871339", "\xe6\xbb\xa4\xe8\x89\xb2",                         "Screen"},
        {BlendMode::Add,       "6758325800031752712", "871334", "\xe9\xa2\x9c\xe8\x89\xb2\xe5\x87\x8f\xe6\xb7\xa1", "Color Dodge"},
        {BlendMode::Lighten,   "6758324919789949453", "871341", "\xe5\x8f\x98\xe4\xba\xae",                         "Lighten"},
        {BlendMode::Darken,    "6758324839670354445", "871342", "\xe5\x8f\x98\xe6\x9a\x97",                         "Darken"},
        {BlendMode::Overlay,   "6758324989931295240", "871340", "\xe5\x8f\xa0\xe5\x8a\xa0",                         "Overlay"},
        {BlendMode::SoftLight, "6758325439212556814", "871337", "\xe6\x9f\x94\xe5\x85\x89",                         "Soft Light"}
    };
    return kSpecs;
}

const MixModeSpec* find_mix_mode_spec(BlendMode mode) {
    for (const auto& sp : supported_mix_mode_specs()) {
        if (sp.mode == mode) return &sp;
    }
    return nullptr;
}

bool is_mix_mode_effect(const nlohmann::json* m) {
    return m && m->is_object() && str_field_b(*m, "type") == "mix_mode";
}

bool is_basic_adjust_effect(const nlohmann::json* m) {
    if (!m || !m->is_object()) return false;
    if (str_field_b(*m, "type") != "adjust") return false;
    return m->contains("adjust_params") && m->at("adjust_params").is_array();
}

std::optional<BlendMode> parse_capcut_mix_mode(const nlohmann::json& effect_mat) {
    if (!effect_mat.is_object()) return std::nullopt;
    const std::string eid = str_field_b(effect_mat, "effect_id");
    const std::string rid = str_field_b(effect_mat, "resource_id");
    const std::string name = str_field_b(effect_mat, "name");
    const std::string lname = lower_ascii_b(name);

    for (const auto& sp : supported_mix_mode_specs()) {
        if ((!eid.empty() && eid == sp.effect_id) ||
            (!rid.empty() && (rid == sp.lv_resource_id || rid == sp.effect_id)) ||
            (!name.empty() && (name == sp.lv_name || lname == lower_ascii_b(sp.cc_name)))) {
            return sp.mode;
        }
    }
    if (!name.empty()) {
        if (auto parsed = parse_blend_mode_opt(name)) return parsed;
        if (lname == "colordodge" || lname == "color dodge" || lname == "linear dodge") return BlendMode::Add;
    }
    return std::nullopt;
}

std::string rgba_to_hex_rrggbbaa(const RGBA& c) {
    auto byte_ch = [](double v) -> unsigned int {
        const double cl = std::isfinite(v) ? std::clamp(v, 0.0, 1.0) : 0.0;
        return static_cast<unsigned int>(std::lround(cl * 255.0));
    };
    char buf[16];
    std::snprintf(buf, sizeof(buf), "#%02X%02X%02X%02X",
                  byte_ch(c.r), byte_ch(c.g), byte_ch(c.b), byte_ch(c.a));
    return std::string(buf);
}

void import_segment_phase_b(
    const nlohmann::json& segment,
    const std::function<const nlohmann::json*(const std::string& bucket, const std::string& id)>& find_material,
    Clip& clip) {
    if (!segment.is_object()) return;

    // B4: Reverse & Preserve Pitch (is_tone_modify == true means pitch changes with speed)
    if (bool_field_b(segment, "reverse", false)) {
        clip.reversed = true;
    }
    if (segment.contains("is_tone_modify") && segment["is_tone_modify"].is_boolean()) {
        clip.preserve_pitch = !segment["is_tone_modify"].get<bool>();
    }

    // Fallback string mix_mode / blend_mode on segment if present
    for (const char* k : {"mix_mode", "blend_mode"}) {
        const std::string raw = str_field_b(segment, k);
        if (!raw.empty()) {
            if (auto bm = parse_blend_mode_opt(raw); bm.has_value() && *bm != BlendMode::Normal) {
                clip.blend_mode = *bm;
            }
        }
    }

    if (!segment.contains("extra_material_refs") || !segment["extra_material_refs"].is_array()) return;
    std::set<std::string> seen;
    for (const auto& r : segment["extra_material_refs"]) {
        if (!r.is_string()) continue;
        const std::string rid = r.get<std::string>();
        if (rid.empty() || !seen.insert(rid).second) continue;

        // B1 & B5: materials.effects -> mix_mode or adjust
        if (const nlohmann::json* eff = find_material("effects", rid)) {
            if (is_mix_mode_effect(eff) && !clip.blend_mode.has_value()) {
                if (auto bm = parse_capcut_mix_mode(*eff); bm.has_value() && *bm != BlendMode::Normal) {
                    clip.blend_mode = *bm;
                }
            } else if (is_basic_adjust_effect(eff)) {
                ColorGrade g = clip.grade.value_or(ColorGrade{});
                bool any_set = false;
                for (const auto& p : eff->at("adjust_params")) {
                    if (!p.is_object()) continue;
                    const std::string pt = lower_ascii_b(str_field_b(p, "type"));
                    double val = 0.0;
                    if (!finite_num_b(p, "value", val)) continue;
                    val = std::clamp(val, -1.0, 1.0);
                    if (pt == "brightness") { g.exposure = val * 2.0; any_set = true; }
                    else if (pt == "contrast") { g.contrast = val * 50.0; any_set = true; }
                    else if (pt == "saturation") { g.saturation = val * 100.0; any_set = true; }
                    else if (pt == "temperature") { g.temperature = val * 50.0; any_set = true; }
                    else if (pt == "tone" || pt == "tint") { g.tint = val * 50.0; any_set = true; }
                    else if (pt == "highlight") { g.highlights_level = val * 100.0; any_set = true; }
                    else if (pt == "shadow") { g.shadows_level = val * 100.0; any_set = true; }
                }
                if (any_set && has_basic_grade_values(g)) {
                    clip.grade = g;
                }
            }
        }

        // B2: materials.chromas -> Clip.green_screen (ChromaKey)
        if (!clip.green_screen.has_value()) {
            if (const nlohmann::json* chr = find_material("chromas", rid)) {
                if (chr->is_object() && str_field_b(*chr, "type") == "chroma") {
                    ChromaKey ck;
                    ck.on = true;
                    const std::string col_str = str_field_b(*chr, "color");
                    if (auto parsed = parse_color(col_str)) {
                        ck.key_color = *parsed;
                        ck.blue = (parsed->b > parsed->g && parsed->b > parsed->r);
                    }
                    double v = 0.0;
                    if (finite_num_b(*chr, "intensity_value", v)) ck.threshold = std::clamp(v * 100.0, 0.0, 100.0);
                    if (finite_num_b(*chr, "edge_smooth_value", v)) ck.feather = std::clamp(v * 100.0, 0.0, 100.0);
                    if (finite_num_b(*chr, "spill_value", v)) ck.spill = std::clamp(v * 100.0, 0.0, 100.0);
                    if (finite_num_b(*chr, "shadow_value", v)) ck.shadows = std::clamp(v * 100.0, 0.0, 100.0);
                    clip.green_screen = ck;
                }
            }
        }

        // B3: materials.canvases -> Clip.background_fill (ignore default empty placeholder canvas_color)
        if (!clip.background_fill.has_value()) {
            if (const nlohmann::json* cnv = find_material("canvases", rid)) {
                if (cnv->is_object()) {
                    const std::string ctype = lower_ascii_b(str_field_b(*cnv, "type"));
                    double blur = 0.0;
                    const bool has_blur = finite_num_b(*cnv, "blur", blur) && blur > 1e-6;
                    const std::string col_str = str_field_b(*cnv, "color");
                    if (ctype == "canvas_blur" && has_blur) {
                        BackgroundFill bf;
                        bf.mode = "blur";
                        bf.blur_radius = std::clamp(blur * 48.0, 2.0, 64.0);
                        bf.dim = 0.0;
                        clip.background_fill = bf;
                    } else if (ctype == "canvas_color" && !col_str.empty()) {
                        if (auto parsed = parse_color(col_str)) {
                            BackgroundFill bf;
                            bf.mode = "solid";
                            bf.color = *parsed;
                            clip.background_fill = bf;
                        }
                    }
                }
            }
        }
    }
}

PhaseBMaterialIndex build_phase_b_material_index(const nlohmann::json& document) {
    PhaseBMaterialIndex idx;
    if (!document.is_object() || !document.contains("materials") || !document["materials"].is_object()) {
        return idx;
    }
    const auto& mats = document["materials"];
    if (auto it = mats.find("effects"); it != mats.end() && it->is_array()) {
        for (const auto& m : *it) {
            if (!m.is_object()) continue;
            const std::string id = str_field_b(m, "id");
            if (id.empty()) continue;
            if (is_mix_mode_effect(&m)) idx.mix_mode_ids.insert(id);
            else if (is_basic_adjust_effect(&m)) idx.adjust_ids.insert(id);
        }
    }
    if (auto it = mats.find("chromas"); it != mats.end() && it->is_array()) {
        for (const auto& m : *it) {
            if (!m.is_object()) continue;
            const std::string id = str_field_b(m, "id");
            if (!id.empty() && str_field_b(m, "type") == "chroma") idx.chroma_ids.insert(id);
        }
    }
    if (auto it = mats.find("canvases"); it != mats.end() && it->is_array()) {
        for (const auto& m : *it) {
            if (!m.is_object()) continue;
            const std::string id = str_field_b(m, "id");
            if (id.empty()) continue;
            idx.canvas_ids.insert(id);
            const std::string ct = lower_ascii_b(str_field_b(m, "type"));
            double bv = 0.0;
            if (ct == "canvas_color" && str_field_b(m, "color").empty() &&
                (!finite_num_b(m, "blur", bv) || bv <= 1e-6)) {
                idx.placeholder_canvas_ids.insert(id);
            }
        }
    }
    return idx;
}

void export_segment_phase_b(
    nlohmann::json& document,
    nlohmann::json& segment,
    const Clip& clip,
    const std::string& variant,
    const std::function<std::string(const std::string& bucket)>& make_unique_id,
    PhaseBExpectedCheck& expected_out,
    const PhaseBMaterialIndex* mat_index) {
    expected_out = PhaseBExpectedCheck{};
    const bool is_cc = (variant == "cc");
    const nlohmann::json* mats_ro = (document.contains("materials") && document["materials"].is_object())
        ? &document["materials"]
        : nullptr;

    // B4: Reverse & Preserve Pitch
    const bool rev = clip.reversed.value_or(false);
    if (rev || segment.contains("reverse")) {
        segment["reverse"] = rev;
    }
    const bool tone_mod = !clip.preserve_pitch;
    if (tone_mod || segment.contains("is_tone_modify")) {
        segment["is_tone_modify"] = tone_mod;
    }
    expected_out.reversed = rev;
    expected_out.preserve_pitch = clip.preserve_pitch;

    const BlendMode bm = clip.effective_blend_mode();
    expected_out.blend_mode = bm;
    const bool clip_has_phase_b_mats =
        (bm != BlendMode::Normal) ||
        (clip.green_screen.has_value() && clip.green_screen->on) ||
        (clip.background_fill.has_value() && clip.background_fill->is_active()) ||
        (clip.grade.has_value() && has_basic_grade_values(*clip.grade));

    // O(1) zero-allocation fast path for standard clips when no Phase B materials exist
    if (mat_index && !clip_has_phase_b_mats && !mat_index->has_any_non_placeholder()) {
        return;
    }

    // Collect existing segment refs by Phase B kind (O(1) via mat_index when supplied)
    std::set<std::string> old_mix_refs, old_chroma_refs, old_canvas_refs, old_adjust_refs;
    bool old_canvas_was_placeholder = false;
    if (segment.contains("extra_material_refs") && segment["extra_material_refs"].is_array()) {
        for (const auto& r : segment["extra_material_refs"]) {
            if (!r.is_string()) continue;
            const std::string& rid = r.get_ref<const std::string&>();
            if (mat_index) {
                if (mat_index->mix_mode_ids.count(rid)) old_mix_refs.insert(rid);
                if (mat_index->adjust_ids.count(rid)) old_adjust_refs.insert(rid);
                if (mat_index->chroma_ids.count(rid)) old_chroma_refs.insert(rid);
                if (mat_index->canvas_ids.count(rid)) {
                    if (mat_index->placeholder_canvas_ids.count(rid)) old_canvas_was_placeholder = true;
                    old_canvas_refs.insert(rid);
                }
            } else if (mats_ro) {
                if (is_mix_mode_effect(find_mat_in_doc(*mats_ro, "effects", rid))) old_mix_refs.insert(rid);
                if (is_basic_adjust_effect(find_mat_in_doc(*mats_ro, "effects", rid))) old_adjust_refs.insert(rid);
                if (const auto* cm = find_mat_in_doc(*mats_ro, "chromas", rid); cm && str_field_b(*cm, "type") == "chroma") {
                    old_chroma_refs.insert(rid);
                }
                if (const auto* cnv = find_mat_in_doc(*mats_ro, "canvases", rid)) {
                    const std::string ct = lower_ascii_b(str_field_b(*cnv, "type"));
                    double bv = 0.0;
                    const bool placeholder = (ct == "canvas_color" && str_field_b(*cnv, "color").empty() &&
                                              (!finite_num_b(*cnv, "blur", bv) || bv <= 1e-6));
                    if (placeholder) old_canvas_was_placeholder = true;
                    old_canvas_refs.insert(rid);
                }
            }
        }
    }

    // B1: BlendMode -> materials.effects[type="mix_mode"]
    if (bm != BlendMode::Normal) {
        if (const MixModeSpec* sp = find_mix_mode_spec(bm)) {
            const std::string nid = make_unique_id("effects");
            auto& bucket = ensure_bucket(document, "effects");
            bucket.push_back({
                {"id", nid},
                {"type", "mix_mode"},
                {"name", is_cc ? sp->cc_name : sp->lv_name},
                {"effect_id", sp->effect_id},
                {"resource_id", is_cc ? sp->effect_id : sp->lv_resource_id},
                {"value", 1.0},
                {"apply_target_type", 0},
                {"platform", "all"},
                {"source_platform", is_cc ? 1 : 0},
                {"category_id", ""},
                {"category_name", ""},
                {"sub_type", "none"},
                {"time_range", nullptr}
            });
            replace_seg_refs(segment, old_mix_refs, nid);
        }
    } else if (!old_mix_refs.empty()) {
        replace_seg_refs(segment, old_mix_refs, "");
    }

    // B2: ChromaKey -> materials.chromas
    if (clip.green_screen.has_value() && clip.green_screen->on) {
        const ChromaKey& ck = *clip.green_screen;
        const RGBA key_col = ck.key_color.value_or(ck.blue ? RGBA{0.0, 0.25, 0.95, 1.0} : RGBA{0.0, 0.85, 0.25, 1.0});
        const std::string nid = make_unique_id("chromas");
        auto& bucket = ensure_bucket(document, "chromas");
        bucket.push_back({
            {"id", nid},
            {"type", "chroma"},
            {"version", "v2"},
            {"color", rgba_to_hex_rrggbbaa(key_col)},
            {"intensity_value", std::clamp(ck.threshold / 100.0, 0.0, 1.0)},
            {"edge_smooth_value", std::clamp(ck.feather / 100.0, 0.0, 1.0)},
            {"spill_value", std::clamp(ck.spill.value_or(0.0) / 100.0, 0.0, 1.0)},
            {"shadow_value", std::clamp(ck.shadows.value_or(0.0) / 100.0, 0.0, 1.0)},
            {"should_transfer_color", true}
        });
        replace_seg_refs(segment, old_chroma_refs, nid);
        expected_out.has_chroma = true;
        expected_out.chroma = ck;
        expected_out.chroma.key_color = key_col;
        expected_out.chroma.spill = ck.spill.value_or(0.0);
        expected_out.chroma.shadows = ck.shadows.value_or(0.0);
    } else if (!old_chroma_refs.empty()) {
        replace_seg_refs(segment, old_chroma_refs, "");
    }

    // B3: BackgroundFill -> materials.canvases
    if (clip.background_fill.has_value() && clip.background_fill->is_active()) {
        const BackgroundFill& bf = *clip.background_fill;
        const std::string nid = make_unique_id("canvases");
        auto& bucket = ensure_bucket(document, "canvases");
        if (bf.mode == "blur") {
            const double blur_norm = std::clamp(bf.blur_radius / 48.0, 0.0625, 1.0);
            bucket.push_back({
                {"id", nid},
                {"type", "canvas_blur"},
                {"blur", blur_norm},
                {"color", ""},
                {"image", ""},
                {"album_image", ""},
                {"source_platform", 0}
            });
            expected_out.has_bg_fill = true;
            expected_out.bg_fill = bf;
            expected_out.bg_fill.blur_radius = std::clamp(blur_norm * 48.0, 2.0, 64.0);
        } else if (bf.mode == "solid") {
            bucket.push_back({
                {"id", nid},
                {"type", "canvas_color"},
                {"blur", 0.0},
                {"color", rgba_to_hex_rrggbbaa(bf.color)},
                {"image", ""},
                {"album_image", ""},
                {"source_platform", 0}
            });
            expected_out.has_bg_fill = true;
            expected_out.bg_fill = bf;
        }
        replace_seg_refs(segment, old_canvas_refs, nid);
    } else if (!old_canvas_refs.empty() && !old_canvas_was_placeholder) {
        replace_seg_refs(segment, old_canvas_refs, "");
    }

    // B5: ColorGrade basic sliders -> materials.effects[type="adjust"]
    if (clip.grade.has_value() && has_basic_grade_values(*clip.grade)) {
        const ColorGrade& g = *clip.grade;
        nlohmann::json params = nlohmann::json::array();
        auto push_p = [&](const char* name, double norm_val) {
            if (std::abs(norm_val) > 1e-4) {
                params.push_back({{"type", name}, {"value", std::clamp(norm_val, -1.0, 1.0)}});
            }
        };
        push_p("brightness", g.exposure / 2.0);
        push_p("contrast", g.contrast / 50.0);
        push_p("saturation", g.saturation / 100.0);
        push_p("temperature", g.temperature / 50.0);
        push_p("tone", g.tint / 50.0);
        push_p("highlight", g.highlights_level / 100.0);
        push_p("shadow", g.shadows_level / 100.0);
        if (!params.empty()) {
            const std::string nid = make_unique_id("effects");
            auto& bucket = ensure_bucket(document, "effects");
            bucket.push_back({
                {"id", nid},
                {"type", "adjust"},
                {"name", "Adjust"},
                {"apply_target_type", 0},
                {"platform", "all"},
                {"source_platform", is_cc ? 1 : 0},
                {"adjust_params", std::move(params)}
            });
            replace_seg_refs(segment, old_adjust_refs, nid);
            expected_out.has_adjust = true;
            expected_out.grade = g;
        }
    } else if (!old_adjust_refs.empty()) {
        replace_seg_refs(segment, old_adjust_refs, "");
    }
}

bool verify_clip_phase_b_roundtrip(
    const Clip& reimported,
    const PhaseBExpectedCheck& expected,
    std::string& detail_out) {
    if (reimported.effective_blend_mode() != expected.blend_mode) {
        detail_out = "blend_mode mismatch";
        return false;
    }
    if (reimported.reversed.value_or(false) != expected.reversed) {
        detail_out = "reversed mismatch";
        return false;
    }
    if (reimported.preserve_pitch != expected.preserve_pitch) {
        detail_out = "preserve_pitch mismatch";
        return false;
    }
    if (expected.has_chroma) {
        if (!reimported.green_screen.has_value() || !reimported.green_screen->on) {
            detail_out = "chroma missing";
            return false;
        }
        const auto& rc = *reimported.green_screen;
        const auto& ec = expected.chroma;
        if (!near_b(rc.threshold, ec.threshold, 0.5) || !near_b(rc.feather, ec.feather, 0.5) ||
            !near_b(rc.spill.value_or(0.0), ec.spill.value_or(0.0), 0.5) ||
            !near_b(rc.shadows.value_or(0.0), ec.shadows.value_or(0.0), 0.5) ||
            (ec.key_color.has_value() && (!rc.key_color.has_value() || !rgba_near_b(*rc.key_color, *ec.key_color)))) {
            detail_out = "chroma params mismatch";
            return false;
        }
    } else if (reimported.green_screen.has_value() && reimported.green_screen->on) {
        detail_out = "unexpected chroma";
        return false;
    }

    if (expected.has_bg_fill) {
        if (!reimported.background_fill.has_value() || reimported.background_fill->mode != expected.bg_fill.mode) {
            detail_out = "background_fill mode mismatch";
            return false;
        }
        if (expected.bg_fill.mode == "blur" &&
            !near_b(reimported.background_fill->blur_radius, expected.bg_fill.blur_radius, 0.5)) {
            detail_out = "background_fill blur mismatch";
            return false;
        }
        if (expected.bg_fill.mode == "solid" &&
            !rgba_near_b(reimported.background_fill->color, expected.bg_fill.color)) {
            detail_out = "background_fill color mismatch";
            return false;
        }
    } else if (reimported.background_fill.has_value() && reimported.background_fill->is_active()) {
        detail_out = "unexpected background_fill";
        return false;
    }

    if (expected.has_adjust) {
        if (!reimported.grade.has_value()) {
            detail_out = "adjust grade missing";
            return false;
        }
        const auto& rg = *reimported.grade;
        const auto& eg = expected.grade;
        if (!near_b(rg.exposure, eg.exposure, 0.05) || !near_b(rg.contrast, eg.contrast, 0.5) ||
            !near_b(rg.saturation, eg.saturation, 0.5) || !near_b(rg.temperature, eg.temperature, 0.5) ||
            !near_b(rg.tint, eg.tint, 0.5) || !near_b(rg.highlights_level, eg.highlights_level, 0.5) ||
            !near_b(rg.shadows_level, eg.shadows_level, 0.5)) {
            detail_out = "adjust grade values mismatch";
            return false;
        }
    }
    return true;
}

} // namespace directcut::capcut
