// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/types.hpp"

#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace directcut {

struct FfmpegFilterPreset {
    std::string id;
    std::string kind;        // "video" | "audio" | "master_audio"
    std::string label;
    std::string filter_desc;
    std::string description;
};

struct FfmpegCapabilities {
    bool avfilter_available = false;
    bool cli_available = false;
    std::string ffmpeg_cli_path;
    std::string avutil_version;
    std::string avcodec_version;
    std::string avformat_version;
    std::string avfilter_version;
    std::map<std::string, bool> filters;
};

struct FfmpegGraphRequest {
    std::vector<std::string> inputs;
    std::string filter_complex;
    std::string vf;
    std::string af;
    std::vector<std::string> maps;
    std::string output_path;
    std::string video_codec;   // empty -> default h264_nvenc / fallback
    std::string audio_codec;   // empty -> default aac (if audio present)
    double fps = 0.0;          // > 0 overrides -r
    int bitrate_kbps = 0;      // > 0 sets -b:v
    std::vector<std::string> extra_output_args; // strict allowlist
    int timeout_sec = 180;
};

struct FfmpegGraphResult {
    bool ok = false;
    int exit_code = -1;
    double elapsed_ms = 0.0;
    std::string ffmpeg_path;
    std::string output_path;
    std::string error;
};

/// Inspect linked FFmpeg SDK versions, key libavfilter availability, and bundled ffmpeg CLI binary.
FfmpegCapabilities inspect_ffmpeg_capabilities();

/// Locate a usable ffmpeg CLI executable (adjacent binary -> bundled third_party -> PATH/system).
std::string locate_ffmpeg_cli_path();

/// List built-in broadcast/cinema FFmpeg filter presets.
const std::vector<FfmpegFilterPreset>& list_ffmpeg_filter_presets();

/// Look up a built-in FFmpeg filter preset by id (empty if not found).
const FfmpegFilterPreset* find_ffmpeg_filter_preset(const std::string& id);

/// Validate an arbitrary libavfilter graph string for safety (length cap, no control chars or remote protocol sources).
bool validate_ffmpeg_filter_desc(const std::string& desc, std::string& error_out);

/// Resolve a filter argument: accepts either a built-in preset id or a validated raw filter description.
bool resolve_ffmpeg_filter_spec(const std::string& spec, const std::string& expected_kind, std::string& out_desc, std::string& error_out);

/// Escape a filesystem path safely for libavfilter's `ass=filename='...'` option.
std::string escape_libavfilter_ass_path(const std::string& file_path);

/// RAII staging helper that transparently copies non-ASCII / Windows drive-colon subtitle files
/// referenced in `ass=` / `subtitles=` filter graphs into a pure-ASCII temp path and cleans up on exit.
class ScopedAsciiFilterStaging {
public:
    ScopedAsciiFilterStaging() = default;
    ~ScopedAsciiFilterStaging();
    ScopedAsciiFilterStaging(const ScopedAsciiFilterStaging&) = delete;
    ScopedAsciiFilterStaging& operator=(const ScopedAsciiFilterStaging&) = delete;

    /// Returns a rewritten filter string with unsafe subtitle paths staged into pure-ASCII temp files.
    std::string rewrite_filter_desc(const std::string& filter_desc);
    /// Stage a single local file into a pure-ASCII temp file if needed; returns staged UTF-8 path (or original).
    std::string stage_file_if_needed(const std::string& local_path);
    size_t staged_count() const { return staged_paths_.size(); }

private:
    std::vector<std::string> staged_paths_;
};

/// Build an ASS subtitle script string from `project.captions` within `[t_start, t_end]`, aligned to zero-based `t - t_start`.
/// Produces WrapStyle=2, BorderStyle=1 (clean borderless outline+shadow), no random yellow word highlight.
std::string build_ass_from_project_captions(
    const Project& project,
    uint32_t out_width,
    uint32_t out_height,
    double t_start = 0.0,
    double t_end = -1.0
);

/// Stateful libavfilter video graph session for RGBA8 streams (zero disk I/O).
class FfmpegVideoFilterSession {
public:
    FfmpegVideoFilterSession();
    ~FfmpegVideoFilterSession();
    FfmpegVideoFilterSession(const FfmpegVideoFilterSession&) = delete;
    FfmpegVideoFilterSession& operator=(const FfmpegVideoFilterSession&) = delete;

    bool init(uint32_t width, uint32_t height, double fps, const std::string& filter_desc, std::string& error_out);
    bool process_frame_rgba(const std::vector<uint8_t>& in_rgba, int64_t pts_us, std::vector<uint8_t>& out_rgba, std::string& error_out, bool allow_eof_flush = true);
    void reset();

    uint32_t width() const { return width_; }
    uint32_t height() const { return height_; }
    const std::string& filter_desc() const { return filter_desc_; }

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
    uint32_t width_ = 0;
    uint32_t height_ = 0;
    double fps_ = 30.0;
    std::string filter_desc_;
};

/// Single-frame / cached convenience helper to run a libavfilter RGBA video filter in memory (used by preview & per-clip FX).
bool apply_ffmpeg_video_filter_rgba(
    const std::vector<uint8_t>& in_rgba,
    uint32_t width,
    uint32_t height,
    double fps,
    const std::string& filter_desc,
    std::vector<uint8_t>& out_rgba,
    std::string& error_out
);

/// Run a libavfilter audio filter graph over interleaved 48kHz stereo float PCM in-place, preserving exact sample count (0.0ms drift).
bool apply_ffmpeg_audio_filter_stereo48k(
    std::vector<float>& pcm_interleaved_f32,
    const std::string& filter_desc,
    std::string& error_out
);

/// Execute a controlled offline FFmpeg CLI filter_complex / vf / af graph with strict local protocol whitelist and timeout protection.
FfmpegGraphResult run_ffmpeg_filter_graph(const FfmpegGraphRequest& req);

} // namespace directcut
