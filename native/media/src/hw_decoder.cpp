// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#include "directcut/media_engine.hpp"
#include "directcut/proxy_manager.hpp"
#include "directcut/room_io.hpp"
#include "hw_decoder_fast.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <mutex>
#include <thread>
#include <unordered_set>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/display.h>
#include <libavutil/hwcontext.h>
#include <libavutil/imgutils.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

namespace fs = std::filesystem;

namespace directcut {

namespace {

int sws_cs_from_av_dec(AVColorSpace cs, int height) {
    switch (cs) {
        case AVCOL_SPC_BT2020_NCL:
        case AVCOL_SPC_BT2020_CL:
            return SWS_CS_BT2020;
        case AVCOL_SPC_BT709:
            return SWS_CS_ITU709;
        case AVCOL_SPC_BT470BG:
        case AVCOL_SPC_SMPTE170M:
            return SWS_CS_ITU601;
        case AVCOL_SPC_SMPTE240M:
            return SWS_CS_SMPTE240M;
        default:
            return (height >= 720) ? SWS_CS_ITU709 : SWS_CS_ITU601;
    }
}

bool is_yuvj_pix_fmt(AVPixelFormat fmt) {
    return fmt == AV_PIX_FMT_YUVJ420P || fmt == AV_PIX_FMT_YUVJ422P ||
           fmt == AV_PIX_FMT_YUVJ444P || fmt == AV_PIX_FMT_YUVJ440P;
}

bool is_rgb_like_pix_fmt(AVPixelFormat fmt) {
    const AVPixFmtDescriptor* desc = av_pix_fmt_desc_get(fmt);
    if (!desc) return false;
    return (desc->flags & AV_PIX_FMT_FLAG_RGB) != 0;
}

constexpr size_t kGlobalGopCacheBudgetBytes = 768ULL * 1024ULL * 1024ULL; // 768 MB process-wide compact reverse GOP cache cap
constexpr size_t kMaxPerStreamGopFrames = 64;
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

// Rotation moved to hw_decoder_fast.hpp (fast_dec::rotate_rgba_tiled).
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
    int last_sws_cs = -1;
    int last_sws_range = -1;
    std::vector<uint8_t> rot_scratch;

    double duration_sec = 0.0;
    double nominal_frame_step = 1.0 / 30.0;
    double prev_pts = -1e9;
    std::shared_ptr<const VideoFrameRGBA> prev_frame;
    double last_pts = -1e9;
    std::shared_ptr<const VideoFrameRGBA> last_frame;
    size_t seek_count = 0;

    using GopEntry = fast_dec::CompactGopEntry<VideoFrameRGBA>;
    std::deque<GopEntry> gop_cache;
    size_t gop_cache_bytes = 0;
    uint64_t rgba_tick = 0;
    fast_dec::ReverseRgbaPreheater<VideoFrameRGBA> preheater;

    // Background async prefetcher for the previous GOP chunk (reuses a single persistent HW decoder).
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
    std::deque<GopEntry> prefetch_ready;
    size_t prefetch_ready_bytes = 0;

    ~Impl() { reset(); }

