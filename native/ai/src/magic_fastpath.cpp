#include "openeditroom/magic_fastpath.hpp"
#include "openeditroom/ai_engine.hpp"
#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <queue>
#include <regex>
#include <set>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace openeditroom {

namespace {

std::string to_lower_ascii(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) {
            ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

std::string to_upper_ascii(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) {
            ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

std::string trim_ascii(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && std::isspace(static_cast<unsigned char>(s[b]))) ++b;
    size_t e = s.size();
    while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) --e;
    return s.substr(b, e - b);
}

bool contains_any(const std::string& low, const std::vector<std::string>& needles) {
    for (const auto& n : needles) {
        if (!n.empty() && low.find(n) != std::string::npos) return true;
    }
    return false;
}

std::optional<std::string> extract_quoted_text(const std::string& s) {
    // Match "...", “...”, 「...」, 《...》
    auto find_pair = [&](const std::string& open, const std::string& close) -> std::optional<std::string> {
        const auto p0 = s.find(open);
        if (p0 == std::string::npos) return std::nullopt;
        const auto p1 = s.find(close, p0 + open.size());
        if (p1 == std::string::npos || p1 <= p0 + open.size()) return std::nullopt;
        return s.substr(p0 + open.size(), p1 - p0 - open.size());
    };
    if (auto q = find_pair("\"", "\"")) return q;
    if (auto q = find_pair("\xE2\x80\x9C", "\xE2\x80\x9D")) return q; // “...”
    if (auto q = find_pair("\xE3\x80\x8C", "\xE3\x80\x8D")) return q; // 「...」
    if (auto q = find_pair("\xE3\x80\x8A", "\xE3\x80\x8B")) return q; // 《...》
    return std::nullopt;
}

std::string utf8_truncate(const std::string& s, size_t max_bytes) {
    if (s.size() <= max_bytes) return s;
    size_t n = max_bytes;
    while (n > 0 && (static_cast<unsigned char>(s[n]) & 0xC0) == 0x80) {
        --n;
    }
    return s.substr(0, n);
}

std::string fmt_num(double v) {
    std::ostringstream oss;
    oss.setf(std::ios::fixed);
    oss.precision(2);
    oss << v;
    std::string s = oss.str();
    while (s.size() > 1 && s.find('.') != std::string::npos && s.back() == '0') s.pop_back();
    if (!s.empty() && s.back() == '.') s.pop_back();
    return s;
}

std::optional<double> extract_first_number(const std::string& s) {
    try {
        std::regex re(R"((\d+(?:\.\d+)?))");
        std::smatch m;
        if (std::regex_search(s, m, re)) {
            return std::stod(m[1].str());
        }
    } catch (...) {}
    return std::nullopt;
}

struct ResolvedContext {
    double target_time = 0.0;
    bool has_explicit_time = false;
    std::optional<double> range_start;
    std::optional<double> range_end;
    bool folder_only = false;
    std::string target_track;
    std::vector<std::string> mentioned_clip_ids;
    std::vector<std::string> excluded_clip_ids;
    std::vector<std::string> mentioned_asset_ids;
    nlohmann::json summary = nlohmann::json::object();
};

std::string normalize_magic_effort(const std::string& raw) {
    const std::string low = to_lower_ascii(raw);
    if (low == "low" || low == "fast" || low == "quick") return "low";
    if (low == "high" || low == "deep" || low == "max") return "high";
    return "medium";
}

std::vector<const Clip*> sorted_main_visual_clips(const Project& p, std::string* out_track_id = nullptr) {
    std::string main_tid;
    for (const auto& tr : p.video_tracks) {
        if (tr.locked) continue;
        for (const auto& c : p.clips) {
            if (c.track_id == tr.id && (c.kind == ClipKind::Video || c.kind == ClipKind::Image)) {
                main_tid = tr.id;
                break;
            }
        }
        if (!main_tid.empty()) break;
    }
    if (out_track_id) *out_track_id = main_tid;
    std::vector<const Clip*> out;
    if (main_tid.empty()) return out;
    for (const auto& c : p.clips) {
        if (c.track_id == main_tid && (c.kind == ClipKind::Video || c.kind == ClipKind::Image)) {
            out.push_back(&c);
        }
    }
    std::sort(out.begin(), out.end(), [](const Clip* a, const Clip* b) {
        if (std::abs(a->start - b->start) > 1e-6) return a->start < b->start;
        return a->id < b->id;
    });
    return out;
}

// Splits optional UTF-8 middle-dot disambiguator `name·2` (or ASCII `name#2`) into {base, 1-based index (0 if none)}.
std::pair<std::string, int> split_disambig_name(const std::string& raw) {
    static const std::string kMidDot = "\xC2\xB7"; // UTF-8 '·' (U+00B7)
    const size_t pos = raw.rfind(kMidDot);
    if (pos != std::string::npos && pos > 0 && pos + kMidDot.size() < raw.size()) {
        const std::string tail = raw.substr(pos + kMidDot.size());
        bool all_digits = !tail.empty();
        for (char ch : tail) {
            if (!std::isdigit(static_cast<unsigned char>(ch))) { all_digits = false; break; }
        }
        if (all_digits) {
            try {
                const int idx = std::stoi(tail);
                if (idx >= 1) return {raw.substr(0, pos), idx};
            } catch (...) {}
        }
    }
    return {raw, 0};
}

std::optional<double> parse_single_time_expr(const Project& p, const std::string& raw_expr) {
    std::string s = raw_expr;
    while (!s.empty() && std::isspace(static_cast<unsigned char>(s.front()))) s.erase(s.begin());
    while (!s.empty() && (std::isspace(static_cast<unsigned char>(s.back())) || s.back() == ',' || s.back() == '.' || s.back() == ';')) {
        s.pop_back();
    }
    if (s.empty()) return std::nullopt;
    if (s.front() == '@') s.erase(s.begin());
    const std::string low = to_lower_ascii(s);
    if (low.rfind("marker:", 0) == 0) {
        const std::string mq = low.substr(7);
        if (p.markers.has_value()) {
            for (const auto& mk : *p.markers) {
                if (to_lower_ascii(mk.name).find(mq) != std::string::npos) return mk.time;
            }
        }
    }
    if (p.markers.has_value()) {
        for (const auto& mk : *p.markers) {
            if (!mk.name.empty() && to_lower_ascii(mk.name) == low) return mk.time;
        }
    }
    try {
        std::regex re_tc(R"(^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.(\d+))?$)");
        std::smatch m;
        if (std::regex_match(s, m, re_tc)) {
            const double a = std::stod(m[1].str());
            const double b = std::stod(m[2].str());
            double sec = m[3].matched ? (a * 3600.0 + b * 60.0 + std::stod(m[3].str())) : (a * 60.0 + b);
            if (m[4].matched) sec += std::stod("0." + m[4].str());
            return sec;
        }
        std::regex re_num(R"(^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|\xE7\xA7\x92)?$)", std::regex::icase);
        if (std::regex_match(s, m, re_num)) {
            return std::stod(m[1].str());
        }
    } catch (...) {}
    return std::nullopt;
}

std::optional<std::pair<double, double>> parse_prompt_time_range(const Project& p, const std::string& prompt) {
    try {
        // Matches: "between 2s and 8s", "between 0:02 and 0:10", "between Intro and Outro", "from 1.5s to 6s", "从 2秒 到 8秒"
        std::regex re_en(R"(\b(?:between|from)\s+([^\s,;]+(?:\s+[^\s,;]+)?)\s+(?:and|to)\s+([^\s,;]+))", std::regex::icase);
        std::smatch m;
        if (std::regex_search(prompt, m, re_en)) {
            auto a = parse_single_time_expr(p, m[1].str());
            auto b = parse_single_time_expr(p, m[2].str());
            if (a.has_value() && b.has_value()) {
                double lo = std::max(0.0, *a);
                double hi = std::max(0.0, *b);
                if (hi < lo) std::swap(lo, hi);
                return std::make_pair(lo, hi);
            }
        }
        std::regex re_zh(R"(\xE4\xBB\x8E\s*([^\s,;\xEF\xBC\x8C]+)\s*\xE5\x88\xB0\s*([^\s,;\xEF\xBC\x8C]+))");
        if (std::regex_search(prompt, m, re_zh)) {
            auto a = parse_single_time_expr(p, m[1].str());
            auto b = parse_single_time_expr(p, m[2].str());
            if (a.has_value() && b.has_value()) {
                double lo = std::max(0.0, *a);
                double hi = std::max(0.0, *b);
                if (hi < lo) std::swap(lo, hi);
                return std::make_pair(lo, hi);
            }
        }
    } catch (...) {}
    return std::nullopt;
}

std::optional<double> parse_prompt_timecode(const std::string& prompt) {
    try {
        // 1. hh:mm:ss or mm:ss(.ff)
        std::regex re_tc(R"((\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.(\d+))?)");
        std::smatch m;
        if (std::regex_search(prompt, m, re_tc)) {
            const double a = std::stod(m[1].str());
            const double b = std::stod(m[2].str());
            double sec = 0.0;
            if (m[3].matched) sec = a * 3600.0 + b * 60.0 + std::stod(m[3].str());
            else sec = a * 60.0 + b;
            if (m[4].matched) sec += std::stod("0." + m[4].str());
            return sec;
        }
        // 2. "at 12s" / "12.5 sec" / "12秒"
        std::regex re_sec(R"((?:at\s+|@\s*|\xE5\x9C\xA8\s*|\xE7\xAC\xAC\s*)(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|\xE7\xA7\x92)(?:\b|$|\s|,|\.|!|\xEF\xBC\x8C|\xE3\x80\x82))", std::regex::icase);
        if (std::regex_search(prompt, m, re_sec)) {
            return std::stod(m[1].str());
        }
    } catch (...) {}
    return std::nullopt;
}

std::optional<double> parse_target_duration_seconds(const std::string& prompt) {
    try {
        std::regex re(R"((\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|\xE7\xA7\x92)(?:\b|$|\s|,|\.|!|\xEF\xBC\x8C|\xE3\x80\x82))", std::regex::icase);
        std::smatch m;
        if (std::regex_search(prompt, m, re)) {
            const double v = std::stod(m[1].str());
            if (v >= 1.0 && v <= 3600.0) return v;
        }
    } catch (...) {}
    return std::nullopt;
}

std::optional<double> parse_zoom_scale_factor(const std::string& prompt) {
    try {
        std::regex re_x(R"((\d+(?:\.\d+)?)\s*(?:x|\xC3\x97|\xE5\x80\x8D))", std::regex::icase);
        std::smatch m;
        if (std::regex_search(prompt, m, re_x)) {
            const double v = std::stod(m[1].str());
            if (v > 1.0 && v <= 10.0) return v;
        }
        std::regex re_pct(R"((\d+(?:\.\d+)?)\s*%)");
        if (std::regex_search(prompt, m, re_pct)) {
            const double v = std::stod(m[1].str());
            if (v > 100.0 && v <= 1000.0) return v / 100.0;
        }
    } catch (...) {}
    return std::nullopt;
}

std::optional<double> parse_speed_factor(const std::string& prompt) {
    try {
        std::regex re_pct(R"((\d+(?:\.\d+)?)\s*%)");
        std::smatch m;
        if (std::regex_search(prompt, m, re_pct)) {
            const double v = std::stod(m[1].str()) / 100.0;
            if (v >= 0.05 && v <= 16.0) return v;
        }
        std::regex re_x(R"((\d+(?:\.\d+)?)\s*(?:x|\xC3\x97|\xE5\x80\x8D))", std::regex::icase);
        if (std::regex_search(prompt, m, re_x)) {
            const double v = std::stod(m[1].str());
            if (v >= 0.05 && v <= 16.0) return v;
        }
    } catch (...) {}
    return std::nullopt;
}

int parse_requested_clip_count(const std::string& low) {
    static const std::vector<std::pair<std::string, int>> kNamed = {
        {"ten", 10}, {"nine", 9}, {"eight", 8}, {"seven", 7}, {"six", 6},
        {"five", 5}, {"four", 4}, {"three", 3}, {"few", 3}, {"two", 2}, {"couple", 2},
        {"\xE5\x8D\x81\xE4\xB8\xAA", 10}, {"\xE4\xBA\x94\xE4\xB8\xAA", 5}, {"\xE5\x9B\x9B\xE4\xB8\xAA", 4},
        {"\xE4\xB8\x89\xE4\xB8\xAA", 3}, {"\xE4\xB8\xA4\xE4\xB8\xAA", 2}, {"\xE4\xB8\xA4\xE6\xAE\xB5", 2}, {"\xE4\xB8\x89\xE6\xAE\xB5", 3}
    };
    for (const auto& [w, n] : kNamed) {
        if (low.find(w) != std::string::npos) return n;
    }
    try {
        std::regex re(R"((\d+)\s*(?:more\s+|extra\s+)?(?:clip|clips|shot|shots|video|videos|photo|photos|\xE4\xB8\xAA|\xE6\xAE\xB5|\xE5\xBC\xA0))");
        std::smatch m;
        if (std::regex_search(low, m, re)) {
            return std::clamp(std::stoi(m[1].str()), 1, 20);
        }
    } catch (...) {}
    return 1;
}

ResolvedContext resolve_mentions(const Project& p, const std::string& prompt, const MagicContext& ctx) {
    ResolvedContext rc;
    rc.target_time = std::max(0.0, ctx.playhead);

    // Extract raw @tokens (supports Unicode clip/marker names delimited by whitespace or punctuation).
    std::vector<std::string> tokens;
    for (size_t i = 0; i < prompt.size(); ++i) {
        if (prompt[i] != '@') continue;
        size_t j = i + 1;
        while (j < prompt.size()) {
            const unsigned char c = static_cast<unsigned char>(prompt[j]);
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == ',' || c == ';' || c == ')' || c == ']') break;
            ++j;
        }
        if (j > i + 1) tokens.push_back(prompt.substr(i + 1, j - i - 1));
        i = j;
    }

    nlohmann::json m_arr = nlohmann::json::array();
    for (const auto& raw : tokens) {
        const std::string low = to_lower_ascii(raw);
        if (low == "playhead" || raw == "\xE6\x92\xAD\xE6\x94\xBE\xE5\xA4\xB4") { // 播放头
            rc.target_time = std::max(0.0, ctx.playhead);
            rc.has_explicit_time = true;
            m_arr.push_back({{"mention", "@" + raw}, {"kind", "playhead"}, {"time", rc.target_time}});
            continue;
        }
        if (low == "in-out" || low == "inout" || low == "range") {
            if (p.in_point.has_value()) {
                rc.target_time = std::max(0.0, *p.in_point);
                rc.has_explicit_time = true;
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "range"}, {"in", *p.in_point}, {"out", p.out_point.value_or(p.duration())}});
            }
            continue;
        }
        if (low == "selected" || raw == "\xE9\x80\x89\xE4\xB8\xAD" || raw == "\xE5\xBD\x93\xE5\x89\x8D\xE7\x89\x87\xE6\xAE\xB5") {
            if (!ctx.selected_clip_id.empty() && p.find_clip(ctx.selected_clip_id)) {
                rc.mentioned_clip_ids.push_back(ctx.selected_clip_id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", ctx.selected_clip_id}});
            }
            continue;
        }
        // @folder:<name> or @folder:<name>:only
        if (low.rfind("folder:", 0) == 0 && p.folders.has_value()) {
            std::string fq_raw = raw.substr(7);
            std::string fq_low = to_lower_ascii(fq_raw);
            bool only_flag = false;
            if (fq_low.size() > 5 && fq_low.substr(fq_low.size() - 5) == ":only") {
                only_flag = true;
                fq_raw = fq_raw.substr(0, fq_raw.size() - 5);
                fq_low = to_lower_ascii(fq_raw);
            }
            for (const auto& f : *p.folders) {
                if (to_lower_ascii(f.name).find(fq_low) != std::string::npos) {
                    if (only_flag) rc.folder_only = true;
                    for (const auto& aid : f.asset_ids) rc.mentioned_asset_ids.push_back(aid);
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "folder"}, {"name", f.name}, {"only", only_flag}, {"count", f.asset_ids.size()}});
                    break;
                }
            }
            continue;
        }
        // @track:V1 or @V1 / @A1
        std::string track_cand = raw;
        if (low.rfind("track:", 0) == 0) track_cand = raw.substr(6);
        const std::string tu = to_upper_ascii(track_cand);
        if (tu.size() >= 2 && (tu[0] == 'V' || tu[0] == 'A') && std::isdigit(static_cast<unsigned char>(tu[1]))) {
            rc.target_track = tu;
            m_arr.push_back({{"mention", "@" + raw}, {"kind", "track"}, {"track", tu}});
            continue;
        }
        // @marker:<name>
        if (low.rfind("marker:", 0) == 0 && p.markers.has_value()) {
            const auto [mbase, midx] = split_disambig_name(raw.substr(7));
            const std::string mq = to_lower_ascii(mbase);
            std::vector<const Marker*> matches;
            for (const auto& mk : *p.markers) {
                if (to_lower_ascii(mk.name).find(mq) != std::string::npos) matches.push_back(&mk);
            }
            if (!matches.empty()) {
                const size_t pick = (midx >= 1) ? std::min<size_t>(static_cast<size_t>(midx - 1), matches.size() - 1) : 0u;
                const auto* mk = matches[pick];
                rc.target_time = mk->time;
                rc.has_explicit_time = true;
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "marker"}, {"name", mk->name}, {"time", mk->time}});
            }
            continue;
        }
        // @clip:<name_or_id>[·N]
        if (low.rfind("clip:", 0) == 0) {
            const auto [cbase, cidx] = split_disambig_name(raw.substr(5));
            const std::string cq = to_lower_ascii(cbase);
            std::vector<const Clip*> exact_matches;
            std::vector<const Clip*> substr_matches;
            for (const auto& c : p.clips) {
                const std::string cname = to_lower_ascii(p.clip_name(c));
                if (to_lower_ascii(c.id) == cq || cname == cq) exact_matches.push_back(&c);
                else if (!cq.empty() && cname.find(cq) != std::string::npos) substr_matches.push_back(&c);
            }
            auto& pool = !exact_matches.empty() ? exact_matches : substr_matches;
            std::sort(pool.begin(), pool.end(), [](const Clip* a, const Clip* b) {
                if (std::abs(a->start - b->start) > 1e-6) return a->start < b->start;
                return a->id < b->id;
            });
            if (!pool.empty()) {
                const size_t pick = (cidx >= 1) ? std::min<size_t>(static_cast<size_t>(cidx - 1), pool.size() - 1) : 0u;
                const auto* c = pool[pick];
                rc.mentioned_clip_ids.push_back(c->id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", c->id}, {"name", p.clip_name(*c)}, {"index", pick + 1}});
            }
            continue;
        }
        // @media:<name_or_id>[·N]
        if (low.rfind("media:", 0) == 0) {
            const auto [abase, aidx] = split_disambig_name(raw.substr(6));
            const std::string aq = to_lower_ascii(abase);
            std::vector<const MediaAsset*> exact_matches;
            std::vector<const MediaAsset*> substr_matches;
            for (const auto& a : p.assets) {
                const std::string aname = to_lower_ascii(a.name);
                if (to_lower_ascii(a.id) == aq || aname == aq) exact_matches.push_back(&a);
                else if (!aq.empty() && aname.find(aq) != std::string::npos) substr_matches.push_back(&a);
            }
            const auto& pool = !exact_matches.empty() ? exact_matches : substr_matches;
            if (!pool.empty()) {
                const size_t pick = (aidx >= 1) ? std::min<size_t>(static_cast<size_t>(aidx - 1), pool.size() - 1) : 0u;
                const auto* a = pool[pick];
                rc.mentioned_asset_ids.push_back(a->id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "media"}, {"id", a->id}, {"name", a->name}, {"index", pick + 1}});
            }
            continue;
        }
        // Fallback: match marker, asset, or clip name directly (supporting ·N disambiguation)
        const auto [fbase, fidx] = split_disambig_name(raw);
        const std::string flow = to_lower_ascii(fbase);
        bool matched_any = false;
        if (p.markers.has_value()) {
            for (const auto& mk : *p.markers) {
                if (to_lower_ascii(mk.name) == flow) {
                    rc.target_time = mk.time;
                    rc.has_explicit_time = true;
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "marker"}, {"name", mk.name}, {"time", mk.time}});
                    matched_any = true;
                    break;
                }
            }
        }
        if (!matched_any) {
            std::vector<const MediaAsset*> matches;
            for (const auto& a : p.assets) {
                if (!flow.empty() && to_lower_ascii(a.name).find(flow) != std::string::npos) matches.push_back(&a);
            }
            if (!matches.empty()) {
                const size_t pick = (fidx >= 1) ? std::min<size_t>(static_cast<size_t>(fidx - 1), matches.size() - 1) : 0u;
                const auto* a = matches[pick];
                rc.mentioned_asset_ids.push_back(a->id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "media"}, {"id", a->id}, {"name", a->name}, {"index", pick + 1}});
                matched_any = true;
            }
        }
        if (!matched_any) {
            std::vector<const Clip*> matches;
            for (const auto& c : p.clips) {
                if (!flow.empty() && to_lower_ascii(p.clip_name(c)).find(flow) != std::string::npos) matches.push_back(&c);
            }
            std::sort(matches.begin(), matches.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
            if (!matches.empty()) {
                const size_t pick = (fidx >= 1) ? std::min<size_t>(static_cast<size_t>(fidx - 1), matches.size() - 1) : 0u;
                const auto* c = matches[pick];
                rc.mentioned_clip_ids.push_back(c->id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", c->id}, {"name", p.clip_name(*c)}, {"index", pick + 1}});
            }
        }
    }

    // Parse "between A and B" / "from A to B" ranges (supporting timestamps & marker names as times).
    if (auto rng = parse_prompt_time_range(p, prompt)) {
        rc.range_start = rng->first;
        rc.range_end = rng->second;
        if (!rc.has_explicit_time) {
            rc.target_time = rng->first;
            rc.has_explicit_time = true;
        }
    }

    if (!rc.has_explicit_time) {
        if (auto tc = parse_prompt_timecode(prompt)) {
            rc.target_time = std::max(0.0, *tc);
            rc.has_explicit_time = true;
        }
    }

    // markersAsTimes: treat named project markers mentioned in natural prompt text as timeline timestamps.
    if (!rc.has_explicit_time && p.markers.has_value() && !p.markers->empty()) {
        const std::string prompt_low = to_lower_ascii(prompt);
        const Marker* best_mk = nullptr;
        for (const auto& mk : *p.markers) {
            if (mk.name.size() < 2) continue;
            const std::string ml = to_lower_ascii(mk.name);
            const size_t pos = prompt_low.find(ml);
            if (pos != std::string::npos) {
                const bool left_ok = (pos == 0) || !std::isalnum(static_cast<unsigned char>(prompt_low[pos - 1]));
                const bool right_ok = (pos + ml.size() >= prompt_low.size()) || !std::isalnum(static_cast<unsigned char>(prompt_low[pos + ml.size()]));
                if (left_ok && right_ok) {
                    if (!best_mk || mk.name.size() > best_mk->name.size()) best_mk = &mk;
                }
            }
        }
        if (best_mk) {
            rc.target_time = best_mk->time;
            rc.has_explicit_time = true;
            m_arr.push_back({{"mention", best_mk->name}, {"kind", "marker_time"}, {"name", best_mk->name}, {"time", best_mk->time}});
        }
    }

    // Parse exclusion selectors: "all clips except ...", "everything but ...", "除了 ... 之外/以外"
    {
        std::string excl_clause;
        const std::string prompt_low = to_lower_ascii(prompt);
        auto find_after = [&](const std::string& marker) -> bool {
            const size_t pos = prompt_low.find(marker);
            if (pos == std::string::npos) return false;
            excl_clause = prompt.substr(pos + marker.size());
            // Stop exclusion clause at common punctuation or downstream action words if any.
            const auto stop = excl_clause.find_first_of(",;.\n\xEF\xBC\x8C\xE3\x80\x82");
            if (stop != std::string::npos) excl_clause = excl_clause.substr(0, stop);
            return !excl_clause.empty();
        };
        if (!find_after(" except ") && !find_after(" other than ") &&
            !find_after("everything but ") && !find_after("all clips but ") &&
            !find_after("all shots but ") && !find_after(" but not ")) {
            // Chinese: 除了...之外 / 除了...以外 / 除...外
            const std::string kChule = "\xE9\x99\xA4\xE4\xBA\x86"; // 除了
            const size_t p0 = prompt.find(kChule);
            if (p0 != std::string::npos) {
                std::string tail = prompt.substr(p0 + kChule.size());
                for (const char* endm : {"\xE4\xB9\x8B\xE5\xA4\x96", "\xE4\xBB\xA5\xE5\xA4\x96", "\xE5\xA4\x96"}) {
                    const size_t p1 = tail.find(endm);
                    if (p1 != std::string::npos) {
                        tail = tail.substr(0, p1);
                        break;
                    }
                }
                excl_clause = tail;
            }
        }
        if (!excl_clause.empty()) {
            const std::string elow = to_lower_ascii(excl_clause);
            const auto main_shots = sorted_main_visual_clips(p);
            auto add_excl = [&](const std::string& cid) {
                if (cid.empty()) return;
                if (std::find(rc.excluded_clip_ids.begin(), rc.excluded_clip_ids.end(), cid) == rc.excluded_clip_ids.end()) {
                    rc.excluded_clip_ids.push_back(cid);
                }
                // Remove excluded clip from positive mentioned_clip_ids (e.g., "all clips except @clip:intro").
                rc.mentioned_clip_ids.erase(
                    std::remove(rc.mentioned_clip_ids.begin(), rc.mentioned_clip_ids.end(), cid),
                    rc.mentioned_clip_ids.end()
                );
            };
            // 1. Direct @clip:<name> inside exclusion clause
            for (size_t i = 0; i < excl_clause.size(); ++i) {
                if (excl_clause[i] != '@') continue;
                size_t j = i + 1;
                while (j < excl_clause.size() && !std::isspace(static_cast<unsigned char>(excl_clause[j])) &&
                       excl_clause[j] != ',' && excl_clause[j] != ';') ++j;
                std::string tok = excl_clause.substr(i + 1, j - i - 1);
                std::string tl = to_lower_ascii(tok);
                if (tl.rfind("clip:", 0) == 0) tl = tl.substr(5);
                const auto [cbase, cidx] = split_disambig_name(tl);
                std::vector<const Clip*> hits;
                for (const auto& c : p.clips) {
                    const std::string cn = to_lower_ascii(p.clip_name(c));
                    if (to_lower_ascii(c.id) == cbase || cn == cbase || (!cbase.empty() && cn.find(cbase) != std::string::npos)) {
                        hits.push_back(&c);
                    }
                }
                std::sort(hits.begin(), hits.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
                if (!hits.empty()) {
                    const size_t pick = (cidx >= 1) ? std::min<size_t>(static_cast<size_t>(cidx - 1), hits.size() - 1) : 0u;
                    add_excl(hits[pick]->id);
                }
                i = j;
            }
            // 2. Ordinal selectors inside exclusion clause ("clip 1", "first", "last", "第1个", "最后一个")
            try {
                std::regex re_ord(R"((?:clip|shot|\xE7\xAC\xAC)\s*#?\s*(\d+))", std::regex::icase);
                for (auto it = std::sregex_iterator(elow.begin(), elow.end(), re_ord); it != std::sregex_iterator(); ++it) {
                    const int idx1 = std::stoi((*it)[1].str());
                    if (idx1 >= 1 && static_cast<size_t>(idx1) <= main_shots.size()) {
                        add_excl(main_shots[static_cast<size_t>(idx1 - 1)]->id);
                    }
                }
            } catch (...) {}
            if (!main_shots.empty()) {
                if (contains_any(elow, {"first", "opening", "intro", "\xE7\xAC\xAC\xE4\xB8\x80", "\xE7\x89\x87\xE5\xA4\xB4", "\xE5\xBC\x80\xE5\xA4\xB4"})) {
                    add_excl(main_shots.front()->id);
                }
                if (contains_any(elow, {"last", "final", "outro", "\xE6\x9C\x80\xE5\x90\x8E", "\xE7\x89\x87\xE5\xB0\xBE", "\xE7\xBB\x93\xE5\xB0\xBE"})) {
                    add_excl(main_shots.back()->id);
                }
            }
            // 3. Substring clip name matching inside exclusion clause
            for (const auto& c : p.clips) {
                if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) continue;
                const std::string cn = to_lower_ascii(p.clip_name(c));
                const std::string stem = [&]() {
                    const auto dot = cn.rfind('.');
                    return (dot != std::string::npos && dot > 0) ? cn.substr(0, dot) : cn;
                }();
                if ((cn.size() >= 2 && elow.find(cn) != std::string::npos) ||
                    (stem.size() >= 2 && elow.find(stem) != std::string::npos)) {
                    add_excl(c.id);
                }
            }
        }
    }

    rc.summary = {
        {"playhead", rc.target_time},
        {"mentions", m_arr}
    };
    if (rc.folder_only) rc.summary["folder_only"] = true;
    if (!rc.excluded_clip_ids.empty()) rc.summary["excluded_clip_ids"] = rc.excluded_clip_ids;
    if (rc.range_start.has_value() && rc.range_end.has_value()) {
        rc.summary["range"] = {{"start", *rc.range_start}, {"end", *rc.range_end}};
    }
    return rc;
}

std::vector<std::string> select_visual_clips(const Project& p, const ResolvedContext& rc, const MagicContext& ctx, bool all_if_unspecified) {
    const std::unordered_set<std::string> excl(rc.excluded_clip_ids.begin(), rc.excluded_clip_ids.end());
    std::vector<std::string> out;
    auto push_if_visual = [&](const std::string& cid) {
        if (excl.count(cid) > 0) return;
        if (const auto* c = p.find_clip(cid)) {
            if (c->kind == ClipKind::Video || c->kind == ClipKind::Image) {
                if (std::find(out.begin(), out.end(), c->id) == out.end()) out.push_back(c->id);
            }
        }
    };
    for (const auto& cid : rc.mentioned_clip_ids) push_if_visual(cid);
    if (!out.empty()) return out;

    // If an explicit exclusion clause was given (e.g., "all clips except clip 1"), start from all visual clips minus exclusions.
    const bool effective_all = all_if_unspecified || !excl.empty();
    if (!effective_all && !ctx.selected_clip_id.empty()) {
        push_if_visual(ctx.selected_clip_id);
        if (!out.empty()) return out;
    }
    if (!effective_all) {
        // Clip under playhead
        for (const auto& c : p.clips) {
            if (excl.count(c.id) > 0) continue;
            if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) &&
                rc.target_time >= c.start - 1e-4 && rc.target_time <= c.end() + 1e-4) {
                out.push_back(c.id);
                return out;
            }
        }
    }
    for (const auto& c : p.clips) {
        if (excl.count(c.id) > 0) continue;
        if (c.kind == ClipKind::Video || c.kind == ClipKind::Image) out.push_back(c.id);
    }
    return out;
}

std::optional<std::string> pick_single_clip(const Project& p, const ResolvedContext& rc, const MagicContext& ctx, bool need_audio = false) {
    auto ok_kind = [&](const Clip& c) {
        return need_audio ? (c.kind == ClipKind::Audio || c.kind == ClipKind::Video) : (c.kind != ClipKind::Audio);
    };
    for (const auto& cid : rc.mentioned_clip_ids) {
        if (const auto* c = p.find_clip(cid); c && ok_kind(*c)) return c->id;
    }
    if (!ctx.selected_clip_id.empty()) {
        if (const auto* c = p.find_clip(ctx.selected_clip_id); c && ok_kind(*c)) return c->id;
    }
    for (const auto& c : p.clips) {
        if (ok_kind(c) && rc.target_time >= c.start - 1e-4 && rc.target_time <= c.end() + 1e-4) return c.id;
    }
    for (const auto& c : p.clips) {
        if (ok_kind(c)) return c.id;
    }
    return std::nullopt;
}

// ============================================================================
// LocalZoom, LocalRamp, LocalAdd, LocalImprover, LocalCombined (Offline AI)
// ============================================================================

