// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/identity_metrics.hpp"

#include <algorithm>
#include <cmath>
#include <set>

namespace directcut {

double identity_cosine_similarity(
    const std::vector<float>& a,
    const std::vector<float>& b) {
    if (a.empty() || a.size() != b.size()) return 0.0;
    double dot = 0.0;
    double norm_a = 0.0;
    double norm_b = 0.0;
    for (size_t i = 0; i < a.size(); ++i) {
        dot += static_cast<double>(a[i]) * b[i];
        norm_a += static_cast<double>(a[i]) * a[i];
        norm_b += static_cast<double>(b[i]) * b[i];
    }
    if (norm_a <= 1e-12 || norm_b <= 1e-12) return 0.0;
    return dot / std::sqrt(norm_a * norm_b);
}

double identity_percentile(std::vector<double> values, double quantile) {
    if (values.empty()) return 0.0;
    std::sort(values.begin(), values.end());
    const double q = std::clamp(quantile, 0.0, 1.0);
    const double index = q * static_cast<double>(values.size() - 1);
    const size_t lower = static_cast<size_t>(index);
    const size_t upper = std::min(values.size() - 1, lower + 1);
    const double fraction = index - static_cast<double>(lower);
    return values[lower] + (values[upper] - values[lower]) * fraction;
}

std::vector<FaceCharacterAssignment> assign_faces_to_characters(
    const std::vector<FaceIdentitySample>& faces,
    const std::vector<IdentityReferenceEmbedding>& references,
    double minimum_similarity,
    double ambiguity_margin) {
    struct Candidate {
        size_t face_index = 0;
        std::string character_id;
        double similarity = -1.0;
        double best_similarity = -1.0;
        double second_similarity = -1.0;
    };
    std::vector<Candidate> candidates;
    std::vector<double> best(faces.size(), -1.0);
    std::vector<double> second(faces.size(), -1.0);
    for (size_t face_index = 0; face_index < faces.size(); ++face_index) {
        if (faces[face_index].observability == "not_observable") continue;
        for (const auto& reference : references) {
            if (reference.character_id.empty()) continue;
            const double similarity = identity_cosine_similarity(faces[face_index].embedding, reference.embedding);
            Candidate candidate{face_index, reference.character_id, similarity, -1.0, -1.0};
            if (similarity > best[face_index]) {
                second[face_index] = best[face_index];
                best[face_index] = similarity;
            } else if (similarity > second[face_index]) {
                second[face_index] = similarity;
            }
            candidates.push_back(std::move(candidate));
        }
    }
    for (auto& candidate : candidates) {
        candidate.best_similarity = best[candidate.face_index];
        candidate.second_similarity = second[candidate.face_index];
    }
    std::sort(candidates.begin(), candidates.end(), [](const auto& a, const auto& b) {
        if (std::abs(a.similarity - b.similarity) > 1e-12) return a.similarity > b.similarity;
        if (a.face_index != b.face_index) return a.face_index < b.face_index;
        return a.character_id < b.character_id;
    });

    std::vector<FaceCharacterAssignment> assignments;
    std::set<size_t> used_faces;
    std::set<std::string> used_characters;
    for (const auto& candidate : candidates) {
        if (candidate.similarity < minimum_similarity) continue;
        if (used_faces.count(candidate.face_index) || used_characters.count(candidate.character_id)) continue;
        used_faces.insert(candidate.face_index);
        used_characters.insert(candidate.character_id);
        const bool ambiguous = candidate.best_similarity - candidate.second_similarity < ambiguity_margin ||
            candidate.best_similarity - candidate.similarity > ambiguity_margin;
        assignments.push_back(FaceCharacterAssignment{
            candidate.face_index, candidate.character_id, candidate.similarity, ambiguous
        });
    }
    std::sort(assignments.begin(), assignments.end(), [](const auto& a, const auto& b) {
        return a.face_index < b.face_index;
    });
    return assignments;
}

} // namespace directcut
