#include <algorithm>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include "openeditroom/audio_engine.hpp"
#include "openeditroom/editor_model.hpp"
#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

namespace fs = std::filesystem;
using namespace openeditroom;

namespace {

fs::path current_exe_dir(const char* argv0) {
#ifdef _WIN32
    wchar_t buf[MAX_PATH * 4]{};
    DWORD len = GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
    if (len > 0) return fs::path(buf).parent_path();
#endif
    return fs::weakly_canonical(fs::path(argv0)).parent_path();
}

int g_passed = 0;
int g_failed = 0;

void check(const std::string& suite, bool cond, const std::string& detail = "") {
    if (cond) {
        ++g_passed;
        std::cerr << "[OK]   " << suite << (detail.empty() ? "" : " - " + detail) << "\n";
    } else {
        ++g_failed;
        std::cerr << "[FAIL] " << suite << (detail.empty() ? "" : " - " + detail) << "\n";
    }
}

void test_room_roundtrip_and_passthrough() {
    const std::string sample_macos_room = R"({
  "version": 1,
  "project": {
    "width": 3840,
    "height": 2160,
    "fps": 60,
    "hdr": true,
    "settingsLocked": true,
    "videoTracks": [
      { "id": "11111111-1111-4111-8111-111111111111", "kind": "video", "hidden": false, "muted": false, "gainDB": 0, "solo": false, "locked": false, "duckDB": -12 }
    ],
    "audioTracks": [
      { "id": "22222222-2222-4222-8222-222222222222", "kind": "audio", "hidden": false, "muted": false, "gainDB": -2.5, "solo": false, "locked": false, "duckDB": -12 }
    ],
    "assets": [
      {
        "id": "33333333-3333-4333-8333-333333333333",
        "path": "/Users/demo/Footage/clip01.mov",
        "relativePath": "Footage/clip01.mov",
        "name": "clip01.mov",
        "kind": "video",
        "duration": 12.5,
        "width": 3840,
        "height": 2160,
        "fps": 60,
        "hasAudio": true,
        "bookmark": "Ym9va21hcmtfZGF0YQ=="
      }
    ],
    "clips": [
      {
        "id": "44444444-4444-4444-8444-444444444444",
        "trackID": "11111111-1111-4111-8111-111111111111",
        "kind": "video",
        "assetID": "33333333-3333-4333-8333-333333333333",
        "start": 0.0,
        "duration": 5.0,
        "sourceStart": 1.0,
        "speed": 1.0,
        "fadeIn": 0.25,
        "fadeOut": 0.5,
        "fadeInCurve": "smooth",
        "gainDB": 0.0,
        "color": { "r": 0.16, "g": 0.16, "b": 0.2, "a": 1.0 },
        "text": { "string": "Text", "fontName": "Helvetica", "bold": true, "size": 110, "color": { "r": 1, "g": 1, "b": 1, "a": 1 }, "x": 0.5, "y": 0.5 },
        "grade": { "look": "Warm film", "lookIntensity": 0.8, "exposure": 0.5, "contrast": 12.0, "saturation": 10.0, "temperature": 5.0, "tint": -2.0, "shadows": { "x": 0.1, "y": -0.2 }, "midtones": { "x": 0, "y": 0 }, "highlights": { "x": 0, "y": 0 }, "shadowsLevel": 0, "midtonesLevel": 0, "highlightsLevel": 0, "off": false },
        "ramp": { "inFrom": 1.0, "inTo": 2.0, "outFrom": 4.0, "outTo": 5.0, "startSpeed": 1.0, "endSpeed": 1.0 },
        "futureMacEffect": { "strength": 42 }
      }
    ],
    "markers": [
      { "id": "55555555-5555-4555-8555-555555555555", "time": 2.5, "name": "Beat drop", "tint": "green" }
    ],
    "inPoint": 0.5,
    "outPoint": 4.5,
    "captions": { "hidden": false, "style": { "size": 52 } },
    "magicHistory": [{ "prompt": "Cut to the beat" }]
  }
})";

    SavedDocument doc = parse_room(sample_macos_room);
    const std::string serialized = serialize_room(doc);
    SavedDocument doc2 = parse_room(serialized);

    check("ROOM_ROUNDTRIP.meta", doc2.version == 1 && doc2.project.width == 3840 && doc2.project.fps == 60.0 && doc2.project.hdr == true);
    check("ROOM_ROUNDTRIP.bookmark", doc2.project.assets.size() == 1 && doc2.project.assets[0].bookmark_base64 == "Ym9va21hcmtfZGF0YQ==");
    check("ROOM_ROUNDTRIP.passthrough",
        doc2.project.extra_fields.contains("captions") &&
        doc2.project.extra_fields.contains("magicHistory") &&
        doc2.project.clips.size() == 1 &&
        doc2.project.clips[0].extra_fields.contains("futureMacEffect")
    );

    const fs::path tmp_dir = fs::temp_directory_path() / ("openeditroom_test_" + generate_uuid().substr(0, 8));
    fs::create_directories(tmp_dir / "Footage");
    {
        std::ofstream f(tmp_dir / "Footage" / "clip01.mov", std::ios::binary);
        f << "dummy";
    }
    const fs::path room_file = tmp_dir / "demo.room";
    save_room_file(path_to_utf8(room_file), doc);
    SavedDocument loaded = load_room_file(path_to_utf8(room_file));
    check("ROOM_ROUNDTRIP.relink", !loaded.project.assets.empty() && fs::exists(utf8_to_path(loaded.project.assets[0].path)));
    std::error_code ec;
    fs::remove_all(tmp_dir, ec);
}

