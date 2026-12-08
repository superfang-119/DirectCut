#include "directcut/audio_engine.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <thread>
#include <unordered_map>
#include <unordered_set>

namespace directcut {

namespace {

double db_to_linear(double db) {
    if (!std::isfinite(db)) return 1.0;
    if (db <= -60.0) return 0.0;
    return std::pow(10.0, std::min(db, 24.0) / 20.0);
}

std::string make_stretch_key(const std::string& asset_id, double clip_speed, bool vi_on, double vi_amount, bool reversed) {
    const int sp_key = static_cast<int>(std::lround(clip_speed * 1000.0));
    const int vi_key = vi_on ? static_cast<int>(std::lround(vi_amount)) : -1;
    return asset_id + "|" + std::to_string(sp_key) + "|" + std::to_string(vi_key) + "|" + (reversed ? "R" : "F");
}

std::vector<float> reverse_interleaved_stereo_pcm(const std::vector<float>& pcm) {
    const size_t nframes = pcm.size() / 2;
    std::vector<float> out(nframes * 2);
    for (size_t i = 0; i < nframes; ++i) {
        const size_t src = nframes - 1 - i;
        out[i * 2] = pcm[src * 2];
        out[i * 2 + 1] = pcm[src * 2 + 1];
    }
    return out;
}

/// Disk-backed chunked reversal for very long tracks (> 10 minutes) to avoid doubling peak RAM during reverse.
std::vector<float> reverse_interleaved_stereo_pcm_chunked(const std::vector<float>& pcm, const std::string& asset_id) {
    constexpr size_t kLongTrackFrames = 48000ULL * 600ULL; // 10 minutes
    const size_t nframes = pcm.size() / 2;
    if (nframes <= kLongTrackFrames) {
        return reverse_interleaved_stereo_pcm(pcm);
    }
    std::error_code ec;
    std::filesystem::path dir = utf8_to_path(voice_enhance_cache_dir()).parent_path() / "rev_audio";
    std::filesystem::create_directories(dir, ec);
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : asset_id) { h ^= c; h *= 1099511628211ULL; }
    h ^= static_cast<uint64_t>(nframes);
    std::ostringstream oss;
    oss << std::hex << std::setw(16) << std::setfill('0') << h << ".f32";
    const auto path = dir / oss.str();

    std::vector<float> out;
    if (std::filesystem::exists(path, ec) && std::filesystem::file_size(path, ec) == pcm.size() * sizeof(float)) {
        std::ifstream ifs(path, std::ios::binary);
        out.resize(pcm.size());
        if (ifs.read(reinterpret_cast<char*>(out.data()), static_cast<std::streamsize>(pcm.size() * sizeof(float)))) {
            return out;
        }
    }
    // Stream-reverse in 1-minute chunks to a thread-unique temp path, then atomically rename.
    static std::atomic<uint64_t> rev_tmp_seq{0};
    const size_t chunk_frames = 48000ULL * 60ULL;
    std::vector<float> chunk(chunk_frames * 2);
    std::filesystem::path tmp = path;
    tmp += ".tmp." + std::to_string(rev_tmp_seq.fetch_add(1, std::memory_order_relaxed)) + "." +
           std::to_string(std::hash<std::thread::id>{}(std::this_thread::get_id()));
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs) return reverse_interleaved_stereo_pcm(pcm);
        size_t remaining = nframes;
        while (remaining > 0) {
            const size_t take = std::min(chunk_frames, remaining);
            const size_t src_end = remaining;
            for (size_t i = 0; i < take; ++i) {
                const size_t src = src_end - 1 - i;
                chunk[i * 2] = pcm[src * 2];
                chunk[i * 2 + 1] = pcm[src * 2 + 1];
            }
            ofs.write(reinterpret_cast<const char*>(chunk.data()), static_cast<std::streamsize>(take * 2 * sizeof(float)));
            remaining -= take;
        }
    }
    std::filesystem::remove(path, ec);
    std::filesystem::rename(tmp, path, ec);
    out.resize(pcm.size());
    std::ifstream ifs(path, std::ios::binary);
    if (ifs.read(reinterpret_cast<char*>(out.data()), static_cast<std::streamsize>(pcm.size() * sizeof(float)))) {
        return out;
    }
    return reverse_interleaved_stereo_pcm(pcm);
}

std::string build_voice_cache_key(const std::string& asset_id, const std::vector<float>& pcm) {
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : asset_id) { h ^= c; h *= 1099511628211ULL; }
    h ^= static_cast<uint64_t>(pcm.size()) * 1099511628211ULL;
    const size_t stride = std::max<size_t>(1, pcm.size() / 256);
    for (size_t i = 0; i < pcm.size(); i += stride) {
        uint32_t bits = 0;
        std::memcpy(&bits, &pcm[i], sizeof(uint32_t));
        h ^= bits;
        h *= 1099511628211ULL;
    }
    std::ostringstream oss;
    oss << std::hex << std::setw(16) << std::setfill('0') << h;
    return oss.str();
}

} // namespace

void AudioMixerCore::set_realtime_playback_active(bool active) {
    playback_active_.store(active, std::memory_order_release);
    if (!active) {
        dsp_cv_.notify_all();
    }
}

AudioMixerCore::AudioMixerCore()
    : rt_snapshot_(std::make_shared<RealtimeSnapshot>()) {}

AudioMixerCore::~AudioMixerCore() {
    {
        std::lock_guard<std::mutex> lk(mu_);
        dsp_stop_ = true;
    }
    dsp_cv_.notify_all();
    if (dsp_worker_.joinable()) {
        dsp_worker_.join();
    }
}

void AudioMixerCore::set_cache_budget_bytes(size_t budget_bytes) {
    std::lock_guard<std::mutex> lk(mu_);
    cache_budget_bytes_ = std::max<size_t>(1024ULL * 1024ULL, budget_bytes);
    enforce_cache_budget_locked();
    publish_realtime_snapshot_locked();
}

size_t AudioMixerCore::cache_bytes() const {
    std::lock_guard<std::mutex> lk(mu_);
    return total_cache_bytes_locked();
}

size_t AudioMixerCore::total_cache_bytes_locked() const {
    size_t total = 0;
    for (const auto& [_, e] : pcm_cache_) total += e.bytes;
    for (const auto& [_, e] : voice_stems_cache_) total += e.bytes;
    for (const auto& [_, e] : stretched_cache_) total += e.bytes;
    return total;
}

void AudioMixerCore::enforce_cache_budget_locked() const {
    size_t total = total_cache_bytes_locked();
    if (total <= cache_budget_bytes_) return;

    auto evict_oldest = [&](auto& map, size_t min_keep) {
        while (total > cache_budget_bytes_ && map.size() > min_keep) {
            auto victim = map.begin();
            for (auto it = map.begin(); it != map.end(); ++it) {
                if (it->second.last_used < victim->second.last_used) victim = it;
            }
            total = (total > victim->second.bytes) ? (total - victim->second.bytes) : 0;
            map.erase(victim);
        }
    };

    // Evict derived caches first (stretched WSOLA, then voice stems), then raw PCM.
    evict_oldest(stretched_cache_, 0);
    evict_oldest(voice_stems_cache_, 0);
    evict_oldest(pcm_cache_, 1);
}

