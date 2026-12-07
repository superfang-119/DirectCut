#include "openeditroom/ai_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <limits>
#include <numeric>
#include <unordered_map>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
}

namespace fs = std::filesystem;

namespace openeditroom {

namespace {

double percentile_sorted(const std::vector<double>& vals, double p) {
    if (vals.empty()) return 0.0;
    std::vector<double> s = vals;
    std::sort(s.begin(), s.end());
    const size_t idx = std::min(s.size() - 1, static_cast<size_t>(static_cast<double>(s.size() - 1) * std::clamp(p, 0.0, 1.0)));
    return s[idx];
}

void radix2_fft(std::vector<double>& re, std::vector<double>& im) {
    const size_t n = re.size();
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            std::swap(re[i], re[j]);
            std::swap(im[i], im[j]);
        }
    }
    for (size_t len = 2; len <= n; len <<= 1) {
        const double ang = -2.0 * kPi / static_cast<double>(len);
        const double wlen_re = std::cos(ang);
        const double wlen_im = std::sin(ang);
        const size_t half = len >> 1;
        for (size_t i = 0; i < n; i += len) {
            double w_re = 1.0;
            double w_im = 0.0;
            for (size_t j = 0; j < half; ++j) {
                const double u_re = re[i + j];
                const double u_im = im[i + j];
                const double v_re = re[i + j + half] * w_re - im[i + j + half] * w_im;
                const double v_im = re[i + j + half] * w_im + im[i + j + half] * w_re;
                re[i + j] = u_re + v_re;
                im[i + j] = u_im + v_im;
                re[i + j + half] = u_re - v_re;
                im[i + j + half] = u_im - v_im;
                const double next_re = w_re * wlen_re - w_im * wlen_im;
                w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_re;
            }
        }
    }
}

std::vector<float> detrend_envelope(const std::vector<float>& a, double fps) {
    const int n = static_cast<int>(a.size());
    const int r = std::max(1, static_cast<int>(fps * 0.25));
    std::vector<float> out(a.size(), 0.0f);
    std::vector<double> prefix(a.size() + 1, 0.0);
    for (int i = 0; i < n; ++i) prefix[i + 1] = prefix[i] + static_cast<double>(a[i]);
    for (int i = 0; i < n; ++i) {
        const int lo = std::max(0, i - r);
        const int hi = std::min(n, i + r + 1);
        const float m = static_cast<float>((prefix[hi] - prefix[lo]) / static_cast<double>(hi - lo));
        out[i] = std::max(0.0f, a[i] - m);
    }
    return out;
}

fs::path analysis_cache_file(const std::string& file_path, const std::string& kind) {
    fs::path dir = utf8_to_path(ai_cache_root()) / "Analysis";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir / (fnv1a_cache_key(file_path) + "-" + kind + "-v2.json");
}

} // namespace

// ============================================================================
// 1. Audio Mono Decode + STFT Beat Detection
// ============================================================================

std::vector<float> decode_audio_mono(const std::string& file_path, int target_rate, double max_seconds) {
    std::vector<float> out;
    AVFormatContext* fmt = nullptr;
    if (avformat_open_input(&fmt, file_path.c_str(), nullptr, nullptr) < 0) return out;
    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return out;
    }

    const AVCodec* codec = nullptr;
    const int stream_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, &codec, 0);
    if (stream_idx < 0 || !codec) {
        avformat_close_input(&fmt);
        return out;
    }

    AVCodecContext* ctx = avcodec_alloc_context3(codec);
    if (!ctx || avcodec_parameters_to_context(ctx, fmt->streams[stream_idx]->codecpar) < 0 ||
        avcodec_open2(ctx, codec, nullptr) < 0) {
        avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return out;
    }

    AVChannelLayout out_layout = AV_CHANNEL_LAYOUT_MONO;
    AVChannelLayout in_layout{};
    if (ctx->ch_layout.nb_channels > 0) {
        av_channel_layout_copy(&in_layout, &ctx->ch_layout);
    } else {
        av_channel_layout_default(&in_layout, 2);
    }

    SwrContext* swr = nullptr;
    if (swr_alloc_set_opts2(&swr, &out_layout, AV_SAMPLE_FMT_FLT, target_rate,
                            &in_layout, ctx->sample_fmt, ctx->sample_rate, 0, nullptr) < 0 ||
        swr_init(swr) < 0) {
        av_channel_layout_uninit(&in_layout);
        swr_free(&swr);
        avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return out;
    }
    av_channel_layout_uninit(&in_layout);

    const size_t max_samples = static_cast<size_t>(std::max(1.0, max_seconds) * target_rate);
    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();

    auto drain_frame = [&]() {
        const int dst_nb = static_cast<int>(av_rescale_rnd(
            swr_get_delay(swr, ctx->sample_rate) + frame->nb_samples,
            target_rate, ctx->sample_rate, AV_ROUND_UP));
        if (dst_nb <= 0) return;
        std::vector<float> buf(static_cast<size_t>(dst_nb));
        uint8_t* dst_ptrs[1] = {reinterpret_cast<uint8_t*>(buf.data())};
        const int converted = swr_convert(swr, dst_ptrs, dst_nb,
                                          const_cast<const uint8_t**>(frame->extended_data), frame->nb_samples);
        if (converted > 0) {
            const size_t take = std::min(static_cast<size_t>(converted), max_samples - out.size());
            out.insert(out.end(), buf.begin(), buf.begin() + static_cast<ptrdiff_t>(take));
        }
    };

    while (out.size() < max_samples && av_read_frame(fmt, pkt) >= 0) {
        if (pkt->stream_index == stream_idx && avcodec_send_packet(ctx, pkt) >= 0) {
            while (out.size() < max_samples && avcodec_receive_frame(ctx, frame) >= 0) {
                drain_frame();
                av_frame_unref(frame);
            }
        }
        av_packet_unref(pkt);
    }

    avcodec_send_packet(ctx, nullptr);
    while (out.size() < max_samples && avcodec_receive_frame(ctx, frame) >= 0) {
        drain_frame();
        av_frame_unref(frame);
    }

    av_frame_free(&frame);
    av_packet_free(&pkt);
    swr_free(&swr);
    avcodec_free_context(&ctx);
    avformat_close_input(&fmt);
    return out;
}

