// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "directcut/types.hpp"

namespace directcut {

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

/// Bounded concurrency limiter for CPU/IO-heavy background jobs (filmstrip, thumbnail, waveform, scrub cache, AI).
class BlockingWork {
public:
    class Permit {
    public:
        Permit() = default;
        explicit Permit(BlockingWork* owner) : owner_(owner) {}
        Permit(const Permit&) = delete;
        Permit& operator=(const Permit&) = delete;
        Permit(Permit&& o) noexcept : owner_(o.owner_) { o.owner_ = nullptr; }
        Permit& operator=(Permit&& o) noexcept {
            if (this != &o) {
                release();
                owner_ = o.owner_;
                o.owner_ = nullptr;
            }
            return *this;
        }
        ~Permit() { release(); }
        bool acquired() const { return owner_ != nullptr; }
        void release() {
            if (owner_) {
                owner_->release_slot();
                owner_ = nullptr;
            }
        }
    private:
        BlockingWork* owner_ = nullptr;
    };

    explicit BlockingWork(size_t max_concurrency = 0);
    static BlockingWork& shared();

    Permit acquire();
    Permit try_acquire_for(std::chrono::milliseconds timeout);
    size_t max_concurrency() const { return max_concurrency_; }
    size_t active_count() const;

private:
    void release_slot();

    size_t max_concurrency_ = 4;
    mutable std::mutex mu_;
    std::condition_variable cv_;
    size_t active_ = 0;
};

/// Lightweight 15-second stall detector for decode/index/encode loops (prevents hung FFmpeg/IO tasks).
class StallGuard {
public:
    explicit StallGuard(double timeout_sec = 15.0)
        : timeout_ns_(static_cast<int64_t>(std::max(0.01, timeout_sec) * 1e9)) {
        tick();
    }

    void tick() {
        last_tick_ns_.store(now_ns(), std::memory_order_release);
    }

    bool is_stalled() const {
        return (now_ns() - last_tick_ns_.load(std::memory_order_acquire)) > timeout_ns_;
    }

    double elapsed_since_tick() const {
        const int64_t diff = now_ns() - last_tick_ns_.load(std::memory_order_acquire);
        return std::max(0.0, static_cast<double>(diff) / 1e9);
    }

    double timeout_sec() const { return static_cast<double>(timeout_ns_) / 1e9; }

private:
    static int64_t now_ns() {
        return std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now().time_since_epoch()
        ).count();
    }

    int64_t timeout_ns_ = 15000000000LL;
    std::atomic<int64_t> last_tick_ns_{0};
};

/// Root directory for persistent media caches (.scrub, .strip, .wave, reversed audio).
std::string media_cache_root();

/// Deterministic FNV-1a hex stamp derived from (file_path, mtime, file_size) for cache invalidation.
std::string media_file_stamp_key(const std::string& file_path);

struct WaveformData {
    int peaks_per_sec = 200;
    std::vector<float> peak;
    std::vector<float> rms;
    std::vector<float> peak_l;
    std::vector<float> peak_r;
    std::vector<float> rms_l;
    std::vector<float> rms_r;