void AudioMixerCore::set_project(const Project& project) {
    std::lock_guard<std::mutex> lk(mu_);
    active_clips_.clear();
    activity_cache_.clear();

    // Reclaim cached PCM/DSP buffers for assets no longer referenced by the current project.
    std::unordered_set<std::string> keep_assets;
    for (const auto& a : project.assets) keep_assets.insert(a.id);
    for (const auto& c : project.clips) {
        if (c.asset_id.has_value()) keep_assets.insert(*c.asset_id);
    }
    if (!keep_assets.empty()) {
        for (auto it = pcm_cache_.begin(); it != pcm_cache_.end(); ) {
            if (keep_assets.find(it->first) == keep_assets.end()) it = pcm_cache_.erase(it);
            else ++it;
        }
        for (auto it = voice_stems_cache_.begin(); it != voice_stems_cache_.end(); ) {
            if (keep_assets.find(it->first) == keep_assets.end()) it = voice_stems_cache_.erase(it);
            else ++it;
        }
        for (auto it = stretched_cache_.begin(); it != stretched_cache_.end(); ) {
            const auto bar = it->first.find('|');
            const std::string aid = (bar == std::string::npos) ? it->first : it->first.substr(0, bar);
            if (keep_assets.find(aid) == keep_assets.end()) it = stretched_cache_.erase(it);
            else ++it;
        }
    }

    bool any_solo = false;
    std::unordered_map<std::string, const Track*> track_map;
    for (const auto& t : project.audio_tracks) {
        if (t.solo) any_solo = true;
        track_map[t.id] = &t;
    }
    for (const auto& t : project.video_tracks) {
        track_map[t.id] = &t;
    }

    std::unordered_map<std::string, const MediaAsset*> asset_map;
    asset_map.reserve(project.assets.size());
    for (const auto& a : project.assets) {
        asset_map[a.id] = &a;
    }

    // Build video track adjacency & link maps so linked audio clips can inherit video transitions
    // (equal-power crossfade + leadIn/tailOut borrow) and prevent video+audio double-mixing (+6 dB).
    bool has_any_audio_clip = false;
    std::unordered_map<std::string, const Clip*> video_by_link;
    std::unordered_map<std::string, std::vector<const Clip*>> video_by_track;
    for (const auto& c : project.clips) {
        if (c.kind == ClipKind::Audio) {
            has_any_audio_clip = true;
        } else if (c.kind == ClipKind::Video) {
            if (c.link_id.has_value() && !c.link_id->empty()) {
                video_by_link[*c.link_id] = &c;
            }
            video_by_track[c.track_id].push_back(&c);
        }
    }
    for (auto& [_, vlist] : video_by_track) {
        std::sort(vlist.begin(), vlist.end(), [](const Clip* a, const Clip* b) { return a->start < b->start; });
    }

    const double touch_tol = std::max(0.02, 0.5 / std::max(1.0, project.fps));
    const double frame_dur = 1.0 / std::max(1.0, project.fps);

    auto asset_dur_of = [&](const Clip& c) -> double {
        if (!c.asset_id.has_value()) return 0.0;
        auto it = asset_map.find(*c.asset_id);
        return (it != asset_map.end() && it->second) ? it->second->duration : 0.0;
    };

    auto head_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        return std::max(0.0, c.source_start / std::max(0.01, c.speed));
    };

    auto tail_room_of = [&](const Clip& c) -> double {
        if (!c.plays_source()) return 1e9;
        const double limit = asset_dur_of(c);
        if (limit <= 0.0) return 0.0;
        return std::max(0.0, (limit - (c.source_start + c.source_length())) / std::max(0.01, c.speed));
    };

    auto find_prev_video = [&](const Clip* v) -> const Clip* {
        if (!v) return nullptr;
        auto it = video_by_track.find(v->track_id);
        if (it == video_by_track.end()) return nullptr;
        const auto& vlist = it->second;
        for (size_t idx = 1; idx < vlist.size(); ++idx) {
            if (vlist[idx] == v && std::abs(vlist[idx - 1]->end() - v->start) <= touch_tol) {
                return vlist[idx - 1];
            }
        }
        return nullptr;
    };

    // Mix ClipKind::Audio exclusively; only fall back to unlinked legacy video clips when the project
    // contains zero audio clips at all (prevents +6 dB double-mixing and Mute/Solo/deleted-A1 leakage).
    std::unordered_map<std::string, std::vector<Clip>> by_track;
    for (const auto& c : project.clips) {
        if (!c.asset_id.has_value()) continue;
        if (c.kind == ClipKind::Audio) {
            auto tit = track_map.find(c.track_id);
            if (tit == track_map.end()) continue;
            const Track* tr = tit->second;
            if (tr->muted) continue;
            if (any_solo && !tr->solo) continue;
            by_track[c.track_id].push_back(c);
        } else if (c.kind == ClipKind::Video) {
            if (has_any_audio_clip || any_solo) continue;
            if (c.link_id.has_value() && !c.link_id->empty()) continue;
            auto ait = asset_map.find(*c.asset_id);
            if (ait != asset_map.end() && ait->second && !ait->second->has_audio) continue;
            auto tit = track_map.find(c.track_id);
            if (tit == track_map.end()) continue;
            const Track* tr = tit->second;
            if (tr->muted) continue;
            by_track[c.track_id].push_back(c);
        }
    }

    // Iterate tracks in deterministic project order (audio_tracks -> video_tracks) so active_clips_
    // and realtime per-track meter slots never depend on unordered_map bucket ordering of random UUIDs.
    std::vector<std::string> ordered_track_ids;
    ordered_track_ids.reserve(project.audio_tracks.size() + project.video_tracks.size());
    for (const auto& t : project.audio_tracks) ordered_track_ids.push_back(t.id);
    for (const auto& t : project.video_tracks) ordered_track_ids.push_back(t.id);

    for (const auto& tid : ordered_track_ids) {
        auto bit = by_track.find(tid);
        if (bit == by_track.end()) continue;
        auto& list = bit->second;
        const Track* tr = track_map[tid];
        const double track_gain = db_to_linear(tr->gain_db);
        std::sort(list.begin(), list.end(), [](const Clip& a, const Clip& b) { return a.start < b.start; });

        std::vector<MixClip> mclips;
        mclips.reserve(list.size());
        const std::string duck_under = tr->duck_under.value_or("");
        const double duck_low = !duck_under.empty() ? db_to_linear(std::clamp(tr->duck_db, -40.0, 0.0)) : 1.0;
        for (const auto& c : list) {
            MixClip mc;
            mc.clip = c;
            mc.asset_duration = asset_dur_of(c);
            mc.track_gain_linear = track_gain;
            mc.duck_under_track_id = duck_under;
            mc.duck_low_linear = duck_low;
            mclips.push_back(std::move(mc));
        }

        // Apply crossfade metadata when adjacent clips touch:
        // 1) Direct transitionIn on the audio clip itself (legacy/manual audio transition), OR
        // 2) Inherited from linked touching video clips' transitionIn (with leadIn/tailOut borrow matching Editroom).
        for (size_t i = 1; i < mclips.size(); ++i) {
            auto& prev = mclips[i - 1];
            auto& curr = mclips[i];
            if (std::abs(prev.clip.end() - curr.clip.start) > touch_tol) continue;

            std::optional<Transition> eff_trans = curr.clip.transition_in;
            const Clip* prev_v = nullptr;
            const Clip* curr_v = nullptr;
            bool inherited_from_video = false;

            if (!eff_trans.has_value() && curr.clip.kind == ClipKind::Audio &&
                curr.clip.link_id.has_value() && !curr.clip.link_id->empty() &&
                !curr.clip.is_ramped() && !curr.clip.is_reversed() &&
                !prev.clip.is_ramped() && !prev.clip.is_reversed()) {
                auto vit = video_by_link.find(*curr.clip.link_id);
                if (vit != video_by_link.end()) {
                    curr_v = vit->second;
                    if (curr_v->transition_in.has_value() && std::abs(curr_v->start - curr.clip.start) <= touch_tol) {
                        prev_v = find_prev_video(curr_v);
                        if (prev_v && prev_v->link_id.has_value() && prev.clip.link_id == prev_v->link_id &&
                            std::abs(prev_v->end() - prev.clip.end()) <= touch_tol) {
                            eff_trans = curr_v->transition_in;
                            inherited_from_video = true;
                        }
                    }
                }
            }
            if (!eff_trans.has_value()) continue;

            const double cut = curr.clip.start;
            if (eff_trans->kind == TransitionKind::DipToBlack) {
                const double half = std::min({eff_trans->duration * 0.5, prev.clip.duration * 0.49, curr.clip.duration * 0.49});
                if (half <= 1e-4) continue;
                prev.fade_out_x_start = cut - half;
                prev.fade_out_x_end = cut;
                prev.fade_out_power = false;
                curr.fade_in_x_start = cut;
                curr.fade_in_x_end = cut + half;
                curr.fade_in_power = false;
            } else if (inherited_from_video && prev_v && curr_v) {
                // Match Editroom Project.transitionSpan + audioCrossfade: prefer borrowing real media headroom/tailroom.
                const double want = std::min({eff_trans->duration, prev_v->duration, curr_v->duration});
                const double head_v = head_room_of(*curr_v);
                const double tail_v = tail_room_of(*prev_v);
                double span_start = cut;
                double span_end = cut;
                bool has_borrowed_span = false;

                if (head_v >= want && want >= frame_dur) {
                    const double lead = std::min(want, head_room_of(curr.clip));
                    if (lead >= frame_dur) {
                        span_start = cut - lead;
                        span_end = cut;
                        has_borrowed_span = true;
                    }
                } else if (tail_v >= want && want >= frame_dur) {
                    const double tail = std::min(want, tail_room_of(prev.clip));
                    if (tail >= frame_dur) {
                        span_start = cut;
                        span_end = cut + tail;
                        has_borrowed_span = true;
                    }
                } else if (std::max(head_v, tail_v) >= frame_dur) {
                    if (head_v >= tail_v) {
                        const double lead = std::min(std::min(want, head_v), head_room_of(curr.clip));
                        if (lead >= frame_dur) {
                            span_start = cut - lead;
                            span_end = cut;
                            has_borrowed_span = true;
                        }
                    } else {
                        const double tail = std::min(std::min(want, tail_v), tail_room_of(prev.clip));
                        if (tail >= frame_dur) {
                            span_start = cut;
                            span_end = cut + tail;
                            has_borrowed_span = true;
                        }
                    }
                }

                if (has_borrowed_span && span_end > span_start + 1e-4) {
                    prev.fade_out_x_start = span_start;
                    prev.fade_out_x_end = span_end;
                    prev.fade_out_power = true;
                    curr.fade_in_x_start = span_start;
                    curr.fade_in_x_end = span_end;
                    curr.fade_in_power = true;
                } else {
                    const double half = std::min({eff_trans->duration * 0.5, prev.clip.duration * 0.49, curr.clip.duration * 0.49});
                    if (half <= 1e-4) continue;
                    prev.fade_out_x_start = cut - half;
                    prev.fade_out_x_end = cut + half;
                    prev.fade_out_power = true;
                    curr.fade_in_x_start = cut - half;
                    curr.fade_in_x_end = cut + half;
                    curr.fade_in_power = true;
                }
            } else {
                const double half = std::min({eff_trans->duration * 0.5, prev.clip.duration * 0.49, curr.clip.duration * 0.49});
                if (half <= 1e-4) continue;
                prev.fade_out_x_start = cut - half;
                prev.fade_out_x_end = cut + half;
                prev.fade_out_power = true;
                curr.fade_in_x_start = cut - half;
                curr.fade_in_x_end = cut + half;
                curr.fade_in_power = true;
            }
        }

        for (auto& mc : mclips) active_clips_.push_back(std::move(mc));
    }

    publish_realtime_snapshot_locked();
    schedule_background_dsp_locked();
}

