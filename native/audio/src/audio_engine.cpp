#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#include <miniaudio.h>

#include "openeditroom/audio_engine.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstring>

namespace openeditroom {

struct AudioEngine::Impl {
    ma_device device{};
    std::atomic<bool> device_ready{false};
    std::atomic<bool> restarting{false};
    AudioMixerCore* mixer = nullptr;
    mutable std::mutex device_mu;

    std::atomic<bool> playing{false};
    std::atomic<int64_t> playhead_samples{0};

    std::atomic<bool> loop_enabled{false};
    std::atomic<int64_t> loop_start_samples{0};
    std::atomic<int64_t> loop_end_samples{0};

    // 80ms de-clicked scrub slice state (96-sample fade-in, 160-sample fade-out).
    std::atomic<int64_t> scrub_origin{0};
    std::atomic<int32_t> scrub_pos{0};
    std::atomic<int32_t> scrub_total{0};
    std::atomic<int64_t> scrub_meter_until_ms{0};

    // Ultra-quiet (-110 dBFS, ~2.5e-6f) anti-sleep keep-alive pulse for Bluetooth/USB DACs.
    std::atomic<bool> keep_alive_enabled{true};
    std::atomic<uint64_t> keep_alive_phase{0};

    // Hot-plug / reroute restart flag set by miniaudio notification callback.
    std::atomic<bool> device_needs_restart{false};

    // Hardware output latency compensation (seconds).
    std::atomic<double> measured_latency_sec{0.0};
    std::atomic<double> latency_override_sec{-1.0};

    // Lock-free master & per-track meter atomics (zero heap allocation in audio callback).
    std::atomic<float> peak_l{0.0f};
    std::atomic<float> peak_r{0.0f};
    std::atomic<float> rms_l{0.0f};
    std::atomic<float> rms_r{0.0f};
    std::atomic<bool> clipped{false};
    std::atomic<uint8_t> track_count{0};
    std::array<std::atomic<float>, RealtimeMeterBlock::kMaxTracks> track_peak_l{};
    std::array<std::atomic<float>, RealtimeMeterBlock::kMaxTracks> track_peak_r{};
    std::array<std::atomic<bool>, RealtimeMeterBlock::kMaxTracks> track_clipped{};

    // Background rolling lookahead audio pre-renderer (auto-woken on play() & seek(), clean join() on shutdown).
    std::mutex prebuf_mu;
    std::condition_variable prebuf_cv;
    std::thread prebuf_worker;
    std::atomic<bool> prebuf_stop{false};
    std::atomic<bool> prebuf_wake{false};
    std::atomic<int64_t> prebuf_seek_sample{-1};

    void ensure_prebuf_worker() {
        std::lock_guard<std::mutex> lk(prebuf_mu);
        if (prebuf_worker.joinable() || prebuf_stop.load(std::memory_order_acquire)) return;
        prebuf_worker = std::thread([this]() { prebuf_loop(); });
    }

    void wake_prebuf(int64_t seek_sample = -1) {
        if (seek_sample >= 0) {
            prebuf_seek_sample.store(seek_sample, std::memory_order_release);
        }
        ensure_prebuf_worker();
        prebuf_wake.store(true, std::memory_order_release);
        prebuf_cv.notify_one();
    }

    void stop_prebuf_worker() {
        prebuf_stop.store(true, std::memory_order_release);
        prebuf_cv.notify_all();
        std::thread to_join;
        {
            std::lock_guard<std::mutex> lk(prebuf_mu);
            to_join = std::move(prebuf_worker);
        }
        if (to_join.joinable()) {
            to_join.join();
        }
    }

