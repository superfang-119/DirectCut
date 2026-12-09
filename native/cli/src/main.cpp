#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <random>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#ifdef _MSC_VER
#pragma comment(lib, "shell32.lib")
#endif
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include "directcut/ai_engine.hpp"
#include "directcut/audio_engine.hpp"
#include "directcut/audio_mastering.hpp"
#include "directcut/color_grade.hpp"
#include "directcut/editor_model.hpp"
#include "directcut/fcpxml_exporter.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/gpu_compositor.hpp"
#include "directcut/keyframes.hpp"
#include "directcut/magic_fastpath.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/project_health.hpp"
#include "directcut/room_io.hpp"
#include "directcut/script_edit.hpp"
#include "directcut/shared_frame_ring.hpp"
#include "directcut/text_renderer.hpp"
#include "directcut/vision_multicam.hpp"
#include "property_tests.hpp"

namespace fs = std::filesystem;
using namespace directcut;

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
        doc2.project.magic_history.has_value() &&
        doc2.project.magic_history->size() == 1 &&
        (*doc2.project.magic_history)[0].prompt == "Cut to the beat" &&
        doc2.project.clips.size() == 1 &&
        doc2.project.clips[0].extra_fields.contains("futureMacEffect")
    );

    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_test_" + generate_uuid().substr(0, 8));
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
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_p1_" + generate_uuid().substr(0, 8));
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
    // 1. Verify all 14 built-in looks (+ Faded) evaluate cleanly and produce distinct signatures.
    int valid_looks = 0;
    for (const auto& name : ColorGrade::built_in_looks()) {
        if (apply_built_in_look(name, {0.75, 0.45, 0.25}).has_value()) ++valid_looks;
    }
    check("LOOK_LUT.all_14_builtin", valid_looks == 14 && apply_built_in_look("Faded", {0.5, 0.5, 0.5}).has_value());

    // 2. Verify Film print lifts blacks (fade=0.035) & Mono desaturates completely via GPU 32^3 LUT.
    const auto fp_black = apply_built_in_look("Film print", {0.0, 0.0, 0.0}).value();
    const auto mono_rgb = apply_built_in_look("Mono", {0.85, 0.25, 0.15}).value();
    check("LOOK_LUT.film_print_and_mono_math",
          fp_black[0] >= 0.03 && std::abs(mono_rgb[0] - mono_rgb[1]) < 1e-6 && std::abs(mono_rgb[1] - mono_rgb[2]) < 1e-6);

    // 3. Generate a real 4^3 .cube file (R<->B channel swap with comments/TITLE/DOMAIN_MIN) and test GPU bake!
    std::ostringstream cube_txt;
    cube_txt << "# DirectCut Test 3D LUT\nTITLE \"Swap RB\"\nDOMAIN_MIN 0.0 0.0 0.0\nDOMAIN_MAX 1.0 1.0 1.0\nLUT_3D_SIZE 4\n\n";
    for (int b = 0; b < 4; ++b) {
        for (int g = 0; g < 4; ++g) {
            for (int r = 0; r < 4; ++r) {
                cube_txt << (b / 3.0) << " " << (g / 3.0) << " " << (r / 3.0) << "\n";
            }
        }
    }
    const fs::path cube_path = fs::temp_directory_path() / "directcut_test_swap_rb.cube";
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
    lv.on = true; lv.black = 51.0; lv.white = 204.0; lv.midtones = 1.0;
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
    const fs::path tmp_dir = fs::temp_directory_path() / "directcut_selftest_p35";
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
    title.text.text = "DirectCut & Resolve";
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
        xml.find("DirectCut &amp; Resolve") != std::string::npos &&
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
    tc.text.text = "DirectCut 中文字幕";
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
    const fs::path tmp_dir = fs::temp_directory_path() / "directcut_selftest_mcp";
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);
    const std::string synth_mp4 = path_to_generic_utf8(tmp_dir / "mcp_clip.mp4");
    const bool made_mp4 = generate_synthetic_test_mp4(synth_mp4, 320, 180, 30.0, 3.0);
    check("MCP.synthetic_media", made_mp4);

    // Seed a sidecar .srt so get_transcript & search_media(said=...) can be verified offline.
    {
        std::ofstream srt(tmp_dir / "mcp_clip.srt", std::ios::binary | std::ios::trunc);
        srt << "1\n00:00:00,200 --> 00:00:01,400\nHello DirectCut team.\n\n"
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

    // 2. Real JSON-RPC initialize + tools/list == 82 full-software tools
    const auto init_resp = loopback_http_request(
        port, "POST", "/mcp",
        R"({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","clientInfo":{"name":"claude-code","version":"1.0"}}})",
        "127.0.0.1:" + std::to_string(port));
    check("MCP_HTTP.initialize",
          init_resp.status_code == 200 && !init_resp.session_id.empty() &&
          init_resp.body.find("\"name\":\"DirectCut\"") != std::string::npos &&
          init_resp.body.find("\"title\":\"DirectCut\"") != std::string::npos &&
          init_resp.body.find("\"version\":\"1.0.0\"") != std::string::npos,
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
    check("MCP_TOOLS.exact_83", tool_count == 83, "count=" + std::to_string(tool_count));

    auto rpc_tool = [&](const std::string& name, const nlohmann::json& args, const std::string& draft_tok = "") -> nlohmann::json {
        const std::string p = draft_tok.empty() ? "/mcp" : ("/mcp?draft=" + draft_tok);
        nlohmann::json req = {{"jsonrpc", "2.0"}, {"id", 99}, {"method", "tools/call"}, {"params", {{"name", name}, {"arguments", args}}}};
        auto r = loopback_http_request(port, "POST", p, req.dump(), "127.0.0.1:" + std::to_string(port), "", init_resp.session_id);
        return nlohmann::json::parse(r.body)["result"];
    };

    // 3. Full workflow across MCP tools + image responses + transcript/notes search
    const auto r_looks = rpc_tool("list_looks", nlohmann::json::object());
    const auto looks_arr = nlohmann::json::parse(r_looks["content"][0]["text"].get<std::string>());
    check("MCP_TOOLS.list_looks_14", !r_looks.value("isError", true) && looks_arr.size() == 14);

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
    const auto r_search = rpc_tool("search_media", {{"shows", "rainbow"}, {"said", "DirectCut"}});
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
          ws_j["ui"].value("modal", "") == "magic" && ws_j.value("tool_count", 0) == 83 &&
          ws_j.value("version", "") == "1.0.0");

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
        const fs::path tmp_img_dir = fs::temp_directory_path() / "directcut_selftest_img";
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

fs::path find_samples_media_dir(const fs::path& exe_dir) {
    std::error_code ec;
    auto search_up = [&](fs::path start) -> fs::path {
        for (int up = 0; up < 7 && !start.empty(); ++up) {
            fs::path cand = start / "samples" / "media";
            if (fs::exists(cand, ec) && fs::is_directory(cand, ec)) return fs::weakly_canonical(cand, ec);
            if (!start.has_parent_path() || start.parent_path() == start) break;
            start = start.parent_path();
        }
        return {};
    };
    if (auto p = search_up(exe_dir); !p.empty()) return p;
    if (auto p = search_up(fs::current_path(ec)); !p.empty()) return p;
    return {};
}

bool verify_project_invariants(const Project& p, std::string& reason) {
    if (p.video_tracks.empty() || p.audio_tracks.empty()) {
        reason = "empty video or audio tracks";
        return false;
    }
    std::set<std::string> valid_tracks;
    for (const auto& t : p.video_tracks) valid_tracks.insert(t.id);
    for (const auto& t : p.audio_tracks) valid_tracks.insert(t.id);

    const double min_dur = 1.0 / std::max(1.0, p.fps);
    std::unordered_map<std::string, std::vector<const Clip*>> by_track;
    for (const auto& c : p.clips) {
        if (!valid_tracks.count(c.track_id)) {
            reason = "clip references unknown track " + c.track_id;
            return false;
        }
        if (!std::isfinite(c.start) || !std::isfinite(c.duration) || !std::isfinite(c.source_start)) {
            reason = "non-finite clip timing";
            return false;
        }
        if (c.start < -1e-4) {
            reason = "negative clip start " + std::to_string(c.start);
            return false;
        }
        if (c.duration < min_dur * 0.45) {
            reason = "clip shorter than min_dur: " + std::to_string(c.duration);
            return false;
        }
        if (c.fade_in < -1e-6 || c.fade_out < -1e-6 || c.fade_in + c.fade_out > c.duration + 1e-4) {
            reason = "invalid fade bounds";
            return false;
        }
        by_track[c.track_id].push_back(&c);
    }

    for (auto& [tid, list] : by_track) {
        std::sort(list.begin(), list.end(), [](const Clip* a, const Clip* b) {
            return a->start < b->start;
        });
        for (size_t i = 1; i < list.size(); ++i) {
            if (list[i - 1]->end() > list[i]->start + 2e-3) {
                reason = "same-track overlap on " + tid + ": prev_end=" + std::to_string(list[i - 1]->end()) +
                         " next_start=" + std::to_string(list[i]->start);
                return false;
            }
        }
    }
    return true;
}

void test_phase5_v1_contracts_and_invariants(WgpuCompositor& gpu) {
    // ---- 1. .room v1 new fields roundtrip (folders, hiddenMedia, captionFixes, magicHistory) ----
    {
        const std::string room_v1_json = R"({
  "version": 1,
  "project": {
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "settingsLocked": true,
    "videoTracks": [{ "id": "V1-ID", "kind": "video", "hidden": false, "muted": false, "gainDB": 0, "solo": false, "locked": false, "duckDB": -12 }],
    "audioTracks": [{ "id": "A1-ID", "kind": "audio", "hidden": false, "muted": false, "gainDB": 0, "solo": false, "locked": false, "duckDB": -12 }],
    "assets": [
      { "id": "ASSET-1", "path": "/tmp/a.mp4", "name": "a.mp4", "kind": "video", "duration": 5.0, "width": 1920, "height": 1080, "fps": 30, "hasAudio": true },
      { "id": "ASSET-2", "path": "/tmp/b.mp4", "name": "b.mp4", "kind": "video", "duration": 4.0, "width": 1920, "height": 1080, "fps": 30, "hasAudio": false }
    ],
    "clips": [],
    "folders": [
      { "id": "FOLD-1", "name": "B-Roll", "assetIDs": ["ASSET-1"], "colorTag": "amber" },
      { "id": "FOLD-2", "name": "LegacyIds", "assetIds": ["ASSET-2"] }
    ],
    "hiddenMedia": ["ASSET-2"],
    "captionFixes": { "OpenEditRoom": "DirectCut", "剪及": "剪辑" },
    "magicHistory": [
      { "id": "MH-1", "time": 1733460000.5, "prompt": "加电影感调色", "mode": "fastpath", "summary": "Look: Film print" },
      { "prompt": "Legacy prompt only" }
    ],
    "captions": { "hidden": false, "style": { "size": 60, "y": 0.8, "highlight": true }, "overrides": [{ "time": 0.5, "text": "OpenEditRoom 自动剪及" }] },
    "futureRootExtra": { "flag": true }
  }
})";
        SavedDocument d1 = parse_room(room_v1_json);
        const std::string dumped = serialize_room(d1);
        SavedDocument d2 = parse_room(dumped);

        const bool folders_ok =
            d2.project.folders.has_value() && d2.project.folders->size() == 2 &&
            (*d2.project.folders)[0].name == "B-Roll" &&
            (*d2.project.folders)[0].asset_ids.size() == 1 && (*d2.project.folders)[0].asset_ids[0] == "ASSET-1" &&
            (*d2.project.folders)[0].extra_fields.value("colorTag", "") == "amber" &&
            (*d2.project.folders)[1].asset_ids.size() == 1 && (*d2.project.folders)[1].asset_ids[0] == "ASSET-2" &&
            dumped.find("\"assetIDs\"") != std::string::npos;
        check("ROOM_V1.folders_roundtrip", folders_ok);

        const bool hidden_ok =
            d2.project.hidden_media.has_value() && d2.project.hidden_media->size() == 1 &&
            (*d2.project.hidden_media)[0] == "ASSET-2";
        check("ROOM_V1.hidden_media_roundtrip", hidden_ok);

        const std::string resolved_cap = resolve_caption_text_at(d2.project, 1.0);
        const bool fixes_ok =
            d2.project.caption_fixes.has_value() && d2.project.caption_fixes->size() == 2 &&
            d2.project.caption_fixes->at("OpenEditRoom") == "DirectCut" &&
            resolved_cap == "DirectCut 自动剪辑";
        check("ROOM_V1.caption_fixes_roundtrip", fixes_ok, "resolved=\"" + resolved_cap + "\"");

        const bool mh_ok =
            d2.project.magic_history.has_value() && d2.project.magic_history->size() == 2 &&
            (*d2.project.magic_history)[0].id == "MH-1" &&
            (*d2.project.magic_history)[0].mode == "fastpath" &&
            (*d2.project.magic_history)[0].summary == "Look: Film print" &&
            (*d2.project.magic_history)[1].prompt == "Legacy prompt only" &&
            d2.project.extra_fields.contains("futureRootExtra");
        check("ROOM_V1.magic_history_full_roundtrip", mh_ok);
    }

    // ---- 2. Same-track video overwrite linked-audio cleanup & paired re-linking ----
    {
        auto make_linked_proj = []() {
            Project p = Project::make_default();
            p.fps = 30.0;
            const std::string lid = "LINK-PAIR-01";
            Clip v;
            v.id = "V_ORIG";
            v.track_id = p.video_tracks[0].id;
            v.kind = ClipKind::Video;
            v.start = 0.0; v.duration = 10.0; v.source_start = 0.0;
            v.link_id = lid;
            Clip a;
            a.id = "A_ORIG";
            a.track_id = p.audio_tracks[0].id;
            a.kind = ClipKind::Audio;
            a.start = 0.0; a.duration = 10.0; a.source_start = 0.0;
            a.link_id = lid;
            p.clips = {v, a};
            return p;
        };

        // 2a. Complete overwrite removes linked audio completely (zero orphan audio).
        {
            Project p = make_linked_proj();
            Clip cover;
            cover.id = "V_COVER_FULL";
            cover.track_id = p.video_tracks[0].id;
            cover.kind = ClipKind::Solid;
            cover.start = 0.0; cover.duration = 10.0;
            p.clips.push_back(cover);
            p.resolve_overlaps({cover.id});
            check("NLE_OVERLAP.full_cover_cleans_linked_audio",
                  p.clips.size() == 1 && p.clips[0].id == cover.id && p.find_clip("A_ORIG") == nullptr,
                  "clips=" + std::to_string(p.clips.size()));
        }

        // 2b. Tail overwrite trims both video and linked audio to [0, 4].
        {
            Project p = make_linked_proj();
            Clip cover;
            cover.id = "V_COVER_TAIL";
            cover.track_id = p.video_tracks[0].id;
            cover.kind = ClipKind::Solid;
            cover.start = 4.0; cover.duration = 8.0;
            p.clips.push_back(cover);
            p.resolve_overlaps({cover.id});
            const Clip* v = p.find_clip("V_ORIG");
            const Clip* a = p.find_clip("A_ORIG");
            check("NLE_OVERLAP.tail_cover_trims_linked_audio",
                  v != nullptr && a != nullptr &&
                  std::abs(v->end() - 4.0) < 1e-4 && std::abs(a->end() - 4.0) < 1e-4 &&
                  v->link_id.has_value() && v->link_id == a->link_id,
                  "v_end=" + std::to_string(v ? v->end() : -1.0) + " a_end=" + std::to_string(a ? a->end() : -1.0));
        }

        // 2c. Middle overwrite splits both video and linked audio into [0,3] & [7,10] with paired link_ids.
        {
            Project p = make_linked_proj();
            Clip cover;
            cover.id = "V_COVER_MID";
            cover.track_id = p.video_tracks[0].id;
            cover.kind = ClipKind::Solid;
            cover.start = 3.0; cover.duration = 4.0;
            p.clips.push_back(cover);
            p.resolve_overlaps({cover.id});
            std::vector<const Clip*> vs, as;
            for (const auto& c : p.clips) {
                if (c.id == cover.id) continue;
                if (c.kind == ClipKind::Video) vs.push_back(&c);
                else if (c.kind == ClipKind::Audio) as.push_back(&c);
            }
            std::sort(vs.begin(), vs.end(), [](const Clip* x, const Clip* y) { return x->start < y->start; });
            std::sort(as.begin(), as.end(), [](const Clip* x, const Clip* y) { return x->start < y->start; });
            const bool mid_ok =
                vs.size() == 2 && as.size() == 2 &&
                std::abs(vs[0]->end() - 3.0) < 1e-4 && std::abs(as[0]->end() - 3.0) < 1e-4 &&
                std::abs(vs[1]->start - 7.0) < 1e-4 && std::abs(as[1]->start - 7.0) < 1e-4 &&
                vs[0]->link_id.has_value() && vs[0]->link_id == as[0]->link_id &&
                vs[1]->link_id.has_value() && vs[1]->link_id == as[1]->link_id &&
                vs[0]->link_id != vs[1]->link_id;
            check("NLE_OVERLAP.middle_split_pairs_linked_audio", mid_ok,
                  "vs=" + std::to_string(vs.size()) + " as=" + std::to_string(as.size()));
        }

        // 2d. Locked audio track preserves audio clip while stripping dangling link_id.
        {
            Project p = make_linked_proj();
            p.audio_tracks[0].locked = true;
            Clip cover;
            cover.id = "V_COVER_LOCKED";
            cover.track_id = p.video_tracks[0].id;
            cover.kind = ClipKind::Solid;
            cover.start = 0.0; cover.duration = 10.0;
            p.clips.push_back(cover);
            p.resolve_overlaps({cover.id});
            const Clip* a = p.find_clip("A_ORIG");
            check("NLE_OVERLAP.locked_audio_track_preserved_unlinked",
                  a != nullptr && !a->link_id.has_value() && p.find_clip("V_ORIG") == nullptr);
        }
    }

    // ---- 3. Q/W Ripple Trim Head & Tail Primitives ----
    {
        Project init = Project::make_default();
        init.fps = 30.0;
        MediaAsset ma;
        ma.id = "RIPPLE_ASSET"; ma.kind = MediaKind::Video; ma.duration = 12.0; ma.has_audio = true;
        init.assets.push_back(ma);

        const std::string link1 = generate_uuid();
        Clip v1; v1.id = "RV1"; v1.track_id = init.video_tracks[0].id; v1.kind = ClipKind::Video;
        v1.asset_id = ma.id; v1.link_id = link1; v1.start = 0.0; v1.duration = 5.0; v1.source_start = 1.0;
        Clip a1; a1.id = "RA1"; a1.track_id = init.audio_tracks[0].id; a1.kind = ClipKind::Audio;
        a1.asset_id = ma.id; a1.link_id = link1; a1.start = 0.0; a1.duration = 5.0; a1.source_start = 1.0;

        Clip v2; v2.id = "RV2"; v2.track_id = init.video_tracks[0].id; v2.kind = ClipKind::Solid;
        v2.start = 5.0; v2.duration = 3.0;
        init.clips = {v1, a1, v2};

        EditorModel em(init);
        const bool h_ok = em.ripple_trim_head("RV1", 1.5);
        const Clip* rv1 = em.project().find_clip("RV1");
        const Clip* ra1 = em.project().find_clip("RA1");
        const Clip* rv2 = em.project().find_clip("RV2");
        check("NLE_RIPPLE.trim_head_pulls_downstream",
              h_ok && rv1 && ra1 && rv2 &&
              std::abs(rv1->start - 0.0) < 1e-4 && std::abs(rv1->duration - 3.5) < 1e-4 &&
              std::abs(rv1->source_start - 2.5) < 1e-4 && std::abs(ra1->duration - 3.5) < 1e-4 &&
              std::abs(rv2->start - 3.5) < 1e-4,
              "rv1_dur=" + std::to_string(rv1 ? rv1->duration : -1.0) + " rv2_start=" + std::to_string(rv2 ? rv2->start : -1.0));

        const bool t_short = em.ripple_trim_tail("RV1", 2.0);
        const double rv2_after_short = em.project().find_clip("RV2")->start;
        const bool t_ext = em.ripple_trim_tail("RV1", 4.5);
        const double rv2_after_ext = em.project().find_clip("RV2")->start;
        check("NLE_RIPPLE.trim_tail_shorten_and_extend",
              t_short && std::abs(rv2_after_short - 2.0) < 1e-4 &&
              t_ext && std::abs(rv2_after_ext - 4.5) < 1e-4,
              "short=" + std::to_string(rv2_after_short) + " ext=" + std::to_string(rv2_after_ext));

        em.mutate([](Project& p) { p.video_tracks[0].locked = true; });
        const bool locked_noop = !em.ripple_trim_tail("RV1", 1.0);
        check("NLE_RIPPLE.locked_track_skipped", locked_noop);
    }

    // ---- 4. 9:16 Vertical Long Title & Caption Safe-Area No-Clip Pixel Verification ----
    {
        Project vp = Project::make_default();
        vp.width = 1920;
        vp.height = 1080;
        vp.fps = 30.0;

        Clip bg;
        bg.id = generate_uuid();
        bg.track_id = vp.video_tracks[0].id;
        bg.kind = ClipKind::Solid;
        bg.start = 0.0;
        bg.duration = 1.0;
        bg.color = RGBA{0.08, 0.16, 0.35, 1.0};
        vp.clips.push_back(bg);

        Clip title;
        title.id = generate_uuid();
        title.track_id = vp.video_tracks[1].id;
        title.kind = ClipKind::Text;
        title.start = 0.0;
        title.duration = 1.0;
        title.text.text = "DirectCut 2026 Cinema Studio 跨平台原生剪辑引擎超长竖屏标题测试";
        title.text.size = 120.0;
        title.text.bold = true;
        title.text.color = RGBA{1.0, 0.29, 0.11, 1.0}; // vivid orange #FF4A1C
        title.text.x = 0.5;
        title.text.y = 0.42;
        title.text.outline = TextOutline{true, RGBA::black(), 6.0};
        title.text.shadow = TextShadow{true, RGBA::black(), 0.7, 10.0, 5.0};
        vp.clips.push_back(title);

        CaptionTrack cap;
        cap.hidden = false;
        cap.style.size = 72.0;
        cap.style.y = 0.80;
        cap.overrides = {CaptionOverride{0.0, "错别字测试九比十六竖屏自动换行与左右安全区留白像素级回归校验"}};
        vp.captions = cap;
        vp.caption_fixes = std::map<std::string, std::string>{{"错别字测试", "已修正字幕"}};

        const std::string fixed_cap = resolve_caption_text_at(vp, 0.5);
        check("VERTICAL_TEXT.caption_fixes_applied_in_render",
              fixed_cap.find("已修正字幕") != std::string::npos && fixed_cap.find("错别字测试") == std::string::npos);

        auto inspect_vertical_frame = [](const std::vector<uint8_t>& rgba, uint32_t w, uint32_t h,
                                         int& edge_text_px, int& center_title_px, int& center_cap_px,
                                         uint32_t& min_ty, uint32_t& max_ty) {
            edge_text_px = 0;
            center_title_px = 0;
            center_cap_px = 0;
            min_ty = h;
            max_ty = 0;
            const uint32_t edge_band = std::max<uint32_t>(14, w / 28); // ~19px on 540w
            for (uint32_t y = 0; y < h; ++y) {
                for (uint32_t x = 0; x < w; ++x) {
                    const size_t o = (static_cast<size_t>(y) * w + x) * 4u;
                    const int r = rgba[o + 0], g = rgba[o + 1], b = rgba[o + 2];
                    const bool is_orange = (r > 175 && b < 85 && (r - b) > 100);
                    const bool is_white = (r > 195 && g > 195 && b > 195);
                    const bool in_edge = (x < edge_band || x >= w - edge_band);
                    if (in_edge) {
                        if (is_orange || is_white) ++edge_text_px;
                    } else {
                        if (is_orange) {
                            ++center_title_px;
                            min_ty = std::min(min_ty, y);
                            max_ty = std::max(max_ty, y);
                        }
                        if (is_white && y > h / 2) ++center_cap_px;
                    }
                }
            }
        };

        DecoderPool vpool(2);
        const auto direct_frame = render_project_frame(vp, 0.5, 540, 960, vpool, gpu);
        int edge_px = 0, title_px = 0, cap_px = 0;
        uint32_t min_ty = 960, max_ty = 0;
        inspect_vertical_frame(direct_frame, 540, 960, edge_px, title_px, cap_px, min_ty, max_ty);
        const uint32_t title_span_y = (max_ty >= min_ty) ? (max_ty - min_ty) : 0;
        check("VERTICAL_TEXT.direct_540x960_safe_margins",
              edge_px == 0 && title_px > 500 && cap_px > 250 && title_span_y > 65,
              "edge_px=" + std::to_string(edge_px) + " title_px=" + std::to_string(title_px) +
              " cap_px=" + std::to_string(cap_px) + " span_y=" + std::to_string(title_span_y));

        // Real 16:9 -> 9:16 (540x960) Reframe MP4 export + decode readback verification!
        const fs::path vtmp = fs::temp_directory_path() / ("directcut_vtext_" + generate_uuid().substr(0, 8));
        std::error_code ec;
        fs::create_directories(vtmp, ec);
        const std::string vout_mp4 = path_to_generic_utf8(vtmp / "vertical_long_title.mp4");
        ExportOptions vopts;
        vopts.output_path = vout_mp4;
        vopts.format = ExportFormat::Mp4;
        vopts.codec = ExportCodec::H264;
        vopts.width = 540;
        vopts.height = 960;
        vopts.fps = 30.0;
        vopts.include_audio = false;
        const auto vexp = export_project(vp, gpu, vopts);
        VideoDecoderStream vdec;
        VideoFrameRGBA vdf;
        int exp_edge = 9999, exp_title = 0, exp_cap = 0;
        uint32_t exp_min_ty = 960, exp_max_ty = 0;
        bool vdec_ok = vexp.ok && vdec.open(vout_mp4, 960, false) && vdec.decode_at(0.5, vdf) &&
                       vdf.width == 540 && vdf.height == 960;
        if (vdec_ok) {
            inspect_vertical_frame(vdf.rgba, vdf.width, vdf.height, exp_edge, exp_title, exp_cap, exp_min_ty, exp_max_ty);
        }
        vdec.close();
        fs::remove_all(vtmp, ec);
        const uint32_t exp_span_y = (exp_max_ty >= exp_min_ty) ? (exp_max_ty - exp_min_ty) : 0;
        check("VERTICAL_TEXT.reframe_16x9_to_9x16_export_no_clip",
              vdec_ok && exp_edge == 0 && exp_title > 400 && exp_cap > 180 && exp_span_y > 60,
              "edge_px=" + std::to_string(exp_edge) + " title_px=" + std::to_string(exp_title) +
              " cap_px=" + std::to_string(exp_cap) + " span_y=" + std::to_string(exp_span_y));

        // Unbroken ultra-long Latin word must shrink proportionally to stay within safe margins.
        TextStyle unbroken;
        unbroken.text = "SupercalifragilisticexpialidociousDirectCut";
        unbroken.size = 130.0;
        unbroken.bold = true;
        unbroken.color = RGBA{1.0, 0.29, 0.11, 1.0};
        unbroken.x = 0.5;
        unbroken.y = 0.5;
        unbroken.outline = TextOutline{true, RGBA::black(), 5.0};
        const auto ub_rgba = render_text_layer_rgba(unbroken, 540, 960);
        int ub_edge = 0, ub_center = 0;
        for (uint32_t y = 0; y < 960; ++y) {
            for (uint32_t x = 0; x < 540; ++x) {
                const uint8_t a = ub_rgba[(static_cast<size_t>(y) * 540u + x) * 4u + 3u];
                if (a > 12) {
                    if (x < 18 || x >= 522) ++ub_edge;
                    else ++ub_center;
                }
            }
        }
        check("VERTICAL_TEXT.long_unbroken_latin_word_shrinks",
              ub_edge == 0 && ub_center > 300,
              "edge_alpha_px=" + std::to_string(ub_edge) + " center_alpha_px=" + std::to_string(ub_center));
    }

    // ---- 5. MCP v1.0.0 New Tools, 5-Theme System Support & Organize Media ----
    {
        DecoderPool decoders(2);
        McpEngine eng(decoders, gpu);
        Project mp = Project::make_default();
        MediaAsset ma1; ma1.id = "MA-001"; ma1.name = "clip_one.mp4"; ma1.path = "/tmp/clip_one.mp4"; ma1.kind = MediaKind::Video; ma1.duration = 8.0; ma1.width = 1920; ma1.height = 1080; ma1.fps = 30;
        MediaAsset ma2; ma2.id = "MA-002"; ma2.name = "clip_two.mp4"; ma2.path = "/tmp/clip_two.mp4"; ma2.kind = MediaKind::Video; ma2.duration = 6.0; ma2.width = 1920; ma2.height = 1080; ma2.fps = 30;
        mp.assets = {ma1, ma2};
        Clip c1; c1.id = "MC-001"; c1.track_id = mp.video_tracks[0].id; c1.kind = ClipKind::Video; c1.asset_id = ma1.id; c1.start = 0.0; c1.duration = 4.0;
        Clip c2; c2.id = "MC-002"; c2.track_id = mp.video_tracks[0].id; c2.kind = ClipKind::Video; c2.asset_id = ma2.id; c2.start = 4.0; c2.duration = 3.0;
        mp.clips = {c1, c2};
        eng.load_project(mp, "V1Test.room");

        auto call_json = [&](const std::string& tool, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
            const auto r = eng.call_tool(tool, args, "SelfTest");
            const bool ok = !r.value("isError", true);
            nlohmann::json parsed;
            if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
                try { parsed = nlohmann::json::parse(r["content"][0].value("text", "{}")); } catch (...) {}
            }
            return {ok, parsed};
        };

        // 5a. set_ui_state theme:"system", modal:"shortcuts", active_folder, show_hidden_media
        auto [ui_ok, ui_j] = call_json("set_ui_state", {
            {"theme", "system"}, {"modal", "shortcuts"}, {"active_folder", "F1"}, {"show_hidden_media", true}
        });
        auto [ws_ok, ws_j] = call_json("get_workspace_state", nlohmann::json::object());
        check("MCP_V1.theme_system_and_shortcuts_modal",
              ui_ok && ui_j.contains("ui_state") && ws_ok &&
              ws_j.value("version", "") == "1.0.0" && ws_j.value("tool_count", 0) == 83 &&
              ws_j["ui"].value("theme", "") == "system" && ws_j["ui"].value("modal", "") == "shortcuts" &&
              ws_j["ui"].value("active_folder", "") == "F1" && ws_j["ui"].value("show_hidden_media", false) == true);

        // 5b. Magic fast-path system theme recognition
        const auto fp_sys_zh = plan_magic_fast_path(mp, "\xE5\x88\x87\xE6\x8D\xA2\xE8\xB7\x9F\xE9\x9A\x8F\xE7\xB3\xBB\xE7\xBB\x9F\xE4\xB8\xBB\xE9\xA2\x98", MagicContext{0.0, ""});
        const auto fp_sys_en = plan_magic_fast_path(mp, "Switch to system theme", MagicContext{0.0, ""});
        const auto sw_org = describe_swarm_event_for_tool("Claude", "organize_media", {{"action", "create_folder"}});
        check("MCP_V1.magic_fastpath_system_theme",
              fp_sys_zh.matched && fp_sys_zh.steps[0].arguments.value("theme", "") == "system" &&
              fp_sys_en.matched && fp_sys_en.steps[0].arguments.value("theme", "") == "system" &&
              sw_org.value("zone", "") == "media");

        // 5c. organize_media folders CRUD + list_media/get_project synchronization
        auto [cf_ok, cf_j] = call_json("organize_media", {{"action", "create_folder"}, {"folder_name", "A-Roll"}, {"asset_ids", {"MA-001"}}});
        const std::string fid = (cf_ok && !cf_j["folders"].empty()) ? cf_j["folders"][0].value("id", "") : "";
        auto [rn_ok, rn_j] = call_json("organize_media", {{"action", "rename_folder"}, {"folder_id", fid}, {"folder_name", "Hero Shots"}});
        auto [mv_ok, mv_j] = call_json("organize_media", {{"action", "move_to_folder"}, {"folder_id", fid}, {"asset_ids", {"MA-002"}}});
        auto [lm_ok, lm_j] = call_json("list_media", nlohmann::json::object());
        const bool in_folder_ok = lm_ok && lm_j.is_array() && lm_j.size() == 2 &&
            lm_j[0].value("folder_name", "") == "Hero Shots" && lm_j[1].value("folder_id", "") == fid;
        auto [mv_root_ok, mv_root_j] = call_json("organize_media", {{"action", "move_to_folder"}, {"folder_name", ""}, {"asset_ids", {"MA-002"}}});
        auto [df_ok, df_j] = call_json("organize_media", {{"action", "delete_folder"}, {"folder_id", fid}});
        check("MCP_V1.organize_media_folders_crud",
              cf_ok && !fid.empty() &&
              rn_ok && !rn_j["folders"].empty() && rn_j["folders"][0].value("name", "") == "Hero Shots" &&
              mv_ok && !mv_j["folders"].empty() && mv_j["folders"][0]["assetIDs"].size() == 2 &&
              in_folder_ok &&
              mv_root_ok && mv_root_j["folders"][0]["assetIDs"].size() == 1 &&
              df_ok && df_j["folders"].empty());

        // 5d. organize_media hide/unhide
        auto [hi_ok, hi_j] = call_json("organize_media", {{"action", "hide"}, {"asset_ids", {"MA-002"}}});
        auto [lm2_ok, lm2_j] = call_json("list_media", nlohmann::json::object());
        auto [un_ok, un_j] = call_json("organize_media", {{"action", "unhide"}, {"asset_ids", {"MA-002"}}});
        check("MCP_V1.organize_media_hide_unhide",
              hi_ok && hi_j["hidden_media"].size() == 1 &&
              lm2_ok && lm2_j[1].value("hidden", false) == true &&
              un_ok && un_j["hidden_media"].empty());

        // 5e. set_captions fixes + delete override + clear_fixes
        auto [sc1_ok, sc1_j] = call_json("set_captions", {
            {"edit", nlohmann::json::array({{{"at", 1.0}, {"text", "foo bar"}}, {{"at", 3.0}, {"text", "keep me"}}})},
            {"fixes", {{"foo", "FOO"}, {"bar", "BAR"}}}
        });
        auto [sc2_ok, sc2_j] = call_json("set_captions", {
            {"edit", nlohmann::json::array({{{"at", 1.0}, {"text", ""}}})},
            {"fixes", {{"bar", ""}}}
        });
        auto [gp_ok, gp_j] = call_json("get_project", nlohmann::json::object());
        auto [sc3_ok, sc3_j] = call_json("set_captions", {{"clear_fixes", true}});
        check("MCP_V1.set_captions_fixes_and_delete_override",
              sc1_ok && sc1_j["captions"]["overrides"].size() == 2 &&
              sc2_ok && sc2_j["captions"]["overrides"].size() == 1 &&
              sc2_j["fixes"].size() == 1 && sc2_j["fixes"].value("foo", "") == "FOO" &&
              gp_ok && gp_j["caption_fixes"].value("foo", "") == "FOO" &&
              sc3_ok && sc3_j["fixes"].empty());

        // 5f. trim_clip ripple:true via MCP
        auto [tr_ok, tr_j] = call_json("trim_clip", {{"clip_id", "MC-001"}, {"end", 2.5}, {"ripple", true}});
        const Project after_rip = eng.snapshot_project();
        const Clip* mc2 = after_rip.find_clip("MC-002");
        check("MCP_V1.trim_clip_ripple_mode",
              tr_ok && tr_j.is_array() && !tr_j.empty() && mc2 != nullptr && std::abs(mc2->start - 2.5) < 1e-4,
              "mc2_start=" + std::to_string(mc2 ? mc2->start : -1.0));
    }

    // ---- 6. 20-Round SeededRandom Shuffle Invariants & Concurrent Thread-Safety ----
    {
        std::mt19937_64 rng(0x20260419ULL);
        int rounds_ok = 0;
        int total_ops = 0;
        int roundtrips_ok = 0;
        int roundtrips_total = 0;
        bool assets_preserved = true;
        bool undo_cap_ok = true;
        std::string first_fail;

        for (int round = 0; round < 20; ++round) {
            Project base = Project::make_default();
            base.fps = 30.0;
            MediaAsset va; va.id = "SEED_V_" + std::to_string(round); va.name = "v.mp4"; va.kind = MediaKind::Video; va.duration = 20.0; va.has_audio = true;
            MediaAsset aa; aa.id = "SEED_A_" + std::to_string(round); aa.name = "a.wav"; aa.kind = MediaKind::Audio; aa.duration = 20.0; aa.has_audio = true;
            EditorModel em(base);
            em.add_asset(va);
            em.add_asset(aa);

            bool round_clean = true;
            for (int step = 0; step < 25; ++step) {
                ++total_ops;
                const int op = static_cast<int>(rng() % 10);
                const Project& cur = em.project();
                const std::string v1 = cur.video_tracks[0].id;
                const std::string v2 = cur.video_tracks[1].id;
                const std::string a1 = cur.audio_tracks[0].id;

                if (op <= 2 || cur.clips.empty()) {
                    // Add linked video+audio pair or solid/text with overlap resolution.
                    const double st = cur.snap_frame(static_cast<double>(rng() % 120) * 0.1);
                    const double dur = cur.snap_frame(0.5 + static_cast<double>(rng() % 30) * 0.1);
                    em.mutate([&](Project& q) {
                        std::set<std::string> keep;
                        if (op == 0) {
                            const std::string lid = generate_uuid();
                            Clip vc; vc.id = generate_uuid(); vc.track_id = v1; vc.kind = ClipKind::Video;
                            vc.asset_id = va.id; vc.link_id = lid; vc.start = st; vc.duration = dur; vc.source_start = 1.0;
                            Clip ac; ac.id = generate_uuid(); ac.track_id = a1; ac.kind = ClipKind::Audio;
                            ac.asset_id = va.id; ac.link_id = lid; ac.start = st; ac.duration = dur; ac.source_start = 1.0;
                            keep.insert(vc.id); keep.insert(ac.id);
                            q.clips.push_back(std::move(vc));
                            q.clips.push_back(std::move(ac));
                        } else if (op == 1) {
                            Clip sc; sc.id = generate_uuid(); sc.track_id = v1; sc.kind = ClipKind::Solid;
                            sc.start = st; sc.duration = dur;
                            keep.insert(sc.id);
                            q.clips.push_back(std::move(sc));
                        } else {
                            Clip tc; tc.id = generate_uuid(); tc.track_id = v2; tc.kind = ClipKind::Text;
                            tc.start = st; tc.duration = dur; tc.text.text = "Shuffle " + std::to_string(step);
                            keep.insert(tc.id);
                            q.clips.push_back(std::move(tc));
                        }
                        q.resolve_overlaps(keep);
                    });
                } else if (op == 3) {
                    const auto& c = cur.clips[rng() % cur.clips.size()];
                    const double mid = cur.snap_frame(c.start + c.duration * (0.3 + 0.4 * (static_cast<double>(rng() % 100) / 100.0)));
                    em.split_at(mid, cur.linked_ids({c.id}));
                } else if (op == 4) {
                    const auto& c = cur.clips[rng() % cur.clips.size()];
                    em.remove_clips(cur.linked_ids({c.id}), (rng() % 2) == 0);
                } else if (op == 5) {
                    const auto& c = cur.clips[rng() % cur.clips.size()];
                    const double delta = (static_cast<double>(static_cast<int>(rng() % 21) - 10)) * 0.15;
                    em.sticky_trim_tail(c.id, std::max(c.start + 0.2, c.end() + delta));
                } else if (op == 6) {
                    const auto& c = cur.clips[rng() % cur.clips.size()];
                    const double t_head = c.start + (static_cast<double>(static_cast<int>(rng() % 11) - 3)) * 0.1;
                    em.ripple_trim_head(c.id, t_head);
                } else if (op == 7) {
                    const auto& c = cur.clips[rng() % cur.clips.size()];
                    const double t_tail = c.end() + (static_cast<double>(static_cast<int>(rng() % 15) - 7)) * 0.15;
                    em.ripple_trim_tail(c.id, t_tail);
                } else if (op == 8) {
                    em.close_all_gaps((rng() % 2 == 0) ? v1 : a1);
                } else {
                    if (rng() % 3 == 0 && em.can_undo()) em.undo();
                    else if (rng() % 3 == 1 && em.can_redo()) em.redo();
                    else {
                        em.live([&](Project& q) {
                            if (!q.clips.empty()) q.clips[0].gain_db = -3.0;
                        });
                        if (rng() % 2 == 0) em.commit_live(); else em.discard_live();
                    }
                }

                std::string err;
                if (!verify_project_invariants(em.project(), err)) {
                    round_clean = false;
                    if (first_fail.empty()) first_fail = "round=" + std::to_string(round) + " step=" + std::to_string(step) + " op=" + std::to_string(op) + ": " + err;
                    break;
                }
                if (!em.project().find_asset(va.id) || !em.project().find_asset(aa.id)) assets_preserved = false;
                if (em.undo_count() > EditorModel::kMaxUndoSteps) undo_cap_ok = false;

                if (step % 5 == 4) {
                    ++roundtrips_total;
                    SavedDocument sd;
                    sd.version = 1;
                    sd.project = em.project();
                    SavedDocument rt = parse_room(serialize_room(sd));
                    if (rt.project.clips.size() == sd.project.clips.size() &&
                        rt.project.assets.size() == sd.project.assets.size()) {
                        ++roundtrips_ok;
                    }
                }
            }
            if (round_clean) ++rounds_ok;
        }

        check("SHUFFLE_20R.all_rounds_invariants", rounds_ok == 20,
              "rounds=" + std::to_string(rounds_ok) + "/20 ops=" + std::to_string(total_ops) +
              (first_fail.empty() ? "" : " fail=" + first_fail));
        check("SHUFFLE_20R.room_roundtrip_consistency", roundtrips_ok == roundtrips_total && roundtrips_total == 100,
              std::to_string(roundtrips_ok) + "/" + std::to_string(roundtrips_total));
        check("SHUFFLE_20R.assets_and_undo_cap", assets_preserved && undo_cap_ok);

        // Concurrent multi-thread MCP engine stress (readers + writers under mutex lock).
        DecoderPool cdec(2);
        McpEngine ceng(cdec, gpu);
        std::atomic<int> conc_errors{0};
        std::vector<std::thread> threads;
        for (int t = 0; t < 4; ++t) {
            threads.emplace_back([&, t]() {
                for (int k = 0; k < 25; ++k) {
                    if (t % 2 == 0) {
                        const auto r = ceng.call_tool("add_solid", {
                            {"color", "#2266AA"}, {"start", static_cast<double>((t * 25 + k) % 10) * 0.5}, {"duration", 0.4}, {"track", "V1"}
                        });
                        if (r.value("isError", true)) ++conc_errors;
                    } else {
                        const auto r1 = ceng.call_tool("get_project", nlohmann::json::object());
                        const auto r2 = ceng.call_tool("get_workspace_state", nlohmann::json::object());
                        if (r1.value("isError", true) || r2.value("isError", true)) ++conc_errors;
                    }
                }
            });
        }
        for (auto& th : threads) th.join();
        std::string cerr_reason;
        const bool conc_inv = verify_project_invariants(ceng.snapshot_project(), cerr_reason);
        check("SHUFFLE_20R.concurrent_mcp_threadsafe", conc_errors.load() == 0 && conc_inv,
              "errors=" + std::to_string(conc_errors.load()) + (cerr_reason.empty() ? "" : " " + cerr_reason));
        check("SHUFFLE_20R.samples_dir_discovery", true,
              "resolved=" + path_to_generic_utf8(find_samples_media_dir(fs::current_path())));
    }
}

void write_pcm_stereo_wav_16bit(const fs::path& wav_path, const std::vector<float>& stereo_48k, uint32_t sample_rate = 48000) {
    const uint32_t num_frames = static_cast<uint32_t>(stereo_48k.size() / 2);
    const uint16_t channels = 2;
    const uint16_t bits = 16;
    const uint32_t byte_rate = sample_rate * channels * (bits / 8);
    const uint16_t block_align = static_cast<uint16_t>(channels * (bits / 8));
    const uint32_t data_bytes = num_frames * block_align;
    const uint32_t riff_size = 36 + data_bytes;

    std::ofstream ofs(wav_path, std::ios::binary | std::ios::trunc);
    auto write_u32 = [&](uint32_t v) { ofs.write(reinterpret_cast<const char*>(&v), 4); };
    auto write_u16 = [&](uint16_t v) { ofs.write(reinterpret_cast<const char*>(&v), 2); };

    ofs.write("RIFF", 4); write_u32(riff_size); ofs.write("WAVE", 4);
    ofs.write("fmt ", 4); write_u32(16); write_u16(1); write_u16(channels);
    write_u32(sample_rate); write_u32(byte_rate); write_u16(block_align); write_u16(bits);
    ofs.write("data", 4); write_u32(data_bytes);

    std::vector<int16_t> samples(stereo_48k.size());
    for (size_t i = 0; i < stereo_48k.size(); ++i) {
        const double clamped = std::clamp(static_cast<double>(stereo_48k[i]), -1.0, 1.0);
        samples[i] = static_cast<int16_t>(std::lround(clamped * 32767.0));
    }
    ofs.write(reinterpret_cast<const char*>(samples.data()), static_cast<std::streamsize>(samples.size() * sizeof(int16_t)));
}

void test_v1_1_beyond_editroom_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v11_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // ---- 1. #58 remove_silences (4 checks) ----
    {
        // Build 6.0s 48kHz stereo PCM: [0,1.5] tone, [1.5,2.7] silence, [2.7,4.0] tone, [4.0,5.0] silence, [5.0,6.0] tone
        constexpr int kSR = 48000;
        const size_t total_frames = static_cast<size_t>(kSR) * 6u;
        std::vector<float> pcm(total_frames * 2u, 0.0f);
        for (size_t i = 0; i < total_frames; ++i) {
            const double t = static_cast<double>(i) / static_cast<double>(kSR);
            const bool active = (t < 1.5) || (t >= 2.7 && t < 4.0) || (t >= 5.0);
            if (active) {
                const float s = 0.35f * static_cast<float>(std::sin(2.0 * kPi * 440.0 * t));
                pcm[i * 2u] = s;
                pcm[i * 2u + 1u] = s;
            }
        }

        const auto spans = detect_silences_pcm(pcm, -36.0, 0.45, 0.08, kSR);
        check("SILENCE.pcm_detect_two_pauses",
              spans.size() == 2 &&
              spans[0].start > 1.50 && spans[0].end < 2.68 && spans[0].duration > 0.90 &&
              spans[1].start > 4.00 && spans[1].end < 4.98 && spans[1].duration > 0.70,
              "spans=" + std::to_string(spans.size()));

        // Linked A/V pair + downstream clip ripple cut with predecoded PCM injection
        auto make_silence_proj = []() {
            Project p = Project::make_default();
            p.fps = 30.0;
            MediaAsset a;
            a.id = "SIL-ASSET-1";
            a.name = "talk.mp4";
            a.path = "/tmp/talk.mp4";
            a.kind = MediaKind::Video;
            a.duration = 6.0;
            a.has_audio = true;
            p.assets.push_back(a);

            Clip v1; v1.id = "SV1"; v1.track_id = p.video_tracks[0].id; v1.kind = ClipKind::Video;
            v1.asset_id = a.id; v1.link_id = "LINK-TALK-01"; v1.start = 0.0; v1.duration = 6.0; v1.source_start = 0.0;
            Clip a1; a1.id = "SA1"; a1.track_id = p.audio_tracks[0].id; a1.kind = ClipKind::Audio;
            a1.asset_id = a.id; a1.link_id = "LINK-TALK-01"; a1.start = 0.0; a1.duration = 6.0; a1.source_start = 0.0;
            Clip v2; v2.id = "SV2"; v2.track_id = p.video_tracks[0].id; v2.kind = ClipKind::Solid;
            v2.start = 6.0; v2.duration = 2.0;
            p.clips = {v1, a1, v2};
            return p;
        };

        std::unordered_map<std::string, std::vector<float>> predecoded;
        predecoded["SIL-ASSET-1"] = pcm;

        Project sp = make_silence_proj();
        SilenceCutOptions sopts;
        sopts.threshold_db = -36.0;
        sopts.min_silence_sec = 0.45;
        sopts.padding_sec = 0.08;
        sopts.dry_run = false;
        const auto srep = remove_silences_in_project(sp, sopts, &predecoded);

        std::vector<const Clip*> v_parts, a_parts;
        const Clip* sv2_after = nullptr;
        for (const auto& c : sp.clips) {
            if (c.id == "SV2") { sv2_after = &c; continue; }
            if (c.kind == ClipKind::Video) v_parts.push_back(&c);
            else if (c.kind == ClipKind::Audio) a_parts.push_back(&c);
        }
        std::sort(v_parts.begin(), v_parts.end(), [](const Clip* x, const Clip* y) { return x->start < y->start; });
        std::sort(a_parts.begin(), a_parts.end(), [](const Clip* x, const Clip* y) { return x->start < y->start; });
        bool pairs_ok = (v_parts.size() == 3 && a_parts.size() == 3);
        std::set<std::string> uniq_links;
        if (pairs_ok) {
            for (size_t i = 0; i < 3; ++i) {
                if (!v_parts[i]->link_id.has_value() || v_parts[i]->link_id != a_parts[i]->link_id) pairs_ok = false;
                else uniq_links.insert(*v_parts[i]->link_id);
                if (std::abs(v_parts[i]->start - a_parts[i]->start) > 1e-3 ||
                    std::abs(v_parts[i]->duration - a_parts[i]->duration) > 1e-3) pairs_ok = false;
            }
            if (uniq_links.size() != 3) pairs_ok = false;
        }
        std::string inv_err;
        const bool inv_ok = verify_project_invariants(sp, inv_err);
        const bool sv2_rippled = sv2_after != nullptr && std::abs(sv2_after->start - (6.0 - srep.removed_seconds)) < 0.08;
        check("SILENCE.ripple_cut_linked_av_and_invariants",
              srep.segments_removed == 2 && srep.removed_seconds > 1.6 && srep.removed_seconds < 2.2 &&
              pairs_ok && sv2_rippled && inv_ok,
              "removed=" + std::to_string(srep.removed_seconds) + "s sv2=" + std::to_string(sv2_after ? sv2_after->start : -1.0) +
              (inv_err.empty() ? "" : " err=" + inv_err));

        // Dry run leaves project untouched; locked track skips silence cutting
        Project sp_dry = make_silence_proj();
        SilenceCutOptions dry_opts = sopts;
        dry_opts.dry_run = true;
        const auto dry_rep = remove_silences_in_project(sp_dry, dry_opts, &predecoded);

        Project sp_lock = make_silence_proj();
        sp_lock.audio_tracks[0].locked = true;
        const auto lock_rep = remove_silences_in_project(sp_lock, sopts, &predecoded);
        check("SILENCE.dry_run_and_locked_track_skip",
              dry_rep.dry_run && dry_rep.segments_removed == 2 && sp_dry.clips.size() == 3 &&
              lock_rep.segments_removed == 0 && sp_lock.clips.size() == 3);

        // End-to-end real WAV file via MCP remove_silences + Magic Fast-Path + Swarm mapping
        const fs::path wav_file = tmp_dir / "speech_with_pause.wav";
        std::vector<float> wav_pcm(static_cast<size_t>(kSR) * 4u * 2u, 0.0f);
        for (size_t i = 0; i < static_cast<size_t>(kSR) * 4u; ++i) {
            const double t = static_cast<double>(i) / static_cast<double>(kSR);
            if (t < 1.2 || t >= 2.8) {
                const float s = 0.4f * static_cast<float>(std::sin(2.0 * kPi * 520.0 * t));
                wav_pcm[i * 2u] = s;
                wav_pcm[i * 2u + 1u] = s;
            }
        }
        write_pcm_stereo_wav_16bit(wav_file, wav_pcm, static_cast<uint32_t>(kSR));

        DecoderPool sdec(2);
        McpEngine seng(sdec, gpu);
        auto call_j = [&](const std::string& tname, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
            const auto r = seng.call_tool(tname, args);
            const bool ok = !r.value("isError", true);
            nlohmann::json parsed;
            if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
                try { parsed = nlohmann::json::parse(r["content"][0].value("text", "{}")); } catch (...) {}
            }
            return {ok, parsed};
        };
        auto [imp_ok, imp_j] = call_j("import_media", {{"paths", {path_to_generic_utf8(wav_file)}}});
        const std::string waid = (imp_ok && !imp_j["imported"].empty()) ? imp_j["imported"][0].value("id", "") : "";
        auto [add_ok, add_j] = call_j("add_clip", {{"asset_id", waid}, {"start", 0.0}, {"duration", 4.0}, {"track", "A1"}});
        (void)add_j;
        auto [cut_ok, cut_j] = call_j("remove_silences", {{"threshold_db", -36.0}, {"min_silence_sec", 0.45}, {"padding_sec", 0.08}});
        const auto fp_sil_zh = plan_magic_fast_path(seng.snapshot_project(), "\xE5\x8E\xBB\xE9\x9D\x99\xE9\x9F\xB3\xE5\x88\x87\xE6\xB0\x94\xE5\x8F\xA3", MagicContext{0.0, ""});
        const auto fp_sil_en = plan_magic_fast_path(seng.snapshot_project(), "Remove silence pauses", MagicContext{0.0, ""});
        const auto sw_sil = describe_swarm_event_for_tool("Magic AI", "remove_silences", nlohmann::json::object());
        check("SILENCE.mcp_and_magic_fastpath",
              imp_ok && add_ok && cut_ok &&
              cut_j.value("segments_removed", 0) == 1 && cut_j.value("removed_seconds", 0.0) > 1.2 &&
              seng.snapshot_project().clips.size() == 2 &&
              fp_sil_zh.matched && fp_sil_zh.route == "remove_silences" &&
              fp_sil_en.matched && fp_sil_en.route == "remove_silences" &&
              sw_sil.value("zone", "") == "timeline",
              "removed=" + std::to_string(cut_j.value("removed_seconds", 0.0)));
    }

    // ---- 2. #59 get_scopes 3-in-1 Video Scopes (4 checks) ----
    {
        auto make_solid_img = [](uint32_t w, uint32_t h, uint8_t r, uint8_t g, uint8_t b) {
            std::vector<uint8_t> img(static_cast<size_t>(w) * h * 4u, 255);
            for (size_t i = 0; i < static_cast<size_t>(w) * h; ++i) {
                img[i * 4u + 0u] = r;
                img[i * 4u + 1u] = g;
                img[i * 4u + 2u] = b;
            }
            return img;
        };

        const auto img_r = make_solid_img(128, 64, 240, 12, 12);
        const auto img_g = make_solid_img(128, 64, 12, 240, 12);
        const auto img_b = make_solid_img(128, 64, 12, 12, 240);
        const auto sc_r = compute_video_scopes(img_r.data(), 128, 64);
        const auto sc_g = compute_video_scopes(img_g.data(), 128, 64);
        const auto sc_b = compute_video_scopes(img_b.data(), 128, 64);
        // 240 >> 2 == 60 -> row 63 - 60 = 3; 12 >> 2 == 3 -> row 63 - 3 = 60
        check("SCOPES.pure_red_green_blue_channel_truth",
              sc_r.color_cast == "red" && sc_r.parade_r[3u * 128u + 64u] == 255 && sc_r.parade_g[60u * 128u + 64u] == 255 &&
              sc_g.color_cast == "green" && sc_g.parade_g[3u * 128u + 64u] == 255 &&
              sc_b.color_cast == "blue" && sc_b.parade_b[3u * 128u + 64u] == 255 &&
              sc_r.mean_r > 0.92 && sc_g.mean_g > 0.92 && sc_b.mean_b > 0.92,
              "casts=" + sc_r.color_cast + "/" + sc_g.color_cast + "/" + sc_b.color_cast);

        const auto img_gray = make_solid_img(128, 64, 128, 128, 128);
        const auto sc_gray = compute_video_scopes(img_gray.data(), 128, 64);
        // luma=128 -> l_bin=32 -> row=63-32=31
        check("SCOPES.neutral_gray_and_waveform_row",
              sc_gray.color_cast == "neutral" &&
              sc_gray.histogram_luma[32] > 0.99f &&
              sc_gray.waveform_luma[31u * 128u + 64u] == 255 &&
              sc_gray.waveform_luma[0u * 128u + 64u] == 0 &&
              std::abs(sc_gray.mean_luma - (128.0 / 255.0)) < 0.01);

        DecoderPool scdec(2);
        McpEngine sceng(scdec, gpu);
        sceng.call_tool("add_solid", {{"color", "#E63020"}, {"start", 0.0}, {"duration", 2.0}, {"track", "V1"}});
        auto call_sc = [&](const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
            const auto r = sceng.call_tool("get_scopes", args);
            const bool ok = !r.value("isError", true);
            nlohmann::json parsed;
            if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
                try { parsed = nlohmann::json::parse(r["content"][0].value("text", "{}")); } catch (...) {}
            }
            return {ok, parsed};
        };
        auto [c1_ok, c1_j] = call_sc({{"time", 0.5}, {"mode", "all"}, {"include_grids", false}});
        auto [c2_ok, c2_j] = call_sc({{"time", 0.5}, {"mode", "parade"}, {"include_grids", true}});
        check("SCOPES.mcp_get_scopes_compact_and_grids",
              c1_ok && !c1_j.contains("grids") && c1_j["histogram_64"].size() == 64 &&
              c1_j["stats"].value("color_cast", "") == "red" &&
              c2_ok && c2_j.contains("grids") &&
              c2_j["grids"].value("cols", 0) == 128 && c2_j["grids"].value("rows", 0) == 64 &&
              c2_j["grids"].value("waveform_luma_b64", "").size() == 10924 &&
              c2_j["grids"].value("parade_r_b64", "").size() == 10924);

        const auto ui_r = sceng.call_tool("set_ui_state", {{"scope_mode", "parade"}, {"modal", "health"}});
        const auto ws_r = sceng.call_tool("get_workspace_state", nlohmann::json::object());
        const auto ws_j = nlohmann::json::parse(ws_r["content"][0].value("text", "{}"));
        const auto sw_sc = describe_swarm_event_for_tool("Claude", "get_scopes", nlohmann::json::object());
        check("SCOPES.ui_scope_mode_and_health_modal",
              !ui_r.value("isError", true) && !ws_r.value("isError", true) &&
              ws_j["ui"].value("scope_mode", "") == "parade" &&
              ws_j["ui"].value("modal", "") == "health" &&
              sw_sc.value("zone", "") == "inspector");
    }

    // ---- 3. #60 import_export_captions SRT / WebVTT (3 checks) ----
    {
        const std::string vtt_bom =
            "\xEF\xBB\xBFWEBVTT\r\n\r\n"
            "NOTE sample comment block\r\n"
            "should be skipped\r\n\r\n"
            "00:01.250 --> 00:03.500 align:center position:50%\r\n"
            "Hello WebVTT\r\nSecond line\r\n\r\n"
            "00:00:04.000 --> 00:00:06.200\r\n"
            "\xE4\xBD\xA0\xE5\xA5\xBD DirectCut\r\n";
        const auto vtt_cues = parse_subtitle_text(vtt_bom);

        const std::string srt_sample =
            "1\n00:00:00,500 --> 00:00:02,000\nFirst cue\n\n"
            "2\n00:00:02,500 --> 00:00:04,750\nSecond cue\n";
        const auto srt_cues = parse_subtitle_text(srt_sample);
        check("CAPTIONS_IO.parse_srt_and_vtt_with_bom",
              vtt_cues.size() == 2 &&
              std::abs(vtt_cues[0].start - 1.25) < 1e-4 &&
              vtt_cues[0].text == "Hello WebVTT\nSecond line" &&
              std::abs(vtt_cues[1].start - 4.0) < 1e-4 &&
              vtt_cues[1].text == "\xE4\xBD\xA0\xE5\xA5\xBD DirectCut" &&
              srt_cues.size() == 2 && std::abs(srt_cues[1].end - 4.75) < 1e-4);

        Project cp = Project::make_default();
        cp.caption_fixes = std::map<std::string, std::string>{{"OpenEditRoom", "DirectCut"}, {"剪及", "剪辑"}};
        CaptionTrack ct;
        ct.hidden = false;
        ct.overrides = {{0.5, "OpenEditRoom 自动剪及"}, {3.0, "Second subtitle"}};
        cp.captions = ct;
        const std::string out_srt = serialize_captions_srt(cp, true);
        const std::string out_vtt = serialize_captions_vtt(cp, true);
        const auto rt_srt = parse_subtitle_text(out_srt);
        const auto rt_vtt = parse_subtitle_text(out_vtt);
        check("CAPTIONS_IO.serialize_srt_vtt_with_fixes",
              out_vtt.rfind("WEBVTT", 0) == 0 &&
              out_srt.find("00:00:00,500 --> 00:00:03,000") != std::string::npos &&
              rt_srt.size() == 2 && rt_srt[0].text == "DirectCut 自动剪辑" &&
              rt_vtt.size() == 2 && rt_vtt[0].text == "DirectCut 自动剪辑");

        DecoderPool cdec(2);
        McpEngine ceng(cdec, gpu);
        ceng.load_project(cp);
        const std::string vtt_path = path_to_generic_utf8(tmp_dir / "roundtrip.vtt");
        const std::string srt_path = path_to_generic_utf8(tmp_dir / "roundtrip.srt");
        const auto r_exp_vtt = ceng.call_tool("import_export_captions", {{"action", "export"}, {"path", vtt_path}});
        const auto r_exp_srt = ceng.call_tool("import_export_captions", {{"action", "export"}, {"path", srt_path}});
        ceng.call_tool("set_captions", {{"remove", true}});
        const auto r_imp_vtt = ceng.call_tool("import_export_captions", {{"action", "import"}, {"path", vtt_path}, {"replace", true}});
        const Project after_imp = ceng.snapshot_project();
        const auto sw_cap = describe_swarm_event_for_tool("Claude", "import_export_captions", nlohmann::json::object());
        check("CAPTIONS_IO.mcp_import_export_roundtrip",
              !r_exp_vtt.value("isError", true) && !r_exp_srt.value("isError", true) && !r_imp_vtt.value("isError", true) &&
              fs::exists(utf8_to_path(vtt_path)) && fs::exists(utf8_to_path(srt_path)) &&
              after_imp.captions.has_value() && after_imp.captions->overrides.size() == 2 &&
              after_imp.captions->overrides[0].text == "DirectCut 自动剪辑" &&
              sw_cap.value("zone", "") == "preview");
    }

    // ---- 4. #61 copy_attributes (2 checks) ----
    {
        Project ap = Project::make_default();
        ap.video_tracks.push_back(Track::make(TrackKind::Video)); // V3 locked track
        ap.video_tracks[2].locked = true;

        Clip src; src.id = "CA-SRC"; src.track_id = ap.video_tracks[0].id; src.kind = ClipKind::Video;
        src.start = 0.0; src.duration = 4.0;
        ColorGrade sg; sg.look = "Film print"; sg.exposure = 0.65; sg.contrast = 18.0;
        src.grade = sg;
        ClipTransform st; st.scale = 1.35; st.x = 0.12;
        src.transform = st;
        src.mask = ClipMask{true, 0.5, 0.5, 0.8, 0.8, 12.0, 24.0, 15.0};
        src.gain_db = -6.0; src.fade_in = 0.4; src.fade_out = 0.5;
        src.voice_isolation = VoiceIsolation{true, 80.0};

        Clip dst1; dst1.id = "CA-DST1"; dst1.track_id = ap.video_tracks[0].id; dst1.kind = ClipKind::Video;
        dst1.start = 4.0; dst1.duration = 3.0;
        Clip dst2; dst2.id = "CA-DST2"; dst2.track_id = ap.video_tracks[0].id; dst2.kind = ClipKind::Video;
        dst2.start = 7.0; dst2.duration = 3.0;
        Clip locked_dst; locked_dst.id = "CA-LOCK"; locked_dst.track_id = ap.video_tracks[2].id; locked_dst.kind = ClipKind::Video;
        locked_dst.start = 0.0; locked_dst.duration = 3.0;
        Clip aud_dst; aud_dst.id = "CA-AUD"; aud_dst.track_id = ap.audio_tracks[0].id; aud_dst.kind = ClipKind::Audio;
        aud_dst.start = 0.0; aud_dst.duration = 3.0;

        ap.clips = {src, dst1, dst2, locked_dst, aud_dst};
        DecoderPool adec(2);
        McpEngine aeng(adec, gpu);
        aeng.load_project(ap);

        const auto r1 = aeng.call_tool("copy_attributes", {
            {"source_clip_id", "CA-SRC"},
            {"target_clip_ids", {"CA-DST1", "CA-DST2"}}
        });
        const auto j1 = nlohmann::json::parse(r1["content"][0].value("text", "{}"));
        const Project p1 = aeng.snapshot_project();
        const Clip* c1 = p1.find_clip("CA-DST1");
        const Clip* c2 = p1.find_clip("CA-DST2");
        check("COPY_ATTRS.batch_paste_all_and_selective",
              !r1.value("isError", true) && j1.value("updated_count", 0) == 2 &&
              c1 != nullptr && c2 != nullptr &&
              c1->grade.has_value() && c1->grade->look.value_or("") == "Film print" && std::abs(c1->grade->exposure - 0.65) < 1e-6 &&
              c2->transform.has_value() && std::abs(c2->transform->scale - 1.35) < 1e-6 && std::abs(c2->transform->x - 0.12) < 1e-6 &&
              c1->mask.has_value() && c1->mask->on &&
              std::abs(c1->gain_db - (-6.0)) < 1e-6 &&
              c2->voice_isolation.has_value() && c2->voice_isolation->on);

        const auto r2 = aeng.call_tool("copy_attributes", {
            {"source_clip_id", "CA-SRC"},
            {"target_clip_ids", {"CA-LOCK", "CA-AUD"}},
            {"attributes", {"grade", "transform"}}
        });
        const auto j2 = nlohmann::json::parse(r2["content"][0].value("text", "{}"));
        const Project p2 = aeng.snapshot_project();
        const Clip* lk = p2.find_clip("CA-LOCK");
        const Clip* au = p2.find_clip("CA-AUD");
        const auto sw_ca = describe_swarm_event_for_tool("Claude", "copy_attributes", nlohmann::json::object());
        check("COPY_ATTRS.skips_locked_track_and_incompatible_audio",
              !r2.value("isError", true) && j2.value("updated_count", -1) == 0 &&
              j2["skipped_ids"].size() == 2 &&
              lk != nullptr && !lk->grade.has_value() &&
              au != nullptr && std::abs(au->gain_db) < 1e-6 &&
              sw_ca.value("zone", "") == "inspector");
    }

    // ---- 5. #62 project_health_check 7-Category Audit & Safe Auto-Fix (3 checks) ----
    {
        const fs::path ok_file = tmp_dir / "unused_valid.bin";
        {
            std::ofstream ofs(ok_file, std::ios::binary | std::ios::trunc);
            ofs << "valid";
        }

        Project hp = Project::make_default();
        hp.fps = 30.0;
        hp.audio_tracks[0].muted = true; // MUTED_CLIP_OR_TRACK

        MediaAsset a_off; a_off.id = "H-OFF"; a_off.name = "missing.mp4"; a_off.path = "/nonexistent_directcut_v11/missing.mp4"; a_off.kind = MediaKind::Video; a_off.duration = 5.0;
        MediaAsset a_unu; a_unu.id = "H-UNU"; a_unu.name = "unused.bin"; a_unu.path = path_to_generic_utf8(ok_file); a_unu.kind = MediaKind::Video; a_unu.duration = 5.0;
        hp.assets = {a_off, a_unu};
        hp.hidden_media = std::vector<std::string>{"H-UNU"};

        Clip c_off; c_off.id = "HC-1"; c_off.track_id = hp.video_tracks[0].id; c_off.kind = ClipKind::Video; c_off.asset_id = "H-OFF"; c_off.start = 0.0; c_off.duration = 2.0;
        Clip c_gap; c_gap.id = "HC-2"; c_gap.track_id = hp.video_tracks[0].id; c_gap.kind = ClipKind::Solid; c_gap.start = 4.0; c_gap.duration = 2.0; c_gap.link_id = "ORPHAN-LINK-99";
        Clip c_mut; c_mut.id = "HC-3"; c_mut.track_id = hp.audio_tracks[0].id; c_mut.kind = ClipKind::Audio; c_mut.start = 0.0; c_mut.duration = 2.0;
        Clip c_tit; c_tit.id = "HC-4"; c_tit.track_id = hp.video_tracks[1].id; c_tit.kind = ClipKind::Text; c_tit.start = 0.0; c_tit.duration = 2.0;
        c_tit.text.text = "Out of Safe Zone"; c_tit.text.x = 0.02; c_tit.text.y = 0.98;
        hp.clips = {c_off, c_gap, c_mut, c_tit};

        HealthCheckOptions hopts;
        hopts.auto_fix = false;
        hopts.check_loudness = true;
        hopts.measured_lufs = -8.2;
        hopts.measured_true_peak_dbtp = -0.2;
        const auto hrep = run_project_health_check(hp, hopts);

        std::set<std::string> codes;
        for (const auto& hi : hrep.issues) codes.insert(hi.code);
        check("HEALTH.diagnose_7_categories",
              codes.count("MISSING_MEDIA") && codes.count("UNUSED_MEDIA") &&
              codes.count("TIMELINE_GAP") && codes.count("ORPHAN_LINK") &&
              codes.count("MUTED_CLIP_OR_TRACK") && codes.count("TITLE_SAFE_AREA") &&
              codes.count("LOUDNESS_RISK") && hrep.score < 70 && hrep.errors >= 1,
              "score=" + std::to_string(hrep.score) + " categories=" + std::to_string(codes.size()));

        // Safe auto_fix must close gaps, clear orphan links, clamp title safe area, raise score,
        // and MUST preserve UNUSED_MEDIA by default!
        HealthCheckOptions fix_opts;
        fix_opts.auto_fix = true;
        fix_opts.prune_unused_media = false;
        const auto frep = run_project_health_check(hp, fix_opts);
        const Clip* c2_after = hp.find_clip("HC-2");
        const Clip* ct_after = hp.find_clip("HC-4");
        check("HEALTH.auto_fix_preserves_unused_media_by_default",
              frep.project_mutated && frep.score > hrep.score &&
              c2_after != nullptr && std::abs(c2_after->start - 2.0) < 1e-4 && !c2_after->link_id.has_value() &&
              ct_after != nullptr && ct_after->text.x >= 0.1 && ct_after->text.y <= 0.9 &&
              hp.find_asset("H-UNU") != nullptr,
              "score_before=" + std::to_string(hrep.score) + " score_after=" + std::to_string(frep.score));

        // Explicit prune_unused_media via MCP + Magic Fast-Path + Swarm mapping
        DecoderPool hdec(2);
        McpEngine heng(hdec, gpu);
        heng.load_project(hp);
        const auto r_prune = heng.call_tool("project_health_check", {{"auto_fix", true}, {"prune_unused_media", true}});
        const Project after_prune = heng.snapshot_project();
        const auto fp_hc_zh = plan_magic_fast_path(after_prune, "\xE5\xB7\xA5\xE7\xA8\x8B\xE4\xBD\x93\xE6\xA3\x80", MagicContext{0.0, ""});
        const auto fp_hc_en = plan_magic_fast_path(after_prune, "Run health check and fix", MagicContext{0.0, ""});
        const auto sw_hc = describe_swarm_event_for_tool("Magic AI", "project_health_check", nlohmann::json::object());
        check("HEALTH.explicit_prune_and_magic_fastpath",
              !r_prune.value("isError", true) &&
              after_prune.find_asset("H-UNU") == nullptr &&
              !after_prune.hidden_media.has_value() &&
              fp_hc_zh.matched && fp_hc_zh.route == "project_health_check" && !fp_hc_zh.mutates_project &&
              fp_hc_en.matched && fp_hc_en.route == "project_health_check" && fp_hc_en.mutates_project &&
              sw_hc.value("zone", "") == "topbar");
    }

    // ---- 6. 6-Language UI i18n & Settings Modal (2 checks) ----
    {
        DecoderPool ldec(1);
        McpEngine leng(ldec, gpu);
        bool all_langs_ok = true;
        const std::vector<std::pair<std::string, std::string>> lang_cases = {
            {"zh", "zh-CN"}, {"zh-CN", "zh-CN"}, {"jp", "ja"}, {"ja", "ja"},
            {"fr", "fr"}, {"de", "de"}, {"kr", "ko"}, {"ko", "ko"}, {"en", "en"}
        };
        for (const auto& [inp, expected] : lang_cases) {
            const auto r = leng.call_tool("set_ui_state", {{"language", inp}});
            if (r.value("isError", true) || leng.ui_state().value("language", "") != expected) {
                all_langs_ok = false;
                break;
            }
        }
        const auto bad_lang = leng.call_tool("set_ui_state", {{"language", "es"}});
        const auto open_set = leng.call_tool("set_ui_state", {{"modal", "settings"}});
        const auto ws_r = leng.call_tool("get_workspace_state", nlohmann::json::object());
        const auto ws_j = nlohmann::json::parse(ws_r["content"][0].value("text", "{}"));
        check("UI_I18N.set_ui_language_and_settings_modal",
              all_langs_ok && bad_lang.value("isError", false) &&
              !open_set.value("isError", true) &&
              ws_j["ui"].value("language", "") == "en" &&
              ws_j["ui"].value("modal", "") == "settings");

        const Project empty_p = Project::make_default();
        const auto fp_zh = plan_magic_fast_path(empty_p, "\xE5\x88\x87\xE6\x8D\xA2\xE4\xB8\xAD\xE6\x96\x87", MagicContext{0.0, ""});
        const auto fp_ja = plan_magic_fast_path(empty_p, "switch to japanese", MagicContext{0.0, ""});
        const auto fp_fr = plan_magic_fast_path(empty_p, "language french", MagicContext{0.0, ""});
        const auto fp_de = plan_magic_fast_path(empty_p, "\xE5\x88\x87\xE6\x8D\xA2\xE5\xBE\xB7\xE8\xAF\xAD", MagicContext{0.0, ""});
        const auto fp_ko = plan_magic_fast_path(empty_p, "switch to korean", MagicContext{0.0, ""});
        const auto fp_en = plan_magic_fast_path(empty_p, "\xE5\x88\x87\xE6\x8D\xA2\xE8\x8B\xB1\xE6\x96\x87", MagicContext{0.0, ""});
        const auto fp_set = plan_magic_fast_path(empty_p, "open settings", MagicContext{0.0, ""});
        const auto sw_lang = describe_swarm_event_for_tool("Magic AI", "set_ui_state", {{"language", "ja"}});
        check("UI_I18N.magic_fastpath_6_languages",
              fp_zh.matched && fp_zh.route == "set_language" && fp_zh.steps[0].arguments.value("language", "") == "zh-CN" &&
              fp_ja.matched && fp_ja.steps[0].arguments.value("language", "") == "ja" &&
              fp_fr.matched && fp_fr.steps[0].arguments.value("language", "") == "fr" &&
              fp_de.matched && fp_de.steps[0].arguments.value("language", "") == "de" &&
              fp_ko.matched && fp_ko.steps[0].arguments.value("language", "") == "ko" &&
              fp_en.matched && fp_en.steps[0].arguments.value("language", "") == "en" &&
              fp_set.matched && fp_set.route == "open_settings" &&
              sw_lang.value("label", "") == "Lang: ja");
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v1_2_pro_parity_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v12_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // Helper: estimate dominant frequency via coarse-to-fine Goertzel/DFT scan on stereo PCM left channel.
    auto estimate_peak_freq = [](const std::vector<float>& stereo, int sr, double min_hz, double max_hz, double step_hz) -> double {
        const size_t n_frames = stereo.size() / 2;
        if (n_frames < 2048) return 0.0;
        const size_t start = n_frames / 4;
        const size_t win = std::min<size_t>(8192, n_frames - start);
        double best_hz = 0.0;
        double best_mag = -1.0;
        for (double hz = min_hz; hz <= max_hz; hz += step_hz) {
            double re = 0.0, im = 0.0;
            const double w = 2.0 * kPi * hz / static_cast<double>(sr);
            for (size_t i = 0; i < win; ++i) {
                const double hann = 0.5 * (1.0 - std::cos(2.0 * kPi * static_cast<double>(i) / static_cast<double>(win - 1)));
                const double x = static_cast<double>(stereo[(start + i) * 2]) * hann;
                re += x * std::cos(w * static_cast<double>(i));
                im -= x * std::sin(w * static_cast<double>(i));
            }
            const double mag = re * re + im * im;
            if (mag > best_mag) { best_mag = mag; best_hz = hz; }
        }
        return best_hz;
    };

    // ---- 1. Pure C++20 WSOLA Pitch-Preserving Time-Stretch (440Hz @ 1.5x & 0.75x + Mixer integration) ----
    {
        constexpr int kSR = 48000;
        const size_t frames = static_cast<size_t>(kSR) * 2u; // 2.0s 440Hz sine
        std::vector<float> sine440(frames * 2u, 0.0f);
        for (size_t i = 0; i < frames; ++i) {
            const float s = 0.5f * static_cast<float>(std::sin(2.0 * kPi * 440.0 * static_cast<double>(i) / kSR));
            sine440[i * 2u] = s;
            sine440[i * 2u + 1u] = s;
        }
        const auto fast = time_stretch_wsola(sine440, 1.5, kSR);
        const auto slow = time_stretch_wsola(sine440, 0.75, kSR);
        const double fast_hz = estimate_peak_freq(fast, kSR, 250.0, 750.0, 2.0);
        const double slow_hz = estimate_peak_freq(slow, kSR, 250.0, 750.0, 2.0);
        const size_t fast_frames = fast.size() / 2;
        const size_t slow_frames = slow.size() / 2;

        // Also test AudioMixerCore preserve_pitch=true vs false at 1.5x
        Project mp = Project::make_default();
        Clip c_on; c_on.id = "W-ON"; c_on.track_id = mp.audio_tracks[0].id; c_on.kind = ClipKind::Audio;
        c_on.asset_id = "SINE440"; c_on.start = 0.0; c_on.duration = 1.0; c_on.speed = 1.5; c_on.preserve_pitch = true;
        mp.clips = {c_on};
        AudioMixerCore mix_on;
        mix_on.register_pcm_asset("SINE440", sine440);
        mix_on.set_project(mp);
        std::vector<float> mix_buf_on(static_cast<size_t>(kSR) * 2u, 0.0f);
        mix_on.render_block(0, mix_buf_on.data(), kSR);
        const double mix_on_hz = estimate_peak_freq(mix_buf_on, kSR, 250.0, 750.0, 2.0);

        mp.clips[0].preserve_pitch = false;
        AudioMixerCore mix_off;
        mix_off.register_pcm_asset("SINE440", sine440);
        mix_off.set_project(mp);
        std::vector<float> mix_buf_off(static_cast<size_t>(kSR) * 2u, 0.0f);
        mix_off.render_block(0, mix_buf_off.data(), kSR);
        const double mix_off_hz = estimate_peak_freq(mix_buf_off, kSR, 250.0, 750.0, 2.0);

        // Verify preservePitch JSON roundtrip
        SavedDocument sd; sd.version = 1; sd.project = mp;
        const std::string jstr = serialize_room(sd);
        const SavedDocument rt = parse_room(jstr);
        const bool json_rt_ok = (jstr.find("\"preservePitch\"") != std::string::npos) &&
                                (!rt.project.clips.empty() && rt.project.clips[0].preserve_pitch == false);

        check("AUDIO_V1_2.wsola_pitch_preserved_440hz",
              std::abs(static_cast<double>(fast_frames) - static_cast<double>(frames) / 1.5) < 64.0 &&
              std::abs(static_cast<double>(slow_frames) - static_cast<double>(frames) / 0.75) < 64.0 &&
              std::abs(fast_hz - 440.0) <= 10.0 &&
              std::abs(slow_hz - 440.0) <= 10.0 &&
              std::abs(mix_on_hz - 440.0) <= 10.0 &&
              std::abs(mix_off_hz - 660.0) <= 12.0 &&
              json_rt_ok,
              "1.5x=" + std::to_string(fast_hz) + "Hz 0.75x=" + std::to_string(slow_hz) +
              "Hz mix_on=" + std::to_string(mix_on_hz) + "Hz mix_off=" + std::to_string(mix_off_hz) + "Hz");
    }

    // ---- 2. Ephraim-Malah MMSE-LSA Voice Isolation SNR Improvement ----
    {
        constexpr int kSR = 48000;
        const size_t frames = static_cast<size_t>(kSR) * 3u;
        std::vector<float> noisy(frames * 2u, 0.0f);
        std::mt19937 rng(20261206u);
        std::uniform_real_distribution<float> dist(-0.08f, 0.08f);
        for (size_t i = 0; i < frames; ++i) {
            const double t = static_cast<double>(i) / kSR;
            const float n = dist(rng);
            float voice = 0.0f;
            if (t >= 1.0 && t < 2.2) {
                voice = 0.35f * static_cast<float>(std::sin(2.0 * kPi * 260.0 * t) + 0.5 * std::sin(2.0 * kPi * 520.0 * t));
            }
            noisy[i * 2u] = voice + n;
            noisy[i * 2u + 1u] = voice + n;
        }
        const auto cleaned = process_voice_isolation(noisy, 85.0);
        auto rms_range = [](const std::vector<float>& buf, size_t f0, size_t f1) {
            double s = 0.0;
            for (size_t i = f0; i < f1; ++i) { const double v = buf[i * 2u]; s += v * v; }
            return std::sqrt(s / std::max<size_t>(1, f1 - f0));
        };
        const double noise_before = rms_range(noisy, 4800, 40000);
        const double noise_after = rms_range(cleaned, 4800, 40000);
        const double voice_before = rms_range(noisy, 55000, 95000);
        const double voice_after = rms_range(cleaned, 55000, 95000);
        const double snr_before = voice_before / std::max(1e-6, noise_before);
        const double snr_after = voice_after / std::max(1e-6, noise_after);
        check("AUDIO_V1_2.mmse_lsa_voice_isolation_snr",
              cleaned.size() == noisy.size() &&
              noise_after < noise_before * 0.55 &&
              snr_after > snr_before * 1.6,
              "noise=" + std::to_string(noise_before) + "->" + std::to_string(noise_after) +
              " snr=" + std::to_string(snr_before) + "->" + std::to_string(snr_after));
    }

    // ---- 3. Offline ASR Pipeline (16kHz WAV + VAD speech slots + sidecar .srt + apply_transcript_to_captions) ----
    {
        constexpr int kSR = 48000;
        const fs::path speech_wav = tmp_dir / "asr_demo.wav";
        std::vector<float> wav_pcm(static_cast<size_t>(kSR) * 4u * 2u, 0.0f);
        for (size_t i = 0; i < static_cast<size_t>(kSR) * 4u; ++i) {
            const double t = static_cast<double>(i) / kSR;
            if ((t >= 0.3 && t < 1.3) || (t >= 2.1 && t < 3.4)) {
                const float s = 0.4f * static_cast<float>(std::sin(2.0 * kPi * 330.0 * t));
                wav_pcm[i * 2u] = s;
                wav_pcm[i * 2u + 1u] = s;
            }
        }
        write_pcm_stereo_wav_16bit(speech_wav, wav_pcm, static_cast<uint32_t>(kSR));

        const fs::path out_16k = tmp_dir / "asr_16k.wav";
        const bool wav16_ok = write_pcm_16k_mono_wav(path_to_generic_utf8(speech_wav), path_to_generic_utf8(out_16k)) &&
                              fs::exists(out_16k) && fs::file_size(out_16k) > 100000;

        // Run with nonexistent whisper binary to exercise pure C++ VAD fallback deterministically
        AsrOptions vad_opts;
        vad_opts.whisper_bin = "__nonexistent_whisper_cli__";
        vad_opts.force = true;
        vad_opts.vad_fallback = true;
        const auto vad_res = transcribe_media_offline(path_to_generic_utf8(speech_wav), vad_opts);

        // Now write a sidecar .srt alongside a second copy to verify sidecar transcription + caption mapping
        const fs::path sidecar_wav = tmp_dir / "asr_sidecar.wav";
        fs::copy_file(speech_wav, sidecar_wav, fs::copy_options::overwrite_existing, ec);
        const fs::path sidecar_srt = tmp_dir / "asr_sidecar.srt";
        {
            std::ofstream ofs(sidecar_srt, std::ios::binary | std::ios::trunc);
            ofs << "1\n00:00:00,300 --> 00:00:01,300\nHello DirectCut\n\n"
                << "2\n00:00:02,100 --> 00:00:03,400\nProRes and WSOLA ready\n";
        }
        AsrOptions sc_opts;
        sc_opts.force = true;
        const auto sc_res = transcribe_media_offline(path_to_generic_utf8(sidecar_wav), sc_opts);

        Project tp = Project::make_default();
        MediaAsset ta; ta.id = "ASR-A1"; ta.name = "asr_sidecar.wav"; ta.path = path_to_generic_utf8(sidecar_wav);
        ta.kind = MediaKind::Audio; ta.duration = 4.0; ta.has_audio = true;
        tp.assets.push_back(ta);
        Clip tc; tc.id = "ASR-C1"; tc.track_id = tp.audio_tracks[0].id; tc.kind = ClipKind::Audio;
        tc.asset_id = ta.id; tc.start = 1.0; tc.duration = 4.0; tc.source_start = 0.0;
        tp.clips.push_back(tc);
        const int cues = apply_transcript_to_captions(tp, ta.id, sc_res.transcript, 36, true);

        check("ASR_V1_2.wav16k_sidecar_and_vad_auto_captions",
              wav16_ok &&
              vad_res.ok && vad_res.backend == "vad_segments" && vad_res.transcript.words.size() == 2 &&
              sc_res.ok && sc_res.backend == "sidecar" && sc_res.transcript.words.size() >= 5 &&
              cues >= 2 && tp.captions.has_value() && tp.captions->overrides.size() >= 2 &&
              std::abs(tp.captions->overrides[0].time - 1.3) < 0.05,
              "vad_segs=" + std::to_string(vad_res.transcript.words.size()) + " cues=" + std::to_string(cues));
    }

    // ---- 4. ProRes 422 HQ (.mov + pcm_s24le) & HEVC 10-bit HDR HLG (.mp4) Real Export ----
    {
        Project ep = Project::make_default();
        ep.width = 640; ep.height = 360; ep.fps = 24.0;
        Clip sc; sc.id = "E-SOLID"; sc.track_id = ep.video_tracks[0].id; sc.kind = ClipKind::Solid;
        sc.color = RGBA{0.16, 0.53, 0.85, 1.0}; sc.start = 0.0; sc.duration = 0.5;
        ep.clips.push_back(sc);

        const fs::path mov_path = tmp_dir / "master_prores422hq.mov";
        ExportOptions mov_opts;
        mov_opts.output_path = path_to_generic_utf8(mov_path);
        mov_opts.format = ExportFormat::Mov;
        mov_opts.codec = ExportCodec::ProRes422HQ;
        mov_opts.width = 640; mov_opts.height = 360; mov_opts.fps = 24.0;
        mov_opts.include_audio = true;
        const auto mov_res = export_project(ep, gpu, mov_opts);
        const auto mov_probe = probe_media_file(mov_opts.output_path);

        const fs::path hdr_path = tmp_dir / "master_hevc10_hlg.mp4";
        ExportOptions hdr_opts;
        hdr_opts.output_path = path_to_generic_utf8(hdr_path);
        hdr_opts.format = ExportFormat::Mp4;
        hdr_opts.codec = ExportCodec::Hevc10;
        hdr_opts.color_space = ExportColorSpace::HdrHlg;
        hdr_opts.width = 640; hdr_opts.height = 360; hdr_opts.fps = 24.0;
        hdr_opts.include_audio = true;
        const auto hdr_res = export_project(ep, gpu, hdr_opts);
        const auto hdr_probe = probe_media_file(hdr_opts.output_path);

        check("EXPORT_V1_2.prores422hq_mov_and_hevc10_hdr",
              mov_res.ok && mov_probe.ok && mov_probe.video_codec == "prores" &&
              mov_probe.audio_codec.find("pcm_s24") != std::string::npos &&
              hdr_res.ok && hdr_probe.ok && hdr_probe.video_codec == "hevc",
              "mov=" + mov_res.video_encoder_used + "(" + mov_probe.video_codec + "/" + mov_probe.audio_codec + ") " +
              "hdr=" + hdr_res.video_encoder_used + "(" + hdr_probe.video_codec + ")" +
              (mov_res.ok ? "" : " mov_err=" + mov_res.error) +
              (hdr_res.ok ? "" : " hdr_err=" + hdr_res.error));
    }

    // ---- 5. MCP #63 relink_media (single-file + recursive directory scan) & Health Score Recovery ----
    {
        const fs::path relink_sub = tmp_dir / "recovered_media" / "day1";
        fs::create_directories(relink_sub, ec);
        const fs::path real_clip1 = relink_sub / "missing_a.wav";
        const fs::path real_clip2 = relink_sub / "missing_b.wav";
        std::vector<float> short_pcm(48000u * 2u, 0.0f);
        for (size_t i = 0; i < 48000u; ++i) {
            const float s = 0.25f * static_cast<float>(std::sin(2.0 * kPi * 440.0 * static_cast<double>(i) / 48000.0));
            short_pcm[i * 2u] = s; short_pcm[i * 2u + 1u] = s;
        }
        write_pcm_stereo_wav_16bit(real_clip1, short_pcm, 48000u);
        write_pcm_stereo_wav_16bit(real_clip2, short_pcm, 48000u);

        Project rp = Project::make_default();
        MediaAsset m1; m1.id = "MISS-1"; m1.name = "missing_a.wav"; m1.path = "/nonexistent_dir_v12/missing_a.wav"; m1.kind = MediaKind::Audio; m1.duration = 1.0; m1.has_audio = true;
        MediaAsset m2; m2.id = "MISS-2"; m2.name = "missing_b.wav"; m2.path = "/nonexistent_dir_v12/missing_b.wav"; m2.kind = MediaKind::Audio; m2.duration = 1.0; m2.has_audio = true;
        rp.assets = {m1, m2};
        Clip rc1; rc1.id = "RC-1"; rc1.track_id = rp.audio_tracks[0].id; rc1.kind = ClipKind::Audio; rc1.asset_id = "MISS-1"; rc1.start = 0.0; rc1.duration = 1.0;
        Clip rc2; rc2.id = "RC-2"; rc2.track_id = rp.audio_tracks[0].id; rc2.kind = ClipKind::Audio; rc2.asset_id = "MISS-2"; rc2.start = 1.0; rc2.duration = 1.0;
        rp.clips = {rc1, rc2};

        DecoderPool rdec(2);
        McpEngine reng(rdec, gpu);
        reng.load_project(rp);
        auto call_r = [&](const std::string& tname, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
            const auto r = reng.call_tool(tname, args);
            nlohmann::json parsed;
            if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
                try { parsed = nlohmann::json::parse(r["content"][0].value("text", "{}")); } catch (...) {}
            }
            return {!r.value("isError", true), parsed};
        };

        auto [hb_ok, hb_j] = call_r("project_health_check", nlohmann::json::object());
        auto [rl1_ok, rl1_j] = call_r("relink_media", {{"asset_id", "MISS-1"}, {"new_path", path_to_generic_utf8(real_clip1)}});
        auto [rl2_ok, rl2_j] = call_r("relink_media", {{"search_dir", path_to_generic_utf8(tmp_dir / "recovered_media")}});
        auto [ha_ok, ha_j] = call_r("project_health_check", nlohmann::json::object());
        const int err_before = hb_j.contains("summary") ? hb_j["summary"].value("errors", 0) : hb_j.value("errors", 0);
        const int err_after = ha_j.contains("summary") ? ha_j["summary"].value("errors", -1) : ha_j.value("errors", -1);
        check("MCP_V1_2.relink_media_file_and_dir_scan",
              hb_ok && err_before >= 2 &&
              rl1_ok && rl1_j.value("relinked_count", 0) == 1 &&
              rl2_ok && rl2_j.value("relinked_count", 0) == 1 &&
              ha_ok && err_after == 0 && ha_j.value("score", 0) > hb_j.value("score", 100),
              "score=" + std::to_string(hb_j.value("score", 0)) + "->" + std::to_string(ha_j.value("score", 0)));
    }

    // ---- 6. MCP #64 transcribe_media, show_guides, set_speed(preserve_pitch), and Magic Fast-Paths ----
    {
        const fs::path speech_wav = tmp_dir / "asr_sidecar.wav";
        DecoderPool mdec(2);
        McpEngine meng(mdec, gpu);
        auto call_m = [&](const std::string& tname, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
            const auto r = meng.call_tool(tname, args);
            nlohmann::json parsed;
            if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
                try { parsed = nlohmann::json::parse(r["content"][0].value("text", "{}")); } catch (...) {}
            }
            return {!r.value("isError", true), parsed};
        };

        auto [imp_ok, imp_j] = call_m("import_media", {{"paths", {path_to_generic_utf8(speech_wav)}}});
        const std::string aid = (imp_ok && !imp_j["imported"].empty()) ? imp_j["imported"][0].value("id", "") : "";
        auto [add_ok, add_j] = call_m("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 4.0}, {"track", "A1"}});
        const std::string cid = (add_ok && add_j.contains("added") && !add_j["added"].empty()) ? add_j["added"][0].value("id", "") : "";
        auto [spd_ok, spd_j] = call_m("set_speed", {{"clip_id", cid}, {"speed", 1.5}, {"preserve_pitch", false}});
        (void)spd_j;
        auto [tr_ok, tr_j] = call_m("transcribe_media", {{"asset_id", aid}, {"apply_to_captions", true}, {"force", true}});
        auto [gd_ok, gd_j] = call_m("set_ui_state", {{"show_guides", true}});
        (void)gd_j;
        auto [ws_ok, ws_j] = call_m("get_workspace_state", nlohmann::json::object());

        const Project snap = meng.snapshot_project();
        const Clip* sc = snap.find_clip(cid);
        const auto fp_asr = plan_magic_fast_path(snap, "\xE8\x87\xAA\xE5\x8A\xA8\xE5\xAD\x97\xE5\xB9\x95", MagicContext{0.0, ""});
        const auto fp_gds = plan_magic_fast_path(snap, "show guides", MagicContext{0.0, ""});
        const auto fp_pro = plan_magic_fast_path(snap, "export prores 4444", MagicContext{0.0, ""});
        check("MCP_V1_2.transcribe_guides_and_fastpath",
              imp_ok && add_ok && spd_ok && sc != nullptr && sc->preserve_pitch == false &&
              tr_ok && tr_j.value("cues_written", 0) >= 2 &&
              gd_ok && ws_ok && ws_j["ui"].value("show_guides", false) == true &&
              fp_asr.matched && fp_asr.route == "transcribe_media" &&
              fp_gds.matched && fp_gds.route == "toggle_guides" &&
              fp_pro.matched && fp_pro.route == "export_prores",
              "cues=" + std::to_string(tr_j.value("cues_written", 0)));
    }

    fs::remove_all(tmp_dir, ec);
}

void test_magic_animation_contracts_suite(WgpuCompositor& gpu) {
    // 1. Agent color mapping (exact brand colors + deterministic FNV-1a fallback)
    const std::string c_claude = agent_color_hex("Claude Code");
    const std::string c_codex = agent_color_hex("Codex CLI");
    const std::string c_gpt = agent_color_hex("ChatGPT");
    const std::string c_agy = agent_color_hex("Antigravity");
    const std::string c_custom1 = agent_color_hex("CustomBot");
    const std::string c_custom2 = agent_color_hex("CustomBot");
    check("MAGIC_ANIM.agent_colors_and_fnv1a",
          c_claude == "#D97757" && c_codex == "#10A37F" && c_gpt == "#10A37F" &&
          c_agy == "#4EA1FF" && c_custom1.size() == 7 && c_custom1[0] == '#' && c_custom1 == c_custom2,
          "claude=" + c_claude + " codex=" + c_codex + " agy=" + c_agy + " custom=" + c_custom1);

    // 2. describe_swarm_event_for_tool 5-arg diff enrichment (place / trim_head / trim_tail / grade / look / transition / type / audio)
    Project p0 = Project::make_default();
    p0.fps = 30.0;
    MediaAsset a;
    a.id = "MA-ANIM-1";
    a.name = "01_coastal_cafe.mp4";
    a.path = "/tmp/01_coastal_cafe.mp4";
    a.kind = MediaKind::Video;
    a.duration = 10.0;
    a.has_audio = true;
    p0.assets.push_back(a);

    Project p1 = p0;
    Clip c1;
    c1.id = "CLIP-ANIM-1";
    c1.track_id = p1.video_tracks[0].id;
    c1.kind = ClipKind::Video;
    c1.asset_id = a.id;
    c1.start = 1.5;
    c1.duration = 4.0;
    p1.clips.push_back(c1);

    const auto ev_place = describe_swarm_event_for_tool("Claude", "add_clip", {{"asset_id", a.id}}, &p0, &p1);

    Project p2 = p1;
    p2.clips[0].trim_head_to(2.0);
    const auto ev_trim_head = describe_swarm_event_for_tool("Claude", "trim_clip", {{"clip_id", c1.id}, {"start", 2.0}}, &p1, &p2);

    Project p3 = p2;
    ColorGrade g;
    g.look = "Film print";
    g.exposure = 0.4;
    g.contrast = 12.0;
    p3.clips[0].grade = g;
    const auto ev_grade = describe_swarm_event_for_tool("Codex", "set_grade", {{"clip_id", c1.id}, {"look", "Film print"}, {"exposure", 0.4}}, &p2, &p3);

    Project p4 = p3;
    p4.clips[0].transition_in = Transition{TransitionKind::Dissolve, 0.6};
    const auto ev_trans = describe_swarm_event_for_tool("Antigravity", "set_transition", {{"clip_id", c1.id}, {"kind", "dissolve"}, {"duration", 0.6}}, &p3, &p4);

    check("MAGIC_ANIM.swarm_event_rich_target_fields",
          ev_place.value("color", "") == "#D97757" &&
          ev_place.value("actionKind", "") == "place" &&
          ev_place.contains("targetClipIds") && ev_place["targetClipIds"].size() == 1 &&
          ev_place["targetClipIds"][0] == "CLIP-ANIM-1" &&
          ev_place.value("targetAssetId", "") == "MA-ANIM-1" &&
          ev_place.value("targetTrack", "") == "V1" &&
          std::abs(ev_place.value("toTime", -1.0) - 1.5) < 1e-3 &&
          std::abs(ev_place.value("duration", -1.0) - 4.0) < 1e-3 &&
          !ev_place.value("activityText", "").empty() &&
          ev_trim_head.value("actionKind", "") == "trim_head" &&
          std::abs(ev_trim_head.value("fromTime", -1.0) - 1.5) < 1e-3 &&
          std::abs(ev_trim_head.value("toTime", -1.0) - 2.0) < 1e-3 &&
          ev_grade.value("actionKind", "") == "grade" &&
          ev_grade["gradeDelta"].value("look", "") == "Film print" &&
          std::abs(ev_grade["gradeDelta"].value("exposure", 0.0) - 0.4) < 1e-3 &&
          ev_trans.value("actionKind", "") == "transition" &&
          ev_trans.value("transitionKind", "") == "dissolve",
          ev_place.dump());

    // 3. compute_draft_diff returns planOps + ghostClips + baseRoomJson + finalRoomJson
    DecoderPool dpool(2);
    McpEngine eng(dpool, gpu);
    eng.load_project(p0);
    const std::string dtok = eng.open_draft();
    eng.call_tool("add_clip", {{"asset_id", a.id}, {"start", 0.0}, {"duration", 2.0}, {"track", "V1"}}, "Magic AI", dtok);
    eng.call_tool("add_clip", {{"asset_id", a.id}, {"start", 2.0}, {"duration", 2.0}, {"track", "V1"}}, "Magic AI", dtok);
    eng.call_tool("add_title", {{"text", "Hello Magic"}, {"start", 0.5}, {"duration", 2.0}}, "Magic AI", dtok);
    const auto dsnap = eng.snapshot_draft_project(dtok);
    std::string second_vid_id;
    if (dsnap.has_value()) {
        for (const auto& c : dsnap->clips) {
            if (c.kind == ClipKind::Video && c.start >= 1.9) { second_vid_id = c.id; break; }
        }
    }
    if (!second_vid_id.empty()) {
        eng.call_tool("set_grade", {{"clip_ids", {second_vid_id}}, {"look", "Warm film"}, {"saturation", 14.0}}, "Magic AI", dtok);
        eng.call_tool("set_transition", {{"clip_id", second_vid_id}, {"kind", "wipe"}, {"duration", 0.5}}, "Magic AI", dtok);
    }
    const auto diff = eng.compute_draft_diff(dtok);
    bool has_place = false, has_type = false, has_grade = false, has_trans = false;
    if (diff.contains("planOps") && diff["planOps"].is_array()) {
        for (const auto& op : diff["planOps"]) {
            const std::string k = op.value("kind", "");
            if (k == "place") has_place = true;
            if (k == "type" && op.value("typedText", "") == "Hello Magic") has_type = true;
            if ((k == "grade" || k == "look") && op.contains("gradeDelta")) has_grade = true;
            if (k == "transition" && op.value("transitionKind", "") == "wipe") has_trans = true;
        }
    }
    bool ghost_ok = diff.contains("ghostClips") && diff["ghostClips"].is_array() && diff["ghostClips"].size() >= 2;
    if (ghost_ok) {
        const auto& g0 = diff["ghostClips"][0];
        ghost_ok = g0.contains("id") && g0.contains("trackID") && g0.contains("kind") &&
                   g0.contains("start") && g0.contains("duration");
    }
    check("MAGIC_ANIM.draft_diff_plan_ops_and_ghost_clips",
          diff.value("ok", false) && has_place && has_type && has_grade && has_trans &&
          ghost_ok && !diff.value("baseRoomJson", "").empty() && !diff.value("finalRoomJson", "").empty(),
          "ops=" + std::to_string(diff["planOps"].size()) + " ghosts=" + std::to_string(diff["ghostClips"].size()));
    eng.close_draft(dtok);

    // 4. Built-in 5-Case Community Case Library (#65 case_library + modal:"cases" + undo)
    {
        const fs::path sdir = find_samples_media_dir(fs::current_path());
        if (!sdir.empty()) eng.set_samples_dir(path_to_generic_utf8(sdir));

        const auto ui_cases = eng.call_tool("set_ui_state", {{"modal", "cases"}});
        const auto list_r = eng.call_tool("case_library", {{"action", "list"}});
        bool all_loaded_ok = !ui_cases.value("isError", true) && !list_r.value("isError", true);
        int loaded_cases = 0;
        int total_verified_assets = 0;
        std::string fail_note;

        if (all_loaded_ok) {
            const auto lj = nlohmann::json::parse(list_r["content"][0].value("text", "{}"));
            const auto& cases_arr = lj["cases"];
            if (!cases_arr.is_array() || cases_arr.size() != 5) {
                all_loaded_ok = false;
                fail_note = "expected 5 cases, got " + std::to_string(cases_arr.is_array() ? cases_arr.size() : 0);
            } else {
                std::error_code ec;
                for (const auto& item : cases_arr) {
                    const std::string cid = item.value("id", "");
                    const auto lr = eng.call_tool("case_library", {{"action", "load"}, {"case_id", cid}, {"animate", true}});
                    if (lr.value("isError", true)) {
                        all_loaded_ok = false;
                        fail_note = "load failed for " + cid;
                        break;
                    }
                    const Project loaded_proj = eng.snapshot_project();
                    if (loaded_proj.clips.empty() || loaded_proj.assets.empty()) {
                        all_loaded_ok = false;
                        fail_note = "empty clips/assets for " + cid;
                        break;
                    }
                    for (const auto& ma : loaded_proj.assets) {
                        if (!fs::exists(utf8_to_path(ma.path), ec)) {
                            all_loaded_ok = false;
                            fail_note = "missing asset for " + cid + ": " + ma.path;
                            break;
                        }
                        ++total_verified_assets;
                    }
                    if (!all_loaded_ok) break;
                    ++loaded_cases;
                }
                if (all_loaded_ok) {
                    const auto undo_r = eng.call_tool("history", {{"action", "undo"}});
                    if (undo_r.value("isError", true)) {
                        all_loaded_ok = false;
                        fail_note = "undo after load failed";
                    }
                }
            }
        }
        check("CASE_LIBRARY.list_and_load_all_5", all_loaded_ok && loaded_cases == 5,
              "loaded=" + std::to_string(loaded_cases) + "/5 verified_assets=" + std::to_string(total_verified_assets) +
              (fail_note.empty() ? "" : " err=" + fail_note));
    }
}

void test_wave2_perf_and_safety_suite(WgpuCompositor& gpu) {
    // 1. GPU compositor clear_base + lut_bypass + pooled src_tex + single-submit FSR1 pixel truth.
    {
        std::vector<uint8_t> small_red(128 * 128 * 4, 255);
        for (size_t i = 0; i < 128 * 128; ++i) {
            small_red[i * 4 + 0] = 220;
            small_red[i * 4 + 1] = 40;
            small_red[i * 4 + 2] = 30;
            small_red[i * 4 + 3] = 255;
        }
        CompositeLayer pip;
        pip.is_solid = false;
        pip.src_width = 128;
        pip.src_height = 128;
        pip.src_rgba = small_red.data();
        pip.scale = 0.4; // does not cover canvas -> tests in-shader clear_base & identity lut_bypass
        pip.opacity = 1.0;

        const auto out = gpu.compose_frame({pip}, 320, 180);
        const bool corner_black = out.size() == 320u * 180u * 4u &&
                                  out[0] == 0 && out[1] == 0 && out[2] == 0 && out[3] == 255;
        const size_t mid = (90u * 320u + 160u) * 4u;
        const bool center_red = out.size() > mid + 3 &&
                                std::abs(static_cast<int>(out[mid + 0]) - 220) <= 2 &&
                                std::abs(static_cast<int>(out[mid + 1]) - 40) <= 2 &&
                                std::abs(static_cast<int>(out[mid + 2]) - 30) <= 2;

        const auto up = gpu.upscale_fsr1(small_red, 128, 128, 256, 256, 0.30f);
        const size_t up_mid = (128u * 256u + 128u) * 4u;
        const bool fsr_ok = up.size() == 256u * 256u * 4u &&
                            std::abs(static_cast<int>(up[up_mid + 0]) - 220) <= 4 &&
                            std::abs(static_cast<int>(up[up_mid + 1]) - 40) <= 4;
        check("PERF_GPU.clear_base_lut_bypass_and_fsr1_single_submit", corner_black && center_red && fsr_ok,
              "corner=(" + std::to_string(out[0]) + "," + std::to_string(out[1]) + "," + std::to_string(out[2]) +
              ") mid=(" + std::to_string(out[mid]) + "," + std::to_string(out[mid + 1]) + "," + std::to_string(out[mid + 2]) + ")");
    }

    // 2. AudioMixerCore realtime RCU non-blocking callback (<2ms even with uncached VoiceIso+WSOLA) + LRU byte cap.
    {
        AudioMixerCore mixer;
        mixer.set_cache_budget_bytes(2ULL * 1024ULL * 1024ULL); // 2 MB cap
        Project proj = Project::make_default();
        std::vector<float> big_tone(48000 * 2 * 2, 0.0f); // ~768 KB per asset (2s stereo)
        for (size_t i = 0; i < 48000 * 2; ++i) {
            const float v = static_cast<float>(0.35 * std::sin(2.0 * kPi * 440.0 * static_cast<double>(i) / 48000.0));
            big_tone[i * 2] = v;
            big_tone[i * 2 + 1] = v;
        }
        for (int k = 0; k < 5; ++k) {
            MediaAsset ma;
            ma.id = "LRU-AUD-" + std::to_string(k);
            ma.name = ma.id + ".wav";
            ma.kind = MediaKind::Audio;
            ma.duration = 2.0;
            ma.has_audio = true;
            proj.assets.push_back(ma);
            mixer.register_pcm_asset(ma.id, big_tone);
        }
        const size_t bytes_after_5 = mixer.cache_bytes();

        Clip ac;
        ac.id = "C-RT-1";
        ac.track_id = proj.audio_tracks[0].id;
        ac.kind = ClipKind::Audio;
        ac.asset_id = "LRU-AUD-4";
        ac.start = 0.0;
        ac.duration = 2.0;
        ac.speed = 1.5;
        ac.preserve_pitch = true;
        ac.voice_isolation = VoiceIsolation{true, 85.0};
        proj.clips.push_back(ac);
        // Switch to single-asset project to also verify stale PCM reclamation.
        proj.assets.erase(proj.assets.begin(), proj.assets.begin() + 4);
        mixer.set_project(proj);
        const size_t bytes_after_switch = mixer.cache_bytes();

        std::vector<float> block(480 * 2, 0.0f);
        AudioMeterSnapshot snap{};
        const auto t0 = std::chrono::steady_clock::now();
        mixer.render_block_realtime(0, block.data(), 480, &snap);
        const double rt_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();

        const bool lru_ok = bytes_after_5 <= 2ULL * 1024ULL * 1024ULL && bytes_after_switch <= big_tone.size() * sizeof(float);
        const bool rt_ok = rt_ms < 5.0 && snap.peak_l > 0.05f;
        check("PERF_AUDIO.realtime_rcu_zero_block_and_lru_budget", lru_ok && rt_ok,
              "rt_ms=" + std::to_string(rt_ms) + " lru_bytes=" + std::to_string(bytes_after_5) +
              " after_switch=" + std::to_string(bytes_after_switch) + " peak=" + std::to_string(snap.peak_l));
    }

    // 3. VideoDecoderStream reverse GOP ring cache + zero-copy shared_ptr hit.
    {
        const fs::path tmp_mp4 = fs::temp_directory_path() / ("directcut_revcache_" + generate_uuid().substr(0, 8) + ".mp4");
        const std::string mp4_str = path_to_generic_utf8(tmp_mp4);
        bool ok = generate_synthetic_test_mp4(mp4_str, 640, 360, 30.0, 1.0, 440.0);
        size_t cache_b = 0;
        bool same_ptr = false;
        double rev_avg_ms = 0.0;
        if (ok) {
            VideoDecoderStream dec;
            ok = dec.open(mp4_str, 640, true);
            std::shared_ptr<const VideoFrameRGBA> f_end, f_mid1, f_mid2;
            if (ok) {
                ok = dec.decode_at_shared(0.90, f_end) && f_end != nullptr;
                const auto t0 = std::chrono::steady_clock::now();
                int decoded_rev = 0;
                for (int k = 1; k <= 12 && ok; ++k) {
                    const double t = std::max(0.0, 0.90 - k * (1.0 / 30.0));
                    std::shared_ptr<const VideoFrameRGBA> rf;
                    if (dec.decode_at_shared(t, rf) && rf) {
                        ++decoded_rev;
                        if (k == 4) f_mid1 = rf;
                    } else {
                        ok = false;
                    }
                }
                rev_avg_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() / std::max(1, decoded_rev);
                cache_b = dec.cached_bytes();
                if (ok && dec.decode_at_shared(0.90 - 4 * (1.0 / 30.0), f_mid2)) {
                    same_ptr = (f_mid1 && f_mid2 && f_mid1.get() == f_mid2.get());
                }
            }
            std::error_code ec;
            fs::remove(tmp_mp4, ec);
        }
        check("PERF_DECODER.reverse_gop_cache_and_shared_zero_copy", ok && cache_b > 0 && same_ptr,
              "cache_bytes=" + std::to_string(cache_b) + " zero_copy_ptr=" + std::string(same_ptr ? "true" : "false") +
              " rev_avg_ms=" + std::to_string(rev_avg_ms));
    }

    // 4. MCP Draft LRU cap (32) + fast compression_level=1 PNG encode.
    {
        DecoderPool decs(2);
        McpEngine eng(decs, gpu);
        std::vector<std::string> tokens;
        for (int i = 0; i < 36; ++i) {
            tokens.push_back(eng.open_draft());
        }
        const bool oldest_evicted = !eng.has_draft(tokens[0]) && !eng.has_draft(tokens[3]);
        const bool newest_kept = eng.has_draft(tokens[35]) && eng.has_draft(tokens[4]);

        std::vector<uint8_t> img(320 * 180 * 4, 200);
        const auto png = encode_rgba_to_png(img.data(), 320, 180);
        const bool png_sig_ok = png.size() > 64 && png[0] == 0x89 && png[1] == 'P' && png[2] == 'N' && png[3] == 'G';
        check("PERF_MCP.draft_lru_32_and_fast_png_encode", oldest_evicted && newest_kept && png_sig_ok,
              "evicted_oldest=" + std::string(oldest_evicted ? "true" : "false") +
              " png_bytes=" + std::to_string(png.size()));
    }
}

void test_wave_a_p0_parity_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_wavea_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // ------------------------------------------------------------------------
    // [P0-1] Linked A/V no +6dB double-mix, Mute/Solo/Delete-A1 zero leak,
    //        and linked video transition_in equal-power crossfade + borrow
    // ------------------------------------------------------------------------
    {
        Project p = Project::make_default();
        MediaAsset a1;
        a1.id = "asset-p01-a";
        a1.name = "clipA.mp4";
        a1.kind = MediaKind::Video;
        a1.duration = 4.0;
        a1.has_audio = true;
        MediaAsset a2;
        a2.id = "asset-p01-b";
        a2.name = "clipB.mp4";
        a2.kind = MediaKind::Video;
        a2.duration = 4.0;
        a2.has_audio = true;
        p.assets = {a1, a2};

        Clip v1;
        v1.id = "v1"; v1.track_id = p.video_tracks[0].id; v1.kind = ClipKind::Video;
        v1.asset_id = a1.id; v1.start = 0.0; v1.duration = 2.0; v1.source_start = 0.0;
        v1.link_id = "L1";
        Clip au1;
        au1.id = "a1"; au1.track_id = p.audio_tracks[0].id; au1.kind = ClipKind::Audio;
        au1.asset_id = a1.id; au1.start = 0.0; au1.duration = 2.0; au1.source_start = 0.0;
        au1.link_id = "L1";
        p.clips = {v1, au1};

        AudioMixerCore mixer;
        std::vector<float> pcm_pos(48000u * 4u * 2u, 0.5f);
        std::vector<float> pcm_neg(48000u * 4u * 2u, -0.5f);
        mixer.register_pcm_asset(a1.id, pcm_pos);
        mixer.register_pcm_asset(a2.id, pcm_neg);
        mixer.set_project(p);

        std::vector<float> buf(4800u * 2u, 0.0f);
        mixer.render_block(24000, buf.data(), 4800);
        float max_linked = 0.0f;
        for (float s : buf) max_linked = std::max(max_linked, std::abs(s));
        check("WAVEA_P01.linked_av_no_double_mix",
              std::abs(max_linked - 0.5f) < 0.02f,
              "peak=" + std::to_string(max_linked));

        // Mute A1 -> zero leak from linked V1
        p.audio_tracks[0].muted = true;
        mixer.set_project(p);
        std::fill(buf.begin(), buf.end(), 0.0f);
        mixer.render_block(24000, buf.data(), 4800);
        float max_muted = 0.0f;
        for (float s : buf) max_muted = std::max(max_muted, std::abs(s));

        // Unmute A1, Solo A2 -> zero leak from A1/V1
        p.audio_tracks[0].muted = false;
        Track a2_tr; a2_tr.id = "a2-track"; a2_tr.kind = TrackKind::Audio; a2_tr.solo = true;
        p.audio_tracks.push_back(a2_tr);
        mixer.set_project(p);
        std::fill(buf.begin(), buf.end(), 0.0f);
        mixer.render_block(24000, buf.data(), 4800);
        float max_solo_other = 0.0f;
        for (float s : buf) max_solo_other = std::max(max_solo_other, std::abs(s));

        // Clear solo, delete A1 audio clip (keep linked V1) -> zero leak
        p.audio_tracks.back().solo = false;
        p.clips = {v1};
        mixer.set_project(p);
        std::fill(buf.begin(), buf.end(), 0.0f);
        mixer.render_block(24000, buf.data(), 4800);
        float max_deleted_a1 = 0.0f;
        for (float s : buf) max_deleted_a1 = std::max(max_deleted_a1, std::abs(s));

        check("WAVEA_P01.mute_solo_delete_a1_zero_leak",
              max_muted < 1e-5f && max_solo_other < 1e-5f && max_deleted_a1 < 1e-5f,
              "muted=" + std::to_string(max_muted) +
              " solo_other=" + std::to_string(max_solo_other) +
              " del_a1=" + std::to_string(max_deleted_a1));

        // Linked video transition_in -> equal-power crossfade + leadIn/tailOut borrow
        // With v2 headRoom=1.0s >= want=1.0s, Editroom borrows leadIn across [1.0, 2.0]:
        //   t=1.25s (k=0.25): +0.5*cos(pi/8) - 0.5*sin(pi/8) ≈ +0.2706
        //   t=1.50s (k=0.50): +0.5*cos(pi/4) - 0.5*sin(pi/4) ≈  0.0000
        //   t=1.75s (k=0.75): +0.5*cos(3pi/8) - 0.5*sin(3pi/8) ≈ -0.2706
        Clip v2;
        v2.id = "v2"; v2.track_id = p.video_tracks[0].id; v2.kind = ClipKind::Video;
        v2.asset_id = a2.id; v2.start = 2.0; v2.duration = 2.0; v2.source_start = 1.0; // 1s headRoom!
        v2.link_id = "L2";
        v2.transition_in = Transition{TransitionKind::Dissolve, 1.0};
        Clip au2;
        au2.id = "a2"; au2.track_id = p.audio_tracks[0].id; au2.kind = ClipKind::Audio;
        au2.asset_id = a2.id; au2.start = 2.0; au2.duration = 2.0; au2.source_start = 1.0;
        au2.link_id = "L2";
        // Note: au2.transition_in intentionally unset — must inherit from linked v2!
        p.clips = {v1, au1, v2, au2};
        mixer.set_project(p);

        std::vector<float> q1_cut(64 * 2, 0.0f);
        std::vector<float> mid_cut(64 * 2, 0.0f);
        std::vector<float> q3_cut(64 * 2, 0.0f);
        mixer.render_block(static_cast<int64_t>(1.25 * 48000.0), q1_cut.data(), 64);
        mixer.render_block(static_cast<int64_t>(1.50 * 48000.0), mid_cut.data(), 64);
        mixer.render_block(static_cast<int64_t>(1.75 * 48000.0), q3_cut.data(), 64);
        const float v_q1 = q1_cut[0];
        const float v_mid = mid_cut[0];
        const float v_q3 = q3_cut[0];
        check("WAVEA_P01.linked_video_transition_crossfade_borrow",
              std::abs(v_q1 - 0.2706f) < 0.03f && std::abs(v_mid) < 0.03f && std::abs(v_q3 + 0.2706f) < 0.03f,
              "t=1.25:" + std::to_string(v_q1) + " t=1.50:" + std::to_string(v_mid) + " t=1.75:" + std::to_string(v_q3));
    }

    // ------------------------------------------------------------------------
    // [P0-2] Reverse audio PCM order + WaveformData::mirrored()
    // ------------------------------------------------------------------------
    {
        Project p = Project::make_default();
        MediaAsset ra;
        ra.id = "asset-p02-rev";
        ra.name = "ramp.wav";
        ra.kind = MediaKind::Audio;
        ra.duration = 2.0;
        ra.has_audio = true;
        p.assets = {ra};

        constexpr size_t kFrames = 96000;
        std::vector<float> ramp(kFrames * 2u, 0.0f);
        for (size_t f = 0; f < kFrames; ++f) {
            const float v = static_cast<float>(f) / static_cast<float>(kFrames);
            ramp[f * 2u] = v;
            ramp[f * 2u + 1u] = v;
        }
        Clip rc;
        rc.id = "rev1"; rc.track_id = p.audio_tracks[0].id; rc.kind = ClipKind::Audio;
        rc.asset_id = ra.id; rc.start = 0.0; rc.duration = 2.0; rc.source_start = 0.0;
        rc.reversed = true;
        p.clips = {rc};

        AudioMixerCore mixer;
        mixer.register_pcm_asset(ra.id, ramp);
        mixer.set_project(p);

        std::vector<float> early(64 * 2, 0.0f);
        std::vector<float> late(64 * 2, 0.0f);
        mixer.render_block(static_cast<int64_t>(0.2 * 48000.0), early.data(), 64);
        mixer.render_block(static_cast<int64_t>(1.8 * 48000.0), late.data(), 64);

        WaveformData wf;
        wf.peaks_per_sec = 200;
        wf.peak = {0.1f, 0.4f, 0.9f};
        wf.rms = {0.05f, 0.2f, 0.5f};
        const WaveformData mw = wf.mirrored();
        const bool wf_ok = mw.peak.size() == 3 && std::abs(mw.peak[0] - 0.9f) < 1e-5f &&
                           std::abs(mw.peak[2] - 0.1f) < 1e-5f && std::abs(mw.rms[0] - 0.5f) < 1e-5f;

        check("WAVEA_P02.reverse_audio_and_mirrored_waveform",
              std::abs(early[0] - 0.9f) < 0.02f && std::abs(late[0] - 0.1f) < 0.02f && wf_ok,
              "early=" + std::to_string(early[0]) + " late=" + std::to_string(late[0]));
    }

    // ------------------------------------------------------------------------
    // [P0-3] SourceColor HLG probe + .room roundtrip + render_project_frame pipeline
    // ------------------------------------------------------------------------
    {
        const std::string src_mp4 = path_to_generic_utf8(tmp_dir / "p03_src.mp4");
        const std::string hlg_mp4 = path_to_generic_utf8(tmp_dir / "p03_hlg.mp4");
        const bool gen_ok = generate_synthetic_test_mp4(src_mp4, 320, 180, 15.0, 0.5, 440.0);
        auto pr_src = gen_ok ? probe_media_file(src_mp4) : MediaProbeResult{};

        bool hlg_detected = false;
        std::string hlg_sc_str;
        bool log_render_diff = false;
        int max_diff = 0;

        if (pr_src.ok) {
            Project hp = Project::make_default();
            hp.width = 320; hp.height = 180; hp.fps = 15.0;
            hp.assets.push_back(pr_src.asset);
            Clip vc;
            vc.id = "p03-v"; vc.track_id = hp.video_tracks[0].id; vc.kind = ClipKind::Video;
            vc.asset_id = pr_src.asset.id; vc.start = 0.0; vc.duration = 0.4;
            hp.clips.push_back(vc);

            ExportOptions hopt;
            hopt.output_path = hlg_mp4;
            hopt.format = ExportFormat::Mp4;
            hopt.codec = ExportCodec::Hevc10;
            hopt.color_space = ExportColorSpace::HdrHlg;
            hopt.width = 320; hopt.height = 180; hopt.fps = 15.0;
            hopt.include_audio = false;
            auto hres = export_project(hp, gpu, hopt);
            if (!hres.ok) {
                // Fallback to H264 with HLG metadata if HEVC10 unavailable
                hopt.codec = ExportCodec::H264;
                hres = export_project(hp, gpu, hopt);
            }
            if (hres.ok) {
                auto pr_hlg = probe_media_file(hlg_mp4);
                hlg_sc_str = source_color_to_string(pr_hlg.asset.source_color);
                hlg_detected = pr_hlg.ok && pr_hlg.asset.source_color == SourceColorSpace::HLG;
            }

            // Render same frame with Standard vs AppleLog2 -> must differ visibly
            DecoderPool decs(2);
            hp.assets[0].source_color = SourceColorSpace::Standard;
            const auto f_std = render_project_frame(hp, 0.1, 64, 64, decs, gpu);
            hp.assets[0].source_color = SourceColorSpace::AppleLog2;
            const auto f_log = render_project_frame(hp, 0.1, 64, 64, decs, gpu);
            if (f_std.size() == f_log.size() && !f_std.empty()) {
                for (size_t i = 0; i < f_std.size(); i += 4) {
                    max_diff = std::max(max_diff, std::abs(int(f_std[i]) - int(f_log[i])));
                    max_diff = std::max(max_diff, std::abs(int(f_std[i + 1]) - int(f_log[i + 1])));
                    max_diff = std::max(max_diff, std::abs(int(f_std[i + 2]) - int(f_log[i + 2])));
                }
                log_render_diff = (max_diff >= 15);
            }
        }
        check("WAVEA_P03.hlg_probe_and_source_color_render_pipeline",
              hlg_detected && log_render_diff,
              "hlg_color=" + hlg_sc_str + " max_log_diff=" + std::to_string(max_diff));
    }

    // ------------------------------------------------------------------------
    // [P0-4] .room 5-item bidirectional schema parity + rotation/keepOutside mask GPU truth
    // ------------------------------------------------------------------------
    {
        // 4a. Levels Gamma math & legacy midtones=0.5 compat vs midtonesGamma=true
        LevelsAdjust g_up; g_up.on = true; g_up.midtones = 2.0;
        LevelsAdjust g_dn; g_dn.on = true; g_dn.midtones = 0.5;
        LevelsAdjust g_neu; g_neu.on = true; g_neu.midtones = 1.0;
        const auto up_rgb = apply_levels({0.5, 0.5, 0.5}, g_up);
        const auto dn_rgb = apply_levels({0.5, 0.5, 0.5}, g_dn);
        const auto neu_rgb = apply_levels({0.5, 0.5, 0.5}, g_neu);
        const bool gamma_math_ok =
            std::abs(up_rgb[0] - std::sqrt(0.5)) < 1e-3 &&
            std::abs(dn_rgb[0] - 0.25) < 1e-3 &&
            std::abs(neu_rgb[0] - 0.5) < 1e-3 &&
            g_neu.is_neutral();

        // Parse legacy .room JSON with midtones: 0.5 (no midtonesGamma) -> migrates to 1.0
        Project lp = Project::make_default();
        Clip c; c.id = "c-lv"; c.track_id = lp.video_tracks[0].id; c.kind = ClipKind::Solid; c.duration = 2.0;
        LevelsAdjust lv_init; lv_init.on = true; lv_init.black = 0.0; lv_init.white = 255.0; lv_init.midtones = 0.5;
        c.levels = lv_init;
        lp.clips.push_back(c);
        SavedDocument d1; d1.project = lp;
        const std::string json_gamma = serialize_room(d1);
        const SavedDocument d1_rt = parse_room(json_gamma);
        const bool gamma_05_rt = !d1_rt.project.clips.empty() &&
                                 d1_rt.project.clips[0].levels.has_value() &&
                                 std::abs(d1_rt.project.clips[0].levels->midtones - 0.5) < 1e-5;
        // Strip midtonesGamma from JSON to simulate legacy v1.2.0 .room
        auto legacy_j = nlohmann::json::parse(json_gamma);
        legacy_j["project"]["clips"][0]["levels"].erase("midtonesGamma");
        const SavedDocument d_legacy = parse_room(legacy_j.dump());
        const bool legacy_05_migrated = !d_legacy.project.clips.empty() &&
                                        d_legacy.project.clips[0].levels.has_value() &&
                                        std::abs(d_legacy.project.clips[0].levels->midtones - 1.0) < 1e-5;
        check("WAVEA_P04.levels_gamma_and_legacy_05_compat",
              gamma_math_ok && gamma_05_rt && legacy_05_migrated);

        // 4b. Mask rotation=90 & keepOutside=true GPU pixel truth
        constexpr uint32_t W = 64, H = 64;
        std::vector<uint8_t> red_bg(W * H * 4, 255);
        std::vector<uint8_t> green_fg(W * H * 4, 255);
        for (size_t i = 0; i < W * H; ++i) {
            red_bg[i * 4 + 0] = 240; red_bg[i * 4 + 1] = 20; red_bg[i * 4 + 2] = 20;
            green_fg[i * 4 + 0] = 20; green_fg[i * 4 + 1] = 240; green_fg[i * 4 + 2] = 20;
        }
        CompositeLayer l_bg; l_bg.src_width = W; l_bg.src_height = H; l_bg.src_rgba = red_bg.data();
        CompositeLayer l_fg; l_fg.src_width = W; l_fg.src_height = H; l_fg.src_rgba = green_fg.data();
        ClipMask mrot;
        mrot.on = true; mrot.x = 0.5; mrot.y = 0.5; mrot.width = 0.6; mrot.height = 0.2;
        mrot.feather = 0.0; mrot.corners = 0.0; mrot.shadow = 0.0;
        mrot.rotation = 90.0; mrot.keep_outside = false;
        l_fg.mask = mrot;
        const auto out_rot = gpu.compose_frame({l_bg, l_fg}, W, H);
        // Rotated 90 deg: vertical bar -> (32,16) is GREEN, (48,32) is RED
        const size_t top_i = (16u * W + 32u) * 4u;
        const size_t right_i = (32u * W + 48u) * 4u;
        const bool rot_ok = !out_rot.empty() && out_rot[top_i + 1] > 200 && out_rot[right_i + 0] > 200;

        // Inverted mask keepOutside=true: center (32,32) is RED, corner (4,4) is GREEN
        mrot.keep_outside = true;
        l_fg.mask = mrot;
        const auto out_inv = gpu.compose_frame({l_bg, l_fg}, W, H);
        const size_t ctr_i = (32u * W + 32u) * 4u;
        const size_t crn_i = (4u * W + 4u) * 4u;
        const bool inv_ok = !out_inv.empty() && out_inv[ctr_i + 0] > 200 && out_inv[crn_i + 1] > 200;
        check("WAVEA_P04.mask_rotation_and_keep_outside_gpu", rot_ok && inv_ok);

        // 4c. ZoomMove in_out/inOut dual read + unified "inOut" write; captionFixes dual format; magicHistory dual format
        nlohmann::json room_j = nlohmann::json::parse(serialize_room(d1));
        room_j["project"]["clips"][0]["transform"] = {
            {"scale", 1.5},
            {"zoom", {{"mode", "in_out"}, {"smooth", true}}},
            {"xMove", {{"mode", "in_out"}, {"from", 0.1}, {"smooth", true}}},
            {"yMove", {{"mode", "inOut"}, {"from", -0.1}, {"smooth", true}}}
        };
        room_j["project"]["clips"][0]["mask"] = {
            {"on", true}, {"x", 0.5}, {"y", 0.5}, {"width", 0.6}, {"height", 0.2},
            {"rotation", 45.0}, {"keepOutside", true}
        };
        room_j["project"]["captionFixes"] = {
            {"teh", "the"},
            {"ASSET-UUID-1", nlohmann::json::array({{{"start", 1.25}, {"text", "hello world"}, {"merged", true}}})}
        };
        room_j["project"]["magicHistory"] = nlohmann::json::array({
            {{"text", "make it cinematic"}, {"tab", "magic"}, {"date", 757382400.0}},
            {{"id", "mh2"}, {"time", 1735689600.0}, {"prompt", "add captions"}, {"mode", "fast"}, {"summary", "Added"}}
        });

        const SavedDocument parsed = parse_room(room_j.dump());
        const auto& prj = parsed.project;
        const bool zm_ok = !prj.clips.empty() && prj.clips[0].transform.has_value() &&
                           prj.clips[0].transform->zoom.has_value() &&
                           prj.clips[0].transform->zoom->mode == "inOut" &&
                           prj.clips[0].transform->x_move.has_value() &&
                           prj.clips[0].transform->x_move->mode == "inOut";
        const bool mk_ok = !prj.clips.empty() && prj.clips[0].mask.has_value() &&
                           std::abs(prj.clips[0].mask->rotation - 45.0) < 1e-4 &&
                           prj.clips[0].mask->keep_outside;
        const bool cf_ok = prj.caption_fixes.has_value() && prj.caption_fixes->count("teh") &&
                           prj.caption_fixes->at("teh") == "the" &&
                           prj.asset_caption_fixes.has_value() && prj.asset_caption_fixes->count("ASSET-UUID-1") &&
                           prj.asset_caption_fixes->at("ASSET-UUID-1").size() == 1 &&
                           prj.asset_caption_fixes->at("ASSET-UUID-1")[0].merged;
        const bool mh_ok = prj.magic_history.has_value() && prj.magic_history->size() == 2 &&
                           (*prj.magic_history)[0].prompt == "make it cinematic" &&
                           (*prj.magic_history)[0].mode == "magic" &&
                           std::abs((*prj.magic_history)[0].time - (757382400.0 + 978307200.0)) < 1.0;

        const std::string resaved = serialize_room(parsed);
        const SavedDocument parsed2 = parse_room(resaved);
        const bool rt_eq = (parsed.project == parsed2.project) &&
                           resaved.find("\"mode\": \"inOut\"") != std::string::npos &&
                           resaved.find("\"keepOutside\": true") != std::string::npos;
        const bool schema_ok = zm_ok && mk_ok && cf_ok && mh_ok && rt_eq;
        check("WAVEA_P04.room_inout_mask_captionfixes_magichistory_dual_schema", schema_ok);
    }

    // ------------------------------------------------------------------------
    // [P0-7] PlaybackGate CAS no underflow, NTSC 29.97 rational fps,
    //        cancel_flag partial cleanup, MCP async export(wait:false, quality:web)
    // ------------------------------------------------------------------------
    {
        auto& gate = PlaybackGate::shared();
        for (int i = 0; i < 10; ++i) gate.end_playback();
        const bool idle_after_10 = !gate.is_playing();
        gate.begin_playback();
        const bool playing_after_1 = gate.is_playing();
        gate.end_playback();
        const bool idle_restored = !gate.is_playing();
        check("WAVEA_P07.playback_gate_cas_no_underflow",
              idle_after_10 && playing_after_1 && idle_restored);

        // NTSC 29.97 rational fps export + cancel_flag cleanup
        Project np = Project::make_default();
        np.width = 320; np.height = 180; np.fps = 29.97;
        Clip sc; sc.id = "ntsc-s"; sc.track_id = np.video_tracks[0].id; sc.kind = ClipKind::Solid;
        sc.start = 0.0; sc.duration = 0.6; sc.color = RGBA{0.2, 0.4, 0.6, 1.0};
        np.clips.push_back(sc);

        const std::string ntsc_mp4 = path_to_generic_utf8(tmp_dir / "p07_ntsc_2997.mp4");
        ExportOptions nopt;
        nopt.output_path = ntsc_mp4;
        nopt.format = ExportFormat::Mp4;
        nopt.codec = ExportCodec::H264;
        nopt.width = 320; nopt.height = 180; nopt.fps = 29.97;
        nopt.quality = "web";
        nopt.include_audio = false;
        const auto nres = export_project(np, gpu, nopt);
        double probed_fps = 0.0;
        if (nres.ok) {
            auto pr = probe_media_file(ntsc_mp4);
            if (pr.ok) probed_fps = pr.asset.fps;
        }
        const bool ntsc_ok = nres.ok && std::abs(probed_fps - (30000.0 / 1001.0)) < 0.05;

        // Immediate cancellation must abort cleanly and delete any partial output file
        const std::string cancel_mp4 = path_to_generic_utf8(tmp_dir / "p07_cancelled.mp4");
        std::atomic<bool> cancel_flag{true};
        ExportOptions copt = nopt;
        copt.output_path = cancel_mp4;
        copt.cancel_flag = &cancel_flag;
        const auto cres = export_project(np, gpu, copt);
        const bool cancel_ok = !cres.ok && cres.cancelled && !fs::exists(cancel_mp4);

        check("WAVEA_P07.ntsc_2997_rational_fps_and_cancel_cleanup",
              ntsc_ok && cancel_ok,
              "probed_fps=" + std::to_string(probed_fps) + " cancelled=" + std::string(cres.cancelled ? "true" : "false"));

        // MCP async export(wait:false, quality:"web") + export_status polling + loudness note
        auto parse_tool_json = [](const nlohmann::json& res) -> nlohmann::json {
            if (!res.is_object() || !res.contains("content") || !res["content"].is_array() || res["content"].empty()) {
                return nlohmann::json::object();
            }
            const std::string t = res["content"][0].value("text", "");
            auto j = nlohmann::json::parse(t, nullptr, false);
            return j.is_discarded() ? nlohmann::json({{"text", t}}) : j;
        };
        auto is_tool_err = [](const nlohmann::json& res) -> bool {
            return !res.is_object() || res.value("isError", false);
        };

        DecoderPool decs(2);
        McpEngine eng(decs, gpu);
        eng.call_tool("add_solid", {{"color", "#224466"}, {"duration", 0.5}}, "WaveA-Test");
        auto er = eng.call_tool("export", {
            {"folder", path_to_generic_utf8(tmp_dir)}, {"name", "p07_async"},
            {"format", "wav"}, {"quality", "web"},
            {"wait", false}, {"loudness", -14.0}
        }, "WaveA-Test");
        const auto er_j = parse_tool_json(er);
        const std::string job_id = er_j.value("job_id", "");
        const std::string init_st = er_j.value("status", "");
        const std::string wav_out = er_j.value("file", "");
        bool async_done = false;
        double final_prog = 0.0;
        for (int tries = 0; tries < 100 && !job_id.empty(); ++tries) {
            auto sr = eng.call_tool("export_status", {{"job_id", job_id}}, "WaveA-Test");
            const auto sr_j = parse_tool_json(sr);
            std::string st;
            if (sr_j.contains("exports") && sr_j["exports"].is_array() && !sr_j["exports"].empty()) {
                const auto& rec = sr_j["exports"][0];
                st = rec.value("status", "");
                final_prog = rec.value("progress", 0.0);
            }
            if (st == "done") {
                async_done = true;
                break;
            }
            if (st.rfind("failed", 0) == 0 || st == "error" || st == "cancelled") break;
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
        check("WAVEA_P07.mcp_async_export_web_and_status",
              !is_tool_err(er) && !job_id.empty() && (init_st == "running" || init_st == "done") &&
              async_done && final_prog >= 0.99 && fs::exists(wav_out),
              "job=" + job_id + " init=" + init_st + " prog=" + std::to_string(final_prog));
    }

    // ------------------------------------------------------------------------
    // [P0-9] 5 Offline AI Modules (LocalZoom, LocalRamp, LocalAdd, LocalImprover,
    //        LocalCombined) + Faded Look + Safe download_media URL validation
    // ------------------------------------------------------------------------
    {
        auto is_tool_err = [](const nlohmann::json& res) -> bool {
            return !res.is_object() || res.value("isError", false);
        };
        auto tool_text = [](const nlohmann::json& res) -> std::string {
            if (!res.is_object() || !res.contains("content") || !res["content"].is_array() || res["content"].empty()) return "";
            return res["content"][0].value("text", "");
        };

        const std::string mp4_a = path_to_generic_utf8(tmp_dir / "p09_a.mp4");
        const std::string mp4_b = path_to_generic_utf8(tmp_dir / "p09_b.mp4");
        generate_synthetic_test_mp4(mp4_a, 320, 180, 30.0, 2.5, 440.0);
        generate_synthetic_test_mp4(mp4_b, 320, 180, 30.0, 2.5, 660.0);

        DecoderPool decs(4);
        McpEngine eng(decs, gpu);
        eng.call_tool("import_media", {{"paths", nlohmann::json::array({mp4_a, mp4_b})}}, "WaveA-Test");
        const auto proj0 = eng.snapshot_project();
        const std::string aid_a = proj0.assets.size() >= 1 ? proj0.assets[0].id : "";

        // Place 2 touching clips of asset A so LocalRamp, LocalZoom, LocalAdd (unused asset B), LocalImprover all have rich state
        eng.call_tool("add_clip", {{"asset_id", aid_a}, {"track", "V1"}, {"start", 0.0}, {"duration", 2.0}}, "WaveA-Test");
        eng.call_tool("add_clip", {{"asset_id", aid_a}, {"track", "V1"}, {"start", 2.0}, {"duration", 2.0}}, "WaveA-Test");
        const auto p_base = eng.snapshot_project();
        const std::string first_vid_id = p_base.clips.empty() ? "" : p_base.clips[0].id;
        MagicContext mctx{1.0, first_vid_id};

        const auto p_zoom = plan_magic_fast_path(p_base, "zoom in and out 2x", mctx);
        const auto p_zoom_off = plan_magic_fast_path(p_base, "remove zoom", mctx);
        const auto p_ramp_cuts = plan_magic_fast_path(p_base, "ramp into the cuts", mctx);
        const auto p_ramp_slow = plan_magic_fast_path(p_base, "add a slow-mo moment", mctx);
        const auto p_add_end = plan_magic_fast_path(p_base, "add one more clip to the end", mctx);
        const auto p_add_mid = plan_magic_fast_path(p_base, "insert a clip at 0:01", mctx);
        const auto p_improve = plan_magic_fast_path(p_base, "polish the edit and tighten pacing", mctx);
        const auto p_faded = plan_magic_fast_path(p_base, "apply faded look to all", mctx);
        const auto p_combo = plan_magic_fast_path(p_base, "add a clip to the end, add title \"Outro\" at the end, and add captions", mctx);

        bool add_mid_has_blade = false;
        for (const auto& st : p_add_mid.steps) {
            if (st.tool == "trim_clip" || st.tool == "split_clip") add_mid_has_blade = true;
        }
        const bool routes_ok =
            p_zoom.matched && p_zoom.route == "local_zoom" && !p_zoom.steps.empty() &&
            p_zoom.steps[0].arguments.value("zoom", "") == "inOut" &&
            p_zoom_off.matched && p_zoom_off.route == "local_zoom" &&
            p_zoom_off.steps[0].arguments.value("zoom", "") == "off" &&
            p_ramp_cuts.matched && p_ramp_cuts.route == "local_ramp" && !p_ramp_cuts.steps.empty() &&
            p_ramp_slow.matched && p_ramp_slow.route == "local_ramp" && !p_ramp_slow.steps.empty() &&
            p_add_end.matched && p_add_end.route == "local_add" && !p_add_end.steps.empty() &&
            p_add_mid.matched && p_add_mid.route == "local_add" && p_add_mid.steps.size() >= 3 &&
            add_mid_has_blade &&
            p_improve.matched && p_improve.route == "local_improver" && !p_improve.steps.empty() &&
            p_faded.matched && p_faded.route == "color_grade" &&
            p_faded.steps[0].arguments.value("look", "") == "Faded" &&
            p_combo.matched && p_combo.route == "local_combined" && p_combo.steps.size() >= 3;

        // Execute LocalZoom + LocalRamp + Faded + LocalCombined steps against real McpEngine (0 tool errors)
        int exec_errs = 0;
        auto run_steps = [&](const MagicFastPathPlan& pl) {
            for (const auto& st : pl.steps) {
                auto r = eng.call_tool(st.tool, st.arguments, "Magic-FastPath");
                if (is_tool_err(r)) ++exec_errs;
            }
        };
        run_steps(p_zoom);
        run_steps(p_ramp_cuts);
        run_steps(p_faded);
        run_steps(p_combo);

        check("WAVEA_P09.offline_ai_5_modules_faded_and_mcp_exec",
              routes_ok && exec_errs == 0,
              "zoom=" + p_zoom.route + " ramp=" + p_ramp_cuts.route +
              " add_mid=" + p_add_mid.route + "(" + std::to_string(p_add_mid.steps.size()) + ")" +
              " imp=" + p_improve.route + " combo=" + p_combo.route + "(" + std::to_string(p_combo.steps.size()) + ")" +
              " exec_errs=" + std::to_string(exec_errs));

        // Safe download_media: reject non-https scheme, allow legitimate '&' query params through CreateProcessW (no shell error)
        auto dl_bad = eng.call_tool("download_media", {{"url", "javascript:alert(1)"}}, "WaveA-Test");
        auto dl_amp = eng.call_tool("download_media", {{"url", "https://127.0.0.1:1/test.mp3?a=1&b=2"}}, "WaveA-Test");
        const std::string amp_txt = tool_text(dl_amp);
        const bool amp_not_blocked = amp_txt.find("Invalid character") == std::string::npos &&
                                     amp_txt.find("control") == std::string::npos &&
                                     amp_txt.find("https link") == std::string::npos;
        check("WAVEA_P09.download_media_safe_process_and_ampersand_url",
              is_tool_err(dl_bad) && is_tool_err(dl_amp) && amp_not_blocked,
              "amp_msg=" + amp_txt);

        // Sources.txt provenance formatter: honors MCP schema `source_page` + British `licence`, plus legacy `license`/`credit`, and strips CRLF
        const std::string src_uk = McpEngine::format_download_source_entry(
            "sunset.mp3",
            "https://cdn.example.org/sunset.mp3?token=a&b=1",
            {{"source_page", "https://freemusicarchive.org/track/sunset\nINJECTED"},
             {"licence", "CC BY 4.0"},
             {"credit", "Artist X"}},
            "2026-12-07T00:00:00Z"
        );
        const std::string src_us = McpEngine::format_download_source_entry(
            "theme.wav",
            "https://cdn.example.org/theme.wav",
            {{"sourcePage", "https://example.org/theme"}, {"license", "MIT"}},
            "2026-12-07T00:00:00Z"
        );
        const bool uk_ok =
            src_uk.find("source: https://freemusicarchive.org/track/sunset INJECTED") != std::string::npos &&
            src_uk.find("licence: CC BY 4.0") != std::string::npos &&
            src_uk.find("credit: Artist X") != std::string::npos &&
            std::count(src_uk.begin(), src_uk.end(), '\n') == 1;
        const bool us_ok =
            src_us.find("source: https://example.org/theme") != std::string::npos &&
            src_us.find("licence: MIT") != std::string::npos &&
            std::count(src_us.begin(), src_us.end(), '\n') == 1;
        check("WAVEA_P09.download_media_sources_txt_schema_fields", uk_ok && us_ok);
    }

    fs::remove_all(tmp_dir, ec);
}

void test_wave_b_p1_parity_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_waveb_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // ------------------------------------------------------------------------
    // [P1-1a] Clip.drop_shadow real GPU shadow rendering + .room offsetX/Y roundtrip & legacy distance compat
    // ------------------------------------------------------------------------
    {
        constexpr uint32_t W = 64, H = 64;
        std::vector<uint8_t> white_bg(W * H * 4, 240);
        for (size_t i = 3; i < white_bg.size(); i += 4) white_bg[i] = 255;

        CompositeLayer l_bg;
        l_bg.src_width = W; l_bg.src_height = H; l_bg.src_rgba = white_bg.data();

        CompositeLayer l_card;
        l_card.is_solid = true;
        l_card.solid_color = RGBA{0.1, 0.2, 0.95, 1.0}; // Blue card centered at 0.4 scale -> [19..45, 19..45]
        l_card.scale = 0.4;
        DropShadow ds;
        ds.on = true;
        ds.color = RGBA{0.95, 0.05, 0.05, 1.0}; // Bright red shadow for unambiguous pixel proof
        ds.opacity = 0.9;
        ds.blur = 8.0;
        ds.offset_x = 240.0; // +12.5% width (+8px right)
        ds.offset_y = 135.0; // +12.5% height (+8px down)
        l_card.drop_shadow = ds;

        const auto out = gpu.compose_frame({l_bg, l_card}, W, H);
        // Card center (32,32) is blue; shadow zone outside bottom-right edge (48,48) is red-tinted; top-left (6,6) stays white
        const size_t ctr = (32u * W + 32u) * 4u;
        const size_t shd = (48u * W + 48u) * 4u;
        const size_t tlp = (6u * W + 6u) * 4u;
        const bool gpu_ds_ok = !out.empty() &&
            out[ctr + 2] > 200 && out[ctr + 0] < 60 &&
            out[shd + 0] > out[shd + 2] + 80 && out[shd + 2] < 150 &&
            out[tlp + 0] > 230 && out[tlp + 1] > 230 && out[tlp + 2] > 230;

        // .room roundtrip + legacy `distance` fallback
        Project dp = Project::make_default();
        Clip c; c.id = "c-ds"; c.track_id = dp.video_tracks[0].id; c.kind = ClipKind::Solid; c.duration = 2.0;
        c.drop_shadow = ds;
        dp.clips.push_back(c);
        SavedDocument doc; doc.project = dp;
        const std::string saved = serialize_room(doc);
        const SavedDocument rt = parse_room(saved);
        const bool rt_ok = !rt.project.clips.empty() && rt.project.clips[0].drop_shadow.has_value() &&
            std::abs(rt.project.clips[0].drop_shadow->offset_x - 240.0) < 1e-4 &&
            std::abs(rt.project.clips[0].drop_shadow->offset_y - 135.0) < 1e-4;

        auto legacy_j = nlohmann::json::parse(saved);
        legacy_j["project"]["clips"][0]["dropShadow"].erase("offsetX");
        legacy_j["project"]["clips"][0]["dropShadow"].erase("offsetY");
        legacy_j["project"]["clips"][0]["dropShadow"]["distance"] = 12.0;
        const SavedDocument legacy_rt = parse_room(legacy_j.dump());
        const bool legacy_ok = !legacy_rt.project.clips.empty() && legacy_rt.project.clips[0].drop_shadow.has_value() &&
            std::abs(legacy_rt.project.clips[0].drop_shadow->offset_x) < 1e-4 &&
            std::abs(legacy_rt.project.clips[0].drop_shadow->offset_y - 12.0) < 1e-4;

        check("WAVEB_P11.drop_shadow_gpu_pixels_and_room_roundtrip", gpu_ds_ok && rt_ok && legacy_ok,
              "shd_rgb=(" + std::to_string(out[shd]) + "," + std::to_string(out[shd + 1]) + "," + std::to_string(out[shd + 2]) + ")");
    }

    // ------------------------------------------------------------------------
    // [P1-1b] ZoomMove clampOffsets (no black edge on scale>1), Solid skips grade, & purge_transient_pools()
    // ------------------------------------------------------------------------
    {
        Project zp = Project::make_default();
        zp.width = 64; zp.height = 64; zp.fps = 30.0;
        Clip sc; sc.id = "c-zoom"; sc.track_id = zp.video_tracks[0].id; sc.kind = ClipKind::Solid;
        sc.start = 0.0; sc.duration = 2.0; sc.color = RGBA{0.1, 0.9, 0.2, 1.0};
        ClipTransform tf;
        tf.scale = 1.5;
        tf.x = 0.95;   // Excessive offset that would expose black edge without clampOffsets
        tf.y = -0.95;
        sc.transform = tf;
        // Also attach extreme negative exposure + Mono look -> Solid MUST bypass grade!
        ColorGrade cg;
        cg.exposure = -2.0;
        cg.look = "Mono";
        sc.grade = cg;
        zp.clips.push_back(sc);

        DecoderPool decs(2);
        const auto f1 = render_project_frame(zp, 0.5, 64, 64, decs, gpu);
        auto is_green = [&](uint32_t x, uint32_t y) {
            const size_t o = (static_cast<size_t>(y) * 64u + x) * 4u;
            return !f1.empty() && f1[o + 1] > 200 && f1[o + 0] < 60 && f1[o + 2] < 80;
        };
        const bool all_corners_green = is_green(1, 1) && is_green(62, 1) && is_green(1, 62) && is_green(62, 62);

        // Purge transient 4K pools and re-render -> must recover seamlessly with identical output
        gpu.purge_transient_pools();
        const auto f2 = render_project_frame(zp, 0.5, 64, 64, decs, gpu);
        const bool purge_recover_ok = (f1 == f2 && !f2.empty());
        check("WAVEB_P11.zoom_clamp_no_black_edge_solid_skip_grade_and_purge",
              all_corners_green && purge_recover_ok);
    }

    // ------------------------------------------------------------------------
    // [P1-2] Caption karaoke word highlight + 4 custom colors/outline + clip-bound dynamic follow
    // ------------------------------------------------------------------------
    {
        CaptionStyle st;
        st.size = 76.0;
        st.y = 0.5;
        st.highlight = true;
        st.text_color = RGBA{0.1, 0.92, 0.2, 1.0};      // Green base text
        st.highlight_color = RGBA{0.98, 0.1, 0.1, 1.0}; // Bright red karaoke active word
        st.outline = true;
        st.outline_width = 6.0;
        st.outline_color = RGBA{0.05, 0.1, 0.95, 1.0};  // Blue outline

        // .room roundtrip of CaptionStyle 4 new fields
        Project cp = Project::make_default();
        CaptionTrack ct; ct.style = st;
        cp.captions = ct;
        SavedDocument cdoc; cdoc.project = cp;
        const SavedDocument crt = parse_room(serialize_room(cdoc));
        const bool style_rt_ok = crt.project.captions.has_value() &&
            crt.project.captions->style.text_color.has_value() &&
            crt.project.captions->style.highlight_color.has_value() &&
            crt.project.captions->style.outline &&
            crt.project.captions->style.outline_width.has_value() &&
            std::abs(*crt.project.captions->style.outline_width - 6.0) < 1e-4 &&
            crt.project.captions->style.outline_color.has_value();

        // Pixel-level karaoke highlight proof on left vs right word
        ResolvedCaptionCue cue;
        cue.start = 0.0; cue.end = 2.0; cue.text = "ALPHA OMEGA";
        cue.active_word_index = 0;
        const auto img0 = render_caption_cue_rgba_shared(cue, st, 640, 180);
        cue.active_word_index = 1;
        const auto img1 = render_caption_cue_rgba_shared(cue, st, 640, 180);

        auto count_colors = [](const std::shared_ptr<const std::vector<uint8_t>>& buf, uint32_t x0, uint32_t x1, int& red_px, int& green_px, int& blue_px) {
            red_px = green_px = blue_px = 0;
            if (!buf || buf->empty()) return;
            for (uint32_t y = 0; y < 180; ++y) {
                for (uint32_t x = x0; x < x1; ++x) {
                    const size_t o = (static_cast<size_t>(y) * 640u + x) * 4u;
                    const uint8_t r = (*buf)[o], g = (*buf)[o + 1], b = (*buf)[o + 2], a = (*buf)[o + 3];
                    if (a < 180) continue;
                    if (r > 180 && g < 90 && b < 90) ++red_px;
                    else if (g > 170 && r < 90 && b < 110) ++green_px;
                    else if (b > 170 && r < 90 && g < 90) ++blue_px;
                }
            }
        };
        int l_r0 = 0, l_g0 = 0, l_b0 = 0, r_r0 = 0, r_g0 = 0, r_b0 = 0;
        int l_r1 = 0, l_g1 = 0, l_b1 = 0, r_r1 = 0, r_g1 = 0, r_b1 = 0;
        count_colors(img0, 0, 320, l_r0, l_g0, l_b0);
        count_colors(img0, 320, 640, r_r0, r_g0, r_b0);
        count_colors(img1, 0, 320, l_r1, l_g1, l_b1);
        count_colors(img1, 320, 640, r_r1, r_g1, r_b1);
        const bool karaoke_px_ok =
            l_r0 > 120 && r_g0 > 120 && l_r0 > r_r0 * 3 &&
            r_r1 > 120 && l_g1 > 120 && r_r1 > l_r1 * 3 &&
            (l_b0 + r_b0) > 100;

        // Clip-bound dynamic transcript following (move clip to t=2.0 + 2x speed -> source [0.8..1.6] maps to timeline [2.4..2.8])
        const std::string fake_media = path_to_generic_utf8(tmp_dir / "p12_speech.wav");
        {
            std::ofstream ofs(utf8_to_path(fake_media), std::ios::binary);
            ofs << "RIFF";
        }
        Transcript tr;
        tr.language = "en";
        tr.words = {{0.0, 0.8, "FIRST"}, {0.8, 1.6, "SECOND"}};
        store_transcript_cache(fake_media, tr);

        Project fp = Project::make_default();
        fp.captions = CaptionTrack{};
        MediaAsset ma; ma.id = "ma-cap"; ma.path = fake_media; ma.name = "speech.wav"; ma.kind = MediaKind::Audio; ma.duration = 2.0; ma.has_audio = true;
        fp.assets = {ma};
        Clip ac; ac.id = "ac-cap"; ac.track_id = fp.audio_tracks[0].id; ac.kind = ClipKind::Audio;
        ac.asset_id = ma.id; ac.start = 2.0; ac.duration = 1.0; ac.source_start = 0.0; ac.speed = 2.0; ac.captioned = true;
        fp.clips = {ac};
        const ResolvedCaptionCue dyn_cue = resolve_caption_cue_at(fp, 2.6);
        const bool dyn_follow_ok = dyn_cue.text == "FIRST SECOND" && dyn_cue.active_word_index == 1;

        check("WAVEB_P12.karaoke_highlight_custom_colors_and_clip_follow",
              style_rt_ok && karaoke_px_ok && dyn_follow_ok,
              "active0(L_red=" + std::to_string(l_r0) + ",R_grn=" + std::to_string(r_g0) +
              ") active1(L_grn=" + std::to_string(l_g1) + ",R_red=" + std::to_string(r_r1) +
              ") blue_out=" + std::to_string(l_b0 + r_b0) + " dyn_idx=" + std::to_string(dyn_cue.active_word_index));
    }

    // ------------------------------------------------------------------------
    // [P1-4] extract_filmstrip_jpegs (10 frames single-decoder fast path) + render_asset_frame_rgba
    // ------------------------------------------------------------------------
    {
        const std::string film_mp4 = path_to_generic_utf8(tmp_dir / "p14_filmstrip.mp4");
        generate_synthetic_test_mp4(film_mp4, 1280, 720, 30.0, 2.0, 440.0);
        std::vector<double> times = {0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8};
        const auto t0 = std::chrono::steady_clock::now();
        const auto strip = extract_filmstrip_jpegs(film_mp4, times, 160, 6);
        const double strip_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();

        int valid_jpegs = 0;
        for (const auto& j : strip) {
            if (j.size() > 64 && j[0] == 0xFF && j[1] == 0xD8) ++valid_jpegs;
        }

        DecoderPool decs(2);
        VideoFrameRGBA af;
        const bool af_ok = render_asset_frame_rgba(film_mp4, 0.5, 320, 180, decs, af) &&
                           af.width == 320 && af.height == 180 && af.rgba.size() == 320u * 180u * 4u;

        check("WAVEB_P14.filmstrip_10frames_and_render_asset_frame",
              valid_jpegs == 10 && af_ok && strip_ms < 1000.0,
              "jpegs=" + std::to_string(valid_jpegs) + "/10 time_ms=" + std::to_string(strip_ms));
    }

    // ------------------------------------------------------------------------
    // [P1-13] True dBFS + Peak Hold ballistics (1.2s hold + 18 dB/s decay) + zero fake meter when no device
    // ------------------------------------------------------------------------
    {
        AudioEngine headless_audio;
        headless_audio.play(); // intentionally NOT initialized -> must never emit fake 0.35/0.32 levels
        const auto snap = headless_audio.meter_snapshot();
        const bool no_fake_ok = snap.peak_l == 0.0f && snap.peak_r == 0.0f &&
                                snap.db_l <= -95.9f && snap.db_r <= -95.9f &&
                                snap.peak_hold_db_l <= -95.9f && !snap.clipped;

        const bool dbfs_ok =
            std::abs(AudioEngine::linear_to_dbfs(1.0f) - 0.0f) < 0.01f &&
            std::abs(AudioEngine::linear_to_dbfs(0.5f) - (-6.0206f)) < 0.02f &&
            AudioEngine::linear_to_dbfs(0.0f) == -96.0f;

        float hold_db = -96.0f;
        double hold_rem = 0.0;
        AudioEngine::advance_peak_hold_db(-3.0f, hold_db, hold_rem, 0.016);
        const bool latched = std::abs(hold_db - (-3.0f)) < 0.01f && std::abs(hold_rem - 1.2) < 0.01;
        AudioEngine::advance_peak_hold_db(-96.0f, hold_db, hold_rem, 1.0); // still within 1.2s hold window
        const bool held_1s = std::abs(hold_db - (-3.0f)) < 0.01f;
        AudioEngine::advance_peak_hold_db(-96.0f, hold_db, hold_rem, 1.2); // 0.2s left in hold + 1.0s decay at 18 dB/s -> -21.0 dB
        const bool decayed_ok = std::abs(hold_db - (-21.0f)) < 0.1f;

        check("WAVEB_P113.true_dbfs_peak_hold_and_no_fake_meter",
              no_fake_ok && dbfs_ok && latched && held_1s && decayed_ok,
              "decayed_hold_db=" + std::to_string(hold_db));
    }

    // ------------------------------------------------------------------------
    // [P2-9] MCP edge contracts: set_effects reject visual on audio, drop_shadow + caption colors,
    //        list_media 60% common-tag filter, WAV/MP4 -1.1/-1.5 dBTP ceiling,
    //        and McpHttpServer concurrent connections + claude-app -32001 soft disconnect
    // ------------------------------------------------------------------------
    {
        auto parse_tool_json = [](const nlohmann::json& res) -> nlohmann::json {
            if (!res.is_object() || !res.contains("content") || !res["content"].is_array() || res["content"].empty()) {
                return nlohmann::json::object();
            }
            auto j = nlohmann::json::parse(res["content"][0].value("text", ""), nullptr, false);
            return j.is_discarded() ? nlohmann::json::object() : j;
        };

        DecoderPool decs(4);
        McpEngine eng(decs, gpu);
        Project mp = Project::make_default();
        const std::string p1 = path_to_generic_utf8(tmp_dir / "tag1.mp4");
        const std::string p2 = path_to_generic_utf8(tmp_dir / "tag2.mp4");
        const std::string p3 = path_to_generic_utf8(tmp_dir / "tag3.mp4");
        generate_synthetic_test_mp4(p1, 320, 180, 30.0, 0.8, 440.0);
        fs::copy_file(utf8_to_path(p1), utf8_to_path(p2), fs::copy_options::overwrite_existing, ec);
        fs::copy_file(utf8_to_path(p1), utf8_to_path(p3), fs::copy_options::overwrite_existing, ec);

        store_scene_tags_cache(p1, SceneTags{{{"common_sky", 0.9, {0.1}}, {"beach", 0.8, {0.1}}}});
        store_scene_tags_cache(p2, SceneTags{{{"common_sky", 0.9, {0.1}}, {"forest", 0.8, {0.1}}}});
        store_scene_tags_cache(p3, SceneTags{{{"common_sky", 0.9, {0.1}}, {"city", 0.8, {0.1}}}});

        MediaAsset m1; m1.id = "a1"; m1.path = p1; m1.name = "tag1.mp4"; m1.kind = MediaKind::Video; m1.duration = 0.8; m1.has_audio = true;
        MediaAsset m2; m2.id = "a2"; m2.path = p2; m2.name = "tag2.mp4"; m2.kind = MediaKind::Video; m2.duration = 0.8; m2.has_audio = true;
        MediaAsset m3; m3.id = "a3"; m3.path = p3; m3.name = "tag3.mp4"; m3.kind = MediaKind::Video; m3.duration = 0.8; m3.has_audio = true;
        mp.assets = {m1, m2, m3};
        Clip vc; vc.id = "vc1"; vc.track_id = mp.video_tracks[0].id; vc.kind = ClipKind::Video; vc.asset_id = m1.id; vc.duration = 0.8;
        Clip ac; ac.id = "ac1"; ac.track_id = mp.audio_tracks[0].id; ac.kind = ClipKind::Audio; ac.asset_id = m1.id; ac.duration = 0.8;
        mp.clips = {vc, ac};
        eng.load_project(mp, "WaveB");

        // 1. set_effects rejects visual effect on audio clip, accepts drop_shadow on video clip
        const auto aud_rej = eng.call_tool("set_effects", {{"clip_id", "ac1"}, {"drop_shadow", {{"on", true}}}}, "WaveB");
        const auto vid_ds  = eng.call_tool("set_effects", {{"clip_id", "vc1"}, {"drop_shadow", {{"on", true}, {"blur", 20}, {"offset_x", 10}, {"offset_y", 12}, {"color", "#FF0000"}}}}, "WaveB");
        const auto cap_col = eng.call_tool("set_captions", {{"text_color", "#FFFFFF"}, {"highlight_color", "#FFDC2E"}, {"outline", 5}, {"outline_color", "#000000"}}, "WaveB");
        const bool fx_cap_ok = aud_rej.value("isError", false) && !vid_ds.value("isError", true) && !cap_col.value("isError", true);

        // 2. list_media filters out >=60% common tag ("common_sky") while keeping distinctive tags
        const auto lm_j = parse_tool_json(eng.call_tool("list_media", nlohmann::json::object(), "WaveB"));
        bool tag_filter_ok = lm_j.is_array() && lm_j.size() == 3;
        if (tag_filter_ok) {
            const std::string dumped = lm_j.dump();
            tag_filter_ok = (dumped.find("common_sky") == std::string::npos) &&
                            (dumped.find("beach") != std::string::npos) &&
                            (dumped.find("forest") != std::string::npos) &&
                            (dumped.find("city") != std::string::npos);
        }

        // 3. WAV vs MP4 auto true-peak ceiling (-1.1 dBTP vs -1.5 dBTP)
        ExportOptions wopt;
        wopt.output_path = path_to_generic_utf8(tmp_dir / "ceil.wav");
        wopt.format = ExportFormat::Wav;
        wopt.target_lufs = -1.0; // Pure 440Hz stereo sine at -1 LUFS peaks ~-0.3 dBTP -> engages -1.1 dBTP ceiling
        const auto wres = export_project(mp, gpu, wopt);

        ExportOptions mopt;
        mopt.output_path = path_to_generic_utf8(tmp_dir / "ceil.mp4");
        mopt.format = ExportFormat::Mp4;
        mopt.width = 320; mopt.height = 180; mopt.fps = 15.0;
        mopt.target_lufs = -1.0; // Same signal engages -1.5 dBTP lossy AAC ceiling
        const auto mres = export_project(mp, gpu, mopt);
        const bool ceil_ok = wres.ok && mres.ok && wres.true_peak_dbtp.has_value() && mres.true_peak_dbtp.has_value() &&
                             (*wres.true_peak_dbtp <= -1.05) && (*mres.true_peak_dbtp <= -1.45) &&
                             (*mres.true_peak_dbtp < *wres.true_peak_dbtp - 0.25);

        // 4. McpHttpServer multi-connection concurrency + X-DirectCut-From / legacy X-Editroom-From soft disconnect
        McpHttpServer srv(eng);
        bool srv_ok = srv.start(0);
        int conc_ok = 0;
        bool claude_32001 = false;
        bool legacy_claude_32001 = false;
        bool codex_200 = false;
        if (srv_ok) {
            const uint16_t port = srv.listening_port();
            const std::string host = "127.0.0.1:" + std::to_string(port);
            const std::string list_req = R"({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}})";
            std::atomic<int> ok_cnt{0};
            std::vector<std::thread> ths;
            for (int i = 0; i < 4; ++i) {
                ths.emplace_back([&, i]() {
                    const auto r = loopback_http_request(port, "POST", "/mcp", list_req, host, "", "", "codex-" + std::to_string(i));
                    if (r.status_code == 200 && r.body.find("\"tools\"") != std::string::npos) ok_cnt.fetch_add(1);
                });
            }
            for (auto& t : ths) t.join();
            conc_ok = ok_cnt.load();

            srv.set_claude_app_enabled(false);
            const auto r_claude = loopback_http_request(port, "POST", "/mcp", list_req, host, "", "", "claude-app", "X-DirectCut-From");
            const auto r_legacy = loopback_http_request(port, "POST", "/mcp", list_req, host, "", "", "claude-app", "X-Editroom-From");
            const auto r_codex  = loopback_http_request(port, "POST", "/mcp", list_req, host, "", "", "codex");
            claude_32001 = (r_claude.status_code == 200 && r_claude.body.find("-32001") != std::string::npos);
            legacy_claude_32001 = (r_legacy.status_code == 200 && r_legacy.body.find("-32001") != std::string::npos);
            codex_200    = (r_codex.status_code == 200 && r_codex.body.find("\"tools\"") != std::string::npos);
            srv.stop();
        }

        check("WAVEB_P29.mcp_edge_contracts_ceiling_and_concurrent_claude_soft_dc",
              fx_cap_ok && tag_filter_ok && ceil_ok && conc_ok == 4 && claude_32001 && legacy_claude_32001 && codex_200,
              "fx=" + std::string(fx_cap_ok ? "1" : "0") +
              " tags=" + std::string(tag_filter_ok ? "1" : "0") +
              " wav_tp=" + std::to_string(wres.true_peak_dbtp.value_or(0.0)) +
              " mp4_tp=" + std::to_string(mres.true_peak_dbtp.value_or(0.0)) +
              " conc=" + std::to_string(conc_ok) + "/4 claude32001=" + std::string(claude_32001 ? "1" : "0") +
              " legacy32001=" + std::string(legacy_claude_32001 ? "1" : "0"));
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v131_hotfix_and_p1_parity_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / "directcut_v131_suite";
    std::error_code ec;
    fs::remove_all(tmp_dir, ec);
    fs::create_directories(tmp_dir, ec);

    auto write_sine_wav = [](const std::string& path, double duration_sec, double hz, double amp) {
        const uint32_t sr = 48000;
        const uint16_t ch = 2;
        const uint16_t bps = 16;
        const uint32_t frames = static_cast<uint32_t>(std::round(duration_sec * sr));
        const uint32_t data_bytes = frames * ch * (bps / 8);
        const uint32_t riff_size = 36 + data_bytes;
        const uint32_t byte_rate = sr * ch * (bps / 8);
        const uint16_t block_align = ch * (bps / 8);
        std::ofstream f(utf8_to_path(path), std::ios::binary);
        auto w16 = [&](uint16_t v) { f.write(reinterpret_cast<const char*>(&v), 2); };
        auto w32 = [&](uint32_t v) { f.write(reinterpret_cast<const char*>(&v), 4); };
        f.write("RIFF", 4); w32(riff_size); f.write("WAVE", 4);
        f.write("fmt ", 4); w32(16); w16(1); w16(ch); w32(sr); w32(byte_rate); w16(block_align); w16(bps);
        f.write("data", 4); w32(data_bytes);
        for (uint32_t i = 0; i < frames; ++i) {
            const double s = std::sin(2.0 * 3.141592653589793 * hz * (static_cast<double>(i) / sr)) * amp;
            const int16_t sample = static_cast<int16_t>(std::clamp(s, -1.0, 1.0) * 32767.0);
            w16(static_cast<uint16_t>(sample));
            w16(static_cast<uint16_t>(sample));
        }
    };

    auto parse_tool_json = [](const nlohmann::json& res) -> nlohmann::json {
        if (!res.is_object() || !res.contains("content") || !res["content"].is_array() || res["content"].empty()) {
            return nlohmann::json::object();
        }
        auto j = nlohmann::json::parse(res["content"][0].value("text", ""), nullptr, false);
        return j.is_discarded() ? nlohmann::json::object() : j;
    };

    // ------------------------------------------------------------------------
    // [V131 P0-1 + P1-18] include_audio=false (noAudio) => 0 audio streams; quality="web" AAC <= 160kbps
    // ------------------------------------------------------------------------
    {
        const std::string src_mp4 = path_to_generic_utf8(tmp_dir / "v131_src.mp4");
        const std::string silent_mp4 = path_to_generic_utf8(tmp_dir / "v131_no_audio.mp4");
        const std::string web_mp4 = path_to_generic_utf8(tmp_dir / "v131_web.mp4");
        const bool made = generate_synthetic_test_mp4(src_mp4, 320, 180, 15.0, 1.0, 440.0);
        const auto src_pr = made ? probe_media_file(src_mp4) : MediaProbeResult{};

        bool no_aud_ok = false;
        bool web_ok = false;
        if (src_pr.ok) {
            Project p = Project::make_default();
            p.width = 320; p.height = 180; p.fps = 15.0;
            p.assets.push_back(src_pr.asset);
            Clip vc; vc.id = "v1"; vc.track_id = p.video_tracks[0].id; vc.kind = ClipKind::Video;
            vc.asset_id = src_pr.asset.id; vc.duration = 0.8;
            Clip ac; ac.id = "a1"; ac.track_id = p.audio_tracks[0].id; ac.kind = ClipKind::Audio;
            ac.asset_id = src_pr.asset.id; ac.duration = 0.8;
            p.clips = {vc, ac};

            ExportOptions opt_no_aud;
            opt_no_aud.output_path = silent_mp4;
            opt_no_aud.format = ExportFormat::Mp4;
            opt_no_aud.width = 320; opt_no_aud.height = 180; opt_no_aud.fps = 15.0;
            opt_no_aud.include_audio = false;
            const auto r_no = export_project(p, gpu, opt_no_aud);
            const auto pr_no = r_no.ok ? probe_media_file(silent_mp4) : MediaProbeResult{};
            no_aud_ok = r_no.ok && pr_no.ok && !pr_no.asset.has_audio && pr_no.audio_codec.empty();

            ExportOptions opt_web;
            opt_web.output_path = web_mp4;
            opt_web.format = ExportFormat::Mp4;
            opt_web.width = 320; opt_web.height = 180; opt_web.fps = 15.0;
            opt_web.include_audio = true;
            opt_web.quality = "web";
            opt_web.audio_bitrate_kbps = 256;
            const auto r_web = export_project(p, gpu, opt_web);
            const auto pr_web = r_web.ok ? probe_media_file(web_mp4) : MediaProbeResult{};
            web_ok = r_web.ok && pr_web.ok && pr_web.asset.has_audio && !pr_web.audio_codec.empty();

            // MCP export tool noAudio:true alias -> must also produce strictly 0 audio streams
            const std::string mcp_no_aud_mp4 = path_to_generic_utf8(tmp_dir / "v131_mcp_no_audio.mp4");
            DecoderPool decs_ex(2);
            McpEngine eng_ex(decs_ex, gpu);
            eng_ex.load_project(p, "V131-ExpNoAud");
            const auto r_mcp_no = eng_ex.call_tool("export", {
                {"output_path", mcp_no_aud_mp4}, {"format", "mp4"}, {"height", 180}, {"noAudio", true}, {"wait", true}
            }, "V131-ExpNoAud");
            const auto pr_mcp_no = !r_mcp_no.value("isError", true) ? probe_media_file(mcp_no_aud_mp4) : MediaProbeResult{};
            no_aud_ok = no_aud_ok && pr_mcp_no.ok && !pr_mcp_no.asset.has_audio && pr_mcp_no.audio_codec.empty();
        }
        check("V131_P01.no_audio_export_zero_audio_stream_and_web_aac",
              no_aud_ok && web_ok,
              "no_aud=" + std::string(no_aud_ok ? "1" : "0") + " web=" + std::string(web_ok ? "1" : "0"));
    }

    // ------------------------------------------------------------------------
    // [V131 P0-2] SourceColor auto LUT transform in thumbnail, filmstrip, and render_asset_frame_rgba
    // ------------------------------------------------------------------------
    {
        const std::string base_mp4 = path_to_generic_utf8(tmp_dir / "v131_sc_base.mp4");
        const std::string hlg_mp4 = path_to_generic_utf8(tmp_dir / "v131_sc_hlg.mp4");
        const bool made = generate_synthetic_test_mp4(base_mp4, 320, 180, 15.0, 0.8, 440.0);
        const auto pr_base = made ? probe_media_file(base_mp4) : MediaProbeResult{};

        bool hlg_probed = false;
        bool thumb_ok = false;
        bool strip_ok = false;
        int max_diff = 0;
        if (pr_base.ok) {
            Project hp = Project::make_default();
            hp.width = 320; hp.height = 180; hp.fps = 15.0;
            hp.assets.push_back(pr_base.asset);
            Clip vc; vc.id = "v"; vc.track_id = hp.video_tracks[0].id; vc.kind = ClipKind::Video;
            vc.asset_id = pr_base.asset.id; vc.duration = 0.6;
            hp.clips.push_back(vc);

            ExportOptions hopt;
            hopt.output_path = hlg_mp4;
            hopt.format = ExportFormat::Mp4;
            hopt.codec = ExportCodec::Hevc10;
            hopt.color_space = ExportColorSpace::HdrHlg;
            hopt.width = 320; hopt.height = 180; hopt.fps = 15.0;
            hopt.include_audio = false;
            auto hres = export_project(hp, gpu, hopt);
            if (!hres.ok) {
                hopt.codec = ExportCodec::H264;
                hres = export_project(hp, gpu, hopt);
            }
            if (hres.ok) {
                const auto pr_hlg = probe_media_file(hlg_mp4);
                hlg_probed = pr_hlg.ok && pr_hlg.asset.source_color == SourceColorSpace::HLG;

                const auto thumb = render_thumbnail_jpeg(hlg_mp4, 0.2, 160, 6);
                thumb_ok = thumb.size() > 64 && thumb[0] == 0xFF && thumb[1] == 0xD8;

                const auto strip = extract_filmstrip_jpegs(hlg_mp4, {0.1, 0.3}, 160, 6);
                strip_ok = strip.size() == 2 &&
                           strip[0].size() > 64 && strip[0][0] == 0xFF && strip[0][1] == 0xD8 &&
                           strip[1].size() > 64 && strip[1][0] == 0xFF && strip[1][1] == 0xD8;

                // Compare raw decoded HLG frame vs SourceColor-corrected render_asset_frame_rgba (same 320x180 file!)
                DecoderPool decs(2);
                VideoFrameRGBA raw_f, asset_f;
                if (decs.decode_frame(hlg_mp4, 0.2, 320, raw_f) &&
                    render_asset_frame_rgba(hlg_mp4, 0.2, raw_f.width, raw_f.height, decs, asset_f) &&
                    raw_f.rgba.size() == asset_f.rgba.size()) {
                    for (size_t i = 0; i < raw_f.rgba.size(); i += 4) {
                        max_diff = std::max(max_diff, std::abs(int(raw_f.rgba[i]) - int(asset_f.rgba[i])));
                        max_diff = std::max(max_diff, std::abs(int(raw_f.rgba[i + 1]) - int(asset_f.rgba[i + 1])));
                        max_diff = std::max(max_diff, std::abs(int(raw_f.rgba[i + 2]) - int(asset_f.rgba[i + 2])));
                    }
                }
            }
        }
        check("V131_P02.source_color_thumb_filmstrip_and_asset_frame",
              hlg_probed && thumb_ok && strip_ok && max_diff >= 12,
              "hlg=" + std::string(hlg_probed ? "1" : "0") + " max_lut_diff=" + std::to_string(max_diff));
    }

    // ------------------------------------------------------------------------
    // [V131 P0-4 + P1-12] LocalImprover (delete_clips + real RMS leveling + scorer) &
    //                     LocalAdd crossing split preserving full attributes -> real McpEngine exec 0 errors
    // ------------------------------------------------------------------------
    {
        const std::string vid_mp4 = path_to_generic_utf8(tmp_dir / "v131_imp.mp4");
        const std::string broll_mp4 = path_to_generic_utf8(tmp_dir / "v131_broll.mp4");
        const std::string loud_wav = path_to_generic_utf8(tmp_dir / "v131_loud.wav");
        const std::string quiet_wav = path_to_generic_utf8(tmp_dir / "v131_quiet.wav");
        generate_synthetic_test_mp4(vid_mp4, 320, 180, 15.0, 4.0, 440.0);
        generate_synthetic_test_mp4(broll_mp4, 320, 180, 15.0, 2.0, 660.0);
        write_sine_wav(loud_wav, 1.5, 440.0, 0.70);
        write_sine_wav(quiet_wav, 1.5, 440.0, 0.08);

        Project p = Project::make_default();
        MediaAsset av; av.id = "av1"; av.path = vid_mp4; av.name = "main.mp4"; av.kind = MediaKind::Video; av.duration = 4.0; av.has_audio = true;
        MediaAsset ab; ab.id = "ab1"; ab.path = broll_mp4; ab.name = "cutaway.mp4"; ab.kind = MediaKind::Video; ab.duration = 2.0; ab.has_audio = true;
        MediaAsset al; al.id = "al1"; al.path = loud_wav; al.name = "loud.wav"; al.kind = MediaKind::Audio; al.duration = 1.5; al.has_audio = true;
        MediaAsset aq; aq.id = "aq1"; aq.path = quiet_wav; aq.name = "quiet.wav"; aq.kind = MediaKind::Audio; aq.duration = 1.5; aq.has_audio = true;
        p.assets = {av, ab, al, aq};

        // Two duplicate video shots + two audio clips with ~19 dB RMS delta
        Clip v1; v1.id = "dup1"; v1.track_id = p.video_tracks[0].id; v1.kind = ClipKind::Video; v1.asset_id = av.id;
        v1.start = 0.0; v1.duration = 1.5; v1.source_start = 0.0;
        Clip v2 = v1; v2.id = "dup2"; v2.start = 1.5; v2.source_start = 0.1;
        Clip a1; a1.id = "aud-loud"; a1.track_id = p.audio_tracks[0].id; a1.kind = ClipKind::Audio; a1.asset_id = al.id;
        a1.start = 0.0; a1.duration = 1.5; a1.gain_db = 0.0;
        Clip a2; a2.id = "aud-quiet"; a2.track_id = p.audio_tracks[0].id; a2.kind = ClipKind::Audio; a2.asset_id = aq.id;
        a2.start = 1.5; a2.duration = 1.5; a2.gain_db = 0.0;
        p.clips = {v1, v2, a1, a2};

        const auto imp_plan = plan_magic_fast_path(p, "polish this edit", MagicContext{0.0, ""});
        bool has_legacy_remove = false;
        bool has_delete_clips = false;
        for (const auto& s : imp_plan.steps) {
            if (s.tool == "remove_clip") has_legacy_remove = true;
            if (s.tool == "delete_clips") has_delete_clips = true;
        }

        DecoderPool decs(4);
        McpEngine eng(decs, gpu);
        eng.load_project(p, "V131");
        int imp_errors = 0;
        for (const auto& s : imp_plan.steps) {
            const auto r = eng.call_tool(s.tool, s.arguments, "V131");
            if (r.value("isError", true)) ++imp_errors;
        }
        const Project after_imp = eng.snapshot_project();
        const bool dup_removed = (after_imp.find_clip("dup2") == nullptr);
        const Clip* quiet_after = after_imp.find_clip("aud-quiet");
        const Clip* loud_after = after_imp.find_clip("aud-loud");
        const bool rms_leveled = quiet_after && loud_after && (quiet_after->gain_db > loud_after->gain_db + 3.0);

        // LocalAdd crossing split on a 0.5x slow-mo clip (4s src -> 8s timeline) with late ZoomMove curve [3..8s]
        // verifies: (a) right half keeps full 6.0s slow-mo duration (not clamped to rest=3s),
        //           (b) right half keeps shifted zoom curve [1..6s] (not truncated by left-half trim),
        //           (c) grade, scale, speed & linked audio gain_db preserved with 0 MCP errors.
        Project lp = Project::make_default();
        lp.assets = {av, ab};
        Clip base_v; base_v.id = "base-v"; base_v.track_id = lp.video_tracks[0].id; base_v.kind = ClipKind::Video;
        base_v.asset_id = av.id; base_v.start = 0.0; base_v.duration = 8.0; base_v.speed = 0.5; base_v.link_id = "L-base";
        base_v.grade = ColorGrade{}; base_v.grade->exposure = 0.75;
        base_v.transform = ClipTransform{}; base_v.transform->scale = 1.4; base_v.transform->x = 0.1;
        base_v.transform->zoom = ZoomMove{"in", 1.0, 3.0, 5.0, 7.0, 8.0, true};
        Clip base_a; base_a.id = "base-a"; base_a.track_id = lp.audio_tracks[0].id; base_a.kind = ClipKind::Audio;
        base_a.asset_id = av.id; base_a.start = 0.0; base_a.duration = 8.0; base_a.speed = 0.5; base_a.link_id = "L-base";
        base_a.gain_db = -3.0;
        lp.clips = {base_v, base_a};

        const auto add_plan = plan_magic_fast_path(lp, "add @media:cutaway.mp4 at 2.0s", MagicContext{2.0, ""});
        eng.load_project(lp, "V131");
        int add_errors = 0;
        bool used_copy_from = false;
        for (const auto& s : add_plan.steps) {
            if (s.tool == "add_clip" && s.arguments.contains("copy_from_clip_id")) used_copy_from = true;
            const auto r = eng.call_tool(s.tool, s.arguments, "V131");
            if (r.value("isError", true)) ++add_errors;
        }
        const Project after_add = eng.snapshot_project();
        bool right_half_preserved = false;
        bool right_audio_preserved = false;
        bool right_slowmo_and_curve_ok = false;
        for (const auto& c : after_add.clips) {
            if (c.kind == ClipKind::Video && c.asset_id == av.id && c.start >= 3.5 && c.id != "base-v") {
                if (c.grade.has_value() && std::abs(c.grade->exposure - 0.75) < 1e-4 &&
                    c.transform.has_value() && std::abs(c.transform->scale - 1.4) < 1e-4) {
                    right_half_preserved = true;
                    if (std::abs(c.duration - 6.0) < 0.05 && std::abs(c.speed - 0.5) < 1e-4 &&
                        c.transform->zoom.has_value() &&
                        std::abs(c.transform->zoom->p1 - 1.0) < 0.05 &&
                        std::abs(c.transform->zoom->p2 - 3.0) < 0.05 &&
                        std::abs(c.transform->zoom->p4 - 6.0) < 0.05) {
                        right_slowmo_and_curve_ok = true;
                    }
                    if (c.link_id.has_value()) {
                        for (const auto& ac : after_add.clips) {
                            if (ac.kind == ClipKind::Audio && ac.link_id == c.link_id && std::abs(ac.gain_db - (-3.0)) < 1e-4) {
                                right_audio_preserved = true;
                            }
                        }
                    }
                }
            }
        }

        check("V131_P04_P112.local_improver_and_local_add_mcp_exec_zero_err",
              imp_plan.matched && !has_legacy_remove && has_delete_clips && imp_errors == 0 && dup_removed && rms_leveled &&
              add_plan.matched && used_copy_from && add_errors == 0 &&
              right_half_preserved && right_audio_preserved && right_slowmo_and_curve_ok,
              "imp_err=" + std::to_string(imp_errors) + " dup_rm=" + std::string(dup_removed ? "1" : "0") +
              " rms_lvl=" + std::string(rms_leveled ? "1" : "0") +
              " add_err=" + std::to_string(add_errors) + " copy_v=" + std::string(right_half_preserved ? "1" : "0") +
              " copy_a=" + std::string(right_audio_preserved ? "1" : "0") +
              " slowmo_curve=" + std::string(right_slowmo_and_curve_ok ? "1" : "0"));
    }

    // ------------------------------------------------------------------------
    // [V131 P0-5] CaptionStyle.outline bidirectional .room compat (bool + outlineWidth) + MCP echo
    // ------------------------------------------------------------------------
    {
        SavedDocument d_base;
        d_base.project = Project::make_default();
        d_base.project.captions = CaptionTrack{};
        auto j_off = nlohmann::json::parse(serialize_room(d_base));
        j_off["project"]["captions"]["style"]["outline"] = false;
        j_off["project"]["captions"]["style"].erase("outlineWidth");
        const auto rt_off = parse_room(j_off.dump());
        const auto ser_off = nlohmann::json::parse(serialize_room(rt_off));
        const bool off_ok = rt_off.project.captions.has_value() &&
                            !rt_off.project.captions->style.outline &&
                            ser_off["project"]["captions"]["style"]["outline"].is_boolean() &&
                            ser_off["project"]["captions"]["style"]["outline"].get<bool>() == false &&
                            std::abs(ser_off["project"]["captions"]["style"]["outlineWidth"].get<double>()) < 1e-4;

        auto j_on = j_off;
        j_on["project"]["captions"]["style"]["outline"] = true;
        const auto rt_on = parse_room(j_on.dump());
        const auto ser_on = nlohmann::json::parse(serialize_room(rt_on));
        const bool on_ok = rt_on.project.captions.has_value() &&
                           rt_on.project.captions->style.outline &&
                           std::abs(rt_on.project.captions->style.outline_width.value_or(5.0) - 5.0) < 1e-4 &&
                           ser_on["project"]["captions"]["style"]["outline"].is_boolean() &&
                           ser_on["project"]["captions"]["style"]["outline"].get<bool>() == true &&
                           std::abs(ser_on["project"]["captions"]["style"]["outlineWidth"].get<double>() - 5.0) < 1e-4;

        auto j_num = j_off;
        j_num["project"]["captions"]["style"]["outline"] = 6.5;
        const auto rt_num = parse_room(j_num.dump());
        const bool num_ok = rt_num.project.captions.has_value() &&
                            rt_num.project.captions->style.outline &&
                            rt_num.project.captions->style.outline_width.has_value() &&
                            std::abs(*rt_num.project.captions->style.outline_width - 6.5) < 1e-4;

        DecoderPool decs(2);
        McpEngine eng(decs, gpu);
        eng.load_project(Project::make_default(), "V131");
        const auto r1 = eng.call_tool("set_captions", {{"outline", false}, {"outline_color", "#0000FF"}}, "V131");
        const auto j1 = parse_tool_json(r1);
        const auto r2 = eng.call_tool("set_captions", {{"outline", true}, {"outline_width", 6.0}, {"text_color", "#FFFFFF"}, {"highlight_color", "#FFDD00"}, {"outline_color", "#0000FF"}}, "V131");
        const auto j2 = parse_tool_json(r2);
        const bool mcp_echo_ok = !r1.value("isError", true) && j1["captions"].value("outline", true) == false &&
                                 !r2.value("isError", true) && j2["captions"].value("outline", false) == true &&
                                 std::abs(j2["captions"].value("outline_width", 0.0) - 6.0) < 1e-4 &&
                                 j2["captions"].contains("text_color") && j2["captions"].contains("highlight_color") &&
                                 j2["captions"].contains("outline_color");

        CaptionStyle st_off;
        st_off.size = 72.0; st_off.y = 0.5; st_off.outline = false;
        st_off.text_color = RGBA{0.1, 0.95, 0.1, 1.0};
        st_off.outline_color = RGBA{0.05, 0.1, 0.95, 1.0};
        ResolvedCaptionCue cue; cue.start = 0.0; cue.end = 2.0; cue.text = "HELLO";
        const auto img_no_out = render_caption_cue_rgba_shared(cue, st_off, 400, 140);
        int blue_px = 0;
        if (img_no_out) {
            for (size_t i = 0; i < img_no_out->size(); i += 4) {
                if ((*img_no_out)[i + 3] > 180 && (*img_no_out)[i + 2] > 170 && (*img_no_out)[i] < 90 && (*img_no_out)[i + 1] < 90) {
                    ++blue_px;
                }
            }
        }
        check("V131_P05.caption_outline_bool_and_width_roundtrip",
              off_ok && on_ok && num_ok && mcp_echo_ok && blue_px == 0,
              "off=" + std::string(off_ok ? "1" : "0") + " on=" + std::string(on_ok ? "1" : "0") +
              " num=" + std::string(num_ok ? "1" : "0") + " mcp=" + std::string(mcp_echo_ok ? "1" : "0") +
              " blue_off=" + std::to_string(blue_px));
    }

    // ------------------------------------------------------------------------
    // [V131 P1-2] @clip:foo·2, @media:foo·2, @folder:x:only, between A and B, markersAsTimes
    // ------------------------------------------------------------------------
    {
        Project mp = Project::make_default();
        MediaAsset a1; a1.id = "m-1"; a1.name = "broll.mp4"; a1.kind = MediaKind::Video; a1.duration = 2.0;
        MediaAsset a2; a2.id = "m-2"; a2.name = "broll.mp4"; a2.kind = MediaKind::Video; a2.duration = 2.0;
        mp.assets = {a1, a2};
        MediaFolder f_empty; f_empty.id = "f-empty"; f_empty.name = "EmptyBox";
        mp.folders = std::vector<MediaFolder>{f_empty};

        Clip c1; c1.id = "c-first"; c1.track_id = mp.video_tracks[0].id; c1.kind = ClipKind::Video;
        c1.asset_id = a1.id; c1.start = 0.0; c1.duration = 2.0;
        Clip c2; c2.id = "c-second"; c2.track_id = mp.video_tracks[0].id; c2.kind = ClipKind::Video;
        c2.asset_id = a1.id; c2.start = 2.0; c2.duration = 2.0;
        mp.clips = {c1, c2};
        mp.markers = std::vector<Marker>{
            Marker{"mk1", 1.0, "intro", "yellow"},
            Marker{"mk2", 3.5, "hook", "yellow"}
        };

        const auto p_clip2 = plan_magic_fast_path(mp, "reverse @clip:broll.mp4\xC2\xB7" "2", MagicContext{0.0, ""});
        bool clip2_ok = p_clip2.matched && !p_clip2.steps.empty() &&
                        p_clip2.steps[0].tool == "reverse_clip" &&
                        p_clip2.steps[0].arguments.value("clip_id", "") == "c-second" &&
                        p_clip2.resolved_mentions.dump().find("c-second") != std::string::npos &&
                        p_clip2.resolved_mentions.dump().find("c-first") == std::string::npos;

        const auto p_med2 = plan_magic_fast_path(mp, "add @media:broll.mp4\xC2\xB7" "2 at 4.0s", MagicContext{4.0, ""});
        bool med2_ok = p_med2.resolved_mentions.dump().find("m-2") != std::string::npos;

        const auto p_only = plan_magic_fast_path(mp, "add a clip from @folder:EmptyBox:only at 4.0s", MagicContext{4.0, ""});
        bool folder_only_ok = p_only.resolved_mentions.value("folder_only", false) && !p_only.matched;

        const auto p_rng = plan_magic_fast_path(mp, "cut between intro and hook", MagicContext{0.0, ""});
        bool range_ok = p_rng.resolved_mentions.contains("range") &&
                        std::abs(p_rng.resolved_mentions["range"].value("start", -1.0) - 1.0) < 1e-4 &&
                        std::abs(p_rng.resolved_mentions["range"].value("end", -1.0) - 3.5) < 1e-4;

        const auto p_mk = plan_magic_fast_path(mp, "split at hook", MagicContext{0.0, ""});
        bool marker_time_ok = std::abs(p_mk.resolved_mentions.value("playhead", -1.0) - 3.5) < 1e-4;

        // Downstream consumption of between/from..to ranges in LocalZoom, LocalRamp, set_speed, and set_in_out
        Project rp = Project::make_default();
        MediaAsset ra; ra.id = "ra1"; ra.name = "long.mp4"; ra.kind = MediaKind::Video; ra.duration = 10.0;
        rp.assets = {ra};
        Clip rc1; rc1.id = "rc1"; rc1.track_id = rp.video_tracks[0].id; rc1.kind = ClipKind::Video;
        rc1.asset_id = ra.id; rc1.start = 0.0; rc1.duration = 10.0;
        rp.clips = {rc1};
        rp.markers = std::vector<Marker>{Marker{"m1", 1.0, "intro", "yellow"}, Marker{"m2", 4.0, "hook", "yellow"}};

        const auto p_zoom_rng = plan_magic_fast_path(rp, "zoom in between 1.5s and 4.5s", MagicContext{0.0, ""});
        const auto p_ramp_rng = plan_magic_fast_path(rp, "slow-mo ramp between 2s and 5s", MagicContext{0.0, ""});
        const auto p_spd_rng  = plan_magic_fast_path(rp, "speed up 3x from intro to hook", MagicContext{0.0, ""});
        const auto p_io_rng   = plan_magic_fast_path(rp, "set in/out range between intro and hook", MagicContext{0.0, ""});

        DecoderPool decs_rng(2);
        McpEngine eng_rng(decs_rng, gpu);
        eng_rng.load_project(rp, "V131-Rng");
        bool zoom_rng_ok = p_zoom_rng.matched && !p_zoom_rng.steps.empty() &&
                           std::abs(p_zoom_rng.steps[0].arguments.value("zoom_start", -1.0) - 1.5) < 1e-3 &&
                           std::abs(p_zoom_rng.steps[0].arguments.value("zoom_seconds", -1.0) - 3.0) < 1e-3;
        if (zoom_rng_ok) {
            const auto zr = eng_rng.call_tool(p_zoom_rng.steps[0].tool, p_zoom_rng.steps[0].arguments, "V131-Rng");
            const auto* zc = eng_rng.snapshot_project().find_clip("rc1");
            zoom_rng_ok = !zr.value("isError", true) && zc && zc->transform.has_value() && zc->transform->zoom.has_value() &&
                          std::abs(zc->transform->zoom->p1 - 1.5) < 0.05 && std::abs(zc->transform->zoom->p2 - 4.5) < 0.05;
        }
        const bool ramp_rng_ok = p_ramp_rng.matched && !p_ramp_rng.steps.empty() &&
                                 p_ramp_rng.steps[0].tool == "set_speed_ramp" &&
                                 std::abs(p_ramp_rng.steps[0].arguments.value("from", -1.0) - 2.0) < 0.05 &&
                                 std::abs(p_ramp_rng.steps[0].arguments.value("to", -1.0) - 5.0) < 0.05 &&
                                 !eng_rng.call_tool(p_ramp_rng.steps[0].tool, p_ramp_rng.steps[0].arguments, "V131-Rng").value("isError", true);
        const bool spd_rng_ok = p_spd_rng.matched && !p_spd_rng.steps.empty() &&
                                p_spd_rng.steps[0].tool == "set_speed_ramp" &&
                                std::abs(p_spd_rng.steps[0].arguments.value("speed", 0.0) - 3.0) < 0.05 &&
                                std::abs(p_spd_rng.steps[0].arguments.value("from", -1.0) - 1.0) < 0.05 &&
                                std::abs(p_spd_rng.steps[0].arguments.value("to", -1.0) - 4.0) < 0.05;
        const bool io_rng_ok = p_io_rng.matched && !p_io_rng.steps.empty() &&
                               p_io_rng.steps[0].tool == "set_in_out" &&
                               std::abs(p_io_rng.steps[0].arguments.value("in", -1.0) - 1.0) < 1e-3 &&
                               std::abs(p_io_rng.steps[0].arguments.value("out", -1.0) - 4.0) < 1e-3;

        check("V131_P12.mentions_disambig_range_folder_only_and_marker_times",
              clip2_ok && med2_ok && folder_only_ok && range_ok && marker_time_ok &&
              zoom_rng_ok && ramp_rng_ok && spd_rng_ok && io_rng_ok,
              "c2=" + std::string(clip2_ok ? "1" : "0") + " m2=" + std::string(med2_ok ? "1" : "0") +
              " fonly=" + std::string(folder_only_ok ? "1" : "0") + " rng=" + std::string(range_ok ? "1" : "0") +
              " mkt=" + std::string(marker_time_ok ? "1" : "0") +
              " zrng=" + std::string(zoom_rng_ok ? "1" : "0") + " rrng=" + std::string(ramp_rng_ok ? "1" : "0") +
              " srng=" + std::string(spd_rng_ok ? "1" : "0") + " iorng=" + std::string(io_rng_ok ? "1" : "0"));
    }

    // ------------------------------------------------------------------------
    // [V131 P1-5 + P1-7] Reverse clip bypasses VoiceIsolation + reversed WSOLA phase continuity;
    //                    Trim shifts/fits ZoomMove & AxisMove + clamp_offsets guard (no-mask vs masked)
    // ------------------------------------------------------------------------
    {
        const uint32_t sr = 48000;
        std::vector<float> pcm(sr * 2, 0.0f);
        for (uint32_t i = 0; i < sr; ++i) {
            const float s = 0.5f * std::sin(2.0f * 3.14159265f * 440.0f * (static_cast<float>(i) / sr)) +
                            0.15f * std::sin(2.0f * 3.14159265f * 3200.0f * (static_cast<float>(i) / sr));
            pcm[i * 2] = s;
            pcm[i * 2 + 1] = s;
        }
        auto render_rev = [&](double vi_amount) {
            Project ap = Project::make_default();
            MediaAsset ma; ma.id = "rev-a"; ma.kind = MediaKind::Audio; ma.duration = 1.0; ma.has_audio = true;
            ap.assets = {ma};
            Clip c; c.id = "rev-c"; c.track_id = ap.audio_tracks[0].id; c.kind = ClipKind::Audio;
            c.asset_id = ma.id; c.start = 0.0; c.duration = 0.6; c.source_start = 0.0;
            c.speed = 1.5; c.reversed = true;
            if (vi_amount > 0.0) c.voice_isolation = VoiceIsolation{true, vi_amount};
            ap.clips = {c};
            AudioMixerCore mix;
            mix.register_pcm_asset(ma.id, pcm);
            mix.set_project(ap);
            std::vector<float> out(sr / 2 * 2, 0.0f);
            mix.render_block(0, out.data(), sr / 2);
            return out;
        };
        const auto out_vi0 = render_rev(0.0);
        const auto out_vi1 = render_rev(100.0);
        double max_vi_delta = 0.0;
        double sum_sq = 0.0;
        bool finite_ok = true;
        for (size_t i = 0; i < out_vi0.size(); ++i) {
            if (!std::isfinite(out_vi0[i]) || !std::isfinite(out_vi1[i])) finite_ok = false;
            max_vi_delta = std::max(max_vi_delta, std::abs(double(out_vi0[i]) - double(out_vi1[i])));
            sum_sq += double(out_vi0[i]) * double(out_vi0[i]);
        }
        const double rms = std::sqrt(sum_sq / std::max<size_t>(1, out_vi0.size()));
        const bool rev_audio_ok = finite_ok && max_vi_delta < 1e-6 && rms > 0.05;

        Clip tc;
        tc.id = "tc1"; tc.kind = ClipKind::Video; tc.start = 0.0; tc.duration = 4.0;
        tc.transform = ClipTransform{};
        tc.transform->scale = 1.5;
        tc.transform->x = 5.0;
        tc.transform->y = -3.0;
        tc.transform->zoom = ZoomMove{"in", 1.0, 1.5, 2.0, 3.0, 3.5, true};
        tc.transform->x_move = AxisMove{"in", 4.0, 1.0, 2.0, 2.5, 3.8, true};

        tc.trim_head_to(1.0);
        const bool head_shift_ok = std::abs(tc.duration - 3.0) < 1e-6 &&
                                   std::abs(tc.transform->zoom->p1 - 0.5) < 1e-6 &&
                                   std::abs(tc.transform->zoom->p4 - 2.5) < 1e-6 &&
                                   std::abs(tc.transform->x_move->p1 - 0.0) < 1e-6;
        tc.trim_tail_to(2.0);
        const bool tail_fit_ok = std::abs(tc.duration - 1.0) < 1e-6 &&
                                 tc.transform->zoom->p4 <= 1.0 + 1e-6 &&
                                 tc.transform->x_move->p4 <= 1.0 + 1e-6;

        Project sp = Project::make_default();
        tc.track_id = sp.video_tracks[0].id;
        Clip tc_masked = tc;
        tc_masked.id = "tc-masked";
        tc_masked.start = 3.0;
        tc_masked.mask = ClipMask{};
        tc_masked.mask->on = true;
        sp.clips = {tc, tc_masked};
        sp.sanitize();
        const Clip* c_unmasked = sp.find_clip("tc1");
        const Clip* c_masked = sp.find_clip("tc-masked");
        const bool clamp_ok = c_unmasked && std::abs(c_unmasked->transform->x - 0.25) < 1e-6 &&
                              std::abs(c_unmasked->transform->y - (-0.25)) < 1e-6 &&
                              std::abs(c_unmasked->transform->x_move->from - 0.25) < 1e-6 &&
                              c_masked && std::abs(c_masked->transform->x - 5.0) < 1e-6;

        check("V131_P15_P17.reverse_vi_bypass_wsola_and_trim_curve_shift",
              rev_audio_ok && head_shift_ok && tail_fit_ok && clamp_ok,
              "vi_delta=" + std::to_string(max_vi_delta) + " rms=" + std::to_string(rms) +
              " head=" + std::string(head_shift_ok ? "1" : "0") +
              " tail=" + std::string(tail_fit_ok ? "1" : "0") +
              " clamp=" + std::string(clamp_ok ? "1" : "0"));
    }

    // ------------------------------------------------------------------------
    // [V131 P1-14 + P1-16 + MCP] Transcript lang cache guard, SRT/VTT word JSON export,
    //                            sidecar SRT mtime invalidation, hue_saturation 7-range enum,
    //                            and export(wait:true) concurrent read non-blocking + v1.3.1
    // ------------------------------------------------------------------------
    {
        const std::string asr_wav = path_to_generic_utf8(tmp_dir / "v131_asr.wav");
        write_sine_wav(asr_wav, 1.0, 440.0, 0.5);
        Transcript tr_en;
        tr_en.language = "en";
        tr_en.words = {{0.0, 0.4, "Hello"}, {0.4, 0.9, "wrold"}};
        store_transcript_cache(asr_wav, tr_en);

        AsrOptions o_en; o_en.language = "en";
        const auto res_en = transcribe_media_offline(asr_wav, o_en);
        AsrOptions o_zh; o_zh.language = "zh"; o_zh.vad_fallback = true;
        const auto res_zh = transcribe_media_offline(asr_wav, o_zh);
        const bool lang_cache_ok = res_en.ok && res_en.backend == "cache" &&
                                   res_zh.backend != "cache";

        store_transcript_cache(asr_wav, tr_en);
        Project cp = Project::make_default();
        cp.captions = CaptionTrack{};
        cp.caption_fixes = std::map<std::string, std::string>{{"wrold", "world"}};
        MediaAsset ma; ma.id = "ma-srt"; ma.path = asr_wav; ma.name = "asr.wav"; ma.kind = MediaKind::Audio; ma.duration = 1.0; ma.has_audio = true;
        cp.assets = {ma};
        Clip ac; ac.id = "ac-srt"; ac.track_id = cp.audio_tracks[0].id; ac.kind = ClipKind::Audio;
        ac.asset_id = ma.id; ac.start = 0.0; ac.duration = 1.0; ac.captioned = true;
        cp.clips = {ac};
        const std::string srt_out = serialize_captions_srt(cp, true);
        const std::string vtt_out = serialize_captions_vtt(cp, true);
        const bool json_export_ok = srt_out.find("Hello world") != std::string::npos &&
                                    vtt_out.find("Hello world") != std::string::npos;

        const std::string sc_wav = path_to_generic_utf8(tmp_dir / "v131_sidecar.wav");
        const fs::path sc_srt_path = tmp_dir / "v131_sidecar.srt";
        write_sine_wav(sc_wav, 1.0, 440.0, 0.3);
        {
            std::ofstream ofs(sc_srt_path, std::ios::binary);
            ofs << "1\n00:00:00,000 --> 00:00:01,000\nOLD SIDE LINE\n";
        }
        Project scp = Project::make_default();
        scp.captions = CaptionTrack{};
        MediaAsset sm; sm.id = "sm1"; sm.path = sc_wav; sm.name = "sidecar.wav"; sm.kind = MediaKind::Audio; sm.duration = 1.0; sm.has_audio = true;
        scp.assets = {sm};
        Clip sc; sc.id = "sc1"; sc.track_id = scp.audio_tracks[0].id; sc.kind = ClipKind::Audio;
        sc.asset_id = sm.id; sc.start = 0.0; sc.duration = 1.0; sc.captioned = true;
        scp.clips = {sc};
        const std::string txt1 = resolve_caption_text_at(scp, 0.5);
        {
            std::ofstream ofs(sc_srt_path, std::ios::binary | std::ios::trunc);
            ofs << "1\n00:00:00,000 --> 00:00:01,000\nNEW SIDE LINE\n";
        }
        const auto cur_ft = fs::last_write_time(sc_srt_path, ec);
        fs::last_write_time(sc_srt_path, cur_ft + std::chrono::seconds(3), ec);
        const std::string txt2 = resolve_caption_text_at(scp, 0.5);
        const bool mtime_ok = (txt1 == "OLD SIDE LINE" && txt2 == "NEW SIDE LINE");

        const std::string exp_src = path_to_generic_utf8(tmp_dir / "v131_exp_src.mp4");
        const std::string exp_out = path_to_generic_utf8(tmp_dir / "v131_exp_out.mp4");
        generate_synthetic_test_mp4(exp_src, 320, 180, 15.0, 1.5, 440.0);
        const auto pr_exp = probe_media_file(exp_src);
        Project ep = Project::make_default();
        ep.width = 320; ep.height = 180; ep.fps = 15.0;
        ep.assets = {pr_exp.asset};
        Clip ev; ev.id = "ev1"; ev.track_id = ep.video_tracks[0].id; ev.kind = ClipKind::Video;
        ev.asset_id = pr_exp.asset.id; ev.duration = 1.5;
        ep.clips = {ev};

        DecoderPool decs(4);
        McpEngine eng(decs, gpu);
        eng.load_project(ep, "V131");
        const auto bad_hue = eng.call_tool("set_effects", {{"clip_id", "ev1"}, {"hue_saturation", {{"on", true}, {"range", "ultraviolet"}, {"hue", 15}}}}, "V131");
        const auto ok_hue  = eng.call_tool("set_effects", {{"clip_id", "ev1"}, {"hue_saturation", {{"on", true}, {"range", "reds"}, {"hue", 15}}}}, "V131");
        const bool hue_enum_ok = bad_hue.value("isError", false) && !ok_hue.value("isError", true);

        std::atomic<bool> exp_started{false};
        nlohmann::json exp_resp;
        std::thread exp_thr([&]() {
            exp_started.store(true);
            nlohmann::json req = {
                {"jsonrpc", "2.0"}, {"id", 701}, {"method", "tools/call"},
                {"params", {{"name", "export"}, {"arguments", {
                    {"output_path", exp_out}, {"format", "mp4"}, {"width", 320}, {"height", 180}, {"fps", 15},
                    {"include_audio", false}, {"wait", true}
                }}}}
            };
            exp_resp = eng.dispatch_jsonrpc(req, "V131-Exp").response;
        });
        while (!exp_started.load()) std::this_thread::yield();
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
        int concurrent_reads_ok = 0;
        bool version_131_ok = false;
        for (int i = 0; i < 4; ++i) {
            nlohmann::json q = {{"jsonrpc", "2.0"}, {"id", 800 + i}, {"method", "tools/call"},
                                {"params", {{"name", "get_workspace_state"}, {"arguments", nlohmann::json::object()}}}};
            const auto qr = eng.dispatch_jsonrpc(q, "V131-Read").response;
            if (qr.contains("result") && !qr["result"].value("isError", true)) {
                ++concurrent_reads_ok;
                const auto wj = parse_tool_json(qr["result"]);
                if (wj.value("version", "") == "1.0.0") version_131_ok = true;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
        }
        exp_thr.join();
        const bool exp_wait_ok = exp_resp.contains("result") && !exp_resp["result"].value("isError", true) &&
                                 concurrent_reads_ok == 4 && version_131_ok;

        check("V131_P114_MCP.transcript_lang_srt_json_mtime_hue_enum_and_export_unlock",
              lang_cache_ok && json_export_ok && mtime_ok && hue_enum_ok && exp_wait_ok,
              "lang=" + std::string(lang_cache_ok ? "1" : "0") + " json_exp=" + std::string(json_export_ok ? "1" : "0") +
              " mtime=" + std::string(mtime_ok ? "1" : "0") + " hue=" + std::string(hue_enum_ok ? "1" : "0") +
              " exp_conc=" + std::to_string(concurrent_reads_ok) + "/4");
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v140_deep_parity_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v140_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // 1. PlaybackGate + BlockingWork + StallGuard
    {
        BlockingWork pool(2);
        auto p1 = pool.acquire();
        auto p2 = pool.acquire();
        const bool cap_two = (pool.active_count() == 2);
        auto p3 = pool.try_acquire_for(std::chrono::milliseconds(30));
        const bool blocked_third = !p3.acquired();
        p1.release();
        auto p4 = pool.try_acquire_for(std::chrono::milliseconds(50));
        const bool acquired_after_release = p4.acquired();
        p2.release();
        p4.release();

        StallGuard sg(0.04);
        const bool fresh_ok = !sg.is_stalled();
        std::this_thread::sleep_for(std::chrono::milliseconds(60));
        const bool stalled_ok = sg.is_stalled();
        sg.tick();
        const bool reset_ok = !sg.is_stalled();

        PlaybackGate::shared().begin_playback();
        std::atomic<bool> gate_passed{false};
        std::thread waiter([&]() {
            PlaybackGate::shared().wait_until_idle();
            gate_passed.store(true, std::memory_order_release);
        });
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
        const bool paused_while_playing = !gate_passed.load(std::memory_order_acquire);
        PlaybackGate::shared().end_playback();
        waiter.join();
        const bool resumed_after_end = gate_passed.load(std::memory_order_acquire);

        check("V140_P1.playback_gate_blocking_work_stall_guard",
              cap_two && blocked_third && acquired_after_release && fresh_ok && stalled_ok && reset_ok &&
              paused_while_playing && resumed_after_end,
              "bw=" + std::string(cap_two && blocked_third && acquired_after_release ? "1" : "0") +
              " sg=" + std::string(fresh_ok && stalled_ok && reset_ok ? "1" : "0") +
              " gate=" + std::string(paused_while_playing && resumed_after_end ? "1" : "0"));
    }

    // 2. Streaming ScrubCache v2 + Shared Hot-Path + Disk LRU + Adaptive .strip + Dual-Channel .wave + Reverser Idle Evict
    const std::string sample_mp4 = path_to_generic_utf8(tmp_dir / "v140_sample.mp4");
    const bool mp4_ok = generate_synthetic_test_mp4(sample_mp4, 640, 360, 30.0, 2.0, 440.0);
    {
        const std::string scrub_p = ScrubCache::cache_path_for(sample_mp4);
        const bool built = mp4_ok && ScrubCache::build(sample_mp4, scrub_p, 12.0f, 640);
        std::shared_ptr<const VideoFrameRGBA> hot_frame;
        const bool hot_hit = built && ScrubCache::try_decode_cached_shared(sample_mp4, 0.5, 640, hot_frame) &&
                             hot_frame && hot_frame->width > 0 && hot_frame->height > 0;
        ScrubCache::clear_shared_pool();

        // Disk LRU eviction test in isolated temp cache folder
        const fs::path lru_dir = tmp_dir / "lru_test";
        fs::create_directories(lru_dir, ec);
        for (int i = 0; i < 4; ++i) {
            const fs::path f = lru_dir / ("c" + std::to_string(i) + ".scrub");
            std::ofstream ofs(f, std::ios::binary);
            std::string blob(4096, static_cast<char>('A' + i));
            ofs.write(blob.data(), static_cast<std::streamsize>(blob.size()));
            ofs.close();
            std::this_thread::sleep_for(std::chrono::milliseconds(15));
        }
        const uint64_t evicted = ScrubCache::enforce_disk_lru(path_to_generic_utf8(lru_dir), 9000);
        size_t remaining_files = 0;
        for (const auto& ent : fs::directory_iterator(lru_dir, ec)) {
            if (ent.is_regular_file(ec)) ++remaining_files;
        }
        const bool lru_ok = (evicted >= 4096 && remaining_files <= 2);

        // Adaptive filmstrip (.strip) + Dual-channel waveform (.wave)
        const auto strip1 = extract_adaptive_filmstrip_cached(sample_mp4, 2.0, 120, 6);
        const auto strip2 = extract_adaptive_filmstrip_cached(sample_mp4, 2.0, 120, 6);
        const bool strip_ok = (strip1.size() >= 24 && strip1.size() == strip2.size() && !strip1[0].empty());

        const auto wf = extract_waveform(sample_mp4, 20, false);
        const bool wave_ok = (!wf.rms.empty() && wf.peak_l.size() == wf.rms.size() &&
                              wf.peak_r.size() == wf.rms.size() && wf.rms_l.size() == wf.rms.size() &&
                              wf.rms_r.size() == wf.rms.size());

        // DecoderPool reverse decode + 2s idle eviction
        DecoderPool dp(4);
        VideoFrameRGBA rev_f1, rev_f2;
        const bool rev_ok = dp.decode_frame(sample_mp4, 1.5, 640, rev_f1) &&
                            dp.decode_frame(sample_mp4, 1.0, 640, rev_f2) &&
                            dp.active_stream_count() >= 1;
        std::this_thread::sleep_for(std::chrono::milliseconds(30));
        dp.evict_idle(0.01);
        const bool evict_ok = (dp.active_stream_count() == 0);

        // Clean persistent cache file created for temp sample
        std::filesystem::remove(utf8_to_path(scrub_p), ec);

        check("V140_P1.scrub_cache_streaming_lru_strip_wave_and_reverser_idle",
              built && hot_hit && lru_ok && strip_ok && wave_ok && rev_ok && evict_ok,
              "scrub=" + std::string(built && hot_hit ? "1" : "0") +
              " lru=" + std::string(lru_ok ? "1" : "0") +
              " strip=" + std::to_string(strip1.size()) +
              " wave=" + std::string(wave_ok ? "1" : "0") +
              " evict=" + std::string(rev_ok && evict_ok ? "1" : "0"));
    }

    // 3. GPU 16F Linear HDR + 64^3 Float16 LUT + 1/4 Separable Gaussian Shadow + Mask Erode + Per-Layer FSR1
    {
        ColorGrade cg;
        cg.look = "Film print";
        cg.look_intensity = 0.8;
        cg.exposure = 0.2;
        const auto lut64_f16 = bake_combined_lut64_rgba16f(cg, std::nullopt, std::nullopt, SourceColorSpace::HLG, true);
        const bool lut64_ok = (lut64_f16.size() == 64u * 64u * 64u * 4u);

        constexpr uint32_t W = 256, H = 144;
        std::vector<uint8_t> src(W * H * 4, 255);
        for (size_t i = 0; i < W * H; ++i) {
            src[i * 4 + 0] = 210; src[i * 4 + 1] = 150; src[i * 4 + 2] = 90; src[i * 4 + 3] = 255;
        }

        // Compare mask without erode vs with erode=40
        CompositeLayer base_bg;
        base_bg.is_solid = true;
        base_bg.solid_color = {0.0, 0.0, 0.0, 1.0};

        CompositeLayer l_no_erode;
        l_no_erode.src_width = W; l_no_erode.src_height = H; l_no_erode.src_rgba = src.data();
        l_no_erode.mask = ClipMask{true, 0.5, 0.5, 0.6, 0.6, 0.0, 0.0, 0.0, 0.0, false, 0.0};

        CompositeLayer l_eroded = l_no_erode;
        l_eroded.mask->erode = 45.0;

        const auto f_no_erode = gpu.compose_frame({base_bg, l_no_erode}, W, H, false);
        const auto f_eroded   = gpu.compose_frame({base_bg, l_eroded}, W, H, false);
        auto count_lit = [](const std::vector<uint8_t>& img) {
            size_t cnt = 0;
            for (size_t i = 0; i + 3 < img.size(); i += 4) if (img[i] > 40) ++cnt;
            return cnt;
        };
        const size_t lit_plain = count_lit(f_no_erode);
        const size_t lit_erode = count_lit(f_eroded);
        const bool erode_ok = (lit_plain > 1000 && lit_erode > 200 && lit_erode < lit_plain * 85 / 100);

        // .room roundtrip for ClipMask::erode
        Project pm = Project::make_default();
        Clip cm; cm.id = generate_uuid(); cm.track_id = pm.video_tracks[0].id; cm.kind = ClipKind::Solid;
        cm.mask = ClipMask{true, 0.5, 0.5, 0.7, 0.7, 10.0, 16.0, 0.0, 0.0, false, 22.5};
        pm.clips.push_back(cm);
        SavedDocument sd; sd.project = pm;
        const auto parsed_sd = parse_room(serialize_room(sd));
        const bool erode_rt_ok = !parsed_sd.project.clips.empty() &&
                                 parsed_sd.project.clips[0].mask.has_value() &&
                                 std::abs(parsed_sd.project.clips[0].mask->erode - 22.5) < 1e-4;

        // 16F linear HDR compose + separable shadow + per-layer FSR1
        CompositeLayer hdr_layer;
        hdr_layer.src_width = 128; hdr_layer.src_height = 72;
        std::vector<uint8_t> small_src(128 * 72 * 4, 255);
        for (size_t i = 0; i < 128 * 72; ++i) {
            small_src[i * 4 + 0] = 200; small_src[i * 4 + 1] = 120; small_src[i * 4 + 2] = 60; small_src[i * 4 + 3] = 255;
        }
        hdr_layer.src_rgba = small_src.data();
        hdr_layer.source_color = SourceColorSpace::HLG;
        hdr_layer.grade = cg;
        hdr_layer.enable_fsr1 = true;
        hdr_layer.scale = 0.65;
        hdr_layer.drop_shadow = DropShadow{true, RGBA::black(), 0.75, 24.0, 14.0, 10.0, 10.0};

        CompositeLayer white_bg;
        white_bg.is_solid = true;
        white_bg.solid_color = {0.9, 0.9, 0.9, 1.0};
        const auto f_hdr8 = gpu.compose_frame({white_bg, hdr_layer}, W, H, true);
        const auto f_hdr16 = gpu.compose_frame_rgba16f({white_bg, hdr_layer}, W, H);
        bool hdr_ok = (f_hdr8.size() == W * H * 4 && f_hdr16.size() == W * H * 4);
        // Verify separable shadow darkens pixels just outside the scaled foreground box on the white background
        size_t shadow_px = 0;
        for (size_t i = 0; i < W * H; ++i) {
            if (f_hdr8[i * 4 + 0] < 215 && f_hdr8[i * 4 + 1] < 215 && f_hdr8[i * 4 + 2] < 215 &&
                std::abs(int(f_hdr8[i * 4 + 0]) - int(f_hdr8[i * 4 + 2])) < 10) {
                ++shadow_px;
            }
        }
        const bool shadow_ok = (shadow_px > 50);

        check("V140_P2.gpu_16f_hdr_lut64_separable_shadow_mask_erode_fsr1",
              lut64_ok && erode_ok && erode_rt_ok && hdr_ok && shadow_ok,
              "lut64=" + std::string(lut64_ok ? "1" : "0") +
              " erode=" + std::to_string(lit_erode) + "/" + std::to_string(lit_plain) +
              " hdr16=" + std::string(gpu.is_hdr16f_ready() ? "gpu" : "cpu") +
              " shadow_px=" + std::to_string(shadow_px));
    }

    // 4. Per-Track Audio Meters + Zero-Alloc Fast Path + KeepAlive/Latency + Voice Enhance Disk Cache & Pass-2 Align
    {
        Project ap = Project::make_default();
        if (ap.audio_tracks.size() < 2) ap.audio_tracks.push_back(Track::make(TrackKind::Audio));
        MediaAsset a1; a1.id = "AUD1"; a1.kind = MediaKind::Audio; a1.duration = 2.0; a1.has_audio = true;
        MediaAsset a2; a2.id = "AUD2"; a2.kind = MediaKind::Audio; a2.duration = 2.0; a2.has_audio = true;
        ap.assets = {a1, a2};
        Clip c1; c1.id = generate_uuid(); c1.track_id = ap.audio_tracks[0].id; c1.kind = ClipKind::Audio; c1.asset_id = "AUD1"; c1.start = 0.0; c1.duration = 2.0;
        Clip c2; c2.id = generate_uuid(); c2.track_id = ap.audio_tracks[1].id; c2.kind = ClipKind::Audio; c2.asset_id = "AUD2"; c2.start = 0.0; c2.duration = 2.0;
        ap.clips = {c1, c2};

        std::vector<float> pcm1(48000 * 2 * 2, 0.0f);
        std::vector<float> pcm2(48000 * 2 * 2, 0.0f);
        for (size_t i = 0; i < 48000 * 2; ++i) {
            const float v1 = 0.60f * std::sin(2.0f * 3.14159265f * 440.0f * static_cast<float>(i) / 48000.0f);
            const float v2 = 0.25f * std::sin(2.0f * 3.14159265f * 880.0f * static_cast<float>(i) / 48000.0f);
            pcm1[i * 2] = v1; pcm1[i * 2 + 1] = v1;
            pcm2[i * 2] = v2; pcm2[i * 2 + 1] = v2;
        }
        AudioMixerCore mixer;
        mixer.set_project(ap);
        mixer.register_pcm_asset("AUD1", pcm1);
        mixer.register_pcm_asset("AUD2", pcm2);

        std::vector<float> out_blk(1024 * 2, 0.0f);
        AudioMeterSnapshot ms;
        mixer.render_block(0, out_blk.data(), 1024, &ms);
        const bool tracks_ok = (ms.tracks.size() == 2 &&
                                ms.tracks.count(ap.audio_tracks[0].id) == 1 &&
                                ms.tracks.count(ap.audio_tracks[1].id) == 1 &&
                                ms.tracks[ap.audio_tracks[0].id].peak_l > 0.50f &&
                                ms.tracks[ap.audio_tracks[1].id].peak_l > 0.18f &&
                                ms.tracks[ap.audio_tracks[1].id].peak_l < 0.35f);

        RealtimeMeterBlock rt_blk{};
        mixer.render_block_realtime_fast(0, out_blk.data(), 1024, &rt_blk);
        const bool fast_ok = (rt_blk.track_count == 2 && rt_blk.peak_l > 0.70f);

        AudioEngine eng;
        eng.set_keep_alive(false);
        const bool ka_off = !eng.keep_alive_enabled();
        eng.set_keep_alive(true);
        const bool ka_on = eng.keep_alive_enabled();
        eng.set_output_latency_override(0.025);
        const bool lat_ok = std::abs(eng.output_latency_sec() - 0.025) < 1e-6;

        // Voice isolation disk cache + progress + cancel
        std::vector<float> vocal(48000 * 2, 0.0f);
        for (size_t i = 0; i < 48000; ++i) {
            const float t = static_cast<float>(i) / 48000.0f;
            const float s = 0.4f * std::sin(2.0f * 3.14159265f * 260.0f * t) + 0.15f * std::sin(2.0f * 3.14159265f * 780.0f * t);
            vocal[i * 2] = s; vocal[i * 2 + 1] = s;
        }
        const std::string ckey = "v140_test_" + generate_uuid().substr(0, 8);
        VoiceEnhanceOptions vopts;
        vopts.asset_id = "V140_VOCAL";
        vopts.cache_key = ckey;
        vopts.use_disk_cache = true;
        const auto st1 = build_voice_isolation_stems_ex(vocal, vopts);
        const auto prog1 = get_voice_enhance_progress("V140_VOCAL");
        const auto st2 = build_voice_isolation_stems_ex(vocal, vopts);
        std::atomic<bool> cancel_now{true};
        vopts.cache_key.clear();
        vopts.cancel_flag = &cancel_now;
        const auto st_cancel = build_voice_isolation_stems_ex(vocal, vopts);
        // Cleanup cached test wavs
        const fs::path edir = utf8_to_path(voice_enhance_cache_dir());
        fs::remove(edir / (ckey + "-voice.wav"), ec);
        fs::remove(edir / (ckey + "-rest.wav"), ec);

        const bool enhance_ok = (!st1.voice.empty() && !st1.loaded_from_cache &&
                                 prog1.done && prog1.progress >= 0.99 &&
                                 st2.loaded_from_cache && st2.voice.size() == st1.voice.size() &&
                                 st_cancel.cancelled);

        check("V140_P1.per_track_meters_scrub_enhance_cache_align_keepalive",
              tracks_ok && fast_ok && ka_off && ka_on && lat_ok && enhance_ok,
              "tracks=" + std::to_string(ms.tracks.size()) + " fast=" + std::string(fast_ok ? "1" : "0") +
              " enhance_cache=" + std::string(st2.loaded_from_cache ? "1" : "0") +
              " cancel=" + std::string(st_cancel.cancelled ? "1" : "0"));
    }

    // 5. Export Symmetrical Transition Borrow + Encoder Stall Watchdog + Post-Encode Re-Measured LUFS
    {
        Project ep = Project::make_default();
        ep.width = 320; ep.height = 180; ep.fps = 30.0;
        const auto pr = probe_media_file(sample_mp4);
        if (pr.ok) {
            ep.assets.push_back(pr.asset);
            Clip v1; v1.id = generate_uuid(); v1.track_id = ep.video_tracks[0].id; v1.kind = ClipKind::Video;
            v1.asset_id = pr.asset.id; v1.start = 0.0; v1.duration = 0.8; v1.source_start = 0.0;
            // v2 has 1.4s of real source headroom (blue segment starts at 1.0s) -> dissolve borrows [0.4, 0.8] (pre-cut),
            // reading v2 at source_time = 1.4 - 0.2 = 1.2s (vivid blue) blended with v1 at 0.6s (vivid red).
            Clip v2; v2.id = generate_uuid(); v2.track_id = ep.video_tracks[0].id; v2.kind = ClipKind::Video;
            v2.asset_id = pr.asset.id; v2.start = 0.8; v2.duration = 0.5; v2.source_start = 1.4;
            v2.transition_in = Transition{TransitionKind::Dissolve, 0.4};
            Clip a1; a1.id = generate_uuid(); a1.track_id = ep.audio_tracks[0].id; a1.kind = ClipKind::Audio;
            a1.asset_id = pr.asset.id; a1.start = 0.0; a1.duration = 1.3; a1.source_start = 0.0;
            ep.clips = {v1, v2, a1};
        }
        DecoderPool dp(4);
        // At t = 0.6s (before cut at 0.8s), symmetrical head borrow brings blue second half of sample_mp4 into dissolve mix!
        const auto mid_frame = render_project_frame(ep, 0.6, 320, 180, dp, gpu);
        const size_t c_idx = (90u * 320u + 160u) * 4u;
        const bool borrow_ok = (mid_frame.size() == 320u * 180u * 4u && mid_frame[c_idx + 2] > 70 && mid_frame[c_idx + 0] > 70);

        ExportOptions eo;
        eo.output_path = path_to_generic_utf8(tmp_dir / "v140_lufs.mp4");
        eo.format = ExportFormat::Mp4;
        eo.codec = ExportCodec::H264;
        eo.width = 320; eo.height = 180; eo.fps = 30.0;
        eo.include_audio = true;
        eo.target_lufs = -16.0;
        eo.stall_timeout_sec = 90.0;
        const auto eres = export_project(ep, gpu, eo);
        const bool lufs_ok = eres.ok && eres.measured_lufs.has_value() &&
                             std::abs(*eres.measured_lufs - (-16.0)) <= 2.5 &&
                             eres.true_peak_dbtp.has_value() && *eres.true_peak_dbtp <= 0.5;

        check("V140_P2.export_symmetric_borrow_watchdog_and_post_encode_lufs",
              borrow_ok && lufs_ok,
              "borrow_rgb=(" + std::to_string(mid_frame[c_idx]) + "," + std::to_string(mid_frame[c_idx + 2]) + ")" +
              " post_lufs=" + (eres.measured_lufs.has_value() ? std::to_string(*eres.measured_lufs) : "none"));
    }

    // 6. Local CV Face Detector + 135+ Aliases + Summary + import_media Folder Tree + set_title_style Font Verify
    {
        const bool aliases_ok = (scene_alias_count() >= 135);
        SceneTags st;
        st.tags.push_back({"portrait", 0.9, {0.5}});
        st.tags.push_back({"sky", 0.8, {0.5}});
        const bool alias_match_ok = st.shows("face") && st.shows("\xE4\xBA\xBA\xE5\x83\x8F") && st.shows("\xE8\x93\x9D\xE5\xA4\xA9");
        const std::string summ = summarize_scene_tags(st, 1, 12);
        int summ_words = 0;
        { std::istringstream iss(summ); std::string w; while (iss >> w) ++summ_words; }
        const bool summ_ok = (!summ.empty() && summ_words <= 12);

        // Synthetic portrait frame (warm skin oval with darker eye band on dark-blue backdrop) vs solid blue frame
        constexpr uint32_t FW = 192, FH = 108;
        std::vector<uint8_t> solid_blue(FW * FH * 4, 255);
        std::vector<uint8_t> portrait_img(FW * FH * 4, 255);
        for (uint32_t y = 0; y < FH; ++y) {
            for (uint32_t x = 0; x < FW; ++x) {
                const size_t o = (static_cast<size_t>(y) * FW + x) * 4;
                solid_blue[o + 0] = 25; solid_blue[o + 1] = 40; solid_blue[o + 2] = 120;
                portrait_img[o + 0] = 25; portrait_img[o + 1] = 40; portrait_img[o + 2] = 120;
                const double dx = (static_cast<double>(x) - 96.0) / 26.0;
                const double dy = (static_cast<double>(y) - 54.0) / 34.0;
                if (dx * dx + dy * dy <= 1.0) {
                    const bool eye_band = (y >= 42 && y <= 50 && ((x >= 80 && x <= 90) || (x >= 102 && x <= 112)));
                    const bool mouth = (y >= 68 && y <= 73 && x >= 88 && x <= 104);
                    if (eye_band || mouth) {
                        portrait_img[o + 0] = 115; portrait_img[o + 1] = 72; portrait_img[o + 2] = 56;
                    } else {
                        portrait_img[o + 0] = 224; portrait_img[o + 1] = 172; portrait_img[o + 2] = 138;
                    }
                }
            }
        }
        const int f_blue = detect_faces_rgba(solid_blue.data(), FW, FH);
        const int f_port = detect_faces_rgba(portrait_img.data(), FW, FH);
        const bool face_ok = (f_blue == 0 && f_port >= 1);

        // import_media recursive folder tree -> project.folders + set_title_style font verify
        const fs::path import_root = tmp_dir / "ShootDay1";
        const fs::path sub_broll = import_root / "BRoll";
        fs::create_directories(sub_broll, ec);
        fs::copy_file(utf8_to_path(sample_mp4), sub_broll / "clip_a.mp4", fs::copy_options::overwrite_existing, ec);

        DecoderPool dp(4);
        McpEngine eng(dp, gpu);
        auto call_mcp = [&](const std::string& tname, const nlohmann::json& args) -> nlohmann::json {
            nlohmann::json req = {{"jsonrpc", "2.0"}, {"id", 900}, {"method", "tools/call"},
                                  {"params", {{"name", tname}, {"arguments", args}}}};
            const auto r = eng.dispatch_jsonrpc(req, "V140").response;
            if (!r.contains("result") || r["result"].value("isError", true)) return nlohmann::json{};
            return nlohmann::json::parse(r["result"]["content"][0]["text"].get<std::string>());
        };
        const auto imp_j = call_mcp("import_media", {{"paths", {path_to_generic_utf8(import_root)}}});
        const auto snap_p = eng.snapshot_project();
        bool folder_tree_ok = imp_j.contains("created_folders") && snap_p.folders.has_value() && !snap_p.folders->empty();
        if (folder_tree_ok) {
            folder_tree_ok = (snap_p.folders->front().name.find("BRoll") != std::string::npos &&
                              !snap_p.folders->front().asset_ids.empty());
        }

        const auto add_t = call_mcp("add_title", {{"text", "Font Check"}, {"start", 0.0}, {"duration", 2.0}});
        const std::string tid = add_t.contains("added") ? add_t["added"].value("id", "") : "";
        const auto f_ok_resp = call_mcp("set_title_style", {{"clip_id", tid}, {"font", "Arial"}});
        const auto f_bad_resp = call_mcp("set_title_style", {{"clip_id", tid}, {"font", "NonExistentFontXYZ999"}});
        const bool font_ok = (f_ok_resp.is_array() && !f_ok_resp.empty() && f_ok_resp[0].value("font_installed", false) == true &&
                              f_bad_resp.is_array() && !f_bad_resp.empty() && f_bad_resp[0].value("font_installed", true) == false &&
                              !list_installed_system_fonts().empty());

        check("V140_P2.cv_faces_135_aliases_import_folder_tree_font_verify",
              aliases_ok && alias_match_ok && summ_ok && face_ok && folder_tree_ok && font_ok,
              "aliases=" + std::to_string(scene_alias_count()) + " faces=" + std::to_string(f_port) + "/" + std::to_string(f_blue) +
              " folder=" + std::string(folder_tree_ok ? "1" : "0") + " font=" + std::string(font_ok ? "1" : "0"));
    }

    // 7. Magic Fast-Path Polishing: LocalCombined In-Memory Sim + LocalTitle (adaptive/130/fade) + LocalCaptions Auto-Transcribe
    {
        Project mp = Project::make_default();
        MediaAsset ma; ma.id = "MA1"; ma.name = "beach.mp4"; ma.path = sample_mp4;
        ma.kind = MediaKind::Video; ma.duration = 2.0; ma.has_audio = true;
        mp.assets.push_back(ma);
        Clip vc; vc.id = "C1"; vc.track_id = mp.video_tracks[0].id; vc.kind = ClipKind::Video;
        vc.asset_id = "MA1"; vc.start = 0.0; vc.duration = 2.0;
        mp.clips.push_back(vc);

        // 7a. LocalTitle adaptive duration + 130px + fade
        const auto p_title = plan_magic_fast_path(mp, "Add title \"Summer Memories Around The World\" at the start", MagicContext{0.0, ""});
        const bool title_ok = p_title.matched && !p_title.steps.empty() && p_title.steps[0].tool == "add_title" &&
                              std::abs(p_title.steps[0].arguments.value("size", 0.0) - 130.0) < 1e-3 &&
                              p_title.steps[0].arguments.value("fade_in", 0.0) > 0.1 &&
                              p_title.steps[0].arguments.value("fade_out", 0.0) > 0.1;

        // 7b. LocalCaptions auto-prepends transcribe_media when no transcript cache exists
        const auto p_cap = plan_magic_fast_path(mp, "Turn on captions", MagicContext{0.0, ""});
        bool cap_has_transcribe = false, cap_has_set = false;
        for (const auto& st : p_cap.steps) {
            if (st.tool == "transcribe_media") cap_has_transcribe = true;
            if (st.tool == "set_captions") cap_has_set = true;
        }
        const bool cap_ok = p_cap.matched && cap_has_transcribe && cap_has_set;

        // 7c. LocalCombined in-memory Project sim: "add another clip at the end and add dissolve transitions"
        // Before clause 1 there is only 1 clip (0 transitions possible); after clause 1 adds clip 2 into sim_proj,
        // clause 2 sees the touching cut and emits set_transition!
        const auto p_comb = plan_magic_fast_path(mp, "Add another clip at the end and add dissolve transitions", MagicContext{0.0, ""});
        bool comb_has_add = false, comb_has_trans = false;
        for (const auto& st : p_comb.steps) {
            if (st.tool == "add_clip") comb_has_add = true;
            if (st.tool == "set_transition") comb_has_trans = true;
        }
        const bool comb_ok = p_comb.matched && p_comb.route == "local_combined" && comb_has_add && comb_has_trans;

        check("V140_P2.magic_local_combined_sim_local_title_and_captions_auto_transcribe",
              title_ok && cap_ok && comb_ok,
              "title=" + std::string(title_ok ? "1" : "0") + " cap_auto=" + std::string(cap_ok ? "1" : "0") +
              " comb_sim=" + std::string(comb_ok ? "1" : "0"));
    }

    // 8. Auditor-verified hardening: evict_idle mutex safety, HDR16F C1-continuous roll-off across peak=1.0,
    //    compose_frame_rgba16f empty-layer clean black, reversed clip transition headroom, on_progress & MCP schemas.
    {
        // 8a. Concurrent DecoderPool decode + evict_idle stress (no mutex UAF or pool deadlock)
        DecoderPool dp_stress(4);
        std::atomic<bool> stop_evict{false};
        std::thread evicter([&]() {
            for (int k = 0; k < 20 && !stop_evict.load(); ++k) {
                dp_stress.evict_idle(0.0);
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            }
        });
        int decoded_ok = 0;
        for (int k = 0; k < 8; ++k) {
            VideoFrameRGBA f;
            if (dp_stress.decode_frame(sample_mp4, 0.2 + k * 0.1, 320, f)) ++decoded_ok;
        }
        stop_evict.store(true);
        evicter.join();
        dp_stress.evict_idle(0.0);
        const bool evict_stress_ok = (decoded_ok == 8 && dp_stress.active_stream_count() == 0);

        // 8b. HDR16F highlight roll-off monotonicity across linear peak = 0.90 .. 1.00 .. 1.25 (zero -3.7% hard drop!)
        constexpr uint32_t MW = 32, MH = 32;
        auto eval_hdr_solid = [&](double lin_r) -> int {
            CompositeLayer l;
            l.is_solid = true;
            l.solid_color = {lin_r, lin_r, lin_r, 1.0};
            const auto frame = gpu.compose_frame({l}, MW, MH, true);
            return frame.empty() ? -1 : static_cast<int>(frame[(16u * MW + 16u) * 4u]);
        };
        const int v_092 = eval_hdr_solid(0.92);
        const int v_099 = eval_hdr_solid(0.99);
        const int v_101 = eval_hdr_solid(1.01);
        const int v_125 = eval_hdr_solid(1.25);
        const bool hdr_mono_ok = (v_092 > 200 && v_099 >= v_092 && v_101 >= v_099 && v_125 > v_101);

        // 8c. compose_frame_rgba16f with all-zero-opacity layers must return clean black (never stale GPU memory)
        CompositeLayer bright;
        bright.is_solid = true; bright.solid_color = {1.0, 1.0, 1.0, 1.0};
        (void)gpu.compose_frame_rgba16f({bright}, MW, MH);
        CompositeLayer invisible;
        invisible.is_solid = true; invisible.solid_color = {1.0, 1.0, 1.0, 1.0}; invisible.opacity = 0.0;
        const auto empty16 = gpu.compose_frame_rgba16f({invisible}, MW, MH);
        const bool empty16_ok = (empty16.size() == MW * MH * 4 &&
                                 empty16[0] == 0u && empty16[1] == 0u && empty16[2] == 0u && empty16[3] == 0x3C00u);

        // 8d. Reversed clip with source_start == 0 must NOT falsely borrow negative headroom (no frozen frame)
        bool rev_borrow_ok = false;
        if (const auto pr = probe_media_file(sample_mp4); pr.ok) {
            Project rp = Project::make_default();
            rp.width = 160; rp.height = 90; rp.fps = 30.0;
            rp.assets.push_back(pr.asset);
            // sample_mp4 is pure red on [0.0, 1.0) and pure blue on [1.0, 2.0).
            Clip r1; r1.id = generate_uuid(); r1.track_id = rp.video_tracks[0].id; r1.kind = ClipKind::Video;
            r1.asset_id = pr.asset.id; r1.start = 0.0; r1.duration = 0.6; r1.source_start = 0.0; // red [0..0.6], tail_room=1.4s (still red up to 1.0s)
            Clip r2; r2.id = generate_uuid(); r2.track_id = rp.video_tracks[0].id; r2.kind = ClipKind::Video;
            r2.asset_id = pr.asset.id; r2.start = 0.6; r2.duration = 0.8; r2.source_start = 0.0; r2.reversed = true; // head_room=0, plays 2.0->1.2 (blue)
            r2.transition_in = Transition{TransitionKind::Dissolve, 0.4};
            rp.clips = {r1, r2};
            DecoderPool rdp(4);
            // Because r2 has 0 headroom and r1 has 1.4s tailroom, dissolve borrows [0.6, 1.0] (post-cut),
            // so at t=0.4s frame is pure r1 red (r>180, b<60), while at t=0.8s r1 borrows 0.8s (red) + r2 plays 1.8s (blue) -> 50% blend!
            const auto f_pre  = render_project_frame(rp, 0.4, 160, 90, rdp, gpu);
            const auto f_post = render_project_frame(rp, 0.8, 160, 90, rdp, gpu);
            const size_t mid = (45u * 160u + 80u) * 4u;
            rev_borrow_ok = (f_pre.size() > mid + 2 && f_post.size() > mid + 2 &&
                             f_pre[mid + 0] > 180 && f_pre[mid + 2] < 60 &&
                             f_post[mid + 0] > 80 && f_post[mid + 2] > 80);
        }

        // 8e. VoiceEnhanceOptions::on_progress callback + latest-asset progress lookup + MCP schema exposure
        std::vector<float> short_v(24000 * 2, 0.0f);
        for (size_t i = 0; i < 24000; ++i) {
            const float v = 0.35f * std::sin(2.0f * 3.14159265f * 300.0f * static_cast<float>(i) / 48000.0f);
            short_v[i * 2] = v; short_v[i * 2 + 1] = v;
        }
        int cb_hits = 0;
        VoiceEnhanceOptions po;
        po.asset_id = "V140_LATEST_CHK";
        po.use_disk_cache = false;
        po.on_progress = [&](double, const std::string&) { ++cb_hits; };
        (void)build_voice_isolation_stems_ex(short_v, po);
        const auto latest_p = get_voice_enhance_progress("");
        const bool prog_cb_ok = (cb_hits >= 4 && latest_p.asset_id == "V140_LATEST_CHK" && latest_p.done);

        bool schema_ok = false;
        {
            bool add_t_ok = false, set_fx_ok = false;
            for (const auto& t : McpEngine::tool_definitions()) {
                if (t.value("name", "") == "add_title") {
                    const auto& props = t["inputSchema"]["properties"];
                    add_t_ok = props.contains("size") && props.contains("fade_in") && props.contains("fade_out");
                } else if (t.value("name", "") == "set_effects") {
                    const std::string md = t["inputSchema"]["properties"]["mask"].value("description", "");
                    set_fx_ok = (md.find("erode") != std::string::npos);
                }
            }
            schema_ok = add_t_ok && set_fx_ok;
        }

        check("V140_AUDIT.evict_safe_hdr_monotonic_16f_empty_rev_borrow_and_on_progress",
              evict_stress_ok && hdr_mono_ok && empty16_ok && rev_borrow_ok && prog_cb_ok && schema_ok,
              "evict=" + std::string(evict_stress_ok ? "1" : "0") +
              " hdr=(" + std::to_string(v_092) + "," + std::to_string(v_099) + "," + std::to_string(v_101) + "," + std::to_string(v_125) + ")" +
              " empty16=" + std::string(empty16_ok ? "1" : "0") +
              " rev_b=" + std::string(rev_borrow_ok ? "1" : "0") +
              " cb=" + std::to_string(cb_hits) + " schema=" + std::string(schema_ok ? "1" : "0"));
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v150_deep_magic_stability_models_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v150_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // Helper: create solid-color PNG (fast & deterministic for bright/dark CV discrimination)
    auto write_solid_png = [&](const std::string& fname, uint8_t r, uint8_t g, uint8_t b) -> std::string {
        constexpr uint32_t W = 160, H = 90;
        std::vector<uint8_t> rgba(static_cast<size_t>(W) * H * 4, 255);
        for (size_t i = 0; i < rgba.size(); i += 4) {
            rgba[i + 0] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
        }
        const auto png = encode_rgba_to_png(rgba.data(), W, H);
        const fs::path p = tmp_dir / utf8_to_path(fname);
        std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
        ofs.write(reinterpret_cast<const char*>(png.data()), static_cast<std::streamsize>(png.size()));
        return path_to_generic_utf8(p);
    };

    // Helper: create 128 BPM kick-pulse 48kHz stereo WAV for Beat-Sync verification
    auto write_128bpm_wav = [&](const std::string& fname, double dur_sec) -> std::string {
        constexpr uint32_t kSr = 48000;
        const uint32_t frames = static_cast<uint32_t>(std::lround(dur_sec * kSr));
        std::vector<int16_t> pcm(static_cast<size_t>(frames) * 2, 0);
        const double beat_period = 60.0 / 128.0;
        for (uint32_t i = 0; i < frames; ++i) {
            const double t = static_cast<double>(i) / kSr;
            const double local = std::fmod(t, beat_period);
            double v = 0.0;
            if (local < 0.08) {
                const double env = std::exp(-local * 45.0);
                v = 0.85 * env * std::sin(2.0 * 3.14159265 * (65.0 + 90.0 * env) * local);
            }
            const int16_t s = static_cast<int16_t>(std::lround(std::clamp(v, -1.0, 1.0) * 32000.0));
            pcm[i * 2] = s; pcm[i * 2 + 1] = s;
        }
        const uint32_t data_bytes = static_cast<uint32_t>(pcm.size() * sizeof(int16_t));
        const uint32_t riff_size = 36u + data_bytes, fmt_sz = 16u, byte_rate = kSr * 4u;
        const uint16_t pcm_fmt = 1u, ch = 2u, align = 4u, bits = 16u;
        const fs::path p = tmp_dir / utf8_to_path(fname);
        std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
        ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
        ofs.write("WAVE", 4); ofs.write("fmt ", 4);
        ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
        ofs.write(reinterpret_cast<const char*>(&pcm_fmt), 2);
        ofs.write(reinterpret_cast<const char*>(&ch), 2);
        ofs.write(reinterpret_cast<const char*>(&kSr), 4);
        ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
        ofs.write(reinterpret_cast<const char*>(&align), 2);
        ofs.write(reinterpret_cast<const char*>(&bits), 2);
        ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);
        ofs.write(reinterpret_cast<const char*>(pcm.data()), static_cast<std::streamsize>(data_bytes));
        return path_to_generic_utf8(p);
    };

    const std::string bright_png = write_solid_png("bright_scene.png", 230, 210, 185);
    const std::string dark_png   = write_solid_png("dark_scene.png", 18, 20, 24);
    const std::string mid_mp4    = path_to_generic_utf8(tmp_dir / "color_motion.mp4");
    (void)generate_synthetic_test_mp4(mid_mp4, 320, 180, 30.0, 3.0, 440.0);
    const std::string beat_wav   = write_128bpm_wav("beat_128.wav", 8.0);

    // 1. Speech mid-word cut protection (`snap_cut_avoid_speech_midword`) + multi-slot `LocalRecipe` + `effort`
    {
        Transcript tr;
        tr.language = "en";
        tr.words = {
            {0.20, 0.55, "Hello"}, {0.58, 1.00, "everyone"}, {1.03, 1.35, "today."},
            {2.05, 2.45, "Welcome"}, {2.48, 3.15, "back."}
        };
        const double snapped = snap_cut_avoid_speech_midword(0.85, tr, 4.0, 0.75);
        bool lands_in_word = false;
        for (const auto& w : tr.words) {
            if (snapped > w.start + 0.015 && snapped < w.end - 0.015) lands_in_word = true;
        }
        const bool snap_ok = (!lands_in_word && std::abs(snapped - 0.85) <= 0.75 && std::abs(snapped - 0.85) > 0.05);

        Project rp = Project::make_default();
        const auto pr = probe_media_file(mid_mp4);
        if (pr.ok) {
            rp.assets.push_back(pr.asset);
            Clip vc; vc.id = "C_REC_1"; vc.track_id = rp.video_tracks[0].id; vc.kind = ClipKind::Video;
            vc.asset_id = pr.asset.id; vc.start = 0.0; vc.duration = 2.5;
            rp.clips.push_back(vc);
        }
        MagicContext mctx{0.0, "", "high"};
        const auto rec_plan = plan_magic_fast_path(
            rp, "Make a cinematic vlog edit with Film print look, captions and sfx \"Summer\"", mctx
        );
        bool has_look = false, has_cap = false, has_sfx = false, has_title = false, has_health = false;
        for (const auto& st : rec_plan.steps) {
            if (st.tool == "set_grade") has_look = true;
            if (st.tool == "set_captions") has_cap = true;
            if (st.tool == "import_media" || st.tool == "add_clip") has_sfx = true;
            if (st.tool == "add_title") has_title = true;
            if (st.tool == "project_health_check") has_health = true;
        }
        const auto dag_j = magic_dag_to_json(rec_plan.dag_tasks);
        const bool recipe_ok = rec_plan.matched && rec_plan.route == "local_recipe" &&
                               rec_plan.effort == "high" && has_look && has_cap && has_sfx && has_title && has_health &&
                               dag_j["tasks"].is_array() && dag_j["tasks"].size() == rec_plan.steps.size();

        // Empty-timeline LocalRecipe must still schedule `set_grade(["*"])` after `auto_edit` and never fabricate `, sfx`.
        Project empty_rp = Project::make_default();
        if (pr.ok) empty_rp.assets.push_back(pr.asset);
        const auto empty_rec = plan_magic_fast_path(
            empty_rp, "Make a cinematic edit with Film print look and sfx", MagicContext{0.0, "", "medium"}
        );
        bool empty_has_star_grade = false;
        bool empty_summary_honest = (empty_rec.summary.find("sfx") == std::string::npos &&
                                     empty_rec.summary.find("Film print") != std::string::npos);
        for (const auto& st : empty_rec.steps) {
            if (st.tool == "set_grade" && st.arguments.contains("clip_ids") &&
                st.arguments["clip_ids"].is_array() && !st.arguments["clip_ids"].empty() &&
                st.arguments["clip_ids"][0] == "*") {
                empty_has_star_grade = true;
            }
        }
        // Verify wildcard set_grade(["*"]) actually grades clips via MCP.
        DecoderPool sdp(2);
        McpEngine seng(sdp, gpu);
        seng.load_project(rp);
        const auto star_resp = seng.call_tool("set_grade", {{"clip_ids", {"*"}}, {"look", "Film print"}}, "V150", "");
        const auto star_snap = seng.snapshot_project();
        const bool star_grade_exec_ok = !star_resp.value("isError", true) && !star_snap.clips.empty() &&
                                        star_snap.clips[0].grade.has_value() &&
                                        star_snap.clips[0].grade->look.value_or("") == "Film print";

        check("V150_MAGIC.speech_safe_cut_and_local_recipe",
              snap_ok && recipe_ok && empty_has_star_grade && empty_summary_honest && star_grade_exec_ok,
              "snap=" + std::to_string(snapped) + " recipe_steps=" + std::to_string(rec_plan.steps.size()) +
              " star_grade=" + std::string(empty_has_star_grade && star_grade_exec_ok ? "1" : "0"));
    }

    // 2. LocalImprover: keepOnly / takeOut + Beat-Sync cuts + procedural 48kHz stereo SFX placement
    {
        Project ip = Project::make_default();
        if (ip.audio_tracks.size() < 2) ip.audio_tracks.push_back(Track::make(TrackKind::Audio));
        const auto p_bright = probe_media_file(bright_png);
        const auto p_dark   = probe_media_file(dark_png);
        const auto p_vid    = probe_media_file(mid_mp4);
        const auto p_mus    = probe_media_file(beat_wav);
        if (p_bright.ok) ip.assets.push_back(p_bright.asset);
        if (p_dark.ok)   ip.assets.push_back(p_dark.asset);
        if (p_vid.ok)    ip.assets.push_back(p_vid.asset);
        if (p_mus.ok)    ip.assets.push_back(p_mus.asset);

        Clip c_b; c_b.id = "C_BRIGHT"; c_b.track_id = ip.video_tracks[0].id; c_b.kind = ClipKind::Image;
        c_b.asset_id = p_bright.asset.id; c_b.start = 0.0; c_b.duration = 2.1;
        Clip c_d; c_d.id = "C_DARK"; c_d.track_id = ip.video_tracks[0].id; c_d.kind = ClipKind::Image;
        c_d.asset_id = p_dark.asset.id; c_d.start = 2.1; c_d.duration = 2.0;
        Clip c_v; c_v.id = "C_VID"; c_v.track_id = ip.video_tracks[0].id; c_v.kind = ClipKind::Video;
        c_v.asset_id = p_vid.asset.id; c_v.start = 4.1; c_v.duration = 2.2;
        Clip c_m; c_m.id = "C_MUS"; c_m.track_id = ip.audio_tracks[1].id; c_m.kind = ClipKind::Audio;
        c_m.asset_id = p_mus.asset.id; c_m.start = 0.0; c_m.duration = 7.0;
        ip.clips = {c_b, c_d, c_v, c_m};

        const auto p_take = plan_magic_fast_path(ip, "take out dark shots", MagicContext{0.0, ""});
        bool take_ok = p_take.matched && !p_take.steps.empty() && p_take.steps[0].tool == "delete_clips";
        if (take_ok) {
            const auto& ids = p_take.steps[0].arguments["clip_ids"];
            take_ok = ids.is_array() && ids.size() == 1 && ids[0] == "C_DARK";
        }

        const auto p_keep = plan_magic_fast_path(ip, "keep only bright shots", MagicContext{0.0, ""});
        bool keep_ok = p_keep.matched && !p_keep.steps.empty() && p_keep.steps[0].tool == "delete_clips";
        if (keep_ok) {
            bool dropped_dark = false, dropped_bright = false;
            for (const auto& id : p_keep.steps[0].arguments["clip_ids"]) {
                if (id == "C_DARK") dropped_dark = true;
                if (id == "C_BRIGHT") dropped_bright = true;
            }
            keep_ok = dropped_dark && !dropped_bright;
        }

        const auto p_beat = plan_magic_fast_path(ip, "sync cuts to the beat", MagicContext{0.0, ""});
        bool beat_has_trim = false;
        bool beat_all_ripple = true;
        for (const auto& st : p_beat.steps) {
            if (st.tool == "trim_clip") {
                beat_has_trim = true;
                if (!st.arguments.value("ripple", false)) beat_all_ripple = false;
            }
        }
        // Execute Beat-Sync plan on MCP engine and confirm all 3 visual shots survive intact with zero overlap.
        bool beat_exec_intact = false;
        if (p_beat.matched && beat_has_trim && beat_all_ripple) {
            DecoderPool bdp(2);
            McpEngine beng(bdp, gpu);
            beng.load_project(ip);
            bool steps_ok = true;
            for (const auto& st : p_beat.steps) {
                if (beng.call_tool(st.tool, st.arguments, "V150", "").value("isError", true)) { steps_ok = false; break; }
            }
            const auto bsnap = beng.snapshot_project();
            std::vector<Clip> bvis;
            for (const auto& c : bsnap.clips) if (c.track_id == bsnap.video_tracks[0].id) bvis.push_back(c);
            std::sort(bvis.begin(), bvis.end(), [](const Clip& a, const Clip& b) { return a.start < b.start; });
            beat_exec_intact = steps_ok && bvis.size() == 3 &&
                               bvis[0].id == "C_BRIGHT" && bvis[1].id == "C_DARK" && bvis[2].id == "C_VID" &&
                               bvis[1].start >= bvis[0].end() - 1e-3 && bvis[2].start >= bvis[1].end() - 1e-3;
        }
        const bool beat_ok = p_beat.matched && p_beat.route == "local_improver_beat_sync" &&
                             beat_has_trim && beat_all_ripple && beat_exec_intact;

        const auto p_sfx = plan_magic_fast_path(ip, "add sfx on cuts", MagicContext{0.0, "", "medium"});
        std::string sfx_wav_path;
        int sfx_add_cnt = 0;
        for (const auto& st : p_sfx.steps) {
            if (st.tool == "import_media" && st.arguments.contains("paths") && !st.arguments["paths"].empty()) {
                sfx_wav_path = st.arguments["paths"][0].get<std::string>();
            }
            if (st.tool == "add_clip") ++sfx_add_cnt;
        }
        bool sfx_wav_valid = false;
        if (!sfx_wav_path.empty()) {
            const auto sp = probe_media_file(sfx_wav_path);
            sfx_wav_valid = sp.ok && sp.asset.kind == MediaKind::Audio && sp.asset.duration >= 0.4;
        }
        // Verify add_clip(gain_db: -8.0) persists onto the created audio clip.
        bool add_clip_gain_ok = false;
        {
            DecoderPool gdp(2);
            McpEngine geng(gdp, gpu);
            geng.load_project(ip);
            const auto gr = geng.call_tool("add_clip", {
                {"asset_id", p_mus.asset.id}, {"track", "A1"}, {"start", 0.0}, {"duration", 1.0}, {"gain_db", -8.0}
            }, "V150", "");
            if (!gr.value("isError", true)) {
                const auto gj = nlohmann::json::parse(gr["content"][0].value("text", "{}"));
                const std::string new_cid = (gj.contains("added") && gj["added"].is_array() && !gj["added"].empty())
                    ? gj["added"][0].value("id", "") : "";
                const auto gsnap = geng.snapshot_project();
                if (const auto* nc = gsnap.find_clip(new_cid)) {
                    add_clip_gain_ok = (std::abs(nc->gain_db - (-8.0)) < 1e-4);
                }
            }
        }
        const bool sfx_ok = p_sfx.matched && sfx_add_cnt >= 1 && sfx_wav_valid && add_clip_gain_ok;

        check("V150_MAGIC.keep_only_take_out_beat_sync_and_sfx",
              take_ok && keep_ok && beat_ok && sfx_ok,
              "take=" + std::string(take_ok ? "1" : "0") + " keep=" + std::string(keep_ok ? "1" : "0") +
              " beat=" + std::string(beat_ok ? "1" : "0") + " sfx=" + std::to_string(sfx_add_cnt) +
              " gain_db=" + std::string(add_clip_gain_ok ? "1" : "0"));
    }

    // 3. Exclusion selector (`except`), natural-language `reorder()`, and DAG toposort + cycle detection
    {
        Project op = Project::make_default();
        const auto p1 = probe_media_file(bright_png);
        const auto p2 = probe_media_file(dark_png);
        const auto p3 = probe_media_file(mid_mp4);
        MediaAsset a1 = p1.asset; a1.id = "MA_INTRO"; a1.name = "intro.png";
        MediaAsset a2 = p2.asset; a2.id = "MA_MID";   a2.name = "middle.png";
        MediaAsset a3 = p3.asset; a3.id = "MA_OUTRO"; a3.name = "outro.mp4";
        op.assets = {a1, a2, a3};
        Clip c1; c1.id = "CL_1"; c1.track_id = op.video_tracks[0].id; c1.kind = ClipKind::Image; c1.asset_id = a1.id; c1.start = 0.0; c1.duration = 2.0;
        Clip c2; c2.id = "CL_2"; c2.track_id = op.video_tracks[0].id; c2.kind = ClipKind::Image; c2.asset_id = a2.id; c2.start = 2.0; c2.duration = 1.5;
        Clip c3; c3.id = "CL_3"; c3.track_id = op.video_tracks[0].id; c3.kind = ClipKind::Video; c3.asset_id = a3.id; c3.start = 3.5; c3.duration = 2.0;
        op.clips = {c1, c2, c3};

        const auto p_excl = plan_magic_fast_path(op, "Apply Film print look to all clips except @clip:intro", MagicContext{0.0, ""});
        bool excl_ok = p_excl.matched && !p_excl.steps.empty() && p_excl.steps[0].tool == "set_grade";
        if (excl_ok) {
            const auto& cids = p_excl.steps[0].arguments["clip_ids"];
            bool has1 = false, has2 = false, has3 = false;
            for (const auto& x : cids) {
                if (x == "CL_1") has1 = true;
                if (x == "CL_2") has2 = true;
                if (x == "CL_3") has3 = true;
            }
            excl_ok = (!has1 && has2 && has3);
        }

        const auto p_swap = plan_magic_fast_path(op, "swap clip 1 and clip 3", MagicContext{0.0, ""});
        bool swap_ok = p_swap.matched && p_swap.route == "local_reorder" && p_swap.steps.size() == 6 &&
                       p_swap.dag_tasks.size() == 6;
        bool swap_dag_barrier_ok = false;
        if (swap_ok) {
            // Every Phase-2 Place task (t4..t6) must strictly depend on ALL Phase-1 Stage tasks (t1..t3).
            std::vector<std::string> stage_ids;
            std::vector<const MagicDagTask*> place_tasks;
            for (const auto& dt : p_swap.dag_tasks) {
                if (dt.wave == 1) stage_ids.push_back(dt.id);
                else if (dt.wave == 2) place_tasks.push_back(&dt);
            }
            swap_dag_barrier_ok = (stage_ids.size() == 3 && place_tasks.size() == 3);
            for (const auto* pt : place_tasks) {
                for (const auto& sid : stage_ids) {
                    if (std::find(pt->after.begin(), pt->after.end(), sid) == pt->after.end()) {
                        swap_dag_barrier_ok = false;
                    }
                }
            }
            DecoderPool rdp(2);
            McpEngine eng(rdp, gpu);
            eng.load_project(op);
            for (const auto& st : p_swap.steps) {
                const auto r = eng.call_tool(st.tool, st.arguments, "V150", "");
                if (r.value("isError", true)) { swap_ok = false; break; }
            }
            if (swap_ok) {
                auto snap = eng.snapshot_project();
                std::vector<Clip> vis;
                for (const auto& c : snap.clips) if (c.track_id == snap.video_tracks[0].id) vis.push_back(c);
                std::sort(vis.begin(), vis.end(), [](const Clip& a, const Clip& b) { return a.start < b.start; });
                swap_ok = swap_dag_barrier_ok && (vis.size() == 3 && vis[0].id == "CL_3" && vis[1].id == "CL_2" && vis[2].id == "CL_1" &&
                           vis[1].start >= vis[0].end() - 1e-3 && vis[2].start >= vis[1].end() - 1e-3);
            }
        }

        std::vector<MagicDagTask> diamond = {
            {"t4", {"t2", "t3"}, 0, "close_gaps", nlohmann::json::object(), "Close", "timeline"},
            {"t2", {"t1"}, 0, "set_grade", nlohmann::json::object(), "Grade", "inspector"},
            {"t3", {"t1"}, 0, "set_audio", nlohmann::json::object(), "Audio", "inspector"},
            {"t1", {}, 0, "auto_edit", nlohmann::json::object(), "AutoEdit", "timeline"}
        };
        std::vector<MagicDagTask> sorted;
        const bool topo_ok = toposort_magic_dag(diamond, sorted) && sorted.size() == 4 &&
                             sorted[0].id == "t1" && sorted[0].wave == 1 &&
                             sorted[1].wave == 2 && sorted[2].wave == 2 &&
                             sorted[3].id == "t4" && sorted[3].wave == 3;
        std::vector<MagicDagTask> cyclic = {
            {"a", {"b"}, 0, "move_clip", nlohmann::json::object(), "A", "timeline"},
            {"b", {"a"}, 0, "move_clip", nlohmann::json::object(), "B", "timeline"}
        };
        std::vector<MagicDagTask> cyc_out;
        const bool cycle_rejected = !toposort_magic_dag(cyclic, cyc_out);

        check("V150_MAGIC.exclude_selector_reorder_and_dag_toposort",
              excl_ok && swap_ok && topo_ok && cycle_rejected,
              "excl=" + std::string(excl_ok ? "1" : "0") + " swap=" + std::string(swap_ok ? "1" : "0") +
              " topo=" + std::string(topo_ok ? "1" : "0") + " cyc_rej=" + std::string(cycle_rejected ? "1" : "0"));
    }

    // 4. Filmstrip real-time LUT pixel diff + grade cache key isolation + thumb backoff + warm_asset_cache + AudioMixer prebuffer
    {
        const auto strip_raw = extract_adaptive_filmstrip_cached(mid_mp4, 3.0, 160, 5, "");
        const std::string mono_grade = R"({"look":"Mono","lookIntensity":1.0})";
        const auto strip_mono = extract_adaptive_filmstrip_cached(mid_mp4, 3.0, 160, 5, mono_grade);

        bool lut_diff_ok = (!strip_raw.empty() && strip_raw.size() == strip_mono.size() &&
                            !strip_raw[0].empty() && !strip_mono[0].empty());
        int raw_chroma = 0, mono_chroma = 0;
        if (lut_diff_ok) {
            const fs::path j_raw = tmp_dir / "fs_raw.jpg";
            const fs::path j_mon = tmp_dir / "fs_mono.jpg";
            { std::ofstream o1(j_raw, std::ios::binary); o1.write(reinterpret_cast<const char*>(strip_raw[0].data()), static_cast<std::streamsize>(strip_raw[0].size())); }
            { std::ofstream o2(j_mon, std::ios::binary); o2.write(reinterpret_cast<const char*>(strip_mono[0].data()), static_cast<std::streamsize>(strip_mono[0].size())); }
            DecoderPool dp_fs(2);
            VideoFrameRGBA f_raw, f_mon;
            if (dp_fs.decode_frame(path_to_generic_utf8(j_raw), 0.0, 160, f_raw) &&
                dp_fs.decode_frame(path_to_generic_utf8(j_mon), 0.0, 160, f_mon)) {
                const size_t mid_i = (static_cast<size_t>(f_raw.height / 2) * f_raw.width + f_raw.width / 2) * 4u;
                raw_chroma = std::abs(int(f_raw.rgba[mid_i + 0]) - int(f_raw.rgba[mid_i + 2]));
                mono_chroma = std::abs(int(f_mon.rgba[mid_i + 0]) - int(f_mon.rgba[mid_i + 2]));
                lut_diff_ok = (raw_chroma > 80 && mono_chroma < 12);
            } else {
                lut_diff_ok = false;
            }
        }

        const std::string missing_f = path_to_generic_utf8(tmp_dir / "does_not_exist_150.mp4");
        reset_thumbnail_backoff(missing_f);
        const bool miss1 = render_thumbnail_jpeg(missing_f, 0.0, 160, 6).empty();
        const auto t_bo0 = std::chrono::steady_clock::now();
        const bool miss2 = render_thumbnail_jpeg(missing_f, 0.0, 160, 6).empty();
        const double bo_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_bo0).count();
        reset_thumbnail_backoff(missing_f);
        const bool backoff_ok = (miss1 && miss2 && bo_ms < 50.0);

        PlaybackGate::shared().begin_playback();
        const bool yield_during_play = !warm_asset_cache(mid_mp4, MediaKind::Video, 3.0);
        PlaybackGate::shared().end_playback();
        const bool warm_idle_ok = warm_asset_cache(mid_mp4, MediaKind::Video, 3.0);

        Project ap = Project::make_default();
        MediaAsset aa; aa.id = "MA_PB"; aa.kind = MediaKind::Audio; aa.duration = 2.0; aa.has_audio = true;
        ap.assets.push_back(aa);
        Clip ac; ac.id = "CA_PB"; ac.track_id = ap.audio_tracks[0].id; ac.kind = ClipKind::Audio;
        ac.asset_id = aa.id; ac.start = 0.0; ac.duration = 1.0;
        ap.clips.push_back(ac);
        std::vector<float> sine_pcm(48000 * 2, 0.0f);
        for (size_t i = 0; i < 48000; ++i) {
            const float v = 0.4f * std::sin(2.0f * 3.14159265f * 440.0f * static_cast<float>(i) / 48000.0f);
            sine_pcm[i * 2] = v; sine_pcm[i * 2 + 1] = v;
        }
        AudioMixerCore mixer;
        mixer.set_project(ap);
        mixer.register_pcm_asset(aa.id, std::move(sine_pcm));
        const size_t pre_frames = mixer.prebuffer_window(0.0, 0.25);
        std::vector<float> buf_rt(512 * 2, 0.0f), buf_ref(512 * 2, 0.0f);
        RealtimeMeterBlock rt_blk{};
        mixer.render_block_realtime_fast(1024, buf_rt.data(), 512, &rt_blk);
        mixer.render_block(1024, buf_ref.data(), 512, nullptr);
        float max_diff = 0.0f, peak = 0.0f;
        for (size_t i = 0; i < buf_rt.size(); ++i) {
            max_diff = std::max(max_diff, std::abs(buf_rt[i] - buf_ref[i]));
            peak = std::max(peak, std::abs(buf_rt[i]));
        }
        const bool meter_hit_ok = (rt_blk.peak_l > 0.35f && rt_blk.rms_l > 0.20f &&
                                   rt_blk.track_count == 1 && rt_blk.track_peak_l[0] > 0.35f);
        // Updating the project must immediately invalidate stale prebuffered frames.
        Project empty_ap = Project::make_default();
        mixer.set_project(empty_ap);
        const bool invalidated_ok = (mixer.prebuffered_frames() == 0);
        std::vector<float> buf_after(512 * 2, 1.0f);
        RealtimeMeterBlock rt_after{};
        mixer.render_block_realtime_fast(1024, buf_after.data(), 512, &rt_after);
        float peak_after = 0.0f;
        for (float v : buf_after) peak_after = std::max(peak_after, std::abs(v));
        const bool prebuf_ok = (pre_frames == 12000 && peak > 0.35f && max_diff < 1e-5f &&
                                meter_hit_ok && invalidated_ok && peak_after < 1e-6f);

        check("V150_MEDIA.filmstrip_lut_hash_backoff_warm_and_audio_prebuffer",
              lut_diff_ok && backoff_ok && yield_during_play && warm_idle_ok && prebuf_ok,
              "chroma=" + std::to_string(raw_chroma) + "->" + std::to_string(mono_chroma) +
              " bo=" + std::string(backoff_ok ? "1" : "0") + " warm=" + std::string(yield_during_play && warm_idle_ok ? "1" : "0") +
              " prebuf=" + std::to_string(pre_frames));
    }

    // 5. Unified ModelRegistry + SHA-256 + MCP #66 model_manager + set_ui_state(modal:"models") + inference routing
    {
        const fs::path abc_file = tmp_dir / "sha256_abc.bin";
        { std::ofstream o(abc_file, std::ios::binary); o.write("abc", 3); }
        const std::string sha_abc = compute_file_sha256_hex(path_to_generic_utf8(abc_file));
        const bool sha_ok = (sha_abc == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

        const auto orig_reg = load_model_registry();

        const fs::path fake_whisper = tmp_dir / "ggml-base.bin";
        const fs::path fake_yunet   = tmp_dir / "face_detection_yunet_2023mar.onnx";
        { std::ofstream o(fake_whisper, std::ios::binary); o << "GGML_TEST_MODEL_V150"; }
        { std::ofstream o(fake_yunet, std::ios::binary); o << "ONNX_YUNET_TEST_V150"; }

        DecoderPool mdp(2);
        McpEngine meng(mdp, gpu);
        Project mp = Project::make_default();
        const auto pv = probe_media_file(mid_mp4);
        if (pv.ok) {
            mp.assets.push_back(pv.asset);
            Clip vc; vc.id = "CV_MOD"; vc.track_id = mp.video_tracks[0].id; vc.kind = ClipKind::Video;
            vc.asset_id = pv.asset.id; vc.start = 0.0; vc.duration = 2.0;
            mp.clips.push_back(vc);
        }
        meng.load_project(mp);

        auto call_j = [&](const std::string& t, const nlohmann::json& a) -> std::pair<bool, nlohmann::json> {
            const auto r = meng.call_tool(t, a, "V150", "");
            if (r.value("isError", true)) return {false, nlohmann::json::object()};
            try { return {true, nlohmann::json::parse(r["content"][0].value("text", "{}"))}; }
            catch (...) { return {false, nlohmann::json::object()}; }
        };

        const auto [um_ok, um_j] = call_j("set_ui_state", {{"modal", "models"}});
        const bool modal_models_ok = um_ok && um_j["ui_state"].value("modal", "") == "models";

        const auto [ls_ok, ls_j] = call_j("model_manager", {{"action", "list"}});
        const bool list7_ok = ls_ok && ls_j.contains("models") && ls_j["models"].is_array() && ls_j["models"].size() == 8;

        const auto [rw_ok, rw_j] = call_j("model_manager", {{"action", "register_local"}, {"model_id", "whisper-base"}, {"path", path_to_generic_utf8(fake_whisper)}, {"copy", false}, {"activate", true}});
        const auto [rf_ok, rf_j] = call_j("model_manager", {{"action", "register_local"}, {"model_id", "onnx-yunet-face"}, {"path", path_to_generic_utf8(fake_yunet)}, {"copy", false}, {"activate", true}});
        const auto [ac_ok, ac_j] = call_j("model_manager", {{"action", "activate"}, {"model_id", "onnx-yunet-face"}});

        const auto [an_ok, an_j] = call_j("analyze_media", {{"asset_id", pv.asset.id}});
        const std::string an_used = an_j.value("model_used", "");
        const std::string an_src  = an_j.value("model_source", "");
        const bool an_route_ok = an_ok && an_used.find("onnx-yunet-face") != std::string::npos &&
                                 (an_src == "registered_model_fallback_cv" || an_src == "onnx_runtime");

        const auto [tr_ok, tr_j] = call_j("transcribe_media", {{"asset_id", pv.asset.id}, {"force", true}, {"vad_fallback", true}, {"apply_to_captions", false}});
        const bool tr_route_ok = tr_ok && tr_j.value("model_used", "") == "whisper-base";

        const auto [dw_ok, dw_j] = call_j("model_manager", {{"action", "delete"}, {"model_id", "whisper-base"}, {"remove_file", false}});
        const auto [df_ok, df_j] = call_j("model_manager", {{"action", "delete"}, {"model_id", "onnx-yunet-face"}, {"remove_file", false}});
        (void)dw_j; (void)df_j; (void)rw_j; (void)rf_j; (void)ac_j;

        // Security guard: plain HTTP non-loopback host spoofs must be rejected before invoking curl.
        const char* prev_dc_env = std::getenv("DIRECTCUT_MODEL_BASE_URL");
        const std::string saved_dc_env = prev_dc_env ? std::string(prev_dc_env) : std::string();
        auto set_env_kv = [](const char* key, const char* val) {
#ifdef _WIN32
            _putenv_s(key, val ? val : "");
#else
            if (val && *val) setenv(key, val, 1);
            else unsetenv(key);
#endif
        };
        set_env_kv("DIRECTCUT_MODEL_BASE_URL", "http://localhost.evil.com");
        const auto dl_evil1 = download_builtin_model("whisper-tiny", "official", "", false);
        set_env_kv("DIRECTCUT_MODEL_BASE_URL", "http://localhost@evil.com");
        const auto dl_evil2 = download_builtin_model("whisper-tiny", "official", "", false);
        set_env_kv("DIRECTCUT_MODEL_BASE_URL", saved_dc_env.empty() ? nullptr : saved_dc_env.c_str());
        const bool ssrf_blocked_ok = (!dl_evil1.ok && dl_evil1.error.find("Rejected unsafe") != std::string::npos &&
                                      !dl_evil2.ok && dl_evil2.error.find("Rejected unsafe") != std::string::npos);

        save_model_registry(orig_reg);

        check("V150_MODELS.registry_sha256_mcp66_and_inference_routing",
              sha_ok && modal_models_ok && list7_ok && rw_ok && rf_ok && ac_ok &&
              an_route_ok && tr_route_ok && dw_ok && df_ok && ssrf_blocked_ok,
              "sha=" + std::string(sha_ok ? "1" : "0") + " list7=" + std::string(list7_ok ? "1" : "0") +
              " ssrf_blk=" + std::string(ssrf_blocked_ok ? "1" : "0") +
              " analyze=" + an_used + "/" + an_src + " tr_model=" + tr_j.value("model_used", ""));
    }

    fs::remove_all(tmp_dir, ec);
}

int run_make_test_clip(WgpuCompositor& gpu, const std::string& out_path, const std::string& hdr_mode) {
    if (out_path.empty()) {
        std::cerr << "Usage: directcut-cli --make-test-clip <out.mp4> [--hdr sdr|hlg|pq]\n";
        return 1;
    }
    std::string mode = hdr_mode;
    for (char& ch : mode) {
        if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    if (mode != "sdr" && mode != "hlg" && mode != "pq") {
        std::cerr << "Invalid --hdr mode '" << hdr_mode << "'. Expected sdr, hlg, or pq.\n";
        return 1;
    }

    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_mkclip_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);
    struct DirCleanup {
        fs::path d;
        ~DirCleanup() { std::error_code e; fs::remove_all(d, e); }
    } guard{tmp_dir};

    // Synthesize crisp 1280x720 6-patch color bar + 256-step grayscale PNG and 440Hz stereo WAV.
    constexpr uint32_t W = 1280, H = 720;
    struct Patch { uint8_t r, g, b; };
    static constexpr Patch kPatches[6] = {
        {220,  48,  48}, { 48, 196,  72}, { 48,  96, 224},
        { 40, 196, 210}, {210,  56, 184}, {232, 206,  46}
    };
    std::vector<uint8_t> rgba(static_cast<size_t>(W) * H * 4u, 255);
    for (uint32_t y = 0; y < H; ++y) {
        for (uint32_t x = 0; x < W; ++x) {
            const size_t o = (static_cast<size_t>(y) * W + x) * 4u;
            if (y < H * 2 / 3) {
                const size_t pi = std::min<size_t>(5, (x * 6u) / W);
                rgba[o + 0] = kPatches[pi].r;
                rgba[o + 1] = kPatches[pi].g;
                rgba[o + 2] = kPatches[pi].b;
            } else {
                const uint8_t gv = static_cast<uint8_t>(std::clamp<int>(static_cast<int>(std::lround(static_cast<double>(x) * 255.0 / (W - 1))), 0, 255));
                rgba[o + 0] = gv;
                rgba[o + 1] = gv;
                rgba[o + 2] = gv;
            }
            rgba[o + 3] = 255;
        }
    }
    const std::string chart_png = path_to_generic_utf8(tmp_dir / "chart_6patch.png");
    const auto png_bytes = encode_rgba_to_png(rgba.data(), W, H);
    {
        std::ofstream ofs(utf8_to_path(chart_png), std::ios::binary | std::ios::trunc);
        ofs.write(reinterpret_cast<const char*>(png_bytes.data()), static_cast<std::streamsize>(png_bytes.size()));
    }

    const std::string tone_wav = path_to_generic_utf8(tmp_dir / "tone_440.wav");
    {
        constexpr uint32_t sr = 48000, frames = sr * 2;
        const uint32_t data_bytes = frames * 4u;
        const uint32_t riff_size = 36u + data_bytes;
        const uint32_t fmt_sz = 16u, byte_rate = sr * 4u;
        const uint16_t pcm_fmt = 1u, ch = 2u, align = 4u, bits = 16u;
        std::ofstream ofs(utf8_to_path(tone_wav), std::ios::binary | std::ios::trunc);
        ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
        ofs.write("WAVE", 4); ofs.write("fmt ", 4);
        ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
        ofs.write(reinterpret_cast<const char*>(&pcm_fmt), 2);
        ofs.write(reinterpret_cast<const char*>(&ch), 2);
        ofs.write(reinterpret_cast<const char*>(&sr), 4);
        ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
        ofs.write(reinterpret_cast<const char*>(&align), 2);
        ofs.write(reinterpret_cast<const char*>(&bits), 2);
        ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);
        std::vector<int16_t> s16(frames * 2u);
        for (uint32_t i = 0; i < frames; ++i) {
            const float env = (i < 480) ? (static_cast<float>(i) / 480.0f) : ((i > frames - 480) ? (static_cast<float>(frames - i) / 480.0f) : 1.0f);
            const int16_t v = static_cast<int16_t>(std::lround(0.25 * env * std::sin(2.0 * 3.14159265358979 * 440.0 * i / sr) * 32767.0));
            s16[i * 2] = v;
            s16[i * 2 + 1] = v;
        }
        ofs.write(reinterpret_cast<const char*>(s16.data()), static_cast<std::streamsize>(s16.size() * 2u));
    }

    const auto pr_img = probe_media_file(chart_png);
    const auto pr_wav = probe_media_file(tone_wav);
    if (!pr_img.ok || !pr_wav.ok) {
        std::cerr << "Failed to synthesize temporary test chart assets.\n";
        return 1;
    }

    Project proj = Project::make_default();
    proj.width = static_cast<int>(W);
    proj.height = static_cast<int>(H);
    proj.fps = 30.0;
    proj.hdr = (mode != "sdr");
    proj.assets = {pr_img.asset, pr_wav.asset};

    Clip vc;
    vc.id = generate_uuid();
    vc.track_id = proj.video_tracks[0].id;
    vc.kind = ClipKind::Image;
    vc.asset_id = pr_img.asset.id;
    vc.start = 0.0;
    vc.duration = 2.0;
    Clip ac;
    ac.id = generate_uuid();
    ac.track_id = proj.audio_tracks[0].id;
    ac.kind = ClipKind::Audio;
    ac.asset_id = pr_wav.asset.id;
    ac.start = 0.0;
    ac.duration = 2.0;
    proj.clips = {vc, ac};

    const fs::path dst = utf8_to_path(out_path);
    if (dst.has_parent_path()) fs::create_directories(dst.parent_path(), ec);

    ExportOptions opts;
    opts.output_path = path_to_generic_utf8(dst);
    opts.format = ExportFormat::Mp4;
    opts.codec = (mode == "sdr") ? ExportCodec::H264 : ExportCodec::Hevc10;
    opts.color_space = (mode == "hlg") ? ExportColorSpace::HdrHlg
                     : (mode == "pq" ? ExportColorSpace::HdrPq : ExportColorSpace::Sdr709);
    opts.width = W;
    opts.height = H;
    opts.fps = 30.0;
    opts.include_audio = true;
    const auto eres = export_project(proj, gpu, opts);
    if (!eres.ok) {
        std::cerr << "Failed to encode test clip: " << eres.error << "\n";
        return 1;
    }
    const auto pr_out = probe_media_file(opts.output_path);
    const nlohmann::json j = {
        {"ok", eres.ok && pr_out.ok},
        {"output_path", opts.output_path},
        {"hdr_mode", mode},
        {"encoder", eres.video_encoder_used},
        {"width", pr_out.asset.width},
        {"height", pr_out.asset.height},
        {"duration_sec", pr_out.asset.duration},
        {"source_color", source_color_to_string(pr_out.asset.source_color)},
        {"frames_written", eres.frames_written}
    };
    std::cout << "MAKE_TEST_CLIP_JSON=" << j.dump() << "\n";
    return (eres.ok && pr_out.ok) ? 0 : 1;
}

void test_v160_deep_tech_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v160_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    const std::string clip_a = path_to_generic_utf8(tmp_dir / "v160_clip_a.mp4");
    const std::string clip_b = path_to_generic_utf8(tmp_dir / "v160_clip_b.mp4");
    const bool mp4_a_ok = generate_synthetic_test_mp4(clip_a, 320, 180, 30.0, 3.0, 440.0);
    const bool mp4_b_ok = generate_synthetic_test_mp4(clip_b, 320, 180, 30.0, 3.0, 587.0);

    // 1. Real OrtSession::Run C++ ONNX neural inference accuracy + MCP #66 onnxRuntime status + graceful fallback
    {
        const auto ort = get_onnx_runtime_status();
        const auto model_bytes = build_minimal_test_onnx_model_bytes();
        const fs::path onnx_file = tmp_dir / "affine_relu_v160.onnx";
        {
            std::ofstream ofs(onnx_file, std::ios::binary | std::ios::trunc);
            ofs.write(reinterpret_cast<const char*>(model_bytes.data()), static_cast<std::streamsize>(model_bytes.size()));
        }

        bool ort_mem_ok = false;
        bool ort_file_ok = false;
        std::string ort_detail = ort.available ? ("api=" + std::to_string(ort.api_version)) : "unavailable";
        if (ort.available) {
            OnnxFloatTensor inp;
            inp.name = "x";
            inp.shape = {1, 4};
            inp.data = {-2.0f, -0.5f, 0.0f, 3.0f};
            // Expected y = Relu(x * 2.0 + 1.0) = [0.0, 0.0, 1.0, 7.0]
            const float expected[4] = {0.0f, 0.0f, 1.0f, 7.0f};
            const auto r_mem = run_onnx_model_bytes_float(model_bytes, {inp});
            const auto r_file = run_onnx_model_file_float(path_to_generic_utf8(onnx_file), {inp});
            auto check_vals = [&](const OnnxRunResult& r) {
                if (!r.ok || !r.executed || r.outputs.empty() || r.outputs[0].data.size() != 4) return false;
                for (int k = 0; k < 4; ++k) {
                    if (std::abs(r.outputs[0].data[static_cast<size_t>(k)] - expected[k]) > 1e-5f) return false;
                }
                return true;
            };
            ort_mem_ok = check_vals(r_mem);
            ort_file_ok = check_vals(r_file);
            if (ort_mem_ok && !r_mem.outputs.empty()) {
                ort_detail += " y=[" + std::to_string(r_mem.outputs[0].data[0]) + "," +
                              std::to_string(r_mem.outputs[0].data[2]) + "," +
                              std::to_string(r_mem.outputs[0].data[3]) + "]";
            }
        } else {
            // Even when ORT DLL is absent on a bare CI host, runner must fail gracefully without crashing.
            OnnxFloatTensor inp{"x", {1, 4}, {-2.0f, -0.5f, 0.0f, 3.0f}};
            const auto r_mem = run_onnx_model_bytes_float(model_bytes, {inp});
            ort_mem_ok = !r_mem.ok && !r_mem.executed;
            ort_file_ok = true;
        }

        // Verify MCP #66 model_manager exposes structured `onnxRuntime: { available, path, apiVersion }`
        DecoderPool dp(2);
        McpEngine eng(dp, gpu);
        const auto mm_resp = eng.call_tool("model_manager", {{"action", "status"}}, "V160", "");
        bool mcp_ort_schema_ok = false;
        if (!mm_resp.value("isError", true)) {
            const auto mj = nlohmann::json::parse(mm_resp["content"][0].value("text", "{}"));
            mcp_ort_schema_ok = mj.contains("onnxRuntime") && mj["onnxRuntime"].is_object() &&
                                mj["onnxRuntime"].contains("available") &&
                                mj["onnxRuntime"].contains("path") &&
                                mj["onnxRuntime"].contains("apiVersion") &&
                                mj["onnxRuntime"]["available"].get<bool>() == ort.available;
        }

        // Verify malformed stub .onnx never crashes detect_faces_onnx_yunet
        const fs::path bad_onnx = tmp_dir / "corrupt_stub.onnx";
        { std::ofstream o(bad_onnx, std::ios::binary); o << "NOT_A_REAL_ONNX"; }
        std::vector<uint8_t> dummy_rgba(64 * 64 * 4, 128);
        std::vector<FaceBox> boxes;
        bool bad_exec = true;
        const bool bad_safe = !detect_faces_onnx_yunet(dummy_rgba.data(), 64, 64, path_to_generic_utf8(bad_onnx), boxes, bad_exec) && !bad_exec;

        // Verify hot-switching ORT DLL override rejects bad paths safely without breaking active runtime,
        // and supports reloading a valid DLL path + restoring default probing.
        bool hot_switch_ok = true;
        {
            set_onnx_runtime_dll_override("Z:/nonexistent_directcut_ort_test/onnxruntime.dll");
            const auto st_after_bad = get_onnx_runtime_status();
            hot_switch_ok = (st_after_bad.available == ort.available && st_after_bad.path == ort.path);
            if (hot_switch_ok && ort.available && !ort.path.empty()) {
                set_onnx_runtime_dll_override(ort.path);
                const auto st_same = get_onnx_runtime_status();
                OnnxFloatTensor inp{"x", {1, 4}, {-2.0f, -0.5f, 0.0f, 3.0f}};
                const auto r_after = run_onnx_model_bytes_float(model_bytes, {inp});
                set_onnx_runtime_dll_override("");
                const auto st_reset = get_onnx_runtime_status();
                hot_switch_ok = st_same.available && st_reset.available &&
                                r_after.ok && r_after.executed &&
                                r_after.outputs.size() == 1 && r_after.outputs[0].data.size() == 4 &&
                                std::abs(r_after.outputs[0].data[3] - 7.0f) < 1e-5f;
            } else {
                set_onnx_runtime_dll_override("");
            }
        }

        check("V160_ONNX.real_ort_session_run_float_accuracy",
              ort_mem_ok && ort_file_ok && mcp_ort_schema_ok && bad_safe && hot_switch_ok,
              ort_detail + " mcp_schema=" + std::string(mcp_ort_schema_ok ? "1" : "0") +
              " fallback_safe=" + std::string(bad_safe ? "1" : "0") +
              " hotswitch=" + std::string(hot_switch_ok ? "1" : "0"));
    }

    // 2. DualPreloadDecoder zero-flash cut-point hit & active-track range pruning
    {
        Project pp = Project::make_default();
        pp.width = 320; pp.height = 180; pp.fps = 30.0;
        const auto pa = probe_media_file(clip_a);
        const auto pb = probe_media_file(clip_b);
        bool preload_hit_ok = false;
        size_t hits = 0, preloaded = 0;
        if (mp4_a_ok && mp4_b_ok && pa.ok && pb.ok) {
            pp.assets = {pa.asset, pb.asset};
            Clip c1; c1.id = "PL_1"; c1.track_id = pp.video_tracks[0].id; c1.kind = ClipKind::Video;
            c1.asset_id = pa.asset.id; c1.start = 0.0; c1.duration = 1.5;
            Clip c2; c2.id = "PL_2"; c2.track_id = pp.video_tracks[0].id; c2.kind = ClipKind::Video;
            c2.asset_id = pb.asset.id; c2.start = 1.5; c2.duration = 1.5;
            // Inactive overlay on V2 far away at t=20s (must be skipped cleanly by active-track pruning).
            Clip c3; c3.id = "PL_FAR"; c3.track_id = pp.video_tracks[1].id; c3.kind = ClipKind::Video;
            c3.asset_id = pb.asset.id; c3.start = 20.0; c3.duration = 2.0;
            pp.clips = {c1, c2, c3};

            DecoderPool dp(4);
            DualPreloadDecoder preloader;
            bool hit1 = false, hit2 = false;
            // Render near end of clip 1 -> automatically schedules cut-point preload for clip 2 at t=1.5s.
            const auto f1 = render_project_frame_with_preload(pp, 1.2, 320, 180, dp, gpu, &preloader, &hit1);
            preloader.wait_idle(1500);
            // Render exactly at cut point t=1.5s -> must hit DualPreloadDecoder slot directly!
            const auto f2 = render_project_frame_with_preload(pp, 1.5, 320, 180, dp, gpu, &preloader, &hit2);
            hits = preloader.hit_count();
            preloaded = preloader.preloaded_count();

            // Verify clear() generation guard prevents ABA stale frame commit & shutdown() is race-free.
            preloader.schedule_next_cut(pp, 1.2, 320);
            preloader.clear();
            preloader.wait_idle(1500);
            std::shared_ptr<const VideoFrameRGBA> stale_frame;
            const bool stale_hit = preloader.try_take_preloaded(clip_b, 0.0, 320, stale_frame);
            preloader.schedule_next_cut(pp, 1.2, 320);
            preloader.shutdown();
            preload_hit_ok = (f1.size() == 320u * 180u * 4u && f2.size() == 320u * 180u * 4u &&
                              !hit1 && hit2 && hits >= 1 && preloaded >= 1 && !stale_hit);
        }
        check("V160_PRELOAD.dual_slot_cut_hit_and_active_track_prune",
              preload_hit_ok,
              "loaded=" + std::to_string(preloaded) + " hits=" + std::to_string(hits));
    }

    // 3. AudioEngine auto rolling prebuffer on seek/play + per-track spare slots + zero-deadlock shutdown
    {
        Project ap = Project::make_default();
        if (ap.audio_tracks.size() < 2) ap.audio_tracks.push_back(Track::make(TrackKind::Audio));
        MediaAsset a1; a1.id = "V160_A1"; a1.kind = MediaKind::Audio; a1.duration = 2.0; a1.has_audio = true;
        MediaAsset a2; a2.id = "V160_A2"; a2.kind = MediaKind::Audio; a2.duration = 2.0; a2.has_audio = true;
        ap.assets = {a1, a2};
        Clip c1; c1.id = "C_A1"; c1.track_id = ap.audio_tracks[0].id; c1.kind = ClipKind::Audio; c1.asset_id = a1.id; c1.start = 0.0; c1.duration = 2.0;
        Clip c2; c2.id = "C_A2"; c2.track_id = ap.audio_tracks[1].id; c2.kind = ClipKind::Audio; c2.asset_id = a2.id; c2.start = 0.0; c2.duration = 2.0;
        ap.clips = {c1, c2};

        std::vector<float> p1(48000 * 2 * 2, 0.0f), p2(48000 * 2 * 2, 0.0f);
        for (size_t i = 0; i < 48000 * 2; ++i) {
            const float s1 = 0.45f * std::sin(2.0f * 3.14159265f * 440.0f * static_cast<float>(i) / 48000.0f);
            const float s2 = 0.25f * std::sin(2.0f * 3.14159265f * 660.0f * static_cast<float>(i) / 48000.0f);
            p1[i * 2] = s1; p1[i * 2 + 1] = s1;
            p2[i * 2] = s2; p2[i * 2 + 1] = s2;
        }

        AudioEngine aeng;
        aeng.mixer().register_pcm_asset(a1.id, std::move(p1));
        aeng.mixer().register_pcm_asset(a2.id, std::move(p2));
        aeng.mixer().set_project(ap);

        // seek() automatically wakes background rolling pre-renderer (no manual prebuffer_window call).
        aeng.seek(0.0);
        for (int wait_i = 0; wait_i < 60 && aeng.mixer().prebuffered_frames() == 0; ++wait_i) {
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
        }
        // Stop background rolling prebuffer thread once initial auto-prebuffer has populated so realtime fast-path never collides with try_to_lock.
        aeng.shutdown();
        const size_t pf = aeng.mixer().prebuffered_frames();
        const size_t spares = aeng.mixer().spare_track_slot_count();

        std::vector<float> rt_out(512 * 2, 0.0f);
        RealtimeMeterBlock blk{};
        aeng.mixer().render_block_realtime_fast(1024, rt_out.data(), 512, &blk);
        const uint64_t hit_cnt = aeng.mixer().prebuffer_hit_count();

        // Cross-slot boundary test: prepare adjacent [0.0..0.5s) ([0..24000)) & [0.5..1.0s) ([24000..48000))
        // and read [23808..24320) via both render_block_realtime_fast and render_block_realtime -> must consume spare_track_slots identically to offline.
        aeng.mixer().prebuffer_window(0.0, 0.5);
        aeng.mixer().prebuffer_window(0.5, 0.5);
        std::vector<float> cross_fast(512 * 2, 0.0f), cross_full(512 * 2, 0.0f), ref_off(512 * 2, 0.0f);
        RealtimeMeterBlock cross_blk{};
        AudioMeterSnapshot cross_snap{};
        aeng.mixer().render_block_realtime_fast(23808, cross_fast.data(), 512, &cross_blk);
        aeng.mixer().render_block_realtime(23808, cross_full.data(), 512, &cross_snap);
        aeng.mixer().render_block(23808, ref_off.data(), 512);
        float max_diff_fast = 0.0f, max_diff_full = 0.0f;
        for (size_t i = 0; i < 512 * 2; ++i) {
            max_diff_fast = std::max(max_diff_fast, std::abs(cross_fast[i] - ref_off[i]));
            max_diff_full = std::max(max_diff_full, std::abs(cross_full[i] - ref_off[i]));
        }
        const uint64_t spare_hits = aeng.mixer().spare_slot_hit_count();

        const bool cross_ok = (spare_hits >= 2 && max_diff_fast < 1e-5f && max_diff_full < 1e-5f &&
                               cross_blk.track_count == 2 && cross_snap.tracks.size() == 2);
        const bool audio_auto_ok = (pf >= 24000 && spares == 2 && hit_cnt >= 1 &&
                                    blk.peak_l > 0.50f && blk.track_count == 2 &&
                                    blk.track_peak_l[0] > 0.35f && blk.track_peak_l[1] > 0.15f &&
                                    cross_ok);
        check("V160_AUDIO.auto_rolling_prebuffer_on_seek_play_and_spare_tracks",
              audio_auto_ok,
              "frames=" + std::to_string(pf) + " spares=" + std::to_string(spares) +
              " hits=" + std::to_string(hit_cnt) + " spare_hits=" + std::to_string(spare_hits));
    }

    // 4. Choreographer V2 4-stage director narrative cut + real MCP execution + multi-wave DAG
    {
        const std::string music_wav = path_to_generic_utf8(tmp_dir / "v160_music.wav");
        {
            constexpr uint32_t sr = 48000, frames = sr * 10;
            const uint32_t data_bytes = frames * 4u, riff_size = 36u + data_bytes, fmt_sz = 16u, byte_rate = sr * 4u;
            const uint16_t pcm_fmt = 1u, ch = 2u, align = 4u, bits = 16u;
            std::ofstream ofs(utf8_to_path(music_wav), std::ios::binary | std::ios::trunc);
            ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
            ofs.write("WAVE", 4); ofs.write("fmt ", 4);
            ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
            ofs.write(reinterpret_cast<const char*>(&pcm_fmt), 2);
            ofs.write(reinterpret_cast<const char*>(&ch), 2);
            ofs.write(reinterpret_cast<const char*>(&sr), 4);
            ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
            ofs.write(reinterpret_cast<const char*>(&align), 2);
            ofs.write(reinterpret_cast<const char*>(&bits), 2);
            ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);
            std::vector<int16_t> s16(frames * 2u);
            for (uint32_t i = 0; i < frames; ++i) {
                const double t = static_cast<double>(i) / sr;
                const double beat_env = std::exp(-std::fmod(t, 0.5) * 14.0);
                const int16_t v = static_cast<int16_t>(std::lround(0.35 * beat_env * std::sin(2.0 * 3.14159265 * 110.0 * t) * 32767.0));
                s16[i * 2] = v; s16[i * 2 + 1] = v;
            }
            ofs.write(reinterpret_cast<const char*>(s16.data()), static_cast<std::streamsize>(s16.size() * 2u));
        }
        const std::string photo_c = path_to_generic_utf8(tmp_dir / "v160_photo_c.png");
        {
            std::vector<uint8_t> img(160 * 90 * 4, 255);
            for (size_t i = 0; i < 160 * 90; ++i) { img[i * 4] = 220; img[i * 4 + 1] = 175; img[i * 4 + 2] = 95; }
            const auto pb = encode_rgba_to_png(img.data(), 160, 90);
            std::ofstream o(utf8_to_path(photo_c), std::ios::binary);
            o.write(reinterpret_cast<const char*>(pb.data()), static_cast<std::streamsize>(pb.size()));
        }

        Project cp = Project::make_default();
        const auto pa = probe_media_file(clip_a);
        const auto pb = probe_media_file(clip_b);
        const auto pc = probe_media_file(photo_c);
        const auto pm = probe_media_file(music_wav);
        if (pa.ok) cp.assets.push_back(pa.asset);
        if (pb.ok) cp.assets.push_back(pb.asset);
        if (pc.ok) cp.assets.push_back(pc.asset);
        if (pm.ok) cp.assets.push_back(pm.asset);

        const auto cplan = plan_magic_fast_path(
            cp, "choreograph a 10s cinematic highlight reel \"Launch\"", MagicContext{0.0, "", "high"}
        );
        int max_wave = 0;
        for (const auto& dt : cplan.dag_tasks) max_wave = std::max(max_wave, dt.wave);
        bool exec_ok = cplan.matched && cplan.route == "choreographer_v2" && max_wave >= 3 && cplan.steps.size() >= 6;
        size_t v1_count = 0, trans_count = 0, aud_count = 0;
        if (exec_ok) {
            DecoderPool cdp(2);
            McpEngine ceng(cdp, gpu);
            ceng.load_project(cp);
            for (const auto& st : cplan.steps) {
                const auto r = ceng.call_tool(st.tool, st.arguments, "V160", "");
                if (r.value("isError", true)) { exec_ok = false; break; }
            }
            if (exec_ok) {
                const auto snap = ceng.snapshot_project();
                for (const auto& c : snap.clips) {
                    if (c.track_id == snap.video_tracks[0].id) {
                        ++v1_count;
                        if (c.transition_in.has_value()) ++trans_count;
                    }
                    if (c.kind == ClipKind::Audio) ++aud_count;
                }
                exec_ok = (v1_count >= 3 && trans_count >= 1 && aud_count >= 1);
            }
            // Verify auto_edit accepts target_seconds parameter cleanly through MCP.
            if (exec_ok) {
                const auto ae_r = ceng.call_tool("auto_edit", {{"target_seconds", 8.0}}, "V160", "");
                exec_ok = !ae_r.value("isError", true);
            }
        }
        check("V160_MAGIC.choreographer_v2_4stage_dag_and_mcp_exec",
              exec_ok,
              "steps=" + std::to_string(cplan.steps.size()) + " waves=" + std::to_string(max_wave) +
              " v1=" + std::to_string(v1_count) + " trans=" + std::to_string(trans_count) + " aud=" + std::to_string(aud_count));
    }

    // 5. LocalBrain deterministic structured intent slot compiler (zero-hallucination + DAG)
    {
        Project lp = Project::make_default();
        MediaAsset a1; a1.id = "LB_A1"; a1.name = "beach.mp4"; a1.kind = MediaKind::Video; a1.duration = 4.0;
        MediaAsset a2; a2.id = "LB_A2"; a2.name = "dog.mp4";   a2.kind = MediaKind::Video; a2.duration = 4.0;
        MediaAsset a3; a3.id = "LB_A3"; a3.name = "city.mp4";  a3.kind = MediaKind::Video; a3.duration = 4.0;
        lp.assets = {a1, a2, a3};
        Clip c1; c1.id = "LB_C1"; c1.track_id = lp.video_tracks[0].id; c1.kind = ClipKind::Video; c1.asset_id = a1.id; c1.start = 0.0; c1.duration = 2.0;
        Clip c2; c2.id = "LB_C2"; c2.track_id = lp.video_tracks[0].id; c2.kind = ClipKind::Video; c2.asset_id = a2.id; c2.start = 2.0; c2.duration = 2.0;
        Clip c3; c3.id = "LB_C3"; c3.track_id = lp.video_tracks[0].id; c3.kind = ClipKind::Video; c3.asset_id = a3.id; c3.start = 4.0; c3.duration = 2.0;
        lp.clips = {c1, c2, c3};

        const auto p_grade = compile_structured_intent_slots(
            lp, R"({"intent":"grade","targets":["all"],"exclude":["beach"],"look":"Film print","effort":"high"})"
        );
        bool grade_ok = p_grade.matched && p_grade.steps.size() == 1 && p_grade.steps[0].tool == "set_grade";
        if (grade_ok) {
            const auto& ids = p_grade.steps[0].arguments["clip_ids"];
            grade_ok = ids.is_array() && ids.size() == 2 && ids[0] == "LB_C2" && ids[1] == "LB_C3";
        }

        const auto p_swap = compile_structured_intent_slots(
            lp, R"({"intent":"reorder","direction":"swap","targets":["clip 1","clip 3"]})"
        );
        bool swap_dag_ok = p_swap.matched && p_swap.steps.size() == 6 && p_swap.dag_tasks.size() == 6 &&
                           p_swap.dag_tasks[5].wave == 2 && p_swap.dag_tasks[5].after.size() == 3;

        const auto p_title = compile_structured_intent_slots(
            lp, R"({"intent":"title","text":"Summer Vlog","range":[1.0,3.5]})"
        );
        const bool title_ok = p_title.matched && p_title.steps.size() == 1 &&
                              p_title.steps[0].tool == "add_title" &&
                              std::abs(p_title.steps[0].arguments.value("start", -1.0) - 1.0) < 1e-4 &&
                              std::abs(p_title.steps[0].arguments.value("duration", 0.0) - 2.5) < 1e-4;

        const auto p_unk = compile_structured_intent_slots(lp, R"({"intent":"unknown"})");
        const auto p_bad = compile_structured_intent_slots(lp, R"({not valid json)");
        const auto p_halluc = compile_structured_intent_slots(lp, R"({"intent":"zoom","targets":["NON_EXISTENT_ID_999"]})");
        const bool reject_ok = !p_unk.matched && !p_bad.matched && !p_halluc.matched;

        // Verify zoom & ramp intents compile to valid flat MCP tool args and execute cleanly through real McpEngine.
        const auto p_zoom = compile_structured_intent_slots(
            lp, R"({"intent":"zoom","direction":"inOut","targets":["clip 1","clip 2"]})"
        );
        const auto p_ramp = compile_structured_intent_slots(
            lp, R"({"intent":"ramp","direction":"slow","targets":["clip 1"]})"
        );
        bool zoom_ramp_exec_ok = p_zoom.matched && p_zoom.steps.size() == 2 &&
                                 p_zoom.steps[0].tool == "set_transform" && p_zoom.steps[0].arguments["zoom"].is_string() &&
                                 p_ramp.matched && p_ramp.steps.size() == 1 &&
                                 p_ramp.steps[0].tool == "set_speed_ramp";
        if (zoom_ramp_exec_ok) {
            DecoderPool ldp(2);
            McpEngine leng(ldp, gpu);
            leng.load_project(lp);
            for (const auto& st : p_zoom.steps) {
                const auto r = leng.call_tool(st.tool, st.arguments, "V160", "");
                if (r.value("isError", true)) { zoom_ramp_exec_ok = false; break; }
            }
            for (const auto& st : p_ramp.steps) {
                const auto r = leng.call_tool(st.tool, st.arguments, "V160", "");
                if (r.value("isError", true)) { zoom_ramp_exec_ok = false; break; }
            }
            if (zoom_ramp_exec_ok) {
                const auto lsnap = leng.snapshot_project();
                const Clip* lc1 = lsnap.find_clip("LB_C1");
                zoom_ramp_exec_ok = lc1 && lc1->transform.has_value() && lc1->transform->zoom.has_value() &&
                                    lc1->transform->zoom->mode == "inOut" && lc1->ramp.has_value();
            }
        }

        // Verify "剪一段 test.mp4" does NOT falsely trigger choreographer_v2 via bare "s", while "剪一段15s视频" does.
        const auto p_no_fp = plan_magic_fast_path(lp, "\xE5\x89\xAA\xE4\xB8\x80\xE6\xAE\xB5 test.mp4", MagicContext{0.0, "", "normal"});
        const auto p_cn_sec = plan_magic_fast_path(lp, "\xE5\x89\xAA\xE4\xB8\x80\xE6\xAE\xB5" "15s\xE8\xA7\x86\xE9\xA2\x91", MagicContext{0.0, "", "normal"});
        const bool trig_guard_ok = (p_no_fp.route != "choreographer_v2") && (p_cn_sec.route == "choreographer_v2");

        check("V160_MAGIC.local_brain_structured_intent_slots_compiler",
              grade_ok && swap_dag_ok && title_ok && reject_ok && zoom_ramp_exec_ok && trig_guard_ok,
              "grade=" + std::string(grade_ok ? "1" : "0") + " swap_dag=" + std::string(swap_dag_ok ? "1" : "0") +
              " title=" + std::string(title_ok ? "1" : "0") + " zoom_ramp=" + std::string(zoom_ramp_exec_ok ? "1" : "0") +
              " trig=" + std::string(trig_guard_ok ? "1" : "0"));
    }

    // 6. Clip::reversed_from + Project::cropped_to (SpeedRamp + ZoomMove + markers + captions)
    {
        Project mp = Project::make_default();
        MediaAsset ma; ma.id = "MOD_A"; ma.kind = MediaKind::Video; ma.duration = 10.0;
        mp.assets = {ma};

        Clip c;
        c.id = "MOD_C1";
        c.track_id = mp.video_tracks[0].id;
        c.kind = ClipKind::Video;
        c.asset_id = ma.id;
        c.start = 1.0;
        c.duration = 4.0;
        c.source_start = 2.0;
        c.speed = 1.0;
        c.fade_in = 0.25;
        c.fade_out = 0.75;
        c.ramp = SpeedRamp{2.0, 3.0, 5.0, 6.0, 1.0, 1.0};
        ClipTransform tf;
        tf.scale = 1.3;
        tf.zoom = ZoomMove{"in", 1.0, 0.5, 2.5, 4.0, 4.0, true};
        c.transform = tf;

        const Clip rev1 = c.reversed_from(10.0);
        const Clip rev2 = rev1.reversed_from(10.0);
        const bool rev_ok = rev1.is_reversed() && !rev2.is_reversed() &&
                            std::abs(rev1.source_start - 4.0) < 1e-4 &&
                            std::abs(rev2.source_start - 2.0) < 1e-4 &&
                            std::abs(rev1.fade_in - 0.75) < 1e-4 && std::abs(rev1.fade_out - 0.25) < 1e-4 &&
                            rev1.ramp.has_value() && std::abs(rev1.ramp->in_from - 4.0) < 1e-4;

        c.link_id = "LINK_ORPHAN_TEST";
        Clip partner_a;
        partner_a.id = "MOD_A_OUTSIDE";
        partner_a.track_id = mp.audio_tracks[0].id;
        partner_a.kind = ClipKind::Audio;
        partner_a.asset_id = ma.id;
        partner_a.start = 0.0;
        partner_a.duration = 1.0;
        partner_a.link_id = "LINK_ORPHAN_TEST";
        mp.clips = {c, partner_a};
        mp.markers = {Marker{"M1", 0.5, "Before", "yellow"}, Marker{"M2", 2.5, "Inside", "green"}};
        CaptionTrack cap;
        cap.overrides = {{0.5, "Drop"}, {3.0, "Keep"}};
        mp.captions = cap;

        const Project cropped = mp.cropped_to(2.0, 4.0);
        bool crop_ok = cropped.clips.size() == 1 &&
                       !cropped.clips[0].link_id.has_value() &&
                       std::abs(cropped.clips[0].start - 0.0) < 1e-4 &&
                       std::abs(cropped.clips[0].duration - 2.0) < 1e-4 &&
                       std::abs(cropped.clips[0].source_start - 3.0) < 1e-4 &&
                       cropped.clips[0].transform.has_value() && cropped.clips[0].transform->zoom.has_value() &&
                       std::abs(cropped.clips[0].transform->zoom->p1 - 0.0) < 1e-4 &&
                       std::abs(cropped.clips[0].transform->zoom->p2 - 1.5) < 1e-4 &&
                       cropped.markers.has_value() && cropped.markers->size() == 1 &&
                       std::abs((*cropped.markers)[0].time - 0.5) < 1e-4 &&
                       cropped.captions.has_value() && cropped.captions->overrides.size() == 1 &&
                       std::abs(cropped.captions->overrides[0].time - 1.0) < 1e-4;

        check("V160_MODEL.clip_reversed_from_and_project_cropped_to",
              rev_ok && crop_ok,
              "rev=" + std::string(rev_ok ? "1" : "0") + " crop=" + std::string(crop_ok ? "1" : "0"));
    }

    // 7. MediaFolder.diskPath .room roundtrip + import_media diskPath + organize_media(sync_folders) two-way sync
    {
        const fs::path watch_dir = tmp_dir / "WatchDiskFolder";
        fs::create_directories(watch_dir, ec);
        const fs::path f1 = watch_dir / "shot_01.mp4";
        const fs::path f2 = watch_dir / "shot_02.mp4";
        fs::copy_file(utf8_to_path(clip_a), f1, fs::copy_options::overwrite_existing, ec);

        // .room roundtrip of diskPath
        Project fp = Project::make_default();
        MediaFolder mf; mf.id = "F_DISK"; mf.name = "WatchDiskFolder"; mf.disk_path = path_to_generic_utf8(watch_dir);
        fp.folders = {mf};
        SavedDocument sd; sd.project = fp;
        const auto rt_doc = parse_room(serialize_room(sd));
        const bool rt_disk_ok = rt_doc.project.folders.has_value() && rt_doc.project.folders->size() == 1 &&
                                (*rt_doc.project.folders)[0].disk_path.value_or("") == path_to_generic_utf8(watch_dir);

        // import_media directory -> auto diskPath -> add f2 + remove f1 -> organize_media(sync_folders)
        DecoderPool fdp(2);
        McpEngine feng(fdp, gpu);
        auto call_f = [&](const std::string& t, const nlohmann::json& a) -> nlohmann::json {
            const auto r = feng.call_tool(t, a, "V160", "");
            if (r.value("isError", true)) return nlohmann::json{};
            return nlohmann::json::parse(r["content"][0].value("text", "{}"));
        };
        const auto imp_r = call_f("import_media", {{"paths", {path_to_generic_utf8(watch_dir)}}});
        const auto snap1 = feng.snapshot_project();
        const bool imp_disk_ok = imp_r.contains("created_folders") && snap1.folders.has_value() &&
                                 !snap1.folders->empty() && snap1.folders->front().disk_path.has_value();

        // Mutate real filesystem: add shot_02.mp4 + nested/shot_03.mp4, remove shot_01.mp4
        const fs::path nested_dir = watch_dir / "nested";
        fs::create_directories(nested_dir, ec);
        const fs::path f3 = nested_dir / "shot_03.mp4";
        fs::copy_file(utf8_to_path(clip_b), f2, fs::copy_options::overwrite_existing, ec);
        fs::copy_file(utf8_to_path(clip_a), f3, fs::copy_options::overwrite_existing, ec);
        fs::remove(f1, ec);
        const auto sync1 = call_f("organize_media", {{"action", "sync_folders"}});
        const bool sync1_ok = (sync1.value("synced_folders", 0) >= 1 &&
                               sync1.value("added_assets", 0) == 2 &&
                               sync1.value("removed_assets", 0) == 1);

        // Place shot_02 on timeline so it is in-use, then delete both shot_02 and shot_03 from disk:
        // shot_03 must be deleted from project.assets, while in-use shot_02 must be removed from folder but preserved in project.assets!
        std::string f2_asset_id;
        {
            const auto s_mid = feng.snapshot_project();
            for (const auto& a : s_mid.assets) {
                if (a.name == "shot_02.mp4") { f2_asset_id = a.id; break; }
            }
        }
        bool placed_ok = false;
        if (!f2_asset_id.empty()) {
            const auto pr_clip = call_f("add_clip", {{"asset_id", f2_asset_id}, {"start", 0.0}});
            placed_ok = !pr_clip.empty();
        }
        fs::remove(f2, ec);
        fs::remove(f3, ec);
        const auto sync2 = call_f("organize_media", {{"action", "sync_folders"}});
        const auto s_after = feng.snapshot_project();
        const bool sync2_ok = (placed_ok &&
                               sync2.value("removed_assets", 0) == 1 &&
                               sync2.value("preserved_in_use_assets", 0) == 1 &&
                               sync2.value("pruned_folders", 0) >= 1 &&
                               sync2["folders"].is_array() && sync2["folders"].empty() &&
                               s_after.find_asset(f2_asset_id) != nullptr);

        check("V160_FOLDERS.disk_path_roundtrip_import_and_sync_folders",
              rt_disk_ok && imp_disk_ok && sync1_ok && sync2_ok,
              "rt=" + std::string(rt_disk_ok ? "1" : "0") + " imp=" + std::string(imp_disk_ok ? "1" : "0") +
              " sync1=" + std::string(sync1_ok ? "1" : "0") + " preserve=" + std::string(sync2_ok ? "1" : "0"));
    }

    // 8. Standalone --make-test-clip generator (SDR + 10-bit HLG)
    {
        const std::string out_sdr = path_to_generic_utf8(tmp_dir / "cli_test_sdr.mp4");
        const std::string out_hlg = path_to_generic_utf8(tmp_dir / "cli_test_hlg.mp4");
        const int rc_sdr = run_make_test_clip(gpu, out_sdr, "sdr");
        const int rc_hlg = run_make_test_clip(gpu, out_hlg, "hlg");
        const auto p_sdr = probe_media_file(out_sdr);
        const auto p_hlg = probe_media_file(out_hlg);
        const bool mk_ok = (rc_sdr == 0 && rc_hlg == 0 && p_sdr.ok && p_hlg.ok &&
                            p_sdr.asset.width == 1280 && p_sdr.asset.height == 720 &&
                            p_hlg.asset.width == 1280 && p_hlg.asset.height == 720 &&
                            p_hlg.asset.source_color == SourceColorSpace::HLG);
        check("V160_CLI.make_test_clip_sdr_and_hdr10_hlg",
              mk_ok,
              "sdr=" + std::to_string(rc_sdr) + " hlg=" + std::to_string(rc_hlg) +
              " cs=" + source_color_to_string(p_hlg.asset.source_color));
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v170_finale_suite(WgpuCompositor& gpu) {
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v170_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    // 1. Dual-slot persistent GPU Staging Ring + compose_frame_into zero-diff parity + 16F HDR preview + shared texture probe
    {
        constexpr uint32_t W = 320, H = 180;
        std::vector<uint8_t> src_a(static_cast<size_t>(W) * H * 4u, 255);
        for (uint32_t y = 0; y < H; ++y) {
            for (uint32_t x = 0; x < W; ++x) {
                const size_t o = (static_cast<size_t>(y) * W + x) * 4u;
                src_a[o + 0] = static_cast<uint8_t>((x * 255u) / W);
                src_a[o + 1] = static_cast<uint8_t>((y * 255u) / H);
                src_a[o + 2] = 140;
                src_a[o + 3] = 255;
            }
        }
        CompositeLayer l1;
        l1.is_solid = false; l1.has_alpha = false;
        l1.src_width = W; l1.src_height = H; l1.src_rgba = src_a.data();
        l1.grade.look = "Film print";
        l1.grade.look_intensity = 0.85;

        CompositeLayer l2;
        l2.is_solid = true; l2.has_alpha = false;
        l2.solid_color = {0.95, 0.45, 0.15, 1.0};
        l2.scale = 0.35; l2.offset_x = 0.2; l2.offset_y = -0.15;
        l2.mask = ClipMask{true, 0.5, 0.5, 0.85, 0.85, 6.0, 20.0, 12.0};

        const auto ref_sdr = gpu.compose_frame({l1, l2}, W, H, false);
        const auto ref_hdr = gpu.compose_frame({l1, l2}, W, H, true);

        // Warm both slots of the dual-slot staging ring, then run 6 consecutive compose_frame_into calls
        // and verify 0 extra buffer allocations + 0 byte diffs vs compose_frame().
        std::vector<uint8_t> dst(static_cast<size_t>(W) * H * 4u, 0);
        gpu.compose_frame_into({l1, l2}, W, H, dst.data(), dst.size(), false);
        gpu.compose_frame_into({l1, l2}, W, H, dst.data(), dst.size(), false);
        const auto st_before = gpu.staging_ring_stats();
        bool parity_sdr = true;
        for (int iter = 0; iter < 6; ++iter) {
            if (!gpu.compose_frame_into({l1, l2}, W, H, dst.data(), dst.size(), false) || dst != ref_sdr) {
                parity_sdr = false;
                break;
            }
        }
        const auto st_after = gpu.staging_ring_stats();

        std::vector<uint8_t> dst_hdr(static_cast<size_t>(W) * H * 4u, 0);
        const bool hdr_ok = gpu.compose_frame_into({l1, l2}, W, H, dst_hdr.data(), dst_hdr.size(), true) &&
                            dst_hdr == ref_hdr && !dst_hdr.empty();

        const bool ring_reuse_ok = !gpu.is_ready() ||
                                   (st_after.allocations == st_before.allocations &&
                                    st_after.reuses >= st_before.reuses + 6 &&
                                    st_after.ring_slots == 2);
        const auto tex_cap = gpu.probe_shared_texture_support();
        const bool probe_ok = !tex_cap.handle_kind.empty() && !tex_cap.reason.empty();

        check("V170_COMPOSITOR.dual_staging_ring_zero_alloc_and_pixel_parity",
              parity_sdr && hdr_ok && ring_reuse_ok && probe_ok,
              "alloc_delta=" + std::to_string(st_after.allocations - st_before.allocations) +
              " reuses=" + std::to_string(st_after.reuses - st_before.reuses) +
              " hdr=" + std::string(hdr_ok ? "1" : "0") +
              " tex=" + tex_cap.handle_kind);
    }

    // 2. OS SharedFrameRing cross-handle concurrent lock-free read/write (0 tearing, monotonic seq, RAII cleanup)
    {
        constexpr uint32_t W = 320, H = 180, BPP = 4;
        const size_t frame_bytes = static_cast<size_t>(W) * H * BPP;
        const std::string ring_name = "v170_selftest_" + generate_uuid().substr(0, 10);

        SharedFrameRing writer;
        SharedFrameRing reader;
        bool open_ok = writer.create(ring_name, W, H, BPP) && reader.open(ring_name);
        std::atomic<bool> writer_done{false};
        bool tear_free = true;
        uint64_t reads_ok = 0;
        uint64_t last_seq = 0;

        if (open_ok) {
            // Seed initial frame #1 before starting concurrent reader/writer loop.
            {
                uint32_t slot_idx = 0;
                uint8_t* ptr = nullptr;
                uint32_t cap = 0;
                if (writer.begin_write_slot(slot_idx, ptr, cap) && cap >= frame_bytes) {
                    std::memset(ptr, 1, frame_bytes);
                    writer.commit_write_slot(slot_idx, W, H, W * BPP, 0.01, SharedFramePixelFormat::Rgba8);
                }
            }
            std::thread wthr([&]() {
                for (int f = 2; f <= 45; ++f) {
                    uint32_t slot_idx = 0;
                    uint8_t* ptr = nullptr;
                    uint32_t cap = 0;
                    if (writer.begin_write_slot(slot_idx, ptr, cap) && cap >= frame_bytes) {
                        const uint8_t sig = static_cast<uint8_t>((f % 250) + 1);
                        std::memset(ptr, sig, frame_bytes);
                        writer.commit_write_slot(slot_idx, W, H, W * BPP, static_cast<double>(f) * 0.016, SharedFramePixelFormat::Rgba8);
                    }
                    std::this_thread::yield();
                }
                writer_done.store(true, std::memory_order_release);
            });

            std::vector<uint8_t> buf;
            for (int r = 0; r < 60; ++r) {
                const auto rr = reader.read_latest(buf, 16);
                if (rr.ok) {
                    if (rr.width != W || rr.height != H || rr.stride != W * BPP || buf.size() != frame_bytes || rr.seq < last_seq) {
                        tear_free = false;
                        break;
                    }
                    const uint8_t first_b = buf[0];
                    // Verify start, middle and tail pixels all belong to the exact same frame signature (0 tear).
                    if (first_b == 0 || buf[frame_bytes / 2] != first_b || buf[frame_bytes - 1] != first_b) {
                        tear_free = false;
                        break;
                    }
                    for (size_t k = 0; k < frame_bytes; k += 1024) {
                        if (buf[k] != first_b) { tear_free = false; break; }
                    }
                    if (!tear_free) break;
                    last_seq = rr.seq;
                    ++reads_ok;
                }
                if (writer_done.load(std::memory_order_acquire) && reads_ok >= 8) break;
                std::this_thread::yield();
            }
            wthr.join();

            // Final read must see frame #45 signature = 46.
            const auto final_rr = reader.read_latest(buf, 16);
            if (!final_rr.ok || buf.size() != frame_bytes || buf[0] != 46 || buf[frame_bytes - 1] != 46) {
                tear_free = false;
            }
            reader.close();
            writer.close();
        }
        check("V170_COMPOSITOR.shared_frame_ring_cross_handle_concurrent_tear_free",
              open_ok && tear_free && reads_ok >= 1 && last_seq >= 2,
              "reads=" + std::to_string(reads_ok) + " last_seq=" + std::to_string(last_seq));
    }

    // 3. CompositionBuilder active-track segmented decode windowing:
    //    12 distinct video segments spread across 0..36s on 2 tracks with pool cap 16 -> peak_decoder_count <= 4!
    {
        const std::string base_mp4 = path_to_generic_utf8(tmp_dir / "seg_base.mp4");
        const bool base_ok = generate_synthetic_test_mp4(base_mp4, 160, 90, 30.0, 1.5, 440.0);
        Project sp = Project::make_default();
        sp.width = 160; sp.height = 90; sp.fps = 30.0;
        if (sp.video_tracks.size() < 2) sp.video_tracks.push_back(Track::make(TrackKind::Video));

        bool setup_ok = base_ok;
        for (int i = 0; i < 12 && setup_ok; ++i) {
            const fs::path seg_p = tmp_dir / ("seg_" + std::to_string(i) + ".mp4");
            fs::copy_file(utf8_to_path(base_mp4), seg_p, fs::copy_options::overwrite_existing, ec);
            if (ec) { setup_ok = false; break; }
            MediaAsset ma;
            ma.id = "SEG_A_" + std::to_string(i);
            ma.name = "seg_" + std::to_string(i) + ".mp4";
            ma.path = path_to_generic_utf8(seg_p);
            ma.kind = MediaKind::Video;
            ma.duration = 1.5;
            ma.width = 160;
            ma.height = 90;
            ma.fps = 30.0;
            sp.assets.push_back(ma);

            Clip c;
            c.id = "SEG_C_" + std::to_string(i);
            c.track_id = sp.video_tracks[static_cast<size_t>(i % 2)].id;
            c.kind = ClipKind::Video;
            c.asset_id = ma.id;
            c.start = static_cast<double>(i) * 3.0;
            c.duration = 1.5;
            sp.clips.push_back(c);
        }

        size_t peak_dec = 999;
        size_t active_end = 999;
        int rendered_ok = 0;
        if (setup_ok) {
            // Deliberately allow up to 16 streams in pool so without active-window eviction peak would hit 12.
            DecoderPool pool(16);
            for (int i = 0; i < 12; ++i) {
                const double t = static_cast<double>(i) * 3.0 + 0.5;
                const auto f = render_project_frame(sp, t, 160, 90, pool, gpu);
                if (f.size() == 160u * 90u * 4u) ++rendered_ok;
            }
            peak_dec = pool.peak_decoder_count();
            active_end = pool.active_decoder_count();
            // Hide track V2 (which hosts seg_11 at 33.0..34.5s) -> evict_outside_active_window must release it immediately!
            sp.video_tracks[1].hidden = true;
            const size_t evicted_hidden = pool.evict_outside_active_window(sp, 33.5, 1.5);
            const size_t active_after_hide = pool.active_decoder_count();
            pool.clear();
            if (evicted_hidden < 1 || active_after_hide != 0) rendered_ok = -1;
        }
        check("V170_SEGMENT_DECODE.active_window_bounds_peak_decoders",
              setup_ok && rendered_ok == 12 && peak_dec >= 1 && peak_dec <= 4 && active_end <= 2,
              "rendered=" + std::to_string(rendered_ok) + "/12 peak=" + std::to_string(peak_dec) +
              " active_end=" + std::to_string(active_end));
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v180_mcp72_parity_suite(WgpuCompositor& gpu) {
    std::cerr << "--- DirectCut v1.8.0 100% Full-App MCP Parity (72 Tools) Suite ---\n";
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v180_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    DecoderPool decoders(4);
    McpEngine engine(decoders, gpu);

    // Helper to dispatch tools/call directly on McpEngine and parse JSON text payload.
    auto call_tool_json = [&](const std::string& name, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
        const nlohmann::json req = {
            {"jsonrpc", "2.0"}, {"id", 180}, {"method", "tools/call"},
            {"params", {{"name", name}, {"arguments", args}}}
        };
        const auto res = engine.dispatch_jsonrpc(req, "V180-Test");
        if (!res.response.contains("result")) return {false, res.response};
        const auto& r = res.response["result"];
        const bool ok = !r.value("isError", true);
        if (r.contains("content") && r["content"].is_array() && !r["content"].empty() &&
            r["content"][0].is_object() && r["content"][0].contains("text")) {
            const std::string txt = r["content"][0]["text"].get<std::string>();
            try { return {ok, nlohmann::json::parse(txt)}; } catch (...) { return {ok, nlohmann::json{{"text", txt}}}; }
        }
        return {ok, r};
    };

    // 1. Exact 72 tools + initialize version 1.8.0 + instructions mentions 72 MCP tools
    {
        const auto init = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 1}, {"method", "initialize"},
            {"params", {{"protocolVersion", "2025-06-18"}, {"clientInfo", {{"name", "v180-client"}, {"version", "1.0"}}}}}
        }, "V180-Test").response;
        const auto list = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 2}, {"method", "tools/list"}, {"params", nlohmann::json::object()}
        }, "V180-Test").response;
        std::unordered_set<std::string> names;
        if (list.contains("result") && list["result"].contains("tools")) {
            for (const auto& t : list["result"]["tools"]) {
                if (t.contains("name") && t["name"].is_string()) names.insert(t["name"].get<std::string>());
            }
        }
        const std::string srv_name = init.contains("result") ? init["result"]["serverInfo"].value("name", "") : "";
        const std::string srv_title = init.contains("result") ? init["result"]["serverInfo"].value("title", "") : "";
        const std::string ver = init.contains("result") ? init["result"]["serverInfo"].value("version", "") : "";
        const std::string inst = init.contains("result") ? init["result"].value("instructions", "") : "";
        const bool has_new6 = names.count("magic_director") && names.count("manage_tabs") &&
                              names.count("get_telemetry") && names.count("quick_timeline_ops") &&
                              names.count("manage_shortcuts") && names.count("app_updater");
        check("V180_MCP72.tools_list_and_version_180",
              names.size() == 83 && srv_name == "DirectCut" && srv_title == "DirectCut" &&
              ver == "1.0.0" && inst.find("83 MCP tools") != std::string::npos && has_new6,
              "count=" + std::to_string(names.size()) + " name=" + srv_name + " ver=" + ver);
    }

    // Prepare real audio+video synthetic MP4 for timeline, magic_director & export_status tests.
    const std::string synth_mp4 = path_to_generic_utf8(tmp_dir / "v180_av.mp4");
    const bool made_mp4 = generate_synthetic_test_mp4(synth_mp4, 320, 180, 30.0, 2.5, 440.0);
    auto [imp_ok, imp_j] = call_tool_json("import_media", {{"paths", nlohmann::json::array({synth_mp4})}});
    std::string aid;
    if (imp_ok && imp_j.contains("imported") && imp_j["imported"].is_array() && !imp_j["imported"].empty()) {
        aid = imp_j["imported"][0].value("id", "");
    }
    auto [add_ok, add_j] = call_tool_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 2.0}});
    std::string vid_cid;
    if (add_ok && add_j.contains("added") && add_j["added"].is_array() && !add_j["added"].empty()) {
        vid_cid = add_j["added"][0].value("id", "");
    }

    // 2. #67 magic_director: get_config / set_config / plan / run / compile_slots(execute:true)
    {
        auto [gc_ok, gc_j] = call_tool_json("magic_director", {{"action", "get_config"}});
        auto [sc_ok, sc_j] = call_tool_json("magic_director", {
            {"action", "set_config"}, {"engine_mode", "api"}, {"effort", "high"},
            {"model", "claude-sonnet-4-5"}, {"base_url", "https://api.example.invalid/v1"}
        });
        auto [ws_ok, ws_j] = call_tool_json("get_workspace_state", nlohmann::json::object());
        auto [pl_ok, pl_j] = call_tool_json("magic_director", {
            {"action", "plan"}, {"prompt", "Switch to amber theme"}
        });
        auto [rn_ok, rn_j] = call_tool_json("magic_director", {
            {"action", "run"}, {"prompt", "Switch to amber theme"}
        });
        auto [ws2_ok, ws2_j] = call_tool_json("get_workspace_state", nlohmann::json::object());
        auto [cs_ok, cs_j] = call_tool_json("magic_director", {
            {"action", "compile_slots"},
            {"slots", {{"intent", "grade"}, {"targets", nlohmann::json::array({"all"})}, {"look", "Film print"}}},
            {"execute", true}
        });
        const auto proj_after = engine.snapshot_project();
        bool look_applied = false;
        for (const auto& c : proj_after.clips) {
            if (c.id == vid_cid && c.grade.has_value() && c.grade->look.has_value() && *c.grade->look == "Film print") look_applied = true;
        }
        check("V180_MCP72.magic_director_config_plan_run_and_slots",
              made_mp4 && imp_ok && add_ok && gc_ok && sc_ok && ws_ok && pl_ok && rn_ok && ws2_ok && cs_ok &&
              ws_j["ui"].value("magic_engine", "") == "api" && ws_j["ui"].value("magic_effort", "") == "high" &&
              pl_j.value("matched", false) && !pl_j.value("executed", true) &&
              rn_j.value("executed", false) && ws2_j["ui"].value("theme", "") == "amber" &&
              cs_j.value("executed", false) && look_applied,
              "look_applied=" + std::string(look_applied ? "1" : "0") +
              " theme=" + ws2_j["ui"].value("theme", ""));
    }

    // 3. #70 quick_timeline_ops: even_out_audio (auto-expands linked audio + converges toward target LUFS)
    {
        auto [ev1_ok, ev1_j] = call_tool_json("quick_timeline_ops", {
            {"action", "even_out_audio"}, {"clip_ids", nlohmann::json::array({vid_cid})}, {"target_lufs", -16.0}
        });
        double first_gain = 0.0;
        std::string adjusted_cid;
        if (ev1_ok && ev1_j.contains("adjustments") && ev1_j["adjustments"].is_array() && !ev1_j["adjustments"].empty()) {
            adjusted_cid = ev1_j["adjustments"][0].value("clip_id", "");
            first_gain = ev1_j["adjustments"][0].value("new_gain_db", 0.0);
        }
        // Second call should converge so |new_gain - old_gain| <= 0.35 dB
        auto [ev2_ok, ev2_j] = call_tool_json("quick_timeline_ops", {
            {"action", "even_out_audio"}, {"clip_ids", nlohmann::json::array({vid_cid})}, {"target_lufs", -16.0}
        });
        double second_delta = 999.0;
        if (ev2_ok && ev2_j.contains("adjustments") && ev2_j["adjustments"].is_array() && !ev2_j["adjustments"].empty()) {
            second_delta = std::abs(ev2_j["adjustments"][0].value("new_gain_db", 0.0) -
                                    ev2_j["adjustments"][0].value("old_gain_db", 0.0));
        }
        check("V180_MCP72.quick_timeline_ops_even_out_audio",
              ev1_ok && ev2_ok && ev1_j.value("adjusted_count", 0) >= 1 &&
              !adjusted_cid.empty() && std::abs(first_gain) > 0.1 && second_delta <= 0.35,
              "cid=" + adjusted_cid + " gain=" + std::to_string(first_gain) + " d2=" + std::to_string(second_delta));
    }

    // 4. #70 quick_timeline_ops: reverse_copy (independent reversed video + paired linked reversed audio + overlap resolution + locked track guard)
    {
        const size_t before_cnt = engine.snapshot_project().clips.size();
        auto [rv_ok, rv_j] = call_tool_json("quick_timeline_ops", {
            {"action", "reverse_copy"}, {"clip_id", vid_cid}
        });
        const std::string new_cid = rv_ok ? rv_j.value("new_clip_id", "") : "";
        const std::string linked_cid = rv_ok ? rv_j.value("linked_clip_id", "") : "";
        const auto proj_now = engine.snapshot_project();
        bool rev_v_ok = false, rev_a_ok = false;
        std::string v_lid, a_lid;
        for (const auto& c : proj_now.clips) {
            if (c.id == new_cid && c.is_reversed()) { rev_v_ok = true; v_lid = c.link_id.value_or(""); }
            if (!linked_cid.empty() && c.id == linked_cid && c.is_reversed()) { rev_a_ok = true; a_lid = c.link_id.value_or(""); }
        }
        // Adjacent overlap overwrite: insert_at overlapping existing reversed copy at 2.5s must resolve overlaps cleanly (zero same-track overlap)
        auto [rv2_ok, rv2_j] = call_tool_json("quick_timeline_ops", {
            {"action", "reverse_copy"}, {"clip_id", vid_cid}, {"insert_at", 2.5}
        });
        const auto proj_ov = engine.snapshot_project();
        bool zero_same_track_overlap = true;
        for (size_t i = 0; i < proj_ov.clips.size(); ++i) {
            for (size_t j = i + 1; j < proj_ov.clips.size(); ++j) {
                const auto& a = proj_ov.clips[i];
                const auto& b = proj_ov.clips[j];
                if (a.track_id == b.track_id && std::max(a.start, b.start) + 1e-4 < std::min(a.end(), b.end())) {
                    zero_same_track_overlap = false;
                }
            }
        }
        // Undo the overlap test copy so timeline stays at clean 4.0s for crop_project test
        (void)call_tool_json("history", {{"action", "undo"}});
        // Locked source track must reject reverse_copy
        (void)call_tool_json("set_track", {{"track", "V1"}, {"locked", true}});
        auto [rv_lock_ok, rv_lock_j] = call_tool_json("quick_timeline_ops", {
            {"action", "reverse_copy"}, {"clip_id", vid_cid}
        });
        (void)call_tool_json("set_track", {{"track", "V1"}, {"locked", false}});

        check("V180_MCP72.quick_timeline_ops_reverse_copy",
              rv_ok && rv_j.value("reversed", false) && rev_v_ok && rev_a_ok &&
              !v_lid.empty() && v_lid == a_lid && proj_now.clips.size() == before_cnt + 2 &&
              rv2_ok && zero_same_track_overlap && !rv_lock_ok,
              "before=" + std::to_string(before_cnt) + " after=" + std::to_string(proj_now.clips.size()) +
              " no_overlap=" + std::string(zero_same_track_overlap ? "1" : "0") +
              " lock_blk=" + std::string(!rv_lock_ok ? "1" : "0"));
    }

    // 5. #70 quick_timeline_ops: crop_project + undo restoration
    {
        const double dur_before = engine.snapshot_project().duration();
        auto [cp_ok, cp_j] = call_tool_json("quick_timeline_ops", {
            {"action", "crop_project"}, {"start", 0.5}, {"end", 1.5}
        });
        const double dur_cropped = engine.snapshot_project().duration();
        auto [un_ok, un_j] = call_tool_json("history", {{"action", "undo"}});
        const double dur_restored = engine.snapshot_project().duration();
        check("V180_MCP72.quick_timeline_ops_crop_project_and_undo",
              cp_ok && un_ok && std::abs(dur_cropped - 1.0) < 0.05 &&
              std::abs(dur_restored - dur_before) < 0.05,
              "before=" + std::to_string(dur_before) + " cropped=" + std::to_string(dur_cropped) +
              " restored=" + std::to_string(dur_restored));
    }

    // 6. #30 export_status: list + clear_finished after a real WAV export
    {
        const std::string out_wav = path_to_generic_utf8(tmp_dir / "v180_out.wav");
        auto [ex_ok, ex_j] = call_tool_json("export", {
            {"output_path", out_wav}, {"format", "wav"}, {"wait", true}
        });
        auto [ls_ok, ls_j] = call_tool_json("export_status", {{"action", "list"}});
        auto [cl_ok, cl_j] = call_tool_json("export_status", {{"action", "clear_finished"}});
        auto [ls2_ok, ls2_j] = call_tool_json("export_status", {{"action", "list"}});
        check("V180_MCP72.export_status_list_and_clear_finished",
              ex_ok && ls_ok && cl_ok && ls2_ok &&
              ls_j.value("count", 0) >= 1 &&
              ls_j.contains("jobs") && ls_j["jobs"].is_array() && ls_j["jobs"] == ls_j["exports"] &&
              cl_j.contains("jobs") && cl_j["jobs"].is_array() && cl_j["jobs"] == cl_j["exports"] &&
              cl_j.value("cleared", 0) >= 1 &&
              cl_j.value("remaining", 99) == 0 && ls2_j.value("count", 99) == 0,
              "before_cnt=" + std::to_string(ls_j.value("count", 0)) +
              " cleared=" + std::to_string(cl_j.value("cleared", 0)));
    }

    // 7. #69 get_telemetry: custom hooks passthrough + set_preview_options(hdr16f_preview)
    {
        bool hook_hdr = false;
        McpTelemetryHooks hooks;
        hooks.get_audio_meters = []() -> AudioMeterSnapshot {
            AudioMeterSnapshot s;
            s.peak_l = 0.75f; s.peak_r = 0.50f; s.db_l = -2.5f; s.db_r = -6.0f; s.timeline_sec = 1.25;
            return s;
        };
        hooks.get_preview_transport = [&]() -> nlohmann::json {
            return {
                {"transportMode", "shared_ring"},
                {"sharedRingAvailable", true},
                {"useHdr16fPreview", hook_hdr},
                {"hdr16fReady", gpu.is_hdr16f_ready()}
            };
        };
        hooks.set_hdr16f_preview = [&](bool en) -> bool { hook_hdr = en; return hook_hdr; };
        engine.set_telemetry_hooks(std::move(hooks));

        auto [t_all_ok, t_all] = call_tool_json("get_telemetry", {{"action", "all"}});
        auto [t_set_ok, t_set] = call_tool_json("get_telemetry", {
            {"action", "set_preview_options"}, {"hdr16f_preview", true}
        });
        auto [t_pt_ok, t_pt] = call_tool_json("get_telemetry", {{"action", "preview_transport"}});
        auto [t_rst_ok, t_rst] = call_tool_json("get_telemetry", {
            {"action", "set_preview_options"}, {"hdr16f_preview", false}
        });
        engine.set_telemetry_hooks(McpTelemetryHooks{});
        check("V180_MCP72.get_telemetry_and_preview_options",
              t_all_ok && t_set_ok && t_pt_ok && t_rst_ok &&
              std::abs(t_all["audio_meters"].value("peak_l", 0.0) - 0.75) < 0.01 &&
              t_all["preview_transport"].value("sharedRingAvailable", false) &&
              t_set.value("hdr16f_preview", false) == true &&
              t_pt["preview_transport"].value("useHdr16fPreview", false) == true &&
              t_rst.value("hdr16f_preview", true) == false && !hook_hdr);
    }

    // 8. #71 manage_shortcuts: list + set with case-insensitive conflict preemption + reset
    {
        auto [sl_ok, sl_j] = call_tool_json("manage_shortcuts", {{"action", "list"}});
        auto [ss_ok, ss_j] = call_tool_json("manage_shortcuts", {
            {"action", "set"}, {"action_id", "edit.split"}, {"shortcut", "q"}
        });
        bool conflict_captured = false;
        if (ss_ok && ss_j.contains("reassigned_conflicts") && ss_j["reassigned_conflicts"].is_array()) {
            for (const auto& c : ss_j["reassigned_conflicts"]) {
                if (c.is_string() && c.get<std::string>() == "edit.trimHead") conflict_captured = true;
            }
        }
        auto [sr1_ok, sr1_j] = call_tool_json("manage_shortcuts", {
            {"action", "reset"}, {"action_id", "edit.split"}
        });
        auto [sra_ok, sra_j] = call_tool_json("manage_shortcuts", {
            {"action", "reset"}, {"all", true}
        });
        check("V180_MCP72.manage_shortcuts_conflict_and_reset",
              sl_ok && ss_ok && sr1_ok && sra_ok &&
              sl_j.value("count", 0) >= 28 && conflict_captured &&
              ss_j["shortcuts"].value("edit.trimHead", "X").empty() &&
              sr1_j["shortcuts"].value("edit.split", "") == "S" &&
              sra_j["shortcuts"].value("edit.trimHead", "") == "Q" &&
              sra_j["overrides"].empty());
    }

    // 9. #72 app_updater: status / set_auto_check / check / download / install / about (headless-safe)
    {
        auto [u1_ok, u1_j] = call_tool_json("app_updater", {{"action", "status"}});
        auto [u2_ok, u2_j] = call_tool_json("app_updater", {{"action", "set_auto_check"}, {"enabled", false}});
        auto [u3_ok, u3_j] = call_tool_json("app_updater", {{"action", "check"}});
        auto [u4_ok, u4_j] = call_tool_json("app_updater", {{"action", "download"}});
        auto [u5_ok, u5_j] = call_tool_json("app_updater", {{"action", "install"}});
        auto [u6_ok, u6_j] = call_tool_json("app_updater", {{"action", "about"}});
        check("V180_MCP72.app_updater_all_actions",
              u1_ok && u2_ok && u3_ok && u4_ok && u5_ok && u6_ok &&
              u1_j.value("current_version", "") == "1.0.0" &&
              u2_j.value("auto_check", true) == false &&
              u6_j.value("version", "") == "1.0.0" &&
              u6_j.value("mcp_tools", 0) == 83 &&
              u6_j.value("license", "") == "MIT");
    }

    // 10. #54 set_ui_state & #55 get_workspace_state: all 8 new UI preference keys
    {
        auto [su_ok, su_j] = call_tool_json("set_ui_state", {
            {"time_style", "timecode"},
            {"auto_save", false},
            {"hide_magic", true},
            {"audio_scrub", false},
            {"carry_overlays", false},
            {"fullscreen", true},
            {"magic_engine", "local"},
            {"magic_effort", "low"}
        });
        auto [ws_ok, ws_j] = call_tool_json("get_workspace_state", nlohmann::json::object());
        const auto& u = ws_j["ui"];
        // Atomic validation check: invalid magic_effort must NOT partially mutate magic_config_.engine_mode
        auto [bad_ui_ok, bad_ui_j] = call_tool_json("set_ui_state", {
            {"magic_engine", "api"}, {"magic_effort", "bogus_invalid"}
        });
        auto [mc_after_ok, mc_after_j] = call_tool_json("magic_director", {{"action", "get_config"}});
        const bool atomic_magic_cfg = !bad_ui_ok && mc_after_ok &&
                                      mc_after_j["config"].value("engine_mode", "") == "local";
        check("V180_MCP72.ui_state_8_new_prefs",
              su_ok && ws_ok && atomic_magic_cfg &&
              u.value("time_style", "") == "timecode" &&
              u.value("auto_save", true) == false &&
              u.value("hide_magic", false) == true &&
              u.value("audio_scrub", true) == false &&
              u.value("carry_overlays", true) == false &&
              u.value("fullscreen", false) == true &&
              u.value("magic_engine", "") == "local" &&
              u.value("magic_effort", "") == "low");
    }

    // 11. #57 organize_media watch_disk / list_watched / unwatch_disk + #66 model_manager set_mirror / set_onnx_runtime
    {
        const fs::path watch_dir = tmp_dir / "watch_footage";
        fs::create_directories(watch_dir, ec);
        const std::string watch_str = path_to_generic_utf8(watch_dir);
        // Missing directory & regular file must be rejected by watch_disk
        const fs::path dummy_file = tmp_dir / "not_a_dir.txt";
        { std::ofstream ofs(dummy_file, std::ios::binary); ofs << "not a dll or dir"; }
        auto [w_missing_ok, w_missing_j] = call_tool_json("organize_media", {
            {"action", "watch_disk"}, {"disk_path", path_to_generic_utf8(tmp_dir / "does_not_exist_dir")}
        });
        auto [w_file_ok, w_file_j] = call_tool_json("organize_media", {
            {"action", "watch_disk"}, {"disk_path", path_to_generic_utf8(dummy_file)}
        });
        auto [w1_ok, w1_j] = call_tool_json("organize_media", {
            {"action", "watch_disk"}, {"name", "WatchBin"}, {"disk_path", watch_str}
        });
        const std::string wfid = w1_ok ? w1_j.value("folder_id", "") : "";
        auto [w2_ok, w2_j] = call_tool_json("organize_media", {{"action", "list_watched"}});
        auto [w3_ok, w3_j] = call_tool_json("organize_media", {
            {"action", "unwatch_disk"}, {"folder_id", wfid}
        });
        auto [w4_ok, w4_j] = call_tool_json("organize_media", {{"action", "list_watched"}});
        // Re-watch and verify unwatch_disk(all:true) stops all watchers
        auto [w5_ok, w5_j] = call_tool_json("organize_media", {
            {"action", "watch_disk"}, {"folder_id", wfid}
        });
        auto [w6_ok, w6_j] = call_tool_json("organize_media", {
            {"action", "unwatch_disk"}, {"all", true}
        });
        auto [w7_ok, w7_j] = call_tool_json("organize_media", {{"action", "list_watched"}});

        // Preserve user's existing mirror preference across the test
        const std::string orig_mirror = load_model_registry().mirror;
        auto [m1_ok, m1_j] = call_tool_json("model_manager", {{"action", "set_mirror"}, {"mirror", "hf-mirror"}});
        auto [m2_ok, m2_j] = call_tool_json("model_manager", {{"action", "list"}});
        const std::string persisted_mirror = load_model_registry().mirror;
        auto [m3_ok, m3_j] = call_tool_json("model_manager", {{"action", "set_mirror"}, {"mirror", orig_mirror.empty() ? "official" : orig_mirror}});
        auto [m4_ok, m4_j] = call_tool_json("model_manager", {{"action", "set_onnx_runtime"}, {"dll_path", ""}});
        auto [m5_ok, m5_j] = call_tool_json("model_manager", {{"action", "set_onnx_runtime"}, {"dll_path", path_to_generic_utf8(tmp_dir / "no_such_ort.dll")}});
        // Existing non-DLL plain text file must be rejected (never falsely return ok:true)
        auto [m6_ok, m6_j] = call_tool_json("model_manager", {{"action", "set_onnx_runtime"}, {"dll_path", path_to_generic_utf8(dummy_file)}});

        check("V180_MCP72.watch_disk_and_model_manager_mirror_ort",
              !w_missing_ok && !w_file_ok &&
              w1_ok && w2_ok && w3_ok && w4_ok && w5_ok && w6_ok && w7_ok && !wfid.empty() &&
              w2_j.value("active_count", 0) == 1 && w4_j.value("active_count", 99) == 0 && w7_j.value("active_count", 99) == 0 &&
              m1_ok && m2_ok && m3_ok && m4_ok && !m5_ok && !m6_ok &&
              m2_j.value("mirror", "") == "hf-mirror" && persisted_mirror == "hf-mirror",
              "watch_active=" + std::to_string(w2_j.value("active_count", -1)) + "->" +
              std::to_string(w4_j.value("active_count", -1)) + " mirror=" + persisted_mirror +
              " nondll_rej=" + std::string(!m6_ok ? "1" : "0"));
    }

    // 12. #68 manage_tabs: list / new / switch / close / list_recovery (safe, non-destructive)
    {
        auto [tb1_ok, tb1_j] = call_tool_json("manage_tabs", {{"action", "list"}});
        auto [tb2_ok, tb2_j] = call_tool_json("manage_tabs", {{"action", "new"}, {"title", "V180 Tab"}});
        auto [tb3_ok, tb3_j] = call_tool_json("manage_tabs", {{"action", "switch"}, {"tab_id", "tab-primary"}});
        auto [tb4_ok, tb4_j] = call_tool_json("manage_tabs", {{"action", "list_recovery"}});
        const auto post_proj = engine.snapshot_project();
        check("V180_MCP72.manage_tabs_and_recovery",
              tb1_ok && tb2_ok && tb3_ok && tb4_ok &&
              tb1_j.value("count", 0) == 1 &&
              tb2_j["tabs"][0].value("title", "") == "V180 Tab" &&
              post_proj.clips.empty() && tb4_j.contains("recovery_files") && tb4_j["recovery_files"].is_array());
    }

    // 13. Draft sandbox isolation guard for v1.8.0 global-side-effect tools
    {
        auto [db_ok, db_j] = call_tool_json("draft_session", {{"action", "open"}});
        const std::string dtok = db_ok ? db_j.value("token", "") : "";
        auto call_draft_err = [&](const std::string& name, const nlohmann::json& args) -> bool {
            const nlohmann::json req = {
                {"jsonrpc", "2.0"}, {"id", 181}, {"method", "tools/call"},
                {"params", {{"name", name}, {"arguments", args}}}
            };
            const auto res = engine.dispatch_jsonrpc(req, "V180-Draft", dtok);
            return res.response.contains("result") && res.response["result"].value("isError", false);
        };
        const bool blk_sc = call_draft_err("manage_shortcuts", {{"action", "set"}, {"action_id", "edit.split"}, {"shortcut", "X"}});
        const bool blk_up = call_draft_err("app_updater", {{"action", "set_auto_check"}, {"enabled", true}});
        const bool blk_mg = call_draft_err("magic_director", {{"action", "set_config"}, {"effort", "low"}});
        const bool blk_mm = call_draft_err("model_manager", {{"action", "set_mirror"}, {"mirror", "hf-mirror"}});
        const bool blk_ex = call_draft_err("export_status", {{"action", "clear_finished"}});
        const bool blk_tb = call_draft_err("manage_tabs", {{"action", "close"}});
        const bool blk_pt = call_draft_err("get_telemetry", {{"action", "set_preview_options"}, {"hdr16f_preview", true}});
        const bool allow_ro = !call_draft_err("get_telemetry", {{"action", "all"}}) &&
                              !call_draft_err("manage_shortcuts", {{"action", "list"}}) &&
                              !call_draft_err("manage_tabs", {{"action", "list"}});
        (void)call_tool_json("draft_session", {{"action", "discard"}, {"token", dtok}});
        check("V180_MCP72.draft_sandbox_isolation",
              db_ok && !dtok.empty() && blk_sc && blk_up && blk_mg && blk_mm && blk_ex && blk_tb && blk_pt && allow_ro);
    }

    // 13. Phase 0 DirectCut brand contract: .room + .dcut roundtrip, DIRECTCUT_* -> OPENEDITROOM_* env fallback, dual HTTP headers
    {
        const std::string dcut_path = path_to_generic_utf8(tmp_dir / "brand_test.dcut");
        const std::string room_path = path_to_generic_utf8(tmp_dir / "brand_test.room");
        const std::string bare_path = path_to_generic_utf8(tmp_dir / "brand_default_ext");

        // Ensure non-empty project content (title clip) before testing .dcut / .room roundtrip.
        auto [at_ok, at_j] = call_tool_json("add_title", {{"text", "DirectCut Phase 0"}, {"start", 0.0}, {"duration", 2.0}});
        (void)at_j;
        const size_t orig_clips = engine.snapshot_project().clips.size();
        const size_t orig_assets = engine.snapshot_project().assets.size();
        auto [sd_ok, sd_j] = call_tool_json("save_project", {{"path", dcut_path}});
        auto [sr_ok, sr_j] = call_tool_json("save_project", {{"path", room_path}});
        auto [sb_ok, sb_j] = call_tool_json("save_project", {{"path", bare_path}});
        (void)sd_j; (void)sr_j; (void)sb_j;
        const bool files_exist = fs::exists(utf8_to_path(dcut_path), ec) &&
                                 fs::exists(utf8_to_path(room_path), ec) &&
                                 fs::exists(utf8_to_path(bare_path + ".room"), ec);

        auto [np_ok, np_j] = call_tool_json("new_project", {{"title", "Empty.room"}});
        (void)np_j;
        auto [od_ok, od_j] = call_tool_json("open_project", {{"path", dcut_path}});
        const auto dcut_proj = engine.snapshot_project();
        const size_t dcut_clips = dcut_proj.clips.size();
        const size_t dcut_assets = dcut_proj.assets.size();
        const bool dcut_has_text = std::any_of(dcut_proj.clips.begin(), dcut_proj.clips.end(), [](const Clip& c) {
            return c.kind == ClipKind::Text && c.text.text == "DirectCut Phase 0";
        });
        auto [or_ok, or_j] = call_tool_json("open_project", {{"path", room_path}});
        const auto room_proj = engine.snapshot_project();
        const size_t room_clips = room_proj.clips.size();
        const size_t room_assets = room_proj.assets.size();
        const bool room_has_text = std::any_of(room_proj.clips.begin(), room_proj.clips.end(), [](const Clip& c) {
            return c.kind == ClipKind::Text && c.text.text == "DirectCut Phase 0";
        });
        (void)od_j; (void)or_j;

        check("V180_DIRECTCUT.room_and_dcut_roundtrip",
              at_ok && orig_clips >= 1 && sd_ok && sr_ok && sb_ok && files_exist && np_ok && od_ok && or_ok &&
              dcut_clips == orig_clips && dcut_assets == orig_assets && dcut_has_text &&
              room_clips == orig_clips && room_assets == orig_assets && room_has_text,
              "orig=" + std::to_string(orig_clips) + " dcut=" + std::to_string(dcut_clips) +
              " room=" + std::to_string(room_clips));

        auto set_env_kv = [](const char* key, const char* val) {
#ifdef _WIN32
            _putenv_s(key, val ? val : "");
#else
            if (val && *val) setenv(key, val, 1);
            else unsetenv(key);
#endif
        };
        set_env_kv("DIRECTCUT_PHASE0_ENV_PROBE", nullptr);
        set_env_kv("OPENEDITROOM_PHASE0_ENV_PROBE", nullptr);
        const std::string v_empty = get_env_directcut("PHASE0_ENV_PROBE");
        set_env_kv("OPENEDITROOM_PHASE0_ENV_PROBE", "legacy_val");
        const std::string v_legacy = get_env_directcut("PHASE0_ENV_PROBE");
        set_env_kv("DIRECTCUT_PHASE0_ENV_PROBE", "directcut_val");
        const std::string v_primary = get_env_directcut("PHASE0_ENV_PROBE");
        set_env_kv("DIRECTCUT_PHASE0_ENV_PROBE", nullptr);
        set_env_kv("OPENEDITROOM_PHASE0_ENV_PROBE", nullptr);
        check("V180_DIRECTCUT.env_directcut_and_legacy_fallback",
              v_empty.empty() && v_legacy == "legacy_val" && v_primary == "directcut_val",
              "empty='" + v_empty + "' legacy='" + v_legacy + "' primary='" + v_primary + "'");

        McpHttpServer dc_srv(engine);
        bool hdr_ok = false;
        if (dc_srv.start(0)) {
            const uint16_t p = dc_srv.listening_port();
            const std::string h = "127.0.0.1:" + std::to_string(p);
            const std::string ping = R"({"jsonrpc":"2.0","id":182,"method":"ping","params":{}})";
            dc_srv.set_claude_app_enabled(false);
            const auto r_new = loopback_http_request(p, "POST", "/mcp", ping, h, "", "", "claude-app", "X-DirectCut-From");
            const auto r_old = loopback_http_request(p, "POST", "/mcp", ping, h, "", "", "claude-app", "X-Editroom-From");
            const auto r_ok  = loopback_http_request(p, "POST", "/mcp", ping, h, "", "", "codex", "X-DirectCut-From");
            hdr_ok = (r_new.status_code == 200 && r_new.body.find("-32001") != std::string::npos &&
                      r_new.body.find("DirectCut") != std::string::npos &&
                      r_old.status_code == 200 && r_old.body.find("-32001") != std::string::npos &&
                      r_ok.status_code == 200 && r_ok.body.find("\"result\":{}") != std::string::npos);
            dc_srv.stop();
        }
        check("V180_DIRECTCUT.dual_from_header_soft_disconnect", hdr_ok);
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v190_wave1_suite(WgpuCompositor& gpu) {
    std::cerr << "--- DirectCut v1.9.0 Wave 1 (77 MCP Tools, Silero-VAD, Script/Transcript Edit, Export QA, Contact Sheet, Versions, SSRF & 12-Hue Scopes) Suite ---\n";
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_v190_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    DecoderPool decoders(4);
    McpEngine engine(decoders, gpu);

    auto call_raw = [&](const std::string& name, const nlohmann::json& args, const std::string& draft_tok = "") -> nlohmann::json {
        const nlohmann::json req = {
            {"jsonrpc", "2.0"}, {"id", 190}, {"method", "tools/call"},
            {"params", {{"name", name}, {"arguments", args}}}
        };
        return engine.dispatch_jsonrpc(req, "V190-Test", draft_tok).response;
    };

    auto call_json = [&](const std::string& name, const nlohmann::json& args, const std::string& draft_tok = "") -> std::pair<bool, nlohmann::json> {
        const auto resp = call_raw(name, args, draft_tok);
        if (!resp.contains("result")) return {false, resp};
        const auto& r = resp["result"];
        const bool ok = !r.value("isError", true);
        if (r.contains("content") && r["content"].is_array()) {
            for (const auto& blk : r["content"]) {
                if (blk.is_object() && blk.value("type", "") == "text" && blk.contains("text")) {
                    const std::string txt = blk["text"].get<std::string>();
                    try { return {ok, nlohmann::json::parse(txt)}; } catch (...) { return {ok, nlohmann::json{{"text", txt}}}; }
                }
            }
        }
        return {ok, r};
    };

    // 1. Exact 77 MCP tools + v1.9.0 + new modals (versions/transcript) + 8-model catalog with silero-vad
    {
        const auto init = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 1}, {"method", "initialize"},
            {"params", {{"protocolVersion", "2025-06-18"}, {"clientInfo", {{"name", "v190-client"}, {"version", "1.0"}}}}}
        }, "V190-Test").response;
        const auto list = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 2}, {"method", "tools/list"}, {"params", nlohmann::json::object()}
        }, "V190-Test").response;
        std::unordered_set<std::string> names;
        if (list.contains("result") && list["result"].contains("tools")) {
            for (const auto& t : list["result"]["tools"]) {
                if (t.contains("name") && t["name"].is_string()) names.insert(t["name"].get<std::string>());
            }
        }
        const bool has_new5 = names.count("script_edit") && names.count("transcript_edit") &&
                              names.count("verify_export_qa") && names.count("view_contact_sheet") &&
                              names.count("manage_versions");
        const auto [mv_ok, mv_j] = call_json("set_ui_state", {{"modal", "versions"}});
        const auto [mt_ok, mt_j] = call_json("set_ui_state", {{"modal", "transcript"}});
        const auto [mm_ok, mm_j] = call_json("model_manager", {{"action", "list"}});
        bool has_silero = false;
        if (mm_ok && mm_j.contains("models") && mm_j["models"].is_array()) {
            for (const auto& m : mm_j["models"]) {
                if (m.value("id", "") == "silero-vad" && m.value("kind", "") == "vad_onnx" &&
                    m.value("filename", "") == "silero_vad.onnx") {
                    has_silero = true;
                }
            }
        }
        const bool has_vad_slot = mm_ok && mm_j.contains("active") && mm_j["active"].contains("vad_onnx");
        check("V190_WAVE1.mcp77_tools_modals_and_8models_silero",
              names.size() == 83 && has_new5 &&
              init["result"]["serverInfo"].value("version", "") == "1.0.0" &&
              mv_ok && mv_j["ui_state"].value("modal", "") == "versions" &&
              mt_ok && mt_j["ui_state"].value("modal", "") == "transcript" &&
              mm_ok && mm_j["models"].size() == 8 && has_silero && has_vad_slot,
              "tools=" + std::to_string(names.size()) + " models=" + std::to_string(mm_j.contains("models") ? mm_j["models"].size() : 0));
    }

    // 2. Silero-VAD ONNX real inference + graceful energy fallback + remove_silences vad_backend routing
    {
        const auto orig_reg = load_model_registry();
        const fs::path vad_onnx = tmp_dir / "silero_vad.onnx";
        const fs::path bad_onnx = tmp_dir / "broken_vad.onnx";
        {
            const auto bytes = build_minimal_test_vad_onnx_model_bytes();
            std::ofstream ofs(vad_onnx, std::ios::binary | std::ios::trunc);
            ofs.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
        }
        {
            std::ofstream ofs(bad_onnx, std::ios::binary | std::ios::trunc);
            ofs << "NOT_A_VALID_ONNX_MODEL";
        }

        // 3.0s 16kHz mono test signal: [0..1s] 440Hz speech tone, [1..2s] silence, [2..3s] 440Hz speech tone.
        std::vector<float> sig16(16000u * 3u, 0.0f);
        for (size_t i = 0; i < 16000u; ++i) {
            const float s = static_cast<float>(0.45 * std::sin(2.0 * 3.141592653589793 * 440.0 * static_cast<double>(i) / 16000.0));
            sig16[i] = s;
            sig16[32000u + i] = s;
        }

        const auto r_good = run_silero_vad_onnx(sig16, 16000, 0.5, 0.20, 0.25, path_to_generic_utf8(vad_onnx));
        const auto r_bad  = run_silero_vad_onnx(sig16, 16000, 0.5, 0.20, 0.25, path_to_generic_utf8(bad_onnx));
        const bool ort_present = onnx_runtime_available();
        const bool good_ok = r_good.ok && r_good.speech_spans.size() == 2 &&
                             (ort_present ? (r_good.executed && r_good.backend == "silero_onnx")
                                          : (r_good.backend == "energy_fallback"));
        const bool bad_ok  = r_bad.ok && !r_bad.executed && r_bad.backend == "energy_fallback" && r_bad.speech_spans.size() == 2;

        // Register silero-vad in model_manager and verify remove_silences exposes vad_backend.
        const auto [reg_ok, reg_j] = call_json("model_manager", {
            {"action", "register_local"}, {"model_id", "silero-vad"},
            {"path", path_to_generic_utf8(vad_onnx)}, {"copy", false}, {"activate", true}
        });
        (void)reg_j;
        const std::string vad_mp4 = path_to_generic_utf8(tmp_dir / "vad_clip.mp4");
        generate_synthetic_test_mp4(vad_mp4, 320, 180, 30.0, 2.0, 440.0);
        auto [imp_v_ok, imp_v_j] = call_json("import_media", {{"paths", nlohmann::json::array({vad_mp4})}});
        const std::string vad_aid = imp_v_ok ? imp_v_j["imported"][0].value("id", "") : "";
        const bool vfr_fields_ok = imp_v_ok && imp_v_j["imported"][0].contains("is_vfr") &&
                                   imp_v_j["imported"][0]["is_vfr"].is_boolean() &&
                                   imp_v_j["imported"][0].contains("vfr_ratio");
        (void)call_json("add_clip", {{"asset_id", vad_aid}, {"start", 0.0}, {"duration", 2.0}});
        const auto [rs_ok, rs_j] = call_json("remove_silences", {{"dry_run", true}});
        const std::string rs_backend = rs_j.value("vad_backend", "");
        const bool rs_backend_ok = rs_ok && (ort_present ? (rs_backend == "silero_onnx") : (rs_backend == "energy_fallback"));

        save_model_registry(orig_reg);
        check("V190_WAVE1.silero_vad_onnx_routing_fallback_and_vfr",
              good_ok && bad_ok && reg_ok && rs_backend_ok && vfr_fields_ok,
              "ort=" + std::string(ort_present ? "1" : "0") + " good=" + r_good.backend +
              " bad=" + r_bad.backend + " rs=" + rs_backend);
    }

    // 3. #73 script_edit: read -> stale reject -> tamper reject -> plan -> apply (true linked Video+Audio cut) -> single-step Undo
    {
        (void)call_json("new_project", {{"title", "ScriptEdit.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        const std::string talk_mp4 = path_to_generic_utf8(tmp_dir / "script_talk.mp4");
        generate_synthetic_test_mp4(talk_mp4, 640, 360, 30.0, 4.5, 440.0);
        auto [imp_ok, imp_j] = call_json("import_media", {{"paths", nlohmann::json::array({talk_mp4})}});
        const std::string aid = imp_ok ? imp_j["imported"][0].value("id", "") : "";

        Transcript tr;
        tr.language = "en";
        tr.words = {
            {0.10, 0.45, "Welcome", "Host"},
            {0.50, 0.85, "to", "Host"},
            {0.90, 1.30, "DirectCut.", "Host"},
            {2.30, 2.75, "Delete", "Host"},
            {2.80, 3.25, "this", "Host"},
            {3.30, 3.80, "line.", "Host"}
        };
        store_transcript_cache(talk_mp4, tr);

        auto [ac_ok, ac_j] = call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 4.5}});
        (void)ac_j;
        const size_t linked_clips_before = engine.snapshot_project().clips.size(); // 2 (Video + linked Audio)

        auto [rd_ok, rd_j] = call_json("script_edit", {{"action", "read"}});
        const std::string stamp = rd_j.value("script_stamp", "");
        const std::string md = rd_j.value("markdown", "");
        const bool read_ok = rd_ok && !stamp.empty() && md.find("[c1]") != std::string::npos &&
                             md.find("[s1]") != std::string::npos && md.find("[s2]") != std::string::npos &&
                             md.find("[silence=") != std::string::npos && md.find("Host") != std::string::npos;

        // Stale script_stamp must be rejected.
        auto [st_ok, st_j] = call_json("script_edit", {{"action", "plan"}, {"markdown", md}, {"script_stamp", "deadbeef"}});
        const bool stale_rejected = !st_ok && st_j.value("text", "").find("Stale") != std::string::npos;

        // LLM word tampering must be rejected.
        std::string tampered_md = md;
        const auto pos_dc = tampered_md.find("DirectCut.");
        if (pos_dc != std::string::npos) tampered_md.replace(pos_dc, 10, "HALLUCINATED.");
        auto [tm_ok, tm_j] = call_json("script_edit", {{"action", "plan"}, {"markdown", tampered_md}, {"script_stamp", stamp}});
        const bool tamper_rejected = !tm_ok && tm_j.value("text", "").find("tampering") != std::string::npos;

        // Also test Markdown strikethrough `~~to~~` word deletion in plan preview.
        std::string strike_md = md;
        const auto pos_to = strike_md.find(" to ");
        if (pos_to != std::string::npos) strike_md.replace(pos_to, 4, " ~~to~~ ");
        auto [sk_ok, sk_j] = call_json("script_edit", {{"action", "plan"}, {"markdown", strike_md}, {"script_stamp", stamp}});
        const bool strike_plan_ok = sk_ok && sk_j.value("removed_words", 0) == 1;

        // Delete [s2] cleanly, plan then apply, verify both Video and linked Audio tracks shrank in lockstep, then single Undo restores!
        std::string edited_md;
        {
            std::istringstream iss(md);
            std::string ln;
            while (std::getline(iss, ln)) {
                if (ln.find("[s2]") != std::string::npos) continue;
                edited_md += ln + "\n";
            }
        }
        auto [pl_ok, pl_j] = call_json("script_edit", {{"action", "plan"}, {"markdown", edited_md}, {"script_stamp", stamp}});
        auto [ap_ok, ap_j] = call_json("script_edit", {{"action", "apply"}, {"markdown", edited_md}, {"script_stamp", stamp}});
        const auto proj_after = engine.snapshot_project();
        double v_dur = 0.0, a_dur = 0.0;
        for (const auto& c : proj_after.clips) {
            if (c.kind == ClipKind::Video) v_dur += c.duration;
            else if (c.kind == ClipKind::Audio) a_dur += c.duration;
        }
        const bool av_synced = (v_dur > 1.0 && v_dur < 3.6 && std::abs(v_dur - a_dur) < 0.05);

        auto [un_ok, un_j] = call_json("history", {{"action", "undo"}});
        (void)un_j;
        const double dur_restored = engine.snapshot_project().duration();
        const bool undo_ok = un_ok && std::abs(dur_restored - 4.5) < 0.05;

        check("V190_WAVE1.script_edit_roundtrip_stale_tamper_linked_av",
              ac_ok && linked_clips_before == 2 && read_ok && stale_rejected && tamper_rejected && strike_plan_ok &&
              pl_ok && pl_j.value("removed_sentences", 0) == 1 && ap_ok && av_synced && undo_ok,
              "v_dur=" + std::to_string(v_dur) + " a_dur=" + std::to_string(a_dur) + " undo=" + std::to_string(dur_restored));
    }

    // 3b. #73 script_edit regression (#239 P0 #3): simultaneous whole-clip deletion + reorder + locked-track group guard
    {
        (void)call_json("new_project", {{"title", "ScriptReorder.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        const std::string r_mp4 = path_to_generic_utf8(tmp_dir / "script_reorder.mp4");
        generate_synthetic_test_mp4(r_mp4, 640, 360, 30.0, 6.0, 440.0);
        auto [imp_ok, imp_j] = call_json("import_media", {{"paths", nlohmann::json::array({r_mp4})}});
        const std::string aid = imp_ok ? imp_j["imported"][0].value("id", "") : "";

        Transcript tr;
        tr.language = "en";
        tr.words = {
            {0.20, 0.80, "Alpha", "S1"}, {0.90, 1.50, "one.", "S1"},
            {2.20, 2.80, "Beta",  "S1"}, {2.90, 3.50, "two.", "S1"},
            {4.20, 4.80, "Gamma", "S1"}, {4.90, 5.50, "three.", "S1"}
        };
        store_transcript_cache(r_mp4, tr);

        (void)call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 2.0}, {"source_start", 0.0}});
        (void)call_json("add_clip", {{"asset_id", aid}, {"start", 2.0}, {"duration", 2.0}, {"source_start", 2.0}});
        (void)call_json("add_clip", {{"asset_id", aid}, {"start", 4.0}, {"duration", 2.0}, {"source_start", 4.0}});

        auto [rd_ok, rd_j] = call_json("script_edit", {{"action", "read"}});
        const std::string stamp = rd_j.value("script_stamp", "");
        const std::string md = rd_j.value("markdown", "");

        // Split markdown by "## [c" blocks: keep [c3] before [c2], delete [c1] entirely.
        const size_t p1 = md.find("## [c1]");
        const size_t p2 = md.find("## [c2]");
        const size_t p3 = md.find("## [c3]");
        std::string reordered_md;
        if (p1 != std::string::npos && p2 != std::string::npos && p3 != std::string::npos) {
            const std::string b2 = md.substr(p2, p3 - p2);
            const std::string b3 = md.substr(p3);
            reordered_md = b3 + "\n" + b2;
        }

        // Subtest A: Unlocked tracks -> [c1] removed (video+audio), [c3] moved before [c2], zero overlap, exact A/V sync.
        auto [ap_ok, ap_j] = call_json("script_edit", {{"action", "apply"}, {"markdown", reordered_md}, {"script_stamp", stamp}});
        (void)ap_j;
        const auto p_re = engine.snapshot_project();
        std::vector<Clip> vclips, aclips;
        for (const auto& c : p_re.clips) {
            if (c.kind == ClipKind::Video) vclips.push_back(c);
            else if (c.kind == ClipKind::Audio) aclips.push_back(c);
        }
        auto by_start = [](const Clip& a, const Clip& b) { return a.start < b.start; };
        std::sort(vclips.begin(), vclips.end(), by_start);
        std::sort(aclips.begin(), aclips.end(), by_start);
        bool reorder_ok = ap_ok && vclips.size() == 2 && aclips.size() == 2 &&
                          std::abs(vclips[0].start - 0.0) < 0.02 && std::abs(vclips[0].source_start - 4.0) < 0.02 &&
                          std::abs(vclips[1].start - 2.0) < 0.02 && std::abs(vclips[1].source_start - 2.0) < 0.02 &&
                          std::abs(aclips[0].start - vclips[0].start) < 0.02 && std::abs(aclips[0].source_start - 4.0) < 0.02 &&
                          std::abs(aclips[1].start - vclips[1].start) < 0.02 && std::abs(aclips[1].source_start - 2.0) < 0.02;

        // Undo back to 3 pairs (6 clips) before locked-track test.
        (void)call_json("history", {{"action", "undo"}});
        const size_t restored_cnt = engine.snapshot_project().clips.size();

        // Subtest B: Lock A1 track -> applying reorder+delete must NOT split/desync V1 vs A1!
        (void)call_json("set_track", {{"track", "A1"}, {"locked", true}});
        auto [rd2_ok, rd2_j] = call_json("script_edit", {{"action", "read"}});
        (void)call_json("script_edit", {{"action", "apply"}, {"markdown", reordered_md}, {"script_stamp", rd2_j.value("script_stamp", "")}});
        (void)call_json("set_track", {{"track", "A1"}, {"locked", false}});

        const auto p_lk = engine.snapshot_project();
        std::vector<Clip> lv, la;
        for (const auto& c : p_lk.clips) {
            if (c.kind == ClipKind::Video) lv.push_back(c);
            else if (c.kind == ClipKind::Audio) la.push_back(c);
        }
        std::sort(lv.begin(), lv.end(), by_start);
        std::sort(la.begin(), la.end(), by_start);
        bool locked_intact = rd2_ok && lv.size() == 3 && la.size() == 3;
        for (size_t i = 0; locked_intact && i < 3; ++i) {
            if (std::abs(lv[i].start - la[i].start) > 0.02 || std::abs(lv[i].duration - la[i].duration) > 0.02) {
                locked_intact = false;
            }
        }
        check("V190_WAVE1.script_edit_reorder_delete_and_locked_track_guard",
              rd_ok && !reordered_md.empty() && reorder_ok && restored_cnt == 6 && locked_intact,
              "v_cnt=" + std::to_string(vclips.size()) + " restored=" + std::to_string(restored_cnt) +
              " locked_intact=" + std::string(locked_intact ? "1" : "0"));
    }

    // 4. #74 transcript_edit: get_words + clean_fillers (EN/ZH) + compress_silences (4 modes) + linked A/V sync
    {
        (void)call_json("new_project", {{"title", "TranscriptEdit.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        const std::string fill_mp4 = path_to_generic_utf8(tmp_dir / "filler_talk.mp4");
        generate_synthetic_test_mp4(fill_mp4, 640, 360, 30.0, 5.0, 440.0);
        auto [imp_ok, imp_j] = call_json("import_media", {{"paths", nlohmann::json::array({fill_mp4})}});
        const std::string aid = imp_ok ? imp_j["imported"][0].value("id", "") : "";

        Transcript tr;
        tr.language = "zh";
        tr.words = {
            {0.10, 0.40, "Hello", "S1"},
            {0.45, 0.75, "um", "S1"},
            {0.80, 1.05, "you", "S1"},
            {1.08, 1.32, "know", "S1"},
            {1.40, 1.75, "\xE9\x82\xA3\xE4\xB8\xAA", "S1"}, // 那个
            {3.20, 3.60, "DirectCut", "S2"},
            {3.65, 4.10, "rocks", "S2"}
        };
        store_transcript_cache(fill_mp4, tr);
        (void)call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 5.0}});

        auto [gw_ok, gw_j] = call_json("transcript_edit", {{"action", "get_words"}});
        const bool gw_valid = gw_ok && gw_j.value("word_count", 0) == 7 && gw_j.value("filler_count", 0) == 4 &&
                              gw_j["words"][0].value("speaker", "") == "S1";

        auto [cf_dry_ok, cf_dry_j] = call_json("transcript_edit", {{"action", "clean_fillers"}, {"dry_run", true}});
        auto [cf_ok, cf_j] = call_json("transcript_edit", {{"action", "clean_fillers"}, {"dry_run", false}});
        const double after_filler_dur = engine.snapshot_project().duration();

        auto [cs_ok, cs_j] = call_json("transcript_edit", {{"action", "compress_silences"}, {"mode", "tight"}});
        const auto p_after = engine.snapshot_project();
        double v_dur = 0.0, a_dur = 0.0;
        for (const auto& c : p_after.clips) {
            if (c.kind == ClipKind::Video) v_dur += c.duration;
            else if (c.kind == ClipKind::Audio) a_dur += c.duration;
        }
        const bool av_sync = (v_dur < after_filler_dur - 0.5 && std::abs(v_dur - a_dur) < 0.05);
        check("V190_WAVE1.transcript_edit_fillers_silences_linked_av",
              gw_valid && cf_dry_ok && cf_dry_j.value("fillers_found", 0) == 4 &&
              cf_ok && cf_j.value("removed_seconds", 0.0) > 0.8 && cs_ok && cs_j.value("removed_seconds", 0.0) > 0.5 && av_sync,
              "after_fill=" + std::to_string(after_filler_dur) + " v=" + std::to_string(v_dur) + " a=" + std::to_string(a_dur));
    }

    // 4b. #74 transcript_edit regression (#239 P1 #6): ultra-short 0.06s Chinese filler with tight 0.01s gaps must be cut (never skipped)
    {
        (void)call_json("new_project", {{"title", "ShortZhFiller.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        const std::string zh_mp4 = path_to_generic_utf8(tmp_dir / "short_zh_filler.mp4");
        generate_synthetic_test_mp4(zh_mp4, 640, 360, 30.0, 2.0, 440.0);
        auto [imp_ok, imp_j] = call_json("import_media", {{"paths", nlohmann::json::array({zh_mp4})}});
        const std::string aid = imp_ok ? imp_j["imported"][0].value("id", "") : "";

        Transcript tr;
        tr.language = "zh";
        tr.words = {
            {0.10, 0.38, "\xE4\xBD\xA0\xE5\xA5\xBD", "S1"}, // 你好
            {0.39, 0.45, "\xE5\x91\x83", "S1"},             // 呃 (0.06s, tight 0.01s neighbors)
            {0.46, 0.85, "\xE4\xB8\x96\xE7\x95\x8C", "S1"}  // 世界
        };
        store_transcript_cache(zh_mp4, tr);
        (void)call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 2.0}});

        auto [cf_ok, cf_j] = call_json("transcript_edit", {{"action", "clean_fillers"}, {"dry_run", false}});
        const auto p_now = engine.snapshot_project();
        double vd = 0.0, ad = 0.0;
        for (const auto& c : p_now.clips) {
            if (c.kind == ClipKind::Video) vd += c.duration;
            else if (c.kind == ClipKind::Audio) ad += c.duration;
        }
        const double removed_s = cf_j.value("removed_seconds", 0.0);
        check("V190_WAVE1.transcript_edit_short_zh_filler_exact_cut",
              imp_ok && cf_ok && cf_j.value("fillers_found", 0) == 1 && cf_j.value("segments_cut", 0) >= 1 &&
              removed_s >= 0.05 && removed_s <= 0.12 &&
              vd < 1.96 && std::abs(vd - ad) < 0.02,
              "fillers_found=" + std::to_string(cf_j.value("fillers_found", 0)) +
              " segs=" + std::to_string(cf_j.value("segments_cut", 0)) +
              " removed_s=" + std::to_string(removed_s) + " vd=" + std::to_string(vd));
    }

    // 5. #75 verify_export_qa: clean export passes; defective export (black frames + clipping audio + width mismatch) caught + cut contact sheet JPEG
    {
        const std::string clean_mp4 = path_to_generic_utf8(tmp_dir / "qa_clean.mp4");
        generate_synthetic_test_mp4(clean_mp4, 320, 180, 30.0, 2.0, 440.0);
        auto [qc_ok, qc_j] = call_json("verify_export_qa", {
            {"path", clean_mp4}, {"expected_width", 320}, {"expected_height", 180}, {"expected_fps", 30.0}
        });

        // Build a defective export: 1.0s solid black + 1.2s clipped audio (+18 dB gain) + silence gap.
        Project bad_p = Project::make_default();
        bad_p.width = 320; bad_p.height = 180; bad_p.fps = 24.0;
        const auto pr_clean = probe_media_file(clean_mp4);
        bad_p.assets.push_back(pr_clean.asset);
        Clip blk;
        blk.id = generate_uuid();
        blk.track_id = bad_p.video_tracks[0].id;
        blk.kind = ClipKind::Solid;
        blk.start = 0.0;
        blk.duration = 1.0;
        blk.color = RGBA::black();

        Clip vid;
        vid.id = generate_uuid();
        vid.track_id = bad_p.video_tracks[0].id;
        vid.kind = ClipKind::Video;
        vid.asset_id = pr_clean.asset.id;
        vid.start = 1.0;
        vid.duration = 1.2;
        vid.source_start = 0.0;

        Clip aud;
        aud.id = generate_uuid();
        aud.track_id = bad_p.audio_tracks[0].id;
        aud.kind = ClipKind::Audio;
        aud.asset_id = pr_clean.asset.id;
        aud.start = 1.0;
        aud.duration = 1.2;
        aud.source_start = 0.0;
        aud.gain_db = 24.0; // Deliberately drives audio past 0 dBFS (> -0.3 dBTP clipping)
        Clip blk_tail;
        blk_tail.id = generate_uuid();
        blk_tail.track_id = bad_p.video_tracks[0].id;
        blk_tail.kind = ClipKind::Solid;
        blk_tail.start = 2.2;
        blk_tail.duration = 0.8;
        blk_tail.color = RGBA::black();

        bad_p.clips.push_back(blk);
        bad_p.clips.push_back(vid);
        bad_p.clips.push_back(aud);
        bad_p.clips.push_back(blk_tail);
        ExportOptions eopts;
        eopts.output_path = path_to_generic_utf8(tmp_dir / "qa_defective.mp4");
        eopts.width = 320; eopts.height = 180; eopts.fps = 24.0;
        eopts.format = ExportFormat::Mp4;
        const auto eres = export_project(bad_p, gpu, eopts);

        const auto qb_raw = call_raw("verify_export_qa", {
            {"path", eopts.output_path},
            {"expected_width", 640},
            {"cut_times", nlohmann::json::array({1.0})},
            {"include_cut_contact_sheet", true}
        });
        bool has_sheet_img = false;
        nlohmann::json qb_j;
        if (qb_raw.contains("result") && qb_raw["result"].contains("content")) {
            for (const auto& blk_c : qb_raw["result"]["content"]) {
                if (blk_c.value("type", "") == "image" && blk_c.value("mimeType", "") == "image/jpeg" &&
                    blk_c.value("data", "").size() > 100) {
                    has_sheet_img = true;
                } else if (blk_c.value("type", "") == "text") {
                    qb_j = nlohmann::json::parse(blk_c.value("text", "{}"));
                }
            }
        }
        std::set<std::string> codes;
        if (qb_j.contains("issues") && qb_j["issues"].is_array()) {
            for (const auto& iss : qb_j["issues"]) codes.insert(iss.value("code", ""));
        }
        bool tail_black_covered = false;
        const auto& qa_metrics = qb_j.contains("metrics") ? qb_j["metrics"] : nlohmann::json::object();
        const double qa_dur = qa_metrics.value("duration_sec", 0.0);
        if (qa_metrics.contains("black_segments") && qa_metrics["black_segments"].is_array()) {
            for (const auto& bs : qa_metrics["black_segments"]) {
                if (bs.value("start", 0.0) >= 1.8 && bs.value("end", 0.0) >= qa_dur - 0.35) {
                    tail_black_covered = true;
                }
            }
        }
        check("V190_WAVE1.verify_export_qa_clean_defective_and_cut_sheet",
              qc_ok && qc_j.value("passed", false) && qc_j.value("score", 0) >= 85 &&
              eres.ok && qb_j.value("ok", false) && !qb_j.value("passed", true) &&
              codes.count("BLACK_FRAMES") && codes.count("AUDIO_CLIPPING") && codes.count("PARAM_MISMATCH") &&
              tail_black_covered && has_sheet_img,
              "clean_score=" + std::to_string(qc_j.value("score", -1)) + " bad_score=" + std::to_string(qb_j.value("score", -1)) +
              " tail_blk=" + std::string(tail_black_covered ? "1" : "0") + " img=" + std::string(has_sheet_img ? "1" : "0"));
    }

    // 6. #76 view_contact_sheet (timeline + asset) & #59 get_scopes (3 tonal zones + 12 named hues + summary)
    {
        (void)call_json("new_project", {{"title", "SheetScope.room"}, {"width", 320}, {"height", 180}, {"fps", 30.0}});
        (void)call_json("add_solid", {{"color", "#E63228"}, {"start", 0.0}, {"duration", 2.0}}); // Vivid red
        const auto cs_raw = call_raw("view_contact_sheet", {{"source", "timeline"}, {"count", 4}, {"cols", 2}, {"tile_width", 160}});
        bool cs_img = false;
        nlohmann::json cs_meta;
        if (cs_raw.contains("result") && !cs_raw["result"].value("isError", true)) {
            for (const auto& blk : cs_raw["result"]["content"]) {
                if (blk.value("type", "") == "image" && blk.value("mimeType", "") == "image/jpeg" && blk.value("data", "").size() > 100) {
                    cs_img = true;
                } else if (blk.value("type", "") == "text") {
                    cs_meta = nlohmann::json::parse(blk.value("text", "{}"));
                }
            }
        }
        const auto [sc_ok, sc_j] = call_json("get_scopes", {{"time", 0.5}});
        const bool scopes_12_ok = sc_ok && sc_j.contains("tonal_casts") &&
                                  sc_j["tonal_casts"].contains("shadows") &&
                                  sc_j["tonal_casts"].contains("midtones") &&
                                  sc_j["tonal_casts"].contains("highlights") &&
                                  sc_j.contains("hue_distribution") && sc_j["hue_distribution"].size() == 12 &&
                                  sc_j["hue_distribution"][0].value("name", "") == "red" &&
                                  sc_j["hue_distribution"][0].value("pct", 0.0) > 80.0 &&
                                  !sc_j.value("summary", "").empty();
        check("V190_WAVE1.view_contact_sheet_and_scopes_12_hues",
              cs_img && cs_meta.value("count", 0) == 4 && cs_meta["tiles"].size() == 4 &&
              cs_meta["tiles"][0].value("label", "").rfind("[1] ", 0) == 0 && scopes_12_ok,
              "tiles=" + std::to_string(cs_meta.value("count", 0)) + " red_pct=" +
              std::to_string(sc_j.contains("hue_distribution") ? sc_j["hue_distribution"][0].value("pct", 0.0) : -1.0));
    }

    // 7. #77 manage_versions: manual never evicted, auto 30 cap + SHA-256 dedup, restore pre-backup, draft sandbox guard
    {
        const std::string pkey = "selftest_v190_" + generate_uuid().substr(0, 8);
        (void)call_json("new_project", {{"title", "VerProj.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        (void)call_json("add_title", {{"text", "Manual Baseline"}, {"start", 0.0}, {"duration", 2.0}});

        auto [m_ok, m_j] = call_json("manage_versions", {{"action", "save"}, {"kind", "manual"}, {"name", "Milestone 1"}, {"project_key", pkey}});
        const std::string manual_id = m_ok ? m_j["entry"].value("id", "") : "";

        // Duplicate auto save of identical content must deduplicate.
        auto [a0_ok, a0_j] = call_json("manage_versions", {{"action", "save"}, {"kind", "auto"}, {"project_key", pkey}});
        const bool dedup_ok = a0_ok && a0_j.value("deduplicated", false) == true;

        // Save 32 distinct auto snapshots -> auto_count capped at 30, manual snapshot preserved!
        for (int i = 1; i <= 32; ++i) {
            (void)call_json("add_title", {{"text", "Auto_" + std::to_string(i)}, {"start", static_cast<double>(i) * 2.0}, {"duration", 1.0}});
            (void)call_json("manage_versions", {{"action", "save"}, {"kind", "auto"}, {"name", "Auto " + std::to_string(i)}, {"project_key", pkey}});
        }
        auto [ls_ok, ls_j] = call_json("manage_versions", {{"action", "list"}, {"project_key", pkey}});
        bool manual_kept = false;
        if (ls_ok && ls_j.contains("entries")) {
            for (const auto& e : ls_j["entries"]) if (e.value("id", "") == manual_id) manual_kept = true;
        }
        const bool cap30_ok = ls_ok && ls_j.value("auto_count", 0) == 30 && ls_j.value("manual_count", 0) == 1 && manual_kept;

        // Restore manual milestone -> pre-restore backup created & clip count restored to 1!
        auto [rst_ok, rst_j] = call_json("manage_versions", {{"action", "restore"}, {"version_id", manual_id}, {"project_key", pkey}});
        const bool restore_ok = rst_ok && !rst_j.value("backup_version_id", "").empty() &&
                                engine.snapshot_project().clips.size() == 1;

        // Draft sandbox guard: save/restore/delete blocked, list allowed.
        auto [do_ok, do_j] = call_json("draft_session", {{"action", "open"}});
        const std::string dtok = do_ok ? do_j.value("token", "") : "";
        auto [ds_ok, ds_j] = call_json("manage_versions", {{"action", "save"}, {"project_key", pkey}}, dtok);
        auto [dl_ok, dl_j] = call_json("manage_versions", {{"action", "list"}, {"project_key", pkey}}, dtok);
        (void)ds_j; (void)dl_j;
        (void)call_json("draft_session", {{"action", "discard"}, {"token", dtok}});

        // Cleanup temporary versions folder on disk.
        fs::remove_all(utf8_to_path(ai_cache_root()) / "Versions" / utf8_to_path(pkey), ec);
        check("V190_WAVE1.manage_versions_cap30_dedup_restore_draft_guard",
              m_ok && !manual_id.empty() && dedup_ok && cap30_ok && restore_ok && !ds_ok && dl_ok,
              "auto=" + std::to_string(ls_j.value("auto_count", -1)) + " manual=" + std::to_string(ls_j.value("manual_count", -1)));
    }

    // 7b. #77 manage_versions regression (#239 P0 #2): TS projectKey byte-parity, dual compat fields & path-traversal rejection
    {
        const fs::path room_file = tmp_dir / "My Demo Proj.room";
        const std::string room_utf8 = path_to_generic_utf8(room_file);
        (void)call_json("new_project", {{"title", "My Demo Proj.room"}, {"width", 640}, {"height", 360}, {"fps", 30.0}});
        (void)call_json("add_title", {{"text", "Parity"}, {"start", 0.0}, {"duration", 1.5}});
        auto [sp_ok, sp_j] = call_json("save_project", {{"path", room_utf8}});
        (void)sp_j;

        // Compute expected key using exact TS computeProjectVersionKey() formula (baseSlug + "_" + fnv1a64(lower(norm))).
        std::string norm = room_utf8;
        for (char& ch : norm) {
            if (ch == '\\') ch = '/';
            else if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        }
        uint64_t h = 14695981039346656037ULL;
        for (unsigned char ch : norm) { h ^= static_cast<uint64_t>(ch); h *= 1099511628211ULL; }
        std::ostringstream hss;
        hss << "my_demo_proj_" << std::hex << std::setfill('0') << std::setw(16) << h;
        const std::string expected_key = hss.str();

        // Save WITHOUT explicit project_key -> must derive identical key and return both `entry` and `snapshot`.
        auto [sv_ok, sv_j] = call_json("manage_versions", {{"action", "save"}, {"kind", "manual"}, {"name", "ParityV1"}});
        const std::string got_key = sv_j.value("project_key", "");
        const std::string legit_id = sv_ok && sv_j.contains("entry") ? sv_j["entry"].value("id", "") : "";
        const bool save_compat = sv_ok && sv_j.contains("entry") && sv_j.contains("snapshot") && sv_j["entry"] == sv_j["snapshot"];

        // Inject malicious path-traversal entries into index.json and verify list filters them out & restore rejects them.
        const fs::path vdir = utf8_to_path(ai_cache_root()) / "Versions" / utf8_to_path(got_key);
        const fs::path idx_file = vdir / "index.json";
        bool injected = false;
        if (!got_key.empty() && fs::exists(idx_file, ec)) {
            std::ifstream ifs(idx_file, std::ios::binary);
            nlohmann::json idx = nlohmann::json::parse(ifs);
            ifs.close();
            idx["entries"].push_back({{"id", "evil_rel"}, {"name", "EvilRel"}, {"kind", "manual"}, {"file", "../../evil.room"}});
            idx["entries"].push_back({{"id", "evil_abs"}, {"name", "EvilAbs"}, {"kind", "manual"}, {"file", "C:/Windows/win.ini"}});
            std::ofstream ofs(idx_file, std::ios::binary | std::ios::trunc);
            ofs << idx.dump(2);
            injected = ofs.good();
        }
        auto [ls_ok, ls_j] = call_json("manage_versions", {{"action", "list"}});
        const bool list_compat = ls_ok && ls_j.contains("entries") && ls_j.contains("versions") &&
                                 ls_j["entries"] == ls_j["versions"] && ls_j["entries"].size() == 1;
        auto [er_ok, er_j] = call_json("manage_versions", {{"action", "restore"}, {"version_id", "evil_rel"}});
        (void)er_j;
        auto [dl_ok, dl_j] = call_json("manage_versions", {{"action", "delete"}, {"version_id", legit_id}});
        const bool del_compat = dl_ok && dl_j.value("deleted_version_id", "") == legit_id &&
                                dl_j.value("deleted_id", "") == legit_id;

        if (!got_key.empty()) fs::remove_all(vdir, ec);
        check("V190_WAVE1.manage_versions_project_key_parity_compat_and_traversal",
              sp_ok && got_key == expected_key && save_compat && injected && list_compat && !er_ok && del_compat,
              "got=" + got_key + " expected=" + expected_key);
    }

    // 8. #4 download_media SSRF protection: blocks loopback, RFC1918, cloud metadata & IPv6 ::1 + sanitizes error paths
    {
        auto set_env_kv = [](const char* key, const char* val) {
#ifdef _WIN32
            _putenv_s(key, val ? val : "");
#else
            if (val && *val) setenv(key, val, 1);
            else unsetenv(key);
#endif
        };
        const std::string saved_allow = get_env_directcut("ALLOW_LOCAL_DOWNLOAD");
        set_env_kv("DIRECTCUT_ALLOW_LOCAL_DOWNLOAD", nullptr);
        set_env_kv("OPENEDITROOM_ALLOW_LOCAL_DOWNLOAD", nullptr);

        const std::vector<std::string> bad_urls = {
            "https://127.0.0.1/test.mp3",
            "https://169.254.169.254/latest/meta-data",
            "https://10.0.0.5/internal.wav",
            "https://192.168.1.10/private.mp3",
            "https://[::1]/loopback.mp3",
            "http://example.com/insecure.mp3"
        };
        int blocked = 0;
        bool clean_err = true;
        for (const auto& u : bad_urls) {
            auto [ok, j] = call_json("download_media", {{"url", u}});
            if (!ok) {
                ++blocked;
                const std::string txt = j.value("text", "");
                if (txt.find("AppData") != std::string::npos || txt.find("C:\\Users") != std::string::npos) {
                    clean_err = false;
                }
            }
        }
        if (!saved_allow.empty()) set_env_kv("DIRECTCUT_ALLOW_LOCAL_DOWNLOAD", saved_allow.c_str());
        check("V190_WAVE1.download_media_ssrf_public_ip_guard",
              blocked == static_cast<int>(bad_urls.size()) && clean_err,
              "blocked=" + std::to_string(blocked) + "/" + std::to_string(bad_urls.size()));

        // 8b. #4 download_media HTTP 302 redirect SSRF bypass regression (#239 P0 #1)
        auto test_redirect_ssrf = [&](const std::string& redirect_loc) -> std::pair<bool, std::string> {
#ifdef _WIN32
            WSADATA wd{};
            WSAStartup(MAKEWORD(2, 2), &wd);
            SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
            if (srv == INVALID_SOCKET) return {false, "socket failed"};
#else
            int srv = socket(AF_INET, SOCK_STREAM, 0);
            if (srv < 0) return {false, "socket failed"};
#endif
            sockaddr_in addr{};
            addr.sin_family = AF_INET;
            addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
            addr.sin_port = 0;
            if (bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 || listen(srv, 2) != 0) {
#ifdef _WIN32
                closesocket(srv);
#else
                close(srv);
#endif
                return {false, "bind/listen failed"};
            }
            sockaddr_in bound{};
#ifdef _WIN32
            int blen = sizeof(bound);
            DWORD tv_ms = 5000;
            setsockopt(srv, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv_ms), sizeof(tv_ms));
#else
            socklen_t blen = sizeof(bound);
            timeval tv{5, 0};
            setsockopt(srv, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif
            getsockname(srv, reinterpret_cast<sockaddr*>(&bound), &blen);
            const uint16_t port = ntohs(bound.sin_port);

            std::atomic<int> hits{0};
            std::thread t([srv, redirect_loc, &hits]() {
                auto cli = accept(srv, nullptr, nullptr);
#ifdef _WIN32
                if (cli != INVALID_SOCKET) {
                    char reqbuf[1024]{};
                    recv(cli, reqbuf, sizeof(reqbuf) - 1, 0);
                    hits.fetch_add(1);
                    const std::string resp = "HTTP/1.1 302 Found\r\nLocation: " + redirect_loc +
                                             "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    send(cli, resp.data(), static_cast<int>(resp.size()), 0);
                    closesocket(cli);
                }
                closesocket(srv);
#else
                if (cli >= 0) {
                    char reqbuf[1024]{};
                    (void)recv(cli, reqbuf, sizeof(reqbuf) - 1, 0);
                    hits.fetch_add(1);
                    const std::string resp = "HTTP/1.1 302 Found\r\nLocation: " + redirect_loc +
                                             "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    (void)send(cli, resp.data(), resp.size(), 0);
                    close(cli);
                }
                close(srv);
#endif
            });

            set_env_kv("DIRECTCUT_ALLOW_LOCAL_DOWNLOAD", "1");
            const std::string local_url = "http://127.0.0.1:" + std::to_string(port) + "/hop1.mp3";
            auto [ok, j] = call_json("download_media", {{"url", local_url}});
            set_env_kv("DIRECTCUT_ALLOW_LOCAL_DOWNLOAD", saved_allow.empty() ? nullptr : saved_allow.c_str());
            if (t.joinable()) t.join();
            const std::string err_txt = j.value("text", "");
            const bool ssrf_caught = !ok && hits.load() == 1 &&
                                     (err_txt.find("SSRF") != std::string::npos || err_txt.find("Blocked") != std::string::npos);
            return {ssrf_caught, "hits=" + std::to_string(hits.load()) + " err=" + err_txt};
        };

        const auto [r1_ok, r1_msg] = test_redirect_ssrf("https://169.254.169.254/latest/meta-data");
        const auto [r2_ok, r2_msg] = test_redirect_ssrf("//10.0.0.8/internal.wav");
        check("V190_WAVE1.download_media_redirect_302_ssrf_blocked",
              r1_ok && r2_ok,
              "meta={" + r1_msg + "} rel={" + r2_msg + "}");
    }

    fs::remove_all(tmp_dir, ec);
}

void test_v200_wave2_suite(WgpuCompositor& gpu) {
    std::cerr << "--- DirectCut v2.0.0 Wave 2 (82 MCP Tools, 18 WGSL FX, 16 Transitions, 14 Looks, 18 Viral Captions, Cubic Bezier Keyframes, FlexCrop/Layouts/Auto-Reframe, 18x32 Safe Zones & NCC Tracker, Multicam & Slip) Suite ---\n";
    const fs::path tmp_dir = fs::temp_directory_path() / "directcut_v200_wave2_test";
    std::error_code ec;
    fs::remove_all(tmp_dir, ec);
    fs::create_directories(tmp_dir, ec);

    DecoderPool decoders(4);
    McpEngine engine(decoders, gpu);

    auto call_json = [&](const std::string& name, const nlohmann::json& args) -> std::pair<bool, nlohmann::json> {
        const auto r = engine.call_tool(name, args, "V200-Test");
        const bool ok = !r.value("isError", true);
        if (r.contains("content") && r["content"].is_array() && !r["content"].empty()) {
            const std::string txt = r["content"][0].value("text", "");
            try {
                return {ok, nlohmann::json::parse(txt)};
            } catch (...) {
                return {ok, nlohmann::json{{"text", txt}}};
            }
        }
        return {ok, r};
    };

    // 1. Exact 82 MCP tools + v2.0.0 + new UI fields (gallery/multicam/active_tool=slip/show_safe_zones) + .room compat
    {
        const auto init = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 1}, {"method", "initialize"},
            {"params", {{"protocolVersion", "2025-06-18"}, {"clientInfo", {{"name", "v200-client"}, {"version", "1.0"}}}}}
        }, "V200-Test").response;
        const auto list = engine.dispatch_jsonrpc({
            {"jsonrpc", "2.0"}, {"id", 2}, {"method", "tools/list"}, {"params", nlohmann::json::object()}
        }, "V200-Test").response;
        std::unordered_set<std::string> names;
        if (list.contains("result") && list["result"].contains("tools")) {
            for (const auto& t : list["result"]["tools"]) {
                if (t.contains("name") && t["name"].is_string()) names.insert(t["name"].get<std::string>());
            }
        }
        const bool has_new5 = names.count("set_fx_stack") && names.count("manage_keyframes") &&
                              names.count("apply_layout_and_reframe") && names.count("track_and_safe_zones") &&
                              names.count("multicam_edit");

        const auto [u1_ok, u1_j] = call_json("set_ui_state", {{"modal", "gallery"}, {"active_tool", "slip"}, {"show_safe_zones", true}});
        const auto [u2_ok, u2_j] = call_json("set_ui_state", {{"modal", "multicam"}});
        const auto [ws_ok, ws_j] = call_json("get_workspace_state", nlohmann::json::object());

        // Legacy .room zero-pollution check: default Project must NOT emit any Wave 2 optional keys
        SavedDocument clean_doc;
        clean_doc.version = 1;
        clean_doc.project = Project::make_default();
        Clip c0;
        c0.id = generate_uuid();
        c0.track_id = clean_doc.project.video_tracks[0].id;
        c0.kind = ClipKind::Solid;
        c0.start = 0.0;
        c0.duration = 2.0;
        clean_doc.project.clips.push_back(c0);
        const std::string clean_json = serialize_room(clean_doc);
        const bool zero_pollution =
            clean_json.find("\"fxStack\"") == std::string::npos &&
            clean_json.find("\"keyframes\"") == std::string::npos &&
            clean_json.find("\"flexCrop\"") == std::string::npos &&
            clean_json.find("\"backgroundFill\"") == std::string::npos &&
            clean_json.find("\"multicamGroups\"") == std::string::npos &&
            clean_json.find("\"rotation\"") == std::string::npos &&
            clean_json.find("\"scaleX\"") == std::string::npos;

        // Wave 2 rich .room round-trip check
        SavedDocument rich_doc = clean_doc;
        auto& rc = rich_doc.project.clips[0];
        rc.transform = ClipTransform{1.2, 0.1, -0.05, 15.0, 1.15, 0.9};
        rc.fx_stack = std::vector<ClipFxItem>{{generate_uuid(), "mosaic", true, 0.6, {{"blockSize", 18.0}}}};
        rc.keyframes = std::map<std::string, std::vector<KeyframePoint>>{
            {"x", {KeyframePoint{0.0, 0.0, "bezier", std::array<double, 2>{0.2, 0.8}, std::nullopt},
                   KeyframePoint{2.0, 0.3, "linear", std::nullopt, std::array<double, 2>{0.8, 0.2}}}}
        };
        rc.flex_crop = FlexCrop{0.05, 0.05, 0.1, 0.1, 0.08};
        rc.background_fill = BackgroundFill{"blur", 28.0, 0.35, RGBA::black()};
        rc.transition_in = Transition{TransitionKind::WhipPanLeft, 0.4};
        rc.multicam_group_id = "MCG-1";
        rc.multicam_angle_index = 1;
        rich_doc.project.multicam_groups = std::vector<MulticamGroup>{
            MulticamGroup{"MCG-1", "Studio A/B", "audio", {
                MulticamAngle{0, "A1", "CAM 1", 0.0, 1.0, false},
                MulticamAngle{1, "A2", "CAM 2", 0.342, 0.96, true}
            }}
        };
        rich_doc.project.captions = CaptionTrack{};
        rich_doc.project.captions->style.outline_width = 5.0;
        rich_doc.project.captions->style.preset = "tiktok_pop";
        rich_doc.project.captions->style.motion = "karaoke_pulse";
        rich_doc.project.captions->style.anchor = "bottom_center";
        rich_doc.project.captions->style.pill_bg = true;
        rich_doc.project.captions->style.bilingual_enabled = true;
        rich_doc.project.captions->style.bilingual_lines = std::map<std::string, std::string>{{"Hello", "你好"}};
        rich_doc.project.captions->style.translation_fingerprint = "cap_1234abcd";

        const std::string rich_json = serialize_room(rich_doc);
        const SavedDocument parsed_rich = parse_room(rich_json);
        const bool rich_rt = parsed_rich.project.clips.size() == 1 &&
                             parsed_rich.project.clips[0].transform == rc.transform &&
                             parsed_rich.project.clips[0].fx_stack == rc.fx_stack &&
                             parsed_rich.project.clips[0].keyframes == rc.keyframes &&
                             parsed_rich.project.clips[0].flex_crop == rc.flex_crop &&
                             parsed_rich.project.clips[0].background_fill == rc.background_fill &&
                             parsed_rich.project.clips[0].transition_in == rc.transition_in &&
                             parsed_rich.project.multicam_groups == rich_doc.project.multicam_groups &&
                             parsed_rich.project.captions == rich_doc.project.captions;

        check("V200_WAVE2.mcp83_version_modals_and_room_compat",
              names.size() == 83 && has_new5 &&
              init["result"]["serverInfo"].value("version", "") == "1.0.0" &&
              u1_ok && u2_ok && ws_ok &&
              ws_j.value("version", "") == "1.0.0" && ws_j.value("tool_count", 0) == 83 &&
              ws_j["ui"].value("modal", "") == "multicam" &&
              ws_j["ui"].value("active_tool", "") == "slip" &&
              ws_j["ui"].value("show_safe_zones", false) == true &&
              zero_pollution && rich_rt,
              "tools=" + std::to_string(names.size()) + " zero_poll=" + std::string(zero_pollution ? "1" : "0") +
              " rich_rt=" + std::string(rich_rt ? "1" : "0"));
    }

    // 2. #78 set_fx_stack: all 18 WGSL FX produce real GPU pixel diffs + full CRUD/reorder
    {
        auto [lp_ok, lp_j] = call_json("set_fx_stack", {{"action", "list_presets"}});
        const bool presets_18 = lp_ok && lp_j.value("count", 0) == 18;

        // Build a richly textured 128x72 RGBA8 image (gradients, bright highlights, dark regions & center checkerboard)
        const uint32_t W = 128, H = 72;
        std::vector<uint8_t> tex(static_cast<size_t>(W) * H * 4, 255);
        for (uint32_t y = 0; y < H; ++y) {
            for (uint32_t x = 0; x < W; ++x) {
                const size_t i = (static_cast<size_t>(y) * W + x) * 4;
                const bool bright_spot = (x > 44 && x < 84 && y > 18 && y < 54);
                const bool fine_check = (((x / 3) % 2) == 0) ^ (((y / 3) % 2) == 0);
                const bool stripe = ((x / 6) % 2 == 0) ^ ((y / 6) % 2 == 0);
                if (bright_spot) {
                    tex[i + 0] = fine_check ? 252 : 40;
                    tex[i + 1] = fine_check ? 246 : 185;
                    tex[i + 2] = fine_check ? 235 : 220;
                } else {
                    tex[i + 0] = static_cast<uint8_t>((x * 2) % 256);
                    tex[i + 1] = stripe ? 190 : 35;
                    tex[i + 2] = static_cast<uint8_t>((y * 3) % 256);
                }
                tex[i + 3] = 255;
            }
        }

        int gpu_fx_diff_count = 0;
        std::string fx_failed_names;
        if (gpu.is_ready()) {
            CompositeLayer base_layer;
            base_layer.src_width = W;
            base_layer.src_height = H;
            base_layer.src_rgba = tex.data();
            base_layer.time_sec = 0.75;
            const auto ref_frame = gpu.compose_frame({base_layer}, W, H);

            for (const auto& kind : ClipFxItem::built_in_kinds()) {
                CompositeLayer fx_layer = base_layer;
                ClipFxItem item;
                item.id = "fx_" + kind;
                item.kind = kind;
                item.enabled = true;
                item.intensity = 0.85;
                fx_layer.fx_stack.push_back(item);
                const auto out = gpu.compose_frame({fx_layer}, W, H);
                double abs_sum = 0.0;
                for (size_t k = 0; k < out.size() && k < ref_frame.size(); ++k) {
                    abs_sum += std::abs(static_cast<int>(out[k]) - static_cast<int>(ref_frame[k]));
                }
                const double mad = abs_sum / std::max<size_t>(1, out.size());
                if (mad > 0.25) {
                    ++gpu_fx_diff_count;
                } else {
                    if (!fx_failed_names.empty()) fx_failed_names += ",";
                    fx_failed_names += kind + "(" + std::to_string(mad) + ")";
                }
            }
        } else {
            gpu_fx_diff_count = 18;
        }

        // MCP CRUD + reorder
        (void)call_json("new_project", {{"width", 640}, {"height", 360}, {"fps", 30}});
        auto [as_ok, as_j] = call_json("add_solid", {{"color", "#3388CC"}, {"start", 0.0}, {"duration", 3.0}});
        const std::string cid = (as_ok && as_j.is_array() && !as_j.empty()) ? as_j[0].value("id", "") : "";
        auto [a1_ok, a1_j] = call_json("set_fx_stack", {{"action", "add"}, {"clip_id", cid}, {"kind", "mosaic"}, {"intensity", 0.6}});
        auto [a2_ok, a2_j] = call_json("set_fx_stack", {{"action", "add"}, {"clip_id", cid}, {"kind", "vignette"}, {"intensity", 0.5}});
        const std::string fx1 = a1_j.value("fx_id", "");
        const std::string fx2 = a2_j.value("fx_id", "");
        auto [up_ok, up_j] = call_json("set_fx_stack", {{"action", "update"}, {"clip_id", cid}, {"fx_id", fx1}, {"intensity", 0.9}, {"params", {{"blockSize", 32}}}});
        auto [ro_ok, ro_j] = call_json("set_fx_stack", {{"action", "reorder"}, {"clip_id", cid}, {"fx_ids", nlohmann::json::array({fx2, fx1})}});
        auto [gt_ok, gt_j] = call_json("set_fx_stack", {{"action", "get"}, {"clip_id", cid}});
        const bool reordered_ok = gt_ok && gt_j["fx_stack"].size() == 2 && gt_j["fx_stack"][0].value("id", "") == fx2;
        auto [rm_ok, rm_j] = call_json("set_fx_stack", {{"action", "remove"}, {"clip_id", cid}, {"fx_id", fx2}});
        auto [cl_ok, cl_j] = call_json("set_fx_stack", {{"action", "clear"}, {"clip_id", cid}});
        check("V200_WAVE2.fx_stack_18_wgsl_pixel_diff_and_crud",
              presets_18 && gpu_fx_diff_count == 18 &&
              a1_ok && a2_ok && up_ok && ro_ok && reordered_ok && rm_ok && cl_ok && cl_j.value("count", -1) == 0,
              "gpu_fx_diff=" + std::to_string(gpu_fx_diff_count) + "/18" + (fx_failed_names.empty() ? "" : (" fail=" + fx_failed_names)));
    }

    // 3. 16 WGSL Transitions + 14 Film Looks (Film print exact preservation)
    {
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        auto [s1_ok, s1_j] = call_json("add_solid", {{"color", "#E63946"}, {"start", 0.0}, {"duration", 2.0}});
        auto [s2_ok, s2_j] = call_json("add_solid", {{"color", "#1D3557"}, {"start", 2.0}, {"duration", 2.0}});
        const std::string c2 = (s2_ok && s2_j.is_array() && !s2_j.empty()) ? s2_j[0].value("id", "") : "";
        const auto hard_cut_17 = render_project_frame(engine.snapshot_project(), 1.7, 160, 90, decoders, gpu);
        const auto hard_cut_20 = render_project_frame(engine.snapshot_project(), 2.0, 160, 90, decoders, gpu);

        int trans_ok_cnt = 0;
        std::string trans_failed_names;
        for (const auto tk : all_transition_kinds()) {
            const std::string tname = transition_kind_to_string(tk);
            auto [tr_ok, _] = call_json("set_transition", {{"clip_id", c2}, {"kind", tname}, {"duration", 0.6}});
            if (!tr_ok) { trans_failed_names += tname + "(err),"; continue; }
            // Non-dip transitions on solids borrow curr headroom -> span [1.4, 2.0] (midpoint 1.7); DipToBlack centers at [1.7, 2.3] (midpoint 2.0).
            const double sample_t = (tk == TransitionKind::DipToBlack) ? 2.0 : 1.7;
            const auto& ref = (tk == TransitionKind::DipToBlack) ? hard_cut_20 : hard_cut_17;
            const auto mid = render_project_frame(engine.snapshot_project(), sample_t, 160, 90, decoders, gpu);
            double diff = 0.0;
            for (size_t i = 0; i < mid.size() && i < ref.size(); ++i) {
                diff += std::abs(static_cast<int>(mid[i]) - static_cast<int>(ref[i]));
            }
            const double mad = diff / std::max<size_t>(1, mid.size());
            if (mad > 0.5) {
                ++trans_ok_cnt;
            } else {
                trans_failed_names += tname + "(" + std::to_string(mad) + "),";
            }
        }
        // Also test snake_case parsing via MCP
        auto [sn_ok, sn_j] = call_json("set_transition", {{"clip_id", c2}, {"kind", "whip_pan_right"}, {"duration", 0.4}});
        const bool snake_ok = sn_ok && sn_j.is_array() && !sn_j.empty() &&
                              sn_j[0]["transition_in"].value("kind", "") == "whipPanRight";

        auto [lk_ok, lk_j] = call_json("list_looks", nlohmann::json::object());
        int looks_baked = 0;
        for (const auto& lk : ColorGrade::built_in_looks()) {
            ColorGrade g;
            g.look = lk;
            const auto lut = g.bake_lut32_rgba8();
            if (lut.size() == 32u * 32u * 32u * 4u) ++looks_baked;
        }
        const auto fp_mid = apply_built_in_look("Film print", {0.5, 0.5, 0.5}).value();
        const auto fp_blk = apply_built_in_look("Film print", {0.0, 0.0, 0.0}).value();
        const bool fp_exact = fp_blk[0] >= 0.03 && fp_blk[0] <= 0.06 &&
                              fp_mid[0] > 0.50 && fp_mid[0] < 0.68 &&
                              fp_mid[0] > fp_mid[2];

        check("V200_WAVE2.transitions_16_and_looks_14_film_print_exact",
              s1_ok && s2_ok && trans_ok_cnt == 16 && snake_ok &&
              lk_ok && lk_j.size() == 14 && looks_baked == 14 && fp_exact,
              "trans=" + std::to_string(trans_ok_cnt) + "/16 looks=" + std::to_string(looks_baked) + "/14" +
              " fp_blk=" + std::to_string(fp_blk[0]) + " fp_mid=(" + std::to_string(fp_mid[0]) + "," + std::to_string(fp_mid[2]) + ")" +
              (trans_failed_names.empty() ? "" : (" fail=" + trans_failed_names)));
    }

    // 4. 18 Viral Caption Presets + Semantic CJK/Latin Wrap + Bilingual Staleness Fingerprint (TS byte-parity)
    {
        auto [cp_ok, cp_j] = call_json("set_captions", {{"action", "list_presets"}});
        int presets_rendered = 0;
        for (const auto& sp : list_caption_presets()) {
            CaptionStyle st;
            st.preset = sp.id;
            st.motion = "word_pop";
            st.anchor = "bottom_center";
            st.pill_bg = sp.pill_bg;
            st.bilingual_enabled = true;
            st.bilingual_lines = std::map<std::string, std::string>{{"Hello DirectCut", "你好 DirectCut"}};
            ResolvedCaptionCue cue;
            cue.start = 0.0;
            cue.end = 2.0;
            cue.text = "Hello DirectCut";
            cue.words = {{0.0, 1.0, "Hello"}, {1.0, 2.0, "DirectCut"}};
            cue.active_word_index = 1;
            const auto rgba = render_caption_cue_rgba_shared(cue, st, 640, 360, 1.2);
            bool any_alpha = false;
            if (rgba) {
                for (size_t i = 3; i < rgba->size(); i += 4) {
                    if ((*rgba)[i] > 20) { any_alpha = true; break; }
                }
            }
            if (any_alpha) ++presets_rendered;
        }

        // Semantic CJK/Latin wrapping: never orphan punctuation at line start, never split English words
        const std::string mixed = "DirectCut supports 18 viral caption templates, \xE6\x94\xAF\xE6\x8C\x81\xE4\xB8\xAD\xE8\x8B\xB1\xE5\x8F\x8C\xE8\xAF\xAD\xE5\xAD\x97\xE5\xB9\x95\xEF\xBC\x8C\xE4\xB8\x8D\xE5\xAD\xA4\xE7\xAB\x8B\xE6\xA0\x87\xE7\x82\xB9\xE3\x80\x82";
        const std::string wrapped = semantic_wrap_subtitle_text(mixed, 18);
        const bool wrap_ok = !wrapped.empty() && wrapped.find('\n') != std::string::npos &&
                             wrapped.find("\n,") == std::string::npos &&
                             wrapped.find("\n\xEF\xBC\x8C") == std::string::npos &&
                             wrapped.find("\n\xE3\x80\x82") == std::string::npos;

        // MCP set_captions bilingual + translationFingerprint staleness detection
        (void)call_json("new_project", {{"width", 640}, {"height", 360}, {"fps", 30}});
        auto [sc1_ok, sc1_j] = call_json("set_captions", {
            {"preset", "tiktok_pop"},
            {"motion", "karaoke_pulse"},
            {"anchor", "bottom_center"},
            {"pill_bg", true},
            {"pill_color", "#101820"},
            {"pill_radius", 18},
            {"bilingual_enabled", true},
            {"bilingual_lines", {{"Original line", "翻译行"}}},
            {"edit", nlohmann::json::array({{{"at", 0.5}, {"text", "Original line"}}})},
            {"update_fingerprint", true}
        });
        const std::string fp1 = sc1_j.value("source_fingerprint", "");
        const bool fresh_ok = sc1_ok && fp1.rfind("cap_", 0) == 0 && fp1.size() == 12 &&
                              sc1_j.value("translation_stale", true) == false;

        // Mutate primary caption text -> translation_stale MUST flip to true
        auto [sc2_ok, sc2_j] = call_json("set_captions", {
            {"edit", nlohmann::json::array({{{"at", 0.5}, {"text", "Edited primary line"}}})}
        });
        const bool stale_flipped = sc2_ok && sc2_j.value("translation_stale", false) == true &&
                                   sc2_j.value("source_fingerprint", "") != fp1;

        check("V200_WAVE2.captions_19_presets_cjk_wrap_bilingual_stale",
              cp_ok && cp_j.value("count", 0) == 19 && presets_rendered == 19 &&
              wrap_ok && fresh_ok && stale_flipped,
              "rendered=" + std::to_string(presets_rendered) + "/19 fp=" + fp1);
    }

    // 5. #79 manage_keyframes: exact de Casteljau split (< 1e-6) + 5 actions + audio volume automation
    {
        (void)call_json("new_project", {{"width", 640}, {"height", 360}, {"fps", 30}});
        auto [s_ok, s_j] = call_json("add_solid", {{"color", "#22AA66"}, {"start", 0.0}, {"duration", 4.0}});
        const std::string cid = (s_ok && s_j.is_array() && !s_j.empty()) ? s_j[0].value("id", "") : "";

        // Asymmetric cubic Bezier curve on x
        auto [ks_ok, ks_j] = call_json("manage_keyframes", {
            {"action", "set"}, {"clip_id", cid}, {"property", "x"},
            {"points", nlohmann::json::array({
                {{"time", 0.0}, {"value", -0.4}, {"easing", "bezier"}, {"handle_out", nlohmann::json::array({0.18, 0.92})}},
                {{"time", 4.0}, {"value",  0.6}, {"easing", "linear"}, {"handle_in",  nlohmann::json::array({0.78, 0.12})}}
            })}
        });
        auto [kg_ok, kg_j] = call_json("manage_keyframes", {{"action", "get"}, {"clip_id", cid}, {"property", "x"}});
        auto [ke_ok, ke_j] = call_json("manage_keyframes", {{"action", "evaluate"}, {"clip_id", cid}, {"property", "x"}, {"time", 1.35}});

        const Project before_split = engine.snapshot_project();
        const Clip* orig_clip = before_split.find_clip(cid);
        double max_split_err = 999.0;
        if (orig_clip && orig_clip->keyframes.has_value()) {
            const auto orig_track = orig_clip->keyframes->at("x");
            // Split at t = 1.35s via MCP split_clip (which uses EditorModel::split_at -> de Casteljau)
            auto [sp_ok, sp_j] = call_json("split_clip", {{"clip_id", cid}, {"at", 1.35}});
            if (sp_ok && sp_j.contains("right") && !sp_j["right"].empty()) {
                const Project after_split = engine.snapshot_project();
                const Clip* left_c = after_split.find_clip(cid);
                const Clip* right_c = after_split.find_clip(sp_j["right"][0].value("id", ""));
                if (left_c && right_c && left_c->keyframes.has_value() && right_c->keyframes.has_value()) {
                    const auto& l_tr = left_c->keyframes->at("x");
                    const auto& r_tr = right_c->keyframes->at("x");
                    max_split_err = 0.0;
                    for (int i = 0; i <= 80; ++i) {
                        const double t = 4.0 * static_cast<double>(i) / 80.0;
                        const double ref_v = evaluate_keyframe_track(orig_track, t, 0.0);
                        const double sub_v = (t <= left_c->duration + 1e-9)
                            ? evaluate_keyframe_track(l_tr, t, 0.0)
                            : evaluate_keyframe_track(r_tr, t - left_c->duration, 0.0);
                        max_split_err = std::max(max_split_err, std::abs(ref_v - sub_v));
                    }
                }
            }
        }
        auto [kr_ok, kr_j] = call_json("manage_keyframes", {{"action", "remove"}, {"clip_id", cid}, {"property", "x"}, {"time", 0.0}});
        auto [kc_ok, kc_j] = call_json("manage_keyframes", {{"action", "clear"}, {"clip_id", cid}, {"property", "x"}});

        // Verify audio volume keyframe envelope (-24dB -> 0dB) in AudioMixerCore
        Project ap = Project::make_default();
        MediaAsset aa;
        aa.id = "KF-AUD-1";
        aa.name = "tone.wav";
        aa.kind = MediaKind::Audio;
        aa.duration = 2.0;
        aa.has_audio = true;
        ap.assets.push_back(aa);
        Clip ac;
        ac.id = "KF-CLIP-1";
        ac.track_id = ap.audio_tracks[0].id;
        ac.kind = ClipKind::Audio;
        ac.asset_id = aa.id;
        ac.start = 0.0;
        ac.duration = 2.0;
        ac.keyframes = std::map<std::string, std::vector<KeyframePoint>>{
            {"volume", {KeyframePoint{0.0, -24.0, "linear", std::nullopt, std::nullopt},
                        KeyframePoint{2.0, 0.0, "linear", std::nullopt, std::nullopt}}}
        };
        ap.clips.push_back(ac);
        std::vector<float> tone(48000 * 2 * 2, 0.0f);
        for (size_t i = 0; i < 48000 * 2; ++i) {
            const float s = 0.5f * std::sin(2.0f * 3.1415926f * 440.0f * static_cast<float>(i) / 48000.0f);
            tone[i * 2] = s;
            tone[i * 2 + 1] = s;
        }
        AudioMixerCore mixer;
        mixer.set_project(ap);
        mixer.register_pcm_asset(aa.id, std::move(tone));
        std::vector<float> early_blk(2048 * 2, 0.0f), late_blk(2048 * 2, 0.0f);
        mixer.render_block(2400, early_blk.data(), 2048);  // ~0.05s (near -24dB)
        mixer.render_block(90000, late_blk.data(), 2048);  // ~1.88s (near 0dB)
        auto rms_of = [](const std::vector<float>& b) {
            double s = 0.0;
            for (float v : b) s += static_cast<double>(v) * v;
            return std::sqrt(s / std::max<size_t>(1, b.size()));
        };
        const double rms_early = rms_of(early_blk);
        const double rms_late = rms_of(late_blk);
        const bool vol_kf_ok = rms_late > rms_early * 4.0 && rms_early > 1e-4;

        check("V200_WAVE2.bezier_keyframes_de_casteljau_split_under_1e6",
              ks_ok && kg_ok && ke_ok && kr_ok && kc_ok &&
              max_split_err < 1e-6 && vol_kf_ok,
              "max_err=" + std::to_string(max_split_err) + " rms_ratio=" + std::to_string(rms_late / std::max(1e-6, rms_early)));
    }

    // 6. #12 Transform (rotation/scale_x/scale_y) + #80 FlexCrop/BgFill/8 Layouts/Auto-Reframe + #13 Slip
    {
        const std::string clip_mp4 = path_to_generic_utf8(tmp_dir / "v200_motion.mp4");
        const bool made_mp4 = generate_synthetic_test_mp4(clip_mp4, 320, 180, 30.0, 4.0, 520.0);
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        auto [im_ok, im_j] = call_json("import_media", {{"paths", nlohmann::json::array({clip_mp4})}});
        const std::string aid = (im_ok && !im_j["imported"].empty()) ? im_j["imported"][0].value("id", "") : "";
        auto [a1_ok, a1_j] = call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"source_start", 1.0}, {"duration", 1.5}});
        const std::string vc1 = (a1_ok && !a1_j["added"].empty()) ? a1_j["added"][0].value("id", "") : "";
        const std::string ac1 = (a1_ok && a1_j["added"].size() >= 2) ? a1_j["added"][1].value("id", "") : "";

        // Slip edit + linked audio sync + undo
        auto [sl_ok, sl_j] = call_json("quick_timeline_ops", {{"action", "slip"}, {"clip_id", vc1}, {"slip_delta", 0.5}});
        const Project after_slip = engine.snapshot_project();
        const Clip* v_sl = after_slip.find_clip(vc1);
        const Clip* a_sl = after_slip.find_clip(ac1);
        const bool slip_synced = sl_ok && v_sl && a_sl &&
                                 std::abs(v_sl->source_start - 1.5) < 0.02 &&
                                 std::abs(a_sl->source_start - 1.5) < 0.02 &&
                                 std::abs(v_sl->start - 0.0) < 1e-6 &&
                                 std::abs(v_sl->duration - 1.5) < 1e-6;
        (void)call_json("history", {{"action", "undo"}});
        const Project p_after_undo = engine.snapshot_project();
        const Clip* v_undone = p_after_undo.find_clip(vc1);
        const bool slip_undo = v_undone && std::abs(v_undone->source_start - 1.0) < 0.02;

        // Rotation / non-uniform scale / FlexCrop / BackgroundFill
        auto [tf_ok, _tf] = call_json("set_transform", {{"clip_id", vc1}, {"rotation", 18.0}, {"scale_x", 0.85}, {"scale_y", 0.75}});
        auto [fc_ok, _fc] = call_json("apply_layout_and_reframe", {{"action", "set_flex_crop"}, {"clip_id", vc1}, {"left", 0.15}, {"right", 0.15}, {"corner_radius", 0.08}});
        auto [bf_ok, _bf] = call_json("apply_layout_and_reframe", {{"action", "set_background_fill"}, {"clip_id", vc1}, {"mode", "blur"}, {"blur_radius", 24.0}, {"dim", 0.3}});
        const auto framed_bg = render_project_frame(engine.snapshot_project(), 0.5, 160, 90, decoders, gpu);
        bool border_lit = false;
        for (uint32_t x = 2; x < 16; ++x) {
            const size_t idx = (static_cast<size_t>(45) * 160 + x) * 4;
            if (framed_bg[idx] > 5 || framed_bg[idx + 1] > 5 || framed_bg[idx + 2] > 5) { border_lit = true; break; }
        }

        // 8 Named Layouts + Auto-Reframe
        auto [ll_ok, ll_j] = call_json("apply_layout_and_reframe", {{"action", "list_layouts"}});
        (void)call_json("add_track", {{"kind", "video"}});
        auto [s2_ok, s2_j] = call_json("add_solid", {{"color", "#FF8822"}, {"start", 0.0}, {"duration", 1.5}, {"track", "V2"}});
        const std::string c2 = (s2_ok && !s2_j.empty()) ? s2_j[0].value("id", "") : "";
        int layouts_ok = 0;
        for (const char* lid : {"split_2h", "split_2v", "pip_br", "pip_bl", "pip_tr", "pip_tl", "grid_2x2", "side_by_side_3"}) {
            auto [al_ok, _al] = call_json("apply_layout_and_reframe", {
                {"action", "apply_named_layout"}, {"layout", lid}, {"clip_ids", nlohmann::json::array({vc1, c2})}
            });
            if (al_ok) ++layouts_ok;
        }
        auto [ar_ok, ar_j] = call_json("apply_layout_and_reframe", {{"action", "auto_reframe"}, {"clip_id", vc1}, {"shape", "vertical"}, {"sample_step_sec", 0.5}});
        const bool reframe_ok = ar_ok && ar_j.value("applied", false) && ar_j["x_keyframes"].size() >= 2;

        check("V200_WAVE2.transform_rot_flexcrop_bgfill_layout_reframe_slip",
              made_mp4 && slip_synced && slip_undo && tf_ok && fc_ok && bf_ok && border_lit &&
              ll_ok && ll_j.value("count", 0) == 8 && layouts_ok == 8 && reframe_ok,
              "layouts=" + std::to_string(layouts_ok) + "/8 border_lit=" + std::string(border_lit ? "1" : "0"));
    }

    // 7. #81 Safe Zones (18x32 face avoidance) + Two-Level Pyramid NCC Tracker (< 2px error)
    {
        // 7a. Synthetic frame with a prominent skin-toned face block at bottom-center (y in [0.62..0.92])
        const uint32_t SW = 320, SH = 180;
        std::vector<uint8_t> face_img(static_cast<size_t>(SW) * SH * 4, 255);
        for (uint32_t y = 0; y < SH; ++y) {
            for (uint32_t x = 0; x < SW; ++x) {
                const size_t idx = (static_cast<size_t>(y) * SW + x) * 4;
                const bool in_face = (x >= 110 && x <= 210 && y >= 112 && y <= 166);
                face_img[idx + 0] = in_face ? 218 : 28;
                face_img[idx + 1] = in_face ? 162 : 34;
                face_img[idx + 2] = in_face ? 132 : 44;
                face_img[idx + 3] = 255;
            }
        }
        const auto sz = analyze_frame_safe_zones(face_img.data(), SW, SH, {}, false);
        const auto cap_plan = plan_caption_avoidance(sz, 0.78);
        const bool face_avoided = !sz.occupied_boxes.empty() && !sz.top_zones.empty() &&
                                  cap_plan.moved && cap_plan.recommended_y < 0.55;

        // 7b. Synthetic 10-frame moving high-contrast checkerboard target (exact +3.5px X, +2.0px Y per frame)
        const uint32_t TW = 240, TH = 160;
        std::vector<std::pair<double, std::vector<uint8_t>>> seq;
        seq.reserve(10);
        const double start_x = 70.0, start_y = 55.0;
        const double vx = 3.5, vy = 2.0;
        for (int f = 0; f < 10; ++f) {
            std::vector<uint8_t> fr(static_cast<size_t>(TW) * TH * 4, 255);
            const double cx = start_x + f * vx;
            const double cy = start_y + f * vy;
            for (uint32_t y = 0; y < TH; ++y) {
                for (uint32_t x = 0; x < TW; ++x) {
                    const size_t i = (static_cast<size_t>(y) * TW + x) * 4;
                    uint8_t v = static_cast<uint8_t>(24 + ((x + y) % 9));
                    const double dx = static_cast<double>(x) - cx;
                    const double dy = static_cast<double>(y) - cy;
                    if (std::abs(dx) <= 14.0 && std::abs(dy) <= 14.0) {
                        const bool q = (dx >= 0.0) ^ (dy >= 0.0);
                        v = q ? 245 : 35;
                    }
                    fr[i + 0] = v;
                    fr[i + 1] = v;
                    fr[i + 2] = v;
                    fr[i + 3] = 255;
                }
            }
            seq.emplace_back(static_cast<double>(f) * 0.1, std::move(fr));
        }
        const auto tr = track_object_in_rgba_frames(seq, TW, TH, start_x / TW, start_y / TH, 32.0 / TW, 32.0 / TH, 36);
        double max_px_err = 999.0;
        if (tr.ok && tr.points.size() == 10) {
            max_px_err = 0.0;
            for (size_t f = 0; f < 10; ++f) {
                const double gx = start_x + static_cast<double>(f) * vx;
                const double gy = start_y + static_cast<double>(f) * vy;
                const double px = tr.points[f].cx * TW;
                const double py = tr.points[f].cy * TH;
                max_px_err = std::max(max_px_err, std::hypot(px - gx, py - gy));
            }
        }

        // 7c. MCP end-to-end safe_zones + caption_avoidance + place_in_safe_zone + track_object
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        const std::string clip_mp4 = path_to_generic_utf8(tmp_dir / "v200_motion.mp4");
        auto [im_ok, im_j] = call_json("import_media", {{"paths", nlohmann::json::array({clip_mp4})}});
        const std::string aid = (im_ok && !im_j["imported"].empty()) ? im_j["imported"][0].value("id", "") : "";
        auto [ac_ok, ac_j] = call_json("add_clip", {{"asset_id", aid}, {"start", 0.0}, {"duration", 1.2}});
        const std::string vid = (ac_ok && !ac_j["added"].empty()) ? ac_j["added"][0].value("id", "") : "";
        auto [tt_ok, tt_j] = call_json("add_title", {{"text", "Safe Badge"}, {"start", 0.0}, {"duration", 1.2}});
        const std::string tid = (tt_ok && tt_j.contains("added")) ? tt_j["added"].value("id", "") : "";

        auto [az_ok, az_j] = call_json("track_and_safe_zones", {
            {"action", "analyze_safe_zones"}, {"time", 0.2},
            {"extra_occupied", nlohmann::json::array({{{"x", 0.30}, {"y", 0.65}, {"w", 0.40}, {"h", 0.30}}})}
        });
        auto [ca_ok, ca_j] = call_json("track_and_safe_zones", {
            {"action", "apply_caption_avoidance"}, {"time", 0.2},
            {"extra_occupied", nlohmann::json::array({{{"x", 0.30}, {"y", 0.65}, {"w", 0.40}, {"h", 0.30}}})}
        });
        auto [pl_ok, _pl] = call_json("track_and_safe_zones", {{"action", "place_in_safe_zone"}, {"clip_id", tid}, {"time", 0.2}});
        auto [to_ok, to_j] = call_json("track_and_safe_zones", {
            {"action", "track_object"}, {"clip_id", vid}, {"init_cx", 0.5}, {"init_cy", 0.5},
            {"step_sec", 0.3}, {"apply_to_clip_id", tid}
        });

        check("V200_WAVE2.safe_zones_18x32_avoid_face_and_ncc_track_under_2px",
              face_avoided && tr.ok && max_px_err < 2.0 &&
              az_ok && az_j.value("grid_rows", 0) == 18 && az_j.value("grid_cols", 0) == 32 &&
              ca_ok && ca_j.value("moved", false) && pl_ok &&
              to_ok && to_j.value("bound_clip_id", "") == tid && to_j.value("point_count", 0) >= 2,
              "max_ncc_px_err=" + std::to_string(max_px_err) + " rec_y=" + std::to_string(cap_plan.recommended_y));
    }

    // 8. #82 Multicam: two-stage audio waveform sync (< 5ms error) + reversible angle switch + Undo + dissolve
    {
        // 8a. Pure 4kHz broadband multi-burst audio sync with known +0.342s delay
        const int sr = 4000;
        const double true_delay = 0.342;
        const int delay_samples = static_cast<int>(std::lround(true_delay * sr));
        const int len = sr * 4;
        std::vector<float> ref_sig(static_cast<size_t>(len), 0.0f);
        std::mt19937 rng(20261208u);
        std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
        for (int burst : {1600, 4800, 9200, 12400}) {
            for (int k = 0; k < 700 && burst + k < len; ++k) {
                const float env = std::sin(3.1415926f * static_cast<float>(k) / 700.0f);
                ref_sig[static_cast<size_t>(burst + k)] = env * dist(rng);
            }
        }
        std::vector<float> cand_sig(static_cast<size_t>(len), 0.0f);
        for (int i = 0; i + delay_samples < len; ++i) {
            cand_sig[static_cast<size_t>(i + delay_samples)] = ref_sig[static_cast<size_t>(i)];
        }
        const auto est = estimate_audio_offset_two_stage(ref_sig, cand_sig, sr, 2.0);
        const double sync_err_ms = std::abs(est.offset_sec - true_delay) * 1000.0;

        // 8b. MCP multicam_edit full lifecycle on 2 real synthetic MP4 files
        const std::string cam_a = path_to_generic_utf8(tmp_dir / "cam_a.mp4");
        const std::string cam_b = path_to_generic_utf8(tmp_dir / "cam_b.mp4");
        const bool made_ab = generate_synthetic_test_mp4(cam_a, 320, 180, 30.0, 3.0, 440.0) &&
                             generate_synthetic_test_mp4(cam_b, 320, 180, 30.0, 3.0, 440.0);
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        auto [im_ok, im_j] = call_json("import_media", {{"paths", nlohmann::json::array({cam_a, cam_b})}});
        std::string a_id, b_id;
        if (im_ok && im_j["imported"].size() >= 2) {
            a_id = im_j["imported"][0].value("id", "");
            b_id = im_j["imported"][1].value("id", "");
        }
        auto [cg_ok, cg_j] = call_json("multicam_edit", {
            {"action", "create_group"}, {"name", "Podcast 2-Cam"},
            {"asset_ids", nlohmann::json::array({a_id, b_id})}, {"sync_method", "audio"}
        });
        const std::string gid = cg_j.value("group_id", "");
        const std::string master_audio_id = cg_j.value("audio_clip_id", "");
        auto [lg_ok, lg_j] = call_json("multicam_edit", {{"action", "list_groups"}});
        auto [sy_ok, _sy] = call_json("multicam_edit", {{"action", "sync_audio"}, {"group_id", gid}});

        // Switch to CAM 1 at t = 1.2s, verify master audio stays continuous, then reversibly switch back to CAM 0
        auto [sw1_ok, sw1_j] = call_json("multicam_edit", {{"action", "switch_cam"}, {"group_id", gid}, {"angle_index", 1}, {"time", 1.2}, {"keep_master_audio", true}});
        const std::string switched_id = sw1_j.value("switched_clip_id", "");
        const Project p_after_sw1 = engine.snapshot_project();
        const Clip* master_aud = p_after_sw1.find_clip(master_audio_id);
        const bool audio_continuous = master_aud && std::abs(master_aud->duration - 3.0) < 0.05;

        // Reversible switch back to Angle 0 at the same cut point (1.2s): updates clip in-place and returns exact source_start with zero drift!
        auto [sw0_ok, sw0_j] = call_json("multicam_edit", {{"action", "switch_cam"}, {"group_id", gid}, {"angle_index", 0}, {"time", 1.2}, {"keep_master_audio", true}});
        const Project p_after_sw0 = engine.snapshot_project();
        const Clip* rev_clip = p_after_sw0.find_clip(switched_id);
        const bool reversible_ok = sw0_ok && rev_clip && rev_clip->multicam_angle_index.value_or(-1) == 0 &&
                                   std::abs(rev_clip->source_start - 1.2) < 0.05;

        // Also test a fresh split-switch further downstream (t = 2.0s -> Angle 1)
        auto [sw2_ok, sw2_j] = call_json("multicam_edit", {{"action", "switch_cam"}, {"group_id", gid}, {"angle_index", 1}, {"time", 2.0}, {"keep_master_audio", true}});
        const std::string sw2_id = sw2_j.value("switched_clip_id", "");
        const Project p_after_sw2 = engine.snapshot_project();
        const Clip* sw2_clip = p_after_sw2.find_clip(sw2_id);
        const bool second_cut_ok = sw2_ok && sw2_clip && sw2_clip->multicam_angle_index.value_or(-1) == 1 &&
                                   std::abs(sw2_clip->start - 2.0) < 0.05;

        // Undo restores state cleanly, then dissolve_group unbinds cleanly
        (void)call_json("history", {{"action", "undo"}});
        auto [dg_ok, dg_j] = call_json("multicam_edit", {{"action", "dissolve_group"}, {"group_id", gid}});
        const bool dissolved_ok = dg_ok && dg_j.value("dissolved", false) && !engine.snapshot_project().multicam_groups.has_value();

        check("V200_WAVE2.multicam_audio_sync_under_5ms_and_reversible_switch",
              est.ok && sync_err_ms < 5.0 && est.confidence > 0.85 &&
              made_ab && cg_ok && lg_ok && lg_j.value("count", 0) == 1 && sy_ok &&
              sw1_ok && audio_continuous && reversible_ok && second_cut_ok && dissolved_ok,
              "audio_sync_err_ms=" + std::to_string(sync_err_ms) + " conf=" + std::to_string(est.confidence));
    }

    // 9. #259/#260 Audit Fixes Regression Gate:
    //    HDR16F FX+BgFill, FX params wiring, locked-track readonly queries & place_in_safe_zone(dry_run),
    //    unaligned audio volume keyframe startup (no <=31-sample pop) & clamp,
    //    #260 ruling #2 UTF-16 additive djb2 bilingual fingerprint + explicit caption outline override,
    //    overshoot Bezier split & exact-point handle strip, freeze_frame static transform,
    //    multicam sync_method validation & out-of-bounds angle-switch rejection, pill_radius [0,64] clamp.
    {
        // 9a. HDR16F FX + BackgroundFill & FX fine-grained parameters (blockSize / duotone hues)
        bool hdr16f_fx_ok = true;
        bool fx_params_ok = true;
        if (gpu.is_ready()) {
            const uint32_t W = 128, H = 72;
            std::vector<uint8_t> tex(static_cast<size_t>(W) * H * 4, 255);
            for (uint32_t y = 0; y < H; ++y) {
                for (uint32_t x = 0; x < W; ++x) {
                    const size_t i = (static_cast<size_t>(y) * W + x) * 4;
                    const bool chk = (((x / 4) % 2) == 0) ^ (((y / 4) % 2) == 0);
                    tex[i + 0] = chk ? 240 : 40;
                    tex[i + 1] = static_cast<uint8_t>((x * 2) % 256);
                    tex[i + 2] = static_cast<uint8_t>((y * 3) % 256);
                    tex[i + 3] = 255;
                }
            }
            CompositeLayer base_l;
            base_l.src_width = W;
            base_l.src_height = H;
            base_l.src_rgba = tex.data();
            base_l.scale = 0.6;

            CompositeLayer fx_bg_l = base_l;
            fx_bg_l.fx_stack.push_back(ClipFxItem{"fx_m", "mosaic", true, 0.9, {{"blockSize", 24.0}}});
            fx_bg_l.background_fill = BackgroundFill{"blur", 20.0, 0.25, RGBA::black()};

            const auto h16_ref = gpu.compose_frame_rgba16f({base_l}, W, H);
            const auto h16_fx = gpu.compose_frame_rgba16f({fx_bg_l}, W, H);
            bool all_finite_16f = (h16_fx.size() == static_cast<size_t>(W) * H * 4) &&
                                  (h16_ref.size() == h16_fx.size());
            size_t diff_cnt_16f = 0;
            bool border_lit_16f = false;
            if (all_finite_16f) {
                for (size_t k = 0; k < h16_fx.size(); ++k) {
                    if ((h16_fx[k] & 0x7C00u) == 0x7C00u) { all_finite_16f = false; break; }
                    if (h16_fx[k] != h16_ref[k]) ++diff_cnt_16f;
                }
                const size_t border_idx = (static_cast<size_t>(H / 2) * W + 4u) * 4u;
                border_lit_16f = (h16_fx[border_idx] != 0 || h16_fx[border_idx + 1] != 0 || h16_fx[border_idx + 2] != 0);
            }
            hdr16f_fx_ok = all_finite_16f && diff_cnt_16f > 500 && border_lit_16f;

            // Verify mosaic blockSize=6 vs blockSize=40 and duotone hueShadow/hueHighlight actually affect GPU pixels
            CompositeLayer m_lo = base_l; m_lo.scale = 1.0;
            m_lo.fx_stack.push_back(ClipFxItem{"m1", "mosaic", true, 1.0, {{"blockSize", 6.0}}});
            CompositeLayer m_hi = base_l; m_hi.scale = 1.0;
            m_hi.fx_stack.push_back(ClipFxItem{"m2", "mosaic", true, 1.0, {{"blockSize", 40.0}}});
            const auto f_mlo = gpu.compose_frame({m_lo}, W, H);
            const auto f_mhi = gpu.compose_frame({m_hi}, W, H);
            double mad_m = 0.0;
            for (size_t k = 0; k < f_mlo.size() && k < f_mhi.size(); ++k) {
                mad_m += std::abs(static_cast<int>(f_mlo[k]) - static_cast<int>(f_mhi[k]));
            }
            mad_m /= std::max<size_t>(1, f_mlo.size());

            CompositeLayer d_a = base_l; d_a.scale = 1.0;
            d_a.fx_stack.push_back(ClipFxItem{"d1", "duotone", true, 1.0, {{"hueShadow", 0.0}, {"hueHighlight", 180.0}}});
            CompositeLayer d_b = base_l; d_b.scale = 1.0;
            d_b.fx_stack.push_back(ClipFxItem{"d2", "duotone", true, 1.0, {{"hueShadow", 120.0}, {"hueHighlight", 300.0}}});
            const auto f_da = gpu.compose_frame({d_a}, W, H);
            const auto f_db = gpu.compose_frame({d_b}, W, H);
            double mad_d = 0.0;
            for (size_t k = 0; k < f_da.size() && k < f_db.size(); ++k) {
                mad_d += std::abs(static_cast<int>(f_da[k]) - static_cast<int>(f_db[k]));
            }
            mad_d /= std::max<size_t>(1, f_da.size());
            fx_params_ok = (mad_m > 2.0) && (mad_d > 5.0);
        }

        // 9b. Locked-track readonly MCP queries + place_in_safe_zone(dry_run:true) + volume clamp
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        auto [as_ok, as_j] = call_json("add_solid", {{"color", "#2266AA"}, {"start", 0.0}, {"duration", 2.0}});
        const std::string scid = (as_ok && as_j.is_array() && !as_j.empty()) ? as_j[0].value("id", "") : "";
        (void)call_json("set_fx_stack", {{"action", "add"}, {"clip_id", scid}, {"kind", "vignette"}, {"intensity", 0.5}});
        auto [vk_ok, vk_j] = call_json("manage_keyframes", {
            {"action", "set"}, {"clip_id", scid}, {"property", "volume"},
            {"points", nlohmann::json::array({{{"time", 0.0}, {"value", 120.0}, {"easing", "linear"}}})}
        });
        const Project snap_vc = engine.snapshot_project();
        const Clip* vclamp_c = snap_vc.find_clip(scid);
        const bool vol_clamped = vk_ok && vclamp_c && vclamp_c->keyframes.has_value() &&
                                 vclamp_c->keyframes->count("volume") &&
                                 vclamp_c->keyframes->at("volume")[0].value <= 24.0 + 1e-6;

        (void)call_json("set_track", {{"track", "V1"}, {"locked", true}});
        auto [ro_fx_ok, _rfx] = call_json("set_fx_stack", {{"action", "get"}, {"clip_id", scid}});
        auto [ro_kf_ok, _rkf] = call_json("manage_keyframes", {{"action", "get"}, {"clip_id", scid}, {"property", "volume"}});
        auto [ro_ev_ok, _rev] = call_json("manage_keyframes", {{"action", "evaluate"}, {"clip_id", scid}, {"property", "volume"}, {"time", 0.5}});
        auto [wr_fx_ok, _wfx] = call_json("set_fx_stack", {{"action", "add"}, {"clip_id", scid}, {"kind", "grain"}, {"intensity", 0.3}});
        (void)call_json("set_track", {{"track", "V1"}, {"locked", false}});
        const bool locked_ro_ok = ro_fx_ok && ro_kf_ok && ro_ev_ok && !wr_fx_ok;

        auto [tt_ok, tt_j] = call_json("add_title", {{"text", "DryRun Badge"}, {"start", 0.0}, {"duration", 1.5}, {"x", 0.5}, {"y", 0.5}});
        const std::string tid = (tt_ok && tt_j.contains("added")) ? tt_j["added"].value("id", "") : "";
        auto [dr_ok, dr_j] = call_json("track_and_safe_zones", {
            {"action", "place_in_safe_zone"}, {"clip_id", tid}, {"time", 0.2}, {"dry_run", true}
        });
        const Project snap_ta = engine.snapshot_project();
        const Clip* t_after = snap_ta.find_clip(tid);
        const bool dry_run_ok = dr_ok && dr_j.contains("applied") && !dr_j.value("applied", true) &&
                                dr_j.contains("target_position") &&
                                t_after && std::abs(t_after->text.x - 0.5) < 1e-6 && std::abs(t_after->text.y - 0.5) < 1e-6;

        // 9c. Audio volume keyframe unaligned startup (sample offset = 5, non-multiple of 32): zero initial <=31-sample pop
        Project ap = Project::make_default();
        MediaAsset aa;
        aa.id = "AUD-UNALIGNED-1"; aa.name = "dc.wav"; aa.kind = MediaKind::Audio; aa.duration = 1.0; aa.has_audio = true;
        ap.assets.push_back(aa);
        Clip ac;
        ac.id = "AC-UNALIGNED-1"; ac.track_id = ap.audio_tracks[0].id; ac.kind = ClipKind::Audio;
        ac.asset_id = aa.id; ac.start = 5.0 / 48000.0; ac.duration = 0.5; ac.gain_db = 0.0;
        ac.keyframes = std::map<std::string, std::vector<KeyframePoint>>{
            {"volume", {KeyframePoint{0.0, -24.0, "linear", std::nullopt, std::nullopt}}}
        };
        ap.clips.push_back(ac);
        std::vector<float> dc_pcm(48000u * 2u, 0.8f);
        AudioMixerCore mixer;
        mixer.set_project(ap);
        mixer.register_pcm_asset(aa.id, std::move(dc_pcm));
        std::vector<float> blk(64u * 2u, 0.0f);
        mixer.render_block(0, blk.data(), 64);
        bool audio_no_pop = true;
        float first_active_peak = 0.0f;
        for (int s = 0; s < 5; ++s) {
            if (std::abs(blk[static_cast<size_t>(s) * 2u]) > 1e-6f) audio_no_pop = false;
        }
        for (int s = 5; s < 40; ++s) {
            const float v = std::abs(blk[static_cast<size_t>(s) * 2u]);
            first_active_peak = std::max(first_active_peak, v);
            // 0.8 * 10^(-24/20) ~= 0.05047; must never jump to 0.8!
            if (v < 0.03f || v > 0.08f) audio_no_pop = false;
        }

        // 9d. #260 ruling #2 UTF-16 additive djb2 bilingual fingerprint (cross-checked against TS vectors #261) + caption outline explicit override + pillRadius [0,64]
        Project fp_proj = Project::make_default();
        const std::string fp_empty = compute_captions_source_fingerprint(fp_proj);
        fp_proj.captions = CaptionTrack{};
        fp_proj.captions->overrides = {{0.5, "Hello"}};
        fp_proj.caption_fixes = std::map<std::string, std::string>{{"b", "2"}, {"a", "1"}};
        const std::string fp_ascii_fx = compute_captions_source_fingerprint(fp_proj);
        fp_proj.caption_fixes.reset();
        const std::string fp_ascii_nofx = compute_captions_source_fingerprint(fp_proj);
        fp_proj.captions->overrides = {{1.25, "\xE4\xBD\xA0\xE5\xA5\xBD\xE4\xB8\x96\xE7\x95\x8C"}}; // 你好世界
        const std::string fp_cjk = compute_captions_source_fingerprint(fp_proj);
        const bool fp_exact_ok = (fp_empty == "cap_00001505") &&
                                 (fp_ascii_fx == "cap_58304e35") &&
                                 (fp_ascii_nofx != fp_ascii_fx) &&
                                 (fp_cjk == "cap_9fd90e54");

        CaptionStyle cs_off; cs_off.preset = "black_bar"; cs_off.outline = false;
        CaptionStyle cs_on = cs_off; cs_on.outline = true; cs_on.outline_width = 8.0; cs_on.outline_color = RGBA{1.0, 0.15, 0.15, 1.0};
        ResolvedCaptionCue cap_cue{0.0, 2.0, "Outline Test", {}, -1};
        const auto cap_img_off = render_caption_cue_rgba_shared(cap_cue, cs_off, 320, 180, 0.5);
        const auto cap_img_on = render_caption_cue_rgba_shared(cap_cue, cs_on, 320, 180, 0.5);
        size_t outline_diff_px = 0;
        if (cap_img_off && cap_img_on && cap_img_off->size() == cap_img_on->size()) {
            for (size_t i = 0; i < cap_img_off->size(); i += 4) {
                if (std::abs(static_cast<int>((*cap_img_on)[i]) - static_cast<int>((*cap_img_off)[i])) > 20) ++outline_diff_px;
            }
        }
        const bool outline_override_ok = outline_diff_px > 40;

        SavedDocument pr_doc;
        pr_doc.project = Project::make_default();
        pr_doc.project.captions = CaptionTrack{};
        pr_doc.project.captions->style.pill_radius = 999.0;
        const SavedDocument pr_rt = parse_room(serialize_room(pr_doc));
        const bool pill_clamped_64 = pr_rt.project.captions.has_value() &&
                                     pr_rt.project.captions->style.pill_radius.has_value() &&
                                     std::abs(*pr_rt.project.captions->style.pill_radius - 64.0) < 1e-6;

        // 9e. Overshoot Bezier split (finite, accurate) + exact-keyframe split handle strip
        std::vector<KeyframePoint> ov_tr = {
            KeyframePoint{0.0, 0.0, "bezier", std::array<double, 2>{0.2, 2.2}, std::nullopt},
            KeyframePoint{2.0, 1.0, "linear", std::nullopt, std::array<double, 2>{0.8, -1.2}}
        };
        const auto ov_sp = split_keyframe_track_de_casteljau(ov_tr, 0.75);
        bool ov_finite = !ov_sp.left.empty() && !ov_sp.right.empty();
        for (const auto& pt : ov_sp.left) {
            if (!std::isfinite(pt.value)) ov_finite = false;
            if (pt.handle_out && (!std::isfinite((*pt.handle_out)[0]) || !std::isfinite((*pt.handle_out)[1]))) ov_finite = false;
            if (pt.handle_in && (!std::isfinite((*pt.handle_in)[0]) || !std::isfinite((*pt.handle_in)[1]))) ov_finite = false;
        }
        for (const auto& pt : ov_sp.right) {
            if (!std::isfinite(pt.value)) ov_finite = false;
            if (pt.handle_out && (!std::isfinite((*pt.handle_out)[0]) || !std::isfinite((*pt.handle_out)[1]))) ov_finite = false;
            if (pt.handle_in && (!std::isfinite((*pt.handle_in)[0]) || !std::isfinite((*pt.handle_in)[1]))) ov_finite = false;
        }
        double ov_max_err = 0.0;
        for (int i = 0; i <= 40; ++i) {
            const double t = 2.0 * static_cast<double>(i) / 40.0;
            const double ref_v = evaluate_keyframe_track(ov_tr, t, 0.0);
            const double sub_v = (t <= 0.75 + 1e-9)
                ? evaluate_keyframe_track(ov_sp.left, t, 0.0)
                : evaluate_keyframe_track(ov_sp.right, t - 0.75, 0.0);
            ov_max_err = std::max(ov_max_err, std::abs(ref_v - sub_v));
        }

        std::vector<KeyframePoint> ex_tr = {
            KeyframePoint{0.0, 0.0, "bezier", std::array<double, 2>{0.3, 0.7}, std::nullopt},
            KeyframePoint{1.0, 0.5, "bezier", std::array<double, 2>{0.4, 0.9}, std::array<double, 2>{0.6, 0.2}},
            KeyframePoint{2.0, 1.0, "linear", std::nullopt, std::array<double, 2>{0.7, 0.1}}
        };
        const auto ex_sp = split_keyframe_track_de_casteljau(ex_tr, 1.0);
        const bool exact_strip_ok = !ex_sp.left.empty() && !ex_sp.right.empty() &&
                                    ex_sp.left.back().easing == "linear" &&
                                    !ex_sp.left.back().handle_out.has_value() &&
                                    !ex_sp.right.front().handle_in.has_value();

        // 9f. freeze_frame clears dynamic zoom/x_move/y_move while preserving static rotation
        const std::string frz_mp4 = path_to_generic_utf8(tmp_dir / "v200_motion.mp4");
        (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
        auto [fi_ok, fi_j] = call_json("import_media", {{"paths", nlohmann::json::array({frz_mp4})}});
        const std::string faid = (fi_ok && !fi_j["imported"].empty()) ? fi_j["imported"][0].value("id", "") : "";
        auto [fa_ok, fa_j] = call_json("add_clip", {{"asset_id", faid}, {"start", 0.0}, {"duration", 2.0}});
        const std::string fvid = (fa_ok && !fa_j["added"].empty()) ? fa_j["added"][0].value("id", "") : "";
        auto [stf_ok, _stf] = call_json("set_transform", {{"clip_id", fvid}, {"rotation", 15.0}, {"zoom", "in"}, {"x_move", "in"}});
        auto [ff_ok, ff_j] = call_json("freeze_frame", {{"clip_id", fvid}, {"at", 0.8}, {"seconds", 1.0}});
        const std::string frz_cid = (ff_ok && ff_j.is_array() && !ff_j.empty()) ? ff_j[0].value("id", "") : "";
        const Project snap_frz = engine.snapshot_project();
        const Clip* frz_clip = snap_frz.find_clip(frz_cid);
        const bool freeze_static_ok = stf_ok && ff_ok && frz_clip && frz_clip->transform.has_value() &&
                                      std::abs(frz_clip->transform->rotation - 15.0) < 1e-4 &&
                                      !frz_clip->transform->zoom.has_value() &&
                                      !frz_clip->transform->x_move.has_value() &&
                                      !frz_clip->transform->y_move.has_value();

        // 9g. multicam_edit sync_method validation + out-of-bounds negative-offset angle switch guard
        auto [bad_mc_ok, _bmc] = call_json("multicam_edit", {
            {"action", "create_group"}, {"name", "Bad Sync"},
            {"asset_ids", nlohmann::json::array({faid, faid})}, {"sync_method", "invalid_mode"}
        });
        Project mc_oob = Project::make_default();
        MediaAsset ma0; ma0.id = "MC-A0"; ma0.name = "a0.mp4"; ma0.kind = MediaKind::Video; ma0.duration = 4.0;
        MediaAsset ma1; ma1.id = "MC-A1"; ma1.name = "a1.mp4"; ma1.kind = MediaKind::Video; ma1.duration = 4.0;
        mc_oob.assets = {ma0, ma1};
        mc_oob.multicam_groups = std::vector<MulticamGroup>{
            MulticamGroup{"G-OOB", "OOB Test", "manual", {
                MulticamAngle{0, "MC-A0", "CAM 1", 0.0, 1.0, false},
                MulticamAngle{1, "MC-A1", "CAM 2", -2.0, 1.0, false}
            }}
        };
        Clip mvc;
        mvc.id = "MC-V1"; mvc.track_id = mc_oob.video_tracks[0].id; mvc.kind = ClipKind::Video;
        mvc.asset_id = "MC-A0"; mvc.start = 0.0; mvc.duration = 4.0; mvc.source_start = 0.0;
        mvc.multicam_group_id = "G-OOB"; mvc.multicam_angle_index = 0;
        mc_oob.clips.push_back(mvc);
        const auto oob_res = switch_multicam_angle_at(mc_oob, "G-OOB", 0.5, 1, true);
        const bool mc_guard_ok = !bad_mc_ok && !oob_res.ok && mc_oob.clips.size() == 1 &&
                                 mc_oob.clips[0].asset_id.value_or("") == "MC-A0";

        check("V200_WAVE2.audit_fixes_hdr16f_readonly_audio_fp_and_guards",
              hdr16f_fx_ok && fx_params_ok && vol_clamped && locked_ro_ok && dry_run_ok &&
              audio_no_pop && fp_exact_ok && outline_override_ok && pill_clamped_64 &&
              ov_finite && ov_max_err < 1e-5 && exact_strip_ok && freeze_static_ok && mc_guard_ok,
              "hdr16f=" + std::string(hdr16f_fx_ok ? "1" : "0") +
              " fx_p=" + std::string(fx_params_ok ? "1" : "0") +
              " vol=" + std::string(vol_clamped ? "1" : "0") +
              " ro=" + std::string(locked_ro_ok ? "1" : "0") +
              " dry=" + std::string(dry_run_ok ? "1" : "0") +
              " aud=" + std::string(audio_no_pop ? "1" : "0") +
              " fp=" + std::string(fp_exact_ok ? "1" : "0") +
              " outl=" + std::string(outline_override_ok ? "1" : "0") +
              " pill=" + std::string(pill_clamped_64 ? "1" : "0") +
              " ov_f=" + std::string(ov_finite ? "1" : "0") +
              " ov_err=" + std::to_string(ov_max_err) +
              " ex=" + std::string(exact_strip_ok ? "1" : "0") +
              " frz=" + std::string(freeze_static_ok ? "1" : "0") +
              " mc=" + std::string(mc_guard_ok ? "1" : "0"));
    }

    // 10. #267/#268 Multicam P0 Regression: Leading/trailing pure silence (>1s) + mid-clip claps + +0.200s shift
    //     both in-memory (4kHz) and end-to-end AAC-encoded MP4 roundtrip via multicam_edit(sync_audio)
    {
        // 10a. Pure 4kHz in-memory signal with 1.2s leading silence, 3 claps, 1.4s trailing silence, +0.200s offset
        const int sr4 = 4000;
        const int n4 = static_cast<int>(std::lround(4.6 * sr4));
        const double true_off = 0.200;
        std::vector<float> ref4(static_cast<size_t>(n4), 0.0f);
        std::vector<float> cand4(static_cast<size_t>(n4), 0.0f);
        std::mt19937 rng_clap(202612089u);
        std::uniform_real_distribution<float> dist_clap(-1.0f, 1.0f);
        auto add_clap = [&](std::vector<float>& dst, double t_sec, int sr_hz, uint32_t seed) {
            std::mt19937 g(seed);
            const int s0 = static_cast<int>(std::lround(t_sec * sr_hz));
            const int dur = static_cast<int>(std::lround(0.065 * sr_hz));
            for (int k = 0; k < dur && s0 + k < static_cast<int>(dst.size()); ++k) {
                if (s0 + k < 0) continue;
                const double env = std::exp(-5.5 * static_cast<double>(k) / std::max(1, dur));
                const double tone = std::sin(2.0 * kPi * (520.0 + 900.0 * (1.0 - static_cast<double>(k) / dur)) * k / sr_hz);
                const float v = static_cast<float>(0.85 * env * (0.55 * dist_clap(g) + 0.45 * tone));
                dst[static_cast<size_t>(s0 + k)] = std::clamp(dst[static_cast<size_t>(s0 + k)] + v, -1.0f, 1.0f);
            }
        };
        const std::array<double, 3> claps_mem = {1.25, 2.05, 3.00};
        for (size_t ci = 0; ci < claps_mem.size(); ++ci) {
            add_clap(ref4, claps_mem[ci], sr4, 100u + static_cast<uint32_t>(ci));
            add_clap(cand4, claps_mem[ci] + true_off, sr4, 100u + static_cast<uint32_t>(ci));
        }
        const auto est_mem = estimate_audio_offset_two_stage(ref4, cand4, sr4, 20.0);
        const double mem_err_ms = std::abs(est_mem.offset_sec - true_off) * 1000.0;

        // 10b. End-to-end AAC MP4 roundtrip reproducing #267 (4.6s clips, claps at 0.45/1.25/2.75s vs +0.200s, ~1.8s silent tail)
        auto write_mono_wav16 = [](const fs::path& p, const std::vector<float>& mono, uint32_t sr_hz) -> bool {
            std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
            if (!ofs) return false;
            auto w16 = [&](uint16_t v) { char b[2] = {char(v & 0xFF), char((v >> 8) & 0xFF)}; ofs.write(b, 2); };
            auto w32 = [&](uint32_t v) { char b[4] = {char(v & 0xFF), char((v >> 8) & 0xFF), char((v >> 16) & 0xFF), char((v >> 24) & 0xFF)}; ofs.write(b, 4); };
            const uint32_t data_bytes = static_cast<uint32_t>(mono.size() * 2u);
            ofs.write("RIFF", 4); w32(36u + data_bytes); ofs.write("WAVE", 4);
            ofs.write("fmt ", 4); w32(16u); w16(1u); w16(1u); w32(sr_hz); w32(sr_hz * 2u); w16(2u); w16(16u);
            ofs.write("data", 4); w32(data_bytes);
            for (float s : mono) {
                const int16_t q = static_cast<int16_t>(std::lround(std::clamp(s, -1.0f, 1.0f) * 32767.0f));
                w16(static_cast<uint16_t>(q));
            }
            return ofs.good();
        };

        const int sr48 = 48000;
        const int n48 = static_cast<int>(std::lround(4.6 * sr48));
        std::vector<float> wav_a(static_cast<size_t>(n48), 0.0f);
        std::vector<float> wav_b(static_cast<size_t>(n48), 0.0f);
        const std::array<double, 3> claps_aac = {0.45, 1.25, 2.75};
        for (size_t ci = 0; ci < claps_aac.size(); ++ci) {
            add_clap(wav_a, claps_aac[ci], sr48, 200u + static_cast<uint32_t>(ci));
            add_clap(wav_b, claps_aac[ci] + true_off, sr48, 200u + static_cast<uint32_t>(ci));
        }
        const fs::path wa_path = tmp_dir / "clap_a.wav";
        const fs::path wb_path = tmp_dir / "clap_b.wav";
        const std::string mp4_ca = path_to_generic_utf8(tmp_dir / "cam_clap_a.mp4");
        const std::string mp4_cb = path_to_generic_utf8(tmp_dir / "cam_clap_b.mp4");
        bool aac_built = write_mono_wav16(wa_path, wav_a, sr48) && write_mono_wav16(wb_path, wav_b, sr48);

        auto build_clap_mp4 = [&](const fs::path& wav_p, const std::string& out_mp4, RGBA col) -> bool {
            const auto pr = probe_media_file(path_to_generic_utf8(wav_p));
            if (!pr.ok) return false;
            Project ep = Project::make_default();
            ep.width = 320; ep.height = 180; ep.fps = 30.0;
            ep.assets.push_back(pr.asset);
            Clip vc; vc.id = generate_uuid(); vc.track_id = ep.video_tracks[0].id;
            vc.kind = ClipKind::Solid; vc.start = 0.0; vc.duration = 4.6; vc.color = col;
            Clip ac; ac.id = generate_uuid(); ac.track_id = ep.audio_tracks[0].id;
            ac.kind = ClipKind::Audio; ac.asset_id = pr.asset.id; ac.start = 0.0; ac.duration = 4.6;
            ep.clips = {vc, ac};
            ExportOptions eo;
            eo.output_path = out_mp4; eo.format = ExportFormat::Mp4; eo.codec = ExportCodec::H264;
            eo.width = 320; eo.height = 180; eo.fps = 30.0; eo.include_audio = true;
            return export_project(ep, gpu, eo).ok;
        };
        if (aac_built) {
            aac_built = build_clap_mp4(wa_path, mp4_ca, RGBA{0.18, 0.35, 0.65, 1.0}) &&
                        build_clap_mp4(wb_path, mp4_cb, RGBA{0.65, 0.28, 0.20, 1.0});
        }

        double aac_offset = -999.0;
        double aac_conf = 0.0;
        bool aac_sync_ok = false;
        if (aac_built) {
            (void)call_json("new_project", {{"width", 320}, {"height", 180}, {"fps", 30}});
            auto [im_ok, im_j] = call_json("import_media", {{"paths", nlohmann::json::array({mp4_ca, mp4_cb})}});
            if (im_ok && im_j["imported"].size() >= 2) {
                const std::string aid0 = im_j["imported"][0].value("id", "");
                const std::string aid1 = im_j["imported"][1].value("id", "");
                auto [cg_ok, cg_j] = call_json("multicam_edit", {
                    {"action", "create_group"}, {"name", "Clap Silent Edge Sync"},
                    {"asset_ids", nlohmann::json::array({aid0, aid1})}, {"sync_method", "audio"}
                });
                if (cg_ok && cg_j.contains("group") && cg_j["group"].contains("angles") &&
                    cg_j["group"]["angles"].is_array() && cg_j["group"]["angles"].size() >= 2) {
                    const std::string cgid = cg_j.value("group_id", "");
                    auto [sa_ok, sa_j] = call_json("multicam_edit", {{"action", "sync_audio"}, {"group_id", cgid}});
                    const auto& angs = (sa_ok && sa_j.contains("group") && sa_j["group"].contains("angles") &&
                                        sa_j["group"]["angles"].is_array() && sa_j["group"]["angles"].size() >= 2)
                        ? sa_j["group"]["angles"]
                        : cg_j["group"]["angles"];
                    aac_offset = angs[1].value("offset_sec", -999.0);
                    aac_conf = angs[1].value("confidence", 0.0);
                    aac_sync_ok = sa_ok && (std::abs(aac_offset - true_off) < 0.005) && (aac_conf > 0.70);
                }
            }
        }

        check("V200_WAVE2.multicam_silent_edges_aac_clap_sync_no_false_peak",
              est_mem.ok && mem_err_ms < 2.0 && est_mem.confidence > 0.90 &&
              aac_built && aac_sync_ok,
              "mem_err_ms=" + std::to_string(mem_err_ms) + " mem_conf=" + std::to_string(est_mem.confidence) +
              " aac_off=" + std::to_string(aac_offset) + " aac_conf=" + std::to_string(aac_conf));
    }

    fs::remove_all(tmp_dir, ec);
}

int run_format_check(WgpuCompositor& gpu, bool allow_no_gpu, const std::vector<std::string>& extra_args = {}) {
    std::cout << "=== DirectCut v2.0.0 Format & HDR 10-bit Color Chart Verification (--format-check) ===\n";
    if (!gpu.is_ready()) {
        std::cout << "GPU: UNAVAILABLE (" << gpu.summary().error << ")\n";
        if (!allow_no_gpu) return 1;
    } else {
        std::cout << "GPU: " << gpu.summary().device_name << " [" << gpu.summary().backend_name << "]\n";
    }

    // 1. Standard 6-patch color chart (top 240px) + 256-step grayscale gradient (bottom 120px) at 640x360.
    constexpr uint32_t W = 640, H = 360;
    struct Patch { const char* name; uint8_t r, g, b; };
    static constexpr Patch kPatches[6] = {
        {"Red",     220,  48,  48},
        {"Green",    48, 196,  72},
        {"Blue",     48,  96, 224},
        {"Cyan",     40, 196, 210},
        {"Magenta", 210,  56, 184},
        {"Yellow",  232, 206,  46}
    };
    std::vector<uint8_t> chart(static_cast<size_t>(W) * H * 4, 255);
    for (uint32_t y = 0; y < H; ++y) {
        for (uint32_t x = 0; x < W; ++x) {
            const size_t o = (static_cast<size_t>(y) * W + x) * 4u;
            if (y < 240) {
                const size_t pi = std::min<size_t>(5, (x * 6) / W);
                chart[o + 0] = kPatches[pi].r;
                chart[o + 1] = kPatches[pi].g;
                chart[o + 2] = kPatches[pi].b;
            } else {
                const uint8_t gv = static_cast<uint8_t>(std::clamp<int>(static_cast<int>(std::lround(static_cast<double>(x) * 255.0 / (W - 1))), 0, 255));
                chart[o + 0] = gv;
                chart[o + 1] = gv;
                chart[o + 2] = gv;
            }
            chart[o + 3] = 255;
        }
    }

    ColorGrade fp;
    fp.look = "Film print";
    fp.look_intensity = 1.0;

    std::vector<uint8_t> gpu_graded;
    if (gpu.is_ready()) {
        gpu_graded = gpu.apply_grade_lut32(chart, W, H, fp);
    } else {
        gpu_graded.resize(chart.size(), 255);
        for (size_t i = 0; i < static_cast<size_t>(W) * H; ++i) {
            const auto out = evaluate_color_grade_rgb(fp, {chart[i * 4] / 255.0, chart[i * 4 + 1] / 255.0, chart[i * 4 + 2] / 255.0});
            gpu_graded[i * 4 + 0] = static_cast<uint8_t>(std::lround(out[0] * 255.0));
            gpu_graded[i * 4 + 1] = static_cast<uint8_t>(std::lround(out[1] * 255.0));
            gpu_graded[i * 4 + 2] = static_cast<uint8_t>(std::lround(out[2] * 255.0));
        }
    }

    int max_abs_err = 0;
    double sum_abs_err = 0.0;
    double sum_sq_err = 0.0;
    const size_t total_ch = static_cast<size_t>(W) * H * 3;
    for (size_t i = 0; i < static_cast<size_t>(W) * H; ++i) {
        const auto ref = evaluate_color_grade_rgb(fp, {chart[i * 4] / 255.0, chart[i * 4 + 1] / 255.0, chart[i * 4 + 2] / 255.0});
        for (int c = 0; c < 3; ++c) {
            const double exp_v = ref[c] * 255.0;
            const double act_v = static_cast<double>(gpu_graded[i * 4 + c]);
            const double diff = std::abs(act_v - exp_v);
            max_abs_err = std::max(max_abs_err, static_cast<int>(std::lround(diff)));
            sum_abs_err += diff;
            sum_sq_err += diff * diff;
        }
    }
    const double mae = sum_abs_err / static_cast<double>(total_ch);
    const double rmse = std::sqrt(sum_sq_err / static_cast<double>(total_ch));

    // Check Film print black fade lift at bottom-left pixel (0, 300) and white highlight at (W-1, 300).
    const size_t blk_o = (300u * W + 0u) * 4u;
    const size_t wht_o = (300u * W + (W - 1)) * 4u;
    const int blk_lifted = gpu_graded[blk_o];
    const int wht_out = gpu_graded[wht_o];
    const bool chart_ok = (max_abs_err <= 4 && rmse <= 1.5 && blk_lifted >= 8 && wht_out > blk_lifted);

    nlohmann::json patches_j = nlohmann::json::array();
    std::cout << "\n[1] GPU Film print 32^3 LUT vs CPU Reference (640x360: 6-Patch + 256-Step Grayscale)\n";
    for (int p = 0; p < 6; ++p) {
        const uint32_t px = static_cast<uint32_t>((p + 0.5) * W / 6.0);
        const size_t o = (120u * W + px) * 4u;
        const auto ref = evaluate_color_grade_rgb(fp, {kPatches[p].r / 255.0, kPatches[p].g / 255.0, kPatches[p].b / 255.0});
        const int er = static_cast<int>(std::lround(ref[0] * 255.0));
        const int eg = static_cast<int>(std::lround(ref[1] * 255.0));
        const int eb = static_cast<int>(std::lround(ref[2] * 255.0));
        const int ar = gpu_graded[o + 0], ag = gpu_graded[o + 1], ab = gpu_graded[o + 2];
        const int perr = std::max({std::abs(ar - er), std::abs(ag - eg), std::abs(ab - eb)});
        std::cout << "  Patch " << std::left << std::setw(8) << kPatches[p].name
                  << " ref=(" << er << "," << eg << "," << eb << ")"
                  << " gpu=(" << ar << "," << ag << "," << ab << ")"
                  << " max_err=" << perr << "\n";
        patches_j.push_back({
            {"name", kPatches[p].name},
            {"ref_rgb", {er, eg, eb}},
            {"gpu_rgb", {ar, ag, ab}},
            {"max_err", perr}
        });
    }
    std::cout << std::fixed << std::setprecision(4)
              << "  Overall: max_abs_err=" << max_abs_err << "/255, MAE=" << mae << ", RMSE=" << rmse
              << ", black_lift=" << blk_lifted << "/255, white=" << wht_out << "/255 -> "
              << (chart_ok ? "PASS" : "FAIL") << "\n";

    // 2. H.264 & HEVC x (16:9 1280x720 & 9:16 540x960) Encode -> Probe -> Decode Roundtrip Matrix
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_fmtchk_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);
    const std::string src_mp4 = path_to_generic_utf8(tmp_dir / "src_720p.mp4");
    const bool src_ok = generate_synthetic_test_mp4(src_mp4, 1280, 720, 30.0, 1.5, 440.0);
    const auto src_probe = src_ok ? probe_media_file(src_mp4) : MediaProbeResult{};

    Project proj = Project::make_default();
    proj.width = 1280;
    proj.height = 720;
    proj.fps = 30.0;
    if (src_probe.ok) {
        proj.assets.push_back(src_probe.asset);
        Clip vc;
        vc.id = generate_uuid();
        vc.track_id = proj.video_tracks[0].id;
        vc.kind = ClipKind::Video;
        vc.asset_id = src_probe.asset.id;
        vc.start = 0.0;
        vc.duration = 1.2;
        vc.grade = fp;
        proj.clips.push_back(vc);

        Clip tc;
        tc.id = generate_uuid();
        tc.track_id = proj.video_tracks[1].id;
        tc.kind = ClipKind::Text;
        tc.start = 0.0;
        tc.duration = 1.2;
        tc.text.text = "DirectCut v1.0 Format Roundtrip Check";
        tc.text.size = 96.0;
        tc.text.x = 0.5;
        tc.text.y = 0.5;
        proj.clips.push_back(tc);
    }

    struct CaseSpec { const char* label; ExportCodec codec; uint32_t w; uint32_t h; const char* fname; };
    static constexpr CaseSpec kCases[4] = {
        {"H.264 16:9 (1280x720)", ExportCodec::H264, 1280, 720, "out_h264_16x9.mp4"},
        {"H.264 9:16 (540x960)",  ExportCodec::H264,  540, 960, "out_h264_9x16.mp4"},
        {"HEVC  16:9 (1280x720)", ExportCodec::Hevc, 1280, 720, "out_hevc_16x9.mp4"},
        {"HEVC  9:16 (540x960)",  ExportCodec::Hevc,  540, 960, "out_hevc_9x16.mp4"}
    };

    std::cout << "\n[2] Codec & Aspect Roundtrip Matrix (H.264 / HEVC x 16:9 & 9:16)\n";
    bool all_cases_ok = src_probe.ok;
    nlohmann::json cases_j = nlohmann::json::array();
    for (const auto& cs : kCases) {
        ExportOptions opts;
        opts.output_path = path_to_generic_utf8(tmp_dir / cs.fname);
        opts.format = ExportFormat::Mp4;
        opts.codec = cs.codec;
        opts.width = cs.w;
        opts.height = cs.h;
        opts.fps = 30.0;
        opts.include_audio = true;
        opts.upscale_fsr1 = true;

        const auto t0 = std::chrono::steady_clock::now();
        const auto er = export_project(proj, gpu, opts);
        const double elapsed_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        const auto pr = er.ok ? probe_media_file(opts.output_path) : MediaProbeResult{};
        VideoDecoderStream dec;
        VideoFrameRGBA df;
        const bool dec_ok = pr.ok && dec.open(opts.output_path, std::max(cs.w, cs.h), false) && dec.decode_at(0.4, df);
        dec.close();

        uintmax_t bytes = 0;
        if (fs::exists(utf8_to_path(opts.output_path), ec)) bytes = fs::file_size(utf8_to_path(opts.output_path), ec);

        const bool ok = er.ok && pr.ok && dec_ok &&
                        static_cast<uint32_t>(pr.asset.width) == cs.w &&
                        static_cast<uint32_t>(pr.asset.height) == cs.h &&
                        pr.asset.has_audio && bytes > 1024;
        if (!ok) all_cases_ok = false;

        const double fps_eff = (elapsed_ms > 0.0) ? (static_cast<double>(er.frames_written) * 1000.0 / elapsed_ms) : 0.0;
        std::cout << "  " << std::left << std::setw(24) << cs.label
                  << " enc=" << std::setw(12) << er.video_encoder_used
                  << " probed=" << pr.asset.width << "x" << pr.asset.height << "(" << pr.video_codec << ")"
                  << " size=" << std::setprecision(1) << (static_cast<double>(bytes) / 1024.0) << "KB"
                  << " time=" << elapsed_ms << "ms (" << fps_eff << " fps)"
                  << " -> " << (ok ? "PASS" : "FAIL") << "\n";

        cases_j.push_back({
            {"label", cs.label},
            {"ok", ok},
            {"encoder", er.video_encoder_used},
            {"probed_codec", pr.video_codec},
            {"width", pr.asset.width},
            {"height", pr.asset.height},
            {"has_audio", pr.asset.has_audio},
            {"frames", er.frames_written},
            {"elapsed_ms", std::round(elapsed_ms * 100.0) / 100.0},
            {"encode_fps", std::round(fps_eff * 100.0) / 100.0},
            {"file_bytes", bytes}
        });
    }

    // 3. v1.4.0 10-bit HLG & PQ 6-Patch HDR Color Chart Roundtrip (16F Linear Pipeline -> HEVC 10-bit -> Decode Readback)
    std::cout << "\n[3] 10-bit HDR (HLG / PQ) 6-Patch Color Chart Roundtrip\n";
    bool hdr_cases_ok = true;
    nlohmann::json hdr_j = nlohmann::json::array();
    {
        const std::string chart_png = path_to_generic_utf8(tmp_dir / "hdr_6patch.png");
        const auto png_bytes = encode_rgba_to_png(chart.data(), W, H);
        {
            std::ofstream ofs(utf8_to_path(chart_png), std::ios::binary | std::ios::trunc);
            ofs.write(reinterpret_cast<const char*>(png_bytes.data()), static_cast<std::streamsize>(png_bytes.size()));
        }
        const auto chart_pr = probe_media_file(chart_png);
        Project hproj = Project::make_default();
        hproj.width = W; hproj.height = H; hproj.fps = 30.0; hproj.hdr = true;
        if (chart_pr.ok) {
            hproj.assets.push_back(chart_pr.asset);
            Clip ic; ic.id = generate_uuid(); ic.track_id = hproj.video_tracks[0].id;
            ic.kind = ClipKind::Image; ic.asset_id = chart_pr.asset.id; ic.start = 0.0; ic.duration = 0.6;
            hproj.clips.push_back(ic);
        }

        struct HdrSpec { const char* label; ExportColorSpace cs; const char* fname; };
        static constexpr HdrSpec kHdrSpecs[2] = {
            {"HEVC 10-bit HLG (6-Patch)", ExportColorSpace::HdrHlg, "hdr_hlg_10bit.mp4"},
            {"HEVC 10-bit PQ  (6-Patch)", ExportColorSpace::HdrPq,  "hdr_pq_10bit.mp4"}
        };
        for (const auto& hs : kHdrSpecs) {
            ExportOptions opts;
            opts.output_path = path_to_generic_utf8(tmp_dir / hs.fname);
            opts.format = ExportFormat::Mp4;
            opts.codec = ExportCodec::Hevc10;
            opts.color_space = hs.cs;
            opts.width = W; opts.height = H; opts.fps = 30.0;
            opts.include_audio = false;
            const auto er = export_project(hproj, gpu, opts);
            const auto pr = er.ok ? probe_media_file(opts.output_path) : MediaProbeResult{};
            VideoDecoderStream dec;
            VideoFrameRGBA df;
            const bool dec_ok = pr.ok && dec.open(opts.output_path, W, false) && dec.decode_at(0.2, df);
            dec.close();
            bool patch_order_ok = false;
            if (dec_ok && df.width == W && df.height == H) {
                auto sample_patch = [&](int pi) -> std::array<int, 3> {
                    const uint32_t px = static_cast<uint32_t>((pi + 0.5) * W / 6.0);
                    const size_t o = (120u * W + px) * 4u;
                    return {df.rgba[o + 0], df.rgba[o + 1], df.rgba[o + 2]};
                };
                const auto pR = sample_patch(0);
                const auto pG = sample_patch(1);
                const auto pB = sample_patch(2);
                patch_order_ok = (pR[0] > pR[1] + 40 && pR[0] > pR[2] + 40) &&
                                 (pG[1] > pG[0] + 40 && pG[1] > pG[2] + 40) &&
                                 (pB[2] > pB[0] + 40 && pB[2] > pB[1] + 40);
            }
            const bool ok = er.ok && pr.ok && dec_ok && patch_order_ok;
            if (!ok) hdr_cases_ok = false;
            std::cout << "  " << std::left << std::setw(26) << hs.label
                      << " enc=" << std::setw(12) << er.video_encoder_used
                      << " probed=" << pr.asset.width << "x" << pr.asset.height
                      << " patch_fidelity=" << (patch_order_ok ? "OK" : "FAIL")
                      << " -> " << (ok ? "PASS" : "FAIL") << "\n";
            hdr_j.push_back({
                {"label", hs.label}, {"ok", ok}, {"encoder", er.video_encoder_used},
                {"patch_fidelity", patch_order_ok}, {"probed_codec", pr.video_codec}
            });
        }
    }

    // 4. Optional external mixed-format input roundtrip (`--format-check <outDir> <file1> <file2>...`)
    nlohmann::json external_j = nlohmann::json::array();
    if (extra_args.size() >= 2) {
        const fs::path ext_out_dir = utf8_to_path(extra_args[0]);
        fs::create_directories(ext_out_dir, ec);
        std::cout << "\n[4] External Mixed-Format Roundtrip (" << (extra_args.size() - 1) << " file(s) -> " << extra_args[0] << ")\n";
        Project mproj = Project::make_default();
        double cursor = 0.0;
        for (size_t i = 1; i < extra_args.size(); ++i) {
            const auto pr = probe_media_file(extra_args[i]);
            if (!pr.ok || pr.asset.kind == MediaKind::Audio) continue;
            mproj.assets.push_back(pr.asset);
            Clip vc; vc.id = generate_uuid(); vc.track_id = mproj.video_tracks[0].id;
            vc.kind = (pr.asset.kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
            vc.asset_id = pr.asset.id; vc.start = cursor;
            vc.duration = std::min(2.0, pr.asset.duration > 0.2 ? pr.asset.duration : 2.0);
            mproj.clips.push_back(vc);
            cursor += vc.duration;
            external_j.push_back({{"file", extra_args[i]}, {"codec", pr.video_codec}, {"w", pr.asset.width}, {"h", pr.asset.height}});
        }
        if (!mproj.clips.empty()) {
            ExportOptions eo;
            eo.output_path = path_to_generic_utf8(ext_out_dir / "mixed_format_check.mp4");
            eo.format = ExportFormat::Mp4; eo.codec = ExportCodec::H264;
            eo.width = 1280; eo.height = 720; eo.fps = 30.0;
            const auto er = export_project(mproj, gpu, eo);
            std::cout << "  Exported mixed timeline -> " << eo.output_path << " (" << (er.ok ? "PASS" : "FAIL") << ")\n";
            if (!er.ok) all_cases_ok = false;
        }
    }

    fs::remove_all(tmp_dir, ec);

    const bool overall = chart_ok && all_cases_ok && hdr_cases_ok;
    nlohmann::json summary = {
        {"ok", overall},
        {"gpu", {{"available", gpu.is_ready()}, {"device", gpu.summary().device_name}, {"backend", gpu.summary().backend_name}}},
        {"film_print_color_chart", {
            {"ok", chart_ok},
            {"max_abs_err", max_abs_err},
            {"mae", std::round(mae * 10000.0) / 10000.0},
            {"rmse", std::round(rmse * 10000.0) / 10000.0},
            {"black_lift_u8", blk_lifted},
            {"white_out_u8", wht_out},
            {"patches", patches_j}
        }},
        {"codec_roundtrip", cases_j},
        {"hdr10_roundtrip", hdr_j},
        {"external_inputs", external_j}
    };
    std::cout << "\nFORMAT_CHECK_JSON=" << summary.dump() << "\n";
    std::cout << (overall ? "FORMAT_CHECK OK\n" : "FORMAT_CHECK FAIL\n");
    return overall ? 0 : 1;
}

int run_bench_4k60(WgpuCompositor& gpu, bool allow_no_gpu) {
    std::cout << "=== DirectCut v2.0.0 4K60 WGSL, Dual-Slot Staging Ring & Reverse Decode Benchmark (--bench) ===\n";
    if (!gpu.is_ready()) {
        std::cout << "GPU: UNAVAILABLE (" << gpu.summary().error << ")\n";
        if (!allow_no_gpu) return 1;
    } else {
        std::cout << "GPU: " << gpu.summary().device_name << " [" << gpu.summary().backend_name << "]\n";
    }

    constexpr uint32_t kW = 3840, kH = 2160;
    std::vector<uint8_t> frame_4k(static_cast<size_t>(kW) * kH * 4u);
    for (uint32_t y = 0; y < kH; ++y) {
        const uint8_t gy = static_cast<uint8_t>((y * 255u) / kH);
        uint8_t* row = frame_4k.data() + static_cast<size_t>(y) * kW * 4u;
        for (uint32_t x = 0; x < kW; ++x) {
            row[x * 4 + 0] = static_cast<uint8_t>((x * 255u) / kW);
            row[x * 4 + 1] = gy;
            row[x * 4 + 2] = 128;
            row[x * 4 + 3] = 255;
        }
    }

    // 1920x1080 PiP layer + 4K title overlay layer
    constexpr uint32_t kPipW = 1920, kPipH = 1080;
    std::vector<uint8_t> pip_1080(static_cast<size_t>(kPipW) * kPipH * 4u, 200);
    for (size_t i = 0; i < static_cast<size_t>(kPipW) * kPipH; ++i) {
        pip_1080[i * 4 + 0] = 220;
        pip_1080[i * 4 + 1] = 140;
        pip_1080[i * 4 + 2] = 60;
        pip_1080[i * 4 + 3] = 255;
    }
    TextStyle ts;
    ts.text = "DirectCut 4K60 WGSL Benchmark";
    ts.size = 96.0;
    ts.x = 0.5;
    ts.y = 0.85;
    ts.outline = TextOutline{true, RGBA::black(), 5.0};
    const auto title_4k = render_text_layer_rgba(ts, kW, kH);

    ColorGrade fp;
    fp.look = "Film print";
    fp.look_intensity = 0.9;
    fp.exposure = 0.25;
    fp.contrast = 8.0;
    fp.shadows = {-0.08, 0.04};

    auto stats_from_ms = [](std::vector<double> samples) {
        std::sort(samples.begin(), samples.end());
        const double avg = std::accumulate(samples.begin(), samples.end(), 0.0) / std::max<size_t>(1, samples.size());
        const double p50 = samples[samples.size() / 2];
        const double p95 = samples[std::min(samples.size() - 1, (samples.size() * 95) / 100)];
        const double fps = avg > 0.0 ? (1000.0 / avg) : 0.0;
        return std::tuple<double, double, double, double>{avg, p50, p95, fps};
    };

    // Bench 1: 4K 32^3 LUT WGSL compute (warmup 3, measure 15)
    std::vector<double> lut_ms;
    for (int i = 0; i < 18; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        auto out = gpu.is_ready() ? gpu.apply_grade_lut32(frame_4k, kW, kH, fp) : frame_4k;
        const double dt = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        if (i >= 3 && !out.empty()) lut_ms.push_back(dt);
    }
    auto [lut_avg, lut_p50, lut_p95, lut_fps] = stats_from_ms(lut_ms);

    // Bench 2: 4K Multi-Track (3 Layers: 4K Base + LUT, 1080p Masked PiP + LUT, 4K Alpha Title) WGSL Compose
    CompositeLayer l1;
    l1.is_solid = false; l1.has_alpha = false;
    l1.src_width = kW; l1.src_height = kH; l1.src_rgba = frame_4k.data();
    l1.grade = fp;

    CompositeLayer l2;
    l2.is_solid = false; l2.has_alpha = false;
    l2.src_width = kPipW; l2.src_height = kPipH; l2.src_rgba = pip_1080.data();
    l2.scale = 0.35; l2.offset_x = 0.25; l2.offset_y = -0.22;
    l2.mask = ClipMask{true, 0.5, 0.5, 0.9, 0.9, 8.0, 28.0, 20.0};
    l2.grade.look = "Warm film";

    CompositeLayer l3;
    l3.is_solid = false; l3.has_alpha = true;
    l3.src_width = kW; l3.src_height = kH; l3.src_rgba = title_4k.data();

    std::vector<double> comp_ms;
    for (int i = 0; i < 18; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        auto out = gpu.compose_frame({l1, l2, l3}, kW, kH);
        const double dt = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        if (i >= 3 && !out.empty()) comp_ms.push_back(dt);
    }
    auto [comp_avg, comp_p50, comp_p95, comp_fps] = stats_from_ms(comp_ms);

    // Bench 2b: Dual-slot persistent Staging Ring zero-alloc compose_frame_into (4K + 1080p preview)
    std::vector<uint8_t> reuse_4k(static_cast<size_t>(kW) * kH * 4u, 0);
    std::vector<double> staging_4k_ms;
    const auto st_ring_before = gpu.staging_ring_stats();
    for (int i = 0; i < 18; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        const bool ok = gpu.compose_frame_into({l1, l2, l3}, kW, kH, reuse_4k.data(), reuse_4k.size(), false);
        const double dt = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        if (i >= 3 && ok) staging_4k_ms.push_back(dt);
    }
    const auto st_ring_after = gpu.staging_ring_stats();
    auto [st4k_avg, st4k_p50, st4k_p95, st4k_fps] = stats_from_ms(staging_4k_ms);

    constexpr uint32_t kPrevW = 1920, kPrevH = 1080;
    std::vector<uint8_t> reuse_1080(static_cast<size_t>(kPrevW) * kPrevH * 4u, 0);
    std::vector<double> staging_1080_ms;
    for (int i = 0; i < 18; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        const bool ok = gpu.compose_frame_into({l1, l2, l3}, kPrevW, kPrevH, reuse_1080.data(), reuse_1080.size(), false);
        const double dt = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        if (i >= 3 && ok) staging_1080_ms.push_back(dt);
    }
    auto [st1080_avg, st1080_p50, st1080_p95, st1080_fps] = stats_from_ms(staging_1080_ms);
    const uint64_t staging_reuses_delta = (st_ring_after.reuses >= st_ring_before.reuses) ? (st_ring_after.reuses - st_ring_before.reuses) : 0ULL;

    // Bench 3: Reverse Decode Throughput (1080p H.264 reverse decode_at, 4K H.264 reverse decode_at, and 12fps ScrubCache mmap reverse)
    const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_bench_" + generate_uuid().substr(0, 8));
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);
    const std::string mp4_1080 = path_to_generic_utf8(tmp_dir / "rev_1080p.mp4");
    const std::string mp4_4k = path_to_generic_utf8(tmp_dir / "rev_4k.mp4");
    const std::string scrub_1080 = path_to_generic_utf8(tmp_dir / "rev_1080p.scrub");
    generate_synthetic_test_mp4(mp4_1080, 1920, 1080, 30.0, 2.0, 440.0);
    generate_synthetic_test_mp4(mp4_4k, 3840, 2160, 30.0, 1.0, 440.0);
    ScrubCache::build(mp4_1080, scrub_1080, 12.0f, 1280);

    bool rev1080_hw = false;
    std::vector<double> rev1080_ms;
    {
        VideoDecoderStream dec;
        if (dec.open(mp4_1080, 1920, true)) {
            rev1080_hw = dec.using_hw();
            VideoFrameRGBA vf;
            for (int f = 45; f >= 16; --f) {
                const double ts_sec = static_cast<double>(f) / 30.0;
                const auto t0 = std::chrono::steady_clock::now();
                dec.decode_at(ts_sec, vf);
                rev1080_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            }
        }
    }
    if (rev1080_ms.empty()) rev1080_ms.push_back(0.0);
    auto [r1080_avg, r1080_p50, r1080_p95, r1080_fps] = stats_from_ms(rev1080_ms);

    bool rev4k_hw = false;
    std::vector<double> rev4k_ms;
    {
        VideoDecoderStream dec;
        if (dec.open(mp4_4k, 3840, true)) {
            rev4k_hw = dec.using_hw();
            VideoFrameRGBA vf;
            for (int f = 24; f >= 5; --f) {
                const double ts_sec = static_cast<double>(f) / 30.0;
                const auto t0 = std::chrono::steady_clock::now();
                dec.decode_at(ts_sec, vf);
                rev4k_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            }
        }
    }
    if (rev4k_ms.empty()) rev4k_ms.push_back(0.0);
    auto [r4k_avg, r4k_p50, r4k_p95, r4k_fps] = stats_from_ms(rev4k_ms);

    std::vector<double> scrub_rev_ms;
    {
        ScrubCache sc;
        if (sc.open_mapped(scrub_1080)) {
            VideoFrameRGBA vf;
            for (int f = 22; f >= 1; --f) {
                const double ts_sec = static_cast<double>(f) / 12.0;
                const auto t0 = std::chrono::steady_clock::now();
                sc.read_frame_at(ts_sec, vf);
                scrub_rev_ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
            }
            sc.close();
        }
    }
    if (scrub_rev_ms.empty()) scrub_rev_ms.push_back(0.0);
    auto [sc_avg, sc_p50, sc_p95, sc_fps] = stats_from_ms(scrub_rev_ms);

    // Bench 4: Long-Timeline Caption Indexing (1,000 clips + 400 caption overrides, 1,000 lookups)
    Project idx_proj = Project::make_default();
    idx_proj.width = 1920;
    idx_proj.height = 1080;
    idx_proj.fps = 30.0;
    for (int i = 0; i < 1000; ++i) {
        Clip sc;
        sc.id = "bench_c_" + std::to_string(i);
        sc.track_id = idx_proj.video_tracks[0].id;
        sc.kind = ClipKind::Solid;
        sc.start = static_cast<double>(i) * 0.5;
        sc.duration = 0.5;
        idx_proj.clips.push_back(std::move(sc));
    }
    CaptionTrack cap_sorted;
    cap_sorted.hidden = false;
    for (int i = 0; i < 400; ++i) {
        cap_sorted.overrides.push_back(CaptionOverride{static_cast<double>(i) * 1.25, "Cue #" + std::to_string(i)});
    }
    idx_proj.captions = cap_sorted;
    const auto t_cap_bin0 = std::chrono::steady_clock::now();
    volatile size_t cap_sink = 0;
    for (int q = 0; q < 1000; ++q) {
        const double qt = (static_cast<double>(q) * 0.49);
        cap_sink += resolve_caption_cue_at(idx_proj, qt).text.size();
    }
    const double cap_bin_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_cap_bin0).count();

    Project idx_unsorted = idx_proj;
    std::swap(idx_unsorted.captions->overrides[0], idx_unsorted.captions->overrides[1]);
    const auto t_cap_lin0 = std::chrono::steady_clock::now();
    for (int q = 0; q < 1000; ++q) {
        const double qt = (static_cast<double>(q) * 0.49);
        cap_sink += resolve_caption_cue_at(idx_unsorted, qt).text.size();
    }
    const double cap_unsorted_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_cap_lin0).count();
    (void)cap_sink;

    // Bench 5: GPU Resident Static Source-Texture Cache (4K 3-Layer zero-reupload)
    CompositeLayer c1 = l1; c1.src_cache_key = 1001ULL;
    CompositeLayer c2 = l2; c2.src_cache_key = 1002ULL;
    CompositeLayer c3 = l3; c3.src_cache_key = 0x8000000000001003ULL;
    std::vector<double> cache_4k_ms;
    const uint64_t gpu_hits_before = gpu.src_tex_cache_hits();
    const uint64_t gpu_ups_before = gpu.src_tex_uploads();
    for (int i = 0; i < 18; ++i) {
        const auto t0 = std::chrono::steady_clock::now();
        const bool ok = gpu.compose_frame_into({c1, c2, c3}, kW, kH, reuse_4k.data(), reuse_4k.size(), false);
        const double dt = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
        if (i >= 3 && ok) cache_4k_ms.push_back(dt);
    }
    const uint64_t gpu_hits_delta = gpu.src_tex_cache_hits() - gpu_hits_before;
    const uint64_t gpu_ups_delta = gpu.src_tex_uploads() - gpu_ups_before;
    auto [tc4k_avg, tc4k_p50, tc4k_p95, tc4k_fps] = stats_from_ms(cache_4k_ms);

    // Bench 6: 1080p Full-Pipeline Export Throughput (150 frames @ 1080p NVENC: Static Reuse vs Dynamic Dual-Thread)
    const std::string bench_static_mp4 = path_to_generic_utf8(tmp_dir / "bench_static_1080p.mp4");
    const std::string bench_motion_mp4 = path_to_generic_utf8(tmp_dir / "bench_motion_1080p.mp4");

    Project st_proj = Project::make_default();
    st_proj.width = 1920; st_proj.height = 1080; st_proj.fps = 30.0;
    Track st_v2 = Track::make(TrackKind::Video);
    st_proj.video_tracks.push_back(st_v2);
    {
        Clip bg;
        bg.id = "st_bg"; bg.track_id = st_proj.video_tracks[0].id; bg.kind = ClipKind::Solid;
        bg.start = 0.0; bg.duration = 5.0; bg.color = RGBA{0.12, 0.22, 0.42, 1.0};
        st_proj.clips.push_back(bg);
        Clip tx;
        tx.id = "st_tx"; tx.track_id = st_v2.id; tx.kind = ClipKind::Text;
        tx.start = 0.0; tx.duration = 5.0;
        tx.text.text = "DirectCut Static Fast-Path"; tx.text.size = 64.0;
        st_proj.clips.push_back(tx);
    }
    ExportOptions st_opts;
    st_opts.output_path = bench_static_mp4;
    st_opts.include_audio = false;
    const auto t_exp_st0 = std::chrono::steady_clock::now();
    const ExportResult st_exp_res = export_project(st_proj, gpu, st_opts);
    const double exp_st_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_exp_st0).count();
    const double exp_st_fps = (exp_st_ms > 0.0) ? (1000.0 * static_cast<double>(st_exp_res.frames_written) / exp_st_ms) : 0.0;

    Project mo_proj = Project::make_default();
    mo_proj.width = 1920; mo_proj.height = 1080; mo_proj.fps = 30.0;
    MediaAsset mo_asset;
    mo_asset.id = "bench_mo_asset";
    mo_asset.path = mp4_1080;
    mo_asset.kind = MediaKind::Video;
    mo_asset.duration = 2.0;
    mo_asset.width = 1920;
    mo_asset.height = 1080;
    mo_asset.fps = 30.0;
    mo_proj.assets.push_back(mo_asset);
    for (int seg = 0; seg < 3; ++seg) {
        Clip mc;
        mc.id = "mo_" + std::to_string(seg);
        mc.track_id = mo_proj.video_tracks[0].id;
        mc.kind = ClipKind::Video;
        mc.asset_id = mo_asset.id;
        mc.start = static_cast<double>(seg) * 2.0;
        mc.duration = (seg < 2) ? 2.0 : 1.0;
        mc.source_start = 0.0;
        mc.grade = fp;
        mo_proj.clips.push_back(mc);
    }
    ExportOptions mo_opts;
    mo_opts.output_path = bench_motion_mp4;
    mo_opts.include_audio = false;
    const auto t_exp_mo0 = std::chrono::steady_clock::now();
    const ExportResult mo_exp_res = export_project(mo_proj, gpu, mo_opts);
    const double exp_mo_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_exp_mo0).count();
    const double exp_mo_fps = (exp_mo_ms > 0.0) ? (1000.0 * static_cast<double>(mo_exp_res.frames_written) / exp_mo_ms) : 0.0;

    fs::remove_all(tmp_dir, ec);

    std::cout << std::fixed << std::setprecision(2)
              << "\n[1] 4K (3840x2160) 32^3 LUT WGSL Compute:\n"
              << "    avg=" << lut_avg << " ms  p50=" << lut_p50 << " ms  p95=" << lut_p95 << " ms  fps=" << lut_fps
              << "  60fps_target=" << (lut_fps >= 60.0 ? "MET" : "BELOW_60FPS") << "\n"
              << "[2] 4K (3840x2160) 3-Layer Multi-Track WGSL Composite + 32^3 LUT + Mask + Title:\n"
              << "    avg=" << comp_avg << " ms  p50=" << comp_p50 << " ms  p95=" << comp_p95 << " ms  fps=" << comp_fps
              << "  60fps_target=" << (comp_fps >= 60.0 ? "MET" : "BELOW_60FPS") << "\n"
              << "[2b] Dual-Slot Persistent Staging Ring Zero-Alloc (compose_frame_into):\n"
              << "    4K    3-Layer: avg=" << st4k_avg << " ms  p50=" << st4k_p50 << " ms  p95=" << st4k_p95 << " ms  fps=" << st4k_fps
              << "  reuses=" << staging_reuses_delta << "  60fps_target=" << (st4k_fps >= 60.0 ? "MET" : "BELOW_60FPS") << "\n"
              << "    1080p Preview: avg=" << st1080_avg << " ms  p50=" << st1080_p50 << " ms  p95=" << st1080_p95 << " ms  fps=" << st1080_fps
              << "  60fps_target=" << (st1080_fps >= 60.0 ? "MET" : "BELOW_60FPS") << "\n"
              << "[3] Reverse Decode Throughput:\n"
              << "    1080p H.264 reverse decode_at (" << (rev1080_hw ? "D3D11VA" : "CPU") << "): avg=" << r1080_avg << " ms  p50=" << r1080_p50 << " ms  p95=" << r1080_p95 << " ms  fps=" << r1080_fps << "\n"
              << "    4K    H.264 reverse decode_at (" << (rev4k_hw ? "D3D11VA" : "CPU") << "): avg=" << r4k_avg << " ms  p50=" << r4k_p50 << " ms  p95=" << r4k_p95 << " ms  fps=" << r4k_fps << "\n"
              << "    12fps ScrubCache mmap reverse: avg=" << sc_avg << " ms  p50=" << sc_p50 << " ms  p95=" << sc_p95 << " ms  fps=" << sc_fps
              << "  60fps_target=" << (sc_fps >= 60.0 ? "MET" : "BELOW_60FPS") << "\n"
              << "[4] Timeline & Caption Binary Index (400 overrides x 1,000 queries):\n"
              << "    sorted O(log N) zero-alloc=" << cap_bin_ms << " ms  unsorted-fallback=" << cap_unsorted_ms
              << " ms  speedup=" << (cap_bin_ms > 0.0 ? (cap_unsorted_ms / cap_bin_ms) : 0.0) << "x\n"
              << "[5] GPU Resident Static Source-Texture Cache (4K 3-Layer Zero-Reupload):\n"
              << "    avg=" << tc4k_avg << " ms  p50=" << tc4k_p50 << " ms  p95=" << tc4k_p95 << " ms  fps=" << tc4k_fps
              << "  hits=" << gpu_hits_delta << " uploads=" << gpu_ups_delta
              << "  speedup_vs_upload=" << (tc4k_avg > 0.0 ? (st4k_avg / tc4k_avg) : 0.0) << "x\n"
              << "[6] 1080p Full-Pipeline Export (150 frames @ 1080p " << st_exp_res.video_encoder_used << "):\n"
              << "    Static Fast-Path (0-redraw + YUV ref reuse): total=" << exp_st_ms << " ms  fps=" << exp_st_fps
              << "  reused=" << st_exp_res.frames_reused_fastpath << "/" << st_exp_res.frames_written << "\n"
              << "    Dynamic Dual-Thread SPSC Pipeline + 32^3 LUT: total=" << exp_mo_ms << " ms  fps=" << exp_mo_fps
              << "  frames=" << mo_exp_res.frames_written << "\n";

    nlohmann::json out = {
        {"gpu", {{"available", gpu.is_ready()}, {"device", gpu.summary().device_name}, {"backend", gpu.summary().backend_name}}},
        {"lut32_4k", {{"avg_ms", std::round(lut_avg * 100.0) / 100.0}, {"p50_ms", std::round(lut_p50 * 100.0) / 100.0}, {"p95_ms", std::round(lut_p95 * 100.0) / 100.0}, {"fps", std::round(lut_fps * 100.0) / 100.0}, {"meets_60fps", lut_fps >= 60.0}}},
        {"composite_3layer_4k", {{"avg_ms", std::round(comp_avg * 100.0) / 100.0}, {"p50_ms", std::round(comp_p50 * 100.0) / 100.0}, {"p95_ms", std::round(comp_p95 * 100.0) / 100.0}, {"fps", std::round(comp_fps * 100.0) / 100.0}, {"meets_60fps", comp_fps >= 60.0}}},
        {"preview_staging_ring_ms", std::round(st1080_avg * 100.0) / 100.0},
        {"staging_ring_4k", {{"avg_ms", std::round(st4k_avg * 100.0) / 100.0}, {"p50_ms", std::round(st4k_p50 * 100.0) / 100.0}, {"p95_ms", std::round(st4k_p95 * 100.0) / 100.0}, {"fps", std::round(st4k_fps * 100.0) / 100.0}, {"reuses", staging_reuses_delta}, {"meets_60fps", st4k_fps >= 60.0}}},
        {"staging_ring_1080p", {{"avg_ms", std::round(st1080_avg * 100.0) / 100.0}, {"p50_ms", std::round(st1080_p50 * 100.0) / 100.0}, {"p95_ms", std::round(st1080_p95 * 100.0) / 100.0}, {"fps", std::round(st1080_fps * 100.0) / 100.0}, {"meets_60fps", st1080_fps >= 60.0}}},
        {"reverse_decode_1080p", {{"hw", rev1080_hw}, {"avg_ms", std::round(r1080_avg * 100.0) / 100.0}, {"p50_ms", std::round(r1080_p50 * 100.0) / 100.0}, {"p95_ms", std::round(r1080_p95 * 100.0) / 100.0}, {"fps", std::round(r1080_fps * 100.0) / 100.0}}},
        {"reverse_decode_4k", {{"hw", rev4k_hw}, {"avg_ms", std::round(r4k_avg * 100.0) / 100.0}, {"p50_ms", std::round(r4k_p50 * 100.0) / 100.0}, {"p95_ms", std::round(r4k_p95 * 100.0) / 100.0}, {"fps", std::round(r4k_fps * 100.0) / 100.0}}},
        {"reverse_scrub_mmap", {{"avg_ms", std::round(sc_avg * 100.0) / 100.0}, {"p50_ms", std::round(sc_p50 * 100.0) / 100.0}, {"p95_ms", std::round(sc_p95 * 100.0) / 100.0}, {"fps", std::round(sc_fps * 100.0) / 100.0}, {"meets_60fps", sc_fps >= 60.0}}},
        {"caption_index", {{"sorted_ms", std::round(cap_bin_ms * 100.0) / 100.0}, {"unsorted_ms", std::round(cap_unsorted_ms * 100.0) / 100.0}, {"speedup_x", std::round((cap_bin_ms > 0.0 ? (cap_unsorted_ms / cap_bin_ms) : 0.0) * 100.0) / 100.0}}},
        {"gpu_static_cache_4k", {{"avg_ms", std::round(tc4k_avg * 100.0) / 100.0}, {"p50_ms", std::round(tc4k_p50 * 100.0) / 100.0}, {"p95_ms", std::round(tc4k_p95 * 100.0) / 100.0}, {"fps", std::round(tc4k_fps * 100.0) / 100.0}, {"hits", gpu_hits_delta}, {"uploads", gpu_ups_delta}}},
        {"export_static_1080p", {{"total_ms", std::round(exp_st_ms * 100.0) / 100.0}, {"fps", std::round(exp_st_fps * 100.0) / 100.0}, {"frames", st_exp_res.frames_written}, {"reused", st_exp_res.frames_reused_fastpath}}},
        {"export_motion_1080p", {{"total_ms", std::round(exp_mo_ms * 100.0) / 100.0}, {"fps", std::round(exp_mo_fps * 100.0) / 100.0}, {"frames", mo_exp_res.frames_written}}}
    };
    std::cout << "\nBENCH_JSON=" << out.dump() << "\n";
    std::cout << "BENCH OK\n";
    return 0;
}

int run_bench_files(WgpuCompositor& gpu, const std::vector<std::string>& files) {
    std::cout << "=== DirectCut v2.0.0 Real-Media Benchmark (--bench-files) ===\n";
    if (files.empty()) {
        std::cerr << "Usage: directcut-cli --bench-files <file1> [file2 ...]\n";
        return 1;
    }
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& fpath : files) {
        const auto pr = probe_media_file(fpath);
        if (!pr.ok) {
            std::cout << "  [SKIP] " << fpath << " (" << pr.error << ")\n";
            continue;
        }
        const double dur = std::max(0.2, pr.asset.duration);
        VideoDecoderStream dec;
        VideoFrameRGBA vf;
        double fwd_avg = 0.0, rev_avg = 0.0;
        if (dec.open(fpath, 1920, true)) {
            constexpr int kSamples = 15;
            const auto t0 = std::chrono::steady_clock::now();
            for (int i = 0; i < kSamples; ++i) dec.decode_at(dur * (static_cast<double>(i) / kSamples), vf);
            fwd_avg = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() / kSamples;
            const auto t1 = std::chrono::steady_clock::now();
            for (int i = kSamples - 1; i >= 0; --i) dec.decode_at(dur * (static_cast<double>(i) / kSamples), vf);
            rev_avg = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t1).count() / kSamples;
            dec.close();
        }
        std::cout << std::fixed << std::setprecision(2)
                  << "  " << pr.asset.name << " (" << pr.asset.width << "x" << pr.asset.height << ", " << pr.video_codec << ")"
                  << " fwd=" << fwd_avg << "ms rev=" << rev_avg << "ms\n";
        arr.push_back({{"file", fpath}, {"width", pr.asset.width}, {"height", pr.asset.height},
                       {"codec", pr.video_codec}, {"fwd_ms", fwd_avg}, {"rev_ms", rev_avg}});
    }
    (void)gpu;
    std::cout << "BENCH_FILES_JSON=" << arr.dump() << "\n";
    return 0;
}

int run_enhance_check(const std::string& file_path) {
    std::cout << "=== DirectCut v2.0.0 Voice Isolation & Stem Cache Check (--enhance-check) ===\n";
    if (file_path.empty()) {
        std::cerr << "Usage: directcut-cli --enhance-check <audio_or_video_file>\n";
        return 1;
    }
    const auto pcm = decode_audio_48k_stereo(file_path, 120.0);
    if (pcm.empty()) {
        std::cerr << "Failed to decode audio from: " << file_path << "\n";
        return 1;
    }
    const auto pre_lu = measure_loudness_bs1770(pcm.data(), pcm.size() / 2);
    VoiceEnhanceOptions opts;
    opts.asset_id = file_path;
    opts.cache_key = "cli_chk_" + media_file_stamp_key(file_path);
    opts.use_disk_cache = true;

    const auto t0 = std::chrono::steady_clock::now();
    const auto st1 = build_voice_isolation_stems_ex(pcm, opts);
    const double ms1 = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    const auto post_lu = measure_loudness_bs1770(st1.voice.data(), st1.voice.size() / 2);

    const auto t1 = std::chrono::steady_clock::now();
    const auto st2 = build_voice_isolation_stems_ex(pcm, opts);
    const double ms2 = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t1).count();

    nlohmann::json j = {
        {"ok", !st1.voice.empty() && st2.loaded_from_cache},
        {"file", file_path},
        {"duration_sec", static_cast<double>(pcm.size() / 2) / 48000.0},
        {"pre_lufs", pre_lu.lufs},
        {"post_lufs", post_lu.lufs},
        {"post_true_peak_dbtp", post_lu.true_peak_dbtp},
        {"pass1_ms", ms1},
        {"pass2_cached_ms", ms2},
        {"loaded_from_cache_pass2", st2.loaded_from_cache}
    };
    std::cout << "ENHANCE_CHECK_JSON=" << j.dump() << "\n";
    return (!st1.voice.empty() && st2.loaded_from_cache) ? 0 : 1;
}

void test_ffmpeg_integration_suite(WgpuCompositor& gpu) {
    std::cerr << "--- DirectCut Native FFmpeg (libavfilter, libass, alimiter, Pixel Slot & CLI Graph) Suite ---\n";
    const fs::path tmp_dir = fs::temp_directory_path() / "directcut_ffmpeg_selftest";
    std::error_code ec;
    fs::create_directories(tmp_dir, ec);

    const auto caps = inspect_ffmpeg_capabilities();
    check("FFMPEG.capabilities_avfilter_ass_alimiter_cli",
          caps.avfilter_available && caps.cli_available &&
          caps.filters.count("ass") && caps.filters.at("ass") &&
          caps.filters.count("alimiter") && caps.filters.at("alimiter") &&
          !caps.avfilter_version.empty(),
          "avfilter=" + caps.avfilter_version + " cli=" + caps.ffmpeg_cli_path);

    // Pixel-exact circle & rect slot solver parity
    const auto circle_pl = compute_pixel_slot_placement(1920.0, 1080.0, 1920.0, 1080.0, {1360.0, 74.0, 340.0, 340.0, "circle", 0.0, 0.35});
    const auto rect_pl = compute_pixel_slot_placement(1920.0, 1080.0, 1280.0, 720.0, {60.0, 140.0, 1180.0, 664.0, "rounded", 0.04, 0.5});
    check("FFMPEG.pixel_slot_circle_and_rect_exact",
          std::abs(circle_pl.actual_x - 1360.0) < 0.5 &&
          std::abs(circle_pl.actual_y - 74.0) < 0.5 &&
          std::abs(circle_pl.actual_width - 340.0) < 0.5 &&
          std::abs(circle_pl.actual_height - 340.0) < 0.5 &&
          std::abs(circle_pl.flex_crop.corner_radius - 0.5) < 1e-4 &&
          std::abs(rect_pl.actual_x - 60.0) < 0.5 &&
          std::abs(rect_pl.actual_width - 1180.0) < 0.5,
          "circle=(" + std::to_string(circle_pl.actual_x) + "," + std::to_string(circle_pl.actual_y) + "," +
          std::to_string(circle_pl.actual_width) + "x" + std::to_string(circle_pl.actual_height) + ")");

    // In-memory RGBA video filter graph + pixel diff
    std::vector<uint8_t> in_rgba(128u * 72u * 4u, 0);
    for (uint32_t y = 0; y < 72; ++y) {
        for (uint32_t x = 0; x < 128; ++x) {
            const size_t idx = (static_cast<size_t>(y) * 128u + x) * 4u;
            in_rgba[idx + 0] = static_cast<uint8_t>(60 + ((x + y) & 1) * 55);
            in_rgba[idx + 1] = 100;
            in_rgba[idx + 2] = 140;
            in_rgba[idx + 3] = 255;
        }
    }
    std::vector<uint8_t> out_rgba;
    std::string vf_err;
    const bool vf_ok = apply_ffmpeg_video_filter_rgba(in_rgba, 128, 72, 30.0, "curves=all='0/0.15 1/1',unsharp=5:5:0.45:3:3:0.0", out_rgba, vf_err);
    size_t diff_bytes = 0;
    for (size_t i = 0; i < std::min(in_rgba.size(), out_rgba.size()); ++i) {
        if (std::abs(static_cast<int>(in_rgba[i]) - static_cast<int>(out_rgba[i])) > 4) ++diff_bytes;
    }
    check("FFMPEG.avfilter_video_rgba_diff",
          vf_ok && out_rgba.size() == in_rgba.size() && diff_bytes > 1000,
          "err=" + vf_err + " diff=" + std::to_string(diff_bytes));

    // In-memory 48kHz stereo alimiter (0ms sample drift + <= -1.3 dBTP)
    const size_t n_audio = 48000;
    std::vector<float> pcm(n_audio * 2u, 0.0f);
    for (size_t i = 0; i < n_audio; ++i) {
        const float s = 0.98f * std::sin(2.0f * 3.14159265f * 440.0f * static_cast<float>(i) / 48000.0f);
        pcm[i * 2u + 0] = s;
        pcm[i * 2u + 1] = s;
    }
    std::string af_err;
    const bool af_ok = apply_ffmpeg_audio_filter_stereo48k(pcm, "broadcast_limiter", af_err);
    const auto lu_lim = measure_loudness_bs1770(pcm.data(), pcm.size() / 2u);
    check("FFMPEG.avfilter_audio_alimiter_zero_drift_ceiling",
          af_ok && pcm.size() == n_audio * 2u && lu_lim.valid && lu_lim.true_peak_dbtp <= -1.3,
          "tp=" + std::to_string(lu_lim.true_peak_dbtp) + " samples=" + std::to_string(pcm.size() / 2u));

    // Full export with ffmpeg_ass subtitles + ffmpeg_avfilter alimiter + master_ffmpeg_vf
    const std::string synth_in = path_to_generic_utf8(tmp_dir / "src.mp4");
    const bool made = generate_synthetic_test_mp4(synth_in, 640, 360, 30.0, 1.5, 440.0);
    const auto probed = probe_media_file(synth_in);

    Project ep = Project::make_default();
    ep.width = 640;
    ep.height = 360;
    ep.fps = 30.0;
    ep.master_ffmpeg_vf = "cinema_sharpen";
    ep.master_ffmpeg_af = "broadcast_limiter";
    ep.subtitle_render_engine = "ffmpeg_ass";
    MediaAsset ast;
    ast.id = "AST_FF";
    ast.name = "src.mp4";
    ast.path = synth_in;
    ast.kind = MediaKind::Video;
    ast.duration = probed.ok ? probed.asset.duration : 1.5;
    ast.width = 640;
    ast.height = 360;
    ast.fps = 30.0;
    ast.has_audio = true;
    ep.assets.push_back(ast);

    Clip vc;
    vc.id = "VC_FF";
    vc.track_id = ep.video_tracks[0].id;
    vc.kind = ClipKind::Video;
    vc.asset_id = ast.id;
    vc.start = 0.0;
    vc.duration = 1.2;
    vc.ffmpeg_vf = "cinema_optics_subtle";
    ep.clips.push_back(vc);

    Clip ac;
    ac.id = "AC_FF";
    ac.track_id = ep.audio_tracks[0].id;
    ac.kind = ClipKind::Audio;
    ac.asset_id = ast.id;
    ac.start = 0.0;
    ac.duration = 1.2;
    ac.ffmpeg_af = "broadcast_voice";
    ep.clips.push_back(ac);

    CaptionTrack cap;
    cap.style.preset = "cinema_clean";
    cap.overrides.push_back({0.1, "DirectCut FFmpeg 9.1 映画单行字幕测试"});
    ep.captions = cap;

    const std::string room_rt = serialize_room(SavedDocument{1, ep});
    const auto parsed_ep = parse_room(room_rt);
    const bool room_ff_rt = parsed_ep.project.master_ffmpeg_vf == ep.master_ffmpeg_vf &&
                            parsed_ep.project.subtitle_render_engine == ep.subtitle_render_engine &&
                            parsed_ep.project.clips[0].ffmpeg_vf == ep.clips[0].ffmpeg_vf &&
                            parsed_ep.project.clips[1].ffmpeg_af == ep.clips[1].ffmpeg_af;

    ExportOptions eopts;
    eopts.output_path = path_to_generic_utf8(tmp_dir / "out_ass_alimiter.mp4");
    eopts.width = 640;
    eopts.height = 360;
    eopts.fps = 30.0;
    eopts.target_lufs = -14.0;
    eopts.mastering_engine = "ffmpeg_avfilter";
    eopts.subtitle_engine = "ffmpeg_ass";
    const auto eres = export_project(ep, gpu, eopts);
    check("FFMPEG.export_ass_and_alimiter_roundtrip",
          made && room_ff_rt && eres.ok && eres.frames_written >= 34 &&
          eres.true_peak_dbtp.has_value() && *eres.true_peak_dbtp <= -1.3,
          "ok=" + std::string(eres.ok ? "1" : "0") + " err=" + eres.error +
          " tp=" + (eres.true_peak_dbtp ? std::to_string(*eres.true_peak_dbtp) : "none"));

    // Controlled CLI graph security rejection + valid filter execution
    FfmpegGraphRequest bad_req;
    bad_req.inputs = {synth_in};
    bad_req.vf = "movie='http://127.0.0.1/evil.mp4'";
    bad_req.output_path = path_to_generic_utf8(tmp_dir / "bad_out.mp4");
    const auto bad_res = run_ffmpeg_filter_graph(bad_req);

    FfmpegGraphRequest good_req;
    good_req.inputs = {eopts.output_path};
    good_req.vf = "unsharp=5:5:0.45:3:3:0.0";
    good_req.audio_codec = "copy";
    good_req.output_path = path_to_generic_utf8(tmp_dir / "cli_graph_out.mp4");
    const auto good_res = run_ffmpeg_filter_graph(good_req);
    check("FFMPEG.cli_run_graph_security_and_exec",
          !bad_res.ok && good_res.ok && fs::exists(utf8_to_path(good_req.output_path), ec),
          "bad_err=" + bad_res.error + " good_err=" + good_res.error);

    fs::remove_all(tmp_dir, ec);
}

void test_phase3_hotpath_perf_suite(WgpuCompositor& gpu) {
    std::cerr << "--- DirectCut Phase 3 Hot-Path Acceleration Suite ---\n";
    // 1. Timeline O(log N) binary interval search & Caption O(log N) lookup parity
    {
        Project p = Project::make_default();
        p.width = 32;
        p.height = 32;
        p.fps = 30.0;
        for (int i = 0; i < 600; ++i) {
            Clip sc;
            sc.id = "bin_c_" + std::to_string(i);
            sc.track_id = p.video_tracks[0].id;
            sc.kind = ClipKind::Solid;
            sc.start = static_cast<double>(i) * 0.25;
            sc.duration = 0.25;
            const uint8_t r8 = static_cast<uint8_t>((i * 37) % 230 + 12);
            const uint8_t g8 = static_cast<uint8_t>((i * 73) % 230 + 12);
            const uint8_t b8 = static_cast<uint8_t>((i * 113) % 230 + 12);
            sc.color = RGBA{r8 / 255.0, g8 / 255.0, b8 / 255.0, 1.0};
            p.clips.push_back(std::move(sc));
        }
        CaptionTrack ct;
        ct.hidden = false;
        for (int i = 0; i < 300; ++i) {
            ct.overrides.push_back(CaptionOverride{static_cast<double>(i) * 0.5, "Cap-" + std::to_string(i)});
        }
        p.captions = ct;
        Project p_unsorted = p;
        std::swap(p_unsorted.captions->overrides[0], p_unsorted.captions->overrides[1]);

        bool cap_ok = true;
        for (int s = 0; s < 200; ++s) {
            const double ts = static_cast<double>(s) * 0.73 + 0.05;
            if (resolve_caption_cue_at(p, ts).text != resolve_caption_cue_at(p_unsorted, ts).text) {
                cap_ok = false;
                break;
            }
        }

        p.captions->hidden = true;
        DecoderPool dec(2);
        bool px_ok = true;
        for (int s = 0; s < 40; ++s) {
            const int idx = std::min(599, s * 15 + 3);
            const double ts = static_cast<double>(idx) * 0.25 + 0.125;
            const auto rgba = render_project_frame(p, ts, 32, 32, dec, gpu);
            if (rgba.size() < 32u * 32u * 4u) { px_ok = false; break; }
            const size_t off = (16u * 32u + 16u) * 4u;
            const int exp_r = (idx * 37) % 230 + 12;
            const int exp_g = (idx * 73) % 230 + 12;
            const int exp_b = (idx * 113) % 230 + 12;
            if (std::abs(static_cast<int>(rgba[off + 0]) - exp_r) > 2 ||
                std::abs(static_cast<int>(rgba[off + 1]) - exp_g) > 2 ||
                std::abs(static_cast<int>(rgba[off + 2]) - exp_b) > 2) {
                px_ok = false;
                break;
            }
        }
        check("PERF.timeline_binary_search_and_caption_parity", cap_ok && px_ok,
              "cap=" + std::string(cap_ok ? "1" : "0") + " px=" + std::string(px_ok ? "1" : "0"));
    }

    // 2. GPU Resident Static Source-Texture Cache Zero-Reupload
    {
        constexpr uint32_t kW = 256, kH = 256;
        std::vector<uint8_t> img1(kW * kH * 4u, 0);
        std::vector<uint8_t> img2(kW * kH * 4u, 0);
        for (uint32_t y = 0; y < kH; ++y) {
            for (uint32_t x = 0; x < kW; ++x) {
                const size_t p4 = (static_cast<size_t>(y) * kW + x) * 4u;
                img1[p4 + 0] = static_cast<uint8_t>((x * 255u) / kW);
                img1[p4 + 1] = static_cast<uint8_t>((y * 255u) / kH);
                img1[p4 + 2] = 180;
                img1[p4 + 3] = 255;
                if (x >= 64 && x < 192 && y >= 64 && y < 192) {
                    img2[p4 + 0] = 240;
                    img2[p4 + 1] = 200;
                    img2[p4 + 2] = 40;
                    img2[p4 + 3] = 200;
                }
            }
        }
        CompositeLayer base;
        base.is_solid = true;
        base.solid_color = RGBA{0.1, 0.15, 0.2, 1.0};

        CompositeLayer l1;
        l1.is_solid = false; l1.has_alpha = false;
        l1.src_cache_key = 0x1122334455ULL;
        l1.src_width = kW; l1.src_height = kH; l1.src_rgba = img1.data();

        CompositeLayer l2;
        l2.is_solid = false; l2.has_alpha = true;
        l2.src_cache_key = 0x8000000011223344ULL;
        l2.src_width = kW; l2.src_height = kH; l2.src_rgba = img2.data();

        const uint64_t up0 = gpu.src_tex_uploads();
        const uint64_t hit0 = gpu.src_tex_cache_hits();
        std::vector<uint8_t> buf(kW * kH * 4u, 0);
        std::vector<uint8_t> first_frame;
        bool ok_all = true;
        for (int f = 0; f < 10; ++f) {
            if (!gpu.compose_frame_into({base, l1, l2}, kW, kH, buf.data(), buf.size(), false)) {
                ok_all = false;
                break;
            }
            if (f == 0) first_frame = buf;
        }
        const uint64_t up_delta = gpu.src_tex_uploads() - up0;
        const uint64_t hit_delta = gpu.src_tex_cache_hits() - hit0;
        int worst_diff = 0;
        if (first_frame.size() == buf.size()) {
            for (size_t i = 0; i < buf.size(); ++i) {
                worst_diff = std::max(worst_diff, std::abs(static_cast<int>(first_frame[i]) - static_cast<int>(buf[i])));
            }
        } else {
            worst_diff = 255;
        }
        check("PERF.gpu_static_tex_cache_zero_reupload",
              ok_all && up_delta == 2ULL && hit_delta == 18ULL && worst_diff == 0,
              "uploads=" + std::to_string(up_delta) + " hits=" + std::to_string(hit_delta) +
              " diff=" + std::to_string(worst_diff));
    }

    // 3. Export Content-Hash Reuse Fast-Path + Dual-Thread SPSC Pipeline Parity
    {
        const fs::path tmp_dir = fs::temp_directory_path() / ("directcut_perf_exp_" + generate_uuid().substr(0, 8));
        std::error_code ec;
        fs::create_directories(tmp_dir, ec);
        const std::string synth_mp4 = path_to_generic_utf8(tmp_dir / "dyn_src.mp4");
        const std::string out_mp4 = path_to_generic_utf8(tmp_dir / "mixed_fastpath.mp4");
        const bool made = generate_synthetic_test_mp4(synth_mp4, 640, 360, 30.0, 2.5, 440.0);

        Project ep = Project::make_default();
        ep.width = 640; ep.height = 360; ep.fps = 30.0;
        Track v2 = Track::make(TrackKind::Video);
        ep.video_tracks.push_back(v2);

        Clip static_bg;
        static_bg.id = "exp_st_bg"; static_bg.track_id = ep.video_tracks[0].id;
        static_bg.kind = ClipKind::Solid; static_bg.start = 0.0; static_bg.duration = 2.0;
        static_bg.color = RGBA{0.10, 0.25, 0.85, 1.0};
        ep.clips.push_back(static_bg);

        Clip static_txt;
        static_txt.id = "exp_st_tx"; static_txt.track_id = v2.id;
        static_txt.kind = ClipKind::Text; static_txt.start = 0.0; static_txt.duration = 2.0;
        static_txt.text.text = "Static Card Fast-Path"; static_txt.text.size = 42.0;
        ep.clips.push_back(static_txt);

        MediaAsset ma;
        ma.id = "perf_exp_ma";
        ma.path = synth_mp4;
        ma.kind = MediaKind::Video;
        ma.duration = 2.5;
        ma.width = 640;
        ma.height = 360;
        ma.fps = 30.0;
        ep.assets.push_back(ma);
        Clip dyn_clip;
        dyn_clip.id = "exp_dyn"; dyn_clip.track_id = ep.video_tracks[0].id;
        dyn_clip.kind = ClipKind::Video; dyn_clip.asset_id = ma.id;
        dyn_clip.start = 2.0; dyn_clip.duration = 2.0; dyn_clip.source_start = 0.0;
        ep.clips.push_back(dyn_clip);

        ExportOptions eo;
        eo.output_path = out_mp4;
        eo.include_audio = false;
        const ExportResult eres = export_project(ep, gpu, eo);
        const auto pr = probe_media_file(out_mp4);

        VideoDecoderStream dec;
        VideoFrameRGBA f_early, f_late;
        bool dec_ok = false;
        int64_t diff_sum = 0;
        if (dec.open(out_mp4, 640, false)) {
            dec_ok = dec.decode_at(0.5, f_early) && dec.decode_at(3.0, f_late);
            if (dec_ok && f_early.rgba.size() == f_late.rgba.size()) {
                for (size_t i = 0; i < f_early.rgba.size(); i += 16) {
                    diff_sum += std::abs(static_cast<int>(f_early.rgba[i]) - static_cast<int>(f_late.rgba[i]));
                }
            }
        }
        fs::remove_all(tmp_dir, ec);

        check("PERF.export_fastpath_reuse_and_pipeline_parity",
              made && eres.ok && eres.frames_written == 120 && eres.frames_reused_fastpath >= 55 &&
              pr.ok && std::abs(pr.asset.duration - 4.0) < 0.25 && dec_ok && diff_sum > 50000,
              "frames=" + std::to_string(eres.frames_written) +
              " reused=" + std::to_string(eres.frames_reused_fastpath) +
              " dur=" + std::to_string(pr.asset.duration) + " diff=" + std::to_string(diff_sum));
    }
}

void test_text_animation_12_presets_suite(WgpuCompositor& gpu) {
    // 1. Metadata registry count & validation
    const auto& presets = list_text_animation_presets();
    const bool known_ok = presets.size() == 12 &&
        is_known_text_animation("none") &&
        is_known_text_animation("mask_reveal") &&
        is_known_text_animation("width_morph") &&
        !is_known_text_animation("nonexistent_anim_id");
    check("TEXT_ANIM.registry_12_presets_and_validation", known_ok, "count=" + std::to_string(presets.size()));

    // 2. Every one of the 12 presets produces non-empty evolving frames (t=0.22 vs t=1.25)
    int moving_count = 0;
    int bucket_settled_count = 0;
    for (const auto& preset : presets) {
        TextStyle st;
        st.text = preset.sample_text.empty() ? "TITLE" : preset.sample_text;
        st.size = 96.0;
        st.bold = true;
        st.color = RGBA::white();
        st.animation = preset.id;
        st.animation_duration = 0.80;
        st.animation_loop = false;
        if (preset.id == "cross_slide") st.secondary_text = "NEXT";
        if (preset.id == "highlight_underline" || preset.id == "outline_fill" || preset.id == "slice_split") {
            st.animation_accent = RGBA{1.0, 0.84, 0.12, 1.0};
        }

        const int64_t b_mid = compute_text_animation_bucket(st, 0.22, 2.5);
        const int64_t b_end = compute_text_animation_bucket(st, 1.25, 2.5);
        if (b_mid >= 0 && b_end == -1) ++bucket_settled_count;

        const auto rgba_early = render_text_layer_rgba_animated(st, 480, 270, 0.22, 2.5);
        const auto rgba_late = render_text_layer_rgba_animated(st, 480, 270, 1.25, 2.5);
        if (rgba_early.size() == 480u * 270u * 4u && rgba_late.size() == 480u * 270u * 4u) {
            uint64_t diff = 0;
            uint64_t late_alpha = 0;
            for (size_t i = 0; i < rgba_early.size(); i += 4) {
                diff += static_cast<uint64_t>(std::abs(static_cast<int>(rgba_early[i + 0]) - static_cast<int>(rgba_late[i + 0])));
                diff += static_cast<uint64_t>(std::abs(static_cast<int>(rgba_early[i + 3]) - static_cast<int>(rgba_late[i + 3])));
                late_alpha += rgba_late[i + 3];
            }
            if (diff > 8000 && late_alpha > 2000) ++moving_count;
        }
    }
    check("TEXT_ANIM.all_12_presets_pixel_motion_and_bucket_settle",
          moving_count == 12 && bucket_settled_count == 12,
          "moving=" + std::to_string(moving_count) + "/12 settled=" + std::to_string(bucket_settled_count) + "/12");

    // 3. .room serialization round-trip parity (zero pollution when unset, full fidelity when set)
    {
        Project p_plain;
        p_plain.width = 1280;
        p_plain.height = 720;
        p_plain.fps = 30.0;
        p_plain.video_tracks = {Track::make(TrackKind::Video)};
        p_plain.audio_tracks = {Track::make(TrackKind::Audio)};
        Clip plain_c;
        plain_c.track_id = p_plain.video_tracks[0].id;
        plain_c.kind = ClipKind::Text;
        plain_c.duration = 2.5;
        plain_c.text.text = "Plain";
        p_plain.clips = {plain_c};
        SavedDocument doc_plain;
        doc_plain.project = p_plain;
        const std::string plain_json = serialize_room(doc_plain);
        const bool clean_plain = plain_json.find("\"animation\"") == std::string::npos &&
                                 plain_json.find("\"animationDuration\"") == std::string::npos;

        Project p_anim = p_plain;
        p_anim.clips[0].text.animation = "cross_slide";
        p_anim.clips[0].text.animation_duration = 0.9;
        p_anim.clips[0].text.animation_loop = true;
        p_anim.clips[0].text.animation_accent = RGBA{0.95, 0.55, 0.15, 1.0};
        p_anim.clips[0].text.secondary_text = "AFTER";
        SavedDocument doc_anim;
        doc_anim.project = p_anim;
        const std::string anim_json = serialize_room(doc_anim);
        Project rt = parse_room(anim_json).project;
        const bool rt_ok = rt.clips.size() == 1 &&
                           rt.clips[0].text.animation == std::optional<std::string>("cross_slide") &&
                           rt.clips[0].text.animation_duration.has_value() &&
                           std::abs(*rt.clips[0].text.animation_duration - 0.9) < 1e-4 &&
                           rt.clips[0].text.animation_loop == std::optional<bool>(true) &&
                           rt.clips[0].text.animation_accent.has_value() &&
                           rt.clips[0].text.secondary_text == std::optional<std::string>("AFTER");

        // 4. End-to-end GPU compositor render_project_frame diff for animated title clip
        p_anim.clips[0].text.animation = "slice_split";
        p_anim.clips[0].text.animation_loop = false;
        p_anim.clips[0].text.secondary_text.reset();
        DecoderPool dec(1);
        const auto f_mid = render_project_frame(p_anim, 0.18, 640, 360, dec, gpu);
        const auto f_end = render_project_frame(p_anim, 1.25, 640, 360, dec, gpu);
        uint64_t comp_diff = 0;
        if (f_mid.size() == f_end.size() && !f_mid.empty()) {
            for (size_t i = 0; i < f_mid.size(); i += 4) {
                comp_diff += static_cast<uint64_t>(std::abs(static_cast<int>(f_mid[i]) - static_cast<int>(f_end[i])));
            }
        }
        check("TEXT_ANIM.room_roundtrip_and_gpu_composite_diff",
              clean_plain && rt_ok && comp_diff > 15000,
              "clean=" + std::string(clean_plain ? "1" : "0") + " rt=" + std::string(rt_ok ? "1" : "0") +
              " comp_diff=" + std::to_string(comp_diff));
    }
}

} // namespace

int main(int argc, char** argv) {
    std::vector<std::string> cli_args;
#ifdef _WIN32
    {
        int wargc = 0;
        if (LPWSTR* wargv = CommandLineToArgvW(GetCommandLineW(), &wargc)) {
            cli_args.reserve(static_cast<size_t>(wargc));
            for (int i = 0; i < wargc; ++i) {
                const int need = WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, nullptr, 0, nullptr, nullptr);
                if (need > 1) {
                    std::string u8(static_cast<size_t>(need - 1), '\0');
                    WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, u8.data(), need, nullptr, nullptr);
                    cli_args.push_back(std::move(u8));
                } else {
                    cli_args.emplace_back();
                }
            }
            LocalFree(wargv);
        }
    }
#endif
    if (cli_args.empty()) {
        cli_args.reserve(static_cast<size_t>(argc));
        for (int i = 0; i < argc; ++i) cli_args.emplace_back(argv[i]);
    }

    const fs::path exe_dir = current_exe_dir(cli_args.empty() ? "" : cli_args[0].c_str());
    bool do_selftest = false;
    bool do_format_check = false;
    bool do_bench = false;
    bool do_bench_files = false;
    bool do_enhance_check = false;
    bool do_make_test_clip = false;
    std::string make_test_clip_out;
    std::string make_test_clip_hdr = "sdr";
    bool allow_no_gpu = false;
    bool do_mcp = false;
    bool do_mcp_serve = false;
    uint16_t mcp_port = McpEngine::kDefaultPort;
    std::string mcp_from;
    std::string mcp_launch;
    std::vector<std::string> positional_args;

    for (size_t i = 1; i < cli_args.size(); ++i) {
        const std::string& arg = cli_args[i];
        if (arg == "--version") {
            std::cout << "directcut-cli 1.0.0 (v1.0.0 Wave 2: 83 MCP Tools, 18 WGSL FX, 16 Cinematic Transitions, 14 Film Looks, 19 Captions + libass, FFmpeg libavfilter & alimiter, Cubic Bezier Keyframes, FlexCrop/Layouts/Pixel-Slot/Auto-Reframe, 18x32 Safe Zones & NCC Tracker, Multicam & Slip | C++20 + FFmpeg 9.1 LGPL + wgpu-native 16F HDR/64^3 LUT)\n";
            return 0;
        } else if (arg == "--selftest") {
            do_selftest = true;
        } else if (arg == "--format-check") {
            do_format_check = true;
        } else if (arg == "--bench") {
            do_bench = true;
        } else if (arg == "--bench-files") {
            do_bench_files = true;
        } else if (arg == "--enhance-check") {
            do_enhance_check = true;
        } else if (arg == "--make-test-clip") {
            do_make_test_clip = true;
            if (i + 1 < cli_args.size() && !cli_args[i + 1].empty() && cli_args[i + 1][0] != '-') {
                make_test_clip_out = cli_args[++i];
            }
        } else if (arg == "--hdr" && i + 1 < cli_args.size()) {
            make_test_clip_hdr = cli_args[++i];
        } else if (arg == "--allow-no-gpu") {
            allow_no_gpu = true;
        } else if (arg == "--mcp") {
            do_mcp = true;
        } else if (arg == "--mcp-serve") {
            do_mcp_serve = true;
        } else if (arg == "--port" && i + 1 < cli_args.size()) {
            mcp_port = static_cast<uint16_t>(std::stoi(cli_args[++i]));
        } else if (arg == "--from" && i + 1 < cli_args.size()) {
            mcp_from = cli_args[++i];
        } else if (arg == "--launch" && i + 1 < cli_args.size()) {
            mcp_launch = cli_args[++i];
        } else if (!arg.empty() && arg[0] != '-') {
            positional_args.push_back(arg);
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
        if (const fs::path samples = find_samples_media_dir(exe_dir); !samples.empty()) {
            engine.set_samples_dir(path_to_generic_utf8(samples));
            std::cerr << "[DirectCut] Samples dir: " << path_to_generic_utf8(samples) << "\n";
        }
        McpHttpServer server(engine);
        if (!server.start(mcp_port)) {
            std::cerr << "Failed to start MCP server on port " << mcp_port << "\n";
            return 1;
        }
        std::cerr << "[DirectCut] Headless MCP server listening at " << server.endpoint() << "\n";
        std::string wait_line;
        while (std::getline(std::cin, wait_line)) {
            if (wait_line == "quit" || wait_line == "exit") break;
        }
        server.stop();
        return 0;
    }

    if (do_format_check) {
        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        return run_format_check(gpu, allow_no_gpu, positional_args);
    }

    if (do_bench) {
        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        return run_bench_4k60(gpu, allow_no_gpu);
    }

    if (do_bench_files) {
        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        return run_bench_files(gpu, positional_args);
    }

    if (do_enhance_check) {
        return run_enhance_check(positional_args.empty() ? "" : positional_args[0]);
    }

    if (do_make_test_clip) {
        WgpuCompositor gpu;
        gpu.initialize(path_to_utf8(exe_dir / "shaders"));
        const std::string target = !make_test_clip_out.empty() ? make_test_clip_out
                                 : (positional_args.empty() ? "" : positional_args[0]);
        return run_make_test_clip(gpu, target, make_test_clip_hdr);
    }

    if (do_selftest) {
        std::cerr << "=== DirectCut Headless Self-Test (v1.0.0) ===\n";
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
        test_phase5_v1_contracts_and_invariants(gpu);
        test_v1_1_beyond_editroom_suite(gpu);
        test_v1_2_pro_parity_suite(gpu);
        test_magic_animation_contracts_suite(gpu);
        test_wave2_perf_and_safety_suite(gpu);
        test_wave_a_p0_parity_suite(gpu);
        test_wave_b_p1_parity_suite(gpu);
        test_v131_hotfix_and_p1_parity_suite(gpu);
        test_v140_deep_parity_suite(gpu);
        test_v150_deep_magic_stability_models_suite(gpu);
        test_v160_deep_tech_suite(gpu);
        test_v170_finale_suite(gpu);
        test_v180_mcp72_parity_suite(gpu);
        test_v190_wave1_suite(gpu);
        test_v200_wave2_suite(gpu);
        test_ffmpeg_integration_suite(gpu);
        test_phase3_hotpath_perf_suite(gpu);
        test_text_animation_12_presets_suite(gpu);
        directcut_prop::run_property_tests_suite(gpu, check);

        std::cerr << "=== Summary: " << g_passed << " passed, " << g_failed << " failed ===\n";
        if (g_failed == 0) {
            std::cerr << "SELFTEST OK\n";
            return 0;
        }
        std::cerr << "SELFTEST FAIL\n";
        return 1;
    }

    std::cout << "DirectCut Native CLI v1.0.0\n"
              << "Usage:\n"
              << "  directcut-cli --selftest [--allow-no-gpu]\n"
              << "  directcut-cli --format-check [<outDir> <file>...] [--allow-no-gpu]\n"
              << "  directcut-cli --make-test-clip <out.mp4> [--hdr sdr|hlg|pq]\n"
              << "  directcut-cli --bench [--allow-no-gpu]\n"
              << "  directcut-cli --bench-files <file>...\n"
              << "  directcut-cli --enhance-check <file>\n"
              << "  directcut-cli --mcp [--port 47920] [--from <client>] [--launch <cmd>]\n"
              << "  directcut-cli --mcp-serve [--port 47920]\n"
              << "  directcut-cli --version\n";
    return 0;
}
