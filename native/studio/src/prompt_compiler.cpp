// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectStudio
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/prompt_compiler.hpp"
#include "directstudio/studio_audit.hpp"
#include "directstudio/tela_runtime.hpp"
#include "prompt_lint_helpers.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <set>
#include <sstream>
#include <utility>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include "directcut/room_io.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

std::string lower_ascii(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

const StudioAsset* find_asset_by_id(const std::vector<StudioAsset>& assets, const std::string& id) {
    for (const auto& a : assets) {
        if (a.id == id) return &a;
    }
    return nullptr;
}

std::string format_decimal_2(double v) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(2) << v;
    return oss.str();
}

std::string join_lora_strength(const std::string& lora_path, double strength, const std::string& suffix = {}) {
    std::string out = lora_path + ":" + format_decimal_2(strength);
    if (!suffix.empty()) out += ":" + suffix;
    return out;
}

std::string build_upscaler_spec(const std::string& ckpt, const std::string& scale, const std::string& vae, const std::string& extra) {
    std::string spec = ckpt + ":" + scale;
    if (!vae.empty()) spec += ":vae=" + vae;
    if (!extra.empty()) spec += ":" + extra;
    return spec;
}

std::string format_decimal_trim(double v) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(2) << v;
    std::string s = oss.str();
    while (!s.empty() && s.back() == '0') s.pop_back();
    if (!s.empty() && s.back() == '.') s.pop_back();
    return s.empty() ? "0" : s;
}

std::string normalize_upscaler_engine(const std::string& engine) {
    const std::string low = lower_ascii(engine);
    if (low == "relayvsr_x4" || low == "relayvsr-x4" || low == "relay_x4") return "relayvsr_x4";
    if (low == "seedvr2_3b" || low == "seedvr2-3b" || low == "seedvr_3b") return "seedvr2_3b";
    if (low == "seedvr2_7b_sharp" || low == "seedvr2-7b-sharp" || low == "seedvr_7b_sharp") return "seedvr2_7b_sharp";
    if (low == "seedvr2_7b" || low == "seedvr2-7b" || low == "seedvr_7b") return "seedvr2_7b";
    if (low == "taomate_refvsr" || low == "taomate-refvsr" || low == "taomate") return "taomate_refvsr";
    return "relayvsr_x2";
}

bool is_upscaler_engine_id(const std::string& up) {
    const std::string low = lower_ascii(up);
    return low == "relayvsr_x2" || low == "relayvsr_x4" ||
           low == "seedvr2_3b" || low == "seedvr2_7b" || low == "seedvr2_7b_sharp" ||
           low == "taomate_refvsr";
}

std::string quant_label_from_dit(const std::string& q) {
    if (q == "bf16") return "BF16";
    if (q == "nvfp4") return "NVFP4";
    if (q == "w4a8") return "W4A8";
    if (q == "int4") return "INT4";
    return "INT8";
}

std::string trim_pc(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n')) ++b;
    size_t e = s.size();
    while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n')) --e;
    return s.substr(b, e - b);
}

bool replace_all_case_insensitive(std::string& text, const std::string& needle, const std::string& repl) {
    if (needle.empty()) return false;
    bool changed = false;
    size_t pos = 0;
    const std::string low_needle = lower_ascii(needle);
    while (pos < text.size()) {
        const std::string low_text = lower_ascii(text);
        const size_t hit = low_text.find(low_needle, pos);
        if (hit == std::string::npos) break;
        text.replace(hit, needle.size(), repl);
        pos = hit + repl.size();
        changed = true;
    }
    return changed;
}

std::string cleanup_prompt_punctuation(std::string s) {
    std::string out;
    out.reserve(s.size());
    bool prev_space = false;
    for (char c : s) {
        if (c == ' ' || c == '\t') {
            if (!prev_space && !out.empty()) {
                out.push_back(' ');
                prev_space = true;
            }
            continue;
        }
        prev_space = false;
        out.push_back(c);
    }
    while (replace_all_case_insensitive(out, " ,", ",")) {}
    while (replace_all_case_insensitive(out, ",,", ",")) {}
    while (replace_all_case_insensitive(out, ", ,", ",")) {}
    while (replace_all_case_insensitive(out, "  ", " ")) {}
    while (replace_all_case_insensitive(out, " .", ".")) {}
    while (replace_all_case_insensitive(out, "\xEF\xBC\x8C\xE3\x80\x81", "\xEF\xBC\x8C")) {}
    while (replace_all_case_insensitive(out, "\xEF\xBC\x8C\xEF\xBC\x8C", "\xEF\xBC\x8C")) {}
    while (replace_all_case_insensitive(out, "\xE3\x80\x81\xEF\xBC\x8C", "\xEF\xBC\x8C")) {}
    out = trim_pc(out);
    while (!out.empty() && (out.front() == ',' || out.front() == ';' || out.front() == ':')) {
        out = trim_pc(out.substr(1));
    }
    while (!out.empty() && (out.back() == ',' || out.back() == ';')) {
        out.pop_back();
        out = trim_pc(out);
    }
    return out;
}

int ceil_align_h3_frames(double raw_frames) {
    const int target = std::clamp(static_cast<int>(std::ceil(raw_frames)), 5, 1433);
    const int k = std::max(0, static_cast<int>(std::ceil(static_cast<double>(target - 5) / 17.0)));
    return std::clamp(17 * k + 5, 5, 1433);
}

std::pair<int, int> count_dialogue_pacing_units(const std::string& dialogue) {
    int cjk_chars = 0;
    int en_words = 0;
    bool in_word = false;

    const unsigned char* data = reinterpret_cast<const unsigned char*>(dialogue.data());
    const size_t n = dialogue.size();
    size_t i = 0;
    while (i < n) {
        const unsigned char c = data[i];
        if (c < 0x80) {
            const bool is_word_ch = (std::isalnum(c) != 0) || c == '\'';
            if (is_word_ch) {
                if (!in_word) {
                    ++en_words;
                    in_word = true;
                }
            } else {
                in_word = false;
            }
            ++i;
            continue;
        }
        in_word = false;
        uint32_t cp = 0;
        size_t adv = 1;
        if ((c & 0xE0) == 0xC0 && i + 1 < n) {
            cp = ((c & 0x1FU) << 6) | (data[i + 1] & 0x3FU);
            adv = 2;
        } else if ((c & 0xF0) == 0xE0 && i + 2 < n) {
            cp = ((c & 0x0FU) << 12) | ((data[i + 1] & 0x3FU) << 6) | (data[i + 2] & 0x3FU);
            adv = 3;
        } else if ((c & 0xF8) == 0xF0 && i + 3 < n) {
            cp = ((c & 0x07U) << 18) | ((data[i + 1] & 0x3FU) << 12) |
                 ((data[i + 2] & 0x3FU) << 6) | (data[i + 3] & 0x3FU);
            adv = 4;
        }
        if ((cp >= 0x4E00 && cp <= 0x9FFF) ||
            (cp >= 0x3400 && cp <= 0x4DBF) ||
            (cp >= 0xF900 && cp <= 0xFAFF)) {
            ++cjk_chars;
        }
        i += adv;
    }
    return {cjk_chars, en_words};
}

bool has_nonempty_dialogue_tag(const std::string& prompt) {
    const std::string low = lower_ascii(prompt);
    size_t pos = 0;
    while (pos < low.size()) {
        const size_t open = low.find("<d>", pos);
        if (open == std::string::npos) break;
        const size_t close = low.find("</d>", open + 3);
        if (close == std::string::npos) break;
        const std::string inner = trim_pc(prompt.substr(open + 3, close - (open + 3)));
        if (!inner.empty()) return true;
        pos = close + 4;
    }
    return false;
}

} // namespace

std::string infer_dit_quant_from_filename(const std::string& path) {
    const std::string low = lower_ascii(path);
    if (low.find("nvfp4") != std::string::npos) return "nvfp4";
    if (low.find("w4a8") != std::string::npos)  return "w4a8";
    if (low.find("int4") != std::string::npos)  return "int4";
    if (low.find("bf16") != std::string::npos)  return "bf16";
    if (low.find("int8") != std::string::npos)  return "int8";
    return "int8";
}

std::string infer_text_quant_from_filename(const std::string& path) {
    const std::string low = lower_ascii(path);
    if (low.find("nvfp4") != std::string::npos) return "nvfp4";
    if (low.find("w4a8") != std::string::npos)  return "w4a8";
    if (low.find("int4") != std::string::npos)  return "int4";
    if (low.find("int8") != std::string::npos)  return "int8";
    return "auto";
}

ResolvedImageModelBundle resolve_image_model_bundle(const std::string& model_id, const TelaConfig& cfg) {
    ResolvedImageModelBundle out;
    out.model_id = lower_ascii(model_id);

    if (out.model_id == "h3_image") {
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.h3_image_checkpoint,
            {"diffusion_models", "diffusion_models/H3", "diffusion_models/MiniMax"},
            {
                "minimax_h3_image_pruned_int8_convrot.safetensors",
                "minimax_h3_image_pruned_nvfp4.safetensors",
                "minimax_h3_image_pruned_w4a8.safetensors",
                "minimax_h3_image_pruned_bf16.safetensors",
                "minimax-h3-image-nvfp4.safetensors",
                "minimax-h3-image-int4.safetensors"
            });
        out.text_encoder_path = resolve_tela_model_file(
            cfg,
            "",
            {"text_encoders"},
            {
                "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
                "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
                "qwen3vl_32b_minimax_h3_bf16.safetensors"
            });
        // Prefer Ostris H3 Image VAE when available (sharper detail fidelity in Tela v0.5.24+)
        out.vae_path = resolve_tela_model_file(
            cfg,
            cfg.ostris_h3_image_vae,
            {"vae"},
            {
                "ostris_h3_image_vae_fp16.safetensors",
                "ostris_h3_image_vae.safetensors"
            });
        if (out.vae_path.empty()) {
            out.vae_path = resolve_tela_model_file(
                cfg,
                cfg.h3_image_vae,
                {"vae"},
                {
                    "minimax_h3_image_vae_fp16.safetensors",
                    "minimax_h3_image_vae.safetensors"
                });
        }

        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/minimax_h3_image_pruned_(int8_convrot|bf16|w4a8|nvfp4).safetensors");
        }
        if (out.text_encoder_path.empty()) {
            out.missing_files.push_back("text_encoders/qwen3vl_32b_minimax_h3_(int8_convrot|nvfp4_awq|bf16).safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/(ostris|minimax)_h3_image_vae_fp16.safetensors");
        }
        out.dit_quant = infer_dit_quant_from_filename(out.checkpoint_path.empty() ? cfg.h3_image_checkpoint : out.checkpoint_path);
        out.text_quant = infer_text_quant_from_filename(out.text_encoder_path);
        out.detected_quant_label = quant_label_from_dit(out.dit_quant);
        return out;
    }

    // Default: ideogram_4_6 (ideogram-ai/Ideogram-4.6-dev-Comfy)
    out.model_id = "ideogram_4_6";
    out.checkpoint_path = resolve_tela_model_file(
        cfg,
        cfg.ideogram_checkpoint,
        {"diffusion_models", "diffusion_models/Ideogram", "diffusion_models/ideogram"},
        {
            "ideogram_4.6_int8_convrot.safetensors",
            "ideogram_4.6_bf16.safetensors",
            "ideogram_4.6_dev_bf16.safetensors",
            "ideogram_4.6_dev_int8_convrot.safetensors"
        });
    out.text_encoder_path = resolve_tela_model_file(
        cfg,
        cfg.ideogram_text_encoder,
        {"text_encoders"},
        {
            "qwen3vl_8b_int8_convrot.safetensors",
            "qwen3vl_8b_bf16.safetensors"
        });
    out.vae_path = resolve_tela_model_file(
        cfg,
        cfg.ideogram_vae,
        {"vae"},
        {"flux2-vae.safetensors"});

    if (out.checkpoint_path.empty()) {
        out.missing_files.push_back("diffusion_models/ideogram_4.6_(int8_convrot|bf16).safetensors");
    }
    if (out.text_encoder_path.empty()) {
        out.missing_files.push_back("text_encoders/qwen3vl_8b_(int8_convrot|bf16).safetensors");
    }
    if (out.vae_path.empty()) {
        out.missing_files.push_back("vae/flux2-vae.safetensors");
    }
    out.dit_quant = infer_dit_quant_from_filename(out.checkpoint_path.empty() ? cfg.ideogram_checkpoint : out.checkpoint_path);
    out.text_quant = infer_text_quant_from_filename(out.text_encoder_path.empty() ? cfg.ideogram_text_encoder : out.text_encoder_path);
    out.detected_quant_label = quant_label_from_dit(out.dit_quant);
    return out;
}

