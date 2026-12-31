// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shellapi.h>
#endif

#include "directcut/room_io.hpp"
#include "directstudio/blocking_and_sizzle.hpp"
#include "directstudio/directcut_bridge.hpp"
#include "directstudio/kitty_preview.hpp"
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_audit.hpp"
#include "directstudio/studio_extensions.hpp"
#include "directstudio/studio_features.hpp"
#include "directstudio/studio_history_film.hpp"
#include "directstudio/character_identity_audit.hpp"
#include "directstudio/studio_providers.hpp"
#include "directstudio/studio_script_breakdown.hpp"
#include "directstudio/studio_series_bible.hpp"
#include "directstudio/studio_templates.hpp"
#include "directstudio/studio_mcp_engine.hpp"
#include "directstudio/studio_model.hpp"
#include "directstudio/studio_types.hpp"
#include "directstudio/take_ranker.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace {

int run_doctor_cmd() {
    directstudio::TelaRuntime runtime;
    const auto hw = runtime.run_doctor();
    const auto plan = directstudio::plan_execution(hw);

    const nlohmann::json out = {
        {"telaExe", directstudio::resolve_tela_executable(runtime.config().tela_exe)},
        {"configured", hw.configured},
        {"errorCode", hw.error_code},
        {"telaVersion", hw.tela_version},
        {"gpu", {
            {"ok", hw.ok},
            {"name", hw.gpu_name},
            {"totalVramMiB", hw.total_vram_mib},
            {"freeVramMiB", hw.free_vram_mib},
            {"smArch", hw.sm_arch}
        }},
        {"missingComponents", hw.missing_components},
        {"executionPlan", {
            {"mode", plan.mode},
            {"recommendedVramBudget", plan.recommended_vram_budget},
            {"allowConcurrentServeAndUpscale", plan.allow_concurrent_serve_and_upscale},
            {"allowPixelUpscalerInServe", plan.allow_pixel_upscaler_in_serve},
            {"rationale", plan.rationale}
        }},
        {"error", hw.error}
    };
    std::cout << out.dump(2) << std::endl;
    return hw.ok ? 0 : 1;
}

struct TestRunner {
    int passed = 0;
    int failed = 0;

    void check(const std::string& name, bool cond, const std::string& detail = {}) {
        if (cond) {
            ++passed;
            std::cout << "  [PASS] " << name << "\n";
        } else {
            ++failed;
            std::cout << "  [FAIL] " << name << (detail.empty() ? "" : (" -> " + detail)) << "\n";
        }
    }
};

bool contains_arg(const std::vector<std::string>& args, const std::string& needle) {
    return std::find(args.begin(), args.end(), needle) != args.end();
}

bool contains_arg_ending_with(const std::vector<std::string>& args, const std::string& suffix) {
    if (suffix.empty()) return false;
    for (const auto& a : args) {
        if (a == suffix) return true;
        if (a.size() > suffix.size() &&
            a.compare(a.size() - suffix.size(), suffix.size(), suffix) == 0 &&
            (a[a.size() - suffix.size() - 1] == '/' || a[a.size() - suffix.size() - 1] == '\\')) {
            return true;
        }
    }
    return false;
}