    void stop_prefetcher() {
        { std::lock_guard<std::mutex> lk(prefetch_mu); prefetch_stop = true; prefetch_has_req = false; }
        prefetch_cv.notify_all();
        if (prefetch_thr.joinable()) prefetch_thr.join();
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
        std::unique_ptr<VideoDecoderStream> aux;
        std::string aux_path;
        uint32_t aux_edge = 0;
        while (true) {
            double lo = 0.0, hi = 0.0;
            std::string path_copy;
            uint32_t edge_copy = 1920;
            {
                std::unique_lock<std::mutex> lk(prefetch_mu);
                prefetch_cv.wait(lk, [this] { return prefetch_stop || prefetch_has_req; });
                if (prefetch_stop) return;
                lo = prefetch_req_lo; hi = prefetch_req_hi;
                path_copy = opened_path; edge_copy = opened_max_edge;
                prefetch_has_req = false;
            }
            if (path_copy.empty() || hi <= lo + 0.01) continue;
            if (!aux || aux_path != path_copy || aux_edge != edge_copy || !aux->is_open()) {
                aux = std::make_unique<VideoDecoderStream>();
                if (!aux->open(path_copy, edge_copy, true)) { aux.reset(); continue; }
                aux->impl_->disable_prefetch = true;
                aux_path = path_copy; aux_edge = edge_copy;
            }
            aux->impl_->fill_compact_range(lo, hi);
            std::deque<GopEntry> batch;
            size_t batch_bytes = 0;
            for (auto& e : aux->impl_->gop_cache) {
                if (e.pts >= lo - 0.05 && e.pts <= hi + 0.05) {
                    if (e.compact && e.rgba) {
                        const size_t rb = e.rgba->rgba.size();
                        e.rgba.reset();
                        e.bytes = e.compact->byte_size();
                        aux->impl_->gop_cache_bytes = (aux->impl_->gop_cache_bytes >= rb) ? (aux->impl_->gop_cache_bytes - rb) : 0;
                        g_gop_cache_bytes.fetch_sub(rb, std::memory_order_relaxed);
                    }
                    batch_bytes += e.bytes;
                    batch.push_back(std::move(e));
                }
            }
            aux->impl_->gop_cache.clear();
            if (aux->impl_->gop_cache_bytes > 0) {
                g_gop_cache_bytes.fetch_sub(aux->impl_->gop_cache_bytes, std::memory_order_relaxed);
                aux->impl_->gop_cache_bytes = 0;
            }
            if (batch.empty()) continue;

            std::lock_guard<std::mutex> lk(prefetch_mu);
            if (prefetch_stop) return;
            if (prefetch_ready_bytes > 0) {
                g_gop_cache_bytes.fetch_sub(prefetch_ready_bytes, std::memory_order_relaxed);
                prefetch_ready_bytes = 0;
            }
            prefetch_ready.clear();
            prefetch_ready = std::move(batch);
            prefetch_ready_bytes = batch_bytes;
            g_gop_cache_bytes.fetch_add(batch_bytes, std::memory_order_relaxed);
        }
    }

    void maybe_schedule_prev_gop_prefetch(double cur_lo_pts) {
        if (disable_prefetch || is_still_image || opened_path.empty() || cur_lo_pts <= nominal_frame_step * 2.0) return;
        const size_t unit_b = std::max<size_t>(1, (rotation_deg == 0) ? (static_cast<size_t>(out_w) * out_h * 3 / 2) : (static_cast<size_t>(out_w) * out_h * 4));
        const size_t pref_frames = std::max<size_t>(4, std::min<size_t>(36, (kGlobalGopCacheBudgetBytes / 2) / unit_b));
        const double window_span = std::max(0.4, std::min(1.5, static_cast<double>(pref_frames) * nominal_frame_step));
        const double req_hi = std::max(0.0, cur_lo_pts - nominal_frame_step * 0.5);
        const double req_lo = std::max(0.0, req_hi - window_span);
        if (req_hi <= req_lo + 0.02) return;

        std::lock_guard<std::mutex> lk(prefetch_mu);
        if (std::abs(prefetch_last_hi - req_hi) < 0.15) return;
        prefetch_last_hi = req_hi; prefetch_req_lo = req_lo; prefetch_req_hi = req_hi;
        prefetch_has_req = true;
        if (!prefetch_thr.joinable()) {
            prefetch_stop = false;
            prefetch_thr = std::thread([this] { prefetch_worker_loop(); });
        }
        prefetch_cv.notify_one();
    }

    using GopRing = fast_dec::CompactGopRing<VideoFrameRGBA, std::deque<GopEntry>>;

    void clear_gop_cache() { GopRing::clear(gop_cache, gop_cache_bytes, g_gop_cache_bytes); }

