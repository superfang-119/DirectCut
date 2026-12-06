#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "openeditroom/audio_mastering.hpp"
#include "openeditroom/types.hpp"

namespace openeditroom {

struct AudioMeterSnapshot {
    float peak_l = 0.0f;
    float peak_r = 0.0f;
    float rms_l = 0.0f;
    float rms_r = 0.0f;
    bool clipped = false;
    double timeline_sec = 0.0;
    bool playing = false;
};

/// Pure deterministic 48kHz stereo float32 multi-track audio mixer shared by:
/// 1) miniaudio WASAPI realtime playback callback,
/// 2) MediaExporter offline MP4/WAV export,
/// 3) openeditroom-cli --selftest DSP verification.
class AudioMixerCore {
public:
    static constexpr uint32_t kSampleRate = 48000;
    static constexpr uint32_t kChannels = 2;

    void set_project(const Project& project);
    void register_pcm_asset(const std::string& asset_id, std::vector<float> interleaved_48k_stereo);
    void clear_assets();

    /// Renders `frame_count` stereo frames starting at `start_sample` into `out_interleaved`.
    void render_block(int64_t start_sample, float* out_interleaved, size_t frame_count, AudioMeterSnapshot* meter_out = nullptr) const;

    /// Computes equal-power or dip-to-black crossfade gain for a clip at timeline time `t`.
    static double equal_power_gain(double k) {
        k = std::clamp(k, 0.0, 1.0);
        return std::sin(k * (kPi * 0.5));
    }

private:
    struct MixClip {
        Clip clip;
        double track_gain_linear = 1.0;
        std::string duck_under_track_id;
        double duck_low_linear = 1.0;
        double fade_in_x_start = -1.0;
        double fade_in_x_end = -1.0;
        bool fade_in_power = true;
        double fade_out_x_start = -1.0;
        double fade_out_x_end = -1.0;
        bool fade_out_power = true;
    };

    struct ActivitySpan {
        double start = 0.0;
        double end = 0.0;
    };

    const std::vector<ActivitySpan>& get_track_activity_locked(const std::string& track_id) const;

    mutable std::mutex mu_;
    std::vector<MixClip> active_clips_;
    std::unordered_map<std::string, std::shared_ptr<std::vector<float>>> pcm_cache_;
    mutable std::unordered_map<std::string, std::shared_ptr<VoiceIsolationStems>> voice_stems_cache_;
    mutable std::unordered_map<std::string, std::shared_ptr<std::vector<float>>> stretched_cache_;
    mutable std::unordered_map<std::string, std::vector<ActivitySpan>> activity_cache_;
};

/// Realtime WASAPI / CoreAudio / PipeWire audio master clock engine powered by miniaudio.
class AudioEngine {
public:
    AudioEngine();
    ~AudioEngine();

    AudioEngine(const AudioEngine&) = delete;
    AudioEngine& operator=(const AudioEngine&) = delete;

    bool initialize();
    void shutdown();
    bool is_initialized() const;

    AudioMixerCore& mixer() { return mixer_; }

    void play();
    void pause();
    void seek(double time_sec);
    void set_loop(bool enabled, double start_sec, double end_sec);

    /// Plays an 80ms de-clicked scrub slice around `time_sec` (~10ms latency).
    void scrub_slice(double time_sec);

    double timeline_time() const;
    bool is_playing() const;
    AudioMeterSnapshot meter_snapshot() const;

private:
    struct Impl;
    AudioMixerCore mixer_;
    std::unique_ptr<Impl> impl_;
};

} // namespace openeditroom
