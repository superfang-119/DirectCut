// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/ai_engine.hpp"
#include "directcut/media_engine.hpp"

#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

nlohmann::json fx_item_to_json(const ClipFxItem& item) {
    nlohmann::json pj = nlohmann::json::object();
    for (const auto& [k, v] : item.params) {
        pj[k] = round3(v);
    }
    return {
        {"id", item.id},
        {"kind", item.kind},
        {"enabled", item.enabled},
        {"intensity", round3(item.intensity)},
        {"params", pj}
    };
}

nlohmann::json keyframe_point_to_json(const KeyframePoint& pt) {
    nlohmann::json j = {
        {"time", round3(pt.time)},
        {"value", std::round(pt.value * 1000000.0) / 1000000.0},
        {"easing", pt.easing}
    };
    if (pt.handle_out.has_value()) {
        j["handle_out"] = nlohmann::json::array({(*pt.handle_out)[0], (*pt.handle_out)[1]});
    }
    if (pt.handle_in.has_value()) {
        j["handle_in"] = nlohmann::json::array({(*pt.handle_in)[0], (*pt.handle_in)[1]});
    }
    return j;
}

std::string normalize_easing_name(const std::string& raw) {
    const std::string s = to_lower(trim_str(raw));
    if (s.empty() || s == "linear") return "linear";
    if (s == "ease_in" || s == "easein") return "ease_in";
    if (s == "ease_out" || s == "easeout") return "ease_out";
    if (s == "ease_in_out" || s == "easeinout") return "ease_in_out";
    if (s == "bezier" || s == "cubic_bezier" || s == "cubicbezier") return "bezier";
    throw ToolError("easing must be linear, ease_in, ease_out, ease_in_out or bezier.");
}

std::optional<std::array<double, 2>> parse_handle_vec2(const nlohmann::json& obj, const char* snake_key, const char* camel_key) {
    const nlohmann::json* node = nullptr;
    if (obj.contains(snake_key)) node = &obj[snake_key];
    else if (obj.contains(camel_key)) node = &obj[camel_key];
    if (!node || node->is_null()) return std::nullopt;
    if (node->is_array() && node->size() >= 2 && (*node)[0].is_number() && (*node)[1].is_number()) {
        const double hx = (*node)[0].get<double>();
        const double hy = (*node)[1].get<double>();
        if (!std::isfinite(hx) || !std::isfinite(hy)) throw ToolError(std::string(snake_key) + " must contain finite numbers.");
        return std::array<double, 2>{
            std::clamp(hx, 0.0, 1.0),
            std::clamp(hy, -2.0, 3.0)
        };
    }
    if (node->is_object() && node->contains("x") && node->contains("y") && (*node)["x"].is_number() && (*node)["y"].is_number()) {
        const double hx = (*node)["x"].get<double>();
        const double hy = (*node)["y"].get<double>();
        if (!std::isfinite(hx) || !std::isfinite(hy)) throw ToolError(std::string(snake_key) + " must contain finite numbers.");
        return std::array<double, 2>{
            std::clamp(hx, 0.0, 1.0),
            std::clamp(hy, -2.0, 3.0)
        };
    }
    throw ToolError(std::string(snake_key) + " must be [x, y] or {x, y}.");
}

const Clip& find_clip_readonly_arg(const nlohmann::json& args, const Project& p) {
    if (!args.contains("clip_id") || !args["clip_id"].is_string()) {
        throw ToolError("clip_id is needed (see get_project).");
    }
    const std::string qu = to_upper(args["clip_id"].get<std::string>());
    for (const auto& c : p.clips) {
        if (to_upper(c.id) == qu) return c;
    }
    throw ToolError("No clip with id " + args["clip_id"].get<std::string>() + ". get_project has them.");
}

nlohmann::json multicam_group_to_json(const MulticamGroup& g) {
    nlohmann::json angles = nlohmann::json::array();
    for (const auto& a : g.angles) {
        angles.push_back({
            {"angle_index", a.angle_index},
            {"asset_id", a.asset_id},
            {"name", a.name},
            {"offset_sec", std::round(a.offset_sec * 10000.0) / 10000.0},
            {"confidence", round3(a.confidence)},
            {"muted", a.muted}
        });
    }
    return {
        {"id", g.id},
        {"name", g.name},
        {"sync_method", g.sync_method},
        {"angle_count", g.angles.size()},
        {"angles", angles}
    };
}

nlohmann::json safe_zone_to_json(const SafeZoneRect& z, size_t idx) {
    return {
        {"index", idx},
        {"x", std::round(z.x * 10000.0) / 10000.0},
        {"y", std::round(z.y * 10000.0) / 10000.0},
        {"w", std::round(z.w * 10000.0) / 10000.0},
        {"h", std::round(z.h * 10000.0) / 10000.0},
        {"width", std::round(z.w * 10000.0) / 10000.0},
        {"height", std::round(z.h * 10000.0) / 10000.0},
        {"area", std::round(z.area * 10000.0) / 10000.0},
        {"center_x", std::round(z.center_x * 10000.0) / 10000.0},
        {"center_y", std::round(z.center_y * 10000.0) / 10000.0},
        {"score", round3(z.score)},
        {"region", z.region},
        {"label", "#" + std::to_string(idx + 1) + " " + z.region}
    };
}

nlohmann::json build_fx_presets_catalog() {
    struct Def { const char* id; const char* cat; double def_int; const char* desc; };
    static const std::vector<Def> kDefs = {
        {"mosaic",              "stylize", 0.50, "Pixelation / mosaic block filter (params: blockSize or cell_size, region_x/y/w/h)"},
        {"gaussian_blur",       "blur",    0.45, "Separable-quality radial Gaussian blur (params: radius)"},
        {"magnifier",           "optics",  0.55, "Circular optical loupe magnifier (params: zoom, radius, cx, cy)"},
        {"luma_key",            "keying",  0.50, "Luminance key transparency cutout (params: threshold, feather, invert)"},
        {"handheld_shake",      "optics",  0.40, "Deterministic multi-octave organic camera shake (params: frequency, amplitude)"},
        {"tilt_shift",          "blur",    0.60, "Miniature tilt-shift selective focus band (params: focusY, bandWidth)"},
        {"glow",                "optics",  0.50, "Thresholded highlight bloom glow (params: threshold, radius)"},
        {"glitch",              "stylize", 0.50, "Digital scanline slice glitch & chroma shift (params: slices, jitter)"},
        {"rgb_split",           "stylize", 0.45, "Chromatic aberration RGB channel split (params: offset, angle)"},
        {"light_leak",          "film",    0.50, "Warm organic analog film light leak overlay (params: warmth, spread)"},
        {"film_grain",          "film",    0.35, "Deterministic midtone-weighted cinema grain (params: size, roughness)"},
        {"vignette",            "optics",  0.55, "Smooth optical lens corner darkening (params: radius, softness)"},
        {"duotone",             "stylize", 0.75, "Luminance-mapped two-tone gradient tint (params: hueShadow, hueHighlight)"},
        {"fisheye",             "optics",  0.50, "Barrel / fisheye lens optical distortion (params: curvature)"},
        {"clarity",             "optics",  0.45, "Midtone local micro-contrast clarity boost (params: radius)"},
        {"posterize",           "stylize", 0.55, "Discrete quantized posterization levels (params: levels)"},
        {"halation",            "film",    0.50, "Warm red-orange analog film highlight halation (params: threshold, spread)"},
        {"sharpen",             "optics",  0.40, "Edge-aware unsharp mask sharpening (params: radius)"},
        {"impact_shake",        "kinetic", 0.65, "High-impact punchy camera shock with RGB split (params: frequency, amplitude)"},
        {"camera_zoom_pulse",   "kinetic", 0.55, "Beat-synced rhythmic optical zoom breathing pulse (params: speed)"},
        {"earthquake",          "kinetic", 0.60, "Heavy dual-axis seismic shake & directional smear"},
        {"speed_lines",         "kinetic", 0.60, "Radial anime action speed lines around focal center"},
        {"vhs_tape",            "retro",   0.60, "Analog VHS tape tracking tear, scanline & chroma bleed"},
        {"crt_scanlines",       "retro",   0.55, "Retro phosphor RGB triad & horizontal CRT scanline grid (params: scanlines)"},
        {"old_film",            "retro",   0.60, "16mm aged film sepia flicker, vertical scratches & vignette"},
        {"sepia_vintage",       "retro",   0.65, "Warm archival silver-gelatin sepia tone"},
        {"polaroid_fade",       "retro",   0.60, "Lifted matte instant-film print with warm cast & edge rolloff"},
        {"bad_tv",              "retro",   0.60, "Distorted RF analog TV horizontal wave & static snow"},
        {"chromatic_pulse",     "kinetic", 0.55, "Radial edge chromatic aberration breathing pulse"},
        {"radial_blur",         "blur",    0.50, "Zoom-out spin-center radial motion blur"},
        {"directional_blur",    "blur",    0.50, "Linear motion streak blur along angle (params: angle)"},
        {"prism_refraction",    "optics",  0.55, "Glass prism multi-angle spectral RGB refraction split"},
        {"anamorphic_flare",    "optics",  0.60, "Widescreen cyan horizontal anamorphic highlight streak"},
        {"dreamy_soft",         "optics",  0.55, "Airy soft-focus Orton glow bloom"},
        {"lens_vignette_warm",  "film",    0.55, "Vintage warm-amber lens vignette & center lift"},
        {"mirror_kaleidoscope", "stylize", 0.70, "Radial geometric mirror kaleidoscope symmetry (params: segments)"},
        {"pixel_art",           "stylize", 0.65, "Quantized 16-bit retro pixel grid & reduced palette"},
        {"halftone_dots",       "stylize", 0.65, "Print-press circular halftone dot screening (params: dots)"},
        {"sketch_edges",        "stylize", 0.70, "Charcoal pencil contour line sketch over clean paper"},
        {"thermal_vision",      "stylize", 0.75, "Infrared thermal heatmap false-color palette"},
        {"night_vision",        "stylize", 0.75, "Phosphor green tactical night-vision scope with grain & mask"},
        {"neon_edges",          "stylize", 0.75, "Electric rainbow Sobel glowing edge outlines"},
        {"emboss",              "stylize", 0.65, "3D relief directional directional-light emboss"},
        {"solarize",            "stylize", 0.65, "Darkroom Sabattier tonal inversion solarization"}
    };
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& d : kDefs) {
        arr.push_back({
            {"id", d.id},
            {"category", d.cat},
            {"default_intensity", d.def_int},
            {"description", d.desc}
        });
    }
    return arr;
}

nlohmann::json build_named_layouts_catalog() {
    return nlohmann::json::array({
        {{"id", "split_2h"},       {"name", "2-Up Horizontal Split"}, {"min_clips", 2}, {"max_clips", 2}, {"description", "Side-by-side left/right 50/50 split with FlexCrop."}},
        {{"id", "split_2v"},       {"name", "2-Up Vertical Split"},   {"min_clips", 2}, {"max_clips", 2}, {"description", "Top/bottom 50/50 horizontal split with FlexCrop."}},
        {{"id", "pip_br"},         {"name", "PiP Bottom-Right"},      {"min_clips", 2}, {"max_clips", 2}, {"description", "Full-frame primary + rounded 32% inset bottom-right."}},
        {{"id", "pip_bl"},         {"name", "PiP Bottom-Left"},       {"min_clips", 2}, {"max_clips", 2}, {"description", "Full-frame primary + rounded 32% inset bottom-left."}},
        {{"id", "pip_tr"},         {"name", "PiP Top-Right"},         {"min_clips", 2}, {"max_clips", 2}, {"description", "Full-frame primary + rounded 32% inset top-right."}},
        {{"id", "pip_tl"},         {"name", "PiP Top-Left"},          {"min_clips", 2}, {"max_clips", 2}, {"description", "Full-frame primary + rounded 32% inset top-left."}},
        {{"id", "grid_2x2"},       {"name", "2x2 Quad Grid"},         {"min_clips", 2}, {"max_clips", 4}, {"description", "Four-corner quadrant 2x2 video grid."}},
        {{"id", "side_by_side_3"}, {"name", "3-Up Side by Side"},     {"min_clips", 2}, {"max_clips", 3}, {"description", "Three vertical columns side-by-side with FlexCrop."}}
    });
}

std::optional<RGBA> parse_color_flexible(const nlohmann::json& v) {
    if (v.is_string()) return parse_hex_color(v);
    if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
        return RGBA{
            std::clamp(v.value("r", 0.0), 0.0, 1.0),
            std::clamp(v.value("g", 0.0), 0.0, 1.0),
            std::clamp(v.value("b", 0.0), 0.0, 1.0),
            std::clamp(v.value("a", 1.0), 0.0, 1.0)
        };
    }
    return std::nullopt;
}

} // namespace

