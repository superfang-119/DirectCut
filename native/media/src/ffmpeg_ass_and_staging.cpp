// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/ffmpeg_filter.hpp"
#include "directcut/room_io.hpp"
#include "directcut/text_renderer.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>

namespace fs = std::filesystem;

namespace directcut {

namespace {

std::atomic<uint64_t> g_stage_seq{1};

bool is_pure_ascii_safe_path(const std::string& p) {
    if (p.empty()) return true;
    for (unsigned char ch : p) {
        if (ch >= 0x80u || ch < 0x20u || ch == '\'' || ch == '"' || ch == ';' || ch == ',' || ch == '[' || ch == ']') {
            return false;
        }
    }
    return true;
}

fs::path pick_ascii_stage_dir() {
    std::error_code ec;
    const fs::path sys_tmp = fs::temp_directory_path(ec);
    if (!ec && !sys_tmp.empty()) {
        const std::string u8 = path_to_generic_utf8(sys_tmp);
        if (is_pure_ascii_safe_path(u8)) {
            fs::path d = sys_tmp / "dc_ff_stage";
            fs::create_directories(d, ec);
            if (!ec) return d;
        }
    }
#ifdef _WIN32
    for (const char* cand : {"C:/ProgramData/DirectCutStage", "C:/Windows/Temp/DirectCutStage"}) {
        fs::path d(cand);
        fs::create_directories(d, ec);
        if (!ec) return d;
    }
#endif
    fs::path fallback = fs::path("/tmp") / "dc_ff_stage";
    fs::create_directories(fallback, ec);
    return fallback;
}

std::string format_ass_ts(double sec) {
    const double clamped = std::max(0.0, sec);
    const int total_cs = static_cast<int>(std::llround(clamped * 100.0));
    const int h = total_cs / 360000;
    const int m = (total_cs / 6000) % 60;
    const int s = (total_cs / 100) % 60;
    const int cs = total_cs % 100;
    std::ostringstream oss;
    oss << h << ":"
        << std::setfill('0') << std::setw(2) << m << ":"
        << std::setfill('0') << std::setw(2) << s << "."
        << std::setfill('0') << std::setw(2) << cs;
    return oss.str();
}

std::string sanitize_ass_dialogue_text(const std::string& raw) {
    std::string out;
    out.reserve(raw.size() + 8);
    for (char ch : raw) {
        if (ch == '\r') continue;
        if (ch == '\n') out += "\\N";
        else if (ch == '{') out += "\\{";
        else if (ch == '}') out += "\\}";
        else out.push_back(ch);
    }
    return out;
}

std::string rgba_to_ass_aabbggrr(const RGBA& c) {
    auto clamp_u8 = [](double v) -> unsigned {
        return static_cast<unsigned>(std::clamp(std::lround(v * 255.0), 0L, 255L));
    };
    const unsigned a = clamp_u8(1.0 - std::clamp(c.a, 0.0, 1.0));
    const unsigned b = clamp_u8(c.b);
    const unsigned g = clamp_u8(c.g);
    const unsigned r = clamp_u8(c.r);
    std::ostringstream oss;
    oss << "&H" << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << a << std::setw(2) << b << std::setw(2) << g << std::setw(2) << r;
    return oss.str();
}

RGBA parse_hex_rgba_fallback(const std::string& raw, const RGBA& fallback) {
    std::string s = raw;
    if (!s.empty() && s.front() == '#') s.erase(s.begin());
    if (s.size() != 6 && s.size() != 8) return fallback;
    for (char ch : s) {
        if (!std::isxdigit(static_cast<unsigned char>(ch))) return fallback;
    }
    const unsigned int v = static_cast<unsigned int>(std::stoul(s, nullptr, 16));
    const bool has_a = (s.size() == 8);
    return RGBA{
        static_cast<double>((v >> (has_a ? 24 : 16)) & 0xFFu) / 255.0,
        static_cast<double>((v >> (has_a ? 16 : 8)) & 0xFFu) / 255.0,
        static_cast<double>((v >> (has_a ? 8 : 0)) & 0xFFu) / 255.0,
        has_a ? static_cast<double>(v & 0xFFu) / 255.0 : 1.0
    };
}

std::string resolve_ass_font_family(const std::string& requested) {
    std::string fam = requested.empty() ? "Microsoft YaHei UI" : requested;
    const auto vr = verify_system_font(fam);
    if (vr.installed && !vr.matched_family.empty()) return vr.matched_family;
    if (!vr.installed) {
        const auto fb = verify_system_font("Microsoft YaHei UI");
        if (fb.installed && !fb.matched_family.empty()) return fb.matched_family;
    }
    return fam;
}

std::string unescape_filter_path(const std::string& raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size(); ++i) {
        if (raw[i] == '\\' && i + 1 < raw.size() &&
            (raw[i + 1] == ':' || raw[i + 1] == '\'' || raw[i + 1] == ',' || raw[i + 1] == ';')) {
            out.push_back(raw[++i]);
        } else {
            out.push_back(raw[i]);
        }
    }
    return out;
}

bool match_filter_kw_at(const std::string& s, size_t pos, const char* kw) {
    const size_t klen = std::strlen(kw);
    if (pos + klen > s.size()) return false;
    if (pos > 0) {
        const unsigned char prev = static_cast<unsigned char>(s[pos - 1]);
        if (std::isalnum(prev) || prev == '_') return false;
    }
    for (size_t i = 0; i < klen; ++i) {
        if (std::tolower(static_cast<unsigned char>(s[pos + i])) != kw[i]) return false;
    }
    return true;
}

} // namespace

