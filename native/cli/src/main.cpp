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

#include "openeditroom/ai_engine.hpp"
#include "openeditroom/audio_engine.hpp"
#include "openeditroom/audio_mastering.hpp"
#include "openeditroom/color_grade.hpp"
#include "openeditroom/editor_model.hpp"
#include "openeditroom/fcpxml_exporter.hpp"
#include "openeditroom/gpu_compositor.hpp"
#include "openeditroom/magic_fastpath.hpp"
#include "openeditroom/mcp_engine.hpp"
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
        doc2.project.captions.has_value() &&
        std::abs(doc2.project.captions->style.size - 52.0) < 1e-6 &&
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
    // Aspect-fit letterbox/pillarbox preservation (portrait clip in landscape canvas & landscape clip in portrait canvas).
    {
        std::vector<uint8_t> portrait_red(4 * 16 * 4, 255);
        for (size_t i = 0; i < portrait_red.size(); i += 4) { portrait_red[i] = 240; portrait_red[i + 1] = 20; portrait_red[i + 2] = 20; portrait_red[i + 3] = 255; }
        CompositeLayer l; l.is_solid = false; l.src_width = 4; l.src_height = 16; l.src_rgba = portrait_red.data();
        auto out = gpu.compose_frame({l}, 16, 8);
        const size_t left_bar = (4 * 16 + 1) * 4;
        const size_t mid_px = (4 * 16 + 8) * 4;
        const size_t right_bar = (4 * 16 + 14) * 4;
        check("WGPU_COMPOSITE.aspect_fit_pillarbox",
              out[left_bar] == 0 && out[left_bar + 1] == 0 && out[left_bar + 2] == 0 &&
              out[mid_px] > 220 && out[mid_px + 2] < 40 &&
              out[right_bar] == 0 && out[right_bar + 1] == 0 && out[right_bar + 2] == 0,
              "left=" + std::to_string(out[left_bar]) + " mid_r=" + std::to_string(out[mid_px]) + " right=" + std::to_string(out[right_bar]));
    }
    {
        std::vector<uint8_t> wide_blue(16 * 4 * 4, 255);
        for (size_t i = 0; i < wide_blue.size(); i += 4) { wide_blue[i] = 20; wide_blue[i + 1] = 30; wide_blue[i + 2] = 240; wide_blue[i + 3] = 255; }
        CompositeLayer l; l.is_solid = false; l.src_width = 16; l.src_height = 4; l.src_rgba = wide_blue.data();
        auto out = gpu.compose_frame({l}, 8, 16);
        const size_t top_bar = (1 * 8 + 4) * 4;
        const size_t mid_px = (8 * 8 + 4) * 4;
        const size_t bot_bar = (14 * 8 + 4) * 4;
        check("WGPU_COMPOSITE.aspect_fit_letterbox",
              out[top_bar] == 0 && out[top_bar + 1] == 0 && out[top_bar + 2] == 0 &&
              out[mid_px + 2] > 220 && out[mid_px] < 40 &&
              out[bot_bar] == 0 && out[bot_bar + 1] == 0 && out[bot_bar + 2] == 0,
              "top=" + std::to_string(out[top_bar + 2]) + " mid_b=" + std::to_string(out[mid_px + 2]) + " bot=" + std::to_string(out[bot_bar + 2]));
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

void test_beat_detection_128bpm() {
    // Synthesize a 16-second 128 BPM 4/4 drum pattern at 22050 Hz:
    // Downbeat (beat % 4 == 0): heavy 65Hz kick + broadband click; other beats: crisp transient click.
    constexpr double sr = 22050.0;
    constexpr double bpm_true = 128.0;
    constexpr double period = 60.0 / bpm_true;
    constexpr double duration = 16.0;
    std::vector<float> mono(static_cast<size_t>(sr * duration), 0.0f);

    int beat_idx = 0;
    for (double bt = 0.25; bt < duration - 0.1; bt += period, ++beat_idx) {
        const size_t start = static_cast<size_t>(bt * sr);
        const bool is_downbeat = (beat_idx % 4 == 0);
        const size_t len = static_cast<size_t>(0.09 * sr);
        for (size_t i = 0; i < len && start + i < mono.size(); ++i) {
            const double t = static_cast<double>(i) / sr;
            const double env = std::exp(-t * (is_downbeat ? 28.0 : 55.0));
            const double kick = is_downbeat ? (0.95 * std::sin(2.0 * kPi * (75.0 - 25.0 * t * 8.0) * t)) : 0.0;
            const double hi = 0.45 * std::sin(2.0 * kPi * 1200.0 * t) + 0.25 * std::sin(2.0 * kPi * 2600.0 * t);
            mono[start + i] += static_cast<float>((kick + hi) * env);
        }
    }

    const auto analysis = analyze_music_beats(mono, sr);
    check("AI_BEAT.detected", analysis.has_value());
    if (!analysis.has_value()) return;
    const double err = std::abs(analysis->bpm - bpm_true);
    check("AI_BEAT.bpm_128", err < 0.6,
          "measured=" + std::to_string(analysis->bpm) + " BPM, beats=" + std::to_string(analysis->beats.size()));
    check("AI_BEAT.bar_and_energy",
          analysis->beats.size() >= 28 && analysis->energy.size() == analysis->beats.size() &&
          analysis->bar_phase >= 0 && analysis->bar_phase < 4,
          "barPhase=" + std::to_string(analysis->bar_phase));
}

void test_clip_quality_and_auto_edit(WgpuCompositor& gpu) {
    // Compare a sharp colorful textured frame vs a dark blurry flat frame.
    constexpr uint32_t W = 320, H = 180;
    std::vector<uint8_t> sharp_rgba(W * H * 4, 255);
    std::vector<uint8_t> dark_rgba(W * H * 4, 255);
    for (uint32_t y = 0; y < H; ++y) {
        for (uint32_t x = 0; x < W; ++x) {
            const size_t i = (static_cast<size_t>(y) * W + x) * 4;
            const bool checker = ((x / 8) + (y / 8)) % 2 == 0;
            sharp_rgba[i + 0] = checker ? 210 : 60;
            sharp_rgba[i + 1] = checker ? 140 : 185;
            sharp_rgba[i + 2] = checker ? 55 : 210;
            dark_rgba[i + 0] = 18;
            dark_rgba[i + 1] = 18;
            dark_rgba[i + 2] = 20;
        }
    }
    std::vector<uint8_t> prev;
    const auto s_good = measure_rgba_frame(sharp_rgba.data(), W, H, 1.0, prev);
    prev.clear();
    const auto s_bad = measure_rgba_frame(dark_rgba.data(), W, H, 2.0, prev);
    const auto scorer = make_clip_scorer({s_good, s_bad});
    const double q_good = scorer(s_good);
    const double q_bad = scorer(s_bad);
    check("AI_QUALITY.7dim_discriminates", q_good > q_bad + 0.3,
          "sharp_colorful=" + std::to_string(q_good) + ", dark_flat=" + std::to_string(q_bad));

    // Verify AutoPlanner builds a beat-synced cut from two assets + synthetic 128 BPM track.
    MediaAsset v1;
    v1.id = generate_uuid(); v1.name = "A.mp4"; v1.kind = MediaKind::Video; v1.duration = 10.0; v1.has_audio = true;
    MediaAsset v2;
    v2.id = generate_uuid(); v2.name = "B.mp4"; v2.kind = MediaKind::Video; v2.duration = 10.0; v2.has_audio = false;
    ClipAnalysis a1; a1.duration = 10.0;
    ClipAnalysis a2; a2.duration = 10.0;
    for (double t = 0.25; t < 9.75; t += 0.5) {
        ClipSample s = s_good; s.time = t; a1.samples.push_back(s);
        ClipSample s2 = s_good; s2.time = t; s2.luma = 0.50; a2.samples.push_back(s2);
    }

    MediaAsset song;
    song.id = generate_uuid(); song.name = "Beat128.wav"; song.kind = MediaKind::Audio; song.duration = 16.0;
    MusicAnalysis ma;
    ma.duration = 16.0; ma.bpm = 128.0; ma.bar_phase = 0;
    for (int i = 0; i < 32; ++i) {
        ma.beats.push_back(0.25 + i * (60.0 / 128.0));
        ma.energy.push_back(i >= 8 ? 0.9f : 0.4f);
    }

    auto plan = plan_auto_edit({{v1, a1}, {v2, a2}}, std::make_pair(song, ma), 8.0);
    check("AI_AUTOPLAN.beat_synced", plan.has_value() && plan->shots.size() >= 2 && plan->music.has_value());
    if (plan.has_value()) {
        Project p = Project::make_default();
        p.assets = {v1, v2, song};
        apply_auto_edit_to_project(p, *plan);
        check("AI_AUTOPLAN.applied_tracks", p.clips.size() >= 3 && p.duration() > 2.0,
              "clips=" + std::to_string(p.clips.size()) + ", dur=" + std::to_string(p.duration()) + "s");
    }
    (void)gpu;
}

void test_looks_and_cube_lut(WgpuCompositor& gpu) {
    // 1. Verify all 8 built-in looks (+ Faded) evaluate cleanly and produce distinct signatures.
    int valid_looks = 0;
    for (const auto& name : ColorGrade::built_in_looks()) {
        if (apply_built_in_look(name, {0.75, 0.45, 0.25}).has_value()) ++valid_looks;
    }
    check("LOOK_LUT.all_8_builtin", valid_looks == 8 && apply_built_in_look("Faded", {0.5, 0.5, 0.5}).has_value());

    // 2. Verify Film print lifts blacks (fade=0.035) & Mono desaturates completely via GPU 32^3 LUT.
    const auto fp_black = apply_built_in_look("Film print", {0.0, 0.0, 0.0}).value();
    const auto mono_rgb = apply_built_in_look("Mono", {0.85, 0.25, 0.15}).value();
    check("LOOK_LUT.film_print_and_mono_math",
          fp_black[0] >= 0.03 && std::abs(mono_rgb[0] - mono_rgb[1]) < 1e-6 && std::abs(mono_rgb[1] - mono_rgb[2]) < 1e-6);

    // 3. Generate a real 4^3 .cube file (R<->B channel swap with comments/TITLE/DOMAIN_MIN) and test GPU bake!
    std::ostringstream cube_txt;
    cube_txt << "# OpenEditroom Test 3D LUT\nTITLE \"Swap RB\"\nDOMAIN_MIN 0.0 0.0 0.0\nDOMAIN_MAX 1.0 1.0 1.0\nLUT_3D_SIZE 4\n\n";
    for (int b = 0; b < 4; ++b) {
        for (int g = 0; g < 4; ++g) {
            for (int r = 0; r < 4; ++r) {
                cube_txt << (b / 3.0) << " " << (g / 3.0) << " " << (r / 3.0) << "\n";
            }
        }
    }
    const fs::path cube_path = fs::temp_directory_path() / "openeditroom_test_swap_rb.cube";
    {
        std::ofstream ofs(cube_path, std::ios::binary | std::ios::trunc);
        ofs << cube_txt.str();
    }
    const auto parsed = CubeLUT::load_file(path_to_generic_utf8(cube_path));
    check("LOOK_LUT.parse_cube_file", parsed.has_value() && parsed->size == 4);

    if (gpu.is_ready()) {
        std::vector<uint8_t> src(64 * 64 * 4);
        for (size_t i = 0; i < 64 * 64; ++i) {
            src[i * 4 + 0] = 220; src[i * 4 + 1] = 40; src[i * 4 + 2] = 20; src[i * 4 + 3] = 255;
        }
        ColorGrade cg_cube;
        cg_cube.look = path_to_generic_utf8(cube_path);
        cg_cube.look_intensity = 1.0;
        const auto out = gpu.apply_grade_lut32(src, 64, 64, cg_cube);
        const int r = out.size() >= 4 ? out[0] : -1;
        const int g = out.size() >= 4 ? out[1] : -1;
        const int b = out.size() >= 4 ? out[2] : -1;
        check("LOOK_LUT.gpu_cube_swap_rb",
              out.size() == src.size() && std::abs(r - 20) <= 3 && std::abs(g - 40) <= 3 && std::abs(b - 220) <= 3,
              "rgb=(" + std::to_string(r) + "," + std::to_string(g) + "," + std::to_string(b) + ")");

        ColorGrade cg_mono;
        cg_mono.look = "Mono";
        const auto out_mono = gpu.apply_grade_lut32(src, 64, 64, cg_mono);
        check("LOOK_LUT.gpu_mono_look",
              out_mono.size() == src.size() &&
              std::abs(int(out_mono[0]) - int(out_mono[1])) <= 1 && std::abs(int(out_mono[1]) - int(out_mono[2])) <= 1,
              "rgb=(" + std::to_string(out_mono[0]) + "," + std::to_string(out_mono[1]) + "," + std::to_string(out_mono[2]) + ")");
    }
    std::error_code ec;
    fs::remove(cube_path, ec);
}

void test_gpu_effects_pipeline(WgpuCompositor& gpu) {
    // 1. Hue/Saturation 7-range isolation: desaturate Reds (-100) leaves pure Blue untouched.
    HueSaturation hs;
    hs.on = true;
    hs.shifts["reds"] = HueSatShift{0.0, -100.0, 0.0};
    const auto red_out = apply_hue_saturation({0.9, 0.1, 0.1}, hs);
    const auto blue_out = apply_hue_saturation({0.1, 0.1, 0.9}, hs);
    check("FX_HUESAT.reds_only_isolation",
          std::abs(red_out[0] - red_out[1]) < 1e-4 && blue_out[2] > 0.85 && blue_out[0] < 0.15);

    // 2. Levels clipping & 64-bin histogram accuracy.
    LevelsAdjust lv;
    lv.on = true; lv.black = 51.0; lv.white = 204.0; lv.midtones = 0.5;
    const auto lv_lo = apply_levels({0.15, 0.15, 0.15}, lv);
    const auto lv_hi = apply_levels({0.85, 0.85, 0.85}, lv);
    check("FX_LEVELS.black_white_clip", lv_lo[0] <= 1e-6 && lv_hi[0] >= 0.999);

    std::vector<uint8_t> hist_img(64 * 64 * 4, 255);
    for (size_t i = 0; i < 64 * 64; ++i) {
        hist_img[i * 4 + 0] = 128; hist_img[i * 4 + 1] = 128; hist_img[i * 4 + 2] = 128;
    }
    const auto hist = compute_histogram_64(hist_img.data(), 64, 64);
    check("FX_LEVELS.histogram_64bin", hist[32] > 0.99f && hist[0] == 0.0f && hist[63] == 0.0f);

    // 3. 48^3 Chroma Key table + GPU composite green screen revealing red background!
    ChromaKey gs;
    gs.on = true; gs.blue = false; gs.threshold = 45.0; gs.feather = 10.0;
    const auto key48 = bake_chroma_key_lut48_rgba8(gs);
    check("FX_CHROMA.lut48_size", key48.size() == 48u * 48u * 48u * 4u);

    constexpr uint32_t W = 64, H = 64;
    std::vector<uint8_t> fg_green_red(W * H * 4, 255);
    for (uint32_t y = 0; y < H; ++y) {
        for (uint32_t x = 0; x < W; ++x) {
            const size_t o = (static_cast<size_t>(y) * W + x) * 4;
            if (x < W / 2) {
                fg_green_red[o + 0] = 20; fg_green_red[o + 1] = 230; fg_green_red[o + 2] = 20; // green screen
            } else {
                fg_green_red[o + 0] = 210; fg_green_red[o + 1] = 190; fg_green_red[o + 2] = 40; // subject
            }
        }
    }
    CompositeLayer bg;
    bg.is_solid = true; bg.solid_color = {0.0, 0.0, 1.0, 1.0}; // blue background
    CompositeLayer fg;
    fg.is_solid = false; fg.src_width = W; fg.src_height = H; fg.src_rgba = fg_green_red.data();
    fg.green_screen = gs;
    const auto keyed_out = gpu.compose_frame({bg, fg}, W, H);
    const size_t left_o = (static_cast<size_t>(32) * W + 10) * 4;
    const size_t right_o = (static_cast<size_t>(32) * W + 52) * 4;
    check("FX_CHROMA.gpu_green_key_reveal_bg",
          keyed_out[left_o + 2] > 230 && keyed_out[left_o + 1] < 20 &&
          keyed_out[right_o + 0] > 180 && keyed_out[right_o + 2] < 80,
          "left_rgb=(" + std::to_string(keyed_out[left_o]) + "," + std::to_string(keyed_out[left_o + 1]) + "," + std::to_string(keyed_out[left_o + 2]) +
          ") right_rgb=(" + std::to_string(keyed_out[right_o]) + "," + std::to_string(keyed_out[right_o + 1]) + "," + std::to_string(keyed_out[right_o + 2]) + ")");

    // 4. Rounded feather mask: center keeps white foreground, outer corner reveals blue background.
    CompositeLayer masked;
    masked.is_solid = true; masked.solid_color = {1.0, 1.0, 1.0, 1.0};
    masked.mask = ClipMask{true, 0.5, 0.5, 0.5, 0.5, 4.0, 100.0, 0.0};
    const auto mask_out = gpu.compose_frame({bg, masked}, W, H);
    const size_t center_o = (static_cast<size_t>(32) * W + 32) * 4;
    const size_t corner_o = (static_cast<size_t>(2) * W + 2) * 4;
    check("FX_MASK.gpu_rounded_center_and_corner",
          mask_out[center_o + 0] > 240 && mask_out[center_o + 1] > 240 &&
          mask_out[corner_o + 0] < 15 && mask_out[corner_o + 2] > 240,
          "center=(" + std::to_string(mask_out[center_o]) + "," + std::to_string(mask_out[center_o + 2]) +
          ") corner=(" + std::to_string(mask_out[corner_o]) + "," + std::to_string(mask_out[corner_o + 2]) + ")");
}

void test_log_hdr_and_fsr1(WgpuCompositor& gpu) {
    // 1. Apple Log 18% grey (~0.483 encoded) -> scene linear ~0.18 -> Rec.709 ~0.41..0.46
    const auto alog_mid = convert_source_to_rec709(SourceColorSpace::AppleLog, {0.483, 0.483, 0.483});
    const auto alog_hi = convert_source_to_rec709(SourceColorSpace::AppleLog, {0.95, 0.95, 0.95});
    check("COLOR_MGMT.apple_log_curve",
          alog_mid[0] > 0.36 && alog_mid[0] < 0.52 && alog_hi[0] > alog_mid[0] && alog_hi[0] <= 1.0,
          "mid=" + std::to_string(alog_mid[0]) + " hi=" + std::to_string(alog_hi[0]));

    // 2. 64^3 Apple Log 2 LUT baking size + HLG/PQ smooth highlight roll-off (no hard clip below 1.0).
    const auto lut64 = bake_source_color_lut64_rgba8(SourceColorSpace::AppleLog2);
    const auto hlg_w = convert_source_to_rec709(SourceColorSpace::HLG, {0.75, 0.75, 0.75});
    const auto pq_mid = convert_source_to_rec709(SourceColorSpace::PQ, {0.58, 0.58, 0.58});
    const auto pq_peak = convert_source_to_rec709(SourceColorSpace::PQ, {0.92, 0.92, 0.92});
    check("COLOR_MGMT.lut64_and_hdr_rolloff",
          lut64.size() == 64u * 64u * 64u * 4u &&
          hlg_w[0] > 0.45 && hlg_w[0] < 0.98 &&
          pq_peak[0] > pq_mid[0] && pq_peak[0] <= 1.0,
          "hlg75=" + std::to_string(hlg_w[0]) + " pq58=" + std::to_string(pq_mid[0]) + " pq92=" + std::to_string(pq_peak[0]));

    // 3. AMD FidelityFX FSR 1.0 (EASU + RCAS) WGSL 2x upscale on a sharp diagonal edge pattern.
    constexpr uint32_t IW = 64, IH = 36, OW = 128, OH = 72;
    std::vector<uint8_t> small_img(IW * IH * 4, 255);
    for (uint32_t y = 0; y < IH; ++y) {
        for (uint32_t x = 0; x < IW; ++x) {
            const size_t o = (static_cast<size_t>(y) * IW + x) * 4;
            const bool hi = (x + y) > (IW / 2 + IH / 2);
            const uint8_t v = hi ? 225 : 30;
            small_img[o + 0] = v; small_img[o + 1] = v; small_img[o + 2] = v;
        }
    }
    const auto fsr_out = gpu.upscale_fsr1(small_img, IW, IH, OW, OH, 0.45f);
    // Measure edge gradient energy & verify zero ringing beyond [25..230].
    double grad_sum = 0.0;
    uint8_t min_v = 255, max_v = 0;
    for (uint32_t y = 1; y < OH - 1; ++y) {
        for (uint32_t x = 1; x < OW - 1; ++x) {
            const uint8_t c = fsr_out[(static_cast<size_t>(y) * OW + x) * 4];
            const uint8_t r = fsr_out[(static_cast<size_t>(y) * OW + x + 1) * 4];
            min_v = std::min(min_v, c);
            max_v = std::max(max_v, c);
            grad_sum += std::abs(int(r) - int(c));
        }
    }
    check("GPU_FSR1.easu_rcas_2x_upscale",
          fsr_out.size() == OW * OH * 4 && min_v >= 20 && max_v <= 240 && grad_sum > 5000.0,
          "range=[" + std::to_string(min_v) + "," + std::to_string(max_v) + "] edge_grad=" + std::to_string(int(grad_sum)));
}

void test_audio_mastering_and_voice_isolation() {
    constexpr size_t kSR = 48000;

    // 1. ITU-R BS.1770-4 K-weighted loudness & 4x true-peak on 1kHz stereo sine (amplitude 0.5 -> -6.02 dBFS).
    constexpr size_t kFrames2s = kSR * 2;
    std::vector<float> sine(kFrames2s * 2, 0.0f);
    for (size_t i = 0; i < kFrames2s; ++i) {
        const float v = 0.5f * static_cast<float>(std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / kSR));
        sine[i * 2] = v;
        sine[i * 2 + 1] = v;
    }
    const auto lu_sine = measure_loudness_bs1770(sine.data(), kFrames2s);
    // By ITU-R BS.1770-4 calibration, a 0 dBFS stereo 1kHz sine measures 0.00 LUFS;
    // therefore amplitude 0.5 (-6.0206 dBFS) measures -6.02 LUFS and -6.0206 dBTP.
    check("AUDIO_MASTER.bs1770_1khz_sine",
          lu_sine.valid && std::abs(lu_sine.lufs - (-6.02)) < 0.15 && std::abs(lu_sine.true_peak_dbtp - (-6.0206)) < 0.05,
          "lufs=" + std::to_string(lu_sine.lufs) + " tp=" + std::to_string(lu_sine.true_peak_dbtp));

    // 2. 4-pass iterative loudness normalization to -14.0 LUFS + -1.0 dBTP brickwall limiter on quiet + spiky signal.
    std::vector<float> spiky(kFrames2s * 2, 0.0f);
    for (size_t i = 0; i < kFrames2s; ++i) {
        // Quiet body (~-26 LUFS) with periodic sharp 4-sample bursts near 0.45 amplitude so boosting hits limiter.
        float v = 0.045f * static_cast<float>(std::sin(2.0 * kPi * 600.0 * static_cast<double>(i) / kSR));
        if ((i % 12000) < 48) {
            v += 0.42f * static_cast<float>(std::sin(2.0 * kPi * 3500.0 * static_cast<double>(i) / kSR));
        }
        spiky[i * 2] = v;
        spiky[i * 2 + 1] = v;
    }
    const auto lu_norm = normalize_loudness_lufs(spiky, -14.0, -1.0);
    const auto lu_verify = measure_loudness_bs1770(spiky.data(), spiky.size() / 2);
    check("AUDIO_MASTER.normalize_minus14_and_limiter",
          spiky.size() == kFrames2s * 2 && lu_norm.valid && lu_verify.valid &&
          std::abs(lu_verify.lufs - (-14.0)) <= 0.5 && lu_verify.true_peak_dbtp <= -0.92,
          "lufs=" + std::to_string(lu_verify.lufs) + " tp=" + std::to_string(lu_verify.true_peak_dbtp));

    // 3. 7-stage Voice Isolation: speech burst (0.6s..1.4s) + constant 55Hz hum + white floor across 2.0s.
    std::vector<float> noisy(kFrames2s * 2, 0.0f);
    uint32_t rng = 0x12345678u;
    auto next_noise = [&]() -> float {
        rng = rng * 1664525u + 1013904223u;
        return (static_cast<float>(rng >> 8) / 8388608.0f) - 1.0f;
    };
    for (size_t i = 0; i < kFrames2s; ++i) {
        const double t = static_cast<double>(i) / kSR;
        const float hum = 0.08f * static_cast<float>(std::sin(2.0 * kPi * 55.0 * t));
        const float hiss = 0.03f * next_noise();
        float speech = 0.0f;
        if (t >= 0.60 && t <= 1.40) {
            speech = 0.22f * static_cast<float>(std::sin(2.0 * kPi * 440.0 * t))
                   + 0.14f * static_cast<float>(std::sin(2.0 * kPi * 1100.0 * t))
                   + 0.08f * static_cast<float>(std::sin(2.0 * kPi * 2200.0 * t));
        }
        noisy[i * 2] = std::clamp(speech + hum + hiss, -0.95f, 0.95f);
        noisy[i * 2 + 1] = noisy[i * 2];
    }
    const auto stems = build_voice_isolation_stems(noisy);
    const auto isolated_full = mix_voice_isolation_stems(stems, 100.0);

    auto rms_range = [](const std::vector<float>& buf, size_t a, size_t b) -> double {
        double sq = 0.0;
        for (size_t i = a; i < b; ++i) {
            const double m = 0.5 * (buf[i * 2] + buf[i * 2 + 1]);
            sq += m * m;
        }
        return std::sqrt(sq / std::max<size_t>(1, b - a));
    };
    const double in_noise_rms = rms_range(noisy, 2400, 22000);
    const double out_noise_rms = rms_range(isolated_full, 2400, 22000);
    const double in_speech_rms = rms_range(noisy, 31000, 64000);
    const double out_speech_rms = rms_range(isolated_full, 31000, 64000);
    const double in_snr_db = 20.0 * std::log10((in_speech_rms + 1e-9) / (in_noise_rms + 1e-9));
    const double out_snr_db = 20.0 * std::log10((out_speech_rms + 1e-9) / (out_noise_rms + 1e-9));
    check("AUDIO_MASTER.voice_isolation_snr",
          isolated_full.size() == noisy.size() && out_snr_db > in_snr_db + 6.0 && out_speech_rms > 0.08,
          "snr_in=" + std::to_string(in_snr_db) + "dB snr_out=" + std::to_string(out_snr_db) + "dB");
}