std::optional<MusicAnalysis> analyze_music_beats(const std::vector<float>& x, double rate) {
    constexpr int n = 1024;
    constexpr int hop = 512;
    if (static_cast<int>(x.size()) <= n * 8 || static_cast<double>(x.size()) <= rate * 6.0) {
        return std::nullopt;
    }

    std::vector<double> window(n);
    for (int i = 0; i < n; ++i) {
        window[i] = 0.5 * (1.0 - std::cos(2.0 * kPi * static_cast<double>(i) / static_cast<double>(n)));
    }

    const int frames = (static_cast<int>(x.size()) - n) / hop;
    const int half = n / 2;
    const int low_bins = std::max(2, static_cast<int>(150.0 / (rate / static_cast<double>(n))));

    std::vector<float> prev(half, 0.0f);
    std::vector<float> flux(frames, 0.0f);
    std::vector<float> low(frames, 0.0f);
    std::vector<float> rms(frames, 0.0f);

    std::vector<double> re(n);
    std::vector<double> im(n);

    for (int f = 0; f < frames; ++f) {
        const size_t base = static_cast<size_t>(f) * hop;
        double sq_sum = 0.0;
        for (int i = 0; i < n; ++i) {
            const double v = static_cast<double>(x[base + i]) * window[i];
            re[i] = v;
            im[i] = 0.0;
            sq_sum += v * v;
        }
        rms[f] = static_cast<float>(std::sqrt(sq_sum / static_cast<double>(n)));
        radix2_fft(re, im);

        float total = 0.0f;
        float bass = 0.0f;
        for (int k = 1; k < half; ++k) {
            const float mag = static_cast<float>(std::hypot(re[k], im[k]));
            const float v = std::log1p(100.0f * mag);
            const float d = v - prev[k];
            if (d > 0.0f) {
                total += d;
                if (k < low_bins) bass += d;
            }
            prev[k] = v;
        }
        flux[f] = total;
        low[f] = bass;
    }

    const double fps = rate / static_cast<double>(hop);
    const std::vector<float> env = detrend_envelope(flux, fps);
    const std::vector<float> bass_env = detrend_envelope(low, fps);

    // Tempo autocorrelation weighted toward 120 BPM over ~1 octave.
    double best_bpm = 120.0;
    double best_score = -std::numeric_limits<double>::infinity();
    for (int bpm10 = 700; bpm10 <= 1800; bpm10 += 2) {
        const double bpm = static_cast<double>(bpm10) / 10.0;
        const double lag = 60.0 / bpm * fps;
        const int l0 = static_cast<int>(lag);
        const float frac = static_cast<float>(lag - static_cast<double>(l0));
        if (l0 + 1 >= static_cast<int>(env.size())) continue;
        double s = 0.0;
        const int count = static_cast<int>(env.size()) - l0 - 1;
        for (int i = 0; i < count; ++i) {
            const float v = env[i + l0] * (1.0f - frac) + env[i + l0 + 1] * frac;
            s += static_cast<double>(env[i] * v);
        }
        const double octave = std::log2(bpm / 120.0);
        const double weighted = (s / static_cast<double>(std::max(1, count)))
            * std::exp(-0.5 * octave * octave / (0.9 * 0.9));
        if (weighted > best_score) {
            best_score = weighted;
            best_bpm = bpm;
        }
    }
    const double period = 60.0 / best_bpm * fps;

    float env_top = 1e-6f;
    float bass_top = 1e-6f;
    for (float v : env) env_top = std::max(env_top, v);
    for (float v : bass_env) bass_top = std::max(bass_top, v);

    std::vector<float> pulse(env.size());
    for (size_t i = 0; i < env.size(); ++i) {
        pulse[i] = env[i] / env_top + bass_env[i] / bass_top;
    }

    double phase = 0.0;
    float phase_score = -1.0f;
    for (double p = 0.0; p < period; p += 0.5) {
        float s = 0.0f;
        for (double t = p; static_cast<int>(t) < static_cast<int>(pulse.size()); t += period) {
            s += pulse[static_cast<size_t>(t)];
        }
        if (s > phase_score) {
            phase_score = s;
            phase = p;
        }
    }

    std::vector<double> beat_frames = {phase};
    double t = phase;
    while (true) {
        const double predicted = t + period;
        if (static_cast<int>(predicted) >= static_cast<int>(pulse.size()) - 1) break;
        const int lo = std::max(0, static_cast<int>(predicted - period * 0.08));
        const int hi = std::min(static_cast<int>(pulse.size()) - 1, static_cast<int>(predicted + period * 0.08));
        double at = predicted;
        float top = 0.0f;
        for (int i = lo; i <= hi; ++i) {
            if (pulse[i] > top) {
                top = pulse[i];
                at = static_cast<double>(i);
            }
        }
        t = (top > 0.0f) ? (predicted + (at - predicted) * 0.5) : predicted;
        beat_frames.push_back(t);
    }

    if (beat_frames.size() > 8) {
        const double k = static_cast<double>(beat_frames.size());
        const double mean_i = (k - 1.0) / 2.0;
        const double mean_t = std::accumulate(beat_frames.begin(), beat_frames.end(), 0.0) / k;
        double num = 0.0;
        double den = 0.0;
        for (size_t i = 0; i < beat_frames.size(); ++i) {
            const double di = static_cast<double>(i) - mean_i;
            num += di * (beat_frames[i] - mean_t);
            den += di * di;
        }
        const double slope = num / std::max(1e-9, den);
        const double intercept = mean_t - slope * mean_i;
        std::vector<double> fitted(beat_frames.size());
        double sq_err = 0.0;
        for (size_t i = 0; i < beat_frames.size(); ++i) {
            fitted[i] = intercept + slope * static_cast<double>(i);
            const double diff = beat_frames[i] - fitted[i];
            sq_err += diff * diff;
        }
        const double residual = std::sqrt(sq_err / k) / fps;
        if (residual < 0.03) {
            beat_frames.clear();
            for (double v : fitted) {
                if (v >= 0.0) beat_frames.push_back(v);
            }
        } else {
            std::vector<double> smoothed(beat_frames.size());
            for (size_t i = 0; i < beat_frames.size(); ++i) {
                const size_t lo = i > 0 ? i - 1 : 0;
                const size_t hi = std::min(beat_frames.size() - 1, i + 1);
                double sum = 0.0;
                for (size_t j = lo; j <= hi; ++j) sum += beat_frames[j];
                smoothed[i] = sum / static_cast<double>(hi - lo + 1);
            }
            beat_frames = std::move(smoothed);
        }
    }

    if (beat_frames.empty()) return std::nullopt;

    const double final_bpm = beat_frames.size() > 1
        ? 60.0 / ((beat_frames.back() - beat_frames.front()) / static_cast<double>(beat_frames.size() - 1) / fps)
        : best_bpm;

    int bar_phase = 0;
    float bar_score = -1.0f;
    for (int m = 0; m < 4; ++m) {
        float s = 0.0f;
        for (size_t i = 0; i < beat_frames.size(); ++i) {
            if (static_cast<int>(i) % 4 != m) continue;
            const int k = std::clamp(static_cast<int>(std::lround(beat_frames[i])), 0, static_cast<int>(bass_env.size()) - 1);
            s += bass_env[k] + 0.25f * env[k];
        }
        if (s > bar_score) {
            bar_score = s;
            bar_phase = m;
        }
    }

    std::vector<float> energy;
    energy.reserve(beat_frames.size());
    float max_e = 0.0f;
    for (size_t i = 0; i < beat_frames.size(); ++i) {
        const int lo = std::max(0, static_cast<int>(beat_frames[i]));
        const int hi = std::min(static_cast<int>(rms.size()),
                                static_cast<int>(i + 1 < beat_frames.size() ? beat_frames[i + 1] : beat_frames[i] + period));
        if (hi <= lo) {
            energy.push_back(0.0f);
            continue;
        }
        float sum = 0.0f;
        for (int j = lo; j < hi; ++j) sum += rms[j];
        const float e = sum / static_cast<float>(hi - lo);
        energy.push_back(e);
        max_e = std::max(max_e, e);
    }
    if (max_e > 0.0f) {
        for (float& e : energy) e /= max_e;
    }

    const double offset = static_cast<double>(n / 2) / rate;
    MusicAnalysis out;
    out.duration = static_cast<double>(x.size()) / rate;
    out.bpm = final_bpm;
    out.bar_phase = bar_phase;
    out.energy = std::move(energy);
    out.beats.reserve(beat_frames.size());
    for (double bf : beat_frames) out.beats.push_back(bf / fps + offset);
    return out;
}

