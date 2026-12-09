#include "directcut/ffmpeg_filter.hpp"
#include "directcut/room_io.hpp"
#include "directcut/text_renderer.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cctype>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <iomanip>
#include <list>
#include <mutex>
#include <sstream>
#include <unordered_map>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/error.h>
#include <libavutil/opt.h>
#include <libavutil/pixfmt.h>
#include <libavutil/version.h>
}

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#endif

namespace directcut {

namespace {

namespace fs = std::filesystem;

std::string av_err_str(int errnum) {
    char buf[AV_ERROR_MAX_STRING_SIZE] = {};
    av_strerror(errnum, buf, sizeof(buf));
    return std::string(buf);
}

std::string format_lib_ver(unsigned ver) {
    const unsigned maj = (ver >> 16) & 0xFFu;
    const unsigned min = (ver >> 8) & 0xFFu;
    const unsigned mic = ver & 0xFFu;
    std::ostringstream oss;
    oss << maj << "." << min << "." << mic;
    return oss.str();
}

std::string to_lower_copy(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s;
}

bool is_regular_existing_file(const fs::path& p) {
    std::error_code ec;
    return fs::exists(p, ec) && fs::is_regular_file(p, ec);
}

#ifdef _WIN32
std::wstring utf8_to_wide(const std::string& s) {
    if (s.empty()) return {};
    const int needed = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (needed <= 0) return {};
    std::wstring w(static_cast<size_t>(needed), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), needed);
    return w;
}

std::string wide_to_utf8(const std::wstring& w) {
    if (w.empty()) return {};
    const int needed = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), out.data(), needed, nullptr, nullptr);
    return out;
}

std::wstring quote_win32_arg(const std::wstring& arg) {
    if (arg.empty()) return L"\"\"";
    if (arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) return arg;
    std::wstring out = L"\"";
    for (auto it = arg.begin(); ; ++it) {
        size_t bs = 0;
        while (it != arg.end() && *it == L'\\') {
            ++bs;
            ++it;
        }
        if (it == arg.end()) {
            out.append(bs * 2, L'\\');
            break;
        } else if (*it == L'"') {
            out.append(bs * 2 + 1, L'\\');
            out.push_back(L'"');
        } else {
            out.append(bs, L'\\');
            out.push_back(*it);
        }
    }
    out.push_back(L'"');
    return out;
}

fs::path get_executable_dir() {
    std::array<wchar_t, 32768> buf{};
    const DWORD n = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
    if (n == 0 || n >= buf.size()) return {};
    return fs::path(std::wstring(buf.data(), n)).parent_path();
}
#else
fs::path get_executable_dir() {
    return {};
}
#endif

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
    for (size_t i = 0; i < raw.size(); ++i) {
        const char ch = raw[i];
        if (ch == '\r') continue;
        if (ch == '\n') {
            out += "\\N";
        } else if (ch == '{') {
            out += "\\{";
        } else if (ch == '}') {
            out += "\\}";
        } else {
            out.push_back(ch);
        }
    }
    return out;
}

std::string rgba_to_ass_aabbggrr(const RGBA& c) {
    auto clamp_u8 = [](double v) -> unsigned {
        return static_cast<unsigned>(std::clamp(std::lround(v * 255.0), 0L, 255L));
    };
    const unsigned a = clamp_u8(1.0 - std::clamp(c.a, 0.0, 1.0)); // ASS alpha 00 = opaque, FF = transparent
    const unsigned b = clamp_u8(c.b);
    const unsigned g = clamp_u8(c.g);
    const unsigned r = clamp_u8(c.r);
    std::ostringstream oss;
    oss << "&H" << std::uppercase << std::hex << std::setfill('0')
        << std::setw(2) << a
        << std::setw(2) << b
        << std::setw(2) << g
        << std::setw(2) << r;
    return oss.str();
}

} // namespace

std::string locate_ffmpeg_cli_path() {
    // 1. Explicit environment override
    if (const char* env_bin = std::getenv("DIRECTCUT_FFMPEG_BIN")) {
        if (*env_bin) {
            const fs::path ep = utf8_to_path(env_bin);
            if (is_regular_existing_file(ep)) return path_to_generic_utf8(ep);
        }
    }

#ifdef _WIN32
    const char* exe_name = "ffmpeg.exe";
#else
    const char* exe_name = "ffmpeg";
#endif

    // 2. Executable directory or ancestor third_party/ffmpeg/bin
    const fs::path exe_dir = get_executable_dir();
    if (!exe_dir.empty()) {
        const fs::path adj = exe_dir / exe_name;
        if (is_regular_existing_file(adj)) return path_to_generic_utf8(adj);
        fs::path cur = exe_dir;
        for (int depth = 0; depth < 6; ++depth) {
            const fs::path cand = cur / "third_party" / "ffmpeg" / "bin" / exe_name;
            if (is_regular_existing_file(cand)) return path_to_generic_utf8(cand);
            if (!cur.has_parent_path() || cur.parent_path() == cur) break;
            cur = cur.parent_path();
        }
    }

    // 3. Current working directory / third_party/ffmpeg/bin
    {
        std::error_code ec;
        fs::path cur = fs::current_path(ec);
        for (int depth = 0; depth < 5 && !cur.empty(); ++depth) {
            const fs::path cand = cur / "third_party" / "ffmpeg" / "bin" / exe_name;
            if (is_regular_existing_file(cand)) return path_to_generic_utf8(cand);
            if (!cur.has_parent_path() || cur.parent_path() == cur) break;
            cur = cur.parent_path();
        }
    }

#ifdef _WIN32
    // 4. PATH lookup & system32
    wchar_t found_buf[32768] = {};
    if (SearchPathW(nullptr, L"ffmpeg.exe", nullptr, static_cast<DWORD>(std::size(found_buf)), found_buf, nullptr) > 0) {
        return path_to_generic_utf8(fs::path(found_buf));
    }
    const fs::path sys32 = L"C:/WINDOWS/system32/ffmpeg.exe";
    if (is_regular_existing_file(sys32)) return path_to_generic_utf8(sys32);
#else
    if (const char* path_env = std::getenv("PATH")) {
        std::stringstream ss(path_env);
        std::string item;
        while (std::getline(ss, item, ':')) {
            if (item.empty()) continue;
            const fs::path cand = fs::path(item) / "ffmpeg";
            if (is_regular_existing_file(cand)) return path_to_generic_utf8(cand);
        }
    }
#endif
    return {};
}

