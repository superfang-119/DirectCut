// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directstudio/take_ranker.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <ctime>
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
#include "directstudio/prompt_compiler.hpp"
#include "directstudio/tela_runtime.hpp"

namespace fs = std::filesystem;

namespace directstudio {

namespace {

constexpr double kWeightMin = 0.5;
constexpr double kWeightMax = 6.0;
constexpr double kWeightStep = 0.08;
constexpr size_t kMaxReviewHistory = 12;

double round2(double v) {
    return std::round(v * 100.0) / 100.0;
}

double round3(double v) {
    return std::round(v * 1000.0) / 1000.0;
}

std::string lower_ascii_tr(std::string s) {
    for (char& c : s) {
        if (static_cast<unsigned char>(c) < 0x80) {
            c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        }
    }
    return s;
}

std::string trim_tr(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n')) ++b;
    size_t e = s.size();
    while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n')) --e;
    return s.substr(b, e - b);
}

std::string get_env_utf8(const char* name) {
    if (!name || !*name) return {};
#ifdef _WIN32
    const int wn = MultiByteToWideChar(CP_UTF8, 0, name, -1, nullptr, 0);
    if (wn <= 1) return {};
    std::wstring wname(static_cast<size_t>(wn), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, name, -1, wname.data(), wn);
    const DWORD needed = GetEnvironmentVariableW(wname.c_str(), nullptr, 0);
    if (needed == 0) return {};
    std::wstring wval(static_cast<size_t>(needed), L'\0');
    const DWORD got = GetEnvironmentVariableW(wname.c_str(), wval.data(), needed);
    if (got == 0) return {};
    wval.resize(got);
    const int n = WideCharToMultiByte(CP_UTF8, 0, wval.data(), static_cast<int>(wval.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return {};
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wval.data(), static_cast<int>(wval.size()), out.data(), n, nullptr, nullptr);
    return out;
#else
    const char* v = std::getenv(name);
    return (v && *v) ? std::string(v) : std::string{};
#endif
}

std::string now_iso_utc() {
    const std::time_t t = std::time(nullptr);
    std::tm utc_tm{};
#ifdef _WIN32
    gmtime_s(&utc_tm, &t);
#else
    gmtime_r(&t, &utc_tm);
#endif
    std::ostringstream oss;
    oss << std::put_time(&utc_tm, "%Y-%m-%dT%H:%M:%SZ");
    return oss.str();
}

bool write_file_atomic(const fs::path& dst, const std::string& content) {
    std::error_code ec;
    if (dst.has_parent_path()) {
        fs::create_directories(dst.parent_path(), ec);
        ec.clear();
    }
    const fs::path tmp = directcut::utf8_to_path(directcut::path_to_utf8(dst) + ".tmp");
    {
        std::ofstream ofs(tmp, std::ios::binary | std::ios::trunc);
        if (!ofs.is_open()) return false;
        ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
        ofs.flush();
        if (!ofs.good()) return false;
    }
    fs::rename(tmp, dst, ec);
    if (ec) {
        ec.clear();
        fs::remove(dst, ec);
        ec.clear();
        fs::rename(tmp, dst, ec);
    }
    if (ec) {
        fs::remove(tmp, ec);
        return false;
    }
    return true;
}

double read_num_field(const nlohmann::json& obj, const char* k1, const char* k2, double fallback) {
    if (!obj.is_object()) return fallback;
    if (k1 && obj.contains(k1) && obj.at(k1).is_number()) return obj.at(k1).get<double>();
    if (k2 && obj.contains(k2) && obj.at(k2).is_number()) return obj.at(k2).get<double>();
    return fallback;
}

bool has_num_field(const nlohmann::json& obj, const char* k1, const char* k2) {
    if (!obj.is_object()) return false;
    return (k1 && obj.contains(k1) && obj.at(k1).is_number()) ||
           (k2 && obj.contains(k2) && obj.at(k2).is_number());
}

std::string read_str_field(const nlohmann::json& obj, const char* k1, const char* k2, const std::string& fallback = {}) {
    if (!obj.is_object()) return fallback;
    if (k1 && obj.contains(k1) && obj.at(k1).is_string()) return obj.at(k1).get<std::string>();
    if (k2 && obj.contains(k2) && obj.at(k2).is_string()) return obj.at(k2).get<std::string>();
    return fallback;
}

double parse_db_marker(const std::string& text, const std::string& marker, double fallback) {
    const size_t pos = text.find(marker);
    if (pos == std::string::npos) return fallback;
    size_t i = pos + marker.size();
    while (i < text.size() && (text[i] == ' ' || text[i] == '\t' || text[i] == ':')) ++i;
    size_t end = i;
    while (end < text.size() && (text[end] == '-' || text[end] == '+' || text[end] == '.' ||
           (text[end] >= '0' && text[end] <= '9'))) {
        ++end;
    }
    if (end == i) return fallback;
    try {
        return std::stod(text.substr(i, end - i));
    } catch (...) {
        return fallback;
    }
}

struct FrameAnalysisMetrics {
    bool ok = false;
    double sample_fps = 4.0;
    std::vector<double> frame_diffs;
    double avg_sharpness_var = -1.0;
    double stability_score = -1.0;
};

FrameAnalysisMetrics analyze_video_frames_ffmpeg(const std::string& video_path) {
    FrameAnalysisMetrics out;
    if (video_path.empty()) return out;
    std::error_code ec;
    const fs::path vp = directcut::utf8_to_path(video_path);
    if (!fs::exists(vp, ec) || !fs::is_regular_file(vp, ec) || fs::file_size(vp, ec) < 256) {
        return out;
    }
    const std::string ffmpeg = resolve_ffmpeg_executable();
    if (ffmpeg.empty()) return out;

    constexpr int kW = 64;
    constexpr int kH = 36;
    constexpr size_t kFrameBytes = static_cast<size_t>(kW * kH);
    constexpr double kSampleFps = 4.0;
    out.sample_fps = kSampleFps;

    const fs::path tmp_raw = fs::temp_directory_path(ec) /
        directcut::utf8_to_path("dc_rank_" + directcut::generate_uuid().substr(0, 8) + ".gray");
    const std::string tmp_raw_utf8 = directcut::path_to_utf8(tmp_raw);

    const std::vector<std::string> fargs = {
        "-v", "error",
        "-y",
        "-i", video_path,
        "-vf", "fps=4,scale=64:36,format=gray",
        "-f", "rawvideo",
        "-pix_fmt", "gray",
        tmp_raw_utf8
    };
    const ProcessRunResult rr = run_external_process(ffmpeg, fargs, {}, {}, 45, nullptr);
    if (rr.exit_code != 0 || !fs::exists(tmp_raw, ec)) {
        fs::remove(tmp_raw, ec);
        return out;
    }
    const uintmax_t sz = fs::file_size(tmp_raw, ec);
    if (ec || sz < kFrameBytes) {
        fs::remove(tmp_raw, ec);
        return out;
    }
    const size_t nframes = static_cast<size_t>(sz / kFrameBytes);
    std::ifstream ifs(tmp_raw, std::ios::binary);
    if (!ifs.is_open()) {
        fs::remove(tmp_raw, ec);
        return out;
    }

    std::vector<uint8_t> prev(kFrameBytes, 0);
    std::vector<uint8_t> curr(kFrameBytes, 0);
    double sharp_sum = 0.0;
    double mean_luma_prev = -1.0;
    double luma_jump_sum = 0.0;
    size_t valid_frames = 0;

    for (size_t f = 0; f < nframes; ++f) {
        ifs.read(reinterpret_cast<char*>(curr.data()), static_cast<std::streamsize>(kFrameBytes));
        if (static_cast<size_t>(ifs.gcount()) != kFrameBytes) break;

        // Compute mean luma and Laplacian variance (sharpness proxy)
        double sum_luma = 0.0;
        for (uint8_t px : curr) sum_luma += static_cast<double>(px);
        const double mean_luma = sum_luma / static_cast<double>(kFrameBytes);

        double lap_sum = 0.0;
        double lap_sq_sum = 0.0;
        size_t lap_cnt = 0;
        for (int y = 1; y < kH - 1; ++y) {
            for (int x = 1; x < kW - 1; ++x) {
                const size_t idx = static_cast<size_t>(y * kW + x);
                const int lap = 4 * static_cast<int>(curr[idx])
                    - static_cast<int>(curr[idx - 1])
                    - static_cast<int>(curr[idx + 1])
                    - static_cast<int>(curr[idx - kW])
                    - static_cast<int>(curr[idx + kW]);
                const double ld = static_cast<double>(lap);
                lap_sum += ld;
                lap_sq_sum += ld * ld;
                ++lap_cnt;
            }
        }
        if (lap_cnt > 0) {
            const double lap_mean = lap_sum / static_cast<double>(lap_cnt);
            const double lap_var = std::max(0.0, lap_sq_sum / static_cast<double>(lap_cnt) - lap_mean * lap_mean);
            sharp_sum += lap_var;
        }

        if (valid_frames > 0) {
            double abs_sum = 0.0;
            for (size_t i = 0; i < kFrameBytes; ++i) {
                abs_sum += std::abs(static_cast<int>(curr[i]) - static_cast<int>(prev[i]));
            }
            out.frame_diffs.push_back(abs_sum / (static_cast<double>(kFrameBytes) * 255.0));
            luma_jump_sum += std::abs(mean_luma - mean_luma_prev) / 255.0;
        }
        mean_luma_prev = mean_luma;
        std::swap(prev, curr);
        ++valid_frames;
    }

    ifs.close();
    fs::remove(tmp_raw, ec);

    if (valid_frames >= 1) {
        out.ok = true;
        out.avg_sharpness_var = sharp_sum / static_cast<double>(valid_frames);
        if (valid_frames >= 2) {
            const double avg_luma_jump = luma_jump_sum / static_cast<double>(valid_frames - 1);
            out.stability_score = std::clamp(100.0 - avg_luma_jump * 280.0, 20.0, 100.0);
        } else {
            out.stability_score = 88.0;
        }
    }
    return out;
}

struct AudioVolumeMetrics {
    bool ok = false;
    double mean_db = -91.0;
    double max_db = -91.0;
};

AudioVolumeMetrics analyze_audio_volume_ffmpeg(const std::string& video_path) {
    AudioVolumeMetrics out;
    if (video_path.empty()) return out;
    std::error_code ec;
    const fs::path vp = directcut::utf8_to_path(video_path);
    if (!fs::exists(vp, ec) || !fs::is_regular_file(vp, ec) || fs::file_size(vp, ec) < 256) {
        return out;
    }
    const std::string ffmpeg = resolve_ffmpeg_executable();
    if (ffmpeg.empty()) return out;

    const std::vector<std::string> fargs = {
        "-hide_banner",
        "-i", video_path,
        "-vn",
        "-af", "volumedetect",
        "-f", "null",
#ifdef _WIN32
        "NUL"
#else
        "/dev/null"
#endif
    };
    const ProcessRunResult rr = run_external_process(ffmpeg, fargs, {}, {}, 30, nullptr);
    if (rr.output.find("mean_volume:") == std::string::npos &&
        rr.output.find("max_volume:") == std::string::npos) {
        return out;
    }
    out.ok = true;
    out.mean_db = parse_db_marker(rr.output, "mean_volume:", -91.0);
    out.max_db = parse_db_marker(rr.output, "max_volume:", -91.0);
    return out;
}

std::vector<double> detect_unexpected_cuts(const std::vector<double>& diffs, double sample_fps) {
    std::vector<double> cuts;
    if (diffs.size() < 2 || sample_fps <= 0.0) return cuts;
    const double fps = sample_fps;

    for (size_t i = 0; i < diffs.size(); ++i) {
        const double d = diffs[i];
        if (d < 0.22) continue;

        std::vector<double> neighbors;
        const size_t lo = (i >= 3) ? (i - 3) : 0;
        const size_t hi = std::min(diffs.size(), i + 4);
        for (size_t j = lo; j < hi; ++j) {
            if (j == i) continue;
            neighbors.push_back(diffs[j]);
        }
        double base = 0.04;
        if (!neighbors.empty()) {
            std::sort(neighbors.begin(), neighbors.end());
            base = std::max(0.02, neighbors[neighbors.size() / 2]);
        }
        // Neighborhood isolation ratio: hard cut stands sharply above surrounding motion.
        if (d / base >= 2.8 || d >= 0.45) {
            const double t_sec = round3(static_cast<double>(i + 1) / fps);
            if (cuts.empty() || (t_sec - cuts.back()) >= 0.35) {
                cuts.push_back(t_sec);
            }
        }
    }
    return cuts;
}

std::vector<FrozenStretch> detect_frozen_stretches(const std::vector<double>& diffs, double sample_fps) {
    std::vector<FrozenStretch> stretches;
    if (diffs.empty() || sample_fps <= 0.0) return stretches;
    constexpr double kFreezeDiffThreshold = 0.008;
    constexpr size_t kMinFreezeRun = 3;

    size_t i = 0;
    while (i < diffs.size()) {
        if (diffs[i] < kFreezeDiffThreshold) {
            size_t j = i;
            while (j < diffs.size() && diffs[j] < kFreezeDiffThreshold) ++j;
            if ((j - i) >= kMinFreezeRun) {
                stretches.push_back({
                    round3(static_cast<double>(i) / sample_fps),
                    round3(static_cast<double>(j) / sample_fps)
                });
            }
            i = j;
        } else {
            ++i;
        }
    }
    return stretches;
}

CleanStretch compute_clean_stretch(
    double duration_sec,
    const std::vector<double>& cuts_sec,
    const std::vector<FrozenStretch>& frozen) {
    CleanStretch cs;
    const double dur = std::max(0.0, duration_sec);
    if (dur <= 0.0) {
        cs.reason = "empty_duration";
        return cs;
    }

    struct Interval {
        double start = 0.0;
        double end = 0.0;
        std::string reason;
    };
    std::vector<Interval> bad;
    constexpr double kCutPad = 0.15;
    for (double t : cuts_sec) {
        bad.push_back({std::clamp(t - kCutPad, 0.0, dur), std::clamp(t + kCutPad, 0.0, dur), "trimmed_unexpected_cut"});
    }
    for (const auto& f : frozen) {
        if (f.end_sec > f.start_sec) {
            bad.push_back({std::clamp(f.start_sec, 0.0, dur), std::clamp(f.end_sec, 0.0, dur), "trimmed_frozen_stretch"});
        }
    }

    if (bad.empty()) {
        cs.in_sec = 0.0;
        cs.out_sec = round3(dur);
        cs.duration_sec = round3(dur);
        cs.trimmed_artifact = false;
        cs.reason = "clean_full_take";
        return cs;
    }

    std::sort(bad.begin(), bad.end(), [](const Interval& a, const Interval& b) {
        return a.start < b.start;
    });

    std::vector<Interval> merged;
    for (const auto& iv : bad) {
        if (merged.empty() || iv.start > merged.back().end) {
            merged.push_back(iv);
        } else {
            merged.back().end = std::max(merged.back().end, iv.end);
            if (merged.back().reason != iv.reason) {
                merged.back().reason = "trimmed_artifacts";
            }
        }
    }

    double best_in = 0.0;
    double best_out = 0.0;
    double cursor = 0.0;
    for (const auto& iv : merged) {
        if (iv.start - cursor > best_out - best_in) {
            best_in = cursor;
            best_out = iv.start;
        }
        cursor = std::max(cursor, iv.end);
    }
    if (dur - cursor > best_out - best_in) {
        best_in = cursor;
        best_out = dur;
    }

    cs.in_sec = round3(best_in);
    cs.out_sec = round3(best_out);
    cs.duration_sec = round3(std::max(0.0, best_out - best_in));
    cs.trimmed_artifact = (dur - cs.duration_sec) > 0.1;
    cs.reason = merged.front().reason;
    return cs;
}

double adjust_weight(double w, double picked_score, double mean_other_score) {
    const double delta = picked_score - mean_other_score;
    const double norm = std::clamp(delta / 25.0, -1.0, 1.0);
    return round3(std::clamp(w + kWeightStep * norm, kWeightMin, kWeightMax));
}

bool contains_any_kind(const std::vector<std::string>& kinds, const std::vector<const char*>& needles) {
    for (const auto& k : kinds) {
        const std::string lk = lower_ascii_tr(k);
        for (const char* n : needles) {
            if (lk == n || lk.find(n) != std::string::npos) return true;
        }
    }
    return false;
}

} // namespace

std::string default_rank_weights_path() {
    if (const std::string ov = trim_tr(get_env_utf8("DIRECTCUT_RANK_WEIGHTS_PATH")); !ov.empty()) {
        return ov;
    }
#ifdef _WIN32
    if (const std::string appdata = get_env_utf8("APPDATA"); !appdata.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(appdata) / "DirectCut" / "engines" / "rank-weights.json");
    }
#else
    if (const std::string xdg = get_env_utf8("XDG_CONFIG_HOME"); !xdg.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(xdg) / "DirectCut" / "engines" / "rank-weights.json");
    }
    if (const std::string home = get_env_utf8("HOME"); !home.empty()) {
        return directcut::path_to_utf8(directcut::utf8_to_path(home) / ".config" / "DirectCut" / "engines" / "rank-weights.json");
    }
#endif
    return "rank-weights.json";
}