std::string test_get_env(const char* name) {
#ifdef _WIN32
    if (!name) return {};
    const int wn = MultiByteToWideChar(CP_UTF8, 0, name, -1, nullptr, 0);
    if (wn <= 1) return {};
    std::wstring wname(static_cast<size_t>(wn), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, name, -1, wname.data(), wn);
    const DWORD len = GetEnvironmentVariableW(wname.c_str(), nullptr, 0);
    if (len == 0) return {};
    std::wstring wval(static_cast<size_t>(len), L'\0');
    const DWORD got = GetEnvironmentVariableW(wname.c_str(), wval.data(), len);
    if (got == 0) return {};
    wval.resize(got);
    const int n = WideCharToMultiByte(CP_UTF8, 0, wval.data(), static_cast<int>(wval.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return {};
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wval.data(), static_cast<int>(wval.size()), out.data(), n, nullptr, nullptr);
    return out;
#else
    const char* v = std::getenv(name);
    return v ? std::string(v) : std::string{};
#endif
}

void test_set_env(const char* name, const std::string& value, bool unset = false) {
#ifdef _WIN32
    if (!name) return;
    const int wn = MultiByteToWideChar(CP_UTF8, 0, name, -1, nullptr, 0);
    if (wn <= 1) return;
    std::wstring wname(static_cast<size_t>(wn), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, name, -1, wname.data(), wn);
    if (unset) {
        SetEnvironmentVariableW(wname.c_str(), nullptr);
        return;
    }
    const int wvn = MultiByteToWideChar(CP_UTF8, 0, value.c_str(), -1, nullptr, 0);
    std::wstring wval(wvn > 0 ? static_cast<size_t>(wvn) : 1, L'\0');
    if (wvn > 0) MultiByteToWideChar(CP_UTF8, 0, value.c_str(), -1, wval.data(), wvn);
    SetEnvironmentVariableW(wname.c_str(), wval.c_str());
#else
    if (unset) unsetenv(name);
    else setenv(name, value.c_str(), 1);
#endif
}

void touch_mock_file(const fs::path& p, const std::string& content = "mock") {
    std::error_code ec;
    if (p.has_parent_path()) fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    ofs << content;
}

int run_selftest_cmd() {
    using namespace directstudio;
    TestRunner tr;

    const fs::path tmp_dir = fs::temp_directory_path() / "directstudio_selftest_中文路径";
    std::error_code ec;
    fs::remove_all(tmp_dir, ec);
    fs::create_directories(tmp_dir, ec);

    // 1. Project roundtrip & UTF-8 Chinese path serialization
    {
        StudioProject p = StudioProject::make_default("AI 自媒体测试项目");
        StudioAsset char_a;
        char_a.kind = AssetKind::Character;
        char_a.name = "林知夏角色卡";
        char_a.file_path = directcut::path_to_utf8(tmp_dir / "char_hero.png");
        p.assets.push_back(char_a);

        StudioShot s1;
        s1.code = "S01";
        s1.title = "窗边晨光";
        s1.mode = ShotMode::FL2VA;
        s1.prompt = "Natural warm sunlight on smiling woman turning softly.";
        s1.first_frame_asset_id = p.assets[0].id;
        p.shots.push_back(s1);

        const std::string dstudio_path = directcut::path_to_utf8(tmp_dir / "测试工程.dstudio");
        save_studio_file(dstudio_path, p);
        const StudioProject loaded = load_studio_file(dstudio_path);
        tr.check("project.dstudio_utf8_roundtrip",
                 loaded.name == "AI 自媒体测试项目" &&
                 loaded.assets.size() == 1 &&
                 loaded.shots.size() == 1 &&
                 loaded.assets[0].relative_path.has_value());
    }

    // 2. Model 200-step Undo/Redo + Atomic Transaction Rollback + Takes
    {
        StudioModel m(StudioProject::make_default("StateTest"));
        const std::string a1 = m.add_asset(StudioAsset{.kind = AssetKind::Character, .name = "Hero", .file_path = "a.png"});
        const std::string s1 = m.add_shot(StudioShot{.title = "Shot1", .mode = ShotMode::I2VA, .prompt = "Walks forward"});
        tr.check("model.asset_and_shot_added", m.project().assets.size() == 1 && m.project().shots.size() == 1);

        m.begin_transaction("batch");
        m.update_shot(s1, nlohmann::json{{"title", "Mutated"}, {"steps", 4}});
        m.add_shot(StudioShot{.title = "TempShot"});
        tr.check("model.tx_rollback",
                 m.rollback_transaction() &&
                 m.project().shots.size() == 1 &&
                 m.project().shots[0].title == "Shot1");

        const std::string t1 = m.add_take(s1, ShotTake{.tier = QualityTier::Draft, .output_path = "draft.mp4"});
        const std::string t2 = m.add_take(s1, ShotTake{.tier = QualityTier::BalancedLatentUp, .output_path = "refine.mp4"});
        tr.check("model.multi_take_switch",
                 m.project().shots[0].active_take_id == t2 &&
                 m.set_active_take(s1, t1) &&
                 m.project().shots[0].active_take_id == t1);

        tr.check("model.undo_redo_cycle",
                 m.undo() &&
                 m.project().shots[0].active_take_id == t2 &&
                 m.redo() &&
                 m.project().shots[0].active_take_id == t1);

        tr.check("model.delete_asset_cascades_refs", m.delete_asset(a1) && m.project().assets.empty());
    }

    // 3. Prompt Compiler: H3 17k+5 frame grid, 32px alignment, negative lint
    {
        tr.check("compiler.h3_frame_grid",
                 align_h3_frames(49) == 56 &&
                 align_h3_frames(56) == 56 &&
                 align_h3_frames(90) == 90 &&
                 align_h3_frames(500) == 498 &&
                 align_h3_frames(2000) == 1433);

        tr.check("compiler.dim_32px_alignment",
                 align_dim_32(480) == 480 &&
                 align_dim_32(272) == 288 &&
                 align_dim_32(1080) == 1088 &&
                 align_dim_32(544) == 544);

        const auto bad = lint_h3_prompt("A quiet room with no music and no crying.", ShotMode::I2VA, 1.0);
        const auto good = lint_h3_prompt("A quiet sunlit room with gentle breeze rustling curtains.", ShotMode::I2VA, 1.0);
        tr.check("compiler.cfg1_negative_lint", !bad.ok && bad.issues.size() >= 2 && good.ok);
    }

    // 4. Ideogram / H3 / LatentUpscaler / SeedVR2 / Serve Deload Guard
    {
        TelaConfig cfg;
        // 若本机未配置模型目录，使用临时 mock 模型库验证全部编译与解析逻辑（确保无 Tela 机器零失败）
        if (resolve_tela_model_roots(cfg).empty() || !resolve_image_model_bundle("ideogram_4_6", cfg).available()) {
            const fs::path mock_models = tmp_dir / "mock_models_t4";
            touch_mock_file(mock_models / "diffusion_models" / "Ideogram" / "ideogram_4.6_int8_convrot.safetensors");
            touch_mock_file(mock_models / "text_encoders" / "qwen3vl_8b_int8_convrot.safetensors");
            touch_mock_file(mock_models / "vae" / "flux2-vae.safetensors");
            touch_mock_file(mock_models / "diffusion_models" / "minimax_h3_image_pruned_int8_convrot.safetensors");
            touch_mock_file(mock_models / "text_encoders" / "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors");
            touch_mock_file(mock_models / "vae" / "minimax_h3_image_vae_fp16.safetensors");
            touch_mock_file(mock_models / "latent_upscale_models" / "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors");
            touch_mock_file(mock_models / "diffusion_models" / "Relayvsr" / "relayvsr_x2_lightx2v_int8_convrot.safetensors");
            touch_mock_file(mock_models / "vae" / "relayvsr_flash_vae_x2_fp32.safetensors");
            touch_mock_file(mock_models / "diffusion_models" / "Relayvsr" / "relayvsr_x4_int8_convrot.safetensors");
            touch_mock_file(mock_models / "vae" / "relayvsr_flash_vae_x4_fp32.safetensors");
            touch_mock_file(mock_models / "diffusion_models" / "Seedvr2" / "seedvr2_3b_int8_convrot.safetensors");
            touch_mock_file(mock_models / "diffusion_models" / "Seedvr2" / "seedvr2_7b_int8_convrot.safetensors");
            touch_mock_file(mock_models / "vae" / "Seedvr2" / "seedvr2_ema_vae_fp16.safetensors");
            touch_mock_file(mock_models / "model_patches" / "minimax_h3_fun_controlnet_union_pruned_int8_convrot.safetensors");
            cfg.models_dir = directcut::path_to_utf8(mock_models);
        }
        StudioAsset kf{.id = "kf1", .kind = AssetKind::Scene, .name = "kf", .file_path = "kf.png"};
        StudioShot ideo_shot;
        ideo_shot.mode = ShotMode::Image;
        ideo_shot.width = 1024;
        ideo_shot.height = 1024;
        ideo_shot.prompt = "Sunlit portrait";
        const auto ideo_args = build_tela_render_args(ideo_shot, QualityTier::Draft, cfg, "out.png", {kf});
        tr.check("compiler.ideogram_no_preset_bug",
                 !contains_arg(ideo_args, "--preset") &&
                 contains_arg(ideo_args, "--checkpoint") &&
                 contains_arg_ending_with(ideo_args, cfg.ideogram_checkpoint));

        const auto p_2k_169 = resolve_image_preset_dims("2k", "16:9");
        const auto p_1k_916 = resolve_image_preset_dims("1k", "9:16");
        const auto p_15k_34 = resolve_image_preset_dims("1.5k", "3:4");

        StudioShot h3_img_shot;
        h3_img_shot.mode = ShotMode::Image;
        h3_img_shot.image_model = "h3_image";
        h3_img_shot.width = p_2k_169.first;
        h3_img_shot.height = p_2k_169.second;
        h3_img_shot.prompt = "Sunlit cafe";
        const auto h3_img_args = build_tela_render_args(h3_img_shot, QualityTier::Draft, cfg, "h3_img.png", {kf});

        StudioShot omni_shot;
        omni_shot.mode = ShotMode::Image;
        omni_shot.image_model = "fasth3_omniref_still";
        omni_shot.prompt = "Match face in warm sunlight";
        omni_shot.refs = {ShotRefBinding{.asset_id = "kf1", .role = "ref", .size_mode = "match"}};
        const auto omni_args = build_tela_render_args(omni_shot, QualityTier::Draft, cfg, "omni.png", {kf});

        StudioShot custom_shot;
        custom_shot.mode = ShotMode::Image;
        custom_shot.image_model = "custom";
        custom_shot.custom_checkpoint = "my_custom_ideogram_ckpt.safetensors";
        custom_shot.upscale_after = "relayvsr_x2";
        custom_shot.prompt = "Custom test";
        const auto custom_args = build_tela_render_args(custom_shot, QualityTier::Draft, cfg, "custom.png", {});

        tr.check("compiler.image_multi_model_and_resolution_routing",
                 p_2k_169.first == 2048 && p_2k_169.second == 1152 &&
                 p_1k_916.first == 768 && p_1k_916.second == 1344 &&
                 p_15k_34.first == 1152 && p_15k_34.second == 1536 &&
                 contains_arg_ending_with(h3_img_args, cfg.h3_image_checkpoint) &&
                 contains_arg(h3_img_args, "--image-vae") &&
                 contains_arg(h3_img_args, "2048x1152") &&
                 contains_arg_ending_with(omni_args, cfg.h3_omniref_checkpoint) &&
                 contains_arg(omni_args, "--ref") &&
                 contains_arg(custom_args, "my_custom_ideogram_ckpt.safetensors") &&
                 contains_arg(custom_args, "--upscaler"));

        const auto ideo_bundle = resolve_image_model_bundle("ideogram_4_6", cfg);
        const auto h3_bundle = resolve_image_model_bundle("h3_image", cfg);
        tr.check("compiler.hf_official_variants_auto_quant",
                 infer_dit_quant_from_filename("minimax_h3_image_pruned_bf16.safetensors") == "bf16" &&
                 infer_dit_quant_from_filename("minimax_h3_image_pruned_w4a8.safetensors") == "w4a8" &&
                 infer_dit_quant_from_filename("minimax_h3_image_pruned_nvfp4.safetensors") == "nvfp4" &&
                 infer_dit_quant_from_filename("ideogram_4.6_int8_convrot.safetensors") == "int8" &&
                 ideo_bundle.available() && h3_bundle.available() &&
                 ideo_bundle.missing_files.empty() && h3_bundle.missing_files.empty());

        StudioShot edit_ideo;
        edit_ideo.mode = ShotMode::Image;
        edit_ideo.image_model = "ideogram_4_6";
        edit_ideo.image_task = "edit";
        edit_ideo.source_image_path = "src_portrait.png";
        edit_ideo.snapback = true;
        edit_ideo.prompt = "Add sunglasses";
        const auto edit_ideo_args = build_tela_render_args(edit_ideo, QualityTier::Draft, cfg, "e1.png", {});

        StudioShot inpaint_ideo = edit_ideo;
        inpaint_ideo.image_task = "inpaint";
        const auto inpaint_ideo_args = build_tela_render_args(inpaint_ideo, QualityTier::Draft, cfg, "e2.png", {});

        StudioShot edit_h3;
        edit_h3.mode = ShotMode::Image;
        edit_h3.image_model = "h3_image";
        edit_h3.image_task = "edit";
        edit_h3.source_image_path = "src_portrait.png";
        edit_h3.prompt = "Change jacket";
        const auto edit_h3_args = build_tela_render_args(edit_h3, QualityTier::Draft, cfg, "e3.png", {});

        StudioShot inpaint_h3 = edit_h3;
        inpaint_h3.image_task = "inpaint";
        inpaint_h3.mask_image_path = "mask.png";
        inpaint_h3.denoise = 0.85;
        const auto inpaint_h3_args = build_tela_render_args(inpaint_h3, QualityTier::Draft, cfg, "e4.png", {});

        tr.check("compiler.image_edit_and_inpaint_routing",
                 contains_arg(edit_ideo_args, "src_portrait.png:match") &&
                 contains_arg(edit_ideo_args, "--snapback") &&
                 !contains_arg(edit_ideo_args, "--canvas") &&
                 contains_arg(inpaint_ideo_args, "src_portrait.png:match") &&
                 !contains_arg(inpaint_ideo_args, "--canvas") &&
                 contains_arg(edit_h3_args, "src_portrait.png:match") &&
                 contains_arg(inpaint_h3_args, "--canvas") &&
                 contains_arg(inpaint_h3_args, "--mask") &&
                 contains_arg(inpaint_h3_args, "mask.png:feather=8") &&
                 contains_arg(inpaint_h3_args, "--denoise"));

        std::vector<uint8_t> dummy_png = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
        for (int i = 0; i < 4200; ++i) dummy_png.push_back(static_cast<uint8_t>((i * 37) & 0xFF));
        const auto kenc = encode_png_to_kitty_graphics(dummy_png, {.cols = 60, .rows = 24});
        KittyStreamParser kparser("kitty");
        const size_t half = kenc.sequence.size() / 2;
        kparser.feed(std::string_view(kenc.sequence).substr(0, half));
        kparser.feed(std::string_view(kenc.sequence).substr(half));
        const auto ksnap = kparser.snapshot();
        const std::string decoded_prefix = "data:image/png;base64,";
        std::vector<uint8_t> kdecoded;
        if (ksnap.frame_data_url.rfind(decoded_prefix, 0) == 0) {
            kdecoded = base64_decode(std::string_view(ksnap.frame_data_url).substr(decoded_prefix.size()));
        }
        TelaConfig kcfg;
        kcfg.preview_mode = "on";
        kcfg.preview_scale = 1.5;
        const auto kargs = build_tela_render_args(ideo_shot, QualityTier::Draft, kcfg, "k.png", {});
        tr.check("kitty.encode_decode_roundtrip_and_cli_flags",
                 kenc.ok && kenc.chunk_count >= 2 &&
                 kenc.sequence.find("\x1b_Ga=T,f=100,q=2,c=60,r=24,m=1;") != std::string::npos &&
                 kenc.sequence.find("\x1b_Gm=0;") != std::string::npos &&
                 ksnap.kitty_frame_count == 1 &&
                 kdecoded == dummy_png &&
                 contains_arg(kargs, "--preview") &&
                 contains_arg(kargs, "on") &&
                 contains_arg(kargs, "--preview-scale") &&
                 contains_arg(kargs, "1.50"));

        StudioShot vid_shot;
        vid_shot.mode = ShotMode::FL2VA;
        vid_shot.frames = 49;
        vid_shot.prompt = "Warm breeze portrait";
        vid_shot.first_frame_asset_id = "kf1";
        const auto lat_args = build_tela_render_args(vid_shot, QualityTier::BalancedLatentUp, cfg, "vid.mp4", {kf});
        const auto sv7_args = build_tela_render_args(vid_shot, QualityTier::Refine7B, cfg, "vid_7b.mp4", {kf}, "6gb");
        tr.check("compiler.latent_upscaler_and_7b_lab",
                 contains_arg(lat_args, "--latent-upscaler") &&
                 !contains_arg(lat_args, "--upscaler") &&
                 contains_arg(sv7_args, "--upscaler") &&
                 contains_arg(sv7_args, "--vram-budget") &&
                 contains_arg(sv7_args, "6gb"));

        const auto unsafe_srv = build_serve_payload_safe(vid_shot, true);
        const auto safe_srv = build_serve_payload_safe(vid_shot, false);
        tr.check("compiler.serve_deload_guard", !unsafe_srv.ok && safe_srv.ok && !safe_srv.payload.contains("upscaler"));

        const auto b_rx2 = resolve_upscaler_bundle("relayvsr_x2", cfg);
        const auto b_rx4 = resolve_upscaler_bundle("relayvsr_x4", cfg);
        const auto b_s3b = resolve_upscaler_bundle("seedvr2_3b", cfg);
        const auto b_s7b = resolve_upscaler_bundle("seedvr2_7b", cfg);
        const auto b_sharp = resolve_upscaler_bundle("seedvr2_7b_sharp", cfg);

        UpscaleOptions rx4_opts;
        const auto rx4_args = build_tela_upscale_args("in.mp4", "relayvsr_x4", cfg, "out_4k.mp4", rx4_opts);

        UpscaleOptions rx2_opts;
        rx2_opts.interval = 49;
        const auto rx2_args = build_tela_upscale_args("in.mp4", "relayvsr_x2", cfg, "out_2k.mp4", rx2_opts);

        UpscaleOptions sv_opts;
        sv_opts.scale = 3.0;
        sv_opts.quant = "bf16";
        sv_opts.color_fix = "wavelet";
        sv_opts.batch = 9;
        sv_opts.tile = 512;
        sv_opts.vram_budget_override = "3gb";
        const auto sv_args = build_tela_upscale_args("in.mp4", "seedvr2_7b", cfg, "out_sv.mp4", sv_opts);

        auto find_upscaler_spec = [](const std::vector<std::string>& a) -> std::string {
            for (size_t i = 0; i + 1 < a.size(); ++i) {
                if (a[i] == "--upscaler") return a[i + 1];
            }
            return {};
        };
        const std::string rx4_spec = find_upscaler_spec(rx4_args);
        const std::string rx2_spec = find_upscaler_spec(rx2_args);
        const std::string sv_spec = find_upscaler_spec(sv_args);
        tr.check("upscaler.relayvsr_and_seedvr2_bundle_and_args",
                 b_rx2.available() && b_rx4.available() && b_s3b.available() && b_s7b.available() &&
                 !b_sharp.available() &&
                 rx4_spec.find(":x4:") != std::string::npos &&
                 rx4_spec.find("relayvsr_flash_vae_x4_fp32.safetensors") != std::string::npos &&
                 rx2_spec.find(":interval=49") != std::string::npos &&
                 sv_spec.find(":x3:") != std::string::npos &&
                 sv_spec.find(":quant=bf16") != std::string::npos &&
                 sv_spec.find(":color-fix=wavelet") != std::string::npos &&
                 sv_spec.find(":batch=9") != std::string::npos &&
                 sv_spec.find(":tile=512") != std::string::npos &&
                 contains_arg(sv_args, "--vram-budget") &&
                 contains_arg(sv_args, "3gb"));

        // 4 Video Modes: T2VA, I2VA/FL2VA, Ref2VA (--ref-cache dna), Motion2VA (OmniRef + ControlNet)
        StudioAsset motion_vid{.id = "mv1", .kind = AssetKind::Scene, .name = "DanceMotion", .file_path = "dance_ref.mp4"};
        StudioAsset char_ref{.id = "cr1", .kind = AssetKind::Character, .name = "HeroChar", .file_path = "hero.png"};
        StudioShot t2v_shot{.code = "S1", .mode = ShotMode::T2VA, .prompt = "Golden hour mountain wind", .width = 736, .height = 736, .frames = 56};
        const auto t2v_args = build_tela_render_args(t2v_shot, QualityTier::Draft, cfg, "t2v.mp4", {});

        StudioShot ref_shot{.code = "S2", .mode = ShotMode::Ref2VA, .prompt = "<Picture 1> smiling in garden", .frames = 56};
        ref_shot.ref_cache_dna = true;
        ref_shot.refs = {ShotRefBinding{.asset_id = "cr1", .role = "ref", .size_mode = "match"}};
        const auto ref_args = build_tela_render_args(ref_shot, QualityTier::Draft, cfg, "ref2v.mp4", {char_ref});

        StudioShot mot_omni{.code = "S3", .mode = ShotMode::Motion2VA, .prompt = "<Picture 1> performing motion from <Video 1>", .frames = 56};
        mot_omni.motion_video_asset_id = "mv1";
        mot_omni.motion_engine = "omniref_motion";
        mot_omni.motion_audio_mode = "forced";
        mot_omni.refs = {ShotRefBinding{.asset_id = "cr1", .role = "ref", .size_mode = "match"}};
        const auto mot_omni_args = build_tela_render_args(mot_omni, QualityTier::Draft, cfg, "m_omni.mp4", {char_ref, motion_vid});

        StudioShot mot_cn = mot_omni;
        mot_cn.motion_engine = "controlnet_canny";
        mot_cn.motion_video_path = "canny_edges.mp4";
        mot_cn.motion_strength = 0.90;
        mot_cn.motion_end_pct = 0.65;
        const auto mot_cn_args = build_tela_render_args(mot_cn, QualityTier::Draft, cfg, "m_cn.mp4", {char_ref});
        const std::string cn_path = resolve_controlnet_union_path(cfg);

        tr.check("compiler.four_video_modes_and_motion2va",
                 contains_arg(t2v_args, "736x736") &&
                 !contains_arg(t2v_args, "--first-frame") &&
                 contains_arg_ending_with(ref_args, cfg.h3_ref2va_checkpoint) &&
                 contains_arg(ref_args, "--ref-cache") &&
                 contains_arg(ref_args, "dna") &&
                 contains_arg(ref_args, "8") &&
                 contains_arg(mot_omni_args, "dance_ref.mp4:0.25mp") &&
                 contains_arg(mot_omni_args, "forced") &&
                 !cn_path.empty() &&
                 contains_arg(mot_cn_args, "--controlnet") &&
                 contains_arg(mot_cn_args, "canny_edges.mp4"));

        const int f2 = frames_from_duration_sec(2.0, 24.0);
        const int f3 = frames_from_duration_sec(3.0, 24.0);
        const int f5 = frames_from_duration_sec(5.0, 24.0);
        const int f8 = frames_from_duration_sec(8.0, 24.0);
        const int f10 = frames_from_duration_sec(10.0, 24.0);
        const int f15 = frames_from_duration_sec(15.0, 24.0);
        const auto d_43_768 = resolve_video_preset_dims("768p", "4:3");
        const auto d_219_544 = resolve_video_preset_dims("544p", "21:9");
        const auto d_916_1080 = resolve_video_preset_dims("1080p", "9:16");
        bool all_32_aligned = true;
        for (const auto* rtier : {"480p", "544p", "768p", "1080p"}) {
            for (const auto* rratio : {"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}) {
                const auto dd = resolve_video_preset_dims(rtier, rratio);
                if (dd.first % 32 != 0 || dd.second % 32 != 0) all_32_aligned = false;
            }
        }
        StudioShot s768{.code = "V1", .mode = ShotMode::T2VA, .prompt = "Golden hour courtyard", .width = d_43_768.first, .height = d_43_768.second, .frames = f5};
        s768.video_resolution = "768p";
        s768.video_aspect_ratio = "4:3";
        const auto args_768_draft = build_tela_render_args(s768, QualityTier::Draft, cfg, "v768.mp4", {});
        const auto dims_1080_latent = compute_video_render_dims(
            StudioShot{.width = 1920, .height = 1088, .video_resolution = "1080p", .video_aspect_ratio = "16:9"},
            QualityTier::BalancedLatentUp);
        tr.check("compiler.video_duration_resolution_and_aspect_ratio",
                 f2 == 56 && f3 == 73 && f5 == 124 && f8 == 192 && f10 == 243 && f15 == 362 &&
                 d_43_768.first == 1152 && d_43_768.second == 864 &&
                 d_219_544.first == 1120 && d_219_544.second == 480 &&
                 d_916_1080.first == 1088 && d_916_1080.second == 1920 &&
                 all_32_aligned &&
                 contains_arg(args_768_draft, "1152x864") &&
                 contains_arg(args_768_draft, "124") &&
                 dims_1080_latent.first == 960 && dims_1080_latent.second == 544);
    }

    // 5. Execution Planner: 96GB split vs 8GB low-VRAM streaming
    {
        TelaHardwareInfo hw96{.ok = true, .gpu_name = "RTX PRO 6000", .total_vram_mib = 97859, .free_vram_mib = 95000};
        TelaHardwareInfo hw8{.ok = true, .gpu_name = "RTX 4060", .total_vram_mib = 8192, .free_vram_mib = 7200};
        const auto p96 = plan_execution(hw96);
        const auto p8 = plan_execution(hw8);
        tr.check("planner.96gb_vs_8gb",
                 p96.mode == "high_vram_split_workers" &&
                 p96.allow_concurrent_serve_and_upscale &&
                 !p96.allow_pixel_upscaler_in_serve &&
                 p8.mode == "low_vram_serial_budget" &&
                 p8.recommended_vram_budget == "6gb");
    }

    // 6. DirectCut .room export & bidirectional verification (with stage 1.4 studio lineage metadata)
    {
        StudioProject p = StudioProject::make_default("RoomExportProject");
        StudioShot s1{.id = "shot_s01", .code = "S01", .title = "Hook", .mode = ShotMode::FL2VA, .frames = 56, .fps = 24.0};
        s1.takes.push_back(ShotTake{
            .id = "t1", .tier = QualityTier::BalancedLatentUp,
            .output_path = directcut::path_to_utf8(tmp_dir / "s01.mp4"),
            .width = 1920, .height = 1088, .frames = 56, .duration_sec = 2.3333, .has_audio = true
        });
        StudioShot s2{.id = "shot_s02", .code = "S02", .title = "StillCard", .mode = ShotMode::Image};
        s2.takes.push_back(ShotTake{
            .id = "t2", .tier = QualityTier::Draft,
            .output_path = directcut::path_to_utf8(tmp_dir / "s02.png"),
            .width = 1024, .height = 1024, .duration_sec = 3.0, .has_audio = false
        });
        p.shots = {s1, s2};

        const std::string studio_path = directcut::path_to_utf8(tmp_dir / "room_export_proj.dstudio");
        const std::string room_path = directcut::path_to_utf8(tmp_dir / "exported.room");
        const auto exp = DirectCutBridge::export_to_room(p, room_path, true, studio_path);
        std::string err;
        const bool verified = exp.ok && DirectCutBridge::verify_room_roundtrip(room_path, 2, &err, true, "room_export_proj.dstudio");
        tr.check("bridge.directcut_room_roundtrip",
                 verified && exp.exported_shots == 2 && exp.exported_video_clips == 2 &&
                 exp.exported_audio_clips == 1 && exp.exported_markers == 2,
                 err);
    }

    // 7. Perf log parser + live Tela doctor probe (or ENGINE_NOT_CONFIGURED when unconfigured)
    {
        const std::string sample_log =
            "upscaler deloaded base generator (free_vram): upscaler_deload_base_mib=23286\n"
            "[tela:perf] cuda_graph=ON load=0.01s enc=0.51s dit=3.40s vae=1.15s total=5.24s peak_vram=25.23GiB";
        const auto perf = parse_tela_perf(sample_log);
        tr.check("runtime.perf_parser",
                 perf.deload_detected && perf.dit_s == "3.40s" && perf.peak_vram == "25.23GiB");

        TelaRuntime rt;
        const auto hw = rt.run_doctor();
        const bool has_tela = !resolve_tela_executable().empty();
        tr.check("runtime.live_tela_doctor",
                 has_tela ? (hw.ok && hw.configured && hw.total_vram_mib > 0 && !hw.gpu_name.empty())
                          : (!hw.ok && !hw.configured && hw.error_code == "ENGINE_NOT_CONFIGURED"),
                 has_tela ? hw.error : ("unconfigured->error_code=" + hw.error_code));
    }

    // 8. MCP Engine 57-tool catalog, JSON-RPC handshake, atomic rollback & DNS rebinding guard
    {
        const auto schemas = StudioMcpEngine::all_tool_schemas();
        std::set<std::string> names;
        for (const auto& t : schemas) names.insert(t.value("name", ""));
        tr.check("mcp.schema_57_tools_unique",
                 schemas.is_array() && schemas.size() == 57 && names.size() == 57,
                 "got size=" + std::to_string(schemas.size()) + " unique=" + std::to_string(names.size()));

        StudioMcpEngine engine(directcut::path_to_utf8(tmp_dir / "mcp_ws"));
        const auto init_res = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 1}, {"method", "initialize"}});
        const auto list_res = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 2}, {"method", "tools/list"}});
        tr.check("mcp.jsonrpc_initialize_and_list",
                 init_res.response["result"]["serverInfo"]["name"] == "directstudio" &&
                 list_res.response["result"]["tools"].size() == 57);

        engine.call_tool("new_studio_project", {{"name", "AtomicTest"}});
        engine.call_tool("add_shot", {{"title", "InitialShot"}});
        const auto bad_batch = engine.call_tool("batch_studio_ops", {
            {"ops", nlohmann::json::array({
                {{"tool", "add_shot"}, {"arguments", {{"title", "ShouldRollBack"}}}},
                {{"tool", "non_existent_tool"}, {"arguments", nlohmann::json::object()}}
            })}
        });
        const auto shots_after = engine.snapshot_project().shots;
        tr.check("mcp.batch_atomic_rollback",
                 bad_batch.value("isError", false) == true &&
                 shots_after.size() == 1 &&
                 shots_after[0].title == "InitialShot");

        StudioMcpHttpServer srv(engine);
        const bool started = srv.start(0);
        bool guard_ok = false;
        if (started) {
            const std::string base = "http://127.0.0.1:" + std::to_string(srv.port());
            const auto h_ok = http_get(base + "/health", {}, 2000);
            const auto h_evil = http_get(base + "/health", {{"Host", "evil.example.com"}}, 2000);
            const auto o_evil = http_get(base + "/health", {{"Origin", "https://evil.example.com"}}, 2000);
            guard_ok = h_ok.ok() && (h_evil.status_code == 403) && (o_evil.status_code == 403) &&
                       !StudioMcpHttpServer::is_loopback_host("evil.com") &&
                       StudioMcpHttpServer::is_loopback_host("127.0.0.1:47921");
            srv.stop();
        }
        tr.check("mcp.http_dns_rebinding_403", started && guard_ok);
    }

    // 9. SHA-256 input fingerprint reuse, cascade invalidation, 5-dim pre-flight audit & continuity compiler
    {
        const std::string fp_file = directcut::path_to_utf8(tmp_dir / "hero_ref.png");
        const std::string take_file = directcut::path_to_utf8(tmp_dir / "shot1_draft.mp4");
        {
            std::ofstream f1(directcut::utf8_to_path(fp_file), std::ios::binary);
            f1 << "PNG_PIXEL_DATA_V1";
            std::ofstream f2(directcut::utf8_to_path(take_file), std::ios::binary);
            f2 << "MP4_MOCK_STREAM_BYTES";
        }
        StudioAsset hero;
        hero.id = "asset_hero";
        hero.kind = AssetKind::Character;
        hero.name = "Hero";
        hero.file_path = fp_file;

        StudioShot s1;
        s1.id = "sh1";
        s1.code = "S01";
        s1.mode = ShotMode::I2VA;
        s1.first_frame_asset_id = hero.id;
        s1.scene_tag = "SC01";
        s1.prompt = "Sunlit courtyard portrait, gentle turn.";
        s1.cut_to_next = {"action", "Turns head toward wooden gate", "Close-up entering gate", "charcoal coat collar"};

        StudioShot s2;
        s2.id = "sh2";
        s2.code = "S02";
        s2.mode = ShotMode::T2VA;
        s2.scene_tag = "SC01";
        s2.prompt = "Stepping across courtyard threshold.";

        const std::vector<StudioAsset> assets = {hero};
        const std::string fp1_a = compute_shot_input_fingerprint(s1, QualityTier::Draft, assets, nullptr, &s2);
        const std::string fp2_a = compute_shot_input_fingerprint(s2, QualityTier::Draft, assets, &s1, nullptr);

        ShotTake tk1;
        tk1.id = "tk_s1";
        tk1.tier = QualityTier::Draft;
        tk1.output_path = take_file;
        tk1.input_fingerprint = fp1_a;
        s1.takes.push_back(tk1);
        s1.active_take_id = tk1.id;

        const bool hit_initial = (find_reusable_take(s1, QualityTier::Draft, fp1_a) != nullptr);
        {
            std::ofstream f1(directcut::utf8_to_path(fp_file), std::ios::binary);
            f1 << "PNG_PIXEL_DATA_V2_MODIFIED";
        }
        const std::string fp1_b = compute_shot_input_fingerprint(s1, QualityTier::Draft, assets, nullptr, &s2);
        const bool miss_after_file_edit = (find_reusable_take(s1, QualityTier::Draft, fp1_b) == nullptr);

        s1.cut_to_next.next_frame = "Wide doorway opening as wind blows leaves";
        const std::string fp2_b = compute_shot_input_fingerprint(s2, QualityTier::Draft, assets, &s1, nullptr);
        const bool cascade_hit = (fp2_a != fp2_b);

        tr.check("audit.sha256_and_input_fingerprint_reuse",
                 sha256_hex("abc").rfind("ba7816bf", 0) == 0 &&
                 hit_initial && fp1_a != fp1_b && miss_after_file_edit && cascade_hit);

        // Continuity prompt compilation + 5-dimension Pre-Flight Audit
        const std::string compiled_s1 = compile_shot_prompt_with_continuity(s1, nullptr, &s2);
        const std::string compiled_s2 = compile_shot_prompt_with_continuity(s2, &s1, nullptr);
        const bool continuity_ok =
            compiled_s1.find("Before the cut: Turns head toward wooden gate.") != std::string::npos &&
            compiled_s2.find("Opening composition: Wide doorway opening") != std::string::npos &&
            compiled_s2.find("Continue the movement smoothly") != std::string::npos;

        StudioProject ap = StudioProject::make_default("AuditProj");
        ap.assets = {hero};
        StudioShot bad_flf;
        bad_flf.id = "bad1";
        bad_flf.code = "S01";
        bad_flf.mode = ShotMode::FL2VA;
        bad_flf.video_aspect_ratio = "9:16";
        bad_flf.prompt = "Sunlit alley walk with no music.";
        bad_flf.first_frame_asset_id = hero.id; // missing last_frame
        StudioShot other_ratio;
        other_ratio.id = "ok2";
        other_ratio.code = "S02";
        other_ratio.mode = ShotMode::T2VA;
        other_ratio.video_aspect_ratio = "16:9";
        other_ratio.prompt = "Bright sunny street scene.";
        ap.shots = {bad_flf, other_ratio};

        const ProjectAuditReport rep = audit_studio_project(ap, QualityTier::Draft);
        bool saw_missing_flf = false;
        bool saw_mixed_ratio = false;
        for (const auto& iss : rep.shots[0].issues) {
            if (iss.code == "video_flf_missing_frames") saw_missing_flf = true;
        }
        for (const auto& iss : rep.project_issues) {
            if (iss.code == "aspect_ratio_mixed") saw_mixed_ratio = true;
        }
        tr.check("audit.preflight_5dim_and_continuity_compiler",
                 continuity_ok && !rep.ok && rep.blocked_shots == 1 && saw_missing_flf && saw_mixed_ratio);
    }

    // 10. MCP Resources (7 entries) & Built-in 6 Templates + Portable .dstudio.zip roundtrip
    {
        StudioMcpEngine engine(directcut::path_to_utf8(tmp_dir / "mcp_res_ws"));
        const auto init_r = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 10}, {"method", "initialize"}});
        const auto rlist = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 11}, {"method", "resources/list"}});
        const auto rread1 = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 12}, {"method", "resources/read"}, {"params", {{"uri", "directstudio://skills/director"}}}});
        const auto rread2 = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 13}, {"method", "resources/read"}, {"params", {{"uri", "directstudio://project/current/state"}}}});
        const auto rread3 = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 14}, {"method", "resources/read"}, {"params", {{"uri", "directstudio://skills/drama-byoa"}}}});
        const auto rread4 = engine.handle_jsonrpc({{"jsonrpc", "2.0"}, {"id", 15}, {"method", "resources/read"}, {"params", {{"uri", "directstudio://project/current/canvas"}}}});

        const bool has_res_cap = init_r.response["result"]["capabilities"].contains("resources");
        const auto& resources = rlist.response["result"]["resources"];
        const std::string dir_txt = rread1.response["result"]["contents"][0].value("text", "");
        const std::string state_txt = rread2.response["result"]["contents"][0].value("text", "");
        const std::string byoa_txt = rread3.response["result"]["contents"][0].value("text", "");
        const std::string canvas_txt = rread4.response["result"]["contents"][0].value("text", "");
        tr.check("mcp.resources_list_and_read_7_entries",
                 has_res_cap && resources.size() == 7 &&
                 dir_txt.find("CFG=1.0") != std::string::npos &&
                 state_txt.find("\"audit\"") != std::string::npos &&
                 byoa_txt.find("build_drama_workflow") != std::string::npos &&
                 canvas_txt.find("\"canvas\"") != std::string::npos);

        const auto tpls = list_studio_templates();
        bool all_tpl_ok = (tpls.size() == 27);
        for (const auto& info : tpls) {
            auto inst = instantiate_studio_template(info.id);
            if (!inst.has_value() || static_cast<int>(inst->shots.size()) != info.shot_count || info.author.empty() || info.poster_gradient.empty()) {
                all_tpl_ok = false;
            } else {
                for (const auto& s : inst->shots) {
                    if (!lint_h3_prompt(s.prompt, s.mode, 1.0).ok) all_tpl_ok = false;
                }
            }
        }
        auto p_rom = instantiate_studio_template("tpl_period_romance_9x16");
        auto p_sci = instantiate_studio_template("tpl_scifi_noir_16x9");
        auto p_3d = instantiate_studio_template("tpl_stage3d_blocking_16x9");
        const bool tpl_extras_ok =
            p_rom.has_value() && p_rom->extra_fields.contains("stage3d") && !p_rom->subtitles.empty() &&
            p_sci.has_value() && p_sci->extra_fields.contains("stage3d") && !p_sci->subtitles.empty() &&
            p_3d.has_value() && p_3d->extra_fields.contains("stage3d") && !p_3d->canvas.nodes.empty();
        StudioProject zip_proj = *instantiate_studio_template("tpl_short_drama_9x16", "ZipBundleTest");
        const std::string z_asset_file = directcut::path_to_utf8(tmp_dir / "zip_src_card.png");
        {
            std::ofstream zf(directcut::utf8_to_path(z_asset_file), std::ios::binary);
            zf << "PNG_ZIP_ASSET_BYTES_12345";
        }
        StudioAsset za;
        za.id = "zip_card_1";
        za.kind = AssetKind::Character;
        za.name = "ZipCard";
        za.file_path = z_asset_file;
        zip_proj.assets.push_back(za);

        const std::string zip_path = directcut::path_to_utf8(tmp_dir / "portable_bundle.dstudio.zip");
        const std::string extract_dir = directcut::path_to_utf8(tmp_dir / "portable_extracted");
        std::string z_err;
        const bool exp_ok = export_portable_studio_zip(zip_proj, zip_path, false, z_err);
        StudioProject imported;
        std::string imported_dstudio;
        std::string imp_err;
        const bool imp_ok = exp_ok && import_portable_studio_zip(zip_path, extract_dir, imported, imported_dstudio, imp_err);
        tr.check("templates.builtin_27_and_portable_zip_roundtrip",
                 all_tpl_ok && tpl_extras_ok && exp_ok && imp_ok &&
                 imported.shots.size() == 3 && imported.assets.size() == 1 &&
                 imported.extra_fields.contains("stage3d") &&
                 fs::exists(directcut::utf8_to_path(imported.assets[0].file_path)),
                 z_err + " " + imp_err);
    }

    // 11. Performance caches & Tela acceleration compiler flags
    {
        const std::string cpath = directcut::path_to_utf8(tmp_dir / "cache_test.bin");
        {
            std::ofstream cf(directcut::utf8_to_path(cpath), std::ios::binary);
            cf << "INITIAL_PAYLOAD_AAA";
        }
        const std::string h1 = sha256_file_hex(cpath);
        const std::string h2 = sha256_file_hex(cpath);
        {
            std::ofstream cf(directcut::utf8_to_path(cpath), std::ios::binary);
            cf << "MODIFIED_PAYLOAD_BBBBBBB";
        }
        const std::string h3 = sha256_file_hex(cpath);
        TelaRuntime cache_rt;
        const bool has_tela = !resolve_tela_executable().empty();
        const auto d1 = cache_rt.run_doctor(false);
        const auto t_doc0 = std::chrono::steady_clock::now();
        const auto d2 = cache_rt.run_doctor(false);
        const double doc_cached_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t_doc0).count();
        const bool doctor_ok = has_tela
            ? (d1.ok && d2.ok && doc_cached_ms < 50.0)
            : (!d1.ok && d1.error_code == "ENGINE_NOT_CONFIGURED" && d2.error_code == "ENGINE_NOT_CONFIGURED");
        tr.check("perf.sha256_and_doctor_cache_hit_and_invalidation",
                 !h1.empty() && h1 == h2 && h3 != h1 && doctor_ok,
                 "doc_cached_ms=" + std::to_string(doc_cached_ms));

        TelaConfig pcfg;
        StudioShot pshot;
        pshot.mode = ShotMode::T2VA;
        pshot.spark = true;
        pshot.prompt = "Bright sunlit coastal highway";
        const auto auto_args = build_tela_render_args(pshot, QualityTier::Draft, pcfg, "fast.mp4", {});
        const auto low_args = build_tela_render_args(pshot, QualityTier::Draft, pcfg, "low.mp4", {}, "6gb");
        StudioShot img_shot;
        img_shot.mode = ShotMode::Image;
        img_shot.image_model = "ideogram_4_6";
        img_shot.prompt = "Sunlit portrait";
        const auto img_args = build_tela_render_args(img_shot, QualityTier::Draft, pcfg, "fast.png", {});
        const auto img_srv = build_serve_payload_safe(img_shot, false);
        tr.check("perf.cuda_graph_and_serve_payload_deload_guard",
                 contains_arg(auto_args, "--cuda-graph") &&
                 contains_arg(auto_args, "--spark-reblock-reuse") &&
                 contains_arg(auto_args, "--preload-codecs") &&
                 !contains_arg(low_args, "--preload-codecs") &&
                 contains_arg(img_args, "--cuda-graph") &&
                 img_srv.ok && !img_srv.payload.contains("upscaler"));
    }

    // 12. Native BYOA Infinite Canvas DAG, Drama Workflow, Voiceover, Lip-Sync DryRun & Subtitled Rough Cut
    {
        const auto ws_byoa = tmp_dir / "byoa_ws";
        StudioMcpEngine byoa_eng(directcut::path_to_utf8(ws_byoa));
        auto parse_ok_text = [](const nlohmann::json& res) {
            return nlohmann::json::parse(res.at("content").at(0).at("text").get<std::string>());
        };

        const auto wf = byoa_eng.call_tool("build_drama_workflow", {
            {"projectName", "BYOA_Drama_Test"},
            {"aspectRatio", "9:16"},
            {"resolution", "544p"},
            {"resetProject", true},
            {"characters", nlohmann::json::array({
                {{"name", "Heroine"}, {"prompt", "Bright natural daylight portrait of young detective, crisp face."}}
            })},
            {"shots", nlohmann::json::array({
                {{"code", "S01"}, {"title", "Opening"}, {"mode", "ref2va"}, {"durationSec", 2.0}, {"speaker", "Heroine"}, {"dialogue", "雨停之前，证据必须找到。"}, {"prompt", "Heroine walks out onto bright rooftop balcony in wind."}, {"refNames", nlohmann::json::array({"Heroine"})}},
                {{"code", "S02"}, {"title", "Reveal"}, {"mode", "t2va"}, {"durationSec", 2.0}, {"speaker", "Heroine"}, {"dialogue", "原来线索一直在这里。"}, {"prompt", "Close-up of silver key glinting in morning sunlight."}}
            })},
            {"autoGenerateSubtitles", true}
        });
        const auto wf_j = parse_ok_text(wf);
        const std::string s1_id = wf_j["createdShotIds"][0].get<std::string>();

        const auto g1 = parse_ok_text(byoa_eng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const int64_t rev1 = g1["revision"].get<int64_t>();
        const auto m_bad = byoa_eng.call_tool("mutate_canvas_graph", {
            {"expectedRevision", rev1 + 99},
            {"autoLayout", true}
        });
        const auto m_ok = byoa_eng.call_tool("mutate_canvas_graph", {
            {"expectedRevision", rev1},
            {"addNodes", nlohmann::json::array({
                {{"id", "note_dir"}, {"kind", "script"}, {"label", "Director Note"}, {"x", 80}, {"y", 420}}
            })}
        });
        const auto m_ok_j = parse_ok_text(m_ok);
        tr.check("byoa.canvas_dag_optimistic_lock_and_sync",
                 !wf.value("isError", true) &&
                 wf_j["shotCount"] == 2 &&
                 g1["nodes"].size() >= 4 &&
                 m_bad.value("isError", false) == true &&
                 m_ok_j["revision"].get<int64_t>() == rev1 + 1);

        const std::string srt_out = directcut::path_to_utf8(ws_byoa / "deliver" / "byoa_test.srt");
        const auto sub_gen = parse_ok_text(byoa_eng.call_tool("manage_subtitles", {{"action", "auto_from_shots"}}));
        const auto sub_exp = parse_ok_text(byoa_eng.call_tool("manage_subtitles", {{"action", "export_srt"}, {"srtPath", srt_out}}));
        byoa_eng.call_tool("manage_subtitles", {{"action", "clear"}});
        const auto sub_imp = parse_ok_text(byoa_eng.call_tool("manage_subtitles", {{"action", "import_srt"}, {"srtPath", srt_out}}));
        tr.check("byoa.drama_workflow_subtitles_and_srt_roundtrip",
                 sub_gen["cueCount"] == 2 &&
                 fs::exists(directcut::utf8_to_path(srt_out)) &&
                 sub_exp["srtText"].get<std::string>().find("00:00:") != std::string::npos &&
                 sub_imp["cueCount"] == 2);

        const auto vo = byoa_eng.call_tool("synthesize_voiceover", {
            {"text", "雨停之前，证据必须找到。"},
            {"speaker", "Heroine"},
            {"engine", "sapi"},
            {"shotId", s1_id},
            {"bindToShot", true},
            {"updateSubtitle", true}
        });
        const auto vo_j = parse_ok_text(vo);
        const auto ls = byoa_eng.call_tool("apply_lip_sync", {
            {"shotId", s1_id},
            {"dryRun", true},
            {"alignFramesToAudio", true}
        });
        const auto ls_j = parse_ok_text(ls);

        // Generate a quick synthetic MP4 via bundled ffmpeg to test multimodal includeImage + burned-in subtitle rough cut
        const std::string sample_clip = directcut::path_to_utf8(ws_byoa / "sample_s01.mp4");
        const ProcessRunResult mk_vid = run_external_process(
            resolve_ffmpeg_executable(),
            {"-y", "-f", "lavfi", "-i", "color=c=#224466:s=320x544:d=1.2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1.2", "-c:v", "libopenh264", "-c:a", "aac", "-shortest", sample_clip},
            {}, {}, 30, nullptr);
        const auto insp = byoa_eng.call_tool("inspect_asset_frame", {
            {"path", sample_clip},
            {"includeImage", true},
            {"maxImageWidth", 256}
        });
        const auto insp_j = parse_ok_text(insp);
        byoa_eng.call_tool("manage_takes", {
            {"shotId", s1_id},
            {"action", "add"},
            {"take", {{"outputPath", sample_clip}, {"tier", "draft"}, {"width", 320}, {"height", 544}, {"durationSec", 1.2}}}
        });
        const std::string sub_mp4 = directcut::path_to_utf8(ws_byoa / "deliver" / "byoa_subtitled.mp4");
        const auto rc = byoa_eng.call_tool("export_rough_cut", {
            {"outPath", sub_mp4},
            {"width", 320},
            {"height", 544},
            {"burnSubtitles", true},
            {"embedSubtitles", true}
        });
        const auto rc_j = parse_ok_text(rc);

        const std::string rc_detail =
            "vo_err=" + std::to_string(vo.value("isError", true)) +
            " ls_err=" + std::to_string(ls.value("isError", true)) +
            " ls_args=" + ls_j.value("compiledTelaArgs", nlohmann::json::array()).dump() +
            " mk_rc=" + std::to_string(mk_vid.exit_code) +
            " insp_cnt=" + std::to_string(insp.at("content").size()) +
            " rc=" + rc.dump();
        tr.check("byoa.voiceover_lipsync_dryrun_and_multimodal_frame_b64",
                 !vo.value("isError", true) && vo_j["ok"] == true &&
                 fs::exists(directcut::utf8_to_path(vo_j["outputPath"].get<std::string>())) &&
                 ls_j["ok"] == true && ls_j["dryRun"] == true &&
                 contains_arg(ls_j["compiledTelaArgs"].get<std::vector<std::string>>(), "--audio") &&
                 mk_vid.exit_code == 0 &&
                 insp.at("content").size() == 2 &&
                 insp.at("content").at(1).value("type", "") == "image" &&
                 !insp.at("content").at(1).value("data", "").empty() &&
                 insp_j["imageAttached"] == true &&
                 rc_j["ok"] == true && rc_j["burnedSubtitles"] == true &&
                 fs::exists(directcut::utf8_to_path(sub_mp4)),
                 rc_detail);
    }

    // 37. v0.5.23 serve per-request dynamic LoRA switching (video & image) + default dedup + --spectral guard
    {
        auto array_has = [](const nlohmann::json& arr, const std::string& exact) {
            if (!arr.is_array()) return false;
            for (const auto& item : arr) {
                if (item.is_string() && item.get<std::string>() == exact) return true;
            }
            return false;
        };
        auto array_has_prefix = [](const nlohmann::json& arr, const std::string& prefix) {
            if (!arr.is_array()) return false;
            for (const auto& item : arr) {
                if (item.is_string() && item.get<std::string>().rfind(prefix, 0) == 0) return true;
            }
            return false;
        };

        StudioShot v_custom;
        v_custom.id = "shot_v_lora";
        v_custom.mode = ShotMode::T2VA;
        v_custom.prompt = "Sunlit courtyard martial arts rehearsal.";
        v_custom.width = 960;
        v_custom.height = 544;
        v_custom.frames = 39;
        v_custom.steps = 4;
        v_custom.lora_path = "/mock/models/loras/Motion_Repair_V2.safetensors";
        v_custom.lora_strength = 0.55;
        const auto sp_v_custom = build_serve_payload_safe(v_custom, false);

        StudioShot v_dup = v_custom;
        v_dup.lora_path = "/mock/models/loras/minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors";
        v_dup.lora_strength = 1.0;
        const auto sp_v_dup = build_serve_payload_safe(v_dup, false);

        StudioShot i_custom;
        i_custom.id = "shot_i_lora";
        i_custom.mode = ShotMode::Image;
        i_custom.image_model = "ideogram_4_6";
        i_custom.prompt = "Golden hour sunlit portrait studio.";
        i_custom.width = 1024;
        i_custom.height = 1024;
        i_custom.lora_path = "/mock/models/loras/custom_portrait_style.safetensors";
        i_custom.lora_strength = 0.65;
        const auto sp_i_custom = build_serve_payload_safe(i_custom, false);

        StudioShot i_dup = i_custom;
        i_dup.lora_path = "/mock/models/loras/ID46dev_NB3_000001400.safetensors";
        const auto sp_i_dup = build_serve_payload_safe(i_dup, false);

        const auto sp_guard = build_serve_payload_safe(v_custom, true);
        TelaConfig cfg_no_spec;
        const auto cli_args = build_tela_render_args(v_custom, QualityTier::Draft, cfg_no_spec, "out_v37.mp4", {});

        const nlohmann::json& v_opts = sp_v_custom.payload.contains("options") ? sp_v_custom.payload.at("options") : nlohmann::json::array();
        const nlohmann::json& v_dup_opts = sp_v_dup.payload.contains("options") ? sp_v_dup.payload.at("options") : nlohmann::json::array();
        const nlohmann::json& i_opts = sp_i_custom.payload.contains("options") ? sp_i_custom.payload.at("options") : nlohmann::json::array();
        const nlohmann::json& i_dup_opts = sp_i_dup.payload.contains("options") ? sp_i_dup.payload.at("options") : nlohmann::json::array();

        const bool ok_37 =
            sp_v_custom.ok &&
            array_has(v_opts, "lora=Motion_Repair_V2.safetensors:0.55") &&
            !array_has_prefix(v_opts, "spectral") &&
            !sp_v_custom.payload.contains("upscaler") &&
            sp_v_dup.ok &&
            !array_has_prefix(v_dup_opts, "lora=") &&
            sp_i_custom.ok &&
            array_has(i_opts, "lora=custom_portrait_style.safetensors:0.65") &&
            sp_i_dup.ok &&
            !sp_i_dup.payload.contains("options") &&
            !i_dup_opts.contains("lora=") &&
            !sp_guard.ok &&
            !contains_arg(cli_args, "--spectral");

        tr.check("perf.v0523_serve_per_request_lora_and_no_spectral",
                 ok_37,
                 "v_opts=" + v_opts.dump() + " v_dup_opts=" + v_dup_opts.dump() + " i_opts=" + i_opts.dump());
    }

    // 38. 16 templates custom save/import/instantiate + Stage3D presets/capture_to_shot + Short-Drama Adapt + Recent/Share Manifest
    {
        const auto ws_feat = tmp_dir / "features_ws";
        StudioMcpEngine feng(directcut::path_to_utf8(ws_feat));
        auto parse_ok = [](const nlohmann::json& res) {
            return nlohmann::json::parse(res.at("content").at(0).at("text").get<std::string>());
        };

        // Custom template save -> export -> delete -> import -> instantiate (fresh UUIDs)
        feng.call_tool("new_studio_project", {{"templateId", "tpl_period_romance_9x16"}, {"name", "OriginalRomance"}});
        const std::string orig_proj_id = feng.snapshot_project().id;
        const std::string orig_shot_id = feng.snapshot_project().shots[0].id;
        const auto tpl_save = parse_ok(feng.call_tool("manage_templates", {
            {"action", "save_current"},
            {"name", "My Custom Romance"},
            {"category", "short-drama"},
            {"badge", "自研"}
        }));
        const std::string custom_id = tpl_save["template"]["id"].get<std::string>();
        const std::string custom_file = tpl_save["filePath"].get<std::string>();
        const auto tpl_list = parse_ok(feng.call_tool("manage_templates", {{"action", "list"}}));
        const auto tpl_exp = parse_ok(feng.call_tool("manage_templates", {{"action", "export_json"}, {"templateId", custom_id}}));
        const auto tpl_del = parse_ok(feng.call_tool("manage_templates", {{"action", "delete"}, {"templateId", custom_id}}));
        const auto tpl_imp = parse_ok(feng.call_tool("manage_templates", {
            {"action", "import_json"},
            {"templateJson", tpl_exp["templateJson"].get<std::string>()}
        }));
        const std::string reimp_id = tpl_imp["template"]["id"].get<std::string>();
        const auto tpl_inst = parse_ok(feng.call_tool("manage_templates", {
            {"action", "instantiate"},
            {"templateId", reimp_id},
            {"projectName", "ClonedRomance"}
        }));
        const auto cloned_proj = feng.snapshot_project();
        tr.check("features.templates_custom_roundtrip_and_fresh_uuids",
                 tpl_save["ok"] == true &&
                 tpl_list["builtinCount"] == 27 &&
                 tpl_list["customCount"] == 1 &&
                 tpl_del["ok"] == true &&
                 !fs::exists(directcut::utf8_to_path(custom_file)) &&
                 tpl_inst["ok"] == true &&
                 cloned_proj.id != orig_proj_id &&
                 cloned_proj.shots[0].id != orig_shot_id &&
                 !cloned_proj.canvas.nodes.empty(),
                 "save=" + tpl_save.dump() + " list=" + tpl_list.dump() + " inst=" + tpl_inst.dump());

        // Stage3D 6 presets + update + capture_to_shot
        bool all_3d_presets = true;
        for (const auto* pid : {"cyber_alley", "orbital_station", "tang_courtyard", "studio_portrait", "rooftop_noir", "kpop_runway"}) {
            const auto r = feng.call_tool("manage_stage3d", {{"action", "load_preset"}, {"presetId", pid}});
            if (r.value("isError", true)) all_3d_presets = false;
        }
        const std::string cap_png = directcut::path_to_utf8(ws_feat / "stage3d_cap.png");
        const ProcessRunResult mk_png = run_external_process(
            resolve_ffmpeg_executable(),
            {"-y", "-f", "lavfi", "-i", "color=c=#336699:s=320x180:d=0.1", "-frames:v", "1", cap_png},
            {}, {}, 20, nullptr);
        const auto cap_res = parse_ok(feng.call_tool("manage_stage3d", {
            {"action", "capture_to_shot"},
            {"presetId", "orbital_station"},
            {"cameraId", "cam_master"},
            {"createNewShot", true},
            {"capturedImagePath", cap_png}
        }));
        const std::string cap_shot_id = cap_res.value("shotId", "");
        const std::string cap_asset_id = cap_res.value("assetId", "");
        const StudioProject cap_proj = feng.snapshot_project();
        const auto* cap_shot = cap_proj.find_shot(cap_shot_id);
        tr.check("features.stage3d_6_presets_and_capture_to_shot",
                 all_3d_presets &&
                 mk_png.exit_code == 0 &&
                 cap_res.value("ok", false) == true &&
                 !cap_asset_id.empty() &&
                 cap_shot != nullptr &&
                 cap_shot->first_frame_asset_id == cap_asset_id &&
                 cap_shot->mode == ShotMode::I2VA,
                 "mk_rc=" + std::to_string(mk_png.exit_code) + " cap_res=" + cap_res.dump());

        StudioProject bad_canvas_proj = StudioProject::make_default("CanvasAuditBad");
        bad_canvas_proj.target_width = 544;
        bad_canvas_proj.target_height = 960;
        StudioAsset missing_media;
        missing_media.id = "asset_missing_media";
        missing_media.file_path = "Z:/directcut_missing/canvas_preflight.png";
        bad_canvas_proj.assets.push_back(missing_media);
        StudioShot bad_shot;
        bad_shot.id = "shot_bad";
        bad_shot.mode = ShotMode::Ref2VA;
        bad_shot.prompt = "Reference shot";
        bad_shot.width = 1280;
        bad_shot.height = 720;
        bad_shot.frames = 73;
        bad_shot.fps = 24.0;
        bad_shot.refs.push_back({"asset_deleted", "ref", "match", 1.0});
        bad_shot.first_frame_asset_id = missing_media.id;
        bad_canvas_proj.shots.push_back(bad_shot);
        bad_canvas_proj.canvas.nodes.push_back({"node_shot_bad", "shot", bad_shot.id, "Bad", 0, 0, 280, 360, nlohmann::json::object()});
        bad_canvas_proj.canvas.edges.push_back({"edge_dangling", "node_deleted", "node_shot_bad", "ref"});
        const auto bad_canvas_audit = audit_canvas_project(bad_canvas_proj);
        std::set<std::string> bad_canvas_codes;
        for (const auto& finding : bad_canvas_audit["findings"]) bad_canvas_codes.insert(finding.value("code", ""));
        tr.check("features.canvas_preflight_findings",
                 bad_canvas_codes.count("missing_reference") == 1 &&
                 bad_canvas_codes.count("dangling_edge") == 1 &&
                 bad_canvas_codes.count("aspect_ratio_mismatch") == 1 &&
                 bad_canvas_codes.count("media_missing") == 1 &&
                 bad_canvas_audit["errorCount"] == 3 &&
                 bad_canvas_audit["warningCount"] == 1,
                 bad_canvas_audit.dump());

        StudioProject good_canvas_proj = StudioProject::make_default("CanvasAuditGood");
        good_canvas_proj.target_width = 544;
        good_canvas_proj.target_height = 960;
        StudioShot main_shot;
        main_shot.id = "shot_main";
        main_shot.mode = ShotMode::T2VA;
        main_shot.prompt = "Main branch";
        main_shot.width = 544;
        main_shot.height = 960;
        main_shot.frames = 73;
        main_shot.fps = 24.0;
        good_canvas_proj.shots.push_back(main_shot);
        good_canvas_proj.canvas.nodes.push_back({"node_main", "shot", main_shot.id, "Main", 0, 0, 280, 360, nlohmann::json::object()});
        StudioShot alt_shot = main_shot;
        alt_shot.id = "shot_alt";
        alt_shot.frames = 240;
        good_canvas_proj.shots.push_back(alt_shot);
        good_canvas_proj.canvas.nodes.push_back({"node_alt", "shot", alt_shot.id, "Alt", 0, 500, 280, 360, {{"isAltBranch", true}}});
        const auto good_canvas_audit = audit_canvas_project(good_canvas_proj);
        tr.check("features.canvas_preflight_main_branch_duration",
                 good_canvas_audit["errorCount"] == 0 &&
                 std::abs(good_canvas_audit["mainDurationSec"].get<double>() - 73.0 / 24.0) < 0.000001,
                 good_canvas_audit.dump());

        const std::string type_video = directcut::path_to_utf8(ws_feat / "reference_type_video.mp4");
        const std::string type_audio = directcut::path_to_utf8(ws_feat / "reference_type_audio.wav");
        const auto type_video_rc = run_external_process(
            resolve_ffmpeg_executable(),
            {"-y", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=24:duration=0.2", "-c:v", "mpeg4", "-q:v", "2", "-pix_fmt", "yuv420p", type_video},
            {}, {}, 20, nullptr);
        const auto type_audio_rc = run_external_process(
            resolve_ffmpeg_executable(),
            {"-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.2,aformat=channel_layouts=stereo", "-c:a", "pcm_s16le", type_audio},
            {}, {}, 20, nullptr);
        StudioProject type_project = StudioProject::make_default("ReferenceMediaTypes");
        StudioAsset type_image_asset; type_image_asset.id = "type_image"; type_image_asset.file_path = cap_png;
        StudioAsset type_video_asset; type_video_asset.id = "type_video"; type_video_asset.file_path = type_video;
        StudioAsset type_audio_asset; type_audio_asset.id = "type_audio"; type_audio_asset.file_path = type_audio;
        type_project.assets = {type_image_asset, type_video_asset, type_audio_asset};
        auto add_type_shot = [&](const std::string& id, ShotMode mode, const std::string& asset_id, bool motion) {
            StudioShot shot; shot.id = id; shot.mode = mode; shot.prompt = "Validate reference type before render";
            if (motion) shot.motion_video_asset_id = asset_id;
            else shot.first_frame_asset_id = asset_id;
            type_project.shots.push_back(shot);
            type_project.canvas.nodes.push_back({"node_" + id, "shot", id, id, 0, 0, 280, 360, nlohmann::json::object()});
        };
        add_type_shot("bad_first_video", ShotMode::I2VA, type_video_asset.id, false);
        add_type_shot("bad_motion_image", ShotMode::Motion2VA, type_image_asset.id, true);
        add_type_shot("bad_motion_audio", ShotMode::Motion2VA, type_audio_asset.id, true);
        add_type_shot("good_first_image", ShotMode::I2VA, type_image_asset.id, false);
        const auto bad_types = audit_canvas_project(type_project, {}, true);
        const auto type_error_count = std::count_if(bad_types["findings"].begin(), bad_types["findings"].end(), [](const auto& finding) {
            return finding.value("code", "") == "incompatible_reference_type";
        });
        const bool good_first_clean = std::none_of(bad_types["findings"].begin(), bad_types["findings"].end(), [](const auto& finding) {
            return finding.value("shotId", "") == "good_first_image" && finding.value("code", "") == "incompatible_reference_type";
        });
        tr.check("features.reference_media_type_preflight",
                 type_video_rc.exit_code == 0 && type_audio_rc.exit_code == 0 &&
                 type_error_count == 3 && good_first_clean,
                 bad_types.dump() + " video_rc=" + std::to_string(type_video_rc.exit_code) + ":" + type_video_rc.output +
                 " audio_rc=" + std::to_string(type_audio_rc.exit_code) + ":" + type_audio_rc.output);

        auto history_bible = nlohmann::json({
            {"kind", "history"}, {"title", "History Test"}, {"targetDurationSec", 60},
            {"musicCulture", "jawa"}, {"requirePilotApproval", true},
            {"aiDisclosure", "AI illustration; dramatized dialogue; approximate procedural music"},
            {"sources", nlohmann::json::array({{{"id", "src1"}, {"title", "Archive"}, {"url", "https://example.org/archive"}}})},
            {"claims", nlohmann::json::array({{{"id", "c1"}, {"text", "Dated event"}, {"sourceIds", nlohmann::json::array({"src1"})}}})},
            {"scenes", nlohmann::json::array({
                {{"id", "h1"}, {"kind", "narration"}, {"role", "hook"}, {"title", "Hook"}, {"text", "A ship strikes the reef"}, {"visualPrompt", "Ship hits reef in first second"}, {"mood", "storm"}},
                {{"id", "i1"}, {"kind", "dialogue"}, {"role", "introduction"}, {"title", "Captain"}, {"text", "We sail home"}, {"speaker", "Captain"}, {"characters", nlohmann::json::array({"Captain"})}, {"mood", "calm"}},
                {{"id", "e1"}, {"kind", "silence"}, {"role", "effect"}, {"title", "Aftermath"}, {"text", "Dawn"}, {"mood", "lament"}}
            })}
        });
        const auto history_good = audit_history_film(history_bible, false);
        const auto history_schedule = build_history_schedule(history_bible);
        auto history_missing = history_bible;
        history_missing["sources"] = nlohmann::json::array();
        const auto history_bad = audit_history_film(history_missing, true);
        tr.check("features.history_film_sources_schedule_and_pilot",
                 history_good.errorCount == 0 && history_bad.errorCount >= 2 &&
                 history_schedule["scenes"].size() == 3 &&
                 history_schedule["totalDurationSec"].get<double>() >= 60.0 &&
                 history_schedule["totalDurationSec"].get<double>() <= 600.0 &&
                 history_schedule["scenes"][1]["duckRatio"].get<double>() == 5.0 &&
                 score_pilot_dialogue("We sail home", "we sail home") >= 0.99,
                 history_schedule.dump() + history_bad.dump().dump());

        const auto history_example = history_film_example_bible();
        tr.check("features.history_film_shared_example",
                 history_example["targetDurationSec"] == 120 && history_example["scenes"].size() == 6 &&
                 history_example["scenes"][0]["id"] == "H1" && history_example["scenes"][5]["id"] == "L1" &&
                 history_example["claims"][0]["sourceIds"][0] == "folk-reference" &&
                 history_example["sources"][0]["url"] == "https://id.wikipedia.org/wiki/Malin_Kundang",
                 history_example.dump());

        auto history_no_intro = history_bible;
        history_no_intro["scenes"].erase(1);
        history_no_intro["scenes"][1]["characters"] = nlohmann::json::array({"Captain"});
        history_no_intro["targetDurationSec"] = 601;
        const auto history_bad_structure = audit_history_film(history_no_intro, false);
        tr.check("features.history_film_causality_and_duration",
                 history_bad_structure.errorCount >= 2,
                 history_bad_structure.dump().dump());

        StudioShot pilot_shot;
        ShotTake pilot_take;
        pilot_take.output_path = "Z:/directcut_missing/pilot.mp4";
        std::string pilot_error;
        const bool pilot_bad_media = !validate_pilot_take(pilot_shot, pilot_take, "We sail home", "We sail home", true, pilot_error);
        pilot_take.output_path = type_video;
        std::string pilot_dialogue_error;
        const bool pilot_bad_dialogue = !validate_pilot_take(pilot_shot, pilot_take, "We sail home", "a different voyage", true, pilot_dialogue_error);
        std::string pilot_valid_error;
        const bool pilot_valid = validate_pilot_take(pilot_shot, pilot_take, "We sail home", "we sail home", true, pilot_valid_error);
        tr.check("features.history_film_pilot_media_gate",
                 pilot_bad_media && pilot_error.find("PILOT_MEDIA_INVALID") != std::string::npos &&
                 pilot_bad_dialogue && pilot_dialogue_error.find("PILOT_DIALOGUE_MISMATCH") != std::string::npos &&
                 pilot_valid,
                 pilot_error + " / " + pilot_dialogue_error + " / " + pilot_valid_error);

        StudioMcpEngine hist(directcut::path_to_utf8(ws_feat / "history_mcp"));
        const auto hist_empty = parse_ok(hist.call_tool("manage_history_film", {{"action", "status"}}));
        const auto hist_bad = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "upsert_bible"}, {"confirmApply", true}, {"bible", history_missing}
        }));
        auto hist_forged_bible = history_bible;
        hist_forged_bible["pilotApproval"] = {{"approved", true}, {"shotId", "forged"}, {"takeId", "forged"}, {"outputPath", type_video}};
        const auto hist_forged_upsert = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "upsert_bible"}, {"confirmApply", true}, {"bible", hist_forged_bible}
        }));
        const auto hist_after_forged = parse_ok(hist.call_tool("manage_history_film", {{"action", "audit"}, {"requirePilot", true}}));
        const auto hist_bad_template = parse_ok(hist.call_tool("manage_templates", {
            {"action", "instantiate"}, {"templateId", "tpl_history_film_21x9"},
            {"workflowInputs", {{"bibleJson", "{broken"}, {"targetDurationSec", 60}, {"musicCulture", "jawa"}}}
        }));
        const auto hist_before_template = hist.snapshot_project();
        const auto hist_template = parse_ok(hist.call_tool("manage_templates", {
            {"action", "instantiate"}, {"templateId", "tpl_history_film_21x9"},
            {"workflowInputs", {{"bibleJson", history_bible.dump()}, {"targetDurationSec", 60}, {"musicCulture", "jawa"}, {"requirePilotApproval", true}}}
        }));
        const auto hist_gate = hist.call_tool("batch_render_shots", {{"dryRun", false}});
        const auto hist_shots = parse_ok(hist.call_tool("list_shots", {}));
        std::string hist_pilot_shot;
        for (const auto& shot : hist_shots["shots"]) {
            if (shot.value("dialogue", "") == "We sail home") hist_pilot_shot = shot.value("id", "");
        }
        const auto hist_take = parse_ok(hist.call_tool("manage_takes", {
            {"shotId", hist_pilot_shot}, {"action", "add"},
            {"take", {{"id", "history-pilot-real"}, {"outputPath", type_video}, {"durationSec", 0.2}, {"hasAudio", true}}}
        }));
        const auto hist_without_transcript = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "approve_pilot"}, {"shotId", hist_pilot_shot}, {"takeId", "history-pilot-real"}, {"approved", true}
        }));
        const auto hist_bad_dialogue = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "approve_pilot"}, {"shotId", hist_pilot_shot}, {"takeId", "history-pilot-real"},
            {"approved", true}, {"transcript", "an unrelated sentence"}
        }));
        const auto hist_approval = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "approve_pilot"}, {"shotId", hist_pilot_shot}, {"takeId", "history-pilot-real"},
            {"approved", true}, {"transcript", "We sail home"}, {"actualCostUsd", 0.12}
        }));
        const auto hist_audit = parse_ok(hist.call_tool("manage_history_film", {{"action", "audit"}, {"requirePilot", true}}));
        const auto hist_music = parse_ok(hist.call_tool("manage_history_film", {{"action", "music"}}));
        tr.check("features.history_film_mcp_template_transaction_and_pilot",
                 hist_empty["historyFilm"].empty() && hist_bad["error"] == "MISSING_FACT_SOURCE" &&
                 hist_forged_upsert["ok"] == true && hist_after_forged["errorCount"] > 0 &&
                 hist_bad_template["ok"] == false && hist_before_template.shots.empty() &&
                 hist_template["ok"] == true && hist_template["shotCount"] == 3 &&
                 hist_gate.value("isError", false) && hist_gate.dump().find("PILOT_APPROVAL_REQUIRED") != std::string::npos &&
                 !hist_pilot_shot.empty() && hist_take["ok"] == true &&
                 hist_without_transcript["error"].get<std::string>().find("PILOT_DIALOGUE_REQUIRED") != std::string::npos &&
                 hist_bad_dialogue["error"].get<std::string>().find("PILOT_DIALOGUE_MISMATCH") != std::string::npos &&
                 hist_approval["pilotApproval"]["approved"] == true &&
                 hist_approval["pilotApproval"]["actualCostUsd"] == 0.12 &&
                 hist_audit["errorCount"] == 0 && hist_music["musicCulture"] == "jawa" &&
                 hist.snapshot_project().extra_fields["historySchedule"]["totalDurationSec"] == 60.0,
                 "bad=" + hist_bad.dump() + " template=" + hist_template.dump() + " gate=" + hist_gate.dump() +
                 " approval=" + hist_approval.dump() + " audit=" + hist_audit.dump());

        double history_timeline_duration = 0.0;
        for (const auto& shot : hist_template["project"]["shots"]) {
            history_timeline_duration += shot["frames"].get<double>() / shot["fps"].get<double>();
        }
        tr.check("features.history_film_long_silence_real_timeline_duration",
                 std::abs(history_timeline_duration - 60.0) <= 1.0 / 24.0,
                 "timelineSec=" + std::to_string(history_timeline_duration));

        const auto hist_music_record = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "music"}, {"confirmApply", true},
            {"record", {{"outputPath", type_audio}, {"culture", "jawa"}, {"durationSec", 0.2},
                        {"eventCount", 3}, {"peak", 0.78}, {"sampleRate", 48000}, {"channels", 2}}}
        }));
        const auto hist_music_status = parse_ok(hist.call_tool("manage_history_film", {{"action", "status"}}));
        const auto hist_music_record_audit = parse_ok(hist.call_tool("manage_history_film", {{"action", "audit"}, {"requirePilot", true}}));
        tr.check("features.history_film_music_record_persists_and_keeps_pilot",
                 hist_music_record["ok"] == true &&
                 hist_music_status["historyMusic"]["outputPath"] == type_audio &&
                 hist_music_status["historyMusic"]["eventCount"] == 3 &&
                 hist_music_record_audit["errorCount"] == 0 &&
                 hist.snapshot_project().extra_fields["historyMusic"]["outputPath"] == type_audio,
                 hist_music_record.dump() + " status=" + hist_music_status.dump());

        const fs::path history_autosave_path = ws_feat / "history_mcp" / "studio-autosave.dstudio";
        const bool history_autosave_primed = hist.flush_autosave_now();
        const auto history_readonly_mtime = fs::last_write_time(history_autosave_path);
        (void)parse_ok(hist.call_tool("manage_history_film", {}));
        (void)parse_ok(hist.call_tool("manage_history_film", {{"action", "status"}}));
        (void)parse_ok(hist.call_tool("manage_history_film", {{"action", "audit"}}));
        (void)parse_ok(hist.call_tool("manage_history_film", {{"action", "plan"}}));
        (void)parse_ok(hist.call_tool("manage_history_film", {{"action", "music"}}));
        std::this_thread::sleep_for(std::chrono::milliseconds(650));
        const auto history_after_readonly_mtime = fs::last_write_time(history_autosave_path);
        const auto hist_music_rewrite = parse_ok(hist.call_tool("manage_history_film", {
            {"action", "music"}, {"confirmApply", true},
            {"record", {{"outputPath", type_audio}, {"culture", "jawa"}, {"durationSec", 0.2},
                        {"eventCount", 3}, {"peak", 0.78}, {"sampleRate", 48000}, {"channels", 2}}}
        }));
        std::this_thread::sleep_for(std::chrono::milliseconds(650));
        const auto history_after_write_mtime = fs::last_write_time(history_autosave_path);
        tr.check("features.history_film_readonly_actions_do_not_autosave",
                 history_autosave_primed && history_readonly_mtime == history_after_readonly_mtime &&
                 hist_music_rewrite["ok"] == true && history_after_write_mtime != history_after_readonly_mtime,
                 "readonly_before=" + std::to_string(history_readonly_mtime.time_since_epoch().count()) +
                 " readonly_after=" + std::to_string(history_after_readonly_mtime.time_since_epoch().count()) +
                 " write_after=" + std::to_string(history_after_write_mtime.time_since_epoch().count()));

        const std::string history_project_path = directcut::path_to_utf8(ws_feat / "history_roundtrip.dstudio");
        const auto history_saved = parse_ok(hist.call_tool("save_studio_project", {{"path", history_project_path}}));
        StudioMcpEngine history_reopened(directcut::path_to_utf8(ws_feat / "history_reopened"));
        const auto history_opened = parse_ok(history_reopened.call_tool("open_studio_project", {{"path", history_project_path}}));
        const auto history_reopened_status = parse_ok(history_reopened.call_tool("manage_history_film", {{"action", "status"}}));
        const auto history_reopened_audit = parse_ok(history_reopened.call_tool("manage_history_film", {{"action", "audit"}, {"requirePilot", true}}));
        tr.check("features.history_film_project_roundtrip",
                 history_saved["ok"] == true && history_opened["ok"] == true &&
                 history_reopened_status["historyFilm"]["pilotApproval"]["approved"] == true &&
                 history_reopened_status["historyMusic"]["outputPath"] == type_audio &&
                 history_reopened_status["historySchedule"]["totalDurationSec"] == 60.0 &&
                 history_reopened_audit["errorCount"] == 0,
                 "save=" + history_saved.dump() + " open=" + history_opened.dump() + " status=" + history_reopened_status.dump());

        const auto script_draft = draft_adapt_script({
            {"sampleId", "sample_rooftop_betrayal"}, {"shotCount", 4}, {"aspectRatio", "9:16"}
        });
        auto script_breakdown = make_script_breakdown(script_draft);
        const auto script_audit = audit_script_breakdown(script_breakdown);
        script_breakdown["acts"][0]["targetDurationSec"] = script_breakdown["acts"][0]["targetDurationSec"].get<double>() - 1.0;
        const auto script_bad_audit = audit_script_breakdown(script_breakdown);
        tr.check("features.script_breakdown_three_tables_and_frame_math",
                 script_audit["errorCount"] == 0 &&
                 script_breakdown["globalBible"]["characters"].size() >= 1 &&
                 script_breakdown["acts"].size() == 3 &&
                 script_breakdown["shots"].size() == 4 &&
                 script_audit["mainDurationSec"].get<double>() > 0.0 &&
                 script_bad_audit["errorCount"].get<int>() >= 1,
                 script_audit.dump() + " bad=" + script_bad_audit.dump());

        const auto before_breakdown_project = feng.snapshot_project();
        const auto mcp_breakdown = parse_ok(feng.call_tool("build_drama_workflow", {
            {"action", "breakdown"}, {"sourceScript", "A rooftop confrontation reveals a missing ledger"}, {"shotCount", 4}
        }));
        const auto after_breakdown_project = feng.snapshot_project();
        const auto no_confirm_text = feng.call_tool("build_drama_workflow", {
            {"action", "build"}, {"breakdown", mcp_breakdown["breakdown"]}, {"resetProject", true}
        });
        const auto mcp_script_build = parse_ok(feng.call_tool("build_drama_workflow", {
            {"action", "build"}, {"breakdown", mcp_breakdown["breakdown"]}, {"confirmApply", true}, {"resetProject", true}
        }));
        const auto built_script_project = feng.snapshot_project();
        (void)feng.call_tool("mutate_canvas_graph", {{"historyAction", "undo"}});
        const auto undone_script_project = feng.snapshot_project();
        tr.check("features.script_breakdown_mcp_dryrun_atomic_build",
                 mcp_breakdown["mutated"] == false &&
                 before_breakdown_project.name == after_breakdown_project.name &&
                 before_breakdown_project.shots.size() == after_breakdown_project.shots.size() &&
                 no_confirm_text.dump().find("confirmApply=true") != std::string::npos &&
                 mcp_script_build["ok"] == true &&
                 built_script_project.extra_fields["scriptBreakdown"]["shots"].size() == 4 &&
                 undone_script_project.name == before_breakdown_project.name &&
                 undone_script_project.shots.size() == before_breakdown_project.shots.size(),
                 "breakdown=" + mcp_breakdown.dump() + " noConfirm=" + no_confirm_text.dump() +
                 " build=" + mcp_script_build.dump() +
                 " before=" + before_breakdown_project.name + "/" + std::to_string(before_breakdown_project.shots.size()) +
                 " after=" + after_breakdown_project.name + "/" + std::to_string(after_breakdown_project.shots.size()) +
                 " undone=" + undone_script_project.name + "/" + std::to_string(undone_script_project.shots.size()));

        // Short-drama offline adaptation: list_samples -> analyze -> draft_script -> build_project
        const auto ad_samples = parse_ok(feng.call_tool("adapt_short_drama", {{"action", "list_samples"}}));
        const auto ad_analyze = parse_ok(feng.call_tool("adapt_short_drama", {
            {"action", "analyze"},
            {"sampleId", "sample_rooftop_betrayal"}
        }));
        const auto ad_draft = parse_ok(feng.call_tool("adapt_short_drama", {
            {"action", "draft_script"},
            {"sampleId", "sample_rooftop_betrayal"},
            {"directionId", "dir_suspense_hook"},
            {"shotCount", 4}
        }));
        const auto ad_build = parse_ok(feng.call_tool("adapt_short_drama", {
            {"action", "build_project"},
            {"projectName", "AdaptedRooftop"},
            {"aspectRatio", ad_draft["aspectRatio"]},
            {"characters", ad_draft["characters"]},
            {"scenes", ad_draft["scenes"]},
            {"shots", ad_draft["shots"]}
        }));
        tr.check("features.adapt_short_drama_offline_pipeline",
                 ad_samples["count"] == 4 &&
                 ad_analyze["causalChain"].size() >= 3 &&
                 ad_analyze["directions"].size() == 3 &&
                 ad_draft["shots"].size() == 4 &&
                 ad_build["ok"] == true &&
                 ad_build["shotCount"] == 4 &&
                 ad_build["subtitleCount"] == 4 &&
                 ad_build["canvasNodes"].get<int>() >= 6);

        // v2.1.0: Template remix + feed sync + providers masked CRUD + series bible wardrobe/revision/export
        const auto rmx = parse_ok(feng.call_tool("manage_templates", {
            {"action", "remix"},
            {"templateId", "tpl_ecommerce_ugc_15s_9x16"},
            {"remixPremise", "Portable solar lantern camping pitch"},
            {"useProviderVlm", false}
        }));
        const fs::path feed_file = ws_feat / "feed_v21.json";
        {
            const auto exp_b = parse_ok(feng.call_tool("manage_templates", {
                {"action", "export_json"},
                {"templateId", "tpl_luxury_product_hero_16x9"}
            }));
            std::ofstream fofs(feed_file, std::ios::binary);
            fofs << nlohmann::json{{"templates", nlohmann::json::array({exp_b["bundle"]})}}.dump(2);
        }
        const auto sync_r = parse_ok(feng.call_tool("manage_templates", {
            {"action", "sync_feed"},
            {"feedUrlOrPath", directcut::path_to_utf8(feed_file)}
        }));
        tr.check("v210.templates_24_remix_and_feed_sync",
                 rmx["ok"] == true && rmx["shotCount"] == 4 && rmx["subtitleCount"] == 4 &&
                 sync_r["ok"] == true && sync_r["importedCount"].get<int>() >= 1);

        const std::unordered_map<std::string, std::string> expected_recipes = {
            {"tpl_ecommerce_ugc_15s_9x16", "ugc_15s"},
            {"tpl_luxury_product_hero_16x9", "product_hero"},
            {"tpl_game_pv_hybrid_16x9", "game_pv"},
            {"tpl_guofeng_motion_comic_16x9", "anime_25d"},
            {"tpl_suspense_hook_duel_9x16", "action_choreography"},
            {"tpl_mv_stage", "music_mv"}
        };
        std::set<std::string> actual_recipes;
        for (const auto& info : list_studio_templates()) {
            if (!info.workflow_recipe.is_null()) actual_recipes.insert(info.workflow_recipe.value("kind", ""));
        }
        const auto wf_bad = parse_ok(feng.call_tool("manage_templates", {
            {"action", "validate_workflow"}, {"templateId", "tpl_luxury_product_hero_16x9"}, {"workflowInputs", nlohmann::json::object()}
        }));
        const auto wf_ugc = parse_ok(feng.call_tool("manage_templates", {
            {"action", "instantiate"}, {"templateId", "tpl_ecommerce_ugc_15s_9x16"},
            {"workflowInputs", {{"productImage", "sample-product.png"}, {"durationSec", 15.0}}}
        }));
        double ugc_duration = 0.0;
        for (const auto& shot : wf_ugc["project"]["shots"]) ugc_duration += shot["frames"].get<double>() / shot["fps"].get<double>();
        tr.check("features.seven_commercial_workflow_recipes",
                 actual_recipes.size() == 7 && list_studio_templates().size() == 27 &&
                 wf_bad["ok"] == false && wf_bad["errors"][0]["code"] == "missing_product_image" &&
                 wf_ugc["ok"] == true && wf_ugc["project"]["workflowRecipe"]["kind"] == "ugc_15s" &&
                 std::abs(ugc_duration - 15.0) <= 1.0 / 24.0,
                 wf_bad.dump() + " ugc=" + wf_ugc.dump());

        // Providers masked storage isolation
        const std::string iso_p = directcut::path_to_utf8(ws_feat / "providers_cli.json");
        const std::string prev_p = test_get_env("DIRECTCUT_PROVIDERS_CONFIG_PATH");
