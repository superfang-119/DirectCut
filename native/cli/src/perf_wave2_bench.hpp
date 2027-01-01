// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

#include "directcut/capcut_import.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"
#include "directcut/types.hpp"
#include "directcut/video_enhance_stabilize.hpp"

namespace directcut_perf_wave2 {

inline int run_wave2_bench() {
    using namespace directcut;
    namespace fs = std::filesystem;

    std::cout << "=== DirectCut v3.0 Wave-2 Performance Benchmark (--bench-wave2) ===\n";

    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_w2_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    const std::string mp4_1080_4s = path_to_generic_utf8(tmp_dir / "src_1080_4s.mp4");
    const std::string mp4_1080_20s = path_to_generic_utf8(tmp_dir / "src_1080_20s.mp4");
    generate_synthetic_test_mp4(mp4_1080_4s, 1920, 1080, 30.0, 4.0, 440.0);
    generate_synthetic_test_mp4(mp4_1080_20s, 1920, 1080, 30.0, 20.0, 440.0);

    // ---- Battlefield D1 & D2: Large CapCut Draft (600 clips + 500 transitions + 200 effects) ----
    const fs::path cc_in_dir = tmp_dir / "capcut_large_in";
    const fs::path cc_out_dir = tmp_dir / "capcut_large_out";
    fs::create_directories(cc_in_dir, ec);

    {
        constexpr int kClips = 600;
        constexpr int kTrans = 500;
        constexpr int kFx = 200;
        nlohmann::json videos = nlohmann::json::array();
        nlohmann::json transitions = nlohmann::json::array();
        nlohmann::json speeds = nlohmann::json::array();
        nlohmann::json video_effects = nlohmann::json::array();
        nlohmann::json v_segs = nlohmann::json::array();
        nlohmann::json fx_segs = nlohmann::json::array();

        for (int i = 0; i < kClips; ++i) {
            const std::string mid = "mat_v_" + std::to_string(i);
            const std::string spid = "mat_sp_" + std::to_string(i);
            videos.push_back({
                {"id", mid}, {"local_material_id", "loc_" + std::to_string(i)},
                {"path", mp4_1080_4s}, {"type", "video"}, {"width", 1920}, {"height", 1080},
                {"duration", 4000000LL}, {"material_name", "clip_" + std::to_string(i) + ".mp4"}
            });
            speeds.push_back({{"id", spid}, {"speed", 1.0}, {"type", "speed"}});

            nlohmann::json extra_refs = nlohmann::json::array({spid});
            if (i < kTrans && i + 1 < kClips) {
                const std::string tid = "mat_tr_" + std::to_string(i);
                transitions.push_back({
                    {"id", tid}, {"name", "Dissolve"}, {"effect_id", "6724846004274729480"},
                    {"resource_id", "6724846004274729480"}, {"duration", 500000LL}, {"type", "transition"}
                });
                extra_refs.push_back(tid);
            }
            v_segs.push_back({
                {"id", "seg_v_" + std::to_string(i)},
                {"material_id", mid},
                {"extra_material_refs", std::move(extra_refs)},
                {"source_timerange", {{"start", 0LL}, {"duration", 1000000LL}}},
                {"target_timerange", {{"start", static_cast<int64_t>(i) * 1000000LL}, {"duration", 1000000LL}}},
                {"speed", 1.0}, {"volume", 1.0}, {"visible", true},
                {"clip", {{"alpha", 1.0}, {"flip", {{"horizontal", false}, {"vertical", false}}},
                          {"rotation", 0.0}, {"scale", {{"x", 1.0}, {"y", 1.0}}},
                          {"transform", {{"x", 0.0}, {"y", 0.0}}}}}
            });
        }
        for (int i = 0; i < kFx; ++i) {
            const std::string eid = "mat_fx_" + std::to_string(i);
            video_effects.push_back({
                {"id", eid}, {"effect_id", "7583016187584417032"}, {"resource_id", "7583016187584417032"},
                {"name", "VHS Horror"}, {"apply_target_type", 2}, {"value", 0.5}, {"type", "video_effect"}
            });
            fx_segs.push_back({
                {"id", "seg_fx_" + std::to_string(i)},
                {"material_id", eid},
                {"target_timerange", {{"start", static_cast<int64_t>(i * 3) * 1000000LL}, {"duration", 2000000LL}}},
                {"visible", true}
            });
        }
        nlohmann::json draft = {
            {"id", "large-bench-draft"},
            {"name", "Large CapCut Bench 600"},
            {"fps", 30.0},
            {"duration", static_cast<int64_t>(kClips) * 1000000LL},
            {"platform", {{"app_id", 359289}, {"app_source", "cc"}, {"os", "windows"}}},
            {"canvas_config", {{"width", 1920}, {"height", 1080}, {"ratio", "16:9"}}},
            {"materials", {
                {"videos", std::move(videos)},
                {"audios", nlohmann::json::array()},
                {"texts", nlohmann::json::array()},
                {"transitions", std::move(transitions)},
                {"speeds", std::move(speeds)},
                {"video_effects", std::move(video_effects)},
                {"effects", nlohmann::json::array()}
            }},
            {"tracks", nlohmann::json::array({
                {{"id", "trk_v1"}, {"type", "video"}, {"attribute", 0}, {"flag", 0}, {"segments", std::move(v_segs)}},
                {{"id", "trk_fx1"}, {"type", "effect"}, {"attribute", 0}, {"flag", 0}, {"segments", std::move(fx_segs)}}
            })}
        };
        std::ofstream ofs(cc_in_dir / "draft_content.json", std::ios::binary);
        ofs << draft.dump();
    }

    const auto d1_t0 = std::chrono::steady_clock::now();
    CapCutImportResult imported = import_capcut_project(path_to_generic_utf8(cc_in_dir));
    const double d1_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - d1_t0).count();
    size_t d1_trans_cnt = 0, d1_fx_cnt = 0;
    for (const auto& c : imported.document.project.clips) {
        if (c.transition_in.has_value()) ++d1_trans_cnt;
        if (c.fx_stack.has_value()) d1_fx_cnt += c.fx_stack->size();
    }