nlohmann::json to_json(const RankWeights& w) {
    return {
        {"words", round3(w.words)},
        {"cuts", round3(w.cuts)},
        {"consistency", round3(w.consistency)},
        {"frames", round3(w.frames)},
        {"motion", round3(w.motion)},
        {"sharpness", round3(w.sharpness)}
    };
}

RankWeights rank_weights_from_json(const nlohmann::json& j) {
    RankWeights w;
    if (!j.is_object()) return w;
    if (j.contains("words") && j.at("words").is_number()) w.words = std::clamp(j.at("words").get<double>(), kWeightMin, kWeightMax);
    if (j.contains("cuts") && j.at("cuts").is_number()) w.cuts = std::clamp(j.at("cuts").get<double>(), kWeightMin, kWeightMax);
    if (j.contains("consistency") && j.at("consistency").is_number()) w.consistency = std::clamp(j.at("consistency").get<double>(), kWeightMin, kWeightMax);
    if (j.contains("frames") && j.at("frames").is_number()) w.frames = std::clamp(j.at("frames").get<double>(), kWeightMin, kWeightMax);
    if (j.contains("motion") && j.at("motion").is_number()) w.motion = std::clamp(j.at("motion").get<double>(), kWeightMin, kWeightMax);
    if (j.contains("sharpness") && j.at("sharpness").is_number()) w.sharpness = std::clamp(j.at("sharpness").get<double>(), kWeightMin, kWeightMax);
    return w;
}