std::string escape_libavfilter_ass_path(const std::string& file_path) {
    std::string norm = file_path;
    std::replace(norm.begin(), norm.end(), '\\', '/');
    std::string out;
    out.reserve(norm.size() + 8);
    for (char ch : norm) {
        if (ch == ':') out += "\\:";
        else if (ch == '\'') out += "\\'";
        else out.push_back(ch);
    }
    return out;
}

ScopedAsciiFilterStaging::~ScopedAsciiFilterStaging() {
    for (const auto& p : staged_paths_) {
        std::error_code ec;
        fs::remove(utf8_to_path(p), ec);
    }
}

std::string ScopedAsciiFilterStaging::stage_file_if_needed(const std::string& local_path) {
    if (local_path.empty()) return local_path;
    const fs::path src = utf8_to_path(local_path);
    std::error_code ec;
    if (!fs::exists(src, ec) || !fs::is_regular_file(src, ec)) return local_path;
    const std::string norm = path_to_generic_utf8(src);
    if (is_pure_ascii_safe_path(norm) && norm.find(' ') == std::string::npos) {
        return norm;
    }
    const fs::path dir = pick_ascii_stage_dir();
    std::string ext = src.extension().string();
    if (ext.empty() || !is_pure_ascii_safe_path(ext) || ext.size() > 10) ext = ".ass";
    const auto ts = std::chrono::steady_clock::now().time_since_epoch().count();
    const uint64_t seq = g_stage_seq.fetch_add(1, std::memory_order_relaxed);
    const fs::path dst = dir / ("dc_stage_" + std::to_string(ts) + "_" + std::to_string(seq) + ext);
    fs::copy_file(src, dst, fs::copy_options::overwrite_existing, ec);
    if (ec) return norm;
    const std::string dst_utf8 = path_to_generic_utf8(dst);
    staged_paths_.push_back(dst_utf8);
    return dst_utf8;
}

