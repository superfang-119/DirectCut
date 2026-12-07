#include "openeditroom/media_engine.hpp"
#include "openeditroom/room_io.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>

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

namespace openeditroom {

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

    avformat_close_input(&fmt);
    res.asset = std::move(asset);
    res.ok = true;
    return res;
}

std::vector<uint8_t> render_thumbnail_jpeg(
    const std::string& file_path,
    double time_sec,
    uint32_t max_long_edge,
    int quality
) {
    std::vector<uint8_t> jpeg;
    AVFormatContext* fmt = open_fast_format(file_path);
    if (!fmt) return jpeg;

    if (avformat_find_stream_info(fmt, nullptr) < 0) {
        avformat_close_input(&fmt);
        return jpeg;
    }

    const int v_idx = av_find_best_stream(fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (v_idx < 0 || (fmt->streams[v_idx]->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
        avformat_close_input(&fmt);
        return jpeg;
    }

    AVStream* vs = fmt->streams[v_idx];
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
        if (pkt->stream_index == v_idx) {
            if (avcodec_send_packet(dec, pkt) >= 0 && consume()) {
                av_packet_unref(pkt);
                break;
            }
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
                    const bool need_rgba = pix_fmt_has_alpha(src_fmt) || cw_rot != 0;
                    if (need_rgba) {
                        // Scale to pre-rotation RGBA, composite alpha if needed, apply rotation, then convert to YUVJ420P.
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
    return jpeg;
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

    // Stream directly to 48kHz stereo float32 and accumulate 0.5*(L+R) buckets on the fly (< 64 KB RAM).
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
    }

    AVPacket* pkt = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    std::vector<float> tmp;

    size_t total_frames = 0;
    size_t in_bucket = 0;
    float cur_peak = 0.0f;
    double cur_sum_sq = 0.0;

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
            const float mono = 0.5f * (tmp[i * 2] + tmp[i * 2 + 1]);
            const float a = std::abs(mono);
            if (a > cur_peak) cur_peak = a;
            cur_sum_sq += static_cast<double>(mono) * mono;
            ++in_bucket;
            if (in_bucket == bucket_frames) {
                wf.peak.push_back(cur_peak);
                wf.rms.push_back(static_cast<float>(std::sqrt(cur_sum_sq / static_cast<double>(bucket_frames))));
                in_bucket = 0;
                cur_peak = 0.0f;
                cur_sum_sq = 0.0;
            }
        }
        total_frames += take;
    };

    while (av_read_frame(fmt, pkt) >= 0) {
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

    if (in_bucket > 0) {
        wf.peak.push_back(cur_peak);
        wf.rms.push_back(static_cast<float>(std::sqrt(cur_sum_sq / static_cast<double>(in_bucket))));
    }

    av_frame_free(&frame);
    av_packet_free(&pkt);
    swr_free(&swr);
    avcodec_free_context(&ctx);
    avformat_close_input(&fmt);
    if (reversed) {
        std::reverse(wf.peak.begin(), wf.peak.end());
        std::reverse(wf.rms.begin(), wf.rms.end());
    }
    return wf;
}

} // namespace openeditroom