RankWeights load_rank_weights(const std::string& weights_path) {
    const std::string path = weights_path.empty() ? default_rank_weights_path() : weights_path;
    std::error_code ec;
    const fs::path p = directcut::utf8_to_path(path);
    if (!fs::exists(p, ec) || !fs::is_regular_file(p, ec)) {
        return RankWeights{};
    }
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs.is_open()) return RankWeights{};
    try {
        nlohmann::json j = nlohmann::json::parse(ifs);
        return rank_weights_from_json(j);
    } catch (...) {
        return RankWeights{};
    }
}

bool save_rank_weights(const RankWeights& weights, const std::string& weights_path) {
    const std::string path = weights_path.empty() ? default_rank_weights_path() : weights_path;
    return write_file_atomic(directcut::utf8_to_path(path), to_json(weights).dump(2) + "\n");
}

double compute_weighted_take_score(const TakeScoreBreakdown& s, const RankWeights& w) {
    const double sum_w = w.words + w.cuts + w.consistency + w.frames + w.motion + w.sharpness;
    if (sum_w <= 0.0) return 0.0;
    const double weighted =
        std::clamp(s.words, 0.0, 100.0) * w.words +
        std::clamp(s.cuts, 0.0, 100.0) * w.cuts +
        std::clamp(s.consistency, 0.0, 100.0) * w.consistency +
        std::clamp(s.frames, 0.0, 100.0) * w.frames +
        std::clamp(s.motion, 0.0, 100.0) * w.motion +
        std::clamp(s.sharpness, 0.0, 100.0) * w.sharpness;
    return round2(weighted / sum_w);
}