ResolvedUpscalerBundle resolve_upscaler_bundle(const std::string& engine, const TelaConfig& cfg) {
    ResolvedUpscalerBundle out;
    out.engine_id = normalize_upscaler_engine(engine);

    const std::vector<std::string> relay_ckpt_subdirs = {"diffusion_models/Relayvsr", "diffusion_models/relayvsr", "diffusion_models"};
    const std::vector<std::string> relay_vae_subdirs = {"vae", "vae/Relayvsr", "vae/relayvsr"};
    const std::vector<std::string> sv_ckpt_subdirs = {"diffusion_models/Seedvr2", "diffusion_models/seedvr2", "SEEDVR2", "diffusion_models"};
    const std::vector<std::string> sv_vae_subdirs = {"vae/Seedvr2", "vae/seedvr2", "vae", "SEEDVR2"};
    const std::vector<std::string> sv_vae_files = {"seedvr2_ema_vae_fp16.safetensors", "ema_vae_fp16.safetensors"};

    if (out.engine_id == "relayvsr_x4") {
        out.family = "relayvsr";
        out.default_scale = 4.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.relayvsr_x4_checkpoint,
            relay_ckpt_subdirs,
            {
                "relayvsr_x4_int8_convrot.safetensors",
                "relayvsr_x4_lightx2v_int8_convrot.safetensors",
                "relayvsr_x4_bf16.safetensors"
            });
        out.vae_path = resolve_tela_model_file(
            cfg,
            cfg.relayvsr_x4_vae,
            relay_vae_subdirs,
            {"relayvsr_flash_vae_x4_fp32.safetensors", "relayvsr_flash_vae_x4_fp16.safetensors"});
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/Relayvsr/relayvsr_x4_int8_convrot.safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/relayvsr_flash_vae_x4_fp32.safetensors");
        }
    } else if (out.engine_id == "seedvr2_3b") {
        out.family = "seedvr2";
        out.default_scale = 2.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.seedvr2_3b_checkpoint,
            sv_ckpt_subdirs,
            {
                "seedvr2_3b_int8_convrot.safetensors",
                "seedvr2_3b_bf16.safetensors",
                "seedvr2_ema_3b_fp16.safetensors",
                "seedvr2_ema_3b_fp8_e4m3fn.safetensors"
            });
        out.vae_path = resolve_tela_model_file(cfg, cfg.seedvr2_vae, sv_vae_subdirs, sv_vae_files);
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/Seedvr2/seedvr2_3b_int8_convrot.safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/Seedvr2/seedvr2_ema_vae_fp16.safetensors");
        }
    } else if (out.engine_id == "seedvr2_7b") {
        out.family = "seedvr2";
        out.default_scale = 2.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.seedvr2_7b_checkpoint,
            sv_ckpt_subdirs,
            {
                "seedvr2_7b_int8_convrot.safetensors",
                "seedvr2_7b_bf16.safetensors",
                "seedvr2_ema_7b_fp16.safetensors"
            });
        out.vae_path = resolve_tela_model_file(cfg, cfg.seedvr2_vae, sv_vae_subdirs, sv_vae_files);
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/Seedvr2/seedvr2_7b_int8_convrot.safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/Seedvr2/seedvr2_ema_vae_fp16.safetensors");
        }
    } else if (out.engine_id == "seedvr2_7b_sharp") {
        out.family = "seedvr2";
        out.default_scale = 2.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.seedvr2_7b_sharp_checkpoint,
            sv_ckpt_subdirs,
            {
                "seedvr2_7b_sharp_int8_convrot.safetensors",
                "seedvr2_7b_sharp_bf16.safetensors",
                "seedvr2_ema_7b_sharp_fp16.safetensors",
                "seedvr2_ema_7b_sharp_bf16.safetensors",
                "seedvr2_ema_7b_sharp_fp8_e4m3fn_mixed_block35_fp16.safetensors"
            });
        out.vae_path = resolve_tela_model_file(cfg, cfg.seedvr2_vae, sv_vae_subdirs, sv_vae_files);
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/Seedvr2/seedvr2_7b_sharp_(int8_convrot|bf16).safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/Seedvr2/seedvr2_ema_vae_fp16.safetensors");
        }
    } else if (out.engine_id == "taomate_refvsr") {
        out.family = "taomate";
        out.default_scale = 2.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.taomate_refvsr_checkpoint,
            {"latent_upscale_models", "latent_upscale_models/H3", "diffusion_models", "diffusion_models/H3"},
            {
                "taomate_refvsr_upsampler.safetensors",
                "upsampler.safetensors"
            });
        out.vae_path.clear();
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("latent_upscale_models/taomate_refvsr_upsampler.safetensors");
        }
    } else {
        out.engine_id = "relayvsr_x2";
        out.family = "relayvsr";
        out.default_scale = 2.0;
        out.checkpoint_path = resolve_tela_model_file(
            cfg,
            cfg.relayvsr_x2_checkpoint,
            relay_ckpt_subdirs,
            {
                "relayvsr_x2_lightx2v_int8_convrot.safetensors",
                "relayvsr_x2_int8_convrot.safetensors",
                "relayvsr_x2_bf16.safetensors"
            });
        out.vae_path = resolve_tela_model_file(
            cfg,
            cfg.relayvsr_x2_vae,
            relay_vae_subdirs,
            {"relayvsr_flash_vae_x2_fp32.safetensors", "relayvsr_flash_vae_x2_fp16.safetensors"});
        if (out.checkpoint_path.empty()) {
            out.missing_files.push_back("diffusion_models/Relayvsr/relayvsr_x2_lightx2v_int8_convrot.safetensors");
        }
        if (out.vae_path.empty()) {
            out.missing_files.push_back("vae/relayvsr_flash_vae_x2_fp32.safetensors");
        }
    }

    const std::string q_src = !out.checkpoint_path.empty()
        ? out.checkpoint_path
        : (out.engine_id == "relayvsr_x4" ? cfg.relayvsr_x4_checkpoint
           : out.engine_id == "seedvr2_3b" ? cfg.seedvr2_3b_checkpoint
           : out.engine_id == "seedvr2_7b" ? cfg.seedvr2_7b_checkpoint
           : out.engine_id == "seedvr2_7b_sharp" ? cfg.seedvr2_7b_sharp_checkpoint
           : out.engine_id == "taomate_refvsr" ? cfg.taomate_refvsr_checkpoint
           : cfg.relayvsr_x2_checkpoint);
    out.default_quant = (lower_ascii(q_src).find("bf16") != std::string::npos) ? "bf16" : "int8";
    out.detected_quant_label = (out.default_quant == "bf16") ? "BF16" : "INT8";
    return out;
}

std::string build_tela_upscaler_spec_string(
    const std::string& engine,
    const TelaConfig& cfg,
    const UpscaleOptions& opts) {
    const ResolvedUpscalerBundle bundle = resolve_upscaler_bundle(engine, cfg);
    std::string ckpt = bundle.checkpoint_path;
    if (ckpt.empty()) {
        if (bundle.engine_id == "relayvsr_x4") ckpt = cfg.relayvsr_x4_checkpoint;
        else if (bundle.engine_id == "seedvr2_3b") ckpt = cfg.seedvr2_3b_checkpoint;
        else if (bundle.engine_id == "seedvr2_7b") ckpt = cfg.seedvr2_7b_checkpoint;
        else if (bundle.engine_id == "seedvr2_7b_sharp") ckpt = cfg.seedvr2_7b_sharp_checkpoint;
        else ckpt = cfg.relayvsr_x2_checkpoint;
    }
    std::string vae = bundle.vae_path;
    if (vae.empty()) {
        if (bundle.engine_id == "relayvsr_x4") vae = cfg.relayvsr_x4_vae;
        else if (bundle.family == "seedvr2") vae = cfg.seedvr2_vae;
        else vae = cfg.relayvsr_x2_vae;
    }

    double eff_scale = bundle.default_scale;
    if (bundle.family == "seedvr2" && opts.scale > 0.0) {
        eff_scale = std::clamp(opts.scale, 1.25, 4.0);
    }
    std::string scale_tok;
    if (std::abs(eff_scale - std::round(eff_scale)) < 0.01) {
        scale_tok = "x" + std::to_string(static_cast<int>(std::lround(eff_scale)));
    } else {
        scale_tok = "x" + format_decimal_trim(eff_scale);
    }

    const std::string q = (lower_ascii(opts.quant) == "bf16") ? "bf16" : "int8";
    std::string extra = "quant=" + q;

    if (bundle.family == "seedvr2") {
        const std::string cf_low = lower_ascii(opts.color_fix);
        const std::string cf = (cf_low == "wavelet" || cf_low == "adain" || cf_low == "off") ? cf_low : "lab";
        extra += ":color-fix=" + cf;
        if (opts.batch > 0) extra += ":batch=" + std::to_string(opts.batch);
        if (opts.overlap > 0) extra += ":overlap=" + std::to_string(opts.overlap);
        if (opts.noise >= 0.0) extra += ":noise=" + format_decimal_trim(std::clamp(opts.noise, 0.0, 1.0));
    } else {
        if (opts.interval > 0 && opts.interval != 15) {
            extra += ":interval=" + std::to_string(opts.interval);
        }
    }

    if (opts.detail >= 0.0) {
        extra += ":detail=" + format_decimal_trim(std::clamp(opts.detail, 0.0, 1.0));
    }
    if (opts.tile > 0) {
        extra += ":tile=" + std::to_string(opts.tile);
        if (opts.tile_overlap > 0) {
            extra += ":tile-overlap=" + std::to_string(opts.tile_overlap);
        }
    }
    if (opts.seed > 0) {
        extra += ":seed=" + std::to_string(opts.seed);
    }

    return build_upscaler_spec(ckpt, scale_tok, vae, extra);
}

std::string resolve_controlnet_union_path(const TelaConfig& cfg) {
    return resolve_tela_model_file(
        cfg,
        cfg.fun_controlnet_union,
        {"model_patches", "controlnet", "controlnet/H3"},
        {
            "minimax_h3_fun_controlnet_union_pruned_int8_convrot.safetensors",
            "minimax_h3_fun_controlnet_union_pruned_bf16.safetensors",
            "minimax_h3_fun_controlnet_union_bf16.safetensors"
        });
}

std::string resolve_pi_h3_1_5_adapter_path(int steps, const TelaConfig& cfg) {
    const bool is_2step = (steps == 2);
    const std::string& explicit_path = is_2step ? cfg.pi_h3_1_5_2step_adapter : cfg.pi_h3_1_5_4step_adapter;
    const std::vector<std::string> names = is_2step
        ? std::vector<std::string>{
            "pi_h3_1_5_2step_dwd_adapter_int8_convrot.safetensors",
            "pi_h3_1_5_2step_dwd_adapter_bf16.safetensors"
        }
        : std::vector<std::string>{
            "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors",
            "pi_h3_1_5_4step_dwd_adapter_bf16.safetensors"
        };
    return resolve_tela_model_file(cfg, explicit_path, {"loras", "loras/H3"}, names);
}

std::pair<std::string, std::string> resolve_h3_video_checkpoint(bool want_ref2va, const TelaConfig& cfg) {
    const std::string& explicit_path = want_ref2va ? cfg.h3_ref2va_checkpoint : cfg.h3_fl2va_checkpoint;
    const std::vector<std::string> subdirs = {"diffusion_models", "diffusion_models/H3", "diffusion_models/MiniMax"};
    const std::vector<std::string> names = want_ref2va
        ? std::vector<std::string>{
            "fasth3_omniref_8step_pruned_int8_convrot.safetensors",
            "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
            "minimax_h3_ref2va_pruned_nvfp4.safetensors",
            "minimax_h3_ref2va_pruned_int4.safetensors",
            "minimax_h3_ref2va_pruned_w4a8.safetensors",
            "minimax_h3_ref2va_pruned_bf16.safetensors",
            "minimax-h3-ref2va-nvfp4.safetensors",
            "minimax-h3-ref2va-int4.safetensors",
            "minimax-h3-ref2va-w4a8.safetensors",
            "minimax-h3-ref2va-bf16.safetensors"
        }
        : std::vector<std::string>{
            "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
            "minimax_h3_fl2va_pruned_nvfp4.safetensors",
            "minimax_h3_fl2va_pruned_int4.safetensors",
            "minimax_h3_fl2va_pruned_w4a8.safetensors",
            "minimax_h3_fl2va_pruned_bf16.safetensors",
            "minimax-h3-fl2va-nvfp4.safetensors",
            "minimax-h3-fl2va-int4.safetensors",
            "minimax-h3-fl2va-w4a8.safetensors",
            "minimax-h3-fl2va-bf16.safetensors"
        };
    const std::string resolved = resolve_tela_model_file(cfg, explicit_path, subdirs, names);
    const std::string final_path = !resolved.empty() ? resolved : explicit_path;
    return {final_path, infer_dit_quant_from_filename(final_path)};
}

std::pair<std::string, std::string> resolve_plato_text_encoder_and_key(const TelaConfig& cfg) {
    const std::string plato = resolve_tela_model_file(
        cfg,
        cfg.plato_key_path,
        {"text_encoders", "model_patches", "loras", "plato"},
        {
            "plato_key.safetensors",
            "plato_key_qwen3vl.safetensors",
            "plato_key_h3.safetensors",
            "plato_key_2b.safetensors",
            "plato_key_4b.safetensors",
            "plato_key_8b.safetensors"
        });
    if (plato.empty()) return {{}, {}};
    const std::string small_te = resolve_tela_model_file(
        cfg,
        "",
        {"text_encoders"},
        {
            "qwen3vl_2b_int8_convrot.safetensors",
            "qwen3vl_2b_bf16.safetensors",
            "qwen3vl_4b_int8_convrot.safetensors",
            "qwen3vl_4b_bf16.safetensors",
            "qwen3vl_8b_int8_convrot.safetensors",
            "qwen3vl_8b_bf16.safetensors"
        });
    if (small_te.empty()) return {{}, {}};
    return {small_te, plato};
}

std::string resolve_h3_video_text_encoder(const TelaConfig& cfg, bool prefer_nvfp4) {
    const std::vector<std::string> nvfp4_first = {
        "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "qwen3vl_32b_minimax_h3_nvfp4.safetensors",
        "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
        "qwen3vl_32b_minimax_h3_bf16.safetensors"
    };
    const std::vector<std::string> int8_first = {
        "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
        "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "qwen3vl_32b_minimax_h3_nvfp4.safetensors",
        "qwen3vl_32b_minimax_h3_bf16.safetensors"
    };
    return resolve_tela_model_file(
        cfg,
        "",
        {"text_encoders", "text_encoders/H3"},
        prefer_nvfp4 ? nvfp4_first : int8_first);
}

std::string resolve_viggle_remake_checkpoint_path(bool is_edit, const TelaConfig& cfg) {
    const std::string& explicit_path = is_edit ? cfg.viggle_edit_checkpoint : cfg.viggle_swap_checkpoint;
    const std::vector<std::string> names = is_edit
        ? std::vector<std::string>{
            "viggle-remake-edit-nvfp4.safetensors",
            "viggle-remake-edit-nvfp4a8.safetensors",
            "viggle-remake-edit-int8_convrot.safetensors",
            "viggle-remake-edit-int4.safetensors",
            "viggle-remake-edit-w4a8.safetensors",
            "viggle_remake_edit_nvfp4.safetensors",
            "viggle_remake_edit_int8_convrot.safetensors",
            "viggle_remake_edit_int4.safetensors",
            "viggle_remake_edit_w4a8.safetensors"
        }
        : std::vector<std::string>{
            "viggle-remake-swap-nvfp4.safetensors",
            "viggle-remake-swap-nvfp4a8.safetensors",
            "viggle-remake-swap-int8_convrot.safetensors",
            "viggle-remake-swap-int4.safetensors",
            "viggle-remake-swap-w4a8.safetensors",
            "viggle_remake_swap_nvfp4.safetensors",
            "viggle_remake_swap_int8_convrot.safetensors",
            "viggle_remake_swap_int4.safetensors",
            "viggle_remake_swap_w4a8.safetensors"
        };
    return resolve_tela_model_file(
        cfg,
        explicit_path,
        {"diffusion_models", "diffusion_models/Viggle", "diffusion_models/H3"},
        names);
}

std::string resolve_viggle_remake_preset_path(const TelaConfig& cfg) {
    std::error_code ec;
    if (!cfg.viggle_preset_txt.empty()) {
        const fs::path ep = directcut::utf8_to_path(cfg.viggle_preset_txt);
        if (fs::exists(ep, ec) && fs::is_regular_file(ep, ec)) return cfg.viggle_preset_txt;
        ec.clear();
    }
    const std::string tela_exe = resolve_tela_executable(cfg.tela_exe);
    if (!tela_exe.empty()) {
        const fs::path bin_dir = directcut::utf8_to_path(tela_exe).parent_path();
        const fs::path cand1 = bin_dir.parent_path() / "presets" / "viggle-remake.txt";
        if (fs::exists(cand1, ec) && fs::is_regular_file(cand1, ec)) {
            return directcut::path_to_utf8(cand1);
        }
        ec.clear();
        const fs::path cand2 = bin_dir / "presets" / "viggle-remake.txt";
        if (fs::exists(cand2, ec) && fs::is_regular_file(cand2, ec)) {
            return directcut::path_to_utf8(cand2);
        }
    }
    return {};
}

