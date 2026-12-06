#include "openeditroom/media_engine.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/display.h>
#include <libavutil/hwcontext.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}

namespace openeditroom {

namespace {

AVPixelFormat g_hw_pix_fmt = AV_PIX_FMT_NONE;

AVPixelFormat get_hw_format_cb(AVCodecContext* ctx, const AVPixelFormat* pix_fmts) {
    const auto* wanted = static_cast<const AVPixelFormat*>(ctx->opaque);
    const AVPixelFormat target = wanted ? *wanted : g_hw_pix_fmt;
    for (const AVPixelFormat* p = pix_fmts; *p != AV_PIX_FMT_NONE; ++p) {
        if (*p == target) return *p;
    }
    return pix_fmts[0];
}

uint32_t make_even(uint32_t v) {
    return std::max<uint32_t>(2, (v / 2) * 2);
}

int get_cw_rotation_deg(const AVCodecParameters* vp) {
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

double get_valid_sar(AVRational stream_sar, AVRational codec_sar) {
    AVRational sar = (stream_sar.num > 0 && stream_sar.den > 0) ? stream_sar : codec_sar;
    if (sar.num > 0 && sar.den > 0 && sar.num != sar.den) {
        const double r = static_cast<double>(sar.num) / static_cast<double>(sar.den);
        if (r >= 0.25 && r <= 4.0) return r;
    }
    return 1.0;
}

} // namespace

struct VideoDecoderStream::Impl {
    AVFormatContext* fmt = nullptr;
    AVCodecContext* dec = nullptr;
    AVBufferRef* hw_device_ctx = nullptr;
    SwsContext* sws = nullptr;
    AVFrame* frame = nullptr;
    AVFrame* sw_frame = nullptr;
    AVPacket* pkt = nullptr;

    int video_stream_idx = -1;
    AVPixelFormat hw_pix_fmt = AV_PIX_FMT_NONE;
    bool using_hw = false;
    bool is_still_image = false;
    uint32_t out_w = 0; // pre-rotation sws output width
    uint32_t out_h = 0; // pre-rotation sws output height
    int rotation_deg = 0; // 0, 90, 180, 270 clockwise
    AVPixelFormat last_sws_fmt = AV_PIX_FMT_NONE;
    int last_sws_w = 0;
    int last_sws_h = 0;

    double duration_sec = 0.0;
    double last_pts = -1e9;
    VideoFrameRGBA last_frame;

    ~Impl() { reset(); }

    void reset() {
        if (sws)           { sws_freeContext(sws); sws = nullptr; }
        if (pkt)           { av_packet_free(&pkt); }
        if (sw_frame)      { av_frame_free(&sw_frame); }
        if (frame)         { av_frame_free(&frame); }
        if (dec)           { avcodec_free_context(&dec); }
        if (hw_device_ctx) { av_buffer_unref(&hw_device_ctx); }
        if (fmt)           { avformat_close_input(&fmt); }
        video_stream_idx = -1;
        using_hw = false;
        is_still_image = false;
        rotation_deg = 0;
        last_pts = -1e9;
        last_sws_fmt = AV_PIX_FMT_NONE;
        last_frame = {};
    }

