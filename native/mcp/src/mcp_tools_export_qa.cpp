// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "mcp_internal.hpp"
#include "directcut/export_qa_v31.hpp"

#include <algorithm>
#include <cmath>
#include <iomanip>
#include <sstream>

namespace directcut {

using namespace mcp_detail;

namespace {

void qa_blit_fit(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    uint32_t ox, uint32_t oy, uint32_t cw, uint32_t ch,
    const uint8_t* src, uint32_t sw, uint32_t sh
) {
    if (!src || sw == 0 || sh == 0 || cw == 0 || ch == 0) return;
    for (uint32_t y = 0; y < ch && (oy + y) < dh; ++y) {
        const uint32_t sy = std::min(sh - 1u, static_cast<uint32_t>((static_cast<uint64_t>(y) * sh) / ch));
        const uint8_t* srow = src + static_cast<size_t>(sy) * sw * 4u;
        uint8_t* drow = dst.data() + (static_cast<size_t>(oy + y) * dw + ox) * 4u;
        for (uint32_t x = 0; x < cw && (ox + x) < dw; ++x) {
            const uint32_t sx = std::min(sw - 1u, static_cast<uint32_t>((static_cast<uint64_t>(x) * sw) / cw));
            const uint8_t* sp = srow + static_cast<size_t>(sx) * 4u;
            uint8_t* dp = drow + static_cast<size_t>(x) * 4u;
            dp[0] = sp[0]; dp[1] = sp[1]; dp[2] = sp[2]; dp[3] = 255;
        }
    }
}

} // namespace

nlohmann::json McpEngine::handle_verify_export_qa_locked(const nlohmann::json& args, const Project& p) {
    ExportQaOptions qopts;
    qopts.path = trim_str(args.value("path", ""));
    if (qopts.path.empty()) throw ToolError("path is required for verify_export_qa.");
    if (args.contains("expected_width") && args["expected_width"].is_number_integer()) {
        qopts.expected_width = args["expected_width"].get<int>();
    }
    if (args.contains("expected_height") && args["expected_height"].is_number_integer()) {
        qopts.expected_height = args["expected_height"].get<int>();
    }
    if (auto ef = opt_num(args, "expected_fps")) qopts.expected_fps = *ef;
    if (auto tl = opt_num(args, "target_lufs")) qopts.target_lufs = *tl;
    const std::string raw_profile = to_lower(trim_str(args.value("profile", "live_action")));
    if (!raw_profile.empty()) {
        if (raw_profile != "live_action" && raw_profile != "3d_explainer" &&
            raw_profile != "animation" && raw_profile != "infographic") {
            throw ToolError("profile must be live_action, 3d_explainer, animation or infographic.");
        }
        qopts.profile = raw_profile;
    }
    const bool non_live = (qopts.profile != "live_action");
    if (auto ms = opt_num(args, "max_static_shot_sec")) {
        qopts.max_static_shot_sec = *ms;
    } else if (non_live) {
        qopts.max_static_shot_sec = 12.0; // Allow deliberate slow camera glides & diagram holds in 3D/animation/infographic
    }
    if (auto ox = opt_num(args, "overexposure_luma_pct")) {
        qopts.overexposure_luma_pct = *ox;
    } else if (qopts.profile == "3d_explainer" || qopts.profile == "infographic") {
        qopts.overexposure_luma_pct = 45.0; // Bright cyclorama/studio/whiteboard backgrounds are intentional
    }
    if (auto sj = opt_num(args, "subtitle_jump_ratio")) qopts.subtitle_jump_ratio = *sj;
    if (args.contains("cut_times") && args["cut_times"].is_array()) {
        for (const auto& tv : args["cut_times"]) {
            if (tv.is_number()) qopts.cut_times.push_back(tv.get<double>());
        }
    }
    qopts.include_cut_contact_sheet = args.value("include_cut_contact_sheet", false);
    qopts.enable_forensics = args.value("enable_forensics", true);
    if (auto sc = opt_num(args, "skin_clip_max_pct")) qopts.skin_clip_max_pct = *sc;
    if (auto og = opt_num(args, "oil_gap_max")) qopts.oil_gap_max = *og;
    if (auto cd = opt_num(args, "cut_color_drift_threshold")) qopts.cut_color_drift_threshold = *cd;
    if (qopts.enable_forensics) {
        const std::string face_onnx_path = resolve_active_model_path("face_onnx");
        if (!face_onnx_path.empty() && onnx_runtime_available()) {
            qopts.face_detector = [face_onnx_path](const uint8_t* rgba, uint32_t w, uint32_t h) {
                std::vector<std::array<double, 4>> out;
                std::vector<FaceBox> boxes;
                bool exec_ok = false;
                if (detect_faces_onnx_yunet(rgba, w, h, face_onnx_path, boxes, exec_ok) && exec_ok) {
                    out.reserve(boxes.size());
                    for (const auto& fb : boxes) out.push_back({fb.x, fb.y, fb.w, fb.h});
                }
                return out;
            };
        }
    }

    auto rep = verify_export_qa_file(qopts);
    if (!rep.ok) throw ToolError(rep.error);

    // v3.1.0 DC-F38 acoustic head/tail redlines, caption bounds audit & 8-frame midpoint QA contact sheet
    ExportQaV31Options v31_opts;
    if (auto mos = opt_num(args, "max_opening_silence_ms")) v31_opts.max_opening_silence_ms = std::max(0.0, *mos);
    v31_opts.check_tail_clip = args.value("check_tail_clip", true);
    v31_opts.check_caption_bounds = args.value("check_caption_bounds", true);
    v31_opts.include_caption_midpoint_sheet = args.value("include_caption_midpoint_sheet", false);
    v31_opts.caption_midpoint_sheet_path = trim_str(args.value("caption_midpoint_sheet_path", ""));
    v31_opts.safe_zone_overlay = parse_safe_zone_overlay(trim_str(args.value("safe_zone_overlay", "none")));
    v31_opts.srt_path = trim_str(args.value("srt_path", ""));
    v31_opts.reference_script = trim_str(args.value("reference_script", ""));
    if (p.captions.has_value() && !p.captions->overrides.empty()) {
        std::ostringstream fb_ss;
        const auto cues_fb = collect_project_export_cues(p, true);
        for (const auto& c : cues_fb) {
            if (fb_ss.tellp() > 0) fb_ss << ' ';
            fb_ss << c.text;
        }
        v31_opts.fallback_caption_text = fb_ss.str();
    }
    v31_opts.png_encoder = [](const uint8_t* rgba, uint32_t w, uint32_t h) {
        return encode_rgba_to_png(rgba, w, h);
    };
    if (args.contains("caption_midpoints") && args["caption_midpoints"].is_array()) {
        for (const auto& tv : args["caption_midpoints"]) {
            if (tv.is_number()) v31_opts.caption_midpoints.push_back(tv.get<double>());
        }
    } else if (p.captions.has_value() && !p.captions->overrides.empty()) {
        const auto cues = collect_project_export_cues(p, true);
        for (const auto& c : cues) v31_opts.caption_midpoints.push_back(0.5 * (c.start + c.end));
    }
    const auto v31 = run_export_qa_v31_extensions(qopts, v31_opts, rep);

    auto segs_json = [](const std::vector<ExportQaSegment>& segs) {
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& s : segs) {
            arr.push_back({{"start", round3(s.start)}, {"end", round3(s.end)}, {"duration", round3(s.duration)}});
        }
        return arr;
    };
    nlohmann::json jumps_j = nlohmann::json::array();
    for (const auto& j : rep.subtitle_y_jumps) {
        jumps_j.push_back({
            {"time", round3(j.time_sec)}, {"prev_y_norm", round3(j.prev_y_norm)},
            {"cur_y_norm", round3(j.cur_y_norm)}, {"delta_y_norm", round3(j.delta_y_norm)}, {"delta_px", j.delta_px}
        });
    }