std::string resolve_latent_upscaler_path(const TelaConfig& cfg) {
    return resolve_tela_model_file(
        cfg,
        cfg.latent_upscaler_3d,
        {"latent_upscale_models", "latent_upscale_models/H3"},
        {"minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors"});
}

std::string resolve_ideogram_skin_lora_path(const TelaConfig& cfg) {
    if (!cfg.ideogram_skin_lora.empty()) {
        const std::string resolved = resolve_tela_model_file(cfg, cfg.ideogram_skin_lora, {"loras", "loras/Ideogram"}, {});
        if (!resolved.empty()) return resolved;
        std::error_code ec;
        if (fs::exists(directcut::utf8_to_path(cfg.ideogram_skin_lora), ec)) return cfg.ideogram_skin_lora;
        return {};
    }
    // Optional community LoRA: resolve across canonical + legacy key aliases in local tela.json
    const LocalTelaConfig local = load_local_tela_config();
    static const std::array<const char*, 3> kSkinLoraKeys = {{"ideogram_skin_lora", "ideogramSkinLora", "skin_lora"}};
    for (const char* k : kSkinLoraKeys) {
        auto it = local.registered_files.find(k);
        if (it != local.registered_files.end() && !it->second.empty()) {
            std::error_code ec;
            if (fs::exists(directcut::utf8_to_path(it->second), ec)) return it->second;
            const std::string resolved = resolve_tela_model_file(cfg, it->second, {"loras", "loras/Ideogram"}, {});
            if (!resolved.empty()) return resolved;
        }
    }
    return {};
}

int align_h3_frames(int frames) {
    // Raised cap to 1433 (17*84+5, ~59.7s @ 24fps) to support Tela v0.5.24+ long-video windowing.
    const int clamped = std::clamp(frames, 5, 1433);
    const int k = std::max(0, static_cast<int>(std::lround(static_cast<double>(clamped - 5) / 17.0)));
    return std::clamp(17 * k + 5, 5, 1433);
}

int frames_from_duration_sec(double duration_sec, double fps) {
    const double eff_fps = fps > 0.0 ? fps : 24.0;
    const int raw_frames = static_cast<int>(std::lround(std::clamp(duration_sec, 0.2, 60.0) * eff_fps));
    return align_h3_frames(raw_frames);
}

int align_dim_32(int dim) {
    const int clamped = std::max(64, dim);
    const int aligned = ((clamped + 16) / 32) * 32;
    return std::max(64, aligned);
}

std::pair<int, int> resolve_video_preset_dims(const std::string& resolution, const std::string& aspect_ratio) {
    const std::string r = lower_ascii(resolution);
    const std::string a = lower_ascii(aspect_ratio);
    int tier = 1; // 0=480p, 1=544p, 2=768p, 3=1080p
    if (r == "480p" || r == "fast") tier = 0;
    else if (r == "768p" || r == "0.98mp") tier = 2;
    else if (r == "1080p" || r == "fhd" || r == "2k") tier = 3;

    struct Row { const char* ratio; std::array<std::pair<int, int>, 4> dims; };
    static const std::array<Row, 6> kMatrix = {{
        {"16:9", {{{832, 480}, {960, 544},  {1344, 768},  {1920, 1088}}}},
        {"9:16", {{{480, 832}, {544, 960},  {768, 1344},  {1088, 1920}}}},
        {"1:1",  {{{608, 608}, {736, 736},  {992, 992},   {1440, 1440}}}},
        {"4:3",  {{{704, 544}, {832, 640},  {1152, 864},  {1664, 1248}}}},
        {"3:4",  {{{544, 704}, {640, 832},  {864, 1152},  {1248, 1664}}}},
        {"21:9", {{{960, 416}, {1120, 480}, {1536, 640},  {2176, 928}}}}
    }};
    for (const auto& row : kMatrix) {
        if (a == row.ratio) {
            return row.dims[static_cast<size_t>(tier)];
        }
    }
    return kMatrix[0].dims[static_cast<size_t>(tier)];
}

std::pair<int, int> compute_video_render_dims(const StudioShot& shot, QualityTier tier) {
    const int base_w = align_dim_32(shot.width > 0 ? shot.width : 960);
    const int base_h = align_dim_32(shot.height > 0 ? shot.height : 544);
    auto infer_ratio = [&]() -> std::string {
        if (!shot.video_aspect_ratio.empty() && shot.video_aspect_ratio != "custom") {
            return shot.video_aspect_ratio;
        }
        const double r = static_cast<double>(base_w) / std::max(1, base_h);
        if (r >= 2.0) return "21:9";
        if (r >= 1.55) return "16:9";
        if (r >= 1.15) return "4:3";
        if (r <= 0.65) return "9:16";
        if (r <= 0.85) return "3:4";
        return "1:1";
    };
    if (tier == QualityTier::Native1080p) {
        if (static_cast<int64_t>(base_w) * base_h < 1500000LL) {
            return resolve_video_preset_dims("1080p", infer_ratio());
        }
        return {base_w, base_h};
    }
    if (tier == QualityTier::BalancedLatentUp || tier == QualityTier::Refine7B) {
        if (static_cast<int64_t>(base_w) * base_h > 900000LL) {
            return {align_dim_32(base_w / 2), align_dim_32(base_h / 2)};
        }
        return {base_w, base_h};
    }
    return {base_w, base_h};
}

std::pair<int, int> resolve_image_preset_dims(const std::string& resolution, const std::string& aspect_ratio) {
    const std::string r = lower_ascii(resolution);
    const std::string a = lower_ascii(aspect_ratio);
    int tier = 1; // 0=720p, 1=1k, 2=1.5k, 3=2k, 4=4k, 5=16mp
    if (r == "720p" || r == "768p" || r == "preview") tier = 0;
    else if (r == "1.5k" || r == "1536") tier = 2;
    else if (r == "2k" || r == "2048") tier = 3;
    else if (r == "4k" || r == "3840") tier = 4;
    else if (r == "16mp" || r == "4096") tier = 5;

    struct Row { const char* ratio; std::array<std::pair<int, int>, 6> dims; };
    static const std::array<Row, 8> kMatrix = {{
        {"1:1",  {{{768, 768},   {1024, 1024}, {1344, 1344}, {1536, 1536}, {2880, 2880}, {4096, 4096}}}},
        {"16:9", {{{1024, 576},  {1344, 768},  {1792, 1024}, {2048, 1152}, {3840, 2176}, {5440, 3072}}}},
        {"9:16", {{{576, 1024},  {768, 1344},  {1024, 1792}, {1152, 2048}, {2176, 3840}, {3072, 5440}}}},
        {"3:4",  {{{672, 896},   {896, 1184},  {1152, 1536}, {1344, 1792}, {2496, 3328}, {3552, 4736}}}},
        {"4:3",  {{{896, 672},   {1184, 896},  {1536, 1152}, {1792, 1344}, {3328, 2496}, {4736, 3552}}}},
        {"2:3",  {{{640, 960},   {832, 1248},  {1088, 1632}, {1248, 1888}, {2368, 3552}, {3328, 4992}}}},
        {"3:2",  {{{960, 640},   {1248, 832},  {1632, 1088}, {1888, 1248}, {3552, 2368}, {4992, 3328}}}},
        {"21:9", {{{1152, 512},  {1536, 672},  {2048, 896},  {2304, 992},  {4480, 1920}, {6272, 2688}}}}
    }};
    for (const auto& row : kMatrix) {
        if (a == row.ratio) {
            return row.dims[static_cast<size_t>(tier)];
        }
    }
    return kMatrix[0].dims[static_cast<size_t>(tier)];
}

bool shot_has_spoken_dialogue(const StudioShot& shot) {
    for (const auto& d : shot.dials) {
        if (lower_ascii(trim_pc(d)) == "silent_shot") {
            return false;
        }
    }
    if (!trim_pc(shot.dialogue).empty()) {
        return true;
    }
    if (has_nonempty_dialogue_tag(shot.prompt)) {
        return true;
    }
    const std::string low = lower_ascii(shot.prompt);
    static const std::array<const char*, 8> kSpeakingMarkers = {{
        "says \"",
        "speaks \"",
        "says \xE2\x80\x9C",
        "speaks \xE2\x80\x9C",
        "\xE9\x81\x93\xEF\xBC\x9A\xE2\x80\x9C",
        "\xE8\xAF\xB4\xEF\xBC\x9A\xE2\x80\x9C",
        "\xE9\x81\x93:\"",
        "\xE8\xAF\xB4:\""
    }};
    for (const char* marker : kSpeakingMarkers) {
        if (low.find(marker) != std::string::npos) {
            return true;
        }
    }
    return false;
}

PromptLintResult lint_h3_prompt(const std::string& prompt, ShotMode mode, double cfg) {
    return lint_h3_prompt(prompt, mode, cfg, 0.0, {}, false);
}

PromptLintResult lint_h3_prompt(
    const std::string& prompt,
    ShotMode mode,
    double cfg,
    double duration_sec,
    const std::string& dialogue,
    bool has_identity_lora) {
    PromptLintResult res;
    if (trim_pc(prompt).empty()) {
        res.ok = false;
        res.issues.push_back({
            "error",
            "empty_prompt",
            "Prompt cannot be empty.",
            "Provide concrete subject, action, lighting, and acoustic atmosphere description.",
            ""
        });
        return res;
    }

    std::string working = prompt;
    bool fixed_any = false;
    bool need_clean_frame_suffix = false;

    const std::string low = lower_ascii(prompt);
    if (mode != ShotMode::Image && cfg <= 1.05) {
        struct NegRule {
            const char* needle;
            const char* replacement;
            bool append_clean_frame;
            const char* suggestion;
        };
        // Order longest-first so "no background music" matches before "no music".
        static const std::array<NegRule, 8> kBannedNegatives = {{
            {"no background music", "quiet ambient room tone", false, "Remove negative BGM phrase; CFG=1.0 models invert negative nouns into BGM harmonics."},
            {"no music", "quiet ambient room tone", false, "Replace negative music prohibition with diegetic sound description (e.g., quiet ambient room tone)."},
            {"without music", "quiet ambient room tone", false, "Use positive diegetic acoustic wording rather than 'without music'."},
            {"without blur", "crisp sharp focus", false, "Describe crisp sharp focus positively instead of 'without blur'."},
            {"no subtitle", "", true, "Omit 'no subtitle'; append 'clean unobstructed frame' positively."},
            {"no text", "", true, "Omit 'no text'; append 'clean unobstructed frame' positively."},
            {"no crying", "calm composed expression", false, "Describe calm composed facial muscles positively instead of 'no crying'."},
            {"no crowd", "empty quiet street", false, "Specify 'empty quiet street' positively rather than 'no crowd'."}
        }};
        for (const auto& rule : kBannedNegatives) {
            if (lint_helpers::replace_phrase_word_boundary_ci(working, rule.needle, rule.replacement)) {
                res.ok = false;
                if (rule.append_clean_frame) need_clean_frame_suffix = true;
                fixed_any = true;
                std::string step_fixed = cleanup_prompt_punctuation(working);
                if (need_clean_frame_suffix && lower_ascii(step_fixed).find("clean unobstructed frame") == std::string::npos) {
                    step_fixed = step_fixed.empty() ? "clean unobstructed frame" : (step_fixed + ", clean unobstructed frame");
                }
                res.issues.push_back({"error", "cfg1_negative_phrase", std::string("Banned negative phrase under CFG=1.0: '") + rule.needle + "'", rule.suggestion, step_fixed});
            }
        }
        lint_helpers::append_skin_and_structure_warnings(working, duration_sec, res);
        if (need_clean_frame_suffix) {
            working = cleanup_prompt_punctuation(working);
            if (lower_ascii(working).find("clean unobstructed frame") == std::string::npos) {
                working = working.empty() ? "clean unobstructed frame" : (working + ", clean unobstructed frame");
            }
        }
    }

    if (mode != ShotMode::Image && low.find("...") != std::string::npos &&
        (prompt.find('"') != std::string::npos || prompt.find("\xE2\x80\x9C") != std::string::npos)) {
        res.issues.push_back({
            "warning",
            "ellipsis_in_quotes",
            "Quotes containing ellipsis may induce unwanted burned-in subtitles on 16:9 frames.",
            "Use clean dialogue markers (<d>...</d>) or shorten ellipsis.",
            ""
        });
    }

    const std::string dlg_trimmed = trim_pc(dialogue);
    if (mode != ShotMode::Image && duration_sec > 0.2 && !dlg_trimmed.empty()) {
        const auto [cjk_chars, en_words] = count_dialogue_pacing_units(dlg_trimmed);
        const double cjk_rate = static_cast<double>(cjk_chars) / duration_sec;
        const double en_rate = static_cast<double>(en_words) / duration_sec;
        if (cjk_rate > 5.5 || en_rate > 3.8) {
            const double need_cjk = (cjk_chars > 0) ? (static_cast<double>(cjk_chars) / 5.5) : 0.0;
            const double need_en = (en_words > 0) ? (static_cast<double>(en_words) / 3.8) : 0.0;
            const double needed_sec = std::max(need_cjk, need_en);
            const int rec_frames = ceil_align_h3_frames(needed_sec * 24.0);
            res.recommended_frames = rec_frames;
            std::ostringstream msg;
            msg << "Dialogue pacing overloaded for " << std::fixed << std::setprecision(2) << duration_sec
                << "s (cjk=" << cjk_chars << ", words=" << en_words << ").";
            std::ostringstream sug;
            sug << "Extend duration or shorten line; recommendedFrames=" << rec_frames
                << " (~" << std::fixed << std::setprecision(2) << (static_cast<double>(rec_frames) / 24.0) << "s @ 24fps).";
            res.issues.push_back({
                "warning",
                "dialogue_pacing_overload",
                msg.str(),
                sug.str(),
                ""
            });
        }
    }

    if (has_identity_lora) {
        static const std::array<const char*, 8> kFacePhrases = {{
            "oval face",
            "double eyelids",
            "high nose bridge",
            "thin lips",
            "jawline",
            "\xE7\x93\x9C\xE5\xAD\x90\xE8\x84\xB8",
            "\xE5\x8F\x8C\xE7\x9C\xBC\xE7\x9A\xAE",
            "\xE9\xAB\x98\xE9\xBC\xBB\xE6\xA2\x81"
        }};
        std::vector<const char*> matched;
        const std::string low_work = lower_ascii(working);
        for (const char* phrase : kFacePhrases) {
            if (low_work.find(lower_ascii(phrase)) != std::string::npos) {
                matched.push_back(phrase);
            }
        }
        if (matched.size() >= 3) {
            for (const char* phrase : matched) {
                replace_all_case_insensitive(working, phrase, "");
            }
            working = cleanup_prompt_punctuation(working);
            fixed_any = true;
            res.issues.push_back({
                "warning",
                "lora_face_overdescription",
                "Identity LoRA/RefMod is active, yet prompt hardcodes " + std::to_string(matched.size()) + " facial feature phrases.",
                "Remove hardcoded facial descriptors so the identity reference stays accurate.",
                working
            });
        }
    }

    // 7. Lifelike portrait empirical guardrails (warning-only, preserves user prompt intent)
    {
        const std::string low_orig = lower_ascii(prompt);
        // 7a. Anti-wax slop keywords
        static constexpr std::array<const char*, 5> kWaxSlop = {{
            "flawless porcelain skin", "porcelain skin", "airbrushed", "8k, masterpiece", "ultra-detailed, hyperrealistic"
        }};
        for (const char* w : kWaxSlop) {
            if (low_orig.find(w) != std::string::npos) {
                res.issues.push_back({
                    "warning",
                    "lifelike_wax_slop_term",
                    std::string("Detected AI wax-skin slop term '") + w + "' which pulls output toward airbrushed plastic.",
                    "Replace with semi-matte natural skin, pinpoint T-zone sheen, tiny nose-wing pores, and rectangular window catchlights.",
                    ""
                });
                break;
            }
        }
        if (mode != ShotMode::Image) {
            // 7b. Dynamic blush amplification trap in video diffusion
            if (low_orig.find("peach flush") != std::string::npos ||
                low_orig.find("blush appears") != std::string::npos ||
                prompt.find("脸颊微红") != std::string::npos ||
                prompt.find("脸颊泛红") != std::string::npos) {
                res.issues.push_back({
                    "warning",
                    "lifelike_dynamic_blush_trap",
                    "Dynamic blush/flush cue in video prompt often amplifies into exaggerated cheek patches in later frames.",
                    "Remove dynamic cheek flush words from video motion; convey shyness via gaze shift, half-lowered eyelids, and restrained half-smile.",
                    ""
                });
            }
            // 7c. Soft piano / no-vocal BGM bleed when non_diegetic_music: N/A is missing
            if ((prompt.find("轻柔钢琴") != std::string::npos ||
                 prompt.find("无人声") != std::string::npos ||
                 low_orig.find("soft piano") != std::string::npos) &&
                low_orig.find("non_diegetic_music: n/a") == std::string::npos) {
                res.issues.push_back({
                    "warning",
                    "lifelike_bgm_bleed_risk",
                    "Mentioning piano/no-vocal cues in CFG=1.0 video prompt risks embedding continuous BGM harmonics into the raw stem.",
                    "Describe pure diegetic room ambience/breath and append 'non_diegetic_music: N/A'; mix music on A2 during editing.",
                    ""
                });
            }
        }
        // 7d. Oil-glare / plastic skin sheen traps (order longest-first for clean auto-fix)
        static constexpr std::array<const char*, 15> kOilGlareTerms = {{
            "dewy glossy skin", "dewy glossy", "glossy skin", "dewy skin", "wet-looking skin",
            "wet skin", "porcelain skin", "perspiration sheen", "oily sheen", "wet sheen",
            "oily skin", "dewy",
            "\xE6\xB2\xB9\xE5\x85\x89", "\xE6\xB0\xB4\xE5\x85\x89\xE8\x82\x8C", "\xE5\xA5\xB6\xE6\xB2\xB9\xE7\xA3\xA8\xE7\x9A\xAE"
        }};
        for (const char* term : kOilGlareTerms) {
            if (lower_ascii(working).find(term) != std::string::npos) {
                replace_all_case_insensitive(working, term, "semi-matte natural skin");
                working = cleanup_prompt_punctuation(working);
                fixed_any = true;
                res.issues.push_back({
                    "warning",
                    "lifelike_oil_glare_term",
                    std::string("Detected oily/glossy skin term '") + term + "' which inflates skin specular glare (OilGap > 0.23).",
                    "Replace with semi-matte natural skin, subtle nose-wing pores, and restrained T-zone pinpoint highlights.",
                    working
                });
                break;
            }
        }
        // 7e. Strong backlight / blown window / teal-orange traps
        static constexpr std::array<const char*, 10> kBacklightTraps = {{
            "backlit window behind subject", "window behind subject", "backlit window",
            "strong backlight", "harsh backlight", "bright skylight", "dramatic teal and orange",
            "keeping every shadow airy", "\xE9\x80\x86\xE5\x85\x89\xE5\xA4\xA7\xE7\xAA\x97", "\xE5\xA4\xA7\xE7\xAA\x97\xE9\x80\x86\xE5\x85\x89"
        }};
        for (const char* trap : kBacklightTraps) {
            if (lower_ascii(working).find(trap) != std::string::npos) {
                replace_all_case_insensitive(working, trap, "soft front-side diffused natural light");
                working = cleanup_prompt_punctuation(working);
                fixed_any = true;
                res.issues.push_back({
                    "warning",
                    "lifelike_backlight_trap",
                    std::string("Detected backlight/overexposure trap '") + trap + "' which crushes face exposure or blows out background.",
                    "Replace with soft front-side diffused daylight (LR 1.5:1-2.5:1) so facial midtones stay clean.",
                    working
                });
                break;
            }
        }
    }

    if (fixed_any) {
        working = cleanup_prompt_punctuation(working);
        res.fixed_prompt = working;
        res.auto_fixable = (working != prompt);
    }

    return res;
}