std::string ScopedAsciiFilterStaging::rewrite_filter_desc(const std::string& filter_desc) {
    if (filter_desc.empty()) return filter_desc;
    std::string out;
    out.reserve(filter_desc.size() + 32);
    size_t i = 0;
    const size_t n = filter_desc.size();
    while (i < n) {
        const char* kw = nullptr;
        if (match_filter_kw_at(filter_desc, i, "ass=")) kw = "ass=";
        else if (match_filter_kw_at(filter_desc, i, "subtitles=")) kw = "subtitles=";
        if (!kw) {
            out.push_back(filter_desc[i++]);
            continue;
        }
        const size_t kw_len = std::strlen(kw);
        out.append(filter_desc, i, kw_len);
        i += kw_len;

        // Optional explicit "filename=" or "f=" prefix
        if (i + 9 <= n && filter_desc.compare(i, 9, "filename=") == 0) {
            out.append("filename=");
            i += 9;
        } else if (i + 2 <= n && filter_desc.compare(i, 2, "f=") == 0) {
            out.append("f=");
            i += 2;
        }
        if (i >= n) break;

        char quote = '\0';
        if (filter_desc[i] == '\'' || filter_desc[i] == '"') {
            quote = filter_desc[i++];
        }
        const size_t val_start = i;
        while (i < n) {
            if (quote != '\0') {
                if (filter_desc[i] == '\\' && i + 1 < n) {
                    i += 2;
                    continue;
                }
                if (filter_desc[i] == quote) break;
                ++i;
            } else {
                // Unquoted value: allow Windows drive letter `X:` at val_start+1, stop on `,`, `;`, `[`, or non-drive `:`
                if (filter_desc[i] == '\\' && i + 1 < n) {
                    i += 2;
                    continue;
                }
                if (filter_desc[i] == ',' || filter_desc[i] == ';' || filter_desc[i] == '[') break;
                if (filter_desc[i] == ':') {
                    const bool is_win_drive = (i == val_start + 1) &&
                        std::isalpha(static_cast<unsigned char>(filter_desc[val_start]));
                    if (!is_win_drive) break;
                }
                ++i;
            }
        }
        const std::string raw_path = filter_desc.substr(val_start, i - val_start);
        if (quote != '\0' && i < n && filter_desc[i] == quote) ++i;

        const std::string candidate = unescape_filter_path(raw_path);
        const fs::path cand_p = utf8_to_path(candidate);
        std::error_code ec;
        if (!candidate.empty() && fs::exists(cand_p, ec) && fs::is_regular_file(cand_p, ec)) {
            const std::string staged = stage_file_if_needed(candidate);
            out.push_back('\'');
            out.append(escape_libavfilter_ass_path(staged));
            out.push_back('\'');
        } else {
            if (quote != '\0') out.push_back(quote);
            out.append(raw_path);
            if (quote != '\0') out.push_back(quote);
        }
    }
    return out;
}

