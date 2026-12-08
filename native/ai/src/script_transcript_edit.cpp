#include "directcut/script_edit.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <iomanip>
#include <map>
#include <queue>
#include <set>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace directcut {

namespace {

constexpr double kEditEps = 1e-4;

std::string to_lower_ascii(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) {
            ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
    }
    return s;
}

std::string trim_ws(const std::string& s) {
    size_t a = 0;
    while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
    size_t b = s.size();
    while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
    return s.substr(a, b - a);
}

uint32_t djb2_hash32(const std::string& s) {
    uint32_t h = 5381u;
    for (unsigned char c : s) {
        h = ((h << 5) + h) ^ static_cast<uint32_t>(c);
    }
    return h;
}

std::string djb2_hex8(const std::string& s) {
    std::ostringstream oss;
    oss << std::hex << std::setfill('0') << std::setw(8) << djb2_hash32(s);
    return oss.str();
}

// Strips ASCII & common CJK punctuation from edges of a word token for tamper-checking and filler matching.
std::string normalize_spoken_token(const std::string& raw) {
    std::string s = trim_ws(raw);
    auto strip_utf8_punct = [&](std::string& v) {
        static const std::vector<std::string> kCjkPunct = {
            "\xEF\xBC\x8C", "\xE3\x80\x82", "\xEF\xBC\x81", "\xEF\xBC\x9F", "\xE3\x80\x81",
            "\xEF\xBC\x9B", "\xEF\xBC\x9A", "\xE2\x80\x9C", "\xE2\x80\x9D", "\xE2\x80\x98",
            "\xE2\x80\x99", "\xEF\xBC\x88", "\xEF\xBC\x89", "\xE3\x80\x90", "\xE3\x80\x91",
            "\xE2\x80\xA6"
        };
        bool changed = true;
        while (changed && !v.empty()) {
            changed = false;
            while (!v.empty() && static_cast<unsigned char>(v.front()) < 0x80 &&
                   (std::ispunct(static_cast<unsigned char>(v.front())) || std::isspace(static_cast<unsigned char>(v.front())))) {
                v.erase(v.begin());
                changed = true;
            }
            while (!v.empty() && static_cast<unsigned char>(v.back()) < 0x80 &&
                   (std::ispunct(static_cast<unsigned char>(v.back())) || std::isspace(static_cast<unsigned char>(v.back())))) {
                v.pop_back();
                changed = true;
            }
            for (const auto& p : kCjkPunct) {
                if (v.size() >= p.size() && v.compare(0, p.size(), p) == 0) {
                    v.erase(0, p.size());
                    changed = true;
                }
                if (v.size() >= p.size() && v.compare(v.size() - p.size(), p.size(), p) == 0) {
                    v.erase(v.size() - p.size());
                    changed = true;
                }
            }
        }
    };
    strip_utf8_punct(s);
    return to_lower_ascii(s);
}

std::vector<std::string> split_normalized_tokens(const std::string& text) {
    std::vector<std::string> out;
    std::istringstream iss(text);
    std::string tok;
    while (iss >> tok) {
        const std::string norm = normalize_spoken_token(tok);
        if (!norm.empty()) out.push_back(norm);
    }
    return out;
}

bool is_sentence_ending_word(const std::string& w) {
    if (w.empty()) return false;
    const char last = w.back();
    if (last == '.' || last == '?' || last == '!') return true;
    static const std::vector<std::string> kCjkEnd = {"\xE3\x80\x82", "\xEF\xBC\x81", "\xEF\xBC\x9F"};
    for (const auto& suf : kCjkEnd) {
        if (w.size() >= suf.size() && w.compare(w.size() - suf.size(), suf.size(), suf) == 0) return true;
    }
    return false;
}

std::set<std::string> collect_downstream_linked(
    const Project& p,
    const std::set<std::string>& affected_tracks,
    const std::set<std::string>& exclude_ids,
    double cut_end
) {
    std::set<std::string> downstream;
    std::queue<size_t> q;
    for (size_t i = 0; i < p.clips.size(); ++i) {
        const auto& c = p.clips[i];
        if (exclude_ids.count(c.id) || p.is_track_locked(c.track_id)) continue;
        if (affected_tracks.count(c.track_id) && c.start >= cut_end - kEditEps) {
            if (downstream.insert(c.id).second) q.push(i);
        }
    }
    while (!q.empty()) {
        const Clip cur = p.clips[q.front()];
        q.pop();
        for (size_t i = 0; i < p.clips.size(); ++i) {
            const auto& cand = p.clips[i];
            if (exclude_ids.count(cand.id) || downstream.count(cand.id) || p.is_track_locked(cand.track_id)) continue;
            const bool is_linked = (cur.link_id.has_value() && cand.link_id == cur.link_id);
            const bool is_right = (cand.track_id == cur.track_id && cand.start >= cur.end() - kEditEps);
            if (is_linked || is_right) {
                downstream.insert(cand.id);
                q.push(i);
            }
        }
    }
    return downstream;
}

double clamp_left_shift_safe_linked(
    const Project& p,
    const std::set<std::string>& moving,
    double desired_left
) {
    double safe_left = std::max(0.0, desired_left);
    for (const auto& m : p.clips) {
        if (!moving.count(m.id)) continue;
        safe_left = std::min(safe_left, m.start);
        for (const auto& st : p.clips) {
            if (moving.count(st.id) || st.track_id != m.track_id) continue;
            if (st.end() <= m.start + kEditEps) {
                safe_left = std::min(safe_left, std::max(0.0, m.start - st.end()));
            }
        }
    }
    return std::max(0.0, safe_left);
}

// Picks primary sequence clips (preferring Video clips on V1/video tracks, then unlinked Audio clips),
// deduplicated by `link_id` so each linked A/V pair appears once in chronological order.
std::vector<const Clip*> collect_primary_script_clips(const Project& project, const std::string& clip_id_filter = "") {
    std::set<std::string> allowed;
    if (!clip_id_filter.empty()) {
        allowed = project.linked_ids({clip_id_filter});
    }

    std::vector<const Clip*> cands;
    for (const auto& c : project.clips) {
        if (!allowed.empty() && !allowed.count(c.id)) continue;
        if (!c.plays_source() || !c.asset_id.has_value()) continue;
        cands.push_back(&c);
    }

    // Prefer Video over Audio when deduplicating linked A/V pairs.
    std::sort(cands.begin(), cands.end(), [](const Clip* a, const Clip* b) {
        if (std::abs(a->start - b->start) > 1e-4) return a->start < b->start;
        const int pa = (a->kind == ClipKind::Video) ? 0 : 1;
        const int pb = (b->kind == ClipKind::Video) ? 0 : 1;
        if (pa != pb) return pa < pb;
        return a->id < b->id;
    });

    std::set<std::string> seen_links;
    std::vector<const Clip*> out;
    for (const Clip* c : cands) {
        if (c->link_id.has_value()) {
            if (seen_links.count(*c->link_id)) continue;
            seen_links.insert(*c->link_id);
        }
        out.push_back(c);
    }
    std::sort(out.begin(), out.end(), [](const Clip* a, const Clip* b) {
        if (std::abs(a->start - b->start) > 1e-4) return a->start < b->start;
        return a->id < b->id;
    });
    return out;
}