std::optional<MusicAnalysis> analyze_music_file(const std::string& file_path, bool use_cache) {
    const fs::path cache_path = analysis_cache_file(file_path, "beat");
    if (use_cache && fs::exists(cache_path)) {
        try {
            std::ifstream ifs(cache_path, std::ios::binary);
            nlohmann::json j = nlohmann::json::parse(ifs);
            MusicAnalysis m;
            m.duration = j.value("duration", 0.0);
            m.bpm = j.value("bpm", 120.0);
            m.bar_phase = j.value("barPhase", 0);
            m.beats = j.value("beats", std::vector<double>{});
            m.energy = j.value("energy", std::vector<float>{});
            if (!m.beats.empty()) return m;
        } catch (...) {
        }
    }

    const auto mono = decode_audio_mono(file_path, 22050, 600.0);
    auto res = analyze_music_beats(mono, 22050.0);
    if (res.has_value() && use_cache) {
        try {
            nlohmann::json j = {
                {"duration", res->duration},
                {"bpm", res->bpm},
                {"barPhase", res->bar_phase},
                {"beats", res->beats},
                {"energy", res->energy}
            };
            std::ofstream ofs(cache_path, std::ios::binary | std::ios::trunc);
            ofs << j.dump();
        } catch (...) {
        }
    }
    return res;
}

// ============================================================================
// 2. 7-Dimension Frame Quality Measurement & Scorer
// ============================================================================

