// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <string>
#include <tuple>
#include <vector>

#include "directcut/gpu_compositor.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"
#include "directcut/text_renderer.hpp"
#include "directcut/types.hpp"

namespace directcut_perf_wave1 {

inline std::tuple<double, double, double, double> summarize_ms(std::vector<double> vals) {
    if (vals.empty()) return {0.0, 0.0, 0.0, 0.0};
    const double sum = std::accumulate(vals.begin(), vals.end(), 0.0);
    const double avg = sum / static_cast<double>(vals.size());
    std::sort(vals.begin(), vals.end());
    const double p50 = vals[vals.size() / 2];
    const double p95 = vals[std::min(vals.size() - 1, (vals.size() * 95) / 100)];
    const double fps = avg > 1e-6 ? (1000.0 / avg) : 0.0;
    return {avg, p50, p95, fps};
}

inline uint64_t count_non_transparent_pixels(const std::vector<uint8_t>& rgba) {
    uint64_t cnt = 0;
    for (size_t i = 3; i < rgba.size(); i += 4) {
        if (rgba[i] > 10) ++cnt;
    }
    return cnt;
}

inline int run_wave1_bench(directcut::WgpuCompositor& gpu) {
    using namespace directcut;
    namespace fs = std::filesystem;

    std::cout << "=== DirectCut v3.0 Wave-1 Performance Benchmark (--bench-wave1) ===\n";
    std::cout << "GPU: " << gpu.summary().device_name << " | ready=" << (gpu.is_ready() ? "yes" : "no") << "\n";

    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_w1_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    const std::string mp4_4k_2s = path_to_generic_utf8(tmp_dir / "src_4k_2s.mp4");
    const std::string mp4_1080_5s = path_to_generic_utf8(tmp_dir / "src_1080_5s.mp4");
    const std::string out_1080_mp4 = path_to_generic_utf8(tmp_dir / "out_1080_dyn.mp4");
    const std::string out_4k_mp4 = path_to_generic_utf8(tmp_dir / "out_4k_dyn.mp4");

    generate_synthetic_test_mp4(mp4_4k_2s, 3840, 2160, 30.0, 2.5, 440.0);
    generate_synthetic_test_mp4(mp4_1080_5s, 1920, 1080, 30.0, 5.0, 440.0);

    // ---- Battlefield A1: 4K Reverse 20 frames (matching --bench [3]) ----
    std::vector<double> a1_ms;
    size_t a1_seeks = 0, a1_cache = 0;
    {
        VideoDecoderStream dec;
        if (dec.open(mp4_4k_2s, 3840, true)) {
            VideoFrameRGBA vf;
            for (int f = 24; f >= 5; --f) {
                const auto t0 = std::chrono::steady_clock::now();
                dec.decode_at(static_cast<double>(f) / 30.0, vf);
                a1_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            }
            a1_seeks = dec.seek_count();
            a1_cache = dec.cached_bytes();
        }
    }
    auto [a1_avg, a1_p50, a1_p95, a1_fps] = summarize_ms(a1_ms);

    // ---- Battlefield A2: 4K Long Reverse 55 frames (cross-GOP f=64..10) ----
    std::vector<double> a2_ms;
    size_t a2_seeks = 0, a2_cache = 0;
    {
        VideoDecoderStream dec;
        if (dec.open(mp4_4k_2s, 3840, true)) {
            VideoFrameRGBA vf;
            for (int f = 64; f >= 10; --f) {
                const auto t0 = std::chrono::steady_clock::now();
                dec.decode_at(static_cast<double>(f) / 30.0, vf);
                a2_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            }
            a2_seeks = dec.seek_count();
            a2_cache = dec.cached_bytes();
        }
    }
    auto [a2_avg, a2_p50, a2_p95, a2_fps] = summarize_ms(a2_ms);

    // ---- Battlefield B1: 4K Animated Title cold raster (30 frames across 3 animations) ----
    const std::string uniq_tag = generate_uuid().substr(0, 6);
    std::vector<double> b1_ms;
    uint64_t b1_ink = 0;
    const std::vector<std::string> anims = {"mask_reveal", "char_stagger", "blur_reveal"};
    for (size_t ai = 0; ai < anims.size(); ++ai) {
        TextStyle ts;
        ts.text = "DirectCut 4K Title " + uniq_tag + " #" + std::to_string(ai);
        ts.font_name = "Noto Sans SC";
        ts.bold = true;
        ts.size = 96.0;
        ts.x = 0.5;
        ts.y = 0.5;
        ts.color = RGBA::white();
        ts.outline = TextOutline{true, RGBA::black(), 5.0};
        ts.shadow = TextShadow{true, RGBA::black(), 0.72, 10.0, 4.0};
        ts.animation = anims[ai];
        ts.animation_duration = 1.0;
        for (int f = 0; f < 10; ++f) {
            const double t = 0.05 + static_cast<double>(f) * 0.085;
            const auto t0 = std::chrono::steady_clock::now();
            auto buf = render_text_layer_rgba_animated_shared(ts, 3840, 2160, t, 2.0);
            b1_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            if (buf && f == 5) b1_ink += count_non_transparent_pixels(*buf);
        }
    }
    auto [b1_avg, b1_p50, b1_p95, b1_fps] = summarize_ms(b1_ms);

    // ---- Battlefield B2: 4K Karaoke Word-Sweep Captions cold raster (30 frames) ----
    std::vector<double> b2_ms;
    uint64_t b2_ink = 0;
    {
        CaptionStyle cs;
        cs.preset = "default";
        cs.size = 56.0;
        cs.outline = true;
        cs.outline_width = 4.0;
        cs.pill_bg = true;
        cs.highlight = true;
        cs.motion = std::string("karaoke_pulse");

        ResolvedCaptionCue cue;
        cue.start = 0.0;
        cue.end = 3.0;
        cue.text = "DirectCut 4K Karaoke Speed Test " + uniq_tag;
        cue.words = {
            CaptionWord{0.0, 0.5, "DirectCut"},
            CaptionWord{0.5, 1.0, "4K"},
            CaptionWord{1.0, 1.5, "Karaoke"},
            CaptionWord{1.5, 2.0, "Speed"},
            CaptionWord{2.0, 2.5, "Test"},
            CaptionWord{2.5, 3.0, uniq_tag}
        };
        for (int f = 0; f < 30; ++f) {
            const double t = 0.04 + static_cast<double>(f) * 0.095;
            cue.active_word_index = std::min(5, static_cast<int>(t / 0.5));
            const auto t0 = std::chrono::steady_clock::now();
            auto buf = render_caption_cue_rgba_shared(cue, cs, 3840, 2160, t);
            b2_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            if (buf && f == 15) b2_ink += count_non_transparent_pixels(*buf);
        }
    }
    auto [b2_avg, b2_p50, b2_p95, b2_fps] = summarize_ms(b2_ms);

    // ---- Battlefield C1: 1080p Dynamic Full-Pipeline Export (150 frames + 32^3 LUT) ----
    double c1_ms = 0.0, c1_fps = 0.0;
    std::string c1_enc;
    {
        Project proj = Project::make_default();
        proj.width = 1920; proj.height = 1080; proj.fps = 30.0;
        MediaAsset ma; ma.id = "m1080"; ma.name = "m1080.mp4"; ma.path = mp4_1080_5s;
        ma.kind = MediaKind::Video; ma.duration = 5.0; ma.width = 1920; ma.height = 1080; ma.fps = 30.0;
        proj.assets.push_back(ma);
        Clip vc; vc.id = "v1"; vc.track_id = proj.video_tracks[0].id; vc.asset_id = ma.id;
        vc.kind = ClipKind::Video; vc.start = 0.0; vc.duration = 5.0;
        ColorGrade g; g.contrast = 1.12; g.saturation = 1.15; g.temperature = 0.08;
        vc.grade = g;
        proj.clips.push_back(vc);

        ExportOptions opt;
        opt.output_path = out_1080_mp4;
        opt.width = 1920; opt.height = 1080; opt.fps = 30.0;
        opt.codec = ExportCodec::H264;
        opt.include_audio = false;
        const auto t0 = std::chrono::steady_clock::now();
        const auto r = export_project(proj, gpu, opt);
        c1_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        c1_fps = (r.ok && c1_ms > 1e-3) ? (static_cast<double>(r.frames_written) * 1000.0 / c1_ms) : 0.0;
        c1_enc = r.video_encoder_used;
    }

    // ---- Battlefield C2: 4K Dynamic Full-Pipeline Export (75 frames + 32^3 LUT + Title) ----
    double c2_ms = 0.0, c2_fps = 0.0;
    std::string c2_enc;
    {
        Project proj = Project::make_default();
        proj.width = 3840; proj.height = 2160; proj.fps = 30.0;
        MediaAsset ma; ma.id = "m4k"; ma.name = "m4k.mp4"; ma.path = mp4_4k_2s;
        ma.kind = MediaKind::Video; ma.duration = 2.5; ma.width = 3840; ma.height = 2160; ma.fps = 30.0;
        proj.assets.push_back(ma);
        Clip vc; vc.id = "v4k"; vc.track_id = proj.video_tracks[0].id; vc.asset_id = ma.id;
        vc.kind = ClipKind::Video; vc.start = 0.0; vc.duration = 2.5;
        ColorGrade g; g.contrast = 1.12; g.saturation = 1.15; g.temperature = 0.08;
        vc.grade = g;
        proj.clips.push_back(vc);

        Track tt = Track::make(TrackKind::Video);
        proj.video_tracks.push_back(tt);
        Clip tc; tc.id = "t4k"; tc.track_id = tt.id; tc.kind = ClipKind::Text;
        tc.start = 0.0; tc.duration = 2.5;
        tc.text.text = "4K Export Title " + uniq_tag;
        tc.text.size = 72.0; tc.text.y = 0.85;
        proj.clips.push_back(tc);

        ExportOptions opt;
        opt.output_path = out_4k_mp4;
        opt.width = 3840; opt.height = 2160; opt.fps = 30.0;
        opt.codec = ExportCodec::H264;
        opt.include_audio = false;
        const auto t0 = std::chrono::steady_clock::now();
        const auto r = export_project(proj, gpu, opt);
        c2_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        c2_fps = (r.ok && c2_ms > 1e-3) ? (static_cast<double>(r.frames_written) * 1000.0 / c2_ms) : 0.0;
        c2_enc = r.video_encoder_used;
    }

    std::cout << std::fixed << std::setprecision(2);
    std::cout << "[A1] 4K Reverse 20f     : avg=" << a1_avg << " ms, p50=" << a1_p50 << " ms, p95=" << a1_p95
              << " ms, fps=" << a1_fps << ", seeks=" << a1_seeks << ", cache_mb=" << (a1_cache / (1024.0 * 1024.0)) << "\n";
    std::cout << "[A2] 4K Reverse 55f     : avg=" << a2_avg << " ms, p50=" << a2_p50 << " ms, p95=" << a2_p95
              << " ms, fps=" << a2_fps << ", seeks=" << a2_seeks << ", cache_mb=" << (a2_cache / (1024.0 * 1024.0)) << "\n";
    std::cout << "[B1] 4K Anim Title 30f  : avg=" << b1_avg << " ms, p50=" << b1_p50 << " ms, p95=" << b1_p95
              << " ms, fps=" << b1_fps << ", sample_ink=" << b1_ink << "\n";
    std::cout << "[B2] 4K Karaoke 30f     : avg=" << b2_avg << " ms, p50=" << b2_p50 << " ms, p95=" << b2_p95
              << " ms, fps=" << b2_fps << ", sample_ink=" << b2_ink << "\n";
    std::cout << "[C1] 1080p Dyn Exp 150f : total=" << c1_ms << " ms, fps=" << c1_fps
              << ", ms/f=" << (c1_ms / 150.0) << ", enc=" << c1_enc << "\n";
    std::cout << "[C2] 4K Dyn Exp 75f     : total=" << c2_ms << " ms, fps=" << c2_fps
              << ", ms/f=" << (c2_ms / 75.0) << ", enc=" << c2_enc << "\n";

    fs::remove_all(tmp_dir, ec);
    return 0;
}

} // namespace directcut_perf_wave1