    bool push_gop_entry(GopEntry e) {
        return GopRing::push(std::move(e), gop_cache, gop_cache_bytes, g_gop_cache_bytes,
                             kMaxPerStreamGopFrames, kGlobalGopCacheBudgetBytes, out_w, out_h);
    }

    std::shared_ptr<const VideoFrameRGBA> lookup_gop_cache(double target_sec) {
        return GopRing::lookup(target_sec, nominal_frame_step, gop_cache, gop_cache_bytes,
                               g_gop_cache_bytes, kGlobalGopCacheBudgetBytes, out_w, out_h, rgba_tick, &preheater);
    }

    std::shared_ptr<const VideoFrameRGBA> materialize_entry(GopEntry& e, bool account_in_ring) {
        return GopRing::materialize(e, gop_cache, gop_cache_bytes, g_gop_cache_bytes,
                                    kGlobalGopCacheBudgetBytes, out_w, out_h, rgba_tick, account_in_ring, &preheater);
    }

    std::shared_ptr<const VideoFrameRGBA> consume_prefetched_gop_if_hit(double target_sec) {
        std::lock_guard<std::mutex> lk(prefetch_mu);
        if (prefetch_ready.empty()) return nullptr;
        const double tol = std::max(0.025, nominal_frame_step * 1.15);
        if (target_sec < prefetch_ready.front().pts - tol || target_sec > prefetch_ready.back().pts + tol) return nullptr;
        clear_gop_cache();
        gop_cache = std::move(prefetch_ready);
        gop_cache_bytes = prefetch_ready_bytes;
        prefetch_ready_bytes = 0;
        return lookup_gop_cache(target_sec);
    }

    void fill_compact_range(double lo, double hi) {
        if (!fmt || !dec || video_stream_idx < 0) return;
        AVStream* vs = fmt->streams[video_stream_idx];
        const double tb = av_q2d(vs->time_base);
        av_seek_frame(fmt, video_stream_idx, static_cast<int64_t>(std::max(0.0, lo) / tb), AVSEEK_FLAG_BACKWARD);
        avcodec_flush_buffers(dec);
        clear_gop_cache();
        const double target_tol = std::min(0.015, std::max(0.012, nominal_frame_step) * 0.45);
        auto drain = [&]() -> bool {
            while (avcodec_receive_frame(dec, frame) >= 0) {
                const int64_t raw_pts = (frame->best_effort_timestamp != AV_NOPTS_VALUE) ? frame->best_effort_timestamp : frame->pts;
                const double pts_sec = (raw_pts != AV_NOPTS_VALUE) ? (raw_pts * tb) : 0.0;
                if (pts_sec >= lo - 0.005 && pts_sec <= hi + target_tol) {
                    GopEntry ge = pack_gop_entry(frame, pts_sec);
                    if (ge.bytes > 0) push_gop_entry(std::move(ge));
                }
                av_frame_unref(frame);
                if (pts_sec >= hi - target_tol) return true;
            }
            return false;
        };
        while (av_read_frame(fmt, pkt) >= 0) {
            if (pkt->stream_index == video_stream_idx && avcodec_send_packet(dec, pkt) >= 0) {
                if (drain()) { av_packet_unref(pkt); return; }
            }
            av_packet_unref(pkt);
        }
        avcodec_send_packet(dec, nullptr);
        drain();
    }

    void reset() {
        preheater.stop();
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
        prev_pts = -1e9;
        prev_frame.reset();
        last_pts = -1e9;
        last_sws_fmt = AV_PIX_FMT_NONE;
        last_sws_cs = -1;
        last_sws_range = -1;
        last_frame.reset();
        seek_count = 0;
        rot_scratch.clear();
    }