FfmpegCapabilities inspect_ffmpeg_capabilities() {
    FfmpegCapabilities caps;
    caps.avutil_version = format_lib_ver(avutil_version());
    caps.avcodec_version = format_lib_ver(avcodec_version());
    caps.avformat_version = format_lib_ver(avformat_version());
    caps.avfilter_version = format_lib_ver(avfilter_version());

    static const std::array<const char*, 18> kProbeFilters = {
        "ass", "subtitles", "loudnorm", "alimiter", "acompressor",
        "highpass", "lowpass", "overlay", "alphamerge", "scale",
        "crop", "lut3d", "curves", "unsharp", "gblur", "xfade",
        "acrossfade", "atadenoise"
    };
    bool any_filter = false;
    for (const char* name : kProbeFilters) {
        const bool ok = (avfilter_get_by_name(name) != nullptr);
        caps.filters[name] = ok;
        if (ok) any_filter = true;
    }
    caps.avfilter_available = any_filter && (avfilter_get_by_name("buffer") != nullptr);
    caps.ffmpeg_cli_path = locate_ffmpeg_cli_path();
    caps.cli_available = !caps.ffmpeg_cli_path.empty();
    return caps;
}

const std::vector<FfmpegFilterPreset>& list_ffmpeg_filter_presets() {
    static const std::vector<FfmpegFilterPreset> kPresets = {
        {
            "broadcast_voice",
            "audio",
            "Broadcast Voice",
            "highpass=f=80,lowpass=f=16000,acompressor=threshold=-18dB:ratio=2.0:attack=10:release=120:makeup=1.5",
            "80Hz-16kHz band-limit + gentle 2:1 broadcast dialogue compressor"
        },
        {
            "broadcast_limiter",
            "master_audio",
            "Broadcast True-Peak Limiter",
            "alimiter=level_in=1:level_out=1:limit=0.82:attack=5:release=50:level=disabled:latency=enabled",
            "True-peak lookahead brickwall limiter (target ceiling <= -1.3 dBTP)"
        },
        {
            "broadcast_master_14lufs",
            "master_audio",
            "Broadcast Master (-14 LUFS)",
            "loudnorm=I=-14.0:TP=-1.5:LRA=11,alimiter=level_in=1:level_out=1:limit=0.82:attack=5:release=50:level=disabled:latency=enabled",
            "EBU R128 -14.0 LUFS normalization + alimiter headroom guard"
        },
        {
            "cinema_sharpen",
            "video",
            "Cinema Subtle Sharpen",
            "unsharp=5:5:0.45:3:3:0.0",
            "Balanced luma unsharp mask with zero chroma halo"
        },
        {
            "cinema_optics_subtle",
            "video",
            "Cinema Optics Subtle",
            "hue=s=1.03,curves=all='0/0 0.25/0.24 0.75/0.76 1/1',unsharp=5:5:0.35:3:3:0.0",
            "Micro contrast/saturation polish + subtle optical crispness"
        },
        {
            "denoise_light",
            "video",
            "Light Temporal Denoise",
            "atadenoise=0a=0.02:0b=0.04:1a=0.02:1b=0.04:2a=0.02:2b=0.04",
            "Light spatial-temporal video noise reduction"
        }
    };
    return kPresets;
}

const FfmpegFilterPreset* find_ffmpeg_filter_preset(const std::string& id) {
    for (const auto& p : list_ffmpeg_filter_presets()) {
        if (p.id == id) return &p;
    }
    return nullptr;
}

bool validate_ffmpeg_filter_desc(const std::string& desc, std::string& error_out) {
    if (desc.size() > 2048) {
        error_out = "Filter description exceeds 2048-character limit";
        return false;
    }
    for (unsigned char ch : desc) {
        if (ch < 0x20u && ch != '\t' && ch != '\n' && ch != '\r') {
            error_out = "Filter description contains forbidden control characters";
            return false;
        }
    }
    const std::string low = to_lower_copy(desc);
    static const std::array<const char*, 9> kBlockedProtocols = {
        "http://", "https://", "rtmp://", "rtsp://", "tcp://", "udp://", "ftp://",
        "movie=http", "amovie=http"
    };
    for (const char* bp : kBlockedProtocols) {
        if (low.find(bp) != std::string::npos) {
            error_out = std::string("Filter description cannot reference remote protocol source: ") + bp;
            return false;
        }
    }
    return true;
}

