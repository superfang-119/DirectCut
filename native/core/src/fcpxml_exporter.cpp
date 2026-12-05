#include "openeditroom/fcpxml_exporter.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <numeric>
#include <set>
#include <sstream>
#include <unordered_map>
#include <vector>

namespace openeditroom {

namespace {

struct Rational {
    int64_t num = 0;
    int64_t den = 1;

    Rational() = default;
    Rational(int64_t n, int64_t d) {
        if (d <= 0) d = 1;
        const int64_t g = std::gcd(std::abs(n), d);
        num = g > 0 ? (n / g) : n;
        den = g > 0 ? (d / g) : d;
    }

    double seconds() const { return static_cast<double>(num) / static_cast<double>(den); }

    std::string fcpxml() const {
        if (num == 0) return "0s";
        if (den == 1) return std::to_string(num) + "s";
        return std::to_string(num) + "/" + std::to_string(den) + "s";
    }

    static Rational frame_duration(double fps) {
        struct Cand { double fps; int64_t n; int64_t d; };
        static constexpr Cand kCands[] = {
            {23.976, 1001, 24000},
            {24.0,   100,  2400},
            {25.0,   100,  2500},
            {29.97,  1001, 30000},
            {30.0,   100,  3000},
            {50.0,   100,  5000},
            {59.94,  1001, 60000},
            {60.0,   100,  6000},
            {120.0,  100,  12000}
        };
        const Cand* best = nullptr;
        double best_diff = 0.05;
        for (const auto& c : kCands) {
            const double d = std::abs(c.fps - fps);
            if (d < best_diff) {
                best_diff = d;
                best = &c;
            }
        }
        if (best) return Rational(best->n, best->d);
        const int64_t r = std::max<int64_t>(1, static_cast<int64_t>(std::llround(fps)));
        return Rational(100, r * 100);
    }

    static Rational from_seconds(double s) {
        return Rational(static_cast<int64_t>(std::llround(s * 60000.0)), 60000);
    }

    Rational operator+(const Rational& o) const {
        return Rational(num * o.den + o.num * den, den * o.den);
    }
    Rational operator-(const Rational& o) const {
        return Rational(num * o.den - o.num * den, den * o.den);
    }
    bool operator<(const Rational& o) const { return num * o.den < o.num * den; }
    bool operator<=(const Rational& o) const { return num * o.den <= o.num * den; }
    bool operator>(const Rational& o) const { return num * o.den > o.num * den; }
};

std::string xml_escape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 16);
    for (char c : s) {
        switch (c) {
            case '&':  out += "&amp;"; break;
            case '<':  out += "&lt;"; break;
            case '>':  out += "&gt;"; break;
            case '"':  out += "&quot;"; break;
            case '\'': out += "&apos;"; break;
            default:   out.push_back(c); break;
        }
    }
    return out;
}

std::string fmt_num(double v) {
    const double rounded = std::round(v * 1000.0) / 1000.0;
    if (std::abs(rounded - std::round(rounded)) < 1e-6) {
        return std::to_string(static_cast<int64_t>(std::llround(rounded)));
    }
    char buf[64];
    std::snprintf(buf, sizeof(buf), "%.3f", rounded);
    std::string s(buf);
    while (!s.empty() && s.back() == '0') s.pop_back();
    if (!s.empty() && s.back() == '.') s.pop_back();
    return s;
}

std::string fmt_fps(double fps) {
    if (std::abs(fps - std::round(fps)) < 0.01) {
        return std::to_string(static_cast<int64_t>(std::llround(fps)));
    }
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%.2f", fps);
    return buf;
}

