// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/comedy_sfx_synth.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <numbers>

namespace fs = std::filesystem;

namespace directcut {

namespace {

constexpr int kSampleRate = 48000;
constexpr double kTwoPi = 2.0 * std::numbers::pi_v<double>;

inline double fast_hash_noise(uint32_t& state) {
    state = state * 1664525u + 1013904223u;
    return (static_cast<double>(state & 0x00FFFFFFu) / static_cast<double>(0x00800000u)) - 1.0;
}

inline double env_ad(double t, double attack, double dur, double decay_exp = 1.6) {
    if (t < 0.0 || t >= dur) return 0.0;
    if (attack > 1e-5 && t < attack) return t / attack;
    const double u = (t - attack) / std::max(1e-5, dur - attack);
    return std::pow(std::max(0.0, 1.0 - u), decay_exp);
}

bool write_pcm16_stereo_wav(const fs::path& path, const std::vector<float>& stereo, std::string& err) {
    std::error_code ec;
    if (path.has_parent_path()) fs::create_directories(path.parent_path(), ec);
    const fs::path tmp = path.parent_path() / (path.filename().string() + ".tmp");
    std::ofstream ofs(tmp, std::ios::binary);
    if (!ofs.is_open()) {
        err = "Failed to open WAV output: " + path_to_generic_utf8(path);
        return false;
    }
    const uint32_t data_bytes = static_cast<uint32_t>(stereo.size() * sizeof(int16_t));
    const uint32_t riff_size = 36u + data_bytes;
    const uint16_t audio_fmt = 1u;
    const uint16_t channels = 2u;
    const uint32_t sr = static_cast<uint32_t>(kSampleRate);
    const uint32_t byte_rate = sr * channels * 2u;
    const uint16_t block_align = channels * 2u;
    const uint16_t bits_per_sample = 16u;
    const uint32_t fmt_size = 16u;

    ofs.write("RIFF", 4);
    ofs.write(reinterpret_cast<const char*>(&riff_size), 4);
    ofs.write("WAVEfmt ", 8);
    ofs.write(reinterpret_cast<const char*>(&fmt_size), 4);
    ofs.write(reinterpret_cast<const char*>(&audio_fmt), 2);
    ofs.write(reinterpret_cast<const char*>(&channels), 2);
    ofs.write(reinterpret_cast<const char*>(&sr), 4);
    ofs.write(reinterpret_cast<const char*>(&byte_rate), 4);
    ofs.write(reinterpret_cast<const char*>(&block_align), 2);
    ofs.write(reinterpret_cast<const char*>(&bits_per_sample), 2);
    ofs.write("data", 4);
    ofs.write(reinterpret_cast<const char*>(&data_bytes), 4);

    std::vector<int16_t> pcm(stereo.size());
    for (size_t i = 0; i < stereo.size(); ++i) {
        const double v = std::clamp(static_cast<double>(stereo[i]), -0.98, 0.98);
        pcm[i] = static_cast<int16_t>(std::lround(v * 32767.0));
    }
    ofs.write(reinterpret_cast<const char*>(pcm.data()), static_cast<std::streamsize>(data_bytes));
    ofs.close();
    if (!ofs) {
        err = "Failed to flush comedy SFX WAV: " + path_to_generic_utf8(path);
        return false;
    }
    fs::rename(tmp, path, ec);
    if (ec) {
        fs::remove(path, ec);
        ec.clear();
        fs::rename(tmp, path, ec);
        if (ec) {
            err = "Failed to finalize comedy SFX WAV: " + ec.message();
            return false;
        }
    }
    return true;
}

} // namespace

const std::vector<ComedySfxSpec>& list_comedy_sfx_specs() {
    static const std::vector<ComedySfxSpec> kSpecs = {
        {"boing", "Cartoon Spring Boing", "弹簧蹦跳", "comedy_sfx", 0.55, {"cartoon", "spring", "jump", "comedy"}},
        {"slide_down", "Slide Whistle Down", "滑音下坠", "comedy_sfx", 0.65, {"cartoon", "whistle", "fall", "fail"}},
        {"slide_up", "Slide Whistle Up", "滑音上扬", "comedy_sfx", 0.55, {"cartoon", "whistle", "rise", "surprise"}},
        {"pop_chime", "Bubble Pop Chime", "气泡叮咚", "comedy_sfx", 0.42, {"cartoon", "pop", "chime", "idea"}},
        {"crow_caw", "Awkward Crow Caw", "冷场乌鸦叫", "comedy_sfx", 1.15, {"cartoon", "awkward", "crow", "comedy"}},
        {"gong", "Dramatic Comedy Gong", "戏剧大锣", "comedy_sfx", 1.60, {"chinese", "gong", "drama", "punchline"}},
        {"squeak_glass", "Glass Wipe Squeak", "擦玻璃吱吱", "comedy_sfx", 0.52, {"cartoon", "squeak", "wipe", "clean"}},
        {"cartoon_bonk", "Cartoon Wood Bonk", "卡通敲头咚", "comedy_sfx", 0.36, {"cartoon", "bonk", "hit", "knock"}},
        {"rimshot", "Comedy Rimshot Ba-Dum-Tss", "抖包袱鼓点", "comedy_sfx", 0.95, {"comedy", "joke", "drum", "punchline"}},
        {"record_scratch", "Record Scratch Freeze", "黑胶急刹", "comedy_sfx", 0.58, {"comedy", "freeze", "twist", "scratch"}},
        {"whoosh_zip", "Fast Zip Whoosh", "极速嗖闪", "comedy_sfx", 0.34, {"transition", "zip", "fast", "cartoon"}},
        {"sparkle_ding", "Magic Sparkle Ding", "闪亮高光叮", "comedy_sfx", 0.68, {"magic", "sparkle", "reveal", "chime"}},
        {"suspense_boom", "Mini Suspense Boom", "悬念低音震", "comedy_sfx", 0.85, {"drama", "boom", "twist", "impact"}},
        {"ding_correct", "Correct Answer Ding", "答对清脆叮", "comedy_sfx", 0.62, {"quiz", "correct", "bell", "edu"}}
    };
    return kSpecs;
}

const ComedySfxSpec* find_comedy_sfx_spec(const std::string& id) {
    for (const auto& s : list_comedy_sfx_specs()) {
        if (s.id == id) return &s;
    }
    return nullptr;
}

bool synthesize_comedy_sfx_pcm48k(const std::string& id, std::vector<float>& out_stereo_pcm) {
    const auto* spec = find_comedy_sfx_spec(id);
    if (!spec) return false;
    const size_t frames = static_cast<size_t>(std::max<long>(1L, std::lround(spec->duration_sec * kSampleRate)));
    out_stereo_pcm.assign(frames * 2u, 0.0f);

    uint32_t rng = 0x51A7F319u;
    for (char ch : id) rng = rng * 31u + static_cast<uint8_t>(ch);

    double ph1 = 0.0, ph2 = 0.0, ph3 = 0.0;
    double lp = 0.0, bp = 0.0;
    const double dt = 1.0 / static_cast<double>(kSampleRate);
    const double dur = spec->duration_sec;

    for (size_t i = 0; i < frames; ++i) {
        const double t = static_cast<double>(i) * dt;
        double l = 0.0, r = 0.0;

        if (id == "boing") {
            const double f = 140.0 + 360.0 * (1.0 - std::exp(-t * 9.0)) + 95.0 * std::sin(kTwoPi * 16.0 * t) * std::exp(-t * 3.0);
            ph1 += kTwoPi * f * dt;
            ph2 += kTwoPi * (f * 2.02) * dt;
            const double e = env_ad(t, 0.006, dur, 1.5);
            l = e * (0.68 * std::sin(ph1) + 0.22 * std::sin(ph2));
            r = l * 0.98;
        } else if (id == "slide_down") {
            const double u = t / dur;
            const double f = 1350.0 * std::pow(0.16, u) + 18.0 * std::sin(kTwoPi * 9.0 * t);
            ph1 += kTwoPi * f * dt;
            const double e = env_ad(t, 0.015, dur, 1.1);
            l = e * (0.65 * std::sin(ph1) + 0.14 * std::sin(ph1 * 2.0));
            r = l;
        } else if (id == "slide_up") {
            const double u = t / dur;
            const double f = 260.0 * std::pow(5.6, u) + 14.0 * std::sin(kTwoPi * 10.0 * t);
            ph1 += kTwoPi * f * dt;
            const double e = env_ad(t, 0.015, dur, 0.85) * (t > dur - 0.04 ? (dur - t) / 0.04 : 1.0);
            l = e * (0.62 * std::sin(ph1) + 0.12 * std::sin(ph1 * 2.0));
            r = l;
        } else if (id == "pop_chime") {
            double pop = 0.0;
            if (t < 0.09) {
                const double f = 240.0 + 780.0 * (t / 0.09);
                ph1 += kTwoPi * f * dt;
                pop = env_ad(t, 0.003, 0.09, 2.2) * 0.72 * std::sin(ph1);
            }
            double chime = 0.0;
            if (t >= 0.05) {
                const double ct = t - 0.05;
                ph2 += kTwoPi * 1318.5 * dt;
                ph3 += kTwoPi * 1975.5 * dt;
                chime = env_ad(ct, 0.004, dur - 0.05, 2.4) * (0.48 * std::sin(ph2) + 0.25 * std::sin(ph3));
            }
            l = pop + chime * 0.95;
            r = pop + chime * 1.02;
        } else if (id == "crow_caw") {
            // Three dry comic caws
            double sig = 0.0;
            const double starts[3] = {0.02, 0.40, 0.76};
            const double lens[3] = {0.26, 0.24, 0.28};
            for (int k = 0; k < 3; ++k) {
                const double lt = t - starts[k];
                if (lt >= 0.0 && lt < lens[k]) {
                    const double u = lt / lens[k];
                    const double f = (590.0 - 150.0 * u) + 38.0 * std::sin(kTwoPi * 42.0 * lt);
                    const double p = kTwoPi * f * lt;
                    const double raw = std::tanh(2.4 * (std::sin(p) + 0.65 * std::sin(2.0 * p) + 0.45 * std::sin(3.0 * p)));
                    const double n = fast_hash_noise(rng) * 0.16;
                    sig += env_ad(lt, 0.018, lens[k], 1.2) * (0.46 * raw + n);
                }
            }
            l = sig;
            r = sig * 0.96;
        } else if (id == "gong") {
            const double freqs[5] = {128.0, 193.0, 279.0, 381.0, 542.0};
            double s = 0.0;
            for (int k = 0; k < 5; ++k) {
                const double wob = 1.0 + 0.008 * std::sin(kTwoPi * (2.5 + k * 0.7) * t);
                s += (0.34 / (1.0 + k * 0.35)) * std::sin(kTwoPi * freqs[k] * wob * t) * std::exp(-t * (1.25 + k * 0.45));
            }
            const double hit = fast_hash_noise(rng) * std::exp(-t * 28.0) * 0.38;
            const double swell = 1.0 - std::exp(-t * 35.0);
            l = std::tanh((s * swell + hit) * 1.15) * 0.75;
            r = std::tanh((s * swell * 0.98 + hit * 0.95) * 1.15) * 0.75;
        } else if (id == "squeak_glass") {
            double sig = 0.0;
            const double s0[2] = {0.02, 0.25};
            for (int k = 0; k < 2; ++k) {
                const double lt = t - s0[k];
                if (lt >= 0.0 && lt < 0.19) {
                    const double u = lt / 0.19;
                    const double f = (k == 0 ? 1850.0 + 820.0 * std::sin(std::numbers::pi_v<double> * u)
                                             : 2350.0 - 650.0 * u);
                    ph1 += kTwoPi * f * dt;
                    sig += env_ad(lt, 0.012, 0.19, 1.1) * (0.52 * std::sin(ph1) + 0.18 * std::sin(ph1 * 2.0));
                }
            }
            l = sig;
            r = sig;
        } else if (id == "cartoon_bonk") {
            const double f = 185.0 + 420.0 * std::exp(-t * 42.0);
            ph1 += kTwoPi * f * dt;
            ph2 += kTwoPi * (f * 2.75) * dt;
            const double e = env_ad(t, 0.002, dur, 3.2);
            l = e * (0.76 * std::sin(ph1) + 0.24 * std::sin(ph2) + 0.18 * fast_hash_noise(rng) * std::exp(-t * 60.0));
            r = l;
        } else if (id == "rimshot") {
            double sig = 0.0;
            // Hit 1 (0.00s tom), Hit 2 (0.16s snare), Hit 3 (0.38s crash)
            if (t < 0.16) {
                const double f = 155.0 * std::exp(-t * 8.0) + 75.0;
                ph1 += kTwoPi * f * dt;
                sig += env_ad(t, 0.002, 0.15, 2.5) * 0.72 * std::sin(ph1);
            }
            if (t >= 0.16 && t < 0.36) {
                const double lt = t - 0.16;
                ph2 += kTwoPi * 210.0 * dt;
                sig += env_ad(lt, 0.002, 0.18, 2.8) * (0.45 * std::sin(ph2) + 0.42 * fast_hash_noise(rng));
            }
            if (t >= 0.36) {
                const double lt = t - 0.36;
                const double n = fast_hash_noise(rng);
                lp = lp * 0.35 + n * 0.65;
                const double hp = n - lp * 0.7;
                sig += env_ad(lt, 0.004, dur - 0.36, 2.2) * (0.58 * hp + 0.16 * std::sin(kTwoPi * 3120.0 * lt));
            }
            l = std::clamp(sig, -0.95, 0.95);
            r = l * 0.98;
        } else if (id == "record_scratch") {
            const double u = t / dur;
            const double rate = 1.0 - 2.3 * u + 0.9 * std::sin(kTwoPi * 5.5 * u);
            const double f = std::abs(rate) * 680.0 + 190.0;
            ph1 += kTwoPi * f * dt;
            const double raw = std::tanh(2.5 * std::sin(ph1) + 0.55 * fast_hash_noise(rng));
            const double e = env_ad(t, 0.008, dur, 1.3);
            l = e * 0.68 * raw;
            r = e * 0.66 * raw;
        } else if (id == "whoosh_zip") {
            const double u = t / dur;
            const double n = fast_hash_noise(rng);
            const double cutoff = 0.05 + 0.38 * std::sin(std::numbers::pi_v<double> * u);
            lp += cutoff * (n - lp);
            bp += cutoff * (lp - bp);
            ph1 += kTwoPi * (280.0 + 1200.0 * std::sin(std::numbers::pi_v<double> * u)) * dt;
            const double e = std::sin(std::numbers::pi_v<double> * u);
            l = e * (0.55 * (lp - bp * 0.4) + 0.25 * std::sin(ph1));
            r = e * (0.52 * (lp - bp * 0.4) + 0.25 * std::sin(ph1 + 0.4));
        } else if (id == "sparkle_ding") {
            const double notes[4] = {1046.5, 1318.5, 1568.0, 2093.0};
            double s = 0.0;
            for (int k = 0; k < 4; ++k) {
                const double lt = t - k * 0.065;
                if (lt >= 0.0) {
                    s += env_ad(lt, 0.003, dur - k * 0.065, 2.5) * 0.34 * std::sin(kTwoPi * notes[k] * lt);
                }
            }
            l = s;
            r = s * 0.98;
        } else if (id == "suspense_boom") {
            const double f = 98.0 * std::exp(-t * 3.8) + 42.0;
            ph1 += kTwoPi * f * dt;
            const double sub = std::sin(ph1) * env_ad(t, 0.004, dur, 1.8);
            const double punch = fast_hash_noise(rng) * std::exp(-t * 30.0) * 0.32;
            l = std::tanh((sub * 0.85 + punch) * 1.2) * 0.82;
            r = l;
        } else if (id == "ding_correct") {
            double s = 0.0;
            const double f1 = 880.0;
            const double f2 = 1318.5;
            if (t >= 0.0) {
                s += env_ad(t, 0.003, 0.24, 2.2) * 0.48 * (std::sin(kTwoPi * f1 * t) + 0.2 * std::sin(kTwoPi * f1 * 2.0 * t));
            }
            if (t >= 0.11) {
                const double lt = t - 0.11;
                s += env_ad(lt, 0.003, dur - 0.11, 2.1) * 0.56 * (std::sin(kTwoPi * f2 * lt) + 0.18 * std::sin(kTwoPi * f2 * 2.0 * lt));
            }
            l = s;
            r = s;
        }

        out_stereo_pcm[i * 2u] = static_cast<float>(std::clamp(l, -0.95, 0.95));
        out_stereo_pcm[i * 2u + 1u] = static_cast<float>(std::clamp(r, -0.95, 0.95));
    }
    return true;
}

bool ensure_comedy_sfx_wav_file(
    const std::string& id,
    const std::string& cache_dir,
    std::string& out_wav_path,
    std::string& error_out
) {
    const auto* spec = find_comedy_sfx_spec(id);
    if (!spec) {
        error_out = "Unknown comedy SFX id: " + id;
        return false;
    }
    const fs::path target = utf8_to_path(cache_dir) / ("comedy_" + spec->id + ".wav");
    std::error_code ec;
    if (fs::exists(target, ec) && fs::is_regular_file(target, ec) && fs::file_size(target, ec) > 1024u) {
        out_wav_path = path_to_generic_utf8(target);
        return true;
    }
    std::vector<float> pcm;
    if (!synthesize_comedy_sfx_pcm48k(id, pcm)) {
        error_out = "Failed to synthesize comedy SFX: " + id;
        return false;
    }
    if (!write_pcm16_stereo_wav(target, pcm, error_out)) return false;
    out_wav_path = path_to_generic_utf8(target);
    return true;
}

} // namespace directcut