std::optional<MagicFastPathPlan> try_plan_local_zoom(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    if (!contains_any(low, {
            "zoom", "push in", "punch in", "push-in", "punch-in", "pull out", "pull back", "ken burns",
            "\xE6\x8E\xA8\xE9\x95\x9C", "\xE6\x8B\x89\xE9\x95\x9C", "\xE6\x8E\xA8\xE6\x8B\x89",
            "\xE7\xBC\xA9\xE6\x94\xBE\xE5\x8A\xA8\xE7\x94\xBB", "\xE7\xBC\xA9\xE6\x94\xBE", "\xE6\x85\xA2\xE6\x8E\xA8", "\xE5\xBF\xAB\xE6\x8E\xA8"})) {
        return std::nullopt;
    }

    const std::string padded = " " + low + " ";
    const bool turn_off = contains_any(padded, {
        " remove", " take off", " turn off", " no zoom", " without zoom", " stop zoom", " get rid of", " zoom off",
        "\xE5\x8E\xBB\xE6\x8E\x89", "\xE7\xA7\xBB\xE9\x99\xA4", "\xE5\x8F\x96\xE6\xB6\x88", "\xE5\x85\xB3\xE9\x97\xAD"
    });
    const bool is_in_out = contains_any(padded, {
        " in and out", " in & out", " in/out", " in then out", " in, then out", " back out", " in_out", " inout",
        "\xE6\x8E\xA8\xE6\x8B\x89", "\xE5\x85\x88\xE6\x8E\xA8\xE5\x90\x8E\xE6\x8B\x89"
    });
    const bool is_out = !is_in_out && contains_any(padded, {
        "zoom out", "zoom-out", "pull out", "pull back", "\xE6\x8B\x89\xE9\x95\x9C", "\xE6\x8B\x89\xE8\xBF\x9C"
    });
    const bool linear_pace = contains_any(padded, {
        " linear", " steady", " even pace", " constant", "\xE5\x8C\x80\xE9\x80\x9F", "\xE7\xBA\xBF\xE6\x80\xA7"
    });
    const auto asked_scale = parse_zoom_scale_factor(prompt);

    const bool has_range = rc.range_start.has_value() && rc.range_end.has_value() && (*rc.range_end > *rc.range_start + 0.05);
    const bool apply_all = contains_any(low, {"all ", "every ", "\xE5\x85\xA8\xE9\x83\xA8", "\xE6\x89\x80\xE6\x9C\x89"});
    std::vector<std::string> targets;
    if (has_range && rc.mentioned_clip_ids.empty() && ctx.selected_clip_id.empty() && !apply_all) {
        for (const auto& c : project.clips) {
            if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) &&
                c.end() > *rc.range_start + 0.05 && c.start < *rc.range_end - 0.05) {
                targets.push_back(c.id);
            }
        }
    }
    if (targets.empty()) targets = select_visual_clips(project, rc, ctx, apply_all);
    if (targets.empty()) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_zoom";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    const std::string mode = turn_off ? "off" : (is_in_out ? "inOut" : (is_out ? "out" : "in"));
    for (const auto& cid : targets) {
        const Clip* c = project.find_clip(cid);
        if (!c || !c->is_transformable() || project.is_track_locked(c->track_id)) continue;
        nlohmann::json args = {{"clip_id", cid}, {"zoom", mode}};
        if (!turn_off) {
            const double cur_s = c->transform.has_value() ? c->transform->scale : 1.0;
            const double sc = asked_scale.value_or(cur_s <= 1.01 ? 2.0 : cur_s);
            args["scale"] = std::clamp(sc, 1.05, 10.0);
            args["zoom_smooth"] = !linear_pace;
            if (has_range) {
                const double local_s = std::clamp(*rc.range_start - c->start, 0.0, c->duration);
                const double local_e = std::clamp(*rc.range_end - c->start, 0.0, c->duration);
                if (local_e > local_s + 0.05) {
                    args["zoom_start"] = std::round(local_s * 1000.0) / 1000.0;
                    args["zoom_seconds"] = std::round((local_e - local_s) * 1000.0) / 1000.0;
                    if (mode == "inOut") {
                        args["zoom_end"] = std::round(local_e * 1000.0) / 1000.0;
                    }
                }
            }
        }
        plan.steps.push_back({
            "set_transform",
            std::move(args),
            "inspector",
            turn_off ? "Zoom Off" : ("Zoom " + mode + (asked_scale ? (" " + fmt_num(*asked_scale) + "x") : ""))
        });
    }
    if (plan.steps.empty()) return std::nullopt;
    plan.summary = turn_off
        ? ("Removed zoom on " + std::to_string(plan.steps.size()) + " clip(s)")
        : ("Applied zoom (" + mode + ") to " + std::to_string(plan.steps.size()) + " clip(s)");
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_local_ramp(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    const bool asks_ramp = contains_any(low, {
        "speed ramp", "speed-ramp", "ramp", "slow-mo moment", "slow mo moment", "slowmo moment",
        "slow motion moment", "slow-motion moment", "whip",
        "\xE5\x8F\x98\xE9\x80\x9F\xE6\x9B\xB2\xE7\xBA\xBF", "\xE9\x80\x9F\xE5\xBA\xA6\xE6\x9B\xB2\xE7\xBA\xBF",
        "\xE9\xAB\x98\xE5\x85\x89\xE6\x85\xA2\xE6\x94\xBE", "\xE5\x88\x87\xE7\x82\xB9\xE5\x8A\xA0\xE9\x80\x9F", "\xE8\xBD\xAC\xE5\x9C\xBA\xE5\x8A\xA0\xE9\x80\x9F"
    });
    if (!asks_ramp) return std::nullopt;

    // Main video track containing playable video clips.
    std::string main_vid_track;
    for (const auto& tr : project.video_tracks) {
        if (tr.locked) continue;
        for (const auto& c : project.clips) {
            if (c.track_id == tr.id && c.kind == ClipKind::Video && c.plays_source()) {
                main_vid_track = tr.id;
                break;
            }
        }
        if (!main_vid_track.empty()) break;
    }
    if (main_vid_track.empty()) return std::nullopt;

    std::vector<const Clip*> shots;
    for (const auto& c : project.clips) {
        if (c.track_id == main_vid_track && c.kind == ClipKind::Video && c.plays_source()) {
            shots.push_back(&c);
        }
    }
    std::sort(shots.begin(), shots.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
    if (shots.empty()) return std::nullopt;

    const bool has_range = rc.range_start.has_value() && rc.range_end.has_value() && (*rc.range_end > *rc.range_start + 0.05);
    const auto asked_sp = parse_speed_factor(prompt);
    const bool at_cuts = !has_range && contains_any(low, {
        "cut", "transition", "between", "into each", "into the next", "whip",
        "\xE5\x88\x87\xE7\x82\xB9", "\xE8\xBD\xAC\xE5\x9C\xBA", "\xE8\xA1\x94\xE6\x8E\xA5"
    });

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_ramp";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    const double touch_tol = std::max(0.02, 0.5 / std::max(1.0, project.fps));
    if (at_cuts) {
        const double fast = (asked_sp && *asked_sp > 1.05) ? *asked_sp : 4.0; // 400% speed ramp into/out of cuts
        int cuts = 0;
        for (size_t i = 0; i < shots.size(); ++i) {
            const Clip* c = shots[i];
            const bool before = (i > 0) && (std::abs(shots[i - 1]->end() - c->start) <= touch_tol);
            const bool after = (i + 1 < shots.size()) && (std::abs(shots[i + 1]->start - c->end()) <= touch_tol);
            if (!before && !after) continue;
            if (after) ++cuts;
            const double s0 = c->source_start;
            const double L = std::max(0.05, c->source_length());
            const double from_s = before ? (s0 + L * 0.25) : s0;
            const double to_s = after ? (s0 + L * 0.75) : (s0 + L);
            const double ease = std::max(0.05, L * 0.25);
            nlohmann::json a = {
                {"clip_id", c->id},
                {"speed", c->speed},
                {"around", fast},
                {"ease", std::round(ease * 1000.0) / 1000.0}
            };
            if (before) a["from"] = std::round(from_s * 1000.0) / 1000.0;
            if (after) a["to"] = std::round(to_s * 1000.0) / 1000.0;
            plan.steps.push_back({"set_speed_ramp", std::move(a), "inspector", "Cut Ramp " + fmt_num(fast * 100.0) + "%"});
        }
        if (plan.steps.empty()) return std::nullopt;
        plan.summary = "Ramped up to " + fmt_num(fast * 100.0) + "% across " + std::to_string(cuts) + " cut(s)";
        return plan;
    }

    // Highlight slow-mo (30% default) or fast moment within shot(s).
    std::vector<const Clip*> targets;
    for (const auto& cid : rc.mentioned_clip_ids) {
        if (const auto* c = project.find_clip(cid); c && c->kind == ClipKind::Video && c->plays_source()) {
            targets.push_back(c);
        }
    }
    if (targets.empty() && !ctx.selected_clip_id.empty()) {
        if (const auto* c = project.find_clip(ctx.selected_clip_id); c && c->kind == ClipKind::Video && c->plays_source()) {
            targets.push_back(c);
        }
    }
    if (targets.empty() && has_range) {
        for (const auto* c : shots) {
            if (c->end() > *rc.range_start + 0.05 && c->start < *rc.range_end - 0.05) {
                targets.push_back(c);
            }
        }
    }
    if (targets.empty()) {
        for (const auto* c : shots) {
            if (rc.target_time >= c->start - 1e-4 && rc.target_time <= c->end() + 1e-4) {
                targets.push_back(c);
                break;
            }
        }
    }
    if (targets.empty()) {
        auto best_it = std::max_element(shots.begin(), shots.end(), [](const Clip* a, const Clip* b) { return a->duration < b->duration; });
        targets.push_back(*best_it);
    }

    const bool want_fast = contains_any(low, {"fast", "speed up", "\xE5\x8A\xA0\xE9\x80\x9F"});
    const double mid_speed = (asked_sp && std::abs(*asked_sp - 1.0) > 1e-3) ? *asked_sp : (want_fast ? 3.0 : 0.3);
    for (const auto* c : targets) {
        const double s0 = c->source_start;
        const double L = std::max(0.08, c->source_length());
        double from_s = s0 + L * 0.4;
        double to_s = s0 + L * 0.6;
        double ease = std::max(0.04, L * 0.10);
        if (has_range) {
            const double tl_a = std::clamp(*rc.range_start, c->start, c->end());
            const double tl_b = std::clamp(*rc.range_end, c->start, c->end());
            if (tl_b > tl_a + 0.05) {
                double sa = c->source_time_at(tl_a);
                double sb = c->source_time_at(tl_b);
                if (sb < sa) std::swap(sa, sb);
                from_s = std::clamp(sa, s0, s0 + L);
                to_s = std::clamp(sb, from_s + 0.02, s0 + L);
                ease = std::clamp((to_s - from_s) * 0.2, 0.04, 0.5);
            }
        } else {
            double mid_frac = 0.5;
            if (rc.target_time > c->start && rc.target_time < c->end()) {
                mid_frac = std::clamp((c->source_time_at(rc.target_time) - s0) / L, 0.2, 0.8);
            }
            from_s = s0 + L * std::max(0.05, mid_frac - 0.10);
            to_s = s0 + L * std::min(0.95, mid_frac + 0.10);
        }
        plan.steps.push_back({
            "set_speed_ramp",
            {
                {"clip_id", c->id},
                {"speed", mid_speed},
                {"around", c->speed},
                {"from", std::round(from_s * 1000.0) / 1000.0},
                {"to", std::round(to_s * 1000.0) / 1000.0},
                {"ease", std::round(ease * 1000.0) / 1000.0}
            },
            "inspector",
            mid_speed < 1.0 ? ("Slow-Mo Ramp " + fmt_num(mid_speed * 100.0) + "%") : ("Speed Ramp " + fmt_num(mid_speed * 100.0) + "%")
        });
    }
    plan.summary = (mid_speed < 1.0 ? "Slowed" : "Sped up") + std::string(" highlight moment to ") +
                   fmt_num(mid_speed * 100.0) + "% on " + std::to_string(targets.size()) + " clip(s)";
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_local_add(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)prompt;
    const std::string padded = " " + low + " ";
    const bool verb = contains_any(padded, {
        " add ", " put ", " append ", " insert ", " stick ", " throw in ", " include ",
        "\xE6\xB7\xBB\xE5\x8A\xA0", "\xE6\x8F\x92\xE5\x85\xA5", "\xE8\xBF\xBD\xE5\x8A\xA0", "\xE5\x86\x8D\xE5\x8A\xA0", "\xE5\x8A\xA0\xE4\xB8\x80", "\xE5\x8A\xA0\xE4\xB8\xA4", "\xE6\x94\xBE\xE5\x85\xA5"
    });
    const bool thing = contains_any(padded, {
        " clip", " shot", " video", " photo", " picture", " image",
        "\xE7\x89\x87\xE6\xAE\xB5", "\xE9\x95\x9C\xE5\xA4\xB4", "\xE8\xA7\x86\xE9\xA2\x91", "\xE7\x85\xA7\xE7\x89\x87", "\xE5\x9B\xBE\xE7\x89\x87", "\xE7\xB4\xA0\xE6\x9D\x90"
    }) || !rc.mentioned_asset_ids.empty() || rc.folder_only;
    const bool loc_or_qty = contains_any(padded, {
        " more ", " another ", " extra ", " end", " start", " beginning", " begin", " front",
        " last", " first", " second", " third", " fourth", " fifth", " after ", " before ",
        " between ", "playhead", "selected", " here", "@", " at ",
        "\xE5\xBC\x80\xE5\xA4\xB4", "\xE7\xBB\x93\xE5\xB0\xBE", "\xE6\x9C\xAB\xE5\xB0\xBE", "\xE5\x90\x8E\xE9\x9D\xA2",
        "\xE5\x89\x8D\xE9\x9D\xA2", "\xE4\xB9\x8B\xE5\x89\x8D", "\xE4\xB9\x8B\xE5\x90\x8E", "\xE6\x92\xAD\xE6\x94\xBE\xE5\xA4\xB4",
        "\xE7\xAC\xAC", "\xE5\x86\x8D\xE5\x8A\xA0", "\xE7\xA7\x92"
    }) || rc.has_explicit_time || !rc.mentioned_asset_ids.empty();
    const bool new_cut = contains_any(padded, {
        "new cut", "new edit", "new video", "montage", "recut", "re-cut", "from scratch", "start over",
        "make a", "make an", "create a", "build a", "\xE4\xBB\x8E\xE5\xA4\xB4", "\xE9\x87\x8D\xE6\x96\xB0\xE5\x89\xAA"
    });
    if (!verb || !thing || !loc_or_qty || new_cut) return std::nullopt;

    std::vector<const Clip*> visual;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Video || c.kind == ClipKind::Image) visual.push_back(&c);
    }
    if (visual.empty() || project.video_tracks.empty()) return std::nullopt;

    const std::string v1_id = project.video_tracks[0].id;
    std::vector<const Clip*> shots;
    for (const auto* c : visual) if (c->track_id == v1_id) shots.push_back(c);
    if (shots.empty()) shots = visual;
    std::sort(shots.begin(), shots.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });

    const double first_t = shots.front()->start;
    double last_t = 0.0;
    for (const auto* c : visual) last_t = std::max(last_t, c->end());

    const bool is_before = contains_any(padded, {
        " before ", " in front of ", " ahead of ", "\xE4\xB9\x8B\xE5\x89\x8D", "\xE5\x89\x8D\xE9\x9D\xA2"
    });
    double insert_at = last_t;
    std::string spot_label = "at the end";
    bool spot_resolved = false;

    if (!rc.mentioned_clip_ids.empty()) {
        if (const auto* c = project.find_clip(rc.mentioned_clip_ids.front())) {
            insert_at = is_before ? c->start : c->end();
            spot_label = std::string(is_before ? "before " : "after ") + project.clip_name(*c);
            spot_resolved = true;
        }
    }
    if (!spot_resolved && contains_any(padded, {"selected", "\xE9\x80\x89\xE4\xB8\xAD"}) && !ctx.selected_clip_id.empty()) {
        if (const auto* c = project.find_clip(ctx.selected_clip_id)) {
            insert_at = is_before ? c->start : c->end();
            spot_label = is_before ? "before selected clip" : "after selected clip";
            spot_resolved = true;
        }
    }
    if (!spot_resolved) {
        // Ordinal clip references: "first/second/third/last clip", "clip 2", "第2个片段"
        int ord = -1;
        static const std::vector<std::pair<std::string, int>> kOrds = {
            {"first", 1}, {"1st", 1}, {"second", 2}, {"2nd", 2}, {"third", 3}, {"3rd", 3},
            {"fourth", 4}, {"4th", 4}, {"fifth", 5}, {"5th", 5}, {"sixth", 6}, {"seventh", 7},
            {"eighth", 8}, {"ninth", 9}, {"tenth", 10},
            {"\xE7\xAC\xAC\xE4\xB8\x80", 1}, {"\xE7\xAC\xAC" "1", 1}, {"\xE7\xAC\xAC\xE4\xBA\x8C", 2}, {"\xE7\xAC\xAC" "2", 2},
            {"\xE7\xAC\xAC\xE4\xB8\x89", 3}, {"\xE7\xAC\xAC" "3", 3}, {"\xE7\xAC\xAC\xE5\x9B\x9B", 4}, {"\xE7\xAC\xAC" "4", 4},
            {"\xE7\xAC\xAC\xE4\xBA\x94", 5}, {"\xE7\xAC\xAC" "5", 5}
        };
        for (const auto& [kw, idx] : kOrds) {
            if (low.find(kw) != std::string::npos) { ord = idx; break; }
        }
        if (ord < 0 && contains_any(padded, {" last clip", " last shot", "\xE6\x9C\x80\xE5\x90\x8E\xE4\xB8\x80\xE4\xB8\xAA", "\xE6\x9C\x80\xE5\x90\x8E\xE4\xB8\x80\xE6\xAE\xB5"})) {
            ord = static_cast<int>(shots.size());
        }
        if (ord < 0) {
            try {
                std::regex re_cn(R"((?:clip|shot)\s+(\d+))");
                std::smatch m;
                if (std::regex_search(low, m, re_cn)) ord = std::stoi(m[1].str());
            } catch (...) {}
        }
        if (ord >= 1 && ord <= static_cast<int>(shots.size())) {
            const Clip* target = shots[static_cast<size_t>(ord - 1)];
            const bool directional = is_before || contains_any(padded, {" after ", "\xE4\xB9\x8B\xE5\x90\x8E", "\xE5\x90\x8E\xE9\x9D\xA2"});
            if (directional) {
                insert_at = is_before ? target->start : target->end();
                spot_label = std::string(is_before ? "before clip " : "after clip ") + std::to_string(ord);
                spot_resolved = true;
            }
        }
    }
    if (!spot_resolved && contains_any(padded, {"playhead", " here ", "\xE6\x92\xAD\xE6\x94\xBE\xE5\xA4\xB4", "\xE8\xBF\x99\xE9\x87\x8C"})) {
        insert_at = std::max(0.0, ctx.playhead);
        spot_label = "at the playhead";
        spot_resolved = true;
    }
    if (!spot_resolved && rc.has_explicit_time) {
        insert_at = std::clamp(rc.target_time, 0.0, last_t);
        spot_label = "at " + fmt_num(insert_at) + "s";
        spot_resolved = true;
    }
    if (!spot_resolved && contains_any(padded, {" beginning", " begin", " start", " front", " opening", "\xE5\xBC\x80\xE5\xA4\xB4", "\xE7\x89\x87\xE5\xA4\xB4"})) {
        insert_at = first_t;
        spot_label = "at the start";
        spot_resolved = true;
    }

    insert_at = project.snap_frame(std::max(0.0, insert_at));

    // Choose asset(s) to insert: explicitly mentioned media/folder first, then unused library media, else fallback.
    std::set<std::string> used_assets;
    for (const auto& c : project.clips) if (c.asset_id.has_value()) used_assets.insert(*c.asset_id);

    std::vector<const MediaAsset*> pool;
    for (const auto& aid : rc.mentioned_asset_ids) {
        if (const auto* a = project.find_asset(aid); a && a->kind != MediaKind::Audio) {
            pool.push_back(a);
        }
    }
    if (pool.empty() && !rc.folder_only) {
        for (const auto& a : project.assets) {
            if (a.kind != MediaKind::Audio && !used_assets.count(a.id)) pool.push_back(&a);
        }
    }
    if (pool.empty() && !rc.folder_only) {
        for (const auto& a : project.assets) {
            if (a.kind != MediaKind::Audio) pool.push_back(&a);
        }
    }
    if (pool.empty()) return std::nullopt;

    const int want_n = rc.mentioned_asset_ids.empty()
        ? std::min(parse_requested_clip_count(low), static_cast<int>(pool.size()))
        : static_cast<int>(pool.size());

    std::vector<double> durs;
    for (const auto* c : visual) durs.push_back(c->duration);
    std::sort(durs.begin(), durs.end());
    const double typical = std::clamp(durs[durs.size() / 2], 2.0, 5.0);

    struct NewShot {
        const MediaAsset* asset = nullptr;
        double dur = 0.0;
        double src_start = 0.0;
    };
    std::vector<NewShot> to_add;
    double added_total = 0.0;
    for (int i = 0; i < want_n; ++i) {
        const MediaAsset* a = pool[static_cast<size_t>(i)];
        const double d = project.snap_frame(a->kind == MediaKind::Image ? typical : std::min(typical, std::max(0.5, a->duration)));
        if (d <= 0.04) continue;
        const double ss = (a->kind == MediaKind::Image) ? 0.0 : std::max(0.0, (a->duration - d) * 0.5);
        to_add.push_back({a, d, ss});
        added_total += d;
    }
    if (to_add.empty()) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_add";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    // Detect if insert_at splits an existing clip on V1 (auto-blade without needing unknown new UUID).
    const Clip* crossing = nullptr;
    for (const auto* c : shots) {
        if (c->track_id == v1_id && !project.is_track_locked(c->track_id) &&
            c->start < insert_at - 0.04 && c->end() > insert_at + 0.04) {
            crossing = c;
            break;
        }
    }

    // Shift downstream clips on V1 (right-to-left) so moving never collides.
    std::vector<const Clip*> downstream;
    for (const auto& c : project.clips) {
        if (c.track_id == v1_id && !project.is_track_locked(c.track_id) && c.start >= insert_at - 1e-4) {
            downstream.push_back(&c);
        }
    }
    std::sort(downstream.begin(), downstream.end(), [](const Clip* a, const Clip* b) { return a->start > b->start; });
    for (const auto* c : downstream) {
        plan.steps.push_back({
            "move_clip",
            {{"clip_id", c->id}, {"start", std::round((c->start + added_total) * 1000.0) / 1000.0}},
            "timeline",
            "Shift " + project.clip_name(*c)
        });
    }

    if (crossing) {
        // Auto-blade by trimming left half to insert_at, placing new shots, then re-adding right half after them.
        plan.steps.push_back({
            "trim_clip",
            {{"clip_id", crossing->id}, {"end", std::round(insert_at * 1000.0) / 1000.0}},
            "timeline",
            "Blade @ " + fmt_num(insert_at) + "s"
        });
    }

    double cursor = insert_at;
    for (const auto& ns : to_add) {
        nlohmann::json add_args = {
            {"asset_id", ns.asset->id},
            {"track", "V1"},
            {"start", std::round(cursor * 1000.0) / 1000.0},
            {"duration", std::round(ns.dur * 1000.0) / 1000.0}
        };
        if (ns.asset->kind != MediaKind::Image) {
            add_args["source_start"] = std::round(ns.src_start * 1000.0) / 1000.0;
        }
        plan.steps.push_back({"add_clip", std::move(add_args), "timeline", "Add " + utf8_truncate(ns.asset->name, 20)});
        cursor += ns.dur;
    }

    if (crossing && crossing->asset_id.has_value()) {
        const double right_dur = crossing->end() - insert_at;
        if (right_dur > 0.04) {
            const std::string crossing_track_name = project.track_name(crossing->track_id);
            nlohmann::json rargs = {
                {"asset_id", *crossing->asset_id},
                {"track", crossing_track_name.empty() ? "V1" : crossing_track_name},
                {"start", std::round(cursor * 1000.0) / 1000.0},
                {"duration", std::round(right_dur * 1000.0) / 1000.0},
                {"copy_from_clip_id", crossing->id},
                {"copy_transform_offset", std::round((insert_at - crossing->start) * 1000.0) / 1000.0}
            };
            if (crossing->plays_source()) {
                rargs["source_start"] = std::round(crossing->source_time_at(insert_at) * 1000.0) / 1000.0;
            }
            // Pre-shift original un-trimmed crossing->transform so left-half trim_clip never truncates right-half curves.
            if (crossing->transform.has_value()) {
                ClipTransform rtf = *crossing->transform;
                rtf.shift(insert_at - crossing->start, right_dur);
                nlohmann::json tj = {{"scale", rtf.scale}, {"x", rtf.x}, {"y", rtf.y}};
                if (rtf.zoom.has_value()) {
                    nlohmann::json zj = {
                        {"mode", rtf.zoom->mode}, {"p1", rtf.zoom->p1}, {"p2", rtf.zoom->p2},
                        {"p3", rtf.zoom->p3}, {"p4", rtf.zoom->p4}, {"smooth", rtf.zoom->smooth}
                    };
                    if (rtf.zoom->from.has_value()) zj["from"] = *rtf.zoom->from;
                    tj["zoom"] = std::move(zj);
                }
                auto ser_axis = [](const AxisMove& am) {
                    return nlohmann::json{
                        {"mode", am.mode}, {"from", am.from},
                        {"p1", am.p1}, {"p2", am.p2}, {"p3", am.p3}, {"p4", am.p4}, {"smooth", am.smooth}
                    };
                };
                if (rtf.x_move.has_value()) tj["x_move"] = ser_axis(*rtf.x_move);
                if (rtf.y_move.has_value()) tj["y_move"] = ser_axis(*rtf.y_move);
                rargs["copy_transform"] = std::move(tj);
            }
            plan.steps.push_back({"add_clip", std::move(rargs), "timeline", "Restore Right Half"});
        }
    }

    plan.summary = "Inserted " + std::to_string(to_add.size()) + " clip(s) " + spot_label +
                   " (+" + fmt_num(added_total) + "s" + (crossing ? ", auto-bladed" : "") + ")";
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_local_improver(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)ctx;
    const bool asks_improve = contains_any(low, {
        "improve", "polish", "tighten", "clean up", "make it better", "make this better",
        "make it shorter", "make it faster", "make it calmer", "make it longer", "make it ",
        "even out", "level audio", "level the audio", "match levels", "normalize audio",
        "remove repeats", "drop weak", "cut duplicates", "deduplicate",
        "\xE4\xBC\x98\xE5\x8C\x96\xE5\x89\xAA\xE8\xBE\x91", "\xE7\xB2\xBE\xE4\xBF\xAE", "\xE6\x94\xB6\xE7\xB4\xA7",
        "\xE5\x8E\xBB\xE9\x87\x8D", "\xE6\x8B\x89\xE5\xB9\xB3\xE9\x9F\xB3\xE9\x87\x8F", "\xE7\xBB\x9F\xE4\xB8\x80\xE9\x9F\xB3\xE9\x87\x8F",
        "\xE5\x89\xAA\xE7\x9F\xAD", "\xE7\xBC\xA9\xE7\x9F\xAD\xE5\x88\xB0", "\xE6\x8B\x89\xE9\x95\xBF\xE5\x88\xB0", "\xE5\xBF\xAB\xE8\x8A\x82\xE5\xA5\x8F", "\xE8\x88\x92\xE7\xBC\x93"
    });
    if (!asks_improve) return std::nullopt;

    // Identify main unlocked video track containing visual shots.
    std::string main_track;
    for (const auto& tr : project.video_tracks) {
        if (tr.locked) continue;
        for (const auto& c : project.clips) {
            if (c.track_id == tr.id && (c.kind == ClipKind::Video || c.kind == ClipKind::Image) && c.asset_id.has_value()) {
                main_track = tr.id;
                break;
            }
        }
        if (!main_track.empty()) break;
    }

    const bool only_levels = contains_any(low, {
        "even out", "level audio", "level the audio", "match levels", "normalize audio",
        "\xE6\x8B\x89\xE5\xB9\xB3\xE9\x9F\xB3\xE9\x87\x8F", "\xE7\xBB\x9F\xE4\xB8\x80\xE9\x9F\xB3\xE9\x87\x8F"
    }) && !contains_any(low, {"improve", "polish", "tighten", "shorter", "longer", "faster", "calmer", "\xE7\xB2\xBE\xE4\xBF\xAE", "\xE4\xBC\x98\xE5\x8C\x96"});

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_improver";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    std::vector<std::string> summary_parts;

    // Measure actual source RMS level (in dBFS) for an audio clip over its active source range.
    std::unordered_map<std::string, WaveformData> wf_cache;
    auto measure_clip_rms_db = [&](const Clip& a) -> std::optional<double> {
        if (!a.asset_id.has_value()) return std::nullopt;
        const auto* asset = project.find_asset(*a.asset_id);
        if (!asset || asset->path.empty()) return std::nullopt;
        std::error_code ec;
        if (!std::filesystem::exists(utf8_to_path(asset->path), ec)) return std::nullopt;
        auto it = wf_cache.find(asset->id);
        if (it == wf_cache.end()) {
            it = wf_cache.emplace(asset->id, extract_waveform(asset->path, 50, false)).first;
        }
        const auto& wf = it->second;
        if (wf.rms.empty() || wf.peaks_per_sec <= 0) return std::nullopt;
        double s0 = a.source_start;
        double s1 = a.source_start + a.source_length();
        if (a.is_reversed() && asset->duration > 0.0) {
            const double r0 = std::max(0.0, asset->duration - s1);
            const double r1 = std::max(r0, asset->duration - s0);
            s0 = r0; s1 = r1;
        }
        const size_t i0 = static_cast<size_t>(std::max(0.0, std::floor(s0 * wf.peaks_per_sec)));
        const size_t i1 = std::min(wf.rms.size(), static_cast<size_t>(std::ceil(std::max(s0 + 0.02, s1) * wf.peaks_per_sec)));
        double sum_sq = 0.0;
        size_t active_bins = 0;
        for (size_t i = i0; i < i1; ++i) {
            const double v = static_cast<double>(wf.rms[i]);
            if (v > 0.008) {
                sum_sq += v * v;
                ++active_bins;
            }
        }
        if (active_bins == 0) return std::nullopt;
        const double mean_rms = std::sqrt(sum_sq / static_cast<double>(active_bins));
        return 20.0 * std::log10(std::max(1e-5, mean_rms)) + a.gain_db;
    };

    // Fast branch: audio level matching only (real waveform RMS leveling with gain_db fallback).
    if (only_levels) {
        std::vector<const Clip*> auds;
        for (const auto& c : project.clips) {
            if (c.kind == ClipKind::Audio && !project.is_track_locked(c.track_id)) auds.push_back(&c);
        }
        if (auds.empty()) return std::nullopt;

        std::vector<std::optional<double>> meas;
        std::vector<double> valid_levels;
        meas.reserve(auds.size());
        for (const auto* a : auds) {
            auto m = measure_clip_rms_db(*a);
            meas.push_back(m);
            if (m.has_value()) valid_levels.push_back(*m);
        }

        int changed = 0;
        double reported_target = -14.0;
        if (!valid_levels.empty()) {
            std::sort(valid_levels.begin(), valid_levels.end());
            const double target_rms_db = (valid_levels.size() >= 2)
                ? std::clamp(valid_levels[valid_levels.size() / 2], -24.0, -10.0)
                : -14.0;
            reported_target = target_rms_db;
            for (size_t i = 0; i < auds.size(); ++i) {
                if (!meas[i].has_value()) continue;
                const double delta = target_rms_db - *meas[i];
                const double next_gain = std::clamp(std::round((auds[i]->gain_db + delta) * 2.0) / 2.0, -24.0, 12.0);
                if (std::abs(next_gain - auds[i]->gain_db) > 0.25) {
                    plan.steps.push_back({"set_audio", {{"clip_id", auds[i]->id}, {"gain_db", next_gain}}, "inspector", "Level Audio"});
                    ++changed;
                }
            }
            if (changed == 0) {
                // Already even relative to each other -> gently normalize toward -14 dBFS RMS broadcast baseline.
                reported_target = -14.0;
                for (size_t i = 0; i < auds.size(); ++i) {
                    if (!meas[i].has_value()) continue;
                    const double delta = -14.0 - *meas[i];
                    const double next_gain = std::clamp(std::round((auds[i]->gain_db + delta) * 2.0) / 2.0, -24.0, 12.0);
                    if (std::abs(next_gain - auds[i]->gain_db) > 0.25) {
                        plan.steps.push_back({"set_audio", {{"clip_id", auds[i]->id}, {"gain_db", next_gain}}, "inspector", "Normalize Audio -14dBFS"});
                        ++changed;
                    }
                }
            }
        }
        if (changed == 0 && valid_levels.empty()) {
            std::vector<double> gains;
            for (const auto* a : auds) gains.push_back(a->gain_db);
            std::sort(gains.begin(), gains.end());
            const double target_db = std::clamp(gains[gains.size() / 2], -18.0, 0.0);
            reported_target = target_db;
            for (const auto* a : auds) {
                if (std::abs(a->gain_db - target_db) > 0.25) {
                    plan.steps.push_back({"set_audio", {{"clip_id", a->id}, {"gain_db", std::round(target_db * 10.0) / 10.0}}, "inspector", "Level Audio"});
                    ++changed;
                }
            }
            if (changed == 0) {
                reported_target = -6.0;
                for (const auto* a : auds) {
                    plan.steps.push_back({"set_audio", {{"clip_id", a->id}, {"gain_db", -6.0}}, "inspector", "Level Audio -6dB"});
                    ++changed;
                }
            }
        }
        plan.summary = "Leveled " + std::to_string(changed) + " audio clip(s) to " + fmt_num(reported_target) + " dBFS";
        return plan;
    }

    if (main_track.empty()) return std::nullopt;

    std::vector<Clip> shots;
    for (const auto& c : project.clips) {
        if (c.track_id == main_track && (c.kind == ClipKind::Video || c.kind == ClipKind::Image) && c.asset_id.has_value()) {
            shots.push_back(c);
        }
    }
    std::sort(shots.begin(), shots.end(), [](const Clip& a, const Clip& b) { return a.start < b.start; });
    if (shots.empty()) return std::nullopt;

    // Step 0: Optional aspect ratio change ("vertical" / "square" / "horizontal").
    if (contains_any(low, {"vertical", "9:16", "reels", "shorts", "tiktok", "\xE7\xAB\x96\xE5\xB1\x8F"})) {
        if (project.width != 1080 || project.height != 1920) {
            plan.steps.push_back({"set_sequence", {{"width", 1080}, {"height", 1920}}, "topbar", "9:16 Vertical"});
            summary_parts.push_back("vertical 1080x1920");
        }
    } else if (contains_any(low, {"square", "1:1", "\xE6\x96\xB9\xE5\xBD\xA2"})) {
        if (project.width != 1080 || project.height != 1080) {
            plan.steps.push_back({"set_sequence", {{"width", 1080}, {"height", 1080}}, "topbar", "1:1 Square"});
            summary_parts.push_back("square 1080x1080");
        }
    } else if (contains_any(low, {"horizontal", "landscape", "16:9", "\xE6\xA8\xAA\xE5\xB1\x8F"})) {
        if (project.width != 1920 || project.height != 1080) {
            plan.steps.push_back({"set_sequence", {{"width", 1920}, {"height", 1080}}, "topbar", "16:9 Landscape"});
            summary_parts.push_back("landscape 1920x1080");
        }
    }

    // MediaAnalyzer 7-dim visual quality scorer blended with duration & edit cues.
    DecoderPool analyzer_pool(2);
    std::unordered_map<std::string, ClipAnalysis> clip_analyses;
    std::vector<ClipSample> all_samples;
    for (const auto& c : shots) {
        if (!c.asset_id.has_value() || clip_analyses.count(*c.asset_id)) continue;
        const auto* asset = project.find_asset(*c.asset_id);
        if (!asset || asset->path.empty()) continue;
        std::error_code ec;
        if (!std::filesystem::exists(utf8_to_path(asset->path), ec)) continue;
        if (auto ana = analyze_clip_file(asset->path, asset->kind, analyzer_pool, true)) {
            all_samples.insert(all_samples.end(), ana->samples.begin(), ana->samples.end());
            clip_analyses.emplace(asset->id, std::move(*ana));
        }
    }
    const auto visual_scorer = !all_samples.empty() ? make_clip_scorer(all_samples) : std::function<double(const ClipSample&)>{};

    auto shot_score = [&](const Clip& c) -> double {
        double sc = 0.55;
        if (visual_scorer && c.asset_id.has_value()) {
            auto it = clip_analyses.find(*c.asset_id);
            if (it != clip_analyses.end() && !it->second.samples.empty()) {
                const double s0 = c.source_start;
                const double s1 = c.source_start + c.source_length();
                double sum = 0.0;
                int cnt = 0;
                for (const auto& smp : it->second.samples) {
                    if (smp.time >= s0 - 0.5 && smp.time <= s1 + 0.5) {
                        sum += visual_scorer(smp);
                        ++cnt;
                    }
                }
                if (cnt == 0) {
                    for (const auto& smp : it->second.samples) { sum += visual_scorer(smp); ++cnt; }
                }
                if (cnt > 0) sc = 0.25 + 0.65 * (sum / static_cast<double>(cnt));
            }
        }
        if (c.duration < 0.7) sc -= 0.28;
        else if (c.duration > 8.0) sc -= 0.12;
        else if (c.duration >= 1.8 && c.duration <= 4.5) sc += 0.10;
        if (c.grade.has_value() && !c.grade->is_neutral()) sc += 0.06;
        if (c.transform.has_value() && !c.transform->is_identity()) sc += 0.04;
        return sc;
    };

    // Step 1: Remove duplicate shots (same asset & same image or >50% source range overlap).
    std::vector<Clip> keep = shots;
    std::vector<Clip> dropped;
    for (size_t i = 0; i < keep.size(); ++i) {
        for (size_t j = i + 1; j < keep.size(); ) {
            const Clip& a = keep[i];
            const Clip& b = keep[j];
            if (a.asset_id == b.asset_id && a.kind == b.kind) {
                const double a0 = a.source_start, a1 = a.source_start + a.source_length();
                const double b0 = b.source_start, b1 = b.source_start + b.source_length();
                const double ov = std::max(0.0, std::min(a1, b1) - std::max(a0, b0));
                const double shorter = std::max(0.01, std::min(a1 - a0, b1 - b0));
                if (a.kind == ClipKind::Image || (ov / shorter) > 0.5) {
                    if (shot_score(b) > shot_score(a)) {
                        dropped.push_back(a);
                        keep[i] = b;
                    } else {
                        dropped.push_back(b);
                    }
                    keep.erase(keep.begin() + static_cast<ptrdiff_t>(j));
                    continue;
                }
            }
            ++j;
        }
    }
    const size_t repeats_out = dropped.size();

    // Step 2: Drop weakest up to 25% of shots when >4 remain (never below 4, matching Editroom LocalImprover).
    const bool drop_only_repeats = contains_any(low, {"remove repeats", "deduplicate", "\xE5\x8E\xBB\xE9\x87\x8D"}) &&
                                   !contains_any(low, {"improve", "polish", "tighten", "weak", "shorter", "\xE7\xB2\xBE\xE4\xBF\xAE", "\xE4\xBC\x98\xE5\x8C\x96"});
    if (!drop_only_repeats && keep.size() > 4) {
        const size_t can_drop = std::min(keep.size() / 4, keep.size() - 4);
        std::vector<size_t> order(keep.size());
        for (size_t i = 0; i < keep.size(); ++i) order[i] = i;
        std::sort(order.begin(), order.end(), [&](size_t ia, size_t ib) {
            const double sa = shot_score(keep[ia]), sb = shot_score(keep[ib]);
            if (std::abs(sa - sb) > 1e-6) return sa < sb;
            return keep[ia].duration < keep[ib].duration;
        });
        std::set<std::string> weak_ids;
        for (size_t k = 0; k < can_drop; ++k) weak_ids.insert(keep[order[k]].id);
        for (auto it = keep.begin(); it != keep.end(); ) {
            if (weak_ids.count(it->id)) {
                dropped.push_back(*it);
                it = keep.erase(it);
            } else {
                ++it;
            }
        }
    }
    const size_t weak_out = dropped.size() - repeats_out;
    std::sort(keep.begin(), keep.end(), [](const Clip& a, const Clip& b) { return a.start < b.start; });

    for (const auto& dc : dropped) {
        plan.steps.push_back({"delete_clips", {{"clip_ids", nlohmann::json::array({dc.id})}, {"ripple", false}}, "timeline", "Drop " + project.clip_name(dc)});
    }
    if (repeats_out > 0) summary_parts.push_back(std::to_string(repeats_out) + " repeat(s) out");
    if (weak_out > 0) summary_parts.push_back(std::to_string(weak_out) + " weak shot(s) out");

    // Step 3: Pace & target duration trim/grow.
    const bool fast_pace = contains_any(low, {"faster", "fast", "snappy", "punchy", "\xE5\xBF\xAB\xE8\x8A\x82\xE5\xA5\x8F", "\xE7\xB4\xA7\xE5\x87\x91"});
    const bool calm_pace = contains_any(low, {"calmer", "calm", "slower", "gentle", "\xE8\x88\x92\xE7\xBC\x93"});
    const bool shorter_ask = contains_any(low, {"shorter", "tighten", "\xE5\x89\xAA\xE7\x9F\xAD", "\xE7\xBC\xA9\xE7\x9F\xAD"});
    const auto target_secs = parse_target_duration_seconds(prompt);

    auto paced_len = [&](const Clip& c) -> double {
        if (drop_only_repeats) return c.duration;
        if (calm_pace) return c.duration > 6.0 ? std::max(4.0, c.duration * 0.8) : c.duration;
        if (fast_pace) return c.duration > 2.0 ? std::max(1.2, std::min(2.5, c.duration * 0.5)) : c.duration;
        if (shorter_ask) return c.duration > 1.8 ? std::max(1.2, c.duration * 0.65) : c.duration;
        return c.duration > 3.5 ? std::min(c.duration, std::max(2.5, std::min(4.5, c.duration * 0.6))) : c.duration;
    };

    std::vector<double> desired_lens;
    desired_lens.reserve(keep.size());
    double paced_total = 0.0, now_total = 0.0;
    for (const auto& c : keep) {
        const double pl = paced_len(c);
        desired_lens.push_back(pl);
        paced_total += pl;
        now_total += c.duration;
    }

    bool growing = false;
    if (target_secs.has_value()) {
        const double target = *target_secs;
        if (target <= paced_total) {
            for (size_t i = 0; i < keep.size(); ++i) {
                desired_lens[i] = std::max(0.8, desired_lens[i] * target / std::max(0.01, paced_total));
            }
        } else if (target <= now_total) {
            const double f = (target - paced_total) / std::max(0.01, now_total - paced_total);
            for (size_t i = 0; i < keep.size(); ++i) {
                desired_lens[i] = desired_lens[i] + (keep[i].duration - desired_lens[i]) * f;
            }
        } else {
            growing = true;
            double need = target - now_total;
            for (size_t i = 0; i < keep.size(); ++i) desired_lens[i] = keep[i].duration;
            for (int iter = 0; iter < 6 && need > 0.05; ++iter) {
                std::vector<size_t> open;
                for (size_t i = 0; i < keep.size(); ++i) {
                    const auto* asset = keep[i].asset_id.has_value() ? project.find_asset(*keep[i].asset_id) : nullptr;
                    const double max_len = (keep[i].kind == ClipKind::Image)
                        ? 30.0
                        : (asset ? std::max(keep[i].duration, (asset->duration - keep[i].source_start) / std::max(0.01, keep[i].speed)) : keep[i].duration);
                    if (max_len - desired_lens[i] > 0.05) open.push_back(i);
                }
                if (open.empty()) break;
                const double share = need / static_cast<double>(open.size());
                for (size_t idx : open) {
                    const auto* asset = keep[idx].asset_id.has_value() ? project.find_asset(*keep[idx].asset_id) : nullptr;
                    const double max_len = (keep[idx].kind == ClipKind::Image)
                        ? 30.0
                        : (asset ? std::max(keep[idx].duration, (asset->duration - keep[idx].source_start) / std::max(0.01, keep[idx].speed)) : keep[idx].duration);
                    const double add = std::min(share, max_len - desired_lens[idx]);
                    desired_lens[idx] += add;
                    need -= add;
                }
            }
        }
    }

    int trimmed_cnt = 0;
    const double first_start = shots.front().start;
    double new_end = first_start;
    for (size_t i = 0; i < keep.size(); ++i) {
        const Clip& c = keep[i];
        const double target_d = project.snap_frame(desired_lens[i]);
        new_end += target_d;
        if (std::abs(target_d - c.duration) > 0.04) {
            if (target_d < c.duration) {
                const double trim_each = (c.duration - target_d) * 0.5;
                const double new_s = project.snap_frame(c.start + trim_each);
                const double new_e = project.snap_frame(new_s + target_d);
                plan.steps.push_back({
                    "trim_clip",
                    {{"clip_id", c.id}, {"start", std::round(new_s * 1000.0) / 1000.0}, {"end", std::round(new_e * 1000.0) / 1000.0}},
                    "timeline",
                    "Trim " + project.clip_name(c)
                });
            } else {
                const double new_e = project.snap_frame(c.start + target_d);
                plan.steps.push_back({
                    "trim_clip",
                    {{"clip_id", c.id}, {"end", std::round(new_e * 1000.0) / 1000.0}},
                    "timeline",
                    "Extend " + project.clip_name(c)
                });
            }
            ++trimmed_cnt;
        }
    }
    if (trimmed_cnt > 0) {
        summary_parts.push_back(std::to_string(trimmed_cnt) + (growing ? " shot(s) lengthened" : " shot(s) trimmed"));
    }

    // Step 4: Close gaps on main video track & fit background music to new end with fade-out.
    if (!dropped.empty() || trimmed_cnt > 0) {
        plan.steps.push_back({"close_gaps", {{"track", project.track_name(main_track)}}, "timeline", "Close Gaps"});
        summary_parts.push_back("gaps closed");
    }

    const Clip* bg_song = nullptr;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio && !c.link_id.has_value() && !project.is_track_locked(c.track_id) && c.asset_id.has_value()) {
            if (const auto* a = project.find_asset(*c.asset_id); a && a->kind == MediaKind::Audio && a->duration >= 6.0) {
                if (!bg_song || c.duration > bg_song->duration) bg_song = &c;
            }
        }
    }
    if (bg_song) {
        if (bg_song->end() > new_end + 0.05 && new_end > bg_song->start + 0.2) {
            plan.steps.push_back({"trim_clip", {{"clip_id", bg_song->id}, {"end", std::round(new_end * 1000.0) / 1000.0}}, "timeline", "Fit Music"});
        }
        if (bg_song->fade_out < 1.2) {
            const double fo = std::min(2.0, std::max(0.5, (std::min(bg_song->end(), new_end) - bg_song->start) * 0.15));
            plan.steps.push_back({"set_audio", {{"clip_id", bg_song->id}, {"fade_out", std::round(fo * 100.0) / 100.0}}, "inspector", "Music Fade Out"});
        }
    }

    // Step 5: Remove duplicate overlapping titles & trim overlays past new_end.
    std::vector<const Clip*> titles;
    for (const auto& c : project.clips) if (c.kind == ClipKind::Text && !project.is_track_locked(c.track_id)) titles.push_back(&c);
    std::set<std::string> dropped_titles;
    for (size_t i = 0; i < titles.size(); ++i) {
        if (dropped_titles.count(titles[i]->id)) continue;
        for (size_t j = i + 1; j < titles.size(); ++j) {
            if (dropped_titles.count(titles[j]->id)) continue;
            if (titles[i]->text.text == titles[j]->text.text &&
                titles[j]->start < titles[i]->end() && titles[j]->end() > titles[i]->start) {
                dropped_titles.insert(titles[j]->id);
                plan.steps.push_back({"delete_clips", {{"clip_ids", nlohmann::json::array({titles[j]->id})}, {"ripple", false}}, "timeline", "Drop Duplicate Title"});
            }
        }
    }
    for (const auto& c : project.clips) {
        if (c.track_id == main_track || c.kind == ClipKind::Audio || project.is_track_locked(c.track_id) || dropped_titles.count(c.id)) continue;
        if (c.start >= new_end - 0.15) {
            plan.steps.push_back({"delete_clips", {{"clip_ids", nlohmann::json::array({c.id})}, {"ripple", false}}, "timeline", "Drop Trailing Overlay"});
        } else if (c.end() > new_end + 0.05) {
            plan.steps.push_back({"trim_clip", {{"clip_id", c.id}, {"end", std::round(new_end * 1000.0) / 1000.0}}, "timeline", "Fit Overlay"});
        }
    }

    // Step 6: Audio leveling & linked/standalone speech polish under music.
    std::set<std::string> kept_links;
    for (const auto& k : keep) if (k.link_id.has_value()) kept_links.insert(*k.link_id);
    std::vector<const Clip*> kept_audio;
    for (const auto& c : project.clips) {
        if (c.kind != ClipKind::Audio || project.is_track_locked(c.track_id) || &c == bg_song) continue;
        if (c.link_id.has_value()) {
            if (kept_links.count(*c.link_id)) kept_audio.push_back(&c);
        } else {
            kept_audio.push_back(&c);
        }
    }
    if (bg_song) {
        int ducked_cnt = 0;
        for (const auto* a : kept_audio) {
            if (a->gain_db > -10.0) {
                plan.steps.push_back({"set_audio", {{"clip_id", a->id}, {"gain_db", -16.0}}, "inspector", "Balance Under Music"});
                ++ducked_cnt;
            }
        }
        if (ducked_cnt > 0) summary_parts.push_back("balanced " + std::to_string(ducked_cnt) + " audio clip(s)");
    } else if (!kept_audio.empty()) {
        std::sort(kept_audio.begin(), kept_audio.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
        if (kept_audio.front()->fade_in < 0.2) {
            plan.steps.push_back({"set_audio", {{"clip_id", kept_audio.front()->id}, {"fade_in", 0.3}}, "inspector", "Audio Fade In"});
        }
        if (kept_audio.back()->fade_out < 0.3) {
            plan.steps.push_back({"set_audio", {{"clip_id", kept_audio.back()->id}, {"fade_out", 0.6}}, "inspector", "Audio Fade Out"});
        }
        // Level uneven audio clips via real waveform RMS measurement (fallback to gain_db median if undecodable).
        std::vector<std::optional<double>> meas;
        std::vector<double> valid_levels;
        meas.reserve(kept_audio.size());
        for (const auto* a : kept_audio) {
            auto m = measure_clip_rms_db(*a);
            meas.push_back(m);
            if (m.has_value()) valid_levels.push_back(*m);
        }
        int leveled = 0;
        if (valid_levels.size() >= 2) {
            std::sort(valid_levels.begin(), valid_levels.end());
            const double med_rms = std::clamp(valid_levels[valid_levels.size() / 2], -24.0, -10.0);
            for (size_t i = 0; i < kept_audio.size(); ++i) {
                if (!meas[i].has_value()) continue;
                const double delta = med_rms - *meas[i];
                if (std::abs(delta) > 1.5) {
                    const double next_gain = std::clamp(std::round((kept_audio[i]->gain_db + delta) * 2.0) / 2.0, -24.0, 12.0);
                    if (std::abs(next_gain - kept_audio[i]->gain_db) > 0.25) {
                        plan.steps.push_back({"set_audio", {{"clip_id", kept_audio[i]->id}, {"gain_db", next_gain}}, "inspector", "Level Audio"});
                        ++leveled;
                    }
                }
            }
        } else {
            std::vector<double> gs;
            for (const auto* a : kept_audio) gs.push_back(a->gain_db);
            std::sort(gs.begin(), gs.end());
            const double med = gs[gs.size() / 2];
            for (const auto* a : kept_audio) {
                if (std::abs(a->gain_db - med) > 1.5) {
                    plan.steps.push_back({"set_audio", {{"clip_id", a->id}, {"gain_db", std::round(med * 10.0) / 10.0}}, "inspector", "Level Audio"});
                    ++leveled;
                }
            }
        }
        if (leveled > 0) summary_parts.push_back("leveled " + std::to_string(leveled) + " audio clip(s)");
    }

    // Step 7: Unify look across kept shots if a dominant look already exists on the timeline.
    std::map<std::string, int> look_counts;
    for (const auto& c : keep) {
        if (c.grade.has_value() && c.grade->look.has_value() && !c.grade->look->empty()) {
            ++look_counts[*c.grade->look];
        }
    }
    if (!look_counts.empty()) {
        std::string dom_look;
        int best_c = 0;
        for (const auto& [lk, cnt] : look_counts) {
            if (cnt > best_c) { best_c = cnt; dom_look = lk; }
        }
        std::vector<std::string> need_look;
        for (const auto& c : keep) {
            if (!c.grade.has_value() || c.grade->look.value_or("") != dom_look) {
                need_look.push_back(c.id);
            }
        }
        if (!need_look.empty()) {
            plan.steps.push_back({"set_grade", {{"clip_ids", need_look}, {"look", dom_look}, {"look_intensity", 0.85}}, "inspector", "Unify Look: " + dom_look});
            summary_parts.push_back("unified look (" + dom_look + ")");
        }
    }

    if (plan.steps.empty()) return std::nullopt;
    std::ostringstream sum;
    sum << "Improved timeline: ";
    for (size_t i = 0; i < summary_parts.size(); ++i) {
        if (i > 0) sum << ", ";
        sum << summary_parts[i];
    }
    plan.summary = sum.str();
    return plan;
}