// Converts a local file path (Windows C:\... or POSIX /...) into RFC 8089 file:// URI.
std::string path_to_file_uri(const std::string& raw_path) {
    if (raw_path.rfind("file://", 0) == 0) return raw_path;
    std::string norm = raw_path;
    std::replace(norm.begin(), norm.end(), '\\', '/');
    std::string prefix = "file://";
    if (!norm.empty() && norm[0] != '/') prefix += "/";
    std::string out = prefix;
    static constexpr char kHex[] = "0123456789ABCDEF";
    for (unsigned char ch : norm) {
        const bool unreserved =
            (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ||
            ch == '-' || ch == '_' || ch == '.' || ch == '~' || ch == '/' || ch == ':';
        if (unreserved) {
            out.push_back(static_cast<char>(ch));
        } else {
            out.push_back('%');
            out.push_back(kHex[(ch >> 4) & 0xF]);
            out.push_back(kHex[ch & 0xF]);
        }
    }
    return out;
}

bool is_audio_track_audible(const Project& project, const Track& t) {
    if (t.muted) return false;
    bool any_solo = false;
    for (const auto& at : project.audio_tracks) {
        if (at.solo) { any_solo = true; break; }
    }
    return !any_solo || t.solo;
}

} // namespace

std::string generate_fcpxml_1_10(const Project& project, const std::string& title) {
    const std::string seq_name = title.empty() ? "Untitled" : title;
    const Rational seq_fd = Rational::frame_duration(project.fps);
    const double total_duration = std::max(project.duration(), seq_fd.seconds());
    const int64_t total_frames = std::max<int64_t>(1, static_cast<int64_t>(std::llround(total_duration / seq_fd.seconds())));
    const Rational seq_duration(total_frames * seq_fd.num, seq_fd.den);

    auto snap = [&](double seconds) -> Rational {
        const int64_t frames = static_cast<int64_t>(std::llround(std::max(0.0, seconds) / seq_fd.seconds()));
        return Rational(frames * seq_fd.num, seq_fd.den);
    };

    // 1. Identify linked video+audio pairs sharing identical timing/asset so they export as a single <asset-clip>.
    std::unordered_map<std::string, const Clip*> linked_audio_by_video;
    std::set<std::string> consumed_audio_ids;
    std::vector<const Clip*> audio_clips;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio) audio_clips.push_back(&c);
    }
    for (const auto& v : project.clips) {
        if (v.kind != ClipKind::Video || !v.link_id.has_value() || !v.asset_id.has_value() || v.is_freeze()) continue;
        for (const auto* a : audio_clips) {
            if (!a->link_id.has_value() || !a->asset_id.has_value()) continue;
            if (*a->link_id != *v.link_id || *a->asset_id != *v.asset_id) continue;
            if (consumed_audio_ids.count(a->id) || a->is_freeze()) continue;
            if (std::abs(a->start - v.start) < 1e-4 &&
                std::abs(a->duration - v.duration) < 1e-4 &&
                std::abs(a->source_start - v.source_start) < 1e-4 &&
                std::abs(a->speed - v.speed) < 1e-4 &&
                a->is_reversed() == v.is_reversed()) {
                linked_audio_by_video[v.id] = a;
                consumed_audio_ids.insert(a->id);
                break;
            }
        }
    }

    // 2. Track lookup maps.
    std::unordered_map<std::string, int> video_track_idx;
    std::unordered_map<std::string, const Track*> video_track_by_id;
    for (size_t i = 0; i < project.video_tracks.size(); ++i) {
        video_track_idx[project.video_tracks[i].id] = static_cast<int>(i);
        video_track_by_id[project.video_tracks[i].id] = &project.video_tracks[i];
    }
    std::unordered_map<std::string, int> audio_track_idx;
    std::unordered_map<std::string, const Track*> audio_track_by_id;
    for (size_t i = 0; i < project.audio_tracks.size(); ++i) {
        audio_track_idx[project.audio_tracks[i].id] = static_cast<int>(i);
        audio_track_by_id[project.audio_tracks[i].id] = &project.audio_tracks[i];
    }

    // 3. Allocate FCPXML resource IDs (r1 = sequence format).
    int next_rid = 2;
    auto alloc_id = [&]() { return "r" + std::to_string(next_rid++); };

    std::set<std::string> used_asset_ids;
    for (const auto& c : project.clips) {
        if (c.asset_id.has_value()) used_asset_ids.insert(*c.asset_id);
    }

    std::vector<const MediaAsset*> used_assets;
    std::unordered_map<std::string, std::string> asset_res_id;
    std::unordered_map<std::string, std::string> asset_fmt_id;
    for (const auto& a : project.assets) {
        if (!used_asset_ids.count(a.id)) continue;
        used_assets.push_back(&a);
        if (a.kind == MediaKind::Video || a.kind == MediaKind::Image) {
            if (a.width == project.width && a.height == project.height && std::abs(a.fps - project.fps) < 0.05) {
                asset_fmt_id[a.id] = "r1";
            } else {
                asset_fmt_id[a.id] = alloc_id();
            }
        }
        asset_res_id[a.id] = alloc_id();
    }

    bool needs_dissolve = false, needs_title = false, needs_solid = false;
    for (const auto& c : project.clips) {
        if (c.transition_in.has_value()) needs_dissolve = true;
        if (c.kind == ClipKind::Text) needs_title = true;
        if (c.kind == ClipKind::Solid) needs_solid = true;
    }
    const std::string dissolve_id = needs_dissolve ? alloc_id() : "";
    const std::string title_id = needs_title ? alloc_id() : "";
    const std::string solid_id = needs_solid ? alloc_id() : "";

    // 4. Partition primary storyline (V1) and connected clips (V2+ => +1,+2..., standalone A1+ => -1,-2...).
    const std::string v1_id = project.video_tracks.empty() ? "" : project.video_tracks[0].id;
    std::vector<const Clip*> v1_clips;
    struct ConnectedItem { const Clip* clip; int lane; };
    std::vector<ConnectedItem> connected;

    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio) {
            if (consumed_audio_ids.count(c.id)) continue;
            auto it = audio_track_idx.find(c.track_id);
            const int idx = (it != audio_track_idx.end()) ? it->second : 0;
            connected.push_back({&c, -(idx + 1)});
        } else if (c.track_id == v1_id) {
            v1_clips.push_back(&c);
        } else {
            auto it = video_track_idx.find(c.track_id);
            const int idx = (it != video_track_idx.end()) ? it->second : 1;
            connected.push_back({&c, std::max(1, idx)});
        }
    }
    std::sort(v1_clips.begin(), v1_clips.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
    std::sort(connected.begin(), connected.end(), [](const ConnectedItem& a, const ConnectedItem& b) {
        if (std::abs(a.clip->start - b.clip->start) > 1e-6) return a.clip->start < b.clip->start;
        return a.lane < b.lane;
    });

    struct SpineSegment {
        Rational offset;
        Rational duration;
        const Clip* clip = nullptr;
        std::optional<Transition> transition_in;
        std::vector<ConnectedItem> children;
        std::vector<const Marker*> markers;
    };

    std::vector<SpineSegment> segments;
    Rational cursor(0, seq_fd.den);
    for (const auto* clip : v1_clips) {
        const Rational start = snap(clip->start);
        const Rational end = std::max(Rational(start.num + seq_fd.num, seq_fd.den), snap(clip->end()));
        if (start > cursor) {
            segments.push_back({cursor, start - cursor, nullptr, std::nullopt, {}, {}});
            cursor = start;
        }
        const Rational actual_start = std::max(start, cursor);
        const Rational dur = std::max(seq_fd, end - actual_start);
        std::optional<Transition> trans;
        if (clip->transition_in.has_value() && !segments.empty() && segments.back().clip != nullptr) {
            trans = clip->transition_in;
        }
        segments.push_back({actual_start, dur, clip, trans, {}, {}});
        cursor = actual_start + dur;
    }
    if (cursor < seq_duration) {
        segments.push_back({cursor, seq_duration - cursor, nullptr, std::nullopt, {}, {}});
    }
    if (segments.empty()) {
        segments.push_back({Rational(0, seq_fd.den), seq_duration, nullptr, std::nullopt, {}, {}});
    }

    auto find_segment_for = [&](const Rational& t) -> size_t {
        size_t best = 0;
        for (size_t i = 0; i < segments.size(); ++i) {
            if (segments[i].offset <= t) best = i;
        }
        return best;
    };
    for (const auto& item : connected) {
        segments[find_segment_for(snap(item.clip->start))].children.push_back(item);
    }
    if (project.markers.has_value()) {
        std::vector<const Marker*> ms;
        for (const auto& m : *project.markers) ms.push_back(&m);
        std::sort(ms.begin(), ms.end(), [](const Marker* a, const Marker* b) { return a->time < b->time; });
        for (const auto* m : ms) {
            segments[find_segment_for(snap(m->time))].markers.push_back(m);
        }
    }

    auto emit_clip = [&](const Clip& clip, const Rational& offset, const Rational& duration,
                         std::optional<int> lane, const std::string& nested_xml, const std::string& indent) -> std::string {
        const std::string lane_attr = lane.has_value() ? (" lane=\"" + std::to_string(*lane) + "\"") : "";
        std::string enabled_attr;
        if (clip.kind == ClipKind::Audio) {
            auto it = audio_track_by_id.find(clip.track_id);
            const bool audible = (it != audio_track_by_id.end()) ? is_audio_track_audible(project, *it->second) : true;
            if (!audible) enabled_attr = " enabled=\"0\"";
        } else {
            auto it = video_track_by_id.find(clip.track_id);
            if (it != video_track_by_id.end() && it->second->hidden) enabled_attr = " enabled=\"0\"";
        }

        std::string inner;
        if (clip.is_transformable() && clip.transform.has_value() && !clip.transform->is_identity()) {
            const auto& tr = *clip.transform;
            const double aspect = static_cast<double>(project.width) / std::max(1, project.height);
            const double px = tr.x * 100.0 * aspect;
            const double py = -tr.y * 100.0;
            inner += indent + "    <adjust-transform position=\"" + fmt_num(px) + " " + fmt_num(py) +
                     "\" scale=\"" + fmt_num(tr.scale) + " " + fmt_num(tr.scale) + "\"/>\n";
        }
        if (clip.is_freeze() || (clip.plays_source() && std::abs(clip.speed - 1.0) > 1e-4)) {
            const Rational src_s = Rational::from_seconds(clip.source_start);
            const Rational src_e = clip.is_freeze() ? src_s : Rational::from_seconds(clip.source_start + clip.source_length());
            inner += indent + "    <timeMap>\n";
            inner += indent + "        <timept time=\"0s\" value=\"" + src_s.fcpxml() + "\" interp=\"smooth2\"/>\n";
            inner += indent + "        <timept time=\"" + duration.fcpxml() + "\" value=\"" + src_e.fcpxml() + "\" interp=\"smooth2\"/>\n";
            inner += indent + "    </timeMap>\n";
        }
        auto append_volume = [&](double gain_db, bool muted) {
            if (muted) {
                inner += indent + "    <adjust-volume amount=\"-96dB\"/>\n";
            } else if (std::abs(gain_db) > 0.05) {
                inner += indent + "    <adjust-volume amount=\"" + fmt_num(gain_db) + "dB\"/>\n";
            }
        };

        if (clip.kind == ClipKind::Text) {
            const std::string ref = title_id.empty() ? "rTitle" : title_id;
            const std::string style_id = "ts_" + clip.id.substr(0, std::min<size_t>(8, clip.id.size()));
            const std::string txt = xml_escape(clip.text.text);
            const std::string font = xml_escape(clip.text.font_name.empty() ? "Helvetica" : clip.text.font_name);
            const std::string col = fmt_num(clip.text.color.r) + " " + fmt_num(clip.text.color.g) + " " +
                                    fmt_num(clip.text.color.b) + " " + fmt_num(clip.text.color.a);
            const std::string bold_attr = clip.text.bold ? " bold=\"1\"" : "";
            std::string out = indent + "<title ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                              "\" name=\"" + txt + "\" duration=\"" + duration.fcpxml() + "\" start=\"0s\"" + enabled_attr + ">\n";
            out += indent + "    <text>\n";
            out += indent + "        <text-style ref=\"" + style_id + "\">" + txt + "</text-style>\n";
            out += indent + "    </text>\n";
            out += indent + "    <text-style-def id=\"" + style_id + "\">\n";
            out += indent + "        <text-style font=\"" + font + "\" fontSize=\"" + fmt_num(clip.text.size) +
                   "\" fontColor=\"" + col + "\"" + bold_attr + " alignment=\"center\"/>\n";
            out += indent + "    </text-style-def>\n";
            out += inner + nested_xml;
            out += indent + "</title>\n";
            return out;
        }
        if (clip.kind == ClipKind::Solid) {
            const std::string ref = solid_id.empty() ? "rSolid" : solid_id;
            const std::string col = fmt_num(clip.color.r) + " " + fmt_num(clip.color.g) + " " +
                                    fmt_num(clip.color.b) + " " + fmt_num(clip.color.a);
            std::string out = indent + "<video ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                              "\" name=\"Solid\" duration=\"" + duration.fcpxml() + "\" start=\"0s\"" + enabled_attr + ">\n";
            out += indent + "    <param name=\"Color\" key=\"9999/999166631/999166633/5/999166635\" value=\"" + col + "\"/>\n";
            out += inner + nested_xml;
            out += indent + "</video>\n";
            return out;
        }
        if (clip.kind == ClipKind::Image) {
            if (!clip.asset_id.has_value() || !asset_res_id.count(*clip.asset_id)) {
                return indent + "<gap offset=\"" + offset.fcpxml() + "\" duration=\"" + duration.fcpxml() + "\"/>\n";
            }
            const auto* asset = project.find_asset(*clip.asset_id);
            const std::string name = xml_escape(asset ? asset->name : "Image");
            const std::string ref = asset_res_id[*clip.asset_id];
            if (inner.empty() && nested_xml.empty()) {
                return indent + "<video ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                       "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"0s\"" + enabled_attr + "/>\n";
            }
            return indent + "<video ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                   "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"0s\"" + enabled_attr + ">\n" +
                   inner + nested_xml + indent + "</video>\n";
        }
        if (clip.kind == ClipKind::Video) {
            if (!clip.asset_id.has_value() || !asset_res_id.count(*clip.asset_id)) {
                return indent + "<gap offset=\"" + offset.fcpxml() + "\" duration=\"" + duration.fcpxml() + "\"/>\n";
            }
            const auto* asset = project.find_asset(*clip.asset_id);
            const std::string name = xml_escape(asset ? asset->name : "Clip");
            const std::string ref = asset_res_id[*clip.asset_id];
            const Rational src_s = clip.is_freeze() ? Rational(0, seq_fd.den) : snap(clip.source_start);
            std::string tag = "video";
            auto lit = linked_audio_by_video.find(clip.id);
            if (lit != linked_audio_by_video.end()) {
                tag = "asset-clip";
                const Clip* la = lit->second;
                auto tit = audio_track_by_id.find(la->track_id);
                const bool audible = (tit != audio_track_by_id.end()) ? is_audio_track_audible(project, *tit->second) : true;
                const double total_db = la->gain_db + ((tit != audio_track_by_id.end()) ? tit->second->gain_db : 0.0);
                append_volume(total_db, !audible);
            } else if (asset && !asset->has_audio) {
                tag = "asset-clip";
            }
            std::string fmt_attr;
            auto fit = asset_fmt_id.find(*clip.asset_id);
            if (fit != asset_fmt_id.end()) fmt_attr = " format=\"" + fit->second + "\"";
            if (inner.empty() && nested_xml.empty()) {
                return indent + "<" + tag + " ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                       "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"" + src_s.fcpxml() + "\"" +
                       fmt_attr + enabled_attr + "/>\n";
            }
            return indent + "<" + tag + " ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                   "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"" + src_s.fcpxml() + "\"" +
                   fmt_attr + enabled_attr + ">\n" + inner + nested_xml + indent + "</" + tag + ">\n";
        }
        // ClipKind::Audio
        if (!clip.asset_id.has_value() || !asset_res_id.count(*clip.asset_id)) return "";
        const auto* asset = project.find_asset(*clip.asset_id);
        const std::string name = xml_escape(asset ? asset->name : "Audio");
        const std::string ref = asset_res_id[*clip.asset_id];
        const Rational src_s = snap(clip.source_start);
        auto tit = audio_track_by_id.find(clip.track_id);
        const bool audible = (tit != audio_track_by_id.end()) ? is_audio_track_audible(project, *tit->second) : true;
        const double total_db = clip.gain_db + ((tit != audio_track_by_id.end()) ? tit->second->gain_db : 0.0);
        append_volume(total_db, !audible);
        const std::string tag = (asset && asset->kind == MediaKind::Audio) ? "asset-clip" : "audio";
        if (inner.empty() && nested_xml.empty()) {
            return indent + "<" + tag + " ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
                   "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"" + src_s.fcpxml() +
                   "\" role=\"dialogue\"" + enabled_attr + "/>\n";
        }
        return indent + "<" + tag + " ref=\"" + ref + "\"" + lane_attr + " offset=\"" + offset.fcpxml() +
               "\" name=\"" + name + "\" duration=\"" + duration.fcpxml() + "\" start=\"" + src_s.fcpxml() +
               "\" role=\"dialogue\"" + enabled_attr + ">\n" + inner + nested_xml + indent + "</" + tag + ">\n";
    };

    // 5. Assemble final FCPXML 1.10 document.
    std::ostringstream xml;
    xml << "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        << "<!DOCTYPE fcpxml>\n"
        << "<fcpxml version=\"1.10\">\n"
        << "    <resources>\n";
    const std::string color_space = project.hdr.value_or(false) ? "9-18-9 (Rec. 2020 HLG)" : "1-1-1 (Rec. 709)";
    xml << "        <format id=\"r1\" name=\"FFVideoFormat" << project.height << "p" << fmt_fps(project.fps)
        << "\" frameDuration=\"" << seq_fd.fcpxml() << "\" width=\"" << project.width << "\" height=\"" << project.height
        << "\" colorSpace=\"" << color_space << "\"/>\n";

    for (const auto* a : used_assets) {
        auto fit = asset_fmt_id.find(a->id);
        if (fit == asset_fmt_id.end() || fit->second == "r1") continue;
        const Rational fd = Rational::frame_duration(a->fps > 0.0 ? a->fps : project.fps);
        xml << "        <format id=\"" << fit->second << "\" frameDuration=\"" << fd.fcpxml()
            << "\" width=\"" << std::max(2, a->width) << "\" height=\"" << std::max(2, a->height) << "\"/>\n";
    }

    for (const auto* a : used_assets) {
        auto rit = asset_res_id.find(a->id);
        if (rit == asset_res_id.end()) continue;
        const std::string src = xml_escape(path_to_file_uri(a->path));
        const std::string name = xml_escape(a->name);
        const Rational dur = (a->kind == MediaKind::Image)
            ? Rational(0, seq_fd.den)
            : snap(std::max(a->duration, seq_fd.seconds()));
        const bool has_video = (a->kind == MediaKind::Video || a->kind == MediaKind::Image);
        const bool has_audio = (a->kind == MediaKind::Audio || a->has_audio);
        xml << "        <asset id=\"" << rit->second << "\" name=\"" << name
            << "\" start=\"0s\" duration=\"" << dur.fcpxml() << "\"";
        if (has_video) {
            xml << " hasVideo=\"1\"";
            auto fit = asset_fmt_id.find(a->id);
            if (fit != asset_fmt_id.end()) xml << " format=\"" << fit->second << "\"";
        }
        if (has_audio) {
            xml << " hasAudio=\"1\" audioSources=\"1\" audioChannels=\"2\" audioRate=\"48000\"";
        }
        xml << ">\n"
            << "            <media-rep kind=\"original-media\" src=\"" << src << "\"/>\n"
            << "        </asset>\n";
    }

    if (!dissolve_id.empty()) {
        xml << "        <effect id=\"" << dissolve_id << "\" name=\"Cross Dissolve\" uid=\"FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265\"/>\n";
    }
    if (!title_id.empty()) {
        xml << "        <effect id=\"" << title_id << "\" name=\"Basic Title\" uid=\".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti\"/>\n";
    }
    if (!solid_id.empty()) {
        xml << "        <effect id=\"" << solid_id << "\" name=\"Custom\" uid=\".../Generators.localized/Solids.localized/Custom.localized/Custom.motn\"/>\n";
    }

    xml << "    </resources>\n"
        << "    <library>\n"
        << "        <event name=\"" << xml_escape(seq_name) << "\">\n"
        << "            <project name=\"" << xml_escape(seq_name) << "\">\n"
        << "                <sequence format=\"r1\" duration=\"" << seq_duration.fcpxml()
        << "\" tcStart=\"0s\" tcFormat=\"NDF\" audioLayout=\"stereo\" audioRate=\"48k\">\n"
        << "                    <spine>\n";

    for (const auto& seg : segments) {
        if (seg.transition_in.has_value() && !dissolve_id.empty()) {
            const Rational t_dur = std::max(seq_fd, snap(seg.transition_in->duration));
            const Rational half(t_dur.num / 2, t_dur.den);
            const Rational t_off = std::max(Rational(0, seq_fd.den), seg.offset - half);
            xml << "                        <transition name=\"Cross Dissolve\" offset=\"" << t_off.fcpxml()
                << "\" duration=\"" << t_dur.fcpxml() << "\">\n"
                << "                            <filter-video ref=\"" << dissolve_id << "\" name=\"Cross Dissolve\"/>\n"
                << "                        </transition>\n";
        }

        const Rational seg_local_start = (seg.clip && seg.clip->kind == ClipKind::Video && !seg.clip->is_freeze())
            ? snap(seg.clip->source_start)
            : Rational(0, seq_fd.den);

        std::string nested;
        for (const auto& ch : seg.children) {
            const Rational rel_off = seg_local_start + (snap(ch.clip->start) - seg.offset);
            const Rational ch_dur = std::max(seq_fd, snap(ch.clip->duration));
            nested += emit_clip(*ch.clip, rel_off, ch_dur, ch.lane, "", "                            ");
        }
        for (const auto* m : seg.markers) {
            const Rational m_start = seg_local_start + (snap(m->time) - seg.offset);
            const std::string label = m->name.empty() ? "Marker" : m->name;
            nested += "                            <marker start=\"" + m_start.fcpxml() + "\" duration=\"" +
                      seq_fd.fcpxml() + "\" value=\"" + xml_escape(label) + "\"/>\n";
        }

        if (seg.clip) {
            xml << emit_clip(*seg.clip, seg.offset, seg.duration, std::nullopt, nested, "                        ");
        } else if (nested.empty()) {
            xml << "                        <gap name=\"Gap\" offset=\"" << seg.offset.fcpxml()
                << "\" duration=\"" << seg.duration.fcpxml() << "\" start=\"0s\"/>\n";
        } else {
            xml << "                        <gap name=\"Gap\" offset=\"" << seg.offset.fcpxml()
                << "\" duration=\"" << seg.duration.fcpxml() << "\" start=\"0s\">\n"
                << nested
                << "                        </gap>\n";
        }
    }

    xml << "                    </spine>\n"
        << "                </sequence>\n"
        << "            </project>\n"
        << "        </event>\n"
        << "    </library>\n"
        << "</fcpxml>\n";
    return xml.str();
}

bool export_fcpxml_1_10(const Project& project, const std::string& title, const std::string& output_path, std::string* err_out) {
    try {
        const std::string xml = generate_fcpxml_1_10(project, title);
        const std::filesystem::path p(std::u8string_view(
            reinterpret_cast<const char8_t*>(output_path.data()),
            output_path.size()
        ));
        if (p.has_parent_path()) {
            std::error_code ec;
            std::filesystem::create_directories(p.parent_path(), ec);
        }
        std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
        if (!ofs) {
            if (err_out) *err_out = "Cannot open output FCPXML file for writing";
            return false;
        }
        ofs.write(xml.data(), static_cast<std::streamsize>(xml.size()));
        if (!ofs.good()) {
            if (err_out) *err_out = "Failed writing FCPXML bytes";
            return false;
        }
        return true;
    } catch (const std::exception& e) {
        if (err_out) *err_out = e.what();
        return false;
    }
}

} // namespace openeditroom