    WaveformData mirrored() const {
        WaveformData out = *this;
        std::reverse(out.peak.begin(), out.peak.end());
        std::reverse(out.rms.begin(), out.rms.end());
        std::reverse(out.peak_l.begin(), out.peak_l.end());
        std::reverse(out.peak_r.begin(), out.peak_r.end());
        std::reverse(out.rms_l.begin(), out.rms_l.end());
        std::reverse(out.rms_r.begin(), out.rms_r.end());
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
    bool is_vfr = false;
    double avg_fps = 0.0;
    double r_fps = 0.0;
    double vfr_ratio = 1.0;
    std::string vfr_note;
};

/// Generates a globally unique monotonically increasing ID for decoded immutable RGBA frames.
/// Reserves the MSB (`0x8000000000000000`) for procedural/text content hash keys.
inline uint64_t next_video_frame_uid() {
    static std::atomic<uint64_t> counter{1};
    const uint64_t raw = counter.fetch_add(1, std::memory_order_relaxed);
    return raw & 0x7fffffffffffffffULL;
}

/// Decoded RGBA8 (or optional GPU-passthrough NV12) frame ready for WGSL compositing or Electron preview transfer.
struct VideoFrameRGBA {
    uint32_t width = 0;
    uint32_t height = 0;
    double pts = 0.0;
    std::vector<uint8_t> rgba;
    std::vector<uint8_t> nv12; // optional packed [Y: w*h][UV: w*(h/2)] for zero-CPU-convert GPU upload
    int nv12_cs = 0;           // 0 = BT.709, 1 = BT.601, 2 = BT.2020
    bool nv12_full_range = false;
    bool hw_decoded = false;
    uint64_t frame_uid = 0;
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
/// Optional `grade_json` applies real-time 32^3 ColorGrade / Look / .cube LUT during extraction.
std::vector<std::vector<uint8_t>> extract_filmstrip_jpegs(
    const std::string& file_path,
    const std::vector<double>& times_sec,
    uint32_t max_edge = 160,
    int quality = 6,
    const std::string& grade_json = ""
);

/// Extracts adaptive 24..60-frame filmstrip with persistent `.strip` disk cache keyed by (path, mtime, size, max_edge[, fnv1a64(grade_json)]).
std::vector<std::vector<uint8_t>> extract_adaptive_filmstrip_cached(
    const std::string& file_path,
    double duration_sec,
    uint32_t max_edge = 160,
    int quality = 6,
    const std::string& grade_json = ""
);

/// Low-priority background cache warmer (thumbnail + waveform / filmstrip) that yields immediately if PlaybackGate is active.
bool warm_asset_cache(const std::string& file_path, MediaKind kind, double duration_sec);

/// Clears per-file thumbnail failure exponential backoff state (used in tests or after asset relink).
void reset_thumbnail_backoff(const std::string& file_path = "");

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

    /// GPU-passthrough variant: populates packed `nv12` without CPU YUV->RGBA when source is 1:1 unrotated NV12,
    /// falling back transparently to `rgba` otherwise.
    bool decode_at_shared_nv12(double target_sec, std::shared_ptr<const VideoFrameRGBA>& out_frame);

    /// Current GOP reverse-cache bytes held by this stream (diagnostic / selftest).
    size_t cached_bytes() const;

    /// Total av_seek_frame invocations performed on this stream (diagnostic / playback regression guard).
    size_t seek_count() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/// Pool of up to N persistent VideoDecoderStreams per active project (bounded LRU + 2s idle eviction, fine-grained per-stream lock).
class DecoderPool {
public:
    explicit DecoderPool(size_t max_streams = 8);
    ~DecoderPool();

    bool decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out);
    bool decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out, bool use_proxy);
    bool decode_frame_shared(const std::string& file_path, double target_sec, uint32_t max_long_edge, std::shared_ptr<const VideoFrameRGBA>& out);
    bool decode_frame_shared(const std::string& file_path, double target_sec, uint32_t max_long_edge, std::shared_ptr<const VideoFrameRGBA>& out, bool use_proxy);
    bool decode_frame_shared_nv12(const std::string& file_path, double target_sec, uint32_t max_long_edge, std::shared_ptr<const VideoFrameRGBA>& out);
    void clear();

    /// Evicts streams untouched for > `max_idle_sec` seconds (default 2.0s) to free decoder handles & GOP RAM.
    size_t evict_idle(double max_idle_sec = 2.0);
    /// Active-track segmented decode windowing: evicts decoder streams for clips outside
    /// `[time_sec - window_margin_sec, time_sec + window_margin_sec]` (default 1.5s margin).
    size_t evict_outside_active_window(const Project& project, double time_sec, double window_margin_sec = 1.5);
    size_t active_stream_count() const;
    size_t active_decoder_count() const { return active_stream_count(); }
    size_t peak_decoder_count() const;
    void reset_peak_decoder_count();

private:
    size_t max_streams_;
    mutable std::mutex mu_;
    struct StreamSlot {
        std::string key;
        std::string file_path;
        uint64_t last_used = 0;
        std::chrono::steady_clock::time_point last_access_tp = std::chrono::steady_clock::now();
        std::mutex stream_mu;
        std::unique_ptr<VideoDecoderStream> stream;
        bool opened = false;
    };
    std::vector<std::shared_ptr<StreamSlot>> entries_;
    uint64_t tick_ = 0;
    std::atomic<size_t> peak_streams_{0};
};

