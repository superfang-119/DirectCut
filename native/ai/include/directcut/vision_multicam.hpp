#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "directcut/ai_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/types.hpp"

namespace directcut {

// ============================================================================
// 1. 18x32 Occupancy Grid + Monotonic-Stack Largest Empty Rectangle Safe Zones
// ============================================================================

struct SafeZoneRect {
    double x = 0.0;        // normalized left [0..1]
    double y = 0.0;        // normalized top [0..1]
    double w = 0.0;        // normalized width [0..1]
    double h = 0.0;        // normalized height [0..1]
    double area = 0.0;     // w * h
    double center_x = 0.5;
    double center_y = 0.5;
    double score = 0.0;
    std::string region;    // e.g. "bottom_center", "top_left", ...
};

struct SafeZoneAnalysis {
    static constexpr int kGridRows = 18;
    static constexpr int kGridCols = 32;

    std::vector<FaceBox> occupied_boxes;
    std::vector<SafeZoneRect> top_zones; // up to 3 largest non-overlapping safe rectangles
    std::array<uint8_t, kGridRows * kGridCols> grid{}; // 1 = occupied, 0 = free
};

/// Analyzes an RGBA8 frame using an 18x32 occupancy grid (detected faces + visual clutter + extra boxes)
/// and an O(R*C) monotonic-stack largest empty rectangle algorithm to return the Top-3 safe zones.
SafeZoneAnalysis analyze_frame_safe_zones(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::vector<FaceBox>& extra_occupied = {},
    bool include_saliency_clutter = true
);

/// Recommends a normalized caption Y position [0.14..0.88] and anchor that avoids all occupied face boxes.
struct CaptionAvoidancePlan {
    double recommended_y = 0.78;
    std::string recommended_anchor = "bottom_center";
    bool moved = false;
    std::string reason;
};

CaptionAvoidancePlan plan_caption_avoidance(
    const SafeZoneAnalysis& analysis,
    double current_y = 0.78
);

// ============================================================================
// 2. Dynamic Subject Auto-Reframe (Face / 16x9 Energy Centroid + EMA -> Keyframes)
// ============================================================================

struct AutoReframeResult {
    bool ok = false;
    std::string error;
    std::vector<KeyframePoint> x_keyframes;
    std::vector<KeyframePoint> y_keyframes;
    double target_aspect = 9.0 / 16.0;
    double recommended_scale = 1.0;
    int samples_analyzed = 0;
    std::string method; // "face_and_energy_ema" | "energy_centroid_ema"
};

/// Computes dynamic subject center (cx, cy) in [0..1] from an RGBA8 frame via face boxes or 16x9 luma variance energy.
std::pair<double, double> estimate_frame_subject_centroid(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    bool* out_used_face = nullptr
);

/// Samples a clip over time, computes face/16x9 energy centroids, applies EMA smoothing,
/// and returns cubic Bezier `x`/`y` keyframes ready to apply to the clip.
AutoReframeResult compute_auto_reframe_keyframes(
    const Project& project,
    const Clip& clip,
    DecoderPool& decoders,
    double target_aspect = 9.0 / 16.0,
    double sample_step_sec = 0.5,
    double ema_alpha = 0.30
);

// ============================================================================
// 3. Two-Level Pyramid NCC Object Tracker (stride=4 coarse + stride=1 fine)
// ============================================================================

struct TrackPoint {
    double time = 0.0;
    double cx = 0.5;   // normalized [0..1]
    double cy = 0.5;   // normalized [0..1]
    double w = 0.15;
    double h = 0.15;
    double score = 0.0; // NCC score in [-1..1]
};

struct ObjectTrackResult {
    bool ok = false;
    std::string error;
    std::vector<TrackPoint> points;
    double mean_score = 0.0;
};

/// Pure in-memory two-level pyramid NCC tracker over a sequence of RGBA8 frames (stride=4 coarse + stride=1 fine + sub-pixel parabolic fit).
ObjectTrackResult track_object_in_rgba_frames(
    const std::vector<std::pair<double, std::vector<uint8_t>>>& frames_rgba,
    uint32_t width,
    uint32_t height,
    double init_cx,
    double init_cy,
    double box_w,
    double box_h,
    int search_radius_px = 48
);

/// Decodes frames from `clip` and tracks the ROI `(init_cx, init_cy, box_w, box_h)` using two-level pyramid NCC.
ObjectTrackResult track_object_in_clip(
    const Project& project,
    const Clip& clip,
    DecoderPool& decoders,
    double init_cx,
    double init_cy,
    double box_w,
    double box_h,
    double step_sec = 0.15,
    double start_offset_sec = 0.0,
    double duration_sec = -1.0
);

// ============================================================================
// 4. Multicam 3-Tier Sync (Timecode -> creation_time -> 4kHz/200Hz NCC) & Reversible Cut
// ============================================================================

struct MediaSyncMetadata {
    bool has_timecode = false;
    double timecode_sec = 0.0;
    std::string timecode_str;
    bool has_creation_time = false;
    double creation_epoch_sec = 0.0;
    std::string creation_time_str;
};

MediaSyncMetadata probe_media_sync_metadata(const std::string& file_path);

struct AudioOffsetEstimate {
    bool ok = false;
    double offset_sec = 0.0;   // cand_time = ref_time + offset_sec (positive => cand started earlier / audio appears later in cand)
    double confidence = 0.0;   // normalized cross-correlation peak in [0..1]
};

/// Two-stage 200Hz envelope -> 4kHz waveform normalized cross-correlation with parabolic sub-sample refinement (<1ms accuracy).
AudioOffsetEstimate estimate_audio_offset_two_stage(
    const std::vector<float>& ref_mono,
    const std::vector<float>& cand_mono,
    int sample_rate = 4000,
    double max_lag_sec = 20.0
);

struct MulticamSyncReport {
    bool ok = false;
    std::string sync_method; // "timecode" | "creation_time" | "audio" | "manual"
    std::string error;
    std::vector<MulticamAngle> angles;
};

/// Synchronizes all angles in `group` using 3-tier priority: Timecode -> creation_time -> 4kHz->200Hz audio cross-correlation.
MulticamSyncReport sync_multicam_group_assets(
    const Project& project,
    MulticamGroup& group,
    const std::string& prefer_method = "auto"
);

struct MulticamSwitchResult {
    bool ok = false;
    std::string error;
    std::string switched_clip_id;
    std::string split_created_clip_id;
    int prev_angle = -1;
    int new_angle = -1;
    double new_source_start = 0.0;
};

/// Reversible atomic camera-angle switch at `time_sec` (splits clip if inside body, preserves master audio by default).
MulticamSwitchResult switch_multicam_angle_at(
    Project& project,
    const std::string& group_id,
    double time_sec,
    int target_angle_index,
    bool keep_master_audio = true
);

} // namespace directcut