bool resolve_ffmpeg_filter_spec(
    const std::string& spec,
    const std::string& expected_kind,
    std::string& out_desc,
    std::string& error_out
) {
    if (spec.empty()) {
        out_desc.clear();
        return true;
    }
    if (const auto* preset = find_ffmpeg_filter_preset(spec)) {
        if (!expected_kind.empty()) {
            const bool audio_compat = (expected_kind == "audio" || expected_kind == "master_audio") &&
                                      (preset->kind == "audio" || preset->kind == "master_audio");
            const bool video_compat = (expected_kind == "video") && (preset->kind == "video");
            if (!audio_compat && !video_compat) {
                error_out = "Preset '" + spec + "' has kind '" + preset->kind + "' (expected '" + expected_kind + "')";
                return false;
            }
        }
        out_desc = preset->filter_desc;
        return true;
    }
    if (!validate_ffmpeg_filter_desc(spec, error_out)) {
        return false;
    }
    out_desc = spec;
    return true;
}

std::string escape_libavfilter_ass_path(const std::string& file_path) {
    std::string norm = file_path;
    std::replace(norm.begin(), norm.end(), '\\', '/');
    std::string out;
    out.reserve(norm.size() + 8);
    for (char ch : norm) {
        if (ch == ':') {
            out += "\\:";
        } else if (ch == '\'') {
            out += "\\'";
        } else {
            out.push_back(ch);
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
    const auto all_cues = collect_project_export_cues(project, true);
    if (all_cues.empty()) return {};

    const uint32_t res_w = std::max<uint32_t>(16, out_width);
    const uint32_t res_h = std::max<uint32_t>(16, out_height);
    const auto& st = project.captions->style;
    const auto preset = resolve_caption_preset(st.preset.value_or("default"));
    const double span_end = (t_end > t_start) ? t_end : 1e9;

    // Resolve clean cinema font matching text_renderer (`cinema_clean` / `HarmonyOS Sans SC` / `Microsoft YaHei UI`).
    std::string font_family = preset.font_name.empty() ? "Microsoft YaHei UI" : preset.font_name;
    const auto vr = verify_system_font(font_family);
    if (vr.installed && !vr.matched_family.empty()) {
        font_family = vr.matched_family;
    } else if (!vr.installed) {
        const auto fallback_ms = verify_system_font("Microsoft YaHei UI");
        if (fallback_ms.installed && !fallback_ms.matched_family.empty()) {
            font_family = fallback_ms.matched_family;
        }
    }

    // Scale typography cleanly proportionally to 1080p height.
    const double scale_y = static_cast<double>(res_h) / 1080.0;
    const int font_size = std::max(18, static_cast<int>(std::lround(std::clamp(st.size, 20.0, 220.0) * scale_y)));
    const double y_norm = std::clamp(st.y, 0.10, 0.96);
    int alignment = 2; // bottom center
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
    const int margin_v = std::max(18, static_cast<int>(std::lround((1.0 - y_norm) * static_cast<double>(res_h) - font_size * 0.35)));
    const int margin_lr = std::max(24, static_cast<int>(std::lround(static_cast<double>(res_w) * 0.04)));

    const bool eff_outline = st.outline;
    const double eff_outline_w = !eff_outline
        ? 0.0
        : std::clamp(st.outline_width.value_or(preset.outline ? preset.outline_width : 3.2), 0.0, 14.0) * scale_y;
    const RGBA primary_col = st.text_color.value_or(preset.text_color);
    const RGBA outline_col = st.outline_color.value_or(preset.outline_color);
    const bool use_box = st.pill_bg.value_or(preset.pill_bg);
    const int border_style = use_box ? 3 : 1; // 1 = clean borderless outline+drop shadow, 3 = opaque box
    const RGBA back_col = use_box ? st.pill_color.value_or(preset.pill_color) : RGBA{0.0, 0.0, 0.0, 0.56};
    const double shadow_dist = use_box ? 0.0 : (1.5 * scale_y);

    std::vector<SubtitleCue> filtered;
    filtered.reserve(all_cues.size());
    for (size_t i = 0; i < all_cues.size(); ++i) {
        const auto& c = all_cues[i];
        if (c.end <= t_start || c.start >= span_end || c.text.empty()) continue;
        double st_s = std::max(0.0, c.start - t_start);
        double en_s = std::min(span_end - t_start, c.end - t_start);
        if (i + 1 < all_cues.size()) {
            const double next_st = std::max(0.0, all_cues[i + 1].start - t_start);
            if (next_st > st_s + 0.05) {
                en_s = std::min(en_s, next_st - 0.02);
            }
        }
        if (en_s > st_s + 0.04) {
            filtered.push_back({st_s, en_s, c.text});
        }
    }
    if (filtered.empty()) return {};

    std::ostringstream oss;
    oss << "\xEF\xBB\xBF" // UTF-8 BOM guarantees Windows libass/DirectWrite/Fontconfig handles CJK cleanly
        << "[Script Info]\n"
        << "ScriptType: v4.00+\n"
        << "PlayResX: " << res_w << "\n"
        << "PlayResY: " << res_h << "\n"
        << "WrapStyle: 2\n"
        << "ScaledBorderAndShadow: yes\n\n"
        << "[V4+ Styles]\n"
        << "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        << "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        << "Alignment, MarginL, MarginR, MarginV, Encoding\n"
        << "Style: Default," << font_family << "," << font_size << ","
        << rgba_to_ass_aabbggrr(primary_col) << ","
        << rgba_to_ass_aabbggrr(primary_col) << ","
        << rgba_to_ass_aabbggrr(outline_col) << ","
        << rgba_to_ass_aabbggrr(back_col) << ","
        << (preset.bold ? -1 : 0) << ",0,0,0,100,100,0,0,"
        << border_style << ","
        << std::fixed << std::setprecision(2) << eff_outline_w << ","
        << std::fixed << std::setprecision(2) << shadow_dist << ","
        << alignment << "," << margin_lr << "," << margin_lr << "," << margin_v << ",1\n\n"
        << "[Events]\n"
        << "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";

    for (const auto& c : filtered) {
        oss << "Dialogue: 0," << format_ass_ts(c.start) << "," << format_ass_ts(c.end)
            << ",Default,,0,0,0,," << sanitize_ass_dialogue_text(c.text) << "\n";
    }
    return oss.str();
}

// -----------------------------------------------------------------------------
// FfmpegVideoFilterSession (libavfilter RGBA streaming graph)
// -----------------------------------------------------------------------------
struct FfmpegVideoFilterSession::Impl {
    AVFilterGraph* graph = nullptr;
    AVFilterContext* src_ctx = nullptr;
    AVFilterContext* sink_ctx = nullptr;
    AVFrame* in_frame = nullptr;
    AVFrame* out_frame = nullptr;

    ~Impl() { cleanup(); }

    void cleanup() {
        if (out_frame) av_frame_free(&out_frame);
        if (in_frame) av_frame_free(&in_frame);
        if (graph) avfilter_graph_free(&graph);
        src_ctx = nullptr;
        sink_ctx = nullptr;
    }
};

FfmpegVideoFilterSession::FfmpegVideoFilterSession() = default;
FfmpegVideoFilterSession::~FfmpegVideoFilterSession() = default;

void FfmpegVideoFilterSession::reset() {
    impl_.reset();
    width_ = 0;
    height_ = 0;
    fps_ = 30.0;
    filter_desc_.clear();
}

bool FfmpegVideoFilterSession::init(
    uint32_t width,
    uint32_t height,
    double fps,
    const std::string& filter_desc,
    std::string& error_out
) {
    reset();
    if (width < 2 || height < 2) {
        error_out = "Invalid video dimensions for FFmpeg filter graph";
        return false;
    }
    if (!validate_ffmpeg_filter_desc(filter_desc, error_out)) {
        return false;
    }

    auto state = std::make_unique<Impl>();
    state->graph = avfilter_graph_alloc();
    if (!state->graph) {
        error_out = "Failed to allocate AVFilterGraph";
        return false;
    }
    state->graph->nb_threads = 0; // auto threads

    const AVFilter* buf_src = avfilter_get_by_name("buffer");
    const AVFilter* fmt_filt = avfilter_get_by_name("format");
    const AVFilter* buf_sink = avfilter_get_by_name("buffersink");
    if (!buf_src || !fmt_filt || !buf_sink) {
        error_out = "libavfilter missing required buffer/format/buffersink filters";
        return false;
    }

    const int fps_num = std::max(1, static_cast<int>(std::lround(fps * 1000.0)));
    std::ostringstream args;
    args << "video_size=" << width << "x" << height
         << ":pix_fmt=" << static_cast<int>(AV_PIX_FMT_RGBA)
         << ":time_base=1/1000000:pixel_aspect=1/1:frame_rate=" << fps_num << "/1000";

    int ret = avfilter_graph_create_filter(&state->src_ctx, buf_src, "in", args.str().c_str(), nullptr, state->graph);
    if (ret < 0) {
        error_out = "Failed to create buffer source: " + av_err_str(ret);
        return false;
    }

    AVFilterContext* fmt_ctx = nullptr;
    ret = avfilter_graph_create_filter(&fmt_ctx, fmt_filt, "fmt_rgba", "pix_fmts=rgba", nullptr, state->graph);
    if (ret < 0) {
        error_out = "Failed to create RGBA format converter: " + av_err_str(ret);
        return false;
    }

    ret = avfilter_graph_create_filter(&state->sink_ctx, buf_sink, "out", nullptr, nullptr, state->graph);
    if (ret < 0) {
        error_out = "Failed to create buffersink: " + av_err_str(ret);
        return false;
    }

    ret = avfilter_link(fmt_ctx, 0, state->sink_ctx, 0);
    if (ret < 0) {
        error_out = "Failed to link format->buffersink: " + av_err_str(ret);
        return false;
    }

    const std::string eff_desc = filter_desc.empty() ? "null" : filter_desc;
    AVFilterInOut* outputs = avfilter_inout_alloc();
    AVFilterInOut* inputs = avfilter_inout_alloc();
    if (!outputs || !inputs) {
        avfilter_inout_free(&outputs);
        avfilter_inout_free(&inputs);
        error_out = "Out of memory allocating AVFilterInOut";
        return false;
    }
    outputs->name = av_strdup("in");
    outputs->filter_ctx = state->src_ctx;
    outputs->pad_idx = 0;
    outputs->next = nullptr;

    inputs->name = av_strdup("out");
    inputs->filter_ctx = fmt_ctx;
    inputs->pad_idx = 0;
    inputs->next = nullptr;

    ret = avfilter_graph_parse_ptr(state->graph, eff_desc.c_str(), &inputs, &outputs, nullptr);
    avfilter_inout_free(&inputs);
    avfilter_inout_free(&outputs);
    if (ret < 0) {
        error_out = "Invalid FFmpeg video filter '" + eff_desc + "': " + av_err_str(ret);
        return false;
    }

    ret = avfilter_graph_config(state->graph, nullptr);
    if (ret < 0) {
        error_out = "FFmpeg video filter graph config failed: " + av_err_str(ret);
        return false;
    }

    state->in_frame = av_frame_alloc();
    state->out_frame = av_frame_alloc();
    if (!state->in_frame || !state->out_frame) {
        error_out = "Failed to allocate AVFrames";
        return false;
    }
    state->in_frame->format = AV_PIX_FMT_RGBA;
    state->in_frame->width = static_cast<int>(width);
    state->in_frame->height = static_cast<int>(height);
    ret = av_frame_get_buffer(state->in_frame, 32);
    if (ret < 0) {
        error_out = "Failed to allocate input video buffer: " + av_err_str(ret);
        return false;
    }

    impl_ = std::move(state);
    width_ = width;
    height_ = height;
    fps_ = std::max(1.0, fps);
    filter_desc_ = eff_desc;
    return true;
}

bool FfmpegVideoFilterSession::process_frame_rgba(
    const std::vector<uint8_t>& in_rgba,
    int64_t pts_us,
    std::vector<uint8_t>& out_rgba,
    std::string& error_out,
    bool allow_eof_flush
) {
    if (!impl_ || !impl_->src_ctx || !impl_->sink_ctx) {
        error_out = "Video filter session not initialized";
        return false;
    }
    const size_t expected_bytes = static_cast<size_t>(width_) * height_ * 4;
    if (in_rgba.size() < expected_bytes) {
        error_out = "Input RGBA frame smaller than initialized dimensions";
        return false;
    }

    int ret = av_frame_make_writable(impl_->in_frame);
    if (ret < 0) {
        error_out = "av_frame_make_writable failed: " + av_err_str(ret);
        return false;
    }
    const size_t row_bytes = static_cast<size_t>(width_) * 4;
    for (uint32_t y = 0; y < height_; ++y) {
        std::memcpy(
            impl_->in_frame->data[0] + static_cast<size_t>(y) * impl_->in_frame->linesize[0],
            in_rgba.data() + static_cast<size_t>(y) * row_bytes,
            row_bytes
        );
    }
    impl_->in_frame->pts = pts_us;

    ret = av_buffersrc_add_frame_flags(impl_->src_ctx, impl_->in_frame, AV_BUFFERSRC_FLAG_KEEP_REF);
    if (ret < 0) {
        error_out = "av_buffersrc_add_frame_flags failed: " + av_err_str(ret);
        return false;
    }

    ret = av_buffersink_get_frame(impl_->sink_ctx, impl_->out_frame);
    if (ret == AVERROR(EAGAIN) && allow_eof_flush) {
        // Flush once if filter held 1 buffered frame (e.g., temporal denoiser on single frame).
        av_buffersrc_add_frame_flags(impl_->src_ctx, nullptr, 0);
        ret = av_buffersink_get_frame(impl_->sink_ctx, impl_->out_frame);
    }
    if (ret < 0) {
        error_out = "av_buffersink_get_frame failed: " + av_err_str(ret);
        return false;
    }

    const uint32_t ow = static_cast<uint32_t>(std::max(1, impl_->out_frame->width));
    const uint32_t oh = static_cast<uint32_t>(std::max(1, impl_->out_frame->height));
    const size_t copy_w = std::min<size_t>(ow, width_);
    const size_t copy_h = std::min<size_t>(oh, height_);
    out_rgba.resize(expected_bytes);
    if (ow < width_ || oh < height_) {
        std::fill(out_rgba.begin(), out_rgba.end(), 0);
    }
    const size_t copy_row_bytes = copy_w * 4;
    for (size_t y = 0; y < copy_h; ++y) {
        std::memcpy(
            out_rgba.data() + y * row_bytes,
            impl_->out_frame->data[0] + y * static_cast<size_t>(impl_->out_frame->linesize[0]),
            copy_row_bytes
        );
    }
    av_frame_unref(impl_->out_frame);
    return true;
}

bool apply_ffmpeg_video_filter_rgba(
    const std::vector<uint8_t>& in_rgba,
    uint32_t width,
    uint32_t height,
    double fps,
    const std::string& filter_desc,
    std::vector<uint8_t>& out_rgba,
    std::string& error_out
) {
    if (filter_desc.empty()) {
        out_rgba = in_rgba;
        return true;
    }
    std::string resolved_desc;
    if (!resolve_ffmpeg_filter_spec(filter_desc, "video", resolved_desc, error_out)) {
        return false;
    }

    struct CachedSession {
        std::string key;
        std::unique_ptr<FfmpegVideoFilterSession> session;
        int64_t pts_counter = 0;
    };
    static std::mutex cache_mu;
    static std::list<CachedSession> lru;
    constexpr size_t kMaxSessions = 6;

    std::ostringstream key_oss;
    key_oss << width << "x" << height << "@" << static_cast<int>(std::lround(fps * 100.0)) << "|" << resolved_desc;
    const std::string key = key_oss.str();

    std::lock_guard<std::mutex> lk(cache_mu);
    std::unique_ptr<FfmpegVideoFilterSession> sess;
    int64_t pts_us = 0;

    for (auto it = lru.begin(); it != lru.end(); ++it) {
        if (it->key == key) {
            lru.splice(lru.begin(), lru, it);
            sess = std::move(it->session);
            pts_us = ++(it->pts_counter) * static_cast<int64_t>(std::llround(1000000.0 / std::max(1.0, fps)));
            break;
        }
    }
    if (!sess) {
        sess = std::make_unique<FfmpegVideoFilterSession>();
        if (!sess->init(width, height, fps, resolved_desc, error_out)) {
            return false;
        }
        CachedSession entry;
        entry.key = key;
        entry.pts_counter = 1;
        pts_us = static_cast<int64_t>(std::llround(1000000.0 / std::max(1.0, fps)));
        lru.push_front(std::move(entry));
        while (lru.size() > kMaxSessions) {
            lru.pop_back();
        }
    }

    const bool ok = sess->process_frame_rgba(in_rgba, pts_us, out_rgba, error_out);
    if (!ok) {
        // Drop broken session (e.g. flushed at EOF) so next call re-initializes cleanly.
        if (!lru.empty() && lru.front().key == key) {
            lru.pop_front();
        }
        return false;
    }
    if (!lru.empty() && lru.front().key == key) {
        lru.front().session = std::move(sess);
    }
    return true;
}

bool apply_ffmpeg_audio_filter_stereo48k(
    std::vector<float>& pcm_interleaved_f32,
    const std::string& filter_desc,
    std::string& error_out
) {
    if (filter_desc.empty() || pcm_interleaved_f32.empty()) return true;
    std::string resolved_desc;
    if (!resolve_ffmpeg_filter_spec(filter_desc, "audio", resolved_desc, error_out)) {
        return false;
    }

    const size_t total_samples = pcm_interleaved_f32.size() / 2;
    if (total_samples == 0) return true;

    AVFilterGraph* graph = avfilter_graph_alloc();
    if (!graph) {
        error_out = "Failed to allocate audio AVFilterGraph";
        return false;
    }
    graph->nb_threads = 0;

    AVFilterContext* src_ctx = nullptr;
    AVFilterContext* afmt_ctx = nullptr;
    AVFilterContext* sink_ctx = nullptr;
    AVFilterInOut* inputs = nullptr;
    AVFilterInOut* outputs = nullptr;
    AVFrame* in_f = nullptr;
    AVFrame* out_f = nullptr;

    auto cleanup = [&]() {
        if (in_f) av_frame_free(&in_f);
        if (out_f) av_frame_free(&out_f);
        if (inputs) avfilter_inout_free(&inputs);
        if (outputs) avfilter_inout_free(&outputs);
        if (graph) avfilter_graph_free(&graph);
    };

    const AVFilter* abuf = avfilter_get_by_name("abuffer");
    const AVFilter* afmt = avfilter_get_by_name("aformat");
    const AVFilter* asink = avfilter_get_by_name("abuffersink");
    if (!abuf || !afmt || !asink) {
        error_out = "libavfilter missing required abuffer/aformat/abuffersink filters";
        cleanup();
        return false;
    }

    int ret = avfilter_graph_create_filter(
        &src_ctx, abuf, "ain",
        "sample_rate=48000:sample_fmt=flt:channel_layout=stereo:time_base=1/48000",
        nullptr, graph
    );
    if (ret < 0) {
        error_out = "abuffer init failed: " + av_err_str(ret);
        cleanup();
        return false;
    }

    ret = avfilter_graph_create_filter(
        &afmt_ctx, afmt, "afmt_f32",
        "sample_fmts=flt:sample_rates=48000:channel_layouts=stereo",
        nullptr, graph
    );
    if (ret < 0) {
        error_out = "aformat init failed: " + av_err_str(ret);
        cleanup();
        return false;
    }

    ret = avfilter_graph_create_filter(&sink_ctx, asink, "aout", nullptr, nullptr, graph);
    if (ret < 0) {
        error_out = "abuffersink init failed: " + av_err_str(ret);
        cleanup();
        return false;
    }

    ret = avfilter_link(afmt_ctx, 0, sink_ctx, 0);
    if (ret < 0) {
        error_out = "aformat->abuffersink link failed: " + av_err_str(ret);
        cleanup();
        return false;
    }

    outputs = avfilter_inout_alloc();
    inputs = avfilter_inout_alloc();
    if (!outputs || !inputs) {
        error_out = "Out of memory allocating audio AVFilterInOut";
        cleanup();
        return false;
    }
    outputs->name = av_strdup("in");
    outputs->filter_ctx = src_ctx;
    outputs->pad_idx = 0;
    outputs->next = nullptr;

    inputs->name = av_strdup("out");
    inputs->filter_ctx = afmt_ctx;
    inputs->pad_idx = 0;
    inputs->next = nullptr;

    ret = avfilter_graph_parse_ptr(graph, resolved_desc.c_str(), &inputs, &outputs, nullptr);
    avfilter_inout_free(&inputs);
    avfilter_inout_free(&outputs);
    if (ret < 0) {
        error_out = "Invalid FFmpeg audio filter '" + resolved_desc + "': " + av_err_str(ret);
        cleanup();
        return false;
    }

    ret = avfilter_graph_config(graph, nullptr);
    if (ret < 0) {
        error_out = "FFmpeg audio filter graph config failed: " + av_err_str(ret);
        cleanup();
        return false;
    }

    in_f = av_frame_alloc();
    out_f = av_frame_alloc();
    if (!in_f || !out_f) {
        error_out = "Failed to allocate audio AVFrames";
        cleanup();
        return false;
    }

    std::vector<float> filtered;
    filtered.reserve(total_samples * 2);

    auto drain_sink = [&]() -> bool {
        while (true) {
            const int gret = av_buffersink_get_frame(sink_ctx, out_f);
            if (gret == AVERROR(EAGAIN) || gret == AVERROR_EOF) return true;
            if (gret < 0) {
                error_out = "av_buffersink_get_frame audio failed: " + av_err_str(gret);
                return false;
            }
            const int n = out_f->nb_samples;
            if (n > 0 && out_f->data[0]) {
                const auto* src_ptr = reinterpret_cast<const float*>(out_f->data[0]);
                filtered.insert(filtered.end(), src_ptr, src_ptr + static_cast<size_t>(n) * 2);
            }
            av_frame_unref(out_f);
        }
    };

    AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
    constexpr size_t kChunk = 4096;
    for (size_t off = 0; off < total_samples; off += kChunk) {
        const size_t n = std::min(kChunk, total_samples - off);
        in_f->format = AV_SAMPLE_FMT_FLT;
        av_channel_layout_copy(&in_f->ch_layout, &stereo);
        in_f->sample_rate = 48000;
        in_f->nb_samples = static_cast<int>(n);
        ret = av_frame_get_buffer(in_f, 0);
        if (ret < 0) {
            error_out = "audio av_frame_get_buffer failed: " + av_err_str(ret);
            cleanup();
            return false;
        }
        std::memcpy(in_f->data[0], pcm_interleaved_f32.data() + off * 2, n * 2 * sizeof(float));
        in_f->pts = static_cast<int64_t>(off);
        ret = av_buffersrc_add_frame_flags(src_ctx, in_f, 0);
        av_frame_unref(in_f);
        if (ret < 0) {
            error_out = "audio av_buffersrc_add_frame failed: " + av_err_str(ret);
            cleanup();
            return false;
        }
        if (!drain_sink()) {
            cleanup();
            return false;
        }
    }

    // Flush EOF completely, then align output length identically to input sample count (0.0ms drift).
    ret = av_buffersrc_add_frame_flags(src_ctx, nullptr, 0);
    if (ret >= 0 && !drain_sink()) {
        cleanup();
        return false;
    }

    cleanup();
    if (filtered.size() > pcm_interleaved_f32.size()) {
        filtered.resize(pcm_interleaved_f32.size());
    } else if (filtered.size() < pcm_interleaved_f32.size()) {
        filtered.resize(pcm_interleaved_f32.size(), 0.0f);
    }
    pcm_interleaved_f32.swap(filtered);
    return true;
}

FfmpegGraphResult run_ffmpeg_filter_graph(const FfmpegGraphRequest& req) {
    FfmpegGraphResult res;
    const auto t0 = std::chrono::steady_clock::now();

    const std::string bin = locate_ffmpeg_cli_path();
    res.ffmpeg_path = bin;
    res.output_path = req.output_path;
    if (bin.empty()) {
        res.error = "FFmpeg CLI binary not found (expected bundled third_party/ffmpeg/bin/ffmpeg.exe)";
        return res;
    }
    if (req.output_path.empty()) {
        res.error = "output_path is required";
        return res;
    }

    std::string err;
    if (!req.filter_complex.empty() && !validate_ffmpeg_filter_desc(req.filter_complex, err)) {
        res.error = err;
        return res;
    }
    if (!req.vf.empty() && !validate_ffmpeg_filter_desc(req.vf, err)) {
        res.error = err;
        return res;
    }
    if (!req.af.empty() && !validate_ffmpeg_filter_desc(req.af, err)) {
        res.error = err;
        return res;
    }

    for (const auto& inp : req.inputs) {
        if (inp.empty()) {
            res.error = "Empty input path in FFmpeg graph request";
            return res;
        }
        // Reject remote protocol URLs; only local filesystem paths allowed (or lavfi testsrc inside filter_complex only via validated local inputs).
        const std::string low = to_lower_copy(inp);
        if (low.find("://") != std::string::npos) {
            res.error = "Remote protocol inputs are forbidden: " + inp;
            return res;
        }
        if (!is_regular_existing_file(utf8_to_path(inp))) {
            res.error = "Input file not found: " + inp;
            return res;
        }
    }

    std::error_code ec;
    const fs::path out_p = utf8_to_path(req.output_path);
    if (out_p.has_parent_path()) {
        fs::create_directories(out_p.parent_path(), ec);
    }

    std::vector<std::string> args;
    args.push_back("-nostdin");
    args.push_back("-y");
    args.push_back("-hide_banner");
    args.push_back("-loglevel");
    args.push_back("error");
    args.push_back("-protocol_whitelist");
    args.push_back("file,pipe");

    for (const auto& inp : req.inputs) {
        args.push_back("-i");
        args.push_back(inp);
    }
    if (!req.filter_complex.empty()) {
        args.push_back("-filter_complex");
        args.push_back(req.filter_complex);
    }
    if (!req.vf.empty()) {
        args.push_back("-vf");
        args.push_back(req.vf);
    }
    if (!req.af.empty()) {
        args.push_back("-af");
        args.push_back(req.af);
    }
    for (const auto& m : req.maps) {
        if (!m.empty()) {
            args.push_back("-map");
            args.push_back(m);
        }
    }
    if (req.fps > 0.0) {
        std::ostringstream fps_ss;
        fps_ss << std::fixed << std::setprecision(3) << req.fps;
        args.push_back("-r");
        args.push_back(fps_ss.str());
    }
    if (!req.video_codec.empty()) {
        args.push_back("-c:v");
        args.push_back(req.video_codec);
    }
    if (!req.audio_codec.empty()) {
        args.push_back("-c:a");
        args.push_back(req.audio_codec);
    }
    if (req.bitrate_kbps > 0) {
        args.push_back("-b:v");
        args.push_back(std::to_string(req.bitrate_kbps) + "k");
    }

    // Strict allowlist for extra_output_args (flags taking 1 value vs standalone flags).
    static const std::array<const char*, 12> kPairFlags = {
        "-frames:v", "-t", "-ss", "-pix_fmt", "-ar", "-ac", "-cq", "-crf", "-preset", "-b:a", "-movflags", "-profile:v"
    };
    static const std::array<const char*, 3> kSoloFlags = {"-an", "-vn", "-shortest"};
    for (size_t i = 0; i < req.extra_output_args.size(); ++i) {
        const std::string& tok = req.extra_output_args[i];
        bool is_solo = false;
        for (const char* sf : kSoloFlags) {
            if (tok == sf) { is_solo = true; break; }
        }
        if (is_solo) {
            args.push_back(tok);
            continue;
        }
        bool is_pair = false;
        for (const char* pf : kPairFlags) {
            if (tok == pf) { is_pair = true; break; }
        }
        if (!is_pair || i + 1 >= req.extra_output_args.size()) {
            res.error = "Unsupported or malformed extra_output_arg: " + tok;
            return res;
        }
        args.push_back(tok);
        args.push_back(req.extra_output_args[++i]);
    }

    args.push_back(req.output_path);

#ifdef _WIN32
    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE err_read = nullptr;
    HANDLE err_write = nullptr;
    if (!CreatePipe(&err_read, &err_write, &sa, 0)) {
        res.error = "Failed to create stderr pipe for ffmpeg process";
        return res;
    }
    SetHandleInformation(err_read, HANDLE_FLAG_INHERIT, 0);

    std::wstring cmdline = quote_win32_arg(utf8_to_wide(bin));
    for (const auto& a : args) {
        cmdline.push_back(L' ');
        cmdline.append(quote_win32_arg(utf8_to_wide(a)));
    }

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput = err_write;
    si.hStdError = err_write;

    PROCESS_INFORMATION pi{};
    const BOOL launched = CreateProcessW(
        nullptr,
        cmdline.data(),
        nullptr,
        nullptr,
        TRUE,
        CREATE_NO_WINDOW,
        nullptr,
        nullptr,
        &si,
        &pi
    );
    CloseHandle(err_write);

    if (!launched) {
        CloseHandle(err_read);
        res.error = "CreateProcessW failed to launch ffmpeg";
        return res;
    }

    const int timeout_ms = std::clamp(req.timeout_sec, 1, 1800) * 1000;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    std::string stderr_buf;
    bool timed_out = false;
    bool process_done = false;

    while (!process_done) {
        DWORD avail = 0;
        if (PeekNamedPipe(err_read, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
            char tmp[4096];
            DWORD got = 0;
            if (ReadFile(err_read, tmp, static_cast<DWORD>(std::min<DWORD>(avail, sizeof(tmp))), &got, nullptr) && got > 0) {
                stderr_buf.append(tmp, got);
                if (stderr_buf.size() > 32768) {
                    stderr_buf.erase(0, stderr_buf.size() - 32768);
                }
            }
            continue;
        }
        const DWORD wait_rc = WaitForSingleObject(pi.hProcess, 40);
        if (wait_rc == WAIT_OBJECT_0) {
            process_done = true;
            // Drain any remaining stderr
            while (PeekNamedPipe(err_read, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
                char tmp[4096];
                DWORD got = 0;
                if (!ReadFile(err_read, tmp, static_cast<DWORD>(std::min<DWORD>(avail, sizeof(tmp))), &got, nullptr) || got == 0) break;
                stderr_buf.append(tmp, got);
            }
            break;
        }
        if (std::chrono::steady_clock::now() >= deadline) {
            timed_out = true;
            TerminateProcess(pi.hProcess, 1);
            WaitForSingleObject(pi.hProcess, 2000);
            break;
        }
    }

    DWORD exit_code = 1;
    GetExitCodeProcess(pi.hProcess, &exit_code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(err_read);

    const auto t1 = std::chrono::steady_clock::now();
    res.elapsed_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    res.exit_code = timed_out ? -1 : static_cast<int>(exit_code);
    if (timed_out) {
        res.error = "FFmpeg filter graph timed out after " + std::to_string(req.timeout_sec) + "s";
        return res;
    }
    if (exit_code != 0) {
        res.error = stderr_buf.empty() ? ("ffmpeg exited with code " + std::to_string(exit_code)) : stderr_buf;
        return res;
    }
#else
    int pipefd[2]{-1, -1};
    if (pipe(pipefd) != 0) {
        res.error = "pipe() failed";
        return res;
    }
    pid_t pid = fork();
    if (pid == 0) {
        close(pipefd[0]);
        dup2(pipefd[1], STDOUT_FILENO);
        dup2(pipefd[1], STDERR_FILENO);
        close(pipefd[1]);
        std::vector<char*> argv;
        argv.push_back(const_cast<char*>(bin.c_str()));
        for (const auto& a : args) argv.push_back(const_cast<char*>(a.c_str()));
        argv.push_back(nullptr);
        execvp(bin.c_str(), argv.data());
        _exit(127);
    }
    close(pipefd[1]);
    fcntl(pipefd[0], F_SETFL, O_NONBLOCK);
    std::string stderr_buf;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(std::clamp(req.timeout_sec, 1, 1800));
    int status = 0;
    bool exited = false;
    bool timed_out = false;
    while (!exited) {
        char tmp[4096];
        ssize_t n = read(pipefd[0], tmp, sizeof(tmp));
        if (n > 0) stderr_buf.append(tmp, static_cast<size_t>(n));
        pid_t w = waitpid(pid, &status, WNOHANG);
        if (w == pid) {
            exited = true;
            while ((n = read(pipefd[0], tmp, sizeof(tmp))) > 0) stderr_buf.append(tmp, static_cast<size_t>(n));
            break;
        }
        if (std::chrono::steady_clock::now() >= deadline) {
            timed_out = true;
            kill(pid, SIGKILL);
            waitpid(pid, &status, 0);
            break;
        }
        usleep(30000);
    }
    close(pipefd[0]);
    const auto t1 = std::chrono::steady_clock::now();
    res.elapsed_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    res.exit_code = (!timed_out && WIFEXITED(status)) ? WEXITSTATUS(status) : -1;
    if (timed_out) {
        res.error = "FFmpeg filter graph timed out";
        return res;
    }
    if (res.exit_code != 0) {
        res.error = stderr_buf.empty() ? ("ffmpeg exited with code " + std::to_string(res.exit_code)) : stderr_buf;
        return res;
    }
#endif

    res.ok = is_regular_existing_file(out_p);
    if (!res.ok && res.error.empty()) {
        res.error = "FFmpeg completed without producing output file: " + req.output_path;
    }
    return res;
}

} // namespace directcut