ClipSample measure_rgba_frame(
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height,
    double time_sec,
    std::vector<uint8_t>& prev_gray_160x90
) {
    ClipSample s;
    s.time = time_sec;
    if (!rgba || width == 0 || height == 0) return s;

    constexpr int gw = 160;
    constexpr int gh = 90;
    std::vector<uint8_t> gray(gw * gh);

    double luma_sum = 0.0;
    for (int y = 0; y < gh; ++y) {
        const uint32_t sy = std::min(height - 1, static_cast<uint32_t>((y + 0.5) * height / gh));
        for (int x = 0; x < gw; ++x) {
            const uint32_t sx = std::min(width - 1, static_cast<uint32_t>((x + 0.5) * width / gw));
            const size_t idx = (static_cast<size_t>(sy) * width + sx) * 4;
            const double yv = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
            const uint8_t g = static_cast<uint8_t>(std::clamp(std::lround(yv), 0L, 255L));
            gray[static_cast<size_t>(y) * gw + x] = g;
            luma_sum += static_cast<double>(g);
        }
    }
    s.luma = luma_sum / static_cast<double>(gw * gh) / 255.0;

    // 4-neighbor Laplacian variance (focus/sharpness) + flat-pixel ratio (utility/screenshot cue).
    std::vector<double> lap;
    lap.reserve((gw - 2) * (gh - 2));
    int flat_pixels = 0;
    double lap_sum = 0.0;
    for (int y = 1; y < gh - 1; ++y) {
        const int row = y * gw;
        for (int x = 1; x < gw - 1; ++x) {
            const double c = static_cast<double>(gray[row + x]);
            const double n = static_cast<double>(gray[row + x - 1]) + static_cast<double>(gray[row + x + 1])
                           + static_cast<double>(gray[row - gw + x]) + static_cast<double>(gray[row + gw + x]);
            const double v = n - 4.0 * c;
            lap.push_back(v);
            lap_sum += v;
            if (gray[row + x] == gray[row + x - 1] && gray[row + x] == gray[row - gw + x]) {
                ++flat_pixels;
            }
        }
    }
    const double lap_mean = lap_sum / static_cast<double>(lap.size());
    double lap_var = 0.0;
    for (double v : lap) {
        const double d = v - lap_mean;
        lap_var += d * d;
    }
    s.sharpness = lap_var / static_cast<double>(lap.size());

    if (prev_gray_160x90.size() == gray.size()) {
        int64_t diff_sum = 0;
        for (size_t i = 0; i < gray.size(); ++i) {
            diff_sum += std::abs(static_cast<int>(gray[i]) - static_cast<int>(prev_gray_160x90[i]));
        }
        s.motion = static_cast<double>(diff_sum) / static_cast<double>(gray.size()) / 255.0;
    }
    prev_gray_160x90 = std::move(gray);

    // Hasler-Suesstrunk colourfulness on 48x27 RGB sample.
    constexpr int cw = 48;
    constexpr int ch = 27;
    std::vector<double> rg;
    std::vector<double> yb;
    rg.reserve(cw * ch);
    yb.reserve(cw * ch);
    for (int y = 0; y < ch; ++y) {
        const uint32_t sy = std::min(height - 1, static_cast<uint32_t>((y + 0.5) * height / ch));
        for (int x = 0; x < cw; ++x) {
            const uint32_t sx = std::min(width - 1, static_cast<uint32_t>((x + 0.5) * width / cw));
            const size_t idx = (static_cast<size_t>(sy) * width + sx) * 4;
            const double r = rgba[idx];
            const double g = rgba[idx + 1];
            const double b = rgba[idx + 2];
            rg.push_back(r - g);
            yb.push_back(0.5 * (r + g) - b);
        }
    }
    auto stats = [](const std::vector<double>& a) -> std::pair<double, double> {
        const double m = std::accumulate(a.begin(), a.end(), 0.0) / static_cast<double>(a.size());
        double v = 0.0;
        for (double x : a) v += (x - m) * (x - m);
        return {m, std::sqrt(v / static_cast<double>(a.size()))};
    };
    const auto [mrg, srg] = stats(rg);
    const auto [myb, syb] = stats(yb);
    const double color = (std::hypot(srg, syb) + 0.3 * std::hypot(mrg, myb)) / 110.0;
    s.color = std::min(1.5, color);

    // Utility heuristic: very high flat background + sharp text-like edges + low color (UI screenshot / document).
    const double flat_ratio = static_cast<double>(flat_pixels) / static_cast<double>(lap.size());
    if (flat_ratio > 0.72 && s.sharpness > 250.0 && s.color < 0.25 && s.luma > 0.75) {
        s.utility = true;
    }

    // Face detection: prefer real ONNX YuNet (`OrtSession::Run`) when installed & ORT loaded; fallback cleanly to built-in CV.
    bool ort_ran = false;
    const std::string face_onnx_path = resolve_active_model_path("face_onnx");
    if (!face_onnx_path.empty() && onnx_runtime_available()) {
        std::vector<FaceBox> boxes;
        bool yunet_exec = false;
        if (detect_faces_onnx_yunet(rgba, width, height, face_onnx_path, boxes, yunet_exec) && yunet_exec) {
            s.face_boxes = std::move(boxes);
            s.faces = static_cast<int>(s.face_boxes.size());
            ort_ran = true;
        }
    }
    if (!ort_ran) {
        s.faces = detect_faces_rgba(rgba, width, height);
    }

    // Local aesthetic score [-1..1] combining balanced exposure, colour harmony, sharpness and face presence.
    const double exp_bal = 1.0 - std::min(1.0, std::abs(s.luma - 0.48) / 0.42);
    const double sharp_n = std::clamp(std::log1p(std::max(0.0, s.sharpness)) / 7.0, 0.0, 1.0);
    const double color_n = std::clamp(s.color / 0.85, 0.0, 1.0);
    const double face_b = s.faces > 0 ? 0.18 : 0.0;
    const double util_p = s.utility.value_or(false) ? -0.45 : 0.0;
    s.aesthetic = std::clamp((exp_bal * 0.38 + sharp_n * 0.34 + color_n * 0.28 + face_b + util_p) * 2.0 - 1.0, -1.0, 1.0);

    // Optional real ONNX Aesthetic MLP (`OrtSession::Run`) when installed & ORT loaded.
    const std::string aes_onnx_path = resolve_active_model_path("aesthetic_onnx");
    if (!aes_onnx_path.empty() && onnx_runtime_available()) {
        std::vector<float> clip_emb;
        const std::string vis_onnx_path = resolve_active_model_path("vision_onnx");
        if (!vis_onnx_path.empty()) {
            std::vector<std::pair<std::string, double>> tmp_tags;
            bool clip_exec = false;
            (void)run_clip_vision_onnx(rgba, width, height, vis_onnx_path, clip_emb, tmp_tags, clip_exec);
            if (clip_exec) ort_ran = true;
        }
        double onnx_aes = 0.0;
        bool aes_exec = false;
        if (score_aesthetic_onnx(rgba, width, height, clip_emb, aes_onnx_path, onnx_aes, aes_exec) && aes_exec) {
            s.aesthetic = onnx_aes;
            ort_ran = true;
        }
    }
    s.onnx_executed = ort_ran;

    return s;
}