void test_undo_redo_200() {
    EditorModel model;
    const std::string v1 = model.project().video_tracks[0].id;
    MediaAsset asset;
    asset.name = "shotA.mp4";
    asset.duration = 20.0;
    const std::string aid = model.add_asset(asset);

    for (int i = 0; i < 210; ++i) {
        Clip c;
        c.track_id = v1;
        c.kind = ClipKind::Solid;
        c.start = static_cast<double>(i);
        c.duration = 0.5;
        model.add_clip(c);
    }
    check("UNDO_REDO.cap_200", model.undo_count() == 200 && model.project().clips.size() == 210);

    model.live([&](Project& p) { p.clips[0].gain_db = -3.0; });
    model.live([&](Project& p) { p.clips[0].gain_db = -6.0; });
    model.live([&](Project& p) { p.clips[0].gain_db = -9.0; });
    check("UNDO_REDO.live_commit", model.commit_live() && model.project().clips[0].gain_db == -9.0);
    check("UNDO_REDO.undo_live_once", model.undo() && model.project().clips[0].gain_db == 0.0);
    check("UNDO_REDO.media_isolated", model.project().find_asset(aid) != nullptr);
    check("UNDO_REDO.redo_live_once", model.redo() && model.project().clips[0].gain_db == -9.0);
}

void test_speed_ramp_math() {
    SpeedRamp r{1.0, 2.5, 5.5, 7.0, 1.0, 1.0};
    const double mid = 0.3;
    double max_err = 0.0;
    for (int i = 0; i <= 40; ++i) {
        const double s = 0.5 + i * 0.2;
        const double dt = r.span(0.5, s, mid);
        const double s_back = r.source(0.5, dt, mid);
        max_err = std::max(max_err, std::abs(s_back - s));
    }
    check("SPEED_RAMP.roundtrip", max_err < 1e-4, "max_err=" + std::to_string(max_err));

    const double len = 10.0;
    const SpeedRamp mr = r.mirrored(len);
    const double span_fwd = r.span(0.0, len, mid);
    const double span_rev = mr.span(0.0, len, mid);
    check("SPEED_RAMP.mirrored", std::abs(span_fwd - span_rev) < 1e-6);
}

void test_nle_sticky_and_gaps() {
    EditorModel model;
    const std::string v1 = model.project().video_tracks[0].id;
    const std::string a1 = model.project().audio_tracks[0].id;

    Clip c1; c1.track_id = v1; c1.kind = ClipKind::Solid; c1.start = 0.0; c1.duration = 4.0;
    Clip c2; c2.track_id = v1; c2.kind = ClipKind::Solid; c2.start = 4.0; c2.duration = 2.0;
    Clip c3; c3.track_id = v1; c3.kind = ClipKind::Solid; c3.start = 7.0; c3.duration = 2.0;
    const std::string id1 = model.add_clip(c1);
    const std::string id2 = model.add_clip(c2);
    const std::string id3 = model.add_clip(c3);

    const double applied = model.sticky_trim_tail(id1, 6.5);
    check("NLE.sticky_bisection", std::abs(applied - 5.0) < 1e-3 && model.trim_blockers().count(id3) == 1,
          "applied_end=" + std::to_string(applied));

    Clip a; a.track_id = a1; a.kind = ClipKind::Audio; a.start = 0.0; a.duration = 5.0;
    const std::string link = generate_uuid();
    model.mutate([&](Project& p) {
        p.clips[0].link_id = link;
        a.id = generate_uuid();
        a.link_id = link;
        p.clips.push_back(a);
    });
    const auto created = model.split_at(2.0);
    check("NLE.split_linked", created.size() == 2);

    model.remove_clips({id2}, true);
    model.close_all_gaps(v1);
    double expected_cursor = 0.0;
    bool contiguous = true;
    std::vector<Clip> v1_clips;
    for (const auto& c : model.project().clips) {
        if (c.track_id == v1) v1_clips.push_back(c);
    }
    std::sort(v1_clips.begin(), v1_clips.end(), [](const Clip& x, const Clip& y) { return x.start < y.start; });
    for (const auto& c : v1_clips) {
        if (std::abs(c.start - expected_cursor) > 1e-4) contiguous = false;
        expected_cursor = c.end();
    }
    check("NLE.close_all_gaps", contiguous && v1_clips.size() == 3);
}