std::optional<Transcript> lookup_clip_transcript(const Project& project, const Clip& c) {
    if (!c.asset_id.has_value()) return std::nullopt;
    const auto* a = project.find_asset(*c.asset_id);
    if (!a) return std::nullopt;
    const std::string path = a->playable_path.value_or(a->path);
    auto tr = get_or_create_transcript(path, false);
    if (tr.transcript.has_value() && !tr.transcript->empty()) return tr.transcript;
    if (a->playable_path.has_value() && *a->playable_path != a->path) {
        auto tr2 = get_or_create_transcript(a->path, false);
        if (tr2.transcript.has_value() && !tr2.transcript->empty()) return tr2.transcript;
    }
    return std::nullopt;
}

bool is_single_filler_token(const std::string& norm, bool allow_en, bool allow_zh) {
    static const std::unordered_set<std::string> kEnFillers = {
        "um", "umm", "uh", "uhh", "uhm", "er", "err", "erm", "ah", "ahh", "hmm", "hm", "like"
    };
    static const std::unordered_set<std::string> kZhFillers = {
        "\xE9\x82\xA3\xE4\xB8\xAA",                     // 那个
        "\xE5\xB0\xB1\xE6\x98\xAF",                     // 就是
        "\xE7\x84\xB6\xE5\x90\x8E",                     // 然后
        "\xE5\x91\x83",                                 // 呃
        "\xE5\x97\xAF",                                 // 嗯
        "\xE5\x95\x8A",                                 // 啊
        "\xE5\x93\xA6",                                 // 哦
        "\xE8\xBF\x99\xE4\xB8\xAA",                     // 这个
        "\xE5\xB0\xB1\xE6\x98\xAF\xE8\xAF\xB4",         // 就是说
        "\xE6\x80\x8E\xE4\xB9\x88\xE8\xAF\xB4\xE5\x91\xA2" // 怎么说呢
    };
    if (allow_en && kEnFillers.count(norm) > 0) return true;
    if (allow_zh && kZhFillers.count(norm) > 0) return true;
    return false;
}

bool is_two_word_en_filler(const std::string& a, const std::string& b) {
    return (a == "you" && b == "know") ||
           (a == "i" && b == "mean") ||
           (a == "sort" && b == "of") ||
           (a == "kind" && b == "of");
}

} // namespace

// ============================================================================
// Shared Linked A/V Ripple Cut Primitive
// ============================================================================

LinkedCutResult ripple_cut_linked_ranges(
    Project& project,
    const std::vector<ClipCutRange>& ranges
) {
    LinkedCutResult res;
    if (ranges.empty()) return res;

    const double min_dur = 1.0 / std::max(1.0, project.fps);

    // Group & merge overlapping ranges per linked clip group.
    struct GroupBucket {
        std::set<std::string> group_ids;
        std::set<std::string> affected_tracks;
        std::vector<std::pair<double, double>> spans;
    };
    std::map<std::string, GroupBucket> buckets;

    for (const auto& r : ranges) {
        if (r.timeline_end - r.timeline_start < std::max(0.02, min_dur * 0.5)) continue;
        const auto* c = project.find_clip(r.clip_id);
        if (!c) continue;
        const auto grp = project.linked_ids({c->id});
        bool any_locked = false;
        std::set<std::string> tracks;
        for (const auto& cid : grp) {
            if (const auto* mc = project.find_clip(cid)) {
                if (project.is_track_locked(mc->track_id)) any_locked = true;
                tracks.insert(mc->track_id);
            }
        }
        if (any_locked || grp.empty()) continue;

        const std::string key = *grp.begin();
        auto& b = buckets[key];
        b.group_ids = grp;
        b.affected_tracks = std::move(tracks);
        const double cs = project.snap_frame(std::clamp(r.timeline_start, c->start, c->end()));
        const double ce = project.snap_frame(std::clamp(r.timeline_end, c->start, c->end()));
        if (ce - cs >= std::max(0.02, min_dur * 0.5)) {
            b.spans.emplace_back(cs, ce);
        }
    }

    struct CutTask {
        std::set<std::string> group_ids;
        std::set<std::string> affected_tracks;
        double cut_start = 0.0;
        double cut_end = 0.0;
    };
    std::vector<CutTask> tasks;

    for (auto& [_, b] : buckets) {
        if (b.spans.empty()) continue;
        std::sort(b.spans.begin(), b.spans.end());
        std::vector<std::pair<double, double>> merged;
        for (const auto& sp : b.spans) {
            if (!merged.empty() && sp.first <= merged.back().second + min_dur) {
                merged.back().second = std::max(merged.back().second, sp.second);
            } else {
                merged.push_back(sp);
            }
        }
        for (const auto& sp : merged) {
            if (sp.second - sp.first >= std::max(0.02, min_dur * 0.5)) {
                tasks.push_back({b.group_ids, b.affected_tracks, sp.first, sp.second});
            }
        }
    }

    if (tasks.empty()) return res;

    // Apply right-to-left so earlier timestamps stay valid while downstream clips ripple left cleanly.
    std::sort(tasks.begin(), tasks.end(), [](const CutTask& a, const CutTask& b) {
        return a.cut_start > b.cut_start;
    });

    std::set<std::string> touched_clip_ids;
    for (const auto& task : tasks) {
        const double cut_s = task.cut_start;
        const double cut_e = task.cut_end;
        const double cut_dur = cut_e - cut_s;
        if (cut_dur < std::max(0.02, min_dur * 0.5)) continue;

        std::set<std::string> downstream = collect_downstream_linked(project, task.affected_tracks, task.group_ids, cut_e);
        std::vector<Clip> additions;
        std::set<std::string> erase_ids;
        std::unordered_map<std::string, std::string> right_link_map;
        bool task_applied = false;

        for (auto& c : project.clips) {
            if (!task.group_ids.count(c.id)) continue;
            if (cut_e <= c.start + kEditEps || cut_s >= c.end() - kEditEps) continue;

            const bool keep_left = (cut_s - c.start) >= min_dur;
            const bool keep_right = (c.end() - cut_e) >= min_dur;
            touched_clip_ids.insert(c.id);
            task_applied = true;

            if (keep_left && keep_right) {
                Clip right = c;
                right.id = generate_uuid();
                if (c.link_id.has_value()) {
                    auto& nl = right_link_map[*c.link_id];
                    if (nl.empty()) nl = generate_uuid();
                    right.link_id = nl;
                }
                right.trim_head_to(cut_e);
                right.start = cut_s;
                right.transition_in.reset();
                c.trim_tail_to(cut_s);
                additions.push_back(std::move(right));
            } else if (keep_left && !keep_right) {
                c.trim_tail_to(cut_s);
            } else if (!keep_left && keep_right) {
                const double orig_start = c.start;
                c.trim_head_to(cut_e);
                c.start = std::max(0.0, orig_start);
            } else {
                erase_ids.insert(c.id);
            }
        }

        if (!erase_ids.empty()) {
            project.clips.erase(std::remove_if(project.clips.begin(), project.clips.end(), [&](const Clip& c) {
                return erase_ids.count(c.id) > 0;
            }), project.clips.end());
        }
        for (auto& r : additions) project.clips.push_back(std::move(r));

        if (!downstream.empty() && task_applied) {
            const double safe_left = clamp_left_shift_safe_linked(project, downstream, cut_dur);
            if (safe_left > 1e-6) {
                for (auto& c : project.clips) {
                    if (downstream.count(c.id)) {
                        c.start = std::max(0.0, c.start - safe_left);
                    }
                }
            }
        }

        if (task_applied) {
            ++res.segments_cut;
            res.removed_seconds += cut_dur;
        }
    }

    res.clips_modified = static_cast<int>(touched_clip_ids.size());
    project.sanitize();
    return res;
}

