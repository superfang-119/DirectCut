#include "directcut/media_engine.hpp"
#include "directcut/color_grade.hpp"
#include "directcut/room_io.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <thread>
#include <unordered_map>

#include <nlohmann/json.hpp>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/display.h>
#include <libavutil/mathematics.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>
}

namespace fs = std::filesystem;

namespace directcut {

PlaybackGate& PlaybackGate::shared() {
    static PlaybackGate g;
    return g;
}

void PlaybackGate::begin_playback() {
    active_players_.fetch_add(1, std::memory_order_release);
}

void PlaybackGate::end_playback() {
    int cur = active_players_.load(std::memory_order_acquire);
    while (cur > 0) {
        if (active_players_.compare_exchange_weak(
                cur, cur - 1, std::memory_order_acq_rel, std::memory_order_acquire)) {
            if (cur == 1) {
                std::lock_guard<std::mutex> lk(mu_);
                cv_.notify_all();
            }
            return;
        }
    }
    // Already at 0: clamp at 0 to prevent negative underflow while waking any waiters.
    std::lock_guard<std::mutex> lk(mu_);
    cv_.notify_all();
}

void PlaybackGate::wait_until_idle() {
    if (!is_playing()) return;
    std::unique_lock<std::mutex> lk(mu_);
    cv_.wait(lk, [this] { return !is_playing(); });
}

BlockingWork::BlockingWork(size_t max_concurrency) {
    if (max_concurrency > 0) {
        max_concurrency_ = max_concurrency;
    } else {
        const unsigned hc = std::thread::hardware_concurrency();
        max_concurrency_ = static_cast<size_t>(std::clamp(hc > 0 ? (hc / 2u) : 4u, 2u, 6u));
    }
}

BlockingWork& BlockingWork::shared() {
    static BlockingWork pool(0);
    return pool;
}

BlockingWork::Permit BlockingWork::acquire() {
    std::unique_lock<std::mutex> lk(mu_);
    cv_.wait(lk, [this] { return active_ < max_concurrency_; });
    ++active_;
    return Permit(this);
}

BlockingWork::Permit BlockingWork::try_acquire_for(std::chrono::milliseconds timeout) {
    std::unique_lock<std::mutex> lk(mu_);
    if (!cv_.wait_for(lk, timeout, [this] { return active_ < max_concurrency_; })) {
        return Permit();
    }
    ++active_;
    return Permit(this);
}

size_t BlockingWork::active_count() const {
    std::lock_guard<std::mutex> lk(mu_);
    return active_;
}

void BlockingWork::release_slot() {
    {
        std::lock_guard<std::mutex> lk(mu_);
        if (active_ > 0) --active_;
    }
    cv_.notify_one();
}

std::string media_cache_root() {
    if (const std::string ov = get_env_directcut("CACHE_DIR"); !ov.empty()) {
        fs::path p = utf8_to_path(ov);
        std::error_code ec;
        fs::create_directories(p, ec);
        return path_to_generic_utf8(p);
    }
    fs::path base;
#ifdef _WIN32
    if (const char* la = std::getenv("LOCALAPPDATA"); la && *la) {
        base = utf8_to_path(la) / "DirectCut" / "MediaCache";
    } else {
        base = fs::temp_directory_path() / "DirectCutMediaCache";
    }
#else
    if (const char* home = std::getenv("HOME"); home && *home) {
        base = fs::path(home) / ".cache" / "DirectCut" / "MediaCache";
    } else {
        base = fs::temp_directory_path() / "DirectCutMediaCache";
    }
#endif
    std::error_code ec;
    fs::create_directories(base, ec);
    return path_to_generic_utf8(base);
}

std::string media_file_stamp_key(const std::string& file_path) {
    std::string norm = file_path;
    for (char& ch : norm) {
        if (ch == '\\') ch = '/';
    }
    std::error_code ec;
    const fs::path fp = utf8_to_path(file_path);
    int64_t mtime = 0;
    uint64_t fsize = 0;
    if (fs::exists(fp, ec)) {
        mtime = fs::last_write_time(fp, ec).time_since_epoch().count();
        fsize = fs::file_size(fp, ec);
    }
    const std::string payload = norm + "|" + std::to_string(mtime) + "|" + std::to_string(fsize);
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : payload) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ULL;
    }
    std::ostringstream oss;
    oss << std::hex << std::setfill('0') << std::setw(16) << h;
    return oss.str();
}

namespace {

std::string av_err_str(int errnum) {
    char buf[AV_ERROR_MAX_STRING_SIZE]{};
    av_strerror(errnum, buf, sizeof(buf));
    return std::string(buf);
}

bool is_still_image_ext(const std::string& ext_lower) {
    return ext_lower == ".png" || ext_lower == ".jpg" || ext_lower == ".jpeg" ||
           ext_lower == ".webp" || ext_lower == ".bmp" || ext_lower == ".tif" || ext_lower == ".tiff";
}

uint16_t rd_be16(const uint8_t* p) {
    return static_cast<uint16_t>((static_cast<uint16_t>(p[0]) << 8) | p[1]);
}

uint32_t rd_be32(const uint8_t* p) {
    return (static_cast<uint32_t>(p[0]) << 24) | (static_cast<uint32_t>(p[1]) << 16) |
           (static_cast<uint32_t>(p[2]) << 8) | static_cast<uint32_t>(p[3]);
}

uint32_t rd_le32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}

/// Zero-FFmpeg header-only dimension probe for PNG / JPEG / WebP / BMP (~0.05ms per image).
bool fast_probe_image_header(const fs::path& p, int& out_w, int& out_h, std::string& out_codec) {
    std::ifstream ifs(p, std::ios::binary);
    if (!ifs) return false;

    std::array<uint8_t, 65536> buf{};
    ifs.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
    const size_t n = static_cast<size_t>(ifs.gcount());
    if (n < 24) return false;

    // PNG: 8-byte signature + IHDR chunk
    static constexpr uint8_t kPngSig[8] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
    if (std::memcmp(buf.data(), kPngSig, 8) == 0 && std::memcmp(buf.data() + 12, "IHDR", 4) == 0) {
        const uint32_t w = rd_be32(buf.data() + 16);
        const uint32_t h = rd_be32(buf.data() + 20);
        if (w > 0 && h > 0 && w <= 65536 && h <= 65536) {
            out_w = static_cast<int>(w);
            out_h = static_cast<int>(h);
            out_codec = "png";
            return true;
        }
    }

    // BMP: 'BM' + BITMAPINFOHEADER
    if (n >= 26 && buf[0] == 'B' && buf[1] == 'M' && rd_le32(buf.data() + 14) >= 40) {
        const int32_t w = static_cast<int32_t>(rd_le32(buf.data() + 18));
        const int32_t h = std::abs(static_cast<int32_t>(rd_le32(buf.data() + 22)));
        if (w > 0 && h > 0 && w <= 65536 && h <= 65536) {
            out_w = w;
            out_h = h;
            out_codec = "bmp";
            return true;
        }
    }

    // WebP: RIFF....WEBP (VP8X / VP8 / VP8L)
    if (n >= 30 && std::memcmp(buf.data(), "RIFF", 4) == 0 && std::memcmp(buf.data() + 8, "WEBP", 4) == 0) {
        if (std::memcmp(buf.data() + 12, "VP8X", 4) == 0) {
            const uint32_t w = 1u + (buf[24] | (static_cast<uint32_t>(buf[25]) << 8) | (static_cast<uint32_t>(buf[26]) << 16));
            const uint32_t h = 1u + (buf[27] | (static_cast<uint32_t>(buf[28]) << 8) | (static_cast<uint32_t>(buf[29]) << 16));
            if (w > 0 && h > 0) { out_w = static_cast<int>(w); out_h = static_cast<int>(h); out_codec = "webp"; return true; }
        } else if (std::memcmp(buf.data() + 12, "VP8 ", 4) == 0 && buf[23] == 0x9D && buf[24] == 0x01 && buf[25] == 0x2A) {
            const uint32_t w = (buf[26] | (static_cast<uint32_t>(buf[27]) << 8)) & 0x3FFFu;
            const uint32_t h = (buf[28] | (static_cast<uint32_t>(buf[29]) << 8)) & 0x3FFFu;
            if (w > 0 && h > 0) { out_w = static_cast<int>(w); out_h = static_cast<int>(h); out_codec = "webp"; return true; }
        } else if (std::memcmp(buf.data() + 12, "VP8L", 4) == 0 && buf[20] == 0x2F) {
            const uint32_t bits = rd_le32(buf.data() + 21);
            const uint32_t w = (bits & 0x3FFFu) + 1u;
            const uint32_t h = ((bits >> 14) & 0x3FFFu) + 1u;
            if (w > 0 && h > 0) { out_w = static_cast<int>(w); out_h = static_cast<int>(h); out_codec = "webp"; return true; }
        }
    }

    // JPEG: SOI (FF D8) + scan for SOF0..SOF15
    if (buf[0] == 0xFF && buf[1] == 0xD8) {
        size_t pos = 2;
        while (pos + 4 <= n) {
            while (pos < n && buf[pos] != 0xFF) ++pos;
            while (pos < n && buf[pos] == 0xFF) ++pos;
            if (pos >= n) break;
            const uint8_t marker = buf[pos++];
            if (marker == 0xD9 || marker == 0xDA) break; // EOI or SOS
            if ((marker >= 0xD0 && marker <= 0xD7) || marker == 0x01) continue;
            if (pos + 2 > n) break;
            const uint16_t seg_len = rd_be16(buf.data() + pos);
            if (seg_len < 2 || pos + seg_len > n) break;
            const bool is_sof =
                (marker >= 0xC0 && marker <= 0xC3) ||
                (marker >= 0xC5 && marker <= 0xC7) ||
                (marker >= 0xC9 && marker <= 0xCB) ||
                (marker >= 0xCD && marker <= 0xCF);
            if (is_sof && seg_len >= 7) {
                const uint16_t h = rd_be16(buf.data() + pos + 3);
                const uint16_t w = rd_be16(buf.data() + pos + 5);
                if (w > 0 && h > 0) {
                    out_w = static_cast<int>(w);
                    out_h = static_cast<int>(h);
                    out_codec = "mjpeg";
                    return true;
                }
            }
            pos += seg_len;
        }
    }
    return false;
}

