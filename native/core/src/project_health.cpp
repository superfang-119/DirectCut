#include "openeditroom/project_health.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <map>
#include <set>
#include <sstream>
#include <unordered_map>

namespace fs = std::filesystem;

namespace openeditroom {

namespace {

bool file_exists_utf8(const std::string& p) {
    if (p.empty()) return false;
    std::error_code ec;
    return fs::exists(utf8_to_path(p), ec);
}

std::string fmt1(double v) {
    std::ostringstream oss;
    oss.setf(std::ios::fixed);
    oss.precision(1);
    oss << v;
    return oss.str();
}

void scan_project_issues(
    const Project& project,
    const HealthCheckOptions& opts,
    HealthCheckReport& report
) {
    report.issues.clear();
    report.errors = 0;
    report.warnings = 0;
    report.info = 0;
    report.auto_fixable = 0;

    int next_id = 1;
    int penalty = 0;
    auto push_issue = [&](std::string code, std::string sev, std::string msg,
                          std::vector<std::string> targets, bool fixable, std::string action, int pen) {
        HealthIssue hi;
        hi.id = "HC-" + std::to_string(next_id++);
        hi.code = std::move(code);
        hi.severity = std::move(sev);
        hi.message = std::move(msg);
        hi.targets = std::move(targets);
        hi.auto_fixable = fixable;
        hi.fix_action = std::move(action);
        if (hi.severity == "error") ++report.errors;
        else if (hi.severity == "warning") ++report.warnings;
        else ++report.info;
        if (hi.auto_fixable) ++report.auto_fixable;
        penalty += pen;
        report.issues.push_back(std::move(hi));
    };

    // 1. MISSING_MEDIA: offline / broken file paths
    int missing_pen = 0;
    for (const auto& a : project.assets) {
        const bool ok_main = file_exists_utf8(a.path);
        const bool ok_play = a.playable_path.has_value() && file_exists_utf8(*a.playable_path);
        if (!ok_main && !ok_play) {
            const int p = std::min(15, std::max(0, 45 - missing_pen));
            missing_pen += p;
            push_issue(
                "MISSING_MEDIA", "error",
                "Offline media asset \"" + a.name + "\" cannot be found at " + a.path,
                {a.id}, false, "", p
            );
        }
    }

    // 2. UNUSED_MEDIA: assets in bin not referenced by any clip
    std::set<std::string> used_assets;
    for (const auto& c : project.clips) {
        if (c.asset_id.has_value()) used_assets.insert(*c.asset_id);
    }
    std::vector<std::string> unused_ids;
    for (const auto& a : project.assets) {
        if (!used_assets.count(a.id)) unused_ids.push_back(a.id);
    }
    if (!unused_ids.empty()) {
        const int p = std::min(10, static_cast<int>(unused_ids.size()) * 2);
        push_issue(
            "UNUSED_MEDIA", "info",
            std::to_string(unused_ids.size()) + " library media item(s) are not used on the timeline.",
            unused_ids, true, "prune_unused_media", p
        );
    }

    // 3. TIMELINE_GAP: black / silent gaps (> 0.05s) on video/audio tracks
    int gap_pen = 0;
    auto check_tracks_gaps = [&](const std::vector<Track>& tracks, bool is_video) {
        for (size_t ti = 0; ti < tracks.size(); ++ti) {
            const auto& tr = tracks[ti];
            std::vector<const Clip*> tclips;
            for (const auto& c : project.clips) {
                if (c.track_id == tr.id) tclips.push_back(&c);
            }
            if (tclips.empty()) continue;
            std::sort(tclips.begin(), tclips.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
            const std::string tname = (is_video ? "V" : "A") + std::to_string(ti + 1);
            int gap_count = 0;
            double first_gap_at = -1.0;
            if (is_video && ti == 0 && tclips[0]->start > 0.05) {
                ++gap_count;
                first_gap_at = 0.0;
            }
            for (size_t i = 1; i < tclips.size(); ++i) {
                const double g = tclips[i]->start - tclips[i - 1]->end();
                if (g > 0.05) {
                    if (first_gap_at < 0.0) first_gap_at = tclips[i - 1]->end();
                    ++gap_count;
                }
            }
            if (gap_count > 0) {
                const int p = std::min(6, std::max(0, 18 - gap_pen));
                gap_pen += p;
                push_issue(
                    "TIMELINE_GAP", "warning",
                    "Track " + tname + " has " + std::to_string(gap_count) + " gap(s) (first at " + fmt1(first_gap_at) + "s).",
                    {tname, tr.id}, !tr.locked, tr.locked ? "" : "close_gaps", p
                );
            }
        }
    };
    check_tracks_gaps(project.video_tracks, true);
    check_tracks_gaps(project.audio_tracks, false);

    // 4. ORPHAN_LINK & LINK_DESYNC: single-member linkID or A/V link offset drift
    std::map<std::string, std::vector<const Clip*>> by_link;
    for (const auto& c : project.clips) {
        if (c.link_id.has_value() && !c.link_id->empty()) {
            by_link[*c.link_id].push_back(&c);
        }
    }
    int link_pen = 0;
    for (const auto& [lid, members] : by_link) {
        if (members.size() == 1) {
            const Clip* m = members[0];
            const bool fixable = !project.is_track_locked(m->track_id);
            const int p = std::min(8, std::max(0, 16 - link_pen));
            link_pen += p;
            push_issue(
                "ORPHAN_LINK", "warning",
                "Clip \"" + project.clip_name(*m) + "\" has an orphan linkID (" + lid.substr(0, 8) + ") with no partner.",
                {m->id}, fixable, fixable ? "clear_orphan_links" : "", p
            );
        } else if (members.size() >= 2) {
            double min_s = members[0]->start, max_s = members[0]->start;
            double min_d = members[0]->duration, max_d = members[0]->duration;
            bool any_locked = false;
            std::vector<std::string> ids;
            for (const auto* m : members) {
                min_s = std::min(min_s, m->start);
                max_s = std::max(max_s, m->start);
                min_d = std::min(min_d, m->duration);
                max_d = std::max(max_d, m->duration);
                if (project.is_track_locked(m->track_id)) any_locked = true;
                ids.push_back(m->id);
            }
            if ((max_s - min_s) > 0.04 || (max_d - min_d) > 0.08) {
                const int p = std::min(8, std::max(0, 16 - link_pen));
                link_pen += p;
                push_issue(
                    "LINK_DESYNC", "warning",
                    "Linked A/V pair (" + lid.substr(0, 8) + ") is out of sync by " + fmt1(std::max(max_s - min_s, max_d - min_d)) + "s.",
                    ids, !any_locked, any_locked ? "" : "clear_orphan_links", p
                );
            }
        }
    }

    // 5. MUTED_CLIP_OR_TRACK: muted/hidden active tracks or severely attenuated clips
    int mute_pen = 0;
    for (size_t i = 0; i < project.video_tracks.size(); ++i) {
        const auto& tr = project.video_tracks[i];
        if (!tr.hidden) continue;
        bool has_clip = false;
        for (const auto& c : project.clips) if (c.track_id == tr.id) { has_clip = true; break; }
        if (has_clip) {
            const int p = std::min(2, std::max(0, 6 - mute_pen));
            mute_pen += p;
            const std::string tname = "V" + std::to_string(i + 1);
            push_issue("MUTED_CLIP_OR_TRACK", "info", "Video track " + tname + " is hidden while containing clips.", {tname, tr.id}, false, "", p);
        }
    }
    for (size_t i = 0; i < project.audio_tracks.size(); ++i) {
        const auto& tr = project.audio_tracks[i];
        if (!tr.muted) continue;
        bool has_clip = false;
        for (const auto& c : project.clips) if (c.track_id == tr.id) { has_clip = true; break; }
        if (has_clip) {
            const int p = std::min(2, std::max(0, 6 - mute_pen));
            mute_pen += p;
            const std::string tname = "A" + std::to_string(i + 1);
            push_issue("MUTED_CLIP_OR_TRACK", "info", "Audio track " + tname + " is muted while containing clips.", {tname, tr.id}, false, "", p);
        }
    }
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio && c.gain_db <= -55.0) {
            const int p = std::min(2, std::max(0, 6 - mute_pen));
            mute_pen += p;
            push_issue("MUTED_CLIP_OR_TRACK", "info", "Audio clip \"" + project.clip_name(c) + "\" is muted (gain <= -55 dB).", {c.id}, false, "", p);
        }
    }

