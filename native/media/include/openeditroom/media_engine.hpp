#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "openeditroom/types.hpp"

namespace openeditroom {

class WgpuCompositor;

/// Coordinates background media indexing / scrub caching so realtime playback always wins GPU & disk I/O.
class PlaybackGate {
public:
    static PlaybackGate& shared();

    void begin_playback();
    void end_playback();
    bool is_playing() const { return active_players_.load(std::memory_order_acquire) > 0; }
    void wait_until_idle();

private:
    std::atomic<int> active_players_{0};
    std::mutex mu_;
    std::condition_variable cv_;
};

struct WaveformData {
    int peaks_per_sec = 200;
    std::vector<float> peak;
    std::vector<float> rms;

    WaveformData mirrored() const {
        WaveformData out = *this;
        std::reverse(out.peak.begin(), out.peak.end());
        std::reverse(out.rms.begin(), out.rms.end());
        return out;
    }
};

struct MediaProbeResult {
    bool ok = false;
    std::string error;
    MediaAsset asset;
    std::string video_codec;
    std::string audio_codec;
    int rotation_deg = 0;
    std::string creation_time; // ISO-8601 `creation_time` from container/stream metadata (if present)
};

/// Decoded RGBA8 frame ready for WGSL compositing or Electron preview transfer.
struct VideoFrameRGBA {
    uint32_t width = 0;
    uint32_t height = 0;
    double pts = 0.0;
    std::vector<uint8_t> rgba;
    bool hw_decoded = false;
};

/// Probes any local video/audio/image supported by FFmpeg 9.1 LGPL (fast header-only path).
MediaProbeResult probe_media_file(const std::string& file_path);

/// Fast thread-safe single-frame thumbnail renderer that outputs compact JPEG bytes directly (no GPU/D3D11VA init).
std::vector<uint8_t> render_thumbnail_jpeg(
    const std::string& file_path,
    double time_sec = 0.5,
    uint32_t max_long_edge = 240,
    int quality = 6
);

/// Extracts multiple JPEG thumbnails in a single sequential decoder + reusable MJPEG encoder session
/// (ordered by ascending timestamps internally, returned in original `times_sec` order; target <80ms for 10 frames).
std::vector<std::vector<uint8_t>> extract_filmstrip_jpegs(
    const std::string& file_path,
    const std::vector<double>& times_sec,
    uint32_t max_edge = 160,
    int quality = 6
);

class DecoderPool;

/// Decodes and aspect-fits a single media file frame into an exact RGBA8 canvas for SourcePreview / trim preview.
bool render_asset_frame_rgba(
    const std::string& file_path,
    double time_sec,
    uint32_t target_width,
    uint32_t target_height,
    DecoderPool& decoder_pool,
    VideoFrameRGBA& out_frame
);

/// Extracts streaming peaks/sec waveform (peak & RMS) from the audio stream without buffering full PCM in RAM.
/// Set `reversed = true` to mirror the waveform buckets for reversed audio clips.
WaveformData extract_waveform(const std::string& file_path, int peaks_per_sec = 200, bool reversed = false);

/// Decodes full audio track (up to max_seconds) into interleaved 48kHz stereo float32 PCM.
std::vector<float> decode_audio_48k_stereo(const std::string& file_path, double max_seconds = 600.0);

/// Persistent sequential hardware-accelerated video decoder (D3D11VA on Windows with automatic CPU fallback).
class VideoDecoderStream {
public:
    VideoDecoderStream();
    ~VideoDecoderStream();

    VideoDecoderStream(const VideoDecoderStream&) = delete;
    VideoDecoderStream& operator=(const VideoDecoderStream&) = delete;

    bool open(const std::string& file_path, uint32_t max_long_edge = 1920, bool prefer_hw = true);
    void close();

    bool is_open() const;
    bool using_hw() const;
    double duration() const;

    /// Decodes the closest video frame at or before target_sec; uses sequential reading & GOP reverse cache.
    bool decode_at(double target_sec, VideoFrameRGBA& out_frame);

    /// Zero-copy variant returning an immutable shared_ptr to the decoded RGBA frame.
    bool decode_at_shared(double target_sec, std::shared_ptr<const VideoFrameRGBA>& out_frame);

    /// Current GOP reverse-cache bytes held by this stream (diagnostic / selftest).
    size_t cached_bytes() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/// Pool of up to N persistent VideoDecoderStreams per active project (bounded LRU, fine-grained per-stream lock).
class DecoderPool {
public:
    explicit DecoderPool(size_t max_streams = 8);
    ~DecoderPool();

