// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include "directcut/comedy_sfx_synth.hpp"
#include "directcut/export_qa_v31.hpp"
#include "directcut/ffmpeg_filter.hpp"
#include "directcut/mcp_engine.hpp"
#include "directcut/media_engine.hpp"
#include "directcut/room_io.hpp"

#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <numbers>
#include <string>
#include <vector>

namespace directcut_v31_tests {

namespace fs = std::filesystem;
using namespace directcut;

inline bool write_pcm16_wav_test(const fs::path& p, const std::vector<float>& stereo_48k) {
    std::error_code ec;
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    if (!ofs.is_open()) return false;
    const uint32_t data_bytes = static_cast<uint32_t>(stereo_48k.size() * sizeof(int16_t));
    const uint32_t riff_size = 36u + data_bytes;
    const uint16_t fmt = 1u, ch = 2u, align = 4u, bps = 16u;
    const uint32_t sr = 48000u, br = 192000u, fmt_sz = 16u;
    ofs.write("RIFF", 4); ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
    ofs.write("WAVEfmt ", 8); ofs.write(reinterpret_cast<const char*>(&fmt_sz), 4);
    ofs.write(reinterpret_cast<const char*>(&fmt), 2); ofs.write(reinterpret_cast<const char*>(&ch), 2);
    ofs.write(reinterpret_cast<const char*>(&sr), 4); ofs.write(reinterpret_cast<const char*>(&br), 4);
    ofs.write(reinterpret_cast<const char*>(&align), 2); ofs.write(reinterpret_cast<const char*>(&bps), 2);
    ofs.write("data", 4); ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);
    std::vector<int16_t> buf(stereo_48k.size());
    for (size_t i = 0; i < stereo_48k.size(); ++i) {
        buf[i] = static_cast<int16_t>(std::lround(std::clamp(static_cast<double>(stereo_48k[i]), -0.98, 0.98) * 32767.0));
    }
    ofs.write(reinterpret_cast<const char*>(buf.data()), static_cast<std::streamsize>(data_bytes));
    return ofs.good();
}

inline nlohmann::json parse_mcp_res_json(const nlohmann::json& res) {
    if (!res.is_object() || !res.contains("content") || !res["content"].is_array()) return nlohmann::json::object();
    for (const auto& item : res["content"]) {
        if (item.is_object() && item.value("type", "") == "text") {
            return nlohmann::json::parse(item.value("text", "{}"));
        }
    }
    return nlohmann::json::object();
}