    // 6. TITLE_SAFE_AREA: titles placed outside [0.1, 0.9] broadcast safe zone
    int safe_pen = 0;
    for (const auto& c : project.clips) {
        if (c.kind != ClipKind::Text) continue;
        if (c.text.x < 0.1 || c.text.x > 0.9 || c.text.y < 0.1 || c.text.y > 0.9) {
            const bool fixable = !project.is_track_locked(c.track_id);
            const int p = std::min(5, std::max(0, 15 - safe_pen));
            safe_pen += p;
            push_issue(
                "TITLE_SAFE_AREA", "warning",
                "Title \"" + project.clip_name(c) + "\" position (" + fmt1(c.text.x) + ", " + fmt1(c.text.y) + ") is outside [0.1, 0.9] safe area.",
                {c.id}, fixable, fixable ? "clamp_title_safe_area" : "", p
            );
        }
    }

    // 7. LOUDNESS_RISK: optional ITU-R BS.1770-4 risk diagnosis
    if (opts.check_loudness && opts.measured_lufs.has_value()) {
        report.loudness_lufs = opts.measured_lufs;
        report.true_peak_dbtp = opts.measured_true_peak_dbtp;
        const double lufs = *opts.measured_lufs;
        const double tp = opts.measured_true_peak_dbtp.value_or(-99.0);
        if (lufs > -10.0 || tp > -0.5) {
            push_issue(
                "LOUDNESS_RISK", "warning",
                "Program loudness (" + fmt1(lufs) + " LUFS / " + fmt1(tp) + " dBTP) exceeds streaming ceiling (-10 LUFS / -0.5 dBTP).",
                {}, false, "", 10
            );
        } else if (lufs < -28.0) {
            push_issue(
                "LOUDNESS_RISK", "warning",
                "Program loudness (" + fmt1(lufs) + " LUFS) is very quiet (< -28 LUFS); consider normalizing to -14 LUFS on export.",
                {}, false, "", 10
            );
        }
    }