void AudioMixerCore::register_pcm_asset(const std::string& asset_id, std::vector<float> interleaved_48k_stereo) {
    std::lock_guard<std::mutex> lk(mu_);
    const size_t bytes = interleaved_48k_stereo.size() * sizeof(float);
    pcm_cache_[asset_id] = {
        std::make_shared<std::vector<float>>(std::move(interleaved_48k_stereo)),
        bytes,
        ++lru_tick_
    };
    voice_stems_cache_.erase(asset_id);
    for (auto it = stretched_cache_.begin(); it != stretched_cache_.end(); ) {
        if (it->first.rfind(asset_id + "|", 0) == 0) it = stretched_cache_.erase(it);
        else ++it;
    }
    activity_cache_.clear();
    enforce_cache_budget_locked();
    publish_realtime_snapshot_locked();
    schedule_background_dsp_locked();
}

void AudioMixerCore::clear_assets() {
    std::lock_guard<std::mutex> lk(mu_);
    pcm_cache_.clear();
    voice_stems_cache_.clear();
    stretched_cache_.clear();
    activity_cache_.clear();
    publish_realtime_snapshot_locked();
}

std::vector<AudioMixerCore::ActivitySpan> AudioMixerCore::compute_track_activity(
    const std::vector<MixClip>& active_clips,
    const std::unordered_map<std::string, std::shared_ptr<const std::vector<float>>>& pcm_map,
    const std::string& track_id
) {
    std::vector<ActivitySpan> spans;
    constexpr double kStep = 0.05; // 50ms windows matching Editroom Loudness.swift
    for (const auto& mc : active_clips) {
        if (mc.clip.track_id != track_id || !mc.clip.asset_id.has_value()) continue;
        auto pit = pcm_map.find(*mc.clip.asset_id);
        if (pit == pcm_map.end() || !pit->second || pit->second->empty()) continue;
        const auto& pcm = *pit->second;
        const size_t total_frames = pcm.size() / 2;
        const double pcm_dur = static_cast<double>(total_frames) / kSampleRate;
        const double ref_dur = (mc.asset_duration > 1e-6) ? mc.asset_duration : pcm_dur;
        const bool is_rev = mc.clip.is_reversed();
        const double clip_gain = mc.track_gain_linear * db_to_linear(mc.clip.gain_db);
        if (clip_gain <= 0.0) continue;

        double open_start = -1.0;
        for (double t = mc.clip.start; t < mc.clip.end(); t += kStep) {
            double s0 = mc.clip.source_time_at(t);
            double s1 = mc.clip.source_time_at(std::min(mc.clip.end(), t + kStep));
            if (is_rev) {
                s0 = ref_dur - s0;
                s1 = ref_dur - s1;
                if (s0 > s1) std::swap(s0, s1);
            }
            const size_t lo = static_cast<size_t>(std::max(0.0, s0 * kSampleRate));
            const size_t hi = std::min(total_frames, static_cast<size_t>(std::max(0.0, s1 * kSampleRate)));
            float peak = 0.0f;
            for (size_t k = lo; k < hi; k += 8) {
                peak = std::max({peak, std::abs(pcm[k * 2]), std::abs(pcm[k * 2 + 1])});
            }
            const bool active = (static_cast<double>(peak) * clip_gain) > 0.03;
            if (active && open_start < 0.0) open_start = t;
            if (!active && open_start >= 0.0) {
                spans.push_back({open_start, t});
                open_start = -1.0;
            }
        }
        if (open_start >= 0.0) spans.push_back({open_start, mc.clip.end()});
    }

    std::sort(spans.begin(), spans.end(), [](const ActivitySpan& a, const ActivitySpan& b) { return a.start < b.start; });
    std::vector<ActivitySpan> merged;
    for (const auto& s : spans) {
        if (!merged.empty() && (s.start - merged.back().end) < 0.35) {
            merged.back().end = std::max(merged.back().end, s.end);
        } else {
            merged.push_back(s);
        }
    }
    return merged;
}

std::shared_ptr<const std::vector<AudioMixerCore::ActivitySpan>> AudioMixerCore::get_track_activity_locked(
    const std::string& track_id
) const {
    auto it = activity_cache_.find(track_id);
    if (it != activity_cache_.end()) return it->second;

    std::unordered_map<std::string, std::shared_ptr<const std::vector<float>>> pcm_map;
    for (const auto& [k, v] : pcm_cache_) pcm_map.emplace(k, v.value);
    auto merged = std::make_shared<const std::vector<ActivitySpan>>(
        compute_track_activity(active_clips_, pcm_map, track_id)
    );
    activity_cache_[track_id] = merged;
    return merged;
}

void AudioMixerCore::publish_realtime_snapshot_locked() const {
    auto snap = std::make_shared<RealtimeSnapshot>();
    snap->clips.reserve(active_clips_.size());

    std::unordered_map<std::string, uint8_t> track_slot_map;
    for (const auto& mc : active_clips_) {
        if (!mc.clip.asset_id.has_value()) continue;
        auto pit = pcm_cache_.find(*mc.clip.asset_id);
        if (pit == pcm_cache_.end() || !pit->second.value || pit->second.value->size() < 4) continue;

        const double base_gain = mc.track_gain_linear * db_to_linear(mc.clip.gain_db);
        if (base_gain <= 0.0) continue;

        ResolvedRealtimeClip rc;
        rc.mc = mc;
        rc.pcm = pit->second.value;
        rc.base_gain = base_gain;
        rc.clip_speed = std::clamp(mc.clip.speed, 0.25, 4.0);
        auto sit_slot = track_slot_map.find(mc.clip.track_id);
        if (sit_slot == track_slot_map.end()) {
            if (snap->track_ids.size() < RealtimeMeterBlock::kMaxTracks) {
                const uint8_t slot = static_cast<uint8_t>(snap->track_ids.size());
                snap->track_ids.push_back(mc.clip.track_id);
                track_slot_map[mc.clip.track_id] = slot;
                rc.track_meter_slot = slot;
            }
        } else {
            rc.track_meter_slot = sit_slot->second;
        }
        // Reversed clips automatically bypass voice isolation (matches Editroom: prevents inverted-spectrum artifacts).
        rc.vi_on = !mc.clip.is_reversed() && mc.clip.voice_isolation.has_value() && mc.clip.voice_isolation->on && mc.clip.voice_isolation->amount > 0.5;
        if (rc.vi_on) {
            auto vit = voice_stems_cache_.find(*mc.clip.asset_id);
            if (vit != voice_stems_cache_.end()) {
                rc.vi_stems = vit->second.value;
            }
            rc.vi_bg_gain = static_cast<float>(1.0 - std::clamp(mc.clip.voice_isolation->amount / 100.0, 0.0, 1.0));
        }
        const bool use_wsola = mc.clip.preserve_pitch && !mc.clip.ramp.has_value() && std::abs(rc.clip_speed - 1.0) > 0.01;
        if (use_wsola) {
            const std::string skey = make_stretch_key(
                *mc.clip.asset_id, rc.clip_speed, rc.vi_on, rc.vi_on ? mc.clip.voice_isolation->amount : 0.0, mc.clip.is_reversed()
            );
            auto sit = stretched_cache_.find(skey);
            if (sit != stretched_cache_.end()) {
                rc.wsola_pcm = sit->second.value;
            }
        }
        if (!mc.duck_under_track_id.empty() && mc.duck_low_linear < 0.999) {
            auto ait = activity_cache_.find(mc.duck_under_track_id);
            if (ait != activity_cache_.end() && ait->second && !ait->second->empty()) {
                rc.duck_spans = ait->second;
            }
        }
        snap->clips.push_back(std::move(rc));
    }

    std::lock_guard<std::mutex> rlk(rt_snap_mu_);
    rt_snapshot_ = std::move(snap);
    rt_prebuffers_[0].reset();
    rt_prebuffers_[1].reset();
    rt_prebuf_write_idx_ = 0;
    rt_gen_.fetch_add(1, std::memory_order_acq_rel);
}

