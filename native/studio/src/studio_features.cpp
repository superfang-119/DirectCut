// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/studio_features.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>

#include "directcut/room_io.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_character_consistency.hpp"
#include "directstudio/studio_providers.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

std::string lower_ascii_f(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

std::string trim_copy(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n')) ++b;
    size_t e = s.size();
    while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n')) --e;
    return s.substr(b, e - b);
}

void write_atomic_utf8_file(const fs::path& dst, const std::string& content) {
    if (dst.has_parent_path()) {
        std::error_code ec;
        fs::create_directories(dst.parent_path(), ec);
    }
    const fs::path tmp = directcut::utf8_to_path(directcut::path_to_utf8(dst) + ".tmp");
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs.is_open()) return;
        ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
        ofs.flush();
    }
    std::error_code ec;
    fs::rename(tmp, dst, ec);
    if (ec) {
        fs::remove(dst, ec);
        ec.clear();
        fs::rename(tmp, dst, ec);
    }
}

std::string read_utf8_file(const fs::path& p) {
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs.is_open()) return {};
    return std::string((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
}

std::string sanitize_slug_f(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
            out.push_back(static_cast<char>(std::tolower(c)));
        }
    }
    return out.empty() ? "project" : out;
}

nlohmann::json make_lighting(
    const std::string& id,
    const std::string& name,
    const std::string& key_color,
    double key_int,
    double az,
    double el,
    const std::string& fill_color,
    double fill_int,
    const std::string& amb_color,
    double amb_int,
    const std::string& sky_top,
    const std::string& sky_bot,
    const std::string& fog_color,
    double fog_density) {
    return {
        {"id", id},
        {"name", name},
        {"keyColor", key_color},
        {"keyIntensity", key_int},
        {"keyAzimuthDeg", az},
        {"keyElevationDeg", el},
        {"fillColor", fill_color},
        {"fillIntensity", fill_int},
        {"ambientColor", amb_color},
        {"ambientIntensity", amb_int},
        {"skyTopColor", sky_top},
        {"skyBottomColor", sky_bot},
        {"fogColor", fog_color},
        {"fogDensity", fog_density}
    };
}

nlohmann::json make_actor(
    const std::string& id,
    const std::string& name,
    const std::string& role,
    double x,
    double y,
    double z,
    double rot_y,
    const std::string& pose,
    const std::string& color) {
    return {
        {"id", id},
        {"name", name},
        {"role", role},
        {"position", {x, y, z}},
        {"rotationY", rot_y},
        {"scale", 1.0},
        {"pose", pose},
        {"color", color},
        {"visible", true}
    };
}

nlohmann::json make_prop(
    const std::string& id,
    const std::string& name,
    const std::string& kind,
    double x,
    double y,
    double z,
    double rot_y,
    double sx,
    double sy,
    double sz,
    const std::string& color) {
    return {
        {"id", id},
        {"name", name},
        {"kind", kind},
        {"position", {x, y, z}},
        {"rotationY", rot_y},
        {"scale", {sx, sy, sz}},
        {"color", color}
    };
}

nlohmann::json make_camera(
    const std::string& id,
    const std::string& name,
    double lens_mm,
    double px,
    double py,
    double pz,
    double tx,
    double ty,
    double tz,
    const std::string& ratio,
    const std::string& shot_type) {
    const double fov = std::clamp(2.0 * std::atan(24.0 / (2.0 * std::max(12.0, lens_mm))) * 180.0 / 3.1415926535, 18.0, 95.0);
    return {
        {"id", id},
        {"name", name},
        {"lensMm", lens_mm},
        {"position", {px, py, pz}},
        {"target", {tx, ty, tz}},
        {"fov", std::round(fov * 10.0) / 10.0},
        {"aspectRatio", ratio},
        {"shotType", shot_type}
    };
}

std::vector<std::string> split_story_beats(const std::string& text) {
    std::vector<std::string> beats;
    std::string cur;
    for (size_t i = 0; i < text.size(); ++i) {
        const unsigned char c = static_cast<unsigned char>(text[i]);
        // Split on ASCII '.', '!', '?', ';', '\n' or UTF-8 Chinese '。', '！', '？', '；'
        bool is_sep = (c == '.' || c == '!' || c == '?' || c == ';' || c == '\n');
        size_t adv = 1;
        if (!is_sep && i + 2 < text.size() && c == 0xE3 && static_cast<unsigned char>(text[i + 1]) == 0x80 &&
            static_cast<unsigned char>(text[i + 2]) == 0x82) {
            is_sep = true;
            adv = 3;
        } else if (!is_sep && i + 2 < text.size() && c == 0xEF && static_cast<unsigned char>(text[i + 1]) == 0xBC &&
                   (static_cast<unsigned char>(text[i + 2]) == 0x81 ||
                    static_cast<unsigned char>(text[i + 2]) == 0x9F ||
                    static_cast<unsigned char>(text[i + 2]) == 0x9B)) {
            is_sep = true;
            adv = 3;
        }
        if (is_sep) {
            const std::string t = trim_copy(cur);
            if (!t.empty()) beats.push_back(t);
            cur.clear();
            i += (adv - 1);
        } else {
            cur.push_back(text[i]);
        }
    }
    const std::string tail = trim_copy(cur);
    if (!tail.empty()) beats.push_back(tail);
    return beats;
}

} // namespace

std::string current_iso8601_utc() {
    const auto now = std::chrono::system_clock::now();
    const std::time_t tt = std::chrono::system_clock::to_time_t(now);
    std::tm tm_utc{};
#ifdef _WIN32
    gmtime_s(&tm_utc, &tt);
#else
    gmtime_r(&tt, &tm_utc);
#endif
    std::ostringstream oss;
    oss << std::put_time(&tm_utc, "%Y-%m-%dT%H:%M:%SZ");
    return oss.str();
}

std::vector<std::string> list_stage3d_preset_ids() {
    return {
        "cyber_alley",
        "orbital_station",
        "tang_courtyard",
        "studio_portrait",
        "rooftop_noir",
        "kpop_runway"
    };
}

