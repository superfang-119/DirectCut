#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "openeditroom/media_engine.hpp"
#include "openeditroom/types.hpp"

namespace openeditroom {

// ============================================================================
// 1. Music Beat Detection (STFT Spectral Flux + 120 BPM Gaussian Prior)
// ============================================================================

struct MusicAnalysis {
    double duration = 0.0;
    double bpm = 120.0;
    std::vector<double> beats;
    int bar_phase = 0; // index into beats starting a 4-beat bar
    std::vector<float> energy; // normalized loudness per beat [0..1]

    double period() const { return bpm > 1e-6 ? 60.0 / bpm : 0.5; }
    bool is_bar_start(int beat_idx) const { return ((beat_idx - bar_phase) % 4 + 4) % 4 == 0; }
};

/// Decodes an audio/video file to mono Float32 at `target_rate` Hz (default 22050 Hz).
std::vector<float> decode_audio_mono(const std::string& file_path, int target_rate = 22050, double max_seconds = 600.0);

/// Pure signal-processing beat detector matching Editroom MediaAnalyzer.beats.
std::optional<MusicAnalysis> analyze_music_beats(const std::vector<float>& mono_samples, double sample_rate = 22050.0);

/// File-level music beat analyzer with FNV-1a on-disk JSON caching.
std::optional<MusicAnalysis> analyze_music_file(const std::string& file_path, bool use_cache = true);

// ============================================================================
// 2. Video / Photo 7-Dimension Quality Scoring & Best Moments
// ============================================================================

struct ClipSample {
    double time = 0.0;
    double luma = 0.0;       // [0..1]
    double sharpness = 0.0;  // 4-neighbor Laplacian variance
    double motion = 0.0;     // frame-to-frame mean abs luma diff [0..1]
    double color = 0.0;      // Hasler-Suesstrunk colourfulness [0..1.5]
    int faces = 0;           // detected prominent faces
    std::optional<double> aesthetic; // [-1..1] optional model score
    std::optional<bool> utility;     // true if screenshot/document-like
};

struct ClipAnalysis {
    double duration = 0.0;
    std::optional<int64_t> created_epoch_sec;
    std::vector<ClipSample> samples;
};

struct ClipMoment {
    double start = 0.0;
    double end = 0.0;
    double score = 0.0;
    int faces = 0;
};

/// Lightweight multi-scale YCbCr skin-tone + facial feature contrast detector (0 external deps; complemented by optional ONNX YuNet).
int detect_faces_rgba(const uint8_t* rgba, uint32_t width, uint32_t height);

/// Returns true if an optional local ONNX Runtime dynamic library (`OPENEDITROOM_ONNXRUNTIME_DLL`) is loadable at runtime.
bool onnx_runtime_available();

struct SceneTags;

/// Returns a concise natural-language scene summary (<= max_words) built from detected SceneTags and face count.
std::string summarize_scene_tags(const SceneTags& tags, int faces = 0, size_t max_words = 12);

/// Returns the size of the built-in scene synonym/alias vocabulary (135+ entries).
size_t scene_alias_count();

/// Evaluates frame-level luma, sharpness, motion, color, faces, aesthetic & utility heuristic on raw RGBA buffer.
ClipSample measure_rgba_frame(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double time_sec,
    std::vector<uint8_t>& prev_gray_160x90
);

/// Analyzes a video or photo file into time-series ClipAnalysis (with FNV-1a JSON cache).
std::optional<ClipAnalysis> analyze_clip_file(
    const std::string& file_path,
    MediaKind kind,
    DecoderPool& decoders,
    bool use_cache = true
);

/// Builds relative scorer matching Editroom AutoPlanner.scorer (7 dimensions).
std::function<double(const ClipSample&)> make_clip_scorer(const std::vector<ClipSample>& all_samples);

/// Finds top non-overlapping moments of `length_sec` seconds (sorted best first).
std::vector<ClipMoment> find_best_moments(
    const ClipAnalysis& analysis,
    double asset_duration,
    double length_sec = 2.0,
    int max_count = 5
);

// ============================================================================
// 3. AutoPlanner — Deterministic Beat-Synced Automatic Edit Builder
// ============================================================================

struct AutoEditShot {
    MediaAsset asset;
    double source_start = 0.0;
    double duration = 0.0;
    double exposure = 0.0;
    double gain_db = 0.0;
    bool dissolve = false;
    double score = 0.0;
};

struct AutoEditMusic {
    MediaAsset asset;
    double source_start = 0.0;
    double duration = 0.0;
    double fade_out = 0.6;
};

struct AutoEditDecision {
    std::vector<AutoEditShot> shots;
    std::optional<AutoEditMusic> music;
    std::string title;
    std::string look;
    std::optional<double> bpm;
};

/// Computes a beat-synced, exposure-matched, non-repeating automatic cut plan.
std::optional<AutoEditDecision> plan_auto_edit(
    const std::vector<std::pair<MediaAsset, ClipAnalysis>>& clips,
    const std::optional<std::pair<MediaAsset, MusicAnalysis>>& music,
    double target_seconds = 0.0 // 0 = automatic (12..40s)
);

/// Applies an AutoEditDecision directly onto a Project (replacing clips on V1/A1/A2).
void apply_auto_edit_to_project(Project& project, const AutoEditDecision& decision);

// ============================================================================
// 4. Local Transcripts, Scene Tags, Media Notes & Contact Sheet / Frame Encoding
// ============================================================================

struct TranscriptWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

struct TranscriptSentence {
    double start = 0.0;
    double end = 0.0;
    std::string text;
};

struct TranscriptOccurrence {
    double start = 0.0;
    double end = 0.0;
    std::string context;
};

struct Transcript {
    std::vector<TranscriptWord> words;
    std::string language = "en";

