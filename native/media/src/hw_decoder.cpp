#include "directcut/media_engine.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <mutex>
#include <thread>
#include <unordered_set>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/display.h>
#include <libavutil/hwcontext.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}

namespace directcut {

namespace {

constexpr size_t kGlobalGopCacheBudgetBytes = 192ULL * 1024ULL * 1024ULL; // 192 MB process-wide reverse GOP cache cap
constexpr size_t kMaxPerStreamGopFrames = 32;
std::atomic<size_t> g_gop_cache_bytes{0};

// Thread-safe per-context HW format negotiation (zero global mutable state).
AVPixelFormat get_hw_format_cb(AVCodecContext* ctx, const AVPixelFormat* pix_fmts) {
    const auto* wanted = static_cast<const AVPixelFormat*>(ctx->opaque);
    if (wanted && *wanted != AV_PIX_FMT_NONE) {
        for (const AVPixelFormat* p = pix_fmts; *p != AV_PIX_FMT_NONE; ++p) {
            if (*p == *wanted) return *p;
        }
    }
    return pix_fmts[0];
}

// Process-wide shared HW device context (D3D11VA / VideoToolbox / VAAPI) to eliminate per-stream device creation latency & VRAM overhead.
AVBufferRef* acquire_shared_hw_device(AVHWDeviceType hw_type) {
    struct SharedHwHolder {
        std::mutex mu;
        AVHWDeviceType type = AV_HWDEVICE_TYPE_NONE;
        AVBufferRef* ctx = nullptr;
        bool tried = false;
        ~SharedHwHolder() {
            if (ctx) av_buffer_unref(&ctx);
        }
    };
    static SharedHwHolder holder;
    std::lock_guard<std::mutex> lk(holder.mu);
    if (holder.ctx && holder.type == hw_type) {
        return av_buffer_ref(holder.ctx);
    }
    if (holder.tried && holder.type == hw_type) {
        return nullptr;
    }
    if (holder.ctx) av_buffer_unref(&holder.ctx);
    holder.type = hw_type;
    holder.tried = true;
    if (av_hwdevice_ctx_create(&holder.ctx, hw_type, nullptr, nullptr, 0) < 0 || !holder.ctx) {
        holder.ctx = nullptr;
        return nullptr;
    }
    return av_buffer_ref(holder.ctx);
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

// Cache-tiled 32x32 32-bit pixel transpose for 90/270 deg rotation (eliminates L1 cache thrashing).
void rotate_rgba_tiled(
    const uint8_t* src_bytes,
    uint32_t src_w,
    uint32_t src_h,
    int rotation_deg,
    uint8_t* dst_bytes,
    uint32_t dst_w,
    uint32_t dst_h
) {
    const auto* src = reinterpret_cast<const uint32_t*>(src_bytes);
    auto* dst = reinterpret_cast<uint32_t*>(dst_bytes);
    constexpr uint32_t kTile = 32;

    if (rotation_deg == 90) {
        for (uint32_t ty = 0; ty < dst_h; ty += kTile) {
            const uint32_t y_end = std::min(dst_h, ty + kTile);
            for (uint32_t tx = 0; tx < dst_w; tx += kTile) {
                const uint32_t x_end = std::min(dst_w, tx + kTile);
                for (uint32_t dy = ty; dy < y_end; ++dy) {
                    uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
                    const uint32_t sx = dy;
                    for (uint32_t dx = tx; dx < x_end; ++dx) {
                        const uint32_t sy = src_h - 1u - dx;
                        dst_row[dx] = src[static_cast<size_t>(sy) * src_w + sx];
                    }
                }
            }
        }
    } else if (rotation_deg == 270) {
        for (uint32_t ty = 0; ty < dst_h; ty += kTile) {
            const uint32_t y_end = std::min(dst_h, ty + kTile);
            for (uint32_t tx = 0; tx < dst_w; tx += kTile) {
                const uint32_t x_end = std::min(dst_w, tx + kTile);
                for (uint32_t dy = ty; dy < y_end; ++dy) {
                    uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
                    const uint32_t sx = src_w - 1u - dy;
                    for (uint32_t dx = tx; dx < x_end; ++dx) {
                        const uint32_t sy = dx;
                        dst_row[dx] = src[static_cast<size_t>(sy) * src_w + sx];
                    }
                }
            }
        }
    } else {
        for (uint32_t dy = 0; dy < dst_h; ++dy) {
            uint32_t* dst_row = dst + static_cast<size_t>(dy) * dst_w;
            const uint32_t* src_row = src + static_cast<size_t>(src_h - 1u - dy) * src_w;
            for (uint32_t dx = 0; dx < dst_w; ++dx) {
                dst_row[dx] = src_row[src_w - 1u - dx];
            }
        }
    }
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
    std::vector<uint8_t> rot_scratch;

    double duration_sec = 0.0;
    double nominal_frame_step = 1.0 / 30.0;
    double last_pts = -1e9;
    std::shared_ptr<const VideoFrameRGBA> last_frame;

    // Reverse/scrub GOP ring cache sorted by ascending PTS, bounded by per-stream count & 192MB global budget.
    std::deque<std::shared_ptr<const VideoFrameRGBA>> gop_cache;
    size_t gop_cache_bytes = 0;

    // Background async prefetcher for the previous GOP chunk during continuous reverse playback (Reverser parity).
    std::string opened_path;
    uint32_t opened_max_edge = 1920;
    bool disable_prefetch = false;
    std::mutex prefetch_mu;
    std::condition_variable prefetch_cv;
    std::thread prefetch_thr;
    bool prefetch_stop = false;
    bool prefetch_has_req = false;
    double prefetch_req_lo = 0.0;
    double prefetch_req_hi = 0.0;
    double prefetch_last_hi = -1.0;
    std::deque<std::shared_ptr<const VideoFrameRGBA>> prefetch_ready;
    size_t prefetch_ready_bytes = 0;

    ~Impl() { reset(); }

    void stop_prefetcher() {
        {
            std::lock_guard<std::mutex> lk(prefetch_mu);
            prefetch_stop = true;
            prefetch_has_req = false;
        }
        prefetch_cv.notify_all();
        if (prefetch_thr.joinable()) {
            prefetch_thr.join();
        }
        std::lock_guard<std::mutex> lk(prefetch_mu);
        if (prefetch_ready_bytes > 0) {
            g_gop_cache_bytes.fetch_sub(prefetch_ready_bytes, std::memory_order_relaxed);
            prefetch_ready_bytes = 0;
        }
        prefetch_ready.clear();
        prefetch_stop = false;
        prefetch_last_hi = -1.0;
    }

    void prefetch_worker_loop() {
        while (true) {
            double lo = 0.0, hi = 0.0;
            std::string path_copy;
            uint32_t edge_copy = 1920;
            {
                std::unique_lock<std::mutex> lk(prefetch_mu);
                prefetch_cv.wait(lk, [this] { return prefetch_stop || prefetch_has_req; });
                if (prefetch_stop) return;
                lo = prefetch_req_lo;
                hi = prefetch_req_hi;
                path_copy = opened_path;
                edge_copy = opened_max_edge;
                prefetch_has_req = false;
            }
            if (path_copy.empty() || hi <= lo + 0.01) continue;

            VideoDecoderStream aux;
            if (!aux.open(path_copy, edge_copy, false)) continue;
            aux.impl_->disable_prefetch = true;
            // Decode backwards into aux's own GOP ring at `hi`, which populates [lo..hi] sequentially in one seek.
            std::shared_ptr<const VideoFrameRGBA> dummy;
            aux.decode_at_shared(hi, dummy);
            // Step once slightly earlier to trigger reverse-window fill across [lo..hi].
            const double step_back = std::max(lo, hi - std::max(0.02, nominal_frame_step));
            aux.decode_at_shared(step_back, dummy);

            std::deque<std::shared_ptr<const VideoFrameRGBA>> batch;
            size_t batch_bytes = 0;
            if (aux.impl_) {
                for (const auto& f : aux.impl_->gop_cache) {
                    if (f && f->pts >= lo - 0.05 && f->pts <= hi + 0.05) {
                        batch_bytes += f->rgba.size();
                        batch.push_back(f);
                    }
                }
            }
            if (batch.empty()) continue;

            std::lock_guard<std::mutex> lk(prefetch_mu);
            if (prefetch_stop) return;
            if (prefetch_ready_bytes > 0) {
                g_gop_cache_bytes.fetch_sub(prefetch_ready_bytes, std::memory_order_relaxed);
                prefetch_ready_bytes = 0;
            }
            prefetch_ready.clear();
            if (g_gop_cache_bytes.load(std::memory_order_relaxed) + batch_bytes <= kGlobalGopCacheBudgetBytes) {
                prefetch_ready = std::move(batch);
                prefetch_ready_bytes = batch_bytes;
                g_gop_cache_bytes.fetch_add(batch_bytes, std::memory_order_relaxed);
            }
        }
    }

    void maybe_schedule_prev_gop_prefetch(double cur_lo_pts) {
        if (disable_prefetch || is_still_image || opened_path.empty() || cur_lo_pts <= nominal_frame_step * 2.0) return;
        const double window_span = std::max(0.4, std::min(1.2, static_cast<double>(kMaxPerStreamGopFrames) * nominal_frame_step * 0.75));
        const double req_hi = std::max(0.0, cur_lo_pts - nominal_frame_step * 0.5);
        const double req_lo = std::max(0.0, req_hi - window_span);
        if (req_hi <= req_lo + 0.02) return;

        std::lock_guard<std::mutex> lk(prefetch_mu);
        if (std::abs(prefetch_last_hi - req_hi) < 0.15) return;
        prefetch_last_hi = req_hi;
        prefetch_req_lo = req_lo;
        prefetch_req_hi = req_hi;
        prefetch_has_req = true;
        if (!prefetch_thr.joinable()) {
            prefetch_stop = false;
            prefetch_thr = std::thread([this] { prefetch_worker_loop(); });
        }
        prefetch_cv.notify_one();
    }

    std::shared_ptr<const VideoFrameRGBA> consume_prefetched_gop_if_hit(double target_sec) {
        std::lock_guard<std::mutex> lk(prefetch_mu);
        if (prefetch_ready.empty()) return nullptr;
        const double tol = std::max(0.025, nominal_frame_step * 1.15);
        if (target_sec < prefetch_ready.front()->pts - tol || target_sec > prefetch_ready.back()->pts + tol) {
            return nullptr;
        }
        // Adopt prefetched chunk as the active gop_cache seamlessly (zero seek!).
        clear_gop_cache();
        gop_cache = std::move(prefetch_ready);
        gop_cache_bytes = prefetch_ready_bytes;
        prefetch_ready_bytes = 0;
        return lookup_gop_cache(target_sec);
    }

    void clear_gop_cache() {
        if (gop_cache_bytes > 0) {
            g_gop_cache_bytes.fetch_sub(gop_cache_bytes, std::memory_order_relaxed);
            gop_cache_bytes = 0;
        }
        gop_cache.clear();
    }

    void push_gop_frame(const std::shared_ptr<const VideoFrameRGBA>& f) {
        if (!f || f->rgba.empty()) return;
        const size_t fbytes = f->rgba.size();
        // If frame is strictly older than back, reset ring (new seek window).
        if (!gop_cache.empty() && f->pts < gop_cache.back()->pts - 1e-4) {
            clear_gop_cache();
        }
        // Avoid duplicating nearly identical PTS.
        if (!gop_cache.empty() && std::abs(gop_cache.back()->pts - f->pts) < 1e-4) {
            return;
        }
        // Respect per-stream count limit and global 192 MB budget.
        while (!gop_cache.empty() &&
               (gop_cache.size() >= kMaxPerStreamGopFrames ||
                g_gop_cache_bytes.load(std::memory_order_relaxed) + fbytes > kGlobalGopCacheBudgetBytes)) {
            const size_t drop = gop_cache.front()->rgba.size();
            gop_cache.pop_front();
            gop_cache_bytes = (gop_cache_bytes >= drop) ? (gop_cache_bytes - drop) : 0;
            g_gop_cache_bytes.fetch_sub(drop, std::memory_order_relaxed);
        }
        if (g_gop_cache_bytes.load(std::memory_order_relaxed) + fbytes <= kGlobalGopCacheBudgetBytes) {
            gop_cache.push_back(f);
            gop_cache_bytes += fbytes;
            g_gop_cache_bytes.fetch_add(fbytes, std::memory_order_relaxed);
        }
    }

    std::shared_ptr<const VideoFrameRGBA> lookup_gop_cache(double target_sec) const {
        if (gop_cache.empty()) return nullptr;
        const double tol = std::max(0.018, nominal_frame_step * 0.65);
        const double lo = gop_cache.front()->pts;
        const double hi = gop_cache.back()->pts;
        if (target_sec < lo - tol || target_sec > hi + tol) return nullptr;

        auto it = std::lower_bound(
            gop_cache.begin(),
            gop_cache.end(),
            target_sec,
            [](const std::shared_ptr<const VideoFrameRGBA>& f, double t) { return f->pts < t; }
        );
        std::shared_ptr<const VideoFrameRGBA> best;
        double best_diff = 1e9;
        if (it != gop_cache.end()) {
            const double d = std::abs((*it)->pts - target_sec);
            if (d < best_diff) { best_diff = d; best = *it; }
        }
        if (it != gop_cache.begin()) {
            auto prev = std::prev(it);
            const double d = std::abs((*prev)->pts - target_sec);
            if (d <= best_diff + 1e-6) { best_diff = d; best = *prev; }
        }
        if (best && best_diff <= std::max(0.025, nominal_frame_step * 1.15)) {
            return best;
        }
        return nullptr;
    }

    void reset() {
        stop_prefetcher();
        clear_gop_cache();
        opened_path.clear();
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
        last_frame.reset();
        rot_scratch.clear();
    }

    std::shared_ptr<VideoFrameRGBA> convert_to_rgba(AVFrame* src, double pts) {
        AVFrame* cpu_frame = src;
        if (using_hw && src->format == hw_pix_fmt) {
            av_frame_unref(sw_frame);
            if (av_hwframe_transfer_data(sw_frame, src, 0) < 0) return nullptr;
            cpu_frame = sw_frame;
        }
        const auto fmt_pix = static_cast<AVPixelFormat>(cpu_frame->format);
        if (fmt_pix == AV_PIX_FMT_NONE || cpu_frame->width <= 0 || cpu_frame->height <= 0) return nullptr;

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
        if (!sws) return nullptr;

        auto out = std::make_shared<VideoFrameRGBA>();
        out->pts = pts;
        out->hw_decoded = using_hw;
        out->frame_uid = next_video_frame_uid();
        const size_t nbytes = static_cast<size_t>(out_w) * out_h * 4;
        if (rotation_deg == 0) {
            out->width = out_w;
            out->height = out_h;
            out->rgba.resize(nbytes);
            uint8_t* dst_planes[4] = {out->rgba.data(), nullptr, nullptr, nullptr};
            int dst_linesize[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
            sws_scale(sws, cpu_frame->data, cpu_frame->linesize, 0, cpu_frame->height, dst_planes, dst_linesize);
            return out;
        }

        if (rot_scratch.size() != nbytes) rot_scratch.resize(nbytes);
        uint8_t* dst_planes[4] = {rot_scratch.data(), nullptr, nullptr, nullptr};
        int dst_linesize[4] = {static_cast<int>(out_w * 4), 0, 0, 0};
        sws_scale(sws, cpu_frame->data, cpu_frame->linesize, 0, cpu_frame->height, dst_planes, dst_linesize);

        out->width = (rotation_deg == 90 || rotation_deg == 270) ? out_h : out_w;
        out->height = (rotation_deg == 90 || rotation_deg == 270) ? out_w : out_h;
        out->rgba.resize(nbytes);
        rotate_rgba_tiled(rot_scratch.data(), out_w, out_h, rotation_deg, out->rgba.data(), out->width, out->height);
        return out;
    }
};

VideoDecoderStream::VideoDecoderStream() : impl_(std::make_unique<Impl>()) {}
VideoDecoderStream::~VideoDecoderStream() = default;

bool VideoDecoderStream::is_open() const { return impl_->dec != nullptr; }
bool VideoDecoderStream::using_hw() const { return impl_->using_hw; }
double VideoDecoderStream::duration() const { return impl_->duration_sec; }
size_t VideoDecoderStream::cached_bytes() const { return impl_->gop_cache_bytes; }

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
            AVBufferRef* hw_ctx = acquire_shared_hw_device(kHwType);
            if (!hw_ctx) {
                avcodec_free_context(&ctx);
                return false;
            }
            impl_->hw_device_ctx = hw_ctx;
            impl_->hw_pix_fmt = found_fmt;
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
    const double fps = av_q2d(vs->avg_frame_rate.num > 0 ? vs->avg_frame_rate : vs->r_frame_rate);
    if (fps > 1.0 && fps < 240.0) impl_->nominal_frame_step = 1.0 / fps;

    impl_->frame = av_frame_alloc();
    impl_->sw_frame = av_frame_alloc();
    impl_->pkt = av_packet_alloc();
    impl_->opened_path = file_path;
    impl_->opened_max_edge = max_long_edge;
    return true;
}

bool VideoDecoderStream::decode_at_shared(double target_sec, std::shared_ptr<const VideoFrameRGBA>& out_frame) {
    if (!is_open()) return false;

    if (impl_->is_still_image) {
        if (impl_->last_frame && !impl_->last_frame->rgba.empty()) {
            out_frame = impl_->last_frame;
            return true;
        }
        target_sec = 0.0;
    } else {
        target_sec = std::max(0.0, target_sec);
        if (impl_->duration_sec > 0.0) {
            target_sec = std::min(target_sec, std::max(0.0, impl_->duration_sec - 1e-3));
        }

        // 1. Exact/near timestamp hit on last decoded frame (0 decode, 0 copy).
        if (impl_->last_pts >= 0.0 && std::abs(target_sec - impl_->last_pts) < 0.008 &&
            impl_->last_frame && !impl_->last_frame->rgba.empty()) {
            out_frame = impl_->last_frame;
            return true;
        }

        // 2. Reverse / scrub GOP ring cache hit (0 seek, 0 decode, 0 GPU transfer).
        if (auto hit = impl_->lookup_gop_cache(target_sec)) {
            if (!impl_->gop_cache.empty() && target_sec <= impl_->gop_cache.front()->pts + impl_->nominal_frame_step * 6.0) {
                impl_->maybe_schedule_prev_gop_prefetch(impl_->gop_cache.front()->pts);
            }
            out_frame = hit;
            return true;
        }
        // 2b. Check background prefetched previous GOP chunk for seamless reverse boundary crossing.
        if (auto hit = impl_->consume_prefetched_gop_if_hit(target_sec)) {
            if (!impl_->gop_cache.empty()) {
                impl_->maybe_schedule_prev_gop_prefetch(impl_->gop_cache.front()->pts);
            }
            out_frame = hit;
            return true;
        }
    }

    AVStream* vs = impl_->fmt->streams[impl_->video_stream_idx];
    const double tb = av_q2d(vs->time_base);

    const bool is_reverse = !impl_->is_still_image && (impl_->last_pts >= 0.0) && (target_sec < impl_->last_pts - 0.008);
    const bool need_seek = !impl_->is_still_image &&
        ((impl_->last_pts < 0.0) || is_reverse || (target_sec - impl_->last_pts > 1.5));

    // When reverse-stepping, cache up to N frames approaching target_sec inside the GOP so the next
    // N-1 reverse steps hit RAM at <0.1ms instead of re-seeking & re-decoding the whole GOP.
    const size_t frame_bytes = static_cast<size_t>(impl_->out_w) * impl_->out_h * 4;
    const size_t max_budget_frames = std::max<size_t>(2, std::min<size_t>(
        kMaxPerStreamGopFrames,
        ((kGlobalGopCacheBudgetBytes * 7) / 8) / std::max<size_t>(1, frame_bytes)
    ));
    const double reverse_window_start = is_reverse
        ? std::max(0.0, target_sec - static_cast<double>(max_budget_frames) * impl_->nominal_frame_step)
        : 1e18;

    if (need_seek) {
        const int64_t seek_ts = static_cast<int64_t>(target_sec / tb);
        av_seek_frame(impl_->fmt, impl_->video_stream_idx, seek_ts, AVSEEK_FLAG_BACKWARD);
        avcodec_flush_buffers(impl_->dec);
        impl_->last_pts = -1e9;
        if (is_reverse) impl_->clear_gop_cache();
    }

    std::shared_ptr<const VideoFrameRGBA> best;
    // Keep a fallback AVFrame only if we reach EOF without ever crossing target_sec - 0.015
    // (eliminates wasteful GPU->CPU transfer & sws_scale on distant keyframes during forward seeks).
    AVFrame* fallback_frame = nullptr;
    double fallback_pts = -1e9;

    auto consume_decoded = [&]() -> bool {
        while (avcodec_receive_frame(impl_->dec, impl_->frame) >= 0) {
            const int64_t raw_pts = (impl_->frame->best_effort_timestamp != AV_NOPTS_VALUE)
                ? impl_->frame->best_effort_timestamp
                : impl_->frame->pts;
            const double pts_sec = (raw_pts != AV_NOPTS_VALUE) ? (raw_pts * tb) : 0.0;

            const bool at_target = (pts_sec >= target_sec - 0.015);
            const bool in_reverse_window = is_reverse && (pts_sec >= reverse_window_start - 0.005);

            if (at_target || in_reverse_window) {
                if (auto conv = impl_->convert_to_rgba(impl_->frame, pts_sec)) {
                    impl_->last_pts = pts_sec;
                    impl_->last_frame = conv;
                    best = conv;
                    if (is_reverse) {
                        impl_->push_gop_frame(conv);
                    }
                }
            } else {
                impl_->last_pts = pts_sec;
                if (!fallback_frame) fallback_frame = av_frame_alloc();
                if (fallback_frame) {
                    av_frame_unref(fallback_frame);
                    av_frame_ref(fallback_frame, impl_->frame);
                    fallback_pts = pts_sec;
                }
            }
            av_frame_unref(impl_->frame);
            if (at_target && best) return true;
        }
        return false;
    };

    while (av_read_frame(impl_->fmt, impl_->pkt) >= 0) {
        if (impl_->pkt->stream_index == impl_->video_stream_idx) {
            if (avcodec_send_packet(impl_->dec, impl_->pkt) >= 0) {
                if (consume_decoded()) {
                    av_packet_unref(impl_->pkt);
                    if (fallback_frame) av_frame_free(&fallback_frame);
                    if (is_reverse && !impl_->gop_cache.empty()) {
                        impl_->maybe_schedule_prev_gop_prefetch(impl_->gop_cache.front()->pts);
                    }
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

    if (!best && fallback_frame) {
        if (auto conv = impl_->convert_to_rgba(fallback_frame, fallback_pts)) {
            impl_->last_pts = fallback_pts;
            impl_->last_frame = conv;
            best = conv;
        }
    }
    if (fallback_frame) av_frame_free(&fallback_frame);

    if (best) {
        out_frame = best;
        return true;
    }
    if (impl_->last_frame && !impl_->last_frame->rgba.empty()) {
        out_frame = impl_->last_frame;
        return true;
    }
    return false;
}

bool VideoDecoderStream::decode_at(double target_sec, VideoFrameRGBA& out_frame) {
    std::shared_ptr<const VideoFrameRGBA> shared;
    if (!decode_at_shared(target_sec, shared) || !shared) return false;
    out_frame = *shared;
    return true;
}

DecoderPool::DecoderPool(size_t max_streams) : max_streams_(std::max<size_t>(1, max_streams)) {}
DecoderPool::~DecoderPool() = default;

void DecoderPool::clear() {
    std::vector<std::shared_ptr<StreamSlot>> doomed;
    {
        std::lock_guard<std::mutex> lk(mu_);
        doomed.swap(entries_);
    }
    // Destroy stream slots & join background prefetch threads strictly outside `mu_`.
}

size_t DecoderPool::evict_idle(double max_idle_sec) {
    const auto now = std::chrono::steady_clock::now();
    std::vector<std::shared_ptr<StreamSlot>> doomed;
    size_t evicted = 0;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (auto it = entries_.begin(); it != entries_.end(); ) {
            const double idle = std::chrono::duration<double>(now - (*it)->last_access_tp).count();
            if (idle >= max_idle_sec) {
                std::unique_lock<std::mutex> slk((*it)->stream_mu, std::try_to_lock);
                if (slk.owns_lock()) {
                    // Hold an extra shared_ptr and unlock `stream_mu` BEFORE erasing from `entries_`
                    // and BEFORE destroying StreamSlot (prevents mutex UAF & pool-lock stall on prefetch join).
                    auto holder = *it;
                    slk.unlock();
                    doomed.push_back(std::move(holder));
                    it = entries_.erase(it);
                    ++evicted;
                    continue;
                }
            }
            ++it;
        }
    }
    return evicted;
}

size_t DecoderPool::active_stream_count() const {
    std::lock_guard<std::mutex> lk(mu_);
    return entries_.size();
}

size_t DecoderPool::peak_decoder_count() const {
    return peak_streams_.load(std::memory_order_acquire);
}

void DecoderPool::reset_peak_decoder_count() {
    std::lock_guard<std::mutex> lk(mu_);
    peak_streams_.store(entries_.size(), std::memory_order_release);
}

size_t DecoderPool::evict_outside_active_window(
    const Project& project,
    double time_sec,
    double window_margin_sec
) {
    const double margin = std::max(0.1, window_margin_sec);
    std::unordered_set<std::string> hidden_tracks;
    for (const auto& tr : project.video_tracks) {
        if (tr.hidden) hidden_tracks.insert(tr.id);
    }

    std::unordered_set<std::string> active_paths;
    active_paths.reserve(16);

    for (const auto& c : project.clips) {
        if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) continue;
        if (!c.asset_id.has_value()) continue;
        if (hidden_tracks.count(c.track_id) > 0) continue;
        const double extra_trans = c.transition_in.has_value() ? std::max(0.0, c.transition_in->duration) : 0.0;
        const double win_lo = c.start - margin - extra_trans;
        const double win_hi = c.end() + margin + extra_trans;
        if (time_sec >= win_lo && time_sec <= win_hi) {
            if (const MediaAsset* a = project.find_asset(*c.asset_id)) {
                active_paths.insert(a->playable_path.value_or(a->path));
            }
        }
    }

    std::vector<std::shared_ptr<StreamSlot>> doomed;
    size_t evicted = 0;
    {
        std::lock_guard<std::mutex> lk(mu_);
        for (auto it = entries_.begin(); it != entries_.end(); ) {
            if (active_paths.count((*it)->file_path) == 0) {
                std::unique_lock<std::mutex> slk((*it)->stream_mu, std::try_to_lock);
                if (slk.owns_lock()) {
                    auto holder = *it;
                    slk.unlock();
                    doomed.push_back(std::move(holder));
                    it = entries_.erase(it);
                    ++evicted;
                    continue;
                }
            }
            ++it;
        }
    }
    return evicted;
}

bool DecoderPool::decode_frame_shared(
    const std::string& file_path,
    double target_sec,
    uint32_t max_long_edge,
    std::shared_ptr<const VideoFrameRGBA>& out
) {
    // Opportunistic 2s idle cross-stream release (keeps memory & HW decoder slots tight).
    evict_idle(2.0);

    const std::string key = file_path + "|" + std::to_string(max_long_edge);
    const auto now_tp = std::chrono::steady_clock::now();
    std::shared_ptr<StreamSlot> slot;
    {
        std::lock_guard<std::mutex> lk(mu_);
        ++tick_;
        for (auto& e : entries_) {
            if (e->key == key) {
                e->last_used = tick_;
                e->last_access_tp = now_tp;
                slot = e;
                break;
            }
        }
        if (!slot) {
            if (entries_.size() >= max_streams_) {
                auto victim = std::min_element(entries_.begin(), entries_.end(),
                    [](const std::shared_ptr<StreamSlot>& a, const std::shared_ptr<StreamSlot>& b) {
                        return a->last_used < b->last_used;
                    });
                entries_.erase(victim);
            }
            slot = std::make_shared<StreamSlot>();
            slot->key = key;
            slot->file_path = file_path;
            slot->last_used = tick_;
            slot->last_access_tp = now_tp;
            slot->stream = std::make_unique<VideoDecoderStream>();
            entries_.push_back(slot);
            const size_t cur_n = entries_.size();
            size_t prev_peak = peak_streams_.load(std::memory_order_relaxed);
            while (cur_n > prev_peak && !peak_streams_.compare_exchange_weak(prev_peak, cur_n, std::memory_order_acq_rel)) {}
        }
    }

    // Fine-grained per-stream lock: multi-track decodes run concurrently across distinct media files.
    std::lock_guard<std::mutex> slk(slot->stream_mu);
    slot->last_access_tp = std::chrono::steady_clock::now();
    if (!slot->opened) {
        if (!slot->stream->open(file_path, max_long_edge, true)) {
            std::lock_guard<std::mutex> lk(mu_);
            entries_.erase(std::remove(entries_.begin(), entries_.end(), slot), entries_.end());
            return false;
        }
        slot->opened = true;
    }
    return slot->stream->decode_at_shared(target_sec, out);
}

bool DecoderPool::decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out) {
    std::shared_ptr<const VideoFrameRGBA> shared;
    if (!decode_frame_shared(file_path, target_sec, max_long_edge, shared) || !shared) return false;
    out = *shared;
    return true;
}

// ============================================================================
// DualPreloadDecoder — Zero-Flash Dual-Slot Cut-Point Preloader (v1.6.0)
// ============================================================================

struct DualPreloadDecoder::Impl {
    struct PreloadSlot {
        std::string media_path;
        double source_time = -1.0;
        uint32_t max_edge = 0;
        std::shared_ptr<const VideoFrameRGBA> frame;
    };

    struct PreloadReq {
        std::string media_path;
        double source_time = 0.0;
        uint32_t max_edge = 1280;
    };

    mutable std::mutex mu;
    std::condition_variable cv;
    std::condition_variable idle_cv;
    std::array<PreloadSlot, 2> slots{};
    size_t write_idx = 0;
    uint64_t clear_gen = 0;
    std::vector<PreloadReq> pending;
    bool busy = false;
    std::atomic<bool> stop{false};
    std::atomic<bool> doomed{false};
    std::atomic<size_t> hits{0};
    std::atomic<size_t> loaded{0};
    std::thread worker;
    DecoderPool pool{2};

    bool has_slot_locked(const std::string& path, double src_t, uint32_t max_edge) const {
        for (const auto& s : slots) {
            if (s.frame && s.media_path == path && s.max_edge >= max_edge && std::abs(s.source_time - src_t) <= 0.06) {
                return true;
            }
        }
        return false;
    }

    void ensure_worker_locked() {
        if (worker.joinable() || stop.load(std::memory_order_acquire) || doomed.load(std::memory_order_acquire)) return;
        worker = std::thread([this]() { worker_loop(); });
    }

    void worker_loop() {
        for (;;) {
            PreloadReq req;
            uint64_t req_gen = 0;
            {
                std::unique_lock<std::mutex> lk(mu);
                busy = false;
                idle_cv.notify_all();
                cv.wait(lk, [this]() {
                    return stop.load(std::memory_order_acquire) || doomed.load(std::memory_order_acquire) || !pending.empty();
                });
                if (stop.load(std::memory_order_acquire) || doomed.load(std::memory_order_acquire)) break;
                req = std::move(pending.front());
                pending.erase(pending.begin());
                if (has_slot_locked(req.media_path, req.source_time, req.max_edge)) continue;
                req_gen = clear_gen;
                busy = true;
            }

            // Cooperative brief yield if main playback gate is busy (keeps preload non-blocking while still ahead of cuts).
            if (PlaybackGate::shared().is_playing()) {
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            }
            if (stop.load(std::memory_order_acquire) || doomed.load(std::memory_order_acquire)) break;

            std::shared_ptr<const VideoFrameRGBA> decoded_frame;
            const bool ok = pool.decode_frame_shared(req.media_path, req.source_time, req.max_edge, decoded_frame);
            if (stop.load(std::memory_order_acquire) || doomed.load(std::memory_order_acquire)) break;

            if (ok && decoded_frame && !decoded_frame->rgba.empty()) {
                std::lock_guard<std::mutex> lk(mu);
                // Guard against ABA stale write-back if clear() / project switch happened during off-lock decode.
                if (!doomed.load(std::memory_order_acquire) && req_gen == clear_gen) {
                    auto& dst = slots[write_idx];
                    dst.media_path = req.media_path;
                    dst.source_time = req.source_time;
                    dst.max_edge = req.max_edge;
                    dst.frame = std::move(decoded_frame);
                    write_idx = (write_idx + 1u) % 2u;
                    loaded.fetch_add(1, std::memory_order_relaxed);
                }
            }
        }
        {
            std::lock_guard<std::mutex> lk(mu);
            busy = false;
        }
        idle_cv.notify_all();
    }
};

DualPreloadDecoder::DualPreloadDecoder() : impl_(std::make_unique<Impl>()) {}

DualPreloadDecoder::~DualPreloadDecoder() {
    shutdown();
}

void DualPreloadDecoder::schedule_next_cut(const Project& project, double playhead_sec, uint32_t max_edge) {
    if (!impl_ || impl_->doomed.load(std::memory_order_acquire) || impl_->stop.load(std::memory_order_acquire)) return;

    struct Candidate {
        double cut_time = 0.0;
        std::string path;
        double src_t = 0.0;
    };
    std::vector<Candidate> cands;

    for (const auto& track : project.video_tracks) {
        if (track.hidden) continue;
        for (const auto& c : project.clips) {
            if (c.track_id != track.id) continue;
            if (c.kind != ClipKind::Video && c.kind != ClipKind::Image) continue;
            if (!c.asset_id.has_value()) continue;
            // Upcoming cut within the next 4 seconds (or imminent cut boundary).
            if (c.start <= playhead_sec + 1e-4 || c.start > playhead_sec + 4.5) continue;
            const MediaAsset* a = project.find_asset(*c.asset_id);
            if (!a) continue;
            const std::string& path = a->playable_path.value_or(a->path);
            if (path.empty()) continue;
            double src_t = 0.0;
            if (c.kind == ClipKind::Video) {
                src_t = c.is_freeze() ? c.source_start : std::max(0.0, c.source_time_at(c.start));
                if (c.reversed.value_or(false) && a->duration > 0.0) {
                    src_t = std::clamp(a->duration - src_t, 0.0, a->duration);
                }
            }
            cands.push_back({c.start, path, src_t});
        }
    }
    if (cands.empty()) return;

    std::sort(cands.begin(), cands.end(), [](const Candidate& a, const Candidate& b) {
        return a.cut_time < b.cut_time;
    });

    const uint32_t clamped_edge = std::clamp<uint32_t>(max_edge, 64u, 3840u);
    {
        std::lock_guard<std::mutex> lk(impl_->mu);
        if (impl_->doomed.load(std::memory_order_acquire) || impl_->stop.load(std::memory_order_acquire)) return;
        impl_->pending.clear();
        for (size_t i = 0; i < cands.size() && impl_->pending.size() < 2; ++i) {
            if (impl_->has_slot_locked(cands[i].path, cands[i].src_t, clamped_edge)) continue;
            bool dup = false;
            for (const auto& p : impl_->pending) {
                if (p.media_path == cands[i].path && std::abs(p.source_time - cands[i].src_t) <= 0.06) {
                    dup = true;
                    break;
                }
            }
            if (!dup) impl_->pending.push_back({cands[i].path, cands[i].src_t, clamped_edge});
        }
        if (impl_->pending.empty()) return;
        impl_->ensure_worker_locked();
    }
    impl_->cv.notify_one();
}

bool DualPreloadDecoder::try_take_preloaded(
    const std::string& media_path,
    double source_time,
    uint32_t max_edge,
    std::shared_ptr<const VideoFrameRGBA>& out_frame
) {
    if (!impl_ || impl_->doomed.load(std::memory_order_acquire)) return false;
    std::lock_guard<std::mutex> lk(impl_->mu);
    for (const auto& s : impl_->slots) {
        if (s.frame && s.media_path == media_path && s.max_edge >= max_edge &&
            std::abs(s.source_time - source_time) <= 0.06) {
            out_frame = s.frame;
            impl_->hits.fetch_add(1, std::memory_order_relaxed);
            return true;
        }
    }
    return false;
}

bool DualPreloadDecoder::wait_idle(int timeout_ms) {
    if (!impl_) return true;
    std::unique_lock<std::mutex> lk(impl_->mu);
    return impl_->idle_cv.wait_for(lk, std::chrono::milliseconds(std::max(1, timeout_ms)), [this]() {
        return (!impl_->busy && impl_->pending.empty()) ||
               impl_->stop.load(std::memory_order_acquire) ||
               impl_->doomed.load(std::memory_order_acquire);
    });
}

void DualPreloadDecoder::clear() {
    if (!impl_) return;
    std::lock_guard<std::mutex> lk(impl_->mu);
    ++impl_->clear_gen;
    impl_->pending.clear();
    for (auto& s : impl_->slots) s = {};
    impl_->pool.clear();
}

void DualPreloadDecoder::shutdown() {
    if (!impl_) return;
    std::thread to_join;
    {
        std::lock_guard<std::mutex> lk(impl_->mu);
        impl_->doomed.store(true, std::memory_order_release);
        impl_->stop.store(true, std::memory_order_release);
        ++impl_->clear_gen;
        impl_->pending.clear();
        to_join = std::move(impl_->worker);
    }
    impl_->cv.notify_all();
    impl_->idle_cv.notify_all();
    if (to_join.joinable()) {
        to_join.join();
    }
    std::lock_guard<std::mutex> lk(impl_->mu);
    for (auto& s : impl_->slots) s = {};
    impl_->pool.clear();
}

size_t DualPreloadDecoder::hit_count() const {
    return impl_ ? impl_->hits.load(std::memory_order_relaxed) : 0;
}

size_t DualPreloadDecoder::preloaded_count() const {
    return impl_ ? impl_->loaded.load(std::memory_order_relaxed) : 0;
}

} // namespace directcut