namespace {

bool is_static_image_ext(const std::string& path) {
    const std::string ext = lower_ascii(directcut::path_to_utf8(directcut::utf8_to_path(path).extension()));
    return ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".bmp" || ext == ".webp";
}

bool probe_image_header_dims(const std::string& path, int& out_w, int& out_h) {
    out_w = 0;
    out_h = 0;
    std::ifstream ifs(directcut::utf8_to_path(path), std::ios::binary);
    if (!ifs.is_open()) return false;
    unsigned char hdr[32]{};
    ifs.read(reinterpret_cast<char*>(hdr), sizeof(hdr));
    const std::streamsize got = ifs.gcount();
    if (got < 24) return false;

    // PNG signature + IHDR
    if (hdr[0] == 0x89 && hdr[1] == 0x50 && hdr[2] == 0x4E && hdr[3] == 0x47 &&
        hdr[12] == 'I' && hdr[13] == 'H' && hdr[14] == 'D' && hdr[15] == 'R') {
        out_w = (static_cast<int>(hdr[16]) << 24) | (static_cast<int>(hdr[17]) << 16) |
                (static_cast<int>(hdr[18]) << 8) | static_cast<int>(hdr[19]);
        out_h = (static_cast<int>(hdr[20]) << 24) | (static_cast<int>(hdr[21]) << 16) |
                (static_cast<int>(hdr[22]) << 8) | static_cast<int>(hdr[23]);
        return out_w > 0 && out_h > 0;
    }
    // BMP BITMAPINFOHEADER
    if (hdr[0] == 'B' && hdr[1] == 'M' && got >= 26) {
        const int32_t bw = static_cast<int32_t>(
            static_cast<uint32_t>(hdr[18]) | (static_cast<uint32_t>(hdr[19]) << 8) |
            (static_cast<uint32_t>(hdr[20]) << 16) | (static_cast<uint32_t>(hdr[21]) << 24));
        const int32_t bh = static_cast<int32_t>(
            static_cast<uint32_t>(hdr[22]) | (static_cast<uint32_t>(hdr[23]) << 8) |
            (static_cast<uint32_t>(hdr[24]) << 16) | (static_cast<uint32_t>(hdr[25]) << 24));
        out_w = std::abs(bw);
        out_h = std::abs(bh);
        return out_w > 0 && out_h > 0;
    }
    // JPEG SOF marker scan
    if (hdr[0] == 0xFF && hdr[1] == 0xD8) {
        ifs.clear();
        ifs.seekg(2, std::ios::beg);
        while (ifs.good()) {
            int b = ifs.get();
            if (b == EOF) break;
            if (b != 0xFF) continue;
            while (b == 0xFF) b = ifs.get();
            if (b == EOF) break;
            const int marker = b;
            if (marker == 0xD9 || marker == 0xDA) break;
            unsigned char len_b[2]{};
            if (!ifs.read(reinterpret_cast<char*>(len_b), 2)) break;
            const int seg_len = (static_cast<int>(len_b[0]) << 8) | static_cast<int>(len_b[1]);
            if (seg_len < 2) break;
            const bool is_sof =
                (marker >= 0xC0 && marker <= 0xC3) ||
                (marker >= 0xC5 && marker <= 0xC7) ||
                (marker >= 0xC9 && marker <= 0xCB) ||
                (marker >= 0xCD && marker <= 0xCF);
            if (is_sof && seg_len >= 7) {
                unsigned char sof[5]{};
                if (ifs.read(reinterpret_cast<char*>(sof), 5)) {
                    out_h = (static_cast<int>(sof[1]) << 8) | static_cast<int>(sof[2]);
                    out_w = (static_cast<int>(sof[3]) << 8) | static_cast<int>(sof[4]);
                    return out_w > 0 && out_h > 0;
                }
                break;
            }
            ifs.seekg(seg_len - 2, std::ios::cur);
        }
    }
    return false;
}

uint64_t fnv1a_64_str(const std::string& s) {
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : s) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ULL;
    }
    return h;
}

} // namespace

std::string prepare_ref_image_1024_aligned(
    const std::string& image_path,
    const std::string& cache_dir,
    int max_side) {
    if (image_path.empty() || !is_static_image_ext(image_path)) return image_path;
    const int capped = std::clamp(max_side, 256, 2048);
    std::error_code ec;
    const fs::path src = directcut::utf8_to_path(image_path);
    if (!fs::exists(src, ec) || !fs::is_regular_file(src, ec)) return image_path;

    int w = 0, h = 0;
    if (!probe_image_header_dims(image_path, w, h) || w <= 0 || h <= 0) {
        return image_path;
    }
    if (w <= capped && h <= capped && (w % 16 == 0) && (h % 16 == 0)) {
        return image_path;
    }

    const double scale = (std::max(w, h) > capped)
        ? (static_cast<double>(capped) / static_cast<double>(std::max(w, h)))
        : 1.0;
    const int tw = std::max(16, (static_cast<int>(std::floor(w * scale)) / 16) * 16);
    const int th = std::max(16, (static_cast<int>(std::floor(h * scale)) / 16) * 16);
    if (tw == w && th == h) return image_path;

    const uintmax_t fsize = fs::file_size(src, ec);
    if (ec) ec.clear();
    const auto mt = fs::last_write_time(src, ec);
    const int64_t mt_ticks = ec ? 0 : static_cast<int64_t>(mt.time_since_epoch().count());
    const std::string key_str = image_path + "|" + std::to_string(fsize) + "|" + std::to_string(mt_ticks) +
                                "|" + std::to_string(tw) + "x" + std::to_string(th);
    std::ostringstream hex;
    hex << std::hex << fnv1a_64_str(key_str);

    fs::path dir = cache_dir.empty()
        ? (src.parent_path() / ".directcut_ref1024_cache")
        : directcut::utf8_to_path(cache_dir);
    fs::create_directories(dir, ec);
    if (ec) return image_path;

    const fs::path dst = dir / ("ref1024_" + hex.str() + "_" + std::to_string(tw) + "x" + std::to_string(th) + ".png");
    const std::string dst_utf8 = directcut::path_to_utf8(dst);
    if (fs::exists(dst, ec) && fs::file_size(dst, ec) > 64) {
        return dst_utf8;
    }

    const std::string ffmpeg = resolve_ffmpeg_executable();
    if (ffmpeg.empty()) return image_path;

    const std::string vf = "scale=" + std::to_string(tw) + ":" + std::to_string(th) + ":flags=lanczos";
    const auto r = run_external_process(
        ffmpeg,
        {"-y", "-v", "error", "-i", image_path, "-vf", vf, "-frames:v", "1", dst_utf8},
        {},
        {},
        30,
        nullptr);
    if (r.exit_code == 0 && fs::exists(dst, ec) && fs::file_size(dst, ec) > 64) {
        return dst_utf8;
    }
    return image_path;
}