std::optional<nlohmann::json> make_stage3d_preset_json(const std::string& preset_id) {
    const std::string k = lower_ascii_f(preset_id);
    const std::string now = current_iso8601_utc();

    if (k == "cyber_alley") {
        return nlohmann::json{
            {"presetId", "cyber_alley"},
            {"sceneName", "雨夜霓虹巷口"},
            {"environment", "Wet asphalt urban alleyway at dusk with glowing cyan and amber neon signage"},
            {"groundSize", 22},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("cyber_neon", "青橙霓虹夜色", "#38bdf8", 1.35, 42, 34, "#fb7185", 0.75, "#1e293b", 0.45, "#0f172a", "#1e1b4b", "#0f172a", 0.04)},
            {"actors", nlohmann::json::array({
                make_actor("act_lead", "LinChen", "主角", -0.9, 0.0, 0.4, 28, "walk", "#38bdf8"),
                make_actor("act_rival", "HanMo", "对手", 1.1, 0.0, -0.8, -148, "talk", "#f43f5e")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_sign1", "霓虹灯箱柱", "screen", -2.8, 1.4, -1.6, 15, 0.5, 2.8, 0.25, "#06b6d4"),
                make_prop("pr_crate", "街角机箱", "crate", 2.3, 0.45, -1.4, -10, 0.9, 0.9, 0.9, "#475569"),
                make_prop("pr_lamp", "高街路灯", "lamp", -2.5, 1.9, 2.2, 0, 0.25, 3.8, 0.25, "#f59e0b")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "主镜 35mm 巷道全景", 35, 0.0, 1.75, 5.2, 0.0, 1.3, -0.3, "16:9", "wide"),
                make_camera("cam_mcu", "主控 50mm 主角近景", 50, -0.2, 1.58, 2.7, -0.8, 1.42, 0.4, "16:9", "mcu"),
                make_camera("cam_ots", "过肩 85mm 对峙反打", 85, -1.4, 1.56, 1.3, 1.0, 1.45, -0.7, "16:9", "ots")
            })},
            {"notes", "Cyber alley dual-character confrontation blocking"},
            {"updatedAt", now}
        };
    }

    if (k == "orbital_station") {
        return nlohmann::json{
            {"presetId", "orbital_station"},
            {"sceneName", "近地轨道观测舱"},
            {"environment", "Clean orbital space station observation deck with curved panorama window overlooking sunlit Earth limb"},
            {"groundSize", 20},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("orbital_cool", "轨道冷白太阳直射", "#e0f2fe", 1.45, -35, 28, "#38bdf8", 0.55, "#334155", 0.55, "#020617", "#0c4a6e", "#09111e", 0.015)},
            {"actors", nlohmann::json::array({
                make_actor("act_cmd", "CommanderSu", "指令长", -0.6, 0.0, 0.0, 18, "hero_stand", "#60a5fa"),
                make_actor("act_nav", "PilotLu", "领航员", 1.2, 0.0, -0.7, -135, "talk", "#34d399")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_console", "主控全息台", "table", 0.3, 0.48, -0.9, 0, 1.8, 0.96, 0.8, "#1e3a5f"),
                make_prop("pr_arch", "环形观测舷窗框", "arch", 0.0, 1.6, -3.4, 0, 5.6, 3.2, 0.35, "#64748b"),
                make_prop("pr_scr", "脉冲监测屏", "screen", 1.9, 1.35, -1.6, -30, 1.2, 0.8, 0.12, "#0ea5e9")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "广角 28mm 观测舱定场", 28, 0.0, 1.8, 4.9, 0.2, 1.35, -1.0, "16:9", "wide"),
                make_camera("cam_mcu", "50mm 指挥官近景", 50, -0.3, 1.56, 2.3, -0.6, 1.45, 0.0, "16:9", "mcu"),
                make_camera("cam_console", "85mm 控制台反打", 85, -0.8, 1.52, 1.2, 1.15, 1.35, -0.7, "16:9", "ots")
            })},
            {"notes", "Orbital station command deck layout"},
            {"updatedAt", now}
        };
    }

    if (k == "tang_courtyard") {
        return nlohmann::json{
            {"presetId", "tang_courtyard"},
            {"sceneName", "晨光朱廊庭院"},
            {"environment", "Traditional Chinese Tang-style timber corridor courtyard in soft golden morning sunlight with stone terrace"},
            {"groundSize", 20},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("tang_dawn", "晨光琥珀廊影", "#fde68a", 1.4, 52, 32, "#fed7aa", 0.65, "#78350f", 0.48, "#fef3c7", "#9a3412", "#451a03", 0.02)},
            {"actors", nlohmann::json::array({
                make_actor("act_lady", "ShenQing", "女主", -0.7, 0.0, 0.5, 35, "idle", "#fb7185"),
                make_actor("act_lord", "GuYan", "男主", 0.9, 0.0, -0.6, -145, "talk", "#fbbf24")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_col1", "朱漆廊柱左", "pillar", -2.2, 1.6, -1.2, 0, 0.36, 3.2, 0.36, "#991b1b"),
                make_prop("pr_col2", "朱漆廊柱右", "pillar", 2.2, 1.6, -1.2, 0, 0.36, 3.2, 0.36, "#991b1b"),
                make_prop("pr_tbl", "石案茶台", "table", 0.1, 0.38, -0.1, 0, 0.95, 0.76, 0.65, "#78716c"),
                make_prop("pr_lamp", "宫灯立柱", "lamp", -1.7, 1.1, 1.4, 0, 0.3, 2.2, 0.3, "#f59e0b")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "竖屏 35mm 朱廊全景", 35, 0.0, 1.65, 4.6, 0.0, 1.32, -0.2, "9:16", "wide"),
                make_camera("cam_hero", "85mm 女主定妆特写", 85, -0.15, 1.54, 2.2, -0.7, 1.46, 0.5, "9:16", "cu"),
                make_camera("cam_reverse", "50mm 廊柱反打", 50, -0.9, 1.55, 1.3, 0.9, 1.42, -0.6, "9:16", "ots")
            })},
            {"notes", "Tang courtyard vertical romance blocking"},
            {"updatedAt", now}
        };
    }

    if (k == "studio_portrait") {
        return nlohmann::json{
            {"presetId", "studio_portrait"},
            {"sceneName", "柔光肖像摄影棚"},
            {"environment", "Bright clean Scandinavian daylight photography studio with seamless warm backdrop and softbox key light"},
            {"groundSize", 16},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("studio_5500k", "5500K 清透棚拍三点光", "#fff7ed", 1.5, 38, 40, "#e0f2fe", 0.8, "#e2e8f0", 0.6, "#f8fafc", "#cbd5e1", "#e2e8f0", 0.0)},
            {"actors", nlohmann::json::array({
                make_actor("act_host", "AnchorLin", "主讲人", 0.0, 0.0, 0.0, 0, "talk", "#38bdf8")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_desk", "橡木展示台", "table", 0.0, 0.42, 0.75, 0, 1.4, 0.84, 0.65, "#d6b88d"),
                make_prop("pr_keylamp", "柔光主灯架", "lamp", 1.9, 1.25, 1.6, -35, 0.45, 2.5, 0.45, "#fef3c7"),
                make_prop("pr_backdrop", "弧形无影背景墙", "screen", 0.0, 1.6, -2.5, 0, 4.8, 3.2, 0.15, "#e2e8f0")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "50mm 标准人像中近景", 50, 0.0, 1.52, 2.6, 0.0, 1.42, 0.0, "9:16", "mcu"),
                make_camera("cam_product", "85mm 桌面微距特写", 85, 0.35, 1.12, 1.85, 0.0, 0.86, 0.75, "9:16", "cu"),
                make_camera("cam_wide", "35mm 全身定妆视图", 35, 0.0, 1.45, 4.2, 0.0, 1.05, 0.0, "9:16", "wide")
            })},
            {"notes", "Clean 3-point daylight portrait studio"},
            {"updatedAt", now}
        };
    }

    if (k == "rooftop_noir") {
        return nlohmann::json{
            {"presetId", "rooftop_noir"},
            {"sceneName", "都市天台对峙台"},
            {"environment", "Modern concrete rooftop terrace overlooking glass city skyline in crisp morning daylight"},
            {"groundSize", 22},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("rooftop_daylight", "5600K 天台清透侧逆光", "#fef9c3", 1.45, 58, 36, "#bae6fd", 0.7, "#94a3b8", 0.52, "#7dd3fc", "#f8fafc", "#cbd5e1", 0.01)},
            {"actors", nlohmann::json::array({
                make_actor("act_a", "LuFeng", "主角A", -0.8, 0.0, 0.2, 32, "talk", "#60a5fa"),
                make_actor("act_b", "XuWan", "角色B", 1.0, 0.0, -0.7, -142, "hero_stand", "#f59e0b")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_parapet", "天台女儿墙", "arch", 0.0, 0.55, -3.2, 0, 8.0, 1.1, 0.4, "#64748b"),
                make_prop("pr_door", "楼梯间铁门", "pillar", 2.9, 1.15, -1.5, -20, 1.1, 2.3, 0.45, "#475569"),
                make_prop("pr_ac", "通风机组箱", "crate", -2.7, 0.6, -1.8, 0, 1.2, 1.2, 0.9, "#94a3b8")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "35mm 天台双人定场", 35, 0.0, 1.72, 4.8, 0.0, 1.35, -0.2, "16:9", "wide"),
                make_camera("cam_cu_a", "85mm 主角A来电特写", 85, -0.1, 1.56, 2.1, -0.8, 1.46, 0.2, "16:9", "cu"),
                make_camera("cam_ots_b", "50mm 过肩反打角色B", 50, -1.25, 1.56, 1.0, 1.0, 1.44, -0.7, "16:9", "ots")
            })},
            {"notes", "Default rooftop confrontation 3-camera blocking"},
            {"updatedAt", now}
        };
    }

    if (k == "kpop_runway") {
        return nlohmann::json{
            {"presetId", "kpop_runway"},
            {"sceneName", "T台聚光灯主舞台"},
            {"environment", "Concert runway stage in muted Morandi slate tones with 5000K overhead followspot and deep dancer array"},
            {"groundSize", 24},
            {"gridEnabled", true},
            {"activeCameraId", "cam_master"},
            {"lighting", make_lighting("stage_5000k", "5000K 舞台顶光+青紫轮廓光", "#f8fafc", 1.55, 15, 62, "#c084fc", 0.75, "#334155", 0.42, "#1e1b4b", "#312e81", "#1e1b4b", 0.025)},
            {"actors", nlohmann::json::array({
                make_actor("act_center", "CenterVocal", "主唱C位", 0.0, 0.0, 1.2, 0, "action", "#e879f9"),
                make_actor("act_back_l", "DancerL", "左伴舞", -1.4, 0.0, -1.4, 10, "action", "#818cf8"),
                make_actor("act_back_r", "DancerR", "右伴舞", 1.4, 0.0, -1.4, -10, "action", "#818cf8")
            })},
            {"props", nlohmann::json::array({
                make_prop("pr_runway", "发光玻璃T台", "table", 0.0, 0.12, 0.0, 0, 3.2, 0.24, 7.2, "#475569"),
                make_prop("pr_led", "巨幕LED背景墙", "screen", 0.0, 2.1, -4.2, 0, 7.5, 3.8, 0.2, "#6366f1"),
                make_prop("pr_truss_l", "左追光灯架", "lamp", -3.2, 2.2, 1.5, 0, 0.35, 4.4, 0.35, "#a855f7")
            })},
            {"cameras", nlohmann::json::array({
                make_camera("cam_master", "35mm 主唱前景纵深", 35, 0.0, 1.55, 4.6, 0.0, 1.35, 0.4, "16:9", "wide"),
                make_camera("cam_hero_mcu", "85mm 主唱追光近景", 85, 0.25, 1.54, 3.1, 0.0, 1.48, 1.2, "16:9", "mcu"),
                make_camera("cam_low_orbit", "24mm 低机位广角仰拍", 24, -1.8, 0.85, 3.8, 0.0, 1.45, 0.2, "16:9", "low_angle")
            })},
            {"notes", "Foreground center star + deep background dancers"},
            {"updatedAt", now}
        };
    }

    return std::nullopt;
}

