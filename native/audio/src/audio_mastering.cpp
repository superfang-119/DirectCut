#include "openeditroom/audio_mastering.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <numeric>

namespace openeditroom {

namespace {

constexpr double kMasterRate = 48000.0;
constexpr double kPiD = 3.14159265358979323846;

struct BiquadD {
    double b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0;
    double z1 = 0.0, z2 = 0.0;

    double run(double x) {
        const double y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        return y;
    }

    static BiquadD highpass(double freq_hz, double q, double sr = kMasterRate) {
        const double w = 2.0 * kPiD * freq_hz / sr;
        const double cw = std::cos(w);
        const double sw = std::sin(w);
        const double alpha = sw / (2.0 * q);
        const double a0 = 1.0 + alpha;
        BiquadD f;
        f.b0 = ((1.0 + cw) * 0.5) / a0;
        f.b1 = -(1.0 + cw) / a0;
        f.b2 = f.b0;
        f.a1 = (-2.0 * cw) / a0;
        f.a2 = (1.0 - alpha) / a0;
        return f;
    }

    static BiquadD peaking(double freq_hz, double bw_oct, double gain_db, double sr = kMasterRate) {
        const double A = std::pow(10.0, gain_db / 40.0);
        const double w = 2.0 * kPiD * freq_hz / sr;
        const double cw = std::cos(w);
        const double sw = std::sin(w);
        const double q = 1.0 / (2.0 * std::sinh(std::log(2.0) * 0.5 * bw_oct * (w / std::max(1e-6, sw))));
        const double alpha = sw / (2.0 * std::max(0.1, q));
        const double a0 = 1.0 + alpha / A;
        BiquadD f;
        f.b0 = (1.0 + alpha * A) / a0;
        f.b1 = (-2.0 * cw) / a0;
        f.b2 = (1.0 - alpha * A) / a0;
        f.a1 = (-2.0 * cw) / a0;
        f.a2 = (1.0 - alpha / A) / a0;
        return f;
    }

