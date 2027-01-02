// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

using namespace mcp_detail;

namespace {

struct SpeechIsland {
    double start = 0.0;
    double end = 0.0;
    double peak_rms = 0.0;
};

struct ScriptLineSpec {
    std::string primary;
    std::string secondary;
    std::string clip_id;
    std::optional<double> explicit_start;
    std::optional<double> explicit_end;
};

// Detects speech islands in a stereo 48kHz PCM slice [in_sec, in_sec + dur_sec] using 10ms RMS energy envelope.
std::vector<SpeechIsland> detect_speech_islands_48k(
    const std::vector<float>& stereo_pcm,
    double in_sec,
    double dur_sec,
    double threshold_db,
    double min_silence_ms
) {
    constexpr int kSr = 48000;
    constexpr int kHop = 480; // 10ms per frame
    const size_t total_frames = stereo_pcm.size() / 2u;
    if (total_frames < static_cast<size_t>(kHop) || dur_sec <= 0.02) return {};

    const size_t f_start = std::min(total_frames, static_cast<size_t>(std::max(0.0, std::floor(in_sec * kSr))));
    const size_t f_end = std::min(total_frames, static_cast<size_t>(std::ceil((in_sec + dur_sec) * kSr)));
    if (f_end <= f_start + static_cast<size_t>(kHop)) return {};

    const double thresh_lin = std::pow(10.0, std::clamp(threshold_db, -70.0, -6.0) / 20.0);
    const size_t num_bins = (f_end - f_start) / static_cast<size_t>(kHop);
    std::vector<double> bin_rms(num_bins, 0.0);
    double max_rms = 0.0;
    for (size_t b = 0; b < num_bins; ++b) {
        double sum_sq = 0.0;
        const size_t base = f_start + b * static_cast<size_t>(kHop);
        for (int k = 0; k < kHop; ++k) {
            const double l = stereo_pcm[(base + static_cast<size_t>(k)) * 2u];
            const double r = stereo_pcm[(base + static_cast<size_t>(k)) * 2u + 1u];
            const double m = 0.5 * (l + r);
            sum_sq += m * m;
        }
        bin_rms[b] = std::sqrt(sum_sq / static_cast<double>(kHop));
        if (bin_rms[b] > max_rms) max_rms = bin_rms[b];
    }
    if (max_rms < 1e-5) return {};

    // Adaptive floor ensures quiet recordings still detect speech while respecting user's threshold_db
    const double eff_thresh = std::min(thresh_lin, max_rms * 0.22);
    const size_t min_sil_bins = static_cast<size_t>(std::max<long>(1L, std::lround(std::clamp(min_silence_ms, 20.0, 2000.0) / 10.0)));

    std::vector<bool> active(num_bins, false);
    for (size_t b = 0; b < num_bins; ++b) active[b] = (bin_rms[b] >= eff_thresh);

    // Bridge short silence gaps shorter than min_silence_ms so words inside a phrase don't split
    size_t i = 0;
    while (i < num_bins) {
        if (active[i]) { ++i; continue; }
        size_t j = i;
        while (j < num_bins && !active[j]) ++j;
        if (i > 0 && j < num_bins && (j - i) < min_sil_bins) {
            for (size_t k = i; k < j; ++k) active[k] = true;
        }
        i = j;
    }

    std::vector<SpeechIsland> out;
    i = 0;
    while (i < num_bins) {
        if (!active[i]) { ++i; continue; }
        size_t j = i;
        double peak = 0.0;
        while (j < num_bins && active[j]) {
            if (bin_rms[j] > peak) peak = bin_rms[j];
            ++j;
        }
        const double st = static_cast<double>(i) * 0.01;
        const double en = static_cast<double>(j) * 0.01;
        if (en - st >= 0.04) out.push_back({st, en, peak});
        i = j;
    }
    return out;
}

double text_speech_weight(const std::string& s) {
    double w = 0.0;
    size_t i = 0;
    while (i < s.size()) {
        const unsigned char b = static_cast<unsigned char>(s[i]);
        if (b >= 0x80u) {
            const size_t len = ((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u);
            i += std::min(len, s.size() - i);
            w += 1.6; // CJK syllable weight
        } else if (std::isalnum(b)) {
            while (i < s.size() && std::isalnum(static_cast<unsigned char>(s[i]))) ++i;
            w += 2.2; // Latin word weight
        } else {
            ++i;
        }
    }
    return std::max(1.0, w);
}

std::vector<CaptionWord> build_word_timings(const std::string& text, double t0, double t1) {
    std::vector<std::string> tokens;
    size_t i = 0;
    const size_t n = text.size();
    while (i < n) {
        const unsigned char b = static_cast<unsigned char>(text[i]);
        if (std::isspace(b)) { ++i; continue; }
        if (b >= 0x80u) {
            const size_t len = ((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u);
            const size_t take = std::min(len, n - i);
            tokens.push_back(text.substr(i, take));
            i += take;
        } else {
            const size_t st = i;
            while (i < n && !std::isspace(static_cast<unsigned char>(text[i])) && static_cast<unsigned char>(text[i]) < 0x80u) {
                ++i;
            }
            tokens.push_back(text.substr(st, i - st));
        }
    }
    std::vector<CaptionWord> out;
    if (tokens.empty() || t1 <= t0) return out;
    const double span = t1 - t0;
    double cur = t0;
    const double step = span / static_cast<double>(tokens.size());
    for (size_t k = 0; k < tokens.size(); ++k) {
        const double nxt = (k + 1 == tokens.size()) ? t1 : (cur + step);
        out.push_back({round3(cur), round3(nxt), tokens[k]});
        cur = nxt;
    }
    return out;
}

// Optional loopback-only Qwen3-ForcedAligner probe (strictly 127.0.0.1 / localhost).
bool try_qwen_loopback_align(
    const std::string& raw_url,
    const std::string& audio_path,
    const std::string& text,
    double& out_start,
    double& out_end
) {
    if (raw_url.empty()) return false;
    const std::string low = to_lower(trim_str(raw_url));
    if (low.rfind("http://127.0.0.1:", 0) != 0 && low.rfind("http://localhost:", 0) != 0) {
        return false; // SSRF guard: only loopback local aligner endpoints allowed
    }
    const size_t colon = raw_url.find(':', 7);
    if (colon == std::string::npos) return false;
    const size_t slash = raw_url.find('/', colon);
    const std::string port_s = raw_url.substr(colon + 1, slash == std::string::npos ? std::string::npos : slash - colon - 1);
    const std::string path = (slash == std::string::npos) ? "/align" : raw_url.substr(slash);
    int port = 0;
    try { port = std::stoi(port_s); } catch (...) { return false; }
    if (port < 1 || port > 65535) return false;

    const nlohmann::json body = {{"audio_path", audio_path}, {"text", text}};
    const auto resp = loopback_http_request(static_cast<uint16_t>(port), "POST", path, body.dump(), "127.0.0.1");
    if (resp.status_code != 200 || resp.body.empty()) return false;
    try {
        const auto j = nlohmann::json::parse(resp.body);
        if (j.contains("start") && j.contains("end") && j["start"].is_number() && j["end"].is_number()) {
            const double s = j["start"].get<double>();
            const double e = j["end"].get<double>();
            if (e > s + 0.04) { out_start = s; out_end = e; return true; }
        }
    } catch (...) {}
    return false;
}

} // namespace

nlohmann::json McpEngine::handle_align_script_to_audio_locked(
    const nlohmann::json& args,
    const std::string& client_name,
    DraftSession* draft,
    DispatchResult& meta
) {
    EditorModel& active = draft ? draft->model : model_;
    const Project& p = active.project();

    if (!args.contains("script") || !args["script"].is_array() || args["script"].empty()) {
        throw ToolError("script array (non-empty) is required for align_script_to_audio.");
    }

    std::vector<ScriptLineSpec> lines;
    for (const auto& item : args["script"]) {
        ScriptLineSpec sp;
        if (item.is_string()) {
            sp.primary = trim_str(item.get<std::string>());
        } else if (item.is_object()) {
            sp.primary = trim_str(item.value("text", item.value("en", "")));
            sp.secondary = trim_str(item.value("zh", item.value("second", "")));
            sp.clip_id = trim_str(item.value("clip_id", ""));
            sp.explicit_start = opt_num(item, "start");
            sp.explicit_end = opt_num(item, "end");
        }
        if (!sp.primary.empty()) lines.push_back(std::move(sp));
    }
    if (lines.empty()) throw ToolError("No non-empty script lines provided.");

    const double threshold_db = std::clamp(opt_num(args, "threshold_db").value_or(-34.0), -70.0, -6.0);
    const double min_silence_ms = std::clamp(opt_num(args, "min_silence_ms").value_or(140.0), 20.0, 2000.0);
    const double pad_head_sec = std::clamp(opt_num(args, "pad_head_ms").value_or(40.0), 0.0, 500.0) / 1000.0;
    const double pad_tail_sec = std::clamp(opt_num(args, "pad_tail_ms").value_or(80.0), 0.0, 800.0) / 1000.0;
    const bool auto_trim_edges = args.value("auto_trim_edges", false);
    const bool write_captions = args.value("write_captions", true);
    const std::string qwen_url = trim_str(args.value("qwen_aligner_url", ""));

    // Resolve target clips or single asset
    struct TargetSpan {
        std::string clip_id;
        std::string link_id;
        std::string audio_path;
        double timeline_start = 0.0;
        double in_point = 0.0;
        double duration = 0.0;
        double speed = 1.0;
        double trim_head_delta = 0.0;
        double trim_tail_delta = 0.0;
    };
    std::vector<TargetSpan> targets;

    auto push_clip_target = [&](const Clip& c) {
        if (!c.asset_id.has_value()) return;
        const auto* a = p.find_asset(*c.asset_id);
        if (!a) return;
        if (c.kind == ClipKind::Video && !a->has_audio) return;
        if (c.kind != ClipKind::Audio && c.kind != ClipKind::Video) return;
        TargetSpan ts;
        ts.clip_id = c.id;
        ts.link_id = c.link_id.value_or("");
        ts.audio_path = a->playable_path.value_or(a->path);
        ts.timeline_start = c.start;
        ts.in_point = c.source_start;
        ts.duration = c.duration;
        ts.speed = std::max(0.1, c.speed);
        targets.push_back(std::move(ts));
    };

    if (args.contains("clip_ids") && args["clip_ids"].is_array() && !args["clip_ids"].empty()) {
        for (const auto& cid_j : args["clip_ids"]) {
            if (!cid_j.is_string()) continue;
            const std::string u = to_upper(trim_str(cid_j.get<std::string>()));
            for (const auto& c : p.clips) {
                if (to_upper(c.id) == u) { push_clip_target(c); break; }
            }
        }
    } else if (args.contains("asset_id") && args["asset_id"].is_string() && !trim_str(args["asset_id"].get<std::string>()).empty()) {
        const std::string q = trim_str(args["asset_id"].get<std::string>());
        const MediaAsset* a = nullptr;
        const std::string qu = to_upper(q);
        for (const auto& cand : p.assets) {
            if (to_upper(cand.id) == qu || cand.name == q) { a = &cand; break; }
        }
        std::string apath = a ? a->playable_path.value_or(a->path) : q;
        std::error_code ec;
        if (!fs::exists(utf8_to_path(apath), ec)) throw ToolError("Target asset_id/path not found: " + q);
        double dur = a ? a->duration : 0.0;
        if (dur <= 0.0) {
            auto pr = probe_media_file(apath);
            if (!pr.ok) throw ToolError("Failed to probe target audio: " + pr.error);
            dur = pr.asset.duration;
        }
        targets.push_back({"", "", apath, 0.0, 0.0, dur, 1.0, 0.0, 0.0});
    } else {
        // Default: dialogue clips on A1 (or V1 if audio lives on V1), sorted by timeline start
        std::vector<const Clip*> picked;
        if (!p.audio_tracks.empty()) {
            const std::string& a1 = p.audio_tracks[0].id;
            for (const auto& c : p.clips) if (c.track_id == a1 && c.kind == ClipKind::Audio) picked.push_back(&c);
        }
        if (picked.empty() && !p.video_tracks.empty()) {
            const std::string& v1 = p.video_tracks[0].id;
            for (const auto& c : p.clips) if (c.track_id == v1 && c.kind == ClipKind::Video) picked.push_back(&c);
        }
        std::sort(picked.begin(), picked.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
        for (const Clip* c : picked) push_clip_target(*c);
    }

    if (targets.empty()) throw ToolError("No audio-bearing clips or assets found to align script against.");

    // Cache decoded stereo PCM per file path
    std::map<std::string, std::vector<float>> pcm_cache;
    auto get_pcm = [&](const std::string& path) -> const std::vector<float>& {
        auto it = pcm_cache.find(path);
        if (it != pcm_cache.end()) return it->second;
        auto [ins, _] = pcm_cache.emplace(path, decode_audio_48k_stereo(path, 600.0));
        return ins->second;
    };

    struct AlignedCue {
        std::string primary;
        std::string secondary;
        std::string clip_id;
        double start = 0.0;
        double end = 0.0;
        std::string engine = "local_rms_vad";
        std::vector<CaptionWord> words;
    };
    std::vector<AlignedCue> aligned;
    int trimmed_clips_count = 0;

    // Case A: 1-to-1 clip-to-script mapping (each clip corresponds to one script line, ideal for drama/animation shots)
    const bool one_to_one = (targets.size() == lines.size() && targets.size() > 1);
    if (one_to_one) {
        double running_cursor = targets[0].timeline_start;
        for (size_t idx = 0; idx < targets.size(); ++idx) {
            auto& tgt = targets[idx];
            const auto& ln = lines[idx];
            const auto& pcm = get_pcm(tgt.audio_path);
            const auto islands = detect_speech_islands_48k(pcm, tgt.in_point, tgt.duration * tgt.speed, threshold_db, min_silence_ms);

            double local_st = 0.0;
            double local_en = tgt.duration;
            std::string eng = "local_rms_vad";

            if (ln.explicit_start.has_value() && ln.explicit_end.has_value() && *ln.explicit_end > *ln.explicit_start) {
                local_st = std::clamp(*ln.explicit_start - tgt.timeline_start, 0.0, tgt.duration);
                local_en = std::clamp(*ln.explicit_end - tgt.timeline_start, local_st + 0.05, tgt.duration);
                eng = "explicit";
            } else if (!qwen_url.empty() && try_qwen_loopback_align(qwen_url, tgt.audio_path, ln.primary, local_st, local_en)) {
                local_st = std::clamp(local_st / tgt.speed, 0.0, tgt.duration);
                local_en = std::clamp(local_en / tgt.speed, local_st + 0.05, tgt.duration);
                eng = "qwen3_forced_aligner";
            } else if (!islands.empty()) {
                local_st = std::clamp(islands.front().start / tgt.speed, 0.0, tgt.duration);
                local_en = std::clamp(islands.back().end / tgt.speed, local_st + 0.06, tgt.duration);
            }

            if (auto_trim_edges && !tgt.clip_id.empty() && !islands.empty()) {
                const double new_trim_head = p.snap_frame(std::max(0.0, local_st - pad_head_sec));
                const double keep_end = p.snap_frame(std::min(tgt.duration, local_en + pad_tail_sec));
                const double new_dur = p.snap_frame(std::max(0.10, keep_end - new_trim_head));
                if (new_trim_head > 0.01 || new_dur < tgt.duration - 0.01) {
                    tgt.trim_head_delta = new_trim_head;
                    tgt.trim_tail_delta = std::max(0.0, tgt.duration - keep_end);
                    tgt.in_point += new_trim_head * tgt.speed;
                    tgt.duration = new_dur;
                    local_st = std::max(0.0, local_st - new_trim_head);
                    local_en = std::min(new_dur, local_en - new_trim_head);
                    ++trimmed_clips_count;
                }
                tgt.timeline_start = p.snap_frame(running_cursor);
                running_cursor = tgt.timeline_start + tgt.duration;
            }

            const double abs_st = round3(tgt.timeline_start + local_st);
            const double abs_en = round3(std::max(abs_st + 0.08, tgt.timeline_start + local_en));
            aligned.push_back({ln.primary, ln.secondary, tgt.clip_id, abs_st, abs_en, eng, build_word_timings(ln.primary, abs_st, abs_en)});
        }
    } else {
        // Case B: Distribute N script lines across detected speech islands of all targets (weighted by syllable/word weight)
        struct GlobalIsland { double start; double end; std::string clip_id; };
        std::vector<GlobalIsland> all_islands;
        double running_cursor = targets[0].timeline_start;

        for (auto& tgt : targets) {
            const auto& pcm = get_pcm(tgt.audio_path);
            const auto islands = detect_speech_islands_48k(pcm, tgt.in_point, tgt.duration * tgt.speed, threshold_db, min_silence_ms);
            if (auto_trim_edges && !tgt.clip_id.empty() && !islands.empty()) {
                const double local_st = std::clamp(islands.front().start / tgt.speed, 0.0, tgt.duration);
                const double local_en = std::clamp(islands.back().end / tgt.speed, local_st + 0.06, tgt.duration);
                const double head = p.snap_frame(std::max(0.0, local_st - pad_head_sec));
                const double keep_end = p.snap_frame(std::min(tgt.duration, local_en + pad_tail_sec));
                const double new_dur = p.snap_frame(std::max(0.10, keep_end - head));
                if (head > 0.01 || new_dur < tgt.duration - 0.01) {
                    tgt.trim_head_delta = head;
                    tgt.trim_tail_delta = std::max(0.0, tgt.duration - keep_end);
                    tgt.in_point += head * tgt.speed;
                    tgt.duration = new_dur;
                    ++trimmed_clips_count;
                }
                tgt.timeline_start = p.snap_frame(running_cursor);
                running_cursor = tgt.timeline_start + tgt.duration;
                for (const auto& isl : islands) {
                    const double s = std::clamp(isl.start / tgt.speed - head, 0.0, tgt.duration);
                    const double e = std::clamp(isl.end / tgt.speed - head, s + 0.04, tgt.duration);
                    all_islands.push_back({tgt.timeline_start + s, tgt.timeline_start + e, tgt.clip_id});
                }
            } else {
                if (islands.empty()) {
                    all_islands.push_back({tgt.timeline_start, tgt.timeline_start + tgt.duration, tgt.clip_id});
                } else {
                    for (const auto& isl : islands) {
                        all_islands.push_back({
                            tgt.timeline_start + isl.start / tgt.speed,
                            tgt.timeline_start + std::min(tgt.duration, isl.end / tgt.speed),
                            tgt.clip_id
                        });
                    }
                }
            }
        }

        if (all_islands.size() == lines.size()) {
            for (size_t i = 0; i < lines.size(); ++i) {
                const double s = round3(all_islands[i].start);
                const double e = round3(std::max(s + 0.08, all_islands[i].end));
                aligned.push_back({lines[i].primary, lines[i].secondary, all_islands[i].clip_id, s, e, "local_rms_vad",
                                   build_word_timings(lines[i].primary, s, e)});
            }
        } else {
            const double span_start = all_islands.empty() ? targets.front().timeline_start : all_islands.front().start;
            const double span_end = all_islands.empty() ? (targets.back().timeline_start + targets.back().duration) : all_islands.back().end;
            const double total_span = std::max(0.2, span_end - span_start);
            double total_w = 0.0;
            std::vector<double> ws(lines.size(), 1.0);
            for (size_t i = 0; i < lines.size(); ++i) {
                ws[i] = text_speech_weight(lines[i].primary);
                total_w += ws[i];
            }
            double cur = span_start;
            for (size_t i = 0; i < lines.size(); ++i) {
                const double dur = total_span * (ws[i] / std::max(1.0, total_w));
                const double s = round3(lines[i].explicit_start.value_or(cur));
                const double e = round3(lines[i].explicit_end.value_or(std::max(s + 0.08, (i + 1 == lines.size()) ? span_end : (cur + dur - 0.02))));
                aligned.push_back({lines[i].primary, lines[i].secondary, targets.front().clip_id, s, e, "local_rms_vad",
                                   build_word_timings(lines[i].primary, s, e)});
                cur += dur;
            }
        }
    }

    // Apply timeline trims and/or caption track updates atomically in one Undo step
    if ((auto_trim_edges && trimmed_clips_count > 0) || write_captions) {
        (void)client_name;
        active.mutate([&](Project& q) {
            if (auto_trim_edges && trimmed_clips_count > 0) {
                for (const auto& tgt : targets) {
                    if (tgt.clip_id.empty()) continue;
                    for (auto& c : q.clips) {
                        if (c.id == tgt.clip_id || (!tgt.link_id.empty() && c.id == tgt.link_id)) {
                            c.start = tgt.timeline_start;
                            c.source_start = tgt.in_point;
                            c.duration = tgt.duration;
                            c.clamp_fades();
                        }
                    }
                }
            }
            if (write_captions) {
                if (!q.captions.has_value()) q.captions = CaptionTrack{};
                q.captions->hidden = false;
                q.captions->overrides.clear();
                std::map<std::string, std::string> bl;
                for (const auto& ac : aligned) {
                    CaptionOverride ov;
                    ov.id = generate_uuid();
                    ov.time = ac.start;
                    ov.end = ac.end;
                    ov.text = ac.primary;
                    if (!ac.words.empty()) ov.words = ac.words;
                    q.captions->overrides.push_back(std::move(ov));
                    if (!ac.secondary.empty()) bl[ac.primary] = ac.secondary;
                }
                if (!bl.empty()) {
                    q.captions->style.bilingual_enabled = true;
                    q.captions->style.bilingual_lines = std::move(bl);
                }
                apply_caption_v31_style_args(args, q.captions->style);
            }
        });
        if (!draft) meta.live_project_mutated = true;
    }

    nlohmann::json cues_j = nlohmann::json::array();
    for (const auto& ac : aligned) {
        nlohmann::json item = {
            {"text", ac.primary},
            {"start", ac.start},
            {"end", ac.end},
            {"duration", round3(ac.end - ac.start)},
            {"engine", ac.engine},
            {"word_count", ac.words.size()}
        };
        if (!ac.secondary.empty()) item["zh"] = ac.secondary;
        if (!ac.clip_id.empty()) item["clip_id"] = ac.clip_id;
        cues_j.push_back(std::move(item));
    }

    nlohmann::json trims_j = nlohmann::json::array();
    for (const auto& tgt : targets) {
        if (tgt.clip_id.empty()) continue;
        trims_j.push_back({
            {"clip_id", tgt.clip_id},
            {"new_start", round3(tgt.timeline_start)},
            {"new_in_point", round3(tgt.in_point)},
            {"new_duration", round3(tgt.duration)},
            {"trimmed_head_ms", round3(tgt.trim_head_delta * 1000.0)},
            {"trimmed_tail_ms", round3(tgt.trim_tail_delta * 1000.0)}
        });
    }

    return json_content({
        {"ok", true},
        {"aligned_count", aligned.size()},
        {"auto_trim_edges", auto_trim_edges},
        {"trimmed_clips", trimmed_clips_count},
        {"captions_written", write_captions},
        {"cues", std::move(cues_j)},
        {"trims", std::move(trims_j)}
    });
}

} // namespace directcut