AVFormatContext* open_fast_format(const std::string& file_path, int* err_out = nullptr) {
    AVFormatContext* fmt = avformat_alloc_context();
    if (!fmt) {
        if (err_out) *err_out = AVERROR(ENOMEM);
        return nullptr;
    }
    // Cap header probe window so long multi-gigabyte MP4/MKV files open in ~1-3ms.
    fmt->probesize = 262144;
    fmt->max_analyze_duration = 500000;
    const int err = avformat_open_input(&fmt, file_path.c_str(), nullptr, nullptr);
    if (err < 0 || !fmt) {
        if (err_out) *err_out = err;
        return nullptr;
    }
    if (err_out) *err_out = 0;
    return fmt;
}

uint32_t make_even_dim(uint32_t v) {
    return std::max<uint32_t>(2, (v / 2) * 2);
}

int extract_cw_rotation_deg(const AVCodecParameters* vp) {
    if (!vp) return 0;
    if (const AVPacketSideData* sd = av_packet_side_data_get(
            vp->coded_side_data, vp->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX)) {
        if (sd->size >= 9 * sizeof(int32_t)) {
            const double rot = -av_display_rotation_get(reinterpret_cast<const int32_t*>(sd->data));
            int deg = static_cast<int>(std::lround(rot / 90.0)) * 90 % 360;
            if (deg < 0) deg += 360;
            return deg;
        }
    }
    return 0;
}

double extract_valid_sar(AVRational stream_sar, AVRational codec_sar) {
    AVRational sar = (stream_sar.num > 0 && stream_sar.den > 0) ? stream_sar : codec_sar;
    if (sar.num > 0 && sar.den > 0 && sar.num != sar.den) {
        const double ratio = static_cast<double>(sar.num) / static_cast<double>(sar.den);
        if (ratio >= 0.25 && ratio <= 4.0) return ratio;
    }
    return 1.0;
}

void rotate_rgba_cw(
    const std::vector<uint8_t>& src,
    uint32_t src_w,
    uint32_t src_h,
    int cw_deg,
    std::vector<uint8_t>& dst,
    uint32_t& dst_w,
    uint32_t& dst_h
) {
    if (cw_deg == 90) {
        dst_w = src_h;
        dst_h = src_w;
        dst.resize(static_cast<size_t>(dst_w) * dst_h * 4);
        for (uint32_t dy = 0; dy < dst_h; ++dy) {
            for (uint32_t dx = 0; dx < dst_w; ++dx) {
                const uint32_t sx = dy;
                const uint32_t sy = src_h - 1 - dx;
                std::memcpy(&dst[(static_cast<size_t>(dy) * dst_w + dx) * 4],
                            &src[(static_cast<size_t>(sy) * src_w + sx) * 4], 4);
            }
        }
    } else if (cw_deg == 270) {
        dst_w = src_h;
        dst_h = src_w;
        dst.resize(static_cast<size_t>(dst_w) * dst_h * 4);
        for (uint32_t dy = 0; dy < dst_h; ++dy) {
            for (uint32_t dx = 0; dx < dst_w; ++dx) {
                const uint32_t sx = src_w - 1 - dy;
                const uint32_t sy = dx;
                std::memcpy(&dst[(static_cast<size_t>(dy) * dst_w + dx) * 4],
                            &src[(static_cast<size_t>(sy) * src_w + sx) * 4], 4);
            }
        }
    } else if (cw_deg == 180) {
        dst_w = src_w;
        dst_h = src_h;
        dst.resize(static_cast<size_t>(dst_w) * dst_h * 4);
        for (uint32_t dy = 0; dy < dst_h; ++dy) {
            for (uint32_t dx = 0; dx < dst_w; ++dx) {
                const uint32_t sx = src_w - 1 - dx;
                const uint32_t sy = src_h - 1 - dy;
                std::memcpy(&dst[(static_cast<size_t>(dy) * dst_w + dx) * 4],
                            &src[(static_cast<size_t>(sy) * src_w + sx) * 4], 4);
            }
        }
    } else {
        dst_w = src_w;
        dst_h = src_h;
        dst = src;
    }
}

bool pix_fmt_has_alpha(AVPixelFormat fmt) {
    return fmt == AV_PIX_FMT_RGBA || fmt == AV_PIX_FMT_BGRA ||
           fmt == AV_PIX_FMT_ARGB || fmt == AV_PIX_FMT_ABGR ||
           fmt == AV_PIX_FMT_YA8 || fmt == AV_PIX_FMT_YUVA420P ||
           fmt == AV_PIX_FMT_YUVA444P || fmt == AV_PIX_FMT_RGBA64LE ||
           fmt == AV_PIX_FMT_RGBA64BE || fmt == AV_PIX_FMT_PAL8;
}

std::string to_lower_copy(std::string s) {
    for (char& ch : s) {
        if (static_cast<unsigned char>(ch) < 0x80) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return s;
}

SourceColorSpace detect_source_color_space(const AVFormatContext* fmt, const AVStream* vs) {
    auto scan_dict = [](const AVDictionary* dict) -> std::optional<SourceColorSpace> {
        if (!dict) return std::nullopt;
        const AVDictionaryEntry* tag = nullptr;
        while ((tag = av_dict_get(dict, "", tag, AV_DICT_IGNORE_SUFFIX)) != nullptr) {
            if (!tag->key || !tag->value) continue;
            const std::string k = to_lower_copy(tag->key);
            const std::string v = to_lower_copy(tag->value);
            if (v.find("apple-log") != std::string::npos || v.find("applelog") != std::string::npos) {
                if (v.find("wide-gamut") != std::string::npos || v.find("apple-log2") != std::string::npos ||
                    v.find("applelog2") != std::string::npos || v.find("log2") != std::string::npos) {
                    return SourceColorSpace::AppleLog2;
                }
                return SourceColorSpace::AppleLog;
            }
            if (k.find("com.apple.quicktime.camera.log") != std::string::npos ||
                k.find("logtransferfunction") != std::string::npos ||
                k.find("log_transfer_function") != std::string::npos) {
                if (!v.empty() && v != "0" && v != "false" && v != "none") {
                    if (v.find("wide-gamut") != std::string::npos || v.find("2") != std::string::npos) {
                        return SourceColorSpace::AppleLog2;
                    }
                    return SourceColorSpace::AppleLog;
                }
            }
        }
        return std::nullopt;
    };

    if (vs) {
        if (auto from_stream = scan_dict(vs->metadata)) return *from_stream;
    }
    if (fmt) {
        if (auto from_fmt = scan_dict(fmt->metadata)) return *from_fmt;
    }
    if (vs && vs->codecpar) {
        if (vs->codecpar->color_trc == AVCOL_TRC_ARIB_STD_B67) return SourceColorSpace::HLG;
        if (vs->codecpar->color_trc == AVCOL_TRC_SMPTE2084) return SourceColorSpace::PQ;
    }
    return SourceColorSpace::Standard;
}

} // namespace