    bool decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out);
    bool decode_frame_shared(const std::string& file_path, double target_sec, uint32_t max_long_edge, std::shared_ptr<const VideoFrameRGBA>& out);
    void clear();

private:
    size_t max_streams_;
    std::mutex mu_;
    struct StreamSlot {
        std::string key;
        uint64_t last_used = 0;
        std::mutex stream_mu;
        std::unique_ptr<VideoDecoderStream> stream;
        bool opened = false;
    };
    std::vector<std::shared_ptr<StreamSlot>> entries_;
    uint64_t tick_ = 0;
};

/// 12fps single-file memory-mapped (Win32 MapViewOfFile / POSIX mmap) scrub cache powered by libavcodec MJPEG.
class ScrubCache {
public:
    ScrubCache();
    ~ScrubCache();

    ScrubCache(const ScrubCache&) = delete;
    ScrubCache& operator=(const ScrubCache&) = delete;

    /// Builds a .scrub file for a video at target_fps (default 12fps, long edge <= max_long_edge).
    static bool build(
        const std::string& media_path,
        const std::string& cache_path,
        float target_fps = 12.0f,
        uint32_t max_long_edge = 1280
    );

    bool open_mapped(const std::string& cache_path);
    void close();

    bool is_open() const;
    uint32_t frame_count() const;
    float fps() const;

    /// Zero-seek mmap JPEG slice decode (< 2ms typical).
    bool read_frame_at(double time_sec, VideoFrameRGBA& out_frame) const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

enum class ExportFormat { Mp4, Mov, Wav };
enum class ExportCodec { H264, Hevc, Hevc10, ProRes422HQ, ProRes4444 };
enum class ExportColorSpace { Sdr709, HdrHlg, HdrPq };

struct ExportOptions {
    std::string output_path;
    ExportFormat format = ExportFormat::Mp4;
    ExportCodec codec = ExportCodec::H264;
    ExportColorSpace color_space = ExportColorSpace::Sdr709;
    uint32_t width = 0;   // 0 = project width
    uint32_t height = 0;  // 0 = project height
    double fps = 0.0;     // 0 = project fps
    int video_bitrate_kbps = 0; // 0 = auto (width*height*fps*0.2 bpp)
    int audio_bitrate_kbps = 256;
    bool include_audio = true;
    bool range_only = false;
    /// Optional ITU-R BS.1770-4 loudness target in LUFS (e.g., -14, -16, -23).
    std::optional<double> target_lufs;
    /// True-peak brickwall ceiling in dBTP. Values >= 0.0 auto-select format defaults:
    /// -1.1 dBTP for lossless WAV (PCM) and -1.5 dBTP for lossy MP4/MOV (AAC ISP headroom).
    double true_peak_ceiling_dbtp = 0.0;
    /// Horizontal/vertical crop focus [0..1] when target aspect differs from project aspect (Reframe).
    double reframe_x = 0.5;
    double reframe_y = 0.5;
    /// Quality tier: "high" (default) or "web" (smaller bitrate optimized for web delivery).
    std::string quality = "high";
    /// Use GPU AMD FidelityFX FSR 1.0 (EASU + RCAS) when upscaling cropped/smaller source frames.
    bool upscale_fsr1 = true;
    /// Optional atomic cancellation flag checked between audio/video frames; partial output is deleted on cancel.
    std::atomic<bool>* cancel_flag = nullptr;
    std::function<void(double progress, const std::string& stage)> on_progress;
};

struct ExportResult {
    bool ok = false;
    bool cancelled = false;
    std::string error;
    std::string video_encoder_used;
    uint64_t frames_written = 0;
    double duration_sec = 0.0;
    std::optional<double> measured_lufs;
    std::optional<double> true_peak_dbtp;
};

/// Renders a single composited RGBA8 frame of `project` at `time_sec` through WgpuCompositor (WGSL).
/// Shared by realtime preview, MediaExporter, and headless --selftest.
std::vector<uint8_t> render_project_frame(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu
);

/// Exports a Project timeline via WgpuCompositor (WGSL) + FFmpeg hardware/LGPL encoders.
ExportResult export_project(
    const Project& project,
    WgpuCompositor& gpu,
    const ExportOptions& options
);

/// Programmatically synthesizes a deterministic color-bar + sine-tone MP4 test clip (for headless --selftest).
bool generate_synthetic_test_mp4(
    const std::string& output_path,
    uint32_t width,
    uint32_t height,
    double fps,
    double duration_sec,
    double tone_hz = 440.0
);

} // namespace openeditroom