size_t AudioMixerCore::prebuffer_window(double start_sec, double duration_sec) {
    const double clamped_dur = std::clamp(duration_sec, 0.05, 4.0);
    const int64_t s0 = std::max<int64_t>(0, static_cast<int64_t>(std::llround(std::max(0.0, start_sec) * kSampleRate)));
    const size_t nframes = static_cast<size_t>(std::llround(clamped_dur * kSampleRate));
    if (nframes == 0) return 0;

    auto ring = std::make_shared<PreparedAudioRing>();
    ring->start_sample = s0;
    ring->frame_count = nframes;
    ring->interleaved.assign(nframes * kChannels, 0.0f);
    const size_t nchunks = (nframes + PreparedAudioRing::kMeterChunkFrames - 1) / PreparedAudioRing::kMeterChunkFrames;
    ring->track_chunks.resize(nchunks);

    // Resolve immutable clip snapshots under `mu_`, capture snapshot generation, then render lock-free off `mu_`.
    std::vector<ResolvedRealtimeClip> resolved;
    std::vector<std::string> track_ids;
    uint64_t gen_rendered = 0;
    {
        std::lock_guard<std::mutex> lk(mu_);
        const double t0 = static_cast<double>(s0) / kSampleRate;
        const double t1 = static_cast<double>(s0 + static_cast<int64_t>(nframes)) / kSampleRate;
        resolve_clips_for_range_locked(t0, t1, resolved, track_ids);
        gen_rendered = rt_gen_.load(std::memory_order_acquire);
    }
    ring->track_ids = track_ids;

    // Render independent per-track spare slots once, then sum & clamp into the master interleaved buffer (1x CPU total, zero waste).
    const size_t n_tracks = std::min<size_t>(track_ids.size(), RealtimeMeterBlock::kMaxTracks);
    ring->spare_track_slots.reserve(n_tracks);
    for (size_t ti = 0; ti < n_tracks; ++ti) {
        std::vector<ResolvedRealtimeClip> track_clips;
        for (const auto& rc : resolved) {
            if (rc.mc.clip.track_id == track_ids[ti]) track_clips.push_back(rc);
        }
        PreparedTrackSpareSlot slot;
        slot.track_id = track_ids[ti];
        slot.start_sample = s0;
        slot.frame_count = nframes;
        slot.interleaved.assign(nframes * kChannels, 0.0f);
        if (!track_clips.empty()) {
            const std::vector<std::string> single_tid = {track_ids[ti]};
            render_resolved_clips(track_clips, single_tid, s0, slot.interleaved.data(), nframes, nullptr, nullptr);
        }
        ring->spare_track_slots.push_back(std::move(slot));
    }

    // Sum per-track spare buffers into master mix + compute 256-frame per-track meter summary chunks.
    for (size_t c = 0; c < nchunks; ++c) {
        const size_t pos = c * PreparedAudioRing::kMeterChunkFrames;
        const size_t take = std::min(PreparedAudioRing::kMeterChunkFrames, nframes - pos);
        auto& tc = ring->track_chunks[c];
        for (size_t s = 0; s < ring->spare_track_slots.size(); ++s) {
            const float* src = ring->spare_track_slots[s].interleaved.data() + pos * kChannels;
            float* dst = ring->interleaved.data() + pos * kChannels;
            float tpl = 0.0f, tpr = 0.0f;
            bool tclip = false;
            for (size_t i = 0; i < take; ++i) {
                const float l = src[i * 2];
                const float r = src[i * 2 + 1];
                const float al = std::abs(l), ar = std::abs(r);
                if (al >= 0.99f || ar >= 0.99f) tclip = true;
                if (al > tpl) tpl = al;
                if (ar > tpr) tpr = ar;
                dst[i * 2] += l;
                dst[i * 2 + 1] += r;
            }
            tc.peak_l[s] = std::min(1.0f, tpl);
            tc.peak_r[s] = std::min(1.0f, tpr);
            tc.clipped[s] = tclip;
        }
        float* dst = ring->interleaved.data() + pos * kChannels;
        for (size_t i = 0; i < take * kChannels; ++i) {
            dst[i] = std::clamp(dst[i], -1.0f, 1.0f);
        }
    }

    {
        std::lock_guard<std::mutex> rlk(rt_snap_mu_);
        // Guard against ABA stale overwrite if set_project / register_pcm_asset / clear_assets ran while rendering.
        if (rt_gen_.load(std::memory_order_acquire) != gen_rendered) {
            return 0;
        }
        rt_prebuffers_[rt_prebuf_write_idx_] = std::move(ring);
        rt_prebuf_write_idx_ = (rt_prebuf_write_idx_ + 1u) % 2u;
    }
    return nframes;
}

size_t AudioMixerCore::prebuffered_frames() const {
    std::lock_guard<std::mutex> rlk(rt_snap_mu_);
    size_t total = 0;
    for (const auto& slot : rt_prebuffers_) {
        if (slot) total += slot->frame_count;
    }
    return total;
}

double AudioMixerCore::prebuffered_end_sec() const {
    std::lock_guard<std::mutex> rlk(rt_snap_mu_);
    int64_t best_end = -1;
    for (const auto& slot : rt_prebuffers_) {
        if (slot && slot->frame_count > 0) {
            best_end = std::max(best_end, slot->start_sample + static_cast<int64_t>(slot->frame_count));
        }
    }
    return best_end >= 0 ? (static_cast<double>(best_end) / kSampleRate) : -1.0;
}

size_t AudioMixerCore::spare_track_slot_count() const {
    std::lock_guard<std::mutex> rlk(rt_snap_mu_);
    size_t max_slots = 0;
    for (const auto& slot : rt_prebuffers_) {
        if (slot) max_slots = std::max(max_slots, slot->spare_track_slots.size());
    }
    return max_slots;
}

void AudioMixerCore::schedule_background_dsp_locked() {
    bool needs_work = false;
    for (const auto& mc : active_clips_) {
        if (!mc.clip.asset_id.has_value()) continue;
        if (pcm_cache_.find(*mc.clip.asset_id) == pcm_cache_.end()) continue;
        const bool vi_on = !mc.clip.is_reversed() && mc.clip.voice_isolation.has_value() && mc.clip.voice_isolation->on && mc.clip.voice_isolation->amount > 0.5;
        if (vi_on && voice_stems_cache_.find(*mc.clip.asset_id) == voice_stems_cache_.end()) {
            needs_work = true;
            break;
        }
        const double sp = std::clamp(mc.clip.speed, 0.25, 4.0);
        if (mc.clip.preserve_pitch && !mc.clip.ramp.has_value() && std::abs(sp - 1.0) > 0.01) {
            const std::string skey = make_stretch_key(*mc.clip.asset_id, sp, vi_on, vi_on ? mc.clip.voice_isolation->amount : 0.0, mc.clip.is_reversed());
            if (stretched_cache_.find(skey) == stretched_cache_.end()) {
                needs_work = true;
                break;
            }
        }
        if (!mc.duck_under_track_id.empty() && mc.duck_low_linear < 0.999 &&
            activity_cache_.find(mc.duck_under_track_id) == activity_cache_.end()) {
            needs_work = true;
            break;
        }
    }
    if (!needs_work) return;
    dsp_pending_ = true;
    if (!dsp_worker_.joinable()) {
        dsp_worker_ = std::thread([this]() { dsp_worker_loop(); });
    }
    dsp_cv_.notify_one();
}

void AudioMixerCore::dsp_worker_loop() {
    while (true) {
        enum class TaskKind { None, VoiceIso, Wsola, DuckActivity };
        TaskKind kind = TaskKind::None;
        std::string asset_id;
        std::string stretch_key;
        std::string duck_track_id;
        double speed = 1.0;
        double vi_amount = 0.0;
        bool rev_wsola = false;
        std::shared_ptr<const std::vector<float>> pcm;
        std::shared_ptr<const VoiceIsolationStems> vi_stems;
        std::vector<MixClip> clips_copy;
        std::unordered_map<std::string, std::shared_ptr<const std::vector<float>>> pcm_map;

        {
            std::unique_lock<std::mutex> lk(mu_);
            dsp_cv_.wait(lk, [this]() {
                return dsp_stop_ || (dsp_pending_ && !playback_active_.load(std::memory_order_acquire));
            });
            if (dsp_stop_) return;

            for (const auto& mc : active_clips_) {
                if (!mc.clip.asset_id.has_value()) continue;
                auto pit = pcm_cache_.find(*mc.clip.asset_id);
                if (pit == pcm_cache_.end() || !pit->second.value || pit->second.value->empty()) continue;

                const bool vi_on = !mc.clip.is_reversed() && mc.clip.voice_isolation.has_value() && mc.clip.voice_isolation->on && mc.clip.voice_isolation->amount > 0.5;
                if (vi_on && voice_stems_cache_.find(*mc.clip.asset_id) == voice_stems_cache_.end()) {
                    kind = TaskKind::VoiceIso;
                    asset_id = *mc.clip.asset_id;
                    pcm = pit->second.value;
                    break;
                }
                const double sp = std::clamp(mc.clip.speed, 0.25, 4.0);
                if (mc.clip.preserve_pitch && !mc.clip.ramp.has_value() && std::abs(sp - 1.0) > 0.01) {
                    const std::string skey = make_stretch_key(*mc.clip.asset_id, sp, vi_on, vi_on ? mc.clip.voice_isolation->amount : 0.0, mc.clip.is_reversed());
                    if (stretched_cache_.find(skey) == stretched_cache_.end()) {
                        kind = TaskKind::Wsola;
                        asset_id = *mc.clip.asset_id;
                        stretch_key = skey;
                        speed = sp;
                        rev_wsola = mc.clip.is_reversed();
                        pcm = pit->second.value;
                        if (vi_on) {
                            vi_amount = mc.clip.voice_isolation->amount;
                            auto vit = voice_stems_cache_.find(asset_id);
                            if (vit != voice_stems_cache_.end()) vi_stems = vit->second.value;
                        }
                        break;
                    }
                }
                if (!mc.duck_under_track_id.empty() && mc.duck_low_linear < 0.999 &&
                    activity_cache_.find(mc.duck_under_track_id) == activity_cache_.end()) {
                    kind = TaskKind::DuckActivity;
                    duck_track_id = mc.duck_under_track_id;
                    clips_copy = active_clips_;
                    for (const auto& [k, v] : pcm_cache_) pcm_map.emplace(k, v.value);
                    break;
                }
            }

            if (kind == TaskKind::None) {
                dsp_pending_ = false;
                continue;
            }
        }

        // Execute heavy DSP completely unlocked so neither the audio thread nor UI/MCP are blocked.
        if (kind == TaskKind::VoiceIso && pcm) {
            VoiceEnhanceOptions opts;
            opts.asset_id = asset_id;
            opts.cache_key = build_voice_cache_key(asset_id, *pcm);
            opts.use_disk_cache = true;
            auto stems = std::make_shared<VoiceIsolationStems>(build_voice_isolation_stems_ex(*pcm, opts));
            const size_t bytes = (stems->voice.size() + stems->rest.size()) * sizeof(float);
            std::lock_guard<std::mutex> lk(mu_);
            if (pcm_cache_.find(asset_id) != pcm_cache_.end()) {
                voice_stems_cache_[asset_id] = {std::move(stems), bytes, ++lru_tick_};
                enforce_cache_budget_locked();
                publish_realtime_snapshot_locked();
            }
        } else if (kind == TaskKind::Wsola && pcm) {
            std::vector<float> src_for_stretch;
            if (!rev_wsola && vi_stems && vi_stems->voice.size() == pcm->size() && vi_stems->rest.size() == pcm->size()) {
                src_for_stretch = mix_voice_isolation_stems(*vi_stems, vi_amount);
            } else if (rev_wsola) {
                src_for_stretch = reverse_interleaved_stereo_pcm_chunked(*pcm, asset_id);
            }
            const auto& base_buf = src_for_stretch.empty() ? *pcm : src_for_stretch;
            auto stretched = std::make_shared<std::vector<float>>(
                time_stretch_wsola(base_buf, speed, static_cast<int>(kSampleRate))
            );
            const size_t bytes = stretched->size() * sizeof(float);
            std::lock_guard<std::mutex> lk(mu_);
            if (pcm_cache_.find(asset_id) != pcm_cache_.end()) {
                stretched_cache_[stretch_key] = {std::move(stretched), bytes, ++lru_tick_};
                enforce_cache_budget_locked();
                publish_realtime_snapshot_locked();
            }
        } else if (kind == TaskKind::DuckActivity) {
            auto merged = std::make_shared<const std::vector<ActivitySpan>>(
                compute_track_activity(clips_copy, pcm_map, duck_track_id)
            );
            std::lock_guard<std::mutex> lk(mu_);
            activity_cache_[duck_track_id] = std::move(merged);
            publish_realtime_snapshot_locked();
        }
    }
}