MediaProbeResult probe_media_file(const std::string& file_path) {
    MediaProbeResult res;
    const fs::path p = utf8_to_path(file_path);
    std::string ext = path_to_utf8(p.extension());
    std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });

    // Fast header-only path for common still images (avoids FFmpeg init entirely).
    if (is_still_image_ext(ext)) {
        int img_w = 0, img_h = 0;
        std::string img_codec;
        if (fast_probe_image_header(p, img_w, img_h, img_codec)) {
            MediaAsset asset;
            asset.id = generate_uuid();
            asset.path = file_path;
            asset.name = path_to_utf8(p.filename());
            asset.kind = MediaKind::Image;
            asset.duration = 5.0;
            asset.width = img_w;
            asset.height = img_h;
            asset.fps = 30.0;
            asset.has_audio = false;
            res.video_codec = std::move(img_codec);
            res.asset = std::move(asset);
            res.ok = true;
            return res;
        }
    }

    int err = 0;
    AVFormatContext* fmt = open_fast_format(file_path, &err);
    if (!fmt) {
        res.error = "avformat_open_input failed: " + av_err_str(err);
        return res;
    }

    err = avformat_find_stream_info(fmt, nullptr);
    if (err < 0) {
        avformat_close_input(&fmt);
        res.error = "avformat_find_stream_info failed: " + av_err_str(err);
        return res;
    }

    int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    int a_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);

    // Ignore attached album cover art on audio files.
    if (v_idx >= 0 && (fmt->streams[v_idx]->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
        v_idx = -1;
    }

    MediaAsset asset;
    asset.id = generate_uuid();
    asset.path = file_path;
    asset.name = path_to_utf8(p.filename());
    asset.has_audio = (a_idx >= 0);

    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        asset.duration = static_cast<double>(fmt->duration) / AV_TIME_BASE;
    }

    if (v_idx >= 0) {
        AVStream* vs = fmt->streams[v_idx];
        AVCodecParameters* vp = vs->codecpar;
        const double sar = extract_valid_sar(vs->sample_aspect_ratio, vp->sample_aspect_ratio);
        int disp_w = static_cast<int>(std::lround(std::max(1, vp->width) * sar));
        int disp_h = std::max(1, vp->height);
        const AVCodecDescriptor* desc = avcodec_descriptor_get(vp->codec_id);
        if (desc && desc->name) res.video_codec = desc->name;

        AVRational fr = av_guess_frame_rate(fmt, vs, nullptr);
        if (fr.num > 0 && fr.den > 0) {
            asset.fps = av_q2d(fr);
        } else {
            asset.fps = 30.0;
        }
        // Detect Variable Frame Rate (VFR) by comparing stream avg_frame_rate vs nominal r_frame_rate.
        const double avg_f = (vs->avg_frame_rate.num > 0 && vs->avg_frame_rate.den > 0) ? av_q2d(vs->avg_frame_rate) : 0.0;
        const double r_f   = (vs->r_frame_rate.num > 0 && vs->r_frame_rate.den > 0) ? av_q2d(vs->r_frame_rate) : 0.0;
        res.avg_fps = avg_f;
        res.r_fps = r_f;
        if (avg_f > 1.0 && avg_f < 240.0 && r_f > 1.0 && r_f < 240.0) {
            const double ratio = std::max(avg_f, r_f) / std::min(avg_f, r_f);
            res.vfr_ratio = ratio;
            if (ratio > 1.03 && !is_still_image_ext(ext)) {
                res.is_vfr = true;
                std::ostringstream voss;
                voss << std::fixed << std::setprecision(2)
                     << "Variable frame rate detected (avg " << avg_f << " fps vs nominal " << r_f
                     << " fps, ratio " << ratio << "x). Consider transcoding to CFR if long-form A/V drift occurs.";
                res.vfr_note = voss.str();
            }
        }

        // Apply display matrix rotation (e.g. phone portrait videos stored as 1920x1080 + 90/270 deg).
        res.rotation_deg = extract_cw_rotation_deg(vp);
        if (res.rotation_deg == 90 || res.rotation_deg == 270) {
            std::swap(disp_w, disp_h);
        }
        asset.width = disp_w;
        asset.height = disp_h;
        asset.source_color = detect_source_color_space(fmt, vs);

        if (is_still_image_ext(ext) || (vs->nb_frames == 1 && asset.duration < 0.1)) {
            asset.kind = MediaKind::Image;
            if (asset.duration <= 0.0) asset.duration = 5.0;
        } else {
            asset.kind = MediaKind::Video;
        }
    } else if (a_idx >= 0) {
        asset.kind = MediaKind::Audio;
        asset.width = 0;
        asset.height = 0;
        asset.fps = 30.0;
    } else {
        avformat_close_input(&fmt);
        res.error = "File contains no decodable video or audio stream";
        return res;
    }

    if (a_idx >= 0) {
        const AVCodecDescriptor* adesc = avcodec_descriptor_get(fmt->streams[a_idx]->codecpar->codec_id);
        if (adesc && adesc->name) res.audio_codec = adesc->name;
    }

    auto read_creation_tag = [](const AVDictionary* dict) -> std::string {
        if (!dict) return "";
        if (const AVDictionaryEntry* e = av_dict_get(dict, "com.apple.quicktime.creationdate", nullptr, AV_DICT_IGNORE_SUFFIX)) {
            if (e->value && *e->value) return e->value;
        }
        if (const AVDictionaryEntry* e = av_dict_get(dict, "creation_time", nullptr, AV_DICT_IGNORE_SUFFIX)) {
            if (e->value && *e->value) return e->value;
        }
        return "";
    };
    if (v_idx >= 0) res.creation_time = read_creation_tag(fmt->streams[v_idx]->metadata);
    if (res.creation_time.empty()) res.creation_time = read_creation_tag(fmt->metadata);

    avformat_close_input(&fmt);
    res.asset = std::move(asset);
    res.ok = true;
    return res;
}

namespace {

const std::vector<uint8_t>& get_source_color_lut64(SourceColorSpace cs) {
    static std::mutex mu;
    static std::unordered_map<int, std::vector<uint8_t>> cache;
    std::lock_guard<std::mutex> lk(mu);
    auto& lut = cache[static_cast<int>(cs)];
    if (lut.empty()) {
        lut = bake_source_color_lut64_rgba8(cs);
    }
    return lut;
}

void apply_lut_rgba_inplace(std::vector<uint8_t>& rgba, const std::vector<uint8_t>& lut, int N) {
    if (N < 2 || rgba.size() < 4 || lut.size() < static_cast<size_t>(N) * N * N * 4) return;
    const float kScale = static_cast<float>(N - 1) / 255.0f;
    const size_t total = rgba.size();
    for (size_t i = 0; i + 3 < total; i += 4) {
        const float fr = static_cast<float>(rgba[i + 0]) * kScale;
        const float fg = static_cast<float>(rgba[i + 1]) * kScale;
        const float fb = static_cast<float>(rgba[i + 2]) * kScale;
        const int r0 = std::min(N - 1, static_cast<int>(fr));
        const int g0 = std::min(N - 1, static_cast<int>(fg));
        const int b0 = std::min(N - 1, static_cast<int>(fb));
        const int r1 = std::min(N - 1, r0 + 1);
        const int g1 = std::min(N - 1, g0 + 1);
        const int b1 = std::min(N - 1, b0 + 1);
        const float dr = fr - static_cast<float>(r0);
        const float dg = fg - static_cast<float>(g0);
        const float db = fb - static_cast<float>(b0);

        auto idx = [N](int r, int g, int b) -> size_t {
            return (static_cast<size_t>(b * N + g) * N + static_cast<size_t>(r)) * 4u;
        };
        const size_t i000 = idx(r0, g0, b0), i100 = idx(r1, g0, b0);
        const size_t i010 = idx(r0, g1, b0), i110 = idx(r1, g1, b0);
        const size_t i001 = idx(r0, g0, b1), i101 = idx(r1, g0, b1);
        const size_t i011 = idx(r0, g1, b1), i111 = idx(r1, g1, b1);

        for (int ch = 0; ch < 3; ++ch) {
            const float c00 = lut[i000 + ch] * (1.0f - dr) + lut[i100 + ch] * dr;
            const float c10 = lut[i010 + ch] * (1.0f - dr) + lut[i110 + ch] * dr;
            const float c01 = lut[i001 + ch] * (1.0f - dr) + lut[i101 + ch] * dr;
            const float c11 = lut[i011 + ch] * (1.0f - dr) + lut[i111 + ch] * dr;
            const float c0 = c00 * (1.0f - dg) + c10 * dg;
            const float c1 = c01 * (1.0f - dg) + c11 * dg;
            const float v = c0 * (1.0f - db) + c1 * db;
            rgba[i + ch] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(v)), 0, 255));
        }
    }
}

void apply_source_color_rgba_inplace(std::vector<uint8_t>& rgba, SourceColorSpace cs) {
    if (cs == SourceColorSpace::Standard || rgba.size() < 4) return;
    apply_lut_rgba_inplace(rgba, get_source_color_lut64(cs), 64);
}

std::string fnv1a64_hex(const std::string& payload) {
    uint64_t h = 14695981039346656037ULL;
    for (unsigned char c : payload) {
        h ^= static_cast<uint64_t>(c);
        h *= 1099511628211ULL;
    }
    std::ostringstream oss;
    oss << std::hex << std::setfill('0') << std::setw(16) << h;
    return oss.str();
}

std::optional<ColorGrade> parse_filmstrip_grade_json(const std::string& grade_json) {
    if (grade_json.empty()) return std::nullopt;
    try {
        nlohmann::json j = nlohmann::json::parse(grade_json);
        if (!j.is_object()) return std::nullopt;
        ColorGrade g;
        g.off = j.value("off", false);
        if (g.off) return std::nullopt;

        auto read_str = [&](const char* k) -> std::string {
            return (j.contains(k) && j[k].is_string()) ? j[k].get<std::string>() : "";
        };
        const std::string lut_p = !read_str("lutPath").empty() ? read_str("lutPath") : read_str("lut_path");
        const std::string look_s = read_str("look");
        if (!lut_p.empty()) g.look = lut_p;
        else if (!look_s.empty()) g.look = look_s;

        if (j.contains("lookIntensity") && j["lookIntensity"].is_number()) g.look_intensity = j["lookIntensity"].get<double>();
        else if (j.contains("look_intensity") && j["look_intensity"].is_number()) g.look_intensity = j["look_intensity"].get<double>();

        if (j.contains("exposure") && j["exposure"].is_number()) g.exposure = j["exposure"].get<double>();
        if (j.contains("contrast") && j["contrast"].is_number()) g.contrast = j["contrast"].get<double>();
        if (j.contains("saturation") && j["saturation"].is_number()) g.saturation = j["saturation"].get<double>();
        if (j.contains("temperature") && j["temperature"].is_number()) g.temperature = j["temperature"].get<double>();
        if (j.contains("tint") && j["tint"].is_number()) g.tint = j["tint"].get<double>();

        if (j.contains("shadowsLevel") && j["shadowsLevel"].is_number()) g.shadows_level = j["shadowsLevel"].get<double>();
        else if (j.contains("shadows_level") && j["shadows_level"].is_number()) g.shadows_level = j["shadows_level"].get<double>();
        if (j.contains("midtonesLevel") && j["midtonesLevel"].is_number()) g.midtones_level = j["midtonesLevel"].get<double>();
        else if (j.contains("midtones_level") && j["midtones_level"].is_number()) g.midtones_level = j["midtones_level"].get<double>();
        if (j.contains("highlightsLevel") && j["highlightsLevel"].is_number()) g.highlights_level = j["highlightsLevel"].get<double>();
        else if (j.contains("highlights_level") && j["highlights_level"].is_number()) g.highlights_level = j["highlights_level"].get<double>();

        auto read_wheel_or_level = [&](const char* k, WheelPoint& w, double& lvl) {
            if (!j.contains(k)) return;
            const auto& v = j[k];
            if (v.is_number()) {
                lvl = v.get<double>();
            } else if (v.is_object()) {
                if (v.contains("x") && v["x"].is_number()) w.x = v["x"].get<double>();
                if (v.contains("y") && v["y"].is_number()) w.y = v["y"].get<double>();
            } else if (v.is_array() && v.size() >= 2 && v[0].is_number() && v[1].is_number()) {
                w.x = v[0].get<double>();
                w.y = v[1].get<double>();
            }
        };
        read_wheel_or_level("shadows", g.shadows, g.shadows_level);
        read_wheel_or_level("midtones", g.midtones, g.midtones_level);
        read_wheel_or_level("highlights", g.highlights, g.highlights_level);

        if (g.is_neutral()) return std::nullopt;
        return g;
    } catch (...) {
        return std::nullopt;
    }
}

