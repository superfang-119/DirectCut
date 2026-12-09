#pragma once

#include "directcut/audio_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/color_grade.hpp"
#include "directcut/fcpxml_exporter.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/magic_fastpath.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/project_health.hpp"
#include "directcut/room_io.hpp"
#include "directcut/script_edit.hpp"
#include "directcut/text_renderer.hpp"
#include "directcut/vision_multicam.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_set>

namespace directcut::mcp_detail {

struct ToolError : public std::runtime_error {
    using std::runtime_error::runtime_error;
};

inline double round3(double v) {
    return std::round(v * 1000.0) / 1000.0;
}

inline std::string to_upper(std::string s) {
    for (char& c : s) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return s;
}

inline std::string to_lower(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

inline std::string trim_str(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    const auto b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

inline std::string rgba_to_hex(const RGBA& c) {
    auto byte = [](double v) { return static_cast<int>(std::clamp(std::lround(v * 255.0), 0L, 255L)); };
    std::ostringstream oss;
    oss << '#' << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << byte(c.r)
        << std::setw(2) << byte(c.g)
        << std::setw(2) << byte(c.b);
    return oss.str();
}

inline std::optional<RGBA> parse_hex_color(const nlohmann::json& j) {
    if (!j.is_string()) return std::nullopt;
    std::string s = trim_str(j.get<std::string>());
    if (!s.empty() && s[0] == '#') s.erase(s.begin());
    if (s.size() != 6) throw ToolError("Colors are hex, like #FF4A1C.");
    for (char ch : s) {
        if (!std::isxdigit(static_cast<unsigned char>(ch))) throw ToolError("Colors are hex, like #FF4A1C.");
    }
    const unsigned int val = static_cast<unsigned int>(std::stoul(s, nullptr, 16));
    return RGBA{
        static_cast<double>((val >> 16) & 0xFF) / 255.0,
        static_cast<double>((val >> 8) & 0xFF) / 255.0,
        static_cast<double>(val & 0xFF) / 255.0,
        1.0
    };
}

inline std::optional<double> opt_num(const nlohmann::json& args, const std::string& key) {
    if (args.contains(key) && args[key].is_number()) return args[key].get<double>();
    return std::nullopt;
}

inline double req_num(const nlohmann::json& args, const std::string& key) {
    if (auto v = opt_num(args, key)) return *v;
    throw ToolError(key + " is needed, in seconds.");
}

inline double standard_fps(double fps) {
    static constexpr double kStd[] = {23.976, 24.0, 25.0, 29.97, 30.0, 50.0, 59.94, 60.0, 100.0, 119.88, 120.0};
    double best = 30.0;
    double best_d = 1e9;
    for (double s : kStd) {
        const double d = std::abs(fps - s);
        if (d < best_d) { best_d = d; best = s; }
    }
    return best;
}

inline nlohmann::json text_content(const std::string& s) {
    return nlohmann::json::array({{{"type", "text"}, {"text", s}}});
}

inline nlohmann::json json_content(const nlohmann::json& v) {
    return text_content(v.dump(2));
}

inline const MediaAsset& find_asset_arg(const nlohmann::json& args, const Project& p) {
    if (!args.contains("asset_id") || !args["asset_id"].is_string()) {
        throw ToolError("asset_id is needed (see list_media).");
    }
    const std::string q = args["asset_id"].get<std::string>();
    const std::string qu = to_upper(q);
    for (const auto& a : p.assets) {
        if (to_upper(a.id) == qu || a.name == q) return a;
    }
    throw ToolError("No library item with id " + q + ". list_media has them.");
}

inline const Clip& find_clip_arg(const nlohmann::json& args, const Project& p) {
    if (!args.contains("clip_id") || !args["clip_id"].is_string()) {
        throw ToolError("clip_id is needed (see get_project).");
    }
    const std::string qu = to_upper(args["clip_id"].get<std::string>());
    for (const auto& c : p.clips) {
        if (to_upper(c.id) == qu) {
            if (p.is_track_locked(c.track_id)) throw ToolError("That clip is on a locked track.");
            return c;
        }
    }
    throw ToolError("No clip with id " + args["clip_id"].get<std::string>() + ". get_project has them.");
}

inline std::string resolve_track_id(const std::string& name, const Project& p, TrackKind kind) {
    const std::string n = to_upper(trim_str(name));
    const char prefix = (kind == TrackKind::Video) ? 'V' : 'A';
    if (n.size() < 2 || n[0] != prefix) {
        throw ToolError(name + " isn't a " + (kind == TrackKind::Video ? "video track (V1, V2...)" : "audio track (A1, A2...)"));
    }
    int idx = 0;
    try { idx = std::stoi(n.substr(1)); } catch (...) { idx = 0; }
    const auto& list = (kind == TrackKind::Video) ? p.video_tracks : p.audio_tracks;
    if (idx < 1 || idx > static_cast<int>(list.size())) {
        throw ToolError("There's no " + n + "; there are " + std::to_string(list.size()) + ". add_track adds one.");
    }
    if (list[static_cast<size_t>(idx - 1)].locked) throw ToolError(n + " is locked.");
    return list[static_cast<size_t>(idx - 1)].id;
}

inline bool is_supported_media_ext(const std::filesystem::path& p) {
    static const std::set<std::string> kExts = {
        ".mp4", ".mov", ".mkv", ".webm", ".avi", ".mxf", ".ts", ".mts", ".m2ts", ".m4v",
        ".wav", ".mp3", ".aac", ".m4a", ".flac", ".ogg", ".opus",
        ".png", ".jpg", ".jpeg", ".webp", ".bmp"
    };
    return kExts.count(to_lower(p.extension().string())) > 0;
}

} // namespace directcut::mcp_detail