// ============================================================================
// #73 script_edit — Frame-Free `timeline.md`
// ============================================================================

ScriptReadResult build_timeline_script_read(const Project& project) {
    ScriptReadResult out;
    const auto primary_clips = collect_primary_script_clips(project);

    std::ostringstream md;
    std::ostringstream stamp_src;
    stamp_src << "v1|" << project.width << "x" << project.height << "@" << std::fixed << std::setprecision(3) << project.fps << "|";

    int clip_num = 0;
    int sent_num = 0;

    for (const Clip* c : primary_clips) {
        ++clip_num;
        ScriptClipBlock cb;
        cb.clip_num = clip_num;
        cb.clip_id = c->id;
        const auto grp = project.linked_ids({c->id});
        cb.linked_clip_ids.assign(grp.begin(), grp.end());
        cb.asset_id = c->asset_id.value_or("");
        cb.name = project.clip_name(*c);
        cb.track_name = project.track_name(c->track_id);
        cb.timeline_start = c->start;
        cb.timeline_end = c->end();

        stamp_src << "c" << clip_num << ":" << c->id << ":" << std::fixed << std::setprecision(3)
                  << c->start << ":" << c->duration << ":" << c->source_start << ";";

        md << "## [c" << clip_num << "] " << cb.name << "\n";

        const auto tr = lookup_clip_transcript(project, *c);
        std::vector<ScriptWordRef> clip_words;
        if (tr.has_value()) {
            const double sp = std::max(0.05, c->speed);
            const double src_begin = c->source_start;
            const double src_end = c->source_start + c->source_length();
            for (size_t wi = 0; wi < tr->words.size(); ++wi) {
                const auto& w = tr->words[wi];
                if (w.end <= src_begin + 0.01 || w.start >= src_end - 0.01) continue;
                const double ws = std::clamp(w.start, src_begin, src_end);
                const double we = std::clamp(w.end, ws, src_end);
                const double tl_s = std::clamp(c->start + (ws - src_begin) / sp, c->start, c->end());
                const double tl_e = std::clamp(c->start + (we - src_begin) / sp, tl_s, c->end());
                if (tl_e - tl_s < 0.005) continue;
                clip_words.push_back({wi, w.text, w.speaker, ws, we, tl_s, tl_e});
            }
        }

        if (clip_words.empty()) {
            cb.has_transcript = false;
            md << "[visual: " << cb.name << ", " << std::fixed << std::setprecision(1) << c->duration << "s]\n\n";
            out.clips.push_back(std::move(cb));
            continue;
        }

        cb.has_transcript = true;

        // Leading silence inside clip >= 0.50s
        if (clip_words.front().timeline_start - c->start >= 0.50) {
            const double dur = clip_words.front().timeline_start - c->start;
            out.silences.push_back({clip_num, c->id, 0, c->start, clip_words.front().timeline_start, dur});
            md << "[silence=" << std::fixed << std::setprecision(1) << dur << "s]\n";
            stamp_src << "sil0:" << std::fixed << std::setprecision(2) << dur << ";";
        }

        // Group clip words into readable sentences (break on punctuation, speaker change, or pause >= 0.55s).
        std::vector<std::vector<ScriptWordRef>> groups;
        for (const auto& wr : clip_words) {
            bool start_new = groups.empty();
            if (!start_new) {
                const auto& prev = groups.back().back();
                const double gap = wr.timeline_start - prev.timeline_end;
                const bool speaker_changed = (wr.speaker.value_or("") != prev.speaker.value_or(""));
                if (gap >= 0.55 || speaker_changed || is_sentence_ending_word(prev.text) || groups.back().size() >= 24) {
                    start_new = true;
                }
            }
            if (start_new) groups.emplace_back();
            groups.back().push_back(wr);
        }

        for (size_t gi = 0; gi < groups.size(); ++gi) {
            const auto& g = groups[gi];
            if (gi > 0) {
                const double prev_end = groups[gi - 1].back().timeline_end;
                const double gap = g.front().timeline_start - prev_end;
                if (gap >= 0.50) {
                    out.silences.push_back({clip_num, c->id, sent_num, prev_end, g.front().timeline_start, gap});
                    md << "[silence=" << std::fixed << std::setprecision(1) << gap << "s]\n";
                    stamp_src << "sil" << sent_num << ":" << std::fixed << std::setprecision(2) << gap << ";";
                }
            }

            ++sent_num;
            ScriptSentenceBlock sb;
            sb.sentence_num = sent_num;
            sb.clip_num = clip_num;
            sb.clip_id = c->id;
            sb.speaker = g.front().speaker.value_or("");
            sb.timeline_start = g.front().timeline_start;
            sb.timeline_end = g.back().timeline_end;
            sb.words = g;

            std::string body;
            std::string norm_joined;
            for (size_t k = 0; k < g.size(); ++k) {
                if (k > 0) body.push_back(' ');
                body += g[k].text;
                const std::string nt = normalize_spoken_token(g[k].text);
                if (!nt.empty()) {
                    if (!norm_joined.empty()) norm_joined.push_back(' ');
                    norm_joined += nt;
                }
            }
            sb.text = body;
            sb.word_fingerprint = djb2_hex8(norm_joined);

            md << "[s" << sent_num << "] ";
            if (!sb.speaker.empty()) md << "**" << sb.speaker << ":** ";
            md << sb.text << "\n";
            stamp_src << "s" << sent_num << ":" << sb.word_fingerprint << ";";
            out.sentences.push_back(std::move(sb));
        }

        // Trailing silence inside clip >= 0.50s
        if (c->end() - clip_words.back().timeline_end >= 0.50) {
            const double dur = c->end() - clip_words.back().timeline_end;
            out.silences.push_back({clip_num, c->id, sent_num, clip_words.back().timeline_end, c->end(), dur});
            md << "[silence=" << std::fixed << std::setprecision(1) << dur << "s]\n";
            stamp_src << "sil_end" << clip_num << ":" << std::fixed << std::setprecision(2) << dur << ";";
        }
        md << "\n";
        out.clips.push_back(std::move(cb));
    }

    out.script_stamp = djb2_hex8(stamp_src.str());
    std::ostringstream final_md;
    final_md << "<!-- directcut:timeline.md script_stamp=" << out.script_stamp << " -->\n\n" << md.str();
    out.markdown = final_md.str();
    return out;
}

