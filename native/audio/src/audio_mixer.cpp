#include "openeditroom/audio_engine.hpp"

#include <algorithm>
#include <cmath>
#include <unordered_map>

namespace openeditroom {

namespace {

double db_to_linear(double db) {
    if (db <= -60.0) return 0.0;
    return std::pow(10.0, db / 20.0);
}

} // namespace

void AudioMixerCore::set_project(const Project& project) {
    std::lock_guard<std::mutex> lk(mu_);
    active_clips_.clear();
    activity_cache_.clear();

    bool any_solo = false;
    std::unordered_map<std::string, const Track*> track_map;
    for (const auto& t : project.audio_tracks) {
        if (t.solo) any_solo = true;
        track_map[t.id] = &t;
    }
    for (const auto& t : project.video_tracks) {
        track_map[t.id] = &t;
    }

    // Group audio-bearing clips by track to derive adjacent transition crossfades.
    std::unordered_map<std::string, std::vector<Clip>> by_track;
    for (const auto& c : project.clips) {
        if (c.kind != ClipKind::Audio && c.kind != ClipKind::Video) continue;
        if (!c.asset_id.has_value()) continue;
        auto tit = track_map.find(c.track_id);
        if (tit == track_map.end()) continue;
        const Track* tr = tit->second;
        if (tr->muted) continue;
        if (tr->kind == TrackKind::Audio && any_solo && !tr->solo) continue;
        by_track[c.track_id].push_back(c);
    }

    for (auto& [tid, list] : by_track) {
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
            mc.track_gain_linear = track_gain;
            mc.duck_under_track_id = duck_under;
            mc.duck_low_linear = duck_low;
            mclips.push_back(std::move(mc));
        }

        // Apply crossfade metadata when adjacent clips touch and the second has transitionIn.
        for (size_t i = 1; i < mclips.size(); ++i) {
            auto& prev = mclips[i - 1];
            auto& curr = mclips[i];
            if (!curr.clip.transition_in.has_value()) continue;
            if (std::abs(prev.clip.end() - curr.clip.start) > 0.02) continue;

            const double half = std::min({curr.clip.transition_in->duration * 0.5, prev.clip.duration * 0.49, curr.clip.duration * 0.49});
            if (half <= 1e-4) continue;
            const bool equal_power = (curr.clip.transition_in->kind != TransitionKind::DipToBlack);
            const double cut = curr.clip.start;
            if (equal_power) {
                prev.fade_out_x_start = cut - half;
                prev.fade_out_x_end = cut + half;
                prev.fade_out_power = true;
                curr.fade_in_x_start = cut - half;
                curr.fade_in_x_end = cut + half;
                curr.fade_in_power = true;
            } else {
                prev.fade_out_x_start = cut - half;
                prev.fade_out_x_end = cut;
                prev.fade_out_power = false;
                curr.fade_in_x_start = cut;
                curr.fade_in_x_end = cut + half;
                curr.fade_in_power = false;
            }
        }

        for (auto& mc : mclips) active_clips_.push_back(std::move(mc));
    }
}

void AudioMixerCore::register_pcm_asset(const std::string& asset_id, std::vector<float> interleaved_48k_stereo) {
    std::lock_guard<std::mutex> lk(mu_);
    pcm_cache_[asset_id] = std::make_shared<std::vector<float>>(std::move(interleaved_48k_stereo));
    voice_stems_cache_.erase(asset_id);
    for (auto it = stretched_cache_.begin(); it != stretched_cache_.end(); ) {
        if (it->first.rfind(asset_id + "|", 0) == 0) it = stretched_cache_.erase(it);
        else ++it;
    }
    activity_cache_.clear();
}

void AudioMixerCore::clear_assets() {
    std::lock_guard<std::mutex> lk(mu_);
    pcm_cache_.clear();
    voice_stems_cache_.clear();
    stretched_cache_.clear();
    activity_cache_.clear();
}