    nlohmann::json issues_j = nlohmann::json::array();
    nlohmann::json repair_patches_j = nlohmann::json::array();
    for (const auto& iss : rep.issues) {
        nlohmann::json ij = {{"severity", iss.severity}, {"code", iss.code}, {"message", iss.message}};
        if (iss.time_sec >= 0.0) ij["time"] = round3(iss.time_sec);
        issues_j.push_back(std::move(ij));

        std::string tool_hint = "project_health_check";
        nlohmann::json args_hint = nlohmann::json::object();
        if (iss.code == "BLACK_FRAMES") {
            tool_hint = "close_gaps";
            args_hint = {{"track", "V1"}, {"at", round3(std::max(0.0, iss.time_sec))}};
        } else if (iss.code == "FREEZE_FRAMES") {
            tool_hint = "trim_clip";
            args_hint = {{"at", round3(std::max(0.0, iss.time_sec))}, {"note", "Trim held/frozen tail or insert B-roll"}};
        } else if (iss.code == "STATIC_SHOT_TOO_LONG") {
            tool_hint = "set_transform";
            args_hint = {{"time", round3(std::max(0.0, iss.time_sec))}, {"scale", 1.12}, {"move", "inOut"}};
        } else if (iss.code == "OVEREXPOSED_FRAMES") {
            tool_hint = "set_grade";
            args_hint = {{"time", round3(std::max(0.0, iss.time_sec))}, {"highlights", -0.25}, {"exposure", -0.20}};
        } else if (iss.code == "SKIN_CLIP_HIGH" || iss.code == "OIL_GLARE_HIGH") {
            tool_hint = "set_grade";
            args_hint = {{"highlights", -0.28}, {"exposure", -0.14}};
        } else if (iss.code == "CUT_COLOR_DRIFT") {
            tool_hint = "set_grade";
            args_hint = {{"action", "match_color"}, {"time", round3(std::max(0.0, iss.time_sec))}};
        } else if (iss.code == "SUBTITLE_Y_JUMP" || iss.code == "EDGE_SAFE_TEXT" || iss.code == "CAPTION_MARGIN_CLIP" || iss.code == "CAPTION_UNEXPECTED_WRAP" || iss.code == "SRT_SCRIPT_MISMATCH") {
            tool_hint = "set_captions";
            args_hint = {{"position", 0.76}, {"max_chars_per_line", 42}};
        } else if (iss.code == "OPENING_SILENCE_EXCESSIVE") {
            tool_hint = "align_script_to_audio";
            args_hint = {{"auto_trim_edges", true}, {"pad_head_ms", 40}};
        } else if (iss.code == "TAIL_AUDIO_CLIPPED") {
            tool_hint = "set_audio";
            args_hint = {{"fade_out", 0.08}, {"note", "Extend tail pad by >=80ms or add short fade-out"}};
        } else if (iss.code == "AUDIO_CLIPPING" || iss.code == "LOUDNESS_DEVIATION") {
            tool_hint = "set_audio";
            args_hint = {{"target_lufs", qopts.target_lufs.value_or(-14.0)}, {"true_peak_ceiling_db", -1.3}};
        } else if (iss.code == "AUDIO_SILENCE") {
            tool_hint = "remove_silences";
            args_hint = {{"threshold_db", -38.0}, {"min_silence_sec", 0.5}};
        } else if (iss.code == "PARAM_MISMATCH") {
            tool_hint = "export";
            args_hint = {{"height", qopts.expected_height.value_or(rep.height)}, {"format", "mp4"}};
        }
        nlohmann::json pj = {
            {"issue_code", iss.code}, {"severity", iss.severity}, {"summary", iss.message},
            {"suggested_tool", tool_hint}, {"arguments_hint", args_hint}
        };
        if (iss.time_sec >= 0.0) pj["time"] = round3(iss.time_sec);
        repair_patches_j.push_back(std::move(pj));
    }