void test_wgpu_wgsl_pixel_truth(WgpuCompositor& gpu, bool allow_no_gpu) {
    if (!gpu.is_ready()) {
        if (allow_no_gpu) {
            std::cerr << "[SKIP] WGPU_WGSL_LUT_TRUTH - no GPU adapter (" << gpu.summary().error << ")\n";
            return;
        }
        check("WGPU_WGSL.init", false, gpu.summary().error);
        return;
    }
    check("WGPU_WGSL.init", true, gpu.summary().device_name + " [" + gpu.summary().backend_name + "]");

    constexpr uint32_t W = 4, H = 4;
    std::vector<uint8_t> img(W * H * 4, 255);
    auto set_px = [&](uint32_t x, uint32_t y, uint8_t r, uint8_t g, uint8_t b, uint8_t a = 255) {
        const size_t o = (static_cast<size_t>(y) * W + x) * 4;
        img[o] = r; img[o + 1] = g; img[o + 2] = b; img[o + 3] = a;
    };
    set_px(0, 0, 64, 64, 64);
    set_px(1, 0, 200, 40, 20);
    set_px(2, 0, 30, 30, 30);
    set_px(3, 0, 210, 210, 210);

    {
        ColorGrade id_grade;
        auto out = gpu.apply_grade_lut32(img, W, H, id_grade);
        int worst = 0;
        for (size_t i = 0; i < img.size(); ++i) worst = std::max(worst, std::abs(static_cast<int>(out[i]) - static_cast<int>(img[i])));
        check("WGPU_WGSL.identity_lut", worst <= 1, "worst_diff=" + std::to_string(worst));
    }
    {
        ColorGrade exp_grade; exp_grade.exposure = 1.0;
        auto out = gpu.apply_grade_lut32(img, W, H, exp_grade);
        check("WGPU_WGSL.exposure_plus1", std::abs(out[0] - 128) <= 2 && std::abs(out[1] - 128) <= 2 && std::abs(out[2] - 128) <= 2,
              "rgb=(" + std::to_string(out[0]) + "," + std::to_string(out[1]) + "," + std::to_string(out[2]) + ")");
    }
    {
        ColorGrade mono_grade; mono_grade.saturation = -100.0;
        auto out = gpu.apply_grade_lut32(img, W, H, mono_grade);
        check("WGPU_WGSL.desaturate_rec709", std::abs(out[4] - out[5]) <= 1 && std::abs(out[5] - out[6]) <= 1 && std::abs(out[4] - 73) <= 2,
              "rgb=(" + std::to_string(out[4]) + "," + std::to_string(out[5]) + "," + std::to_string(out[6]) + ")");
    }
    {
        ColorGrade wheel_grade; wheel_grade.shadows = {1.0, 0.0};
        auto out = gpu.apply_grade_lut32(img, W, H, wheel_grade);
        check("WGPU_WGSL.shadow_wheel", out[8] > 70 && out[9] < 15 && out[10] < 15,
              "rgb=(" + std::to_string(out[8]) + "," + std::to_string(out[9]) + "," + std::to_string(out[10]) + ")");
    }

    // Multi-track WGSL compositor checks: 50% Dissolve, 50% Wipe, and 50% centered PiP.
    {
        CompositeLayer bg; bg.is_solid = true; bg.solid_color = {1.0, 0.0, 0.0, 1.0};
        CompositeLayer fg; fg.is_solid = true; fg.solid_color = {0.0, 0.0, 1.0, 1.0}; fg.opacity = 0.5;
        auto out = gpu.compose_frame({bg, fg}, 16, 16);
        const int r = out[0], g = out[1], b = out[2];
        check("WGPU_COMPOSITE.dissolve_50pct", std::abs(r - 127) <= 3 && g <= 2 && std::abs(b - 127) <= 3,
              "rgb=(" + std::to_string(r) + "," + std::to_string(g) + "," + std::to_string(b) + ")");
    }
    {
        CompositeLayer bg; bg.is_solid = true; bg.solid_color = {1.0, 0.0, 0.0, 1.0};
        CompositeLayer fg; fg.is_solid = true; fg.solid_color = {0.0, 1.0, 0.0, 1.0}; fg.wipe_enabled = true; fg.wipe_progress = 0.5;
        auto out = gpu.compose_frame({bg, fg}, 16, 16);
        const size_t left_o = (8 * 16 + 2) * 4;
        const size_t right_o = (8 * 16 + 13) * 4;
        check("WGPU_COMPOSITE.wipe_50pct", out[left_o + 1] > 240 && out[right_o] > 240,
              "left_g=" + std::to_string(out[left_o + 1]) + " right_r=" + std::to_string(out[right_o]));
    }
    {
        CompositeLayer bg; bg.is_solid = true; bg.solid_color = {1.0, 0.0, 0.0, 1.0};
        CompositeLayer pip; pip.is_solid = true; pip.solid_color = {0.0, 0.0, 1.0, 1.0}; pip.scale = 0.5;
        auto out = gpu.compose_frame({bg, pip}, 16, 16);
        const size_t corner = 0;
        const size_t center = (8 * 16 + 8) * 4;
        check("WGPU_COMPOSITE.pip_scale50", out[corner] > 240 && out[center + 2] > 240);
    }
}