/// Dual-slot background cut-point preloader for zero-flash hard-cut switching during playback & seek.
/// Pre-decodes the upcoming cut's first frame on a dedicated background worker (honoring PlaybackGate & UAF doomed guard).
class DualPreloadDecoder {
public:
    DualPreloadDecoder();
    ~DualPreloadDecoder();

    DualPreloadDecoder(const DualPreloadDecoder&) = delete;
    DualPreloadDecoder& operator=(const DualPreloadDecoder&) = delete;

    /// Optionally attaches the live playback DecoderPool so imminent cut preloads (<1.4s)
    /// warm the stream handle in-place for zero-stall frame-2 continuation after hard cuts.
    void attach_warm_pool(DecoderPool* pool);

    /// Schedules background pre-decoding for the nearest upcoming cut point(s) after `playhead_sec`.
    void schedule_next_cut(const Project& project, double playhead_sec, uint32_t max_edge = 1280);

    /// Attempts a 0ms hit from the dual preloaded frame slots (returns true on cache hit).
    bool try_take_preloaded(
        const std::string& media_path,
        double source_time,
        uint32_t max_edge,
        std::shared_ptr<const VideoFrameRGBA>& out_frame
    );

    /// Waits up to `timeout_ms` for any pending background preload job to finish (diagnostic / selftest helper).
    bool wait_idle(int timeout_ms = 500);

    void clear();
    void shutdown();

    size_t hit_count() const;
    size_t preloaded_count() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/// 12fps single-file memory-mapped (Win32 MapViewOfFile / POSIX mmap) scrub cache powered by libavcodec MJPEG.
/// Streams frames directly to disk during build (O(1) RAM) and enforces a 6 GB LRU disk cache cap.
class ScrubCache {
public:
    static constexpr uint64_t kDefaultMaxDiskBytes = 6ULL * 1024ULL * 1024ULL * 1024ULL;

    ScrubCache();
    ~ScrubCache();

    ScrubCache(const ScrubCache&) = delete;
    ScrubCache& operator=(const ScrubCache&) = delete;

    /// Builds a .scrub file for a video at target_fps (default 12fps, long edge <= max_long_edge) via streaming writes.
    static bool build(
        const std::string& media_path,
        const std::string& cache_path,
        float target_fps = 12.0f,
        uint32_t max_long_edge = 1280
    );

    /// Deterministic disk path for `media_path`'s `.scrub` file inside `media_cache_root()`.
    static std::string cache_path_for(const std::string& media_path);

    /// Enforces LRU eviction across `.scrub`/`.strip`/`.wave` files in `cache_dir` (default 6 GB). Returns bytes removed.
    static uint64_t enforce_disk_lru(const std::string& cache_dir, uint64_t max_bytes = kDefaultMaxDiskBytes);

    /// Hot-path lookup: if a mapped `.scrub` cache exists for `media_path` (at compatible resolution), decodes in <1ms.
    static bool try_decode_cached_shared(
        const std::string& media_path,
        double time_sec,
        uint32_t max_long_edge,
        std::shared_ptr<const VideoFrameRGBA>& out_frame
    );

    /// Closes & drops all cached mmap handles (used before deleting temporary test files on Windows).
    static void clear_shared_pool();

    bool open_mapped(const std::string& cache_path);
    void close();

    bool is_open() const;
    uint32_t frame_count() const;
    float fps() const;
    uint32_t width() const;
    uint32_t height() const;