ScriptEditPlan plan_timeline_script_edit(
    const Project& project,
    const std::string& edited_markdown,
    const std::string& expected_stamp,
    double cut_pad_sec
) {
    ScriptEditPlan plan;
    plan.cut_pad_sec = std::clamp(cut_pad_sec, 0.0, 0.25);

    const ScriptReadResult base = build_timeline_script_read(project);
    plan.current_stamp = base.script_stamp;

    // Extract optional embedded script_stamp from markdown header comment if explicit stamp omitted.
    std::string stamp_to_check = trim_ws(expected_stamp);
    if (stamp_to_check.empty()) {
        const auto pos = edited_markdown.find("script_stamp=");
        if (pos != std::string::npos) {
            size_t b = pos + 13;
            size_t e = b;
            while (e < edited_markdown.size() && std::isxdigit(static_cast<unsigned char>(edited_markdown[e]))) ++e;
            if (e > b) stamp_to_check = to_lower_ascii(edited_markdown.substr(b, e - b));
        }
    } else {
        stamp_to_check = to_lower_ascii(stamp_to_check);
    }
    plan.provided_stamp = stamp_to_check;

    if (!stamp_to_check.empty() && stamp_to_check != base.script_stamp) {
        plan.ok = false;
        plan.stale = true;
        plan.error = "Stale script_stamp (provided " + stamp_to_check + ", current " + base.script_stamp +
                     "): timeline changed since read. Call script_edit(action=\"read\") again.";
        return plan;
    }

    // Build lookup tables from base snapshot.
    std::unordered_map<int, const ScriptClipBlock*> base_clips;
    for (const auto& cb : base.clips) base_clips[cb.clip_num] = &cb;
    std::unordered_map<int, const ScriptSentenceBlock*> base_sents;
    for (const auto& sb : base.sentences) base_sents[sb.sentence_num] = &sb;

    // Parse edited markdown line by line.
    std::vector<int> parsed_clip_order;
    std::unordered_set<int> kept_clips;
    std::unordered_map<int, std::string> kept_sentences; // sentence_num -> edited text
    struct ParsedSilence {
        int clip_num = 0;
        int after_sent = 0;
        double seconds = 0.0;
    };
    std::vector<ParsedSilence> parsed_silences;

    int cur_clip_num = 0;
    int last_sent_in_clip = 0;

    // Strip Markdown strikethrough spans (`~~deleted text~~`) before line parsing so both
    // direct deletion and `~~...~~` strikethrough syntax work seamlessly for words, sentences, and silences.
    auto strip_strikethrough = [](const std::string& src) -> std::string {
        std::string out;
        out.reserve(src.size());
        size_t pos = 0;
        while (pos < src.size()) {
            const auto open = src.find("~~", pos);
            if (open == std::string::npos) {
                out.append(src, pos, std::string::npos);
                break;
            }
            const auto close = src.find("~~", open + 2);
            if (close == std::string::npos) {
                out.append(src, pos, std::string::npos);
                break;
            }
            out.append(src, pos, open - pos);
            // Preserve newlines if a strikethrough spans across lines.
            for (size_t k = open + 2; k < close; ++k) {
                if (src[k] == '\n') out.push_back('\n');
            }
            pos = close + 2;
        }
        return out;
    };
    const std::string normalized_md = strip_strikethrough(edited_markdown);

    std::istringstream iss(normalized_md);
    std::string line;
    while (std::getline(iss, line)) {
        const std::string t = trim_ws(line);
        if (t.empty() || t.rfind("<!--", 0) == 0) continue;

        // Clip heading: "## [cN] ..."
        if (t.rfind("##", 0) == 0) {
            const auto lb = t.find("[c");
            const auto rb = (lb != std::string::npos) ? t.find(']', lb + 2) : std::string::npos;
            if (lb != std::string::npos && rb != std::string::npos && rb > lb + 2) {
                try {
                    const int cn = std::stoi(t.substr(lb + 2, rb - (lb + 2)));
                    if (base_clips.count(cn)) {
                        cur_clip_num = cn;
                        last_sent_in_clip = 0;
                        if (kept_clips.insert(cn).second) parsed_clip_order.push_back(cn);
                    }
                } catch (...) {}
            }
            continue;
        }

        // Silence tag: "[silence=1.2s]"
        if (t.rfind("[silence=", 0) == 0) {
            const auto rb = t.find(']');
            if (rb != std::string::npos && rb > 9) {
                std::string num_s = t.substr(9, rb - 9);
                if (!num_s.empty() && (num_s.back() == 's' || num_s.back() == 'S')) num_s.pop_back();
                try {
                    const double sec = std::max(0.0, std::stod(num_s));
                    parsed_silences.push_back({cur_clip_num, last_sent_in_clip, sec});
                } catch (...) {}
            }
            continue;
        }

        // Sentence line: "[sN] optional **Speaker:** text..."
        if (t.rfind("[s", 0) == 0) {
            const auto rb = t.find(']');
            if (rb != std::string::npos && rb > 2) {
                int sn = 0;
                try { sn = std::stoi(t.substr(2, rb - 2)); } catch (...) { sn = 0; }
                if (sn > 0) {
                    if (!base_sents.count(sn)) {
                        plan.ok = false;
                        plan.tampered = true;
                        plan.error = "Transcript tampering detected: unknown sentence tag [s" + std::to_string(sn) + "].";
                        return plan;
                    }
                    std::string body = trim_ws(t.substr(rb + 1));
                    // Strip optional markdown speaker prefix "**Speaker:** "
                    if (body.rfind("**", 0) == 0) {
                        const auto close_b = body.find("**", 2);
                        if (close_b != std::string::npos) {
                            body = trim_ws(body.substr(close_b + 2));
                            if (!body.empty() && body.front() == ':') body = trim_ws(body.substr(1));
                        }
                    }
                    kept_sentences[sn] = body;
                    const int owning_clip = base_sents[sn]->clip_num;
                    if (kept_clips.insert(owning_clip).second) parsed_clip_order.push_back(owning_clip);
                    cur_clip_num = owning_clip;
                    last_sent_in_clip = sn;
                }
            }
            continue;
        }

        // Visual-only placeholder "[visual: ...]" keeps current clip intact.
        if (t.rfind("[visual:", 0) == 0) continue;

        // Unrecognized non-heading spoken line added by LLM without [sN] tag -> reject as tampering!
        if (!t.empty() && t[0] != '#' && t[0] != '[' && t[0] != '>') {
            plan.ok = false;
            plan.tampered = true;
            plan.error = "Transcript tampering detected: unindexed text line \"" + t.substr(0, 48) +
                         "\" — script_edit can only delete or reorder existing [cN]/[sN] items, not invent speech.";
            return plan;
        }
    }

    // Check clip reordering.
    std::vector<int> orig_kept_order;
    for (const auto& cb : base.clips) {
        if (kept_clips.count(cb.clip_num)) orig_kept_order.push_back(cb.clip_num);
    }
    plan.kept_clip_order = parsed_clip_order;
    if (parsed_clip_order.size() == orig_kept_order.size() && parsed_clip_order != orig_kept_order) {
        plan.reordered = true;
        std::ostringstream oss;
        for (size_t i = 0; i < parsed_clip_order.size(); ++i) {
            if (i > 0) oss << " -> ";
            oss << "[c" << parsed_clip_order[i] << "]";
        }
        plan.operations.push_back({"reorder_clips", "timeline", 0.0, 0.0, 0.0, oss.str()});
    }

    // 1. Deleted whole clips.
    for (const auto& cb : base.clips) {
        if (!kept_clips.count(cb.clip_num)) {
            const double dur = std::max(0.0, cb.timeline_end - cb.timeline_start);
            plan.cut_ranges.push_back({cb.clip_id, cb.timeline_start, cb.timeline_end, "delete_clip [c" + std::to_string(cb.clip_num) + "]"});
            plan.operations.push_back({"delete_clip", "[c" + std::to_string(cb.clip_num) + "]", cb.timeline_start, cb.timeline_end, dur, cb.name});
            ++plan.removed_clips;
            plan.estimated_removed_sec += dur;
        }
    }

    // 2. Sentence deletions & sub-sentence word deletions (with strict tamper verification).
    for (const auto& sb : base.sentences) {
        if (!kept_clips.count(sb.clip_num)) continue; // whole clip already deleted

        auto it = kept_sentences.find(sb.sentence_num);
        if (it == kept_sentences.end() || trim_ws(it->second).empty()) {
            const double dur = std::max(0.0, sb.timeline_end - sb.timeline_start);
            plan.cut_ranges.push_back({sb.clip_id, sb.timeline_start, sb.timeline_end, "delete_sentence [s" + std::to_string(sb.sentence_num) + "]"});
            plan.operations.push_back({"delete_sentence", "[s" + std::to_string(sb.sentence_num) + "]", sb.timeline_start, sb.timeline_end, dur, sb.text});
            ++plan.removed_sentences;
            plan.removed_words += static_cast<int>(sb.words.size());
            plan.estimated_removed_sec += dur;
            continue;
        }

        // Verify edited sentence tokens are an ordered subsequence of original sentence tokens (anti-tamper!).
        const auto edited_tokens = split_normalized_tokens(it->second);
        std::vector<std::string> orig_tokens;
        orig_tokens.reserve(sb.words.size());
        for (const auto& w : sb.words) orig_tokens.push_back(normalize_spoken_token(w.text));

        std::vector<bool> word_kept(sb.words.size(), false);
        size_t oi = 0;
        for (const auto& et : edited_tokens) {
            bool matched = false;
            while (oi < orig_tokens.size()) {
                if (orig_tokens[oi] == et) {
                    word_kept[oi] = true;
                    ++oi;
                    matched = true;
                    break;
                }
                ++oi;
            }
            if (!matched) {
                plan.ok = false;
                plan.tampered = true;
                plan.error = "Transcript tampering detected in [s" + std::to_string(sb.sentence_num) +
                             "]: unexpected word '" + et +
                             "' — script_edit can only delete or reorder existing spoken words, not rewrite speech.";
                return plan;
            }
        }

        // Collect contiguous runs of deleted words inside this sentence with breath-padding cut_pad_sec.
        size_t i = 0;
        while (i < sb.words.size()) {
            if (word_kept[i]) { ++i; continue; }
            size_t j = i;
            while (j < sb.words.size() && !word_kept[j]) ++j;
            const double orig_cs = sb.words[i].timeline_start;
            const double orig_ce = sb.words[j - 1].timeline_end;
            double cs = orig_cs;
            double ce = orig_ce;
            if (i > 0) {
                const double prev_end = sb.words[i - 1].timeline_end;
                const double gap_before = std::max(0.0, orig_cs - prev_end);
                const double keep_before = std::min(plan.cut_pad_sec, gap_before * 0.5);
                cs = std::min(orig_cs, std::max(prev_end + keep_before, orig_cs - plan.cut_pad_sec * 0.25));
            }
            if (j < sb.words.size()) {
                const double next_start = sb.words[j].timeline_start;
                const double gap_after = std::max(0.0, next_start - orig_ce);
                const double keep_after = std::min(plan.cut_pad_sec, gap_after * 0.5);
                ce = std::max(orig_ce, std::min(next_start - keep_after, orig_ce + plan.cut_pad_sec * 0.25));
            }
            if (ce - cs >= 0.02) {
                std::string del_txt;
                for (size_t k = i; k < j; ++k) {
                    if (k > i) del_txt.push_back(' ');
                    del_txt += sb.words[k].text;
                }
                plan.cut_ranges.push_back({sb.clip_id, cs, ce, "delete_words in [s" + std::to_string(sb.sentence_num) + "]"});
                plan.operations.push_back({"delete_words", "[s" + std::to_string(sb.sentence_num) + "]", cs, ce, ce - cs, del_txt});
                plan.removed_words += static_cast<int>(j - i);
                plan.estimated_removed_sec += (ce - cs);
            }
            i = j;
        }
    }

    // 3. Silence marker deletions or shortenings.
    for (const auto& sil : base.silences) {
        if (!kept_clips.count(sil.clip_num)) continue;
        // Find matching silence tag in edited markdown.
        const ParsedSilence* found = nullptr;
        for (const auto& ps : parsed_silences) {
            if (ps.clip_num == sil.clip_num && ps.after_sent == sil.after_sentence_num) {
                found = &ps;
                break;
            }
        }
        if (!found) {
            const double cs = sil.timeline_start + plan.cut_pad_sec;
            const double ce = sil.timeline_end - plan.cut_pad_sec;
            if (ce - cs >= 0.04) {
                plan.cut_ranges.push_back({sil.clip_id, cs, ce, "delete_silence"});
                plan.operations.push_back({"delete_silence", "[c" + std::to_string(sil.clip_num) + "]", cs, ce, ce - cs, "removed silence"});
                ++plan.removed_silences;
                plan.estimated_removed_sec += (ce - cs);
            }
        } else if (found->seconds + 0.05 < sil.duration) {
            const double keep = std::max(0.0, found->seconds);
            const double trim_total = sil.duration - keep;
            const double cs = sil.timeline_start + keep * 0.5;
            const double ce = sil.timeline_end - keep * 0.5;
            if (trim_total >= 0.05 && ce - cs >= 0.04) {
                plan.cut_ranges.push_back({sil.clip_id, cs, ce, "shorten_silence"});
                plan.operations.push_back({"shorten_silence", "[c" + std::to_string(sil.clip_num) + "]", cs, ce, ce - cs, "shortened silence"});
                ++plan.removed_silences;
                plan.estimated_removed_sec += (ce - cs);
            }
        }
    }

    plan.ok = true;
    std::ostringstream sum;
    sum << "Plan validated (stamp=" << plan.current_stamp << "): "
        << plan.operations.size() << " op(s), removing ~"
        << std::fixed << std::setprecision(2) << plan.estimated_removed_sec << "s"
        << " (clips=" << plan.removed_clips << ", sentences=" << plan.removed_sentences
        << ", words=" << plan.removed_words << ", silences=" << plan.removed_silences
        << (plan.reordered ? ", reordered=true" : "") << ").";
    plan.summary = sum.str();
    return plan;
}