std::optional<ClipAnalysis> analyze_clip_file(
    const std::string& file_path,
    MediaKind kind,
    DecoderPool& decoders,
    bool use_cache
) {
    const bool has_active_onnx_models =
        !resolve_active_model_path("face_onnx").empty() ||
        !resolve_active_model_path("aesthetic_onnx").empty();
    const bool expect_ort = has_active_onnx_models && onnx_runtime_available();

    const fs::path cache_path = analysis_cache_file(file_path, "clip");
    if (use_cache && fs::exists(cache_path)) {
        try {
            std::ifstream ifs(cache_path, std::ios::binary);
            nlohmann::json j = nlohmann::json::parse(ifs);
            ClipAnalysis a;
            a.duration = j.value("duration", 0.0);
            a.onnx_executed = j.value("onnx_executed", false);
            a.model_source = j.value("model_source", "");
            if (j.contains("created") && j["created"].is_number_integer()) {
                a.created_epoch_sec = j["created"].get<int64_t>();
            }
            if (j.contains("samples") && j["samples"].is_array()) {
                for (const auto& sj : j["samples"]) {
                    ClipSample s;
                    s.time = sj.value("time", 0.0);
                    s.luma = sj.value("luma", 0.0);
                    s.sharpness = sj.value("sharpness", 0.0);
                    s.motion = sj.value("motion", 0.0);
                    s.color = sj.value("color", 0.0);
                    s.faces = sj.value("faces", 0);
                    s.onnx_executed = sj.value("onnx_executed", false);
                    if (sj.contains("face_boxes") && sj["face_boxes"].is_array()) {
                        for (const auto& bj : sj["face_boxes"]) {
                            if (bj.is_object()) {
                                s.face_boxes.push_back({
                                    bj.value("x", 0.0), bj.value("y", 0.0),
                                    bj.value("w", 0.0), bj.value("h", 0.0), bj.value("score", 0.0)
                                });
                            }
                        }
                    }
                    if (sj.contains("aesthetic") && sj["aesthetic"].is_number()) s.aesthetic = sj["aesthetic"].get<double>();
                    if (sj.contains("utility") && sj["utility"].is_boolean()) s.utility = sj["utility"].get<bool>();
                    a.samples.push_back(std::move(s));
                }
            }
            if (!a.samples.empty() && (!expect_ort || a.onnx_executed)) return a;
        } catch (...) {
        }
    }

    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();

    ClipAnalysis out;
    auto parse_iso8601_epoch = [](const std::string& iso) -> std::optional<int64_t> {
        if (iso.size() < 19) return std::nullopt;
        std::tm tm{};
        int Y = 0, M = 0, D = 0, h = 0, m = 0, sec = 0;
        if (std::sscanf(iso.c_str(), "%d-%d-%d%*c%d:%d:%d", &Y, &M, &D, &h, &m, &sec) == 6 && Y >= 1970) {
            tm.tm_year = Y - 1900;
            tm.tm_mon = M - 1;
            tm.tm_mday = D;
            tm.tm_hour = h;
            tm.tm_min = m;
            tm.tm_sec = sec;
#ifdef _WIN32
            const time_t t = _mkgmtime(&tm);
#else
            const time_t t = timegm(&tm);
#endif
            if (t > 0) return static_cast<int64_t>(t);
        }
        return std::nullopt;
    };

    const auto probed_meta = probe_media_file(file_path);
    if (probed_meta.ok && !probed_meta.creation_time.empty()) {
        out.created_epoch_sec = parse_iso8601_epoch(probed_meta.creation_time);
    }
    if (!out.created_epoch_sec.has_value()) {
        std::error_code ec;
        const auto ftime = fs::last_write_time(utf8_to_path(file_path), ec);
        if (!ec) {
            const auto sctp = std::chrono::time_point_cast<std::chrono::seconds>(
                ftime - fs::file_time_type::clock::now() + std::chrono::system_clock::now());
            out.created_epoch_sec = sctp.time_since_epoch().count();
        }
    }

    std::vector<uint8_t> prev_gray;
    if (kind == MediaKind::Image) {
        VideoFrameRGBA f;
        if (!decoders.decode_frame(file_path, 0.0, 320, f)) return std::nullopt;
        out.duration = 5.0;
        out.samples.push_back(measure_rgba_frame(f.rgba.data(), f.width, f.height, 0.0, prev_gray));
    } else {
        if (!probed_meta.ok || probed_meta.asset.duration <= 0.2) return std::nullopt;
        out.duration = probed_meta.asset.duration;
        const double step = std::max(0.25, out.duration / 60.0);
        for (double t = step * 0.5; t < out.duration - 0.04; t += step) {
            PlaybackGate::shared().wait_until_idle();
            VideoFrameRGBA f;
            if (!decoders.decode_frame(file_path, t, 320, f)) continue;
            out.samples.push_back(measure_rgba_frame(f.rgba.data(), f.width, f.height, t, prev_gray));
        }
    }

    if (out.samples.empty()) return std::nullopt;

    for (const auto& s : out.samples) {
        if (s.onnx_executed) {
            out.onnx_executed = true;
            break;
        }
    }
    if (out.onnx_executed) {
        out.model_source = "onnx_runtime";
    } else if (has_active_onnx_models) {
        out.model_source = "registered_model_fallback_cv";
    } else {
        out.model_source = "builtin_cv";
    }

    if (use_cache) {
        try {
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& s : out.samples) {
                nlohmann::json sj = {
                    {"time", s.time}, {"luma", s.luma}, {"sharpness", s.sharpness},
                    {"motion", s.motion}, {"color", s.color}, {"faces", s.faces},
                    {"onnx_executed", s.onnx_executed}
                };
                if (!s.face_boxes.empty()) {
                    nlohmann::json fbj = nlohmann::json::array();
                    for (const auto& b : s.face_boxes) {
                        fbj.push_back({{"x", b.x}, {"y", b.y}, {"w", b.w}, {"h", b.h}, {"score", b.score}});
                    }
                    sj["face_boxes"] = std::move(fbj);
                }
                if (s.aesthetic.has_value()) sj["aesthetic"] = *s.aesthetic;
                if (s.utility.has_value()) sj["utility"] = *s.utility;
                arr.push_back(std::move(sj));
            }
            nlohmann::json j = {
                {"duration", out.duration},
                {"onnx_executed", out.onnx_executed},
                {"model_source", out.model_source},
                {"samples", arr}
            };
            if (out.created_epoch_sec.has_value()) j["created"] = *out.created_epoch_sec;
            std::ofstream ofs(cache_path, std::ios::binary | std::ios::trunc);
            ofs << j.dump();
        } catch (...) {
        }
    }
    return out;
}

std::function<double(const ClipSample&)> make_clip_scorer(const std::vector<ClipSample>& all_samples) {
    std::vector<double> sharp_log;
    std::vector<double> motions;
    std::vector<double> colors;
    sharp_log.reserve(all_samples.size());
    motions.reserve(all_samples.size());
    colors.reserve(all_samples.size());
    for (const auto& s : all_samples) {
        sharp_log.push_back(std::log1p(std::max(0.0, s.sharpness)));
        motions.push_back(s.motion);
        colors.push_back(s.color);
    }
    const double s10 = percentile_sorted(sharp_log, 0.1);
    const double s90 = std::max(percentile_sorted(sharp_log, 0.9), s10 + 1e-6);
    const double m90 = std::max(percentile_sorted(motions, 0.9), 0.02);
    const double c90 = std::max(percentile_sorted(colors, 0.9), 0.05);

    return [s10, s90, m90, c90](const ClipSample& s) -> double {
        const double sharp = std::clamp((std::log1p(std::max(0.0, s.sharpness)) - s10) / (s90 - s10), 0.0, 1.0);
        const double exposure = 1.0 - std::min(1.0, std::abs(s.luma - 0.45) / 0.38);
        const double color = std::min(1.0, s.color / c90);
        const double motion = s.motion / m90;
        double q = 0.36 * sharp + 0.20 * exposure + 0.14 * color;
        q += (s.faces > 0) ? 0.16 : 0.0;
        q += s.aesthetic.has_value() ? (0.26 * (*s.aesthetic + 1.0) / 2.0) : 0.12;
        if (s.utility.value_or(false)) q -= 0.35;
        if (motion > 1.1) q -= std::min(0.30, (motion - 1.1) * 0.30);
        return q;
    };
}

