// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/identity_metrics.hpp"
#include "directstudio/studio_types.hpp"

namespace directstudio {

struct CharacterIdentityAuditOptions {
    int max_frames = 8;
    double pass_threshold = 0.363;
    double warning_threshold = 0.20;
    double ambiguity_margin = 0.03;
    double manual_wardrobe_score = -1.0;
};

struct CharacterIdentityTrack {
    std::string character_id;
    double face_identity_median = 0.0;
    double face_identity_p10 = 0.0;
    double coverage = 0.0;
    int sample_count = 0;
    std::string observability = "not_observable";
    double wardrobe_score = 0.0;
    std::string wardrobe_method = "unavailable";
    bool ambiguous = false;
};

struct CharacterIdentityAudit {
    std::string status = "not_observable";
    std::string consistency_source = "identity_embedding";
    std::string model_id;
    bool model_available = false;
    double coverage = 0.0;
    double identity_score = 0.0;
    double wardrobe_score = 0.0;
    std::string wardrobe_method = "unavailable";
    int decoded_frames = 0;
    std::vector<CharacterIdentityTrack> tracks;
    nlohmann::json findings = nlohmann::json::array();
};

CharacterIdentityAudit evaluate_identity_samples(
    const std::vector<directcut::FaceIdentitySample>& faces,
    const std::vector<directcut::IdentityReferenceEmbedding>& references,
    int decoded_frames,
    const CharacterIdentityAuditOptions& options = {});

CharacterIdentityAudit audit_take_character_identity(
    const StudioShot& shot,
    const ShotTake& take,
    const StudioProject& project,
    const CharacterIdentityAuditOptions& options = {});

nlohmann::json to_json(const CharacterIdentityAudit& audit);
nlohmann::json to_json(const CharacterIdentityTrack& track);

} // namespace directstudio