nlohmann::json normalize_stage3d_state(const nlohmann::json& raw) {
    const std::string pid = raw.is_object() ? raw.value("presetId", "rooftop_noir") : "rooftop_noir";
    nlohmann::json base = make_stage3d_preset_json(pid).value_or(*make_stage3d_preset_json("rooftop_noir"));
    if (!raw.is_object()) return base;

    for (const char* k : {"presetId", "sceneName", "environment", "activeCameraId", "notes"}) {
        if (raw.contains(k) && raw.at(k).is_string()) {
            base[k] = raw.at(k);
        }
    }
    if (raw.contains("groundSize") && raw.at("groundSize").is_number()) {
        base["groundSize"] = std::clamp(raw.at("groundSize").get<double>(), 6.0, 100.0);
    }
    if (raw.contains("gridEnabled") && raw.at("gridEnabled").is_boolean()) {
        base["gridEnabled"] = raw.at("gridEnabled").get<bool>();
    }
    if (raw.contains("lighting") && raw.at("lighting").is_object()) {
        for (auto it = raw.at("lighting").begin(); it != raw.at("lighting").end(); ++it) {
            base["lighting"][it.key()] = it.value();
        }
    }
    if (raw.contains("actors") && raw.at("actors").is_array()) {
        base["actors"] = raw.at("actors");
    }
    if (raw.contains("props") && raw.at("props").is_array()) {
        base["props"] = raw.at("props");
    }
    if (raw.contains("cameras") && raw.at("cameras").is_array() && !raw.at("cameras").empty()) {
        base["cameras"] = raw.at("cameras");
    }
    base["updatedAt"] = current_iso8601_utc();
    return base;
}

std::string compile_stage3d_camera_prompt(const nlohmann::json& stage3d, const std::string& camera_id) {
    const std::string env = stage3d.value("environment", "Clean sunlit modern filming set");
    const std::string target_cam = camera_id.empty() ? stage3d.value("activeCameraId", "") : camera_id;

    nlohmann::json chosen_cam = nlohmann::json::object();
    if (stage3d.contains("cameras") && stage3d.at("cameras").is_array()) {
        for (const auto& c : stage3d.at("cameras")) {
            if (c.value("id", "") == target_cam) {
                chosen_cam = c;
                break;
            }
        }
        if (chosen_cam.empty() && !stage3d.at("cameras").empty()) {
            chosen_cam = stage3d.at("cameras").at(0);
        }
    }

    const int lens_mm = chosen_cam.is_object() ? static_cast<int>(std::llround(chosen_cam.value("lensMm", 50.0))) : 50;
    const std::string shot_type = chosen_cam.is_object() ? chosen_cam.value("shotType", "medium") : "medium";
    const std::string ratio = chosen_cam.is_object() ? chosen_cam.value("aspectRatio", "16:9") : "16:9";

    std::string shot_phrase = "medium shot";
    if (shot_type == "wide") shot_phrase = "wide establishing shot";
    else if (shot_type == "mcu") shot_phrase = "medium close-up";
    else if (shot_type == "cu") shot_phrase = "close-up portrait";
    else if (shot_type == "ots") shot_phrase = "over-the-shoulder reverse shot";
    else if (shot_type == "low_angle") shot_phrase = "low-angle dynamic tracking shot";

    std::string lighting_phrase = "balanced natural key and soft fill lighting";
    if (stage3d.contains("lighting") && stage3d.at("lighting").is_object()) {
        const auto& l = stage3d.at("lighting");
        const int az = static_cast<int>(std::llround(l.value("keyAzimuthDeg", 45.0)));
        const int el = static_cast<int>(std::llround(l.value("keyElevationDeg", 35.0)));
        const std::string lid = l.value("id", "");
        if (lid.find("cyber") != std::string::npos) {
            lighting_phrase = "cyan and rose neon practical light at " + std::to_string(az) + "deg azimuth";
        } else if (lid.find("orbital") != std::string::npos) {
            lighting_phrase = "crisp cool orbital key illumination at " + std::to_string(el) + "deg elevation";
        } else if (lid.find("stage") != std::string::npos) {
            lighting_phrase = "independent 5000K overhead followspot with subtle purple rim separation";
        } else {
            lighting_phrase = "clean natural key light from " + std::to_string(az) + "deg azimuth and " + std::to_string(el) + "deg elevation";
        }
    }

    std::vector<std::string> actor_phrases;
    if (stage3d.contains("actors") && stage3d.at("actors").is_array()) {
        for (const auto& a : stage3d.at("actors")) {
            if (!a.value("visible", true)) continue;
            const std::string aname = a.value("name", "Subject");
            const std::string pose = a.value("pose", "idle");
            double px = 0.0;
            if (a.contains("position") && a.at("position").is_array() && !a.at("position").empty()) {
                px = a.at("position").at(0).get<double>();
            }
            const std::string side = (px < -0.25) ? "frame left" : ((px > 0.25) ? "frame right" : "center frame");
            std::string act = "standing composedly";
            if (pose == "walk") act = "walking steadily forward";
            else if (pose == "run") act = "moving briskly across frame";
            else if (pose == "talk") act = "speaking naturally with subtle hand gestures";
            else if (pose == "action") act = "performing rhythmic expressive choreography";
            else if (pose == "sit") act = "seated calmly";
            actor_phrases.push_back(aname + " positioned " + side + " " + act);
        }
    }

    std::ostringstream oss;
    oss << (ratio == "9:16" ? "Vertical 9:16 " : "16:9 ")
        << shot_phrase << " captured on " << lens_mm << "mm cinema lens, "
        << env << ", " << lighting_phrase;
    if (!actor_phrases.empty()) {
        oss << ", ";
        for (size_t i = 0; i < actor_phrases.size(); ++i) {
            if (i > 0) oss << " while ";
            oss << actor_phrases[i];
        }
    }
    oss << ", crisp natural skin texture, clean ambient room acoustics.";
    return oss.str();
}

nlohmann::json list_adapt_samples_json() {
    return nlohmann::json::array({
        {
            {"id", "sample_rooftop_betrayal"},
            {"title", "天台密信"},
            {"genre", "都市悬疑"},
            {"aspectRatio", "9:16"},
            {"style", "电影写实 35mm"},
            {"durationHint", "12s (4镜)"},
            {"logline", "天台一通加密来电引出旧搭档递来的密封档案，三句话撕开失踪案真相。"},
            {"storyText", "清晨天台风声骤起，林风接起匿名来电，对方警告他三分钟内离开大楼。楼梯间铁门被推开，前搭档苏晚拿着一份牛皮纸密封袋走出。林风追问为何此时现身，苏晚把信袋递到他面前，低声说出真正的幕后黑手就在楼下大厅。"},
            {"tags", {"都市悬疑", "9:16 竖屏", "强钩子"}}
        },
        {
            {"id", "sample_palace_reunion"},
            {"title", "朱廊旧约"},
            {"genre", "古装言情"},
            {"aspectRatio", "9:16"},
            {"style", "晨光古风写实"},
            {"durationHint", "12s (4镜)"},
            {"logline", "晨露未散的朱漆长廊，分别十年的青梅竹马因半枚玉佩重逢，一句旧约破防。"},
            {"storyText", "朱漆长廊晨光斜照，沈清手里攥着半枚温润白玉站在石柱旁等候。顾言快步穿过月洞门停在她三步之外，目光落在她掌心玉佩上微微一震。沈清抬眼问他还记不记得十年前桂花树下的约定，顾言从袖中取出另一半玉佩轻轻合拢。"},
            {"tags", {"古装言情", "9:16 竖屏", "情绪张力"}}
        },
        {
            {"id", "sample_orbital_signal"},
            {"title", "第三轨道脉冲"},
            {"genre", "科幻悬疑"},
            {"aspectRatio", "16:9"},
            {"style", "冷调硬科幻电影"},
            {"durationHint", "12s (4镜)"},
            {"logline", "近地轨道观测舱捕获来自地球背面的重复脉冲，领航员发现发信源竟是自己去年的呼号。"},
            {"storyText", "近地轨道观测舱内蓝白指示灯规律闪烁，指挥官苏衡俯身查看弧形舷窗外的晨昏线。领航员陆远突然拉响高频频谱图，屏幕上跳出一串只有他们小队才知道的加密呼号。苏衡下令立刻锁定坐标并保持静默通讯，陆远深吸一口气按下确认键准备迎战未知信号。"},
            {"tags", {"科幻", "16:9 横屏", "硬核调度"}}
        },
        {
            {"id", "sample_ink_lantern"},
            {"title", "竹林纸鹤引"},
            {"genre", "东方志怪漫剧"},
            {"aspectRatio", "16:9"},
            {"style", "水墨工笔动画"},
            {"durationHint", "9s (3镜)"},
            {"logline", "暮色竹林提灯寻路，一只朱砂折纸鹤从灯笼火光中苏醒，指引旅人走出迷阵。"},
            {"storyText", "黄昏竹林雾气流动，少年提着一盏暖黄纸灯在青石小径停下脚步。怀中那只朱砂折纸鹤突然微微颤动，迎着风展开双翼飞向竹梢。少年抬头望向远处散开的云雾与古刹飞檐，紧了紧斗笠迈步追随纸鹤而去。"},
            {"tags", {"东方志怪", "16:9 漫剧", "水墨动画"}}
        }
    });
}

