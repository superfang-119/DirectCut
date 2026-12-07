#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#include <miniaudio.h>

#include "openeditroom/audio_engine.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>

namespace openeditroom {

struct AudioEngine::Impl {
    ma_device device{};
    bool device_ready = false;
    AudioMixerCore* mixer = nullptr;

    std::atomic<bool> playing{false};
    std::atomic<int64_t> playhead_samples{0};

    std::atomic<bool> loop_enabled{false};
    std::atomic<int64_t> loop_start_samples{0};
    std::atomic<int64_t> loop_end_samples{0};

    // 80ms de-clicked scrub slice state (96-sample fade-in, 160-sample fade-out).
    std::atomic<int64_t> scrub_origin{0};
    std::atomic<int32_t> scrub_pos{0};
    std::atomic<int32_t> scrub_total{0};

    std::atomic<float> peak_l{0.0f};
    std::atomic<float> peak_r{0.0f};
    std::atomic<float> rms_l{0.0f};
    std::atomic<float> rms_r{0.0f};
    std::atomic<bool> clipped{false};

    // Peak hold ballistics state (updated lock-free from audio thread; only touched inside meter_snapshot()).
    mutable std::mutex meter_mu;
    mutable float hold_db_l = -96.0f;
    mutable float hold_db_r = -96.0f;
    mutable double hold_rem_l = 0.0;
    mutable double hold_rem_r = 0.0;
    mutable std::chrono::steady_clock::time_point last_meter_tp{};
    mutable bool has_meter_tp = false;

    static void data_callback(ma_device* dev, void* output, const void*, ma_uint32 frame_count) {
        auto* self = static_cast<Impl*>(dev->pUserData);
        auto* out = static_cast<float*>(output);
        if (!self || !self->mixer) {
            std::memset(out, 0, frame_count * AudioMixerCore::kChannels * sizeof(float));
            return;
        }

        if (self->playing.load(std::memory_order_acquire)) {
            int64_t pos = self->playhead_samples.load(std::memory_order_relaxed);
            AudioMeterSnapshot snap{};
            self->mixer->render_block_realtime(pos, out, frame_count, &snap);
            pos += frame_count;

            if (self->loop_enabled.load(std::memory_order_relaxed)) {
                const int64_t ls = self->loop_start_samples.load(std::memory_order_relaxed);
                const int64_t le = self->loop_end_samples.load(std::memory_order_relaxed);
                if (le > ls && pos >= le) pos = ls;
            }

            self->playhead_samples.store(pos, std::memory_order_release);
            self->peak_l.store(snap.peak_l, std::memory_order_relaxed);
            self->peak_r.store(snap.peak_r, std::memory_order_relaxed);
            self->rms_l.store(snap.rms_l, std::memory_order_relaxed);
            self->rms_r.store(snap.rms_r, std::memory_order_relaxed);
            self->clipped.store(snap.clipped, std::memory_order_relaxed);
            return;
        }

        // Scrub slice playback when paused (80ms window with smooth edge fades).
        const int32_t stotal = self->scrub_total.load(std::memory_order_acquire);
        const int32_t spos = self->scrub_pos.load(std::memory_order_relaxed);
        if (stotal > 0 && spos < stotal) {
            const int32_t take = std::min<int32_t>(static_cast<int32_t>(frame_count), stotal - spos);
            const int64_t origin = self->scrub_origin.load(std::memory_order_relaxed);
            self->mixer->render_block_realtime(origin + spos, out, static_cast<size_t>(take), nullptr);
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
            return;
        }

        // Paused: silent output + reset meters immediately (matching Editroom MeterState).
        std::memset(out, 0, frame_count * AudioMixerCore::kChannels * sizeof(float));
        self->peak_l.store(0.0f, std::memory_order_relaxed);
        self->peak_r.store(0.0f, std::memory_order_relaxed);
        self->rms_l.store(0.0f, std::memory_order_relaxed);
        self->rms_r.store(0.0f, std::memory_order_relaxed);
        self->clipped.store(false, std::memory_order_relaxed);
    }
};

AudioEngine::AudioEngine() : impl_(std::make_unique<Impl>()) {
    impl_->mixer = &mixer_;
}

AudioEngine::~AudioEngine() {
    shutdown();
}

bool AudioEngine::initialize() {
    if (impl_->device_ready) return true;
    ma_device_config cfg = ma_device_config_init(ma_device_type_playback);
    cfg.playback.format = ma_format_f32;
    cfg.playback.channels = AudioMixerCore::kChannels;
    cfg.sampleRate = AudioMixerCore::kSampleRate;
    cfg.periodSizeInMilliseconds = 10; // 10ms low-latency WASAPI/CoreAudio period
    cfg.dataCallback = &Impl::data_callback;
    cfg.pUserData = impl_.get();

    if (ma_device_init(nullptr, &cfg, &impl_->device) != MA_SUCCESS) {
        return false;
    }
    if (ma_device_start(&impl_->device) != MA_SUCCESS) {
        ma_device_uninit(&impl_->device);
        return false;
    }
    impl_->device_ready = true;
    return true;
}

void AudioEngine::shutdown() {
    if (impl_->device_ready) {
        ma_device_uninit(&impl_->device);
        impl_->device_ready = false;
    }
}

bool AudioEngine::is_initialized() const { return impl_->device_ready; }

void AudioEngine::play() {
    impl_->scrub_total.store(0, std::memory_order_relaxed);
    impl_->playing.store(true, std::memory_order_release);
}

void AudioEngine::pause() {
    impl_->playing.store(false, std::memory_order_release);
}

void AudioEngine::seek(double time_sec) {
    const int64_t samples = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * AudioMixerCore::kSampleRate));
    impl_->playhead_samples.store(samples, std::memory_order_release);
}