    void prebuf_loop() {
        for (;;) {
            {
                std::unique_lock<std::mutex> lk(prebuf_mu);
                if (playing.load(std::memory_order_acquire)) {
                    prebuf_cv.wait_for(lk, std::chrono::milliseconds(60), [this]() {
                        return prebuf_stop.load(std::memory_order_acquire) ||
                               prebuf_wake.load(std::memory_order_acquire);
                    });
                } else {
                    prebuf_cv.wait(lk, [this]() {
                        return prebuf_stop.load(std::memory_order_acquire) ||
                               prebuf_wake.load(std::memory_order_acquire) ||
                               playing.load(std::memory_order_acquire);
                    });
                }
                if (prebuf_stop.load(std::memory_order_acquire)) break;
                prebuf_wake.store(false, std::memory_order_release);
            }

            if (!mixer || prebuf_stop.load(std::memory_order_acquire)) break;

            const int64_t req_seek = prebuf_seek_sample.exchange(-1, std::memory_order_acq_rel);
            if (req_seek >= 0) {
                const double t_sec = static_cast<double>(req_seek) / AudioMixerCore::kSampleRate;
                mixer->prebuffer_window(t_sec, 0.5);
                continue;
            }

            if (playing.load(std::memory_order_acquire)) {
                const double cur_sec = static_cast<double>(playhead_samples.load(std::memory_order_acquire)) / AudioMixerCore::kSampleRate;
                const double end_sec = mixer->prebuffered_end_sec();
                if (end_sec < cur_sec + 0.35) {
                    const double next_start = (end_sec > cur_sec + 0.02 && end_sec < cur_sec + 0.6) ? end_sec : cur_sec;
                    mixer->prebuffer_window(std::max(0.0, next_start), 0.5);
                }
            }
        }
    }

    // Peak hold ballistics state (only touched inside meter_snapshot()).
    mutable std::mutex meter_mu;
    mutable float hold_db_l = -96.0f;
    mutable float hold_db_r = -96.0f;
    mutable double hold_rem_l = 0.0;
    mutable double hold_rem_r = 0.0;
    mutable std::chrono::steady_clock::time_point last_meter_tp{};
    mutable bool has_meter_tp = false;

    static int64_t steady_now_ms() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()
        ).count();
    }

    void store_rt_meters(const RealtimeMeterBlock& blk) {
        peak_l.store(blk.peak_l, std::memory_order_relaxed);
        peak_r.store(blk.peak_r, std::memory_order_relaxed);
        rms_l.store(blk.rms_l, std::memory_order_relaxed);
        rms_r.store(blk.rms_r, std::memory_order_relaxed);
        clipped.store(blk.clipped, std::memory_order_relaxed);
        const uint8_t tc = static_cast<uint8_t>(std::min<size_t>(blk.track_count, RealtimeMeterBlock::kMaxTracks));
        track_count.store(tc, std::memory_order_relaxed);
        for (uint8_t s = 0; s < tc; ++s) {
            track_peak_l[s].store(blk.track_peak_l[s], std::memory_order_relaxed);
            track_peak_r[s].store(blk.track_peak_r[s], std::memory_order_relaxed);
            track_clipped[s].store(blk.track_clipped[s], std::memory_order_relaxed);
        }
    }

    void clear_rt_meters() {
        peak_l.store(0.0f, std::memory_order_relaxed);
        peak_r.store(0.0f, std::memory_order_relaxed);
        rms_l.store(0.0f, std::memory_order_relaxed);
        rms_r.store(0.0f, std::memory_order_relaxed);
        clipped.store(false, std::memory_order_relaxed);
        const uint8_t tc = track_count.load(std::memory_order_relaxed);
        for (uint8_t s = 0; s < tc; ++s) {
            track_peak_l[s].store(0.0f, std::memory_order_relaxed);
            track_peak_r[s].store(0.0f, std::memory_order_relaxed);
            track_clipped[s].store(false, std::memory_order_relaxed);
        }
    }

    static void notification_callback(const ma_device_notification* pNotification) {
        if (!pNotification || !pNotification->pDevice) return;
        auto* self = static_cast<Impl*>(pNotification->pDevice->pUserData);
        if (!self) return;
        if (pNotification->type == ma_device_notification_type_rerouted ||
            pNotification->type == ma_device_notification_type_interruption_ended ||
            pNotification->type == ma_device_notification_type_stopped) {
            self->device_needs_restart.store(true, std::memory_order_release);
        }
    }

    static void data_callback(ma_device* dev, void* output, const void*, ma_uint32 frame_count) {
        auto* self = static_cast<Impl*>(dev->pUserData);
        auto* out = static_cast<float*>(output);
        if (!self || !self->mixer) {
            std::memset(out, 0, frame_count * AudioMixerCore::kChannels * sizeof(float));
            return;
        }

        if (self->playing.load(std::memory_order_acquire)) {
            int64_t pos = self->playhead_samples.load(std::memory_order_relaxed);
            RealtimeMeterBlock blk{};
            self->mixer->render_block_realtime_fast(pos, out, frame_count, &blk);
            pos += frame_count;

            if (self->loop_enabled.load(std::memory_order_relaxed)) {
                const int64_t ls = self->loop_start_samples.load(std::memory_order_relaxed);
                const int64_t le = self->loop_end_samples.load(std::memory_order_relaxed);
                if (le > ls && pos >= le) pos = ls;
            }

            self->playhead_samples.store(pos, std::memory_order_release);
            self->store_rt_meters(blk);
            return;
        }

        // Scrub slice playback when paused (80ms window with smooth edge fades + live master & per-track meters).
        const int32_t stotal = self->scrub_total.load(std::memory_order_acquire);
        const int32_t spos = self->scrub_pos.load(std::memory_order_relaxed);
        if (stotal > 0 && spos < stotal) {
            const int32_t take = std::min<int32_t>(static_cast<int32_t>(frame_count), stotal - spos);
            const int64_t origin = self->scrub_origin.load(std::memory_order_relaxed);
            RealtimeMeterBlock blk{};
            self->mixer->render_block_realtime_fast(origin + spos, out, static_cast<size_t>(take), &blk);
            for (int32_t i = 0; i < take; ++i) {
                const int32_t idx = spos + i;
                float env = 1.0f;
                if (idx < 96) env = static_cast<float>(idx) / 96.0f;
                else if (idx > stotal - 160) env = static_cast<float>(stotal - idx) / 160.0f;
                out[i * 2] *= env;
                out[i * 2 + 1] *= env;
            }
            if (take < static_cast<int32_t>(frame_count)) {
                std::memset(out + take * 2, 0, (frame_count - static_cast<ma_uint32>(take)) * 2 * sizeof(float));
            }
            self->scrub_pos.store(spos + take, std::memory_order_release);
            self->store_rt_meters(blk);
            self->scrub_meter_until_ms.store(steady_now_ms() + 140, std::memory_order_release);
            return;
        }

        // Paused: silent output + optional ultra-quiet (-110 dBFS, ~2.5e-6) anti-sleep keep-alive pulse
        // that stays strictly below the -96 dB meter noise floor while preventing Bluetooth/USB DAC wake clicks.
        std::memset(out, 0, frame_count * AudioMixerCore::kChannels * sizeof(float));
        if (self->keep_alive_enabled.load(std::memory_order_relaxed) && frame_count > 0) {
            const uint64_t ph = self->keep_alive_phase.fetch_add(1, std::memory_order_relaxed);
            const float pulse = (ph & 1ULL) ? 2.5e-6f : -2.5e-6f;
            out[0] = pulse;
            out[1] = pulse;
        }
        if (steady_now_ms() > self->scrub_meter_until_ms.load(std::memory_order_acquire)) {
            self->clear_rt_meters();
        }
    }
};