template <typename CheckFn>
void run_v31_workflow_selftest(WgpuCompositor& gpu, CheckFn&& check) {
    const fs::path tmp_root = fs::temp_directory_path() / "directcut_v31_workflow_selftest";
    std::error_code ec;
    fs::remove_all(tmp_root, ec);
    fs::create_directories(tmp_root, ec);

    // Prepare 2 synthetic videos + 1 speech-padded WAV (0.5s silence + 0.9s tone + 0.5s silence) + 1 BGM WAV
    const std::string vid1 = path_to_generic_utf8(tmp_root / "shot1.mp4");
    const std::string vid2 = path_to_generic_utf8(tmp_root / "shot2.mp4");
    const bool m1 = generate_synthetic_test_mp4(vid1, 640, 360, 24.0, 2.0, 440.0);
    const bool m2 = generate_synthetic_test_mp4(vid2, 640, 360, 24.0, 2.0, 523.25);

    std::vector<float> padded_speech(48000u * 2u * 2u, 0.0f); // 2.0s stereo
    for (size_t i = 24000u; i < 67200u; ++i) { // [0.50s .. 1.40s] speech active
        const double t = static_cast<double>(i) / 48000.0;
        const float v = static_cast<float>(0.38 * std::sin(2.0 * std::numbers::pi_v<double> * 320.0 * t));
        padded_speech[i * 2u] = v; padded_speech[i * 2u + 1u] = v;
    }
    const std::string padded_wav = path_to_generic_utf8(tmp_root / "padded_dialogue.wav");
    write_pcm16_wav_test(tmp_root / "padded_dialogue.wav", padded_speech);

    std::vector<float> bgm_pcm(48000u * 4u * 2u, 0.0f);
    for (size_t i = 0; i < 48000u * 4u; ++i) {
        const double t = static_cast<double>(i) / 48000.0;
        const float v = static_cast<float>(0.18 * std::sin(2.0 * std::numbers::pi_v<double> * 196.0 * t));
        bgm_pcm[i * 2u] = v; bgm_pcm[i * 2u + 1u] = v;
    }
    const std::string bgm_wav = path_to_generic_utf8(tmp_root / "bgm_loop.wav");
    write_pcm16_wav_test(tmp_root / "bgm_loop.wav", bgm_pcm);

    // 1. DC-F33: Independent bilingual_style ASS generation + external .ass + Windows CJK path staging
    {
        Project cp = Project::make_default();
        cp.width = 1920; cp.height = 1080; cp.fps = 24.0;
        CaptionTrack ct;
        ct.style.size = 102.0;
        ct.style.outline_width = 6.4;
        ct.style.margin_v = 114;
        ct.style.fade_in_ms = 80;
        ct.style.fade_out_ms = 80;
        ct.style.highlight = false;
        ct.style.bilingual_enabled = true;
        ct.style.bilingual_lines = std::map<std::string, std::string>{{"Hello Chang'an!", "你好，长安小掌柜！"}};
        BilingualCaptionStyle bs;
        bs.font_name = "Microsoft YaHei";
        bs.size = 70.0;
        bs.outline_width = 5.0;
        bs.margin_v = 26;
        bs.text_color_hex = "#FFE57F";
        ct.style.bilingual_style = bs;
        CaptionOverride ov; ov.time = 0.2; ov.end = 1.6; ov.text = "Hello Chang'an!";
        ct.overrides.push_back(ov);
        cp.captions = ct;

        const std::string ass = build_ass_from_project_captions(cp, 1920, 1080, 0.0, 2.0);
        const bool ass_ok = ass.find("Style: Default,") != std::string::npos &&
                            ass.find("Style: Secondary,") != std::string::npos &&
                            ass.find(",114,1") != std::string::npos &&
                            ass.find(",26,1") != std::string::npos &&
                            ass.find("{\\fad(80,80)}") != std::string::npos &&
                            ass.find("Dialogue: 1,") != std::string::npos;

        // Round-trip bilingual_style & ass_path in .room JSON
        const fs::path cjk_dir = tmp_root / utf8_to_path("中文工程目录");
        fs::create_directories(cjk_dir, ec);
        const fs::path cjk_ass = cjk_dir / utf8_to_path("双语字幕.ass");
        { std::ofstream o(cjk_ass, std::ios::binary); o.write(ass.data(), static_cast<std::streamsize>(ass.size())); }
        cp.captions->style.ass_path = path_to_generic_utf8(cjk_ass);
        const std::string room_s = serialize_room(SavedDocument{1, cp});
        const SavedDocument loaded = parse_room(room_s);
        const bool rt_ok = loaded.project.captions.has_value() &&
                           loaded.project.captions->style.bilingual_style.has_value() &&
                           loaded.project.captions->style.bilingual_style->margin_v == 26 &&
                           loaded.project.captions->style.margin_v == 114 &&
                           loaded.project.captions->style.ass_path == path_to_generic_utf8(cjk_ass);

        // Windows CJK path auto-staging in run_ffmpeg_filter_graph
        const std::string staged_out = path_to_generic_utf8(cjk_dir / utf8_to_path("中文输出.mp4"));
        FfmpegGraphRequest greq;
        greq.inputs = {vid1};
        greq.vf = "ass=" + path_to_generic_utf8(cjk_ass);
        greq.output_path = staged_out;
        greq.video_codec = "libopenh264";
        greq.audio_codec = "aac";
        const auto gres = run_ffmpeg_filter_graph(greq);
        const bool cjk_graph_ok = (!locate_ffmpeg_cli_path().empty()) ? (gres.ok && fs::exists(utf8_to_path(staged_out), ec)) : true;

        check("V31.dc_f33_bilingual_style_ass_and_cjk_path_staging",
              m1 && m2 && ass_ok && rt_ok && cjk_graph_ok,
              "ass=" + std::to_string(ass_ok) + " rt=" + std::to_string(rt_ok) + " cjkGraph=" + std::to_string(cjk_graph_ok) +
              (gres.ok ? "" : (" err=" + gres.error.substr(0, 120))));
    }

    // 2. DC-F33 + DC-F35: #153 apply_timeline_blueprint single-source export + .dcut/.room + 14 comedy SFX + duck_under
    DecoderPool dec(4);
    McpEngine eng(dec, gpu);
    const std::string bp_mp4 = path_to_generic_utf8(tmp_root / "blueprint_out.mp4");
    const std::string bp_dcut = path_to_generic_utf8(tmp_root / "blueprint_out.dcut");
    const std::string bp_room = path_to_generic_utf8(tmp_root / "blueprint_out.room");
    {
        const auto list_comedy = parse_mcp_res_json(eng.call_tool("sound_library", {{"action", "list"}, {"category", "comedy_sfx"}}, "V31"));
        const int comedy_cnt = list_comedy.value("count", 0);

        const nlohmann::json bp_args = {
            {"reset_project", true},
            {"project", {{"title", "ChangAn_V31_Test"}, {"width", 640}, {"height", 360}, {"fps", 24}, {"subtitle_engine", "ffmpeg_ass"}}},
            {"media", {
                {{"alias", "s1"}, {"path", vid1}},
                {{"alias", "s2"}, {"path", vid2}},
                {{"alias", "bgm"}, {"path", bgm_wav}}
            }},
            {"clips", {
                {{"media", "s1"}, {"track", "V1"}, {"duration", 1.8}},
                {{"media", "s2"}, {"track", "V1"}, {"duration", 1.8}, {"transition_in", "cross_dissolve"}, {"transition_dur", 0.25}},
                {{"media", "bgm"}, {"track", "A2"}, {"start", 0.0}, {"duration", 3.6}, {"gain_db", -12.0}}
            }},
            {"bgm_duck_db", -12.0},
            {"sfx", {
                {{"time", 0.2}, {"sound_id", "boing"}, {"gain_db", -4.0}},
                {{"time", 1.8}, {"sound_id", "pop_chime"}, {"gain_db", -3.0}},
                {{"time", 2.8}, {"sound_id", "gong"}, {"gain_db", -6.0}}
            }},
            {"captions", {
                {"size", 68}, {"margin_v", 72}, {"outline_width", 4.5}, {"fade_in_ms", 60}, {"fade_out_ms", 60},
                {"bilingual_enabled", true},
                {"bilingual_style", {{"font_name", "Microsoft YaHei"}, {"size", 46}, {"outline_width", 3.5}, {"margin_v", 18}, {"text_color", "#FFE875"}}},
                {"cues", {
                    {{"start", 0.1}, {"end", 1.6}, {"en", "Welcome to the shop!"}, {"zh", "欢迎光临长安小铺！"}},
                    {{"start", 1.9}, {"end", 3.4}, {"en", "Fresh buns are ready!"}, {"zh", "热腾腾的包子出锅啦！"}}
                }}
            }},
            {"save_projects", {{"dcut_path", bp_dcut}, {"room_path", bp_room}}},
            {"export", {{"output_path", bp_mp4}, {"format", "mp4"}, {"codec", "h264"}, {"height", 360}, {"loudness", -14.0}, {"bgm_duck_db", -12.0}}}
        };
        const auto bp_res = eng.call_tool("apply_timeline_blueprint", bp_args, "V31");
        const auto bp_j = parse_mcp_res_json(bp_res);
        const bool bp_ok = !bp_res.value("isError", true) && bp_j.value("ok", false) &&
                           bp_j.value("bgm_ducking_applied", false) &&
                           bp_j["sfx"].value("placed_count", 0) == 3 &&
                           bp_j.value("audio_tracks", 0) >= 3 &&
                           fs::exists(utf8_to_path(bp_mp4), ec) &&
                           fs::exists(utf8_to_path(bp_dcut), ec) &&
                           fs::exists(utf8_to_path(bp_room), ec);
        // Verify saved .dcut keeps editable captions & A3 SFX track intact
        const auto loaded_dcut = load_room_file(bp_dcut);
        const bool dcut_editable = loaded_dcut.project.audio_tracks.size() >= 3 &&
                                   loaded_dcut.project.captions.has_value() &&
                                   loaded_dcut.project.captions->overrides.size() == 2 &&
                                   loaded_dcut.project.audio_tracks[1].duck_under.has_value();
        check("V31.dc_f33_f35_blueprint_comedy_sfx_ducking_and_single_source",
              comedy_cnt == 14 && bp_ok && dcut_editable,
              "comedy=" + std::to_string(comedy_cnt) + " bp=" + std::to_string(bp_ok) + " dcutEditable=" + std::to_string(dcut_editable));
    }

    // 3. DC-F34: #154 align_script_to_audio + auto_trim_edges
    {
        DecoderPool dec2(2);
        McpEngine eng2(dec2, gpu);
        (void)eng2.call_tool("apply_timeline_blueprint", {
            {"reset_project", true},
            {"project", {{"width", 640}, {"height", 360}, {"fps", 24}}},
            {"clips", {
                {{"path", padded_wav}, {"track", "A1"}, {"duration", 2.0}},
                {{"path", padded_wav}, {"track", "A1"}, {"duration", 2.0}}
            }}
        }, "V31");
        const double dur_before = eng2.snapshot_project().duration();
        const auto al_res = eng2.call_tool("align_script_to_audio", {
            {"script", {
                {{"en", "First line exact script."}, {"zh", "第一句精准台词。"}},
                {{"en", "Second line exact script."}, {"zh", "第二句精准台词。"}}
            }},
            {"auto_trim_edges", true},
            {"pad_head_ms", 40},
            {"pad_tail_ms", 80},
            {"write_captions", true}
        }, "V31");
        const auto al_j = parse_mcp_res_json(al_res);
        const Project snap = eng2.snapshot_project();
        const double dur_after = snap.duration();
        const bool al_ok = !al_res.value("isError", true) && al_j.value("aligned_count", 0) == 2 &&
                           al_j.value("trimmed_clips", 0) == 2 && dur_after < dur_before - 1.2 &&
                           snap.captions.has_value() && snap.captions->overrides.size() == 2 &&
                           snap.captions->overrides[0].text == "First line exact script." &&
                           snap.captions->style.bilingual_enabled.value_or(false);
        check("V31.dc_f34_align_script_to_audio_and_auto_trim_edges",
              al_ok,
              "durBefore=" + std::to_string(dur_before) + " durAfter=" + std::to_string(dur_after) +
              " trimmed=" + std::to_string(al_j.value("trimmed_clips", 0)));
    }

    // 4. DC-F36: Face-avoidance viral_gradient covers + 1440x1440 1x4 comment flashcard PNG
    {
        const std::string cov_dir = path_to_generic_utf8(tmp_root / "covers_v31");
        const auto cov_res = eng.call_tool("manage_delivery_pack", {
            {"action", "generate_covers"},
            {"output_dir", cov_dir},
            {"title", "长安小掌柜爆笑英语"},
            {"cover_style", "viral_gradient"},
            {"cover_subtitle_en", "EP24 · Fresh Buns Ready!"},
            {"face_avoidance", true}
        }, "V31");
        const auto cov_j = parse_mcp_res_json(cov_res);
        const auto fc_res = eng.call_tool("manage_delivery_pack", {
            {"action", "generate_flashcard"},
            {"output_dir", cov_dir},
            {"title", "第24集 · 四句高频口语跟读卡"},
            {"flashcard_layout", "1x4"}
        }, "V31");
        const auto fc_j = parse_mcp_res_json(fc_res);
        const std::string fc_path = fc_j.value("path", "");
        const bool ok_cov = !cov_res.value("isError", true) && cov_j.value("cover_count", 0) == 3 &&
                            cov_j.value("cover_style", "") == "viral_gradient";
        const bool ok_fc = !fc_res.value("isError", true) && fc_j.value("width", 0) == 1440 &&
                           fc_j.value("height", 0) == 1440 && !fc_path.empty() && fs::exists(utf8_to_path(fc_path), ec);
        check("V31.dc_f36_viral_covers_face_avoidance_and_flashcard_1440",
              ok_cov && ok_fc,
              "covers=" + std::to_string(cov_j.value("cover_count", 0)) + " fc=" + std::to_string(fc_j.value("width", 0)) + "x" + std::to_string(fc_j.value("height", 0)));
    }

    // 5. DC-F37: Stale/stateless MCP HTTP session auto-renewal + unified assets schema on import_media/list_media
    {
        McpHttpServer srv(eng);
        const bool started = srv.start(0);
        const uint16_t port = srv.listening_port();
        const nlohmann::json req_body = {{"jsonrpc", "2.0"}, {"id", 77}, {"method", "tools/call"},
                                         {"params", {{"name", "list_media"}, {"arguments", {{"envelope", true}}}}}};
        const auto r_stale = loopback_http_request(port, "POST", "/mcp", req_body.dump(), "127.0.0.1", "", "STALE-EXPIRED-SESSION-999");
        const auto r_none = loopback_http_request(port, "POST", "/mcp", req_body.dump(), "127.0.0.1", "", "");
        srv.stop();

        const auto imp_j = parse_mcp_res_json(eng.call_tool("import_media", {{"paths", {vid1}}}, "V31"));
        const auto lm_arr = parse_mcp_res_json(eng.call_tool("list_media", nlohmann::json::object(), "V31"));
        const auto lm_env = parse_mcp_res_json(eng.call_tool("list_media", {{"envelope", true}}, "V31"));
        const bool ok_sess = started && r_stale.status_code == 200 && r_stale.session_id == "STALE-EXPIRED-SESSION-999" &&
                             r_none.status_code == 200 && !r_none.session_id.empty();
        const bool ok_schema = imp_j.contains("assets") && imp_j.contains("imported") &&
                               lm_arr.is_array() && lm_env.is_object() && lm_env.contains("assets") && lm_env.contains("media");
        check("V31.dc_f37_session_auto_renewal_and_unified_assets_schema",
              ok_sess && ok_schema,
              "stale=" + std::to_string(r_stale.status_code) + " noneSid=" + (r_none.session_id.empty() ? "empty" : "issued") +
              " schema=" + std::to_string(ok_schema));
    }

    // 6. DC-F38: verify_export_qa opening_silence_ms, tail_clip_check, caption_bounds_audit & 8-frame 4x2 contact sheet
    {
        // Build a synthetic MP4 with 400ms opening silence AND abrupt loud tail cutoff
        std::vector<float> bad_pcm(48000u * 2u * 2u, 0.0f);
        for (size_t i = static_cast<size_t>(48000 * 0.40); i < 48000u * 2u; ++i) {
            const double t = static_cast<double>(i) / 48000.0;
            const float v = static_cast<float>(0.45 * std::sin(2.0 * std::numbers::pi_v<double> * 440.0 * t));
            bad_pcm[i * 2u] = v; bad_pcm[i * 2u + 1u] = v;
        }
        const std::string bad_wav = path_to_generic_utf8(tmp_root / "bad_head_tail.wav");
        write_pcm16_wav_test(tmp_root / "bad_head_tail.wav", bad_pcm);
        const std::string bad_mp4 = path_to_generic_utf8(tmp_root / "bad_head_tail.mp4");
        {
            DecoderPool d3(2);
            McpEngine e3(d3, gpu);
            (void)e3.call_tool("apply_timeline_blueprint", {
                {"reset_project", true},
                {"project", {{"width", 640}, {"height", 360}, {"fps", 24}}},
                {"clips", {
                    {{"path", vid1}, {"track", "V1"}, {"duration", 2.0}, {"mute_video_audio", true}},
                    {{"path", bad_wav}, {"track", "A1"}, {"start", 0.0}, {"duration", 2.0}}
                }},
                {"export", {{"output_path", bad_mp4}, {"format", "mp4"}, {"codec", "h264"}, {"height", 360}}}
            }, "V31");
        }

        const auto qa_bad = parse_mcp_res_json(eng.call_tool("verify_export_qa", {
            {"path", bad_mp4},
            {"max_opening_silence_ms", 80.0},
            {"check_tail_clip", true},
            {"check_caption_bounds", true}
        }, "V31"));
        const double open_ms = qa_bad.value("opening_silence_ms", 0.0);
        const bool tail_clipped = qa_bad["tail_clip_check"].value("clipped", false);
        bool has_open_issue = false, has_tail_issue = false;
        for (const auto& iss : qa_bad["issues"]) {
            if (iss.value("code", "") == "OPENING_SILENCE_EXCESSIVE") has_open_issue = true;
            if (iss.value("code", "") == "TAIL_AUDIO_CLIPPED") has_tail_issue = true;
        }

        const std::string sheet_p = path_to_generic_utf8(tmp_root / "bp_qa_8grid.png");
        const auto qa_good = parse_mcp_res_json(eng.call_tool("verify_export_qa", {
            {"path", bp_mp4},
            {"max_opening_silence_ms", 120.0},
            {"check_tail_clip", true},
            {"check_caption_bounds", true},
            {"include_caption_midpoint_sheet", true},
            {"caption_midpoint_sheet_path", sheet_p}
        }, "V31"));
        const bool sheet_ok = qa_good.contains("caption_midpoint_sheet") &&
                              qa_good["caption_midpoint_sheet"].value("frames", 0) == 8 &&
                              fs::exists(utf8_to_path(sheet_p), ec);

        check("V31.dc_f38_export_qa_head_tail_bounds_and_8grid_sheet",
              open_ms >= 350.0 && has_open_issue && tail_clipped && has_tail_issue && sheet_ok,
              "openMs=" + std::to_string(open_ms) + " tailClip=" + std::to_string(tail_clipped) + " sheet8=" + std::to_string(sheet_ok));
    }

    fs::remove_all(tmp_root, ec);
}

} // namespace directcut_v31_tests