void AudioMixerCore::render_resolved_clips(
    const std::vector<ResolvedRealtimeClip>& clips,
    const std::vector<std::string>& track_ids,
    int64_t start_sample,
    float* out_interleaved,
    size_t frame_count,
    AudioMeterSnapshot* meter_out,
    RealtimeMeterBlock* rt_meter
) {
    const double block_t0 = static_cast<double>(start_sample) / kSampleRate;
    const double block_t1 = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;

    constexpr double kAttack = 0.15;
    constexpr double kRelease = 0.50;

    const bool track_metering = (meter_out != nullptr || rt_meter != nullptr) && !track_ids.empty();
    const size_t n_tracks = std::min<size_t>(track_ids.size(), RealtimeMeterBlock::kMaxTracks);
    std::array<float, RealtimeMeterBlock::kMaxTracks> tr_peak_l{};
    std::array<float, RealtimeMeterBlock::kMaxTracks> tr_peak_r{};
    std::array<bool, RealtimeMeterBlock::kMaxTracks> tr_clip{};

    for (const auto& rc : clips) {
        const auto& mc = rc.mc;
        const double eff_start = (mc.fade_in_x_start >= 0.0) ? std::min(mc.clip.start, mc.fade_in_x_start) : mc.clip.start;
        const double eff_end   = (mc.fade_out_x_end >= 0.0)  ? std::max(mc.clip.end(), mc.fade_out_x_end) : mc.clip.end();
        if (eff_end <= block_t0 || eff_start >= block_t1) continue;
        if (!rc.pcm || rc.pcm->size() < 4) continue;

        const auto& pcm = *rc.pcm;
        const size_t total_src_frames = pcm.size() / 2;
        if (total_src_frames < 2) continue;
        const double pcm_dur = static_cast<double>(total_src_frames) / kSampleRate;
        const double ref_dur = (mc.asset_duration > 1e-6) ? mc.asset_duration : pcm_dur;
        const bool is_rev = mc.clip.is_reversed();
        const FadeCurve in_c = mc.clip.fade_in_curve.value_or(FadeCurve::Linear);
        const FadeCurve out_c = mc.clip.fade_out_curve.value_or(FadeCurve::Linear);
        const bool slot_valid = track_metering && rc.track_meter_slot >= 0 &&
                                static_cast<size_t>(rc.track_meter_slot) < n_tracks;
        const size_t slot = slot_valid ? static_cast<size_t>(rc.track_meter_slot) : 0u;

        // Block-level cursor into sorted ducking activity spans (O(1) amortized per sample).
        const auto* duck_spans = (rc.duck_spans && !rc.duck_spans->empty()) ? rc.duck_spans.get() : nullptr;
        size_t span_cursor = 0;
        if (duck_spans) {
            auto it = std::lower_bound(
                duck_spans->begin(),
                duck_spans->end(),
                block_t0 - kRelease,
                [](const ActivitySpan& s, double key) { return s.end < key; }
            );
            span_cursor = static_cast<size_t>(it - duck_spans->begin());
        }

        const bool has_vi_stems = rc.vi_stems && rc.vi_stems->voice.size() == pcm.size() && rc.vi_stems->rest.size() == pcm.size();
        const bool has_wsola = rc.wsola_pcm && rc.wsola_pcm->size() >= 4;
        const std::vector<KeyframePoint>* vol_kf = nullptr;
        if (mc.clip.keyframes.has_value()) {
            auto kit = mc.clip.keyframes->find("volume");
            if (kit != mc.clip.keyframes->end() && !kit->second.empty()) {
                vol_kf = &kit->second;
            }
        }
        double cached_kf_gain = rc.base_gain;
        bool kf_init = false;

        for (size_t i = 0; i < frame_count; ++i) {
            const double t = static_cast<double>(start_sample + static_cast<int64_t>(i)) / kSampleRate;
            if (t < eff_start || t >= eff_end) continue;

            if (vol_kf && (!kf_init || (i % 32u == 0u))) {
                kf_init = true;
                const double local_t = std::clamp(t - mc.clip.start, 0.0, mc.clip.duration);
                const double raw_db = evaluate_keyframe_track(*vol_kf, local_t, mc.clip.gain_db);
                const double kf_db = std::isfinite(raw_db) ? std::clamp(raw_db, -60.0, 24.0) : std::clamp(mc.clip.gain_db, -60.0, 24.0);
                cached_kf_gain = mc.track_gain_linear * db_to_linear(kf_db);
            }
            double g = vol_kf ? cached_kf_gain : rc.base_gain;
            if (duck_spans) {
                const size_t nspans = duck_spans->size();
                while (span_cursor < nspans && (*duck_spans)[span_cursor].end + kRelease < t) {
                    ++span_cursor;
                }
                double dg = 1.0;
                for (size_t k = span_cursor; k < nspans; ++k) {
                    const auto& s = (*duck_spans)[k];
                    if (s.start - kAttack > t) break;
                    double f = 0.0;
                    if (t < s.start) f = (s.start - t) / kAttack;
                    else if (t > s.end) f = (t - s.end) / kRelease;
                    dg = std::min(dg, mc.duck_low_linear + (1.0 - mc.duck_low_linear) * f);
                }
                g *= dg;
            }
            if (mc.clip.fade_in > 1e-6 && t < mc.clip.start + mc.clip.fade_in) {
                g *= apply_fade_curve(in_c, (t - mc.clip.start) / mc.clip.fade_in);
            }
            if (mc.clip.fade_out > 1e-6 && t > mc.clip.end() - mc.clip.fade_out) {
                g *= apply_fade_curve(out_c, (mc.clip.end() - t) / mc.clip.fade_out);
            }
            if (mc.fade_in_x_start >= 0.0 && mc.fade_in_x_end > mc.fade_in_x_start && t < mc.fade_in_x_end) {
                const double k = std::clamp((t - mc.fade_in_x_start) / (mc.fade_in_x_end - mc.fade_in_x_start), 0.0, 1.0);
                g *= mc.fade_in_power ? equal_power_gain(k) : k;
            }
            if (mc.fade_out_x_start >= 0.0 && mc.fade_out_x_end > mc.fade_out_x_start && t > mc.fade_out_x_start) {
                const double k = std::clamp((mc.fade_out_x_end - t) / (mc.fade_out_x_end - mc.fade_out_x_start), 0.0, 1.0);
                g *= mc.fade_out_power ? equal_power_gain(k) : k;
            }

            double src_sec = mc.clip.source_time_at(t);
            const double raw_src_sec = src_sec;
            if (is_rev) {
                src_sec = ref_dur - src_sec;
            }
            float l = 0.0f, r = 0.0f;
            if (has_wsola) {
                const auto& wb = *rc.wsola_pcm;
                const size_t w_frames = wb.size() / 2;
                if (w_frames < 2) continue;
                const double w_sec = is_rev ? (pcm_dur - (ref_dur - raw_src_sec)) : src_sec;
                const double w_pos = (w_sec / rc.clip_speed) * kSampleRate;
                if (w_pos < 0.0 || w_pos > static_cast<double>(w_frames - 1)) continue;
                size_t w0 = static_cast<size_t>(w_pos);
                float frac = static_cast<float>(w_pos - static_cast<double>(w0));
                if (w0 >= w_frames - 1) { w0 = w_frames - 2; frac = 1.0f; }
                l = wb[w0 * 2] * (1.0f - frac) + wb[(w0 + 1) * 2] * frac;
                r = wb[w0 * 2 + 1] * (1.0f - frac) + wb[(w0 + 1) * 2 + 1] * frac;
            } else {
                const double src_pos = src_sec * kSampleRate;
                if (src_pos < 0.0 || src_pos > static_cast<double>(total_src_frames - 1)) continue;
                size_t s0 = static_cast<size_t>(src_pos);
                float frac = static_cast<float>(src_pos - static_cast<double>(s0));
                if (s0 >= total_src_frames - 1) { s0 = total_src_frames - 2; frac = 1.0f; }
                if (has_vi_stems) {
                    const float bg = rc.vi_bg_gain;
                    const float l0 = rc.vi_stems->voice[s0 * 2] + rc.vi_stems->rest[s0 * 2] * bg;
                    const float l1 = rc.vi_stems->voice[(s0 + 1) * 2] + rc.vi_stems->rest[(s0 + 1) * 2] * bg;
                    const float r0 = rc.vi_stems->voice[s0 * 2 + 1] + rc.vi_stems->rest[s0 * 2 + 1] * bg;
                    const float r1 = rc.vi_stems->voice[(s0 + 1) * 2 + 1] + rc.vi_stems->rest[(s0 + 1) * 2 + 1] * bg;
                    l = l0 * (1.0f - frac) + l1 * frac;
                    r = r0 * (1.0f - frac) + r1 * frac;
                } else {
                    l = pcm[s0 * 2] * (1.0f - frac) + pcm[(s0 + 1) * 2] * frac;
                    r = pcm[s0 * 2 + 1] * (1.0f - frac) + pcm[(s0 + 1) * 2 + 1] * frac;
                }
            }

            const float gl = static_cast<float>(l * g);
            const float gr = static_cast<float>(r * g);
            out_interleaved[i * 2]     += gl;
            out_interleaved[i * 2 + 1] += gr;
            if (slot_valid) {
                const float al = std::abs(gl);
                const float ar = std::abs(gr);
                if (al > tr_peak_l[slot]) tr_peak_l[slot] = al;
                if (ar > tr_peak_r[slot]) tr_peak_r[slot] = ar;
                if (al >= 0.99f || ar >= 0.99f) tr_clip[slot] = true;
            }
        }
    }

    float peak_l = 0.0f, peak_r = 0.0f;
    double sq_l = 0.0, sq_r = 0.0;
    bool clipped = false;
    for (size_t i = 0; i < frame_count; ++i) {
        float l = out_interleaved[i * 2];
        float r = out_interleaved[i * 2 + 1];
        if (std::abs(l) >= 0.99f || std::abs(r) >= 0.99f) clipped = true;
        l = std::clamp(l, -1.0f, 1.0f);
        r = std::clamp(r, -1.0f, 1.0f);
        out_interleaved[i * 2] = l;
        out_interleaved[i * 2 + 1] = r;
        peak_l = std::max(peak_l, std::abs(l));
        peak_r = std::max(peak_r, std::abs(r));
        sq_l += static_cast<double>(l) * l;
        sq_r += static_cast<double>(r) * r;
    }

    const float rms_l = frame_count > 0 ? static_cast<float>(std::sqrt(sq_l / frame_count)) : 0.0f;
    const float rms_r = frame_count > 0 ? static_cast<float>(std::sqrt(sq_r / frame_count)) : 0.0f;

    if (rt_meter) {
        rt_meter->peak_l = peak_l;
        rt_meter->peak_r = peak_r;
        rt_meter->rms_l = rms_l;
        rt_meter->rms_r = rms_r;
        rt_meter->clipped = clipped;
        rt_meter->track_count = static_cast<uint8_t>(n_tracks);
        for (size_t s = 0; s < n_tracks; ++s) {
            rt_meter->track_peak_l[s] = std::min(1.0f, tr_peak_l[s]);
            rt_meter->track_peak_r[s] = std::min(1.0f, tr_peak_r[s]);
            rt_meter->track_clipped[s] = tr_clip[s];
        }
    }

    if (meter_out) {
        auto to_db = [](float p) -> float {
            if (p <= 1e-5f) return -96.0f;
            return std::max(-96.0f, 20.0f * std::log10(p));
        };
        meter_out->peak_l = peak_l;
        meter_out->peak_r = peak_r;
        meter_out->rms_l = rms_l;
        meter_out->rms_r = rms_r;
        meter_out->db_l = to_db(peak_l);
        meter_out->db_r = to_db(peak_r);
        meter_out->peak_hold_db_l = meter_out->db_l;
        meter_out->peak_hold_db_r = meter_out->db_r;
        meter_out->clipped = clipped;
        meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
        meter_out->tracks.clear();
        for (size_t s = 0; s < n_tracks; ++s) {
            TrackMeterLevel tl;
            tl.peak_l = std::min(1.0f, tr_peak_l[s]);
            tl.peak_r = std::min(1.0f, tr_peak_r[s]);
            tl.peak_db = to_db(std::max(tl.peak_l, tl.peak_r));
            tl.clipped = tr_clip[s];
            meter_out->tracks[track_ids[s]] = tl;
        }
    }
}