struct ThumbBackoffEntry {
    int failures = 0;
    int64_t mtime = -1;
    std::chrono::steady_clock::time_point next_allowed{};
};

std::mutex& thumb_backoff_mutex() {
    static std::mutex mu;
    return mu;
}

std::unordered_map<std::string, ThumbBackoffEntry>& thumb_backoff_map() {
    static std::unordered_map<std::string, ThumbBackoffEntry> m;
    return m;
}

int64_t file_mtime_safe(const std::string& file_path) {
    std::error_code ec;
    const fs::path fp = utf8_to_path(file_path);
    return fs::exists(fp, ec) ? fs::last_write_time(fp, ec).time_since_epoch().count() : -1;
}

bool thumb_is_backed_off(const std::string& file_path) {
    const int64_t mtime = file_mtime_safe(file_path);
    std::lock_guard<std::mutex> lk(thumb_backoff_mutex());
    auto it = thumb_backoff_map().find(file_path);
    if (it == thumb_backoff_map().end()) return false;
    if (it->second.mtime != mtime) {
        thumb_backoff_map().erase(it);
        return false;
    }
    return std::chrono::steady_clock::now() < it->second.next_allowed;
}

void thumb_record_outcome(const std::string& file_path, bool ok) {
    const int64_t mtime = file_mtime_safe(file_path);
    std::lock_guard<std::mutex> lk(thumb_backoff_mutex());
    auto& m = thumb_backoff_map();
    if (ok) {
        m.erase(file_path);
        return;
    }
    if (m.size() > 512) m.clear();
    auto& e = m[file_path];
    if (e.mtime != mtime) {
        e.failures = 0;
        e.mtime = mtime;
    }
    e.failures = std::min(5, e.failures + 1);
    // Exponential backoff: 500ms, 1000ms, 2000ms, 4000ms, 8000ms (max 5 retries cap).
    const int ms = 500 << (e.failures - 1);
    e.next_allowed = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
}

SourceColorSpace detect_file_source_color_cached(const std::string& file_path) {
    struct Entry {
        int64_t mtime = -1;
        SourceColorSpace cs = SourceColorSpace::Standard;
    };
    static std::mutex mu;
    static std::unordered_map<std::string, Entry> cache;

    std::error_code ec;
    const fs::path fp = utf8_to_path(file_path);
    const int64_t mtime = fs::exists(fp, ec) ? fs::last_write_time(fp, ec).time_since_epoch().count() : -1;
    {
        std::lock_guard<std::mutex> lk(mu);
        auto it = cache.find(file_path);
        if (it != cache.end() && it->second.mtime == mtime) return it->second.cs;
    }

    SourceColorSpace cs = SourceColorSpace::Standard;
    AVFormatContext* fmt = open_fast_format(file_path);
    if (fmt) {
        if (avformat_find_stream_info(fmt, nullptr) >= 0) {
            const int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
            if (v_idx >= 0) {
                cs = detect_source_color_space(fmt, fmt->streams[v_idx]);
            }
        }
        avformat_close_input(&fmt);
    }

    {
        std::lock_guard<std::mutex> lk(mu);
        if (cache.size() > 512) cache.clear();
        cache[file_path] = {mtime, cs};
    }
    return cs;
}

} // namespace

std::vector<uint8_t> render_thumbnail_jpeg(
    const std::string& file_path,
    double time_sec,
    uint32_t max_long_edge,
    int quality
) {
    if (thumb_is_backed_off(file_path)) return {};
    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();
    StallGuard guard(15.0);

    std::vector<uint8_t> jpeg;
    AVFormatContext* fmt = open_fast_format(file_path);
    if (!fmt) {
        thumb_record_outcome(file_path, false);
        return jpeg;
    }

    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        thumb_record_outcome(file_path, false);
        return jpeg;
    }

    const int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (v_idx < 0 || (fmt->streams[v_idx]->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
        avformat_close_input(&fmt);
        thumb_record_outcome(file_path, false);
        return jpeg;
    }

    AVStream* vs = fmt->streams[v_idx];
    const SourceColorSpace src_cs = detect_source_color_space(fmt, vs);
    const AVCodec* dec_codec = avcodec_find_decoder(vs->codecpar->codec_id);
    if (!dec_codec) {
        avformat_close_input(&fmt);
        return jpeg;
    }

    AVCodecContext* dec = avcodec_alloc_context3(dec_codec);
    if (!dec || avcodec_parameters_to_context(dec, vs->codecpar) < 0) {
        if (dec) avcodec_free_context(&dec);
        avformat_close_input(&fmt);
        return jpeg;
    }
    // Bound per-decoder threads so 4 concurrent thumbnail workers don't oversubscribe CPU.
    dec->thread_count = 2;
    if (avcodec_open2(dec, dec_codec, nullptr) < 0) {
        avcodec_free_context(&dec);
        avformat_close_input(&fmt);
        return jpeg;
    }

    const double duration_sec = (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0)
        ? static_cast<double>(fmt->duration) / AV_TIME_BASE
        : 0.0;
    const double tb = av_q2d(vs->time_base);
    double target = std::max(0.0, time_sec);
    if (duration_sec > 0.1) {
        target = std::min(target, std::max(0.0, duration_sec - 0.05));
        if (target > 0.05 && tb > 0.0) {
            const int64_t seek_ts = static_cast<int64_t>(target / tb);
            av_seek_frame(fmt, v_idx, seek_ts, AVSEEK_FLAG_BACKWARD);
            avcodec_flush_buffers(dec);
        }
    } else {
        target = 0.0;
    }

    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    AVFrame* best = av_frame_alloc();
    bool got_frame = false;
    int decoded_frames = 0;
    constexpr int kMaxThumbFrames = 12;

    auto consume = [&]() -> bool {
        while (avcodec_receive_frame(dec, frame) >= 0) {
            const int64_t raw_pts = (frame->best_effort_timestamp != AV_NOPTS_VALUE)
                ? frame->best_effort_timestamp
                : frame->pts;
            const double pts = (raw_pts != AV_NOPTS_VALUE && tb > 0.0) ? (raw_pts * tb) : 0.0;
            ++decoded_frames;

            if (!got_frame || pts >= target - 0.05 || decoded_frames >= kMaxThumbFrames) {
                av_frame_unref(best);
                if (av_frame_ref(best, frame) == 0) got_frame = true;
            }
            av_frame_unref(frame);

            if (got_frame && (target <= 0.05 || pts >= target - 0.05 || decoded_frames >= kMaxThumbFrames)) {
                return true;
            }
        }
        return false;
    };

    while (av_read_frame(fmt, pkt) >= 0) {
        if (guard.is_stalled()) { av_packet_unref(pkt); break; }
        if (pkt->stream_index == v_idx) {
            if (avcodec_send_packet(dec, pkt) >= 0 && consume()) {
                av_packet_unref(pkt);
                break;
            }
            guard.tick();
        }
        av_packet_unref(pkt);
    }
    if (!got_frame) {
        avcodec_send_packet(dec, nullptr);
        consume();
    }

    if (got_frame && best->width > 0 && best->height > 0) {
        const double sar = extract_valid_sar(vs->sample_aspect_ratio, vs->codecpar->sample_aspect_ratio);
        const int cw_rot = extract_cw_rotation_deg(vs->codecpar);

        uint32_t pre_w = static_cast<uint32_t>(std::max<long>(2, std::lround(best->width * sar)));
        uint32_t pre_h = static_cast<uint32_t>(std::max(2, best->height));
        const uint32_t long_edge = std::max(pre_w, pre_h);
        if (max_long_edge > 0 && long_edge > max_long_edge) {
            const double scale = static_cast<double>(max_long_edge) / long_edge;
            pre_w = make_even_dim(static_cast<uint32_t>(std::lround(pre_w * scale)));
            pre_h = make_even_dim(static_cast<uint32_t>(std::lround(pre_h * scale)));
        } else {
            pre_w = make_even_dim(pre_w);
            pre_h = make_even_dim(pre_h);
        }

        const uint32_t out_w = (cw_rot == 90 || cw_rot == 270) ? pre_h : pre_w;
        const uint32_t out_h = (cw_rot == 90 || cw_rot == 270) ? pre_w : pre_h;

        const AVCodec* mjpeg = avcodec_find_encoder(AV_CODEC_ID_MJPEG);
        AVCodecContext* enc = mjpeg ? avcodec_alloc_context3(mjpeg) : nullptr;
        if (enc) {
            enc->width = static_cast<int>(out_w);
            enc->height = static_cast<int>(out_h);
            enc->time_base = AVRational{1, 25};
            enc->pix_fmt = AV_PIX_FMT_YUVJ420P;
            enc->flags |= AV_CODEC_FLAG_QSCALE;
            enc->global_quality = FF_QP2LAMBDA * std::clamp(quality, 2, 15);
            enc->strict_std_compliance = FF_COMPLIANCE_UNOFFICIAL;

            if (avcodec_open2(enc, mjpeg, nullptr) >= 0) {
                AVFrame* yuv = av_frame_alloc();
                yuv->format = AV_PIX_FMT_YUVJ420P;
                yuv->width = enc->width;
                yuv->height = enc->height;
                if (av_frame_get_buffer(yuv, 0) >= 0) {
                    const auto src_fmt = static_cast<AVPixelFormat>(best->format);
                    const bool need_rgba = pix_fmt_has_alpha(src_fmt) || cw_rot != 0 || src_cs != SourceColorSpace::Standard;
                    if (need_rgba) {
                        // Scale to pre-rotation RGBA, composite alpha if needed, apply SourceColor LUT & rotation, then convert to YUVJ420P.
                        std::vector<uint8_t> rgba(static_cast<size_t>(pre_w) * pre_h * 4);
                        SwsContext* to_rgba = sws_getContext(
                            best->width, best->height, src_fmt,
                            static_cast<int>(pre_w), static_cast<int>(pre_h), AV_PIX_FMT_RGBA,
                            SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
                        );
                        if (to_rgba) {
                            uint8_t* dst[1] = {rgba.data()};
                            int dst_ls[1] = {static_cast<int>(pre_w * 4)};
                            sws_scale(to_rgba, best->data, best->linesize, 0, best->height, dst, dst_ls);
                            sws_freeContext(to_rgba);
                            if (src_cs != SourceColorSpace::Standard) {
                                apply_source_color_rgba_inplace(rgba, src_cs);
                            }
                            if (pix_fmt_has_alpha(src_fmt)) {
                                for (size_t i = 0; i < rgba.size(); i += 4) {
                                    const uint32_t a = rgba[i + 3];
                                    const uint32_t bg = 24u * (255u - a);
                                    rgba[i + 0] = static_cast<uint8_t>((rgba[i + 0] * a + bg) / 255u);
                                    rgba[i + 1] = static_cast<uint8_t>((rgba[i + 1] * a + bg) / 255u);
                                    rgba[i + 2] = static_cast<uint8_t>((rgba[i + 2] * a + bg) / 255u);
                                    rgba[i + 3] = 255;
                                }
                            }
                            std::vector<uint8_t> rotated;
                            uint32_t rw = pre_w, rh = pre_h;
                            if (cw_rot != 0) {
                                rotate_rgba_cw(rgba, pre_w, pre_h, cw_rot, rotated, rw, rh);
                            }
                            const uint8_t* final_rgba = (cw_rot != 0) ? rotated.data() : rgba.data();
                            SwsContext* to_yuv = sws_getContext(
                                static_cast<int>(rw), static_cast<int>(rh), AV_PIX_FMT_RGBA,
                                enc->width, enc->height, AV_PIX_FMT_YUVJ420P,
                                SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
                            );
                            if (to_yuv) {
                                const uint8_t* src_p[1] = {final_rgba};
                                int src_ls[1] = {static_cast<int>(rw * 4)};
                                sws_scale(to_yuv, src_p, src_ls, 0, enc->height, yuv->data, yuv->linesize);
                                sws_freeContext(to_yuv);
                            }
                        }
                    } else {
                        SwsContext* sws = sws_getContext(
                            best->width, best->height, src_fmt,
                            enc->width, enc->height, AV_PIX_FMT_YUVJ420P,
                            SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
                        );
                        if (sws) {
                            sws_scale(sws, best->data, best->linesize, 0, best->height, yuv->data, yuv->linesize);
                            sws_freeContext(sws);
                        }
                    }

                    yuv->pts = 0;
                    AVPacket* enc_pkt = av_packet_alloc();
                    if (avcodec_send_frame(enc, yuv) >= 0 && avcodec_receive_packet(enc, enc_pkt) >= 0) {
                        jpeg.assign(enc_pkt->data, enc_pkt->data + enc_pkt->size);
                    }
                    av_packet_free(&enc_pkt);
                }
                av_frame_free(&yuv);
            }
            avcodec_free_context(&enc);
        }
    }

    av_frame_free(&best);
    av_frame_free(&frame);
    av_packet_free(&pkt);
    avcodec_free_context(&dec);
    avformat_close_input(&fmt);
    thumb_record_outcome(file_path, !jpeg.empty());
    return jpeg;
}