std::string build_ass_from_project_captions(
    const Project& project,
    uint32_t out_width,
    uint32_t out_height,
    double t_start,
    double t_end
) {
    if (!project.captions.has_value() || project.captions->hidden) return {};
    const auto& st = project.captions->style;

    // 1. Direct external .ass native pass-through (v3.1.0 DC-F33)
    if (st.ass_path.has_value() && !st.ass_path->empty()) {
        std::error_code ec;
        const fs::path ap = utf8_to_path(*st.ass_path);
        if (fs::exists(ap, ec) && fs::is_regular_file(ap, ec)) {
            std::ifstream ifs(ap, std::ios::binary);
            if (ifs.is_open()) {
                std::ostringstream ss;
                ss << ifs.rdbuf();
                std::string raw = ss.str();
                if (!raw.empty()) {
                    const bool has_bom = raw.size() >= 3 &&
                        static_cast<unsigned char>(raw[0]) == 0xEF &&
                        static_cast<unsigned char>(raw[1]) == 0xBB &&
                        static_cast<unsigned char>(raw[2]) == 0xBF;
                    return has_bom ? raw : ("\xEF\xBB\xBF" + raw);
                }
            }
        }
    }

    const auto all_cues = collect_project_export_cues(project, true);
    if (all_cues.empty()) return {};

    const uint32_t res_w = std::max<uint32_t>(16, out_width);
    const uint32_t res_h = std::max<uint32_t>(16, out_height);
    const auto preset = resolve_caption_preset(st.preset.value_or("default"));
    const double span_end = (t_end > t_start) ? t_end : 1e9;

    const std::string font_family = resolve_ass_font_family(
        st.font_name.has_value() && !st.font_name->empty() ? *st.font_name : preset.font_name
    );

    const double scale_ref = static_cast<double>(std::min(res_w, res_h)) / 1080.0;
    const int font_size = std::max(18, static_cast<int>(std::lround(std::clamp(st.size, 20.0, 220.0) * scale_ref)));
    const double y_norm = std::clamp(st.y, 0.10, 0.96);
    int alignment = 2;
    if (st.anchor.has_value()) {
        const std::string& a = *st.anchor;
        if (a == "top_left") alignment = 7;
        else if (a == "top_center") alignment = 8;
        else if (a == "top_right") alignment = 9;
        else if (a == "middle_left") alignment = 4;
        else if (a == "middle_center" || a == "center") alignment = 5;
        else if (a == "middle_right") alignment = 6;
        else if (a == "bottom_left") alignment = 1;
        else if (a == "bottom_right") alignment = 3;
    }
    const int margin_v = st.margin_v.has_value()
        ? std::max(0, static_cast<int>(std::lround(*st.margin_v * scale_ref)))
        : std::max(18, static_cast<int>(std::lround((1.0 - y_norm) * static_cast<double>(res_h) - font_size * 0.35)));
    const int margin_lr = std::max(36, static_cast<int>(std::lround(static_cast<double>(res_w) * 0.06)));

    const bool eff_outline = st.outline;
    const double eff_outline_w = !eff_outline
        ? 0.0
        : std::clamp(st.outline_width.value_or(preset.outline ? preset.outline_width : 3.2), 0.0, 14.0) * scale_ref;
    const RGBA primary_col = st.text_color.value_or(preset.text_color);
    const RGBA hl_col = st.highlight_color.value_or(preset.highlight_color);
    const bool use_karaoke = st.highlight &&
        (std::abs(hl_col.r - primary_col.r) > 0.03 ||
         std::abs(hl_col.g - primary_col.g) > 0.03 ||
         std::abs(hl_col.b - primary_col.b) > 0.03);
    const RGBA outline_col = st.outline_color.value_or(preset.outline_color);
    const bool use_box = st.pill_bg.value_or(preset.pill_bg);
    const int border_style = use_box ? 3 : 1;
    const RGBA back_col = use_box ? st.pill_color.value_or(preset.pill_color) : RGBA{0.0, 0.0, 0.0, 0.56};
    const double shadow_dist = use_box
        ? 0.0
        : (st.shadow.has_value() ? (st.shadow->on ? st.shadow->distance * scale_ref : 0.0) : (1.5 * scale_ref));

    std::vector<SubtitleCue> filtered;
    filtered.reserve(all_cues.size());
    for (size_t i = 0; i < all_cues.size(); ++i) {
        const auto& c = all_cues[i];
        if (c.end <= t_start || c.start >= span_end || c.text.empty()) continue;
        double st_s = std::max(0.0, c.start - t_start);
        double en_s = std::min(span_end - t_start, c.end - t_start);
        if (i + 1 < all_cues.size()) {
            const double next_st = std::max(0.0, all_cues[i + 1].start - t_start);
            if (next_st > st_s + 0.05) en_s = std::min(en_s, next_st - 0.02);
        }
        if (en_s > st_s + 0.04) filtered.push_back({st_s, en_s, c.text});
    }
    if (filtered.empty()) return {};

    const RGBA ass_primary = use_karaoke ? hl_col : primary_col;
    const RGBA ass_secondary = primary_col;
    const size_t wrap_units = st.max_chars_per_line.has_value()
        ? static_cast<size_t>(std::clamp(*st.max_chars_per_line, 12, 80))
        : ((res_w < res_h) ? 26u : 40u);

    auto format_karaoke_ass_line = [&](const std::string& wrapped_text, double dur_sec) -> std::string {
        if (!use_karaoke || dur_sec <= 0.05) return sanitize_ass_dialogue_text(wrapped_text);
        struct KTok { std::string txt; bool is_nl = false; };
        std::vector<KTok> ktoks;
        size_t i = 0;
        const size_t n = wrapped_text.size();
        while (i < n) {
            const unsigned char b = static_cast<unsigned char>(wrapped_text[i]);
            if (b == '\n') { ktoks.push_back({"\n", true}); ++i; }
            else if (b == '\r') { ++i; }
            else if (b >= 0x80u) {
                const size_t len = ((b & 0xF8u) == 0xF0u) ? 4u : (((b & 0xF0u) == 0xE0u) ? 3u : 2u);
                const size_t take = std::min(len, n - i);
                ktoks.push_back({wrapped_text.substr(i, take), false});
                i += take;
            } else if (b == ' ' || b == '\t') {
                if (!ktoks.empty() && !ktoks.back().is_nl) ktoks.back().txt.push_back(' ');
                ++i;
            } else {
                const size_t st0 = i;
                while (i < n && static_cast<unsigned char>(wrapped_text[i]) < 0x80u &&
                       wrapped_text[i] != ' ' && wrapped_text[i] != '\t' &&
                       wrapped_text[i] != '\n' && wrapped_text[i] != '\r') {
                    ++i;
                }
                ktoks.push_back({wrapped_text.substr(st0, i - st0), false});
            }
        }
        size_t active_cnt = 0;
        for (const auto& kt : ktoks) if (!kt.is_nl) ++active_cnt;
        if (active_cnt == 0) return sanitize_ass_dialogue_text(wrapped_text);
        const int total_cs = std::max(5, static_cast<int>(std::lround(dur_sec * 100.0)));
        std::ostringstream kss;
        int emitted_cs = 0;
        size_t seen = 0;
        for (const auto& kt : ktoks) {
            if (kt.is_nl) { kss << "\\N"; continue; }
            ++seen;
            const int target_cs = (seen == active_cnt)
                ? total_cs
                : static_cast<int>(std::lround(static_cast<double>(total_cs) * static_cast<double>(seen) / static_cast<double>(active_cnt)));
            const int step_cs = std::max(1, target_cs - emitted_cs);
            emitted_cs += step_cs;
            kss << "{\\kf" << step_cs << "}" << sanitize_ass_dialogue_text(kt.txt);
        }
        return kss.str();
    };

    const bool has_indep_bilingual = st.bilingual_style.has_value() && !st.bilingual_style->empty();
    const bool primary_bold = st.font_weight.has_value() ? (*st.font_weight >= 600) : preset.bold;

    std::ostringstream oss;
    oss << "\xEF\xBB\xBF"
        << "[Script Info]\n"
        << "ScriptType: v4.00+\n"
        << "PlayResX: " << res_w << "\n"
        << "PlayResY: " << res_h << "\n"
        << "WrapStyle: 0\n"
        << "ScaledBorderAndShadow: yes\n\n"
        << "[V4+ Styles]\n"
        << "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        << "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        << "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        << "Style: Default," << font_family << "," << font_size << ","
        << rgba_to_ass_aabbggrr(ass_primary) << ","
        << rgba_to_ass_aabbggrr(ass_secondary) << ","
        << rgba_to_ass_aabbggrr(outline_col) << ","
        << rgba_to_ass_aabbggrr(back_col) << ","
        << (primary_bold ? -1 : 0) << ",0,0,0,100,100,0,0,"
        << border_style << ","
        << std::fixed << std::setprecision(2) << eff_outline_w << ","
        << std::fixed << std::setprecision(2) << shadow_dist << ","
        << alignment << "," << margin_lr << "," << margin_lr << "," << margin_v << ",1\n";

    // Optional independent Secondary style for cinema bilingual dual-track layout (v3.1.0 DC-F33)
    int sec_fad_in = 0;
    int sec_fad_out = 0;
    if (has_indep_bilingual) {
        const auto& bs = *st.bilingual_style;
        const std::string sec_font = resolve_ass_font_family(bs.font_name.value_or(font_family));
        const double sec_raw_sz = bs.size.value_or(std::clamp(st.size * st.bilingual_scale.value_or(0.68), 14.0, 160.0));
        const int sec_size = std::max(14, static_cast<int>(std::lround(sec_raw_sz * scale_ref)));
        const double sec_out_w = bs.outline_width.has_value()
            ? (std::clamp(*bs.outline_width, 0.0, 14.0) * scale_ref)
            : (eff_outline_w * 0.8);
        const double sec_shadow = bs.shadow.has_value() ? (*bs.shadow * scale_ref) : shadow_dist;
        const RGBA sec_col = bs.text_color_hex.has_value()
            ? parse_hex_rgba_fallback(*bs.text_color_hex, primary_col)
            : primary_col;
        const RGBA sec_ocol = bs.outline_color_hex.has_value()
            ? parse_hex_rgba_fallback(*bs.outline_color_hex, outline_col)
            : outline_col;
        const int sec_margin_v = bs.margin_v.has_value()
            ? std::max(0, static_cast<int>(std::lround(*bs.margin_v * scale_ref)))
            : std::max(12, margin_v - sec_size - 12);
        const bool sec_bold = bs.bold.value_or(primary_bold);
        sec_fad_in = bs.fade_in_ms.value_or(st.fade_in_ms.value_or(0));
        sec_fad_out = bs.fade_out_ms.value_or(st.fade_out_ms.value_or(0));
        oss << "Style: Secondary," << sec_font << "," << sec_size << ","
            << rgba_to_ass_aabbggrr(sec_col) << ","
            << rgba_to_ass_aabbggrr(sec_col) << ","
            << rgba_to_ass_aabbggrr(sec_ocol) << ","
            << rgba_to_ass_aabbggrr(back_col) << ","
            << (sec_bold ? -1 : 0) << ",0,0,0,100,100,0,0,"
            << border_style << ","
            << std::fixed << std::setprecision(2) << sec_out_w << ","
            << std::fixed << std::setprecision(2) << sec_shadow << ","
            << alignment << "," << margin_lr << "," << margin_lr << "," << sec_margin_v << ",1\n";
    }

    oss << "\n[Events]\n"
        << "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";

    const int pri_fad_in = st.fade_in_ms.value_or(0);
    const int pri_fad_out = st.fade_out_ms.value_or(0);
    const std::string pri_fad_tag = (pri_fad_in > 0 || pri_fad_out > 0)
        ? ("{\\fad(" + std::to_string(pri_fad_in) + "," + std::to_string(pri_fad_out) + ")}")
        : "";
    const std::string sec_fad_tag = (sec_fad_in > 0 || sec_fad_out > 0)
        ? ("{\\fad(" + std::to_string(sec_fad_in) + "," + std::to_string(sec_fad_out) + ")}")
        : "";

    const int sub_font_size = std::max(14, static_cast<int>(std::lround(font_size * st.bilingual_scale.value_or(0.74))));
    for (const auto& c : filtered) {
        const std::string wrapped = semantic_wrap_subtitle_text(c.text, wrap_units);
        std::string line_body = pri_fad_tag + format_karaoke_ass_line(wrapped, c.end - c.start);
        std::string second;
        if (st.bilingual_enabled.value_or(false) && st.bilingual_lines.has_value() && !st.bilingual_lines->empty()) {
            if (auto it = st.bilingual_lines->find(c.text); it != st.bilingual_lines->end()) {
                second = it->second;
            } else {
                std::ostringstream tk;
                tk << std::fixed << std::setprecision(2) << (c.start + t_start);
                if (auto it2 = st.bilingual_lines->find(tk.str()); it2 != st.bilingual_lines->end()) {
                    second = it2->second;
                }
            }
        }
        if (!second.empty() && !has_indep_bilingual) {
            line_body += "\\N{\\r\\fs" + std::to_string(sub_font_size) + "\\1c" +
                         rgba_to_ass_aabbggrr(primary_col) + "}" +
                         sanitize_ass_dialogue_text(semantic_wrap_subtitle_text(second, wrap_units + 8));
        }
        oss << "Dialogue: 0," << format_ass_ts(c.start) << "," << format_ass_ts(c.end)
            << ",Default,,0,0,0,," << line_body << "\n";
        if (!second.empty() && has_indep_bilingual) {
            oss << "Dialogue: 1," << format_ass_ts(c.start) << "," << format_ass_ts(c.end)
                << ",Secondary,,0,0,0,," << sec_fad_tag
                << sanitize_ass_dialogue_text(semantic_wrap_subtitle_text(second, wrap_units + 8)) << "\n";
        }
    }
    return oss.str();
}

} // namespace directcut