void test_fcpxml_and_reframe_export(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / "openeditroom_selftest_p35";
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    const std::string src_mp4 = path_to_generic_utf8(tmp_dir / "reframe_src.mp4");
    const bool made = generate_synthetic_test_mp4(src_mp4, 320, 180, 30.0, 2.0, 880.0);
    check("P35.synth_source", made);

    Project proj = Project::make_default();
    proj.width = 320;
    proj.height = 180;
    proj.fps = 30.0;

    MediaAsset asset;
    asset.id = generate_uuid();
    asset.path = src_mp4;
    asset.name = "reframe_src.mp4";
    asset.kind = MediaKind::Video;
    asset.duration = 2.0;
    asset.width = 320;
    asset.height = 180;
    asset.fps = 30.0;
    asset.has_audio = true;
    proj.assets.push_back(asset);

    const std::string link = generate_uuid();
    Clip v1;
    v1.id = generate_uuid();
    v1.track_id = proj.video_tracks[0].id;
    v1.kind = ClipKind::Video;
    v1.asset_id = asset.id;
    v1.link_id = link;
    v1.start = 0.0;
    v1.duration = 1.5;
    v1.transform = ClipTransform{1.15, 0.05, -0.02};
    proj.clips.push_back(v1);

    Clip a1;
    a1.id = generate_uuid();
    a1.track_id = proj.audio_tracks[0].id;
    a1.kind = ClipKind::Audio;
    a1.asset_id = asset.id;
    a1.link_id = link;
    a1.start = 0.0;
    a1.duration = 1.5;
    proj.clips.push_back(a1);

    Clip s2;
    s2.id = generate_uuid();
    s2.track_id = proj.video_tracks[0].id;
    s2.kind = ClipKind::Solid;
    s2.start = 1.5;
    s2.duration = 0.5;
    s2.transition_in = Transition{TransitionKind::Dissolve, 0.3};
    proj.clips.push_back(s2);

    Clip title;
    title.id = generate_uuid();
    title.track_id = proj.video_tracks[1].id;
    title.kind = ClipKind::Text;
    title.start = 0.2;
    title.duration = 1.0;
    title.text.text = "OpenEditroom & Resolve";
    proj.clips.push_back(title);

    Clip a2;
    a2.id = generate_uuid();
    a2.track_id = proj.audio_tracks[1].id;
    a2.kind = ClipKind::Audio;
    a2.asset_id = asset.id;
    a2.start = 0.5;
    a2.duration = 1.0;
    a2.gain_db = -6.0;
    proj.clips.push_back(a2);

    proj.markers = std::vector<Marker>{Marker{generate_uuid(), 1.0, "Beat Drop", "green"}};

    // 1. Export & validate FCPXML 1.10 document.
    const std::string xml_path = path_to_generic_utf8(tmp_dir / "timeline.fcpxml");
    std::string xml_err;
    const bool xml_ok = export_fcpxml_1_10(proj, "Phase 3 Demo", xml_path, &xml_err);
    const std::string xml = generate_fcpxml_1_10(proj, "Phase 3 Demo");
    Project proj_ntsc = proj;
    proj_ntsc.fps = 29.97;
    const std::string xml_ntsc = generate_fcpxml_1_10(proj_ntsc, "NTSC Demo");
    const bool xml_has_all =
        xml_ok &&
        xml.find("<fcpxml version=\"1.10\">") != std::string::npos &&
        xml.find("frameDuration=\"1/30s\"") != std::string::npos &&
        xml_ntsc.find("frameDuration=\"1001/30000s\"") != std::string::npos &&
        xml.find("<asset-clip ") != std::string::npos &&
        xml.find("lane=\"1\"") != std::string::npos &&
        xml.find("lane=\"-2\"") != std::string::npos &&
        xml.find("<transition name=\"Cross Dissolve\"") != std::string::npos &&
        xml.find("<marker ") != std::string::npos &&
        xml.find("<adjust-transform ") != std::string::npos &&
        xml.find("OpenEditroom &amp; Resolve") != std::string::npos &&
        xml.find("file:///") != std::string::npos;
    check("FCPXML.generate_1_10_valid", xml_has_all, "bytes=" + std::to_string(xml.size()));

    // 2. Vertical 9:16 Reframe + FSR 1.0 upscale + -14.0 LUFS broadcast mastering MP4 export.
    ExportOptions opts;
    opts.output_path = path_to_generic_utf8(tmp_dir / "vertical_master.mp4");
    opts.format = ExportFormat::Mp4;
    opts.codec = ExportCodec::H264;
    opts.width = 180;
    opts.height = 320;
    opts.fps = 30.0;
    opts.reframe_x = 0.25;
    opts.reframe_y = 0.50;
    opts.upscale_fsr1 = true;
    opts.target_lufs = -14.0;
    opts.true_peak_ceiling_dbtp = -1.0;

    const auto exp = export_project(proj, gpu, opts);
    const auto probed = probe_media_file(opts.output_path);
    check("EXPORT.reframe_vertical_and_lufs",
          exp.ok && probed.ok && probed.asset.width == 180 && probed.asset.height == 320 &&
          exp.measured_lufs.has_value() && std::abs(*exp.measured_lufs - (-14.0)) <= 0.6 &&
          exp.true_peak_dbtp.has_value() && *exp.true_peak_dbtp <= -0.92,
          "dim=" + std::to_string(probed.asset.width) + "x" + std::to_string(probed.asset.height) +
          " lufs=" + std::to_string(exp.measured_lufs.value_or(-999.0)) +
          " tp=" + std::to_string(exp.true_peak_dbtp.value_or(-999.0)));

    // 3. CJK + Latin title & caption RGBA rasterization + WGSL alpha overlay (no occlusion culling!).
    Project tproj = Project::make_default();
    tproj.width = 640;
    tproj.height = 360;
    tproj.fps = 30.0;

    Clip bg;
    bg.id = generate_uuid();
    bg.track_id = tproj.video_tracks[0].id;
    bg.kind = ClipKind::Solid;
    bg.start = 0.0;
    bg.duration = 2.0;
    bg.color = RGBA{0.08, 0.16, 0.35, 1.0}; // deep blue background
    tproj.clips.push_back(bg);

    Clip tc;
    tc.id = generate_uuid();
    tc.track_id = tproj.video_tracks[1].id;
    tc.kind = ClipKind::Text;
    tc.start = 0.0;
    tc.duration = 2.0;
    tc.text.text = "OpenEditroom 中文字幕";
    tc.text.size = 110.0;
    tc.text.bold = true;
    tc.text.color = RGBA{1.0, 0.29, 0.11, 1.0}; // vivid #FF4A1C orange
    tc.text.x = 0.5;
    tc.text.y = 0.45;
    tc.text.outline = TextOutline{true, RGBA::black(), 6.0};
    tc.text.shadow = TextShadow{true, RGBA::black(), 0.7, 10.0, 5.0};
    tproj.clips.push_back(tc);

    CaptionTrack cap;
    cap.hidden = false;
    cap.style.size = 64.0;
    cap.style.y = 0.82;
    cap.overrides = {CaptionOverride{0.0, "底部广播级字幕渲染验收"}};
    tproj.captions = cap;

    DecoderPool tpool(2);
    const auto frame = render_project_frame(tproj, 0.5, 640, 360, tpool, gpu);
    // Corner pixel (4, 4) must remain deep blue background; center band must contain vivid orange title pixels;
    // lower caption band must contain bright white caption pixels.
    const size_t c0 = (4u * 640u + 4u) * 4u;
    const bool bg_intact = frame[c0 + 2] > 75 && frame[c0 + 0] < 35;
    int orange_px = 0;
    for (uint32_t y = 110; y < 220; ++y) {
        for (uint32_t x = 60; x < 580; ++x) {
            const size_t o = (static_cast<size_t>(y) * 640u + x) * 4u;
            if (frame[o + 0] > 180 && frame[o + 2] < 80) ++orange_px;
        }
    }
    int white_cap_px = 0;
    for (uint32_t y = 260; y < 340; ++y) {
        for (uint32_t x = 80; x < 560; ++x) {
            const size_t o = (static_cast<size_t>(y) * 640u + x) * 4u;
            if (frame[o + 0] > 200 && frame[o + 1] > 200 && frame[o + 2] > 200) ++white_cap_px;
        }
    }
    check("TEXT_RENDER.cjk_title_and_caption_pixels",
          bg_intact && orange_px > 200 && white_cap_px > 80,
          "bg=(" + std::to_string(frame[c0]) + "," + std::to_string(frame[c0 + 1]) + "," + std::to_string(frame[c0 + 2]) +
          ") title_px=" + std::to_string(orange_px) + " caption_px=" + std::to_string(white_cap_px));

    // 4. AudioMixerCore track auto-ducking (A2 duck_under A1 by -12 dB).
    Project dproj = Project::make_default();
    dproj.audio_tracks[1].duck_under = dproj.audio_tracks[0].id;
    dproj.audio_tracks[1].duck_db = -12.0;

    Clip voice_c;
    voice_c.id = generate_uuid();
    voice_c.track_id = dproj.audio_tracks[0].id;
    voice_c.kind = ClipKind::Audio;
    voice_c.asset_id = "DUCK_VOICE";
    voice_c.start = 0.0;
    voice_c.duration = 1.0;
    dproj.clips.push_back(voice_c);

    Clip music_c;
    music_c.id = generate_uuid();
    music_c.track_id = dproj.audio_tracks[1].id;
    music_c.kind = ClipKind::Audio;
    music_c.asset_id = "DUCK_MUSIC";
    music_c.start = 0.0;
    music_c.duration = 3.0;
    dproj.clips.push_back(music_c);

    // Register voice (constant 0.4 DC on 0..1s) and music (constant 0.5 DC on 0..3s) — mute A1? No, measure delta.
    // To isolate A2's ducked gain cleanly, set voice = 0.4 sine @ 1kHz, music = 0.5 DC, then average (eliminates sine).
    AudioMixerCore dmix;
    dmix.set_project(dproj);
    std::vector<float> v_pcm(48000 * 2, 0.0f);
    for (size_t i = 0; i < 48000; ++i) {
        const float s = 0.4f * static_cast<float>(std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / 48000.0));
        v_pcm[i * 2] = s;
        v_pcm[i * 2 + 1] = s;
    }
    std::vector<float> m_pcm(48000 * 3 * 2, 0.5f);
    dmix.register_pcm_asset("DUCK_VOICE", std::move(v_pcm));
    dmix.register_pcm_asset("DUCK_MUSIC", std::move(m_pcm));

    std::vector<float> blk_ducked(4800 * 2, 0.0f);
    std::vector<float> blk_full(4800 * 2, 0.0f);
    dmix.render_block(24000, blk_ducked.data(), 4800);       // t = 0.5s (voice active -> A2 ducked by -12 dB -> ~0.1255)
    dmix.render_block(48000 * 2, blk_full.data(), 4800);     // t = 2.0s (voice silent >0.5s release -> A2 full -> ~0.5)
    double mean_ducked = 0.0, mean_full = 0.0;
    for (size_t i = 0; i < 4800; ++i) {
        mean_ducked += blk_ducked[i * 2];
        mean_full += blk_full[i * 2];
    }
    mean_ducked /= 4800.0;
    mean_full /= 4800.0;
    const double duck_ratio_db = 20.0 * std::log10(std::max(1e-6, mean_ducked) / std::max(1e-6, mean_full));
    check("AUDIO_MIXER.duck_under_auto_ducking",
          std::abs(mean_full - 0.5) < 0.02 && std::abs(duck_ratio_db - (-12.0)) < 0.6,
          "full=" + std::to_string(mean_full) + " ducked=" + std::to_string(mean_ducked) + " delta_db=" + std::to_string(duck_ratio_db));
}