    nlohmann::json cut_drifts_j = nlohmann::json::array();
    for (const auto& cd : rep.forensics.cut_drifts) {
        cut_drifts_j.push_back({{"time", round3(cd.time_sec)}, {"rgb_drift", round3(cd.rgb_drift)}, {"luma_jump", round3(cd.luma_jump)}});
    }
    nlohmann::json forensics_j = {
        {"skin_clip_pct", round3(rep.forensics.skin_clip_pct)},
        {"skin_coverage_pct", round3(rep.forensics.skin_coverage_pct)},
        {"oil_gap", round3(rep.forensics.oil_gap)},
        {"freeze_ratio_pct", round3(rep.forensics.freeze_ratio_pct)},
        {"max_freeze_sec", round3(rep.forensics.max_freeze_sec)},
        {"cut_color_drift_max", round3(rep.forensics.cut_color_drift_max)},
        {"cut_luma_jump_max", round3(rep.forensics.cut_luma_jump_max)},
        {"luma_p5", round3(rep.forensics.luma_p5)},
        {"luma_p95", round3(rep.forensics.luma_p95)},
        {"sat_mean", round3(rep.forensics.sat_mean)},
        {"lip_motion_audio_corr", round3(rep.forensics.lip_motion_audio_corr)},
        {"lip_roi_face_frames", rep.forensics.lip_roi_face_frames},
        {"lip_sync_measured", rep.forensics.lip_sync_measured},
        {"cut_drifts", cut_drifts_j}
    };