TakeRankResult score_take(
    const StudioShot& shot,
    const ShotTake& take,
    const RankWeights& weights,
    const nlohmann::json& hints) {
    TakeRankResult res;
    res.take_id = take.id;
    res.output_path = take.output_path;

    auto merge_hint_num = [&](const char* k1, const char* k2, double fallback, bool* found) -> double {
        if (has_num_field(hints, k1, k2)) {
            if (found) *found = true;
            return read_num_field(hints, k1, k2, fallback);
        }
        if (has_num_field(take.extra_fields, k1, k2)) {
            if (found) *found = true;
            return read_num_field(take.extra_fields, k1, k2, fallback);
        }
        return fallback;
    };

    const double eff_fps = shot.fps > 0.0 ? shot.fps : 24.0;
    const int expected_frames = align_h3_frames(shot.frames);
    const double expected_dur = (shot.mode == ShotMode::Image)
        ? 0.0
        : (static_cast<double>(expected_frames) / eff_fps);

    bool has_hint_dur = false;
    double dur = merge_hint_num("durationSec", "duration_sec", take.duration_sec, &has_hint_dur);
    if (dur <= 0.0 && take.frames > 0 && shot.mode != ShotMode::Image) {
        dur = static_cast<double>(take.frames) / eff_fps;
    }

    // Attempt FFmpeg analysis when real file exists and frameDiffs aren't injected.
    const bool has_injected_diffs =
        (hints.is_object() && (hints.contains("frameDiffs") || hints.contains("frame_diffs"))) ||
        (take.extra_fields.is_object() && (take.extra_fields.contains("frameDiffs") || take.extra_fields.contains("frame_diffs")));

    FrameAnalysisMetrics fm;
    AudioVolumeMetrics am;
    if (!has_injected_diffs && shot.mode != ShotMode::Image) {
        fm = analyze_video_frames_ffmpeg(take.output_path);
        if (fm.ok) res.used_ffmpeg = true;
        if (!has_num_field(hints, "audioRmsDb", "audio_rms_db") &&
            !has_num_field(hints, "silentPeakDb", "silent_peak_db")) {
            am = analyze_audio_volume_ffmpeg(take.output_path);
        }
    }

    if (has_injected_diffs) {
        const nlohmann::json& src = (hints.is_object() && (hints.contains("frameDiffs") || hints.contains("frame_diffs")))
            ? hints
            : take.extra_fields;
        const auto& arr = src.contains("frameDiffs") ? src.at("frameDiffs") : src.at("frame_diffs");
        if (arr.is_array()) {
            for (const auto& v : arr) {
                if (v.is_number()) fm.frame_diffs.push_back(std::max(0.0, v.get<double>()));
            }
            fm.sample_fps = std::max(0.5, read_num_field(src, "sampleFps", "sample_fps", 4.0));
            fm.ok = !fm.frame_diffs.empty();
        }
    }

    if (!fm.ok && !has_hint_dur && dur <= 0.0) {
        res.fallback_stats = true;
        dur = (expected_dur > 0.0) ? expected_dur : 2.0;
        res.note = "fallback_stats_no_decodable_video";
    } else if (!fm.ok) {
        res.fallback_stats = true;
        if (dur <= 0.0) dur = (expected_dur > 0.0) ? expected_dur : 2.0;
        res.note = "fallback_stats_metadata_or_hints";
    }

    if (dur <= 0.0 && fm.ok) {
        dur = static_cast<double>(fm.frame_diffs.size() + 1) / fm.sample_fps;
    }

    // 1. Cuts & Frozen stretches
    res.unexpected_cuts_sec = detect_unexpected_cuts(fm.frame_diffs, fm.sample_fps);
    res.frozen_stretches = detect_frozen_stretches(fm.frame_diffs, fm.sample_fps);

    // 2. Words / Audio discipline (squared penalty for spoken dialogue mismatch or silence)
    const bool has_dialogue = shot_has_spoken_dialogue(shot);
    bool has_match = false;
    const double transcript_match = merge_hint_num("transcriptMatch", "transcript_match", -1.0, &has_match);
    bool has_rms = false;
    const double injected_rms_db = merge_hint_num("audioRmsDb", "audio_rms_db", am.ok ? am.mean_db : -999.0, &has_rms);
    bool has_peak = false;
    const double silent_peak_db = merge_hint_num("silentPeakDb", "silent_peak_db", am.ok ? am.max_db : -999.0, &has_peak);

    if (has_dialogue) {
        double eff_match = 0.85;
        if (has_match) {
            eff_match = std::clamp(transcript_match, 0.0, 1.0);
        } else if (has_rms || am.ok) {
            const double rms_db = has_rms ? injected_rms_db : am.mean_db;
            if (rms_db < -50.0) eff_match = 0.0;
            else if (rms_db < -38.0) eff_match = 0.55;
            else eff_match = 0.90;
        } else if (!take.has_audio && shot.mode != ShotMode::Image) {
            eff_match = 0.0;
        }
        res.scores.words = round2(std::clamp(eff_match * eff_match * 100.0, 0.0, 100.0));
        if (eff_match < 0.7) {
            res.defects.push_back(eff_match <= 0.05 ? "missing_dialogue_audio" : "words");
        }
    } else {
        const double peak_db = has_peak ? silent_peak_db : (am.ok ? am.max_db : -999.0);
        if (peak_db > -18.0) {
            res.scores.words = round2(std::clamp(100.0 - (peak_db + 18.0) * 4.0, 15.0, 100.0));
            res.defects.push_back("unexpected_vocal_peak");
        } else {
            res.scores.words = 100.0;
        }
    }

    // 3. Unexpected cuts (-45 per unexpected hard cut)
    res.scores.cuts = round2(std::clamp(100.0 - static_cast<double>(res.unexpected_cuts_sec.size()) * 45.0, 0.0, 100.0));
    if (!res.unexpected_cuts_sec.empty()) {
        res.defects.push_back("unexpected_cut");
    }

    // 4. Frames / Duration alignment
    if (shot.mode == ShotMode::Image) {
        res.scores.frames = (take.width > 0 && take.height > 0) ? 100.0 : 85.0;
    } else if (expected_dur > 0.1 && dur > 0.0) {
        const double ratio = dur / expected_dur;
        if (ratio >= 0.9 && ratio <= 1.15) {
            res.scores.frames = 100.0;
        } else {
            const double diff = std::abs(1.0 - ratio);
            res.scores.frames = round2(std::clamp(100.0 - diff * 120.0, 10.0, 100.0));
            if (ratio < 0.85) res.defects.push_back("frames_short");
        }
    } else {
        res.scores.frames = 85.0;
    }

    // 5. Motion (penalize frozen stretches by frozen ratio)
    double frozen_dur = 0.0;
    for (const auto& f : res.frozen_stretches) {
        frozen_dur += std::max(0.0, f.end_sec - f.start_sec);
    }
    const double frozen_ratio = (dur > 0.05) ? std::clamp(frozen_dur / dur, 0.0, 1.0) : 0.0;
    res.scores.motion = round2(std::clamp(100.0 - frozen_ratio * 100.0, 0.0, 100.0));
    if (frozen_ratio >= 0.25) {
        res.defects.push_back("frozen_motion");
    }

    // 6. Sharpness
    bool has_sharp = false;
    const double sharp_hint = merge_hint_num("sharpnessVar", "sharpness_var", fm.avg_sharpness_var, &has_sharp);
    if (has_sharp || fm.avg_sharpness_var >= 0.0) {
        const double sv = has_sharp ? sharp_hint : fm.avg_sharpness_var;
        // Map Laplacian variance on 64x36 frame: ~0..40 blurry, ~80..250+ crisp.
        res.scores.sharpness = round2(std::clamp(25.0 + sv * 0.45, 0.0, 100.0));
        if (res.scores.sharpness < 45.0) res.defects.push_back("sharpness");
    } else {
        res.scores.sharpness = (take.width >= 960 && take.height >= 540) ? 84.0 : 76.0;
    }

    // 7. Consistency
    bool has_cons = false;
    const double cons_hint = merge_hint_num("consistencyScore", "consistency_score", -1.0, &has_cons);
    if (has_cons) {
        res.scores.consistency = round2(std::clamp(cons_hint, 0.0, 100.0));
        res.consistency_source = hints.is_object()
            ? hints.value("consistencySource", take.extra_fields.value("consistencySource", "external_hint"))
            : take.extra_fields.value("consistencySource", "external_hint");
    } else if (fm.stability_score >= 0.0) {
        res.scores.consistency = round2(fm.stability_score);
        res.consistency_source = "temporal_stability";
    } else {
        res.scores.consistency = 82.0;
        res.consistency_source = "default";
    }
    if (res.scores.consistency < 55.0) res.defects.push_back("identity");

    // Append optional hint defects
    auto append_hint_defects = [&](const nlohmann::json& obj) {
        if (!obj.is_object() || !obj.contains("defects") || !obj.at("defects").is_array()) return;
        for (const auto& d : obj.at("defects")) {
            if (d.is_string()) {
                const std::string ds = d.get<std::string>();
                if (!ds.empty() && std::find(res.defects.begin(), res.defects.end(), ds) == res.defects.end()) {
                    res.defects.push_back(ds);
                }
            }
        }
    };
    append_hint_defects(take.extra_fields);
    append_hint_defects(hints);

    res.scores.total_weighted = compute_weighted_take_score(res.scores, weights);
    res.clean_stretch = compute_clean_stretch(dur, res.unexpected_cuts_sec, res.frozen_stretches);
    return res;
}