    CapCutExportOptions exp_opt;
    exp_opt.output_path = path_to_generic_utf8(cc_out_dir);
    exp_opt.verify_roundtrip = true;
    const auto d2_t0 = std::chrono::steady_clock::now();
    CapCutExportResult exported = export_capcut_project(imported.document.project, exp_opt);
    const double d2_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - d2_t0).count();

    // ---- Battlefield E1: 1080p 120f Video Stabilization LK Optical Flow Analysis ----
    const auto e1_t0 = std::chrono::steady_clock::now();
    StabilizeCacheData stab = stabilize_analyze_video(mp4_1080_4s, false, 480);
    const double e1_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - e1_t0).count();

    // ---- Battlefield E2: 1080p 20s Export QA (Video + Audio BS.1770 + Forensics) ----
    ExportQaOptions qa_opt;
    qa_opt.path = mp4_1080_20s;
    qa_opt.expected_width = 1920;
    qa_opt.expected_height = 1080;
    qa_opt.expected_fps = 30.0;
    qa_opt.enable_forensics = true;
    const auto e2_t0 = std::chrono::steady_clock::now();
    ExportQaReport qa = verify_export_qa_file(qa_opt);
    const double e2_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - e2_t0).count();

    // ---- Battlefield E3: 1080p 20s Filmstrip 48-Frame JPEG Extraction ----
    std::vector<double> strip_times;
    strip_times.reserve(48);
    for (int i = 0; i < 48; ++i) strip_times.push_back(0.2 + static_cast<double>(i) * (19.4 / 47.0));
    const auto e3_t0 = std::chrono::steady_clock::now();
    const auto jpegs = extract_filmstrip_jpegs(mp4_1080_20s, strip_times, 160, 6);
    const double e3_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - e3_t0).count();
    size_t e3_valid = 0;
    for (const auto& j : jpegs) if (!j.empty()) ++e3_valid;

    std::cout << std::fixed << std::setprecision(2);
    std::cout << "[D1] CapCut Import 600c : total=" << d1_ms << " ms, clips=" << imported.document.project.clips.size()
              << ", trans=" << d1_trans_cnt << ", fx=" << d1_fx_cnt << "\n";
    std::cout << "[D2] CapCut Export 600c : total=" << d2_ms << " ms, ok=" << (exported.ok ? 1 : 0)
              << ", err=" << exported.error << "\n";
    std::cout << "[E1] Stabilize 1080p 4s : total=" << e1_ms << " ms, frames=" << stab.motions.size()
              << ", fps=" << (e1_ms > 0.1 ? (stab.motions.size() * 1000.0 / e1_ms) : 0.0) << "\n";
    std::cout << "[E2] Export QA 1080p 20s: total=" << e2_ms << " ms, sampled=" << qa.sampled_frames
              << ", score=" << qa.score << ", lufs=" << qa.integrated_lufs.value_or(-99.0) << "\n";
    std::cout << "[E3] Filmstrip 48f 1080p: total=" << e3_ms << " ms, valid=" << e3_valid << "/48"
              << ", ms/f=" << (e3_ms / 48.0) << "\n";
    std::cout << "=== WAVE-2 BENCH DONE ===\n";

    fs::remove_all(tmp_dir, ec);
    return 0;
}

} // namespace directcut_perf_wave2