AudioEngine::AudioEngine() : impl_(std::make_unique<Impl>()) {
    impl_->mixer = &mixer_;
}

AudioEngine::~AudioEngine() {
    shutdown();
}

bool AudioEngine::initialize() {
    impl_->prebuf_stop.store(false, std::memory_order_release);
    std::lock_guard<std::mutex> lk(impl_->device_mu);
    if (impl_->device_ready.load(std::memory_order_acquire)) return true;
    ma_device_config cfg = ma_device_config_init(ma_device_type_playback);
    cfg.playback.format = ma_format_f32;
    cfg.playback.channels = AudioMixerCore::kChannels;
    cfg.sampleRate = AudioMixerCore::kSampleRate;
    cfg.periodSizeInMilliseconds = 10; // 10ms low-latency WASAPI/CoreAudio period
    cfg.dataCallback = &Impl::data_callback;
    cfg.notificationCallback = &Impl::notification_callback;
    cfg.pUserData = impl_.get();

    if (ma_device_init(nullptr, &cfg, &impl_->device) != MA_SUCCESS) {
        return false;
    }
    if (ma_device_start(&impl_->device) != MA_SUCCESS) {
        ma_device_uninit(&impl_->device);
        return false;
    }
    // Estimate real output buffer latency from device internal period size & period count.
    const double period_frames = static_cast<double>(impl_->device.playback.internalPeriodSizeInFrames);
    const double periods = static_cast<double>(std::max<ma_uint32>(1u, impl_->device.playback.internalPeriods));
    const double sr = static_cast<double>(std::max<ma_uint32>(8000u, impl_->device.sampleRate));
    const double lat_sec = std::clamp((period_frames * periods) / sr, 0.005, 0.25);
    impl_->measured_latency_sec.store(lat_sec, std::memory_order_release);
    impl_->device_needs_restart.store(false, std::memory_order_release);
    impl_->device_ready.store(true, std::memory_order_release);
    return true;
}