std::vector<std::vector<uint8_t>> extract_filmstrip_jpegs(
    const std::string& file_path,
    const std::vector<double>& times_sec,
    uint32_t max_edge,
    int quality,
    const std::string& grade_json
) {
    std::vector<std::vector<uint8_t>> results(times_sec.size());
    if (times_sec.empty()) return results;

    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();
    StallGuard guard(15.0);

    const auto parsed_grade = parse_filmstrip_grade_json(grade_json);
    const bool has_grade = parsed_grade.has_value();

    const fs::path fp = utf8_to_path(file_path);
    std::string ext = path_to_utf8(fp.extension());
    std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    if (is_still_image_ext(ext) && !has_grade) {
        permit.release();
        const auto single = render_thumbnail_jpeg(file_path, 0.0, max_edge, quality);
        if (!single.empty()) {
            for (auto& slot : results) slot = single;
        }
        return results;
    }

    AVFormatContext* fmt = open_fast_format(file_path);
    if (!fmt) return results;
    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return results;
    }

    const int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (v_idx < 0 || (fmt->streams[v_idx]->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
        avformat_close_input(&fmt);
        return results;
    }

    AVStream* vs = fmt->streams[v_idx];
    const SourceColorSpace src_cs = detect_source_color_space(fmt, vs);
    std::vector<uint8_t> grade_lut32;
    if (has_grade) {
        grade_lut32 = bake_combined_lut32_rgba8(*parsed_grade, std::nullopt, std::nullopt, src_cs);
    }
    const AVCodec* dec_codec = avcodec_find_decoder(vs->codecpar->codec_id);
    if (!dec_codec) {
        avformat_close_input(&fmt);
        return results;
    }

    AVCodecContext* dec = avcodec_alloc_context3(dec_codec);
    if (!dec || avcodec_parameters_to_context(dec, vs->codecpar) < 0) {
        if (dec) avcodec_free_context(&dec);
        avformat_close_input(&fmt);
        return results;
    }
    dec->thread_count = 4;
    dec->skip_loop_filter = AVDISCARD_NONREF;
    if (avcodec_open2(dec, dec_codec, nullptr) < 0) {
        avcodec_free_context(&dec);
        avformat_close_input(&fmt);
        return results;
    }

    const double duration_sec = (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0)
        ? static_cast<double>(fmt->duration) / AV_TIME_BASE
        : 0.0;
    const double tb = av_q2d(vs->time_base);
    const double sar = extract_valid_sar(vs->sample_aspect_ratio, vs->codecpar->sample_aspect_ratio);
    const int cw_rot = extract_cw_rotation_deg(vs->codecpar);

    // Sort requests by ascending timestamp while keeping original slot indices.
    struct Req { size_t orig_idx; double t; };
    std::vector<Req> reqs;
    reqs.reserve(times_sec.size());
    for (size_t i = 0; i < times_sec.size(); ++i) {
        double t = std::max(0.0, times_sec[i]);
        if (duration_sec > 0.1) t = std::min(t, std::max(0.0, duration_sec - 0.04));
        else t = 0.0;
        reqs.push_back({i, t});
    }
    std::sort(reqs.begin(), reqs.end(), [](const Req& a, const Req& b) { return a.t < b.t; });

    // Reusable MJPEG encoder & SwsContext across all requested filmstrip frames.
    AVCodecContext* enc = nullptr;
    AVFrame* yuv = nullptr;
    SwsContext* sws_direct = nullptr;
    SwsContext* sws_to_rgba = nullptr;
    SwsContext* sws_to_yuv = nullptr;
    AVPacket* enc_pkt = av_packet_alloc();
    int enc_src_w = 0, enc_src_h = 0;
    AVPixelFormat enc_src_fmt = AV_PIX_FMT_NONE;
    uint32_t pre_w = 0, pre_h = 0;
    int64_t enc_pts = 0;

    auto reset_encoder = [&]() {
        if (sws_to_yuv) { sws_freeContext(sws_to_yuv); sws_to_yuv = nullptr; }
        if (sws_to_rgba) { sws_freeContext(sws_to_rgba); sws_to_rgba = nullptr; }
        if (sws_direct) { sws_freeContext(sws_direct); sws_direct = nullptr; }
        if (yuv) { av_frame_free(&yuv); }
        if (enc) { avcodec_free_context(&enc); }
        enc_src_w = 0; enc_src_h = 0; enc_src_fmt = AV_PIX_FMT_NONE;
    };

    auto encode_avframe_to_jpeg = [&](const AVFrame* src, std::vector<uint8_t>& out_jpeg) -> bool {
        if (!src || src->width <= 0 || src->height <= 0) return false;
        const auto sfmt = static_cast<AVPixelFormat>(src->format);
        const bool need_rgba = pix_fmt_has_alpha(sfmt) || cw_rot != 0 || src_cs != SourceColorSpace::Standard || !grade_lut32.empty();

        if (!enc || src->width != enc_src_w || src->height != enc_src_h || sfmt != enc_src_fmt) {
            reset_encoder();
            pre_w = static_cast<uint32_t>(std::max<long>(2, std::lround(src->width * sar)));
            pre_h = static_cast<uint32_t>(std::max(2, src->height));
            const uint32_t long_edge = std::max(pre_w, pre_h);
            if (max_edge > 0 && long_edge > max_edge) {
                const double sc = static_cast<double>(max_edge) / long_edge;
                pre_w = make_even_dim(static_cast<uint32_t>(std::lround(pre_w * sc)));
                pre_h = make_even_dim(static_cast<uint32_t>(std::lround(pre_h * sc)));
            } else {
                pre_w = make_even_dim(pre_w);
                pre_h = make_even_dim(pre_h);
            }
            const uint32_t out_w = (cw_rot == 90 || cw_rot == 270) ? pre_h : pre_w;
            const uint32_t out_h = (cw_rot == 90 || cw_rot == 270) ? pre_w : pre_h;

            const AVCodec* mjpeg = avcodec_find_encoder(AV_CODEC_ID_MJPEG);
            if (!mjpeg) return false;
            enc = avcodec_alloc_context3(mjpeg);
            if (!enc) return false;
            enc->width = static_cast<int>(out_w);
            enc->height = static_cast<int>(out_h);
            enc->time_base = AVRational{1, 25};
            enc->pix_fmt = AV_PIX_FMT_YUVJ420P;
            enc->flags |= AV_CODEC_FLAG_QSCALE;
            enc->global_quality = FF_QP2LAMBDA * std::clamp(quality, 2, 15);
            enc->strict_std_compliance = FF_COMPLIANCE_UNOFFICIAL;
            if (avcodec_open2(enc, mjpeg, nullptr) < 0) { reset_encoder(); return false; }

            yuv = av_frame_alloc();
            yuv->format = AV_PIX_FMT_YUVJ420P;
            yuv->width = enc->width;
            yuv->height = enc->height;
            if (av_frame_get_buffer(yuv, 0) < 0) { reset_encoder(); return false; }

            if (need_rgba) {
                sws_to_rgba = sws_getContext(
                    src->width, src->height, sfmt,
                    static_cast<int>(pre_w), static_cast<int>(pre_h), AV_PIX_FMT_RGBA,
                    SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);
                sws_to_yuv = sws_getContext(
                    enc->width, enc->height, AV_PIX_FMT_RGBA,
                    enc->width, enc->height, AV_PIX_FMT_YUVJ420P,
                    SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);
                if (!sws_to_rgba || !sws_to_yuv) { reset_encoder(); return false; }
            } else {
                sws_direct = sws_getContext(
                    src->width, src->height, sfmt,
                    enc->width, enc->height, AV_PIX_FMT_YUVJ420P,
                    SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);
                if (!sws_direct) { reset_encoder(); return false; }
            }
            enc_src_w = src->width;
            enc_src_h = src->height;
            enc_src_fmt = sfmt;
        }

        av_frame_make_writable(yuv);
        if (need_rgba) {
            std::vector<uint8_t> rgba(static_cast<size_t>(pre_w) * pre_h * 4);
            uint8_t* dst[1] = {rgba.data()};
            int dst_ls[1] = {static_cast<int>(pre_w * 4)};
            sws_scale(sws_to_rgba, src->data, src->linesize, 0, src->height, dst, dst_ls);
            if (!grade_lut32.empty()) {
                // `grade_lut32` already fuses `src_cs` + Look / .cube LUT + ColorGrade adjustments.
                apply_lut_rgba_inplace(rgba, grade_lut32, 32);
            } else if (src_cs != SourceColorSpace::Standard) {
                apply_source_color_rgba_inplace(rgba, src_cs);
            }
            if (pix_fmt_has_alpha(sfmt)) {
                for (size_t i = 0; i < rgba.size(); i += 4) {
                    const uint32_t a = rgba[i + 3];
                    const uint32_t bg = 24u * (255u - a);
                    rgba[i + 0] = static_cast<uint8_t>((rgba[i + 0] * a + bg) / 255u);
                    rgba[i + 1] = static_cast<uint8_t>((rgba[i + 1] * a + bg) / 255u);
                    rgba[i + 2] = static_cast<uint8_t>((rgba[i + 2] * a + bg) / 255u);
                    rgba[i + 3] = 255;
                }
            }
            std::vector<uint8_t> rotated;
            uint32_t rw = pre_w, rh = pre_h;
            if (cw_rot != 0) rotate_rgba_cw(rgba, pre_w, pre_h, cw_rot, rotated, rw, rh);
            const uint8_t* final_rgba = (cw_rot != 0) ? rotated.data() : rgba.data();
            const uint8_t* sp[1] = {final_rgba};
            int sls[1] = {static_cast<int>(rw * 4)};
            sws_scale(sws_to_yuv, sp, sls, 0, enc->height, yuv->data, yuv->linesize);
        } else {
            sws_scale(sws_direct, src->data, src->linesize, 0, src->height, yuv->data, yuv->linesize);
        }

        yuv->pts = enc_pts++;
        av_packet_unref(enc_pkt);
        if (avcodec_send_frame(enc, yuv) >= 0 && avcodec_receive_packet(enc, enc_pkt) >= 0) {
            out_jpeg.assign(enc_pkt->data, enc_pkt->data + enc_pkt->size);
            av_packet_unref(enc_pkt);
            return true;
        }
        return false;
    };

    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    AVFrame* last_frame = av_frame_alloc();
    bool has_last = false;
    double last_pts = -1e9;
    std::vector<uint8_t> last_jpeg;
    bool eof_reached = false;

    for (const auto& req : reqs) {
        PlaybackGate::shared().wait_until_idle();
        if (guard.is_stalled()) break;
        // Reuse last encoded frame if target is already within 1 frame of last_pts.
        if (has_last && !last_jpeg.empty() && std::abs(req.t - last_pts) <= 0.035) {
            results[req.orig_idx] = last_jpeg;
            continue;
        }

        // Seek only if jumping backward, starting past 0.5s, or skipping a wide gap (>1.5s).
        const bool need_seek =
            (!has_last && req.t > 0.25) ||
            (has_last && (req.t < last_pts - 0.02 || req.t > last_pts + 1.5)) ||
            eof_reached;
        if (need_seek && duration_sec > 0.1 && tb > 0.0) {
            const int64_t seek_ts = static_cast<int64_t>(req.t / tb);
            av_seek_frame(fmt, v_idx, seek_ts, AVSEEK_FLAG_BACKWARD);
            avcodec_flush_buffers(dec);
            has_last = false;
            last_pts = -1e9;
            last_jpeg.clear();
            eof_reached = false;
        }

        bool found = false;
        int steps = 0;
        constexpr int kMaxStepFrames = 64;

        auto drain = [&]() -> bool {
            while (avcodec_receive_frame(dec, frame) >= 0) {
                const int64_t raw_pts = (frame->best_effort_timestamp != AV_NOPTS_VALUE)
                    ? frame->best_effort_timestamp
                    : frame->pts;
                const double pts = (raw_pts != AV_NOPTS_VALUE && tb > 0.0) ? (raw_pts * tb) : 0.0;
                av_frame_unref(last_frame);
                if (av_frame_ref(last_frame, frame) == 0) {
                    has_last = true;
                    last_pts = pts;
                    last_jpeg.clear();
                }
                av_frame_unref(frame);
                ++steps;
                if (pts >= req.t - 0.035 || req.t <= 0.04 || steps >= kMaxStepFrames) {
                    return true;
                }
            }
            return false;
        };

        while (!found && av_read_frame(fmt, pkt) >= 0) {
            if (pkt->stream_index == v_idx) {
                if (avcodec_send_packet(dec, pkt) >= 0 && drain()) {
                    found = true;
                }
            }
            av_packet_unref(pkt);
        }
        if (!found) {
            eof_reached = true;
            avcodec_send_packet(dec, nullptr);
            drain();
        }
        if (has_last) {
            if (last_jpeg.empty()) {
                encode_avframe_to_jpeg(last_frame, last_jpeg);
            }
            if (!last_jpeg.empty()) {
                results[req.orig_idx] = last_jpeg;
                guard.tick();
            }
        }
    }

    reset_encoder();
    av_packet_free(&enc_pkt);
    av_frame_free(&last_frame);
    av_frame_free(&frame);
    av_packet_free(&pkt);
    avcodec_free_context(&dec);
    avformat_close_input(&fmt);
    return results;
}