    GopEntry pack_gop_entry(AVFrame* src, double pts) {
        GopEntry ge;
        ge.pts = pts;
        AVFrame* cpu_frame = src;
        if (using_hw && src->format == hw_pix_fmt) {
            av_frame_unref(sw_frame);
            if (av_hwframe_transfer_data(sw_frame, src, 0) < 0) return ge;
            cpu_frame = sw_frame;
        }
        const auto fmt_pix = static_cast<AVPixelFormat>(cpu_frame->format);
        if (rotation_deg == 0 && cpu_frame->width == static_cast<int>(out_w) && cpu_frame->height == static_cast<int>(out_h) &&
            fast_dec::can_pack_compact_yuv(fmt_pix, cpu_frame->width, cpu_frame->height)) {
            AVColorSpace av_cs = (src->colorspace != AVCOL_SPC_UNSPECIFIED) ? src->colorspace :
                ((cpu_frame->colorspace != AVCOL_SPC_UNSPECIFIED) ? cpu_frame->colorspace : (dec ? dec->colorspace : AVCOL_SPC_UNSPECIFIED));
            AVColorRange av_range = (src->color_range != AVCOL_RANGE_UNSPECIFIED) ? src->color_range :
                ((cpu_frame->color_range != AVCOL_RANGE_UNSPECIFIED) ? cpu_frame->color_range : (dec ? dec->color_range : AVCOL_RANGE_UNSPECIFIED));
            const int eff_sws_cs = sws_cs_from_av_dec(av_cs, cpu_frame->height);
            const int eff_src_range = (av_range == AVCOL_RANGE_JPEG || is_yuvj_pix_fmt(fmt_pix)) ? 1 : 0;
            const size_t yuv_bytes = static_cast<size_t>(cpu_frame->width) * cpu_frame->height * 3u / 2u;
            auto c = fast_dec::CompactYuvPool::shared().acquire(yuv_bytes);
            if (fast_dec::pack_avframe_to_compact_yuv(cpu_frame, pts, eff_sws_cs, eff_src_range, using_hw, next_video_frame_uid(), *c)) {
                ge.bytes = c->byte_size();
                ge.compact = std::move(c);
                return ge;
            }
        }
        if (auto rgba = convert_to_rgba(cpu_frame, pts)) {
            ge.bytes = rgba->rgba.size();
            ge.rgba = std::move(rgba);
            ge.rgba_use_tick = ++rgba_tick;
        }
        return ge;
    }