LinkedCutResult apply_timeline_script_edit(
    Project& project,
    const ScriptEditPlan& plan
) {
    LinkedCutResult res;
    if (!plan.ok) return res;

    std::vector<ClipCutRange> adjusted_cuts = plan.cut_ranges;

    // 1. Optional clip reordering (video + linked audio moved together; locked-track groups stay intact;
    //    whole-deleted clips are removed before compact re-layout to prevent overlap / stale ripple cuts).
    if (plan.reordered && !plan.kept_clip_order.empty()) {
        const ScriptReadResult base = build_timeline_script_read(project);
        std::unordered_map<int, ScriptClipBlock> clip_map;
        std::unordered_set<int> kept_set(plan.kept_clip_order.begin(), plan.kept_clip_order.end());
        double cursor = 1e18;
        for (const auto& cb : base.clips) {
            clip_map[cb.clip_num] = cb;
            cursor = std::min(cursor, cb.timeline_start);
        }
        if (cursor > 1e17) cursor = 0.0;

        auto group_has_locked_track = [&](const ScriptClipBlock& cb) -> bool {
            for (const auto& cid : cb.linked_clip_ids) {
                if (const auto* mc = project.find_clip(cid)) {
                    if (project.is_track_locked(mc->track_id)) return true;
                }
            }
            return false;
        };

        // Step 1a: Directly remove whole-deleted clips (and their linked A/V peers) if unlocked,
        //          and strip their delete_clip ranges from adjusted_cuts so no conflicting second pass runs.
        std::set<std::string> erase_ids;
        std::set<std::string> erased_primary_ids;
        for (const auto& cb : base.clips) {
            if (kept_set.count(cb.clip_num)) continue;
            if (group_has_locked_track(cb)) continue; // Protect locked A/V pairs from partial deletion
            erased_primary_ids.insert(cb.clip_id);
            for (const auto& cid : cb.linked_clip_ids) erase_ids.insert(cid);
            ++res.segments_cut;
            res.removed_seconds += std::max(0.0, cb.timeline_end - cb.timeline_start);
        }
        if (!erase_ids.empty()) {
            project.clips.erase(std::remove_if(project.clips.begin(), project.clips.end(), [&](const Clip& c) {
                return erase_ids.count(c.id) > 0;
            }), project.clips.end());
            adjusted_cuts.erase(std::remove_if(adjusted_cuts.begin(), adjusted_cuts.end(), [&](const ClipCutRange& cr) {
                return erased_primary_ids.count(cr.clip_id) > 0;
            }), adjusted_cuts.end());
        }

        // Step 1b: Re-pack kept unlocked linked A/V groups in requested order (all-or-nothing per linked group).
        std::unordered_map<std::string, double> clip_delta;
        int moved_groups = 0;
        for (int cn : plan.kept_clip_order) {
            auto it = clip_map.find(cn);
            if (it == clip_map.end()) continue;
            const auto& cb = it->second;
            const double span = std::max(0.0, cb.timeline_end - cb.timeline_start);
            if (group_has_locked_track(cb)) {
                // Keep locked linked A/V group pinned together in place to preserve A/V sync.
                clip_delta[cb.clip_id] = 0.0;
                cursor = std::max(cursor, cb.timeline_end);
                continue;
            }
            const double delta = cursor - cb.timeline_start;
            clip_delta[cb.clip_id] = delta;
            for (const auto& cid : cb.linked_clip_ids) {
                if (auto* mc = project.find_clip_mut(cid)) {
                    mc->start = std::max(0.0, project.snap_frame(mc->start + delta));
                }
            }
            ++moved_groups;
            cursor = project.snap_frame(cursor + span);
        }
        for (auto& cr : adjusted_cuts) {
            auto dit = clip_delta.find(cr.clip_id);
            if (dit != clip_delta.end()) {
                cr.timeline_start = std::max(0.0, cr.timeline_start + dit->second);
                cr.timeline_end = std::max(cr.timeline_start, cr.timeline_end + dit->second);
            }
        }
        res.clips_modified += moved_groups + static_cast<int>(erase_ids.size());
        project.sanitize();
    }

    // 2. Apply remaining linked A/V sub-cuts atomically.
    if (!adjusted_cuts.empty()) {
        const auto cut_res = ripple_cut_linked_ranges(project, adjusted_cuts);
        res.segments_cut += cut_res.segments_cut;
        res.clips_modified += cut_res.clips_modified;
        res.removed_seconds += cut_res.removed_seconds;
    }
    return res;
}