std::vector<std::vector<uint8_t>> extract_adaptive_filmstrip_cached(
    const std::string& file_path,
    double duration_sec,
    uint32_t max_edge,
    int quality,
    const std::string& grade_json
) {
    const double dur = std::max(0.1, duration_sec);
    const int count = std::clamp(static_cast<int>(std::lround(dur * 1.5)), 24, 60);

    const fs::path dir = utf8_to_path(media_cache_root()) / "strip";
    std::error_code ec;
    fs::create_directories(dir, ec);
    const std::string grade_suffix = grade_json.empty() ? "" : ("_g" + fnv1a64_hex(grade_json));
    const fs::path cache_file = dir / (media_file_stamp_key(file_path) + "_" + std::to_string(max_edge) + grade_suffix + ".strip");

    // 1. Try persistent `.strip` cache keyed by (path, mtime, size, max_edge[, fnv1a64(grade_json)]).
    if (fs::exists(cache_file, ec)) {
        std::ifstream ifs(cache_file, std::ios::binary);
        if (ifs) {
            char magic[4]{};
            uint32_t ver = 0, n = 0;
            ifs.read(magic, 4);
            ifs.read(reinterpret_cast<char*>(&ver), 4);
            ifs.read(reinterpret_cast<char*>(&n), 4);
            if (ifs.good() && std::memcmp(magic, "OERT", 4) == 0 && ver == 1 && n >= 1 && n <= 120) {
                std::vector<std::vector<uint8_t>> cached(n);
                bool ok = true;
                for (uint32_t i = 0; i < n; ++i) {
                    uint32_t len = 0;
                    ifs.read(reinterpret_cast<char*>(&len), 4);
                    if (!ifs.good() || len > 4u * 1024u * 1024u) { ok = false; break; }
                    if (len > 0) {
                        cached[i].resize(len);
                        ifs.read(reinterpret_cast<char*>(cached[i].data()), static_cast<std::streamsize>(len));
                        if (!ifs.good()) { ok = false; break; }
                    }
                }
                if (ok) return cached;
            }
        }
    }

    // 2. Cache miss -> extract via single-decoder fast path and persist atomically to `.strip`.
    std::vector<double> times;
    times.reserve(static_cast<size_t>(count));
    for (int i = 0; i < count; ++i) {
        const double frac = (count > 1) ? (static_cast<double>(i) / static_cast<double>(count - 1)) : 0.0;
        times.push_back(frac * std::max(0.0, dur - 0.04));
    }
    auto jpegs = extract_filmstrip_jpegs(file_path, times, max_edge, quality, grade_json);
    if (!jpegs.empty()) {
        static std::atomic<uint64_t> strip_tmp_seq{0};
        fs::path tmp_file = cache_file;
        tmp_file += ".tmp." + std::to_string(strip_tmp_seq.fetch_add(1, std::memory_order_relaxed)) + "." +
                    std::to_string(std::hash<std::thread::id>{}(std::this_thread::get_id()));
        std::ofstream ofs(tmp_file, std::ios::binary | std::ios::trunc);
        if (ofs) {
            const uint32_t ver = 1;
            const uint32_t n = static_cast<uint32_t>(jpegs.size());
            ofs.write("OERT", 4);
            ofs.write(reinterpret_cast<const char*>(&ver), 4);
            ofs.write(reinterpret_cast<const char*>(&n), 4);
            for (const auto& j : jpegs) {
                const uint32_t len = static_cast<uint32_t>(j.size());
                ofs.write(reinterpret_cast<const char*>(&len), 4);
                if (len > 0) ofs.write(reinterpret_cast<const char*>(j.data()), static_cast<std::streamsize>(len));
            }
            ofs.flush();
            const bool ok = ofs.good();
            ofs.close();
            if (ok) {
                fs::remove(cache_file, ec);
                ec.clear();
                fs::rename(tmp_file, cache_file, ec);
                ScrubCache::enforce_disk_lru(media_cache_root(), ScrubCache::kDefaultMaxDiskBytes);
            } else {
                fs::remove(tmp_file, ec);
            }
        }
    }
    return jpegs;
}