    std::shared_ptr<VideoFrameRGBA> convert_to_rgba(AVFrame* src, double pts, bool prefer_nv12 = false) {
        AVFrame* cpu_frame = src;
        if (using_hw && src->format == hw_pix_fmt) {
            av_frame_unref(sw_frame);
            if (av_hwframe_transfer_data(sw_frame, src, 0) < 0) return nullptr;
            cpu_frame = sw_frame;
        }
        const auto fmt_pix = static_cast<AVPixelFormat>(cpu_frame->format);
        if (fmt_pix == AV_PIX_FMT_NONE || cpu_frame->width <= 0 || cpu_frame->height <= 0) return nullptr;

        AVColorSpace av_cs = (src->colorspace != AVCOL_SPC_UNSPECIFIED) ? src->colorspace :
            ((cpu_frame->colorspace != AVCOL_SPC_UNSPECIFIED) ? cpu_frame->colorspace : (dec ? dec->colorspace : AVCOL_SPC_UNSPECIFIED));
        const int eff_sws_cs = sws_cs_from_av_dec(av_cs, cpu_frame->height);
        AVColorRange av_range = (src->color_range != AVCOL_RANGE_UNSPECIFIED) ? src->color_range :
            ((cpu_frame->color_range != AVCOL_RANGE_UNSPECIFIED) ? cpu_frame->color_range : (dec ? dec->color_range : AVCOL_RANGE_UNSPECIFIED));
        const int eff_src_range = (av_range == AVCOL_RANGE_JPEG || is_yuvj_pix_fmt(fmt_pix)) ? 1 : 0;

        if (prefer_nv12 && rotation_deg == 0) {
            if (auto nv = fast_dec::pack_avframe_to_nv12_frame<VideoFrameRGBA>(
                    cpu_frame, pts, out_w, out_h, eff_sws_cs, eff_src_range, using_hw, next_video_frame_uid())) {
                return nv;
            }
        }

        // Fast-path: 1:1 unrotated NV12/YUV420P -> pooled RGBA via persistent multi-threaded Q13 SIMD (0 page faults).
        if (rotation_deg == 0 && cpu_frame->width == static_cast<int>(out_w) && cpu_frame->height == static_cast<int>(out_h) &&
            fast_dec::can_pack_compact_yuv(fmt_pix, cpu_frame->width, cpu_frame->height)) {
            auto out = fast_dec::PooledVideoFramePool<VideoFrameRGBA>::shared().acquire_rgba(static_cast<size_t>(out_w) * out_h * 4u);
            out->pts = pts; out->hw_decoded = using_hw; out->frame_uid = next_video_frame_uid();
            out->width = out_w; out->height = out_h;
            const bool is_nv12 = (fmt_pix == AV_PIX_FMT_NV12);
            if (fast_dec::fast_yuv420_to_rgba_1to1(
                    cpu_frame->data[0], cpu_frame->linesize[0],
                    cpu_frame->data[1], cpu_frame->linesize[1],
                    is_nv12 ? nullptr : cpu_frame->data[2], is_nv12 ? 0 : cpu_frame->linesize[2],
                    is_nv12, out_w, out_h, eff_sws_cs, eff_src_range, out->rgba.data())) {
                return out;
            }
        }

        if (!sws || last_sws_fmt != fmt_pix || last_sws_w != cpu_frame->width || last_sws_h != cpu_frame->height ||
            last_sws_cs != eff_sws_cs || last_sws_range != eff_src_range) {
            if (sws) sws_freeContext(sws);
            sws = sws_getContext(
                cpu_frame->width, cpu_frame->height, fmt_pix,
                static_cast<int>(out_w), static_cast<int>(out_h), AV_PIX_FMT_RGBA,
                SWS_BILINEAR, nullptr, nullptr, nullptr
            );
            if (sws && !is_rgb_like_pix_fmt(fmt_pix)) {
                sws_setColorspaceDetails(
                    sws,
                    sws_getCoefficients(eff_sws_cs), eff_src_range,
                    sws_getCoefficients(SWS_CS_DEFAULT), 1,
                    0, 1 << 16, 1 << 16
                );
            }
            last_sws_fmt = fmt_pix;
            last_sws_w = cpu_frame->width;
            last_sws_h = cpu_frame->height;
            last_sws_cs = eff_sws_cs;
            last_sws_range = eff_src_range;
        }
        if (!sws) return nullptr;

    const size_t nbytes = static_cast<size_t>(out_w) * out_h * 4;
        auto out = fast_dec::PooledVideoFramePool<VideoFrameRGBA>::shared().acquire_rgba(nbytes);
        out->pts = pts; out->hw_decoded = using_hw; out->frame_uid = next_video_frame_uid();
        if (rotation_deg == 0) {
            out->width = out_w; out->height = out_h;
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
        fast_dec::rotate_rgba_tiled(rot_scratch.data(), out_w, out_h, rotation_deg, out->rgba.data(), out->width, out->height);
        return out;
    }
    bool decode_at_shared_impl(double target_sec, std::shared_ptr<const VideoFrameRGBA>& out_frame, bool prefer_nv12) {
        auto frame_usable = [&](const std::shared_ptr<const VideoFrameRGBA>& f) {
            return f && (!f->rgba.empty() || (prefer_nv12 && !f->nv12.empty()));
        };
        if (is_still_image) {
            if (frame_usable(last_frame)) { out_frame = last_frame; return true; }
            target_sec = 0.0;
        } else {
            target_sec = std::max(0.0, target_sec);
            if (duration_sec > 0.0) target_sec = std::min(target_sec, std::max(0.0, duration_sec - 1e-3));
            const double step = std::max(0.012, nominal_frame_step);
            const double back_tol = 0.005, hold_fwd = std::max(0.008, step * 0.85);
            if (last_pts >= 0.0 && frame_usable(last_frame) &&
                target_sec >= last_pts - back_tol && target_sec < last_pts + hold_fwd) {
                out_frame = last_frame; return true;
            }
            if (prev_pts >= 0.0 && frame_usable(prev_frame) && frame_usable(last_frame) &&
                target_sec >= prev_pts - back_tol && target_sec < last_pts - back_tol) {
                out_frame = ((last_pts - target_sec) < (target_sec - prev_pts)) ? last_frame : prev_frame;
                return true;
            }
            if (auto hit = lookup_gop_cache(target_sec)) {
                if (!gop_cache.empty() && target_sec <= gop_cache.front().pts + nominal_frame_step * 18.0) {
                    maybe_schedule_prev_gop_prefetch(gop_cache.front().pts);
                }
                out_frame = hit; return true;
            }
            if (auto hit = consume_prefetched_gop_if_hit(target_sec)) {
                if (!gop_cache.empty()) maybe_schedule_prev_gop_prefetch(gop_cache.front().pts);
                out_frame = hit; return true;
            }
        }
        AVStream* vs = fmt->streams[video_stream_idx];
        const double tb = av_q2d(vs->time_base), step = std::max(0.012, nominal_frame_step);
        const bool is_reverse = !is_still_image && (last_pts >= 0.0) && (target_sec < last_pts - 0.005);
        const bool need_seek = !is_still_image && ((last_pts < 0.0) || is_reverse || (target_sec - last_pts > 1.5));
        const size_t unit_bytes = (rotation_deg == 0) ? (static_cast<size_t>(out_w) * out_h * 3 / 2) : (static_cast<size_t>(out_w) * out_h * 4);
        const size_t max_budget_frames = std::max<size_t>(2, std::min<size_t>(kMaxPerStreamGopFrames, ((kGlobalGopCacheBudgetBytes * 3) / 4) / std::max<size_t>(1, unit_bytes)));
        const double reverse_window_start = is_reverse ? std::max(0.0, target_sec - static_cast<double>(max_budget_frames) * nominal_frame_step) : 1e18;
        if (need_seek) {
            av_seek_frame(fmt, video_stream_idx, static_cast<int64_t>(target_sec / tb), AVSEEK_FLAG_BACKWARD);
            avcodec_flush_buffers(dec);
            ++seek_count; prev_pts = -1e9; prev_frame.reset(); last_pts = -1e9;
            if (is_reverse) clear_gop_cache();
        }
        std::shared_ptr<const VideoFrameRGBA> best;
        AVFrame* fallback_frame = nullptr;
        double fallback_pts = -1e9;
        const double target_tol = std::min(0.015, step * 0.45);
        auto consume_decoded = [&]() -> bool {
            while (avcodec_receive_frame(dec, frame) >= 0) {
                const int64_t raw_pts = (frame->best_effort_timestamp != AV_NOPTS_VALUE) ? frame->best_effort_timestamp : frame->pts;
                const double pts_sec = (raw_pts != AV_NOPTS_VALUE) ? (raw_pts * tb) : 0.0;
                const bool at_target = (pts_sec >= target_sec - target_tol);
                if (is_reverse && (pts_sec >= reverse_window_start - 0.005) && !at_target) {
                    auto ge = pack_gop_entry(frame, pts_sec);
                    if (ge.bytes > 0) push_gop_entry(std::move(ge));
                    last_pts = pts_sec;
                } else if (at_target) {
                    if (is_reverse) {
                        auto ge = pack_gop_entry(frame, pts_sec);
                        if (ge.bytes > 0) {
                            if (push_gop_entry(std::move(ge))) {
                                best = materialize_entry(gop_cache.back(), true);
                                if (gop_cache.size() >= 2 && gop_cache[gop_cache.size() - 2].compact) preheater.schedule(gop_cache[gop_cache.size() - 2].compact);
                            } else {
                                best = materialize_entry(ge, false);
                            }
                        }
                        if (!best) best = convert_to_rgba(frame, pts_sec, false);
                    } else {
                        best = convert_to_rgba(frame, pts_sec, prefer_nv12);
                    }
                    if (best) {
                        if (!is_reverse && last_frame && last_pts >= 0.0 && pts_sec > last_pts + 1e-4) { prev_pts = last_pts; prev_frame = last_frame; }
                        last_pts = pts_sec; last_frame = best;
                    }
                } else {
                    last_pts = pts_sec;
                    if (!fallback_frame) fallback_frame = av_frame_alloc();
                    if (fallback_frame) { av_frame_unref(fallback_frame); av_frame_ref(fallback_frame, frame); fallback_pts = pts_sec; }
                }
                av_frame_unref(frame);
                if (at_target && best) return true;
            }
            return false;
        };
        while (av_read_frame(fmt, pkt) >= 0) {
            if (pkt->stream_index == video_stream_idx && avcodec_send_packet(dec, pkt) >= 0 && consume_decoded()) {
                av_packet_unref(pkt);
                if (fallback_frame) av_frame_free(&fallback_frame);
                if (is_reverse && !gop_cache.empty()) maybe_schedule_prev_gop_prefetch(gop_cache.front().pts);
                out_frame = best; return true;
            }
            av_packet_unref(pkt);
        }
        avcodec_send_packet(dec, nullptr);
        consume_decoded();
        if (!best && fallback_frame) {
            if (auto conv = convert_to_rgba(fallback_frame, fallback_pts, prefer_nv12)) { last_pts = fallback_pts; last_frame = conv; best = conv; }
        }
        if (fallback_frame) av_frame_free(&fallback_frame);
        if (best) { out_frame = best; return true; }
        if (frame_usable(last_frame)) { out_frame = last_frame; return true; }
        return false;
    }
};

VideoDecoderStream::VideoDecoderStream() : impl_(std::make_unique<Impl>()) {}
VideoDecoderStream::~VideoDecoderStream() = default;

bool VideoDecoderStream::is_open() const { return impl_->dec != nullptr; }
bool VideoDecoderStream::using_hw() const { return impl_->using_hw; }
double VideoDecoderStream::duration() const { return impl_->duration_sec; }
size_t VideoDecoderStream::cached_bytes() const { return impl_->gop_cache_bytes; }
size_t VideoDecoderStream::seek_count() const { return impl_->seek_count; }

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
    return is_open() && impl_->decode_at_shared_impl(target_sec, out_frame, false);
}

bool VideoDecoderStream::decode_at_shared_nv12(double target_sec, std::shared_ptr<const VideoFrameRGBA>& out_frame) {
    return is_open() && impl_->decode_at_shared_impl(target_sec, out_frame, true);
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
                const std::string& orig_p = a->playable_path.value_or(a->path);
                active_paths.insert(orig_p);
                if (project.is_proxy_enabled()) {
                    if (a->proxy_path.has_value() && !a->proxy_path->empty()) {
                        active_paths.insert(*a->proxy_path);
                    }
                    const std::string resolved_px = try_resolve_proxy_path(orig_p, true);
                    if (!resolved_px.empty()) active_paths.insert(resolved_px);
                }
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
    return decode_frame_shared(file_path, target_sec, max_long_edge, out, false);
}

bool DecoderPool::decode_frame_shared(
    const std::string& file_path,
    double target_sec,
    uint32_t max_long_edge,
    std::shared_ptr<const VideoFrameRGBA>& out,
    bool use_proxy
) {
    // Opportunistic 8s idle cross-stream release (avoids killing warm decoders during brief pauses while keeping VRAM tight).
    evict_idle(8.0);

    std::string eff_path = file_path;
    if (use_proxy) {
        const std::string proxy_p = try_resolve_proxy_path(file_path, true);
        if (!proxy_p.empty()) eff_path = proxy_p;
    }

    const std::string key = eff_path + "|" + std::to_string(max_long_edge);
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
            slot->file_path = eff_path;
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
        if (!slot->stream->open(eff_path, max_long_edge, true)) {
            std::lock_guard<std::mutex> lk(mu_);
            entries_.erase(std::remove(entries_.begin(), entries_.end(), slot), entries_.end());
            return false;
        }
        slot->opened = true;
    }
    return slot->stream->decode_at_shared(target_sec, out);
}