void AudioMixerCore::render_block_realtime_fast(
    int64_t start_sample,
    float* out_interleaved,
    size_t frame_count,
    RealtimeMeterBlock* rt_meter
) const {
    std::fill(out_interleaved, out_interleaved + frame_count * kChannels, 0.0f);
    if (rt_meter) *rt_meter = {};

    std::shared_ptr<const RealtimeSnapshot> snap;
    std::shared_ptr<const PreparedAudioRing> prebuf;
    std::array<std::shared_ptr<const PreparedAudioRing>, 2> slots_copy{};
    {
        std::unique_lock<std::mutex> rlk(rt_snap_mu_, std::try_to_lock);
        if (!rlk.owns_lock()) return;
        snap = rt_snapshot_;
        slots_copy = rt_prebuffers_;
        for (const auto& cand : slots_copy) {
            if (cand &&
                start_sample >= cand->start_sample &&
                start_sample + static_cast<int64_t>(frame_count) <= cand->start_sample + static_cast<int64_t>(cand->frame_count)) {
                prebuf = cand;
                break;
            }
        }
    }
    if (prebuf) {
        rt_prebuffer_hits_.fetch_add(1, std::memory_order_relaxed);
        const size_t rel_frame = static_cast<size_t>(start_sample - prebuf->start_sample);
        const size_t off = rel_frame * kChannels;
        std::memcpy(out_interleaved, prebuf->interleaved.data() + off, frame_count * kChannels * sizeof(float));
        if (rt_meter) {
            float peak_l = 0.0f, peak_r = 0.0f;
            double sq_l = 0.0, sq_r = 0.0;
            bool clipped = false;
            for (size_t i = 0; i < frame_count; ++i) {
                const float l = out_interleaved[i * 2];
                const float r = out_interleaved[i * 2 + 1];
                const float al = std::abs(l);
                const float ar = std::abs(r);
                if (al >= 0.99f || ar >= 0.99f) clipped = true;
                if (al > peak_l) peak_l = al;
                if (ar > peak_r) peak_r = ar;
                sq_l += static_cast<double>(l) * l;
                sq_r += static_cast<double>(r) * r;
            }
            rt_meter->peak_l = peak_l;
            rt_meter->peak_r = peak_r;
            rt_meter->rms_l = frame_count > 0 ? static_cast<float>(std::sqrt(sq_l / frame_count)) : 0.0f;
            rt_meter->rms_r = frame_count > 0 ? static_cast<float>(std::sqrt(sq_r / frame_count)) : 0.0f;
            rt_meter->clipped = clipped;
            const size_t nt = std::min<size_t>(prebuf->track_ids.size(), RealtimeMeterBlock::kMaxTracks);
            rt_meter->track_count = nt;
            if (nt > 0 && !prebuf->track_chunks.empty() && frame_count > 0) {
                const size_t c0 = rel_frame / PreparedAudioRing::kMeterChunkFrames;
                const size_t c1 = std::min(prebuf->track_chunks.size() - 1,
                                           (rel_frame + frame_count - 1) / PreparedAudioRing::kMeterChunkFrames);
                for (size_t c = c0; c <= c1; ++c) {
                    const auto& tc = prebuf->track_chunks[c];
                    for (size_t s = 0; s < nt; ++s) {
                        if (tc.peak_l[s] > rt_meter->track_peak_l[s]) rt_meter->track_peak_l[s] = tc.peak_l[s];
                        if (tc.peak_r[s] > rt_meter->track_peak_r[s]) rt_meter->track_peak_r[s] = tc.peak_r[s];
                        if (tc.clipped[s]) rt_meter->track_clipped[s] = true;
                    }
                }
            }
        }
        return;
    }

    // Cross-boundary zero-alloc handoff: sum independent per-track spare slots across adjacent dual slots [slotA | slotB].
    if (frame_count > 0 && slots_copy[0] && slots_copy[1]) {
        const auto* first = slots_copy[0].get();
        const auto* second = slots_copy[1].get();
        if (second->start_sample < first->start_sample) std::swap(first, second);
        const int64_t f_end = first->start_sample + static_cast<int64_t>(first->frame_count);
        const int64_t s_end = second->start_sample + static_cast<int64_t>(second->frame_count);
        const int64_t req_end = start_sample + static_cast<int64_t>(frame_count);
        if (start_sample >= first->start_sample && start_sample < f_end &&
            second->start_sample <= f_end && req_end <= s_end &&
            (!first->spare_track_slots.empty() || !second->spare_track_slots.empty())) {
            const size_t n1 = static_cast<size_t>(f_end - start_sample);
            const size_t n2 = frame_count - n1;
            const size_t off1 = static_cast<size_t>(start_sample - first->start_sample);
            const size_t off2 = static_cast<size_t>(f_end - second->start_sample);

            const std::string* merged_ids[RealtimeMeterBlock::kMaxTracks]{};
            size_t nt = 0;
            auto find_or_add_track = [&](const std::string& tid) -> size_t {
                for (size_t k = 0; k < nt; ++k) {
                    if (*merged_ids[k] == tid) return k;
                }
                if (nt < RealtimeMeterBlock::kMaxTracks) {
                    merged_ids[nt] = &tid;
                    return nt++;
                }
                return RealtimeMeterBlock::kMaxTracks;
            };

            float tr_pl[RealtimeMeterBlock::kMaxTracks]{};
            float tr_pr[RealtimeMeterBlock::kMaxTracks]{};
            bool tr_cl[RealtimeMeterBlock::kMaxTracks]{};
            for (const auto& sp : first->spare_track_slots) {
                if (sp.interleaved.size() < (off1 + n1) * kChannels) continue;
                const size_t slot = find_or_add_track(sp.track_id);
                const float* src = sp.interleaved.data() + off1 * kChannels;
                for (size_t i = 0; i < n1; ++i) {
                    const float l = src[i * 2], r = src[i * 2 + 1];
                    out_interleaved[i * 2] += l;
                    out_interleaved[i * 2 + 1] += r;
                    if (slot < RealtimeMeterBlock::kMaxTracks) {
                        const float al = std::abs(l), ar = std::abs(r);
                        if (al > tr_pl[slot]) tr_pl[slot] = al;
                        if (ar > tr_pr[slot]) tr_pr[slot] = ar;
                        if (al >= 0.99f || ar >= 0.99f) tr_cl[slot] = true;
                    }
                }
            }
            for (const auto& sp : second->spare_track_slots) {
                if (sp.interleaved.size() < (off2 + n2) * kChannels) continue;
                const size_t slot = find_or_add_track(sp.track_id);
                const float* src = sp.interleaved.data() + off2 * kChannels;
                for (size_t i = 0; i < n2; ++i) {
                    const float l = src[i * 2], r = src[i * 2 + 1];
                    out_interleaved[(n1 + i) * 2] += l;
                    out_interleaved[(n1 + i) * 2 + 1] += r;
                    if (slot < RealtimeMeterBlock::kMaxTracks) {
                        const float al = std::abs(l), ar = std::abs(r);
                        if (al > tr_pl[slot]) tr_pl[slot] = al;
                        if (ar > tr_pr[slot]) tr_pr[slot] = ar;
                        if (al >= 0.99f || ar >= 0.99f) tr_cl[slot] = true;
                    }
                }
            }
            float peak_l = 0.0f, peak_r = 0.0f;
            double sq_l = 0.0, sq_r = 0.0;
            bool clipped = false;
            for (size_t i = 0; i < frame_count; ++i) {
                float l = out_interleaved[i * 2];
                float r = out_interleaved[i * 2 + 1];
                if (std::abs(l) >= 0.99f || std::abs(r) >= 0.99f) clipped = true;
                l = std::clamp(l, -1.0f, 1.0f);
                r = std::clamp(r, -1.0f, 1.0f);
                out_interleaved[i * 2] = l;
                out_interleaved[i * 2 + 1] = r;
                if (std::abs(l) > peak_l) peak_l = std::abs(l);
                if (std::abs(r) > peak_r) peak_r = std::abs(r);
                sq_l += static_cast<double>(l) * l;
                sq_r += static_cast<double>(r) * r;
            }
            if (rt_meter) {
                rt_meter->peak_l = peak_l;
                rt_meter->peak_r = peak_r;
                rt_meter->rms_l = static_cast<float>(std::sqrt(sq_l / frame_count));
                rt_meter->rms_r = static_cast<float>(std::sqrt(sq_r / frame_count));
                rt_meter->clipped = clipped;
                rt_meter->track_count = nt;
                for (size_t s = 0; s < nt; ++s) {
                    rt_meter->track_peak_l[s] = std::min(1.0f, tr_pl[s]);
                    rt_meter->track_peak_r[s] = std::min(1.0f, tr_pr[s]);
                    rt_meter->track_clipped[s] = tr_cl[s];
                }
            }
            rt_prebuffer_hits_.fetch_add(1, std::memory_order_relaxed);
            rt_spare_slot_hits_.fetch_add(1, std::memory_order_relaxed);
            return;
        }
    }
    if (!snap || snap->clips.empty()) return;
    render_resolved_clips(snap->clips, snap->track_ids, start_sample, out_interleaved, frame_count, nullptr, rt_meter);
}

