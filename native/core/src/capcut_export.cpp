// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/capcut_import.hpp"
#include "directcut/capcut_common.hpp"
#include "directcut/capcut_crypto.hpp"
#include "directcut/capcut_effect_registry.hpp"
#include "directcut/str_util.hpp"
#include "capcut_fast_index.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <map>
#include <set>
#include <stdexcept>
#include <utility>
#include <vector>

namespace fs = std::filesystem;

namespace directcut {

using capcut::array_field_or_empty;
using capcut::bool_field;
using capcut::canonical_path;
using capcut::draft_root_from_source_file;
using capcut::number_field;
using capcut::object_field_or_empty;
using capcut::seconds_to_microseconds;
using capcut::string_field;
using capcut::text_content_object;
using capcut::text_from_material;

namespace {

bool same_fs_path(const fs::path& a, const fs::path& b) {
    const std::string sa = path_to_generic_utf8(canonical_path(a));
    const std::string sb = path_to_generic_utf8(canonical_path(b));
#ifdef _WIN32
    return to_lower_ascii(sa) == to_lower_ascii(sb);
#else
    return sa == sb;
#endif
}

void compute_utf16_boundaries(const std::string& text, size_t& out_units, std::vector<bool>& out_boundary) {
    size_t units = 0;
    std::vector<size_t> interiors;
    for (size_t i = 0; i < text.size();) {
        const unsigned char lead = static_cast<unsigned char>(text[i]);
        uint32_t cp = lead;
        size_t width = 1;
        if ((lead & 0xE0u) == 0xC0u && i + 1 < text.size()) {
            cp = ((lead & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu);
            width = 2;
        } else if ((lead & 0xF0u) == 0xE0u && i + 2 < text.size()) {
            cp = ((lead & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6) |
                (static_cast<unsigned char>(text[i + 2]) & 0x3Fu);
            width = 3;
        } else if ((lead & 0xF8u) == 0xF0u && i + 3 < text.size()) {
            cp = ((lead & 0x07u) << 18) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 12) |
                ((static_cast<unsigned char>(text[i + 2]) & 0x3Fu) << 6) |
                (static_cast<unsigned char>(text[i + 3]) & 0x3Fu);
            width = 4;
        }
        if (cp > 0xFFFFu) interiors.push_back(units + 1);
        units += cp > 0xFFFFu ? 2u : 1u;
        i += width;
    }
    out_units = units;
    out_boundary.assign(units + 1, true);
    for (const size_t pos : interiors) {
        if (pos < out_boundary.size()) out_boundary[pos] = false;
    }
}

nlohmann::json color_for_existing_field(const nlohmann::json& existing, const RGBA& color) {
    if (existing.is_array()) {
        if (existing.size() == 3) return nlohmann::json::array({color.r, color.g, color.b});
        return nlohmann::json::array({color.r, color.g, color.b, color.a});
    }
    if (existing.is_object()) {
        return {{"r", color.r}, {"g", color.g}, {"b", color.b}, {"a", color.a}};
    }
    if (existing.is_string()) {
        const std::string s = existing.get<std::string>();
        if (s.size() == 7 && s.front() == '#' && color.a >= 0.999) {
            return capcut::rgba_to_hex_string(color, false);
        }
    }
    return capcut::rgba_to_hex_string(color, true);
}

std::string ratio_string(int w, int h) {
    if (w <= 0 || h <= 0) return "original";
    int a = w, b = h;
    while (b != 0) { const int t = a % b; a = b; b = t; }
    const int g = std::max(1, a);
    return std::to_string(w / g) + ":" + std::to_string(h / g);
}

double normalized_speed(double s) {
    if (!std::isfinite(s)) return 1.0;
    return std::max(0.05, s);
}

double volume_from_gain(double g) {
    if (!std::isfinite(g) || g <= -91.0) return 0.0;
    return std::pow(10.0, std::min(g, 60.0) / 20.0);
}

double gain_db_from_volume(double v) {
    return v <= 0.0 ? -91.0 : 20.0 * std::log10(v);
}

bool non_empty_curve_value(const nlohmann::json& value) {
    if (value.is_null()) return false;
    if (value.is_string() || value.is_array() || value.is_object()) return !value.empty();
    return true;
}

std::optional<RGBA> style_entry_color_of(const nlohmann::json& style) {
    const auto& fill = object_field_or_empty(style, "fill");
    const auto& content = object_field_or_empty(fill, "content");
    const auto& solid = object_field_or_empty(content, "solid");
    if (!solid.contains("color")) return std::nullopt;
    auto color = capcut::parse_color(solid.at("color"));
    if (color.has_value() && solid.contains("alpha") && solid.at("alpha").is_number()) {
        const double alpha = solid.at("alpha").get<double>();
        if (std::isfinite(alpha)) color->a = std::clamp(color->a * std::clamp(alpha, 0.0, 1.0), 0.0, 1.0);
    }
    return color;
}

std::optional<int> style_font_weight_of(const nlohmann::json& style) {
    if (!style.is_object()) return std::nullopt;
    for (const char* key : {"font_weight", "fontWeight"}) {
        auto it = style.find(key);
        if (it != style.end() && it->is_number()) {
            const double w = it->get<double>();
            if (std::isfinite(w)) return static_cast<int>(std::lround(std::clamp(w, 100.0, 900.0)));
        }
    }
    auto bold_it = style.find("bold");
    if (bold_it != style.end() && bold_it->is_boolean()) return bold_it->get<bool>() ? 700 : 400;
    return std::nullopt;
}

std::optional<std::string> style_font_name_of(const nlohmann::json& style) {
    for (const char* key : {"font_name", "fontName", "fontFamily"}) {
        const std::string v = string_field(style, key);
        if (!v.empty()) return v;
    }
    const auto& font = object_field_or_empty(style, "font");
    for (const char* key : {"family", "name"}) {
        const std::string v = string_field(font, key);
        if (!v.empty()) return v;
    }
    return std::nullopt;
}

struct ExpectedRange {
    uint32_t start = 0;
    uint32_t end = 0;
    std::optional<RGBA> color;
    std::optional<int> font_weight;
    std::optional<std::string> font_name;
    std::optional<double> font_scale;
    double merged_size = 15.0;
};

struct ExpectedCaptionCheck {
    std::string segment_id;
    std::string text;
    double time = 0.0;
    double end = 0.0;
    double base_size = 15.0;
    std::string material_font_name;
    std::optional<RGBA> material_text_color;
    bool outline = false;
    double outline_width = 0.0;
    std::optional<RGBA> outline_color;
    size_t utf16_units = 0;
    std::vector<ExpectedRange> ranges;
    bool expected_fade_motion = false;
    size_t dropped_ranges = 0;
    bool model_ranges_valid = false;
    bool has_model_ranges = false;
    std::vector<CaptionStyleRange> model_style_ranges;
};

struct ExpectedFxCheck {
    std::string id;
    std::string kind;
    double intensity = 0.5;
};

struct ExpectedMaskCheck {
    std::string id;
    bool enabled = true;
    double width = 0.5;
    double height = 0.5;
    double rotation = 0.0;
    double feather = 0.0;
    double corners = 0.0;
    bool keep_outside = false;
};

struct ExpectedClipCheck {
    std::string segment_id;
    std::string material_id;
    double start = 0.0;
    double duration = 0.0;
    double source_start = 0.0;
    double speed = 1.0;
    double gain_db = 0.0;
    ClipTransform transform;
    double alpha = 1.0;
    std::string expected_path;
    std::string expected_bucket;
    std::map<std::string, std::vector<KeyframePoint>> expected_keyframes;
    std::vector<ExpectedMaskCheck> expected_masks;
    double expected_fade_in = 0.0;
    double expected_fade_out = 0.0;
    bool expected_fade_ref = false;
    std::optional<double> model_transition_in_duration;
    bool check_speed_material = false;
    bool expect_constant_speed_mat = true;
    double expected_speed_mat_value = 1.0;
    bool expect_speed_curve_preserved = false;
    double preserved_curve_mode = 0.0;
    nlohmann::json preserved_curve_value;
    std::vector<ExpectedFxCheck> expected_fx;
};

struct ExpectedAssetCheck {
    std::string bucket;
    std::string material_id;
    std::string path;
    std::string local_material_id;
    double duration_sec = 0.0;
    int width = 0;
    int height = 0;
    MediaKind kind = MediaKind::Video;
    bool meta_ok = false;
};

struct AssetMaterialRef {
    std::string bucket;
    size_t index = 0;
    std::string material_id;
    bool valid = false;
};

struct StagingGuard {
    fs::path dir;
    bool released = false;
    ~StagingGuard() {
        if (!released && !dir.empty()) {
            std::error_code ec;
            fs::remove_all(dir, ec);
        }
    }
};

void write_json_pretty(const fs::path& path, const nlohmann::json& value, std::string* out_written = nullptr) {
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("Cannot open output file for writing: " + path_to_generic_utf8(path));
    std::string text = value.dump(2);
    out.write(text.data(), static_cast<std::streamsize>(text.size()));
    out.close();
    if (!out) throw std::runtime_error("Failed writing JSON file: " + path_to_generic_utf8(path));
    if (out_written) *out_written = std::move(text);
}

nlohmann::json make_default_text_material(const std::string& id, const CaptionStyle& style) {
    return {
        {"id", id},
        {"type", "text"},
        {"font_size", std::clamp(style.size, 1.0, 500.0)},
        {"text_color", capcut::rgba_to_hex_string(style.text_color.value_or(RGBA{1.0, 1.0, 1.0, 1.0}), true)},
        {"border_width", style.outline ? style.outline_width.value_or(4.0) : 0.0},
        {"border_color", capcut::rgba_to_hex_string(style.outline_color.value_or(RGBA{0.0, 0.0, 0.0, 1.0}), true)},
        {"font_name", style.font_name.value_or("")},
        {"content", std::string("{}")}
    };
}

void update_text_material_json(nlohmann::json& material, const CaptionOverride& ov, const CaptionStyle& style,
                               ExpectedCaptionCheck& ec, nlohmann::json& warnings) {
    bool content_is_string = true;
    nlohmann::json content = text_content_object(material, &content_is_string);
    const nlohmann::json source_styles = array_field_or_empty(content, "styles");
    content["text"] = ov.text;
    if (!content.contains("styles") || !content.at("styles").is_array()) content["styles"] = nlohmann::json::array();

    const double style_size = std::isfinite(style.size) ? style.size : 64.0;
    const double base_size = std::clamp(style_size, 1.0, 500.0);
    material["font_size"] = base_size;
    if (style.font_name.has_value() && !style.font_name->empty()) {
        material["font_name"] = *style.font_name;
    }
    if (style.text_color.has_value()) {
        const nlohmann::json existing = material.value("text_color", nlohmann::json());
        material["text_color"] = color_for_existing_field(existing, *style.text_color);
    }
    const double existing_bw = number_field(material, "border_width", 0.0);
    double bw_out = style.outline ? style.outline_width.value_or(existing_bw > 0.0 ? existing_bw : 4.0) : 0.0;
    if (!std::isfinite(bw_out) || bw_out < 0.0) bw_out = 0.0;
    material["border_width"] = bw_out;
    if (style.outline_color.has_value()) {
        const nlohmann::json existing_bc = material.value("border_color", nlohmann::json());
        material["border_color"] = color_for_existing_field(existing_bc, *style.outline_color);
    }

    std::vector<bool> boundary;
    compute_utf16_boundaries(ov.text, ec.utf16_units, boundary);
    ec.text = ov.text;
    ec.base_size = base_size;
    ec.material_font_name = string_field(material, "font_name");
    ec.material_text_color = material.contains("text_color") ? capcut::parse_color(material.at("text_color")) : std::nullopt;
    const double out_bw = number_field(material, "border_width", 0.0);
    ec.outline = out_bw > 0.0;
    ec.outline_width = out_bw > 0.0 ? out_bw : 0.0;
    ec.outline_color = material.contains("border_color") ? capcut::parse_color(material.at("border_color")) : std::nullopt;

    ec.ranges.clear();
    nlohmann::json styles_out = nlohmann::json::array();

    std::vector<std::pair<uint32_t, uint32_t>> spans;
    struct RangeSpec { uint32_t s = 0, e = 0; std::optional<RGBA> color; std::optional<int> fw; std::optional<double> scale; std::optional<std::string> fn; };
    std::vector<RangeSpec> specs;
    if (!ov.style_ranges.empty()) {
        for (const auto& sr : ov.style_ranges) {
            const uint32_t s = std::min<uint32_t>(sr.start, static_cast<uint32_t>(ec.utf16_units));
            const uint32_t e = std::min<uint32_t>(sr.end, static_cast<uint32_t>(ec.utf16_units));
            bool ok = s < e && s < boundary.size() && e < boundary.size() && boundary[s] && boundary[e];
            for (const auto& sp : spans) {
                if (s < sp.second && e > sp.first) { ok = false; break; }
            }
            if (!ok) {
                ++ec.dropped_ranges;
                capcut::append_warning(warnings, "invalid_export_style_range",
                    "Skipped an invalid, overlapping or surrogate-splitting caption style range during export.",
                    ov.id.value_or(""), "text_range_styles", "", "warning", false);
                continue;
            }
            spans.push_back({s, e});
            specs.push_back({s, e,
                sr.color.has_value() ? sr.color : std::optional<RGBA>(style.text_color.value_or(RGBA{1.0, 1.0, 1.0, 1.0})),
                sr.font_weight.has_value() ? sr.font_weight : style.font_weight,
                sr.font_scale, sr.font_name.has_value() ? sr.font_name : style.font_name});
        }
    } else if (ec.utf16_units > 0) {
        specs.push_back({0, static_cast<uint32_t>(ec.utf16_units),
            style.text_color.value_or(RGBA{1.0, 1.0, 1.0, 1.0}), style.font_weight, std::nullopt, style.font_name});
    }

    for (size_t k = 0; k < specs.size(); ++k) {
        const RangeSpec& spec = specs[k];
        nlohmann::json entry;
        if (k < source_styles.size() && source_styles.at(k).is_object()) {
            entry = source_styles.at(k);
        } else {
            entry = {
                {"fill", {{"content", {{"render_type", "solid"}, {"solid", nlohmann::json::object()}}}}},
                {"range", nlohmann::json::array({spec.s, spec.e})}
            };
        }
        entry["range"] = nlohmann::json::array({spec.s, spec.e});

        double raw_scale = spec.scale.value_or(1.0);
        if (!std::isfinite(raw_scale)) raw_scale = 1.0;
        const double scale = std::clamp(raw_scale, 0.25, 4.0);
        const double entry_size = std::clamp(base_size * scale, 1.0, 500.0);
        entry["size"] = entry_size;

        nlohmann::json fill = object_field_or_empty(entry, "fill");
        if (!fill.is_object()) fill = nlohmann::json::object();
        nlohmann::json fcontent = object_field_or_empty(fill, "content");
        if (!fcontent.is_object()) fcontent = nlohmann::json::object();
        fcontent["render_type"] = "solid";
        nlohmann::json solid = object_field_or_empty(fcontent, "solid");
        if (!solid.is_object()) solid = nlohmann::json::object();
        const RGBA col = spec.color.value_or(RGBA{1.0, 1.0, 1.0, 1.0});
        if (solid.value("color", nlohmann::json()).is_string()) {
            solid["color"] = capcut::rgba_to_hex_string(col, false);
        } else if (solid.value("color", nlohmann::json()).is_array() && solid.at("color").size() == 4) {
            solid["color"] = nlohmann::json::array({col.r, col.g, col.b, col.a});
        } else {
            solid["color"] = capcut::rgba_to_color_array(col);
        }
        solid["alpha"] = std::clamp(std::isfinite(col.a) ? col.a : 1.0, 0.0, 1.0);
        if (fill.contains("alpha") && fill.at("alpha").is_number()) fill["alpha"] = solid.at("alpha");
        fcontent["solid"] = solid;
        fill["content"] = fcontent;
        entry["fill"] = fill;

        if (spec.fw.has_value()) {
            const int w = std::clamp(*spec.fw, 100, 900);
            if (entry.contains("font_weight")) entry["font_weight"] = w;
            else if (entry.contains("fontWeight")) entry["fontWeight"] = w;
            else entry["font_weight"] = w;
            if (entry.contains("bold")) entry["bold"] = (w >= 600);
        }
        if (spec.fn.has_value() && !spec.fn->empty()) {
            if (entry.contains("font_name")) entry["font_name"] = *spec.fn;
            else if (entry.contains("fontName")) entry["fontName"] = *spec.fn;
            else if (entry.contains("fontFamily")) entry["fontFamily"] = *spec.fn;
            else if (entry.value("font", nlohmann::json::object()).is_object() &&
                     entry.value("font", nlohmann::json::object()).contains("family")) {
                entry["font"]["family"] = *spec.fn;
            } else {
                entry["font_name"] = *spec.fn;
            }
        }

        ExpectedRange er;
        er.start = spec.s;
        er.end = spec.e;
        er.color = style_entry_color_of(entry);
        er.font_weight = style_font_weight_of(entry);
        er.font_name = style_font_name_of(entry);
        const double written_size = number_field(entry, "size", base_size);
        er.merged_size = std::clamp(written_size, 1.0, 500.0);
        er.font_scale = (written_size > 0.0 && base_size > 0.0)
            ? std::optional<double>(std::clamp(written_size / base_size, 0.25, 4.0)) : std::nullopt;
        styles_out.push_back(std::move(entry));
        ec.ranges.push_back(std::move(er));
    }
    content["styles"] = std::move(styles_out);
    material["content"] = content_is_string ? nlohmann::json(content.dump()) : nlohmann::json(content);
}

struct ValidKfPoint {
    int64_t time_us = 0;
    double value = 0.0;
    const KeyframePoint* src = nullptr;
};

std::vector<ValidKfPoint> filter_sorted_valid_kf_points(const std::vector<KeyframePoint>& track, size_t* skipped_out) {
    std::vector<ValidKfPoint> raw;
    size_t skipped = 0;
    for (const auto& kp : track) {
        if (!std::isfinite(kp.time) || kp.time < 0.0 || kp.time > 1e9 || !std::isfinite(kp.value)) {
            ++skipped;
            continue;
        }
        raw.push_back({seconds_to_microseconds(kp.time), kp.value, &kp});
    }
    std::stable_sort(raw.begin(), raw.end(), [](const ValidKfPoint& a, const ValidKfPoint& b) { return a.time_us < b.time_us; });
    std::vector<ValidKfPoint> uniq;
    for (const auto& p : raw) {
        if (!uniq.empty() && p.time_us - uniq.back().time_us <= 0) { ++skipped; continue; }
        uniq.push_back(p);
    }
    if (skipped_out) *skipped_out = skipped;
    return uniq;
}

void push_degradation(nlohmann::json& list, const std::string& code, const std::string& feature,
                      const std::string& seg_id, const std::string& detail) {
    list.push_back({{"code", code}, {"feature", feature}, {"segmentId", seg_id},
                    {"detail", detail}, {"lossless", false}});
}

void update_media_segment_json(nlohmann::json& seg, const Clip& clip, const std::string& material_id) {
    nlohmann::json target = object_field_or_empty(seg, "target_timerange");
    if (!target.is_object()) target = nlohmann::json::object();
    target["start"] = seconds_to_microseconds(clip.start);
    target["duration"] = std::max<int64_t>(1, seconds_to_microseconds(clip.duration));
    seg["target_timerange"] = target;

    const double speed = normalized_speed(clip.speed);
    nlohmann::json source = object_field_or_empty(seg, "source_timerange");
    if (!source.is_object()) source = nlohmann::json::object();
    source["start"] = seconds_to_microseconds(clip.source_start);
    source["duration"] = std::max<int64_t>(1, seconds_to_microseconds(clip.duration * speed));
    seg["source_timerange"] = source;

    seg["speed"] = speed;
    seg["volume"] = volume_from_gain(clip.gain_db);
    if (!material_id.empty()) seg["material_id"] = material_id;

    nlohmann::json cj = object_field_or_empty(seg, "clip");
    if (!cj.is_object()) cj = nlohmann::json::object();
    const ClipTransform t = clip.transform.value_or(ClipTransform{});
    nlohmann::json scale = object_field_or_empty(cj, "scale");
    if (!scale.is_object()) scale = nlohmann::json::object();
    scale["x"] = t.scale_x;
    scale["y"] = t.scale_y;
    nlohmann::json offset = object_field_or_empty(cj, "transform");
    if (!offset.is_object()) offset = nlohmann::json::object();
    offset["x"] = t.x;
    offset["y"] = t.y;
    nlohmann::json flip = object_field_or_empty(cj, "flip");
    if (!flip.is_object()) flip = nlohmann::json::object();
    flip["horizontal"] = t.flip_h;
    flip["vertical"] = t.flip_v;
    cj["scale"] = scale;
    cj["transform"] = offset;
    cj["flip"] = flip;
    cj["rotation"] = t.rotation;

    double alpha = number_field(cj, "alpha", 1.0);
    if (clip.keyframes.has_value()) {
        auto kfit = clip.keyframes->find("opacity");
        if (kfit != clip.keyframes->end() && !kfit->second.empty()) {
            const auto valid_pts = filter_sorted_valid_kf_points(kfit->second, nullptr);
            if (!valid_pts.empty()) alpha = valid_pts.front().value;
        }
    }
    if (!std::isfinite(alpha)) alpha = 1.0;
    cj["alpha"] = std::clamp(alpha, 0.0, 1.0);
    seg["clip"] = cj;
}

void sync_segment_speed_refs(nlohmann::json& seg, double new_speed, const std::string& seg_id,
                             const std::map<std::string, int>& speed_ref_counts,
                             nlohmann::json& materials, nlohmann::json& warnings) {
    if (!seg.contains("extra_material_refs") || !seg.at("extra_material_refs").is_array()) return;
    if (!materials.contains("speeds") || !materials.at("speeds").is_array()) return;
    nlohmann::json new_refs = seg.at("extra_material_refs");
    std::set<std::string> visited_speed_ids;

    for (size_t k = 0; k < new_refs.size(); ++k) {
        if (!new_refs.at(k).is_string()) continue;
        const std::string rid = new_refs.at(k).get<std::string>();
        if (rid.empty() || !visited_speed_ids.insert(rid).second) continue;
        size_t smi = materials.at("speeds").size();
        for (size_t i = 0; i < materials.at("speeds").size(); ++i) {
            if (materials.at("speeds").at(i).is_object() && string_field(materials.at("speeds").at(i), "id") == rid) {
                smi = i;
                break;
            }
        }
        if (smi >= materials.at("speeds").size()) continue;
        nlohmann::json speed_mat_copy = materials.at("speeds").at(smi);
        const double mode = number_field(speed_mat_copy, "mode", 0.0);
        const bool has_curve = non_empty_curve_value(speed_mat_copy.value("curve_speed", nlohmann::json()));
        if (mode != 0.0 || has_curve) {
            capcut::append_warning(warnings, "curve_speed_preserved_on_export",
                "Curve speed material was preserved verbatim; segment fixed speed was updated to " + std::to_string(normalized_speed(new_speed)) + " without flattening the curve material.",
                seg_id, "curve_speed", rid, "warning", true);
            continue;
        }
        const double target_speed = normalized_speed(new_speed);
        auto rit = speed_ref_counts.find(rid);
        const bool shared = rit != speed_ref_counts.end() && rit->second > 1;
        if (shared) {
            std::string clone_id = generate_uuid();
            bool collide = true;
            while (collide) {
                collide = false;
                for (const auto& m : materials.at("speeds")) {
                    if (string_field(m, "id") == clone_id) { collide = true; clone_id = generate_uuid(); break; }
                }
            }
            nlohmann::json clone = speed_mat_copy;
            clone["id"] = clone_id;
            clone["mode"] = 0;
            clone["speed"] = target_speed;
            materials["speeds"].push_back(clone);
            new_refs[k] = clone_id;
        } else {
            materials["speeds"].at(smi)["mode"] = 0;
            materials["speeds"].at(smi)["speed"] = target_speed;
        }
    }
    seg["extra_material_refs"] = new_refs;
}

const std::string kCcDissolveResId = "6724846004274729480";
const std::string kCcCircleMaskResId = "7374021188315517456";

bool has_finite_num(const nlohmann::json& obj, const char* key, double& out) {
    if (!obj.is_object()) return false;
    auto it = obj.find(key);
    if (it == obj.end() || !it->is_number()) return false;
    out = it->get<double>();
    return std::isfinite(out);
}

std::array<double, 2> safe_control_xy(const nlohmann::json& item, const char* key) {
    const auto& cp = object_field_or_empty(item, key);
    double x = 0.0, y = 0.0;
    has_finite_num(cp, "x", x);
    has_finite_num(cp, "y", y);
    return {x, y};
}

const nlohmann::json* find_material_json(const nlohmann::json& materials_obj, const std::string& bucket,
                                         const std::string& id) {
    return capcut_fast::fast_find_material_json(materials_obj, bucket, id);
}

bool is_cc_dissolve_identity(const nlohmann::json& m) {
    return m.is_object() && string_field(m, "type") == "transition" &&
        string_field(m, "name") == "Dissolve" &&
        string_field(m, "effect_id") == kCcDissolveResId &&
        string_field(m, "resource_id") == kCcDissolveResId;
}

bool has_valid_dissolve_duration(const nlohmann::json& m) {
    double d = 0.0;
    return has_finite_num(m, "duration", d) && d > 0.0 && std::isfinite(d / 1000000.0);
}

bool is_circle_common_mask(const nlohmann::json* m) {
    if (!m || !m->is_object() || string_field(*m, "resource_type") != "circle") return false;
    const auto& cfg = object_field_or_empty(*m, "config");
    double w = 0.0, h = 0.0;
    return has_finite_num(cfg, "width", w) && w > 0.0 && has_finite_num(cfg, "height", h) && h > 0.0;
}

bool is_fade_valid_type0(const nlohmann::json* f, double seg_dur_sec) {
    if (!f || !f->is_object()) return false;
    if (f->contains("fade_type")) {
        double ft = 0.0;
        if (!has_finite_num(*f, "fade_type", ft) || ft != 0.0) return false;
    }
    double in_us = 0.0, out_us = 0.0;
    if (!has_finite_num(*f, "fade_in_duration", in_us) || in_us < 0.0 ||
        !has_finite_num(*f, "fade_out_duration", out_us) || out_us < 0.0) return false;
    return capcut::microseconds_to_seconds(in_us) + capcut::microseconds_to_seconds(out_us) <= seg_dur_sec + 1e-6;
}

void replace_ref_group(nlohmann::json& seg, const std::set<std::string>& old_ids,
                       const std::vector<std::string>& new_ids) {
    nlohmann::json cur = (seg.contains("extra_material_refs") && seg.at("extra_material_refs").is_array())
        ? seg.at("extra_material_refs") : nlohmann::json::array();
    nlohmann::json out = nlohmann::json::array();
    std::set<std::string> inserted_ids;
    bool inserted = false;
    auto emit_new = [&]() {
        if (inserted) return;
        for (const auto& nid : new_ids) {
            if (!nid.empty() && !inserted_ids.count(nid)) {
                out.push_back(nid);
                inserted_ids.insert(nid);
            }
        }
        inserted = true;
    };
    for (const auto& entry : cur) {
        if (entry.is_string() && old_ids.count(entry.get<std::string>())) {
            emit_new();
            continue;
        }
        out.push_back(entry);
    }
    emit_new();
    seg["extra_material_refs"] = std::move(out);
}

struct BuiltKfGroup {
    bool valid = false;
    nlohmann::json group = nlohmann::json::object();
    std::vector<KeyframePoint> expected;
};

BuiltKfGroup build_keyframe_group_json(const std::string& prop_key, const std::string& ptype,
                                       const std::vector<KeyframePoint>& track,
                                       const nlohmann::json& orig_groups, const std::string& seg_id,
                                       nlohmann::json& warnings, size_t& linear_fallbacks,
                                       nlohmann::json& intentional_degradations) {
    BuiltKfGroup out;
    const nlohmann::json* src_group = nullptr;
    for (const auto& g : orig_groups) {
        if (g.is_object() && string_field(g, "property_type") == ptype) { src_group = &g; break; }
    }
    const nlohmann::json orig_list = src_group ? array_field_or_empty(*src_group, "keyframe_list") : nlohmann::json::array();

    size_t skipped = 0;
    const std::vector<ValidKfPoint> uniq = filter_sorted_valid_kf_points(track, &skipped);

    if (uniq.empty()) {
        push_degradation(intentional_degradations, "invalid_keyframe_points", "common_keyframes", seg_id,
            "Rejected keyframe track " + prop_key + " with no valid points.");
        capcut::append_warning(warnings, "invalid_keyframe_points",
            "Keyframe track " + prop_key + " had no valid non-negative finite points; rejected group and removed old supported groups.",
            seg_id, "common_keyframes", prop_key, "warning", false);
        return out;
    }
    for (size_t i = 0; i + 1 < uniq.size(); ++i) {
        if (!std::isfinite(uniq[i + 1].value - uniq[i].value)) {
            push_degradation(intentional_degradations, "unsafe_keyframe_values", "common_keyframes", seg_id,
                "Rejected keyframe track " + prop_key + " due to non-finite value span.");
            capcut::append_warning(warnings, "unsafe_keyframe_values",
                "Keyframe track " + prop_key + " has non-finite value span; group rejected and old supported groups removed.",
                seg_id, "common_keyframes", prop_key, "warning", false);
            return out;
        }
    }
    if (skipped > 0) {
        push_degradation(intentional_degradations, "invalid_keyframe_points", "common_keyframes", seg_id,
            "Skipped " + std::to_string(skipped) + " invalid/duplicate points in keyframe track " + prop_key + ".");
        capcut::append_warning(warnings, "invalid_keyframe_points",
            "Skipped " + std::to_string(skipped) + " invalid, negative-time, non-finite or duplicate points for " + prop_key + ".",
            seg_id, "common_keyframes", prop_key, "warning", false);
    }

    nlohmann::json group = (src_group && src_group->is_object()) ? *src_group : nlohmann::json::object();
    if (string_field(group, "id").empty()) group["id"] = generate_uuid();
    group["property_type"] = ptype;
    if (!group.contains("material_id") || !group.at("material_id").is_string()) group["material_id"] = "";

    const size_t n = uniq.size();
    std::vector<std::array<double, 2>> lc(n, {0.0, 0.0}), rc(n, {0.0, 0.0});
    std::vector<std::string> ctype(n, "Line");
    for (size_t i = 0; i < n; ++i) {
        if (i < orig_list.size() && orig_list.at(i).is_object()) {
            lc[i] = safe_control_xy(orig_list.at(i), "left_control");
            rc[i] = safe_control_xy(orig_list.at(i), "right_control");
        }
        KeyframePoint exp;
        exp.time = capcut::microseconds_to_seconds(static_cast<double>(uniq[i].time_us));
        exp.value = uniq[i].value;
        exp.easing = "linear";
        out.expected.push_back(std::move(exp));
    }

    for (size_t i = 0; i + 1 < n; ++i) {
        const KeyframePoint& a = *uniq[i].src;
        const KeyframePoint& b = *uniq[i + 1].src;
        const double dt_us = static_cast<double>(uniq[i + 1].time_us - uniq[i].time_us);
        const double dv = uniq[i + 1].value - uniq[i].value;
        if (a.easing == "bezier") {
            bool ok = a.handle_out.has_value() && b.handle_in.has_value();
            double ho_x = 0.0, ho_y = 0.0, hi_x = 0.0, hi_y = 0.0;
            if (ok) {
                ho_x = (*a.handle_out)[0]; ho_y = (*a.handle_out)[1];
                hi_x = (*b.handle_in)[0]; hi_y = (*b.handle_in)[1];
                ok = std::isfinite(ho_x) && std::isfinite(ho_y) && std::isfinite(hi_x) && std::isfinite(hi_y) &&
                    ho_x >= 0.0 && ho_x <= 1.0 && hi_x >= 0.0 && hi_x <= 1.0 &&
                    dt_us > 1e-6 && std::abs(dv) > 1e-9;
            }
            double rc_x = 0.0, rc_y = 0.0, lc_x = 0.0, lc_y = 0.0;
            if (ok) {
                rc_x = ho_x * dt_us; rc_y = ho_y * dv;
                lc_x = (hi_x - 1.0) * dt_us; lc_y = (hi_y - 1.0) * dv;
                ok = std::isfinite(rc_x) && std::isfinite(rc_y) && std::isfinite(lc_x) && std::isfinite(lc_y);
            }
            if (ok) {
                ctype[i] = "FreeCurveInOut";
                rc[i] = {rc_x, rc_y};
                lc[i + 1] = {lc_x, lc_y};
                out.expected[i].easing = "bezier";
                out.expected[i].handle_out = a.handle_out;
                out.expected[i + 1].handle_in = b.handle_in;
            } else {
                ++linear_fallbacks;
                push_degradation(intentional_degradations, "keyframe_curve_linear_fallback", "common_keyframes", seg_id,
                    "Bezier segment degraded to Line for " + prop_key + " due to invalid handle/value/time constraints.");
                capcut::append_warning(warnings, "keyframe_curve_linear_fallback",
                    "Bezier keyframe segment degraded to Line because handle/value/time constraints failed (no NaN emitted).",
                    seg_id, "common_keyframes", prop_key);
            }
        } else if (!a.easing.empty() && a.easing != "linear") {
            ++linear_fallbacks;
            push_degradation(intentional_degradations, "keyframe_curve_linear_fallback", "common_keyframes", seg_id,
                "Keyframe easing '" + a.easing + "' exported as Line for " + prop_key + ".");
            capcut::append_warning(warnings, "keyframe_curve_linear_fallback",
                "Keyframe easing '" + a.easing + "' is not verified Line/Bezier encoding; exported as Line.",
                seg_id, "common_keyframes", prop_key);
        }
    }

    nlohmann::json items = nlohmann::json::array();
    for (size_t i = 0; i < n; ++i) {
        nlohmann::json item = (i < orig_list.size() && orig_list.at(i).is_object())
            ? orig_list.at(i)
            : nlohmann::json{{"id", generate_uuid()}, {"string_value", ""}, {"graphID", ""}};
        if (string_field(item, "id").empty()) item["id"] = generate_uuid();
        item["time_offset"] = uniq[i].time_us;
        item["values"] = nlohmann::json::array({uniq[i].value});
        item["curveType"] = ctype[i];
        item["left_control"] = {{"x", lc[i][0]}, {"y", lc[i][1]}};
        item["right_control"] = {{"x", rc[i][0]}, {"y", rc[i][1]}};
        if (!item.contains("string_value")) item["string_value"] = "";
        items.push_back(std::move(item));
    }
    group["keyframe_list"] = std::move(items);
    out.group = std::move(group);
    out.valid = true;
    return out;
}

ExpectedMaskCheck expected_mask_from_config(const nlohmann::json& mat, const std::string& mat_id, bool enabled) {
    ExpectedMaskCheck e;
    e.id = mat_id;
    e.enabled = enabled;
    const auto& cfg = object_field_or_empty(mat, "config");
    e.width = number_field(cfg, "width", 0.5);
    e.height = number_field(cfg, "height", 0.5);
    e.rotation = number_field(cfg, "rotation", 0.0);
    e.feather = std::max(0.0, number_field(cfg, "feather", 0.0));
    e.corners = std::max(0.0, number_field(cfg, "roundCorner", 0.0));
    e.keep_outside = bool_field(cfg, "invert", false);
    return e;
}

bool write_circle_mask_config(nlohmann::json& mat, const ClipMaskItem& item) {
    nlohmann::json cfg = object_field_or_empty(mat, "config");
    if (!cfg.is_object()) cfg = nlohmann::json::object();
    cfg["width"] = item.width;
    cfg["height"] = item.height;
    cfg["rotation"] = std::isfinite(item.rotation) ? item.rotation : 0.0;
    cfg["feather"] = std::max(0.0, std::isfinite(item.feather) ? item.feather : 0.0);
    cfg["roundCorner"] = std::max(0.0, std::isfinite(item.corners) ? item.corners : 0.0);
    cfg["invert"] = item.keep_outside;
    bool approx = !(std::isfinite(item.x) && std::isfinite(item.y) &&
        std::abs(item.x - 0.5) <= 1e-9 && std::abs(item.y - 0.5) <= 1e-9);
    if (!approx) {
        cfg["centerX"] = 0.0;
        cfg["centerY"] = 0.0;
    } else {
        cfg["centerX"] = (std::isfinite(item.x) ? item.x : 0.5) - 0.5;
        cfg["centerY"] = (std::isfinite(item.y) ? item.y : 0.5) - 0.5;
    }
    mat["config"] = std::move(cfg);
    return approx;
}

struct SimClip {
    std::string seg_id, track_key, track_id_str;
    bool is_audio = false;
    double start_sec = 0.0, dur_sec = 0.0, end_sec = 0.0;
};
struct SimPending {
    size_t out_idx = 0;
    std::string track_key, track_id_str;
    std::string mat_id;
    bool is_audio = false;
    double out_end_sec = 0.0, dur_us = 0.0;
};

struct ReimportSimulation {
    std::map<std::string, double> transition_dur_by_seg;
    std::map<std::string, std::pair<std::string, std::string>> transition_source_by_target_seg;
    size_t video_track_count = 0;
    size_t audio_track_count = 0;
};

std::vector<SimClip> collect_sim_media_clips(const nlohmann::json& document,
                                             std::vector<SimPending>& pending, size_t& v_tracks, size_t& a_tracks) {
    std::vector<SimClip> clips;
    pending.clear();
    std::set<std::string> v_keys, a_keys;
    const auto& mats = object_field_or_empty(document, "materials");
    const std::string variant = capcut::variant_from_platform(document);
    const auto& tracks = array_field_or_empty(document, "tracks");
    for (size_t ti = 0; ti < tracks.size(); ++ti) {
        const auto& track = tracks.at(ti);
        if (!track.is_object()) continue;
        const std::string type = to_lower_ascii(string_field(track, "type"));
        if (type != "video" && type != "audio") continue;
        const std::string track_id_str = string_field(track, "id");
        const std::string track_key = track_id_str.empty() ? ("#anonymous_track_" + std::to_string(ti + 1)) : track_id_str;
        const bool is_audio = type == "audio";
        for (const auto& s : array_field_or_empty(track, "segments")) {
            if (!s.is_object() || !bool_field(s, "visible", true)) continue;
            const auto& tr = object_field_or_empty(s, "target_timerange");
            const double dur_sec = capcut::microseconds_to_seconds(number_field(tr, "duration", 0.0));
            if (dur_sec <= 0.0) continue;
            const std::string mat_id = string_field(s, "material_id");
            if (!find_material_json(mats, is_audio ? "audios" : "videos", mat_id)) continue;
            const double start_sec = capcut::microseconds_to_seconds(number_field(tr, "start", 0.0));
            const size_t clip_idx = clips.size();
            clips.push_back({string_field(s, "id"), track_key, track_id_str, is_audio, start_sec, dur_sec, start_sec + dur_sec});
            (is_audio ? a_keys : v_keys).insert(track_key);

            if (variant != "cc") continue;
            std::set<std::string> handled;
            for (const auto& r : array_field_or_empty(s, "extra_material_refs")) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !handled.insert(rid).second) continue;
                const nlohmann::json* tm = find_material_json(mats, "transitions", rid);
                if (tm && is_cc_dissolve_identity(*tm) && has_valid_dissolve_duration(*tm)) {
                    SimPending p;
                    p.out_idx = clip_idx; p.track_key = track_key; p.track_id_str = track_id_str;
                    p.is_audio = is_audio; p.out_end_sec = start_sec + dur_sec; p.mat_id = rid;
                    p.dur_us = number_field(*tm, "duration", 0.0);
                    pending.push_back(std::move(p));
                }
            }
        }
    }
    v_tracks = v_keys.size();
    a_tracks = a_keys.size();
    return clips;
}

ReimportSimulation simulate_reimport_structure(const nlohmann::json& document) {
    ReimportSimulation sim;
    std::vector<SimPending> pending;
    const auto clips = collect_sim_media_clips(document, pending, sim.video_track_count, sim.audio_track_count);
    capcut_fast::KeyedSeamIndex seam_idx;
    for (size_t i = 0; i < clips.size(); ++i) {
        const SimClip& c = clips[i];
        seam_idx.add((c.is_audio ? "A\x1f" : "V\x1f") + c.track_key + "\x1f" + c.track_id_str, c.start_sec, c.start_sec, i);
    }
    seam_idx.finalize();
    std::set<size_t> assigned_targets;
    for (const auto& p : pending) {
        if (p.out_idx >= clips.size()) continue;
        const std::string tk = (p.is_audio ? "A\x1f" : "V\x1f") + p.track_key + "\x1f" + p.track_id_str;
        const size_t best_idx = seam_idx.find_best(tk, p.out_end_sec, p.out_idx, clips.size());
        if (best_idx < clips.size() && !assigned_targets.count(best_idx)) {
            assigned_targets.insert(best_idx);
            sim.transition_dur_by_seg[clips[best_idx].seg_id] = capcut::microseconds_to_seconds(p.dur_us);
            sim.transition_source_by_target_seg[clips[best_idx].seg_id] = {clips[p.out_idx].seg_id, p.mat_id};
        }
    }
    return sim;
}

void compute_original_mapped_transitions(const nlohmann::json& src_doc, const std::string& src_variant,
                                         std::map<std::string, std::string>& out_mat_by_out_ptr,
                                         std::map<std::string, std::string>& out_mat_by_target_ptr) {
    out_mat_by_out_ptr.clear();
    out_mat_by_target_ptr.clear();
    if (src_variant != "cc" || !src_doc.is_object()) return;
    const auto& mats = object_field_or_empty(src_doc, "materials");
    struct SrcClip { std::string ptr, track_key, track_id_str; bool is_audio = false; double start = 0, end = 0; };
    std::vector<SrcClip> clips;
    struct Pend { std::string out_ptr, mat_id; size_t out_idx = 0; std::string track_key, track_id_str; bool is_audio = false; double end = 0; };
    std::vector<Pend> pending;
    const auto& tracks = array_field_or_empty(src_doc, "tracks");
    for (size_t ti = 0; ti < tracks.size(); ++ti) {
        const auto& track = tracks.at(ti);
        if (!track.is_object()) continue;
        const std::string type = to_lower_ascii(string_field(track, "type"));
        if (type != "video" && type != "audio") continue;
        const std::string track_id_str = string_field(track, "id");
        const std::string track_key = track_id_str.empty() ? ("#anonymous_track_" + std::to_string(ti + 1)) : track_id_str;
        const bool is_audio = type == "audio";
        const auto& segs = array_field_or_empty(track, "segments");
        for (size_t si = 0; si < segs.size(); ++si) {
            const auto& s = segs.at(si);
            if (!s.is_object() || !bool_field(s, "visible", true)) continue;
            const auto& tr = object_field_or_empty(s, "target_timerange");
            const double dur_sec = capcut::microseconds_to_seconds(number_field(tr, "duration", 0.0));
            if (dur_sec <= 0.0) continue;
            const std::string mat_id = string_field(s, "material_id");
            if (!find_material_json(mats, is_audio ? "audios" : "videos", mat_id)) continue;
            const std::string ptr = "/tracks/" + std::to_string(ti) + "/segments/" + std::to_string(si);
            const double start_sec = capcut::microseconds_to_seconds(number_field(tr, "start", 0.0));
            const size_t cidx = clips.size();
            clips.push_back({ptr, track_key, track_id_str, is_audio, start_sec, start_sec + dur_sec});
            std::set<std::string> handled;
            for (const auto& r : array_field_or_empty(s, "extra_material_refs")) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !handled.insert(rid).second) continue;
                const nlohmann::json* tm = find_material_json(mats, "transitions", rid);
                if (tm && is_cc_dissolve_identity(*tm) && has_valid_dissolve_duration(*tm)) {
                    pending.push_back({ptr, rid, cidx, track_key, track_id_str, is_audio, start_sec + dur_sec});
                }
            }
        }
    }
    capcut_fast::KeyedSeamIndex src_seam_idx;
    for (size_t i = 0; i < clips.size(); ++i) {
        const auto& c = clips[i];
        src_seam_idx.add((c.is_audio ? "A\x1f" : "V\x1f") + c.track_key + "\x1f" + c.track_id_str, c.start, c.start, i);
    }
    src_seam_idx.finalize();
    std::set<size_t> assigned;
    for (const auto& p : pending) {
        const std::string tk = (p.is_audio ? "A\x1f" : "V\x1f") + p.track_key + "\x1f" + p.track_id_str;
        const size_t best = src_seam_idx.find_best(tk, p.end, p.out_idx, clips.size());
        if (best < clips.size() && !assigned.count(best)) {
            assigned.insert(best);
            out_mat_by_out_ptr[p.out_ptr] = p.mat_id;
            out_mat_by_target_ptr[clips[best].ptr] = p.mat_id;
        }
    }
}

