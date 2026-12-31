// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <string>
#include <vector>

namespace directcut {

struct SpeakerEmbeddingSegment {
    std::vector<float> embedding;
    double duration_sec = 0.0;
};

struct SpeakerEmbeddingResult {
    bool ok = false;
    bool executed = false;
    std::string status = "speaker_model_unavailable";
    std::string model_id;
    std::string error;
    std::vector<float> embedding;
    double evaluable_seconds = 0.0;
};

struct SpeakerSimilarityResult {
    std::string status = "not_observable";
    double similarity = 0.0;
    double evaluable_seconds = 0.0;
    std::string error;
};

SpeakerSimilarityResult evaluate_speaker_segments(
    const std::vector<SpeakerEmbeddingSegment>& reference,
    const std::vector<SpeakerEmbeddingSegment>& candidate,
    double pass_threshold = 0.5);

SpeakerEmbeddingResult extract_speaker_embedding_16k(
    const std::vector<float>& samples,
    int sample_rate = 16000,
    const std::string& explicit_model_path = "");

SpeakerSimilarityResult compare_speaker_audio(
    const std::string& reference_path,
    const std::string& candidate_path,
    double max_seconds = 60.0);

} // namespace directcut
