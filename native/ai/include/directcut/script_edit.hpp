#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/ai_engine.hpp"
#include "directcut/types.hpp"

namespace directcut {

// ============================================================================
// Shared Linked A/V Ripple Cut Primitive (True Video + Linked Audio Dual-Track)
// ============================================================================

struct ClipCutRange {
    std::string clip_id;
    double timeline_start = 0.0;
    double timeline_end = 0.0;
    std::string reason;
};

struct LinkedCutResult {
    int segments_cut = 0;
    int clips_modified = 0;
    double removed_seconds = 0.0;
};

/// Atomically cuts timeline intervals across each target clip AND all of its `link_id` linked peers
/// (e.g., Video + Audio linked pairs), applying right-to-left safe splitting and downstream ripple shift.
/// Skips locked tracks and preserves A/V sync.
LinkedCutResult ripple_cut_linked_ranges(
    Project& project,
    const std::vector<ClipCutRange>& ranges
);

// ============================================================================
// #73 script_edit — Frame-Free `timeline.md` Read / Plan / Apply Engine
// ============================================================================

struct ScriptWordRef {
    size_t word_index = 0;
    std::string text;
    std::optional<std::string> speaker;
    double source_start = 0.0;
    double source_end = 0.0;
    double timeline_start = 0.0;
    double timeline_end = 0.0;
};

struct ScriptSentenceBlock {
    int sentence_num = 0;   // [s1], [s2], ...
    int clip_num = 0;       // owning [cN]
    std::string clip_id;
    std::string speaker;
    std::string text;
    double timeline_start = 0.0;
    double timeline_end = 0.0;
    std::vector<ScriptWordRef> words;
    std::string word_fingerprint; // djb2 hex of normalized token sequence
};

struct ScriptSilenceMarker {
    int clip_num = 0;
    std::string clip_id;
    int after_sentence_num = 0; // 0 if leading silence before first sentence in clip
    double timeline_start = 0.0;
    double timeline_end = 0.0;
    double duration = 0.0;
};

struct ScriptClipBlock {
    int clip_num = 0;       // [c1], [c2], ...
    std::string clip_id;
    std::vector<std::string> linked_clip_ids;
    std::string asset_id;
    std::string name;
    std::string track_name;
    double timeline_start = 0.0;
    double timeline_end = 0.0;
    bool has_transcript = false;
};

struct ScriptReadResult {
    std::string markdown;
    std::string script_stamp; // 8-char lowercase hex djb2 optimistic lock
    std::vector<ScriptClipBlock> clips;
    std::vector<ScriptSentenceBlock> sentences;
    std::vector<ScriptSilenceMarker> silences;
};

struct ScriptEditOperation {
    std::string kind; // "delete_clip" | "delete_sentence" | "delete_words" | "delete_silence" | "shorten_silence" | "reorder_clips"
    std::string target;
    double start = 0.0;
    double end = 0.0;
    double removed_sec = 0.0;
    std::string detail;
};

struct ScriptEditPlan {
    bool ok = false;
    bool stale = false;
    bool tampered = false;
    std::string error;
    std::string current_stamp;
    std::string provided_stamp;
    double cut_pad_sec = 0.04;
    bool reordered = false;
    std::vector<int> kept_clip_order; // ordered [cN] numbers if reordered
    std::vector<ClipCutRange> cut_ranges;
    std::vector<ScriptEditOperation> operations;
    int removed_clips = 0;
    int removed_sentences = 0;
    int removed_words = 0;
    int removed_silences = 0;
    double estimated_removed_sec = 0.0;
    std::string summary;
};

/// Exports a clean, frame-number-free `timeline.md` representation of the project timeline
/// with `[cN]`, `[sN]`, `[silence=Xs]`, djb2 `script_stamp`, and per-sentence word fingerprints.
ScriptReadResult build_timeline_script_read(const Project& project);

/// Validates `script_stamp` (optimistic concurrency lock), verifies zero LLM word tampering,
/// and computes a deterministic, atomic Plan-First edit plan from edited `timeline.md`.
ScriptEditPlan plan_timeline_script_edit(
    const Project& project,
    const std::string& edited_markdown,
    const std::string& expected_stamp = "",
    double cut_pad_sec = 0.04
);

/// Atomically applies a validated `ScriptEditPlan` to `project` (Video + linked Audio dual-track).
LinkedCutResult apply_timeline_script_edit(
    Project& project,
    const ScriptEditPlan& plan
);

// ============================================================================
// #74 transcript_edit — Word-Level Text-Based Editing Engine
// ============================================================================

struct TimelineWordItem {
    std::string word_id; // stable id: "w_<clipIdx>_<wordIdx>"
    std::string clip_id;
    std::vector<std::string> linked_clip_ids;
    std::string asset_id;
    std::string text;
    std::optional<std::string> speaker;
    double source_start = 0.0;
    double source_end = 0.0;
    double timeline_start = 0.0;
    double timeline_end = 0.0;
    bool is_filler = false;
    double gap_after_sec = 0.0;
};

struct TranscriptEditResult {
    bool ok = true;
    bool dry_run = false;
    std::string action;
    std::string mode;
    std::string vad_backend = "energy_fallback";
    int words_targeted = 0;
    int segments_cut = 0;
    int clips_modified = 0;
    double removed_seconds = 0.0;
    std::vector<std::string> matched_word_ids;
    std::vector<ClipCutRange> cut_ranges;
};

/// Extracts all timeline-mapped transcript words for `clip_id_filter` (empty = all timeline clips, A/V linked deduplicated).
std::vector<TimelineWordItem> extract_timeline_words(
    const Project& project,
    const std::string& clip_id_filter = ""
);

/// Identifies English & Chinese filler word IDs (`um/uh/er/like/you know/那个/就是/然后/呃/嗯`, etc.).
std::vector<std::string> detect_filler_word_ids(
    const std::vector<TimelineWordItem>& words,
    const std::vector<std::string>& languages = {}
);

/// Deletes specified `word_ids` from the timeline with bidirectional breath padding `cut_pad_sec`,
/// cutting both Video and `link_id`-linked Audio tracks atomically.
TranscriptEditResult delete_timeline_words(
    Project& project,
    const std::vector<std::string>& word_ids,
    const std::string& clip_id_filter = "",
    double cut_pad_sec = 0.04,
    bool dry_run = false
);

/// Compresses inter-word / audio pauses using 4 presets ("tight" | "natural" | "broadcast" | "custom"),
/// cutting both Video and `link_id`-linked Audio tracks atomically.
TranscriptEditResult compress_timeline_silences(
    Project& project,
    const std::string& clip_id_filter = "",
    const std::string& mode = "natural",
    std::optional<double> max_pause_sec = std::nullopt,
    std::optional<double> min_pause_sec = std::nullopt,
    double cut_pad_sec = 0.04,
    bool dry_run = false
);

} // namespace directcut