bool keyframe_tracks_equal(const std::vector<KeyframePoint>& a, const std::vector<KeyframePoint>& b) {
    if (a.size() != b.size()) return false;
    auto arr_near = [](const std::array<double, 2>& x, const std::array<double, 2>& y) {
        return std::abs(x[0] - y[0]) <= 1e-4 && std::abs(x[1] - y[1]) <= 1e-4;
    };
    for (size_t i = 0; i < a.size(); ++i) {
        if (std::abs(a[i].time - b[i].time) > 1e-4 || std::abs(a[i].value - b[i].value) > 1e-4) return false;
        if (a[i].easing != b[i].easing) return false;
        if (a[i].handle_out.has_value() != b[i].handle_out.has_value() ||
            a[i].handle_in.has_value() != b[i].handle_in.has_value()) return false;
        if (a[i].handle_out.has_value() && !arr_near(*a[i].handle_out, *b[i].handle_out)) return false;
        if (a[i].handle_in.has_value() && !arr_near(*a[i].handle_in, *b[i].handle_in)) return false;
    }
    return true;
}

bool color_close(const std::optional<RGBA>& a, const std::optional<RGBA>& b, double eps = 1e-2) {
    if (!a.has_value() || !b.has_value()) return !a.has_value() && !b.has_value();
    return std::abs(a->r - b->r) <= eps && std::abs(a->g - b->g) <= eps &&
        std::abs(a->b - b->b) <= eps && std::abs(a->a - b->a) <= eps;
}

bool paths_equal(const std::string& a, const std::string& b) {
    if (a.empty() || b.empty()) return a == b;
    return same_fs_path(utf8_to_path(a), utf8_to_path(b));
}

int count_registry_fade_anims(const nlohmann::json* container, const std::string& variant) {
    if (!container || !container->is_object()) return 0;
    const auto& anims = array_field_or_empty(*container, "animations");
    if (!anims.is_array() || anims.empty()) return 0;
    int count = 0;
    for (const auto& a : anims) {
        if (!a.is_object()) continue;
        const auto* reg = capcut::find_capcut_effect_registry_entry(
            variant, capcut::kEffectCategoryTextAnimation, string_field(a, "id"), string_field(a, "resource_id"));
        if (reg && reg->status != "unverified") ++count;
    }
    return count;
}

bool is_registry_fade_anim(const nlohmann::json& anim, const std::string& variant) {
    if (!anim.is_object()) return false;
    const auto* reg = capcut::find_capcut_effect_registry_entry(
        variant, capcut::kEffectCategoryTextAnimation, string_field(anim, "id"), string_field(anim, "resource_id"));
    return reg && reg->status != "unverified";
}

struct EffectSimResult {
    size_t effects = 0;
    size_t filters = 0;
    size_t effect_fx_attachments = 0;
    size_t filter_fx_attachments = 0;
    std::vector<std::string> mapped_effect_seg_ids;
    std::vector<std::string> mapped_filter_seg_ids;
    std::map<std::string, std::vector<ExpectedFxCheck>> fx_by_seg_id;
    nlohmann::json effect_mappings = nlohmann::json::array();
};

EffectSimResult simulate_reimport_effects(const nlohmann::json& document) {
    EffectSimResult res;
    const auto& mats = object_field_or_empty(document, "materials");
    const std::string variant = capcut::variant_from_platform(document);
    struct VisClip {
        std::string seg_id;
        double start = 0.0, end = 0.0;
        std::vector<ExpectedFxCheck> fx;
    };
    std::vector<VisClip> visual_clips;
    const auto& tracks = array_field_or_empty(document, "tracks");
    for (const auto& track : tracks) {
        if (!track.is_object() || to_lower_ascii(string_field(track, "type")) != "video") continue;
        for (const auto& s : array_field_or_empty(track, "segments")) {
            if (!s.is_object() || !bool_field(s, "visible", true)) continue;
            const auto& tr = object_field_or_empty(s, "target_timerange");
            const double dur_sec = capcut::microseconds_to_seconds(number_field(tr, "duration", 0.0));
            if (dur_sec <= 0.0) continue;
            const std::string mid = string_field(s, "material_id");
            if (!find_material_json(mats, "videos", mid)) continue;
            const double start_sec = capcut::microseconds_to_seconds(number_field(tr, "start", 0.0));
            visual_clips.push_back({string_field(s, "id"), start_sec, start_sec + dur_sec, {}});
        }
    }

    for (const auto& track : tracks) {
        if (!track.is_object()) continue;
        const std::string track_type = to_lower_ascii(string_field(track, "type"));
        if (track_type != "effect" && track_type != "filter") continue;
        const std::string track_id = string_field(track, "id");
        for (const auto& seg : array_field_or_empty(track, "segments")) {
            if (!seg.is_object() || !bool_field(seg, "visible", true)) continue;
            const std::string seg_id = string_field(seg, "id");
            const std::string mid = string_field(seg, "material_id");
            const bool prefer_filter = track_type == "filter";
            const char* primary_bucket = prefer_filter ? "effects" : "video_effects";
            const char* secondary_bucket = prefer_filter ? "video_effects" : "effects";
            const nlohmann::json* mat = find_material_json(mats, primary_bucket, mid);
            std::string category = prefer_filter ? capcut::kEffectCategoryFilter : capcut::kEffectCategoryVideoEffect;
            if (!mat) {
                mat = find_material_json(mats, secondary_bucket, mid);
                if (mat) {
                    category = prefer_filter ? capcut::kEffectCategoryVideoEffect : capcut::kEffectCategoryFilter;
                }
            }
            if (!mat || !mat->is_object()) continue;
            const auto* reg = capcut::find_capcut_effect_registry_entry(
                variant, category, string_field(*mat, "effect_id"), string_field(*mat, "resource_id"));
            if (!reg || reg->status == "unverified") continue;

            const auto& tr = object_field_or_empty(seg, "target_timerange");
            double start_us = 0.0, dur_us = 0.0;
            bool time_ok = has_finite_num(tr, "start", start_us) && start_us >= 0.0 &&
                has_finite_num(tr, "duration", dur_us) && dur_us > 0.0;
            double eff_start = 0.0, eff_dur = 0.0;
            if (time_ok) {
                eff_start = start_us / 1000000.0;
                eff_dur = dur_us / 1000000.0;
                time_ok = std::isfinite(eff_start) && std::isfinite(eff_dur) && eff_dur > 0.0 &&
                    std::isfinite(eff_start + eff_dur);
            }
            double att = 0.0, value = 0.0;
            const double expected_att = category == capcut::kEffectCategoryVideoEffect ? 2.0 : 0.0;
            const bool att_ok = has_finite_num(*mat, "apply_target_type", att) && att == expected_att;
            if (!time_ok || !att_ok || !has_finite_num(*mat, "value", value)) continue;
            const double intensity = std::clamp(value, 0.0, 1.0);
            const double eff_end = eff_start + eff_dur;
            std::vector<size_t> targets;
            for (size_t i = 0; i < visual_clips.size(); ++i) {
                if (visual_clips[i].start < eff_end && visual_clips[i].end > eff_start) targets.push_back(i);
            }
            if (category == capcut::kEffectCategoryVideoEffect && targets.empty()) continue;
            if (category == capcut::kEffectCategoryFilter && targets.size() != 1) continue;

            if (category == capcut::kEffectCategoryVideoEffect) {
                ++res.effects;
                res.mapped_effect_seg_ids.push_back(seg_id);
            } else {
                ++res.filters;
                res.mapped_filter_seg_ids.push_back(seg_id);
            }
            const std::string fx_id = "capcut-" + mid;
            size_t added = 0;
            nlohmann::json target_ids = nlohmann::json::array();
            nlohmann::json added_clip_ids = nlohmann::json::array();
            nlohmann::json dedup_clip_ids = nlohmann::json::array();
            for (const size_t vi : targets) {
                target_ids.push_back(visual_clips[vi].seg_id);
                auto& fx_list = visual_clips[vi].fx;
                bool exists = false;
                for (const auto& item : fx_list) if (item.id == fx_id) { exists = true; break; }
                if (!exists) {
                    fx_list.push_back({fx_id, reg->target_kind, intensity});
                    ++added;
                    added_clip_ids.push_back(visual_clips[vi].seg_id);
                } else {
                    dedup_clip_ids.push_back(visual_clips[vi].seg_id);
                }
            }
            if (category == capcut::kEffectCategoryVideoEffect) res.effect_fx_attachments += added;
            else res.filter_fx_attachments += added;
            res.effect_mappings.push_back({
                {"segmentId", seg_id}, {"trackId", track_id}, {"materialId", mid},
                {"effectId", string_field(*mat, "effect_id")}, {"resourceId", string_field(*mat, "resource_id")},
                {"kind", reg->target_kind}, {"intensity", intensity},
                {"targetClipIds", added_clip_ids}, {"deduplicatedClipIds", dedup_clip_ids},
                {"deduplicated", !dedup_clip_ids.empty()}, {"targetSegIds", target_ids},
                {"status", reg->status}
            });
        }
    }
    for (const auto& vc : visual_clips) {
        if (!vc.seg_id.empty() && !res.fx_by_seg_id.count(vc.seg_id)) res.fx_by_seg_id[vc.seg_id] = vc.fx;
    }
    return res;
}

struct TextAnimSimResult {
    size_t text_animations = 0;
    size_t text_motion_cues = 0;
};

TextAnimSimResult simulate_reimport_text(const nlohmann::json& document) {
    TextAnimSimResult res;
    const auto& mats = object_field_or_empty(document, "materials");
    const std::string variant = capcut::variant_from_platform(document);
    if (variant != "cc") return res;
    for (const auto& track : array_field_or_empty(document, "tracks")) {
        if (!track.is_object() || to_lower_ascii(string_field(track, "type")) != "text") continue;
        for (const auto& s : array_field_or_empty(track, "segments")) {
            if (!s.is_object() || !bool_field(s, "visible", true)) continue;
            const auto& tr = object_field_or_empty(s, "target_timerange");
            if (capcut::microseconds_to_seconds(number_field(tr, "duration", 0.0)) <= 0.0) continue;
            const nlohmann::json* tm = find_material_json(mats, "texts", string_field(s, "material_id"));
            if (!tm || text_from_material(*tm).empty()) continue;
            std::set<std::string> seen_refs;
            size_t seg_anim_entries = 0;
            bool has_fade = false;
            for (const auto& r : array_field_or_empty(s, "extra_material_refs")) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !seen_refs.insert(rid).second) continue;
                const nlohmann::json* cm = find_material_json(mats, "material_animations", rid);
                if (!cm) continue;
                const int n = count_registry_fade_anims(cm, variant);
                if (n > 0) {
                    seg_anim_entries += static_cast<size_t>(n);
                    has_fade = true;
                }
            }
            res.text_animations += seg_anim_entries;
            if (has_fade) ++res.text_motion_cues;
        }
    }
    return res;
}

size_t count_fade_container_refs_on_seg(const nlohmann::json& seg, const nlohmann::json& materials, const std::string& variant) {
    std::set<std::string> seen;
    size_t count = 0;
    for (const auto& r : array_field_or_empty(seg, "extra_material_refs")) {
        if (!r.is_string()) continue;
        const std::string rid = r.get<std::string>();
        if (rid.empty() || !seen.insert(rid).second) continue;
        const nlohmann::json* cm = find_material_json(materials, "material_animations", rid);
        if (count_registry_fade_anims(cm, variant) > 0) ++count;
    }
    return count;
}