std::vector<TakeRankResult> rank_shot_takes(
    const StudioShot& shot,
    const std::vector<std::string>& take_ids,
    const RankWeights& weights,
    const nlohmann::json& hints_by_take) {
    std::set<std::string> filter(take_ids.begin(), take_ids.end());
    std::vector<TakeRankResult> results;
    for (const auto& t : shot.takes) {
        if (!filter.empty() && filter.count(t.id) == 0) continue;
        nlohmann::json th = nlohmann::json::object();
        if (hints_by_take.is_object() && hints_by_take.contains(t.id) && hints_by_take.at(t.id).is_object()) {
            th = hints_by_take.at(t.id);
        }
        results.push_back(score_take(shot, t, weights, th));
    }
    std::sort(results.begin(), results.end(), [](const TakeRankResult& a, const TakeRankResult& b) {
        if (std::abs(a.scores.total_weighted - b.scores.total_weighted) > 1e-6) {
            return a.scores.total_weighted > b.scores.total_weighted;
        }
        return a.take_id < b.take_id;
    });
    return results;
}

RankWeights record_pick_and_update_weights(
    const TakeScoreBreakdown& picked,
    const std::vector<TakeScoreBreakdown>& others,
    const std::string& weights_path) {
    RankWeights w = load_rank_weights(weights_path);
    if (others.empty()) {
        return w;
    }
    double sum_words = 0.0, sum_cuts = 0.0, sum_cons = 0.0;
    double sum_frames = 0.0, sum_motion = 0.0, sum_sharp = 0.0;
    for (const auto& o : others) {
        sum_words += o.words;
        sum_cuts += o.cuts;
        sum_cons += o.consistency;
        sum_frames += o.frames;
        sum_motion += o.motion;
        sum_sharp += o.sharpness;
    }
    const double n = static_cast<double>(others.size());
    w.words = adjust_weight(w.words, picked.words, sum_words / n);
    w.cuts = adjust_weight(w.cuts, picked.cuts, sum_cuts / n);
    w.consistency = adjust_weight(w.consistency, picked.consistency, sum_cons / n);
    w.frames = adjust_weight(w.frames, picked.frames, sum_frames / n);
    w.motion = adjust_weight(w.motion, picked.motion, sum_motion / n);
    w.sharpness = adjust_weight(w.sharpness, picked.sharpness, sum_sharp / n);
    save_rank_weights(w, weights_path);
    return w;
}