    static BiquadD highshelf(double freq_hz, double slope, double gain_db, double sr = kMasterRate) {
        const double A = std::pow(10.0, gain_db / 40.0);
        const double w = 2.0 * kPiD * freq_hz / sr;
        const double cw = std::cos(w);
        const double sw = std::sin(w);
        const double alpha = sw * 0.5 * std::sqrt(std::max(1e-6, (A + 1.0 / A) * (1.0 / slope - 1.0) + 2.0));
        const double two_sqrt_a_alpha = 2.0 * std::sqrt(A) * alpha;
        const double a0 = (A + 1.0) - (A - 1.0) * cw + two_sqrt_a_alpha;
        BiquadD f;
        f.b0 = (A * ((A + 1.0) + (A - 1.0) * cw + two_sqrt_a_alpha)) / a0;
        f.b1 = (-2.0 * A * ((A - 1.0) + (A + 1.0) * cw)) / a0;
        f.b2 = (A * ((A + 1.0) + (A - 1.0) * cw - two_sqrt_a_alpha)) / a0;
        f.a1 = (2.0 * ((A - 1.0) - (A + 1.0) * cw)) / a0;
        f.a2 = ((A + 1.0) - (A - 1.0) * cw - two_sqrt_a_alpha) / a0;
        return f;
    }
};

const std::array<std::array<float, TruePeakDetector::kTaps>, 3>& true_peak_phases() {
    static const auto table = [] {
        std::array<std::array<float, TruePeakDetector::kTaps>, 3> out{};
        constexpr double ps[3] = {0.25, 0.50, 0.75};
        constexpr int half = static_cast<int>(TruePeakDetector::kHalf);
        for (size_t pi = 0; pi < 3; ++pi) {
            double coeffs[TruePeakDetector::kTaps]{};
            double sum = 0.0;
            for (int idx = 0; idx < static_cast<int>(TruePeakDetector::kTaps); ++idx) {
                const int j = -(half - 1) + idx;
                const double x = ps[pi] - static_cast<double>(j);
                const double sinc = (std::abs(x) < 1e-12) ? 1.0 : std::sin(kPiD * x) / (kPiD * x);
                const double w = 0.5 + 0.5 * std::cos(kPiD * x / (static_cast<double>(half) + 0.5));
                coeffs[idx] = sinc * w;
                sum += coeffs[idx];
            }
            for (size_t idx = 0; idx < TruePeakDetector::kTaps; ++idx) {
                out[pi][idx] = static_cast<float>(coeffs[idx] / sum);
            }
        }
        return out;
    }();
    return table;
}

double power_to_lufs(double power) {
    return -0.691 + 10.0 * std::log10(std::max(power, 1e-12));
}

double linear_to_db(double v) {
    return v > 1e-12 ? 20.0 * std::log10(v) : -120.0;
}

// Self-contained radix-2 FFT / IFFT (power-of-two size, zero external dependencies).
void fft_radix2(std::vector<std::complex<double>>& a, bool inverse) {
    const size_t n = a.size();
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    for (size_t len = 2; len <= n; len <<= 1) {
        const double ang = 2.0 * kPiD / static_cast<double>(len) * (inverse ? 1.0 : -1.0);
        const std::complex<double> wlen(std::cos(ang), std::sin(ang));
        for (size_t i = 0; i < n; i += len) {
            std::complex<double> w(1.0, 0.0);
            const size_t half = len >> 1;
            for (size_t j = 0; j < half; ++j) {
                const auto u = a[i + j];
                const auto v = a[i + j + half] * w;
                a[i + j] = u + v;
                a[i + j + half] = u - v;
                w *= wlen;
            }
        }
    }
    if (inverse) {
        const double inv_n = 1.0 / static_cast<double>(n);
        for (auto& x : a) x *= inv_n;
    }
}

void scale_and_limit_inplace(std::vector<float>& pcm, double gain_db, double ceiling_dbtp = -1.0) {
    const float g = static_cast<float>(std::pow(10.0, gain_db / 20.0));
    if (std::abs(gain_db) > 1e-6) {
        for (float& s : pcm) s *= g;
    }
    apply_true_peak_limiter_inplace(pcm, ceiling_dbtp);
}

// Measures sample lag of `voice` relative to `original` using 2nd-difference cross-correlation.
int estimate_offset_frames(const std::vector<float>& original, const std::vector<float>& voice) {
    const size_t total = std::min(original.size(), voice.size()) / 2;
    const size_t reach = static_cast<size_t>(kMasterRate * 0.05); // +/- 50ms search
    const size_t span = std::min(total, static_cast<size_t>(kMasterRate * 4.0));
    if (span <= reach * 4 || total <= reach * 2 + 16) return 0;

    const size_t start = std::max(reach, total / 2 - span / 2);
    const size_t avail_span = std::min(span, total - start - reach);
    if (avail_span < 1024) return 0;

    auto extract_detail = [](const std::vector<float>& src, size_t from, size_t count) {
        std::vector<float> d(count, 0.0f);
        for (size_t i = 0; i < count; ++i) {
            d[i] = 0.5f * (src[(from + i) * 2] + src[(from + i) * 2 + 1]);
        }
        for (int pass = 0; pass < 2; ++pass) {
            for (size_t i = count - 1; i > 0; --i) d[i] -= d[i - 1];
            d[0] = 0.0f;
        }
        return d;
    };

    const auto orig = extract_detail(original, start, avail_span);
    const auto cand = extract_detail(voice, start - reach, avail_span + 2 * reach);

    // Coarse-to-fine search for speed (step 8 then refine +/- 16 around best).
    double best_score = 0.0;
    int best_lag = 0;
    const int max_lag = static_cast<int>(reach);
    for (int lag = -max_lag; lag <= max_lag; lag += 8) {
        const size_t base = static_cast<size_t>(lag + max_lag);
        double acc = 0.0;
        for (size_t i = 0; i < avail_span; i += 2) {
            acc += static_cast<double>(orig[i]) * static_cast<double>(cand[base + i]);
        }
        if (acc > best_score) {
            best_score = acc;
            best_lag = lag;
        }
    }
    const int lo = std::max(-max_lag, best_lag - 16);
    const int hi = std::min(max_lag, best_lag + 16);
    for (int lag = lo; lag <= hi; ++lag) {
        const size_t base = static_cast<size_t>(lag + max_lag);
        double acc = 0.0;
        for (size_t i = 0; i < avail_span; ++i) {
            acc += static_cast<double>(orig[i]) * static_cast<double>(cand[base + i]);
        }
        if (acc > best_score) {
            best_score = acc;
            best_lag = lag;
        }
    }
    return best_score > 1e-6 ? best_lag : 0;
}

std::vector<float> shift_stereo_frames(const std::vector<float>& input, int frames_earlier) {
    if (frames_earlier == 0 || input.empty()) return input;
    const size_t total = input.size() / 2;
    std::vector<float> out(input.size(), 0.0f);
    for (size_t i = 0; i < total; ++i) {
        const int64_t src = static_cast<int64_t>(i) + static_cast<int64_t>(frames_earlier);
        if (src >= 0 && src < static_cast<int64_t>(total)) {
            out[i * 2] = input[static_cast<size_t>(src) * 2];
            out[i * 2 + 1] = input[static_cast<size_t>(src) * 2 + 1];
        }
    }
    return out;
}

// Native cross-platform STFT Wiener spectral-subtraction voice separator.
// Preserves speech formants (110Hz..5.5kHz) with adaptive minimum-statistics noise floor tracking.
std::vector<float> native_spectral_voice_isolation(const std::vector<float>& input) {
    const size_t total_frames = input.size() / 2;
    if (total_frames < 64) return input;

    constexpr size_t kN = 1024;
    constexpr size_t kHop = 256;
    constexpr size_t kBins = kN / 2 + 1;

    std::vector<double> win(kN, 0.0);
    for (size_t i = 0; i < kN; ++i) {
        win[i] = 0.5 - 0.5 * std::cos(2.0 * kPiD * static_cast<double>(i) / static_cast<double>(kN));
    }

    // Pass 1: Collect frame-by-frame power spectra to estimate stationary noise floor per bin (15th percentile).
    const size_t num_frames = (total_frames + kHop - 1) / kHop;
    std::vector<std::vector<float>> bin_mags(kBins);
    for (size_t b = 0; b < kBins; ++b) bin_mags[b].reserve(num_frames);

    std::vector<std::complex<double>> spec(kN);
    for (size_t f = 0; f < num_frames; ++f) {
        const size_t pos = f * kHop;
        for (size_t i = 0; i < kN; ++i) {
            const size_t idx = pos + i;
            const double m = (idx < total_frames)
                ? 0.5 * (static_cast<double>(input[idx * 2]) + static_cast<double>(input[idx * 2 + 1]))
                : 0.0;
            spec[i] = std::complex<double>(m * win[i], 0.0);
        }
        fft_radix2(spec, false);
        for (size_t b = 0; b < kBins; ++b) {
            const double p = spec[b].real() * spec[b].real() + spec[b].imag() * spec[b].imag();
            bin_mags[b].push_back(static_cast<float>(p));
        }
    }

    // Estimate stationary noise floor per bin from quietest 15% of frames (robust against continuous speech).
    std::vector<double> noise_floor(kBins, 1e-12);
    for (size_t b = 0; b < kBins; ++b) {
        auto& v = bin_mags[b];
        if (v.empty()) continue;
        const size_t pct_idx = std::min(v.size() - 1, std::max<size_t>(0, v.size() * 15 / 100));
        std::nth_element(v.begin(), v.begin() + pct_idx, v.end());
        noise_floor[b] = std::max(1e-12, static_cast<double>(v[pct_idx]) * 1.45);
    }

    // Pass 2: Apply smooth Wiener + speech-band harmonic gain mask independently per stereo channel (COLA overlap-add).
    std::vector<double> out_l(total_frames + kN, 0.0);
    std::vector<double> out_r(total_frames + kN, 0.0);
    std::vector<double> norm(total_frames + kN, 0.0);

    std::vector<double> prev_gain(kBins, 0.2);
    std::vector<std::complex<double>> spec_l(kN), spec_r(kN);
    const double hz_per_bin = kMasterRate / static_cast<double>(kN);

    for (size_t f = 0; f < num_frames; ++f) {
        const size_t pos = f * kHop;
        for (size_t i = 0; i < kN; ++i) {
            const size_t idx = pos + i;
            const double lv = (idx < total_frames) ? static_cast<double>(input[idx * 2]) : 0.0;
            const double rv = (idx < total_frames) ? static_cast<double>(input[idx * 2 + 1]) : 0.0;
            spec_l[i] = std::complex<double>(lv * win[i], 0.0);
            spec_r[i] = std::complex<double>(rv * win[i], 0.0);
        }
        fft_radix2(spec_l, false);
        fft_radix2(spec_r, false);

        for (size_t b = 0; b < kBins; ++b) {
            const double freq = static_cast<double>(b) * hz_per_bin;
            const double pl = spec_l[b].real() * spec_l[b].real() + spec_l[b].imag() * spec_l[b].imag();
            const double pr = spec_r[b].real() * spec_r[b].real() + spec_r[b].imag() * spec_r[b].imag();
            const double p_mid = 0.5 * (pl + pr);

            // Speech band prior: strong attenuation of sub-90Hz rumble & >9.5kHz hiss (air recovered in Stage 6).
            double band_prior = 1.0;
            if (freq < 90.0) {
                band_prior = std::clamp((freq / 90.0) * 0.25, 0.02, 0.25);
            } else if (freq > 8500.0) {
                band_prior = std::clamp(1.0 - (freq - 8500.0) / 5000.0, 0.05, 1.0);
            }

            // A-posteriori SNR -> over-subtracted Wiener gain.
            const double snr = p_mid / std::max(1e-12, noise_floor[b]);
            const double xi = std::max(0.0, snr - 1.35);
            const double raw_g = (xi / (xi + 1.0)) * band_prior;
            const double g = std::clamp(0.65 * raw_g + 0.35 * prev_gain[b], 0.03, 1.0);
            prev_gain[b] = g;

            spec_l[b] *= g;
            spec_r[b] *= g;
            if (b > 0 && b < kN / 2) {
                spec_l[kN - b] = std::conj(spec_l[b]);
                spec_r[kN - b] = std::conj(spec_r[b]);
            }
        }

        fft_radix2(spec_l, true);
        fft_radix2(spec_r, true);

        for (size_t i = 0; i < kN; ++i) {
            const double w = win[i];
            out_l[pos + i] += spec_l[i].real() * w;
            out_r[pos + i] += spec_r[i].real() * w;
            norm[pos + i] += w * w;
        }
    }

    std::vector<float> out(input.size(), 0.0f);
    for (size_t i = 0; i < total_frames; ++i) {
        const double inv = (norm[i] > 1e-6) ? (1.0 / norm[i]) : 1.0;
        out[i * 2] = static_cast<float>(out_l[i] * inv);
        out[i * 2 + 1] = static_cast<float>(out_r[i] * inv);
    }
    return out;
}

// Compute 7-octave vocal spectral balance relative to 1kHz (matches AudioEnhancer.swift `bandCentres`).
std::array<double, 7> analyze_voice_7bands(const std::vector<float>& voice) {
    static constexpr double kCentres[7] = {125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0};
    constexpr size_t kN = 4096;
    const size_t total = voice.size() / 2;
    std::array<double, 7> energy{};
    if (total < kN) return energy;

    std::vector<double> win(kN);
    for (size_t i = 0; i < kN; ++i) win[i] = 0.5 - 0.5 * std::cos(2.0 * kPiD * static_cast<double>(i) / static_cast<double>(kN));

    std::vector<std::complex<double>> spec(kN);
    const double hz = kMasterRate / static_cast<double>(kN);
    for (size_t pos = 0; pos + kN <= total; pos += kN) {
        double pwr = 0.0;
        for (size_t i = 0; i < kN; ++i) {
            const double m = 0.5 * (static_cast<double>(voice[(pos + i) * 2]) + static_cast<double>(voice[(pos + i) * 2 + 1]));
            pwr += m * m;
            spec[i] = std::complex<double>(m * win[i], 0.0);
        }
        if (pwr / static_cast<double>(kN) <= 1e-5) continue;
        fft_radix2(spec, false);
        for (size_t k = 0; k < 7; ++k) {
            const size_t lo = std::max<size_t>(1, static_cast<size_t>(kCentres[k] / 1.414 / hz));
            const size_t hi = std::min<size_t>(kN / 2 - 1, static_cast<size_t>(kCentres[k] * 1.414 / hz));
            double e = 0.0;
            for (size_t b = lo; b <= hi; ++b) {
                e += spec[b].real() * spec[b].real() + spec[b].imag() * spec[b].imag();
            }
            energy[k] += e;
        }
    }

    const double ref = energy[3] > 0.0 ? energy[3] : 1.0;
    std::array<double, 7> rel{};
    for (size_t k = 0; k < 7; ++k) {
        rel[k] = energy[k] > 0.0 ? 10.0 * std::log10(energy[k] / ref) : 0.0;
    }
    return rel;
}

// 6-band studio vocal EQ + gentle dynamics (matches AudioEnhancer.swift `equalizer` & `dynamics`).
void apply_studio_vocal_polish_inplace(std::vector<float>& pcm, const std::array<double, 7>& voice_bands, double voice_lufs) {
    static constexpr double kStudioVoice[7] = {-1.0, 3.0, 3.0, 0.0, -3.0, -5.0, -11.0};
    // Average brightness excess across 2kHz, 4kHz, 8kHz (indices 4, 5, 6).
    double bright_sum = 0.0;
    for (size_t k = 4; k < 7; ++k) bright_sum += (voice_bands[k] - kStudioVoice[k]);
    const double ease_db = std::clamp((bright_sum / 3.0) * 0.25, 0.0, 3.0);

    std::vector<BiquadD> eq_l = {
        BiquadD::highpass(100.0, 0.7071),
        BiquadD::peaking(500.0, 1.0, 2.5),
        BiquadD::peaking(1400.0, 1.2, 5.5),
        BiquadD::peaking(3200.0, 1.0, 4.0),
        BiquadD::highshelf(7000.0, 0.9, 4.0)
    };
    if (ease_db >= 0.1) {
        eq_l.push_back(BiquadD::highshelf(4000.0, 0.9, -ease_db));
    }
    std::vector<BiquadD> eq_r = eq_l;

    // Dynamics processor parameters matching AudioEnhancer.swift:
    // Compressor above (lufs + 6 dB), soft ratio ~2.5:1; downward expander below (lufs - 24 dB), ratio 2:1.
    const double comp_thresh = std::clamp(voice_lufs + 6.0, -40.0, 0.0);
    const double exp_thresh = std::clamp(voice_lufs - 24.0, -80.0, -15.0);
    const double atk = std::exp(-1.0 / (0.004 * kMasterRate));
    const double rel = std::exp(-1.0 / (0.120 * kMasterRate));
    double env = 1e-6;

    const size_t total = pcm.size() / 2;
    for (size_t i = 0; i < total; ++i) {
        double l = static_cast<double>(pcm[i * 2]);
        double r = static_cast<double>(pcm[i * 2 + 1]);
        for (size_t b = 0; b < eq_l.size(); ++b) {
            l = eq_l[b].run(l);
            r = eq_r[b].run(r);
        }
        const double det = std::max(std::abs(l), std::abs(r));
        env = (det > env) ? (det + (env - det) * atk) : (det + (env - det) * rel);
        const double env_db = 20.0 * std::log10(env + 1e-9);

        double gain_db = 0.0;
        if (env_db > comp_thresh) {
            // Soft compression (2.5:1)
            gain_db = -(env_db - comp_thresh) * 0.6;
        } else if (env_db < exp_thresh) {
            // Gentle downward expansion (2:1, clamped at -18 dB to avoid choppy gating)
            gain_db = std::max(-18.0, (env_db - exp_thresh) * 0.5);
        }
        const double g = std::pow(10.0, gain_db / 20.0);
        pcm[i * 2] = static_cast<float>(l * g);
        pcm[i * 2 + 1] = static_cast<float>(r * g);
    }
}

// High-frequency (>10.5kHz) breath/air recovery gated by pause hiss floor (matches AudioEnhancer.swift `addAir`).
void add_gated_air_inplace(
    std::vector<float>& polished,
    const std::vector<float>& original,
    const std::vector<float>& isolated,
    double voice_lufs
) {
    const size_t total = std::min({polished.size(), original.size(), isolated.size()}) / 2;
    if (total < 4800) return;

    // 1. Measure pause hiss floor above 10.5kHz over quietest 15% of 50ms voice windows.
    BiquadD hp1 = BiquadD::highpass(10500.0, 0.7071);
    BiquadD hp2 = BiquadD::highpass(10500.0, 0.7071);
    const size_t win = static_cast<size_t>(kMasterRate * 0.05);
    std::vector<std::pair<double, double>> stretches;
    stretches.reserve(total / win + 1);
    double v_pwr = 0.0, a_pwr = 0.0;
    size_t filled = 0;
    for (size_t i = 0; i < total; ++i) {
        const double xm = 0.5 * (static_cast<double>(original[i * 2]) + static_cast<double>(original[i * 2 + 1]));
        const double y = hp2.run(hp1.run(xm));
        const double sm = 0.5 * (static_cast<double>(isolated[i * 2]) + static_cast<double>(isolated[i * 2 + 1]));
        v_pwr += sm * sm;
        a_pwr += y * y;
        if (++filled == win) {
            stretches.emplace_back(v_pwr / static_cast<double>(win), a_pwr / static_cast<double>(win));
            v_pwr = 0.0;
            a_pwr = 0.0;
            filled = 0;
        }
    }
    double hiss = 1e-12;
    if (!stretches.empty()) {
        std::sort(stretches.begin(), stretches.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
        const size_t k = std::max<size_t>(1, stretches.size() * 15 / 100);
        double sum = 0.0;
        for (size_t i = 0; i < k; ++i) sum += stretches[i].second;
        hiss = std::max(1e-14, sum / static_cast<double>(k));
    }

    // 2. Add back gated air per channel when voice is active and air exceeds hiss floor.
    BiquadD hpl1 = BiquadD::highpass(10500.0, 0.7071);
    BiquadD hpl2 = BiquadD::highpass(10500.0, 0.7071);
    BiquadD hpr1 = BiquadD::highpass(10500.0, 0.7071);
    BiquadD hpr2 = BiquadD::highpass(10500.0, 0.7071);
    const double atk = std::exp(-1.0 / (0.005 * kMasterRate));
    const double rel = std::exp(-1.0 / (0.080 * kMasterRate));
    const double smooth = std::exp(-1.0 / (0.050 * kMasterRate));
    const double floor_db = voice_lufs - 25.0;

    double follow = 0.0;
    double air_pwr = 0.0;
    for (size_t i = 0; i < total; ++i) {
        const double speak = std::max(std::abs(static_cast<double>(isolated[i * 2])),
                                      std::abs(static_cast<double>(isolated[i * 2 + 1])));
        follow = (speak > follow) ? (speak + (follow - speak) * atk) : (speak + (follow - speak) * rel);
        const double db = 20.0 * std::log10(follow + 1e-9);
        const double gate = std::clamp((db - floor_db) / 10.0, 0.0, 1.0);

        const double air_l = hpl2.run(hpl1.run(static_cast<double>(original[i * 2])));
        const double air_r = hpr2.run(hpr1.run(static_cast<double>(original[i * 2 + 1])));
        const double inst_pwr = 0.5 * (air_l * air_l + air_r * air_r);
        air_pwr = inst_pwr + (air_pwr - inst_pwr) * smooth;

        const double clean = std::clamp((air_pwr / hiss - 1.0) / 3.0, 0.0, 1.0);
        const float open = static_cast<float>(gate * clean);
        polished[i * 2] += static_cast<float>(air_l) * open;
        polished[i * 2 + 1] += static_cast<float>(air_r) * open;
    }
}

} // namespace

// ============================================================================
// TruePeakDetector
// ============================================================================

TruePeakDetector::TruePeakDetector() {
    reset();
}

void TruePeakDetector::reset() {
    for (size_t i = 0; i < kTaps; ++i) {
        left_[i] = 0.0f;
        right_[i] = 0.0f;
    }
    head_ = 0;
}

float TruePeakDetector::push(float l, float r) {
    left_[head_] = l;
    right_[head_] = r;
    head_ = (head_ + 1) % kTaps;

    const size_t at = (head_ + kHalf - 1) % kTaps;
    float peak = std::max(std::abs(left_[at]), std::abs(right_[at]));

    const auto& phases = true_peak_phases();
    for (size_t p = 0; p < 3; ++p) {
        float a = 0.0f, b = 0.0f;
        for (size_t j = 0; j < kTaps; ++j) {
            const size_t k = (head_ + j) % kTaps;
            a += phases[p][j] * left_[k];
            b += phases[p][j] * right_[k];
        }
        peak = std::max({peak, std::abs(a), std::abs(b)});
    }
    return peak;
}

// ============================================================================
// PeakLimiter
// ============================================================================

PeakLimiter::PeakLimiter(double ceiling_db) {
    ceiling_ = static_cast<float>(std::pow(10.0, ceiling_db / 20.0));
    release_ = std::exp(-1.0 / (0.08 * kMasterRate));
    const size_t total = TruePeakDetector::kHalf + kAhead;
    delay_l_.assign(total, 0.0f);
    delay_r_.assign(total, 0.0f);
    held_.assign(kAhead, 1.0);
    held_sum_ = static_cast<double>(kAhead);
}

void PeakLimiter::step(float l, float r, float& out_l, float& out_r) {
    const float peak = detector_.push(l, r);
    const float allowed = (peak > ceiling_ && peak > 1e-9f) ? (ceiling_ / peak) : 1.0f;

    while (!window_.empty() && window_.back().second >= allowed) {
        window_.pop_back();
    }
    window_.emplace_back(frame_index_, allowed);
    const int64_t expire = frame_index_ - static_cast<int64_t>(kAhead + 1);
    while (!window_.empty() && window_.front().first <= expire) {
        window_.pop_front();
    }
    ++frame_index_;

    const double low = window_.empty() ? 1.0 : static_cast<double>(window_.front().second);
    held_sum_ += low - held_[held_head_];
    held_[held_head_] = low;
    held_head_ = (held_head_ + 1) % held_.size();
    const double target = std::min(1.0, std::max(0.0, held_sum_ / static_cast<double>(held_.size())));

    gain_ = (target < gain_) ? target : (target - (target - gain_) * release_);

    const float dl = delay_l_[delay_head_];
    const float dr = delay_r_[delay_head_];
    delay_l_[delay_head_] = l;
    delay_r_[delay_head_] = r;
    delay_head_ = (delay_head_ + 1) % delay_l_.size();

    const float g = static_cast<float>(gain_);
    out_l = std::clamp(dl * g, -ceiling_, ceiling_);
    out_r = std::clamp(dr * g, -ceiling_, ceiling_);
}

void PeakLimiter::process_inplace(float* interleaved_stereo, size_t frame_count) {
    for (size_t i = 0; i < frame_count; ++i) {
        float ol = 0.0f, or_ = 0.0f;
        step(interleaved_stereo[i * 2], interleaved_stereo[i * 2 + 1], ol, or_);
        interleaved_stereo[i * 2] = ol;
        interleaved_stereo[i * 2 + 1] = or_;
    }
}

std::vector<float> PeakLimiter::flush() {
    std::vector<float> tail(latency() * 2, 0.0f);
    process_inplace(tail.data(), latency());
    return tail;
}

void apply_true_peak_limiter_inplace(std::vector<float>& interleaved_48k_stereo, double ceiling_dbtp) {
    const size_t total_frames = interleaved_48k_stereo.size() / 2;
    if (total_frames == 0) return;

    PeakLimiter limiter(ceiling_dbtp);
    const size_t lat = limiter.latency();
    std::vector<float> work = interleaved_48k_stereo;
    limiter.process_inplace(work.data(), total_frames);
    const auto tail = limiter.flush();

    // Strip leading `lat` latency frames and append `tail` so total frame count & phase stay exact.
    size_t write_idx = 0;
    for (size_t i = lat; i < total_frames && write_idx < total_frames; ++i, ++write_idx) {
        interleaved_48k_stereo[write_idx * 2] = work[i * 2];
        interleaved_48k_stereo[write_idx * 2 + 1] = work[i * 2 + 1];
    }
    const size_t tail_skip = (lat > total_frames) ? (lat - total_frames) : 0;
    const size_t tail_frames = tail.size() / 2;
    for (size_t i = tail_skip; i < tail_frames && write_idx < total_frames; ++i, ++write_idx) {
        interleaved_48k_stereo[write_idx * 2] = tail[i * 2];
        interleaved_48k_stereo[write_idx * 2 + 1] = tail[i * 2 + 1];
    }
}

// ============================================================================
// ITU-R BS.1770-4 K-weighted Integrated Loudness Meter
// ============================================================================

LoudnessResult measure_loudness_bs1770(const float* interleaved_48k_stereo, size_t frame_count) {
    LoudnessResult res;
    if (!interleaved_48k_stereo || frame_count == 0) return res;

    // Exact 48 kHz K-weighting stages (ITU-R BS.1770-4 / Editroom Loudness.swift).
    auto make_k_filters = []() -> std::array<BiquadD, 2> {
        BiquadD shelf;
        shelf.b0 = 1.53512485958697;
        shelf.b1 = -2.69169618940638;
        shelf.b2 = 1.19839281085285;
        shelf.a1 = -1.69065929318241;
        shelf.a2 = 0.73248077421585;

        BiquadD hp;
        hp.b0 = 1.0;
        hp.b1 = -2.0;
        hp.b2 = 1.0;
        hp.a1 = -1.99004745483398;
        hp.a2 = 0.99007225036621;
        return {shelf, hp};
    };

    auto left = make_k_filters();
    auto right = make_k_filters();
    TruePeakDetector detector;

    constexpr size_t kStep = 4800; // 100ms @ 48kHz; 4 steps = 400ms block with 75% overlap
    std::vector<double> steps;
    steps.reserve(frame_count / kStep + 2);

    double acc = 0.0;
    size_t count = 0;
    float sample_peak = 0.0f;
    float true_peak = 0.0f;

    for (size_t i = 0; i < frame_count; ++i) {
        const float l = interleaved_48k_stereo[i * 2];
        const float r = interleaved_48k_stereo[i * 2 + 1];
        sample_peak = std::max({sample_peak, std::abs(l), std::abs(r)});
        true_peak = std::max(true_peak, detector.push(l, r));

        const double x = left[1].run(left[0].run(static_cast<double>(l)));
        const double y = right[1].run(right[0].run(static_cast<double>(r)));
        acc += x * x + y * y;
        if (++count == kStep) {
            steps.push_back(acc / static_cast<double>(kStep));
            acc = 0.0;
            count = 0;
        }
    }
    // Flush detector tail for final inter-sample peaks.
    for (size_t i = 0; i < TruePeakDetector::kHalf; ++i) {
        true_peak = std::max(true_peak, detector.push(0.0f, 0.0f));
    }

    res.sample_peak_db = linear_to_db(static_cast<double>(sample_peak));
    res.true_peak_dbtp = linear_to_db(static_cast<double>(std::max(true_peak, sample_peak)));

    if (steps.size() < 4) {
        // Fallback for very short clips (<400ms): measure overall K-weighted power if audible.
        if (count > 0 || !steps.empty()) {
            double total_p = 0.0;
            for (double s : steps) total_p += s * static_cast<double>(kStep);
            total_p += acc;
            const double mean_p = total_p / static_cast<double>(frame_count);
            const double lu = power_to_lufs(mean_p);
            if (lu > -70.0) {
                res.valid = true;
                res.lufs = lu;
            }
        }
        return res;
    }

    std::vector<double> blocks;
    blocks.reserve(steps.size() - 3);
    for (size_t k = 0; k + 3 < steps.size(); ++k) {
        blocks.push_back(0.25 * (steps[k] + steps[k + 1] + steps[k + 2] + steps[k + 3]));
    }

    // Gate 1: Absolute threshold (-70 LUFS).
    std::vector<double> absolute;
    absolute.reserve(blocks.size());
    double abs_sum = 0.0;
    for (double b : blocks) {
        if (power_to_lufs(b) > -70.0) {
            absolute.push_back(b);
            abs_sum += b;
        }
    }
    if (absolute.empty()) return res;

    // Gate 2: Relative threshold (ungated average - 10 LU).
    const double rel_gate = power_to_lufs(abs_sum / static_cast<double>(absolute.size())) - 10.0;
    double gated_sum = 0.0;
    size_t gated_cnt = 0;
    for (double b : absolute) {
        if (power_to_lufs(b) > rel_gate) {
            gated_sum += b;
            ++gated_cnt;
        }
    }
    if (gated_cnt == 0) return res;

    res.valid = true;
    res.lufs = power_to_lufs(gated_sum / static_cast<double>(gated_cnt));
    return res;
}

// ============================================================================
// 4-Pass Iterative Loudness Normalization + True-Peak Brickwall Limiter
// ============================================================================

LoudnessResult normalize_loudness_lufs(
    std::vector<float>& interleaved_48k_stereo,
    double target_lufs,
    double ceiling_dbtp
) {
    const size_t total_frames = interleaved_48k_stereo.size() / 2;
    LoudnessResult initial = measure_loudness_bs1770(interleaved_48k_stereo.data(), total_frames);
    if (!initial.valid || total_frames == 0) {
        return initial;
    }

    const std::vector<float> source = interleaved_48k_stereo;
    std::vector<float> best_buf = source;
    LoudnessResult best_res = initial;

    double gain_db = std::clamp(target_lufs - initial.lufs, -30.0, 30.0);
    for (int iter = 0; iter < 4; ++iter) {
        std::vector<float> trial = source;
        scale_and_limit_inplace(trial, gain_db, ceiling_dbtp);
        const LoudnessResult m = measure_loudness_bs1770(trial.data(), total_frames);
        best_buf = std::move(trial);
        best_res = m;
        if (!m.valid) break;
        const double err = target_lufs - m.lufs;
        if (std::abs(err) <= 0.12) break;
        const double next_gain = std::clamp(gain_db + err, -30.0, 30.0);
        if (std::abs(next_gain - gain_db) < 0.05) break;
        gain_db = next_gain;
    }

    interleaved_48k_stereo = std::move(best_buf);
    return best_res;
}

// ============================================================================
// 7-Stage Voice Isolation & Studio Vocal Polish
// ============================================================================

VoiceIsolationStems build_voice_isolation_stems(const std::vector<float>& original_48k_stereo) {
    VoiceIsolationStems out;
    const size_t total_frames = original_48k_stereo.size() / 2;
    if (total_frames == 0) return out;

    // Stage 1: Voice isolation (native STFT Wiener spectral separator; external DeepFilterNet3 hook reserved).
    std::vector<float> unaligned = native_spectral_voice_isolation(original_48k_stereo);

    // Stage 2: 2nd-difference cross-correlation latency alignment.
    const int lag = estimate_offset_frames(original_48k_stereo, unaligned);
    const std::vector<float> isolated = shift_stereo_frames(unaligned, lag);

    // Stage 3: Residual background stem (`rest = original - isolated`) & 7-band vocal tone profiling.
    out.rest.resize(original_48k_stereo.size(), 0.0f);
    for (size_t i = 0; i < original_48k_stereo.size(); ++i) {
        out.rest[i] = original_48k_stereo[i] - isolated[i];
    }
    const auto bands = analyze_voice_7bands(isolated);

    // Stage 4: Loudness measurement & pre-leveling to original loudness.
    const auto iso_lu = measure_loudness_bs1770(isolated.data(), total_frames);
    if (!iso_lu.valid) {
        out.voice = isolated;
        return out;
    }
    const auto orig_lu = measure_loudness_bs1770(original_48k_stereo.data(), total_frames);
    const double target_lu = orig_lu.valid ? orig_lu.lufs : iso_lu.lufs;

    std::vector<float> polished = isolated;
    scale_and_limit_inplace(polished, std::clamp(target_lu - iso_lu.lufs, -18.0, 18.0), -1.0);

    // Stage 5: 6-band studio vocal EQ + gentle dynamics processor.
    apply_studio_vocal_polish_inplace(polished, bands, iso_lu.lufs);

    // Stage 6: Gated high-frequency air recovery (>10.5kHz above pause hiss floor).
    add_gated_air_inplace(polished, original_48k_stereo, isolated, iso_lu.lufs);

    // Stage 7: Final loudness calibration + -1.0 dBTP true-peak brickwall limiter.
    const auto post_lu = measure_loudness_bs1770(polished.data(), total_frames);
    if (post_lu.valid) {
        scale_and_limit_inplace(polished, std::clamp(target_lu - post_lu.lufs, -18.0, 18.0), -1.0);
    } else {
        apply_true_peak_limiter_inplace(polished, -1.0);
    }

    out.voice = std::move(polished);
    return out;
}

std::vector<float> mix_voice_isolation_stems(const VoiceIsolationStems& stems, double amount_0_100) {
    const size_t n = std::min(stems.voice.size(), stems.rest.size());
    std::vector<float> out(n, 0.0f);
    const float wet = static_cast<float>(std::clamp(amount_0_100 / 100.0, 0.0, 1.0));
    const float bg_gain = 1.0f - wet;
    for (size_t i = 0; i < n; ++i) {
        out[i] = std::clamp(stems.voice[i] + stems.rest[i] * bg_gain, -1.0f, 1.0f);
    }
    return out;
}

std::vector<float> process_voice_isolation(const std::vector<float>& original_48k_stereo, double amount_0_100) {
    if (amount_0_100 <= 0.5 || original_48k_stereo.empty()) return original_48k_stereo;
    const auto stems = build_voice_isolation_stems(original_48k_stereo);
    return mix_voice_isolation_stems(stems, amount_0_100);
}

} // namespace openeditroom