    bool empty() const { return words.empty(); }
    std::string full_text() const;
    std::vector<std::pair<double, double>> speech_spans(double gap = 0.45) const;
    std::vector<TranscriptSentence> sentences(double gap = 0.8) const;
    bool says(const std::string& phrase, bool typing = false) const;
    std::vector<TranscriptOccurrence> occurrences(const std::string& phrase) const;
};

struct SceneTag {
    std::string name;
    double confidence = 0.0;
    std::vector<double> times;
};

struct SceneTags {
    std::vector<SceneTag> tags;

    std::vector<std::string> top(size_t n) const;
    bool shows(const std::string& word, bool typing = false) const;
    std::vector<SceneTag> matching(const std::string& word) const;
};

struct ContactSheetResult {
    std::vector<uint8_t> jpeg;
    std::vector<double> times;
    uint32_t width = 0;
    uint32_t height = 0;
};

/// Cache root directory (`%LOCALAPPDATA%/OpenEditroom` on Windows, `~/.cache/OpenEditroom` on POSIX).
std::string ai_cache_root();
std::string fnv1a_cache_key(const std::string& file_path);
std::string base64_encode(const uint8_t* data, size_t len);

/// Encodes an RGBA8 image into JPEG or PNG bytes using FFmpeg's built-in codecs (zero extra deps).
std::vector<uint8_t> encode_rgba_to_jpeg(const uint8_t* rgba, uint32_t width, uint32_t height, int quality = 5);
std::vector<uint8_t> encode_rgba_to_png(const uint8_t* rgba, uint32_t width, uint32_t height);

/// Builds a timestamped grid contact sheet (up to 12 frames) matching Editroom ContactSheet.swift.
std::optional<ContactSheetResult> make_contact_sheet(
    const MediaAsset& asset,
    DecoderPool& decoders,
    int frames = 6,
    const std::vector<double>& explicit_times = {}
);

/// Local persistent notes (`note_media` / `list_media`).
std::optional<std::string> load_media_note(const std::string& file_path);
void save_media_note(const std::string& file_path, const std::string& notes, const std::string& author = "Agent");

/// Local transcript lookup + optional sidecar `.srt`/`.vtt` import + pluggable `whisper-cli` invocation.
struct TranscriptLookup {
    std::string status; // "ready", "no_speech", "unavailable", "failed"
    std::string note;
    std::optional<Transcript> transcript;
};

TranscriptLookup get_or_create_transcript(const std::string& file_path, bool allow_external_whisper = true);
void store_transcript_cache(const std::string& file_path, const Transcript& t);

struct AsrOptions {
    std::string language = "auto"; // "auto", "en", "zh", "ja", "fr", "de", "ko"
    std::string whisper_bin;       // Optional explicit path to whisper-cli.exe
    std::string model_path;        // Optional explicit path to ggml-*.bin model
    bool force = false;            // Ignore cache and re-run transcription
    bool vad_fallback = false;     // If no local ASR model is installed, generate speech-activity caption slots via pure C++ VAD
    double max_seconds = 600.0;
};

struct AsrTranscribeResult {
    bool ok = false;
    std::string status;   // "ready", "no_speech", "unavailable", "failed"
    std::string backend;  // "cache", "sidecar", "whisper.cpp", "vad_segments", "none"
    std::string note;
    Transcript transcript;
};

/// Writes a 16kHz 16-bit mono PCM WAV extracted from any audio/video file (ready for whisper.cpp / ASR).
bool write_pcm_16k_mono_wav(const std::string& media_path, const std::string& wav_out_path, double max_seconds = 600.0);

/// Runs offline speech-to-text transcription (cache -> sidecar .srt/.vtt -> whisper.cpp CLI -> optional C++ VAD fallback).
AsrTranscribeResult transcribe_media_offline(const std::string& file_path, const AsrOptions& opts = {});

/// Maps a Transcript onto `project.captions.overrides` aligned with timeline clips referencing `asset_id`.
/// Returns number of caption cues written to the timeline.
int apply_transcript_to_captions(
    Project& project,
    const std::string& asset_id,
    const Transcript& transcript,
    int max_chars_per_line = 36,
    bool replace_existing = true
);

/// Local scene tagger (cached JSON + heuristic colour/sky/foliage/indoor/screen tags + optional external ONNX hook).
std::optional<SceneTags> get_or_create_scene_tags(
    const std::string& file_path,
    MediaKind kind,
    double duration,
    DecoderPool& decoders,
    bool compute_if_missing = true
);
void store_scene_tags_cache(const std::string& file_path, const SceneTags& tags);

// ============================================================================
// 5. Pure Local C++20 Silence / Breath Detection & Ripple Jump-Cutter (v1.1.0)
// ============================================================================

struct SilenceSpan {
    double start = 0.0;
    double end = 0.0;
    double duration = 0.0;
    double avg_db = -96.0;
};

struct SilenceCutOptions {
    std::string clip_id;
    std::string track_id;
    double threshold_db = -36.0;
    double min_silence_sec = 0.45;
    double padding_sec = 0.08;
    bool dry_run = false;
};

struct SilenceCutReport {
    bool dry_run = false;
    double threshold_db = -36.0;
    double min_silence_sec = 0.45;
    double padding_sec = 0.08;
    int clips_processed = 0;
    int segments_removed = 0;
    double removed_seconds = 0.0;
    std::vector<SilenceSpan> silences;
};

/// Pure local 48kHz stereo interleaved PCM silence detector (20ms RMS window, 10ms hop).
std::vector<SilenceSpan> detect_silences_pcm(
    const std::vector<float>& stereo_48k,
    double threshold_db = -36.0,
    double min_silence_sec = 0.45,
    double padding_sec = 0.08,
    int sample_rate = 48000
);

/// Detects and optionally ripple-cuts silent pauses across target clip(s)/track/project.
/// Preserves A/V sync via paired link_ids, shifts downstream unlocked clips, and skips locked tracks.
SilenceCutReport remove_silences_in_project(
    Project& project,
    const SilenceCutOptions& opts = {},
    const std::unordered_map<std::string, std::vector<float>>* predecoded_pcm = nullptr
);

} // namespace openeditroom