    bool convert_to_rgba(AVFrame* src, double pts, VideoFrameRGBA& out) {
        AVFrame* cpu_frame = src;
        if (using_hw && src->format == hw_pix_fmt) {
            av_frame_unref(sw_frame);
            if (av_hwframe_transfer_data(sw_frame, src, 0) < 0) return false;
            cpu_frame = sw_frame;
        }
        const auto fmt_pix = static_cast<AVPixelFormat>(cpu_frame->format);
        if (fmt_pix == AV_PIX_FMT_NONE || cpu_frame->width <= 0 || cpu_frame->height <= 0) return false;

        if (!sws || last_sws_fmt != fmt_pix || last_sws_w != cpu_frame->width || last_sws_h != cpu_frame->height) {
            if (sws) sws_freeContext(sws);
            sws = sws_getContext(
                cpu_frame->width, cpu_frame->height, fmt_pix,
                static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
                SWS_BILINEAR, nullptr, nullptr, nullptr
            );
            last_sws_fmt = fmt_pix;
            last_sws_w = cpu_frame->width;
            last_sws_h = cpu_frame->height;
        }
        if (!sws) return false;

        out.pts = pts;
        out.hw_decoded = using_hw;
        if (rotation_deg == 0) {
            out.width = out_w;
            out.height = out_h;
            out.rgba.resize(static_cast<size_t>(out_w) * out_h * 4);
            uint8_t* dst_planes[4] = {out.rgba.data(), nullptr, nullptr, nullptr};
            int dst_linesize[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
            sws_scale(sws, cpu_frame->data, cpu_frame->linesize, 0, cpu_frame->height, dst_planes, dst_linesize);
            return true;
        }

        std::vector<uint8_t> tmp(static_cast<size_t>(out_w) * out_h * 4);
        uint8_t* dst_planes[4] = {tmp.data(), nullptr, nullptr, nullptr};
        int dst_linesize[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
        sws_scale(sws, cpu_frame->data, cpu_frame->linesize, 0, cpu_frame->height, dst_planes, dst_linesize);

        if (rotation_deg == 90) {
            out.width = out_h;
            out.height = out_w;
            out.rgba.resize(tmp.size());
            for (uint32_t dy = 0; dy < out.height; ++dy) {
                for (uint32_t dx = 0; dx < out.width; ++dx) {
                    const uint32_t sx = dy;
                    const uint32_t sy = out_h - 1 - dx;
                    std::memcpy(&out.rgba[(static_cast<size_t>(dy) * out.width + dx) * 4],
                                &tmp[(static_cast<size_t>(sy) * out_w + sx) * 4], 4);
                }
            }
        } else if (rotation_deg == 270) {
            out.width = out_h;
            out.height = out_w;
            out.rgba.resize(tmp.size());
            for (uint32_t dy = 0; dy < out.height; ++dy) {
                for (uint32_t dx = 0; dx < out.width; ++dx) {
                    const uint32_t sx = out_w - 1 - dy;
                    const uint32_t sy = dx;
                    std::memcpy(&out.rgba[(static_cast<size_t>(dy) * out.width + dx) * 4],
                                &tmp[(static_cast<size_t>(sy) * out_w + sx) * 4], 4);
                }
            }
        } else {
            out.width = out_w;
            out.height = out_h;
            out.rgba.resize(tmp.size());
            for (uint32_t dy = 0; dy < out.height; ++dy) {
                for (uint32_t dx = 0; dx < out.width; ++dx) {
                    const uint32_t sx = out_w - 1 - dx;
                    const uint32_t sy = out_h - 1 - dy;
                    std::memcpy(&out.rgba[(static_cast<size_t>(dy) * out.width + dx) * 4],
                                &tmp[(static_cast<size_t>(sy) * out_w + sx) * 4], 4);
                }
            }
        }
        return true;
    }
};

VideoDecoderStream::VideoDecoderStream() : impl_(std::make_unique<Impl>()) {}
VideoDecoderStream::~VideoDecoderStream() = default;

bool VideoDecoderStream::is_open() const { return impl_->dec != nullptr; }
bool VideoDecoderStream::using_hw() const { return impl_->using_hw; }
double VideoDecoderStream::duration() const { return impl_->duration_sec; }

void VideoDecoderStream::close() { impl_->reset(); }

bool VideoDecoderStream::open(const std::string& file_path, uint32_t max_long_edge, bool prefer_hw) {
    impl_->reset();

    impl_->fmt = avformat_alloc_context();
    if (!impl_->fmt) return false;
    impl_->fmt->probesize = 262144;
    impl_->fmt->max_analyze_duration = 500000;

    if (avformat_open_input(&impl_->fmt, file_path.c_str(), nullptr, nullptr) < 0 || !impl_->fmt) {
        return false;
    }
    if (avformat_find_stream_info(impl_->fmt, nullptr) < 0) {
        impl_->reset();
        return false;
    }

    impl_->video_stream_idx = av_find_best_stream(impl_->fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (impl_->video_stream_idx < 0) {
        impl_->reset();
        return false;
    }

    AVStream* vs = impl_->fmt->streams[impl_->video_stream_idx];
    const AVCodec* codec = avcodec_find_decoder(vs->codecpar->codec_id);
    if (!codec) {
        impl_->reset();
        return false;
    }

    auto try_open = [&](bool use_hw) -> bool {
        AVCodecContext* ctx = avcodec_alloc_context3(codec);
        if (!ctx) return false;
        if (avcodec_parameters_to_context(ctx, vs->codecpar) < 0) {
            avcodec_free_context(&ctx);
            return false;
        }
        ctx->thread_count = 0; // auto threads

        if (use_hw) {
#ifdef _WIN32
            constexpr AVHWDeviceType kHwType = AV_HWDEVICE_TYPE_D3D11VA;
#elif defined(__APPLE__)
            constexpr AVHWDeviceType kHwType = AV_HWDEVICE_TYPE_VIDEOTOOLBOX;
#else
            constexpr AVHWDeviceType kHwType = AV_HWDEVICE_TYPE_VAAPI;
#endif
            AVPixelFormat found_fmt = AV_PIX_FMT_NONE;
            for (int i = 0;; ++i) {
                const AVCodecHWConfig* cfg = avcodec_get_hw_config(codec, i);
                if (!cfg) break;
                if ((cfg->methods & AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX) && cfg->device_type == kHwType) {
                    found_fmt = cfg->pix_fmt;
                    break;
                }
            }
            if (found_fmt == AV_PIX_FMT_NONE) {
                avcodec_free_context(&ctx);
                return false;
            }
            AVBufferRef* hw_ctx = nullptr;
            if (av_hwdevice_ctx_create(&hw_ctx, kHwType, nullptr, nullptr, 0) < 0 || !hw_ctx) {
                avcodec_free_context(&ctx);
                return false;
            }
            impl_->hw_device_ctx = hw_ctx;
            impl_->hw_pix_fmt = found_fmt;
            g_hw_pix_fmt = found_fmt;
            ctx->hw_device_ctx = av_buffer_ref(hw_ctx);
            ctx->opaque = &impl_->hw_pix_fmt;
            ctx->get_format = get_hw_format_cb;
        }

        if (avcodec_open2(ctx, codec, nullptr) < 0) {
            avcodec_free_context(&ctx);
            if (impl_->hw_device_ctx) {
                av_buffer_unref(&impl_->hw_device_ctx);
            }
            return false;
        }

        impl_->dec = ctx;
        impl_->using_hw = use_hw;
        return true;
    };

    // Detect single-frame still image streams (image2 / jpeg_pipe / png_pipe / webp_pipe etc.).
    // Still images must NOT use av_seek_frame (which breaks image2 demuxers) and should cache frame 0 permanently.
    {
        const std::string fmt_name = (impl_->fmt->iformat && impl_->fmt->iformat->name) ? impl_->fmt->iformat->name : "";
        const AVCodecID cid = vs->codecpar->codec_id;
        const bool image_codec = (cid == AV_CODEC_ID_MJPEG || cid == AV_CODEC_ID_PNG ||
                                  cid == AV_CODEC_ID_WEBP || cid == AV_CODEC_ID_BMP ||
                                  cid == AV_CODEC_ID_TIFF);
        const bool image_demux = (fmt_name.find("image2") != std::string::npos || fmt_name.find("_pipe") != std::string::npos);
        impl_->is_still_image = image_demux || (image_codec && vs->nb_frames <= 1);
    }

    bool opened = false;
    if (prefer_hw && !impl_->is_still_image) opened = try_open(true);
    if (!opened) opened = try_open(false);
    if (!opened) {
        impl_->reset();
        return false;
    }

    // Compute display-aspect-preserving capped dimensions (applying SAR & storing CW displaymatrix rotation).
    const double sar = get_valid_sar(vs->sample_aspect_ratio, vs->codecpar->sample_aspect_ratio);
    uint32_t w = static_cast<uint32_t>(std::max<long>(2, std::lround(std::max(2, vs->codecpar->width) * sar)));
    uint32_t h = static_cast<uint32_t>(std::max(2, vs->codecpar->height));
    const uint32_t long_edge = std::max(w, h);
    if (max_long_edge > 0 && long_edge > max_long_edge) {
        const double scale = static_cast<double>(max_long_edge) / long_edge;
        w = make_even(static_cast<uint32_t>(std::lround(w * scale)));
        h = make_even(static_cast<uint32_t>(std::lround(h * scale)));
    } else {
        w = make_even(w);
        h = make_even(h);
    }
    impl_->out_w = w;
    impl_->out_h = h;
    impl_->rotation_deg = get_cw_rotation_deg(vs->codecpar);
    impl_->duration_sec = (impl_->fmt->duration != AV_NOPTS_VALUE && impl_->fmt->duration > 0)
        ? static_cast<double>(impl_->fmt->duration) / AV_TIME_BASE
        : 0.0;

    impl_->frame = av_frame_alloc();
    impl_->sw_frame = av_frame_alloc();
    impl_->pkt = av_packet_alloc();
    return true;
}

bool VideoDecoderStream::decode_at(double target_sec, VideoFrameRGBA& out_frame) {
    if (!is_open()) return false;

    // Fast path for still images: once frame 0 is decoded, serve it at any timeline timestamp without seeking.
    if (impl_->is_still_image) {
        if (!impl_->last_frame.rgba.empty()) {
            out_frame = impl_->last_frame;
            return true;
        }
        target_sec = 0.0;
    } else {
        target_sec = std::max(0.0, target_sec);
        if (impl_->duration_sec > 0.0) {
            target_sec = std::min(target_sec, std::max(0.0, impl_->duration_sec - 1e-3));
        }

        // Reuse cached frame when requesting the exact same timestamp.
        if (impl_->last_pts >= 0.0 && std::abs(target_sec - impl_->last_pts) < 0.008 && !impl_->last_frame.rgba.empty()) {
            out_frame = impl_->last_frame;
            return true;
        }
    }

    AVStream* vs = impl_->fmt->streams[impl_->video_stream_idx];
    const double tb = av_q2d(vs->time_base);

    // Avoid costly long-GOP seek when stepping forward within 1.5 seconds, and never seek still image demuxers.
    const bool need_seek = !impl_->is_still_image &&
        ((impl_->last_pts < 0.0) || (target_sec < impl_->last_pts) || (target_sec - impl_->last_pts > 1.5));
    if (need_seek) {
        const int64_t seek_ts = static_cast<int64_t>(target_sec / tb);
        av_seek_frame(impl_->fmt, impl_->video_stream_idx, seek_ts, AVSEEK_FLAG_BACKWARD);
        avcodec_flush_buffers(impl_->dec);
        impl_->last_pts = -1e9;
    }

    bool got_any = false;
    VideoFrameRGBA best;

    auto consume_decoded = [&]() -> bool {
        while (avcodec_receive_frame(impl_->dec, impl_->frame) >= 0) {
            const int64_t raw_pts = (impl_->frame->best_effort_timestamp != AV_NOPTS_VALUE)
                ? impl_->frame->best_effort_timestamp
                : impl_->frame->pts;
            const double pts_sec = (raw_pts != AV_NOPTS_VALUE) ? (raw_pts * tb) : 0.0;

            if (pts_sec >= target_sec - 0.015 || !got_any) {
                if (impl_->convert_to_rgba(impl_->frame, pts_sec, best)) {
                    got_any = true;
                    impl_->last_pts = pts_sec;
                    impl_->last_frame = best;
                }
            } else {
                impl_->last_pts = pts_sec;
            }
            av_frame_unref(impl_->frame);
            if (got_any && impl_->last_pts >= target_sec - 0.015) return true;
        }
        return false;
    };

    while (av_read_frame(impl_->fmt, impl_->pkt) >= 0) {
        if (impl_->pkt->stream_index == impl_->video_stream_idx) {
            if (avcodec_send_packet(impl_->dec, impl_->pkt) >= 0) {
                if (consume_decoded()) {
                    av_packet_unref(impl_->pkt);
                    out_frame = best;
                    return true;
                }
            }
        }
        av_packet_unref(impl_->pkt);
    }

    // Flush end-of-stream frames.
    avcodec_send_packet(impl_->dec, nullptr);
    consume_decoded();

    if (got_any) {
        out_frame = best;
        return true;
    }
    if (!impl_->last_frame.rgba.empty()) {
        out_frame = impl_->last_frame;
        return true;
    }
    return false;
}

DecoderPool::DecoderPool(size_t max_streams) : max_streams_(std::max<size_t>(1, max_streams)) {}
DecoderPool::~DecoderPool() = default;

void DecoderPool::clear() {
    std::lock_guard<std::mutex> lk(mu_);
    entries_.clear();
}

bool DecoderPool::decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out) {
    std::lock_guard<std::mutex> lk(mu_);
    const std::string key = file_path + "|" + std::to_string(max_long_edge);
    ++tick_;

    for (auto& e : entries_) {
        if (e.key == key) {
            e.last_used = tick_;
            return e.stream->decode_at(target_sec, out);
        }
    }

    if (entries_.size() >= max_streams_) {
        auto victim = std::min_element(entries_.begin(), entries_.end(), [](const Entry& a, const Entry& b) {
            return a.last_used < b.last_used;
        });
        entries_.erase(victim);
    }

    auto stream = std::make_unique<VideoDecoderStream>();
    if (!stream->open(file_path, max_long_edge, true)) return false;
    bool ok = stream->decode_at(target_sec, out);
    entries_.push_back({key, tick_, std::move(stream)});
    return ok;
}

} // namespace openeditroom