void test_audio_mixer_crossfade() {
    Project p = Project::make_default();
    const std::string a1 = p.audio_tracks[0].id;
    MediaAsset a; a.id = generate_uuid(); a.kind = MediaKind::Audio; a.duration = 4.0; a.has_audio = true;
    p.assets.push_back(a);

    // Constant +0.5 DC signal on Left, 0.0 on Right -> easy exact verification of equal-power gain!
    std::vector<float> dc_pcm(48000 * 4 * 2, 0.0f);
    for (size_t i = 0; i < 48000 * 4; ++i) dc_pcm[i * 2] = 0.5f;

    Clip c1; c1.id = generate_uuid(); c1.track_id = a1; c1.kind = ClipKind::Audio; c1.asset_id = a.id; c1.start = 0.0; c1.duration = 2.0;
    Clip c2; c2.id = generate_uuid(); c2.track_id = a1; c2.kind = ClipKind::Audio; c2.asset_id = a.id; c2.start = 2.0; c2.duration = 2.0;
    c2.transition_in = Transition{TransitionKind::Dissolve, 1.0};
    p.clips.push_back(c1);
    p.clips.push_back(c2);

    AudioMixerCore mixer;
    mixer.register_pcm_asset(a.id, dc_pcm);
    mixer.set_project(p);

    // At cut midpoint t=2.0s, both clips contribute sin(pi/4)*0.5 => sum = 2 * 0.7071 * 0.5 = 0.7071!
    std::vector<float> buf(128 * 2, 0.0f);
    AudioMeterSnapshot meter{};
    mixer.render_block(2 * 48000, buf.data(), 128, &meter);
    const double mid_val = buf[0];
    check("AUDIO_MIXER.equal_power_midpoint", std::abs(mid_val - 0.7071) < 0.015, "sample=" + std::to_string(mid_val));

    // Verify mute silences track completely.
    p.audio_tracks[0].muted = true;
    mixer.set_project(p);
    mixer.render_block(48000, buf.data(), 128, &meter);
    check("AUDIO_MIXER.track_mute", meter.peak_l < 1e-6f);
}