const std::vector<AudioMixerCore::ActivitySpan>& AudioMixerCore::get_track_activity_locked(const std::string& track_id) const {
    auto it = activity_cache_.find(track_id);
    if (it != activity_cache_.end()) return it->second;

    std::vector<ActivitySpan> spans;
    constexpr double kStep = 0.05; // 50ms windows matching Editroom Loudness.swift
    for (const auto& mc : active_clips_) {
        if (mc.clip.track_id != track_id || !mc.clip.asset_id.has_value()) continue;
        auto pit = pcm_cache_.find(*mc.clip.asset_id);
        if (pit == pcm_cache_.end() || !pit->second || pit->second->empty()) continue;
        const auto& pcm = *pit->second;
        const size_t total_frames = pcm.size() / 2;
        const double clip_gain = mc.track_gain_linear * db_to_linear(mc.clip.gain_db);
        if (clip_gain <= 0.0) continue;

        double open_start = -1.0;
        for (double t = mc.clip.start; t < mc.clip.end(); t += kStep) {
            const double s0 = mc.clip.source_time_at(t);
            const double s1 = mc.clip.source_time_at(std::min(mc.clip.end(), t + kStep));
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
    auto [ins, _] = activity_cache_.emplace(track_id, std::move(merged));
    return ins->second;
}

void AudioMixerCore::render_block(int64_t start_sample, float* out_interleaved, size_t frame_count, AudioMeterSnapshot* meter_out) const {
    std::fill(out_interleaved, out_interleaved + frame_count * kChannels, 0.0f);

    std::lock_guard<std::mutex> lk(mu_);
    const double block_t0 = static_cast<double>(start_sample) / kSampleRate;
    const double block_t1 = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;

    for (const auto& mc : active_clips_) {
        const double eff_start = (mc.fade_in_x_start >= 0.0) ? std::min(mc.clip.start, mc.fade_in_x_start) : mc.clip.start;
        const double eff_end   = (mc.fade_out_x_end >= 0.0)  ? std::max(mc.clip.end(), mc.fade_out_x_end) : mc.clip.end();
        if (eff_end <= block_t0 || eff_start >= block_t1) continue;

        auto pit = pcm_cache_.find(*mc.clip.asset_id);
        if (pit == pcm_cache_.end() || !pit->second || pit->second->empty()) continue;
        const auto& pcm = *pit->second;
        const size_t total_src_frames = pcm.size() / 2;
        if (total_src_frames < 2) continue;

        const bool vi_on = mc.clip.voice_isolation.has_value() && mc.clip.voice_isolation->on && mc.clip.voice_isolation->amount > 0.5;
        std::shared_ptr<VoiceIsolationStems> vi_stems;
        float vi_bg_gain = 1.0f;
        if (vi_on) {
            auto vit = voice_stems_cache_.find(*mc.clip.asset_id);
            if (vit == voice_stems_cache_.end()) {
                vi_stems = std::make_shared<VoiceIsolationStems>(build_voice_isolation_stems(pcm));
                voice_stems_cache_[*mc.clip.asset_id] = vi_stems;
            } else {
                vi_stems = vit->second;
            }
            vi_bg_gain = static_cast<float>(1.0 - std::clamp(mc.clip.voice_isolation->amount / 100.0, 0.0, 1.0));
        }

        // Pitch-preserving WSOLA cache for constant non-1x speeds when preserve_pitch is enabled.
        const double clip_speed = std::clamp(mc.clip.speed, 0.25, 4.0);
        const bool use_wsola = mc.clip.preserve_pitch && !mc.clip.ramp.has_value() && std::abs(clip_speed - 1.0) > 0.01;
        std::shared_ptr<std::vector<float>> wsola_pcm;
        if (use_wsola) {
            const int sp_key = static_cast<int>(std::lround(clip_speed * 1000.0));
            const int vi_key = vi_on ? static_cast<int>(std::lround(mc.clip.voice_isolation->amount)) : -1;
            const std::string skey = *mc.clip.asset_id + "|" + std::to_string(sp_key) + "|" + std::to_string(vi_key);
            auto sit = stretched_cache_.find(skey);
            if (sit == stretched_cache_.end()) {
                std::vector<float> src_for_stretch;
                if (vi_stems && vi_stems->voice.size() == pcm.size() && vi_stems->rest.size() == pcm.size()) {
                    src_for_stretch = mix_voice_isolation_stems(*vi_stems, mc.clip.voice_isolation->amount);
                }
                const auto& base_buf = src_for_stretch.empty() ? pcm : src_for_stretch;
                wsola_pcm = std::make_shared<std::vector<float>>(time_stretch_wsola(base_buf, clip_speed, static_cast<int>(kSampleRate)));
                stretched_cache_[skey] = wsola_pcm;
            } else {
                wsola_pcm = sit->second;
            }
        }

        const double base_gain = mc.track_gain_linear * db_to_linear(mc.clip.gain_db);
        if (base_gain <= 0.0) continue;

        const std::vector<ActivitySpan>* duck_spans = nullptr;
        if (!mc.duck_under_track_id.empty() && mc.duck_low_linear < 0.999) {
            const auto& sp = get_track_activity_locked(mc.duck_under_track_id);
            if (!sp.empty()) duck_spans = &sp;
        }

        const FadeCurve in_c = mc.clip.fade_in_curve.value_or(FadeCurve::Linear);
        const FadeCurve out_c = mc.clip.fade_out_curve.value_or(FadeCurve::Linear);

        for (size_t i = 0; i < frame_count; ++i) {
            const double t = static_cast<double>(start_sample + static_cast<int64_t>(i)) / kSampleRate;
            if (t < eff_start || t >= eff_end) continue;

            double g = base_gain;
            if (duck_spans) {
                constexpr double kAttack = 0.15;
                constexpr double kRelease = 0.50;
                double dg = 1.0;
                for (const auto& s : *duck_spans) {
                    if (t < s.start - kAttack || t > s.end + kRelease) continue;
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

            const double src_sec = mc.clip.source_time_at(t);
            float l = 0.0f, r = 0.0f;
            if (wsola_pcm && wsola_pcm->size() >= 4) {
                const size_t w_frames = wsola_pcm->size() / 2;
                const double w_pos = (src_sec / clip_speed) * kSampleRate;
                if (w_pos < 0.0 || w_pos >= static_cast<double>(w_frames - 1)) continue;
                const size_t w0 = static_cast<size_t>(w_pos);
                const float frac = static_cast<float>(w_pos - static_cast<double>(w0));
                const auto& wb = *wsola_pcm;
                l = wb[w0 * 2] * (1.0f - frac) + wb[(w0 + 1) * 2] * frac;
                r = wb[w0 * 2 + 1] * (1.0f - frac) + wb[(w0 + 1) * 2 + 1] * frac;
            } else {
                const double src_pos = src_sec * kSampleRate;
                if (src_pos < 0.0 || src_pos >= static_cast<double>(total_src_frames - 1)) continue;
                const size_t s0 = static_cast<size_t>(src_pos);
                const float frac = static_cast<float>(src_pos - static_cast<double>(s0));
                if (vi_stems && vi_stems->voice.size() == pcm.size() && vi_stems->rest.size() == pcm.size()) {
                    const float l0 = vi_stems->voice[s0 * 2] + vi_stems->rest[s0 * 2] * vi_bg_gain;
                    const float l1 = vi_stems->voice[(s0 + 1) * 2] + vi_stems->rest[(s0 + 1) * 2] * vi_bg_gain;
                    const float r0 = vi_stems->voice[s0 * 2 + 1] + vi_stems->rest[s0 * 2 + 1] * vi_bg_gain;
                    const float r1 = vi_stems->voice[(s0 + 1) * 2 + 1] + vi_stems->rest[(s0 + 1) * 2 + 1] * vi_bg_gain;
                    l = l0 * (1.0f - frac) + l1 * frac;
                    r = r0 * (1.0f - frac) + r1 * frac;
                } else {
                    l = pcm[s0 * 2] * (1.0f - frac) + pcm[(s0 + 1) * 2] * frac;
                    r = pcm[s0 * 2 + 1] * (1.0f - frac) + pcm[(s0 + 1) * 2 + 1] * frac;
                }
            }

            out_interleaved[i * 2]     += static_cast<float>(l * g);
            out_interleaved[i * 2 + 1] += static_cast<float>(r * g);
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

    if (meter_out) {
        meter_out->peak_l = peak_l;
        meter_out->peak_r = peak_r;
        meter_out->rms_l = frame_count > 0 ? static_cast<float>(std::sqrt(sq_l / frame_count)) : 0.0f;
        meter_out->rms_r = frame_count > 0 ? static_cast<float>(std::sqrt(sq_r / frame_count)) : 0.0f;
        meter_out->clipped = clipped;
        meter_out->timeline_sec = static_cast<double>(start_sample + static_cast<int64_t>(frame_count)) / kSampleRate;
    }
}

} // namespace openeditroom