std::vector<std::string> AudioMixerCore::realtime_meter_track_ids() const {
    std::lock_guard<std::mutex> rlk(rt_snap_mu_);
    if (!rt_snapshot_) return {};
    return rt_snapshot_->track_ids;
}

void AudioMixerCore::render_block_realtime(
    int64_t start_sample,
    float* out_interleaved,
    size_t frame_count,
    AudioMeterSnapshot* meter_out
) const {
    std::fill(out_interleaved, out_interleaved + frame_count * kChannels, 0.0f);

    std::shared_ptr<const RealtimeSnapshot> snap;
    std::shared_ptr<const PreparedAudioRing> prebuf;
    std::array<std::shared_ptr<const PreparedAudioRing>, 2> slots_copy{};
    {
        std::unique_lock<std::mutex> rlk(rt_snap_mu_, std::try_to_lock);
        if (!rlk.owns_lock()) {
            if (meter_out) {
                *meter_out = {};
                meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
            }
            return;
        }
        snap = rt_snapshot_;
        slots_copy = rt_prebuffers_;
        for (const auto& cand : slots_copy) {
            if (cand &&
                start_sample >= cand->start_sample &&
                start_sample + static_cast<int64_t>(frame_count) <= cand->start_sample + static_cast<int64_t>(cand->frame_count)) {
                prebuf = cand;
                break;
            }
        }
    }
    if (prebuf) {
        rt_prebuffer_hits_.fetch_add(1, std::memory_order_relaxed);
        const size_t rel_frame = static_cast<size_t>(start_sample - prebuf->start_sample);
        const size_t off = rel_frame * kChannels;
        std::memcpy(out_interleaved, prebuf->interleaved.data() + off, frame_count * kChannels * sizeof(float));
        if (meter_out) {
            float peak_l = 0.0f, peak_r = 0.0f;
            double sq_l = 0.0, sq_r = 0.0;
            bool clipped = false;
            for (size_t i = 0; i < frame_count; ++i) {
                const float l = out_interleaved[i * 2];
                const float r = out_interleaved[i * 2 + 1];
                const float al = std::abs(l);
                const float ar = std::abs(r);
                if (al >= 0.99f || ar >= 0.99f) clipped = true;
                if (al > peak_l) peak_l = al;
                if (ar > peak_r) peak_r = ar;
                sq_l += static_cast<double>(l) * l;
                sq_r += static_cast<double>(r) * r;
            }
            auto to_db = [](float p) -> float {
                if (p <= 1e-5f) return -96.0f;
                return std::max(-96.0f, 20.0f * std::log10(p));
            };
            meter_out->peak_l = peak_l;
            meter_out->peak_r = peak_r;
            meter_out->rms_l = frame_count > 0 ? static_cast<float>(std::sqrt(sq_l / frame_count)) : 0.0f;
            meter_out->rms_r = frame_count > 0 ? static_cast<float>(std::sqrt(sq_r / frame_count)) : 0.0f;
            meter_out->db_l = to_db(peak_l);
            meter_out->db_r = to_db(peak_r);
            meter_out->peak_hold_db_l = meter_out->db_l;
            meter_out->peak_hold_db_r = meter_out->db_r;
            meter_out->clipped = clipped;
            meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
            meter_out->tracks.clear();
            const size_t nt = std::min<size_t>(prebuf->track_ids.size(), RealtimeMeterBlock::kMaxTracks);
            if (nt > 0 && !prebuf->track_chunks.empty() && frame_count > 0) {
                const size_t c0 = rel_frame / PreparedAudioRing::kMeterChunkFrames;
                const size_t c1 = std::min(prebuf->track_chunks.size() - 1,
                                           (rel_frame + frame_count - 1) / PreparedAudioRing::kMeterChunkFrames);
                for (size_t s = 0; s < nt; ++s) {
                    TrackMeterLevel tl;
                    for (size_t c = c0; c <= c1; ++c) {
                        const auto& tc = prebuf->track_chunks[c];
                        tl.peak_l = std::max(tl.peak_l, tc.peak_l[s]);
                        tl.peak_r = std::max(tl.peak_r, tc.peak_r[s]);
                        if (tc.clipped[s]) tl.clipped = true;
                    }
                    tl.peak_db = to_db(std::max(tl.peak_l, tl.peak_r));
                    meter_out->tracks[prebuf->track_ids[s]] = tl;
                }
            }
        }
        return;
    }

    // Cross-boundary handoff via independent per-track spare slots across adjacent dual slots [slotA | slotB].
    if (frame_count > 0 && slots_copy[0] && slots_copy[1]) {
        const auto* first = slots_copy[0].get();
        const auto* second = slots_copy[1].get();
        if (second->start_sample < first->start_sample) std::swap(first, second);
        const int64_t f_end = first->start_sample + static_cast<int64_t>(first->frame_count);
        const int64_t s_end = second->start_sample + static_cast<int64_t>(second->frame_count);
        const int64_t req_end = start_sample + static_cast<int64_t>(frame_count);
        if (start_sample >= first->start_sample && start_sample < f_end &&
            second->start_sample <= f_end && req_end <= s_end &&
            (!first->spare_track_slots.empty() || !second->spare_track_slots.empty())) {
            const size_t n1 = static_cast<size_t>(f_end - start_sample);
            const size_t n2 = frame_count - n1;
            const size_t off1 = static_cast<size_t>(start_sample - first->start_sample);
            const size_t off2 = static_cast<size_t>(f_end - second->start_sample);

            const std::string* merged_ids[RealtimeMeterBlock::kMaxTracks]{};
            size_t nt = 0;
            auto find_or_add_track = [&](const std::string& tid) -> size_t {
                for (size_t k = 0; k < nt; ++k) {
                    if (*merged_ids[k] == tid) return k;
                }
                if (nt < RealtimeMeterBlock::kMaxTracks) {
                    merged_ids[nt] = &tid;
                    return nt++;
                }
                return RealtimeMeterBlock::kMaxTracks;
            };

            float tr_pl[RealtimeMeterBlock::kMaxTracks]{};
            float tr_pr[RealtimeMeterBlock::kMaxTracks]{};
            bool tr_cl[RealtimeMeterBlock::kMaxTracks]{};
            for (const auto& sp : first->spare_track_slots) {
                if (sp.interleaved.size() < (off1 + n1) * kChannels) continue;
                const size_t slot = find_or_add_track(sp.track_id);
                const float* src = sp.interleaved.data() + off1 * kChannels;
                for (size_t i = 0; i < n1; ++i) {
                    const float l = src[i * 2], r = src[i * 2 + 1];
                    out_interleaved[i * 2] += l;
                    out_interleaved[i * 2 + 1] += r;
                    if (slot < RealtimeMeterBlock::kMaxTracks) {
                        const float al = std::abs(l), ar = std::abs(r);
                        if (al > tr_pl[slot]) tr_pl[slot] = al;
                        if (ar > tr_pr[slot]) tr_pr[slot] = ar;
                        if (al >= 0.99f || ar >= 0.99f) tr_cl[slot] = true;
                    }
                }
            }
            for (const auto& sp : second->spare_track_slots) {
                if (sp.interleaved.size() < (off2 + n2) * kChannels) continue;
                const size_t slot = find_or_add_track(sp.track_id);
                const float* src = sp.interleaved.data() + off2 * kChannels;
                for (size_t i = 0; i < n2; ++i) {
                    const float l = src[i * 2], r = src[i * 2 + 1];
                    out_interleaved[(n1 + i) * 2] += l;
                    out_interleaved[(n1 + i) * 2 + 1] += r;
                    if (slot < RealtimeMeterBlock::kMaxTracks) {
                        const float al = std::abs(l), ar = std::abs(r);
                        if (al > tr_pl[slot]) tr_pl[slot] = al;
                        if (ar > tr_pr[slot]) tr_pr[slot] = ar;
                        if (al >= 0.99f || ar >= 0.99f) tr_cl[slot] = true;
                    }
                }
            }
            float peak_l = 0.0f, peak_r = 0.0f;
            double sq_l = 0.0, sq_r = 0.0;
            bool clipped = false;
            for (size_t i = 0; i < frame_count; ++i) {
                float l = out_interleaved[i * 2];
                float r = out_interleaved[i * 2 + 1];
                if (std::abs(l) >= 0.99f || std::abs(r) >= 0.99f) clipped = true;
                l = std::clamp(l, -1.0f, 1.0f);
                r = std::clamp(r, -1.0f, 1.0f);
                out_interleaved[i * 2] = l;
                out_interleaved[i * 2 + 1] = r;
                if (std::abs(l) > peak_l) peak_l = std::abs(l);
                if (std::abs(r) > peak_r) peak_r = std::abs(r);
                sq_l += static_cast<double>(l) * l;
                sq_r += static_cast<double>(r) * r;
            }
            if (meter_out) {
                auto to_db = [](float p) -> float {
                    if (p <= 1e-5f) return -96.0f;
                    return std::max(-96.0f, 20.0f * std::log10(p));
                };
                meter_out->peak_l = peak_l;
                meter_out->peak_r = peak_r;
                meter_out->rms_l = static_cast<float>(std::sqrt(sq_l / frame_count));
                meter_out->rms_r = static_cast<float>(std::sqrt(sq_r / frame_count));
                meter_out->db_l = to_db(peak_l);
                meter_out->db_r = to_db(peak_r);
                meter_out->peak_hold_db_l = meter_out->db_l;
                meter_out->peak_hold_db_r = meter_out->db_r;
                meter_out->clipped = clipped;
                meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
                meter_out->tracks.clear();
                for (size_t s = 0; s < nt; ++s) {
                    TrackMeterLevel tl;
                    tl.peak_l = std::min(1.0f, tr_pl[s]);
                    tl.peak_r = std::min(1.0f, tr_pr[s]);
                    tl.peak_db = to_db(std::max(tl.peak_l, tl.peak_r));
                    tl.clipped = tr_cl[s];
                    meter_out->tracks[*merged_ids[s]] = tl;
                }
            }
            rt_prebuffer_hits_.fetch_add(1, std::memory_order_relaxed);
            rt_spare_slot_hits_.fetch_add(1, std::memory_order_relaxed);
            return;
        }
    }

    if (!snap || snap->clips.empty()) {
        if (meter_out) {
            *meter_out = {};
            meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
        }
        return;
    }
    render_resolved_clips(snap->clips, snap->track_ids, start_sample, out_interleaved, frame_count, meter_out, nullptr);
}