std::vector<ClipMoment> find_best_moments(
    const ClipAnalysis& analysis,
    double asset_duration,
    double length_sec,
    int max_count
) {
    std::vector<ClipMoment> picked;
    if (analysis.samples.empty()) return picked;
    const auto scorer = make_clip_scorer(analysis.samples);
    std::vector<double> scores;
    scores.reserve(analysis.samples.size());
    for (const auto& s : analysis.samples) scores.push_back(scorer(s));

    const double end_limit = std::min(analysis.duration, asset_duration > 0.0 ? asset_duration : analysis.duration);
    const double len = std::min(std::max(0.25, length_sec), end_limit);

    struct Window { double start; double score; int faces; };
    std::vector<Window> windows;
    for (double start = 0.0; start + len <= end_limit + 1e-6; start += 0.25) {
        double sum = 0.0;
        double min_v = std::numeric_limits<double>::infinity();
        int count = 0;
        int faces = 0;
        for (size_t i = 0; i < analysis.samples.size(); ++i) {
            const double t = analysis.samples[i].time;
            if (t >= start && t <= start + len) {
                sum += scores[i];
                min_v = std::min(min_v, scores[i]);
                faces = std::max(faces, analysis.samples[i].faces);
                ++count;
            }
        }
        if (count > 0) {
            const double v = (sum / static_cast<double>(count)) * 0.75 + min_v * 0.25;
            windows.push_back({start, v, faces});
        }
    }

    std::sort(windows.begin(), windows.end(), [](const Window& a, const Window& b) {
        return a.score > b.score;
    });
    for (const auto& w : windows) {
        if (static_cast<int>(picked.size()) >= max_count) break;
        bool overlaps = false;
        for (const auto& p : picked) {
            if (!(w.start + len <= p.start || w.start >= p.end)) {
                overlaps = true;
                break;
            }
        }
        if (!overlaps) {
            picked.push_back({w.start, w.start + len, w.score, w.faces});
        }
    }
    return picked;
}

// ============================================================================
// 3. AutoPlanner Beat-Synced Automatic Edit Builder
// ============================================================================