std::vector<std::string> build_tela_render_args(
    const StudioShot& shot,
    QualityTier tier,
    const TelaConfig& cfg,
    const std::string& output_path,
    const std::vector<StudioAsset>& assets,
    const std::string& vram_budget_override,
    const StudioShot* prev_shot,
    const StudioShot* next_shot) {
    std::vector<std::string> args;
    const LocalTelaConfig local = load_local_tela_config();
    std::string budget = !vram_budget_override.empty() ? vram_budget_override : cfg.vram_budget;
    if ((budget.empty() || budget == "auto") && !local.vram_budget.empty() && local.vram_budget != "auto") {
        budget = local.vram_budget;
    }
    const std::string spill_dir = !cfg.spill_dir.empty() ? cfg.spill_dir : local.spill_dir;
    const std::string vram_tier = (!cfg.vram_tier_preset.empty() && cfg.vram_tier_preset != "auto")
        ? cfg.vram_tier_preset : local.vram_tier_preset;
    std::string vae_dec_quant = !cfg.video_vae_quant.empty() ? cfg.video_vae_quant : local.video_vae_quant;
    if (vae_dec_quant.empty() && vram_tier == "vram_6_8g") {
        vae_dec_quant = "int8:bf16";
    }
    const bool auto_downscale_1024 = cfg.auto_downscale_refs_1024 && local.auto_downscale_refs_1024;
    const bool allow_low_vram_spectral = cfg.allow_low_vram_spectral || local.allow_low_vram_spectral;
    const std::string ref_cache_dir = !cfg.output_dir.empty()
        ? directcut::path_to_utf8(directcut::utf8_to_path(cfg.output_dir) / ".ref1024_cache")
        : std::string();
    auto maybe_prepare_ref = [&](const std::string& p) -> std::string {
        return auto_downscale_1024 ? prepare_ref_image_1024_aligned(p, ref_cache_dir, 1024) : p;
    };

    if (shot.mode == ShotMode::Image) {
        const int w = align_dim_32(shot.width > 0 ? shot.width : 1024);
        const int h = align_dim_32(shot.height > 0 ? shot.height : 1024);
        const std::string model = lower_ascii(shot.image_model.empty() ? "ideogram_4_6" : shot.image_model);
        const int default_steps = (model == "h3_ref2va_still") ? 12 : 8;
        const int steps = std::clamp(shot.steps > 0 ? shot.steps : default_steps, 1, 50);
        const std::string sampler = !shot.sampler.empty() ? shot.sampler : "euler";
        const std::string cfg_str = (shot.cfg_scale > 0.0) ? format_decimal_2(shot.cfg_scale) : "1.0";
        const double lora_strength = std::clamp(shot.lora_strength > 0.0 ? shot.lora_strength : 0.75, 0.05, 2.0);
        const bool suppress_skin_lora = std::find(shot.dials.begin(), shot.dials.end(), "no_skin_lora") != shot.dials.end();

        if (model == "h3_image") {
            const auto bundle = resolve_image_model_bundle("h3_image", cfg);
            const std::string ckpt = !bundle.checkpoint_path.empty() ? bundle.checkpoint_path : cfg.h3_image_checkpoint;
            const std::string vae = !bundle.vae_path.empty() ? bundle.vae_path : cfg.h3_image_vae;
            args.insert(args.end(), {
                "--checkpoint", ckpt,
                "--image-vae", vae,
                "--quant", "dit=" + bundle.dit_quant,
                "--quant", "text=" + (bundle.text_quant.empty() ? "nvfp4" : bundle.text_quant)
            });
            if (!bundle.text_encoder_path.empty()) {
                args.insert(args.end(), {"--text-encoder", bundle.text_encoder_path});
            }
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            }
        } else if (model == "fasth3_omniref_still") {
            args.insert(args.end(), {
                "--checkpoint", cfg.h3_omniref_checkpoint,
                "--quant", "dit=int8",
                "--quant", "text=nvfp4",
                "--audio", "none"
            });
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            }
        } else if (model == "h3_fl2va_still") {
            args.insert(args.end(), {
                "--checkpoint", cfg.h3_fl2va_checkpoint,
                "--quant", "dit=int8",
                "--quant", "text=nvfp4",
                "--audio", "none"
            });
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            } else if (!cfg.h3_turbo8_lora.empty()) {
                const std::string resolved_t8 = resolve_tela_model_file(
                    cfg,
                    cfg.h3_turbo8_lora,
                    {"loras", "loras/H3", "loras/MiniMax"},
                    {"minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"});
                const std::string t8_lora = !resolved_t8.empty() ? resolved_t8 : cfg.h3_turbo8_lora;
                args.insert(args.end(), {"--lora", t8_lora + ":1.0"});
            }
        } else if (model == "h3_ref2va_still") {
            args.insert(args.end(), {
                "--checkpoint", cfg.h3_ref2va_checkpoint,
                "--quant", "dit=int8",
                "--quant", "text=nvfp4",
                "--audio", "none"
            });
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            }
        } else if (model == "custom" && !shot.custom_checkpoint.empty()) {
            const std::string low_ckpt = lower_ascii(shot.custom_checkpoint);
            const std::string dit_q = infer_dit_quant_from_filename(shot.custom_checkpoint);
            args.insert(args.end(), {"--checkpoint", shot.custom_checkpoint});
            if (low_ckpt.find("ideogram") != std::string::npos) {
                const auto bundle = resolve_image_model_bundle("ideogram_4_6", cfg);
                args.insert(args.end(), {
                    "--text-encoder", !bundle.text_encoder_path.empty() ? bundle.text_encoder_path : cfg.ideogram_text_encoder,
                    "--vae", !bundle.vae_path.empty() ? bundle.vae_path : cfg.ideogram_vae,
                    "--quant", "dit=" + dit_q,
                    "--quant", "text=" + bundle.text_quant
                });
            } else if (low_ckpt.find("h3_image") != std::string::npos || low_ckpt.find("h3-image") != std::string::npos) {
                const auto bundle = resolve_image_model_bundle("h3_image", cfg);
                args.insert(args.end(), {
                    "--image-vae", !bundle.vae_path.empty() ? bundle.vae_path : cfg.h3_image_vae,
                    "--quant", "dit=" + dit_q,
                    "--quant", "text=" + bundle.text_quant
                });
                if (!bundle.text_encoder_path.empty()) {
                    args.insert(args.end(), {"--text-encoder", bundle.text_encoder_path});
                }
            } else if (low_ckpt.find("qwen_image") != std::string::npos ||
                       low_ckpt.find("qwen-image") != std::string::npos ||
                       low_ckpt.find("krea2") != std::string::npos ||
                       low_ckpt.find("krea-2") != std::string::npos ||
                       low_ckpt.find("magi2") != std::string::npos ||
                       low_ckpt.find("magi-2") != std::string::npos ||
                       low_ckpt.find("vidu_s3") != std::string::npos ||
                       low_ckpt.find("vidu-s3") != std::string::npos ||
                       low_ckpt.find("kandinsky_sr") != std::string::npos) {
                // Auto-family routing for non-H3 families: pass --checkpoint cleanly without H3-only flags.
                args.insert(args.end(), {
                    "--quant", "dit=" + dit_q,
                    "--quant", "text=auto"
                });
            } else {
                args.insert(args.end(), {
                    "--quant", "dit=" + dit_q,
                    "--quant", "text=auto",
                    "--audio", "none"
                });
            }
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            }
        } else {
            // Default: Explicit Ideogram 4.6 dev paths (NEVER use --preset ideogram4.6 due to packaged CLI flag bug)
            const auto bundle = resolve_image_model_bundle("ideogram_4_6", cfg);
            const std::string ckpt = !bundle.checkpoint_path.empty() ? bundle.checkpoint_path : cfg.ideogram_checkpoint;
            const std::string te = !bundle.text_encoder_path.empty() ? bundle.text_encoder_path : cfg.ideogram_text_encoder;
            const std::string vae = !bundle.vae_path.empty() ? bundle.vae_path : cfg.ideogram_vae;
            args.insert(args.end(), {
                "--checkpoint", ckpt,
                "--text-encoder", te,
                "--vae", vae,
                "--quant", "dit=" + bundle.dit_quant,
                "--quant", "text=" + bundle.text_quant
            });
            if (!shot.lora_path.empty()) {
                args.insert(args.end(), {"--lora", join_lora_strength(shot.lora_path, lora_strength)});
            } else if (!suppress_skin_lora) {
                const std::string skin_lora = resolve_ideogram_skin_lora_path(cfg);
                if (!skin_lora.empty()) {
                    args.insert(args.end(), {"--lora", join_lora_strength(skin_lora, lora_strength, "fold")});
                }
            }
        }

        args.insert(args.end(), {
            "--steps", std::to_string(steps),
            "--sampler", sampler,
            "--cfg", cfg_str
        });

        const std::string task = lower_ascii(shot.image_task.empty() ? "t2i" : shot.image_task);
        const bool is_ideogram = (model != "h3_image" && model != "fasth3_omniref_still" &&
                                  model != "h3_fl2va_still" && model != "h3_ref2va_still" &&
                                  (model != "custom" || lower_ascii(shot.custom_checkpoint).find("ideogram") != std::string::npos));

        int ref_count = 0;
        if (!shot.source_image_path.empty() && task != "t2i") {
            const bool can_native_inpaint = (task == "inpaint") && (!is_ideogram || !shot.mask_image_path.empty());
            if (can_native_inpaint) {
                args.insert(args.end(), {
                    "--canvas", shot.source_image_path,
                    "--denoise", format_decimal_2(std::clamp(shot.denoise, 0.05, 1.0))
                });
                if (!shot.mask_image_path.empty()) {
                    args.insert(args.end(), {"--mask", shot.mask_image_path + ":feather=8"});
                }
                if (is_ideogram && shot.snapback) {
                    args.insert(args.end(), {"--snapback", "on"});
                }
                if (shot.diff_diffusion) {
                    args.insert(args.end(), {"--diff-diffusion"});
                }
            } else {
                // Instruction edit (--ref <source>:match), plus Ideogram --snapback on;
                // Ideogram inpaint without mask falls back safely to reference edit.
                args.insert(args.end(), {"--ref", shot.source_image_path + ":match"});
                ++ref_count;
                if (is_ideogram && shot.snapback) {
                    args.insert(args.end(), {"--snapback", "on"});
                }
                if (shot.diff_diffusion) {
                    args.insert(args.end(), {"--diff-diffusion"});
                }
            }
        }
        if (shot.facefix) {
            args.insert(args.end(), {"--facefix"});
        }

        for (const auto& b : shot.refs) {
            if (ref_count >= 4) break;
            if (const auto* a = find_asset_by_id(assets, b.asset_id)) {
                if (!a->file_path.empty() && a->file_path != shot.source_image_path) {
                    const std::string sm = b.size_mode.empty() ? "match" : b.size_mode;
                    args.insert(args.end(), {"--ref", a->file_path + ":" + sm});
                    ++ref_count;
                }
            }
        }

        const std::string pmode = (cfg.preview_mode == "off" || cfg.preview_mode == "auto" || cfg.preview_mode == "on")
            ? cfg.preview_mode : std::string("on");
        args.insert(args.end(), {
            "--size", std::to_string(w) + "x" + std::to_string(h),
            "--frames", "1",
            "--seed", std::to_string(shot.seed),
            "--prompt", shot.prompt,
            "--preview", pmode
        });
        if (pmode != "off" && std::abs(cfg.preview_scale - 1.0) > 0.01) {
            args.insert(args.end(), {"--preview-scale", format_decimal_2(std::clamp(cfg.preview_scale, 0.5, 4.0))});
        }

        const std::string up = lower_ascii(shot.upscale_after);
        std::string target_up;
        if (is_upscaler_engine_id(up)) {
            target_up = up;
        } else if (up == "none" || up.empty()) {
            if (tier == QualityTier::Refine7B) target_up = "seedvr2_7b";
            else if (tier == QualityTier::BalancedLatentUp) target_up = "relayvsr_x2";
        }
        if (!target_up.empty()) {
            if (target_up == "taomate_refvsr") {
                const auto tb = resolve_upscaler_bundle("taomate_refvsr", cfg);
                const std::string tpath = !tb.checkpoint_path.empty() ? tb.checkpoint_path : cfg.taomate_refvsr_checkpoint;
                args.insert(args.end(), {"--latent-upscaler", tpath + ":x2"});
            } else {
                UpscaleOptions uopts;
                uopts.color_fix = "lab";
                uopts.seed = shot.seed;
                args.insert(args.end(), {
                    "--upscaler",
                    build_tela_upscaler_spec_string(target_up, cfg, uopts)
                });
            }
        }
        if (!budget.empty() && budget != "auto") {
            args.insert(args.end(), {"--vram-budget", budget});
        } else {
            args.insert(args.end(), {"--cuda-graph", "auto"});
        }
        if (!spill_dir.empty()) {
            args.insert(args.end(), {"--spill-dir", spill_dir});
        }
        args.insert(args.end(), {"-o", output_path});
        return args;
    }

    if (shot.mode == ShotMode::UpscaleOnly) {
        std::string in_path;
        if (const auto* t = shot.resolved_take()) in_path = t->output_path;
        if (in_path.empty() && shot.first_frame_asset_id.has_value()) {
            if (const auto* a = find_asset_by_id(assets, *shot.first_frame_asset_id)) in_path = a->file_path;
        }
        const std::string engine = (tier == QualityTier::Refine7B) ? "seedvr2_7b" : "relayvsr_x2";
        return build_tela_upscale_args(in_path, engine, cfg, output_path, 15, "lab", budget);
    }

    // Viggle-Remake NVFP4 Swap / Edit modes
    const std::string eng_low = lower_ascii(shot.video_engine);
    const bool is_viggle_swap = (shot.mode == ShotMode::ViggleSwap || eng_low == "viggle_swap");
    const bool is_viggle_edit = (shot.mode == ShotMode::ViggleEdit || eng_low == "viggle_edit");
    const std::string spec_mode = lower_ascii(shot.spectral_mode);
    const bool enable_spectral =
        (spec_mode == "on" || spec_mode == "speed" || spec_mode == "fixed") ||
        ((spec_mode.empty() || spec_mode == "auto" || spec_mode == "off") && allow_low_vram_spectral && tier == QualityTier::Draft);
    const std::string pmode = (cfg.preview_mode == "off" || cfg.preview_mode == "auto" || cfg.preview_mode == "on")
        ? cfg.preview_mode : std::string("on");

    if (is_viggle_swap || is_viggle_edit) {
        const int frames = align_h3_frames(shot.frames);
        const std::string resolved_ckpt = resolve_viggle_remake_checkpoint_path(is_viggle_edit, cfg);
        const std::string ckpt = !resolved_ckpt.empty()
            ? resolved_ckpt
            : (is_viggle_edit ? cfg.viggle_edit_checkpoint : cfg.viggle_swap_checkpoint);
        const std::string preset_path = resolve_viggle_remake_preset_path(cfg);
        const std::string req_vq = lower_ascii(shot.viggle_quant);
        const std::string detected_vq = infer_dit_quant_from_filename(ckpt);
        std::string vquant = detected_vq;
        if (!resolved_ckpt.empty()) {
            if (req_vq == "nvfp4a8" && detected_vq == "nvfp4") {
                vquant = "nvfp4a8";
            } else {
                vquant = detected_vq;
            }
        } else if (req_vq == "nvfp4a8" || req_vq == "int8" || req_vq == "int4" || req_vq == "w4a8" || req_vq == "nvfp4") {
            vquant = req_vq;
        }
        const std::string mp_str = format_decimal_2(std::clamp(shot.viggle_megapixels > 0.0 ? shot.viggle_megapixels : 0.38, 0.15, 0.85));

        if (!preset_path.empty()) {
            args.insert(args.end(), {"--preset", preset_path});
        } else {
            args.insert(args.end(), {
                "--remake", "on",
                "--lora", "none",
                "--sampler", "euler",
                "--cfg", "1.0",
                "--knots", "1.0,0.990476,0.965243,0.923077,0.8,0.631579,0.0",
                "--audio", "forced",
                "--keyframe-until", "0.9",
                "--spark", "on"
            });
        }
        args.insert(args.end(), {
            "--checkpoint", ckpt,
            "--quant", "dit=" + vquant,
            "--megapixels", mp_str
        });
        const std::string text_encoder = resolve_h3_video_text_encoder(cfg, false);
        if (!text_encoder.empty()) {
            args.insert(args.end(), {"--text-encoder", text_encoder});
            const std::string text_quant = infer_text_quant_from_filename(text_encoder);
            if (!text_quant.empty() && text_quant != "auto") {
                args.insert(args.end(), {"--quant", "text=" + text_quant});
            }
        }
        if (!enable_spectral) {
            args.insert(args.end(), {"--cuda-graph", "auto"});
        } else if (spec_mode == "speed") {
            args.insert(args.end(), {"--spectral", "speed"});
        } else {
            // Tela v0.5.24+ simplified --spectral CLI to off|on|speed (legacy 'fixed' maps to 'on')
            args.insert(args.end(), {"--spectral", "on"});
        }

        std::string src_video = shot.motion_video_path;
        if (src_video.empty() && shot.motion_video_asset_id.has_value()) {
            if (const auto* ma = find_asset_by_id(assets, *shot.motion_video_asset_id)) {
                src_video = ma->file_path;
            }
        }
        if (!src_video.empty()) {
            args.insert(args.end(), {"--ref", src_video});
        }

        if (shot.first_frame_asset_id.has_value()) {
            if (const auto* fa = find_asset_by_id(assets, *shot.first_frame_asset_id); fa && !fa->file_path.empty()) {
                args.insert(args.end(), {"--ref", fa->file_path});
            }
        }
        for (const auto& b : shot.refs) {
            const auto* a = find_asset_by_id(assets, b.asset_id);
            if (!a || a->file_path.empty()) continue;
            if (a->kind == AssetKind::Audio) {
                args.insert(args.end(), {"--audio", a->file_path});
            } else if (!shot.first_frame_asset_id.has_value() || a->id != *shot.first_frame_asset_id) {
                args.insert(args.end(), {"--ref", a->file_path});
            }
        }

        if (!shot.viggle_pins.empty() && lower_ascii(shot.viggle_pins) != "none") {
            args.insert(args.end(), {"--pins", shot.viggle_pins});
        }

        const std::string compiled_prompt = compile_shot_prompt_with_continuity(shot, prev_shot, next_shot);
        args.insert(args.end(), {
            "--frames", std::to_string(frames),
            "--seed", std::to_string(shot.seed),
            "--prompt", compiled_prompt,
            "--preview", pmode
        });
        if (pmode != "off" && std::abs(cfg.preview_scale - 1.0) > 0.01) {
            args.insert(args.end(), {"--preview-scale", format_decimal_2(std::clamp(cfg.preview_scale, 0.5, 4.0))});
        }
        if (!budget.empty() && budget != "auto") {
            args.insert(args.end(), {"--vram-budget", budget});
        }
        if (!spill_dir.empty()) {
            args.insert(args.end(), {"--spill-dir", spill_dir});
        }
        args.insert(args.end(), {"-o", output_path});
        return args;
    }

    // Video generation modes (T2VA / I2VA / FL2VA / Ref2VA / Motion2VA)
    int frames = align_h3_frames(shot.frames);
    if (shot.extra_fields.is_object()) {
        const std::string extend_from = shot.extra_fields.value("extendFromPath", std::string{});
        if (!extend_from.empty() && shot.mode != ShotMode::Image) {
            if (shot.extra_fields.contains("extendFrames") && shot.extra_fields.at("extendFrames").is_number_integer() && shot.extra_fields.at("extendFrames").get<int>() > 0) {
                frames = align_h3_frames(shot.extra_fields.at("extendFrames").get<int>());
            } else {
                frames = align_h3_frames(shot.frames + 17);
            }
        }
    }
    const bool is_ref2va = (shot.mode == ShotMode::Ref2VA);
    const bool is_motion2va = (shot.mode == ShotMode::Motion2VA);
    const bool is_omni_mode = is_ref2va || is_motion2va;
    const bool is_pih3_4 = (eng_low == "pi_h3_1_5_4step");
    const bool is_pih3_2 = (eng_low == "pi_h3_1_5_2step");
    const bool is_pih3 = is_pih3_4 || is_pih3_2;
    const bool is_full_30 = (eng_low == "h3_full_30step");
    const bool is_omni_eng = (eng_low == "fasth3_omniref");
    const bool is_anyflow2_ref = (eng_low == "anyflow2_ref2va");
    const bool is_anyflow2_t2v = (eng_low == "anyflow2_t2va");
    const bool is_pika_flex = (eng_low == "pika_h3_flex");
    const bool is_lightx2v = (eng_low == "lightx2v_turbo");
    const bool is_singularity = (eng_low == "singularity_v1_3");
    const bool is_codec_opsd = (eng_low == "codec_opsd_ref2va");

    std::string ckpt;
    std::string dit_quant = "int8";
    if (is_singularity) {
        const std::string resolved_sing = resolve_tela_model_file(
            cfg,
            cfg.singularity_ref2va_checkpoint,
            {"diffusion_models", "diffusion_models/H3", "diffusion_models/MiniMax"},
            {
                "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors",
                "minimax_h3_singularity_ref2va_v1.3_int8_convrot.safetensors",
                "minimax_h3_singularity_ref2va_v1.3_bf16.safetensors"
            });
        ckpt = !resolved_sing.empty() ? resolved_sing : cfg.singularity_ref2va_checkpoint;
        dit_quant = infer_dit_quant_from_filename(ckpt);
    } else if (is_codec_opsd) {
        const std::string resolved_co = resolve_tela_model_file(
            cfg,
            cfg.codec_opsd_ref2va_checkpoint,
            {"diffusion_models", "diffusion_models/H3", "diffusion_models/MiniMax"},
            {
                "codec_opsd_h3_ref2va_4step_int8.safetensors",
                "codec_opsd_h3_ref2va_4step_bf16.safetensors"
            });
        if (!resolved_co.empty()) {
            ckpt = resolved_co;
            dit_quant = infer_dit_quant_from_filename(ckpt);
        } else {
            auto rpair = resolve_h3_video_checkpoint(true, cfg);
            ckpt = rpair.first;
            dit_quant = rpair.second;
        }
    } else if (is_anyflow2_ref) {
        auto rpair = resolve_h3_video_checkpoint(true, cfg);
        ckpt = rpair.first;
        dit_quant = rpair.second;
    } else if (is_anyflow2_t2v) {
        auto rpair = resolve_h3_video_checkpoint(false, cfg);
        ckpt = rpair.first;
        dit_quant = rpair.second;
    } else if (is_pika_flex || is_lightx2v) {
        auto rpair = resolve_h3_video_checkpoint(is_omni_mode, cfg);
        ckpt = rpair.first;
        dit_quant = rpair.second;
    } else if (is_pih3 || is_full_30) {
        if (is_omni_mode) {
            auto rpair = resolve_h3_video_checkpoint(true, cfg);
            ckpt = rpair.first;
            dit_quant = rpair.second;
        } else {
            auto rpair = resolve_h3_video_checkpoint(false, cfg);
            ckpt = rpair.first;
            dit_quant = rpair.second;
        }
    } else if (is_omni_eng || (eng_low == "auto" && is_omni_mode)) {
        auto rpair = resolve_h3_video_checkpoint(true, cfg);
        ckpt = rpair.first;
        dit_quant = rpair.second;
    } else {
        auto rpair = resolve_h3_video_checkpoint(false, cfg);
        ckpt = rpair.first;
        dit_quant = rpair.second;
    }
    const bool is_omni = is_omni_mode || is_omni_eng || is_anyflow2_ref || is_singularity || is_codec_opsd;

    const auto [gen_w, gen_h] = compute_video_render_dims(shot, tier);

    int steps = 4;
    if (is_pih3) {
        steps = is_pih3_2 ? 2 : 4;
    } else if (is_anyflow2_ref || is_anyflow2_t2v) {
        steps = 4;
    } else if (is_pika_flex) {
        steps = 6;
    } else if (is_lightx2v) {
        steps = is_omni_mode ? 4 : ((tier == QualityTier::Draft) ? 4 : 8);
    } else if (is_singularity) {
        steps = (shot.steps > 0 ? std::clamp(shot.steps, 4, 30) : 8);
    } else if (is_codec_opsd) {
        steps = 4;
    } else if (is_full_30) {
        steps = (shot.steps >= 12) ? std::clamp(shot.steps, 12, 50) : 30;
    } else if (is_omni) {
        steps = (shot.steps > 0 ? std::clamp(shot.steps, 4, 30) : 8);
    } else {
        steps = (tier == QualityTier::Draft) ? 4 : 8;
    }

    std::string sampler_name = "euler";
    std::string knots_spec;
    if (is_pih3) {
        sampler_name = "piflow";
    } else if (is_anyflow2_ref && steps == 4) {
        sampler_name = "euler";
        knots_spec = "1.0,0.968944,0.905660,0.705882,0.0";
    } else if (is_anyflow2_t2v && steps == 4) {
        sampler_name = "euler";
        knots_spec = "1.0,0.967742,0.900000,0.666667,0.0";
    } else if (is_pika_flex) {
        sampler_name = "lcm";
        knots_spec = "1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0";
    }

    args.insert(args.end(), {"--checkpoint", ckpt});
    if (is_pih3) {
        const std::string resolved_dwd = resolve_pi_h3_1_5_adapter_path(steps, cfg);
        const std::string dwd_path = !resolved_dwd.empty()
            ? resolved_dwd
            : (is_pih3_2 ? cfg.pi_h3_1_5_2step_adapter : cfg.pi_h3_1_5_4step_adapter);
        args.insert(args.end(), {"--lora", "none", "--dwd-adapter", dwd_path});
    } else if (is_anyflow2_ref) {
        const std::string resolved_lora = resolve_tela_model_file(
            cfg, cfg.anyflow2_ref2va_lora, {"loras", "loras/H3", "loras/MiniMax"},
            {"anyflow2_h3_ref2va_33b_4step_bf16.safetensors"});
        const std::string lora = !resolved_lora.empty() ? resolved_lora : cfg.anyflow2_ref2va_lora;
        args.insert(args.end(), {"--lora", lora + ":1.0"});
    } else if (is_anyflow2_t2v) {
        const std::string resolved_lora = resolve_tela_model_file(
            cfg, cfg.anyflow2_t2va_lora, {"loras", "loras/H3", "loras/MiniMax"},
            {"anyflow2_h3_t2va_33b_4step_bf16.safetensors"});
        const std::string lora = !resolved_lora.empty() ? resolved_lora : cfg.anyflow2_t2va_lora;
        args.insert(args.end(), {"--lora", lora + ":1.0"});
    } else if (is_pika_flex) {
        const std::string& raw_lora = is_omni_mode ? cfg.pika_h3_flex_ref2va_lora : cfg.pika_h3_flex_fl2va_lora;
        const std::string resolved_lora = resolve_tela_model_file(
            cfg, raw_lora, {"loras", "loras/H3", "loras/MiniMax"}, {raw_lora});
        const std::string lora = !resolved_lora.empty() ? resolved_lora : raw_lora;
        args.insert(args.end(), {"--lora", lora + ":1.0"});
    } else if (is_lightx2v) {
        const std::string& raw_lora = is_omni_mode
            ? cfg.lightx2v_ref2v_turbo_lora
            : ((steps == 4) ? cfg.h3_turbo4_lora : cfg.h3_turbo8_lora);
        const std::string resolved_lora = resolve_tela_model_file(
            cfg, raw_lora, {"loras", "loras/H3", "loras/MiniMax"}, {raw_lora});
        const std::string lora = !resolved_lora.empty() ? resolved_lora : raw_lora;
        args.insert(args.end(), {"--lora", lora + ":1.0"});
    } else if (is_singularity || is_codec_opsd || is_full_30) {
        args.insert(args.end(), {"--lora", "none"});
    } else if (!is_omni) {
        const std::string raw_lora = (steps == 4) ? cfg.h3_turbo4_lora : cfg.h3_turbo8_lora;
        const std::string resolved_lora = resolve_tela_model_file(
            cfg,
            raw_lora,
            {"loras", "loras/H3", "loras/MiniMax"},
            steps == 4
                ? std::vector<std::string>{"minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors"}
                : std::vector<std::string>{"minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"});
        const std::string lora = !resolved_lora.empty() ? resolved_lora : raw_lora;
        args.insert(args.end(), {"--lora", lora + ":1.0"});
    }

    args.insert(args.end(), {
        "--steps", std::to_string(steps),
        "--sampler", sampler_name,
        "--cfg", "1.0"
    });
    if (!knots_spec.empty()) {
        args.insert(args.end(), {"--knots", knots_spec});
    } else {
        args.insert(args.end(), {"--shift", "12/3"});
    }
    // Optional Plato-key + small Qwen3-VL text encoder acceleration
    std::string text_quant = "nvfp4";
    const auto [plato_te, plato_key] = resolve_plato_text_encoder_and_key(cfg);
    if (!plato_te.empty() && !plato_key.empty()) {
        args.insert(args.end(), {"--text-encoder", plato_te, "--plato-key", plato_key});
    } else {
        const std::string text_encoder = resolve_h3_video_text_encoder(cfg, true);
        if (!text_encoder.empty()) {
            args.insert(args.end(), {"--text-encoder", text_encoder});
            const std::string resolved_text_quant = infer_text_quant_from_filename(text_encoder);
            if (!resolved_text_quant.empty() && resolved_text_quant != "auto") text_quant = resolved_text_quant;
        }
    }
    args.insert(args.end(), {
        "--quant", "dit=" + dit_quant,
        "--quant", "vae-video-enc=fp16",
        "--quant", "text=" + text_quant
    });
    if (!vae_dec_quant.empty() && lower_ascii(vae_dec_quant) != "auto") {
        const std::string qval = (vae_dec_quant.find('=') != std::string::npos)
            ? vae_dec_quant
            : ("vae-video-dec=" + vae_dec_quant);
        args.insert(args.end(), {"--quant", qval});
    }

    // Long-video windowing (> 362 frames or explicit window_blend)
    const std::string wb_low = lower_ascii(shot.window_blend);
    if (frames > 362 || (!wb_low.empty() && wb_low != "off")) {
        std::string blend_arg = "average";
        if (wb_low == "pin") blend_arg = "pin";
        else if (wb_low == "warmup") blend_arg = "warmup:4:5";
        else if (wb_low == "average") blend_arg = "average";
        args.insert(args.end(), {"--window-frames", "141", "--window-blend", blend_arg});
    }

    // Step cache, ref-tokens & facefix
    const std::string sc_low = lower_ascii(shot.step_cache);
    if (sc_low == "liteca" || sc_low == "tea") {
        args.insert(args.end(), {"--step-cache", sc_low});
    }
    const std::string rt_low = lower_ascii(shot.ref_tokens_mode);
    if (is_codec_opsd || rt_low == "codec") {
        args.insert(args.end(), {"--ref-tokens", "codec"});
    }
    if (shot.facefix) {
        args.insert(args.end(), {"--facefix"});
    }

    if (!enable_spectral) {
        args.insert(args.end(), {"--cuda-graph", "auto"});
    } else if (spec_mode == "speed") {
        args.insert(args.end(), {"--spectral", "speed"});
    } else {
        // Tela v0.5.24+ simplified --spectral CLI to off|on|speed (legacy 'fixed' maps to 'on')
        args.insert(args.end(), {"--spectral", "on"});
    }
    if (shot.spark) {
        args.insert(args.end(), {"--spark", "on", "--spark-reblock-reuse", "on"});
    }
    if (budget == "auto" && cfg.preload_codecs) {
        args.insert(args.end(), {"--preload-codecs", "on"});
    }

    if ((shot.mode == ShotMode::I2VA || shot.mode == ShotMode::FL2VA) && shot.first_frame_asset_id.has_value()) {
        if (const auto* a = find_asset_by_id(assets, *shot.first_frame_asset_id)) {
            if (!a->file_path.empty()) args.insert(args.end(), {"--first-frame", maybe_prepare_ref(a->file_path)});
        }
    }
    if (shot.mode == ShotMode::FL2VA && shot.last_frame_asset_id.has_value()) {
        if (const auto* a = find_asset_by_id(assets, *shot.last_frame_asset_id)) {
            if (!a->file_path.empty()) args.insert(args.end(), {"--last-frame", maybe_prepare_ref(a->file_path)});
        }
    }

    if (is_omni && shot.ref_cache_dna) {
        args.insert(args.end(), {"--ref-cache", "dna"});
    }

    bool has_visual_ref = false;
    bool has_custom_audio = false;
    const bool has_spoken_dialogue = shot_has_spoken_dialogue(shot);
    const bool keep_audio_ref = std::find(shot.dials.begin(), shot.dials.end(), "keep_audio_ref") != shot.dials.end();
    const bool allow_audio_ref = has_spoken_dialogue || keep_audio_ref || is_motion2va;
    std::set<std::string> emitted_refmods;
    for (const auto& b : shot.refs) {
        const auto* a = find_asset_by_id(assets, b.asset_id);
        if (!a) continue;
        if ((a->kind == AssetKind::RefMod || a->kind == AssetKind::Character) &&
            a->refmod_path.has_value() && !a->refmod_path->empty()) {
            if (emitted_refmods.insert(*a->refmod_path).second) {
                args.insert(args.end(), {"--refmod", join_lora_strength(*a->refmod_path, b.strength)});
            }
            has_visual_ref = true;
        } else if (a->kind == AssetKind::Audio && !a->file_path.empty()) {
            if (allow_audio_ref) {
                args.insert(args.end(), {"--audio", a->file_path});
                has_custom_audio = true;
            }
        } else if (!a->file_path.empty()) {
            const std::string sm = b.size_mode.empty() ? "match" : b.size_mode;
            args.insert(args.end(), {"--ref", maybe_prepare_ref(a->file_path) + ":" + sm});
            has_visual_ref = true;
        }
    }

    // Fallback: if Motion2VA has no explicit ref binding yet, promote bound first_frame as <Picture 1>
    if (is_motion2va && !has_visual_ref && shot.first_frame_asset_id.has_value()) {
        if (const auto* a = find_asset_by_id(assets, *shot.first_frame_asset_id); a && !a->file_path.empty()) {
            args.insert(args.end(), {"--ref", maybe_prepare_ref(a->file_path) + ":match"});
        }
    }

    std::string motion_src = shot.motion_video_path;
    if (is_motion2va && motion_src.empty() && shot.motion_video_asset_id.has_value()) {
        if (const auto* ma = find_asset_by_id(assets, *shot.motion_video_asset_id)) {
            motion_src = ma->file_path;
        }
    }
    const bool is_controlnet_motion = is_motion2va && (lower_ascii(shot.motion_engine) == "controlnet_canny");
    if (is_motion2va && !motion_src.empty()) {
        if (is_controlnet_motion) {
            const std::string cn = resolve_controlnet_union_path(cfg);
            const std::string cn_path = !cn.empty() ? cn : cfg.fun_controlnet_union;
            const double st = std::clamp(shot.motion_strength, 0.1, 2.0);
            const double ep = std::clamp(shot.motion_end_pct, 0.1, 1.0);
            args.insert(args.end(), {
                "--controlnet", cn_path + ":" + format_decimal_2(st) + ":0.0:" + format_decimal_2(ep),
                "--control", motion_src
            });
        } else {
            args.insert(args.end(), {"--ref", motion_src + ":0.25mp"});
        }
    }

    if (!has_custom_audio) {
        if (is_motion2va) {
            const std::string mam = lower_ascii(shot.motion_audio_mode);
            if (!shot.generate_audio || mam == "none") {
                args.insert(args.end(), {"--audio", "none"});
            } else if (mam == "forced" && !is_controlnet_motion) {
                args.insert(args.end(), {"--audio", "forced"});
            } else {
                args.insert(args.end(), {"--audio", "generate"});
            }
        } else if (shot.generate_audio) {
            args.insert(args.end(), {"--audio", "generate"});
        } else {
            args.insert(args.end(), {"--audio", "none"});
        }
    }

    for (const auto& d : shot.dials) {
        if (!d.empty()) args.insert(args.end(), {"--dial", d});
    }

    const std::string compiled_prompt = compile_shot_prompt_with_continuity(shot, prev_shot, next_shot);
    args.insert(args.end(), {
        "--size", std::to_string(gen_w) + "x" + std::to_string(gen_h),
        "--frames", std::to_string(frames),
        "--seed", std::to_string(shot.seed),
        "--prompt", compiled_prompt,
        "--preview", pmode
    });
    if (pmode != "off" && std::abs(cfg.preview_scale - 1.0) > 0.01) {
        args.insert(args.end(), {"--preview-scale", format_decimal_2(std::clamp(cfg.preview_scale, 0.5, 4.0))});
    }

    const std::string two_stage = lower_ascii(shot.two_stage_upscaler);
    const std::string custom_lu_spec =
        (shot.extra_fields.is_object() && shot.extra_fields.contains("latentUpscalerSpec") &&
         shot.extra_fields.at("latentUpscalerSpec").is_string())
            ? shot.extra_fields.at("latentUpscalerSpec").get<std::string>()
            : std::string();
    if (!custom_lu_spec.empty()) {
        args.insert(args.end(), {"--latent-upscaler", custom_lu_spec});
    } else if (two_stage == "inplace_refine") {
        args.insert(args.end(), {"--latent-upscaler", "none:denoise=0.40:steps=4"});
    } else if (two_stage == "h3_latent_upscaler") {
        const std::string resolved_lu = resolve_latent_upscaler_path(cfg);
        const std::string lu_path = !resolved_lu.empty() ? resolved_lu : cfg.latent_upscaler_3d;
        if (!lu_path.empty()) {
            args.insert(args.end(), {"--latent-upscaler", lu_path + ":x2"});
        }
    } else if (two_stage.empty() || two_stage == "none") {
        if (tier == QualityTier::BalancedLatentUp) {
            const std::string resolved_lu = resolve_latent_upscaler_path(cfg);
            const std::string lu_path = !resolved_lu.empty() ? resolved_lu : cfg.latent_upscaler_3d;
            if (!lu_path.empty()) {
                // Empirical sweet spot: 0.89s latent upscale, near-native LapVar, zero deload!
                args.insert(args.end(), {"--latent-upscaler", lu_path});
            }
        } else if (tier == QualityTier::Refine7B && !cfg.seedvr2_7b_checkpoint.empty()) {
            UpscaleOptions uopts;
            uopts.color_fix = "lab";
            uopts.seed = shot.seed;
            args.insert(args.end(), {
                "--upscaler",
                build_tela_upscaler_spec_string("seedvr2_7b", cfg, uopts)
            });
        }
    }

    // Tela v0.5.26+ early-stop preview & request caching flags via extra_fields
    // plus v0.6.x lossless latent chain / resume-step continuation flags.
    std::string effective_out = output_path;
    std::string stop_preview_path;
    int stop_after_k = 0;
    if (shot.extra_fields.is_object()) {
        const auto& ef = shot.extra_fields;
        if (ef.contains("stopAfterStep") && ef.at("stopAfterStep").is_number_integer()) {
            const int stop_k = ef.at("stopAfterStep").get<int>();
            if (stop_k > 0) {
                stop_after_k = stop_k;
                args.insert(args.end(), {"--stop-after-step", std::to_string(stop_k)});
                if (ef.contains("stopPreviewPath") && ef.at("stopPreviewPath").is_string()) {
                    stop_preview_path = ef.at("stopPreviewPath").get<std::string>();
                }
                if (stop_preview_path.empty() && shot.mode != ShotMode::Image) {
                    fs::path pp(directcut::utf8_to_path(output_path));
                    pp.replace_extension(".mp4");
                    stop_preview_path = directcut::path_to_utf8(pp);
                }
                if (!stop_preview_path.empty()) {
                    args.insert(args.end(), {"--stop-preview", stop_preview_path});
                }
            }
        }
        if (ef.contains("saveRequestPath") && ef.at("saveRequestPath").is_string()) {
            const std::string srp = ef.at("saveRequestPath").get<std::string>();
            if (!srp.empty()) args.insert(args.end(), {"--save-request", srp});
        }
        if (ef.contains("requestPath") && ef.at("requestPath").is_string()) {
            const std::string rp = ef.at("requestPath").get<std::string>();
            if (!rp.empty()) args.insert(args.end(), {"--request", rp});
        }

        if (shot.mode != ShotMode::Image && ((stop_after_k > 0) || ef.value("saveLatent", false))) {
            fs::path lp(directcut::utf8_to_path(effective_out));
            lp.replace_extension(".safetensors");
            effective_out = directcut::path_to_utf8(lp);
        }

        const std::string resume_latent = ef.value("resumeFromLatent", std::string{});
        const int resume_step = ef.value("resumeStep", 0);
        if (!resume_latent.empty() && resume_step >= 1 && shot.mode != ShotMode::Image) {
            args.insert(args.end(), {"--canvas", resume_latent, "--resume-step", std::to_string(resume_step)});
        } else {
            const std::string extend_from = ef.value("extendFromPath", std::string{});
            if (!extend_from.empty() && shot.mode != ShotMode::Image) {
                const int ext_frames = align_h3_frames(ef.value("extendFrames", 0) > 0 ? ef.value("extendFrames", 0) : shot.frames);
                std::string ext_pos = lower_ascii(ef.value("extendPosition", std::string{"tail"}));
                if (ext_pos != "head" && ext_pos != "tail") ext_pos = "tail";
                args.insert(args.end(), {"--extend", extend_from + ":" + std::to_string(ext_frames) + ":" + ext_pos});
            }
        }

        if (ef.contains("prefixNoiseAug") && ef.at("prefixNoiseAug").is_number()) {
            const double pna = ef.at("prefixNoiseAug").get<double>();
            const bool has_dub = !shot.motion_video_path.empty() ||
                (ef.contains("dubPath") && ef.at("dubPath").is_string() && !ef.at("dubPath").get<std::string>().empty());
            if (pna > 0.0 && pna <= 0.5 && !shot.facefix && resume_latent.empty() && !has_dub) {
                std::ostringstream pna_ss;
                pna_ss << std::setprecision(4) << pna;
                args.insert(args.end(), {"--prefix-noise-aug", pna_ss.str()});
            }
        }
    }

    if (!budget.empty() && budget != "auto") {
        args.insert(args.end(), {"--vram-budget", budget});
    }
    if (!spill_dir.empty()) {
        args.insert(args.end(), {"--spill-dir", spill_dir});
    }
    args.insert(args.end(), {"-o", effective_out});
    return args;
}