// ============================================================================
// v1.5.0 Deep Magic Planners: Procedural SFX, KeepOnly/TakeOut, Beat-Sync,
// Motion-Peak SFX, Natural-Language Reorder, Multi-Slot LocalRecipe & DAG
// ============================================================================

std::string ensure_procedural_sfx_wav(const std::string& kind) {
    namespace fs = std::filesystem;
    const bool is_riser = (to_lower_ascii(kind).find("riser") != std::string::npos);
    const std::string fname = is_riser ? "riser_48k.wav" : "whoosh_48k.wav";
    const fs::path sfx_dir = utf8_to_path(ai_cache_root()) / "Sfx";
    std::error_code ec;
    fs::create_directories(sfx_dir, ec);
    const fs::path out_path = sfx_dir / utf8_to_path(fname);
    if (fs::exists(out_path, ec) && fs::file_size(out_path, ec) > 4096) {
        return path_to_generic_utf8(out_path);
    }

    constexpr uint32_t kSr = 48000;
    constexpr uint16_t kCh = 2;
    const double dur_sec = is_riser ? 0.95 : 0.55;
    const uint32_t frames = static_cast<uint32_t>(std::lround(dur_sec * kSr));
    std::vector<int16_t> pcm(static_cast<size_t>(frames) * kCh, 0);

    uint32_t rng = is_riser ? 0x9E3779B9u : 0x51A7F31Du;
    auto next_noise = [&]() -> double {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        return (static_cast<double>(rng & 0xFFFFu) / 32767.5) - 1.0;
    };

    double lp = 0.0, bp = 0.0;
    double phase = 0.0;
    constexpr double kTwoPi = 6.28318530717958647692;
    for (uint32_t i = 0; i < frames; ++i) {
        const double u = static_cast<double>(i) / static_cast<double>(std::max<uint32_t>(1, frames - 1));
        const double white = next_noise();
        double sample = 0.0;
        double pan = 0.5;
        if (is_riser) {
            // Exponential harmonic riser + rising filtered air noise + crisp tail stop.
            const double freq = 110.0 * std::pow(8.0, u);
            phase += kTwoPi * freq / static_cast<double>(kSr);
            const double cutoff = std::clamp((350.0 + 3600.0 * u * u) / static_cast<double>(kSr), 0.005, 0.42);
            lp += cutoff * (white - lp);
            const double env_attack = std::pow(u, 1.35);
            const double env_stop = (u > 0.95) ? std::max(0.0, (1.0 - u) / 0.05) : 1.0;
            const double tone = 0.55 * std::sin(phase) + 0.25 * std::sin(phase * 1.5) + 0.15 * std::sin(phase * 2.0);
            sample = (0.55 * tone + 0.45 * lp) * env_attack * env_stop * 0.72;
            pan = 0.35 + 0.30 * u;
        } else {
            // Resonant bandpass-swept whoosh with bell envelope and L->R stereo sweep.
            const double bell = std::sin(3.14159265358979323846 * u);
            const double env = bell * bell;
            const double fc = 180.0 + 1750.0 * env;
            const double f = std::clamp(2.0 * std::sin(3.14159265358979323846 * fc / static_cast<double>(kSr)), 0.01, 0.75);
            constexpr double q = 0.45;
            const double hp = white - lp - q * bp;
            bp += f * hp;
            lp += f * bp;
            sample = std::clamp(bp * 0.85 * env, -0.95, 0.95);
            pan = 0.20 + 0.60 * u;
        }
        const double l_gain = std::cos(pan * 1.5707963267948966);
        const double r_gain = std::sin(pan * 1.5707963267948966);
        pcm[i * 2 + 0] = static_cast<int16_t>(std::lround(std::clamp(sample * l_gain, -1.0, 1.0) * 32000.0));
        pcm[i * 2 + 1] = static_cast<int16_t>(std::lround(std::clamp(sample * r_gain, -1.0, 1.0) * 32000.0));
    }

    const uint32_t data_bytes = static_cast<uint32_t>(pcm.size() * sizeof(int16_t));
    const uint32_t riff_size = 36u + data_bytes;
    const uint32_t fmt_sz = 16u;
    const uint16_t pcm_fmt = 1u;
    const uint16_t bits = 16u;
    const uint16_t align = static_cast<uint16_t>(kCh * (bits / 8u));
    const uint32_t byte_rate = kSr * align;

    const fs::path tmp_path = sfx_dir / utf8_to_path(fname + ".tmp." + generate_uuid().substr(0, 8));
    {
        std::ofstream ofs(tmp_path, std::ios::binary | std::ios::trunc);
        if (!ofs) return {};
        ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
        ofs.write("WAVE", 4); ofs.write("fmt ", 4);
        ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
        ofs.write(reinterpret_cast<const char*>(&pcm_fmt), 2);
        ofs.write(reinterpret_cast<const char*>(&kCh), 2);
        ofs.write(reinterpret_cast<const char*>(&kSr), 4);
        ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
        ofs.write(reinterpret_cast<const char*>(&align), 2);
        ofs.write(reinterpret_cast<const char*>(&bits), 2);
        ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);
        ofs.write(reinterpret_cast<const char*>(pcm.data()), static_cast<std::streamsize>(data_bytes));
        ofs.flush();
        if (!ofs.good()) {
            ofs.close();
            fs::remove(tmp_path, ec);
            return {};
        }
    }
    fs::remove(out_path, ec);
    ec.clear();
    fs::rename(tmp_path, out_path, ec);
    if (ec) {
        fs::copy_file(tmp_path, out_path, fs::copy_options::overwrite_existing, ec);
        fs::remove(tmp_path, ec);
    }
    return path_to_generic_utf8(out_path);
}