std::optional<AutoEditDecision> plan_auto_edit(
    const std::vector<std::pair<MediaAsset, ClipAnalysis>>& clips,
    const std::optional<std::pair<MediaAsset, MusicAnalysis>>& music,
    double target_seconds
) {
    struct Source {
        size_t orig_idx = 0;
        MediaAsset asset;
        ClipAnalysis analysis;
        std::vector<double> scores;
        std::vector<std::pair<double, double>> picked;
    };

    std::vector<ClipSample> all_samples;
    for (const auto& [asset, ana] : clips) {
        all_samples.insert(all_samples.end(), ana.samples.begin(), ana.samples.end());
    }
    if (all_samples.empty()) return std::nullopt;
    const auto scorer = make_clip_scorer(all_samples);

    std::vector<Source> sources;
    for (size_t i = 0; i < clips.size(); ++i) {
        if (clips[i].second.samples.empty()) continue;
        Source src;
        src.orig_idx = i;
        src.asset = clips[i].first;
        src.analysis = clips[i].second;
        for (const auto& s : src.analysis.samples) src.scores.push_back(scorer(s));
        sources.push_back(std::move(src));
    }
    if (sources.empty()) return std::nullopt;

    std::sort(sources.begin(), sources.end(), [](const Source& a, const Source& b) {
        const bool ha = a.analysis.created_epoch_sec.has_value();
        const bool hb = b.analysis.created_epoch_sec.has_value();
        if (ha && hb) return *a.analysis.created_epoch_sec < *b.analysis.created_epoch_sec;
        if (ha != hb) return ha;
        return a.orig_idx < b.orig_idx;
    });

    std::vector<double> all_scores;
    for (const auto& s : sources) all_scores.insert(all_scores.end(), s.scores.begin(), s.scores.end());
    const double floor_score = percentile_sorted(all_scores, 0.30);
    const double low_floor = percentile_sorted(all_scores, 0.12);

    std::optional<double> period;
    if (music.has_value()) period = music->second.period();
    int long_beats = 4;
    int short_beats = 2;
    if (period.has_value()) {
        for (int b : {2, 4, 8, 16}) {
            if (static_cast<double>(b) * (*period) >= 1.5) {
                long_beats = b;
                break;
            }
        }
        short_beats = (static_cast<double>(long_beats / 2) * (*period) >= 0.8) ? (long_beats / 2) : long_beats;
    }

    constexpr bool kRhythm[6] = {true, false, false, true, true, false};
    constexpr double kNoMusicLen[6] = {2.4, 1.8, 2.1, 2.8, 1.7, 2.2};
    auto beats_for = [&](size_t k) { return kRhythm[k % 6] ? long_beats : short_beats; };
    auto length_for = [&](size_t k) {
        if (period.has_value()) return static_cast<double>(beats_for(k)) * (*period);
        return kNoMusicLen[k % 6];
    };

    double good_sec = 0.0;
    for (const auto& s : sources) {
        const double step = s.analysis.samples.size() > 1
            ? s.analysis.duration / static_cast<double>(s.analysis.samples.size()) : 2.5;
        int cnt = 0;
        for (double sc : s.scores) if (sc >= floor_score) ++cnt;
        good_sec += static_cast<double>(cnt) * step;
    }
    double target = target_seconds > 0.0 ? target_seconds : std::clamp(good_sec * 0.5, 12.0, 40.0);
    if (music.has_value()) target = std::min(target, std::max(2.0, music->second.duration - 2.0));

    auto best_window = [&](const Source& s, double len, double apart) -> std::optional<std::pair<double, double>> {
        if (s.asset.kind == MediaKind::Image) {
            if (!s.picked.empty()) return std::nullopt;
            return std::make_pair(0.0, s.scores.empty() ? 0.0 : s.scores.front());
        }
        const double limit = std::min(s.analysis.duration, s.asset.duration > 0.0 ? s.asset.duration : s.analysis.duration);
        if (limit < len + 0.1) return std::nullopt;
        std::optional<std::pair<double, double>> best;
        for (double start = 0.05; start + len <= limit - 0.05; start += 0.25) {
            const double end = start + len;
            bool clear = true;
            for (const auto& p : s.picked) {
                if (!(end + apart <= p.first || start >= p.second + apart)) {
                    clear = false;
                    break;
                }
            }
            if (!clear) continue;
            double sum = 0.0;
            double min_v = std::numeric_limits<double>::infinity();
            int count = 0;
            for (size_t i = 0; i < s.analysis.samples.size(); ++i) {
                const double t = s.analysis.samples[i].time;
                if (t >= start && t <= end) {
                    sum += s.scores[i];
                    min_v = std::min(min_v, s.scores[i]);
                    ++count;
                }
            }
            if (count > 0) {
                const double v = (sum / static_cast<double>(count)) * 0.75 + min_v * 0.25;
                if (!best.has_value() || v > best->second) best = {start, v};
            }
        }
        return best;
    };

    AutoEditDecision decision;
    std::vector<int> shot_beats;
    double total = 0.0;
    int round = 0;

    while (total < target) {
        int added = 0;
        for (auto& src : sources) {
            if (total >= target) break;
            if (round > 0 && std::min(src.analysis.duration, src.asset.duration) < 12.0) continue;
            const double apart = round > 0 ? 4.0 : 0.3;
            double length = length_for(decision.shots.size());
            int beats = beats_for(decision.shots.size());
            auto found = best_window(src, length + 0.08, apart);
            if (!found.has_value() && (beats != short_beats || !period.has_value())) {
                beats = short_beats;
                length = period.has_value() ? static_cast<double>(short_beats) * (*period) : 1.6;
                found = best_window(src, length + 0.08, apart);
            }
            if (!found.has_value()) continue;
            const double threshold = (round == 0 || total < 18.0) ? low_floor : floor_score;
            if (found->second < threshold) continue;
            if (!decision.shots.empty() && decision.shots.back().asset.id == src.asset.id && sources.size() > 1) continue;

            src.picked.push_back({found->first, found->first + length});
            double luma_sum = 0.0;
            int luma_cnt = 0;
            for (const auto& smp : src.analysis.samples) {
                if (smp.time >= found->first && smp.time <= found->first + length) {
                    luma_sum += smp.luma;
                    ++luma_cnt;
                }
            }
            const double mean_luma = luma_cnt > 0 ? (luma_sum / static_cast<double>(luma_cnt)) : 0.45;
            const double exp_raw = std::clamp(std::log2(0.45 / std::max(0.05, mean_luma)) * 0.5, -0.5, 0.5);
            const double exposure = std::round(exp_raw * 10.0) / 10.0;

            decision.shots.push_back({src.asset, found->first, length, exposure, 0.0, false, found->second});
            shot_beats.push_back(beats);
            total += length;
            ++added;
        }
        if (added == 0) break;
        ++round;
    }

    // Fallback: if footage is shorter than standard beat window, take at least one shot per source.
    if (decision.shots.empty()) {
        for (const auto& src : sources) {
            const double len = std::min(2.0, std::max(0.5, src.asset.duration));
            decision.shots.push_back({src.asset, 0.0, len, 0.0, 0.0, false, 0.5});
            shot_beats.push_back(2);
        }
    }
    if (decision.shots.empty()) return std::nullopt;

    // Align shots strictly to detected music beat grid & bar boundaries.
    if (music.has_value() && !music->second.beats.empty()) {
        const auto& m_asset = music->first;
        const auto& m = music->second;
        decision.bpm = m.bpm;

        int total_beats = std::accumulate(shot_beats.begin(), shot_beats.end(), 0);
        while (total_beats + 2 >= static_cast<int>(m.beats.size()) && shot_beats.size() > 1) {
            total_beats -= shot_beats.back();
            shot_beats.pop_back();
            decision.shots.pop_back();
        }
        if (total_beats + 1 < static_cast<int>(m.beats.size())) {
            int best_b0 = m.bar_phase;
            double best_s = -std::numeric_limits<double>::infinity();
            const int look = 8;
            for (int b = m.bar_phase; b + total_beats + 1 < static_cast<int>(m.beats.size()) &&
                                      b + total_beats <= static_cast<int>(m.energy.size()); b += 4) {
                double win_sum = 0.0;
                for (int k = b; k < b + total_beats; ++k) win_sum += m.energy[k];
                const double mean = win_sum / static_cast<double>(std::max(1, total_beats));
                double before = mean;
                if (b >= look) {
                    double bs = 0.0;
                    for (int k = b - look; k < b; ++k) bs += m.energy[k];
                    before = bs / static_cast<double>(look);
                }
                const int after_end = std::min(static_cast<int>(m.energy.size()), b + look);
                double as = 0.0;
                for (int k = b; k < after_end; ++k) as += m.energy[k];
                const double after = as / static_cast<double>(std::max(1, after_end - b));
                const double sc = mean + 0.5 * std::max(0.0, after - before) - (b == m.bar_phase && b < 4 ? 0.05 : 0.0);
                if (sc > best_s) {
                    best_s = sc;
                    best_b0 = b;
                }
            }
            int at = best_b0;
            for (size_t i = 0; i < decision.shots.size(); ++i) {
                const int next = std::min(static_cast<int>(m.beats.size()) - 1, at + shot_beats[i]);
                if (next > at) {
                    decision.shots[i].duration = m.beats[next] - m.beats[at];
                    decision.shots[i].dissolve = (i > 0 && (at - best_b0) % 16 == 0);
                }
                at = next;
            }
            const double cut_len = m.beats[at] - m.beats[best_b0];
            const double tail = std::min(1.2, std::max(0.0, m.duration - m.beats[at]));
            decision.music = AutoEditMusic{m_asset, m.beats[best_b0], cut_len + tail, tail + 0.6};
            for (auto& sh : decision.shots) {
                if (sh.asset.has_audio) sh.gain_db = -16.0;
            }
        }
    } else {
        for (size_t i = 0; i < decision.shots.size(); ++i) {
            decision.shots[i].dissolve = (i > 0 && i % 4 == 0);
        }
    }

    for (auto& sh : decision.shots) {
        if (sh.asset.kind == MediaKind::Video && sh.asset.duration > 0.0) {
            // Avoid cutting mid-word when a cached transcript or sidecar subtitle exists for this asset.
            const std::string src_path = sh.asset.playable_path.value_or(sh.asset.path);
            const auto tr = get_or_create_transcript(src_path, false);
            if (tr.transcript.has_value() && !tr.transcript->empty()) {
                const double safe_in = snap_cut_avoid_speech_midword(sh.source_start, *tr.transcript, sh.asset.duration, 0.75);
                const double cand_out = safe_in + sh.duration;
                const double safe_out = snap_cut_avoid_speech_midword(cand_out, *tr.transcript, sh.asset.duration, 0.65);
                if (safe_out > safe_in + 0.45) {
                    sh.source_start = safe_in;
                    // Preserve beat grid when music is active; shift source_start to keep duration if needed.
                    if (!music.has_value()) {
                        sh.duration = safe_out - safe_in;
                    }
                } else {
                    sh.source_start = safe_in;
                }
            }
            sh.source_start = std::clamp(sh.source_start, 0.0, std::max(0.0, sh.asset.duration - sh.duration - 0.02));
        }
    }
    return decision;
}

