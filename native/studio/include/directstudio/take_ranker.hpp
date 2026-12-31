// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstddef>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directstudio/studio_types.hpp"

namespace directstudio {

/// Adaptive weights for the 6D take quality auto-ranker.
struct RankWeights {
    double words = 4.0;
    double cuts = 2.0;
    double consistency = 2.0;
    double frames = 1.5;
    double motion = 1.5;
    double sharpness = 1.0;
};

/// Contiguous artifact-free window extracted from a rendered take.
struct CleanStretch {
    double in_sec = 0.0;
    double out_sec = 0.0;
    double duration_sec = 0.0;
    bool trimmed_artifact = false;
    std::string reason;
};

/// Detected frozen (near-static) time range inside a video take.
struct FrozenStretch {
    double start_sec = 0.0;
    double end_sec = 0.0;
};

/// 6-dimensional take score breakdown (each axis in [0, 100]).
struct TakeScoreBreakdown {
    double words = 100.0;
    double cuts = 100.0;
    double frames = 100.0;
    double motion = 100.0;
    double sharpness = 100.0;
    double consistency = 100.0;
    double total_weighted = 100.0;
};

/// Complete ranking output for a single take.
struct TakeRankResult {
    std::string take_id;
    std::string output_path;
    TakeScoreBreakdown scores;
    CleanStretch clean_stretch;
    std::vector<double> unexpected_cuts_sec;
    std::vector<FrozenStretch> frozen_stretches;
    std::vector<std::string> defects;
    bool used_ffmpeg = false;
    bool fallback_stats = false;
    std::string note;
    std::string consistency_source = "default";
};

/// Structured defect item used by memory-backed anti-loop review.
struct ReviewIssue {
    std::string kind;
    std::string severity = "warning"; // "error" | "warning"
    std::string message;
};

/// Decision output from memory-backed anti-loop review.
struct ReviewMemoryResult {
    bool recurring = false;
    std::vector<std::string> recurring_kinds;
    std::string recommended_strategy = "revise_prompt";
    CleanStretch clean_stretch;
    size_t history_count = 0;
    nlohmann::json updated_history = nlohmann::json::array();
};

/// Returns the default persistent path for adaptive rank weights:
/// `%APPDATA%\DirectCut\engines\rank-weights.json` (POSIX `~/.config/DirectCut/engines/rank-weights.json`),
/// overridable via `DIRECTCUT_RANK_WEIGHTS_PATH`.
std::string default_rank_weights_path();

/// Loads rank weights from disk (returns defaults if missing or invalid).
RankWeights load_rank_weights(const std::string& weights_path = {});

/// Atomically persists rank weights JSON to disk.
bool save_rank_weights(const RankWeights& weights, const std::string& weights_path = {});

/// Computes the weighted average score in [0, 100] from the 6 axes.
double compute_weighted_take_score(const TakeScoreBreakdown& scores, const RankWeights& weights);

/// Scores a single take across the 6 dimensions and extracts its longest CleanStretch.
/// Optional `hints` may provide precomputed metrics for headless evaluation or tests
/// (e.g. transcriptMatch, audioRmsDb, silentPeakDb, frameDiffs, sampleFps, sharpnessVar,
/// consistencyScore, durationSec, defects).
TakeRankResult score_take(
    const StudioShot& shot,
    const ShotTake& take,
    const RankWeights& weights = {},
    const nlohmann::json& hints = nlohmann::json::object());

/// Scores and sorts takes of `shot` (all takes when `take_ids` is empty) by `total_weighted` descending.
std::vector<TakeRankResult> rank_shot_takes(
    const StudioShot& shot,
    const std::vector<std::string>& take_ids = {},
    const RankWeights& weights = {},
    const nlohmann::json& hints_by_take = nlohmann::json::object());

/// Updates adaptive weights by comparing the picked take's 6 scores against the mean of `others`:
/// `w_i = clamp(w_i + 0.08 * clamp(delta_i / 25.0, -1.0, 1.0), 0.5, 6.0)`.
RankWeights record_pick_and_update_weights(
    const TakeScoreBreakdown& picked,
    const std::vector<TakeScoreBreakdown>& others,
    const std::string& weights_path = {});

/// Evaluates new review issues against `shot.extra_fields["reviewHistory"]`.
/// If the same issue kind recurs after a prior `revise_prompt` round, marks `recurring = true`
/// and upgrades the strategy to `use_clean_stretch` (>= 1.5s), `split_action`, or `change_reference`.
/// Appends the new round to `shot.extra_fields["reviewHistory"]` (capped at the last 12 entries).
ReviewMemoryResult evaluate_review_memory(
    StudioShot& shot,
    const std::vector<ReviewIssue>& new_issues,
    const CleanStretch& clean_stretch = {},
    const std::string& strategy_hint = "revise_prompt");

/// Builds a bounded, dry-run-first repair plan. Attempts above max_attempts return retry_budget_exhausted without operations.
nlohmann::json build_review_repair_plan(
    const StudioShot& shot,
    const StudioProject& project,
    const ReviewMemoryResult& review,
    int max_attempts = 2);

nlohmann::json to_json(const RankWeights& w);
RankWeights rank_weights_from_json(const nlohmann::json& j);
nlohmann::json to_json(const CleanStretch& cs);
CleanStretch clean_stretch_from_json(const nlohmann::json& j);
nlohmann::json to_json(const FrozenStretch& fs);
nlohmann::json to_json(const TakeScoreBreakdown& s);
TakeScoreBreakdown take_score_breakdown_from_json(const nlohmann::json& j);
nlohmann::json to_json(const TakeRankResult& r);
nlohmann::json to_json(const ReviewIssue& iss);
std::vector<ReviewIssue> review_issues_from_json(const nlohmann::json& arr);
nlohmann::json to_json(const ReviewMemoryResult& r);

} // namespace directstudio