std::optional<MagicFastPathPlan> try_plan_keep_take_shots(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)prompt;
    (void)ctx;
    const bool is_keep_only = contains_any(low, {
        "keep only", "only keep", "keep just", "just keep",
        "\xE5\x8F\xAA\xE4\xBF\x9D\xE7\x95\x99", "\xE4\xBB\x85\xE4\xBF\x9D\xE7\x95\x99", "\xE5\x8F\xAA\xE8\xA6\x81"
    });
    const bool is_take_out = !is_keep_only && contains_any(low, {
        "take out", "drop all", "remove all", "cut out", "delete all", "filter out",
        "\xE5\x88\xA0\xE6\x8E\x89", "\xE5\x8E\xBB\xE6\x8E\x89", "\xE5\x89\x94\xE9\x99\xA4", "\xE7\xA7\xBB\xE9\x99\xA4\xE6\x89\x80\xE6\x9C\x89"
    });
    if (!is_keep_only && !is_take_out) return std::nullopt;

    const bool c_talking    = contains_any(low, {"talking", "speech", "speaking", "dialogue", "voice", "\xE5\x8F\xA3\xE6\x92\xAD", "\xE8\xAF\xB4\xE8\xAF\x9D", "\xE4\xBA\xBA\xE5\xA3\xB0"});
    const bool c_face       = contains_any(low, {"face", "faces", "portrait", "people", "person", "\xE4\xBA\xBA\xE5\x83\x8F", "\xE4\xBA\xBA\xE8\x84\xB8", "\xE4\xBA\xBA\xE7\x89\xA9"});
    const bool c_bright     = contains_any(low, {"bright", "sunny", "daylight", "\xE6\x98\x8E\xE4\xBA\xAE", "\xE9\x98\xB3\xE5\x85\x89"});
    const bool c_dark       = contains_any(low, {"dark", "night", "dim", "underexposed", "\xE6\x9A\x97\xE5\x9C\xBA", "\xE5\xA4\x9C\xE6\x99\xAF", "\xE5\xA4\xAA\xE6\x9A\x97", "\xE5\x8F\x91\xE9\xBB\x91"});
    const bool c_blurry     = contains_any(low, {"blurry", "blur", "out of focus", "soft", "\xE6\xA8\xA1\xE7\xB3\x8A", "\xE8\x99\x9A\xE7\x84\xA6"});
    const bool c_static     = contains_any(low, {"static", "still", "boring", "\xE9\x9D\x99\xE6\x80\x81", "\xE9\x9D\x99\xE6\xAD\xA2"});
    const bool c_outdoor    = contains_any(low, {"outdoor", "outdoors", "nature", "outside", "\xE6\x88\xB7\xE5\xA4\x96", "\xE5\xA4\x96\xE6\x99\xAF"});
    const bool c_indoor     = contains_any(low, {"indoor", "indoors", "interior", "\xE5\xAE\xA4\xE5\x86\x85"});
    const bool c_action     = contains_any(low, {"action", "motion", "dynamic", "moving", "\xE8\xBF\x90\xE5\x8A\xA8", "\xE5\x8A\xA8\xE6\x84\x9F"});
    const bool c_screenshot = contains_any(low, {"screenshot", "screen", "document", "\xE6\x88\xAA\xE5\xB1\x8F", "\xE5\xBD\x95\xE5\xB1\x8F"});

    if (!c_talking && !c_face && !c_bright && !c_dark && !c_blurry && !c_static &&
        !c_outdoor && !c_indoor && !c_action && !c_screenshot) {
        return std::nullopt;
    }

    std::string main_tid;
    const auto shots = sorted_main_visual_clips(project, &main_tid);
    if (shots.size() < 2) return std::nullopt;

    const std::unordered_set<std::string> excl(rc.excluded_clip_ids.begin(), rc.excluded_clip_ids.end());
    DecoderPool pool(2);
    struct ShotMetrics {
        const Clip* clip = nullptr;
        double mean_luma = 0.5;
        double mean_sharp = 100.0;
        double mean_motion = 0.05;
        double mean_color = 0.3;
        int max_faces = 0;
        bool has_utility = false;
        bool has_speech = false;
        bool has_analysis = false;
        std::optional<SceneTags> tags;
    };
    std::vector<ShotMetrics> metrics;
    metrics.reserve(shots.size());
    std::vector<double> sharps;

    for (const Clip* c : shots) {
        ShotMetrics sm;
        sm.clip = c;
        if (c->asset_id.has_value()) {
            if (const auto* a = project.find_asset(*c->asset_id)) {
                const std::string src = a->playable_path.value_or(a->path);
                std::error_code ec;
                if (std::filesystem::exists(utf8_to_path(src), ec)) {
                    if (auto ana = analyze_clip_file(src, a->kind, pool, true)) {
                        sm.has_analysis = true;
                        const double s0 = c->source_start;
                        const double s1 = c->source_start + c->source_length();
                        double ls = 0.0, ss = 0.0, ms = 0.0, cs = 0.0;
                        int cnt = 0;
                        for (const auto& smp : ana->samples) {
                            if (smp.time >= s0 - 0.5 && smp.time <= s1 + 0.5) {
                                ls += smp.luma; ss += smp.sharpness; ms += smp.motion; cs += smp.color;
                                sm.max_faces = std::max(sm.max_faces, smp.faces);
                                if (smp.utility.value_or(false)) sm.has_utility = true;
                                ++cnt;
                            }
                        }
                        if (cnt == 0 && !ana->samples.empty()) {
                            for (const auto& smp : ana->samples) {
                                ls += smp.luma; ss += smp.sharpness; ms += smp.motion; cs += smp.color;
                                sm.max_faces = std::max(sm.max_faces, smp.faces);
                                if (smp.utility.value_or(false)) sm.has_utility = true;
                                ++cnt;
                            }
                        }
                        if (cnt > 0) {
                            sm.mean_luma = ls / cnt;
                            sm.mean_sharp = ss / cnt;
                            sm.mean_motion = ms / cnt;
                            sm.mean_color = cs / cnt;
                            sharps.push_back(sm.mean_sharp);
                        }
                    }
                    sm.tags = get_or_create_scene_tags(src, a->kind, a->duration, pool, true);
                    if (c_talking && (a->has_audio || a->kind == MediaKind::Audio)) {
                        const auto tr = get_or_create_transcript(src, false);
                        if (tr.transcript.has_value() && !tr.transcript->empty()) {
                            const double s0 = c->source_start;
                            const double s1 = c->source_start + c->source_length();
                            for (const auto& w : tr.transcript->words) {
                                if (w.end >= s0 && w.start <= s1) { sm.has_speech = true; break; }
                            }
                        }
                    }
                }
            }
        }
        metrics.push_back(std::move(sm));
    }

    double med_sharp = 80.0;
    if (!sharps.empty()) {
        std::sort(sharps.begin(), sharps.end());
        med_sharp = sharps[sharps.size() / 2];
    }

    auto matches_predicate = [&](const ShotMetrics& sm) -> bool {
        const std::string cname = to_lower_ascii(project.clip_name(*sm.clip));
        if (c_talking && (sm.has_speech || contains_any(cname, {"talk", "speech", "interview", "voice", "podcast"}))) return true;
        if (c_face && (sm.max_faces > 0 || (sm.tags && (sm.tags->shows("face") || sm.tags->shows("people"))) || contains_any(cname, {"face", "portrait", "selfie", "person"}))) return true;
        if (c_bright && ((sm.has_analysis && sm.mean_luma >= 0.46) || (sm.tags && sm.tags->shows("bright")) || contains_any(cname, {"bright", "sunny", "day"}))) return true;
        if (c_dark && ((sm.has_analysis && sm.mean_luma < 0.24 && (sm.mean_color < 0.45 || sm.mean_luma < 0.11)) ||
                       (!sm.has_analysis && sm.tags && sm.tags->shows("dark")) ||
                       contains_any(cname, {"dark", "night", "dim"}))) return true;
        if (c_blurry && ((sm.has_analysis && (sm.mean_sharp < 35.0 || (sharps.size() >= 2 && sm.mean_sharp < med_sharp * 0.45))) || contains_any(cname, {"blur", "soft"}))) return true;
        if (c_static && ((sm.has_analysis && sm.mean_motion < 0.012) || sm.clip->kind == ClipKind::Image || contains_any(cname, {"static", "still"}))) return true;
        if (c_outdoor && ((sm.tags && (sm.tags->shows("outdoor") || sm.tags->shows("sky") || sm.tags->shows("foliage") || sm.tags->shows("ocean"))) || contains_any(cname, {"outdoor", "nature", "beach", "sky", "park"}))) return true;
        if (c_indoor && ((sm.tags && sm.tags->shows("indoor")) || contains_any(cname, {"indoor", "studio", "office", "room"}))) return true;
        if (c_action && ((sm.has_analysis && sm.mean_motion >= 0.06) || (sm.tags && sm.tags->shows("action")) || contains_any(cname, {"action", "run", "fast"}))) return true;
        if (c_screenshot && (sm.has_utility || (sm.tags && sm.tags->shows("screenshot")) || contains_any(cname, {"screen", "slide", "doc"}))) return true;
        return false;
    };

    std::vector<std::string> drop_ids;
    for (const auto& sm : metrics) {
        if (excl.count(sm.clip->id) > 0) continue;
        const bool hit = matches_predicate(sm);
        const bool should_drop = is_keep_only ? !hit : hit;
        if (should_drop) drop_ids.push_back(sm.clip->id);
    }
    // Safety guard: keep at least 1 shot so keepOnly never empties the whole timeline accidentally.
    if (drop_ids.size() >= shots.size() && !drop_ids.empty()) {
        drop_ids.pop_back();
    }
    if (drop_ids.empty()) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = is_keep_only ? "local_improver_keep_only" : "local_improver_take_out";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;
    plan.steps.push_back({
        "delete_clips",
        {{"clip_ids", drop_ids}, {"ripple", false}},
        "timeline",
        (is_keep_only ? "Keep Matching Shots (Drop " : "Take Out ") + std::to_string(drop_ids.size()) + " Shot(s)"
    });
    plan.steps.push_back({
        "close_gaps",
        {{"track", project.track_name(main_tid)}},
        "timeline",
        "Close Gaps"
    });
    plan.summary = (is_keep_only ? "Kept matching shots & removed " : "Removed ") +
                   std::to_string(drop_ids.size()) + " shot(s), closed gaps";
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_beat_sync_cuts(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)prompt;
    (void)ctx;
    if (!contains_any(low, {
            "sync cuts to the beat", "sync cuts to beat", "sync to the beat", "sync to beat",
            "align cuts to beat", "align to the beat", "snap cuts to beat", "beat sync", "beat-sync",
            "\xE6\x8C\x89\xE8\x8A\x82\xE6\x8B\x8D\xE5\x8D\xA1\xE7\x82\xB9", "\xE8\xB8\xA9\xE7\x82\xB9\xE5\xAF\xB9\xE9\xBD\x90",
            "\xE5\xAF\xB9\xE9\xBD\x90\xE8\x8A\x82\xE6\x8B\x8D", "\xE5\x8D\xA1\xE7\x82\xB9\xE5\xAF\xB9\xE9\xBD\x90"})) {
        return std::nullopt;
    }

    std::string main_tid;
    const auto shots = sorted_main_visual_clips(project, &main_tid);
    if (shots.size() < 2) return std::nullopt;

    // Locate background music clip (unlinked audio clip) or first audio asset in library.
    std::string music_path;
    double music_tl_start = 0.0;
    double music_src_start = 0.0;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio && !c.link_id.has_value() && c.asset_id.has_value()) {
            if (const auto* a = project.find_asset(*c.asset_id)) {
                music_path = a->playable_path.value_or(a->path);
                music_tl_start = c.start;
                music_src_start = c.source_start;
                break;
            }
        }
    }
    if (music_path.empty()) {
        for (const auto& a : project.assets) {
            if (a.kind == MediaKind::Audio) {
                music_path = a.playable_path.value_or(a.path);
                break;
            }
        }
    }
    if (music_path.empty()) return std::nullopt;

    const auto music = analyze_music_file(music_path, true);
    if (!music.has_value() || music->beats.size() < 2) return std::nullopt;

    std::vector<double> tl_beats;
    tl_beats.reserve(music->beats.size());
    for (double b : music->beats) {
        const double tb = music_tl_start + (b - music_src_start);
        if (tb >= 0.0) tl_beats.push_back(tb);
    }
    if (tl_beats.size() < 2) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_improver_beat_sync";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    int aligned = 0;
    int speech_protected = 0;
    double cumulative_delta = 0.0;
    bool had_gaps = false;
    for (size_t i = 1; i < shots.size(); ++i) {
        if (shots[i]->start > shots[i - 1]->end() + 0.02) {
            had_gaps = true;
            break;
        }
    }
    for (size_t i = 0; i + 1 < shots.size(); ++i) {
        const Clip* c = shots[i];
        // Prior ripple trims shift all downstream clips by `cumulative_delta`.
        const double cur_start = std::max(0.0, c->start + cumulative_delta);
        const double nominal_end = cur_start + c->duration;
        double best_beat = nominal_end;
        double best_diff = 0.65;
        for (double b : tl_beats) {
            const double d = std::abs(b - nominal_end);
            if (d < best_diff) {
                best_diff = d;
                best_beat = b;
            }
        }
        double target_dur = std::max(0.45, best_beat - cur_start);
        if (c->kind == ClipKind::Video && c->asset_id.has_value()) {
            if (const auto* a = project.find_asset(*c->asset_id)) {
                const double max_dur = std::max(c->duration, (a->duration - c->source_start) / std::max(0.01, c->speed));
                target_dur = std::min(target_dur, max_dur);
                // Protect spoken dialogue from mid-word cuts when transcript is available.
                const auto tr = get_or_create_transcript(a->playable_path.value_or(a->path), false);
                if (tr.transcript.has_value() && !tr.transcript->empty()) {
                    const double cand_src_out = c->source_start + target_dur * c->speed;
                    const double safe_src_out = snap_cut_avoid_speech_midword(cand_src_out, *tr.transcript, a->duration, 0.55);
                    if (std::abs(safe_src_out - cand_src_out) > 0.02 && safe_src_out > c->source_start + 0.35) {
                        target_dur = (safe_src_out - c->source_start) / std::max(0.01, c->speed);
                        ++speech_protected;
                    }
                }
            }
        }
        target_dur = project.snap_frame(std::max(0.35, target_dur));
        if (std::abs(target_dur - c->duration) > 0.03) {
            const double new_e = std::round((cur_start + target_dur) * 1000.0) / 1000.0;
            plan.steps.push_back({
                "trim_clip",
                {{"clip_id", c->id}, {"end", new_e}, {"ripple", true}},
                "timeline",
                "Snap Cut to Beat (" + fmt_num(music->bpm) + " BPM)"
            });
            cumulative_delta += (target_dur - c->duration);
            ++aligned;
        }
    }
    if (aligned > 0 && had_gaps) {
        plan.steps.push_back({"close_gaps", {{"track", project.track_name(main_tid)}}, "timeline", "Close Gaps"});
    }
    if (plan.steps.empty()) {
        // Already near beat grid: still confirm with explicit ripple beat-aligned trim on first cut if possible.
        const double first_beat = tl_beats[1];
        const Clip* c0 = shots.front();
        if (first_beat > c0->start + 0.4) {
            plan.steps.push_back({
                "trim_clip",
                {{"clip_id", c0->id}, {"end", std::round(first_beat * 1000.0) / 1000.0}, {"ripple", true}},
                "timeline",
                "Beat-Sync Cut"
            });
            if (had_gaps) {
                plan.steps.push_back({"close_gaps", {{"track", project.track_name(main_tid)}}, "timeline", "Close Gaps"});
            }
            aligned = 1;
        } else {
            return std::nullopt;
        }
    }
    plan.summary = "Synced " + std::to_string(aligned) + " cut(s) to " + fmt_num(music->bpm) + " BPM" +
                   (speech_protected > 0 ? (" (" + std::to_string(speech_protected) + " speech-protected)") : "");
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_motion_sfx(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)prompt;
    if (!contains_any(low, {
            "add sfx", "add whoosh", "add riser", "sound effect", "sound effects",
            "sfx on cut", "sfx on motion", "whoosh on", "riser on",
            "\xE9\x93\xBA\xE9\x9F\xB3\xE6\x95\x88", "\xE5\x8A\xA0\xE9\x9F\xB3\xE6\x95\x88", "\xE8\x87\xAA\xE5\x8A\xA8\xE9\x9F\xB3\xE6\x95\x88",
            "\xE8\xBD\xAC\xE5\x9C\xBA\xE9\x9F\xB3\xE6\x95\x88", "\xE8\xBF\x90\xE5\x8A\xA8\xE5\xB3\xB0\xE9\x9F\xB3\xE6\x95\x88"})) {
        return std::nullopt;
    }

    const auto shots = sorted_main_visual_clips(project);
    if (shots.empty()) return std::nullopt;

    const std::string effort = normalize_magic_effort(ctx.effort);
    const size_t max_sfx = (effort == "low") ? 3u : (effort == "high" ? 10u : 6u);

    // 1. Collect candidate timeline impact times: motion energy spikes + adjacent video cut points.
    std::vector<double> impact_times;
    for (size_t i = 1; i < shots.size(); ++i) {
        if (std::abs(shots[i - 1]->end() - shots[i]->start) <= 0.08) {
            impact_times.push_back(shots[i]->start);
        }
    }
    if (effort != "low") {
        DecoderPool pool(2);
        for (const Clip* c : shots) {
            if (!c->asset_id.has_value() || c->kind != ClipKind::Video) continue;
            const auto* a = project.find_asset(*c->asset_id);
            if (!a) continue;
            const std::string src = a->playable_path.value_or(a->path);
            std::error_code ec;
            if (!std::filesystem::exists(utf8_to_path(src), ec)) continue;
            if (auto ana = analyze_clip_file(src, a->kind, pool, true); ana && ana->samples.size() >= 3) {
                double sum = 0.0, sq = 0.0;
                for (const auto& s : ana->samples) { sum += s.motion; sq += s.motion * s.motion; }
                const double mean = sum / static_cast<double>(ana->samples.size());
                const double sd = std::sqrt(std::max(0.0, sq / static_cast<double>(ana->samples.size()) - mean * mean));
                const double thresh = std::max(0.06, mean + 0.85 * sd);
                const double s0 = c->source_start;
                const double s1 = c->source_start + c->source_length();
                for (size_t k = 1; k + 1 < ana->samples.size(); ++k) {
                    const auto& s = ana->samples[k];
                    if (s.time < s0 + 0.25 || s.time > s1 - 0.25) continue;
                    if (s.motion >= thresh && s.motion >= ana->samples[k - 1].motion && s.motion >= ana->samples[k + 1].motion) {
                        const double tl_t = c->start + (s.time - s0) / std::max(0.01, c->speed);
                        impact_times.push_back(tl_t);
                    }
                }
            }
        }
    }
    if (impact_times.empty()) {
        // Fallback: place an opening riser/whoosh near midpoint or start of first shot.
        impact_times.push_back(std::max(0.3, shots.front()->start + shots.front()->duration * 0.5));
    }
    std::sort(impact_times.begin(), impact_times.end());
    std::vector<double> picked_times;
    for (double t : impact_times) {
        if (picked_times.size() >= max_sfx) break;
        if (!picked_times.empty() && t - picked_times.back() < 1.1) continue;
        picked_times.push_back(t);
    }

    // 2. Reuse existing project SFX asset if present, otherwise synthesize real 48kHz stereo WAV into <ai_cache_root>/Sfx/.
    std::string sfx_asset_ref;
    std::string import_wav_path;
    const bool wants_riser = contains_any(low, {"riser", "\xE4\xB8\x8A\xE5\x8D\x87"});
    double sfx_dur = wants_riser ? 0.95 : 0.55;
    for (const auto& a : project.assets) {
        if (a.kind != MediaKind::Audio) continue;
        const std::string nlow = to_lower_ascii(a.name);
        if (a.duration <= 6.0 || contains_any(nlow, {"sfx", "whoosh", "riser", "swoosh", "hit", "impact"})) {
            sfx_asset_ref = a.id;
            sfx_dur = std::clamp(a.duration, 0.25, 2.0);
            break;
        }
    }
    if (sfx_asset_ref.empty()) {
        import_wav_path = ensure_procedural_sfx_wav(wants_riser ? "riser" : "whoosh");
        if (import_wav_path.empty()) return std::nullopt;
        sfx_asset_ref = wants_riser ? "riser_48k.wav" : "whoosh_48k.wav";
    }

    // Pick a free/secondary audio track (prefer A2 if available, or A1 if single audio track).
    std::string sfx_track = "A1";
    if (project.audio_tracks.size() >= 2) {
        sfx_track = project.track_name(project.audio_tracks.back().id);
    }

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_improver_sfx";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    if (!import_wav_path.empty()) {
        plan.steps.push_back({
            "import_media",
            {{"paths", nlohmann::json::array({import_wav_path})}},
            "media",
            "Generate & Import 48kHz SFX"
        });
    }
    const double lead_in = wants_riser ? (sfx_dur * 0.80) : (sfx_dur * 0.45);
    for (double t : picked_times) {
        const double st = std::round(std::max(0.0, t - lead_in) * 1000.0) / 1000.0;
        plan.steps.push_back({
            "add_clip",
            {
                {"asset_id", sfx_asset_ref},
                {"track", sfx_track},
                {"start", st},
                {"duration", std::round(sfx_dur * 1000.0) / 1000.0},
                {"gain_db", -8.0}
            },
            "timeline",
            (wants_riser ? "Riser SFX @ " : "Whoosh SFX @ ") + fmt_num(t) + "s"
        });
    }
    plan.summary = "Placed " + std::to_string(picked_times.size()) + " " +
                   (wants_riser ? "riser" : "whoosh") + " SFX hit(s) on " + sfx_track;
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_local_reorder(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    (void)ctx;
    const bool asks_best_first = contains_any(low, {
        "best shot first", "best clip first", "put the best", "strongest shot first",
        "\xE6\x9C\x80\xE4\xBD\xB3\xE9\x95\x9C\xE5\xA4\xB4\xE6\x94\xBE\xE6\x9C\x80\xE5\x89\x8D", "\xE6\x9C\x80\xE5\xA5\xBD\xE7\x9A\x84\xE6\x94\xBE\xE5\xBC\x80\xE5\xA4\xB4"
    });
    const bool asks_swap = contains_any(low, {"swap ", "\xE4\xBA\x92\xE6\x8D\xA2", "\xE4\xBA\xA4\xE6\x8D\xA2"});
    const bool asks_move_pos = contains_any(low, {"move ", "put ", "\xE7\xA7\xBB\xE5\x88\xB0", "\xE6\x94\xBE\xE5\x88\xB0", "\xE7\xA7\xBB\xE8\x87\xB3"}) &&
                               contains_any(low, {"to the end", "to the start", "to the front", "to the beginning", "at the end", "at the start",
                                                  "\xE5\xBC\x80\xE5\xA4\xB4", "\xE7\x89\x87\xE5\xA4\xB4", "\xE7\xBB\x93\xE5\xB0\xBE", "\xE7\x89\x87\xE5\xB0\xBE", "\xE6\x9C\x80\xE5\x90\x8E", "\xE6\x9C\x80\xE5\x89\x8D"});
    const bool asks_sort = contains_any(low, {
        "reorder", "sort clips", "sort shots", "reverse order", "chronological",
        "\xE9\x87\x8D\xE6\x8E\x92", "\xE6\x8E\x92\xE5\xBA\x8F", "\xE6\x8C\x89\xE6\x97\xB6\xE9\x97\xB4",
        "\xE6\x8C\x89\xE4\xBA\xAE\xE5\xBA\xA6", "\xE6\x8C\x89\xE8\xAF\x84\xE5\x88\x86", "\xE5\x80\x92\xE5\xBA\x8F"
    });
    if (!asks_best_first && !asks_swap && !asks_move_pos && !asks_sort) return std::nullopt;

    std::string main_tid;
    const auto shots = sorted_main_visual_clips(project, &main_tid);
    if (shots.size() < 2) return std::nullopt;

    std::vector<const Clip*> order = shots;
    std::string reason = "Reordered shots";

    auto compute_metrics_for_shots = [&]() {
        struct M { double score = 0.5; double luma = 0.5; int64_t created = 0; };
        std::unordered_map<std::string, M> out;
        DecoderPool pool(2);
        std::vector<ClipSample> all_s;
        std::unordered_map<std::string, ClipAnalysis> anas;
        for (const Clip* c : shots) {
            if (!c->asset_id.has_value() || anas.count(*c->asset_id)) continue;
            const auto* a = project.find_asset(*c->asset_id);
            if (!a) continue;
            const std::string src = a->playable_path.value_or(a->path);
            std::error_code ec;
            if (!std::filesystem::exists(utf8_to_path(src), ec)) continue;
            if (auto ana = analyze_clip_file(src, a->kind, pool, true)) {
                all_s.insert(all_s.end(), ana->samples.begin(), ana->samples.end());
                anas.emplace(a->id, std::move(*ana));
            }
        }
        const auto scorer = !all_s.empty() ? make_clip_scorer(all_s) : std::function<double(const ClipSample&)>{};
        for (size_t idx = 0; idx < shots.size(); ++idx) {
            const Clip* c = shots[idx];
            M m;
            m.created = static_cast<int64_t>(idx);
            if (c->asset_id.has_value()) {
                auto it = anas.find(*c->asset_id);
                if (it != anas.end() && !it->second.samples.empty()) {
                    if (it->second.created_epoch_sec.has_value()) m.created = *it->second.created_epoch_sec;
                    double ss = 0.0, ls = 0.0;
                    int cnt = 0;
                    for (const auto& smp : it->second.samples) {
                        if (scorer) ss += scorer(smp);
                        ls += smp.luma;
                        ++cnt;
                    }
                    if (cnt > 0) {
                        m.score = scorer ? (ss / cnt) : 0.5;
                        m.luma = ls / cnt;
                    }
                }
            }
            out[c->id] = m;
        }
        return out;
    };

    if (asks_swap) {
        // Resolve two indices from @mentions, ordinals ("clip 1 and clip 3"), or "first and last".
        std::vector<size_t> idxs;
        for (const auto& cid : rc.mentioned_clip_ids) {
            for (size_t i = 0; i < order.size(); ++i) {
                if (order[i]->id == cid && std::find(idxs.begin(), idxs.end(), i) == idxs.end()) {
                    idxs.push_back(i);
                }
            }
        }
        if (idxs.size() < 2) {
            try {
                std::regex re_num(R"((?:clip|shot|\xE7\xAC\xAC)?\s*#?\s*(\d+))", std::regex::icase);
                for (auto it = std::sregex_iterator(low.begin(), low.end(), re_num); it != std::sregex_iterator(); ++it) {
                    const int v = std::stoi((*it)[1].str());
                    if (v >= 1 && static_cast<size_t>(v) <= order.size()) {
                        const size_t z = static_cast<size_t>(v - 1);
                        if (std::find(idxs.begin(), idxs.end(), z) == idxs.end()) idxs.push_back(z);
                    }
                }
            } catch (...) {}
        }
        if (idxs.size() < 2 && contains_any(low, {"first", "\xE7\xAC\xAC\xE4\xB8\x80"}) && contains_any(low, {"last", "\xE6\x9C\x80\xE5\x90\x8E"})) {
            idxs = {0u, order.size() - 1u};
        }
        if (idxs.size() < 2) return std::nullopt;
        std::swap(order[idxs[0]], order[idxs[1]]);
        reason = "Swapped " + project.clip_name(*shots[idxs[0]]) + " and " + project.clip_name(*shots[idxs[1]]);
    } else if (asks_best_first) {
        const auto m = compute_metrics_for_shots();
        size_t best_i = 0;
        double best_sc = -1e9;
        for (size_t i = 0; i < order.size(); ++i) {
            const double sc = m.at(order[i]->id).score;
            if (sc > best_sc) { best_sc = sc; best_i = i; }
        }
        if (best_i > 0) {
            const Clip* best_c = order[best_i];
            order.erase(order.begin() + static_cast<ptrdiff_t>(best_i));
            order.insert(order.begin(), best_c);
        }
        reason = "Put best shot (" + project.clip_name(*order.front()) + ") first";
    } else if (asks_move_pos) {
        const bool to_end = contains_any(low, {"to the end", "at the end", "\xE7\xBB\x93\xE5\xB0\xBE", "\xE7\x89\x87\xE5\xB0\xBE", "\xE6\x9C\x80\xE5\x90\x8E"});
        int target_idx = -1;
        if (!rc.mentioned_clip_ids.empty()) {
            for (size_t i = 0; i < order.size(); ++i) {
                if (order[i]->id == rc.mentioned_clip_ids.front()) { target_idx = static_cast<int>(i); break; }
            }
        }
        if (target_idx < 0) {
            try {
                std::regex re_ord(R"((?:clip|shot|\xE7\xAC\xAC)\s*#?\s*(\d+))", std::regex::icase);
                std::smatch sm;
                if (std::regex_search(low, sm, re_ord)) {
                    const int v = std::stoi(sm[1].str());
                    if (v >= 1 && static_cast<size_t>(v) <= order.size()) target_idx = v - 1;
                }
            } catch (...) {}
        }
        if (target_idx < 0 && !prompt.empty()) {
            for (size_t i = 0; i < order.size(); ++i) {
                const std::string cn = to_lower_ascii(project.clip_name(*order[i]));
                const auto dot = cn.rfind('.');
                const std::string stem = (dot != std::string::npos && dot > 0) ? cn.substr(0, dot) : cn;
                if (stem.size() >= 2 && low.find(stem) != std::string::npos) {
                    target_idx = static_cast<int>(i);
                    break;
                }
            }
        }
        if (target_idx < 0) return std::nullopt;
        const Clip* moving = order[static_cast<size_t>(target_idx)];
        order.erase(order.begin() + target_idx);
        if (to_end) order.push_back(moving);
        else order.insert(order.begin(), moving);
        reason = "Moved " + project.clip_name(*moving) + (to_end ? " to the end" : " to the start");
    } else if (asks_sort) {
        if (contains_any(low, {"reverse order", "\xE5\x80\x92\xE5\xBA\x8F"})) {
            std::reverse(order.begin(), order.end());
            reason = "Reversed clip order";
        } else if (contains_any(low, {"brightness", "bright", "luma", "\xE4\xBA\xAE\xE5\xBA\xA6"})) {
            const auto m = compute_metrics_for_shots();
            std::stable_sort(order.begin(), order.end(), [&](const Clip* a, const Clip* b) {
                return m.at(a->id).luma > m.at(b->id).luma;
            });
            reason = "Sorted clips by brightness (brightest first)";
        } else if (contains_any(low, {"score", "quality", "best", "\xE8\xAF\x84\xE5\x88\x86", "\xE8\xB4\xA8\xE9\x87\x8F"})) {
            const auto m = compute_metrics_for_shots();
            std::stable_sort(order.begin(), order.end(), [&](const Clip* a, const Clip* b) {
                return m.at(a->id).score > m.at(b->id).score;
            });
            reason = "Sorted clips by quality score (best first)";
        } else {
            const auto m = compute_metrics_for_shots();
            std::stable_sort(order.begin(), order.end(), [&](const Clip* a, const Clip* b) {
                return m.at(a->id).created < m.at(b->id).created;
            });
            reason = "Sorted clips chronologically";
        }
    }

    // Two-phase collision-free placement: stage all reordered clips past timeline end, then place sequentially at exact non-overlapping starts.
    const double first_start = shots.front()->start;
    double safe_stage = project.duration() + 12.0;
    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_reorder";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    for (const Clip* c : order) {
        plan.steps.push_back({
            "move_clip",
            {{"clip_id", c->id}, {"start", std::round(safe_stage * 1000.0) / 1000.0}},
            "timeline",
            "Stage " + project.clip_name(*c)
        });
        safe_stage += c->duration + 1.0;
    }
    double cursor = first_start;
    for (const Clip* c : order) {
        plan.steps.push_back({
            "move_clip",
            {{"clip_id", c->id}, {"start", std::round(cursor * 1000.0) / 1000.0}},
            "timeline",
            "Place " + project.clip_name(*c) + " @ " + fmt_num(cursor) + "s"
        });
        cursor = project.snap_frame(cursor + c->duration);
    }
    plan.summary = reason + " (" + std::to_string(order.size()) + " clips)";
    return plan;
}

std::optional<MagicFastPathPlan> try_plan_local_recipe(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx
) {
    // Free-combination multi-slot recipe orchestrator (style + beat-sync + look + captions + sfx + optional title).
    const bool has_creation_verb = contains_any(low, {
        "make a ", "create a ", "build a ", "recipe", "vlog edit", "cinematic edit", "full edit",
        "\xE5\x81\x9A\xE4\xB8\x80\xE4\xB8\xAA", "\xE5\x89\xAA\xE4\xB8\x80\xE4\xB8\xAA", "\xE4\xB8\x80\xE9\x94\xAE\xE6\x88\x90\xE7\x89\x87", "\xE7\xBB\x84\xE5\x90\x88\xE5\x89\xAA\xE8\xBE\x91"
    });
    if (!has_creation_verb) return std::nullopt;

    AutoEditRecipe recipe;
    int active_slots = 0;

    if (contains_any(low, {"cinematic", "\xE7\x94\xB5\xE5\xBD\xB1\xE6\x84\x9F"})) { recipe.style = "cinematic"; ++active_slots; }
    else if (contains_any(low, {"vlog", "travel", "\xE6\x97\x85\xE8\xA1\x8C"})) { recipe.style = "vlog"; ++active_slots; }
    else if (contains_any(low, {"fast", "energetic", "hype", "\xE5\xBF\xAB\xE8\x8A\x82\xE5\xA5\x8F"})) { recipe.style = "fast"; ++active_slots; }
    else if (contains_any(low, {"calm", "documentary", "\xE7\xBA\xAA\xE5\xBD\x95\xE7\x89\x87"})) { recipe.style = "calm"; ++active_slots; }

    struct LookPair { const char* name; std::vector<std::string> keys; };
    static const std::vector<LookPair> kRecipeLooks = {
        {"Film print",      {"film print", "2383", "kodak", "\xE7\x94\xB5\xE5\xBD\xB1\xE8\x83\xB6\xE5\x8D\xB0"}},
        {"Warm film",       {"warm film", "\xE6\x9A\x96\xE8\x89\xB2\xE8\x83\xB6\xE7\x89\x87"}},
        {"Golden hour",     {"golden hour", "\xE9\xBB\x84\xE9\x87\x91\xE6\x97\xB6\xE5\x88\xBB"}},
        {"Teal and orange", {"teal and orange", "teal & orange", "\xE9\x9D\x92\xE6\xA9\x99"}},
        {"Cool night",      {"cool night", "\xE5\x86\xB7\xE5\xA4\x9C"}},
        {"Mono",            {"monochrome", "black and white", "mono", "\xE9\xBB\x91\xE7\x99\xBD"}}
    };
    for (const auto& lp : kRecipeLooks) {
        if (contains_any(low, lp.keys)) { recipe.look = lp.name; ++active_slots; break; }
    }
    if (recipe.look.empty() && recipe.style == "cinematic") recipe.look = "Film print";
    if (recipe.look.empty() && recipe.style == "vlog") recipe.look = "Warm film";

    recipe.beat_sync = contains_any(low, {"beat", "music", "rhythm", "\xE5\x8D\xA1\xE7\x82\xB9", "\xE8\x8A\x82\xE6\x8B\x8D"});
    if (recipe.beat_sync) ++active_slots;
    recipe.captions = contains_any(low, {"caption", "subtitle", "\xE5\xAD\x97\xE5\xB9\x95"});
    if (recipe.captions) ++active_slots;
    recipe.sfx = contains_any(low, {"sfx", "whoosh", "riser", "sound effect", "\xE9\x9F\xB3\xE6\x95\x88"});
    if (recipe.sfx) ++active_slots;
    const auto quoted_title = extract_quoted_text(prompt);
    if (quoted_title.has_value()) ++active_slots;

    if (active_slots < 2) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "local_recipe";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    const auto existing_visuals = sorted_main_visual_clips(project);
    if (existing_visuals.empty()) {
        if (project.assets.empty()) {
            plan.steps.push_back({"load_demo_media", nlohmann::json::object(), "media", "Load Demo Media"});
        }
        plan.steps.push_back({"auto_edit", nlohmann::json::object(), "timeline", "Auto Edit (" + (recipe.style.empty() ? "beat-synced" : recipe.style) + ")"});
    } else if (recipe.beat_sync) {
        if (auto bs = try_plan_beat_sync_cuts(project, prompt, "sync cuts to the beat", rc, ctx)) {
            for (const auto& st : bs->steps) plan.steps.push_back(st);
        }
    }

    bool applied_look = false;
    bool applied_captions = false;
    bool applied_sfx = false;
    bool applied_title = false;

    if (!recipe.look.empty()) {
        if (!existing_visuals.empty()) {
            std::vector<std::string> ids;
            for (const Clip* c : existing_visuals) ids.push_back(c->id);
            plan.steps.push_back({"set_grade", {{"clip_ids", ids}, {"look", recipe.look}, {"look_intensity", 0.85}}, "inspector", "Look: " + recipe.look});
        } else {
            // Empty timeline: `auto_edit` creates the visual clips first; wildcard `"*"` grades all newly placed shots.
            plan.steps.push_back({"set_grade", {{"clip_ids", nlohmann::json::array({"*"})}, {"look", recipe.look}, {"look_intensity", 0.85}}, "inspector", "Look: " + recipe.look});
        }
        applied_look = true;
    }
    if (recipe.captions) {
        plan.steps.push_back({"transcribe_media", {{"apply_to_captions", true}, {"vad_fallback", true}}, "preview", "Transcribe Speech"});
        plan.steps.push_back({"set_captions", {{"size", 60}, {"highlight", true}, {"hidden", false}}, "preview", "Enable Captions"});
        applied_captions = true;
    }
    if (recipe.sfx && !existing_visuals.empty()) {
        if (auto sp = try_plan_motion_sfx(project, prompt, "add sfx", rc, ctx); sp && !sp->steps.empty()) {
            for (const auto& st : sp->steps) plan.steps.push_back(st);
            applied_sfx = true;
        }
    }
    if (quoted_title.has_value()) {
        plan.steps.push_back({
            "add_title",
            {{"text", *quoted_title}, {"start", 0.0}, {"duration", 3.2}, {"size", 130.0}, {"fade_in", 0.35}, {"fade_out", 0.35}},
            "preview",
            "Title: " + utf8_truncate(*quoted_title, 20)
        });
        applied_title = true;
    }
    if (normalize_magic_effort(ctx.effort) == "high") {
        plan.steps.push_back({"project_health_check", {{"auto_fix", false}}, "topbar", "Final Health Audit"});
    }
    if (plan.steps.empty()) return std::nullopt;
    plan.summary = "LocalRecipe (" + (recipe.style.empty() ? "custom" : recipe.style) +
                   (applied_look ? (", " + recipe.look) : "") +
                   (applied_captions ? ", captions" : "") +
                   (applied_sfx ? ", sfx" : "") +
                   (applied_title ? ", title" : "") + ")";
    return plan;
}

