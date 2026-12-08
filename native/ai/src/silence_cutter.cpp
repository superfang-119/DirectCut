#include "directcut/ai_engine.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <set>
#include <unordered_map>

namespace directcut {

namespace {

constexpr double kSilenceTouchEps = 1e-4;

std::vector<float> slice_pcm_window(
    const std::vector<float>& stereo_48k,
    double src_start_sec,
    double src_len_sec,
    int sample_rate = 48000
) {
    const size_t total_frames = stereo_48k.size() / 2;
    if (total_frames == 0 || src_len_sec <= 0.0) return {};
    const size_t f0 = std::min(total_frames, static_cast<size_t>(std::max(0.0, std::floor(src_start_sec * sample_rate))));
    const size_t f1 = std::min(total_frames, static_cast<size_t>(std::max(0.0, std::ceil((src_start_sec + src_len_sec) * sample_rate))));
    if (f1 <= f0) return {};
    return std::vector<float>(stereo_48k.begin() + static_cast<ptrdiff_t>(f0 * 2),
                              stereo_48k.begin() + static_cast<ptrdiff_t>(f1 * 2));
}

std::set<std::string> collect_downstream_for_cut(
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
        if (affected_tracks.count(c.track_id) && c.start >= cut_end - kSilenceTouchEps) {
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
            const bool is_right = (cand.track_id == cur.track_id && cand.start >= cur.end() - kSilenceTouchEps);
            if (is_linked || is_right) {
                downstream.insert(cand.id);
                q.push(i);
            }
        }
    }
    return downstream;
}

double clamp_left_shift_safe(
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
            if (st.end() <= m.start + kSilenceTouchEps) {
                safe_left = std::min(safe_left, std::max(0.0, m.start - st.end()));
            }
        }
    }
    return std::max(0.0, safe_left);
}

} // namespace

std::vector<SilenceSpan> detect_silences_pcm(
    const std::vector<float>& stereo_48k,
    double threshold_db,
    double min_silence_sec,
    double padding_sec,
    int sample_rate
) {
    std::vector<SilenceSpan> spans;
    const size_t total_frames = stereo_48k.size() / 2;
    if (total_frames == 0 || sample_rate <= 0) return spans;

    const double thr_db = std::clamp(threshold_db, -90.0, -3.0);
    const double min_dur = std::max(0.05, min_silence_sec);
    const double pad = std::max(0.0, padding_sec);

    const size_t win = std::max<size_t>(1, static_cast<size_t>(sample_rate) * 20u / 1000u); // 20ms
    const size_t hop = std::max<size_t>(1, static_cast<size_t>(sample_rate) * 10u / 1000u); // 10ms
    const double hop_sec = static_cast<double>(hop) / static_cast<double>(sample_rate);
    const double total_sec = static_cast<double>(total_frames) / static_cast<double>(sample_rate);

    bool in_silence = false;
    double raw_start = 0.0;
    double db_accum = 0.0;
    int db_count = 0;

    auto flush_span = [&](double raw_end) {
        const double raw_dur = raw_end - raw_start;
        if (raw_dur < min_dur) return;
        const double cut_s = raw_start + pad;
        const double cut_e = raw_end - pad;
        if (cut_e - cut_s < 0.05) return;
        const double avg_db = (db_count > 0) ? (db_accum / static_cast<double>(db_count)) : -96.0;
        spans.push_back({cut_s, cut_e, cut_e - cut_s, avg_db});
    };

    for (size_t pos = 0; pos < total_frames; pos += hop) {
        const size_t end = std::min(total_frames, pos + win);
        const size_t count = std::max<size_t>(1, end - pos);
        double sq_sum = 0.0;
        for (size_t i = pos; i < end; ++i) {
            const double l = static_cast<double>(stereo_48k[i * 2u]);
            const double r = static_cast<double>(stereo_48k[i * 2u + 1u]);
            sq_sum += 0.5 * (l * l + r * r);
        }
        const double rms = std::sqrt(sq_sum / static_cast<double>(count));
        const double db = 20.0 * std::log10(std::max(rms, 1e-6));
        const double t_sec = static_cast<double>(pos) / static_cast<double>(sample_rate);

        if (db < thr_db) {
            if (!in_silence) {
                in_silence = true;
                raw_start = t_sec;
                db_accum = 0.0;
                db_count = 0;
            }
            db_accum += db;
            ++db_count;
        } else if (in_silence) {
            flush_span(t_sec);
            in_silence = false;
        }
    }
    if (in_silence) {
        flush_span(std::min(total_sec, raw_start + static_cast<double>(db_count) * hop_sec));
    }
    return spans;
}