void AudioMixerCore::resolve_clips_for_range_locked(
    double block_t0,
    double block_t1,
    std::vector<ResolvedRealtimeClip>& resolved,
    std::vector<std::string>& track_ids
) const {
    resolved.clear();
    resolved.reserve(active_clips_.size());
    track_ids.clear();
    std::unordered_map<std::string, uint8_t> track_slot_map;
    bool cache_updated = false;

    for (const auto& mc : active_clips_) {
        const double eff_start = (mc.fade_in_x_start >= 0.0) ? std::min(mc.clip.start, mc.fade_in_x_start) : mc.clip.start;
        const double eff_end   = (mc.fade_out_x_end >= 0.0)  ? std::max(mc.clip.end(), mc.fade_out_x_end) : mc.clip.end();
        if (eff_end <= block_t0 || eff_start >= block_t1) continue;

        auto pit = pcm_cache_.find(*mc.clip.asset_id);
        if (pit == pcm_cache_.end() || !pit->second.value || pit->second.value->size() < 4) continue;
        pit->second.last_used = ++lru_tick_;
        const auto& pcm = *pit->second.value;

        const double base_gain = mc.track_gain_linear * db_to_linear(mc.clip.gain_db);
        if (base_gain <= 0.0) continue;

        ResolvedRealtimeClip rc;
        rc.mc = mc;
        rc.pcm = pit->second.value;
        rc.base_gain = base_gain;
        rc.clip_speed = std::clamp(mc.clip.speed, 0.25, 4.0);
        auto tslot_it = track_slot_map.find(mc.clip.track_id);
        if (tslot_it == track_slot_map.end()) {
            if (track_ids.size() < RealtimeMeterBlock::kMaxTracks) {
                const uint8_t s = static_cast<uint8_t>(track_ids.size());
                track_ids.push_back(mc.clip.track_id);
                track_slot_map[mc.clip.track_id] = s;
                rc.track_meter_slot = s;
            }
        } else {
            rc.track_meter_slot = tslot_it->second;
        }
        rc.vi_on = !mc.clip.is_reversed() && mc.clip.voice_isolation.has_value() && mc.clip.voice_isolation->on && mc.clip.voice_isolation->amount > 0.5;

        if (rc.vi_on) {
            auto vit = voice_stems_cache_.find(*mc.clip.asset_id);
            if (vit == voice_stems_cache_.end()) {
                VoiceEnhanceOptions opts;
                opts.asset_id = *mc.clip.asset_id;
                opts.cache_key = build_voice_cache_key(*mc.clip.asset_id, pcm);
                opts.use_disk_cache = true;
                auto stems = std::make_shared<VoiceIsolationStems>(build_voice_isolation_stems_ex(pcm, opts));
                const size_t bytes = (stems->voice.size() + stems->rest.size()) * sizeof(float);
                voice_stems_cache_[*mc.clip.asset_id] = {stems, bytes, ++lru_tick_};
                rc.vi_stems = stems;
                cache_updated = true;
            } else {
                vit->second.last_used = ++lru_tick_;
                rc.vi_stems = vit->second.value;
            }
            rc.vi_bg_gain = static_cast<float>(1.0 - std::clamp(mc.clip.voice_isolation->amount / 100.0, 0.0, 1.0));
        }

        const bool use_wsola = mc.clip.preserve_pitch && !mc.clip.ramp.has_value() && std::abs(rc.clip_speed - 1.0) > 0.01;
        if (use_wsola) {
            const bool is_rev = mc.clip.is_reversed();
            const std::string skey = make_stretch_key(
                *mc.clip.asset_id, rc.clip_speed, rc.vi_on, rc.vi_on ? mc.clip.voice_isolation->amount : 0.0, is_rev
            );
            auto sit = stretched_cache_.find(skey);
            if (sit == stretched_cache_.end()) {
                std::vector<float> src_for_stretch;
                if (!is_rev && rc.vi_stems && rc.vi_stems->voice.size() == pcm.size() && rc.vi_stems->rest.size() == pcm.size()) {
                    src_for_stretch = mix_voice_isolation_stems(*rc.vi_stems, mc.clip.voice_isolation->amount);
                } else if (is_rev) {
                    src_for_stretch = reverse_interleaved_stereo_pcm_chunked(pcm, *mc.clip.asset_id);
                }
                const auto& base_buf = src_for_stretch.empty() ? pcm : src_for_stretch;
                auto wsola_pcm = std::make_shared<std::vector<float>>(
                    time_stretch_wsola(base_buf, rc.clip_speed, static_cast<int>(kSampleRate))
                );
                const size_t bytes = wsola_pcm->size() * sizeof(float);
                stretched_cache_[skey] = {wsola_pcm, bytes, ++lru_tick_};
                rc.wsola_pcm = wsola_pcm;
                cache_updated = true;
            } else {
                sit->second.last_used = ++lru_tick_;
                rc.wsola_pcm = sit->second.value;
            }
        }

        if (!mc.duck_under_track_id.empty() && mc.duck_low_linear < 0.999) {
            rc.duck_spans = get_track_activity_locked(mc.duck_under_track_id);
        }
        resolved.push_back(std::move(rc));
    }

    if (cache_updated) {
        enforce_cache_budget_locked();
        publish_realtime_snapshot_locked();
    }
}

void AudioMixerCore::render_block(
    int64_t start_sample,
    float* out_interleaved,
    size_t frame_count,
    AudioMeterSnapshot* meter_out
) const {
    std::fill(out_interleaved, out_interleaved + frame_count * kChannels, 0.0f);

    std::vector<ResolvedRealtimeClip> resolved;
    std::vector<std::string> track_ids;
    {
        std::lock_guard<std::mutex> lk(mu_);
        const double block_t0 = static_cast<double>(start_sample) / kSampleRate;
        const double block_t1 = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
        resolve_clips_for_range_locked(block_t0, block_t1, resolved, track_ids);
    }

    render_resolved_clips(resolved, track_ids, start_sample, out_interleaved, frame_count, meter_out, nullptr);
}

} // namespace directcut
