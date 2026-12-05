#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif

#include "openeditroom/editor_model.hpp"
#include "openeditroom/gpu_compositor.hpp"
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
    // Simulate a macOS Editroom .room file with platform-specific unknown fields (bookmark, captions, magicHistory).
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

    // Test atomic file save + relative media relink in temp folder.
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

    // Live edit coalesces multiple slider drags into 1 undo step.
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
    const double mid = 0.3; // Slow-mo dip to 30% in the middle.
    double max_err = 0.0;
    for (int i = 0; i <= 40; ++i) {
        const double s = 0.5 + i * 0.2; // 0.5 ... 8.5s in source
        const double dt = r.span(0.5, s, mid);
        const double s_back = r.source(0.5, dt, mid);
        max_err = std::max(max_err, std::abs(s_back - s));
    }
    check("SPEED_RAMP.roundtrip", max_err < 1e-4, "max_err=" + std::to_string(max_err));

    // Mirror symmetry check for reversed playback.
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
    Clip c2; c2.track_id = v1; c2.kind = ClipKind::Solid; c2.start = 4.0; c2.duration = 2.0; // Touching c1 -> carried
    Clip c3; c3.track_id = v1; c3.kind = ClipKind::Solid; c3.start = 7.0; c3.duration = 2.0; // Gap of 1.0s -> static blocker!
    const std::string id1 = model.add_clip(c1);
    const std::string id2 = model.add_clip(c2);
    const std::string id3 = model.add_clip(c3);

    // Attempt to extend c1 tail from 4.0 to 6.5 (delta +2.5): c2 can only move +1.0 before colliding with c3 at 7.0!
    const double applied = model.sticky_trim_tail(id1, 6.5);
    check("NLE.sticky_bisection", std::abs(applied - 5.0) < 1e-3 && model.trim_blockers().count(id3) == 1,
          "applied_end=" + std::to_string(applied));

    // Split c1 at t=2.0 with linked audio clip.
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

    // Ripple delete id2 and close gaps on v1.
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