void AudioEngine::shutdown() {
    impl_->playing.store(false, std::memory_order_release);
    impl_->stop_prebuf_worker();
    std::lock_guard<std::mutex> lk(impl_->device_mu);
    mixer_.set_realtime_playback_active(false);
    if (impl_->device_ready.load(std::memory_order_acquire)) {
        ma_device_uninit(&impl_->device);
        impl_->device_ready.store(false, std::memory_order_release);
    }
}

bool AudioEngine::is_initialized() const { return impl_->device_ready.load(std::memory_order_acquire); }

void AudioEngine::play() {
    ensure_device_healthy();
    impl_->scrub_total.store(0, std::memory_order_relaxed);
    mixer_.set_realtime_playback_active(true);
    impl_->playing.store(true, std::memory_order_release);
    impl_->wake_prebuf(impl_->playhead_samples.load(std::memory_order_acquire));
}

void AudioEngine::pause() {
    impl_->playing.store(false, std::memory_order_release);
    mixer_.set_realtime_playback_active(false);
}

void AudioEngine::seek(double time_sec) {
    const int64_t samples = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * AudioMixerCore::kSampleRate));
    impl_->playhead_samples.store(samples, std::memory_order_release);
    impl_->wake_prebuf(samples);
}

void AudioEngine::set_loop(bool enabled, double start_sec, double end_sec) {
    impl_->loop_start_samples.store(static_cast<int64_t>(std::llround(std::max(0.0, start_sec) * AudioMixerCore::kSampleRate)), std::memory_order_relaxed);
    impl_->loop_end_samples.store(static_cast<int64_t>(std::llround(std::max(0.0, end_sec) * AudioMixerCore::kSampleRate)), std::memory_order_relaxed);
    impl_->loop_enabled.store(enabled, std::memory_order_release);
}

void AudioEngine::scrub_slice(double time_sec) {
    if (impl_->playing.load(std::memory_order_acquire)) return;
    ensure_device_healthy();
    const int64_t origin = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * AudioMixerCore::kSampleRate));
    impl_->scrub_origin.store(origin, std::memory_order_relaxed);
    impl_->scrub_pos.store(0, std::memory_order_relaxed);
    impl_->scrub_total.store(static_cast<int32_t>(AudioMixerCore::kSampleRate * 0.08), std::memory_order_release); // 80ms
}

void AudioEngine::set_keep_alive(bool enabled) {
    impl_->keep_alive_enabled.store(enabled, std::memory_order_release);
}

bool AudioEngine::keep_alive_enabled() const {
    return impl_->keep_alive_enabled.load(std::memory_order_acquire);
}

double AudioEngine::output_latency_sec() const {
    const double ov = impl_->latency_override_sec.load(std::memory_order_acquire);
    if (ov >= 0.0) return ov;
    return impl_->measured_latency_sec.load(std::memory_order_acquire);
}

void AudioEngine::set_output_latency_override(double latency_sec) {
    impl_->latency_override_sec.store(latency_sec, std::memory_order_release);
}

bool AudioEngine::ensure_device_healthy() {
    if (!impl_->device_needs_restart.load(std::memory_order_acquire)) {
        return impl_->device_ready.load(std::memory_order_acquire);
    }
    if (impl_->restarting.exchange(true, std::memory_order_acq_rel)) {
        return impl_->device_ready.load(std::memory_order_acquire);
    }
    struct RestartGuard {
        std::atomic<bool>& flag;
        ~RestartGuard() { flag.store(false, std::memory_order_release); }
    } rg{impl_->restarting};

    const bool was_playing = impl_->playing.load(std::memory_order_acquire);
    shutdown();
    const bool ok = initialize();
    if (ok && was_playing) {
        mixer_.set_realtime_playback_active(true);
        impl_->playing.store(true, std::memory_order_release);
    }
    return ok;
}

double AudioEngine::timeline_time() const {
    const double raw_sec = static_cast<double>(impl_->playhead_samples.load(std::memory_order_acquire)) / AudioMixerCore::kSampleRate;
    if (impl_->playing.load(std::memory_order_acquire)) {
        return std::max(0.0, raw_sec - output_latency_sec());
    }
    return raw_sec;
}

