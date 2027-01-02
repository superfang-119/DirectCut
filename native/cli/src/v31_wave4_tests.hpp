// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/export_qa_v31.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/neural_tts.hpp"
#include "directcut/room_io.hpp"
#include "directcut/safe_zone_overlay.hpp"
#include "directcut/text_renderer.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "../../ai/src/kokoro_en_lexicon.hpp"

#include <cmath>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace directcut_v31_wave4_tests {

namespace fs = std::filesystem;

template <typename CheckFn>
inline void run_v31_wave4_suite(directcut::WgpuCompositor& gpu, CheckFn&& check) {
    using namespace directcut;

    const fs::path tmp = fs::temp_directory_path() / "directcut_v31_wave4_selftest";
    std::error_code ec;
    fs::remove_all(tmp, ec);
    fs::create_directories(tmp, ec);

    DecoderPool pool(4);
    McpEngine eng(pool, gpu);

    auto call = [&](const std::string& name, const nlohmann::json& args) {
        return eng.call_tool(name, args, "v31_wave4_test");
    };
    auto parse_j = [](const nlohmann::json& r) -> nlohmann::json {
        if (r.contains("content") && r["content"].is_array()) {
            for (const auto& item : r["content"]) {
                if (item.value("type", "") == "text") {
                    const std::string t = item.value("text", "{}");
                    try { return nlohmann::json::parse(t); } catch (...) { return nlohmann::json{{"_raw", t}}; }
                }
            }
        }
        return nlohmann::json::object();
    };

    // 1. DC-F39: QA profiles (3d_explainer skips live-action skin/drift penalties), safe_zone_overlay & .srt script diff
    {
        const fs::path sample_mp4 = tmp / "dc_f39_3d_sample.mp4";
        const fs::path sample_srt = tmp / "dc_f39_sample.srt";
        const fs::path qa_sheet = tmp / "dc_f39_qa_shorts_overlay.png";

        (void)call("new_project", {{"width", 540}, {"height", 960}, {"fps", 30}, {"title", "DC-F39 3D"}});
        // Intentional hard-cut color contrast (deep navy -> pure white studio wall) that triggers drift in live_action
        (void)call("add_solid", {{"color", "#14284B"}, {"start", 0.0}, {"duration", 2.0}, {"track", "V1"}});
        (void)call("add_solid", {{"color", "#F2F4F8"}, {"start", 2.0}, {"duration", 2.0}, {"track", "V1"}});
        (void)call("add_solid", {{"color", "#C86A42"}, {"start", 4.0}, {"duration", 2.0}, {"track", "V1"}});
        (void)call("set_captions", {
            {"preset", "us_shorts_static"},
            {"edit", nlohmann::json::array({
                {{"at", 0.2}, {"end", 2.8}, {"text", "If you plug in a space heater"}},
                {{"at", 3.0}, {"end", 5.6}, {"text", "this copper strip bends fast"}}
            })}
        });
        const auto exp_r = call("export", {{"output_path", path_to_generic_utf8(sample_mp4)}, {"format", "mp4"}});
        const bool exp_ok = !exp_r.value("isError", true) && fs::exists(sample_mp4, ec);

        // Write an SRT intentionally missing "copper" to verify word-level script audit catches it
        {
            std::ofstream ofs(sample_srt, std::ios::binary | std::ios::trunc);
            ofs << "1\n00:00:00,200 --> 00:00:02,800\nIf you plug in a space heater\n\n"
                << "2\n00:00:03,000 --> 00:00:05,600\nthis strip bends fast\n";
        }

        const auto qa_live = parse_j(call("verify_export_qa", {
            {"path", path_to_generic_utf8(sample_mp4)},
            {"profile", "live_action"},
            {"cut_times", nlohmann::json::array({2.0, 4.0})}
        }));
        const auto qa_3d = parse_j(call("verify_export_qa", {
            {"path", path_to_generic_utf8(sample_mp4)},
            {"profile", "3d_explainer"},
            {"cut_times", nlohmann::json::array({2.0, 4.0})},
            {"include_caption_midpoint_sheet", true},
            {"caption_midpoint_sheet_path", path_to_generic_utf8(qa_sheet)},
            {"safe_zone_overlay", "youtube_shorts"},
            {"srt_path", path_to_generic_utf8(sample_srt)},
            {"reference_script", "If you plug in a space heater, this copper strip bends fast."}
        }));

        bool live_had_drift = false;
        if (qa_live.contains("issues") && qa_live["issues"].is_array()) {
            for (const auto& iss : qa_live["issues"]) {
                if (iss.value("code", "") == "CUT_COLOR_DRIFT") live_had_drift = true;
            }
        }
        bool d3_skipped_drift = true;
        bool d3_caught_srt = false;
        if (qa_3d.contains("issues") && qa_3d["issues"].is_array()) {
            for (const auto& iss : qa_3d["issues"]) {
                const std::string c = iss.value("code", "");
                if (c == "CUT_COLOR_DRIFT" || c == "OIL_GLARE_HIGH" || c == "SKIN_CLIP_HIGH") d3_skipped_drift = false;
                if (c == "SRT_SCRIPT_MISMATCH") d3_caught_srt = true;
            }
        }
        const auto srt_aud = qa_3d.value("srt_script_audit", nlohmann::json::object());
        bool missing_copper = false;
        if (srt_aud.contains("missing_words") && srt_aud["missing_words"].is_array()) {
            for (const auto& w : srt_aud["missing_words"]) {
                if (w.is_string() && w.get<std::string>() == "copper") missing_copper = true;
            }
        }
        const bool ok39 = exp_ok && live_had_drift && d3_skipped_drift && d3_caught_srt && missing_copper &&
            qa_3d.value("profile", "") == "3d_explainer" &&
            qa_3d.value("safe_zone_overlay", "") == "youtube_shorts" &&
            fs::exists(qa_sheet, ec) && fs::file_size(qa_sheet, ec) > 8000;
        check("V31_WAVE4.dc_f39_qa_3d_profile_overlay_and_srt_audit", ok39,
              "live_drift=" + std::to_string(live_had_drift) + " 3d_clean=" + std::to_string(d3_skipped_drift) +
              " srt_caught=" + std::to_string(d3_caught_srt) + " missing_copper=" + std::to_string(missing_copper));
    }

    // 2. DC-F40: set_transform(fill_clip=true), zero black border on zoom="out" off-center tail, & get_frame/view_contact_sheet safe_zone_overlay
    {
        (void)call("new_project", {{"width", 540}, {"height", 960}, {"fps", 30}, {"title", "DC-F40 Transform"}});
        const auto s_j = parse_j(call("add_solid", {{"color", "#2E78D2"}, {"start", 0.0}, {"duration", 6.0}, {"track", "V1"}, {"envelope", true}}));
        const std::string cid = s_j.value("clip_id", "");

        // fill_clip=true should span full 6.0s clip rather than 25% (1.5s)
        const auto tf_r = call("set_transform", {
            {"clip_id", cid},
            {"zoom", "out"},
            {"scale", 1.35},
            {"focus_x", 0.92},
            {"focus_y", 0.10},
            {"fill_clip", true}
        });
        const auto proj_now = eng.snapshot_project();
        const Clip* cl = proj_now.find_clip(cid);
        const bool span_full = !tf_r.value("isError", true) && cl && cl->transform.has_value() &&
            cl->transform->zoom.has_value() &&
            std::abs(cl->transform->zoom->p3 - 0.0) < 0.05 &&
            std::abs(cl->transform->zoom->p4 - 6.0) < 0.05;

        // Render tail frame (t=5.95s where zoom="out" approaches scale=1.0): corners MUST remain solid blue, zero black edge!
        const auto tail_rgba = render_project_frame(proj_now, 5.95, 180, 320, pool, gpu);
        auto is_blue_px = [&](uint32_t x, uint32_t y) {
            const size_t idx = (static_cast<size_t>(y) * 180u + x) * 4u;
            return idx + 3 < tail_rgba.size() && tail_rgba[idx + 2] > 170 && tail_rgba[idx + 0] < 90;
        };
        const bool zero_black_border = is_blue_px(1, 1) && is_blue_px(178, 1) && is_blue_px(1, 318) && is_blue_px(178, 318);

        // get_frame + view_contact_sheet with safe_zone_overlay
        const auto gf_r = call("get_frame", {{"time", 1.0}, {"safe_zone_overlay", "douyin"}});
        const auto cs_r = call("view_contact_sheet", {{"source", "timeline"}, {"count", 2}, {"cols", 2}, {"safe_zone_overlay", "youtube_shorts"}});
        const auto cs_j = parse_j(cs_r);
        const bool overlay_ok = !gf_r.value("isError", true) && !cs_r.value("isError", true) &&
            cs_j.value("safe_zone_overlay", "") == "youtube_shorts";

        check("V31_WAVE4.dc_f40_fill_clip_zero_black_border_and_overlay",
              span_full && zero_black_border && overlay_ok,
              "span_full=" + std::to_string(span_full) + " zero_border=" + std::to_string(zero_black_border) +
              " overlay=" + std::to_string(overlay_ok));
    }

    // 3. DC-F41: max_chars_per_line respected in renderer, color_only zero width-jump, us_shorts_static preset (32 total), no silent pill_bg reset
    {
        (void)call("new_project", {{"width", 1080}, {"height", 1920}, {"fps", 30}, {"title", "DC-F41 Captions"}});
        const auto lp = parse_j(call("set_captions", {{"action", "list_presets"}}));
        const bool count_32 = (lp.value("count", 0) == 32);

        // Set us_shorts_static with explicit pill_bg=false & max_chars_per_line=42 & motion=color_only
        (void)call("set_captions", {
            {"preset", "us_shorts_static"},
            {"pill_bg", false},
            {"max_chars_per_line", 42},
            {"motion", "color_only"},
            {"highlight", true},
            {"edit", nlohmann::json::array({{{"at", 0.0}, {"end", 3.0}, {"text", "If you plug in a space heater"}}})}
        });
        // Re-call set_captions with same preset & size tweak only -> must NOT silently reset pill_bg or max_chars_per_line
        (void)call("set_captions", {{"preset", "us_shorts_static"}, {"size", 66}});
        const auto p41 = eng.snapshot_project();
        const bool preserved = p41.captions.has_value() &&
            p41.captions->style.pill_bg.value_or(true) == false &&
            p41.captions->style.max_chars_per_line.value_or(0) == 42 &&
            p41.captions->style.motion.value_or("") == "color_only";

        // Verify color_only keeps identical text bounding box width between word 0 and word 3 (0px horizontal jump)
        CaptionStyle st_co = p41.captions->style;
        ResolvedCaptionCue cue_a, cue_b;
        cue_a.start = 0.0; cue_a.end = 3.0; cue_a.text = "If you plug in a space heater"; cue_a.active_word_index = 0;
        cue_a.words = {{0.0, 0.4, "If"}, {0.4, 0.8, "you"}, {0.8, 1.3, "plug"}, {1.3, 1.7, "in"}, {1.7, 2.0, "a"}, {2.0, 2.5, "space"}, {2.5, 3.0, "heater"}};
        cue_b = cue_a; cue_b.active_word_index = 5;
        const auto img_a = render_caption_cue_rgba_shared(cue_a, st_co, 540, 960, 0.2);
        const auto img_b = render_caption_cue_rgba_shared(cue_b, st_co, 540, 960, 2.2);
        auto bbox_wh = [](const auto& buf, uint32_t w, uint32_t h) -> std::pair<int, int> {
            if (!buf || buf->size() < static_cast<size_t>(w) * h * 4u) return {0, 0};
            int x0 = w, x1 = -1, y0 = h, y1 = -1;
            for (uint32_t y = 0; y < h; ++y) {
                for (uint32_t x = 0; x < w; ++x) {
                    if ((*buf)[(static_cast<size_t>(y) * w + x) * 4u + 3u] > 20) {
                        x0 = std::min<int>(x0, x); x1 = std::max<int>(x1, x);
                        y0 = std::min<int>(y0, y); y1 = std::max<int>(y1, y);
                    }
                }
            }
            return (x1 >= x0 && y1 >= y0) ? std::make_pair(x1 - x0 + 1, y1 - y0 + 1) : std::make_pair(0, 0);
        };
        const auto [wa, ha] = bbox_wh(img_a, 540, 960);
        const auto [wb, hb] = bbox_wh(img_b, 540, 960);
        const bool zero_jump = (wa > 40) && (std::abs(wa - wb) <= 2) && (std::abs(ha - hb) <= 2);

        // Verify max_chars_per_line=42 prevents wrapping a 29-char portrait line (at size=48 fitting 1 row) vs cap=16 (2 rows)
        CaptionStyle st_wide = st_co;
        st_wide.size = 48.0;
        st_wide.max_chars_per_line = 42;
        CaptionStyle st_narrow = st_wide;
        st_narrow.max_chars_per_line = 16;
        const auto img_wide = render_caption_cue_rgba_shared(cue_a, st_wide, 540, 960, 0.2);
        const auto img_narrow = render_caption_cue_rgba_shared(cue_a, st_narrow, 540, 960, 0.2);
        const auto [ww, hw] = bbox_wh(img_wide, 540, 960);
        const auto [wn, hn] = bbox_wh(img_narrow, 540, 960);
        const bool max_chars_honored = (hw > 10) && (hn > hw + 12);

        check("V31_WAVE4.dc_f41_captions_color_only_max_chars_and_32_presets",
              count_32 && preserved && zero_jump && max_chars_honored,
              "count32=" + std::to_string(count_32) + " preserved=" + std::to_string(preserved) +
              " bbox_a=" + std::to_string(wa) + "x" + std::to_string(ha) +
              " bbox_b=" + std::to_string(wb) + "x" + std::to_string(hb) +
              " wide_h=" + std::to_string(hw) + " narrow_h=" + std::to_string(hn));
    }

    // 4. DC-F42: add_clip(path=...) idempotent import+place & unified clip_id/clip_ids across add_clip/add_title/add_solid/split_clip
    {
        const fs::path media_src = tmp / "dc_f39_3d_sample.mp4";
        (void)call("new_project", {{"width", 640}, {"height", 360}, {"fps", 30}, {"title", "DC-F42 Unified"}});
        const auto ac1 = parse_j(call("add_clip", {{"path", path_to_generic_utf8(media_src)}, {"start", 0.0}, {"duration", 2.0}, {"track", "V1"}}));
        const auto ac2 = parse_j(call("add_clip", {{"path", path_to_generic_utf8(media_src)}, {"start", 2.0}, {"duration", 2.0}, {"track", "V1"}}));
        const bool idemp_assets = (eng.snapshot_project().assets.size() == 1);
        const std::string cid1 = ac1.value("clip_id", "");
        const bool add_clip_unified = !cid1.empty() && ac1.contains("clip_ids") && ac1["clip_ids"].is_array() && !ac1["clip_ids"].empty();

        const auto at = parse_j(call("add_title", {{"text", "Wave 4"}, {"start", 0.0}, {"duration", 2.0}}));
        const bool add_title_unified = !at.value("clip_id", "").empty() && at.contains("clip_ids") && at["clip_ids"].size() == 1;

        const auto as_env = parse_j(call("add_solid", {{"color", "#112233"}, {"start", 4.0}, {"duration", 2.0}, {"envelope", true}}));
        const bool add_solid_env = !as_env.value("clip_id", "").empty() && as_env.contains("clip_ids") && as_env.contains("clips");

        const auto sp = parse_j(call("split_clip", {{"clip_id", cid1}, {"at", 1.0}}));
        const bool split_unified = !sp.value("clip_id", "").empty() && sp.contains("clip_ids") && !sp["clip_ids"].empty() &&
            sp.contains("left") && sp.contains("right");

        check("V31_WAVE4.dc_f42_add_clip_path_and_unified_clip_ids",
              idemp_assets && add_clip_unified && add_title_unified && add_solid_env && split_unified,
              "assets=" + std::to_string(eng.snapshot_project().assets.size()) +
              " ac=" + std::to_string(add_clip_unified) + " at=" + std::to_string(add_title_unified) +
              " as=" + std::to_string(add_solid_env) + " sp=" + std::to_string(split_unified));
    }

    // 5. DC-F43: lint_h3_prompt word boundary ("piano music" safe, "no music" caught, oily skin warning) & Kokoro EN lexicon/speed
    {
        const auto piano_lr = directstudio::lint_h3_prompt(
            "Medium close-up of a pianist playing warm piano music in soft window light, calm ambient room tone.",
            directstudio::ShotMode::I2VA, 1.0);
        const auto neg_lr = directstudio::lint_h3_prompt(
            "Quiet sunlit room with no music and dewy skin highlight.",
            directstudio::ShotMode::I2VA, 1.0);
        bool caught_neg = false, caught_skin = false;
        for (const auto& iss : neg_lr.issues) {
            if (iss.rule == "cfg1_negative_phrase") caught_neg = true;
            if (iss.rule == "oily_or_plastic_skin_token") caught_skin = true;
        }
        const auto toks_circuit = kokoro_text_to_tokens("circuit breaker copper voltage", "en-US");
        const float sp_en = kokoro_en::calibrate_kokoro_speed(1.0, "en-US");
        const float sp_zh = kokoro_en::calibrate_kokoro_speed(1.0, "zh-CN");
        const float sp_explicit = kokoro_en::calibrate_kokoro_speed(1.15, "en-US");
        const bool ok43 = piano_lr.ok && !neg_lr.ok && caught_neg && caught_skin &&
            toks_circuit.size() > 10 &&
            std::abs(sp_en - 0.95f) < 1e-4f && std::abs(sp_zh - 0.90f) < 1e-4f && std::abs(sp_explicit - 1.15f) < 1e-4f;
        check("V31_WAVE4.dc_f43_h3_word_boundary_and_kokoro_en_lexicon", ok43,
              "piano_ok=" + std::to_string(piano_lr.ok) + " neg=" + std::to_string(caught_neg) +
              " skin=" + std::to_string(caught_skin) + " toks=" + std::to_string(toks_circuit.size()));
    }

    // 6. DC-F44: manage_engine(action="release_vram") headless native fallback returns structured ok report
    {
        const auto rv = parse_j(call("manage_engine", {{"action", "release_vram"}}));
        const bool ok44 = rv.value("ok", false) && rv.value("action", "") == "release_vram" &&
            rv.contains("released_slots") && rv["released_slots"].is_array();
        check("V31_WAVE4.dc_f44_headless_release_vram_contract", ok44, rv.dump());
    }

    fs::remove_all(tmp, ec);
}

} // namespace directcut_v31_wave4_tests