void reset_thumbnail_backoff(const std::string& file_path) {
    std::lock_guard<std::mutex> lk(thumb_backoff_mutex());
    if (file_path.empty()) thumb_backoff_map().clear();
    else thumb_backoff_map().erase(file_path);
}

bool warm_asset_cache(const std::string& file_path, MediaKind kind, double duration_sec) {
    if (file_path.empty() || PlaybackGate::shared().is_playing()) return false;
    auto permit = BlockingWork::shared().try_acquire_for(std::chrono::milliseconds(50));
    if (!permit.acquired() || PlaybackGate::shared().is_playing()) return false;
    // Release before calling sub-helpers that acquire BlockingWork themselves to avoid nested permit deadlock!
    permit.release();

    bool warmed = false;
    if (kind != MediaKind::Audio) {
        const auto thumb = render_thumbnail_jpeg(file_path, std::min(0.5, std::max(0.0, duration_sec * 0.1)), 240, 6);
        if (!thumb.empty()) warmed = true;
    }
    if (PlaybackGate::shared().is_playing()) return warmed;
    if (kind == MediaKind::Audio || kind == MediaKind::Video) {
        const auto wf = extract_waveform(file_path, 200, false);
        if (!wf.peak.empty()) warmed = true;
    }
    return warmed;
}

bool render_asset_frame_rgba(
    const std::string& file_path,
    double time_sec,
    uint32_t target_width,
    uint32_t target_height,
    DecoderPool& decoder_pool,
    VideoFrameRGBA& out_frame
) {
    const uint32_t max_edge = (target_width > 0 || target_height > 0)
        ? std::max(target_width, target_height)
        : 1280u;
    std::shared_ptr<const VideoFrameRGBA> decoded;
    // Hot-path: try memory-mapped ScrubCache first when available at preview resolution (< 1ms).
    if (!ScrubCache::try_decode_cached_shared(file_path, std::max(0.0, time_sec), max_edge, decoded)) {
        if (!decoder_pool.decode_frame_shared(file_path, std::max(0.0, time_sec), max_edge, decoded)) {
            return false;
        }
    }
    if (!decoded || decoded->rgba.empty() || decoded->width == 0 || decoded->height == 0) {
        return false;
    }

    const SourceColorSpace src_cs = detect_file_source_color_cached(file_path);

    if (target_width == 0 || target_height == 0 ||
        (decoded->width == target_width && decoded->height == target_height)) {
        out_frame = *decoded;
        if (src_cs != SourceColorSpace::Standard) {
            apply_source_color_rgba_inplace(out_frame.rgba, src_cs);
        }
        return true;
    }

    const uint32_t dst_w = make_even_dim(target_width);
    const uint32_t dst_h = make_even_dim(target_height);
    const double src_aspect = static_cast<double>(decoded->width) / std::max<uint32_t>(1, decoded->height);
    const double dst_aspect = static_cast<double>(dst_w) / std::max<uint32_t>(1, dst_h);

    uint32_t fit_w = dst_w;
    uint32_t fit_h = dst_h;
    if (src_aspect >= dst_aspect) {
        fit_w = dst_w;
        fit_h = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(dst_w / src_aspect)));
    } else {
        fit_h = dst_h;
        fit_w = std::max<uint32_t>(1, static_cast<uint32_t>(std::lround(dst_h * src_aspect)));
    }
    fit_w = std::min(fit_w, dst_w);
    fit_h = std::min(fit_h, dst_h);

    SwsContext* sws = sws_getContext(
        static_cast<int>(decoded->width), static_cast<int>(decoded->height), AV_PIX_FMT_RGBA,
        static_cast<int>(fit_w), static_cast<int>(fit_h), AV_PIX_FMT_RGBA,
        SWS_BILINEAR, nullptr, nullptr, nullptr
    );
    if (!sws) return false;

    std::vector<uint8_t> scaled(static_cast<size_t>(fit_w) * fit_h * 4);
    const uint8_t* src_p[1] = {decoded->rgba.data()};
    int src_ls[1] = {static_cast<int>(decoded->width * 4)};
    uint8_t* dst_p[1] = {scaled.data()};
    int dst_ls[1] = {static_cast<int>(fit_w * 4)};
    sws_scale(sws, src_p, src_ls, 0, static_cast<int>(decoded->height), dst_p, dst_ls);
    sws_freeContext(sws);
    if (src_cs != SourceColorSpace::Standard) {
        apply_source_color_rgba_inplace(scaled, src_cs);
    }

    out_frame.width = dst_w;
    out_frame.height = dst_h;
    out_frame.pts = decoded->pts;
    out_frame.hw_decoded = decoded->hw_decoded;
    out_frame.rgba.assign(static_cast<size_t>(dst_w) * dst_h * 4, 0);
    for (size_t i = 3; i < out_frame.rgba.size(); i += 4) out_frame.rgba[i] = 255;

    const uint32_t off_x = (dst_w - fit_w) / 2;
    const uint32_t off_y = (dst_h - fit_h) / 2;
    for (uint32_t y = 0; y < fit_h; ++y) {
        std::memcpy(
            out_frame.rgba.data() + (static_cast<size_t>(y + off_y) * dst_w + off_x) * 4,
            scaled.data() + static_cast<size_t>(y) * fit_w * 4,
            static_cast<size_t>(fit_w) * 4
        );
    }
    return true;
}

std::vector<float> decode_audio_48k_stereo(const std::string& file_path, double max_seconds) {
    std::vector<float> pcm;
    AVFormatContext* fmt = open_fast_format(file_path);
    if (!fmt) return pcm;
    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return pcm;
    }

    const int a_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (a_idx < 0) {
        avformat_close_input(&fmt);
        return pcm;
    }

    AVStream* as = fmt->streams[a_idx];
    const AVCodec* dec = avcodec_find_decoder(as->codecpar->codec_id);
    if (!dec) {
        avformat_close_input(&fmt);
        return pcm;
    }

    AVCodecContext* ctx = avcodec_alloc_context3(dec);
    if (!ctx || avcodec_parameters_to_context(ctx, as->codecpar) < 0 || avcodec_open2(ctx, dec, nullptr) < 0) {
        if (ctx) avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return pcm;
    }

    SwrContext* swr = nullptr;
    AVChannelLayout out_ch = AV_CHANNEL_LAYOUT_STEREO;
    AVChannelLayout in_ch = ctx->ch_layout;
    if (in_ch.nb_channels <= 0) {
        av_channel_layout_default(&in_ch, 2);
    }

    if (swr_alloc_set_opts2(&swr, &out_ch, AV_SAMPLE_FMT_FLT, 48000,
                            &in_ch, ctx->sample_fmt, ctx->sample_rate, 0, nullptr) < 0 ||
        swr_init(swr) < 0) {
        if (swr) swr_free(&swr);
        avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return pcm;
    }

    const size_t max_frames = static_cast<size_t>(std::max(1.0, max_seconds) * 48000.0);
    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        const double est_sec = std::min(max_seconds, static_cast<double>(fmt->duration) / AV_TIME_BASE);
        pcm.reserve(static_cast<size_t>(std::max(1.0, est_sec) * 48000.0) * 2 + 4096);
    }

    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    std::vector<float> tmp;

    auto drain_frame = [&](AVFrame* f) {
        const int out_cap = swr_get_out_samples(swr, f ? f->nb_samples : 0) + 64;
        if (out_cap <= 0) return;
        tmp.resize(static_cast<size_t>(out_cap) * 2);
        uint8_t* out_ptrs[1] = {reinterpret_cast<uint8_t*>(tmp.data())};
        const uint8_t** in_ptrs = f ? const_cast<const uint8_t**>(f->extended_data) : nullptr;
        const int got = swr_convert(swr, out_ptrs, out_cap, in_ptrs, f ? f->nb_samples : 0);
        if (got > 0) {
            const size_t cur_frames = pcm.size() / 2;
            const size_t take = std::min(static_cast<size_t>(got), max_frames > cur_frames ? max_frames - cur_frames : 0);
            pcm.insert(pcm.end(), tmp.begin(), tmp.begin() + static_cast<ptrdiff_t>(take * 2));
        }
    };

    while (av_read_frame(fmt, pkt) >= 0) {
        if (pkt->stream_index == a_idx) {
            if (avcodec_send_packet(ctx, pkt) >= 0) {
                while (avcodec_receive_frame(ctx, frame) >= 0) {
                    drain_frame(frame);
                    av_frame_unref(frame);
                }
            }
        }
        av_packet_unref(pkt);
        if (pcm.size() / 2 >= max_frames) break;
    }
    avcodec_send_packet(ctx, nullptr);
    while (avcodec_receive_frame(ctx, frame) >= 0) {
        drain_frame(frame);
        av_frame_unref(frame);
    }
    drain_frame(nullptr);

    av_frame_free(&frame);
    av_packet_free(&pkt);
    swr_free(&swr);
    avcodec_free_context(&ctx);
    avformat_close_input(&fmt);
    return pcm;
}