double snap_cut_avoid_speech_midword(
    double target_sec,
    const Transcript& transcript,
    double clip_duration,
    double max_shift_sec
) {
    const double limit = std::max(0.0, clip_duration);
    const double t = std::clamp(target_sec, 0.0, limit > 0.0 ? limit : std::max(0.0, target_sec));
    if (transcript.empty() || max_shift_sec <= 0.0) return t;

    // 1. Check whether `t` falls inside an active spoken word or contiguous speech phrase (gap < 0.35s).
    bool inside_word = false;
    for (const auto& w : transcript.words) {
        if (t > w.start + 0.015 && t < w.end - 0.015) {
            inside_word = true;
            break;
        }
    }
    const auto spans = transcript.speech_spans(0.35);
    bool inside_span = false;
    for (const auto& sp : spans) {
        if (t > sp.first + 0.025 && t < sp.second - 0.025) {
            inside_span = true;
            break;
        }
    }
    if (!inside_word && !inside_span) return t;

    // 2. Collect safe candidate pause boundaries (prefer inter-sentence pauses over tight inter-word gaps).
    struct Candidate { double time; double priority_bonus; };
    std::vector<Candidate> cands;
    cands.push_back({0.0, 0.05});
    if (limit > 0.0) cands.push_back({limit, 0.05});

    for (size_t i = 0; i < spans.size(); ++i) {
        const double pre = std::max(0.0, spans[i].first - 0.04);
        const double post = (limit > 0.0) ? std::min(limit, spans[i].second + 0.04) : (spans[i].second + 0.04);
        cands.push_back({pre, 0.12});
        cands.push_back({post, 0.12});
        if (i + 1 < spans.size()) {
            const double gap = spans[i + 1].first - spans[i].second;
            if (gap >= 0.25) {
                cands.push_back({0.5 * (spans[i].second + spans[i + 1].first), 0.18});
            }
        }
    }
    // Also consider word boundaries if no sentence pause lies within max_shift_sec.
    for (size_t i = 0; i < transcript.words.size(); ++i) {
        const double wpre = std::max(0.0, transcript.words[i].start - 0.01);
        const double wpost = (limit > 0.0) ? std::min(limit, transcript.words[i].end + 0.01) : (transcript.words[i].end + 0.01);
        const bool gap_before = (i == 0) || (transcript.words[i].start - transcript.words[i - 1].end >= 0.05);
        const bool gap_after = (i + 1 >= transcript.words.size()) || (transcript.words[i + 1].start - transcript.words[i].end >= 0.05);
        if (gap_before) cands.push_back({wpre, 0.0});
        if (gap_after) cands.push_back({wpost, 0.0});
    }

    auto hits_word = [&](double x) -> bool {
        for (const auto& w : transcript.words) {
            if (x > w.start + 0.015 && x < w.end - 0.015) return true;
        }
        return false;
    };

    double best_t = t;
    double best_cost = 1e9;
    for (const auto& c : cands) {
        if (limit > 0.0 && (c.time < 0.0 || c.time > limit)) continue;
        const double dist = std::abs(c.time - t);
        if (dist > max_shift_sec + 1e-6) continue;
        if (hits_word(c.time)) continue;
        const double cost = dist - c.priority_bonus;
        if (cost < best_cost) {
            best_cost = cost;
            best_t = c.time;
        }
    }
    return best_t;
}

void apply_auto_edit_to_project(Project& project, const AutoEditDecision& decision) {
    project.sanitize();
    project.clips.clear();
    if (project.audio_tracks.size() < 2) {
        project.audio_tracks.push_back(Track::make(TrackKind::Audio));
    }
    const std::string v1 = project.video_tracks[0].id;
    const std::string a1 = project.audio_tracks[0].id;
    const std::string a2 = project.audio_tracks[1].id;

    double cursor = 0.0;
    for (const auto& sh : decision.shots) {
        const double dur = std::max(1.0 / std::max(1.0, project.fps), project.snap_frame(sh.duration));
        Clip v;
        v.id = generate_uuid();
        v.track_id = v1;
        v.kind = (sh.asset.kind == MediaKind::Image) ? ClipKind::Image : ClipKind::Video;
        v.asset_id = sh.asset.id;
        v.start = cursor;
        v.duration = dur;
        v.source_start = (sh.asset.kind == MediaKind::Image) ? 0.0 : sh.source_start;
        if (std::abs(sh.exposure) >= 0.05) {
            ColorGrade g;
            g.exposure = sh.exposure;
            v.grade = g;
        }
        if (sh.dissolve && cursor > 0.0) {
            v.transition_in = Transition{TransitionKind::Dissolve, std::min(0.4, dur * 0.4)};
        }

        if (sh.asset.kind == MediaKind::Video && sh.asset.has_audio) {
            const std::string link = generate_uuid();
            v.link_id = link;
            Clip a;
            a.id = generate_uuid();
            a.track_id = a1;
            a.kind = ClipKind::Audio;
            a.asset_id = sh.asset.id;
            a.start = cursor;
            a.duration = dur;
            a.source_start = sh.source_start;
            a.gain_db = sh.gain_db;
            a.link_id = link;
            project.clips.push_back(std::move(a));
        }
        project.clips.push_back(std::move(v));
        cursor = project.snap_frame(cursor + dur);
    }

    if (decision.music.has_value()) {
        Clip m;
        m.id = generate_uuid();
        m.track_id = a2;
        m.kind = ClipKind::Audio;
        m.asset_id = decision.music->asset.id;
        m.start = 0.0;
        m.duration = std::max(0.2, decision.music->duration);
        m.source_start = decision.music->source_start;
        m.fade_out = std::min(decision.music->fade_out, m.duration * 0.5);
        project.clips.push_back(std::move(m));
    }
    project.sanitize();
}

} // namespace openeditroom