    report.score = std::clamp(100 - penalty, 0, 100);
}

} // namespace

nlohmann::json HealthCheckReport::to_json() const {
    nlohmann::json issues_j = nlohmann::json::array();
    for (const auto& hi : issues) {
        nlohmann::json item = {
            {"id", hi.id},
            {"code", hi.code},
            {"severity", hi.severity},
            {"message", hi.message},
            {"targets", hi.targets},
            {"auto_fixable", hi.auto_fixable}
        };
        if (!hi.fix_action.empty()) item["fix_action"] = hi.fix_action;
        issues_j.push_back(std::move(item));
    }
    nlohmann::json out = {
        {"score", score},
        {"summary", {
            {"errors", errors},
            {"warnings", warnings},
            {"info", info},
            {"auto_fixable", auto_fixable}
        }},
        {"issues", issues_j}
    };
    if (!fixed_actions.empty()) out["fixed_actions"] = fixed_actions;
    if (loudness_lufs.has_value()) {
        out["loudness"] = {
            {"integrated_lufs", std::round(*loudness_lufs * 100.0) / 100.0},
            {"true_peak_dbtp", true_peak_dbtp.has_value() ? nlohmann::json(std::round(*true_peak_dbtp * 100.0) / 100.0) : nlohmann::json(nullptr)}
        };
    }
    return out;
}