// ============================================================================
// #74 transcript_edit — Word-Level Editing, Fillers & Silence Compression
// ============================================================================

std::vector<TimelineWordItem> extract_timeline_words(
    const Project& project,
    const std::string& clip_id_filter
) {
    std::vector<TimelineWordItem> out;
    const auto primary = collect_primary_script_clips(project, clip_id_filter);

    for (size_t ci = 0; ci < primary.size(); ++ci) {
        const Clip* c = primary[ci];
        const auto tr = lookup_clip_transcript(project, *c);
        if (!tr.has_value() || tr->empty()) continue;

        const auto grp = project.linked_ids({c->id});
        std::vector<std::string> linked_vec(grp.begin(), grp.end());
        const double sp = std::max(0.05, c->speed);
        const double src_begin = c->source_start;
        const double src_end = c->source_start + c->source_length();

        const size_t clip_first_idx = out.size();
        for (size_t wi = 0; wi < tr->words.size(); ++wi) {
            const auto& w = tr->words[wi];
            if (w.end <= src_begin + 0.01 || w.start >= src_end - 0.01) continue;
            const double ws = std::clamp(w.start, src_begin, src_end);
            const double we = std::clamp(w.end, ws, src_end);
            const double tl_s = std::clamp(c->start + (ws - src_begin) / sp, c->start, c->end());
            const double tl_e = std::clamp(c->start + (we - src_begin) / sp, tl_s, c->end());
            if (tl_e - tl_s < 0.005) continue;

            TimelineWordItem item;
            item.word_id = "w_" + std::to_string(ci + 1) + "_" + std::to_string(wi);
            item.clip_id = c->id;
            item.linked_clip_ids = linked_vec;
            item.asset_id = c->asset_id.value_or("");
            item.text = w.text;
            item.speaker = w.speaker;
            item.source_start = ws;
            item.source_end = we;
            item.timeline_start = tl_s;
            item.timeline_end = tl_e;
            item.is_filler = is_single_filler_token(normalize_spoken_token(w.text), true, true);
            out.push_back(std::move(item));
        }

        // Mark 2-word English fillers ("you know", "i mean", etc.) and inter-word gap_after_sec.
        for (size_t i = clip_first_idx; i < out.size(); ++i) {
            if (i + 1 < out.size()) {
                out[i].gap_after_sec = std::max(0.0, out[i + 1].timeline_start - out[i].timeline_end);
                const std::string a = normalize_spoken_token(out[i].text);
                const std::string b = normalize_spoken_token(out[i + 1].text);
                if (is_two_word_en_filler(a, b) && out[i].gap_after_sec < 0.35) {
                    out[i].is_filler = true;
                    out[i + 1].is_filler = true;
                }
            } else {
                out[i].gap_after_sec = std::max(0.0, c->end() - out[i].timeline_end);
            }
        }
    }
    return out;
}