ReviewMemoryResult evaluate_review_memory(
    StudioShot& shot,
    const std::vector<ReviewIssue>& new_issues,
    const CleanStretch& clean_stretch,
    const std::string& strategy_hint) {
    ReviewMemoryResult out;
    out.clean_stretch = clean_stretch;

    if (!shot.extra_fields.is_object()) {
        shot.extra_fields = nlohmann::json::object();
    }
    nlohmann::json history = nlohmann::json::array();
    if (shot.extra_fields.contains("reviewHistory") && shot.extra_fields.at("reviewHistory").is_array()) {
        history = shot.extra_fields.at("reviewHistory");
    }

    if (new_issues.empty()) {
        out.recommended_strategy = "accept";
        out.history_count = history.size();
        out.updated_history = history;
        return out;
    }

    // Compare against the prior round after `revise_prompt`.
    if (!history.empty() && history.back().is_object()) {
        const auto& prev = history.back();
        const std::string prev_strategy = read_str_field(prev, "strategy", "strategy", "revise_prompt");
        if (prev_strategy == "revise_prompt" && prev.contains("issues") && prev.at("issues").is_array()) {
            std::set<std::string> prev_kinds;
            for (const auto& pi : prev.at("issues")) {
                if (pi.is_string()) {
                    prev_kinds.insert(lower_ascii_tr(pi.get<std::string>()));
                } else if (pi.is_object()) {
                    const std::string k = read_str_field(pi, "kind", "code");
                    if (!k.empty()) prev_kinds.insert(lower_ascii_tr(k));
                }
            }
            std::set<std::string> seen_rec;
            for (const auto& ni : new_issues) {
                const std::string lk = lower_ascii_tr(ni.kind);
                if (!lk.empty() && prev_kinds.count(lk) > 0 && seen_rec.insert(lk).second) {
                    out.recurring = true;
                    out.recurring_kinds.push_back(ni.kind);
                }
            }
        }
    }

    if (!out.recurring) {
        out.recommended_strategy = strategy_hint.empty() ? "revise_prompt" : strategy_hint;
    } else if (clean_stretch.duration_sec >= 1.5) {
        out.recommended_strategy = "use_clean_stretch";
    } else if (contains_any_kind(out.recurring_kinds, {"unexpected_cut", "cut", "order", "action", "motion"})) {
        out.recommended_strategy = "split_action";
    } else if (contains_any_kind(out.recurring_kinds, {"identity", "wardrobe", "anatomy", "face", "consistency"})) {
        out.recommended_strategy = "change_reference";
    } else {
        out.recommended_strategy = "split_action";
    }

    int next_round = 1;
    if (!history.empty() && history.back().is_object()) {
        next_round = history.back().value("round", static_cast<int>(history.size())) + 1;
    }
    nlohmann::json issue_arr = nlohmann::json::array();
    for (const auto& iss : new_issues) issue_arr.push_back(to_json(iss));

    history.push_back({
        {"round", next_round},
        {"issues", std::move(issue_arr)},
        {"strategy", out.recommended_strategy},
        {"recurring", out.recurring},
        {"recurringKinds", out.recurring_kinds},
        {"ts", now_iso_utc()}
    });

    while (history.size() > kMaxReviewHistory) {
        history.erase(history.begin());
    }

    shot.extra_fields["reviewHistory"] = history;
    out.history_count = history.size();
    out.updated_history = std::move(history);
    return out;
}

