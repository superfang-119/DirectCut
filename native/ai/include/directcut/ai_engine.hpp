#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "directcut/media_engine.hpp"
#include "directcut/types.hpp"

namespace directcut {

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

struct FaceBox {
    double x = 0.0;     // normalized [0..1]
    double y = 0.0;
    double w = 0.0;
    double h = 0.0;
    double score = 0.0;
};

struct ClipSample {
    double time = 0.0;
    double luma = 0.0;       // [0..1]
    double sharpness = 0.0;  // 4-neighbor Laplacian variance
    double motion = 0.0;     // frame-to-frame mean abs luma diff [0..1]
    double color = 0.0;      // Hasler-Suesstrunk colourfulness [0..1.5]
    int faces = 0;           // detected prominent faces
    std::vector<FaceBox> face_boxes; // normalized face boxes when ONNX YuNet executes
    std::optional<double> aesthetic; // [-1..1] optional model score
    std::optional<bool> utility;     // true if screenshot/document-like
    bool onnx_executed = false;      // true if real OrtSession::Run executed for this sample
};

struct ClipAnalysis {
    double duration = 0.0;
    std::optional<int64_t> created_epoch_sec;
    std::vector<ClipSample> samples;
    bool onnx_executed = false;
    std::string model_source;
};

struct ClipMoment {
    double start = 0.0;
    double end = 0.0;
    double score = 0.0;
    int faces = 0;
};

/// Lightweight multi-scale YCbCr skin-tone + facial feature contrast detector (0 external deps; complemented by optional ONNX YuNet).
int detect_faces_rgba(const uint8_t* rgba, uint32_t width, uint32_t height);

/// Returns true if an optional local ONNX Runtime dynamic library (`DIRECTCUT_ONNXRUNTIME_DLL`, legacy `OPENEDITROOM_ONNXRUNTIME_DLL`) is loadable at runtime.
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

struct Transcript;

/// Snaps a candidate source cut timestamp away from active transcript speech words to the nearest
/// inter-sentence pause / silence boundary (within `max_shift_sec`), preventing mid-word speech cuts.
double snap_cut_avoid_speech_midword(
    double target_sec,
    const Transcript& transcript,
    double clip_duration,
    double max_shift_sec = 0.75
);

/// Multi-slot free-combination recipe for LocalRecipe / AutoPlanner orchestration.
struct AutoEditRecipe {
    std::string style;        // e.g. "vlog", "cinematic", "fast", "calm", "documentary"
    std::string look;         // e.g. "Film print", "Warm film", "Golden hour", ...
    bool beat_sync = true;
    bool captions = false;
    bool sfx = false;
    double target_seconds = 0.0;
};

// ============================================================================
// 4. Local Transcripts, Scene Tags, Media Notes & Contact Sheet / Frame Encoding
// ============================================================================

struct TranscriptWord {
    double start = 0.0;
    double end = 0.0;
    std::string text;
    std::optional<std::string> speaker;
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

/// Cache root directory (`%LOCALAPPDATA%/DirectCut` on Windows, `~/.cache/DirectCut` on POSIX).
std::string ai_cache_root();
std::string fnv1a_cache_key(const std::string& file_path);
std::string base64_encode(const uint8_t* data, size_t len);

/// Draws a crisp high-contrast semi-opaque badge label (5x7 bitmap font, 2x scale) onto an RGBA8 canvas.
void draw_badge_label_rgba(
    std::vector<uint8_t>& canvas,
    uint32_t canvas_w,
    uint32_t canvas_h,
    uint32_t bx,
    uint32_t by,
    const std::string& label
);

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
    std::string vad_backend = "energy_fallback"; // "silero_onnx" | "energy_fallback"
    std::string note;
    std::string model_used;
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
    std::string vad_backend = "energy_fallback"; // "silero_onnx" | "energy_fallback"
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

// ============================================================================
// 6. Unified Local AI Model Registry & Inference Router (v1.5.0)
// ============================================================================

struct BuiltinModelSpec {
    std::string id;
    std::string kind;        // "whisper" | "face_onnx" | "vision_onnx" | "aesthetic_onnx" | "vad_onnx"
    std::string filename;
    std::string display_name;
    std::string hf_path;     // relative path under huggingface.co / hf-mirror.com
    uint64_t approx_bytes = 0;
    bool recommended = false;
};

struct InstalledModelEntry {
    std::string id;
    std::string kind;
    std::string filename;
    std::string path;
    uint64_t bytes = 0;
    std::string sha256;
    std::string installed_at;
};

struct ModelRegistrySnapshot {
    int version = 1;
    std::string models_dir;
    std::string registry_path;
    std::string mirror = "official"; // "official" | "hf-mirror"
    std::unordered_map<std::string, std::string> active; // kind -> model id
    std::unordered_map<std::string, InstalledModelEntry> installed; // id -> entry
};

struct ModelOperationResult {
    bool ok = false;
    std::string error;
    std::string model_id;
    std::string path;
    std::string sha256;
    uint64_t bytes = 0;
    std::string url;
};

struct OnnxRuntimeStatus {
    bool available = false;
    std::string path;
    int api_version = 0;
    std::string version_string;
};

struct OnnxFloatTensor {
    std::string name;
    std::vector<int64_t> shape;
    std::vector<float> data;
};

struct OnnxRunResult {
    bool ok = false;
    bool executed = false;
    std::string error;
    std::vector<OnnxFloatTensor> outputs;
};

/// Returns dynamic ONNX Runtime availability, resolved DLL/SO path, and negotiated C API version.
OnnxRuntimeStatus get_onnx_runtime_status();

/// Overrides the runtime ONNX Runtime library path (e.g. chosen in desktop Settings -> Models).
void set_onnx_runtime_dll_override(const std::string& dll_path);

/// Builds a self-contained valid ONNX IR v7 / Opset 13 model computing y = Relu(x * 2.0 + 1.0) on float32[1,4].
std::vector<uint8_t> build_minimal_test_onnx_model_bytes();

/// Executes a real OrtSession::Run inference on an ONNX file using dynamic C ABI bindings (0 compile deps).
OnnxRunResult run_onnx_model_file_float(
    const std::string& model_path,
    const std::vector<OnnxFloatTensor>& inputs
);

/// Executes a real OrtSession::Run inference from an in-memory ONNX protobuf buffer.
OnnxRunResult run_onnx_model_bytes_float(
    const std::vector<uint8_t>& model_bytes,
    const std::vector<OnnxFloatTensor>& inputs
);

/// Runs YuNet (`onnx-yunet-face`) 320x240 BGR NCHW real OrtSession::Run + multi-scale anchor decode + NMS.
bool detect_faces_onnx_yunet(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<FaceBox>& out_boxes,
    bool& out_executed
);

/// Runs CLIP ViT-B/32 (`onnx-clip-vit-b32-visual`) 224x224 normalized RGB NCHW OrtSession::Run -> L2-norm embedding + scene tags.
bool run_clip_vision_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::string& model_path,
    std::vector<float>& out_embedding,
    std::vector<std::pair<std::string, double>>& out_tags,
    bool& out_executed
);

/// Runs Aesthetic MLP (`onnx-aesthetic-v2`) OrtSession::Run -> aesthetic score in [-1..1].
bool score_aesthetic_onnx(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::vector<float>& optional_clip_embedding,
    const std::string& model_path,
    double& out_score_neg1_to_1,
    bool& out_executed
);

struct VisionModelRoutingInfo {
    std::string model_used;     // active model id or "builtin_cv"
    std::string model_source;   // "onnx_runtime" | "registered_model_fallback_cv" | "builtin_cv"
    std::string face_model;
    std::string vision_model;
    std::string aesthetic_model;
    bool onnx_runtime_loaded = false;
    OnnxRuntimeStatus onnx_runtime;
};

/// Returns `<ai_cache_root>/Models` (auto-created).
std::string models_cache_dir();

/// Builds a self-contained valid ONNX IR v7 / Opset 13 Silero-VAD v5-compatible test model
/// (inputs: input[1,512], state[2,1,128], sr[1] -> outputs: output[1,1], stateN[2,1,128]).
std::vector<uint8_t> build_minimal_test_vad_onnx_model_bytes();

struct SileroVadResult {
    bool ok = false;
    bool executed = false; // true iff real Silero-VAD ONNX OrtSession::Run ran
    std::string backend = "energy_fallback"; // "silero_onnx" | "energy_fallback"
    std::string model_path;
    std::string note;
    int sample_rate = 16000;
    int frame_samples = 512;
    std::vector<float> frame_probs;
    std::vector<std::pair<double, double>> speech_spans;
};

/// Runs Silero-VAD ONNX (512-sample frames + recurrent hidden state) on 16kHz mono PCM,
/// with graceful zero-crash fallback to energy VAD when ONNX Runtime or `silero-vad` is unavailable.
SileroVadResult run_silero_vad_onnx(
    const std::vector<float>& samples_16k,
    int sample_rate = 16000,
    double speech_threshold = 0.5,
    double min_speech_sec = 0.20,
    double min_silence_sec = 0.25,
    const std::string& explicit_model_path = ""
);

/// Computes lowercase hex SHA-256 digest of an in-memory byte buffer.
std::string compute_bytes_sha256_hex(const uint8_t* data, size_t len);

/// Computes lowercase hex SHA-256 digest of a local file (streaming 64KB chunks, zero external deps).
std::string compute_file_sha256_hex(const std::string& file_path);

/// Returns the 8 built-in model specs shared 1:1 with the desktop UI ModelManager.
const std::vector<BuiltinModelSpec>& builtin_model_catalog();

/// Finds a built-in spec by id (returns nullptr if unknown).
const BuiltinModelSpec* find_builtin_model_spec(const std::string& model_id);

/// Reads `<ai_cache_root>/Models/registry.json` (and reconciles missing files on disk cleanly).
ModelRegistrySnapshot load_model_registry();

/// Atomically writes `<ai_cache_root>/Models/registry.json`.
bool save_model_registry(const ModelRegistrySnapshot& snap);

/// Returns the verified on-disk path of the currently active model for `kind` ("whisper", "face_onnx", "vision_onnx", "aesthetic_onnx"), or empty string.
std::string resolve_active_model_path(const std::string& kind, std::string* out_model_id = nullptr);

/// Registers an existing local `.bin`/`.onnx` file into the registry under `model_id` (optionally copying into Models/ dir).
ModelOperationResult register_local_model(
    const std::string& model_id,
    const std::string& local_file_path,
    bool copy_into_models_dir = false,
    bool activate = true
);

/// Sets an installed model as active for its kind.
ModelOperationResult activate_installed_model(const std::string& model_id);

/// Deletes an installed model entry (and optionally removes its file if located inside Models/ dir).
ModelOperationResult delete_installed_model(const std::string& model_id, bool remove_file = true);

/// Persists the preferred HuggingFace download mirror ("official" | "hf-mirror") in shared `registry.json`.
ModelOperationResult set_model_registry_mirror(const std::string& mirror);

/// Downloads a built-in model to `<Models>/<filename>` via safe curl subprocess (honors `DIRECTCUT_MODEL_BASE_URL` / legacy `OPENEDITROOM_MODEL_BASE_URL`
/// and `mirror`; empty mirror falls back to the persisted mirror in `registry.json`), verifies optional SHA-256,
/// cleans `.part` on failure, and registers into `registry.json`.
ModelOperationResult download_builtin_model(
    const std::string& model_id,
    const std::string& mirror = "",
    const std::string& expected_sha256 = "",
    bool activate = true
);

/// Probes registered active ONNX vision/face/aesthetic models and optional ONNX Runtime session capability.
VisionModelRoutingInfo probe_vision_model_routing();

} // namespace directcut