std::vector<std::string> detect_filler_word_ids(
    const std::vector<TimelineWordItem>& words,
    const std::vector<std::string>& languages
) {
    bool allow_en = languages.empty();
    bool allow_zh = languages.empty();
    for (const auto& l : languages) {
        const std::string low = to_lower_ascii(trim_ws(l));
        if (low == "all" || low == "auto") { allow_en = true; allow_zh = true; }
        else if (low.rfind("en", 0) == 0) allow_en = true;
        else if (low.rfind("zh", 0) == 0 || low == "cn" || low == "chinese") allow_zh = true;
    }

    std::vector<std::string> ids;
    std::unordered_set<std::string> seen;
    for (size_t i = 0; i < words.size(); ++i) {
        const std::string n0 = normalize_spoken_token(words[i].text);
        if (is_single_filler_token(n0, allow_en, allow_zh)) {
            if (seen.insert(words[i].word_id).second) ids.push_back(words[i].word_id);
        }
        if (allow_en && i + 1 < words.size() && words[i].clip_id == words[i + 1].clip_id && words[i].gap_after_sec < 0.35) {
            const std::string n1 = normalize_spoken_token(words[i + 1].text);
            if (is_two_word_en_filler(n0, n1)) {
                if (seen.insert(words[i].word_id).second) ids.push_back(words[i].word_id);
                if (seen.insert(words[i + 1].word_id).second) ids.push_back(words[i + 1].word_id);
            }
        }
    }
    return ids;
}