void test_media_decode_scrub_and_export(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("openeditroom_p1_" + generate_uuid().substr(0, 8));
    fs::create_directories(tmp_dir);
    const std::string src_mp4 = path_to_utf8(tmp_dir / "synthetic_test.mp4");
    const std::string scrub_path = path_to_utf8(tmp_dir / "synthetic.scrub");
    const std::string out_mp4 = path_to_utf8(tmp_dir / "export_out.mp4");
    const std::string out_wav = path_to_utf8(tmp_dir / "export_out.wav");

    // 1. Generate deterministic red/blue + 440Hz synthetic MP4.
    const bool gen_ok = generate_synthetic_test_mp4(src_mp4, 640, 360, 30.0, 2.0, 440.0);
    check("MEDIA.generate_synth_mp4", gen_ok && fs::exists(utf8_to_path(src_mp4)));
    if (!gen_ok) return;

    // 2. Probe metadata & 200Hz waveform.
    const auto probe = probe_media_file(src_mp4);
    check("MEDIA.probe", probe.ok && probe.asset.width == 640 && probe.asset.height == 360 && probe.asset.has_audio && probe.asset.duration >= 1.8,
          probe.video_codec + "/" + probe.audio_codec + " dur=" + std::to_string(probe.asset.duration));
    const auto wf = extract_waveform(src_mp4, 200);
    float max_wf = 0.0f;
    for (float v : wf.peak) max_wf = std::max(max_wf, v);
    check("MEDIA.waveform_200hz", wf.peak.size() >= 300 && max_wf > 0.35f && max_wf < 0.7f,
          "buckets=" + std::to_string(wf.peak.size()) + " peak=" + std::to_string(max_wf));

    // 3. Hardware-preferred decode check (D3D11VA on Windows with auto fallback).
    VideoDecoderStream dec;
    const bool open_ok = dec.open(src_mp4, 1920, true);
    VideoFrameRGBA f_early, f_late;
    const bool d1 = open_ok && dec.decode_at(0.25, f_early);
    const bool d2 = open_ok && dec.decode_at(1.50, f_late);
    const size_t mid_px = (static_cast<size_t>(f_early.height / 2) * f_early.width + f_early.width / 2) * 4;
    const bool red_ok = d1 && f_early.rgba[mid_px] > 170 && f_early.rgba[mid_px + 2] < 70;
    const bool blue_ok = d2 && f_late.rgba[mid_px + 2] > 170 && f_late.rgba[mid_px] < 70;
    check("MEDIA.hw_decode_truth", red_ok && blue_ok,
          std::string(dec.using_hw() ? "HW(D3D11VA)" : "CPU") + " early_r=" + std::to_string(d1 ? f_early.rgba[mid_px] : 0) +
          " late_b=" + std::to_string(d2 ? f_late.rgba[mid_px + 2] : 0));

    // 4. 12fps mmap ScrubCache build & timed readback.
    const bool built_scrub = ScrubCache::build(src_mp4, scrub_path, 12.0f, 640);
    ScrubCache sc;
    const bool mapped_ok = built_scrub && sc.open_mapped(scrub_path);
    VideoFrameRGBA sf;
    const auto t0 = std::chrono::steady_clock::now();
    const bool read_ok = mapped_ok && sc.read_frame_at(1.50, sf);
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    const size_t smid = read_ok ? (static_cast<size_t>(sf.height / 2) * sf.width + sf.width / 2) * 4 : 0;
    check("MEDIA.scrub_cache_mmap", read_ok && sc.frame_count() >= 20 && sf.rgba[smid + 2] > 160,
          "frames=" + std::to_string(sc.frame_count()) + " decode_ms=" + std::to_string(ms));
    sc.close();

    // 5. Full timeline export to MP4 (WGSL + HW/LGPL encoder) and 24-bit WAV + readback probe.
    Project proj = Project::make_default();
    proj.width = 640;
    proj.height = 360;
    proj.fps = 30.0;
    MediaAsset ma = probe.asset;
    proj.assets.push_back(ma);

    Clip vc;
    vc.id = generate_uuid();
    vc.track_id = proj.video_tracks[0].id;
    vc.kind = ClipKind::Video;
    vc.asset_id = ma.id;
    vc.start = 0.0;
    vc.duration = 1.5;
    ColorGrade g; g.saturation = -100.0; // Desaturate red/blue into monochrome on export!
    vc.grade = g;
    proj.clips.push_back(vc);

    ExportOptions mp4_opts;
    mp4_opts.output_path = out_mp4;
    mp4_opts.format = ExportFormat::Mp4;
    mp4_opts.codec = ExportCodec::H264;
    const auto mp4_res = export_project(proj, gpu, mp4_opts);
    const auto out_probe = mp4_res.ok ? probe_media_file(out_mp4) : MediaProbeResult{};

    // Verify the exported frame is actually desaturated monochrome (|R - B| < 18 after YUV compression).
    VideoDecoderStream exp_dec;
    VideoFrameRGBA exp_f;
    bool mono_ok = false;
    if (out_probe.ok && exp_dec.open(out_mp4, 640, false) && exp_dec.decode_at(0.25, exp_f)) {
        const size_t o = (static_cast<size_t>(exp_f.height / 2) * exp_f.width + exp_f.width / 2) * 4;
        mono_ok = std::abs(static_cast<int>(exp_f.rgba[o]) - static_cast<int>(exp_f.rgba[o + 2])) < 18;
    }
    check("EXPORT.mp4_hw_pipeline", mp4_res.ok && out_probe.ok && out_probe.asset.has_audio && mono_ok,
          "enc=" + mp4_res.video_encoder_used + " frames=" + std::to_string(mp4_res.frames_written));

    ExportOptions wav_opts;
    wav_opts.output_path = out_wav;
    wav_opts.format = ExportFormat::Wav;
    const auto wav_res = export_project(proj, gpu, wav_opts);
    const auto wav_probe = wav_res.ok ? probe_media_file(out_wav) : MediaProbeResult{};
    check("EXPORT.wav_24bit", wav_res.ok && wav_probe.ok && wav_probe.asset.duration >= 1.4,
          "codec=" + wav_probe.audio_codec + " dur=" + std::to_string(wav_probe.asset.duration));

    std::error_code ec;
    fs::remove_all(tmp_dir, ec);
}