bool compare_roundtrip(const Project& source, const Project& reimported,
                       const std::vector<ExpectedClipCheck>& expected_clips,
                       const std::vector<ExpectedCaptionCheck>& expected_captions,
                       const std::vector<ExpectedAssetCheck>& expected_assets,
                       size_t expected_reimport_assets, const nlohmann::json& document,
                       const nlohmann::json& advanced_degradations,
                       const std::set<std::string>& written_effect_seg_ids,
                       const std::set<std::string>& written_filter_seg_ids,
                       nlohmann::json& roundtrip_out,
                       const nlohmann::json* import_report) {
    nlohmann::json comparison = nlohmann::json::object();
    nlohmann::json mismatches = nlohmann::json::array();
    auto add_mismatch = [&](const std::string& msg) {
        if (mismatches.size() < 40) mismatches.push_back(msg);
    };

    const bool asset_count_match = reimported.assets.size() == expected_reimport_assets;
    const bool clip_count_match = reimported.clips.size() == expected_clips.size();
    const size_t expected_cap_count = expected_captions.size();
    const size_t actual_cap_count = reimported.captions.has_value() ? reimported.captions->overrides.size() : 0;
    const bool cap_count_match = actual_cap_count == expected_cap_count;
    if (!asset_count_match) add_mismatch("assetCount expected=" + std::to_string(expected_reimport_assets) + " actual=" + std::to_string(reimported.assets.size()));
    if (!clip_count_match) add_mismatch("clipCount expected=" + std::to_string(expected_clips.size()) + " actual=" + std::to_string(reimported.clips.size()));
    if (!cap_count_match) add_mismatch("captionCount expected=" + std::to_string(expected_cap_count) + " actual=" + std::to_string(actual_cap_count));

    std::map<std::string, const Clip*> re_by_seg;
    for (const auto& c : reimported.clips) {
        const std::string seg = string_field(object_field_or_empty(c.extra_fields, "capcutSource"), "segmentId");
        if (!seg.empty() && !re_by_seg.count(seg)) re_by_seg[seg] = &c;
    }
    std::map<std::string, const MediaAsset*> re_by_mat;
    for (const auto& a : reimported.assets) {
        const nlohmann::json acs = object_field_or_empty(a.extra_fields, "capcutSource");
        const std::string key = string_field(acs, "materialKind") + "\x1f" + string_field(acs, "materialId");
        if (!re_by_mat.count(key)) re_by_mat[key] = &a;
    }
    std::map<std::string, const CaptionOverride*> rcap_by_id;
    if (reimported.captions.has_value()) {
        for (const auto& ov : reimported.captions->overrides) {
            const std::string id = ov.id.value_or("");
            if (!id.empty() && !rcap_by_id.count(id)) rcap_by_id[id] = &ov;
        }
    }

    const ReimportSimulation sim = simulate_reimport_structure(document);
    std::map<std::string, nlohmann::json> seg_json_by_id;
    for (const auto& t : array_field_or_empty(document, "tracks")) {
        for (const auto& s : array_field_or_empty(t, "segments")) {
            if (s.is_object() && !string_field(s, "id").empty()) seg_json_by_id[string_field(s, "id")] = s;
        }
    }

    const size_t exp_timeline_tracks = sim.video_track_count + sim.audio_track_count;
    std::set<std::string> re_track_ids_with_clips;
    for (const auto& c : reimported.clips) re_track_ids_with_clips.insert(c.track_id);
    const size_t act_timeline_tracks = re_track_ids_with_clips.size();
    const bool track_count_match = exp_timeline_tracks == act_timeline_tracks;
    if (!track_count_match) {
        add_mismatch("trackCount expected=" + std::to_string(exp_timeline_tracks) + " actual=" + std::to_string(act_timeline_tracks));
    }

    size_t exp_kf_tracks_total = 0, act_kf_tracks_total = 0;
    size_t exp_trans_count = 0, act_trans_count = 0;
    size_t exp_mask_count = 0, act_mask_count = 0;
    size_t exp_fade_count = 0, act_fade_count = 0;
    bool keyframes_ok = true, transitions_ok = true, masks_ok = true, fades_ok = true, speeds_ok = true;
    bool fx_ok = true, text_motion_ok = true;

    bool fields_ok = true;
    for (const auto& ec : expected_clips) {
        auto it = re_by_seg.find(ec.segment_id);
        if (it == re_by_seg.end()) {
            fields_ok = false;
            keyframes_ok = transitions_ok = masks_ok = fades_ok = speeds_ok = false;
            add_mismatch("missing clip for segment " + ec.segment_id);
            continue;
        }
        const Clip& rc = *it->second;
        const ClipTransform rt = ec.transform;
        const bool tr_ok = rc.transform.has_value() &&
            std::abs(rc.transform->scale_x - rt.scale_x) <= 1e-3 &&
            std::abs(rc.transform->scale_y - rt.scale_y) <= 1e-3 &&
            std::abs(rc.transform->x - rt.x) <= 1e-3 &&
            std::abs(rc.transform->y - rt.y) <= 1e-3 &&
            std::abs(rc.transform->rotation - rt.rotation) <= 1e-3 &&
            rc.transform->flip_h == rt.flip_h && rc.transform->flip_v == rt.flip_v;
        bool alpha_ok = true;
        if (ec.expected_keyframes.count("opacity")) {
            alpha_ok = rc.keyframes.has_value() && rc.keyframes->count("opacity") > 0 &&
                keyframe_tracks_equal(ec.expected_keyframes.at("opacity"), rc.keyframes->at("opacity"));
        } else {
            alpha_ok = !rc.keyframes.has_value() || rc.keyframes->count("opacity") == 0;
        }

        const MediaAsset* ra = rc.asset_id.has_value() ? reimported.find_asset(*rc.asset_id) : nullptr;
        bool path_ok = ra && (ec.expected_path.empty() ? ra->path.empty() : paths_equal(ec.expected_path, ra->path));
        bool mat_ok = true;
        if (!ec.material_id.empty()) {
            std::string expected_local_id;
            if (const nlohmann::json* m = find_material_json(object_field_or_empty(document, "materials"), ec.expected_bucket, ec.material_id)) {
                expected_local_id = string_field(*m, "local_material_id");
            }
            if (!ra) {
                mat_ok = false;
            } else {
                const nlohmann::json& ra_cs = object_field_or_empty(ra->extra_fields, "capcutSource");
                mat_ok = string_field(ra_cs, "materialId") == ec.material_id &&
                    (expected_local_id.empty() || string_field(ra_cs, "localMaterialId") == expected_local_id);
            }
        }
        const bool clip_ok = std::abs(rc.start - ec.start) <= 1e-4 &&
            std::abs(rc.duration - ec.duration) <= 1e-4 &&
            std::abs(rc.source_start - ec.source_start) <= 1e-4 &&
            std::abs(rc.speed - ec.speed) <= 1e-3 &&
            std::abs(rc.gain_db - ec.gain_db) <= 1e-2 && tr_ok && alpha_ok && path_ok && mat_ok;
        if (!clip_ok) {
            fields_ok = false;
            add_mismatch("clip fields mismatch on segment " + ec.segment_id +
                " (start/dur/ss/speed/gain/alpha=" + std::to_string(rc.start) + "/" + std::to_string(rc.duration) + "/" +
                std::to_string(rc.source_start) + "/" + std::to_string(rc.speed) + "/" + std::to_string(rc.gain_db) + "/" + std::to_string(alpha_ok) + ")");
        }

        std::map<std::string, std::vector<KeyframePoint>> act_kf;
        size_t rc_kf_track_count = 0;
        if (rc.keyframes.has_value()) {
            for (const auto& kv : *rc.keyframes) {
                if (!kv.second.empty()) ++rc_kf_track_count;
                if (kv.first == "scale_x" || kv.first == "scale_y" || kv.first == "opacity") {
                    if (!kv.second.empty()) act_kf[kv.first] = kv.second;
                }
            }
        }
        exp_kf_tracks_total += ec.expected_keyframes.size();
        act_kf_tracks_total += rc_kf_track_count;
        bool clip_kf_ok = act_kf.size() == ec.expected_keyframes.size() && rc_kf_track_count == ec.expected_keyframes.size();
        if (clip_kf_ok) {
            for (const auto& kv : ec.expected_keyframes) {
                auto ait = act_kf.find(kv.first);
                if (ait == act_kf.end() || !keyframe_tracks_equal(kv.second, ait->second)) { clip_kf_ok = false; break; }
            }
        }
        if (!clip_kf_ok) {
            keyframes_ok = false;
            add_mismatch("keyframe tracks mismatch on segment " + ec.segment_id);
        }

        const bool exp_has_t = ec.model_transition_in_duration.has_value();
        bool clip_trans_ok = rc.transition_in.has_value() == exp_has_t;
        if (rc.transition_in.has_value() && exp_has_t) {
            clip_trans_ok = rc.transition_in->kind == TransitionKind::Dissolve &&
                std::abs(rc.transition_in->duration - *ec.model_transition_in_duration) <= 1e-4;
        }
        if (exp_has_t) ++exp_trans_count;
        if (rc.transition_in.has_value()) ++act_trans_count;
        if (!clip_trans_ok) {
            transitions_ok = false;
            add_mismatch("transition_in mismatch on segment " + ec.segment_id);
        }

        const std::vector<ClipMaskItem> am = rc.masks.value_or(std::vector<ClipMaskItem>{});
        exp_mask_count += ec.expected_masks.size();
        act_mask_count += am.size();
        bool clip_mask_ok = am.size() == ec.expected_masks.size();
        if (clip_mask_ok) {
            for (size_t mi = 0; mi < ec.expected_masks.size(); ++mi) {
                const auto& e = ec.expected_masks[mi];
                const auto& a = am[mi];
                if (a.id != e.id || a.enabled != e.enabled || a.keep_outside != e.keep_outside ||
                    std::abs(a.width - e.width) > 1e-4 || std::abs(a.height - e.height) > 1e-4 ||
                    std::abs(a.rotation - e.rotation) > 1e-4 || std::abs(a.feather - e.feather) > 1e-4 ||
                    std::abs(a.corners - e.corners) > 1e-4 || std::abs(a.x - 0.5) > 1e-6 || std::abs(a.y - 0.5) > 1e-6) {
                    clip_mask_ok = false;
                    break;
                }
            }
        }
        if (!clip_mask_ok) {
            masks_ok = false;
            add_mismatch("circle mask fields mismatch on segment " + ec.segment_id +
                " expected=" + std::to_string(ec.expected_masks.size()) + " actual=" + std::to_string(am.size()));
        }

        const bool clip_fade_ok = std::abs(rc.fade_in - ec.expected_fade_in) <= 1e-4 &&
            std::abs(rc.fade_out - ec.expected_fade_out) <= 1e-4;
        if (ec.expected_fade_ref) ++exp_fade_count;
        if (rc.fade_in != 0.0 || rc.fade_out != 0.0) ++act_fade_count;
        if (!clip_fade_ok) {
            fades_ok = false;
            add_mismatch("audio fade mismatch on segment " + ec.segment_id);
        }

        const std::vector<ClipFxItem> am_fx = rc.fx_stack.value_or(std::vector<ClipFxItem>{});
        bool clip_fx_ok = am_fx.size() == ec.expected_fx.size();
        if (clip_fx_ok) {
            for (size_t fi = 0; fi < ec.expected_fx.size(); ++fi) {
                if (am_fx[fi].id != ec.expected_fx[fi].id || am_fx[fi].kind != ec.expected_fx[fi].kind ||
                    std::abs(am_fx[fi].intensity - ec.expected_fx[fi].intensity) > 1e-4) {
                    clip_fx_ok = false;
                    break;
                }
            }
        }
        if (!clip_fx_ok) {
            fx_ok = false;
            add_mismatch("fx kind/intensity/attachment mismatch on segment " + ec.segment_id +
                " expected=" + std::to_string(ec.expected_fx.size()) + " actual=" + std::to_string(am_fx.size()));
        }

        if (ec.check_speed_material) {
            bool sp_ok = true;
            auto sit = seg_json_by_id.find(ec.segment_id);
            const auto& mats = object_field_or_empty(document, "materials");
            std::vector<const nlohmann::json*> speed_mats;
            if (sit != seg_json_by_id.end()) {
                for (const auto& r : array_field_or_empty(sit->second, "extra_material_refs")) {
                    if (!r.is_string()) continue;
                    const nlohmann::json* sm = find_material_json(mats, "speeds", r.get<std::string>());
                    if (sm) speed_mats.push_back(sm);
                }
            } else {
                sp_ok = false;
            }
            if (ec.expect_speed_curve_preserved) {
                bool found_curve = false;
                for (const auto* sm : speed_mats) {
                    if (std::abs(number_field(*sm, "mode", 0.0) - ec.preserved_curve_mode) < 1e-9 &&
                        sm->value("curve_speed", nlohmann::json()) == ec.preserved_curve_value) found_curve = true;
                }
                sp_ok = sp_ok && found_curve;
            } else if (ec.expect_constant_speed_mat) {
                if (speed_mats.empty()) sp_ok = false;
                for (const auto* sm : speed_mats) {
                    if (std::abs(number_field(*sm, "mode", 0.0)) > 1e-9 ||
                        non_empty_curve_value(sm->value("curve_speed", nlohmann::json())) ||
                        std::abs(number_field(*sm, "speed", 0.0) - ec.expected_speed_mat_value) > 1e-5) {
                        sp_ok = false;
                    }
                }
            }
            if (!sp_ok) {
                speeds_ok = false;
                add_mismatch("speed material mismatch on segment " + ec.segment_id);
            }
        }
    }

    bool asset_fields_ok = true;
    bool meta_registered_ok = true;
    for (const auto& ea : expected_assets) {
        if (!ea.meta_ok || (!ea.path.empty() && ea.local_material_id.empty())) {
            meta_registered_ok = false;
            add_mismatch("meta registration/local_material_id missing for material " + ea.material_id);
        }
        auto it = re_by_mat.find(ea.bucket + "\x1f" + ea.material_id);
        if (it == re_by_mat.end()) {
            asset_fields_ok = false;
            add_mismatch("missing reimported asset for material " + ea.material_id);
            continue;
        }
        const MediaAsset& ra = *it->second;
        const std::string ra_local = string_field(object_field_or_empty(ra.extra_fields, "capcutSource"), "localMaterialId");
        const bool ok = paths_equal(ea.path, ra.path) &&
            std::abs(ra.duration - ea.duration_sec) <= 1e-4 &&
            ra.width == ea.width && ra.height == ea.height &&
            ra.kind == ea.kind && ra_local == ea.local_material_id;
        if (!ok) {
            asset_fields_ok = false;
            add_mismatch("asset fields mismatch for material " + ea.material_id +
                " (dur/w/h/kind/local=" + std::to_string(ra.duration) + "/" + std::to_string(ra.width) + "/" +
                std::to_string(ra.height) + "/" + std::to_string(static_cast<int>(ra.kind)) + "/" + ra_local + ")");
        }
    }

    for (const auto& ec : expected_captions) {
        auto it = rcap_by_id.find(ec.segment_id);
        if (it == rcap_by_id.end()) {
            fields_ok = false;
            add_mismatch("missing caption for segment " + ec.segment_id);
            continue;
        }
        const CaptionOverride& rov = *it->second;
        bool border_ok = false;
        if (rov.style.has_value()) {
            border_ok = rov.style->outline == ec.outline &&
                std::abs(rov.style->outline_width.value_or(0.0) - ec.outline_width) <= 1e-3 &&
                color_close(rov.style->outline_color, ec.outline_color, 1e-2);
        }
        bool style_ok = false;
        const double re_end = rov.end.value_or(rov.time);
        if (ec.ranges.size() == 1 && ec.ranges[0].start == 0 &&
            ec.ranges[0].end == ec.utf16_units && ec.utf16_units > 0 && rov.style_ranges.empty()) {
            const auto& er = ec.ranges[0];
            style_ok = rov.style.has_value() &&
                std::abs(rov.style->size - er.merged_size) <= 1e-2 &&
                color_close(rov.style->text_color, er.color, 1e-2) &&
                rov.style->font_weight == er.font_weight &&
                rov.style->font_name.value_or("") == (er.font_name.value_or(ec.material_font_name).empty() ? std::string() : er.font_name.value_or(ec.material_font_name));
        } else if (rov.style_ranges.size() == ec.ranges.size() && rov.style.has_value()) {
            style_ok = std::abs(rov.style->size - ec.base_size) <= 1e-3 &&
                color_close(rov.style->text_color, ec.material_text_color, 1e-2) &&
                rov.style->font_name.value_or("") == ec.material_font_name;
            if (style_ok) {
                for (size_t i = 0; i < ec.ranges.size(); ++i) {
                    const auto& er = ec.ranges[i];
                    const auto& rr = rov.style_ranges[i];
                    const bool fs_ok = (rr.font_scale.has_value() == er.font_scale.has_value()) &&
                        (!rr.font_scale.has_value() || std::abs(*rr.font_scale - *er.font_scale) <= 1e-2);
                    if (rr.start != er.start || rr.end != er.end || !color_close(rr.color, er.color, 1e-2) ||
                        rr.font_weight != er.font_weight || rr.font_name.value_or("") != er.font_name.value_or("") || !fs_ok) {
                        style_ok = false;
                        break;
                    }
                }
            }
        }
        bool model_ranges_ok = true;
        if (ec.model_ranges_valid && ec.has_model_ranges && ec.utf16_units > 0) {
            std::vector<const CaptionStyleRange*> model_ptrs;
            for (const auto& r : ec.model_style_ranges) model_ptrs.push_back(&r);
            std::vector<const CaptionStyleRange*> re_ptrs;
            for (const auto& r : rov.style_ranges) re_ptrs.push_back(&r);
            std::sort(re_ptrs.begin(), re_ptrs.end(), [](const CaptionStyleRange* a, const CaptionStyleRange* b) {
                return a->start < b->start;
            });
            const CaptionStyle rstyle = rov.style.value_or(CaptionStyle{});
            const bool single_fold = (model_ptrs.size() == 1 && model_ptrs[0]->start == 0 &&
                model_ptrs[0]->end == ec.utf16_units && rov.style_ranges.empty());
            if (!single_fold && re_ptrs.size() != model_ptrs.size()) {
                model_ranges_ok = false;
            } else {
                for (uint32_t u = 0; u < ec.utf16_units && model_ranges_ok; ++u) {
                    std::optional<RGBA> mcol = ec.material_text_color.value_or(RGBA::white());
                    double msize = ec.base_size;
                    for (const auto* r : model_ptrs) {
                        if (u < r->start || u >= r->end) continue;
                        if (r->color.has_value()) mcol = *r->color;
                        if (r->font_scale.has_value()) msize = std::clamp(ec.base_size * std::clamp(*r->font_scale, 0.25, 4.0), 1.0, 500.0);
                    }
                    std::optional<RGBA> rcol = rstyle.text_color.value_or(RGBA::white());
                    double rsize = rstyle.size;
                    for (const auto* r : re_ptrs) {
                        if (u < r->start || u >= r->end) continue;
                        if (r->color.has_value()) rcol = *r->color;
                        if (r->font_scale.has_value()) rsize = std::clamp(rstyle.size * *r->font_scale, 1.0, 500.0);
                    }
                    if (!color_close(mcol, rcol, 1e-2) || std::abs(msize - rsize) > 2e-2) model_ranges_ok = false;
                }
            }
            if (!model_ranges_ok) {
                add_mismatch("model caption style ranges mismatch on segment " + ec.segment_id +
                    " expectedModelRanges=" + std::to_string(model_ptrs.size()) + " reRanges=" + std::to_string(re_ptrs.size()));
            }
        }
        const bool cap_ok = rov.text == ec.text &&
            std::abs(rov.time - ec.time) <= 1e-4 && std::abs(re_end - ec.end) <= 1e-4 && style_ok && border_ok && model_ranges_ok;
        if (!cap_ok) {
            fields_ok = false;
            add_mismatch("caption fields mismatch on segment " + ec.segment_id + " text=" + rov.text);
        }
        const std::string re_motion = (rov.style.has_value() && rov.style->motion.has_value())
            ? *rov.style->motion : std::string();
        const std::string exp_motion = ec.expected_fade_motion ? "fade_up" : std::string();
        const bool motion_ok = re_motion == exp_motion;
        const size_t seg_fade_refs = seg_json_by_id.count(ec.segment_id)
            ? count_fade_container_refs_on_seg(seg_json_by_id.at(ec.segment_id), object_field_or_empty(document, "materials"), capcut::variant_from_platform(document))
            : 0;
        const bool refs_ok = (seg_fade_refs > 0) == ec.expected_fade_motion;
        if (!motion_ok || !refs_ok) {
            text_motion_ok = false;
            add_mismatch("caption motion/Fade refs mismatch on segment " + ec.segment_id +
                " expectedFade=" + std::to_string(ec.expected_fade_motion) + " reMotion=" + re_motion +
                " fadeRefs=" + std::to_string(seg_fade_refs));
        }
    }

    const EffectSimResult fx_sim = simulate_reimport_effects(document);
    const TextAnimSimResult text_sim = simulate_reimport_text(document);
    std::set<std::string> sim_effect_ids(fx_sim.mapped_effect_seg_ids.begin(), fx_sim.mapped_effect_seg_ids.end());
    std::set<std::string> sim_filter_ids(fx_sim.mapped_filter_seg_ids.begin(), fx_sim.mapped_filter_seg_ids.end());
    bool written_fx_segs_ok = true;
    for (const auto& id : written_effect_seg_ids) if (!sim_effect_ids.count(id)) written_fx_segs_ok = false;
    for (const auto& id : written_filter_seg_ids) if (!sim_filter_ids.count(id)) written_fx_segs_ok = false;
    if (!written_fx_segs_ok) {
        fx_ok = false;
        add_mismatch("written effect/filter segment was not mapped on reimport simulation");
    }
    size_t exp_fade_cues = 0;
    for (const auto& ec : expected_captions) if (ec.expected_fade_motion) ++exp_fade_cues;
    const nlohmann::json imp_mfc = import_report && import_report->is_object()
        ? object_field_or_empty(*import_report, "mappedFeatureCounts") : nlohmann::json::object();
    const bool fx_imp_counts_ok = imp_mfc.empty() || (
        static_cast<size_t>(number_field(imp_mfc, "effects", -1.0)) == fx_sim.effects &&
        static_cast<size_t>(number_field(imp_mfc, "filters", -1.0)) == fx_sim.filters &&
        static_cast<size_t>(number_field(imp_mfc, "effectFxAttachments", -1.0)) == fx_sim.effect_fx_attachments &&
        static_cast<size_t>(number_field(imp_mfc, "filterFxAttachments", -1.0)) == fx_sim.filter_fx_attachments);
    const bool text_imp_counts_ok = imp_mfc.empty() || (
        static_cast<size_t>(number_field(imp_mfc, "textAnimations", -1.0)) == text_sim.text_animations &&
        static_cast<size_t>(number_field(imp_mfc, "textMotionCues", -1.0)) == text_sim.text_motion_cues);
    size_t re_fade_motion_count = 0;
    if (reimported.captions.has_value()) {
        for (const auto& ov : reimported.captions->overrides) {
            if (ov.style.has_value() && ov.style->motion.value_or("") == "fade_up") ++re_fade_motion_count;
        }
    }
    if (!fx_imp_counts_ok || !text_imp_counts_ok || re_fade_motion_count != exp_fade_cues) {
        if (!fx_imp_counts_ok) fx_ok = false;
        text_motion_ok = false;
        add_mismatch("advanced feature counts mismatch between written document, reimport and model expectations");
    }

    const bool effect_count_match = (fx_sim.effects == written_effect_seg_ids.size());
    const bool filter_count_match = (fx_sim.filters == written_filter_seg_ids.size());
    if (!effect_count_match || !filter_count_match) {
        fx_ok = false;
        add_mismatch("effect/filter segment count mismatch on strict roundtrip: effect expected=" +
            std::to_string(written_effect_seg_ids.size()) + " actual=" + std::to_string(fx_sim.effects) +
            " filter expected=" + std::to_string(written_filter_seg_ids.size()) + " actual=" + std::to_string(fx_sim.filters));
    }

    const bool kf_tracks_count_match = exp_kf_tracks_total == act_kf_tracks_total;
    const bool trans_count_match = exp_trans_count == act_trans_count;
    const bool mask_count_match = exp_mask_count == act_mask_count;
    const bool fade_count_match = exp_fade_count == act_fade_count;
    keyframes_ok = keyframes_ok && kf_tracks_count_match;
    transitions_ok = transitions_ok && trans_count_match;
    masks_ok = masks_ok && mask_count_match;
    fades_ok = fades_ok && fade_count_match;

    const bool advanced_fields_ok = track_count_match && keyframes_ok && transitions_ok &&
        masks_ok && fades_ok && speeds_ok && fx_ok && text_motion_ok;
    const bool all_ok = asset_count_match && clip_count_match && cap_count_match && fields_ok &&
        asset_fields_ok && meta_registered_ok && advanced_fields_ok;

    comparison["assetCount"] = {{"expected", expected_reimport_assets}, {"actual", reimported.assets.size()}, {"match", asset_count_match}};
    comparison["projectAssetCount"] = source.assets.size();
    comparison["clipCount"] = {{"expected", expected_clips.size()}, {"actual", reimported.clips.size()}, {"match", clip_count_match}};
    comparison["captionCount"] = {{"expected", expected_cap_count}, {"actual", actual_cap_count}, {"match", cap_count_match}};
    comparison["trackCount"] = {{"expected", exp_timeline_tracks}, {"actual", act_timeline_tracks}, {"match", track_count_match}};
    comparison["keyframeTracks"] = {{"expected", exp_kf_tracks_total}, {"actual", act_kf_tracks_total}, {"match", kf_tracks_count_match}};
    comparison["transitionCount"] = {{"expected", exp_trans_count}, {"actual", act_trans_count}, {"match", trans_count_match}};
    comparison["maskCount"] = {{"expected", exp_mask_count}, {"actual", act_mask_count}, {"match", mask_count_match}};
    comparison["fadeCount"] = {{"expected", exp_fade_count}, {"actual", act_fade_count}, {"match", fade_count_match}};
    comparison["assetFieldsMatch"] = asset_fields_ok;
    comparison["metaRegisteredMatch"] = meta_registered_ok;
    comparison["fieldsMatch"] = fields_ok;
    comparison["keyframesMatch"] = keyframes_ok;
    comparison["transitionsMatch"] = transitions_ok;
    comparison["masksMatch"] = masks_ok;
    comparison["fadesMatch"] = fades_ok;
    comparison["speedsMatch"] = speeds_ok;
    comparison["effectsMatch"] = fx_ok;
    comparison["textAnimationsMatch"] = text_motion_ok;
    comparison["effectCount"] = {{"expected", written_effect_seg_ids.size()}, {"actual", fx_sim.effects}, {"match", effect_count_match}};
    comparison["filterCount"] = {{"expected", written_filter_seg_ids.size()}, {"actual", fx_sim.filters}, {"match", filter_count_match}};
    comparison["writtenEffectSegments"] = written_effect_seg_ids.size();
    comparison["writtenFilterSegments"] = written_filter_seg_ids.size();
    comparison["textMotionCues"] = {{"expected", exp_fade_cues}, {"actual", text_sim.text_motion_cues}, {"match", text_sim.text_motion_cues == exp_fade_cues}};
    comparison["advancedFieldsMatch"] = advanced_fields_ok;
    comparison["intentionalUnverifiedDegradations"] = advanced_degradations;
    comparison["losslessAdvanced"] = advanced_degradations.empty();
    comparison["mismatches"] = std::move(mismatches);
    roundtrip_out = {
        {"enabled", true},
        {"ok", all_ok},
        {"comparison", std::move(comparison)},
        {"importReport", import_report ? *import_report : nlohmann::json::object()}
    };
    return all_ok;
}

} // namespace