// ============================================================================
// Choreographer V2 — 4-Stage Narrative Director Cut Planner (v1.6.0)
// Stage 1: Analyze all visual/audio assets (7-dim quality, best moments, speech protection, beats)
// Stage 2: Build 4-act narrative arc (Hook -> Body -> Climax -> Outro) with speech-safe cut windows
// Stage 3: Layer secondary B-Roll on V2 + cross-act transitions + background music on A2
// Stage 4: Grade, optional title/health check & real MagicTask.after dependency DAG
// ============================================================================
std::optional<MagicFastPathPlan> try_plan_choreographer(
    const Project& project,
    const std::string& prompt,
    const std::string& low,
    const ResolvedContext& rc,
    const MagicContext& ctx,
    double explicit_target_sec = 0.0,
    const std::string& explicit_look = ""
) {
    static const std::regex re_inline_sec(R"(\d+(?:\.\d+)?\s*(?:s\b|sec\b|seconds?\b))", std::regex::icase);
    const bool triggers = (explicit_target_sec > 0.0) || contains_any(low, {
        "choreograph", "director cut", "director's cut", "directors cut",
        "highlight reel", "story arc", "narrative cut", "sizzle reel",
        "\xE5\xAF\xBC\xE6\xBC\x94\xE7\xBA\xA7\xE7\xB2\x97\xE5\x89\xAA", // 导演级粗剪
        "\xE5\xAF\xBC\xE6\xBC\x94\xE7\xBC\x96\xE6\x8E\x92",           // 导演编排
        "\xE5\xAF\xBC\xE6\xBC\x94\xE5\x89\xAA\xE8\xBE\x91",           // 导演剪辑
        "\xE9\xAB\x98\xE5\x85\x89\xE7\x9F\xAD\xE7\x89\x87",           // 高光短片
        "\xE9\xAB\x98\xE5\x85\x89\xE6\xB7\xB7\xE5\x89\xAA",           // 高光混剪
        "\xE6\x95\x85\xE4\xBA\x8B\xE7\xBA\xBF\xE7\xB2\x97\xE5\x89\xAA"// 故事线粗剪
    }) || (contains_any(low, {"\xE5\x89\xAA\xE4\xB8\x80\xE4\xB8\xAA", "\xE5\x89\xAA\xE4\xB8\x80\xE6\xAE\xB5"}) &&
           (contains_any(low, {"\xE7\xA7\x92", "\xE7\x9F\xAD\xE7\x89\x87", "\xE9\xAB\x98\xE5\x85\x89"}) ||
            std::regex_search(low, re_inline_sec)));
    if (!triggers) return std::nullopt;

    MagicFastPathPlan plan;
    plan.matched = true;
    plan.route = "choreographer_v2";
    plan.mutates_project = true;
    plan.resolved_mentions = rc.summary;

    // Extract target duration (e.g. "15s", "20 seconds", "15秒")
    double target_sec = explicit_target_sec;
    if (target_sec <= 0.0) {
        std::smatch m;
        static const std::regex re_sec(R"((\d+(?:\.\d+)?)\s*(?:s\b|sec|second|seconds|\xE7\xA7\x92))", std::regex::icase);
        if (std::regex_search(low, m, re_sec)) {
            try { target_sec = std::clamp(std::stod(m[1].str()), 4.0, 120.0); } catch (...) {}
        }
    }
    if (target_sec <= 0.0) target_sec = 15.0;

    // Optional look extraction
    std::string chosen_look = explicit_look;
    if (chosen_look.empty()) {
        struct LookPair { const char* name; std::vector<std::string> keys; };
        static const std::vector<LookPair> kLooks = {
            {"Film print",      {"film print", "2383", "kodak", "cinematic", "\xE7\x94\xB5\xE5\xBD\xB1"}},
            {"Warm film",       {"warm film", "vlog", "\xE6\x9A\x96\xE8\x89\xB2"}},
            {"Golden hour",     {"golden hour", "\xE9\xBB\x84\xE9\x87\x91\xE6\x97\xB6\xE5\x88\xBB"}},
            {"Teal and orange", {"teal and orange", "teal & orange", "\xE9\x9D\x92\xE6\xA9\x99"}},
            {"Cool night",      {"cool night", "\xE5\x86\xB7\xE5\xA4\x9C"}},
            {"Mono",            {"monochrome", "black and white", "mono", "\xE9\xBB\x91\xE7\x99\xBD"}}
        };
        for (const auto& lp : kLooks) {
            if (contains_any(low, lp.keys)) { chosen_look = lp.name; break; }
        }
    }

    // Collect visual & audio assets
    std::vector<const MediaAsset*> visual_assets;
    const MediaAsset* music_asset = nullptr;
    for (const auto& a : project.assets) {
        if (a.kind == MediaKind::Video || a.kind == MediaKind::Image) {
            visual_assets.push_back(&a);
        } else if (a.kind == MediaKind::Audio && (!music_asset || a.duration > music_asset->duration)) {
            music_asset = &a;
        }
    }

    if (visual_assets.empty()) {
        plan.steps.push_back({"load_demo_media", nlohmann::json::object(), "media", "Stage 1: Load Demo Media"});
        plan.steps.push_back({"auto_edit", {{"target_seconds", target_sec}}, "timeline", "Stage 2: Choreograph Arc"});
        if (!chosen_look.empty()) {
            plan.steps.push_back({"set_grade", {{"clip_ids", nlohmann::json::array({"*"})}, {"look", chosen_look}, {"look_intensity", 0.85}}, "inspector", "Stage 4: Look " + chosen_look});
        }
        plan.summary = "Choreographer V2 (" + fmt_num(target_sec) + "s demo narrative arc)";
        return plan;
    }

    // Stage 1: Analyze all visual assets for best highlight windows, faces, motion & speech boundaries.
    struct ScoredMoment {
        const MediaAsset* asset = nullptr;
        double src_start = 0.0;
        double max_dur = 2.0;
        double score = 0.5;
        double motion = 0.0;
        int faces = 0;
        bool has_speech = false;
    };
    std::vector<ScoredMoment> pool_moments;
    DecoderPool dec_pool(2);
    for (const MediaAsset* a : visual_assets) {
        const std::string src = a->playable_path.value_or(a->path);
        const double avail_dur = (a->kind == MediaKind::Image) ? 4.0 : std::max(0.5, a->duration);
        std::optional<Transcript> tr;
        if (a->kind == MediaKind::Video && a->has_audio) {
            auto tl = get_or_create_transcript(src, false);
            if (tl.transcript.has_value() && !tl.transcript->empty()) tr = std::move(tl.transcript);
        }
        std::error_code ec;
        bool analyzed = false;
        if (!src.empty() && std::filesystem::exists(utf8_to_path(src), ec)) {
            if (auto ca = analyze_clip_file(src, a->kind, dec_pool, true); ca && !ca->samples.empty()) {
                analyzed = true;
                const double win_len = std::min(avail_dur, std::clamp(target_sec * 0.28, 1.2, 3.8));
                const auto moms = find_best_moments(*ca, avail_dur, win_len, 2);
                double avg_mot = 0.0;
                for (const auto& s : ca->samples) avg_mot += s.motion;
                avg_mot /= static_cast<double>(ca->samples.size());
                if (!moms.empty()) {
                    for (const auto& m : moms) {
                        double st = m.start;
                        double en = m.end;
                        if (tr.has_value()) {
                            st = snap_cut_avoid_speech_midword(st, *tr, avail_dur, 0.5);
                            en = snap_cut_avoid_speech_midword(en, *tr, avail_dur, 0.5);
                            if (en <= st + 0.5) en = std::min(avail_dur, st + std::max(0.8, win_len));
                        }
                        pool_moments.push_back({a, std::max(0.0, st), std::max(0.5, en - st), m.score, avg_mot, m.faces, tr.has_value()});
                    }
                } else {
                    pool_moments.push_back({a, 0.0, std::min(avail_dur, 2.5), 0.5, avg_mot, 0, tr.has_value()});
                }
            }
        }
        if (!analyzed) {
            pool_moments.push_back({a, 0.0, std::min(avail_dur, 2.5), 0.5, 0.05, 0, tr.has_value()});
        }
    }
    if (pool_moments.empty()) return std::nullopt;

    std::sort(pool_moments.begin(), pool_moments.end(), [](const ScoredMoment& a, const ScoredMoment& b) {
        return a.score > b.score;
    });

    // Optional beat grid for music-aware act durations.
    double beat_period = 0.0;
    if (music_asset) {
        const std::string msrc = music_asset->playable_path.value_or(music_asset->path);
        if (auto ma = analyze_music_file(msrc, true); ma && ma->bpm > 40.0) {
            beat_period = ma->period();
        }
    }
    auto quantize_dur = [&](double d, double max_d) -> double {
        double out = std::clamp(d, 0.8, std::max(0.8, max_d));
        if (beat_period > 0.15) {
            const double beats = std::max(2.0, std::round(out / beat_period));
            const double snapped = beats * beat_period;
            if (snapped <= max_d + 0.05) out = std::min(max_d, snapped);
        }
        return std::round(project.snap_frame(out) * 1000.0) / 1000.0;
    };

    // Stage 2: Compose 4-act narrative sequence (Hook -> Body -> Climax -> Outro).
    struct ArcShot {
        const char* act_name;
        ScoredMoment moment;
        double dur = 2.0;
        std::string clip_id;
    };
    std::vector<ArcShot> main_arc;
    std::vector<bool> used_moment(pool_moments.size(), false);
    std::unordered_set<std::string> used_asset_primary;

    auto pick_next = [&](bool prefer_high_motion, bool prefer_calm) -> int {
        int best = -1;
        double best_val = -1e9;
        for (size_t i = 0; i < pool_moments.size(); ++i) {
            if (used_moment[i]) continue;
            const auto& m = pool_moments[i];
            double v = m.score;
            if (used_asset_primary.count(m.asset->id) == 0) v += 0.35; // diversity bonus
            if (prefer_high_motion) v += m.motion * 1.5;
            if (prefer_calm) v -= m.motion * 1.2;
            if (v > best_val) { best_val = v; best = static_cast<int>(i); }
        }
        if (best >= 0) {
            used_moment[static_cast<size_t>(best)] = true;
            used_asset_primary.insert(pool_moments[static_cast<size_t>(best)].asset->id);
        }
        return best;
    };

    // 4 narrative act slots scaled to target_sec.
    struct ActSpec { const char* name; double ratio; bool hi_mot; bool calm; };
    const std::vector<ActSpec> acts = {
        {"Hook",   0.20, true,  false},
        {"Body",   0.32, false, false},
        {"Climax", 0.24, true,  false},
        {"Outro",  0.24, false, true}
    };
    double timeline_total = 0.0;
    for (const auto& act : acts) {
        const int idx = pick_next(act.hi_mot, act.calm);
        if (idx < 0) break;
        const auto& m = pool_moments[static_cast<size_t>(idx)];
        const double desired = target_sec * act.ratio;
        const double max_avail = (m.asset->kind == MediaKind::Image)
            ? std::max(desired, 3.0)
            : std::max(0.6, m.asset->duration - m.src_start);
        const double d = quantize_dur(desired, max_avail);
        main_arc.push_back({act.name, m, d, generate_uuid()});
        timeline_total += d;
    }
    if (main_arc.empty()) return std::nullopt;

    // Clear existing V1 visual clips first if timeline already has shots so choreographer produces a clean cut.
    const auto existing_v1 = sorted_main_visual_clips(project);
    if (!existing_v1.empty()) {
        std::vector<std::string> del_ids;
        for (const Clip* c : existing_v1) del_ids.push_back(c->id);
        plan.steps.push_back({"delete_clips", {{"clip_ids", del_ids}, {"ripple", false}}, "timeline", "Stage 1: Clear Prior Main Cut"});
    }

    // Place Stage 2 narrative arc clips on V1.
    double cursor = 0.0;
    std::vector<std::string> placed_v1_ids;
    for (size_t i = 0; i < main_arc.size(); ++i) {
        const auto& sh = main_arc[i];
        nlohmann::json add_args = {
            {"clip_id", sh.clip_id},
            {"asset_id", sh.moment.asset->id},
            {"track", "V1"},
            {"start", std::round(cursor * 1000.0) / 1000.0},
            {"duration", sh.dur}
        };
        if (sh.moment.asset->kind == MediaKind::Video && sh.moment.src_start > 0.01) {
            add_args["source_start"] = std::round(sh.moment.src_start * 1000.0) / 1000.0;
        }
        plan.steps.push_back({
            "add_clip",
            add_args,
            "timeline",
            std::string("Stage 2 [") + sh.act_name + "]: " + utf8_truncate(sh.moment.asset->name, 16)
        });
        placed_v1_ids.push_back(sh.clip_id);
        cursor += sh.dur;
    }

    // Stage 3a: Optional B-Roll overlay on V2 if a spare moment exists and timeline >= 3.5s.
    bool added_broll = false;
    if (timeline_total >= 3.5 && project.video_tracks.size() >= 2) {
        const int b_idx = pick_next(false, false);
        if (b_idx >= 0) {
            const auto& bm = pool_moments[static_cast<size_t>(b_idx)];
            const double b_start = std::round((main_arc[0].dur + 0.35) * 1000.0) / 1000.0;
            const double b_max = (bm.asset->kind == MediaKind::Image) ? 2.5 : std::max(0.6, bm.asset->duration - bm.src_start);
            const double b_dur = quantize_dur(std::min(2.2, std::max(0.8, timeline_total - b_start - 0.5)), b_max);
            if (b_start + b_dur <= timeline_total + 0.05) {
                const std::string b_cid = generate_uuid();
                nlohmann::json b_args = {
                    {"clip_id", b_cid},
                    {"asset_id", bm.asset->id},
                    {"track", "V2"},
                    {"start", b_start},
                    {"duration", b_dur}
                };
                if (bm.asset->kind == MediaKind::Video && bm.src_start > 0.01) {
                    b_args["source_start"] = std::round(bm.src_start * 1000.0) / 1000.0;
                }
                plan.steps.push_back({"add_clip", b_args, "timeline", "Stage 3: B-Roll Overlay (V2)"});
                placed_v1_ids.push_back(b_cid);
                added_broll = true;
            }
        }
    }

    // Stage 3b: Cross-act dissolve transitions (Body -> Climax -> Outro).
    for (size_t i = 1; i < main_arc.size(); ++i) {
        if (main_arc[i].dur >= 0.9 && main_arc[i - 1].dur >= 0.9) {
            const double tdur = std::min({0.4, main_arc[i].dur * 0.3, main_arc[i - 1].dur * 0.3});
            if (tdur >= 0.15) {
                plan.steps.push_back({
                    "set_transition",
                    {{"clip_id", main_arc[i].clip_id}, {"kind", "dissolve"}, {"duration", std::round(tdur * 1000.0) / 1000.0}},
                    "timeline",
                    std::string("Stage 3: Dissolve -> ") + main_arc[i].act_name
                });
            }
        }
    }

    // Stage 3c: Background music bed on A2 (or A1) with ducked gain & smooth fade-out.
    bool added_music = false;
    if (music_asset && timeline_total > 0.5) {
        const std::string mtrack = (project.audio_tracks.size() >= 2) ? project.track_name(project.audio_tracks.back().id) : "A1";
        const std::string mcid = generate_uuid();
        const double mdur = std::round(std::min(timeline_total, std::max(0.5, music_asset->duration)) * 1000.0) / 1000.0;
        plan.steps.push_back({
            "add_clip",
            {{"clip_id", mcid}, {"asset_id", music_asset->id}, {"track", mtrack}, {"start", 0.0}, {"duration", mdur}, {"gain_db", -10.0}},
            "timeline",
            "Stage 3: Music Bed (" + mtrack + ")"
        });
        plan.steps.push_back({
            "set_audio",
            {{"clip_id", mcid}, {"fade_in", 0.3}, {"fade_out", std::min(0.8, mdur * 0.25)}},
            "inspector",
            "Stage 3: Music Fade"
        });
        added_music = true;
    }

    // Stage 4: Look grading, optional quoted title & high-effort final health check.
    if (!chosen_look.empty()) {
        plan.steps.push_back({
            "set_grade",
            {{"clip_ids", placed_v1_ids}, {"look", chosen_look}, {"look_intensity", 0.85}},
            "inspector",
            "Stage 4: Look " + chosen_look
        });
    }
    if (auto qtitle = extract_quoted_text(prompt); qtitle.has_value()) {
        plan.steps.push_back({
            "add_title",
            {{"text", *qtitle}, {"start", 0.0}, {"duration", std::min(3.0, timeline_total)}, {"size", 128.0}, {"fade_in", 0.3}, {"fade_out", 0.3}},
            "preview",
            "Stage 4: Opening Title"
        });
    }
    if (normalize_magic_effort(ctx.effort) == "high") {
        plan.steps.push_back({"project_health_check", {{"auto_fix", false}}, "topbar", "Stage 4: Director Audit"});
    }

    plan.summary = "Choreographer V2: " + std::to_string(main_arc.size()) + "-act cut (" +
                   fmt_num(timeline_total) + "s" +
                   (added_broll ? ", B-Roll V2" : "") +
                   (added_music ? ", music bed" : "") +
                   (chosen_look.empty() ? "" : (", " + chosen_look)) + ")";
    return plan;
}

