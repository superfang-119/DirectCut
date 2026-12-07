#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include "openeditroom/audio_mastering.hpp"
#include "openeditroom/types.hpp"

namespace openeditroom {

struct TrackMeterLevel {
    float peak_l = 0.0f;
    float peak_r = 0.0f;
    float peak_db = -96.0f;
    bool clipped = false;
};

struct AudioMeterSnapshot {
    float peak_l = 0.0f;
    float peak_r = 0.0f;
    float rms_l = 0.0f;
    float rms_r = 0.0f;
    float db_l = -96.0f;
    float db_r = -96.0f;
    float peak_hold_db_l = -96.0f;
    float peak_hold_db_r = -96.0f;
    bool clipped = false;
    double timeline_sec = 0.0;
    bool playing = false;
    /// Per-track live peak levels indexed by track.id (populated during both playback and scrubbing).
    std::unordered_map<std::string, TrackMeterLevel> tracks;
};

/// Zero-allocation fixed-slot real-time meter block written directly on the WASAPI/CoreAudio callback thread.
struct RealtimeMeterBlock {
    static constexpr size_t kMaxTracks = 32;
    float peak_l = 0.0f;
    float peak_r = 0.0f;
    float rms_l = 0.0f;
    float rms_r = 0.0f;
    bool clipped = false;
    size_t track_count = 0;
    float track_peak_l[kMaxTracks]{};
    float track_peak_r[kMaxTracks]{};
    bool track_clipped[kMaxTracks]{};
};

/// Pure deterministic 48kHz stereo float32 multi-track audio mixer shared by:
/// 1) miniaudio WASAPI realtime playback callback (lock-free RCU snapshot, zero blocking DSP),
/// 2) MediaExporter offline MP4/WAV export (deterministic exact DSP),
/// 3) openeditroom-cli --selftest DSP verification.
class AudioMixerCore {
public:
    static constexpr uint32_t kSampleRate = 48000;
    static constexpr uint32_t kChannels = 2;
    static constexpr size_t kDefaultCacheBudgetBytes = 512ULL * 1024ULL * 1024ULL;

    AudioMixerCore();
    ~AudioMixerCore();

    AudioMixerCore(const AudioMixerCore&) = delete;
    AudioMixerCore& operator=(const AudioMixerCore&) = delete;

    void set_project(const Project& project);
    void register_pcm_asset(const std::string& asset_id, std::vector<float> interleaved_48k_stereo);
    void clear_assets();

    /// Configures byte budget for PCM / voice-isolation stems / WSOLA stretched LRU caches.
    void set_cache_budget_bytes(size_t budget_bytes);
    size_t cache_bytes() const;

    /// Offline deterministic render (synchronously ensures WSOLA / Voice Isolation / Ducking).
    void render_block(int64_t start_sample, float* out_interleaved, size_t frame_count, AudioMeterSnapshot* meter_out = nullptr) const;

    /// Realtime audio-thread safe render: uses immutable RCU snapshot + try_lock fallback (never blocks,
    /// never runs STFT/WSOLA/activity scans on the audio thread; uncached DSP passes through raw PCM until ready).
    void render_block_realtime(int64_t start_sample, float* out_interleaved, size_t frame_count, AudioMeterSnapshot* meter_out = nullptr) const;

    /// Zero-allocation realtime render variant writing master + per-track peaks into stack `RealtimeMeterBlock`.
    void render_block_realtime_fast(int64_t start_sample, float* out_interleaved, size_t frame_count, RealtimeMeterBlock* rt_meter) const;

    /// Returns ordered track IDs corresponding to `RealtimeMeterBlock::track_peak_*[0..N-1]` slots.
    std::vector<std::string> realtime_meter_track_ids() const;

    /// Computes equal-power or dip-to-black crossfade gain for a clip at timeline time `t`.
    static double equal_power_gain(double k) {
        k = std::clamp(k, 0.0, 1.0);
        return std::sin(k * (kPi * 0.5));
    }

    /// Yields background DSP threads while realtime playback is active.
    void set_realtime_playback_active(bool active);

    /// Pre-renders upcoming timeline audio blocks into a dual-slot lock-free lookahead ring + per-track spare slots.
    size_t prebuffer_window(double start_sec, double duration_sec = 0.5);

    /// Returns total prepared lookahead PCM frames currently cached across dual prebuffer slots.
    size_t prebuffered_frames() const;

    /// Returns furthest timeline end time (sec) covered by the dual prebuffer ring (or -1.0 if empty).
    double prebuffered_end_sec() const;

    /// Returns number of realtime callbacks satisfied directly from the prebuffer ring (zero-DSP hits).
    uint64_t prebuffer_hit_count() const { return rt_prebuffer_hits_.load(std::memory_order_relaxed); }

    /// Returns number of realtime callbacks served by summing independent per-track spare slots across slot boundaries.
    uint64_t spare_slot_hit_count() const { return rt_spare_slot_hits_.load(std::memory_order_relaxed); }

    /// Returns number of per-track spare pre-rendered audio slots currently populated for cut-point handoff.
    size_t spare_track_slot_count() const;

private:
    struct MixClip {
        Clip clip;
        double asset_duration = 0.0;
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