bool DecoderPool::decode_frame_shared_nv12(
    const std::string& file_path,
    double target_sec,
    uint32_t max_long_edge,
    std::shared_ptr<const VideoFrameRGBA>& out
) {
    evict_idle(8.0);
    const std::string key = file_path + "|" + std::to_string(max_long_edge);
    const auto now_tp = std::chrono::steady_clock::now();
    std::shared_ptr<StreamSlot> slot;
    {
        std::lock_guard<std::mutex> lk(mu_);
        ++tick_;
        for (auto& e : entries_) {
            if (e->key == key) { e->last_used = tick_; e->last_access_tp = now_tp; slot = e; break; }
        }
        if (!slot) {
            if (entries_.size() >= max_streams_) {
                auto victim = std::min_element(entries_.begin(), entries_.end(),
                    [](const auto& a, const auto& b) { return a->last_used < b->last_used; });
                entries_.erase(victim);
            }
            slot = std::make_shared<StreamSlot>();
            slot->key = key; slot->file_path = file_path; slot->last_used = tick_; slot->last_access_tp = now_tp;
            slot->stream = std::make_unique<VideoDecoderStream>();
            entries_.push_back(slot);
            const size_t cur_n = entries_.size();
            size_t prev_peak = peak_streams_.load(std::memory_order_relaxed);
            while (cur_n > prev_peak && !peak_streams_.compare_exchange_weak(prev_peak, cur_n, std::memory_order_acq_rel)) {}
        }
    }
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
    return slot->stream->decode_at_shared_nv12(target_sec, out);
}