MagicFastPathPlan plan_magic_single_intent(
    const Project& project,
    const std::string& prompt,
    const MagicContext& ctx,
    double simulated_end_override = -1.0
) {
    MagicFastPathPlan plan;
    const std::string low = to_lower_ascii(prompt);
    const ResolvedContext rc = resolve_mentions(project, prompt, ctx);
    plan.resolved_mentions = rc.summary;

    // 1. Load built-in H3 Demo Media
    if (contains_any(low, {"load demo", "demo media", "sample media", "\xE7\xA4\xBA\xE4\xBE\x8B\xE7\xB4\xA0\xE6\x9D\x90", "\xE9\xBB\x98\xE8\xAE\xA4\xE7\xB4\xA0\xE6\x9D\x90", "\xE5\x8A\xA0\xE8\xBD\xBD\xE7\xA4\xBA\xE4\xBE\x8B"})) {
        plan.matched = true;
        plan.route = "load_demo_media";
        plan.summary = "Load built-in MiniMax H3 & H3-Image demo media pack";
        plan.mutates_project = true;
        plan.steps.push_back({"load_demo_media", nlohmann::json::object(), "media", "Load H3 Demo Media"});
        return plan;
    }

    // 2. Auto Edit (beat-synced cut)
    if (contains_any(low, {"auto edit", "auto-edit", "cut to beat", "cut to the beat", "\xE8\x87\xAA\xE5\x8A\xA8\xE5\x89\xAA\xE8\xBE\x91", "\xE5\x8D\xA1\xE7\x82\xB9\xE5\x89\xAA\xE8\xBE\x91", "\xE4\xB8\x80\xE9\x94\xAE\xE6\xB7\xB7\xE5\x89\xAA", "\xE8\x87\xAA\xE5\x8A\xA8\xE6\xB7\xB7\xE5\x89\xAA"})) {
        plan.matched = true;
        plan.route = "auto_edit";
        plan.summary = "Run beat-synced Auto Edit across library media";
        plan.mutates_project = true;
        if (project.assets.empty()) {
            plan.steps.push_back({"load_demo_media", nlohmann::json::object(), "media", "Load Demo Media"});
        }
        plan.steps.push_back({"auto_edit", nlohmann::json::object(), "timeline", "Auto Edit (Beat Sync)"});
        return plan;
    }

    // 3. Undo / Redo
    if (contains_any(low, {"undo", "\xE6\x92\xA4\xE9\x94\x80"}) && !contains_any(low, {"redo", "\xE9\x87\x8D\xE5\x81\x9A"})) {
        plan.matched = true;
        plan.route = "history_undo";
        plan.summary = "Undo last edit step";
        plan.mutates_project = true;
        plan.steps.push_back({"history", {{"action", "undo"}}, "timeline", "Undo"});
        return plan;
    }
    if (contains_any(low, {"redo", "\xE9\x87\x8D\xE5\x81\x9A"})) {
        plan.matched = true;
        plan.route = "history_redo";
        plan.summary = "Redo edit step";
        plan.mutates_project = true;
        plan.steps.push_back({"history", {{"action", "redo"}}, "timeline", "Redo"});
        return plan;
    }

    // 4. Close timeline gaps / Silence jump-cut / Project Health Check
    if (contains_any(low, {"remove silence", "cut silence", "jump cut", "silence cut", "\xE5\x8E\xBB\xE9\x9D\x99\xE9\x9F\xB3", "\xE5\x8E\xBB\xE6\x8E\x89\xE9\x9D\x99\xE9\x9F\xB3", "\xE5\x88\x87\xE6\xB0\x94\xE5\x8F\xA3", "\xE5\x88\xA0\xE5\x81\x9C\xE9\xA1\xBF", "\xE5\x88\xA0\xE9\x99\xA4\xE5\x81\x9C\xE9\xA1\xBF", "\xE9\x9D\x99\xE9\x9F\xB3\xE8\xB7\xB3\xE5\x89\xAA"})) {
        plan.matched = true;
        plan.route = "remove_silences";
        plan.summary = "Detect & ripple-cut silent pauses";
        plan.mutates_project = true;
        nlohmann::json sa = {{"threshold_db", -36.0}, {"min_silence_sec", 0.45}, {"padding_sec", 0.08}};
        if (!rc.mentioned_clip_ids.empty()) sa["clip_id"] = rc.mentioned_clip_ids[0];
        else if (!rc.target_track.empty()) sa["track"] = rc.target_track;
        plan.steps.push_back({"remove_silences", sa, "timeline", "Cut Silences"});
        return plan;
    }
    if (contains_any(low, {"health check", "project health", "audit project", "\xE5\xB7\xA5\xE7\xA8\x8B\xE4\xBD\x93\xE6\xA3\x80", "\xE9\xA1\xB9\xE7\x9B\xAE\xE4\xBD\x93\xE6\xA3\x80", "\xE4\xBD\x93\xE6\xA3\x80", "\xE5\x81\xA5\xE5\xBA\xB7\xE6\xA3\x80\xE6\x9F\xA5"})) {
        const bool do_fix = contains_any(low, {"fix", "\xE4\xBF\xAE\xE5\xA4\x8D", "\xE4\xB8\x80\xE9\x94\xAE\xE4\xBF\xAE"});
        plan.matched = true;
        plan.route = "project_health_check";
        plan.summary = do_fix ? "Run project health check & safe auto-fix" : "Run 7-category project health check";
        plan.mutates_project = do_fix;
        plan.steps.push_back({"project_health_check", {{"auto_fix", do_fix}}, "topbar", do_fix ? "Health Check & Fix" : "Project Health Check"});
        return plan;
    }
    if (contains_any(low, {"close gap", "remove gap", "delete gap", "\xE5\x8E\xBB\xE9\xBB\x91\xE5\x9C\xBA", "\xE5\x8E\xBB\xE6\x8E\x89\xE9\xBB\x91\xE5\x9C\xBA", "\xE6\xB6\x88\xE9\x99\xA4\xE7\xA9\xBA\xE9\x9A\x99", "\xE5\x88\xA0\xE9\x99\xA4\xE7\xA9\xBA\xE9\x9A\x99", "\xE5\x8E\xBB\xE7\xA9\xBA\xE9\x9A\x99"})) {
        plan.matched = true;
        plan.route = "close_gaps";
        plan.summary = rc.target_track.empty() ? "Close all gaps across unlocked tracks" : ("Close gaps on " + rc.target_track);
        plan.mutates_project = true;
        nlohmann::json a = nlohmann::json::object();
        if (!rc.target_track.empty()) a["track"] = rc.target_track;
        plan.steps.push_back({"close_gaps", a, "timeline", "Close Gaps"});
        return plan;
    }

    // 4.35 v1.6.0 Choreographer V2: 4-Stage Director Narrative Cut Planner
    if (auto chor_plan = try_plan_choreographer(project, prompt, low, rc, ctx)) return *chor_plan;

    // 4.4 v1.5.0 Deep Magic Planners: Multi-Slot LocalRecipe, KeepOnly/TakeOut, Beat-Sync, Motion SFX, Natural Reorder
    if (auto recipe_plan = try_plan_local_recipe(project, prompt, low, rc, ctx)) return *recipe_plan;
    if (auto kt_plan = try_plan_keep_take_shots(project, prompt, low, rc, ctx)) return *kt_plan;
    if (auto bs_plan = try_plan_beat_sync_cuts(project, prompt, low, rc, ctx)) return *bs_plan;
    if (auto sfx_plan = try_plan_motion_sfx(project, prompt, low, rc, ctx)) return *sfx_plan;
    if (auto reorder_plan = try_plan_local_reorder(project, prompt, low, rc, ctx)) return *reorder_plan;

    // 4.5 LocalRamp (cut 400% speed ramp / 30% slow-mo highlight)
    if (auto ramp_plan = try_plan_local_ramp(project, prompt, low, rc, ctx)) return *ramp_plan;

    // 4.6 LocalZoom (push in / pull out / inOut / 2x / remove zoom)
    if (auto zoom_plan = try_plan_local_zoom(project, prompt, low, rc, ctx)) return *zoom_plan;

    // 4.7 LocalAdd (natural-language positional/ordinal/timecode clip insert with auto-blade)
    if (auto add_plan = try_plan_local_add(project, prompt, low, rc, ctx)) return *add_plan;

    // 4.8 LocalImprover (8-step existing timeline polish: dedup, drop weak 25%, pace/trim/grow, level audio, unify look)
    if (auto imp_plan = try_plan_local_improver(project, prompt, low, rc, ctx)) return *imp_plan;

    // 5. Color Look / Grade / Exposure / Reset (includes retired built-in "Faded")
    {
        struct LookAlias { const char* look_name; std::vector<std::string> triggers; };
        static const std::vector<LookAlias> kLooks = {
            {"Warm film",       {"warm film", "\xE6\x9A\x96\xE8\x89\xB2\xE8\x83\xB6\xE7\x89\x87", "\xE6\x9A\x96\xE8\x83\xB6\xE7\x89\x87", "\xE5\xA4\x8D\xE5\x8F\xA4\xE8\x83\xB6\xE7\x89\x87"}},
            {"Golden hour",     {"golden hour", "\xE9\xBB\x84\xE9\x87\x91\xE6\x97\xB6\xE5\x88\xBB", "\xE6\x97\xA5\xE8\x90\xBD\xE6\x9A\x96\xE5\x85\x89", "\xE5\xA4\x95\xE9\x98\xB3\xE8\x89\xB2\xE8\xB0\x83"}},
            {"Film print",      {"film print", "2383", "kodak", "\xE7\x94\xB5\xE5\xBD\xB1\xE8\x83\xB6\xE5\x8D\xB0", "\xE7\x94\xB5\xE5\xBD\xB1\xE6\x84\x9F", "\xE8\x83\xB6\xE7\x89\x87\xE6\x84\x9F", "\xE8\x83\xB6\xE7\x89\x87\xE8\xB0\x83\xE8\x89\xB2"}},
            {"Teal and orange", {"teal and orange", "teal & orange", "\xE9\x9D\x92\xE6\xA9\x99"}},
            {"Pastel",          {"pastel", "\xE7\xB2\x89\xE5\xBD\xA9", "\xE6\x97\xA5\xE7\xB3\xBB\xE6\xB8\x85\xE6\x96\xB0"}},
            {"Bleach bypass",   {"bleach bypass", "\xE6\xBC\x82\xE7\x99\xBD", "\xE9\x93\xB6\xE7\x95\x99"}},
            {"Mono",            {"monochrome", "black and white", "b&w", "mono", "\xE9\xBB\x91\xE7\x99\xBD", "\xE5\x8D\x95\xE8\x89\xB2\xE8\xB0\x83", "\xE5\x8E\xBB\xE8\x89\xB2"}},
            {"Cool night",      {"cool night", "\xE5\x86\xB7\xE5\xA4\x9C", "\xE5\x86\xB7\xE8\x89\xB2\xE8\xB0\x83"}},
            {"Faded",           {"faded", "\xE8\xA4\xAA\xE8\x89\xB2", "\xE8\x83\xB6\xE7\x89\x87\xE8\xA4\xAA\xE8\x89\xB2", "\xE6\xB7\xA1\xE8\xA4\xAA\xE8\x89\xB2"}}
        };

        std::string matched_look;
        for (const auto& la : kLooks) {
            if (contains_any(low, la.triggers)) { matched_look = la.look_name; break; }
        }
        const bool is_reset = contains_any(low, {"reset grade", "clear grade", "\xE9\x87\x8D\xE7\xBD\xAE\xE8\xB0\x83\xE8\x89\xB2", "\xE6\x81\xA2\xE5\xA4\x8D\xE5\x8E\x9F\xE8\x89\xB2"});
        const bool is_bright = contains_any(low, {"brighten", "brighter", "\xE6\x8F\x90\xE4\xBA\xAE", "\xE8\xB0\x83\xE4\xBA\xAE"});
        const bool is_dark = contains_any(low, {"darken", "darker", "\xE5\x8E\x8B\xE6\x9A\x97", "\xE8\xB0\x83\xE6\x9A\x97"});

        if (!matched_look.empty() || is_reset || is_bright || is_dark) {
            const bool apply_all = contains_any(low, {"all", "\xE5\x85\xA8\xE9\x83\xA8", "\xE5\x85\xA8\xE7\x89\x87", "\xE6\x89\x80\xE6\x9C\x89"}) || (rc.mentioned_clip_ids.empty() && ctx.selected_clip_id.empty());
            const auto targets = select_visual_clips(project, rc, ctx, apply_all);
            if (!targets.empty()) {
                nlohmann::json ga = {{"clip_ids", targets}};
                std::string label;
                if (is_reset) {
                    ga["reset"] = true;
                    label = "Reset Grade";
                } else {
                    if (!matched_look.empty()) { ga["look"] = matched_look; ga["look_intensity"] = 0.85; label = "Look: " + matched_look; }
                    if (is_bright) { ga["exposure"] = 0.45; label = label.empty() ? "Exposure +0.45" : (label + " +0.45EV"); }
                    if (is_dark) { ga["exposure"] = -0.45; label = label.empty() ? "Exposure -0.45" : (label + " -0.45EV"); }
                }
                plan.matched = true;
                plan.route = "color_grade";
                plan.summary = label + " (" + std::to_string(targets.size()) + " clip" + (targets.size() == 1 ? ")" : "s)");
                plan.mutates_project = true;
                plan.steps.push_back({"set_grade", ga, "inspector", label});
                return plan;
            }
        }
    }

    // 6. Batch or Single Transitions
    if (contains_any(low, {"dissolve", "crossfade", "dip to black", "dip-to-black", "wipe transition", "add transition", "\xE5\x8F\xA0\xE5\x8C\x96", "\xE6\xB7\xA1\xE5\x85\xA5\xE6\xB7\xA1\xE5\x87\xBA\xE8\xBD\xAC\xE5\x9C\xBA", "\xE9\xBB\x91\xE5\x9C\xBA\xE8\xBF\x87\xE6\xB8\xA1", "\xE5\x88\x92\xE5\x83\x8F\xE8\xBD\xAC\xE5\x9C\xBA", "\xE5\x8A\xA0\xE8\xBD\xAC\xE5\x9C\xBA", "\xE6\xB7\xBB\xE5\x8A\xA0\xE8\xBD\xAC\xE5\x9C\xBA"})) {
        std::string kind = "dissolve";
        if (contains_any(low, {"dip", "\xE9\xBB\x91\xE5\x9C\xBA"})) kind = "dipToBlack";
        else if (contains_any(low, {"wipe", "\xE5\x88\x92\xE5\x83\x8F"})) kind = "wipe";
        else if (contains_any(low, {"remove", "clear", "\xE5\x8E\xBB\xE6\x8E\x89", "\xE7\xA7\xBB\xE9\x99\xA4"})) kind = "none";

        const double dur = std::clamp(extract_first_number(prompt).value_or(0.5), 0.1, 3.0);
        // Find all adjacent touching clips on video tracks
        for (const auto& tr : project.video_tracks) {
            std::vector<const Clip*> list;
            for (const auto& c : project.clips) if (c.track_id == tr.id) list.push_back(&c);
            std::sort(list.begin(), list.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
            for (size_t i = 1; i < list.size(); ++i) {
                if (std::abs(list[i - 1]->end() - list[i]->start) <= 0.02) {
                    plan.steps.push_back({
                        "set_transition",
                        {{"clip_id", list[i]->id}, {"kind", kind}, {"duration", dur}},
                        "timeline",
                        "Transition: " + kind
                    });
                }
            }
        }
        if (!plan.steps.empty()) {
            plan.matched = true;
            plan.route = "transitions";
            plan.summary = "Applied " + kind + " transition to " + std::to_string(plan.steps.size()) + " cut(s)";
            plan.mutates_project = true;
            return plan;
        }
    }

    // 7. Chroma Key (Green/Blue Screen) & Rounded Mask
    if (contains_any(low, {"green screen", "chroma key", "blue screen", "\xE7\xBB\xBF\xE5\xB9\x95", "\xE6\x8A\xA0\xE7\xBB\xBF", "\xE8\x93\x9D\xE5\xB9\x95", "\xE6\x8A\xA0\xE8\x93\x9D", "\xE6\x8A\xA0\xE5\x83\x8F"})) {
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            const bool is_blue = contains_any(low, {"blue", "\xE8\x93\x9D"});
            const bool turn_off = contains_any(low, {"off", "remove", "\xE5\x85\xB3\xE9\x97\xAD", "\xE5\x8F\x96\xE6\xB6\x88"});
            plan.matched = true;
            plan.route = "chroma_key";
            plan.summary = turn_off ? "Remove Chroma Key" : (is_blue ? "Enable Blue Screen Key" : "Enable Green Screen Key");
            plan.mutates_project = true;
            nlohmann::json gs = turn_off
                ? nlohmann::json(false)
                : nlohmann::json({{"on", true}, {"screen", is_blue ? "blue" : "green"}, {"threshold", 45}, {"feather", 12}});
            plan.steps.push_back({"set_effects", {{"clip_id", *cid}, {"green_screen", gs}}, "inspector", plan.summary});
            return plan;
        }
    }
    if (contains_any(low, {"rounded mask", "add mask", "picture in picture", "pip", "\xE5\x9C\x86\xE8\xA7\x92\xE8\x92\x99\xE7\x89\x88", "\xE5\x8A\xA0\xE8\x92\x99\xE7\x89\x88", "\xE7\x94\xBB\xE4\xB8\xAD\xE7\x94\xBB"})) {
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            plan.matched = true;
            plan.route = "rounded_mask";
            plan.summary = "Apply rounded feather mask & drop shadow";
            plan.mutates_project = true;
            plan.steps.push_back({
                "set_effects",
                {{"clip_id", *cid}, {"mask", {{"on", true}, {"x", 0.5}, {"y", 0.5}, {"width", 0.72}, {"height", 0.72}, {"corners", 32}, {"feather", 10}, {"shadow", 30}}}},
                "inspector",
                "Rounded Mask"
            });
            return plan;
        }
    }

    // 8. Speed / Reverse / Freeze Frame
    if (contains_any(low, {"reverse", "\xE5\x80\x92\xE6\x94\xBE"})) {
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            plan.matched = true;
            plan.route = "reverse_clip";
            plan.summary = "Toggle reverse playback";
            plan.mutates_project = true;
            plan.steps.push_back({"reverse_clip", {{"clip_id", *cid}}, "timeline", "Reverse Clip"});
            return plan;
        }
    }
    if (contains_any(low, {"freeze frame", "freeze", "\xE5\xAE\x9A\xE6\xA0\xBC", "\xE5\x86\xBB\xE7\xBB\x93\xE5\xB8\xA7"})) {
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            const double secs = std::clamp(extract_first_number(prompt).value_or(2.0), 0.25, 10.0);
            nlohmann::json fa = {{"clip_id", *cid}, {"seconds", secs}};
            if (rc.has_explicit_time) fa["at"] = rc.target_time;
            plan.matched = true;
            plan.route = "freeze_frame";
            plan.summary = "Insert " + fmt_num(secs) + "s freeze frame";
            plan.mutates_project = true;
            plan.steps.push_back({"freeze_frame", fa, "timeline", "Freeze " + fmt_num(secs) + "s"});
            return plan;
        }
    }
    if (contains_any(low, {"speed", "slow mo", "slow-mo", "fast forward", "\xE5\x80\x8D\xE9\x80\x9F", "\xE6\x85\xA2\xE6\x94\xBE", "\xE5\x8A\xA0\xE9\x80\x9F", "\xE5\x8F\x98\xE9\x80\x9F"})) {
        const bool has_range = rc.range_start.has_value() && rc.range_end.has_value() && (*rc.range_end > *rc.range_start + 0.05);
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            const double default_sp = contains_any(low, {"slow", "\xE6\x85\xA2"}) ? 0.5 : 2.0;
            double sp = parse_speed_factor(prompt).value_or(has_range ? default_sp : extract_first_number(prompt).value_or(default_sp));
            sp = std::clamp(sp, 0.1, 16.0);
            const Clip* c = project.find_clip(*cid);
            if (has_range && c && c->kind == ClipKind::Video && c->plays_source()) {
                const double tl_a = std::clamp(*rc.range_start, c->start, c->end());
                const double tl_b = std::clamp(*rc.range_end, c->start, c->end());
                if (tl_b > tl_a + 0.05 && (tl_a > c->start + 0.05 || tl_b < c->end() - 0.05)) {
                    double sa = c->source_time_at(tl_a);
                    double sb = c->source_time_at(tl_b);
                    if (sb < sa) std::swap(sa, sb);
                    const double s0 = c->source_start;
                    const double L = std::max(0.08, c->source_length());
                    const double from_s = std::clamp(sa, s0, s0 + L);
                    const double to_s = std::clamp(sb, from_s + 0.02, s0 + L);
                    const double ease = std::clamp((to_s - from_s) * 0.2, 0.04, 0.5);
                    plan.matched = true;
                    plan.route = "local_ramp";
                    plan.summary = "Set speed ramp (" + fmt_num(sp) + "x) for range";
                    plan.mutates_project = true;
                    plan.steps.push_back({
                        "set_speed_ramp",
                        {
                            {"clip_id", *cid},
                            {"speed", sp},
                            {"around", c->speed},
                            {"from", std::round(from_s * 1000.0) / 1000.0},
                            {"to", std::round(to_s * 1000.0) / 1000.0},
                            {"ease", std::round(ease * 1000.0) / 1000.0}
                        },
                        "inspector",
                        "Range Speed " + fmt_num(sp) + "x"
                    });
                    return plan;
                }
            }
            plan.matched = true;
            plan.route = "set_speed";
            plan.summary = "Set playback speed to " + fmt_num(sp) + "x";
            plan.mutates_project = true;
            plan.steps.push_back({"set_speed", {{"clip_id", *cid}, {"speed", sp}}, "inspector", "Speed " + fmt_num(sp) + "x"});
            return plan;
        }
    }
    if (rc.range_start.has_value() && rc.range_end.has_value() && (*rc.range_end > *rc.range_start + 0.05) &&
        contains_any(low, {"in/out", "in and out", "in out", "range", "mark ", "\xE5\x87\xBA\xE5\x85\xA5\xE7\x82\xB9", "\xE5\x8C\xBA\xE9\x97\xB4", "\xE9\x80\x89\xE5\x8C\xBA"})) {
        plan.matched = true;
        plan.route = "set_in_out";
        plan.summary = "Set in/out range " + fmt_num(*rc.range_start) + "s.." + fmt_num(*rc.range_end) + "s";
        plan.mutates_project = true;
        plan.steps.push_back({"set_in_out", {{"in", std::round(*rc.range_start * 1000.0) / 1000.0}, {"out", std::round(*rc.range_end * 1000.0) / 1000.0}}, "timeline", "In/Out Range"});
        return plan;
    }

    // 9. Voice Isolation / Audio Ducking / Audio Fades
    if (contains_any(low, {"voice isolation", "isolate voice", "clean voice", "\xE4\xBA\xBA\xE5\xA3\xB0\xE9\x9A\x94\xE7\xA6\xBB", "\xE4\xBA\xBA\xE5\xA3\xB0\xE9\x99\x8D\xE5\x99\xAA"})) {
        if (auto cid = pick_single_clip(project, rc, ctx, true)) {
            plan.matched = true;
            plan.route = "voice_isolation";
            plan.summary = "Enable 85% AI voice isolation";
            plan.mutates_project = true;
            plan.steps.push_back({"set_effects", {{"clip_id", *cid}, {"voice_isolation", {{"on", true}, {"amount", 85}}}}, "inspector", "Voice Isolation 85%"});
            return plan;
        }
    }
    if (contains_any(low, {"duck", "ducking", "\xE9\x97\xAA\xE9\x81\xBF", "\xE5\x8E\x8B\xE4\xBD\x8E\xE8\x83\x8C\xE6\x99\xAF\xE9\x9F\xB3"})) {
        const std::string tr = (!rc.target_track.empty() && rc.target_track[0] == 'A') ? rc.target_track : (project.audio_tracks.size() >= 2 ? "A2" : "A1");
        const std::string under = (tr == "A1" && project.audio_tracks.size() >= 2) ? "A2" : "A1";
        if (project.audio_tracks.size() >= 2 && tr != under) {
            plan.matched = true;
            plan.route = "audio_ducking";
            plan.summary = "Auto-duck " + tr + " under " + under + " (-12 dB)";
            plan.mutates_project = true;
            plan.steps.push_back({"set_track", {{"track", tr}, {"duck_under", under}, {"duck_db", -12.0}}, "timeline", "Duck " + tr + " under " + under});
            return plan;
        }
    }

    // 10. Add Title / Captions / Split / Marker
    if (contains_any(low, {"add title", "add a title", "title ", "title:", "title\"", "\xE5\x8A\xA0\xE6\xA0\x87\xE9\xA2\x98", "\xE6\xB7\xBB\xE5\x8A\xA0\xE6\xA0\x87\xE9\xA2\x98", "\xE6\x8F\x92\xE5\x85\xA5\xE6\xA0\x87\xE9\xA2\x98"})) {
        const std::string text = extract_quoted_text(prompt).value_or("OpenEditroom");
        // Count UTF-8 codepoints for adaptive reading duration (2.5s..6.0s, clamped to timeline end when non-empty).
        size_t codepoints = 0;
        for (unsigned char ch : text) {
            if ((ch & 0xC0) != 0x80) ++codepoints;
        }
        double dur = std::clamp(std::max(2.5, static_cast<double>(codepoints) * 0.14), 2.5, 6.0);
        const double pd = std::max(project.duration(), simulated_end_override);
        double start_t = rc.target_time;
        if (!rc.has_explicit_time) {
            if (contains_any(low, {"at the end", "to the end", "in the end", "outro", "\xE7\x89\x87\xE5\xB0\xBE", "\xE7\xBB\x93\xE5\xB0\xBE", "\xE6\x9C\xAB\xE5\xB0\xBE"})) {
                if (pd > 0.5) dur = std::min(dur, pd);
                start_t = std::max(0.0, pd - dur);
            } else if (contains_any(low, {"at the start", "at the beginning", "intro", "\xE7\x89\x87\xE5\xA4\xB4", "\xE5\xBC\x80\xE5\xA4\xB4"})) {
                start_t = 0.0;
                if (pd > 0.5) dur = std::min(dur, pd);
            } else if (pd > 0.5 && start_t < pd) {
                dur = std::min(dur, std::max(0.5, pd - start_t));
            }
        }
        dur = std::round(std::max(0.5, dur) * 1000.0) / 1000.0;
        start_t = std::round(start_t * 1000.0) / 1000.0;
        const double fade_sec = (dur >= 1.2) ? 0.35 : std::round((dur * 0.25) * 1000.0) / 1000.0;
        nlohmann::json ta = {
            {"text", text},
            {"start", start_t},
            {"duration", dur},
            {"size", 130.0},
            {"fade_in", fade_sec},
            {"fade_out", fade_sec}
        };
        plan.matched = true;
        plan.route = "add_title";
        plan.summary = "Add title \"" + text + "\" at " + fmt_num(start_t) + "s (" + fmt_num(dur) + "s, 130px, fade)";
        plan.mutates_project = true;
        plan.steps.push_back({"add_title", std::move(ta), "preview", "Title: " + utf8_truncate(text, 24)});
        return plan;
    }
    if (contains_any(low, {"transcribe", "auto caption", "generate caption", "\xE7\x94\x9F\xE6\x88\x90\xE5\xAD\x97\xE5\xB9\x95", "\xE8\x87\xAA\xE5\x8A\xA8\xE5\xAD\x97\xE5\xB9\x95", "\xE8\xAF\xAD\xE9\x9F\xB3\xE8\xBD\xAC\xE6\x96\x87\xE5\xAD\x97"})) {
        plan.matched = true;
        plan.route = "transcribe_media";
        plan.summary = "Run offline speech transcription & auto-captions";
        plan.mutates_project = true;
        nlohmann::json a = {{"apply_to_captions", true}, {"vad_fallback", true}};
        if (!rc.mentioned_asset_ids.empty()) a["asset_id"] = rc.mentioned_asset_ids.front();
        else if (!rc.mentioned_clip_ids.empty()) a["clip_id"] = rc.mentioned_clip_ids.front();
        else if (!ctx.selected_clip_id.empty()) a["clip_id"] = ctx.selected_clip_id;
        plan.steps.push_back({"transcribe_media", std::move(a), "preview", "Auto Captions"});
        return plan;
    }
    if (contains_any(low, {"caption", "subtitle", "\xE5\xAD\x97\xE5\xB9\x95"})) {
        const bool rm = contains_any(low, {"remove", "delete", "\xE5\x88\xA0\xE9\x99\xA4", "\xE7\xA7\xBB\xE9\x99\xA4"});
        const bool hide = contains_any(low, {"hide", "\xE9\x9A\x90\xE8\x97\x8F"});
        plan.matched = true;
        plan.route = "set_captions";
        plan.mutates_project = true;

        // wantedWithCut: when turning captions on, auto-prepend `transcribe_media` for timeline clips whose
        // audio assets lack cached transcripts (and no manual overrides exist yet).
        int auto_transcribe_count = 0;
        if (!rm && !hide) {
            const bool has_overrides = project.captions.has_value() && !project.captions->overrides.empty();
            if (!has_overrides) {
                std::set<std::string> queued_assets;
                for (const auto& c : project.clips) {
                    if (!c.asset_id.has_value()) continue;
                    if (c.kind != ClipKind::Video && c.kind != ClipKind::Audio) continue;
                    if (queued_assets.count(*c.asset_id)) continue;
                    const MediaAsset* a = project.find_asset(*c.asset_id);
                    if (!a) continue;
                    if (a->kind == MediaKind::Image || (a->kind == MediaKind::Video && !a->has_audio)) continue;
                    const auto tr = get_or_create_transcript(a->playable_path.value_or(a->path), false);
                    if (!tr.transcript.has_value() || tr.transcript->empty()) {
                        queued_assets.insert(a->id);
                        plan.steps.push_back({
                            "transcribe_media",
                            {{"asset_id", a->id}, {"apply_to_captions", true}, {"vad_fallback", true}},
                            "preview",
                            "Transcribe: " + utf8_truncate(a->name, 20)
                        });
                        ++auto_transcribe_count;
                    }
                }
            }
        }
        plan.summary = rm ? "Remove caption track"
            : (hide ? "Hide captions"
                    : (auto_transcribe_count > 0
                        ? ("Transcribe " + std::to_string(auto_transcribe_count) + " clip(s) & enable synced captions")
                        : "Enable synced captions"));
        nlohmann::json ca = rm ? nlohmann::json({{"remove", true}}) : nlohmann::json({{"size", 60}, {"highlight", true}, {"hidden", hide}});
        plan.steps.push_back({"set_captions", ca, "preview", rm ? "Remove Captions" : (hide ? "Hide Captions" : "Enable Captions")});
        return plan;
    }
    if (contains_any(low, {"split", "blade", "cut here", "\xE5\x89\xAA\xE5\xBC\x80", "\xE5\x88\x87\xE5\xBC\x80", "\xE5\x88\x86\xE5\x89\xB2"})) {
        for (const auto& c : project.clips) {
            if (rc.target_time > c.start + 0.05 && rc.target_time < c.end() - 0.05) {
                if (!rc.mentioned_clip_ids.empty() && std::find(rc.mentioned_clip_ids.begin(), rc.mentioned_clip_ids.end(), c.id) == rc.mentioned_clip_ids.end()) {
                    continue;
                }
                plan.matched = true;
                plan.route = "split_clip";
                plan.summary = "Split clip at " + fmt_num(rc.target_time) + "s";
                plan.mutates_project = true;
                plan.steps.push_back({"split_clip", {{"clip_id", c.id}, {"at", rc.target_time}}, "timeline", "Split @ " + fmt_num(rc.target_time) + "s"});
                return plan;
            }
        }
    }
    if (contains_any(low, {"add marker", "set marker", "marker", "\xE6\x89\x93\xE6\xA0\x87\xE8\xAE\xB0", "\xE6\xB7\xBB\xE5\x8A\xA0\xE6\xA0\x87\xE8\xAE\xB0"})) {
        const std::string label = extract_quoted_text(prompt).value_or("AI Marker");
        plan.matched = true;
        plan.route = "set_marker";
        plan.summary = "Add marker \"" + label + "\"";
        plan.mutates_project = true;
        plan.steps.push_back({"set_marker", {{"time", rc.target_time}, {"name", label}, {"color", "green"}}, "timeline", "Marker: " + label});
        return plan;
    }

    // 11. Scopes / Loudness / Theme / FCPXML Export
    if (contains_any(low, {"loudness", "lufs", "\xE6\xB5\x8B\xE5\x93\x8D\xE5\xBA\xA6", "\xE5\x93\x8D\xE5\xBA\xA6"})) {
        plan.matched = true;
        plan.route = "measure_loudness";
        plan.summary = "Measure ITU-R BS.1770-4 timeline loudness";
        plan.mutates_project = false;
        plan.steps.push_back({"measure_loudness", nlohmann::json::object(), "preview", "BS.1770-4 Meter"});
        return plan;
    }
    if (contains_any(low, {"histogram", "scope", "\xE7\x9B\xB4\xE6\x96\xB9\xE5\x9B\xBE", "\xE6\x9B\x9D\xE5\x85\x89\xE6\xA3\x80\xE6\xB5\x8B"})) {
        plan.matched = true;
        plan.route = "get_histogram";
        plan.summary = "Analyze 64-bin Rec.709 luma histogram";
        plan.mutates_project = false;
        plan.steps.push_back({"get_histogram", {{"time", rc.target_time}}, "inspector", "64-bin Luma Scope"});
        return plan;
    }
    if (contains_any(low, {"fcpxml", "davinci", "final cut"})) {
        plan.matched = true;
        plan.route = "export_fcpxml";
        plan.summary = "Export timeline as FCPXML 1.10";
        plan.mutates_project = false;
        plan.steps.push_back({"export", {{"format", "fcpxml"}}, "topbar", "Export FCPXML 1.10"});
        return plan;
    }
    if (contains_any(low, {"theme", "\xE4\xB8\xBB\xE9\xA2\x98"})) {
        std::string th;
        if (contains_any(low, {"system", "\xE8\xB7\x9F\xE9\x9A\x8F\xE7\xB3\xBB\xE7\xBB\x9F", "\xE7\xB3\xBB\xE7\xBB\x9F"})) th = "system";
        else if (contains_any(low, {"amber", "\xE7\x90\xA5\xE7\x8F\x80"})) th = "amber";
        else if (contains_any(low, {"light", "\xE4\xBA\xAE\xE8\x89\xB2", "\xE6\xB5\x85\xE8\x89\xB2"})) th = "light";
        else if (contains_any(low, {"grey", "gray", "\xE7\x81\xB0\xE8\x89\xB2"})) th = "grey";
        else if (contains_any(low, {"dark", "\xE6\x9A\x97\xE8\x89\xB2", "\xE6\xB7\xB1\xE8\x89\xB2"})) th = "dark";
        if (!th.empty()) {
            plan.matched = true;
            plan.route = "set_theme";
            plan.summary = "Switch theme to " + th;
            plan.mutates_project = false;
            plan.steps.push_back({"set_ui_state", {{"theme", th}, {"toast", "Theme -> " + th}}, "topbar", "Theme: " + th});
            return plan;
        }
    }
    if (contains_any(low, {"language", "lang", "locale", "switch to", "set ui", "\xE8\xAF\xAD\xE8\xA8\x80", "\xE5\x88\x87\xE6\x8D\xA2"})) {
        std::string lang;
        if (contains_any(low, {"zh-cn", "chinese", "\xE4\xB8\xAD\xE6\x96\x87"})) lang = "zh-CN";
        else if (contains_any(low, {"japanese", "\xE6\x97\xA5\xE6\x96\x87", "\xE6\x97\xA5\xE8\xAF\xAD", "\xE6\x97\xA5\xE6\x9C\xAC\xE8\xAA\x9E"})) lang = "ja";
        else if (contains_any(low, {"french", "fran\xC3\xA7" "ais", "francais", "\xE6\xB3\x95\xE6\x96\x87", "\xE6\xB3\x95\xE8\xAF\xAD"})) lang = "fr";
        else if (contains_any(low, {"german", "deutsch", "\xE5\xBE\xB7\xE6\x96\x87", "\xE5\xBE\xB7\xE8\xAF\xAD"})) lang = "de";
        else if (contains_any(low, {"korean", "\xE9\x9F\xA9\xE6\x96\x87", "\xE9\x9F\xA9\xE8\xAF\xAD", "\xED\x95\x9C\xEA\xB5\xAD\xEC\x96\xB4"})) lang = "ko";
        else if (contains_any(low, {"english", "\xE8\x8B\xB1\xE6\x96\x87", "\xE8\x8B\xB1\xE8\xAF\xAD"})) lang = "en";
        if (!lang.empty()) {
            plan.matched = true;
            plan.route = "set_language";
            plan.summary = "Switch language to " + lang;
            plan.mutates_project = false;
            plan.steps.push_back({"set_ui_state", {{"language", lang}}, "topbar", "Lang: " + lang});
            return plan;
        }
    }
    if (contains_any(low, {"case library", "open cases", "\xE6\xA1\x88\xE4\xBE\x8B\xE5\xBA\x93", "\xE7\xA4\xBE\xE5\x8C\xBA\xE6\xA1\x88\xE4\xBE\x8B"})) {
        plan.matched = true;
        plan.route = "open_cases";
        plan.summary = "Open Community Case Library";
        plan.mutates_project = false;
        plan.steps.push_back({"set_ui_state", {{"modal", "cases"}}, "media", "Case Library"});
        return plan;
    }
    if (contains_any(low, {"open models", "model manager", "manage models", "\xE6\xA8\xA1\xE5\x9E\x8B\xE7\xAE\xA1\xE7\x90\x86", "\xE4\xB8\x8B\xE8\xBD\xBD\xE6\xA8\xA1\xE5\x9E\x8B"})) {
        plan.matched = true;
        plan.route = "open_models";
        plan.summary = "Open AI Model Manager";
        plan.mutates_project = false;
        plan.steps.push_back({"set_ui_state", {{"modal", "models"}}, "topbar", "Model Manager"});
        return plan;
    }
    if (contains_any(low, {"open settings", "preferences", "\xE6\x89\x93\xE5\xBC\x80\xE8\xAE\xBE\xE7\xBD\xAE", "\xE5\x81\x8F\xE5\xA5\xBD\xE8\xAE\xBE\xE7\xBD\xAE"})) {
        plan.matched = true;
        plan.route = "open_settings";
        plan.summary = "Open Settings dialog";
        plan.mutates_project = false;
        plan.steps.push_back({"set_ui_state", {{"modal", "settings"}}, "topbar", "Settings"});
        return plan;
    }
    if (contains_any(low, {"safe guide", "show guide", "hide guide", "safe area", "\xE5\x8F\x82\xE8\x80\x83\xE7\xBA\xBF", "\xE5\xAE\x89\xE5\x85\xA8\xE6\xA1\x86"})) {
        const bool show = !contains_any(low, {"hide", "off", "\xE9\x9A\x90\xE8\x97\x8F", "\xE5\x85\xB3\xE9\x97\xAD"});
        plan.matched = true;
        plan.route = "toggle_guides";
        plan.summary = show ? "Show safe-area & thirds guides" : "Hide canvas guides";
        plan.mutates_project = false;
        plan.steps.push_back({"set_ui_state", {{"show_guides", show}}, "preview", show ? "Guides ON" : "Guides OFF"});
        return plan;
    }
    if (contains_any(low, {"prores"})) {
        const bool is_4444 = contains_any(low, {"4444"});
        plan.matched = true;
        plan.route = "export_prores";
        plan.summary = is_4444 ? "Export Apple ProRes 4444 (.mov)" : "Export Apple ProRes 422 HQ (.mov)";
        plan.mutates_project = false;
        plan.steps.push_back({"export", {{"format", "mov"}, {"codec", is_4444 ? "prores4444" : "prores422hq"}}, "topbar", is_4444 ? "ProRes 4444" : "ProRes 422 HQ"});
        return plan;
    }

    return plan;
}

std::string trim_clause(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n' || s[b] == ',' || s[b] == ';')) ++b;
    size_t e = s.size();
    while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n' || s[e - 1] == ',' || s[e - 1] == ';')) --e;
    return s.substr(b, e - b);
}

std::vector<std::string> split_combined_clauses(const std::string& prompt) {
    // Protect compound phrases containing "and" / "," / "then" from being split.
    struct ProtectedPhrase { std::string needle_low; std::string token; std::string original; };
    static const std::vector<std::pair<std::string, std::string>> kProtect = {
        {"teal and orange", "\x01P0\x01"},
        {"black and white", "\x01P1\x01"},
        {"zoom in and out", "\x01P2\x01"},
        {"in, then out",    "\x01P3\x01"},
        {"in then out",     "\x01P4\x01"},
        {"in and out",      "\x01P5\x01"},
        {"fade in and out", "\x01P6\x01"}
    };
    std::string work = prompt;
    std::vector<std::pair<std::string, std::string>> restore_map;
    for (const auto& [needle, tok] : kProtect) {
        std::string low_w = to_lower_ascii(work);
        size_t pos = 0;
        while ((pos = low_w.find(needle, pos)) != std::string::npos) {
            std::string orig = work.substr(pos, needle.size());
            restore_map.push_back({tok, orig});
            work.replace(pos, needle.size(), tok);
            low_w = to_lower_ascii(work);
            pos += tok.size();
        }
    }
    // Protect "between <A> and <B>" and "swap <A> and <B>" phrases so " and " does not split them into broken clauses.
    try {
        std::regex re_between(R"(\bbetween\s+[^\s,;]+(?:\s+[^\s,;]+)?\s+and\s+[^\s,;]+)", std::regex::icase);
        std::smatch m;
        int bidx = 0;
        while (std::regex_search(work, m, re_between)) {
            const std::string tok = "\x01" "PB" + std::to_string(bidx++) + "\x01";
            restore_map.push_back({tok, m.str(0)});
            work.replace(static_cast<size_t>(m.position(0)), static_cast<size_t>(m.length(0)), tok);
        }
        std::regex re_swap(R"(\bswap\s+[^\s,;]+(?:\s+\d+)?\s+and\s+[^\s,;]+(?:\s+\d+)?)", std::regex::icase);
        int sidx = 0;
        while (std::regex_search(work, m, re_swap)) {
            const std::string tok = "\x01" "PS" + std::to_string(sidx++) + "\x01";
            restore_map.push_back({tok, m.str(0)});
            work.replace(static_cast<size_t>(m.position(0)), static_cast<size_t>(m.length(0)), tok);
        }
    } catch (...) {}

    static const std::vector<std::string> kSeps = {
        ", and then ",
        " and then ",
        ", then ",
        ", and ",
        " then ",
        " and ",
        "\xEF\xBC\x8C\xE7\x84\xB6\xE5\x90\x8E", // ，然后
        "\xEF\xBC\x8C\xE6\x8E\xA5\xE7\x9D\x80", // ，接着
        "\xEF\xBC\x8C\xE5\xB9\xB6\xE4\xB8\x94", // ，并且
        "\xEF\xBC\x8C\xE5\xB9\xB6",             // ，并
        "\xEF\xBC\x8C\xE5\x86\x8D",             // ，再
        "\xE7\x84\xB6\xE5\x90\x8E",             // 然后
        "\xE6\x8E\xA5\xE7\x9D\x80",             // 接着
        "\xE5\xB9\xB6\xE4\xB8\x94",             // 并且
        "\xEF\xBC\x9B",                         // ；
        "\xEF\xBC\x8C",                         // ，
        ";",
        "\n",
        ","
    };

    const std::string low_work = to_lower_ascii(work);
    std::vector<std::string> clauses;
    std::string cur;
    bool in_ascii_quote = false;
    bool in_cn_quote = false;
    bool in_corner_quote = false;

    for (size_t i = 0; i < work.size(); ) {
        if (work[i] == '"' && !in_cn_quote && !in_corner_quote) {
            in_ascii_quote = !in_ascii_quote;
            cur.push_back(work[i++]);
            continue;
        }
        if (i + 3 <= work.size() && work.compare(i, 3, "\xE2\x80\x9C") == 0) {
            in_cn_quote = true;
            cur.append(work, i, 3);
            i += 3;
            continue;
        }
        if (i + 3 <= work.size() && work.compare(i, 3, "\xE2\x80\x9D") == 0) {
            in_cn_quote = false;
            cur.append(work, i, 3);
            i += 3;
            continue;
        }
        if (i + 3 <= work.size() && work.compare(i, 3, "\xE3\x80\x8C") == 0) {
            in_corner_quote = true;
            cur.append(work, i, 3);
            i += 3;
            continue;
        }
        if (i + 3 <= work.size() && work.compare(i, 3, "\xE3\x80\x8D") == 0) {
            in_corner_quote = false;
            cur.append(work, i, 3);
            i += 3;
            continue;
        }

        bool split_hit = false;
        if (!in_ascii_quote && !in_cn_quote && !in_corner_quote) {
            for (const auto& sep : kSeps) {
                if (i + sep.size() <= low_work.size() && low_work.compare(i, sep.size(), sep) == 0) {
                    std::string trimmed = trim_clause(cur);
                    if (!trimmed.empty()) clauses.push_back(std::move(trimmed));
                    cur.clear();
                    i += sep.size();
                    split_hit = true;
                    break;
                }
            }
        }
        if (!split_hit) {
            cur.push_back(work[i++]);
        }
    }
    if (std::string trimmed = trim_clause(cur); !trimmed.empty()) {
        clauses.push_back(std::move(trimmed));
    }

    // Restore protected phrases in each clause.
    for (auto& cl : clauses) {
        for (const auto& [tok, orig] : restore_map) {
            size_t pos = 0;
            while ((pos = cl.find(tok, pos)) != std::string::npos) {
                cl.replace(pos, tok.size(), orig);
                pos += orig.size();
            }
        }
    }
    return clauses;
}

/// Lightweight in-memory project simulator for `LocalCombined` multi-clause planning:
/// applies each planned step onto a working `Project` copy so downstream clauses see added/split/deleted
/// clips, new durations, caption state, transitions, and in/out ranges accurately.
void apply_step_to_sim_project(Project& sim, const MagicPlanStep& st) {
    if (!st.arguments.is_object()) return;
    const auto& a = st.arguments;
    auto close_sim_gaps = [](Project& q) {
        auto compact_track = [&](const std::string& tid) {
            std::vector<Clip*> list;
            for (auto& c : q.clips) if (c.track_id == tid) list.push_back(&c);
            std::sort(list.begin(), list.end(), [](const Clip* x, const Clip* y) { return x->start < y->start; });
            double cursor = 0.0;
            for (Clip* c : list) {
                c->start = cursor;
                cursor = c->end();
            }
        };
        for (const auto& t : q.video_tracks) if (!t.locked) compact_track(t.id);
        for (const auto& t : q.audio_tracks) if (!t.locked) compact_track(t.id);
    };
    if (st.tool == "add_clip") {
        const std::string aid = a.value("asset_id", "");
        const MediaAsset* asset = sim.find_asset(aid);
        const double start = a.value("start", sim.duration());
        const double dur = std::max(0.1, a.value("duration", asset ? std::max(0.5, asset->duration) : 3.0));
        const double src_s = std::max(0.0, a.value("source_start", 0.0));
        if (sim.video_tracks.empty()) sim.video_tracks.push_back(Track::make(TrackKind::Video));
        if (sim.audio_tracks.empty()) sim.audio_tracks.push_back(Track::make(TrackKind::Audio));
        const bool is_audio = asset && asset->kind == MediaKind::Audio;
        Clip c;
        c.id = generate_uuid();
        c.asset_id = aid;
        c.kind = is_audio ? ClipKind::Audio : (asset && asset->kind == MediaKind::Image ? ClipKind::Image : ClipKind::Video);
        c.track_id = is_audio ? sim.audio_tracks[0].id : sim.video_tracks[0].id;
        c.start = start;
        c.duration = dur;
        c.source_start = src_s;
        if (c.kind == ClipKind::Video && asset && asset->has_audio) {
            const std::string link = generate_uuid();
            c.link_id = link;
            Clip ac = c;
            ac.id = generate_uuid();
            ac.kind = ClipKind::Audio;
            ac.track_id = sim.audio_tracks[0].id;
            sim.clips.push_back(std::move(ac));
        }
        sim.clips.push_back(std::move(c));
    } else if (st.tool == "add_title") {
        if (sim.video_tracks.size() < 2) sim.video_tracks.push_back(Track::make(TrackKind::Video));
        Clip tc;
        tc.id = generate_uuid();
        tc.track_id = sim.video_tracks.back().id;
        tc.kind = ClipKind::Text;
        tc.start = a.value("start", 0.0);
        tc.duration = std::max(0.2, a.value("duration", 3.0));
        tc.text.text = a.value("text", "Title");
        tc.text.size = a.value("size", 130.0);
        tc.fade_in = a.value("fade_in", 0.0);
        tc.fade_out = a.value("fade_out", 0.0);
        sim.clips.push_back(std::move(tc));
    } else if (st.tool == "delete_clips" && a.contains("clip_ids") && a["clip_ids"].is_array()) {
        std::set<std::string> del;
        for (const auto& x : a["clip_ids"]) if (x.is_string()) del.insert(x.get<std::string>());
        del = sim.linked_ids(del);
        sim.clips.erase(std::remove_if(sim.clips.begin(), sim.clips.end(), [&](const Clip& c) {
            return del.count(c.id) > 0;
        }), sim.clips.end());
        if (a.value("close_gap", false)) {
            close_sim_gaps(sim);
        }
    } else if (st.tool == "close_gaps") {
        close_sim_gaps(sim);
    } else if (st.tool == "split_clip") {
        const std::string cid = a.value("clip_id", "");
        const double at = a.value("at", -1.0);
        if (auto* c = sim.find_clip_mut(cid); c && at > c->start + 0.02 && at < c->end() - 0.02) {
            Clip right = *c;
            right.id = generate_uuid();
            const double left_dur = at - c->start;
            right.start = at;
            right.duration = c->duration - left_dur;
            right.source_start = c->source_time_at(at);
            c->duration = left_dur;
            sim.clips.push_back(std::move(right));
        }
    } else if (st.tool == "set_speed") {
        const std::string cid = a.value("clip_id", "");
        const double sp = std::clamp(a.value("speed", 1.0), 0.1, 16.0);
        if (auto* c = sim.find_clip_mut(cid); c && sp > 0.0) {
            const double old_sp = std::max(0.05, c->speed);
            c->duration = std::max(0.05, c->duration * (old_sp / sp));
            c->speed = sp;
        }
    } else if (st.tool == "set_captions") {
        if (a.value("remove", false)) {
            sim.captions.reset();
        } else {
            CaptionTrack ct = sim.captions.value_or(CaptionTrack{});
            ct.hidden = a.value("hidden", false);
            sim.captions = std::move(ct);
        }
    } else if (st.tool == "set_in_out") {
        if (a.value("clear", false)) {
            sim.in_point.reset();
            sim.out_point.reset();
        } else {
            if (a.contains("in") && a["in"].is_number()) sim.in_point = a["in"].get<double>();
            if (a.contains("out") && a["out"].is_number()) sim.out_point = a["out"].get<double>();
        }
    } else if (st.tool == "set_grade" && a.contains("clip_ids") && a["clip_ids"].is_array()) {
        for (const auto& cid : a["clip_ids"]) {
            if (!cid.is_string()) continue;
            if (auto* c = sim.find_clip_mut(cid.get<std::string>())) {
                ColorGrade g = a.value("reset", false) ? ColorGrade{} : c->grade.value_or(ColorGrade{});
                if (a.contains("look") && a["look"].is_string()) g.look = a["look"].get<std::string>();
                if (a.contains("exposure") && a["exposure"].is_number()) g.exposure = a["exposure"].get<double>();
                c->grade = g;
            }
        }
    } else if (st.tool == "move_clip") {
        if (auto* c = sim.find_clip_mut(a.value("clip_id", ""))) {
            if (a.contains("start") && a["start"].is_number()) {
                const double ns = std::max(0.0, a["start"].get<double>());
                const double delta = ns - c->start;
                c->start = ns;
                if (c->link_id.has_value()) {
                    for (auto& o : sim.clips) {
                        if (o.id != c->id && o.link_id == c->link_id) o.start = std::max(0.0, o.start + delta);
                    }
                }
            }
        }
    } else if (st.tool == "trim_clip") {
        if (auto* c = sim.find_clip_mut(a.value("clip_id", ""))) {
            const bool ripple = a.value("ripple", false);
            const std::string tr_id = c->track_id;
            const double orig_end = c->end();
            double delta_tail = 0.0;
            if (a.contains("start") && a["start"].is_number()) {
                const double ns = std::max(0.0, a["start"].get<double>());
                const double old_e = c->end();
                if (ns < old_e - 0.05) {
                    const double d = ns - c->start;
                    c->source_start = std::max(0.0, c->source_start + d * c->speed);
                    if (!ripple) c->start = ns;
                    c->duration = old_e - ns;
                    if (ripple) delta_tail -= d;
                }
            }
            if (a.contains("end") && a["end"].is_number()) {
                const double ne = a["end"].get<double>();
                if (ne > c->start + 0.05) {
                    c->duration = ne - c->start;
                    delta_tail = c->end() - orig_end;
                }
            }
            if (ripple && std::abs(delta_tail) > 1e-6) {
                for (auto& o : sim.clips) {
                    if (o.id != c->id && o.track_id == tr_id && o.start >= orig_end - 0.02) {
                        o.start = std::max(0.0, o.start + delta_tail);
                    }
                }
            }
        }
    } else if (st.tool == "set_transition") {
        if (auto* c = sim.find_clip_mut(a.value("clip_id", ""))) {
            const std::string k = a.value("kind", "dissolve");
            if (k == "none") c->transition_in.reset();
            else {
                TransitionKind tk = (k == "wipe") ? TransitionKind::Wipe : (k == "dipToBlack" ? TransitionKind::DipToBlack : TransitionKind::Dissolve);
                c->transition_in = Transition{tk, a.value("duration", 0.5)};
            }
        }
    }
}