std::vector<std::string> build_tela_upscale_args(
    const std::string& input_path,
    const std::string& engine,
    const TelaConfig& cfg,
    const std::string& output_path,
    const UpscaleOptions& opts) {
    const LocalTelaConfig local_up = load_local_tela_config();
    const std::string spill_dir = !cfg.spill_dir.empty() ? cfg.spill_dir : local_up.spill_dir;
    const std::string norm_engine = normalize_upscaler_engine(engine);
    const std::string pmode = (cfg.preview_mode == "off" || cfg.preview_mode == "auto" || cfg.preview_mode == "on")
        ? cfg.preview_mode : std::string("on");
    if (norm_engine == "taomate_refvsr") {
        const auto [ckpt, dit_q] = resolve_h3_video_checkpoint(true, cfg);
        const auto tb = resolve_upscaler_bundle("taomate_refvsr", cfg);
        const std::string tpath = !tb.checkpoint_path.empty() ? tb.checkpoint_path : cfg.taomate_refvsr_checkpoint;
        std::vector<std::string> args = {
            "--checkpoint", ckpt,
            "--quant", "dit=" + dit_q,
            "--ref", input_path,
            "--latent-upscaler", tpath + ":x2",
            "--steps", "2",
            "--preview", pmode
        };
        if (pmode != "off" && std::abs(cfg.preview_scale - 1.0) > 0.01) {
            args.insert(args.end(), {"--preview-scale", format_decimal_2(std::clamp(cfg.preview_scale, 0.5, 4.0))});
        }
        const std::string budget = !opts.vram_budget_override.empty() ? opts.vram_budget_override : cfg.vram_budget;
        if (!budget.empty() && budget != "auto") {
            args.insert(args.end(), {"--vram-budget", budget});
        }
        if (!spill_dir.empty()) {
            args.insert(args.end(), {"--spill-dir", spill_dir});
        }
        args.insert(args.end(), {"-o", output_path});
        return args;
    }

    std::vector<std::string> args = {"-i", input_path};
    const std::string spec = build_tela_upscaler_spec_string(engine, cfg, opts);
    args.insert(args.end(), {"--upscaler", spec, "--preview", pmode});
    if (pmode != "off" && std::abs(cfg.preview_scale - 1.0) > 0.01) {
        args.insert(args.end(), {"--preview-scale", format_decimal_2(std::clamp(cfg.preview_scale, 0.5, 4.0))});
    }
    const std::string budget = !opts.vram_budget_override.empty() ? opts.vram_budget_override : cfg.vram_budget;
    if (!budget.empty() && budget != "auto") {
        args.insert(args.end(), {"--vram-budget", budget});
    }
    if (!spill_dir.empty()) {
        args.insert(args.end(), {"--spill-dir", spill_dir});
    }
    args.insert(args.end(), {"-o", output_path});
    return args;
}