    struct ResolvedRealtimeClip {
        MixClip mc;
        std::shared_ptr<const std::vector<float>> pcm;
        std::shared_ptr<const VoiceIsolationStems> vi_stems;
        std::shared_ptr<const std::vector<float>> wsola_pcm;
        std::shared_ptr<const std::vector<ActivitySpan>> duck_spans;
        double base_gain = 1.0;
        double clip_speed = 1.0;
        float vi_bg_gain = 1.0f;
        bool vi_on = false;
        int track_meter_slot = -1;
    };

    struct RealtimeSnapshot {
        std::vector<std::string> track_ids;
        std::vector<ResolvedRealtimeClip> clips;
    };

    struct PreparedTrackChunk {
        float peak_l[RealtimeMeterBlock::kMaxTracks]{};
        float peak_r[RealtimeMeterBlock::kMaxTracks]{};
        bool clipped[RealtimeMeterBlock::kMaxTracks]{};
    };

    struct PreparedTrackSpareSlot {
        std::string track_id;
        int64_t start_sample = 0;
        size_t frame_count = 0;
        std::vector<float> interleaved; // per-track spare stereo PCM
    };

    struct PreparedAudioRing {
        static constexpr size_t kMeterChunkFrames = 256;
        int64_t start_sample = 0;
        size_t frame_count = 0;
        std::vector<float> interleaved; // frame_count * 2
        std::vector<std::string> track_ids;
        std::vector<PreparedTrackChunk> track_chunks;
        std::vector<PreparedTrackSpareSlot> spare_track_slots;
    };

    template <typename T>
    struct LruEntry {
        std::shared_ptr<T> value;
        size_t bytes = 0;
        uint64_t last_used = 0;
    };

    static void render_resolved_clips(
        const std::vector<ResolvedRealtimeClip>& clips,
        const std::vector<std::string>& track_ids,
        int64_t start_sample,
        float* out_interleaved,
        size_t frame_count,
        AudioMeterSnapshot* meter_out,
        RealtimeMeterBlock* rt_meter = nullptr
    );

    static std::vector<ActivitySpan> compute_track_activity(
        const std::vector<MixClip>& active_clips,
        const std::unordered_map<std::string, std::shared_ptr<const std::vector<float>>>& pcm_map,
        const std::string& track_id
    );

    void resolve_clips_for_range_locked(
        double block_t0,
        double block_t1,
        std::vector<ResolvedRealtimeClip>& out_resolved,
        std::vector<std::string>& out_track_ids
    ) const;
    std::shared_ptr<const std::vector<ActivitySpan>> get_track_activity_locked(const std::string& track_id) const;
    void publish_realtime_snapshot_locked() const;
    void enforce_cache_budget_locked() const;
    size_t total_cache_bytes_locked() const;
    void schedule_background_dsp_locked();
    void dsp_worker_loop();

    mutable std::mutex mu_;
    std::vector<MixClip> active_clips_;
    mutable uint64_t lru_tick_ = 0;
    size_t cache_budget_bytes_ = kDefaultCacheBudgetBytes;

    mutable std::unordered_map<std::string, LruEntry<std::vector<float>>> pcm_cache_;
    mutable std::unordered_map<std::string, LruEntry<VoiceIsolationStems>> voice_stems_cache_;
    mutable std::unordered_map<std::string, LruEntry<std::vector<float>>> stretched_cache_;
    mutable std::unordered_map<std::string, std::shared_ptr<const std::vector<ActivitySpan>>> activity_cache_;

    // Tiny swap-only mutex for publishing/acquiring immutable realtime snapshots (try_lock on audio thread).
    mutable std::mutex rt_snap_mu_;
    mutable std::shared_ptr<const RealtimeSnapshot> rt_snapshot_;
    mutable std::array<std::shared_ptr<const PreparedAudioRing>, 2> rt_prebuffers_{};
    mutable size_t rt_prebuf_write_idx_ = 0;
    mutable std::atomic<uint64_t> rt_gen_{0};
    mutable std::atomic<uint64_t> rt_prebuffer_hits_{0};
    mutable std::atomic<uint64_t> rt_spare_slot_hits_{0};

    // Lazy-started single background DSP worker for realtime WSOLA / VoiceIsolation / Duck precomputation.
    std::condition_variable dsp_cv_;
    std::thread dsp_worker_;
    bool dsp_stop_ = false;
    bool dsp_pending_ = false;
    std::atomic<bool> playback_active_{false};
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

    /// Enables/disables ultra-quiet (-110 dBFS) anti-sleep keep-alive pulse for Bluetooth/USB DACs.
    void set_keep_alive(bool enabled);
    bool keep_alive_enabled() const;

    /// Returns output audio buffer latency in seconds (compensated in `timeline_time()` during playback).
    double output_latency_sec() const;
    /// Overrides latency compensation (`< 0` reverts to automatic hardware device buffer latency).
    void set_output_latency_override(double latency_sec);

    /// Checks device hot-plug / disconnection flag and transparently rebuilds the output device if needed.
    bool ensure_device_healthy();

    /// Converts linear amplitude peak to dBFS (clamped at -96.0 dB noise floor).
    static float linear_to_dbfs(float peak);
    /// Advances broadcast peak-hold ballistics: 1.2s hold window followed by 18 dB/s smooth decay.
    static void advance_peak_hold_db(float cur_db, float& hold_db, double& hold_remaining_sec, double dt_sec);

private:
    struct Impl;
    AudioMixerCore mixer_;
    std::unique_ptr<Impl> impl_;
};

} // namespace openeditroom
