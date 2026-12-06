#include "openeditroom/magic_fastpath.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <regex>
#include <set>
#include <sstream>
#include <unordered_map>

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
    std::string target_track;
    std::vector<std::string> mentioned_clip_ids;
    std::vector<std::string> mentioned_asset_ids;
    nlohmann::json summary = nlohmann::json::object();
};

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
        if (low == "selected" || raw == "\xE9\x80\x89\xE4\xB8\xAD" || raw == "\xE5\xBD\x93\xE5\x89\x8D\xE7\x89\x87\xE6\xAE\xB5") {
            if (!ctx.selected_clip_id.empty() && p.find_clip(ctx.selected_clip_id)) {
                rc.mentioned_clip_ids.push_back(ctx.selected_clip_id);
                m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", ctx.selected_clip_id}});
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
            const std::string mq = to_lower_ascii(raw.substr(7));
            for (const auto& mk : *p.markers) {
                if (to_lower_ascii(mk.name).find(mq) != std::string::npos) {
                    rc.target_time = mk.time;
                    rc.has_explicit_time = true;
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "marker"}, {"name", mk.name}, {"time", mk.time}});
                    break;
                }
            }
            continue;
        }
        // @clip:<name_or_id>
        if (low.rfind("clip:", 0) == 0) {
            const std::string cq = to_lower_ascii(raw.substr(5));
            for (const auto& c : p.clips) {
                if (to_lower_ascii(c.id) == cq || to_lower_ascii(p.clip_name(c)).find(cq) != std::string::npos) {
                    rc.mentioned_clip_ids.push_back(c.id);
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", c.id}, {"name", p.clip_name(c)}});
                    break;
                }
            }
            continue;
        }
        // @media:<name_or_id>
        if (low.rfind("media:", 0) == 0) {
            const std::string aq = to_lower_ascii(raw.substr(6));
            for (const auto& a : p.assets) {
                if (to_lower_ascii(a.id) == aq || to_lower_ascii(a.name).find(aq) != std::string::npos) {
                    rc.mentioned_asset_ids.push_back(a.id);
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "media"}, {"id", a.id}, {"name", a.name}});
                    break;
                }
            }
            continue;
        }
        // Fallback: match marker or clip name directly
        bool matched_any = false;
        if (p.markers.has_value()) {
            for (const auto& mk : *p.markers) {
                if (to_lower_ascii(mk.name) == low) {
                    rc.target_time = mk.time;
                    rc.has_explicit_time = true;
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "marker"}, {"name", mk.name}, {"time", mk.time}});
                    matched_any = true;
                    break;
                }
            }
        }
        if (!matched_any) {
            for (const auto& c : p.clips) {
                if (to_lower_ascii(p.clip_name(c)).find(low) != std::string::npos) {
                    rc.mentioned_clip_ids.push_back(c.id);
                    m_arr.push_back({{"mention", "@" + raw}, {"kind", "clip"}, {"id", c.id}, {"name", p.clip_name(c)}});
                    break;
                }
            }
        }
    }

    rc.summary = {
        {"playhead", rc.target_time},
        {"mentions", m_arr}
    };
    return rc;
}

std::vector<std::string> select_visual_clips(const Project& p, const ResolvedContext& rc, const MagicContext& ctx, bool all_if_unspecified) {
    std::vector<std::string> out;
    auto push_if_visual = [&](const std::string& cid) {
        if (const auto* c = p.find_clip(cid)) {
            if (c->kind == ClipKind::Video || c->kind == ClipKind::Image) out.push_back(c->id);
        }
    };
    for (const auto& cid : rc.mentioned_clip_ids) push_if_visual(cid);
    if (!out.empty()) return out;

    if (!all_if_unspecified && !ctx.selected_clip_id.empty()) {
        push_if_visual(ctx.selected_clip_id);
        if (!out.empty()) return out;
    }
    if (!all_if_unspecified) {
        // Clip under playhead
        for (const auto& c : p.clips) {
            if ((c.kind == ClipKind::Video || c.kind == ClipKind::Image) &&
                rc.target_time >= c.start - 1e-4 && rc.target_time <= c.end() + 1e-4) {
                out.push_back(c.id);
                return out;
            }
        }
    }
    for (const auto& c : p.clips) {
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

} // namespace

MagicFastPathPlan plan_magic_fast_path(
    const Project& project,
    const std::string& prompt,
    const MagicContext& ctx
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

    // 5. Color Look / Grade / Exposure / Reset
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
            {"Cool night",      {"cool night", "\xE5\x86\xB7\xE5\xA4\x9C", "\xE5\x86\xB7\xE8\x89\xB2\xE8\xB0\x83"}}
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
        if (auto cid = pick_single_clip(project, rc, ctx, false)) {
            double sp = extract_first_number(prompt).value_or(contains_any(low, {"slow", "\xE6\x85\xA2"}) ? 0.5 : 2.0);
            sp = std::clamp(sp, 0.1, 16.0);
            plan.matched = true;
            plan.route = "set_speed";
            plan.summary = "Set playback speed to " + fmt_num(sp) + "x";
            plan.mutates_project = true;
            plan.steps.push_back({"set_speed", {{"clip_id", *cid}, {"speed", sp}}, "inspector", "Speed " + fmt_num(sp) + "x"});
            return plan;
        }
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
    if (contains_any(low, {"add title", "title ", "\xE5\x8A\xA0\xE6\xA0\x87\xE9\xA2\x98", "\xE6\xB7\xBB\xE5\x8A\xA0\xE6\xA0\x87\xE9\xA2\x98", "\xE6\x8F\x92\xE5\x85\xA5\xE6\xA0\x87\xE9\xA2\x98"})) {
        const std::string text = extract_quoted_text(prompt).value_or("OpenEditroom");
        plan.matched = true;
        plan.route = "add_title";
        plan.summary = "Add title \"" + text + "\" at " + fmt_num(rc.target_time) + "s";
        plan.mutates_project = true;
        plan.steps.push_back({"add_title", {{"text", text}, {"start", rc.target_time}, {"duration", 3.0}}, "preview", "Title: " + utf8_truncate(text, 24)});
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
        plan.summary = rm ? "Remove caption track" : (hide ? "Hide captions" : "Enable synced captions");
        plan.mutates_project = true;
        nlohmann::json ca = rm ? nlohmann::json({{"remove", true}}) : nlohmann::json({{"size", 60}, {"highlight", true}, {"hidden", hide}});
        plan.steps.push_back({"set_captions", ca, "preview", plan.summary});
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
    } else if (tool_name == "remove_clip") {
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
    } else if (tool_name == "remove_clip") {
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
    else if (tool_name == "remove_clip") activity = clip_label.empty() ? "Removing clip" : ("Removing " + clip_label);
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

} // namespace openeditroom
