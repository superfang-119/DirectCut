// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/capcut_import.hpp"
#include "directcut/capcut_phase_b.hpp"

namespace directcut_capcut_phase_b {

inline bool near_b_test(double a, double b, double eps = 0.05) {
    return std::isfinite(a) && std::isfinite(b) && std::abs(a - b) <= eps;
}

inline void write_json_b(const std::filesystem::path& p, const nlohmann::json& j) {
    std::filesystem::create_directories(p.parent_path());
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    ofs << j.dump(2);
}

template <typename CheckFn>
void run_capcut_phase_b_tests(CheckFn&& check) {
    using namespace directcut;
    namespace fs = std::filesystem;

    const fs::path tmp_root = fs::temp_directory_path() / "directcut_capcut_phase_b_selftest";
    std::error_code ec;
    fs::remove_all(tmp_root, ec);
    fs::create_directories(tmp_root, ec);

    const fs::path media_file = tmp_root / "sample_b.mp4";
    { std::ofstream ofs(media_file, std::ios::binary); ofs << "phase_b_stub"; }
    const std::string media_path = media_file.generic_string();

    auto make_base_project = [&]() {
        Project p = Project::make_default();
        MediaAsset a;
        a.id = "pb-asset";
        a.path = media_path;
        a.name = "sample_b.mp4";
        a.kind = MediaKind::Video;
        a.duration = 10.0;
        a.width = 1920;
        a.height = 1080;
        p.assets.push_back(a);
        return p;
    };

    // 1. All 7 non-normal GPU BlendModes across both lv and cc + reset back to Normal.
    try {
        const std::vector<BlendMode> modes = {
            BlendMode::Multiply, BlendMode::Screen, BlendMode::Add,
            BlendMode::Lighten, BlendMode::Darken, BlendMode::Overlay, BlendMode::SoftLight
        };
        bool all_ok = true;
        std::string detail;
        for (const std::string variant : {"lv", "cc"}) {
            Project p = make_base_project();
            for (size_t i = 0; i < modes.size(); ++i) {
                Clip c;
                c.id = "bm-" + variant + "-" + std::to_string(i);
                c.track_id = p.video_tracks.at(0).id;
                c.kind = ClipKind::Video;
                c.asset_id = "pb-asset";
                c.start = static_cast<double>(i);
                c.duration = 1.0;
                c.blend_mode = modes[i];
                p.clips.push_back(c);
            }
            CapCutExportOptions opts;
            opts.target_variant = variant;
            opts.output_path = (tmp_root / ("bm_" + variant)).generic_string();
            opts.verify_roundtrip = true;
            const auto res = export_capcut_project(p, opts);
            const auto re = import_capcut_project(opts.output_path);
            bool v_ok = res.ok && res.report.value("roundtrip", nlohmann::json::object()).value("ok", false);
            for (size_t i = 0; v_ok && i < modes.size(); ++i) {
                const Clip* rc = re.document.project.find_clip("bm-" + variant + "-" + std::to_string(i));
                v_ok = rc && rc->effective_blend_mode() == modes[i];
            }
            // Clear blend_mode back to Normal and re-export
            if (v_ok) {
                Project cleared = re.document.project;
                cleared.clips[0].blend_mode = BlendMode::Normal;
                CapCutExportOptions opts2;
                opts2.output_path = (tmp_root / ("bm_clear_" + variant)).generic_string();
                opts2.verify_roundtrip = true;
                const auto res2 = export_capcut_project(cleared, opts2);
                const auto re2 = import_capcut_project(opts2.output_path);
                const Clip* rc0 = re2.document.project.find_clip("bm-" + variant + "-0");
                v_ok = res2.ok && rc0 && rc0->effective_blend_mode() == BlendMode::Normal;
            }
            if (!v_ok) { all_ok = false; detail += variant + "(err=" + res.error + ") "; }
        }
        check("CAPCUT_PHASE_B.all_7_blend_modes_lv_cc_roundtrip_and_clear", all_ok,
              all_ok ? "7 modes x (lv+cc) + clear to Normal exact" : detail);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_B.all_7_blend_modes_lv_cc_roundtrip_and_clear", false, e.what());
    }

    // 2. ChromaKey (green/blue) + BackgroundFill (blur/solid) + placeholder canvas non-interference.
    try {
        Project p = make_base_project();
        Clip c1;
        c1.id = "pb-chroma-blur";
        c1.track_id = p.video_tracks.at(0).id;
        c1.kind = ClipKind::Video;
        c1.asset_id = "pb-asset";
        c1.start = 0.0; c1.duration = 3.0;
        ChromaKey ck;
        ck.on = true;
        ck.key_color = RGBA{0.0, 0.8, 0.2, 1.0};
        ck.threshold = 36.0;
        ck.feather = 18.0;
        ck.spill = 25.0;
        ck.shadows = 12.0;
        c1.green_screen = ck;
        BackgroundFill bf1;
        bf1.mode = "blur";
        bf1.blur_radius = 18.0;
        c1.background_fill = bf1;

        Clip c2;
        c2.id = "pb-blue-solid";
        c2.track_id = p.video_tracks.at(0).id;
        c2.kind = ClipKind::Video;
        c2.asset_id = "pb-asset";
        c2.start = 3.0; c2.duration = 3.0;
        ChromaKey ck2;
        ck2.on = true;
        ck2.blue = true;
        ck2.key_color = RGBA{0.05, 0.2, 0.9, 1.0};
        ck2.threshold = 45.0;
        ck2.feather = 10.0;
        c2.green_screen = ck2;
        BackgroundFill bf2;
        bf2.mode = "solid";
        bf2.color = RGBA{0.1, 0.2, 0.4, 1.0};
        c2.background_fill = bf2;
        p.clips = {c1, c2};

        CapCutExportOptions opts;
        opts.target_variant = "lv";
        opts.output_path = (tmp_root / "chroma_bg_lv").generic_string();
        opts.verify_roundtrip = true;
        const auto res = export_capcut_project(p, opts);
        const auto re = import_capcut_project(opts.output_path);
        const Clip* r1 = re.document.project.find_clip("pb-chroma-blur");
        const Clip* r2 = re.document.project.find_clip("pb-blue-solid");

        bool chroma_ok = r1 && r1->green_screen.has_value() && r1->green_screen->on &&
            !r1->green_screen->blue && near_b_test(r1->green_screen->threshold, 36.0, 0.5) &&
            near_b_test(r1->green_screen->feather, 18.0, 0.5) &&
            near_b_test(r1->green_screen->spill.value_or(-1.0), 25.0, 0.5) &&
            near_b_test(r1->green_screen->shadows.value_or(-1.0), 12.0, 0.5) &&
            r2 && r2->green_screen.has_value() && r2->green_screen->blue &&
            near_b_test(r2->green_screen->threshold, 45.0, 0.5);
        bool bg_ok = r1 && r1->background_fill.has_value() && r1->background_fill->mode == "blur" &&
            near_b_test(r1->background_fill->blur_radius, 18.0, 0.5) &&
            r2 && r2->background_fill.has_value() && r2->background_fill->mode == "solid" &&
            near_b_test(r2->background_fill->color.b, 0.4, 0.02);

        // Verify empty placeholder canvas_color (color="", blur=0) does NOT falsely create BackgroundFill
        const fs::path ph_dir = tmp_root / "placeholder_canvas_src";
        nlohmann::json ph = {
            {"name", "PlaceholderCanvas"}, {"fps", 30},
            {"platform", {{"app_source", "cc"}, {"app_version", "8.6.0"}}},
            {"materials", {
                {"videos", nlohmann::json::array({{{"id", "v1"}, {"type", "video"}, {"path", media_path}, {"duration", 3000000}, {"width", 1920}, {"height", 1080}}})},
                {"canvases", nlohmann::json::array({{{"id", "cv-empty"}, {"type", "canvas_color"}, {"color", ""}, {"blur", 0.0}}})}
            }},
            {"tracks", nlohmann::json::array({{
                {"id", "tv"}, {"type", "video"},
                {"segments", nlohmann::json::array({{
                    {"id", "s1"}, {"material_id", "v1"},
                    {"target_timerange", {{"start", 0}, {"duration", 2000000}}},
                    {"extra_material_refs", nlohmann::json::array({"cv-empty"})}
                }})}
            }})}
        };
        write_json_b(ph_dir / "draft_content.json", ph);
        const auto ph_imp = import_capcut_project(ph_dir.generic_string());
        const Clip* ph_c = ph_imp.document.project.find_clip("s1");
        const bool placeholder_clean = ph_c && !ph_c->background_fill.has_value();

        check("CAPCUT_PHASE_B.chroma_key_and_background_fill_roundtrip",
              res.ok && chroma_ok && bg_ok && placeholder_clean,
              "ok=" + std::to_string(res.ok) + " chroma=" + std::to_string(chroma_ok) +
                  " bg=" + std::to_string(bg_ok) + " placeholderClean=" + std::to_string(placeholder_clean) +
                  " err=" + res.error);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_B.chroma_key_and_background_fill_roundtrip", false, e.what());
    }

    // 3. Reverse + preserve_pitch (is_tone_modify) + 7-slider ColorGrade basic adjust (non-conflicting with filter).
    try {
        Project p = make_base_project();
        Clip c;
        c.id = "pb-rev-grade";
        c.track_id = p.video_tracks.at(0).id;
        c.kind = ClipKind::Video;
        c.asset_id = "pb-asset";
        c.start = 0.0; c.duration = 4.0;
        c.speed = 1.5;
        c.reversed = true;
        c.preserve_pitch = false;
        ColorGrade g;
        g.exposure = 0.6;
        g.contrast = 20.0;
        g.saturation = -35.0;
        g.temperature = 15.0;
        g.tint = -10.0;
        g.highlights_level = 25.0;
        g.shadows_level = -20.0;
        c.grade = g;
        ClipFxItem flt;
        flt.id = "flt-vint"; flt.kind = "sepia_vintage"; flt.enabled = true; flt.intensity = 0.6;
        c.fx_stack = std::vector<ClipFxItem>{flt};
        p.clips.push_back(c);

        CapCutExportOptions opts;
        opts.target_variant = "cc";
        opts.output_path = (tmp_root / "rev_grade_cc").generic_string();
        opts.verify_roundtrip = true;
        const auto res = export_capcut_project(p, opts);
        const auto re = import_capcut_project(opts.output_path);
        const Clip* rc = re.document.project.find_clip("pb-rev-grade");

        bool rev_ok = rc && rc->reversed.value_or(false) == true && rc->preserve_pitch == false;
        bool grade_ok = rc && rc->grade.has_value() &&
            near_b_test(rc->grade->exposure, 0.6, 0.05) &&
            near_b_test(rc->grade->contrast, 20.0, 0.5) &&
            near_b_test(rc->grade->saturation, -35.0, 0.5) &&
            near_b_test(rc->grade->temperature, 15.0, 0.5) &&
            near_b_test(rc->grade->tint, -10.0, 0.5) &&
            near_b_test(rc->grade->highlights_level, 25.0, 0.5) &&
            near_b_test(rc->grade->shadows_level, -20.0, 0.5);
        bool filter_coexist = rc && rc->fx_stack.has_value() && rc->fx_stack->size() == 1 &&
            rc->fx_stack->at(0).kind == "sepia_vintage";

        check("CAPCUT_PHASE_B.reverse_pitch_and_basic_color_adjust_roundtrip",
              res.ok && res.report.value("roundtrip", nlohmann::json::object()).value("ok", false) &&
                  rev_ok && grade_ok && filter_coexist,
              "ok=" + std::to_string(res.ok) + " rev=" + std::to_string(rev_ok) +
                  " grade=" + std::to_string(grade_ok) + " fltCoexist=" + std::to_string(filter_coexist) +
                  " err=" + res.error);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_B.reverse_pitch_and_basic_color_adjust_roundtrip", false, e.what());
    }

    // 4. Real-engine encrypted roundtrip (ONLY registered when DIRECTCUT_JY_ENGINE_DIR is set).
    if (const char* eng_env = std::getenv("DIRECTCUT_JY_ENGINE_DIR"); eng_env && *eng_env) {
        try {
            const std::string eng_str(eng_env);
            const bool is_cc = eng_str.find("CapCut") != std::string::npos || eng_str.find("capcut") != std::string::npos;
            const std::string variant = is_cc ? "cc" : "lv";

            Project p = make_base_project();
            Clip c;
            c.id = "enc-pb-clip";
            c.track_id = p.video_tracks.at(0).id;
            c.kind = ClipKind::Video;
            c.asset_id = "pb-asset";
            c.start = 0.0; c.duration = 4.0;
            c.blend_mode = BlendMode::Screen;
            c.reversed = true;
            c.preserve_pitch = false;
            ChromaKey ck;
            ck.on = true; ck.key_color = RGBA{0.0, 0.85, 0.2, 1.0};
            ck.threshold = 38.0; ck.feather = 15.0; ck.spill = 20.0; ck.shadows = 10.0;
            c.green_screen = ck;
            BackgroundFill bf;
            bf.mode = "blur"; bf.blur_radius = 24.0;
            c.background_fill = bf;
            ColorGrade g;
            g.exposure = 0.4; g.contrast = 15.0; g.saturation = 20.0; g.temperature = -12.0;
            c.grade = g;
            p.clips.push_back(c);

            CapCutExportOptions ex_opts;
            ex_opts.target_variant = variant;
            ex_opts.output_path = (tmp_root / ("enc_phase_b_" + variant)).generic_string();
            ex_opts.output_encryption = "encrypted";
            ex_opts.verify_roundtrip = true;
            ex_opts.timeout_ms = 120000;
            const auto ex = export_capcut_project(p, ex_opts);

            CapCutImportOptions imp_opts;
            imp_opts.encrypted_mode = "require";
            imp_opts.timeout_ms = 120000;
            const auto re = import_capcut_project(ex_opts.output_path, imp_opts);
            const auto enc = re.report.value("encryption", nlohmann::json::object());
            const bool enc_ok = enc.value("wasEncrypted", false) && enc.value("documentWasEncrypted", false);
            const Clip* rc = re.document.project.find_clip("enc-pb-clip");
            const bool sem_ok = rc && rc->effective_blend_mode() == BlendMode::Screen &&
                rc->reversed.value_or(false) && !rc->preserve_pitch &&
                rc->green_screen.has_value() && near_b_test(rc->green_screen->threshold, 38.0, 0.5) &&
                rc->background_fill.has_value() && rc->background_fill->mode == "blur" &&
                rc->grade.has_value() && near_b_test(rc->grade->exposure, 0.4, 0.05);

            check("CAPCUT_PHASE_B.real_engine_encrypted_roundtrip_blend_chroma_bg_reverse_grade",
                  ex.ok && ex.report.value("roundtrip", nlohmann::json::object()).value("ok", false) && enc_ok && sem_ok,
                  "variant=" + variant + " ex=" + std::to_string(ex.ok) + " enc=" + std::to_string(enc_ok) +
                      " sem=" + std::to_string(sem_ok) + " err=" + ex.error);
        } catch (const std::exception& e) {
            check("CAPCUT_PHASE_B.real_engine_encrypted_roundtrip_blend_chroma_bg_reverse_grade", false, e.what());
        }
    }

    fs::remove_all(tmp_root, ec);
}

} // namespace directcut_capcut_phase_b
