// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/character_identity_audit.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <set>

#include "directstudio/studio_character_consistency.hpp"
#include "directstudio/tela_runtime.hpp"

namespace directstudio {
namespace {

double score_from_similarity(double similarity, const CharacterIdentityAuditOptions& options) {
    if (similarity <= 0.0) return 0.0;
    if (similarity < options.warning_threshold) {
        return std::clamp(50.0 * similarity / std::max(1e-6, options.warning_threshold), 0.0, 50.0);
    }
    const double normalized = (similarity - options.warning_threshold) /
        std::max(1e-6, options.pass_threshold - options.warning_threshold);
    return std::clamp(50.0 + normalized * 50.0, 0.0, 100.0);
}

bool largest_face_embedding(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    const std::vector<directcut::FaceBox>& boxes,
    const std::string& model_path,
    std::vector<float>& embedding,
    bool& executed) {
    std::vector<directcut::FaceBox> ordered = boxes;
    std::sort(ordered.begin(), ordered.end(), [](const auto& a, const auto& b) {
        return a.w * a.h > b.w * b.h;
    });
    executed = false;
    for (const auto& face : ordered) {
        if (!face.has_landmarks || face.w < 0.04 || face.h < 0.04) continue;
        bool face_executed = false;
        if (directcut::run_sface_identity_onnx(rgba, width, height, face, model_path, embedding, face_executed)) {
            executed = face_executed;
            return true;
        }
    }
    return false;
}

std::vector<float> compute_appearance_embedding(
    const directcut::VideoFrameRGBA& frame,
    const directcut::FaceBox& face,
    const std::string& vision_model) {
    const int left = std::max(0, static_cast<int>(std::floor((face.x - face.w * 0.8) * frame.width)));
    const int right = std::min(static_cast<int>(frame.width), static_cast<int>(std::ceil((face.x + face.w * 1.8) * frame.width)));
    const int top = std::max(0, static_cast<int>(std::floor((face.y - face.h * 0.15) * frame.height)));
    const int bottom = std::min(static_cast<int>(frame.height), static_cast<int>(std::ceil((face.y + face.h * 4.0) * frame.height)));
    if (right - left < 32 || bottom - top < 32) return {};
    std::vector<uint8_t> crop(static_cast<size_t>(right - left) * (bottom - top) * 4);
    for (int y = top; y < bottom; ++y) {
        const size_t src = (static_cast<size_t>(y) * frame.width + left) * 4;
        const size_t dst = static_cast<size_t>(y - top) * (right - left) * 4;
        std::copy_n(frame.rgba.data() + src, static_cast<size_t>(right - left) * 4, crop.data() + dst);
    }
    std::vector<float> embedding;
    std::vector<std::pair<std::string, double>> tags;
    bool executed = false;
    if (!directcut::run_clip_vision_onnx(crop.data(), static_cast<uint32_t>(right - left),
                                         static_cast<uint32_t>(bottom - top), vision_model,
                                         embedding, tags, executed) || !executed) return {};
    return embedding;
}

} // namespace

CharacterIdentityAudit evaluate_identity_samples(
    const std::vector<directcut::FaceIdentitySample>& faces,
    const std::vector<directcut::IdentityReferenceEmbedding>& references,
    int decoded_frames,
    const CharacterIdentityAuditOptions& options) {
    CharacterIdentityAudit out;
    out.model_available = true;
    out.model_id = "deterministic";
    out.decoded_frames = std::max(0, decoded_frames);
    std::map<double, std::vector<directcut::FaceIdentitySample>> faces_by_time;
    for (const auto& face : faces) faces_by_time[face.time_sec].push_back(face);
    std::map<std::string, std::vector<double>> by_character;
    std::map<std::string, std::vector<double>> by_wardrobe;
    std::map<std::string, std::string> observability;
    std::map<std::string, bool> ambiguous_by_character;
    std::set<double> evaluated_times;
    bool ambiguous = false;
    bool any_assignment = false;
    for (const auto& [time, frame_faces] : faces_by_time) {
        const auto assignments = directcut::assign_faces_to_characters(
            frame_faces, references, options.warning_threshold, options.ambiguity_margin);
        if (!assignments.empty()) evaluated_times.insert(time);
        for (const auto& assignment : assignments) {
            if (assignment.face_index >= frame_faces.size()) continue;
            any_assignment = true;
            by_character[assignment.character_id].push_back(assignment.similarity);
            observability[assignment.character_id] = frame_faces[assignment.face_index].observability;
            const auto& appearance = frame_faces[assignment.face_index].appearance_embedding;
            if (!appearance.empty()) {
                double best_appearance = -1.0;
                for (const auto& reference : references) {
                    if (reference.character_id != assignment.character_id || reference.appearance_embedding.empty()) continue;
                    best_appearance = std::max(best_appearance,
                        directcut::identity_cosine_similarity(appearance, reference.appearance_embedding));
                }
                if (best_appearance >= 0.0) by_wardrobe[assignment.character_id].push_back(best_appearance);
            }
            ambiguous_by_character[assignment.character_id] = ambiguous_by_character[assignment.character_id] || assignment.ambiguous;
            ambiguous = ambiguous || assignment.ambiguous;
        }
    }

    std::set<std::string> expected;
    for (const auto& reference : references) expected.insert(reference.character_id);
    std::vector<double> track_medians;
    std::vector<double> wardrobe_scores;
    for (const auto& character_id : expected) {
        CharacterIdentityTrack track;
        track.character_id = character_id;
        const auto found = by_character.find(character_id);
        if (found != by_character.end() && !found->second.empty()) {
            track.sample_count = static_cast<int>(found->second.size());
            track.face_identity_median = directcut::identity_percentile(found->second, 0.5);
            track.face_identity_p10 = directcut::identity_percentile(found->second, 0.1);
            track.coverage = out.decoded_frames > 0
                ? std::clamp(static_cast<double>(track.sample_count) / out.decoded_frames, 0.0, 1.0) : 0.0;
            track.observability = observability[character_id].empty() ? "front" : observability[character_id];
            track_medians.push_back(track.face_identity_median);
        } else {
            out.findings.push_back({{"code", "identity_not_observable"}, {"characterId", character_id}});
        }
        const auto wardrobe = by_wardrobe.find(character_id);
        if (wardrobe != by_wardrobe.end() && !wardrobe->second.empty()) {
            track.wardrobe_score = std::clamp(directcut::identity_percentile(wardrobe->second, 0.5) * 100.0, 0.0, 100.0);
            track.wardrobe_method = "dino_clip";
            wardrobe_scores.push_back(track.wardrobe_score);
        }
        if (options.manual_wardrobe_score >= 0.0) {
            track.wardrobe_score = std::clamp(options.manual_wardrobe_score, 0.0, 100.0);
            track.wardrobe_method = "manual";
        }
        track.ambiguous = ambiguous_by_character[character_id];
        out.tracks.push_back(std::move(track));
    }
    out.coverage = out.decoded_frames > 0
        ? std::clamp(static_cast<double>(evaluated_times.size()) / out.decoded_frames, 0.0, 1.0) : 0.0;
    out.wardrobe_score = wardrobe_scores.empty() ? 0.0 : directcut::identity_percentile(wardrobe_scores, 0.5);
    out.wardrobe_method = wardrobe_scores.empty() ? "unavailable" : "dino_clip";
    if (options.manual_wardrobe_score >= 0.0) {
        out.wardrobe_score = std::clamp(options.manual_wardrobe_score, 0.0, 100.0);
        out.wardrobe_method = "manual";
    }
    out.identity_score = track_medians.empty() ? 0.0
        : score_from_similarity(directcut::identity_percentile(track_medians, 0.5), options);

    if (references.empty() || !any_assignment) out.status = "not_observable";
    else if (ambiguous) out.status = "ambiguous_cast";
    else {
        const bool weak = std::any_of(out.tracks.begin(), out.tracks.end(), [&](const auto& track) {
            return track.sample_count > 0 &&
                (track.face_identity_median < options.pass_threshold || track.face_identity_p10 < options.warning_threshold);
        });
        out.status = weak ? "warning" : "pass";
    }
    return out;
}

CharacterIdentityAudit audit_take_character_identity(
    const StudioShot& shot,
    const ShotTake& take,
    const StudioProject& project,
    const CharacterIdentityAuditOptions& options) {
    CharacterIdentityAudit unavailable;
    unavailable.consistency_source = "default";
    const std::string face_model = directcut::resolve_active_model_path("face_onnx");
    std::string model_id;
    const std::string identity_model = directcut::resolve_active_model_path("identity_onnx", &model_id);
    const std::string vision_model = directcut::resolve_active_model_path("vision_onnx");
    if (face_model.empty() || identity_model.empty()) {
        unavailable.status = "identity_model_unavailable";
        unavailable.findings.push_back({{"code", "identity_model_unavailable"}});
        return unavailable;
    }

    directcut::DecoderPool decoders(2);
    std::vector<directcut::IdentityReferenceEmbedding> references;
    const auto bindings = resolve_character_bindings(shot, project);
    for (const auto& binding : bindings) {
        for (const auto& ref : binding.refs) {
            if (ref.role == "refmod" || ref.role == "audio") continue;
            const auto* asset = project.find_asset(ref.asset_id);
            if (!asset || asset->file_path.empty()) continue;
            std::shared_ptr<const directcut::VideoFrameRGBA> frame;
            if (!decoders.decode_frame_shared(asset->file_path, 0.0, 640, frame) || !frame || frame->rgba.empty()) continue;
            std::vector<directcut::FaceBox> boxes;
            bool detector_executed = false;
            if (!directcut::detect_faces_onnx_yunet(frame->rgba.data(), frame->width, frame->height, face_model, boxes, detector_executed)) continue;
            std::vector<float> embedding;
            bool identity_executed = false;
            if (largest_face_embedding(frame->rgba.data(), frame->width, frame->height, boxes, identity_model, embedding, identity_executed)) {
                std::vector<float> appearance;
                if (!vision_model.empty() && !boxes.empty()) {
                    const auto largest = std::max_element(boxes.begin(), boxes.end(), [](const auto& a, const auto& b) {
                        return a.w * a.h < b.w * b.h;
                    });
                    appearance = compute_appearance_embedding(*frame, *largest, vision_model);
                }
                references.push_back({binding.character_id, std::move(embedding), std::move(appearance)});
            }
        }
    }

    if (references.empty()) {
        auto result = evaluate_identity_samples({}, {}, 0, options);
        result.model_id = model_id;
        result.findings.push_back({{"code", "identity_reference_unavailable"}});
        if (vision_model.empty()) result.findings.push_back({{"code", "wardrobe_model_unavailable"}});
        return result;
    }

    std::vector<double> times;
    double duration = take.duration_sec;
    if (duration <= 0.0) {
        const auto probe = probe_media_file(take.output_path, false);
        if (probe.ok) duration = probe.duration_sec;
    }
    const int max_frames = std::max(3, options.max_frames);
    if (shot.mode == ShotMode::Image || duration <= 0.0) {
        times.push_back(0.0);
    } else {
        times = {0.0, duration * 0.5, std::max(0.0, duration - 0.04)};
        const auto analysis = directcut::analyze_clip_file(take.output_path, directcut::MediaKind::Video, decoders, true);
        if (analysis.has_value()) {
            std::vector<directcut::ClipSample> moving = analysis->samples;
            std::sort(moving.begin(), moving.end(), [](const auto& a, const auto& b) { return a.motion > b.motion; });
            for (const auto& sample : moving) {
                if (times.size() >= static_cast<size_t>(max_frames)) break;
                const double time = std::clamp(sample.time, 0.0, duration);
                const bool duplicate = std::any_of(times.begin(), times.end(), [&](double value) { return std::abs(value - time) < 0.04; });
                if (!duplicate) times.push_back(time);
            }
        }
        for (size_t i = 1; times.size() < static_cast<size_t>(max_frames) && i < 16; ++i) {
            const double time = duration * static_cast<double>(i) / 16.0;
            const bool duplicate = std::any_of(times.begin(), times.end(), [&](double value) { return std::abs(value - time) < 0.04; });
            if (!duplicate) times.push_back(time);
        }
    }

    std::vector<directcut::FaceIdentitySample> faces;
    int decoded_frames = 0;
    for (const double time : times) {
        std::shared_ptr<const directcut::VideoFrameRGBA> frame;
        if (!decoders.decode_frame_shared(take.output_path, time, 640, frame) || !frame || frame->rgba.empty()) continue;
        ++decoded_frames;
        std::vector<directcut::FaceBox> boxes;
        bool detector_executed = false;
        if (!directcut::detect_faces_onnx_yunet(frame->rgba.data(), frame->width, frame->height, face_model, boxes, detector_executed)) continue;
        for (const auto& box : boxes) {
            if (!box.has_landmarks || box.w < 0.04 || box.h < 0.04) continue;
            const double left_eye_x = box.landmarks[0];
            const double right_eye_x = box.landmarks[2];
            const double nose_x = box.landmarks[4];
            const double eye_distance = std::abs(right_eye_x - left_eye_x);
            const double nose_offset = std::abs(nose_x - (left_eye_x + right_eye_x) * 0.5);
            const std::string observability = eye_distance > 1e-6 && nose_offset / eye_distance > 0.35 ? "profile" : "front";
            std::vector<float> embedding;
            bool identity_executed = false;
            if (directcut::run_sface_identity_onnx(frame->rgba.data(), frame->width, frame->height, box, identity_model, embedding, identity_executed)) {
                directcut::FaceIdentitySample sample{time, box, std::move(embedding), observability};
                if (!vision_model.empty()) sample.appearance_embedding = compute_appearance_embedding(*frame, box, vision_model);
                faces.push_back(std::move(sample));
            }
        }
    }

    auto result = evaluate_identity_samples(faces, references, decoded_frames, options);
    result.model_id = model_id;
    if (vision_model.empty()) result.findings.push_back({{"code", "wardrobe_model_unavailable"}});
    if (faces.empty() && decoded_frames > 0) {
        result.findings.push_back({{"code", "no_evaluable_face"}, {"decodedFrames", decoded_frames}});
    }
    return result;
}

nlohmann::json to_json(const CharacterIdentityTrack& track) {
    return {
        {"characterId", track.character_id},
        {"faceIdentityMedian", track.face_identity_median},
        {"faceIdentityP10", track.face_identity_p10},
        {"coverage", track.coverage},
        {"sampleCount", track.sample_count},
        {"observability", track.observability},
        {"wardrobeScore", track.wardrobe_score},
        {"wardrobeMethod", track.wardrobe_method},
        {"ambiguous", track.ambiguous}
    };
}

nlohmann::json to_json(const CharacterIdentityAudit& audit) {
    nlohmann::json tracks = nlohmann::json::array();
    for (const auto& track : audit.tracks) tracks.push_back(to_json(track));
    return {
        {"status", audit.status},
        {"consistencySource", audit.consistency_source},
        {"modelId", audit.model_id},
        {"modelAvailable", audit.model_available},
        {"coverage", audit.coverage},
        {"identityScore", audit.identity_score},
        {"wardrobeScore", audit.wardrobe_score},
        {"wardrobeMethod", audit.wardrobe_method},
        {"decodedFrames", audit.decoded_frames},
        {"tracks", std::move(tracks)},
        {"findings", audit.findings}
    };
}

} // namespace directstudio