nlohmann::json build_review_repair_plan(
    const StudioShot& shot,
    const StudioProject& project,
    const ReviewMemoryResult& review,
    int max_attempts) {
    const int attempts = std::clamp(max_attempts, 1, 2);
    if (review.history_count > static_cast<size_t>(attempts)) {
        return {
            {"ok", false}, {"code", "retry_budget_exhausted"}, {"dryRun", true},
            {"attempt", review.history_count}, {"maxAttempts", attempts},
            {"operations", nlohmann::json::array()}
        };
    }
    const std::string strategy = review.recommended_strategy.empty() ? "revise_prompt" : review.recommended_strategy;
    nlohmann::json operation = {
        {"kind", strategy},
        {"shotId", shot.id},
        {"requiresConfirmation", true},
        {"preserveActiveTake", true}
    };
    if (strategy == "change_reference" || strategy == "change_wardrobe_reference") {
        std::vector<ShotRefBinding> resolved = shot.refs;
        for (auto& ref : resolved) {
            const auto* current = project.find_asset(ref.asset_id);
            if (!current || current->kind != AssetKind::Character || ref.role == "refmod") continue;
            if (strategy == "change_wardrobe_reference" &&
                current->extra_fields.value("referenceRole", "") != "full_body") continue;
            const std::string role = current->extra_fields.value("referenceRole", "");
            const std::string view = current->extra_fields.value("referenceView", "");
            const std::string parent = current->extra_fields.value("parentAssetId", "");
            const std::string wardrobe = current->extra_fields.value("referenceWardrobeId", "");
            const StudioAsset* best = nullptr;
            for (const auto& candidate : project.assets) {
                if (candidate.id == current->id || candidate.kind != AssetKind::Character) continue;
                if (candidate.extra_fields.value("parentAssetId", "") != parent) continue;
                if (candidate.extra_fields.value("referenceRole", "") != role) continue;
                if (candidate.extra_fields.value("referenceWardrobeId", "") != wardrobe) continue;
                if (candidate.extra_fields.value("referenceView", "") == view) continue;
                if (candidate.file_path.empty()) continue;
                best = &candidate;
                break;
            }
            if (best) ref.asset_id = best->id;
        }
        operation["referenceBindings"] = nlohmann::json::array();
        for (const auto& ref : resolved) operation["referenceBindings"].push_back(to_json(ref));
        if (resolved == shot.refs) {
            operation["kind"] = "regenerate_keyframe";
            operation["reason"] = "no_alternate_reference";
        }
    } else if (strategy == "restore_voice_profile") {
        operation["speaker"] = shot.speaker;
        for (const auto& asset : project.assets) {
            if (asset.name == shot.speaker && asset.extra_fields.contains("voiceProfile")) {
                operation["voiceProfile"] = asset.extra_fields.at("voiceProfile");
                break;
            }
        }
    } else if (strategy == "split_or_bind_screen_role") {
        operation["kind"] = "bind_screen_role";
        operation["requiresManualReview"] = true;
    } else if (strategy == "use_clean_stretch") {
        operation["cleanStretch"] = to_json(review.clean_stretch);
    } else if (strategy == "split_action") {
        operation["requiresManualReview"] = true;
    } else {
        operation["kind"] = "revise_prompt";
        operation["prompt"] = shot.prompt;
    }
    return {
        {"ok", true},
        {"dryRun", true},
        {"strategy", strategy},
        {"attempt", review.history_count},
        {"maxAttempts", attempts},
        {"preserveActiveTakeId", shot.active_take_id.value_or("")},
        {"operations", nlohmann::json::array({std::move(operation)})}
    };
}

