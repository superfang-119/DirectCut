// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cstddef>
#include <string>
#include <vector>

#include "directcut/ai_engine.hpp"

namespace directcut {

struct IdentityReferenceEmbedding {
    std::string character_id;
    std::vector<float> embedding;
    std::vector<float> appearance_embedding;
};

struct FaceIdentitySample {
    double time_sec = 0.0;
    FaceBox box;
    std::vector<float> embedding;
    std::string observability = "front";
    std::vector<float> appearance_embedding;
};

struct FaceCharacterAssignment {
    size_t face_index = 0;
    std::string character_id;
    double similarity = -1.0;
    bool ambiguous = false;
};

double identity_cosine_similarity(
    const std::vector<float>& a,
    const std::vector<float>& b);

double identity_percentile(
    std::vector<double> values,
    double quantile);

std::vector<FaceCharacterAssignment> assign_faces_to_characters(
    const std::vector<FaceIdentitySample>& faces,
    const std::vector<IdentityReferenceEmbedding>& references,
    double minimum_similarity,
    double ambiguity_margin);

} // namespace directcut