void test_wgpu_wgsl_pixel_truth(const fs::path& exe_dir, bool allow_no_gpu) {
    WgpuCompositor gpu;
    const auto info = gpu.initialize(path_to_utf8(exe_dir / "shaders"));
    if (!info.available) {
        if (allow_no_gpu) {
            std::cerr << "[SKIP] WGPU_WGSL_LUT_TRUTH - no GPU adapter (" << info.error << ")\n";
            return;
        }
        check("WGPU_WGSL.init", false, info.error);
        return;
    }
    check("WGPU_WGSL.init", true, info.device_name + " [" + info.backend_name + "]");

    // 4x4 RGBA8 test chart.
    constexpr uint32_t W = 4, H = 4;
    std::vector<uint8_t> img(W * H * 4, 255);
    auto set_px = [&](uint32_t x, uint32_t y, uint8_t r, uint8_t g, uint8_t b, uint8_t a = 255) {
        const size_t o = (static_cast<size_t>(y) * W + x) * 4;
        img[o] = r; img[o + 1] = g; img[o + 2] = b; img[o + 3] = a;
    };
    set_px(0, 0, 64, 64, 64);      // Neutral dark gray (for +1 EV -> ~128)
    set_px(1, 0, 200, 40, 20);     // Saturated red (for desaturation -> Rec.709 luma ~73)
    set_px(2, 0, 30, 30, 30);      // Shadow sample
    set_px(3, 0, 210, 210, 210);   // Highlight sample

    // 1. Identity grade must reproduce pixels within <= 1/255.
    {
        ColorGrade id_grade;
        auto out = gpu.apply_grade_lut32(img, W, H, id_grade);
        int worst = 0;
        for (size_t i = 0; i < img.size(); ++i) {
            worst = std::max(worst, std::abs(static_cast<int>(out[i]) - static_cast<int>(img[i])));
        }
        check("WGPU_WGSL.identity_lut", worst <= 1, "worst_diff=" + std::to_string(worst));
    }

    // 2. Exposure +1.0 EV doubles linear value: 64 -> ~128.
    {
        ColorGrade exp_grade;
        exp_grade.exposure = 1.0;
        auto out = gpu.apply_grade_lut32(img, W, H, exp_grade);
        const int r0 = out[0], g0 = out[1], b0 = out[2];
        const bool ok = std::abs(r0 - 128) <= 2 && std::abs(g0 - 128) <= 2 && std::abs(b0 - 128) <= 2;
        check("WGPU_WGSL.exposure_plus1", ok, "rgb=(" + std::to_string(r0) + "," + std::to_string(g0) + "," + std::to_string(b0) + ")");
    }

    // 3. Saturation -100 produces exact Rec.709 monochrome (R == G == B ~= 0.2126*200 + 0.7152*40 + 0.0722*20 = 72.57).
    {
        ColorGrade mono_grade;
        mono_grade.saturation = -100.0;
        auto out = gpu.apply_grade_lut32(img, W, H, mono_grade);
        const int r1 = out[4], g1 = out[5], b1 = out[6];
        const bool ok = std::abs(r1 - g1) <= 1 && std::abs(g1 - b1) <= 1 && std::abs(r1 - 73) <= 2;
        check("WGPU_WGSL.desaturate_rec709", ok, "rgb=(" + std::to_string(r1) + "," + std::to_string(g1) + "," + std::to_string(b1) + ")");
    }

    // 4. Shadows red wheel (x=1, y=0 -> +0.22 R, -0.11 G, -0.11 B weighted by 1-luma).
    {
        ColorGrade wheel_grade;
        wheel_grade.shadows = {1.0, 0.0};
        auto out = gpu.apply_grade_lut32(img, W, H, wheel_grade);
        const int r2 = out[8], g2 = out[9], b2 = out[10];
        const bool ok = (r2 > 70) && (g2 < 15) && (b2 < 15);
        check("WGPU_WGSL.shadow_wheel", ok, "rgb=(" + std::to_string(r2) + "," + std::to_string(g2) + "," + std::to_string(b2) + ")");
    }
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
                        {"serverInfo", {{"name", "OpenEditroom"}, {"version", "0.1.0"}}}
                    }}
                };
                std::cout << resp.dump() << "\n" << std::flush;
            } else if (method == "ping") {
                std::cout << nlohmann::json{{"jsonrpc", "2.0"}, {"id", id}, {"result", nlohmann::json::object()}}.dump() << "\n" << std::flush;
            } else if (!id.is_null()) {
                std::cout << nlohmann::json{
                    {"jsonrpc", "2.0"},
                    {"id", id},
                    {"error", {{"code", -32601}, {"message", "OpenEditroom Phase 0 bridge: full 44 MCP tools arrive in Phase 2"}}}
                }.dump() << "\n" << std::flush;
            }
        } catch (...) {
            // Ignore malformed line in stub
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
            std::cout << "openeditroom-cli 0.1.0 (Phase 0 | C++20 + wgpu-native WGSL)\n";
            return 0;
        } else if (arg == "--selftest") {
            do_selftest = true;
        } else if (arg == "--allow-no-gpu") {
            allow_no_gpu = true;
        } else if (arg == "--mcp") {
            do_mcp = true;
        }
    }

    if (do_mcp) {
        return run_mcp_stdio_stub();
    }

    if (do_selftest) {
        std::cerr << "=== OpenEditroom Headless Self-Test (Phase 0) ===\n";
        test_room_roundtrip_and_passthrough();
        test_undo_redo_200();
        test_speed_ramp_math();
        test_nle_sticky_and_gaps();
        test_wgpu_wgsl_pixel_truth(exe_dir, allow_no_gpu);
        std::cerr << "=== Summary: " << g_passed << " passed, " << g_failed << " failed ===\n";
        if (g_failed == 0) {
            std::cerr << "SELFTEST OK\n";
            return 0;
        }
        std::cerr << "SELFTEST FAIL\n";
        return 1;
    }

    std::cout << "OpenEditroom Native CLI v0.1.0\n"
              << "Usage:\n"
              << "  openeditroom-cli --selftest [--allow-no-gpu]\n"
              << "  openeditroom-cli --mcp\n"
              << "  openeditroom-cli --version\n";
    return 0;
}
