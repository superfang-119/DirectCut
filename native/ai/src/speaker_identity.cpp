// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/speaker_identity.hpp"

#include <algorithm>
#include <cmath>
#include <string>

#include "directcut/ai_engine.hpp"
#include "directcut/identity_metrics.hpp"

namespace directcut {
namespace {

std::vector<float> aggregate_segments(
    const std::vector<SpeakerEmbeddingSegment>& segments,
    double& evaluable_seconds) {
    evaluable_seconds = 0.0;
    std::vector<float> aggregate;
    for (const auto& segment : segments) {
        if (segment.duration_sec < 0.5 || segment.embedding.empty()) continue;
        if (aggregate.empty()) aggregate.resize(segment.embedding.size(), 0.0f);
        if (aggregate.size() != segment.embedding.size()) continue;
        for (size_t i = 0; i < aggregate.size(); ++i) {
            aggregate[i] += static_cast<float>(segment.embedding[i] * segment.duration_sec);
        }
        evaluable_seconds += segment.duration_sec;
    }
    if (evaluable_seconds < 1.0) {
        evaluable_seconds = 0.0;
        return {};
    }
    double norm = 0.0;
    for (const float value : aggregate) norm += static_cast<double>(value) * value;
    if (norm <= 1e-12) return {};
    const double inverse = 1.0 / std::sqrt(norm);
    for (float& value : aggregate) value = static_cast<float>(value * inverse);
    return aggregate;
}

} // namespace

SpeakerSimilarityResult evaluate_speaker_segments(
    const std::vector<SpeakerEmbeddingSegment>& reference,
    const std::vector<SpeakerEmbeddingSegment>& candidate,
    double pass_threshold) {
    SpeakerSimilarityResult out;
    double reference_seconds = 0.0;
    double candidate_seconds = 0.0;
    const auto ref_embedding = aggregate_segments(reference, reference_seconds);
    const auto candidate_embedding = aggregate_segments(candidate, candidate_seconds);
    if (ref_embedding.empty() || candidate_embedding.empty()) return out;
    out.evaluable_seconds = reference_seconds + candidate_seconds;
    out.similarity = identity_cosine_similarity(ref_embedding, candidate_embedding);
    out.status = out.similarity >= pass_threshold ? "pass" : "warning";
    return out;
}

SpeakerEmbeddingResult extract_speaker_embedding_16k(
    const std::vector<float>& samples,
    int sample_rate,
    const std::string& explicit_model_path) {
    SpeakerEmbeddingResult out;
    if (sample_rate != 16000) {
        out.status = "unsupported_sample_rate";
        out.error = "Speaker embedding requires 16kHz mono samples";
        return out;
    }
    int active_frames = 0;
    constexpr int kWindow = 320;
    for (size_t offset = 0; offset + kWindow <= samples.size(); offset += kWindow) {
        double energy = 0.0;
        for (size_t i = offset; i < offset + kWindow; ++i) energy += static_cast<double>(samples[i]) * samples[i];
        if (std::sqrt(energy / kWindow) > 0.0005) ++active_frames;
    }
    out.evaluable_seconds = static_cast<double>(active_frames) * kWindow / sample_rate;
    if (out.evaluable_seconds < 1.0) {
        out.status = "not_observable";
        out.error = "At least one second of voiced audio is required";
        return out;
    }
    std::string model_id;
    const std::string model_path = explicit_model_path.empty()
        ? resolve_active_model_path("speaker_embedding_onnx", &model_id) : explicit_model_path;
    if (model_path.empty()) {
        out.error = "No active speaker_embedding_onnx model";
        return out;
    }
    out.model_id = model_id;
    if (!run_speaker_embedding_onnx(samples.data(), samples.size(), model_path, out.embedding, out.executed)) {
        out.status = "speaker_embedding_failed";
        out.error = "Speaker Fbank or ONNX inference failed";
        return out;
    }
    out.ok = true;
    out.status = "pass";
    return out;
}

SpeakerSimilarityResult compare_speaker_audio(
    const std::string& reference_path,
    const std::string& candidate_path,
    double max_seconds) {
    const auto reference_samples = decode_audio_mono(reference_path, 16000, max_seconds);
    const auto candidate_samples = decode_audio_mono(candidate_path, 16000, max_seconds);
    if (reference_samples.empty() || candidate_samples.empty()) {
        return {"not_observable", 0.0, 0.0, "Unable to decode reference or candidate audio"};
    }
    const auto reference = extract_speaker_embedding_16k(reference_samples);
    if (!reference.ok) return {reference.status, 0.0, reference.evaluable_seconds, reference.error};
    const auto candidate = extract_speaker_embedding_16k(candidate_samples);
    if (!candidate.ok) return {candidate.status, 0.0, candidate.evaluable_seconds, candidate.error};
    return evaluate_speaker_segments({
        SpeakerEmbeddingSegment{reference.embedding, reference.evaluable_seconds}
    }, {
        SpeakerEmbeddingSegment{candidate.embedding, candidate.evaluable_seconds}
    });
}

} // namespace directcut