std::vector<std::string> build_tela_upscale_args(
    const std::string& input_path,
    const std::string& engine,
    const TelaConfig& cfg,
    const std::string& output_path,
    int interval,
    const std::string& color_fix,
    const std::string& vram_budget_override) {
    UpscaleOptions opts;
    opts.interval = interval;
    opts.color_fix = color_fix;
    opts.vram_budget_override = vram_budget_override;
    return build_tela_upscale_args(input_path, engine, cfg, output_path, opts);
}

namespace {

bool is_default_serve_worker_lora(ShotMode mode, const std::string& lora_path) {
    const std::string name = lower_ascii(fs::path(directcut::utf8_to_path(lora_path)).filename().string());
    if (name.empty()) return true;
    if (mode == ShotMode::Image) {
        return name == "id46dev_nb3_000001400.safetensors";
    }
    return name == "minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors" ||
           name.find("h3_fl2v_turbo_4step") != std::string::npos;
}

void append_serve_lora_option(nlohmann::json& opts, const StudioShot& shot) {
    if (shot.lora_path.empty() || lower_ascii(shot.lora_path) == "none") return;
    if (is_default_serve_worker_lora(shot.mode, shot.lora_path)) return;
    // Tela serve HTTP options require a bare LoRA filename (directories are rejected by serve).
    const std::string bare_name = directcut::path_to_utf8(fs::path(directcut::utf8_to_path(shot.lora_path)).filename());
    const std::string lora_key = bare_name.empty() ? shot.lora_path : bare_name;
    const double strength = std::clamp(shot.lora_strength > 0.0 ? shot.lora_strength : 0.75, 0.05, 2.0);
    opts.push_back("lora=" + join_lora_strength(lora_key, strength));
}

} // namespace