#ifdef _WIN32
        _putenv_s("DIRECTCUT_PROVIDERS_CONFIG_PATH", iso_p.c_str());
#endif
        const std::string raw_secret = "sk-studio-cli-secret-9988";
        const auto pv_up = parse_ok(feng.call_tool("manage_providers", {
            {"action", "upsert"},
            {"provider", {
                {"id", "lan-test"},
                {"name", "LAN Test"},
                {"kind", "openai_compatible"},
                {"baseUrl", "http://127.0.0.1:19876"},
                {"apiKey", raw_secret},
                {"capabilities", {"image", "vlm"}}
            }}
        }));
        const auto pv_ls = feng.call_tool("manage_providers", {{"action", "list"}});
        const std::string pv_txt = pv_ls.dump();
        const auto pv_del = parse_ok(feng.call_tool("manage_providers", {{"action", "delete"}, {"providerId", "lan-test"}}));
        tr.check("v210.providers_masked_crud",
                 pv_up["ok"] == true && pv_up["provider"]["apiKeyMasked"] == "****9988" &&
                 pv_txt.find(raw_secret) == std::string::npos && pv_del["ok"] == true);
#ifdef _WIN32
        _putenv_s("DIRECTCUT_PROVIDERS_CONFIG_PATH", prev_p.c_str());
