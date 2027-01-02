// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/types.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <iomanip>
#include <sstream>

namespace directcut {

namespace {

std::string trim_copy(const std::string& raw) {
    const auto a = raw.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return {};
    const auto b = raw.find_last_not_of(" \t\r\n");
    return raw.substr(a, b - a + 1);
}

std::optional<std::string> normalize_hex_opt(const nlohmann::json& v) {
    if (v.is_string()) {
        std::string s = trim_copy(v.get<std::string>());
        if (s.empty()) return std::nullopt;
        if (s.front() == '#') s.erase(s.begin());
        if (s.size() != 6 && s.size() != 8) return std::nullopt;
        for (char& ch : s) {
            if (!std::isxdigit(static_cast<unsigned char>(ch))) return std::nullopt;
            ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
        }
        return "#" + s;
    }
    if (v.is_object() && v.contains("r") && v.contains("g") && v.contains("b")) {
        auto byte = [](double x) {
            return static_cast<int>(std::clamp(std::lround(std::clamp(x, 0.0, 1.0) * 255.0), 0L, 255L));
        };
        std::ostringstream oss;
        oss << '#' << std::uppercase << std::hex << std::setfill('0')
            << std::setw(2) << byte(v.value("r", 1.0))
            << std::setw(2) << byte(v.value("g", 1.0))
            << std::setw(2) << byte(v.value("b", 1.0));
        if (v.contains("a") && v["a"].is_number()) {
            const int av = byte(v["a"].get<double>());
            if (av < 255) oss << std::setw(2) << av;
        }
        return oss.str();
    }
    return std::nullopt;
}

BilingualCaptionStyle parse_bilingual_style(const nlohmann::json& j) {
    BilingualCaptionStyle bs;
    if (!j.is_object()) return bs;
    auto str_k = [&](const char* k1, const char* k2) -> std::optional<std::string> {
        const char* k = j.contains(k1) ? k1 : (j.contains(k2) ? k2 : nullptr);
        if (!k || !j[k].is_string()) return std::nullopt;
        const std::string s = trim_copy(j[k].get<std::string>());
        return s.empty() ? std::nullopt : std::optional<std::string>(s);
    };
    auto num_k = [&](const char* k1, const char* k2) -> std::optional<double> {
        const char* k = j.contains(k1) ? k1 : (j.contains(k2) ? k2 : nullptr);
        if (!k || !j[k].is_number()) return std::nullopt;
        const double v = j[k].get<double>();
        return std::isfinite(v) ? std::optional<double>(v) : std::nullopt;
    };
    if (auto fn = str_k("fontName", "font_name")) bs.font_name = *fn;
    else if (auto fn2 = str_k("font", "font")) bs.font_name = *fn2;
    if (auto sz = num_k("size", "fontSize")) bs.size = std::clamp(*sz, 14.0, 160.0);
    else if (auto sz2 = num_k("font_size", "font_size")) bs.size = std::clamp(*sz2, 14.0, 160.0);
    if (auto ow = num_k("outlineWidth", "outline_width")) bs.outline_width = std::clamp(*ow, 0.0, 40.0);
    else if (auto ow2 = num_k("outline", "outline")) bs.outline_width = std::clamp(*ow2, 0.0, 40.0);
    if (auto sh = num_k("shadow", "shadow_distance")) bs.shadow = std::clamp(*sh, 0.0, 30.0);
    if (auto mv = num_k("marginV", "margin_v")) bs.margin_v = std::clamp(static_cast<int>(std::lround(*mv)), 0, 600);
    if (auto fi = num_k("fadeInMs", "fade_in_ms")) bs.fade_in_ms = std::clamp(static_cast<int>(std::lround(*fi)), 0, 2000);
    if (auto fo = num_k("fadeOutMs", "fade_out_ms")) bs.fade_out_ms = std::clamp(static_cast<int>(std::lround(*fo)), 0, 2000);
    if (j.contains("bold") && j["bold"].is_boolean()) bs.bold = j["bold"].get<bool>();
    if (j.contains("textColor")) bs.text_color_hex = normalize_hex_opt(j["textColor"]);
    else if (j.contains("text_color")) bs.text_color_hex = normalize_hex_opt(j["text_color"]);
    else if (j.contains("color")) bs.text_color_hex = normalize_hex_opt(j["color"]);
    if (j.contains("outlineColor")) bs.outline_color_hex = normalize_hex_opt(j["outlineColor"]);
    else if (j.contains("outline_color")) bs.outline_color_hex = normalize_hex_opt(j["outline_color"]);
    return bs;
}

} // namespace

void serialize_caption_style_v31_extensions(const CaptionStyle& style, nlohmann::json& st) {
    if (style.bilingual_style.has_value() && !style.bilingual_style->empty()) {
        const auto& bs = *style.bilingual_style;
        nlohmann::json bj = nlohmann::json::object();
        if (bs.font_name.has_value()) bj["fontName"] = *bs.font_name;
        if (bs.size.has_value()) bj["size"] = std::clamp(*bs.size, 14.0, 160.0);
        if (bs.outline_width.has_value()) bj["outlineWidth"] = std::clamp(*bs.outline_width, 0.0, 40.0);
        if (bs.shadow.has_value()) bj["shadow"] = std::clamp(*bs.shadow, 0.0, 30.0);
        if (bs.margin_v.has_value()) bj["marginV"] = std::clamp(*bs.margin_v, 0, 600);
        if (bs.fade_in_ms.has_value()) bj["fadeInMs"] = std::clamp(*bs.fade_in_ms, 0, 2000);
        if (bs.fade_out_ms.has_value()) bj["fadeOutMs"] = std::clamp(*bs.fade_out_ms, 0, 2000);
        if (bs.bold.has_value()) bj["bold"] = *bs.bold;
        if (bs.text_color_hex.has_value()) bj["textColor"] = *bs.text_color_hex;
        if (bs.outline_color_hex.has_value()) bj["outlineColor"] = *bs.outline_color_hex;
        st["bilingualStyle"] = std::move(bj);
    }
    if (style.ass_path.has_value() && !style.ass_path->empty()) {
        st["assPath"] = *style.ass_path;
    }
    if (style.margin_v.has_value()) {
        st["marginV"] = std::clamp(*style.margin_v, 0, 600);
    }
    if (style.fade_in_ms.has_value() && *style.fade_in_ms > 0) {
        st["fadeInMs"] = std::clamp(*style.fade_in_ms, 0, 2000);
    }
    if (style.fade_out_ms.has_value() && *style.fade_out_ms > 0) {
        st["fadeOutMs"] = std::clamp(*style.fade_out_ms, 0, 2000);
    }
}

void deserialize_caption_style_v31_extensions(const nlohmann::json& st, CaptionStyle& out) {
    if (!st.is_object()) return;
    const char* bsk = st.contains("bilingualStyle") ? "bilingualStyle"
                    : (st.contains("bilingual_style") ? "bilingual_style" : nullptr);
    if (bsk && st[bsk].is_object()) {
        auto parsed = parse_bilingual_style(st[bsk]);
        if (!parsed.empty()) out.bilingual_style = std::move(parsed);
    }
    const char* apk = st.contains("assPath") ? "assPath"
                    : (st.contains("ass_path") ? "ass_path" : nullptr);
    if (apk && st[apk].is_string()) {
        const std::string ap = trim_copy(st[apk].get<std::string>());
        if (!ap.empty()) out.ass_path = ap;
    }
    const char* mvk = st.contains("marginV") ? "marginV"
                    : (st.contains("margin_v") ? "margin_v" : nullptr);
    if (mvk && st[mvk].is_number()) {
        const double v = st[mvk].get<double>();
        if (std::isfinite(v)) out.margin_v = std::clamp(static_cast<int>(std::lround(v)), 0, 600);
    }
    const char* fik = st.contains("fadeInMs") ? "fadeInMs"
                    : (st.contains("fade_in_ms") ? "fade_in_ms" : nullptr);
    if (fik && st[fik].is_number()) {
        const double v = st[fik].get<double>();
        if (std::isfinite(v) && v > 0.0) out.fade_in_ms = std::clamp(static_cast<int>(std::lround(v)), 0, 2000);
    }
    const char* fok = st.contains("fadeOutMs") ? "fadeOutMs"
                    : (st.contains("fade_out_ms") ? "fade_out_ms" : nullptr);
    if (fok && st[fok].is_number()) {
        const double v = st[fok].get<double>();
        if (std::isfinite(v) && v > 0.0) out.fade_out_ms = std::clamp(static_cast<int>(std::lround(v)), 0, 2000);
    }
}

bool is_caption_style_v31_extension_key(const std::string& key) {
    return key == "bilingualStyle" || key == "bilingual_style" ||
           key == "assPath" || key == "ass_path" ||
           key == "marginV" || key == "margin_v" ||
           key == "fadeInMs" || key == "fade_in_ms" ||
           key == "fadeOutMs" || key == "fade_out_ms";
}

} // namespace directcut