ServePayloadResult build_serve_payload_safe(const StudioShot& shot, bool allow_upscaler_in_serve) {
    ServePayloadResult out;
    if (allow_upscaler_in_serve) {
        out.ok = false;
        out.error = "Safety guard: pixel upscaler inside tela serve requests is forbidden to prevent base generator deload (e.g. 20s 32B TE reload penalty). Use standalone tela render or --latent-upscaler instead.";
        return out;
    }

    // Never inject --spectral / spectral= in serve or CLI defaults (empirical v0.5.23 audit: disables cuda_graph and degrades face/props).
    if (shot.mode == ShotMode::Image) {
        const int w = align_dim_32(shot.width > 0 ? shot.width : 1024);
        const int h = align_dim_32(shot.height > 0 ? shot.height : 1024);
        nlohmann::json opts = nlohmann::json::array();
        append_serve_lora_option(opts, shot);
        out.payload = {
            {"prompt", shot.prompt},
            {"size", std::to_string(w) + "x" + std::to_string(h)},
            {"steps", std::clamp(shot.steps > 0 ? shot.steps : 8, 4, 28)},
            {"seed", shot.seed},
            {"response_format", "b64_json"}
        };
        if (!opts.empty()) {
            out.payload["options"] = std::move(opts);
        }
        return out;
    }

    const int frames = align_h3_frames(shot.frames);
    const int w = align_dim_32(shot.width > 0 ? shot.width : 960);
    const int h = align_dim_32(shot.height > 0 ? shot.height : 544);
    nlohmann::json opts = nlohmann::json::array({"cfg=1.0", "shift=12/3"});
    if (shot.spark) opts.push_back("spark=on");
    if (shot.generate_audio) opts.push_back("audio=generate");
    append_serve_lora_option(opts, shot);

    out.payload = {
        {"prompt", shot.prompt},
        {"size", std::to_string(w) + "x" + std::to_string(h)},
        {"frames", frames},
        {"steps", std::clamp(shot.steps > 0 ? shot.steps : 4, 2, 30)},
        {"seed", shot.seed},
        {"options", std::move(opts)}
    };
    return out;
}

namespace {

std::string fnv1a64_hex(const std::string& s) {
    uint64_t h = 14695981039346656037ull;
    for (unsigned char c : s) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ull;
    }
    std::ostringstream oss;
    oss << std::hex << std::setw(16) << std::setfill('0') << h;
    return oss.str();
}

void append_serve_budget_and_graph_args(std::vector<std::string>& args, const LocalTelaConfig& local, bool is_video) {
    const std::string budget = lower_ascii(local.vram_budget.empty() ? std::string("auto") : local.vram_budget);
    if (budget != "auto") {
        args.insert(args.end(), {"--vram-budget", local.vram_budget});
        if (!local.spill_dir.empty()) args.insert(args.end(), {"--spill-dir", local.spill_dir});
    } else {
        args.insert(args.end(), {"--cuda-graph", "auto"});
        if (is_video) args.insert(args.end(), {"--preload-codecs", "on"});
    }
}

std::string bare_lora_name(const std::string& p) {
    const std::string fn = directcut::path_to_utf8(fs::path(directcut::utf8_to_path(p)).filename());
    return fn.empty() ? p : fn;
}

} // namespace

ServeModelRecipe build_serve_recipe_image(
    const StudioShot& shot,
    const TelaConfig& cfg,
    const LocalTelaConfig& local) {
    ServeModelRecipe r;
    if (shot.mode != ShotMode::Image) {
        r.reject_reason = "not_image_mode";
        return r;
    }
    const std::string task = lower_ascii(shot.image_task.empty() ? std::string("t2i") : shot.image_task);
    if (task != "t2i") { r.reject_reason = "non_t2i_task:" + task; return r; }
    if (!shot.refs.empty() || !shot.source_image_path.empty()) { r.reject_reason = "refs_or_source_present"; return r; }
    if (shot.facefix || shot.diff_diffusion) { r.reject_reason = "facefix_or_diff_diffusion"; return r; }
    if (shot.cfg_scale > 0.0 && std::abs(shot.cfg_scale - 1.0) > 1e-6) { r.reject_reason = "non_default_cfg"; return r; }
    if (!shot.sampler.empty() && lower_ascii(shot.sampler) != "euler") { r.reject_reason = "non_default_sampler"; return r; }

    const std::string model = lower_ascii(shot.image_model.empty() ? std::string("ideogram_4_6") : shot.image_model);
    std::vector<std::string> sargs;
    std::string label;

    if (model == "h3_image") {
        const auto bundle = resolve_image_model_bundle("h3_image", cfg);
        const std::string ckpt = !bundle.checkpoint_path.empty() ? bundle.checkpoint_path : cfg.h3_image_checkpoint;
        const std::string vae = !bundle.vae_path.empty() ? bundle.vae_path : cfg.h3_image_vae;
        if (ckpt.empty()) { r.reject_reason = "checkpoint_missing"; return r; }
        sargs = {"--checkpoint", ckpt};
        if (!vae.empty()) sargs.insert(sargs.end(), {"--image-vae", vae});
        sargs.insert(sargs.end(), {
            "--quant", "dit=" + (bundle.dit_quant.empty() ? "int8" : bundle.dit_quant),
            "--quant", "text=" + (bundle.text_quant.empty() ? "nvfp4" : bundle.text_quant)
        });
        if (!bundle.text_encoder_path.empty()) sargs.insert(sargs.end(), {"--text-encoder", bundle.text_encoder_path});
        label = "h3_image";
    } else if (model == "ideogram_4_6" || model == "ideogram") {
        const auto bundle = resolve_image_model_bundle("ideogram_4_6", cfg);
        const std::string ckpt = !bundle.checkpoint_path.empty() ? bundle.checkpoint_path : cfg.ideogram_checkpoint;
        const std::string te = !bundle.text_encoder_path.empty() ? bundle.text_encoder_path : cfg.ideogram_text_encoder;
        const std::string vae = !bundle.vae_path.empty() ? bundle.vae_path : cfg.ideogram_vae;
        if (ckpt.empty()) { r.reject_reason = "checkpoint_missing"; return r; }
        sargs = {"--checkpoint", ckpt};
        if (!te.empty()) sargs.insert(sargs.end(), {"--text-encoder", te});
        if (!vae.empty()) sargs.insert(sargs.end(), {"--vae", vae});
        sargs.insert(sargs.end(), {
            "--quant", "dit=" + (bundle.dit_quant.empty() ? "int8" : bundle.dit_quant),
            "--quant", "text=" + (bundle.text_quant.empty() ? "int8" : bundle.text_quant)
        });
        const bool suppress_skin = std::find(shot.dials.begin(), shot.dials.end(), "no_skin_lora") != shot.dials.end();
        if (shot.lora_path.empty() && !suppress_skin) {
            const std::string skin_lora = resolve_ideogram_skin_lora_path(cfg);
            if (!skin_lora.empty()) {
                const double lw = std::clamp(shot.lora_strength > 0.0 ? shot.lora_strength : 0.75, 0.05, 2.0);
                sargs.insert(sargs.end(), {"--lora", join_lora_strength(skin_lora, lw, "fold")});
            }
        }
        label = "ideogram";
    } else if (model == "h3_fl2va_still" || model == "fasth3_omniref_still" || model == "h3_ref2va_still") {
        std::string ckpt;
        if (model == "h3_fl2va_still") {
            ckpt = resolve_tela_model_file(cfg, cfg.h3_fl2va_checkpoint, {"diffusion_models", "checkpoints"}, {"minimax_h3_fl2va_pruned_int8_convrot.safetensors"});
            if (ckpt.empty()) ckpt = cfg.h3_fl2va_checkpoint;
        } else if (model == "fasth3_omniref_still") {
            ckpt = cfg.h3_omniref_checkpoint;
        } else {
            ckpt = cfg.h3_ref2va_checkpoint;
        }
        if (ckpt.empty()) { r.reject_reason = "checkpoint_missing"; return r; }
        sargs = {"--checkpoint", ckpt, "--quant", "dit=int8", "--quant", "text=nvfp4", "--audio", "none"};
        label = model;
        if (model == "h3_fl2va_still" && shot.lora_path.empty() && !cfg.h3_turbo8_lora.empty()) {
            const std::string t8 = resolve_tela_model_file(
                cfg, cfg.h3_turbo8_lora, {"loras", "loras/H3", "loras/MiniMax"},
                {"minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"});
            r.request_lora = bare_lora_name(!t8.empty() ? t8 : cfg.h3_turbo8_lora) + ":1.0";
        }
    } else {
        r.reject_reason = "unsupported_image_model:" + model;
        return r;
    }

    append_serve_budget_and_graph_args(sargs, local, false);
    r.ok = true;
    r.model_label = label;
    r.serve_args = std::move(sargs);
    std::string joined;
    for (const auto& s : r.serve_args) joined += s + "\n";
    r.residency_key = fnv1a64_hex(label + "\n" + joined);
    return r;
}

ServeModelRecipe build_serve_recipe_video(
    const StudioShot& shot,
    QualityTier tier,
    const TelaConfig& cfg,
    const LocalTelaConfig& local,
    const std::vector<StudioAsset>& assets) {
    ServeModelRecipe r;
    if (tier != QualityTier::Draft && tier != QualityTier::BalancedLatentUp) { r.reject_reason = "tier_not_serve_eligible"; return r; }
    if (shot.mode != ShotMode::T2VA && shot.mode != ShotMode::I2VA && shot.mode != ShotMode::FL2VA) { r.reject_reason = "mode_not_serve_eligible"; return r; }
    if (shot.mode == ShotMode::I2VA || shot.mode == ShotMode::FL2VA) {
        if (!shot.first_frame_asset_id.has_value() || shot.first_frame_asset_id->empty() || !find_asset_by_id(assets, *shot.first_frame_asset_id)) {
            r.reject_reason = "first_frame_missing";
            return r;
        }
    }
    if (shot.mode == ShotMode::FL2VA) {
        if (!shot.last_frame_asset_id.has_value() || shot.last_frame_asset_id->empty()) { r.reject_reason = "last_frame_missing"; return r; }
        const auto* lf = find_asset_by_id(assets, *shot.last_frame_asset_id);
        if (!lf || lf->file_path.empty()) { r.reject_reason = "last_frame_asset_missing"; return r; }
    }
    if (!shot.video_engine.empty() && shot.video_engine != "auto" && shot.video_engine != "h3_fl2va") { r.reject_reason = "video_engine_mismatch"; return r; }
    const std::string two_stage = lower_ascii(shot.two_stage_upscaler);
    if (!two_stage.empty() && two_stage != "none" && two_stage != "h3_latent_upscaler" && two_stage != "inplace_refine") {
        r.reject_reason = "two_stage_mismatch";
        return r;
    }
    if (!shot.spectral_mode.empty() && shot.spectral_mode != "off") { r.reject_reason = "spectral_enabled"; return r; }
    if (local.allow_low_vram_spectral && tier == QualityTier::Draft && shot.spectral_mode != "off") { r.reject_reason = "auto_spectral_low_vram"; return r; }
    const std::string sc = lower_ascii(shot.step_cache);
    if (!sc.empty() && sc != "off" && sc != "liteca" && sc != "tea") { r.reject_reason = "unsupported_step_cache"; return r; }
    const std::string wb = lower_ascii(shot.window_blend);
    if ((!wb.empty() && wb != "off") || shot.frames > 362) { r.reject_reason = "windowed_long_video"; return r; }
    if (shot.facefix || shot.ref_tokens_mode == "codec") { r.reject_reason = "facefix_or_codec_refs"; return r; }
    if (!shot.refs.empty() || !shot.dials.empty()) { r.reject_reason = "refs_or_dials_present"; return r; }

    std::vector<std::string> sargs = {"--checkpoint", cfg.h3_fl2va_checkpoint};
    if (!cfg.h3_turbo4_lora.empty()) {
        const std::string t4 = resolve_tela_model_file(
            cfg, cfg.h3_turbo4_lora, {"loras", "loras/H3", "loras/MiniMax"},
            {"minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors"});
        sargs.insert(sargs.end(), {"--lora", (!t4.empty() ? t4 : cfg.h3_turbo4_lora) + ":1.0"});
    }
    sargs.insert(sargs.end(), {"--quant", "dit=int8", "--quant", "text=nvfp4", "--quant", "vae-video-enc=fp16"});
    if (!local.video_vae_quant.empty()) {
        sargs.insert(sargs.end(), {"--quant", "vae-video-dec=" + local.video_vae_quant});
    }
    append_serve_budget_and_graph_args(sargs, local, true);

    r.ok = true;
    r.model_label = "h3_fl2va";
    r.serve_args = std::move(sargs);
    std::string joined;
    for (const auto& s : r.serve_args) joined += s + "\n";
    r.residency_key = fnv1a64_hex(r.model_label + "\n" + joined);
    return r;
}

std::vector<std::string> build_tela_decode_args(
    const std::vector<std::string>& segments,
    const std::vector<std::string>& overlaps,
    const std::string& output_path,
    const TelaConfig& cfg,
    const std::string& vram_budget_override) {
    std::vector<std::string> args = {"__RAW_SUBCOMMAND__", "decode"};
    if (segments.empty()) return args;
    args.push_back(segments[0]);
    for (size_t i = 1; i < segments.size(); ++i) {
        if (overlaps.size() == segments.size() - 1) {
            args.push_back(segments[i] + ":overlap=" + overlaps[i - 1]);
        } else {
            args.push_back(segments[i]);
        }
    }
    if (overlaps.size() == 1 && segments.size() > 1) {
        args.insert(args.end(), {"--overlap", overlaps[0]});
    }
    const LocalTelaConfig local = load_local_tela_config();
    if (!local.video_vae_quant.empty()) {
        args.insert(args.end(), {"--quant", "vae-video-dec=" + local.video_vae_quant});
    }
    std::string budget = vram_budget_override.empty() ? cfg.vram_budget : vram_budget_override;
    if (budget.empty()) budget = local.vram_budget;
    if (!budget.empty() && budget != "auto") {
        args.insert(args.end(), {"--vram-budget", budget});
        const std::string spill = !cfg.spill_dir.empty() ? cfg.spill_dir : local.spill_dir;
        if (!spill.empty()) args.insert(args.end(), {"--spill-dir", spill});
    }
    args.insert(args.end(), {"-o", output_path});
    return args;
}

} // namespace directstudio