#endif

        // Series Bible create -> mount -> switch wardrobe -> update revision -> check_sync drift -> export SERIES_BIBLE.md
        const auto sb_c = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "create"},
            {"bibleId", "cli-drama-bible"},
            {"title", "CLI Drama"},
            {"visualStyleLock", "crisp 5400K daylight matte skin"},
            {"characters", nlohmann::json::array({{
                {"id", "lead"},
                {"name", "Lin"},
                {"basePrompt", "East Asian woman"},
                {"wardrobes", nlohmann::json::array({
                    {{"id", "day"}, {"label", "Day"}, {"promptFragment", "white shirt"}, {"isDefault", true}},
                    {{"id", "night"}, {"label", "Night"}, {"promptFragment", "navy coat"}, {"isDefault", false}}
                })}
            }})}
        }));
        const auto sb_m1 = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "mount_to_project"},
            {"bibleId", "cli-drama-bible"},
            {"applyStyleLock", true}
        }));
        const auto sb_m2 = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "mount_to_project"},
            {"bibleId", "cli-drama-bible"},
            {"wardrobeOverrides", {{"lead", "night"}}},
            {"applyStyleLock", true}
        }));
        const auto sb_u = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "update"},
            {"bibleId", "cli-drama-bible"},
            {"visualStyleLock", "crisp 5600K daylight soft contrast"}
        }));
        const auto sb_drift = parse_ok(feng.call_tool("manage_series_bible", {{"action", "check_sync"}}));
        const auto sb_exp = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "export_bundle"},
            {"bibleId", "cli-drama-bible"},
            {"outputPath", directcut::path_to_utf8(ws_feat / "bible_export")}
        }));
        tr.check("v210.series_bible_wardrobe_revision_and_export",
                 sb_c["ok"] == true && sb_m1["addedCount"] == 1 &&
                 sb_m2["addedCount"] == 0 && sb_m2["updatedCount"] == 1 &&
                 sb_u["bible"]["revision"].get<int>() == 2 &&
                 sb_drift["inSync"] == false &&
                 sb_exp["ok"] == true &&
                 fs::exists(directcut::utf8_to_path(sb_exp["markdownPath"].get<std::string>())));

        nlohmann::json turnaround_paths = {
            {"frontPath", directcut::path_to_utf8(ws_feat / "turn_front.png")},
            {"threeQuarterPath", directcut::path_to_utf8(ws_feat / "turn_three_quarter.png")},
            {"backPath", directcut::path_to_utf8(ws_feat / "turn_back.png")},
            {"neutralExpressionInsetPath", directcut::path_to_utf8(ws_feat / "turn_neutral.png")},
            {"background", "neutral_studio"}
        };
        for (const auto& key : {"frontPath", "threeQuarterPath", "backPath", "neutralExpressionInsetPath"}) {
            std::ofstream(directcut::utf8_to_path(turnaround_paths[key].get<std::string>()), std::ios::binary) << "png";
        }
        auto lead_with_lock = sb_c["bible"]["characters"][0];
        lead_with_lock["appearanceInvariants"] = nlohmann::json::array({"mole below left eye", "short black bob", "gold stud earrings"});
        lead_with_lock["voiceProfile"] = {
            {"engine", "voxcpm2"}, {"voiceId", "voice-lead-01"},
            {"speakerRefAudio", "lead_reference.wav"}, {"voiceDescription", "Calm precise low register"}
        };
        lead_with_lock["turnaround"] = turnaround_paths;
        lead_with_lock["consistencyLock"] = true;
        const auto sb_turn = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "upsert_turnaround"}, {"bibleId", "cli-drama-bible"},
            {"characterId", "lead"}, {"character", lead_with_lock}
        }));
        const auto sb_lock = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "compile_consistency_lock"}, {"bibleId", "cli-drama-bible"}, {"characterId", "lead"}
        }));
        const auto sb_mount_lock = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "mount_to_project"}, {"bibleId", "cli-drama-bible"}
        }));
        feng.call_tool("add_shot", {{"mode", "ref2va"}, {"speaker", "Lin"}, {"dialogue", "Hello from Lin"}, {"prompt", "Lin speaks"}});
        feng.call_tool("manage_localization", {{"action", "auto_init_locale"}, {"locale", "en-US"}});
        const auto bible_voice = parse_ok(feng.call_tool("manage_localization", {
            {"action", "sync_voiceover"}, {"locale", "en-US"}, {"dryRun", true}
        }));
        const auto explicit_voice = parse_ok(feng.call_tool("manage_localization", {
            {"action", "sync_voiceover"}, {"locale", "en-US"}, {"dryRun", true},
            {"voiceProfileBySpeaker", {{"Lin", {{"engine", "indextts"}, {"voiceId", "explicit-voice"}}}}}
        }));
        tr.check("features.character_bible_voice_profile_routing",
                 bible_voice["synced"].size() >= 1 &&
                 bible_voice["synced"].back().value("engineUsed", "") == "voxcpm2" &&
                 bible_voice["synced"].back().value("speakerRefAudio", "") == "lead_reference.wav" &&
                 bible_voice["synced"].back().value("voiceProfileSource", "") == "series_bible" &&
                 explicit_voice["synced"].back().value("engineUsed", "") == "indextts" &&
                 explicit_voice["synced"].back().value("voiceProfileSource", "") == "explicit",
                 bible_voice.dump());

        const auto locked_project = feng.snapshot_project();
        bool mounted_lock = false;
        for (const auto& asset : locked_project.assets) {
            if (asset.extra_fields.value("bibleEntityId", "") == "lead") {
                mounted_lock = asset.extra_fields.value("consistencyLock", false) &&
                               asset.extra_fields["characterConsistencyLock"]["referencePaths"].size() == 4;
            }
        }
        const auto legacy_character = series_bible_from_json(sb_c["bible"]).characters.at(0);
        tr.check("features.character_turnaround_consistency_lock",
                 sb_turn["ok"] == true && sb_lock["ok"] == true &&
                 sb_lock["referencePaths"].size() == 4 &&
                 sb_lock["prompt"].get<std::string>().find("mole below left eye") != std::string::npos &&
                 sb_mount_lock["ok"] == true && mounted_lock && !legacy_character.consistency_lock,
                 sb_lock.dump());

        const auto legacy_bible_roundtrip = to_json(series_bible_from_json(sb_c["bible"]));
        tr.check("features.character_consistency_prompt_contract",
                 sb_lock.value("identityPrompt", "").find("mole below left eye") != std::string::npos &&
                 sb_lock.value("identityPrompt", "").find("Neutral studio background") == std::string::npos &&
                 sb_lock.value("referenceSetRevision", -1) == 0 &&
                 sb_lock.value("masterApproved", true) == false &&
                 legacy_bible_roundtrip["characters"][0].value("referenceSetRevision", -1) == 0 &&
                 legacy_bible_roundtrip["characters"][0].value("masterApproved", true) == false,
                 sb_lock.dump());

        auto master_character = sb_turn["bible"]["characters"][0];
        master_character["masterImagePath"] = turnaround_paths["frontPath"];
        master_character["referenceAssets"] = sb_lock["referenceAssets"];
        const auto sb_master = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "upsert_turnaround"}, {"bibleId", "cli-drama-bible"},
            {"characterId", "lead"}, {"character", master_character}
        }));
        auto approved_character = sb_master["bible"]["characters"][0];
        for (auto& ref : approved_character["referenceAssets"]) ref["stale"] = false;
        approved_character["masterApproved"] = true;
        const auto sb_approved = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "upsert_turnaround"}, {"bibleId", "cli-drama-bible"},
            {"characterId", "lead"}, {"character", approved_character}
        }));
        feng.call_tool("manage_series_bible", {{"action", "mount_to_project"}, {"bibleId", "cli-drama-bible"}});
        const auto sb_mount_refs = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "mount_to_project"}, {"bibleId", "cli-drama-bible"}
        }));
        size_t mounted_reference_count = 0;
        for (const auto& asset : feng.snapshot_project().assets) {
            if (asset.extra_fields.value("bibleEntityId", "") == "lead" &&
                !asset.extra_fields.value("referenceRole", "").empty()) {
                ++mounted_reference_count;
            }
        }
        auto replaced_character = sb_approved["bible"]["characters"][0];
        replaced_character["masterImagePath"] = directcut::path_to_utf8(ws_feat / "turn_neutral.png");
        const auto sb_replaced = parse_ok(feng.call_tool("manage_series_bible", {
            {"action", "upsert_turnaround"}, {"bibleId", "cli-drama-bible"},
            {"characterId", "lead"}, {"character", replaced_character}
        }));
        const auto& replaced_json = sb_replaced["bible"]["characters"][0];
        bool derived_marked_stale = !replaced_json["referenceAssets"].empty();
        for (const auto& ref : replaced_json["referenceAssets"]) {
            derived_marked_stale = derived_marked_stale && ref.value("stale", false);
        }
        tr.check("features.character_reference_revision_and_idempotent_mount",
                 sb_approved["bible"]["characters"][0].value("masterApproved", false) &&
                 sb_approved["bible"]["characters"][0].value("referenceSetRevision", 0) == 1 &&
                 sb_mount_refs["ok"] == true && mounted_reference_count == 4 &&
                 replaced_json.value("referenceSetRevision", 0) == 2 &&
                 !replaced_json.value("masterApproved", true) && derived_marked_stale,
                 replaced_json.dump());

        StudioProject consistency_project = feng.snapshot_project();
        std::string lead_asset_id;
        for (const auto& asset : consistency_project.assets) {
            if (asset.extra_fields.value("bibleEntityId", "") == "lead" &&
                asset.extra_fields.value("referenceRole", "").empty()) {
                lead_asset_id = asset.id;
            }
        }
        StudioAsset other_character;
        other_character.id = "other-character";
        other_character.kind = AssetKind::Character;
        other_character.name = "Other";
        other_character.file_path = "other.png";
        other_character.prompt = "Other person";
        StudioAsset third_character = other_character;
        third_character.id = "third-character";
        third_character.name = "Third";
        third_character.prompt = "Third person";
        StudioAsset fourth_character = other_character;
        fourth_character.id = "fourth-character";
        fourth_character.name = "Fourth";
        fourth_character.prompt = "Fourth person";
        consistency_project.assets.push_back(other_character);
        consistency_project.assets.push_back(third_character);
        consistency_project.assets.push_back(fourth_character);
        consistency_project.extra_fields["consistencyLock"] = {
            {"locked", true}, {"characterIds", nlohmann::json::array({lead_asset_id, "other-character", "third-character", "fourth-character"})}
        };
        StudioShot active_shot;
        active_shot.id = "shot-active-cast";
        active_shot.code = "AC01";
        active_shot.mode = ShotMode::Ref2VA;
        active_shot.prompt = "Lin crosses the lobby";
        active_shot.extra_fields["characterBindings"] = nlohmann::json::array({
            {{"bibleId", "cli-drama-bible"}, {"characterId", "lead"}, {"assetId", lead_asset_id},
             {"wardrobeId", "day"}, {"referenceSetRevision", 1}, {"viewHint", "three_quarter"}, {"screenRole", "lead"}}
        });
        consistency_project.shots.push_back(active_shot);
        const auto active_applied = apply_consistency_lock_to_shot(active_shot, consistency_project);
        std::set<std::string> active_ref_views;
        for (const auto& ref : active_applied.refs) {
            if (const auto* asset = consistency_project.find_asset(ref.asset_id)) {
                active_ref_views.insert(asset->extra_fields.value("referenceView", ""));
            }
        }
        const auto active_preview = preview_consistency_lock({{"shotId", active_shot.id}}, consistency_project);
        tr.check("features.character_active_cast_and_actual_references",
                 active_applied.prompt.find("mole below left eye") != std::string::npos &&
                 active_applied.prompt.find("Other person") == std::string::npos &&
                 active_applied.prompt.find("Third person") == std::string::npos &&
                 active_applied.prompt.find("Neutral studio background") == std::string::npos &&
                 active_applied.refs.size() == 2 && active_ref_views.count("three_quarter") == 1 &&
                 active_ref_views.count("neutral_expression") == 1 &&
                 active_preview.value("resolvedBindings", nlohmann::json::array()).size() == 1 &&
                 active_preview.value("referenceBudget", nlohmann::json::object()).value("ok", false) &&
                 !active_preview.value("legacyFallback", true),
                 active_applied.prompt + " refs=" + std::to_string(active_applied.refs.size()));

        StudioShot budget_shot = active_shot;
        budget_shot.id = "shot-reference-budget";
        budget_shot.mode = ShotMode::Image;
        budget_shot.image_model = "h3_ref2va_still";
        budget_shot.extra_fields["characterBindings"].push_back(
            {{"characterId", "other"}, {"assetId", "other-character"}, {"viewHint", "front"}});
        budget_shot.extra_fields["characterBindings"].push_back(
            {{"characterId", "third"}, {"assetId", "third-character"}, {"viewHint", "front"}});
        budget_shot.extra_fields["characterBindings"].push_back(
            {{"characterId", "fourth"}, {"assetId", "fourth-character"}, {"viewHint", "front"}});
        consistency_project.shots.push_back(budget_shot);
        consistency_project.canvas.nodes.push_back(StudioCanvasNode{"node-reference-budget", "shot", budget_shot.id, "Budget", 0.0, 0.0, 240.0, 132.0, nlohmann::json::object()});
        const auto budget_preview = preview_consistency_lock({{"shotId", budget_shot.id}}, consistency_project);
        const auto budget_audit = audit_canvas_project(consistency_project, {"node-reference-budget"}, false);
        bool budget_audit_found = false;
        for (const auto& finding : budget_audit["findings"]) {
            if (finding.value("code", "") == "reference_budget_exceeded") budget_audit_found = true;
        }
        StudioShot legacy_shot = active_shot;
        legacy_shot.id = "shot-legacy-global";
        legacy_shot.extra_fields.erase("characterBindings");
        consistency_project.shots.push_back(legacy_shot);
        const auto legacy_preview = preview_consistency_lock({{"shotId", legacy_shot.id}}, consistency_project);
        tr.check("features.character_reference_budget_and_legacy_fallback",
                 !budget_preview.value("referenceBudget", nlohmann::json::object()).value("ok", true) &&
                 budget_preview.value("referenceBudget", nlohmann::json::object()).value("code", "") == "reference_budget_exceeded" &&
                 budget_audit_found && legacy_preview.value("legacyFallback", false),
                 budget_preview.dump());

        StudioProject refmod_project;
        StudioAsset refmod_character;
        refmod_character.id = "refmod-character";
        refmod_character.kind = AssetKind::Character;
        refmod_character.file_path = "character.png";
        refmod_character.refmod_path = "character.refmod";
        refmod_project.assets.push_back(refmod_character);
        StudioShot refmod_shot;
        refmod_shot.mode = ShotMode::Ref2VA;
        refmod_shot.refs.push_back({refmod_character.id, "ref", "match", 0.8});
        const auto refmod_args = build_tela_render_args(refmod_shot, QualityTier::Draft, TelaConfig{}, "refmod.mp4", refmod_project.assets);
        const size_t refmod_count = static_cast<size_t>(std::count(refmod_args.begin(), refmod_args.end(), "--refmod"));
        tr.check("compiler.character_refmod_emitted_once", refmod_count == 1,
                 "refmod_count=" + std::to_string(refmod_count));

        StudioProject binding_project = StudioProject::make_default("CharacterBindingRoundtrip");
        StudioShot binding_shot;
        binding_shot.code = "S01";
        binding_shot.extra_fields["characterBindings"] = nlohmann::json::array({
            {{"bibleId", "cli-drama-bible"}, {"characterId", "lead"}, {"assetId", "asset-lead"},
             {"wardrobeId", "default"}, {"referenceSetRevision", 0}, {"viewHint", "three_quarter"},
             {"screenRole", "left_lead"}}
        });
        binding_project.shots.push_back(binding_shot);
        const std::string binding_file = directcut::path_to_utf8(ws_feat / "character_binding.dstudio");
        save_studio_file(binding_file, binding_project);
        const auto binding_loaded = load_studio_file(binding_file);
        const auto legacy_loaded = project_from_json(to_json(StudioProject::make_default("LegacyCharacterBinding")));
        tr.check("features.character_binding_legacy_roundtrip",
                 binding_loaded.shots.size() == 1 &&
                 binding_loaded.shots[0].extra_fields["characterBindings"] == binding_shot.extra_fields["characterBindings"] &&
                 legacy_loaded.shots.empty() && legacy_loaded.extra_fields.is_object());

        // Recent projects & share manifest export
        const std::string rec_proj_file = directcut::path_to_utf8(ws_feat / "saved_adapt.dstudio");
        feng.call_tool("save_studio_project", {{"path", rec_proj_file}});
        const auto rec_list = parse_ok(feng.call_tool("list_recent_projects", {{"action", "list"}}));
        const auto man_res = parse_ok(feng.call_tool("list_recent_projects", {
            {"action", "export_share_manifest"},
            {"outputPath", cap_png},
            {"platformPreset", "bilibili"}
        }));
        tr.check("features.recent_projects_and_share_manifest",
                 rec_list["count"].get<int>() >= 1 &&
                 fs::exists(ws_feat / "recent_projects.json") &&
                 man_res["ok"] == true &&
                 fs::exists(directcut::utf8_to_path(man_res["markdownPath"].get<std::string>())) &&
                 fs::exists(directcut::utf8_to_path(man_res["jsonPath"].get<std::string>())));
    }

    // 39. pi-H3 1.5, Viggle-Remake NVFP4, --spectral controlled switch, Interactive Story, Sculta .glb & Localization
    {
        TelaConfig cfg;
        StudioShot pi4;
        pi4.code = "P01";
        pi4.mode = ShotMode::T2VA;
        pi4.video_engine = "pi_h3_1_5_4step";
        pi4.two_stage_upscaler = "seedvr2_7b_lab_1080p";
        pi4.prompt = "Sunlit study room portrait, natural matte skin.";
        pi4.frames = 56;
        const auto pi4_args = build_tela_render_args(pi4, QualityTier::Draft, cfg, "pi4.mp4", {});

        StudioShot vg;
        vg.code = "V01";
        vg.mode = ShotMode::ViggleSwap;
        vg.video_engine = "viggle_swap";
        vg.viggle_quant = "nvfp4";
        vg.viggle_pins = "12,24";
        vg.viggle_megapixels = 0.38;
        vg.motion_video_path = "drive.mp4";
        vg.prompt = "Replace performer cleanly in sunlit courtyard.";
        vg.frames = 56;
        const auto vg_args = build_tela_render_args(vg, QualityTier::Draft, cfg, "vg.mp4", {});

        StudioShot sp_on = pi4;
        sp_on.spectral_mode = "fixed";
        sp_on.spectral_schedule = "0.65@0,1.0@2";
        const auto sp_args = build_tela_render_args(sp_on, QualityTier::Draft, cfg, "sp.mp4", {});
        const auto srv_sp = build_serve_payload_safe(sp_on, false);

        StudioProject sp_proj = StudioProject::make_default("SpectralAudit");
        sp_proj.shots.push_back(sp_on);
        const auto sp_rep = audit_studio_project(sp_proj, QualityTier::Draft);
        bool saw_sp_warn = false;
        for (const auto& iss : sp_rep.shots[0].issues) {
            if (iss.code == "experimental_spectral_enabled") saw_sp_warn = true;
        }

        tr.check("engines.pih3_viggle_and_controlled_spectral",
                 contains_arg(pi4_args, "--dwd-adapter") &&
                 contains_arg(pi4_args, "piflow") &&
                 contains_arg(pi4_args, "none") &&
                 contains_arg(pi4_args, "--cuda-graph") &&
                 !contains_arg(pi4_args, "--spectral") &&
                 !contains_arg(pi4_args, "--upscaler") &&
                 contains_arg(vg_args, "dit=nvfp4") &&
                 contains_arg(vg_args, "--pins") &&
                 contains_arg(vg_args, "12,24") &&
                 contains_arg(sp_args, "--spectral") &&
                 contains_arg(sp_args, "on") &&
                 !contains_arg(sp_args, "fixed:0.65@0,1.0@2") &&
                 !contains_arg(sp_args, "--cuda-graph") &&
                 srv_sp.ok && srv_sp.payload.dump().find("spectral") == std::string::npos &&
                 saw_sp_warn);

        const fs::path nested_root = tmp_dir / "nested_h3_models";
        const fs::path nvfp4_te = nested_root / "text_encoders" / "H3" / "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
        const fs::path int8_te = nested_root / "text_encoders" / "H3" / "qwen3vl_32b_minimax_h3_int8_convrot.safetensors";
        touch_mock_file(nvfp4_te);
        touch_mock_file(int8_te);
        TelaConfig nested_cfg;
        nested_cfg.registered_files["text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"] = directcut::path_to_utf8(nvfp4_te);
        nested_cfg.registered_files["text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors"] = directcut::path_to_utf8(int8_te);
        const auto nested_pi_args = build_tela_render_args(pi4, QualityTier::Draft, nested_cfg, "nested_pi.mp4", {});
        const auto nested_vg_args = build_tela_render_args(vg, QualityTier::Draft, nested_cfg, "nested_vg.mp4", {});
        tr.check("engines.h3_nested_text_encoder_resolution",
                 contains_arg(nested_pi_args, "--text-encoder") &&
                 contains_arg(nested_pi_args, directcut::path_to_utf8(nvfp4_te)) &&
                 contains_arg(nested_pi_args, "text=nvfp4") &&
                 contains_arg(nested_vg_args, "--text-encoder") &&
                 contains_arg(nested_vg_args, directcut::path_to_utf8(int8_te)) &&
                 contains_arg(nested_vg_args, "text=int8"),
                 "pi=" + std::to_string(contains_arg(nested_pi_args, directcut::path_to_utf8(nvfp4_te))) +
                 " vg=" + std::to_string(contains_arg(nested_vg_args, directcut::path_to_utf8(int8_te))));

        // 39b. Tela v0.5.24+ full model/feature coverage assertions
        {
            StudioShot ideo_inp;
            ideo_inp.mode = ShotMode::Image;
            ideo_inp.image_model = "ideogram_4_6";
            ideo_inp.image_task = "inpaint";
            ideo_inp.source_image_path = "base.png";
            ideo_inp.mask_image_path = "mask.png";
            ideo_inp.denoise = 0.80;
            ideo_inp.snapback = true;
            ideo_inp.diff_diffusion = true;
            ideo_inp.facefix = true;
            ideo_inp.prompt = "Restore portrait details.";
            const auto ideo_inp_args = build_tela_render_args(ideo_inp, QualityTier::Draft, cfg, "ideo_inp.png", {});

            const auto d_4k_169 = resolve_image_preset_dims("4k", "16:9");
            const auto d_16mp_11 = resolve_image_preset_dims("16mp", "1:1");
            const auto d_16mp_916 = resolve_image_preset_dims("16mp", "9:16");

            StudioShot af_ref;
            af_ref.mode = ShotMode::Ref2VA;
            af_ref.video_engine = "anyflow2_ref2va";
            af_ref.prompt = "Sunlit turn.";
            af_ref.frames = 56;
            const auto af_ref_args = build_tela_render_args(af_ref, QualityTier::Draft, cfg, "af_ref.mp4", {});

            StudioShot af_t2v;
            af_t2v.mode = ShotMode::T2VA;
            af_t2v.video_engine = "anyflow2_t2va";
            af_t2v.prompt = "Mountain sunrise.";
            af_t2v.frames = 56;
            const auto af_t2v_args = build_tela_render_args(af_t2v, QualityTier::Draft, cfg, "af_t2v.mp4", {});

            StudioShot pf_shot;
            pf_shot.mode = ShotMode::FL2VA;
            pf_shot.video_engine = "pika_h3_flex";
            pf_shot.prompt = "Gentle pan.";
            pf_shot.frames = 56;
            const auto pf_args = build_tela_render_args(pf_shot, QualityTier::Draft, cfg, "pf.mp4", {});

            StudioShot lx_shot;
            lx_shot.mode = ShotMode::Ref2VA;
            lx_shot.video_engine = "lightx2v_turbo";
            lx_shot.prompt = "Walking across courtyard.";
            lx_shot.frames = 56;
            const auto lx_args = build_tela_render_args(lx_shot, QualityTier::Draft, cfg, "lx.mp4", {});

            StudioShot sg_shot;
            sg_shot.mode = ShotMode::Ref2VA;
            sg_shot.video_engine = "singularity_v1_3";
            sg_shot.prompt = "Dramatic push-in.";
            sg_shot.frames = 56;
            sg_shot.steps = 0;
            const auto sg_args = build_tela_render_args(sg_shot, QualityTier::Draft, cfg, "sg.mp4", {});

            StudioShot co_shot;
            co_shot.mode = ShotMode::Ref2VA;
            co_shot.video_engine = "codec_opsd_ref2va";
            co_shot.prompt = "Fast ref2va clip.";
            co_shot.frames = 56;
            const auto co_args = build_tela_render_args(co_shot, QualityTier::Draft, cfg, "co.mp4", {});

            StudioShot long_shot;
            long_shot.mode = ShotMode::T2VA;
            long_shot.video_engine = "h3_fl2va";
            long_shot.prompt = "Continuous long tracking shot.";
            long_shot.frames = 600;
            long_shot.step_cache = "liteca";
            long_shot.spectral_mode = "speed";
            const auto long_args = build_tela_render_args(long_shot, QualityTier::Draft, cfg, "long.mp4", {});

            const auto tm_args = build_tela_upscale_args("in.mp4", "taomate_refvsr", cfg, "tm.mp4", UpscaleOptions{});

            const bool v0524_ok =
                contains_arg(ideo_inp_args, "--canvas") &&
                contains_arg(ideo_inp_args, "--mask") &&
                contains_arg(ideo_inp_args, "mask.png:feather=8") &&
                contains_arg(ideo_inp_args, "--diff-diffusion") &&
                contains_arg(ideo_inp_args, "--facefix") &&
                d_4k_169.first == 3840 && d_4k_169.second == 2176 &&
                d_16mp_11.first == 4096 && d_16mp_11.second == 4096 &&
                d_16mp_916.first == 3072 && d_16mp_916.second == 5440 &&
                contains_arg(af_ref_args, "1.0,0.968944,0.905660,0.705882,0.0") &&
                contains_arg(af_t2v_args, "1.0,0.967742,0.900000,0.666667,0.0") &&
                contains_arg(pf_args, "lcm") &&
                contains_arg(pf_args, "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0") &&
                std::any_of(lx_args.begin(), lx_args.end(), [](const std::string& a) { return a.find("minimax_h3_ref2v_turbo_4step") != std::string::npos; }) &&
                contains_arg_ending_with(sg_args, cfg.singularity_ref2va_checkpoint) &&
                contains_arg(sg_args, "8") &&
                contains_arg(co_args, "--ref-tokens") &&
                contains_arg(co_args, "codec") &&
                contains_arg(long_args, "--window-frames") &&
                contains_arg(long_args, "141") &&
                contains_arg(long_args, "--window-blend") &&
                contains_arg(long_args, "average") &&
                contains_arg(long_args, "--step-cache") &&
                contains_arg(long_args, "liteca") &&
                contains_arg(long_args, "--spectral") &&
                contains_arg(long_args, "speed") &&
                contains_arg(tm_args, "--latent-upscaler") &&
                std::any_of(tm_args.begin(), tm_args.end(), [](const std::string& a) { return a.find("taomate_refvsr_upsampler.safetensors:x2") != std::string::npos; });

            tr.check("engines.tela_v0524_full_coverage", v0524_ok);
        }

        const auto ws_r2 = tmp_dir / "r2_ws";
        StudioMcpEngine r2eng(directcut::path_to_utf8(ws_r2));
        auto parse_ok = [](const nlohmann::json& res) {
            return nlohmann::json::parse(res.at("content").at(0).at("text").get<std::string>());
        };

        // Interactive story: load_preset -> validate -> simulate -> export_html
        const auto st_load = parse_ok(r2eng.call_tool("manage_interactive_story", {{"action", "load_preset"}, {"presetId", "urban_suspense"}}));
        const auto st_val = parse_ok(r2eng.call_tool("manage_interactive_story", {{"action", "validate"}}));
        const auto st_sim = parse_ok(r2eng.call_tool("manage_interactive_story", {
            {"action", "simulate"},
            {"choices", nlohmann::json::array({"c1", "c3"})}
        }));
        const std::string html_out = directcut::path_to_utf8(ws_r2 / "deliver" / "story_test.html");
        const auto st_html = parse_ok(r2eng.call_tool("manage_interactive_story", {
            {"action", "export_html"},
            {"outputPath", html_out}
        }));
        tr.check("r2.interactive_story_bfs_sim_and_html",
                 st_load["ok"] == true &&
                 st_val["ok"] == true &&
                 st_val["reachableCount"].get<int>() == 5 &&
                 st_sim["isEnding"] == true &&
                 st_sim["currentNodeId"] == "n_end_truth" &&
                 st_html["ok"] == true &&
                 fs::exists(directcut::utf8_to_path(html_out)));

        // Sculta 3D: list_presets -> build_glb -> inspect/import_glb
        const auto sc_pres = parse_ok(r2eng.call_tool("manage_sculta_3d", {{"action", "list_presets"}}));
        const auto sc_bld = parse_ok(r2eng.call_tool("manage_sculta_3d", {
            {"action", "build_glb"},
            {"presetId", "cyber_street_lamp"}
        }));
        const std::string glb_p = sc_bld["glbPath"].get<std::string>();
        const auto sc_imp = parse_ok(r2eng.call_tool("manage_sculta_3d", {
            {"action", "import_glb"},
            {"outputPath", glb_p},
            {"name", "LampImported"}
        }));
        tr.check("r2.sculta_3d_glb_compile_and_import",
                 sc_pres["count"] == 5 &&
                 sc_bld["ok"] == true &&
                 sc_bld["vertexCount"].get<int>() > 0 &&
                 sc_bld["triangleCount"].get<int>() > 0 &&
                 fs::exists(directcut::utf8_to_path(glb_p)) &&
                 sc_imp["ok"] == true &&
                 sc_imp["triangleCount"] == sc_bld["triangleCount"]);

        // Localization: instantiate template -> auto_init -> upsert -> sync_vo -> export_srt_bundle
        r2eng.call_tool("new_studio_project", {{"templateId", "tpl_pih3_768_to_1080_fast"}});
        const auto loc_en = parse_ok(r2eng.call_tool("manage_localization", {{"action", "auto_init_locale"}, {"locale", "en-US"}}));
        const auto loc_ja = parse_ok(r2eng.call_tool("manage_localization", {{"action", "auto_init_locale"}, {"locale", "ja-JP"}}));
        const auto loc_vo = parse_ok(r2eng.call_tool("manage_localization", {{"action", "sync_voiceover"}, {"locale", "en-US"}}));
        const std::string srt_dir = directcut::path_to_utf8(ws_r2 / "deliver" / "i18n_subs");
        const auto loc_srt = parse_ok(r2eng.call_tool("manage_localization", {
            {"action", "export_srt_bundle"},
            {"outputDir", srt_dir}
        }));
        tr.check("r2.localization_i18n_vo_and_srt_bundle",
                 loc_en["ok"] == true &&
                 loc_ja["ok"] == true &&
                 loc_vo["syncedCount"].get<int>() >= 1 &&
                 loc_srt["count"] == 2 &&
                 fs::exists(ws_r2 / "deliver" / "i18n_subs" / "subtitles_en-US.srt") &&
                 fs::exists(ws_r2 / "deliver" / "i18n_subs" / "subtitles_ja-JP.srt"));
    }

    // 40. Stage 1.6 (STUDIO_P16.*): zero absolute path persistence, legacyPathsToAdopt strip, tela.json -> env -> PATH priority
    {
        // 40a. Zero absolute paths persisted in .dstudio telaConfig
        StudioProject p = StudioProject::make_default("Stage16ZeroAbsPath");
        const std::string fake_abs_exe = directcut::path_to_utf8(tmp_dir / "fake_tela" / "bin" / "tela.exe");
        const std::string fake_abs_models = directcut::path_to_utf8(tmp_dir / "fake_models");
        const std::string fake_abs_comfy = directcut::path_to_utf8(tmp_dir / "fake_comfy_models");
        p.tela_config.tela_exe = fake_abs_exe;
        p.tela_config.models_dir = fake_abs_models;
        p.tela_config.comfyui_models_dir = fake_abs_comfy;
        p.tela_config.viggle_preset_txt = directcut::path_to_utf8(tmp_dir / "fake_tela" / "presets" / "viggle-remake.txt");
        p.tela_config.vram_budget = "6gb";
        p.tela_config.preload_codecs = false;
        p.tela_config.default_serve_port = 18799;
        p.tela_config.preview_mode = "auto";
        p.tela_config.preview_proto = "off";
        p.tela_config.preview_scale = 1.75;

        const nlohmann::json tc_json = to_json(p.tela_config);
        const std::string tc_dump = tc_json.dump();
        const std::string saved_path = directcut::path_to_utf8(tmp_dir / "p16_clean.dstudio");
        save_studio_file(saved_path, p);
        const StudioProject rt = load_studio_file(saved_path);

        const bool zero_abs_ok =
            tc_json.size() == 6 &&
            !tc_json.contains("telaExe") &&
            !tc_json.contains("modelsDir") &&
            !tc_json.contains("comfyuiModelsDir") &&
            !tc_json.contains("ideogramCheckpoint") &&
            !tc_json.contains("vigglePresetTxt") &&
            tc_dump.find("fake_tela") == std::string::npos &&
            tc_dump.find("fake_models") == std::string::npos &&
            rt.tela_config.vram_budget == "6gb" &&
            rt.tela_config.preload_codecs == false &&
            rt.tela_config.default_serve_port == 18799 &&
            rt.tela_config.preview_mode == "auto" &&
            rt.tela_config.preview_proto == "off" &&
            std::abs(rt.tela_config.preview_scale - 1.75) < 1e-6 &&
            rt.tela_config.legacy_paths_to_adopt.empty();
        tr.check("STUDIO_P16.zero_abs_path_in_dstudio_persistence", zero_abs_ok, tc_dump);

        // 40b. Opening legacy .dstudio collects legacyPathsToAdopt and strips them on re-save
        nlohmann::json legacy_doc = to_json(StudioProject::make_default("LegacyProj"));
        legacy_doc["telaConfig"]["telaExe"] = fake_abs_exe;
        legacy_doc["telaConfig"]["modelsDir"] = fake_abs_models;
        legacy_doc["telaConfig"]["comfyuiModelsDir"] = fake_abs_comfy;
        legacy_doc["telaConfig"]["ideogramSkinLora"] = "/opt/legacy/loras/skin.safetensors";
        legacy_doc["telaConfig"]["vramBudget"] = "8gb";
        const StudioProject parsed_legacy = project_from_json(legacy_doc);
        const auto& adopt = parsed_legacy.tela_config.legacy_paths_to_adopt;
        const bool adopt_ok =
            adopt.size() == 4 &&
            adopt.count("telaExe") == 1 && adopt.at("telaExe") == fake_abs_exe &&
            adopt.count("modelsDir") == 1 && adopt.at("modelsDir") == fake_abs_models &&
            adopt.count("comfyuiModelsDir") == 1 && adopt.at("comfyuiModelsDir") == fake_abs_comfy &&
            adopt.count("ideogramSkinLora") == 1 && adopt.at("ideogramSkinLora") == "/opt/legacy/loras/skin.safetensors" &&
            parsed_legacy.tela_config.vram_budget == "8gb";

        const std::string resaved_path = directcut::path_to_utf8(tmp_dir / "p16_migrated.dstudio");
        save_studio_file(resaved_path, parsed_legacy);
        std::ifstream ifs_resaved(directcut::utf8_to_path(resaved_path), std::ios::binary);
        const std::string resaved_raw((std::istreambuf_iterator<char>(ifs_resaved)), std::istreambuf_iterator<char>());
        const StudioProject reloaded_migrated = load_studio_file(resaved_path);
        const bool stripped_ok =
            resaved_raw.find("fake_tela") == std::string::npos &&
            resaved_raw.find("/opt/legacy/loras") == std::string::npos &&
            reloaded_migrated.tela_config.legacy_paths_to_adopt.empty() &&
            reloaded_migrated.tela_config.vram_budget == "8gb";
        tr.check("STUDIO_P16.legacy_dstudio_paths_adopt_and_strip_on_save", adopt_ok && stripped_ok);

        // 40c & 40d. Priority resolution: tela.json -> DIRECTCUT_TELA_EXE -> DIRECTSTUDIO_TELA_EXE -> PATH -> ENGINE_NOT_CONFIGURED
        struct EnvGuard {
            std::vector<std::pair<std::string, std::pair<bool, std::string>>> saved;
            explicit EnvGuard(std::initializer_list<const char*> keys) {
                for (const char* k : keys) {
                    const std::string v = test_get_env(k);
                    saved.push_back({k, {!v.empty(), v}});
                }
            }
            ~EnvGuard() {
                for (const auto& [k, st] : saved) {
                    test_set_env(k.c_str(), st.second, !st.first);
                }
            }
        } env_guard({
            "DIRECTCUT_TELA_CONFIG_PATH", "DIRECTCUT_TELA_EXE", "DIRECTSTUDIO_TELA_EXE",
            "TELA_MODELS", "COMFYUI_MODELS",
            "DIRECTCUT_INDEXTTS_DIR", "DIRECTSTUDIO_INDEXTTS_DIR",
            "DIRECTCUT_VOXCPM2_DIR", "DIRECTSTUDIO_VOXCPM2_DIR",
            "PATH"
        });

        const fs::path p16_root = tmp_dir / "p16_prio";
        const fs::path exe_path_dir = p16_root / "from_path";
        const fs::path exe_path_bin = exe_path_dir / "tela.exe";
        const fs::path exe_ds_bin = p16_root / "from_ds_env" / "tela.exe";
        const fs::path exe_dc_bin = p16_root / "from_dc_env" / "tela.exe";
        const fs::path exe_json_bin = p16_root / "from_tela_json" / "v0.5.24" / "bin" / "tela.exe";
        const fs::path viggle_preset = p16_root / "from_tela_json" / "v0.5.24" / "presets" / "viggle-remake.txt";
        touch_mock_file(exe_path_bin, "path");
        touch_mock_file(exe_ds_bin, "ds");
        touch_mock_file(exe_dc_bin, "dc");
        touch_mock_file(exe_json_bin, "json");
        touch_mock_file(viggle_preset, "--remake on\n");

        // Clear all sources -> ENGINE_NOT_CONFIGURED
        test_set_env("DIRECTCUT_TELA_CONFIG_PATH", "none");
        test_set_env("DIRECTCUT_TELA_EXE", "", true);
        test_set_env("DIRECTSTUDIO_TELA_EXE", "", true);
        test_set_env("TELA_MODELS", "", true);
        test_set_env("COMFYUI_MODELS", "", true);
        test_set_env("DIRECTCUT_INDEXTTS_DIR", "", true);
        test_set_env("DIRECTSTUDIO_INDEXTTS_DIR", "", true);
        test_set_env("DIRECTCUT_VOXCPM2_DIR", "", true);
        test_set_env("DIRECTSTUDIO_VOXCPM2_DIR", "", true);
        test_set_env("PATH", "");

        const std::string r_empty = resolve_tela_executable();
        TelaRuntime uncfg_rt;
        const auto uncfg_doc = uncfg_rt.run_doctor(true);
        const auto uncfg_cli = uncfg_rt.run_render_cli({"--version"});
        const bool uncfg_ok =
            r_empty.empty() &&
            !uncfg_doc.ok && !uncfg_doc.configured && uncfg_doc.error_code == "ENGINE_NOT_CONFIGURED" &&
            uncfg_cli.exit_code != 0 && uncfg_cli.error_code == "ENGINE_NOT_CONFIGURED";

        // Step 1: PATH fallback
        test_set_env("PATH", directcut::path_to_utf8(exe_path_dir));
        const std::string r_path = resolve_tela_executable();

        // Step 2: DIRECTSTUDIO_TELA_EXE overrides PATH
        test_set_env("DIRECTSTUDIO_TELA_EXE", directcut::path_to_utf8(exe_ds_bin));
        const std::string r_ds = resolve_tela_executable();

        // Step 3: DIRECTCUT_TELA_EXE overrides DIRECTSTUDIO_TELA_EXE
        test_set_env("DIRECTCUT_TELA_EXE", directcut::path_to_utf8(exe_dc_bin));
        const std::string r_dc = resolve_tela_executable();

        // Step 4: tela.json overrides env vars (with modelsDir, extraModelDirs, registeredFiles, tts)
        const fs::path main_models = p16_root / "main_models";
        const fs::path extra_models = p16_root / "extra_models";
        const fs::path reg_skin = p16_root / "custom_loras" / "ID46dev_NB3_000001400.safetensors";
        touch_mock_file(main_models / "diffusion_models" / "minimax_h3_image_pruned_int8_convrot.safetensors");
        touch_mock_file(main_models / "text_encoders" / "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors");
        touch_mock_file(main_models / "vae" / "minimax_h3_image_vae_fp16.safetensors");
        touch_mock_file(main_models / "latent_upscale_models" / "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors");
        touch_mock_file(extra_models / "diffusion_models" / "Ideogram" / "ideogram_4.6_int8_convrot.safetensors");
        touch_mock_file(extra_models / "text_encoders" / "qwen3vl_8b_int8_convrot.safetensors");
        touch_mock_file(extra_models / "vae" / "flux2-vae.safetensors");
        touch_mock_file(reg_skin);

        const fs::path tela_json_path = p16_root / "tela.json";
        const nlohmann::json tela_json_doc = {
            {"activeVersionId", "v0.5.24"},
            {"versions", nlohmann::json::array({
                {{"id", "v0.5.23"}, {"version", "0.5.23"}, {"exePath", directcut::path_to_utf8(exe_ds_bin)}},
                {{"id", "v0.5.24"}, {"version", "0.5.24"}, {"exePath", directcut::path_to_utf8(exe_json_bin)}}
            })},
            {"modelsDir", directcut::path_to_utf8(main_models)},
            {"extraModelDirs", nlohmann::json::array({directcut::path_to_utf8(extra_models)})},
            {"registeredFiles", {
                {"ideogram_skin_lora", {{"localPath", directcut::path_to_utf8(reg_skin)}, {"filename", "ID46dev_NB3_000001400.safetensors"}}}
            }}
        };
        touch_mock_file(tela_json_path, tela_json_doc.dump(2));
        test_set_env("DIRECTCUT_TELA_CONFIG_PATH", directcut::path_to_utf8(tela_json_path));
        const std::string r_json = resolve_tela_executable();

        // TTS priority check: DIRECTSTUDIO_* -> DIRECTCUT_*
        const std::string tts_none = resolve_external_tts_dir("indextts");
        test_set_env("DIRECTSTUDIO_INDEXTTS_DIR", directcut::path_to_utf8(p16_root / "tts_ds"));
        const std::string tts_ds = resolve_external_tts_dir("indextts");
        test_set_env("DIRECTCUT_INDEXTTS_DIR", directcut::path_to_utf8(p16_root / "tts_dc"));
        const std::string tts_dc = resolve_external_tts_dir("indextts");

        tr.check("STUDIO_P16.local_tela_json_env_path_priority_and_not_configured",
                 uncfg_ok &&
                 r_path == directcut::path_to_utf8(exe_path_bin) &&
                 r_ds == directcut::path_to_utf8(exe_ds_bin) &&
                 r_dc == directcut::path_to_utf8(exe_dc_bin) &&
                 r_json == directcut::path_to_utf8(exe_json_bin) &&
                 tts_none.empty() &&
                 tts_ds == directcut::path_to_utf8(p16_root / "tts_ds") &&
                 tts_dc == directcut::path_to_utf8(p16_root / "tts_dc"),
                 "r_path=" + r_path + " r_ds=" + r_ds + " r_dc=" + r_dc + " r_json=" + r_json);

        // 40d. Model resolution from tela.json (modelsDir + extraModelDirs + registeredFiles + ../presets/viggle-remake.txt)
        const TelaConfig empty_cfg;
        const auto b_ideo = resolve_image_model_bundle("ideogram_4_6", empty_cfg);
        const auto b_h3 = resolve_image_model_bundle("h3_image", empty_cfg);
        const std::string lu_path = resolve_latent_upscaler_path(empty_cfg);
        const std::string skin_path = resolve_ideogram_skin_lora_path(empty_cfg);
        const std::string viggle_txt = resolve_viggle_remake_preset_path(empty_cfg);

        tr.check("STUDIO_P16.model_resolution_from_tela_json_dirs_and_presets",
                 b_ideo.available() && b_h3.available() &&
                 lu_path == directcut::path_to_utf8(main_models / "latent_upscale_models" / "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors") &&
                 skin_path == directcut::path_to_utf8(reg_skin) &&
                 viggle_txt == directcut::path_to_utf8(viggle_preset),
                 "ideo=" + std::string(b_ideo.available() ? "1" : "0") +
                 " h3=" + std::string(b_h3.available() ? "1" : "0") +
                 " lu=" + lu_path + " skin=" + skin_path + " viggle=" + viggle_txt);
    }

    // 41. Canvas v2: bidirectional sync, alias compat, reverse unbind, stale propagation, align, A/B branch, Stage3D fanout
    {
        const auto ws_cv2 = tmp_dir / "canvas_v2_ws";
        StudioMcpEngine ceng(directcut::path_to_utf8(ws_cv2));
        auto parse_ok = [](const nlohmann::json& res) {
            return nlohmann::json::parse(res.at("content").at(0).at("text").get<std::string>());
        };
        auto find_node_j = [](const nlohmann::json& graph, const std::string& nid) -> nlohmann::json {
            for (const auto& n : graph.at("nodes")) {
                if (n.value("id", "") == nid) return n;
            }
            return nlohmann::json();
        };
        auto has_edge_between = [](const nlohmann::json& graph, const std::string& from_id, const std::string& to_id, const std::string& port = "") {
            for (const auto& e : graph.at("edges")) {
                if (e.value("fromNodeId", "") == from_id && e.value("toNodeId", "") == to_id &&
                    (port.empty() || e.value("port", "") == port)) {
                    return true;
                }
            }
            return false;
        };

        // Add character + scene + keyframe assets using import_asset with local placeholder files
        const std::string p_char = directcut::path_to_utf8(ws_cv2 / "linwei.png");
        const std::string p_scene = directcut::path_to_utf8(ws_cv2 / "rooftop.png");
        const std::string p_ff = directcut::path_to_utf8(ws_cv2 / "keyframe1.png");
        touch_mock_file(ws_cv2 / "linwei.png", "png");
        touch_mock_file(ws_cv2 / "rooftop.png", "png");
        touch_mock_file(ws_cv2 / "keyframe1.png", "png");
        const auto a_char_r = parse_ok(ceng.call_tool("import_asset", {
            {"kind", "character"}, {"name", "LinWei"}, {"prompt", "Young detective"}, {"path", p_char}
        }));
        const auto a_scene_r = parse_ok(ceng.call_tool("import_asset", {
            {"kind", "scene"}, {"name", "Rooftop"}, {"prompt", "Sunlit rooftop"}, {"path", p_scene}
        }));
        const auto a_ff_r = parse_ok(ceng.call_tool("import_asset", {
            {"kind", "prop"}, {"name", "KeyFrame1"}, {"prompt", "First frame prop"}, {"path", p_ff}
        }));
        const std::string char_id = a_char_r.value("assetId", "");
        const std::string scene_id = a_scene_r.value("assetId", "");
        const std::string ff_id = a_ff_r.value("assetId", "");
        ceng.call_tool("get_canvas_graph", {{"autoSync", true}});

        // 41a. createLinkedEntities:true + temp id remap + addEdges aliases + script->shot prompt copy + mode promotion
        const auto mut1 = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"createLinkedEntities", true},
            {"addNodes", nlohmann::json::array({
                {{"id", "scr_intro"}, {"kind", "script"}, {"label", "Intro Beat"}, {"x", 40}, {"y", 60}, {"data", {{"text", "Hero enters sunlit rooftop at dawn."}}}},
                {{"id", "tmp_s1"}, {"kind", "shot"}, {"label", "Shot A"}, {"x", 400}, {"y", 80}, {"data", {{"aspectRatio", "9:16"}, {"mode", "t2va"}, {"durationSec", 2.0}}}},
                {{"id", "tmp_s2"}, {"kind", "shot"}, {"label", "Shot B"}, {"x", 900}, {"y", 180}, {"data", {{"aspectRatio", "16:9"}, {"mode", "t2va"}, {"durationSec", 2.0}}}}
            })},
            {"addEdges", nlohmann::json::array({
                {{"fromNodeId", "scr_intro"}, {"toNodeId", "tmp_s1"}, {"port", "flow"}},
                {{"fromNodeId", "node_asset_" + char_id}, {"toNodeId", "tmp_s1"}, {"port", "ref"}},
                {{"fromNodeId", "node_asset_" + ff_id}, {"toNodeId", "tmp_s2"}, {"port", "first_frame"}},
                {{"fromNodeId", "tmp_s1"}, {"toNodeId", "tmp_s2"}, {"port", "flow"}}
            })}
        }));
        const std::string s1_nid = mut1.at("remappedNodeIds").value("tmp_s1", "");
        const std::string s2_nid = mut1.at("remappedNodeIds").value("tmp_s2", "");
        const std::string s1_id = s1_nid.size() > 10 ? s1_nid.substr(10) : "";
        const std::string s2_id = s2_nid.size() > 10 ? s2_nid.substr(10) : "";
        const StudioProject p_after1 = ceng.snapshot_project();
        const auto* sh1 = p_after1.find_shot(s1_id);
        const auto* sh2 = p_after1.find_shot(s2_id);
        const bool ok_create_remap =
            !s1_id.empty() && !s2_id.empty() &&
            s1_nid == "node_shot_" + s1_id &&
            s2_nid == "node_shot_" + s2_id &&
            sh1 != nullptr && sh2 != nullptr &&
            sh1->prompt.find("sunlit rooftop") != std::string::npos &&
            sh1->mode == ShotMode::Ref2VA &&
            sh2->first_frame_asset_id == ff_id &&
            sh2->mode == ShotMode::I2VA &&
            has_edge_between(mut1, s1_nid, s2_nid, "flow");

        // 41b. Reverse unbinding via removeEdgeIds (verify edge stays gone after get_canvas_graph autoSync:true!)
        const auto g_synced = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        std::string ff_edge_id;
        for (const auto& e : g_synced.at("edges")) {
            if (e.value("fromNodeId", "") == "node_asset_" + ff_id &&
                e.value("toNodeId", "") == s2_nid &&
                e.value("port", "") == "first_frame") {
                ff_edge_id = e.value("id", "");
                break;
            }
        }
        ceng.call_tool("mutate_canvas_graph", {
            {"removeEdgeIds", nlohmann::json::array({ff_edge_id})}
        });
        const auto g_after_rm = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const StudioProject p_after_rm = ceng.snapshot_project();
        const bool ok_unbind =
            !ff_edge_id.empty() &&
            !has_edge_between(g_after_rm, "node_asset_" + ff_id, s2_nid, "first_frame") &&
            p_after_rm.find_shot(s2_id) != nullptr &&
            !p_after_rm.find_shot(s2_id)->first_frame_asset_id.has_value();

        // 41c. Stale propagation & clear on add_take
        const auto g_mark = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"markStaleFromNodeIds", nlohmann::json::array({s1_nid})}
        }));
        const bool s1_not_marked = !find_node_j(g_mark, s1_nid)["data"].value("stale", false);
        const bool s2_marked = find_node_j(g_mark, s2_nid)["data"].value("stale", false);
        const auto g_clr = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"clearStaleNodeIds", nlohmann::json::array({s2_nid})}
        }));
        const bool s2_cleared = !find_node_j(g_clr, s2_nid)["data"].value("stale", false);

        // Give S1 & S2 takes directly via StudioModel to verify add_take clears S1 stale & propagates to completed S2 + export
        StudioModel direct_m(ceng.snapshot_project());
        direct_m.mutate_canvas({{"updateNodes", nlohmann::json::array({{{"id", "node_shot_" + s1_id}, {"data", {{"stale", true}}}}})}}, std::nullopt);
        ShotTake tk2; tk2.output_path = "s2.mp4"; tk2.duration_sec = 2.0;
        direct_m.add_take(s2_id, tk2, true);
        ShotTake tk1; tk1.output_path = "s1.mp4"; tk1.duration_sec = 2.0;
        direct_m.add_take(s1_id, tk1, true);
        const nlohmann::json dm_g = to_json(direct_m.project().canvas);
        const bool ok_add_take_stale =
            s1_not_marked && s2_marked && s2_cleared &&
            !find_node_j(dm_g, s1_nid)["data"].value("stale", true) &&
            find_node_j(dm_g, s2_nid)["data"].value("stale", false) &&
            find_node_j(dm_g, "node_export_master")["data"].value("stale", false);

        // 41d. alignNodes(distribute-x)
        ceng.call_tool("mutate_canvas_graph", {
            {"updateNodes", nlohmann::json::array({
                {{"id", "scr_intro"}, {"x", 100.0}},
                {{"id", s1_nid}, {"x", 220.0}},
                {{"id", s2_nid}, {"x", 700.0}}
            })},
            {"alignNodes", {{"nodeIds", nlohmann::json::array({"scr_intro", s1_nid, s2_nid})}, {"mode", "distribute-x"}}}
        });
        const auto g_al = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", false}}));
        const double x_mid = find_node_j(g_al, s1_nid).value("x", 0.0);
        const bool ok_align = std::abs(x_mid - 400.0) < 0.01;

        // 41e. duplicateNodeIds(branchAb:true)
        const StudioProject p_pre_dup = ceng.snapshot_project();
        const int64_t orig_seed = p_pre_dup.find_shot(s1_id)->seed;
        const auto dup_r = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"duplicateNodeIds", nlohmann::json::array({s1_nid})},
            {"branchAb", true}
        }));
        const std::string dup_sid = (dup_r.contains("createdShotIds") && !dup_r["createdShotIds"].empty())
            ? dup_r["createdShotIds"][0].get<std::string>() : "";
        const StudioProject p_post_dup = ceng.snapshot_project();
        const auto* dup_sh = p_post_dup.find_shot(dup_sid);
        const bool ok_branch =
            dup_sh != nullptr &&
            dup_sh->seed != orig_seed &&
            dup_sh->takes.empty() &&
            !dup_sh->active_take_id.has_value() &&
            dup_sh->title.find("[B]") != std::string::npos;

        // 41f. fanoutStage3dCameras (when stage3d.cameras empty -> creates 3 cameras, node_stage3d_main, 3 shots linked from stage3d & char/scene assets)
        const auto fan_r = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"fanoutStage3dCameras", true},
            {"autoLayout", true}
        }));
        const StudioProject p_post_fan = ceng.snapshot_project();
        const size_t fan_cnt = fan_r.contains("createdShotIds") ? fan_r["createdShotIds"].size() : 0;
        const auto s3d_node = find_node_j(fan_r, "node_stage3d_main");
        bool fan_links_ok = (fan_cnt == 3) && !s3d_node.is_null() && std::abs(s3d_node.value("x", -1.0) - 48.0) < 0.01;
        if (fan_links_ok) {
            for (const auto& fsid_j : fan_r["createdShotIds"]) {
                const std::string fsid = fsid_j.get<std::string>();
                const std::string fnid = "node_shot_" + fsid;
                const auto* fsh = p_post_fan.find_shot(fsid);
                if (!fsh || !has_edge_between(fan_r, "node_stage3d_main", fnid, "flow")) {
                    fan_links_ok = false;
                    break;
                }
                if (fsh->refs.size() < 2) { // char + scene
                    fan_links_ok = false;
                    break;
                }
            }
        }
        // Check 9:16 compact node dims & layered col X positions
        const auto n_s1_layout = find_node_j(fan_r, s1_nid);
        const bool ok_layout_dims =
            std::abs(n_s1_layout.value("x", 0.0) - 1120.0) < 0.01 &&
            std::abs(n_s1_layout.value("width", 0.0) - 236.0) < 0.01 &&
            std::abs(n_s1_layout.value("height", 0.0) - 348.0) < 0.01;

        // 41g. removeNodeIds protects node_export_master & deletes linked shot
        const auto rm_n = parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"removeNodeIds", nlohmann::json::array({"node_export_master", "node_shot_" + dup_sid})}
        }));
        const StudioProject p_post_rm_n = ceng.snapshot_project();
        const bool ok_remove =
            !find_node_j(rm_n, "node_export_master").is_null() &&
            find_node_j(rm_n, "node_shot_" + dup_sid).is_null() &&
            p_post_rm_n.find_shot(dup_sid) == nullptr;

        tr.check("canvas_v2.bidirectional_stale_align_branch_fanout",
                 ok_create_remap && ok_unbind && ok_add_take_stale && ok_align &&
                 ok_branch && fan_links_ok && ok_layout_dims && ok_remove,
                 "remap=" + std::to_string(ok_create_remap) +
                 " unbind=" + std::to_string(ok_unbind) +
                 " stale=" + std::to_string(ok_add_take_stale) +
                 " align=" + std::to_string(ok_align) +
                 " branch=" + std::to_string(ok_branch) +
                 " fanout=" + std::to_string(fan_links_ok) +
                 " layout=" + std::to_string(ok_layout_dims) +
                 " remove=" + std::to_string(ok_remove));

        // 41g2. Duplicate offset + internal subgraph edges + one-step undo for clipboard paste
        {
            const auto pre_paste_g = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", false}}));
            const auto paste_r = parse_ok(ceng.call_tool("mutate_canvas_graph", {
                {"duplicateNodeIds", nlohmann::json::array({"scr_intro", s1_nid, s2_nid})},
                {"duplicateOffset", {{"x", 24.0}, {"y", -16.0}}},
                {"duplicateInternalEdges", true}
            }));
            const auto created_ids = paste_r.value("createdNodeIds", nlohmann::json::array());
            bool ok_paste_ids = created_ids.size() == 3;
            bool ok_paste_positions = ok_paste_ids;
            bool ok_paste_internal = ok_paste_ids;
            if (ok_paste_ids) {
                const std::array<std::string, 3> original_ids = {"scr_intro", s1_nid, s2_nid};
                for (size_t i = 0; i < original_ids.size(); ++i) {
                    const auto before = find_node_j(pre_paste_g, original_ids[i]);
                    const auto copied = find_node_j(paste_r, created_ids[i].get<std::string>());
                    ok_paste_positions = ok_paste_positions && !copied.is_null() &&
                        std::abs(copied.value("x", 0.0) - before.value("x", 0.0) - 24.0) < 0.01 &&
                        std::abs(copied.value("y", 0.0) - before.value("y", 0.0) + 16.0) < 0.01;
                }
                ok_paste_internal =
                    has_edge_between(paste_r, created_ids[0].get<std::string>(), created_ids[1].get<std::string>(), "flow") &&
                    has_edge_between(paste_r, created_ids[1].get<std::string>(), created_ids[2].get<std::string>(), "flow");
            }
            std::string original_internal_a, original_internal_b;
            for (const auto& edge : pre_paste_g.at("edges")) {
                if (edge.value("fromNodeId", "") == "scr_intro" && edge.value("toNodeId", "") == s1_nid) original_internal_a = edge.value("id", "");
                if (edge.value("fromNodeId", "") == s1_nid && edge.value("toNodeId", "") == s2_nid) original_internal_b = edge.value("id", "");
            }
            const auto has_edge_id = [](const nlohmann::json& graph, const std::string& id) {
                return !id.empty() && std::any_of(graph.at("edges").begin(), graph.at("edges").end(), [&](const auto& edge) {
                    return edge.value("id", "") == id;
                });
            };
            const auto paste_undone = parse_ok(ceng.call_tool("mutate_canvas_graph", {{"historyAction", "undo"}}));
            bool ok_paste_undo = ok_paste_ids && paste_undone.at("nodes").size() == pre_paste_g.at("nodes").size() &&
                has_edge_id(paste_undone, original_internal_a) && has_edge_id(paste_undone, original_internal_b);
            for (const auto& id : created_ids) {
                ok_paste_undo = ok_paste_undo && find_node_j(paste_undone, id.get<std::string>()).is_null();
            }
            const auto paste_redone = parse_ok(ceng.call_tool("mutate_canvas_graph", {{"historyAction", "redo"}}));
            bool ok_paste_redo = ok_paste_ids && has_edge_between(paste_redone, created_ids[0].get<std::string>(), created_ids[1].get<std::string>(), "flow") &&
                has_edge_between(paste_redone, created_ids[1].get<std::string>(), created_ids[2].get<std::string>(), "flow");
            for (const auto& edge : paste_redone.at("edges")) {
                if (edge.value("fromNodeId", "") == created_ids[0].get<std::string>() && edge.value("toNodeId", "") == created_ids[1].get<std::string>()) {
                    ok_paste_redo = ok_paste_redo && edge.value("id", "").rfind("edge_paste_", 0) == 0;
                }
            }
            const auto paste_reundone = parse_ok(ceng.call_tool("mutate_canvas_graph", {{"historyAction", "undo"}}));
            for (const auto& id : created_ids) {
                ok_paste_redo = ok_paste_redo && find_node_j(paste_reundone, id.get<std::string>()).is_null();
            }
            tr.check("canvas_v2_5.duplicate_offset_internal_edges_atomic",
                     ok_paste_ids && ok_paste_positions && ok_paste_internal && ok_paste_undo && ok_paste_redo,
                     "ids=" + std::to_string(ok_paste_ids) +
                     " offset=" + std::to_string(ok_paste_positions) +
                     " internal=" + std::to_string(ok_paste_internal) +
                     " atomic=" + std::to_string(ok_paste_undo) +
                     " redo=" + std::to_string(ok_paste_redo));
        }

        // 41h. Canvas v2.5: atomic undo/redo + passive autoSync preserves redo + set_active_take stale + assignCanvasPage
        const auto pre_move_g = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const double s1_x0 = find_node_j(pre_move_g, s1_nid).value("x", 0.0);
        parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"updateNodes", nlohmann::json::array({{{"id", s1_nid}, {"x", s1_x0 + 123.0}}})}
        }));
        const auto undone_g = parse_ok(ceng.call_tool("mutate_canvas_graph", {{"historyAction", "undo"}}));
        const bool ok_undo_pos =
            std::abs(find_node_j(undone_g, s1_nid).value("x", 0.0) - s1_x0) < 0.01 &&
            undone_g.value("canRedo", false);
        // Passive read-only get_canvas_graph(autoSync=true) MUST NOT wipe redo stack
        const auto synced_after_undo = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const bool ok_sync_keeps_redo = synced_after_undo.value("canRedo", false);
        const auto redone_g = parse_ok(ceng.call_tool("mutate_canvas_graph", {{"historyAction", "redo"}}));
        const bool ok_redo_pos = std::abs(find_node_j(redone_g, s1_nid).value("x", 0.0) - (s1_x0 + 123.0)) < 0.01;

        // Add takes to s1 (2 takes) & s2 (1 take), clear s2 stale, connect s1 -> s2, switch s1 active take -> s2 becomes stale again
        const auto t1a = parse_ok(ceng.call_tool("manage_takes", {
            {"action", "add"},
            {"shotId", s1_id},
            {"take", {{"outputPath", (tmp_dir / "s1_take_a.mp4").string()}, {"tier", "draft"}, {"durationSec", 3.0}}}
        }));
        const auto t1b = parse_ok(ceng.call_tool("manage_takes", {
            {"action", "add"},
            {"shotId", s1_id},
            {"take", {{"outputPath", (tmp_dir / "s1_take_b.mp4").string()}, {"tier", "draft"}, {"durationSec", 3.0}}}
        }));
        parse_ok(ceng.call_tool("manage_takes", {
            {"action", "add"},
            {"shotId", s2_id},
            {"take", {{"outputPath", (tmp_dir / "s2_take_a.mp4").string()}, {"tier", "draft"}, {"durationSec", 3.0}}}
        }));
        parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"connectEdges", nlohmann::json::array({{{"fromNodeId", s1_nid}, {"toNodeId", s2_nid}, {"port", "flow"}}})},
            {"clearStaleNodeIds", nlohmann::json::array({s2_nid})}
        }));
        parse_ok(ceng.call_tool("manage_takes", {
            {"action", "set_active"},
            {"shotId", s1_id},
            {"takeId", t1a.value("takeId", "")}
        }));
        const auto after_switch_g = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const auto s1_after_sw = find_node_j(after_switch_g, s1_nid);
        const auto s2_after_sw = find_node_j(after_switch_g, s2_nid);
        const bool ok_take_switch_stale =
            !t1b.value("takeId", "").empty() &&
            !s1_after_sw.value("data", nlohmann::json::object()).value("stale", true) &&
            s2_after_sw.value("data", nlohmann::json::object()).value("stale", false);

        // assignCanvasPage persists through sync_canvas_from_project(false)
        parse_ok(ceng.call_tool("mutate_canvas_graph", {
            {"assignCanvasPage", {{"nodeIds", nlohmann::json::array({s1_nid})}, {"pageId", "page_scene_a"}, {"pageTitle", "Scene A"}}}
        }));
        const auto pg_g = parse_ok(ceng.call_tool("get_canvas_graph", {{"autoSync", true}}));
        const auto s1_pg_data = find_node_j(pg_g, s1_nid).value("data", nlohmann::json::object());
        const bool ok_page_persist =
            s1_pg_data.value("canvasPageId", "") == "page_scene_a" &&
            s1_pg_data.value("canvasPageTitle", "") == "Scene A";

        tr.check("canvas_v2_5.undo_redo_take_switch_and_pages",
                 ok_undo_pos && ok_sync_keeps_redo && ok_redo_pos && ok_take_switch_stale && ok_page_persist,
                 "undo=" + std::to_string(ok_undo_pos) +
                 " keepsRedo=" + std::to_string(ok_sync_keeps_redo) +
                 " redo=" + std::to_string(ok_redo_pos) +
                 " takeStale=" + std::to_string(ok_take_switch_stale) +
                 " page=" + std::to_string(ok_page_persist));
    }

    // 42. DirectCut v2.3.0: Quiet-shot voice ref stripping, Auto-fix prompt lint, 6D take ranker & review memory
    {
        const std::string old_rw_env = test_get_env("DIRECTCUT_RANK_WEIGHTS_PATH");
        const fs::path tmp_weights = tmp_dir / "rank-weights.json";
        test_set_env("DIRECTCUT_RANK_WEIGHTS_PATH", directcut::path_to_utf8(tmp_weights), false);

        // 42a. shot_has_spoken_dialogue & --audio stripping
        StudioAsset voice_a;
        voice_a.id = "voice_hero";
        voice_a.kind = AssetKind::Audio;
        voice_a.name = "HeroVoice";
        voice_a.file_path = directcut::path_to_utf8(tmp_dir / "hero_voice.wav");
        touch_mock_file(directcut::utf8_to_path(voice_a.file_path), "wav");

        StudioShot silent_shot;
        silent_shot.id = "sh_silent";
        silent_shot.code = "S01";
        silent_shot.mode = ShotMode::Ref2VA;
        silent_shot.prompt = "A quiet courier speaking in this scene while walking down a sunlit lane.";
        silent_shot.generate_audio = true;
        silent_shot.refs.push_back({voice_a.id, "audio", "match", 1.0});

        StudioShot spoken_shot = silent_shot;
        spoken_shot.id = "sh_spoken";
        spoken_shot.dialogue = "Hello, morning train is arriving.";

        StudioShot keep_audio_shot = silent_shot;
        keep_audio_shot.id = "sh_keep_audio";
        keep_audio_shot.dials.push_back("keep_audio_ref");

        StudioShot tag_shot = silent_shot;
        tag_shot.prompt = "Warm café <d>Ready?</d> close-up.";

        StudioShot forced_silent = spoken_shot;
        forced_silent.dials.push_back("silent_shot");

        TelaConfig tcfg;
        const auto silent_args = build_tela_render_args(silent_shot, QualityTier::Draft, tcfg, "out_s.mp4", {voice_a});
        const auto spoken_args = build_tela_render_args(spoken_shot, QualityTier::Draft, tcfg, "out_d.mp4", {voice_a});
        const auto keep_args = build_tela_render_args(keep_audio_shot, QualityTier::Draft, tcfg, "out_k.mp4", {voice_a});
        const std::string silent_compiled = compile_shot_prompt_with_continuity(silent_shot, nullptr, nullptr);

        const bool ok_quiet =
            !shot_has_spoken_dialogue(silent_shot) &&
            shot_has_spoken_dialogue(spoken_shot) &&
            shot_has_spoken_dialogue(tag_shot) &&
            !shot_has_spoken_dialogue(forced_silent) &&
            !contains_arg_ending_with(silent_args, "hero_voice.wav") &&
            contains_arg_ending_with(spoken_args, "hero_voice.wav") &&
            contains_arg_ending_with(keep_args, "hero_voice.wav") &&
            silent_compiled.find("in this scene, silent without speaking") != std::string::npos;

        // 42b. Auto-fix prompt lint (CFG=1.0 negative, LoRA face over-description, dialogue pacing overload, unbound @mention)
        const auto lint_neg = lint_h3_prompt(
            "Bright street walk, no background music, without blur, no subtitle",
            ShotMode::FL2VA, 1.0, 3.0, "", false);
        const bool ok_lint_neg =
            !lint_neg.ok &&
            lint_neg.auto_fixable &&
            lint_neg.fixed_prompt.find("quiet ambient room tone") != std::string::npos &&
            lint_neg.fixed_prompt.find("crisp sharp focus") != std::string::npos &&
            lint_neg.fixed_prompt.find("clean unobstructed frame") != std::string::npos &&
            lint_neg.fixed_prompt.find("no subtitle") == std::string::npos;

        const auto lint_lora = lint_h3_prompt(
            "Portrait with oval face, double eyelids, high nose bridge, thin lips in sunlit studio",
            ShotMode::FL2VA, 1.0, 3.0, "", true);
        const bool ok_lint_lora =
            lint_lora.auto_fixable &&
            lint_lora.fixed_prompt.find("oval face") == std::string::npos &&
            lint_lora.fixed_prompt.find("double eyelids") == std::string::npos &&
            lint_lora.fixed_prompt.find("high nose bridge") == std::string::npos;

        const auto lint_pace = lint_h3_prompt(
            "Close up reaction shot.",
            ShotMode::FL2VA, 1.0, 1.0,
            "One two three four five six seven eight nine ten eleven twelve", false);
        const bool ok_lint_pace =
            lint_pace.recommended_frames >= 5 &&
            ((lint_pace.recommended_frames - 5) % 17 == 0);

        StudioAsset hero_a;
        hero_a.id = "asset_hero";
        hero_a.kind = AssetKind::Character;
        hero_a.name = "Hero";
        hero_a.file_path = directcut::path_to_utf8(tmp_dir / "hero.png");
        StudioShot mention_shot;
        mention_shot.id = "sh_mention";
        mention_shot.code = "S02";
        mention_shot.prompt = "@Hero greets @Ghost under warm sun.";
        mention_shot.first_frame_asset_id = hero_a.id;
        const auto unbound = find_unbound_at_mentions(mention_shot, {hero_a});
        const bool ok_mention = (unbound.size() == 1 && unbound[0].code == "unbound_at_mention");

        // 42c. 6D Take Auto-Ranker, CleanStretch, adaptive weights, and memory-backed review
        StudioShot rank_shot = spoken_shot;
        rank_shot.frames = 90; // ~3.75s @ 24fps
        rank_shot.fps = 24.0;

        ShotTake good_tk;
        good_tk.id = "tk_good";
        good_tk.duration_sec = 3.75;
        good_tk.has_audio = true;
        good_tk.extra_fields = {
            {"transcriptMatch", 0.95},
            {"frameDiffs", {0.04, 0.05, 0.04, 0.05, 0.04, 0.05, 0.04, 0.05, 0.04, 0.05, 0.04, 0.05, 0.04, 0.05}},
            {"sampleFps", 4.0},
            {"sharpnessVar", 140.0},
            {"consistencyScore", 92.0}
        };

        ShotTake bad_tk;
        bad_tk.id = "tk_bad";
        bad_tk.duration_sec = 4.0;
        bad_tk.has_audio = true;
        bad_tk.extra_fields = {
            {"transcriptMatch", 0.50}, // squared penalty -> 25
            {"frameDiffs", {0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.62, 0.04, 0.04, 0.04, 0.04}},
            {"sampleFps", 4.0},
            {"sharpnessVar", 40.0},
            {"consistencyScore", 60.0}
        };
        rank_shot.takes = {bad_tk, good_tk};

        const RankWeights def_w = load_rank_weights();
        const auto ranked = rank_shot_takes(rank_shot, {}, def_w);
        const bool ok_rank =
            ranked.size() == 2 &&
            ranked[0].take_id == "tk_good" &&
            std::abs(ranked[1].scores.words - 25.0) < 0.05 &&
            ranked[1].scores.cuts <= 55.0 &&
            ranked[1].clean_stretch.trimmed_artifact &&
            ranked[1].clean_stretch.duration_sec >= 1.5;

        const RankWeights updated_w = record_pick_and_update_weights(ranked[0].scores, {ranked[1].scores});
        const RankWeights reloaded_w = load_rank_weights();
        const bool ok_weights =
            updated_w.words > def_w.words &&
            updated_w.cuts > def_w.cuts &&
            std::abs(reloaded_w.words - updated_w.words) < 1e-4 &&
            reloaded_w.words >= 0.5 && reloaded_w.words <= 6.0;

        StudioShot mem_shot = rank_shot;
        const auto r1 = evaluate_review_memory(mem_shot, {{"unexpected_cut", "error", "hard cut"}}, {}, "revise_prompt");
        const auto r2_clean = evaluate_review_memory(mem_shot, {{"unexpected_cut", "error", "hard cut again"}}, ranked[1].clean_stretch, "revise_prompt");

        StudioShot mem_shot_split = rank_shot;
        evaluate_review_memory(mem_shot_split, {{"unexpected_cut", "error", "hard cut"}}, {}, "revise_prompt");
        const auto r2_split = evaluate_review_memory(mem_shot_split, {{"unexpected_cut", "error", "hard cut again"}}, {}, "revise_prompt");

        StudioShot mem_shot_ref = rank_shot;
        mem_shot_ref.active_take_id = "tk_good";
        evaluate_review_memory(mem_shot_ref, {{"identity", "warning", "face drift"}}, {}, "revise_prompt");
        const auto r2_ref = evaluate_review_memory(mem_shot_ref, {{"identity", "warning", "face drift again"}}, {}, "revise_prompt");

        StudioProject repair_project;
        StudioAsset repair_parent;
        repair_parent.id = "repair-hero";
        repair_parent.kind = AssetKind::Character;
        repair_parent.file_path = "hero.png";
        repair_project.assets.push_back(repair_parent);
        StudioAsset repair_front;
        repair_front.id = "repair-front";
        repair_front.kind = AssetKind::Character;
        repair_front.file_path = "front.png";
        repair_front.extra_fields = {{"parentAssetId", repair_parent.id}, {"referenceRole", "full_body"}, {"referenceView", "front"}, {"referenceWardrobeId", "day"}};
        StudioAsset repair_back = repair_front;
        repair_back.id = "repair-back";
        repair_back.file_path = "back.png";
        repair_back.extra_fields["referenceView"] = "back";
        repair_project.assets.push_back(repair_front);
        repair_project.assets.push_back(repair_back);
        mem_shot_ref.refs = {{repair_front.id, "full_body", "match", 1.0}};
        const auto repair_plan = build_review_repair_plan(mem_shot_ref, repair_project, r2_ref);
        const auto r3_ref = evaluate_review_memory(mem_shot_ref, {{"identity", "warning", "face drift third"}}, {}, "revise_prompt");
        const auto exhausted_plan = build_review_repair_plan(mem_shot_ref, repair_project, r3_ref);
        const bool repair_ok =
            repair_plan.value("dryRun", false) && repair_plan.value("strategy", "") == "change_reference" &&
            repair_plan.value("attempt", 0) == 2 && repair_plan.value("preserveActiveTakeId", "") == "tk_good" &&
            repair_plan["operations"].size() == 1 &&
            repair_plan["operations"][0]["referenceBindings"].size() == 1 &&
            repair_plan["operations"][0]["referenceBindings"][0].value("assetId", "") == "repair-back" &&
            !exhausted_plan.value("ok", true) &&
            exhausted_plan.value("code", "") == "retry_budget_exhausted" && exhausted_plan["operations"].empty();

        const bool ok_memory =
            !r1.recurring && r1.recommended_strategy == "revise_prompt" &&
            r2_clean.recurring && r2_clean.recommended_strategy == "use_clean_stretch" &&
            r2_split.recurring && r2_split.recommended_strategy == "split_action" &&
            r2_ref.recurring && r2_ref.recommended_strategy == "change_reference" && repair_ok &&
            r2_clean.history_count == 2;

        // 42d. MCP wiring check (lint_h3_prompt apply_fix + manage_takes rank/record_pick/review_memory)
        StudioMcpEngine v230_eng(directcut::path_to_utf8(tmp_dir / "v230_ws"));
        auto parse_v230 = [](const nlohmann::json& env) {
            return nlohmann::json::parse(env.at("content").at(0).at("text").get<std::string>());
        };
        const auto add_s = parse_v230(v230_eng.call_tool("add_shot", {
            {"mode", "fl2va"},
            {"prompt", "Sunlit room, no music, without blur"}
        }));
        const std::string v230_sid = add_s.value("shotId", "");
        const auto lint_applied = parse_v230(v230_eng.call_tool("lint_h3_prompt", {
            {"shot_id", v230_sid},
            {"apply_fix", true}
        }));
        const auto t_a = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "add"},
            {"shot_id", v230_sid},
            {"take", {{"outputPath", "a.mp4"}, {"tier", "draft"}, {"durationSec", 2.5}}}
        }));
        const auto t_b = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "add"},
            {"shot_id", v230_sid},
            {"take", {{"outputPath", "b.mp4"}, {"tier", "draft"}, {"durationSec", 1.0}}}
        }));
        const auto rank_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "rank"},
            {"shot_id", v230_sid},
            {"hintsByTake", {
                {t_a.value("takeId", ""), {{"consistencyScore", 95.0}}},
                {t_b.value("takeId", ""), {{"consistencyScore", 50.0}}}
            }}
        }));
        const auto identity_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "rank"}, {"shot_id", v230_sid}, {"identityAudit", true},
            {"takeIds", nlohmann::json::array({t_a.value("takeId", "")})}, {"identityMaxFrames", 3}
        }));
        const std::string identity_take_id = t_a.value("takeId", "");
        const bool identity_contract = identity_mcp.contains("identityAudits") &&
            identity_mcp["identityAudits"].contains(identity_take_id) &&
            !identity_mcp["identityAudits"][identity_take_id].value("status", "").empty() &&
            identity_mcp["identityAudits"][identity_take_id].contains("consistencySource") &&
            !identity_mcp.value("identityAuditStale", true);
        const auto pick_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "record_pick"},
            {"shot_id", v230_sid},
            {"take_id", t_a.value("takeId", "")}
        }));
        const auto mem1_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "review_memory"},
            {"shot_id", v230_sid},
            {"issues", nlohmann::json::array({{{"kind", "identity"}, {"message", "drift"}}})}
        }));
        const auto mem2_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "review_memory"},
            {"shot_id", v230_sid},
            {"issues", nlohmann::json::array({{{"kind", "identity"}, {"message", "drift again"}}})},
            {"clean_stretch", {{"inSec", 0.0}, {"outSec", 1.0}, {"durationSec", 1.0}, {"trimmedArtifact", true}, {"reason", "cut"}}}
        }));
        const auto before_exhausted = parse_v230(v230_eng.call_tool("manage_takes", {{"action", "list"}, {"shot_id", v230_sid}}));
        const auto mem3_mcp = parse_v230(v230_eng.call_tool("manage_takes", {
            {"action", "review_memory"}, {"shot_id", v230_sid}, {"applyRepair", true}, {"maxAttempts", 2},
            {"issues", nlohmann::json::array({{{"kind", "identity"}, {"message", "drift third"}}})}
        }));
        const auto after_exhausted = parse_v230(v230_eng.call_tool("manage_takes", {{"action", "list"}, {"shot_id", v230_sid}}));
        const bool repair_protocol_ok =
            mem2_mcp.value("dryRun", false) && mem2_mcp["repairPlan"].value("maxAttempts", 0) == 2 &&
            !mem3_mcp.value("ok", true) && mem3_mcp.value("code", "") == "retry_budget_exhausted" &&
            !mem3_mcp.value("repairApplied", true) &&
            before_exhausted["takes"].size() == after_exhausted["takes"].size();
        const bool ok_mcp =
            lint_applied.value("appliedFix", false) && identity_contract && repair_protocol_ok &&
            rank_mcp.value("bestTakeId", "") == t_a.value("takeId", "") &&
            pick_mcp.value("updated", false) &&
            !mem1_mcp.value("recurring", true) &&
            mem2_mcp.value("recurring", false) &&
            mem2_mcp.value("recommendedStrategy", "") == "change_reference";

        if (old_rw_env.empty()) test_set_env("DIRECTCUT_RANK_WEIGHTS_PATH", "", true);
        else test_set_env("DIRECTCUT_RANK_WEIGHTS_PATH", old_rw_env, false);

        tr.check("v230.quiet_shots_autofix_lint_and_6d_ranker",
                 ok_quiet && ok_lint_neg && ok_lint_lora && ok_lint_pace && ok_mention &&
                 ok_rank && ok_weights && ok_memory && ok_mcp,
                 "quiet=" + std::to_string(ok_quiet) +
                 " lintNeg=" + std::to_string(ok_lint_neg) +
                 " lintLora=" + std::to_string(ok_lint_lora) +
                 " lintPace=" + std::to_string(ok_lint_pace) +
                 " mention=" + std::to_string(ok_mention) +
                 " rank=" + std::to_string(ok_rank) +
                 " weights=" + std::to_string(ok_weights) +
                 " memory=" + std::to_string(ok_memory) +
                 " mcp=" + std::to_string(ok_mcp));
    }

    // 57. v2.4.0: 8m x 8m 2D blocking compiler, 12 coverage plans, overnight batch hunt & dailies,
    // website sizzle extractor/blueprint, and 5 remote/cloud provider presets.
    {
        // 57a. 2D blocking geometry compiler & Stage3D bidirectional sync
        const nlohmann::json blk_raw = {
            {"environment", "Sunlit courtyard pavilion"},
            {"actors", nlohmann::json::array({
                {{"id", "a1"}, {"name", "Lin"}, {"roleTag", "lead"}, {"x", -0.75}, {"z", 0.9},
                 {"yawDeg", 120}, {"moveToX", -0.2}, {"moveToZ", 0.6}, {"gazeTargetId", "a2"}, {"color", "#38bdf8"}},
                {{"id", "a2"}, {"name", "Su"}, {"roleTag", "rival"}, {"x", 0.85}, {"z", -1.0},
                 {"yawDeg", -120}, {"moveToX", 0.85}, {"moveToZ", -1.0}, {"gazeTargetId", "a1"}, {"color", "#f59e0b"}},
                {{"id", "a3"}, {"name", "Guard"}, {"roleTag", "bg"}, {"x", 0.0}, {"z", 3.8},
                 {"yawDeg", 0}, {"moveToX", 0.0}, {"moveToZ", 3.8}, {"gazeTargetId", "a1"}, {"color", "#64748b"}}
            })},
            {"camera", {{"id", "cam_a"}, {"label", "Main 28mm"}, {"x", 0.0}, {"z", 2.4},
                        {"yawDeg", 0.0}, {"focalMm", 28.0}, {"heightM", 1.55}}},
            {"expectedAxisSide", "positive"}
        };
        const auto norm_b = normalize_blocking_2d_json(blk_raw);
        const auto comp_b = compile_2d_blocking_prompt(blk_raw);
        const auto lint_b = lint_h3_prompt(comp_b.value("promptEn", ""), ShotMode::FL2VA, 1.0);

        nlohmann::json blk_cross = blk_raw;
        blk_cross["camera"]["z"] = -3.8;
        const auto comp_cross = compile_2d_blocking_prompt(blk_cross);

        const auto s3_sync = sync_blocking_2d_with_stage3d(norm_b, "2d_to_3d");
        const auto b2_sync = sync_blocking_2d_with_stage3d(s3_sync.at("stage3d"), "3d_to_2d");

        bool ok_zones = false;
        if (comp_b.contains("actors") && comp_b.at("actors").size() == 3) {
            const auto& pa0 = comp_b.at("actors")[0];
            const auto& pa1 = comp_b.at("actors")[1];
            const auto& pa2 = comp_b.at("actors")[2];
            ok_zones = pa0.value("screenZone", "") == "screen-left" &&
                       pa0.value("depthBand", "") == "foreground" &&
                       pa0.value("inFrustum", false) &&
                       pa1.value("screenZone", "") == "center-right" &&
                       pa1.value("depthBand", "") == "midground" &&
                       pa1.value("inFrustum", false) &&
                       !pa2.value("inFrustum", true);
        }
        const bool ok_blocking =
            norm_b.value("stageWidthM", 0.0) == 8.0 &&
            norm_b.value("stageDepthM", 0.0) == 8.0 &&
            comp_b.value("ok", false) &&
            comp_b.value("axis180Ok", false) &&
            !comp_cross.value("axis180Ok", true) &&
            ok_zones &&
            lint_b.ok &&
            s3_sync.value("ok", false) &&
            s3_sync.at("stage3d").at("actors").size() == 3 &&
            b2_sync.value("ok", false) &&
            b2_sync.at("blocking2d").at("actors").size() == 3;

        // 57b. 12 classic coverage plans
        const auto cov_list = list_coverage_plans_json();
        const std::vector<std::string> expected_plans = {
            "dialogue_ots_pair", "three_way_standoff", "corridor_walk_and_talk", "reveal_push_in",
            "table_negotiation", "chase_intercept", "solo_monologue_arc", "doorway_entrance_hook",
            "product_hero_tvc", "stage_performance_cut", "martial_clash_exchange", "cliffhanger_exit"
        };
        std::set<std::string> got_plans;
        bool ok_cov_meta = (cov_list.is_array() && cov_list.size() == 12);
        for (const auto& p : cov_list) {
            got_plans.insert(p.value("id", ""));
            const int sc = p.value("shotCount", 0);
            if (sc < 3 || sc > 4) ok_cov_meta = false;
        }
        for (const auto& id : expected_plans) {
            if (!got_plans.count(id)) ok_cov_meta = false;
        }

        StudioProject cov_proj = StudioProject::make_default("v240_cov");
        StudioAsset char_a;
        char_a.id = "asset_lead";
        char_a.kind = AssetKind::Character;
        char_a.name = "LeadA";
        cov_proj.assets.push_back(char_a);

        std::string cov_err;
        const auto cov_apply = apply_coverage_plan_to_project(cov_proj, "dialogue_ots_pair", {{"aspectRatio", "9:16"}}, &cov_err);
        std::string cov_bad_err;
        const auto cov_bad = apply_coverage_plan_to_project(cov_proj, "nonexistent_plan", {}, &cov_bad_err);

        std::set<std::string> node_ids;
        for (const auto& n : cov_proj.canvas.nodes) node_ids.insert(n.id);
        bool ok_cov_edges = !cov_proj.canvas.edges.empty();
        bool has_flow_edge = false;
        bool has_ref_edge = false;
        for (const auto& e : cov_proj.canvas.edges) {
            if (!node_ids.count(e.from_node_id) || !node_ids.count(e.to_node_id)) ok_cov_edges = false;
            if (e.port == "flow") has_flow_edge = true;
            if (e.port == "ref") has_ref_edge = true;
        }
        bool ok_cov_shots = (cov_proj.shots.size() == 4);
        for (const auto& sh : cov_proj.shots) {
            if (!sh.extra_fields.contains("blocking2d") ||
                sh.extra_fields.value("coveragePlanId", "") != "dialogue_ots_pair" ||
                !lint_h3_prompt(sh.prompt, sh.mode, 1.0).ok) {
                ok_cov_shots = false;
            }
        }
        const bool ok_coverage =
            ok_cov_meta &&
            cov_apply.value("ok", false) &&
            !cov_bad.value("ok", true) &&
            !cov_bad_err.empty() &&
            ok_cov_shots &&
            cov_proj.shots[0].cut_to_next.kind == "action" &&
            ok_cov_edges && has_flow_edge && has_ref_edge;

        // 57c. Overnight Batch Hunt & Morning Dailies Report (isolated weights path)
        const std::string iso_weights_path = directcut::path_to_utf8(tmp_dir / "v240_overnight_weights.json");
        std::string hunt_err;
        const auto hunt_low = plan_overnight_hunt_variants(cov_proj, {{"variantsPerShot", 1}, {"strategy", "balanced"}}, &hunt_err);
        const auto hunt_high = plan_overnight_hunt_variants(cov_proj, {{"variantsPerShot", 20}, {"strategy", "lighting_micro"}}, &hunt_err);
        bool ok_hunt_prompts = hunt_low.value("ok", false) && hunt_low.value("variantsPerShot", 0) == 2 &&
                               hunt_high.value("ok", false) && hunt_high.value("variantsPerShot", 0) == 12 &&
                               hunt_low.value("totalVariants", 0) == 8;
        for (const auto& j : hunt_low.at("jobs")) {
            if (!lint_h3_prompt(j.value("prompt", ""), ShotMode::FL2VA, 1.0).ok) ok_hunt_prompts = false;
        }

        auto& s0 = cov_proj.shots[0];
        ShotTake t_win;
        t_win.id = "tk_win";
        t_win.output_path = "win.mp4";
        t_win.duration_sec = 3.0;
        t_win.has_audio = true;
        t_win.extra_fields = {
            {"transcriptMatch", 0.98},
            {"sharpnessVar", 300.0},
            {"consistencyScore", 96.0},
            {"frameDiffs", {0.06, 0.08, 0.07, 0.09, 0.08, 0.07, 0.08, 0.07, 0.08, 0.07, 0.08}},
            {"sampleFps", 4.0}
        };
        ShotTake t_lose;
        t_lose.id = "tk_lose";
        t_lose.output_path = "lose.mp4";
        t_lose.duration_sec = 3.0;
        t_lose.has_audio = true;
        t_lose.extra_fields = {
            {"transcriptMatch", 0.45},
            {"sharpnessVar", 35.0},
            {"consistencyScore", 55.0},
            {"frameDiffs", {0.03, 0.03, 0.03, 0.03, 0.65, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03}},
            {"sampleFps", 4.0}
        };
        s0.dialogue = "Hold steady right there";
        s0.takes = {t_lose, t_win};

        const auto dailies = build_overnight_dailies_report(cov_proj, {{"weightsPath", iso_weights_path}});
        const auto applied = apply_overnight_dailies_winners(cov_proj, {{"weightsPath", iso_weights_path}});
        const bool ok_overnight =
            ok_hunt_prompts &&
            dailies.value("ok", false) &&
            dailies.value("shotsWithTakes", 0) == 1 &&
            dailies.at("shots")[0].value("recommendedTakeId", "") == "tk_win" &&
            dailies.at("shots")[0].at("top3").size() == 2 &&
            dailies.value("summaryMarkdown", "").find("Overnight Dailies Report") != std::string::npos &&
            applied.value("ok", false) &&
            applied.value("appliedCount", 0) == 1 &&
            applied.value("weightsUpdated", false) &&
            s0.active_take_id.has_value() && *s0.active_take_id == "tk_win" &&
            s0.extra_fields.contains("cleanStretch") &&
            fs::exists(directcut::utf8_to_path(iso_weights_path));

        // 57d. Website Sizzle grounded extractor & 5-act blueprint
        const std::string sample_html =
            "<!doctype html><html><head>"
            "<title>PulseBoard &amp; Co</title>"
            "<meta name=\"description\" content=\"Fast local sprint tracking &mdash; built for small teams\">"
            "<meta property=\"og:title\" content=\"PulseBoard\">"
            "<meta name=\"theme-color\" content=\"#1e40af\">"
            "<style>.btn{color:#1e40af;background:#10b981;} .bad{color:#ffffff;}</style>"
            "<script>window.secret='IGNORE_ME_SCRIPT';</script>"
            "</head><body>"
            "<h1>PulseBoard</h1>"
            "<h2>Offline-first planning board</h2>"
            "<ul><li>Instant keyboard triage</li><li>Zero-latency local search</li></ul>"
            "</body></html>";
        std::string siz_err;
        const auto siz_info = analyze_website_sizzle_source({{"html", sample_html}, {"url", "https://pulseboard.example"}}, &siz_err);
        StudioProject siz_proj = StudioProject::make_default("v240_sizzle");
        const auto siz_bp = build_sizzle_storyboard_and_timeline_spec(
            &siz_proj,
            {{"analysis", siz_info}, {"durationSec", 15}, {"aspectRatio", "9:16"}},
            &siz_err);
        bool ok_sizzle_acts = siz_bp.value("ok", false) &&
                              siz_bp.at("acts").size() == 5 &&
                              siz_bp.at("acts")[0].value("title", "") == "01 Hook Headline" &&
                              siz_bp.at("acts")[4].value("title", "") == "05 Brand CTA End Card" &&
                              siz_proj.shots.size() == 5 &&
                              siz_proj.canvas.nodes.size() == 5 &&
                              siz_proj.canvas.edges.size() == 4;
        for (const auto& act : siz_bp.at("acts")) {
            if (!lint_h3_prompt(act.value("prompt", ""), ShotMode::T2VA, 1.0).ok) ok_sizzle_acts = false;
        }
        const std::string siz_dump = siz_info.dump();
        const bool ok_sizzle =
            siz_info.value("ok", false) &&
            siz_info.value("productName", "") == "PulseBoard" &&
            siz_info.value("title", "") == "PulseBoard & Co" &&
            siz_info.value("description", "").find("\xE2\x80\x94") != std::string::npos &&
            siz_info.value("brandColor", "") == "#1e40af" &&
            siz_info.value("accentColor", "") == "#10b981" &&
            siz_dump.find("IGNORE_ME_SCRIPT") == std::string::npos &&
            siz_info.at("highlights").size() >= 2 &&
            siz_bp.at("timelineSpec").at("tracks").at("video").size() == 5 &&
            std::abs(siz_bp.value("durationSec", 0.0) - 15.0) < 0.01 &&
            ok_sizzle_acts;

        // 57e. 5 remote/cloud provider quick presets
        const auto presets = list_provider_presets_json();
        const std::vector<std::string> expected_presets = {
            "self_hosted_cloud_tela", "lan_workstation_tela", "openrouter_vlm",
            "openai_compatible_vlm", "local_ollama_vlm"
        };
        std::set<std::string> got_presets;
        bool ok_presets = (presets.is_array() && presets.size() == 5);
        for (const auto& pr : presets) {
            got_presets.insert(pr.value("id", ""));
            if (!pr.value("zeroBundledWeights", false)) ok_presets = false;
        }
        for (const auto& pid : expected_presets) {
            if (!got_presets.count(pid)) ok_presets = false;
        }

        tr.check("v240.blocking2d_coverage12_overnight_and_sizzle",
                 ok_blocking && ok_coverage && ok_overnight && ok_sizzle && ok_presets,
                 "blocking=" + std::to_string(ok_blocking) +
                 " coverage=" + std::to_string(ok_coverage) +
                 " overnight=" + std::to_string(ok_overnight) +
                 " sizzle=" + std::to_string(ok_sizzle) +
                 " presets=" + std::to_string(ok_presets));
    }

    // 58. Tela v0.5.26: inplace_refine (--latent-upscaler none:denoise=0.40:steps=4), --stop-preview, --save-request & fixed->on
    {
        TelaConfig cfg26;
        StudioShot s26;
        s26.mode = ShotMode::T2VA;
        s26.video_engine = "h3_fl2va";
        s26.two_stage_upscaler = "inplace_refine";
        s26.spectral_mode = "fixed";
        s26.prompt = "Calm coastal sunrise with gentle wave ripples.";
        s26.frames = 39;
        s26.extra_fields = {
            {"stopAfterStep", 2},
            {"stopPreviewPath", "early_preview.mp4"},
            {"saveRequestPath", "cached_req.safetensors"}
        };
        const auto a26 = build_tela_render_args(s26, QualityTier::Draft, cfg26, "out26.mp4", {});
        auto has_pair = [&](const std::string& flag, const std::string& val) {
            for (size_t i = 0; i + 1 < a26.size(); ++i) {
                if (a26[i] == flag && a26[i + 1] == val) return true;
            }
            return false;
        };
        const bool ok26 =
            has_pair("--latent-upscaler", "none:denoise=0.40:steps=4") &&
            has_pair("--stop-after-step", "2") &&
            has_pair("--stop-preview", "early_preview.mp4") &&
            has_pair("--save-request", "cached_req.safetensors") &&
            has_pair("--spectral", "on");
        tr.check("v0526.tela_pull_serve_free_inplace_refine_and_stop_preview", ok26);
    }

    // 59. v2.10.0 Article Hardening: zh-Windows PROGRAMFILES strip, oil/backlight lint, low-VRAM spill/VAE & <=1024 ref guard
    {
        TelaRuntime env_rt;
        const auto env_map = env_rt.build_child_env();
        const bool strips_pf =
            env_map.count("PROGRAMFILES") == 1 && env_map.at("PROGRAMFILES") == "\x01UNSET" &&
            env_map.count("PROGRAMW6432") == 1 && env_map.at("PROGRAMW6432") == "\x01UNSET";
        tr.check("v210.tela_child_env_strips_programfiles_for_zh_windows", strips_pf);

        const auto lr = lint_h3_prompt(
            "Outdoor cafe backlit window behind subject, dewy glossy skin, handheld candid portrait.",
            ShotMode::T2VA,
            1.0
        );
        bool saw_oil = false;
        bool saw_back = false;
        for (const auto& iss : lr.issues) {
            if (iss.rule == "lifelike_oil_glare_term") saw_oil = true;
            if (iss.rule == "lifelike_backlight_trap") saw_back = true;
        }
        tr.check("v210.lint_oil_glare_and_backlight_trap",
                 saw_oil && saw_back &&
                 lr.fixed_prompt.find("dewy") == std::string::npos &&
                 lr.fixed_prompt.find("backlit window behind subject") == std::string::npos);

        TelaConfig low_cfg;
        low_cfg.vram_tier_preset = "vram_6_8g";
        low_cfg.vram_budget = "5.5G";
        low_cfg.spill_dir = directcut::path_to_utf8(tmp_dir / "nvme_spill");
        low_cfg.video_vae_quant = "vae-video-dec=int8:bf16";
        low_cfg.allow_low_vram_spectral = true;
        low_cfg.auto_downscale_refs_1024 = true;

        StudioShot low_shot;
        low_shot.mode = ShotMode::T2VA;
        low_shot.prompt = "Calm coastal morning walk, natural matte skin texture, soft side window light.";
        low_shot.frames = 49;
        const auto low_args = build_tela_render_args(low_shot, QualityTier::Draft, low_cfg, "low6g.mp4", {});
        auto has_kv = [&](const std::string& k, const std::string& v) {
            for (size_t i = 0; i + 1 < low_args.size(); ++i) {
                if (low_args[i] == k && low_args[i + 1] == v) return true;
            }
            return false;
        };

        // Write a tiny valid-header 512x512 PNG (passes through untouched)
        const std::string small_png = directcut::path_to_utf8(tmp_dir / "ref_512.png");
        {
            const unsigned char hdr[24] = {
                0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
                0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
                0x00, 0x00, 0x02, 0x00, // width = 512
                0x00, 0x00, 0x02, 0x00  // height = 512
            };
            std::ofstream pf(directcut::utf8_to_path(small_png), std::ios::binary);
            pf.write(reinterpret_cast<const char*>(hdr), sizeof(hdr));
        }
        const std::string pass_ref = prepare_ref_image_1024_aligned(small_png, directcut::path_to_utf8(tmp_dir / "refcache"), 1024);

        // Also test a real oversized non-16-aligned PNG (1333x2001) in a UTF-8 path -> auto-downscaled <=1024 & 16px aligned + cached!
        bool big_downscale_ok = true;
        std::string big_detail = "no_ffmpeg";
        const std::string ff_bin = resolve_ffmpeg_executable();
        if (!ff_bin.empty()) {
            const std::string big_png = directcut::path_to_utf8(tmp_dir / directcut::utf8_to_path("ref_\xE4\xB8\xAD\xE6\x96\x87_1333x2001.png"));
            const auto gr = run_external_process(
                ff_bin,
                {"-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x4477aa:s=1333x2001:d=0.04", "-frames:v", "1", big_png},
                {}, {}, 30, nullptr);
            if (gr.exit_code == 0 && fs::exists(directcut::utf8_to_path(big_png))) {
                const std::string cache_d = directcut::path_to_utf8(tmp_dir / "refcache");
                const std::string d1 = prepare_ref_image_1024_aligned(big_png, cache_d, 1024);
                const std::string d2 = prepare_ref_image_1024_aligned(big_png, cache_d, 1024);
                const auto pb = probe_media_file(d1, false);
                big_detail = "scaled=" + std::to_string(pb.width) + "x" + std::to_string(pb.height) + " cached=" + std::to_string(d1 == d2);
                big_downscale_ok =
                    (d1 != big_png) && (d1 == d2) &&
                    pb.width > 0 && pb.height > 0 &&
                    pb.width <= 1024 && pb.height <= 1024 &&
                    (pb.width % 16 == 0) && (pb.height % 16 == 0);
            } else {
                big_downscale_ok = false;
                big_detail = "ffmpeg_gen_failed_rc=" + std::to_string(gr.exit_code);
            }
        }
        const bool low_ok =
            has_kv("--spill-dir", low_cfg.spill_dir) &&
            has_kv("--quant", "vae-video-dec=int8:bf16") &&
            has_kv("--spectral", "on") &&
            pass_ref == small_png &&
            big_downscale_ok;
        tr.check("v210.low_vram_spill_dir_quant_vae_and_ref1024_guard", low_ok, big_detail);
    }

    {
        TelaConfig rcfg;
        LocalTelaConfig lcfg;
        StudioShot img_s;
        img_s.mode = ShotMode::Image;
        img_s.image_model = "h3_image";
        img_s.prompt = "test cat";
        img_s.width = 1024; img_s.height = 1024; img_s.steps = 8;
        const auto rec1 = build_serve_recipe_image(img_s, rcfg, lcfg);
        StudioShot img_s2 = img_s;
        img_s2.prompt = "another dog"; img_s2.seed = 999; img_s2.width = 1536; img_s2.steps = 12;
        const auto rec2 = build_serve_recipe_image(img_s2, rcfg, lcfg);
        bool has_image_vae = false, has_bare_vae = false;
        for (size_t i = 0; i < rec1.serve_args.size(); ++i) {
            if (rec1.serve_args[i] == "--image-vae") has_image_vae = true;
            if (rec1.serve_args[i] == "--vae") has_bare_vae = true;
        }
        tr.check("RESIDENCY.recipe_key_stability_and_image_vae_flag",
                 rec1.ok && rec2.ok && rec1.residency_key == rec2.residency_key && has_image_vae && !has_bare_vae,
                 rec1.reject_reason);

        lcfg.vram_budget = "6gb";
        const auto rec_low = build_serve_recipe_image(img_s, rcfg, lcfg);
        bool has_budget_flag = false, has_cg_low = false;
        for (size_t i = 0; i < rec_low.serve_args.size(); ++i) {
            if (rec_low.serve_args[i] == "--vram-budget") has_budget_flag = true;
            if (rec_low.serve_args[i] == "--cuda-graph") has_cg_low = true;
        }
        tr.check("RESIDENCY.vram_budget_disables_cuda_graph_and_changes_key",
                 rec_low.ok && rec_low.residency_key != rec1.residency_key && has_budget_flag && !has_cg_low, "");

        StudioShot vs;
        vs.mode = ShotMode::T2VA; vs.prompt = "ocean wave"; vs.frames = 39;
        const LocalTelaConfig def_local;
        const auto vrec = build_serve_recipe_video(vs, QualityTier::Draft, rcfg, def_local, {});
        LocalTelaConfig vq_local;
        vq_local.video_vae_quant = "int8:bf16";
        const auto vrec_q = build_serve_recipe_video(vs, QualityTier::Draft, rcfg, vq_local, {});
        bool has_dec_quant = false;
        for (const auto& a : vrec_q.serve_args) if (a == "vae-video-dec=int8:bf16") has_dec_quant = true;
        tr.check("RESIDENCY.video_recipe_and_vae_quant",
                 vrec.ok && vrec_q.ok && has_dec_quant && vrec.residency_key != vrec_q.residency_key, vrec.reject_reason);

        vs.mode = ShotMode::FL2VA;
        StudioAsset fa, la;
        fa.id = "ff1"; fa.file_path = "C:/tmp/ff.png";
        la.id = "lf1"; la.file_path = "C:/tmp/lf.png";
        vs.first_frame_asset_id = "ff1"; vs.last_frame_asset_id = "lf1";
        const auto fl_rec = build_serve_recipe_video(vs, QualityTier::Draft, rcfg, def_local, {fa, la});
        vs.refs.push_back(ShotRefBinding{.asset_id = "ff1", .role = "ref", .size_mode = "match"});
        const auto ref_rej = build_serve_recipe_video(vs, QualityTier::Draft, rcfg, def_local, {fa, la});
        tr.check("RESIDENCY.fl2va_eligible_and_refs_rejected_honestly",
                 fl_rec.ok && !ref_rej.ok && !ref_rej.reject_reason.empty(), ref_rej.reject_reason);

        LocalTelaConfig pol_local;
        pol_local.residency_mode = "idle_timeout"; pol_local.residency_idle_seconds = 45;
        const auto pol = resolve_model_residency_policy(pol_local, 98000);
        ModelResidencyPolicy u_pol;
        u_pol.mode = "unload_after_each"; u_pol.unload_granularity = "soft";
        tr.check("RESIDENCY.policy_resolution_and_unload_guard",
                 pol.mode == "idle_timeout" && pol.idle_seconds == 45 &&
                 decide_post_job_residency_action(u_pol, false, 1, 5.0, 0, 0, 0) == "keep" &&
                 decide_post_job_residency_action(u_pol, true, 0, 5.0, 0, 0, 0) == "keep" &&
                 decide_post_job_residency_action(u_pol, false, 0, 0.5, 0, 0, 0) == "keep" &&
                 decide_post_job_residency_action(u_pol, false, 0, 3.0, 1, 0, 0) == "keep" &&
                 decide_post_job_residency_action(u_pol, false, 0, 3.0, 0, 0, 0) == "free", "");

        int maj = 0, min = 0, pat = 0;
        const bool v_ok = parse_tela_semver("sfumato tela 0.6.1 (abi v5)", maj, min, pat);
        tr.check("RESIDENCY.semver_gate_parsing",
                 v_ok && maj == 0 && min == 6 && pat == 1 &&
                 tela_version_supports_residency("sfumato tela 0.6.1 (abi v5)") &&
                 tela_version_supports_residency("0.5.26") &&
                 !tela_version_supports_residency("sfumato tela 0.5.23 (abi v5)") &&
                 !tela_version_supports_residency("") &&
                 tela_version_at_least("0.6.0", 0, 6, 0) && !tela_version_at_least("0.5.26", 0, 6, 0), "");

        StudioShot es;
        es.mode = ShotMode::T2VA; es.frames = 39; es.prompt = "flying over mountains";
        es.extra_fields = {{"stopAfterStep", 2}, {"saveLatent", true}, {"prefixNoiseAug", 0.08}};
        const auto es_args = build_tela_render_args(es, QualityTier::Draft, rcfg, "out_es.mp4", {});
        auto has_pair = [](const std::vector<std::string>& a, const std::string& k, const std::string& v) {
            for (size_t i = 0; i + 1 < a.size(); ++i) if (a[i] == k && a[i + 1] == v) return true;
            return false;
        };
        const bool es_k = has_pair(es_args, "--stop-after-step", "2") &&
            std::find(es_args.begin(), es_args.end(), "--stop-preview") != es_args.end() &&
            es_args.back().size() >= 12 && es_args.back().substr(es_args.back().size() - 12) == ".safetensors" &&
            std::find(es_args.begin(), es_args.end(), "--prefix-noise-aug") != es_args.end();

        StudioShot rs = es;
        rs.extra_fields = {{"resumeFromLatent", "lat_seg.safetensors"}, {"resumeStep", 2}};
        const auto rs_args = build_tela_render_args(rs, QualityTier::Draft, rcfg, "res.mp4", {});
        const bool rs_k = has_pair(rs_args, "--canvas", "lat_seg.safetensors") && has_pair(rs_args, "--resume-step", "2") &&
            std::find(rs_args.begin(), rs_args.end(), "--extend") == rs_args.end();

        StudioShot ex = es;
        ex.extra_fields = {{"extendFromPath", "prev.safetensors"}, {"extendFrames", 56}, {"extendPosition", "tail"}};
        const auto ex_args = build_tela_render_args(ex, QualityTier::Draft, rcfg, "ex.mp4", {});
        const bool ex_k = has_pair(ex_args, "--extend", "prev.safetensors:56:tail");

        StudioShot pna_cn = ex;
        pna_cn.facefix = true;
        pna_cn.extra_fields["prefixNoiseAug"] = 0.1;
        const auto pna_args = build_tela_render_args(pna_cn, QualityTier::Draft, rcfg, "x.mp4", {});
        tr.check("DC_F18.early_stop_resume_extend_and_prefix_noise_args",
                 es_k && rs_k && ex_k && std::find(pna_args.begin(), pna_args.end(), "--prefix-noise-aug") == pna_args.end(),
                 "");

        const auto dargs = build_tela_decode_args({"a.safetensors", "b.safetensors", "c.safetensors"}, {"auto", "22"}, "merged.mp4", rcfg);
        const auto dargs_one = build_tela_decode_args({"a.safetensors", "b.safetensors"}, {"auto"}, "merged.mp4", rcfg);
        tr.check("DC_F18.decode_args_subcommand_and_overlaps",
                 dargs.size() > 6 && dargs[0] == "__RAW_SUBCOMMAND__" && dargs[1] == "decode" &&
                 std::find(dargs.begin(), dargs.end(), "b.safetensors:overlap=auto") != dargs.end() &&
                 std::find(dargs.begin(), dargs.end(), "c.safetensors:overlap=22") != dargs.end() &&
                 dargs.back() == "merged.mp4" &&
                 std::find(dargs_one.begin(), dargs_one.end(), "--overlap") != dargs_one.end(), "");
    }

    {
        const std::vector<directcut::IdentityReferenceEmbedding> refs = {
            {"chr-a", {1.0f, 0.0f}, {1.0f, 0.0f}}, {"chr-b", {0.0f, 1.0f}, {0.0f, 1.0f}}
        };
        const std::vector<directcut::FaceIdentitySample> faces = {
            {0.0, directcut::FaceBox{0.1, 0.1, 0.2, 0.2, 0.9}, {1.0f, 0.0f}, "front", {1.0f, 0.0f}},
            {0.0, directcut::FaceBox{0.6, 0.1, 0.2, 0.2, 0.9}, {0.0f, 1.0f}, "front", {0.0f, 1.0f}},
            {1.0, directcut::FaceBox{0.1, 0.1, 0.2, 0.2, 0.9}, {1.0f, 0.0f}, "front", {1.0f, 0.0f}},
            {1.0, directcut::FaceBox{0.6, 0.1, 0.2, 0.2, 0.9}, {0.0f, 1.0f}, "front", {0.0f, 1.0f}}
        };
        const auto evaluated = evaluate_identity_samples(faces, refs, 2);
        const auto no_faces = evaluate_identity_samples({}, refs, 3);
        const auto ambiguous = evaluate_identity_samples({
            {0.0, directcut::FaceBox{0.1, 0.1, 0.2, 0.2, 0.9}, {1.0f, 0.0f}, "front"}
        }, {{"chr-a", {1.0f, 0.0f}}, {"chr-b", {1.0f, 0.0f}}}, 1);
        StudioShot score_shot;
        score_shot.mode = ShotMode::Image;
        ShotTake score_take_asset;
        score_take_asset.width = 640;
        score_take_asset.height = 360;
        score_take_asset.extra_fields["identityScore"] = 91.0;
        const auto external_score = score_take(score_shot, score_take_asset, RankWeights{}, {{"consistencyScore", 77.0}});
        tr.check("features.character_identity_tracks_and_observability",
                 evaluated.status == "pass" && evaluated.tracks.size() == 2 &&
                 evaluated.tracks[0].sample_count == 2 && evaluated.tracks[1].sample_count == 2 &&
                 std::abs(evaluated.coverage - 1.0) < 1e-9 && evaluated.identity_score > 99.0 &&
                 evaluated.wardrobe_score == 100.0 && evaluated.wardrobe_method == "dino_clip" &&
                 no_faces.status == "not_observable" && no_faces.identity_score == 0.0 &&
                 ambiguous.status == "ambiguous_cast" &&
                 external_score.scores.consistency == 77.0 && external_score.consistency_source == "external_hint",
                 "evaluated=" + evaluated.status + " no_faces=" + no_faces.status + " ambiguous=" + ambiguous.status);
    }

    fs::remove_all(tmp_dir, ec);
    std::cout << "\nSTUDIO SELFTEST " << (tr.failed == 0 ? "OK" : "FAILED")
              << " (" << tr.passed << "/" << (tr.passed + tr.failed) << " passed, "
              << tr.failed << " failed)\n";
    return tr.failed == 0 ? 0 : 1;
}