std::optional<nlohmann::json> McpEngine::dispatch_v200_tools_locked(
    const std::string& name,
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    (void)client_name;
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    auto mutate = [&](const std::function<void(Project&)>& fn) -> bool {
        const bool changed = active.mutate(fn);
        if (changed && !draft) meta.live_project_mutated = true;
        return changed;
    };

    // =========================================================================
    // 78. set_fx_stack — Manage 18 WGSL Per-Clip Visual FX Stack
    // =========================================================================
    if (name == "set_fx_stack") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list_presets" && action != "get" && action != "add" &&
            action != "update" && action != "remove" && action != "reorder" && action != "clear") {
            throw ToolError("action is list_presets, get, add, update, remove, reorder or clear.");
        }

        if (action == "list_presets") {
            const auto presets = build_fx_presets_catalog();
            return json_content({
                {"action", "list_presets"},
                {"count", presets.size()},
                {"presets", presets}
            });
        }

        const auto& c = (action == "get") ? find_clip_readonly_arg(args, p) : find_clip_arg(args, p);
        if (c.kind == ClipKind::Audio) {
            throw ToolError("Audio clips do not support visual FX stack.");
        }
        const std::string cid = c.id;

        auto stack_json_for = [&](const Project& cur) -> nlohmann::json {
            nlohmann::json arr = nlohmann::json::array();
            if (const auto* cl = cur.find_clip(cid); cl && cl->fx_stack.has_value()) {
                for (const auto& item : *cl->fx_stack) arr.push_back(fx_item_to_json(item));
            }
            return arr;
        };

        if (action == "get") {
            const auto st = stack_json_for(p);
            return json_content({
                {"action", "get"},
                {"clip_id", cid},
                {"count", st.size()},
                {"fx_stack", st}
            });
        }

        if (action == "clear") {
            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) cm->fx_stack.reset();
            });
            return json_content({
                {"action", "clear"},
                {"clip_id", cid},
                {"count", 0},
                {"fx_stack", nlohmann::json::array()}
            });
        }

        if (action == "add") {
            const std::string kind = to_lower(trim_str(args.value("kind", "")));
            if (!ClipFxItem::is_known_kind(kind)) {
                throw ToolError("Unknown FX kind '" + kind + "'. Call set_fx_stack(action:\"list_presets\") for all 18 valid kinds.");
            }
            ClipFxItem item;
            item.id = (args.contains("fx_id") && args["fx_id"].is_string() && !trim_str(args["fx_id"].get<std::string>()).empty())
                ? trim_str(args["fx_id"].get<std::string>())
                : generate_uuid();
            item.kind = kind;
            item.enabled = args.value("enabled", true);
            item.intensity = std::clamp(opt_num(args, "intensity").value_or(0.5), 0.0, 1.0);
            if (args.contains("params") && args["params"].is_object()) {
                for (auto it = args["params"].begin(); it != args["params"].end(); ++it) {
                    if (it.value().is_number()) item.params[it.key()] = it.value().get<double>();
                }
            }
            const std::string created_fx_id = item.id;
            const int insert_idx = args.contains("index") && args["index"].is_number_integer()
                ? args["index"].get<int>() : -1;

            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) {
                    if (!cm->fx_stack.has_value()) cm->fx_stack = std::vector<ClipFxItem>{};
                    auto& vec = *cm->fx_stack;
                    if (insert_idx >= 0 && static_cast<size_t>(insert_idx) < vec.size()) {
                        vec.insert(vec.begin() + insert_idx, item);
                    } else {
                        vec.push_back(item);
                    }
                }
            });
            const auto st = stack_json_for(active.project());
            return json_content({
                {"action", "add"},
                {"clip_id", cid},
                {"fx_id", created_fx_id},
                {"count", st.size()},
                {"fx_stack", st}
            });
        }

        if (action == "update") {
            const std::string fx_id = args.contains("fx_id") && args["fx_id"].is_string()
                ? trim_str(args["fx_id"].get<std::string>()) : "";
            const int idx_arg = args.contains("index") && args["index"].is_number_integer()
                ? args["index"].get<int>() : -1;
            if (fx_id.empty() && idx_arg < 0) {
                throw ToolError("Provide fx_id or index for set_fx_stack(update).");
            }
            if (args.contains("kind") && args["kind"].is_string()) {
                const std::string k = to_lower(trim_str(args["kind"].get<std::string>()));
                if (!ClipFxItem::is_known_kind(k)) throw ToolError("Unknown FX kind: " + k);
            }
            bool found = false;
            std::string updated_id;
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm || !cm->fx_stack.has_value()) return;
                auto& vec = *cm->fx_stack;
                ClipFxItem* target = nullptr;
                if (!fx_id.empty()) {
                    for (auto& it : vec) if (to_upper(it.id) == to_upper(fx_id)) { target = &it; break; }
                } else if (idx_arg >= 0 && static_cast<size_t>(idx_arg) < vec.size()) {
                    target = &vec[static_cast<size_t>(idx_arg)];
                }
                if (!target) return;
                found = true;
                updated_id = target->id;
                if (args.contains("kind") && args["kind"].is_string()) {
                    target->kind = to_lower(trim_str(args["kind"].get<std::string>()));
                }
                if (args.contains("enabled") && args["enabled"].is_boolean()) {
                    target->enabled = args["enabled"].get<bool>();
                }
                if (auto v = opt_num(args, "intensity")) {
                    target->intensity = std::clamp(*v, 0.0, 1.0);
                }
                if (args.contains("params") && args["params"].is_object()) {
                    if (args.value("replace_params", false)) target->params.clear();
                    for (auto it = args["params"].begin(); it != args["params"].end(); ++it) {
                        if (it.value().is_number()) target->params[it.key()] = it.value().get<double>();
                        else if (it.value().is_null()) target->params.erase(it.key());
                    }
                }
            });
            if (!found) throw ToolError("FX item not found on clip " + cid + ".");
            const auto st = stack_json_for(active.project());
            return json_content({
                {"action", "update"},
                {"clip_id", cid},
                {"fx_id", updated_id},
                {"count", st.size()},
                {"fx_stack", st}
            });
        }

        if (action == "remove") {
            const std::string fx_id = args.contains("fx_id") && args["fx_id"].is_string()
                ? trim_str(args["fx_id"].get<std::string>()) : "";
            const int idx_arg = args.contains("index") && args["index"].is_number_integer()
                ? args["index"].get<int>() : -1;
            if (fx_id.empty() && idx_arg < 0) {
                throw ToolError("Provide fx_id or index for set_fx_stack(remove).");
            }
            bool removed = false;
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm || !cm->fx_stack.has_value()) return;
                auto& vec = *cm->fx_stack;
                if (!fx_id.empty()) {
                    const size_t before = vec.size();
                    vec.erase(std::remove_if(vec.begin(), vec.end(), [&](const ClipFxItem& it) {
                        return to_upper(it.id) == to_upper(fx_id);
                    }), vec.end());
                    removed = (vec.size() < before);
                } else if (idx_arg >= 0 && static_cast<size_t>(idx_arg) < vec.size()) {
                    vec.erase(vec.begin() + idx_arg);
                    removed = true;
                }
                if (vec.empty()) cm->fx_stack.reset();
            });
            if (!removed) throw ToolError("FX item not found to remove on clip " + cid + ".");
            const auto st = stack_json_for(active.project());
            return json_content({
                {"action", "remove"},
                {"clip_id", cid},
                {"count", st.size()},
                {"fx_stack", st}
            });
        }

        // action == "reorder"
        if (!c.fx_stack.has_value() || c.fx_stack->size() < 2) {
            return json_content({
                {"action", "reorder"},
                {"clip_id", cid},
                {"count", c.fx_stack.has_value() ? c.fx_stack->size() : 0},
                {"fx_stack", stack_json_for(p)}
            });
        }
        if (args.contains("fx_ids") && args["fx_ids"].is_array()) {
            std::vector<std::string> order;
            for (const auto& j : args["fx_ids"]) {
                if (j.is_string()) order.push_back(to_upper(trim_str(j.get<std::string>())));
            }
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm || !cm->fx_stack.has_value()) return;
                const auto old = *cm->fx_stack;
                std::vector<ClipFxItem> next;
                std::unordered_set<std::string> used;
                for (const auto& want : order) {
                    for (const auto& item : old) {
                        if (to_upper(item.id) == want && used.insert(item.id).second) {
                            next.push_back(item);
                            break;
                        }
                    }
                }
                for (const auto& item : old) {
                    if (used.insert(item.id).second) next.push_back(item);
                }
                cm->fx_stack = std::move(next);
            });
        } else if (args.contains("from_index") && args["from_index"].is_number_integer() &&
                   args.contains("to_index") && args["to_index"].is_number_integer()) {
            const int from_i = args["from_index"].get<int>();
            const int to_i = args["to_index"].get<int>();
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm || !cm->fx_stack.has_value()) return;
                auto& vec = *cm->fx_stack;
                const int n = static_cast<int>(vec.size());
                if (from_i < 0 || from_i >= n || to_i < 0 || to_i >= n || from_i == to_i) return;
                ClipFxItem moving = std::move(vec[static_cast<size_t>(from_i)]);
                vec.erase(vec.begin() + from_i);
                vec.insert(vec.begin() + to_i, std::move(moving));
            });
        } else {
            throw ToolError("Provide fx_ids array or from_index & to_index for set_fx_stack(reorder).");
        }
        const auto st = stack_json_for(active.project());
        return json_content({
            {"action", "reorder"},
            {"clip_id", cid},
            {"count", st.size()},
            {"fx_stack", st}
        });
    }

    // =========================================================================
    // 79. manage_keyframes — 9-Property + Dynamic fx:*/mask:* Cubic Bezier Keyframes (de Casteljau)
    // =========================================================================
    if (name == "manage_keyframes") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "get" && action != "set" && action != "remove" &&
            action != "clear" && action != "evaluate") {
            throw ToolError("action is get, set, remove, clear or evaluate.");
        }

        const auto& c = (action == "get" || action == "evaluate") ? find_clip_readonly_arg(args, p) : find_clip_arg(args, p);
        const std::string cid = c.id;

        auto normalize_kf_prop = [](std::string raw) -> std::string {
            raw = trim_str(raw);
            if (raw.empty()) return "";
            if (raw.size() >= 3 && to_lower(raw.substr(0, 3)) == "fx:") {
                return "fx:" + raw.substr(3);
            }
            if (raw.size() >= 5 && to_lower(raw.substr(0, 5)) == "mask:") {
                const size_t dot = raw.find('.', 5);
                if (dot != std::string::npos) {
                    return "mask:" + raw.substr(5, dot - 5) + "." + to_lower(raw.substr(dot + 1));
                }
                return "mask:" + raw.substr(5);
            }
            return to_lower(raw);
        };

        std::string prop;
        if (args.contains("property") && args["property"].is_string()) {
            prop = normalize_kf_prop(args["property"].get<std::string>());
            if (!prop.empty() && !KeyframePoint::is_valid_property(prop)) {
                throw ToolError("Invalid property '" + prop + "'. Valid properties: x, y, scale, scale_x, scale_y, rotation, opacity, volume, blur, fx:<id>.<param>, mask:<id>.<field>.");
            }
        }

        auto kf_map_to_json = [&](const Project& cur, const std::string& filter_prop) -> nlohmann::json {
            nlohmann::json out = nlohmann::json::object();
            if (const auto* cl = cur.find_clip(cid); cl && cl->keyframes.has_value()) {
                for (const auto& [k, pts] : *cl->keyframes) {
                    if (!filter_prop.empty() && k != filter_prop) continue;
                    nlohmann::json arr = nlohmann::json::array();
                    for (const auto& pt : pts) arr.push_back(keyframe_point_to_json(pt));
                    out[k] = std::move(arr);
                }
            }
            return out;
        };

        if (action == "get") {
            return json_content({
                {"action", "get"},
                {"clip_id", cid},
                {"duration", round3(c.duration)},
                {"valid_properties", KeyframePoint::valid_properties()},
                {"keyframes", kf_map_to_json(p, prop)}
            });
        }

        if (action == "evaluate") {
            std::vector<std::string> props;
            if (!prop.empty()) {
                props.push_back(prop);
            } else if (c.keyframes.has_value() && !c.keyframes->empty()) {
                for (const auto& [k, _] : *c.keyframes) props.push_back(k);
            } else {
                props = KeyframePoint::valid_properties();
            }

            if (args.contains("times") && args["times"].is_array() && !args["times"].empty()) {
                nlohmann::json samples = nlohmann::json::array();
                for (const auto& tj : args["times"]) {
                    if (!tj.is_number()) continue;
                    const double t = tj.get<double>();
                    nlohmann::json vals = nlohmann::json::object();
                    for (const auto& pk : props) {
                        const double fb = default_clip_property_value(c, pk);
                        vals[pk] = evaluate_clip_keyframe(c, pk, t, fb);
                    }
                    samples.push_back({{"time", round3(t)}, {"values", vals}});
                }
                return json_content({
                    {"action", "evaluate"},
                    {"clip_id", cid},
                    {"samples", samples}
                });
            }

            const double t = opt_num(args, "time").value_or(std::clamp((draft ? draft->playhead : playhead_load()) - c.start, 0.0, c.duration));
            nlohmann::json vals = nlohmann::json::object();
            for (const auto& pk : props) {
                const double fb = default_clip_property_value(c, pk);
                vals[pk] = evaluate_clip_keyframe(c, pk, t, fb);
            }
            nlohmann::json resp = {
                {"action", "evaluate"},
                {"clip_id", cid},
                {"time", round3(t)},
                {"values", vals}
            };
            if (props.size() == 1) resp["value"] = vals[props[0]];
            return json_content(resp);
        }

        if (action == "clear") {
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm || !cm->keyframes.has_value()) return;
                if (prop.empty()) {
                    cm->keyframes.reset();
                } else {
                    cm->keyframes->erase(prop);
                    if (cm->keyframes->empty()) cm->keyframes.reset();
                }
            });
            return json_content({
                {"action", "clear"},
                {"clip_id", cid},
                {"property", prop},
                {"keyframes", kf_map_to_json(active.project(), "")}
            });
        }

        if (prop.empty()) {
            throw ToolError("property (x|y|scale|scale_x|scale_y|rotation|opacity|volume|blur|fx:<id>.<param>|mask:<id>.<field>) is required for manage_keyframes(" + action + ").");
        }

        if (action == "set") {
            std::vector<KeyframePoint> pts;
            auto parse_pt = [&](const nlohmann::json& obj) -> KeyframePoint {
                if (!obj.is_object() || !obj.contains("time") || !obj["time"].is_number() ||
                    !obj.contains("value") || !obj["value"].is_number()) {
                    throw ToolError("Each keyframe point requires numeric time and value.");
                }
                const double raw_t = obj["time"].get<double>();
                const double raw_v = obj["value"].get<double>();
                if (!std::isfinite(raw_t) || !std::isfinite(raw_v)) {
                    throw ToolError("Keyframe time and value must be finite numbers.");
                }
                KeyframePoint pt;
                pt.time = std::clamp(raw_t, 0.0, std::max(0.0, c.duration));
                pt.value = (prop == "volume") ? std::clamp(raw_v, -60.0, 24.0) : raw_v;
                pt.easing = obj.contains("easing") && obj["easing"].is_string()
                    ? normalize_easing_name(obj["easing"].get<std::string>())
                    : "linear";
                pt.handle_out = parse_handle_vec2(obj, "handle_out", "handleOut");
                pt.handle_in = parse_handle_vec2(obj, "handle_in", "handleIn");
                if ((pt.handle_out.has_value() || pt.handle_in.has_value()) && !obj.contains("easing")) {
                    pt.easing = "bezier";
                }
                return pt;
            };

            if (args.contains("points") && args["points"].is_array() && !args["points"].empty()) {
                for (const auto& pj : args["points"]) pts.push_back(parse_pt(pj));
            } else {
                pts.push_back(parse_pt(args));
            }

            const bool replace_track = args.value("replace", false);
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm) return;
                if (!cm->keyframes.has_value()) cm->keyframes = std::map<std::string, std::vector<KeyframePoint>>{};
                auto& track = (*cm->keyframes)[prop];
                if (replace_track) track.clear();
                for (const auto& pt : pts) {
                    upsert_keyframe_point(track, pt);
                }
            });

            const auto kfj = kf_map_to_json(active.project(), prop);
            return json_content({
                {"action", "set"},
                {"clip_id", cid},
                {"property", prop},
                {"point_count", kfj.contains(prop) ? kfj[prop].size() : 0},
                {"keyframes", kfj}
            });
        }

        // action == "remove"
        const auto time_opt = opt_num(args, "time");
        const int idx_arg = args.contains("index") && args["index"].is_number_integer()
            ? args["index"].get<int>() : -1;
        if (!time_opt.has_value() && idx_arg < 0) {
            throw ToolError("Provide time or index for manage_keyframes(remove).");
        }
        const double tol = std::clamp(opt_num(args, "tolerance").value_or(0.02), 1e-4, 2.0);
        size_t removed_cnt = 0;
        mutate([&](Project& q) {
            auto* cm = q.find_clip_mut(cid);
            if (!cm || !cm->keyframes.has_value()) return;
            auto it = cm->keyframes->find(prop);
            if (it == cm->keyframes->end()) return;
            if (time_opt.has_value()) {
                removed_cnt = remove_keyframe_at(it->second, *time_opt, tol);
            } else if (idx_arg >= 0 && static_cast<size_t>(idx_arg) < it->second.size()) {
                it->second.erase(it->second.begin() + idx_arg);
                removed_cnt = 1;
            }
            if (it->second.empty()) cm->keyframes->erase(it);
            if (cm->keyframes->empty()) cm->keyframes.reset();
        });
        return json_content({
            {"action", "remove"},
            {"clip_id", cid},
            {"property", prop},
            {"removed", removed_cnt},
            {"keyframes", kf_map_to_json(active.project(), prop)}
        });
    }

    // =========================================================================
    // 80. apply_layout_and_reframe — FlexCrop, BgFill, 8 Named Layouts, Pixel Slot & Auto-Reframe
    // =========================================================================
    if (name == "apply_layout_and_reframe") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list_layouts" && action != "set_flex_crop" && action != "set_background_fill" &&
            action != "apply_named_layout" && action != "auto_reframe" && action != "set_pixel_slot") {
            throw ToolError("action is list_layouts, set_flex_crop, set_background_fill, apply_named_layout, auto_reframe or set_pixel_slot.");
        }

        if (action == "set_pixel_slot") {
            const auto& c = find_clip_arg(args, p);
            if (!c.is_transformable()) throw ToolError("set_pixel_slot applies to video, image or solid clips.");
            const std::string cid = c.id;

            PixelSlotSpec spec;
            spec.shape = to_lower(trim_str(args.value("shape", "rect")));
            if (spec.shape != "rect" && spec.shape != "circle" && spec.shape != "rounded") {
                throw ToolError("shape for set_pixel_slot must be rect, circle or rounded.");
            }
            spec.x = opt_num(args, "x").value_or(0.0);
            spec.y = opt_num(args, "y").value_or(0.0);
            spec.width = opt_num(args, "width").value_or(spec.shape == "circle" ? 320.0 : static_cast<double>(p.width));
            spec.height = (spec.shape == "circle")
                ? spec.width
                : opt_num(args, "height").value_or(static_cast<double>(p.height));
            spec.corner_radius = opt_num(args, "corner_radius")
                .value_or(opt_num(args, "cornerRadius").value_or(spec.shape == "rounded" ? 0.08 : 0.0));
            spec.focus_y = opt_num(args, "focus_y").value_or(opt_num(args, "focusY").value_or(0.35));

            double src_w = static_cast<double>(p.width);
            double src_h = static_cast<double>(p.height);
            if (c.asset_id.has_value()) {
                if (const auto* ast = p.find_asset(*c.asset_id)) {
                    if (ast->width > 0 && ast->height > 0) {
                        src_w = static_cast<double>(ast->width);
                        src_h = static_cast<double>(ast->height);
                    }
                }
            }

            const PixelSlotPlacement pl = compute_pixel_slot_placement(
                static_cast<double>(p.width),
                static_cast<double>(p.height),
                src_w,
                src_h,
                spec
            );

            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) {
                    cm->transform = pl.transform;
                    if (pl.flex_crop.is_identity()) {
                        cm->flex_crop.reset();
                    } else {
                        cm->flex_crop = pl.flex_crop;
                    }
                }
            });

            return json_content({
                {"action", "set_pixel_slot"},
                {"clip_id", cid},
                {"shape", spec.shape},
                {"source_size", {{"width", src_w}, {"height", src_h}}},
                {"canvas_size", {{"width", p.width}, {"height", p.height}}},
                {"requested", {
                    {"x", round3(spec.x)}, {"y", round3(spec.y)},
                    {"width", round3(spec.width)}, {"height", round3(spec.height)},
                    {"corner_radius", round3(spec.corner_radius)}, {"focus_y", round3(spec.focus_y)}
                }},
                {"actual_rect", {
                    {"x", round3(pl.actual_x)}, {"y", round3(pl.actual_y)},
                    {"width", round3(pl.actual_width)}, {"height", round3(pl.actual_height)}
                }},
                {"transform", {
                    {"scale", round3(pl.transform.scale)},
                    {"scale_x", round3(pl.transform.scale_x)},
                    {"scale_y", round3(pl.transform.scale_y)},
                    {"x", round3(pl.transform.x)},
                    {"y", round3(pl.transform.y)}
                }},
                {"flex_crop", pl.flex_crop.is_identity() ? nlohmann::json(nullptr) : nlohmann::json{
                    {"top", round3(pl.flex_crop.top)}, {"bottom", round3(pl.flex_crop.bottom)},
                    {"left", round3(pl.flex_crop.left)}, {"right", round3(pl.flex_crop.right)},
                    {"corner_radius", round3(pl.flex_crop.corner_radius)}
                }}
            });
        }

        if (action == "list_layouts") {
            const auto layouts = build_named_layouts_catalog();
            return json_content({
                {"action", "list_layouts"},
                {"count", layouts.size()},
                {"layouts", layouts}
            });
        }

        if (action == "set_flex_crop") {
            const auto& c = find_clip_arg(args, p);
            if (!c.is_transformable()) throw ToolError("FlexCrop applies to video, image or solid clips.");
            const std::string cid = c.id;
            FlexCrop fc = args.value("reset", false) ? FlexCrop{} : c.flex_crop.value_or(FlexCrop{});
            if (auto v = opt_num(args, "top")) fc.top = std::clamp(*v, 0.0, 0.49);
            if (auto v = opt_num(args, "bottom")) fc.bottom = std::clamp(*v, 0.0, 0.49);
            if (auto v = opt_num(args, "left")) fc.left = std::clamp(*v, 0.0, 0.49);
            if (auto v = opt_num(args, "right")) fc.right = std::clamp(*v, 0.0, 0.49);
            if (auto v = opt_num(args, "corner_radius")) fc.corner_radius = std::clamp(*v, 0.0, 0.5);
            else if (auto v2 = opt_num(args, "cornerRadius")) fc.corner_radius = std::clamp(*v2, 0.0, 0.5);
            if (fc.left + fc.right >= 0.98) {
                const double s = 0.96 / (fc.left + fc.right);
                fc.left *= s;
                fc.right *= s;
            }
            if (fc.top + fc.bottom >= 0.98) {
                const double s = 0.96 / (fc.top + fc.bottom);
                fc.top *= s;
                fc.bottom *= s;
            }
            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) {
                    if (fc.is_identity()) cm->flex_crop.reset();
                    else cm->flex_crop = fc;
                }
            });
            return json_content({
                {"action", "set_flex_crop"},
                {"clip_id", cid},
                {"flex_crop", fc.is_identity() ? nlohmann::json(nullptr) : nlohmann::json{
                    {"top", round3(fc.top)}, {"bottom", round3(fc.bottom)},
                    {"left", round3(fc.left)}, {"right", round3(fc.right)},
                    {"corner_radius", round3(fc.corner_radius)}
                }}
            });
        }

        if (action == "set_background_fill") {
            const auto& c = find_clip_arg(args, p);
            if (!c.is_transformable()) throw ToolError("BackgroundFill applies to video, image or solid clips.");
            const std::string cid = c.id;
            BackgroundFill bf = c.background_fill.value_or(BackgroundFill{});
            if (args.contains("mode") && args["mode"].is_string()) {
                const std::string m = to_lower(trim_str(args["mode"].get<std::string>()));
                if (m != "none" && m != "blur" && m != "solid") {
                    throw ToolError("mode is none, blur or solid.");
                }
                bf.mode = m;
            }
            if (auto v = opt_num(args, "blur_radius")) bf.blur_radius = std::clamp(*v, 1.0, 120.0);
            else if (auto v2 = opt_num(args, "blurRadius")) bf.blur_radius = std::clamp(*v2, 1.0, 120.0);
            if (auto v = opt_num(args, "dim")) bf.dim = std::clamp(*v, 0.0, 1.0);
            if (args.contains("color")) {
                if (auto col = parse_color_flexible(args["color"])) bf.color = *col;
            }
            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) {
                    if (!bf.is_active()) cm->background_fill.reset();
                    else cm->background_fill = bf;
                }
            });
            return json_content({
                {"action", "set_background_fill"},
                {"clip_id", cid},
                {"background_fill", !bf.is_active() ? nlohmann::json(nullptr) : nlohmann::json{
                    {"mode", bf.mode},
                    {"blur_radius", round3(bf.blur_radius)},
                    {"dim", round3(bf.dim)},
                    {"color", rgba_to_hex(bf.color)}
                }}
            });
        }

        if (action == "apply_named_layout") {
            const std::string layout = to_lower(trim_str(args.value("layout", "")));
            static const std::set<std::string> kValidLayouts = {
                "split_2h", "split_2v", "pip_br", "pip_bl", "pip_tr", "pip_tl", "grid_2x2", "side_by_side_3"
            };
            if (!kValidLayouts.count(layout)) {
                throw ToolError("layout must be split_2h, split_2v, pip_br, pip_bl, pip_tr, pip_tl, grid_2x2 or side_by_side_3.");
            }
            const size_t max_slots = (layout == "grid_2x2") ? 4 : (layout == "side_by_side_3" ? 3 : 2);

            std::vector<std::string> targets;
            if (args.contains("clip_ids") && args["clip_ids"].is_array() && !args["clip_ids"].empty()) {
                for (const auto& j : args["clip_ids"]) {
                    if (!j.is_string()) continue;
                    const std::string qu = to_upper(j.get<std::string>());
                    for (const auto& cl : p.clips) {
                        if (to_upper(cl.id) == qu && cl.is_transformable() && !p.is_track_locked(cl.track_id)) {
                            targets.push_back(cl.id);
                            break;
                        }
                    }
                }
            } else {
                const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
                // Collect active transformable clips at `t` ordered from lower video track (V1) to upper (Vn).
                std::vector<std::pair<int, std::string>> active_clips;
                for (size_t ti = 0; ti < p.video_tracks.size(); ++ti) {
                    if (p.video_tracks[ti].locked) continue;
                    const std::string& tid = p.video_tracks[ti].id;
                    for (const auto& cl : p.clips) {
                        if (cl.track_id == tid && cl.is_transformable() &&
                            t >= cl.start - 0.05 && t <= cl.end() + 0.05) {
                            active_clips.emplace_back(static_cast<int>(ti), cl.id);
                            break;
                        }
                    }
                }
                if (active_clips.empty()) {
                    for (const auto& cl : p.clips) {
                        if (cl.is_transformable() && !p.is_track_locked(cl.track_id)) {
                            targets.push_back(cl.id);
                            if (targets.size() >= max_slots) break;
                        }
                    }
                } else {
                    for (const auto& [_, id] : active_clips) {
                        targets.push_back(id);
                        if (targets.size() >= max_slots) break;
                    }
                }
            }
            if (targets.empty()) {
                throw ToolError("No unlocked video/image/solid clips found for layout " + layout + ".");
            }
            if (targets.size() > max_slots) targets.resize(max_slots);

            struct SlotSpec {
                ClipTransform tf;
                std::optional<FlexCrop> crop;
            };
            auto slot_for = [&](size_t idx) -> SlotSpec {
                SlotSpec s;
                if (layout == "split_2h") {
                    s.tf.scale = 1.0;
                    s.tf.x = (idx == 0) ? -0.25 : 0.25;
                    s.tf.y = 0.0;
                    s.crop = FlexCrop{0.0, 0.0, 0.25, 0.25, 0.0};
                } else if (layout == "split_2v") {
                    s.tf.scale = 1.0;
                    s.tf.x = 0.0;
                    s.tf.y = (idx == 0) ? -0.25 : 0.25;
                    s.crop = FlexCrop{0.25, 0.25, 0.0, 0.0, 0.0};
                } else if (layout == "pip_br" || layout == "pip_bl" || layout == "pip_tr" || layout == "pip_tl") {
                    if (idx == 0) {
                        s.tf = ClipTransform{};
                        s.crop = std::nullopt;
                    } else {
                        s.tf.scale = 0.32;
                        const bool is_right = (layout == "pip_br" || layout == "pip_tr");
                        const bool is_bottom = (layout == "pip_br" || layout == "pip_bl");
                        s.tf.x = is_right ? 0.30 : -0.30;
                        s.tf.y = is_bottom ? 0.28 : -0.28;
                        s.crop = FlexCrop{0.0, 0.0, 0.0, 0.0, 0.06};
                    }
                } else if (layout == "grid_2x2") {
                    static constexpr double kX[4] = {-0.25, 0.25, -0.25, 0.25};
                    static constexpr double kY[4] = {-0.25, -0.25, 0.25, 0.25};
                    const size_t k = std::min<size_t>(idx, 3);
                    s.tf.scale = 0.5;
                    s.tf.x = kX[k];
                    s.tf.y = kY[k];
                    s.crop = std::nullopt;
                } else { // side_by_side_3
                    static constexpr double kX[3] = {-1.0 / 3.0, 0.0, 1.0 / 3.0};
                    const size_t k = std::min<size_t>(idx, 2);
                    s.tf.scale = 1.0;
                    s.tf.x = kX[k];
                    s.tf.y = 0.0;
                    s.crop = FlexCrop{0.0, 0.0, 1.0 / 3.0, 1.0 / 3.0, 0.0};
                }
                return s;
            };

            mutate([&](Project& q) {
                for (size_t i = 0; i < targets.size(); ++i) {
                    if (auto* cm = q.find_clip_mut(targets[i])) {
                        const auto sp = slot_for(i);
                        if (sp.tf.is_identity()) cm->transform.reset();
                        else cm->transform = sp.tf;
                        cm->flex_crop = sp.crop;
                    }
                }
            });

            nlohmann::json applied_clips = nlohmann::json::array();
            const Project& cur = active.project();
            for (const auto& tid : targets) {
                if (const auto* cl = cur.find_clip(tid)) applied_clips.push_back(clip_to_mcp_json_locked(*cl, cur));
            }
            return json_content({
                {"action", "apply_named_layout"},
                {"layout", layout},
                {"applied_count", targets.size()},
                {"clip_ids", targets},
                {"clips", applied_clips}
            });
        }

        // action == "auto_reframe"
        const auto& c = find_clip_arg(args, p);
        if (!c.is_transformable()) throw ToolError("auto_reframe applies to video or image clips.");
        const std::string cid = c.id;
        double target_aspect = 9.0 / 16.0;
        if (auto ta = opt_num(args, "target_aspect")) {
            target_aspect = std::clamp(*ta, 0.25, 4.0);
        } else if (args.contains("shape") && args["shape"].is_string()) {
            const std::string sh = to_lower(trim_str(args["shape"].get<std::string>()));
            if (sh == "square" || sh == "1:1") target_aspect = 1.0;
            else if (sh == "portrait" || sh == "4:5") target_aspect = 0.8;
            else if (sh == "landscape" || sh == "16:9") target_aspect = 16.0 / 9.0;
            else target_aspect = 9.0 / 16.0;
        }
        const double step_sec = std::clamp(opt_num(args, "sample_step_sec").value_or(0.5), 0.1, 5.0);
        const double ema_alpha = std::clamp(opt_num(args, "ema_alpha").value_or(0.30), 0.05, 1.0);
        const bool dry_run = args.value("dry_run", false);

        const auto res = compute_auto_reframe_keyframes(p, c, decoders_, target_aspect, step_sec, ema_alpha);
        if (!res.ok) throw ToolError("auto_reframe failed: " + res.error);

        if (!dry_run) {
            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(cid);
                if (!cm) return;
                if (!cm->keyframes.has_value()) cm->keyframes = std::map<std::string, std::vector<KeyframePoint>>{};
                (*cm->keyframes)["x"] = res.x_keyframes;
                (*cm->keyframes)["y"] = res.y_keyframes;
                if (res.recommended_scale > 1.01) {
                    ClipTransform tf = cm->transform.value_or(ClipTransform{});
                    tf.scale = std::max(tf.scale, res.recommended_scale);
                    cm->transform = tf;
                }
            });
        }

        nlohmann::json xj = nlohmann::json::array();
        nlohmann::json yj = nlohmann::json::array();
        for (const auto& kp : res.x_keyframes) xj.push_back(keyframe_point_to_json(kp));
        for (const auto& kp : res.y_keyframes) yj.push_back(keyframe_point_to_json(kp));
        return json_content({
            {"action", "auto_reframe"},
            {"clip_id", cid},
            {"method", res.method},
            {"target_aspect", round3(res.target_aspect)},
            {"recommended_scale", round3(res.recommended_scale)},
            {"samples_analyzed", res.samples_analyzed},
            {"applied", !dry_run},
            {"x_keyframes", xj},
            {"y_keyframes", yj}
        });
    }

    // =========================================================================
    // 81. track_and_safe_zones — 18x32 Safe Zones, Face Avoidance & NCC Tracker
    // =========================================================================
    if (name == "track_and_safe_zones") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "analyze_safe_zones" && action != "apply_caption_avoidance" &&
            action != "place_in_safe_zone" && action != "track_object") {
            throw ToolError("action is analyze_safe_zones, apply_caption_avoidance, place_in_safe_zone or track_object.");
        }

        auto render_analysis_frame = [&](double t, uint32_t& out_w, uint32_t& out_h) -> std::vector<uint8_t> {
            const double aspect = static_cast<double>(std::max(1, p.width)) / static_cast<double>(std::max(1, p.height));
            if (aspect >= 1.0) {
                out_w = 480;
                out_h = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(480.0 / aspect)) / 2) * 2);
            } else {
                out_h = 480;
                out_w = std::max<uint32_t>(2, (static_cast<uint32_t>(std::lround(480.0 * aspect)) / 2) * 2);
            }
            return render_project_frame(p, t, out_w, out_h, decoders_, gpu_);
        };

        auto parse_extra_boxes = [&]() -> std::vector<FaceBox> {
            std::vector<FaceBox> out;
            if (args.contains("extra_occupied") && args["extra_occupied"].is_array()) {
                for (const auto& bj : args["extra_occupied"]) {
                    if (!bj.is_object()) continue;
                    FaceBox fb;
                    fb.x = std::clamp(bj.value("x", 0.0), 0.0, 1.0);
                    fb.y = std::clamp(bj.value("y", 0.0), 0.0, 1.0);
                    fb.w = std::clamp(bj.value("w", bj.value("width", 0.1)), 0.01, 1.0);
                    fb.h = std::clamp(bj.value("h", bj.value("height", 0.1)), 0.01, 1.0);
                    fb.score = bj.value("score", 1.0);
                    out.push_back(fb);
                }
            }
            return out;
        };

        if (action == "analyze_safe_zones") {
            const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
            uint32_t w = 0, h = 0;
            const auto rgba = render_analysis_frame(t, w, h);
            const auto extra = parse_extra_boxes();
            const bool include_clutter = args.value("include_saliency_clutter", true);
            const auto analysis = analyze_frame_safe_zones(rgba.data(), w, h, extra, include_clutter);

            nlohmann::json zones_j = nlohmann::json::array();
            for (size_t i = 0; i < analysis.top_zones.size(); ++i) {
                zones_j.push_back(safe_zone_to_json(analysis.top_zones[i], i));
            }
            nlohmann::json occ_j = nlohmann::json::array();
            for (const auto& fb : analysis.occupied_boxes) {
                occ_j.push_back({
                    {"x", round3(fb.x)}, {"y", round3(fb.y)},
                    {"w", round3(fb.w)}, {"h", round3(fb.h)},
                    {"score", round3(fb.score)}
                });
            }
            const auto cap_plan = plan_caption_avoidance(
                analysis,
                p.captions.has_value() ? p.captions->style.y : 0.78
            );
            return json_content({
                {"action", "analyze_safe_zones"},
                {"time", round3(t)},
                {"grid_rows", SafeZoneAnalysis::kGridRows},
                {"grid_cols", SafeZoneAnalysis::kGridCols},
                {"occupied_boxes", occ_j},
                {"safe_zones", zones_j},
                {"top_zones", zones_j},
                {"caption_avoidance", {
                    {"recommended_y", round3(cap_plan.recommended_y)},
                    {"recommended_anchor", cap_plan.recommended_anchor},
                    {"moved", cap_plan.moved},
                    {"reason", cap_plan.reason}
                }}
            });
        }

        if (action == "apply_caption_avoidance") {
            const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
            uint32_t w = 0, h = 0;
            const auto rgba = render_analysis_frame(t, w, h);
            const auto extra = parse_extra_boxes();
            const auto analysis = analyze_frame_safe_zones(rgba.data(), w, h, extra, args.value("include_saliency_clutter", true));
            const double cur_y = p.captions.has_value() ? p.captions->style.y : 0.78;
            const auto plan = plan_caption_avoidance(analysis, cur_y);
            const bool dry_run = args.value("dry_run", false);

            if (!dry_run) {
                mutate([&](Project& q) {
                    if (!q.captions.has_value()) q.captions = CaptionTrack{};
                    q.captions->style.y = std::clamp(plan.recommended_y, 0.10, 0.95);
                    q.captions->style.anchor = plan.recommended_anchor;
                });
            }

            nlohmann::json zones_j = nlohmann::json::array();
            for (size_t i = 0; i < analysis.top_zones.size(); ++i) {
                zones_j.push_back(safe_zone_to_json(analysis.top_zones[i], i));
            }
            return json_content({
                {"action", "apply_caption_avoidance"},
                {"time", round3(t)},
                {"applied", !dry_run},
                {"previous_y", round3(cur_y)},
                {"recommended_y", round3(plan.recommended_y)},
                {"recommended_anchor", plan.recommended_anchor},
                {"moved", plan.moved},
                {"reason", plan.reason},
                {"safe_zones", zones_j}
            });
        }

        if (action == "place_in_safe_zone") {
            const bool dry_run = args.value("dry_run", false);
            const auto& c = dry_run ? find_clip_readonly_arg(args, p) : find_clip_arg(args, p);
            if (c.kind == ClipKind::Audio) throw ToolError("Audio clips cannot be placed in a visual safe zone.");
            const std::string cid = c.id;
            const double t = opt_num(args, "time").value_or(std::clamp(draft ? draft->playhead : playhead_load(), c.start, std::max(c.start, c.end() - 0.01)));
            uint32_t w = 0, h = 0;
            const auto rgba = render_analysis_frame(t, w, h);
            const auto extra = parse_extra_boxes();
            const auto analysis = analyze_frame_safe_zones(rgba.data(), w, h, extra, args.value("include_saliency_clutter", true));
            if (analysis.top_zones.empty()) throw ToolError("No safe zones available on current frame.");
            const size_t zidx = std::min<size_t>(
                static_cast<size_t>(std::max(0, args.value("zone_index", 0))),
                analysis.top_zones.size() - 1
            );
            const auto& zone = analysis.top_zones[zidx];
            const double target_x = (c.kind == ClipKind::Text) ? std::clamp(zone.center_x, 0.05, 0.95) : std::clamp(zone.center_x - 0.5, -0.5, 0.5);
            const double target_y = (c.kind == ClipKind::Text) ? std::clamp(zone.center_y, 0.05, 0.95) : std::clamp(zone.center_y - 0.5, -0.5, 0.5);

            if (!dry_run) {
                mutate([&](Project& q) {
                    auto* cm = q.find_clip_mut(cid);
                    if (!cm) return;
                    if (cm->kind == ClipKind::Text) {
                        cm->text.x = target_x;
                        cm->text.y = target_y;
                    } else {
                        ClipTransform tf = cm->transform.value_or(ClipTransform{});
                        tf.x = target_x;
                        tf.y = target_y;
                        cm->transform = tf;
                    }
                });
            }
            return json_content({
                {"action", "place_in_safe_zone"},
                {"clip_id", cid},
                {"time", round3(t)},
                {"applied", !dry_run},
                {"zone_index", zidx},
                {"target_position", {{"x", round3(target_x)}, {"y", round3(target_y)}}},
                {"zone", safe_zone_to_json(zone, zidx)}
            });
        }

        // action == "track_object"
        const bool dry_run = args.value("dry_run", false);
        const auto& c = dry_run ? find_clip_readonly_arg(args, p) : find_clip_arg(args, p);
        if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) {
            throw ToolError("track_object requires a video or image clip.");
        }
        const std::string cid = c.id;
        double init_cx = opt_num(args, "init_cx").value_or(opt_num(args, "x").value_or(-1.0));
        double init_cy = opt_num(args, "init_cy").value_or(opt_num(args, "y").value_or(-1.0));
        const double box_w = std::clamp(opt_num(args, "box_w").value_or(opt_num(args, "w").value_or(0.18)), 0.04, 0.80);
        const double box_h = std::clamp(opt_num(args, "box_h").value_or(opt_num(args, "h").value_or(0.18)), 0.04, 0.80);
        const double step_sec = std::clamp(opt_num(args, "step_sec").value_or(0.20), 0.04, 2.0);
        const double start_off = std::clamp(
            opt_num(args, "start_offset").value_or(
                opt_num(args, "time").has_value() ? std::clamp(*opt_num(args, "time") - c.start, 0.0, std::max(0.0, c.duration - 0.05)) : 0.0
            ),
            0.0,
            std::max(0.0, c.duration - 0.01)
        );
        const double dur_sec = opt_num(args, "duration").value_or(-1.0);

        // If caller omitted explicit init_cx/init_cy (e.g. one-click UI button), auto-detect salient subject centroid.
        if (init_cx < 0.0 || init_cy < 0.0) {
            uint32_t rw = 0, rh = 0;
            const auto rgba0 = render_analysis_frame(c.start + start_off, rw, rh);
            const auto [auto_x, auto_y] = estimate_frame_subject_centroid(rgba0.data(), rw, rh);
            if (init_cx < 0.0) init_cx = auto_x;
            if (init_cy < 0.0) init_cy = auto_y;
        }
        init_cx = std::clamp(init_cx, 0.05, 0.95);
        init_cy = std::clamp(init_cy, 0.05, 0.95);

        const auto tr = track_object_in_clip(p, c, decoders_, init_cx, init_cy, box_w, box_h, step_sec, start_off, dur_sec);
        if (!tr.ok) throw ToolError("track_object failed: " + tr.error);

        const std::string apply_to_raw = args.contains("apply_to_clip_id") && args["apply_to_clip_id"].is_string()
            ? trim_str(args["apply_to_clip_id"].get<std::string>()) : "";
        const bool apply_kf = !dry_run && args.value("apply_keyframes", true);

        std::string bound_clip_id;
        if (apply_kf && !tr.points.empty()) {
            std::string target_id = cid;
            bool follow_mode = false;
            if (!apply_to_raw.empty()) {
                const std::string qu = to_upper(apply_to_raw);
                const Clip* dst = nullptr;
                for (const auto& cl : p.clips) {
                    if (to_upper(cl.id) == qu) { dst = &cl; break; }
                }
                if (!dst) throw ToolError("No apply_to_clip_id found: " + apply_to_raw);
                if (p.is_track_locked(dst->track_id)) throw ToolError("Target apply_to_clip_id is on a locked track.");
                target_id = dst->id;
                follow_mode = true;
            }
            const std::string mode_str = to_lower(trim_str(args.value("mode", follow_mode ? "follow" : "center")));
            const bool is_follow = (mode_str == "follow");

            mutate([&](Project& q) {
                auto* cm = q.find_clip_mut(target_id);
                if (!cm) return;
                if (!cm->keyframes.has_value()) cm->keyframes = std::map<std::string, std::vector<KeyframePoint>>{};
                std::vector<KeyframePoint> xpts;
                std::vector<KeyframePoint> ypts;
                xpts.reserve(tr.points.size());
                ypts.reserve(tr.points.size());
                for (const auto& pt : tr.points) {
                    const double timeline_t = c.start + pt.time;
                    const double local_t = std::clamp(timeline_t - cm->start, 0.0, cm->duration);
                    const double vx = is_follow ? (pt.cx - 0.5) : (0.5 - pt.cx);
                    const double vy = is_follow ? (pt.cy - 0.5) : (0.5 - pt.cy);
                    upsert_keyframe_point(xpts, KeyframePoint{local_t, std::clamp(vx, -1.0, 1.0), "linear", std::nullopt, std::nullopt});
                    upsert_keyframe_point(ypts, KeyframePoint{local_t, std::clamp(vy, -1.0, 1.0), "linear", std::nullopt, std::nullopt});
                }
                (*cm->keyframes)["x"] = std::move(xpts);
                (*cm->keyframes)["y"] = std::move(ypts);
                bound_clip_id = cm->id;
            });
        }

        nlohmann::json pts_j = nlohmann::json::array();
        for (const auto& pt : tr.points) {
            pts_j.push_back({
                {"time", round3(pt.time)},
                {"cx", std::round(pt.cx * 10000.0) / 10000.0},
                {"cy", std::round(pt.cy * 10000.0) / 10000.0},
                {"w", round3(pt.w)},
                {"h", round3(pt.h)},
                {"score", round3(pt.score)}
            });
        }
        return json_content({
            {"action", "track_object"},
            {"clip_id", cid},
            {"init_box", {{"cx", round3(init_cx)}, {"cy", round3(init_cy)}, {"w", round3(box_w)}, {"h", round3(box_h)}}},
            {"point_count", pts_j.size()},
            {"mean_score", round3(tr.mean_score)},
            {"bound_clip_id", bound_clip_id},
            {"points", pts_j}
        });
    }

    // =========================================================================
    // 82. multicam_edit — Multicam Group, 3-Tier Audio/TC Sync & Reversible Cut
    // =========================================================================
    if (name == "multicam_edit") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list_groups" && action != "create_group" && action != "sync_audio" &&
            action != "switch_cam" && action != "dissolve_group") {
            throw ToolError("action is list_groups, create_group, sync_audio, switch_cam or dissolve_group.");
        }

        if (action == "list_groups") {
            nlohmann::json arr = nlohmann::json::array();
            if (p.multicam_groups.has_value()) {
                for (const auto& g : *p.multicam_groups) arr.push_back(multicam_group_to_json(g));
            }
            return json_content({
                {"action", "list_groups"},
                {"count", arr.size()},
                {"groups", arr}
            });
        }

        if (action == "create_group") {
            if (!args.contains("asset_ids") || !args["asset_ids"].is_array() || args["asset_ids"].size() < 2) {
                throw ToolError("asset_ids array with at least 2 library assets is required for create_group.");
            }
            std::vector<const MediaAsset*> assets;
            std::unordered_set<std::string> seen;
            for (const auto& aj : args["asset_ids"]) {
                if (!aj.is_string()) continue;
                const std::string q = trim_str(aj.get<std::string>());
                const std::string qu = to_upper(q);
                const MediaAsset* found = nullptr;
                for (const auto& a : p.assets) {
                    if (to_upper(a.id) == qu || a.name == q) { found = &a; break; }
                }
                if (!found) throw ToolError("No library asset found with id/name: " + q);
                if (seen.insert(found->id).second) assets.push_back(found);
            }
            if (assets.size() < 2) throw ToolError("Provide at least 2 distinct assets for create_group.");

            MulticamGroup grp;
            grp.id = generate_uuid();
            const size_t next_idx = (p.multicam_groups.has_value() ? p.multicam_groups->size() : 0) + 1;
            const std::string gname = args.contains("name") && args["name"].is_string() && !trim_str(args["name"].get<std::string>()).empty()
                ? trim_str(args["name"].get<std::string>())
                : ("Multicam " + std::to_string(next_idx));
            grp.name = gname;
            const std::string prefer_sync = to_lower(trim_str(args.value("sync_method", "auto")));
            if (prefer_sync != "auto" && prefer_sync != "timecode" && prefer_sync != "creation_time" &&
                prefer_sync != "audio" && prefer_sync != "manual") {
                throw ToolError("sync_method must be auto, timecode, creation_time, audio or manual.");
            }
            grp.sync_method = (prefer_sync == "auto") ? "audio" : prefer_sync;
            for (size_t i = 0; i < assets.size(); ++i) {
                MulticamAngle ang;
                ang.angle_index = static_cast<int>(i);
                ang.asset_id = assets[i]->id;
                ang.name = assets[i]->name.empty() ? ("CAM " + std::to_string(i + 1)) : assets[i]->name;
                ang.offset_sec = 0.0;
                ang.confidence = 1.0;
                ang.muted = (i > 0);
                grp.angles.push_back(std::move(ang));
            }

            const bool auto_sync = args.value("auto_sync", true) && prefer_sync != "manual";
            if (auto_sync) {
                (void)sync_multicam_group_assets(p, grp, prefer_sync);
            }

            const bool place_on_timeline = args.value("place_on_timeline", true);
            std::string placed_video_id;
            std::string placed_audio_id;
            const std::string target_track_name = args.value("track", "V1");
            const std::string target_vtrack_id = place_on_timeline
                ? resolve_track_id(target_track_name, p, TrackKind::Video) : "";

            mutate([&](Project& q) {
                if (!q.multicam_groups.has_value()) q.multicam_groups = std::vector<MulticamGroup>{};
                q.multicam_groups->push_back(grp);

                if (place_on_timeline && !assets.empty()) {
                    const MediaAsset* cam0 = assets[0];
                    double start = 0.0;
                    if (auto st_opt = opt_num(args, "start")) {
                        start = q.snap_frame(std::max(0.0, *st_opt));
                    } else {
                        for (const auto& cl : q.clips) {
                            if (cl.track_id == target_vtrack_id) start = std::max(start, cl.end());
                        }
                        start = q.snap_frame(start);
                    }
                    const double dur = q.snap_frame(std::max(1.0 / std::max(1.0, q.fps),
                                                             opt_num(args, "duration").value_or(cam0->duration > 0.1 ? cam0->duration : 5.0)));
                    Clip vc;
                    vc.id = generate_uuid();
                    vc.track_id = target_vtrack_id;
                    vc.kind = (cam0->kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
                    vc.asset_id = cam0->id;
                    vc.start = start;
                    vc.duration = dur;
                    vc.source_start = std::max(0.0, grp.angles[0].offset_sec);
                    vc.multicam_group_id = grp.id;
                    vc.multicam_angle_index = 0;

                    std::set<std::string> keeping;
                    placed_video_id = vc.id;
                    keeping.insert(vc.id);

                    if (cam0->kind == MediaKind::Video && cam0->has_audio) {
                        const std::string lid = generate_uuid();
                        vc.link_id = lid;
                        std::string atid = q.free_track(TrackKind::Audio, start, dur).value_or("");
                        if (atid.empty()) {
                            Track nt = Track::make(TrackKind::Audio);
                            atid = nt.id;
                            q.audio_tracks.push_back(std::move(nt));
                        }
                        Clip ac;
                        ac.id = generate_uuid();
                        ac.track_id = atid;
                        ac.kind = ClipKind::Audio;
                        ac.asset_id = cam0->id;
                        ac.start = start;
                        ac.duration = dur;
                        ac.source_start = vc.source_start;
                        ac.link_id = lid;
                        ac.multicam_group_id = grp.id;
                        ac.multicam_angle_index = 0;
                        placed_audio_id = ac.id;
                        keeping.insert(ac.id);
                        q.clips.push_back(std::move(vc));
                        q.clips.push_back(std::move(ac));
                    } else {
                        q.clips.push_back(std::move(vc));
                    }
                    q.resolve_overlaps(keeping);
                }
            });

            nlohmann::json out = {
                {"action", "create_group"},
                {"group_id", grp.id},
                {"group", multicam_group_to_json(grp)},
                {"placed_on_timeline", place_on_timeline}
            };
            if (!placed_video_id.empty()) out["video_clip_id"] = placed_video_id;
            if (!placed_audio_id.empty()) out["audio_clip_id"] = placed_audio_id;
            return json_content(out);
        }

        auto resolve_group_id = [&]() -> std::string {
            std::string gid = args.contains("group_id") && args["group_id"].is_string()
                ? trim_str(args["group_id"].get<std::string>()) : "";
            if (gid.empty() && p.multicam_groups.has_value() && p.multicam_groups->size() == 1) {
                return (*p.multicam_groups)[0].id;
            }
            if (gid.empty()) throw ToolError("group_id is required.");
            if (p.multicam_groups.has_value()) {
                for (const auto& g : *p.multicam_groups) {
                    if (to_upper(g.id) == to_upper(gid) || g.name == gid) return g.id;
                }
            }
            throw ToolError("Multicam group not found: " + gid);
        };

        const std::string gid = resolve_group_id();

        if (action == "sync_audio") {
            const std::string prefer = to_lower(trim_str(args.value("sync_method", "auto")));
            MulticamGroup work_grp;
            for (const auto& g : *p.multicam_groups) {
                if (g.id == gid) { work_grp = g; break; }
            }
            const auto rep = sync_multicam_group_assets(p, work_grp, prefer);
            if (!rep.ok) throw ToolError("multicam sync failed: " + rep.error);

            mutate([&](Project& q) {
                if (!q.multicam_groups.has_value()) return;
                for (auto& g : *q.multicam_groups) {
                    if (g.id == gid) {
                        g = work_grp;
                        break;
                    }
                }
            });
            return json_content({
                {"action", "sync_audio"},
                {"group_id", gid},
                {"sync_method", rep.sync_method},
                {"group", multicam_group_to_json(work_grp)}
            });
        }

        if (action == "switch_cam") {
            int angle_idx = -1;
            if (args.contains("angle_index") && args["angle_index"].is_number_integer()) {
                angle_idx = args["angle_index"].get<int>();
            } else if (args.contains("angle") && args["angle"].is_number_integer()) {
                angle_idx = args["angle"].get<int>();
            } else {
                throw ToolError("angle_index (0-based integer) is required for switch_cam.");
            }
            const double t = opt_num(args, "time").value_or(draft ? draft->playhead : playhead_load());
            const bool keep_master_audio = args.value("keep_master_audio", true);

            MulticamSwitchResult sw_res;
            mutate([&](Project& q) {
                sw_res = switch_multicam_angle_at(q, gid, t, angle_idx, keep_master_audio);
            });
            if (!sw_res.ok) throw ToolError("switch_cam failed: " + sw_res.error);

            return json_content({
                {"action", "switch_cam"},
                {"group_id", gid},
                {"time", round3(t)},
                {"prev_angle", sw_res.prev_angle},
                {"new_angle", sw_res.new_angle},
                {"switched_clip_id", sw_res.switched_clip_id},
                {"split_created_clip_id", sw_res.split_created_clip_id},
                {"new_source_start", round3(sw_res.new_source_start)},
                {"keep_master_audio", keep_master_audio}
            });
        }

        // action == "dissolve_group"
        size_t unbound_clips = 0;
        mutate([&](Project& q) {
            for (auto& cl : q.clips) {
                if (cl.multicam_group_id.has_value() && *cl.multicam_group_id == gid) {
                    cl.multicam_group_id.reset();
                    cl.multicam_angle_index.reset();
                    ++unbound_clips;
                }
            }
            if (q.multicam_groups.has_value()) {
                auto& gs = *q.multicam_groups;
                gs.erase(std::remove_if(gs.begin(), gs.end(), [&](const MulticamGroup& g) {
                    return g.id == gid;
                }), gs.end());
                if (gs.empty()) q.multicam_groups.reset();
            }
        });
        return json_content({
            {"action", "dissolve_group"},
            {"group_id", gid},
            {"dissolved", true},
            {"unbound_clips", unbound_clips}
        });
    }

    // =========================================================================
    // 83. ffmpeg_filter — Native FFmpeg libavfilter, libass & Controlled CLI Graphs
    // =========================================================================
    if (name == "ffmpeg_filter") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "inspect_capabilities" && action != "list_presets" && action != "set_clip_filter" &&
            action != "set_master_filter" && action != "set_subtitle_engine" && action != "run_graph") {
            throw ToolError("action must be inspect_capabilities, list_presets, set_clip_filter, set_master_filter, set_subtitle_engine or run_graph.");
        }

        if (action == "inspect_capabilities") {
            const auto caps = inspect_ffmpeg_capabilities();
            nlohmann::json filt_j = nlohmann::json::object();
            for (const auto& [fk, fv] : caps.filters) filt_j[fk] = fv;
            return json_content({
                {"action", "inspect_capabilities"},
                {"avfilter_available", caps.avfilter_available},
                {"cli_available", caps.cli_available},
                {"ffmpeg_cli_path", caps.ffmpeg_cli_path},
                {"libass_available", caps.filters.count("ass") ? caps.filters.at("ass") : false},
                {"alimiter_available", caps.filters.count("alimiter") ? caps.filters.at("alimiter") : false},
                {"versions", {
                    {"avutil", caps.avutil_version},
                    {"avcodec", caps.avcodec_version},
                    {"avformat", caps.avformat_version},
                    {"avfilter", caps.avfilter_version}
                }},
                {"filters", filt_j}
            });
        }

        if (action == "list_presets") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& pr : list_ffmpeg_filter_presets()) {
                arr.push_back({
                    {"id", pr.id},
                    {"kind", pr.kind},
                    {"label", pr.label},
                    {"filter_desc", pr.filter_desc},
                    {"description", pr.description}
                });
            }
            return json_content({
                {"action", "list_presets"},
                {"count", arr.size()},
                {"presets", arr}
            });
        }

        if (action == "set_clip_filter") {
            const auto& c = find_clip_arg(args, p);
            const std::string cid = c.id;
            const bool do_clear = args.value("clear", false);
            const bool has_vf = args.contains("vf") && args["vf"].is_string();
            const bool has_af = args.contains("af") && args["af"].is_string();
            if (!do_clear && !has_vf && !has_af) {
                throw ToolError("Provide vf, af, or clear:true for set_clip_filter.");
            }

            std::optional<std::string> new_vf;
            std::optional<std::string> new_af;
            bool clear_vf = do_clear && !has_vf && !has_af;
            bool clear_af = do_clear && !has_vf && !has_af;

            if (has_vf) {
                const std::string raw = trim_str(args["vf"].get<std::string>());
                if (raw.empty() || to_lower(raw) == "none") {
                    clear_vf = true;
                } else {
                    if (c.kind == ClipKind::Audio) throw ToolError("Video filter (vf) cannot be attached to an audio clip.");
                    std::string resolved, err;
                    if (!resolve_ffmpeg_filter_spec(raw, "video", resolved, err)) throw ToolError(err);
                    new_vf = raw;
                }
            }
            if (has_af) {
                const std::string raw = trim_str(args["af"].get<std::string>());
                if (raw.empty() || to_lower(raw) == "none") {
                    clear_af = true;
                } else {
                    std::string resolved, err;
                    if (!resolve_ffmpeg_filter_spec(raw, "audio", resolved, err)) throw ToolError(err);
                    new_af = raw;
                }
            }

            mutate([&](Project& q) {
                if (auto* cm = q.find_clip_mut(cid)) {
                    if (clear_vf) cm->ffmpeg_vf.reset();
                    else if (new_vf.has_value()) cm->ffmpeg_vf = *new_vf;
                    if (clear_af) cm->ffmpeg_af.reset();
                    else if (new_af.has_value()) cm->ffmpeg_af = *new_af;
                }
            });
            const Project& cur = active.project();
            const auto* updated = cur.find_clip(cid);
            return json_content({
                {"action", "set_clip_filter"},
                {"clip_id", cid},
                {"ffmpeg_vf", (updated && updated->ffmpeg_vf.has_value()) ? nlohmann::json(*updated->ffmpeg_vf) : nlohmann::json(nullptr)},
                {"ffmpeg_af", (updated && updated->ffmpeg_af.has_value()) ? nlohmann::json(*updated->ffmpeg_af) : nlohmann::json(nullptr)}
            });
        }

        if (action == "set_master_filter") {
            const bool do_clear = args.value("clear", false);
            const bool has_vf = args.contains("vf") && args["vf"].is_string();
            const bool has_af = args.contains("af") && args["af"].is_string();
            if (!do_clear && !has_vf && !has_af) {
                throw ToolError("Provide vf, af, or clear:true for set_master_filter.");
            }
            std::optional<std::string> new_vf;
            std::optional<std::string> new_af;
            bool clear_vf = do_clear && !has_vf && !has_af;
            bool clear_af = do_clear && !has_vf && !has_af;

            if (has_vf) {
                const std::string raw = trim_str(args["vf"].get<std::string>());
                if (raw.empty() || to_lower(raw) == "none") clear_vf = true;
                else {
                    std::string resolved, err;
                    if (!resolve_ffmpeg_filter_spec(raw, "video", resolved, err)) throw ToolError(err);
                    new_vf = raw;
                }
            }
            if (has_af) {
                const std::string raw = trim_str(args["af"].get<std::string>());
                if (raw.empty() || to_lower(raw) == "none") clear_af = true;
                else {
                    std::string resolved, err;
                    if (!resolve_ffmpeg_filter_spec(raw, "master_audio", resolved, err)) throw ToolError(err);
                    new_af = raw;
                }
            }

            mutate([&](Project& q) {
                if (clear_vf) q.master_ffmpeg_vf.reset();
                else if (new_vf.has_value()) q.master_ffmpeg_vf = *new_vf;
                if (clear_af) q.master_ffmpeg_af.reset();
                else if (new_af.has_value()) q.master_ffmpeg_af = *new_af;
            });
            const Project& cur = active.project();
            return json_content({
                {"action", "set_master_filter"},
                {"master_ffmpeg_vf", cur.master_ffmpeg_vf.has_value() ? nlohmann::json(*cur.master_ffmpeg_vf) : nlohmann::json(nullptr)},
                {"master_ffmpeg_af", cur.master_ffmpeg_af.has_value() ? nlohmann::json(*cur.master_ffmpeg_af) : nlohmann::json(nullptr)}
            });
        }

        if (action == "set_subtitle_engine") {
            const std::string eng = to_lower(trim_str(args.value("engine", "")));
            if (eng != "native" && eng != "ffmpeg_ass") {
                throw ToolError("engine must be native or ffmpeg_ass.");
            }
            mutate([&](Project& q) {
                q.subtitle_render_engine = eng;
            });
            return json_content({
                {"action", "set_subtitle_engine"},
                {"subtitle_render_engine", eng}
            });
        }

        // action == "run_graph"
        auto validate_local_path = [&](const std::string& raw, bool must_exist) -> std::string {
            const std::string trimmed = trim_str(raw);
            if (trimmed.empty()) throw ToolError("Local path cannot be empty.");
            for (unsigned char ch : trimmed) {
                if (ch < 0x20u) throw ToolError("Path contains forbidden control characters.");
            }
            if (trimmed.find("://") != std::string::npos) {
                throw ToolError("Remote URL protocols are forbidden in run_graph.");
            }
            const auto fp = utf8_to_path(trimmed);
            for (const auto& part : fp) {
                if (part == "..") throw ToolError("Parent traversal '..' is forbidden in run_graph paths.");
            }
            if (must_exist) {
                std::error_code ec;
                if (!std::filesystem::exists(fp, ec) || !std::filesystem::is_regular_file(fp, ec)) {
                    throw ToolError("Input file does not exist: " + trimmed);
                }
            } else {
                const std::string ext = to_lower(fp.extension().string());
                static const std::set<std::string> kSafeOutExts = {
                    ".mp4", ".mov", ".mkv", ".webm", ".wav", ".mp3", ".aac", ".m4a", ".flac", ".png", ".jpg", ".jpeg", ".ass", ".srt"
                };
                if (!ext.empty() && kSafeOutExts.count(ext) == 0) {
                    throw ToolError("Unsupported output file extension for run_graph: " + ext);
                }
            }
            return path_to_generic_utf8(fp);
        };

        FfmpegGraphRequest greq;
        if (args.contains("inputs") && args["inputs"].is_array()) {
            for (const auto& item : args["inputs"]) {
                if (!item.is_string()) throw ToolError("inputs must be strings.");
                greq.inputs.push_back(validate_local_path(item.get<std::string>(), true));
            }
        }
        if (greq.inputs.empty()) throw ToolError("run_graph requires at least one input file.");

        greq.filter_complex = trim_str(args.value("filter_complex", ""));
        greq.vf = trim_str(args.value("vf", ""));
        greq.af = trim_str(args.value("af", ""));
        if (args.contains("maps") && args["maps"].is_array()) {
            for (const auto& m : args["maps"]) {
                if (m.is_string() && !trim_str(m.get<std::string>()).empty()) {
                    greq.maps.push_back(trim_str(m.get<std::string>()));
                }
            }
        }
        if (args.contains("output_path") && args["output_path"].is_string() && !trim_str(args["output_path"].get<std::string>()).empty()) {
            greq.output_path = validate_local_path(args["output_path"].get<std::string>(), false);
            std::error_code ec;
            const auto out_fp = utf8_to_path(greq.output_path);
            if (out_fp.has_parent_path()) std::filesystem::create_directories(out_fp.parent_path(), ec);
        } else {
            const auto out_dir = !project_file_path_.empty()
                ? utf8_to_path(project_file_path_).parent_path()
                : (utf8_to_path(ai_cache_root()) / "Exports");
            std::error_code ec;
            std::filesystem::create_directories(out_dir, ec);
            greq.output_path = path_to_generic_utf8(out_dir / ("ffmpeg_graph_" + generate_uuid().substr(0, 8) + ".mp4"));
        }
        greq.video_codec = trim_str(args.value("video_codec", ""));
        greq.audio_codec = trim_str(args.value("audio_codec", ""));
        greq.fps = opt_num(args, "fps").value_or(0.0);
        if (args.contains("bitrate_kbps") && args["bitrate_kbps"].is_number_integer()) {
            greq.bitrate_kbps = std::max(0, args["bitrate_kbps"].get<int>());
        }
        if (args.contains("extra_output_args") && args["extra_output_args"].is_array()) {
            for (const auto& a : args["extra_output_args"]) {
                if (a.is_string()) greq.extra_output_args.push_back(a.get<std::string>());
            }
        }
        if (args.contains("timeout_sec") && args["timeout_sec"].is_number_integer()) {
            greq.timeout_sec = std::clamp(args["timeout_sec"].get<int>(), 1, 600);
        }

        const FfmpegGraphResult gres = run_ffmpeg_filter_graph(greq);
        if (!gres.ok) throw ToolError("run_graph failed: " + gres.error);
        return json_content({
            {"action", "run_graph"},
            {"ok", gres.ok},
            {"exit_code", gres.exit_code},
            {"elapsed_ms", round3(gres.elapsed_ms)},
            {"ffmpeg_path", gres.ffmpeg_path},
            {"output_path", gres.output_path}
        });
    }

    // =========================================================================
    // 84. manage_shape — Add or Style Parametric Vector Shape Clips
    // =========================================================================
    if (name == "manage_shape") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list_shapes" && action != "add" && action != "update") {
            throw ToolError("action is list_shapes, add or update.");
        }

        if (action == "list_shapes") {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& sp : list_shape_presets()) {
                arr.push_back({
                    {"id", sp.id},
                    {"name_en", sp.name_en},
                    {"name_zh", sp.name_zh},
                    {"default_width", sp.default_width},
                    {"default_height", sp.default_height},
                    {"default_corner_radius", sp.default_corner_radius},
                    {"default_points", sp.default_points}
                });
            }
            return json_content({
                {"action", "list_shapes"},
                {"count", arr.size()},
                {"shapes", arr}
            });
        }

        auto apply_shape_args = [&](ShapeStyle& sh, bool is_new) {
            if (args.contains("shape") && args["shape"].is_string()) {
                const std::string sk = to_lower(trim_str(args["shape"].get<std::string>()));
                if (!is_known_shape_kind(sk)) {
                    throw ToolError("Unknown shape '" + sk + "'. Call manage_shape(action='list_shapes') to inspect the 8 presets.");
                }
                sh.kind = sk;
                if (is_new) {
                    for (const auto& sp : list_shape_presets()) {
                        if (sp.id == sk) {
                            sh.width = sp.default_width;
                            sh.height = sp.default_height;
                            sh.corner_radius = sp.default_corner_radius;
                            sh.points = sp.default_points;
                            break;
                        }
                    }
                }
            }
            if (auto v = opt_num(args, "x")) sh.x = std::clamp(*v, -1.0, 2.0);
            if (auto v = opt_num(args, "y")) sh.y = std::clamp(*v, -1.0, 2.0);
            if (auto v = opt_num(args, "width")) sh.width = std::clamp(*v, 0.01, 2.0);
            if (auto v = opt_num(args, "height")) sh.height = std::clamp(*v, 0.01, 2.0);
            if (auto v = opt_num(args, "corner_radius")) sh.corner_radius = std::clamp(*v, 0.0, 0.5);
            if (args.contains("points") && args["points"].is_number_integer()) {
                sh.points = std::clamp(args["points"].get<int>(), 3, 16);
            }
            if (auto v = opt_num(args, "inner_ratio")) sh.inner_ratio = std::clamp(*v, 0.15, 0.9);
            if (args.contains("fill")) {
                if (auto col = parse_hex_color(args["fill"])) sh.fill = *col;
            }
            if (args.contains("gradient") && args["gradient"].is_boolean()) sh.gradient = args["gradient"].get<bool>();
            if (args.contains("fill_end")) {
                if (auto col = parse_hex_color(args["fill_end"])) sh.fill_end = *col;
            }
            if (auto v = opt_num(args, "gradient_angle")) sh.gradient_angle = *v;
            if (args.contains("stroke") && args["stroke"].is_boolean()) sh.stroke = args["stroke"].get<bool>();
            if (args.contains("stroke_color")) {
                if (auto col = parse_hex_color(args["stroke_color"])) sh.stroke_color = *col;
            }
            if (auto v = opt_num(args, "stroke_width")) sh.stroke_width = std::clamp(*v, 0.0, 80.0);
            if (args.contains("shadow") && args["shadow"].is_boolean()) sh.shadow = args["shadow"].get<bool>();
            if (args.contains("shadow_color")) {
                if (auto col = parse_hex_color(args["shadow_color"])) sh.shadow_color = *col;
            }
            if (auto v = opt_num(args, "shadow_opacity")) sh.shadow_opacity = std::clamp(*v, 0.0, 1.0);
            if (auto v = opt_num(args, "shadow_blur")) sh.shadow_blur = std::clamp(*v, 0.0, 100.0);
            if (auto v = opt_num(args, "shadow_distance")) sh.shadow_distance = std::clamp(*v, 0.0, 100.0);
        };

        if (action == "add") {
            const double start = p.snap_frame(std::max(0.0, opt_num(args, "start").value_or(0.0)));
            const double dur = p.snap_frame(std::max(0.2, opt_num(args, "duration").value_or(3.0)));
            std::string explicit_track;
            if (args.contains("track") && args["track"].is_string()) {
                explicit_track = resolve_track_id(args["track"].get<std::string>(), p, TrackKind::Video);
            }
            ShapeStyle sh;
            apply_shape_args(sh, true);
            const std::string new_id = generate_uuid();
            mutate([&](Project& q) {
                std::string tid = explicit_track;
                if (tid.empty()) {
                    if (auto f = q.free_track(TrackKind::Video, start, dur, true)) {
                        tid = *f;
                    } else {
                        Track nt = Track::make(TrackKind::Video);
                        tid = nt.id;
                        q.video_tracks.push_back(std::move(nt));
                    }
                }
                Clip sc;
                sc.id = new_id;
                sc.track_id = tid;
                sc.kind = ClipKind::Shape;
                sc.start = start;
                sc.duration = dur;
                sc.shape = sh;
                if (auto fi = opt_num(args, "fade_in")) sc.fade_in = std::clamp(*fi, 0.0, dur * 0.5);
                if (auto fo = opt_num(args, "fade_out")) sc.fade_out = std::clamp(*fo, 0.0, dur * 0.5);
                if (sc.fade_in > 0.0 || sc.fade_out > 0.0) {
                    sc.fade_in_curve = FadeCurve::Smooth;
                    sc.fade_out_curve = FadeCurve::Smooth;
                    sc.clamp_fades();
                }
                q.clips.push_back(std::move(sc));
                q.resolve_overlaps({new_id});
            });
            const auto* c = active.project().find_clip(new_id);
            const nlohmann::json summary = clip_to_mcp_json_locked(*c, active.project());
            const nlohmann::json added_obj = {
                {"id", c->id},
                {"track", active.project().track_name(c->track_id)},
                {"start", round3(c->start)},
                {"end", round3(c->end())},
                {"shape", summary.value("shape", nlohmann::json::object())}
            };
            return json_content({
                {"action", "add"},
                {"clip_id", c->id},
                {"added", added_obj},
                {"clips", nlohmann::json::array({added_obj})}
            });
        }

        // action == "update"
        const auto& target = find_clip_arg(args, p);
        if (target.kind != ClipKind::Shape) {
            throw ToolError("Clip '" + target.id + "' is not a Shape clip.");
        }
        const std::string cid = target.id;
        ShapeStyle next_shape = target.shape.value_or(ShapeStyle{});
        apply_shape_args(next_shape, false);
        mutate([&](Project& q) {
            for (auto& c : q.clips) {
                if (c.id == cid) {
                    c.shape = next_shape;
                    if (auto fi = opt_num(args, "fade_in")) c.fade_in = std::clamp(*fi, 0.0, c.duration * 0.5);
                    if (auto fo = opt_num(args, "fade_out")) c.fade_out = std::clamp(*fo, 0.0, c.duration * 0.5);
                    c.clamp_fades();
                    break;
                }
            }
        });
        const auto* updated = active.project().find_clip(cid);
        return json_content({
            {"action", "update"},
            {"clip_id", cid},
            {"clip", updated ? clip_to_mcp_json_locked(*updated, active.project()) : nlohmann::json::object()}
        });
    }

    // =========================================================================
    // 85. set_clip_motion — Universal In / Out / Loop Clip Animations
    // =========================================================================
    if (name == "set_clip_motion") {
        std::string action = to_lower(trim_str(args.value("action", "")));
        if (action.empty()) action = "set";
        if (action != "list_presets" && action != "set" && action != "clear") {
            throw ToolError("action is list_presets, set or clear.");
        }

        if (action == "list_presets") {
            nlohmann::json in_out_arr = nlohmann::json::array();
            nlohmann::json loop_arr = nlohmann::json::array();
            for (const auto& mp : list_motion_presets()) {
                nlohmann::json item = {
                    {"id", mp.id},
                    {"category", mp.category},
                    {"name_en", mp.name_en},
                    {"name_zh", mp.name_zh},
                    {"default_duration", mp.default_duration},
                    {"default_speed", mp.default_speed}
                };
                if (mp.slot_kind == "loop") loop_arr.push_back(std::move(item));
                else in_out_arr.push_back(std::move(item));
            }
            return json_content({
                {"action", "list_presets"},
                {"in_out_count", in_out_arr.size()},
                {"loop_count", loop_arr.size()},
                {"in_out_presets", in_out_arr},
                {"loop_presets", loop_arr}
            });
        }

        std::vector<std::string> target_ids;
        bool wildcard = false;
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& v : args["clip_ids"]) {
                if (v.is_string()) {
                    const std::string s = trim_str(v.get<std::string>());
                    if (s == "*") wildcard = true;
                    else if (!s.empty()) target_ids.push_back(s);
                }
            }
        } else if (args.contains("clip_id") && args["clip_id"].is_string()) {
            const std::string s = trim_str(args["clip_id"].get<std::string>());
            if (s == "*") wildcard = true;
            else if (!s.empty()) target_ids.push_back(s);
        }

        if (wildcard) {
            target_ids.clear();
            for (const auto& c : p.clips) {
                if (c.kind != ClipKind::Audio && c.kind != ClipKind::Transition && !p.is_track_locked(c.track_id)) {
                    target_ids.push_back(c.id);
                }
            }
            if (target_ids.empty()) throw ToolError("No unlocked visual clips on the timeline.");
        } else {
            if (target_ids.empty()) throw ToolError("clip_id or clip_ids is required.");
            for (const auto& cid : target_ids) {
                const auto* fc = p.find_clip(cid);
                if (!fc) throw ToolError("Clip '" + cid + "' not found.");
                if (p.is_track_locked(fc->track_id)) throw ToolError("Track is locked.");
                if (fc->kind == ClipKind::Audio || fc->kind == ClipKind::Transition) {
                    throw ToolError("Clip '" + cid + "' is not a visual clip; clip motion only applies to visual clips.");
                }
            }
        }

        const bool clear_all = (action == "clear") || args.value("clear", false);
        auto parse_slot_patch = [&](const char* key, bool is_loop) -> std::pair<bool, std::optional<MotionSlot>> {
            if (!args.contains(key)) return {false, std::nullopt};
            const auto& v = args[key];
            if (v.is_null()) return {true, std::nullopt};
            if (v.is_string()) {
                const std::string k = to_lower(trim_str(v.get<std::string>()));
                if (k.empty() || k == "none") return {true, std::nullopt};
                const bool ok = is_loop ? is_known_loop_motion(k) : is_known_in_out_motion(k);
                if (!ok) {
                    throw ToolError(std::string("Unknown ") + (is_loop ? "loop" : "in/out") + " motion '" + k +
                        "'. Call set_clip_motion(action='list_presets') to inspect valid presets.");
                }
                MotionSlot sl;
                sl.kind = k;
                sl.duration = 0.45;
                sl.intensity = 1.0;
                sl.speed = 1.0;
                return {true, sl};
            }
            if (!v.is_object()) throw ToolError(std::string(key) + " must be a preset string or object {kind, duration/speed, intensity}.");
            const std::string k = to_lower(trim_str(v.value("kind", "")));
            if (k.empty() || k == "none") return {true, std::nullopt};
            const bool ok = is_loop ? is_known_loop_motion(k) : is_known_in_out_motion(k);
            if (!ok) {
                throw ToolError(std::string("Unknown ") + (is_loop ? "loop" : "in/out") + " motion '" + k +
                    "'. Call set_clip_motion(action='list_presets') to inspect valid presets.");
            }
            MotionSlot sl;
            sl.kind = k;
            if (v.contains("duration") && v["duration"].is_number()) sl.duration = std::clamp(v["duration"].get<double>(), 0.05, 10.0);
            if (v.contains("intensity") && v["intensity"].is_number()) sl.intensity = std::clamp(v["intensity"].get<double>(), 0.05, 3.0);
            if (v.contains("speed") && v["speed"].is_number()) sl.speed = std::clamp(v["speed"].get<double>(), 0.1, 5.0);
            return {true, sl};
        };

        const auto in_patch = parse_slot_patch("in", false);
        const auto out_patch = parse_slot_patch("out", false);
        const auto loop_patch = parse_slot_patch("loop", true);

        const std::unordered_set<std::string> id_set(target_ids.begin(), target_ids.end());
        mutate([&](Project& q) {
            for (auto& c : q.clips) {
                if (!id_set.count(c.id)) continue;
                if (clear_all) {
                    c.motion.reset();
                    continue;
                }
                ClipMotion cm = c.motion.value_or(ClipMotion{});
                if (in_patch.first)   cm.in = in_patch.second;
                if (out_patch.first)  cm.out = out_patch.second;
                if (loop_patch.first) cm.loop = loop_patch.second;
                if (cm.is_active()) c.motion = std::move(cm);
                else c.motion.reset();
            }
        });

        nlohmann::json updated_clips = nlohmann::json::array();
        for (const auto& cid : target_ids) {
            if (const auto* uc = active.project().find_clip(cid)) {
                const nlohmann::json uj = clip_to_mcp_json_locked(*uc, active.project());
                updated_clips.push_back({
                    {"id", cid},
                    {"motion", uj.value("motion", nlohmann::json(nullptr))}
                });
            }
        }
        return json_content({
            {"action", clear_all ? "clear" : "set"},
            {"updated_count", updated_clips.size()},
            {"clips", std::move(updated_clips)}
        });
    }

    // =========================================================================
    // 86. manage_transition_clip — Independent Movable/Trimmable Transition Clips
    // =========================================================================
    if (name == "manage_transition_clip") {
        const std::string action = to_lower(trim_str(args.value("action", "")));
        if (action != "list" && action != "add" && action != "update") {
            throw ToolError("action is list, add or update.");
        }

        if (action == "list") {
            nlohmann::json items = nlohmann::json::array();
            for (const auto& c : p.clips) {
                if (c.kind == ClipKind::Transition) {
                    items.push_back(clip_to_mcp_json_locked(c, p));
                }
            }
            nlohmann::json presets = nlohmann::json::array();
            for (TransitionKind tk : all_transition_kinds()) {
                presets.push_back(transition_kind_to_string(tk));
            }
            nlohmann::json pkg_arr = nlohmann::json::array();
            for (const auto& pkg : FxPackageRegistry::instance().list_packages()) {
                if (pkg.kind == "transition") {
                    pkg_arr.push_back({{"id", pkg.id}, {"name", pkg.name}, {"category", pkg.category}});
                }
            }
            return json_content({
                {"action", "list"},
                {"count", items.size()},
                {"transition_clips", std::move(items)},
                {"presets", std::move(presets)},
                {"transition_packages", std::move(pkg_arr)}
            });
        }

        auto parse_kind_strict = [&](const std::string& raw) -> TransitionKind {
            if (auto opt = parse_transition_kind_opt(raw)) return *opt;
            throw ToolError("Unknown transition kind '" + raw + "'. Call manage_transition_clip(action='list') to inspect presets.");
        };

        auto resolve_and_validate_transition_pkg = [&](const std::string& raw_pkg_id) -> FxPackageManifest {
            const auto pkg = FxPackageRegistry::instance().find_package(raw_pkg_id);
            if (!pkg.has_value()) {
                throw ToolError("Declarative transition package not found: " + raw_pkg_id);
            }
            if (pkg->kind != "transition") {
                throw ToolError("FX package '" + pkg->id + "' has kind '" + pkg->kind + "', expected 'transition'.");
            }
            return *pkg;
        };

        auto parse_transition_pkg_params = [&](const nlohmann::json& obj, const FxPackageManifest* pkg,
                                               std::map<std::string, double> base = {}) -> std::map<std::string, double> {
            std::map<std::string, const FxPackageParamSpec*> spec_by_id;
            if (pkg) {
                for (const auto& pr : pkg->params) spec_by_id[pr.id] = &pr;
            }
            if (obj.is_object()) {
                for (auto it = obj.begin(); it != obj.end(); ++it) {
                    double val = 0.0;
                    if (it.value().is_number()) val = it.value().get<double>();
                    else if (it.value().is_boolean()) val = it.value().get<bool>() ? 1.0 : 0.0;
                    else continue;
                    if (!std::isfinite(val)) continue;
                    if (auto sit = spec_by_id.find(it.key()); sit != spec_by_id.end()) {
                        val = std::clamp(val, sit->second->min_value, sit->second->max_value);
                    }
                    base[it.key()] = val;
                }
            }
            return base;
        };

        const bool has_pkg_arg = args.contains("package_id") || args.contains("packageId");
        std::string req_pkg_id;
        if (args.contains("package_id") && args["package_id"].is_string()) {
            req_pkg_id = trim_str(args["package_id"].get<std::string>());
        } else if (args.contains("packageId") && args["packageId"].is_string()) {
            req_pkg_id = trim_str(args["packageId"].get<std::string>());
        }

        auto nearest_cut_time = [&](const std::string& tid) -> std::optional<double> {
            std::vector<const Clip*> vis;
            for (const auto& c : p.clips) {
                if (c.track_id == tid && c.kind != ClipKind::Audio && c.kind != ClipKind::Transition) {
                    vis.push_back(&c);
                }
            }
            std::sort(vis.begin(), vis.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
            double best_cut = -1.0;
            double best_dist = 1e18;
            const double ph = draft ? draft->playhead : playhead_load();
            for (size_t i = 1; i < vis.size(); ++i) {
                if (std::abs(vis[i - 1]->end() - vis[i]->start) <= 0.15) {
                    const double seam = 0.5 * (vis[i - 1]->end() + vis[i]->start);
                    const double d = std::abs(seam - ph);
                    if (d < best_dist) {
                        best_dist = d;
                        best_cut = seam;
                    }
                }
            }
            if (best_cut >= 0.0) return best_cut;
            return std::nullopt;
        };

        if (action == "add") {
            std::optional<FxPackageManifest> validated_pkg;
            std::map<std::string, double> pkg_params;
            if (!req_pkg_id.empty()) {
                validated_pkg = resolve_and_validate_transition_pkg(req_pkg_id);
                if (args.contains("params") && args["params"].is_object()) {
                    pkg_params = parse_transition_pkg_params(args["params"], &*validated_pkg);
                }
            }
            const TransitionKind tk = parse_kind_strict(args.value("kind", "dissolve"));
            const double dur = p.snap_frame(std::clamp(opt_num(args, "duration").value_or(0.8), 0.05, 10.0));
            const double intensity = std::clamp(opt_num(args, "intensity").value_or(1.0), 0.0, 2.0);

            std::string target_track_id;
            if (args.contains("target_track") && args["target_track"].is_string()) {
                const std::string raw_tt = trim_str(args["target_track"].get<std::string>());
                if (!raw_tt.empty()) target_track_id = resolve_track_id(raw_tt, p, TrackKind::Video);
            }
            std::string track_id;
            if (args.contains("track") && args["track"].is_string()) {
                const std::string raw_tr = trim_str(args["track"].get<std::string>());
                if (!raw_tr.empty()) track_id = resolve_track_id(raw_tr, p, TrackKind::Video);
            }
            if (track_id.empty()) {
                if (!target_track_id.empty()) track_id = target_track_id;
                else if (!p.video_tracks.empty()) track_id = p.video_tracks[0].id;
            }
            if (track_id.empty()) throw ToolError("No video track available for transition clip.");
            if (p.is_track_locked(track_id)) throw ToolError("Target track is locked.");

            double start_t = 0.0;
            if (auto ac = opt_num(args, "at_cut")) {
                start_t = p.snap_frame(std::max(0.0, *ac - dur * 0.5));
            } else if (auto st = opt_num(args, "start")) {
                start_t = p.snap_frame(std::max(0.0, *st));
            } else if (auto seam = nearest_cut_time(target_track_id.empty() ? track_id : target_track_id)) {
                start_t = p.snap_frame(std::max(0.0, *seam - dur * 0.5));
            } else {
                const double cur_ph = draft ? draft->playhead : playhead_load();
                start_t = p.snap_frame(std::max(0.0, cur_ph - dur * 0.5));
            }

            TransitionClipStyle tcs;
            tcs.kind = tk;
            tcs.intensity = intensity;
            if (!target_track_id.empty()) tcs.target_track_id = target_track_id;

            const std::string new_id = generate_uuid();
            mutate([&](Project& q) {
                Clip tc;
                tc.id = new_id;
                tc.track_id = track_id;
                tc.kind = ClipKind::Transition;
                tc.start = start_t;
                tc.duration = dur;
                tc.transition_clip = tcs;
                q.clips.push_back(std::move(tc));
                q.resolve_overlaps({new_id});
            });

            if (validated_pkg.has_value()) {
                if (active.set_transition_clip_package(new_id, validated_pkg->id, pkg_params, intensity) && !draft) {
                    meta.live_project_mutated = true;
                }
            }

            const auto* added = active.project().find_clip(new_id);
            const nlohmann::json summary = added ? clip_to_mcp_json_locked(*added, active.project()) : nlohmann::json::object();
            return json_content({
                {"action", "add"},
                {"clip_id", new_id},
                {"added", summary},
                {"clips", nlohmann::json::array({summary})}
            });
        }

        // action == "update"
        const auto& target = find_clip_arg(args, p);
        if (target.kind != ClipKind::Transition) {
            throw ToolError("Clip '" + target.id + "' is not a transition clip.");
        }
        if (p.is_track_locked(target.track_id)) throw ToolError("Track is locked.");
        const std::string cid = target.id;
        std::string next_track_id = target.track_id;
        if (args.contains("track") && args["track"].is_string()) {
            const std::string raw_tr = trim_str(args["track"].get<std::string>());
            if (!raw_tr.empty()) {
                next_track_id = resolve_track_id(raw_tr, p, TrackKind::Video);
                if (p.is_track_locked(next_track_id)) throw ToolError("Destination track is locked.");
            }
        }
        std::optional<std::string> next_target_track;
        bool update_target_track = false;
        if (args.contains("target_track") && args["target_track"].is_string()) {
            update_target_track = true;
            const std::string raw_tt = trim_str(args["target_track"].get<std::string>());
            if (!raw_tt.empty()) next_target_track = resolve_track_id(raw_tt, p, TrackKind::Video);
        }

        std::optional<FxPackageManifest> validated_pkg;
        if (!req_pkg_id.empty()) {
            validated_pkg = resolve_and_validate_transition_pkg(req_pkg_id);
        } else if (!has_pkg_arg && args.contains("params") && args["params"].is_object() &&
                   target.transition_clip.has_value() && target.transition_clip->package_id.has_value() &&
                   !target.transition_clip->package_id->empty()) {
            validated_pkg = FxPackageRegistry::instance().find_package(*target.transition_clip->package_id);
        }

        const double next_intensity = std::clamp(
            opt_num(args, "intensity").value_or(target.transition_clip.has_value() ? target.transition_clip->intensity : 1.0),
            0.0, 2.0
        );

        mutate([&](Project& q) {
            auto* mc = q.find_clip_mut(cid);
            if (!mc) return;
            TransitionClipStyle tcs = mc->transition_clip.value_or(TransitionClipStyle{});
            if (args.contains("kind") && args["kind"].is_string()) {
                tcs.kind = parse_kind_strict(args["kind"].get<std::string>());
            }
            if (auto v = opt_num(args, "intensity")) tcs.intensity = std::clamp(*v, 0.0, 2.0);
            if (update_target_track) tcs.target_track_id = next_target_track;
            mc->transition_clip = std::move(tcs);
            mc->track_id = next_track_id;
            if (auto d = opt_num(args, "duration")) {
                mc->duration = q.snap_frame(std::clamp(*d, 0.05, 10.0));
            }
            if (auto ac = opt_num(args, "at_cut")) {
                mc->start = q.snap_frame(std::max(0.0, *ac - mc->duration * 0.5));
            } else if (auto st = opt_num(args, "start")) {
                mc->start = q.snap_frame(std::max(0.0, *st));
            }
            q.resolve_overlaps({cid});
        });

        if (validated_pkg.has_value()) {
            std::map<std::string, double> base_params;
            if (const auto* cur_c = active.project().find_clip(cid); cur_c && cur_c->transition_clip.has_value() &&
                cur_c->transition_clip->package_id.has_value() && *cur_c->transition_clip->package_id == validated_pkg->id) {
                base_params = cur_c->transition_clip->params;
            }
            const auto next_params = (args.contains("params") && args["params"].is_object())
                ? parse_transition_pkg_params(args["params"], &*validated_pkg, std::move(base_params))
                : std::move(base_params);
            if (active.set_transition_clip_package(cid, validated_pkg->id, next_params, next_intensity) && !draft) {
                meta.live_project_mutated = true;
            }
        } else if (has_pkg_arg && req_pkg_id.empty()) {
            if (active.set_transition_clip_package(cid, "", {}, next_intensity) && !draft) {
                meta.live_project_mutated = true;
            }
        }

        const auto* updated = active.project().find_clip(cid);
        return json_content({
            {"action", "update"},
            {"clip_id", cid},
            {"clip", updated ? clip_to_mcp_json_locked(*updated, active.project()) : nlohmann::json::object()}
        });
    }

    // =========================================================================
    // 87. sound_library — Built-in CC0 Offline AI BGM & SFX Library (44 assets + place_batch)
    // =========================================================================
    if (name == "sound_library") {
        return handle_sound_library_locked(args, client_name, draft, meta);
    }

    return std::nullopt;
}

} // namespace directcut