bool AudioEngine::is_playing() const {
    return impl_->playing.load(std::memory_order_acquire);
}

float AudioEngine::linear_to_dbfs(float peak) {
    if (peak <= 1e-5f) return -96.0f;
    return std::max(-96.0f, 20.0f * std::log10(peak));
}

void AudioEngine::advance_peak_hold_db(float cur_db, float& hold_db, double& hold_remaining_sec, double dt_sec) {
    constexpr double kHoldWindowSec = 1.2;
    constexpr double kDecayDbPerSec = 18.0;
    const double dt = std::clamp(dt_sec, 0.0, 2.0);
    if (cur_db >= hold_db && cur_db > -95.9f) {
        hold_db = cur_db;
        hold_remaining_sec = kHoldWindowSec;
        return;
    }
    if (hold_remaining_sec > 0.0) {
        const double consume = std::min(dt, hold_remaining_sec);
        hold_remaining_sec -= consume;
        const double extra = dt - consume;
        if (extra > 0.0) {
            hold_db = std::max(cur_db, hold_db - static_cast<float>(kDecayDbPerSec * extra));
        }
    } else {
        hold_db = std::max(cur_db, hold_db - static_cast<float>(kDecayDbPerSec * dt));
    }
    if (hold_db < -96.0f) hold_db = -96.0f;
}

AudioMeterSnapshot AudioEngine::meter_snapshot() const {
    AudioMeterSnapshot s;
    const bool ready = impl_->device_ready.load(std::memory_order_acquire);
    const bool playing_now = is_playing();
    const bool scrub_active = Impl::steady_now_ms() <= impl_->scrub_meter_until_ms.load(std::memory_order_acquire);
    s.timeline_sec = timeline_time();
    s.playing = playing_now;

    // Emit live master & per-track meters during playback OR active audio scrub; never emit synthetic values when idle.
    if (ready && (playing_now || scrub_active)) {
        s.peak_l = impl_->peak_l.load(std::memory_order_relaxed);
        s.peak_r = impl_->peak_r.load(std::memory_order_relaxed);
        s.rms_l = impl_->rms_l.load(std::memory_order_relaxed);
        s.rms_r = impl_->rms_r.load(std::memory_order_relaxed);
        s.clipped = impl_->clipped.load(std::memory_order_relaxed);

        const auto tids = mixer_.realtime_meter_track_ids();
        const uint8_t tc = std::min<uint8_t>(
            impl_->track_count.load(std::memory_order_relaxed),
            static_cast<uint8_t>(std::min<size_t>(tids.size(), RealtimeMeterBlock::kMaxTracks))
        );
        for (uint8_t idx = 0; idx < tc; ++idx) {
            TrackMeterLevel tl;
            tl.peak_l = impl_->track_peak_l[idx].load(std::memory_order_relaxed);
            tl.peak_r = impl_->track_peak_r[idx].load(std::memory_order_relaxed);
            tl.peak_db = linear_to_dbfs(std::max(tl.peak_l, tl.peak_r));
            tl.clipped = impl_->track_clipped[idx].load(std::memory_order_relaxed);
            s.tracks[tids[idx]] = tl;
        }
    } else {
        s.peak_l = 0.0f;
        s.peak_r = 0.0f;
        s.rms_l = 0.0f;
        s.rms_r = 0.0f;
        s.clipped = false;
    }

    s.db_l = linear_to_dbfs(s.peak_l);
    s.db_r = linear_to_dbfs(s.peak_r);

    const auto now = std::chrono::steady_clock::now();
    std::lock_guard<std::mutex> mlk(impl_->meter_mu);
    const double dt = impl_->has_meter_tp
        ? std::chrono::duration<double>(now - impl_->last_meter_tp).count()
        : 0.0;
    impl_->last_meter_tp = now;
    impl_->has_meter_tp = true;

    if (!ready) {
        impl_->hold_db_l = -96.0f;
        impl_->hold_db_r = -96.0f;
        impl_->hold_rem_l = 0.0;
        impl_->hold_rem_r = 0.0;
    } else {
        advance_peak_hold_db(s.db_l, impl_->hold_db_l, impl_->hold_rem_l, dt);
        advance_peak_hold_db(s.db_r, impl_->hold_db_r, impl_->hold_rem_r, dt);
    }
    s.peak_hold_db_l = impl_->hold_db_l;
    s.peak_hold_db_r = impl_->hold_db_r;
    return s;
}

} // namespace openeditroom