std::atomic<bool> g_stop_serve{false};

void on_sig_stop(int) {
    g_stop_serve.store(true, std::memory_order_release);
}

#ifdef _WIN32
BOOL WINAPI on_ctrl_event(DWORD) {
    g_stop_serve.store(true, std::memory_order_release);
    return TRUE;
}
#endif

int run_serve_cmd(const std::vector<std::string>& args) {
    uint16_t port = directstudio::StudioMcpEngine::kDefaultPort;
    std::string workspace;
    for (size_t i = 0; i < args.size(); ++i) {
        if (args[i] == "--port" && i + 1 < args.size()) {
            try { port = static_cast<uint16_t>(std::stoul(args[++i])); } catch (...) {}
        } else if (args[i] == "--workspace" && i + 1 < args.size()) {
            workspace = args[++i];
        }
    }

    directstudio::StudioMcpEngine engine(workspace);
    directstudio::StudioMcpHttpServer server(engine);
    if (!server.start(port)) {
        std::cerr << "Failed to bind DirectStudio MCP HTTP server on port " << port << "\n";
        return 1;
    }

    std::signal(SIGINT, on_sig_stop);
    std::signal(SIGTERM, on_sig_stop);
#ifdef _WIN32
    SetConsoleCtrlHandler(on_ctrl_event, TRUE);
#endif

    std::cout << "READY url=http://127.0.0.1:" << server.port() << "/mcp port=" << server.port() << std::endl;
    while (!g_stop_serve.load(std::memory_order_acquire) && server.is_running()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    server.stop();
    return 0;
}

int run_kitty_preview_cmd(const std::vector<std::string>& args) {
    std::string target;
    directstudio::KittyPreviewOptions opts;
    for (size_t i = 0; i < args.size(); ++i) {
        if (args[i] == "--kitty-preview" && i + 1 < args.size()) {
            target = args[++i];
        } else if (args[i] == "--cols" && i + 1 < args.size()) {
            try { opts.cols = std::max(0, std::stoi(args[++i])); } catch (...) {}
        } else if (args[i] == "--rows" && i + 1 < args.size()) {
            try { opts.rows = std::max(0, std::stoi(args[++i])); } catch (...) {}
        } else if (args[i] == "--scale" && i + 1 < args.size()) {
            try { opts.scale = std::clamp(std::stod(args[++i]), 0.25, 4.0); } catch (...) {}
        }
    }
    if (target.empty()) {
        std::cerr << "Usage: directstudio-cli --kitty-preview <image_or_video_path> [--cols N] [--rows N] [--scale F]\n";
        return 1;
    }
    const auto res = directstudio::encode_file_to_kitty_graphics(target, opts);
    if (!res.ok) {
        std::cerr << "Kitty preview failed: " << res.error << "\n";
        return 1;
    }
    std::cout << res.sequence << "\n";
    return 0;
}

int run_upscale_cmd(const std::vector<std::string>& args) {
    std::string input;
    std::string output;
    std::string engine = "relayvsr_x2";
    directstudio::UpscaleOptions opts;
    for (size_t i = 0; i < args.size(); ++i) {
        if (args[i] == "--upscale" && i + 1 < args.size()) {
            input = args[++i];
        } else if (args[i] == "--engine" && i + 1 < args.size()) {
            engine = args[++i];
        } else if (args[i] == "--scale" && i + 1 < args.size()) {
            try { opts.scale = std::stod(args[++i]); } catch (...) {}
        } else if (args[i] == "--quant" && i + 1 < args.size()) {
            opts.quant = args[++i];
        } else if (args[i] == "--color-fix" && i + 1 < args.size()) {
            opts.color_fix = args[++i];
        } else if (args[i] == "--interval" && i + 1 < args.size()) {
            try { opts.interval = std::stoi(args[++i]); } catch (...) {}
        } else if (args[i] == "--vram-budget" && i + 1 < args.size()) {
            opts.vram_budget_override = args[++i];
        } else if (args[i] == "-o" && i + 1 < args.size()) {
            output = args[++i];
        }
    }
    if (input.empty()) {
        std::cerr << "Usage: directstudio-cli --upscale <input> [--engine relayvsr_x2|relayvsr_x4|seedvr2_3b|seedvr2_7b|seedvr2_7b_sharp] [--scale N] [--quant int8|bf16] [--color-fix lab|wavelet|adain|off] [--interval N] [--vram-budget auto|3gb|6gb] [-o <output>]\n";
        return 1;
    }
    if (output.empty()) {
        const fs::path ip = directcut::utf8_to_path(input);
        const std::string ext = directcut::path_to_utf8(ip.extension());
        output = directcut::path_to_utf8(ip.parent_path() / (directcut::path_to_utf8(ip.stem()) + "_" + engine + (ext.empty() ? ".mp4" : ext)));
    }

    directstudio::TelaConfig cfg;
    const auto bundle = directstudio::resolve_upscaler_bundle(engine, cfg);
    if (!bundle.available()) {
        std::cerr << "Upscaler weights missing for '" << bundle.engine_id << "':";
        for (const auto& m : bundle.missing_files) std::cerr << " " << m;
        std::cerr << "\n";
        return 1;
    }

    directstudio::TelaRuntime rt(cfg);
    const auto uargs = directstudio::build_tela_upscale_args(input, bundle.engine_id, cfg, output, opts);
    const std::string log_path = output + ".log";
    const auto rr = rt.run_render_cli(uargs, log_path, 600, nullptr);
    if (rr.exit_code != 0 || !fs::exists(directcut::utf8_to_path(output))) {
        std::cerr << "Tela upscale failed (rc=" << rr.exit_code << "). Log: " << log_path << "\n" << rr.error << "\n";
        return 1;
    }
    const auto pb = directstudio::probe_media_file(output, false);
    std::cout << nlohmann::json({
        {"ok", true},
        {"engine", bundle.engine_id},
        {"inputPath", input},
        {"outputPath", output},
        {"width", pb.width},
        {"height", pb.height},
        {"wallSec", rr.wall_sec},
        {"peakVram", rr.perf.peak_vram}
    }).dump(2) << "\n";
    return 0;
}

} // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
    std::vector<std::string> args;
    int wargc = 0;
    if (LPWSTR* wargv = CommandLineToArgvW(GetCommandLineW(), &wargc)) {
        for (int i = 1; i < wargc; ++i) {
            const std::wstring ws(wargv[i]);
            const int n = WideCharToMultiByte(CP_UTF8, 0, ws.data(), static_cast<int>(ws.size()), nullptr, 0, nullptr, nullptr);
            std::string s(n > 0 ? static_cast<size_t>(n) : 0, '\0');
            if (n > 0) WideCharToMultiByte(CP_UTF8, 0, ws.data(), static_cast<int>(ws.size()), s.data(), n, nullptr, nullptr);
            args.push_back(std::move(s));
        }
        LocalFree(wargv);
    } else {
        args.assign(argv + 1, argv + argc);
    }
    (void)argc;
    (void)argv;