CapCutExportResult export_capcut_project(const Project& project, const CapCutExportOptions& options) {
    CapCutExportResult result;
    nlohmann::json warnings = nlohmann::json::array();
    nlohmann::json roundtrip_json = {{"enabled", false}, {"ok", nullptr}};
    std::string output_encryption = "plaintext";
    try {
        const std::string target_variant_opt = to_lower_ascii(trim_ascii(options.target_variant));
        output_encryption = to_lower_ascii(trim_ascii(options.output_encryption));
        if (output_encryption.empty()) output_encryption = "plaintext";
        if (output_encryption != "plaintext" && output_encryption != "encrypted") {
            result.error = "output_encryption must be plaintext or encrypted";
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }
        if (output_encryption == "encrypted" && (options.timeout_ms < 1 || options.timeout_ms > 600000)) {
            result.error = "timeout_ms must be an integer between 1 and 600000 for encrypted capcut_draft export";
            result.report = {
                {"nativeReadback", "unverified"},
                {"roundtrip", {{"enabled", false}, {"ok", false}, {"stage", "options"}}},
                {"plaintextRoundtrip", {{"enabled", false}, {"ok", false}, {"stage", "not_run"}}},
                {"outputEncryption", "encrypted"}
            };
            return result;
        }
        if (!target_variant_opt.empty() && target_variant_opt != "cc" && target_variant_opt != "lv") {
            result.error = "target_variant must be cc or lv";
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }

        const nlohmann::json src_pkg = object_field_or_empty(project.extra_fields, "capcutSource");
        const bool has_source = !src_pkg.is_null() && src_pkg.is_object() &&
            src_pkg.contains("document") && src_pkg.at("document").is_object();

        std::string variant;
        std::string source_variant;
        std::string main_file_name = "draft_content.json";
        std::string draft_root_str;
        std::string source_file_str;
        nlohmann::json document;
        nlohmann::json meta_info;

        if (has_source) {
            document = src_pkg.at("document");
            meta_info = src_pkg.value("metaInfo", nlohmann::json::object());
            if (!meta_info.is_object()) meta_info = nlohmann::json::object();
            source_variant = to_lower_ascii(src_pkg.value("variant", std::string()));
            if (source_variant.empty()) source_variant = capcut::variant_from_platform(document);
            if (!target_variant_opt.empty() && !source_variant.empty() && target_variant_opt != source_variant) {
                result.error = "target_variant (" + target_variant_opt + ") conflicts with imported capcutSource variant (" + source_variant + ")";
                result.report = {{"variant", source_variant}, {"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
                return result;
            }
            variant = source_variant.empty() ? (target_variant_opt.empty() ? "cc" : target_variant_opt) : source_variant;
            source_file_str = src_pkg.value("sourceFile", std::string());
            draft_root_str = src_pkg.value("draftRoot", std::string());
            if (draft_root_str.empty()) {
                draft_root_str = path_to_generic_utf8(draft_root_from_source_file(utf8_to_path(source_file_str)));
            }
            std::string src_base = to_lower_ascii(path_to_utf8(utf8_to_path(source_file_str).filename()));
            if (src_base.size() > 4 && src_base.compare(src_base.size() - 4, 4, ".txt") == 0) {
                src_base = src_base.substr(0, src_base.size() - 4);
            }
            const std::string saved_src_name = to_lower_ascii(src_pkg.value("sourceFileName", std::string()));
            if (saved_src_name == "draft_info.json" || (saved_src_name.empty() && src_base == "draft_info.json")) {
                main_file_name = "draft_info.json";
            }
        } else {
            if (target_variant_opt != "cc" && target_variant_opt != "lv") {
                result.error = "target_variant (cc or lv) is required when exporting a project without capcutSource";
                result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
                return result;
            }
            variant = target_variant_opt;
            document = {
                {"name", project.export_name.value_or("DirectCut Draft")},
                {"fps", project.fps},
                {"duration", 0},
                {"canvas_config", {{"width", project.width}, {"height", project.height}, {"ratio", ratio_string(project.width, project.height)}}},
                {"platform", {{"app_source", variant}, {"app_version", ""}}},
                {"materials", {{"videos", nlohmann::json::array()}, {"audios", nlohmann::json::array()},
                    {"texts", nlohmann::json::array()}, {"speeds", nlohmann::json::array()}}},
                {"tracks", nlohmann::json::array()}
            };
            meta_info = {
                {"draft_id", generate_uuid()},
                {"draft_fold_path", ""},
                {"draft_cover", ""},
                {"draft_materials", nlohmann::json::array({{{"type", 0}, {"value", nlohmann::json::array()}}})},
                {"draft_materials_copied_info", nlohmann::json::array()}
            };
        }

        fs::path main_rel_path = utf8_to_path(main_file_name);
        if (has_source && !source_file_str.empty() && !draft_root_str.empty()) {
            std::error_code rel_ec;
            const fs::path rel_parent = fs::relative(utf8_to_path(source_file_str).parent_path(), utf8_to_path(draft_root_str), rel_ec);
            if (!rel_ec && !rel_parent.empty()) {
                const auto first_part = rel_parent.begin();
                if (first_part == rel_parent.end() || *first_part != "..") {
                    main_rel_path = (rel_parent == "." ? fs::path() : rel_parent) / utf8_to_path(main_file_name);
                }
            }
        }
        const std::string main_rel_str = path_to_generic_utf8(main_rel_path);

        if (!document.contains("tracks") || !document.at("tracks").is_array()) document["tracks"] = nlohmann::json::array();
        if (!document.contains("materials") || !document.at("materials").is_object()) document["materials"] = nlohmann::json::object();
        for (const char* bucket : {"videos", "audios", "texts", "speeds"}) {
            if (!document["materials"].contains(bucket) || !document["materials"][bucket].is_array()) {
                document["materials"][bucket] = nlohmann::json::array();
            }
        }
        nlohmann::json canvas = object_field_or_empty(document, "canvas_config");
        if (!canvas.is_object()) canvas = nlohmann::json::object();
        canvas["width"] = project.width;
        canvas["height"] = project.height;
        if (!canvas.contains("ratio") || !canvas.at("ratio").is_string()) canvas["ratio"] = ratio_string(project.width, project.height);
        document["canvas_config"] = canvas;
        document["fps"] = project.fps;
        nlohmann::json platform = object_field_or_empty(document, "platform");
        if (!platform.is_object()) platform = nlohmann::json::object();
        platform["app_source"] = variant;
        if (!platform.contains("app_version") || !platform.at("app_version").is_string()) platform["app_version"] = "";
        document["platform"] = platform;

        auto clip_kind_label = [](ClipKind k) -> std::string {
            switch (k) {
                case ClipKind::Video: return "video";
                case ClipKind::Audio: return "audio";
                case ClipKind::Image: return "image";
                case ClipKind::Solid: return "solid";
                case ClipKind::Text: return "text";
                case ClipKind::Shape: return "shape";
                case ClipKind::Transition: return "transition";
            }
            return "unknown";
        };
        auto fail_clip_binding = [&](const std::string& code, const std::string& msg) {
            result.error = code + ": " + msg;
            result.report = {
                {"error", result.error}, {"roundtrip", roundtrip_json},
                {"nativeReadback", "unverified"}, {"warnings", warnings},
                {"variant", variant}, {"assetCount", project.assets.size()},
                {"clipCount", project.clips.size()},
                {"captionCount", project.captions.has_value() ? project.captions->overrides.size() : 0},
                {"registeredAssetCount", 0}
            };
            return result;
        };
        for (size_t ci = 0; ci < project.clips.size(); ++ci) {
            const Clip& c = project.clips[ci];
            if (c.kind != ClipKind::Video && c.kind != ClipKind::Audio && c.kind != ClipKind::Image) {
                return fail_clip_binding("CAPCUT_CLIP_UNSUPPORTED_KIND",
                    "Clip '" + c.id + "' has kind '" + clip_kind_label(c.kind) +
                    "' which has no CapCut video/audio media material mapping; remove or convert this Solid/Shape/Text/Transition clip before exporting to CapCut.");
            }
            const MediaAsset* bound_asset = (c.asset_id.has_value() && !c.asset_id->empty())
                ? project.find_asset(*c.asset_id) : nullptr;
            if (!bound_asset) {
                return fail_clip_binding("CAPCUT_CLIP_ASSET_UNBOUND",
                    "Clip '" + c.id + "' references a missing or deleted asset_id ('" + c.asset_id.value_or("") +
                    "'); bind an existing video/audio/image asset from project.assets before exporting to CapCut.");
            }
            if (!capcut_fast::is_valid_clip_asset_binding(c.kind, bound_asset->kind, bound_asset->has_audio)) {
                return fail_clip_binding("CAPCUT_CLIP_ASSET_KIND_MISMATCH",
                    "Clip '" + c.id + "' kind '" + clip_kind_label(c.kind) + "' does not match bound asset '" +
                    bound_asset->id + "' media kind; bind a compatible asset before exporting to CapCut.");
            }
        }

        struct ImportedSegRec {
            std::string key, source_pointer, segment_id, track_id, clip_id, caption_id, kind;
        };
        std::map<std::string, ImportedSegRec> rec_by_source_ptr;
        std::set<std::string> imported_keys;
        const bool has_imported_sources = has_source && src_pkg.contains("importedSegmentSources") &&
            src_pkg.at("importedSegmentSources").is_array();
        if (has_imported_sources) {
            for (const auto& v : src_pkg.at("importedSegmentSources")) {
                if (!v.is_object()) continue;
                ImportedSegRec rec;
                rec.key = string_field(v, "key");
                rec.source_pointer = string_field(v, "sourcePointer");
                rec.segment_id = string_field(v, "segmentId");
                rec.track_id = string_field(v, "trackId");
                rec.clip_id = string_field(v, "clipId");
                rec.caption_id = string_field(v, "captionId");
                rec.kind = string_field(v, "kind");
                if (!rec.key.empty()) imported_keys.insert(rec.key);
                if (!rec.source_pointer.empty()) rec_by_source_ptr[rec.source_pointer] = rec;
            }
        } else {
            if (has_source && src_pkg.contains("importedSegmentIds") && src_pkg.at("importedSegmentIds").is_array()) {
                for (const auto& v : src_pkg.at("importedSegmentIds")) {
                    if (v.is_string() && !v.get<std::string>().empty()) imported_keys.insert(v.get<std::string>());
                }
            } else {
                for (const auto& c : project.clips) {
                    const std::string sid = string_field(object_field_or_empty(c.extra_fields, "capcutSource"), "segmentId");
                    if (!sid.empty()) imported_keys.insert(sid);
                }
                if (project.captions.has_value()) {
                    for (const auto& entry : array_field_or_empty(project.captions->extra_fields, "capcutSegments")) {
                        const std::string sid = string_field(entry, "segmentId");
                        if (!sid.empty()) imported_keys.insert(sid);
                    }
                }
            }
        }

        capcut_fast::MaterialBucketIndex doc_mat_index;
        auto find_material_index = [&](const std::string& bucket, const std::string& material_id) -> std::optional<size_t> {
            return doc_mat_index.find(document["materials"], bucket, material_id);
        };
        auto unique_material_id = [&](const std::string& bucket, const std::string& preferred) -> std::string {
            std::string candidate = preferred.empty() ? generate_uuid() : preferred;
            int n = 2;
            while (find_material_index(bucket, candidate).has_value()) {
                candidate = preferred.empty() ? generate_uuid() : (preferred + "_" + std::to_string(n++));
            }
            return candidate;
        };

        std::set<std::string> all_original_seg_ids;
        std::set<std::string> preserved_material_ids;
        std::map<std::string, int> seg_material_ref_count;
        std::map<std::string, int> speed_ref_count;
        std::map<std::string, int> orig_ref_occurrences;
        const auto& orig_tracks_for_counts = document.at("tracks");
        for (size_t ti = 0; ti < orig_tracks_for_counts.size(); ++ti) {
            const nlohmann::json& track = orig_tracks_for_counts.at(ti);
            if (!track.is_object()) continue;
            const auto& segs = array_field_or_empty(track, "segments");
            for (size_t si = 0; si < segs.size(); ++si) {
                const nlohmann::json& s = segs.at(si);
                if (!s.is_object()) continue;
                const std::string sid = string_field(s, "id");
                if (!sid.empty()) all_original_seg_ids.insert(sid);
                const std::string mid = string_field(s, "material_id");
                if (!mid.empty()) ++seg_material_ref_count[mid];
                for (const auto& r : array_field_or_empty(s, "extra_material_refs")) {
                    if (r.is_string() && !r.get<std::string>().empty()) {
                        ++speed_ref_count[r.get<std::string>()];
                        ++orig_ref_occurrences[r.get<std::string>()];
                    }
                }
                const std::string source_ptr = "/tracks/" + std::to_string(ti) + "/segments/" + std::to_string(si);
                const std::string skey = !sid.empty() ? sid : source_ptr;
                if (!imported_keys.count(skey) && !mid.empty()) preserved_material_ids.insert(mid);
            }
        }

        const nlohmann::json src_materials_snapshot = object_field_or_empty(document, "materials");
        const nlohmann::json orig_tracks_snapshot = array_field_or_empty(document, "tracks");
        std::map<std::string, std::string> orig_mapped_trans_mat_by_out_ptr;
        std::map<std::string, std::string> orig_trans_mat_by_target_src_ptr;
        compute_original_mapped_transitions(document, source_variant,
                                            orig_mapped_trans_mat_by_out_ptr,
                                            orig_trans_mat_by_target_src_ptr);

        std::vector<AssetMaterialRef> asset_refs(project.assets.size());
        std::map<std::string, size_t> asset_index_by_id;
        for (size_t ai = 0; ai < project.assets.size(); ++ai) asset_index_by_id[project.assets[ai].id] = ai;

        std::map<std::string, std::string> material_claim_owner;
        for (size_t ai = 0; ai < project.assets.size(); ++ai) {
            const MediaAsset& a = project.assets[ai];
            const nlohmann::json acs = object_field_or_empty(a.extra_fields, "capcutSource");
            std::string bucket = string_field(acs, "materialKind");
            if (bucket != "videos" && bucket != "audios") {
                bucket = (a.kind == MediaKind::Audio) ? "audios" : "videos";
            }
            const std::string want_mat_id = string_field(acs, "materialId");
            std::optional<size_t> found = find_material_index(bucket, want_mat_id);
            if (found.has_value()) {
                const std::string claim_key = bucket + "\x1f" + std::to_string(*found);
                auto cit = material_claim_owner.find(claim_key);
                if (cit != material_claim_owner.end() && cit->second != a.id) {
                    nlohmann::json clone = document["materials"][bucket].at(*found);
                    clone["id"] = unique_material_id(bucket, "");
                    document["materials"][bucket].push_back(clone);
                    found = document["materials"][bucket].size() - 1;
                    material_claim_owner[claim_key] = a.id;
                } else if (cit == material_claim_owner.end()) {
                    material_claim_owner[claim_key] = a.id;
                }
            }
            if (!found.has_value()) {
                bucket = (a.kind == MediaKind::Audio) ? "audios" : "videos";
                const std::string mid = unique_material_id(bucket, a.id);
                nlohmann::json mat = {
                    {"id", mid}, {"path", a.path},
                    {"duration", seconds_to_microseconds(a.duration)},
                    {"width", a.width}, {"height", a.height},
                    {"local_material_id", ""}, {"has_audio", a.kind == MediaKind::Audio || a.has_audio}
                };
                document["materials"][bucket].push_back(mat);
                found = document["materials"][bucket].size() - 1;
            }
            asset_refs[ai].bucket = bucket;
            asset_refs[ai].index = *found;
            asset_refs[ai].material_id = string_field(document["materials"][bucket].at(*found), "id");
            asset_refs[ai].valid = true;
        }

        for (size_t ai = 0; ai < project.assets.size(); ++ai) {
            const MediaAsset& a = project.assets[ai];
            AssetMaterialRef& ref = asset_refs[ai];
            nlohmann::json& m = document["materials"][ref.bucket].at(ref.index);
            m["path"] = a.path;
            if (m.contains("material_name") || !m.contains("name")) m["material_name"] = a.name;
            m["name"] = a.name;
            if (a.duration > 0.0 || m.contains("duration")) m["duration"] = seconds_to_microseconds(a.duration);
            if (a.kind != MediaKind::Audio || m.contains("width")) m["width"] = a.width;
            if (a.kind != MediaKind::Audio || m.contains("height")) m["height"] = a.height;
            if (ref.bucket == "audios") {
                if (string_field(m, "type").empty()) m["type"] = "music";
            } else {
                m["type"] = (a.kind == MediaKind::Image) ? "photo" : "video";
            }
            if (m.contains("has_audio")) m["has_audio"] = (a.kind == MediaKind::Audio || a.has_audio);
        }

        std::set<std::string> linked_audio_link_ids;
        std::map<size_t, AssetMaterialRef> extracted_audio_refs;
        for (const auto& c : project.clips) {
            if (c.kind != ClipKind::Audio) continue;
            if (c.link_id.has_value() && !c.link_id->empty()) linked_audio_link_ids.insert(*c.link_id);
            if (!c.asset_id.has_value()) continue;
            auto ait = asset_index_by_id.find(*c.asset_id);
            if (ait == asset_index_by_id.end() || extracted_audio_refs.count(ait->second)) continue;
            const MediaAsset& a = project.assets[ait->second];
            if (a.kind != MediaKind::Video || !a.has_audio) continue;
            const std::string mid = unique_material_id("audios", a.id + "_audio");
            document["materials"]["audios"].push_back(
                capcut_fast::make_extracted_audio_material(mid, a, seconds_to_microseconds(a.duration)));
            extracted_audio_refs[ait->second] = {"audios", document["materials"]["audios"].size() - 1, mid, true};
        }
        auto resolve_clip_mat_ref = [&](const Clip& c) -> const AssetMaterialRef* {
            if (!c.asset_id.has_value()) return nullptr;
            auto ait = asset_index_by_id.find(*c.asset_id);
            if (ait == asset_index_by_id.end()) return nullptr;
            if (c.kind == ClipKind::Audio) {
                auto eit = extracted_audio_refs.find(ait->second);
                if (eit != extracted_audio_refs.end()) return &eit->second;
            }
            return asset_refs[ait->second].valid ? &asset_refs[ait->second] : nullptr;
        };

        std::map<std::string, std::vector<size_t>> clip_by_seg_id;
        std::map<std::string, std::vector<size_t>> clip_indices_by_id;
        std::map<std::string, std::string> dc_track_to_src_track;
        for (size_t ci = 0; ci < project.clips.size(); ++ci) {
            const nlohmann::json cs = object_field_or_empty(project.clips[ci].extra_fields, "capcutSource");
            const std::string sid = string_field(cs, "segmentId");
            const std::string tid = string_field(cs, "trackId");
            if (!sid.empty()) clip_by_seg_id[sid].push_back(ci);
            if (!project.clips[ci].id.empty()) clip_indices_by_id[project.clips[ci].id].push_back(ci);
            if (!tid.empty() && !project.clips[ci].track_id.empty() && !dc_track_to_src_track.count(project.clips[ci].track_id)) {
                dc_track_to_src_track[project.clips[ci].track_id] = tid;
            }
        }

        std::map<std::string, size_t> ov_by_seg_id;
        std::map<std::string, std::vector<size_t>> ov_indices_by_id;
        if (project.captions.has_value()) {
            std::map<std::string, size_t> first_ov_by_id;
            for (size_t oi = 0; oi < project.captions->overrides.size(); ++oi) {
                const std::string oid = project.captions->overrides[oi].id.value_or("");
                if (!oid.empty()) {
                    ov_indices_by_id[oid].push_back(oi);
                    if (!first_ov_by_id.count(oid)) first_ov_by_id[oid] = oi;
                }
            }
            for (const auto& entry : array_field_or_empty(project.captions->extra_fields, "capcutSegments")) {
                const std::string sid = string_field(entry, "segmentId");
                const std::string cid = string_field(entry, "captionId");
                if (sid.empty() || ov_by_seg_id.count(sid)) continue;
                auto it = first_ov_by_id.find(cid);
                if (it != first_ov_by_id.end()) ov_by_seg_id[sid] = it->second;
            }
            for (const auto& kv : first_ov_by_id) {
                if (!ov_by_seg_id.count(kv.first)) ov_by_seg_id[kv.first] = kv.second;
            }
        }

        std::set<size_t> used_clips;
        std::set<size_t> used_overrides;
        std::set<std::string> used_text_materials;
        std::set<std::string> used_emitted_seg_ids;

        auto new_unique_seg_id = [&](const std::string& base) -> std::string {
            std::string candidate = base.empty() ? generate_uuid() : base;
            int n = 2;
            while (candidate.empty() || all_original_seg_ids.count(candidate) || used_emitted_seg_ids.count(candidate)) {
                candidate = (base.empty() ? generate_uuid() : base) + "_" + std::to_string(n++);
            }
            used_emitted_seg_ids.insert(candidate);
            return candidate;
        };
        auto emit_existing_seg_id = [&](const std::string& seg_id) -> std::string {
            if (!seg_id.empty() && !used_emitted_seg_ids.count(seg_id)) {
                used_emitted_seg_ids.insert(seg_id);
                return seg_id;
            }
            return new_unique_seg_id(seg_id);
        };

        std::vector<ExpectedClipCheck> expected_clips;
        std::vector<ExpectedCaptionCheck> expected_captions;
        std::set<std::string> expected_material_keys;

        auto make_speed_material_id = [&](double speed) -> std::string {
            const std::string sid = generate_uuid();
            document["materials"]["speeds"].push_back({
                {"id", sid}, {"type", "speed"}, {"mode", 0}, {"speed", normalized_speed(speed)}, {"curve_speed", nullptr}
            });
            return sid;
        };

        auto record_clip_expectation = [&](const Clip& c, const nlohmann::json& seg, const std::string& seg_id, const std::string& mat_id) {
            ExpectedClipCheck ec;
            ec.segment_id = seg_id;
            ec.material_id = mat_id;
            if (const AssetMaterialRef* mref = resolve_clip_mat_ref(c)) {
                ec.material_id = mref->material_id;
                ec.expected_bucket = mref->bucket;
            }
            const nlohmann::json tr = object_field_or_empty(seg, "target_timerange");
            const nlohmann::json sr = object_field_or_empty(seg, "source_timerange");
            ec.start = capcut::microseconds_to_seconds(static_cast<double>(tr.value("start", int64_t(0))));
            ec.duration = capcut::microseconds_to_seconds(static_cast<double>(tr.value("duration", int64_t(0))));
            ec.source_start = capcut::microseconds_to_seconds(static_cast<double>(sr.value("start", int64_t(0))));
            ec.speed = std::max(0.05, number_field(seg, "speed", 1.0));
            ec.gain_db = gain_db_from_volume(number_field(seg, "volume", 1.0));
            const nlohmann::json cj = object_field_or_empty(seg, "clip");
            ClipTransform t;
            const nlohmann::json scale = object_field_or_empty(cj, "scale");
            const nlohmann::json offset = object_field_or_empty(cj, "transform");
            const nlohmann::json flip = object_field_or_empty(cj, "flip");
            t.scale_x = number_field(scale, "x", 1.0);
            t.scale_y = number_field(scale, "y", 1.0);
            t.x = number_field(offset, "x", 0.0);
            t.y = number_field(offset, "y", 0.0);
            t.rotation = number_field(cj, "rotation", 0.0);
            t.flip_h = bool_field(flip, "horizontal", false);
            t.flip_v = bool_field(flip, "vertical", false);
            ec.transform = t;
            ec.alpha = number_field(cj, "alpha", 1.0);
            if (c.asset_id.has_value()) {
                const MediaAsset* a = project.find_asset(*c.asset_id);
                if (a) ec.expected_path = a->path;
            }
            expected_clips.push_back(std::move(ec));
            if (!mat_id.empty()) {
                for (const char* bkt : {"videos", "audios"}) {
                    bool found_mat = false;
                    for (const auto& m : document["materials"][bkt]) {
                        if (m.is_object() && string_field(m, "id") == mat_id) { found_mat = true; break; }
                    }
                    if (found_mat) { expected_material_keys.insert(std::string(bkt) + "\x1f" + mat_id); break; }
                }
            }
        };

        nlohmann::json intentional_degradations = nlohmann::json::array();
        auto mark_advanced_degradation = [&](const std::string& code, const std::string& feature,
                                             const std::string& seg_id, const std::string& detail) {
            push_degradation(intentional_degradations, code, feature, seg_id, detail);
        };

        auto write_caption_into = [&](nlohmann::json& seg, const std::string& seg_id, size_t oi) {
            const CaptionOverride& ov = project.captions->overrides[oi];
            const CaptionStyle base_style = ov.style.value_or(project.captions->style);
            const double end_sec = ov.end.value_or(ov.time + 2.0);
            const double dur_sec = std::max(0.033333, end_sec - ov.time);

            nlohmann::json target = object_field_or_empty(seg, "target_timerange");
            if (!target.is_object()) target = nlohmann::json::object();
            target["start"] = seconds_to_microseconds(ov.time);
            target["duration"] = seconds_to_microseconds(dur_sec);
            seg["target_timerange"] = target;
            nlohmann::json source = object_field_or_empty(seg, "source_timerange");
            if (!source.is_object()) source = nlohmann::json::object();
            source["start"] = 0;
            source["duration"] = seconds_to_microseconds(dur_sec);
            seg["source_timerange"] = source;
            seg["speed"] = 1.0;
            seg["visible"] = true;

            std::string mat_id = string_field(seg, "material_id");
            std::optional<size_t> mi = find_material_index("texts", mat_id);
            const bool must_clone = !mi.has_value() || used_text_materials.count(mat_id) ||
                (mat_id.empty() == false && seg_material_ref_count[mat_id] > 1) ||
                preserved_material_ids.count(mat_id);
            if (must_clone) {
                nlohmann::json m = mi.has_value() ? document["materials"]["texts"].at(*mi)
                    : make_default_text_material("", base_style);
                const std::string new_id = unique_material_id("texts", "");
                m["id"] = new_id;
                document["materials"]["texts"].push_back(m);
                mi = document["materials"]["texts"].size() - 1;
                mat_id = new_id;
            }
            used_text_materials.insert(mat_id);
            seg["material_id"] = mat_id;
            seg["id"] = seg_id;

            ExpectedCaptionCheck ec;
            ec.segment_id = seg_id;
            const nlohmann::json out_tr = object_field_or_empty(seg, "target_timerange");
            const int64_t st_us = out_tr.value("start", int64_t(0));
            const int64_t dur_us = out_tr.value("duration", int64_t(0));
            ec.time = capcut::microseconds_to_seconds(static_cast<double>(st_us));
            ec.end = capcut::microseconds_to_seconds(static_cast<double>(st_us + dur_us));
            update_text_material_json(document["materials"]["texts"].at(*mi), ov, base_style, ec, warnings);
            ec.model_ranges_valid = (ec.dropped_ranges == 0);
            ec.has_model_ranges = !ov.style_ranges.empty();
            ec.model_style_ranges = ov.style_ranges;
            std::sort(ec.model_style_ranges.begin(), ec.model_style_ranges.end(), [](const CaptionStyleRange& a, const CaptionStyleRange& b) {
                return a.start != b.start ? a.start < b.start : a.end < b.end;
            });
            if (ec.dropped_ranges > 0) {
                mark_advanced_degradation("invalid_export_style_range", "text_range_styles", seg_id,
                    "Skipped " + std::to_string(ec.dropped_ranges) + " invalid, overlapping or surrogate-splitting model style range(s) on export.");
            }
            if (!ov.text.empty()) {
                expected_captions.push_back(std::move(ec));
            } else {
                capcut::append_warning(warnings, "empty_caption_skipped_on_import", "Empty caption text is written verbatim but skipped by the structural importer.", seg_id, "plain_text", mat_id);
                mark_advanced_degradation("empty_caption_skipped_on_import", "plain_text", seg_id,
                    "Empty caption text is skipped by structural CapCut re-import and was omitted from reimported captions.");
            }
        };

        struct EmittedMediaSeg {
            size_t track_index = 0, seg_index = 0, clip_index = 0, expected_index = 0;
            std::string segment_id, source_ptr;
            double orig_duration_sec = 0.0;
            nlohmann::json orig_refs = nlohmann::json::array();
            nlohmann::json orig_ckf = nlohmann::json::array();
        };
        struct EmittedTextSeg {
            size_t track_index = 0, seg_index = 0, override_index = 0;
            int expected_index = -1;
            std::string segment_id;
            nlohmann::json orig_refs = nlohmann::json::array();
        };
        std::vector<EmittedMediaSeg> emitted_media;
        std::vector<EmittedTextSeg> emitted_texts;

        nlohmann::json& tracks_json = document["tracks"];
        int first_text_track_index = -1;
        for (size_t ti = 0; ti < tracks_json.size(); ++ti) {
            nlohmann::json& track = tracks_json.at(ti);
            if (!track.is_object()) continue;
            const std::string type = to_lower_ascii(string_field(track, "type"));
            if (type == "text" && first_text_track_index < 0) first_text_track_index = static_cast<int>(ti);
            if (type != "video" && type != "audio" && type != "text") continue;

            const nlohmann::json orig_segs = array_field_or_empty(track, "segments");
            nlohmann::json out_segs = nlohmann::json::array();
            for (size_t si = 0; si < orig_segs.size(); ++si) {
                const nlohmann::json& seg = orig_segs.at(si);
                if (!seg.is_object()) {
                    out_segs.push_back(seg);
                    continue;
                }
                const std::string seg_id = string_field(seg, "id");
                const std::string source_ptr = "/tracks/" + std::to_string(ti) + "/segments/" + std::to_string(si);
                const std::string skey = !seg_id.empty() ? seg_id : source_ptr;
                const bool tracked = !skey.empty() && imported_keys.count(skey) > 0;
                if (!tracked) {
                    if (!seg_id.empty()) used_emitted_seg_ids.insert(seg_id);
                    out_segs.push_back(seg);
                    continue;
                }

                ImportedSegRec rec;
                auto rit = rec_by_source_ptr.find(source_ptr);
                if (rit != rec_by_source_ptr.end()) rec = rit->second;

                if (type == "text") {
                    size_t oi = static_cast<size_t>(-1);
                    if (!seg_id.empty()) {
                        auto it = ov_by_seg_id.find(seg_id);
                        if (it != ov_by_seg_id.end() && !used_overrides.count(it->second)) oi = it->second;
                    }
                    if (oi == static_cast<size_t>(-1) && !rec.caption_id.empty()) {
                        auto it = ov_indices_by_id.find(rec.caption_id);
                        if (it != ov_indices_by_id.end()) {
                            for (const size_t cand : it->second) if (!used_overrides.count(cand)) { oi = cand; break; }
                        }
                    }
                    if (oi == static_cast<size_t>(-1)) continue;
                    used_overrides.insert(oi);
                    const std::string emitted_id = emit_existing_seg_id(seg_id);
                    nlohmann::json updated = seg;
                    write_caption_into(updated, emitted_id, oi);
                    out_segs.push_back(std::move(updated));
                    EmittedTextSeg ets;
                    ets.track_index = ti;
                    ets.seg_index = out_segs.size() - 1;
                    ets.override_index = oi;
                    ets.expected_index = project.captions->overrides[oi].text.empty() ? -1 : static_cast<int>(expected_captions.size()) - 1;
                    ets.segment_id = emitted_id;
                    ets.orig_refs = array_field_or_empty(seg, "extra_material_refs");
                    emitted_texts.push_back(std::move(ets));
                    continue;
                }

                size_t chosen = static_cast<size_t>(-1);
                if (!seg_id.empty()) {
                    auto it = clip_by_seg_id.find(seg_id);
                    if (it != clip_by_seg_id.end()) {
                        for (const size_t ci : it->second) if (!used_clips.count(ci)) { chosen = ci; break; }
                    }
                }
                if (chosen == static_cast<size_t>(-1) && !rec.clip_id.empty()) {
                    auto it = clip_indices_by_id.find(rec.clip_id);
                    if (it != clip_indices_by_id.end()) {
                        for (const size_t cand : it->second) if (!used_clips.count(cand)) { chosen = cand; break; }
                    }
                }
                if (chosen == static_cast<size_t>(-1)) continue;
                used_clips.insert(chosen);
                const std::string emitted_id = emit_existing_seg_id(seg_id);
                nlohmann::json updated = seg;
                std::string mat_id = string_field(seg, "material_id");
                if (const AssetMaterialRef* mref = resolve_clip_mat_ref(project.clips[chosen])) mat_id = mref->material_id;
                updated["id"] = emitted_id;
                update_media_segment_json(updated, project.clips[chosen], mat_id);
                if (project.clips[chosen].kind == ClipKind::Video && project.clips[chosen].link_id.has_value() &&
                    linked_audio_link_ids.count(*project.clips[chosen].link_id)) updated["volume"] = 0.0;
                sync_segment_speed_refs(updated, project.clips[chosen].speed, emitted_id, speed_ref_count, document["materials"], warnings);
                out_segs.push_back(updated);
                record_clip_expectation(project.clips[chosen], updated, emitted_id, mat_id);
                EmittedMediaSeg emrec;
                emrec.track_index = ti;
                emrec.seg_index = out_segs.size() - 1;
                emrec.clip_index = chosen;
                emrec.expected_index = expected_clips.size() - 1;
                emrec.segment_id = emitted_id;
                emrec.source_ptr = source_ptr;
                emrec.orig_duration_sec = capcut::microseconds_to_seconds(number_field(object_field_or_empty(seg, "target_timerange"), "duration", 0.0));
                emrec.orig_refs = array_field_or_empty(seg, "extra_material_refs");
                emrec.orig_ckf = array_field_or_empty(seg, "common_keyframes");
                emitted_media.push_back(std::move(emrec));
            }
            track["segments"] = std::move(out_segs);
        }

        std::map<std::string, size_t> new_clip_track_map;
        auto compatible_track_index = [&](const std::string& src_track_id, bool audio_kind) -> std::optional<size_t> {
            for (size_t ti = 0; ti < tracks_json.size(); ++ti) {
                const nlohmann::json& t = tracks_json.at(ti);
                if (!t.is_object() || string_field(t, "id") != src_track_id) continue;
                const std::string tt = to_lower_ascii(string_field(t, "type"));
                if ((audio_kind && tt == "audio") || (!audio_kind && tt == "video")) return ti;
            }
            return std::nullopt;
        };

        for (size_t ci = 0; ci < project.clips.size(); ++ci) {
            if (used_clips.count(ci)) continue;
            used_clips.insert(ci);
            const Clip& c = project.clips[ci];
            const bool audio_kind = (c.kind == ClipKind::Audio);
            std::optional<size_t> target_ti;
            const std::string pref_src = string_field(object_field_or_empty(c.extra_fields, "capcutSource"), "trackId");
            if (!pref_src.empty()) target_ti = compatible_track_index(pref_src, audio_kind);
            if (!target_ti.has_value()) {
                auto mit = dc_track_to_src_track.find(c.track_id);
                if (mit != dc_track_to_src_track.end()) target_ti = compatible_track_index(mit->second, audio_kind);
            }
            const std::string track_key = c.track_id + (audio_kind ? "|a" : "|v");
            if (!target_ti.has_value()) {
                auto nfit = new_clip_track_map.find(track_key);
                if (nfit != new_clip_track_map.end()) {
                    target_ti = nfit->second;
                } else {
                    nlohmann::json nt = {
                        {"id", generate_uuid()}, {"type", audio_kind ? "audio" : "video"},
                        {"flag", 0}, {"attribute", 0}, {"name", ""}, {"is_default_name", true},
                        {"segments", nlohmann::json::array()}
                    };
                    tracks_json.push_back(nt);
                    target_ti = tracks_json.size() - 1;
                    new_clip_track_map[track_key] = *target_ti;
                }
            }

            std::string mat_id;
            if (const AssetMaterialRef* mref = resolve_clip_mat_ref(c)) mat_id = mref->material_id;
            if (mat_id.empty()) {
                return fail_clip_binding("CAPCUT_CLIP_ASSET_UNBOUND",
                    "New clip '" + c.id + "' could not resolve a material for its asset_id before export.");
            }
            const std::string speed_ref = make_speed_material_id(c.speed);
            const std::string seg_id = new_unique_seg_id(c.id);
            nlohmann::json seg = {
                {"id", seg_id}, {"material_id", mat_id}, {"visible", true},
                {"extra_material_refs", nlohmann::json::array({speed_ref})}
            };
            update_media_segment_json(seg, c, mat_id);
            if (c.kind == ClipKind::Video && c.link_id.has_value() && linked_audio_link_ids.count(*c.link_id)) seg["volume"] = 0.0;
            sync_segment_speed_refs(seg, c.speed, seg_id, speed_ref_count, document["materials"], warnings);
            tracks_json.at(*target_ti)["segments"].push_back(seg);
            record_clip_expectation(c, seg, seg_id, mat_id);
            EmittedMediaSeg emrec;
            emrec.track_index = *target_ti;
            emrec.seg_index = tracks_json.at(*target_ti)["segments"].size() - 1;
            emrec.clip_index = ci;
            emrec.expected_index = expected_clips.size() - 1;
            emrec.segment_id = seg_id;
            emrec.source_ptr.clear();
            emrec.orig_duration_sec = capcut::microseconds_to_seconds(number_field(object_field_or_empty(seg, "target_timerange"), "duration", 0.0));
            emrec.orig_refs = nlohmann::json::array();
            emrec.orig_ckf = nlohmann::json::array();
            emitted_media.push_back(std::move(emrec));
        }

        auto find_text_track_by_source_id = [&](const std::string& src_text_id) -> std::optional<size_t> {
            if (src_text_id.empty()) return std::nullopt;
            for (size_t ti = 0; ti < tracks_json.size(); ++ti) {
                const nlohmann::json& t = tracks_json.at(ti);
                if (t.is_object() && to_lower_ascii(string_field(t, "type")) == "text" && string_field(t, "id") == src_text_id) {
                    return ti;
                }
            }
            return std::nullopt;
        };
        auto source_track_id_for_caption = [&](const CaptionOverride& ov) -> std::string {
            std::string tid = string_field(ov.extra_fields, "trackId");
            if (!tid.empty()) return tid;
            tid = string_field(object_field_or_empty(ov.extra_fields, "capcutSource"), "trackId");
            if (!tid.empty()) return tid;
            const std::string oid = ov.id.value_or("");
            if (!oid.empty() && project.captions.has_value()) {
                for (const auto& entry : array_field_or_empty(project.captions->extra_fields, "capcutSegments")) {
                    if (string_field(entry, "captionId") == oid) {
                        tid = string_field(entry, "trackId");
                        if (!tid.empty()) return tid;
                    }
                }
            }
            return {};
        };

        if (project.captions.has_value()) {
            size_t target_text_ti = first_text_track_index >= 0 ? static_cast<size_t>(first_text_track_index) : tracks_json.size();
            bool text_track_ready = first_text_track_index >= 0;
            for (size_t oi = 0; oi < project.captions->overrides.size(); ++oi) {
                if (used_overrides.count(oi)) continue;
                used_overrides.insert(oi);
                const CaptionOverride& ov = project.captions->overrides[oi];
                const auto mapped_text_ti = find_text_track_by_source_id(source_track_id_for_caption(ov));
                if (mapped_text_ti.has_value()) {
                    target_text_ti = *mapped_text_ti;
                    text_track_ready = true;
                } else if (!text_track_ready) {
                    nlohmann::json nt = {
                        {"id", generate_uuid()}, {"type", "text"},
                        {"flag", 0}, {"attribute", 0}, {"name", ""}, {"is_default_name", true},
                        {"segments", nlohmann::json::array()}
                    };
                    tracks_json.push_back(nt);
                    target_text_ti = tracks_json.size() - 1;
                    text_track_ready = true;
                } else {
                    target_text_ti = first_text_track_index >= 0 ? static_cast<size_t>(first_text_track_index) : target_text_ti;
                }
                const std::string seg_id = new_unique_seg_id(ov.id.value_or(""));
                nlohmann::json seg = {
                    {"id", seg_id}, {"material_id", ""}, {"visible", true},
                    {"extra_material_refs", nlohmann::json::array()}
                };
                write_caption_into(seg, seg_id, oi);
                tracks_json.at(target_text_ti)["segments"].push_back(std::move(seg));
                EmittedTextSeg ets;
                ets.track_index = target_text_ti;
                ets.seg_index = tracks_json.at(target_text_ti)["segments"].size() - 1;
                ets.override_index = oi;
                ets.expected_index = ov.text.empty() ? -1 : static_cast<int>(expected_captions.size()) - 1;
                ets.segment_id = seg_id;
                ets.orig_refs = nlohmann::json::array();
                emitted_texts.push_back(std::move(ets));
            }
        }

        for (const char* bkt : {"transitions", "common_mask", "audio_fades", "video_effects", "effects", "material_animations"}) {
            if (!document["materials"].contains(bkt) || !document["materials"].at(bkt).is_array()) {
                document["materials"][bkt] = nlohmann::json::array();
            }
        }

        std::map<std::string, int> adv_counts = {
            {"keyframeTracks", 0}, {"keyframePoints", 0}, {"keyframeGroupsRemoved", 0}, {"keyframeGroupsRebuilt", 0},
            {"keyframeUnsupportedPreserved", 0}, {"transitions", 0}, {"transitionsRemoved", 0}, {"transitionsRebuilt", 0},
            {"transitionsSkipped", 0}, {"masks", 0}, {"masksRemoved", 0}, {"masksRebuilt", 0}, {"masksCenterApproximated", 0},
            {"masksSkipped", 0}, {"audioFades", 0}, {"audioFadesRebuilt", 0}, {"audioFadesRemoved", 0}, {"audioFadesMerged", 0},
            {"audioFadesStaleRemoved", 0}, {"audioFadesPreservedRaw", 0}, {"audioFadesClamped", 0},
            {"speedCurvesPreserved", 0}, {"speedRampsDegraded", 0}, {"transitionsStaleRemoved", 0},
            {"effects", 0}, {"filters", 0}, {"effectFxAttachments", 0}, {"filterFxAttachments", 0},
            {"effectsRemoved", 0}, {"filtersRemoved", 0}, {"effectsSkipped", 0}, {"filtersSkipped", 0},
            {"textAnimations", 0}, {"textMotionCues", 0}, {"textAnimationRefsRemoved", 0}
        };
        std::map<std::string, int> orig_kf_cnt_by_seg, orig_mask_cnt_by_seg, orig_fade_cnt_by_seg;
        std::map<std::string, int> removed_old_trans_by_seg, stale_fade_removed_by_seg, stale_trans_removed_by_seg;
        std::set<std::string> written_trans_out_segs;
        std::set<std::string> synced_fade_mat_ids;
        std::set<std::string> global_used_mask_mat_ids;
        std::set<std::string> global_used_fade_mat_ids;
        std::set<std::string> global_used_trans_mat_ids;

        auto seg_at = [&](const EmittedMediaSeg& rec) -> nlohmann::json& {
            return tracks_json.at(rec.track_index).at("segments").at(rec.seg_index);
        };

        // 1. Public keyframes + Bezier inverse handles.
        const std::vector<std::pair<std::string, std::string>> kf_props = {
            {"scale_x", "KFTypeScaleX"}, {"scale_y", "KFTypeScaleY"}, {"opacity", "KFTypeAlpha"}
        };
        for (const auto& rec : emitted_media) {
            nlohmann::json& seg = seg_at(rec);
            const Clip& c = project.clips[rec.clip_index];
            const nlohmann::json orig_groups = (seg.contains("common_keyframes") && seg.at("common_keyframes").is_array())
                ? seg.at("common_keyframes") : nlohmann::json::array();
            int orig_kf_supported_here = 0;
            for (const auto& g : orig_groups) {
                if (g.is_object()) {
                    const std::string p = string_field(g, "property_type");
                    if (p == "KFTypeScaleX" || p == "KFTypeScaleY" || p == "KFTypeAlpha") ++orig_kf_supported_here;
                }
            }
            orig_kf_cnt_by_seg[rec.segment_id] = orig_kf_supported_here;
            nlohmann::json out_groups = nlohmann::json::array();
            std::map<std::string, std::vector<KeyframePoint>> exp_kf;
            for (const auto& g : orig_groups) {
                const std::string pt = g.is_object() ? string_field(g, "property_type") : std::string();
                if (pt == "KFTypeScaleX" || pt == "KFTypeScaleY" || pt == "KFTypeAlpha") {
                    continue;
                }
                out_groups.push_back(g);
                if (g.is_object() && !pt.empty()) {
                    ++adv_counts["keyframeUnsupportedPreserved"];
                    capcut::append_warning(warnings, "unverified_keyframe_property",
                        "Unverified keyframe property group preserved verbatim on segment; not overwritten: " + pt,
                        rec.segment_id, "common_keyframes", pt);
                }
            }
            size_t linear_fallbacks = 0;
            for (const auto& pr : kf_props) {
                if (!c.keyframes.has_value()) continue;
                auto it = c.keyframes->find(pr.first);
                if (it == c.keyframes->end() || it->second.empty()) continue;
                auto built = build_keyframe_group_json(pr.first, pr.second, it->second, orig_groups,
                                                       rec.segment_id, warnings, linear_fallbacks,
                                                       intentional_degradations);
                if (built.valid) {
                    out_groups.push_back(std::move(built.group));
                    exp_kf[pr.first] = std::move(built.expected);
                }
            }
            if (c.keyframes.has_value()) {
                for (const auto& kv : *c.keyframes) {
                    if (kv.first == "scale_x" || kv.first == "scale_y" || kv.first == "opacity") continue;
                    if (kv.second.empty()) continue;
                    const std::string msg = kv.first == "volume"
                        ? "volume keyframes were not exported: linear gain values are never converted into dB KFTypeVolume."
                        : "Clip keyframe property is outside verified CapCut export mapping and was not written: " + kv.first;
                    capcut::append_warning(warnings, "unverified_keyframe_property", msg,
                                           rec.segment_id, "common_keyframes", kv.first, "warning", false);
                    mark_advanced_degradation("unverified_keyframe_property", "common_keyframes", rec.segment_id,
                        "Model keyframe property skipped on export (not lossless for model property): " + kv.first);
                }
            }
            if (exp_kf.count("opacity") == 0) {
                const double a = std::clamp(number_field(object_field_or_empty(seg, "clip"), "alpha", 1.0), 0.0, 1.0);
                KeyframePoint kp; kp.time = 0.0; kp.value = a; kp.easing = "linear";
                exp_kf["opacity"] = {kp};
            }
            seg["common_keyframes"] = std::move(out_groups);
            expected_clips[rec.expected_index].expected_keyframes = std::move(exp_kf);
        }

        // 2. Speed curve boundary: unmodified source curve without ramp stays verbatim; ramp degrades to constant.
        for (const auto& rec : emitted_media) {
            nlohmann::json& seg = seg_at(rec);
            const Clip& c = project.clips[rec.clip_index];
            ExpectedClipCheck& ec = expected_clips[rec.expected_index];
            std::vector<std::string> speed_ref_ids;
            for (const auto& r : array_field_or_empty(seg, "extra_material_refs")) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty()) continue;
                if (find_material_index("speeds", rid).has_value() &&
                    std::find(speed_ref_ids.begin(), speed_ref_ids.end(), rid) == speed_ref_ids.end()) {
                    speed_ref_ids.push_back(rid);
                }
            }
            if (c.ramp.has_value()) {
                ++adv_counts["speedRampsDegraded"];
                mark_advanced_degradation("unverified_speed_curve_export", "curve_speed", rec.segment_id,
                    "clip.ramp degraded to constant speed material (mode=0, curve_speed cleared).");
                capcut::append_warning(warnings, "unverified_speed_curve_export",
                    "clip.ramp cannot be encoded to CapCut curve_speed points with verified x-domain; degraded to constant speed (mode=0, curve_speed cleared) instead of reusing old curve. Source DirectCut project ramp is retained.",
                    rec.segment_id, "curve_speed", speed_ref_ids.empty() ? std::string() : speed_ref_ids.front(), "warning", false);
                const double const_spd = normalized_speed(c.speed);
                nlohmann::json nm = nlohmann::json::object();
                if (!speed_ref_ids.empty()) {
                    auto smi = find_material_index("speeds", speed_ref_ids[0]);
                    if (smi.has_value()) nm = document["materials"]["speeds"].at(*smi);
                }
                const std::string new_id = unique_material_id("speeds", "");
                nm["id"] = new_id;
                if (!nm.contains("type") || !nm.at("type").is_string()) nm["type"] = "speed";
                nm["mode"] = 0;
                nm["speed"] = const_spd;
                nm["curve_speed"] = nullptr;
                document["materials"]["speeds"].push_back(nm);
                const std::set<std::string> old_speed_set(speed_ref_ids.begin(), speed_ref_ids.end());
                replace_ref_group(seg, old_speed_set, {new_id});
                seg["speed"] = const_spd;
                ec.check_speed_material = true;
                ec.expect_constant_speed_mat = true;
                ec.expect_speed_curve_preserved = false;
                ec.expected_speed_mat_value = const_spd;
            } else {
                bool found_curve = false;
                double first_mode = 0.0;
                nlohmann::json first_curve_val;
                for (const auto& rid : speed_ref_ids) {
                    auto mi = find_material_index("speeds", rid);
                    if (!mi.has_value()) continue;
                    const auto& m = document["materials"]["speeds"].at(*mi);
                    const double mode = number_field(m, "mode", 0.0);
                    const bool has_curve = non_empty_curve_value(m.value("curve_speed", nlohmann::json()));
                    if (std::abs(mode) > 1e-9 || has_curve) {
                        capcut::append_warning(warnings, "unverified_speed_curve",
                            "Source speed curve material preserved verbatim on export without clip.ramp; x-domain semantics unverified and constant segment.speed kept.",
                            rec.segment_id, "curve_speed", rid);
                        ++adv_counts["speedCurvesPreserved"];
                        if (!found_curve) { found_curve = true; first_mode = mode; first_curve_val = m.value("curve_speed", nlohmann::json()); }
                    }
                }
                if (found_curve) {
                    ec.check_speed_material = true;
                    ec.expect_speed_curve_preserved = true;
                    ec.expect_constant_speed_mat = false;
                    ec.preserved_curve_mode = first_mode;
                    ec.preserved_curve_value = first_curve_val;
                } else if (!speed_ref_ids.empty()) {
                    ec.check_speed_material = true;
                    ec.expect_speed_curve_preserved = false;
                    ec.expect_constant_speed_mat = true;
                    ec.expected_speed_mat_value = normalized_speed(c.speed);
                }
            }
        }

        // 3. Audio fades: one verified fade_type=0 material per non-zero fade segment placed before all raw fade refs.
        auto write_fade_block = [&](nlohmann::json& seg, const std::set<std::string>& skip_ids,
                                    const std::string& synced_id, const std::vector<std::string>& raw_ids) {
            const nlohmann::json cur = array_field_or_empty(seg, "extra_material_refs");
            nlohmann::json out = nlohmann::json::array();
            bool placed = false;
            auto emit_block = [&]() {
                if (placed) return;
                if (!synced_id.empty()) out.push_back(synced_id);
                for (const auto& rid : raw_ids) out.push_back(rid);
                placed = true;
            };
            for (const auto& entry : cur) {
                if (entry.is_string() && skip_ids.count(entry.get<std::string>())) {
                    emit_block();
                    continue;
                }
                out.push_back(entry);
            }
            emit_block();
            seg["extra_material_refs"] = std::move(out);
        };

        for (const auto& rec : emitted_media) {
            nlohmann::json& seg = seg_at(rec);
            const Clip& c = project.clips[rec.clip_index];
            ExpectedClipCheck& ec = expected_clips[rec.expected_index];
            std::vector<std::string> managed_ids;
            std::vector<std::string> raw_ids;
            std::set<std::string> seen_refs;
            for (const auto& r : rec.orig_refs) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !seen_refs.insert(rid).second) continue;
                const nlohmann::json* fm = find_material_json(src_materials_snapshot, "audio_fades", rid);
                if (!fm) continue;
                if (is_fade_valid_type0(fm, rec.orig_duration_sec)) {
                    managed_ids.push_back(rid);
                } else {
                    raw_ids.push_back(rid);
                    ++adv_counts["audioFadesPreservedRaw"];
                }
            }
            orig_fade_cnt_by_seg[rec.segment_id] = static_cast<int>(managed_ids.size());
            std::set<std::string> skip_set(managed_ids.begin(), managed_ids.end());
            skip_set.insert(raw_ids.begin(), raw_ids.end());

            const int64_t cur_dur_us = std::max<int64_t>(1, static_cast<int64_t>(std::llround(
                number_field(object_field_or_empty(seg, "target_timerange"), "duration", 1.0))));
            const double cur_dur_sec = static_cast<double>(cur_dur_us) / 1000000.0;
            const double raw_in = c.fade_in, raw_out = c.fade_out;
            const double fi_s = std::isfinite(raw_in) ? std::min(std::max(0.0, raw_in), cur_dur_sec) : 0.0;
            const double fo_s = std::isfinite(raw_out) ? std::min(std::max(0.0, raw_out), std::max(0.0, cur_dur_sec - fi_s)) : 0.0;
            const int64_t fi_us = seconds_to_microseconds(fi_s);
            const int64_t fo_us = std::min<int64_t>(seconds_to_microseconds(fo_s), std::max<int64_t>(0, cur_dur_us - fi_us));
            const bool clamped = !std::isfinite(raw_in) || !std::isfinite(raw_out) ||
                std::abs(fi_s - raw_in) > 1e-9 || std::abs(fo_s - raw_out) > 1e-9;
            if (clamped) {
                ++adv_counts["audioFadesClamped"];
                mark_advanced_degradation("audio_fade_clamped_export", "audio_fades", rec.segment_id,
                    "Audio fade clamped to fit segment duration before export.");
                capcut::append_warning(warnings, "audio_fade_clamped_export",
                    "Audio fade was clamped to finite non-negative durations within segment length before export.",
                    rec.segment_id, "audio_fades", "", "warning", false);
            }

            if (fi_us == 0 && fo_us == 0) {
                std::vector<std::string> kept_raw;
                int stale_removed = 0;
                for (const auto& rid : raw_ids) {
                    const nlohmann::json* rm = find_material_json(document["materials"], "audio_fades", rid);
                    const bool now_valid = is_fade_valid_type0(rm, cur_dur_sec);
                    const bool non_zero_dur = rm && (number_field(*rm, "fade_in_duration", 0.0) > 0.0 ||
                        number_field(*rm, "fade_out_duration", 0.0) > 0.0);
                    if (now_valid && non_zero_dur) {
                        ++stale_removed;
                        ++adv_counts["audioFadesStaleRemoved"];
                        mark_advanced_degradation("stale_audio_fade_ref_cleared", "audio_fades", rec.segment_id,
                            "Removed raw fade ref that became valid at new segment duration but is absent in current model (fade=0): " + rid);
                        capcut::append_warning(warnings, "stale_audio_fade_ref_cleared",
                            "Raw audio_fades ref would become valid at exported segment duration and reimport an unwanted fade; ref removed while material kept.",
                            rec.segment_id, "audio_fades", rid, "warning", true);
                    } else {
                        kept_raw.push_back(rid);
                    }
                }
                stale_fade_removed_by_seg[rec.segment_id] = stale_removed;
                write_fade_block(seg, skip_set, "", kept_raw);
                ec.expected_fade_in = 0.0;
                ec.expected_fade_out = 0.0;
                ec.expected_fade_ref = false;
            } else {
                std::string fade_mat_id;
                nlohmann::json mat;
                auto existing_idx = managed_ids.empty() ? std::optional<size_t>() : find_material_index("audio_fades", managed_ids[0]);
                if (!managed_ids.empty() && existing_idx.has_value() &&
                    orig_ref_occurrences[managed_ids[0]] <= 1 && !global_used_fade_mat_ids.count(managed_ids[0])) {
                    mat = document["materials"]["audio_fades"].at(*existing_idx);
                    fade_mat_id = managed_ids[0];
                } else {
                    if (existing_idx.has_value()) mat = document["materials"]["audio_fades"].at(*existing_idx);
                    else mat = {{"type", "audio_fade"}};
                    fade_mat_id = unique_material_id("audio_fades", "");
                    mat["id"] = fade_mat_id;
                    document["materials"]["audio_fades"].push_back(mat);
                }
                auto fi = find_material_index("audio_fades", fade_mat_id);
                nlohmann::json& target_mat = document["materials"]["audio_fades"].at(*fi);
                if (!target_mat.contains("type") || !target_mat.at("type").is_string()) target_mat["type"] = "audio_fade";
                target_mat["fade_in_duration"] = fi_us;
                target_mat["fade_out_duration"] = fo_us;
                target_mat["fade_type"] = 0;
                global_used_fade_mat_ids.insert(fade_mat_id);
                synced_fade_mat_ids.insert(fade_mat_id);
                adv_counts["audioFadesMerged"] += std::max(0, static_cast<int>(managed_ids.size()) - 1);
                write_fade_block(seg, skip_set, fade_mat_id, raw_ids);
                for (const auto& rid : raw_ids) {
                    const nlohmann::json* rm = find_material_json(document["materials"], "audio_fades", rid);
                    if (is_fade_valid_type0(rm, cur_dur_sec)) {
                        capcut::append_warning(warnings, "raw_audio_fade_shadowed_on_export",
                            "Preserved raw audio_fades ref would also be valid at current duration; synced model fade ref was placed first so model value wins.",
                            rec.segment_id, "audio_fades", rid);
                        break;
                    }
                }
                ec.expected_fade_in = capcut::microseconds_to_seconds(static_cast<double>(fi_us));
                ec.expected_fade_out = capcut::microseconds_to_seconds(static_cast<double>(fo_us));
                ec.expected_fade_ref = true;
            }
        }

        // 4. Circle masks in common_mask; non-circle and other buckets preserved verbatim.
        for (const auto& rec : emitted_media) {
            nlohmann::json& seg = seg_at(rec);
            const Clip& c = project.clips[rec.clip_index];
            std::vector<std::string> orig_mapped_ids;
            std::set<std::string> orig_mapped_set;
            std::set<std::string> seen_refs;
            for (const auto& r : rec.orig_refs) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !seen_refs.insert(rid).second) continue;
                if (is_circle_common_mask(find_material_json(src_materials_snapshot, "common_mask", rid))) {
                    orig_mapped_ids.push_back(rid);
                    orig_mapped_set.insert(rid);
                }
            }

            orig_mask_cnt_by_seg[rec.segment_id] = static_cast<int>(orig_mapped_ids.size());
            std::set<std::string> used_local_orig;
            std::vector<ExpectedMaskCheck> exp_list;
            std::vector<std::string> new_ref_ids;
            const std::vector<ClipMaskItem> cur_items = c.masks.value_or(std::vector<ClipMaskItem>{});
            for (const auto& item : cur_items) {
                if (item.shape != MaskShape::Circle) {
                    mark_advanced_degradation("unsupported_mask", "common_mask", rec.segment_id,
                        "Non-circle model mask skipped on export (not represented).");
                    capcut::append_warning(warnings, "unsupported_mask",
                        "Only Circle masks are synced to common_mask on export; non-circle model mask skipped and raw source masks preserved.",
                        rec.segment_id, "common_mask", item.id);
                    ++adv_counts["masksSkipped"];
                    continue;
                }
                if (!std::isfinite(item.width) || item.width <= 0.0 || !std::isfinite(item.height) || item.height <= 0.0) {
                    mark_advanced_degradation("unsupported_mask", "common_mask", rec.segment_id,
                        "Invalid circle mask geometry rejected on export.");
                    capcut::append_warning(warnings, "unsupported_mask",
                        "Circle mask width/height must be finite positive numbers; invalid model mask rejected with warning.",
                        rec.segment_id, "common_mask", item.id);
                    ++adv_counts["masksSkipped"];
                    continue;
                }

                const bool reuse_src = !item.id.empty() && orig_mapped_set.count(item.id) > 0 && !used_local_orig.count(item.id);
                if (reuse_src) {
                    auto mi = find_material_index("common_mask", item.id);
                    if (mi.has_value()) {
                        std::string mat_id_use;
                        nlohmann::json mat;
                        bool approx = false;
                        if (orig_ref_occurrences[item.id] <= 1 && !global_used_mask_mat_ids.count(item.id)) {
                            mat_id_use = item.id;
                            mat = document["materials"]["common_mask"].at(*mi);
                            approx = write_circle_mask_config(mat, item);
                            document["materials"]["common_mask"].at(*mi) = mat;
                        } else {
                            mat = document["materials"]["common_mask"].at(*mi);
                            mat_id_use = unique_material_id("common_mask", "");
                            mat["id"] = mat_id_use;
                            approx = write_circle_mask_config(mat, item);
                            document["materials"]["common_mask"].push_back(mat);
                        }
                        global_used_mask_mat_ids.insert(mat_id_use);
                        used_local_orig.insert(item.id);
                        if (approx) {
                            ++adv_counts["masksCenterApproximated"];
                            mark_advanced_degradation("unverified_mask_center_export", "common_mask", rec.segment_id,
                                "Mask center approximated as normalized offset (x-0.5, y-0.5); reimport center is (0.5, 0.5), not exact.");
                            capcut::append_warning(warnings, "unverified_mask_center_export",
                                "DirectCut mask center is not (0.5,0.5); source centerX/centerY unit is unverified. Wrote explicit normalized-offset approximation (x-0.5, y-0.5), which is approximate and not exact.",
                                rec.segment_id, "common_mask", mat_id_use, "warning", false);
                        }
                        exp_list.push_back(expected_mask_from_config(mat, mat_id_use, item.enabled));
                        new_ref_ids.push_back(mat_id_use);
                        continue;
                    }
                }

                // New Circle mask: only verified cc resource_id is created; lv is never guessed.
                if (variant != "cc") {
                    mark_advanced_degradation("unverified_mask_export", "common_mask", rec.segment_id,
                        "New Circle mask skipped on non-cc variant (model mask not exported).");
                    capcut::append_warning(warnings, "unverified_mask_export",
                        "New Circle mask creation requires verified cc resource_id/path; non-cc variant does not guess and skips new mask ref.",
                        rec.segment_id, "common_mask", item.id, "warning", false);
                    ++adv_counts["masksSkipped"];
                    continue;
                }
                nlohmann::json mat;
                for (const auto& cand : array_field_or_empty(src_materials_snapshot, "common_mask")) {
                    if (is_circle_common_mask(&cand)) { mat = cand; break; }
                }
                if (!mat.is_object() || mat.empty()) {
                    mat = {{"type", "mask"}, {"name", "Circle"}, {"platform", "all"}, {"category", "video"}};
                }
                const std::string mat_id_use = unique_material_id("common_mask", "");
                mat["id"] = mat_id_use;
                mat["type"] = "mask";
                mat["name"] = "Circle";
                mat["resource_type"] = "circle";
                mat["resource_id"] = kCcCircleMaskResId;
                if (!mat.contains("constant_material_id")) mat["constant_material_id"] = generate_uuid();
                if (!mat.contains("platform") || !mat.at("platform").is_string()) mat["platform"] = "all";
                if (!mat.contains("path")) mat["path"] = "";
                const bool approx = write_circle_mask_config(mat, item);
                if (string_field(mat, "path").empty()) {
                    capcut::append_warning(warnings, "mask_resource_path_missing",
                        "New common_mask Circle material has no verified resource cache path; path left empty instead of fabricating one.",
                        rec.segment_id, "common_mask", mat_id_use, "warning", false);
                }
                if (approx) {
                    ++adv_counts["masksCenterApproximated"];
                    mark_advanced_degradation("unverified_mask_center_export", "common_mask", rec.segment_id,
                        "Mask center approximated as normalized offset (x-0.5, y-0.5); reimport center is (0.5, 0.5), not exact.");
                    capcut::append_warning(warnings, "unverified_mask_center_export",
                        "DirectCut mask center is not (0.5,0.5); source centerX/centerY unit is unverified. Wrote explicit normalized-offset approximation (x-0.5, y-0.5), which is approximate and not exact.",
                        rec.segment_id, "common_mask", mat_id_use, "warning", false);
                }
                document["materials"]["common_mask"].push_back(mat);
                global_used_mask_mat_ids.insert(mat_id_use);
                exp_list.push_back(expected_mask_from_config(mat, mat_id_use, item.enabled));
                new_ref_ids.push_back(mat_id_use);
            }

            if (!exp_list.empty()) {
                bool mixed_enable = false;
                for (const auto& e : exp_list) if (e.enabled != exp_list.front().enabled) mixed_enable = true;
                const bool seg_enabled = exp_list.front().enabled;
                if (mixed_enable) {
                    mark_advanced_degradation("mask_enable_per_segment_shared", "common_mask", rec.segment_id,
                        "Multiple masks with differing enabled states merged into segment enable_video_mask.");
                    capcut::append_warning(warnings, "mask_enable_per_segment_shared",
                        "Segment enable_video_mask is shared by all masks on the segment; first mask enabled value was written for all.",
                        rec.segment_id, "common_mask");
                }
                for (auto& e : exp_list) e.enabled = seg_enabled;
                seg["enable_video_mask"] = seg_enabled;
            }
            replace_ref_group(seg, orig_mapped_set, new_ref_ids);
            expected_clips[rec.expected_index].expected_masks = std::move(exp_list);
        }

        // 5. Verified cc Dissolve transitions: ref lives on contiguous previous segment on the same source track.
        std::map<size_t, std::string> removed_orig_mat_by_rec;
        for (size_t ri = 0; ri < emitted_media.size(); ++ri) {
            const auto& rec = emitted_media[ri];
            auto mit = orig_mapped_trans_mat_by_out_ptr.find(rec.source_ptr);
            if (rec.source_ptr.empty() || mit == orig_mapped_trans_mat_by_out_ptr.end()) continue;
            nlohmann::json& seg = seg_at(rec);
            int removed_here = 0;
            for (const auto& r : array_field_or_empty(seg, "extra_material_refs")) {
                if (r.is_string() && r.get<std::string>() == mit->second) ++removed_here;
            }
            removed_old_trans_by_seg[rec.segment_id] = removed_here;
            replace_ref_group(seg, {mit->second}, {});
            removed_orig_mat_by_rec[ri] = mit->second;
        }

        capcut_fast::KeyedSeamIndex prev_seam_idx;
        for (size_t pi = 0; pi < emitted_media.size(); ++pi) {
            const auto& cand_rec = emitted_media[pi];
            const nlohmann::json& cs = seg_at(cand_rec);
            if (!bool_field(cs, "visible", true)) continue;
            const bool t_aud = to_lower_ascii(string_field(tracks_json.at(cand_rec.track_index), "type")) == "audio";
            if (!find_material_json(document["materials"], t_aud ? "audios" : "videos", string_field(cs, "material_id"))) continue;
            const nlohmann::json ctr = object_field_or_empty(cs, "target_timerange");
            const double c_start_sec = capcut::microseconds_to_seconds(number_field(ctr, "start", 0.0));
            const double c_dur_sec = capcut::microseconds_to_seconds(number_field(ctr, "duration", 0.0));
            if (c_dur_sec <= 0.0) continue;
            prev_seam_idx.add(std::to_string(cand_rec.track_index), c_start_sec + c_dur_sec, c_start_sec, pi);
        }
        prev_seam_idx.finalize();

        std::map<size_t, size_t> attached_prev_to_target;
        for (size_t ri = 0; ri < emitted_media.size(); ++ri) {
            const auto& rec = emitted_media[ri];
            const Clip& c = project.clips[rec.clip_index];
            if (!c.transition_in.has_value()) continue;
            const Transition& ti = *c.transition_in;
            ExpectedClipCheck& ec = expected_clips[rec.expected_index];

            if (variant != "cc") {
                mark_advanced_degradation("unverified_transition_export", "transitions", rec.segment_id,
                    "Model transition_in skipped on non-cc variant.");
                capcut::append_warning(warnings, "unverified_transition_export",
                    "Transition export is only verified for cc Dissolve; non-cc variant transition_in was not mapped.",
                    rec.segment_id, "transitions", "", "warning", false);
                ++adv_counts["transitionsSkipped"];
                continue;
            }
            if (ti.kind != TransitionKind::Dissolve) {
                mark_advanced_degradation("unsupported_transition", "transitions", rec.segment_id,
                    "Non-Dissolve transition_in kind skipped (not exported).");
                capcut::append_warning(warnings, "unsupported_transition",
                    "transition_in kind is not verified Dissolve; old mapped transition ref removed and kind not guessed.",
                    rec.segment_id, "transitions");
                ++adv_counts["transitionsSkipped"];
                continue;
            }
            const int64_t dur_us = (std::isfinite(ti.duration) && ti.duration > 0.0) ? seconds_to_microseconds(ti.duration) : 0;
            if (dur_us <= 0) {
                mark_advanced_degradation("unsupported_transition", "transitions", rec.segment_id,
                    "Invalid transition_in duration skipped.");
                capcut::append_warning(warnings, "unsupported_transition",
                    "Dissolve transition_in duration must be finite and positive; skipped without guessing.",
                    rec.segment_id, "transitions");
                ++adv_counts["transitionsSkipped"];
                continue;
            }

            const nlohmann::json cur_tr = object_field_or_empty(seg_at(rec), "target_timerange");
            const double cur_start_sec = capcut::microseconds_to_seconds(number_field(cur_tr, "start", 0.0));
            const size_t best_ri = prev_seam_idx.find_best(std::to_string(rec.track_index), cur_start_sec, ri, emitted_media.size());
            if (best_ri == emitted_media.size()) {
                mark_advanced_degradation("unsupported_transition", "transitions", rec.segment_id,
                    "No contiguous adjacent previous clip on same source track; transition skipped.");
                capcut::append_warning(warnings, "unsupported_transition",
                    "Dissolve transition_in has no adjacent previous clip on the same source track; gap/cross-track transition not guessed.",
                    rec.segment_id, "transitions");
                ++adv_counts["transitionsSkipped"];
                continue;
            }
            if (attached_prev_to_target.count(best_ri) && attached_prev_to_target[best_ri] != ri) {
                mark_advanced_degradation("unsupported_transition", "transitions", rec.segment_id,
                    "Competing transition on same outgoing segment skipped.");
                capcut::append_warning(warnings, "unsupported_transition",
                    "Multiple transitions would compete for the same outgoing segment; second one skipped instead of guessing.",
                    rec.segment_id, "transitions");
                ++adv_counts["transitionsSkipped"];
                continue;
            }

            nlohmann::json& prev_seg = seg_at(emitted_media[best_ri]);
            std::vector<std::string> existing_dissolve_refs;
            std::set<std::string> seen_prev_refs;
            for (const auto& r : array_field_or_empty(prev_seg, "extra_material_refs")) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !seen_prev_refs.insert(rid).second) continue;
                const nlohmann::json* m = find_material_json(document["materials"], "transitions", rid);
                if (m && is_cc_dissolve_identity(*m)) existing_dissolve_refs.push_back(rid);
            }
            std::set<std::string> existing_set(existing_dissolve_refs.begin(), existing_dissolve_refs.end());

            std::string reuse_cand;
            if (!existing_dissolve_refs.empty()) reuse_cand = existing_dissolve_refs.front();
            else if (removed_orig_mat_by_rec.count(best_ri)) reuse_cand = removed_orig_mat_by_rec[best_ri];

            std::string mat_id_use;
            if (!reuse_cand.empty() && orig_ref_occurrences[reuse_cand] <= 1 && !global_used_trans_mat_ids.count(reuse_cand)) {
                auto mi = find_material_index("transitions", reuse_cand);
                if (mi.has_value()) {
                    mat_id_use = reuse_cand;
                    nlohmann::json mat = document["materials"]["transitions"].at(*mi);
                    mat["duration"] = dur_us;
                    document["materials"]["transitions"].at(*mi) = std::move(mat);
                }
            }
            if (mat_id_use.empty()) {
                nlohmann::json mat = nlohmann::json::object();
                if (!reuse_cand.empty()) {
                    auto mi = find_material_index("transitions", reuse_cand);
                    if (mi.has_value()) mat = document["materials"]["transitions"].at(*mi);
                }
                if (!mat.is_object() || mat.empty()) {
                    for (const auto& cand : array_field_or_empty(document["materials"], "transitions")) {
                        if (is_cc_dissolve_identity(cand)) { mat = cand; break; }
                    }
                }
                if (!mat.is_object() || mat.empty()) {
                    mat = {{"type", "transition"}, {"name", "Dissolve"}, {"platform", "all"},
                           {"is_overlap", false}, {"source_platform", 1}};
                }
                mat_id_use = unique_material_id("transitions", "");
                mat["id"] = mat_id_use;
                mat["type"] = "transition";
                mat["name"] = "Dissolve";
                mat["effect_id"] = kCcDissolveResId;
                mat["resource_id"] = kCcDissolveResId;
                if (!mat.contains("third_resource_id")) mat["third_resource_id"] = kCcDissolveResId;
                if (!mat.contains("platform") || !mat.at("platform").is_string()) mat["platform"] = "all";
                if (!mat.contains("path")) mat["path"] = "";
                mat["duration"] = dur_us;
                document["materials"]["transitions"].push_back(mat);
            }

            const nlohmann::json* written_tm = find_material_json(document["materials"], "transitions", mat_id_use);
            if (written_tm && string_field(*written_tm, "path").empty()) {
                capcut::append_warning(warnings, "transition_resource_path_missing",
                    "Dissolve transition material has no resource cache path; path left empty instead of fabricated.",
                    emitted_media[best_ri].segment_id, "transitions", mat_id_use);
            }
            replace_ref_group(prev_seg, existing_set, {mat_id_use});
            global_used_trans_mat_ids.insert(mat_id_use);
            attached_prev_to_target[best_ri] = ri;
            ec.model_transition_in_duration = capcut::microseconds_to_seconds(static_cast<double>(dur_us));
            written_trans_out_segs.insert(emitted_media[best_ri].segment_id);
        }

        // Model-driven expectation: raw refs must not activate transitions the current model does not have.
        std::map<std::string, size_t> em_idx_by_seg_id;
        for (size_t k = 0; k < emitted_media.size(); ++k) em_idx_by_seg_id[emitted_media[k].segment_id] = k;
        std::set<std::string> stale_clean_guard;
        for (int iter = 0; iter < 64; ++iter) {
            const ReimportSimulation sim_now = simulate_reimport_structure(document);
            size_t bad_idx = emitted_media.size();
            for (size_t k = 0; k < emitted_media.size(); ++k) {
                const auto& ec = expected_clips[emitted_media[k].expected_index];
                auto sit = sim_now.transition_dur_by_seg.find(emitted_media[k].segment_id);
                const bool sim_has = sit != sim_now.transition_dur_by_seg.end();
                const bool exp_has = ec.model_transition_in_duration.has_value();
                if (sim_has != exp_has || (sim_has && std::abs(sit->second - *ec.model_transition_in_duration) > 1e-4)) {
                    bad_idx = k;
                    break;
                }
            }
            if (bad_idx == emitted_media.size()) break;
            const std::string target_sid = emitted_media[bad_idx].segment_id;
            auto src_it = sim_now.transition_source_by_target_seg.find(target_sid);
            if (src_it == sim_now.transition_source_by_target_seg.end()) break;
            const std::string out_sid = src_it->second.first;
            const std::string ref_mat = src_it->second.second;
            auto em_it = em_idx_by_seg_id.find(out_sid);
            if (em_it == em_idx_by_seg_id.end()) break;
            const std::string guard_key = out_sid + "" + ref_mat + "" + target_sid;
            if (stale_clean_guard.count(guard_key)) break;
            stale_clean_guard.insert(guard_key);
            replace_ref_group(seg_at(emitted_media[em_it->second]), {ref_mat}, {});
            ++stale_trans_removed_by_seg[out_sid];
            mark_advanced_degradation("stale_transition_ref_cleared", "transitions", target_sid,
                "Removed stale raw Dissolve ref on outgoing segment " + out_sid + " that activated on reimport without matching model transition_in.");
            capcut::append_warning(warnings, "stale_transition_ref_cleared",
                "Removed raw Dissolve transition ref that would map to a model-absent or mismatched transition_in after seam/timing changes.",
                target_sid, "transitions", ref_mat);
        }

        // 6. Registered effect/filter current-state sync (exact registry IDs + fx.id="capcut-<materialId>").
        std::set<std::string> written_effect_seg_ids, written_filter_seg_ids;
        std::map<std::string, size_t> em_idx_by_source_ptr;
        std::map<size_t, size_t> em_idx_by_clip_index;
        for (size_t k = 0; k < emitted_media.size(); ++k) {
            if (!emitted_media[k].source_ptr.empty()) em_idx_by_source_ptr[emitted_media[k].source_ptr] = k;
            em_idx_by_clip_index[emitted_media[k].clip_index] = k;
        }
        std::vector<size_t> visual_em_indices;
        for (size_t k = 0; k < emitted_media.size(); ++k) {
            const auto kind = project.clips[emitted_media[k].clip_index].kind;
            if (kind != ClipKind::Video && kind != ClipKind::Image) continue;
            const nlohmann::json& s = tracks_json.at(emitted_media[k].track_index).at("segments").at(emitted_media[k].seg_index);
            if (!bool_field(s, "visible", true)) continue;
            if (number_field(object_field_or_empty(s, "target_timerange"), "duration", 0.0) <= 0.0) continue;
            visual_em_indices.push_back(k);
        }
        auto em_written_sec_range = [&](size_t em_k, double& st, double& en) -> bool {
            const auto& s = tracks_json.at(emitted_media[em_k].track_index).at("segments").at(emitted_media[em_k].seg_index);
            const auto& tr = object_field_or_empty(s, "target_timerange");
            double s_us = 0.0, d_us = 0.0;
            if (!has_finite_num(tr, "start", s_us) || !has_finite_num(tr, "duration", d_us) || d_us <= 0.0) return false;
            st = s_us / 1000000.0;
            en = (s_us + d_us) / 1000000.0;
            return std::isfinite(st) && std::isfinite(en);
        };

        struct OrigFxSeg {
            std::string seg_id, track_type, orig_mat_id, found_bucket, category;
            const capcut::CapCutEffectRegistryEntry* reg = nullptr;
            bool orig_mapped = false;
            std::vector<size_t> orig_target_em_indices;
        };
        struct OrigVisClip { std::string source_ptr; double start = 0.0, end = 0.0; };
        std::vector<OrigVisClip> orig_visual_clips;
        for (size_t ti = 0; ti < orig_tracks_snapshot.size(); ++ti) {
            const auto& t = orig_tracks_snapshot.at(ti);
            if (!t.is_object() || to_lower_ascii(string_field(t, "type")) != "video") continue;
            const auto& segs = array_field_or_empty(t, "segments");
            for (size_t si = 0; si < segs.size(); ++si) {
                const auto& s = segs.at(si);
                if (!s.is_object() || !bool_field(s, "visible", true)) continue;
                const auto& tr = object_field_or_empty(s, "target_timerange");
                const double dur_sec = capcut::microseconds_to_seconds(number_field(tr, "duration", 0.0));
                if (dur_sec <= 0.0 || !find_material_json(src_materials_snapshot, "videos", string_field(s, "material_id"))) continue;
                const double st = capcut::microseconds_to_seconds(number_field(tr, "start", 0.0));
                orig_visual_clips.push_back({"/tracks/" + std::to_string(ti) + "/segments/" + std::to_string(si), st, st + dur_sec});
            }
        }
        auto classify_orig_fx_seg = [&](const nlohmann::json& seg, const std::string& track_type) -> OrigFxSeg {
            OrigFxSeg info;
            info.seg_id = string_field(seg, "id");
            info.track_type = track_type;
            info.orig_mat_id = string_field(seg, "material_id");
            if (!seg.is_object() || !bool_field(seg, "visible", true)) return info;
            const bool prefer_filter = track_type == "filter";
            const char* primary_bucket = prefer_filter ? "effects" : "video_effects";
            const char* secondary_bucket = prefer_filter ? "video_effects" : "effects";
            const nlohmann::json* mat = find_material_json(src_materials_snapshot, primary_bucket, info.orig_mat_id);
            info.category = prefer_filter ? capcut::kEffectCategoryFilter : capcut::kEffectCategoryVideoEffect;
            info.found_bucket = primary_bucket;
            if (!mat) {
                mat = find_material_json(src_materials_snapshot, secondary_bucket, info.orig_mat_id);
                if (mat) {
                    info.category = prefer_filter ? capcut::kEffectCategoryVideoEffect : capcut::kEffectCategoryFilter;
                    info.found_bucket = secondary_bucket;
                }
            }
            if (!mat || !mat->is_object()) return info;
            info.reg = capcut::find_capcut_effect_registry_entry(
                source_variant, info.category, string_field(*mat, "effect_id"), string_field(*mat, "resource_id"));
            if (!info.reg || info.reg->status == "unverified") return info;

            const auto& tr = object_field_or_empty(seg, "target_timerange");
            double start_us = 0.0, dur_us = 0.0;
            bool time_ok = has_finite_num(tr, "start", start_us) && start_us >= 0.0 &&
                has_finite_num(tr, "duration", dur_us) && dur_us > 0.0;
            double eff_start = 0.0, eff_dur = 0.0;
            if (time_ok) {
                eff_start = start_us / 1000000.0;
                eff_dur = dur_us / 1000000.0;
                time_ok = std::isfinite(eff_start) && std::isfinite(eff_dur) && eff_dur > 0.0 && std::isfinite(eff_start + eff_dur);
            }
            double att = 0.0, value = 0.0;
            const double expected_att = info.category == capcut::kEffectCategoryVideoEffect ? 2.0 : 0.0;
            if (!time_ok || !has_finite_num(*mat, "apply_target_type", att) || att != expected_att ||
                !has_finite_num(*mat, "value", value)) {
                return info;
            }
            const double eff_end = eff_start + eff_dur;
            std::vector<std::string> orig_target_ptrs;
            for (const auto& vc : orig_visual_clips) {
                if (vc.start < eff_end && vc.end > eff_start) orig_target_ptrs.push_back(vc.source_ptr);
            }
            if (info.category == capcut::kEffectCategoryVideoEffect && orig_target_ptrs.empty()) return info;
            if (info.category == capcut::kEffectCategoryFilter && orig_target_ptrs.size() != 1) return info;
            info.orig_mapped = true;
            for (const auto& ptr : orig_target_ptrs) {
                auto it = em_idx_by_source_ptr.find(ptr);
                if (it != em_idx_by_source_ptr.end()) info.orig_target_em_indices.push_back(it->second);
            }
            return info;
        };

        std::set<std::string> raw_fx_preserved_mats;
        std::vector<std::vector<OrigFxSeg>> orig_fx_info_by_track(orig_tracks_snapshot.size());
        for (size_t ti = 0; ti < orig_tracks_snapshot.size(); ++ti) {
            const auto& t = orig_tracks_snapshot.at(ti);
            if (!t.is_object()) continue;
            const std::string tt = to_lower_ascii(string_field(t, "type"));
            if (tt != "effect" && tt != "filter") continue;
            const auto& segs = array_field_or_empty(t, "segments");
            orig_fx_info_by_track[ti].reserve(segs.size());
            for (size_t si = 0; si < segs.size(); ++si) {
                OrigFxSeg info = segs.at(si).is_object() ? classify_orig_fx_seg(segs.at(si), tt) : OrigFxSeg{};
                if (!info.orig_mapped && !info.orig_mat_id.empty()) raw_fx_preserved_mats.insert(info.orig_mat_id);
                orig_fx_info_by_track[ti].push_back(std::move(info));
            }
        }
        std::map<std::string, std::vector<size_t>> source_fx_tracks_by_cat;
        std::map<std::string, size_t> preferred_fx_track_for_clip_fx;
        for (size_t ti = 0; ti < orig_fx_info_by_track.size(); ++ti) {
            const std::string tt = to_lower_ascii(string_field(orig_tracks_snapshot.at(ti), "type"));
            std::set<std::string> track_cats_added;
            for (const auto& info : orig_fx_info_by_track[ti]) {
                if (!info.orig_mapped) continue;
                const std::string cat_key = tt + "\x1f" + info.category;
                if (track_cats_added.insert(cat_key).second) source_fx_tracks_by_cat[cat_key].push_back(ti);
                for (const size_t em_k : info.orig_target_em_indices) {
                    if (em_k >= emitted_media.size()) continue;
                    const size_t ci = emitted_media[em_k].clip_index;
                    preferred_fx_track_for_clip_fx.emplace(std::to_string(ci) + "\x1f" + cat_key, ti);
                }
            }
        }

        const auto find_fx_reg_by_kind = [&](const std::string& kind) -> const capcut::CapCutEffectRegistryEntry* {
            for (const auto& entry : capcut::capcut_effect_registry()) {
                if (entry.variant == variant && entry.status != "unverified" && entry.target_kind == kind &&
                    (entry.object_category == capcut::kEffectCategoryVideoEffect || entry.object_category == capcut::kEffectCategoryFilter)) {
                    return &entry;
                }
            }
            return nullptr;
        };

        std::set<std::string> global_used_fx_mat_ids;
        auto apply_fx_material_fields = [&](nlohmann::json& mat, const capcut::CapCutEffectRegistryEntry& reg,
                                           double value, const std::string& seg_id_for_warn) {
            const bool is_vfx = reg.object_category == capcut::kEffectCategoryVideoEffect;
            if (!mat.is_object()) mat = nlohmann::json::object();
            mat["effect_id"] = reg.effect_id;
            mat["resource_id"] = reg.resource_id;
            mat["value"] = value;
            mat["apply_target_type"] = is_vfx ? 2 : 0;
            if (!mat.contains("type") || !mat.at("type").is_string()) mat["type"] = is_vfx ? "video_effect" : "filter";
            if (!mat.contains("name") || !mat.at("name").is_string()) mat["name"] = reg.name;
            if (!mat.contains("platform") || !mat.at("platform").is_string()) mat["platform"] = "all";
            if (!mat.contains("path") || !mat.at("path").is_string()) mat["path"] = "";
            if (mat.at("path").get<std::string>().empty()) {
                capcut::append_warning(warnings, "effect_resource_path_missing",
                    "Effect/filter material has no resource cache path; path left empty instead of fabricating one.",
                    seg_id_for_warn, is_vfx ? "video_effects" : "effects_filter", string_field(mat, "id"), "warning", false);
            }
        };

        auto template_for_reg = [&](const capcut::CapCutEffectRegistryEntry& reg) -> nlohmann::json {
            const char* b1 = reg.object_category == capcut::kEffectCategoryVideoEffect ? "video_effects" : "effects";
            const char* b2 = reg.object_category == capcut::kEffectCategoryVideoEffect ? "effects" : "video_effects";
            for (const char* b : {b1, b2}) {
                for (const auto& cand : array_field_or_empty(src_materials_snapshot, b)) {
                    if (cand.is_object() && string_field(cand, "effect_id") == reg.effect_id &&
                        string_field(cand, "resource_id") == reg.resource_id) return cand;
                }
            }
            return nlohmann::json::object();
        };

        auto new_fx_material_from_template = [&](const capcut::CapCutEffectRegistryEntry& reg,
                                                double value, const std::string& seg_id_for_warn) -> std::string {
            const std::string bucket = reg.object_category == capcut::kEffectCategoryVideoEffect ? "video_effects" : "effects";
            nlohmann::json mat = template_for_reg(reg);
            if (mat.empty()) mat = {{"type", bucket == "video_effects" ? "video_effect" : "filter"}};
            const std::string mid = unique_material_id(bucket, "");
            mat["id"] = mid;
            apply_fx_material_fields(mat, reg, value, seg_id_for_warn);
            document["materials"][bucket].push_back(mat);
            global_used_fx_mat_ids.insert(mid);
            return mid;
        };

        auto model_clip_has_fx = [&](size_t ci, const std::string& fx_id, const std::string& kind, double* out_intensity) -> bool {
            if (!project.clips[ci].fx_stack.has_value()) return false;
            for (const auto& fx : *project.clips[ci].fx_stack) {
                if (!fx.enabled) continue;
                if (fx.id == fx_id && fx.kind == kind) {
                    if (out_intensity) *out_intensity = fx.intensity;
                    return true;
                }
            }
            return false;
        };
        auto fx_item_key = [](size_t ci, size_t fi) -> std::string {
            return std::to_string(ci) + "\x1f" + std::to_string(fi);
        };
        std::set<std::string> covered_fx, rejected_fx, scope_approx_emitted, intensity_approx_emitted;
        auto mark_fx_scope_approx = [&](const std::string& seg_id, const std::string& feature, const std::string& detail) {
            if (!scope_approx_emitted.insert(seg_id).second) return;
            mark_advanced_degradation("effect_scope_approximate", feature, seg_id, detail);
            capcut::append_warning(warnings, "effect_scope_approximate",
                "Original effect/filter target scope or expressible time range differs from current fx attachment scope; exported with approximate scope.",
                seg_id, feature, "", "warning", false);
        };
        auto mark_fx_intensity_approx = [&](const std::string& dedup_key, const std::string& feature, const std::string& detail) {
            if (!intensity_approx_emitted.insert(dedup_key).second) return;
            mark_advanced_degradation("effect_intensity_approximate", feature, dedup_key, detail);
            capcut::append_warning(warnings, "effect_intensity_approximate",
                "Model fx intensity differs from the single material value written to CapCut (clamped or representative); approximate intensity.",
                dedup_key, feature, "", "warning", false);
        };
        std::set<std::string> disabled_fx_items;
        for (size_t ci = 0; ci < project.clips.size(); ++ci) {
            if (!project.clips[ci].fx_stack.has_value()) continue;
            for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                const ClipFxItem& fx = (*project.clips[ci].fx_stack)[fi];
                if (fx.enabled) continue;
                disabled_fx_items.insert(std::to_string(ci) + "\x1f" + std::to_string(fi));
                capcut::append_warning(warnings, "disabled_fx_skipped",
                    "Disabled model fx (enabled=false) is skipped on CapCut effect/filter export and treated as not attached; source fx state preserved.",
                    project.clips[ci].id, "fx", fx.id, "warning", false);
            }
        }
        auto reject_fx_items_on_em = [&](size_t em_k, const std::string& fx_id, const std::string& kind) {
            const size_t ci = emitted_media[em_k].clip_index;
            if (!project.clips[ci].fx_stack.has_value()) return;
            for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                const auto& fx = (*project.clips[ci].fx_stack)[fi];
                if (fx.id == fx_id && fx.kind == kind) rejected_fx.insert(fx_item_key(ci, fi));
            }
        };
        auto cover_fx_items_on_em = [&](size_t em_k, const std::string& fx_id, const std::string& kind) {
            const size_t ci = emitted_media[em_k].clip_index;
            if (!project.clips[ci].fx_stack.has_value()) return;
            for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                const auto& fx = (*project.clips[ci].fx_stack)[fi];
                if (fx.id == fx_id && fx.kind == kind) covered_fx.insert(fx_item_key(ci, fi));
            }
        };

        std::map<std::string, std::string> fx_mat_group_cache;
        auto material_for_source_segment = [&](const OrigFxSeg& info, double seg_value, const std::string& seg_id_for_warn) -> std::string {
            const std::string bucket = info.category == capcut::kEffectCategoryVideoEffect ? "video_effects" : "effects";
            const std::string cache_key = bucket + "\x1f" + info.orig_mat_id + "\x1f" +
                std::to_string(static_cast<long long>(std::llround(seg_value * 1000000.0)));
            auto cit = fx_mat_group_cache.find(cache_key);
            if (cit != fx_mat_group_cache.end()) return cit->second;

            const bool reuse_orig = !info.orig_mat_id.empty() &&
                seg_material_ref_count[info.orig_mat_id] <= 1 &&
                raw_fx_preserved_mats.count(info.orig_mat_id) == 0 &&
                orig_ref_occurrences[info.orig_mat_id] == 0 &&
                global_used_fx_mat_ids.count(info.orig_mat_id) == 0 &&
                find_material_index(bucket, info.orig_mat_id).has_value();
            std::string mat_id_use;
            if (reuse_orig) {
                auto mi = find_material_index(bucket, info.orig_mat_id);
                mat_id_use = info.orig_mat_id;
                apply_fx_material_fields(document["materials"][bucket].at(*mi), *info.reg, seg_value, seg_id_for_warn);
                global_used_fx_mat_ids.insert(mat_id_use);
            } else {
                nlohmann::json mat;
                const std::string found_b = !info.found_bucket.empty() ? info.found_bucket : bucket;
                auto oi = find_material_index(found_b, info.orig_mat_id);
                if (oi.has_value()) mat = document["materials"][found_b].at(*oi);
                if (mat.empty()) mat = template_for_reg(*info.reg);
                if (mat.empty()) mat = {{"type", bucket == "video_effects" ? "video_effect" : "filter"}};
                mat_id_use = unique_material_id(bucket, "");
                mat["id"] = mat_id_use;
                apply_fx_material_fields(mat, *info.reg, seg_value, seg_id_for_warn);
                document["materials"][bucket].push_back(mat);
                global_used_fx_mat_ids.insert(mat_id_use);
            }
            fx_mat_group_cache[cache_key] = mat_id_use;
            return mat_id_use;
        };

        auto make_new_effect_track = [](const std::string& type_str) {
            return nlohmann::json{{"id", generate_uuid()}, {"type", type_str}, {"name", ""},
                                  {"flag", 0}, {"attribute", 0}, {"is_default_name", true},
                                  {"segments", nlohmann::json::array()}};
        };
        auto ensure_track_index_of_type = [&](const std::string& type_str) -> size_t {
            for (size_t ti = 0; ti < tracks_json.size(); ++ti) {
                if (tracks_json.at(ti).is_object() && to_lower_ascii(string_field(tracks_json.at(ti), "type")) == type_str) return ti;
            }
            tracks_json.push_back(make_new_effect_track(type_str));
            return tracks_json.size() - 1;
        };
        auto make_effect_segment_json = [&](const std::string& track_type, const std::string& seg_id,
                                           const std::string& mat_id, int64_t start_us, int64_t dur_us) -> nlohmann::json {
            nlohmann::json seg = nlohmann::json::object();
            for (const auto& t : orig_tracks_snapshot) {
                if (!t.is_object() || to_lower_ascii(string_field(t, "type")) != track_type) continue;
                for (const auto& s : array_field_or_empty(t, "segments")) {
                    if (s.is_object()) { seg = s; break; }
                }
                if (!seg.empty()) break;
            }
            seg["id"] = seg_id;
            seg["material_id"] = mat_id;
            seg["visible"] = true;
            nlohmann::json tr = object_field_or_empty(seg, "target_timerange");
            if (!tr.is_object()) tr = nlohmann::json::object();
            tr["start"] = start_us;
            tr["duration"] = std::max<int64_t>(1, dur_us);
            seg["target_timerange"] = tr;
            nlohmann::json sr = object_field_or_empty(seg, "source_timerange");
            if (!sr.is_object()) sr = nlohmann::json::object();
            sr["start"] = int64_t(0);
            sr["duration"] = std::max<int64_t>(1, dur_us);
            seg["source_timerange"] = sr;
            seg["common_keyframes"] = nlohmann::json::array();
            seg["keyframe_refs"] = nlohmann::json::array();
            seg["extra_material_refs"] = nlohmann::json::array();
            return seg;
        };

        std::vector<std::pair<size_t, nlohmann::json>> rebuilt_fx_tracks;
        for (size_t ti = 0; ti < tracks_json.size(); ++ti) {
            if (ti >= orig_tracks_snapshot.size()) break;
            if (!tracks_json.at(ti).is_object()) continue;
            const std::string tt = to_lower_ascii(string_field(tracks_json.at(ti), "type"));
            if (tt != "effect" && tt != "filter") continue;
            const auto& orig_segs = array_field_or_empty(orig_tracks_snapshot.at(ti), "segments");
            nlohmann::json new_out_segs = nlohmann::json::array();
            for (size_t si = 0; si < orig_segs.size(); ++si) {
                const nlohmann::json& orig_seg = orig_segs.at(si);
                if (!orig_seg.is_object()) { new_out_segs.push_back(orig_seg); continue; }
                const OrigFxSeg& info = orig_fx_info_by_track[ti][si];
                const bool is_vfx = info.category == capcut::kEffectCategoryVideoEffect;
                const std::string feature = is_vfx ? "video_effects" : "effects_filter";
                if (!info.orig_mapped) {
                    new_out_segs.push_back(orig_seg);
                    continue;
                }
                const std::string fx_id = "capcut-" + info.orig_mat_id;
                std::set<std::string> invalid_fx_keys;
                auto collect_carriers = [&](const std::vector<size_t>& pool, std::vector<size_t>& out_em, std::vector<double>& out_vals) {
                    for (const size_t em_k : pool) {
                        const size_t ci = emitted_media[em_k].clip_index;
                        if (!project.clips[ci].fx_stack.has_value()) continue;
                        bool has_finite_val = false;
                        double first_finite_val = 0.0;
                        for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                            const auto& f = (*project.clips[ci].fx_stack)[fi];
                            if (!f.enabled || f.id != fx_id || f.kind != info.reg->target_kind) continue;
                            if (!std::isfinite(f.intensity)) {
                                invalid_fx_keys.insert(fx_item_key(ci, fi));
                            } else if (!has_finite_val) {
                                has_finite_val = true;
                                first_finite_val = f.intensity;
                            }
                        }
                        if (has_finite_val) {
                            out_em.push_back(em_k);
                            out_vals.push_back(first_finite_val);
                        }
                    }
                };
                std::vector<size_t> local_t_cur, all_t_cur;
                std::vector<double> local_vals, all_vals;
                collect_carriers(info.orig_target_em_indices, local_t_cur, local_vals);
                if (local_t_cur.empty()) collect_carriers(visual_em_indices, all_t_cur, all_vals);
                std::vector<size_t>& t_cur = !local_t_cur.empty() ? local_t_cur : all_t_cur;
                std::vector<double>& carrier_vals = !local_t_cur.empty() ? local_vals : all_vals;
                for (const auto& k : invalid_fx_keys) {
                    if (rejected_fx.insert(k).second) {
                        if (is_vfx) ++adv_counts["effectsSkipped"]; else ++adv_counts["filtersSkipped"];
                    }
                }
                if (!invalid_fx_keys.empty()) {
                    mark_advanced_degradation("invalid_effect_value", feature, info.seg_id,
                        "Model fx intensity is non-finite; non-finite attachment skipped on export (counted in Skipped).");
                    capcut::append_warning(warnings, "invalid_effect_value",
                        "Model fx intensity must be finite; non-finite attachment skipped and counted in category Skipped.",
                        info.seg_id, feature, info.orig_mat_id, "warning", false);
                }
                if (t_cur.empty()) {
                    if (!invalid_fx_keys.empty()) continue;
                    bool has_disabled_carrier = false;
                    for (size_t em_k : info.orig_target_em_indices) {
                        const size_t ci = emitted_media[em_k].clip_index;
                        if (!project.clips[ci].fx_stack.has_value()) continue;
                        for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                            const auto& f = (*project.clips[ci].fx_stack)[fi];
                            if (f.id == fx_id && f.kind == info.reg->target_kind &&
                                disabled_fx_items.count(fx_item_key(ci, fi))) has_disabled_carrier = true;
                        }
                    }
                    if (is_vfx) ++adv_counts["effectsRemoved"]; else ++adv_counts["filtersRemoved"];
                    if (has_disabled_carrier) continue;
                    mark_advanced_degradation("stale_effect_segment_cleared", feature, info.seg_id,
                        "Source mapped effect/filter segment removed because current target clips no longer carry its fx.");
                    capcut::append_warning(warnings, "stale_effect_segment_cleared",
                        "Originally mapped effect/filter segment removed because no surviving original target clip carries its fx.id in the current model.",
                        info.seg_id, feature, info.orig_mat_id);
                    continue;
                }
                if (!is_vfx && t_cur.size() != 1) {
                    for (size_t em_k : t_cur) reject_fx_items_on_em(em_k, fx_id, info.reg->target_kind);
                    ++adv_counts["filtersSkipped"];
                    mark_advanced_degradation("unverified_effect_scope", feature, info.seg_id,
                        "Vintage filter apply_target_type=0 requires unique target; multi-target segment rejected.");
                    capcut::append_warning(warnings, "unverified_effect_scope",
                        "Filter segment would attach to multiple current target clips; Vintage unique-target rule rejected export of this segment.",
                        info.seg_id, feature, info.orig_mat_id);
                    continue;
                }

                double seg_value = carrier_vals.front();
                bool intensity_differs = false;
                for (size_t vi = 0; vi < carrier_vals.size(); ++vi) {
                    const double v = std::clamp(carrier_vals[vi], 0.0, 1.0);
                    if (std::abs(v - carrier_vals[0]) > 1e-6) intensity_differs = true;
                    if (vi == 0) seg_value = v;
                }
                seg_value = std::clamp(seg_value, 0.0, 1.0);
                if (intensity_differs || std::abs(seg_value - carrier_vals[0]) > 1e-6) {
                    mark_fx_intensity_approx(info.seg_id, feature,
                        "Target clips carry differing or out-of-range fx intensities for one segment; wrote representative clamped value.");
                }

                int64_t min_start_us = INT64_MAX, max_end_us = INT64_MIN;
                for (size_t em_k : t_cur) {
                    double st = 0.0, en = 0.0;
                    em_written_sec_range(em_k, st, en);
                    min_start_us = std::min<int64_t>(min_start_us, static_cast<int64_t>(std::llround(st * 1000000.0)));
                    max_end_us = std::max<int64_t>(max_end_us, static_cast<int64_t>(std::llround(en * 1000000.0)));
                }
                const int64_t seg_dur_us = std::max<int64_t>(1, max_end_us - min_start_us);
                const double eff_start = static_cast<double>(min_start_us) / 1000000.0;
                const double eff_end = static_cast<double>(min_start_us + seg_dur_us) / 1000000.0;

                std::vector<size_t> sim_targets;
                std::set<std::string> sim_target_ids, t_cur_ids, orig_surv_ids;
                bool any_extrap = false;
                for (size_t em_k : t_cur) t_cur_ids.insert(emitted_media[em_k].segment_id);
                for (size_t em_k : info.orig_target_em_indices) orig_surv_ids.insert(emitted_media[em_k].segment_id);
                for (const size_t em_k : visual_em_indices) {
                    double st = 0.0, en = 0.0;
                    if (!em_written_sec_range(em_k, st, en)) continue;
                    if (st < eff_end && en > eff_start) {
                        sim_targets.push_back(em_k);
                        sim_target_ids.insert(emitted_media[em_k].segment_id);
                        if (st < eff_start - 1e-5 || en > eff_end + 1e-5) any_extrap = true;
                    }
                }
                if (!is_vfx && (sim_targets.size() != 1 || t_cur.size() != 1 || sim_targets.front() != t_cur.front())) {
                    for (size_t em_k : t_cur) reject_fx_items_on_em(em_k, fx_id, info.reg->target_kind);
                    ++adv_counts["filtersSkipped"];
                    mark_advanced_degradation("unverified_effect_scope", feature, info.seg_id,
                        "Vintage filter range would intersect !=1 visual clip on reimport; rejected without guessing.");
                    capcut::append_warning(warnings, "unverified_effect_scope",
                        "Vintage filter time range does not uniquely identify one visual clip on reimport; segment skipped with warning.",
                        info.seg_id, feature, info.orig_mat_id);
                    continue;
                }

                const std::string mat_id_use = material_for_source_segment(info, seg_value, info.seg_id);
                const std::string orig_id = string_field(orig_seg, "id");
                std::string final_seg_id;
                if (!orig_id.empty() && !used_emitted_seg_ids.count(orig_id)) {
                    used_emitted_seg_ids.insert(orig_id);
                    final_seg_id = orig_id;
                } else {
                    final_seg_id = new_unique_seg_id(orig_id);
                }
                nlohmann::json out_s = orig_seg;
                out_s["id"] = final_seg_id;
                out_s["material_id"] = mat_id_use;
                out_s["visible"] = true;
                nlohmann::json out_tr = object_field_or_empty(orig_seg, "target_timerange");
                if (!out_tr.is_object()) out_tr = nlohmann::json::object();
                out_tr["start"] = min_start_us;
                out_tr["duration"] = seg_dur_us;
                out_s["target_timerange"] = out_tr;
                new_out_segs.push_back(out_s);

                if (is_vfx) written_effect_seg_ids.insert(final_seg_id);
                else written_filter_seg_ids.insert(final_seg_id);
                if (orig_surv_ids != t_cur_ids || sim_target_ids != t_cur_ids || any_extrap) {
                    mark_fx_scope_approx(final_seg_id, feature,
                        "Original target set or expressible range differs from current fx carriers on reimport.");
                }
                for (size_t em_k : t_cur) cover_fx_items_on_em(em_k, fx_id, info.reg->target_kind);
            }
            rebuilt_fx_tracks.push_back({ti, std::move(new_out_segs)});
        }
        for (auto& pr : rebuilt_fx_tracks) tracks_json.at(pr.first)["segments"] = std::move(pr.second);

        // New registered fx items not already represented by surviving original segments.
        for (size_t ci = 0; ci < project.clips.size(); ++ci) {
            if (!project.clips[ci].fx_stack.has_value()) continue;
            auto em_it = em_idx_by_clip_index.find(ci);
            const size_t target_em_k = em_it != em_idx_by_clip_index.end() ? em_it->second : emitted_media.size();
            for (size_t fi = 0; fi < project.clips[ci].fx_stack->size(); ++fi) {
                const ClipFxItem& fx = (*project.clips[ci].fx_stack)[fi];
                const std::string fkey = fx_item_key(ci, fi);
                if (!fx.enabled) continue;
                if (covered_fx.count(fkey) || rejected_fx.count(fkey)) continue;
                const auto* reg = find_fx_reg_by_kind(fx.kind);
                const bool looks_vin = fx.kind == "sepia_vintage";
                if (!reg || (project.clips[ci].kind != ClipKind::Video && project.clips[ci].kind != ClipKind::Image) || target_em_k == emitted_media.size()) {
                    rejected_fx.insert(fkey);
                    mark_advanced_degradation("unsupported_fx_export", "fx", project.clips[ci].id,
                        "Model fx kind '" + fx.kind + "' has no verified cc effect/filter registry mapping for variant '" + variant + "'; skipped on export without modifying source project.");
                    capcut::append_warning(warnings, "unsupported_fx_export",
                        "Model fx kind '" + fx.kind + "' is not registered for CapCut variant '" + variant + "'; no effect encoding guessed and fx skipped.",
                        project.clips[ci].id, looks_vin ? "effects_filter" : "video_effects", fx.id, "warning", false);
                    if (looks_vin) ++adv_counts["filtersSkipped"]; else ++adv_counts["effectsSkipped"];
                    continue;
                }
                const bool reg_is_vfx = reg->object_category == capcut::kEffectCategoryVideoEffect;
                if (!std::isfinite(fx.intensity)) {
                    if (rejected_fx.insert(fkey).second) {
                        if (reg_is_vfx) ++adv_counts["effectsSkipped"]; else ++adv_counts["filtersSkipped"];
                    }
                    mark_advanced_degradation("invalid_effect_value", reg_is_vfx ? "video_effects" : "effects_filter", project.clips[ci].id,
                        "Model fx intensity non-finite; skipped and counted in category Skipped.");
                    capcut::append_warning(warnings, "invalid_effect_value", "Model fx intensity must be finite; skipped and counted in category Skipped.",
                        project.clips[ci].id, reg_is_vfx ? "video_effects" : "effects_filter", fx.id);
                    continue;
                }
                double st_t = 0.0, en_t = 0.0;
                em_written_sec_range(target_em_k, st_t, en_t);
                const int64_t start_us = static_cast<int64_t>(std::llround(st_t * 1000000.0));
                const int64_t dur_us = std::max<int64_t>(1, static_cast<int64_t>(std::llround((en_t - st_t) * 1000000.0)));
                const double eff_end = static_cast<double>(start_us + dur_us) / 1000000.0;
                std::vector<size_t> sim_targets;
                for (const size_t em_k : visual_em_indices) {
                    double st = 0.0, en = 0.0;
                    if (em_written_sec_range(em_k, st, en) && st < eff_end && en > st_t) sim_targets.push_back(em_k);
                }
                const bool is_vfx = reg->object_category == capcut::kEffectCategoryVideoEffect;
                const std::string feature = is_vfx ? "video_effects" : "effects_filter";
                if (!is_vfx && (sim_targets.size() != 1 || sim_targets.front() != target_em_k)) {
                    rejected_fx.insert(fkey);
                    ++adv_counts["filtersSkipped"];
                    mark_advanced_degradation("unverified_effect_scope", feature, project.clips[ci].id,
                        "New Vintage filter would intersect multiple or zero visual clips; rejected by unique-target rule.");
                    capcut::append_warning(warnings, "unverified_effect_scope",
                        "New Vintage filter target range must uniquely intersect exactly one visual clip; creation rejected.",
                        project.clips[ci].id, feature, fx.id);
                    continue;
                }
                const double value = std::clamp(fx.intensity, 0.0, 1.0);
                const std::string seg_id_new = new_unique_seg_id(fx.id);
                const std::string target_seg_for_warn = emitted_media[target_em_k].segment_id;
                if (std::abs(value - fx.intensity) > 1e-9) {
                    mark_fx_intensity_approx(target_seg_for_warn, feature,
                        "New model fx intensity " + std::to_string(fx.intensity) + " clamped to [0,1] value " + std::to_string(value) + " for CapCut material.");
                }
                const std::string mat_id_use = new_fx_material_from_template(*reg, value, seg_id_new);
                const std::string track_type = is_vfx ? "effect" : "filter";
                size_t track_ti = emitted_media.size() + tracks_json.size();
                const std::string cat_key = track_type + "\x1f" + reg->object_category;
                auto pref_it = preferred_fx_track_for_clip_fx.find(std::to_string(ci) + "\x1f" + cat_key);
                if (pref_it != preferred_fx_track_for_clip_fx.end()) track_ti = pref_it->second;
                if (track_ti >= tracks_json.size() || to_lower_ascii(string_field(tracks_json.at(track_ti), "type")) != track_type) {
                    track_ti = tracks_json.size();
                    auto src_list = source_fx_tracks_by_cat.find(cat_key);
                    if (src_list != source_fx_tracks_by_cat.end()) {
                        for (const size_t cand_ti : src_list->second) {
                            if (cand_ti < tracks_json.size() && to_lower_ascii(string_field(tracks_json.at(cand_ti), "type")) == track_type) {
                                track_ti = cand_ti;
                                break;
                            }
                        }
                    }
                }
                if (track_ti >= tracks_json.size()) track_ti = ensure_track_index_of_type(track_type);
                nlohmann::json seg_new = make_effect_segment_json(track_type, seg_id_new, mat_id_use, start_us, dur_us);
                tracks_json.at(track_ti)["segments"].push_back(seg_new);
                if (is_vfx) written_effect_seg_ids.insert(seg_id_new);
                else written_filter_seg_ids.insert(seg_id_new);
                covered_fx.insert(fkey);
                for (size_t other_em : sim_targets) {
                    if (other_em != target_em_k) cover_fx_items_on_em(other_em, fx.id, fx.kind);
                }
                if (sim_targets.size() != 1 || sim_targets.front() != target_em_k) {
                    mark_fx_scope_approx(seg_id_new, feature, "New effect segment range overlaps additional visual clips beyond model fx target.");
                }
            }
        }

        // 7. Text Fade current motion sync on material_animations refs; unknown refs preserved.
        const capcut::CapCutEffectRegistryEntry* reg_fin = nullptr;
        const capcut::CapCutEffectRegistryEntry* reg_fout = nullptr;
        for (const auto& entry : capcut::capcut_effect_registry()) {
            if (entry.variant != "cc" || entry.object_category != capcut::kEffectCategoryTextAnimation || entry.status == "unverified") continue;
            if (entry.name == "Fade In") reg_fin = &entry;
            if (entry.name == "Fade Out") reg_fout = &entry;
        }
        if (!reg_fin) {
            for (const auto& entry : capcut::capcut_effect_registry()) {
                if (entry.variant == "cc" && entry.object_category == capcut::kEffectCategoryTextAnimation) { reg_fin = &entry; break; }
            }
        }
        if (!reg_fout) {
            for (const auto& entry : capcut::capcut_effect_registry()) {
                if (entry.variant == "cc" && entry.object_category == capcut::kEffectCategoryTextAnimation && &entry != reg_fin) { reg_fout = &entry; break; }
            }
        }

        auto find_template_anim_json = [&](const std::string& aid) -> nlohmann::json {
            for (const auto& cm : array_field_or_empty(src_materials_snapshot, "material_animations")) {
                for (const auto& a : array_field_or_empty(cm, "animations")) {
                    if (a.is_object() && string_field(a, "id") == aid && string_field(a, "resource_id") == aid) return a;
                }
            }
            return nlohmann::json::object();
        };

        for (const auto& rec : emitted_texts) {
            const CaptionOverride& ov = project.captions->overrides[rec.override_index];
            const CaptionStyle eff_style = ov.style.value_or(project.captions->style);
            const std::string motion = eff_style.motion.value_or("none");
            nlohmann::json& seg = tracks_json.at(rec.track_index).at("segments").at(rec.seg_index);
            const int64_t seg_dur_us = std::max<int64_t>(1, static_cast<int64_t>(std::llround(
                number_field(object_field_or_empty(seg, "target_timerange"), "duration", 1.0))));

            if (ov.text.empty()) continue;

            std::vector<std::string> orig_fade_rids;
            std::set<std::string> seen_orig;
            for (const auto& r : rec.orig_refs) {
                if (!r.is_string()) continue;
                const std::string rid = r.get<std::string>();
                if (rid.empty() || !seen_orig.insert(rid).second) continue;
                if (count_registry_fade_anims(find_material_json(src_materials_snapshot, "material_animations", rid), variant) > 0) {
                    orig_fade_rids.push_back(rid);
                }
            }

            bool wrote_fade = false;
            if (motion == "fade_up") {
                if (variant == "cc" && reg_fin && reg_fout) {
                    if (!orig_fade_rids.empty()) {
                        nlohmann::json refs = array_field_or_empty(seg, "extra_material_refs");
                        for (const auto& frid : orig_fade_rids) {
                            bool present = false;
                            for (const auto& x : refs) if (x.is_string() && x.get<std::string>() == frid) present = true;
                            if (!present) refs.push_back(frid);
                        }
                        seg["extra_material_refs"] = refs;
                        wrote_fade = true;
                        capcut::append_warning(warnings, "unverified_animation_timing",
                            "Preserved real cc Fade In/Out refs for fade_up motion; DirectCut fixed fade_up timing differs from source start/duration (approximate).",
                            rec.segment_id, "material_animations", orig_fade_rids.front(), "warning", true);
                        mark_advanced_degradation("unverified_animation_timing", "material_animations", rec.segment_id,
                            "Preserved Fade refs map to fixed DirectCut fade_up timing (approximate, not exact timing).");
                    } else {
                        nlohmann::json container;
                        for (const auto& cm : array_field_or_empty(src_materials_snapshot, "material_animations")) {
                            if (count_registry_fade_anims(&cm, variant) > 0) { container = cm; break; }
                        }
                        if (!container.is_object() || container.empty()) container = {{"type", "sticker_animation"}};
                        const std::string new_cid = unique_material_id("material_animations", "");
                        container["id"] = new_cid;
                        if (!container.contains("type") || !container.at("type").is_string()) container["type"] = "sticker_animation";
                        nlohmann::json anims = nlohmann::json::array();
                        const std::pair<const capcut::CapCutEffectRegistryEntry*, bool> specs[2] = {{reg_fin, false}, {reg_fout, true}};
                        bool any_anim_path_missing = false;
                        for (const auto& sp : specs) {
                            const auto* r = sp.first;
                            const bool is_out = sp.second;
                            nlohmann::json a = find_template_anim_json(r->effect_id);
                            if (a.empty()) a = {{"type", is_out ? "out" : "in"}, {"platform", "all"}, {"material_type", "sticker"}};
                            a["id"] = r->effect_id;
                            a["resource_id"] = r->resource_id;
                            a["type"] = is_out ? "out" : "in";
                            double dur_d = 0.0;
                            int64_t dur_us = 500000;
                            if (has_finite_num(a, "duration", dur_d) && dur_d > 0.0) dur_us = static_cast<int64_t>(std::llround(dur_d));
                            a["duration"] = dur_us;
                            double tpl_start = 0.0;
                            const int64_t st_us = is_out ? std::max<int64_t>(0, seg_dur_us - dur_us)
                                : (has_finite_num(a, "start", tpl_start) && tpl_start >= 0.0 ? static_cast<int64_t>(std::llround(tpl_start)) : 0);
                            a["start"] = st_us;
                            if (!a.contains("path") || !a.at("path").is_string()) a["path"] = "";
                            if (a.at("path").get<std::string>().empty()) any_anim_path_missing = true;
                            anims.push_back(std::move(a));
                        }
                        container["animations"] = std::move(anims);
                        document["materials"]["material_animations"].push_back(container);
                        nlohmann::json refs = array_field_or_empty(seg, "extra_material_refs");
                        refs.push_back(new_cid);
                        seg["extra_material_refs"] = refs;
                        wrote_fade = true;
                        if (any_anim_path_missing) {
                            capcut::append_warning(warnings, "animation_resource_path_missing",
                                "New material_animations entry has no resource cache path; path left empty instead of fabricated.",
                                rec.segment_id, "material_animations", new_cid, "warning", false);
                        }
                        capcut::append_warning(warnings, "unverified_animation_timing",
                            "Created cc Fade In/Out material_animations for fade_up motion; DirectCut fixed fade_up timing/offset is approximate.",
                            rec.segment_id, "material_animations", new_cid, "warning", true);
                        mark_advanced_degradation("unverified_animation_timing", "material_animations", rec.segment_id,
                            "New Fade In/Out container uses fixed DirectCut fade_up approximate timing.");
                    }
                } else {
                    mark_advanced_degradation("unverified_animation_export", "material_animations", rec.segment_id,
                        "Caption fade_up motion cannot be exported on non-cc variant; no IDs guessed.");
                    capcut::append_warning(warnings, "unverified_animation_export",
                        "Text fade_up export is only verified for cc; non-cc variant does not guess animation IDs or create refs.",
                        rec.segment_id, "material_animations", "", "warning", false);
                }
            } else {
                nlohmann::json cur_refs = array_field_or_empty(seg, "extra_material_refs");
                nlohmann::json out_refs = nlohmann::json::array();
                std::map<std::string, std::string> replacement_for_old;
                int removed_refs = 0;
                for (const auto& entry : cur_refs) {
                    if (!entry.is_string()) { out_refs.push_back(entry); continue; }
                    const std::string rid = entry.get<std::string>();
                    const nlohmann::json* cm_src = find_material_json(src_materials_snapshot, "material_animations", rid);
                    const bool is_fade_ref = !rid.empty() && count_registry_fade_anims(cm_src, variant) > 0;
                    if (!is_fade_ref) {
                        out_refs.push_back(entry);
                        continue;
                    }
                    auto rit = replacement_for_old.find(rid);
                    if (rit != replacement_for_old.end()) {
                        if (!rit->second.empty()) out_refs.push_back(rit->second);
                        continue;
                    }
                    const auto& src_anims = array_field_or_empty(*cm_src, "animations");
                    nlohmann::json kept_anims = nlohmann::json::array();
                    for (const auto& a : src_anims) if (!is_registry_fade_anim(a, variant)) kept_anims.push_back(a);
                    if (kept_anims.empty()) {
                        replacement_for_old[rid] = "";
                        ++removed_refs;
                    } else {
                        nlohmann::json clone_c = *cm_src;
                        const std::string new_cid = unique_material_id("material_animations", "");
                        clone_c["id"] = new_cid;
                        clone_c["animations"] = std::move(kept_anims);
                        document["materials"]["material_animations"].push_back(clone_c);
                        replacement_for_old[rid] = new_cid;
                        out_refs.push_back(new_cid);
                        ++removed_refs;
                    }
                }
                seg["extra_material_refs"] = std::move(out_refs);
                if (removed_refs > 0) {
                    adv_counts["textAnimationRefsRemoved"] += removed_refs;
                    mark_advanced_degradation("stale_text_animation_ref_cleared", "material_animations", rec.segment_id,
                        "Removed stale mapped Fade animation refs after caption motion changed from fade_up (unknown animation entries kept).");
                    capcut::append_warning(warnings, "stale_text_animation_ref_cleared",
                        "Caption motion changed from fade_up; original mapped Fade refs removed while unknown animation refs/materials preserved.",
                        rec.segment_id, "material_animations", "", "warning", true);
                }
                if (!motion.empty() && motion != "none") {
                    mark_advanced_degradation("unsupported_text_motion_export", "material_animations", rec.segment_id,
                        "Model caption motion '" + motion + "' is not a verified CapCut animation mapping and was not guessed.");
                    capcut::append_warning(warnings, "unsupported_text_motion_export",
                        "Caption style.motion '" + motion + "' is unsupported for CapCut text animation export; skipped without guessing IDs.",
                        rec.segment_id, "material_animations", "", "warning", false);
                }
            }
            if (rec.expected_index >= 0) {
                expected_captions[static_cast<size_t>(rec.expected_index)].expected_fade_motion = wrote_fade;
            }
        }

        // Model-driven fx intent vs written document simulation; any residual divergence is explicit.
        const EffectSimResult model_check_sim = simulate_reimport_effects(document);
        for (const auto& rec : emitted_media) {
            ExpectedClipCheck& ec = expected_clips[rec.expected_index];
            ec.expected_fx.clear();
            auto sit = model_check_sim.fx_by_seg_id.find(rec.segment_id);
            if (sit != model_check_sim.fx_by_seg_id.end()) ec.expected_fx = sit->second;

            std::vector<std::pair<std::string, double>> model_fx_sorted, sim_fx_sorted;
            const Clip& c = project.clips[rec.clip_index];
            const bool is_visual = (c.kind == ClipKind::Video || c.kind == ClipKind::Image);
            if (is_visual && c.fx_stack.has_value()) {
                for (size_t fi = 0; fi < c.fx_stack->size(); ++fi) {
                    const ClipFxItem& fx = (*c.fx_stack)[fi];
                    if (!fx.enabled || rejected_fx.count(fx_item_key(rec.clip_index, fi))) continue;
                    const auto* reg = find_fx_reg_by_kind(fx.kind);
                    if (!reg || !std::isfinite(fx.intensity)) continue;
                    model_fx_sorted.push_back({fx.kind, fx.intensity});
                }
            }
            for (const auto& sf : ec.expected_fx) sim_fx_sorted.push_back({sf.kind, sf.intensity});
            auto cmp_pair = [](const std::pair<std::string, double>& a, const std::pair<std::string, double>& b) {
                return a.first != b.first ? a.first < b.first : a.second < b.second;
            };
            std::sort(model_fx_sorted.begin(), model_fx_sorted.end(), cmp_pair);
            std::sort(sim_fx_sorted.begin(), sim_fx_sorted.end(), cmp_pair);
            bool same_fx_kinds = model_fx_sorted.size() == sim_fx_sorted.size();
            bool same_fx_intensities = same_fx_kinds;
            if (same_fx_kinds) {
                for (size_t i = 0; i < model_fx_sorted.size(); ++i) {
                    if (model_fx_sorted[i].first != sim_fx_sorted[i].first) { same_fx_kinds = false; same_fx_intensities = false; break; }
                    if (std::abs(model_fx_sorted[i].second - sim_fx_sorted[i].second) > 1e-4) same_fx_intensities = false;
                }
            }
            if (!same_fx_kinds) {
                mark_fx_scope_approx(rec.segment_id, "video_effects",
                    "Model fx kind multiset differs from what written segments produce on reimport (overlap/dedup approximation).");
            } else if (!same_fx_intensities) {
                mark_fx_intensity_approx(rec.segment_id, "video_effects",
                    "Model fx raw intensity differs from the clamped material intensity read back on reimport.");
            }
        }

        for (auto& t : tracks_json) {
            if (!t.is_object() || !t.contains("segments") || !t.at("segments").is_array()) continue;
            auto& segs = t.at("segments");
            std::stable_sort(segs.begin(), segs.end(), [](const nlohmann::json& a, const nlohmann::json& b) {
                const int64_t sa = static_cast<int64_t>(number_field(object_field_or_empty(a, "target_timerange"), "start", 0.0));
                const int64_t sb = static_cast<int64_t>(number_field(object_field_or_empty(b, "target_timerange"), "start", 0.0));
                if (sa != sb) return sa < sb;
                return string_field(a, "id") < string_field(b, "id");
            });
        }

        int64_t max_duration_us = 0;
        for (const auto& t : tracks_json) {
            for (const auto& s : array_field_or_empty(t, "segments")) {
                const nlohmann::json tr = object_field_or_empty(s, "target_timerange");
                const int64_t sv = tr.value("start", int64_t(0));
                const int64_t dv = tr.value("duration", int64_t(0));
                const int64_t end_us = (sv > 0 ? sv : 0) + (dv > 0 ? dv : 0);
                if (end_us > max_duration_us) max_duration_us = end_us;
            }
        }
        document["duration"] = max_duration_us;

        if (!meta_info.contains("draft_materials") || !meta_info.at("draft_materials").is_array()) {
            meta_info["draft_materials"] = nlohmann::json::array();
        }
        nlohmann::json& meta_groups = meta_info["draft_materials"];
        std::optional<size_t> group0_idx;
        for (size_t g = 0; g < meta_groups.size(); ++g) {
            const auto& grp = meta_groups.at(g);
            if (grp.is_object() && grp.contains("type") && grp.at("type").is_number() &&
                std::abs(grp.at("type").get<double>()) < 1e-9) {
                if (!group0_idx.has_value()) group0_idx = g;
            }
        }
        if (!group0_idx.has_value()) {
            meta_groups.push_back({{"type", 0}, {"value", nlohmann::json::array()}});
            group0_idx = meta_groups.size() - 1;
        }
        if (!meta_groups.at(*group0_idx).contains("value") || !meta_groups.at(*group0_idx).at("value").is_array()) {
            meta_groups.at(*group0_idx)["value"] = nlohmann::json::array();
        }

        auto find_meta_entry_by_id = [&](const std::string& id) -> std::optional<std::pair<size_t, size_t>> {
            if (id.empty()) return std::nullopt;
            for (size_t g = 0; g < meta_groups.size(); ++g) {
                if (!meta_groups.at(g).is_object() || !meta_groups.at(g).contains("value") || !meta_groups.at(g).at("value").is_array()) continue;
                const auto& vals = meta_groups.at(g).at("value");
                for (size_t v = 0; v < vals.size(); ++v) {
                    if (vals.at(v).is_object() && string_field(vals.at(v), "id") == id) {
                        return std::make_pair(g, v);
                    }
                }
            }
            return std::nullopt;
        };

        std::map<std::string, std::string> asset_paths_by_id;
        std::set<std::string> used_local_ids;
        std::map<std::string, bool> meta_group0_required;
        size_t registered_asset_count = 0;
        auto register_meta_asset = [&](const MediaAsset& a, const AssetMaterialRef& ref, bool force_audio_meta) {
            nlohmann::json& mat = document["materials"][ref.bucket].at(ref.index);
            std::string local_id = string_field(mat, "local_material_id");
            if (!force_audio_meta && local_id.empty()) local_id = string_field(object_field_or_empty(a.extra_fields, "capcutSource"), "localMaterialId");
            if (local_id.empty() || used_local_ids.count(local_id)) {
                for (size_t g = 0; g < meta_groups.size(); ++g) {
                    for (const auto& e : array_field_or_empty(meta_groups.at(g), "value")) {
                        const std::string fp = string_field(e, "file_Path");
                        const std::string cand_id = string_field(e, "id");
                        if (fp.empty() || fp.rfind("$dc_capcut_path:", 0) == 0 || cand_id.empty() || used_local_ids.count(cand_id)) continue;
                        if (capcut::resolve_media_path(utf8_to_path(draft_root_str), fp) == a.path && !a.path.empty()) { local_id = cand_id; break; }
                    }
                    if (!local_id.empty() && !used_local_ids.count(local_id)) break;
                }
            }
            if (local_id.empty() || used_local_ids.count(local_id)) local_id = generate_uuid();
            while (used_local_ids.count(local_id)) local_id = generate_uuid();
            used_local_ids.insert(local_id);
            mat["local_material_id"] = local_id;
            if (a.path.empty()) {
                meta_group0_required[local_id] = false;
                if (!force_audio_meta) capcut::append_warning(warnings, "asset_empty_path", "Asset has an empty path and was not registered in draft_meta_info.", "", "asset_registration", a.id);
                return;
            }
            const auto found_entry = find_meta_entry_by_id(local_id);
            if (found_entry.has_value()) {
                nlohmann::json& entry = meta_groups.at(found_entry->first).at("value").at(found_entry->second);
                entry["file_Path"] = a.path;
                if (entry.contains("width")) entry["width"] = a.width;
                if (entry.contains("height")) entry["height"] = a.height;
                if (entry.contains("duration")) entry["duration"] = seconds_to_microseconds(a.duration);
                meta_group0_required[local_id] = false;
            } else {
                const int64_t dur_us = seconds_to_microseconds(a.duration);
                const char* mtype = (force_audio_meta || a.kind == MediaKind::Audio) ? "music" : (a.kind == MediaKind::Image ? "photo" : "video");
                meta_groups.at(*group0_idx).at("value").push_back({
                    {"id", local_id}, {"type", 0}, {"file_Path", a.path}, {"duration", dur_us},
                    {"width", a.width}, {"height", a.height}, {"metetype", mtype},
                    {"extra_info", a.name}, {"item_source", 1}, {"enter_from", 0},
                    {"create_time", 0}, {"import_time", 0}, {"md5", ""},
                    {"roughcut_time_range", {{"start", 0}, {"duration", dur_us}}},
                    {"sub_time_range", {{"start", -1}, {"duration", -1}}}
                });
                meta_group0_required[local_id] = true;
            }
            ++registered_asset_count;
        };
        for (size_t ai = 0; ai < project.assets.size(); ++ai) {
            asset_paths_by_id[project.assets[ai].id] = project.assets[ai].path;
            register_meta_asset(project.assets[ai], asset_refs[ai], false);
        }
        for (const auto& kv : extracted_audio_refs) register_meta_asset(project.assets[kv.first], kv.second, true);

        auto verify_meta_registration = [&](const std::string& local_id, const std::string& expected_path, bool need_group0) -> bool {
            if (local_id.empty()) return false;
            for (size_t g = 0; g < meta_groups.size(); ++g) {
                if (!meta_groups.at(g).is_object() || !meta_groups.at(g).contains("value") || !meta_groups.at(g).at("value").is_array()) continue;
                if (need_group0) {
                    const auto& gt = meta_groups.at(g).at("type");
                    if (!gt.is_number() || std::abs(gt.get<double>()) > 1e-9) continue;
                }
                for (const auto& e : meta_groups.at(g).at("value")) {
                    if (e.is_object() && string_field(e, "id") == local_id && string_field(e, "file_Path") == expected_path) {
                        return true;
                    }
                }
            }
            return false;
        };

        std::vector<ExpectedAssetCheck> expected_assets;
        for (const std::string& key : expected_material_keys) {
            const size_t sep = key.find('\x1f');
            if (sep == std::string::npos) continue;
            const std::string bucket = key.substr(0, sep);
            const std::string mat_id = key.substr(sep + 1);
            auto mi = find_material_index(bucket, mat_id);
            if (!mi.has_value()) continue;
            const nlohmann::json& m = document["materials"][bucket].at(*mi);
            ExpectedAssetCheck ea;
            ea.bucket = bucket;
            ea.material_id = mat_id;
            ea.path = string_field(m, "path");
            ea.local_material_id = string_field(m, "local_material_id");
            ea.duration_sec = capcut::microseconds_to_seconds(m.value("duration", nlohmann::json()));
            ea.width = static_cast<int>(number_field(m, "width", 0.0));
            ea.height = static_cast<int>(number_field(m, "height", 0.0));
            ea.kind = (bucket == "audios") ? MediaKind::Audio
                : (to_lower_ascii(string_field(m, "type")) == "photo" ? MediaKind::Image : MediaKind::Video);
            ea.meta_ok = ea.path.empty() ? true
                : verify_meta_registration(ea.local_material_id, ea.path, meta_group0_required[ea.local_material_id]);
            expected_assets.push_back(std::move(ea));
        }

        nlohmann::json original_doc_for_restore;
        nlohmann::json original_meta_for_restore;
        bool have_orig_doc = false, have_orig_meta = false;
        if (has_source) {
            const bool doc_was_encrypted = src_pkg.value("documentWasEncrypted",
                src_pkg.value("encryption", nlohmann::json::object()).value("documentWasEncrypted", false));
            const bool meta_was_encrypted = src_pkg.value("encryption", nlohmann::json::object()).value("metaWasEncrypted", false);
            const fs::path src_file_path = utf8_to_path(source_file_str);
            std::error_code rec;
            if (!doc_was_encrypted && !source_file_str.empty() && fs::exists(src_file_path, rec) &&
                capcut::read_plaintext_json_object(src_file_path, original_doc_for_restore)) {
                have_orig_doc = true;
            }
            fs::path meta_path = utf8_to_path(draft_root_str) / "draft_meta_info.json";
            rec.clear();
            if (draft_root_str.empty() || !fs::exists(meta_path, rec)) {
                meta_path = src_file_path.parent_path() / "draft_meta_info.json";
            }
            rec.clear();
            if (!meta_was_encrypted && !meta_path.empty() && fs::exists(meta_path, rec) &&
                capcut::read_plaintext_json_object(meta_path, original_meta_for_restore)) {
                have_orig_meta = true;
            }
            const std::string expected_doc_sha = src_pkg.value("sourceFileSha256", std::string());
            const std::string expected_meta_sha = src_pkg.value("metaSha256", std::string());
            if (!doc_was_encrypted && !expected_doc_sha.empty() &&
                capcut::capcut_file_sha256_hex_uncached(src_file_path) != expected_doc_sha) {
                have_orig_doc = false;
                original_doc_for_restore = nlohmann::json();
                capcut::append_warning(warnings, "source_changed_since_import",
                    "Source draft main file changed (SHA-256 mismatch) since import; skipped disk JSON pointer restore and used safe relative/model fallback.",
                    "", "path_recovery");
            }
            if (!meta_was_encrypted && !expected_meta_sha.empty() &&
                capcut::capcut_file_sha256_hex_uncached(meta_path) != expected_meta_sha) {
                have_orig_meta = false;
                original_meta_for_restore = nlohmann::json();
                capcut::append_warning(warnings, "source_changed_since_import",
                    "Source draft_meta_info.json changed (SHA-256 mismatch) since import; skipped disk meta pointer restore and used safe fallback.",
                    "", "path_recovery");
            }
        }

        capcut::CapCutPathRestoreOptions restore_opts;
        restore_opts.path_map = (has_source && src_pkg.contains("pathMap") && src_pkg.at("pathMap").is_object())
            ? &src_pkg.at("pathMap") : nullptr;
        restore_opts.asset_paths = &asset_paths_by_id;
        restore_opts.source_document = have_orig_doc ? &original_doc_for_restore : nullptr;
        restore_opts.source_meta_info = have_orig_meta ? &original_meta_for_restore : nullptr;
        restore_opts.current_document = &document;
        restore_opts.draft_root = draft_root_str.empty() ? fs::path() : utf8_to_path(draft_root_str);
        restore_opts.warnings = &warnings;
        capcut::restore_capcut_source_paths(document, "document", restore_opts);
        capcut::restore_capcut_source_paths(meta_info, "metaInfo", restore_opts);

        const fs::path target_input = utf8_to_path(options.output_path);
        if (options.output_path.empty()) {
            result.error = "output_path is required for capcut_draft export";
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }
        const fs::path target = fs::absolute(target_input).lexically_normal();
        std::string target_draft_name = path_to_utf8(target.filename());
        if (target_draft_name.size() > 7 && to_lower_ascii(target_draft_name.substr(target_draft_name.size() - 7)) == ".capcut") {
            target_draft_name = target_draft_name.substr(0, target_draft_name.size() - 7);
        }
        const std::string src_draft_id = string_field(meta_info, "draft_id");
        std::string fresh_draft_id = generate_uuid();
        while (!src_draft_id.empty() && fresh_draft_id == src_draft_id) fresh_draft_id = generate_uuid();
        meta_info["draft_fold_path"] = path_to_generic_utf8(target);
        meta_info["draft_root_path"] = path_to_generic_utf8(target.parent_path());
        meta_info["draft_name"] = target_draft_name.empty() ? path_to_utf8(target.filename()) : target_draft_name;
        meta_info["draft_id"] = fresh_draft_id;

        // Resolve preserved relative and ##_draftpath_placeholder_...## resource strings against original draft root.
        const fs::path src_draft_root_fs = draft_root_str.empty() ? fs::path() : utf8_to_path(draft_root_str);
        auto is_path_field_key = [](const std::string& key) {
            if (key == "path" || key == "file_Path" || key == "font_path" || key == "beats_path") return true;
            return key.size() > 5 && key.compare(key.size() - 5, 5, "_path") == 0;
        };
        auto resolve_local_refs = [&](auto& self, nlohmann::json& node, const std::string& ptr) -> void {
            if (node.is_object()) {
                for (auto it = node.begin(); it != node.end(); ++it) {
                    if (it.value().is_string()) {
                        const std::string s = it.value().get<std::string>();
                        if (s.empty()) continue;
                        const std::string low = to_lower_ascii(s.substr(0, std::min<size_t>(s.size(), 16)));
                        if (low.rfind("http://", 0) == 0 || low.rfind("https://", 0) == 0 || low.rfind("data:", 0) == 0) continue;
                        if (s.rfind("$dc_capcut_path:", 0) == 0) continue;
                        const bool is_ph = s.rfind("##_draftpath_placeholder_", 0) == 0;
                        if (is_ph || is_path_field_key(it.key())) {
                            if (!capcut::is_local_absolute_path(s)) {
                                const fs::path expanded = capcut::expand_draft_path(src_draft_root_fs, s);
                                if (!expanded.empty() && expanded.is_absolute()) {
                                    it.value() = path_to_generic_utf8(expanded);
                                    std::error_code exists_ec;
                                    if (!fs::exists(expanded, exists_ec)) {
                                        capcut::append_warning(warnings, "source_resource_missing_on_disk",
                                            "Relative or placeholder resource resolved to source draft root but file is not present on disk: " + it.value().get<std::string>(),
                                            ptr, "path_recovery");
                                    }
                                }
                            }
                            continue;
                        }
                        if (s.size() >= 2 && (s.front() == '{' || s.front() == '[')) {
                            nlohmann::json decoded = nlohmann::json::parse(s, nullptr, false);
                            if (decoded.is_object() || decoded.is_array()) {
                                const nlohmann::json before_dec = decoded;
                                self(self, decoded, ptr);
                                if (decoded != before_dec) it.value() = decoded.dump();
                            }
                        }
                    } else if (it.value().is_object() || it.value().is_array()) {
                        self(self, it.value(), ptr);
                    }
                }
            } else if (node.is_array()) {
                for (size_t i = 0; i < node.size(); ++i) {
                    auto& item = node.at(i);
                    if (item.is_string()) {
                        const std::string s = item.get<std::string>();
                        if (s.rfind("##_draftpath_placeholder_", 0) == 0) {
                            const fs::path expanded = capcut::expand_draft_path(src_draft_root_fs, s);
                            if (!expanded.empty() && expanded.is_absolute()) item = path_to_generic_utf8(expanded);
                        }
                    } else if (item.is_object() || item.is_array()) {
                        self(self, item, ptr);
                    }
                }
            }
        };
        if (!src_draft_root_fs.empty()) {
            resolve_local_refs(resolve_local_refs, document, "");
            resolve_local_refs(resolve_local_refs, meta_info, "");
        }

        nlohmann::json unexported_timelines = (has_source && src_pkg.contains("otherTimelines") && src_pkg.at("otherTimelines").is_array())
            ? src_pkg.at("otherTimelines") : nlohmann::json::array();
        if (!unexported_timelines.empty()) {
            std::string names;
            for (const auto& t : unexported_timelines) {
                if (!names.empty()) names += ", ";
                const std::string nm = string_field(t, "name");
                names += nm.empty() ? string_field(t, "id") : nm;
            }
            capcut::append_warning(warnings, "other_timelines_not_exported",
                "Only the main timeline was exported to CapCut draft JSON; the following source timeline(s) were not exported: " + names,
                "", "timeline", "", "warning", false);
        }
        std::error_code fsec;
        if (fs::exists(target, fsec)) {
            result.error = "Output directory already exists: " + path_to_generic_utf8(target);
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }
        if (has_source) {
            std::vector<fs::path> source_dirs;
            if (!draft_root_str.empty()) source_dirs.push_back(utf8_to_path(draft_root_str));
            if (!source_file_str.empty()) source_dirs.push_back(utf8_to_path(source_file_str).parent_path());
            for (const auto& sd : source_dirs) {
                if (!sd.empty() && same_fs_path(target, sd)) {
                    result.error = "Output directory equals source draft directory: " + path_to_generic_utf8(target);
                    result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
                    return result;
                }
            }
        }

        const fs::path parent_dir = target.parent_path();
        if (parent_dir.empty()) {
            result.error = "output_path has no parent directory";
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }
        fsec.clear();
        fs::create_directories(parent_dir, fsec);
        if (fsec || !fs::is_directory(parent_dir, fsec)) {
            result.error = "Cannot create or access output parent directory: " + path_to_generic_utf8(parent_dir);
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }

        const std::string tmp_name = output_encryption == "encrypted"
            ? (".ptmp-" + generate_uuid().substr(0, 12))
            : ("." + path_to_utf8(target.filename()) + ".tmp-" + generate_uuid());
        const fs::path staging = parent_dir / utf8_to_path(tmp_name);
        fsec.clear();
        if (!fs::create_directory(staging, fsec) || fsec) {
            result.error = "Cannot create staging directory: " + fsec.message();
            result.report = {{"nativeReadback", "unverified"}, {"roundtrip", roundtrip_json}};
            return result;
        }
        StagingGuard guard{staging, false};

        {
            std::error_code mk_ec;
            fs::create_directories((staging / main_rel_path).parent_path(), mk_ec);
        }
        if (output_encryption == "encrypted" && (!document.contains("new_version") || !document.at("new_version").is_string())) {
            document["new_version"] = "";
        }
        std::string written_content_raw, written_meta_raw;
        write_json_pretty(staging / main_rel_path, document, &written_content_raw);
        write_json_pretty(staging / "draft_meta_info.json", meta_info, &written_meta_raw);
        if (main_rel_path.has_parent_path()) {
            const std::string main_tl_id = path_to_utf8(main_rel_path.parent_path().filename());
            nlohmann::json ptr_out = nlohmann::json::object();
            const nlohmann::json snap_ptr = (has_source && src_pkg.contains("timelinesProjectSnapshot") &&
                src_pkg.at("timelinesProjectSnapshot").is_object() && !src_pkg.at("timelinesProjectSnapshot").empty())
                ? src_pkg.at("timelinesProjectSnapshot") : nlohmann::json();
            bool used_disk_ptr_fallback = false;
            if (!snap_ptr.empty()) {
                ptr_out = snap_ptr;
            } else {
                ptr_out = nlohmann::json::object();
                if (draft_root_str.empty() ||
                    !capcut::read_plaintext_json_object(utf8_to_path(draft_root_str) / "Timelines" / "project.json", ptr_out) ||
                    !ptr_out.is_object()) {
                    ptr_out = nlohmann::json::object();
                }
                used_disk_ptr_fallback = true;
            }
            if (used_disk_ptr_fallback) {
                capcut::append_warning(warnings, "source_changed_since_import",
                    "Timelines/project.json had no import-time snapshot in capcutSource; fell back to current disk Timelines/project.json mapping (unverified against import-time content).",
                    "", "timeline");
            }
            nlohmann::json kept_tls = nlohmann::json::array();
            for (const auto& t : array_field_or_empty(ptr_out, "timelines")) {
                if (t.is_object() && string_field(t, "id") == main_tl_id) kept_tls.push_back(t);
            }
            if (kept_tls.empty()) kept_tls.push_back({{"id", main_tl_id}, {"name", meta_info.value("draft_name", std::string("Main"))}, {"is_marked_delete", false}});
            ptr_out["timelines"] = kept_tls;
            ptr_out["main_timeline_id"] = main_tl_id;
            write_json_pretty(staging / "Timelines" / "project.json", ptr_out);
        }

        if (written_content_raw.find("$dc_capcut_path:") != std::string::npos ||
            written_meta_raw.find("$dc_capcut_path:") != std::string::npos) {
            throw std::runtime_error("Internal error: unresolved capcut path token remained in serialized draft");
        }
        written_content_raw.clear();
        written_content_raw.shrink_to_fit();
        written_meta_raw.clear();
        written_meta_raw.shrink_to_fit();

        {
            int kf_tracks_final = 0, kf_points_final = 0, masks_final = 0, fades_final = 0;
            int kf_removed_net = 0, mask_removed_net = 0, fade_removed_net = 0, trans_removed_net = 0, stale_trans_total = 0;
            std::set<std::string> emitted_seg_ids;
            std::map<std::string, const nlohmann::json*> sorted_seg_by_id;
            for (const auto& t : tracks_json) {
                for (const auto& s : array_field_or_empty(t, "segments")) {
                    if (s.is_object() && !string_field(s, "id").empty() && !sorted_seg_by_id.count(string_field(s, "id"))) {
                        sorted_seg_by_id[string_field(s, "id")] = &s;
                    }
                }
            }
            for (const auto& rec : emitted_media) {
                emitted_seg_ids.insert(rec.segment_id);
                auto sit = sorted_seg_by_id.find(rec.segment_id);
                if (sit == sorted_seg_by_id.end()) continue;
                const nlohmann::json& s = *sit->second;
                int kf_here = 0;
                for (const auto& g : array_field_or_empty(s, "common_keyframes")) {
                    const std::string pt = string_field(g, "property_type");
                    if (pt == "KFTypeScaleX" || pt == "KFTypeScaleY" || pt == "KFTypeAlpha") {
                        ++kf_tracks_final;
                        ++kf_here;
                        kf_points_final += static_cast<int>(array_field_or_empty(g, "keyframe_list").size());
                    }
                }
                kf_removed_net += std::max(0, orig_kf_cnt_by_seg[rec.segment_id] - kf_here);

                int circle_here = 0;
                int synced_fade_refs_here = 0;
                std::set<std::string> handled_refs;
                bool seg_has_synced_fade = false;
                for (const auto& r : array_field_or_empty(s, "extra_material_refs")) {
                    if (!r.is_string()) continue;
                    const std::string rid = r.get<std::string>();
                    if (rid.empty() || !handled_refs.insert(rid).second) continue;
                    if (is_circle_common_mask(find_material_json(document["materials"], "common_mask", rid))) ++circle_here;
                    if (synced_fade_mat_ids.count(rid)) { seg_has_synced_fade = true; ++synced_fade_refs_here; }
                }
                masks_final += circle_here;
                mask_removed_net += std::max(0, orig_mask_cnt_by_seg[rec.segment_id] - circle_here);
                if (seg_has_synced_fade) ++fades_final;
                fade_removed_net += std::max(0, orig_fade_cnt_by_seg[rec.segment_id] - synced_fade_refs_here) +
                    stale_fade_removed_by_seg[rec.segment_id];
                stale_trans_total += stale_trans_removed_by_seg[rec.segment_id];
                trans_removed_net += std::max(0, removed_old_trans_by_seg[rec.segment_id] -
                    (written_trans_out_segs.count(rec.segment_id) ? 1 : 0)) + stale_trans_removed_by_seg[rec.segment_id];
            }
            const ReimportSimulation final_sim = simulate_reimport_structure(document);
            int trans_final = 0;
            for (const auto& kv : final_sim.transition_dur_by_seg) {
                if (emitted_seg_ids.count(kv.first)) ++trans_final;
            }
            adv_counts["keyframeTracks"] = kf_tracks_final;
            adv_counts["keyframePoints"] = kf_points_final;
            adv_counts["keyframeGroupsRemoved"] = kf_removed_net;
            adv_counts["keyframeGroupsRebuilt"] = kf_tracks_final;
            adv_counts["masks"] = masks_final;
            adv_counts["masksRemoved"] = mask_removed_net;
            adv_counts["masksRebuilt"] = masks_final;
            adv_counts["audioFades"] = fades_final;
            adv_counts["audioFadesRebuilt"] = fades_final;
            adv_counts["audioFadesRemoved"] = fade_removed_net;
            adv_counts["transitions"] = trans_final;
            adv_counts["transitionsRebuilt"] = trans_final;
            adv_counts["transitionsRemoved"] = trans_removed_net;
            adv_counts["transitionsStaleRemoved"] = stale_trans_total;
        }
        const EffectSimResult final_fx_sim = simulate_reimport_effects(document);
        const TextAnimSimResult final_text_sim = simulate_reimport_text(document);
        adv_counts["effects"] = static_cast<int>(final_fx_sim.effects);
        adv_counts["filters"] = static_cast<int>(final_fx_sim.filters);
        adv_counts["effectFxAttachments"] = static_cast<int>(final_fx_sim.effect_fx_attachments);
        adv_counts["filterFxAttachments"] = static_cast<int>(final_fx_sim.filter_fx_attachments);
        adv_counts["textAnimations"] = static_cast<int>(final_text_sim.text_animations);
        adv_counts["textMotionCues"] = static_cast<int>(final_text_sim.text_motion_cues);
        const std::set<std::string> adv_codes = {
            "unverified_keyframe_property", "invalid_keyframe_points", "unsafe_keyframe_values",
            "keyframe_curve_linear_fallback", "curve_speed_preserved_on_export", "unverified_speed_curve",
            "unverified_speed_curve_export", "unverified_transition_export", "unsupported_transition",
            "transition_resource_path_missing", "unverified_mask_center_export", "unverified_mask_export",
            "unsupported_mask", "mask_resource_path_missing", "mask_enable_per_segment_shared",
            "audio_fade_clamped_export", "stale_audio_fade_ref_cleared", "stale_transition_ref_cleared",
            "raw_audio_fade_shadowed_on_export", "effect_scope_approximate", "effect_intensity_approximate",
            "unsupported_fx_export", "invalid_effect_value", "effect_resource_path_missing",
            "stale_effect_segment_cleared", "unverified_effect_scope", "animation_resource_path_missing",
            "unverified_animation_export", "unverified_animation_timing", "stale_text_animation_ref_cleared",
            "unsupported_text_motion_export", "disabled_fx_skipped",
            "invalid_export_style_range", "empty_caption_skipped_on_import"
        };
        std::map<std::string, int> adv_code_counts;
        for (const auto& w : warnings) {
            const std::string code = string_field(w, "code");
            if (adv_codes.count(code)) ++adv_code_counts[code];
        }
        nlohmann::json adv_warnings_summary = nlohmann::json::array();
        for (const auto& kv : adv_code_counts) {
            if (kv.second > 0) adv_warnings_summary.push_back({{"code", kv.first}, {"count", kv.second}});
        }
        std::map<std::string, int> deg_code_counts;
        for (const auto& d : intentional_degradations) ++deg_code_counts[string_field(d, "code")];
        nlohmann::json adv_unverified = nlohmann::json::array();
        for (const auto& kv : deg_code_counts) {
            if (kv.second > 0) adv_unverified.push_back({{"code", kv.first}, {"count", kv.second}});
        }
        nlohmann::json adv_counts_json = nlohmann::json::object();
        for (const auto& kv : adv_counts) adv_counts_json[kv.first] = kv.second;
        const nlohmann::json advanced_sync_json = {
            {"warnings", adv_warnings_summary},
            {"unverified", adv_unverified},
            {"intentionalUnverifiedDegradations", intentional_degradations},
            {"losslessAdvanced", intentional_degradations.empty()},
            {"counts", adv_counts_json},
            {"effectMappings", final_fx_sim.effect_mappings}
        };

        roundtrip_json = {{"enabled", false}, {"ok", nullptr}};
        std::string roundtrip_failure;
        if (options.verify_roundtrip || output_encryption == "encrypted") {
            roundtrip_json = {{"enabled", true}, {"ok", false}, {"comparison", nlohmann::json::object()}, {"importReport", nlohmann::json::object()}};
            try {
                auto reimported = import_capcut_project(path_to_generic_utf8(staging));
                const bool rt_ok = compare_roundtrip(project, reimported.document.project, expected_clips, expected_captions,
                                                    expected_assets, expected_material_keys.size(), document,
                                                    intentional_degradations, written_effect_seg_ids, written_filter_seg_ids,
                                                    roundtrip_json, &reimported.report);
                if (!rt_ok) {
                    const std::string brief = roundtrip_json.value("comparison", nlohmann::json::object())
                        .value("mismatches", nlohmann::json::array()).dump();
                    roundtrip_failure = "Structural roundtrip comparison failed: " + brief.substr(0, 600);
                }
            } catch (const std::exception& e) {
                roundtrip_json = {
                    {"enabled", true}, {"ok", false},
                    {"comparison", {{"mismatches", nlohmann::json::array({std::string("import_capcut_project failed: ") + e.what()})}}},
                    {"importReport", {{"error", std::string(e.what())}}},
                    {"error", std::string(e.what())}
                };
                roundtrip_failure = std::string("Structural roundtrip import failed: ") + e.what();
            }
        }

        result.report = {
            {"variant", variant},
            {"draftDir", path_to_generic_utf8(target)},
            {"mainFile", main_rel_str},
            {"unexportedTimelines", unexported_timelines},
            {"assetCount", project.assets.size()},
            {"clipCount", project.clips.size()},
            {"captionCount", project.captions.has_value() ? project.captions->overrides.size() : 0},
            {"registeredAssetCount", registered_asset_count},
            {"warnings", warnings},
            {"advancedSync", advanced_sync_json},
            {"intentionalUnverifiedDegradations", intentional_degradations},
            {"roundtrip", roundtrip_json},
            {"nativeReadback", "unverified"}
        };
        if (output_encryption == "encrypted") {
            nlohmann::json crypto_base_info = {
                {"mode", "require"}, {"metaEncrypted", false},
                {"l2", "unpaired"}, {"l3", "unverified"}, {"nativeReadback", "unverified"}
            };
            nlohmann::json pending_roundtrip = {
                {"enabled", true}, {"ok", false}, {"stage", "encrypted_staging"},
                {"comparison", nlohmann::json::object()}, {"importReport", nlohmann::json::object()}
            };
            result.report = {
                {"variant", variant},
                {"draftDir", path_to_generic_utf8(target)},
                {"mainFile", main_rel_str},
                {"unexportedTimelines", unexported_timelines},
                {"assetCount", project.assets.size()},
                {"clipCount", project.clips.size()},
                {"captionCount", project.captions.has_value() ? project.captions->overrides.size() : 0},
                {"registeredAssetCount", registered_asset_count},
                {"warnings", warnings},
                {"advancedSync", advanced_sync_json},
                {"intentionalUnverifiedDegradations", intentional_degradations},
                {"roundtrip", pending_roundtrip},
                {"plaintextRoundtrip", roundtrip_json},
                {"outputEncryption", "encrypted"},
                {"encryption", crypto_base_info},
                {"nativeReadback", "unverified"}
            };
            auto set_stage = [&](const std::string& stage) {
                result.report["roundtrip"]["stage"] = stage;
                result.report["roundtrip"]["ok"] = false;
            };
            set_stage("plaintext_roundtrip");
            if (!roundtrip_failure.empty()) throw std::runtime_error(roundtrip_failure);

            set_stage("encrypted_staging");
            fs::path enc_staging;
            for (int attempt = 0; attempt < 8 && enc_staging.empty(); ++attempt) {
                const fs::path candidate = parent_dir / utf8_to_path(".ectmp-" + generate_uuid().substr(0, 12));
                std::error_code mk_ec;
                if (fs::create_directory(candidate, mk_ec) && !mk_ec) enc_staging = candidate;
            }
            if (enc_staging.empty()) throw std::runtime_error("Failed to create unique encrypted staging directory");
            StagingGuard enc_guard{enc_staging, false};

            set_stage("sidecar_copy");
            std::error_code cp_ec;
            for (const auto& entry : fs::recursive_directory_iterator(staging, cp_ec)) {
                if (cp_ec) break;
                std::error_code rel_ec;
                const fs::path rel = fs::relative(entry.path(), staging, rel_ec);
                if (rel_ec || rel.empty() || rel == "." || rel == main_rel_path ||
                    rel == utf8_to_path("capcut-export-report.json")) {
                    continue;
                }
                const fs::path dst = enc_staging / rel;
                std::error_code item_ec;
                if (entry.is_directory(item_ec)) {
                    fs::create_directories(dst, cp_ec);
                } else if (entry.is_regular_file(item_ec)) {
                    fs::create_directories(dst.parent_path(), cp_ec);
                    fs::copy_file(entry.path(), dst, fs::copy_options::none, cp_ec);
                }
                if (cp_ec) throw std::runtime_error("Failed to copy plaintext sidecar into encrypted staging: " + cp_ec.message());
            }
            if (cp_ec) throw std::runtime_error("Failed to iterate plaintext staging for sidecar copy: " + cp_ec.message());

            cp_ec.clear();
            fs::create_directories((enc_staging / main_rel_path).parent_path(), cp_ec);
            if (cp_ec) throw std::runtime_error("Failed to create encrypted main parent directory: " + cp_ec.message());

            set_stage("sidecar_verify");
            nlohmann::json meta_check;
            if (!capcut::read_plaintext_json_object(enc_staging / "draft_meta_info.json", meta_check) ||
                !meta_check.is_object() || meta_check.dump().find("$dc_capcut_path:") != std::string::npos) {
                throw std::runtime_error("Encrypted staging draft_meta_info.json must remain valid plaintext JSON without path tokens");
            }
            if (fs::exists(enc_staging / "Timelines" / "project.json")) {
                nlohmann::json ptr_check;
                if (!capcut::read_plaintext_json_object(enc_staging / "Timelines" / "project.json", ptr_check) ||
                    ptr_check.dump().find("$dc_capcut_path:") != std::string::npos) {
                    throw std::runtime_error("Encrypted staging Timelines/project.json must remain plaintext JSON without path tokens");
                }
            }

            set_stage("encrypt");
            capcut::CapCutCryptoRequest crypto_req;
            crypto_req.mode = "require";
            crypto_req.engine_dir = options.engine_dir;
            crypto_req.adapter_path = options.adapter_path;
            crypto_req.timeout_ms = options.timeout_ms;

            const auto enc_res = capcut::encrypt_capcut_file_isolated(staging / main_rel_path, enc_staging / main_rel_path, crypto_req, false);
            crypto_base_info = {
                {"mode", "require"}, {"metaEncrypted", false},
                {"adapter", enc_res.adapter_info.empty() ? nlohmann::json(nullptr) : enc_res.adapter_info},
                {"engine", enc_res.engine_info.empty() ? nlohmann::json(nullptr) : enc_res.engine_info},
                {"encryptCode", enc_res.code}, {"encryptStatus", enc_res.status},
                {"encryptElapsedMs", enc_res.elapsed_ms}, {"encryptTempDirCleaned", enc_res.temp_dir_cleaned},
                {"l2", "unpaired"}, {"l3", "unverified"}, {"nativeReadback", "unverified"}
            };
            result.report["encryption"] = crypto_base_info;
            if (!enc_res.ok) {
                throw std::runtime_error("CapCut draft encryption failed [" + enc_res.code + "]: " + capcut::sanitize_capcut_utf8(enc_res.message));
            }

            set_stage("verify_cipher_output");
            nlohmann::json enc_main_plain_probe;
            if (capcut::read_plaintext_json_object(enc_staging / main_rel_path, enc_main_plain_probe)) {
                crypto_base_info["plaintextMainDetected"] = true;
                result.report["encryption"] = crypto_base_info;
                throw std::runtime_error("Encrypted main draft file is still plaintext JSON after encryption");
            }

            set_stage("require_readback");
            CapCutImportOptions enc_imp_opts;
            enc_imp_opts.encrypted_mode = "require";
            enc_imp_opts.engine_dir = options.engine_dir;
            enc_imp_opts.adapter_path = options.adapter_path;
            enc_imp_opts.timeout_ms = options.timeout_ms;

            nlohmann::json enc_roundtrip_json = {{"enabled", true}, {"ok", false}, {"mode", "require"},
                {"stage", "require_readback"}, {"comparison", nlohmann::json::object()}, {"importReport", nlohmann::json::object()}};
            std::string enc_rt_failure;
            try {
                auto enc_reimported = import_capcut_project(path_to_generic_utf8(enc_staging), enc_imp_opts);
                const nlohmann::json enc_meta_rep = enc_reimported.report.value("encryption", nlohmann::json::object());
                const bool require_enc_ok = enc_meta_rep.value("documentWasEncrypted", false) &&
                    enc_meta_rep.value("wasEncrypted", false) && !enc_meta_rep.value("metaWasEncrypted", true);
                const bool rt_ok = compare_roundtrip(project, enc_reimported.document.project, expected_clips, expected_captions,
                                                    expected_assets, expected_material_keys.size(), document,
                                                    intentional_degradations, written_effect_seg_ids, written_filter_seg_ids,
                                                    enc_roundtrip_json, &enc_reimported.report);
                enc_roundtrip_json["mode"] = "require";
                enc_roundtrip_json["stage"] = "require_readback";
                crypto_base_info["documentWasEncrypted"] = enc_meta_rep.value("documentWasEncrypted", false);
                crypto_base_info["wasEncrypted"] = enc_meta_rep.value("wasEncrypted", false);
                crypto_base_info["l0"] = enc_meta_rep.value("l0", std::string("unverified"));
                crypto_base_info["l1"] = enc_meta_rep.value("l1", std::string("unverified"));
                result.report["encryption"] = crypto_base_info;
                if (!require_enc_ok) {
                    enc_rt_failure = "open_project(encryptedDraft=require) readback did not decrypt the encrypted main draft (documentWasEncrypted=false)";
                    enc_roundtrip_json["ok"] = false;
                    enc_roundtrip_json["error"] = enc_rt_failure;
                } else if (!rt_ok) {
                    const std::string brief = enc_roundtrip_json.value("comparison", nlohmann::json::object())
                        .value("mismatches", nlohmann::json::array()).dump();
                    enc_rt_failure = "Encrypted require-roundtrip model comparison failed: " + brief.substr(0, 600);
                    enc_roundtrip_json["ok"] = false;
                    enc_roundtrip_json["error"] = enc_rt_failure;
                }
            } catch (const std::exception& e) {
                enc_roundtrip_json["ok"] = false;
                enc_roundtrip_json["stage"] = "require_readback";
                enc_roundtrip_json["error"] = std::string("open_project(encryptedDraft=require) readback failed: ") + e.what();
                enc_rt_failure = enc_roundtrip_json["error"].get<std::string>();
            }

            // Require readback completed: replace placeholder roundtrip with real readback roundtrip (ok=false on failure).
            result.report["roundtrip"] = enc_roundtrip_json;
            result.report["encryption"] = crypto_base_info;
            if (!enc_rt_failure.empty()) {
                result.report["roundtrip"]["ok"] = false;
                throw std::runtime_error(enc_rt_failure);
            }

            result.report["roundtrip"]["stage"] = "rename";
            crypto_base_info["roundtripOk"] = true;
            crypto_base_info["requireReadback"] = true;
            result.report["encryption"] = crypto_base_info;

            write_json_pretty(enc_staging / "capcut-export-report.json", result.report);
            fsec.clear();
            if (fs::exists(target, fsec)) {
                throw std::runtime_error("Target directory appeared before encrypted rename: " + path_to_generic_utf8(target));
            }
            fs::rename(enc_staging, target, fsec);
            if (fsec) throw std::runtime_error("Failed to atomically rename encrypted staging to target: " + fsec.message());
            enc_guard.released = true;

            std::error_code clean_plain_ec;
            fs::remove_all(staging, clean_plain_ec);
            if (!clean_plain_ec) guard.released = true;

            result.ok = true;
            result.draft_dir = path_to_generic_utf8(target);
            return result;
        }

        if (!roundtrip_failure.empty()) throw std::runtime_error(roundtrip_failure);

        write_json_pretty(staging / "capcut-export-report.json", result.report);

        fsec.clear();
        if (fs::exists(target, fsec)) {
            throw std::runtime_error("Target directory appeared before rename: " + path_to_generic_utf8(target));
        }
        fs::rename(staging, target, fsec);
        if (fsec) throw std::runtime_error("Failed to atomically rename staging to target: " + fsec.message());
        guard.released = true;

        result.ok = true;
        result.draft_dir = path_to_generic_utf8(target);
        return result;
    } catch (const std::exception& e) {
        result.ok = false;
        result.draft_dir.clear();
        result.error = e.what();
        if (!result.report.is_object()) result.report = nlohmann::json::object();
        if (!result.report.contains("roundtrip")) result.report["roundtrip"] = roundtrip_json;
        if (!result.report.contains("warnings")) result.report["warnings"] = warnings;
        result.report["error"] = result.error;
        result.report["nativeReadback"] = "unverified";
        if (output_encryption == "encrypted") {
            result.report["outputEncryption"] = "encrypted";
            if (!result.report.contains("plaintextRoundtrip")) result.report["plaintextRoundtrip"] = roundtrip_json;
            nlohmann::json rt = result.report.value("roundtrip", nlohmann::json::object());
            if (!rt.is_object()) rt = nlohmann::json::object();
            rt["enabled"] = true;
            rt["ok"] = false;
            if (rt.value("stage", std::string()).empty()) rt["stage"] = "export_failed";
            result.report["roundtrip"] = std::move(rt);
        }
        return result;
    } catch (...) {
        result.ok = false;
        result.draft_dir.clear();
        result.error = "Unknown exception during CapCut draft export";
        if (!result.report.is_object()) result.report = nlohmann::json::object();
        if (!result.report.contains("roundtrip")) result.report["roundtrip"] = roundtrip_json;
        if (!result.report.contains("warnings")) result.report["warnings"] = warnings;
        result.report["nativeReadback"] = "unverified";
        if (output_encryption == "encrypted") {
            result.report["outputEncryption"] = "encrypted";
            if (!result.report.contains("plaintextRoundtrip")) result.report["plaintextRoundtrip"] = roundtrip_json;
            nlohmann::json rt = result.report.value("roundtrip", nlohmann::json::object());
            if (!rt.is_object()) rt = nlohmann::json::object();
            rt["enabled"] = true;
            rt["ok"] = false;
            if (rt.value("stage", std::string()).empty()) rt["stage"] = "export_failed";
            result.report["roundtrip"] = std::move(rt);
        }
        return result;
    }
}

} // namespace directcut
