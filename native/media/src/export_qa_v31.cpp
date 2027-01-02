// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/export_qa_v31.hpp"
#include "directcut/room_io.hpp"
#include "directcut/text_renderer.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

namespace {

inline double luma_u8(uint8_t r, uint8_t g, uint8_t b) {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

double rms_window_dbfs(const std::vector<float>& stereo, size_t f0, size_t f1) {
    if (f1 <= f0 || stereo.empty()) return -96.0;
    const size_t total = stereo.size() / 2u;
    f0 = std::min(f0, total);
    f1 = std::min(f1, total);
    if (f1 <= f0) return -96.0;
    double sq = 0.0;
    for (size_t i = f0; i < f1; ++i) {
        const double m = 0.5 * (static_cast<double>(stereo[i * 2u]) + static_cast<double>(stereo[i * 2u + 1u]));
        sq += m * m;
    }
    const double rms = std::sqrt(sq / static_cast<double>(f1 - f0));
    if (rms < 1e-6) return -96.0;
    return std::max(-96.0, 20.0 * std::log10(rms));
}

void blit_fit_cell(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    uint32_t ox, uint32_t oy, uint32_t cw, uint32_t ch,
    const uint8_t* src, uint32_t sw, uint32_t sh
) {
    if (!src || sw == 0 || sh == 0 || cw == 0 || ch == 0) return;
    for (uint32_t y = 0; y < ch && (oy + y) < dh; ++y) {
        const uint32_t sy = std::min(sh - 1u, static_cast<uint32_t>((static_cast<uint64_t>(y) * sh) / ch));
        const uint8_t* srow = src + static_cast<size_t>(sy) * sw * 4u;
        uint8_t* drow = dst.data() + (static_cast<size_t>(oy + y) * dw + ox) * 4u;
        for (uint32_t x = 0; x < cw && (ox + x) < dw; ++x) {
            const uint32_t sx = std::min(sw - 1u, static_cast<uint32_t>((static_cast<uint64_t>(x) * sw) / cw));
            const uint8_t* sp = srow + static_cast<size_t>(sx) * 4u;
            uint8_t* dp = drow + static_cast<size_t>(x) * 4u;
            dp[0] = sp[0]; dp[1] = sp[1]; dp[2] = sp[2]; dp[3] = 255;
        }
    }
}

void blend_over_cell(
    std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
    const std::vector<uint8_t>& src, uint32_t sw, uint32_t sh,
    uint32_t ox, uint32_t oy
) {
    if (src.size() < static_cast<size_t>(sw) * sh * 4u) return;
    for (uint32_t y = 0; y < sh && (oy + y) < dh; ++y) {
        for (uint32_t x = 0; x < sw && (ox + x) < dw; ++x) {
            const uint8_t* sp = src.data() + (static_cast<size_t>(y) * sw + x) * 4u;
            if (sp[3] == 0) continue;
            uint8_t* dp = dst.data() + (static_cast<size_t>(oy + y) * dw + ox + x) * 4u;
            const uint32_t a = sp[3];
            const uint32_t inv = 255u - a;
            dp[0] = static_cast<uint8_t>((sp[0] * a + dp[0] * inv + 127u) / 255u);
            dp[1] = static_cast<uint8_t>((sp[1] * a + dp[1] * inv + 127u) / 255u);
            dp[2] = static_cast<uint8_t>((sp[2] * a + dp[2] * inv + 127u) / 255u);
            dp[3] = 255;
        }
    }
}

void fill_box(std::vector<uint8_t>& dst, uint32_t dw, uint32_t dh,
              uint32_t ox, uint32_t oy, uint32_t rw, uint32_t rh,
              uint8_t r, uint8_t g, uint8_t b, uint8_t a) {
    for (uint32_t y = oy; y < std::min(dh, oy + rh); ++y) {
        for (uint32_t x = ox; x < std::min(dw, ox + rw); ++x) {
            uint8_t* dp = dst.data() + (static_cast<size_t>(y) * dw + x) * 4u;
            const uint32_t inv = 255u - a;
            dp[0] = static_cast<uint8_t>((r * a + dp[0] * inv + 127u) / 255u);
            dp[1] = static_cast<uint8_t>((g * a + dp[1] * inv + 127u) / 255u);
            dp[2] = static_cast<uint8_t>((b * a + dp[2] * inv + 127u) / 255u);
            dp[3] = 255;
        }
    }
}

// Inspects lower subtitle band [62%..100% H] for margin clipping and unexpected >=3-line wrap bands.
void inspect_caption_frame_bounds(
    const VideoFrameRGBA& fr,
    bool& out_margin_clip,
    bool& out_unexpected_wrap,
    int& out_bands
) {
    out_margin_clip = false;
    out_unexpected_wrap = false;
    out_bands = 0;
    const uint32_t w = fr.width, h = fr.height;
    if (fr.rgba.size() < static_cast<size_t>(w) * h * 4u || w < 64 || h < 64) return;

    const uint32_t y_band0 = static_cast<uint32_t>(std::floor(h * 0.62));
    const uint32_t y_outer = static_cast<uint32_t>(std::floor(h * 0.975));
    const uint32_t x_left_end = std::max<uint32_t>(2u, static_cast<uint32_t>(std::ceil(w * 0.025)));
    const uint32_t x_right_start = std::min<uint32_t>(w - 2u, static_cast<uint32_t>(std::floor(w * 0.975)));

    uint64_t edge_hits = 0, edge_tot = 0;
    std::vector<bool> row_active(h - y_band0, false);

    for (uint32_t y = y_band0; y + 1u < h; ++y) {
        const uint8_t* r0 = fr.rgba.data() + static_cast<size_t>(y) * w * 4u;
        const uint8_t* r1 = fr.rgba.data() + static_cast<size_t>(y + 1u) * w * 4u;
        uint32_t center_strong = 0;
        const uint32_t cx0 = static_cast<uint32_t>(w * 0.08);
        const uint32_t cx1 = static_cast<uint32_t>(w * 0.92);
        for (uint32_t x = 0; x + 1u < w; ++x) {
            const double l0 = luma_u8(r0[x * 4u], r0[x * 4u + 1u], r0[x * 4u + 2u]);
            const double lx = luma_u8(r0[(x + 1u) * 4u], r0[(x + 1u) * 4u + 1u], r0[(x + 1u) * 4u + 2u]);
            const double ly = luma_u8(r1[x * 4u], r1[x * 4u + 1u], r1[x * 4u + 2u]);
            const bool stroke = (std::abs(lx - l0) + std::abs(ly - l0) > 130.0) &&
                                (std::max({l0, lx, ly}) > 185.0 && std::min({l0, lx, ly}) < 90.0);
            if (x >= cx0 && x < cx1 && stroke) ++center_strong;
            const bool in_margin = (y >= y_outer) || (x < x_left_end) || (x >= x_right_start);
            if (in_margin) {
                if (stroke) ++edge_hits;
                ++edge_tot;
            }
        }
        if (center_strong >= std::max<uint32_t>(6u, (cx1 - cx0) / 38u)) {
            row_active[y - y_band0] = true;
        }
    }

    if (edge_tot > 0 && (static_cast<double>(edge_hits) / static_cast<double>(edge_tot)) > 0.035) {
        out_margin_clip = true;
    }

    // Count distinct horizontal text bands separated by >= 3 quiet rows
    int bands = 0;
    size_t i = 0;
    while (i < row_active.size()) {
        if (!row_active[i]) { ++i; continue; }
        size_t j = i;
        while (j < row_active.size()) {
            if (row_active[j]) { ++j; continue; }
            size_t gap = 0;
            while (j + gap < row_active.size() && !row_active[j + gap]) ++gap;
            if (gap <= 2) { j += gap; continue; }
            break;
        }
        if (j - i >= 3) ++bands;
        i = j;
    }
    out_bands = bands;
    if (bands >= 3) out_unexpected_wrap = true;
}

} // namespace

ExportQaV31Result run_export_qa_v31_extensions(
    const ExportQaOptions& base_opts,
    const ExportQaV31Options& ext_opts,
    ExportQaReport& report
) {
    ExportQaV31Result res;

    res.safe_zone_overlay = safe_zone_overlay_name(ext_opts.safe_zone_overlay);

    // 1. Acoustic opening silence & tail clip redlines (48kHz stereo PCM)
    if (report.has_audio && (ext_opts.max_opening_silence_ms > 0.0 || ext_opts.check_tail_clip)) {
        const auto pcm = decode_audio_48k_stereo(base_opts.path, 600.0);
        const size_t total_frames = pcm.size() / 2u;
        constexpr size_t kSr = 48000u;
        constexpr size_t kStep = 240u; // 5ms resolution
        if (total_frames >= kStep * 4u) {
            // 1a. Opening silence ms: first 5ms bin >= -42 dBFS (capped at first 3.0s scan)
            const size_t scan_limit = std::min(total_frames, kSr * 3u);
            size_t first_sound_frame = scan_limit;
            for (size_t off = 0; off + kStep <= scan_limit; off += kStep) {
                if (rms_window_dbfs(pcm, off, off + kStep) >= -42.0) {
                    first_sound_frame = off;
                    break;
                }
            }
            res.opening_silence_ms = std::round((static_cast<double>(first_sound_frame) * 1000.0 / static_cast<double>(kSr)) * 10.0) / 10.0;
            res.opening_silence_measured = true;

            if (ext_opts.max_opening_silence_ms > 0.0 && res.opening_silence_ms > ext_opts.max_opening_silence_ms) {
                res.opening_silence_exceeded = true;
                std::ostringstream oss;
                oss << std::fixed << std::setprecision(1)
                    << "Opening audio silence is " << res.opening_silence_ms
                    << " ms (> max_opening_silence_ms " << ext_opts.max_opening_silence_ms << " ms).";
                report.issues.push_back({"warning", "OPENING_SILENCE_EXCESSIVE", oss.str(), 0.0});
            }

            // 1b. Tail clip check: detect abrupt high-energy speech cutoff in the final 25ms without fade-out
            if (ext_opts.check_tail_clip && total_frames >= kSr / 4u) {
                res.tail_clip_checked = true;
                const size_t win_end = static_cast<size_t>(kSr * 0.025); // last 25ms
                const size_t win_prev0 = (total_frames > static_cast<size_t>(kSr * 0.18)) ? (total_frames - static_cast<size_t>(kSr * 0.18)) : 0u;
                const size_t win_prev1 = (total_frames > static_cast<size_t>(kSr * 0.04)) ? (total_frames - static_cast<size_t>(kSr * 0.04)) : total_frames;
                res.tail_end_dbfs = std::round(rms_window_dbfs(pcm, total_frames - win_end, total_frames) * 100.0) / 100.0;
                res.tail_prev_dbfs = std::round(rms_window_dbfs(pcm, win_prev0, win_prev1) * 100.0) / 100.0;

                // Abrupt speech truncation signature: final 25ms stays loud (>= -22 dBFS) and has not faded by >= 6 dB
                if (res.tail_end_dbfs >= -22.0 && (res.tail_prev_dbfs - res.tail_end_dbfs) < 5.0) {
                    res.tail_clipped = true;
                    std::ostringstream oss;
                    oss << std::fixed << std::setprecision(1)
                        << "Abrupt audio tail cutoff detected (final 25ms at " << res.tail_end_dbfs
                        << " dBFS vs preceding window " << res.tail_prev_dbfs << " dBFS).";
                    report.issues.push_back({"warning", "TAIL_AUDIO_CLIPPED", oss.str(), std::max(0.0, report.duration_sec - 0.05)});
                }
            }
        }
    }

    // 2. Caption safe-margin clipping & unexpected wrap audit + optional 8-frame (4x2) midpoint QA contact sheet
    if (report.has_video && report.duration_sec > 0.05 &&
        (ext_opts.check_caption_bounds || ext_opts.include_caption_midpoint_sheet)) {
        std::vector<double> sample_times;
        if (!ext_opts.caption_midpoints.empty()) {
            const size_t n = ext_opts.caption_midpoints.size();
            if (n <= 8) {
                sample_times = ext_opts.caption_midpoints;
            } else {
                for (size_t k = 0; k < 8; ++k) {
                    sample_times.push_back(ext_opts.caption_midpoints[(k * (n - 1)) / 7u]);
                }
            }
        }
        while (sample_times.size() < 8u) {
            const double frac = (static_cast<double>(sample_times.size()) + 0.5) / 8.0;
            sample_times.push_back(std::clamp(report.duration_sec * frac, 0.02, std::max(0.02, report.duration_sec - 0.04)));
        }
        for (double& t : sample_times) {
            t = std::clamp(t, 0.0, std::max(0.0, report.duration_sec - 0.03));
        }
        std::sort(sample_times.begin(), sample_times.end());

        VideoDecoderStream dec;
        const int target_w = ext_opts.include_caption_midpoint_sheet ? 480 : 384;
        if (dec.open(base_opts.path, target_w, false)) {
            std::vector<VideoFrameRGBA> decoded_frames;
            decoded_frames.reserve(8);
            res.caption_bounds_checked = ext_opts.check_caption_bounds;

            for (size_t i = 0; i < sample_times.size(); ++i) {
                VideoFrameRGBA fr;
                if (!dec.decode_at(sample_times[i], fr)) continue;
                if (ext_opts.check_caption_bounds) {
                    bool clip_hit = false, wrap_hit = false;
                    int bands = 0;
                    inspect_caption_frame_bounds(fr, clip_hit, wrap_hit, bands);
                    if (clip_hit) ++res.caption_margin_clip_frames;
                    if (wrap_hit) ++res.caption_unexpected_wrap_frames;
                    if (bands > res.caption_max_detected_bands) res.caption_max_detected_bands = bands;
                }
                if (ext_opts.include_caption_midpoint_sheet) {
                    decoded_frames.push_back(std::move(fr));
                    res.midpoint_sheet_times.push_back(std::round(sample_times[i] * 1000.0) / 1000.0);
                }
            }
            dec.close();

            if (ext_opts.check_caption_bounds) {
                if (res.caption_margin_clip_frames >= 2) {
                    report.issues.push_back({"warning", "CAPTION_MARGIN_CLIP",
                        "Caption stroke pixels encroach on outer 2.5% frame edge in " +
                        std::to_string(res.caption_margin_clip_frames) + " sampled frame(s).", -1.0});
                }
                if (res.caption_unexpected_wrap_frames >= 2) {
                    report.issues.push_back({"warning", "CAPTION_UNEXPECTED_WRAP",
                        "Unexpected multi-line caption wrapping (" + std::to_string(res.caption_max_detected_bands) +
                        " vertical text bands) detected in " + std::to_string(res.caption_unexpected_wrap_frames) + " frame(s).", -1.0});
                }
            }

            if (ext_opts.include_caption_midpoint_sheet && !decoded_frames.empty()) {
                constexpr uint32_t kCols = 4u;
                constexpr uint32_t kRows = 2u;
                constexpr uint32_t kGap = 8u;
                constexpr uint32_t kPad = 12u;
                const uint32_t cell_w = std::max<uint32_t>(240u, decoded_frames[0].width);
                const uint32_t cell_h = std::max<uint32_t>(135u, decoded_frames[0].height);
                const uint32_t sheet_w = kPad * 2u + kCols * cell_w + (kCols - 1u) * kGap;
                const uint32_t sheet_h = kPad * 2u + kRows * cell_h + (kRows - 1u) * kGap;

                std::vector<uint8_t> sheet(static_cast<size_t>(sheet_w) * sheet_h * 4u, 255);
                for (size_t px = 0; px < sheet.size(); px += 4u) {
                    sheet[px] = 18; sheet[px + 1] = 20; sheet[px + 2] = 26; sheet[px + 3] = 255;
                }

                for (size_t i = 0; i < decoded_frames.size() && i < 8u; ++i) {
                    const uint32_t r = static_cast<uint32_t>(i / kCols);
                    const uint32_t c = static_cast<uint32_t>(i % kCols);
                    const uint32_t ox = kPad + c * (cell_w + kGap);
                    const uint32_t oy = kPad + r * (cell_h + kGap);
                    blit_fit_cell(sheet, sheet_w, sheet_h, ox, oy, cell_w, cell_h,
                                  decoded_frames[i].rgba.data(), decoded_frames[i].width, decoded_frames[i].height);
                    if (ext_opts.safe_zone_overlay != SafeZoneOverlayKind::None) {
                        draw_safe_zone_overlay_rgba(sheet, sheet_w, sheet_h, ox, oy, cell_w, cell_h, ext_opts.safe_zone_overlay);
                    }
                    fill_box(sheet, sheet_w, sheet_h, ox + 6u, oy + 6u, 176u, 36u, 10, 12, 18, 220);
                    std::ostringstream lbl;
                    lbl << "#" << (i + 1) << "  " << std::fixed << std::setprecision(2) << res.midpoint_sheet_times[i] << "s";
                    TextStyle ts;
                    ts.text = lbl.str();
                    ts.font_name = "Microsoft YaHei";
                    ts.bold = true;
                    ts.size = 560.0;
                    ts.color = RGBA{1.0, 0.92, 0.55, 1.0};
                    ts.x = 0.5;
                    ts.y = 0.48;
                    const auto badge = render_text_layer_rgba(ts, 176u, 36u);
                    if (badge.size() == 176u * 36u * 4u) {
                        blend_over_cell(sheet, sheet_w, sheet_h, badge, 176u, 36u, ox + 6u, oy + 6u);
                    }
                }

                fs::path out_p;
                if (!ext_opts.caption_midpoint_sheet_path.empty()) {
                    out_p = utf8_to_path(ext_opts.caption_midpoint_sheet_path);
                } else {
                    const fs::path src_p = utf8_to_path(base_opts.path);
                    out_p = src_p.parent_path() / (src_p.stem().string() + "_qa_8grid.png");
                }
                std::error_code ec;
                if (out_p.has_parent_path()) fs::create_directories(out_p.parent_path(), ec);
                const auto png = ext_opts.png_encoder
                    ? ext_opts.png_encoder(sheet.data(), sheet_w, sheet_h)
                    : std::vector<uint8_t>{};
                if (!png.empty()) {
                    std::ofstream ofs(out_p, std::ios::binary | std::ios::trunc);
                    if (ofs.is_open()) {
                        ofs.write(reinterpret_cast<const char*>(png.data()), static_cast<std::streamsize>(png.size()));
                        if (ofs.good()) {
                            res.midpoint_sheet_written = true;
                            res.midpoint_sheet_path = path_to_generic_utf8(out_p);
                            res.midpoint_sheet_width = sheet_w;
                            res.midpoint_sheet_height = sheet_h;
                        }
                    }
                }
            }
        }
    }

    // 3. Optional .srt (or project captions) word-by-word audit against reference_script (DC-F39)
    if (!ext_opts.reference_script.empty()) {
        std::string srt_text;
        std::string src_label = "project_captions";
        std::string srt_err;
        if (!ext_opts.srt_path.empty()) {
            src_label = "srt_file";
            srt_text = extract_plain_text_from_srt_file(ext_opts.srt_path, &srt_err);
        } else {
            srt_text = ext_opts.fallback_caption_text;
        }
        if (!srt_err.empty()) {
            res.srt_audit.checked = true;
            res.srt_audit.passed = false;
            res.srt_audit.source_used = src_label;
            res.srt_audit.error = srt_err;
            report.issues.push_back({"warning", "SRT_SCRIPT_MISMATCH", srt_err, -1.0});
        } else {
            res.srt_audit = audit_srt_against_script(ext_opts.reference_script, srt_text, src_label);
            if (!res.srt_audit.passed) {
                std::ostringstream oss;
                oss << std::fixed << std::setprecision(1)
                    << "Subtitle vs reference script mismatch (match=" << (res.srt_audit.match_ratio * 100.0)
                    << "%, missing=" << res.srt_audit.missing_words.size()
                    << ", extra=" << res.srt_audit.extra_words.size() << ").";
                if (!res.srt_audit.missing_words.empty()) {
                    oss << " Missing sample: ";
                    for (size_t k = 0; k < std::min<size_t>(5u, res.srt_audit.missing_words.size()); ++k) {
                        if (k > 0) oss << ", ";
                        oss << res.srt_audit.missing_words[k];
                    }
                    oss << ".";
                }
                report.issues.push_back({"warning", "SRT_SCRIPT_MISMATCH", oss.str(), -1.0});
            }
        }
    }

    // Recompute score/passed cleanly after any v3.1.0 redline issues were appended
    int score = 100;
    int err_cnt = 0;
    for (const auto& iss : report.issues) {
        if (iss.severity == "error") { score -= 25; ++err_cnt; }
        else if (iss.severity == "warning") { score -= 10; }
    }
    report.score = std::clamp(score, 0, 100);
    report.passed = (report.score >= 70 && err_cnt == 0);
    return res;
}

} // namespace directcut