    nlohmann::json out = {
        {"ok", true},
        {"passed", rep.passed},
        {"score", rep.score},
        {"profile", qopts.profile},
        {"safe_zone_overlay", v31.safe_zone_overlay},
        {"path", rep.path},
        {"opening_silence_ms", v31.opening_silence_measured ? nlohmann::json(v31.opening_silence_ms) : nlohmann::json(nullptr)},
        {"tail_clip_check", {
            {"checked", v31.tail_clip_checked},
            {"clipped", v31.tail_clipped},
            {"tail_end_dbfs", v31.tail_end_dbfs},
            {"tail_prev_dbfs", v31.tail_prev_dbfs}
        }},
        {"caption_bounds_audit", {
            {"checked", v31.caption_bounds_checked},
            {"margin_clip_frames", v31.caption_margin_clip_frames},
            {"unexpected_wrap_frames", v31.caption_unexpected_wrap_frames},
            {"max_detected_bands", v31.caption_max_detected_bands}
        }},
        {"metrics", {
            {"file_bytes", rep.file_bytes}, {"width", rep.width}, {"height", rep.height},
            {"fps", round3(rep.fps)}, {"duration_sec", round3(rep.duration_sec)},
            {"video_codec", rep.video_codec}, {"audio_codec", rep.audio_codec},
            {"has_video", rep.has_video}, {"has_audio", rep.has_audio},
            {"sampled_frames", rep.sampled_frames}, {"black_frames", rep.black_frames},
            {"overexposed_frames", rep.overexposed_frames}, {"peak_overexposure_pct", round3(rep.peak_overexposure_pct)},
            {"edge_safe_violations", rep.edge_safe_violations},
            {"opening_silence_ms", v31.opening_silence_measured ? nlohmann::json(v31.opening_silence_ms) : nlohmann::json(nullptr)},
            {"black_segments", segs_json(rep.black_segments)},
            {"freeze_segments", segs_json(rep.freeze_segments)},
            {"static_shot_segments", segs_json(rep.static_shot_segments)},
            {"overexposed_segments", segs_json(rep.overexposed_segments)},
            {"subtitle_y_jumps", jumps_j},
            {"silent_segments", segs_json(rep.silent_segments)},
            {"integrated_lufs", rep.integrated_lufs.has_value() ? nlohmann::json(std::round(*rep.integrated_lufs * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"true_peak_dbtp", rep.true_peak_dbtp.has_value() ? nlohmann::json(std::round(*rep.true_peak_dbtp * 100.0) / 100.0) : nlohmann::json(nullptr)},
            {"clipping_detected", rep.clipping_detected}
        }},
        {"forensics", forensics_j},
        {"issues", issues_j},
        {"repair_patches", repair_patches_j}
    };

    if (v31.midpoint_sheet_written) {
        out["caption_midpoint_sheet"] = {
            {"path", v31.midpoint_sheet_path},
            {"width", v31.midpoint_sheet_width},
            {"height", v31.midpoint_sheet_height},
            {"frames", v31.midpoint_sheet_times.size()},
            {"times", v31.midpoint_sheet_times},
            {"safe_zone_overlay", v31.safe_zone_overlay}
        };
    }

    if (v31.srt_audit.checked) {
        out["srt_script_audit"] = {
            {"checked", true},
            {"passed", v31.srt_audit.passed},
            {"source_used", v31.srt_audit.source_used},
            {"reference_word_count", v31.srt_audit.reference_word_count},
            {"srt_word_count", v31.srt_audit.srt_word_count},
            {"matched_words", v31.srt_audit.matched_words},
            {"match_ratio", v31.srt_audit.match_ratio},
            {"missing_words", v31.srt_audit.missing_words},
            {"extra_words", v31.srt_audit.extra_words},
            {"error", v31.srt_audit.error}
        };
    }

    if (qopts.include_cut_contact_sheet && !rep.cut_pairs.empty()) {
        constexpr uint32_t kGap = 4;
        const uint32_t cell_w = std::max<uint32_t>(160, rep.cut_pairs[0].before_frame.width);
        const uint32_t cell_h = std::max<uint32_t>(90, rep.cut_pairs[0].before_frame.height);
        const uint32_t rows = static_cast<uint32_t>(rep.cut_pairs.size());
        const uint32_t sheet_w = ((2u * cell_w + kGap) / 2u) * 2u;
        const uint32_t sheet_h = ((rows * cell_h + (rows > 0 ? (rows - 1u) * kGap : 0u)) / 2u) * 2u;
        std::vector<uint8_t> canvas(static_cast<size_t>(sheet_w) * sheet_h * 4u, 22);
        for (size_t i = 3; i < canvas.size(); i += 4) canvas[i] = 255;
        for (uint32_t r = 0; r < rows; ++r) {
            const auto& pair = rep.cut_pairs[r];
            const uint32_t cy = r * (cell_h + kGap);
            qa_blit_fit(canvas, sheet_w, sheet_h, 0, cy, cell_w, cell_h, pair.before_frame.rgba.data(), pair.before_frame.width, pair.before_frame.height);
            qa_blit_fit(canvas, sheet_w, sheet_h, cell_w + kGap, cy, cell_w, cell_h, pair.after_frame.rgba.data(), pair.after_frame.width, pair.after_frame.height);
        }
        const auto jpeg = encode_rgba_to_jpeg(canvas.data(), sheet_w, sheet_h, 5);
        if (!jpeg.empty()) {
            out["cut_contact_sheet"] = {{"width", sheet_w}, {"height", sheet_h}, {"pairs", rows}};
            return nlohmann::json::array({
                {{"type", "image"}, {"data", base64_encode(jpeg.data(), jpeg.size())}, {"mimeType", "image/jpeg"}},
                {{"type", "text"}, {"text", out.dump(2)}}
            });
        }
    }
    return json_content(out);
}

} // namespace directcut