nlohmann::json analyze_adapt_source(const nlohmann::json& args, std::string* err_out) {
    const std::string sample_id = args.value("sampleId", "");
    std::string story_text = trim_copy(args.value("storyText", ""));
    const std::string video_path = trim_copy(args.value("referenceVideoPath", ""));
    std::string title = trim_copy(args.value("title", ""));
    std::string genre = "都市短剧";
    std::string rec_ratio = args.value("aspectRatio", "");
    std::string rec_style = args.value("style", "");
    std::string source_type = "text";

    nlohmann::json matched_sample;
    if (!sample_id.empty()) {
        for (const auto& s : list_adapt_samples_json()) {
            if (s.value("id", "") == sample_id) {
                matched_sample = s;
                break;
            }
        }
        if (matched_sample.is_null()) {
            if (err_out) *err_out = "Unknown sampleId: " + sample_id;
            return {};
        }
        source_type = "sample";
        if (title.empty()) title = matched_sample.value("title", "短剧改编");
        if (story_text.empty()) story_text = matched_sample.value("storyText", "");
        genre = matched_sample.value("genre", genre);
        if (rec_ratio.empty()) rec_ratio = matched_sample.value("aspectRatio", "9:16");
        if (rec_style.empty()) rec_style = matched_sample.value("style", "电影写实 35mm");
    }

    nlohmann::json video_meta = nullptr;
    nlohmann::json extracted_frames = nlohmann::json::array();
    std::string contact_sheet_path;
    std::string analysis_engine = "deterministic_offline";
    const std::string use_vlm_mode = lower_ascii_f(args.value("useVlm", "auto"));
    const std::string explicit_vlm_provider = args.value("providerId", "");
    const int req_frame_count = std::clamp(args.value("frameCount", 4), 2, 9);
    if (!video_path.empty()) {
        std::error_code ec;
        if (!fs::exists(directcut::utf8_to_path(video_path), ec)) {
            if (err_out) *err_out = "Reference video not found: " + video_path;
            return {};
        }
        const MediaProbeInfo pb = probe_media_file(video_path, false);
        video_meta = {
            {"path", video_path},
            {"width", pb.width},
            {"height", pb.height},
            {"durationSec", pb.duration_sec},
            {"fps", pb.fps > 0.0 ? pb.fps : 24.0},
            {"hasAudio", pb.has_audio}
        };
        // Extract keyframes + build contact sheet via FFmpeg into temp cache dir
        const std::string ffmpeg = resolve_ffmpeg_executable();
        if (!ffmpeg.empty() && pb.ok && pb.width > 0) {
            const fs::path cache_dir = fs::temp_directory_path(ec) / "directcut_adapt_frames" / directcut::generate_uuid().substr(0, 8);
            fs::create_directories(cache_dir, ec);
            const double dur = pb.duration_sec > 0.4 ? pb.duration_sec : 2.0;
            std::vector<std::string> frame_files;
            for (int i = 0; i < req_frame_count; ++i) {
                const double t = (dur * (static_cast<double>(i) + 0.5)) / static_cast<double>(req_frame_count);
                std::ostringstream ts;
                ts << std::fixed << std::setprecision(3) << t;
                const fs::path fpath = cache_dir / ("kf_" + std::to_string(i + 1) + ".jpg");
                const ProcessRunResult fr = run_external_process(
                    ffmpeg,
                    {"-y", "-ss", ts.str(), "-i", video_path, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", directcut::path_to_utf8(fpath)},
                    {}, {}, 20, nullptr);
                if (fr.exit_code == 0 && fs::exists(fpath, ec) && fs::file_size(fpath, ec) > 0) {
                    const std::string fp_u8 = directcut::path_to_utf8(fpath);
                    frame_files.push_back(fp_u8);
                    extracted_frames.push_back(fp_u8);
                }
            }
            if (!frame_files.empty()) {
                const int cols = (frame_files.size() <= 4) ? 2 : 3;
                const int rows = static_cast<int>((frame_files.size() + cols - 1) / cols);
                const fs::path sheet_path = cache_dir / "contact_sheet.jpg";
                std::ostringstream tstr;
                tstr << "tile=" << cols << "x" << rows << ":margin=4:padding=4";
                const fs::path pattern_path = cache_dir / "kf_%d.jpg";
                const ProcessRunResult sr = run_external_process(
                    ffmpeg,
                    {"-y", "-start_number", "1", "-i", directcut::path_to_utf8(pattern_path), "-vf", tstr.str(), "-frames:v", "1", "-q:v", "3", directcut::path_to_utf8(sheet_path)},
                    {}, {}, 20, nullptr);
                if (sr.exit_code == 0 && fs::exists(sheet_path, ec) && fs::file_size(sheet_path, ec) > 0) {
                    contact_sheet_path = directcut::path_to_utf8(sheet_path);
                } else {
                    contact_sheet_path = frame_files.front();
                }
            }
        }
        source_type = "video";
        if (rec_ratio.empty() && pb.width > 0 && pb.height > 0) {
            rec_ratio = (pb.height > pb.width) ? "9:16" : "16:9";
        }
        if (title.empty()) {
            title = directcut::path_to_utf8(directcut::utf8_to_path(video_path).stem()) + " · 二创改编";
        }
        if (story_text.empty()) {
            std::ostringstream auto_txt;
            auto_txt << "参考视频素材（" << pb.width << "x" << pb.height << "，时长约 "
                     << std::fixed << std::setprecision(1) << (pb.duration_sec > 0.1 ? pb.duration_sec : 6.0)
                     << " 秒）开篇主角直面镜头抛出核心悬念。随后切换反打对手反应引发局势反转。最后以关键道具特写收束悬念留下下集钩子。";
            story_text = auto_txt.str();
        }
    }

    if (story_text.empty()) {
        if (err_out) *err_out = "adapt_short_drama analyze requires sampleId, storyText, or referenceVideoPath";
        return {};
    }
    if (title.empty()) title = "原创短剧改编";
    if (rec_ratio.empty()) rec_ratio = "9:16";
    if (rec_style.empty()) rec_style = "电影写实 35mm";

    // Heuristic genre & scene inference
    const bool is_ancient = (story_text.find("玉佩") != std::string::npos || story_text.find("朱漆") != std::string::npos ||
                             story_text.find("长廊") != std::string::npos || story_text.find("江湖") != std::string::npos ||
                             story_text.find("剑") != std::string::npos || genre.find("古") != std::string::npos);
    const bool is_scifi = (story_text.find("轨道") != std::string::npos || story_text.find("飞船") != std::string::npos ||
                           story_text.find("信号") != std::string::npos || story_text.find("脉冲") != std::string::npos ||
                           genre.find("科幻") != std::string::npos);
    const bool is_ink = (story_text.find("纸鹤") != std::string::npos || story_text.find("竹林") != std::string::npos ||
                         story_text.find("水墨") != std::string::npos || genre.find("志怪") != std::string::npos);

    if (sample_id.empty()) {
        if (is_ancient) genre = "古装言情";
        else if (is_scifi) genre = "科幻悬疑";
        else if (is_ink) genre = "东方志怪漫剧";
    }

    std::vector<std::string> beats = split_story_beats(story_text);
    if (beats.empty()) beats.push_back(story_text);
    while (beats.size() < 3) {
        beats.push_back(beats.back() + "（情绪进一步升级并推向结尾悬念）");
    }

    nlohmann::json causal = nlohmann::json::array();
    for (size_t i = 0; i < std::min<size_t>(beats.size(), 6); ++i) {
        const std::string cause = (i == 0) ? "开场情境触发" : beats[i - 1];
        const std::string effect = (i + 1 < beats.size()) ? beats[i + 1] : "完成本集强悬念钩子收尾";
        const int tension = std::min(10, static_cast<int>(4 + i * 2));
        causal.push_back({
            {"step", static_cast<int>(i + 1)},
            {"beat", beats[i]},
            {"cause", cause},
            {"effect", effect},
            {"tensionLevel", tension}
        });
    }

    nlohmann::json characters = nlohmann::json::array();
    nlohmann::json scenes = nlohmann::json::array();
    if (is_ancient) {
        characters.push_back({
            {"name", "沈清"}, {"role", "主角"}, {"archetype", "外柔内刚的世家女"},
            {"visualPrompt", "Young East Asian woman in clean pale celadon Tang-era silk hanfu, poised calm gaze, sunlit natural matte skin, 85mm portrait"},
            {"voiceStyle", "清冷克制、略带压抑颤音"}
        });
        characters.push_back({
            {"name", "顾言"}, {"role", "核心对手/恋人"}, {"archetype", "深沉守诺的青年将领"},
            {"visualPrompt", "East Asian young man in dark navy embroidered Tang robe, upright posture, warm morning sunlight along jawline"},
            {"voiceStyle", "沉稳低磁、斩钉截铁"}
        });
        scenes.push_back({
            {"tag", "SC_COURTYARD"}, {"name", "朱廊晨光庭院"}, {"timeOfDay", "清晨日光"},
            {"visualPrompt", "Traditional Chinese vermilion timber corridor courtyard bathed in crisp golden morning sunbeams, stone courtyard floor"}
        });
    } else if (is_scifi) {
        characters.push_back({
            {"name", "苏衡"}, {"role", "指令长"}, {"archetype", "冷静果决的航天指挥官"},
            {"visualPrompt", "East Asian woman commander in tailored charcoal orbital flight jacket, crisp cockpit instrument bounce light, 50mm lens"},
            {"voiceStyle", "干练果断、语速紧凑"}
        });
        characters.push_back({
            {"name", "陆远"}, {"role", "领航员"}, {"archetype", "敏锐执着的信号分析师"},
            {"visualPrompt", "Young East Asian male navigator in slate grey tactical jumpsuit sitting beside illuminated flight console"},
            {"voiceStyle", "警觉急促、带呼吸紧迫感"}
        });
        scenes.push_back({
            {"tag", "SC_ORBIT"}, {"name", "近地轨道观测舱"}, {"timeOfDay", "轨道恒定冷光"},
            {"visualPrompt", "Clean orbital space station observation deck with wide curved viewport overlooking sunlit blue Earth curve"}
        });
    } else if (is_ink) {
        characters.push_back({
            {"name", "青衫旅人"}, {"role", "主角"}, {"archetype", "提灯问道的少年"},
            {"visualPrompt", "Chinese ink wash animation youth in crisp indigo travel cloak holding warm paper lantern, sharp brush contour"},
            {"voiceStyle", "温润书卷气、轻缓留白"}
        });
        scenes.push_back({
            {"tag", "SC_BAMBOO"}, {"name", "暮色竹林石径"}, {"timeOfDay", "黄昏微光"},
            {"visualPrompt", "Chinese painterly ink-wash bamboo forest path in warm amber dusk glow, gentle mist drifting between slender stalks"}
        });
    } else {
        characters.push_back({
            {"name", "林风"}, {"role", "主角"}, {"archetype", "沉着敏锐的调查者"},
            {"visualPrompt", "East Asian man in tailored charcoal wool coat standing on sunlit rooftop, crisp daylight 5600K, natural matte skin"},
            {"voiceStyle", "冷静低沉、节奏稳健"}
        });
        characters.push_back({
            {"name", "苏晚"}, {"role", "关键访客"}, {"archetype", "握有底牌的昔日搭档"},
            {"visualPrompt", "East Asian woman in crisp beige trench coat holding sealed kraft dossier, natural morning light, 50mm portrait"},
            {"voiceStyle", "克制冷静、暗藏锋芒"}
        });
        scenes.push_back({
            {"tag", "SC_ROOFTOP"}, {"name", "都市天台"}, {"timeOfDay", "清晨日光"},
            {"visualPrompt", "Modern concrete rooftop terrace overlooking bright sunlit glass skyline in clean morning breeze"}
        });
    }

    const nlohmann::json directions = nlohmann::json::array({
        {
            {"id", "dir_suspense_hook"},
            {"title", "强钩子快节奏反转流"},
            {"hookStrategy", "前 3 秒直接抛出核心异常事件或对峙，每 2–3 秒切一次正反打"},
            {"tone", "紧凑 · 高张力 · 强悬念"},
            {"summary", "压缩铺垫，开场即入核心矛盾，末镜留出反问或核心物证定格。"},
            {"recommendedAspectRatio", rec_ratio},
            {"recommendedStyle", rec_style}
        },
        {
            {"id", "dir_cinematic_emotion"},
            {"title", "电影感细腻情绪流"},
            {"hookStrategy", "广角定场入戏 + 近景微表情 + 物件象征转场"},
            {"tone", "克制 · 沉浸 · 电影质地"},
            {"summary", "保留环境光影与人物停顿反应，增强台词潜台词与情感余韵。"},
            {"recommendedAspectRatio", "16:9"},
            {"recommendedStyle", "35mm 胶片写实"}
        },
        {
            {"id", "dir_dialogue_comedy"},
            {"title", "高密对白节奏反差流"},
            {"hookStrategy", "用密集口播/接话打断制造爽感与戏剧节奏反差"},
            {"tone", "轻快 · 高密对白 · 适合口型对齐"},
            {"summary", "强化每镜台词冲突与人物动作反应，适配 48kHz 配音与口型同步。"},
            {"recommendedAspectRatio", "9:16"},
            {"recommendedStyle", "明快日光现代剧"}
        }
    });

    // Optional VLM breakdown when keyframe contact sheet exists and useVlm != "off"
    std::string vlm_summary;
    if (use_vlm_mode != "off" && !contact_sheet_path.empty()) {
        const auto prov_opt = resolve_active_provider("vlm", explicit_vlm_provider);
        if (prov_opt.has_value()) {
            const std::string sys_p =
                "You are a senior short-drama story analyst. Inspect the attached video keyframe contact sheet and respond with strict JSON containing {\"logline\":string,\"genre\":string,\"causalSummary\":string}.";
            const std::string usr_p = "Analyze the visual beats, framing, lighting, and narrative hook of this reference video. Context hint: " + story_text;
            const ProviderCallResult vr = chat_vlm_via_provider(sys_p, usr_p, {contact_sheet_path}, explicit_vlm_provider, 45000);
            if (vr.ok && !vr.text.empty()) {
                analysis_engine = "provider_vlm:" + vr.provider_id;
                vlm_summary = vr.text;
                try {
                    const size_t lb = vr.text.find('{');
                    const size_t rb = vr.text.rfind('}');
                    if (lb != std::string::npos && rb != std::string::npos && rb > lb) {
                        const nlohmann::json vj = nlohmann::json::parse(vr.text.substr(lb, rb - lb + 1));
                        if (vj.contains("logline") && vj.at("logline").is_string() && !vj.at("logline").get<std::string>().empty()) {
                            beats[0] = vj.at("logline").get<std::string>();
                        }
                        if (vj.contains("genre") && vj.at("genre").is_string() && !vj.at("genre").get<std::string>().empty()) {
                            genre = vj.at("genre").get<std::string>();
                        }
                    }
                } catch (...) {
                }
            }
        }
    }

    return {
        {"ok", true},
        {"title", title},
        {"sourceType", source_type},
        {"sampleId", sample_id},
        {"videoMeta", video_meta},
        {"extractedFrames", std::move(extracted_frames)},
        {"contactSheetPath", contact_sheet_path},
        {"analysisEngine", analysis_engine},
        {"vlmSummary", vlm_summary},
        {"logline", beats[0]},
        {"genre", genre},
        {"causalChain", causal},
        {"characters", characters},
        {"scenes", scenes},
        {"directions", directions}
    };
}

nlohmann::json draft_adapt_script(const nlohmann::json& args, std::string* err_out) {
    std::string local_err;
    nlohmann::json analysis = analyze_adapt_source(args, &local_err);
    if (analysis.empty()) {
        if (err_out) *err_out = local_err;
        return {};
    }

    const std::string dir_id = args.value("directionId", "dir_suspense_hook");
    const std::string custom_dir = trim_copy(args.value("customDirection", ""));
    const std::string ratio = args.value("aspectRatio", "");
    const std::string style = args.value("style", "");
    const int req_shots = std::clamp(args.value("shotCount", 4), 2, 8);

    nlohmann::json chosen_dir = analysis["directions"][0];
    for (const auto& d : analysis["directions"]) {
        if (d.value("id", "") == dir_id) {
            chosen_dir = d;
            break;
        }
    }

    const std::string final_ratio = ratio.empty() ? chosen_dir.value("recommendedAspectRatio", "9:16") : ratio;
    const std::string final_style = style.empty() ? chosen_dir.value("recommendedStyle", "电影写实 35mm") : style;
    const std::string final_res = (final_ratio == "16:9") ? "768p" : "544p";

    const auto& chars = (args.contains("characters") && args.at("characters").is_array() && !args.at("characters").empty())
        ? args.at("characters")
        : analysis["characters"];
    const auto& scenes = (args.contains("scenes") && args.at("scenes").is_array() && !args.at("scenes").empty())
        ? args.at("scenes")
        : analysis["scenes"];
    const auto& causal = analysis["causalChain"];

    const std::string main_char = chars.empty() ? "主角" : chars[0].value("name", "主角");
    const std::string sec_char = chars.size() > 1 ? chars[1].value("name", main_char) : main_char;
    const std::string scene_tag = scenes.empty() ? "SC01" : scenes[0].value("tag", "SC01");
    const std::string scene_prompt = scenes.empty() ? "bright natural daylight environment" : scenes[0].value("visualPrompt", "");
    const std::string c0_prompt = chars.empty() ? "East Asian protagonist in clean modern attire" : chars[0].value("visualPrompt", "");
    const std::string c1_prompt = chars.size() > 1 ? chars[1].value("visualPrompt", c0_prompt) : c0_prompt;

    const bool fast_hook = (dir_id == "dir_suspense_hook");
    const bool dialogue_heavy = (dir_id == "dir_dialogue_comedy");
    const std::string ratio_prefix = (final_ratio == "9:16") ? "Vertical 9:16 " : "16:9 ";

    nlohmann::json shots = nlohmann::json::array();
    for (int i = 0; i < req_shots; ++i) {
        const bool is_first = (i == 0);
        const bool is_last = (i + 1 == req_shots);
        const std::string spk = (i % 2 == 0) ? main_char : sec_char;
        const std::string char_vp = (i % 2 == 0) ? c0_prompt : c1_prompt;
        const std::string beat_txt = (i < static_cast<int>(causal.size()))
            ? causal[i].value("beat", "剧情推进与冲突交锋")
            : (is_last ? "揭示最终反转并定格悬念" : "双方对话交锋升级");

        std::string shot_title;
        double dur = fast_hook ? 2.5 : (dialogue_heavy ? 3.0 : 3.5);
        std::string vis_action;
        std::string dlg;

        if (is_first) {
            shot_title = "开篇钩子 · 危机入画";
            dur = fast_hook ? 2.0 : 3.0;
            vis_action = "medium close-up opening hook, subject reacts sharply with focused eyes and steady hand movement";
            dlg = dialogue_heavy ? "等一下，这件事你早就知道对不对？" : "时间不多了，你到底在隐瞒什么？";
        } else if (is_last) {
            shot_title = "反转定格 · 下集悬念";
            dur = 3.0;
            vis_action = "decisive close-up reveal as subject extends crucial clue forward, slow steady push-in";
            dlg = "真相从来不在卷宗里，你看清楚这张照片背后。";
        } else if (i % 2 == 1) {
            shot_title = "同场反打 · 质问回应";
            vis_action = "reverse over-shoulder medium shot, counterpart turns calmly to confront speaker, shallow depth of field";
            dlg = "如果现在退缩，之前所有的线索都会立刻作废。";
        } else {
            shot_title = "局势推进 · 线索显现";
            vis_action = "medium tracking shot moving closer as posture shifts from defense to determination";
            dlg = "好，那我们就当面把最后一页翻开。";
        }

        if (!custom_dir.empty() && is_first) {
            shot_title = "定制开篇 · " + custom_dir.substr(0, std::min<size_t>(custom_dir.size(), 18));
        }

        std::ostringstream pss;
        pss << ratio_prefix << scene_prompt << ", " << char_vp << ", " << vis_action
            << ", natural soft daylight illumination, crisp matte skin texture, clean room ambience.";

        nlohmann::json cut = nullptr;
        if (!is_last) {
            cut = {
                {"kind", (i % 2 == 0) ? "action" : "reaction"},
                {"leadOut", "Subject turns gaze decisively toward counterpart across frame"},
                {"nextFrame", "Reverse medium shot catching immediate facial reaction and posture shift"},
                {"match", "consistent scene lighting and wardrobe details"}
            };
        }

        std::string code = "S";
        if (i + 1 < 10) code += "0";
        code += std::to_string(i + 1);

        nlohmann::json sh = {
            {"code", code},
            {"title", shot_title},
            {"sceneTag", scene_tag},
            {"mode", "t2va"},
            {"durationSec", dur},
            {"speaker", spk},
            {"dialogue", dlg + " (" + beat_txt.substr(0, std::min<size_t>(beat_txt.size(), 42)) + ")"},
            {"prompt", pss.str()},
            {"audioPrompt", "Crisp quiet room tone with clear spoken voice"},
            {"refNames", nlohmann::json::array({spk})}
        };
        if (!cut.is_null()) sh["cutToNext"] = cut;
        shots.push_back(std::move(sh));
    }

    return {
        {"ok", true},
        {"title", analysis.value("title", "短剧改编工程")},
        {"directionId", dir_id},
        {"aspectRatio", final_ratio},
        {"resolution", final_res},
        {"style", final_style},
        {"characters", chars},
        {"scenes", scenes},
        {"shots", shots}
    };
}

nlohmann::json load_recent_projects(const std::string& workspace_dir) {
    if (workspace_dir.empty()) return nlohmann::json::array();
    const fs::path p = directcut::utf8_to_path(workspace_dir) / "recent_projects.json";
    std::error_code ec;
    if (!fs::exists(p, ec)) return nlohmann::json::array();
    const std::string raw = read_utf8_file(p);
    if (raw.empty()) return nlohmann::json::array();
    try {
        nlohmann::json j = nlohmann::json::parse(raw);
        if (j.is_array()) {
            for (auto& item : j) {
                if (item.is_object()) {
                    const std::string pp = item.value("projectPath", "");
                    item["exists"] = !pp.empty() && fs::exists(directcut::utf8_to_path(pp), ec);
                }
            }
            return j;
        }
    } catch (...) {
    }
    return nlohmann::json::array();
}

nlohmann::json record_recent_project_entry(const std::string& workspace_dir, const nlohmann::json& entry) {
    if (workspace_dir.empty() || !entry.is_object()) return nlohmann::json::array();
    nlohmann::json list = load_recent_projects(workspace_dir);
    const std::string e_path = entry.value("projectPath", "");
    const std::string e_id = entry.value("id", "");

    nlohmann::json next = nlohmann::json::array();
    nlohmann::json cur = entry;
    if (!cur.contains("updatedAt") || cur.at("updatedAt").get<std::string>().empty()) {
        cur["updatedAt"] = current_iso8601_utc();
    }
    if (cur.value("id", "").empty()) {
        cur["id"] = directcut::generate_uuid();
    }
    next.push_back(cur);

    for (const auto& item : list) {
        if (!item.is_object()) continue;
        const std::string ip = item.value("projectPath", "");
        const std::string iid = item.value("id", "");
        if (!e_path.empty() && ip == e_path) continue;
        if (e_path.empty() && !e_id.empty() && iid == e_id) continue;
        next.push_back(item);
        if (next.size() >= 30) break;
    }

    const fs::path p = directcut::utf8_to_path(workspace_dir) / "recent_projects.json";
    write_atomic_utf8_file(p, next.dump(2) + "\n");
    return next;
}

nlohmann::json record_recent_project(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const std::string& project_path,
    const std::string& last_output_path,
    const std::string& template_id) {
    std::string ratio = "16:9";
    if (proj.target_height > proj.target_width) ratio = "9:16";
    else if (proj.target_height == proj.target_width) ratio = "1:1";

    nlohmann::json entry = {
        {"id", proj.id},
        {"name", proj.name},
        {"projectPath", project_path},
        {"workspaceDir", workspace_dir},
        {"shotCount", proj.shots.size()},
        {"aspectRatio", ratio},
        {"updatedAt", current_iso8601_utc()}
    };
    if (!template_id.empty()) entry["templateId"] = template_id;
    if (!last_output_path.empty()) entry["lastOutputPath"] = last_output_path;
    return record_recent_project_entry(workspace_dir, entry);
}

nlohmann::json build_and_write_share_manifest(
    const std::string& workspace_dir,
    const StudioProject& proj,
    const std::string& project_path,
    const std::string& output_path,
    const std::string& platform_preset) {
    const std::string plat = platform_preset.empty() ? "bilibili" : lower_ascii_f(platform_preset);
    double total_sec = 0.0;
    int takes_ready = 0;
    for (const auto& s : proj.shots) {
        if (const auto* tk = s.resolved_take()) {
            ++takes_ready;
            total_sec += tk->duration_sec > 0.05 ? tk->duration_sec : (static_cast<double>(s.frames) / std::max(1.0, s.fps));
        } else {
            total_sec += static_cast<double>(s.frames) / std::max(1.0, s.fps);
        }
    }
    total_sec = std::round(total_sec * 100.0) / 100.0;

    std::string ratio = "16:9";
    if (proj.target_height > proj.target_width) ratio = "9:16";
    else if (proj.target_height == proj.target_width) ratio = "1:1";
    const std::string resolution = std::to_string(proj.target_width) + "x" + std::to_string(proj.target_height);

    std::error_code ec;
    const bool out_exists = !output_path.empty() && fs::exists(directcut::utf8_to_path(output_path), ec);
    MediaProbeInfo pb;
    if (out_exists) {
        pb = probe_media_file(output_path, false);
    }

    const nlohmann::json titles = nlohmann::json::array({
        "【" + proj.name + "】全流程本地 AI 制片直出成片",
        proj.name + "｜" + std::to_string(proj.shots.size()) + " 镜连戏全片分享",
        "本地工作流实拍：" + proj.name + "（" + ratio + " 成片）"
    });
    const nlohmann::json hashtags = (plat == "x" || plat == "youtube")
        ? nlohmann::json::array({"#DirectStudio", "#AIFilm", "#LocalAI", "#ShortDrama"})
        : nlohmann::json::array({"#DirectStudio", "#AI短剧", "#本地AI视频", "#影视工作流"});

    const std::string desc = "使用 DirectStudio 本地工作台完成分镜编排、参考图绑定、48kHz 配音字幕与成片合流（共 " +
                             std::to_string(proj.shots.size()) + " 个镜头，总时长约 " +
                             std::to_string(static_cast<int>(std::llround(total_sec))) + " 秒）。";

    const nlohmann::json checklist = nlohmann::json::array({
        {{"label", "镜头成片覆盖"}, {"passed", takes_ready > 0}, {"detail", std::to_string(takes_ready) + "/" + std::to_string(proj.shots.size()) + " 镜已就绪"}},
        {{"label", "导出成片文件"}, {"passed", out_exists}, {"detail", out_exists ? output_path : "尚未指定或未生成成片文件"}},
        {{"label", "48kHz 音轨标准"}, {"passed", !out_exists || !pb.has_audio || pb.audio_sr == 48000}, {"detail", pb.has_audio ? (std::to_string(pb.audio_sr) + " Hz") : "无伴音或未探测"}},
        {{"label", "字幕轨配置"}, {"passed", !proj.subtitles.empty()}, {"detail", std::to_string(proj.subtitles.size()) + " 条字幕"}}
    });

    const std::string now = current_iso8601_utc();
    const std::string stem = sanitize_slug_f(proj.name);
    fs::path out_dir = !output_path.empty()
        ? directcut::utf8_to_path(output_path).parent_path()
        : (directcut::utf8_to_path(workspace_dir) / "deliver");
    if (out_dir.empty()) out_dir = directcut::utf8_to_path(workspace_dir) / "deliver";
    fs::create_directories(out_dir, ec);

    const std::string md_path = directcut::path_to_utf8(out_dir / ("share_manifest_" + stem + ".md"));
    const std::string json_path = directcut::path_to_utf8(out_dir / ("share_manifest_" + stem + ".json"));

    std::ostringstream md;
    md << "# 成片发布与分享清单 — " << proj.name << "\n\n"
       << "- **发布平台预设**: `" << plat << "`\n"
       << "- **画幅 / 分辨率**: `" << ratio << "` (`" << resolution << "`)\n"
       << "- **镜头数 / 总时长**: `" << proj.shots.size() << "` 镜 / `" << total_sec << "s`\n"
       << "- **成片路径**: `" << (output_path.empty() ? "待导出" : output_path) << "`\n"
       << "- **生成时间**: `" << now << "`\n\n"
       << "## 推荐标题\n";
    for (const auto& t : titles) md << "- " << t.get<std::string>() << "\n";
    md << "\n## 推荐标签\n";
    for (const auto& h : hashtags) md << h.get<std::string>() << " ";
    md << "\n\n## 发布简介\n" << desc << "\n\n## 交付质检核对\n";
    for (const auto& c : checklist) {
        md << "- [" << (c.value("passed", false) ? "x" : " ") << "] **" << c.value("label", "") << "**: " << c.value("detail", "") << "\n";
    }

    const std::string md_str = md.str();
    nlohmann::json manifest = {
        {"ok", true},
        {"projectName", proj.name},
        {"projectPath", project_path},
        {"outputPath", output_path},
        {"platformPreset", plat},
        {"aspectRatio", ratio},
        {"resolution", resolution},
        {"durationSec", total_sec},
        {"shotCount", proj.shots.size()},
        {"titleSuggestions", titles},
        {"hashtags", hashtags},
        {"description", desc},
        {"checklist", checklist},
        {"markdownPath", md_path},
        {"jsonPath", json_path},
        {"markdownContent", md_str},
        {"createdAt", now}
    };

    write_atomic_utf8_file(directcut::utf8_to_path(md_path), md_str);
    write_atomic_utf8_file(directcut::utf8_to_path(json_path), manifest.dump(2) + "\n");
    return manifest;
}

nlohmann::json consistency_lock_presets() {
    return {
        {"stylePresets", nlohmann::json::array({
            {{"id", "cinematic_realism"}, {"labelZh", "电影写实"}, {"labelEn", "Cinematic Realism"}, {"prompt", "Cinematic photorealistic film look, natural skin texture, soft motivated lighting, subtle film grain, shallow depth of field, high detail"}},
            {{"id", "guofeng_cyber_comic"}, {"labelZh", "国风赛博漫剧"}, {"labelEn", "Guofeng Cyber Comic"}, {"prompt", "Guofeng cyberpunk anime illustration style, crisp clean ink linework, cel shading, stylized flat color blocks, intricate costume motifs"}},
            {{"id", "korean_webtoon"}, {"labelZh", "韩系网漫"}, {"labelEn", "Korean Webtoon"}, {"prompt", "Polished Korean webtoon art style, clean line art, soft gradient shading, expressive character features, clean color separation"}},
            {{"id", "3d_anime_render"}, {"labelZh", "3D 动画电影"}, {"labelEn", "3D Animated Feature"}, {"prompt", "Stylized 3D animated feature film render, expressive character proportions, soft global illumination, smooth subsurface scattering, vibrant clean colors"}},
            {{"id", "watercolor_storybook"}, {"labelZh", "水彩绘本"}, {"labelEn", "Watercolor Storybook"}, {"prompt", "Delicate watercolor storybook illustration, visible paper texture, soft color washes, gentle brush strokes, warm hand-painted atmosphere"}},
            {{"id", "film_noir_mono"}, {"labelZh", "黑白黑色电影"}, {"labelEn", "Noir Monochrome Film"}, {"prompt", "Classic black and white film noir cinematography, dramatic chiaroscuro shadows, high contrast silver halide grain, atmospheric haze"}}
        })},
        {"palettePresets", nlohmann::json::array({
            {{"id", "teal_orange"}, {"labelZh", "青橙电影色"}, {"labelEn", "Teal & Orange"}, {"prompt", "Color palette anchored in rich teal shadows and warm orange highlights"}},
            {{"id", "ink_crimson_gold"}, {"labelZh", "墨红鎏金"}, {"labelEn", "Ink Crimson & Gold"}, {"prompt", "Color palette anchored in deep ink black, crimson red accents and warm metallic gold highlights"}},
            {{"id", "violet_magenta"}, {"labelZh", "紫罗兰洋红"}, {"labelEn", "Violet & Magenta"}, {"prompt", "Color palette anchored in electric violet and neon magenta tones with cool blue accents"}},
            {{"id", "warm_sunset"}, {"labelZh", "暖金落日"}, {"labelEn", "Warm Sunset Gold"}, {"prompt", "Warm golden hour palette of amber, honey and soft terracotta tones"}},
            {{"id", "muted_morandi"}, {"labelZh", "低饱和莫兰迪"}, {"labelEn", "Muted Morandi"}, {"prompt", "Low saturation muted Morandi color palette of dusty grey-blue, sage and warm beige"}},
            {{"id", "forest_earth"}, {"labelZh", "森系大地色"}, {"labelEn", "Forest Earth Tones"}, {"prompt", "Natural forest and earth palette of deep moss green, warm umber and cream highlights"}}
        })}
    };
}

namespace {

std::string preset_prompt_by_id(const nlohmann::json& presets, const char* groupKey, const std::string& id) {
    if (id.empty() || !presets.is_object() || !presets.contains(groupKey) || !presets.at(groupKey).is_array()) return "";
    for (const auto& item : presets.at(groupKey)) {
        if (item.value("id", std::string()) == id) return item.value("prompt", std::string());
    }
    return "";
}

std::string trim_lock_str(std::string s) {
    const size_t b = s.find_first_not_of(" \t\r\n");
    if (b == std::string::npos) return "";
    const size_t e = s.find_last_not_of(" \t\r\n");
    return s.substr(b, e - b + 1);
}

} // namespace

nlohmann::json normalize_consistency_lock(const nlohmann::json& raw) {
    const nlohmann::json src = raw.is_object() ? raw : nlohmann::json::object();
    nlohmann::json char_ids = nlohmann::json::array();
    if (src.contains("characterIds") && src.at("characterIds").is_array()) {
        std::set<std::string> seen;
        for (const auto& v : src.at("characterIds")) {
            if (v.is_string()) {
                const std::string id = trim_lock_str(v.get<std::string>());
                if (!id.empty() && seen.insert(id).second) char_ids.push_back(id);
            }
        }
    }
    nlohmann::json vb = nlohmann::json::object();
    if (src.contains("voiceBindings") && src.at("voiceBindings").is_object()) {
        for (auto it = src.at("voiceBindings").begin(); it != src.at("voiceBindings").end(); ++it) {
            if (it.value().is_string() && !trim_lock_str(it.value().get<std::string>()).empty()) {
                vb[it.key()] = trim_lock_str(it.value().get<std::string>());
            }
        }
    }
    nlohmann::json cp = nlohmann::json::object();
    if (src.contains("characterPrompts") && src.at("characterPrompts").is_object()) {
        for (auto it = src.at("characterPrompts").begin(); it != src.at("characterPrompts").end(); ++it) {
            if (it.value().is_string()) cp[it.key()] = it.value().get<std::string>();
        }
    }
    return {
        {"locked", src.value("locked", false)},
        {"characterIds", char_ids},
        {"stylePreset", trim_lock_str(src.value("stylePreset", std::string()))},
        {"palettePreset", trim_lock_str(src.value("palettePreset", std::string()))},
        {"stylePrompt", trim_lock_str(src.value("stylePrompt", std::string()))},
        {"voiceBindings", vb},
        {"characterPrompts", cp}
    };
}

StudioShot apply_consistency_lock_to_shot(const StudioShot& shot, const StudioProject& proj) {
    if (!proj.extra_fields.is_object() || !proj.extra_fields.contains("consistencyLock")) return shot;
    const nlohmann::json lock = normalize_consistency_lock(proj.extra_fields.at("consistencyLock"));
    if (!lock.value("locked", false)) return shot;

    StudioShot out = shot;
    const nlohmann::json presets = consistency_lock_presets();
    std::vector<std::string> parts;
    const std::string sp = preset_prompt_by_id(presets, "stylePresets", lock.value("stylePreset", std::string()));
    const std::string pp = preset_prompt_by_id(presets, "palettePresets", lock.value("palettePreset", std::string()));
    if (!sp.empty()) parts.push_back(sp);
    if (!pp.empty()) parts.push_back(pp);
    const std::string customSp = trim_lock_str(lock.value("stylePrompt", std::string()));
    if (!customSp.empty()) parts.push_back(customSp);

    const auto resolution = resolve_character_consistency(shot, proj);
    for (const auto& binding : resolution.bindings) {
        std::string desc = trim_lock_str(binding.identity_prompt);
        if (desc.size() > 600) desc = desc.substr(0, 600);
        if (!desc.empty()) parts.push_back("Recurring character appearance anchor: " + desc);
    }

    std::ostringstream suffix;
    for (size_t i = 0; i < parts.size(); ++i) {
        if (i > 0) suffix << ". ";
        suffix << parts[i];
    }
    const std::string suffix_str = suffix.str();
    if (!suffix_str.empty()) {
        std::string base_p = trim_lock_str(out.prompt);
        if (!base_p.empty() && (base_p.back() == '.' || base_p.back() == ',')) base_p.pop_back();
        out.prompt = base_p.empty() ? suffix_str : (base_p + ". " + suffix_str);
    }

    const bool inject_refs =
        (out.mode == ShotMode::Ref2VA) ||
        (out.mode == ShotMode::Image && out.image_task == "t2i" &&
         (out.image_model.find("ref2va") != std::string::npos || out.image_model.find("omniref") != std::string::npos));
    if (inject_refs) {
        for (const auto& binding : resolution.bindings) {
            for (const auto& ref : binding.refs) {
                const bool already = std::any_of(out.refs.begin(), out.refs.end(), [&](const ShotRefBinding& existing) {
                    return existing.asset_id == ref.asset_id && existing.role == ref.role;
                });
                if (!already) out.refs.push_back(ref);
            }
        }
    }

    if (!out.speaker.empty() && lock.contains("voiceBindings") && lock.at("voiceBindings").is_object()) {
        std::string v = lock.at("voiceBindings").value(out.speaker, std::string());
        if (v.empty()) {
            std::string target_low = out.speaker;
            std::transform(target_low.begin(), target_low.end(), target_low.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            for (auto it = lock.at("voiceBindings").begin(); it != lock.at("voiceBindings").end(); ++it) {
                std::string k = it.key();
                std::transform(k.begin(), k.end(), k.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
                if (k == target_low && it.value().is_string()) {
                    v = it.value().get<std::string>();
                    break;
                }
            }
        }
        if (!v.empty()) {
            if (!out.extra_fields.is_object()) out.extra_fields = nlohmann::json::object();
            out.extra_fields["lockedVoiceId"] = v;
            out.extra_fields["voiceId"] = v;
        }
    }

    if (!out.extra_fields.is_object()) out.extra_fields = nlohmann::json::object();
    nlohmann::json resolved = nlohmann::json::array();
    for (const auto& binding : resolution.bindings) resolved.push_back(to_json(binding));
    out.extra_fields["resolvedCharacterBindings"] = std::move(resolved);
    out.extra_fields["legacyCharacterFallback"] = resolution.legacy_fallback;
    out.extra_fields["characterResolutionFindings"] = resolution.findings;
    out.extra_fields["consistencyLockApplied"] = true;
    return out;
}

nlohmann::json preview_consistency_lock(const nlohmann::json& args, const StudioProject& proj) {
    StudioProject tmp = proj;
    nlohmann::json merged = proj.extra_fields.is_object() ? proj.extra_fields.value("consistencyLock", nlohmann::json::object()) : nlohmann::json::object();
    if (!merged.is_object()) merged = nlohmann::json::object();
    for (const char* key : {"locked", "characterIds", "stylePreset", "palettePreset", "stylePrompt", "voiceBindings", "characterPrompts"}) {
        if (args.contains(key)) merged[key] = args.at(key);
    }
    const nlohmann::json norm = normalize_consistency_lock(merged);
    tmp.extra_fields["consistencyLock"] = norm;

    StudioShot base;
    const std::string shot_id = args.value("shotId", std::string());
    if (!shot_id.empty()) {
        const auto* found = proj.find_shot(shot_id);
        if (!found) return {{"ok", false}, {"error", "Shot not found: " + shot_id}};
        base = *found;
    } else {
        base.mode = parse_shot_mode(args.value("mode", std::string("t2va"))).value_or(ShotMode::T2VA);
        base.prompt = args.value("prompt", std::string("A quiet street in morning light, gentle camera push forward"));
        base.speaker = args.value("speaker", std::string());
        base.image_model = args.value("imageModel", std::string("ideogram_4_6"));
        base.image_task = args.value("task", std::string("t2i"));
        base.mode = (base.mode == ShotMode::Image) ? ShotMode::Image : base.mode;
    }
    if (args.contains("prompt") && args.at("prompt").is_string() && !shot_id.empty()) {
        base.prompt = args.at("prompt").get<std::string>();
    }
    const StudioShot applied = apply_consistency_lock_to_shot(base, tmp);
    nlohmann::json ref_ids = nlohmann::json::array();
    for (const auto& b : applied.refs) ref_ids.push_back(b.asset_id);
    const auto budget = character_reference_budget(applied, tmp);
    return {
        {"ok", true},
        {"lock", norm},
        {"effectivePrompt", applied.prompt},
        {"promptInjected", applied.prompt != base.prompt},
        {"refAssetIds", ref_ids},
        {"refsAdded", static_cast<int>(applied.refs.size() - base.refs.size())},
        {"resolvedBindings", applied.extra_fields.value("resolvedCharacterBindings", nlohmann::json::array())},
        {"resolutionFindings", applied.extra_fields.value("characterResolutionFindings", nlohmann::json::array())},
        {"referenceBudget", budget},
        {"legacyFallback", applied.extra_fields.value("legacyCharacterFallback", false)},
        {"lockedVoiceId", applied.extra_fields.value("lockedVoiceId", std::string())}
    };
}

} // namespace directstudio