nlohmann::json to_json(const CleanStretch& cs) {
    return {
        {"inSec", round3(cs.in_sec)},
        {"outSec", round3(cs.out_sec)},
        {"durationSec", round3(cs.duration_sec)},
        {"trimmedArtifact", cs.trimmed_artifact},
        {"reason", cs.reason}
    };
}

CleanStretch clean_stretch_from_json(const nlohmann::json& j) {
    CleanStretch cs;
    if (!j.is_object()) return cs;
    cs.in_sec = read_num_field(j, "inSec", "in_sec", 0.0);
    cs.out_sec = read_num_field(j, "outSec", "out_sec", 0.0);
    cs.duration_sec = read_num_field(j, "durationSec", "duration_sec", std::max(0.0, cs.out_sec - cs.in_sec));
    if (j.contains("trimmedArtifact") && j.at("trimmedArtifact").is_boolean()) {
        cs.trimmed_artifact = j.at("trimmedArtifact").get<bool>();
    } else if (j.contains("trimmed_artifact") && j.at("trimmed_artifact").is_boolean()) {
        cs.trimmed_artifact = j.at("trimmed_artifact").get<bool>();
    }
    cs.reason = read_str_field(j, "reason", "reason", "");
    return cs;
}

nlohmann::json to_json(const FrozenStretch& fs_item) {
    return {
        {"startSec", round3(fs_item.start_sec)},
        {"endSec", round3(fs_item.end_sec)}
    };
}

nlohmann::json to_json(const TakeScoreBreakdown& s) {
    return {
        {"words", round2(s.words)},
        {"cuts", round2(s.cuts)},
        {"frames", round2(s.frames)},
        {"motion", round2(s.motion)},
        {"sharpness", round2(s.sharpness)},
        {"consistency", round2(s.consistency)},
        {"totalWeighted", round2(s.total_weighted)}
    };
}

TakeScoreBreakdown take_score_breakdown_from_json(const nlohmann::json& j) {
    TakeScoreBreakdown s;
    if (!j.is_object()) return s;
    s.words = read_num_field(j, "words", "words", 100.0);
    s.cuts = read_num_field(j, "cuts", "cuts", 100.0);
    s.frames = read_num_field(j, "frames", "frames", 100.0);
    s.motion = read_num_field(j, "motion", "motion", 100.0);
    s.sharpness = read_num_field(j, "sharpness", "sharpness", 100.0);
    s.consistency = read_num_field(j, "consistency", "consistency", 100.0);
    s.total_weighted = read_num_field(j, "totalWeighted", "total_weighted", 100.0);
    return s;
}

nlohmann::json to_json(const TakeRankResult& r) {
    nlohmann::json fr = nlohmann::json::array();
    for (const auto& f : r.frozen_stretches) fr.push_back(to_json(f));
    return {
        {"takeId", r.take_id},
        {"outputPath", r.output_path},
        {"scores", to_json(r.scores)},
        {"totalWeighted", round2(r.scores.total_weighted)},
        {"cleanStretch", to_json(r.clean_stretch)},
        {"unexpectedCutsSec", r.unexpected_cuts_sec},
        {"frozenStretches", std::move(fr)},
        {"defects", r.defects},
        {"usedFfmpeg", r.used_ffmpeg},
        {"fallbackStats", r.fallback_stats},
        {"note", r.note},
        {"consistencySource", r.consistency_source}
    };
}

nlohmann::json to_json(const ReviewIssue& iss) {
    return {
        {"kind", iss.kind},
        {"severity", iss.severity},
        {"message", iss.message}
    };
}

std::vector<ReviewIssue> review_issues_from_json(const nlohmann::json& arr) {
    std::vector<ReviewIssue> out;
    if (!arr.is_array()) return out;
    for (const auto& it : arr) {
        if (it.is_string()) {
            const std::string k = trim_tr(it.get<std::string>());
            if (!k.empty()) out.push_back({k, "warning", k});
        } else if (it.is_object()) {
            const std::string k = trim_tr(read_str_field(it, "kind", "code", read_str_field(it, "rule", "type")));
            if (k.empty()) continue;
            const std::string sev = read_str_field(it, "severity", "severity", "warning");
            const std::string msg = read_str_field(it, "message", "msg", k);
            out.push_back({k, sev, msg});
        }
    }
    return out;
}

nlohmann::json to_json(const ReviewMemoryResult& r) {
    return {
        {"recurring", r.recurring},
        {"recurringKinds", r.recurring_kinds},
        {"recommendedStrategy", r.recommended_strategy},
        {"cleanStretch", to_json(r.clean_stretch)},
        {"historyCount", r.history_count},
        {"reviewHistory", r.updated_history}
    };
}

} // namespace directstudio