void finalize_magic_plan_dag(MagicFastPathPlan& plan, const std::string& raw_effort) {
    plan.effort = normalize_magic_effort(raw_effort);
    plan.dag_tasks.clear();
    if (plan.steps.empty()) return;

    // Infer semantic dependency edges (`after`) between steps so independent edits share a wave
    // while structural / same-clip / producer->consumer steps strictly order across waves.
    std::vector<MagicDagTask> raw_tasks;
    raw_tasks.reserve(plan.steps.size());

    std::string last_global_barrier;
    std::string last_import_id;
    std::string last_transcribe_id;
    std::string last_delete_id;
    std::vector<std::string> pending_add_ids;
    std::vector<std::string> pending_gap_producers;
    std::unordered_map<std::string, std::string> last_clip_writer;
    // Two-phase move_clip staging/placing barrier trackers (prevents Phase 2 Place from colliding with un-staged Phase 1 clips).
    std::unordered_set<std::string> move_stage_clips;
    std::vector<std::string> move_stage_tasks;
    std::vector<std::string> move_place_barrier;
    std::unordered_set<std::string> move_place_clips;

    auto reset_move_batch = [&]() {
        move_stage_clips.clear();
        move_stage_tasks.clear();
        move_place_barrier.clear();
        move_place_clips.clear();
    };

    auto extract_step_clips = [](const nlohmann::json& args) -> std::vector<std::string> {
        std::vector<std::string> ids;
        if (!args.is_object()) return ids;
        if (args.contains("clip_id") && args["clip_id"].is_string()) {
            const std::string cid = args["clip_id"].get<std::string>();
            if (!cid.empty() && cid != "*") ids.push_back(cid);
        }
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) {
                if (x.is_string()) {
                    const std::string cid = x.get<std::string>();
                    if (!cid.empty() && cid != "*") ids.push_back(cid);
                }
            }
        }
        return ids;
    };

    auto push_dep = [](std::vector<std::string>& after, const std::string& dep) {
        if (dep.empty()) return;
        if (std::find(after.begin(), after.end(), dep) == after.end()) after.push_back(dep);
    };

    for (size_t i = 0; i < plan.steps.size(); ++i) {
        const auto& st = plan.steps[i];
        MagicDagTask task;
        task.id = "t" + std::to_string(i + 1);
        task.tool = st.tool;
        task.args = st.arguments;
        task.label = st.swarm_label.empty() ? st.tool : st.swarm_label;
        task.zone = st.swarm_zone;

        const bool is_ripple_trim = (st.tool == "trim_clip" && st.arguments.is_object() && st.arguments.value("ripple", false));

        if (!last_global_barrier.empty()) {
            push_dep(task.after, last_global_barrier);
        }
        if (st.tool == "add_clip" && !last_import_id.empty()) {
            push_dep(task.after, last_import_id);
        }
        if (st.tool == "add_clip" && !last_delete_id.empty()) {
            push_dep(task.after, last_delete_id);
        }
        if (st.tool == "set_transition" && !pending_add_ids.empty()) {
            for (const auto& aid : pending_add_ids) push_dep(task.after, aid);
        }
        if (st.tool == "set_captions" && !last_transcribe_id.empty()) {
            push_dep(task.after, last_transcribe_id);
        }
        if (st.tool == "close_gaps" || st.tool == "project_health_check" || st.tool == "export" || is_ripple_trim) {
            for (const auto& p : pending_gap_producers) push_dep(task.after, p);
        }

        const auto cids = extract_step_clips(st.arguments);
        for (const auto& cid : cids) {
            auto it = last_clip_writer.find(cid);
            if (it != last_clip_writer.end()) push_dep(task.after, it->second);
        }

        // Enforce full Phase-1 -> Phase-2 barrier across two-phase `move_clip` reorder sequences.
        if (st.tool == "move_clip" && !cids.empty()) {
            const std::string& mcid = cids.front();
            if (!move_place_barrier.empty()) {
                if (move_stage_clips.count(mcid) > 0 && move_place_clips.count(mcid) == 0) {
                    // Continuing Phase 2 Place: wait for EVERY Phase 1 Stage task.
                    for (const auto& dep : move_place_barrier) push_dep(task.after, dep);
                    move_place_clips.insert(mcid);
                } else {
                    // New move batch after a finished Phase 2: fence behind all pending timeline writes first.
                    for (const auto& p : pending_gap_producers) push_dep(task.after, p);
                    reset_move_batch();
                    move_stage_clips.insert(mcid);
                    move_stage_tasks.push_back(task.id);
                }
            } else if (move_stage_clips.count(mcid) > 0) {
                // Transition from Phase 1 Stage -> Phase 2 Place: freeze all Phase 1 Stage IDs as a collective barrier.
                move_place_barrier = move_stage_tasks;
                for (const auto& dep : move_place_barrier) push_dep(task.after, dep);
                move_place_clips.insert(mcid);
            } else {
                // Phase 1 Stage (or standalone move).
                move_stage_clips.insert(mcid);
                move_stage_tasks.push_back(task.id);
            }
        } else {
            reset_move_batch();
        }

        // Update dependency trackers after edges for this node are finalized.
        if (st.tool == "load_demo_media" || st.tool == "auto_edit" || st.tool == "history" ||
            st.tool == "remove_silences" || st.tool == "close_gaps" || is_ripple_trim) {
            last_global_barrier = task.id;
            pending_gap_producers.clear();
            pending_add_ids.clear();
            last_delete_id.clear();
            reset_move_batch();
        } else if (st.tool == "import_media") {
            last_import_id = task.id;
        } else if (st.tool == "transcribe_media") {
            last_transcribe_id = task.id;
        } else if (st.tool == "delete_clips" || st.tool == "trim_clip" || st.tool == "move_clip" ||
                   st.tool == "split_clip" || st.tool == "add_clip") {
            pending_gap_producers.push_back(task.id);
            if (st.tool == "delete_clips") last_delete_id = task.id;
            if (st.tool == "add_clip") pending_add_ids.push_back(task.id);
        }
        for (const auto& cid : cids) {
            last_clip_writer[cid] = task.id;
        }
        raw_tasks.push_back(std::move(task));
    }

    std::vector<MagicDagTask> sorted;
    if (toposort_magic_dag(raw_tasks, sorted)) {
        plan.dag_tasks = std::move(sorted);
        // Reorder `plan.steps` strictly in topological order so steps & DAG waves stay 100% consistent.
        std::vector<MagicPlanStep> reordered_steps;
        reordered_steps.reserve(plan.dag_tasks.size());
        for (const auto& dt : plan.dag_tasks) {
            reordered_steps.push_back({dt.tool, dt.args, dt.zone, dt.label});
        }
        plan.steps = std::move(reordered_steps);
    } else {
        // Fallback linear chain if a cycle ever occurs.
        for (size_t i = 0; i < raw_tasks.size(); ++i) {
            raw_tasks[i].after.clear();
            if (i > 0) raw_tasks[i].after.push_back(raw_tasks[i - 1].id);
            raw_tasks[i].wave = static_cast<int>(i + 1);
        }
        plan.dag_tasks = std::move(raw_tasks);
    }
}

} // namespace

bool toposort_magic_dag(
    const std::vector<MagicDagTask>& tasks,
    std::vector<MagicDagTask>& out_sorted
) {
    out_sorted.clear();
    if (tasks.empty()) return true;

    std::unordered_map<std::string, size_t> id_to_idx;
    id_to_idx.reserve(tasks.size());
    for (size_t i = 0; i < tasks.size(); ++i) {
        if (tasks[i].id.empty() || !id_to_idx.emplace(tasks[i].id, i).second) {
            return false; // Duplicate or empty task ID
        }
    }

    std::vector<std::vector<size_t>> adj(tasks.size());
    std::vector<int> indeg(tasks.size(), 0);
    for (size_t i = 0; i < tasks.size(); ++i) {
        std::unordered_set<size_t> seen_pred;
        for (const auto& dep_id : tasks[i].after) {
            auto it = id_to_idx.find(dep_id);
            if (it == id_to_idx.end()) return false; // Unknown dependency
            const size_t u = it->second;
            if (u == i) return false; // Self-cycle
            if (seen_pred.insert(u).second) {
                adj[u].push_back(i);
                ++indeg[i];
            }
        }
    }

    // Min-heap by original index ensures deterministic topological order and exact wave depths.
    std::priority_queue<size_t, std::vector<size_t>, std::greater<size_t>> ready;
    std::vector<int> wave(tasks.size(), 1);
    for (size_t i = 0; i < tasks.size(); ++i) {
        if (indeg[i] == 0) ready.push(i);
    }

    std::vector<size_t> order;
    order.reserve(tasks.size());
    while (!ready.empty()) {
        const size_t u = ready.top();
        ready.pop();
        order.push_back(u);
        for (size_t v : adj[u]) {
            wave[v] = std::max(wave[v], wave[u] + 1);
            if (--indeg[v] == 0) ready.push(v);
        }
    }

    if (order.size() != tasks.size()) {
        return false; // Cycle detected
    }

    // Sort output primarily by wave, secondarily by original task index so wave execution order is crystal clear.
    std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
        if (wave[a] != wave[b]) return wave[a] < wave[b];
        return a < b;
    });

    out_sorted.reserve(order.size());
    for (size_t idx : order) {
        MagicDagTask t = tasks[idx];
        t.wave = wave[idx];
        out_sorted.push_back(std::move(t));
    }
    return true;
}

nlohmann::json magic_dag_to_json(const std::vector<MagicDagTask>& tasks) {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& t : tasks) {
        arr.push_back({
            {"id", t.id},
            {"after", t.after},
            {"wave", t.wave},
            {"tool", t.tool},
            {"args", t.args},
            {"label", t.label}
        });
    }
    return {{"tasks", arr}};
}

MagicFastPathPlan plan_magic_fast_path(
    const Project& project,
    const std::string& prompt,
    const MagicContext& ctx
) {
    // Check whole-prompt multi-slot LocalRecipe first so "and" inside a single recipe stays intact.
    {
        const std::string low = to_lower_ascii(prompt);
        const ResolvedContext rc = resolve_mentions(project, prompt, ctx);
        if (auto recipe_plan = try_plan_local_recipe(project, prompt, low, rc, ctx)) {
            finalize_magic_plan_dag(*recipe_plan, ctx.effort);
            return *recipe_plan;
        }
    }

    const auto clauses = split_combined_clauses(prompt);
    if (clauses.size() >= 2) {
        MagicFastPathPlan combined;
        combined.route = "local_combined";
        // Maintain a live in-memory simulated Project copy across clauses so later clauses see earlier mutations.
        Project sim_proj = project;
        int matched_clauses = 0;
        std::set<std::string> distinct_routes;
        std::vector<std::string> summaries;
        std::set<std::string> seen_step_keys;
        bool has_demo_load = false;

        for (const auto& clause : clauses) {
            MagicFastPathPlan sub = plan_magic_single_intent(sim_proj, clause, ctx, sim_proj.duration());
            if (!sub.matched || sub.steps.empty()) continue;

            bool added_any = false;
            for (const auto& st : sub.steps) {
                if (st.tool == "load_demo_media") {
                    if (has_demo_load) continue;
                    has_demo_load = true;
                }
                const std::string key = st.tool + ":" + st.arguments.dump();
                if (!seen_step_keys.insert(key).second) continue;

                apply_step_to_sim_project(sim_proj, st);
                combined.steps.push_back(st);
                added_any = true;
            }
            if (added_any) {
                ++matched_clauses;
                distinct_routes.insert(sub.route);
                if (sub.mutates_project) combined.mutates_project = true;
                if (!sub.summary.empty()) summaries.push_back(sub.summary);
            }
        }

        const bool all_same_improver = (distinct_routes.size() == 1 && *distinct_routes.begin() == "local_improver");
        if (matched_clauses >= 2 && combined.steps.size() >= 2 && !all_same_improver) {
            combined.matched = true;
            combined.resolved_mentions = resolve_mentions(project, prompt, ctx).summary;
            std::ostringstream oss;
            oss << "Combined " << matched_clauses << " edits: ";
            for (size_t i = 0; i < summaries.size(); ++i) {
                if (i > 0) oss << "; ";
                oss << summaries[i];
            }
            combined.summary = oss.str();
            finalize_magic_plan_dag(combined, ctx.effort);
            return combined;
        }
    }

    MagicFastPathPlan single = plan_magic_single_intent(project, prompt, ctx, -1.0);
    finalize_magic_plan_dag(single, ctx.effort);
    return single;
}

namespace {

double round3_fp(double v) {
    return std::round(v * 1000.0) / 1000.0;
}

std::string clip_kind_str(ClipKind k) {
    switch (k) {
        case ClipKind::Video: return "video";
        case ClipKind::Audio: return "audio";
        case ClipKind::Image: return "image";
        case ClipKind::Solid: return "solid";
        case ClipKind::Text:  return "text";
    }
    return "video";
}

std::string transition_kind_str(TransitionKind k) {
    switch (k) {
        case TransitionKind::Dissolve:   return "dissolve";
        case TransitionKind::DipToBlack: return "dipToBlack";
        case TransitionKind::Wipe:       return "wipe";
    }
    return "dissolve";
}

std::string hsb_to_hex(double h_deg, double s, double v) {
    h_deg = std::fmod(h_deg, 360.0);
    if (h_deg < 0.0) h_deg += 360.0;
    const double c = v * s;
    const double x = c * (1.0 - std::abs(std::fmod(h_deg / 60.0, 2.0) - 1.0));
    const double m = v - c;
    double r = 0.0, g = 0.0, b = 0.0;
    if (h_deg < 60.0)       { r = c; g = x; b = 0.0; }
    else if (h_deg < 120.0) { r = x; g = c; b = 0.0; }
    else if (h_deg < 180.0) { r = 0.0; g = c; b = x; }
    else if (h_deg < 240.0) { r = 0.0; g = x; b = c; }
    else if (h_deg < 300.0) { r = x; g = 0.0; b = c; }
    else                    { r = c; g = 0.0; b = x; }
    auto to_u8 = [](double f) {
        return static_cast<int>(std::clamp(std::lround(f * 255.0), 0L, 255L));
    };
    std::ostringstream oss;
    oss << '#' << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << to_u8(r + m)
        << std::setw(2) << to_u8(g + m)
        << std::setw(2) << to_u8(b + m);
    return oss.str();
}

nlohmann::json grade_delta_json(const ColorGrade* before_g, const ColorGrade* after_g, const nlohmann::json& args) {
    nlohmann::json d = nlohmann::json::object();
    if (after_g) {
        const std::string b_look = before_g ? before_g->look.value_or("") : "";
        const std::string a_look = after_g->look.value_or("");
        if (!a_look.empty() && a_look != b_look) d["look"] = a_look;
        const double b_exp = before_g ? before_g->exposure : 0.0;
        const double b_con = before_g ? before_g->contrast : 0.0;
        const double b_sat = before_g ? before_g->saturation : 0.0;
        if (std::abs(after_g->exposure - b_exp) > 1e-4) d["exposure"] = round3_fp(after_g->exposure);
        if (std::abs(after_g->contrast - b_con) > 1e-4) d["contrast"] = round3_fp(after_g->contrast);
        if (std::abs(after_g->saturation - b_sat) > 1e-4) d["saturation"] = round3_fp(after_g->saturation);
    }
    if (args.is_object()) {
        if (!d.contains("look") && args.contains("look") && args["look"].is_string() && !args["look"].get<std::string>().empty()) {
            d["look"] = args["look"].get<std::string>();
        }
        if (!d.contains("exposure") && args.contains("exposure") && args["exposure"].is_number()) {
            d["exposure"] = round3_fp(args["exposure"].get<double>());
        }
        if (!d.contains("contrast") && args.contains("contrast") && args["contrast"].is_number()) {
            d["contrast"] = round3_fp(args["contrast"].get<double>());
        }
        if (!d.contains("saturation") && args.contains("saturation") && args["saturation"].is_number()) {
            d["saturation"] = round3_fp(args["saturation"].get<double>());
        }
    }
    return d;
}

std::string resolve_asset_display_name(const Project* p, const std::string& aid) {
    if (!p || aid.empty()) return "";
    if (const auto* a = p->find_asset(aid)) return a->name;
    return "";
}

} // namespace

std::string agent_color_hex(const std::string& agent_name) {
    const std::string low = to_lower_ascii(agent_name);
    if (low.find("claude") != std::string::npos) return "#D97757";
    if (low.find("codex") != std::string::npos || low.find("chatgpt") != std::string::npos || low.find("openai") != std::string::npos) {
        return "#10A37F";
    }
    if (low.find("antigravity") != std::string::npos) return "#4EA1FF";
    if (low.find("magic") != std::string::npos || low.find("auto edit") != std::string::npos || low == "local") {
        return "#F59E0B";
    }
    // 64-bit FNV-1a hash -> golden-angle hue with HSB (s=0.68, v=0.96)
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : low) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ULL;
    }
    const double hue = std::fmod(static_cast<double>(h % 360000ULL) * 0.61803398875, 360.0);
    return hsb_to_hex(hue, 0.68, 0.96);
}

nlohmann::json describe_swarm_event_for_tool(
    const std::string& client_name,
    const std::string& tool_name,
    const nlohmann::json& args,
    const Project* before,
    const Project* after
) {
    const std::string agent = client_name.empty() ? "Agent" : client_name;
    const std::string color = agent_color_hex(agent);
    std::string zone = "timeline";
    std::string icon = "edit";
    std::string label = tool_name;

    if (tool_name == "import_media" || tool_name == "load_demo_media" || tool_name == "remove_media" ||
        tool_name == "list_media" || tool_name == "search_media" || tool_name == "download_media" ||
        tool_name == "look_at_media" || tool_name == "note_media" || tool_name == "analyze_media" ||
        tool_name == "organize_media" || tool_name == "relink_media" || tool_name == "case_library") {
        zone = "media";
        icon = "media";
    } else if (tool_name == "set_grade" || tool_name == "set_effects" || tool_name == "set_transform" ||
               tool_name == "set_audio" || tool_name == "set_speed" || tool_name == "set_speed_ramp" ||
               tool_name == "get_histogram" || tool_name == "get_scopes" || tool_name == "copy_attributes" ||
               tool_name == "set_title_style" || tool_name == "set_solid_color") {
        zone = "inspector";
        icon = "grade";
    } else if (tool_name == "get_frame" || tool_name == "playback" || tool_name == "measure_loudness" ||
               tool_name == "set_captions" || tool_name == "import_export_captions" || tool_name == "add_title" ||
               tool_name == "transcribe_media") {
        zone = "preview";
        icon = "preview";
    } else if (tool_name == "export" || tool_name == "export_status" || tool_name == "save_project" ||
               tool_name == "open_project" || tool_name == "new_project" || tool_name == "auto_edit" ||
               tool_name == "set_ui_state" || tool_name == "get_workspace_state" || tool_name == "project_health_check") {
        zone = "topbar";
        icon = "topbar";
    }

    if (tool_name == "set_grade" && args.is_object() && args.contains("look") && args["look"].is_string()) {
        label = "Grade: " + args["look"].get<std::string>();
    } else if (tool_name == "add_title" && args.is_object() && args.contains("text") && args["text"].is_string()) {
        label = "Title: " + utf8_truncate(args["text"].get<std::string>(), 24);
    } else if (tool_name == "set_transition" && args.is_object() && args.contains("kind") && args["kind"].is_string()) {
        label = "Transition: " + args["kind"].get<std::string>();
    } else if (tool_name == "set_speed" && args.is_object() && args.contains("speed") && args["speed"].is_number()) {
        label = "Speed " + fmt_num(args["speed"].get<double>()) + "x";
    } else if (tool_name == "split_clip") {
        label = "Blade Split";
    } else if (tool_name == "add_clip") {
        label = "Place";
    } else if (tool_name == "trim_clip") {
        label = "Trim";
    } else if (tool_name == "move_clip") {
        label = "Move";
    } else if (tool_name == "delete_clips" || tool_name == "remove_clip") {
        label = "Remove";
    } else if (tool_name == "auto_edit") {
        label = "Auto Edit";
    } else if (tool_name == "batch_edit" && args.is_object() && args.contains("steps") && args["steps"].is_array()) {
        label = "Batch Edit (" + std::to_string(args["steps"].size()) + " steps)";
    } else if (tool_name == "load_demo_media") {
        label = "Load Demo Media";
    } else if (tool_name == "close_gaps") {
        label = "Close Gaps";
    } else if (tool_name == "remove_silences") {
        label = "Cut Silences";
    } else if (tool_name == "get_scopes") {
        label = "Video Scopes";
    } else if (tool_name == "import_export_captions") {
        label = "Captions SRT/VTT";
    } else if (tool_name == "copy_attributes") {
        label = "Copy Attributes";
    } else if (tool_name == "project_health_check") {
        label = "Health Check";
    } else if (tool_name == "relink_media") {
        label = "Relink Media";
    } else if (tool_name == "case_library") {
        label = "Case Library";
    } else if (tool_name == "transcribe_media") {
        label = "Auto Captions";
    } else if (tool_name == "set_ui_state" && args.is_object() && args.contains("language") && args["language"].is_string()) {
        label = "Lang: " + args["language"].get<std::string>();
    } else if (tool_name == "set_ui_state" && args.is_object() && args.contains("theme") && args["theme"].is_string()) {
        label = "Theme: " + args["theme"].get<std::string>();
    }

    // Diff before / after snapshots to resolve exact clip/asset IDs and geometry
    std::vector<const Clip*> added_clips;
    std::vector<const Clip*> removed_clips;
    std::vector<std::pair<const Clip*, const Clip*>> modified_clips;
    if (before && after) {
        std::unordered_map<std::string, const Clip*> bmap;
        std::unordered_map<std::string, const Clip*> amap;
        for (const auto& c : before->clips) bmap[c.id] = &c;
        for (const auto& c : after->clips) amap[c.id] = &c;
        for (const auto& c : after->clips) {
            auto it = bmap.find(c.id);
            if (it == bmap.end()) added_clips.push_back(&c);
            else if (!(*it->second == c)) modified_clips.push_back({it->second, &c});
        }
        for (const auto& c : before->clips) {
            if (!amap.count(c.id)) removed_clips.push_back(&c);
        }
    }

    std::vector<std::string> target_clip_ids;
    auto push_clip_id = [&](const std::string& cid) {
        if (!cid.empty() && std::find(target_clip_ids.begin(), target_clip_ids.end(), cid) == target_clip_ids.end()) {
            target_clip_ids.push_back(cid);
        }
    };
    for (const auto* c : added_clips) push_clip_id(c->id);
    for (const auto& pr : modified_clips) push_clip_id(pr.second->id);
    for (const auto* c : removed_clips) push_clip_id(c->id);
    if (target_clip_ids.empty() && args.is_object()) {
        if (args.contains("clip_id") && args["clip_id"].is_string()) push_clip_id(args["clip_id"].get<std::string>());
        if (args.contains("clip_ids") && args["clip_ids"].is_array()) {
            for (const auto& x : args["clip_ids"]) if (x.is_string()) push_clip_id(x.get<std::string>());
        }
        if (args.contains("target_clip_ids") && args["target_clip_ids"].is_array()) {
            for (const auto& x : args["target_clip_ids"]) if (x.is_string()) push_clip_id(x.get<std::string>());
        }
    }

    std::string target_asset_id;
    if (args.is_object() && args.contains("asset_id") && args["asset_id"].is_string()) {
        target_asset_id = args["asset_id"].get<std::string>();
    }
    if (target_asset_id.empty()) {
        for (const auto* c : added_clips) {
            if (c->asset_id.has_value() && !c->asset_id->empty()) { target_asset_id = *c->asset_id; break; }
        }
    }
    if (target_asset_id.empty()) {
        for (const auto& pr : modified_clips) {
            if (pr.second->asset_id.has_value() && !pr.second->asset_id->empty()) { target_asset_id = *pr.second->asset_id; break; }
        }
    }

    // Pick primary anchor clip for timing/track metadata
    const Clip* primary_after = !added_clips.empty() ? added_clips.front()
        : (!modified_clips.empty() ? modified_clips.front().second : nullptr);
    const Clip* primary_before = !modified_clips.empty() ? modified_clips.front().first
        : (!removed_clips.empty() ? removed_clips.front() : nullptr);
    if (!primary_after && after && !target_clip_ids.empty()) {
        primary_after = after->find_clip(target_clip_ids.front());
    }
    if (!primary_before && before && !target_clip_ids.empty()) {
        primary_before = before->find_clip(target_clip_ids.front());
    }

    std::string target_track;
    if (primary_after && after) target_track = after->track_name(primary_after->track_id);
    else if (primary_before && before) target_track = before->track_name(primary_before->track_id);
    else if (args.is_object() && args.contains("track") && args["track"].is_string()) target_track = args["track"].get<std::string>();

    // Determine actionKind & rich action parameters
    std::string action_kind = "other";
    std::optional<double> from_time;
    std::optional<double> to_time;
    std::optional<double> dur_val;
    std::string transition_kind;
    nlohmann::json grade_delta = nlohmann::json::object();
    std::string typed_text;
    std::optional<double> gain_db;
    std::optional<double> fade_sec;

    if (tool_name == "add_clip" || tool_name == "add_solid" || tool_name == "duplicate_clip") {
        action_kind = "place";
        if (primary_after) { to_time = primary_after->start; dur_val = primary_after->duration; }
        else if (args.is_object()) {
            if (args.contains("start") && args["start"].is_number()) to_time = args["start"].get<double>();
            if (args.contains("duration") && args["duration"].is_number()) dur_val = args["duration"].get<double>();
        }
    } else if (tool_name == "add_title" || tool_name == "set_title_style") {
        action_kind = "type";
        if (args.is_object() && args.contains("text") && args["text"].is_string()) typed_text = args["text"].get<std::string>();
        else if (primary_after && primary_after->kind == ClipKind::Text) typed_text = primary_after->text.text;
        if (primary_after) { to_time = primary_after->start; dur_val = primary_after->duration; }
    } else if (tool_name == "trim_clip") {
        bool is_head = false;
        if (primary_before && primary_after) {
            if (std::abs(primary_after->start - primary_before->start) > 1e-4) {
                is_head = true;
                from_time = primary_before->start;
                to_time = primary_after->start;
            } else {
                from_time = primary_before->end();
                to_time = primary_after->end();
            }
            dur_val = primary_after->duration;
        } else if (args.is_object()) {
            is_head = args.contains("start") && args["start"].is_number() && !args.contains("end");
            if (is_head) to_time = args["start"].get<double>();
            else if (args.contains("end") && args["end"].is_number()) to_time = args["end"].get<double>();
        }
        action_kind = is_head ? "trim_head" : "trim_tail";
    } else if (tool_name == "move_clip" || tool_name == "close_gaps") {
        action_kind = "move";
        if (primary_before && primary_after) {
            from_time = primary_before->start;
            to_time = primary_after->start;
            dur_val = primary_after->duration;
        } else if (args.is_object() && args.contains("start") && args["start"].is_number()) {
            to_time = args["start"].get<double>();
        }
    } else if (tool_name == "split_clip" || tool_name == "remove_silences" || tool_name == "freeze_frame") {
        action_kind = "blade";
        if (args.is_object() && args.contains("at") && args["at"].is_number()) {
            to_time = args["at"].get<double>();
        } else if (!added_clips.empty()) {
            to_time = added_clips.front()->start;
            dur_val = added_clips.front()->duration;
        } else if (primary_after) {
            to_time = primary_after->end();
        }
    } else if (tool_name == "delete_clips" || tool_name == "remove_clip") {
        action_kind = "remove";
        if (primary_before) {
            from_time = primary_before->start;
            to_time = primary_before->end();
            dur_val = primary_before->duration;
        }
    } else if (tool_name == "set_grade") {
        const ColorGrade* bg = (primary_before && primary_before->grade.has_value()) ? &(*primary_before->grade) : nullptr;
        const ColorGrade* ag = (primary_after && primary_after->grade.has_value()) ? &(*primary_after->grade) : nullptr;
        grade_delta = grade_delta_json(bg, ag, args);
        const bool only_look = grade_delta.contains("look") &&
                               !grade_delta.contains("exposure") &&
                               !grade_delta.contains("contrast") &&
                               !grade_delta.contains("saturation");
        action_kind = only_look ? "look" : "grade";
        if (primary_after) { to_time = primary_after->start; dur_val = primary_after->duration; }
    } else if (tool_name == "set_transition") {
        action_kind = "transition";
        if (args.is_object() && args.contains("kind") && args["kind"].is_string()) {
            transition_kind = args["kind"].get<std::string>();
        } else if (primary_after && primary_after->transition_in.has_value()) {
            transition_kind = transition_kind_str(primary_after->transition_in->kind);
        } else {
            transition_kind = "none";
        }
        if (primary_after) {
            to_time = primary_after->start;
            dur_val = primary_after->transition_in.has_value() ? primary_after->transition_in->duration : 0.5;
        }
    } else if (tool_name == "set_audio") {
        const bool has_fi = (args.is_object() && args.contains("fade_in") && args["fade_in"].is_number()) ||
            (primary_before && primary_after && std::abs(primary_after->fade_in - primary_before->fade_in) > 1e-4);
        const bool has_fo = (args.is_object() && args.contains("fade_out") && args["fade_out"].is_number()) ||
            (primary_before && primary_after && std::abs(primary_after->fade_out - primary_before->fade_out) > 1e-4);
        const bool has_g = (args.is_object() && args.contains("gain_db") && args["gain_db"].is_number()) ||
            (primary_before && primary_after && std::abs(primary_after->gain_db - primary_before->gain_db) > 1e-3);
        if (has_fi && !has_g) {
            action_kind = "fade_in";
            fade_sec = primary_after ? primary_after->fade_in : args.value("fade_in", 0.0);
        } else if (has_fo && !has_g) {
            action_kind = "fade_out";
            fade_sec = primary_after ? primary_after->fade_out : args.value("fade_out", 0.0);
        } else {
            action_kind = "gain";
            gain_db = primary_after ? primary_after->gain_db : args.value("gain_db", 0.0);
        }
        if (primary_after) { to_time = primary_after->start; dur_val = primary_after->duration; }
    } else if (tool_name == "analyze_media" || tool_name == "look_at_media" || tool_name == "list_media" ||
               tool_name == "search_media" || tool_name == "get_transcript" || tool_name == "transcribe_media" ||
               tool_name == "note_media" || tool_name == "import_media" || tool_name == "load_demo_media") {
        action_kind = "analyze";
    } else if (tool_name == "get_frame" || tool_name == "get_scopes" || tool_name == "get_histogram" ||
               tool_name == "measure_loudness" || tool_name == "project_health_check" || tool_name == "get_project" ||
               tool_name == "get_workspace_state") {
        action_kind = "inspect";
        if (args.is_object() && args.contains("time") && args["time"].is_number()) to_time = args["time"].get<double>();
    } else if (tool_name == "set_sequence" || tool_name == "auto_edit" || tool_name == "add_track" ||
               tool_name == "delete_track" || tool_name == "set_track") {
        action_kind = "sequence";
    }

    // Natural-language activity text matching Editroom MCPServer.describe (<= 40 chars)
    std::string asset_name = resolve_asset_display_name(after ? after : before, target_asset_id);
    std::string clip_label = (primary_after && after) ? after->clip_name(*primary_after)
        : ((primary_before && before) ? before->clip_name(*primary_before) : "");
    std::string activity;
    if (tool_name == "list_media" || tool_name == "search_media") activity = "Looking through library";
    else if (tool_name == "look_at_media") activity = asset_name.empty() ? "Looking at media" : ("Looking at " + asset_name);
    else if (tool_name == "analyze_media") activity = asset_name.empty() ? "Analyzing media" : ("Analyzing " + asset_name);
    else if (tool_name == "transcribe_media" || tool_name == "get_transcript") activity = asset_name.empty() ? "Transcribing audio" : ("Transcribing " + asset_name);
    else if (tool_name == "get_frame") activity = to_time ? ("Checking frame at " + fmt_num(*to_time) + "s") : "Checking preview frame";
    else if (tool_name == "add_clip") activity = clip_label.empty() ? "Placing clip" : ("Placing " + clip_label);
    else if (tool_name == "add_title") activity = typed_text.empty() ? "Adding title" : ("Typing \"" + utf8_truncate(typed_text, 18) + "\"");
    else if (tool_name == "add_solid") activity = "Placing color clip";
    else if (tool_name == "split_clip") activity = to_time ? ("Cutting at " + fmt_num(*to_time) + "s") : "Splitting clip";
    else if (tool_name == "trim_clip") activity = clip_label.empty() ? "Trimming clip" : ("Trimming " + clip_label);
    else if (tool_name == "move_clip") activity = clip_label.empty() ? "Moving clip" : ("Moving " + clip_label);
    else if (tool_name == "delete_clips" || tool_name == "remove_clip") activity = clip_label.empty() ? "Removing clip" : ("Removing " + clip_label);
    else if (tool_name == "set_grade") {
        if (grade_delta.contains("look")) activity = "Applying " + grade_delta["look"].get<std::string>();
        else if (target_clip_ids.size() > 1) activity = "Grading " + std::to_string(target_clip_ids.size()) + " clips";
        else activity = "Grading color";
    } else if (tool_name == "set_transition") activity = transition_kind.empty() ? "Updating transition" : ("Adding " + transition_kind);
    else if (tool_name == "set_audio") activity = action_kind == "fade_in" ? "Setting fade in" : (action_kind == "fade_out" ? "Setting fade out" : "Adjusting audio level");
    else if (tool_name == "remove_silences") activity = "Cutting silences";
    else if (tool_name == "project_health_check") activity = "Auditing project health";
    else if (tool_name == "auto_edit") activity = "Building beat-synced cut";
    else if (tool_name == "get_scopes" || tool_name == "get_histogram") activity = "Reading video scopes";
    else activity = label;
    activity = utf8_truncate(activity, 40);

    nlohmann::json ev = {
        {"agent", agent},
        {"color", color},
        {"tool", tool_name},
        {"zone", zone},
        {"icon", icon},
        {"label", label},
        {"activityText", activity},
        {"phase", "acting"},
        {"actionKind", action_kind}
    };
    if (!target_clip_ids.empty()) ev["targetClipIds"] = target_clip_ids;
    if (!target_asset_id.empty()) ev["targetAssetId"] = target_asset_id;
    if (!target_track.empty()) ev["targetTrack"] = target_track;
    if (from_time.has_value()) ev["fromTime"] = round3_fp(*from_time);
    if (to_time.has_value()) ev["toTime"] = round3_fp(*to_time);
    if (dur_val.has_value()) ev["duration"] = round3_fp(*dur_val);
    if (!transition_kind.empty()) ev["transitionKind"] = transition_kind;
    if (!grade_delta.empty()) ev["gradeDelta"] = grade_delta;
    if (!typed_text.empty()) ev["typedText"] = typed_text;
    if (gain_db.has_value()) ev["gainDb"] = round3_fp(*gain_db);
    if (fade_sec.has_value()) ev["fadeSec"] = round3_fp(*fade_sec);
    return ev;
}

