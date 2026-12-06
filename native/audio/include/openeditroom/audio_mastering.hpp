#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace openeditroom {

struct LoudnessResult {
    bool valid = false;
    double lufs = -120.0;
    double sample_peak_db = -120.0;
    double true_peak_dbtp = -120.0;
};

/// 4x oversampled 16-tap Hann-windowed Sinc True-Peak detector for 48kHz stereo (ITU-R BS.1770-4).
/// Matches Editroom `Limiter.swift` (`TruePeakDetector`) coefficient-for-coefficient.
class TruePeakDetector {
public:
    static constexpr size_t kHalf = 8;
    static constexpr size_t kTaps = 2 * kHalf;

    TruePeakDetector();

    /// Feeds the next stereo frame; returns the true peak around the frame `kHalf` frames behind.
    float push(float l, float r);
    void reset();

private:
    float left_[kTaps]{};
    float right_[kTaps]{};
    size_t head_ = 0;
};

/// 5ms (240-frame) look-ahead 4x true-peak brickwall limiter at 48kHz stereo.
/// Matches Editroom `Limiter.swift` (`PeakLimiter`).
class PeakLimiter {
public:
    explicit PeakLimiter(double ceiling_db = -1.0);

    size_t latency() const { return TruePeakDetector::kHalf + kAhead; }
    float ceiling() const { return ceiling_; }

    /// Limits interleaved stereo samples in-place (output delayed by `latency()` frames).
    void process_inplace(float* interleaved_stereo, size_t frame_count);

    /// Drains remaining `latency()` frames as interleaved stereo.
    std::vector<float> flush();

private:
    static constexpr size_t kAhead = 240; // 5ms @ 48kHz
    static constexpr size_t kWindowRingCap = 512; // power of 2 (> kAhead + 2)
    static constexpr size_t kWindowRingMask = kWindowRingCap - 1;

    void step(float l, float r, float& out_l, float& out_r);

    float ceiling_ = 0.8912509f; // -1.0 dBTP
    double release_ = 0.0;
    TruePeakDetector detector_;
    std::vector<float> delay_l_;
    std::vector<float> delay_r_;
    size_t delay_head_ = 0;

    std::array<std::pair<int64_t, float>, kWindowRingCap> window_ring_{};
    size_t win_head_ = 0;
    size_t win_tail_ = 0;
    int64_t frame_index_ = 0;

    std::vector<double> held_;
    size_t held_head_ = 0;
    double held_sum_ = 0.0;
    double gain_ = 1.0;
};

/// Applies look-ahead true-peak limiting in-place with automatic latency compensation (zero A/V drift).
void apply_true_peak_limiter_inplace(std::vector<float>& interleaved_48k_stereo, double ceiling_dbtp = -1.0);

/// Measures ITU-R BS.1770-4 K-weighted integrated loudness (LUFS), sample peak (dBFS), and 4x true peak (dBTP).
/// Input is interleaved stereo float32 at 48kHz.
LoudnessResult measure_loudness_bs1770(const float* interleaved_48k_stereo, size_t frame_count);

/// Iterative (up to 4 passes) loudness normalization + -1.0 dBTP true-peak brickwall limiter.
/// Converges reliably to broadcast/streaming targets (-14 / -16 / -23 LUFS) without clipping.
LoudnessResult normalize_loudness_lufs(
    std::vector<float>& interleaved_48k_stereo,
    double target_lufs,
    double ceiling_dbtp = -1.0
);

struct VoiceIsolationStems {
    /// Polished isolated voice stem (48kHz stereo interleaved float32, exact same length as input).
    std::vector<float> voice;
    /// Residual background/noise stem (`original - isolated`, exact same length as input).
    std::vector<float> rest;
    /// True if an external neural denoiser (DeepFilterNet3 via OPENEDITROOM_DEEPFILTER_EXE) was invoked.
    bool used_external_neural = false;
};

/// 7-stage cross-platform Voice Isolation & studio vocal polish pipeline modeled after Editroom `AudioEnhancer.swift`:
/// 1) Voice isolation (external DeepFilterNet3 CLI hook if configured, else native STFT spectral subtraction + harmonic mask)
/// 2) 2nd-difference cross-correlation phase/latency alignment
/// 3) Exact residual extraction (`rest = original - isolated`) + 7-octave spectral profiling
/// 4) Loudness matching of isolated voice to original level
/// 5) 6-band studio vocal EQ (HPF 100Hz, +2.5dB@500Hz, +5.5dB@1.4kHz, +4dB@3.2kHz, +4dB@7kHz, adaptive de-harsh shelf@4kHz) + gentle vocal dynamics
/// 6) High-frequency air recovery (>10.5kHz) gated above pause hiss floor
/// 7) Final loudness calibration & -1.0 dBTP true-peak limiting
VoiceIsolationStems build_voice_isolation_stems(const std::vector<float>& original_48k_stereo);

/// Mixes `voice` and `rest` stems by `amount` (0 = original mix, 100 = fully isolated & polished voice).
std::vector<float> mix_voice_isolation_stems(const VoiceIsolationStems& stems, double amount_0_100);

/// Convenience single-shot processor for clips with Voice Isolation enabled.
std::vector<float> process_voice_isolation(const std::vector<float>& original_48k_stereo, double amount_0_100);

/// Pure C++20 stereo-coherent WSOLA (Waveform Similarity Overlap-Add) pitch-preserving time-stretcher.
/// Speed > 1.0 shortens duration while preserving pitch; speed < 1.0 lengthens duration while preserving pitch.
std::vector<float> time_stretch_wsola(
    const std::vector<float>& interleaved_48k_stereo,
    double speed,
    int sample_rate = 48000
);

} // namespace openeditroom
