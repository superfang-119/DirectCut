#include "openeditroom/magic_fastpath.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <regex>
#include <set>
#include <sstream>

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

nlohmann::json describe_swarm_event_for_tool(
    const std::string& client_name,
    const std::string& tool_name,
    const nlohmann::json& args
) {
    std::string zone = "timeline";
    std::string icon = "edit";
    std::string label = tool_name;

    if (tool_name == "import_media" || tool_name == "load_demo_media" || tool_name == "remove_media" ||
        tool_name == "list_media" || tool_name == "search_media" || tool_name == "download_media" ||
        tool_name == "look_at_media" || tool_name == "note_media" || tool_name == "analyze_media" ||
        tool_name == "organize_media" || tool_name == "relink_media") {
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
    } else if (tool_name == "transcribe_media") {
        label = "Auto Captions";
    } else if (tool_name == "set_ui_state" && args.is_object() && args.contains("language") && args["language"].is_string()) {
        label = "Lang: " + args["language"].get<std::string>();
    } else if (tool_name == "set_ui_state" && args.is_object() && args.contains("theme") && args["theme"].is_string()) {
        label = "Theme: " + args["theme"].get<std::string>();
    }

    return {
        {"agent", client_name.empty() ? "Agent" : client_name},
        {"tool", tool_name},
        {"zone", zone},
        {"icon", icon},
        {"label", label}
    };
}

} // namespace openeditroom