int run_mcp_stdio_stub() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        try {
            auto req = nlohmann::json::parse(line);
            const std::string method = req.value("method", "");
            const auto id = req.contains("id") ? req["id"] : nlohmann::json(nullptr);
            if (method == "initialize") {
                nlohmann::json resp = {
                    {"jsonrpc", "2.0"},
                    {"id", id},
                    {"result", {
                        {"protocolVersion", "2025-06-18"},
                        {"capabilities", {{"tools", nlohmann::json::object()}}},
                        {"serverInfo", {{"name", "OpenEditroom"}, {"version", "0.2.0"}}}
                    }}
                };
                std::cout << resp.dump() << "\n" << std::flush;
            } else if (method == "ping") {
                std::cout << nlohmann::json{{"jsonrpc", "2.0"}, {"id", id}, {"result", nlohmann::json::object()}}.dump() << "\n" << std::flush;
            } else if (!id.is_null()) {
                std::cout << nlohmann::json{
                    {"jsonrpc", "2.0"},
                    {"id", id},
                    {"error", {{"code", -32601}, {"message", "OpenEditroom Phase 1 bridge: full 44 MCP tools arrive in Phase 2"}}}
                }.dump() << "\n" << std::flush;
            }
        } catch (...) {
        }
    }
    return 0;
}

} // namespace

int main(int argc, char** argv) {
    const fs::path exe_dir = current_exe_dir(argv[0]);
    bool do_selftest = false;
    bool allow_no_gpu = false;
    bool do_mcp = false;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--version") {
            std::cout << "openeditroom-cli 0.2.0 (Phase 1 | C++20 + FFmpeg 9.1 LGPL + wgpu-native WGSL + miniaudio)\n";
            return 0;
        } else if (arg == "--selftest") {
            do_selftest = true;
        } else if (arg == "--allow-no-gpu") {
            allow_no_gpu = true;
        } else if (arg == "--mcp") {
            do_mcp = true;
        }
    }

    if (do_mcp) return run_mcp_stdio_stub();

    if (do_selftest) {
        std::cerr << "=== OpenEditroom Headless Self-Test (Phase 1) ===\n";
        test_room_roundtrip_and_passthrough();
        test_undo_redo_200();
        test_speed_ramp_math();
        test_nle_sticky_and_gaps();

        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        test_wgpu_wgsl_pixel_truth(gpu, allow_no_gpu);
        test_audio_mixer_crossfade();
        test_media_decode_scrub_and_export(gpu);

        std::cerr << "=== Summary: " << g_passed << " passed, " << g_failed << " failed ===\n";
        if (g_failed == 0) {
            std::cerr << "SELFTEST OK\n";
            return 0;
        }
        std::cerr << "SELFTEST FAIL\n";
        return 1;
    }

    std::cout << "OpenEditroom Native CLI v0.2.0\n"
              << "Usage:\n"
              << "  openeditroom-cli --selftest [--allow-no-gpu]\n"
              << "  openeditroom-cli --mcp\n"
              << "  openeditroom-cli --version\n";
    return 0;
}