#else
    std::vector<std::string> args(argv + 1, argv + argc);
#endif
    try {
        if (std::find(args.begin(), args.end(), "--version") != args.end() ||
            std::find(args.begin(), args.end(), "-v") != args.end()) {
            std::cout << "DirectStudio CLI v1.0.0 — Copyright (c) 2026 方知微 (Fang Zhiwei) (@superfang119)\n"
                      << "License: GPL-3.0-or-later OR Commercial (see LICENSE & COMMERCIAL_LICENSE.md)\n";
            return 0;
        }
        if (args.empty() || std::find(args.begin(), args.end(), "--selftest") != args.end()) {
#ifdef _WIN32
            _putenv("DIRECTCUT_STUDIO_DISABLE_AUTOSAVE_RESTORE=1");
#else
            setenv("DIRECTCUT_STUDIO_DISABLE_AUTOSAVE_RESTORE", "1", 1);
#endif
            return run_selftest_cmd();
        }
        if (std::find(args.begin(), args.end(), "--doctor") != args.end()) {
            return run_doctor_cmd();
        }
        if (std::find(args.begin(), args.end(), "--kitty-preview") != args.end()) {
            return run_kitty_preview_cmd(args);
        }
        if (std::find(args.begin(), args.end(), "--upscale") != args.end()) {
            return run_upscale_cmd(args);
        }
        if (std::find(args.begin(), args.end(), "--serve") != args.end()) {
            return run_serve_cmd(args);
        }
        if (std::find(args.begin(), args.end(), "--mcp") != args.end()) {
            std::string workspace;
            for (size_t i = 0; i + 1 < args.size(); ++i) {
                if (args[i] == "--workspace") workspace = args[i + 1];
            }
            directstudio::StudioMcpEngine engine(workspace);
            return directstudio::run_studio_mcp_stdio(engine);
        }
        std::cout << "DirectStudio CLI v1.0.0 — Copyright (c) 2026 方知微 (Fang Zhiwei) (@superfang119)\n"
                  << "License: GPL-3.0-or-later OR Commercial (see LICENSE & COMMERCIAL_LICENSE.md)\n"
                  << "Usage: directstudio-cli [--version | --selftest | --doctor | --kitty-preview <path> [--cols N] [--rows N] [--scale F] | --upscale <path> [--engine ID] [--scale F] [--quant int8|bf16] [--color-fix lab|wavelet|adain|off] [--interval N] [--vram-budget auto|3gb|6gb] [-o OUT] | --serve [--port N] [--workspace DIR] | --mcp [--workspace DIR]]\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << "Fatal exception: " << e.what() << "\n";
        return 1;
    }
}
