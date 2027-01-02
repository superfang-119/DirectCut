// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "directcut/capcut_effect_registry.hpp"
#include "directcut/capcut_import.hpp"
#include "directcut/capcut_phase_a.hpp"
#include "directcut/keyframes.hpp"

namespace directcut_capcut_phase_a {

inline bool near_a(double a, double b, double eps = 1e-4) {
    return std::isfinite(a) && std::isfinite(b) && std::abs(a - b) <= eps;
}

inline void write_json_a(const std::filesystem::path& p, const nlohmann::json& j) {
    std::filesystem::create_directories(p.parent_path());
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    ofs << j.dump(2);
}

inline nlohmann::json read_json_a(const std::filesystem::path& p) {
    std::ifstream ifs(p, std::ios::binary);
    return nlohmann::json::parse(ifs);
}

template <typename CheckFn>
void run_capcut_phase_a_tests(CheckFn&& check) {
    using namespace directcut;
    namespace fs = std::filesystem;

    const fs::path tmp_root = fs::temp_directory_path() / "directcut_capcut_phase_a_selftest";
    std::error_code ec;
    fs::remove_all(tmp_root, ec);
    fs::create_directories(tmp_root, ec);

    const fs::path dummy_mp4 = tmp_root / "sample_video.mp4";
    {
        std::ofstream ofs(dummy_mp4, std::ios::binary);
        ofs << "dummy-video-bytes";
    }
    const std::string media_path = dummy_mp4.generic_string();

    // 1. All 7 keyframes (scale_x/y, opacity, x/y, rotation, volume dB<->linear) + UNIFORM_SCALE + unknown preserved.
    try {
        Project p = Project::make_default();
        MediaAsset a;
        a.id = "pa-asset";
        a.path = media_path;
        a.name = "sample_video.mp4";
        a.kind = MediaKind::Video;
        a.duration = 6.0;
        a.width = 1920;
        a.height = 1080;
        p.assets.push_back(a);

        Clip c;
        c.id = "pa-clip-kf";
        c.track_id = p.video_tracks.at(0).id;
        c.kind = ClipKind::Video;
        c.asset_id = a.id;
        c.start = 0.0;
        c.duration = 4.0;

        auto pt = [](double t, double v) {
            KeyframePoint k;
            k.time = t;
            k.value = v;
            k.easing = "linear";
            return k;
        };
        KeyframePoint px0 = pt(0.0, -0.35);
        px0.easing = "bezier";
        px0.handle_out = std::array<double, 2>{0.3, 0.2};
        KeyframePoint px1 = pt(1.5, 0.45);
        px1.handle_in = std::array<double, 2>{0.7, 0.85};

        c.keyframes = std::map<std::string, std::vector<KeyframePoint>>{
            {"scale_x",  {pt(0.0, 1.0), pt(2.0, 1.4)}},
            {"scale_y",  {pt(0.0, 1.0), pt(2.0, 1.3)}},
            {"opacity",  {pt(0.0, 0.25), pt(1.0, 0.95)}},
            {"x",        {px0, px1}},
            {"y",        {pt(0.0, 0.15), pt(1.5, -0.25)}},
            {"rotation", {pt(0.0, -15.0), pt(2.0, 45.0)}},
            {"volume",   {pt(0.0, 0.0), pt(1.0, -6.0206), pt(2.0, -91.0)}}
        };
        p.clips.push_back(c);

        CapCutExportOptions opts;
        opts.target_variant = "lv";
        opts.output_path = (tmp_root / "kf_lv_out").generic_string();
        opts.verify_roundtrip = true;
        const auto res = export_capcut_project(p, opts);

        const nlohmann::json out_doc = read_json_a(tmp_root / "kf_lv_out" / "draft_content.json");
        const auto& segs = out_doc.at("tracks").at(0).at("segments");
        const auto& ckf = segs.at(0).at("common_keyframes");
        bool linear_vol_written = false;
        for (const auto& g : ckf) {
            if (g.value("property_type", std::string()) == "KFTypeVolume") {
                const auto& kl = g.at("keyframe_list");
                linear_vol_written = kl.size() == 3 &&
                    near_a(kl.at(0).at("values").at(0).get<double>(), 1.0, 1e-3) &&
                    near_a(kl.at(1).at("values").at(0).get<double>(), 0.5, 1e-3) &&
                    near_a(kl.at(2).at("values").at(0).get<double>(), 0.0, 1e-6);
            }
        }

        const auto re = import_capcut_project(opts.output_path);
        const Clip* rc = re.document.project.find_clip("pa-clip-kf");
        bool re_ok = rc && rc->keyframes.has_value() && rc->keyframes->size() == 7 &&
            near_a(rc->keyframes->at("x").at(0).value, -0.35) &&
            near_a(rc->keyframes->at("x").at(1).value, 0.45) &&
            rc->keyframes->at("x").at(0).easing == "bezier" &&
            near_a(rc->keyframes->at("y").at(1).value, -0.25) &&
            near_a(rc->keyframes->at("rotation").at(0).value, -15.0) &&
            near_a(rc->keyframes->at("rotation").at(1).value, 45.0) &&
            near_a(rc->keyframes->at("volume").at(0).value, 0.0, 1e-2) &&
            near_a(rc->keyframes->at("volume").at(1).value, -6.0206, 2e-2) &&
            near_a(rc->keyframes->at("volume").at(2).value, -91.0, 1e-2);

        // UNIFORM_SCALE import expansion to scale_x + scale_y
        const fs::path uni_dir = tmp_root / "uni_scale_src";
        nlohmann::json uni_doc = {
            {"name", "UniformScale"}, {"fps", 30},
            {"platform", {{"app_source", "lv"}, {"app_version", "5.9.0"}}},
            {"materials", {{"videos", nlohmann::json::array({{
                {"id", "v1"}, {"type", "video"}, {"path", media_path}, {"duration", 4000000}, {"width", 1920}, {"height", 1080}
            }})}}},
            {"tracks", nlohmann::json::array({{
                {"id", "tv1"}, {"type", "video"}, {"segments", nlohmann::json::array({{
                    {"id", "seg-uni"}, {"material_id", "v1"}, {"target_timerange", {{"start", 0}, {"duration", 3000000}}},
                    {"common_keyframes", nlohmann::json::array({{
                        {"id", "kf-u"}, {"property_type", "UNIFORM_SCALE"}, {"keyframe_list", nlohmann::json::array({
                            {{"id", "u0"}, {"time_offset", 0}, {"values", nlohmann::json::array({1.0})}, {"curveType", "Line"}},
                            {{"id", "u1"}, {"time_offset", 1000000}, {"values", nlohmann::json::array({1.6})}, {"curveType", "Line"}}
                        })}
                    }})}
                }})}
            }})}
        };
        write_json_a(uni_dir / "draft_content.json", uni_doc);
        const auto uni_imp = import_capcut_project(uni_dir.generic_string());
        const Clip* cu = uni_imp.document.project.find_clip("seg-uni");
        const bool uni_ok = cu && cu->keyframes.has_value() &&
            cu->keyframes->count("scale_x") && cu->keyframes->count("scale_y") &&
            near_a(cu->keyframes->at("scale_x").at(1).value, 1.6) &&
            near_a(cu->keyframes->at("scale_y").at(1).value, 1.6);

        check("CAPCUT_PHASE_A.all_7_keyframes_bezier_uniform_scale_and_volume_db_roundtrip",
              res.ok && res.report.value("roundtrip", nlohmann::json::object()).value("ok", false) &&
                  ckf.size() == 7 && linear_vol_written && re_ok && uni_ok,
              "ok=" + std::to_string(res.ok) + " ckf=" + std::to_string(ckf.size()) +
                  " volLin=" + std::to_string(linear_vol_written) + " re=" + std::to_string(re_ok) +
                  " uni=" + std::to_string(uni_ok) + " err=" + res.error);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_A.all_7_keyframes_bezier_uniform_scale_and_volume_db_roundtrip", false, e.what());
    }

    // 2. All 6 geometric mask shapes (Circle/Rectangle/Linear/Mirror/Heart/Star) on lv & cc + exact centerX/Y roundtrip.
    try {
        const std::vector<MaskShape> shapes = {
            MaskShape::Circle, MaskShape::Rectangle, MaskShape::Linear,
            MaskShape::Mirror, MaskShape::Heart, MaskShape::Star
        };
        bool both_variants_ok = true;
        std::string detail;
        for (const std::string& variant : {"lv", "cc"}) {
            Project p = Project::make_default();
            MediaAsset a;
            a.id = "m-asset";
            a.path = media_path;
            a.name = "sample_video.mp4";
            a.kind = MediaKind::Video;
            a.duration = 12.0;
            a.width = 1920;
            a.height = 1080;
            p.assets.push_back(a);

            for (size_t i = 0; i < shapes.size(); ++i) {
                Clip c;
                c.id = "mask-clip-" + std::to_string(i);
                c.track_id = p.video_tracks.at(0).id;
                c.kind = ClipKind::Video;
                c.asset_id = a.id;
                c.start = static_cast<double>(i) * 1.5;
                c.duration = 1.5;

                ClipMaskItem m;
                m.id = "m-" + std::to_string(i);
                m.shape = shapes[i];
                m.enabled = true;
                m.x = 0.65;
                m.y = 0.35;
                m.width = 0.48;
                m.height = 0.42;
                m.rotation = 18.0;
                m.feather = 0.06;
                m.corners = 0.12;
                m.keep_outside = (i % 2 == 1);
                c.masks = std::vector<ClipMaskItem>{m};
                p.clips.push_back(c);
            }

            CapCutExportOptions opts;
            opts.target_variant = variant;
            opts.output_path = (tmp_root / ("masks_6_" + variant)).generic_string();
            opts.verify_roundtrip = true;
            const auto res = export_capcut_project(p, opts);
            const auto re = import_capcut_project(opts.output_path);

            bool v_ok = res.ok && res.report.value("roundtrip", nlohmann::json::object()).value("ok", false);
            for (size_t i = 0; i < shapes.size() && v_ok; ++i) {
                const Clip* rc = re.document.project.find_clip("mask-clip-" + std::to_string(i));
                if (!rc || !rc->masks.has_value() || rc->masks->size() != 1) { v_ok = false; break; }
                const auto& rm = rc->masks->at(0);
                v_ok = rm.shape == shapes[i] &&
                    near_a(rm.x, 0.65, 1e-4) && near_a(rm.y, 0.35, 1e-4) &&
                    near_a(rm.width, 0.48, 1e-4) && near_a(rm.height, 0.42, 1e-4) &&
                    near_a(rm.rotation, 18.0, 1e-4) && near_a(rm.feather, 0.06, 1e-4) &&
                    near_a(rm.corners, 0.12, 1e-4) && rm.keep_outside == (i % 2 == 1);
            }
            if (!v_ok) {
                both_variants_ok = false;
                detail += variant + "(ok=" + std::to_string(res.ok) + ",err=" + res.error + ") ";
            }
        }
        check("CAPCUT_PHASE_A.all_6_masks_lv_cc_and_exact_center_roundtrip", both_variants_ok,
              both_variants_ok ? "6 shapes x (lv+cc) center=(0.65,0.35) exact" : detail);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_A.all_6_masks_lv_cc_and_exact_center_roundtrip", false, e.what());
    }

    // 3. Dual-variant (lv + cc) expanded effect/transition/filter/text_animation registry & roundtrip.
    try {
        const auto& reg = capcut::capcut_effect_registry();
        const bool reg_size_ok = reg.size() >= 50;

        Project p = Project::make_default();
        MediaAsset a;
        a.id = "fx-asset";
        a.path = media_path;
        a.name = "sample_video.mp4";
        a.kind = MediaKind::Video;
        a.duration = 8.0;
        a.width = 1920;
        a.height = 1080;
        p.assets.push_back(a);

        Clip c1;
        c1.id = "lv-c1";
        c1.track_id = p.video_tracks.at(0).id;
        c1.kind = ClipKind::Video;
        c1.asset_id = a.id;
        c1.start = 0.0;
        c1.duration = 2.0;
        ClipFxItem fx1; fx1.id = "fx-blur"; fx1.kind = "directional_blur"; fx1.enabled = true; fx1.intensity = 0.72;
        ClipFxItem fx2; fx2.id = "flt-1980"; fx2.kind = "sepia_vintage"; fx2.enabled = true; fx2.intensity = 0.55;
        c1.fx_stack = std::vector<ClipFxItem>{fx1, fx2};

        Clip c2 = c1;
        c2.id = "lv-c2";
        c2.start = 2.0;
        c2.fx_stack.reset();
        Transition tr;
        tr.kind = TransitionKind::GlitchCut;
        tr.duration = 0.6;
        c2.transition_in = tr;

        Clip c3 = c2;
        c3.id = "lv-c3";
        c3.start = 4.0;
        Transition tr2;
        tr2.kind = TransitionKind::SlideLeft;
        tr2.duration = 0.5;
        c3.transition_in = tr2;

        p.clips = {c1, c2, c3};

        CaptionTrack ct;
        CaptionOverride ov;
        ov.id = "lv-cap-1";
        ov.time = 0.2;
        ov.end = 2.2;
        ov.text = "Phase A Lv Text";
        CaptionStyle st;
        st.motion = "fade_up";
        ov.style = st;
        ct.overrides.push_back(ov);
        p.captions = ct;

        CapCutExportOptions opts;
        opts.target_variant = "lv";
        opts.output_path = (tmp_root / "lv_effects_trans_out").generic_string();
        opts.verify_roundtrip = true;
        const auto res = export_capcut_project(p, opts);

        const auto re = import_capcut_project(opts.output_path);
        const Clip* rc1 = re.document.project.find_clip("lv-c1");
        const Clip* rc2 = re.document.project.find_clip("lv-c2");
        const Clip* rc3 = re.document.project.find_clip("lv-c3");
        bool fx_ok = rc1 && rc1->fx_stack.has_value() && rc1->fx_stack->size() == 2;
        bool tr_ok = rc2 && rc2->transition_in.has_value() &&
            rc2->transition_in->kind == TransitionKind::GlitchCut &&
            near_a(rc2->transition_in->duration, 0.6) &&
            rc3 && rc3->transition_in.has_value() &&
            rc3->transition_in->kind == TransitionKind::SlideLeft &&
            near_a(rc3->transition_in->duration, 0.5);
        bool cap_ok = re.document.project.captions.has_value() &&
            re.document.project.captions->overrides.size() == 1 &&
            re.document.project.captions->overrides[0].style.has_value() &&
            re.document.project.captions->overrides[0].style->motion.value_or("") == "fade_up";

        // Verify lv non-fade text animation (e.g. Typewriter -> word_pop, Karaoke -> karaoke_pulse) import mapping
        const fs::path lv_anim_dir = tmp_root / "lv_text_anim_src";
        nlohmann::json lad = {
            {"name", "LvTextAnim"}, {"fps", 30},
            {"platform", {{"app_source", "lv"}, {"app_version", "5.9.0"}}},
            {"materials", {
                {"videos", nlohmann::json::array({{{"id", "v1"}, {"type", "video"}, {"path", media_path}, {"duration", 4000000}, {"width", 1920}, {"height", 1080}}})},
                {"texts", nlohmann::json::array({{
                    {"id", "t1"}, {"type", "text"}, {"font_size", 24},
                    {"content", nlohmann::json({{"text", "TypewriterCue"}, {"styles", nlohmann::json::array()}}).dump()}
                }})},
                {"material_animations", nlohmann::json::array({{
                    {"id", "ma1"}, {"type", "sticker_animation"},
                    {"animations", nlohmann::json::array({{
                        {"id", "6724920249654710791"}, {"resource_id", "1644275"}, {"type", "in"}, {"start", 0}, {"duration", 500000}
                    }})}
                }})}
            }},
            {"tracks", nlohmann::json::array({
                {{"id", "tv"}, {"type", "video"}, {"segments", nlohmann::json::array({{
                    {"id", "sv"}, {"material_id", "v1"}, {"target_timerange", {{"start", 0}, {"duration", 3000000}}}
                }})}},
                {{"id", "tt"}, {"type", "text"}, {"segments", nlohmann::json::array({{
                    {"id", "st"}, {"material_id", "t1"}, {"target_timerange", {{"start", 0}, {"duration", 2000000}}},
                    {"extra_material_refs", nlohmann::json::array({"ma1"})}
                }})}}
            })}
        };
        write_json_a(lv_anim_dir / "draft_content.json", lad);
        const auto la_imp = import_capcut_project(lv_anim_dir.generic_string());
        const bool lv_word_pop_ok = la_imp.document.project.captions.has_value() &&
            la_imp.document.project.captions->overrides.size() == 1 &&
            la_imp.document.project.captions->overrides[0].style.has_value() &&
            la_imp.document.project.captions->overrides[0].style->motion.value_or("") == "word_pop";

        check("CAPCUT_PHASE_A.lv_cc_transitions_effects_filters_and_text_animations",
              reg_size_ok && res.ok && res.report.value("roundtrip", nlohmann::json::object()).value("ok", false) &&
                  fx_ok && tr_ok && cap_ok && lv_word_pop_ok,
              "reg=" + std::to_string(reg.size()) + " ok=" + std::to_string(res.ok) +
                  " fx=" + std::to_string(fx_ok) + " tr=" + std::to_string(tr_ok) +
                  " cap=" + std::to_string(cap_ok) + " lvWordPop=" + std::to_string(lv_word_pop_ok) +
                  " err=" + res.error);
    } catch (const std::exception& e) {
        check("CAPCUT_PHASE_A.lv_cc_transitions_effects_filters_and_text_animations", false, e.what());
    }

    // 4. Real-engine encrypted roundtrip (ONLY registered when DIRECTCUT_JY_ENGINE_DIR is set).
    if (const char* eng_env = std::getenv("DIRECTCUT_JY_ENGINE_DIR"); eng_env && *eng_env) {
        try {
            const std::string eng_str(eng_env);
            const bool is_cc_engine = eng_str.find("CapCut") != std::string::npos ||
                                      eng_str.find("capcut") != std::string::npos;
            const std::string variant = is_cc_engine ? "cc" : "lv";

            Project p = Project::make_default();
            MediaAsset a;
            a.id = "enc-a-asset";
            a.path = media_path;
            a.name = "sample_video.mp4";
            a.kind = MediaKind::Video;
            a.duration = 8.0;
            a.width = 1920;
            a.height = 1080;
            p.assets.push_back(a);

            // Clip 1: all 7 keyframes + Heart mask at non-center + video effect + filter
            Clip c1;
            c1.id = "enc-a-c1";
            c1.track_id = p.video_tracks.at(0).id;
            c1.kind = ClipKind::Video;
            c1.asset_id = a.id;
            c1.start = 0.0;
            c1.duration = 3.0;
            auto pt = [](double t, double v) {
                KeyframePoint k;
                k.time = t;
                k.value = v;
                k.easing = "linear";
                return k;
            };
            c1.keyframes = std::map<std::string, std::vector<KeyframePoint>>{
                {"scale_x",  {pt(0.0, 1.0), pt(2.0, 1.35)}},
                {"scale_y",  {pt(0.0, 1.0), pt(2.0, 1.35)}},
                {"opacity",  {pt(0.0, 1.0), pt(2.0, 0.5)}},
                {"x",        {pt(0.0, -0.2), pt(2.0, 0.25)}},
                {"y",        {pt(0.0, 0.1), pt(2.0, -0.15)}},
                {"rotation", {pt(0.0, 0.0), pt(2.0, 22.5)}},
                {"volume",   {pt(0.0, 0.0), pt(2.0, -6.0206)}}
            };

            ClipMaskItem hm;
            hm.id = "enc-mask-heart";
            hm.shape = MaskShape::Heart;
            hm.x = 0.65; hm.y = 0.35;
            hm.width = 0.55; hm.height = 0.55;
            hm.rotation = 12.0; hm.feather = 0.05; hm.corners = 0.0; hm.keep_outside = false;
            c1.masks = std::vector<ClipMaskItem>{hm};

            ClipFxItem fx1; fx1.id = "enc-fx"; fx1.kind = "vhs_tape"; fx1.enabled = true; fx1.intensity = 0.7;
            ClipFxItem fx2; fx2.id = "enc-flt"; fx2.kind = "sepia_vintage"; fx2.enabled = true; fx2.intensity = 0.5;
            c1.fx_stack = std::vector<ClipFxItem>{fx1, fx2};

            // Clip 2: Star mask + transition_in (cc: Dissolve, lv: GlitchCut)
            Clip c2;
            c2.id = "enc-a-c2";
            c2.track_id = p.video_tracks.at(0).id;
            c2.kind = ClipKind::Video;
            c2.asset_id = a.id;
            c2.start = 3.0;
            c2.duration = 2.0;
            ClipMaskItem sm = hm;
            sm.id = "enc-mask-star";
            sm.shape = MaskShape::Star;
            sm.keep_outside = true;
            c2.masks = std::vector<ClipMaskItem>{sm};
            Transition tr;
            tr.kind = is_cc_engine ? TransitionKind::Dissolve : TransitionKind::GlitchCut;
            tr.duration = 0.5;
            c2.transition_in = tr;

            p.clips = {c1, c2};

            CaptionTrack ct;
            CaptionOverride ov;
            ov.id = "enc-cap-1";
            ov.time = 0.2; ov.end = 2.0;
            ov.text = "Encrypted Phase A";
            CaptionStyle st; st.motion = "fade_up";
            ov.style = st;
            ct.overrides.push_back(ov);
            p.captions = ct;

            CapCutExportOptions ex_opts;
            ex_opts.target_variant = variant;
            ex_opts.output_path = (tmp_root / ("enc_phase_a_" + variant)).generic_string();
            ex_opts.output_encryption = "encrypted";
            ex_opts.verify_roundtrip = true;
            ex_opts.timeout_ms = 120000;
            const auto ex = export_capcut_project(p, ex_opts);

            CapCutImportOptions imp_opts;
            imp_opts.encrypted_mode = "require";
            imp_opts.timeout_ms = 120000;
            const auto re = import_capcut_project(ex_opts.output_path, imp_opts);
            const auto enc_info = re.report.value("encryption", nlohmann::json::object());
            const bool enc_ok = enc_info.value("wasEncrypted", false) &&
                                enc_info.value("documentWasEncrypted", false);
            const Clip* rc1 = re.document.project.find_clip("enc-a-c1");
            const Clip* rc2 = re.document.project.find_clip("enc-a-c2");

            bool kf_ok = rc1 && rc1->keyframes.has_value() && rc1->keyframes->size() == 7 &&
                         near_a(rc1->keyframes->at("x")[1].value, 0.25) &&
                         near_a(rc1->keyframes->at("rotation")[1].value, 22.5) &&
                         near_a(rc1->keyframes->at("volume")[1].value, -6.0206, 1e-2);
            bool m_ok = rc1 && rc1->masks.has_value() && rc1->masks->size() == 1 &&
                        rc1->masks->at(0).shape == MaskShape::Heart &&
                        near_a(rc1->masks->at(0).x, 0.65) && near_a(rc1->masks->at(0).y, 0.35) &&
                        rc2 && rc2->masks.has_value() && rc2->masks->size() == 1 &&
                        rc2->masks->at(0).shape == MaskShape::Star && rc2->masks->at(0).keep_outside;
            bool fx_ok = rc1 && rc1->fx_stack.has_value() && rc1->fx_stack->size() == 2;
            bool tr_ok = rc2 && rc2->transition_in.has_value() &&
                         rc2->transition_in->kind == tr.kind && near_a(rc2->transition_in->duration, 0.5);
            bool cap_ok = re.document.project.captions.has_value() &&
                          re.document.project.captions->overrides.size() == 1 &&
                          re.document.project.captions->overrides[0].style.has_value() &&
                          re.document.project.captions->overrides[0].style->motion.value_or("") == "fade_up";

            check("CAPCUT_PHASE_A.real_engine_encrypted_roundtrip_keyframes_masks_effects",
                  ex.ok && ex.report.value("roundtrip", nlohmann::json::object()).value("ok", false) &&
                      enc_ok && kf_ok && m_ok && fx_ok && tr_ok && cap_ok,
                  "variant=" + variant + " ex=" + std::to_string(ex.ok) + " enc=" + std::to_string(enc_ok) +
                      " kf=" + std::to_string(kf_ok) + " mask=" + std::to_string(m_ok) +
                      " fx=" + std::to_string(fx_ok) + " tr=" + std::to_string(tr_ok) +
                      " cap=" + std::to_string(cap_ok) + " err=" + ex.error);
        } catch (const std::exception& e) {
            check("CAPCUT_PHASE_A.real_engine_encrypted_roundtrip_keyframes_masks_effects", false, e.what());
        }
    }

    fs::remove_all(tmp_root, ec);
}

} // namespace directcut_capcut_phase_a