SilenceCutReport remove_silences_in_project(
    Project& project,
    const SilenceCutOptions& opts,
    const std::unordered_map<std::string, std::vector<float>>* predecoded_pcm
) {
    SilenceCutReport report;
    report.dry_run = opts.dry_run;
    report.threshold_db = std::clamp(opts.threshold_db, -90.0, -3.0);
    report.min_silence_sec = std::max(0.05, opts.min_silence_sec);
    report.padding_sec = std::max(0.0, opts.padding_sec);

    // Local cache of decoded 48kHz stereo PCM per asset_id.
    std::unordered_map<std::string, std::vector<float>> decoded_cache;
    auto get_pcm = [&](const std::string& asset_id) -> const std::vector<float>* {
        if (predecoded_pcm) {
            auto pit = predecoded_pcm->find(asset_id);
            if (pit != predecoded_pcm->end()) return &pit->second;
        }
        auto it = decoded_cache.find(asset_id);
        if (it != decoded_cache.end()) return &it->second;
        const auto* asset = project.find_asset(asset_id);
        if (!asset) return nullptr;
        if (!asset->has_audio && asset->kind != MediaKind::Audio) return nullptr;
        auto pcm = decode_audio_48k_stereo(asset->playable_path.value_or(asset->path), 1800.0);
        auto res = decoded_cache.emplace(asset_id, std::move(pcm));
        return &res.first->second;
    };

    // Identify target anchor clips (grouping linked A/V pairs so each pair is analyzed once).
    struct CutTask {
        std::set<std::string> group_ids;
        std::set<std::string> affected_tracks;
        double cut_start = 0.0;
        double cut_end = 0.0;
        double avg_db = -96.0;
    };

    std::vector<size_t> candidate_indices;
    for (size_t i = 0; i < project.clips.size(); ++i) {
        const auto& c = project.clips[i];
        if (!opts.clip_id.empty()) {
            const auto grp = project.linked_ids({opts.clip_id});
            if (!grp.count(c.id)) continue;
        } else if (!opts.track_id.empty()) {
            if (c.track_id != opts.track_id) continue;
        }
        if (!c.plays_source() || !c.asset_id.has_value()) continue;
        candidate_indices.push_back(i);
    }
    // Prefer Audio clips as anchors first, then Video clips with audio, sorted by start time.
    std::sort(candidate_indices.begin(), candidate_indices.end(), [&](size_t a, size_t b) {
        const auto& ca = project.clips[a];
        const auto& cb = project.clips[b];
        const int pa = (ca.kind == ClipKind::Audio) ? 0 : 1;
        const int pb = (cb.kind == ClipKind::Audio) ? 0 : 1;
        if (pa != pb) return pa < pb;
        return ca.start < cb.start;
    });

    std::set<std::string> visited_clips;
    std::vector<CutTask> tasks;
    const double min_dur = 1.0 / std::max(1.0, project.fps);

    for (size_t idx : candidate_indices) {
        const auto& anchor = project.clips[idx];
        if (visited_clips.count(anchor.id)) continue;

        const auto grp = project.linked_ids({anchor.id});
        bool any_locked = false;
        std::set<std::string> tracks;
        for (const auto& cid : grp) {
            visited_clips.insert(cid);
            if (const auto* mc = project.find_clip(cid)) {
                if (project.is_track_locked(mc->track_id)) any_locked = true;
                tracks.insert(mc->track_id);
            }
        }
        if (any_locked) continue;

        const auto* full_pcm = get_pcm(*anchor.asset_id);
        if (!full_pcm || full_pcm->empty()) continue;

        ++report.clips_processed;
        const double sp = std::max(0.05, anchor.speed);
        const double src_len = anchor.source_length();
        const auto slice = slice_pcm_window(*full_pcm, anchor.source_start, src_len, 48000);
        if (slice.empty()) continue;

        // Prefer Silero-VAD ONNX when installed & active; gracefully fall back to high-precision 20ms RMS detector.
        std::vector<SilenceSpan> local_silences;
        bool used_silero = false;
        if (!resolve_active_model_path("vad_onnx").empty() && onnx_runtime_available()) {
            // Downsample 48kHz stereo interleaved -> 16kHz mono (exact 3:1 box-filter decimation).
            const size_t stereo_frames = slice.size() / 2u;
            const size_t mono_n = stereo_frames / 3u;
            if (mono_n >= 512u) {
                std::vector<float> mono16(mono_n, 0.0f);
                for (size_t m = 0; m < mono_n; ++m) {
                    const size_t b = m * 3u;
                    double acc = 0.0;
                    for (size_t k = 0; k < 3u; ++k) {
                        acc += 0.5 * (static_cast<double>(slice[(b + k) * 2u]) + static_cast<double>(slice[(b + k) * 2u + 1u]));
                    }
                    mono16[m] = static_cast<float>(acc / 3.0);
                }
                const auto vad = run_silero_vad_onnx(mono16, 16000, 0.5, 0.16, report.min_silence_sec);
                if (vad.ok && vad.executed && vad.backend == "silero_onnx") {
                    used_silero = true;
                    report.vad_backend = "silero_onnx";
                    const double slice_dur = static_cast<double>(stereo_frames) / 48000.0;
                    auto avg_db_span = [&](double s0, double s1) -> double {
                        const size_t f0 = std::min(stereo_frames, static_cast<size_t>(std::max(0.0, s0 * 48000.0)));
                        const size_t f1 = std::min(stereo_frames, static_cast<size_t>(std::max(0.0, s1 * 48000.0)));
                        if (f1 <= f0) return -96.0;
                        double sq = 0.0;
                        for (size_t i = f0; i < f1; ++i) {
                            const double l = slice[i * 2u], r = slice[i * 2u + 1u];
                            sq += 0.5 * (l * l + r * r);
                        }
                        return 20.0 * std::log10(std::max(std::sqrt(sq / static_cast<double>(f1 - f0)), 1e-6));
                    };
                    // Convert speech intervals into complementary non-speech (silence) spans.
                    double cursor = 0.0;
                    auto push_gap = [&](double raw_s, double raw_e) {
                        if (raw_e - raw_s < report.min_silence_sec) return;
                        const double cs = raw_s + report.padding_sec;
                        const double ce = raw_e - report.padding_sec;
                        if (ce - cs < 0.05) return;
                        local_silences.push_back({cs, ce, ce - cs, avg_db_span(cs, ce)});
                    };
                    for (const auto& sp_span : vad.speech_spans) {
                        if (sp_span.first > cursor) push_gap(cursor, sp_span.first);
                        cursor = std::max(cursor, sp_span.second);
                    }
                    if (slice_dur > cursor) push_gap(cursor, slice_dur);
                }
            }
        }
        if (!used_silero) {
            local_silences = detect_silences_pcm(
                slice, report.threshold_db, report.min_silence_sec, report.padding_sec, 48000
            );
        }
        for (const auto& s : local_silences) {
            const double tl_s = project.snap_frame(std::clamp(anchor.start + s.start / sp, anchor.start, anchor.end()));
            const double tl_e = project.snap_frame(std::clamp(anchor.start + s.end / sp, anchor.start, anchor.end()));
            if (tl_e - tl_s < std::max(0.05, min_dur)) continue;
            report.silences.push_back({tl_s, tl_e, tl_e - tl_s, s.avg_db});
            tasks.push_back({grp, tracks, tl_s, tl_e, s.avg_db});
        }
    }

    std::sort(report.silences.begin(), report.silences.end(), [](const SilenceSpan& a, const SilenceSpan& b) {
        return a.start < b.start;
    });
    report.segments_removed = static_cast<int>(report.silences.size());
    for (const auto& s : report.silences) report.removed_seconds += s.duration;

    if (opts.dry_run || tasks.empty()) return report;

    // Apply silence cuts right-to-left so earlier timestamps inside each clip stay stable
    // while right-hand pieces and downstream clips ripple cleanly left.
    std::sort(tasks.begin(), tasks.end(), [](const CutTask& a, const CutTask& b) {
        return a.cut_start > b.cut_start;
    });

    for (const auto& task : tasks) {
        const double cut_s = task.cut_start;
        const double cut_e = task.cut_end;
        const double cut_dur = cut_e - cut_s;
        if (cut_dur < min_dur) continue;

        // Collect all downstream clips strictly at/after cut_e before mutating group clips.
        std::set<std::string> downstream = collect_downstream_for_cut(project, task.affected_tracks, task.group_ids, cut_e);

        std::vector<Clip> additions;
        std::set<std::string> erase_ids;
        std::unordered_map<std::string, std::string> right_link_map;

        for (auto& c : project.clips) {
            if (!task.group_ids.count(c.id)) continue;
            if (cut_e <= c.start + kSilenceTouchEps || cut_s >= c.end() - kSilenceTouchEps) continue;

            const bool keep_left = (cut_s - c.start) >= min_dur;
            const bool keep_right = (c.end() - cut_e) >= min_dur;

            if (keep_left && keep_right) {
                Clip right = c;
                right.id = generate_uuid();
                if (c.link_id.has_value()) {
                    auto& nl = right_link_map[*c.link_id];
                    if (nl.empty()) nl = generate_uuid();
                    right.link_id = nl;
                }
                right.trim_head_to(cut_e);
                right.start = cut_s; // Pull right half flush against left half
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

        if (!downstream.empty()) {
            const double safe_left = clamp_left_shift_safe(project, downstream, cut_dur);
            if (safe_left > 1e-6) {
                for (auto& c : project.clips) {
                    if (downstream.count(c.id)) {
                        c.start = std::max(0.0, c.start - safe_left);
                    }
                }
            }
        }
    }

    project.sanitize();
    return report;
}

} // namespace directcut