TranscriptEditResult delete_timeline_words(
    Project& project,
    const std::vector<std::string>& word_ids,
    const std::string& clip_id_filter,
    double cut_pad_sec,
    bool dry_run
) {
    TranscriptEditResult res;
    res.action = "delete_words";
    res.dry_run = dry_run;
    const double pad = std::clamp(cut_pad_sec, 0.0, 0.25);

    const auto all_words = extract_timeline_words(project, clip_id_filter);
    std::unordered_set<std::string> want(word_ids.begin(), word_ids.end());

    // Build contiguous deleted runs per clip so bidirectional cut_pad_sec never eats into adjacent kept words.
    size_t i = 0;
    while (i < all_words.size()) {
        if (!want.count(all_words[i].word_id)) { ++i; continue; }
        const std::string cid = all_words[i].clip_id;
        size_t j = i;
        while (j < all_words.size() && all_words[j].clip_id == cid && want.count(all_words[j].word_id)) {
            res.matched_word_ids.push_back(all_words[j].word_id);
            ++j;
        }
        const double orig_cs = all_words[i].timeline_start;
        const double orig_ce = all_words[j - 1].timeline_end;
        double cs = orig_cs;
        double ce = orig_ce;
        if (i > 0 && all_words[i - 1].clip_id == cid) {
            const double prev_end = all_words[i - 1].timeline_end;
            const double gap_before = std::max(0.0, orig_cs - prev_end);
            const double keep_before = std::min(pad, gap_before * 0.5);
            cs = std::min(orig_cs, std::max(prev_end + keep_before, orig_cs - pad * 0.25));
        }
        if (j < all_words.size() && all_words[j].clip_id == cid) {
            const double next_start = all_words[j].timeline_start;
            const double gap_after = std::max(0.0, next_start - orig_ce);
            const double keep_after = std::min(pad, gap_after * 0.5);
            ce = std::max(orig_ce, std::min(next_start - keep_after, orig_ce + pad * 0.25));
        }
        if (ce - cs >= 0.02) {
            res.cut_ranges.push_back({cid, cs, ce, "delete_words"});
        }
        i = j;
    }

    res.words_targeted = static_cast<int>(res.matched_word_ids.size());
    if (dry_run) {
        res.segments_cut = static_cast<int>(res.cut_ranges.size());
        for (const auto& cr : res.cut_ranges) res.removed_seconds += (cr.timeline_end - cr.timeline_start);
        return res;
    }

    const auto applied = ripple_cut_linked_ranges(project, res.cut_ranges);
    res.segments_cut = applied.segments_cut;
    res.clips_modified = applied.clips_modified;
    res.removed_seconds = applied.removed_seconds;
    return res;
}

TranscriptEditResult compress_timeline_silences(
    Project& project,
    const std::string& clip_id_filter,
    const std::string& mode,
    std::optional<double> max_pause_sec,
    std::optional<double> min_pause_sec,
    double cut_pad_sec,
    bool dry_run
) {
    TranscriptEditResult res;
    res.action = "compress_silences";
    res.dry_run = dry_run;
    const std::string m = to_lower_ascii(trim_ws(mode.empty() ? "natural" : mode));
    res.mode = m;

    double min_p = 0.50;
    double max_p = 0.25;
    if (m == "tight") { min_p = 0.25; max_p = 0.12; }
    else if (m == "natural") { min_p = 0.50; max_p = 0.25; }
    else if (m == "broadcast") { min_p = 0.70; max_p = 0.35; }
    else if (m == "custom") { min_p = 0.45; max_p = 0.20; }
    if (min_pause_sec.has_value()) min_p = std::clamp(*min_pause_sec, 0.08, 30.0);
    if (max_pause_sec.has_value()) max_p = std::clamp(*max_pause_sec, 0.02, 10.0);
    max_p = std::min(max_p, std::max(0.02, min_p - 0.04));
    (void)cut_pad_sec;

    const auto words = extract_timeline_words(project, clip_id_filter);
    if (!words.empty()) {
        // Group words by clip_id so leading, inter-word, and trailing pauses (including after filler-split) are all compressed.
        size_t i = 0;
        while (i < words.size()) {
            const std::string cid = words[i].clip_id;
            size_t j = i;
            while (j < words.size() && words[j].clip_id == cid) ++j;
            const Clip* clip = project.find_clip(cid);
            const double half_keep = max_p * 0.5;

            // 1. Leading pause before first word in clip (e.g., right half after a prior filler cut).
            if (clip) {
                const double lead_gap = words[i].timeline_start - clip->start;
                if (lead_gap > min_p) {
                    const double cs = clip->start;
                    const double ce = words[i].timeline_start - half_keep;
                    if (ce - cs >= 0.03) {
                        res.cut_ranges.push_back({cid, cs, ce, "compress_leading_pause"});
                    }
                }
            }

            // 2. Inter-word pauses inside the clip.
            for (size_t k = i; k + 1 < j; ++k) {
                const double gap_s = words[k].timeline_end;
                const double gap_e = words[k + 1].timeline_start;
                if (gap_e - gap_s > min_p) {
                    const double cs = gap_s + half_keep;
                    const double ce = gap_e - half_keep;
                    if (ce - cs >= 0.03) {
                        res.cut_ranges.push_back({cid, cs, ce, "compress_pause"});
                    }
                }
            }

            // 3. Trailing pause after last word in clip.
            if (clip) {
                const double trail_gap = clip->end() - words[j - 1].timeline_end;
                if (trail_gap > min_p) {
                    const double cs = words[j - 1].timeline_end + half_keep;
                    const double ce = clip->end();
                    if (ce - cs >= 0.03) {
                        res.cut_ranges.push_back({cid, cs, ce, "compress_trailing_pause"});
                    }
                }
            }
            i = j;
        }
    } else {
        // No transcript cached -> fall back to audio silence detection (Silero-VAD ONNX or 20ms RMS).
        SilenceCutOptions sopts;
        sopts.clip_id = clip_id_filter;
        sopts.min_silence_sec = min_p;
        sopts.padding_sec = max_p * 0.5;
        sopts.dry_run = true;
        Project copy = project;
        const auto srep = remove_silences_in_project(copy, sopts);
        res.vad_backend = srep.vad_backend;
        for (const auto& sp : srep.silences) {
            // Find owning clip at midpoint of silence span.
            const double mid = 0.5 * (sp.start + sp.end);
            for (const auto& c : project.clips) {
                if (!c.plays_source()) continue;
                if (!clip_id_filter.empty() && !project.linked_ids({clip_id_filter}).count(c.id)) continue;
                if (mid >= c.start && mid <= c.end()) {
                    res.cut_ranges.push_back({c.id, sp.start, sp.end, "compress_audio_silence"});
                    break;
                }
            }
        }
    }

    if (dry_run) {
        res.segments_cut = static_cast<int>(res.cut_ranges.size());
        for (const auto& cr : res.cut_ranges) res.removed_seconds += (cr.timeline_end - cr.timeline_start);
        return res;
    }

    const auto applied = ripple_cut_linked_ranges(project, res.cut_ranges);
    res.segments_cut = applied.segments_cut;
    res.clips_modified = applied.clips_modified;
    res.removed_seconds = applied.removed_seconds;
    return res;
}

} // namespace directcut