WaveformData extract_waveform(const std::string& file_path, int peaks_per_sec, bool reversed) {
    WaveformData wf;
    wf.peaks_per_sec = std::max(10, peaks_per_sec);

    // 1. Check persistent `.wave` disk cache keyed by (path, mtime, size, peaks_per_sec).
    const fs::path wave_dir = utf8_to_path(media_cache_root()) / "wave";
    std::error_code ec;
    fs::create_directories(wave_dir, ec);
    const fs::path wave_file = wave_dir / (media_file_stamp_key(file_path) + "_" + std::to_string(wf.peaks_per_sec) + ".wave");
    if (fs::exists(wave_file, ec)) {
        std::ifstream ifs(wave_file, std::ios::binary);
        if (ifs) {
            char magic[4]{};
            uint32_t ver = 0, pps = 0, count = 0;
            ifs.read(magic, 4);
            ifs.read(reinterpret_cast<char*>(&ver), 4);
            ifs.read(reinterpret_cast<char*>(&pps), 4);
            ifs.read(reinterpret_cast<char*>(&count), 4);
            if (ifs.good() && std::memcmp(magic, "OERW", 4) == 0 && ver == 2 &&
                pps == static_cast<uint32_t>(wf.peaks_per_sec) && count <= 2000000u) {
                wf.peak.resize(count);
                wf.rms.resize(count);
                wf.peak_l.resize(count);
                wf.peak_r.resize(count);
                wf.rms_l.resize(count);
                wf.rms_r.resize(count);
                const auto bytes = static_cast<std::streamsize>(static_cast<size_t>(count) * sizeof(float));
                if (count > 0) {
                    ifs.read(reinterpret_cast<char*>(wf.peak.data()), bytes);
                    ifs.read(reinterpret_cast<char*>(wf.rms.data()), bytes);
                    ifs.read(reinterpret_cast<char*>(wf.peak_l.data()), bytes);
                    ifs.read(reinterpret_cast<char*>(wf.peak_r.data()), bytes);
                    ifs.read(reinterpret_cast<char*>(wf.rms_l.data()), bytes);
                    ifs.read(reinterpret_cast<char*>(wf.rms_r.data()), bytes);
                }
                if (ifs.good()) {
                    return reversed ? wf.mirrored() : wf;
                }
                wf = WaveformData{};
                wf.peaks_per_sec = std::max(10, peaks_per_sec);
            }
        }
    }

    auto permit = BlockingWork::shared().acquire();
    PlaybackGate::shared().wait_until_idle();
    StallGuard guard(15.0);

    AVFormatContext* fmt = open_fast_format(file_path);
    if (!fmt) return wf;
    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return wf;
    }

    const int a_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (a_idx < 0) {
        avformat_close_input(&fmt);
        return wf;
    }

    AVStream* as = fmt->streams[a_idx];
    const AVCodec* dec = avcodec_find_decoder(as->codecpar->codec_id);
    if (!dec) {
        avformat_close_input(&fmt);
        return wf;
    }

    AVCodecContext* ctx = avcodec_alloc_context3(dec);
    if (!ctx || avcodec_parameters_to_context(ctx, as->codecpar) < 0 || avcodec_open2(ctx, dec, nullptr) < 0) {
        if (ctx) avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return wf;
    }

    // Stream directly to 48kHz stereo float32 and accumulate stereo (L/R) + mono buckets on the fly (< 64 KB RAM).
    SwrContext* swr = nullptr;
    AVChannelLayout out_ch = AV_CHANNEL_LAYOUT_STEREO;
    AVChannelLayout in_ch = ctx->ch_layout;
    if (in_ch.nb_channels <= 0) {
        av_channel_layout_default(&in_ch, 2);
    }

    if (swr_alloc_set_opts2(&swr, &out_ch, AV_SAMPLE_FMT_FLT, 48000,
                            &in_ch, ctx->sample_fmt, ctx->sample_rate, 0, nullptr) < 0 ||
        swr_init(swr) < 0) {
        if (swr) swr_free(&swr);
        avcodec_free_context(&ctx);
        avformat_close_input(&fmt);
        return wf;
    }

    constexpr size_t kMaxFrames = 600u * 48000u;
    const size_t bucket_frames = std::max<size_t>(1, 48000 / static_cast<size_t>(wf.peaks_per_sec));
    if (fmt->duration != AV_NOPTS_VALUE && fmt->duration > 0) {
        const double est_sec = std::min(600.0, static_cast<double>(fmt->duration) / AV_TIME_BASE);
        const size_t est_buckets = static_cast<size_t>(std::ceil(est_sec * wf.peaks_per_sec)) + 8;
        wf.peak.reserve(est_buckets);
        wf.rms.reserve(est_buckets);
        wf.peak_l.reserve(est_buckets);
        wf.peak_r.reserve(est_buckets);
        wf.rms_l.reserve(est_buckets);
        wf.rms_r.reserve(est_buckets);
    }

    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    std::vector<float> tmp;

    size_t total_frames = 0;
    size_t in_bucket = 0;
    float cur_peak = 0.0f, cur_pl = 0.0f, cur_pr = 0.0f;
    double cur_sum_sq = 0.0, cur_sum_sql = 0.0, cur_sum_sqr = 0.0;

    auto flush_bucket = [&](size_t denom) {
        if (denom == 0) return;
        const double inv = 1.0 / static_cast<double>(denom);
        wf.peak.push_back(cur_peak);
        wf.rms.push_back(static_cast<float>(std::sqrt(cur_sum_sq * inv)));
        wf.peak_l.push_back(cur_pl);
        wf.peak_r.push_back(cur_pr);
        wf.rms_l.push_back(static_cast<float>(std::sqrt(cur_sum_sql * inv)));
        wf.rms_r.push_back(static_cast<float>(std::sqrt(cur_sum_sqr * inv)));
        in_bucket = 0;
        cur_peak = cur_pl = cur_pr = 0.0f;
        cur_sum_sq = cur_sum_sql = cur_sum_sqr = 0.0;
    };

    auto feed_stereo = [&](AVFrame* f) {
        const int out_cap = swr_get_out_samples(swr, f ? f->nb_samples : 0) + 64;
        if (out_cap <= 0) return;
        tmp.resize(static_cast<size_t>(out_cap) * 2);
        uint8_t* out_ptrs[1] = {reinterpret_cast<uint8_t*>(tmp.data())};
        const uint8_t** in_ptrs = f ? const_cast<const uint8_t**>(f->extended_data) : nullptr;
        const int got = swr_convert(swr, out_ptrs, out_cap, in_ptrs, f ? f->nb_samples : 0);
        if (got <= 0) return;

        const size_t take = std::min(static_cast<size_t>(got), kMaxFrames > total_frames ? kMaxFrames - total_frames : 0);
        for (size_t i = 0; i < take; ++i) {
            const float sl = tmp[i * 2];
            const float sr = tmp[i * 2 + 1];
            const float mono = 0.5f * (sl + sr);
            const float am = std::abs(mono);
            const float al = std::abs(sl);
            const float ar = std::abs(sr);
            if (am > cur_peak) cur_peak = am;
            if (al > cur_pl) cur_pl = al;
            if (ar > cur_pr) cur_pr = ar;
            cur_sum_sq += static_cast<double>(mono) * mono;
            cur_sum_sql += static_cast<double>(sl) * sl;
            cur_sum_sqr += static_cast<double>(sr) * sr;
            ++in_bucket;
            if (in_bucket == bucket_frames) {
                flush_bucket(bucket_frames);
            }
        }
        total_frames += take;
    };

    size_t pkt_counter = 0;
    while (av_read_frame(fmt, pkt) >= 0) {
        if ((++pkt_counter & 63u) == 0u) {
            PlaybackGate::shared().wait_until_idle();
            if (guard.is_stalled()) { av_packet_unref(pkt); break; }
            guard.tick();
        }
        if (pkt->stream_index == a_idx) {
            if (avcodec_send_packet(ctx, pkt) >= 0) {
                while (avcodec_receive_frame(ctx, frame) >= 0) {
                    feed_stereo(frame);
                    av_frame_unref(frame);
                }
            }
        }
        av_packet_unref(pkt);
        if (total_frames >= kMaxFrames) break;
    }
    avcodec_send_packet(ctx, nullptr);
    while (avcodec_receive_frame(ctx, frame) >= 0) {
        feed_stereo(frame);
        av_frame_unref(frame);
    }
    feed_stereo(nullptr);
    if (in_bucket > 0) flush_bucket(in_bucket);

    av_frame_free(&frame);
    av_packet_free(&pkt);
    swr_free(&swr);
    avcodec_free_context(&ctx);
    avformat_close_input(&fmt);

    // 2. Persist forward stereo `.wave` cache atomically to disk.
    if (!wf.peak.empty()) {
        const fs::path tmp_wave = utf8_to_path(path_to_generic_utf8(wave_file) + ".tmp");
        std::ofstream ofs(tmp_wave, std::ios::binary | std::ios::trunc);
        if (ofs) {
            const uint32_t ver = 2;
            const uint32_t pps = static_cast<uint32_t>(wf.peaks_per_sec);
            const uint32_t cnt = static_cast<uint32_t>(wf.peak.size());
            const auto bytes = static_cast<std::streamsize>(static_cast<size_t>(cnt) * sizeof(float));
            ofs.write("OERW", 4);
            ofs.write(reinterpret_cast<const char*>(&ver), 4);
            ofs.write(reinterpret_cast<const char*>(&pps), 4);
            ofs.write(reinterpret_cast<const char*>(&cnt), 4);
            ofs.write(reinterpret_cast<const char*>(wf.peak.data()), bytes);
            ofs.write(reinterpret_cast<const char*>(wf.rms.data()), bytes);
            ofs.write(reinterpret_cast<const char*>(wf.peak_l.data()), bytes);
            ofs.write(reinterpret_cast<const char*>(wf.peak_r.data()), bytes);
            ofs.write(reinterpret_cast<const char*>(wf.rms_l.data()), bytes);
            ofs.write(reinterpret_cast<const char*>(wf.rms_r.data()), bytes);
            ofs.flush();
            const bool ok = ofs.good();
            ofs.close();
            if (ok) {
                fs::remove(wave_file, ec);
                ec.clear();
                fs::rename(tmp_wave, wave_file, ec);
                ScrubCache::enforce_disk_lru(media_cache_root(), ScrubCache::kDefaultMaxDiskBytes);
            } else {
                fs::remove(tmp_wave, ec);
            }
        }
    }

    return reversed ? wf.mirrored() : wf;
}

} // namespace directcut