HealthCheckReport run_project_health_check(Project& project, const HealthCheckOptions& opts) {
    HealthCheckReport report;
    scan_project_issues(project, opts, report);

    const bool do_any_fix = opts.auto_fix || !opts.fix_codes.empty() || opts.prune_unused_media;
    if (!do_any_fix) return report;

    auto should_fix = [&](const std::string& code) -> bool {
        if (code == "UNUSED_MEDIA") {
            return opts.prune_unused_media || opts.fix_codes.count("UNUSED_MEDIA") > 0;
        }
        if (!opts.fix_codes.empty()) return opts.fix_codes.count(code) > 0;
        return opts.auto_fix;
    };

    bool mutated = false;

    // Fix 1: TIMELINE_GAP -> close gaps on affected unlocked tracks
    if (should_fix("TIMELINE_GAP")) {
        std::set<std::string> gap_tracks;
        for (const auto& hi : report.issues) {
            if (hi.code == "TIMELINE_GAP" && hi.auto_fixable && hi.targets.size() >= 2) {
                gap_tracks.insert(hi.targets[1]);
            }
        }
        for (const auto& tid : gap_tracks) {
            std::vector<size_t> indices;
            for (size_t i = 0; i < project.clips.size(); ++i) {
                if (project.clips[i].track_id == tid) indices.push_back(i);
            }
            std::sort(indices.begin(), indices.end(), [&](size_t a, size_t b) {
                return project.clips[a].start < project.clips[b].start;
            });
            double cursor = 0.0;
            bool track_changed = false;
            for (size_t idx : indices) {
                if (std::abs(project.clips[idx].start - cursor) > 1e-4) {
                    project.clips[idx].start = cursor;
                    track_changed = true;
                }
                cursor = project.clips[idx].end();
            }
            if (track_changed) {
                mutated = true;
                report.fixed_actions.push_back("close_gaps:" + project.track_name(tid));
            }
        }
    }

    // Fix 2: ORPHAN_LINK & LINK_DESYNC -> clear broken/desynced linkIDs on unlocked clips
    if (should_fix("ORPHAN_LINK") || should_fix("LINK_DESYNC")) {
        std::set<std::string> clear_clip_ids;
        for (const auto& hi : report.issues) {
            if ((hi.code == "ORPHAN_LINK" && should_fix("ORPHAN_LINK")) ||
                (hi.code == "LINK_DESYNC" && should_fix("LINK_DESYNC"))) {
                if (hi.auto_fixable) {
                    for (const auto& cid : hi.targets) clear_clip_ids.insert(cid);
                }
            }
        }
        int cleared = 0;
        for (auto& c : project.clips) {
            if (clear_clip_ids.count(c.id) && c.link_id.has_value() && !project.is_track_locked(c.track_id)) {
                c.link_id.reset();
                ++cleared;
            }
        }
        if (cleared > 0) {
            mutated = true;
            report.fixed_actions.push_back("clear_orphan_links:" + std::to_string(cleared));
        }
    }

    // Fix 3: TITLE_SAFE_AREA -> clamp x, y into [0.1, 0.9]
    if (should_fix("TITLE_SAFE_AREA")) {
        int clamped = 0;
        for (auto& c : project.clips) {
            if (c.kind != ClipKind::Text || project.is_track_locked(c.track_id)) continue;
            const double nx = std::clamp(c.text.x, 0.1, 0.9);
            const double ny = std::clamp(c.text.y, 0.1, 0.9);
            if (std::abs(nx - c.text.x) > 1e-6 || std::abs(ny - c.text.y) > 1e-6) {
                c.text.x = nx;
                c.text.y = ny;
                ++clamped;
            }
        }
        if (clamped > 0) {
            mutated = true;
            report.fixed_actions.push_back("clamp_title_safe_area:" + std::to_string(clamped));
        }
    }

    // Fix 4: UNUSED_MEDIA (explicit opt-in only!)
    if (should_fix("UNUSED_MEDIA")) {
        std::set<std::string> unused_set;
        for (const auto& hi : report.issues) {
            if (hi.code == "UNUSED_MEDIA") {
                for (const auto& aid : hi.targets) unused_set.insert(aid);
            }
        }
        if (!unused_set.empty()) {
            const size_t before = project.assets.size();
            project.assets.erase(std::remove_if(project.assets.begin(), project.assets.end(), [&](const MediaAsset& a) {
                return unused_set.count(a.id) > 0;
            }), project.assets.end());
            if (project.folders.has_value()) {
                for (auto& f : *project.folders) {
                    f.asset_ids.erase(std::remove_if(f.asset_ids.begin(), f.asset_ids.end(), [&](const std::string& aid) {
                        return unused_set.count(aid) > 0;
                    }), f.asset_ids.end());
                }
            }
            if (project.hidden_media.has_value()) {
                project.hidden_media->erase(std::remove_if(project.hidden_media->begin(), project.hidden_media->end(), [&](const std::string& aid) {
                    return unused_set.count(aid) > 0;
                }), project.hidden_media->end());
                if (project.hidden_media->empty()) project.hidden_media.reset();
            }
            const size_t removed = before - project.assets.size();
            if (removed > 0) {
                mutated = true;
                report.fixed_actions.push_back("prune_unused_media:" + std::to_string(removed));
            }
        }
    }

    if (mutated) {
        project.sanitize();
        const auto saved_actions = report.fixed_actions;
        scan_project_issues(project, opts, report);
        report.fixed_actions = saved_actions;
        report.project_mutated = true;
    }

    return report;
}

} // namespace openeditroom