void AudioEngine::set_loop(bool enabled, double start_sec, double end_sec) {
    impl_->loop_start_samples.store(static_cast<int64_t>(std::llround(std::max(0.0, start_sec) * AudioMixerCore::kSampleRate)), std::memory_order_relaxed);
    impl_->loop_end_samples.store(static_cast<int64_t>(std::llround(std::max(0.0, end_sec) * AudioMixerCore::kSampleRate)), std::memory_order_relaxed);
    impl_->loop_enabled.store(enabled, std::memory_order_release);
}

void AudioEngine::scrub_slice(double time_sec) {
    if (impl_->playing.load(std::memory_order_acquire)) return;
    const int64_t origin = static_cast<int64_t>(std::llround(std::max(0.0, time_sec) * AudioMixerCore::kSampleRate));
    impl_->scrub_origin.store(origin, std::memory_order_relaxed);
    impl_->scrub_pos.store(0, std::memory_order_relaxed);
    impl_->scrub_total.store(static_cast<int32_t>(AudioMixerCore::kSampleRate * 0.08), std::memory_order_release); // 80ms
}

double AudioEngine::timeline_time() const {
    return static_cast<double>(impl_->playhead_samples.load(std::memory_order_acquire)) / AudioMixerCore::kSampleRate;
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
    const bool ready = impl_->device_ready;
    const bool playing_now = is_playing();
    s.timeline_sec = timeline_time();
    s.playing = playing_now;

    // Never emit synthetic/fake meter values when no audio output device is initialized or playback is idle.
    if (ready && playing_now) {
        s.peak_l = impl_->peak_l.load(std::memory_order_relaxed);
        s.peak_r = impl_->peak_r.load(std::memory_order_relaxed);
        s.rms_l = impl_->rms_l.load(std::memory_order_relaxed);
        s.rms_r = impl_->rms_r.load(std::memory_order_relaxed);
        s.clipped = impl_->clipped.load(std::memory_order_relaxed);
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