nlohmann::json describe_swarm_event_for_tool(
    const std::string& client_name,
    const std::string& tool_name,
    const nlohmann::json& args
) {
    return describe_swarm_event_for_tool(client_name, tool_name, args, nullptr, nullptr);
}

nlohmann::json build_magic_show_diff(
    const Project& base,
    const Project& cur
) {
    std::unordered_map<std::string, const Clip*> base_map;
    std::unordered_map<std::string, const Clip*> cur_map;
    for (const auto& c : base.clips) base_map[c.id] = &c;
    for (const auto& c : cur.clips) cur_map[c.id] = &c;

    nlohmann::json ghost_clips = nlohmann::json::array();
    nlohmann::json remove_ops = nlohmann::json::array();
    nlohmann::json place_ops = nlohmann::json::array();
    nlohmann::json edit_ops = nlohmann::json::array();
    nlohmann::json grade_ops = nlohmann::json::array();
    nlohmann::json trans_ops = nlohmann::json::array();
    nlohmann::json audio_ops = nlohmann::json::array();

    // 1. Removed clips
    for (const auto& b : base.clips) {
        if (!cur_map.count(b.id)) {
            remove_ops.push_back({
                {"kind", "remove"},
                {"clipId", b.id},
                {"trackID", b.track_id},
                {"trackName", base.track_name(b.track_id)},
                {"clipKind", clip_kind_str(b.kind)},
                {"name", base.clip_name(b)},
                {"fromTime", round3_fp(b.start)},
                {"toTime", round3_fp(b.end())},
                {"start", round3_fp(b.start)},
                {"duration", round3_fp(b.duration)},
                {"label", "Remove"}
            });
        }
    }

    // 2. Added & modified clips
    std::vector<const Clip*> sorted_cur;
    sorted_cur.reserve(cur.clips.size());
    for (const auto& c : cur.clips) sorted_cur.push_back(&c);
    std::sort(sorted_cur.begin(), sorted_cur.end(), [](const Clip* a, const Clip* b) {
        if (std::abs(a->start - b->start) > 1e-4) return a->start < b->start;
        return a->id < b->id;
    });

    for (const auto* cp : sorted_cur) {
        const Clip& c = *cp;
        const std::string tname = cur.track_name(c.track_id);
        const std::string cname = cur.clip_name(c);
        const std::string ckind = clip_kind_str(c.kind);
        auto bit = base_map.find(c.id);

        if (bit == base_map.end()) {
            nlohmann::json ghost = {
                {"id", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"kind", ckind},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"name", cname}
            };
            if (c.link_id.has_value() && !c.link_id->empty()) ghost["linkID"] = *c.link_id;
            if (c.asset_id.has_value() && !c.asset_id->empty()) ghost["assetID"] = *c.asset_id;
            ghost_clips.push_back(std::move(ghost));

            if (c.kind == ClipKind::Text) {
                place_ops.push_back({
                    {"kind", "type"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"clipKind", ckind},
                    {"name", cname},
                    {"start", round3_fp(c.start)},
                    {"toTime", round3_fp(c.start)},
                    {"duration", round3_fp(c.duration)},
                    {"typedText", c.text.text},
                    {"label", utf8_truncate(c.text.text, 20)}
                });
            } else {
                nlohmann::json pop = {
                    {"kind", "place"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"clipKind", ckind},
                    {"name", cname},
                    {"start", round3_fp(c.start)},
                    {"toTime", round3_fp(c.start)},
                    {"duration", round3_fp(c.duration)},
                    {"sourceStart", round3_fp(c.source_start)},
                    {"label", "Place"}
                };
                if (c.asset_id.has_value() && !c.asset_id->empty()) pop["assetId"] = *c.asset_id;
                if (c.link_id.has_value() && !c.link_id->empty()) pop["linkID"] = *c.link_id;
                place_ops.push_back(std::move(pop));
            }

            if (c.grade.has_value() && !c.grade->is_neutral()) {
                const auto gd = grade_delta_json(nullptr, &(*c.grade), nlohmann::json::object());
                if (!gd.empty()) {
                    const bool only_look = gd.contains("look") && !gd.contains("exposure") && !gd.contains("contrast") && !gd.contains("saturation");
                    grade_ops.push_back({
                        {"kind", only_look ? "look" : "grade"},
                        {"clipId", c.id},
                        {"trackID", c.track_id},
                        {"trackName", tname},
                        {"start", round3_fp(c.start)},
                        {"duration", round3_fp(c.duration)},
                        {"gradeDelta", gd},
                        {"label", gd.contains("look") ? gd["look"].get<std::string>() : "Grade"}
                    });
                }
            }
            if (c.transition_in.has_value()) {
                const std::string tk = transition_kind_str(c.transition_in->kind);
                trans_ops.push_back({
                    {"kind", "transition"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"start", round3_fp(c.start)},
                    {"toTime", round3_fp(c.start)},
                    {"duration", round3_fp(c.transition_in->duration)},
                    {"transitionKind", tk},
                    {"label", tk}
                });
            }
            continue;
        }

        const Clip& b = *bit->second;
        if (b == c) continue;

        const bool geom_changed = std::abs(b.start - c.start) > 1e-4 ||
                                  std::abs(b.duration - c.duration) > 1e-4 ||
                                  b.track_id != c.track_id;
        if (geom_changed) {
            nlohmann::json ghost = {
                {"id", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"kind", ckind},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"name", cname}
            };
            if (c.link_id.has_value() && !c.link_id->empty()) ghost["linkID"] = *c.link_id;
            if (c.asset_id.has_value() && !c.asset_id->empty()) ghost["assetID"] = *c.asset_id;
            ghost_clips.push_back(std::move(ghost));

            const bool start_changed = std::abs(b.start - c.start) > 1e-4;
            const bool end_changed = std::abs(b.end() - c.end()) > 1e-4;
            const bool dur_changed = std::abs(b.duration - c.duration) > 1e-4;
            if (b.track_id != c.track_id || (start_changed && !dur_changed)) {
                edit_ops.push_back({
                    {"kind", "move"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"name", cname},
                    {"fromTime", round3_fp(b.start)},
                    {"toTime", round3_fp(c.start)},
                    {"start", round3_fp(c.start)},
                    {"duration", round3_fp(c.duration)},
                    {"label", "Move"}
                });
            } else if (start_changed && !end_changed) {
                edit_ops.push_back({
                    {"kind", "trim_head"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"name", cname},
                    {"fromTime", round3_fp(b.start)},
                    {"toTime", round3_fp(c.start)},
                    {"start", round3_fp(c.start)},
                    {"duration", round3_fp(c.duration)},
                    {"label", "Trim"}
                });
            } else if (end_changed) {
                // Detect split pattern: shortened tail immediately followed by a newly added right sibling of the same asset
                bool looks_like_split = false;
                if (c.duration < b.duration - 1e-4 && c.asset_id.has_value()) {
                    for (const auto& nc : cur.clips) {
                        if (!base_map.count(nc.id) && nc.track_id == c.track_id &&
                            nc.asset_id == c.asset_id && std::abs(nc.start - c.end()) < 0.03) {
                            looks_like_split = true;
                            break;
                        }
                    }
                }
                edit_ops.push_back({
                    {"kind", looks_like_split ? "blade" : "trim_tail"},
                    {"clipId", c.id},
                    {"trackID", c.track_id},
                    {"trackName", tname},
                    {"name", cname},
                    {"fromTime", round3_fp(b.end())},
                    {"toTime", round3_fp(c.end())},
                    {"start", round3_fp(c.start)},
                    {"duration", round3_fp(c.duration)},
                    {"label", looks_like_split ? "Cut" : "Trim"}
                });
            }
        }

        if (b.grade != c.grade) {
            const ColorGrade* bg = b.grade.has_value() ? &(*b.grade) : nullptr;
            const ColorGrade* ag = c.grade.has_value() ? &(*c.grade) : nullptr;
            const auto gd = grade_delta_json(bg, ag, nlohmann::json::object());
            const bool only_look = gd.contains("look") && !gd.contains("exposure") && !gd.contains("contrast") && !gd.contains("saturation");
            nlohmann::json gop = {
                {"kind", only_look ? "look" : "grade"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"name", cname},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"label", gd.contains("look") ? gd["look"].get<std::string>() : "Grade"}
            };
            if (!gd.empty()) gop["gradeDelta"] = gd;
            grade_ops.push_back(std::move(gop));
        }

        if (b.transition_in != c.transition_in) {
            const std::string tk = c.transition_in.has_value() ? transition_kind_str(c.transition_in->kind) : "none";
            trans_ops.push_back({
                {"kind", "transition"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"name", cname},
                {"start", round3_fp(c.start)},
                {"toTime", round3_fp(c.start)},
                {"duration", c.transition_in.has_value() ? round3_fp(c.transition_in->duration) : 0.0},
                {"transitionKind", tk},
                {"label", tk}
            });
        }

        if (std::abs(b.fade_in - c.fade_in) > 1e-4) {
            audio_ops.push_back({
                {"kind", "fade_in"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"fadeSec", round3_fp(c.fade_in)},
                {"label", "Fade in"}
            });
        }
        if (std::abs(b.fade_out - c.fade_out) > 1e-4) {
            audio_ops.push_back({
                {"kind", "fade_out"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"fadeSec", round3_fp(c.fade_out)},
                {"label", "Fade out"}
            });
        }
        if (std::abs(b.gain_db - c.gain_db) > 0.05) {
            audio_ops.push_back({
                {"kind", "gain"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"start", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"gainDb", round3_fp(c.gain_db)},
                {"label", fmt_num(c.gain_db) + " dB"}
            });
        }
        if (c.kind == ClipKind::Text && b.text.text != c.text.text) {
            edit_ops.push_back({
                {"kind", "type"},
                {"clipId", c.id},
                {"trackID", c.track_id},
                {"trackName", tname},
                {"start", round3_fp(c.start)},
                {"toTime", round3_fp(c.start)},
                {"duration", round3_fp(c.duration)},
                {"typedText", c.text.text},
                {"label", utf8_truncate(c.text.text, 20)}
            });
        }
    }

    nlohmann::json plan_ops = nlohmann::json::array();
    auto append_all = [&](const nlohmann::json& src) {
        for (const auto& item : src) plan_ops.push_back(item);
    };
    append_all(remove_ops);
    append_all(place_ops);
    append_all(edit_ops);
    append_all(grade_ops);
    append_all(trans_ops);
    append_all(audio_ops);

    return {
        {"planOps", std::move(plan_ops)},
        {"ghostClips", std::move(ghost_clips)}
    };
}

MagicFastPathPlan compile_structured_intent_slots(
    const Project& project,
    const std::string& slots_json,
    const MagicContext& ctx
) {
    MagicFastPathPlan plan;
    nlohmann::json j;
    try {
        j = nlohmann::json::parse(slots_json);
    } catch (...) {
        plan.route = "local_brain_invalid_json";
        return plan;
    }
    if (!j.is_object()) {
        plan.route = "local_brain_invalid_schema";
        return plan;
    }

    const std::string intent = to_lower_ascii(trim_ascii(j.value("intent", "unknown")));
    const std::string effort = normalize_magic_effort(j.value("effort", ctx.effort));
    MagicContext eff_ctx = ctx;
    eff_ctx.effort = effort;

    if (intent.empty() || intent == "unknown") {
        plan.route = "local_brain_unknown";
        plan.effort = effort;
        return plan;
    }

    const auto visuals = sorted_main_visual_clips(project);
    const std::string look_raw = j.contains("look") && j["look"].is_string() ? trim_ascii(j["look"].get<std::string>()) : "";
    const std::string direction = j.contains("direction") && j["direction"].is_string() ? to_lower_ascii(trim_ascii(j["direction"].get<std::string>())) : "";
    const std::string text_slot = j.contains("text") && j["text"].is_string() ? trim_ascii(j["text"].get<std::string>()) : "";
    const std::string criterion = j.contains("criterion") && j["criterion"].is_string() ? to_lower_ascii(trim_ascii(j["criterion"].get<std::string>())) : "";
    double target_duration = 0.0;
    if (j.contains("target_duration") && j["target_duration"].is_number()) {
        target_duration = std::clamp(j["target_duration"].get<double>(), 0.0, 300.0);
    }
    std::optional<std::pair<double, double>> range_opt;
    if (j.contains("range") && j["range"].is_array() && j["range"].size() == 2 &&
        j["range"][0].is_number() && j["range"][1].is_number()) {
        const double rs = std::max(0.0, j["range"][0].get<double>());
        const double re = j["range"][1].get<double>();
        if (re > rs + 1e-3) range_opt = {rs, re};
    }

    // Zero-hallucination resolver: map slot string token -> real project clip IDs only.
    auto resolve_token_to_clips = [&](const std::string& raw_tok) -> std::vector<std::string> {
        std::vector<std::string> out;
        const std::string tok = trim_ascii(raw_tok);
        const std::string low = to_lower_ascii(tok);
        if (low.empty()) return out;
        if (low == "all" || low == "*") {
            for (const Clip* c : visuals) out.push_back(c->id);
            return out;
        }
        if ((low == "@selected" || low == "selected") && !ctx.selected_clip_id.empty()) {
            if (const Clip* c = project.find_clip(ctx.selected_clip_id)) out.push_back(c->id);
            return out;
        }
        // Exact clip ID match (case-insensitive)
        for (const auto& c : project.clips) {
            if (to_lower_ascii(c.id) == low) {
                out.push_back(c.id);
                return out;
            }
        }
        // Ordinal match: "clip 1", "shot 2", "1"
        {
            std::smatch m;
            static const std::regex re_ord(R"(^(?:(?:clip|shot)\s*)?(\d+)$)", std::regex::icase);
            if (std::regex_match(low, m, re_ord)) {
                try {
                    const size_t idx = static_cast<size_t>(std::stoul(m[1].str()));
                    if (idx >= 1 && idx <= visuals.size()) {
                        out.push_back(visuals[idx - 1]->id);
                        return out;
                    }
                } catch (...) {}
            }
        }
        // Asset / clip name substring match (strip optional @clip: / @media: prefix)
        std::string needle = low;
        if (needle.rfind("@clip:", 0) == 0) needle = needle.substr(6);
        else if (needle.rfind("@media:", 0) == 0) needle = needle.substr(7);
        for (const auto& c : project.clips) {
            if (c.kind == ClipKind::Audio) continue;
            const std::string cname = to_lower_ascii(project.clip_name(c));
            if (!needle.empty() && cname.find(needle) != std::string::npos) {
                out.push_back(c.id);
            }
        }
        return out;
    };

    std::unordered_set<std::string> excluded_ids;
    if (j.contains("exclude") && j["exclude"].is_array()) {
        for (const auto& item : j["exclude"]) {
            if (!item.is_string()) continue;
            for (const auto& cid : resolve_token_to_clips(item.get<std::string>())) {
                excluded_ids.insert(cid);
            }
        }
    }

    std::vector<std::string> target_ids;
    auto push_target_unique = [&](const std::string& cid) {
        if (excluded_ids.count(cid) > 0) return;
        if (std::find(target_ids.begin(), target_ids.end(), cid) == target_ids.end()) {
            target_ids.push_back(cid);
        }
    };
    if (j.contains("targets") && j["targets"].is_array() && !j["targets"].empty()) {
        for (const auto& item : j["targets"]) {
            if (!item.is_string()) continue;
            for (const auto& cid : resolve_token_to_clips(item.get<std::string>())) {
                push_target_unique(cid);
            }
        }
    } else {
        for (const Clip* c : visuals) {
            if (range_opt.has_value()) {
                if (c->end() <= range_opt->first + 1e-4 || c->start >= range_opt->second - 1e-4) continue;
            }
            push_target_unique(c->id);
        }
    }

    auto resolve_valid_look = [&](const std::string& candidate) -> std::string {
        if (candidate.empty()) return "";
        if (to_lower_ascii(candidate) == "none") return "none";
        if (ColorGrade::is_known_look(candidate)) return candidate;
        const std::string clow = to_lower_ascii(candidate);
        for (const auto& known : ColorGrade::built_in_looks()) {
            if (to_lower_ascii(known) == clow || to_lower_ascii(known).find(clow) != std::string::npos) {
                return known;
            }
        }
        return "";
    };

    ResolvedContext empty_rc;
    empty_rc.mentioned_clip_ids = target_ids;
    empty_rc.excluded_clip_ids.assign(excluded_ids.begin(), excluded_ids.end());

    if (intent == "auto_edit") {
        plan.matched = true;
        plan.route = "local_brain_auto_edit";
        plan.mutates_project = true;
        if (project.assets.empty()) {
            plan.steps.push_back({"load_demo_media", nlohmann::json::object(), "media", "Load Demo Media"});
        }
        nlohmann::json ae_args = nlohmann::json::object();
        if (target_duration > 1.0) ae_args["target_seconds"] = target_duration;
        plan.steps.push_back({"auto_edit", ae_args, "timeline", "Auto Edit"});
        const std::string lk = resolve_valid_look(look_raw);
        if (!lk.empty()) {
            plan.steps.push_back({"set_grade", {{"clip_ids", nlohmann::json::array({"*"})}, {"look", lk}, {"look_intensity", 0.85}}, "inspector", "Look: " + lk});
        }
        plan.summary = "LocalBrain: auto_edit" + (lk.empty() ? "" : (" + " + lk));
    } else if (intent == "choreograph") {
        const std::string lk = resolve_valid_look(look_raw);
        const double td = (target_duration > 1.0) ? target_duration : 15.0;
        if (auto cp = try_plan_choreographer(project, text_slot.empty() ? "choreograph" : ("choreograph \"" + text_slot + "\""), "choreograph", empty_rc, eff_ctx, td, lk)) {
            plan = std::move(*cp);
            plan.route = "local_brain_choreograph";
        }
    } else if (intent == "beat_sync") {
        if (auto bp = try_plan_beat_sync_cuts(project, "sync cuts to the beat", "sync cuts to the beat", empty_rc, eff_ctx)) {
            plan = std::move(*bp);
            plan.route = "local_brain_beat_sync";
        }
    } else if (intent == "keep_only" || intent == "take_out") {
        const std::string crit = !criterion.empty() ? criterion : direction;
        if (!crit.empty()) {
            const std::string synth = (intent == "keep_only" ? "keep only " : "take out ") + crit + " shots";
            if (auto kp = try_plan_keep_take_shots(project, synth, synth, empty_rc, eff_ctx)) {
                plan = std::move(*kp);
                plan.route = "local_brain_" + intent;
            }
        } else if (!target_ids.empty()) {
            std::vector<std::string> del_ids;
            if (intent == "take_out") {
                del_ids = target_ids;
            } else {
                std::unordered_set<std::string> keep_set(target_ids.begin(), target_ids.end());
                for (const Clip* c : visuals) {
                    if (keep_set.count(c->id) == 0) del_ids.push_back(c->id);
                }
            }
            if (!del_ids.empty()) {
                plan.matched = true;
                plan.route = "local_brain_" + intent;
                plan.mutates_project = true;
                plan.steps.push_back({"delete_clips", {{"clip_ids", del_ids}, {"ripple", false}}, "timeline",
                                      intent == "keep_only" ? "Keep Only Selected" : "Take Out Shots"});
                plan.steps.push_back({"close_gaps", {{"track", "V1"}}, "timeline", "Close Gaps"});
                plan.summary = "LocalBrain: " + intent + " (" + std::to_string(del_ids.size()) + " removed)";
            }
        }
    } else if (intent == "reorder") {
        std::string synth = "put best shot first";
        if (direction == "reverse") synth = "reverse order of clips";
        else if (direction == "brightness" || direction == "bright") synth = "sort clips by brightness";
        else if (direction == "score" || direction == "quality" || direction == "best" || direction == "best_first") synth = "sort clips by quality";
        else if (direction == "chronological" || direction == "time") synth = "sort clips chronologically";
        else if (direction == "swap" && target_ids.size() >= 2) {
            // Direct 2-phase zero-overlap swap of target_ids[0] and target_ids[1] inside V1.
            std::vector<const Clip*> order = visuals;
            int idx_a = -1, idx_b = -1;
            for (size_t i = 0; i < order.size(); ++i) {
                if (order[i]->id == target_ids[0]) idx_a = static_cast<int>(i);
                if (order[i]->id == target_ids[1]) idx_b = static_cast<int>(i);
            }
            if (idx_a >= 0 && idx_b >= 0 && idx_a != idx_b) {
                std::swap(order[static_cast<size_t>(idx_a)], order[static_cast<size_t>(idx_b)]);
                double stage_base = std::max(1000.0, project.duration() + 200.0);
                for (size_t i = 0; i < order.size(); ++i) {
                    plan.steps.push_back({"move_clip", {{"clip_id", order[i]->id}, {"start", std::round((stage_base + i * 100.0) * 1000.0) / 1000.0}}, "timeline", "Stage Clip"});
                }
                double cur = order.empty() ? 0.0 : visuals.front()->start;
                for (size_t i = 0; i < order.size(); ++i) {
                    plan.steps.push_back({"move_clip", {{"clip_id", order[i]->id}, {"start", std::round(cur * 1000.0) / 1000.0}}, "timeline", "Place Clip"});
                    cur += order[i]->duration;
                }
                plan.matched = true;
                plan.route = "local_brain_reorder";
                plan.mutates_project = true;
                plan.summary = "LocalBrain: swapped 2 clips";
            }
        }
        if (!plan.matched) {
            if (auto rp = try_plan_local_reorder(project, synth, synth, empty_rc, eff_ctx)) {
                plan = std::move(*rp);
                plan.route = "local_brain_reorder";
            }
        }
    } else if (intent == "grade") {
        const std::string lk = resolve_valid_look(look_raw.empty() ? "Film print" : look_raw);
        if (!lk.empty()) {
            plan.matched = true;
            plan.route = "local_brain_grade";
            plan.mutates_project = true;
            nlohmann::json cids = nlohmann::json::array();
            if (!target_ids.empty()) {
                for (const auto& id : target_ids) cids.push_back(id);
            } else {
                cids.push_back("*");
            }
            plan.steps.push_back({"set_grade", {{"clip_ids", cids}, {"look", lk}, {"look_intensity", 0.85}}, "inspector", "Look: " + lk});
            plan.summary = "LocalBrain: apply " + lk + " look";
        }
    } else if (intent == "captions") {
        plan.matched = true;
        plan.route = "local_brain_captions";
        plan.mutates_project = true;
        plan.steps.push_back({"transcribe_media", {{"apply_to_captions", true}, {"vad_fallback", true}}, "preview", "Transcribe Speech"});
        plan.steps.push_back({"set_captions", {{"size", 60}, {"highlight", true}, {"hidden", false}}, "preview", "Enable Captions"});
        plan.summary = "LocalBrain: generate & enable captions";
    } else if (intent == "title") {
        const std::string title_txt = text_slot.empty() ? "Title" : text_slot;
        const double st = range_opt.has_value() ? range_opt->first : std::max(0.0, ctx.playhead);
        const double dur = range_opt.has_value() ? std::max(0.5, range_opt->second - range_opt->first)
                                                 : (target_duration > 0.3 ? target_duration : 3.0);
        plan.matched = true;
        plan.route = "local_brain_title";
        plan.mutates_project = true;
        plan.steps.push_back({
            "add_title",
            {{"text", title_txt}, {"start", std::round(st * 1000.0) / 1000.0}, {"duration", std::round(dur * 1000.0) / 1000.0}, {"size", 124.0}, {"fade_in", 0.3}, {"fade_out", 0.3}},
            "preview",
            "Title: " + utf8_truncate(title_txt, 20)
        });
        plan.summary = "LocalBrain: add title \"" + utf8_truncate(title_txt, 24) + "\"";
    } else if (intent == "zoom") {
        if (!target_ids.empty()) {
            const std::string mode = (direction == "off") ? "off"
                : ((direction == "out") ? "out"
                    : ((direction == "inout" || direction == "in_out") ? "inOut" : "in"));
            for (const auto& cid : target_ids) {
                const Clip* c = project.find_clip(cid);
                if (!c || !c->is_transformable() || project.is_track_locked(c->track_id)) continue;
                const double d = std::max(0.1, c->duration);
                nlohmann::json zargs = {{"clip_id", cid}, {"zoom", mode}};
                if (mode != "off") {
                    zargs["scale"] = 1.25;
                    zargs["zoom_from"] = 1.0;
                    zargs["zoom_smooth"] = true;
                    if (range_opt.has_value()) {
                        const double local_s = std::clamp(range_opt->first - c->start, 0.0, d);
                        const double local_e = std::clamp(range_opt->second - c->start, 0.0, d);
                        if (local_e > local_s + 0.05) {
                            zargs["zoom_start"] = std::round(local_s * 1000.0) / 1000.0;
                            zargs["zoom_seconds"] = std::round((local_e - local_s) * 1000.0) / 1000.0;
                            if (mode == "inOut") zargs["zoom_end"] = std::round(local_e * 1000.0) / 1000.0;
                        } else {
                            zargs["zoom_seconds"] = std::round(std::clamp(d * 0.85, 0.05, d) * 1000.0) / 1000.0;
                        }
                    } else {
                        zargs["zoom_seconds"] = std::round(std::clamp(d * 0.85, 0.05, d) * 1000.0) / 1000.0;
                    }
                }
                plan.steps.push_back({
                    "set_transform",
                    std::move(zargs),
                    "inspector",
                    "Zoom " + mode
                });
            }
            if (!plan.steps.empty()) {
                plan.matched = true;
                plan.route = "local_brain_zoom";
                plan.mutates_project = true;
                plan.summary = "LocalBrain: zoom " + mode + " (" + std::to_string(plan.steps.size()) + " clip(s))";
            }
        }
    } else if (intent == "ramp") {
        if (!target_ids.empty()) {
            const double mid_sp = (direction == "fast" || direction == "speed_up") ? 2.0 : 0.5;
            for (const auto& cid : target_ids) {
                const Clip* c = project.find_clip(cid);
                if (!c || !c->plays_source() || project.is_track_locked(c->track_id)) continue;
                const double s0 = c->source_start;
                const double slen = std::max(0.08, c->source_length());
                double from_s = s0 + slen * 0.25;
                double to_s = s0 + slen * 0.75;
                double ease_s = std::clamp(slen * 0.15, 0.08, 0.4);
                if (range_opt.has_value()) {
                    const double tl_a = std::clamp(range_opt->first, c->start, c->end());
                    const double tl_b = std::clamp(range_opt->second, c->start, c->end());
                    if (tl_b > tl_a + 0.05) {
                        double sa = c->source_time_at(tl_a);
                        double sb = c->source_time_at(tl_b);
                        if (sb < sa) std::swap(sa, sb);
                        from_s = std::clamp(sa, s0, s0 + slen);
                        to_s = std::clamp(sb, from_s + 0.02, s0 + slen);
                        ease_s = std::clamp((to_s - from_s) * 0.2, 0.04, 0.4);
                    }
                }
                plan.steps.push_back({
                    "set_speed_ramp",
                    {
                        {"clip_id", cid},
                        {"speed", mid_sp},
                        {"around", c->speed},
                        {"from", std::round(from_s * 1000.0) / 1000.0},
                        {"to", std::round(to_s * 1000.0) / 1000.0},
                        {"ease", std::round(ease_s * 1000.0) / 1000.0}
                    },
                    "inspector",
                    "Speed Ramp"
                });
            }
            if (!plan.steps.empty()) {
                plan.matched = true;
                plan.route = "local_brain_ramp";
                plan.mutates_project = true;
                plan.summary = "LocalBrain: speed ramp (" + std::to_string(plan.steps.size()) + " clip(s))";
            }
        }
    } else if (intent == "sfx") {
        const std::string synth = (direction == "riser") ? "add riser sfx" : "add sfx on cuts";
        if (auto sp = try_plan_motion_sfx(project, synth, synth, empty_rc, eff_ctx)) {
            plan = std::move(*sp);
            plan.route = "local_brain_sfx";
        }
    } else {
        plan.route = "local_brain_unknown";
        plan.effort = effort;
        return plan;
    }

    if (plan.matched) {
        finalize_magic_plan_dag(plan, effort);
    } else {
        plan.effort = effort;
    }
    return plan;
}

} // namespace openeditroom