void test_mcp_server_44_tools_and_sandbox(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / "openeditroom_selftest_mcp";
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);
    const std::string synth_mp4 = path_to_generic_utf8(tmp_dir / "mcp_clip.mp4");
    const bool made_mp4 = generate_synthetic_test_mp4(synth_mp4, 320, 180, 30.0, 3.0);
    check("MCP.synthetic_media", made_mp4);

    // Seed a sidecar .srt so get_transcript & search_media(said=...) can be verified offline.
    {
        std::ofstream srt(tmp_dir / "mcp_clip.srt", std::ios::binary | std::ios::trunc);
        srt << "1\n00:00:00,200 --> 00:00:01,400\nHello OpenEditroom team.\n\n"
            << "2\n00:00:02,100 --> 00:00:02,800\nCut on the beat!\n";
    }

    DecoderPool decoders(4);
    McpEngine engine(decoders, gpu);
    McpHttpServer server(engine);
    const bool started = server.start(0); // Ephemeral port on 127.0.0.1
    check("MCP_HTTP.started", started && server.listening_port() > 0, server.endpoint());
    if (!started) return;

    const uint16_t port = server.listening_port();

    // 1. DNS Rebinding & HTTP method guards
    const auto evil_host = loopback_http_request(port, "POST", "/mcp", "{}", "evil.example.com");
    const auto evil_origin = loopback_http_request(port, "POST", "/mcp", "{}", "127.0.0.1", "https://evil.example.com");
    const auto wrong_path = loopback_http_request(port, "POST", "/wrong", "{}", "127.0.0.1");
    const auto wrong_method = loopback_http_request(port, "GET", "/mcp", "", "127.0.0.1");
    check("MCP_HTTP.dns_rebinding_guard",
          evil_host.status_code == 403 && evil_origin.status_code == 403 &&
          wrong_path.status_code == 404 && wrong_method.status_code == 405,
          "evilHost=" + std::to_string(evil_host.status_code) + ", evilOrigin=" + std::to_string(evil_origin.status_code));

    // 2. Real JSON-RPC initialize + tools/list == 56 full-software tools
    const auto init_resp = loopback_http_request(
        port, "POST", "/mcp",
        R"({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"claude-code","version":"1.0"}}})",
        "127.0.0.1:" + std::to_string(port));
    check("MCP_HTTP.initialize",
          init_resp.status_code == 200 && !init_resp.session_id.empty() &&
          init_resp.body.find("\"version\":\"0.5.0\"") != std::string::npos,
          "session=" + init_resp.session_id.substr(0, 8));

    const auto list_resp = loopback_http_request(
        port, "POST", "/mcp",
        R"({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}})",
        "127.0.0.1:" + std::to_string(port), "", init_resp.session_id);
    int tool_count = 0;
    if (list_resp.status_code == 200) {
        auto j = nlohmann::json::parse(list_resp.body);
        tool_count = static_cast<int>(j["result"]["tools"].size());
    }
    check("MCP_TOOLS.exact_56", tool_count == 56, "count=" + std::to_string(tool_count));

    auto rpc_tool = [&](const std::string& name, const nlohmann::json& args, const std::string& draft_tok = "") -> nlohmann::json {
        const std::string p = draft_tok.empty() ? "/mcp" : ("/mcp?draft=" + draft_tok);
        nlohmann::json req = {{"jsonrpc", "2.0"}, {"id", 99}, {"method", "tools/call"}, {"params", {{"name", name}, {"arguments", args}}}};
        auto r = loopback_http_request(port, "POST", p, req.dump(), "127.0.0.1:" + std::to_string(port), "", init_resp.session_id);
        return nlohmann::json::parse(r.body)["result"];
    };

    // 3. Full workflow across MCP tools + image responses + transcript/notes search
    const auto r_looks = rpc_tool("list_looks", nlohmann::json::object());
    const auto looks_arr = nlohmann::json::parse(r_looks["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.list_looks_8", !r_looks.value("isError", true) && looks_arr.size() == 8);

    const auto r_imp = rpc_tool("import_media", {{"paths", nlohmann::json::array({synth_mp4})}});
    const auto imp_j = nlohmann::json::parse(r_imp["content"][0]["text"].get<std::string>());
    const std::string asset_id = imp_j["imported"][0]["id"].get<std::string>();
    check("MCP_TOOLS.import_and_list", !asset_id.empty());

    const auto r_ana = rpc_tool("analyze_media", {{"asset_id", asset_id}, {"moment_length", 1.5}});
    const auto ana_j = nlohmann::json::parse(r_ana["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.analyze_media", !r_ana.value("isError", true) && ana_j.contains("best_moments"));

    const auto r_tr = rpc_tool("get_transcript", {{"asset_id", asset_id}, {"words", true}});
    const auto tr_j = nlohmann::json::parse(r_tr["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.get_transcript", tr_j.value("status", "") == "ready" && tr_j["sentences"].size() == 2);

    const auto r_look = rpc_tool("look_at_media", {{"asset_id", asset_id}, {"frames", 4}});
    check("MCP_TOOLS.look_at_media_jpeg",
          !r_look.value("isError", true) && r_look["content"][0].value("type", "") == "image" &&
          r_look["content"][0].value("mimeType", "") == "image/jpeg" &&
          r_look["content"][0].value("data", "").size() > 500);

    const auto r_note = rpc_tool("note_media", {{"asset_id", asset_id}, {"notes", "0-3s vibrant rainbow test pattern"}});
    const auto r_search = rpc_tool("search_media", {{"shows", "rainbow"}, {"said", "OpenEditroom"}});
    const auto search_j = nlohmann::json::parse(r_search["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.note_and_search",
          !r_note.value("isError", true) && search_j["found"].size() == 1);

    // 4. Perform a multi-step edit sequence (recording exact Undo count) then undo all the way back to 0 clips!
    int edit_steps = 0;
    const auto r_add = rpc_tool("add_clip", {{"asset_id", asset_id}, {"start", 0.0}, {"duration", 2.5}});
    ++edit_steps;
    const auto add_j = nlohmann::json::parse(r_add["content"][0]["text"].get<std::string>());
    const std::string clip_id = add_j["added"][0]["id"].get<std::string>();

    const auto r_frame = rpc_tool("get_frame", {{"time", 0.5}});
    check("MCP_TOOLS.get_frame_png",
          !r_frame.value("isError", true) && r_frame["content"][0].value("mimeType", "") == "image/png" &&
          r_frame["content"][0].value("data", "").size() > 500);

    check("MCP_TOOLS.add_title", !rpc_tool("add_title", {{"text", "Opening"}, {"start", 0.0}, {"duration", 2.0}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.add_solid", !rpc_tool("add_solid", {{"color", "#FF4A1C"}, {"start", 2.5}, {"duration", 1.0}, {"track", "V1"}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_grade", !rpc_tool("set_grade", {{"clip_ids", {clip_id}}, {"look", "Warm film"}, {"exposure", 0.4}, {"shadows", {{"x", 0.2}, {"y", -0.1}}}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_transform", !rpc_tool("set_transform", {{"clip_id", clip_id}, {"scale", 1.25}, {"zoom", "in"}, {"x_move", "in"}, {"x_from", -0.15}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_effects", !rpc_tool("set_effects", {{"clip_id", clip_id}, {"mask", {{"corners", 40}, {"shadow", 25}}}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_speed", !rpc_tool("set_speed", {{"clip_id", clip_id}, {"speed", 2.0}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_marker", !rpc_tool("set_marker", {{"time", 1.0}, {"name", "Hit"}, {"color", "green"}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_in_out", !rpc_tool("set_in_out", {{"in", 0.0}, {"out", 2.0}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.split_clip", !rpc_tool("split_clip", {{"clip_id", clip_id}, {"at", 0.5}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.duplicate_clip", !rpc_tool("duplicate_clip", {{"clip_id", clip_id}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.freeze_frame", !rpc_tool("freeze_frame", {{"clip_id", clip_id}, {"at", 0.25}, {"seconds", 0.5}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_captions", !rpc_tool("set_captions", {{"size", 56}, {"highlight", true}}).value("isError", true));
    ++edit_steps;
    check("MCP_TOOLS.set_sequence", !rpc_tool("set_sequence", {{"width", 1920}, {"height", 1080}, {"fps", 60}}).value("isError", true));
    ++edit_steps;
    const auto r_duck = rpc_tool("set_track", {{"track", "A2"}, {"duck_under", "A1"}, {"duck_db", -14.0}});
    const std::string duck_txt = r_duck.contains("content") && r_duck["content"].is_array() && !r_duck["content"].empty()
        ? r_duck["content"][0].value("text", "") : "";
    check("MCP_TOOLS.set_track_duck_under",
          !r_duck.value("isError", true) && duck_txt.find("\"duck_under\": \"A1\"") != std::string::npos,
          duck_txt);
    ++edit_steps;

    // 5. Draft sandbox isolation test (?draft=<token>)
    const size_t live_clips_before_draft = engine.snapshot_project().clips.size();
    const std::string draft_tok = engine.open_draft();
    const auto r_dtitle = rpc_tool("add_title", {{"text", "Draft Only"}, {"start", 4.0}, {"duration", 2.0}}, draft_tok);
    const auto r_dblocked = rpc_tool("export", nlohmann::json::object(), draft_tok);
    const auto diff = engine.compute_draft_diff(draft_tok);
    check("MCP_DRAFT.isolated_and_diff",
          !r_dtitle.value("isError", true) && r_dblocked.value("isError", false) &&
          engine.snapshot_project().clips.size() == live_clips_before_draft &&
          diff["added"].size() == 1);
    engine.close_draft(draft_tok);

    // 6. Undo every single live edit step back to empty timeline (0 clips)
    int undone = 0;
    while (undone < edit_steps + 5) {
        const auto r_undo = rpc_tool("history", {{"action", "undo"}});
        if (r_undo.value("isError", false)) break;
        ++undone;
    }
    check("MCP_HISTORY.undo_all_to_zero",
          undone == edit_steps && engine.snapshot_project().clips.empty(),
          "undone=" + std::to_string(undone) + "/" + std::to_string(edit_steps) +
          ", clips_left=" + std::to_string(engine.snapshot_project().clips.size()));

    // 7. Full-Software AI Control Suite checks (tools 45..56 + FCPXML + Scopes + Loudness + Batch + UI)
    const auto r_batch_ok = rpc_tool("batch_edit", {
        {"steps", nlohmann::json::array({
            {{"tool", "add_track"}, {"arguments", {{"kind", "video"}}}},
            {{"tool", "add_clip"}, {"arguments", {{"asset_id", asset_id}, {"start", 0.0}, {"duration", 1.5}}}},
            {{"tool", "add_solid"}, {"arguments", {{"color", "#1144AA"}, {"start", 3.0}, {"duration", 1.0}, {"track", "V1"}}}},
            {{"tool", "close_gaps"}, {"arguments", {{"track", "V1"}}}},
            {{"tool", "delete_track"}, {"arguments", {{"track", "V3"}}}}
        })}
    });
    const auto batch_j = nlohmann::json::parse(r_batch_ok["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.batch_edit_and_close_gaps",
          !r_batch_ok.value("isError", true) && batch_j.value("completed", 0) == 5 &&
          engine.snapshot_project().duration() < 2.6,
          "dur=" + std::to_string(engine.snapshot_project().duration()));

    // Verify batch_edit atomic rollback on mid-batch error
    const size_t clips_before_bad_batch = engine.snapshot_project().clips.size();
    const auto r_batch_fail = rpc_tool("batch_edit", {
        {"steps", nlohmann::json::array({
            {{"tool", "add_title"}, {"arguments", {{"text", "Should Rollback"}, {"start", 0.0}, {"duration", 1.0}}}},
            {{"tool", "delete_track"}, {"arguments", {{"track", "V99"}}}}
        })}
    });
    check("MCP_TOOLS.batch_edit_atomic_rollback",
          r_batch_fail.value("isError", false) && engine.snapshot_project().clips.size() == clips_before_bad_batch);

    // 64-bin Luma Histogram Scope & BS.1770-4 Loudness Meter
    const auto r_hist = rpc_tool("get_histogram", {{"time", 0.3}});
    const auto hist_j = nlohmann::json::parse(r_hist["content"][0]["text"].get<std::string>());
    const double h_mean = hist_j.value("mean_luma", -1.0);
    const double h_p5 = hist_j.value("p5", -1.0);
    const double h_p50 = hist_j.value("p50", -1.0);
    const double h_p95 = hist_j.value("p95", -1.0);
    check("MCP_TOOLS.get_histogram_64bin",
          !r_hist.value("isError", true) && hist_j["bins_64"].size() == 64 &&
          h_mean >= 0.0 && h_mean <= 1.0 && h_p5 <= h_p50 && h_p50 <= h_p95 &&
          hist_j.value("clipped_black_pct", 999.0) <= 100.0 && hist_j.value("clipped_white_pct", 999.0) <= 100.0,
          "mean=" + std::to_string(h_mean) + " p50=" + std::to_string(h_p50));

    const auto r_loud = rpc_tool("measure_loudness", nlohmann::json::object());
    const auto loud_j = nlohmann::json::parse(r_loud["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.measure_loudness_bs1770",
          !r_loud.value("isError", true) && loud_j.value("valid", false) && loud_j["integrated_lufs"].is_number(),
          "lufs=" + loud_j["integrated_lufs"].dump());

    // FCPXML export via MCP export tool
    const std::string mcp_fcpxml = path_to_generic_utf8(tmp_dir / "mcp_out.fcpxml");
    const auto r_fcp = rpc_tool("export", {{"format", "fcpxml"}, {"output_path", mcp_fcpxml}});
    check("MCP_TOOLS.export_fcpxml", !r_fcp.value("isError", true) && fs::exists(utf8_to_path(mcp_fcpxml)));

    // Draft sandbox managed purely through MCP draft_session tool
    const auto r_dopen = rpc_tool("draft_session", {{"action", "open"}});
    const std::string dtok2 = nlohmann::json::parse(r_dopen["content"][0]["text"].get<std::string>()).value("token", "");
    const auto r_dedit = rpc_tool("add_title", {{"text", "Draft Committed"}, {"start", 0.0}, {"duration", 1.0}}, dtok2);
    const auto r_ddiff = rpc_tool("draft_session", {{"action", "diff"}, {"token", dtok2}});
    const auto r_dcommit = rpc_tool("draft_session", {{"action", "commit"}, {"token", dtok2}});
    check("MCP_TOOLS.draft_session_lifecycle",
          !dtok2.empty() && !r_dedit.value("isError", true) && !r_ddiff.value("isError", true) && !r_dcommit.value("isError", true));

    // Bidirectional UI control & workspace state inspection (including Phase 4 modal:"magic")
    const auto r_ui = rpc_tool("set_ui_state", {{"theme", "amber"}, {"tool", "blade"}, {"media_filter", "video"}, {"modal", "magic"}, {"toast", "AI Active"}});
    const auto r_ws = rpc_tool("get_workspace_state", nlohmann::json::object());
    const auto ws_j = nlohmann::json::parse(r_ws["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.ui_and_workspace_state",
          !r_ui.value("isError", true) && !r_ws.value("isError", true) &&
          ws_j["ui"].value("theme", "") == "amber" && ws_j["ui"].value("tool", "") == "blade" &&
          ws_j["ui"].value("modal", "") == "magic" && ws_j.value("tool_count", 0) == 56);

    // Project lifecycle: save_project(path) -> new_project -> open_project(path) -> remove_media
    const std::string saved_room = path_to_generic_utf8(tmp_dir / "mcp_saved.room");
    const auto r_save = rpc_tool("save_project", {{"path", saved_room}});
    const auto r_new = rpc_tool("new_project", {{"title", "Fresh.room"}, {"width", 1080}, {"height", 1920}, {"fps", 60}});
    const bool new_ok = !r_new.value("isError", true) && engine.snapshot_project().width == 1080 && engine.snapshot_project().clips.empty();
    const auto r_open = rpc_tool("open_project", {{"path", saved_room}});
    const bool open_ok = !r_open.value("isError", true) && !engine.snapshot_project().clips.empty();
    const auto r_rm = rpc_tool("remove_media", {{"asset_ids", {asset_id}}, {"remove_clips", true}});
    check("MCP_TOOLS.project_lifecycle_and_remove_media",
          !r_save.value("isError", true) && new_ok && open_ok &&
          !r_rm.value("isError", true) && engine.snapshot_project().assets.empty());

    server.stop();
}

void test_phase4_magic_fastpath_and_swarm(WgpuCompositor& gpu) {
    Project p = Project::make_default();
    MediaAsset a;
    a.id = "a_sea";
    a.kind = MediaKind::Video;
    a.name = "ocean_sunrise.mp4";
    a.path = "/tmp/ocean_sunrise.mp4";
    a.duration = 6.0;
    a.width = 1920;
    a.height = 1080;
    a.fps = 30.0;
    a.has_audio = true;
    p.assets.push_back(a);

    Clip c1;
    c1.id = "c_ocean";
    c1.track_id = p.video_tracks[0].id;
    c1.kind = ClipKind::Video;
    c1.asset_id = "a_sea";
    c1.start = 0.0;
    c1.duration = 4.0;
    Clip c2;
    c2.id = "c_host";
    c2.track_id = p.video_tracks[0].id;
    c2.kind = ClipKind::Video;
    c2.asset_id = "a_sea";
    c2.start = 4.0;
    c2.duration = 3.0;
    p.clips.push_back(c1);
    p.clips.push_back(c2);

    Marker mk;
    mk.id = "m1";
    mk.time = 2.5;
    mk.name = "BeatDrop";
    mk.tint = "green";
    p.markers = std::vector<Marker>{mk};

    // 1. @mention resolution (@playhead, @marker:, @clip:, @track:)
    const auto p_mention = plan_magic_fast_path(
        p,
        "Split @clip:ocean at @marker:BeatDrop on @track:V1",
        MagicContext{1.0, "c_host"});
    check("MAGIC_MENTION.resolve_playhead_marker_clip_track",
          p_mention.matched && p_mention.route == "split_clip" &&
          p_mention.steps.size() == 1 &&
          p_mention.steps[0].arguments.value("clip_id", "") == "c_ocean" &&
          std::abs(p_mention.steps[0].arguments.value("at", 0.0) - 2.5) < 1e-6 &&
          p_mention.resolved_mentions["mentions"].size() == 3,
          p_mention.resolved_mentions.dump());

    // 2. Chinese deterministic look & batch transition routing
    const auto p_look = plan_magic_fast_path(
        p,
        "\xE5\x85\xA8\xE7\x89\x87\xE5\x8A\xA0\xE7\x94\xB5\xE5\xBD\xB1\xE6\x84\x9F\xE8\xB0\x83\xE8\x89\xB2", // 全片加电影感调色
        MagicContext{0.0, ""});
    const auto p_trans = plan_magic_fast_path(
        p,
        "\xE5\x85\xA8\xE9\x83\xA8\xE5\x8A\xA0\xE5\x8F\xA0\xE5\x8C\x96\xE8\xBD\xAC\xE5\x9C\xBA 0.6s", // 全部加叠化转场 0.6s
        MagicContext{0.0, ""});
    check("MAGIC_FASTPATH.zh_look_and_transitions",
          p_look.matched && p_look.route == "color_grade" &&
          p_look.steps[0].arguments.value("look", "") == "Film print" &&
          p_look.steps[0].arguments["clip_ids"].size() == 2 &&
          p_trans.matched && p_trans.route == "transitions" &&
          p_trans.steps.size() == 1 &&
          std::abs(p_trans.steps[0].arguments.value("duration", 0.0) - 0.6) < 1e-6);

    // 3. Chinese title / chroma key / ducking / loudness / theme
    const auto p_title = plan_magic_fast_path(
        p,
        "\xE5\x9C\xA8 @playhead \xE5\x8A\xA0\xE6\xA0\x87\xE9\xA2\x98 \"\xE5\xA4\x8F\xE6\x97\xA5\xE6\xB5\xB7\xE9\xA3\x8E\"", // 在 @playhead 加标题 "夏日海风"
        MagicContext{1.5, ""});
    const auto p_chroma = plan_magic_fast_path(
        p,
        "\xE5\xBC\x80\xE5\x90\xAF\xE7\xBB\xBF\xE5\xB9\x95\xE6\x8A\xA0\xE5\x83\x8F", // 开启绿幕抠像
        MagicContext{4.5, "c_host"});
    const auto p_duck = plan_magic_fast_path(
        p,
        "\xE8\x83\x8C\xE6\x99\xAF\xE9\x9F\xB3\xE8\x87\xAA\xE5\x8A\xA8\xE9\x97\xAA\xE9\x81\xBF", // 背景音自动闪避
        MagicContext{0.0, ""});
    const auto p_lufs = plan_magic_fast_path(
        p,
        "\xE6\xB5\x8B\xE5\x93\x8D\xE5\xBA\xA6", // 测响度
        MagicContext{0.0, ""});
    const auto p_theme = plan_magic_fast_path(
        p,
        "\xE5\x88\x87\xE6\x8D\xA2\xE7\x90\xA5\xE7\x8F\x80\xE4\xB8\xBB\xE9\xA2\x98", // 切换琥珀主题
        MagicContext{0.0, ""});
    check("MAGIC_FASTPATH.zh_title_chroma_duck_lufs_theme",
          p_title.matched && p_title.steps[0].arguments.value("text", "") == "\xE5\xA4\x8F\xE6\x97\xA5\xE6\xB5\xB7\xE9\xA3\x8E" &&
          std::abs(p_title.steps[0].arguments.value("start", -1.0) - 1.5) < 1e-6 &&
          p_chroma.matched && p_chroma.route == "chroma_key" &&
          p_duck.matched && p_duck.route == "audio_ducking" &&
          p_lufs.matched && !p_lufs.mutates_project &&
          p_theme.matched && p_theme.steps[0].arguments.value("theme", "") == "amber");

    // 4. Open-ended creative request must NOT falsely trigger fast-path (hands off to LLM Tier 2)
    const auto p_complex = plan_magic_fast_path(
        p,
        "Re-structure the opening 15 seconds into a dramatic suspense trailer with custom narrative pacing",
        MagicContext{0.0, ""});
    check("MAGIC_FASTPATH.unmatched_falls_back_to_llm", !p_complex.matched && p_complex.steps.empty());

    // 5. Swarm anchor-zone mapping across all 5 screen zones + UTF-8 safe Chinese title truncation
    const auto sw_grade = describe_swarm_event_for_tool("Claude", "set_grade", {{"look", "Warm film"}});
    const auto sw_media = describe_swarm_event_for_tool("Codex", "load_demo_media", nlohmann::json::object());
    const auto sw_split = describe_swarm_event_for_tool("Antigravity", "split_clip", nlohmann::json::object());
    const auto sw_export = describe_swarm_event_for_tool("Magic AI", "export", nlohmann::json::object());
    const auto sw_title = describe_swarm_event_for_tool("Magic AI", "add_title", {{"text", "\xE8\xBF\x99\xE6\x98\xAF\xE4\xB8\x80\xE4\xB8\xAA\xE8\xB6\x85\xE9\x95\xBF\xE7\x9A\x84\xE4\xB8\xAD\xE6\x96\x87\xE6\xA0\x87\xE9\xA2\x98\xE6\xB5\x8B\xE8\xAF\x95\xE5\xAD\x97\xE7\xAC\xA6\xE4\xB8\xB2"}});
    check("MAGIC_SWARM.tool_zone_mapping_and_utf8",
          sw_grade.value("zone", "") == "inspector" &&
          sw_media.value("zone", "") == "media" &&
          sw_split.value("zone", "") == "timeline" &&
          sw_export.value("zone", "") == "topbar" &&
          sw_title.value("zone", "") == "preview" &&
          !sw_title.dump().empty());

    // 6. Execute fast-path plan end-to-end inside an isolated McpEngine Draft sandbox -> Diff -> Commit!
    DecoderPool decoders(2);
    McpEngine engine(decoders, gpu);
    engine.load_project(p);
    const std::string draft_tok = engine.open_draft();
    for (const auto& stp : p_title.steps) {
        const auto r = engine.call_tool(stp.tool, stp.arguments, "Magic AI", draft_tok);
        check("MAGIC_DRAFT.step_exec_" + stp.tool, !r.value("isError", true));
    }
    const auto diff = engine.compute_draft_diff(draft_tok);
    const bool isolated_ok = engine.snapshot_project().clips.size() == 2 && diff["added"].size() == 1;
    const bool committed = engine.commit_draft(draft_tok);
    const bool applied_ok = engine.snapshot_project().clips.size() == 3;
    check("MAGIC_DRAFT.fastpath_execute_diff_commit", isolated_ok && committed && applied_ok,
          "added=" + std::to_string(diff["added"].size()) + ", liveAfterCommit=" + std::to_string(engine.snapshot_project().clips.size()));

    // 7. Regression guard for QA-discovered P0 Bug: still image clip rendered at multiple non-zero timeline timestamps
    {
        const fs::path tmp_img_dir = fs::temp_directory_path() / "openeditroom_selftest_img";
        std::error_code ec;
        fs::create_directories(tmp_img_dir, ec);
        // Generate a bright green 64x64 BMP still image (lossless, zero external deps)
        const fs::path bmp_path = tmp_img_dir / "green_still.bmp";
        {
            const uint32_t w = 64, h = 64, row_bytes = w * 3, img_bytes = row_bytes * h, file_size = 54 + img_bytes;
            std::vector<uint8_t> bmp(file_size, 0);
            bmp[0] = 'B'; bmp[1] = 'M';
            std::memcpy(&bmp[2], &file_size, 4);
            const uint32_t off = 54, bih = 40;
            const uint16_t planes = 1, bpp = 24;
            std::memcpy(&bmp[10], &off, 4);
            std::memcpy(&bmp[14], &bih, 4);
            std::memcpy(&bmp[18], &w, 4);
            std::memcpy(&bmp[22], &h, 4);
            std::memcpy(&bmp[26], &planes, 2);
            std::memcpy(&bmp[28], &bpp, 2);
            std::memcpy(&bmp[34], &img_bytes, 4);
            for (uint32_t i = 0; i < w * h; ++i) {
                bmp[54 + i * 3 + 0] = 20;  // B
                bmp[54 + i * 3 + 1] = 230; // G
                bmp[54 + i * 3 + 2] = 30;  // R
            }
            std::ofstream ofs(bmp_path, std::ios::binary | std::ios::trunc);
            ofs.write(reinterpret_cast<const char*>(bmp.data()), static_cast<std::streamsize>(bmp.size()));
        }
        Project ip = Project::make_default();
        ip.width = 160; ip.height = 90;
        const auto pr = probe_media_file(path_to_generic_utf8(bmp_path));
        if (pr.ok) {
            ip.assets.push_back(pr.asset);
            Clip ic;
            ic.id = "still_1";
            ic.track_id = ip.video_tracks[0].id;
            ic.kind = ClipKind::Image;
            ic.asset_id = pr.asset.id;
            ic.start = 1.0;
            ic.duration = 4.0;
            ip.clips.push_back(ic);
            DecoderPool img_pool(2);
            const auto f1 = render_project_frame(ip, 1.5, 160, 90, img_pool, gpu);
            const auto f2 = render_project_frame(ip, 3.2, 160, 90, img_pool, gpu);
            const size_t mid = (45 * 160 + 80) * 4;
            const bool f1_ok = f1.size() > mid + 2 && f1[mid + 1] > 200 && f1[mid + 0] < 60;
            const bool f2_ok = f2.size() > mid + 2 && f2[mid + 1] > 200 && f2[mid + 0] < 60;
            check("IMAGE_OVERLAY.still_image_at_nonzero_time", f1_ok && f2_ok,
                  "t1.5_rgb=(" + std::to_string(f1[mid]) + "," + std::to_string(f1[mid + 1]) + "," + std::to_string(f1[mid + 2]) + ") "
                  "t3.2_rgb=(" + std::to_string(f2[mid]) + "," + std::to_string(f2[mid + 1]) + "," + std::to_string(f2[mid + 2]) + ")");
        } else {
            check("IMAGE_OVERLAY.still_image_at_nonzero_time", false, "probe failed: " + pr.error);
        }
    }
}

} // namespace

int main(int argc, char** argv) {
    const fs::path exe_dir = current_exe_dir(argv[0]);
    bool do_selftest = false;
    bool allow_no_gpu = false;
    bool do_mcp = false;
    bool do_mcp_serve = false;
    uint16_t mcp_port = McpEngine::kDefaultPort;
    std::string mcp_from;
    std::string mcp_launch;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--version") {
            std::cout << "openeditroom-cli 0.5.0 (Phase 4 Magic AI & Swarm | C++20 + FFmpeg 9.1 LGPL + wgpu-native WGSL + miniaudio + 56 MCP Tools)\n";
            return 0;
        } else if (arg == "--selftest") {
            do_selftest = true;
        } else if (arg == "--allow-no-gpu") {
            allow_no_gpu = true;
        } else if (arg == "--mcp") {
            do_mcp = true;
        } else if (arg == "--mcp-serve") {
            do_mcp_serve = true;
        } else if (arg == "--port" && i + 1 < argc) {
            mcp_port = static_cast<uint16_t>(std::stoi(argv[++i]));
        } else if (arg == "--from" && i + 1 < argc) {
            mcp_from = argv[++i];
        } else if (arg == "--launch" && i + 1 < argc) {
            mcp_launch = argv[++i];
        }
    }

    if (do_mcp) {
        return run_mcp_stdio_bridge(mcp_port, mcp_from, mcp_launch);
    }

    if (do_mcp_serve) {
        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        DecoderPool decoders(8);
        McpEngine engine(decoders, gpu);
        McpHttpServer server(engine);
        if (!server.start(mcp_port)) {
            std::cerr << "Failed to start MCP server on port " << mcp_port << "\n";
            return 1;
        }
        std::cerr << "[OpenEditroom] Headless MCP server listening at " << server.endpoint() << "\n";
        std::string wait_line;
        while (std::getline(std::cin, wait_line)) {
            if (wait_line == "quit" || wait_line == "exit") break;
        }
        server.stop();
        return 0;
    }

    if (do_selftest) {
        std::cerr << "=== OpenEditroom Headless Self-Test (Phase 4) ===\n";
        test_room_roundtrip_and_passthrough();
        test_undo_redo_200();
        test_speed_ramp_math();
        test_nle_sticky_and_gaps();

        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        test_wgpu_wgsl_pixel_truth(gpu, allow_no_gpu);
        test_audio_mixer_crossfade();
        test_media_decode_scrub_and_export(gpu);
        test_beat_detection_128bpm();
        test_clip_quality_and_auto_edit(gpu);
        test_looks_and_cube_lut(gpu);
        test_gpu_effects_pipeline(gpu);
        test_log_hdr_and_fsr1(gpu);
        test_audio_mastering_and_voice_isolation();
        test_fcpxml_and_reframe_export(gpu);
        test_mcp_server_44_tools_and_sandbox(gpu);
        test_phase4_magic_fastpath_and_swarm(gpu);

        std::cerr << "=== Summary: " << g_passed << " passed, " << g_failed << " failed ===\n";
        if (g_failed == 0) {
            std::cerr << "SELFTEST OK\n";
            return 0;
        }
        std::cerr << "SELFTEST FAIL\n";
        return 1;
    }

    std::cout << "OpenEditroom Native CLI v0.3.0\n"
              << "Usage:\n"
              << "  openeditroom-cli --selftest [--allow-no-gpu]\n"
              << "  openeditroom-cli --mcp [--port 47920] [--from <client>] [--launch <cmd>]\n"
              << "  openeditroom-cli --mcp-serve [--port 47920]\n"
              << "  openeditroom-cli --version\n";
    return 0;
}