    /// Zero-seek mmap JPEG slice decode (< 2ms typical).
    bool read_frame_at(double time_sec, VideoFrameRGBA& out_frame) const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

enum class ExportFormat { Mp4, Mov, Wav };
enum class ExportCodec { H264, Hevc, Hevc10, ProRes422HQ, ProRes4444, Av1, Av110 };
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
    /// Audio mastering engine: "ffmpeg_avfilter" (default, adds lookahead alimiter true-peak protection) or "native".
    std::string mastering_engine = "ffmpeg_avfilter";
    /// Subtitle burn-in engine: "" (follow project.subtitle_render_engine or "native"), "native", or "ffmpeg_ass".
    std::string subtitle_engine = "";
    /// Use GPU AMD FidelityFX FSR 1.0 (EASU + RCAS) when upscaling cropped/smaller source frames.
    bool upscale_fsr1 = true;
    /// Encoder watchdog stall timeout in seconds (default 90s; aborts hung encoders cleanly).
    double stall_timeout_sec = 90.0;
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
    uint64_t frames_reused_fastpath = 0;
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

/// Renders a single composited RGBA8 frame while checking `preloader` for 0ms cut-point hits
/// and automatically scheduling pre-decode for the next upcoming cut point.
std::vector<uint8_t> render_project_frame_with_preload(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader,
    bool* out_preload_hit = nullptr,
    bool prefer_hdr16f = false
);

/// Zero-intermediate-allocation frame rendering directly into caller-supplied RGBA8 memory
/// (e.g. SharedFrameRing slot or reusable staging buffer) via WgpuCompositor::compose_frame_into.
bool render_project_frame_into(
    const Project& project,
    double time_sec,
    uint32_t out_width,
    uint32_t out_height,
    uint8_t* dst_rgba,
    size_t dst_bytes,
    DecoderPool& decoder_pool,
    WgpuCompositor& gpu,
    DualPreloadDecoder* preloader = nullptr,
    bool* out_preload_hit = nullptr,
    bool prefer_hdr16f = false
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

// ============================================================================
// Export QA Verification (`#75 verify_export_qa`)
// ============================================================================

struct ExportQaOptions {
    std::string path;
    std::optional<int> expected_width;
    std::optional<int> expected_height;
    std::optional<double> expected_fps;
    std::optional<double> target_lufs;
    std::vector<double> cut_times;
    bool include_cut_contact_sheet = false;
    // Dual-review V2 detectors (set <= 0 to disable individually)
    double max_static_shot_sec = 4.2;
    double overexposure_luma_pct = 12.0;
    double subtitle_jump_ratio = 0.06;
    // v2.6.0 5-dimension forensic visual QA options
    bool enable_forensics = true;
    double skin_clip_max_pct = 1.0;
    double oil_gap_max = 0.23;
    double cut_color_drift_threshold = 28.0;
    // v3.1.0 Wave 4 DC-F39 QA profile: "live_action" (default) | "3d_explainer" | "animation" | "infographic"
    std::string profile = "live_action";
    // v2.7.0 optional face-box detector callback returning normalized {x, y, w, h} boxes (avoids media->ai cycle)
    std::function<std::vector<std::array<double, 4>>(const uint8_t*, uint32_t, uint32_t)> face_detector;
};

struct ExportQaCutDrift {
    double time_sec = 0.0;
    double rgb_drift = 0.0;
    double luma_jump = 0.0;
};

struct ForensicVisualMetrics {
    double skin_clip_pct = 0.0;         // Skin pixels with Y >= 242 (%)
    double skin_coverage_pct = 0.0;     // Skin pixel coverage (%)
    double oil_gap = 0.0;               // Skin (P95 - P50) / 255.0
    double freeze_ratio_pct = 0.0;      // Consecutive frozen sample ratio (%)
    double max_freeze_sec = 0.0;        // Longest consecutive frozen span (s)
    double cut_color_drift_max = 0.0;   // Max cross-cut RGB Euclidean color drift (0..441)
    double cut_luma_jump_max = 0.0;     // Max cross-cut mean luma jump (0..255)
    double luma_p5 = 0.0;               // Overall P5 normalized black toe (0..1)
    double luma_p95 = 0.0;              // Overall P95 normalized highlight (0..1)
    double sat_mean = 0.0;              // Overall mean HSV saturation (0..1)
    double lip_motion_audio_corr = 0.0; // Lower-face lip ROI motion vs audio RMS Pearson r (-1..1)
    int lip_roi_face_frames = 0;        // Sampled frames where a valid face mouth ROI was tracked
    bool lip_sync_measured = false;
    std::vector<ExportQaCutDrift> cut_drifts;
};

struct ExportQaSegment {
    double start = 0.0;
    double end = 0.0;
    double duration = 0.0;
};

struct ExportQaSubtitleJump {
    double time_sec = 0.0;
    double prev_y_norm = 0.0;
    double cur_y_norm = 0.0;
    double delta_y_norm = 0.0;
    int delta_px = 0;
};

struct ExportQaIssue {
    std::string severity; // "error" | "warning" | "info"
    std::string code;     // "BLACK_FRAMES" | "FREEZE_FRAMES" | "STATIC_SHOT_TOO_LONG" | "OVEREXPOSED_FRAMES" | "SUBTITLE_Y_JUMP" | "AUDIO_SILENCE" | "AUDIO_CLIPPING" | "LOUDNESS_DEVIATION" | "PARAM_MISMATCH" | "EDGE_SAFE_TEXT"
    std::string message;
    double time_sec = -1.0;
};

struct ExportQaCutPairFrame {
    double cut_time = 0.0;
    double before_time = 0.0;
    double after_time = 0.0;
    VideoFrameRGBA before_frame;
    VideoFrameRGBA after_frame;
};

struct ExportQaReport {
    bool ok = false;
    bool passed = false;
    int score = 100;
    std::string error;
    std::string path;
    uint64_t file_bytes = 0;
    int width = 0;
    int height = 0;
    double fps = 0.0;
    double duration_sec = 0.0;
    std::string video_codec;
    std::string audio_codec;
    bool has_video = false;
    bool has_audio = false;
    int sampled_frames = 0;
    int black_frames = 0;
    int overexposed_frames = 0;
    double peak_overexposure_pct = 0.0;
    int edge_safe_violations = 0;
    std::vector<ExportQaSegment> black_segments;
    std::vector<ExportQaSegment> freeze_segments;
    std::vector<ExportQaSegment> static_shot_segments;
    std::vector<ExportQaSegment> overexposed_segments;
    std::vector<ExportQaSubtitleJump> subtitle_y_jumps;
    std::vector<ExportQaSegment> silent_segments;
    std::optional<double> integrated_lufs;
    std::optional<double> true_peak_dbtp;
    bool clipping_detected = false;
    std::vector<ExportQaIssue> issues;
    std::vector<ExportQaCutPairFrame> cut_pairs;
    ForensicVisualMetrics forensics;
};

/// Single-pass native FFmpeg + BS.1770-4 export QA scanner (black frames, freeze frames,
/// silent spans, true-peak clipping > -0.3 dBTP, spec mismatch, 5% edge-safe violations,
/// and optional before/after cut contact-sheet frames).
ExportQaReport verify_export_qa_file(const ExportQaOptions& opts);

// ============================================================================
// AI Portrait Matting Dependency Injection Hook (implemented in directcut_ai)
// ============================================================================

using PortraitMatteProviderFn = bool (*)(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double threshold,
    double feather,
    double erode,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
);

void register_portrait_matte_provider(PortraitMatteProviderFn fn);
void invalidate_portrait_matte_cache();

// ============================================================================
// Wave 5 AI Matting (Person/Object), 2K Video Enhancement & Stabilization Hooks
// ============================================================================

using SubjectMatteProviderFn = bool (*)(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double threshold,
    double feather,
    double erode,
    const char* subject_type,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
);

void register_subject_matte_provider(SubjectMatteProviderFn fn);

using VideoEnhanceProviderFn = bool (*)(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const EnhanceConfig& cfg,
    std::vector<uint8_t>& out_rgba,
    uint32_t& out_width,
    uint32_t& out_height,
    std::string* out_backend
);

void register_video_enhance_provider(VideoEnhanceProviderFn fn);
void invalidate_video_enhance_cache();

struct StabilizeFrameTransform {
    bool valid = false;
    double offset_x = 0.0;     // normalized canvas width fraction
    double offset_y = 0.0;     // normalized canvas height fraction
    double rotation_deg = 0.0; // clockwise degrees
    double scale = 1.0;        // zoom compensation (>= 1.0)
};

using VideoStabilizeProviderFn = bool (*)(
    const std::string& media_path,
    double source_time_sec,
    const StabilizeConfig& cfg,
    StabilizeFrameTransform& out_transform
);

void register_video_stabilize_provider(VideoStabilizeProviderFn fn);

// ============================================================================
// Wave 6 Interactive Point-Prompt Matting Hook (SlimSAM-77 ONNX / Geodesic)
// ============================================================================

using InteractiveMatteProviderFn = bool (*)(
    uint64_t frame_uid,
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const InteractiveMatteConfig& cfg,
    std::vector<uint8_t>& out_alpha,
    std::string* out_backend
);

void register_interactive_matte_provider(InteractiveMatteProviderFn fn);
void invalidate_interactive_matte_cache();

} // namespace directcut