bool DecoderPool::decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out) {
    return decode_frame(file_path, target_sec, max_long_edge, out, false);
}

bool DecoderPool::decode_frame(const std::string& file_path, double target_sec, uint32_t max_long_edge, VideoFrameRGBA& out, bool use_proxy) {
    std::shared_ptr<const VideoFrameRGBA> shared;
    if (!decode_frame_shared(file_path, target_sec, max_long_edge, shared, use_proxy) || !shared) return false;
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
        bool warm_shared_pool = false;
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
    std::atomic<DecoderPool*> warm_pool{nullptr};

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
            DecoderPool* target_pool = req.warm_shared_pool ? warm_pool.load(std::memory_order_acquire) : nullptr;
            const bool ok = target_pool
                ? target_pool->decode_frame_shared(req.media_path, req.source_time, req.max_edge, decoded_frame)
                : pool.decode_frame_shared(req.media_path, req.source_time, req.max_edge, decoded_frame);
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

void DualPreloadDecoder::attach_warm_pool(DecoderPool* pool) {
    if (!impl_) return;
    impl_->warm_pool.store(pool, std::memory_order_release);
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
            std::string path = a->playable_path.value_or(a->path);
            if (path.empty()) continue;
            if (c.kind == ClipKind::Video && project.is_proxy_enabled()) {
                if (a->proxy_path.has_value() && !a->proxy_path->empty()) {
                    std::error_code ec;
                    if (fs::exists(utf8_to_path(*a->proxy_path), ec)) {
                        path = *a->proxy_path;
                    }
                }
                const std::string resolved_px = try_resolve_proxy_path(a->playable_path.value_or(a->path), true);
                if (!resolved_px.empty()) path = resolved_px;
            }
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
            if (!dup) {
                const bool imminent = (cands[i].cut_time - playhead_sec) <= 1.45;
                impl_->pending.push_back({cands[i].path, cands[i].src_t, clamped_edge, imminent});
            }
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
